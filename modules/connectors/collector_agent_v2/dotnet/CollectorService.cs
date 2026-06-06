using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;

namespace TallyCollector;

internal sealed class CollectorService : IDisposable
{
    private HttpClient _backendClient;
    private readonly HttpClient _tallyClient;
    private readonly object _sync = new();
    private readonly List<string> _logs = new();
    private readonly CancellationTokenSource _cts = new();
    private readonly string _logFilePath = Path.Combine(AppContext.BaseDirectory, "collector_runtime.log");

    public CollectorState State { get; } = new();
    public event Action? StateChanged;

    private const string CollectorVersion = "3.5";
    private string _backendBaseUrl;
    private readonly List<string> _backendCandidates;
    private readonly List<string> _bootstrapUrlCandidates;
    private readonly string _tallyHost;
    private readonly int _tallyPort;
    private readonly string _agentId = Environment.GetEnvironmentVariable("AGENT_ID") ?? $"{Environment.MachineName}-collector-v2";
    private readonly string _sharedAgentToken = Environment.GetEnvironmentVariable("AGENT_SHARED_TOKEN") ?? "change-me-agent-token";
    private string _activeAgentToken;
    private bool _hasPersistentAgentToken;
    private readonly string _credentialsPath = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "Edox",
        "TallyCollectorV2",
        "collector_credentials.json");
    private readonly bool _devLocalMode = ParseBool("COLLECTOR_DEV_LOCAL_MODE", true);
    private readonly bool _forcePairing = ParseBool("COLLECTOR_FORCE_PAIRING", false);
    private readonly int _chunkDays = ParseInt("COLLECTOR_CHUNK_DAYS", 1);
    private readonly int _tallyTimeoutSec = ParseInt("COLLECTOR_TALLY_TIMEOUT_SEC", 900);
    private readonly int _backendTimeoutSec = Math.Max(30, ParseInt("COLLECTOR_BACKEND_TIMEOUT_SEC", 180));
    private readonly int _backendPushTimeoutSec = ParseInt("COLLECTOR_PUSH_TIMEOUT_SEC", 900);
    private readonly bool _allowUnfilteredFallback = ParseBool("COLLECTOR_ALLOW_UNFILTERED_FALLBACK", false);
    private readonly string _voucherFetchMode = ParseVoucherFetchMode("COLLECTOR_VOUCHER_FETCH_MODE", "legacy");

    public CollectorService()
    {
        _activeAgentToken = _sharedAgentToken;
        _hasPersistentAgentToken = false;
        var stored = LoadCredentials();
        var storedConfig = CollectorConfigStore.Load(Log);
        var envBackend = (Environment.GetEnvironmentVariable("BACKEND_BASE_URL") ?? string.Empty).Trim();
        var envTallyHost = (Environment.GetEnvironmentVariable("TALLY_HOST") ?? string.Empty).Trim();
        var envTallyPort = ParseNullableInt("TALLY_PORT");

        if (string.IsNullOrWhiteSpace(envBackend)
            && string.IsNullOrWhiteSpace(storedConfig?.BackendBaseUrl)
            && string.IsNullOrWhiteSpace(stored?.ApiBaseUrl))
        {
            var setup = CollectorSetupDialog.Prompt(new CollectorRuntimeConfig
            {
                BackendBaseUrl = "http://SERVER-IP:8016/api",
                TallyHost = string.IsNullOrWhiteSpace(envTallyHost) ? "localhost" : envTallyHost,
                TallyPort = envTallyPort ?? 9000,
            }, firstRun: true);

            if (setup is not null)
            {
                CollectorConfigStore.Save(setup, Log);
                storedConfig = setup;
            }
        }

        _tallyHost = !string.IsNullOrWhiteSpace(envTallyHost)
            ? envTallyHost
            : CollectorConfigStore.NormalizeTallyHost(storedConfig?.TallyHost) ?? "localhost";
        _tallyPort = envTallyPort
            ?? CollectorConfigStore.NormalizeTallyPort(storedConfig?.TallyPort)
            ?? 9000;

        var configuredBackend = string.IsNullOrWhiteSpace(envBackend) ? storedConfig?.BackendBaseUrl ?? string.Empty : envBackend;
        _backendCandidates = BuildBackendCandidates(configuredBackend, stored?.ApiBaseUrl, _devLocalMode).ToList();
        if (_backendCandidates.Count == 0)
        {
            _backendBaseUrl = "http://127.0.0.1:8016/api";
            _backendCandidates.Add(_backendBaseUrl);
        }
        else
        {
            _backendBaseUrl = _backendCandidates.First();
        }
        if (!_forcePairing && !string.IsNullOrWhiteSpace(stored?.AgentToken))
        {
            _activeAgentToken = stored.AgentToken.Trim();
            _hasPersistentAgentToken = true;
        }
        _bootstrapUrlCandidates = BuildBootstrapCandidates(
            (Environment.GetEnvironmentVariable("COLLECTOR_BOOTSTRAP_URL") ?? string.Empty).Trim(),
            _backendCandidates
        ).ToList();
        _backendClient = CreateBackendClient(_backendBaseUrl, TimeSpan.FromSeconds(_backendTimeoutSec));

        _tallyClient = new HttpClient { BaseAddress = new Uri($"http://{_tallyHost}:{_tallyPort}/"), Timeout = TimeSpan.FromSeconds(_tallyTimeoutSec) };
        _tallyClient.DefaultRequestHeaders.Accept.Add(new MediaTypeWithQualityHeaderValue("application/xml"));
    }

    public IReadOnlyList<string> GetLogs()
    {
        lock (_sync)
        {
            return _logs.ToList();
        }
    }

    public void Start()
    {
        _ = Task.Run(RunLoopAsync);
    }

    public void Stop()
    {
        _cts.Cancel();
    }

    private async Task RunLoopAsync()
    {
        Log($"Collector started as {_agentId}");
        Log($"Collector version: {CollectorVersion}");
        var clock = DateTimeOffset.Now;
        Log($"Collector PC clock: local={clock:yyyy-MM-dd HH:mm:ss zzz}; utc={clock.UtcDateTime:yyyy-MM-dd HH:mm:ss}Z");
        Log($"Backend endpoint (initial): {_backendBaseUrl}");
        Log($"Tally endpoint: http://{_tallyHost}:{_tallyPort}");
        Log($"Timeouts => backend={_backendTimeoutSec}s push={_backendPushTimeoutSec}s tally={_tallyTimeoutSec}s");
        Log($"Voucher fetch mode: {_voucherFetchMode}");
        if (_forcePairing)
        {
            Log("COLLECTOR_FORCE_PAIRING=true; forcing new pair code flow.");
        }
        if (_bootstrapUrlCandidates.Count > 0)
        {
            Log($"Bootstrap candidates: {string.Join(", ", _bootstrapUrlCandidates)}");
        }
        try
        {
            await InitializeBackendSessionAsync();
            using var registerContent = new FormUrlEncodedContent(new Dictionary<string, string>
            {
                ["agent_id"] = _agentId,
                ["version"] = CollectorVersion
            });
            await RegisterAgentAsync(registerContent);
            Log("Agent registration succeeded");
        }
        catch (Exception ex)
        {
            UpdateState(status: "error", message: $"Agent registration failed: {ex.Message}", lastError: ex.Message);
            Log($"Agent registration failed: {ex}");
        }

        while (!_cts.IsCancellationRequested)
        {
            bool worked;
            try
            {
                worked = await RunOnceAsync();
            }
            catch (Exception ex)
            {
                worked = false;
                UpdateState(status: "error", message: $"Collector loop error: {ex.Message}", lastError: ex.Message);
                Log($"Collector loop error: {ex}");
            }
            try
            {
                await Task.Delay(TimeSpan.FromSeconds(worked ? 3 : 8), _cts.Token);
            }
            catch (TaskCanceledException)
            {
                break;
            }
        }
    }

    private async Task<bool> RunOnceAsync()
    {
        Log("Polling for queued job...");
        AgentJob? job;
        try
        {
            job = await PullJobAsync();
        }
        catch (HttpRequestException ex) when (!_cts.IsCancellationRequested)
        {
            if (await TryRecoverAuthSessionAsync("job polling", ex))
            {
                return false;
            }
            UpdateState(status: "error", message: $"Backend job poll failed: {ex.Message}", lastError: ex.Message);
            return false;
        }
        catch (Exception ex)
        {
            UpdateState(status: "error", message: $"Backend job poll failed: {ex.Message}", lastError: ex.Message);
            return false;
        }

        if (job is null)
        {
            var pollStatus = await GetPollStatusAsync();
            var detail = string.IsNullOrWhiteSpace(pollStatus?.Detail) ? "No queued sync jobs." : pollStatus!.Detail!;
            UpdateState(status: "idle", message: $"Waiting for job... {detail}", clearJobId: true, clearRunId: true);
            Log($"No queued job: {detail}");
            return false;
        }

        UpdateState(status: "running", message: $"Picked job #{job.Id}", jobId: job.Id, runId: job.SyncRunId);
        Log($"Picked job {job.Id} workspace_id={job.WorkspaceId?.ToString() ?? "-"} company_id={job.CompanyId} date_from={job.DateFrom} date_to={job.DateTo}");

        try
        {
            await SendHeartbeatLenientAsync(job.Id, $"job {job.Id} start");
            var companyName = job.TallyCompanyName;
            if (string.IsNullOrWhiteSpace(companyName))
            {
                companyName = job.DisplayName;
            }
            if (string.IsNullOrWhiteSpace(companyName))
            {
                companyName = await GetCompanyNameAsync(job.CompanyId);
            }
            if (string.IsNullOrWhiteSpace(companyName))
            {
                throw new InvalidOperationException("Company name not found in backend");
            }
            Log($"Resolved company name: {companyName}");

            var includeStock = job.IncludeStock ?? true;
            var includeCostCentres = job.IncludeCostCentres ?? false;
            var module = (job.Module ?? "vouchers").Trim().ToLowerInvariant();
            Log($"Job module: {module}; extraction flags: include_stock={includeStock}; include_cost_centres={includeCostCentres}");
            var precheck = await RunTallyPrecheckAsync(job.Id, companyName, includeStock, includeCostCentres, module);

            var processed = 0;
            var failed = 0;

            if (module is "masters" or "all")
            {
                var masterTotals = await RunMastersAsync(
                    job.Id,
                    companyName,
                    includeStock,
                    includeCostCentres,
                    precheck.UseActiveCompanyContextForMasters
                );
                processed = masterTotals.TotalProcessed;
                failed = masterTotals.TotalFailed;
            }

            if (module is "vouchers" or "all")
            {
                var dateFrom = ParseDate(job.DateFrom) ?? new DateOnly(2000, 1, 1);
                var dateTo = ParseDate(job.DateTo) ?? DateOnly.FromDateTime(DateTime.Today);
                if (dateTo < dateFrom)
                {
                    (dateFrom, dateTo) = (dateTo, dateFrom);
                }

                var chunks = BuildChunks(dateFrom, dateTo, _chunkDays);
                var totalChunks = Math.Max(1, chunks.Count);

                for (var i = 0; i < chunks.Count; i++)
                {
                    var (chunkFrom, chunkTo) = chunks[i];
                    var chunkIndex = i + 1;

                    for (var attempt = 1; attempt <= 3; attempt++)
                    {
                        try
                        {
                            UpdateState(message: $"Fetching Tally chunk {chunkIndex}/{totalChunks}: {chunkFrom:yyyy-MM-dd} to {chunkTo:yyyy-MM-dd} (try {attempt}/3)");
                            await SendHeartbeatLenientAsync(job.Id, $"before chunk {chunkIndex}/{totalChunks}");
                            Log($"Fetching chunk {chunkIndex}/{totalChunks} {chunkFrom:yyyy-MM-dd}..{chunkTo:yyyy-MM-dd} attempt {attempt}");

                            var rawXml = await FetchVouchersXmlAsync(
                                companyName,
                                chunkFrom,
                                chunkTo,
                                includeStock,
                                includeCostCentres,
                                _cts.Token
                            );
                            var approx = EstimateVoucherCount(rawXml);
                            Log($"Fetched chunk {chunkIndex}/{totalChunks}; xml_len={rawXml.Length}; approx_vouchers={approx}");

                            UpdateState(message: $"Pushing chunk {chunkIndex}/{totalChunks} (approx {approx:N0} vouchers, try {attempt}/3)");
                            var batchResponse = await PushXmlBatchAsync(job.Id, rawXml, chunkFrom, chunkTo);
                            Log($"Pushed chunk {chunkIndex}/{totalChunks}; total_processed={batchResponse.TotalProcessed}; total_failed={batchResponse.TotalFailed}");

                            processed = batchResponse.TotalProcessed;
                            failed = batchResponse.TotalFailed;
                            UpdateState(
                                processed: processed,
                                failed: failed,
                                message: $"Uploaded {processed:N0} records (chunk {chunkIndex}/{totalChunks})"
                            );

                            await SendHeartbeatLenientAsync(job.Id, $"after chunk {chunkIndex}/{totalChunks}");
                            break;
                        }
                        catch (OperationCanceledException ex) when (!_cts.IsCancellationRequested)
                        {
                            if (attempt >= 3)
                            {
                                throw new TimeoutException(
                                    $"Timed out while processing chunk {chunkIndex}/{totalChunks} ({chunkFrom:yyyy-MM-dd} to {chunkTo:yyyy-MM-dd}) after 3 attempts",
                                    ex
                                );
                            }
                            Log($"Chunk {chunkIndex}/{totalChunks} attempt {attempt} timed out/cancelled; retrying...");
                            await TrySwitchBackendEndpointAsync(ex);
                            await Task.Delay(TimeSpan.FromSeconds(2), _cts.Token);
                        }
                        catch (HttpRequestException ex) when (!_cts.IsCancellationRequested)
                        {
                            if (attempt >= 3)
                            {
                                throw;
                            }
                            Log($"Chunk {chunkIndex}/{totalChunks} attempt {attempt} backend request failed: {ex.Message}. Retrying...");
                            await TrySwitchBackendEndpointAsync(ex);
                            await Task.Delay(TimeSpan.FromSeconds(2), _cts.Token);
                        }
                    }
                }
            }

            if (module != "masters" && module != "vouchers" && module != "all")
            {
                throw new InvalidOperationException($"Unsupported job module '{module}'");
            }

            await CompleteAsync(job.Id);
            Log($"Completed job {job.Id}");
            UpdateState(status: "idle", message: $"Job #{job.Id} completed ({processed:N0} records)", clearJobId: true);
        }
        catch (Exception ex)
        {
            UpdateState(status: "error", message: $"Job #{job.Id} failed: {ex.Message}", lastError: ex.Message);
            Log($"Job {job.Id} failed: {ex}");
            if (ex is HttpRequestException httpEx && !_cts.IsCancellationRequested)
            {
                await TryRecoverAuthSessionAsync($"job {job.Id} failure handling", httpEx);
            }
            try
            {
                await FailAsync(job.Id, ex.Message);
                Log($"Reported failure for job {job.Id}");
            }
            catch (Exception failEx)
            {
                Log($"Failed to report job failure: {failEx.Message}");
            }
        }

        return true;
    }

    private async Task<BatchResponse> RunMastersAsync(
        int jobId,
        string companyName,
        bool includeStock,
        bool includeCostCentres,
        bool useActiveCompanyContext
    )
    {
        var last = new BatchResponse();
        async Task<string> FetchMasterForRunAsync(string masterType)
        {
            var rawXml = await FetchMasterXmlAsync(
                companyName,
                masterType,
                _cts.Token,
                includeCurrentCompany: !useActiveCompanyContext
            );
            var count = EstimateMasterCount(rawXml, masterType);
            if (count <= 0 && RequiresRealMasterRows(masterType) && !useActiveCompanyContext)
            {
                Log($"Master {masterType} returned 0 real records with SVCurrentCompany; retrying with active Tally company context.");
                var activeXml = await FetchMasterXmlAsync(
                    companyName,
                    masterType,
                    _cts.Token,
                    includeCurrentCompany: false
                );
                var activeCount = EstimateMasterCount(activeXml, masterType);
                if (activeCount > 0)
                {
                    useActiveCompanyContext = true;
                    Log($"Master {masterType} active-context retry returned {activeCount:N0} real records; using active Tally context for remaining masters.");
                    return activeXml;
                }
            }
            return rawXml;
        }

        async Task PushMasterAsync(string masterType, string rawXml, string? lookupXml = null)
        {
            var approx = EstimateMasterCount(rawXml, masterType);
            if (RequiresRealMasterRows(masterType) && approx <= 0)
            {
                throw new InvalidOperationException(
                    $"Tally returned 0 real {masterType.Replace("_", " ")} records for '{companyName}'. "
                    + "The response only contained summary data. Open the exact book in Tally and retry."
                );
            }
            UpdateState(message: $"Pushing {masterType.Replace("_", " ")} ({approx:N0} records)");
            Log($"Pushing master {masterType}; xml_len={rawXml.Length}; approx_records={approx}");
            last = await PushMastersBatchAsync(jobId, masterType, rawXml, lookupXml);
            if (last.TotalFailed > 0)
            {
                throw new InvalidOperationException($"Backend reported master import failure after {masterType}: total_failed={last.TotalFailed}");
            }
            UpdateState(
                processed: last.TotalProcessed,
                failed: last.TotalFailed,
                message: $"Uploaded {masterType.Replace("_", " ")} ({last.TotalProcessed:N0} total records)"
            );
            await SendHeartbeatLenientAsync(jobId, $"after master {masterType}");
        }

        UpdateState(message: "Fetching masters from Tally");
        await SendHeartbeatLenientAsync(jobId, "before masters");

        await PushMasterAsync("ledgers", await FetchMasterForRunAsync("ledgers"));
        await PushMasterAsync("groups", await FetchMasterForRunAsync("groups"));
        await PushMasterAsync("voucher_types", await FetchMasterForRunAsync("voucher_types"));

        if (includeStock)
        {
            var stockGroupsXml = await FetchMasterForRunAsync("stock_groups");
            await PushMasterAsync("stock_items", await FetchMasterForRunAsync("stock_items"), stockGroupsXml);
            await PushMasterAsync("godowns", await FetchMasterForRunAsync("godowns"));
            await PushMasterAsync("units", await FetchMasterForRunAsync("units"));
        }
        else
        {
            Log("Stock masters skipped because include_stock=false");
        }

        if (includeCostCentres)
        {
            await PushMasterAsync("cost_centres", await FetchMasterForRunAsync("cost_centres"));
        }
        else
        {
            Log("Cost centre masters skipped because include_cost_centres=false");
        }

        return last;
    }

    private async Task<TallyPrecheckResult> RunTallyPrecheckAsync(int jobId, string companyName, bool includeStock, bool includeCostCentres, string module)
    {
        UpdateState(message: $"Checking Tally company: {companyName}");
        Log($"Tally pre-check started for '{companyName}' module={module}");
        await SendHeartbeatLenientAsync(jobId, "before Tally pre-check");

        var useActiveCompanyContextForMasters = false;
        var ledgersXml = await FetchMasterProbeXmlAsync(companyName, "ledgers", _cts.Token);
        var ledgerCount = EstimateMasterCount(ledgersXml, "ledgers");
        if (ledgerCount <= 0)
        {
            Log($"Tally pre-check found 0 real ledgers with SVCurrentCompany '{companyName}'; retrying with active Tally company context.");
            var activeLedgersXml = await FetchMasterProbeXmlAsync(
                companyName,
                "ledgers",
                _cts.Token,
                includeCurrentCompany: false
            );
            var activeLedgerCount = EstimateMasterCount(activeLedgersXml, "ledgers");
            if (activeLedgerCount > 0)
            {
                ledgersXml = activeLedgersXml;
                ledgerCount = activeLedgerCount;
                useActiveCompanyContextForMasters = true;
                Log($"Tally pre-check active-context retry OK: {ledgerCount:N0} ledgers found for '{companyName}'.");
            }
        }
        if (ledgerCount <= 0)
        {
            throw new InvalidOperationException(
                $"Tally is reachable at http://{_tallyHost}:{_tallyPort}, but company '{companyName}' returned no ledgers. Open the exact company/book in Tally and retry."
            );
        }
        Log($"Tally pre-check OK: {ledgerCount:N0} ledgers found for '{companyName}'");

        if (includeStock)
        {
            var stockXml = await FetchMasterProbeXmlAsync(
                companyName,
                "stock_items",
                _cts.Token,
                includeCurrentCompany: !useActiveCompanyContextForMasters
            );
            Log($"Tally stock pre-check: {EstimateMasterCount(stockXml, "stock_items"):N0} stock items visible");
        }

        if (includeCostCentres)
        {
            var costCentreXml = await FetchMasterProbeXmlAsync(
                companyName,
                "cost_centres",
                _cts.Token,
                includeCurrentCompany: !useActiveCompanyContextForMasters
            );
            Log($"Tally cost centre pre-check: {EstimateMasterCount(costCentreXml, "cost_centres"):N0} cost centres visible");
        }

        UpdateState(message: $"Tally pre-check passed for {companyName}");
        return new TallyPrecheckResult
        {
            UseActiveCompanyContextForMasters = useActiveCompanyContextForMasters,
        };
    }

    private async Task<BatchResponse> PushMastersBatchAsync(int jobId, string masterType, string rawXml, string? lookupXml = null)
    {
        using var client = new HttpClient { BaseAddress = new Uri(_backendBaseUrl + "/"), Timeout = TimeSpan.FromSeconds(_backendPushTimeoutSec) };
        client.DefaultRequestHeaders.Add("x-agent-token", _activeAgentToken);
        using var content = new StringContent(
            JsonSerializer.Serialize(
                new
                {
                    master_type = masterType,
                    xml_text = rawXml,
                    lookup_xml = lookupXml,
                }
            ),
            Encoding.UTF8,
            "application/json"
        );
        using var response = await client.PostAsync($"sync/agent/job/{jobId}/masters-batch", content, _cts.Token);
        await EnsureSuccessWithBodyAsync(response, $"Backend masters batch push ({masterType})", _cts.Token);
        var json = await response.Content.ReadAsStringAsync(_cts.Token);
        return JsonSerializer.Deserialize<BatchResponse>(json, JsonOpts) ?? new BatchResponse();
    }

    private async Task<AgentJob?> PullJobAsync()
    {
        try
        {
            return await PullJobCoreAsync();
        }
        catch (HttpRequestException ex)
        {
            if (await TrySwitchBackendEndpointAsync(ex))
            {
                return await PullJobCoreAsync();
            }
            throw;
        }
    }

    private async Task<string?> GetCompanyNameAsync(int companyId)
    {
        using var response = await _backendClient.GetAsync($"sync/agent/company/{companyId}/name", _cts.Token);
        await EnsureSuccessWithBodyAsync(response, $"Backend company name lookup ({companyId})", _cts.Token);
        var json = await response.Content.ReadAsStringAsync(_cts.Token);
        var company = JsonSerializer.Deserialize<CompanyNameResponse>(json, JsonOpts);
        return company?.TallyCompanyName ?? company?.DisplayName;
    }

    private async Task SendHeartbeatAsync(int jobId)
    {
        try
        {
            using var response = await _backendClient.PostAsync($"sync/agent/job/{jobId}/heartbeat", content: null, _cts.Token);
            await EnsureSuccessWithBodyAsync(response, $"Backend heartbeat ({jobId})", _cts.Token);
            UpdateState(lastHeartbeat: $"{DateTimeOffset.Now:HH:mm:ss zzz} local");
        }
        catch (HttpRequestException ex)
        {
            if (await TrySwitchBackendEndpointAsync(ex))
            {
                using var retryResponse = await _backendClient.PostAsync($"sync/agent/job/{jobId}/heartbeat", content: null, _cts.Token);
                await EnsureSuccessWithBodyAsync(retryResponse, $"Backend heartbeat retry ({jobId})", _cts.Token);
                UpdateState(lastHeartbeat: $"{DateTimeOffset.Now:HH:mm:ss zzz} local");
                return;
            }
            throw;
        }
    }

    private async Task SendHeartbeatLenientAsync(int jobId, string context)
    {
        try
        {
            await SendHeartbeatAsync(jobId);
            Log($"Heartbeat sent for job {jobId} ({context})");
        }
        catch (HttpRequestException ex) when (!_cts.IsCancellationRequested && !IsAuthFailure(ex))
        {
            Log($"Heartbeat skipped for job {jobId} ({context}): {ex.Message}");
        }
        catch (OperationCanceledException ex) when (!_cts.IsCancellationRequested)
        {
            Log($"Heartbeat timed out for job {jobId} ({context}): {ex.Message}");
        }
    }

    private static bool IsAuthFailure(HttpRequestException ex)
        => ex.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden;

    private async Task<bool> TryRecoverAuthSessionAsync(string context, HttpRequestException ex)
    {
        if (!IsAuthFailure(ex))
        {
            return false;
        }

        Log($"Authentication failed during {context}; attempting collector re-pair/re-register flow.");
        try
        {
            await InitializeBackendSessionAsync();
            using var registerContent = new FormUrlEncodedContent(new Dictionary<string, string>
            {
                ["agent_id"] = _agentId,
                ["version"] = CollectorVersion
            });
            await RegisterAgentAsync(registerContent);
            Log("Collector session refreshed after authentication failure.");
            UpdateState(status: "idle", message: "Collector session refreshed; waiting for jobs...");
            return true;
        }
        catch (Exception recoveryEx)
        {
            Log($"Collector session refresh failed: {recoveryEx.Message}");
            UpdateState(status: "error", message: $"Collector authentication failed: {recoveryEx.Message}", lastError: recoveryEx.Message);
            return false;
        }
    }

    private async Task<BatchResponse> PushXmlBatchAsync(int jobId, string rawXml, DateOnly chunkFrom, DateOnly chunkTo)
    {
        using var client = new HttpClient { BaseAddress = new Uri(_backendBaseUrl + "/"), Timeout = TimeSpan.FromSeconds(_backendPushTimeoutSec) };
        client.DefaultRequestHeaders.Add("x-agent-token", _activeAgentToken);
        using var content = new StringContent(
            JsonSerializer.Serialize(
                new
                {
                    xml_text = rawXml,
                    chunk_from = chunkFrom.ToString("yyyy-MM-dd"),
                    chunk_to = chunkTo.ToString("yyyy-MM-dd"),
                }
            ),
            Encoding.UTF8,
            "application/json"
        );
        using var response = await client.PostAsync($"sync/agent/job/{jobId}/xml-batch", content, _cts.Token);
        await EnsureSuccessWithBodyAsync(response, $"Backend voucher XML batch push ({chunkFrom:yyyy-MM-dd} to {chunkTo:yyyy-MM-dd})", _cts.Token);
        var json = await response.Content.ReadAsStringAsync(_cts.Token);
        return JsonSerializer.Deserialize<BatchResponse>(json, JsonOpts) ?? new BatchResponse();
    }

    private async Task CompleteAsync(int jobId)
    {
        try
        {
            using var response = await _backendClient.PostAsync($"sync/agent/job/{jobId}/complete", content: null, _cts.Token);
            await EnsureSuccessWithBodyAsync(response, $"Backend complete ({jobId})", _cts.Token);
        }
        catch (HttpRequestException ex)
        {
            if (await TrySwitchBackendEndpointAsync(ex))
            {
                using var retryResponse = await _backendClient.PostAsync($"sync/agent/job/{jobId}/complete", content: null, _cts.Token);
                await EnsureSuccessWithBodyAsync(retryResponse, $"Backend complete retry ({jobId})", _cts.Token);
                return;
            }
            throw;
        }
    }

    private async Task FailAsync(int jobId, string error)
    {
        var payload = new Dictionary<string, string> { ["error_summary"] = error[..Math.Min(1000, error.Length)] };
        var token = _cts.IsCancellationRequested ? CancellationToken.None : _cts.Token;
        try
        {
            using var content = new FormUrlEncodedContent(payload);
            using var response = await _backendClient.PostAsync($"sync/agent/job/{jobId}/fail", content, token);
            await EnsureSuccessWithBodyAsync(response, $"Backend fail ({jobId})", token);
        }
        catch (HttpRequestException ex)
        {
            if (await TrySwitchBackendEndpointAsync(ex))
            {
                using var retryContent = new FormUrlEncodedContent(payload);
                using var retryResponse = await _backendClient.PostAsync($"sync/agent/job/{jobId}/fail", retryContent, token);
                await EnsureSuccessWithBodyAsync(retryResponse, $"Backend fail retry ({jobId})", token);
                return;
            }
            throw;
        }
    }

    private async Task InitializeBackendSessionAsync()
    {
        var bootstrap = await TryBootstrapAsync();
        if (bootstrap is null)
        {
            bootstrap = await TryResolveBackendFromUserAsync();
        }
        if (bootstrap is not null)
        {
            if (!string.IsNullOrWhiteSpace(bootstrap.ApiBaseUrl))
            {
                var normalized = bootstrap.ApiBaseUrl.Trim().TrimEnd('/');
                if (!string.Equals(normalized, _backendBaseUrl, StringComparison.OrdinalIgnoreCase))
                {
                    SwitchBackendEndpoint(normalized, new InvalidOperationException("Resolved backend from collector bootstrap"));
                }
                PinBackendCandidate(normalized);
            }

            var shouldPair = _forcePairing || bootstrap.PairingRequired || !bootstrap.HasAgentToken || !_hasPersistentAgentToken;
            if (shouldPair)
            {
                await RunPairingFlowAsync(bootstrap);
            }
            else
            {
                Log("Collector already paired; pairing code not required.");
            }
        }
        else if (!_devLocalMode)
        {
            throw new InvalidOperationException(
                "Collector bootstrap failed. Configure COLLECTOR_BOOTSTRAP_URL or BACKEND_BASE_URL for your deployed API."
            );
        }

        await EnsureBackendEndpointAsync();
    }

    private async Task<BootstrapResponse?> TryBootstrapAsync()
    {
        foreach (var bootstrapUrl in _bootstrapUrlCandidates)
        {
            try
            {
                using var client = new HttpClient { Timeout = TimeSpan.FromSeconds(8) };
                var url = $"{bootstrapUrl}?agent_id={Uri.EscapeDataString(_agentId)}";
                using var request = new HttpRequestMessage(HttpMethod.Get, url);
                if (!string.IsNullOrWhiteSpace(_activeAgentToken))
                {
                    request.Headers.Add("x-agent-token", _activeAgentToken);
                }

                using var response = await client.SendAsync(request, _cts.Token);
                if (!response.IsSuccessStatusCode)
                {
                    Log($"Bootstrap {bootstrapUrl} returned {(int)response.StatusCode}");
                    continue;
                }

                var json = await response.Content.ReadAsStringAsync(_cts.Token);
                var bootstrap = JsonSerializer.Deserialize<BootstrapResponse>(json, JsonOpts);
                if (bootstrap is null || string.IsNullOrWhiteSpace(bootstrap.ApiBaseUrl))
                {
                    Log($"Bootstrap {bootstrapUrl} returned invalid payload");
                    continue;
                }
                Log($"Bootstrap succeeded via {bootstrapUrl}; api_base_url={bootstrap.ApiBaseUrl}");
                return bootstrap;
            }
            catch (Exception ex)
            {
                Log($"Bootstrap failed via {bootstrapUrl}: {ex.Message}");
            }
        }

        Log("Bootstrap endpoint unavailable; continuing with fallback endpoint resolution");
        return null;
    }

    private async Task<BootstrapResponse?> TryResolveBackendFromUserAsync()
    {
        var promptedBaseUrl = PromptForBackendBaseUrl();
        if (string.IsNullOrWhiteSpace(promptedBaseUrl))
        {
            Log("Backend URL prompt cancelled; continuing with fallback endpoint resolution");
            return null;
        }

        var normalized = CollectorConfigStore.NormalizeBackendBaseUrl(promptedBaseUrl);
        if (string.IsNullOrWhiteSpace(normalized))
        {
            Log($"Backend URL prompt returned invalid URL: {promptedBaseUrl}");
            UpdateState(status: "error", message: "Invalid backend URL. Restart collector and enter a valid URL.");
            return null;
        }

        Log($"Using manually entered backend endpoint: {normalized}");
        SwitchBackendEndpoint(normalized, new InvalidOperationException("Manual backend URL entered"));
        PinBackendCandidate(normalized);
        RebuildBootstrapCandidates();
        SaveBackendBaseUrl(normalized);
        return await TryBootstrapAsync();
    }

    private async Task RunPairingFlowAsync(BootstrapResponse bootstrap)
    {
        var pairStartPath = string.IsNullOrWhiteSpace(bootstrap.PairStartPath) ? "/api/sync/collector/pair/start" : bootstrap.PairStartPath!;
        var pairPollPath = string.IsNullOrWhiteSpace(bootstrap.PairPollPath) ? "/api/sync/collector/pair/poll" : bootstrap.PairPollPath!;
        var startUrl = BuildAbsolutePath(pairStartPath);
        var pollUrl = BuildAbsolutePath(pairPollPath);

        var startPayload = new PairStartRequest
        {
            AgentId = _agentId,
            CollectorVersion = CollectorVersion,
            MachineName = Environment.MachineName,
            RequestedApiBaseUrl = _backendBaseUrl
        };

        using var startClient = new HttpClient { Timeout = TimeSpan.FromSeconds(12) };
        using var startContent = new StringContent(JsonSerializer.Serialize(startPayload), Encoding.UTF8, "application/json");
        using var startResponse = await startClient.PostAsync(startUrl, startContent, _cts.Token);
        if (!startResponse.IsSuccessStatusCode)
        {
            if (_devLocalMode && startResponse.StatusCode == System.Net.HttpStatusCode.NotFound)
            {
                Log($"Pairing endpoint unavailable at {startUrl}; falling back to shared token in dev mode");
                _activeAgentToken = _sharedAgentToken;
                var oldClient = _backendClient;
                _backendClient = CreateBackendClient(_backendBaseUrl, TimeSpan.FromSeconds(_backendTimeoutSec));
                oldClient.Dispose();
                return;
            }
            var body = await startResponse.Content.ReadAsStringAsync(_cts.Token);
            throw new InvalidOperationException($"Pairing start failed ({(int)startResponse.StatusCode}): {body}");
        }
        var startJson = await startResponse.Content.ReadAsStringAsync(_cts.Token);
        var start = JsonSerializer.Deserialize<PairStartResponse>(startJson, JsonOpts)
            ?? throw new InvalidOperationException("Pairing start failed: empty response");

        Log($"Collector pairing required. Pair code: {start.PairCode}");
        Log(bootstrap.VerifyHint ?? "Open Sync page and enter the collector pair code.");
        UpdateState(status: "error", message: $"Pair collector using code: {start.PairCode}");

        while (!_cts.IsCancellationRequested)
        {
            await Task.Delay(TimeSpan.FromSeconds(Math.Max(2, start.PollIntervalSeconds)), _cts.Token);

            using var pollClient = new HttpClient { Timeout = TimeSpan.FromSeconds(12) };
            using var pollContent = new StringContent(
                JsonSerializer.Serialize(new PairPollRequest { PairCode = start.PairCode ?? string.Empty, AgentId = _agentId }),
                Encoding.UTF8,
                "application/json");
            using var pollResponse = await pollClient.PostAsync(pollUrl, pollContent, _cts.Token);
            if (!pollResponse.IsSuccessStatusCode)
            {
                Log($"Pairing poll returned {(int)pollResponse.StatusCode}");
                continue;
            }

            var pollJson = await pollResponse.Content.ReadAsStringAsync(_cts.Token);
            var poll = JsonSerializer.Deserialize<PairPollResponse>(pollJson, JsonOpts);
            if (poll is null)
            {
                continue;
            }

            if (string.Equals(poll.Status, "pending", StringComparison.OrdinalIgnoreCase))
            {
                UpdateState(message: $"Waiting for pairing approval ({start.PairCode})...");
                continue;
            }

            if (string.Equals(poll.Status, "paired", StringComparison.OrdinalIgnoreCase)
                && !string.IsNullOrWhiteSpace(poll.AgentToken)
                && !string.IsNullOrWhiteSpace(poll.ApiBaseUrl))
            {
                _activeAgentToken = poll.AgentToken.Trim();
                SaveCredentials(new CollectorCredentials
                {
                    ApiBaseUrl = poll.ApiBaseUrl.Trim().TrimEnd('/'),
                    AgentToken = _activeAgentToken
                });
                _hasPersistentAgentToken = true;

                if (!string.Equals(_backendBaseUrl, poll.ApiBaseUrl.Trim().TrimEnd('/'), StringComparison.OrdinalIgnoreCase))
                {
                    SwitchBackendEndpoint(poll.ApiBaseUrl.Trim().TrimEnd('/'), new InvalidOperationException("Collector paired"));
                }
                else
                {
                    var previous = _backendClient;
                    _backendClient = CreateBackendClient(_backendBaseUrl, TimeSpan.FromSeconds(_backendTimeoutSec));
                    previous.Dispose();
                }
                PinBackendCandidate(_backendBaseUrl);

                Log("Collector paired successfully");
                UpdateState(status: "idle", message: "Collector paired successfully. Waiting for jobs...");
                return;
            }

            if (string.Equals(poll.Status, "expired", StringComparison.OrdinalIgnoreCase))
            {
                throw new InvalidOperationException($"Collector pair code expired ({start.PairCode}). Restart collector to generate a new code.");
            }

            if (string.Equals(poll.Status, "claimed", StringComparison.OrdinalIgnoreCase))
            {
                throw new InvalidOperationException("Collector pair code already used. Restart collector to generate a new code.");
            }

            throw new InvalidOperationException($"Pairing failed: {poll.Detail ?? poll.Status ?? "unknown"}");
        }
    }

    private string BuildAbsolutePath(string path)
    {
        if (Uri.TryCreate(path, UriKind.Absolute, out var absolute))
        {
            return absolute.ToString();
        }
        var relative = path.StartsWith('/') ? path : "/" + path;
        var root = _backendBaseUrl;
        var apiSuffix = "/api";
        if (root.EndsWith(apiSuffix, StringComparison.OrdinalIgnoreCase))
        {
            root = root[..^apiSuffix.Length];
        }
        return root.TrimEnd('/') + relative;
    }

    private CollectorCredentials? LoadCredentials()
    {
        try
        {
            if (!File.Exists(_credentialsPath))
            {
                return null;
            }
            var json = File.ReadAllText(_credentialsPath);
            var parsed = JsonSerializer.Deserialize<CollectorCredentials>(json, JsonOpts);
            if (parsed is null)
            {
                return null;
            }
            if (string.IsNullOrWhiteSpace(parsed.ApiBaseUrl) || !Uri.TryCreate(parsed.ApiBaseUrl, UriKind.Absolute, out _))
            {
                return null;
            }
            parsed.ApiBaseUrl = parsed.ApiBaseUrl.Trim().TrimEnd('/');
            return parsed;
        }
        catch (Exception ex)
        {
            Log($"Failed to load collector credentials: {ex.Message}");
            return null;
        }
    }

    private void SaveCredentials(CollectorCredentials credentials)
    {
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(_credentialsPath)!);
            var json = JsonSerializer.Serialize(credentials);
            File.WriteAllText(_credentialsPath, json);
            Log($"Saved collector credentials to {_credentialsPath}");
        }
        catch (Exception ex)
        {
            Log($"Failed to save collector credentials: {ex.Message}");
        }
    }

    private void SaveBackendBaseUrl(string apiBaseUrl)
    {
        var existing = LoadCredentials() ?? new CollectorCredentials();
        existing.ApiBaseUrl = apiBaseUrl.Trim().TrimEnd('/');
        if (_hasPersistentAgentToken && string.IsNullOrWhiteSpace(existing.AgentToken))
        {
            existing.AgentToken = _activeAgentToken;
        }
        SaveCredentials(existing);

        var config = CollectorConfigStore.Load(Log) ?? new CollectorRuntimeConfig();
        config.BackendBaseUrl = apiBaseUrl.Trim().TrimEnd('/');
        config.TallyHost = CollectorConfigStore.NormalizeTallyHost(config.TallyHost) ?? _tallyHost;
        config.TallyPort = CollectorConfigStore.NormalizeTallyPort(config.TallyPort) ?? _tallyPort;
        CollectorConfigStore.Save(config, Log);
    }

    private async Task<AgentJob?> PullJobCoreAsync()
    {
        using var response = await _backendClient.GetAsync(
            $"sync/agent/job?agent_id={Uri.EscapeDataString(_agentId)}&capabilities=masters,vouchers",
            _cts.Token
        );
        if (response.StatusCode == System.Net.HttpStatusCode.NoContent)
        {
            return null;
        }
        await EnsureSuccessWithBodyAsync(response, "Backend job poll", _cts.Token);
        var json = await response.Content.ReadAsStringAsync(_cts.Token);
        if (string.IsNullOrWhiteSpace(json) || json.Trim() == "null")
        {
            return null;
        }
        return JsonSerializer.Deserialize<AgentJob>(json, JsonOpts);
    }

    private async Task<AgentPollStatus?> GetPollStatusAsync()
    {
        try
        {
            using var response = await _backendClient.GetAsync(
                $"sync/agent/job/status?agent_id={Uri.EscapeDataString(_agentId)}&capabilities=masters,vouchers",
                _cts.Token
            );
            await EnsureSuccessWithBodyAsync(response, "Backend job status", _cts.Token);
            var json = await response.Content.ReadAsStringAsync(_cts.Token);
            return JsonSerializer.Deserialize<AgentPollStatus>(json, JsonOpts);
        }
        catch (Exception ex) when (!_cts.IsCancellationRequested)
        {
            Log($"Job status diagnostic failed: {ex.Message}");
            return null;
        }
    }

    private async Task RegisterAgentAsync(FormUrlEncodedContent content)
    {
        try
        {
            using var response = await _backendClient.PostAsync("sync/agent/register", content, _cts.Token);
            await EnsureSuccessWithBodyAsync(response, "Backend agent registration", _cts.Token);
        }
        catch (HttpRequestException ex)
        {
            if (await TrySwitchBackendEndpointAsync(ex))
            {
                using var retryContent = new FormUrlEncodedContent(new Dictionary<string, string>
                {
                    ["agent_id"] = _agentId,
                    ["version"] = CollectorVersion
                });
                using var retryResponse = await _backendClient.PostAsync("sync/agent/register", retryContent, _cts.Token);
                await EnsureSuccessWithBodyAsync(retryResponse, "Backend agent registration retry", _cts.Token);
                return;
            }
            throw;
        }
    }

    private async Task EnsureBackendEndpointAsync()
    {
        if (await ProbeBackendAsync(_backendBaseUrl))
        {
            return;
        }
        await TrySwitchBackendEndpointAsync();
    }

    private async Task<bool> TrySwitchBackendEndpointAsync(Exception? sourceError = null)
    {
        if (sourceError is HttpRequestException httpError && httpError.StatusCode.HasValue)
        {
            // Backend responded but rejected the request (for example 401/404/500).
            // Do not fail over to another endpoint for application-level errors.
            return false;
        }

        foreach (var candidate in _backendCandidates)
        {
            if (string.Equals(candidate, _backendBaseUrl, StringComparison.OrdinalIgnoreCase))
            {
                continue;
            }

            if (!await ProbeBackendAsync(candidate))
            {
                continue;
            }

            SwitchBackendEndpoint(candidate, sourceError);
            return true;
        }
        return false;
    }

    private void SwitchBackendEndpoint(string candidate, Exception? sourceError = null)
    {
        var previous = _backendBaseUrl;
        _backendBaseUrl = candidate;
        var oldClient = _backendClient;
        _backendClient = CreateBackendClient(_backendBaseUrl, TimeSpan.FromSeconds(_backendTimeoutSec));
        oldClient.Dispose();

        var reason = sourceError is null ? "backend probe failed for current endpoint" : sourceError.Message;
        Log($"Switched backend endpoint from {previous} to {_backendBaseUrl} ({reason})");
        UpdateState(message: $"Backend endpoint updated to {_backendBaseUrl}");
    }

    private void PinBackendCandidate(string candidate)
    {
        var normalized = candidate.Trim().TrimEnd('/');
        if (!Uri.TryCreate(normalized, UriKind.Absolute, out _))
        {
            return;
        }
        _backendCandidates.Clear();
        _backendCandidates.Add(normalized);
    }

    private void RebuildBootstrapCandidates()
    {
        _bootstrapUrlCandidates.Clear();
        foreach (var candidate in BuildBootstrapCandidates(
                     (Environment.GetEnvironmentVariable("COLLECTOR_BOOTSTRAP_URL") ?? string.Empty).Trim(),
                     _backendCandidates))
        {
            _bootstrapUrlCandidates.Add(candidate);
        }
        Log($"Bootstrap candidates updated: {string.Join(", ", _bootstrapUrlCandidates)}");
    }

    private async Task<bool> ProbeBackendAsync(string baseUrl)
    {
        try
        {
            using var probeClient = new HttpClient
            {
                BaseAddress = new Uri(baseUrl + "/"),
                Timeout = TimeSpan.FromSeconds(2)
            };
            using var response = await probeClient.GetAsync("health", _cts.Token);
            return response.IsSuccessStatusCode;
        }
        catch
        {
            return false;
        }
    }

    private HttpClient CreateBackendClient(string baseUrl, TimeSpan timeout)
    {
        var client = new HttpClient
        {
            BaseAddress = new Uri(baseUrl + "/"),
            Timeout = timeout
        };
        client.DefaultRequestHeaders.Add("x-agent-token", _activeAgentToken);
        return client;
    }

    private static IEnumerable<string> BuildBackendCandidates(string configuredBaseUrl, string? storedBaseUrl, bool includeLocalFallbacks)
    {
        var candidates = new List<string>();

        void Add(string? value)
        {
            if (string.IsNullOrWhiteSpace(value))
            {
                return;
            }

            var normalized = value.Trim().TrimEnd('/');
            if (!Uri.TryCreate(normalized, UriKind.Absolute, out _))
            {
                return;
            }

            if (!candidates.Contains(normalized, StringComparer.OrdinalIgnoreCase))
            {
                candidates.Add(normalized);
            }
        }

        Add(configuredBaseUrl);
        Add(storedBaseUrl);

        var includeLoopbackFallbacks = includeLocalFallbacks && string.IsNullOrWhiteSpace(configuredBaseUrl);
        if (!includeLoopbackFallbacks && includeLocalFallbacks && Uri.TryCreate(configuredBaseUrl, UriKind.Absolute, out var configuredUri))
        {
            includeLoopbackFallbacks = configuredUri.IsLoopback;
        }

        if (includeLoopbackFallbacks)
        {
            Add("http://127.0.0.1:8016/api");
            Add("http://127.0.0.1:8014/api");
            Add("http://127.0.0.1:8012/api");
            Add("http://localhost:8016/api");
            Add("http://localhost:8014/api");
            Add("http://localhost:8012/api");
        }

        if (candidates.Count == 0)
        {
            if (includeLocalFallbacks)
            {
                candidates.Add("http://127.0.0.1:8016/api");
            }
        }
        return candidates;
    }

    private static IEnumerable<string> BuildBootstrapCandidates(string configuredBootstrapUrl, IEnumerable<string> backendCandidates)
    {
        var candidates = new List<string>();

        void Add(string? value)
        {
            if (string.IsNullOrWhiteSpace(value))
            {
                return;
            }
            var normalized = value.Trim().TrimEnd('/');
            if (!Uri.TryCreate(normalized, UriKind.Absolute, out _))
            {
                return;
            }
            if (!candidates.Contains(normalized, StringComparer.OrdinalIgnoreCase))
            {
                candidates.Add(normalized);
            }
        }

        Add(configuredBootstrapUrl);

        foreach (var backend in backendCandidates)
        {
            if (!Uri.TryCreate(backend, UriKind.Absolute, out var uri))
            {
                continue;
            }
            var root = uri.GetLeftPart(UriPartial.Authority).TrimEnd('/');
            Add($"{root}/api/sync/collector/bootstrap");
        }

        return candidates;
    }

    private static string? PromptForBackendBaseUrl()
    {
        string? result = null;
        var thread = new Thread(() =>
        {
            using var form = new Form
            {
                Text = "Tally Collector V2 - Backend URL",
                StartPosition = FormStartPosition.CenterScreen,
                Width = 560,
                Height = 230,
                FormBorderStyle = FormBorderStyle.FixedDialog,
                MaximizeBox = false,
                MinimizeBox = false,
            };

            var label = new Label
            {
                Left = 18,
                Top = 18,
                Width = 510,
                Height = 72,
                Text = "Collector cannot find the Edox backend on this computer.\r\n\r\nEnter the backend API URL from the system where backend is running.\r\nExample: http://192.168.1.10:8016/api",
            };
            var textBox = new TextBox
            {
                Left = 18,
                Top = 100,
                Width = 510,
                Text = "http://SERVER-IP:8016/api",
            };
            var ok = new Button
            {
                Text = "Save",
                Left = 354,
                Width = 82,
                Top = 145,
                DialogResult = DialogResult.OK,
            };
            var cancel = new Button
            {
                Text = "Cancel",
                Left = 446,
                Width = 82,
                Top = 145,
                DialogResult = DialogResult.Cancel,
            };

            form.Controls.Add(label);
            form.Controls.Add(textBox);
            form.Controls.Add(ok);
            form.Controls.Add(cancel);
            form.AcceptButton = ok;
            form.CancelButton = cancel;

            if (form.ShowDialog() == DialogResult.OK)
            {
                result = textBox.Text;
            }
        });
        thread.SetApartmentState(ApartmentState.STA);
        thread.Start();
        thread.Join();
        return result;
    }

    private async Task<string> FetchMasterProbeXmlAsync(
        string companyName,
        string masterType,
        CancellationToken cancellationToken,
        bool includeCurrentCompany = true
    )
    {
        var (collectionId, tallyType) = masterType switch
        {
            "ledgers" => ("Collector Precheck Ledgers", "Ledger"),
            "stock_items" => ("Collector Precheck Stock Items", "StockItem"),
            "cost_centres" => ("Collector Precheck Cost Centres", "CostCentre"),
            _ => throw new InvalidOperationException($"Unsupported pre-check master type '{masterType}'"),
        };

        return await PostTallyXmlAsync(
            BuildMasterCollectionXml(companyName, collectionId, tallyType, "NAME", includeCurrentCompany),
            $"checking {masterType.Replace("_", " ")} in Tally company '{companyName}'",
            cancellationToken
        );
    }

    private async Task<string> FetchMasterXmlAsync(
        string companyName,
        string masterType,
        CancellationToken cancellationToken,
        bool includeCurrentCompany = true
    )
    {
        var (collectionId, tallyType, fetchFields) = masterType switch
        {
            "ledgers" => ("All Ledgers", "Ledger", "NAME, PARENT, PRIMARYGROUP, OPENINGBALANCE, CLOSINGBALANCE, LEDGERGSTIN, ADDRESS, LEDSTATENAME, PINCODE, INCOMETAXNUMBER, LEDGERMOBILE, EMAIL"),
            "stock_items" => ("All Stock Items", "StockItem", "NAME, PARENT, CATEGORY, BASEUNITS, ADDITIONALUNITS, CONVERSION, OPENINGBALANCE, OPENINGVALUE, OPENINGRATE, BATCHALLOCATIONS.GODOWNNAME, BATCHALLOCATIONS.BATCHNAME, BATCHALLOCATIONS.OPENINGBALANCE, BATCHALLOCATIONS.OPENINGVALUE, BATCHALLOCATIONS.OPENINGRATE, GSTAPPLICABLE, GSTTYPEOFSUPPLY, GSTREPUOM, GSTDETAILS.APPLICABLEFROM, GSTDETAILS.SRCOFGSTDETAILS, GSTDETAILS.TAXABILITY, GSTDETAILS.STATEWISEDETAILS.STATENAME, GSTDETAILS.STATEWISEDETAILS.RATEDETAILS.GSTRATEDUTYHEAD, GSTDETAILS.STATEWISEDETAILS.RATEDETAILS.GSTRATE, GSTDETAILS.STATEWISEDETAILS.RATEDETAILS.GSTRATEPERUNIT, HSNDETAILS.APPLICABLEFROM, HSNDETAILS.SRCOFHSNDETAILS, HSNDETAILS.HSNCODE, REPORTINGUOMDETAILS.APPLICABLEFROM, REPORTINGUOMDETAILS.REPORTINGUOMNAME"),
            "stock_groups" => ("All Stock Groups", "StockGroup", "NAME, PARENT, GSTAPPLICABLE, GSTTYPEOFSUPPLY, GSTREPUOM, GSTDETAILS.APPLICABLEFROM, GSTDETAILS.SRCOFGSTDETAILS, GSTDETAILS.TAXABILITY, GSTDETAILS.STATEWISEDETAILS.STATENAME, GSTDETAILS.STATEWISEDETAILS.RATEDETAILS.GSTRATEDUTYHEAD, GSTDETAILS.STATEWISEDETAILS.RATEDETAILS.GSTRATE, GSTDETAILS.STATEWISEDETAILS.RATEDETAILS.GSTRATEPERUNIT, HSNDETAILS.APPLICABLEFROM, HSNDETAILS.SRCOFHSNDETAILS, HSNDETAILS.HSNCODE, REPORTINGUOMDETAILS.APPLICABLEFROM, REPORTINGUOMDETAILS.REPORTINGUOMNAME"),
            "groups" => ("All Groups", "Group", "NAME, PARENT, PRIMARYGROUP, ISREVENUE, BASICGROUPISCALCULABLE"),
            "voucher_types" => ("All Voucher Types", "VoucherType", "NAME, PARENT, NUMBERINGMETHOD"),
            "godowns" => ("All Godowns", "Godown", "NAME, PARENT, ADDRESS"),
            "cost_centres" => ("All Cost Centres", "CostCentre", "NAME, PARENT, CATEGORY"),
            "units" => ("All Units", "Unit", "SYMBOL, FORMALNAME, ISSIMPLEUNIT"),
            _ => throw new InvalidOperationException($"Unsupported master type '{masterType}'"),
        };

        UpdateState(message: $"Fetching {masterType.Replace("_", " ")} from Tally");
        Log(includeCurrentCompany
            ? $"Fetching master {masterType}"
            : $"Fetching master {masterType} using active Tally company context");
        return await PostTallyXmlAsync(
            BuildMasterCollectionXml(companyName, collectionId, tallyType, fetchFields, includeCurrentCompany),
            includeCurrentCompany
                ? $"fetching {masterType.Replace("_", " ")} from Tally company '{companyName}'"
                : $"fetching {masterType.Replace("_", " ")} from active Tally company for '{companyName}'",
            cancellationToken
        );
    }

    private static string BuildMasterCollectionXml(
        string companyName,
        string collectionId,
        string tallyType,
        string fetchFields,
        bool includeCurrentCompany = true
    )
    {
        var currentCompanyLine = includeCurrentCompany
            ? $"  <SVCURRENTCOMPANY>{Escape(companyName)}</SVCURRENTCOMPANY>{Environment.NewLine}"
            : string.Empty;

        return $"""
<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>{Escape(collectionId)}</ID></HEADER>
<BODY><DESC>
<STATICVARIABLES>
  <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
{currentCompanyLine}
</STATICVARIABLES>
<TDL><TDLMESSAGE>
  <COLLECTION NAME="{Escape(collectionId)}" ISMODIFY="No">
    <TYPE>{Escape(tallyType)}</TYPE>
    <FETCH>{fetchFields}</FETCH>
  </COLLECTION>
</TDLMESSAGE></TDL>
</DESC></BODY></ENVELOPE>
""";
    }

    private static int EstimateMasterCount(string rawXml, string masterType)
    {
        if (string.IsNullOrWhiteSpace(rawXml))
        {
            return 0;
        }
        var tag = masterType switch
        {
            "ledgers" => "LEDGER",
            "stock_items" => "STOCKITEM",
            "stock_groups" => "STOCKGROUP",
            "groups" => "GROUP",
            "voucher_types" => "VOUCHERTYPE",
            "godowns" => "GODOWN",
            "cost_centres" => "COSTCENTRE",
            "units" => "UNIT",
            _ => "",
        };
        if (string.IsNullOrWhiteSpace(tag))
        {
            return 0;
        }

        var count = 0;
        var matches = Regex.Matches(rawXml, $@"<{tag}\b[\s\S]*?</{tag}>", RegexOptions.IgnoreCase);
        foreach (Match match in matches)
        {
            if (LooksLikeRealMasterElement(match.Value, masterType))
            {
                count++;
            }
        }
        return count;
    }

    private static bool LooksLikeRealMasterElement(string elementXml, string masterType)
    {
        if (string.IsNullOrWhiteSpace(elementXml))
        {
            return false;
        }

        if (Regex.IsMatch(elementXml, @"\bNAME\s*=", RegexOptions.IgnoreCase)
            || Regex.IsMatch(elementXml, @"<NAME(?:\s[^>]*)?>\s*[^<\s]", RegexOptions.IgnoreCase))
        {
            return true;
        }

        return masterType == "units"
            && Regex.IsMatch(elementXml, @"<SYMBOL(?:\s[^>]*)?>\s*[^<\s]", RegexOptions.IgnoreCase);
    }

    private static bool RequiresRealMasterRows(string masterType)
        => masterType is "ledgers" or "groups" or "voucher_types";

    private async Task<string> FetchVouchersXmlAsync(
        string companyName,
        DateOnly fromDate,
        DateOnly toDate,
        bool includeStock,
        bool includeCostCentres,
        CancellationToken cancellationToken
    )
    {
        var fetchFields = BuildFetchFields(includeStock, includeCostCentres);
        if (_voucherFetchMode is "legacy" or "legacy_first")
        {
            Log($"Voucher fetch using built-in Voucher Register first ({fromDate:yyyy-MM-dd} to {toDate:yyyy-MM-dd})");
            var legacyFirst = await FetchVoucherRegisterXmlAsync(companyName, fromDate, toDate, cancellationToken);
            if (_voucherFetchMode == "legacy" || EstimateVoucherCount(legacyFirst) > 0)
            {
                return legacyFirst;
            }
            Log("Voucher Register returned 0 vouchers; trying collection export because mode=legacy_first");
        }

        var filtered = await PostTallyXmlAsync(
            BuildCollectionXml(companyName, fromDate, toDate, fetchFields),
            $"fetching vouchers from '{companyName}' ({fromDate:yyyy-MM-dd} to {toDate:yyyy-MM-dd})",
            cancellationToken
        );
        if (EstimateVoucherCount(filtered) > 0)
        {
            return filtered;
        }

        Log("Collection export returned 0 vouchers; retrying with Voucher Register");

        var legacy = await FetchVoucherRegisterXmlAsync(companyName, fromDate, toDate, cancellationToken);
        if (EstimateVoucherCount(legacy) > 0 || !_allowUnfilteredFallback)
        {
            return legacy;
        }

        Log("Voucher Register also returned 0 vouchers; retrying unfiltered fallback (enabled)");

        return await PostTallyXmlAsync(
            BuildCollectionXml(companyName, fromDate, toDate, fetchFields, includeFilter: false),
            $"fetching unfiltered vouchers from '{companyName}' ({fromDate:yyyy-MM-dd} to {toDate:yyyy-MM-dd})",
            cancellationToken
        );
    }

    private static List<(DateOnly From, DateOnly To)> BuildChunks(DateOnly from, DateOnly to, int chunkDays)
    {
        var chunks = new List<(DateOnly From, DateOnly To)>();
        var cur = from;
        while (cur <= to)
        {
            var end = cur.AddDays(chunkDays - 1);
            if (end > to)
            {
                end = to;
            }
            chunks.Add((cur, end));
            cur = end.AddDays(1);
        }
        return chunks;
    }

    private static int EstimateVoucherCount(string rawXml)
    {
        if (string.IsNullOrWhiteSpace(rawXml))
        {
            return 0;
        }

        var matches = Regex.Matches(rawXml, @"<VOUCHER\b[\s\S]*?</VOUCHER>", RegexOptions.IgnoreCase);
        var count = 0;
        foreach (Match match in matches)
        {
            var body = match.Value;
            if (body.Contains("<VOUCHERNUMBER>", StringComparison.OrdinalIgnoreCase)
                || body.Contains("<VOUCHERTYPENAME>", StringComparison.OrdinalIgnoreCase)
                || body.Contains("<DATE>", StringComparison.OrdinalIgnoreCase)
                || body.Contains("<GUID>", StringComparison.OrdinalIgnoreCase))
            {
                count++;
            }
        }
        return count;
    }

    private static string BuildCollectionXml(string companyName, DateOnly fromDate, DateOnly toDate, string fetchFields, bool includeFilter = true)
    {
        var filterLine = includeFilter ? "<FILTERS>DateRange</FILTERS>" : string.Empty;
        var formulaLine = includeFilter ? "<SYSTEM TYPE=\"Formulae\" NAME=\"DateRange\">$$ISBETWEEN:$DATE:##SVFROMDATE:##SVTODATE</SYSTEM>" : string.Empty;
        return $"""
<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>VouchersExport</ID></HEADER>
<BODY><DESC>
<STATICVARIABLES>
  <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
  <SVCURRENTCOMPANY>{Escape(companyName)}</SVCURRENTCOMPANY>
  <SVFROMDATE>{fromDate:yyyyMMdd}</SVFROMDATE>
  <SVTODATE>{toDate:yyyyMMdd}</SVTODATE>
</STATICVARIABLES>
<TDL><TDLMESSAGE>
  <COLLECTION NAME="VouchersExport" ISMODIFY="No">
    <TYPE>Voucher</TYPE>
    {filterLine}
    <FETCH>{fetchFields}</FETCH>
  </COLLECTION>
  {formulaLine}
</TDLMESSAGE></TDL>
</DESC></BODY></ENVELOPE>
""";
    }

    private async Task<string> FetchVoucherRegisterXmlAsync(
        string companyName,
        DateOnly fromDate,
        DateOnly toDate,
        CancellationToken cancellationToken
    )
    {
        try
        {
            return await PostTallyXmlAsync(
                BuildLegacyXml(companyName, fromDate, toDate),
                $"fetching voucher register from '{companyName}' ({fromDate:yyyy-MM-dd} to {toDate:yyyy-MM-dd})",
                cancellationToken
            );
        }
        catch (InvalidOperationException ex) when (IsCurrentCompanySetError(ex))
        {
            Log($"Voucher Register could not set SVCurrentCompany to '{companyName}'; retrying with active Tally company context.");
            return await PostTallyXmlAsync(
                BuildLegacyXml(companyName, fromDate, toDate, includeCurrentCompany: false),
                $"fetching voucher register from active Tally company for '{companyName}' ({fromDate:yyyy-MM-dd} to {toDate:yyyy-MM-dd})",
                cancellationToken
            );
        }
    }

    private static string BuildLegacyXml(
        string companyName,
        DateOnly fromDate,
        DateOnly toDate,
        bool includeCurrentCompany = true
    )
    {
        var currentCompanyLine = includeCurrentCompany
            ? $"  <SVCURRENTCOMPANY>{Escape(companyName)}</SVCURRENTCOMPANY>{Environment.NewLine}"
            : string.Empty;

        return $"""
<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Data</TYPE><ID>Voucher Register</ID></HEADER>
<BODY><DESC>
<STATICVARIABLES>
  <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
{currentCompanyLine}  <SVFROMDATE>{fromDate:yyyyMMdd}</SVFROMDATE>
  <SVTODATE>{toDate:yyyyMMdd}</SVTODATE>
</STATICVARIABLES>
</DESC></BODY></ENVELOPE>
""";
    }

    private static bool IsCurrentCompanySetError(Exception ex)
    {
        var message = ex.ToString();
        return message.Contains("SVCurrentCompany", StringComparison.OrdinalIgnoreCase)
            || (message.Contains("Could not set", StringComparison.OrdinalIgnoreCase)
                && message.Contains("CurrentCompany", StringComparison.OrdinalIgnoreCase));
    }

    private async Task<string> PostTallyXmlAsync(string xml, string operation, CancellationToken cancellationToken)
    {
        try
        {
            using var content = new StringContent(xml, Encoding.UTF8, "application/xml");
            using var response = await _tallyClient.PostAsync("", content, cancellationToken);
            if (!response.IsSuccessStatusCode)
            {
                var body = await response.Content.ReadAsStringAsync(cancellationToken);
                throw new InvalidOperationException(
                    $"Tally {operation} failed ({(int)response.StatusCode} {response.ReasonPhrase}). {TrimForLog(body)}"
                );
            }

            var responseXml = await response.Content.ReadAsStringAsync(cancellationToken);
            var lineError = ExtractTallyLineError(responseXml);
            if (!string.IsNullOrWhiteSpace(lineError))
            {
                throw new InvalidOperationException($"Tally {operation} returned error: {lineError}");
            }
            return responseXml;
        }
        catch (TaskCanceledException ex) when (!cancellationToken.IsCancellationRequested)
        {
            throw new TimeoutException(
                $"Timed out while {operation}. Check that Tally is open and responding on http://{_tallyHost}:{_tallyPort}.",
                ex
            );
        }
        catch (HttpRequestException ex)
        {
            throw new InvalidOperationException(
                $"Cannot reach Tally at http://{_tallyHost}:{_tallyPort} while {operation}. Start Tally and enable the XML/HTTP server on port {_tallyPort}. {ex.Message}",
                ex
            );
        }
    }

    private static async Task EnsureSuccessWithBodyAsync(HttpResponseMessage response, string operation, CancellationToken cancellationToken)
    {
        if (response.IsSuccessStatusCode)
        {
            return;
        }
        var body = await response.Content.ReadAsStringAsync(cancellationToken);
        throw new HttpRequestException(
            $"{operation} failed ({(int)response.StatusCode} {response.ReasonPhrase}): {TrimForLog(body)}",
            null,
            response.StatusCode
        );
    }

    private static string? ExtractTallyLineError(string xml)
    {
        if (string.IsNullOrWhiteSpace(xml))
        {
            return null;
        }
        var match = Regex.Match(xml, @"<LINEERROR>(.*?)</LINEERROR>", RegexOptions.IgnoreCase | RegexOptions.Singleline);
        if (!match.Success)
        {
            return null;
        }
        return WebUtility.HtmlDecode(match.Groups[1].Value).Trim();
    }

    private static string TrimForLog(string? value, int maxLength = 500)
    {
        var normalized = Regex.Replace(value ?? string.Empty, @"\s+", " ").Trim();
        if (normalized.Length <= maxLength)
        {
            return normalized;
        }
        return normalized[..maxLength] + "...";
    }

    private void UpdateState(
        string? status = null,
        string? message = null,
        int? jobId = null,
        int? runId = null,
        int? processed = null,
        int? failed = null,
        string? lastError = null,
        string? lastHeartbeat = null,
        bool clearJobId = false,
        bool clearRunId = false)
    {
        lock (_sync)
        {
            if (status is not null) State.Status = status;
            if (message is not null) State.Message = message;
            if (processed.HasValue) State.Processed = processed.Value;
            if (failed.HasValue) State.Failed = failed.Value;
            if (lastError is not null) State.LastError = lastError;
            if (lastHeartbeat is not null) State.LastHeartbeat = lastHeartbeat;
            if (clearRunId)
            {
                State.RunId = null;
            }
            else if (runId.HasValue)
            {
                State.RunId = runId;
            }
            if (clearJobId)
            {
                State.JobId = null;
            }
            else if (jobId.HasValue)
            {
                State.JobId = jobId;
            }
        }
        SafeRaiseStateChanged();
    }

    private void Log(string message)
    {
        var now = DateTimeOffset.Now;
        var utc = now.UtcDateTime;
        var displayLine = $"[{now:HH:mm:ss zzz} local | {utc:HH:mm:ss}Z] {message}";
        var line = $"[{now:yyyy-MM-dd HH:mm:ss zzz} local | {utc:yyyy-MM-dd HH:mm:ss}Z] {message}";
        lock (_sync)
        {
            _logs.Add(displayLine);
            if (_logs.Count > 500)
            {
                _logs.RemoveRange(0, _logs.Count - 500);
            }
        }
        try
        {
            File.AppendAllText(_logFilePath, line + Environment.NewLine);
        }
        catch
        {
            // Ignore file I/O logging failures; in-memory logs still work.
        }
        SafeRaiseStateChanged();
    }

    private void SafeRaiseStateChanged()
    {
        try
        {
            StateChanged?.Invoke();
        }
        catch (Exception ex)
        {
            try
            {
                File.AppendAllText(_logFilePath, $"[{DateTime.Now:yyyy-MM-dd HH:mm:ss}] StateChanged handler error: {ex}{Environment.NewLine}");
            }
            catch
            {
                // Ignore secondary logging failures
            }
        }
    }

    public void Dispose()
    {
        _cts.Cancel();
        _backendClient.Dispose();
        _tallyClient.Dispose();
        _cts.Dispose();
    }

    private static int ParseInt(string envVar, int fallback)
        => int.TryParse(Environment.GetEnvironmentVariable(envVar), out var value) ? value : fallback;

    private static int? ParseNullableInt(string envVar)
        => int.TryParse(Environment.GetEnvironmentVariable(envVar), out var value) ? value : null;

    private static bool ParseBool(string envVar, bool fallback)
        => (Environment.GetEnvironmentVariable(envVar) ?? string.Empty).Trim().ToLowerInvariant() switch
        {
            "1" or "true" or "yes" => true,
            "0" or "false" or "no" => false,
            _ => fallback,
        };

    private static string ParseVoucherFetchMode(string envVar, string fallback)
    {
        var raw = (Environment.GetEnvironmentVariable(envVar) ?? string.Empty).Trim().ToLowerInvariant();
        return raw switch
        {
            "legacy" or "voucher_register" or "safe" => "legacy",
            "legacy_first" or "safe_first" => "legacy_first",
            "tdl_first" or "collection" or "custom" => "tdl_first",
            _ => fallback,
        };
    }

    private static DateOnly? ParseDate(string? raw)
        => DateOnly.TryParse(raw, out var value) ? value : null;

    private static string Escape(string value)
        => System.Security.SecurityElement.Escape(value) ?? value;

    private static string BuildFetchFields(bool includeStock, bool includeCostCentres)
    {
        if (includeStock && includeCostCentres)
        {
            return FetchFields;
        }

        var parts = FetchFields.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        var selected = new List<string>(parts.Length);
        foreach (var raw in parts)
        {
            var field = raw.Trim();
            if (!includeStock && IsStockField(field))
            {
                continue;
            }
            if (!includeCostCentres && IsCostCentreField(field))
            {
                continue;
            }
            selected.Add(field);
        }
        return string.Join(",", selected);
    }

    private static bool IsStockField(string field)
        => field.Contains("INVENTORYENTRIES", StringComparison.OrdinalIgnoreCase)
           || field.Contains("STOCKITEM", StringComparison.OrdinalIgnoreCase);

    private static bool IsCostCentreField(string field)
        => field.Contains("COSTCENTRE", StringComparison.OrdinalIgnoreCase);

    private static readonly JsonSerializerOptions JsonOpts = new()
    {
        PropertyNameCaseInsensitive = true
    };

    private const string FetchFields =
        "GUID,DATE,EFFECTIVEDATE,VOUCHERTYPENAME,VOUCHERNUMBER,PARTYLEDGERNAME,PARTYNAME,PARTYMAILINGNAME,PARTYPINCODE,PARTYADDRESSTYPE,PARTYGSTIN,PLACEOFSUPPLY,PLACEOFPARTY,BILLTOPLACE,SHIPTOPLACE,REFERENCE,REFERENCEDATE,NARRATION,ISCANCELLED,ISOPTIONAL,IRN,IRNACKNO,EWAYBILLNUMBER,EWAYBILLNO,VATWAYBILLNO,VATWAYBILLNUMBER,ISEWAYBILLAPPLICABLE,EWAYBILLDATE,EWAYBILLGENDATE,EWAYBILLSTATUS,EWAYBILLSTATUSTEXT,VEHICLENUMBER,GOODSVEHICLENUMBER,VATVEHICLENUMBER,VATVEHICLENO,VEHICLETYPE,TRANSPORTMODE,TRANSPORT,TRANSPORTERNAME,TRANSPORTERID,TRANSPORTERGSTIN,DISTANCE,DISTANCEKM,BUYERNAME,BASICBUYERNAME,CONSIGNEENAME,BASICBUYERADDRESS,BUYERADDRESS,BASICSHIPTOADDRESS,CONSIGNEEADDRESS,MAILINGNAME,ADDRESSTYPE,COUNTRY,GSTREGISTRATIONTYPE,PARTYGSTREGISTRATIONTYPE,ENTEREDBY,ALTEREDBY,DISPATCHFROM,DISPATCHFROMPLACE,DISPATCHFROMLOCATION,DISPATCHFROMNAME,DISPATCHFROMSTATENAME,DISPATCHFROMPINCODE,DISPATCHEDTHROUGH,DISPATCHTHROUGH,DISPATCHDATE,DESTINATION,DISPATCHDESTINATION,DISPATCHDOCNO,DISPATCHDOCUMENTNO,CARRIERNAME,CARRIERNAMEAGENT,AGENTNAME,BILLOFLADINGNO,BILLOFLADINGLRRRNO,LRRRNO,LORRYRECEIPTNO,BILLOFLADINGDATE,LRRRDATE,LORRYRECPTDATE,AIRWAYBILLDATE,PARTBMODE,TRANSPORTMODEPARTB,PARTBDOCNO,PARTBDOCUMENTNO,PARTBDOCDATE,PARTBDOCUMENTDATE,ALLLEDGERENTRIES.LEDGERNAME,ALLLEDGERENTRIES.AMOUNT,ALLLEDGERENTRIES.COSTCENTRENAME,ALLLEDGERENTRIES.BILLALLOCATIONS.NAME,ALLLEDGERENTRIES.BILLALLOCATIONS.BILLTYPE,ALLLEDGERENTRIES.BILLALLOCATIONS.BILLCREDITPERIOD,ALLLEDGERENTRIES.BILLALLOCATIONS.BILLDUEDATE,ALLLEDGERENTRIES.BILLALLOCATIONS.AMOUNT,LEDGERENTRIES.LEDGERNAME,LEDGERENTRIES.AMOUNT,LEDGERENTRIES.COSTCENTRENAME,LEDGERENTRIES.BILLALLOCATIONS.NAME,LEDGERENTRIES.BILLALLOCATIONS.BILLTYPE,LEDGERENTRIES.BILLALLOCATIONS.BILLCREDITPERIOD,LEDGERENTRIES.BILLALLOCATIONS.BILLDUEDATE,LEDGERENTRIES.BILLALLOCATIONS.AMOUNT,ALLINVENTORYENTRIES.STOCKITEMNAME,ALLINVENTORYENTRIES.ACTUALQTY,ALLINVENTORYENTRIES.BILLEDQTY,ALLINVENTORYENTRIES.RATE,ALLINVENTORYENTRIES.AMOUNT,ALLINVENTORYENTRIES.HSNCODE,ALLINVENTORYENTRIES.DISCOUNT,ALLINVENTORYENTRIES.GODOWNNAME,ALLINVENTORYENTRIES.DESTINATIONGODOWNNAME,ALLINVENTORYENTRIES.BATCHNAME,ALLINVENTORYENTRIES.BASICBATCHNAME,ALLINVENTORYENTRIES.TRACKINGNUMBER,ALLINVENTORYENTRIES.BATCHALLOCATIONS.BATCHNAME,ALLINVENTORYENTRIES.BATCHALLOCATIONS.GODOWNNAME,ALLINVENTORYENTRIES.BATCHALLOCATIONS.DESTINATIONGODOWNNAME,ALLINVENTORYENTRIES.BATCHALLOCATIONS.ACTUALQTY,ALLINVENTORYENTRIES.BATCHALLOCATIONS.BILLEDQTY,ALLINVENTORYENTRIES.BATCHALLOCATIONS.RATE,ALLINVENTORYENTRIES.BATCHALLOCATIONS.AMOUNT,ALLINVENTORYENTRIES.ACCOUNTINGALLOCATIONS.LEDGERNAME,ALLINVENTORYENTRIES.ACCOUNTINGALLOCATIONS.AMOUNT,INVENTORYENTRIES.STOCKITEMNAME,INVENTORYENTRIES.ACTUALQTY,INVENTORYENTRIES.BILLEDQTY,INVENTORYENTRIES.RATE,INVENTORYENTRIES.AMOUNT,INVENTORYENTRIES.HSNCODE,INVENTORYENTRIES.DISCOUNT,INVENTORYENTRIES.GODOWNNAME,INVENTORYENTRIES.DESTINATIONGODOWNNAME,INVENTORYENTRIES.BATCHNAME,INVENTORYENTRIES.BASICBATCHNAME,INVENTORYENTRIES.TRACKINGNUMBER,INVENTORYENTRIES.BATCHALLOCATIONS.BATCHNAME,INVENTORYENTRIES.BATCHALLOCATIONS.GODOWNNAME,INVENTORYENTRIES.BATCHALLOCATIONS.DESTINATIONGODOWNNAME,INVENTORYENTRIES.BATCHALLOCATIONS.ACTUALQTY,INVENTORYENTRIES.BATCHALLOCATIONS.BILLEDQTY,INVENTORYENTRIES.BATCHALLOCATIONS.RATE,INVENTORYENTRIES.BATCHALLOCATIONS.AMOUNT,INVENTORYENTRIES.ACCOUNTINGALLOCATIONS.LEDGERNAME,INVENTORYENTRIES.ACCOUNTINGALLOCATIONS.AMOUNT,INVENTORYENTRIESIN.STOCKITEMNAME,INVENTORYENTRIESIN.ACTUALQTY,INVENTORYENTRIESIN.BILLEDQTY,INVENTORYENTRIESIN.RATE,INVENTORYENTRIESIN.AMOUNT,INVENTORYENTRIESIN.GODOWNNAME,INVENTORYENTRIESIN.DESTINATIONGODOWNNAME,INVENTORYENTRIESIN.BATCHNAME,INVENTORYENTRIESIN.BASICBATCHNAME,INVENTORYENTRIESIN.TRACKINGNUMBER,INVENTORYENTRIESIN.BATCHALLOCATIONS.BATCHNAME,INVENTORYENTRIESIN.BATCHALLOCATIONS.GODOWNNAME,INVENTORYENTRIESIN.BATCHALLOCATIONS.DESTINATIONGODOWNNAME,INVENTORYENTRIESIN.BATCHALLOCATIONS.ACTUALQTY,INVENTORYENTRIESIN.BATCHALLOCATIONS.BILLEDQTY,INVENTORYENTRIESIN.BATCHALLOCATIONS.RATE,INVENTORYENTRIESIN.BATCHALLOCATIONS.AMOUNT,INVENTORYENTRIESIN.ACCOUNTINGALLOCATIONS.LEDGERNAME,INVENTORYENTRIESIN.ACCOUNTINGALLOCATIONS.AMOUNT,INVENTORYENTRIESOUT.STOCKITEMNAME,INVENTORYENTRIESOUT.ACTUALQTY,INVENTORYENTRIESOUT.BILLEDQTY,INVENTORYENTRIESOUT.RATE,INVENTORYENTRIESOUT.AMOUNT,INVENTORYENTRIESOUT.GODOWNNAME,INVENTORYENTRIESOUT.DESTINATIONGODOWNNAME,INVENTORYENTRIESOUT.BATCHNAME,INVENTORYENTRIESOUT.BASICBATCHNAME,INVENTORYENTRIESOUT.TRACKINGNUMBER,INVENTORYENTRIESOUT.BATCHALLOCATIONS.BATCHNAME,INVENTORYENTRIESOUT.BATCHALLOCATIONS.GODOWNNAME,INVENTORYENTRIESOUT.BATCHALLOCATIONS.DESTINATIONGODOWNNAME,INVENTORYENTRIESOUT.BATCHALLOCATIONS.ACTUALQTY,INVENTORYENTRIESOUT.BATCHALLOCATIONS.BILLEDQTY,INVENTORYENTRIESOUT.BATCHALLOCATIONS.RATE,INVENTORYENTRIESOUT.BATCHALLOCATIONS.AMOUNT,INVENTORYENTRIESOUT.ACCOUNTINGALLOCATIONS.LEDGERNAME,INVENTORYENTRIESOUT.ACCOUNTINGALLOCATIONS.AMOUNT";

    private sealed class CollectorCredentials
    {
        [JsonPropertyName("api_base_url")]
        public string? ApiBaseUrl { get; set; }

        [JsonPropertyName("agent_token")]
        public string? AgentToken { get; set; }
    }

    private sealed class BootstrapResponse
    {
        [JsonPropertyName("api_base_url")]
        public string? ApiBaseUrl { get; set; }

        [JsonPropertyName("pairing_required")]
        public bool PairingRequired { get; set; }

        [JsonPropertyName("has_agent_token")]
        public bool HasAgentToken { get; set; }

        [JsonPropertyName("pair_start_path")]
        public string? PairStartPath { get; set; }

        [JsonPropertyName("pair_poll_path")]
        public string? PairPollPath { get; set; }

        [JsonPropertyName("verify_hint")]
        public string? VerifyHint { get; set; }
    }

    private sealed class PairStartRequest
    {
        [JsonPropertyName("agent_id")]
        public string AgentId { get; set; } = string.Empty;

        [JsonPropertyName("collector_version")]
        public string CollectorVersion { get; set; } = string.Empty;

        [JsonPropertyName("machine_name")]
        public string MachineName { get; set; } = string.Empty;

        [JsonPropertyName("requested_api_base_url")]
        public string RequestedApiBaseUrl { get; set; } = string.Empty;
    }

    private sealed class PairStartResponse
    {
        [JsonPropertyName("pair_code")]
        public string? PairCode { get; set; }

        [JsonPropertyName("status")]
        public string? Status { get; set; }

        [JsonPropertyName("expires_at")]
        public string? ExpiresAt { get; set; }

        [JsonPropertyName("poll_interval_seconds")]
        public int PollIntervalSeconds { get; set; } = 5;
    }

    private sealed class PairPollRequest
    {
        [JsonPropertyName("pair_code")]
        public string PairCode { get; set; } = string.Empty;

        [JsonPropertyName("agent_id")]
        public string AgentId { get; set; } = string.Empty;
    }

    private sealed class PairPollResponse
    {
        [JsonPropertyName("status")]
        public string? Status { get; set; }

        [JsonPropertyName("api_base_url")]
        public string? ApiBaseUrl { get; set; }

        [JsonPropertyName("agent_token")]
        public string? AgentToken { get; set; }

        [JsonPropertyName("poll_interval_seconds")]
        public int PollIntervalSeconds { get; set; } = 5;

        [JsonPropertyName("detail")]
        public string? Detail { get; set; }
    }

    private sealed class AgentPollStatus
    {
        [JsonPropertyName("paired_workspace_id")]
        public int? PairedWorkspaceId { get; set; }

        [JsonPropertyName("queued_job_count")]
        public int QueuedJobCount { get; set; }

        [JsonPropertyName("compatible_job_count")]
        public int CompatibleJobCount { get; set; }

        [JsonPropertyName("skipped_workspace_count")]
        public int SkippedWorkspaceCount { get; set; }

        [JsonPropertyName("skipped_capability_count")]
        public int SkippedCapabilityCount { get; set; }

        [JsonPropertyName("detail")]
        public string? Detail { get; set; }
    }

    private sealed class AgentJob
    {
        [JsonPropertyName("id")]
        public int Id { get; set; }

        [JsonPropertyName("company_id")]
        public int CompanyId { get; set; }

        [JsonPropertyName("workspace_id")]
        public int? WorkspaceId { get; set; }

        [JsonPropertyName("sync_run_id")]
        public int? SyncRunId { get; set; }

        [JsonPropertyName("module")]
        public string? Module { get; set; }

        [JsonPropertyName("date_from")]
        public string? DateFrom { get; set; }

        [JsonPropertyName("date_to")]
        public string? DateTo { get; set; }

        [JsonPropertyName("tally_company_name")]
        public string? TallyCompanyName { get; set; }

        [JsonPropertyName("display_name")]
        public string? DisplayName { get; set; }

        [JsonPropertyName("include_stock")]
        public bool? IncludeStock { get; set; }

        [JsonPropertyName("include_cost_centres")]
        public bool? IncludeCostCentres { get; set; }
    }

    private sealed class CompanyNameResponse
    {
        [JsonPropertyName("tally_company_name")]
        public string? TallyCompanyName { get; set; }

        [JsonPropertyName("display_name")]
        public string? DisplayName { get; set; }
    }

    private sealed class BatchResponse
    {
        [JsonPropertyName("processed")]
        public int Processed { get; set; }

        [JsonPropertyName("failed")]
        public int Failed { get; set; }

        [JsonPropertyName("total_processed")]
        public int TotalProcessed { get; set; }

        [JsonPropertyName("total_failed")]
        public int TotalFailed { get; set; }
    }

    private sealed class TallyPrecheckResult
    {
        public bool UseActiveCompanyContextForMasters { get; set; }
    }
}

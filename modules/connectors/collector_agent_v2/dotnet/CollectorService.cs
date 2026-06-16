using System.Net;
using System.Net.Http.Headers;
using System.Net.NetworkInformation;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using System.Globalization;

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

    private const string CollectorVersion = "4.6";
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
    private readonly int _voucherTallyTimeoutSec = ParseInt("COLLECTOR_VOUCHER_TALLY_TIMEOUT_SEC", 120);
    private readonly int _backendTimeoutSec = Math.Max(30, ParseInt("COLLECTOR_BACKEND_TIMEOUT_SEC", 180));
    private readonly int _backendPushTimeoutSec = ParseInt("COLLECTOR_PUSH_TIMEOUT_SEC", 900);
    private readonly bool _allowUnfilteredFallback = ParseBool("COLLECTOR_ALLOW_UNFILTERED_FALLBACK", false);
    private readonly string _voucherFetchMode = ParseVoucherFetchMode("COLLECTOR_VOUCHER_FETCH_MODE", "tdl_first");
    private readonly bool _lanDiscoveryEnabled = ParseBool("COLLECTOR_LAN_DISCOVERY", true);
    private readonly int _lanDiscoveryTimeoutMs = Math.Max(250, ParseInt("COLLECTOR_LAN_DISCOVERY_TIMEOUT_MS", 700));
    private readonly int _lanDiscoveryConcurrency = Math.Clamp(ParseInt("COLLECTOR_LAN_DISCOVERY_CONCURRENCY", 48), 8, 96);
    private bool _lanDiscoveryAttempted;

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
                BackendBaseUrl = "http://SERVER-IP:8116/api",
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
            _backendBaseUrl = "http://127.0.0.1:8116/api";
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
        Log($"Voucher Tally timeout per attempt: {_voucherTallyTimeoutSec}s");
        Log($"Voucher fetch mode: {_voucherFetchMode}");
        Log($"LAN backend discovery: {(_lanDiscoveryEnabled ? "enabled" : "disabled")}");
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

            var processed = 0;
            var failed = 0;
            TallyPrecheckResult? precheck = null;

            if (module == "dates")
            {
                UpdateState(message: $"Fetching Tally dates for {companyName}");
                await SendHeartbeatLenientAsync(job.Id, $"before Tally dates fetch");
                TallyDateResult tallyDates;
                try
                {
                    tallyDates = await FetchTallyDatesAsync(companyName, _cts.Token);
                }
                catch (Exception ex) when (!IsTallyConnectivityError(ex))
                {
                    var fallbackDates = BuildJobDateFallback(job, companyName);
                    if (fallbackDates is null)
                    {
                        throw;
                    }
                    Log(
                        $"Tally date probe failed; using backend workflow date fallback "
                        + $"{fallbackDates.DateFrom} to {fallbackDates.DateTo}. {ex.Message}"
                    );
                    tallyDates = fallbackDates;
                }
                Log($"Fetched Tally dates: from={tallyDates.DateFrom} to={tallyDates.DateTo} current={tallyDates.CurrentDate ?? "-"} period_end={tallyDates.PeriodEnd ?? "-"}");
                var batchResponse = await PushTallyDatesAsync(job.Id, tallyDates);
                processed = batchResponse.TotalProcessed;
                failed = batchResponse.TotalFailed;
                UpdateState(processed: processed, failed: failed, message: $"Tally dates ready: {tallyDates.DateFrom} to {tallyDates.DateTo}");
            }
            else
            {
                precheck = await RunTallyPrecheckAsync(job.Id, companyName, includeStock, includeCostCentres, module);
            }

            if (module is "masters" or "all")
            {
                var masterTotals = await RunMastersAsync(
                    job.Id,
                    companyName,
                    includeStock,
                    includeCostCentres,
                    precheck!.UseActiveCompanyContextForMasters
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
                                includeCurrentCompany: !(precheck?.UseActiveCompanyContextForMasters ?? false),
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

            if (module != "dates" && module != "masters" && module != "vouchers" && module != "all")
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

    private async Task<BatchResponse> PushTallyDatesAsync(int jobId, TallyDateResult dates)
    {
        var normalizedBaseUrl = CollectorConfigStore.NormalizeBackendBaseUrl(_backendBaseUrl) ?? _backendBaseUrl.Trim().TrimEnd('/');
        if (!string.Equals(normalizedBaseUrl, _backendBaseUrl.Trim().TrimEnd('/'), StringComparison.OrdinalIgnoreCase))
        {
            SwitchBackendEndpoint(normalizedBaseUrl);
            PinBackendCandidate(normalizedBaseUrl);
        }

        using var client = CreateBackendClient(_backendBaseUrl, TimeSpan.FromSeconds(_backendPushTimeoutSec));
        using var content = CreateTallyDatesContent(dates);
        using var response = await client.PostAsync($"sync/agent/job/{jobId}/tally-dates", content, _cts.Token);
        if (response.StatusCode == HttpStatusCode.NotFound && TryBuildApiBaseUrl(_backendBaseUrl, out var apiBaseUrl))
        {
            Log($"Backend Tally dates push returned 404 at {_backendBaseUrl}; retrying with normalized API endpoint {apiBaseUrl}.");
            SwitchBackendEndpoint(apiBaseUrl);
            PinBackendCandidate(apiBaseUrl);
            using var retryContent = CreateTallyDatesContent(dates);
            using var retryResponse = await _backendClient.PostAsync($"sync/agent/job/{jobId}/tally-dates", retryContent, _cts.Token);
            await EnsureSuccessWithBodyAsync(retryResponse, "Backend Tally dates push retry", _cts.Token);
            var retryJson = await retryResponse.Content.ReadAsStringAsync(_cts.Token);
            return JsonSerializer.Deserialize<BatchResponse>(retryJson, JsonOpts) ?? new BatchResponse();
        }
        if (response.StatusCode == HttpStatusCode.NotFound)
        {
            var fallback = await TryPushTallyDatesViaExplicitUrlsAsync(jobId, dates, response);
            if (fallback is not null)
            {
                return fallback;
            }
        }
        await EnsureSuccessWithBodyAsync(response, "Backend Tally dates push", _cts.Token);
        var json = await response.Content.ReadAsStringAsync(_cts.Token);
        return JsonSerializer.Deserialize<BatchResponse>(json, JsonOpts) ?? new BatchResponse();
    }

    private static StringContent CreateTallyDatesContent(TallyDateResult dates)
    {
        return new StringContent(
            JsonSerializer.Serialize(
                new
                {
                    date_from = dates.DateFrom,
                    date_to = dates.DateTo,
                    current_date = dates.CurrentDate,
                    period_start = dates.PeriodStart,
                    period_end = dates.PeriodEnd,
                    raw_xml = dates.RawXml,
                }
            ),
            Encoding.UTF8,
            "application/json"
        );
    }

    private async Task<BatchResponse?> TryPushTallyDatesViaExplicitUrlsAsync(
        int jobId,
        TallyDateResult dates,
        HttpResponseMessage originalResponse)
    {
        var attempted = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        if (originalResponse.RequestMessage?.RequestUri is Uri originalUri)
        {
            attempted.Add(originalUri.ToString());
        }

        foreach (var endpoint in BuildExplicitBackendEndpointUrls($"sync/agent/job/{jobId}/tally-dates"))
        {
            if (!attempted.Add(endpoint))
            {
                continue;
            }

            try
            {
                using var fallbackClient = new HttpClient { Timeout = TimeSpan.FromSeconds(_backendPushTimeoutSec) };
                fallbackClient.DefaultRequestHeaders.Add("x-agent-token", _activeAgentToken);
                using var fallbackContent = CreateTallyDatesContent(dates);
                using var fallbackResponse = await fallbackClient.PostAsync(endpoint, fallbackContent, _cts.Token);
                if (fallbackResponse.StatusCode == HttpStatusCode.NotFound)
                {
                    Log($"Backend Tally dates explicit retry returned 404 at {endpoint}.");
                    continue;
                }

                await EnsureSuccessWithBodyAsync(fallbackResponse, $"Backend Tally dates explicit retry ({endpoint})", _cts.Token);
                PinApiBaseFromSuccessfulEndpoint(endpoint);
                var json = await fallbackResponse.Content.ReadAsStringAsync(_cts.Token);
                return JsonSerializer.Deserialize<BatchResponse>(json, JsonOpts) ?? new BatchResponse();
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                Log($"Backend Tally dates explicit retry failed at {endpoint}: {ex.Message}");
            }
        }

        return null;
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
                var normalized = CollectorConfigStore.NormalizeBackendBaseUrl(bootstrap.ApiBaseUrl) ?? bootstrap.ApiBaseUrl.Trim().TrimEnd('/');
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

        var discovered = await TryDiscoverLanBootstrapAsync();
        if (discovered is not null)
        {
            return discovered;
        }

        Log("Bootstrap endpoint unavailable; continuing with fallback endpoint resolution");
        return null;
    }

    private async Task<BootstrapResponse?> TryDiscoverLanBootstrapAsync()
    {
        if (!_lanDiscoveryEnabled || _lanDiscoveryAttempted)
        {
            return null;
        }
        _lanDiscoveryAttempted = true;

        var endpoints = BuildLanBootstrapCandidates().ToList();
        if (endpoints.Count == 0)
        {
            Log("LAN backend discovery skipped: no private IPv4 network adapters found.");
            return null;
        }

        Log($"LAN backend discovery scanning {endpoints.Count} endpoints with {_lanDiscoveryConcurrency} workers.");
        foreach (var batch in endpoints.Chunk(_lanDiscoveryConcurrency))
        {
            var tasks = batch.Select(async endpoint =>
            {
                var bootstrap = await ProbeBootstrapEndpointAsync(endpoint, _lanDiscoveryTimeoutMs, _cts.Token);
                return new LanBootstrapProbeResult(endpoint, bootstrap);
            }).ToArray();

            LanBootstrapProbeResult[] results;
            try
            {
                results = await Task.WhenAll(tasks);
            }
            catch (OperationCanceledException) when (_cts.IsCancellationRequested)
            {
                throw;
            }
            catch
            {
                continue;
            }

            var found = results.FirstOrDefault(result => result.Bootstrap is not null);
            if (found.Bootstrap is not null)
            {
                Log($"LAN backend discovery succeeded via {found.Endpoint}; api_base_url={found.Bootstrap.ApiBaseUrl}");
                return found.Bootstrap;
            }
        }

        Log("LAN backend discovery did not find a reachable Edox backend.");
        return null;
    }

    private static async Task<BootstrapResponse?> ProbeBootstrapEndpointAsync(
        string endpoint,
        int timeoutMs,
        CancellationToken cancellationToken)
    {
        try
        {
            using var client = new HttpClient { Timeout = TimeSpan.FromMilliseconds(Math.Max(250, timeoutMs)) };
            using var response = await client.GetAsync(endpoint, cancellationToken);
            if (!response.IsSuccessStatusCode)
            {
                return null;
            }

            var json = await response.Content.ReadAsStringAsync(cancellationToken);
            var bootstrap = JsonSerializer.Deserialize<BootstrapResponse>(json, JsonOpts);
            return string.IsNullOrWhiteSpace(bootstrap?.ApiBaseUrl) ? null : bootstrap;
        }
        catch
        {
            return null;
        }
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
                var pairedApiBaseUrl = CollectorConfigStore.NormalizeBackendBaseUrl(poll.ApiBaseUrl) ?? poll.ApiBaseUrl.Trim().TrimEnd('/');
                SaveCredentials(new CollectorCredentials
                {
                    ApiBaseUrl = pairedApiBaseUrl,
                    AgentToken = _activeAgentToken
                });
                _hasPersistentAgentToken = true;

                if (!string.Equals(_backendBaseUrl, pairedApiBaseUrl, StringComparison.OrdinalIgnoreCase))
                {
                    SwitchBackendEndpoint(pairedApiBaseUrl, new InvalidOperationException("Collector paired"));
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
            parsed.ApiBaseUrl = CollectorConfigStore.NormalizeBackendBaseUrl(parsed.ApiBaseUrl) ?? parsed.ApiBaseUrl.Trim().TrimEnd('/');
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
        existing.ApiBaseUrl = CollectorConfigStore.NormalizeBackendBaseUrl(apiBaseUrl) ?? apiBaseUrl.Trim().TrimEnd('/');
        if (_hasPersistentAgentToken && string.IsNullOrWhiteSpace(existing.AgentToken))
        {
            existing.AgentToken = _activeAgentToken;
        }
        SaveCredentials(existing);

        var config = CollectorConfigStore.Load(Log) ?? new CollectorRuntimeConfig();
        config.BackendBaseUrl = CollectorConfigStore.NormalizeBackendBaseUrl(apiBaseUrl) ?? apiBaseUrl.Trim().TrimEnd('/');
        config.TallyHost = CollectorConfigStore.NormalizeTallyHost(config.TallyHost) ?? _tallyHost;
        config.TallyPort = CollectorConfigStore.NormalizeTallyPort(config.TallyPort) ?? _tallyPort;
        CollectorConfigStore.Save(config, Log);
    }

    private async Task<AgentJob?> PullJobCoreAsync()
    {
        using var response = await _backendClient.GetAsync(
            $"sync/agent/job?agent_id={Uri.EscapeDataString(_agentId)}&capabilities=dates,masters,vouchers",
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
                $"sync/agent/job/status?agent_id={Uri.EscapeDataString(_agentId)}&capabilities=dates,masters,vouchers",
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

            var normalized = CollectorConfigStore.NormalizeBackendBaseUrl(value) ?? value.Trim().TrimEnd('/');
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
            Add("http://127.0.0.1:8116/api");
            Add("http://127.0.0.1:8014/api");
            Add("http://127.0.0.1:8012/api");
            Add("http://localhost:8116/api");
            Add("http://localhost:8014/api");
            Add("http://localhost:8012/api");
        }

        if (candidates.Count == 0)
        {
            if (includeLocalFallbacks)
            {
                candidates.Add("http://127.0.0.1:8116/api");
            }
        }
        return candidates;
    }

    private static bool TryBuildApiBaseUrl(string baseUrl, out string apiBaseUrl)
    {
        apiBaseUrl = string.Empty;
        var normalized = CollectorConfigStore.NormalizeBackendBaseUrl(baseUrl);
        if (string.IsNullOrWhiteSpace(normalized)
            || string.Equals(normalized, baseUrl.Trim().TrimEnd('/'), StringComparison.OrdinalIgnoreCase))
        {
            return false;
        }
        apiBaseUrl = normalized;
        return true;
    }

    private IEnumerable<string> BuildExplicitBackendEndpointUrls(string relativePath)
    {
        var path = relativePath.TrimStart('/');
        var endpoints = new List<string>();

        void AddFromBase(string? value)
        {
            if (string.IsNullOrWhiteSpace(value) || !Uri.TryCreate(value.Trim().TrimEnd('/'), UriKind.Absolute, out var uri))
            {
                return;
            }

            var root = uri.GetLeftPart(UriPartial.Authority).TrimEnd('/');
            var currentBase = value.Trim().TrimEnd('/');
            var candidates = new[]
            {
                $"{currentBase}/{path}",
                $"{root}/api/{path}",
                $"{root}/{path}",
            };

            foreach (var candidate in candidates)
            {
                if (!endpoints.Contains(candidate, StringComparer.OrdinalIgnoreCase))
                {
                    endpoints.Add(candidate);
                }
            }
        }

        AddFromBase(_backendBaseUrl);
        foreach (var candidate in _backendCandidates)
        {
            AddFromBase(candidate);
        }

        return endpoints;
    }

    private void PinApiBaseFromSuccessfulEndpoint(string endpoint)
    {
        if (!Uri.TryCreate(endpoint, UriKind.Absolute, out var uri))
        {
            return;
        }

        var path = uri.AbsolutePath;
        const string apiSyncSegment = "/api/sync/";
        if (!path.StartsWith(apiSyncSegment, StringComparison.OrdinalIgnoreCase))
        {
            return;
        }

        var apiBaseUrl = $"{uri.GetLeftPart(UriPartial.Authority).TrimEnd('/')}/api";
        if (string.Equals(apiBaseUrl, _backendBaseUrl.Trim().TrimEnd('/'), StringComparison.OrdinalIgnoreCase))
        {
            return;
        }

        SwitchBackendEndpoint(apiBaseUrl, new InvalidOperationException("Tally dates explicit retry succeeded"));
        PinBackendCandidate(apiBaseUrl);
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

    private static IEnumerable<string> BuildLanBootstrapCandidates()
    {
        var endpoints = new List<string>();
        var ports = new[] { 8116, 8014, 8012 };

        void Add(string host, int port)
        {
            var endpoint = $"http://{host}:{port}/api/sync/collector/bootstrap";
            if (!endpoints.Contains(endpoint, StringComparer.OrdinalIgnoreCase))
            {
                endpoints.Add(endpoint);
            }
        }

        foreach (var networkInterface in NetworkInterface.GetAllNetworkInterfaces())
        {
            if (networkInterface.OperationalStatus != OperationalStatus.Up
                || networkInterface.NetworkInterfaceType is NetworkInterfaceType.Loopback or NetworkInterfaceType.Tunnel)
            {
                continue;
            }

            IPInterfaceProperties properties;
            try
            {
                properties = networkInterface.GetIPProperties();
            }
            catch
            {
                continue;
            }

            foreach (var gateway in properties.GatewayAddresses)
            {
                if (gateway.Address.AddressFamily == System.Net.Sockets.AddressFamily.InterNetwork
                    && IsPrivateIpv4(gateway.Address))
                {
                    foreach (var port in ports)
                    {
                        Add(gateway.Address.ToString(), port);
                    }
                }
            }

            foreach (var address in properties.UnicastAddresses)
            {
                if (address.Address.AddressFamily != System.Net.Sockets.AddressFamily.InterNetwork
                    || !IsPrivateIpv4(address.Address))
                {
                    continue;
                }

                var bytes = address.Address.GetAddressBytes();
                var prefix = $"{bytes[0]}.{bytes[1]}.{bytes[2]}.";
                var localIp = address.Address.ToString();
                foreach (var port in ports)
                {
                    for (var host = 1; host <= 254; host++)
                    {
                        var candidateHost = $"{prefix}{host}";
                        if (string.Equals(candidateHost, localIp, StringComparison.OrdinalIgnoreCase))
                        {
                            continue;
                        }
                        Add(candidateHost, port);
                    }
                }
            }
        }

        return endpoints;
    }

    private static bool IsPrivateIpv4(IPAddress address)
    {
        var bytes = address.GetAddressBytes();
        return bytes.Length == 4
            && (bytes[0] == 10
                || (bytes[0] == 172 && bytes[1] is >= 16 and <= 31)
                || (bytes[0] == 192 && bytes[1] == 168));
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
                Height = 310,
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
                Text = "Collector cannot find the Edox backend on this computer.\r\n\r\nEnter the backend API URL from the system where backend is running.\r\nExample: http://BACKEND-IP:8116/api",
            };
            var textBox = new TextBox
            {
                Left = 18,
                Top = 100,
                Width = 510,
                Text = "http://SERVER-IP:8116/api",
            };
            var errorLabel = new Label
            {
                Left = 18,
                Top = 132,
                Width = 510,
                Height = 82,
                ForeColor = System.Drawing.Color.FromArgb(185, 28, 28),
                Text = string.Empty,
            };
            var ok = new Button
            {
                Text = "Save",
                Left = 354,
                Width = 82,
                Top = 224,
                DialogResult = DialogResult.None,
            };
            var cancel = new Button
            {
                Text = "Cancel",
                Left = 446,
                Width = 82,
                Top = 224,
                DialogResult = DialogResult.Cancel,
            };

            ok.Click += (_, _) =>
            {
                var normalized = CollectorConfigStore.NormalizeBackendBaseUrl(textBox.Text);
                if (string.IsNullOrWhiteSpace(normalized))
                {
                    errorLabel.Text = "Enter a valid backend URL, for example http://BACKEND-IP:8116/api.";
                    return;
                }

                if (!CollectorConfigStore.CanReachBackendBootstrap(normalized, out var probeDetail))
                {
                    var loopbackHint = CollectorConfigStore.IsLoopbackBackendBaseUrl(normalized)
                        ? " On a user system, 127.0.0.1/localhost points to that user system. Use the backend system IP."
                        : string.Empty;
                    var detail = string.IsNullOrWhiteSpace(probeDetail) ? string.Empty : $" ({probeDetail})";
                    errorLabel.Text = $"Cannot reach backend at {normalized}.{loopbackHint}{detail}";
                    return;
                }

                result = normalized;
                form.DialogResult = DialogResult.OK;
                form.Close();
            };

            form.Controls.Add(label);
            form.Controls.Add(textBox);
            form.Controls.Add(errorLabel);
            form.Controls.Add(ok);
            form.Controls.Add(cancel);
            form.AcceptButton = ok;
            form.CancelButton = cancel;

            form.ShowDialog();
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

    private async Task<TallyDateResult> FetchTallyDatesAsync(string companyName, CancellationToken cancellationToken)
    {
        async Task<TallyDateResult?> TryFetchAsync(bool includeCurrentCompany)
        {
            var operation = includeCurrentCompany
                ? $"fetching Tally dates from company '{companyName}'"
                : $"fetching Tally dates from active Tally company for '{companyName}'";
            string rawXml;
            try
            {
                rawXml = await PostTallyXmlAsync(
                    BuildTallyDatesXml(companyName, includeCurrentCompany, includeCurrentDate: true),
                    operation,
                    cancellationToken
                );
            }
            catch (InvalidOperationException ex) when (IsCurrentDateProbeError(ex))
            {
                Log($"Tally date probe could not read SVCurrentDate; retrying with period dates only. {ex.Message}");
                rawXml = await PostTallyXmlAsync(
                    BuildTallyDatesXml(companyName, includeCurrentCompany, includeCurrentDate: false),
                    $"{operation} (period only)",
                    cancellationToken
                );
            }
            var parsed = ParseTallyDatesXml(rawXml);
            if (parsed is null)
            {
                Log($"Tally date probe returned no readable date range; xml_len={rawXml.Length}; sample={TrimForLog(rawXml)}");
            }
            return parsed;
        }

        async Task<TallyDateResult?> TryFetchActiveReportAsync(string reportName, bool includeCurrentCompany, bool legacyEnvelope)
        {
            var operation = includeCurrentCompany
                ? $"probing active Tally period from {reportName} for company '{companyName}'"
                : $"probing active Tally period from active company {reportName} for '{companyName}'";
            var rawXml = await PostTallyXmlAsync(
                BuildActivePeriodReportXml(companyName, reportName, includeCurrentCompany, legacyEnvelope),
                operation,
                cancellationToken
            );
            var parsed = ParseTallyDatesXml(rawXml, allowSequentialDateFallback: false)
                ?? InferDateRangeFromVoucherDates(rawXml);
            if (parsed is not null)
            {
                Log(
                    $"Active {reportName} probe resolved date range {parsed.DateFrom} to {parsed.DateTo}; "
                    + $"xml_len={rawXml.Length}"
                );
                return parsed;
            }
            Log($"Active {reportName} probe returned no usable period/voucher dates; xml_len={rawXml.Length}; sample={TrimForLog(rawXml)}");
            return null;
        }

        try
        {
            var withCompany = await TryFetchAsync(includeCurrentCompany: true);
            if (withCompany is not null)
            {
                return withCompany;
            }
        }
        catch (InvalidOperationException ex) when (IsCurrentCompanySetError(ex))
        {
            Log($"Tally date probe could not set SVCurrentCompany to '{companyName}'; retrying with active Tally company context.");
        }
        catch (InvalidOperationException ex) when (!IsTallyConnectivityError(ex))
        {
            Log($"Tally date probe with company context failed; retrying active Tally company context. {ex.Message}");
        }

        TallyDateResult? activeContext = null;
        try
        {
            activeContext = await TryFetchAsync(includeCurrentCompany: false);
        }
        catch (InvalidOperationException ex) when (!IsTallyConnectivityError(ex))
        {
            Log($"Tally date probe with active company context failed. {ex.Message}");
        }
        if (activeContext is not null)
        {
            return activeContext;
        }

        foreach (var (reportName, legacyEnvelope) in new[]
                 {
                     ("Voucher Register", false),
                     ("Voucher Register", true),
                     ("Day Book", false),
                     ("DayBook", false),
                     ("Day Book", true),
                 })
        {
            try
            {
                var reportContext = await TryFetchActiveReportAsync(reportName, includeCurrentCompany: true, legacyEnvelope: legacyEnvelope);
                if (reportContext is not null)
                {
                    return reportContext;
                }
            }
            catch (InvalidOperationException ex) when (IsCurrentCompanySetError(ex))
            {
                Log($"Active {reportName} period probe could not set SVCurrentCompany to '{companyName}'; retrying active Tally company context.");
            }
            catch (InvalidOperationException ex) when (!IsTallyConnectivityError(ex))
            {
                Log($"Active {reportName} period probe with company context failed. {ex.Message}");
            }

            try
            {
                var reportContext = await TryFetchActiveReportAsync(reportName, includeCurrentCompany: false, legacyEnvelope: legacyEnvelope);
                if (reportContext is not null)
                {
                    return reportContext;
                }
            }
            catch (InvalidOperationException ex) when (!IsTallyConnectivityError(ex))
            {
                Log($"Active {reportName} period probe with active company context failed. {ex.Message}");
            }
        }

        throw new InvalidOperationException(
            $"Could not read date range from Tally company '{companyName}'. "
            + "Set the period in Tally, keep the company open, then retry Fetch Dates."
        );
    }

    private static string BuildActivePeriodReportXml(
        string companyName,
        string reportName,
        bool includeCurrentCompany,
        bool legacyEnvelope
    )
    {
        var currentCompanyLine = includeCurrentCompany
            ? $"  <SVCURRENTCOMPANY>{Escape(companyName)}</SVCURRENTCOMPANY>{Environment.NewLine}"
            : string.Empty;

        if (legacyEnvelope)
        {
            return $"""
<ENVELOPE>
<HEADER><TALLYREQUEST>Export Data</TALLYREQUEST></HEADER>
<BODY><EXPORTDATA><REQUESTDESC>
<REPORTNAME>{Escape(reportName)}</REPORTNAME>
<STATICVARIABLES>
  <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
{currentCompanyLine}</STATICVARIABLES>
</REQUESTDESC></EXPORTDATA></BODY></ENVELOPE>
""";
        }

        return $"""
<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Data</TYPE><ID>{Escape(reportName)}</ID></HEADER>
<BODY><DESC>
<STATICVARIABLES>
  <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
{currentCompanyLine}</STATICVARIABLES>
</DESC></BODY></ENVELOPE>
""";
    }

    private static string BuildTallyDatesXml(string companyName, bool includeCurrentCompany = true, bool includeCurrentDate = true)
    {
        var currentCompanyLine = includeCurrentCompany
            ? $"  <SVCURRENTCOMPANY>{Escape(companyName)}</SVCURRENTCOMPANY>{Environment.NewLine}"
            : string.Empty;
        var currentVariableName = includeCurrentDate ? ", SVCurrentDate" : string.Empty;
        var currentFieldName = includeCurrentDate ? ", CollectorCurrentDate, CollectorCurrentDateText" : string.Empty;
        var currentFieldDefinition = includeCurrentDate
            ? """
  <FIELD NAME="CollectorCurrentDate"><SET>##SVCurrentDate</SET><XMLTAG>COLLECTORCURRENTDATE</XMLTAG></FIELD>
  <FIELD NAME="CollectorCurrentDateText"><SET>$$String:##SVCurrentDate</SET><XMLTAG>COLLECTORCURRENTDATETEXT</XMLTAG></FIELD>
"""
            : string.Empty;

        return $"""
<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Data</TYPE><ID>Collector Date Probe</ID></HEADER>
<BODY><DESC>
<STATICVARIABLES>
  <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
{currentCompanyLine}</STATICVARIABLES>
<TDL><TDLMESSAGE>
  <REPORT NAME="Collector Date Probe"><FORMS>Collector Date Probe</FORMS><VARIABLES>SVFromDate, SVToDate{currentVariableName}</VARIABLES></REPORT>
  <FORM NAME="Collector Date Probe"><PARTS>Collector Date Probe</PARTS></FORM>
  <PART NAME="Collector Date Probe"><LINES>Collector Date Probe</LINES></PART>
  <LINE NAME="Collector Date Probe"><FIELDS>CollectorPeriodFrom, CollectorPeriodTo, CollectorPeriodFromText, CollectorPeriodToText{currentFieldName}</FIELDS></LINE>
  <FIELD NAME="CollectorPeriodFrom"><SET>##SVFromDate</SET><XMLTAG>COLLECTORPERIODFROM</XMLTAG></FIELD>
  <FIELD NAME="CollectorPeriodTo"><SET>##SVToDate</SET><XMLTAG>COLLECTORPERIODTO</XMLTAG></FIELD>
  <FIELD NAME="CollectorPeriodFromText"><SET>$$String:##SVFromDate</SET><XMLTAG>COLLECTORPERIODFROMTEXT</XMLTAG></FIELD>
  <FIELD NAME="CollectorPeriodToText"><SET>$$String:##SVToDate</SET><XMLTAG>COLLECTORPERIODTOTEXT</XMLTAG></FIELD>
{currentFieldDefinition}
</TDLMESSAGE></TDL>
</DESC></BODY></ENVELOPE>
""";
    }

    private static TallyDateResult? ParseTallyDatesXml(string rawXml, bool allowSequentialDateFallback = true)
    {
        if (string.IsNullOrWhiteSpace(rawXml))
        {
            return null;
        }

        var periodStart = ExtractTaggedTallyDate(
            rawXml,
            "COLLECTORPERIODFROM",
            "COLLECTORPERIODFROMTEXT",
            "SVFROMDATE",
            "FROMDATE",
            "DATEFROM",
            "PERIODFROM"
        );
        var periodEnd = ExtractTaggedTallyDate(
            rawXml,
            "COLLECTORPERIODTO",
            "COLLECTORPERIODTOTEXT",
            "SVTODATE",
            "TODATE",
            "DATETO",
            "PERIODTO"
        );
        var currentDate = ExtractTaggedTallyDate(
            rawXml,
            "COLLECTORCURRENTDATE",
            "COLLECTORCURRENTDATETEXT",
            "SVCURRENTDATE",
            "CURRENTDATE",
            "CURRENT"
        );

        if (allowSequentialDateFallback)
        {
            var allDates = ExtractAllTallyDates(rawXml);
            periodStart ??= allDates.Count > 0 ? allDates[0] : null;
            periodEnd ??= allDates.Count > 1 ? allDates[1] : null;
            currentDate ??= allDates.Count > 2 ? allDates[2] : null;
        }

        var dateFrom = periodStart;
        var dateTo = periodEnd;
        if (dateFrom is null || dateTo is null)
        {
            return null;
        }

        var fromParsed = ParseIsoDateOnly(dateFrom);
        var toParsed = ParseIsoDateOnly(dateTo);
        if (fromParsed is null || toParsed is null)
        {
            return null;
        }
        if (toParsed < fromParsed && periodEnd is not null)
        {
            var periodEndParsed = ParseIsoDateOnly(periodEnd);
            if (periodEndParsed is not null && periodEndParsed >= fromParsed)
            {
                dateTo = periodEnd;
                toParsed = periodEndParsed;
            }
        }
        if (toParsed < fromParsed)
        {
            return null;
        }

        return new TallyDateResult
        {
            DateFrom = dateFrom,
            DateTo = dateTo,
            CurrentDate = currentDate,
            PeriodStart = periodStart,
            PeriodEnd = periodEnd,
            RawXml = rawXml.Length <= 20000 ? rawXml : rawXml[..20000],
        };
    }

    private static TallyDateResult? InferDateRangeFromVoucherDates(string rawXml)
    {
        var voucherDates = ExtractVoucherDates(rawXml);
        if (voucherDates.Count == 0)
        {
            return null;
        }

        var min = voucherDates.Min();
        var max = voucherDates.Max();
        DateOnly from;
        DateOnly to;

        if (!voucherDates.All(date => date.Year == min.Year && date.Month == min.Month))
        {
            return null;
        }

        from = new DateOnly(min.Year, min.Month, 1);
        to = from.AddMonths(1).AddDays(-1);

        return new TallyDateResult
        {
            DateFrom = from.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
            DateTo = to.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
            CurrentDate = max.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
            PeriodStart = from.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
            PeriodEnd = to.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
            RawXml = rawXml.Length <= 20000 ? rawXml : rawXml[..20000],
        };
    }

    private static List<DateOnly> ExtractVoucherDates(string xml)
    {
        var result = new List<DateOnly>();
        if (string.IsNullOrWhiteSpace(xml))
        {
            return result;
        }

        foreach (var tag in new[] { "DATE", "VCHDATE", "VOUCHERDATE" })
        {
            var matches = Regex.Matches(
                xml,
                $@"<{Regex.Escape(tag)}(?:\s[^>]*)?>(.*?)</{Regex.Escape(tag)}>",
                RegexOptions.IgnoreCase | RegexOptions.Singleline
            );
            foreach (Match match in matches)
            {
                var normalized = NormalizeTallyDate(match.Groups[1].Value);
                var parsed = ParseIsoDateOnly(normalized);
                if (parsed is not null && !result.Contains(parsed.Value))
                {
                    result.Add(parsed.Value);
                }
            }
        }
        return result;
    }

    private static string? ExtractTaggedTallyDate(string xml, params string[] tags)
    {
        foreach (var tag in tags)
        {
            var matches = Regex.Matches(
                xml,
                $@"<{Regex.Escape(tag)}(?:\s[^>]*)?>(.*?)</{Regex.Escape(tag)}>",
                RegexOptions.IgnoreCase | RegexOptions.Singleline
            );
            foreach (Match match in matches)
            {
                var normalized = NormalizeTallyDate(match.Groups[1].Value);
                if (normalized is not null)
                {
                    return normalized;
                }
            }
        }
        return null;
    }

    private static List<string> ExtractAllTallyDates(string xml)
    {
        var found = new List<(int Index, string Value)>();
        void AddMatches(string pattern)
        {
            foreach (Match match in Regex.Matches(xml, pattern, RegexOptions.IgnoreCase))
            {
                found.Add((match.Index, match.Value));
            }
        }

        AddMatches(@"\b\d{4}-\d{2}-\d{2}\b");
        AddMatches(@"\b\d{8}\b");
        AddMatches(@"\b\d{1,2}[-/][A-Za-z]{3,9}[-/]\d{2,4}\b");
        AddMatches(@"\b\d{1,2}[-/]\d{1,2}[-/]\d{2,4}\b");

        var result = new List<string>();
        foreach (var item in found.OrderBy(item => item.Index))
        {
            var normalized = NormalizeTallyDate(item.Value);
            if (normalized is not null && !result.Contains(normalized))
            {
                result.Add(normalized);
            }
        }
        return result;
    }

    private static string? NormalizeTallyDate(string? raw)
    {
        var value = WebUtility.HtmlDecode(raw ?? string.Empty);
        value = Regex.Replace(value, @"<[^>]+>", " ");
        value = Regex.Replace(value, @"\s+", " ").Trim().Trim('"', '\'');
        if (string.IsNullOrWhiteSpace(value))
        {
            return null;
        }

        if (Regex.IsMatch(value, @"^\d{8}$"))
        {
            if (DateOnly.TryParseExact(value, "yyyyMMdd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var compact))
            {
                return compact.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
            }
            if (DateOnly.TryParseExact(value, "ddMMyyyy", CultureInfo.InvariantCulture, DateTimeStyles.None, out compact))
            {
                return compact.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
            }
        }

        var formats = new[]
        {
            "yyyy-MM-dd",
            "dd-MM-yyyy",
            "d-M-yyyy",
            "dd/MM/yyyy",
            "d/M/yyyy",
            "dd-MM-yy",
            "d-M-yy",
            "dd/MM/yy",
            "d/M/yy",
            "dd-MMM-yyyy",
            "d-MMM-yyyy",
            "dd-MMM-yy",
            "d-MMM-yy",
            "dd/MMM/yyyy",
            "d/MMM/yyyy",
            "dd/MMM/yy",
            "d/MMM/yy",
        };
        if (DateOnly.TryParseExact(value, formats, CultureInfo.InvariantCulture, DateTimeStyles.None, out var parsed))
        {
            return parsed.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        }
        if (DateTime.TryParse(value, CultureInfo.InvariantCulture, DateTimeStyles.AssumeLocal, out var dateTime))
        {
            return DateOnly.FromDateTime(dateTime).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        }
        return null;
    }

    private static DateOnly? ParseIsoDateOnly(string? value)
    {
        return DateOnly.TryParseExact(value, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var parsed)
            ? parsed
            : null;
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
        bool includeCurrentCompany,
        CancellationToken cancellationToken
    )
    {
        var fetchFields = BuildFetchFields(includeStock, includeCostCentres);
        CancellationTokenSource CreateVoucherCallCts()
        {
            var cts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            cts.CancelAfter(TimeSpan.FromSeconds(Math.Max(30, _voucherTallyTimeoutSec)));
            return cts;
        }

        if (_voucherFetchMode is "legacy" or "legacy_first")
        {
            Log(includeCurrentCompany
                ? $"Voucher fetch using built-in Voucher Register first ({fromDate:yyyy-MM-dd} to {toDate:yyyy-MM-dd})"
                : $"Voucher fetch using built-in Voucher Register first with active Tally company context ({fromDate:yyyy-MM-dd} to {toDate:yyyy-MM-dd})");
            using var legacyFirstCts = CreateVoucherCallCts();
            var legacyFirst = await FetchVoucherRegisterXmlAsync(companyName, fromDate, toDate, legacyFirstCts.Token, includeCurrentCompany);
            if (_voucherFetchMode == "legacy" || EstimateVoucherCount(legacyFirst) > 0)
            {
                return legacyFirst;
            }
            Log("Voucher Register returned 0 vouchers; trying collection export because mode=legacy_first");
        }

        string filtered;
        try
        {
            using var collectionCts = CreateVoucherCallCts();
            filtered = await PostTallyXmlAsync(
                BuildCollectionXml(companyName, fromDate, toDate, fetchFields, includeCurrentCompany: includeCurrentCompany),
                includeCurrentCompany
                    ? $"fetching vouchers from '{companyName}' ({fromDate:yyyy-MM-dd} to {toDate:yyyy-MM-dd})"
                    : $"fetching vouchers from active Tally company for '{companyName}' ({fromDate:yyyy-MM-dd} to {toDate:yyyy-MM-dd})",
                collectionCts.Token
            );
        }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
        {
            Log($"Collection export timed out after {Math.Max(30, _voucherTallyTimeoutSec)}s; retrying with Voucher Register.");
            filtered = string.Empty;
        }
        if (EstimateVoucherCount(filtered) > 0)
        {
            return filtered;
        }

        Log("Collection export returned 0 vouchers; retrying with Voucher Register");

        using var legacyCts = CreateVoucherCallCts();
        var legacy = await FetchVoucherRegisterXmlAsync(companyName, fromDate, toDate, legacyCts.Token, includeCurrentCompany);
        if (EstimateVoucherCount(legacy) > 0 || !_allowUnfilteredFallback)
        {
            return legacy;
        }

        Log("Voucher Register also returned 0 vouchers; retrying unfiltered fallback (enabled)");

        using var unfilteredCts = CreateVoucherCallCts();
        return await PostTallyXmlAsync(
            BuildCollectionXml(companyName, fromDate, toDate, fetchFields, includeFilter: false, includeCurrentCompany: includeCurrentCompany),
            includeCurrentCompany
                ? $"fetching unfiltered vouchers from '{companyName}' ({fromDate:yyyy-MM-dd} to {toDate:yyyy-MM-dd})"
                : $"fetching unfiltered vouchers from active Tally company for '{companyName}' ({fromDate:yyyy-MM-dd} to {toDate:yyyy-MM-dd})",
            unfilteredCts.Token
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

    private static string BuildCollectionXml(
        string companyName,
        DateOnly fromDate,
        DateOnly toDate,
        string fetchFields,
        bool includeFilter = true,
        bool includeCurrentCompany = true
    )
    {
        var filterLine = includeFilter ? "<FILTERS>DateRange</FILTERS>" : string.Empty;
        var formulaLine = includeFilter ? "<SYSTEM TYPE=\"Formulae\" NAME=\"DateRange\">$$ISBETWEEN:$DATE:##SVFROMDATE:##SVTODATE</SYSTEM>" : string.Empty;
        var currentCompanyLine = includeCurrentCompany
            ? $"  <SVCURRENTCOMPANY>{Escape(companyName)}</SVCURRENTCOMPANY>{Environment.NewLine}"
            : string.Empty;
        return $"""
<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>VouchersExport</ID></HEADER>
<BODY><DESC>
<STATICVARIABLES>
  <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
{currentCompanyLine}  <SVFROMDATE>{fromDate:yyyyMMdd}</SVFROMDATE>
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
        CancellationToken cancellationToken,
        bool includeCurrentCompany = true
    )
    {
        try
        {
            return await PostTallyXmlAsync(
                BuildLegacyXml(companyName, fromDate, toDate, includeCurrentCompany),
                includeCurrentCompany
                    ? $"fetching voucher register from '{companyName}' ({fromDate:yyyy-MM-dd} to {toDate:yyyy-MM-dd})"
                    : $"fetching voucher register from active Tally company for '{companyName}' ({fromDate:yyyy-MM-dd} to {toDate:yyyy-MM-dd})",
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

    private static bool IsCurrentDateProbeError(Exception ex)
    {
        var message = ex.ToString();
        return message.Contains("SVCurrentDate", StringComparison.OrdinalIgnoreCase)
            || message.Contains("CollectorCurrentDate", StringComparison.OrdinalIgnoreCase);
    }

    private static bool IsTallyConnectivityError(Exception ex)
    {
        var message = ex.ToString();
        return message.Contains("Cannot reach Tally", StringComparison.OrdinalIgnoreCase)
            || message.Contains("Start Tally", StringComparison.OrdinalIgnoreCase)
            || message.Contains("timed out", StringComparison.OrdinalIgnoreCase);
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

    private static TallyDateResult? BuildJobDateFallback(AgentJob job, string companyName)
    {
        var parsedFrom = ParseDate(job.DateFrom);
        var parsedTo = ParseDate(job.DateTo);
        if (parsedFrom is null || parsedTo is null)
        {
            return null;
        }

        var dateFrom = parsedFrom.Value;
        var dateTo = parsedTo.Value;
        if (dateTo < dateFrom)
        {
            (dateFrom, dateTo) = (dateTo, dateFrom);
        }

        var fromIso = dateFrom.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        var toIso = dateTo.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        var rawXml =
            $"<COLLECTORDATEFALLBACK><SOURCE>backend_previous_workflow</SOURCE>"
            + $"<COMPANY>{Escape(companyName)}</COMPANY>"
            + $"<DATEFROM>{fromIso}</DATEFROM><DATETO>{toIso}</DATETO></COLLECTORDATEFALLBACK>";

        return new TallyDateResult
        {
            DateFrom = fromIso,
            DateTo = toIso,
            CurrentDate = toIso,
            PeriodStart = fromIso,
            PeriodEnd = toIso,
            RawXml = rawXml,
        };
    }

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

    private readonly record struct LanBootstrapProbeResult(string Endpoint, BootstrapResponse? Bootstrap);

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

    private sealed class TallyDateResult
    {
        public string DateFrom { get; set; } = "";

        public string DateTo { get; set; } = "";

        public string? CurrentDate { get; set; }

        public string? PeriodStart { get; set; }

        public string? PeriodEnd { get; set; }

        public string? RawXml { get; set; }
    }

    private sealed class TallyPrecheckResult
    {
        public bool UseActiveCompanyContextForMasters { get; set; }
    }
}

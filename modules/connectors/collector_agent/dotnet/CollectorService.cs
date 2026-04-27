using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;

namespace TallyCollector;

internal sealed class CollectorService : IDisposable
{
    private readonly HttpClient _backendClient;
    private readonly HttpClient _tallyClient;
    private readonly object _sync = new();
    private readonly List<string> _logs = new();
    private readonly CancellationTokenSource _cts = new();
    private readonly string _logFilePath = Path.Combine(AppContext.BaseDirectory, "collector_runtime.log");

    public CollectorState State { get; } = new();
    public event Action? StateChanged;

    private readonly string _backendBaseUrl = (Environment.GetEnvironmentVariable("BACKEND_BASE_URL") ?? "http://127.0.0.1:8014/api").TrimEnd('/');
    private readonly string _tallyHost = Environment.GetEnvironmentVariable("TALLY_HOST") ?? "localhost";
    private readonly int _tallyPort = ParseInt("TALLY_PORT", 9000);
    private readonly string _agentId = Environment.GetEnvironmentVariable("AGENT_ID") ?? $"{Environment.MachineName}-collector";
    private readonly string _agentToken = Environment.GetEnvironmentVariable("AGENT_SHARED_TOKEN") ?? "change-me-agent-token";
    private readonly int _chunkDays = ParseInt("COLLECTOR_CHUNK_DAYS", 1);
    private readonly int _tallyTimeoutSec = ParseInt("COLLECTOR_TALLY_TIMEOUT_SEC", 900);
    private readonly int _backendPushTimeoutSec = ParseInt("COLLECTOR_PUSH_TIMEOUT_SEC", 900);
    private readonly bool _allowUnfilteredFallback = ParseBool("COLLECTOR_ALLOW_UNFILTERED_FALLBACK", false);

    public CollectorService()
    {
        _backendClient = new HttpClient { BaseAddress = new Uri(_backendBaseUrl + "/"), Timeout = TimeSpan.FromSeconds(60) };
        _backendClient.DefaultRequestHeaders.Add("x-agent-token", _agentToken);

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
        try
        {
            using var registerContent = new FormUrlEncodedContent(new Dictionary<string, string>
            {
                ["agent_id"] = _agentId,
                ["version"] = "2.0"
            });
            await _backendClient.PostAsync("sync/agent/register", registerContent, _cts.Token);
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
        catch (Exception ex)
        {
            UpdateState(status: "error", message: $"Backend job poll failed: {ex.Message}", lastError: ex.Message);
            return false;
        }

        if (job is null)
        {
            UpdateState(status: "idle", message: "Waiting for job...", clearJobId: true, clearRunId: true);
            Log("No queued job");
            return false;
        }

        UpdateState(status: "running", message: $"Picked job #{job.Id}", jobId: job.Id, runId: job.SyncRunId);
        Log($"Picked job {job.Id} company_id={job.CompanyId} date_from={job.DateFrom} date_to={job.DateTo}");

        try
        {
            await SendHeartbeatAsync(job.Id);
            Log($"Heartbeat sent for job {job.Id}");
            var companyName = await GetCompanyNameAsync(job.CompanyId);
            if (string.IsNullOrWhiteSpace(companyName))
            {
                throw new InvalidOperationException("Company name not found in backend");
            }
            Log($"Resolved company name: {companyName}");

            var dateFrom = ParseDate(job.DateFrom) ?? new DateOnly(2000, 1, 1);
            var dateTo = ParseDate(job.DateTo) ?? DateOnly.FromDateTime(DateTime.Today);
            if (dateTo < dateFrom)
            {
                (dateFrom, dateTo) = (dateTo, dateFrom);
            }

            var chunks = BuildChunks(dateFrom, dateTo, _chunkDays);
            var processed = 0;
            var failed = 0;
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
                        await SendHeartbeatAsync(job.Id);
                        Log($"Fetching chunk {chunkIndex}/{totalChunks} {chunkFrom:yyyy-MM-dd}..{chunkTo:yyyy-MM-dd} attempt {attempt}");

                        var rawXml = await FetchVouchersXmlAsync(companyName, chunkFrom, chunkTo, _cts.Token);
                        var approx = EstimateVoucherCount(rawXml);
                        Log($"Fetched chunk {chunkIndex}/{totalChunks}; xml_len={rawXml.Length}; approx_vouchers={approx}");

                        UpdateState(message: $"Pushing chunk {chunkIndex}/{totalChunks} (approx {approx:N0} vouchers, try {attempt}/3)");
                        var batchResponse = await PushXmlBatchAsync(job.Id, rawXml);
                        Log($"Pushed chunk {chunkIndex}/{totalChunks}; total_processed={batchResponse.TotalProcessed}; total_failed={batchResponse.TotalFailed}");

                        processed = batchResponse.TotalProcessed;
                        failed = batchResponse.TotalFailed;
                        UpdateState(
                            processed: processed,
                            failed: failed,
                            message: $"Uploaded {processed:N0} vouchers (chunk {chunkIndex}/{totalChunks})"
                        );

                        await SendHeartbeatAsync(job.Id);
                        break;
                    }
                    catch (TaskCanceledException) when (!_cts.IsCancellationRequested)
                    {
                        if (attempt >= 3)
                        {
                            throw new TimeoutException($"Timed out while processing chunk {chunkIndex}/{totalChunks} ({chunkFrom:yyyy-MM-dd} to {chunkTo:yyyy-MM-dd}) after 3 attempts");
                        }
                        await Task.Delay(TimeSpan.FromSeconds(2), _cts.Token);
                    }
                }
            }

            await CompleteAsync(job.Id);
            Log($"Completed job {job.Id}");
            UpdateState(status: "idle", message: $"Job #{job.Id} completed ({processed:N0} vouchers)", clearJobId: true);
        }
        catch (Exception ex)
        {
            UpdateState(status: "error", message: $"Job #{job.Id} failed: {ex.Message}", lastError: ex.Message);
            Log($"Job {job.Id} failed: {ex}");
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

    private async Task<AgentJob?> PullJobAsync()
    {
        using var response = await _backendClient.GetAsync($"sync/agent/job?agent_id={Uri.EscapeDataString(_agentId)}", _cts.Token);
        if (response.StatusCode == System.Net.HttpStatusCode.NoContent)
        {
            return null;
        }
        response.EnsureSuccessStatusCode();
        var json = await response.Content.ReadAsStringAsync(_cts.Token);
        if (string.IsNullOrWhiteSpace(json) || json.Trim() == "null")
        {
            return null;
        }
        return JsonSerializer.Deserialize<AgentJob>(json, JsonOpts);
    }

    private async Task<string?> GetCompanyNameAsync(int companyId)
    {
        using var client = new HttpClient { BaseAddress = new Uri(_backendBaseUrl + "/"), Timeout = TimeSpan.FromSeconds(30) };
        using var response = await client.GetAsync("companies", _cts.Token);
        response.EnsureSuccessStatusCode();
        var json = await response.Content.ReadAsStringAsync(_cts.Token);
        var companies = JsonSerializer.Deserialize<List<CompanyDto>>(json, JsonOpts) ?? [];
        var company = companies.FirstOrDefault(c => c.Id == companyId);
        return company?.TallyCompanyName ?? company?.DisplayName;
    }

    private async Task SendHeartbeatAsync(int jobId)
    {
        using var response = await _backendClient.PostAsync($"sync/agent/job/{jobId}/heartbeat", content: null, _cts.Token);
        response.EnsureSuccessStatusCode();
        UpdateState(lastHeartbeat: DateTime.Now.ToString("HH:mm:ss"));
    }

    private async Task<BatchResponse> PushXmlBatchAsync(int jobId, string rawXml)
    {
        using var client = new HttpClient { BaseAddress = new Uri(_backendBaseUrl + "/"), Timeout = TimeSpan.FromSeconds(_backendPushTimeoutSec) };
        client.DefaultRequestHeaders.Add("x-agent-token", _agentToken);
        using var content = new StringContent(JsonSerializer.Serialize(new { xml_text = rawXml }), Encoding.UTF8, "application/json");
        using var response = await client.PostAsync($"sync/agent/job/{jobId}/xml-batch", content, _cts.Token);
        response.EnsureSuccessStatusCode();
        var json = await response.Content.ReadAsStringAsync(_cts.Token);
        return JsonSerializer.Deserialize<BatchResponse>(json, JsonOpts) ?? new BatchResponse();
    }

    private async Task CompleteAsync(int jobId)
    {
        using var response = await _backendClient.PostAsync($"sync/agent/job/{jobId}/complete", content: null, _cts.Token);
        response.EnsureSuccessStatusCode();
    }

    private async Task FailAsync(int jobId, string error)
    {
        using var content = new FormUrlEncodedContent(new Dictionary<string, string> { ["error_summary"] = error[..Math.Min(1000, error.Length)] });
        using var response = await _backendClient.PostAsync($"sync/agent/job/{jobId}/fail", content, _cts.Token);
        response.EnsureSuccessStatusCode();
    }

    private async Task<string> FetchVouchersXmlAsync(string companyName, DateOnly fromDate, DateOnly toDate, CancellationToken cancellationToken)
    {
        using var collectionContent = new StringContent(BuildCollectionXml(companyName, fromDate, toDate), Encoding.UTF8, "application/xml");
        using var collectionResponse = await _tallyClient.PostAsync("", collectionContent, cancellationToken);
        collectionResponse.EnsureSuccessStatusCode();
        var filtered = await collectionResponse.Content.ReadAsStringAsync(cancellationToken);
        if (EstimateVoucherCount(filtered) > 0)
        {
            return filtered;
        }

        Log("Collection export returned 0 vouchers; retrying with Voucher Register");

        using var legacyContent = new StringContent(BuildLegacyXml(companyName, fromDate, toDate), Encoding.UTF8, "application/xml");
        using var legacyResponse = await _tallyClient.PostAsync("", legacyContent, cancellationToken);
        legacyResponse.EnsureSuccessStatusCode();
        var legacy = await legacyResponse.Content.ReadAsStringAsync(cancellationToken);
        if (EstimateVoucherCount(legacy) > 0 || !_allowUnfilteredFallback)
        {
            return legacy;
        }

        Log("Voucher Register also returned 0 vouchers; retrying unfiltered fallback (enabled)");

        using var fallbackContent = new StringContent(BuildCollectionXml(companyName, fromDate, toDate, includeFilter: false), Encoding.UTF8, "application/xml");
        using var fallbackResponse = await _tallyClient.PostAsync("", fallbackContent, cancellationToken);
        fallbackResponse.EnsureSuccessStatusCode();
        return await fallbackResponse.Content.ReadAsStringAsync(cancellationToken);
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

    private static string BuildCollectionXml(string companyName, DateOnly fromDate, DateOnly toDate, bool includeFilter = true)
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
    <FETCH>{FetchFields}</FETCH>
  </COLLECTION>
  {formulaLine}
</TDLMESSAGE></TDL>
</DESC></BODY></ENVELOPE>
""";
    }

    private static string BuildLegacyXml(string companyName, DateOnly fromDate, DateOnly toDate)
    {
        return $"""
<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Data</TYPE><ID>Voucher Register</ID></HEADER>
<BODY><DESC>
<STATICVARIABLES>
  <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
  <SVCURRENTCOMPANY>{Escape(companyName)}</SVCURRENTCOMPANY>
  <SVFROMDATE>{fromDate:yyyyMMdd}</SVFROMDATE>
  <SVTODATE>{toDate:yyyyMMdd}</SVTODATE>
</STATICVARIABLES>
</DESC></BODY></ENVELOPE>
""";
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
        var line = $"[{DateTime.Now:yyyy-MM-dd HH:mm:ss}] {message}";
        lock (_sync)
        {
            _logs.Add($"[{DateTime.Now:HH:mm:ss}] {message}");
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

    private static bool ParseBool(string envVar, bool fallback)
        => (Environment.GetEnvironmentVariable(envVar) ?? string.Empty).Trim().ToLowerInvariant() switch
        {
            "1" or "true" or "yes" => true,
            "0" or "false" or "no" => false,
            _ => fallback,
        };

    private static DateOnly? ParseDate(string? raw)
        => DateOnly.TryParse(raw, out var value) ? value : null;

    private static string Escape(string value)
        => System.Security.SecurityElement.Escape(value) ?? value;

    private static readonly JsonSerializerOptions JsonOpts = new()
    {
        PropertyNameCaseInsensitive = true
    };

    private const string FetchFields =
        "GUID,DATE,EFFECTIVEDATE,VOUCHERTYPENAME,VOUCHERNUMBER,PARTYLEDGERNAME,PARTYNAME,PARTYMAILINGNAME,PARTYPINCODE,PARTYADDRESSTYPE,PARTYGSTIN,PLACEOFSUPPLY,PLACEOFPARTY,BILLTOPLACE,SHIPTOPLACE,REFERENCE,REFERENCEDATE,NARRATION,ISCANCELLED,ISOPTIONAL,IRN,IRNACKNO,EWAYBILLNUMBER,EWAYBILLNO,VATWAYBILLNO,VATWAYBILLNUMBER,ISEWAYBILLAPPLICABLE,EWAYBILLDATE,EWAYBILLGENDATE,EWAYBILLSTATUS,EWAYBILLSTATUSTEXT,VEHICLENUMBER,GOODSVEHICLENUMBER,VATVEHICLENUMBER,VATVEHICLENO,VEHICLETYPE,TRANSPORTMODE,TRANSPORT,TRANSPORTERNAME,TRANSPORTERID,TRANSPORTERGSTIN,DISTANCE,DISTANCEKM,BUYERNAME,BASICBUYERNAME,CONSIGNEENAME,BASICBUYERADDRESS,BUYERADDRESS,BASICSHIPTOADDRESS,CONSIGNEEADDRESS,MAILINGNAME,ADDRESSTYPE,COUNTRY,GSTREGISTRATIONTYPE,PARTYGSTREGISTRATIONTYPE,ENTEREDBY,ALTEREDBY,DISPATCHFROM,DISPATCHFROMPLACE,DISPATCHFROMLOCATION,DISPATCHFROMNAME,DISPATCHFROMSTATENAME,DISPATCHFROMPINCODE,DISPATCHEDTHROUGH,DISPATCHTHROUGH,DISPATCHDATE,DESTINATION,DISPATCHDESTINATION,DISPATCHDOCNO,DISPATCHDOCUMENTNO,CARRIERNAME,CARRIERNAMEAGENT,AGENTNAME,BILLOFLADINGNO,BILLOFLADINGLRRRNO,LRRRNO,LORRYRECEIPTNO,BILLOFLADINGDATE,LRRRDATE,LORRYRECPTDATE,AIRWAYBILLDATE,PARTBMODE,TRANSPORTMODEPARTB,PARTBDOCNO,PARTBDOCUMENTNO,PARTBDOCDATE,PARTBDOCUMENTDATE,ALLLEDGERENTRIES.LEDGERNAME,ALLLEDGERENTRIES.AMOUNT,ALLLEDGERENTRIES.COSTCENTRENAME,ALLLEDGERENTRIES.BILLALLOCATIONS.NAME,ALLLEDGERENTRIES.BILLALLOCATIONS.BILLTYPE,ALLLEDGERENTRIES.BILLALLOCATIONS.BILLCREDITPERIOD,ALLLEDGERENTRIES.BILLALLOCATIONS.BILLDUEDATE,ALLLEDGERENTRIES.BILLALLOCATIONS.AMOUNT,LEDGERENTRIES.LEDGERNAME,LEDGERENTRIES.AMOUNT,LEDGERENTRIES.COSTCENTRENAME,LEDGERENTRIES.BILLALLOCATIONS.NAME,LEDGERENTRIES.BILLALLOCATIONS.BILLTYPE,LEDGERENTRIES.BILLALLOCATIONS.BILLCREDITPERIOD,LEDGERENTRIES.BILLALLOCATIONS.BILLDUEDATE,LEDGERENTRIES.BILLALLOCATIONS.AMOUNT,ALLINVENTORYENTRIES.STOCKITEMNAME,ALLINVENTORYENTRIES.ACTUALQTY,ALLINVENTORYENTRIES.BILLEDQTY,ALLINVENTORYENTRIES.RATE,ALLINVENTORYENTRIES.AMOUNT,ALLINVENTORYENTRIES.HSNCODE,ALLINVENTORYENTRIES.DISCOUNT,ALLINVENTORYENTRIES.GODOWNNAME,ALLINVENTORYENTRIES.DESTINATIONGODOWNNAME,ALLINVENTORYENTRIES.BATCHNAME,ALLINVENTORYENTRIES.BASICBATCHNAME,ALLINVENTORYENTRIES.TRACKINGNUMBER,ALLINVENTORYENTRIES.BATCHALLOCATIONS.BATCHNAME,ALLINVENTORYENTRIES.BATCHALLOCATIONS.GODOWNNAME,ALLINVENTORYENTRIES.BATCHALLOCATIONS.DESTINATIONGODOWNNAME,ALLINVENTORYENTRIES.BATCHALLOCATIONS.ACTUALQTY,ALLINVENTORYENTRIES.BATCHALLOCATIONS.BILLEDQTY,ALLINVENTORYENTRIES.BATCHALLOCATIONS.RATE,ALLINVENTORYENTRIES.BATCHALLOCATIONS.AMOUNT,ALLINVENTORYENTRIES.ACCOUNTINGALLOCATIONS.LEDGERNAME,ALLINVENTORYENTRIES.ACCOUNTINGALLOCATIONS.AMOUNT,INVENTORYENTRIES.STOCKITEMNAME,INVENTORYENTRIES.ACTUALQTY,INVENTORYENTRIES.BILLEDQTY,INVENTORYENTRIES.RATE,INVENTORYENTRIES.AMOUNT,INVENTORYENTRIES.HSNCODE,INVENTORYENTRIES.DISCOUNT,INVENTORYENTRIES.GODOWNNAME,INVENTORYENTRIES.DESTINATIONGODOWNNAME,INVENTORYENTRIES.BATCHNAME,INVENTORYENTRIES.BASICBATCHNAME,INVENTORYENTRIES.TRACKINGNUMBER,INVENTORYENTRIES.BATCHALLOCATIONS.BATCHNAME,INVENTORYENTRIES.BATCHALLOCATIONS.GODOWNNAME,INVENTORYENTRIES.BATCHALLOCATIONS.DESTINATIONGODOWNNAME,INVENTORYENTRIES.BATCHALLOCATIONS.ACTUALQTY,INVENTORYENTRIES.BATCHALLOCATIONS.BILLEDQTY,INVENTORYENTRIES.BATCHALLOCATIONS.RATE,INVENTORYENTRIES.BATCHALLOCATIONS.AMOUNT,INVENTORYENTRIES.ACCOUNTINGALLOCATIONS.LEDGERNAME,INVENTORYENTRIES.ACCOUNTINGALLOCATIONS.AMOUNT,INVENTORYENTRIESIN.STOCKITEMNAME,INVENTORYENTRIESIN.ACTUALQTY,INVENTORYENTRIESIN.BILLEDQTY,INVENTORYENTRIESIN.RATE,INVENTORYENTRIESIN.AMOUNT,INVENTORYENTRIESIN.GODOWNNAME,INVENTORYENTRIESIN.DESTINATIONGODOWNNAME,INVENTORYENTRIESIN.BATCHNAME,INVENTORYENTRIESIN.BASICBATCHNAME,INVENTORYENTRIESIN.TRACKINGNUMBER,INVENTORYENTRIESIN.BATCHALLOCATIONS.BATCHNAME,INVENTORYENTRIESIN.BATCHALLOCATIONS.GODOWNNAME,INVENTORYENTRIESIN.BATCHALLOCATIONS.DESTINATIONGODOWNNAME,INVENTORYENTRIESIN.BATCHALLOCATIONS.ACTUALQTY,INVENTORYENTRIESIN.BATCHALLOCATIONS.BILLEDQTY,INVENTORYENTRIESIN.BATCHALLOCATIONS.RATE,INVENTORYENTRIESIN.BATCHALLOCATIONS.AMOUNT,INVENTORYENTRIESIN.ACCOUNTINGALLOCATIONS.LEDGERNAME,INVENTORYENTRIESIN.ACCOUNTINGALLOCATIONS.AMOUNT,INVENTORYENTRIESOUT.STOCKITEMNAME,INVENTORYENTRIESOUT.ACTUALQTY,INVENTORYENTRIESOUT.BILLEDQTY,INVENTORYENTRIESOUT.RATE,INVENTORYENTRIESOUT.AMOUNT,INVENTORYENTRIESOUT.GODOWNNAME,INVENTORYENTRIESOUT.DESTINATIONGODOWNNAME,INVENTORYENTRIESOUT.BATCHNAME,INVENTORYENTRIESOUT.BASICBATCHNAME,INVENTORYENTRIESOUT.TRACKINGNUMBER,INVENTORYENTRIESOUT.BATCHALLOCATIONS.BATCHNAME,INVENTORYENTRIESOUT.BATCHALLOCATIONS.GODOWNNAME,INVENTORYENTRIESOUT.BATCHALLOCATIONS.DESTINATIONGODOWNNAME,INVENTORYENTRIESOUT.BATCHALLOCATIONS.ACTUALQTY,INVENTORYENTRIESOUT.BATCHALLOCATIONS.BILLEDQTY,INVENTORYENTRIESOUT.BATCHALLOCATIONS.RATE,INVENTORYENTRIESOUT.BATCHALLOCATIONS.AMOUNT,INVENTORYENTRIESOUT.ACCOUNTINGALLOCATIONS.LEDGERNAME,INVENTORYENTRIESOUT.ACCOUNTINGALLOCATIONS.AMOUNT";

    private sealed class AgentJob
    {
        [JsonPropertyName("id")]
        public int Id { get; set; }

        [JsonPropertyName("company_id")]
        public int CompanyId { get; set; }

        [JsonPropertyName("sync_run_id")]
        public int? SyncRunId { get; set; }

        [JsonPropertyName("date_from")]
        public string? DateFrom { get; set; }

        [JsonPropertyName("date_to")]
        public string? DateTo { get; set; }
    }

    private sealed class CompanyDto
    {
        [JsonPropertyName("id")]
        public int Id { get; set; }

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
}



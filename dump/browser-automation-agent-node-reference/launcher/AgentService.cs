using System.Collections.Concurrent;
using System.Diagnostics;
using System.IO.Compression;
using System.Reflection;
using System.Text;
using System.Text.RegularExpressions;

namespace EdoxBrowserAutomationAgent;

internal sealed class AgentService : IDisposable
{
    private readonly ConcurrentQueue<string> _logs = new();
    private readonly object _sync = new();
    private Process? _agentProcess;
    private CancellationTokenSource? _startCts;
    private bool _isStarting;
    private bool _disposed;

    public AgentState State { get; } = new();
    public event Action? StateChanged;

    public AgentConfig Config { get; private set; } = AgentConfigStore.Load();

    public IReadOnlyList<string> GetLogs() => _logs.ToArray();

    public void SaveConfig(AgentConfig config)
    {
        Config = AgentConfigStore.Normalize(config);
        AgentConfigStore.Save(Config);
        Log($"Saved agent settings to {AgentConfigStore.StatePath}");
        UpdateState(message: "Settings saved.", apiBaseUrl: Config.ApiBaseUrl);
    }

    public void Start(AgentConfig config)
    {
        lock (_sync)
        {
            var normalizedConfig = AgentConfigStore.Normalize(config);
            if (_isStarting)
            {
                Log("Agent is already starting.");
                return;
            }
            if (_agentProcess is { HasExited: false })
            {
                Log("Agent is already running.");
                return;
            }
            if (AgentConfigStore.BlocksPairingStart(normalizedConfig))
            {
                Config = normalizedConfig;
                var message = AgentConfigStore.GetPairingSetupMessage();
                Log(message);
                UpdateState(status: "Setup Error", message: message, apiBaseUrl: Config.ApiBaseUrl, errorsDelta: 1, isRunning: false);
                return;
            }
            SaveConfig(normalizedConfig);
            _startCts?.Cancel();
            _startCts = new CancellationTokenSource();
            _isStarting = true;
            UpdateState(status: "Starting", message: "Preparing local browser automation runtime...", isRunning: true);
            _ = Task.Run(() => StartAsync(_startCts.Token));
        }
    }

    public void Stop()
    {
        lock (_sync)
        {
            _startCts?.Cancel();
            _isStarting = false;
            if (_agentProcess is { HasExited: false })
            {
                Log("Stopping browser automation worker...");
                try
                {
                    _agentProcess.Kill(entireProcessTree: true);
                    _agentProcess.WaitForExit(5000);
                }
                catch (Exception ex)
                {
                    Log($"Failed to stop worker cleanly: {ex.Message}");
                }
            }
            _agentProcess?.Dispose();
            _agentProcess = null;
            UpdateState(status: "Stopped", message: "Agent is not running.", isRunning: false);
        }
    }

    public int SelfTest()
    {
        var logPath = Path.Combine(AgentConfigStore.RootDir, "self_test.log");
        void SelfTestLog(string message)
        {
            Directory.CreateDirectory(AgentConfigStore.RootDir);
            File.AppendAllText(logPath, $"[{DateTime.Now:O}] {message}{Environment.NewLine}");
        }

        try
        {
            File.WriteAllText(logPath, $"[{DateTime.Now:O}] Starting browser agent self-test.{Environment.NewLine}");
            PrepareRuntime();
            SelfTestLog("Runtime prepared.");
            var tools = ResolveTools();
            SelfTestLog($"Resolved tools: node={tools.NodePath}; npm={tools.NpmPath}; npx={tools.NpxPath}; viaNode={tools.RunNpmViaNode}");
            var installCode = EnsureDependencies(tools);
            SelfTestLog($"Dependency check exit code: {installCode}");
            if (installCode != 0) return installCode;
            var playwrightCode = EnsurePlaywright(tools);
            SelfTestLog($"Playwright check exit code: {playwrightCode}");
            if (playwrightCode != 0) return playwrightCode;
            var dryRunCode = RunCommand(tools.NodePath, ["src/index.js", "--dry-run"], AgentConfigStore.RuntimeDir);
            SelfTestLog($"Dry run exit code: {dryRunCode}");
            return dryRunCode;
        }
        catch (Exception ex)
        {
            SelfTestLog(ex.ToString());
            return 1;
        }
    }

    private async Task StartAsync(CancellationToken cancellationToken)
    {
        try
        {
            PrepareRuntime();
            var tools = ResolveTools();

            var nodeVersion = CaptureCommand(tools.NodePath, ["--version"], AgentConfigStore.RuntimeDir).Trim();
            Log($"Node.js: {nodeVersion}");

            var installCode = EnsureDependencies(tools);
            if (installCode != 0)
            {
                UpdateState(status: "Error", message: $"npm install failed with exit code {installCode}.", errorsDelta: 1, isRunning: false);
                _isStarting = false;
                return;
            }

            var playwrightCode = EnsurePlaywright(tools);
            if (playwrightCode != 0)
            {
                UpdateState(status: "Error", message: $"Playwright browser install failed with exit code {playwrightCode}.", errorsDelta: 1, isRunning: false);
                _isStarting = false;
                return;
            }

            if (cancellationToken.IsCancellationRequested)
            {
                _isStarting = false;
                return;
            }

            StartWorkerProcess(tools);
        }
        catch (Exception ex)
        {
            Log($"Agent startup failed: {ex}");
            UpdateState(status: "Error", message: ex.Message, errorsDelta: 1, isRunning: false);
            _isStarting = false;
        }

        await Task.CompletedTask;
    }

    private void StartWorkerProcess(ToolPaths tools)
    {
        Log("Starting browser automation worker...");
        var psi = BuildProcessStartInfo(tools.NodePath, ["src/index.js"], AgentConfigStore.RuntimeDir, redirect: true);
        psi.Environment["EDOX_AGENT_ID"] = Config.AgentId;
        psi.Environment["EDOX_AGENT_API_BASE"] = Config.ApiBaseUrl;
        psi.Environment["EDOX_AGENT_TOKEN"] = Config.AgentToken;
        psi.Environment["EDOX_AGENT_PAIRING_CODE"] = Config.PairingCode;
        psi.Environment["EDOX_AGENT_WORK_DIR"] = AgentConfigStore.RootDir;
        psi.Environment["EDOX_AGENT_BROWSER_CHANNEL"] = Config.BrowserChannel;

        var process = new Process { StartInfo = psi, EnableRaisingEvents = true };
        process.OutputDataReceived += (_, e) => HandleWorkerLine(e.Data);
        process.ErrorDataReceived += (_, e) => HandleWorkerLine(e.Data);
        process.Exited += (_, _) =>
        {
            var code = process.ExitCode;
            if (_disposed)
            {
                return;
            }
            Log($"Worker stopped with exit code {code}.");
            if (string.Equals(State.Status, "Setup Error", StringComparison.OrdinalIgnoreCase))
            {
                UpdateState(
                    status: "Setup Error",
                    message: State.Message,
                    errorsDelta: code == 0 ? 0 : 1,
                    isRunning: false
                );
                return;
            }
            UpdateState(
                status: code == 0 ? "Stopped" : "Error",
                message: code == 0 ? "Agent stopped." : $"Agent stopped with exit code {code}.",
                errorsDelta: code == 0 ? 0 : 1,
                isRunning: false
            );
        };

        if (!StartProcessWithRetry(process))
        {
            throw new InvalidOperationException("Could not start browser automation worker.");
        }
        _agentProcess = process;
        _isStarting = false;
        process.BeginOutputReadLine();
        process.BeginErrorReadLine();
        UpdateState(status: "Running", message: "Connected. Waiting for browser automation jobs...", isRunning: true);
    }

    private void HandleWorkerLine(string? line)
    {
        if (string.IsNullOrWhiteSpace(line))
        {
            return;
        }

        Log(line);
        var message = ExtractJsonMessage(line) ?? line;
        var status = "Running";
        var jobsDelta = 0;
        var errorsDelta = 0;

        if (line.Contains("Job accepted", StringComparison.OrdinalIgnoreCase))
        {
            status = "Running Job";
            jobsDelta = 1;
        }
        else if (line.Contains("Job completed", StringComparison.OrdinalIgnoreCase))
        {
            status = "Running";
            message = "Job completed. Waiting for jobs...";
        }
        else if (line.Contains("AGENT_SETUP_ERROR", StringComparison.OrdinalIgnoreCase)
            || line.Contains("pairing endpoint was not found", StringComparison.OrdinalIgnoreCase))
        {
            status = "Setup Error";
            message = "Set API Base URL to the Edox backend /api address, then click Start.";
            errorsDelta = 1;
        }
        else if (line.Contains("Job failed", StringComparison.OrdinalIgnoreCase) || line.Contains("ERROR", StringComparison.OrdinalIgnoreCase))
        {
            status = "Error";
            errorsDelta = 1;
        }
        else if (
            line.Contains("fetch failed", StringComparison.OrdinalIgnoreCase)
            || line.Contains("registration failed", StringComparison.OrdinalIgnoreCase)
            || line.Contains("Job poll failed", StringComparison.OrdinalIgnoreCase)
        )
        {
            status = "Connection Error";
            message = "Cannot reach backend. Check API Base URL and network.";
        }
        else if (line.Contains("heartbeat", StringComparison.OrdinalIgnoreCase) || line.Contains("jobs/next", StringComparison.OrdinalIgnoreCase))
        {
            message = "Connected. Waiting for browser automation jobs...";
        }

        var pairCode = ExtractPairCode(line);
        if (!string.IsNullOrWhiteSpace(pairCode))
        {
            status = "Pairing";
            message = $"Enter browser agent pair code {pairCode} in the Edox web app.";
        }

        UpdateState(status: status, message: message, pairCode: pairCode, jobsDelta: jobsDelta, errorsDelta: errorsDelta, isRunning: true);
    }

    private static string? ExtractJsonMessage(string line)
    {
        var match = Regex.Match(line, "\\] \\w+ (?<message>[^\\{]+)");
        if (match.Success)
        {
            return match.Groups["message"].Value.Trim();
        }
        return null;
    }

    private static string? ExtractPairCode(string line)
    {
        var match = Regex.Match(line, @"pair[_\s-]*code["":\s]+(?<code>[2-9A-HJ-NP-Z]{8})", RegexOptions.IgnoreCase);
        return match.Success ? match.Groups["code"].Value.ToUpperInvariant() : null;
    }

    private void PrepareRuntime()
    {
        Directory.CreateDirectory(AgentConfigStore.RuntimeDir);
        var assembly = Assembly.GetExecutingAssembly();
        using var payload = assembly.GetManifestResourceStream("payload.zip")
            ?? throw new InvalidOperationException("Embedded browser agent payload is missing.");
        using var archive = new ZipArchive(payload, ZipArchiveMode.Read);
        var runtimeRoot = Path.GetFullPath(AgentConfigStore.RuntimeDir);
        var nodeRuntimeExists = File.Exists(Path.Combine(runtimeRoot, "node_runtime", "node.exe"));
        foreach (var entry in archive.Entries)
        {
            var normalizedEntryName = entry.FullName.Replace('\\', '/');
            if (nodeRuntimeExists && normalizedEntryName.StartsWith("node_runtime/", StringComparison.OrdinalIgnoreCase))
            {
                continue;
            }

            var targetPath = Path.GetFullPath(Path.Combine(runtimeRoot, entry.FullName));
            if (!targetPath.StartsWith(runtimeRoot, StringComparison.OrdinalIgnoreCase))
            {
                throw new InvalidOperationException($"Blocked unsafe payload path: {entry.FullName}");
            }

            if (string.IsNullOrEmpty(entry.Name))
            {
                Directory.CreateDirectory(targetPath);
                continue;
            }

            Directory.CreateDirectory(Path.GetDirectoryName(targetPath)!);
            entry.ExtractToFile(targetPath, overwrite: true);
        }
        if (nodeRuntimeExists)
        {
            Log("Bundled Node.js runtime already exists locally; keeping existing copy.");
        }
        Log($"Prepared runtime at {AgentConfigStore.RuntimeDir}");
    }

    private int EnsureDependencies(ToolPaths tools)
    {
        var nodeModules = Path.Combine(AgentConfigStore.RuntimeDir, "node_modules");
        if (Directory.Exists(nodeModules))
        {
            return 0;
        }

        Log("Installing browser agent dependencies...");
        return tools.RunNpmViaNode
            ? RunCommandStreaming(tools.NodePath, [tools.NpmPath, "install", "--omit=dev"], AgentConfigStore.RuntimeDir)
            : RunCommandStreaming(tools.NpmPath, ["install", "--omit=dev"], AgentConfigStore.RuntimeDir);
    }

    private int EnsurePlaywright(ToolPaths tools)
    {
        if (!string.IsNullOrWhiteSpace(Config.BrowserChannel))
        {
            Log($"Using installed browser channel '{Config.BrowserChannel}'; skipping Playwright Chromium download.");
            return 0;
        }

        Log("Ensuring Playwright Chromium is installed...");
        var playwrightCli = Path.Combine(AgentConfigStore.RuntimeDir, "node_modules", "playwright", "cli.js");
        if (!File.Exists(playwrightCli))
        {
            Log("Playwright CLI is missing after dependency install.");
            return 1;
        }
        return RunCommandStreaming(tools.NodePath, [playwrightCli, "install", "chromium"], AgentConfigStore.RuntimeDir);
    }

    private ToolPaths ResolveTools()
    {
        var bundledNodeDir = Path.Combine(AgentConfigStore.RuntimeDir, "node_runtime");
        var bundledNode = Path.Combine(bundledNodeDir, "node.exe");
        var bundledNpm = Path.Combine(bundledNodeDir, "node_modules", "npm", "bin", "npm-cli.js");
        var bundledNpx = Path.Combine(bundledNodeDir, "node_modules", "npm", "bin", "npx-cli.js");
        if (File.Exists(bundledNode) && File.Exists(bundledNpm) && File.Exists(bundledNpx))
        {
            Log("Using bundled Node.js runtime.");
            return new ToolPaths(bundledNode, bundledNpm, bundledNpx, RunNpmViaNode: true);
        }

        return new ToolPaths(
            RequireCommand("node.exe", "node"),
            RequireCommand("npm.cmd", "npm"),
            RequireCommand("npx.cmd", "npx"),
            RunNpmViaNode: false
        );
    }

    private static string RequireCommand(params string[] commandCandidates)
    {
        foreach (var candidate in commandCandidates)
        {
            var commandPath = FindOnPath(candidate);
            if (!string.IsNullOrWhiteSpace(commandPath))
            {
                return commandPath;
            }
        }

        throw new FileNotFoundException($"Required command not found: {string.Join(" or ", commandCandidates)}. Install Node.js 20 or later.");
    }

    private static string? FindOnPath(string command)
    {
        if (Path.IsPathRooted(command) && File.Exists(command))
        {
            return command;
        }

        var pathValue = Environment.GetEnvironmentVariable("PATH") ?? string.Empty;
        var extensions = new List<string> { string.Empty };
        if (OperatingSystem.IsWindows() && string.IsNullOrWhiteSpace(Path.GetExtension(command)))
        {
            extensions.AddRange([".exe", ".cmd", ".bat"]);
        }

        foreach (var pathEntry in pathValue.Split(Path.PathSeparator, StringSplitOptions.RemoveEmptyEntries))
        {
            foreach (var extension in extensions)
            {
                var candidate = Path.Combine(pathEntry.Trim(), command + extension);
                if (File.Exists(candidate))
                {
                    return candidate;
                }
            }
        }

        return null;
    }

    private static int RunCommand(string fileName, IEnumerable<string> arguments, string workingDirectory)
    {
        var process = new Process { StartInfo = BuildProcessStartInfo(fileName, arguments, workingDirectory, redirect: false) };
        if (!StartProcessWithRetry(process))
        {
            throw new InvalidOperationException($"Could not start {fileName}.");
        }
        using (process)
        {
            process.WaitForExit();
            return process.ExitCode;
        }
    }

    private string CaptureCommand(string fileName, IEnumerable<string> arguments, string workingDirectory)
    {
        var process = new Process { StartInfo = BuildProcessStartInfo(fileName, arguments, workingDirectory, redirect: true) };
        if (!StartProcessWithRetry(process))
        {
            throw new InvalidOperationException($"Could not start {fileName}.");
        }
        using (process)
        {
            var stdout = process.StandardOutput.ReadToEnd();
            var stderr = process.StandardError.ReadToEnd();
            process.WaitForExit();
            if (process.ExitCode != 0)
            {
                throw new InvalidOperationException(stderr.Trim().Length > 0 ? stderr.Trim() : $"{fileName} exited with {process.ExitCode}.");
            }
            return stdout;
        }
    }

    private int RunCommandStreaming(string fileName, IEnumerable<string> arguments, string workingDirectory)
    {
        var psi = BuildProcessStartInfo(fileName, arguments, workingDirectory, redirect: true);
        using var process = new Process { StartInfo = psi };
        process.OutputDataReceived += (_, e) => Log(e.Data);
        process.ErrorDataReceived += (_, e) => Log(e.Data);
        if (!StartProcessWithRetry(process))
        {
            throw new InvalidOperationException($"Could not start {fileName}.");
        }
        process.BeginOutputReadLine();
        process.BeginErrorReadLine();
        process.WaitForExit();
        return process.ExitCode;
    }

    private static bool StartProcessWithRetry(Process process)
    {
        var deadline = DateTime.UtcNow.AddSeconds(12);
        while (true)
        {
            try
            {
                return process.Start();
            }
            catch (System.ComponentModel.Win32Exception ex) when (ex.NativeErrorCode == 32 && DateTime.UtcNow < deadline)
            {
                Thread.Sleep(500);
            }
            catch (IOException) when (DateTime.UtcNow < deadline)
            {
                Thread.Sleep(500);
            }
        }
    }

    private static ProcessStartInfo BuildProcessStartInfo(string fileName, IEnumerable<string> arguments, string workingDirectory, bool redirect)
    {
        var psi = new ProcessStartInfo
        {
            FileName = fileName,
            WorkingDirectory = workingDirectory,
            UseShellExecute = false,
            RedirectStandardOutput = redirect,
            RedirectStandardError = redirect,
            CreateNoWindow = true,
        };
        if (redirect)
        {
            psi.StandardOutputEncoding = Encoding.UTF8;
            psi.StandardErrorEncoding = Encoding.UTF8;
        }
        psi.Environment["NO_COLOR"] = "1";
        psi.Environment["FORCE_COLOR"] = "0";
        foreach (var arg in arguments)
        {
            psi.ArgumentList.Add(arg);
        }
        return psi;
    }

    private static string StripAnsi(string value)
    {
        return Regex.Replace(value, @"\x1B\[[0-?]*[ -/]*[@-~]", string.Empty);
    }

    private void UpdateState(
        string? status = null,
        string? message = null,
        string? apiBaseUrl = null,
        string? pairCode = null,
        int jobsDelta = 0,
        int errorsDelta = 0,
        bool? isRunning = null)
    {
        if (status != null) State.Status = status;
        if (message != null) State.Message = message;
        if (apiBaseUrl != null) State.ApiBaseUrl = apiBaseUrl;
        if (pairCode != null) State.PairCode = pairCode;
        if (jobsDelta != 0) State.JobsSeen += jobsDelta;
        if (errorsDelta != 0) State.Errors += errorsDelta;
        if (isRunning.HasValue) State.IsRunning = isRunning.Value;
        State.AgentId = Config.AgentId;
        State.LastEventAt = DateTime.Now.ToString("HH:mm:ss");
        StateChanged?.Invoke();
    }

    private void Log(string? message)
    {
        if (string.IsNullOrWhiteSpace(message))
        {
            return;
        }
        _logs.Enqueue($"[{DateTime.Now:HH:mm:ss}] {StripAnsi(message)}");
        while (_logs.Count > 1000 && _logs.TryDequeue(out _))
        {
            // Keep recent logs only.
        }
        StateChanged?.Invoke();
    }

    public void Dispose()
    {
        _disposed = true;
        Stop();
        _startCts?.Dispose();
    }

    private sealed record ToolPaths(string NodePath, string NpmPath, string NpxPath, bool RunNpmViaNode);
}

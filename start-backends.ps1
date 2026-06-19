param(
    [string]$BindHost = "127.0.0.1",
    [int]$PlatformPort = 8116,
    # Retained for command-line compatibility; Compliance GST now runs inside platform/backend.
    [int]$GstPort = 0,
    [int]$TrackerPort = 5201,
    [int]$Compliance26AsPort = 3310,
    [int]$StartupTimeoutSeconds = 180,
    [int]$WatchIntervalSeconds = 5,
    [bool]$StopExisting = $true,
    [switch]$ReuseRunningPlatform,
    # Retained for command-line compatibility; Tracker now runs inside platform/backend.
    [bool]$AllowTrackerFailure = $true,
    # Retained for command-line compatibility; 26AS now runs inside platform/backend.
    [bool]$StartCompliance26As = $true,
    [bool]$AutoRestartOnFailure = $true,
    [int]$RestartRetryDelaySeconds = 20,
    [int]$RestartTimeoutSeconds = 90,
    [switch]$Watch,
    # Retained for command-line compatibility; Compliance GST now runs inside platform/backend.
    [ValidateSet("start", "dev")]
    [string]$GstMode = "start",
    # Retained for command-line compatibility; 26AS now runs inside platform/backend.
    [ValidateSet("start", "dev")]
    [string]$Compliance26AsMode = "start"
)

$ErrorActionPreference = "Stop"

function Get-PidsByPort {
    param([int]$Port)
    $connections = Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue |
        Where-Object { $_.LocalPort -eq $Port }

    if ($connections) {
        return ($connections | Select-Object -ExpandProperty OwningProcess -Unique)
    }

    # Fallback for older environments where Get-NetTCPConnection is unavailable.
    $pids = @()
    $lines = netstat -ano -p tcp | Select-String "LISTENING"
    foreach ($line in $lines) {
        $parts = ($line.ToString().Trim() -split "\s+")
        if ($parts.Length -lt 5) { continue }
        if ($parts[1] -like "*:$Port") {
            $parsedPid = 0
            if ([int]::TryParse($parts[4], [ref]$parsedPid)) {
                $pids += $parsedPid
            }
        }
    }
    return ($pids | Select-Object -Unique)
}

function Stop-PortProcessIfRunning {
    param(
        [int]$Port,
        [string]$Reason
    )

    $procIds = @(Get-PidsByPort -Port $Port)
    if ($procIds.Count -eq 0) { return }

    foreach ($procId in $procIds) {
        try {
            $proc = Get-Process -Id $procId -ErrorAction Stop
            Write-Host "Stopping process on port $Port ($($proc.ProcessName), PID $procId) for $Reason..."
            Stop-Process -Id $procId -Force -ErrorAction Stop
        } catch {
            if ($_.Exception.Message -notmatch "Cannot find a process") {
                Write-Warning "Failed to stop process on port $Port (PID $procId): $($_.Exception.Message)"
            }
        }
    }
}

function Assert-PortFree {
    param(
        [int]$Port,
        [string]$Label
    )

    $procIds = @(Get-PidsByPort -Port $Port)
    if ($procIds.Count -gt 0) {
        throw "$Label port $Port is still in use by PID(s): $($procIds -join ', '). Stop them and retry."
    }
}

function Wait-ForPortFree {
    param(
        [int]$Port,
        [int]$TimeoutSeconds,
        [string]$Name
    )

    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    while ((Get-Date) -lt $deadline) {
        if (@(Get-PidsByPort -Port $Port).Count -eq 0) {
            return
        }
        Start-Sleep -Milliseconds 500
    }

    throw "$Name port $Port did not clear within $TimeoutSeconds seconds."
}

function Wait-ForPort {
    param(
        [int]$Port,
        [int]$TimeoutSeconds,
        [string]$Name,
        [string]$ErrorLogPath
    )

    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    while ((Get-Date) -lt $deadline) {
        if (@(Get-PidsByPort -Port $Port).Count -gt 0) {
            Write-Host "$Name is listening on port $Port." -ForegroundColor Green
            return
        }
        Start-Sleep -Milliseconds 500
    }

    if ($ErrorLogPath -and (Test-Path $ErrorLogPath)) {
        $errors = Get-Content -Path $ErrorLogPath -Tail 20
        if ($errors) {
            Write-Host "--- Last 20 lines of $Name error log ---" -ForegroundColor Red
            $errors | ForEach-Object { Write-Host $_ -ForegroundColor Red }
        }
    }
    throw "$Name did not start on port $Port within $TimeoutSeconds seconds."
}

function Restart-BackendIfDown {
    param(
        [string]$Name,
        [int]$Port,
        [string]$ErrorLogPath,
        [string]$PidFilePath,
        [hashtable]$RetryAfterByBackend,
        [int]$RetryDelaySeconds,
        [int]$TimeoutSeconds,
        [scriptblock]$StartAction
    )

    if (@(Get-PidsByPort -Port $Port).Count -gt 0) {
        return $true
    }

    if (-not $RetryAfterByBackend.ContainsKey($Name)) {
        $RetryAfterByBackend[$Name] = [datetime]::MinValue
    }

    $retryAfter = $RetryAfterByBackend[$Name]
    if ($retryAfter -and ((Get-Date) -lt $retryAfter)) {
        return $false
    }

    Write-Warning "$Name is DOWN on port $Port. Attempting auto-restart..."
    try {
        Stop-PortProcessIfRunning -Port $Port -Reason "$Name auto-restart"
        Wait-ForPortFree -Port $Port -TimeoutSeconds 5 -Name $Name
        & $StartAction
        Wait-ForPort -Port $Port -TimeoutSeconds $TimeoutSeconds -Name $Name -ErrorLogPath $ErrorLogPath
        if ($PidFilePath) {
            (@(Get-PidsByPort -Port $Port) -join ",") | Set-Content -Path $PidFilePath
        }
        $RetryAfterByBackend[$Name] = [datetime]::MinValue
        Write-Host "$Name auto-restarted successfully." -ForegroundColor Green
        return $true
    } catch {
        $RetryAfterByBackend[$Name] = (Get-Date).AddSeconds($RetryDelaySeconds)
        Write-Warning "$Name auto-restart failed. Next retry in $RetryDelaySeconds second(s). Details: $($_.Exception.Message)"
        return $false
    }
}

function Get-EnvValueFromFile {
    param(
        [string]$FilePath,
        [string]$Key
    )
    if (-not (Test-Path $FilePath)) { return $null }
    $line = Get-Content -Path $FilePath | Where-Object {
        ($_ -match "^\s*$Key\s*=") -and -not ($_ -match "^\s*#")
    } | Select-Object -First 1
    if (-not $line) { return $null }
    $value = ($line -replace "^\s*$Key\s*=\s*", "").Trim()
    if ($value.StartsWith("'") -and $value.EndsWith("'")) { return $value.Trim("'") }
    if ($value.StartsWith('"') -and $value.EndsWith('"')) { return $value.Trim('"') }
    return $value
}

function Read-DotEnvFile {
    param([string]$Path)

    $values = @{}
    if (-not (Test-Path $Path)) {
        return $values
    }

    foreach ($rawLine in Get-Content $Path) {
        $line = $rawLine.Trim()
        if (-not $line -or $line.StartsWith("#")) { continue }

        $idx = $line.IndexOf("=")
        if ($idx -lt 1) { continue }

        $key = $line.Substring(0, $idx).Trim()
        if (-not $key) { continue }

        $value = $line.Substring($idx + 1).Trim()
        if (
            ($value.StartsWith('"') -and $value.EndsWith('"')) -or
            ($value.StartsWith("'") -and $value.EndsWith("'"))
        ) {
            $value = $value.Substring(1, $value.Length - 2)
        }

        $values[$key] = $value
    }

    return $values
}

function Invoke-WithProcessEnv {
    param(
        [hashtable]$Variables,
        [scriptblock]$Action
    )

    $originalValues = @{}
    foreach ($key in $Variables.Keys) {
        $originalValues[$key] = [Environment]::GetEnvironmentVariable($key, "Process")
        $value = $Variables[$key]
        if ($null -eq $value -or $value -eq "") {
            [Environment]::SetEnvironmentVariable($key, $null, "Process")
        } else {
            [Environment]::SetEnvironmentVariable($key, [string]$value, "Process")
        }
    }

    try {
        & $Action
    } finally {
        foreach ($key in $originalValues.Keys) {
            [Environment]::SetEnvironmentVariable($key, $originalValues[$key], "Process")
        }
    }
}

function Invoke-StepWithRetry {
    param(
        [scriptblock]$Action,
        [string]$StepName,
        [string]$FailureMessage,
        [int]$MaxAttempts = 2,
        [int]$RetryDelaySeconds = 2
    )

    for ($attempt = 1; $attempt -le $MaxAttempts; $attempt++) {
        & $Action
        if ($LASTEXITCODE -eq 0) {
            return
        }

        if ($attempt -lt $MaxAttempts) {
            Write-Warning "$StepName failed with exit code $LASTEXITCODE (attempt $attempt/$MaxAttempts). Retrying in $RetryDelaySeconds second(s)..."
            Start-Sleep -Seconds $RetryDelaySeconds
            continue
        }

        throw "$FailureMessage with exit code $LASTEXITCODE"
    }
}


$repoRoot = $PSScriptRoot
$runtimeDir = Join-Path $repoRoot ".runtime"
$logsDir = Join-Path $runtimeDir "logs"
$platformPidFile = Join-Path $runtimeDir "platform_backend.pid"
$trackerPidFile = Join-Path $runtimeDir "tracker_backend.pid"
$compliance26AsPidFile = Join-Path $runtimeDir "compliance_26as_backend.pid"

$platformDir = Join-Path $repoRoot "platform\backend"
$platformEnvFile = Join-Path $platformDir ".env"
$platformEnvExampleFile = Join-Path $platformDir ".env.example"
$platformPython = Join-Path $platformDir ".venv\Scripts\python.exe"
$platformEnvPath = Join-Path $platformDir ".env"
$platformEnv = Read-DotEnvFile -Path $platformEnvPath
$null = $GstPort
$null = $GstMode
$null = $AllowTrackerFailure
$null = $StartCompliance26As
$null = $Compliance26AsMode

if (-not (Test-Path $platformDir)) {
    throw "Platform backend path missing: $platformDir"
}
if (-not (Test-Path $platformEnvFile) -and (Test-Path $platformEnvExampleFile)) {
    Write-Warning "Platform backend .env not found. Creating it from .env.example. Review DATABASE_URL and secrets before production use."
    Copy-Item -LiteralPath $platformEnvExampleFile -Destination $platformEnvFile
}
$platformDbUrl = Get-EnvValueFromFile -FilePath $platformEnvFile -Key "DATABASE_URL"
if ([string]::IsNullOrWhiteSpace($platformDbUrl)) {
    $platformDbUrl = Get-EnvValueFromFile -FilePath $platformEnvExampleFile -Key "DATABASE_URL"
    if (-not [string]::IsNullOrWhiteSpace($platformDbUrl)) {
        Write-Warning "DATABASE_URL is missing in $platformEnvFile. Falling back to $platformEnvExampleFile."
    }
}

New-Item -ItemType Directory -Path $runtimeDir -Force | Out-Null
New-Item -ItemType Directory -Path $logsDir -Force | Out-Null

if ($StopExisting) {
    Stop-PortProcessIfRunning -Port $TrackerPort -Reason "legacy Tracker sidecar cleanup"
    Remove-Item -LiteralPath $trackerPidFile -Force -ErrorAction SilentlyContinue
    Stop-PortProcessIfRunning -Port $Compliance26AsPort -Reason "legacy 26AS sidecar cleanup"
    Remove-Item -LiteralPath $compliance26AsPidFile -Force -ErrorAction SilentlyContinue
    if ($ReuseRunningPlatform) {
        Write-Host "ReuseRunningPlatform is enabled; existing platform backend will not be stopped."
    } else {
        Stop-PortProcessIfRunning -Port $PlatformPort -Reason "platform backend restart"
    }

    Wait-ForPortFree -Port $Compliance26AsPort -TimeoutSeconds 10 -Name "legacy 26AS sidecar"
    Wait-ForPortFree -Port $TrackerPort -TimeoutSeconds 10 -Name "legacy Tracker sidecar"
    if (-not $ReuseRunningPlatform) {
        Wait-ForPortFree -Port $PlatformPort -TimeoutSeconds 10 -Name "Platform backend"
    }
}
if ($ReuseRunningPlatform) {
    if (@(Get-PidsByPort -Port $PlatformPort).Count -gt 0) {
        Write-Host "Reusing existing platform backend on port $PlatformPort."
    }
} else {
    Assert-PortFree -Port $PlatformPort -Label "Platform backend"
}

$platformOutLog = Join-Path $logsDir "platform_backend.out.log"
$platformErrLog = Join-Path $logsDir "platform_backend.err.log"

Write-Host "Compliance GST routes are served by the platform backend; skipping legacy GST sidecar startup."
Write-Host "Tracker routes are served by the platform backend; skipping legacy Tracker sidecar startup."
Write-Host "26AS routes are served by the platform backend; skipping legacy 26AS sidecar startup."

$pythonCommand = if (Test-Path $platformPython) { $platformPython } else { "python" }
$reuseRunningPlatformNow = $ReuseRunningPlatform -and (@(Get-PidsByPort -Port $PlatformPort).Count -gt 0)
if ($reuseRunningPlatformNow) {
    Write-Host "Reusing running platform backend on port $PlatformPort."
    (@(Get-PidsByPort -Port $PlatformPort) -join ",") | Set-Content -Path $platformPidFile
} else {
    Write-Host "Starting platform backend from $platformDir ..."
    $platformProc = Start-Process `
        -FilePath $pythonCommand `
        -ArgumentList @("-m", "uvicorn", "app.main:app", "--host", $BindHost, "--port", "$PlatformPort") `
        -WorkingDirectory $platformDir `
        -WindowStyle Hidden `
        -RedirectStandardOutput $platformOutLog `
        -RedirectStandardError $platformErrLog `
        -PassThru

    Wait-ForPort -Port $PlatformPort -TimeoutSeconds $StartupTimeoutSeconds -Name "Platform backend" -ErrorLogPath $platformErrLog
    (@(Get-PidsByPort -Port $PlatformPort) -join ",") | Set-Content -Path $platformPidFile
}

Write-Host ""
Write-Host "Backends are running:"
Write-Host "- Compliance GST:   served by platform backend"
Write-Host "- Tracker API:      served by platform backend"
Write-Host "- 26AS API:         served by platform backend"
Write-Host "- Platform backend: http://$BindHost`:$PlatformPort"
Write-Host ""
Write-Host "PID files:"
Write-Host "- $platformPidFile"
Write-Host ""
Write-Host "Logs:"
Write-Host "- $platformOutLog"
Write-Host "- $platformErrLog"
Write-Host ""
Write-Host "Note: start-backends.ps1 launches services in background and returns to prompt."
Write-Host "Use .\\stop-backends.ps1 to stop them."
Write-Host "Frontend note: this script does not start the React UI."
Write-Host "Run .\\start-all.ps1 (or: cd platform\\frontend; npm run dev:vite) for http://127.0.0.1:5513."

if ($Watch) {
    if ($WatchIntervalSeconds -lt 1) {
        $WatchIntervalSeconds = 1
    }
    if ($RestartRetryDelaySeconds -lt 1) {
        $RestartRetryDelaySeconds = 1
    }
    if ($RestartTimeoutSeconds -lt 1) {
        $RestartTimeoutSeconds = $StartupTimeoutSeconds
    }

    $retryAfterByBackend = @{}

    $restartPlatformAction = {
        $pythonCommand = if (Test-Path $platformPython) { $platformPython } else { "python" }
        Start-Process `
            -FilePath $pythonCommand `
            -ArgumentList @("-m", "uvicorn", "app.main:app", "--host", $BindHost, "--port", "$PlatformPort") `
            -WorkingDirectory $platformDir `
            -WindowStyle Hidden `
            -RedirectStandardOutput $platformOutLog `
            -RedirectStandardError $platformErrLog `
            -PassThru | Out-Null
    }

    Write-Host ""
    Write-Host "Watching backend status every $WatchIntervalSeconds second(s). Press Ctrl+C to stop watching."
    if ($AutoRestartOnFailure) {
        Write-Host "Auto-restart is enabled (retry delay: $RestartRetryDelaySeconds s, startup timeout: $RestartTimeoutSeconds s)."
    } else {
        Write-Host "Auto-restart is disabled; watch mode will only report status."
    }
    while ($true) {
        $platformUp = (@(Get-PidsByPort -Port $PlatformPort).Count -gt 0)

        if ($AutoRestartOnFailure) {
            if (-not $platformUp) {
                Restart-BackendIfDown `
                    -Name "Platform backend" `
                    -Port $PlatformPort `
                    -ErrorLogPath $platformErrLog `
                    -PidFilePath $platformPidFile `
                    -RetryAfterByBackend $retryAfterByBackend `
                    -RetryDelaySeconds $RestartRetryDelaySeconds `
                    -TimeoutSeconds $RestartTimeoutSeconds `
                    -StartAction $restartPlatformAction | Out-Null
            }

            $platformUp = (@(Get-PidsByPort -Port $PlatformPort).Count -gt 0)
        }

        $statusLine = "[{0}] GST:{1} Tracker:{2} 26AS:{3} Platform:{4}" -f `
            (Get-Date -Format "HH:mm:ss"), `
            "PLATFORM", `
            "PLATFORM", `
            "PLATFORM", `
            $(if ($platformUp) { "UP" } else { "DOWN" })
        Write-Host $statusLine

        Start-Sleep -Seconds $WatchIntervalSeconds
    }
}

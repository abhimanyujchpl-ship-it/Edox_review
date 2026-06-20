param(
    [string]$BindHost = "127.0.0.1",
    [int]$PlatformPort = 8126,
    [int]$GstPort = 0,
    [int]$TrackerPort = 5201,
    [int]$Compliance26AsPort = 3310,
    [int]$StartupTimeoutSeconds = 180,
    [int]$WatchIntervalSeconds = 5,
    [bool]$StopExisting = $true,
    [switch]$ReuseRunningPlatform,
    [bool]$AllowTrackerFailure = $true,
    [bool]$StartCompliance26As = $true,
    [bool]$AutoRestartOnFailure = $true,
    [int]$RestartRetryDelaySeconds = 20,
    [int]$RestartTimeoutSeconds = 90,
    [switch]$Watch,
    [ValidateSet("start", "dev")]
    [string]$GstMode = "start",
    [ValidateSet("start", "dev")]
    [string]$Compliance26AsMode = "start",
    [string]$EnvFile = ""
)

$ErrorActionPreference = "Stop"

$null = $BindHost
$null = $GstPort
$null = $AllowTrackerFailure
$null = $StartCompliance26As
$null = $GstMode
$null = $Compliance26AsMode

function Get-PidsByPort {
    param([int]$Port)
    try {
        $connections = Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction Stop
        return @($connections | Select-Object -ExpandProperty OwningProcess -Unique)
    } catch {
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
        return @($pids | Select-Object -Unique)
    }
}

function Stop-PortProcessIfRunning {
    param(
        [int]$Port,
        [string]$Reason
    )
    foreach ($procId in @(Get-PidsByPort -Port $Port)) {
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
            return
        }
        Start-Sleep -Milliseconds 500
    }

    $tail = ""
    if (Test-Path $ErrorLogPath) {
        $tail = (Get-Content -LiteralPath $ErrorLogPath -Tail 40 -ErrorAction SilentlyContinue) -join "`n"
    }
    throw "$Name did not start on port $Port within $TimeoutSeconds second(s). $tail"
}

function Start-JavaBackend {
    param(
        [string]$RepoRoot,
        [int]$Port,
        [string]$SelectedEnvFile,
        [string]$OutLog,
        [string]$ErrLog
    )

    $script = Join-Path $RepoRoot "platform\java-backend\run_java_backend_8126.ps1"
    if (-not (Test-Path $script)) {
        throw "Java backend launcher missing: $script"
    }
    if (-not (Test-Path $SelectedEnvFile)) {
        throw "Java backend env file missing: $SelectedEnvFile"
    }

    $argumentList = "-NoProfile -ExecutionPolicy Bypass -File `"$script`" -Port $Port -EnvFile `"$SelectedEnvFile`""

    Start-Process `
        -FilePath "powershell" `
        -ArgumentList $argumentList `
        -WorkingDirectory (Join-Path $RepoRoot "platform\java-backend") `
        -WindowStyle Hidden `
        -RedirectStandardOutput $OutLog `
        -RedirectStandardError $ErrLog `
        -PassThru | Out-Null
}

$repoRoot = $PSScriptRoot
$runtimeDir = Join-Path $repoRoot ".runtime"
$logsDir = Join-Path $runtimeDir "logs"
$platformPidFile = Join-Path $runtimeDir "platform_backend.pid"
$trackerPidFile = Join-Path $runtimeDir "tracker_backend.pid"
$compliance26AsPidFile = Join-Path $runtimeDir "compliance_26as_backend.pid"
$platformOutLog = Join-Path $logsDir "java_backend.out.log"
$platformErrLog = Join-Path $logsDir "java_backend.err.log"

if ([string]::IsNullOrWhiteSpace($EnvFile)) {
    $javaEnvFile = Join-Path $repoRoot "platform\java-backend\.env"
    $legacyLocalEnvFile = Join-Path $repoRoot "platform\backend\.env"
    if (Test-Path $javaEnvFile) {
        $EnvFile = $javaEnvFile
    } elseif (Test-Path $legacyLocalEnvFile) {
        $EnvFile = $legacyLocalEnvFile
    } else {
        throw "No Java env file found. Create platform\java-backend\.env or pass -EnvFile."
    }
}

New-Item -ItemType Directory -Path $runtimeDir -Force | Out-Null
New-Item -ItemType Directory -Path $logsDir -Force | Out-Null

if ($StopExisting) {
    Stop-PortProcessIfRunning -Port $TrackerPort -Reason "legacy Tracker sidecar cleanup"
    Remove-Item -LiteralPath $trackerPidFile -Force -ErrorAction SilentlyContinue
    Stop-PortProcessIfRunning -Port $Compliance26AsPort -Reason "legacy 26AS sidecar cleanup"
    Remove-Item -LiteralPath $compliance26AsPidFile -Force -ErrorAction SilentlyContinue
    if (-not $ReuseRunningPlatform) {
        Stop-PortProcessIfRunning -Port $PlatformPort -Reason "Java backend restart"
    }
}

$reuseRunningPlatformNow = $ReuseRunningPlatform -and (@(Get-PidsByPort -Port $PlatformPort).Count -gt 0)
if ($reuseRunningPlatformNow) {
    Write-Host "Reusing running Java backend on port $PlatformPort."
} else {
    Write-Host "Starting Java backend on http://127.0.0.1:$PlatformPort ..."
    Start-JavaBackend -RepoRoot $repoRoot -Port $PlatformPort -SelectedEnvFile $EnvFile -OutLog $platformOutLog -ErrLog $platformErrLog
    Wait-ForPort -Port $PlatformPort -TimeoutSeconds $StartupTimeoutSeconds -Name "Java backend" -ErrorLogPath $platformErrLog
}

(@(Get-PidsByPort -Port $PlatformPort) -join ",") | Set-Content -Path $platformPidFile

Write-Host ""
Write-Host "Backends are running:"
Write-Host "- Java backend:     http://127.0.0.1:$PlatformPort"
Write-Host "- Compliance GST:   served by Java backend"
Write-Host "- Tracker API:      served by Java backend"
Write-Host "- 26AS API:         served by Java backend"
Write-Host ""
Write-Host "PID files:"
Write-Host "- $platformPidFile"
Write-Host ""
Write-Host "Logs:"
Write-Host "- $platformOutLog"
Write-Host "- $platformErrLog"
Write-Host ""
Write-Host "Use .\stop-backends.ps1 to stop the Java backend."
Write-Host "Frontend note: run .\start-all.ps1 or platform\frontend\run_frontend_5513.ps1."

if ($Watch) {
    if ($WatchIntervalSeconds -lt 1) { $WatchIntervalSeconds = 1 }
    if ($RestartRetryDelaySeconds -lt 1) { $RestartRetryDelaySeconds = 1 }
    if ($RestartTimeoutSeconds -lt 1) { $RestartTimeoutSeconds = $StartupTimeoutSeconds }

    Write-Host ""
    Write-Host "Watching Java backend status every $WatchIntervalSeconds second(s). Press Ctrl+C to stop watching."
    while ($true) {
        $platformUp = (@(Get-PidsByPort -Port $PlatformPort).Count -gt 0)
        if (-not $platformUp -and $AutoRestartOnFailure) {
            Write-Warning "Java backend is down. Restarting in $RestartRetryDelaySeconds second(s)..."
            Start-Sleep -Seconds $RestartRetryDelaySeconds
            Start-JavaBackend -RepoRoot $repoRoot -Port $PlatformPort -SelectedEnvFile $EnvFile -OutLog $platformOutLog -ErrLog $platformErrLog
            Wait-ForPort -Port $PlatformPort -TimeoutSeconds $RestartTimeoutSeconds -Name "Java backend" -ErrorLogPath $platformErrLog
            (@(Get-PidsByPort -Port $PlatformPort) -join ",") | Set-Content -Path $platformPidFile
            $platformUp = $true
        }

        $statusLine = "[{0}] Java backend:{1}" -f (Get-Date -Format "HH:mm:ss"), $(if ($platformUp) { "UP" } else { "DOWN" })
        Write-Host $statusLine
        Start-Sleep -Seconds $WatchIntervalSeconds
    }
}

param(
    [string]$BindHost = "127.0.0.1",
    [int]$PlatformPort = 8016,
    [int]$TdsPort = 3001,
    [int]$GstPort = 5002,
    [int]$StartupTimeoutSeconds = 60,
    [bool]$StopExisting = $true,
    [ValidateSet("start", "dev")]
    [string]$TdsMode = "start",
    [ValidateSet("start", "dev")]
    [string]$GstMode = "start"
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
        [string]$Name
    )

    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    while ((Get-Date) -lt $deadline) {
        if (@(Get-PidsByPort -Port $Port).Count -gt 0) {
            Write-Host "$Name is listening on port $Port."
            return
        }
        Start-Sleep -Milliseconds 500
    }

    throw "$Name did not start on port $Port within $TimeoutSeconds seconds."
}

$repoRoot = $PSScriptRoot
$runtimeDir = Join-Path $repoRoot ".runtime"
$logsDir = Join-Path $runtimeDir "logs"
$platformPidFile = Join-Path $runtimeDir "platform_backend.pid"
$tdsPidFile = Join-Path $runtimeDir "tds_backend.pid"
$gstPidFile = Join-Path $runtimeDir "gst_backend.pid"

$platformDir = Join-Path $repoRoot "platform\backend"
$tdsDir = Join-Path $repoRoot "modules\compliance_tds\backend"
$gstDir = Join-Path $repoRoot "modules\compliance_gst\Finance Tool\server"
$platformPython = Join-Path $platformDir ".venv\Scripts\python.exe"
$tdsPackageJson = Join-Path $tdsDir "package.json"

if (-not (Test-Path $platformDir)) {
    throw "Platform backend path missing: $platformDir"
}
$hasGstBackend = Test-Path $gstDir
$hasTdsBackend = (Test-Path $tdsDir) -and (Test-Path $tdsPackageJson)

New-Item -ItemType Directory -Path $runtimeDir -Force | Out-Null
New-Item -ItemType Directory -Path $logsDir -Force | Out-Null

if ($StopExisting) {
    if ($hasTdsBackend) {
        Stop-PortProcessIfRunning -Port $TdsPort -Reason "TDS backend restart"
    }
    if ($hasGstBackend) {
        Stop-PortProcessIfRunning -Port $GstPort -Reason "GST backend restart"
    }
    Stop-PortProcessIfRunning -Port $PlatformPort -Reason "platform backend restart"

    if ($hasTdsBackend) {
        Wait-ForPortFree -Port $TdsPort -TimeoutSeconds 10 -Name "TDS backend"
    }
    if ($hasGstBackend) {
        Wait-ForPortFree -Port $GstPort -TimeoutSeconds 10 -Name "GST backend"
    }
    Wait-ForPortFree -Port $PlatformPort -TimeoutSeconds 10 -Name "Platform backend"
}

if ($hasTdsBackend) {
    Assert-PortFree -Port $TdsPort -Label "TDS backend"
}
if ($hasGstBackend) {
    Assert-PortFree -Port $GstPort -Label "GST backend"
}
Assert-PortFree -Port $PlatformPort -Label "Platform backend"

$tdsOutLog = Join-Path $logsDir "tds_backend.out.log"
$tdsErrLog = Join-Path $logsDir "tds_backend.err.log"
$gstOutLog = Join-Path $logsDir "gst_backend.out.log"
$gstErrLog = Join-Path $logsDir "gst_backend.err.log"
$platformOutLog = Join-Path $logsDir "platform_backend.out.log"
$platformErrLog = Join-Path $logsDir "platform_backend.err.log"

if ($hasTdsBackend) {
    Write-Host "Starting TDS backend from $tdsDir ..."

    if ($TdsMode -eq "start") {
        Write-Host "Building TDS backend (npm run build) ..."
        Push-Location $tdsDir
        try {
            & npm.cmd run build
            if ($LASTEXITCODE -ne 0) {
                throw "TDS build failed with exit code $LASTEXITCODE"
            }
        } finally {
            Pop-Location
        }
    }

    $tdsProc = Start-Process `
        -FilePath $(if ($TdsMode -eq "dev") { "npm.cmd" } else { "node" }) `
        -ArgumentList $(if ($TdsMode -eq "dev") { @("run", "dev") } else { @("dist/src/server.js") }) `
        -WorkingDirectory $tdsDir `
        -WindowStyle Hidden `
        -RedirectStandardOutput $tdsOutLog `
        -RedirectStandardError $tdsErrLog `
        -PassThru

    Wait-ForPort -Port $TdsPort -TimeoutSeconds $StartupTimeoutSeconds -Name "TDS backend"
    (@(Get-PidsByPort -Port $TdsPort) -join ",") | Set-Content -Path $tdsPidFile
} else {
    Write-Warning "No standalone TDS backend package found, skipping TDS startup. TDS routes are served by the platform backend."
}

if ($hasGstBackend) {
    Write-Host "Starting GST backend from $gstDir ..."
    $previousDisableRedis = $env:DISABLE_REDIS
    $previousDisableBullmq = $env:DISABLE_BULLMQ
    $env:DISABLE_REDIS = "1"
    $env:DISABLE_BULLMQ = "1"
    $gstProc = Start-Process `
        -FilePath $(if ($GstMode -eq "dev") { "npm.cmd" } else { "node" }) `
        -ArgumentList $(if ($GstMode -eq "dev") { @("run", "dev") } else { @("index.js") }) `
        -WorkingDirectory $gstDir `
        -WindowStyle Hidden `
        -RedirectStandardOutput $gstOutLog `
        -RedirectStandardError $gstErrLog `
        -PassThru

    Wait-ForPort -Port $GstPort -TimeoutSeconds $StartupTimeoutSeconds -Name "GST backend"
    (@(Get-PidsByPort -Port $GstPort) -join ",") | Set-Content -Path $gstPidFile
    if ($null -eq $previousDisableRedis) {
        Remove-Item Env:DISABLE_REDIS -ErrorAction SilentlyContinue
    } else {
        $env:DISABLE_REDIS = $previousDisableRedis
    }
    if ($null -eq $previousDisableBullmq) {
        Remove-Item Env:DISABLE_BULLMQ -ErrorAction SilentlyContinue
    } else {
        $env:DISABLE_BULLMQ = $previousDisableBullmq
    }
} else {
    Write-Warning "GST backend path not found, skipping GST startup: $gstDir"
}

$pythonCommand = if (Test-Path $platformPython) { $platformPython } else { "python" }

Write-Host "Starting platform backend from $platformDir ..."
$platformProc = Start-Process `
    -FilePath $pythonCommand `
    -ArgumentList @("-m", "uvicorn", "app.main:app", "--host", $BindHost, "--port", "$PlatformPort") `
    -WorkingDirectory $platformDir `
    -WindowStyle Hidden `
    -RedirectStandardOutput $platformOutLog `
    -RedirectStandardError $platformErrLog `
    -PassThru

Wait-ForPort -Port $PlatformPort -TimeoutSeconds $StartupTimeoutSeconds -Name "Platform backend"
(@(Get-PidsByPort -Port $PlatformPort) -join ",") | Set-Content -Path $platformPidFile

Write-Host ""
Write-Host "Backends are running:"
if ($hasTdsBackend) {
    Write-Host "- TDS backend:      http://$BindHost`:$TdsPort"
}
if ($hasGstBackend) {
    Write-Host "- GST backend:      http://$BindHost`:$GstPort"
}
Write-Host "- Platform backend: http://$BindHost`:$PlatformPort"
Write-Host ""
Write-Host "PID files:"
if ($hasTdsBackend) {
    Write-Host "- $tdsPidFile"
}
if ($hasGstBackend) {
    Write-Host "- $gstPidFile"
}
Write-Host "- $platformPidFile"
Write-Host ""
Write-Host "Logs:"
if ($hasTdsBackend) {
    Write-Host "- $tdsOutLog"
    Write-Host "- $tdsErrLog"
}
if ($hasGstBackend) {
    Write-Host "- $gstOutLog"
    Write-Host "- $gstErrLog"
}
Write-Host "- $platformOutLog"
Write-Host "- $platformErrLog"

param(
    [int]$PlatformPort = 8016,
    [int]$TdsPort = 3001,
    [int]$GstPort = 5002,
    [int]$TrackerPort = 5101,
    [int]$BuilderPort = 5201,
    [int]$Compliance26AsPort = 3210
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

function Stop-ByPidFile {
    param(
        [string]$PidFile,
        [string]$Label
    )

    if (-not (Test-Path $PidFile)) { return }

    $raw = (Get-Content -Path $PidFile -ErrorAction SilentlyContinue | Select-Object -First 1)
    $procIds = @()
    foreach ($token in ("$raw" -split ",")) {
        $procId = 0
        if ([int]::TryParse(($token.Trim()), [ref]$procId)) {
            $procIds += $procId
        }
    }

    if ($procIds.Count -eq 0) {
        Remove-Item -LiteralPath $PidFile -Force -ErrorAction SilentlyContinue
        return
    }

    foreach ($procId in $procIds) {
        try {
            $proc = Get-Process -Id $procId -ErrorAction Stop
            Write-Host "Stopping $Label (PID $procId, $($proc.ProcessName)) ..."
            Stop-Process -Id $procId -Force -ErrorAction Stop
        } catch {
            if ($_.Exception.Message -notmatch "Cannot find a process") {
                Write-Warning "Could not stop $Label by PID ${procId}: $($_.Exception.Message)"
            }
        }
    }

    Remove-Item -LiteralPath $PidFile -Force -ErrorAction SilentlyContinue
}

function Stop-ByPort {
    param(
        [int]$Port,
        [string]$Label
    )

    $procIds = @(Get-PidsByPort -Port $Port)
    if ($procIds.Count -eq 0) { return }

    foreach ($procId in $procIds) {
        try {
            $proc = Get-Process -Id $procId -ErrorAction Stop
            Write-Host "Stopping $Label on port $Port (PID $procId, $($proc.ProcessName)) ..."
            Stop-Process -Id $procId -Force -ErrorAction Stop
        } catch {
            if ($_.Exception.Message -notmatch "Cannot find a process") {
                Write-Warning "Could not stop $Label on port ${Port}: $($_.Exception.Message)"
            }
        }
    }
}

function Wait-ForPortFree {
    param(
        [int]$Port,
        [int]$TimeoutSeconds,
        [string]$Label
    )

    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    while ((Get-Date) -lt $deadline) {
        if (@(Get-PidsByPort -Port $Port).Count -eq 0) {
            return
        }
        Start-Sleep -Milliseconds 500
    }

    throw "$Label port $Port is still in use after waiting $TimeoutSeconds seconds."
}

$repoRoot = $PSScriptRoot
$runtimeDir = Join-Path $repoRoot ".runtime"
$platformPidFile = Join-Path $runtimeDir "platform_backend.pid"
$tdsPidFile = Join-Path $runtimeDir "tds_backend.pid"
$trackerPidFile = Join-Path $runtimeDir "tracker_backend.pid"
$gstPidFile = Join-Path $runtimeDir "gst_backend.pid"
$builderPidFile = Join-Path $runtimeDir "builder_backend.pid"
$compliance26AsPidFile = Join-Path $runtimeDir "compliance_26as_backend.pid"

Stop-ByPidFile -PidFile $tdsPidFile -Label "TDS backend"
Stop-ByPidFile -PidFile $trackerPidFile -Label "Tracker backend"
Stop-ByPidFile -PidFile $gstPidFile -Label "GST backend"
Stop-ByPidFile -PidFile $builderPidFile -Label "Builder backend"
Stop-ByPidFile -PidFile $compliance26AsPidFile -Label "26AS backend"
Stop-ByPidFile -PidFile $platformPidFile -Label "Platform backend"

# Safety fallback in case PID files were missing/stale.
Stop-ByPort -Port $TdsPort -Label "TDS backend"
Stop-ByPort -Port $GstPort -Label "GST backend"
Stop-ByPort -Port $TrackerPort -Label "Tracker backend"
Stop-ByPort -Port $BuilderPort -Label "Builder backend"
Stop-ByPort -Port $Compliance26AsPort -Label "26AS backend"
Stop-ByPort -Port $PlatformPort -Label "Platform backend"

Wait-ForPortFree -Port $TdsPort -TimeoutSeconds 10 -Label "TDS backend"
Wait-ForPortFree -Port $GstPort -TimeoutSeconds 10 -Label "GST backend"
Wait-ForPortFree -Port $TrackerPort -TimeoutSeconds 10 -Label "Tracker backend"
Wait-ForPortFree -Port $BuilderPort -TimeoutSeconds 10 -Label "Builder backend"
Wait-ForPortFree -Port $Compliance26AsPort -TimeoutSeconds 10 -Label "26AS backend"
Wait-ForPortFree -Port $PlatformPort -TimeoutSeconds 10 -Label "Platform backend"

Write-Host "Stop complete."

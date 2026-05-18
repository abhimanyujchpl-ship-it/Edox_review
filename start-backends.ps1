param(
    [string]$BindHost = "127.0.0.1",
    [int]$PlatformPort = 8016,
    [int]$TdsPort = 3001,
    [int]$GstPort = 5002,
    [int]$TrackerPort = 5101,
    [int]$StartupTimeoutSeconds = 180,
    [int]$WatchIntervalSeconds = 5,
    [bool]$StopExisting = $true,
    [switch]$Watch,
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
        [string]$Name,
        [System.Diagnostics.Process]$Process = $null,
        [string]$ErrorLogPath = $null
    )

    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    while ((Get-Date) -lt $deadline) {
        if (@(Get-PidsByPort -Port $Port).Count -gt 0) {
            Write-Host "$Name is listening on port $Port."
            return
        }
        if ($null -ne $Process -and $Process.HasExited) {
            $errorDetails = Get-StartupFailureDetails -LogPath $ErrorLogPath
            if ($errorDetails) {
                throw "$Name exited with code $($Process.ExitCode) before binding port $Port.`nRecent stderr:`n$errorDetails"
            }
            throw "$Name exited with code $($Process.ExitCode) before binding port $Port."
        }
        Start-Sleep -Milliseconds 500
    }

    $timedOutDetails = Get-StartupFailureDetails -LogPath $ErrorLogPath
    if ($timedOutDetails) {
        throw "$Name did not start on port $Port within $TimeoutSeconds seconds.`nRecent stderr:`n$timedOutDetails"
    }
    throw "$Name did not start on port $Port within $TimeoutSeconds seconds."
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

function Get-StartupFailureDetails {
    param(
        [string]$LogPath,
        [int]$TailLines = 60
    )

    if ([string]::IsNullOrWhiteSpace($LogPath) -or -not (Test-Path $LogPath)) {
        return $null
    }

    $lines = @(Get-Content -Path $LogPath -Tail $TailLines -ErrorAction SilentlyContinue)
    if ($lines.Count -eq 0) {
        return $null
    }

    return ($lines -join [Environment]::NewLine)
}

function Convert-SupabaseSessionUrlToTransactionUrl {
    param([string]$DatabaseUrl)

    if ([string]::IsNullOrWhiteSpace($DatabaseUrl)) {
        return $DatabaseUrl
    }

    $uri = $null
    if (-not [System.Uri]::TryCreate($DatabaseUrl, [System.UriKind]::Absolute, [ref]$uri)) {
        return $DatabaseUrl
    }

    if ($uri.Host -notlike "*.pooler.supabase.com" -or $uri.Port -ne 5432) {
        return $DatabaseUrl
    }

    if ($uri.Query -match "(^|[?&])options=") {
        return $DatabaseUrl
    }

    $userInfo = $uri.UserInfo
    if ([string]::IsNullOrWhiteSpace($userInfo)) {
        return $DatabaseUrl
    }

    $username = $userInfo.Split(":", 2)[0]
    if ([string]::IsNullOrWhiteSpace($username) -or -not $username.StartsWith("postgres.")) {
        return $DatabaseUrl
    }

    $externalId = $username.Substring("postgres.".Length)
    if ([string]::IsNullOrWhiteSpace($externalId)) {
        return $DatabaseUrl
    }

    $builder = New-Object System.UriBuilder($uri.AbsoluteUri)
    $builder.Port = 6543

    $existingQuery = $builder.Query
    if ($existingQuery.StartsWith("?")) {
        $existingQuery = $existingQuery.Substring(1)
    }

    $builder.Query = ""
    $basePath = $builder.Uri.GetLeftPart([System.UriPartial]::Path)
    $suffix = if ([string]::IsNullOrWhiteSpace($existingQuery)) {
        ""
    } else {
        "$existingQuery&"
    }

    $transactionQuery = "${suffix}options=project%3D$externalId"
    return "$basePath`?$transactionQuery"
}

$repoRoot = $PSScriptRoot
$runtimeDir = Join-Path $repoRoot ".runtime"
$logsDir = Join-Path $runtimeDir "logs"
$platformPidFile = Join-Path $runtimeDir "platform_backend.pid"
$tdsPidFile = Join-Path $runtimeDir "tds_backend.pid"
$gstPidFile = Join-Path $runtimeDir "gst_backend.pid"
$trackerPidFile = Join-Path $runtimeDir "tracker_backend.pid"

$platformDir = Join-Path $repoRoot "platform\backend"
$tdsDir = Join-Path $repoRoot "modules\compliance_tds\backend"
$gstDir = Join-Path $repoRoot "modules\compliance_gst\Finance Tool\server"
$trackerDir = Join-Path $repoRoot "modules\tracker\backend"
$platformEnvFile = Join-Path $platformDir ".env"
$platformPython = Join-Path $platformDir ".venv\Scripts\python.exe"
$tdsPackageJson = Join-Path $tdsDir "package.json"
$platformEnvPath = Join-Path $platformDir ".env"
$platformEnv = Read-DotEnvFile -Path $platformEnvPath
$platformDatabaseUrl = $platformEnv["DATABASE_URL"]
$runtimePlatformDatabaseUrl = Convert-SupabaseSessionUrlToTransactionUrl -DatabaseUrl $platformDatabaseUrl

if (
    -not [string]::IsNullOrWhiteSpace($platformDatabaseUrl) -and
    $runtimePlatformDatabaseUrl -ne $platformDatabaseUrl
) {
    Write-Host "Detected Supabase session pool DATABASE_URL. Using transaction pool URL for tracker/platform startup."
}

if (-not (Test-Path $platformDir)) {
    throw "Platform backend path missing: $platformDir"
}
$hasGstBackend = Test-Path $gstDir
$hasTrackerBackend = Test-Path $trackerDir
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
    if ($hasTrackerBackend) {
        Stop-PortProcessIfRunning -Port $TrackerPort -Reason "Tracker backend restart"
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
if ($hasTrackerBackend) {
    Assert-PortFree -Port $TrackerPort -Label "Tracker backend"
}
Assert-PortFree -Port $PlatformPort -Label "Platform backend"

$tdsOutLog = Join-Path $logsDir "tds_backend.out.log"
$tdsErrLog = Join-Path $logsDir "tds_backend.err.log"
$gstOutLog = Join-Path $logsDir "gst_backend.out.log"
$gstErrLog = Join-Path $logsDir "gst_backend.err.log"
$platformOutLog = Join-Path $logsDir "platform_backend.out.log"
$platformErrLog = Join-Path $logsDir "platform_backend.err.log"
$trackerOutLog = Join-Path $logsDir "tracker_backend.out.log"
$trackerErrLog = Join-Path $logsDir "tracker_backend.err.log"

if ($hasTdsBackend) {
    Write-Host "Starting TDS backend from $tdsDir ..."

    if ($TdsMode -eq "start") {
        Write-Host "Generating Prisma client for TDS backend (npm run prisma:generate) ..."
        Push-Location $tdsDir
        try {
            Invoke-StepWithRetry `
                -StepName "TDS prisma generate" `
                -FailureMessage "TDS prisma generate failed" `
                -Action { & npm.cmd run prisma:generate }
        } finally {
            Pop-Location
        }

        Write-Host "Building TDS backend (npm run build) ..."
        Push-Location $tdsDir
        try {
            Invoke-StepWithRetry `
                -StepName "TDS build" `
                -FailureMessage "TDS build failed" `
                -Action { & npm.cmd run build }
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

    Wait-ForPort -Port $TdsPort -TimeoutSeconds $StartupTimeoutSeconds -Name "TDS backend" -Process $tdsProc -ErrorLogPath $tdsErrLog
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

    Wait-ForPort -Port $GstPort -TimeoutSeconds $StartupTimeoutSeconds -Name "GST backend" -Process $gstProc -ErrorLogPath $gstErrLog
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

if ($hasTrackerBackend) {
    $trackerDbUrl = if ([string]::IsNullOrWhiteSpace($runtimePlatformDatabaseUrl)) {
        Get-EnvValueFromFile -FilePath $platformEnvFile -Key "DATABASE_URL"
    } else {
        $runtimePlatformDatabaseUrl
    }
    if ([string]::IsNullOrWhiteSpace($trackerDbUrl)) {
        throw "DATABASE_URL not found in platform backend env file: $platformEnvFile"
    }
    $trackerGatewayToken = Get-EnvValueFromFile -FilePath (Join-Path $trackerDir ".env") -Key "TRACKER_GATEWAY_TOKEN"
    if ([string]::IsNullOrWhiteSpace($trackerGatewayToken)) {
        $trackerGatewayToken = "change-me-tracker-gateway-token"
    }

    Write-Host "Starting Tracker backend from $trackerDir ..."
    $escapedDb = $trackerDbUrl.Replace("'", "''")
    $escapedToken = $trackerGatewayToken.Replace("'", "''")
    $trackerProc = Start-Process `
        -FilePath "powershell" `
        -ArgumentList @(
            "-NoProfile",
            "-Command",
            "`$env:DATABASE_URL='$escapedDb'; `$env:TRACKER_GATEWAY_TOKEN='$escapedToken'; `$env:PORT='$TrackerPort'; node src/server.js"
        ) `
        -WorkingDirectory $trackerDir `
        -WindowStyle Hidden `
        -RedirectStandardOutput $trackerOutLog `
        -RedirectStandardError $trackerErrLog `
        -PassThru

    Wait-ForPort -Port $TrackerPort -TimeoutSeconds $StartupTimeoutSeconds -Name "Tracker backend" -Process $trackerProc -ErrorLogPath $trackerErrLog
    (@(Get-PidsByPort -Port $TrackerPort) -join ",") | Set-Content -Path $trackerPidFile
} else {
    Write-Warning "Tracker backend path not found, skipping Tracker startup: $trackerDir"
}

$pythonCommand = if (Test-Path $platformPython) { $platformPython } else { "python" }

Write-Host "Starting platform backend from $platformDir ..."
$platformProc = $null
$platformEnvOverrides = @{}
if (-not [string]::IsNullOrWhiteSpace($runtimePlatformDatabaseUrl)) {
    $platformEnvOverrides["DATABASE_URL"] = $runtimePlatformDatabaseUrl
}

if ($platformEnvOverrides.Count -gt 0) {
    Invoke-WithProcessEnv -Variables $platformEnvOverrides -Action {
        $script:platformProc = Start-Process `
            -FilePath $pythonCommand `
            -ArgumentList @("-m", "uvicorn", "app.main:app", "--host", $BindHost, "--port", "$PlatformPort") `
            -WorkingDirectory $platformDir `
            -WindowStyle Hidden `
            -RedirectStandardOutput $platformOutLog `
            -RedirectStandardError $platformErrLog `
            -PassThru
    }
} else {
    $platformProc = Start-Process `
        -FilePath $pythonCommand `
        -ArgumentList @("-m", "uvicorn", "app.main:app", "--host", $BindHost, "--port", "$PlatformPort") `
        -WorkingDirectory $platformDir `
        -WindowStyle Hidden `
        -RedirectStandardOutput $platformOutLog `
        -RedirectStandardError $platformErrLog `
        -PassThru
}

Wait-ForPort -Port $PlatformPort -TimeoutSeconds $StartupTimeoutSeconds -Name "Platform backend" -Process $platformProc -ErrorLogPath $platformErrLog
(@(Get-PidsByPort -Port $PlatformPort) -join ",") | Set-Content -Path $platformPidFile

Write-Host ""
Write-Host "Backends are running:"
if ($hasTdsBackend) {
    Write-Host "- TDS backend:      http://$BindHost`:$TdsPort"
}
if ($hasGstBackend) {
    Write-Host "- GST backend:      http://$BindHost`:$GstPort"
}
if ($hasTrackerBackend) {
    Write-Host "- Tracker backend:  http://$BindHost`:$TrackerPort"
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
if ($hasTrackerBackend) {
    Write-Host "- $trackerPidFile"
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
if ($hasTrackerBackend) {
    Write-Host "- $trackerOutLog"
    Write-Host "- $trackerErrLog"
}
Write-Host "- $platformOutLog"
Write-Host "- $platformErrLog"
Write-Host ""
Write-Host "Note: start-backends.ps1 launches services in background and returns to prompt."
Write-Host "Use .\\stop-backends.ps1 to stop them."

if ($Watch) {
    if ($WatchIntervalSeconds -lt 1) {
        $WatchIntervalSeconds = 1
    }
    Write-Host ""
    Write-Host "Watching backend status every $WatchIntervalSeconds second(s). Press Ctrl+C to stop watching."
    while ($true) {
        $tdsUp = (@(Get-PidsByPort -Port $TdsPort).Count -gt 0)
        $gstUp = $true
        if ($hasGstBackend) {
            $gstUp = (@(Get-PidsByPort -Port $GstPort).Count -gt 0)
        }
        $platformUp = (@(Get-PidsByPort -Port $PlatformPort).Count -gt 0)

        $statusLine = "[{0}] TDS:{1} GST:{2} Platform:{3}" -f `
            (Get-Date -Format "HH:mm:ss"), `
            $(if ($tdsUp) { "UP" } else { "DOWN" }), `
            $(if ($gstUp) { "UP" } else { "DOWN" }), `
            $(if ($platformUp) { "UP" } else { "DOWN" })
        Write-Host $statusLine

        Start-Sleep -Seconds $WatchIntervalSeconds
    }
}

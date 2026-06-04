param(
    [string]$BindHost = "127.0.0.1",
    [int]$PlatformPort = 8016,
    [int]$TdsPort = 3001,
    [int]$GstPort = 5002,
    [int]$TrackerPort = 5101,
    [int]$BuilderPort = 5201,
    [int]$Compliance26AsPort = 3210,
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
    [string]$TdsMode = "start",
    [ValidateSet("start", "dev")]
    [string]$GstMode = "start",
    [ValidateSet("start", "dev")]
    [string]$BuilderMode = "dev",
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
$tdsPidFile = Join-Path $runtimeDir "tds_backend.pid"
$gstPidFile = Join-Path $runtimeDir "gst_backend.pid"
$trackerPidFile = Join-Path $runtimeDir "tracker_backend.pid"
$builderPidFile = Join-Path $runtimeDir "builder_backend.pid"
$compliance26AsPidFile = Join-Path $runtimeDir "compliance_26as_backend.pid"

$platformDir = Join-Path $repoRoot "platform\backend"
$tdsDir = Join-Path $repoRoot "modules\compliance_tds\backend"
$gstDir = Join-Path $repoRoot "modules\compliance_gst\Finance Tool\server"
$trackerDir = Join-Path $repoRoot "modules\tracker\backend"
$builderDir = Join-Path $repoRoot "modules\builder-to-portal\backend"
$compliance26AsDir = Join-Path $repoRoot "module\compliance_26AS\backend"
$platformEnvFile = Join-Path $platformDir ".env"
$platformEnvExampleFile = Join-Path $platformDir ".env.example"
$platformPython = Join-Path $platformDir ".venv\Scripts\python.exe"
$tdsPackageJson = Join-Path $tdsDir "package.json"
$builderPackageJson = Join-Path $builderDir "package.json"
$compliance26AsPackageJson = Join-Path $compliance26AsDir "package.json"
$platformEnvPath = Join-Path $platformDir ".env"
$platformEnv = Read-DotEnvFile -Path $platformEnvPath

if (-not (Test-Path $platformDir)) {
    throw "Platform backend path missing: $platformDir"
}
if (-not (Test-Path $platformEnvFile) -and (Test-Path $platformEnvExampleFile)) {
    Write-Warning "Platform backend .env not found. Creating it from .env.example. Review DATABASE_URL and secrets before production use."
    Copy-Item -LiteralPath $platformEnvExampleFile -Destination $platformEnvFile
}
$hasGstBackend = Test-Path $gstDir
$hasTrackerBackend = Test-Path $trackerDir
$hasTdsBackend = (Test-Path $tdsDir) -and (Test-Path $tdsPackageJson)
$hasBuilderBackend = (Test-Path $builderDir) -and (Test-Path $builderPackageJson)
$hasCompliance26AsBackend = (Test-Path $compliance26AsDir) -and (Test-Path $compliance26AsPackageJson)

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
    if ($hasBuilderBackend) {
        Stop-PortProcessIfRunning -Port $BuilderPort -Reason "Builder backend restart"
    }
    if ($StartCompliance26As -and $hasCompliance26AsBackend) {
        Stop-PortProcessIfRunning -Port $Compliance26AsPort -Reason "26AS backend restart"
    }
    if ($ReuseRunningPlatform) {
        Write-Host "ReuseRunningPlatform is enabled; existing platform backend will not be stopped."
    } else {
        Stop-PortProcessIfRunning -Port $PlatformPort -Reason "platform backend restart"
    }

    if ($hasTdsBackend) {
        Wait-ForPortFree -Port $TdsPort -TimeoutSeconds 10 -Name "TDS backend"
    }
    if ($hasGstBackend) {
        Wait-ForPortFree -Port $GstPort -TimeoutSeconds 10 -Name "GST backend"
    }
    if ($hasBuilderBackend) {
        Wait-ForPortFree -Port $BuilderPort -TimeoutSeconds 10 -Name "Builder backend"
    }
    if ($StartCompliance26As -and $hasCompliance26AsBackend) {
        Wait-ForPortFree -Port $Compliance26AsPort -TimeoutSeconds 10 -Name "26AS backend"
    }
    if (-not $ReuseRunningPlatform) {
        Wait-ForPortFree -Port $PlatformPort -TimeoutSeconds 10 -Name "Platform backend"
    }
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
if ($hasBuilderBackend) {
    Assert-PortFree -Port $BuilderPort -Label "Builder backend"
}
if ($StartCompliance26As -and $hasCompliance26AsBackend) {
    Assert-PortFree -Port $Compliance26AsPort -Label "26AS backend"
}
if ($ReuseRunningPlatform) {
    if (@(Get-PidsByPort -Port $PlatformPort).Count -gt 0) {
        Write-Host "Reusing existing platform backend on port $PlatformPort."
    }
} else {
    Assert-PortFree -Port $PlatformPort -Label "Platform backend"
}

$tdsOutLog = Join-Path $logsDir "tds_backend.out.log"
$tdsErrLog = Join-Path $logsDir "tds_backend.err.log"
$gstOutLog = Join-Path $logsDir "gst_backend.out.log"
$gstErrLog = Join-Path $logsDir "gst_backend.err.log"
$platformOutLog = Join-Path $logsDir "platform_backend.out.log"
$platformErrLog = Join-Path $logsDir "platform_backend.err.log"
$trackerOutLog = Join-Path $logsDir "tracker_backend.out.log"
$trackerErrLog = Join-Path $logsDir "tracker_backend.err.log"
$builderOutLog = Join-Path $logsDir "builder_backend.out.log"
$builderErrLog = Join-Path $logsDir "builder_backend.err.log"
$compliance26AsOutLog = Join-Path $logsDir "compliance_26as_backend.out.log"
$compliance26AsErrLog = Join-Path $logsDir "compliance_26as_backend.err.log"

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

    Wait-ForPort -Port $TdsPort -TimeoutSeconds $StartupTimeoutSeconds -Name "TDS backend" -ErrorLogPath $tdsErrLog
    (@(Get-PidsByPort -Port $TdsPort) -join ",") | Set-Content -Path $tdsPidFile
} else {
    Write-Warning "No standalone TDS backend package found, skipping TDS startup. TDS routes are served by the platform backend."
}

if ($hasGstBackend) {
    $gstNodeModulesPath = Join-Path $gstDir "node_modules"
    if (-not (Test-Path $gstNodeModulesPath)) {
        Write-Host "Installing GST backend dependencies (npm install) ..."
        Push-Location $gstDir
        try {
            Invoke-StepWithRetry `
                -StepName "GST dependency install" `
                -FailureMessage "GST npm install failed" `
                -Action { & npm.cmd install }
        } finally {
            Pop-Location
        }
    }

    $gstDbUrl = Get-EnvValueFromFile -FilePath $platformEnvFile -Key "DATABASE_URL"
    if ([string]::IsNullOrWhiteSpace($gstDbUrl)) {
        $gstDbUrl = $env:DATABASE_URL
    }
    if ([string]::IsNullOrWhiteSpace($gstDbUrl)) {
        throw "DATABASE_URL not found in platform backend env file: $platformEnvFile or current process environment. GST backend requires DB connectivity."
    }

    $gstGatewayToken = Get-EnvValueFromFile -FilePath $platformEnvFile -Key "COMPLIANCE_GST_GATEWAY_TOKEN"
    if ([string]::IsNullOrWhiteSpace($gstGatewayToken)) {
        $gstGatewayToken = $env:COMPLIANCE_GST_GATEWAY_TOKEN
    }
    if ([string]::IsNullOrWhiteSpace($gstGatewayToken)) {
        $gstGatewayToken = "change-me-gst-gateway-token"
    }

    Write-Host "Starting GST backend from $gstDir ..."
    $escapedGstDb = $gstDbUrl.Replace("'", "''")
    $escapedGstToken = $gstGatewayToken.Replace("'", "''")
    $gstStartCommand = if ($GstMode -eq "dev") {
        "`$env:DATABASE_URL='$escapedGstDb'; `$env:TRUSTED_GATEWAY_TOKEN='$escapedGstToken'; `$env:COMPLIANCE_GST_GATEWAY_TOKEN='$escapedGstToken'; `$env:DISABLE_REDIS='1'; `$env:DISABLE_BULLMQ='1'; `$env:PORT='$GstPort'; npm.cmd run dev"
    } else {
        "`$env:DATABASE_URL='$escapedGstDb'; `$env:TRUSTED_GATEWAY_TOKEN='$escapedGstToken'; `$env:COMPLIANCE_GST_GATEWAY_TOKEN='$escapedGstToken'; `$env:DISABLE_REDIS='1'; `$env:DISABLE_BULLMQ='1'; `$env:PORT='$GstPort'; node index.js"
    }
    $gstProc = Start-Process `
        -FilePath "powershell" `
        -ArgumentList @(
            "-NoProfile",
            "-Command",
            $gstStartCommand
        ) `
        -WorkingDirectory $gstDir `
        -WindowStyle Hidden `
        -RedirectStandardOutput $gstOutLog `
        -RedirectStandardError $gstErrLog `
        -PassThru

    Wait-ForPort -Port $GstPort -TimeoutSeconds $StartupTimeoutSeconds -Name "GST backend" -ErrorLogPath $gstErrLog
    (@(Get-PidsByPort -Port $GstPort) -join ",") | Set-Content -Path $gstPidFile
} else {
    Write-Warning "GST backend path not found, skipping GST startup: $gstDir"
}

if ($hasTrackerBackend) {
    $trackerNodeModulesPath = Join-Path $trackerDir "node_modules"
    if (-not (Test-Path $trackerNodeModulesPath)) {
        Write-Host "Installing Tracker backend dependencies (npm install) ..."
        Push-Location $trackerDir
        try {
            Invoke-StepWithRetry `
                -StepName "Tracker dependency install" `
                -FailureMessage "Tracker npm install failed" `
                -Action { & npm.cmd install }
        } finally {
            Pop-Location
        }
    }

    $trackerDbUrl = Get-EnvValueFromFile -FilePath $platformEnvFile -Key "DATABASE_URL"
    if ([string]::IsNullOrWhiteSpace($trackerDbUrl)) {
        $trackerDbUrl = $env:DATABASE_URL
    }

    if ([string]::IsNullOrWhiteSpace($trackerDbUrl)) {
        $missingTrackerDbMessage = "DATABASE_URL not found in platform backend env file: $platformEnvFile or current process environment."
        if ($AllowTrackerFailure) {
            Write-Warning "$missingTrackerDbMessage Skipping Tracker startup."
        } else {
            throw $missingTrackerDbMessage
        }
    } else {
        $trackerGatewayToken = Get-EnvValueFromFile -FilePath (Join-Path $trackerDir ".env") -Key "TRACKER_GATEWAY_TOKEN"
        if ([string]::IsNullOrWhiteSpace($trackerGatewayToken)) {
            $trackerGatewayToken = "change-me-tracker-gateway-token"
        }

        $trackerNodeModules = Join-Path $trackerDir "node_modules"
        if (-not (Test-Path $trackerNodeModules)) {
            Write-Warning "Tracker backend node_modules missing in $trackerDir. Running npm install..."
            Push-Location $trackerDir
            try {
                & npm.cmd install
            } finally {
                Pop-Location
            }
        }

        try {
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

            Wait-ForPort -Port $TrackerPort -TimeoutSeconds $StartupTimeoutSeconds -Name "Tracker backend" -ErrorLogPath $trackerErrLog
            (@(Get-PidsByPort -Port $TrackerPort) -join ",") | Set-Content -Path $trackerPidFile
        } catch {
            if ($AllowTrackerFailure) {
                Write-Warning "Tracker backend failed to start, continuing without tracker. Details: $($_.Exception.Message)"
            } else {
                throw
            }
        }
    }
} else {
    Write-Warning "Tracker backend path not found, skipping Tracker startup: $trackerDir"
}

if ($hasBuilderBackend) {
    $builderDbUrl = Get-EnvValueFromFile -FilePath $platformEnvFile -Key "DATABASE_URL"
    if ([string]::IsNullOrWhiteSpace($builderDbUrl)) {
        $builderDbUrl = $env:DATABASE_URL
    }
    if ([string]::IsNullOrWhiteSpace($builderDbUrl)) {
        throw "DATABASE_URL not found in platform backend env file: $platformEnvFile or current process environment."
    }

    $builderNodeModules = Join-Path $builderDir "node_modules"
    if (-not (Test-Path $builderNodeModules)) {
        Write-Warning "Builder backend node_modules missing in $builderDir. Running npm install..."
        Push-Location $builderDir
        try {
            & npm.cmd install
        } finally {
            Pop-Location
        }
    }

    if ($BuilderMode -eq "start") {
        Write-Host "Building Builder backend (npm run build) ..."
        Push-Location $builderDir
        try {
            Invoke-StepWithRetry `
                -StepName "Builder build" `
                -FailureMessage "Builder build failed" `
                -Action { & npm.cmd run build }
        } finally {
            Pop-Location
        }
    }

    Write-Host "Starting Builder backend from $builderDir ..."
    $escapedBuilderDb = $builderDbUrl.Replace("'", "''")
    $builderStartCommand = if ($BuilderMode -eq "dev") {
        "`$env:DATABASE_URL='$escapedBuilderDb'; `$env:PORT='$BuilderPort'; npm.cmd run dev"
    } else {
        "`$env:DATABASE_URL='$escapedBuilderDb'; `$env:PORT='$BuilderPort'; node dist/server.js"
    }

    $builderProc = Start-Process `
        -FilePath "powershell" `
        -ArgumentList @(
            "-NoProfile",
            "-Command",
            $builderStartCommand
        ) `
        -WorkingDirectory $builderDir `
        -WindowStyle Hidden `
        -RedirectStandardOutput $builderOutLog `
        -RedirectStandardError $builderErrLog `
        -PassThru

    Wait-ForPort -Port $BuilderPort -TimeoutSeconds $StartupTimeoutSeconds -Name "Builder backend" -ErrorLogPath $builderErrLog
    (@(Get-PidsByPort -Port $BuilderPort) -join ",") | Set-Content -Path $builderPidFile
} else {
    Write-Warning "Builder backend path not found, skipping Builder startup: $builderDir"
}

if ($StartCompliance26As) {
    if ($hasCompliance26AsBackend) {
        $complianceNodeModules = Join-Path $compliance26AsDir "node_modules"
        if (-not (Test-Path $complianceNodeModules)) {
            Write-Warning "26AS backend node_modules missing in $compliance26AsDir. Running npm install..."
            Push-Location $compliance26AsDir
            try {
                & npm.cmd install
                if ($LASTEXITCODE -ne 0) {
                    throw "26AS backend dependency installation failed with exit code $LASTEXITCODE."
                }
            } finally {
                Pop-Location
            }
        }

        Write-Host "Starting 26AS backend from $compliance26AsDir ..."
        $compliance26AsProc = Start-Process `
            -FilePath "npm.cmd" `
            -ArgumentList $(if ($Compliance26AsMode -eq "dev") { @("run", "dev") } else { @("run", "start") }) `
            -WorkingDirectory $compliance26AsDir `
            -WindowStyle Hidden `
            -RedirectStandardOutput $compliance26AsOutLog `
            -RedirectStandardError $compliance26AsErrLog `
            -PassThru

        Wait-ForPort -Port $Compliance26AsPort -TimeoutSeconds $StartupTimeoutSeconds -Name "26AS backend" -ErrorLogPath $compliance26AsErrLog
        (@(Get-PidsByPort -Port $Compliance26AsPort) -join ",") | Set-Content -Path $compliance26AsPidFile
    } else {
        Write-Warning "26AS backend path not found, skipping 26AS startup: $compliance26AsDir"
    }
}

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
if ($hasTdsBackend) {
    Write-Host "- TDS backend:      http://$BindHost`:$TdsPort"
}
if ($hasGstBackend) {
    Write-Host "- GST backend:      http://$BindHost`:$GstPort"
}
if ($hasTrackerBackend -and @(Get-PidsByPort -Port $TrackerPort).Count -gt 0) {
    Write-Host "- Tracker backend:  http://$BindHost`:$TrackerPort"
}
if ($hasBuilderBackend -and @(Get-PidsByPort -Port $BuilderPort).Count -gt 0) {
    Write-Host "- Builder backend:  http://$BindHost`:$BuilderPort"
}
if ($StartCompliance26As -and $hasCompliance26AsBackend -and @(Get-PidsByPort -Port $Compliance26AsPort).Count -gt 0) {
    Write-Host "- 26AS backend:     http://$BindHost`:$Compliance26AsPort"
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
if ($hasTrackerBackend -and (Test-Path $trackerPidFile)) {
    Write-Host "- $trackerPidFile"
}
if ($hasBuilderBackend -and (Test-Path $builderPidFile)) {
    Write-Host "- $builderPidFile"
}
if ($StartCompliance26As -and $hasCompliance26AsBackend -and (Test-Path $compliance26AsPidFile)) {
    Write-Host "- $compliance26AsPidFile"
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
if ($hasBuilderBackend) {
    Write-Host "- $builderOutLog"
    Write-Host "- $builderErrLog"
}
if ($StartCompliance26As -and $hasCompliance26AsBackend) {
    Write-Host "- $compliance26AsOutLog"
    Write-Host "- $compliance26AsErrLog"
}
Write-Host "- $platformOutLog"
Write-Host "- $platformErrLog"
Write-Host ""
Write-Host "Note: start-backends.ps1 launches services in background and returns to prompt."
Write-Host "Use .\\stop-backends.ps1 to stop them."
Write-Host "Frontend note: this script does not start the React UI."
Write-Host "Run .\\start-all.ps1 (or: cd platform\\frontend; npm run dev:vite) for http://127.0.0.1:5013."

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

    $restartTdsAction = {
        Start-Process `
            -FilePath $(if ($TdsMode -eq "dev") { "npm.cmd" } else { "node" }) `
            -ArgumentList $(if ($TdsMode -eq "dev") { @("run", "dev") } else { @("dist/src/server.js") }) `
            -WorkingDirectory $tdsDir `
            -WindowStyle Hidden `
            -RedirectStandardOutput $tdsOutLog `
            -RedirectStandardError $tdsErrLog `
            -PassThru | Out-Null
    }
    $restartGstAction = {
        $escapedGstDb = $gstDbUrl.Replace("'", "''")
        $escapedGstToken = $gstGatewayToken.Replace("'", "''")
        $restartGstCommand = if ($GstMode -eq "dev") {
            "`$env:DATABASE_URL='$escapedGstDb'; `$env:TRUSTED_GATEWAY_TOKEN='$escapedGstToken'; `$env:COMPLIANCE_GST_GATEWAY_TOKEN='$escapedGstToken'; `$env:DISABLE_REDIS='1'; `$env:DISABLE_BULLMQ='1'; `$env:PORT='$GstPort'; npm.cmd run dev"
        } else {
            "`$env:DATABASE_URL='$escapedGstDb'; `$env:TRUSTED_GATEWAY_TOKEN='$escapedGstToken'; `$env:COMPLIANCE_GST_GATEWAY_TOKEN='$escapedGstToken'; `$env:DISABLE_REDIS='1'; `$env:DISABLE_BULLMQ='1'; `$env:PORT='$GstPort'; node index.js"
        }
        Start-Process `
            -FilePath "powershell" `
            -ArgumentList @(
                "-NoProfile",
                "-Command",
                $restartGstCommand
            ) `
            -WorkingDirectory $gstDir `
            -WindowStyle Hidden `
            -RedirectStandardOutput $gstOutLog `
            -RedirectStandardError $gstErrLog `
            -PassThru | Out-Null
    }
    $restartTrackerAction = {
        if ([string]::IsNullOrWhiteSpace($trackerDbUrl)) {
            $trackerDbUrl = Get-EnvValueFromFile -FilePath $platformEnvFile -Key "DATABASE_URL"
            if ([string]::IsNullOrWhiteSpace($trackerDbUrl)) {
                $trackerDbUrl = $env:DATABASE_URL
            }
        }
        if ([string]::IsNullOrWhiteSpace($trackerDbUrl)) {
            throw "DATABASE_URL not available for Tracker restart."
        }

        if ([string]::IsNullOrWhiteSpace($trackerGatewayToken)) {
            $trackerGatewayToken = Get-EnvValueFromFile -FilePath (Join-Path $trackerDir ".env") -Key "TRACKER_GATEWAY_TOKEN"
            if ([string]::IsNullOrWhiteSpace($trackerGatewayToken)) {
                $trackerGatewayToken = "change-me-tracker-gateway-token"
            }
        }

        $escapedDb = $trackerDbUrl.Replace("'", "''")
        $escapedToken = $trackerGatewayToken.Replace("'", "''")
        Start-Process `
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
            -PassThru | Out-Null
    }
    $restartBuilderAction = {
        if ([string]::IsNullOrWhiteSpace($builderDbUrl)) {
            $builderDbUrl = Get-EnvValueFromFile -FilePath $platformEnvFile -Key "DATABASE_URL"
            if ([string]::IsNullOrWhiteSpace($builderDbUrl)) {
                $builderDbUrl = $env:DATABASE_URL
            }
        }
        if ([string]::IsNullOrWhiteSpace($builderDbUrl)) {
            throw "DATABASE_URL not available for Builder restart."
        }

        $escapedBuilderDb = $builderDbUrl.Replace("'", "''")
        $builderRestartCommand = if ($BuilderMode -eq "dev") {
            "`$env:DATABASE_URL='$escapedBuilderDb'; `$env:PORT='$BuilderPort'; npm.cmd run dev"
        } else {
            "`$env:DATABASE_URL='$escapedBuilderDb'; `$env:PORT='$BuilderPort'; node dist/server.js"
        }
        Start-Process `
            -FilePath "powershell" `
            -ArgumentList @(
                "-NoProfile",
                "-Command",
                $builderRestartCommand
            ) `
            -WorkingDirectory $builderDir `
            -WindowStyle Hidden `
            -RedirectStandardOutput $builderOutLog `
            -RedirectStandardError $builderErrLog `
            -PassThru | Out-Null
    }
    $restartCompliance26AsAction = {
        Start-Process `
            -FilePath "npm.cmd" `
            -ArgumentList $(if ($Compliance26AsMode -eq "dev") { @("run", "dev") } else { @("run", "start") }) `
            -WorkingDirectory $compliance26AsDir `
            -WindowStyle Hidden `
            -RedirectStandardOutput $compliance26AsOutLog `
            -RedirectStandardError $compliance26AsErrLog `
            -PassThru | Out-Null
    }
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
        $tdsUp = $true
        if ($hasTdsBackend) {
            $tdsUp = (@(Get-PidsByPort -Port $TdsPort).Count -gt 0)
        }
        $gstUp = $true
        if ($hasGstBackend) {
            $gstUp = (@(Get-PidsByPort -Port $GstPort).Count -gt 0)
        }
        $trackerUp = $true
        if ($hasTrackerBackend) {
            $trackerUp = (@(Get-PidsByPort -Port $TrackerPort).Count -gt 0)
        }
        $builderUp = $true
        if ($hasBuilderBackend) {
            $builderUp = (@(Get-PidsByPort -Port $BuilderPort).Count -gt 0)
        }
        $compliance26AsUp = $true
        if ($StartCompliance26As -and $hasCompliance26AsBackend) {
            $compliance26AsUp = (@(Get-PidsByPort -Port $Compliance26AsPort).Count -gt 0)
        }
        $platformUp = (@(Get-PidsByPort -Port $PlatformPort).Count -gt 0)

        if ($AutoRestartOnFailure) {
            if ($hasTdsBackend -and -not $tdsUp) {
                Restart-BackendIfDown `
                    -Name "TDS backend" `
                    -Port $TdsPort `
                    -ErrorLogPath $tdsErrLog `
                    -PidFilePath $tdsPidFile `
                    -RetryAfterByBackend $retryAfterByBackend `
                    -RetryDelaySeconds $RestartRetryDelaySeconds `
                    -TimeoutSeconds $RestartTimeoutSeconds `
                    -StartAction $restartTdsAction | Out-Null
            }
            if ($hasGstBackend -and -not $gstUp) {
                Restart-BackendIfDown `
                    -Name "GST backend" `
                    -Port $GstPort `
                    -ErrorLogPath $gstErrLog `
                    -PidFilePath $gstPidFile `
                    -RetryAfterByBackend $retryAfterByBackend `
                    -RetryDelaySeconds $RestartRetryDelaySeconds `
                    -TimeoutSeconds $RestartTimeoutSeconds `
                    -StartAction $restartGstAction | Out-Null
            }
            if ($hasTrackerBackend -and -not $trackerUp) {
                Restart-BackendIfDown `
                    -Name "Tracker backend" `
                    -Port $TrackerPort `
                    -ErrorLogPath $trackerErrLog `
                    -PidFilePath $trackerPidFile `
                    -RetryAfterByBackend $retryAfterByBackend `
                    -RetryDelaySeconds $RestartRetryDelaySeconds `
                    -TimeoutSeconds $RestartTimeoutSeconds `
                    -StartAction $restartTrackerAction | Out-Null
            }
            if ($hasBuilderBackend -and -not $builderUp) {
                Restart-BackendIfDown `
                    -Name "Builder backend" `
                    -Port $BuilderPort `
                    -ErrorLogPath $builderErrLog `
                    -PidFilePath $builderPidFile `
                    -RetryAfterByBackend $retryAfterByBackend `
                    -RetryDelaySeconds $RestartRetryDelaySeconds `
                    -TimeoutSeconds $RestartTimeoutSeconds `
                    -StartAction $restartBuilderAction | Out-Null
            }
            if ($StartCompliance26As -and $hasCompliance26AsBackend -and -not $compliance26AsUp) {
                Restart-BackendIfDown `
                    -Name "26AS backend" `
                    -Port $Compliance26AsPort `
                    -ErrorLogPath $compliance26AsErrLog `
                    -PidFilePath $compliance26AsPidFile `
                    -RetryAfterByBackend $retryAfterByBackend `
                    -RetryDelaySeconds $RestartRetryDelaySeconds `
                    -TimeoutSeconds $RestartTimeoutSeconds `
                    -StartAction $restartCompliance26AsAction | Out-Null
            }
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

            if ($hasTdsBackend) {
                $tdsUp = (@(Get-PidsByPort -Port $TdsPort).Count -gt 0)
            }
            if ($hasGstBackend) {
                $gstUp = (@(Get-PidsByPort -Port $GstPort).Count -gt 0)
            }
            if ($hasTrackerBackend) {
                $trackerUp = (@(Get-PidsByPort -Port $TrackerPort).Count -gt 0)
            }
            if ($hasBuilderBackend) {
                $builderUp = (@(Get-PidsByPort -Port $BuilderPort).Count -gt 0)
            }
            if ($StartCompliance26As -and $hasCompliance26AsBackend) {
                $compliance26AsUp = (@(Get-PidsByPort -Port $Compliance26AsPort).Count -gt 0)
            }
            $platformUp = (@(Get-PidsByPort -Port $PlatformPort).Count -gt 0)
        }

        $statusLine = "[{0}] TDS:{1} GST:{2} Tracker:{3} Builder:{4} 26AS:{5} Platform:{6}" -f `
            (Get-Date -Format "HH:mm:ss"), `
            $(if ($hasTdsBackend) { if ($tdsUp) { "UP" } else { "DOWN" } } else { "N/A" }), `
            $(if ($hasGstBackend) { if ($gstUp) { "UP" } else { "DOWN" } } else { "N/A" }), `
            $(if ($hasTrackerBackend) { if ($trackerUp) { "UP" } else { "DOWN" } } else { "N/A" }), `
            $(if ($hasBuilderBackend) { if ($builderUp) { "UP" } else { "DOWN" } } else { "N/A" }), `
            $(if ($StartCompliance26As -and $hasCompliance26AsBackend) { if ($compliance26AsUp) { "UP" } else { "DOWN" } } else { "N/A" }), `
            $(if ($platformUp) { "UP" } else { "DOWN" })
        Write-Host $statusLine

        Start-Sleep -Seconds $WatchIntervalSeconds
    }
}

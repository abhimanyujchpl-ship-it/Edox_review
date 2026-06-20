param(
    [string]$JavaBaseUrl = "http://127.0.0.1:8126",
    [string]$PythonBaseUrl = "http://127.0.0.1:8116",
    [string]$FrontendBaseUrl = "http://127.0.0.1:5513",
    [string]$Username = "",
    [string]$Password = "",
    [switch]$StartJava,
    [switch]$SkipBrowser,
    [switch]$LeaveFrontendOnPython
)

$ErrorActionPreference = "Stop"

$scriptDir = $PSScriptRoot
$javaBackendRoot = Split-Path -Parent $scriptDir
$repoRoot = Split-Path -Parent (Split-Path -Parent $javaBackendRoot)
$frontendRoot = Join-Path $repoRoot "platform\frontend"
$javaFrontendScript = Join-Path $frontendRoot "run_frontend_5513_java.ps1"
$pythonFrontendScript = Join-Path $frontendRoot "run_frontend_5513_python.ps1"
$packagedJavaScript = Join-Path $scriptDir "run_packaged_java_backend.ps1"

function Invoke-RehearsalRequest([string]$Method, [string]$Url, $Body = $null, [hashtable]$Headers = @{}) {
    try {
        $parameters = @{
            Uri         = $Url
            Method      = $Method
            Headers     = $Headers
            TimeoutSec  = 30
            ErrorAction = "Stop"
        }
        if ($null -ne $Body) {
            $parameters["ContentType"] = "application/json"
            $parameters["Body"] = ($Body | ConvertTo-Json -Depth 20)
        }
        $response = Invoke-WebRequest @parameters -UseBasicParsing
        return [pscustomobject]@{
            ok     = $true
            status = [int]$response.StatusCode
            body   = $response.Content
            error  = $null
        }
    } catch {
        $status = 0
        if ($_.Exception.Response -and $_.Exception.Response.StatusCode) {
            $status = [int]$_.Exception.Response.StatusCode
        }
        return [pscustomobject]@{
            ok     = $false
            status = $status
            body   = $null
            error  = $_.Exception.Message
        }
    }
}

function Assert-Status($Result, [int[]]$AllowedStatuses, [string]$Message) {
    if ($AllowedStatuses -notcontains $Result.status) {
        throw "$Message Status=$($Result.status) Error=$($Result.error)"
    }
}

function Wait-HttpStatus([string]$Url, [int[]]$AllowedStatuses, [int]$TimeoutSeconds, [string]$Label) {
    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    do {
        $result = Invoke-RehearsalRequest "GET" $Url
        if ($AllowedStatuses -contains $result.status) {
            return $result
        }
        Start-Sleep -Milliseconds 1000
    } while ((Get-Date) -lt $deadline)
    throw "$Label did not become ready at $Url within $TimeoutSeconds seconds."
}

function Start-HiddenPowerShell([string]$ScriptPath, [string]$Arguments) {
    if (-not (Test-Path $ScriptPath)) {
        throw "Script not found: $ScriptPath"
    }
    $powershell = (Get-Command powershell -ErrorAction Stop).Source
    $argumentList = "-NoProfile -ExecutionPolicy Bypass -File `"$ScriptPath`" $Arguments"
    return Start-Process -FilePath $powershell -ArgumentList $argumentList -WindowStyle Hidden -PassThru
}

function Start-FrontendMode([ValidateSet("java", "python")] [string]$Mode) {
    $script = if ($Mode -eq "java") { $javaFrontendScript } else { $pythonFrontendScript }
    $process = Start-HiddenPowerShell $script ""
    Wait-HttpStatus "$FrontendBaseUrl/" @(200) 90 "Frontend $Mode mode"
    return $process
}

function Invoke-PlaywrightLoginSmoke([string]$Label) {
    if ($SkipBrowser) {
        return [pscustomobject]@{ label = $Label; skipped = $true; exit_code = 0 }
    }
    if ([string]::IsNullOrWhiteSpace($Username) -or [string]::IsNullOrWhiteSpace($Password)) {
        throw "Username and Password are required for browser smoke unless -SkipBrowser is used."
    }

    Push-Location $frontendRoot
    try {
        $env:PLAYWRIGHT_BASE_URL = $FrontendBaseUrl
        $env:PLAYWRIGHT_USERNAME = $Username
        $env:PLAYWRIGHT_PASSWORD = $Password
        & npx.cmd playwright test tests/edox-jw-login.smoke.spec.ts --project=chromium
        if ($LASTEXITCODE -ne 0) {
            throw "$Label Playwright login smoke failed with exit code $LASTEXITCODE."
        }
        return [pscustomobject]@{ label = $Label; skipped = $false; exit_code = 0 }
    } finally {
        Pop-Location
    }
}

function Invoke-ApiLoginSmoke([string]$BaseUrl, [string]$Label) {
    if ([string]::IsNullOrWhiteSpace($Username) -or [string]::IsNullOrWhiteSpace($Password)) {
        return [pscustomobject]@{ label = $Label; skipped = $true }
    }
    $login = Invoke-RehearsalRequest "POST" "$BaseUrl/api/auth/login" @{
        username = $Username
        password = $Password
    }
    Assert-Status $login @(200) "$Label login failed."
    $payload = $login.body | ConvertFrom-Json
    if ([string]::IsNullOrWhiteSpace([string]$payload.access_token)) {
        throw "$Label login did not return access_token."
    }
    return [pscustomobject]@{ label = $Label; skipped = $false; status = $login.status }
}

$checks = New-Object System.Collections.Generic.List[object]

if ($StartJava) {
    Start-HiddenPowerShell $packagedJavaScript "-Port 8126 -StopExisting" | Out-Null
}

Wait-HttpStatus "$JavaBaseUrl/actuator/health" @(200) 120 "Java backend health" | Out-Null
$checks.Add([pscustomobject]@{ step = "java-health"; status = "passed" })

$javaReadiness = Invoke-RehearsalRequest "GET" "$JavaBaseUrl/api/java-backend/db-readiness"
Assert-Status $javaReadiness @(200) "Java DB readiness failed."
$checks.Add([pscustomobject]@{ step = "java-db-readiness"; status = "passed" })

$javaLogin = Invoke-ApiLoginSmoke $JavaBaseUrl "Java API"
$checks.Add([pscustomobject]@{ step = "java-api-login"; status = if ($javaLogin.skipped) { "skipped" } else { "passed" } })

$pythonHealth = Invoke-RehearsalRequest "GET" "$PythonBaseUrl/api/health"
Assert-Status $pythonHealth @(200, 404) "Python rollback backend is not reachable."
$checks.Add([pscustomobject]@{ step = "python-reachability"; status = "passed"; http_status = $pythonHealth.status })

$pythonLogin = Invoke-ApiLoginSmoke $PythonBaseUrl "Python rollback API"
$checks.Add([pscustomobject]@{ step = "python-api-login"; status = if ($pythonLogin.skipped) { "skipped" } else { "passed" } })

Start-FrontendMode "java" | Out-Null
$checks.Add([pscustomobject]@{ step = "frontend-cutover-to-java"; status = "passed" })

$javaBrowser = Invoke-PlaywrightLoginSmoke "Frontend Java cutover"
$checks.Add([pscustomobject]@{ step = "frontend-java-login-smoke"; status = if ($javaBrowser.skipped) { "skipped" } else { "passed" } })

Start-FrontendMode "python" | Out-Null
$checks.Add([pscustomobject]@{ step = "frontend-rollback-to-python"; status = "passed" })

$pythonBrowser = Invoke-PlaywrightLoginSmoke "Frontend Python rollback"
$checks.Add([pscustomobject]@{ step = "frontend-python-login-smoke"; status = if ($pythonBrowser.skipped) { "skipped" } else { "passed" } })

if (-not $LeaveFrontendOnPython) {
    Start-FrontendMode "java" | Out-Null
    $checks.Add([pscustomobject]@{ step = "frontend-restored-to-java"; status = "passed" })
}

[ordered]@{
    status = "passed"
    java_base_url = $JavaBaseUrl
    python_base_url = $PythonBaseUrl
    frontend_base_url = $FrontendBaseUrl
    browser_smoke = if ($SkipBrowser) { "skipped" } else { "passed" }
    frontend_final_mode = if ($LeaveFrontendOnPython) { "python" } else { "java" }
    checks = $checks
} | ConvertTo-Json -Depth 6

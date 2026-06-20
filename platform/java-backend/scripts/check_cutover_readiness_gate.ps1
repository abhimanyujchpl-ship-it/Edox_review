param(
    [string]$JavaBaseUrl = "http://127.0.0.1:8126",
    [string]$PythonBaseUrl = "http://127.0.0.1:8116",
    [string]$FrontendBaseUrl = "http://127.0.0.1:5513",
    [string]$Username = "",
    [string]$Password = "",
    [switch]$RequireFlywayReady,
    [switch]$RequirePythonRollback,
    [switch]$ManualUatSignedOff,
    [switch]$CurrentDbFlywayApproved,
    [switch]$ProductionEnvPreflightPassed,
    [switch]$FailOnBlocker
)

$ErrorActionPreference = "Stop"

$script:Checks = New-Object System.Collections.Generic.List[object]
$script:Blockers = New-Object System.Collections.Generic.List[string]
$script:Warnings = New-Object System.Collections.Generic.List[string]

function Join-Url([string]$Root, [string]$Path) {
    return $Root.TrimEnd("/") + "/" + $Path.TrimStart("/")
}

function Add-Check([string]$Name, [string]$Status, [object]$Details = $null) {
    $script:Checks.Add([ordered]@{
        name = $Name
        status = $Status
        details = $Details
    }) | Out-Null
}

function Add-Blocker([string]$Message) {
    $script:Blockers.Add($Message) | Out-Null
}

function Invoke-GateRequest([string]$Method, [string]$Url, $Body = $null, [hashtable]$Headers = @{}) {
    try {
        $parameters = @{
            Uri = $Url
            Method = $Method
            Headers = $Headers
            TimeoutSec = 20
            ErrorAction = "Stop"
        }
        if ($null -ne $Body) {
            $parameters["ContentType"] = "application/json"
            $parameters["Body"] = ($Body | ConvertTo-Json -Depth 20)
        }
        $response = Invoke-WebRequest @parameters -UseBasicParsing
        return [pscustomobject]@{
            ok = $true
            status = [int]$response.StatusCode
            body = $response.Content
            error = $null
        }
    } catch {
        $status = 0
        if ($_.Exception.Response -and $_.Exception.Response.StatusCode) {
            $status = [int]$_.Exception.Response.StatusCode
        }
        return [pscustomobject]@{
            ok = $false
            status = $status
            body = $null
            error = $_.Exception.Message
        }
    }
}

function Convert-JsonOrNull([string]$Raw) {
    if ([string]::IsNullOrWhiteSpace($Raw)) {
        return $null
    }
    try {
        return $Raw | ConvertFrom-Json
    } catch {
        return $null
    }
}

function Test-HttpJson([string]$Name, [string]$Url, [scriptblock]$Validator) {
    $response = Invoke-GateRequest "GET" $Url
    if ($response.status -lt 200 -or $response.status -ge 300) {
        Add-Check $Name "failed" ([ordered]@{ url = $Url; status = $response.status; error = $response.error })
        Add-Blocker "$Name failed at $Url with HTTP $($response.status)."
        return $null
    }
    $payload = Convert-JsonOrNull $response.body
    if ($null -eq $payload) {
        Add-Check $Name "failed" ([ordered]@{ url = $Url; status = $response.status; error = "response was not JSON" })
        Add-Blocker "$Name did not return JSON at $Url."
        return $null
    }

    $validationError = & $Validator $payload
    if (-not [string]::IsNullOrWhiteSpace($validationError)) {
        Add-Check $Name "failed" ([ordered]@{ url = $Url; status = $response.status; error = $validationError; payload = $payload })
        Add-Blocker "$Name failed validation: $validationError"
        return $payload
    }

    Add-Check $Name "passed" ([ordered]@{ url = $Url; status = $response.status; payload = $payload })
    return $payload
}

function Test-Login([string]$Name, [string]$BaseUrl) {
    if ([string]::IsNullOrWhiteSpace($Username) -or [string]::IsNullOrWhiteSpace($Password)) {
        Add-Check $Name "skipped" ([ordered]@{ reason = "Username and Password were not supplied." })
        return
    }

    $response = Invoke-GateRequest "POST" (Join-Url $BaseUrl "/api/auth/login") @{
        username = $Username
        password = $Password
    }
    if ($response.status -ne 200) {
        Add-Check $Name "failed" ([ordered]@{ status = $response.status; error = $response.error })
        Add-Blocker "$Name failed with HTTP $($response.status)."
        return
    }

    $payload = Convert-JsonOrNull $response.body
    $token = if ($payload) { [string]$payload.access_token } else { "" }
    if ([string]::IsNullOrWhiteSpace($token)) {
        Add-Check $Name "failed" ([ordered]@{ status = $response.status; error = "access_token missing" })
        Add-Blocker "$Name did not return an access token."
        return
    }

    Add-Check $Name "passed" ([ordered]@{ status = $response.status; tokenReturned = $true })
}

$javaReadiness = $null

Test-HttpJson "java-direct-health" (Join-Url $JavaBaseUrl "/api/java-backend/health") {
    param($payload)
    if ([string]$payload.runtime -ne "java-spring-boot") {
        return "runtime was not java-spring-boot"
    }
    if ([string]$payload.status -ne "ok") {
        return "status was not ok"
    }
    return ""
} | Out-Null

$javaReadiness = Test-HttpJson "java-direct-db-readiness" (Join-Url $JavaBaseUrl "/api/java-backend/db-readiness") {
    param($payload)
    if ([string]$payload.status -ne "ready") {
        return "database readiness status was not ready"
    }
    if ($payload.database -and $payload.database.connected -ne $true) {
        return "database.connected was not true"
    }
    return ""
}

if ($RequireFlywayReady -and $javaReadiness) {
    $flywayVersion = [string]$javaReadiness.flyway.currentVersion
    $flywayState = if ($javaReadiness.flyway.currentState) { [string]$javaReadiness.flyway.currentState } else { [string]$javaReadiness.flyway.state }
    if ([string]::IsNullOrWhiteSpace($flywayVersion) -or $flywayState -ne "SUCCESS") {
        Add-Check "java-flyway-ready" "failed" ([ordered]@{ version = $flywayVersion; state = $flywayState })
        Add-Blocker "Java Flyway readiness is required but not SUCCESS. Version=$flywayVersion State=$flywayState"
    } else {
        Add-Check "java-flyway-ready" "passed" ([ordered]@{ version = $flywayVersion; state = $flywayState })
    }
}

Test-HttpJson "frontend-proxy-java-health" (Join-Url $FrontendBaseUrl "/api/java-backend/health") {
    param($payload)
    if ([string]$payload.runtime -ne "java-spring-boot") {
        return "frontend /api proxy did not reach Java"
    }
    if ([string]$payload.status -ne "ok") {
        return "frontend Java health status was not ok"
    }
    return ""
} | Out-Null

if ($RequireFlywayReady) {
    Test-HttpJson "frontend-proxy-java-db-readiness" (Join-Url $FrontendBaseUrl "/api/java-backend/db-readiness") {
        param($payload)
        $flywayState = if ($payload.flyway.currentState) { [string]$payload.flyway.currentState } else { [string]$payload.flyway.state }
        if ([string]$payload.status -ne "ready") {
            return "frontend Java DB readiness status was not ready"
        }
        if ([string]::IsNullOrWhiteSpace([string]$payload.flyway.currentVersion) -or $flywayState -ne "SUCCESS") {
            return "frontend Java Flyway state was not SUCCESS"
        }
        return ""
    } | Out-Null
}

if ($RequirePythonRollback) {
    $pythonHealthUrl = Join-Url $PythonBaseUrl "/api/health"
    $pythonReachability = Invoke-GateRequest "GET" $pythonHealthUrl
    if ($pythonReachability.status -eq 200 -or $pythonReachability.status -eq 404) {
        Add-Check "python-rollback-reachability" "passed" ([ordered]@{ url = $pythonHealthUrl; status = $pythonReachability.status })
    } else {
        Add-Check "python-rollback-reachability" "failed" ([ordered]@{ url = $pythonHealthUrl; status = $pythonReachability.status; error = $pythonReachability.error })
        Add-Blocker "Python rollback backend is required but not reachable at $PythonBaseUrl."
    }
}

Test-Login "java-direct-login" $JavaBaseUrl
Test-Login "frontend-proxy-login" $FrontendBaseUrl

if (-not $ManualUatSignedOff) {
    Add-Blocker "Manual business UAT sign-off is not recorded."
}
if (-not $CurrentDbFlywayApproved) {
    Add-Blocker "Current/target DB Flyway migration approval is not recorded. Use the guarded runbook before current DB migration."
}
if (-not $ProductionEnvPreflightPassed) {
    Add-Blocker "Production environment preflight pass is not recorded."
}

$status = if ($script:Blockers.Count -eq 0) { "passed" } else { "blocked" }
$result = [ordered]@{
    status = $status
    checkedAt = (Get-Date).ToString("o")
    javaBaseUrl = $JavaBaseUrl
    pythonBaseUrl = $PythonBaseUrl
    frontendBaseUrl = $FrontendBaseUrl
    requireFlywayReady = [bool]$RequireFlywayReady
    requirePythonRollback = [bool]$RequirePythonRollback
    manualUatSignedOff = [bool]$ManualUatSignedOff
    currentDbFlywayApproved = [bool]$CurrentDbFlywayApproved
    productionEnvPreflightPassed = [bool]$ProductionEnvPreflightPassed
    checks = $script:Checks.ToArray()
    warnings = $script:Warnings.ToArray()
    blockers = $script:Blockers.ToArray()
}

$result | ConvertTo-Json -Depth 20

if ($FailOnBlocker -and $script:Blockers.Count -gt 0) {
    exit 1
}

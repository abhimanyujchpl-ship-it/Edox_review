param(
    [string]$JavaBaseUrl = "http://127.0.0.1:8126",
    [int]$Iterations = 30,
    [int]$DelayMs = 100,
    [string]$Username = "",
    [string]$Password = "",
    [int]$LicenseId = 0
)

$ErrorActionPreference = "Stop"

function New-RequestHeaders([string]$Token) {
    $headers = @{
        "X-Request-Id" = "go33-$([Guid]::NewGuid().ToString())"
    }
    if (-not [string]::IsNullOrWhiteSpace($Token)) {
        $headers["Authorization"] = "Bearer $Token"
    }
    if ($LicenseId -gt 0) {
        $headers["X-License-Id"] = [string]$LicenseId
    }
    return $headers
}

function Get-HeaderValue($Headers, [string]$Name) {
    if ($null -eq $Headers) {
        return $null
    }
    $value = $Headers[$Name]
    if ($value -is [array]) {
        return $value[0]
    }
    return $value
}

function Invoke-ProbeRequest([string]$Method, [string]$Path, $Body = $null, [string]$Token = "") {
    $uri = "$JavaBaseUrl$Path"
    $headers = New-RequestHeaders $Token
    $stopwatch = [System.Diagnostics.Stopwatch]::StartNew()
    try {
        $parameters = @{
            Uri         = $uri
            Method      = $Method
            Headers     = $headers
            TimeoutSec  = 30
            ErrorAction = "Stop"
        }
        if ($null -ne $Body) {
            $parameters["ContentType"] = "application/json"
            $parameters["Body"] = ($Body | ConvertTo-Json -Depth 20)
        }
        $response = Invoke-WebRequest @parameters -UseBasicParsing
        $stopwatch.Stop()
        return [pscustomobject]@{
            method             = $Method
            path               = $Path
            status             = [int]$response.StatusCode
            duration_ms        = $stopwatch.ElapsedMilliseconds
            response_time_ms   = Get-HeaderValue $response.Headers "X-Response-Time-Ms"
            ok                 = $true
            body               = $response.Content
            error              = $null
        }
    } catch {
        $stopwatch.Stop()
        $statusCode = 0
        if ($_.Exception.Response -and $_.Exception.Response.StatusCode) {
            $statusCode = [int]$_.Exception.Response.StatusCode
        }
        return [pscustomobject]@{
            method             = $Method
            path               = $Path
            status             = $statusCode
            duration_ms        = $stopwatch.ElapsedMilliseconds
            response_time_ms   = $null
            ok                 = $false
            body               = $null
            error              = $_.Exception.Message
        }
    }
}

function Assert-Status($Result, [int[]]$AllowedStatuses, [string]$Message) {
    if ($AllowedStatuses -notcontains $Result.status) {
        throw "$Message Path=$($Result.path) Status=$($Result.status) Error=$($Result.error)"
    }
}

if ($Iterations -lt 1) {
    throw "Iterations must be at least 1."
}

$results = New-Object System.Collections.Generic.List[object]
$health = Invoke-ProbeRequest "GET" "/actuator/health"
Assert-Status $health @(200) "Java actuator health failed."
$results.Add($health)

$readiness = Invoke-ProbeRequest "GET" "/api/java-backend/db-readiness"
Assert-Status $readiness @(200) "Java DB readiness failed."
$results.Add($readiness)

$token = ""
if (-not [string]::IsNullOrWhiteSpace($Username) -and -not [string]::IsNullOrWhiteSpace($Password)) {
    $login = Invoke-ProbeRequest "POST" "/api/auth/login" @{
        username = $Username
        password = $Password
    }
    Assert-Status $login @(200) "Java login failed."
    $loginBody = $login.body | ConvertFrom-Json
    $token = [string]$loginBody.access_token
    if ([string]::IsNullOrWhiteSpace($token)) {
        throw "Java login response did not include access_token."
    }
    $results.Add($login)
}

$authenticatedPaths = @(
    "/api/auth/me",
    "/api/me",
    "/api/me/effective-access",
    "/api/java-backend/observability"
)
$publicPaths = @(
    "/actuator/health",
    "/api/java-backend/health",
    "/api/java-backend/db-readiness"
)

for ($iteration = 1; $iteration -le $Iterations; $iteration++) {
    foreach ($path in $publicPaths) {
        $result = Invoke-ProbeRequest "GET" $path
        Assert-Status $result @(200) "Repeated public probe failed on iteration $iteration."
        $results.Add($result)
    }

    if (-not [string]::IsNullOrWhiteSpace($token)) {
        foreach ($path in $authenticatedPaths) {
            $result = Invoke-ProbeRequest "GET" $path $null $token
            Assert-Status $result @(200) "Repeated authenticated probe failed on iteration $iteration."
            $results.Add($result)
        }
    } else {
        $unauthenticated = Invoke-ProbeRequest "GET" "/api/me"
        Assert-Status $unauthenticated @(401) "Unauthenticated /api/me probe did not return 401."
        $results.Add($unauthenticated)
    }

    if ($DelayMs -gt 0) {
        Start-Sleep -Milliseconds $DelayMs
    }
}

$durations = @($results | Select-Object -ExpandProperty duration_ms)
$failures = @($results | Where-Object { $_.status -ge 500 -or $_.status -eq 0 })
$summary = [ordered]@{
    status          = if ($failures.Count -eq 0) { "passed" } else { "failed" }
    base_url        = $JavaBaseUrl
    iterations      = $Iterations
    authenticated   = -not [string]::IsNullOrWhiteSpace($token)
    requests        = $results.Count
    failures        = $failures.Count
    avg_duration_ms = [math]::Round(($durations | Measure-Object -Average).Average, 2)
    max_duration_ms = ($durations | Measure-Object -Maximum).Maximum
    slowest         = @($results | Sort-Object duration_ms -Descending | Select-Object -First 5 method, path, status, duration_ms, response_time_ms)
}

$summary | ConvertTo-Json -Depth 6

if ($failures.Count -gt 0) {
    exit 1
}

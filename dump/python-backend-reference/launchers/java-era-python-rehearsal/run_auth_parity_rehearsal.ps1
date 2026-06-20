param(
    [string]$JavaBaseUrl = "http://127.0.0.1:8126",
    [string]$PythonBaseUrl = "http://127.0.0.1:8116",
    [string]$Username = $env:EDOX_AUTH_PARITY_USERNAME,
    [string]$Password = $env:EDOX_AUTH_PARITY_PASSWORD,
    [string]$MasterIdentifier = $env:EDOX_AUTH_PARITY_MASTER_IDENTIFIER,
    [string]$NonMasterUsername = $env:EDOX_AUTH_PARITY_NON_MASTER_USERNAME,
    [string]$NonMasterPassword = $env:EDOX_AUTH_PARITY_NON_MASTER_PASSWORD,
    [string[]]$ExpectedModules = @("team", "teams", "payroll")
)

$ErrorActionPreference = "Stop"

function Assert-Condition([bool]$Condition, [string]$Message) {
    if (-not $Condition) {
        throw $Message
    }
}

function ConvertTo-JsonText($Value) {
    return ($Value | ConvertTo-Json -Depth 60 -Compress)
}

function ConvertFrom-JsonOrNull([string]$Text) {
    if ([string]::IsNullOrWhiteSpace($Text)) {
        return $null
    }
    try {
        return ($Text | ConvertFrom-Json)
    } catch {
        return $Text
    }
}

function Invoke-Api(
    [string]$BaseUrl,
    [string]$Method,
    [string]$Path,
    $Body = $null,
    [hashtable]$Headers = @{}
) {
    $uri = $BaseUrl.TrimEnd("/") + $Path
    $parameters = @{
        Uri = $uri
        Method = $Method
        TimeoutSec = 30
        Headers = $Headers
        UseBasicParsing = $true
    }
    if ($null -ne $Body) {
        $parameters["ContentType"] = "application/json"
        $parameters["Body"] = ConvertTo-JsonText $Body
    }

    try {
        $response = Invoke-WebRequest @parameters
        $content = Convert-ResponseContentToText $response.Content
        return [ordered]@{
            ok = ([int]$response.StatusCode -ge 200 -and [int]$response.StatusCode -lt 300)
            status = [int]$response.StatusCode
            body = ConvertFrom-JsonOrNull $content
            text = $content
        }
    } catch {
        $statusCode = 0
        $text = $_.Exception.Message
        if ($_.ErrorDetails -and -not [string]::IsNullOrWhiteSpace($_.ErrorDetails.Message)) {
            $text = $_.ErrorDetails.Message
        }
        if ($_.Exception.Response) {
            try {
                $statusCode = [int]$_.Exception.Response.StatusCode
            } catch {
                $statusCode = 0
            }
        }
        return [ordered]@{
            ok = $false
            status = $statusCode
            body = ConvertFrom-JsonOrNull $text
            text = $text
        }
    }
}

function Convert-ResponseContentToText($Content) {
    if ($null -eq $Content) {
        return ""
    }
    if ($Content -is [byte[]]) {
        return [System.Text.Encoding]::UTF8.GetString($Content)
    }
    return [string]$Content
}

function Get-Value($Object, [string]$Name) {
    if ($null -eq $Object) {
        return $null
    }
    if ($Object -is [System.Collections.IDictionary]) {
        return $Object[$Name]
    }
    $property = $Object.PSObject.Properties[$Name]
    if ($property) {
        return $property.Value
    }
    return $null
}

function Get-BodyValue($Response, [string]$Name) {
    return Get-Value (Get-Value $Response "body") $Name
}

function Get-UserPayload($LoginResponse) {
    return Get-BodyValue $LoginResponse "user"
}

function Normalize-StringValue($Value) {
    if ($null -eq $Value) {
        return $null
    }
    $text = [string]$Value
    if ([string]::IsNullOrWhiteSpace($text)) {
        return $null
    }
    return $text.Trim()
}

function Normalize-LongValue($Value) {
    if ($null -eq $Value) {
        return $null
    }
    $text = [string]$Value
    if ([string]::IsNullOrWhiteSpace($text)) {
        return $null
    }
    try {
        return [long]$text
    } catch {
        return $text
    }
}

function Normalize-BoolValue($Value) {
    if ($null -eq $Value) {
        return $null
    }
    if ($Value -is [bool]) {
        return $Value
    }
    $text = ([string]$Value).Trim().ToLowerInvariant()
    if ($text -in @("true", "1", "yes")) {
        return $true
    }
    if ($text -in @("false", "0", "no")) {
        return $false
    }
    return $Value
}

function Get-CollectionItems($Value) {
    if ($null -eq $Value) {
        return @()
    }
    if ($Value -is [string]) {
        return @($Value)
    }
    if ($Value -is [System.Collections.IEnumerable]) {
        return @($Value)
    }
    return @($Value)
}

function Normalize-StringList($Value) {
    return @(Get-CollectionItems $Value |
        ForEach-Object { Normalize-StringValue $_ } |
        Where-Object { -not [string]::IsNullOrWhiteSpace($_) } |
        ForEach-Object { $_.ToLowerInvariant() } |
        Sort-Object -Unique)
}

function Get-ModulesFromPayload($Payload) {
    $modules = Normalize-StringList (Get-Value $Payload "modules")
    if ($modules.Count -gt 0) {
        return $modules
    }
    return Normalize-StringList (Get-Value $Payload "effective_features")
}

function Normalize-UserSummary($Payload) {
    $role = Normalize-StringValue (Get-Value $Payload "role")
    if ([string]::IsNullOrWhiteSpace($role)) {
        $role = ""
    }
    return [ordered]@{
        id = Normalize-LongValue (Get-Value $Payload "id")
        username = Normalize-StringValue (Get-Value $Payload "username")
        email = Normalize-StringValue (Get-Value $Payload "email")
        role = $role.ToUpperInvariant()
        is_active = Normalize-BoolValue (Get-Value $Payload "is_active")
        has_license_access = Normalize-BoolValue (Get-Value $Payload "has_license_access")
        license_count = Normalize-LongValue (Get-Value $Payload "license_count")
        active_license_id = Normalize-LongValue (Get-Value $Payload "active_license_id")
        workspace_id = Normalize-LongValue (Get-Value $Payload "workspace_id")
        license_id = Normalize-LongValue (Get-Value $Payload "license_id")
        modules = Get-ModulesFromPayload $Payload
        accessible_license_ids = @(Get-CollectionItems (Get-Value $Payload "accessible_licenses") |
            ForEach-Object { Normalize-LongValue (Get-Value $_ "id") } |
            Where-Object { $null -ne $_ } |
            Sort-Object -Unique)
    }
}

function Add-Check([string]$Name, [string]$Detail) {
    $script:checks.Add([ordered]@{
        name = $Name
        status = "passed"
        detail = $Detail
    }) | Out-Null
}

function Add-SkippedCheck([string]$Name, [string]$Detail) {
    $script:checks.Add([ordered]@{
        name = $Name
        status = "skipped"
        detail = $Detail
    }) | Out-Null
}

function Assert-Status($Response, [int[]]$AllowedStatuses, [string]$Message) {
    if ([int](Get-Value $Response "status") -notin $AllowedStatuses) {
        throw ($Message + " Actual status: " + (Get-Value $Response "status") + ". Response: " + (Get-Value $Response "text"))
    }
}

function Assert-Ok($Response, [string]$Message) {
    Assert-Status $Response @(200) $Message
}

function Assert-Same($Left, $Right, [string]$Message) {
    $leftJson = ConvertTo-JsonText $Left
    $rightJson = ConvertTo-JsonText $Right
    if ($leftJson -ne $rightJson) {
        throw ($Message + " Java=" + $leftJson + " Python=" + $rightJson)
    }
}

function Assert-TokenExpiry($LoginResponse, [string]$Label) {
    $tokenType = Normalize-StringValue (Get-BodyValue $LoginResponse "token_type")
    Assert-Condition ($tokenType.ToLowerInvariant() -eq "bearer") "$Label token_type is not bearer."
    $expiresAt = Normalize-StringValue (Get-BodyValue $LoginResponse "expires_at")
    Assert-Condition (-not [string]::IsNullOrWhiteSpace($expiresAt)) "$Label did not return expires_at."
    $parsed = [datetimeoffset]::MinValue
    Assert-Condition ([datetimeoffset]::TryParse($expiresAt, [ref]$parsed)) "$Label expires_at is not parseable."
    Assert-Condition ($parsed.UtcDateTime -gt (Get-Date).ToUniversalTime()) "$Label expires_at is not in the future."
}

function Get-AuthHeaders($LoginResponse) {
    $token = Normalize-StringValue (Get-BodyValue $LoginResponse "access_token")
    Assert-Condition (-not [string]::IsNullOrWhiteSpace($token)) "Login response did not include access_token."
    return @{ Authorization = "Bearer $token" }
}

function Assert-ModulePresence($Summary, [string]$Label, [string[]]$Candidates) {
    $modules = @(Get-Value $Summary "modules")
    $normalizedCandidates = @(Normalize-StringList $Candidates)
    foreach ($candidate in $normalizedCandidates) {
        if ($candidate -in $modules) {
            return
        }
    }
    throw "$Label modules do not include any of: $($normalizedCandidates -join ', '). Modules: $($modules -join ', ')"
}

function Compare-UserSummaries($JavaSummary, $PythonSummary, [string]$Label) {
    foreach ($field in @("id", "username", "email", "role", "is_active", "has_license_access", "license_count", "active_license_id", "workspace_id", "license_id")) {
        Assert-Same (Get-Value $JavaSummary $field) (Get-Value $PythonSummary $field) "$Label field '$field' differs."
    }
    Assert-Same (Get-Value $JavaSummary "accessible_license_ids") (Get-Value $PythonSummary "accessible_license_ids") "$Label accessible licenses differ."
}

if ([string]::IsNullOrWhiteSpace($Username)) {
    throw "Set EDOX_AUTH_PARITY_USERNAME or pass -Username."
}
if ([string]::IsNullOrWhiteSpace($Password)) {
    throw "Set EDOX_AUTH_PARITY_PASSWORD or pass -Password."
}
if ([string]::IsNullOrWhiteSpace($MasterIdentifier)) {
    $MasterIdentifier = $Username
}
$masterIdentifierWasDefaulted = ($MasterIdentifier -eq $Username)

$script:checks = [System.Collections.Generic.List[object]]::new()

$javaHealth = Invoke-Api $JavaBaseUrl "GET" "/actuator/health"
Assert-Ok $javaHealth "Java health check failed."
Assert-Condition ((Normalize-StringValue (Get-BodyValue $javaHealth "status")) -eq "UP") "Java actuator health is not UP."
$pythonHealth = Invoke-Api $PythonBaseUrl "GET" "/api/health"
Assert-Status $pythonHealth @(200, 404) "Python health check returned an unexpected status."
Add-Check "service-reachability" "Java health is UP and Python API is reachable."

foreach ($path in @("/api/auth/me", "/api/me/effective-access", "/api/master-admin/dashboard")) {
    Assert-Status (Invoke-Api $JavaBaseUrl "GET" $path) @(401, 403) "Java unauthenticated $path was not rejected."
    Assert-Status (Invoke-Api $PythonBaseUrl "GET" $path) @(401, 403) "Python unauthenticated $path was not rejected."
}
Add-Check "unauthenticated-rejection" "Protected auth, effective-access, and Master Admin routes reject missing bearer tokens."

$wrongPassword = "go26-wrong-" + ([guid]::NewGuid().ToString("N"))
Assert-Status (Invoke-Api $JavaBaseUrl "POST" "/api/auth/login" @{ username = $Username; password = $wrongPassword }) @(400, 401, 403) "Java wrong-password login was not rejected."
Assert-Status (Invoke-Api $PythonBaseUrl "POST" "/api/auth/login" @{ username = $Username; password = $wrongPassword }) @(400, 401, 403) "Python wrong-password login was not rejected."
Add-Check "wrong-password-rejection" "Wrong-password login is rejected on both backends."

$javaLogin = Invoke-Api $JavaBaseUrl "POST" "/api/auth/login" @{ username = $Username; password = $Password }
$pythonLogin = Invoke-Api $PythonBaseUrl "POST" "/api/auth/login" @{ username = $Username; password = $Password }
Assert-Ok $javaLogin "Java login failed."
Assert-Ok $pythonLogin "Python login failed."
Assert-TokenExpiry $javaLogin "Java login"
Assert-TokenExpiry $pythonLogin "Python login"
$javaHeaders = Get-AuthHeaders $javaLogin
$pythonHeaders = Get-AuthHeaders $pythonLogin
$javaLoginSummary = Normalize-UserSummary (Get-UserPayload $javaLogin)
$pythonLoginSummary = Normalize-UserSummary (Get-UserPayload $pythonLogin)
Compare-UserSummaries $javaLoginSummary $pythonLoginSummary "login user"
Add-Check "login-parity" "Login response identity, role, license count, selected license, and session expiration are compatible."

$javaMe = Invoke-Api $JavaBaseUrl "GET" "/api/auth/me" $null $javaHeaders
$pythonMe = Invoke-Api $PythonBaseUrl "GET" "/api/auth/me" $null $pythonHeaders
Assert-Ok $javaMe "Java /api/auth/me failed."
Assert-Ok $pythonMe "Python /api/auth/me failed."
$javaMeSummary = Normalize-UserSummary (Get-Value $javaMe "body")
$pythonMeSummary = Normalize-UserSummary (Get-Value $pythonMe "body")
Compare-UserSummaries $javaMeSummary $pythonMeSummary "current user"
Assert-ModulePresence $javaMeSummary "Java current user" @("team", "teams")
Assert-ModulePresence $pythonMeSummary "Python current user" @("team", "teams")
Assert-ModulePresence $javaMeSummary "Java current user" @("payroll")
Assert-ModulePresence $pythonMeSummary "Python current user" @("payroll")
Add-Check "current-user-parity" "Current user payloads match and include Teams and Payroll access."

if ($masterIdentifierWasDefaulted) {
    $masterEmail = Normalize-StringValue (Get-Value $javaMeSummary "email")
    if (-not [string]::IsNullOrWhiteSpace($masterEmail)) {
        $MasterIdentifier = $masterEmail
    }
}

$javaEffective = Invoke-Api $JavaBaseUrl "GET" "/api/me/effective-access" $null $javaHeaders
$pythonEffective = Invoke-Api $PythonBaseUrl "GET" "/api/me/effective-access" $null $pythonHeaders
Assert-Ok $javaEffective "Java /api/me/effective-access failed."
Assert-Ok $pythonEffective "Python /api/me/effective-access failed."
$javaEffectiveModules = Normalize-StringList (Get-BodyValue $javaEffective "modules")
$pythonEffectiveModules = Normalize-StringList (Get-BodyValue $pythonEffective "modules")
Assert-Same (Normalize-LongValue (Get-BodyValue $javaEffective "workspace_id")) (Normalize-LongValue (Get-BodyValue $pythonEffective "workspace_id")) "Effective access workspace differs."
Assert-ModulePresence @{ modules = $javaEffectiveModules } "Java effective access" @("team", "teams")
Assert-ModulePresence @{ modules = $pythonEffectiveModules } "Python effective access" @("team", "teams")
Assert-ModulePresence @{ modules = $javaEffectiveModules } "Java effective access" @("payroll")
Assert-ModulePresence @{ modules = $pythonEffectiveModules } "Python effective access" @("payroll")
Add-Check "effective-access-parity" "Effective access payloads expose the same workspace and required module access."

$activeLicenseId = Normalize-LongValue (Get-Value $javaMeSummary "active_license_id")
if ($null -ne $activeLicenseId) {
    $javaLicenseHeaders = @{} + $javaHeaders
    $pythonLicenseHeaders = @{} + $pythonHeaders
    $javaLicenseHeaders["X-License-Id"] = [string]$activeLicenseId
    $pythonLicenseHeaders["X-License-Id"] = [string]$activeLicenseId
    $javaMeWithHeader = Invoke-Api $JavaBaseUrl "GET" "/api/auth/me" $null $javaLicenseHeaders
    $pythonMeWithHeader = Invoke-Api $PythonBaseUrl "GET" "/api/auth/me" $null $pythonLicenseHeaders
    Assert-Ok $javaMeWithHeader "Java /api/auth/me with X-License-Id failed."
    Assert-Ok $pythonMeWithHeader "Python /api/auth/me with X-License-Id failed."
    Assert-Same (Normalize-LongValue (Get-BodyValue $javaMeWithHeader "active_license_id")) $activeLicenseId "Java did not honor X-License-Id."
    Assert-Same (Normalize-LongValue (Get-BodyValue $pythonMeWithHeader "active_license_id")) $activeLicenseId "Python did not honor X-License-Id."

    $javaCurrentLicense = Invoke-Api $JavaBaseUrl "GET" "/api/admin/license/current" $null $javaLicenseHeaders
    $pythonCurrentLicense = Invoke-Api $PythonBaseUrl "GET" "/api/admin/license/current" $null $pythonLicenseHeaders
    Assert-Ok $javaCurrentLicense "Java /api/admin/license/current failed."
    Assert-Ok $pythonCurrentLicense "Python /api/admin/license/current failed."
    Add-Check "license-header-parity" "X-License-Id is honored for current-user and admin current-license routes."

    $invalidJavaHeaders = @{} + $javaHeaders
    $invalidPythonHeaders = @{} + $pythonHeaders
    $invalidJavaHeaders["X-License-Id"] = "999999999"
    $invalidPythonHeaders["X-License-Id"] = "999999999"
    $invalidJavaMe = Invoke-Api $JavaBaseUrl "GET" "/api/auth/me" $null $invalidJavaHeaders
    $invalidPythonMe = Invoke-Api $PythonBaseUrl "GET" "/api/auth/me" $null $invalidPythonHeaders
    Assert-Ok $invalidJavaMe "Java stale X-License-Id fallback failed."
    Assert-Ok $invalidPythonMe "Python stale X-License-Id fallback failed."
    Assert-Same (Normalize-LongValue (Get-BodyValue $invalidJavaMe "active_license_id")) $activeLicenseId "Java stale X-License-Id fallback selected a different license."
    Assert-Same (Normalize-LongValue (Get-BodyValue $invalidPythonMe "active_license_id")) $activeLicenseId "Python stale X-License-Id fallback selected a different license."
    Add-Check "stale-license-fallback" "Stale X-License-Id falls back to the accessible active license on both backends."
} else {
    Add-SkippedCheck "license-header-parity" "User has no active license id in auth payload."
    Add-SkippedCheck "stale-license-fallback" "User has no active license id in auth payload."
}

$javaMasterLogin = Invoke-Api $JavaBaseUrl "POST" "/api/auth/master-admin/login" @{ email = $MasterIdentifier; password = $Password }
$pythonMasterLogin = Invoke-Api $PythonBaseUrl "POST" "/api/auth/master-admin/login" @{ email = $MasterIdentifier; password = $Password }
Assert-Ok $javaMasterLogin "Java Master Admin login failed."
Assert-Ok $pythonMasterLogin "Python Master Admin login failed."
$javaMasterSummary = Normalize-UserSummary (Get-UserPayload $javaMasterLogin)
$pythonMasterSummary = Normalize-UserSummary (Get-UserPayload $pythonMasterLogin)
Assert-Same (Get-Value $javaMasterSummary "role") "MASTER_ADMIN" "Java Master Admin login did not return MASTER_ADMIN role."
Assert-Same (Get-Value $pythonMasterSummary "role") "MASTER_ADMIN" "Python Master Admin login did not return MASTER_ADMIN role."
$javaMasterDashboard = Invoke-Api $JavaBaseUrl "GET" "/api/master-admin/dashboard" $null (Get-AuthHeaders $javaMasterLogin)
$pythonMasterDashboard = Invoke-Api $PythonBaseUrl "GET" "/api/master-admin/dashboard" $null (Get-AuthHeaders $pythonMasterLogin)
Assert-Ok $javaMasterDashboard "Java Master Admin dashboard failed."
Assert-Ok $pythonMasterDashboard "Python Master Admin dashboard failed."
Add-Check "master-admin-parity" "Master Admin login and dashboard access work on both backends."

if (-not [string]::IsNullOrWhiteSpace($NonMasterUsername) -and -not [string]::IsNullOrWhiteSpace($NonMasterPassword)) {
    $javaNonMaster = Invoke-Api $JavaBaseUrl "POST" "/api/auth/login" @{ username = $NonMasterUsername; password = $NonMasterPassword }
    $pythonNonMaster = Invoke-Api $PythonBaseUrl "POST" "/api/auth/login" @{ username = $NonMasterUsername; password = $NonMasterPassword }
    Assert-Ok $javaNonMaster "Java non-master login failed."
    Assert-Ok $pythonNonMaster "Python non-master login failed."
    Assert-Status (Invoke-Api $JavaBaseUrl "GET" "/api/master-admin/dashboard" $null (Get-AuthHeaders $javaNonMaster)) @(401, 403) "Java allowed non-master user into Master Admin dashboard."
    Assert-Status (Invoke-Api $PythonBaseUrl "GET" "/api/master-admin/dashboard" $null (Get-AuthHeaders $pythonNonMaster)) @(401, 403) "Python allowed non-master user into Master Admin dashboard."
    Add-Check "non-master-negative-access" "Optional non-master credential is denied from Master Admin on both backends."
} else {
    Add-SkippedCheck "non-master-negative-access" "No non-master credentials were provided; Java unit guard covers this negative case."
}

[ordered]@{
    status = "passed"
    java_base_url = $JavaBaseUrl
    python_base_url = $PythonBaseUrl
    username = $Username
    user = [ordered]@{
        id = Get-Value $javaMeSummary "id"
        role = Get-Value $javaMeSummary "role"
        active_license_id = Get-Value $javaMeSummary "active_license_id"
        workspace_id = Get-Value $javaMeSummary "workspace_id"
        license_count = Get-Value $javaMeSummary "license_count"
        modules = Get-Value $javaMeSummary "modules"
    }
    checks = $script:checks
} | ConvertTo-Json -Depth 60

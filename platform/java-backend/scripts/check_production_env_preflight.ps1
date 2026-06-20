param(
    [string]$EnvFile = "",
    [switch]$RequireWritableStorage,
    [switch]$AllowFlywayEnabled
)

$ErrorActionPreference = "Stop"

$script:EnvFileValues = @{}
$script:Errors = New-Object System.Collections.Generic.List[string]
$script:Warnings = New-Object System.Collections.Generic.List[string]
$script:StorageChecks = New-Object System.Collections.Generic.List[object]

function Import-DotEnv([string]$Path) {
    if ([string]::IsNullOrWhiteSpace($Path)) {
        return
    }
    if (-not (Test-Path -LiteralPath $Path)) {
        throw "Environment file not found: $Path"
    }

    foreach ($line in Get-Content -LiteralPath $Path) {
        if ($line -match '^\s*$' -or $line -match '^\s*#') {
            continue
        }
        if ($line -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$') {
            $name = $Matches[1].Trim()
            $value = $Matches[2].Trim()
            if (($value.StartsWith('"') -and $value.EndsWith('"')) -or
                ($value.StartsWith("'") -and $value.EndsWith("'"))) {
                $value = $value.Substring(1, $value.Length - 2)
            }
            $script:EnvFileValues[$name] = $value
        }
    }
}

function Get-ConfigValue([string]$Name, [string]$Default = "") {
    if ($script:EnvFileValues.ContainsKey($Name)) {
        return [string]$script:EnvFileValues[$Name]
    }
    $value = [Environment]::GetEnvironmentVariable($Name, "Process")
    if ($null -eq $value) {
        return $Default
    }
    return [string]$value
}

function Add-Error([string]$Message) {
    $script:Errors.Add($Message) | Out-Null
}

function Add-Warning([string]$Message) {
    $script:Warnings.Add($Message) | Out-Null
}

function Require-Value([string]$Name) {
    $value = Get-ConfigValue $Name
    if ([string]::IsNullOrWhiteSpace($value)) {
        Add-Error "$Name is required for production."
    }
    return $value
}

function Require-IntegerRange([string]$Name, [int]$Min, [int]$Max) {
    $raw = Require-Value $Name
    if ([string]::IsNullOrWhiteSpace($raw)) {
        return $null
    }

    $parsed = 0
    if (-not [int]::TryParse($raw.Trim(), [ref]$parsed)) {
        Add-Error "$Name must be an integer."
        return $null
    }
    if ($parsed -lt $Min -or $parsed -gt $Max) {
        Add-Error "$Name must be between $Min and $Max."
    }
    return $parsed
}

function Require-Boolean([string]$Name, [bool]$Expected) {
    $raw = Require-Value $Name
    if ([string]::IsNullOrWhiteSpace($raw)) {
        return $null
    }

    $normalized = $raw.Trim().ToLowerInvariant()
    if ($normalized -ne "true" -and $normalized -ne "false") {
        Add-Error "$Name must be true or false."
        return $null
    }

    $actual = $normalized -eq "true"
    if ($actual -ne $Expected) {
        Add-Error "$Name must be $($Expected.ToString().ToLowerInvariant()) for production startup."
    }
    return $actual
}

function Test-Profiles([string]$Profiles) {
    if ([string]::IsNullOrWhiteSpace($Profiles)) {
        Add-Error "SPRING_PROFILES_ACTIVE is required and should include db and prod."
        return
    }

    $items = @($Profiles.Split(",") | ForEach-Object { $_.Trim().ToLowerInvariant() } | Where-Object { $_ })
    if ($items -notcontains "db") {
        Add-Error "SPRING_PROFILES_ACTIVE must include db."
    }
    if (($items -notcontains "prod") -and ($items -notcontains "production")) {
        Add-Error "SPRING_PROFILES_ACTIVE must include prod or production."
    }
}

function Test-AgentToken([string]$Token) {
    if ([string]::IsNullOrWhiteSpace($Token)) {
        Add-Error "AGENT_SHARED_TOKEN is required for production."
        return
    }

    $clean = $Token.Trim()
    $lower = $clean.ToLowerInvariant()
    if ($clean.Length -lt 32) {
        Add-Error "AGENT_SHARED_TOKEN must be at least 32 characters."
    }
    if ($lower -eq "change-me-agent-token" -or
        $lower.Contains("change-me") -or
        $lower.Contains("placeholder") -or
        $lower.Contains("todo")) {
        Add-Error "AGENT_SHARED_TOKEN must not be a placeholder."
    }
}

function Test-CorsOrigins([string]$RawOrigins) {
    if ([string]::IsNullOrWhiteSpace($RawOrigins)) {
        Add-Error "EDOX_CORS_ALLOWED_ORIGINS must contain at least one HTTPS production frontend origin."
        return @()
    }

    $origins = @($RawOrigins.Split(",") | ForEach-Object { $_.Trim() } | Where-Object { $_ })
    if ($origins.Count -eq 0) {
        Add-Error "EDOX_CORS_ALLOWED_ORIGINS must contain at least one HTTPS production frontend origin."
        return @()
    }

    foreach ($origin in $origins) {
        if ($origin -eq "*") {
            Add-Error "EDOX_CORS_ALLOWED_ORIGINS must not contain wildcard origin '*'."
            continue
        }

        try {
            $uri = [Uri]$origin
            if (-not $uri.IsAbsoluteUri) {
                Add-Error "CORS origin must be an absolute HTTPS origin: $origin"
                continue
            }
            if ($uri.Scheme.ToLowerInvariant() -ne "https") {
                Add-Error "CORS origin must use https in production: $origin"
            }
            $originHost = $uri.Host.ToLowerInvariant()
            if ($originHost -eq "localhost" -or
                $originHost -eq "127.0.0.1" -or
                $originHost -eq "0.0.0.0" -or
                $originHost -eq "::1") {
                Add-Error "Local CORS origin is not allowed in production: $origin"
            }
            if (-not [string]::IsNullOrWhiteSpace($uri.AbsolutePath) -and $uri.AbsolutePath -ne "/") {
                Add-Warning "CORS origin includes a path; Spring CORS expects origin only: $origin"
            }
        } catch {
            Add-Error "CORS origin is not a valid URI: $origin"
        }
    }

    return $origins
}

function Test-SizeValue([string]$Name) {
    $value = Require-Value $Name
    if ([string]::IsNullOrWhiteSpace($value)) {
        return
    }
    if ($value.Trim() -notmatch '^\d+(B|KB|MB|GB|TB)?$') {
        Add-Error "$Name should use a Spring-compatible size value such as 50MB."
    }
}

function Resolve-ConfiguredPath([string]$Name) {
    $value = Require-Value $Name
    if ([string]::IsNullOrWhiteSpace($value)) {
        return ""
    }
    try {
        return [System.IO.Path]::GetFullPath($value)
    } catch {
        Add-Error "$Name is not a valid path: $value"
        return ""
    }
}

function Test-StorageRoot([string]$Name, [string]$Path) {
    if ([string]::IsNullOrWhiteSpace($Path)) {
        return
    }

    $exists = Test-Path -LiteralPath $Path
    $status = if ($exists) { "configured" } else { "missing" }
    if (-not $exists -and -not $RequireWritableStorage) {
        Add-Warning "$Name does not exist yet: $Path"
    }

    if ($RequireWritableStorage) {
        $probePath = ""
        try {
            New-Item -ItemType Directory -Path $Path -Force | Out-Null
            $probeName = ".edox-production-preflight-" + ([guid]::NewGuid().ToString("N")) + ".tmp"
            $probePath = Join-Path $Path $probeName
            Set-Content -LiteralPath $probePath -Value "edox-production-preflight" -NoNewline -Encoding UTF8
            $readback = Get-Content -LiteralPath $probePath -Raw
            if ($readback -ne "edox-production-preflight") {
                Add-Error "$Name write probe readback failed: $Path"
                $status = "failed"
            } else {
                $status = "writable"
            }
        } catch {
            Add-Error "$Name is not writable: $Path ($($_.Exception.Message))"
            $status = "failed"
        } finally {
            if (-not [string]::IsNullOrWhiteSpace($probePath)) {
                Remove-Item -LiteralPath $probePath -Force -ErrorAction SilentlyContinue
            }
        }
    }

    $script:StorageChecks.Add([ordered]@{
        name = $Name
        path = $Path
        status = $status
    }) | Out-Null
}

function Test-DatabaseUrl([string]$JdbcUrl) {
    if ([string]::IsNullOrWhiteSpace($JdbcUrl)) {
        Add-Error "EDOX_DB_JDBC_URL is required for production."
        return
    }

    $clean = $JdbcUrl.Trim()
    if (-not $clean.StartsWith("jdbc:postgresql://")) {
        Add-Error "EDOX_DB_JDBC_URL must be a PostgreSQL JDBC URL."
    }
    if ($clean -match '(?i)(password=|pwd=)') {
        Add-Warning "Avoid embedding DB passwords in EDOX_DB_JDBC_URL; use EDOX_DB_PASSWORD."
    }
}

Import-DotEnv $EnvFile

$profiles = Get-ConfigValue "SPRING_PROFILES_ACTIVE"
Test-Profiles $profiles

Require-Boolean "EDOX_PRODUCTION_MODE" $true | Out-Null
Require-IntegerRange "SERVER_PORT" 1 65535 | Out-Null

$jdbcUrl = Get-ConfigValue "EDOX_DB_JDBC_URL"
Test-DatabaseUrl $jdbcUrl
Require-Value "EDOX_DB_USERNAME" | Out-Null
Require-Value "EDOX_DB_PASSWORD" | Out-Null
Require-IntegerRange "EDOX_DB_MAX_POOL_SIZE" 1 100 | Out-Null
Require-IntegerRange "EDOX_DB_MIN_IDLE" 0 100 | Out-Null
Require-IntegerRange "EDOX_DB_CONNECTION_TIMEOUT_MS" 1000 120000 | Out-Null
Require-IntegerRange "EDOX_DB_PREPARE_THRESHOLD" 0 100 | Out-Null

Test-CorsOrigins (Get-ConfigValue "EDOX_CORS_ALLOWED_ORIGINS") | Out-Null
Test-AgentToken (Get-ConfigValue "AGENT_SHARED_TOKEN")
Require-IntegerRange "EDOX_AUTH_ACCESS_TOKEN_EXPIRE_MINUTES" 5 720 | Out-Null
Require-Boolean "EDOX_AUTH_PUBLIC_RESET_PASSWORD_ENABLED" $false | Out-Null

$includeMessage = (Get-ConfigValue "SERVER_ERROR_INCLUDE_MESSAGE" "never").Trim()
$includeStacktrace = (Get-ConfigValue "SERVER_ERROR_INCLUDE_STACKTRACE" "never").Trim()
if ($includeMessage.ToLowerInvariant() -ne "never") {
    Add-Error "SERVER_ERROR_INCLUDE_MESSAGE must be never in production."
}
if ($includeStacktrace.ToLowerInvariant() -ne "never") {
    Add-Error "SERVER_ERROR_INCLUDE_STACKTRACE must be never in production."
}

Test-SizeValue "EDOX_MAX_FILE_SIZE"
Test-SizeValue "EDOX_MAX_REQUEST_SIZE"

$uploadRoot = Resolve-ConfiguredPath "EDOX_UPLOAD_ROOT"
$exportRoot = Resolve-ConfiguredPath "EDOX_EXPORT_ROOT"
$downloadRoot = Resolve-ConfiguredPath "EDOX_DOWNLOAD_ROOT"
Test-StorageRoot "EDOX_UPLOAD_ROOT" $uploadRoot
Test-StorageRoot "EDOX_EXPORT_ROOT" $exportRoot
Test-StorageRoot "EDOX_DOWNLOAD_ROOT" $downloadRoot

$flywayEnabledRaw = (Get-ConfigValue "EDOX_FLYWAY_ENABLED" "false").Trim()
if ($flywayEnabledRaw.ToLowerInvariant() -ne "true" -and $flywayEnabledRaw.ToLowerInvariant() -ne "false") {
    Add-Error "EDOX_FLYWAY_ENABLED must be true or false when set."
} elseif ($flywayEnabledRaw.ToLowerInvariant() -eq "true" -and -not $AllowFlywayEnabled) {
    Add-Error "EDOX_FLYWAY_ENABLED should be false for normal production startup. Use the guarded Flyway runbook for an approved migration window."
}

foreach ($optionalUrlName in @("COLLECTOR_PUBLIC_API_BASE_URL", "BROWSER_AGENT_PUBLIC_API_BASE_URL")) {
    $optionalUrl = (Get-ConfigValue $optionalUrlName).Trim()
    if ([string]::IsNullOrWhiteSpace($optionalUrl)) {
        continue
    }
    try {
        $uri = [Uri]$optionalUrl
        if (-not $uri.IsAbsoluteUri -or ($uri.Scheme -ne "http" -and $uri.Scheme -ne "https")) {
            Add-Error "$optionalUrlName must be an absolute http/https URL when set."
        }
    } catch {
        Add-Error "$optionalUrlName is not a valid URL."
    }
}

$summaryEnvFile = if ([string]::IsNullOrWhiteSpace($EnvFile)) { $null } else { [System.IO.Path]::GetFullPath($EnvFile) }
$summaryProductionMode = Get-ConfigValue "EDOX_PRODUCTION_MODE"
$summaryCorsOrigins = @((Get-ConfigValue "EDOX_CORS_ALLOWED_ORIGINS") -split "," | ForEach-Object { $_.Trim() } | Where-Object { $_ })
$summaryStorage = $script:StorageChecks.ToArray()
$summaryWarnings = $script:Warnings.ToArray()
$summaryErrors = $script:Errors.ToArray()
$status = if ($script:Errors.Count -eq 0) { "passed" } else { "failed" }
$summary = [ordered]@{
    status = $status
    checkedAt = (Get-Date).ToString("o")
    envFile = $summaryEnvFile
    requireWritableStorage = [bool]$RequireWritableStorage
    allowFlywayEnabled = [bool]$AllowFlywayEnabled
    profiles = $profiles
    productionMode = $summaryProductionMode
    flywayEnabled = $flywayEnabledRaw
    corsOrigins = $summaryCorsOrigins
    storage = $summaryStorage
    warnings = $summaryWarnings
    errors = $summaryErrors
}

$summary | ConvertTo-Json -Depth 20

if ($script:Errors.Count -gt 0) {
    exit 1
}

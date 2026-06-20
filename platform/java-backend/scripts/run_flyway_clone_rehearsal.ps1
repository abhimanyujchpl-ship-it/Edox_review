param(
    [string]$CloneDatabaseUrl = $env:EDOX_FLYWAY_REHEARSAL_DATABASE_URL,
    [string]$CloneUsername = $env:EDOX_FLYWAY_REHEARSAL_DB_USERNAME,
    [string]$ClonePassword = $env:EDOX_FLYWAY_REHEARSAL_DB_PASSWORD,
    [string]$EnvFile = "",
    [switch]$ConfirmClone,
    [switch]$AllowUnmarkedCloneName,
    [switch]$StartBackend,
    [int]$Port = 8127
)

$ErrorActionPreference = "Stop"

$backendRoot = Split-Path -Parent $PSScriptRoot
$repoRoot = Split-Path -Parent (Split-Path -Parent $backendRoot)
if ([string]::IsNullOrWhiteSpace($EnvFile)) {
    $EnvFile = Join-Path (Split-Path -Parent $backendRoot) "backend\.env"
}

function Get-DotEnvMap([string]$Path) {
    $map = @{}
    if (-not (Test-Path $Path)) {
        return $map
    }
    foreach ($line in Get-Content $Path) {
        if ($line -match '^\s*$' -or $line -match '^\s*#') {
            continue
        }
        if ($line -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$') {
            $name = $Matches[1].Trim()
            $value = $Matches[2].Trim()
            if (($value.StartsWith('"') -and $value.EndsWith('"')) -or ($value.StartsWith("'") -and $value.EndsWith("'"))) {
                $value = $value.Substring(1, $value.Length - 2)
            }
            $map[$name] = $value
        }
    }
    return $map
}

function Convert-ToPostgresUriText([string]$Url) {
    $value = $Url.Trim()
    if ($value -match '^jdbc:postgresql://') {
        return ($value -replace '^jdbc:', '')
    }
    return ($value -replace '^postgresql\+[^:]+://', 'postgresql://')
}

function Get-DatabaseIdentity([string]$Url) {
    if ([string]::IsNullOrWhiteSpace($Url)) {
        return ""
    }
    $uri = [Uri](Convert-ToPostgresUriText $Url)
    if ($uri.Scheme -ne "postgresql") {
        throw "Only PostgreSQL URLs are supported for Flyway rehearsal."
    }
    $port = if ($uri.Port -gt 0) { $uri.Port } else { 5432 }
    $path = $uri.AbsolutePath.TrimEnd("/").ToLowerInvariant()
    if ([string]::IsNullOrWhiteSpace($path) -or $path -eq "/") {
        throw "The PostgreSQL URL must include a database name."
    }
    return "$($uri.Host.ToLowerInvariant()):$port$path"
}

function Get-DatabaseName([string]$Url) {
    $uri = [Uri](Convert-ToPostgresUriText $Url)
    return $uri.AbsolutePath.Trim("/").ToLowerInvariant()
}

function Convert-ToJavaDatabaseEnvironment([string]$Url, [string]$Username, [string]$Password) {
    $value = $Url.Trim()
    if ($value -match '^jdbc:postgresql://') {
        if ([string]::IsNullOrWhiteSpace($Username) -or [string]::IsNullOrWhiteSpace($Password)) {
            throw "CloneUsername and ClonePassword are required when CloneDatabaseUrl is a JDBC URL."
        }
        return @{
            JdbcUrl = $value
            Username = $Username
            Password = $Password
        }
    }

    $raw = Convert-ToPostgresUriText $value
    $uri = [Uri]$raw
    $portPart = if ($uri.Port -gt 0) { ":" + $uri.Port } else { "" }
    $jdbcUrl = "jdbc:postgresql://$($uri.Host)$portPart$($uri.AbsolutePath)$($uri.Query)"

    if ([string]::IsNullOrWhiteSpace($Username) -and -not [string]::IsNullOrWhiteSpace($uri.UserInfo)) {
        $Username = [Uri]::UnescapeDataString(($uri.UserInfo -split ":", 2)[0])
    }
    if ([string]::IsNullOrWhiteSpace($Password) -and $uri.UserInfo -like "*:*") {
        $Password = [Uri]::UnescapeDataString(($uri.UserInfo -split ":", 2)[1])
    }
    if ([string]::IsNullOrWhiteSpace($Username) -or [string]::IsNullOrWhiteSpace($Password)) {
        throw "Clone database username/password are required. Put them in the clone URL or set EDOX_FLYWAY_REHEARSAL_DB_USERNAME and EDOX_FLYWAY_REHEARSAL_DB_PASSWORD."
    }

    return @{
        JdbcUrl = $jdbcUrl
        Username = $Username
        Password = $Password
    }
}

function Get-ListenerPids([int]$ListenPort) {
    try {
        $connections = Get-NetTCPConnection -LocalPort $ListenPort -State Listen -ErrorAction Stop
        return @($connections | Select-Object -ExpandProperty OwningProcess -Unique)
    } catch {
        $pids = @()
        $lines = netstat -ano | Select-String ":$ListenPort"
        foreach ($match in $lines) {
            $line = ($match.ToString() -replace "\s+", " ").Trim()
            if ($line -match "^TCP\s+\S+:$ListenPort\s+\S+\s+LISTENING\s+(\d+)$") {
                $pids += [int]$Matches[1]
            }
        }
        return @($pids | Select-Object -Unique)
    }
}

if (-not $ConfirmClone) {
    throw "Refusing to run Flyway without -ConfirmClone. Confirm the URL points to an approved cloned database, then rerun with -ConfirmClone."
}
if ([string]::IsNullOrWhiteSpace($CloneDatabaseUrl)) {
    throw "Set EDOX_FLYWAY_REHEARSAL_DATABASE_URL or pass -CloneDatabaseUrl with an approved cloned database URL."
}

$cloneIdentity = Get-DatabaseIdentity $CloneDatabaseUrl
$cloneDatabaseName = Get-DatabaseName $CloneDatabaseUrl
$safeNameMarkers = @("clone", "copy", "rehearsal", "stage", "staging", "test", "dev", "uat")
if (-not $AllowUnmarkedCloneName) {
    $hasSafeMarker = $false
    foreach ($marker in $safeNameMarkers) {
        if ($cloneDatabaseName.Contains($marker)) {
            $hasSafeMarker = $true
            break
        }
    }
    if (-not $hasSafeMarker) {
        throw "The clone database name '$cloneDatabaseName' does not contain a safety marker such as clone, copy, rehearsal, stage, test, dev, or uat. Rename the clone or rerun with -AllowUnmarkedCloneName after manual verification."
    }
}

$envMap = Get-DotEnvMap $EnvFile
$currentCandidates = @(
    $env:DATABASE_URL,
    $env:EDOX_DB_JDBC_URL,
    $envMap["DATABASE_URL"],
    $envMap["EDOX_DB_JDBC_URL"]
) | Where-Object { -not [string]::IsNullOrWhiteSpace($_) }

foreach ($candidate in $currentCandidates) {
    try {
        if ((Get-DatabaseIdentity $candidate) -eq $cloneIdentity) {
            throw "The clone database identity matches the current/shared database identity '$cloneIdentity'. Refusing to run Flyway."
        }
    } catch {
        if ($_.Exception.Message -like "The clone database identity matches*") {
            throw
        }
    }
}

$javaDb = Convert-ToJavaDatabaseEnvironment -Url $CloneDatabaseUrl -Username $CloneUsername -Password $ClonePassword
$env:EDOX_DB_JDBC_URL = $javaDb.JdbcUrl
$env:EDOX_DB_USERNAME = $javaDb.Username
$env:EDOX_DB_PASSWORD = $javaDb.Password
$env:EDOX_DB_MAX_POOL_SIZE = if ([string]::IsNullOrWhiteSpace($env:EDOX_DB_MAX_POOL_SIZE)) { "3" } else { $env:EDOX_DB_MAX_POOL_SIZE }
$env:EDOX_DB_MIN_IDLE = if ([string]::IsNullOrWhiteSpace($env:EDOX_DB_MIN_IDLE)) { "1" } else { $env:EDOX_DB_MIN_IDLE }
$env:EDOX_DB_PREPARE_THRESHOLD = if ([string]::IsNullOrWhiteSpace($env:EDOX_DB_PREPARE_THRESHOLD)) { "0" } else { $env:EDOX_DB_PREPARE_THRESHOLD }
$env:EDOX_FLYWAY_ENABLED = "true"
$env:EDOX_FLYWAY_APPROVED_CLONE = "true"
$env:SPRING_PROFILES_ACTIVE = "db"

$workspaceMaven = Join-Path $repoRoot ".tmp\apache-maven-3.9.9\bin\mvn.cmd"
if (Test-Path $workspaceMaven) {
    $maven = $workspaceMaven
} else {
    $mavenCommand = Get-Command mvn.cmd -ErrorAction SilentlyContinue
    if (-not $mavenCommand) {
        $mavenCommand = Get-Command mvn -ErrorAction SilentlyContinue
    }
    if (-not $mavenCommand) {
        throw "Maven is required. Expected workspace Maven at $workspaceMaven or mvn.cmd on PATH."
    }
    $maven = $mavenCommand.Source
}

if ($StartBackend) {
    foreach ($listenerPid in Get-ListenerPids -ListenPort $Port) {
        if ($listenerPid -gt 0) {
            Write-Host "Stopping process on port $Port (PID $listenerPid)..."
            Stop-Process -Id $listenerPid -Force -ErrorAction SilentlyContinue
        }
    }
    Start-Sleep -Milliseconds 800
}

$modeText = if ($StartBackend) { "starting backend" } else { "migration-only" }
Write-Host "Running Flyway clone rehearsal ($modeText) against database identity $cloneIdentity."
Push-Location $backendRoot
try {
    if ($StartBackend) {
        $springArgs = "--spring.profiles.active=db --server.port=$Port --spring.flyway.enabled=true"
    } else {
        $springArgs = "--spring.profiles.active=db --spring.flyway.enabled=true --spring.main.web-application-type=none --spring.main.banner-mode=off"
    }
    & $maven @("spring-boot:run", "-Dspring-boot.run.arguments=$springArgs")
    exit $LASTEXITCODE
} finally {
    Pop-Location
}

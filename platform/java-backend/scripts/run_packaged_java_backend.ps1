param(
    [int]$Port = 8126,
    [string]$EnvFile = "",
    [string]$JarPath = "",
    [switch]$ProductionMode,
    [switch]$EnableFlyway,
    [switch]$ConfirmFlywayClone,
    [switch]$StopExisting
)

$ErrorActionPreference = "Stop"

$scriptDir = $PSScriptRoot
$javaBackendRoot = Split-Path -Parent $scriptDir
$repoRoot = Split-Path -Parent (Split-Path -Parent $javaBackendRoot)

if ([string]::IsNullOrWhiteSpace($EnvFile)) {
    $EnvFile = Join-Path $javaBackendRoot ".env"
}

function Import-DotEnv([string]$Path) {
    if (-not (Test-Path $Path)) {
        throw "Environment file not found: $Path"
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
            [Environment]::SetEnvironmentVariable($name, $value, "Process")
        }
    }
}

function Set-JavaDatabaseEnvironment {
    if (-not [string]::IsNullOrWhiteSpace($env:EDOX_DB_JDBC_URL) -and
        -not [string]::IsNullOrWhiteSpace($env:EDOX_DB_USERNAME) -and
        -not [string]::IsNullOrWhiteSpace($env:EDOX_DB_PASSWORD)) {
        return
    }

    if ([string]::IsNullOrWhiteSpace($env:DATABASE_URL)) {
        throw "DATABASE_URL or EDOX_DB_* variables are required for Java db profile."
    }

    $raw = $env:DATABASE_URL -replace '^postgresql\+[^:]+://', 'postgresql://'
    $uri = [Uri]$raw
    $portPart = if ($uri.Port -gt 0) { ":" + $uri.Port } else { "" }
    $env:EDOX_DB_JDBC_URL = "jdbc:postgresql://$($uri.Host)$portPart$($uri.AbsolutePath)$($uri.Query)"

    if ([string]::IsNullOrWhiteSpace($env:EDOX_DB_USERNAME) -and -not [string]::IsNullOrWhiteSpace($uri.UserInfo)) {
        $env:EDOX_DB_USERNAME = [Uri]::UnescapeDataString(($uri.UserInfo -split ":", 2)[0])
    }
    if ([string]::IsNullOrWhiteSpace($env:EDOX_DB_PASSWORD) -and $uri.UserInfo -like "*:*") {
        $env:EDOX_DB_PASSWORD = [Uri]::UnescapeDataString(($uri.UserInfo -split ":", 2)[1])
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

Import-DotEnv $EnvFile
Set-JavaDatabaseEnvironment

if ([string]::IsNullOrWhiteSpace($JarPath)) {
    $jar = Get-ChildItem -Path (Join-Path $javaBackendRoot "target") -Filter "*.jar" |
        Where-Object { $_.Name -notlike "original-*" } |
        Sort-Object LastWriteTime -Descending |
        Select-Object -First 1
    if (-not $jar) {
        throw "No packaged jar found. Run scripts\package_java_backend.ps1 first."
    }
    $JarPath = $jar.FullName
}

if (-not (Test-Path $JarPath)) {
    throw "Jar not found: $JarPath"
}

$flywayRequested = $EnableFlyway -or ([string]$env:EDOX_FLYWAY_ENABLED).ToLowerInvariant() -eq "true"

if ($flywayRequested) {
    $approvedClone = $ConfirmFlywayClone -or $env:EDOX_FLYWAY_APPROVED_CLONE -eq "true"
    if (-not $approvedClone) {
        throw "Flyway is guarded for shared/current DB safety. Enable Flyway only on an approved clone, or during cutover after backup and explicit approval."
    }
}

if ($StopExisting) {
    foreach ($listenerPid in Get-ListenerPids -ListenPort $Port) {
        if ($listenerPid -gt 0) {
            Write-Host "Stopping process on port $Port (PID $listenerPid)..."
            Stop-Process -Id $listenerPid -Force -ErrorAction SilentlyContinue
        }
    }
    Start-Sleep -Milliseconds 800
}

$javaCommand = Get-Command java -ErrorAction SilentlyContinue
if (-not $javaCommand) {
    throw "Java is required on PATH to run the packaged backend."
}

$env:SPRING_PROFILES_ACTIVE = if ($ProductionMode) { "db,prod" } else { "db" }
$env:SERVER_PORT = [string]$Port
$env:EDOX_PRODUCTION_MODE = if ($ProductionMode) { "true" } else { $env:EDOX_PRODUCTION_MODE }
$env:EDOX_FLYWAY_ENABLED = if ($flywayRequested) { "true" } else { "false" }

Write-Host "Starting packaged Java backend on http://127.0.0.1:$Port"
Write-Host "Jar: $JarPath"
Write-Host "Profiles: $env:SPRING_PROFILES_ACTIVE"
Write-Host "Flyway enabled: $env:EDOX_FLYWAY_ENABLED"

& $javaCommand.Source @(
    "-jar",
    $JarPath,
    "--spring.profiles.active=$env:SPRING_PROFILES_ACTIVE",
    "--server.port=$Port",
    "--spring.flyway.enabled=$env:EDOX_FLYWAY_ENABLED"
)
exit $LASTEXITCODE

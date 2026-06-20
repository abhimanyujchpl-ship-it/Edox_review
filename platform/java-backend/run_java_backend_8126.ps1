param(
    [int]$Port = 8126,
    [string]$EnvFile = "",
    [switch]$EnableFlyway,
    [switch]$ConfirmFlywayClone
)

$ErrorActionPreference = "Stop"

$root = $PSScriptRoot
$repoRoot = Split-Path -Parent (Split-Path -Parent $root)
if ([string]::IsNullOrWhiteSpace($EnvFile)) {
    $javaEnvFile = Join-Path $root ".env"
    $legacyEnvFile = Join-Path (Split-Path -Parent $root) "backend\.env"
    if (Test-Path $javaEnvFile) {
        $EnvFile = $javaEnvFile
    } elseif (Test-Path $legacyEnvFile) {
        $EnvFile = $legacyEnvFile
    } else {
        $EnvFile = $javaEnvFile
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

Import-DotEnv $EnvFile
Set-JavaDatabaseEnvironment

if ($EnableFlyway) {
    $approvedClone = $ConfirmFlywayClone -or $env:EDOX_FLYWAY_APPROVED_CLONE -eq "true"
    if (-not $approvedClone) {
        throw "Flyway is guarded for shared/current DB safety. Use scripts\run_flyway_clone_rehearsal.ps1 with EDOX_FLYWAY_REHEARSAL_DATABASE_URL, or pass -ConfirmFlywayClone only after verifying this DB is an approved clone."
    }
}

$env:SPRING_PROFILES_ACTIVE = "db"
$env:SERVER_PORT = [string]$Port
$env:EDOX_DB_MAX_POOL_SIZE = if ([string]::IsNullOrWhiteSpace($env:EDOX_DB_MAX_POOL_SIZE)) { "5" } else { $env:EDOX_DB_MAX_POOL_SIZE }
$env:EDOX_DB_MIN_IDLE = if ([string]::IsNullOrWhiteSpace($env:EDOX_DB_MIN_IDLE)) { "1" } else { $env:EDOX_DB_MIN_IDLE }
$env:EDOX_FLYWAY_ENABLED = if ($EnableFlyway) { "true" } else { "false" }

foreach ($listenerPid in Get-ListenerPids -ListenPort $Port) {
    if ($listenerPid -gt 0) {
        Write-Host "Stopping process on port $Port (PID $listenerPid)..."
        Stop-Process -Id $listenerPid -Force -ErrorAction SilentlyContinue
    }
}
Start-Sleep -Milliseconds 800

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

$flywayText = if ($EnableFlyway) { "enabled" } else { "disabled" }
Write-Host "Starting Java backend on http://127.0.0.1:$Port with db profile and Flyway $flywayText..."
Push-Location $root
try {
    $springArgs = "--spring.profiles.active=db --server.port=$Port --spring.flyway.enabled=$($env:EDOX_FLYWAY_ENABLED)"
    & $maven @("spring-boot:run", "-Dspring-boot.run.arguments=$springArgs")
    exit $LASTEXITCODE
} finally {
    Pop-Location
}

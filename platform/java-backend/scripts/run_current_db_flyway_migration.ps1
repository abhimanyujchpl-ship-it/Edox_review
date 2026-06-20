param(
    [string]$DatabaseUrl = $env:EDOX_TARGET_DATABASE_URL,
    [string]$DatabaseUsername = $env:EDOX_TARGET_DB_USERNAME,
    [string]$DatabasePassword = $env:EDOX_TARGET_DB_PASSWORD,
    [string]$EnvFile = "",
    [string]$BackupFile = "",
    [string]$ExpectedDatabaseIdentity = "",
    [string]$ApprovalText = "",
    [int64]$MinimumBackupBytes = 1048576,
    [switch]$ConfirmCurrentDbMigration,
    [switch]$AllowCloneLikeDatabaseName
)

$ErrorActionPreference = "Stop"

$requiredApprovalText = "I_APPROVE_FLYWAY_ON_CURRENT_DB_AFTER_BACKUP"
$scriptDir = $PSScriptRoot
$javaBackendRoot = Split-Path -Parent $scriptDir
$repoRoot = Split-Path -Parent (Split-Path -Parent $javaBackendRoot)
if ([string]::IsNullOrWhiteSpace($EnvFile)) {
    $EnvFile = Join-Path (Split-Path -Parent $javaBackendRoot) "backend\.env"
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
    $uri = [Uri](Convert-ToPostgresUriText $Url)
    if ($uri.Scheme -ne "postgresql") {
        throw "Only PostgreSQL URLs are supported for current DB Flyway migration."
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
            throw "DatabaseUsername and DatabasePassword are required when DatabaseUrl is a JDBC URL."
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
        throw "Database username/password are required. Put them in the database URL or pass DatabaseUsername and DatabasePassword."
    }

    return @{
        JdbcUrl = $jdbcUrl
        Username = $Username
        Password = $Password
    }
}

if (-not $ConfirmCurrentDbMigration) {
    throw "Refusing current/target DB Flyway migration without -ConfirmCurrentDbMigration."
}
if ($ApprovalText -ne $requiredApprovalText) {
    throw "ApprovalText must exactly equal '$requiredApprovalText'."
}
if ([string]::IsNullOrWhiteSpace($BackupFile)) {
    throw "BackupFile is required and must point to the reviewed backup created before migration."
}
if (-not (Test-Path $BackupFile)) {
    throw "Backup file not found: $BackupFile"
}
$backupItem = Get-Item -LiteralPath $BackupFile
if ($backupItem.Length -lt $MinimumBackupBytes) {
    throw "Backup file is smaller than the minimum expected size. File=$BackupFile Bytes=$($backupItem.Length) Minimum=$MinimumBackupBytes"
}

$envMap = Get-DotEnvMap $EnvFile
if ([string]::IsNullOrWhiteSpace($DatabaseUrl)) {
    $DatabaseUrl = $envMap["DATABASE_URL"]
}
if ([string]::IsNullOrWhiteSpace($DatabaseUrl)) {
    throw "DatabaseUrl was not provided and DATABASE_URL was not found in $EnvFile."
}

$targetIdentity = Get-DatabaseIdentity $DatabaseUrl
if (-not [string]::IsNullOrWhiteSpace($ExpectedDatabaseIdentity) -and $ExpectedDatabaseIdentity -ne $targetIdentity) {
    throw "Target DB identity mismatch. Expected '$ExpectedDatabaseIdentity' but resolved '$targetIdentity'."
}

$databaseName = Get-DatabaseName $DatabaseUrl
$cloneLikeMarkers = @("clone", "copy", "rehearsal", "stage", "staging", "test", "dev", "uat")
if (-not $AllowCloneLikeDatabaseName) {
    foreach ($marker in $cloneLikeMarkers) {
        if ($databaseName.Contains($marker)) {
            throw "Database name '$databaseName' looks like a clone/test database. Use run_flyway_clone_rehearsal.ps1 for clones, or pass -AllowCloneLikeDatabaseName after manual verification."
        }
    }
}

$javaDb = Convert-ToJavaDatabaseEnvironment -Url $DatabaseUrl -Username $DatabaseUsername -Password $DatabasePassword
$env:EDOX_DB_JDBC_URL = $javaDb.JdbcUrl
$env:EDOX_DB_USERNAME = $javaDb.Username
$env:EDOX_DB_PASSWORD = $javaDb.Password
$env:EDOX_DB_MAX_POOL_SIZE = if ([string]::IsNullOrWhiteSpace($env:EDOX_DB_MAX_POOL_SIZE)) { "3" } else { $env:EDOX_DB_MAX_POOL_SIZE }
$env:EDOX_DB_MIN_IDLE = if ([string]::IsNullOrWhiteSpace($env:EDOX_DB_MIN_IDLE)) { "1" } else { $env:EDOX_DB_MIN_IDLE }
$env:EDOX_DB_PREPARE_THRESHOLD = if ([string]::IsNullOrWhiteSpace($env:EDOX_DB_PREPARE_THRESHOLD)) { "0" } else { $env:EDOX_DB_PREPARE_THRESHOLD }
$env:EDOX_FLYWAY_ENABLED = "true"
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

Write-Host "Running guarded current/target DB Flyway migration."
Write-Host "Target DB identity: $targetIdentity"
Write-Host "Backup file: $($backupItem.FullName)"
Write-Host "Backup bytes: $($backupItem.Length)"
Write-Host "Flyway mode: migration-only"

Push-Location $javaBackendRoot
try {
    $springArgs = "--spring.profiles.active=db --spring.flyway.enabled=true --spring.main.web-application-type=none --spring.main.banner-mode=off"
    & $maven @("spring-boot:run", "-Dspring-boot.run.arguments=$springArgs")
    exit $LASTEXITCODE
} finally {
    Pop-Location
}

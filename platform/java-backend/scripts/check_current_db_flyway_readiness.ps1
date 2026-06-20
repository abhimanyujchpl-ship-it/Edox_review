param(
    [string]$DatabaseUrl = $env:EDOX_TARGET_DATABASE_URL,
    [string]$EnvFile = "",
    [string]$BackupFile = "",
    [string]$ExpectedDatabaseIdentity = "",
    [string]$ApprovalText = "",
    [int64]$MinimumBackupBytes = 1048576,
    [switch]$AllowCloneLikeDatabaseName,
    [switch]$FailOnBlocker
)

$ErrorActionPreference = "Stop"

$requiredApprovalText = "I_APPROVE_FLYWAY_ON_CURRENT_DB_AFTER_BACKUP"
$scriptDir = $PSScriptRoot
$javaBackendRoot = Split-Path -Parent $scriptDir
if ([string]::IsNullOrWhiteSpace($EnvFile)) {
    $EnvFile = Join-Path (Split-Path -Parent $javaBackendRoot) "backend\.env"
}

$script:Checks = New-Object System.Collections.Generic.List[object]
$script:Blockers = New-Object System.Collections.Generic.List[string]
$script:Warnings = New-Object System.Collections.Generic.List[string]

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

function Add-Warning([string]$Message) {
    $script:Warnings.Add($Message) | Out-Null
}

function Get-DotEnvMap([string]$Path) {
    $map = @{}
    if (-not (Test-Path -LiteralPath $Path)) {
        return $map
    }
    foreach ($line in Get-Content -LiteralPath $Path) {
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

function Get-DatabaseUri([string]$Url) {
    $uri = [Uri](Convert-ToPostgresUriText $Url)
    if ($uri.Scheme -ne "postgresql") {
        throw "Only PostgreSQL URLs are supported."
    }
    if ([string]::IsNullOrWhiteSpace($uri.AbsolutePath) -or $uri.AbsolutePath -eq "/") {
        throw "The PostgreSQL URL must include a database name."
    }
    return $uri
}

function Get-DatabaseIdentity([Uri]$Uri) {
    $port = if ($Uri.Port -gt 0) { $Uri.Port } else { 5432 }
    $path = $Uri.AbsolutePath.TrimEnd("/").ToLowerInvariant()
    return "$($Uri.Host.ToLowerInvariant()):$port$path"
}

function Get-DatabaseName([Uri]$Uri) {
    return $Uri.AbsolutePath.Trim("/").ToLowerInvariant()
}

$envMap = Get-DotEnvMap $EnvFile
if ([string]::IsNullOrWhiteSpace($DatabaseUrl)) {
    $DatabaseUrl = $envMap["DATABASE_URL"]
}

$targetIdentity = ""
$databaseName = ""
if ([string]::IsNullOrWhiteSpace($DatabaseUrl)) {
    Add-Check "database-url" "failed" ([ordered]@{ envFile = $EnvFile })
    Add-Blocker "DatabaseUrl was not provided and DATABASE_URL was not found in the env file."
} else {
    try {
        $uri = Get-DatabaseUri $DatabaseUrl
        $targetIdentity = Get-DatabaseIdentity $uri
        $databaseName = Get-DatabaseName $uri
        Add-Check "database-identity" "passed" ([ordered]@{ identity = $targetIdentity; database = $databaseName })
    } catch {
        Add-Check "database-identity" "failed" ([ordered]@{ error = $_.Exception.Message })
        Add-Blocker $_.Exception.Message
    }
}

if (-not [string]::IsNullOrWhiteSpace($targetIdentity) -and -not [string]::IsNullOrWhiteSpace($ExpectedDatabaseIdentity)) {
    if ($ExpectedDatabaseIdentity -eq $targetIdentity) {
        Add-Check "expected-database-identity" "passed" ([ordered]@{ expected = $ExpectedDatabaseIdentity; actual = $targetIdentity })
    } else {
        Add-Check "expected-database-identity" "failed" ([ordered]@{ expected = $ExpectedDatabaseIdentity; actual = $targetIdentity })
        Add-Blocker "Target DB identity mismatch. Expected '$ExpectedDatabaseIdentity' but resolved '$targetIdentity'."
    }
}

if (-not [string]::IsNullOrWhiteSpace($databaseName)) {
    $cloneLikeMarkers = @("clone", "copy", "rehearsal", "stage", "staging", "test", "dev", "uat")
    $matchedMarker = $null
    foreach ($marker in $cloneLikeMarkers) {
        if ($databaseName.Contains($marker)) {
            $matchedMarker = $marker
            break
        }
    }
    if ($matchedMarker -and -not $AllowCloneLikeDatabaseName) {
        Add-Check "database-name-safety" "blocked" ([ordered]@{ database = $databaseName; matchedMarker = $matchedMarker })
        Add-Blocker "Database name '$databaseName' looks like a clone/test database. Use clone rehearsal scripts for clones, or pass -AllowCloneLikeDatabaseName after manual verification."
    } else {
        Add-Check "database-name-safety" "passed" ([ordered]@{ database = $databaseName })
    }
}

if ([string]::IsNullOrWhiteSpace($BackupFile)) {
    Add-Check "backup-file" "failed" ([ordered]@{ reason = "missing BackupFile parameter" })
    Add-Blocker "BackupFile is required for current/target DB Flyway readiness."
} elseif (-not (Test-Path -LiteralPath $BackupFile)) {
    Add-Check "backup-file" "failed" ([ordered]@{ path = $BackupFile; reason = "not found" })
    Add-Blocker "Backup file not found: $BackupFile"
} else {
    $backupItem = Get-Item -LiteralPath $BackupFile
    if ($backupItem.Length -lt $MinimumBackupBytes) {
        Add-Check "backup-file" "failed" ([ordered]@{ path = $backupItem.FullName; bytes = $backupItem.Length; minimumBytes = $MinimumBackupBytes })
        Add-Blocker "Backup file is smaller than the minimum expected size."
    } else {
        Add-Check "backup-file" "passed" ([ordered]@{ path = $backupItem.FullName; bytes = $backupItem.Length; minimumBytes = $MinimumBackupBytes })
    }
}

if ($ApprovalText -eq $requiredApprovalText) {
    Add-Check "approval-text" "passed" ([ordered]@{ exactApprovalReceived = $true })
} else {
    Add-Check "approval-text" "blocked" ([ordered]@{ exactApprovalReceived = $false; requiredText = $requiredApprovalText })
    Add-Blocker "Exact current/target DB Flyway approval text is not recorded."
}

$status = if ($script:Blockers.Count -eq 0) { "ready" } else { "blocked" }
$result = [ordered]@{
    status = $status
    checkedAt = (Get-Date).ToString("o")
    envFile = if ([string]::IsNullOrWhiteSpace($EnvFile)) { $null } else { [System.IO.Path]::GetFullPath($EnvFile) }
    targetDatabaseIdentity = $targetIdentity
    backupFile = if ([string]::IsNullOrWhiteSpace($BackupFile)) { $null } else { $BackupFile }
    checks = $script:Checks.ToArray()
    warnings = $script:Warnings.ToArray()
    blockers = $script:Blockers.ToArray()
}

$result | ConvertTo-Json -Depth 20

if ($FailOnBlocker -and $script:Blockers.Count -gt 0) {
    exit 1
}

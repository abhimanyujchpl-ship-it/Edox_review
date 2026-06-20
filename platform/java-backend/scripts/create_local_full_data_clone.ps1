param(
    [string]$EnvFile = "",
    [string]$TargetDatabaseName = "",
    [string]$LocalHost = "127.0.0.1",
    [int]$LocalPort = 5432,
    [string]$LocalUser = "postgres",
    [string]$LocalPassword = $env:EDOX_LOCAL_PG_PASSWORD,
    [string]$PsqlPath = $env:EDOX_PSQL_PATH,
    [string]$PgDumpPath = $env:EDOX_PG_DUMP_PATH,
    [string]$PgRestorePath = $env:EDOX_PG_RESTORE_PATH,
    [string]$CreatedbPath = $env:EDOX_CREATEDB_PATH,
    [string]$OutputDirectory = "",
    [switch]$ConfirmLocalClone
)

$ErrorActionPreference = "Stop"

$backendRoot = Split-Path -Parent $PSScriptRoot
$repoRoot = Split-Path -Parent (Split-Path -Parent $backendRoot)
if ([string]::IsNullOrWhiteSpace($EnvFile)) {
    $EnvFile = Join-Path (Split-Path -Parent $backendRoot) "backend\.env"
}
if ([string]::IsNullOrWhiteSpace($OutputDirectory)) {
    $OutputDirectory = Join-Path $repoRoot ".tmp\flyway-rehearsal"
}
if ([string]::IsNullOrWhiteSpace($TargetDatabaseName)) {
    $TargetDatabaseName = "edox_full_data_clone_" + (Get-Date).ToUniversalTime().ToString("yyyyMMddHHmmss")
}

function Resolve-ToolPath([string]$Candidate, [string]$CommandName, [string[]]$KnownPaths) {
    if (-not [string]::IsNullOrWhiteSpace($Candidate) -and (Test-Path $Candidate)) {
        return $Candidate
    }
    $command = Get-Command $CommandName -ErrorAction SilentlyContinue
    if ($command) {
        return $command.Source
    }
    foreach ($path in $KnownPaths) {
        if (Test-Path $path) {
            return $path
        }
    }
    throw "$CommandName was not found. Pass the explicit path or set the matching EDOX_*_PATH environment variable."
}

function Get-DotEnvValue([string]$Path, [string]$Name) {
    if (-not (Test-Path $Path)) {
        throw "Environment file not found: $Path"
    }
    foreach ($line in Get-Content $Path) {
        if ($line -match '^\s*$' -or $line -match '^\s*#') {
            continue
        }
        if ($line -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$') {
            $key = $Matches[1].Trim()
            if ($key -ne $Name) {
                continue
            }
            $value = $Matches[2].Trim()
            if (($value.StartsWith('"') -and $value.EndsWith('"')) -or ($value.StartsWith("'") -and $value.EndsWith("'"))) {
                $value = $value.Substring(1, $value.Length - 2)
            }
            return $value
        }
    }
    return ""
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
    $port = if ($uri.Port -gt 0) { $uri.Port } else { 5432 }
    $path = $uri.AbsolutePath.TrimEnd("/").ToLowerInvariant()
    return "$($uri.Host.ToLowerInvariant()):$port$path"
}

function Assert-CloneName([string]$DatabaseName) {
    $safeName = $DatabaseName.ToLowerInvariant()
    $safeMarkers = @("clone", "copy", "rehearsal", "stage", "staging", "test", "dev", "uat")
    foreach ($marker in $safeMarkers) {
        if ($safeName.Contains($marker)) {
            return
        }
    }
    throw "Target database name '$DatabaseName' must contain a clone/rehearsal safety marker."
}

function Invoke-LocalPsql([string]$Sql, [string]$DatabaseName = "postgres") {
    $previousPassword = $env:PGPASSWORD
    try {
        $env:PGPASSWORD = $LocalPassword
        $output = & $script:psql `
            -h $LocalHost `
            -p $LocalPort `
            -U $LocalUser `
            -d $DatabaseName `
            -v ON_ERROR_STOP=1 `
            -q `
            -t `
            -A `
            -c $Sql
        if ($LASTEXITCODE -ne 0) {
            throw "psql exited with code $LASTEXITCODE."
        }
        return @($output)
    } finally {
        $env:PGPASSWORD = $previousPassword
    }
}

if (-not $ConfirmLocalClone) {
    throw "Refusing to create a local full-data clone without -ConfirmLocalClone."
}
Assert-CloneName $TargetDatabaseName
if ([string]::IsNullOrWhiteSpace($LocalPassword)) {
    throw "Local PostgreSQL password is required. Set EDOX_LOCAL_PG_PASSWORD or pass -LocalPassword."
}

$sourceUrl = Get-DotEnvValue $EnvFile "DATABASE_URL"
if ([string]::IsNullOrWhiteSpace($sourceUrl)) {
    throw "DATABASE_URL was not found in $EnvFile."
}
$sourceIdentity = Get-DatabaseIdentity $sourceUrl
$targetIdentity = "$($LocalHost.ToLowerInvariant()):$LocalPort/$($TargetDatabaseName.ToLowerInvariant())"
if ($sourceIdentity -eq $targetIdentity) {
    throw "Target clone identity matches the source database identity. Refusing to continue."
}

$script:psql = Resolve-ToolPath $PsqlPath "psql.exe" @(
    "C:\Program Files\PostgreSQL\18\bin\psql.exe",
    "C:\Program Files\PostgreSQL\18\pgAdmin 4\runtime\psql.exe",
    "C:\Program Files\PostgreSQL\17\bin\psql.exe",
    "C:\Program Files\PostgreSQL\16\bin\psql.exe"
)
$pgDump = Resolve-ToolPath $PgDumpPath "pg_dump.exe" @(
    "C:\Program Files\PostgreSQL\18\bin\pg_dump.exe",
    "C:\Program Files\PostgreSQL\18\pgAdmin 4\runtime\pg_dump.exe",
    "C:\Program Files\PostgreSQL\17\bin\pg_dump.exe",
    "C:\Program Files\PostgreSQL\16\bin\pg_dump.exe"
)
$pgRestore = Resolve-ToolPath $PgRestorePath "pg_restore.exe" @(
    "C:\Program Files\PostgreSQL\18\bin\pg_restore.exe",
    "C:\Program Files\PostgreSQL\18\pgAdmin 4\runtime\pg_restore.exe",
    "C:\Program Files\PostgreSQL\17\bin\pg_restore.exe",
    "C:\Program Files\PostgreSQL\16\bin\pg_restore.exe"
)
$createdb = Resolve-ToolPath $CreatedbPath "createdb.exe" @(
    "C:\Program Files\PostgreSQL\18\bin\createdb.exe",
    "C:\Program Files\PostgreSQL\17\bin\createdb.exe",
    "C:\Program Files\PostgreSQL\16\bin\createdb.exe"
)

New-Item -ItemType Directory -Force -Path $OutputDirectory | Out-Null
$dumpFile = Join-Path $OutputDirectory ($TargetDatabaseName + ".dump")
if (Test-Path $dumpFile) {
    Remove-Item -LiteralPath $dumpFile -Force
}

$existing = Invoke-LocalPsql "SELECT 1 FROM pg_database WHERE datname = '$($TargetDatabaseName.Replace("'", "''"))';"
if (($existing | Where-Object { $_.Trim() -eq "1" }).Count -gt 0) {
    throw "Target local database '$TargetDatabaseName' already exists. Choose a new clone name."
}

Write-Host "Creating full public-schema data clone '$TargetDatabaseName' from source identity $sourceIdentity."
Write-Host "Dump file: $dumpFile"

& $pgDump `
    --dbname=$sourceUrl `
    --schema=public `
    --format=custom `
    --no-owner `
    --no-privileges `
    --file=$dumpFile
if ($LASTEXITCODE -ne 0) {
    throw "pg_dump exited with code $LASTEXITCODE."
}

$previousPassword = $env:PGPASSWORD
try {
    $env:PGPASSWORD = $LocalPassword
    & $createdb `
        -h $LocalHost `
        -p $LocalPort `
        -U $LocalUser `
        $TargetDatabaseName
    if ($LASTEXITCODE -ne 0) {
        throw "createdb exited with code $LASTEXITCODE."
    }

    & $pgRestore `
        --host=$LocalHost `
        --port=$LocalPort `
        --username=$LocalUser `
        --dbname=$TargetDatabaseName `
        --no-owner `
        --no-privileges `
        --clean `
        --if-exists `
        --exit-on-error `
        $dumpFile
    if ($LASTEXITCODE -ne 0) {
        throw "pg_restore exited with code $LASTEXITCODE."
    }
} finally {
    $env:PGPASSWORD = $previousPassword
}

$tableCountRows = @(Invoke-LocalPsql "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'public';" $TargetDatabaseName | Where-Object { -not [string]::IsNullOrWhiteSpace($_) })
$tableCount = $tableCountRows[$tableCountRows.Count - 1]
$stateTables = @(Invoke-LocalPsql "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_name IN ('compliance_26as_state','workstation_agent_state','gst_portal_state','compliance_tds_state','external_connector_state') ORDER BY table_name;" $TargetDatabaseName | Where-Object { -not [string]::IsNullOrWhiteSpace($_) })

Write-Host "Clone created: $TargetDatabaseName"
Write-Host "Public table count: $tableCount"
Write-Host "Current Java state tables before Flyway: $($stateTables -join ', ')"
Write-Host "Use this clone URL for Flyway rehearsal:"
Write-Host "postgresql://${LocalUser}:<password>@$LocalHost`:$LocalPort/$TargetDatabaseName"

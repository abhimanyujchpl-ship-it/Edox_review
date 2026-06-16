param(
    [string]$PgHost = "127.0.0.1",
    [int]$PgPort = 55432,
    [string]$AdminUser = "postgres",
    [string]$AdminPassword = ""
)

$psqlCommand = Get-Command psql -ErrorAction SilentlyContinue
$psqlPath = $null

if ($psqlCommand) {
    $psqlPath = $psqlCommand.Source
} else {
    $candidateBins = @(
        "$env:ProgramFiles\PostgreSQL\18\bin\psql.exe",
        "$env:ProgramFiles\PostgreSQL\17\bin\psql.exe",
        "$env:ProgramFiles\PostgreSQL\16\bin\psql.exe",
        "$env:ProgramFiles\PostgreSQL\15\bin\psql.exe",
        "$env:ProgramFiles\PostgreSQL\14\bin\psql.exe"
    )

    foreach ($candidate in $candidateBins) {
        if (Test-Path $candidate) {
            $psqlPath = $candidate
            break
        }
    }

    if (-not $psqlPath -and (Test-Path "$env:ProgramFiles\PostgreSQL")) {
        $psqlPath = Get-ChildItem -Path "$env:ProgramFiles\PostgreSQL" -Recurse -Filter psql.exe -ErrorAction SilentlyContinue |
            Where-Object { $_.FullName -match "\\bin\\psql\.exe$" } |
            Select-Object -First 1 -ExpandProperty FullName
    }
}

if (-not $psqlPath) {
    Write-Error "psql not found. Install PostgreSQL client tools or use Docker Compose."
    exit 1
}

if ([string]::IsNullOrWhiteSpace($AdminPassword)) {
    Write-Error "Provide -AdminPassword for PostgreSQL superuser."
    exit 1
}

$env:PGHOST = $PgHost
$env:PGPORT = "$PgPort"
$env:PGUSER = $AdminUser
$env:PGPASSWORD = $AdminPassword

& $psqlPath -v ON_ERROR_STOP=1 -f "$PSScriptRoot\init_postgres.sql" postgres

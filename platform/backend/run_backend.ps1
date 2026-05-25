param(
    [switch]$SkipDocker
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$repoRoot = Split-Path -Parent (Split-Path -Parent $root)
$venvPython = Join-Path $root ".venv\Scripts\python.exe"
$envFile = Join-Path $root ".env"
$envExample = Join-Path $root ".env.example"

if (-not (Test-Path $venvPython)) {
    Write-Error "Missing virtual environment Python at .venv\Scripts\python.exe"
    exit 1
}

if (-not (Test-Path $envFile)) {
    if (Test-Path $envExample) {
        Copy-Item $envExample $envFile
        Write-Host "Created .env from .env.example"
    } else {
        Write-Error "Missing .env and .env.example"
        exit 1
    }
}

# Start Postgres from repo docker-compose if Docker is available.
$composeFile = Join-Path $repoRoot "docker-compose.yml"
$dockerCmd = Get-Command docker -ErrorAction SilentlyContinue
if (-not $SkipDocker -and $dockerCmd -and (Test-Path $composeFile)) {
    & $dockerCmd.Source compose -f $composeFile up -d db
    if ($LASTEXITCODE -ne 0) {
        Write-Warning "Failed to start Postgres container (service: db) from docker-compose.yml. Continuing without Docker-managed db."
    }
} elseif ($SkipDocker) {
    Write-Host "Skipping Docker compose db startup (-SkipDocker)."
}

Push-Location $root
try {
    $reloadArgs = @()
    if (($env:EDOX_BACKEND_RELOAD -eq "1") -or ($env:EDOX_BACKEND_RELOAD -eq "true")) {
        $reloadArgs += "--reload"
        Write-Host "Backend auto-reload enabled by EDOX_BACKEND_RELOAD. TRACES Playwright may fail on Windows reload mode."
    } else {
        Write-Host "Backend auto-reload disabled. Set EDOX_BACKEND_RELOAD=1 to enable it."
    }
    & $venvPython -m uvicorn app.main:app @reloadArgs --host 0.0.0.0 --port 8016
} finally {
    Pop-Location
}

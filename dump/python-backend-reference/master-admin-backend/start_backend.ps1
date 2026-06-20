$ErrorActionPreference = "Stop"

function Test-PythonCandidate {
    param(
        [Parameter(Mandatory = $true)][string]$Candidate,
        [string]$BackendDir
    )

    try {
        if ($Candidate -eq "py") {
            & py -3 --version | Out-Null
            if ($LASTEXITCODE -ne 0) { return $false }
            & py -3 -c "import uvicorn" | Out-Null
            return ($LASTEXITCODE -eq 0)
        }

        if ($Candidate -eq "python") {
            & python --version | Out-Null
            if ($LASTEXITCODE -ne 0) { return $false }
            & python -c "import uvicorn" | Out-Null
            return ($LASTEXITCODE -eq 0)
        }

        if (-not (Test-Path $Candidate)) { return $false }
        & $Candidate --version | Out-Null
        if ($LASTEXITCODE -ne 0) { return $false }
        & $Candidate -c "import uvicorn" | Out-Null
        return ($LASTEXITCODE -eq 0)
    }
    catch {
        return $false
    }
}

$backendDir = $PSScriptRoot
Set-Location $backendDir

$port = if ($env:MASTER_ADMIN_BACKEND_PORT) { [int]$env:MASTER_ADMIN_BACKEND_PORT } else { 8117 }
$healthUrl = "http://127.0.0.1:$port/health"
$outLog = Join-Path $backendDir ".ma-backend.out.log"
$errLog = Join-Path $backendDir ".ma-backend.err.log"

$pythonCandidates = @()
if ($env:MASTER_ADMIN_PYTHON_PATH) {
    $pythonCandidates += $env:MASTER_ADMIN_PYTHON_PATH
}
$pythonCandidates += @(
    (Join-Path $backendDir ".venv\Scripts\python.exe"),
    (Join-Path $backendDir "venv\Scripts\python.exe"),
    (Join-Path $backendDir "env\Scripts\python.exe"),
    "py",
    "python"
)

$pythonChoice = $null
foreach ($candidate in $pythonCandidates) {
    if (Test-PythonCandidate -Candidate $candidate -BackendDir $backendDir) {
        $pythonChoice = $candidate
        break
    }
}

if (-not $pythonChoice) {
    Write-Host "No working Python launcher with uvicorn available."
    Write-Host "Set MASTER_ADMIN_PYTHON_PATH or repair Python/venv."
    exit 1
}

Write-Host "Using Python launcher: $pythonChoice"

$args = @()
if ($pythonChoice -eq "py") {
    $args = @("-3", "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", "$port", "--app-dir", ".")
}
else {
    $args = @("-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", "$port", "--app-dir", ".")
}

$proc = Start-Process -FilePath $pythonChoice -ArgumentList $args -WorkingDirectory $backendDir -WindowStyle Hidden -RedirectStandardOutput $outLog -RedirectStandardError $errLog -PassThru
Write-Host "Started backend PID: $($proc.Id)"

$healthy = $false
for ($i = 0; $i -lt 20; $i++) {
    Start-Sleep -Seconds 1
    try {
        $resp = Invoke-WebRequest -UseBasicParsing -Uri $healthUrl -TimeoutSec 3
        if ($resp.StatusCode -eq 200) {
            $healthy = $true
            break
        }
    }
    catch {}
}

if (-not $healthy) {
    Write-Host "Backend did not become healthy at $healthUrl"
    Write-Host "Last 100 lines of stderr:"
    if (Test-Path $errLog) { Get-Content $errLog -Tail 100 }
    Write-Host "Last 100 lines of stdout:"
    if (Test-Path $outLog) { Get-Content $outLog -Tail 100 }
    exit 1
}

Write-Host "Backend health check OK: $healthUrl"

param(
    [string]$FrontendHost = "127.0.0.1",
    [int]$FrontendPort = 5513,
    [int]$BackendPort = 8126,
    [int]$BackendStartupTimeoutSeconds = 180
)

$ErrorActionPreference = "Stop"

function Get-PidsByPort {
    param([int]$Port)
    $connections = Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue |
        Where-Object { $_.LocalPort -eq $Port }

    if ($connections) {
        return ($connections | Select-Object -ExpandProperty OwningProcess -Unique)
    }

    return @()
}

function Stop-PortProcessIfRunning {
    param(
        [int]$Port,
        [string]$Reason
    )

    $procIds = @(Get-PidsByPort -Port $Port)
    foreach ($procId in $procIds) {
        try {
            $proc = Get-Process -Id $procId -ErrorAction Stop
            Write-Host "Stopping process on port $Port ($($proc.ProcessName), PID $procId) for $Reason..."
            Stop-Process -Id $procId -Force -ErrorAction Stop
        } catch {
            Write-Warning "Failed to stop process on port $Port (PID $procId): $($_.Exception.Message)"
        }
    }
}

$repoRoot = $PSScriptRoot
$frontendDir = Join-Path $repoRoot "platform\frontend"

if (-not (Test-Path $frontendDir)) {
    throw "Frontend path missing: $frontendDir"
}

$env:npm_config_cache = Join-Path $repoRoot ".npm-cache"
New-Item -ItemType Directory -Path $env:npm_config_cache -Force | Out-Null

Stop-PortProcessIfRunning -Port $FrontendPort -Reason "frontend restart"

& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $repoRoot "start-backends.ps1") -PlatformPort $BackendPort -StartupTimeoutSeconds $BackendStartupTimeoutSeconds
if ($LASTEXITCODE -ne 0) {
    throw "Backend startup failed."
}

if (-not (Test-Path (Join-Path $frontendDir "node_modules"))) {
    Write-Host "Installing frontend dependencies..."
    & npm.cmd --prefix $frontendDir install
    if ($LASTEXITCODE -ne 0) {
        throw "Frontend dependency installation failed."
    }
}

Write-Host "Starting frontend dev server on http://$FrontendHost`:$FrontendPort ..."
& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $frontendDir "run_frontend_5513.ps1") -Port $FrontendPort -ApiTarget "http://127.0.0.1:$BackendPort"

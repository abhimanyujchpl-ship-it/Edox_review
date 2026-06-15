param(
    [string]$FrontendHost = "127.0.0.1",
    [int]$FrontendPort = 5013,
    [int]$BackendStartupTimeoutSeconds = 120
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

function Add-RepoToolPath {
    param([string]$RepoRoot)

    $toolPaths = @(
        (Join-Path $RepoRoot ".runtime\tools\node-v22.13.1-win-x64"),
        (Join-Path $RepoRoot ".runtime\tools\Python312"),
        (Join-Path $RepoRoot ".runtime\tools\Python312\Scripts")
    )

    $existingPaths = [Environment]::GetEnvironmentVariable("Path", "Process") -split ";"
    foreach ($toolPath in $toolPaths) {
        if ((Test-Path $toolPath) -and ($existingPaths -notcontains $toolPath)) {
            $env:Path = "$toolPath;$env:Path"
            $existingPaths = @($toolPath) + $existingPaths
        }
    }
}

$repoRoot = $PSScriptRoot
Add-RepoToolPath -RepoRoot $repoRoot
$frontendDir = Join-Path $repoRoot "platform\frontend"

if (-not (Test-Path $frontendDir)) {
    throw "Frontend path missing: $frontendDir"
}

$env:npm_config_cache = Join-Path $repoRoot ".npm-cache"
New-Item -ItemType Directory -Path $env:npm_config_cache -Force | Out-Null

Stop-PortProcessIfRunning -Port $FrontendPort -Reason "frontend restart"

& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $repoRoot "start-backends.ps1") -StartupTimeoutSeconds $BackendStartupTimeoutSeconds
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
& npm.cmd --prefix $frontendDir run dev -- --host $FrontendHost --port $FrontendPort --strictPort

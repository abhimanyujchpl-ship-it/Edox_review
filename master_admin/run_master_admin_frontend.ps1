$ErrorActionPreference = "Stop"

$frontendDir = Join-Path $PSScriptRoot "frontend"
$port = if ($env:MASTER_ADMIN_FRONTEND_PORT) { [int]$env:MASTER_ADMIN_FRONTEND_PORT } else { 5014 }
$baseUrl = "http://127.0.0.1:$port"

$devOut = Join-Path $frontendDir ".ma-frontend.out.log"
$devErr = Join-Path $frontendDir ".ma-frontend.err.log"
$buildOut = Join-Path $frontendDir ".ma-build.out.log"
$buildErr = Join-Path $frontendDir ".ma-build.err.log"
$serveOut = Join-Path $frontendDir ".ma-serve.out.log"
$serveErr = Join-Path $frontendDir ".ma-serve.err.log"

function Get-ListenerPids([int]$TargetPort) {
    $lines = netstat -ano | findstr "127.0.0.1:$TargetPort"
    $pids = @()
    foreach ($line in $lines) {
        $parts = ($line -replace "^\s+", "") -split "\s+"
        if ($parts.Length -ge 5 -and $parts[1] -match ":$TargetPort$" -and $parts[3] -eq "LISTENING") {
            $pids += [int]$parts[4]
        }
    }
    return @($pids | Select-Object -Unique)
}

function Stop-PortIfSafe([int]$TargetPort) {
    $pids = Get-ListenerPids -TargetPort $TargetPort
    foreach ($pidValue in $pids) {
        try {
            $proc = Get-Process -Id $pidValue -ErrorAction Stop
            if ($proc.ProcessName -in @("node", "npm", "python", "python3", "powershell", "pwsh")) {
                Stop-Process -Id $pidValue -Force -ErrorAction Stop
                Write-Host "Stopped process on port ${TargetPort}: PID $pidValue ($($proc.ProcessName))"
            }
            else {
                Write-Host "Port $TargetPort is held by PID $pidValue ($($proc.ProcessName)); not auto-stopping."
            }
        }
        catch {
            Write-Host "Could not stop PID $pidValue on port ${TargetPort}: $($_.Exception.Message)"
        }
    }
}

function Wait-HttpReady([string]$Url, [int]$Seconds = 25) {
    for ($i = 0; $i -lt $Seconds; $i++) {
        Start-Sleep -Seconds 1
        try {
            $resp = Invoke-WebRequest -UseBasicParsing -Uri $Url -TimeoutSec 3
            if ($resp.StatusCode -eq 200) { return $true }
        }
        catch {}
    }
    return $false
}

Set-Location $frontendDir
Stop-PortIfSafe -TargetPort $port

Write-Host "Starting frontend dev server attempt (npm.cmd run dev)..."
$devProc = Start-Process -FilePath "npm.cmd" -ArgumentList @("run", "dev", "--", "--host", "127.0.0.1", "--port", "$port", "--strictPort") -WorkingDirectory $frontendDir -WindowStyle Hidden -RedirectStandardOutput $devOut -RedirectStandardError $devErr -PassThru

if (Wait-HttpReady -Url $baseUrl -Seconds 25) {
    Write-Host "Frontend dev server is ready at $baseUrl (PID $($devProc.Id))."
    exit 0
}

try {
    if (-not $devProc.HasExited) {
        Stop-Process -Id $devProc.Id -Force -ErrorAction SilentlyContinue
    }
}
catch {}

Write-Host "Dev server failed readiness. Last dev stderr:"
if (Test-Path $devErr) { Get-Content $devErr -Tail 100 }

Write-Host "Trying frontend build fallback (npm.cmd run build)..."
Start-Process -FilePath "npm.cmd" -ArgumentList @("run", "build") -WorkingDirectory $frontendDir -WindowStyle Hidden -RedirectStandardOutput $buildOut -RedirectStandardError $buildErr -Wait

if ($LASTEXITCODE -ne 0) {
    Write-Host "Build failed. Last build stderr:"
    if (Test-Path $buildErr) { Get-Content $buildErr -Tail 100 }
    Write-Host "If error contains 'spawn EPERM', repair or unblock esbuild binary before retrying."
    exit 1
}

Write-Host "Build succeeded. Starting Node SPA server..."
Stop-PortIfSafe -TargetPort $port
$serveProc = Start-Process -FilePath "node" -ArgumentList @("serve_spa_node.cjs", "--host", "127.0.0.1", "--port", "$port", "--dir", "dist") -WorkingDirectory $frontendDir -WindowStyle Hidden -RedirectStandardOutput $serveOut -RedirectStandardError $serveErr -PassThru

if (-not (Wait-HttpReady -Url $baseUrl -Seconds 25)) {
    Write-Host "Node SPA server did not become ready."
    if (Test-Path $serveErr) { Get-Content $serveErr -Tail 100 }
    exit 1
}

Write-Host "Frontend SPA server ready at $baseUrl (PID $($serveProc.Id))."

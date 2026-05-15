$ErrorActionPreference = "Stop"

$frontendDir = Join-Path $PSScriptRoot "frontend"
$port = if ($env:MASTER_ADMIN_FRONTEND_PORT) { [int]$env:MASTER_ADMIN_FRONTEND_PORT } else { 5014 }

$devOut = Join-Path $frontendDir ".ma-frontend.out.log"
$devErr = Join-Path $frontendDir ".ma-frontend.err.log"
$buildOut = Join-Path $frontendDir ".ma-build.out.log"
$buildErr = Join-Path $frontendDir ".ma-build.err.log"
$serveOut = Join-Path $frontendDir ".ma-serve.out.log"
$serveErr = Join-Path $frontendDir ".ma-serve.err.log"

function Invoke-Http {
    param([string]$Url)
    try {
        return Invoke-WebRequest -UseBasicParsing -Uri $Url -TimeoutSec 5
    }
    catch {
        return $null
    }
}

function Get-PortPids {
    param([int]$TargetPort)
    $pids = @()
    try {
        $conns = Get-NetTCPConnection -LocalPort $TargetPort -State Listen -ErrorAction Stop
        foreach ($c in $conns) {
            if ($c.OwningProcess -and $c.OwningProcess -gt 0) {
                $pids += [int]$c.OwningProcess
            }
        }
    }
    catch {}

    if (-not $pids -or $pids.Count -eq 0) {
        try {
            $lines = netstat -ano -p tcp | Select-String -Pattern "LISTENING"
            foreach ($line in $lines) {
                $parts = ($line.ToString() -replace "\s+", " ").Trim().Split(" ")
                if ($parts.Count -ge 5) {
                    $local = $parts[1]
                    $pid = $parts[4]
                    if ($local -match ":(\d+)$" -and [int]$matches[1] -eq $TargetPort) {
                        $pids += [int]$pid
                    }
                }
            }
        }
        catch {}
    }
    return @($pids | Select-Object -Unique)
}

function Get-ProcessCommandLine {
    param([int]$Pid)
    try {
        return [string](Get-CimInstance Win32_Process -Filter "ProcessId=$Pid" -ErrorAction Stop).CommandLine
    }
    catch {
        return ""
    }
}

function Test-IsMasterAdminFrontendProcess {
    param([int]$Pid)
    try {
        $proc = Get-Process -Id $Pid -ErrorAction Stop
    }
    catch {
        return $false
    }
    if ($proc.ProcessName -notin @("node", "npm")) {
        return $false
    }
    $cmd = (Get-ProcessCommandLine -Pid $Pid).ToLowerInvariant()
    return (
        $cmd.Contains("master_admin\frontend") -or
        $cmd.Contains("master_admin/frontend") -or
        $cmd.Contains("vite") -or
        $cmd.Contains("serve_spa_node.cjs")
    )
}

function Stop-OldMasterAdminFrontendOnPort {
    param([int]$TargetPort)
    $pids = Get-PortPids -TargetPort $TargetPort
    foreach ($pidValue in $pids) {
        if (Test-IsMasterAdminFrontendProcess -Pid $pidValue) {
            Stop-Process -Id $pidValue -Force -ErrorAction SilentlyContinue
            Start-Sleep -Milliseconds 400
        }
    }
}

function Test-PortFree {
    param([int]$TargetPort)
    $pids = Get-PortPids -TargetPort $TargetPort
    return $pids.Count -eq 0
}

function Wait-HttpReady {
    param([string]$Url, [int]$Seconds = 30)
    for ($i = 0; $i -lt $Seconds; $i++) {
        Start-Sleep -Seconds 1
        $resp = Invoke-Http -Url $Url
        if ($resp -and $resp.StatusCode -eq 200) {
            return $true
        }
    }
    return $false
}

function Test-IsMasterAdminFrontendUrl {
    param([string]$Url)
    $resp = Invoke-Http -Url $Url
    if (-not $resp) { return $false }
    if ($resp.Content -match "Master Admin|master-admin|Edox Master Admin") { return $true }
    return $false
}

function Ensure-FrontendDeps {
    param([string]$Dir)
    $nodeModules = Join-Path $Dir "node_modules"
    if (-not (Test-Path $nodeModules)) {
        Write-Host "Installing frontend dependencies..."
        & npm.cmd install
        if ($LASTEXITCODE -ne 0) { throw "npm install failed" }
    }
}

function Repair-EsbuildIfNeeded {
    param([string]$Dir)
    Write-Host "Diagnosing esbuild..."
    & node -v
    & npm.cmd -v
    & npm.cmd ls esbuild
    & npm.cmd exec esbuild -- --version
    if ($LASTEXITCODE -eq 0) { return }

    $esbuildExe = Join-Path $Dir "node_modules\esbuild\esbuild.exe"
    if (Test-Path $esbuildExe) {
        try { Unblock-File -LiteralPath $esbuildExe -ErrorAction SilentlyContinue } catch {}
    }

    Write-Host "Reinstalling frontend dependencies for esbuild repair..."
    & npm.cmd install
    if ($LASTEXITCODE -ne 0) { throw "npm install failed during esbuild repair" }

    & npm.cmd exec esbuild -- --version
    if ($LASTEXITCODE -ne 0) { throw "esbuild still unavailable after reinstall" }
}

if (-not (Test-Path $frontendDir)) {
    throw "Master Admin frontend folder missing: $frontendDir"
}

Set-Location $frontendDir

# If default/env port is already serving Master Admin, reuse it.
$baseUrl = "http://127.0.0.1:$port"
if (Test-IsMasterAdminFrontendUrl -Url "$baseUrl/master-admin/login") {
    Write-Host "Master Admin frontend is already running on port $port."
    exit 0
}

# If the target port has stale Master Admin process, stop only that one.
$initialPids = Get-PortPids -TargetPort $port
if ($initialPids.Count -gt 0) {
    Stop-OldMasterAdminFrontendOnPort -TargetPort $port
}

# If port is still occupied (non-Master-Admin process), auto-select next safe port.
$selectedPort = $port
if (-not (Test-PortFree -TargetPort $selectedPort)) {
    $found = $false
    for ($candidate = ($port + 1); $candidate -le ($port + 20); $candidate++) {
        if (Test-PortFree -TargetPort $candidate) {
            $selectedPort = $candidate
            $found = $true
            break
        }
    }
    if (-not $found) {
        Write-Host "No safe free port found in range $($port + 1)-$($port + 20)."
        exit 1
    }
}

$baseUrl = "http://127.0.0.1:$selectedPort"
Write-Host "Using Master Admin frontend port: $selectedPort"

Ensure-FrontendDeps -Dir $frontendDir

if (Test-Path $devOut) { Clear-Content -LiteralPath $devOut -ErrorAction SilentlyContinue }
if (Test-Path $devErr) { Clear-Content -LiteralPath $devErr -ErrorAction SilentlyContinue }

Write-Host "Starting frontend dev server on port $selectedPort..."
$devProc = Start-Process -FilePath "npm.cmd" -ArgumentList @("run", "dev", "--", "--host", "127.0.0.1", "--port", "$selectedPort", "--strictPort") -WorkingDirectory $frontendDir -WindowStyle Hidden -RedirectStandardOutput $devOut -RedirectStandardError $devErr -PassThru

if (Wait-HttpReady -Url $baseUrl -Seconds 30) {
    Write-Host "Frontend dev server is ready at $baseUrl (PID $($devProc.Id))."
    exit 0
}

$devErrText = if (Test-Path $devErr) { (Get-Content -LiteralPath $devErr -Tail 100) -join "`n" } else { "" }
if ($devErrText -match "spawn\s+EPERM|esbuild") {
    try {
        if (-not $devProc.HasExited) { Stop-Process -Id $devProc.Id -Force -ErrorAction SilentlyContinue }
    } catch {}
    Repair-EsbuildIfNeeded -Dir $frontendDir
    Write-Host "Retrying frontend dev server after esbuild repair..."
    $devProc = Start-Process -FilePath "npm.cmd" -ArgumentList @("run", "dev", "--", "--host", "127.0.0.1", "--port", "$selectedPort", "--strictPort") -WorkingDirectory $frontendDir -WindowStyle Hidden -RedirectStandardOutput $devOut -RedirectStandardError $devErr -PassThru
    if (Wait-HttpReady -Url $baseUrl -Seconds 30) {
        Write-Host "Frontend dev server is ready at $baseUrl (PID $($devProc.Id))."
        exit 0
    }
}

try {
    if (-not $devProc.HasExited) { Stop-Process -Id $devProc.Id -Force -ErrorAction SilentlyContinue }
}
catch {}

Write-Host "Dev server failed; trying build..."
if (Test-Path $buildOut) { Clear-Content -LiteralPath $buildOut -ErrorAction SilentlyContinue }
if (Test-Path $buildErr) { Clear-Content -LiteralPath $buildErr -ErrorAction SilentlyContinue }

$buildProc = Start-Process -FilePath "npm.cmd" -ArgumentList @("run", "build") -WorkingDirectory $frontendDir -WindowStyle Hidden -RedirectStandardOutput $buildOut -RedirectStandardError $buildErr -PassThru -Wait
if ($buildProc.ExitCode -ne 0) {
    Write-Host "Build failed; recent stderr:"
    if (Test-Path $buildErr) { Get-Content -LiteralPath $buildErr -Tail 100 }
    exit 1
}

Write-Host "Build succeeded. Starting Node SPA fallback server..."
Stop-OldMasterAdminFrontendOnPort -TargetPort $selectedPort
if (Test-Path $serveOut) { Clear-Content -LiteralPath $serveOut -ErrorAction SilentlyContinue }
if (Test-Path $serveErr) { Clear-Content -LiteralPath $serveErr -ErrorAction SilentlyContinue }

$serveProc = Start-Process -FilePath "node" -ArgumentList @("serve_spa_node.cjs", "--host", "127.0.0.1", "--port", "$selectedPort", "--dir", "dist") -WorkingDirectory $frontendDir -WindowStyle Hidden -RedirectStandardOutput $serveOut -RedirectStandardError $serveErr -PassThru
if (-not (Wait-HttpReady -Url $baseUrl -Seconds 30)) {
    Write-Host "Node SPA fallback failed; recent stderr:"
    if (Test-Path $serveErr) { Get-Content -LiteralPath $serveErr -Tail 100 }
    exit 1
}

Write-Host "Frontend SPA server is ready at $baseUrl (PID $($serveProc.Id))."

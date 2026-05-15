$ErrorActionPreference = "Stop"

$port = if ($env:MASTER_ADMIN_FRONTEND_PORT) { [int]$env:MASTER_ADMIN_FRONTEND_PORT } else { 5014 }

function Get-PortPids {
    param([int]$TargetPort)
    $pids = @()
    $conns = Get-NetTCPConnection -LocalPort $TargetPort -State Listen -ErrorAction SilentlyContinue
    foreach ($c in $conns) {
        if ($c.OwningProcess -and $c.OwningProcess -gt 0) {
            $pids += [int]$c.OwningProcess
        }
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

$pids = Get-PortPids -TargetPort $port
foreach ($pidValue in $pids) {
    if (Test-IsMasterAdminFrontendProcess -Pid $pidValue) {
        Stop-Process -Id $pidValue -Force -ErrorAction SilentlyContinue
        Write-Host "Stopped Master Admin frontend PID $pidValue on port $port."
    }
}

Start-Sleep -Milliseconds 600
$remaining = Get-PortPids -TargetPort $port
if ($remaining.Count -eq 0) {
    Write-Host "Port $port is free."
    exit 0
}

$unsafe = @()
foreach ($pidValue in $remaining) {
    if (Test-IsMasterAdminFrontendProcess -Pid $pidValue) {
        $unsafe += $pidValue
    }
}
if ($unsafe.Count -gt 0) {
    throw "Port $port still occupied by Master Admin frontend-related PID(s): $($unsafe -join ', ')"
}

Write-Host "Port $port is occupied by non-Master-Admin process(es); left untouched: $($remaining -join ', ')"

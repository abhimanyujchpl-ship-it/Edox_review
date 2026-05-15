$ErrorActionPreference = "Stop"

$port = if ($env:MASTER_ADMIN_BACKEND_PORT) { [int]$env:MASTER_ADMIN_BACKEND_PORT } else { 8017 }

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

function Test-IsMasterAdminBackendProcess {
    param([int]$Pid)
    try {
        $proc = Get-Process -Id $Pid -ErrorAction Stop
    }
    catch {
        return $false
    }
    if ($proc.ProcessName -notin @("python", "python3", "py", "uvicorn")) {
        return $false
    }
    $cmd = (Get-ProcessCommandLine -Pid $Pid).ToLowerInvariant()
    return (
        $cmd.Contains("master_admin\backend") -or
        $cmd.Contains("master_admin/backend") -or
        $cmd.Contains("app.main:app") -or
        $cmd.Contains("uvicorn")
    )
}

$pids = Get-PortPids -TargetPort $port
foreach ($pidValue in $pids) {
    if (Test-IsMasterAdminBackendProcess -Pid $pidValue) {
        Stop-Process -Id $pidValue -Force -ErrorAction SilentlyContinue
        Write-Host "Stopped Master Admin backend PID $pidValue on port $port."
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
    if (Test-IsMasterAdminBackendProcess -Pid $pidValue) {
        $unsafe += $pidValue
    }
}
if ($unsafe.Count -gt 0) {
    throw "Port $port still occupied by Master Admin backend-related PID(s): $($unsafe -join ', ')"
}

Write-Host "Port $port is occupied by non-Master-Admin process(es); left untouched: $($remaining -join ', ')"

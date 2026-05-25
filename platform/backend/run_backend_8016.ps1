$ErrorActionPreference = "Stop"

function Get-ListenerPids([int]$Port) {
    try {
        $connections = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction Stop
        return @($connections | Select-Object -ExpandProperty OwningProcess -Unique)
    }
    catch {
        $lines = netstat -ano | findstr ":$Port"
        $pids = @()
        foreach ($line in $lines) {
            $parts = ($line -replace "^\s+", "") -split "\s+"
            if ($parts.Length -ge 5 -and $parts[1] -match ":$Port$" -and $parts[3] -eq "LISTENING") {
                $pids += $parts[4]
            }
        }
        return @($pids | Where-Object { $_ -match "^\d+$" } | Select-Object -Unique)
    }
}

$listenerPids = Get-ListenerPids -Port 8016
foreach ($pidValue in $listenerPids) {
    if ([int]$pidValue -gt 0) {
        Write-Host "Stopping process on port 8016: PID $pidValue"
        Stop-Process -Id ([int]$pidValue) -Force -ErrorAction SilentlyContinue
    }
}

Start-Sleep -Milliseconds 800
Write-Host "Starting backend on http://0.0.0.0:8016"
$reloadArgs = @()
if (($env:EDOX_BACKEND_RELOAD -eq "1") -or ($env:EDOX_BACKEND_RELOAD -eq "true")) {
    $reloadArgs += "--reload"
    Write-Host "Backend auto-reload enabled by EDOX_BACKEND_RELOAD. TRACES Playwright may fail on Windows reload mode."
} else {
    Write-Host "Backend auto-reload disabled. Set EDOX_BACKEND_RELOAD=1 to enable it."
}
python -m uvicorn app.main:app @reloadArgs --host 0.0.0.0 --port 8016

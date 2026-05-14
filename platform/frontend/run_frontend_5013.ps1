$port = 5013

function Get-ListeningPids {
  try {
    $connections = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction Stop
    return @($connections | Select-Object -ExpandProperty OwningProcess -Unique)
  } catch {
    $pids = @()
    $lines = netstat -ano | Select-String ":$port"
    foreach ($match in $lines) {
      $line = ($match.ToString() -replace "\s+", " ").Trim()
      if ($line -match "^TCP 127\.0\.0\.1:$port .* LISTENING (\d+)$") {
        $pids += [int]$Matches[1]
      } elseif ($line -match "^TCP 0\.0\.0\.0:$port .* LISTENING (\d+)$") {
        $pids += [int]$Matches[1]
      }
    }
    return @($pids | Select-Object -Unique)
  }
}

$listeningPids = Get-ListeningPids
foreach ($listenerPid in $listeningPids) {
  if ($listenerPid -gt 0) {
    Write-Host "Stopping process on port $port (PID $listenerPid)..."
    Stop-Process -Id $listenerPid -Force
    Start-Sleep -Milliseconds 400
  }
}

$vite = Join-Path $PSScriptRoot "node_modules\.bin\vite.cmd"
if (-not (Test-Path $vite)) {
  throw "Vite executable not found at $vite"
}

Write-Host "Starting frontend on http://127.0.0.1:$port ..."
& $vite --host 127.0.0.1 --port $port --strictPort

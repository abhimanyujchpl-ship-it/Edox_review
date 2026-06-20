param(
  [int]$Port = 5513,
  [string]$ApiTarget = ""
)

$port = $Port
if ([string]::IsNullOrWhiteSpace($ApiTarget)) {
  $ApiTarget = if ([string]::IsNullOrWhiteSpace($env:VITE_PLATFORM_API_PROXY_TARGET)) {
    "http://127.0.0.1:8126"
  } else {
    $env:VITE_PLATFORM_API_PROXY_TARGET
  }
}
$env:VITE_PLATFORM_API_PROXY_TARGET = $ApiTarget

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
  Write-Host "Vite executable missing. Installing frontend dependencies with npm.cmd install..."
  Push-Location $PSScriptRoot
  try {
    & npm.cmd install
    if ($LASTEXITCODE -ne 0) {
      throw "npm.cmd install failed with exit code $LASTEXITCODE"
    }
  } finally {
    Pop-Location
  }
}

if (-not (Test-Path $vite)) {
  throw "Vite executable not found at $vite after dependency install."
}

Set-Location -LiteralPath $PSScriptRoot
Write-Host "Starting frontend on http://127.0.0.1:$port ..."
Write-Host "Proxying /api to $ApiTarget"
& $vite --host 127.0.0.1 --port $port --strictPort

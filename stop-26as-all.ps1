$ErrorActionPreference = 'SilentlyContinue'

function Stop-PortIfListening {
  param([int]$Port)
  $items = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
  if ($items) {
    $pids = $items | Select-Object -ExpandProperty OwningProcess -Unique
    foreach ($pid in $pids) {
      try { Stop-Process -Id $pid -Force -ErrorAction Stop } catch {}
    }
  }
}

$root = $PSScriptRoot

# Stop platform/TDS/GST via existing script
powershell -ExecutionPolicy Bypass -File (Join-Path $root 'stop-backends.ps1')

# Stop stale legacy 26AS sidecar + platform frontend listeners.
Stop-PortIfListening -Port 3310
Stop-PortIfListening -Port 5513

Write-Host '26AS platform workflow services stopped.'

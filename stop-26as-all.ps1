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

# Stop 26AS backend + platform frontend listeners
Stop-PortIfListening -Port 3210
Stop-PortIfListening -Port 5013

Write-Host 'All 26AS-related services stopped.'

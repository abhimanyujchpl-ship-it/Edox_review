param(
  [switch]$StopExisting = $true
)

$ErrorActionPreference = 'Stop'

function Get-PidsByPort {
  param([int]$Port)

  $connections = Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue |
    Where-Object { $_.LocalPort -eq $Port }

  if ($connections) {
    return ($connections | Select-Object -ExpandProperty OwningProcess -Unique)
  }

  $pids = @()
  $lines = netstat -ano -p tcp | Select-String "LISTENING"
  foreach ($line in $lines) {
    $parts = ($line.ToString().Trim() -split "\s+")
    if ($parts.Length -lt 5) { continue }
    if ($parts[1] -like "*:$Port") {
      $parsedPid = 0
      if ([int]::TryParse($parts[4], [ref]$parsedPid)) {
        $pids += $parsedPid
      }
    }
  }

  return ($pids | Select-Object -Unique)
}

function Stop-PortIfListening {
  param([int]$Port)
  $pids = @(Get-PidsByPort -Port $Port)
  foreach ($procId in $pids) {
    try { Stop-Process -Id $procId -Force -ErrorAction Stop } catch {}
  }
}

function Wait-ForPortFree {
  param(
    [int]$Port,
    [int]$TimeoutSeconds = 15
  )

  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  while ((Get-Date) -lt $deadline) {
    if (@(Get-PidsByPort -Port $Port).Count -eq 0) {
      return
    }
    Start-Sleep -Milliseconds 500
  }

  throw "Port $Port is still in use after $TimeoutSeconds seconds."
}

$root = $PSScriptRoot
$frontendDir = Join-Path $root 'platform\frontend'

if ($StopExisting) {
  Stop-PortIfListening -Port 3310
  Stop-PortIfListening -Port 5513
  Wait-ForPortFree -Port 3310
  Wait-ForPortFree -Port 5513
}

# 26AS is now served by platform/backend. This wrapper is kept for the old
# workflow name, but it no longer starts module/compliance_26AS/backend.
powershell -ExecutionPolicy Bypass -File (Join-Path $root 'start-backends.ps1')

# Start platform frontend in current terminal (keeps terminal attached)
Wait-ForPortFree -Port 5513
Set-Location $frontendDir
npm.cmd run dev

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
$backendDir = Join-Path $root 'module\compliance_26AS\backend'
$frontendDir = Join-Path $root 'platform\frontend'

if ($StopExisting) {
  Stop-PortIfListening -Port 3210
  Stop-PortIfListening -Port 5013
  Wait-ForPortFree -Port 3210
  Wait-ForPortFree -Port 5013
}

# Start platform/TDS/GST backends (26AS is started explicitly below).
powershell -ExecutionPolicy Bypass -File (Join-Path $root 'start-backends.ps1') -StartCompliance26As $false

# Start 26AS backend in background
Start-Process -FilePath 'npm.cmd' -ArgumentList @('run', 'dev') -WorkingDirectory $backendDir -WindowStyle Hidden

# Start platform frontend in current terminal (keeps terminal attached)
Wait-ForPortFree -Port 5013
Set-Location $frontendDir
npm.cmd run dev

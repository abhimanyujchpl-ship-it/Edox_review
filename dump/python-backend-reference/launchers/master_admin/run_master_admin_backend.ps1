$ErrorActionPreference = "Stop"

$backendPort = 8117
$backendDir = Join-Path $PSScriptRoot "backend"
$out = Join-Path $backendDir ".ma-backend.out.log"
$err = Join-Path $backendDir ".ma-backend.err.log"
$maxRuntimeSeconds = 60
$scriptStart = Get-Date

function Ensure-WithinRuntime {
  $elapsed = ((Get-Date) - $scriptStart).TotalSeconds
  if ($elapsed -gt $maxRuntimeSeconds) {
    Write-Host "CHECKPOINT: runtime guard exceeded 60s"
    Write-Host "MASTER_ADMIN_BACKEND_START_TIMEOUT"
    exit 1
  }
}

function Invoke-CommandWithTimeout {
  param(
    [string]$FilePath,
    [string[]]$Arguments,
    [int]$TimeoutSeconds = 8,
    [string]$WorkingDirectory = $PWD
  )

  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $FilePath
  $psi.Arguments = ($Arguments | ForEach-Object {
    if ($_ -match '[\s"]') {
      '"' + ($_ -replace '"', '\"') + '"'
    } else {
      $_
    }
  }) -join " "
  $psi.WorkingDirectory = $WorkingDirectory
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  $psi.UseShellExecute = $false
  $psi.CreateNoWindow = $true

  $p = New-Object System.Diagnostics.Process
  $p.StartInfo = $psi

  try {
    [void]$p.Start()
    if (-not $p.WaitForExit($TimeoutSeconds * 1000)) {
      try { $p.Kill() } catch {}
      return $false
    }
    return $p.ExitCode -eq 0
  } catch {
    return $false
  }
}

function Test-BackendHealth {
  Ensure-WithinRuntime
  try {
    $res = Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1:$backendPort/health" -TimeoutSec 3
    return $res.StatusCode -eq 200
  } catch {
    return $false
  }
}

function Get-PortOwningPids {
  param([int]$Port)
  $pids = @()

  try {
    $conns = Get-NetTCPConnection -LocalPort $Port -ErrorAction Stop
    if ($conns) {
      $pids += $conns | Select-Object -ExpandProperty OwningProcess -Unique
    }
  } catch {}

  if (-not $pids -or $pids.Count -eq 0) {
    try {
      $lines = netstat -ano -p tcp | Select-String -Pattern "LISTENING"
      foreach ($line in $lines) {
        $parts = ($line.ToString() -replace "\s+", " ").Trim().Split(" ")
        if ($parts.Count -ge 5) {
          $local = $parts[1]
          $pid = $parts[4]
          if ($local -match ":(\d+)$" -and [int]$matches[1] -eq $Port) {
            $pids += [int]$pid
          }
        }
      }
    } catch {}
  }

  return @($pids | Select-Object -Unique)
}

function Get-ProcessCommandLine {
  param([int]$ProcessIdValue)
  try {
    $proc = Get-CimInstance Win32_Process -Filter "ProcessId=$ProcessIdValue" -ErrorAction Stop
    return [string]$proc.CommandLine
  } catch {
    return ""
  }
}

function Test-IsMasterAdminBackendProcess {
  param([int]$ProcessIdValue)
  try {
    $proc = Get-Process -Id $ProcessIdValue -ErrorAction Stop
  } catch {
    return $false
  }

  if ($proc.ProcessName -notin @("python", "python3", "py", "uvicorn")) {
    return $false
  }

  $cmd = (Get-ProcessCommandLine -ProcessIdValue $ProcessIdValue).ToLowerInvariant()
  if (-not $cmd) { return $false }

  return (
    ($cmd.Contains("master_admin") -or $cmd.Contains("master-admin")) -and
    ($cmd.Contains("uvicorn") -or $cmd.Contains("app.main:app")) -and
    ($cmd.Contains("8117") -or $cmd.Contains("--port 8117"))
  )
}

Write-Host "CHECKPOINT: Checking existing health"
if (Test-BackendHealth) {
  Write-Host "Master Admin backend already running on http://127.0.0.1:$backendPort"
  exit 0
}

Write-Host "CHECKPOINT: Resolving Python"
$pythonExe = $null
$pythonMode = $null
$candidates = @()

if ($env:MASTER_ADMIN_PYTHON_PATH) {
  $candidates += $env:MASTER_ADMIN_PYTHON_PATH
}

$candidates += @(
  (Join-Path $backendDir ".venv\Scripts\python.exe"),
  (Join-Path $backendDir "venv\Scripts\python.exe"),
  "py",
  "python"
)

foreach ($candidate in $candidates) {
  Ensure-WithinRuntime
  Write-Host "CHECKPOINT: Testing Python candidate $candidate"

  if ($candidate -eq "py") {
    $ok = Invoke-CommandWithTimeout -FilePath "py" -Arguments @("-3", "-m", "uvicorn", "--version") -TimeoutSeconds 8 -WorkingDirectory $backendDir
    if ($ok) {
      $pythonExe = "py"
      $pythonMode = "py"
      break
    }
    continue
  }

  if ($candidate -eq "python") {
    $ok = Invoke-CommandWithTimeout -FilePath "python" -Arguments @("-m", "uvicorn", "--version") -TimeoutSeconds 8 -WorkingDirectory $backendDir
    if ($ok) {
      $pythonExe = "python"
      $pythonMode = "python"
      break
    }
    continue
  }

  if (Test-Path $candidate) {
    $ok = Invoke-CommandWithTimeout -FilePath $candidate -Arguments @("-m", "uvicorn", "--version") -TimeoutSeconds 8 -WorkingDirectory $backendDir
    if ($ok) {
      $pythonExe = $candidate
      $pythonMode = "path"
      break
    }
  }
}

if (-not $pythonExe) {
  Write-Host "No working Python executable with uvicorn found."
  exit 1
}

Write-Host "CHECKPOINT: Checking port $backendPort"
$pids = Get-PortOwningPids -Port $backendPort
foreach ($processId in $pids) {
  Ensure-WithinRuntime
  if (Test-IsMasterAdminBackendProcess -ProcessIdValue $processId) {
    Write-Host "Stopping stale Master Admin backend process $processId"
    Stop-Process -Id $processId -Force -ErrorAction SilentlyContinue
  } else {
    Write-Host "Port $backendPort is occupied by non-Master-Admin process. Not killing PID $processId."
  }
}

Start-Sleep -Seconds 1

$remaining = Get-PortOwningPids -Port $backendPort
if ($remaining.Count -gt 0) {
  Write-Host "Port $backendPort is still occupied by non-Master-Admin process(es): $($remaining -join ', ')"
  exit 1
}

if (Test-Path $out) { Remove-Item -LiteralPath $out -Force -ErrorAction SilentlyContinue }
if (Test-Path $err) { Remove-Item -LiteralPath $err -Force -ErrorAction SilentlyContinue }

if ($pythonMode -eq "py") {
  $argsList = @("-3", "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", "$backendPort", "--app-dir", ".", "--log-level", "info")
} else {
  $argsList = @("-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", "$backendPort", "--app-dir", ".", "--log-level", "info")
}

Write-Host "CHECKPOINT: Starting backend process"
Start-Process `
  -FilePath $pythonExe `
  -ArgumentList $argsList `
  -WorkingDirectory $backendDir `
  -RedirectStandardOutput $out `
  -RedirectStandardError $err `
  -WindowStyle Hidden

Write-Host "CHECKPOINT: Polling health"
$ok = $false
for ($i = 0; $i -lt 30; $i++) {
  Ensure-WithinRuntime
  Start-Sleep -Seconds 1
  if (Test-BackendHealth) {
    $ok = $true
    break
  }
}

if (-not $ok) {
  Write-Host "MASTER_ADMIN_BACKEND_NOT_READY"
  if (Test-Path $err) { Get-Content -LiteralPath $err -Tail 100 }
  if (Test-Path $out) { Get-Content -LiteralPath $out -Tail 100 }
  exit 1
}

Write-Host "CHECKPOINT: Done"
Write-Host "Master Admin backend is running on http://127.0.0.1:$backendPort"
exit 0

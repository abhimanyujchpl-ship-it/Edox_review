$ErrorActionPreference = "Stop"

function Resolve-PythonExe {
  if ($env:TDS_PYTHON_EXE -and (Test-Path $env:TDS_PYTHON_EXE)) {
    return $env:TDS_PYTHON_EXE
  }

  $candidates = @(
    "C:\Users\jchpl\AppData\Local\Programs\Python\Python312\python.exe",
    "C:\Users\jchpl\AppData\Local\Programs\Python\Python311\python.exe",
    "C:\Python312\python.exe",
    "C:\Python311\python.exe"
  )

  foreach ($exe in $candidates) {
    if (Test-Path $exe) {
      return $exe
    }
  }

  try {
    $py = (Get-Command py -ErrorAction Stop).Source
    if ($py) { return $py }
  } catch {}

  try {
    $python = (Get-Command python -ErrorAction Stop).Source
    if ($python) { return $python }
  } catch {}

  throw "Python runtime not found. Install Python or set TDS_PYTHON_EXE to python.exe path."
}

$pythonExe = Resolve-PythonExe
$hostAddress = if ($env:TDS_AI_HOST) { $env:TDS_AI_HOST } else { "127.0.0.1" }
$primaryPort = if ($env:TDS_AI_PORT) { [int]$env:TDS_AI_PORT } else { 8001 }
$candidatePorts = @($primaryPort, 8002, 8011, 8101)
$allowReload = ($env:TDS_AI_RELOAD -eq "true")

function Invoke-Uvicorn([string]$python, [string]$bindAddress, [int]$port, [bool]$useReload) {
  $reloadArgs = @()
  if ($useReload) {
    $reloadArgs = @("--reload")
  }
  if ($python.ToLower().EndsWith("py.exe")) {
    & $python -3.12 -m uvicorn app.main:app --host $bindAddress --port $port @reloadArgs
  } else {
    & $python -m uvicorn app.main:app --host $bindAddress --port $port @reloadArgs
  }
  if ($LASTEXITCODE -ne 0) {
    throw "uvicorn exited with code $LASTEXITCODE"
  }
}

Push-Location $PSScriptRoot
try {
  $started = $false
  foreach ($port in $candidatePorts) {
    $reloadModes = if ($allowReload) { @($true, $false) } else { @($false) }
    foreach ($useReload in $reloadModes) {
      try {
        $mode = if ($useReload) { "reload" } else { "no-reload" }
        Write-Host "Starting AI service at http://$hostAddress`:$port ($mode) ..."
        Invoke-Uvicorn -python $pythonExe -bindAddress $hostAddress -port $port -useReload $useReload
        $started = $true
        break
      } catch {
        $message = $_.Exception.Message
        if (
          $message -match "WinError 10013" -or
          $message -match "WinError 10048" -or
          $message -match "address already in use" -or
          $message -match "uvicorn exited with code"
        ) {
          Write-Warning "Port $port/$mode unavailable ($message). Trying next option..."
          continue
        }
        throw
      }
    }
    if ($started) {
      break
    }
  }

  if (-not $started) {
    throw "Unable to start AI service. Tried ports: $($candidatePorts -join ', '). Set TDS_AI_PORT and retry."
  }
} finally {
  Pop-Location
}

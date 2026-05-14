$ErrorActionPreference = "Stop"

$backendScript = Join-Path $PSScriptRoot "backend\start_backend.ps1"
if (-not (Test-Path $backendScript)) {
    throw "Backend start script not found: $backendScript"
}

powershell -ExecutionPolicy Bypass -File $backendScript

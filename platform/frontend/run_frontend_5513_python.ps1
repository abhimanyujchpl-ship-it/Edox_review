$ErrorActionPreference = "Stop"

$script = Join-Path $PSScriptRoot "run_frontend_5513.ps1"
& $script -Port 5513 -ApiTarget "http://127.0.0.1:8116"
exit $LASTEXITCODE

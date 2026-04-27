param(
  [string]$PythonExe = "python"
)

$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

& $PythonExe -m pip install -r requirements.txt
& $PythonExe -m pip install pyinstaller

if (Test-Path dist) { Remove-Item dist -Recurse -Force }
if (Test-Path build) { Remove-Item build -Recurse -Force }
if (Test-Path TallyCollector.spec) { Remove-Item TallyCollector.spec -Force }

& $PythonExe -m PyInstaller --noconfirm --onefile --windowed --runtime-tmpdir "$env:LOCALAPPDATA\\TallyCollector\\runtime" --name TallyCollector collector_agent.py

Write-Host "Built: $PSScriptRoot\dist\TallyCollector.exe"

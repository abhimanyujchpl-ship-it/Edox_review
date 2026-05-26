@echo off
setlocal
cd /d %~dp0
if "%AGENT_SHARED_TOKEN%"=="" set AGENT_SHARED_TOKEN=change-me-agent-token
if exist .\dist\TallyCollectorV2.exe (
  start "Tally Collector V2" .\dist\TallyCollectorV2.exe
) else (
  powershell -ExecutionPolicy Bypass -File .\build_installer.ps1
  if exist .\dist\TallyCollectorV2.exe start "Tally Collector V2" .\dist\TallyCollectorV2.exe
)
endlocal

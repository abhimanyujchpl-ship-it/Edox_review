@echo off
setlocal
cd /d %~dp0
if "%BACKEND_BASE_URL%"=="" set BACKEND_BASE_URL=http://127.0.0.1:8016/api
if "%TALLY_HOST%"=="" set TALLY_HOST=localhost
if "%TALLY_PORT%"=="" set TALLY_PORT=9000
if "%AGENT_SHARED_TOKEN%"=="" set AGENT_SHARED_TOKEN=change-me-agent-token
if exist .\dist\TallyCollector.exe (
  start "Tally Collector" .\dist\TallyCollector.exe
) else (
  powershell -ExecutionPolicy Bypass -File .\build_installer.ps1
  if exist .\dist\TallyCollector.exe start "Tally Collector" .\dist\TallyCollector.exe
)
endlocal



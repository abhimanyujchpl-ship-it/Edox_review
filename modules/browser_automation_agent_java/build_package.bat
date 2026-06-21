@echo off
setlocal
set "AGENT_ROOT=%~dp0"
powershell -ExecutionPolicy Bypass -File "%AGENT_ROOT%build_package.ps1" %*
if errorlevel 1 exit /b %errorlevel%

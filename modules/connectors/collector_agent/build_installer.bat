@echo off
setlocal
cd /d %~dp0
powershell -ExecutionPolicy Bypass -File .\build_installer.ps1
endlocal

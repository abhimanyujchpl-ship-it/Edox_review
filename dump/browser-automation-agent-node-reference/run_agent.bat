@echo off
setlocal

cd /d "%~dp0"

if exist ".\dist\EdoxBrowserAutomationAgent.exe" (
  start "Edox Browser Automation Agent" ".\dist\EdoxBrowserAutomationAgent.exe"
  goto :done
)

if not exist "node_modules" (
  echo Installing browser agent dependencies...
  call npm install
  if errorlevel 1 goto :failed
)

echo Ensuring Playwright Chromium is installed...
call npx playwright install chromium
if errorlevel 1 goto :failed

echo Starting Edox Browser Automation Agent...
call npm start -- %*
goto :done

:failed
echo Browser automation agent failed to start.
pause

:done
endlocal

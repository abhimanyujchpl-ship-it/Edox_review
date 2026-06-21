@echo off
setlocal
set "AGENT_ROOT=%~dp0"
set "REPO_ROOT=%AGENT_ROOT%..\.."
set "MAVEN_PATH=%REPO_ROOT%\.tmp\apache-maven-3.9.9\bin\mvn.cmd"

cd /d "%AGENT_ROOT%"
if exist "%MAVEN_PATH%" (
  call "%MAVEN_PATH%" -q compile
) else (
  call mvn -q compile
)
if errorlevel 1 exit /b %errorlevel%

java -cp "target\classes" com.jnb.edox.browseragent.BrowserAutomationAgentApplication %*

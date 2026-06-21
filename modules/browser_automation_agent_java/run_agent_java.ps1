$ErrorActionPreference = "Stop"

$agentRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$repoRoot = Resolve-Path (Join-Path $agentRoot "..\..")
$mavenPath = Join-Path $repoRoot ".tmp\apache-maven-3.9.9\bin\mvn.cmd"

Push-Location $agentRoot
try {
    if (Test-Path $mavenPath) {
        & $mavenPath -q compile
    } else {
        mvn -q compile
    }
    if ($LASTEXITCODE -ne 0) {
        exit $LASTEXITCODE
    }
    & java -cp "target\classes" com.jnb.edox.browseragent.BrowserAutomationAgentApplication @args
    if ($LASTEXITCODE -ne 0) {
        exit $LASTEXITCODE
    }
} finally {
    Pop-Location
}

$ErrorActionPreference = "Stop"

$agentRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$repoRoot = Resolve-Path (Join-Path $agentRoot "..\..")
$mavenPath = Join-Path $repoRoot ".tmp\apache-maven-3.9.9\bin\mvn.cmd"

Push-Location $agentRoot
try {
    $mavenArgs = @("-q", "compile", "exec:java")
    if ($args.Count -gt 0) {
        $mavenArgs += "-Dexec.args=$($args -join ' ')"
    }
    if (Test-Path $mavenPath) {
        & $mavenPath @mavenArgs
    } else {
        mvn @mavenArgs
    }
    if ($LASTEXITCODE -ne 0) {
        exit $LASTEXITCODE
    }
} finally {
    Pop-Location
}

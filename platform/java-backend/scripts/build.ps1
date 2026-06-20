param(
    [string[]] $MavenArgs = @("test")
)

$ErrorActionPreference = "Stop"

$scriptDir = $PSScriptRoot
$repoRoot = Split-Path -Parent (Split-Path -Parent (Split-Path -Parent $scriptDir))
$workspaceMaven = Join-Path $repoRoot ".tmp\apache-maven-3.9.9\bin\mvn.cmd"

if (Test-Path $workspaceMaven) {
    $maven = $workspaceMaven
} else {
    $mavenCommand = Get-Command mvn.cmd -ErrorAction SilentlyContinue
    if (-not $mavenCommand) {
        $mavenCommand = Get-Command mvn -ErrorAction SilentlyContinue
    }
    if (-not $mavenCommand) {
        throw "Maven is required to build platform/java-backend. Install Maven 3.9+ or use a workspace-local Maven binary."
    }
    $maven = $mavenCommand.Source
}

Push-Location (Split-Path -Parent $scriptDir)
try {
    & $maven @MavenArgs
    exit $LASTEXITCODE
} finally {
    Pop-Location
}

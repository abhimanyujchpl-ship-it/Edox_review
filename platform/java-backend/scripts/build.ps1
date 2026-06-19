param(
    [string[]] $MavenArgs = @("test")
)

$ErrorActionPreference = "Stop"

$mavenCommand = Get-Command mvn.cmd -ErrorAction SilentlyContinue
if (-not $mavenCommand) {
    $mavenCommand = Get-Command mvn -ErrorAction SilentlyContinue
}

if (-not $mavenCommand) {
    throw "Maven is required to build platform/java-backend. Install Maven 3.9+ or use a workspace-local Maven binary."
}

& $mavenCommand.Source @MavenArgs
exit $LASTEXITCODE

param(
    [switch]$SkipTests,
    [string]$OutputDirectory = ""
)

$ErrorActionPreference = "Stop"

$scriptDir = $PSScriptRoot
$javaBackendRoot = Split-Path -Parent $scriptDir
$repoRoot = Split-Path -Parent (Split-Path -Parent $javaBackendRoot)
$workspaceMaven = Join-Path $repoRoot ".tmp\apache-maven-3.9.9\bin\mvn.cmd"

if (Test-Path $workspaceMaven) {
    $maven = $workspaceMaven
} else {
    $mavenCommand = Get-Command mvn.cmd -ErrorAction SilentlyContinue
    if (-not $mavenCommand) {
        $mavenCommand = Get-Command mvn -ErrorAction SilentlyContinue
    }
    if (-not $mavenCommand) {
        throw "Maven is required. Expected workspace Maven at $workspaceMaven or mvn.cmd on PATH."
    }
    $maven = $mavenCommand.Source
}

$mavenArgs = @("clean", "package")
if ($SkipTests) {
    $mavenArgs += "-DskipTests"
}

Push-Location $javaBackendRoot
try {
    & $maven @mavenArgs
    if ($LASTEXITCODE -ne 0) {
        exit $LASTEXITCODE
    }

    $jar = Get-ChildItem -Path (Join-Path $javaBackendRoot "target") -Filter "*.jar" |
        Where-Object { $_.Name -notlike "original-*" } |
        Sort-Object LastWriteTime -Descending |
        Select-Object -First 1

    if (-not $jar) {
        throw "Packaged jar was not found under platform/java-backend/target."
    }

    if (-not [string]::IsNullOrWhiteSpace($OutputDirectory)) {
        if (-not (Test-Path $OutputDirectory)) {
            New-Item -ItemType Directory -Path $OutputDirectory | Out-Null
        }
        $target = Join-Path $OutputDirectory $jar.Name
        Copy-Item -LiteralPath $jar.FullName -Destination $target -Force
        Write-Host "Packaged Java backend jar copied to $target"
    } else {
        Write-Host "Packaged Java backend jar: $($jar.FullName)"
    }
} finally {
    Pop-Location
}

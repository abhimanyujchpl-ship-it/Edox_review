param(
  [string]$BaseUrl = "",
  [string]$Username = "",
  [string]$Password = "",
  [switch]$SkipBoundaryState,
  [switch]$RequireFlywayReady
)

$ErrorActionPreference = "Stop"

if ([string]::IsNullOrWhiteSpace($BaseUrl)) {
  $BaseUrl = if ([string]::IsNullOrWhiteSpace($env:PLAYWRIGHT_BASE_URL)) {
    "http://127.0.0.1:5513"
  } else {
    $env:PLAYWRIGHT_BASE_URL
  }
}

if ([string]::IsNullOrWhiteSpace($Username)) {
  $Username = if ([string]::IsNullOrWhiteSpace($env:PLAYWRIGHT_USERNAME)) { "sai" } else { $env:PLAYWRIGHT_USERNAME }
}

if ([string]::IsNullOrWhiteSpace($Password)) {
  $Password = $env:PLAYWRIGHT_PASSWORD
}

if ([string]::IsNullOrWhiteSpace($Password)) {
  throw "Password is required. Pass -Password or set PLAYWRIGHT_PASSWORD in the current shell."
}

function Join-Url([string]$Root, [string]$Path) {
  return $Root.TrimEnd("/") + "/" + $Path.TrimStart("/")
}

function Invoke-JsonCheck([string]$Url, [string]$Label) {
  try {
    $response = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 20
    if ($response.StatusCode -lt 200 -or $response.StatusCode -ge 300) {
      throw "$Label returned HTTP $($response.StatusCode)."
    }
    if ([string]::IsNullOrWhiteSpace($response.Content)) {
      return $null
    }
    return $response.Content | ConvertFrom-Json
  } catch {
    throw "$Label check failed at $Url. $($_.Exception.Message)"
  }
}

$health = Invoke-JsonCheck (Join-Url $BaseUrl "/api/java-backend/health") "Java health"
$readiness = Invoke-JsonCheck (Join-Url $BaseUrl "/api/java-backend/db-readiness") "Java DB readiness"

if ($null -ne $health -and $health.status -and [string]$health.status -notin @("ok", "UP", "ready")) {
  throw "Java health returned unexpected status: $($health.status)"
}

if ($RequireFlywayReady) {
  $flywayVersion = $readiness.flyway.currentVersion
  $flywayState = if ($readiness.flyway.currentState) { $readiness.flyway.currentState } else { $readiness.flyway.state }
  if ([string]::IsNullOrWhiteSpace([string]$flywayVersion) -or [string]$flywayState -ne "SUCCESS") {
    throw "RequireFlywayReady was set, but Flyway readiness is not SUCCESS. Version=$flywayVersion State=$flywayState"
  }
}

$env:PLAYWRIGHT_BASE_URL = $BaseUrl
$env:PLAYWRIGHT_USERNAME = $Username
$env:PLAYWRIGHT_PASSWORD = $Password

$specs = @(
  "tests/edox-jw-java-uat-data-entry.smoke.spec.ts"
)
if (-not $SkipBoundaryState) {
  $specs += "tests/edox-jw-java-uat-boundary-state.smoke.spec.ts"
  $specs += "tests/edox-jw-java-uat-sync-agent.smoke.spec.ts"
}
$specs += "tests/edox-jw-java-access-scope.smoke.spec.ts"

$npx = Join-Path $PSScriptRoot "node_modules\.bin\playwright.cmd"
if (-not (Test-Path -LiteralPath $npx)) {
  $npx = "npx.cmd"
}

Push-Location $PSScriptRoot
try {
  Write-Host "Running Java frontend UAT against $BaseUrl"
  Write-Host "Specs: $($specs -join ', ')"
  & $npx test @specs
  exit $LASTEXITCODE
} finally {
  Pop-Location
}

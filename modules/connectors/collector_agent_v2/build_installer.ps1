param(
  [ValidateSet("Release", "Debug")]
  [string]$Configuration = "Release",
  [string]$RuntimeIdentifier = "win-x64"
)

$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

$projectPath = Join-Path $PSScriptRoot "dotnet\TallyCollector.csproj"
if (-not (Test-Path $projectPath)) {
  throw "Collector project not found: $projectPath"
}

$repoRoot = Resolve-Path (Join-Path $PSScriptRoot "..\..\..")
$localDotnet = Join-Path $repoRoot ".runtime\dotnet\dotnet.exe"
$dotnetCli = if (Test-Path $localDotnet) { $localDotnet } else { "dotnet" }

if (-not $env:DOTNET_CLI_HOME) {
  $env:DOTNET_CLI_HOME = Join-Path $repoRoot ".runtime\dotnet-home"
}
if (-not $env:NUGET_PACKAGES) {
  $env:NUGET_PACKAGES = Join-Path $repoRoot ".runtime\nuget-packages"
}
$env:DOTNET_CLI_TELEMETRY_OPTOUT = "1"
if (-not $env:APPDATA -or $env:APPDATA -like "$env:USERPROFILE*") {
  $env:APPDATA = Join-Path $repoRoot ".runtime\appdata"
}
New-Item -ItemType Directory -Force -Path $env:DOTNET_CLI_HOME, $env:NUGET_PACKAGES, $env:APPDATA | Out-Null

$publishDir = Join-Path $PSScriptRoot ("dotnet\publish\" + $RuntimeIdentifier)
$distDir = Join-Path $PSScriptRoot "dist"
$exeName = "TallyCollectorV2.exe"

if (Test-Path $publishDir) { Remove-Item $publishDir -Recurse -Force }
if (Test-Path $distDir) { Remove-Item $distDir -Recurse -Force }
New-Item -ItemType Directory -Path $publishDir -Force | Out-Null
New-Item -ItemType Directory -Path $distDir -Force | Out-Null

& $dotnetCli publish $projectPath `
  -c $Configuration `
  -r $RuntimeIdentifier `
  --self-contained true `
  /p:PublishSingleFile=true `
  /p:IncludeNativeLibrariesForSelfExtract=true `
  /p:PublishTrimmed=false `
  -o $publishDir

$exePath = Join-Path $publishDir $exeName
if (-not (Test-Path $exePath)) {
  throw "Publish succeeded but executable not found at $exePath"
}

Copy-Item -LiteralPath $exePath -Destination (Join-Path $distDir $exeName) -Force
$pdbPath = Join-Path $publishDir "TallyCollectorV2.pdb"
if (Test-Path $pdbPath) {
  Copy-Item -LiteralPath $pdbPath -Destination (Join-Path $distDir "TallyCollectorV2.pdb") -Force
}

Write-Host "Built: $distDir\$exeName"

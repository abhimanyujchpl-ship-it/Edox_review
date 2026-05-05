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

$publishDir = Join-Path $PSScriptRoot ("dotnet\publish\" + $RuntimeIdentifier)
$distDir = Join-Path $PSScriptRoot "dist"

if (Test-Path $publishDir) { Remove-Item $publishDir -Recurse -Force }
if (Test-Path $distDir) { Remove-Item $distDir -Recurse -Force }
New-Item -ItemType Directory -Path $publishDir -Force | Out-Null
New-Item -ItemType Directory -Path $distDir -Force | Out-Null

dotnet publish $projectPath `
  -c $Configuration `
  -r $RuntimeIdentifier `
  --self-contained true `
  /p:PublishSingleFile=true `
  /p:IncludeNativeLibrariesForSelfExtract=true `
  /p:PublishTrimmed=false `
  -o $publishDir

$exePath = Join-Path $publishDir "TallyCollector.exe"
if (-not (Test-Path $exePath)) {
  throw "Publish succeeded but executable not found at $exePath"
}

Copy-Item -LiteralPath $exePath -Destination (Join-Path $distDir "TallyCollector.exe") -Force
$pdbPath = Join-Path $publishDir "TallyCollector.pdb"
if (Test-Path $pdbPath) {
  Copy-Item -LiteralPath $pdbPath -Destination (Join-Path $distDir "TallyCollector.pdb") -Force
}

Write-Host "Built: $distDir\TallyCollector.exe"

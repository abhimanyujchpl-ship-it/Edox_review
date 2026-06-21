param(
    [string]$AppVersion = "0.1.0",
    [switch]$SkipZip
)

$ErrorActionPreference = "Stop"

$agentRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$repoRoot = Resolve-Path (Join-Path $agentRoot "..\..")
$targetDir = Join-Path $agentRoot "target"
$inputDir = Join-Path $targetDir "jpackage-input"
$packageDir = Join-Path $targetDir "jpackage"
$distDir = Join-Path $targetDir "dist"
$appName = "EdoxBrowserAgent"
$mainJarName = "edox-browser-automation-agent-java-0.1.0-SNAPSHOT.jar"
$mainClass = "com.jnb.edox.browseragent.BrowserAutomationAgentApplication"
$mavenPath = Join-Path $repoRoot ".tmp\apache-maven-3.9.9\bin\mvn.cmd"

function Resolve-ToolPath {
    param(
        [string]$ToolName,
        [string]$ConfiguredPath
    )
    if ($ConfiguredPath -and (Test-Path $ConfiguredPath)) {
        return (Resolve-Path $ConfiguredPath).Path
    }
    $cmd = Get-Command $ToolName -ErrorAction SilentlyContinue
    if ($cmd) {
        return $cmd.Source
    }
    $jdkTool = Get-ChildItem "C:\Program Files\Java" -Recurse -Filter "$ToolName.exe" -ErrorAction SilentlyContinue |
        Sort-Object FullName -Descending |
        Select-Object -First 1
    if ($jdkTool) {
        return $jdkTool.FullName
    }
    throw "$ToolName was not found. Install a full JDK or set the tool path environment variable."
}

function Remove-DirectoryInside {
    param(
        [string]$DirectoryPath,
        [string]$AllowedParent
    )
    if (-not (Test-Path $DirectoryPath)) {
        return
    }
    $resolvedDirectory = (Resolve-Path $DirectoryPath).Path
    $resolvedParent = (Resolve-Path $AllowedParent).Path
    if (-not $resolvedDirectory.StartsWith($resolvedParent, [System.StringComparison]::OrdinalIgnoreCase)) {
        throw "Refusing to remove '$resolvedDirectory' because it is outside '$resolvedParent'."
    }
    Remove-Item -LiteralPath $resolvedDirectory -Recurse -Force
}

function Compress-WithRetry {
    param(
        [string]$SourcePath,
        [string]$DestinationPath
    )
    $attempts = 6
    for ($attempt = 1; $attempt -le $attempts; $attempt++) {
        try {
            Compress-Archive -Path $SourcePath -DestinationPath $DestinationPath -Force
            return
        } catch {
            if ($attempt -eq $attempts) {
                throw
            }
            Start-Sleep -Seconds 2
        }
    }
}

if (-not (Test-Path $mavenPath)) {
    $mavenPath = Resolve-ToolPath -ToolName "mvn" -ConfiguredPath $env:MAVEN_EXE
}
$jpackagePath = Resolve-ToolPath -ToolName "jpackage" -ConfiguredPath $env:JPACKAGE_EXE

New-Item -ItemType Directory -Force -Path $targetDir | Out-Null
Remove-DirectoryInside -DirectoryPath $inputDir -AllowedParent $targetDir
Remove-DirectoryInside -DirectoryPath $packageDir -AllowedParent $targetDir

Push-Location $agentRoot
try {
    & $mavenPath -q clean package "org.apache.maven.plugins:maven-dependency-plugin:3.8.1:copy-dependencies" "-DincludeScope=runtime" "-DoutputDirectory=$inputDir"
    if ($LASTEXITCODE -ne 0) {
        exit $LASTEXITCODE
    }

    New-Item -ItemType Directory -Force -Path $packageDir | Out-Null
    New-Item -ItemType Directory -Force -Path $distDir | Out-Null

    $mainJarPath = Join-Path $targetDir $mainJarName
    if (-not (Test-Path $mainJarPath)) {
        throw "Main jar was not created: $mainJarPath"
    }
    Copy-Item -LiteralPath $mainJarPath -Destination (Join-Path $inputDir $mainJarName) -Force

    & $jpackagePath `
        --type app-image `
        --name $appName `
        --app-version $AppVersion `
        --vendor "JNB" `
        --input $inputDir `
        --dest $packageDir `
        --main-jar $mainJarName `
        --main-class $mainClass `
        --win-console `
        --java-options "-Dfile.encoding=UTF-8"
    if ($LASTEXITCODE -ne 0) {
        exit $LASTEXITCODE
    }

    $appImageDir = Join-Path $packageDir $appName
    $appExe = Join-Path $appImageDir "$appName.exe"
    if (-not (Test-Path $appExe)) {
        throw "Packaged executable was not created: $appExe"
    }

    if (-not $SkipZip) {
        $zipPath = Join-Path $distDir "$appName-$AppVersion-win-x64.zip"
        if (Test-Path $zipPath) {
            Remove-Item -LiteralPath $zipPath -Force
        }
        Compress-WithRetry -SourcePath $appImageDir -DestinationPath $zipPath
        Write-Host "zip_path=$zipPath"
    }

    Write-Host "app_image_dir=$appImageDir"
    Write-Host "app_exe=$appExe"
} finally {
    Pop-Location
}

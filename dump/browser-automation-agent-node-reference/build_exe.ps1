param(
    [string]$DefaultApiBaseUrl = ""
)

$ErrorActionPreference = "Stop"

$agentRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$launcherDir = Join-Path $agentRoot "launcher"
$payloadZip = Join-Path $launcherDir "payload.zip"
$payloadStage = Join-Path $launcherDir "payload_stage"
$distDir = Join-Path $agentRoot "dist"
$resolvedAgentRoot = [System.IO.Path]::GetFullPath($agentRoot)
$resolvedDistDir = [System.IO.Path]::GetFullPath($distDir)
$resolvedDefaultApiBaseUrl = $DefaultApiBaseUrl.Trim()
if ([string]::IsNullOrWhiteSpace($resolvedDefaultApiBaseUrl)) {
    $resolvedDefaultApiBaseUrl = "$env:BROWSER_AGENT_DEFAULT_API_BASE_URL".Trim()
}
if ([string]::IsNullOrWhiteSpace($resolvedDefaultApiBaseUrl)) {
    $resolvedDefaultApiBaseUrl = "$env:BROWSER_AGENT_PUBLIC_API_BASE_URL".Trim()
}

Push-Location $agentRoot
try {
    if (Test-Path $payloadZip) {
        Remove-Item -LiteralPath $payloadZip -Force
    }
    if (Test-Path $payloadStage) {
        Remove-Item -LiteralPath $payloadStage -Recurse -Force
    }
    New-Item -ItemType Directory -Force -Path $payloadStage | Out-Null

    $payloadItems = @(
        "README.md",
        "package.json",
        "package-lock.json",
        ".env.example",
        "docs",
        "node_modules",
        "src",
        "workflows"
    ) | Where-Object { Test-Path (Join-Path $agentRoot $_) }
    foreach ($item in $payloadItems) {
        Copy-Item -LiteralPath (Join-Path $agentRoot $item) -Destination (Join-Path $payloadStage $item) -Recurse -Force
    }

    $nodeCommand = Get-Command node.exe -ErrorAction SilentlyContinue
    if (-not $nodeCommand) {
        $nodeCommand = Get-Command node -ErrorAction SilentlyContinue
    }
    if (-not $nodeCommand) {
        throw "Node.js was not found on the build machine. Install Node.js before building the browser agent EXE."
    }
    $nodeSourceDir = Split-Path -Parent $nodeCommand.Source
    $nodeStageDir = Join-Path $payloadStage "node_runtime"
    New-Item -ItemType Directory -Force -Path $nodeStageDir | Out-Null
    foreach ($nodeItem in @("node.exe", "npm", "npm.cmd", "npx", "npx.cmd", "node_modules")) {
        $source = Join-Path $nodeSourceDir $nodeItem
        if (Test-Path $source) {
            Copy-Item -LiteralPath $source -Destination (Join-Path $nodeStageDir $nodeItem) -Recurse -Force
        }
    }
    if (-not (Test-Path (Join-Path $nodeStageDir "node.exe"))) {
        throw "Bundled Node runtime is missing node.exe."
    }
    if (-not (Test-Path (Join-Path $nodeStageDir "npm.cmd"))) {
        throw "Bundled Node runtime is missing npm.cmd."
    }
    if (-not (Test-Path (Join-Path $nodeStageDir "npx.cmd"))) {
        throw "Bundled Node runtime is missing npx.cmd."
    }

    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [System.IO.Compression.ZipFile]::CreateFromDirectory(
        $payloadStage,
        $payloadZip,
        [System.IO.Compression.CompressionLevel]::Optimal,
        $false
    )

    if (-not $resolvedDistDir.StartsWith($resolvedAgentRoot, [System.StringComparison]::OrdinalIgnoreCase)) {
        throw "Refusing to clean unexpected dist directory: $resolvedDistDir"
    }
    New-Item -ItemType Directory -Force -Path $distDir | Out-Null
    Get-ChildItem -LiteralPath $distDir -Force | Remove-Item -Recurse -Force

    $publishArgs = @(
        "publish",
        (Join-Path $launcherDir "EdoxBrowserAutomationAgent.csproj"),
        "-c",
        "Release",
        "-r",
        "win-x64",
        "--self-contained",
        "true",
        "-p:PublishSingleFile=true",
        "-p:EnableCompressionInSingleFile=true",
        "-o",
        $distDir
    )
    if (-not [string]::IsNullOrWhiteSpace($resolvedDefaultApiBaseUrl)) {
        Write-Host "Embedding default browser agent API base URL: $resolvedDefaultApiBaseUrl"
        $publishArgs += "-p:BrowserAgentDefaultApiBaseUrl=$resolvedDefaultApiBaseUrl"
    }

    dotnet @publishArgs
    if ($LASTEXITCODE -ne 0) {
        throw "dotnet publish failed with exit code $LASTEXITCODE"
    }

    $exe = Join-Path $distDir "EdoxBrowserAutomationAgent.exe"
    if (-not (Test-Path $exe)) {
        throw "Expected EXE was not created: $exe"
    }

    Write-Host "Created $exe"
} finally {
    if (Test-Path $payloadStage) {
        Remove-Item -LiteralPath $payloadStage -Recurse -Force -ErrorAction SilentlyContinue
    }
    Pop-Location
}

param(
    [string]$UploadRoot = $env:EDOX_UPLOAD_ROOT,
    [string]$ExportRoot = $env:EDOX_EXPORT_ROOT,
    [string]$DownloadRoot = $env:EDOX_DOWNLOAD_ROOT
)

$ErrorActionPreference = "Stop"

function Resolve-StorageRoot([string]$Configured, [string]$Area) {
    $value = if ($null -eq $Configured) { "" } else { $Configured.Trim() }
    if ([string]::IsNullOrWhiteSpace($value)) {
        $value = Join-Path ([System.IO.Path]::GetTempPath()) (Join-Path "edox-java-files" $Area)
    }
    return [System.IO.Path]::GetFullPath($value)
}

function Test-StorageRoot([string]$Label, [string]$Path) {
    $probeName = ".edox-storage-probe-" + ([guid]::NewGuid().ToString("N")) + ".tmp"
    $probePath = Join-Path $Path $probeName
    New-Item -ItemType Directory -Path $Path -Force | Out-Null
    try {
        Set-Content -Path $probePath -Value "edox-storage-ready" -NoNewline -Encoding UTF8
        $content = Get-Content -Path $probePath -Raw
        if ($content -ne "edox-storage-ready") {
            throw "Probe readback failed for $Label."
        }
        [ordered]@{
            label = $Label
            path = $Path
            status = "writable"
        }
    } finally {
        Remove-Item -Path $probePath -Force -ErrorAction SilentlyContinue
    }
}

$roots = @(
    Test-StorageRoot "upload-root" (Resolve-StorageRoot $UploadRoot "uploads")
    Test-StorageRoot "export-root" (Resolve-StorageRoot $ExportRoot "exports")
    Test-StorageRoot "download-root" (Resolve-StorageRoot $DownloadRoot "downloads")
)

[ordered]@{
    status = "passed"
    roots = $roots
} | ConvertTo-Json -Depth 20

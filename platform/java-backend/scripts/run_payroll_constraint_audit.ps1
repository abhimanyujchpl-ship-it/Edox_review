param(
    [string]$BackendRoot = "",
    [string]$PythonPath = "",
    [string]$DatabaseUrl = $env:EDOX_PAYROLL_AUDIT_DATABASE_URL,
    [switch]$FailOnOrphans
)

$ErrorActionPreference = "Stop"

$javaBackendRoot = Split-Path -Parent $PSScriptRoot
if ([string]::IsNullOrWhiteSpace($BackendRoot)) {
    $repoRoot = Split-Path -Parent (Split-Path -Parent $javaBackendRoot)
    $BackendRoot = Join-Path $repoRoot "dump\python-backend-reference\platform-backend"
}
if ([string]::IsNullOrWhiteSpace($PythonPath)) {
    $legacyVenvPython = Join-Path (Split-Path -Parent $javaBackendRoot) "backend\.venv\Scripts\python.exe"
    $PythonPath = if (Test-Path $legacyVenvPython) { $legacyVenvPython } else { "python" }
}

$auditTool = Join-Path $BackendRoot "tools\audit_payroll_entity_scope.py"
if (-not (Test-Path $BackendRoot)) {
    throw "Python backend root was not found at $BackendRoot."
}
if (-not (Test-Path $PythonPath)) {
    throw "Python executable was not found at $PythonPath."
}
if (-not (Test-Path $auditTool)) {
    throw "Payroll audit tool was not found at $auditTool."
}

$previousDatabaseUrl = $env:DATABASE_URL
if (-not [string]::IsNullOrWhiteSpace($DatabaseUrl)) {
    $env:DATABASE_URL = $DatabaseUrl
}

Push-Location $BackendRoot
try {
    $rawOutput = & $PythonPath "tools\audit_payroll_entity_scope.py" 2>&1
    $auditExitCode = $LASTEXITCODE
} finally {
    Pop-Location
    $env:DATABASE_URL = $previousDatabaseUrl
}

$outputText = ($rawOutput | ForEach-Object { $_.ToString() }) -join "`n"
$jsonStart = $outputText.IndexOf("{")
if ($jsonStart -lt 0) {
    throw "Payroll audit did not return JSON. Output: $outputText"
}

$audit = $outputText.Substring($jsonStart) | ConvertFrom-Json
$blockingTables = @($audit.tables_with_missing_company_ids)
$blockingRowCount = 0
foreach ($table in $blockingTables) {
    foreach ($missingRef in @($table.missing_refs)) {
        $blockingRowCount += [int]$missingRef.rows
    }
}

$constraintReady = $blockingTables.Count -eq 0
$status = if ($constraintReady) { "constraint-ready" } else { "blocked-by-orphans" }
$result = [ordered]@{
    status = $status
    constraintReady = $constraintReady
    sourceTool = "dump/python-backend-reference/platform-backend/tools/audit_payroll_entity_scope.py"
    companyCount = [int]$audit.company_count
    payrollEntityTableCount = [int]$audit.payroll_entity_table_count
    totalPayrollEntityRows = [int]$audit.total_payroll_entity_rows
    blockingTableCount = $blockingTables.Count
    blockingRowCount = $blockingRowCount
    tablesWithMissingCompanyIds = $blockingTables
    hardForeignKeyDecision = if ($constraintReady) {
        "Eligible for a reviewed follow-up migration that adds hard Payroll entity_id foreign keys."
    } else {
        "Do not add hard Payroll entity_id foreign keys until orphan rows are remapped, deleted after export, or approved as an archival remap."
    }
}

$result | ConvertTo-Json -Depth 20

if ($auditExitCode -ne 0 -and $constraintReady) {
    exit $auditExitCode
}
if ($FailOnOrphans -and -not $constraintReady) {
    exit 1
}
exit 0

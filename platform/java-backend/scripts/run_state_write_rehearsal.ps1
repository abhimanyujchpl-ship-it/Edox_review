param(
    [string]$BaseUrl = "http://127.0.0.1:8127",
    [string]$CloneDatabaseName = $env:EDOX_FLYWAY_REHEARSAL_DB_NAME,
    [string]$CloneDatabaseHost = "127.0.0.1",
    [int]$CloneDatabasePort = 5432,
    [string]$CloneDatabaseUser = $(if ([string]::IsNullOrWhiteSpace($env:EDOX_FLYWAY_REHEARSAL_DB_USERNAME)) { "postgres" } else { $env:EDOX_FLYWAY_REHEARSAL_DB_USERNAME }),
    [string]$CloneDatabasePassword = $env:EDOX_FLYWAY_REHEARSAL_DB_PASSWORD,
    [string]$PsqlPath = $env:EDOX_PSQL_PATH,
    [string]$Marker = "",
    [switch]$ConfirmCloneSeed
)

$ErrorActionPreference = "Stop"

function Resolve-PsqlPath([string]$Candidate) {
    if (-not [string]::IsNullOrWhiteSpace($Candidate) -and (Test-Path $Candidate)) {
        return $Candidate
    }
    $command = Get-Command psql.exe -ErrorAction SilentlyContinue
    if ($command) {
        return $command.Source
    }
    $known = @(
        "C:\Program Files\PostgreSQL\18\bin\psql.exe",
        "C:\Program Files\PostgreSQL\18\pgAdmin 4\runtime\psql.exe",
        "C:\Program Files\PostgreSQL\17\bin\psql.exe",
        "C:\Program Files\PostgreSQL\16\bin\psql.exe"
    )
    foreach ($path in $known) {
        if (Test-Path $path) {
            return $path
        }
    }
    throw "psql.exe was not found. Set EDOX_PSQL_PATH or pass -PsqlPath."
}

function Assert-Condition([bool]$Condition, [string]$Message) {
    if (-not $Condition) {
        throw $Message
    }
}

function ConvertTo-JsonText($Value) {
    return ($Value | ConvertTo-Json -Depth 60 -Compress)
}

function Contains-JsonText($Value, [string]$Needle) {
    return (ConvertTo-JsonText $Value).Contains($Needle)
}

function Invoke-ApiJson(
    [string]$Method,
    [string]$Path,
    $Body = $null,
    [hashtable]$Headers = @{}
) {
    $uri = $BaseUrl.TrimEnd("/") + $Path
    $parameters = @{
        Uri = $uri
        Method = $Method
        TimeoutSec = 30
        Headers = $Headers
    }
    if ($null -ne $Body) {
        $parameters["ContentType"] = "application/json"
        $parameters["Body"] = ConvertTo-JsonText $Body
    }
    return Invoke-RestMethod @parameters
}

function Quote-SqlLiteral([string]$Value) {
    return "'" + ($Value -replace "'", "''") + "'"
}

function Invoke-Psql([string]$Sql) {
    $resolvedPsql = Resolve-PsqlPath $PsqlPath
    $previousPassword = $env:PGPASSWORD
    try {
        $env:PGPASSWORD = $CloneDatabasePassword
        $output = & $resolvedPsql `
            -h $CloneDatabaseHost `
            -p $CloneDatabasePort `
            -U $CloneDatabaseUser `
            -d $CloneDatabaseName `
            -v ON_ERROR_STOP=1 `
            -q `
            -t `
            -A `
            -F "|" `
            -c $Sql
        if ($LASTEXITCODE -ne 0) {
            throw "psql exited with code $LASTEXITCODE."
        }
        return @($output)
    } finally {
        $env:PGPASSWORD = $previousPassword
    }
}

function Confirm-CloneDatabaseName([string]$DatabaseName) {
    if (-not $ConfirmCloneSeed) {
        throw "Refusing to seed rehearsal context without -ConfirmCloneSeed."
    }
    if ([string]::IsNullOrWhiteSpace($DatabaseName)) {
        throw "CloneDatabaseName is required for state-write rehearsal seeding."
    }
    $safeName = $DatabaseName.ToLowerInvariant()
    $safeMarkers = @("clone", "copy", "rehearsal", "stage", "staging", "test", "dev", "uat")
    foreach ($markerValue in $safeMarkers) {
        if ($safeName.Contains($markerValue)) {
            return
        }
    }
    throw "Database name '$DatabaseName' does not contain a clone/rehearsal safety marker."
}

function Add-Check([string]$Name, [string]$Detail) {
    $script:checks.Add([ordered]@{
        name = $Name
        status = "passed"
        detail = $Detail
    }) | Out-Null
}

function Seed-CloneContext([long]$UserId, [string]$Username, [string]$MarkerValue) {
    Confirm-CloneDatabaseName $CloneDatabaseName
    if ([string]::IsNullOrWhiteSpace($CloneDatabasePassword)) {
        throw "CloneDatabasePassword is required for clone context seeding. Set EDOX_FLYWAY_REHEARSAL_DB_PASSWORD or pass -CloneDatabasePassword."
    }

    $licenseName = "Go25 Rehearsal " + $MarkerValue
    $companyName = "Go25 Rehearsal Company " + $MarkerValue
    $gstin = "29ABCDE1234F1Z5"
    $pan = "ABCDE1234F"

    $sql = @"
WITH license AS (
    INSERT INTO workspace_licenses (license_name, owner_username, is_active, created_at, updated_at)
    VALUES ($(Quote-SqlLiteral $licenseName), $(Quote-SqlLiteral $Username), TRUE, now(), now())
    RETURNING id
),
company AS (
    INSERT INTO companies (display_name, tally_company_name, is_active, gstin, pan, workspace_id, created_at, updated_at)
    SELECT $(Quote-SqlLiteral $companyName), $(Quote-SqlLiteral $companyName), TRUE, $(Quote-SqlLiteral $gstin), $(Quote-SqlLiteral $pan), license.id, now(), now()
    FROM license
    RETURNING id, workspace_id
),
access AS (
    INSERT INTO workspace_user_access (user_id, workspace_id, is_active, created_at, updated_at)
    SELECT $UserId, license.id, TRUE, now(), now()
    FROM license
    RETURNING id
),
financial_year AS (
    INSERT INTO admin_financial_years (name, fy_year, start_date, end_date, is_active, workspace_id, created_at, updated_at)
    SELECT 'FY 2025-26', '2025-26', DATE '2025-04-01', DATE '2026-03-31', TRUE, license.id, now(), now()
    FROM license
    RETURNING id
),
gstin AS (
    INSERT INTO entity_gstins (entity_id, gstin, pan, state_code, state_name, registration_type, is_active, workspace_id, created_at, updated_at)
    SELECT company.id, $(Quote-SqlLiteral $gstin), $(Quote-SqlLiteral $pan), '29', 'Karnataka', 'Regular', TRUE, company.workspace_id, now(), now()
    FROM company
    RETURNING id, entity_id, workspace_id
)
SELECT license.id, company.id, gstin.id
FROM license
CROSS JOIN company
CROSS JOIN gstin;
"@

    $rows = Invoke-Psql $sql
    $row = @($rows | Where-Object { -not [string]::IsNullOrWhiteSpace($_) })[-1]
    Assert-Condition (-not [string]::IsNullOrWhiteSpace($row)) "Clone context seed did not return workspace identifiers."
    $parts = $row.Split("|")
    Assert-Condition ($parts.Length -eq 3) "Unexpected clone context seed output: $row"

    return [ordered]@{
        workspace_id = [long]$parts[0]
        company_id = [long]$parts[1]
        entity_gstin_id = [long]$parts[2]
    }
}

if ([string]::IsNullOrWhiteSpace($Marker)) {
    $Marker = "go25-" + (Get-Date).ToUniversalTime().ToString("yyyyMMddHHmmss") + "-" + ([guid]::NewGuid().ToString("N").Substring(0, 8))
}

$script:checks = [System.Collections.Generic.List[object]]::new()
$health = Invoke-ApiJson "GET" "/actuator/health"
Assert-Condition ($health.status -eq "UP") "Java health is not UP."
Add-Check "java-health" "Actuator health is UP."

$readiness = Invoke-ApiJson "GET" "/api/java-backend/db-readiness"
Assert-Condition (Contains-JsonText $readiness "SUCCESS") "Java DB readiness did not report Flyway success."
Add-Check "db-readiness" "DB readiness reports Flyway success."

$username = ($Marker -replace "[^A-Za-z0-9_]", "_")
$password = "Go25!" + ([guid]::NewGuid().ToString("N").Substring(0, 18)) + "a1"
$register = Invoke-ApiJson "POST" "/api/auth/register" @{
    username = $username
    email = "$username@example.test"
    full_name = "Go25 State Rehearsal"
    password = $password
}
$token = [string]$register.access_token
$userId = [long]$register.user.id
Assert-Condition (-not [string]::IsNullOrWhiteSpace($token)) "Registration did not return an access token."
Assert-Condition ($userId -gt 0) "Registration did not return a user id."
Add-Check "clone-user" "Registered clone-only API user id $userId."

$authHeaders = @{ Authorization = "Bearer $token" }
$context = Seed-CloneContext -UserId $userId -Username $username -MarkerValue $Marker
Add-Check "clone-context" "Seeded workspace $($context.workspace_id), company $($context.company_id), GSTIN row $($context.entity_gstin_id) in clone."

$clientName = "Go25 Client " + $Marker
$createdClient = Invoke-ApiJson "POST" "/api/compliance_26as/clients" @{
    name = $clientName
    clientName = $clientName
    pan = "ABCDE1234F"
    tan = "ABCD12345E"
    marker = $Marker
} $authHeaders
Assert-Condition (Contains-JsonText $createdClient $Marker) "26AS create response did not include marker."
$clients = Invoke-ApiJson "GET" "/api/compliance_26as/clients" $null $authHeaders
Assert-Condition (Contains-JsonText $clients $Marker) "26AS clients readback did not include marker."
Add-Check "26as-client-write" "Client write was readable through Java 26AS clients API."

$gstQuery = "?workspace_id=$($context.workspace_id)&company_id=$($context.company_id)&entity_gstin_id=$($context.entity_gstin_id)"
$gstUsername = "gst_" + $username
$gstCredentials = Invoke-ApiJson "POST" ("/api/gst-portal/automation/credentials" + $gstQuery) @{
    username = $gstUsername
    password = "go25-dummy-secret"
} $authHeaders
Assert-Condition ($gstCredentials.configured -eq $true) "GST credentials save did not report configured=true."
$gstReadback = Invoke-ApiJson "GET" ("/api/gst-portal/automation/credentials" + $gstQuery) $null $authHeaders
Assert-Condition (Contains-JsonText $gstReadback $gstUsername) "GST Portal credentials readback did not include rehearsal username."
Add-Check "gst-portal-credentials-write" "GST Portal credentials write was readable through Java GST Portal API."

$complianceGstClientName = "Go25 Compliance GST " + $Marker
$complianceGstWrite = Invoke-ApiJson "POST" ("/api/compliance/gst/clients?workspace_id=$($context.workspace_id)") @{
    name = $complianceGstClientName
    tally_company_name = $complianceGstClientName
    gstin = "29ABCDE1234F2Z5"
    branch_name = "Go25 Branch"
    address = "Clone-only rehearsal client"
} $authHeaders
Assert-Condition (Contains-JsonText $complianceGstWrite $complianceGstClientName) "Compliance GST client write response did not include marker."
$complianceGstReadback = Invoke-ApiJson "GET" ("/api/compliance/gst/clients/workspace/$($context.workspace_id)") $null $authHeaders
Assert-Condition (Contains-JsonText $complianceGstReadback $complianceGstClientName) "Compliance GST client readback did not include marker."
Add-Check "compliance-gst-client-write" "Compliance GST client write was readable through Java Compliance GST API."

$tdsRecordKey = $Marker + "-tds-record"
$tdsUpsert = Invoke-ApiJson "POST" "/api/compliance/tds/records/upsert" @{
    record_type = "transaction"
    record_key = $tdsRecordKey
    payload = @{
        record_key = $tdsRecordKey
        party_name = "Go25 TDS " + $Marker
        party_pan = "ABCDE1234F"
        tds_amount = 1200
    }
} $authHeaders
Assert-Condition (Contains-JsonText $tdsUpsert $tdsRecordKey) "Compliance TDS upsert response did not include record key."
$tdsCompute = Invoke-ApiJson "POST" "/api/compliance/tds/compute/run" @{ tolerance = 1 } $authHeaders
Assert-Condition (Contains-JsonText $tdsCompute $tdsRecordKey) "Compliance TDS compute readback did not include record key."
Add-Check "compliance-tds-record-write" "TDS record upsert was readable through Java compute API."

$externalLogId = $Marker + "-external-log"
$externalWrite = Invoke-ApiJson "POST" ("/api/external-connectors/logs?entity_id=$($context.company_id)") @{
    id = $externalLogId
    entity_id = $context.company_id
    connector = "go25"
    message = "Go25 external connector log " + $Marker
} $authHeaders
Assert-Condition (Contains-JsonText $externalWrite $externalLogId) "External connector log write response did not include marker."
$externalReadback = Invoke-ApiJson "GET" ("/api/external-connectors/logs?entity_id=$($context.company_id)") $null $authHeaders
Assert-Condition (Contains-JsonText $externalReadback $externalLogId) "External connector log readback did not include marker."
Add-Check "external-connectors-log-write" "External connector log write was readable through Java logs API."

$agentId = "agent-" + $Marker
$pairStart = Invoke-ApiJson "POST" "/api/automation-agent/pair/start" @{
    agent_id = $agentId
    version = "go25"
    machine = @{ hostname = "go25-rehearsal" }
    capabilities = @{ visible = $true }
}
$pairCode = [string]$pairStart.pair_code
Assert-Condition (-not [string]::IsNullOrWhiteSpace($pairCode)) "Automation pair/start did not return a pair code."
$pairComplete = Invoke-ApiJson "POST" "/api/automation-agent/pair/complete" @{ pair_code = $pairCode } $authHeaders
Assert-Condition (Contains-JsonText $pairComplete $agentId) "Automation pair/complete did not include agent id."
$pairPoll = Invoke-ApiJson "POST" "/api/automation-agent/pair/poll" @{
    pair_code = $pairCode
    agent_id = $agentId
}
$agentToken = [string]$pairPoll.agent_token
Assert-Condition (-not [string]::IsNullOrWhiteSpace($agentToken)) "Automation pair/poll did not issue an agent token."
$agentHeaders = @{
    "x-agent-id" = $agentId
    "x-agent-token" = $agentToken
}
$agentRegister = Invoke-ApiJson "POST" "/api/automation-agent/register" @{
    agent_id = $agentId
    version = "go25"
    capabilities = @{ visible = $true }
} $agentHeaders
Assert-Condition ($agentRegister.success -eq $true) "Automation agent register did not report success."
$agents = Invoke-ApiJson "GET" "/api/automation-agent/agents" $null $authHeaders
Assert-Condition (Contains-JsonText $agents $agentId) "Automation agents readback did not include rehearsal agent."
Add-Check "workstation-automation-agent-write" "Automation agent pair/register was readable through Java agents API."

[ordered]@{
    status = "passed"
    marker = $Marker
    base_url = $BaseUrl
    clone_database = $CloneDatabaseName
    workspace_id = $context.workspace_id
    company_id = $context.company_id
    entity_gstin_id = $context.entity_gstin_id
    checks = $script:checks
} | ConvertTo-Json -Depth 60

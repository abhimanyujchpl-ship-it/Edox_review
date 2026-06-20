# Java Go25 State Write Acceptance

Date: 2026-06-20

Scope: verify Java-owned writes are durable after Flyway creates the state tables on the approved local rehearsal clone.

## Result

Go25 passed against local clone `edox_flyway_rehearsal_clone_public_v2_20260620`.

Rehearsal marker:

- `go25-20260620095515-f5363f1e`

Clone backend:

- Java clone port: `8127`
- `/actuator/health`: `UP`
- `/api/java-backend/db-readiness`: `ready`
- Flyway: enabled, current version `10`, state `SUCCESS`

## Checks Completed

The rehearsal used a clone-only test user and seeded a minimal clone-only workspace/company/GSTIN context. No shared/current database rows were changed.

Passed API write/readback checks:

- 26AS: `POST /api/compliance_26as/clients`, then `GET /api/compliance_26as/clients`.
- GST Portal: `POST /api/gst-portal/automation/credentials`, then `GET /api/gst-portal/automation/credentials`.
- Compliance GST: `POST /api/compliance/gst/clients`, then `GET /api/compliance/gst/clients/workspace/{workspaceId}`.
- Compliance TDS: `POST /api/compliance/tds/records/upsert`, then `POST /api/compliance/tds/compute/run`.
- External Connectors: `POST /api/external-connectors/logs`, then `GET /api/external-connectors/logs`.
- Workstation Agent: `POST /api/automation-agent/pair/start`, `pair/complete`, `pair/poll`, `register`, then `GET /api/automation-agent/agents`.

## Reusable Script

Added:

- `platform/java-backend/scripts/run_state_write_rehearsal.ps1`

The script refuses clone seeding unless:

- `-ConfirmCloneSeed` is passed.
- the target DB name contains a clone/rehearsal safety marker.
- clone DB credentials are provided through parameters or environment variables.

Example:

```powershell
cd platform/java-backend
$env:EDOX_FLYWAY_REHEARSAL_DB_PASSWORD = "LOCAL_CLONE_PASSWORD"
.\scripts\run_state_write_rehearsal.ps1 `
  -BaseUrl "http://127.0.0.1:8127" `
  -CloneDatabaseName "edox_flyway_rehearsal_clone_public_v2_20260620" `
  -ConfirmCloneSeed
```

## Code Hardening

Narrowed missing-table behavior for Java-owned state stores:

- Reads may still return empty state when a state table is absent.
- Writes no longer silently succeed when a Flyway-owned state table is missing.
- A missing state table during `saveState` now surfaces as a service-unavailable API error.

Updated services:

- `Form26asService`
- `GstPortalService`
- `ConnectorTdsStateService`
- `WorkstationAgentService`

## Verification

- PowerShell parser check passed for `run_state_write_rehearsal.ps1`.
- Java Maven test suite passed: `76` tests, `0` failures.
- Go25 API rehearsal passed with all listed checks.

## Remaining Caution

This remains a local schema-only clone with clone-only seeded context. It proves Java/Flyway-owned write paths work after migrations create the tables. It does not replace the later full data-bearing clone rehearsal or module UAT matrix.

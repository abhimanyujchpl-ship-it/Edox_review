# Java Current DB Flyway Migration Runbook

Date: 2026-06-20

Purpose: define the exact guarded path for applying Java Flyway migrations to the current/target Edox database after backup and explicit approval.

This runbook is preparation only until the approval checkpoint is completed. Do not apply Flyway to the current/shared DB from a casual "go ahead"; use the approval phrase in this document only after backup evidence is reviewed.

## Current Evidence

The following rehearsal evidence already exists:

- Fresh local Java-owned DB `edox_jw_java_flyway` built from committed Flyway migrations `V1` through `V10` on 2026-06-22.
- Full-data local clone `edox_full_data_clone_20260620_uat_v2` migrated through Flyway version `10`.
- Fresh local target rehearsal clone `edox_local_target_rehearsal_clone_20260620_v1` migrated through Flyway version `10`.
- Both automated frontend UAT slices passed on clone-backed Java `8126`.
- Authenticated stability probes passed on clone-backed Java `8126`.
- Current/shared DB has not been migrated by Flyway.

## Migration Scope

The first current/target DB Flyway run uses:

- `baselineOnMigrate=true`
- baseline version `1`
- Java schema-only baseline `V1__core_platform_schema.sql` for fresh Java-owned databases
- Java migration versions `2`, `3`, `6`, `7`, `8`, `9`, and `10`

Expected new current/target DB state after migration:

- Flyway history table exists.
- Fresh Java-owned DBs can be created from version `1` through `10`.
- Java-owned state tables exist:
  - `compliance_26as_state`
  - `compliance_tds_state`
  - `external_connector_state`
  - `gst_portal_state`
  - `workstation_agent_state`

## Gate 1 - Backup And Restore Verification

Create a fresh local full-data clone from the current configured DB. This creates both a custom dump file and a restored local verification DB.

```powershell
cd platform/java-backend
$env:EDOX_LOCAL_PG_PASSWORD = "<local-postgres-password>"
powershell -NoProfile -ExecutionPolicy Bypass -File ".\scripts\create_local_full_data_clone.ps1" -ConfirmLocalClone -TargetDatabaseName "edox_pre_flyway_backup_clone_YYYYMMDD_v1"
```

Record from the command output:

- source DB identity,
- backup dump file path,
- restored local clone DB name,
- public table count,
- Java state tables present before Flyway.

The backup dump file is expected at:

```text
.tmp/flyway-rehearsal/edox_pre_flyway_backup_clone_YYYYMMDD_v1.dump
```

Do not continue if the dump file was not created, the restore failed, or the restored clone table count is materially different from the latest rehearsal evidence.

## Gate 2 - Clone Flyway Verification

Run Flyway against the fresh local clone before touching the current/target DB:

```powershell
cd platform/java-backend
powershell -NoProfile -ExecutionPolicy Bypass -File ".\scripts\run_flyway_clone_rehearsal.ps1" -ConfirmClone -CloneDatabaseUrl "postgresql://postgres:<local-postgres-password>@127.0.0.1:5432/edox_pre_flyway_backup_clone_YYYYMMDD_v1"
```

Required result:

- Flyway migration-only run exits successfully.
- Flyway history reaches version `10`.
- All Flyway history rows are successful.

Optional but recommended direct verification:

```powershell
$env:PGPASSWORD = "<local-postgres-password>"
& "C:\Program Files\PostgreSQL\18\bin\psql.exe" -h 127.0.0.1 -U postgres -d edox_pre_flyway_backup_clone_YYYYMMDD_v1 -t -A -c "select installed_rank || '|' || coalesce(version,'') || '|' || description || '|' || success from flyway_schema_history order by installed_rank;"
& "C:\Program Files\PostgreSQL\18\bin\psql.exe" -h 127.0.0.1 -U postgres -d edox_pre_flyway_backup_clone_YYYYMMDD_v1 -t -A -c "select table_name from information_schema.tables where table_schema='public' and table_name in ('compliance_26as_state','workstation_agent_state','gst_portal_state','compliance_tds_state','external_connector_state') order by table_name;"
```

## Gate 3 - Clone Frontend UAT

Start Java against the migrated clone:

```powershell
cd platform/java-backend
powershell -NoProfile -ExecutionPolicy Bypass -File ".\scripts\run_flyway_clone_rehearsal.ps1" -ConfirmClone -StartBackend -Port 8126 -CloneDatabaseUrl "postgresql://postgres:<local-postgres-password>@127.0.0.1:5432/edox_pre_flyway_backup_clone_YYYYMMDD_v1"
```

Verify frontend `5513` points to Java `8126`:

```powershell
curl.exe -s -S http://127.0.0.1:5513/api/java-backend/db-readiness
```

Run automated UAT:

```powershell
cd platform/frontend
$env:PLAYWRIGHT_BASE_URL = "http://127.0.0.1:5513"
$env:PLAYWRIGHT_USERNAME = "sai"
$env:PLAYWRIGHT_PASSWORD = "<password>"
npx.cmd playwright test tests/edox-jw-java-uat-data-entry.smoke.spec.ts --project=chromium
npx.cmd playwright test tests/edox-jw-java-uat-boundary-state.smoke.spec.ts --project=chromium
```

Run authenticated stability:

```powershell
cd platform/java-backend
powershell -NoProfile -ExecutionPolicy Bypass -File ".\scripts\run_stability_observability_probe.ps1" -JavaBaseUrl http://127.0.0.1:8126 -Iterations 20 -Username sai -Password "<password>"
```

Do not proceed if either UAT slice fails or the stability probe has any failures.

## Gate 4 - Explicit Approval

Before current/target DB migration, record:

- backup dump file path,
- target DB identity,
- latest clone DB name,
- latest clone UAT result,
- latest stability probe result,
- Python rollback status.

The exact approval phrase required by the guarded migration script is:

```text
I_APPROVE_FLYWAY_ON_CURRENT_DB_AFTER_BACKUP
```

Read-only readiness check before approval:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "platform/java-backend/scripts/check_current_db_flyway_readiness.ps1" `
  -BackupFile ".tmp/flyway-rehearsal/edox_pre_flyway_backup_clone_YYYYMMDD_v1.dump" `
  -ExpectedDatabaseIdentity "<host>:<port>/<database>"
```

This readiness check does not run Flyway. It validates database identity, backup evidence, clone/test database-name safety, and whether the exact approval text has been supplied.

## Gate 5 - Current/Target DB Flyway Migration

The guarded current DB migration script is:

```text
platform/java-backend/scripts/run_current_db_flyway_migration.ps1
```

It refuses to run unless:

- `-ConfirmCurrentDbMigration` is supplied,
- `-ApprovalText` exactly matches the approval phrase above,
- `-BackupFile` exists and is larger than the minimum backup size,
- the resolved target DB identity matches `-ExpectedDatabaseIdentity` when provided.

Command shape:

```powershell
cd platform/java-backend
powershell -NoProfile -ExecutionPolicy Bypass -File ".\scripts\run_current_db_flyway_migration.ps1" `
  -ConfirmCurrentDbMigration `
  -ApprovalText "I_APPROVE_FLYWAY_ON_CURRENT_DB_AFTER_BACKUP" `
  -BackupFile "..\..\.tmp\flyway-rehearsal\edox_pre_flyway_backup_clone_YYYYMMDD_v1.dump" `
  -ExpectedDatabaseIdentity "<host>:<port>/<database>"
```

This runs Spring Boot in migration-only mode. It does not start the web backend after migration.

## Gate 6 - Post-Migration Verification

After migration, verify:

```powershell
cd platform/java-backend
powershell -NoProfile -ExecutionPolicy Bypass -File ".\run_java_backend_8126.ps1"
curl.exe -s -S http://127.0.0.1:8126/api/java-backend/db-readiness
```

Expected readiness:

- `status` is `ready`
- `database.connected` is `true`

Verify Flyway history directly on the target DB:

```sql
select installed_rank, version, description, success
from flyway_schema_history
order by installed_rank;
```

Expected Flyway history:

- baseline version `1`
- versions `2`, `3`, `6`, `7`, `8`, `9`, and `10`
- every row has `success = true`

Then rerun frontend UAT through `5513 -> Java 8126`:

```powershell
cd platform/frontend
$env:PLAYWRIGHT_BASE_URL = "http://127.0.0.1:5513"
$env:PLAYWRIGHT_USERNAME = "sai"
$env:PLAYWRIGHT_PASSWORD = "<password>"
npx.cmd playwright test tests/edox-jw-java-uat-data-entry.smoke.spec.ts --project=chromium
npx.cmd playwright test tests/edox-jw-java-uat-boundary-state.smoke.spec.ts --project=chromium
```

## Rollback

Traffic rollback to Python is retired in this workspace. Use the archived Python sources under `dump/python-backend-reference/` only for reference while fixing Java behavior.

Database rollback:

- Restore the reviewed backup dump through the DBA-approved path.
- For local PostgreSQL restore rehearsal, use a new local database first and verify table counts before restoring any shared target.
- Do not run destructive restore commands against the current/target DB from this repo without separate explicit approval.

## No-Go Criteria

Do not migrate the current/target DB if any of these are true:

- backup file is missing or restore verification failed,
- latest clone Flyway run did not reach version `10`,
- latest clone UAT has failures,
- Java backend cannot pass health/UAT after migration,
- target DB identity is unclear,
- manual business owner has not approved the maintenance window,
- production secrets/config are still placeholder values.

## Status

Current/target DB Flyway migration executed on 2026-06-20 after exact approval text was provided.

## Latest Gate Evidence

2026-06-20 pre-Flyway backup clone:

- Local verification DB: `edox_pre_flyway_backup_clone_20260620_v1`
- Backup dump: `.tmp/flyway-rehearsal/edox_pre_flyway_backup_clone_20260620_v1.dump`
- Backup dump size: `83385959` bytes
- Pre-Flyway public table count: `354`
- Pre-Flyway Java state tables present: `compliance_26as_state`, `workstation_agent_state`
- Flyway migration-only result: success through version `10`
- Post-Flyway public table count: `360`
- Post-Flyway Java state tables present:
  - `compliance_26as_state`
  - `compliance_tds_state`
  - `external_connector_state`
  - `gst_portal_state`
  - `workstation_agent_state`
- Java `8126` started against this clone and reported Flyway `SUCCESS`, current version `10`
- Frontend `5513` proxied to this Java process
- Data-entry frontend UAT: `1 passed`
- Boundary/state frontend UAT: `1 passed`
- Authenticated stability probe: `143` requests, `0` failures, average `59.49 ms`, maximum `489 ms`

2026-06-20 read-only current/target DB Flyway readiness before approval:

- Script added: `platform/java-backend/scripts/check_current_db_flyway_readiness.ps1`
- Parser check: passed
- Backup file check: passed
- Backup bytes: `83385959`
- Target DB identity check: passed
- Database name safety check: passed
- Initial result: `blocked`
- Initial blocker: exact approval text was not yet recorded
- No Flyway migration was run during this read-only precheck

At that point the current/shared DB was still unmigrated by Flyway. The guarded migration was later executed after the exact approval text was received, as recorded below.

## Current/Target DB Migration Execution

2026-06-20:

- Approval text received: `I_APPROVE_FLYWAY_ON_CURRENT_DB_AFTER_BACKUP`
- Read-only readiness status before migration: `ready`
- Target DB identity: `aws-1-ap-south-1.pooler.supabase.com:6543/postgres`
- Backup dump: `.tmp/flyway-rehearsal/edox_pre_flyway_backup_clone_20260620_v1.dump`
- Backup bytes: `83385959`
- Guarded migration command: `platform/java-backend/scripts/run_current_db_flyway_migration.ps1`
- Migration result: Maven/Spring Boot migration-only run exited with `BUILD SUCCESS`
- Flyway baseline/migration result: baseline version `1`, migrations through version `10`
- Post-migration Java `8126` restarted against the current/target DB with Flyway disabled for normal runtime
- Direct Java readiness: `status=ready`, `database.connected=true`
- Frontend proxy readiness through `5513`: `status=ready`, `database.connected=true`
- Post-migration frontend UAT runner: `2 passed` in `33.5s`
- Post-migration authenticated stability probe: `73` requests, `0` failures, average `374.22 ms`, maximum `813 ms`

Current/target DB has now been migrated by Flyway. Keep the backup dump until the agreed stabilization window is complete.

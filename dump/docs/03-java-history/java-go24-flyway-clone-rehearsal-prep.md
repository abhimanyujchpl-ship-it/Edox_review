# Java Go24 Flyway Clone Rehearsal

Date: 2026-06-20

Scope: prepare and execute the Flyway rehearsal path so Java migrations run only against an explicitly approved cloned database.

## Result

Go24 completed first against a local PostgreSQL public-schema clone, then was repeated against a local full-data clone for state-backed frontend UAT.

The active application `.env` points to a Supabase/PostgreSQL pooler database. A raw schema restore into local PostgreSQL failed on Supabase-managed extensions that are not installed locally, so the rehearsal used a public schema-only clone. No business data was copied.

Local clone used:

- `edox_flyway_rehearsal_clone_public_v2_20260620`
- `edox_full_data_clone_20260620_uat_v2`
- `edox_local_target_rehearsal_clone_20260620_v1`

Flyway result:

- Baseline created at version `1`.
- Migrations applied successfully through version `10`.
- Java started against the clone on port `8127`.
- `/actuator/health` returned `UP`.
- `/api/java-backend/db-readiness` returned `ready`, with Flyway `currentVersion` `10` and `currentState` `SUCCESS`.
- Full-data clone Flyway history also reached version `10` with `SUCCESS`.
- Full-data clone Java startup passed on port `8126` for frontend UAT.
- Frontend boundary/state UAT passed through `5513 -> Java 8126` against the full-data clone.
- Fresh local target rehearsal clone Flyway history reached version `10` with `SUCCESS`.
- Fresh local target rehearsal clone Java startup passed on port `8126`.
- Frontend data-entry and boundary/state UAT both passed through `5513 -> Java 8126` against the fresh local target rehearsal clone.

## Added Safety

- `platform/java-backend/run_java_backend_8126.ps1 -EnableFlyway` now requires explicit clone confirmation through either:
  - `-ConfirmFlywayClone`, or
  - process env `EDOX_FLYWAY_APPROVED_CLONE=true`.
- `platform/java-backend/scripts/run_flyway_clone_rehearsal.ps1` is the preferred Flyway rehearsal entry point.
- The rehearsal script refuses to run unless:
  - `-ConfirmClone` is passed,
  - a clone URL is provided through `-CloneDatabaseUrl` or `EDOX_FLYWAY_REHEARSAL_DATABASE_URL`,
  - the clone database identity differs from the current/shared DB identity loaded from `platform/backend/.env`,
  - the clone DB name contains a safety marker such as `clone`, `copy`, `rehearsal`, `stage`, `test`, `dev`, or `uat`, unless manually overridden with `-AllowUnmarkedCloneName`.

## Preferred Command

Use a cloned database URL, not the shared/current database URL:

```powershell
cd platform/java-backend
$env:EDOX_FLYWAY_REHEARSAL_DATABASE_URL = "postgresql://USER:PASSWORD@HOST:PORT/edox_clone"
.\scripts\run_flyway_clone_rehearsal.ps1 -ConfirmClone
```

If the clone URL is provided as JDBC without embedded credentials:

```powershell
cd platform/java-backend
$env:EDOX_FLYWAY_REHEARSAL_DATABASE_URL = "jdbc:postgresql://HOST:PORT/edox_clone"
$env:EDOX_FLYWAY_REHEARSAL_DB_USERNAME = "USER"
$env:EDOX_FLYWAY_REHEARSAL_DB_PASSWORD = "PASSWORD"
.\scripts\run_flyway_clone_rehearsal.ps1 -ConfirmClone
```

To keep the Java backend running against the cloned DB after Flyway:

```powershell
.\scripts\run_flyway_clone_rehearsal.ps1 -ConfirmClone -StartBackend -Port 8127
```

## Clone Creation Notes

- Local PostgreSQL default user was used with the provided local password.
- Existing local databases `edox` and `edox_local` were inspected and were not current app clones.
- A first raw schema restore attempt failed because the dump included Supabase-specific extensions such as `supabase_vault`.
- A fresh local clone restored only the `public` application schema.
- The local clone had `354` public tables before Flyway.
- Added `platform/java-backend/scripts/create_local_full_data_clone.ps1` for guarded local full-data clone creation.
- Full-data clone creation requires `-ConfirmLocalClone`, refuses target DB names without a clone/rehearsal/test marker, and refuses a target identity matching the current configured DB.
- Full-data clone `edox_full_data_clone_20260620_uat_v2` restored with `354` public tables before Flyway and `360` public tables after Flyway.
- Full-data clone preserved active business data checks including `global_users`, `companies`, `workspace_user_access`, and `sai` as `MASTER_ADMIN`.
- Fresh local target rehearsal clone `edox_local_target_rehearsal_clone_20260620_v1` restored with `354` public tables before Flyway and `360` public tables after Flyway.
- Fresh local target rehearsal clone had the same pre-Flyway state-table gap as the current configured DB: only `compliance_26as_state` and `workstation_agent_state` existed before migration.

## Verification Completed

- PowerShell parser check passed for:
  - `platform/java-backend/run_java_backend_8126.ps1`,
  - `platform/java-backend/scripts/run_flyway_clone_rehearsal.ps1`.
- Negative guard check passed: clone rehearsal refuses to run without `-ConfirmClone`.
- Negative guard check passed: direct Java launcher refuses `-EnableFlyway` without clone approval.
- Java Maven test suite passed with `76` tests.
- Guarded migration-only Flyway rehearsal passed against the local clone.
- Flyway history has `8` successful rows: baseline plus versions `2`, `3`, `6`, `7`, `8`, `9`, and `10`.
- Expected Java-owned state tables were present after migration:
  - `compliance_26as_state`,
  - `compliance_tds_state`,
  - `external_connector_state`,
  - `gst_portal_state`,
  - `workstation_agent_state`.
- Java clone-backed startup passed on port `8127`.
- Actuator health returned `UP`.
- DB readiness returned Flyway enabled, current version `10`, state `SUCCESS`.
- Full-data clone migration-only rehearsal passed with Flyway history rows:
  - baseline version `1`,
  - versions `2`, `3`, `6`, `7`, `8`, `9`, and `10`,
  - all rows successful.
- Full-data clone expected Java-owned state tables were present after migration:
  - `compliance_26as_state`,
  - `compliance_tds_state`,
  - `external_connector_state`,
  - `gst_portal_state`,
  - `workstation_agent_state`.
- Full-data clone frontend boundary/state UAT passed:
  - command: `npx.cmd playwright test tests/edox-jw-java-uat-boundary-state.smoke.spec.ts --project=chromium`,
  - result: `1 passed`.
- Fresh local target rehearsal clone verification passed:
  - migration-only Flyway reached version `10` with all history rows successful,
  - state tables confirmed: `compliance_26as_state`, `compliance_tds_state`, `external_connector_state`, `gst_portal_state`, and `workstation_agent_state`,
  - frontend data-entry UAT result: `1 passed`,
  - frontend boundary/state UAT result: `1 passed`,
  - authenticated stability probe: `143` requests, `0` failures, average `35.62 ms`, maximum `464 ms`.

## Remaining Caution

The full-data clone proves the Java Flyway migrations can apply on a data-bearing local copy and that the automated state-backed frontend UAT can pass after those state tables exist. This still does not authorize applying Flyway to the current/shared database. Before final production cutover, take a current backup, explicitly approve the target DB migration, and keep Python rollback available.

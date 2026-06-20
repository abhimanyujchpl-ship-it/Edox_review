# Java Go24 Flyway Clone Rehearsal

Date: 2026-06-20

Scope: prepare and execute the Flyway rehearsal path so Java migrations run only against an explicitly approved cloned database.

## Result

Go24 completed against a local PostgreSQL public-schema clone.

The active application `.env` points to a Supabase/PostgreSQL pooler database. A raw schema restore into local PostgreSQL failed on Supabase-managed extensions that are not installed locally, so the rehearsal used a public schema-only clone. No business data was copied.

Local clone used:

- `edox_flyway_rehearsal_clone_public_v2_20260620`

Flyway result:

- Baseline created at version `1`.
- Migrations applied successfully through version `10`.
- Java started against the clone on port `8127`.
- `/actuator/health` returned `UP`.
- `/api/java-backend/db-readiness` returned `ready`, with Flyway `currentVersion` `10` and `currentState` `SUCCESS`.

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

## Remaining Caution

This was a schema-only clone, not a data-bearing clone. It proves Flyway can baseline and migrate the current public schema shape locally. It does not prove business-data preservation across a full data copy. Before final production cutover, repeat this rehearsal against a full data-bearing clone if the production release decision requires data-preservation evidence.

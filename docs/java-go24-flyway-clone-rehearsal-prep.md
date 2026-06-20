# Java Go24 Flyway Clone Rehearsal Preparation

Date: 2026-06-20

Scope: prepare the Flyway rehearsal path so Java migrations can be run only against an explicitly approved cloned database.

## Result

Go24 is prepared but not completed. The repository now has a guarded clone-rehearsal path, but the actual Flyway run still requires cloned database connection details.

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

## Pending For Go24 Completion

- Cloned DB URL.
- Confirmation that the clone is separate from the shared/current database.
- Run the migration-only rehearsal.
- Start Java against the clone and verify `/actuator/health`.
- Run Java read smoke against the clone.
- Confirm Flyway-created state tables exist.

## Verification Completed In This Prep Step

- PowerShell parser check passed for:
  - `platform/java-backend/run_java_backend_8126.ps1`,
  - `platform/java-backend/scripts/run_flyway_clone_rehearsal.ps1`.
- Negative guard check passed: clone rehearsal refuses to run without `-ConfirmClone`.
- Negative guard check passed: direct Java launcher refuses `-EnableFlyway` without clone approval.
- Java Maven test suite passed with `76` tests.
- Documentation updated.
- Go24 tracker marked as prepared but blocked on cloned DB details.

The actual Flyway migration was not run in this step because no cloned database URL was provided.

# Go34 Deployment Packaging And Runbook

Date: 2026-06-20

Scope: make the Java backend deployable as a repeatable Spring Boot jar while keeping Python available as rollback until final cutover approval.

## Packaging Decision

The first production-ready packaging target is a Spring Boot executable jar.

Reasoning:

- It uses the existing Maven/Spring Boot build path.
- It can run on Windows, Linux, or behind a service manager.
- It avoids introducing Docker or OS service complexity before cutover.
- A container or Windows/Linux service can wrap the same jar later without changing backend code.

## Build Artifact

Build with tests:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "platform/java-backend/scripts/package_java_backend.ps1"
```

Fast package without tests, only after tests have already passed:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "platform/java-backend/scripts/package_java_backend.ps1" -SkipTests
```

Expected artifact:

```text
platform/java-backend/target/edox-java-backend-0.0.1-SNAPSHOT.jar
```

## Local Packaged Startup

Start packaged jar against the current configured DB with Flyway disabled:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "platform/java-backend/scripts/run_packaged_java_backend.ps1" -Port 8126 -StopExisting
```

This script:

- loads `platform/backend/.env` by default,
- derives `EDOX_DB_JDBC_URL`, `EDOX_DB_USERNAME`, and `EDOX_DB_PASSWORD` from `DATABASE_URL` when needed,
- starts Java with the `db` profile,
- keeps Flyway disabled unless explicitly enabled,
- can stop an existing listener on the chosen port when `-StopExisting` is supplied.

Do not use `-ProductionMode` locally unless production-safe secrets and HTTPS CORS origins are already configured.

## Production Startup

Production startup should use the same jar and set environment variables through the hosting platform, not through a committed file.

Minimum production command shape:

```powershell
java -jar edox-java-backend-0.0.1-SNAPSHOT.jar --spring.profiles.active=db,prod --server.port=8116 --spring.flyway.enabled=false
```

Production mode can also be started by the packaged script:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "platform/java-backend/scripts/run_packaged_java_backend.ps1" -Port 8116 -ProductionMode
```

Before using production mode, configure:

- `EDOX_PRODUCTION_MODE=true`
- `EDOX_DB_JDBC_URL`
- `EDOX_DB_USERNAME`
- `EDOX_DB_PASSWORD`
- `AGENT_SHARED_TOKEN`
- `EDOX_CORS_ALLOWED_ORIGINS`
- `EDOX_AUTH_ACCESS_TOKEN_EXPIRE_MINUTES`
- `EDOX_MAX_FILE_SIZE`
- `EDOX_MAX_REQUEST_SIZE`
- `EDOX_UPLOAD_ROOT`
- `EDOX_EXPORT_ROOT`
- `EDOX_DOWNLOAD_ROOT`
- `COLLECTOR_PUBLIC_API_BASE_URL` if the collector is exposed to users
- `BROWSER_AGENT_PUBLIC_API_BASE_URL` if browser automation agents are exposed to users

The Go32 production guard will fail startup if production mode uses placeholder secrets, local/non-HTTPS CORS origins, verbose server error settings, unsafe token lifetime, or public password reset.

## Flyway And Backup Rule

Flyway remains disabled by default for shared/current DB startup.

The current/target DB migration approval path is documented separately in:

- `docs/java-current-db-flyway-migration-runbook.md`

Only enable Flyway after:

- database backup is taken and restorable,
- the target DB has been verified as the intended cutover target or an approved clone,
- the Go24/Go25 clone evidence is accepted,
- the user approves migration execution.

Clone rehearsal command remains:

```powershell
$env:EDOX_FLYWAY_REHEARSAL_DATABASE_URL = "postgresql://USER:PASSWORD@HOST:PORT/edox_clone"
powershell -NoProfile -ExecutionPolicy Bypass -File "platform/java-backend/scripts/run_flyway_clone_rehearsal.ps1" -ConfirmClone
```

Current/target DB migration, after backup and explicit approval, must use the guarded script:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "platform/java-backend/scripts/run_current_db_flyway_migration.ps1" -ConfirmCurrentDbMigration -ApprovalText "I_APPROVE_FLYWAY_ON_CURRENT_DB_AFTER_BACKUP" -BackupFile "<backup-dump-path>" -ExpectedDatabaseIdentity "<host>:<port>/<database>"
```

## Health And Support Checks

Required checks after startup:

```text
GET /actuator/health
GET /api/java-backend/health
GET /api/java-backend/db-readiness
```

Authenticated support check after login:

```text
GET /api/java-backend/observability
```

Stability probe:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "platform/java-backend/scripts/run_stability_observability_probe.ps1" -JavaBaseUrl http://127.0.0.1:8126 -Iterations 10 -Username sai -Password "Sai2.0"
```

## Logs And Rotation

For local foreground runs, logs are written to the console.

For production, use the hosting platform or service manager to capture stdout/stderr:

- Windows service wrapper: rotate service stdout/stderr logs daily or by file size.
- Linux systemd: use `journalctl` plus system journal retention.
- Container: use the platform log driver and retention policy.

Application logs must not include DB URLs, passwords, bearer tokens, or request bodies.

## Frontend Switch

Local frontend to Java:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "platform/frontend/run_frontend_5513_java.ps1"
```

Rollback frontend to Python:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "platform/frontend/run_frontend_5513_python.ps1"
```

## Stop And Restart

Local restart on Java port:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "platform/java-backend/scripts/run_packaged_java_backend.ps1" -Port 8126 -StopExisting
```

Production stop/restart should be owned by the selected service manager. Until that service manager is chosen, do not remove Python rollback.

## Rollback

Rollback rule:

- keep Python backend on `8116` until Go35 cutover/rollback rehearsal is accepted,
- keep frontend rollback script available,
- do not delete Python backend, legacy docs, or sidecar reference folders before Go36.

Rollback command for local frontend:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "platform/frontend/run_frontend_5513_python.ps1"
```

## Go34 Verification

- Package script parser check passed.
- Packaged run script parser check passed.
- Java Maven package succeeded with tests.
- Full packaged artifact produced under `platform/java-backend/target`.

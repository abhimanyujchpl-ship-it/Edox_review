# Java Production Environment Preflight

Date: 2026-06-20

Purpose: validate a production Java backend environment before starting the Spring Boot jar or approving a cutover window.

This is a non-destructive check. It does not connect to PostgreSQL, does not run Flyway, and does not start or stop Java.

## Script

```text
platform/java-backend/scripts/check_production_env_preflight.ps1
```

The script checks the same production safety assumptions that the Java runtime guard enforces, plus deployment-only settings such as DB pool variables, storage roots, and normal startup Flyway state.

## Recommended Command

Run this after production env variables are supplied by the host or service manager:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "platform/java-backend/scripts/check_production_env_preflight.ps1" -RequireWritableStorage
```

For a dry run from an uncommitted env file:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "platform/java-backend/scripts/check_production_env_preflight.ps1" -EnvFile "<path-to-production-env-file>" -RequireWritableStorage
```

Do not commit the env file.

A commit-safe blank template is available at:

```text
platform/java-backend/production.env.example
```

Copy it to an untracked file, fill in real values, then run the preflight against that local file. The filled file should stay ignored/uncommitted.

## Normal Startup Expectations

The preflight expects:

- `SPRING_PROFILES_ACTIVE` includes `db` and `prod` or `production`.
- `EDOX_PRODUCTION_MODE=true`.
- `SERVER_PORT` is explicitly set.
- `EDOX_DB_JDBC_URL`, `EDOX_DB_USERNAME`, and `EDOX_DB_PASSWORD` are present.
- DB pool variables are explicit: `EDOX_DB_MAX_POOL_SIZE`, `EDOX_DB_MIN_IDLE`, `EDOX_DB_CONNECTION_TIMEOUT_MS`, and `EDOX_DB_PREPARE_THRESHOLD`.
- `EDOX_CORS_ALLOWED_ORIGINS` contains HTTPS frontend origins only.
- `AGENT_SHARED_TOKEN` is a non-placeholder secret with at least 32 characters.
- `EDOX_AUTH_ACCESS_TOKEN_EXPIRE_MINUTES` is between `5` and `720`.
- `EDOX_AUTH_PUBLIC_RESET_PASSWORD_ENABLED=false`.
- server error message and stacktrace exposure are `never`.
- `EDOX_MAX_FILE_SIZE` and `EDOX_MAX_REQUEST_SIZE` are explicit.
- `EDOX_UPLOAD_ROOT`, `EDOX_EXPORT_ROOT`, and `EDOX_DOWNLOAD_ROOT` are configured.
- `EDOX_FLYWAY_ENABLED=false` for normal production startup.

With `-RequireWritableStorage`, the script creates and removes a small probe file under each configured storage root.

## Flyway Window

Normal production startup should keep:

```env
EDOX_FLYWAY_ENABLED=false
```

During an approved migration window, use the guarded current DB Flyway runbook instead:

```text
docs/java-current-db-flyway-migration-runbook.md
```

The preflight has an `-AllowFlywayEnabled` switch only for checking a migration-window environment. It does not replace the guarded migration script and does not count as approval to migrate the current/shared DB.

## Expected Local Result

Running this script against the current local developer environment should fail. That is expected because local uses non-production profiles, local CORS origins, and developer storage defaults.

A production-ready result must return JSON with:

```json
{
  "status": "passed",
  "errors": []
}
```

## Go 1 Closure Requirement

Go 1 can close only when the script passes against real production or approved target values. A synthetic pass is useful for script validation, but it does not close production readiness.

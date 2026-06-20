# Java Production Approval Input Pack

Date: 2026-06-20

Purpose: list the exact inputs needed from the user/business owner to close Java production readiness. This file does not contain secrets and should not be used to store passwords or tokens.

## What I Can Continue Without More Input

- Keep Java code, scripts, and docs aligned.
- Rerun read-only health/readiness gates.
- Rerun clone-backed frontend UAT and stability probes.
- Prepare command shapes and evidence tables.
- Keep Python rollback and Java cutover docs ready.

## What I Need From You

### 1. Real Production Or Target Env Values

Needed to close Go 1 production preflight.

Use the blank template:

```text
platform/java-backend/production.env.example
```

Fill a local untracked env file with real values. Do not commit it.

Required values:

- `SPRING_PROFILES_ACTIVE`
- `EDOX_PRODUCTION_MODE`
- `SERVER_PORT`
- `EDOX_DB_JDBC_URL`
- `EDOX_DB_USERNAME`
- `EDOX_DB_PASSWORD`
- `EDOX_DB_MAX_POOL_SIZE`
- `EDOX_DB_MIN_IDLE`
- `EDOX_DB_CONNECTION_TIMEOUT_MS`
- `EDOX_DB_PREPARE_THRESHOLD`
- `EDOX_CORS_ALLOWED_ORIGINS`
- `AGENT_SHARED_TOKEN`
- `EDOX_AUTH_ACCESS_TOKEN_EXPIRE_MINUTES`
- `EDOX_AUTH_PUBLIC_RESET_PASSWORD_ENABLED`
- `EDOX_MAX_FILE_SIZE`
- `EDOX_MAX_REQUEST_SIZE`
- `EDOX_UPLOAD_ROOT`
- `EDOX_EXPORT_ROOT`
- `EDOX_DOWNLOAD_ROOT`

Run command after values are filled:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "platform/java-backend/scripts/check_production_env_preflight.ps1" -EnvFile "<filled-untracked-env-file>" -RequireWritableStorage
```

### 2. Current/Target DB Flyway Approval

Needed to close Go 2 and actually apply Java Flyway migrations to the current/target DB.

Current read-only readiness status:

- backup file check: passed,
- backup bytes: `83385959`,
- target DB identity check: passed,
- DB-name safety check: passed,
- only blocker: approval text missing.

Exact approval phrase required:

```text
I_APPROVE_FLYWAY_ON_CURRENT_DB_AFTER_BACKUP
```

Without that exact phrase, Flyway must not be run against the current/shared DB.

### 3. Manual Business UAT Sign-Off

Needed to close Go 3 final acceptance.

Use the matrix:

```text
docs/java-go31-module-uat-write-flow-matrix.md
```

Minimum sign-off statement needed from you after testing:

```text
I approve Java backend manual UAT for production cutover. No blocker or critical defects remain.
```

If there are defects, provide:

- module name,
- screen/route,
- expected result,
- actual result,
- severity: `Blocker`, `Critical`, `Major`, or `Minor`.

### 4. Final Cutover Approval

Needed only after env preflight, DB Flyway, automated UAT, readiness gate, and manual UAT sign-off pass.

Minimum approval statement:

```text
I approve switching production traffic to the Java backend while keeping Python rollback available.
```

### 5. Stabilization Window Decision

Needed before Python backend retirement.

Recommended default:

```text
Keep Python rollback for 7 days after Java cutover.
```

Python cleanup should not start until this window is complete and user approval is recorded.

## Current Remaining Blockers

| Blocker | Owner | Status |
| --- | --- | --- |
| Real production env values | User/deployment owner | Pending |
| Exact Flyway approval phrase | User/DB owner | Pending |
| Manual business UAT sign-off | User/business owner | Pending |
| Final cutover approval | User/business owner | Pending |
| Python rollback stabilization decision | User/technical owner | Pending |

## Guardrail

Current/shared DB remains unmigrated by Flyway. Do not treat a casual "go ahead" as approval for current DB Flyway migration.

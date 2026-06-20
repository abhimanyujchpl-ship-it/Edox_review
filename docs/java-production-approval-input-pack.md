# Java Production Approval Input Pack

Date: 2026-06-20

Purpose: list the exact inputs needed from the user/business owner to close Java production readiness. This file does not contain secrets and should not be used to store passwords or tokens.

## What I Can Continue Without More Input

- Keep Java code, scripts, and docs aligned.
- Rerun read-only health/readiness gates.
- Rerun clone-backed frontend UAT and stability probes.
- Prepare command shapes and evidence tables.
- Keep Python rollback and Java cutover docs ready.

## Remaining Input Needed

### 1. Real Production Or Target Env Values

Needed to close Go 1 production preflight. This is the remaining blocker before production traffic can honestly be switched to Java.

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

## Completed Approval Evidence

### 2. Current/Target DB Flyway Approval

Completed on 2026-06-20. This section is retained as audit evidence.

Final status:

- backup file check: passed,
- backup bytes: `83385959`,
- target DB identity check: passed,
- DB-name safety check: passed,
- exact approval text received,
- guarded Flyway migration exited with `BUILD SUCCESS`,
- post-migration frontend UAT passed with `2 passed`.

Approval phrase received:

```text
I_APPROVE_FLYWAY_ON_CURRENT_DB_AFTER_BACKUP
```

Without that exact phrase, Flyway would not have been run against the current/shared DB.

### 3. Manual Business UAT Sign-Off

Completed on 2026-06-20.

Use the matrix:

```text
dump/docs/03-java-history/java-go31-module-uat-write-flow-matrix.md
```

Sign-off statement received:

```text
I approve Java backend manual UAT for production cutover. No blocker or critical defects remain.
```

If new defects are found during stabilization, provide:

- module name,
- screen/route,
- expected result,
- actual result,
- severity: `Blocker`, `Critical`, `Major`, or `Minor`.

### 4. Final Cutover Approval

Completed on 2026-06-20, with actual traffic switch still blocked until production env preflight passes.

Approval statement received:

```text
I approve switching production traffic to the Java backend while keeping Python rollback available.
```

### 5. Stabilization Window Decision

Needed before Python backend retirement.

Approved decision:

```text
Keep Python rollback for 7 days after Java cutover.
```

Python cleanup should not start until this window is complete and user approval is recorded.

## Current Remaining Blockers

| Blocker | Owner | Status |
| --- | --- | --- |
| Real production env values | User/deployment owner | Pending |
| Exact Flyway approval phrase | User/DB owner | Completed on 2026-06-20 |
| Manual business UAT sign-off | User/business owner | Completed on 2026-06-20 |
| Final cutover approval | User/business owner | Completed on 2026-06-20, blocked only by env preflight |
| Python rollback stabilization decision | User/technical owner | Completed: 7 days after Java cutover |

## Guardrail

Current/shared DB was migrated by Flyway on 2026-06-20 after the exact approval text was received. Future schema-changing current/production DB operations still require explicit backup evidence and approval; do not treat a casual "go ahead" as approval for a new destructive or schema-changing database operation.

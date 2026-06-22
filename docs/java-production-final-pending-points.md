# Java Production Final Pending Points

Date: 2026-06-20

Current status: Java runtime and frontend-over-Java automated checks are passing on the Flyway-migrated local Java target DB. The local production preflight and final cutover readiness gate now pass. Before real deployment, replace the production-shaped local env values with the actual HTTPS frontend origin, agent secret, and storage paths.

Approval/input pack:

```text
docs/java-production-approval-input-pack.md
```

## Pending Points

| ID | Pending point | Why it matters | Current status |
| --- | --- | --- | --- |
| P1 | Production environment preflight with real values | Confirms production profiles, DB env, HTTPS CORS, secrets, request limits, and storage roots before startup. | Passed locally on 2026-06-22 after updating `.env`; replace the validation origin/token/storage paths with real deployment values before live traffic. |
| P2 | Current/target DB Flyway approval and execution | Current/shared DB needed Java Flyway state tables before state-backed routes could fully run there. | Completed on 2026-06-20 after exact approval text. Guarded migration exited `BUILD SUCCESS`; post-migration UAT passed. |
| P3 | Manual business UAT sign-off | Automated UAT passed, and business owner approval is needed before cutover. | Completed by user approval: "I approve Java backend manual UAT for production cutover. No blocker or critical defects remain." |
| P4 | Final cutover approval | Switch production traffic to Java only after P1 to P3 are closed. | Approved by user; local final gate passed with `-ProductionEnvPreflightPassed`. |
| P5 | Python backend retirement/reference archive | Keeps old Python backend code available for lookup without treating it as an active runtime. | Completed by user decision. Python backend is archived at `dump/python-backend-reference/` for reference only. |
| P6 | Final production gate rerun | Confirms production env preflight is recorded before production traffic switch. | Completed locally on 2026-06-22; repeat with real production env values before live cutover. |

## Current Gate Result

2026-06-22 final local gate command:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "platform/java-backend/scripts/check_cutover_readiness_gate.ps1" -JavaBaseUrl http://127.0.0.1:8126 -FrontendBaseUrl http://127.0.0.1:5513 -RequireFlywayReady -ManualUatSignedOff -CurrentDbFlywayApproved -Username sai -Password "<password>"
```

Runtime checks passed:

- direct Java health,
- direct Java DB readiness on the migrated current/target DB,
- frontend `/api` proxy to Java,
- frontend Java DB readiness,
- direct Java login,
- frontend-proxy login.

Latest local gate status: `passed`.

## Go 1 Status

Go 1 production env preflight passed locally with production-shaped values. The real deployment env must still replace the local validation origin/token/storage values.

Latest checks on 2026-06-22:

- Updated `.env` preflight result: `passed`.
- Writable storage check: `passed` for upload/export/download roots.
- Flyway setting for normal startup: `EDOX_FLYWAY_ENABLED=false`.

Use this command after filling an untracked env file:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "platform/java-backend/scripts/check_production_env_preflight.ps1" -EnvFile "<filled-untracked-env-file>" -RequireWritableStorage
```

The commit-safe blank template is:

```text
platform/java-backend/production.env.example
```

Values still required to close Go 1:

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

## Required Close Order

1. Supply final production env values and run `check_production_env_preflight.ps1`.
2. Rerun the cutover readiness gate after the env preflight passes, adding `-ProductionEnvPreflightPassed -FailOnBlocker`.
3. Switch production traffic to Java under the already approved cutover plan.
4. Keep `dump/python-backend-reference/` available for source reference only if Java behavior needs comparison.

## Go 2 Status

Go 2 current/target DB Flyway migration is complete.

Latest checks on 2026-06-20:

- Read-only readiness script parser check: `passed`.
- Backup evidence check: `passed`, `83385959` bytes.
- Target DB identity check: `passed`.
- Database name safety check: `passed`.
- Exact approval text: received.
- Guarded Flyway migration: `BUILD SUCCESS`.
- Post-migration frontend UAT runner: `2 passed`.
- Post-migration stability probe: `73` requests, `0` failures.

Command shape used:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "platform/java-backend/scripts/check_current_db_flyway_readiness.ps1" -BackupFile ".tmp/flyway-rehearsal/edox_pre_flyway_backup_clone_20260620_v1.dump" -ExpectedDatabaseIdentity "<target-db-identity>"
```

## Guardrail

Current/target DB Flyway migration was executed after receiving the exact approval text:

```text
I_APPROVE_FLYWAY_ON_CURRENT_DB_AFTER_BACKUP
```

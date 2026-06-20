# Java Production Final Pending Points

Date: 2026-06-20

Current status: Java runtime and frontend-over-Java automated checks are passing on the Flyway-migrated local clone. Final production readiness is blocked by approval and environment gates, not by an open Java build failure.

Approval/input pack:

```text
docs/java-production-approval-input-pack.md
```

## Pending Points

| ID | Pending point | Why it matters | Current status |
| --- | --- | --- | --- |
| P1 | Production environment preflight with real values | Confirms production profiles, DB env, HTTPS CORS, secrets, request limits, and storage roots before startup. | In progress. Blank template added at `platform/java-backend/production.env.example`; pending real production env/secrets. Synthetic preflight passed only for script validation. |
| P2 | Current/target DB Flyway approval and execution | Current/shared DB still needs Java Flyway state tables before state-backed routes can fully run there. | In progress. Read-only readiness check passed for backup, target identity, and DB-name safety; still blocked by missing exact approval phrase. Current/shared DB remains untouched. |
| P3 | Manual business UAT sign-off | Automated UAT passed, but business owner still needs to accept workflows module by module. | Pending user/business sign-off and defect register closure. |
| P4 | Final cutover approval | Switch production traffic to Java only after P1 to P3 are closed. | Pending approval. Local cutover/rollback rehearsal passed. |
| P5 | Post-cutover stabilization window | Python rollback should stay available until Java is accepted in production for the agreed period. | Pending cutover and stabilization decision. |
| P6 | Optional Python retirement cleanup | Remove/archive Python backend only after rollback is no longer required. | Optional pending; do not start before P5 closes. |

## Current Gate Result

2026-06-20 credentialed gate command:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "platform/java-backend/scripts/check_cutover_readiness_gate.ps1" -RequireFlywayReady -RequirePythonRollback -Username sai -Password "<password>"
```

Runtime checks passed:

- direct Java health,
- direct Java DB readiness,
- Java Flyway readiness version `10`, state `SUCCESS`,
- frontend `/api` proxy to Java,
- frontend Java DB readiness,
- Python rollback reachability,
- direct Java login,
- frontend-proxy login.

Gate status remains `blocked` because:

- manual business UAT sign-off is not recorded,
- current/target DB Flyway migration approval is not recorded,
- production environment preflight pass is not recorded.

## Go 1 Status

Go 1 production env preflight is prepared but cannot be closed without real values.

Latest checks on 2026-06-20:

- Current shell preflight result: `failed`, expected because production env values are not loaded.
- Blank template preflight result: `failed`, expected because values are intentionally empty.
- Parser check result: `passed`.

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
2. Take/verify current DB backup and approve Flyway using the guarded runbook. Use `check_current_db_flyway_readiness.ps1` for a read-only precheck.
3. Run current/target DB Flyway migration only through the guarded script.
4. Run frontend Java UAT and cutover readiness gate against the migrated target.
5. Record manual UAT sign-off or defects.
6. Approve final cutover.
7. Keep Python rollback until the agreed stabilization window is complete.

## Go 2 Status

Go 2 current/target DB Flyway readiness is prepared but cannot execute migration without the exact approval phrase.

Latest checks on 2026-06-20:

- Read-only readiness script parser check: `passed`.
- Backup evidence check: `passed`, `83385959` bytes.
- Target DB identity check: `passed`.
- Database name safety check: `passed`.
- Readiness result: `blocked`.
- Only blocker: exact approval text is not recorded.
- Flyway execution: not run.

Command shape used:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "platform/java-backend/scripts/check_current_db_flyway_readiness.ps1" -BackupFile ".tmp/flyway-rehearsal/edox_pre_flyway_backup_clone_20260620_v1.dump" -ExpectedDatabaseIdentity "<target-db-identity>"
```

## Guardrail

Current/shared DB Flyway migration still requires the exact approval text:

```text
I_APPROVE_FLYWAY_ON_CURRENT_DB_AFTER_BACKUP
```

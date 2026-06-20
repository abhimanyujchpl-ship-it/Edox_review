# Java Production Final Pending Points

Date: 2026-06-20

Current status: Java runtime and frontend-over-Java automated checks are passing on the Flyway-migrated current/target DB. Final production readiness is blocked by the production environment preflight, not by an open Java build failure or DB migration blocker.

Approval/input pack:

```text
docs/java-production-approval-input-pack.md
```

## Pending Points

| ID | Pending point | Why it matters | Current status |
| --- | --- | --- | --- |
| P1 | Production environment preflight with real values | Confirms production profiles, DB env, HTTPS CORS, secrets, request limits, and storage roots before startup. | Still pending. Current env has local HTTP origins and placeholder agent token; real HTTPS frontend origin and production-safe values are still needed. |
| P2 | Current/target DB Flyway approval and execution | Current/shared DB needed Java Flyway state tables before state-backed routes could fully run there. | Completed on 2026-06-20 after exact approval text. Guarded migration exited `BUILD SUCCESS`; post-migration UAT passed. |
| P3 | Manual business UAT sign-off | Automated UAT passed, and business owner approval is needed before cutover. | Completed by user approval: "I approve Java backend manual UAT for production cutover. No blocker or critical defects remain." |
| P4 | Final cutover approval | Switch production traffic to Java only after P1 to P3 are closed. | Approved by user, but execution remains blocked until P1 production env preflight passes. |
| P5 | Post-cutover stabilization window | Python rollback should stay available until Java is accepted in production for the agreed period. | Approved: keep Python rollback for 7 days after Java cutover. |
| P6 | Optional Python retirement cleanup | Remove/archive Python backend only after rollback is no longer required. | Optional pending; do not start before P5 closes. |

## Current Gate Result

2026-06-20 post-migration credentialed gate command:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "platform/java-backend/scripts/check_cutover_readiness_gate.ps1" -RequirePythonRollback -ManualUatSignedOff -CurrentDbFlywayApproved -Username sai -Password "<password>"
```

Runtime checks passed:

- direct Java health,
- direct Java DB readiness on the migrated current/target DB,
- frontend `/api` proxy to Java,
- frontend Java DB readiness,
- Python rollback reachability,
- direct Java login,
- frontend-proxy login.

Latest gate status remains `blocked` because:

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
2. Rerun the cutover readiness gate after the env preflight passes.
3. Switch production traffic to Java under the already approved cutover plan.
4. Keep Python rollback available for 7 days after cutover.
5. Start optional Python cleanup only after the stabilization window closes and the user approves retirement.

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

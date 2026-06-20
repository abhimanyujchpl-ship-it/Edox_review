# Java Production Final Pending Points

Date: 2026-06-20

Current status: Java runtime and frontend-over-Java automated checks are passing on the Flyway-migrated local clone. Final production readiness is blocked by approval and environment gates, not by an open Java build failure.

## Pending Points

| ID | Pending point | Why it matters | Current status |
| --- | --- | --- | --- |
| P1 | Production environment preflight with real values | Confirms production profiles, DB env, HTTPS CORS, secrets, request limits, and storage roots before startup. | Pending real production env/secrets. Synthetic preflight passed only for script validation. |
| P2 | Current/target DB Flyway approval and execution | Current/shared DB still needs Java Flyway state tables before state-backed routes can fully run there. | Pending exact approval phrase and backup-backed execution. Current/shared DB remains untouched. |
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

## Required Close Order

1. Supply final production env values and run `check_production_env_preflight.ps1`.
2. Take/verify current DB backup and approve Flyway using the guarded runbook.
3. Run current/target DB Flyway migration only through the guarded script.
4. Run frontend Java UAT and cutover readiness gate against the migrated target.
5. Record manual UAT sign-off or defects.
6. Approve final cutover.
7. Keep Python rollback until the agreed stabilization window is complete.

## Guardrail

Current/shared DB Flyway migration still requires the exact approval text:

```text
I_APPROVE_FLYWAY_ON_CURRENT_DB_AFTER_BACKUP
```

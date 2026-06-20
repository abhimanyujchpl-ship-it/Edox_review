# Go35 Cutover And Rollback Rehearsal

Date: 2026-06-20

Scope: prove the local production-style switch to Java and rollback to Python are both repeatable while keeping Flyway disabled on the shared/current DB.

## Cutover Method

The approved local cutover method remains frontend proxy switching:

- Java backend runs on `8126`.
- Python rollback backend stays on `8116`.
- Single frontend stays on `5513`.
- Frontend Java mode proxies `/api` to `http://127.0.0.1:8126`.
- Frontend Python rollback mode proxies `/api` to `http://127.0.0.1:8116`.

This avoids deleting Python, swapping backend ports, or running Flyway on the shared/current DB before final approval.

## Rehearsal Script

Script:

```text
platform/java-backend/scripts/run_cutover_rollback_rehearsal.ps1
```

Full local rehearsal with browser login smoke:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "platform/java-backend/scripts/run_cutover_rollback_rehearsal.ps1" -StartJava -Username sai -Password "Sai2.0"
```

API-only rehearsal:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "platform/java-backend/scripts/run_cutover_rollback_rehearsal.ps1" -StartJava -Username sai -Password "Sai2.0" -SkipBrowser
```

By default, the script restores the frontend back to Java mode at the end. Use `-LeaveFrontendOnPython` only when intentionally testing rollback mode.

## What The Script Checks

- Starts packaged Java backend when `-StartJava` is supplied.
- Confirms Java `/actuator/health`.
- Confirms Java `/api/java-backend/db-readiness`.
- Confirms Java login when credentials are supplied.
- Confirms Python rollback API reachability.
- Confirms Python login when credentials are supplied.
- Starts frontend in Java mode.
- Runs Playwright login smoke against frontend Java mode unless `-SkipBrowser` is supplied.
- Starts frontend in Python rollback mode.
- Runs Playwright login smoke against frontend Python mode unless `-SkipBrowser` is supplied.
- Restores frontend to Java mode unless `-LeaveFrontendOnPython` is supplied.

## Go/No-Go Criteria

Go for Java-mode UAT when:

- Java health is `UP`.
- Java DB readiness returns `ready` or a controlled configured state.
- Java login succeeds for `sai`.
- Frontend Java mode login succeeds.
- Python rollback API is reachable.
- Frontend Python rollback login succeeds.
- No Flyway migration is run against the shared/current DB during rehearsal.

No-go when:

- Java cannot start or health is down.
- Login/current-user fails in Java.
- Frontend Java mode cannot authenticate.
- Python rollback cannot be restored.
- Any production-blocking Go31 manual UAT defect is open.
- Payroll orphan cleanup is required for the selected production constraint level and has not been approved.

## Rollback Commands

Rollback frontend to Python:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "platform/frontend/run_frontend_5513_python.ps1"
```

Restore frontend to Java:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "platform/frontend/run_frontend_5513_java.ps1"
```

## Production Decision

This Go35 rehearsal proves the local operational switch. It does not by itself approve production cutover.

Production cutover still requires:

- user sign-off after frontend business UAT,
- backup/restore readiness,
- final production environment values,
- decision on whether/when Flyway runs against the production DB,
- accepted rollback window for Python.

## Readiness Gate

Use the read-only cutover readiness gate to summarize runtime checks and remaining approval blockers:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "platform/java-backend/scripts/check_cutover_readiness_gate.ps1" -RequireFlywayReady -RequirePythonRollback
```

Details:

```text
docs/java-cutover-readiness-gate.md
```

## Current Verification

Local rehearsal command:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "platform/java-backend/scripts/run_cutover_rollback_rehearsal.ps1" -StartJava -Username sai -Password "Sai2.0"
```

Result:

- status: `passed`
- Java backend: `http://127.0.0.1:8126`
- Python rollback: `http://127.0.0.1:8116`
- frontend: `http://127.0.0.1:5513`
- Java health: passed
- Java DB readiness: passed
- Java API login: passed
- Python rollback reachability: passed with HTTP `200`
- Python rollback API login: passed
- frontend cutover to Java: passed
- frontend Java login smoke: passed
- frontend rollback to Python: passed
- frontend Python login smoke: passed
- frontend restored to Java: passed

Follow-up authenticated stability probe after packaged Java restart:

- requests: `73`
- failures: `0`
- average duration: `368.47 ms`
- maximum duration: `5134 ms`

Cutover readiness gate:

- Script added: `platform/java-backend/scripts/check_cutover_readiness_gate.ps1`.
- The gate is read-only and does not switch frontend mode or run Flyway.
- Parser check passed.
- Runtime gate returned expected status `blocked` before final approvals.
- Runtime checks passed for direct Java health, direct Java DB readiness, frontend proxy to Java, Flyway version `10` state `SUCCESS`, and Python rollback reachability.
- Remaining blockers are manual business UAT sign-off, current/target DB Flyway approval, and production env preflight pass.

# Java Cutover Readiness Gate

Date: 2026-06-20

Purpose: provide one read-only status check before Java cutover. The gate does not run Flyway, does not change frontend mode, and does not create business records.

## Script

```text
platform/java-backend/scripts/check_cutover_readiness_gate.ps1
```

The script checks:

- direct Java health,
- direct Java DB readiness,
- frontend `/api` proxy reaches Java,
- optional Flyway readiness,
- optional Python rollback reachability when rollback is still part of the operating plan,
- optional login smoke when credentials are supplied,
- remaining decision gates: manual UAT sign-off, current/target DB Flyway approval, and production env preflight pass.

## Local Runtime Check

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "platform/java-backend/scripts/check_cutover_readiness_gate.ps1" -RequireFlywayReady
```

Expected status before final approvals:

```text
blocked
```

That is correct until the remaining decision gates are explicitly closed.

## Final Gate Shape

Only after manual UAT, production env preflight, and current/target DB migration approval are complete:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "platform/java-backend/scripts/check_cutover_readiness_gate.ps1" -RequireFlywayReady -ManualUatSignedOff -CurrentDbFlywayApproved -ProductionEnvPreflightPassed -FailOnBlocker
```

Supplying `-Username` and `-Password` adds direct Java and frontend-proxy login smoke checks. Login may create a normal auth session row, but it does not create business data.

## Important Boundary

This gate does not approve or execute current DB migration. Current/shared DB Flyway migration still requires:

```text
docs/java-current-db-flyway-migration-runbook.md
```

and the exact guarded approval text:

```text
I_APPROVE_FLYWAY_ON_CURRENT_DB_AFTER_BACKUP
```

## Latest Verification

2026-06-20:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "platform/java-backend/scripts/check_cutover_readiness_gate.ps1" -RequireFlywayReady -RequirePythonRollback
```

Result: `blocked`, as expected before final approvals.

Runtime checks passed:

- direct Java health,
- direct Java DB readiness,
- Java Flyway readiness version `10`, state `SUCCESS`,
- frontend `/api` proxy reached Java,
- frontend Java DB readiness reported Flyway version `10`, state `SUCCESS`,
- Python rollback reachability returned HTTP `200`.

Initial remaining blockers before approvals:

- manual business UAT sign-off is not recorded,
- current/target DB Flyway migration approval is not recorded,
- production environment preflight pass is not recorded.

2026-06-20 credentialed rerun:

- command included `-Username sai -Password "<password>"`,
- direct Java login passed,
- frontend-proxy login passed,
- status remained `blocked` at that time only because the same three approval/sign-off items were still open.

2026-06-20 post-migration rerun:

- current/target DB Flyway migration approval recorded,
- manual UAT approval recorded,
- direct Java health passed,
- direct Java DB readiness passed,
- frontend `/api` proxy to Java passed,
- Python rollback reachability passed,
- direct Java login passed,
- frontend-proxy login passed,
- status remained `blocked` only because production environment preflight pass is not recorded.

2026-06-22 final local rerun after Python backend retirement decision:

- command used `-RequireFlywayReady -ManualUatSignedOff -CurrentDbFlywayApproved -Username sai -Password "<password>"`,
- direct Java health passed,
- direct Java DB readiness passed with Flyway version `10`, state `SUCCESS`,
- frontend `/api` proxy to Java passed,
- frontend Java DB readiness passed with Flyway version `10`, state `SUCCESS`,
- direct Java login passed,
- frontend-proxy login passed,
- status remained `blocked` only because production environment preflight pass is not recorded.

2026-06-22 final local rerun after production-preflight pass:

- production-preflight script passed against the updated local `.env`,
- latest Java backend package passed with `95` tests,
- packaged Java was restarted on `8126` with Flyway enabled for validation,
- direct Java health passed,
- direct Java DB readiness passed with Flyway version `11`, state `SUCCESS`,
- frontend `/api` proxy to Java passed,
- frontend Java DB readiness passed with Flyway version `11`, state `SUCCESS`,
- direct Java login passed,
- frontend-proxy login passed,
- status `passed` with `-ProductionEnvPreflightPassed -FailOnBlocker`.

# Java Frontend UAT Runner

Date: 2026-06-20

Purpose: run the repeatable frontend-over-Java UAT checks before current DB migration approval or production cutover.

## Script

```text
platform/frontend/run_java_uat_5513.ps1
```

The runner uses the existing Playwright UAT specs:

- `tests/edox-jw-java-uat-data-entry.smoke.spec.ts`
- `tests/edox-jw-java-uat-boundary-state.smoke.spec.ts`
- `tests/edox-jw-java-uat-sync-agent.smoke.spec.ts`
- `tests/edox-jw-java-access-scope.smoke.spec.ts`

It first checks:

- `GET /api/java-backend/health`
- `GET /api/java-backend/db-readiness`

Then it runs the frontend UAT specs against the single frontend URL.

## Normal Command

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "platform/frontend/run_java_uat_5513.ps1" -BaseUrl "http://127.0.0.1:5513" -Username "sai" -Password "<password>" -RequireFlywayReady
```

Use `-RequireFlywayReady` when running full state-backed UAT on a Flyway-migrated clone or approved target DB. Without Flyway state tables, the boundary/state spec should fail with a clear migration-readiness message.

## Data Written

The UAT intentionally creates new records using timestamp markers, including:

- Master Admin license.
- Team client, project, and task.
- Tracker entity and insurance record.
- Payroll company settings, payout date, and salary structure.
- Books sales invoice.
- 26AS client and year.
- Compliance GST client.
- GST Portal credential/state, payment vendor, and attachment.
- Compliance TDS record and compute state.
- External connector logs and cached file state.
- Sync/Collector pairing and queued automation-agent job.
- KYC registration, party, and contact.
- Assigned-user Admin access assignment, Payroll User mapping, Payroll entity scoping, and Team/Payroll/Compliance access checks.

Run this only on an approved UAT clone or after production cutover approval. Do not run it on a live production DB unless the user wants test records created there.

## Current DB Safety

This runner does not run Flyway and does not change backend configuration. It only uses the currently running frontend/backend pair.

Current/shared DB Flyway migration still requires the guarded current DB runbook and exact approval phrase:

```text
docs/java-current-db-flyway-migration-runbook.md
```

## Latest Verification

2026-06-20:

- Frontend `5513` and Java `8126` were already running against local clone `edox_pre_flyway_backup_clone_20260620_v1`.
- `GET /api/java-backend/db-readiness` reported Flyway enabled, version `10`, state `SUCCESS`.
- Runner command completed with `2 passed` in `19.3s`.
- Post-run Java stability probe passed with `73` requests, `0` failures, average `42.64 ms`, maximum `418 ms`.

2026-06-22:

- Runner spec list was expanded to include the sync-agent slice and assigned-user access-scope slice.
- The matching npm script `test:e2e:java-uat` now runs data-entry, boundary/state, sync-agent, and access-scope specs together.
- Combined npm runner passed against frontend `5513` and Java `8126` with `7 passed` in `24.2s`.
- PowerShell runner with `-RequireFlywayReady` passed against frontend `5513` and Java `8126` with `7 passed` in `18.9s`.

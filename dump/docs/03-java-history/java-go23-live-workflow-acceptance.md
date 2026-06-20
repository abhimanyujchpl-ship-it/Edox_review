# Java Go23 Live Workflow Acceptance

Date: 2026-06-20

Scope: verify that real authenticated user workflows open through the single frontend while `/api` is proxied to the Java backend on `8126`.

## Result

The Java backend and single frontend passed the broader local workflow acceptance slice.

| Area | Result |
| --- | --- |
| Frontend | `platform/frontend` served on `http://127.0.0.1:5513`. |
| Java backend | `platform/java-backend` served on `http://127.0.0.1:8126`. |
| Python backend | Kept available on `http://127.0.0.1:8116` as rollback/reference. |
| User login | `sai` / configured password reached authenticated routes. |
| Master Admin | Master Admin routes opened inside the canonical frontend, not the retired standalone frontend. |
| Flyway | Still disabled by default against the shared/current database. |

## Workflow Coverage Added

Added `platform/frontend/tests/edox-jw-java-user-workflows.smoke.spec.ts`.

The smoke logs in through the browser, seeds the selected company from `/api/companies`, opens core user routes, and fails on:

- browser requests to retired sidecar ports,
- Java API `401`, `403`, or `>=500` responses after login,
- browser page errors,
- route failures,
- visible access-denied/login redirects on protected workflows.

Covered route groups:

- app shell and dashboard,
- Admin license access,
- TRACES and Income Tax external connectors,
- connector companies and sync,
- Compliance TDS,
- Compliance 26AS,
- Compliance GST,
- GST Portal,
- Payroll,
- Tracker,
- Teams,
- Finance Reporting,
- Books,
- Master Admin dashboard, licenses, users, organizations, and settings.

## Backend Adjustments

- Added read-safe fallback for missing Flyway-owned JSONB state tables in:
  - `ConnectorTdsStateService`,
  - `Form26asService`,
  - `GstPortalService`,
  - `WorkstationAgentService`.
- Added frontend-compatible `kpis` and `submodule_status` fields to the Java Compliance TDS landing response.

The fallback is intentionally narrow. It only prevents shared-DB Java-mode acceptance from failing when Flyway-owned state tables are absent because Flyway is disabled. If those tables are missing, writes to those JSONB state stores are not durable. Before accepting Java-owned writes for these state-backed areas, run the Flyway rehearsal on an approved cloned database and confirm the migrations have created the expected tables.

## Verification

Commands run:

```powershell
cd platform/java-backend
..\..\.tmp\apache-maven-3.9.9\bin\mvn.cmd test
```

Result: `76` Java tests passed.

```powershell
cd platform/frontend
$env:PLAYWRIGHT_USERNAME='sai'
$env:PLAYWRIGHT_PASSWORD='Sai2.0'
$env:PLAYWRIGHT_BASE_URL='http://127.0.0.1:5513'
npx.cmd playwright test tests/edox-jw-java-user-workflows.smoke.spec.ts --workers=1
```

Result: `1` live Java workflow test passed.

```powershell
cd platform/frontend
$env:PLAYWRIGHT_USERNAME='sai'
$env:PLAYWRIGHT_PASSWORD='Sai2.0'
$env:PLAYWRIGHT_BASE_URL='http://127.0.0.1:5513'
$env:ALLOW_EXISTING_26AS_SIDECAR='true'
npx.cmd playwright test tests/edox-jw-login.smoke.spec.ts tests/edox-jw-single-surface.smoke.spec.ts tests/edox-jw-tracker-proxy.smoke.spec.ts tests/edox-jw-payroll-proxy.smoke.spec.ts tests/edox-jw-26as-proxy.smoke.spec.ts tests/edox-jw-compliance-gst-proxy.smoke.spec.ts tests/finance-reporting-basis.smoke.spec.ts tests/books-module-nav.smoke.spec.ts tests/edox-jw-java-user-workflows.smoke.spec.ts --workers=1
```

Result: `14` Playwright tests passed.

```powershell
cd platform/frontend
$env:PLAYWRIGHT_BASE_URL='http://127.0.0.1:5513'
npx.cmd playwright test tests/edox-jw-single-surface-static.spec.ts --workers=1
```

Result: `3` static single-surface guard tests passed.

## Current Runtime Position

For Java acceptance, keep:

- Java backend: `8126`
- Python backend rollback: `8116`
- Single frontend: `5513`, launched with `run_frontend_5513_java.ps1`

## Remaining Acceptance Work

- Run user-led workflow testing through the same single frontend while pointed to Java.
- Run Flyway on an approved cloned database with `scripts\run_flyway_clone_rehearsal.ps1 -ConfirmClone`.
- Confirm state-backed writes after Flyway creates the Java-owned state tables.
- Decide the final production cutover path only after user acceptance and Flyway clone rehearsal are both complete.

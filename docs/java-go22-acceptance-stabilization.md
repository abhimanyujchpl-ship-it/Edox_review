# Java Go22 Acceptance Stabilization

Date: 2026-06-20

Scope: stabilize the local Java-mode acceptance path where the single frontend on `5513` proxies `/api` to the Java backend on `8126`.

## Result

The Java backend and single frontend passed the current local acceptance smoke set in Java mode.

| Area | Result |
| --- | --- |
| Frontend | `platform/frontend` served on `http://127.0.0.1:5513` and proxied `/api` to Java. |
| Java backend | `platform/java-backend` served on `http://127.0.0.1:8126`. |
| Python backend | Kept available on `http://127.0.0.1:8116` as rollback/reference. |
| Flyway | Still disabled by default for the shared/current database. |
| Browser surface | Static guard confirms Master Admin remains inside the canonical platform frontend. |

## Stabilization Changes

- Fixed Java SQL composition where dynamic `WHERE` clauses could join directly into `ORDER BY`.
- Disabled PostgreSQL server-side prepared statements by default with `EDOX_DB_PREPARE_THRESHOLD=0` fallback, because the current proxy/pooled connection path produced intermittent bind-format errors during repeated auth/current-user reads.
- Batched company delete-readiness metadata for the companies list so the endpoint avoids per-row dependent-count queries and degrades safely if optional legacy dependency checks are unavailable.
- Adjusted Finance Reporting shell endpoints so the frontend receives arrays or summary objects where it expects those shapes.
- Made the frontend Java/Python launcher set its working directory to `platform/frontend` before starting Vite.
- Hardened the Finance and Books Playwright smoke specs for Java-mode execution.
- Ignored root `.vite/` and `test-results/` runtime artifacts.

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
$env:ALLOW_EXISTING_26AS_SIDECAR='true'
npx.cmd playwright test tests/edox-jw-login.smoke.spec.ts tests/edox-jw-single-surface.smoke.spec.ts tests/edox-jw-tracker-proxy.smoke.spec.ts tests/edox-jw-payroll-proxy.smoke.spec.ts tests/edox-jw-26as-proxy.smoke.spec.ts tests/edox-jw-compliance-gst-proxy.smoke.spec.ts tests/finance-reporting-basis.smoke.spec.ts tests/books-module-nav.smoke.spec.ts --workers=1
```

Result: `13` Playwright tests passed.

```powershell
cd platform/frontend
$env:PLAYWRIGHT_BASE_URL='http://127.0.0.1:5513'
npx.cmd playwright test tests/edox-jw-single-surface-static.spec.ts --workers=1
```

Result: `3` static single-surface guard tests passed.

Focused checks also passed:

- Finance Reporting basis smoke: `2` passed.
- Books module navigation smoke: `1` passed.
- Repeated Java `/api/auth/me` checks returned `200`.
- Repeated Java `/api/companies?workspace_id=19` checks returned `200`.

## Current Runtime Position

For Java acceptance, keep:

- Java backend: `8126`
- Python backend rollback: `8116`
- Single frontend: `5513`, launched with `run_frontend_5513_java.ps1`

Rollback remains:

```powershell
cd platform/frontend
.\run_frontend_5513_python.ps1
```

## Remaining Acceptance Work

- User workflow testing through the real browser UI while pointed to Java.
- Flyway rehearsal against an approved cloned database with `scripts\run_flyway_clone_rehearsal.ps1 -ConfirmClone`.
- Final decision on production cutover method after user acceptance.

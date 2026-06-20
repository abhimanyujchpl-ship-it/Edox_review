# Java Go19 Parity Report

Date: 2026-06-20

Scope: cross-domain Java backend parity and frontend single-surface readiness before cutover preparation.

## Runtime Used

- Java backend: `http://127.0.0.1:8126`
- Java profile: `db`
- Flyway during live smoke: disabled
- Python backend retained: `http://127.0.0.1:8116`
- Frontend retained: `http://127.0.0.1:5513`

## Code Fixes From Go19

- Compliance GST catch-all controller mapping now accepts plain GET requests without requiring a `Content-Type` header.
- Compliance GST workspace scope lookup now tolerates the current `workspace_licenses` schema by selecting `*` and reading whichever workspace-name column exists.
- Payroll health now returns `backend: platform` to preserve the existing frontend smoke-test contract.
- Added `JavaFrontendParityReadinessTest` to guard high-risk Java route prefixes and prevent hardcoded legacy sidecar ports in Java source.
- Added `ALLOW_EXISTING_26AS_SIDECAR=true` support to the 26AS Playwright smoke test so Java API parity can be verified while the old 26AS sidecar is still running. The default behavior remains strict.

## Verification Results

- Java unit/integration tests: passed.
  Command: `..\..\.tmp\apache-maven-3.9.9\bin\mvn.cmd test`
  Result: `Tests run: 76, Failures: 0, Errors: 0, Skipped: 0`

- Python contract-readiness document test: passed.
  Command: `python platform/backend/tests/test_java_api_contract_readiness.py`
  Result: `Ran 6 tests in 0.006s - OK`

- Frontend static single-surface guard: passed.
  Command: `npx.cmd playwright test tests/edox-jw-single-surface-static.spec.ts`
  Result: `3 passed`

- Java API module smokes against `8126`: passed when run as targeted module checks.
  Commands:
  - Payroll, Tracker, Compliance GST: `npx.cmd playwright test tests/edox-jw-payroll-proxy.smoke.spec.ts tests/edox-jw-tracker-proxy.smoke.spec.ts tests/edox-jw-compliance-gst-proxy.smoke.spec.ts`
  - 26AS: `ALLOW_EXISTING_26AS_SIDECAR=true npx.cmd playwright test tests/edox-jw-26as-proxy.smoke.spec.ts`
  Result: Payroll, Tracker, 26AS, and Compliance GST all passed against Java `8126`.

- Master Admin login shape against Java `8126`: passed.
  Result: access token present, token type `bearer`, role `MASTER_ADMIN`.

- Browser single-surface smoke against frontend `5513`: passed.
  Command: `npx.cmd playwright test tests/edox-jw-single-surface.smoke.spec.ts --workers=1`
  Result: `5 passed` for GST Portal, Tracker, Compliance GST, Payroll, and Master Admin.

## High-Risk Shape Summary

- Auth: normal login passed through Java during API module smokes.
- Master Admin: Java login passed and browser page stayed on the platform surface.
- Payroll: Java API smoke passed; health response remains `module: Payroll`, `status: ready`, `backend: platform`.
- 26AS: Java API smoke passed with the explicit old-sidecar allowance.
- GST Portal: Java service tests and browser single-surface smoke passed; GST Portal stays separate from Compliance GST.
- Compliance GST: Java API smoke passed for platform entities after controller and workspace-scope fixes.
- Sync and automation agents: Java tests passed; browser/workstation automation remains an explicit boundary.

## Accepted Differences And Remaining Notes

- The old 26AS sidecar on port `3310` is reachable in this environment. That is expected while the old application stack remains running. The default 26AS smoke still fails if this sidecar is reachable; only the explicit `ALLOW_EXISTING_26AS_SIDECAR=true` migration mode skips that assertion.
- The running frontend on `5513` is still proxied to Python `8116`. Java API smokes were therefore run directly against `8126`. Full UI-over-Java smoke belongs to Go20 cutover preparation after deciding whether to switch the Vite proxy target, port-swap, or use a reverse proxy.
- Running all API module smoke specs in one highly repeated login burst can intermittently hit Java auth `503` while the live Java pool is capped for safety. Running the module smokes as targeted checks passed.
- No Flyway migration was applied to the shared database during Go19.

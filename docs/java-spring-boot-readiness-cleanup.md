# Java Spring Boot Readiness Cleanup

This tracker covers the cleanup needed after the single frontend/backend consolidation and before starting the Java Spring Boot backend migration.

The target remains:

- Single browser entry point: `platform/frontend` on `5513`.
- Single public API entry point: `platform/backend` on `8116`.
- Java Spring Boot should preserve the current platform API contracts instead of following legacy standalone ports.
- Flyway should own schema changes from the first Java foundation slice.

## 9-Go Cleanup Plan

| Go | Area | Target outcome | Status |
| --- | --- | --- | --- |
| 1 | Single-surface cleanup guards | Canonical frontend guards block known legacy sidecar ports, including TRACES `4105`; current legacy references are classified before implementation cleanup. | Completed |
| 2 | External Connectors/TRACES audit | Identify which `modules/External_Connectors/Traces/backend` behavior is still needed by platform routes and which behavior belongs to workstation/browser automation. | Completed |
| 3 | External Connectors/TRACES cleanup | Remove, replace, or explicitly classify the platform backend `4105` handoff so the public backend boundary is clear before Java. | Pending |
| 4 | Master Admin parity | Compare platform Master Admin routes with `master_admin/backend`, then mark the standalone backend/frontend as reference-only if parity is accepted. | Pending |
| 5 | Flyway schema ownership inventory | Map current tables/indexes/startup DDL to owning domains: core/auth, tracker, payroll, 26AS, GST Portal, Compliance GST, TDS, external connectors, automation agent, and sync/collector. | Pending |
| 6 | Runtime DDL cleanup plan | Identify remaining `CREATE TABLE`, `ALTER TABLE`, and `CREATE INDEX` startup code that must move to Flyway before Java owns each domain. | Pending |
| 7 | Data cleanup before constraints | Prepare cleanup/remap plan for known data integrity risks, starting with the 10 orphan `payroll_master_records` rows. | Pending |
| 8 | API contract locking | Add or document contract locks for routes Spring Boot must preserve, including request/response shape and not-found behavior. | Pending |
| 9 | Java-readiness handoff | Produce the final migration checklist, domain order, open risks, and first Spring Boot foundation scope. | Pending |

## Go 1 Result

The canonical frontend single-surface guards now treat TRACES `4105` as a forbidden direct browser sidecar port, alongside the already-blocked legacy ports for 26AS, Payroll, Tracker, Master Admin, and Compliance GST.

Current classification:

- Legacy standalone folders may still contain their own default ports because they are reference/parity sources.
- Docs may still mention legacy ports for historical context and retirement planning.
- Workstation agents remain separate by design when they need local browser, CAPTCHA, OTP, download, or Tally access.
- The remaining implementation concern for single-backend purity is the server-side TRACES handoff in `platform/backend/app/modules/external-connectors/services/traces_service.py`, which is scheduled for Go 2 and Go 3.

## Go 2 Result

The External Connectors/TRACES audit is recorded in `docs/external-connectors-traces-audit.md`.

Decision for Java readiness:

- Keep `/api/external-connectors/traces/*` as the public backend contract.
- Keep platform-owned entity access, DB cache/history, archived file serving, and status summaries in the backend.
- Treat live TRACES browser work as a workstation/browser automation boundary, not as Spring Boot business logic.
- Keep Node `4105` only as a temporary local automation adapter until Go 3 decides the cleanup/classification path.
- Do not expose `4105` to browser traffic and do not rewrite the Playwright automation directly in Java.

Go 3 should explicitly classify or replace the current `ensure_traces_node_server()` auto-start behavior in `platform/backend/app/modules/external-connectors/services/traces_service.py`.

## Verification

Run from `platform/frontend`:

```powershell
npx.cmd playwright test tests/edox-jw-single-surface-static.spec.ts
```

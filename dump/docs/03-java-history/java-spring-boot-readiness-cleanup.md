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
| 3 | External Connectors/TRACES cleanup | Remove, replace, or explicitly classify the platform backend `4105` handoff so the public backend boundary is clear before Java. | Completed |
| 4 | Master Admin parity | Compare platform Master Admin routes with `master_admin/backend`, then mark the standalone backend/frontend as reference-only if parity is accepted. | Completed |
| 5 | Flyway schema ownership inventory | Map current tables/indexes/startup DDL to owning domains: core/auth, tracker, payroll, 26AS, GST Portal, Compliance GST, TDS, external connectors, automation agent, and sync/collector. | Completed |
| 6 | Runtime DDL cleanup plan | Identify remaining `CREATE TABLE`, `ALTER TABLE`, and `CREATE INDEX` startup code that must move to Flyway before Java owns each domain. | Completed |
| 7 | Data cleanup before constraints | Prepare cleanup/remap plan for known data integrity risks, starting with the 10 orphan `payroll_master_records` rows. | Completed |
| 8 | API contract locking | Add or document contract locks for routes Spring Boot must preserve, including request/response shape and not-found behavior. | Completed |
| 9 | Java-readiness handoff | Produce the final migration checklist, domain order, open risks, and first Spring Boot foundation scope. | Completed |

## Go 1 Result

The canonical frontend single-surface guards now treat TRACES `4105` as a forbidden direct browser sidecar port, alongside the already-blocked legacy ports for 26AS, Payroll, Tracker, Master Admin, and Compliance GST.

Current classification:

- Legacy standalone folders may still contain their own default ports because they are reference/parity sources.
- Docs may still mention legacy ports for historical context and retirement planning.
- Workstation agents remain separate by design when they need local browser, CAPTCHA, OTP, download, or Tally access.
- The remaining implementation concern for single-backend purity is the server-side TRACES handoff in `platform/backend/app/modules/external-connectors/services/traces_service.py`, which is scheduled for Go 2 and Go 3.

## Go 2 Result

The External Connectors/TRACES audit is recorded in `dump/docs/01-consolidation-history/external-connectors-traces-audit.md`.

Decision for Java readiness:

- Keep `/api/external-connectors/traces/*` as the public backend contract.
- Keep platform-owned entity access, DB cache/history, archived file serving, and status summaries in the backend.
- Treat live TRACES browser work as a workstation/browser automation boundary, not as Spring Boot business logic.
- Keep Node `4105` only as a temporary local automation adapter until Go 3 decides the cleanup/classification path.
- Do not expose `4105` to browser traffic and do not rewrite the Playwright automation directly in Java.

Go 3 should explicitly classify or replace the current `ensure_traces_node_server()` auto-start behavior in `platform/backend/app/modules/external-connectors/services/traces_service.py`.

## Go 3 Result

The TRACES `4105` handoff is now an explicit temporary local adapter policy instead of an unclassified hidden backend dependency.

Code changes:

- `TRACES_LOCAL_AUTOMATION_ENABLED=false` disables local TRACES live browser automation from the platform backend.
- `TRACES_LOCAL_AUTOMATION_AUTO_START=false` keeps the adapter usable only if it is already running and prevents FastAPI from launching Node.
- `TRACES_LOCAL_AUTOMATION_URL` defines the temporary adapter URL; default remains `http://127.0.0.1:4105`.
- Child Node launches are marked with `TRACES_AUTOMATION_BOUNDARY=temporary-local-adapter`.
- Fast status checks return inactive without probing `4105` when local automation is disabled.

Java readiness decision:

- Spring Boot should preserve the `/api/external-connectors/traces/*` contracts.
- Spring Boot should not auto-start Node/Playwright.
- Live portal work should move behind a workstation/browser automation-agent boundary.
- Backend-owned TRACES DB/cache/history/file-serving behavior remains part of the backend migration plan.

## Go 4 Result

The Master Admin Java target is now the platform API contract only. Details are recorded in `dump/docs/01-consolidation-history/master-admin-parity-audit.md`.

Code and docs changes:

- `platform/backend/tests/test_master_admin_contract.py` locks the active platform Master Admin route set under `/api/master-admin/*` plus `/api/auth/master-admin/login`.
- The same test confirms platform Master Admin routes do not use legacy standalone prefixes and that frontend guards still block `8117`, `5514`, and imports from `master_admin`.
- `master_admin/README.md` now marks the standalone backend/frontend as reference-only.

Java readiness decision:

- Spring Boot should implement the platform Master Admin contract, not the standalone `master_admin/backend` service.
- Standalone-only historical routes such as OTP password recovery, SMTP diagnostics, workspace CRUD, license utility actions, and user sync actions are not migration requirements unless explicitly re-approved as platform features.
- Legacy ports `8117` and `5514` must remain outside the public Edox_JW surface.

## Go 5 Result

The Flyway schema ownership inventory is recorded in `dump/docs/02-flyway-database-history/flyway-schema-ownership-inventory.md`.

Code and docs changes:

- Added `platform/backend/tests/test_flyway_schema_ownership_inventory.py` to keep the inventory tied to the current Flyway draft files and the known runtime-DDL source files.
- Confirmed current validated drafts are `V2__tracker_tables.sql`, `V3__payroll_tables.sql`, and `V6__compliance_gst_tables.sql`.
- Classified current runtime DDL sources by owner bucket: platform core/auth/tenancy, TEAM, TDS, External Connectors, 26AS JSONB state, finance reporting, Automation Agent, and Sync/Collector.

Java readiness decision:

- `baselineOnMigrate=true` with baseline version `1` remains the current existing-database plan.
- Go 6 should convert this inventory into a concrete runtime-DDL cleanup plan.
- No Java Spring Boot table should be created from application startup code once its domain is under Flyway ownership.

## Go 6 Result

The runtime DDL cleanup plan is recorded in `dump/docs/02-flyway-database-history/runtime-ddl-cleanup-plan.md`.

Code and docs changes:

- Added `platform/backend/tests/test_runtime_ddl_cleanup_plan.py` to scan `platform/backend/app` and `platform/backend/scripts` for runtime DDL source files and require each one to be listed in the cleanup plan.
- Classified the six current platform runtime-DDL source files: `app/main.py`, `scripts/init_db_schema.py`, TRACES persistence, Income Tax persistence, 26AS JSONB state, and Retail MIS ordering.
- Recorded cleanup sequencing for core platform, TEAM, External Connectors, TDS, 26AS state, and finance/accounting migrations.

Java readiness decision:

- Do not remove `Base.metadata.create_all` globally until the core platform Flyway migration covers all SQLAlchemy tables still created by metadata.
- Use `V7+` for new migrations unless all target environments are confirmed to have not run Flyway yet and lower-number drafts can still be inserted before first migrate.
- Go 7 should focus on data cleanup before constraints, starting with orphan Payroll entity references.

## Go 7 Result

The Payroll cleanup gate before hard constraints is recorded in `dump/docs/02-flyway-database-history/payroll-data-cleanup-before-constraints.md`.

Code and docs changes:

- Ran the read-only Payroll entity audit on 2026-06-19. It still reports the known blocker: only `payroll_master_records` has missing `companies.id` references.
- Added `platform/backend/tests/test_payroll_constraint_cleanup_plan.py` to keep the cleanup plan, read-only audit tool, and current Payroll Flyway draft aligned.
- Confirmed `V3__payroll_tables.sql` intentionally does not add hard `entity_id -> companies(id)` foreign keys yet.

Java readiness decision:

- Do not add hard Payroll company FKs until `tools/audit_payroll_entity_scope.py` exits `0`.
- The actual database cleanup needs business confirmation for whether entity IDs `16`, `17`, and `18` should be remapped, deleted after export, or remapped to an approved archival company.
- Go 8 can proceed with API contract/readiness guards while the data-write decision is pending.

## Go 8 Result

The Java API contract readiness index is recorded in `dump/docs/03-java-history/java-api-contract-readiness.md`.

Code and docs changes:

- Added `platform/backend/tests/test_java_api_contract_readiness.py` to keep the Java handoff route prefixes, router mounts, existing guard matrix, sidecar-port boundary, not-found behavior, and automation boundary decisions aligned.
- Documented the Spring Boot replacement target as the current `platform/backend/app/api/router.py` `/api/*` surface.
- Kept Tracker, Payroll, 26AS, GST Portal, and Compliance GST as platform-native contracts with no catch-all sidecar fallback.
- Reconfirmed that TRACES live browser automation must not be auto-started from Spring Boot and belongs behind an explicit workstation/browser automation boundary.

Java readiness decision:

- Spring Boot should start by preserving the platform `/api/*` contract and introducing Flyway/security/request-context infrastructure before replacing domain implementations.
- Domain-by-domain Java migration should keep the existing backend and frontend guards green or replace them with equivalent Java-side contract tests.
- Go 9 should produce the final Java handoff checklist, domain order, and first Spring Boot foundation scope.

## Go 9 Result

The final Java Spring Boot handoff is recorded in `docs/java-spring-boot-handoff.md`.

Code and docs changes:

- Added `platform/backend/tests/test_java_spring_boot_handoff.py` to keep the final handoff inputs, first Java foundation scope, domain migration order, open risks, and cutover rules aligned.
- Recorded the Java foundation as a parallel backend first, using a non-conflicting local development port such as `8126` while preserving the final `8116` `/api/*` target.
- Listed the domain order: foundation, core/auth/tenancy/Master Admin, Tracker, Accounting/Books/KYC/Reports/Finance Reporting, 26AS, GST Portal, Payroll, Compliance TDS, External Connectors, Automation Agent/Sync/Collector APIs, and Compliance GST.
- Kept Payroll cleanup, runtime DDL, pending 26AS/GST Portal Flyway drafts, TRACES automation, file storage, auth/license parity, and existing database baseline as explicit open risks.

Java readiness decision:

- The 9-go readiness cleanup is complete.
- The next work is the Java Spring Boot foundation slice, not another consolidation cleanup slice.
- FastAPI remains the source of truth and rollback path until Java route groups pass parity tests.

## Verification

Run from `platform/frontend`:

```powershell
npx.cmd playwright test tests/edox-jw-single-surface-static.spec.ts
```

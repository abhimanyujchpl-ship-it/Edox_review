# Edox_JW Single Frontend and Backend Migration

## Current Baseline

- Canonical frontend: `platform/frontend` on `http://127.0.0.1:5513`.
- Canonical backend surface today: `platform/java-backend` on `http://127.0.0.1:8126`.
- Retired Python backend reference: `dump/python-backend-reference/`.
- Internal module services still running during migration: none for Tracker, Payroll, 26AS, GST Portal, or Compliance GST.
- Local env files remain ignored and must not be committed.

## Frontend Consolidation Status

| Area | Current state | Target |
| --- | --- | --- |
| Platform app | Main React shell | Keep as only browser entry point |
| Master Admin | Available at `/master-admin/*` in platform frontend; standalone app is archived under `dump/javascript-legacy-reference/master-admin-standalone` | Canonical URL is `5513/master-admin/login` |
| Tracker | Platform frontend re-exports the legacy Tracker source during migration | Keep inside platform route tree and route API calls through `/api/tracker` |
| GST Portal | Platform frontend re-exports the legacy GST Portal source during migration | Keep inside platform route tree and route API calls through `/api/gst-portal`; Compliance GST calls remain separate under `/api/compliance/gst` |
| 26AS | Platform frontend bridges the legacy 26AS source through `TaxLens26ASBridgePage` | Keep inside platform route tree and route API calls through `/api/compliance_26as` |
| Payroll | UI source is mounted under `platform/frontend/src/modules/PayRoll/*` | Keep inside platform frontend |
| GST Finance Tool client | Separate legacy Vite app archived under `dump/javascript-legacy-reference/compliance-gst-finance-tool/client` | Reference only after Java/platform parity |

## Backend Consolidation Status

| Area | Current state | Target before Java rewrite |
| --- | --- | --- |
| Platform backend | Main API and auth on `8116` | Keep as single public API entry point |
| GST backend | All audited Compliance GST public route groups now run in `platform/backend`, including context, clients/GSTINs, financial years, uploads, database cloud-file handoff, portal candidate file listing, portal preview/apply, GSTR-1/GSTR-2B/GSTR-3B/E-invoice imports, direct books sales/purchases routes/exports/imports, generated GSTR-1 downloads, Books Sales GSTR-1 JSON, File GSTR-1 helpers, all books-import routes, optimized reconciliation-v2 reads, all standard reconciliation routes, all tagging review/manual/auto-tag/restore/all/B2C workflows, foundational reconciliation report reads, compliance/filing-summary data report reads, base dashboard/settings/control/quality/audit report routes, filing report views, advanced/core/operational report groups, IMS summary/records/export/actions/approvals/fetch-history routes, and ledgers/month-close workflows; filing-summary portal fetch and IMS portal browser operations are platform browser-automation boundary responses. The catch-all proxy and legacy sidecar launch/watch dependency are removed, and the first Flyway draft exists and validates at `platform/backend/db/migration/V6__compliance_gst_tables.sql` | Keep Node source reference-only until parity acceptance; Java/Spring Boot can now plan against the stable platform API contract |
| Payroll backend | All known Payroll routes run inside `platform/backend`; the `5106` sidecar proxy/auto-start dependency was removed; first Flyway draft exists at `platform/backend/db/migration/V3__payroll_tables.sql` | Validate Payroll Flyway ownership, then keep Node source reference-only until parity acceptance |
| Tracker backend | Tracker routes run inside `platform/backend`; legacy Node source is not launched by platform scripts; first Flyway draft exists at `platform/backend/db/migration/V2__tracker_tables.sql` | Validate Tracker Flyway ownership and retire legacy source after parity acceptance |
| 26AS backend | Known 26AS public route groups now run in `platform/backend`, including profile, generic data/import/demo, Data Dock upload/preview/save/export, Recon Hub, Credit Link, reconciliation, gaps, TDS Receivables, and Form 26AS portal sync state routes; the proxy fallback and `3310` launch dependency were removed | Keep legacy Node source reference-only until parity acceptance and plan Flyway-owned table split later |
| Master Admin backend | Platform Master Admin routes are the active contract; standalone backend is reference-only after Go 4 parity audit | Java/Spring Boot should implement `/api/master-admin/*` and `/api/auth/master-admin/login`, not the standalone `8117` service |
| Java Spring Boot backend | Go21 local handoff is complete under `platform/java-backend`; Java runs on `8126`, the frontend can proxy `/api` to Java with `platform/frontend/run_frontend_5513_java.ps1`, and rollback to Python uses `platform/frontend/run_frontend_5513_python.ps1` | Keep Java as the local cutover candidate while Python `8116` remains rollback until explicit user acceptance; keep Flyway disabled on the shared/current DB unless running against an approved clone |

Detailed backend classification, merge order, and Flyway preparation are tracked in `docs/backend-consolidation-map.md`.

The Java Spring Boot readiness cleanup sequence is tracked in `dump/docs/03-java-history/java-spring-boot-readiness-cleanup.md`.

## Legacy Standalone Surfaces

These folders are retained for reference or bridge parity while the app is consolidated. They should not be used as browser entry points for Edox_JW.

| Folder | Legacy surface | Canonical replacement |
| --- | --- | --- |
| `dump/javascript-legacy-reference/master-admin-standalone/frontend` | Archived standalone Master Admin UI formerly on `5514` | `platform/frontend` route `/master-admin/*` |
| `dump/javascript-legacy-reference/master-admin-standalone/backend` | Archived standalone Master Admin API formerly on `8117` | `platform/backend` routes under `/api/master-admin/*` and `/api/auth/master-admin/login` |
| `dump/javascript-legacy-reference/compliance-gst-finance-tool/client` | Archived standalone Compliance GST Vite app formerly on `5574` | `platform/frontend` route `/module/compliance/gst/*` |
| `modules/tracker/frontend` | Legacy Tracker source app | Re-exported through `platform/frontend/src/modules/tracker/*` |
| `module/compliance_26AS/frontend` | Legacy 26AS source app | Bridged through `platform/frontend/src/modules/compliance/pages/TaxLens26ASBridgePage.tsx` |

## Next Slices

1. Run longer real workflows through `5513` while `/api` is proxied to Java `8126`.
2. Run Flyway only against an approved cloned database using `platform/java-backend/scripts/run_flyway_clone_rehearsal.ps1 -ConfirmClone`.
3. Choose the final production-style switch after acceptance: script-controlled proxy, backend port swap, or reverse proxy.
4. Keep tightening guards around legacy standalone folders without deleting them prematurely.
5. Keep FastAPI/Python `8116` as rollback until acceptance is complete.

## Completed Slices

- Master Admin canonical URL moved to the platform frontend route `5513/master-admin/login`.
- Tracker frontend defaults now call platform backend `/api/tracker/*`; Vite no longer proxies `/tracker-api` directly to `5201`.
- Embedded 26AS frontend defaults now stay on platform backend `/api/compliance_26as`; direct browser fallback to `3310` was removed.
- Legacy GST Finance Tool client was archived after platform/Java parity; current Compliance GST traffic stays under `/api/compliance/gst`.
- Added a Playwright single-surface smoke test to catch direct browser calls to sidecar ports.
- Platform Master Admin API helper now normalizes local standalone `8117` configuration back to the platform backend `/api`.
- Added a static Playwright guard for canonical frontend source trees to prevent hardcoded sidecar ports and legacy `/tracker-api` usage from coming back.
- Tracker sidecar now requires the platform gateway token for all non-health API routes.
- 26AS no longer starts through platform scripts; `3310` remains only as a forbidden legacy sidecar port in single-surface tests.
- Compliance GST has separate platform-surface smoke coverage from top-level GST Portal.
- Payroll `5106` is included in static and browser single-surface guards; the platform Payroll smoke now expects platform-native health and platform 404 for unknown Payroll routes.
- Platform frontend static tests now prevent imports from the standalone Master Admin app.
- Java readiness cleanup Go 1 added TRACES `4105` to the canonical frontend single-surface guards and recorded the 9-go cleanup plan in `dump/docs/03-java-history/java-spring-boot-readiness-cleanup.md`.
- Java readiness cleanup Go 2 audited External Connectors/TRACES in `dump/docs/01-consolidation-history/external-connectors-traces-audit.md`; live TRACES browser actions should move to an explicit automation-agent boundary before Java, while DB/cache/history contracts stay in the backend.
- Java readiness cleanup Go 3 made the TRACES `4105` local adapter explicit with `TRACES_LOCAL_AUTOMATION_ENABLED`, `TRACES_LOCAL_AUTOMATION_AUTO_START`, and `TRACES_LOCAL_AUTOMATION_URL`; Spring Boot should not auto-start Node/Playwright.
- Java readiness cleanup Go 4 locked the platform Master Admin API contract in `platform/backend/tests/test_master_admin_contract.py`, documented the parity decision in `dump/docs/01-consolidation-history/master-admin-parity-audit.md`, and marked standalone Master Admin as reference-only for Java planning.
- Java readiness cleanup Go 5 documented Flyway schema ownership in `dump/docs/02-flyway-database-history/flyway-schema-ownership-inventory.md` and added a static backend guard for current Flyway drafts and runtime-DDL source files.
- Java readiness cleanup Go 6 documented runtime-DDL cleanup sequencing in `dump/docs/02-flyway-database-history/runtime-ddl-cleanup-plan.md` and added a guard that fails if new platform runtime-DDL source files appear without being planned.
- Java readiness cleanup Go 7 documented the Payroll data cleanup gate in `dump/docs/02-flyway-database-history/payroll-data-cleanup-before-constraints.md`; hard Payroll company FKs remain blocked until the read-only audit exits cleanly after business-approved remap/delete.
- Java readiness cleanup Go 8 documented the Spring Boot API handoff in `dump/docs/03-java-history/java-api-contract-readiness.md` and added `platform/backend/tests/test_java_api_contract_readiness.py` to lock route prefixes, current router mounts, existing guards, not-found behavior, sidecar-port boundaries, and automation boundaries.
- Java readiness cleanup Go 9 documented the final Spring Boot start plan in `docs/java-spring-boot-handoff.md` and added `platform/backend/tests/test_java_spring_boot_handoff.py` to lock handoff inputs, foundation scope, domain order, open risks, and cutover rules.
- Added a backend consolidation map covering sidecar classification, merge order, public API contracts, and Flyway preparation.
- Tracker consolidation prep now has route/table inventory plus sidecar API behavior tests for health, entities, dashboard, rent, generic module, upload batches, and fixed-assets.
- Tracker read-only routes `health`, `ping`, `entities`, `dashboard`, validation TB mock, fixed-assets read/report/status/master GET routes, fixed-assets master mutations, fixed-assets asset create/update/import, fixed-assets delete, attachment append, tracker-status update, core rent routes, rent imports/upload batches, entity writes, and generic Tracker module routes now run natively in `platform/backend`.
- Platform launch scripts no longer start or watch the legacy Tracker `5201` sidecar; Tracker API routes are served by `platform/backend`.
- Tracker sidecar fallback/config was removed from the platform backend; unknown Tracker paths now return platform 404.
- Added the first Tracker Flyway draft at `platform/backend/db/migration/V2__tracker_tables.sql` and documented its validation plan in `dump/docs/02-flyway-database-history/tracker-flyway-plan.md`.
- Payroll shell/access, dashboard/onboarding, settings, masters, salary setup, salary assignments, employee/leave/attendance operations, approvals, payouts, salary-advice generation/draft/monthly processing/import, reports, notifications, and tickets now run natively in `platform/backend`; the Payroll catch-all sidecar proxy and `5106` auto-start dependency were removed; first Payroll Flyway draft exists at `platform/backend/db/migration/V3__payroll_tables.sql`.
- Tracker and Payroll Flyway drafts were applied cleanly to a disposable empty PostgreSQL database, re-applied idempotently, and compared against the current app database shape on 2026-06-18. Details are in `dump/docs/02-flyway-database-history/flyway-validation-tracker-payroll.md`.
- Compliance GST Flyway draft was applied twice to a disposable PostgreSQL database and compared read-only against the configured app database shape on 2026-06-19. Details are in `dump/docs/02-flyway-database-history/flyway-validation-compliance-gst.md`.
- Flyway baseline decision is recorded in `dump/docs/02-flyway-database-history/flyway-baseline-decision.md`: use `baselineOnMigrate` with baseline version `1` for the existing database, and let Java/Spring Boot own Flyway from day one.
- 26AS phase 1 moved health, dashboard, clients/years, client-room, documents, users, and notifications into `platform/backend`; phase 2 moved profile upload-config and customer profile routes into `platform/backend`; phase 3 moved non-upload Books Data Dock routes into `platform/backend`; phase 4 moved non-upload 26AS Data Dock routes into `platform/backend`; phase 5 moved Recon Hub, Credit Link, reconciliation, and gaps routes into `platform/backend`; phase 6 moved TDS Receivables saved-state routes into `platform/backend`; phase 7 moved Form 26AS portal sync state routes into `platform/backend`; phase 8 moved generic data/import/demo routes into `platform/backend`; phase 9 moved multipart Books/26AS/TRACES parser routes into `platform/backend`; phase 10 removed the sidecar proxy fallback, sidecar env defaults, and platform launch/watch dependency. Details are in `dump/docs/01-consolidation-history/26as-consolidation-prep.md`.
- GST Portal consolidation prep now has route inventory, current sidecar handoff notes, and a 4-go plan in `dump/docs/01-consolidation-history/gst-portal-consolidation-prep.md`.
- GST Portal backend source now lives under `platform/backend/app/modules/external_portals/gst_portal.py`; the legacy `modules/gst portal/backend/gst_proxy.py` is only a compatibility shim.
- GST Portal no longer has a Compliance GST compatibility catch-all; unknown `/api/gst-portal/*` paths return platform 404.
- GST Portal runtime consolidation completed in 4 goes with final backend guards for native route groups, no catch-all fallback, and legacy shim-only status.
- Compliance GST Go 1 added route/schema/proxy contract guards and the 8 to 10 go plan in `dump/docs/01-consolidation-history/compliance-gst-consolidation-prep.md`.
- Compliance GST Go 2 moved platform context, entities, clients/GSTINs, and financial years into `platform/backend`; the later Compliance GST goes moved the remaining audited route groups native.
- Compliance GST Go 3 moved uploads and database-backed GST Portal cloud-file handoff into `platform/backend`; the remaining `portal-import` parser routes move with return imports.
- Compliance GST Go 4 completed return-data consolidation: GSTR-1 import/listing/filing/delete, GSTR-2B import/list/delete/summary, GSTR-3B PDF import/data/freeze/monthly/export routes, E-invoice import/list/delete routes, portal candidate file listing, and portal preview/apply routes now run in `platform/backend`.
- Compliance GST Go 5 phase 1 moved direct books sales/purchases list, manual add/update/delete, and client/period/range delete routes into `platform/backend`.
- Compliance GST Go 5 phase 2 moved books-import batch detail, staged/missing/transfer review lists and IDs, decision update, dry-run, batch delete/list, and results history into `platform/backend`.
- Compliance GST Go 5 phase 3 moved books sales/purchases CSV/XLSX exports plus books-import result/conflict/error exports and sales/purchases template download into `platform/backend`.
- Compliance GST Go 5 phase 4 moved books-import review workbook export/import into `platform/backend`.
- Compliance GST Go 5 phase 5 moved books-import `stage-json` and Tally connector handoff into `platform/backend`.
- Compliance GST Go 5 phase 6 moved books-import apply/rollback into `platform/backend`.
- Compliance GST Go 5 phase 7 moved books-import upload/analyze into `platform/backend`.
- Compliance GST Go 5 phase 8 moved direct books sales/purchases file import, generated GSTR-1 downloads, selected Books Sales GSTR-1 JSON, and File GSTR-1 option/preview/generate/mark-filed helpers into `platform/backend`; Books/Books Import public routes are now native.
- Compliance GST Go 6 phase 1 moved optimized reconciliation-v2 sales summary/matched/mismatched/missing and purchase summary reads into `platform/backend`.
- Compliance GST Go 6 phase 2 moved standard GSTR-3B reconciliation into `platform/backend`.
- Compliance GST Go 6 phase 3 moved standard sales and purchase reconciliation into `platform/backend`.
- Compliance GST Go 6 phase 4 moved standard e-Invoice reconciliation into `platform/backend`; the standard reconciliation route group is now native.
- Compliance GST Go 6 phase 5 moved core GSTR1/books, eInvoice/books, and GSTR2B/purchases tagging summary, pending, manual, confirm/reject, delete, untagged, and tagged routes into `platform/backend`, plus GSTR1 Books Sales B2C ignore.
- Compliance GST Go 6 phase 6 moved GSTR1/books, eInvoice/books, and GSTR2B/purchases auto-tag routes into `platform/backend`.
- Compliance GST Go 6 phase 7 moved GSTR1/books and GSTR2B/purchases restore-tags and all-transactions views into `platform/backend`.
- Compliance GST Go 6 phase 8 moved B2C summary, detailed comparison, and tagged B2C views into `platform/backend`; the tagging route group is now native.
- Compliance GST Go 7 phase 1 moved reconciliation-summary, matched, mismatched, and missing report reads into `platform/backend`.
- Compliance GST Go 7 phase 2 moved compliance and filing-summary data/rebuild report reads into `platform/backend`, with manual filing-summary PUT returning the same disabled operation response and portal fetch left sidecar-backed.
- Compliance GST Go 7 phase 3 moved dashboard, compliance settings/verifications/control/overrides, data-quality, audit-events, and workspace dashboard-overall routes into `platform/backend`.
- Compliance GST Go 7 phase 4 moved filing report views plus advanced/core/operational report groups into `platform/backend` and replaced filing-summary portal fetch sidecar forwarding with a platform browser-automation boundary response.
- Compliance GST Go 8 moved IMS summary, records, export, local actions, approval queue/decision, and portal fetch-history list/download into `platform/backend`; IMS portal browser operations now return explicit platform browser-automation boundary responses.
- Compliance GST Go 9 moved ledgers and month-close workflows into `platform/backend`; all audited public Compliance GST route groups are now platform-native.
- Compliance GST Go 10 added the first Flyway draft at `platform/backend/db/migration/V6__compliance_gst_tables.sql`, removed the catch-all proxy fallback, removed the Compliance GST sidecar env defaults, and removed the legacy GST sidecar launch/watch dependency from platform scripts.
- Java Spring Boot Go20 added the safe local cutover launch scripts: Java backend on `8126`, frontend-to-Java proxy on `5513`, and frontend rollback to Python `8116`.
- Java Spring Boot Go21 records the final local handoff in `dump/docs/03-java-history/java-go21-final-handoff.md`; Java is the local cutover candidate, Python remains rollback, and shared DB Flyway stays opt-in for approved cloned databases only.

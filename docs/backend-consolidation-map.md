# Edox_JW Backend Consolidation Map

This map is the historical working plan for making Edox_JW a single frontend and single backend surface before the Java Spring Boot and Flyway migration.

Current status as of 2026-06-21: Java Spring Boot is the active backend target under `platform/java-backend`, and the retired Python backend sources are archived under `dump/python-backend-reference/` for reference only.

The near-term target is:

- One browser entry point: `platform/frontend` on `5513`.
- One public API entry point: Java backend on `8126` locally.
- Remaining legacy services should be reference/parity sources unless they are workstation agents that must stay outside the backend.

The later target is:

- A Spring Boot backend that preserves the same public API contracts.
- Flyway-owned database migrations for every domain before or during each domain move.

The cleanup sequence before Java work is tracked in `dump/docs/03-java-history/java-spring-boot-readiness-cleanup.md`.

The Flyway schema ownership inventory is tracked in `dump/docs/02-flyway-database-history/flyway-schema-ownership-inventory.md`. Runtime DDL cleanup sequencing is tracked in `dump/docs/02-flyway-database-history/runtime-ddl-cleanup-plan.md`. The Spring Boot API handoff index is tracked in `dump/docs/03-java-history/java-api-contract-readiness.md`, and the final Java start plan is tracked in `docs/java-spring-boot-handoff.md`.

## Java Handoff Status

Go21 completes the Java handoff documentation and local cutover readiness state.

- Java Spring Boot backend location: `platform/java-backend`.
- Java local runtime: `http://127.0.0.1:8126`.
- Frontend cutover-prep path: `platform/frontend` remains on `5513` and can proxy `/api` to Java `8126` through `run_frontend_5513_java.ps1`.
- Rollback path: the same frontend can proxy `/api` back to Python `8116` through `run_frontend_5513_python.ps1`.
- Flyway is disabled by default in the shared/current database launcher. Use `platform/java-backend/scripts/run_flyway_clone_rehearsal.ps1 -ConfirmClone` only against an approved cloned database.
- Java is the local cutover candidate for the consolidated `/api/*` surface. Python remains the rollback source until explicit acceptance after longer UI-over-Java workflow testing.

## Classification Rules

| Rule | Meaning |
| --- | --- |
| Public browser traffic | Must go through `platform/frontend` only. |
| Public API traffic | Must go through `platform/backend` only. |
| Internal sidecar | Allowed during migration only when called by the platform backend, bound locally, and protected by a gateway token except health checks. |
| Workstation agent | Remains separate when it must run on the user's desktop for browser, CAPTCHA, OTP, download, or Tally access. |
| Legacy standalone | Keep for reference/parity only. Do not add new user workflows there. |
| Java/Flyway migration | Do not start broad rewrite work until endpoint contracts and database ownership are documented per domain. |

## Current Backend Surfaces

| Surface | Classification | Runtime | Current port | Public contract | Current decision |
| --- | --- | --- | --- | --- | --- |
| `platform/backend` | Canonical public backend | FastAPI | `8116` | All `/api/*` routes mounted from `platform/backend/app/api/router.py` | Keep as the single public backend while consolidating. This is the future Spring Boot replacement boundary. |
| `platform/java-backend` | Java cutover candidate | Spring Boot | `8126` | Same consolidated `/api/*` surface | Go21 handoff complete for local cutover readiness. Keep Java side-by-side with Python until explicit acceptance; do not enable Flyway on the shared/current database without approval. |
| `dump/javascript-legacy-reference/tracker-node-backend` | Archived legacy/parity source | Node/Express | Not launched by platform scripts | Platform-native `/api/tracker/*` | Known Tracker routes now run inside Java/platform routes; use archived source only for parity checks. |
| `dump/javascript-legacy-reference/payroll-node-backend` | Archived legacy/parity source | Node/Express | Not launched by platform scripts | Platform-native `/api/payroll/*` | Payroll shell/access, dashboard/onboarding, settings, masters, salary setup, salary assignments, employee/leave/attendance operations, approvals, payouts, salary-advice generation/draft/monthly processing/import, reports, notifications, and tickets now run inside Java/platform routes; use archived source only for parity checks. |
| `dump/javascript-legacy-reference/compliance-26as-node-backend/backend` | Archived legacy/parity source | Node/Express | Not launched by platform scripts | Platform-native `/api/compliance_26as/*` | Known public 26AS route groups now run inside Java/platform routes, including profile, generic data/import/demo, Data Dock upload/preview/save/export, Recon Hub, Credit Link, reconciliation, gaps, TDS Receivables, and Form 26AS portal sync state routes. Use archived source only for parity checks. |
| `dump/javascript-legacy-reference/compliance-gst-finance-tool/server` | Archived legacy/parity source | Node/Express | Not launched by platform scripts | Platform-native `/api/compliance/gst/*` | All audited public Compliance GST route groups are platform-native; the catch-all proxy and legacy launch/watch dependency are removed. Use archived source only for parity checks. |
| `platform/backend/app/modules/external_portals/gst_portal.py` | Platform-owned module source | Python | `8116` via platform backend | Platform route `/api/gst-portal/*` | GST Portal runtime consolidation is complete. There is no Compliance GST compatibility catch-all; unknown GST Portal paths return platform 404. |
| `modules/gst portal/backend` | Legacy shim/source folder | Python | None directly from `start-backends.ps1` | Compatibility import for platform GST Portal router | Keep as reference/compatibility only until final retirement. Do not add new GST Portal backend logic here. |
| `dump/javascript-legacy-reference/master-admin-standalone/backend` | Archived standalone/reference-only | FastAPI | Formerly `8117` | Platform replacement `/api/master-admin/*` and `/api/auth/master-admin/login` | Go 4 parity audit complete in `dump/docs/01-consolidation-history/master-admin-parity-audit.md`. Do not migrate this standalone backend to Java; use it only for historical parity checks. |
| `dump/javascript-legacy-reference/external-connectors-traces-node-backend` | Archived local automation adapter | Node/Express + Playwright | Formerly `4105` | Platform replacement `/api/external-connectors/traces/*` | Audit and classification complete in `dump/docs/01-consolidation-history/external-connectors-traces-audit.md`. Browser automation is now planned through the Java-managed browser-agent boundary instead of a Node backend. |
| `dump/javascript-legacy-reference/external-connectors-income-tax-node/backend` | Archived router/source package | Node modules | No standalone listener in `src/index.js` | Platform replacement `/api/external-connectors/income-tax/*` | Use archived source only for parity checks. The platform external-connectors router already owns the public contract. |
| `platform/backend/app/modules/external-connectors` | Platform-native module | FastAPI | `8116` | `/api/external-connectors/*` | Already in the canonical backend. Needs Flyway ownership later because it still creates or alters some tables from service code. |
| `modules/Compliance_TDS` | Platform-bridged module source | Python | None direct | Mounted through platform compliance bridge | Keep under platform backend routing. Include in database ownership inventory before Java. |
| `modules/browser_automation_agent_java` | Workstation browser agent | Java + Playwright Java packaged app | User machine process | Java Platform API `/api/automation-agent/*` | Keep the local worker external by design. Spring Boot owns pairing, jobs, workflow source, and results; the user-machine Java agent owns visible browser tasks, CAPTCHA, OTP, downloads, and portal work. Retired Node/C# implementation is reference-only under `dump/browser-automation-agent-node-reference`. |
| `modules/connectors/collector_agent_v2` | Workstation Tally Collector V2 | .NET Windows app | User machine process | Platform collector/sync APIs | Keep external by design because it talks to local Tally on the user's network or machine. Legacy `collector_agent` has been retired. |

## Public Contracts To Preserve

These URL contracts should not change while moving code internally:

| Contract | Owner today | Notes |
| --- | --- | --- |
| `/api/tracker/*` | Platform Tracker module | Tracker routes are platform-native; unknown paths return 404 through the platform router. |
| `/api/payroll/*` | Platform Payroll module | Payroll routes are platform-native; unknown paths return 404 through the platform router. |
| `/api/compliance_26as/*` | Platform 26AS module | Preserve embedded 26AS frontend behavior through the single backend only. |
| `/api/compliance/gst/*` | Platform Compliance GST module | Compliance GST module, not the top GST Portal module. |
| `/api/gst-portal/*` | Platform GST Portal module | Top-level GST Portal module. Keep distinct from Compliance GST. |
| `/api/master-admin/*` | Platform Master Admin routes | Replaces legacy `8117`. |
| `/api/auth/master-admin/login` | Platform auth route | Replaces standalone Master Admin login API. |
| `/api/external-connectors/*` | Platform external connectors routes | Includes TRACES and Income Tax public contracts. |
| `/api/automation-agent/*` | Platform agent job/pairing routes | Used by the workstation browser agent. |
| `/api/sync/*` and legacy sync routes | Platform sync routes | Used by collector/Tally flows. |

## Recommended Merge Order

| Phase | Work | Reason |
| --- | --- | --- |
| 0 | Keep single-surface guards and gateway-token tests green. | Prevents browser traffic from drifting back to sidecar ports. |
| 1 | Merge Tracker into the platform backend. | Completed as the first low-risk proof of the migration pattern. |
| 2 | Merge Payroll into the platform backend. | Completed; Node source is reference-only and first Flyway draft exists. |
| 3 | Merge 26AS into the platform backend. | Completed for known public contracts; the proxy fallback and sidecar launch dependency are removed. |
| 4 | Consolidate GST Portal first, then Compliance GST separately. | GST Portal is Python and already platform-loaded; Compliance GST is the larger Node sidecar. Portal automation and Compliance GST reports/imports should not be treated as one module. |
| 5 | Rationalize External Connectors automation. | Keep workstation/browser/Tally agents external. Move only platform job contracts and server-owned persistence into the backend. |
| 6 | Retire legacy standalone folders after parity. | Avoid keeping duplicate UI/API surfaces alive after the platform paths are proven. |
| 7 | Start Spring Boot by replacing one already-consolidated domain at a time. | Reduces rewrite risk and keeps frontend contracts stable. |

## Flyway Preparation

Flyway should be introduced before the Java rewrite reaches production database ownership.

Required preparation:

- Create a schema ownership inventory by domain: core/auth/tenancy, team, tracker, payroll, 26AS, GST Portal, Compliance GST, TDS, external connectors, automation agent, and sync/collector.
- Baseline the existing database with a Flyway baseline migration or `baselineOnMigrate`, then move future schema changes into `db/migration`.
- Stop adding new `CREATE TABLE`, `ALTER TABLE`, and `CREATE INDEX` logic in application startup paths once a domain is under Flyway ownership.
- Convert existing module SQL/setup scripts into ordered Flyway migrations per domain.
- Keep domain migrations separated by naming convention so review remains practical, for example:
  - `V1__baseline_existing_schema.sql`
  - `V2__tracker_tables.sql`
  - `V3__payroll_tables.sql`
  - `V6__compliance_gst_tables.sql`
  - `V7__compliance_26as_state.sql`
  - `V8__gst_portal_tables.sql`

## Immediate Next Slice

The Java Go21 handoff is tracked in `dump/docs/03-java-history/java-go21-final-handoff.md`.

Next operational slice:

1. Run longer real workflows through `5513` while the frontend proxy points to Java `8126`.
2. Run Flyway on a cloned database with `scripts/run_flyway_clone_rehearsal.ps1 -ConfirmClone` after explicit approval.
3. Choose the final production-style switch: keep script-controlled proxy switching, swap backend ports, or add a reverse proxy.
4. Keep Python `platform/backend` available as rollback until user acceptance is complete.

Earlier consolidation prep references remain:

- Tracker consolidation prep: `dump/docs/01-consolidation-history/tracker-consolidation-prep.md`.
- Payroll consolidation prep: `dump/docs/01-consolidation-history/payroll-consolidation-prep.md`.

The Tracker API behavior-locking slice is now in place. Tracker platform-native extraction phase 1 moved read-only `health`, `ping`, `entities`, and `dashboard` behavior into `platform/backend`. Phase 2 moved validation TB mock and fixed-assets read/report/status/master GET routes into `platform/backend`. Phase 3 moved fixed-assets master mutations into `platform/backend`. Phase 4 moved fixed-assets delete, attachment append, and tracker-status update into `platform/backend`. Phase 5 moved fixed-assets asset create/update into `platform/backend`. Phase 6 moved fixed-assets import into `platform/backend`. Phase 7 moved core rent record routes into `platform/backend`. Phase 8 moved entity writes, rent import/upload-batch history, and generic Tracker module records/imports/upload batches into `platform/backend`. Phase 9 removed Tracker sidecar startup/watch behavior from the platform launch scripts. Phase 10 removed the remaining unknown-path sidecar fallback and Tracker sidecar config. Phase 11 added the Tracker Flyway draft at `platform/backend/db/migration/V2__tracker_tables.sql`.

Tracker and Payroll Flyway validation is complete. Details are in `dump/docs/02-flyway-database-history/flyway-validation-tracker-payroll.md`.

Flyway baseline decision is complete. Use Flyway `baselineOnMigrate` with baseline version `1` for the existing database instead of creating a large `V1__baseline_existing_schema.sql` snapshot right now. Details are in `dump/docs/02-flyway-database-history/flyway-baseline-decision.md`.

The Java readiness cleanup is complete. The next implementation slice is the Java Spring Boot foundation described in `docs/java-spring-boot-handoff.md`:

1. Scaffold Java in parallel without changing frontend API URLs.
2. Use a non-conflicting local development port such as `8126`; final cutover still targets the current `8116` `/api/*` surface.
3. Configure Flyway with the accepted `baselineOnMigrate` and baseline version `1` decision.
4. Add Java request context, auth/license/workspace filters, response/error parity helpers, and health readiness checks before moving domain controllers.
5. Keep FastAPI as the source of truth and rollback path until each Java route group passes parity tests.

## Current Guard Coverage

| Area | Guard status |
| --- | --- |
| Master Admin | Go 4 parity audit complete. Platform route/static import guards and backend contract lock are in place; archived standalone Master Admin is reference-only and must not be migrated as a separate Java service. |
| Tracker | Frontend calls platform route; Tracker routes for health, ping, entity list/write, dashboard, validation TB mock, rent, generic modules, upload batches, and fixed-assets now run natively in `platform/backend`; platform launch scripts no longer start/watch `5201`; unknown Tracker paths return platform 404; first Flyway draft exists at `platform/backend/db/migration/V2__tracker_tables.sql`. |
| Payroll | All known Payroll routes now run natively in `platform/backend`; the platform catch-all sidecar proxy and auto-start settings were removed; unknown Payroll paths return platform 404; first Flyway draft exists at `platform/backend/db/migration/V3__payroll_tables.sql`; Tracker/Payroll Flyway validation passed on 2026-06-18; Payroll `entity_id` is confirmed as platform `companies.id` by design; Go 7 cleanup plan is in `dump/docs/02-flyway-database-history/payroll-data-cleanup-before-constraints.md` and hard FK enforcement remains blocked until the audit exits cleanly; single-surface tests still block browser calls to `5106`. |
| 26AS | Frontend uses platform route; known public route groups now run natively in `platform/backend`; the proxy fallback and launch dependency are removed; single-surface tests keep `3310` as a forbidden legacy sidecar port. |
| Compliance GST | Go 10 completed: native platform context, entities, clients/GSTINs, financial years, upload history/files, database cloud-file handoff, portal candidate file listing, portal preview/apply, return imports/data routes, E-invoice routes, direct books sales/purchases routes/exports/imports, generated GSTR-1 downloads, selected Books Sales GSTR-1 JSON, File GSTR-1 helpers, all books-import routes, optimized reconciliation-v2 reads, all standard reconciliation routes, all tagging review/manual/auto-tag/restore/all/B2C workflows, foundational reconciliation report reads, compliance/filing-summary data report reads, base dashboard/settings/control/quality/audit report routes, filing report views, advanced/core/operational report groups, IMS summary/records/export/actions/approvals/fetch-history routes, and ledgers/month-close workflows now run inside `platform/backend`; contract guards lock sidecar inventory, native route ordering, no catch-all fallback, no sidecar env defaults, no legacy launch/watch dependency, and the validated first Flyway draft. |
| GST Portal | Runtime consolidation is complete for the top-level GST Portal module; source is platform-owned under `external_portals`; route registration lock tracks native groups, no Compliance GST catch-all fallback, and the legacy backend shim-only status. |
| External Connector workstation agents | Correctly separate by design; remaining work is documentation/config cleanup and contract hardening. Single-surface frontend guards block direct browser calls to TRACES `4105`; Go 3 made the server-side TRACES local adapter explicit/config-gated before Java. |
| Java API handoff | Go 8 route-contract index is in `dump/docs/03-java-history/java-api-contract-readiness.md`; static backend guard locks the Spring Boot route prefixes, current router mounts, guard matrix, not-found behavior, sidecar-port boundary, and no implicit Node/Playwright automation startup. |
| Java Spring Boot handoff | Go21 final handoff is in `dump/docs/03-java-history/java-go21-final-handoff.md`; `docs/java-spring-boot-handoff.md` remains the planning boundary. Launch scripts support Java `8126`, frontend-to-Java proxy mode, frontend rollback to Python `8116`, and Flyway-disabled-by-default shared DB safety. |

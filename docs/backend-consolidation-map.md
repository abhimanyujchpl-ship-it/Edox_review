# Edox_JW Backend Consolidation Map

This map is the working plan for making Edox_JW a single frontend and single backend surface before the Java Spring Boot and Flyway migration.

The near-term target is:

- One browser entry point: `platform/frontend` on `5513`.
- One public API entry point: `platform/backend` on `8116`.
- Internal sidecars may continue temporarily, but they must be localhost-only, hidden from the browser, and protected by platform gateway tokens.

The later target is:

- A Spring Boot backend that preserves the same public API contracts.
- Flyway-owned database migrations for every domain before or during each domain move.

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
| `modules/tracker/backend` | Legacy/parity source | Node/Express | Not launched by platform scripts | Platform-native `/api/tracker/*` | Known Tracker routes now run inside `platform/backend`; keep this source only for parity checks until final retirement. |
| `modules/PayRoll/backend` | Legacy/parity source | Node/Express | Not launched by platform scripts | Platform-native `/api/payroll/*` | Payroll shell/access, dashboard/onboarding, settings, masters, salary setup, salary assignments, employee/leave/attendance operations, approvals, payouts, salary-advice generation/draft/monthly processing/import, reports, notifications, and tickets now run inside `platform/backend`; keep this source only for parity checks until final retirement. |
| `module/compliance_26AS/backend` | Partial internal fallback | Node/Express | `3310` | Platform-native `/api/compliance_26as/*` for migrated route groups, proxy fallback for remaining routes | Health, dashboard, clients/years, client-room, documents, users, notifications, profile upload-config, customer profile, generic data/import/demo routes, non-upload Books Data Dock, non-upload 26AS Data Dock, Recon Hub, Credit Link, reconciliation, gaps, TDS Receivables saved-state routes, and Form 26AS portal sync state routes run in `platform/backend`; multipart uploads/parser still use the fallback. |
| `modules/compliance_gst/Finance Tool/server` | Internal sidecar | Node/Express | `5102` | Platform proxy `/api/compliance/gst/*` plus GST Portal support | Keep internal for now. This is larger and should move only after Tracker, Payroll, and 26AS because it has many GST domain workflows, uploads, reports, and portal-related logic. |
| `modules/gst portal/backend` | Platform-loaded module source / legacy source | Python | None directly from `start-backends.ps1` | Platform route `/api/gst-portal/*` | Treat as platform-served GST Portal code, not a separate public backend. Keep separate from Compliance GST in planning because the app has both top-level GST Portal and Compliance GST workflows. |
| `master_admin/backend` | Legacy standalone | FastAPI | `8117` | Platform replacement `/api/master-admin/*` and `/api/auth/master-admin/login` | Do not migrate this standalone backend to Java. Retire after platform route parity is accepted. |
| `modules/External_Connectors/Traces/backend` | Legacy/local automation backend | Node/Express | `4105` | Platform replacement `/api/external-connectors/traces/*` | Do not expose as canonical. Compare remaining useful logic with platform external connector routes and browser-agent workflows, then retire or convert to agent workflow code. |
| `modules/External_Connectors/Income_Tax/backend` | Router/source package | Node modules | No standalone listener in `src/index.js` | Platform replacement `/api/external-connectors/income-tax/*` | Use as source/reference only. The platform external-connectors router already owns the public contract. |
| `platform/backend/app/modules/external-connectors` | Platform-native module | FastAPI | `8116` | `/api/external-connectors/*` | Already in the canonical backend. Needs Flyway ownership later because it still creates or alters some tables from service code. |
| `modules/Compliance_TDS` | Platform-bridged module source | Python | None direct | Mounted through platform compliance bridge | Keep under platform backend routing. Include in database ownership inventory before Java. |
| `modules/browser_automation_agent` | Workstation browser agent | Node/Playwright/GUI | User machine process | Platform API `/api/automation-agent/*` | Keep external by design. It exists for visible browser tasks, CAPTCHA, OTP, downloads, and user-machine portal work. |
| `modules/connectors/collector_agent` and `collector_agent_v2` | Workstation Tally collectors | Python | User machine process | Platform collector/sync APIs | Keep external by design because they talk to local Tally on the user's network or machine. |

## Public Contracts To Preserve

These URL contracts should not change while moving code internally:

| Contract | Owner today | Notes |
| --- | --- | --- |
| `/api/tracker/*` | Platform Tracker module | Tracker routes are platform-native; unknown paths return 404 through the platform router. |
| `/api/payroll/*` | Platform Payroll module | Payroll routes are platform-native; unknown paths return 404 through the platform router. |
| `/api/compliance_26as/*` | Platform 26AS module plus fallback proxy | Preserve embedded 26AS frontend behavior while route groups move native. |
| `/api/compliance/gst/*` | Platform proxy to Compliance GST sidecar | Compliance GST module, not the top GST Portal module. |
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
| 3 | Merge 26AS into the platform backend. | In progress. Low-risk state-backed routes, profile routes, generic data/import/demo routes, non-upload Data Dock routes, Recon Hub, Credit Link, reconciliation, gaps, TDS Receivables saved-state routes, and Form 26AS portal sync state routes now run in `platform/backend`; upload/parser routes remain. |
| 4 | Split and migrate GST carefully: top-level GST Portal separately from Compliance GST. | There are two GST-related areas. Portal automation and Compliance GST reports/imports should not be treated as one module. |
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
  - `V4__compliance_26as_tables.sql`
  - `V5__gst_portal_tables.sql`
  - `V6__compliance_gst_tables.sql`

## Immediate Next Slice

The Tracker consolidation prep slice is tracked in `docs/tracker-consolidation-prep.md`. The Payroll consolidation prep slice is tracked in `docs/payroll-consolidation-prep.md`.

The Tracker API behavior-locking slice is now in place. Tracker platform-native extraction phase 1 moved read-only `health`, `ping`, `entities`, and `dashboard` behavior into `platform/backend`. Phase 2 moved validation TB mock and fixed-assets read/report/status/master GET routes into `platform/backend`. Phase 3 moved fixed-assets master mutations into `platform/backend`. Phase 4 moved fixed-assets delete, attachment append, and tracker-status update into `platform/backend`. Phase 5 moved fixed-assets asset create/update into `platform/backend`. Phase 6 moved fixed-assets import into `platform/backend`. Phase 7 moved core rent record routes into `platform/backend`. Phase 8 moved entity writes, rent import/upload-batch history, and generic Tracker module records/imports/upload batches into `platform/backend`. Phase 9 removed Tracker sidecar startup/watch behavior from the platform launch scripts. Phase 10 removed the remaining unknown-path sidecar fallback and Tracker sidecar config. Phase 11 added the Tracker Flyway draft at `platform/backend/db/migration/V2__tracker_tables.sql`.

Tracker and Payroll Flyway validation is complete. Details are in `docs/flyway-validation-tracker-payroll.md`.

Flyway baseline decision is complete. Use Flyway `baselineOnMigrate` with baseline version `1` for the existing database instead of creating a large `V1__baseline_existing_schema.sql` snapshot right now. Details are in `docs/flyway-baseline-decision.md`.

The next implementation slice should continue 26AS and keep the Payroll FK cleanup tracked separately:

1. Clean or remap the 10 orphan `payroll_master_records` rows that reference missing company IDs before adding hard Payroll foreign keys.
2. Continue the 26AS backend merge with multipart parser/upload workflows.
3. Continue GST planning separately for top-level GST Portal and Compliance GST.

## Current Guard Coverage

| Area | Guard status |
| --- | --- |
| Master Admin | Platform route and static import guard in place. |
| Tracker | Frontend calls platform route; Tracker routes for health, ping, entity list/write, dashboard, validation TB mock, rent, generic modules, upload batches, and fixed-assets now run natively in `platform/backend`; platform launch scripts no longer start/watch `5201`; unknown Tracker paths return platform 404; first Flyway draft exists at `platform/backend/db/migration/V2__tracker_tables.sql`. |
| Payroll | All known Payroll routes now run natively in `platform/backend`; the platform catch-all sidecar proxy and auto-start settings were removed; unknown Payroll paths return platform 404; first Flyway draft exists at `platform/backend/db/migration/V3__payroll_tables.sql`; Tracker/Payroll Flyway validation passed on 2026-06-18; Payroll `entity_id` is confirmed as platform `companies.id` by design, with 10 orphan `payroll_master_records` rows to clean before hard FK enforcement; single-surface tests still block browser calls to `5106`. |
| 26AS | Frontend uses platform route; low-risk routes, profile upload-config/customer profile routes, generic data/import/demo routes, non-upload Data Dock routes, Recon Hub, Credit Link, reconciliation, gaps, TDS Receivables saved-state routes, and Form 26AS portal sync state routes now run natively in `platform/backend`; remaining 26AS routes still use the gateway-token sidecar fallback; single-surface tests include `3310`. |
| Compliance GST | Platform route smoke coverage exists separately from GST Portal. |
| GST Portal | Platform route smoke coverage exists for the top-level GST Portal module. |
| External Connector workstation agents | Correctly separate by design; remaining work is documentation/config cleanup and contract hardening. |

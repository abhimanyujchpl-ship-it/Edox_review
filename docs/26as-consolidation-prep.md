# 26AS Consolidation Prep

This document tracks the 26AS backend move into the single platform backend.

## Current Runtime Shape

| Layer | Current location | Contract |
| --- | --- | --- |
| Frontend route | `platform/frontend/src/modules/compliance/pages/TaxLens26ASBridgePage.tsx` bridging `module/compliance_26AS/frontend` | Browser routes stay inside the platform frontend. |
| Public API | `platform/backend` | Public API stays under `/api/compliance_26as/*`. |
| Native platform routes | `platform/backend/app/modules/compliance/api/form26as_native.py` | Known 26AS public route groups now run without the Node sidecar, including profile, generic data/import/demo, Data Dock upload/preview/save/export, Recon Hub, Credit Link, reconciliation, gaps, TDS Receivables, and Form 26AS portal sync state routes. |
| Legacy/parity source | `module/compliance_26AS/backend/src` | Keep as reference-only source until final retirement. It is not launched by platform scripts. |

## Persistence Shape

The current 26AS backend persists one JSONB row in `compliance_26as_state`.

The platform-native slice intentionally reads and writes that same state shape through `platform/backend/app/modules/compliance/services/form26as_state.py`. This keeps migration incremental and avoids a large table redesign before the 26AS route contracts are stabilized.

Future Flyway work should split this state into reviewed tables only after the route-level migration is complete.

## Route Migration Status

| Route group | Status | Notes |
| --- | --- | --- |
| `/health` | Platform-native | Returns the 26AS module health payload from FastAPI. |
| `/dashboard` | Platform-native | Reads the shared 26AS state row and returns dashboard totals. |
| `/clients`, `/clients/:id`, `/years` | Platform-native | Client/year list and mutations use the shared state row and audit entries. |
| `/client-room/*` | Platform-native for client-room reads, query create/reply, and query list | Uses shared state, documents, years, queries, and notifications arrays. |
| `/documents*` | Platform-native | Document list, archive, link-mismatch, tags create/list. |
| `/data/upload`, `/data/import`, `/data/import-history`, `/data/preview`, `/demo/books/generate` | Platform-native | Generic document upload metadata, manual import records, import history, combined Books/26AS preview, and conservative demo Books generation use shared 26AS state. |
| `/users*` | Platform-native | User list/create/update. |
| `/notifications*` | Platform-native | Notification list/read. |
| `/tds-receivables/*` | Platform-native | Chart-of-accounts lookup, accounted saved/final rows, section maps, without-expense tag save, and export use shared 26AS state. |
| `/profile/upload-config*`, `/profile/customers*` | Platform-native | Upload config list/commit plus customer profile list/template/preview/commit routes use the shared state row. |
| `/data-dock/books/template`, `/data-dock/books/upload-preview`, `/data-dock/books/preview`, `/data-dock/books/save-summary`, `/data-dock/books/commit-summary`, `/data-dock/books/save`, `/data-dock/books/saved*`, `/data-dock/books/export/*` | Platform-native | Books Data Dock upload preview, validation, draft save, saved-row views, and export use shared 26AS state. |
| `/data-dock/26as/preview*`, `/data-dock/26as/save`, `/data-dock/26as/import-batches`, `/data-dock/26as/download/*/excel` | Platform-native | Uses parsed JSON and saved rows from the shared state row. |
| `/data-dock/26as/upload-zip` | Platform-native | ZIP upload/extraction/parsing stores parsed documents and import batches in shared 26AS state. |
| `/data-dock/traces/parse`, `/data-dock/traces/export/xlsx` | Platform-native | TRACES caret-delimited file parse/export run in FastAPI. |
| `/portal/form26as/*` | Platform-native | Sync sessions, history, preview, manual upload parse, save, export/download, source-file, credential deletion, and automation status routes use shared 26AS state. Real browser/CAPTCHA/download execution remains a workstation-agent concern. |
| `/recon-hub/*` | Platform-native | Saved Recon Hub table snapshots use the shared state row and audit log. |
| `/credilink/*` | Platform-native | Workspace/report/mapping/audit/export routes use saved Books/26AS rows, mappings, split allocations, and audit entries. |
| `/reconciliation/*` | Platform-native | Run/read/dashboard/results/match/manual action routes use the shared state row. The native run path uses deterministic saved Books/26AS matching. |
| `/gaps/*` | Platform-native | Gap filters, review/ignore/resolve/assign/comment, bulk update, and CSV export use shared mismatch state and audit entries. |

## Route Migration Result

26AS route migration is complete for the known public route contracts. The platform backend no longer mounts `form26as_proxy`, and platform launch scripts no longer start or watch the legacy Node sidecar on `3310`.

The Java/Spring Boot migration added `V7__compliance_26as_state.sql` for the current JSONB state table. The remaining database design work is deciding when to split the JSONB state row into reviewed relational Flyway tables after route-level parity is accepted.

## Current Test Coverage

| Coverage | Test |
| --- | --- |
| Platform-native health/dashboard/client/year/client-room/document/generic data/user/notification/profile/books/26AS Data Dock parser and save flows/Recon Hub/Credit Link/reconciliation/gaps/TDS Receivables/portal Form 26AS sync behavior | `platform/backend/tests/test_form26as_native_routes.py` |
| Single-surface guard that `3310` is not reachable and platform `/api/compliance_26as/dashboard` remains reachable | `platform/frontend/tests/edox-jw-26as-proxy.smoke.spec.ts` |
| Legacy parser/reconciliation parity source | `module/compliance_26AS/tests/backend.test.js` |

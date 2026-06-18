# 26AS Consolidation Prep

This document tracks the 26AS backend move into the single platform backend.

## Current Runtime Shape

| Layer | Current location | Contract |
| --- | --- | --- |
| Frontend route | `platform/frontend/src/modules/compliance/pages/TaxLens26ASBridgePage.tsx` bridging `module/compliance_26AS/frontend` | Browser routes stay inside the platform frontend. |
| Public API | `platform/backend` | Public API stays under `/api/compliance_26as/*`. |
| Native platform routes | `platform/backend/app/modules/compliance/api/form26as_native.py` | Low-risk state-backed routes, 26AS profile routes, non-upload Books Data Dock routes, and non-upload 26AS Data Dock routes now run without the Node sidecar. |
| Temporary fallback | `platform/backend/app/modules/compliance/api/form26as_proxy.py` | Unknown and not-yet-migrated 26AS routes still proxy to the localhost sidecar. |
| Legacy/parity source | `module/compliance_26AS/backend/src` | Keep as source of truth until route groups are migrated and tested. |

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
| `/users*` | Platform-native | User list/create/update. |
| `/notifications*` | Platform-native | Notification list/read. |
| `/tds-receivables/*` | Proxy fallback | Keep sidecar for now; it bridges to TDS Receivables upstream behavior. |
| `/profile/upload-config*`, `/profile/customers*` | Platform-native | Upload config list/commit plus customer profile list/template/preview/commit routes use the shared state row. |
| `/data-dock/books/template`, `/data-dock/books/preview`, `/data-dock/books/save-summary`, `/data-dock/books/commit-summary`, `/data-dock/books/save`, `/data-dock/books/saved*`, `/data-dock/books/export/*` | Platform-native | Non-upload Books Data Dock routes use the shared state row. Multipart `/data-dock/books/upload-preview` still uses the sidecar. |
| `/data-dock/books/upload-preview` | Proxy fallback | Multipart Books file parsing remains on the Node sidecar until parser parity is moved. |
| `/data-dock/26as/preview*`, `/data-dock/26as/save`, `/data-dock/26as/import-batches`, `/data-dock/26as/download/*/excel` | Platform-native | Uses parsed JSON and saved rows from the shared state row. Multipart ZIP upload still uses the sidecar. |
| `/data-dock/26as/upload-zip` | Proxy fallback | Multipart ZIP extraction/parsing remains on the sidecar until parser parity is moved. |
| `/portal/form26as/*` | Proxy fallback | Includes portal sync/download and automation state. |
| `/reconciliation/*`, `/gaps/*`, `/recon-hub/*`, `/credilink/*` | Proxy fallback | Larger matching/reporting workflows; move after data/parser groups. |

## Next Route Slices

1. Move reconciliation, gaps, Recon Hub, and Credit Link workflows.
2. Move `/tds-receivables/*` router behavior.
3. Move remaining generic data/demo routes and document upload behavior.
4. Move multipart parser/upload routes after Python parser parity is covered: Books upload-preview, 26AS upload-zip, and TRACES parse/export.
5. Remove `form26as_proxy` and 26AS sidecar launch only after every route group is native.

## Current Test Coverage

| Coverage | Test |
| --- | --- |
| Platform-native health/dashboard/client/year/client-room/document/user/notification/profile/books/26AS Data Dock behavior | `platform/backend/tests/test_form26as_native_routes.py` |
| Existing sidecar parser/reconciliation parity source | `module/compliance_26AS/tests/backend.test.js` |

# Compliance GST Consolidation Prep

This document tracks the Compliance GST backend move into the single platform backend separately from the top-level GST Portal module.

## Decision

Compliance GST is the next backend consolidation domain after GST Portal runtime ownership.

Estimated completion: 8 to 10 goes.

Use 8 goes if the sidecar route groups can be moved cleanly by domain. Keep 10 goes as the safer estimate because this service owns 284 Express endpoints, file uploads, parser flows, report/reconciliation logic, background workers, startup schema changes, and shared cloud-file handoff used by GST Portal.

## Current Runtime Shape

| Layer | Current location | Contract |
| --- | --- | --- |
| Frontend route | `platform/frontend` under `/module/compliance/gst/*` | Browser entry stays inside the platform frontend. |
| Shared GST page source | `modules/gst portal/frontend/src/pages/GstPages.tsx` through platform re-exports | Compliance GST and GST Portal currently share page source; API routing decides whether calls go to `/api/compliance/gst` or `/api/gst-portal`. |
| Public API | `platform/backend/app/modules/compliance/api/gst_proxy.py` | Public Compliance GST API stays under `/api/compliance/gst/*`. |
| Platform-native additions | `platform/backend/app/modules/compliance/api/gst_proxy.py` | `GET /platform/context`, `GET /platform/entities`, `/clients/*`, `/financial-years/*`, `/uploads/*`, database-backed `/portal-import/cloud-files*`, `GET /portal-import/files`, `POST /books-import/from-connector`, GSTR-1 list/filing/delete, GSTR-2B list/delete/summary, GSTR-3B non-import data/freeze/monthly/export routes, and e-Invoice import/list/delete routes now run platform logic before the sidecar catch-all. |
| WhiteBooks GST API | `platform/backend/app/modules/compliance/api/whitebooks_gst_api.py` | Already platform-native under `/api/compliance/gst/whitebooks/*`. |
| Legacy sidecar | `modules/compliance_gst/Finance Tool/server` on `5102` | Still owns most Compliance GST business routes and database startup schema behavior. |

## Current Route Groups

The sidecar mounts these route groups under `/api/*`; the platform exposes them publicly as `/api/compliance/gst/*` through the proxy.

| Sidecar route group | Route file | Endpoint count | Initial migration bucket |
| --- | --- | ---: | --- |
| `/auth` | `auth.js` | 10 | Retire or keep reference-only after platform auth parity. |
| `/workspaces` | `workspaces.js` | 9 | Replace with platform license/workspace context. |
| `/clients` | `clients.js` | 9 | Platform-native in Go 2 through `Company` and `EntityGstin`; sidecar file stays reference-only for this group. |
| `/financial-years` | `financialYears.js` | 6 | Platform-native in Go 2 through workspace-scoped `AdminFinancialYear`; sidecar file stays reference-only for this group. |
| `/platform` | `platform.js` | 2 | Platform-native in Go 2 for context/entity selectors. |
| `/gstr1` | `gstr1.js` | 4 | Go 4 moved listing, filing metadata update, and period delete natively; multipart import stays sidecar until parser code is ported. |
| `/gstr2b` | `gstr2b.js` | 7 | Go 4 moved listing, single/period/range delete, document summary, and supplier summary natively; multipart import stays sidecar until parser code is ported. |
| `/gstr3b` | `gstr3b.js` | 9 | Go 4 moved list, single record, save/upsert, freeze toggle, delete, monthly consolidated, and Excel export routes natively; PDF import stays sidecar until file parser code is ported. |
| `/einvoice` | `einvoice.js` | 4 | Go 4 moved Excel/CSV import, listing, single delete, and period delete natively; sidecar file stays reference-only for this group. |
| `/ims` | `ims.js` | 18 | Move after return data and portal interaction paths are isolated. |
| `/books` | `books.js` | 25 | Move with books sales/purchases data and exports. |
| `/books-import` | `booksImport.js` | 23 | Move after parser/staging schema is mapped. |
| `/portal-import` | `portalImport.js` | 6 | Database-backed `cloud-files` store/list/download is platform-native in Go 3; candidate file listing `/files` is platform-native in Go 4; parser routes `/preview` and `/apply` stay sidecar until the return import parser slice. |
| `/uploads` | `uploads.js` | 5 | Platform-native in Go 3 for upload history, validations, status update, delete, and file download. |
| `/reconciliation` | `reconciliation.js` | 4 | Move after return and books data tables are owned. |
| `/reconciliation-v2` | `reconciliationOptimized.js` | 6 | Move with reconciliation pagination. |
| `/tagging` | `tagging.js` | 32 | Move with reconciliation/tagging tables. |
| `/reports` | `reports.js` | 22 | Move with dashboard/compliance reports. |
| `/reports` | `filingReports.js` | 4 | Shares the `/reports` mount; move with filing reports. |
| `/advanced-reports` | `advancedReports.js` | 22 | Move after base reports. |
| `/core-reports` | `coreReports.js` | 23 | Move after base reports. |
| `/operational-reports` | `operationalReports.js` | 8 | Move after base reports. |
| `/ledgers` | `ledgers.js` | 17 | Move after ledger schema is under Flyway. |
| `/month-close` | `monthClose.js` | 9 | Move late because it cuts across returns, uploads, review packs, and approvals. |

## Platform Proxy Behavior To Preserve

- Browser calls must stay on platform `/api/compliance/gst/*`; no browser direct calls to `5102`.
- Platform forwards the gateway token and tenant/user/GSTIN headers to the sidecar.
- Sidecar routes accept the trusted gateway token and reject direct non-health calls without auth.
- `GET /api/compliance/gst/platform/entities` is workspace-only and does not require selected `company_id`.
- `POST /api/compliance/gst/books-import/from-connector` builds Tally connector staging rows in platform before forwarding to `/books-import/stage-json`.
- `GET /api/compliance/gst/platform/context` now resolves platform workspace, selected company/GSTIN, and Admin financial years natively.
- `POST/GET /api/compliance/gst/portal-import/cloud-files*` and `GET /api/compliance/gst/portal-import/files` now use platform database/download helpers directly; GST Portal automation no longer calls the Compliance GST sidecar for cloud-file storage/list/download and file candidate listing.
- `GET/PUT/DELETE /api/compliance/gst/gstr1/*`, `GET/DELETE /api/compliance/gst/gstr2b/*`, `GET/POST/DELETE /api/compliance/gst/gstr3b/*` non-import return-data routes, and `POST/GET/DELETE /api/compliance/gst/einvoice/*` import and data routes now query sidecar-era tables directly from the platform backend after platform tenant validation.
- KYC seeding happens around selected forwarded GST data/import/reconciliation paths inside the platform proxy.

## Persistence Shape

Compliance GST database ownership is now split:

- Go 2 master/context records are platform-owned: `clients` map to `companies`, `client_gstins` map to `entity_gstins`, and `financial_years` map to workspace-scoped `admin_financial_years`.
- Go 3 upload/cloud-file records are platform-routed but still use the audited sidecar-era tables: `uploads`, `upload_validations`, and `gst_portal_download_files`. These should move into `V6__compliance_gst_tables.sql`.
- Go 4 return-data reads/mutations are platform-routed but still use sidecar-era `gstr1_data`, `gstr2b_data`, `gstr3b_data`, `e_invoice_data`, and `client_gstins` for imported-row GSTIN scoping. These should move into `V6__compliance_gst_tables.sql` with the parser/import tables.
- The remaining GSTR import, portal preview/apply, report, and reconciliation data ownership is still sidecar-driven.
- Startup schema functions in `index.js`: `ensureAuthSchema`, `ensureUploadsSchema`, `ensureBooksSchema`, `ensureTaggingSchema`, `ensureGstinsSchema`, `ensureLedgersSchema`, `createBooksImportSchema`, and `runSchemaMigrations`.
- Core sidecar tables include `users`, `workspaces`, `workspace_members`, `clients`, `financial_years`, `client_gstins`, `uploads`, `upload_validations`, `gstr1_data`, `gstr2b_data`, `gstr3b_data`, `e_invoice_data`, `books_sales`, `books_purchases`, `compliance_settings`, tagging tables, ledger tables, and books import staging/result tables.
- Flyway should not start by dumping every table blindly. First move route behavior into platform modules, then create `V6__compliance_gst_tables.sql` from audited sidecar setup scripts and current database shape.

## Planned Goes

| Go | Scope | Done when |
| --- | --- | --- |
| 1 | Inventory and contract guard | Completed. Docs and tests lock current sidecar mounts, endpoint counts, schema startup order, proxy boundary, and gateway-token guard. |
| 2 | Platform context, clients, financial years | Completed. `/platform`, `/clients`, `/financial-years`, and workspace mapping behavior now run in `platform/backend`; sidecar auth/workspace routes stay reference-only. |
| 3 | Uploads and portal import/cloud-file handoff | Completed. Upload history/validation/status/delete/download and database-backed portal cloud-file store/list/download run in `platform/backend`; GST Portal cloud-file callers use the native service. |
| 4 | Return data imports | In progress. GSTR-1 list/filing/delete, GSTR-2B list/delete/summary, GSTR-3B non-import data/freeze/monthly/export routes, e-Invoice import/list/delete routes, and portal candidate file listing are native; next move GSTR-1/GSTR-2B/GSTR-3B multipart imports and portal parser routes `/preview` and `/apply` that can be isolated from books import. |
| 5 | Books and books import | Move books sales/purchases, connector staging, import batches, rollback, templates, and exports. |
| 6 | Reconciliation and tagging | Move sales/purchase/e-invoice/GSTR-3B reconciliation, optimized pagination, and tagging workflows. |
| 7 | Reports | Move base reports, filing reports, advanced reports, core reports, and operational reports. |
| 8 | Ledgers and month close | Move ledger tables/routes and month-close review/approval/export workflows. |
| 9 if needed | Flyway draft and current database validation | Convert sidecar setup scripts into an audited Flyway draft and validate against a database copy. |
| 10 if needed | Remove sidecar fallback and launch dependency | Remove the catch-all proxy and `5102` launch/watch dependency once all public groups are native. |

## Guard Coverage

- `platform/backend/tests/test_compliance_gst_contract.py` locks the current sidecar route mounts and endpoint counts.
- The same test locks the native Go 2, Go 3, and Go 4 route boundary, catch-all ordering, and sidecar schema startup order.
- Existing Playwright single-surface guards block direct browser calls to `5102`.
- Existing Compliance GST smoke coverage checks direct sidecar non-health auth rejection and platform `/api/compliance/gst/platform/entities` access.

## Immediate Next Slice

Continue Go 4 by moving the remaining return data import paths:

1. `/api/compliance/gst/gstr1/import`
2. `/api/compliance/gst/gstr2b/import`
3. `/api/compliance/gst/gstr3b/import`
4. `/api/compliance/gst/portal-import/preview` and `/apply`

Do not start reports/reconciliation first; those depend on the return/books data tables and are harder to verify before return import tables are platform-native.

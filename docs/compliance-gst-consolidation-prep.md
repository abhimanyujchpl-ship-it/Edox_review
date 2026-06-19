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
| Platform-native additions | `platform/backend/app/modules/compliance/api/gst_proxy.py` and `platform/backend/app/modules/compliance/api/gst_ledgers_month_close.py` | `GET /platform/context`, `GET /platform/entities`, `/clients/*`, `/financial-years/*`, `/uploads/*`, database-backed `/portal-import/cloud-files*`, `/portal-import/files`, `/portal-import/preview`, `/portal-import/apply`, books-import upload/analyze/from-connector/stage-json/review/control/export/template/review-workbook/apply/rollback routes, direct `/books/sales*` and `/books/purchases*` list/manual CRUD/delete/export/import routes, generated GSTR-1 download routes, Books Sales GSTR-1 JSON routes, File GSTR-1 option/preview/generate/mark-filed routes, GSTR-1 import/list/filing/delete, GSTR-2B import/list/delete/summary, GSTR-3B PDF import/list/single/save/freeze/delete/monthly/export routes, e-Invoice import/list/delete routes, optimized reconciliation-v2 reads, all standard reconciliation routes, all tagging auto-tag/summary/pending/manual/confirm/delete/untagged/tagged/restore/all/B2C views, foundational reconciliation report reads, compliance plus filing-summary data/rebuild report reads, base `reports.js` dashboard/settings/control/quality/audit routes, filing report views, advanced/core/operational report groups, IMS summary/records/export/actions/approvals/fetch-history routes, and ledgers/month-close routes now run platform logic before the sidecar catch-all. Filing-summary portal fetch and IMS portal browser operations are platform 501 browser-automation boundaries, not sidecar handoffs. |
| WhiteBooks GST API | `platform/backend/app/modules/compliance/api/whitebooks_gst_api.py` | Already platform-native under `/api/compliance/gst/whitebooks/*`. |
| Legacy sidecar | `modules/compliance_gst/Finance Tool/server` on `5102` | All audited public route groups are now platform-routed; the sidecar remains only for final catch-all retirement and database startup schema behavior until Flyway ownership lands. |

## Current Route Groups

The sidecar mounts these route groups under `/api/*`; the platform exposes them publicly as `/api/compliance/gst/*` through the proxy.

| Sidecar route group | Route file | Endpoint count | Initial migration bucket |
| --- | --- | ---: | --- |
| `/auth` | `auth.js` | 10 | Retire or keep reference-only after platform auth parity. |
| `/workspaces` | `workspaces.js` | 9 | Replace with platform license/workspace context. |
| `/clients` | `clients.js` | 9 | Platform-native in Go 2 through `Company` and `EntityGstin`; sidecar file stays reference-only for this group. |
| `/financial-years` | `financialYears.js` | 6 | Platform-native in Go 2 through workspace-scoped `AdminFinancialYear`; sidecar file stays reference-only for this group. |
| `/platform` | `platform.js` | 2 | Platform-native in Go 2 for context/entity selectors. |
| `/gstr1` | `gstr1.js` | 4 | Go 4 moved JSON/Excel/CSV import, listing, filing metadata update, and period delete natively; sidecar file stays reference-only for this group. |
| `/gstr2b` | `gstr2b.js` | 7 | Go 4 moved JSON/Excel/CSV import, listing, single/period/range delete, document summary, and supplier summary natively; sidecar file stays reference-only for this group. |
| `/gstr3b` | `gstr3b.js` | 9 | Go 4 moved PDF import, list, single record, save/upsert, freeze toggle, delete, monthly consolidated, and Excel export routes natively; sidecar file stays reference-only for this group. |
| `/einvoice` | `einvoice.js` | 4 | Go 4 moved Excel/CSV import, listing, single delete, and period delete natively; sidecar file stays reference-only for this group. |
| `/ims` | `ims.js` | 18 | Go 8 moved summary, records, export, local action, approval queue/decision, portal fetch-history list/download, and explicit portal browser-operation boundaries natively. Sidecar file stays reference-only for this group. |
| `/books` | `books.js` | 25 | Go 5 phase 8 completed the group: direct sales/purchases list, manual add/update/delete, client/period/range deletes, CSV/XLSX exports, file import, generated GSTR-1 downloads, Books Sales GSTR-1 JSON, and File GSTR-1 option/preview/generate/mark-filed helpers now run natively. Sidecar file stays reference-only for this group. |
| `/books-import` | `booksImport.js` | 23 | Go 5 phase 2 moved batch detail, staged/missing/transfer lists and IDs, decision update, dry-run, batch delete/list, and results history natively. Go 5 phase 3 moved batch results/conflicts/errors exports and sales/purchases template download natively. Go 5 phase 4 moved review workbook export/import natively. Go 5 phase 5 moved `stage-json` and Tally connector handoff natively. Go 5 phase 6 moved apply/rollback natively. Go 5 phase 7 moved upload/analyze natively; sidecar file stays reference-only for this group. |
| `/portal-import` | `portalImport.js` | 6 | Database-backed `cloud-files` store/list/download is platform-native in Go 3; candidate file listing `/files` plus parser/apply routes `/preview` and `/apply` are platform-native in Go 4. |
| `/uploads` | `uploads.js` | 5 | Platform-native in Go 3 for upload history, validations, status update, delete, and file download. |
| `/reconciliation` | `reconciliation.js` | 4 | Go 6 phase 4 completed the group: standard sales, e-Invoice, purchases, and GSTR-3B reconciliation now run natively. Sidecar file stays reference-only for this group. |
| `/reconciliation-v2` | `reconciliationOptimized.js` | 6 | Go 6 phase 1 moved optimized sales summary/matched/mismatched/missing and purchase summary routes natively; sidecar file stays reference-only for this group. |
| `/tagging` | `tagging.js` | 32 | Go 6 phase 5 moved core GSTR1/books, eInvoice/books, and GSTR2B/purchases summary, pending, manual, confirm/reject, delete, untagged, and tagged routes natively, plus GSTR1 Books Sales B2C ignore. Go 6 phase 6 moved the three auto-tag routes natively. Go 6 phase 7 moved GSTR1/books and GSTR2B/purchases restore-tags and all-transactions views natively. Go 6 phase 8 moved B2C summary, detailed comparison, and tagged B2C views natively; sidecar `tagging.js` is now reference-only for this group. |
| `/reports` | `reports.js` | 22 | Go 7 phase 1 moved reconciliation-summary, matched, mismatched, and missing report reads natively. Go 7 phase 2 moved compliance and filing-summary data/rebuild reads natively and returns a platform 405 for disabled manual filing-summary PUT. Go 7 phase 3 moved dashboard, compliance-settings, verifications, control, overrides, data-quality, audit-events, and dashboard-overall natively. Go 7 phase 4 replaced filing-summary portal fetch sidecar forwarding with a platform 501 browser-automation boundary. |
| `/reports` | `filingReports.js` | 4 | Go 7 phase 4 moved GSTR-1/GSTR-3B filing report views and drilldowns natively. Sidecar file stays reference-only for this group. |
| `/advanced-reports` | `advancedReports.js` | 22 | Go 7 phase 4 moved this group behind a native dynamic platform route with selected-GSTIN scoping. Sidecar file stays reference-only for this group. |
| `/core-reports` | `coreReports.js` | 23 | Go 7 phase 4 moved this group behind a native dynamic platform route with selected-GSTIN scoping. Sidecar file stays reference-only for this group. |
| `/operational-reports` | `operationalReports.js` | 8 | Go 7 phase 4 moved this group behind native platform routes with selected-GSTIN scoping. Sidecar file stays reference-only for this group. |
| `/ledgers` | `ledgers.js` | 17 | Go 9 moved ledger read/export/import/delete/freeze/update and controls routes natively. Sidecar file stays reference-only for this group. |
| `/month-close` | `monthClose.js` | 9 | Go 9 moved review payload, profile, GSTR-1A, PMT-06, approval, freeze, rollback request, and review-pack export routes natively. Sidecar file stays reference-only for this group. |

## Platform Proxy Behavior To Preserve

- Browser calls must stay on platform `/api/compliance/gst/*`; no browser direct calls to `5102`.
- Platform forwards the gateway token and tenant/user/GSTIN headers to the sidecar.
- Sidecar routes accept the trusted gateway token and reject direct non-health calls without auth.
- `GET /api/compliance/gst/platform/entities` is workspace-only and does not require selected `company_id`.
- `POST /api/compliance/gst/books-import/from-connector` builds Tally connector staging rows and stages them natively through the platform books-import engine.
- `GET /api/compliance/gst/platform/context` now resolves platform workspace, selected company/GSTIN, and Admin financial years natively.
- `POST/GET /api/compliance/gst/portal-import/cloud-files*`, `GET /api/compliance/gst/portal-import/files`, `POST /api/compliance/gst/portal-import/preview`, and `POST /api/compliance/gst/portal-import/apply` now use platform database/download/parser helpers directly; GST Portal automation no longer calls the Compliance GST sidecar for cloud-file storage/list/download, file candidate listing, or return import application.
- `POST/GET/PUT/DELETE /api/compliance/gst/gstr1/*`, `POST/GET/DELETE /api/compliance/gst/gstr2b/*`, `POST/GET/DELETE /api/compliance/gst/gstr3b/*`, and `POST/GET/DELETE /api/compliance/gst/einvoice/*` import and data routes now query sidecar-era tables directly from the platform backend after platform tenant validation.
- Direct `GET/POST/PUT/DELETE /api/compliance/gst/books/sales*` and `/books/purchases*` data/export/import routes, generated GSTR-1 downloads, selected Books Sales GSTR-1 JSON, and File GSTR-1 option/preview/generate/mark-filed helpers now query `books_sales`, `books_purchases`, `gst_activity_log`, `gst_filing_summary`, and `gstr1_data` directly from the platform backend after platform tenant validation.
- Books-import upload/analyze/review/control/export/template/stage-json/apply/rollback routes now query or write `books_import_batches`, staging, missing, transfer, audit, snapshot, result, upload, and upload validation rows directly from the platform backend after platform tenant validation.
- Optimized reconciliation-v2 reads, all standard reconciliation routes, and tagging auto-tag/review/manual/B2C workflows now query return, books, and tagging tables directly from the platform backend after platform tenant validation.
- KYC seeding happens around selected forwarded GST data/import/reconciliation paths inside the platform proxy.

## Persistence Shape

Compliance GST database ownership is now split:

- Go 2 master/context records are platform-owned: `clients` map to `companies`, `client_gstins` map to `entity_gstins`, and `financial_years` map to workspace-scoped `admin_financial_years`.
- Go 3 upload/cloud-file records are platform-routed but still use the audited sidecar-era tables: `uploads`, `upload_validations`, and `gst_portal_download_files`. These should move into `V6__compliance_gst_tables.sql`.
- Go 4 return-data reads/mutations are platform-routed but still use sidecar-era `gstr1_data`, `gstr2b_data`, `gstr3b_data`, `e_invoice_data`, and `client_gstins` for imported-row GSTIN scoping. These should move into `V6__compliance_gst_tables.sql` with the parser/import tables.
- Go 5 direct books data reads/mutations/exports/imports and File GSTR-1 helpers are platform-routed but still use sidecar-era `books_sales`, `books_purchases`, `client_gstins`, `gst_activity_log`, `gst_filing_summary`, and `gstr1_data` for selected GSTIN scoping, generated download tracking, and filing metadata. These should also move into `V6__compliance_gst_tables.sql`.
- Go 5 phase 2/3/4/5/6/7 books-import upload/analyze/review/control/export/template/review-workbook/stage-json/apply/rollback routes are platform-routed but still use sidecar-era `books_import_*`, `uploads`, and `upload_validations` tables. These should also move into `V6__compliance_gst_tables.sql`.
- Go 9 ledgers and month-close workflows are platform-routed but still use sidecar-era ledger, month-close, upload, return, books, tag, IMS, activity, and notice tables. These should move into `V6__compliance_gst_tables.sql` with the rest of the audited Compliance GST schema.
- Startup schema functions in `index.js`: `ensureAuthSchema`, `ensureUploadsSchema`, `ensureBooksSchema`, `ensureTaggingSchema`, `ensureGstinsSchema`, `ensureLedgersSchema`, `createBooksImportSchema`, and `runSchemaMigrations`.
- Core sidecar tables include `users`, `workspaces`, `workspace_members`, `clients`, `financial_years`, `client_gstins`, `uploads`, `upload_validations`, `gstr1_data`, `gstr2b_data`, `gstr3b_data`, `e_invoice_data`, `books_sales`, `books_purchases`, `compliance_settings`, tagging tables, ledger tables, and books import staging/result tables.
- Flyway should not start by dumping every table blindly. First move route behavior into platform modules, then create `V6__compliance_gst_tables.sql` from audited sidecar setup scripts and current database shape.

## Planned Goes

| Go | Scope | Done when |
| --- | --- | --- |
| 1 | Inventory and contract guard | Completed. Docs and tests lock current sidecar mounts, endpoint counts, schema startup order, proxy boundary, and gateway-token guard. |
| 2 | Platform context, clients, financial years | Completed. `/platform`, `/clients`, `/financial-years`, and workspace mapping behavior now run in `platform/backend`; sidecar auth/workspace routes stay reference-only. |
| 3 | Uploads and portal import/cloud-file handoff | Completed. Upload history/validation/status/delete/download and database-backed portal cloud-file store/list/download run in `platform/backend`; GST Portal cloud-file callers use the native service. |
| 4 | Return data imports | Completed. GSTR-1 import/list/filing/delete, GSTR-2B import/list/delete/summary, GSTR-3B PDF import/data/freeze/monthly/export routes, e-Invoice import/list/delete routes, portal candidate file listing, and portal preview/apply import routes are native. |
| 5 | Books and books import | Completed. Direct books sales/purchases routes/exports/imports, generated-download routes, Books Sales GSTR-1 JSON, File GSTR-1 helpers, and all books-import routes are native. |
| 6 | Reconciliation and tagging | Completed. Go 6 phase 1 moved optimized reconciliation-v2 reads natively. Go 6 phase 2 moved standard GSTR-3B reconciliation natively. Go 6 phase 3 moved standard sales and purchase reconciliation natively. Go 6 phase 4 moved standard e-Invoice reconciliation natively. Go 6 phase 5 moved core tagging review/manual/confirm/delete/untagged/tagged workflows natively. Go 6 phase 6 moved auto-tag workflows natively. Go 6 phase 7 moved restore-tags and all-transactions views natively. Go 6 phase 8 moved B2C summary, detailed comparison, and tagged views natively. |
| 7 | Reports | Completed. Go 7 phase 1 moved reconciliation-summary, matched, mismatched, and missing report reads natively. Go 7 phase 2 moved compliance and filing-summary data/rebuild report reads natively. Go 7 phase 3 moved base dashboard/settings/verifications/control/overrides/data-quality/audit/overall dashboard routes natively. Go 7 phase 4 moved filing report views plus advanced/core/operational report groups natively and made filing-summary portal fetch a platform browser-automation boundary. |
| 8 | IMS | Completed. Summary, records, export, local actions, approval queue/decision, portal fetch-history list/download, and explicit portal browser-operation boundaries now run in `platform/backend`. |
| 9 | Ledgers and month close | Completed. Ledger read/export/import/delete/freeze/update/control routes plus month-close review/profile/GSTR-1A/PMT-06/approval/freeze/rollback/export workflows now run in `platform/backend`. |
| 10 | Flyway draft and final sidecar removal | Convert sidecar setup scripts into an audited Flyway draft, validate against a database copy, remove the catch-all proxy, and remove the `5102` launch/watch dependency once all public groups are native. |

## Guard Coverage

- `platform/backend/tests/test_compliance_gst_contract.py` locks the current sidecar route mounts and endpoint counts.
- The same test locks the native Go 2, Go 3, Go 4, Go 5 phase 1/2/3/4/5/6/7/8, Go 6 phase 5/6/7/8, Go 7 phase 1/2/3/4, Go 8 IMS, and Go 9 ledgers/month-close route boundary, catch-all ordering, and sidecar schema startup order.
- Existing Playwright single-surface guards block direct browser calls to `5102`.
- Existing Compliance GST smoke coverage checks direct sidecar non-health auth rejection and platform `/api/compliance/gst/platform/entities` access.

## Immediate Next Slice

Continue after Go 9 ledgers/month-close:

1. Draft Compliance GST Flyway ownership from the audited sidecar schema/setup scripts and current database shape.
2. Validate the draft against a database copy.
3. Remove the `5102` catch-all, launch/watch dependency, and final sidecar runtime references.

# GST Portal Consolidation Prep

This document tracks the GST Portal backend move into the single platform backend separately from Compliance GST.

## Decision

Start with GST Portal before Compliance GST.

GST Portal is Python and now platform-owned under `platform/backend`. Compliance GST is separate and now platform-native as well. GST Portal can be treated as an external portal connector style module internally, but the public route contract must stay `/api/gst-portal/*`.

Runtime consolidation completed in 4 goes. A 5th go is not needed for the current frontend call shape; the previous Compliance GST compatibility catch-all has been removed.

## Current Runtime Shape

| Layer | Current location | Contract |
| --- | --- | --- |
| Frontend route | `platform/frontend/src/modules/gst-portal/*` re-exporting `modules/gst portal/frontend/src/*` | Browser routes stay under `/module/gst-portal/*`. |
| Public API | `platform/backend` | Public API stays under `/api/gst-portal/*`. |
| Platform source | `platform/backend/app/modules/external_portals/gst_portal.py` | Large Python module with portal automation, notices, challan history, ledgers, and payment module routes. |
| Platform loader | `platform/backend/app/modules/gst_portal/api/gst_proxy.py` | Imports the platform-owned source and prefixes its router with `/api/gst-portal`. |
| Legacy shim | `modules/gst portal/backend/gst_proxy.py` | Compatibility import only; no longer owns implementation. |
| Compliance GST dependency | `platform/backend/app/modules/compliance/api/gst_proxy.py` | Separate platform-native Compliance GST module under `/api/compliance/gst/*`; GST Portal no longer forwards unknown paths to it. |

## Current Route Groups

| Route group | Status | Notes |
| --- | --- | --- |
| `/platform/context`, `/platform/entities` | Platform-loaded native | Reads platform workspace/company/GSTIN scope. |
| `/automation/credentials` | Platform-loaded native | Stores and reads GST portal credentials from platform settings/GSTIN data. |
| `/session/*` | Platform-loaded native | Captcha session start, refresh, submit, and cancel flows for portal workflows. |
| `/notices/*` | Platform-loaded native | Notices start/fetch/list/table/view/download flows with visible browser support. |
| `/payments/challan-history/*` | Platform-loaded native | Challan history fetch/list/detail/download flows. |
| `/automation/fetch`, `/automation/gstr1-json-upload`, `/automation/einvoice/fetch` | Platform-loaded native | GST portal returns/e-invoice automation run starters. |
| `/automation/runs/*`, `/automation/einvoice/runs/*`, `/automation/history`, `/automation/version`, `/automation/files*` | Platform-loaded native | Run status/history/file access. Some file paths can retrieve cloud files through Compliance GST. |
| `/automation/ledgers/*`, `/ledgers/electronic-liability-register/*` | Platform-loaded native | Cash/credit/liability ledger automation and parsed data access. |
| `/payments/module/*`, `/payments/approvals/*`, `/payments/closing/*` | Platform-loaded native | GST payment workflow, approval, closing, attachment, Excel import, report, and UTR mail flows. |
| `/{target_path:path}` and root catch-all | Removed | Unknown GST Portal paths return platform 404. |

## Persistence Shape

Current GST Portal storage is mixed:

- Platform relational tables: `companies`, `entity_gstins`, `admin_financial_years`, `system_settings`, `ledger_masters`, and TDS records are read or updated directly.
- Local files under `GSTDownloads`, `downloads/gst`, and `data/gst` hold automation downloads, notices, challan reports, debug artifacts, and payment module JSON.
- GST Portal automation stores cloud-file handoff data through the platform-native Compliance GST database service.

Flyway work should not start by splitting every file-backed store. First lock route behavior, remove the generic sidecar fallback, then decide which file-backed stores become relational tables.

## Planned Goes

| Go | Scope | Done when |
| --- | --- | --- |
| 1 | Inventory and route registration lock | Route groups are documented, tests prove the current platform loader exposes the expected native groups, and docs show the fallback risk. |
| 2 | Move/normalize internal source location | Completed. GST Portal backend source lives under `platform/backend/app/modules/external_portals`, while `/api/gst-portal/*` remains unchanged. |
| 3 | Remove or narrow the catch-all fallback | Completed. Unknown GST Portal paths no longer silently proxy to Compliance GST; the final compatibility catch-all has now been removed. |
| 4 | Final guards and docs | Completed. Single-surface/static guards and docs show GST Portal as platform-owned; legacy `modules/gst portal/backend` is reference-only. |
| 5 if needed | Native replacements for active fallback callers | Not currently required. Add only if a future GST Portal page needs a new `/api/gst-portal/*` path that should not belong to Compliance GST. |

## Guard Coverage

- Backend route registration tests lock the native GST Portal route groups under `/api/gst-portal/*`.
- Route registration tests assert there is no GST Portal catch-all fallback.
- The legacy `modules/gst portal/backend/gst_proxy.py` file is guarded as a shim-only import.
- Single-surface frontend tests still block direct browser calls to legacy sidecar ports.

## Remaining Checks After Runtime Consolidation

1. Draft GST Portal Flyway ownership only after the file-backed stores are reviewed.
2. Keep GST Portal and Compliance GST Java migration planning separate even though both are now platform-native.

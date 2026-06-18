# GST Portal Consolidation Prep

This document tracks the GST Portal backend move into the single platform backend separately from Compliance GST.

## Decision

Start with GST Portal before Compliance GST.

GST Portal is Python and now platform-owned under `platform/backend`, while Compliance GST still runs as the Node sidecar on `5102`. GST Portal can be treated as an external portal connector style module internally, but the public route contract must stay `/api/gst-portal/*`.

Runtime consolidation completed in 4 goes. A 5th go is not needed for the current frontend call shape because the only remaining bridge is the audited Compliance GST compatibility allowlist.

## Current Runtime Shape

| Layer | Current location | Contract |
| --- | --- | --- |
| Frontend route | `platform/frontend/src/modules/gst-portal/*` re-exporting `modules/gst portal/frontend/src/*` | Browser routes stay under `/module/gst-portal/*`. |
| Public API | `platform/backend` | Public API stays under `/api/gst-portal/*`. |
| Platform source | `platform/backend/app/modules/external_portals/gst_portal.py` | Large Python module with portal automation, notices, challan history, ledgers, payment module, and a narrowed Compatibility GST bridge. |
| Platform loader | `platform/backend/app/modules/gst_portal/api/gst_proxy.py` | Imports the platform-owned source and prefixes its router with `/api/gst-portal`. |
| Legacy shim | `modules/gst portal/backend/gst_proxy.py` | Compatibility import only; no longer owns implementation. |
| Compliance GST sidecar dependency | `modules/compliance_gst/Finance Tool/server` on `5102` | Still used by audited Compliance GST-owned compatibility prefixes and cloud-file handoff paths through `COMPLIANCE_GST_BASE_URL`. |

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
| `/{target_path:path}` and root catch-all | Narrowed compatibility bridge | Only forwards audited Compliance GST-owned prefixes used by reused GST Portal screens. Unknown GST Portal paths return platform 404. |

## Persistence Shape

Current GST Portal storage is mixed:

- Platform relational tables: `companies`, `entity_gstins`, `admin_financial_years`, `system_settings`, `ledger_masters`, and TDS records are read or updated directly.
- Local files under `GSTDownloads`, `downloads/gst`, and `data/gst` hold automation downloads, notices, challan reports, debug artifacts, and payment module JSON.
- Compliance GST sidecar storage is used for `portal-import/cloud-files` handoff and cloud-file download/list calls.

Flyway work should not start by splitting every file-backed store. First lock route behavior, remove the generic sidecar fallback, then decide which file-backed stores become relational tables.

## Planned Goes

| Go | Scope | Done when |
| --- | --- | --- |
| 1 | Inventory and route registration lock | Route groups are documented, tests prove the current platform loader exposes the expected native groups, and docs show the fallback risk. |
| 2 | Move/normalize internal source location | Completed. GST Portal backend source lives under `platform/backend/app/modules/external_portals`, while `/api/gst-portal/*` remains unchanged. |
| 3 | Remove or narrow the catch-all fallback | Completed. Unknown GST Portal paths no longer silently proxy to Compliance GST; only audited Compatibility GST prefixes are allowed. |
| 4 | Final guards and docs | Completed. Single-surface/static guards and docs show GST Portal as platform-owned; legacy `modules/gst portal/backend` is reference-only. |
| 5 if needed | Native replacements for active fallback callers | Not currently required. Add only if a future GST Portal page needs a new `/api/gst-portal/*` path that should not belong to Compliance GST. |

## Guard Coverage

- Backend route registration tests lock the native GST Portal route groups under `/api/gst-portal/*`.
- The Compatibility GST bridge is allowlisted and rejects unknown GST Portal paths with platform 404.
- Native GST Portal groups such as `automation`, `session`, `platform`, `notices`, and `payments` are blocked from being added to the Compatibility GST prefix list.
- The legacy `modules/gst portal/backend/gst_proxy.py` file is guarded as a shim-only import.
- Single-surface frontend tests still block direct browser calls to sidecar ports including `5102`.

## Remaining Checks After Runtime Consolidation

1. Separate GST Portal automation/cloud-file handoff from Compliance GST report/import ownership.
2. Draft GST Portal Flyway ownership only after the file-backed stores and sidecar handoff are reviewed.

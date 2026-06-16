# Tracker Consolidation Prep

This document captures the Tracker backend contract after moving known implementation routes from the Node sidecar into `platform/backend`.

The goal is to retire the remaining legacy sidecar fallback without changing browser routes or public API URLs.

## Current Runtime Shape

| Layer | Current location | Contract |
| --- | --- | --- |
| Frontend route | `platform/frontend/src/App.tsx` and `platform/frontend/src/modules/tracker/*` | Browser routes stay under `/module/tracker/*`. |
| Platform API | `platform/backend/app/modules/tracker/api/tracker_proxy.py` plus Tracker service modules | Public API stays under `/api/tracker/*`; known routes run natively. |
| Legacy sidecar source | `modules/tracker/backend/src/server.js` | Retained for parity/reference and tests; no longer launched by platform scripts. |
| Auth boundary | Platform permission and user/license dependencies | Platform validates auth, license, and entity access for native Tracker routes. |
| Temporary fallback boundary | `TRACKER_BASE_URL` / `TRACKER_GATEWAY_TOKEN` | Unknown legacy paths can still be proxied until final sidecar retirement. |

## Temporary Proxy Contract

Known Tracker routes are platform-native. The temporary fallback for unknown legacy paths still:

- Uses `TRACKER_BASE_URL`, defaulting to `http://127.0.0.1:5201/api`.
- Falls back from `127.0.0.1` to `localhost` and `host.docker.internal`.
- Strips hop-by-hop headers and any client-supplied `x-platform-gateway-token`.
- Injects the server-side `TRACKER_GATEWAY_TOKEN`.
- Preserves user auth and license headers, including `Authorization` and `x-license-id`.
- Preserves query parameters, HTTP method, path, and request body.
- Forwards only selected response headers: `content-type`, `content-disposition`, `cache-control`, `etag`, and `last-modified`.

This is covered by `platform/backend/tests/test_tracker_proxy_contract.py` and can be removed after final legacy fallback retirement.

## Route Inventory

All routes below are public through `/api/tracker/*` and now implemented in `platform/backend` for known paths.

| Public platform route | Legacy sidecar route | Purpose |
| --- | --- | --- |
| `/api/tracker/health` | `/api/health` | Platform-native health payload. |
| `/api/tracker/ping` | `/api/ping` | Platform-native ping payload. |
| `/api/tracker/entities` | `/api/entities` | List/create/update/deactivate Tracker entities. |
| `/api/tracker/dashboard` | `/api/dashboard` | Summary and recent activity across Tracker modules. |
| `/api/tracker/validation/tb-mock` | `/api/validation/tb-mock` | Trial-balance validation mock structure. |
| `/api/tracker/rent/*` | `/api/rent/*` | Rent records, imports, upload batches, attachments. |
| `/api/tracker/insurance/*` | `/api/insurance/*` | Generic module records, imports, upload batches, attachments. |
| `/api/tracker/prepaid-expenses/*` | `/api/prepaid-expenses/*` | Generic module records, imports, upload batches, attachments. |
| `/api/tracker/loans/*` | `/api/loans/*` | Generic module records, imports, upload batches, attachments. |
| `/api/tracker/investments/*` | `/api/investments/*` | Generic module records, imports, upload batches, attachments. |
| `/api/tracker/deposits/*` | `/api/deposits/*` | Generic module records, imports, upload batches, attachments. |
| `/api/tracker/share-capital/*` | `/api/share-capital/*` | Generic module records, imports, upload batches, attachments. |
| `/api/tracker/provisions/*` | `/api/provisions/*` | Generic module records, imports, upload batches, attachments. |
| `/api/tracker/fixed-assets/*` | `/api/fixed-assets/*` | Fixed asset data entry, imports, reports, masters, and status tracking. |

Generic module routes have the same shape for Insurance, Prepaid Expenses, Loans, Investments, Deposits, Share Capital, and Provisions:

- `GET /`
- `POST /`
- `GET /:id`
- `PUT /:id`
- `DELETE /:id`
- `POST /:id/attachments`
- `POST /import/preview`
- `POST /import`
- `GET /upload-batches`
- `GET /upload-batches/:id`
- `DELETE /upload-batches/:id`

Rent uses the same route shape but has its own repository and field mapping.

Fixed asset routes include:

- Asset CRUD/import/export/template routes.
- Depreciation schedule, Monthly FAR, and Schedule III reports.
- Asset tracker status and status history.
- Useful life, class/group, vendor, location, and cost centre masters.

## Database Ownership Inventory

Tracker schema is currently created from Node startup via `ensureRentSchema()` and additional fixed-asset service setup. Before Java/Flyway migration, these must become ordered Flyway migrations.

| Table/object group | Current source | Notes |
| --- | --- | --- |
| `tracker_rents` | `modules/tracker/sql/schema.sql` | Dedicated rent table. |
| `tracker_insurance`, `tracker_prepaid_expenses`, `tracker_loans`, `tracker_investments`, `tracker_deposits`, `tracker_share_capital`, `tracker_provisions` | `modules/tracker/sql/schema.sql` | Legacy LIKE tables exist, but active generic modules use `tracker_module_records`. Verify whether these tables still contain production data before retiring. |
| `tracker_module_records` | `modules/tracker/sql/schema.sql`, `entity-wise-data-storage.sql` | Generic module table keyed by `entity_id`, `module_key`, and `import_key`. |
| `tracker_upload_batches` | `modules/tracker/sql/schema.sql`, `entity-wise-data-storage.sql` | Import audit/history storage. |
| `tracker_entities` | `entity-wise-data-storage.sql`, `fix-license-entity-access.sql` | License-scoped entity master. |
| `fixed_assets` | `entity-wise-data-storage.sql`, fixed-asset SQL upgrades, fixed-asset service setup | Main fixed asset register. |
| `fixed_asset_status_history` | `fixed-asset-phase7-phase8.sql` | Asset status change history. |
| `fixed_asset_schedule_master` | `fixed-assets-accounting-upgrade.sql` | Schedule III/accounting master. |
| `fixed_asset_useful_life_master`, `fixed_asset_class_master`, `fixed_asset_group_master` | `fixed-assets/far-master-persistence.sql`, fixed-asset service setup | FAR master persistence. |
| `fixed_asset_vendor_master`, `fixed_asset_location_master`, `fixed_asset_cost_centre_master` | `entity-wise-data-storage.sql`, fixed-asset service setup | Entity-scoped fixed asset masters. |

## Migration Sequence

1. Keep `/api/tracker/*` as the public contract.
2. Keep representative Tracker API behavior tests green for health, entities, dashboard, rent, one generic module, upload batches, and fixed-assets.
3. Move auth/session resolution from Tracker sidecar code to platform backend dependencies.
4. Move Tracker repositories/services into platform backend without changing URLs.
5. Convert the SQL files above into Flyway migrations.
6. Remove sidecar startup from `start-backends.ps1` after the platform-native Tracker implementation passes smoke tests. Completed for the platform launch scripts.
7. Remove `TRACKER_BASE_URL` and `TRACKER_GATEWAY_TOKEN` only after no platform code depends on the sidecar.

## Behavior Lock Coverage

| Coverage | Test |
| --- | --- |
| Platform proxy header/path/query/body contract | `platform/backend/tests/test_tracker_proxy_contract.py` |
| Platform-native health/ping/entities/dashboard/entity writes, validation TB mock, fixed-assets read routes, fixed-assets master mutations, asset create/update/import, lower-risk asset writes, core rent routes, rent import/upload batches, and generic module records/imports/upload batches | `platform/backend/tests/test_tracker_native_routes.py` |
| Sidecar health and gateway-token boundary | `modules/tracker/backend/tests/tracker-api-contract.test.js` |
| Entity list license scope and management header | `modules/tracker/backend/tests/tracker-api-contract.test.js` |
| Dashboard summary/activity response shape | `modules/tracker/backend/tests/tracker-api-contract.test.js` |
| Validation TB mock response shape | `modules/tracker/backend/tests/tracker-api-contract.test.js` |
| Rent create payload normalization/decoration | `modules/tracker/backend/tests/tracker-api-contract.test.js` |
| Generic module create contract using Insurance | `modules/tracker/backend/tests/tracker-api-contract.test.js` |
| Generic upload batch audit mapping | `modules/tracker/backend/tests/tracker-api-contract.test.js` |
| Fixed-assets authenticated route availability, read/report/status response shape, master mutation payload shape, and lower-risk write payload shape | `modules/tracker/backend/tests/tracker-api-contract.test.js` |

## Open Checks Before Final Retirement

- Smoke the full Tracker browser workflow through `8116` now that platform scripts no longer launch `5201`.
- Keep the unknown legacy proxy fallback only until final sidecar removal is approved by browser/API smoke results.
- Confirm whether legacy tables such as `tracker_insurance`, `tracker_loans`, and similar LIKE tables contain production rows.
- Confirm whether fixed-asset runtime setup in `fixedAssetService.js` overlaps with SQL files and remove duplication during Flyway conversion.
- Confirm expected error payloads for expired sessions, missing entity access, missing `entity_id`, and invalid UUIDs.
- Confirm whether `/api/tracker/fixed-assets/test` should remain unauthenticated at entity level after merge.

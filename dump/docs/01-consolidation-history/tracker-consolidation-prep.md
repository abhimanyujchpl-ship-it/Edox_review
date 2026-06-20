# Tracker Consolidation Prep

This document captures the Tracker backend contract after moving known implementation routes from the Node sidecar into `platform/backend`.

The goal is to preserve browser routes and public API URLs while moving Tracker database ownership into Flyway. The first Tracker Flyway draft is tracked in `platform/backend/db/migration/V2__tracker_tables.sql`; review notes are in `dump/docs/02-flyway-database-history/tracker-flyway-plan.md`.

## Current Runtime Shape

| Layer | Current location | Contract |
| --- | --- | --- |
| Frontend route | `platform/frontend/src/App.tsx` and `platform/frontend/src/modules/tracker/*` | Browser routes stay under `/module/tracker/*`. |
| Platform API | `platform/backend/app/modules/tracker/api/tracker_proxy.py` plus Tracker service modules | Public API stays under `/api/tracker/*`; known routes run natively. |
| Legacy sidecar source | `modules/tracker/backend/src/server.js` | Retained for parity/reference and sidecar contract tests; no longer launched or proxied by platform scripts. |
| Auth boundary | Platform permission and user/license dependencies | Platform validates auth, license, and entity access for native Tracker routes. |
| Unknown paths | Platform router 404 | The platform backend no longer forwards unknown Tracker paths to the legacy sidecar. |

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

Tracker schema was previously created from Node startup via `ensureRentSchema()` and additional fixed-asset service setup. The first ordered Flyway draft is now in `platform/backend/db/migration/V2__tracker_tables.sql`, pending validation against a database copy.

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
5. Convert the SQL files above into Flyway migrations. Completed as draft `platform/backend/db/migration/V2__tracker_tables.sql`; keep it in review until baseline and production row checks are finished.
6. Remove sidecar startup from `start-backends.ps1` after the platform-native Tracker implementation passes smoke tests. Completed for the platform launch scripts.
7. Remove the platform sidecar fallback and Tracker sidecar settings. Completed for the platform backend.

## Behavior Lock Coverage

| Coverage | Test |
| --- | --- |
| Platform-native health/ping/entities/dashboard/entity writes, validation TB mock, fixed-assets read routes, fixed-assets master mutations, asset create/update/import, lower-risk asset writes, core rent routes, rent import/upload batches, and generic module records/imports/upload batches | `platform/backend/tests/test_tracker_native_routes.py` |
| Sidecar health and gateway-token boundary | `modules/tracker/backend/tests/tracker-api-contract.test.js` |
| Entity list license scope and management header | `modules/tracker/backend/tests/tracker-api-contract.test.js` |
| Dashboard summary/activity response shape | `modules/tracker/backend/tests/tracker-api-contract.test.js` |
| Validation TB mock response shape | `modules/tracker/backend/tests/tracker-api-contract.test.js` |
| Rent create payload normalization/decoration | `modules/tracker/backend/tests/tracker-api-contract.test.js` |
| Generic module create contract using Insurance | `modules/tracker/backend/tests/tracker-api-contract.test.js` |
| Generic upload batch audit mapping | `modules/tracker/backend/tests/tracker-api-contract.test.js` |
| Fixed-assets authenticated route availability, read/report/status response shape, master mutation payload shape, and lower-risk write payload shape | `modules/tracker/backend/tests/tracker-api-contract.test.js` |

## Open Checks Before Flyway Ownership

- Confirm whether legacy tables such as `tracker_insurance`, `tracker_loans`, and similar LIKE tables contain production rows.
- Confirm the Flyway draft against a copy of the current database before enabling Flyway ownership.
- Confirm expected error payloads for expired sessions, missing entity access, missing `entity_id`, and invalid UUIDs.
- Confirm whether `/api/tracker/fixed-assets/test` should remain unauthenticated at entity level after merge.

# Tracker Flyway Plan

Tracker is now served by `platform/backend`; this file records the database handoff needed before the later Java Spring Boot move.

## Migration Draft

Draft file: `platform/backend/db/migration/V2__tracker_tables.sql`

The draft consolidates these Tracker schema sources:

| Source | Covered objects |
| --- | --- |
| `modules/tracker/sql/schema.sql` | Rent table, generic module records, upload batches, legacy LIKE tables. |
| `modules/tracker/sql/entity-wise-data-storage.sql` | Entity scoping, fixed assets, fixed asset vendor/location/cost centre masters. |
| `modules/tracker/sql/fix-license-entity-access.sql` | License/user columns and optional foreign keys. Seed rows are intentionally excluded. |
| `modules/tracker/sql/fixed-assets/far-master-persistence.sql` | Useful life, class, and group masters. |
| `modules/tracker/sql/fixed-assets-accounting-upgrade.sql` | Fixed asset accounting fields and Schedule III master. |
| `modules/tracker/sql/fixed-asset-phase7-phase8.sql` | Asset condition/status fields and status history. |

The draft is intentionally idempotent for review against the current database. Before Flyway takes ownership, decide whether production should use a `V1__baseline_existing_schema.sql` file or Flyway `baselineOnMigrate`.

## Excluded Data

Environment-specific seed rows from `fix-license-entity-access.sql` are not in the Flyway draft. Entity records should be created by application workflows or by a separately reviewed tenant bootstrap migration.

## Pre-Apply Checks

Run these checks against a database copy before applying Flyway to the live database:

```sql
SELECT relname AS table_name, n_live_tup AS estimated_rows
FROM pg_stat_user_tables
WHERE relname IN (
  'tracker_insurance',
  'tracker_prepaid_expenses',
  'tracker_loans',
  'tracker_investments',
  'tracker_deposits',
  'tracker_share_capital',
  'tracker_provisions',
  'tracker_fixed_asset_register'
)
ORDER BY relname;
```

If any legacy LIKE table has rows, preserve or migrate that data before retiring those tables. Active generic module routes use `tracker_module_records`.

Also compare the draft with the current live schema for:

- Existing constraints on `tracker_module_records`.
- Duplicate `(entity_id, module_key, import_key)` rows before relying on `idx_tracker_module_records_entity_module_import_key`.
- Fixed asset columns added by older runtime setup.
- Null values in `tracker_entities.license_id` before adding stricter ownership rules.
- Duplicate fixed asset numbers per entity before relying on `ux_fixed_assets_entity_asset_no`.

## Validation Result

`V2__tracker_tables.sql` was validated on 2026-06-18 with `platform/backend/tools/validate_flyway_drafts.py`.

- Clean empty PostgreSQL apply passed.
- Idempotent re-apply on the same scratch schema passed.
- Current database comparison has no current Tracker tables or columns missing from the draft after adding `tracker_entities.platform_company_id` and the legacy `tracker_fixed_asset_register` compatibility table.
- Legacy LIKE tables currently have `0` rows and will receive nullable `entity_id` columns when the draft is applied.
- `fixed_asset_schedule_master` and `fixed_asset_status_history` are new draft-owned tables and are not in the current database yet.

Detailed validation notes are in `dump/docs/02-flyway-database-history/flyway-validation-tracker-payroll.md`.

## Acceptance

- Tracker application tests stay green using the platform-native routes.
- The migration applies cleanly to an empty database. Completed on 2026-06-18.
- The migration is reconciled against the current database shape without draft gaps. Completed on 2026-06-18; final live apply should still use a database copy.
- New Tracker schema changes stop being added from application startup once Flyway ownership starts.

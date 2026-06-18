# Tracker and Payroll Flyway Validation

Validation date: 2026-06-18

Scope:

- `platform/backend/db/migration/V2__tracker_tables.sql`
- `platform/backend/db/migration/V3__payroll_tables.sql`
- Read-only comparison against the configured current app database.
- Disposable PostgreSQL scratch database in Docker for clean apply and idempotency checks.

## Validation Tool

Reusable script:

```powershell
cd platform/backend
.\.venv\Scripts\python.exe tools\validate_flyway_drafts.py --scratch-url postgresql://postgres:postgres@127.0.0.1:55441/edox_flyway_validate
```

The script applies the Tracker and Payroll drafts only to the scratch database. It reads the current app database for schema comparison only and sanitizes database URLs in output.

## Results

| Check | Result |
| --- | --- |
| Clean empty PostgreSQL apply | Passed |
| Re-apply on same scratch schema | Passed |
| Tracker current-schema drift after patch | No current tables or columns are missing from the draft |
| Payroll current-schema drift | No current tables or columns are missing from the draft |
| Scratch schema totals | 52 domain tables, 937 columns, 146 indexes, 88 constraints |
| Scratch Payroll scope | 31 `payroll_*` tables |
| Scratch Tracker scope | 12 `tracker_*` tables and 9 fixed-asset tables |

## Fixes Made During Validation

- Added `tracker_entities.platform_company_id` to the Tracker draft because it exists in the current database.
- Added the empty legacy compatibility table `tracker_fixed_asset_register` to the Tracker draft because it exists in the current database.
- Added explicit `entity_id` `ALTER TABLE` clauses for legacy Tracker LIKE tables. `CREATE TABLE IF NOT EXISTS ... LIKE tracker_rents` does not alter existing tables, so existing databases would otherwise miss `entity_id`.

## Current Database Notes

The current database comparison is intentionally read-only. These differences remain until the draft is applied to the current database or to a copy:

- The draft adds `entity_id` to `tracker_insurance`, `tracker_prepaid_expenses`, `tracker_loans`, `tracker_investments`, `tracker_deposits`, `tracker_share_capital`, `tracker_provisions`, and `tracker_fixed_asset_register`.
- All eight legacy Tracker LIKE tables currently have `0` rows, so adding nullable `entity_id` is low risk.
- The draft creates `fixed_asset_schedule_master` and `fixed_asset_status_history`; these tables are not present in the current database yet.

## Acceptance

Tracker and Payroll Flyway drafts are now validated enough for the single-backend milestone. Before applying Flyway to a live production database, use a database copy and decide whether to use a baseline migration or Flyway `baselineOnMigrate`.

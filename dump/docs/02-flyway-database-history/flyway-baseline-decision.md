# Flyway Baseline Decision

Decision date: 2026-06-18

## Decision

Use Flyway `baselineOnMigrate` for the current existing Edox_JW database, with baseline version `1`.

Do not create a large `V1__baseline_existing_schema.sql` snapshot yet.

Recommended current-database settings for the first Java/Spring Boot Flyway run:

```properties
spring.flyway.enabled=true
spring.flyway.baseline-on-migrate=true
spring.flyway.baseline-version=1
spring.flyway.baseline-description=Existing Edox Python schema
```

Keep `V2__tracker_tables.sql` and `V3__payroll_tables.sql` as post-baseline alignment migrations. They are intentionally idempotent and have already been validated against an empty PostgreSQL database and the current database shape.

## Rationale

- The current database already contains many tables that were created before Flyway ownership.
- Some domains still have runtime schema setup behavior and sidecar-owned persistence.
- A generated `V1__baseline_existing_schema.sql` would be very large, difficult to review, and likely to freeze legacy objects that should be retired during 26AS/GST consolidation.
- `baselineOnMigrate` lets Flyway start tracking the existing database without replaying a fragile historical dump.
- New schema changes after the baseline should be normal reviewed migrations owned by Java/Spring Boot.

## Ownership Decision

Java/Spring Boot should own Flyway from day one of the Java backend.

FastAPI should not become the production Flyway runner. The Python backend can keep the validation tools in `platform/backend/tools`, but once Java starts owning a domain, schema changes for that domain should stop being added through FastAPI startup paths or sidecar boot scripts.

## Required Gate Before Enforcing Foreign Keys

Payroll `entity_id` is designed to map to `companies.id`.

Evidence:

- Payroll entity options are loaded from `companies`.
- Payroll access checks use the selected `entity_id` as the platform company ID.
- Payroll business modules call `SELECT 1 FROM companies WHERE id = :entity_id` before writes.
- Payroll Flyway draft uses integer `entity_id` consistently across `payroll_*` tables.

Latest Go 7 database audit on 2026-06-19:

- `companies`: 30 rows.
- Payroll tables with `entity_id`: 31.
- Payroll rows with non-null `entity_id`: 331.
- All Payroll entity references resolve to `companies.id` except `payroll_master_records`.
- `payroll_master_records` has 10 active rows across 3 missing company IDs:
  - `entity_id = 16`: 6 `employee_category`, 1 `leave_general_settings`, 1 `payroll_user`.
  - `entity_id = 17`: 1 `payroll_user`.
  - `entity_id = 18`: 1 `payroll_user`.

Do not add hard foreign keys from Payroll tables to `companies(id)` until those rows are remapped to valid companies, deleted after export, or remapped to an approved archival company after business confirmation. Cleanup details are in `dump/docs/02-flyway-database-history/payroll-data-cleanup-before-constraints.md`.

Reusable audit:

```powershell
cd platform/backend
.\.venv\Scripts\python.exe tools\audit_payroll_entity_scope.py
```

## Payroll Attendance Behavior To Preserve In Java

The Java rewrite must preserve these Payroll side effects and calculations:

- Approved leave applications create or update `payroll_attendance_records` for each leave date, using status `leave` or `lop`.
- Leave approval and leave create/update recalculate `payroll_leave_balances` and write `payroll_leave_ledger`.
- Approved missed-punch requests upsert attendance rows as `present`, including corrected check-in/check-out times.
- Approved WFH requests create or update attendance rows as `wfh` for each approved date.
- Manual attendance, daily attendance, check-in, and check-out writes must also sync typed attendance columns such as `attendance_date`, `check_in_time`, `check_out_time`, `work_hours`, `ot_hours`, `late_by_minutes`, `early_exit_minutes`, `attendance_status`, `activity_status`, and `final_attendance_status`.
- Self check-in/check-out uses India time, blocks duplicate same-day check-in, requires check-in before check-out, and updates the same attendance row on checkout.
- Monthly payroll generation reads attendance rows for the payroll month and derives present days, leave days, paid/unpaid leave, LOP days, absent days, missed-punch days, not-recorded days, OT hours, payable days, and payment status.
- Missed-punch payroll treatment supports `treat_as_lop`, `hold`, and `present_until_approval`.
- LOP calculation supports `calendar_days` and `working_days`.
- Payroll generation must not overwrite already processed monthly payroll rows.

## Next Step

Before Java Flyway is enabled against a shared database:

1. Execute the approved cleanup from `dump/docs/02-flyway-database-history/payroll-data-cleanup-before-constraints.md` for the 10 orphan `payroll_master_records` rows.
2. Run `tools/audit_payroll_entity_scope.py` until it reports no missing company IDs.
3. Run `tools/validate_flyway_drafts.py` against a fresh scratch database.
4. Start Spring Boot with Flyway `baselineOnMigrate=true` for existing databases.

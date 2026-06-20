# Compliance GST Flyway Validation

Date: 2026-06-19

## Scope

Validated `platform/backend/db/migration/V6__compliance_gst_tables.sql` after final Compliance GST backend consolidation.

This validation did not write to the configured app database. The configured database check was read-only schema introspection.

## Results

| Check | Result |
| --- | --- |
| Disposable PostgreSQL syntax check | Passed |
| Disposable PostgreSQL idempotency check | Passed |
| Configured DB table presence check | Passed |
| Configured DB drift coverage check | Passed |

## Details

- Ran V6 twice against an isolated Docker PostgreSQL 16.14 instance.
- Both runs completed successfully with `ON_ERROR_STOP=1`.
- The second run produced only expected `already exists, skipping` notices.
- The configured app database already has all 40 tables covered by V6.
- Read-only schema comparison found 172 draft columns missing from existing configured DB tables.
- V6 now includes an additive `ADD COLUMN IF NOT EXISTS` repair block covering all 172 drift columns before index creation.

## Remaining Work

Before Java/Spring Boot owns this domain in production:

1. Review whether the additive drift columns should stay as nullable compatibility columns or be tightened later with data backfill and `NOT NULL` constraints.
2. Run the full Flyway sequence through the Java/Spring Boot migration runner once that foundation exists.
3. Keep the legacy Node Compliance GST source reference-only until parity is accepted.

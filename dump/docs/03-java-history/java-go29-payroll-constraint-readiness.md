# Java Go 29 - Payroll Constraint Readiness

Date: 2026-06-20

Goal: keep Payroll ready for production-grade referential integrity without adding hard company foreign keys before the legacy data is clean.

## Result

Status: `blocked-by-known-orphans`

This go added a repeatable Java-readiness audit wrapper and a Java test guard. No cleanup SQL was run and no hard Payroll foreign keys were added.

## Current Blocking Data

The existing read-only Payroll audit still documents the blocker:

| Item | Value |
| --- | --- |
| Blocking table | `payroll_master_records` |
| Missing company IDs | `16`, `17`, `18` |
| Blocking active rows | `10` |
| Payroll tables with `entity_id` | `31` |
| Payroll rows with non-null `entity_id` | `341` |
| Other Payroll `entity_id` tables | No missing company IDs in the 2026-06-20 audit rerun |

Detailed row review SQL and cleanup options are in `dump/docs/02-flyway-database-history/payroll-data-cleanup-before-constraints.md`.

## Added Readiness Gate

New script:

```powershell
platform/java-backend/scripts/run_payroll_constraint_audit.ps1
```

Default behavior:

- Runs the existing read-only Payroll entity/company audit.
- Returns a normalized JSON result for Java production-readiness tracking.
- Exits `0` when orphans are found unless `-FailOnOrphans` is passed, so the script can be used for documentation without blocking local development.
- Never applies cleanup or schema changes.

Strict gate usage:

```powershell
platform/java-backend/scripts/run_payroll_constraint_audit.ps1 -FailOnOrphans
```

Use `EDOX_PAYROLL_AUDIT_DATABASE_URL` or `-DatabaseUrl` to point it at an approved clone/local database.

2026-06-20 verification result:

| Check | Value |
| --- | --- |
| Script exit | `0` |
| Status | `blocked-by-orphans` |
| Constraint-ready | `false` |
| Blocking table count | `1` |
| Blocking row count | `10` |
| Java Maven tests | `80` passed |

## Java Migration Guard

`EdoxJnbApiApplicationTests` now verifies that `V3__payroll_tables.sql` does not introduce hard Payroll company foreign keys while the cleanup audit is still blocked.

The guarded decision remains:

- Keep `V3__payroll_tables.sql` idempotent and without hard `entity_id -> companies(id)` enforcement.
- Add those constraints only in a later Flyway migration after the audit exits cleanly or approved exception handling is documented and applied.

## Required Cleanup Before Hard FK

Before adding a hard Payroll `entity_id` foreign key migration:

1. Review the `payroll_master_records` rows for missing entity IDs `16`, `17`, and `18`.
2. Get business approval for remap, delete-after-export, or archival-company remap.
3. Apply the cleanup on a database clone first.
4. Run the strict audit until it exits cleanly.
5. Rehearse the follow-up constraint migration on the cleaned clone.

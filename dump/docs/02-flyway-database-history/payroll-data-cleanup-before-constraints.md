# Payroll Data Cleanup Before Constraints

Audit date: 2026-06-19

This document is Go 7 of the Java Spring Boot readiness cleanup. It records the data cleanup gate before adding hard Payroll foreign keys from `payroll_* entity_id` columns to `companies(id)`.

No database writes were made during this audit.

## Read-Only Audit Result

Command:

```powershell
cd platform/backend
.\.venv\Scripts\python.exe tools\audit_payroll_entity_scope.py
```

Current result:

| Check | Value |
| --- | --- |
| `company_count` | `30` |
| Payroll tables with `entity_id` | `31` |
| Payroll rows with non-null `entity_id` | `331` |
| Tables with missing company IDs | `1` |
| Blocking table | `payroll_master_records` |
| Blocking rows | `10` active rows |

Breakdown:

| Missing `entity_id` | Rows | Active rows | Master types |
| --- | --- | --- | --- |
| `16` | `8` | `8` | `6 employee_category`, `1 leave_general_settings`, `1 payroll_user` |
| `17` | `1` | `1` | `1 payroll_user` |
| `18` | `1` | `1` | `1 payroll_user` |

All other Payroll tables currently resolve their non-null `entity_id` values to existing `companies.id` rows.

Java readiness wrapper:

```powershell
platform/java-backend/scripts/run_payroll_constraint_audit.ps1
```

Use `-FailOnOrphans` on an approved clone when this audit should act as a hard release gate.

2026-06-20 Java readiness rerun:

| Check | Value |
| --- | --- |
| Status | `blocked-by-orphans` |
| Payroll rows with non-null `entity_id` | `341` |
| Blocking table count | `1` |
| Blocking row count | `10` |
| Blocking table | `payroll_master_records` |

The blocker remains the same: company IDs `16`, `17`, and `18` are missing from `companies(id)`.

## Constraint Decision

Do not add hard foreign keys from Payroll tables to `companies(id)` until the audit exits with no `tables_with_missing_company_ids`.

The current `V3__payroll_tables.sql` draft intentionally does not enforce those hard FKs yet. It should stay that way until this cleanup is completed and re-audited.

Soft-deleting the rows alone is not enough for a hard FK because `payroll_master_records.entity_id` is `NOT NULL`; every retained row still needs a valid `companies.id`.

## Cleanup Options

Use one of these options for each missing `entity_id` after business confirmation.

| Option | When to use | Result |
| --- | --- | --- |
| Remap | The rows belong to an existing active company. | Update `entity_id` from `16`, `17`, or `18` to the approved current `companies.id`. |
| Delete after export | The rows are stale setup/test rows and must not remain in production. | Export the rows for audit evidence, then hard-delete the confirmed stale rows. |
| Create archival company and remap | The rows must be retained but no active company is correct. | Create an approved archival `companies` row, then remap the orphan rows to it. |

## Review SQL Templates

Review rows before choosing a cleanup action:

```sql
SELECT
  id,
  entity_id,
  master_type,
  record_code,
  display_name,
  is_active,
  deleted_at,
  created_at,
  updated_at,
  payload
FROM payroll_master_records
WHERE entity_id IN (16, 17, 18)
ORDER BY entity_id, master_type, id;
```

Remap template, to be run only after the target company ID is approved:

```sql
BEGIN;

UPDATE payroll_master_records
SET entity_id = :approved_target_company_id,
    updated_at = NOW()
WHERE entity_id = :orphan_entity_id
  AND entity_id NOT IN (SELECT id FROM companies)
RETURNING id, entity_id, master_type, record_code, display_name;

-- Re-run the audit query before COMMIT.
ROLLBACK;
```

Delete-after-export template, to be run only after confirming the rows are stale:

```sql
BEGIN;

CREATE TEMP TABLE payroll_master_records_cleanup_review AS
SELECT *
FROM payroll_master_records
WHERE entity_id = :orphan_entity_id
  AND entity_id NOT IN (SELECT id FROM companies);

DELETE FROM payroll_master_records
WHERE entity_id = :orphan_entity_id
  AND entity_id NOT IN (SELECT id FROM companies)
RETURNING id, entity_id, master_type, record_code, display_name;

-- Export/review payroll_master_records_cleanup_review before COMMIT.
ROLLBACK;
```

## Acceptance Gate

Before enabling hard Payroll `entity_id -> companies(id)` constraints:

1. Decide the action for source entity IDs `16`, `17`, and `18`.
2. Apply the approved remap/delete plan against a database copy first.
3. Run `tools/audit_payroll_entity_scope.py` until it exits `0`.
4. Validate `V3__payroll_tables.sql` plus the future constraint migration on a clean scratch database and an existing database copy.
5. Only then add hard foreign keys in a new Flyway migration.

## Go 8 Input

Go 8 can continue API contract/readiness guards while this data cleanup waits for business confirmation. Do not block API contract locking on the actual data write, but keep Payroll hard-FK enforcement blocked until this audit is clean.

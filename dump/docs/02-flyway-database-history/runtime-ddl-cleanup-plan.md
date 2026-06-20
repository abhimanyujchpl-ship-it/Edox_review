# Runtime DDL Cleanup Plan

Plan date: 2026-06-19

This plan is Go 6 of the Java Spring Boot readiness cleanup. It converts the Flyway ownership inventory into a source-by-source cleanup plan for schema creation that still happens from Python runtime code.

## Rule For Java Readiness

After Java/Spring Boot starts owning a domain, schema changes for that domain must be Flyway migrations only.

Do not add new runtime `CREATE TABLE`, `ALTER TABLE`, `CREATE INDEX`, or SQLAlchemy `metadata.create_all` behavior without updating this plan and creating or scheduling the matching Flyway migration.

## Current Runtime-DDL Source Registry

This list is guarded by `platform/backend/tests/test_runtime_ddl_cleanup_plan.py`.

| Source file | Current behavior | Owner | Cleanup decision |
| --- | --- | --- | --- |
| `platform/backend/app/main.py` | Runs SQLAlchemy `Base.metadata.create_all`; creates/repairs TEAM, core/auth/tenancy, Master Admin compatibility, sync/collector, automation-agent, TDS, KYC, and external-connector tables/indexes from startup. | Multiple platform domains | Split by domain. Keep temporarily until the matching Flyway drafts exist, then remove startup DDL in small domain slices. |
| `platform/backend/scripts/init_db_schema.py` | Manual SQLAlchemy metadata bootstrap script. | Existing Python bootstrap | Retire after Java/Flyway foundation can initialize the database. Do not use as Java production schema owner. |
| `platform/backend/app/modules/external-connectors/services/traces_service.py` | Creates and alters TRACES persistence/cache/history/download/session tables and indexes on demand. | External Connectors | Move server-owned persistence to an External Connectors Flyway migration. Keep browser automation outside Java. |
| `platform/backend/app/modules/external-connectors/services/income_tax_service.py` | Creates Income Tax saved-file and e-pay rows tables/indexes on demand. | External Connectors | Move to the same External Connectors Flyway migration family as TRACES persistence. |
| `platform/backend/app/modules/compliance/services/form26as_state.py` | Creates the configured 26AS JSONB state table on first use. | 26AS | Java Go 13 added `V7__compliance_26as_state.sql` for the JSONB state table. Keep the Python runtime DDL temporarily until Python 26AS writes are retired; design relational split later. |
| `platform/backend/app/modules/finance_reporting/api/retail_mis.py` | Creates retail MIS ordering audit table/index and adds display-order column. | Accounting/Finance Reporting | Move into a Retail MIS or Finance Reporting Flyway migration before Java owns finance reporting. |

## Cleanup Sequence

| Step | Scope | Exit condition |
| --- | --- | --- |
| 1 | Freeze new runtime DDL | Any new runtime-DDL source file must update this plan and its guard test. |
| 2 | Core platform draft | Core/auth/tenancy/Master Admin, permissions, companies, workspace/license access, sync foundations, and shared settings/documents have a reviewed Flyway migration. |
| 3 | TEAM draft | All TEAM tables and indexes from `_team_schema_migrations()` are in Flyway. |
| 4 | External Connectors draft | TRACES and Income Tax server-owned persistence tables/indexes are in Flyway; browser/portal automation remains outside Java. |
| 5 | TDS draft | `compliance_tds_*`, `tds_filing_*`, and `lower_no_deduction` are in Flyway. |
| 6 | 26AS state draft | Completed in Java Go 13 as `V7__compliance_26as_state.sql`; relational normalization remains a separate design task. |
| 7 | Finance/Accounting drafts | Retail MIS runtime DDL and other finance/accounting SQLAlchemy-owned tables are moved into reviewed domain migrations. |
| 8 | Remove startup DDL | Delete or disable domain startup DDL only after its migration has been validated against an existing database copy and a clean scratch database. |

## Important Sequencing Notes

- Do not remove `Base.metadata.create_all` globally until the core platform migration covers all SQLAlchemy tables still created by metadata.
- Do not migrate seed data such as environment-specific users or credentials into Flyway. Keep environment-specific bootstrapping in application/admin workflows.
- Keep existing validated drafts: `V2__tracker_tables.sql`, `V3__payroll_tables.sql`, and `V6__compliance_gst_tables.sql`.
- Because `V6` already exists, use `V7+` for new migrations unless all target environments are confirmed to have not run Flyway yet and lower-number drafts can still be inserted before first migrate.
- Legacy sidecar schema files for Tracker, Payroll, and Compliance GST are reference-only. They should not become Java runtime schema owners.

## Go 7 Output

Go 7 documented the Payroll data cleanup gate in `dump/docs/02-flyway-database-history/payroll-data-cleanup-before-constraints.md`. The actual database cleanup still requires business confirmation for remap/delete decisions, but API contract/readiness guard work can continue in Go 8 while hard Payroll foreign keys remain blocked.

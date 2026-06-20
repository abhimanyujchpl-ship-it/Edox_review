# Go 27 - Runtime DDL And Schema Ownership Cleanup

Date: 2026-06-20

Status: `Completed - Java runtime DDL guard added`

## Scope

Go27 checks whether the Java production backend still creates or alters database schema from application code. The production rule is:

- Java-owned schema changes must be Flyway migrations.
- Java application routes must not create tables, alter tables, create indexes, or run SQLAlchemy-style metadata bootstrap at runtime.
- Python rollback can keep its current runtime DDL only while it remains rollback/reference, and those sources must stay documented until retired or migrated.

## Java Result

Runtime DDL scan over `platform/java-backend/src/main/java` found no production Java source matches for:

- `CREATE TABLE`
- `ALTER TABLE`
- `CREATE INDEX`
- `CREATE UNIQUE INDEX`
- `CREATE EXTENSION`
- `metadata.create_all`
- `create_all(`

No new Flyway migration was required in this go because Java production source did not contain runtime DDL that had to be moved.

## Guard Added

Added a regression test in:

- `platform/java-backend/src/test/java/com/jnb/edox/JavaFrontendParityReadinessTest.java`

The new test scans `src/main/java` and fails if Java production source reintroduces schema-changing runtime DDL.

Allowed schema locations remain:

- `platform/java-backend/src/main/resources/db/migration/*.sql`
- Java test fixtures under `src/test/java`
- Python rollback/reference code until each source is retired or migrated

## Flyway Ownership State

Current Java Flyway path:

- `V2__tracker_tables.sql`
- `V3__payroll_tables.sql`
- `V6__compliance_gst_tables.sql`
- `V7__compliance_26as_state.sql`
- `V8__gst_portal_state.sql`
- `V9__external_connectors_and_tds_state.sql`
- `V10__workstation_agent_state.sql`

Existing pre-Java shared schema remains covered by the accepted baseline decision:

- existing database baseline version `1`
- `baselineOnMigrate=true`
- Flyway remains disabled by default against the shared/current database
- Flyway is enabled only through approved clone rehearsal or approved cutover

## Python Rollback Runtime DDL Inventory

These sources still create or alter schema from Python rollback/reference paths:

| Source | Runtime DDL role | Go27 classification |
| --- | --- | --- |
| `platform/backend/app/main.py` | `Base.metadata.create_all` plus Team/core/tenant/TDS/KYC/sync/automation compatibility table/index repair | Python rollback/startup compatibility; do not treat as Java production schema owner. |
| `platform/backend/app/modules/compliance/services/form26as_state.py` | 26AS JSONB state table creation | Java owns current state table through `V7`; Python path remains rollback/reference. |
| `platform/backend/app/modules/external-connectors/services/traces_service.py` | TRACES persistence/cache/history/download/session tables and indexes | Remaining External Connectors/TDS automation persistence to migrate in a later domain slice. |
| `platform/backend/app/modules/external-connectors/services/income_tax_service.py` | Income Tax saved-file and e-pay table/index creation | Remaining External Connectors automation persistence to migrate in a later domain slice. |
| `platform/backend/app/modules/finance_reporting/api/retail_mis.py` | Retail MIS display-order/audit table/index changes | Remaining Finance Reporting schema work before Java owns full file/report workflows. |

This is consistent with:

- `dump/docs/02-flyway-database-history/flyway-schema-ownership-inventory.md`
- `dump/docs/02-flyway-database-history/runtime-ddl-cleanup-plan.md`

## Acceptance

- Java production source does not depend on runtime schema creation.
- Java migration folder remains the only Java production schema-change location.
- Python rollback runtime DDL is documented and explicitly not treated as Java production ownership.
- Regression guard prevents accidental Java runtime DDL from being added later.

## Verification

Commands:

```powershell
rg -n "CREATE\s+(TABLE|INDEX|UNIQUE INDEX|EXTENSION)|ALTER\s+TABLE|metadata\.create_all|create_all\(" platform/java-backend/src/main/java -g "*.java"

..\..\.tmp\apache-maven-3.9.9\bin\mvn.cmd test
```

Expected:

- Runtime DDL scan over Java main source returns no matches.
- Java Maven tests pass.

Observed local result:

- Runtime DDL scan: `no-runtime-ddl-matches`
- Maven: `77` tests, `0` failures, `0` errors

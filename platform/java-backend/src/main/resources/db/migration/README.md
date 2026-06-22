# Java Flyway Migration Folder

Java owns Flyway execution from the Spring Boot migration path.

Current baseline decision:

- Existing Edox databases use `baselineOnMigrate=true`.
- Baseline version is `1`.
- `V1__core_platform_schema.sql` is the Java/Flyway-owned baseline generated from the currently working Edox schema. It is schema-only: no live business data, user passwords, or Flyway history rows are included.
- The starter repository `V1__init_schema.sql` is not copied because it creates a conflicting starter schema.
- Validated Python-side drafts were archived with the retired Python backend under `dump/python-backend-reference/platform-backend/db/migration`; Java-owned migrations live in this directory.
- Tracker moved in Go 9, so the validated `V2__tracker_tables.sql` draft is now copied into this Java migration folder.
- Payroll foundation moved in Go 11, so the validated `V3__payroll_tables.sql` draft is now copied into this Java migration folder.
- `V3__payroll_tables.sql` intentionally avoids hard Payroll `entity_id -> companies(id)` foreign keys until the documented orphan `payroll_master_records` cleanup is complete.
- Compliance GST foundation moved in Go 17, so the validated `V6__compliance_gst_tables.sql` draft is now copied into this Java migration folder. It has not been applied to the shared database without explicit approval.
- 26AS foundation moved in Go 13 as `V7__compliance_26as_state.sql`. This intentionally keeps the current JSONB state table shape. It uses `V7` instead of the earlier conceptual `V4` slot because a Compliance GST `V6` draft already exists in the Python-side migration inventory.
- GST Portal moved as `V8__gst_portal_state.sql`.
- External Connectors and Compliance TDS state moved as `V9__external_connectors_and_tds_state.sql`.
- Workstation agent, sync, and collector state moved as `V10__workstation_agent_state.sql`.
- Local fresh DB verification on `2026-06-22` built a new `edox_jw_java_flyway` database from `V1` through `V10`; `/api/java-backend/db-readiness` reported Flyway `enabled=true`, version `10`, state `SUCCESS`.

Expected later Java migrations:

- Domain-specific additive migrations after `V10` should use the next free Flyway version and avoid renumbering existing Java migrations.

Runtime DDL policy:

- Java production source under `src/main/java` must not create or alter schema at runtime.
- Java-owned schema changes belong in this Flyway folder.
- `JavaFrontendParityReadinessTest.java` includes a source guard that fails if production Java source reintroduces `CREATE TABLE`, `ALTER TABLE`, `CREATE INDEX`, or similar runtime DDL.

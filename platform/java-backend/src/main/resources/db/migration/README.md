# Java Flyway Migration Folder

Java owns Flyway execution from the Spring Boot migration path.

Current baseline decision:

- Existing Edox databases use `baselineOnMigrate=true`.
- Baseline version is `1`.
- The starter repository `V1__init_schema.sql` is not copied because it creates a conflicting starter schema.
- Validated Python-side drafts remain in `platform/backend/db/migration` until a domain move decides the exact Java migration layout.
- Tracker moved in Go 9, so the validated `V2__tracker_tables.sql` draft is now copied into this Java migration folder.

Expected later Java migrations:

- `V3__payroll_tables.sql`
- `V4__compliance_26as_tables.sql`
- `V5__gst_portal_tables.sql`
- `V6__compliance_gst_tables.sql`

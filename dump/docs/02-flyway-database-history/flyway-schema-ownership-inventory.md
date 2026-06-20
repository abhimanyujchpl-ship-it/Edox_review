# Flyway Schema Ownership Inventory

Inventory date: 2026-06-19

This inventory is Go 5 of the Java Spring Boot readiness cleanup. It maps the current database schema owners before Java/Flyway takes production ownership.

## Baseline Rule

Use the existing `dump/docs/02-flyway-database-history/flyway-baseline-decision.md` decision:

- Existing shared databases should start Java Flyway with `baselineOnMigrate=true` and baseline version `1`.
- Current draft migrations are post-baseline alignment migrations, not the historical source of every existing table.
- New schema changes after Java starts must be normal Flyway migrations, not FastAPI startup DDL, sidecar boot scripts, or SQLAlchemy `create_all`.

## Current Flyway Drafts

| Version | File | Domain owner | Current status |
| --- | --- | --- | --- |
| `1` | No file; Flyway baseline version | Existing database before Java | Decision recorded. Do not create a large `V1__baseline_existing_schema.sql` snapshot right now. |
| `2` | `platform/backend/db/migration/V2__tracker_tables.sql` | Tracker | Validated against scratch PostgreSQL and current DB shape. |
| `3` | `platform/backend/db/migration/V3__payroll_tables.sql` | Payroll | Validated against scratch PostgreSQL and current DB shape. Do not enforce hard Payroll `entity_id` FKs until orphan rows are cleaned. |
| `6` | `platform/backend/db/migration/V6__compliance_gst_tables.sql` | Compliance GST | Validated against scratch PostgreSQL and current DB shape after final Compliance GST consolidation. |
| `7` | `platform/java-backend/src/main/resources/db/migration/V7__compliance_26as_state.sql` | 26AS | Java-owned minimal JSONB state table migration added in Go 13. Uses `V7` to avoid inserting a lower-number migration after the conceptual Compliance GST `V6` slot. |

Migration numbering caution: `V4` and `V5` were previously used as conceptual slots for 26AS and GST Portal. Because `V6` now exists, add lower-number migrations only before the first Java Flyway run in every environment. If any environment has already applied `V6`, use `V7+` for new domains unless out-of-order migration is intentionally enabled.

## Domain Ownership

| Domain | Current schema source | Tables / state owned | Java/Flyway target |
| --- | --- | --- | --- |
| Core/Auth/Tenancy/Master Admin | SQLAlchemy models in `platform/backend/app/models/*` plus startup DDL in `platform/backend/app/main.py` | `global_users`, `user_sessions`, permissions/roles tables, `companies`, `workspace_licenses`, `tenant_groups`, `entity_branches`, `entity_gstins`, `entity_books`, branch mapping tables, workspace/user access tables, `admin_financial_years`, `licenses`, `license_allowed_access`, `user_allowed_features`, `user_allowed_access`, `license_activity_logs`, `workspace_user_links`, `audit_log`, `system_settings`, `documents` | First core platform Flyway migration after baseline. Java should preserve the platform Master Admin contract, not the standalone `master_admin/backend`. |
| Accounting/Books/Finance Reporting | SQLAlchemy models and limited startup DDL in `platform/backend/app/main.py`; additional retail MIS DDL in `platform/backend/app/modules/finance_reporting/api/retail_mis.py` | Voucher tables, master tables, raw XML store, mapping tables, trial balance tables, adjustment tables, Books tables, financial statement tables, disclosure tables, stock cache/adjustment tables, books closure tables, retail MIS tables, Metalco MIS tables | Split into reviewed migrations by bounded feature area before Java changes table shape. |
| TEAM | `platform/backend/app/main.py` `_team_schema_migrations()` plus `platform/backend/app/models/team.py` | `team_clients`, `team_projects`, project/client/member link tables, `team_tasks`, task link/collaborator tables, approvals/audit/activity/notification tables, recurring/checklist/chat/attachment/share/saved-view/settings tables and indexes | Dedicated TEAM migration. Remove startup DDL only after Flyway owns these tables. |
| Tracker | `platform/backend/db/migration/V2__tracker_tables.sql`; legacy source SQL under `modules/tracker/sql` is parity-only | `tracker_entities`, `tracker_rents`, legacy tracker LIKE tables, `tracker_module_records`, `tracker_upload_batches`, fixed-asset tables and indexes | Already drafted and validated. Keep future Tracker changes in Flyway. |
| Payroll | `platform/backend/db/migration/V3__payroll_tables.sql`; legacy `modules/PayRoll/backend/src/config/schema.js` is parity-only | `payroll_*` company, settings, salary, master, attendance, leave, approval, payout, report, notification, ticket, and monthly processing tables | Already drafted and validated. Go 7 cleanup gate is documented in `dump/docs/02-flyway-database-history/payroll-data-cleanup-before-constraints.md`; hard FKs to `companies(id)` remain blocked until the audit exits cleanly. |
| 26AS | Runtime JSONB state table in `platform/backend/app/modules/compliance/services/form26as_state.py`; Java migration `V7__compliance_26as_state.sql` now owns the table shape for Java | `compliance_26as_state` by default, with JSON arrays for clients, profile upload config, books/26AS records, recon, TDS receivables, portal sync, and report artifacts | Keep as JSONB state for the Java migration milestone. Design relational Flyway tables later only after the 26AS data model is reviewed. |
| GST Portal | Platform source `platform/backend/app/modules/external_portals/gst_portal.py`; local file stores under `GSTDownloads`; shared platform tables queried through SQLAlchemy | Shared `companies`, `entity_gstins`, `admin_financial_years`, `system_settings`; file-backed automation runs, portal credentials, notices/orders, challan history, ledger parses, payment module store, and generated GSTR-1 files | No dedicated relational migration yet. Review file-backed stores before creating a GST Portal Flyway draft. Keep distinct from Compliance GST. |
| Compliance GST | `platform/backend/db/migration/V6__compliance_gst_tables.sql`; legacy Node schema utilities are reference-only | Sidecar-era GST workspace/client/year/GSTIN tables, uploads, GSTR/e-invoice/books tables, reconciliation/tagging tables, filing/report/settings tables, `gst_portal_download_files`, books-import tables, IMS tables, ledger/month-close tables | Already drafted and validated. Later tighten nullable drift columns only after data backfill decisions. |
| Compliance TDS | SQLAlchemy models under `modules/Compliance_TDS/backend`, platform startup DDL in `platform/backend/app/main.py`, and source SQL `modules/Compliance_TDS/backend/sql/lower_no_deduction_migration.sql` | `compliance_tds_*`, `tds_filing_*`, `lower_no_deduction`, and related indexes | Needs a TDS Flyway draft before Java owns TDS. Include both bridge models and `lower_no_deduction`. |
| External Connectors | SQLAlchemy models plus runtime DDL in `platform/backend/app/main.py`, `traces_service.py`, and `income_tax_service.py` | `external_connectors`, `client_connector_credentials`, `external_connector_client_access`, `connector_fetch_logs`, `traces_fetched_data`, TRACES cache/history/download/session tables, `income_tax_saved_files`, `income_tax_epay_tax_rows` | Needs an External Connectors migration. Keep live browser automation as workstation/adapter behavior; migrate only server-owned persistence. |
| Automation Agent | SQLAlchemy model `platform/backend/app/models/automation_agent.py` and startup alters in `platform/backend/app/main.py` | `browser_automation_agents`, `browser_automation_agent_pairings`, `browser_automation_jobs`, `browser_automation_job_events` | Needs a platform automation-agent migration. Runtime agent process remains external by design. |
| Sync/Collector | SQLAlchemy models `platform/backend/app/models/sync.py`, `raw_xml.py`, voucher/master models, plus startup alters in `platform/backend/app/main.py` | `sync_runs`, `sync_offline_sources`, `sync_agent_jobs`, `sync_collector_pairings`, `sync_agent_registrations`, `raw_xml_store`, voucher and master import tables | Needs a sync/collector migration. Collector executables stay external because they talk to local Tally. |
| Other platform modules | SQLAlchemy models under `platform/backend/app/models` | KYC, debtors follow-up, books closure, disclosure, finance reporting, stock valuation, mapping, document, and system settings tables | Own with smaller domain migrations after the core baseline, not through broad ad hoc startup DDL. |

## Runtime DDL Still Present

These are not fixed in Go 5. Go 6 turned this inventory into the source-by-source cleanup plan in `dump/docs/02-flyway-database-history/runtime-ddl-cleanup-plan.md`.

| Source file | Current DDL behavior | Owner bucket |
| --- | --- | --- |
| `platform/backend/app/main.py` | `Base.metadata.create_all`, TEAM table/index creation, core/auth/tenancy/Master Admin compatibility tables, sync/automation alters, TDS lower/no deduction, KYC, external connector tables | Core/Auth/Tenancy, TEAM, Sync/Collector, Automation Agent, TDS, KYC, External Connectors |
| `platform/backend/scripts/init_db_schema.py` | Manual SQLAlchemy `Base.metadata.create_all` bootstrap script | Existing Python bootstrap only |
| `platform/backend/app/modules/external-connectors/services/traces_service.py` | TRACES table/index/alter creation when TRACES persistence is used | External Connectors |
| `platform/backend/app/modules/external-connectors/services/income_tax_service.py` | Income Tax saved-file and e-pay rows table/index creation | External Connectors |
| `platform/backend/app/modules/compliance/services/form26as_state.py` | Creates the configured 26AS JSONB state table on first use | 26AS |
| `platform/backend/app/modules/finance_reporting/api/retail_mis.py` | Retail MIS ordering audit table/index and display-order alter | Accounting/Books/Finance Reporting |
| Legacy sidecar schema files | Tracker, Payroll, and Compliance GST sidecar schema code remains as parity/reference source | Do not run as production schema owner after Java/Flyway starts |

## Go 6 Output

Go 6 classified each runtime DDL source as one of:

- Keep temporarily until its Flyway draft exists.
- Move into an existing validated Flyway draft before Java starts.
- Convert into a new Java-owned Flyway migration.
- Delete or mark reference-only because the legacy sidecar is retired.

No Java Spring Boot table should be created through application startup code once its domain is under Flyway ownership.

import logging

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from sqlalchemy import func, text
from slowapi import _rate_limit_exceeded_handler
from slowapi.errors import RateLimitExceeded

from app.api import admin, auth, companies, reports, sync_api
from app.core.auth_utils import hash_password
from app.core.config import get_settings
from app.core.database import Base, SessionLocal, engine
from app.core.limiter import limiter
from app.models import (  # noqa: F401
    adjustment,
    admin as admin_models,
    audit,
    company,
    disclosure,
    document,
    financial,
    mapping,
    masters,
    metalco_mis,
    raw_xml,
    retail_mis,
    stock_cache,
    stock_value_adjustment,
    sync,
    system_setting,
    tenancy,
    trial_balance,
    user,
    voucher,
)
from app.models.user import GlobalUser
from app.modules.finance_reporting.api import (
    adjustments,
    analytics_api,
    books_review,
    cost_centres,
    disclosures,
    documents,
    export_api,
    financials,
    mapping_api,
    metalco_mis,
    retail_mis,
    schedules,
    search_api,
    trial_balance as trial_balance_api,
    validation_api,
)
from app.modules.compliance.api import gst_proxy
from app.modules.compliance.api import tds_bridge

settings = get_settings()

logging.basicConfig(
    level=getattr(logging, settings.LOG_LEVEL.upper(), logging.INFO),
    format="%(asctime)s %(levelname)s %(name)s: %(message)s",
)

# Create tables for extraction + extracted data.
Base.metadata.create_all(bind=engine)

app = FastAPI(
    title="Tally Data Extractor",
    version="1.0.0",
    description="Tally extraction and extracted data APIs",
)

app.state.limiter = limiter
app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.allowed_origins_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.add_middleware(GZipMiddleware, minimum_size=1000)

app.include_router(companies.router)
app.include_router(admin.router)
app.include_router(auth.router)
app.include_router(sync_api.router)
app.include_router(reports.router)
app.include_router(financials.router)
app.include_router(books_review.router)
app.include_router(trial_balance_api.router)
app.include_router(adjustments.router)
app.include_router(mapping_api.router)
app.include_router(disclosures.router)
app.include_router(documents.router)
app.include_router(validation_api.router)
app.include_router(schedules.router)
app.include_router(analytics_api.router)
app.include_router(search_api.router)
app.include_router(export_api.router)
app.include_router(cost_centres.router)
app.include_router(retail_mis.router)
app.include_router(metalco_mis.router)
app.include_router(gst_proxy.router)
app.include_router(tds_bridge.router)


@app.on_event("startup")
def apply_schema_migrations() -> None:
    """Add new columns to existing tables without breaking running instances."""
    logger = logging.getLogger(__name__)
    migrations = [
        """
        CREATE TABLE IF NOT EXISTS global_users (
            id SERIAL PRIMARY KEY,
            username VARCHAR(120) NOT NULL UNIQUE,
            email VARCHAR(255) NOT NULL UNIQUE,
            phone VARCHAR(40),
            full_name VARCHAR(255) NOT NULL,
            role VARCHAR(50) NOT NULL DEFAULT 'admin',
            is_active BOOLEAN NOT NULL DEFAULT TRUE,
            password_hash VARCHAR(255) NOT NULL,
            last_login_at TIMESTAMPTZ,
            created_at TIMESTAMPTZ DEFAULT NOW(),
            updated_at TIMESTAMPTZ DEFAULT NOW()
        )
        """,
        "CREATE UNIQUE INDEX IF NOT EXISTS ux_global_users_username_ci ON global_users (lower(username))",
        "CREATE UNIQUE INDEX IF NOT EXISTS ux_global_users_email_ci ON global_users (lower(email))",
        """
        CREATE TABLE IF NOT EXISTS user_sessions (
            id SERIAL PRIMARY KEY,
            user_id INTEGER NOT NULL REFERENCES global_users(id) ON DELETE CASCADE,
            token_hash VARCHAR(128) NOT NULL UNIQUE,
            expires_at TIMESTAMPTZ NOT NULL,
            revoked_at TIMESTAMPTZ,
            created_at TIMESTAMPTZ DEFAULT NOW(),
            updated_at TIMESTAMPTZ DEFAULT NOW()
        )
        """,
        "CREATE INDEX IF NOT EXISTS ix_user_sessions_user_id ON user_sessions (user_id)",
        "CREATE INDEX IF NOT EXISTS ix_user_sessions_expires_at ON user_sessions (expires_at)",
        """
        CREATE TABLE IF NOT EXISTS sync_offline_sources (
            id SERIAL PRIMARY KEY,
            company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
            filename VARCHAR(255) NOT NULL,
            file_size INTEGER NOT NULL DEFAULT 0,
            uploaded_by VARCHAR(100),
            xml_content TEXT NOT NULL,
            created_at TIMESTAMPTZ DEFAULT NOW()
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS sync_agent_jobs (
            id SERIAL PRIMARY KEY,
            sync_run_id INTEGER NOT NULL REFERENCES sync_runs(id) ON DELETE CASCADE,
            company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
            entity_book_id INTEGER,
            status VARCHAR(30) NOT NULL DEFAULT 'queued',
            agent_id VARCHAR(120),
            date_from VARCHAR(10),
            date_to VARCHAR(10),
            payload TEXT,
            error_summary TEXT,
            assigned_at TIMESTAMPTZ,
            heartbeat_at TIMESTAMPTZ,
            completed_at TIMESTAMPTZ,
            created_at TIMESTAMPTZ DEFAULT NOW()
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS sync_collector_pairings (
            id SERIAL PRIMARY KEY,
            pair_code VARCHAR(16) NOT NULL UNIQUE,
            agent_id VARCHAR(120) NOT NULL,
            collector_version VARCHAR(40),
            machine_name VARCHAR(255),
            requested_api_base_url VARCHAR(500),
            status VARCHAR(30) NOT NULL DEFAULT 'pending',
            issued_agent_token VARCHAR(255),
            company_id INTEGER REFERENCES companies(id) ON DELETE SET NULL,
            completed_by_user_id INTEGER REFERENCES global_users(id) ON DELETE SET NULL,
            issued_at TIMESTAMPTZ DEFAULT NOW(),
            expires_at TIMESTAMPTZ NOT NULL,
            completed_at TIMESTAMPTZ,
            claimed_at TIMESTAMPTZ
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS sync_agent_registrations (
            id SERIAL PRIMARY KEY,
            agent_id VARCHAR(120) NOT NULL UNIQUE,
            token_hash VARCHAR(128) NOT NULL UNIQUE,
            status VARCHAR(30) NOT NULL DEFAULT 'active',
            collector_version VARCHAR(40),
            machine_name VARCHAR(255),
            company_id INTEGER REFERENCES companies(id) ON DELETE SET NULL,
            paired_by_user_id INTEGER REFERENCES global_users(id) ON DELETE SET NULL,
            paired_at TIMESTAMPTZ,
            last_seen_at TIMESTAMPTZ,
            created_at TIMESTAMPTZ DEFAULT NOW(),
            updated_at TIMESTAMPTZ DEFAULT NOW()
        )
        """,
        "CREATE INDEX IF NOT EXISTS ix_sync_collector_pairings_agent_id ON sync_collector_pairings (agent_id)",
        "CREATE INDEX IF NOT EXISTS ix_sync_collector_pairings_status ON sync_collector_pairings (status)",
        "CREATE INDEX IF NOT EXISTS ix_sync_collector_pairings_expires_at ON sync_collector_pairings (expires_at)",
        "CREATE INDEX IF NOT EXISTS ix_sync_agent_registrations_status ON sync_agent_registrations (status)",
        "CREATE INDEX IF NOT EXISTS ix_sync_agent_registrations_company_id ON sync_agent_registrations (company_id)",
        """
        CREATE TABLE IF NOT EXISTS workspace_licenses (
            id SERIAL PRIMARY KEY,
            license_name VARCHAR(255) NOT NULL,
            owner_username VARCHAR(120),
            is_active BOOLEAN DEFAULT TRUE,
            created_at TIMESTAMPTZ DEFAULT NOW(),
            updated_at TIMESTAMPTZ DEFAULT NOW()
        )
        """,
        "CREATE UNIQUE INDEX IF NOT EXISTS ux_workspace_licenses_name_ci ON workspace_licenses (lower(license_name))",
        """
        CREATE TABLE IF NOT EXISTS workspace_user_access (
            id SERIAL PRIMARY KEY,
            user_id INTEGER NOT NULL REFERENCES global_users(id) ON DELETE CASCADE,
            workspace_id INTEGER NOT NULL REFERENCES workspace_licenses(id) ON DELETE CASCADE,
            is_active BOOLEAN NOT NULL DEFAULT TRUE,
            created_at TIMESTAMPTZ DEFAULT NOW(),
            updated_at TIMESTAMPTZ DEFAULT NOW()
        )
        """,
        "CREATE UNIQUE INDEX IF NOT EXISTS ux_workspace_user_access_user_workspace ON workspace_user_access (user_id, workspace_id)",
        "CREATE INDEX IF NOT EXISTS ix_workspace_user_access_workspace_id ON workspace_user_access (workspace_id)",
        """
        CREATE TABLE IF NOT EXISTS admin_financial_years (
            id SERIAL PRIMARY KEY,
            workspace_id INTEGER NOT NULL REFERENCES workspace_licenses(id) ON DELETE CASCADE,
            name VARCHAR(255) NOT NULL,
            fy_year VARCHAR(20) NOT NULL,
            start_date DATE NOT NULL,
            end_date DATE NOT NULL,
            is_active BOOLEAN NOT NULL DEFAULT TRUE,
            created_at TIMESTAMPTZ DEFAULT NOW(),
            updated_at TIMESTAMPTZ DEFAULT NOW()
        )
        """,
        "ALTER TABLE admin_financial_years ADD COLUMN IF NOT EXISTS workspace_id INTEGER REFERENCES workspace_licenses(id) ON DELETE CASCADE",
        "UPDATE admin_financial_years SET workspace_id = (SELECT id FROM workspace_licenses ORDER BY id LIMIT 1) WHERE workspace_id IS NULL",
        "CREATE INDEX IF NOT EXISTS ix_admin_financial_years_workspace_id ON admin_financial_years (workspace_id)",
        "CREATE UNIQUE INDEX IF NOT EXISTS ux_admin_financial_years_workspace_fy_year_ci ON admin_financial_years (workspace_id, lower(fy_year))",
        "DROP INDEX IF EXISTS ux_admin_financial_years_fy_year_ci",
        "ALTER TABLE admin_financial_years DROP CONSTRAINT IF EXISTS admin_financial_years_fy_year_key",
        """
        DO $$
        BEGIN
            IF NOT EXISTS (SELECT 1 FROM admin_financial_years WHERE workspace_id IS NULL) THEN
                ALTER TABLE admin_financial_years ALTER COLUMN workspace_id SET NOT NULL;
            END IF;
        END $$;
        """,
        """
        CREATE TABLE IF NOT EXISTS tenant_groups (
            id SERIAL PRIMARY KEY,
            workspace_id INTEGER NOT NULL REFERENCES workspace_licenses(id) ON DELETE CASCADE,
            name VARCHAR(255) NOT NULL,
            series_code VARCHAR(80) NOT NULL,
            is_active BOOLEAN DEFAULT TRUE,
            created_at TIMESTAMPTZ DEFAULT NOW(),
            updated_at TIMESTAMPTZ DEFAULT NOW()
        )
        """,
        "CREATE UNIQUE INDEX IF NOT EXISTS ux_tenant_groups_workspace_name_ci ON tenant_groups (workspace_id, lower(name))",
        "CREATE UNIQUE INDEX IF NOT EXISTS ux_tenant_groups_workspace_series_ci ON tenant_groups (workspace_id, lower(series_code))",
        "ALTER TABLE companies ADD COLUMN IF NOT EXISTS workspace_id INTEGER REFERENCES workspace_licenses(id) ON DELETE RESTRICT",
        "ALTER TABLE companies ADD COLUMN IF NOT EXISTS group_id INTEGER REFERENCES tenant_groups(id) ON DELETE SET NULL",
        "ALTER TABLE companies ADD COLUMN IF NOT EXISTS entity_code VARCHAR(80)",
        "ALTER TABLE companies ADD COLUMN IF NOT EXISTS has_multiple_branches BOOLEAN DEFAULT FALSE",
        "ALTER TABLE companies ADD COLUMN IF NOT EXISTS pan VARCHAR(15)",
        "ALTER TABLE companies ALTER COLUMN has_multiple_branches SET DEFAULT FALSE",
        "UPDATE companies SET has_multiple_branches = FALSE WHERE has_multiple_branches IS NULL",
        "ALTER TABLE audit_log ADD COLUMN IF NOT EXISTS workspace_id INTEGER REFERENCES workspace_licenses(id) ON DELETE SET NULL",
        "ALTER TABLE audit_log ADD COLUMN IF NOT EXISTS company_id INTEGER REFERENCES companies(id) ON DELETE SET NULL",
        "CREATE INDEX IF NOT EXISTS ix_audit_log_workspace_id ON audit_log (workspace_id)",
        "CREATE INDEX IF NOT EXISTS ix_audit_log_company_id ON audit_log (company_id)",
        """
        CREATE TABLE IF NOT EXISTS entity_branches (
            id SERIAL PRIMARY KEY,
            entity_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
            branch_name VARCHAR(255) NOT NULL,
            branch_code VARCHAR(80),
            is_primary BOOLEAN DEFAULT FALSE,
            is_active BOOLEAN DEFAULT TRUE,
            created_at TIMESTAMPTZ DEFAULT NOW(),
            updated_at TIMESTAMPTZ DEFAULT NOW()
        )
        """,
        "CREATE UNIQUE INDEX IF NOT EXISTS ux_entity_branches_entity_name_ci ON entity_branches (entity_id, lower(branch_name))",
        "CREATE UNIQUE INDEX IF NOT EXISTS ux_entity_branches_entity_code_ci ON entity_branches (entity_id, lower(branch_code)) WHERE branch_code IS NOT NULL",
        """
        CREATE TABLE IF NOT EXISTS entity_gstins (
            id SERIAL PRIMARY KEY,
            entity_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
            gstin VARCHAR(20) NOT NULL,
            pan VARCHAR(15) NOT NULL,
            state_code VARCHAR(2),
            state_name VARCHAR(100),
            registration_type VARCHAR(50),
            gstn_username VARCHAR(150),
            gstn_password_encrypted TEXT,
            is_active BOOLEAN DEFAULT TRUE,
            created_at TIMESTAMPTZ DEFAULT NOW(),
            updated_at TIMESTAMPTZ DEFAULT NOW()
        )
        """,
        "ALTER TABLE entity_gstins ADD COLUMN IF NOT EXISTS gstn_username VARCHAR(150)",
        "ALTER TABLE entity_gstins ADD COLUMN IF NOT EXISTS gstn_password_encrypted TEXT",
        "CREATE UNIQUE INDEX IF NOT EXISTS ux_entity_gstins_gstin_ci ON entity_gstins (lower(gstin))",
        """
        CREATE TABLE IF NOT EXISTS entity_books (
            id SERIAL PRIMARY KEY,
            entity_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
            book_name VARCHAR(255) NOT NULL,
            tally_company_name VARCHAR(255),
            tally_host VARCHAR(255) DEFAULT 'localhost',
            tally_port INTEGER DEFAULT 9000,
            is_primary BOOLEAN DEFAULT FALSE,
            is_active BOOLEAN DEFAULT TRUE,
            notes TEXT,
            created_at TIMESTAMPTZ DEFAULT NOW(),
            updated_at TIMESTAMPTZ DEFAULT NOW()
        )
        """,
        "CREATE UNIQUE INDEX IF NOT EXISTS ux_entity_books_entity_name_ci ON entity_books (entity_id, lower(book_name))",
        """
        CREATE TABLE IF NOT EXISTS branch_gstin_mappings (
            id SERIAL PRIMARY KEY,
            entity_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
            branch_id INTEGER NOT NULL REFERENCES entity_branches(id) ON DELETE CASCADE,
            gstin_id INTEGER NOT NULL REFERENCES entity_gstins(id) ON DELETE CASCADE,
            effective_from DATE NOT NULL DEFAULT CURRENT_DATE,
            effective_to DATE,
            is_active BOOLEAN DEFAULT TRUE,
            notes TEXT,
            created_at TIMESTAMPTZ DEFAULT NOW(),
            updated_at TIMESTAMPTZ DEFAULT NOW()
        )
        """,
        "CREATE INDEX IF NOT EXISTS ix_branch_gstin_mappings_entity_id ON branch_gstin_mappings (entity_id)",
        "CREATE UNIQUE INDEX IF NOT EXISTS ux_branch_gstin_mappings_branch_active ON branch_gstin_mappings (branch_id) WHERE is_active = TRUE AND effective_to IS NULL",
        """
        CREATE TABLE IF NOT EXISTS branch_book_mappings (
            id SERIAL PRIMARY KEY,
            entity_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
            branch_id INTEGER NOT NULL REFERENCES entity_branches(id) ON DELETE CASCADE,
            book_id INTEGER NOT NULL REFERENCES entity_books(id) ON DELETE CASCADE,
            effective_from DATE NOT NULL DEFAULT CURRENT_DATE,
            effective_to DATE,
            is_active BOOLEAN DEFAULT TRUE,
            notes TEXT,
            created_at TIMESTAMPTZ DEFAULT NOW(),
            updated_at TIMESTAMPTZ DEFAULT NOW()
        )
        """,
        "CREATE INDEX IF NOT EXISTS ix_branch_book_mappings_entity_id ON branch_book_mappings (entity_id)",
        "CREATE UNIQUE INDEX IF NOT EXISTS ux_branch_book_mappings_branch_active ON branch_book_mappings (branch_id) WHERE is_active = TRUE AND effective_to IS NULL",
        "ALTER TABLE audit_log ADD COLUMN IF NOT EXISTS branch_id INTEGER REFERENCES entity_branches(id) ON DELETE SET NULL",
        "CREATE INDEX IF NOT EXISTS ix_audit_log_branch_id ON audit_log (branch_id)",
        """
        INSERT INTO workspace_licenses (license_name, owner_username, is_active)
        SELECT 'Default License', 'sai', TRUE
        WHERE NOT EXISTS (
            SELECT 1 FROM workspace_licenses WHERE lower(license_name) = lower('Default License')
        )
        """,
        """
        INSERT INTO workspace_user_access (workspace_id, user_id, is_active)
        SELECT wl.id, gu.id, TRUE
        FROM workspace_licenses wl
        JOIN global_users gu ON lower(gu.username) = lower(wl.owner_username)
        WHERE COALESCE(wl.owner_username, '') <> ''
          AND NOT EXISTS (
              SELECT 1
              FROM workspace_user_access wua
              WHERE wua.workspace_id = wl.id
                AND wua.user_id = gu.id
          )
        """,
        """
        INSERT INTO tenant_groups (workspace_id, name, series_code, is_active)
        SELECT wl.id, 'Default Group', 'DEF', TRUE
        FROM workspace_licenses wl
        WHERE wl.id = (SELECT id FROM workspace_licenses ORDER BY id LIMIT 1)
          AND NOT EXISTS (
            SELECT 1 FROM tenant_groups tg
            WHERE tg.workspace_id = wl.id
              AND lower(tg.name) = lower('Default Group')
          )
        """,
        "UPDATE companies SET workspace_id = (SELECT id FROM workspace_licenses ORDER BY id LIMIT 1) WHERE workspace_id IS NULL",
        """
        UPDATE companies
        SET group_id = (
            SELECT tg.id
            FROM tenant_groups tg
            WHERE tg.workspace_id = companies.workspace_id
            ORDER BY tg.id
            LIMIT 1
        )
        WHERE group_id IS NULL AND workspace_id IS NOT NULL
        """,
        "UPDATE companies SET branch_name = display_name WHERE (branch_name IS NULL OR btrim(branch_name) = '')",
        """
        INSERT INTO entity_branches (entity_id, branch_name, is_primary, is_active)
        SELECT
            c.id,
            COALESCE(NULLIF(BTRIM(c.branch_name), ''), c.display_name),
            TRUE,
            TRUE
        FROM companies c
        WHERE NOT EXISTS (SELECT 1 FROM entity_branches b WHERE b.entity_id = c.id)
        """,
        """
        WITH first_branch AS (
            SELECT DISTINCT ON (entity_id) id, entity_id
            FROM entity_branches
            ORDER BY entity_id, is_primary DESC, id
        )
        UPDATE entity_branches b
        SET is_primary = CASE WHEN b.id = fb.id THEN TRUE ELSE FALSE END
        FROM first_branch fb
        WHERE b.entity_id = fb.entity_id
        """,
        """
        UPDATE companies c
        SET branch_name = b.branch_name
        FROM entity_branches b
        WHERE b.entity_id = c.id
          AND b.is_primary = TRUE
        """,
        """
        UPDATE companies c
        SET has_multiple_branches = (
            SELECT COUNT(*) > 1
            FROM entity_branches b
            WHERE b.entity_id = c.id
        )
        """,
        """
        INSERT INTO entity_books (entity_id, book_name, tally_company_name, tally_host, tally_port, is_primary, is_active)
        SELECT
            c.id,
            COALESCE(NULLIF(BTRIM(c.tally_company_name), ''), NULLIF(BTRIM(c.display_name), ''), 'Main Books'),
            COALESCE(NULLIF(BTRIM(c.tally_company_name), ''), NULLIF(BTRIM(c.display_name), ''), 'Main Books'),
            COALESCE(NULLIF(BTRIM(c.tally_host), ''), 'localhost'),
            COALESCE(c.tally_port, 9000),
            TRUE,
            TRUE
        FROM companies c
        WHERE NOT EXISTS (SELECT 1 FROM entity_books eb WHERE eb.entity_id = c.id)
        """,
        """
        WITH first_book AS (
            SELECT DISTINCT ON (entity_id) id, entity_id
            FROM entity_books
            ORDER BY entity_id, is_primary DESC, id
        )
        UPDATE entity_books eb
        SET is_primary = CASE WHEN eb.id = fb.id THEN TRUE ELSE FALSE END
        FROM first_book fb
        WHERE eb.entity_id = fb.entity_id
        """,
        """
        INSERT INTO entity_gstins (entity_id, gstin, pan, state_code, is_active)
        SELECT
            c.id,
            UPPER(BTRIM(c.gstin)),
            UPPER(SUBSTRING(BTRIM(c.gstin) FROM 3 FOR 10)),
            SUBSTRING(BTRIM(c.gstin) FROM 1 FOR 2),
            TRUE
        FROM companies c
        WHERE c.gstin IS NOT NULL
          AND BTRIM(c.gstin) <> ''
          AND LENGTH(BTRIM(c.gstin)) = 15
          AND NOT EXISTS (
              SELECT 1 FROM entity_gstins eg
              WHERE lower(eg.gstin) = lower(c.gstin)
          )
        """,
        """
        INSERT INTO branch_book_mappings (entity_id, branch_id, book_id, effective_from, is_active, notes)
        SELECT
            b.entity_id,
            b.id,
            eb.id,
            CURRENT_DATE,
            TRUE,
            'Backfilled default mapping'
        FROM entity_branches b
        JOIN LATERAL (
            SELECT id
            FROM entity_books
            WHERE entity_id = b.entity_id
            ORDER BY is_primary DESC, id
            LIMIT 1
        ) eb ON TRUE
        WHERE NOT EXISTS (
            SELECT 1
            FROM branch_book_mappings bbm
            WHERE bbm.branch_id = b.id
              AND bbm.is_active = TRUE
              AND bbm.effective_to IS NULL
        )
        """,
        """
        INSERT INTO branch_gstin_mappings (entity_id, branch_id, gstin_id, effective_from, is_active, notes)
        SELECT
            b.entity_id,
            b.id,
            eg.id,
            CURRENT_DATE,
            TRUE,
            'Backfilled default mapping'
        FROM entity_branches b
        JOIN LATERAL (
            SELECT id
            FROM entity_gstins
            WHERE entity_id = b.entity_id
              AND is_active = TRUE
            ORDER BY id
            LIMIT 1
        ) eg ON TRUE
        WHERE NOT EXISTS (
            SELECT 1
            FROM branch_gstin_mappings bgm
            WHERE bgm.branch_id = b.id
              AND bgm.is_active = TRUE
              AND bgm.effective_to IS NULL
        )
        """,
        "ALTER TABLE sync_runs ADD COLUMN IF NOT EXISTS progress_note TEXT",
        "ALTER TABLE sync_runs ADD COLUMN IF NOT EXISTS entity_book_id INTEGER REFERENCES entity_books(id) ON DELETE SET NULL",
        "ALTER TABLE sync_agent_jobs ADD COLUMN IF NOT EXISTS entity_book_id INTEGER REFERENCES entity_books(id) ON DELETE SET NULL",
        "ALTER TABLE sync_runs ADD COLUMN IF NOT EXISTS windows_done INTEGER DEFAULT 0",
        "ALTER TABLE sync_runs ADD COLUMN IF NOT EXISTS strategy VARCHAR(30) DEFAULT 'hybrid'",
        "ALTER TABLE sync_runs ADD COLUMN IF NOT EXISTS load_mode VARCHAR(30) DEFAULT 'full'",
        "ALTER TABLE sync_runs ALTER COLUMN load_mode SET DEFAULT 'full'",
        "ALTER TABLE sync_runs ADD COLUMN IF NOT EXISTS offline_source_id INTEGER REFERENCES sync_offline_sources(id) ON DELETE SET NULL",
        "ALTER TABLE sync_runs ADD COLUMN IF NOT EXISTS stage VARCHAR(50)",
        "ALTER TABLE sync_runs ADD COLUMN IF NOT EXISTS stage_status VARCHAR(30)",
        "ALTER TABLE sync_runs ADD COLUMN IF NOT EXISTS last_activity_at TIMESTAMPTZ",
        "ALTER TABLE sync_runs ADD COLUMN IF NOT EXISTS fallback_reason TEXT",
        "ALTER TABLE sync_runs ADD COLUMN IF NOT EXISTS checkpoint_token TEXT",
        "CREATE INDEX IF NOT EXISTS ix_sync_runs_entity_book_id ON sync_runs (entity_book_id)",
        "CREATE INDEX IF NOT EXISTS ix_sync_agent_jobs_entity_book_id ON sync_agent_jobs (entity_book_id)",
        "ALTER TABLE companies ADD COLUMN IF NOT EXISTS voucher_type_category_map JSON",
        "ALTER TABLE companies ADD COLUMN IF NOT EXISTS ledger_tax_tag_map JSON",
        "ALTER TABLE voucher_header ADD COLUMN IF NOT EXISTS group_id INTEGER REFERENCES tenant_groups(id) ON DELETE SET NULL",
        "ALTER TABLE voucher_header ADD COLUMN IF NOT EXISTS entity_id INTEGER REFERENCES companies(id) ON DELETE SET NULL",
        "ALTER TABLE voucher_header ADD COLUMN IF NOT EXISTS branch_id INTEGER REFERENCES entity_branches(id) ON DELETE SET NULL",
        "ALTER TABLE voucher_header ADD COLUMN IF NOT EXISTS entity_gstin_id INTEGER REFERENCES entity_gstins(id) ON DELETE SET NULL",
        "ALTER TABLE voucher_header ADD COLUMN IF NOT EXISTS entity_book_id INTEGER REFERENCES entity_books(id) ON DELETE SET NULL",
        "ALTER TABLE voucher_header ADD COLUMN IF NOT EXISTS branch_assignment_method VARCHAR(50)",
        "ALTER TABLE voucher_header ADD COLUMN IF NOT EXISTS branch_assignment_confidence INTEGER",
        "CREATE INDEX IF NOT EXISTS ix_voucher_header_group_id ON voucher_header (group_id)",
        "CREATE INDEX IF NOT EXISTS ix_voucher_header_entity_id ON voucher_header (entity_id)",
        "CREATE INDEX IF NOT EXISTS ix_voucher_header_branch_id ON voucher_header (branch_id)",
        "CREATE INDEX IF NOT EXISTS ix_voucher_header_entity_gstin_id ON voucher_header (entity_gstin_id)",
        "CREATE INDEX IF NOT EXISTS ix_voucher_header_entity_book_id ON voucher_header (entity_book_id)",
        # Performance indexes for stock and reconciliation APIs
        "CREATE INDEX IF NOT EXISTS ix_voucher_company_date_id ON voucher_header (company_id, voucher_date, id)",
        "CREATE INDEX IF NOT EXISTS ix_vinv_voucher_item_godown ON voucher_inventory_lines (voucher_id, item_name, godown)",
        "CREATE INDEX IF NOT EXISTS ix_vinv_item_godown ON voucher_inventory_lines (item_name, godown)",
        "CREATE INDEX IF NOT EXISTS ix_vinv_item_name_lower ON voucher_inventory_lines (lower(item_name))",
        "CREATE INDEX IF NOT EXISTS ix_vinv_godown_lower ON voucher_inventory_lines (lower(godown))",
        """
        CREATE TABLE IF NOT EXISTS daily_stock_movements (
            id SERIAL PRIMARY KEY,
            company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
            movement_date DATE NOT NULL,
            item_name VARCHAR(500) NOT NULL,
            godown VARCHAR(255) NOT NULL,
            inward_qty NUMERIC(18,3) NOT NULL DEFAULT 0,
            inward_value NUMERIC(18,2) NOT NULL DEFAULT 0,
            outward_qty NUMERIC(18,3) NOT NULL DEFAULT 0,
            outward_value NUMERIC(18,2) NOT NULL DEFAULT 0,
            net_qty NUMERIC(18,3) NOT NULL DEFAULT 0,
            net_value NUMERIC(18,2) NOT NULL DEFAULT 0,
            updated_at TIMESTAMPTZ DEFAULT NOW()
        )
        """,
        "CREATE INDEX IF NOT EXISTS ix_dsm_company_date ON daily_stock_movements (company_id, movement_date)",
        "CREATE INDEX IF NOT EXISTS ix_dsm_company_item_godown ON daily_stock_movements (company_id, item_name, godown)",
        "CREATE UNIQUE INDEX IF NOT EXISTS ux_dsm_company_date_item_godown ON daily_stock_movements (company_id, movement_date, item_name, godown)",
        """
        CREATE TABLE IF NOT EXISTS stock_value_adjustment_tags (
            id SERIAL PRIMARY KEY,
            company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
            source_signature_hash VARCHAR(128) NOT NULL,
            source_signature JSON NOT NULL,
            mode VARCHAR(20) NOT NULL DEFAULT 'manual',
            is_active BOOLEAN NOT NULL DEFAULT TRUE,
            notes TEXT,
            created_by VARCHAR(120),
            updated_by VARCHAR(120),
            last_matched_status VARCHAR(30) NOT NULL DEFAULT 'matched',
            last_matched_at TIMESTAMPTZ,
            created_at TIMESTAMPTZ DEFAULT NOW(),
            updated_at TIMESTAMPTZ DEFAULT NOW()
        )
        """,
        "CREATE INDEX IF NOT EXISTS ix_svat_company_id ON stock_value_adjustment_tags (company_id)",
        "CREATE INDEX IF NOT EXISTS ix_svat_source_hash ON stock_value_adjustment_tags (source_signature_hash)",
        "CREATE INDEX IF NOT EXISTS ix_svat_company_active ON stock_value_adjustment_tags (company_id, is_active)",
        "CREATE INDEX IF NOT EXISTS ix_svat_company_source_active ON stock_value_adjustment_tags (company_id, source_signature_hash, is_active)",
        """
        CREATE TABLE IF NOT EXISTS stock_value_adjustment_allocations (
            id SERIAL PRIMARY KEY,
            company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
            source_signature_hash VARCHAR(128) NOT NULL,
            source_signature JSON NOT NULL,
            target_signature_hash VARCHAR(128) NOT NULL,
            target_signature JSON NOT NULL,
            allocation_value NUMERIC(18,2) NOT NULL,
            mode VARCHAR(20) NOT NULL DEFAULT 'manual',
            is_active BOOLEAN NOT NULL DEFAULT TRUE,
            notes TEXT,
            created_by VARCHAR(120),
            updated_by VARCHAR(120),
            created_at TIMESTAMPTZ DEFAULT NOW(),
            updated_at TIMESTAMPTZ DEFAULT NOW()
        )
        """,
        "ALTER TABLE stock_value_adjustment_allocations ADD COLUMN IF NOT EXISTS tag_id INTEGER REFERENCES stock_value_adjustment_tags(id) ON DELETE SET NULL",
        "CREATE INDEX IF NOT EXISTS ix_sva_company_id ON stock_value_adjustment_allocations (company_id)",
        "CREATE INDEX IF NOT EXISTS ix_sva_tag_id ON stock_value_adjustment_allocations (tag_id)",
        "CREATE INDEX IF NOT EXISTS ix_sva_source_hash ON stock_value_adjustment_allocations (source_signature_hash)",
        "CREATE INDEX IF NOT EXISTS ix_sva_target_hash ON stock_value_adjustment_allocations (target_signature_hash)",
        "CREATE INDEX IF NOT EXISTS ix_sva_company_active ON stock_value_adjustment_allocations (company_id, is_active)",
        "CREATE INDEX IF NOT EXISTS ix_sva_company_source_target_active ON stock_value_adjustment_allocations (company_id, source_signature_hash, target_signature_hash, is_active)",
        "ALTER TABLE financial_periods ADD COLUMN IF NOT EXISTS financial_basis VARCHAR(40)",
        "UPDATE financial_periods SET financial_basis = 'general_mis_fin' WHERE COALESCE(financial_basis, '') = ''",
        "ALTER TABLE financial_periods ALTER COLUMN financial_basis SET DEFAULT 'general_mis_fin'",
        "CREATE INDEX IF NOT EXISTS ix_fp_company_basis_dates ON financial_periods (company_id, financial_basis, start_date, end_date)",
        "ALTER TABLE adjustment_entries ADD COLUMN IF NOT EXISTS financial_basis VARCHAR(40)",
        "UPDATE adjustment_entries SET financial_basis = 'general_mis_fin' WHERE COALESCE(financial_basis, '') = ''",
        "ALTER TABLE adjustment_entries ALTER COLUMN financial_basis SET DEFAULT 'general_mis_fin'",
        "CREATE INDEX IF NOT EXISTS ix_adj_company_basis_date ON adjustment_entries (company_id, financial_basis, entry_date)",
        "ALTER TABLE disclosure_checklists ADD COLUMN IF NOT EXISTS financial_basis VARCHAR(40)",
        "UPDATE disclosure_checklists SET financial_basis = 'general_mis_fin' WHERE COALESCE(financial_basis, '') = ''",
        "ALTER TABLE disclosure_checklists ALTER COLUMN financial_basis SET DEFAULT 'general_mis_fin'",
        "CREATE INDEX IF NOT EXISTS ix_disclosure_company_basis ON disclosure_checklists (company_id, financial_basis)",
        "ALTER TABLE trial_balances ADD COLUMN IF NOT EXISTS financial_basis VARCHAR(40)",
        "UPDATE trial_balances SET financial_basis = 'general_mis_fin' WHERE COALESCE(financial_basis, '') = ''",
        "ALTER TABLE trial_balances ALTER COLUMN financial_basis SET DEFAULT 'general_mis_fin'",
        "CREATE INDEX IF NOT EXISTS ix_tb_company_basis_date ON trial_balances (company_id, financial_basis, as_on_date)",
        "ALTER TABLE period_locks ADD COLUMN IF NOT EXISTS financial_basis VARCHAR(40)",
        "UPDATE period_locks SET financial_basis = 'general_mis_fin' WHERE COALESCE(financial_basis, '') = ''",
        "ALTER TABLE period_locks ALTER COLUMN financial_basis SET DEFAULT 'general_mis_fin'",
        """
        CREATE TABLE IF NOT EXISTS retail_mis_structure_order_audit (
            id SERIAL PRIMARY KEY,
            company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
            statement_type VARCHAR(40) NOT NULL,
            action VARCHAR(60) NOT NULL DEFAULT 'manual_reorder',
            ordered_main_category_ids JSON NOT NULL,
            triggered_by_user_id INTEGER REFERENCES global_users(id) ON DELETE SET NULL,
            triggered_by_username VARCHAR(120),
            note TEXT,
            created_at TIMESTAMPTZ DEFAULT NOW()
        )
        """,
        "CREATE INDEX IF NOT EXISTS ix_retail_mis_order_audit_company_stmt_created ON retail_mis_structure_order_audit (company_id, statement_type, created_at)",
        "ALTER TABLE retail_mis_structure_library_item ADD COLUMN IF NOT EXISTS display_order INTEGER DEFAULT 0",
        """
        WITH ranked AS (
            SELECT
                id,
                ROW_NUMBER() OVER (
                    PARTITION BY company_id, statement_type
                    ORDER BY lower(main_category), id
                ) * 10 AS order_value
            FROM retail_mis_structure_library_item
            WHERE COALESCE(NULLIF(btrim(sub_category), ''), '') = ''
              AND COALESCE(NULLIF(btrim(sub_sub_category), ''), '') = ''
        )
        UPDATE retail_mis_structure_library_item lib
        SET display_order = ranked.order_value
        FROM ranked
        WHERE lib.id = ranked.id
          AND COALESCE(lib.display_order, 0) = 0
        """,
        """
        UPDATE retail_mis_structure_library_item child
        SET display_order = parent.display_order
        FROM retail_mis_structure_library_item parent
        WHERE child.company_id = parent.company_id
          AND child.statement_type = parent.statement_type
          AND lower(child.main_category) = lower(parent.main_category)
          AND COALESCE(NULLIF(btrim(parent.sub_category), ''), '') = ''
          AND COALESCE(NULLIF(btrim(parent.sub_sub_category), ''), '') = ''
          AND COALESCE(child.display_order, 0) = 0
        """,
        "CREATE INDEX IF NOT EXISTS ix_retail_mis_library_company_stmt_order ON retail_mis_structure_library_item (company_id, statement_type, display_order)",
        "DROP INDEX IF EXISTS ix_pl_company_period",
        "CREATE UNIQUE INDEX IF NOT EXISTS ix_pl_company_basis_period ON period_locks (company_id, financial_basis, period_year, period_month)",
    ]
    skipped_statements = 0
    try:
        with engine.connect() as conn:
            for stmt in migrations:
                try:
                    # Run each statement in its own short-lived transaction so a
                    # lock/timeout on one statement does not block app startup.
                    conn.execute(text("SET LOCAL lock_timeout = '2s'"))
                    conn.execute(text("SET LOCAL statement_timeout = '8s'"))
                    conn.execute(text(stmt))
                    conn.commit()
                except Exception as stmt_exc:
                    conn.rollback()
                    skipped_statements += 1
                    compact_stmt = " ".join(stmt.split())
                    if len(compact_stmt) > 180:
                        compact_stmt = f"{compact_stmt[:177]}..."
                    logger.warning(
                        "Schema migration statement skipped: %s [sql=%s]",
                        stmt_exc,
                        compact_stmt,
                    )
    except Exception as exc:
        logger.warning("Schema migration skipped: %s", exc)
        return

    if skipped_statements:
        logger.warning(
            "Schema migration completed with %s skipped statement(s).",
            skipped_statements,
        )


@app.on_event("startup")
def seed_default_global_users() -> None:
    defaults = [
        {
            "username": "admin",
            "email": "admin@local.app",
            "phone": "+91-9000000001",
            "full_name": "Admin User",
            "password": "admin123",
            "role": "admin",
        },
        {
            "username": "sai",
            "email": "sai@local.app",
            "phone": "+91-9000000002",
            "full_name": "Sai User",
            "password": "Sai2.0",
            "role": "admin",
        },
    ]

    db = SessionLocal()
    try:
        for item in defaults:
            existing = (
                db.query(GlobalUser)
                .filter(
                    (func.lower(GlobalUser.username) == item["username"].lower())
                    | (func.lower(GlobalUser.email) == item["email"].lower())
                )
                .first()
            )
            if existing:
                continue

            db.add(
                GlobalUser(
                    username=item["username"],
                    email=item["email"],
                    phone=item["phone"],
                    full_name=item["full_name"],
                    role=item["role"],
                    is_active=True,
                    password_hash=hash_password(item["password"]),
                )
            )
        db.commit()
    except Exception as exc:
        db.rollback()
        logging.getLogger(__name__).warning("Default global user seeding skipped: %s", exc)
    finally:
        db.close()


@app.on_event("startup")
def seed_workspace_access() -> None:
    db = SessionLocal()
    try:
        db.execute(
            text(
                """
                INSERT INTO workspace_user_access (workspace_id, user_id, is_active)
                SELECT wl.id, gu.id, TRUE
                FROM workspace_licenses wl
                JOIN global_users gu ON lower(gu.username) = lower(wl.owner_username)
                WHERE COALESCE(wl.owner_username, '') <> ''
                  AND NOT EXISTS (
                      SELECT 1
                      FROM workspace_user_access wua
                      WHERE wua.workspace_id = wl.id
                        AND wua.user_id = gu.id
                  )
                """
            )
        )
        db.execute(
            text(
                """
                INSERT INTO workspace_user_access (workspace_id, user_id, is_active)
                SELECT wl.id, gu.id, TRUE
                FROM workspace_licenses wl
                JOIN global_users gu ON lower(gu.username) IN ('admin', 'sai')
                WHERE wl.id = (SELECT id FROM workspace_licenses ORDER BY id LIMIT 1)
                  AND NOT EXISTS (
                      SELECT 1
                      FROM workspace_user_access wua
                      WHERE wua.workspace_id = wl.id
                        AND wua.user_id = gu.id
                  )
                """
            )
        )
        db.commit()
    except Exception as exc:
        db.rollback()
        logging.getLogger(__name__).warning("Workspace access seeding skipped: %s", exc)
    finally:
        db.close()


@app.on_event("startup")
def cleanup_orphaned_sync_runs() -> None:
    """Mark non-agent running/queued sync rows after restart.

    Offline collector jobs can continue after API restarts, so we must not
    force-fail runs that still have an active agent job.
    """
    db = SessionLocal()
    stale_minutes = max(1, int(settings.AGENT_HEARTBEAT_TIMEOUT_MINUTES or 10))
    try:
        result = db.execute(
            text(
                """
                UPDATE sync_runs
                SET status = CASE
                        WHEN COALESCE(records_processed, 0) > 0 THEN 'partial'
                        ELSE :failed_status
                    END,
                    stage_status = CASE
                        WHEN COALESCE(records_processed, 0) > 0 THEN 'partial'
                        ELSE :failed_stage_status
                    END,
                    finished_at = NOW(),
                    error_summary = CASE
                        WHEN COALESCE(records_processed, 0) > 0 THEN :partial_msg
                        ELSE :failed_msg
                    END,
                    progress_note = CASE
                        WHEN COALESCE(records_processed, 0) > 0
                        THEN CONCAT('Startup recovery preserved ', COALESCE(records_processed, 0), ' imported records; use Resume to continue.')
                        ELSE progress_note
                    END
                WHERE status IN ('running', 'queued')
                  AND COALESCE(last_activity_at, started_at) <= NOW() - (:stale_minutes * INTERVAL '1 minute')
                  AND COALESCE(module, '') <> 'vouchers'
                  AND NOT EXISTS (
                    SELECT 1
                    FROM sync_agent_jobs saj
                    WHERE saj.sync_run_id = sync_runs.id
                      AND saj.status IN ('queued', 'running')
                  )
                """
            ),
            {
                "failed_status": "failed",
                "failed_stage_status": "failed",
                "failed_msg": "Sync stalled or interrupted while worker was inactive. Resume from checkpoint or re-trigger.",
                "partial_msg": "Sync stalled after partial import while worker was inactive. Use Resume from checkpoint to continue.",
                "stale_minutes": stale_minutes,
            },
        )
        db.commit()
        if result.rowcount:
            logging.getLogger(__name__).warning(
                "Cleaned up %s orphaned sync run(s) on startup.",
                result.rowcount,
            )
    except Exception as exc:
        logging.getLogger(__name__).error("Startup sync cleanup failed: %s", exc)
        db.rollback()
    finally:
        db.close()


@app.get("/api/health")
def health() -> dict:
    try:
        db = SessionLocal()
        db.execute(text("SELECT 1"))
        db.close()
        db_status = "connected"
    except Exception:
        db_status = "disconnected"
    return {
        "status": "ok",
        "version": "1.0.0",
        "database": db_status,
        "environment": settings.ENVIRONMENT,
    }


if __name__ == "__main__":
    import uvicorn

    reload_enabled = bool(getattr(settings, "BACKEND_AUTO_RELOAD", False))
    uvicorn.run(
        "app.main:app",
        host="127.0.0.1",
        port=8016,
        reload=reload_enabled,
        reload_dirs=["app"] if reload_enabled else None,
    )


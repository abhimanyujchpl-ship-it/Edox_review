import logging

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from sqlalchemy import func, text
from slowapi import _rate_limit_exceeded_handler
from slowapi.errors import RateLimitExceeded

from app.api.router import api_router
from app.connectors.security import connector_secret_is_configured
from app.core.auth_utils import hash_password
from app.core.config import get_settings
from app.core.database import SessionLocal, engine
from app.core.limiter import limiter
from app.core.permissions import build_default_permissions
from app.models import (  # noqa: F401
    adjustment,
    audit,
    company,
    disclosure,
    document,
    external_connectors as external_connectors_models,
    financial,
    mapping,
    masters,
    raw_xml,
    permissions,
    stock_cache,
    sync,
    system_setting,
    tenancy,
    trial_balance,
    user,
    voucher,
)
from app.models.user import GlobalUser, ROLE_ADMIN, ROLE_MASTER_ADMIN
from app.models.permissions import Permission, Role, RolePermission, UserPermission, UserRole

settings = get_settings()

logging.basicConfig(
    level=getattr(logging, settings.LOG_LEVEL.upper(), logging.INFO),
    format="%(asctime)s %(levelname)s %(name)s: %(message)s",
)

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

app.include_router(api_router)


@app.get("/")
async def root() -> dict:
    return {
        "message": "Edox Backend Running",
        "status": "ok",
        "docs": "/docs",
    }


@app.get("/health")
async def health_check() -> dict:
    return {"status": "healthy"}


@app.on_event("startup")
def log_database_connectivity() -> None:
    db = SessionLocal()
    try:
        db.execute(text("SELECT 1"))
        logging.getLogger(__name__).info("Database connectivity check passed.")
    except Exception as exc:
        logging.getLogger(__name__).error("Database connectivity check failed on startup: %s", exc)
    finally:
        db.close()


@app.on_event("startup")
def apply_schema_migrations() -> None:
    """Add new columns to existing tables without breaking running instances."""
    migrations = [
        """
        CREATE TABLE IF NOT EXISTS global_users (
            id SERIAL PRIMARY KEY,
            username VARCHAR(120) NOT NULL UNIQUE,
            email VARCHAR(255) NOT NULL UNIQUE,
            phone VARCHAR(40),
            full_name VARCHAR(255) NOT NULL,
            role VARCHAR(50) NOT NULL DEFAULT 'USER',
            is_active BOOLEAN NOT NULL DEFAULT TRUE,
            password_hash VARCHAR(255) NOT NULL,
            last_login_at TIMESTAMPTZ,
            created_at TIMESTAMPTZ DEFAULT NOW(),
            updated_at TIMESTAMPTZ DEFAULT NOW()
        )
        """,
        "CREATE UNIQUE INDEX IF NOT EXISTS ux_global_users_username_ci ON global_users (lower(username))",
        "CREATE UNIQUE INDEX IF NOT EXISTS ux_global_users_email_ci ON global_users (lower(email))",
        "UPDATE global_users SET role = upper(role) WHERE role IS NOT NULL",
        """
        DO $$
        BEGIN
            IF NOT EXISTS (
                SELECT 1
                FROM pg_constraint
                WHERE conname = 'ck_global_users_role'
            ) THEN
                ALTER TABLE global_users
                ADD CONSTRAINT ck_global_users_role
                CHECK (upper(role) IN ('USER', 'ADMIN', 'MASTER_ADMIN'));
            END IF;
        END $$;
        """,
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
        CREATE TABLE IF NOT EXISTS permissions (
            id SERIAL PRIMARY KEY,
            code VARCHAR(120) NOT NULL UNIQUE,
            module VARCHAR(80) NOT NULL,
            action VARCHAR(80) NOT NULL,
            description VARCHAR(255),
            is_active BOOLEAN NOT NULL DEFAULT TRUE,
            created_at TIMESTAMPTZ DEFAULT NOW(),
            updated_at TIMESTAMPTZ DEFAULT NOW()
        )
        """,
        "CREATE INDEX IF NOT EXISTS ix_permissions_code ON permissions (code)",
        "CREATE INDEX IF NOT EXISTS ix_permissions_module ON permissions (module)",
        "CREATE INDEX IF NOT EXISTS ix_permissions_action ON permissions (action)",
        """
        CREATE TABLE IF NOT EXISTS roles (
            id SERIAL PRIMARY KEY,
            code VARCHAR(80) NOT NULL UNIQUE,
            name VARCHAR(120) NOT NULL,
            description VARCHAR(255),
            is_active BOOLEAN NOT NULL DEFAULT TRUE,
            created_at TIMESTAMPTZ DEFAULT NOW(),
            updated_at TIMESTAMPTZ DEFAULT NOW()
        )
        """,
        "CREATE INDEX IF NOT EXISTS ix_roles_code ON roles (code)",
        """
        CREATE TABLE IF NOT EXISTS user_roles (
            id SERIAL PRIMARY KEY,
            user_id INTEGER NOT NULL REFERENCES global_users(id) ON DELETE CASCADE,
            role_id INTEGER NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
            created_at TIMESTAMPTZ DEFAULT NOW(),
            CONSTRAINT uq_user_roles_user_role UNIQUE (user_id, role_id)
        )
        """,
        "CREATE INDEX IF NOT EXISTS ix_user_roles_user_id ON user_roles (user_id)",
        "CREATE INDEX IF NOT EXISTS ix_user_roles_role_id ON user_roles (role_id)",
        """
        CREATE TABLE IF NOT EXISTS role_permissions (
            id SERIAL PRIMARY KEY,
            role_id INTEGER NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
            permission_id INTEGER NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
            created_at TIMESTAMPTZ DEFAULT NOW(),
            CONSTRAINT uq_role_permissions_role_permission UNIQUE (role_id, permission_id)
        )
        """,
        "CREATE INDEX IF NOT EXISTS ix_role_permissions_role_id ON role_permissions (role_id)",
        "CREATE INDEX IF NOT EXISTS ix_role_permissions_permission_id ON role_permissions (permission_id)",
        """
        CREATE TABLE IF NOT EXISTS user_permissions (
            id SERIAL PRIMARY KEY,
            user_id INTEGER NOT NULL REFERENCES global_users(id) ON DELETE CASCADE,
            permission_id INTEGER NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
            created_at TIMESTAMPTZ DEFAULT NOW(),
            CONSTRAINT uq_user_permissions_user_permission UNIQUE (user_id, permission_id)
        )
        """,
        "CREATE INDEX IF NOT EXISTS ix_user_permissions_user_id ON user_permissions (user_id)",
        "CREATE INDEX IF NOT EXISTS ix_user_permissions_permission_id ON user_permissions (permission_id)",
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
            updated_at TIMESTAMPTZ DEFAULT NOW(),
            CONSTRAINT uq_workspace_user_access_user_workspace UNIQUE (user_id, workspace_id)
        )
        """,
        "CREATE INDEX IF NOT EXISTS ix_workspace_user_access_user_id ON workspace_user_access (user_id)",
        "CREATE INDEX IF NOT EXISTS ix_workspace_user_access_workspace_id ON workspace_user_access (workspace_id)",
        """
        CREATE TABLE IF NOT EXISTS workspace_user_links (
            id SERIAL PRIMARY KEY,
            workspace_id INTEGER NOT NULL REFERENCES workspace_licenses(id) ON DELETE CASCADE,
            user_id INTEGER NOT NULL REFERENCES global_users(id) ON DELETE CASCADE,
            role VARCHAR(40) NOT NULL DEFAULT 'viewer',
            created_at TIMESTAMPTZ DEFAULT NOW(),
            CONSTRAINT uq_workspace_user UNIQUE (workspace_id, user_id)
        )
        """,
        "CREATE INDEX IF NOT EXISTS ix_workspace_user_links_workspace_id ON workspace_user_links (workspace_id)",
        "CREATE INDEX IF NOT EXISTS ix_workspace_user_links_user_id ON workspace_user_links (user_id)",
        """
        CREATE TABLE IF NOT EXISTS licenses (
            id SERIAL PRIMARY KEY,
            license_key VARCHAR(120) NOT NULL UNIQUE,
            license_name VARCHAR(255),
            plan_name VARCHAR(255),
            plan_type VARCHAR(120),
            user_id INTEGER NOT NULL REFERENCES global_users(id) ON DELETE RESTRICT,
            workspace_id INTEGER NOT NULL REFERENCES workspace_licenses(id) ON DELETE RESTRICT,
            owner_role VARCHAR(40) NOT NULL DEFAULT 'business_owner',
            status VARCHAR(40) NOT NULL DEFAULT 'active',
            max_collaborators INTEGER NOT NULL DEFAULT 1,
            allowed_features JSONB NOT NULL DEFAULT '[]'::jsonb,
            issued_at TIMESTAMPTZ NOT NULL,
            start_date TIMESTAMPTZ,
            expires_at TIMESTAMPTZ NOT NULL,
            renewal_date TIMESTAMPTZ,
            created_by VARCHAR(255) NOT NULL,
            updated_by VARCHAR(255),
            permission_version INTEGER NOT NULL DEFAULT 1,
            initial_password_changed BOOLEAN NOT NULL DEFAULT FALSE,
            notes TEXT,
            is_active BOOLEAN NOT NULL DEFAULT TRUE,
            created_at TIMESTAMPTZ DEFAULT NOW(),
            updated_at TIMESTAMPTZ DEFAULT NOW()
        )
        """,
        "CREATE INDEX IF NOT EXISTS ix_licenses_workspace_id ON licenses (workspace_id)",
        "CREATE INDEX IF NOT EXISTS ix_licenses_user_id ON licenses (user_id)",
        "CREATE INDEX IF NOT EXISTS ix_licenses_status ON licenses (status)",
        "ALTER TABLE licenses ADD COLUMN IF NOT EXISTS license_name VARCHAR(255)",
        "ALTER TABLE licenses ADD COLUMN IF NOT EXISTS plan_name VARCHAR(255)",
        "ALTER TABLE licenses ADD COLUMN IF NOT EXISTS plan_type VARCHAR(120)",
        "ALTER TABLE licenses ADD COLUMN IF NOT EXISTS owner_role VARCHAR(40) DEFAULT 'business_owner'",
        "ALTER TABLE licenses ADD COLUMN IF NOT EXISTS start_date TIMESTAMPTZ",
        "ALTER TABLE licenses ADD COLUMN IF NOT EXISTS renewal_date TIMESTAMPTZ",
        "ALTER TABLE licenses ADD COLUMN IF NOT EXISTS permission_version INTEGER DEFAULT 1",
        """
        CREATE TABLE IF NOT EXISTS business_user_assignments (
            id SERIAL PRIMARY KEY,
            admin_user_id INTEGER NOT NULL REFERENCES global_users(id) ON DELETE CASCADE,
            license_id INTEGER NOT NULL REFERENCES licenses(id) ON DELETE CASCADE,
            workspace_id INTEGER NOT NULL REFERENCES workspace_licenses(id) ON DELETE CASCADE,
            assigned_email VARCHAR(255) NOT NULL,
            assigned_name VARCHAR(255),
            assigned_user_id INTEGER REFERENCES global_users(id) ON DELETE SET NULL,
            status VARCHAR(20) NOT NULL DEFAULT 'pending',
            workspace_role VARCHAR(40) NOT NULL DEFAULT 'viewer',
            module_keys JSONB NOT NULL DEFAULT '[]'::jsonb,
            module_entities JSONB NOT NULL DEFAULT '{}'::jsonb,
            group_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
            entity_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
            permissions JSONB NOT NULL DEFAULT '{}'::jsonb,
            created_by INTEGER REFERENCES global_users(id) ON DELETE SET NULL,
            activated_at TIMESTAMPTZ,
            disabled_at TIMESTAMPTZ,
            removed_at TIMESTAMPTZ,
            last_login_at TIMESTAMPTZ,
            created_at TIMESTAMPTZ DEFAULT NOW(),
            updated_at TIMESTAMPTZ DEFAULT NOW(),
            CONSTRAINT uq_business_assignment_owner_email UNIQUE (admin_user_id, assigned_email)
        )
        """,
        "CREATE INDEX IF NOT EXISTS ix_business_user_assignments_license_id ON business_user_assignments (license_id)",
        "CREATE INDEX IF NOT EXISTS ix_business_user_assignments_workspace_id ON business_user_assignments (workspace_id)",
        "CREATE INDEX IF NOT EXISTS ix_business_user_assignments_assigned_user_id ON business_user_assignments (assigned_user_id)",
        "CREATE INDEX IF NOT EXISTS ix_business_user_assignments_status ON business_user_assignments (status)",
        "CREATE INDEX IF NOT EXISTS ix_business_user_assignments_email_ci ON business_user_assignments (lower(assigned_email))",
        "ALTER TABLE business_user_assignments ADD COLUMN IF NOT EXISTS workspace_role VARCHAR(40) NOT NULL DEFAULT 'viewer'",
        "ALTER TABLE business_user_assignments ADD COLUMN IF NOT EXISTS module_keys JSONB NOT NULL DEFAULT '[]'::jsonb",
        "ALTER TABLE business_user_assignments ADD COLUMN IF NOT EXISTS module_entities JSONB NOT NULL DEFAULT '{}'::jsonb",
        "ALTER TABLE business_user_assignments ADD COLUMN IF NOT EXISTS group_ids JSONB NOT NULL DEFAULT '[]'::jsonb",
        "ALTER TABLE business_user_assignments ADD COLUMN IF NOT EXISTS entity_ids JSONB NOT NULL DEFAULT '[]'::jsonb",
        "ALTER TABLE business_user_assignments ADD COLUMN IF NOT EXISTS permissions JSONB NOT NULL DEFAULT '{}'::jsonb",
        "ALTER TABLE business_user_assignments ADD COLUMN IF NOT EXISTS assigned_name VARCHAR(255)",
        "ALTER TABLE business_user_assignments ADD COLUMN IF NOT EXISTS assigned_user_id INTEGER REFERENCES global_users(id) ON DELETE SET NULL",
        "ALTER TABLE business_user_assignments ADD COLUMN IF NOT EXISTS activated_at TIMESTAMPTZ",
        "ALTER TABLE business_user_assignments ADD COLUMN IF NOT EXISTS disabled_at TIMESTAMPTZ",
        "ALTER TABLE business_user_assignments ADD COLUMN IF NOT EXISTS removed_at TIMESTAMPTZ",
        "ALTER TABLE business_user_assignments ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMPTZ",
        """
        CREATE TABLE IF NOT EXISTS license_allowed_access (
            id SERIAL PRIMARY KEY,
            license_id INTEGER NOT NULL REFERENCES licenses(id) ON DELETE CASCADE,
            allowed_access JSONB NOT NULL DEFAULT '{}'::jsonb,
            created_at TIMESTAMPTZ DEFAULT NOW(),
            updated_at TIMESTAMPTZ DEFAULT NOW(),
            CONSTRAINT uq_license_allowed_access UNIQUE (license_id)
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS user_allowed_features (
            id SERIAL PRIMARY KEY,
            user_id INTEGER NOT NULL REFERENCES global_users(id) ON DELETE CASCADE,
            feature_key VARCHAR(80) NOT NULL,
            created_at TIMESTAMPTZ DEFAULT NOW(),
            updated_at TIMESTAMPTZ DEFAULT NOW(),
            CONSTRAINT uq_user_feature UNIQUE (user_id, feature_key)
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS user_allowed_access (
            id SERIAL PRIMARY KEY,
            user_id INTEGER NOT NULL REFERENCES global_users(id) ON DELETE CASCADE,
            allowed_access JSONB NOT NULL DEFAULT '{}'::jsonb,
            effective_access JSONB NOT NULL DEFAULT '{}'::jsonb,
            created_at TIMESTAMPTZ DEFAULT NOW(),
            updated_at TIMESTAMPTZ DEFAULT NOW(),
            CONSTRAINT uq_user_allowed_access UNIQUE (user_id)
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS license_activity_logs (
            id SERIAL PRIMARY KEY,
            license_id INTEGER NOT NULL REFERENCES licenses(id) ON DELETE CASCADE,
            action VARCHAR(80) NOT NULL,
            message TEXT,
            actor VARCHAR(255) NOT NULL,
            created_at TIMESTAMPTZ DEFAULT NOW()
        )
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
        "ALTER TABLE companies ALTER COLUMN has_multiple_branches SET DEFAULT FALSE",
        "UPDATE companies SET has_multiple_branches = FALSE WHERE has_multiple_branches IS NULL",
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
        INSERT INTO workspace_licenses (license_name, owner_username, is_active)
        SELECT 'Default License', 'sai', TRUE
        WHERE NOT EXISTS (
            SELECT 1 FROM workspace_licenses WHERE lower(license_name) = lower('Default License')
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
        "ALTER TABLE sync_runs ADD COLUMN IF NOT EXISTS progress_note TEXT",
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
        "ALTER TABLE companies ADD COLUMN IF NOT EXISTS voucher_type_category_map JSON",
        "ALTER TABLE companies ADD COLUMN IF NOT EXISTS ledger_tax_tag_map JSON",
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
        CREATE TABLE IF NOT EXISTS external_connectors (
            id SERIAL PRIMARY KEY,
            name VARCHAR(120) NOT NULL,
            slug VARCHAR(60) NOT NULL UNIQUE,
            status VARCHAR(40) NOT NULL DEFAULT 'ACTIVE',
            created_at TIMESTAMPTZ DEFAULT NOW(),
            updated_at TIMESTAMPTZ DEFAULT NOW()
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS client_connector_credentials (
            id SERIAL PRIMARY KEY,
            client_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
            connector_id INTEGER NOT NULL REFERENCES external_connectors(id) ON DELETE CASCADE,
            login_type VARCHAR(10) NOT NULL DEFAULT 'PAN',
            pan VARCHAR(20),
            username VARCHAR(255),
            encrypted_password TEXT NOT NULL,
            tan VARCHAR(40),
            status VARCHAR(50) NOT NULL DEFAULT 'NOT_AUTHENTICATED',
            last_authenticated_at TIMESTAMPTZ,
            created_at TIMESTAMPTZ DEFAULT NOW(),
            updated_at TIMESTAMPTZ DEFAULT NOW(),
            CONSTRAINT ux_client_connector_credential UNIQUE (client_id, connector_id)
        )
        """,
        "ALTER TABLE client_connector_credentials ADD COLUMN IF NOT EXISTS login_type VARCHAR(10) NOT NULL DEFAULT 'PAN'",
        "ALTER TABLE client_connector_credentials ALTER COLUMN pan DROP NOT NULL",
        """
        UPDATE client_connector_credentials
        SET login_type = CASE
            WHEN tan IS NOT NULL AND (pan IS NULL OR BTRIM(pan) = '') THEN 'TAN'
            ELSE 'PAN'
        END
        WHERE login_type IS NULL OR BTRIM(login_type) = ''
        """,
        """
        CREATE TABLE IF NOT EXISTS external_connector_client_access (
            id SERIAL PRIMARY KEY,
            user_id INTEGER NOT NULL REFERENCES global_users(id) ON DELETE CASCADE,
            client_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
            is_active BOOLEAN NOT NULL DEFAULT TRUE,
            created_at TIMESTAMPTZ DEFAULT NOW(),
            updated_at TIMESTAMPTZ DEFAULT NOW(),
            CONSTRAINT ux_external_connector_client_access UNIQUE (user_id, client_id)
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS connector_fetch_logs (
            id SERIAL PRIMARY KEY,
            client_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
            connector_id INTEGER NOT NULL REFERENCES external_connectors(id) ON DELETE CASCADE,
            status VARCHAR(60) NOT NULL,
            message TEXT,
            raw_response_path TEXT,
            created_at TIMESTAMPTZ DEFAULT NOW()
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS traces_fetched_data (
            id SERIAL PRIMARY KEY,
            client_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
            connector_credential_id INTEGER NOT NULL REFERENCES client_connector_credentials(id) ON DELETE CASCADE,
            login_type VARCHAR(10) NOT NULL DEFAULT 'PAN',
            data_type VARCHAR(120) NOT NULL,
            financial_year VARCHAR(20),
            quarter VARCHAR(20),
            payload_json TEXT NOT NULL,
            fetched_by_user_id INTEGER REFERENCES global_users(id) ON DELETE SET NULL,
            created_at TIMESTAMPTZ DEFAULT NOW()
        )
        """,
        "ALTER TABLE traces_fetched_data ADD COLUMN IF NOT EXISTS login_type VARCHAR(10) NOT NULL DEFAULT 'PAN'",
        "ALTER TABLE traces_fetched_data ADD COLUMN IF NOT EXISTS fetched_by_user_id INTEGER REFERENCES global_users(id) ON DELETE SET NULL",
        """
        DO $$
        BEGIN
            IF EXISTS (
                SELECT 1 FROM information_schema.tables
                WHERE table_schema = 'public' AND table_name = 'documents'
            ) THEN
                ALTER TABLE documents ADD COLUMN IF NOT EXISTS workflow_status VARCHAR(40) NOT NULL DEFAULT 'draft';
                ALTER TABLE documents ADD COLUMN IF NOT EXISTS submitted_at TIMESTAMPTZ;
                ALTER TABLE documents ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ;
                ALTER TABLE documents ADD COLUMN IF NOT EXISTS reviewed_by VARCHAR(120);
                ALTER TABLE documents ADD COLUMN IF NOT EXISTS review_comments TEXT;
                ALTER TABLE documents ADD COLUMN IF NOT EXISTS locked_at TIMESTAMPTZ;
                ALTER TABLE documents ADD COLUMN IF NOT EXISTS locked_by VARCHAR(120);
                CREATE INDEX IF NOT EXISTS ix_documents_workflow_status ON documents (workflow_status);
            END IF;
        END $$;
        """,
        """
        INSERT INTO external_connectors (name, slug, status)
        SELECT 'TRACES', 'traces', 'ACTIVE'
        WHERE NOT EXISTS (
            SELECT 1 FROM external_connectors WHERE lower(slug) = 'traces'
        )
        """,
    ]
    try:
        with engine.connect() as conn:
            for stmt in migrations:
                conn.execute(text(stmt))
            conn.commit()
    except Exception as exc:
        logging.getLogger(__name__).warning("Schema migration skipped: %s", exc)


@app.on_event("startup")
def warn_if_connector_encryption_missing() -> None:
    if connector_secret_is_configured():
        return
    logging.getLogger(__name__).warning(
        "CONNECTOR_SECRET_KEY is not configured. External connector credentials cannot be encrypted until it is set."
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
            "role": ROLE_ADMIN,
        },
        {
            "username": "sai",
            "email": "sai@local.app",
            "phone": "+91-9000000002",
            "full_name": "Sai User",
            "password": "Sai2.0",
            "role": ROLE_ADMIN,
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
def seed_master_admin_user() -> None:
    email = (settings.MASTER_ADMIN_EMAIL or "").strip().lower()
    password = settings.MASTER_ADMIN_PASSWORD or ""
    if not email or not password:
        logging.getLogger(__name__).info("MASTER_ADMIN seed skipped: credentials not configured in env.")
        return

    if len(password) < 8:
        logging.getLogger(__name__).warning("MASTER_ADMIN seed skipped: password must be at least 8 characters.")
        return

    username = email.split("@", 1)[0] or "masteradmin"

    db = SessionLocal()
    try:
        existing = db.query(GlobalUser).filter(func.lower(GlobalUser.email) == email).first()
        if not existing:
            existing = db.query(GlobalUser).filter(func.lower(GlobalUser.username) == username.lower()).first()
        if existing:
            existing.role = ROLE_MASTER_ADMIN
            existing.is_active = True
            existing.password_hash = hash_password(password)
            db.add(existing)
            db.commit()
            return

        db.add(
            GlobalUser(
                username=username,
                email=email,
                phone=None,
                full_name="Master Admin",
                role=ROLE_MASTER_ADMIN,
                is_active=True,
                password_hash=hash_password(password),
            )
        )
        db.commit()
    except Exception as exc:
        db.rollback()
        logging.getLogger(__name__).warning("Master admin seeding skipped: %s", exc)
    finally:
        db.close()


@app.on_event("startup")
def seed_permissions_and_roles() -> None:
    db = SessionLocal()
    try:
        role_specs = {
            "MASTER_ADMIN": ("Master Admin", "Full platform permissions"),
            "ADMIN": ("Admin", "Operational access to configured modules"),
            "USER": ("User", "Basic user access"),
        }
        roles_by_code: dict[str, Role] = {}
        for code, (name, description) in role_specs.items():
            row = db.query(Role).filter(Role.code == code).first()
            if not row:
                row = Role(code=code, name=name, description=description, is_active=True)
                db.add(row)
                db.flush()
            roles_by_code[code] = row

        permissions_by_code: dict[str, Permission] = {}
        for code, module, action in build_default_permissions():
            row = db.query(Permission).filter(Permission.code == code).first()
            if not row:
                row = Permission(
                    code=code,
                    module=module,
                    action=action,
                    description=f"{module.replace('_', ' ').title()} - {action.replace('_', ' ').title()}",
                    is_active=True,
                )
                db.add(row)
                db.flush()
            permissions_by_code[code] = row

        for user in db.query(GlobalUser).all():
            role_code = (user.role or "USER").strip().upper()
            mapped_role = roles_by_code.get(role_code) or roles_by_code["USER"]
            exists = db.query(UserRole.id).filter(UserRole.user_id == user.id, UserRole.role_id == mapped_role.id).first()
            if not exists:
                db.add(UserRole(user_id=user.id, role_id=mapped_role.id))

            if role_code == "MASTER_ADMIN":
                for permission in permissions_by_code.values():
                    has_direct = (
                        db.query(UserPermission.id)
                        .filter(UserPermission.user_id == user.id, UserPermission.permission_id == permission.id)
                        .first()
                    )
                    if not has_direct:
                        db.add(UserPermission(user_id=user.id, permission_id=permission.id))

        admin_defaults = [
            "admin.view",
            "admin.open",
            "connectors.view",
            "connectors.open",
            "external_connectors.view",
            "external_connectors.open",
            "compliance.view",
            "compliance.open",
            "gst_portal.view",
            "gst_portal.open",
            "finance_reporting.view",
            "finance_reporting.open",
            "books_closure.view",
            "books_closure.open",
            "tracker.view",
            "tracker.open",
            "books.view",
            "books.open",
        ]
        # User access must be explicitly assigned by Master Admin via direct user_permissions.
        user_defaults: list[str] = []

        for code in admin_defaults:
            permission = permissions_by_code.get(code)
            if not permission:
                continue
            link = (
                db.query(RolePermission.id)
                .filter(RolePermission.role_id == roles_by_code["ADMIN"].id, RolePermission.permission_id == permission.id)
                .first()
            )
            if not link:
                db.add(RolePermission(role_id=roles_by_code["ADMIN"].id, permission_id=permission.id))

        db.query(RolePermission).filter(
            RolePermission.role_id == roles_by_code["USER"].id
        ).delete(synchronize_session=False)

        for code in user_defaults:
            permission = permissions_by_code.get(code)
            if not permission:
                continue
            link = (
                db.query(RolePermission.id)
                .filter(RolePermission.role_id == roles_by_code["USER"].id, RolePermission.permission_id == permission.id)
                .first()
            )
            if not link:
                db.add(RolePermission(role_id=roles_by_code["USER"].id, permission_id=permission.id))

        db.commit()
    except Exception as exc:
        db.rollback()
        logging.getLogger(__name__).warning("Permission seed skipped: %s", exc)
    finally:
        db.close()


@app.on_event("startup")
def cleanup_orphaned_sync_runs() -> None:
    """Mark stale running/queued sync rows as failed after restart."""
    db = SessionLocal()
    try:
        result = db.execute(
            text(
                """
                UPDATE sync_runs
                SET status = :status,
                    finished_at = NOW(),
                    error_summary = :msg
                WHERE status IN ('running', 'queued')
                """
            ),
            {
                "status": "failed",
                "msg": "Sync interrupted: server restarted while sync was in progress. Please re-trigger.",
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
    db = None
    try:
        db = SessionLocal()
        db.execute(text("SELECT 1"))
        db_status = "connected"
    except Exception:
        db_status = "disconnected"
    finally:
        if db is not None:
            db.close()
    return {
        "status": "ok",
        "version": "1.0.0",
        "database": db_status,
        "environment": settings.ENVIRONMENT,
    }


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(
        "app.main:app",
        host="127.0.0.1",
        port=8016,
        reload=settings.ENVIRONMENT == "development",
    )


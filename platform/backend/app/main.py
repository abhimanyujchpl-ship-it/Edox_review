import json
import logging
import re
import time
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import func, text
from sqlalchemy.exc import OperationalError, TimeoutError as SQLAlchemyTimeoutError
from slowapi import _rate_limit_exceeded_handler
from slowapi.errors import RateLimitExceeded

from app.api.router import api_router
from app.connectors.security import connector_secret_is_configured
from app.core.auth_utils import hash_password
from app.core.config import get_settings
from app.core.database import Base, SessionLocal, engine
from app.core.limiter import limiter
from app.core.permissions import build_default_permissions
from app.models import (  # noqa: F401
    adjustment,
    automation_agent,
    audit,
    books,
    books_closure,
    company,
    debtors_followup,
    disclosure,
    document,
    external_connectors as external_connectors_models,
    financial,
    kyc,
    mapping,
    masters,
    metalco_mis,
    raw_xml,
    permissions,
    retail_mis,
    stock_cache,
    stock_value_adjustment,
    sync,
    system_setting,
    team,
    tenancy,
    trial_balance,
    user,
    voucher,
)
from app.models.user import GlobalUser, ROLE_ADMIN, ROLE_MASTER_ADMIN
from app.models.permissions import Permission, Role, RolePermission, UserPermission, UserRole
from app.services.team_automation import start_team_automation_scheduler, stop_team_automation_scheduler

settings = get_settings()

KYC_MODULE_KEY = "kyc"

logging.basicConfig(
    level=getattr(logging, settings.LOG_LEVEL.upper(), logging.INFO),
    format="%(asctime)s %(levelname)s %(name)s: %(message)s",
)

_bootstrap_logger = logging.getLogger(__name__)
try:
    Base.metadata.create_all(bind=engine)
except Exception as exc:
    _bootstrap_logger.error(
        "Initial metadata bootstrap skipped because database is unreachable: %s",
        exc,
    )

app = FastAPI(
    title="Tally Data Extractor",
    version="1.0.0",
    description="Tally extraction and extracted data APIs",
)

app.state.limiter = limiter
app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)


@app.exception_handler(OperationalError)
async def operational_error_handler(request: Request, exc: OperationalError) -> JSONResponse:
    message = str(exc).lower()
    if "max clients reached" in message or "emaxconnsession" in message:
        detail = "Database session limit reached. Please retry in a few seconds."
    else:
        detail = "Database temporarily unavailable. Please retry."
    logging.getLogger(__name__).warning(
        "Database operational error on %s %s: %s",
        request.method,
        request.url.path,
        exc,
    )
    return JSONResponse(
        status_code=503,
        content={"detail": detail},
    )


@app.exception_handler(SQLAlchemyTimeoutError)
async def sqlalchemy_timeout_error_handler(request: Request, exc: SQLAlchemyTimeoutError) -> JSONResponse:
    logging.getLogger(__name__).warning(
        "Database pool timeout on %s %s: %s",
        request.method,
        request.url.path,
        exc,
    )
    return JSONResponse(
        status_code=503,
        content={"detail": "Database connection pool is busy. Please retry in a few seconds."},
    )

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.allowed_origins_list,
    allow_origin_regex=settings.allowed_origin_regex,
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
def start_team_backend_automation() -> None:
    if not settings.TEAM_AUTOMATION_ENABLED:
        logging.getLogger(__name__).info("TEAM automation scheduler disabled by TEAM_AUTOMATION_ENABLED=false.")
        return
    try:
        start_team_automation_scheduler(interval_seconds=settings.TEAM_AUTOMATION_INTERVAL_SECONDS)
        logging.getLogger(__name__).info("TEAM automation scheduler registered.")
    except Exception as exc:
        logging.getLogger(__name__).error("TEAM automation scheduler startup failed: %s", exc)


@app.on_event("shutdown")
def stop_team_backend_automation() -> None:
    stop_team_automation_scheduler()


ADD_COLUMN_IF_NOT_EXISTS_PATTERN = re.compile(
    r"""^\s*ALTER\s+TABLE\s+
        (?:IF\s+EXISTS\s+)?
        (?P<table_name>[a-zA-Z_][a-zA-Z0-9_\."]*)\s+
        ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS\s+
        (?P<column_name>[a-zA-Z_][a-zA-Z0-9_"]*)
    """,
    re.IGNORECASE | re.VERBOSE | re.DOTALL,
)


def _normalize_identifier(name: str) -> str:
    return str(name or "").strip().strip('"')


def _parse_add_column_if_not_exists(statement: str) -> tuple[str, str] | None:
    match = ADD_COLUMN_IF_NOT_EXISTS_PATTERN.match(statement or "")
    if not match:
        return None
    table_name = _normalize_identifier(match.group("table_name"))
    column_name = _normalize_identifier(match.group("column_name"))
    if not table_name or not column_name:
        return None
    return table_name, column_name


def _column_exists(connection, table_name: str, column_name: str) -> bool:
    normalized_table = _normalize_identifier(table_name)
    normalized_column = _normalize_identifier(column_name)
    schema_name = "public"
    relation_name = normalized_table
    if "." in normalized_table:
        schema_name, relation_name = normalized_table.split(".", 1)
        schema_name = _normalize_identifier(schema_name) or "public"
        relation_name = _normalize_identifier(relation_name)

    result = connection.execute(
        text(
            """
            SELECT 1
            FROM information_schema.columns
            WHERE table_schema = :schema_name
              AND table_name = :table_name
              AND column_name = :column_name
            LIMIT 1
            """
        ),
        {
            "schema_name": schema_name,
            "table_name": relation_name,
            "column_name": normalized_column,
        },
    ).first()
    return result is not None


def _migration_timeouts_ms(statement: str) -> tuple[int, int]:
    normalized = " ".join((statement or "").split()).upper()
    if normalized.startswith("ALTER TABLE"):
        return 3000, 15000
    if normalized.startswith("CREATE INDEX"):
        return 3000, 45000
    if normalized.startswith("UPDATE"):
        return 3000, 60000
    return 3000, 30000


def _team_schema_migrations() -> list[str]:
    statements = [
        """
        CREATE TABLE IF NOT EXISTS team_clients (
            id SERIAL PRIMARY KEY,
            workspace_id INTEGER NOT NULL REFERENCES workspace_licenses(id) ON DELETE CASCADE,
            company_id INTEGER REFERENCES companies(id) ON DELETE SET NULL,
            client_code VARCHAR(80),
            client_name VARCHAR(255) NOT NULL,
            legal_name VARCHAR(255),
            gstin VARCHAR(20),
            pan VARCHAR(15),
            email VARCHAR(255),
            phone VARCHAR(40),
            billing_address TEXT,
            shipping_address TEXT,
            payment_terms VARCHAR(255),
            client_group VARCHAR(120),
            series_no INTEGER,
            tags JSONB NOT NULL DEFAULT '[]'::jsonb,
            owner_user_id INTEGER REFERENCES global_users(id) ON DELETE SET NULL,
            status VARCHAR(40) NOT NULL DEFAULT 'active',
            notes TEXT,
            created_by INTEGER REFERENCES global_users(id) ON DELETE SET NULL,
            updated_by INTEGER REFERENCES global_users(id) ON DELETE SET NULL,
            created_at TIMESTAMPTZ DEFAULT NOW(),
            updated_at TIMESTAMPTZ DEFAULT NOW(),
            deleted_at TIMESTAMPTZ
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS team_projects (
            id SERIAL PRIMARY KEY,
            workspace_id INTEGER NOT NULL REFERENCES workspace_licenses(id) ON DELETE CASCADE,
            company_id INTEGER REFERENCES companies(id) ON DELETE SET NULL,
            client_id INTEGER REFERENCES companies(id) ON DELETE SET NULL,
            primary_client_id INTEGER REFERENCES team_clients(id) ON DELETE SET NULL,
            code VARCHAR(80),
            project_code VARCHAR(80),
            name VARCHAR(255) NOT NULL,
            project_name VARCHAR(255),
            description TEXT,
            icon VARCHAR(80),
            color VARCHAR(40),
            status VARCHAR(40) NOT NULL DEFAULT 'planned',
            priority VARCHAR(40) NOT NULL DEFAULT 'medium',
            owner_user_id INTEGER REFERENCES global_users(id) ON DELETE SET NULL,
            start_date DATE,
            due_date DATE,
            target_date DATE,
            settings_json JSONB NOT NULL DEFAULT '{}'::jsonb,
            attachments_json JSONB NOT NULL DEFAULT '[]'::jsonb,
            created_by INTEGER REFERENCES global_users(id) ON DELETE SET NULL,
            updated_by INTEGER REFERENCES global_users(id) ON DELETE SET NULL,
            created_at TIMESTAMPTZ DEFAULT NOW(),
            updated_at TIMESTAMPTZ DEFAULT NOW(),
            archived_at TIMESTAMPTZ,
            deleted_at TIMESTAMPTZ
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS team_project_clients (
            id SERIAL PRIMARY KEY,
            project_id INTEGER NOT NULL REFERENCES team_projects(id) ON DELETE CASCADE,
            client_id INTEGER NOT NULL REFERENCES team_clients(id) ON DELETE CASCADE,
            is_primary BOOLEAN NOT NULL DEFAULT FALSE,
            role VARCHAR(80),
            created_at TIMESTAMPTZ DEFAULT NOW()
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS team_project_members (
            id SERIAL PRIMARY KEY,
            project_id INTEGER NOT NULL REFERENCES team_projects(id) ON DELETE CASCADE,
            user_id INTEGER NOT NULL REFERENCES global_users(id) ON DELETE CASCADE,
            role VARCHAR(40) NOT NULL DEFAULT 'member',
            created_at TIMESTAMPTZ DEFAULT NOW(),
            updated_at TIMESTAMPTZ DEFAULT NOW()
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS team_tasks (
            id SERIAL PRIMARY KEY,
            workspace_id INTEGER NOT NULL REFERENCES workspace_licenses(id) ON DELETE CASCADE,
            company_id INTEGER REFERENCES companies(id) ON DELETE SET NULL,
            client_id INTEGER REFERENCES companies(id) ON DELETE SET NULL,
            project_id INTEGER REFERENCES team_projects(id) ON DELETE SET NULL,
            task_code VARCHAR(80),
            title VARCHAR(255) NOT NULL,
            name VARCHAR(255),
            description TEXT,
            assignee_id INTEGER REFERENCES global_users(id) ON DELETE SET NULL,
            stage VARCHAR(40),
            status VARCHAR(40) NOT NULL DEFAULT 'todo',
            priority VARCHAR(40) NOT NULL DEFAULT 'medium',
            due_date DATE,
            target_date DATE,
            start_date DATE,
            completed_at TIMESTAMPTZ,
            approved_at TIMESTAMPTZ,
            category VARCHAR(120),
            section VARCHAR(120),
            estimated_hours DOUBLE PRECISION,
            actual_hours DOUBLE PRECISION,
            completion_percentage INTEGER NOT NULL DEFAULT 0,
            tags JSONB NOT NULL DEFAULT '[]'::jsonb,
            external_id VARCHAR(120),
            notes TEXT,
            task_type VARCHAR(40) NOT NULL DEFAULT 'task',
            approval_status VARCHAR(40) NOT NULL DEFAULT 'not_required',
            recurrence_rule VARCHAR(120),
            assignee_name VARCHAR(255),
            attachments_json JSONB NOT NULL DEFAULT '[]'::jsonb,
            created_by INTEGER REFERENCES global_users(id) ON DELETE SET NULL,
            updated_by INTEGER REFERENCES global_users(id) ON DELETE SET NULL,
            created_at TIMESTAMPTZ DEFAULT NOW(),
            updated_at TIMESTAMPTZ DEFAULT NOW(),
            archived_at TIMESTAMPTZ,
            deleted_at TIMESTAMPTZ
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS team_task_project_links (
            id SERIAL PRIMARY KEY,
            task_id INTEGER NOT NULL REFERENCES team_tasks(id) ON DELETE CASCADE,
            project_id INTEGER NOT NULL REFERENCES team_projects(id) ON DELETE CASCADE,
            created_at TIMESTAMPTZ DEFAULT NOW()
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS team_task_collaborators (
            id SERIAL PRIMARY KEY,
            task_id INTEGER NOT NULL REFERENCES team_tasks(id) ON DELETE CASCADE,
            user_id INTEGER NOT NULL REFERENCES global_users(id) ON DELETE CASCADE,
            created_at TIMESTAMPTZ DEFAULT NOW()
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS team_approvals (
            id SERIAL PRIMARY KEY,
            workspace_id INTEGER NOT NULL REFERENCES workspace_licenses(id) ON DELETE CASCADE,
            company_id INTEGER REFERENCES companies(id) ON DELETE SET NULL,
            task_id INTEGER REFERENCES team_tasks(id) ON DELETE SET NULL,
            project_id INTEGER REFERENCES team_projects(id) ON DELETE SET NULL,
            client_id INTEGER REFERENCES team_clients(id) ON DELETE SET NULL,
            requester_id INTEGER REFERENCES global_users(id) ON DELETE SET NULL,
            approver_id INTEGER REFERENCES global_users(id) ON DELETE SET NULL,
            approval_type VARCHAR(80),
            status VARCHAR(40) NOT NULL DEFAULT 'pending',
            reason TEXT,
            rejection_reason TEXT,
            review_notes TEXT,
            reviewed_by INTEGER REFERENCES global_users(id) ON DELETE SET NULL,
            reviewed_at TIMESTAMPTZ,
            escalation_deadline TIMESTAMPTZ,
            created_at TIMESTAMPTZ DEFAULT NOW(),
            updated_at TIMESTAMPTZ DEFAULT NOW()
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS team_approval_audit_logs (
            id SERIAL PRIMARY KEY,
            approval_id INTEGER NOT NULL REFERENCES team_approvals(id) ON DELETE CASCADE,
            action VARCHAR(80) NOT NULL,
            old_status VARCHAR(40),
            new_status VARCHAR(40),
            performed_by INTEGER REFERENCES global_users(id) ON DELETE SET NULL,
            comments TEXT,
            created_at TIMESTAMPTZ DEFAULT NOW()
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS team_activity_logs (
            id SERIAL PRIMARY KEY,
            workspace_id INTEGER NOT NULL REFERENCES workspace_licenses(id) ON DELETE CASCADE,
            company_id INTEGER REFERENCES companies(id) ON DELETE SET NULL,
            project_id INTEGER REFERENCES team_projects(id) ON DELETE SET NULL,
            task_id INTEGER REFERENCES team_tasks(id) ON DELETE SET NULL,
            client_id INTEGER REFERENCES companies(id) ON DELETE SET NULL,
            user_id INTEGER REFERENCES global_users(id) ON DELETE SET NULL,
            feature_key VARCHAR(80),
            action VARCHAR(80) NOT NULL,
            module VARCHAR(80),
            detail TEXT,
            description TEXT,
            metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
            actor_name VARCHAR(255),
            created_at TIMESTAMPTZ DEFAULT NOW()
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS team_notifications (
            id SERIAL PRIMARY KEY,
            workspace_id INTEGER NOT NULL REFERENCES workspace_licenses(id) ON DELETE CASCADE,
            company_id INTEGER REFERENCES companies(id) ON DELETE SET NULL,
            client_id INTEGER REFERENCES companies(id) ON DELETE SET NULL,
            user_id INTEGER REFERENCES global_users(id) ON DELETE SET NULL,
            title VARCHAR(255) NOT NULL,
            message TEXT NOT NULL,
            category VARCHAR(80) NOT NULL DEFAULT 'info',
            type VARCHAR(80),
            action_url VARCHAR(255),
            is_read BOOLEAN NOT NULL DEFAULT FALSE,
            metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
            created_at TIMESTAMPTZ DEFAULT NOW(),
            read_at TIMESTAMPTZ
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS team_recurring_series (
            id SERIAL PRIMARY KEY,
            workspace_id INTEGER NOT NULL REFERENCES workspace_licenses(id) ON DELETE CASCADE,
            company_id INTEGER REFERENCES companies(id) ON DELETE SET NULL,
            project_id INTEGER REFERENCES team_projects(id) ON DELETE SET NULL,
            client_id INTEGER REFERENCES team_clients(id) ON DELETE SET NULL,
            title VARCHAR(255) NOT NULL,
            description TEXT,
            recurrence_rule JSONB NOT NULL DEFAULT '{}'::jsonb,
            start_date DATE,
            end_date DATE,
            timezone VARCHAR(80),
            assignment_strategy VARCHAR(40) NOT NULL DEFAULT 'fixed',
            default_assignee_id INTEGER REFERENCES global_users(id) ON DELETE SET NULL,
            rotation_members JSONB NOT NULL DEFAULT '[]'::jsonb,
            task_template JSONB NOT NULL DEFAULT '{}'::jsonb,
            status VARCHAR(40) NOT NULL DEFAULT 'active',
            created_by INTEGER REFERENCES global_users(id) ON DELETE SET NULL,
            updated_by INTEGER REFERENCES global_users(id) ON DELETE SET NULL,
            created_at TIMESTAMPTZ DEFAULT NOW(),
            updated_at TIMESTAMPTZ DEFAULT NOW(),
            deleted_at TIMESTAMPTZ
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS team_recurring_exceptions (
            id SERIAL PRIMARY KEY,
            series_id INTEGER NOT NULL REFERENCES team_recurring_series(id) ON DELETE CASCADE,
            original_date DATE NOT NULL,
            exception_type VARCHAR(40) NOT NULL,
            new_date DATE,
            reason TEXT,
            created_by INTEGER REFERENCES global_users(id) ON DELETE SET NULL,
            created_at TIMESTAMPTZ DEFAULT NOW()
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS team_checklist_items (
            id SERIAL PRIMARY KEY,
            workspace_id INTEGER NOT NULL REFERENCES workspace_licenses(id) ON DELETE CASCADE,
            company_id INTEGER REFERENCES companies(id) ON DELETE SET NULL,
            client_id INTEGER REFERENCES team_clients(id) ON DELETE SET NULL,
            title VARCHAR(255) NOT NULL,
            description TEXT,
            category VARCHAR(120),
            frequency VARCHAR(40) NOT NULL DEFAULT 'monthly',
            effective_from DATE,
            effective_to DATE,
            completion_rule VARCHAR(40) NOT NULL DEFAULT 'all',
            remarks_required BOOLEAN NOT NULL DEFAULT FALSE,
            schedule_options JSONB NOT NULL DEFAULT '{}'::jsonb,
            custom_fields JSONB NOT NULL DEFAULT '{}'::jsonb,
            status VARCHAR(40) NOT NULL DEFAULT 'active',
            created_by INTEGER REFERENCES global_users(id) ON DELETE SET NULL,
            updated_by INTEGER REFERENCES global_users(id) ON DELETE SET NULL,
            created_at TIMESTAMPTZ DEFAULT NOW(),
            updated_at TIMESTAMPTZ DEFAULT NOW(),
            deleted_at TIMESTAMPTZ
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS team_checklist_assignments (
            id SERIAL PRIMARY KEY,
            checklist_item_id INTEGER NOT NULL REFERENCES team_checklist_items(id) ON DELETE CASCADE,
            user_id INTEGER NOT NULL REFERENCES global_users(id) ON DELETE CASCADE,
            assignment_role VARCHAR(40) NOT NULL DEFAULT 'primary',
            assigned_from DATE,
            assigned_to DATE,
            created_at TIMESTAMPTZ DEFAULT NOW()
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS team_checklist_occurrences (
            id SERIAL PRIMARY KEY,
            checklist_item_id INTEGER NOT NULL REFERENCES team_checklist_items(id) ON DELETE CASCADE,
            client_id INTEGER REFERENCES team_clients(id) ON DELETE SET NULL,
            occurrence_date DATE NOT NULL,
            period_start_date DATE,
            period_end_date DATE,
            status VARCHAR(40) NOT NULL DEFAULT 'pending',
            confirmed_by INTEGER REFERENCES global_users(id) ON DELETE SET NULL,
            confirmed_at TIMESTAMPTZ,
            remarks TEXT,
            custom_field_values JSONB NOT NULL DEFAULT '{}'::jsonb,
            is_late_confirm BOOLEAN NOT NULL DEFAULT FALSE,
            late_confirm_reason TEXT,
            created_at TIMESTAMPTZ DEFAULT NOW(),
            updated_at TIMESTAMPTZ DEFAULT NOW()
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS team_checklist_holidays (
            id SERIAL PRIMARY KEY,
            workspace_id INTEGER NOT NULL REFERENCES workspace_licenses(id) ON DELETE CASCADE,
            company_id INTEGER REFERENCES companies(id) ON DELETE SET NULL,
            client_id INTEGER REFERENCES team_clients(id) ON DELETE SET NULL,
            holiday_date DATE NOT NULL,
            holiday_name VARCHAR(255) NOT NULL,
            description TEXT,
            is_weekend_exemption BOOLEAN NOT NULL DEFAULT FALSE,
            created_by INTEGER REFERENCES global_users(id) ON DELETE SET NULL,
            created_at TIMESTAMPTZ DEFAULT NOW()
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS team_chat_threads (
            id SERIAL PRIMARY KEY,
            workspace_id INTEGER NOT NULL REFERENCES workspace_licenses(id) ON DELETE CASCADE,
            company_id INTEGER REFERENCES companies(id) ON DELETE SET NULL,
            thread_type VARCHAR(40) NOT NULL DEFAULT 'group',
            name VARCHAR(255),
            created_by INTEGER REFERENCES global_users(id) ON DELETE SET NULL,
            created_at TIMESTAMPTZ DEFAULT NOW(),
            updated_at TIMESTAMPTZ DEFAULT NOW()
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS team_chat_messages (
            id SERIAL PRIMARY KEY,
            workspace_id INTEGER NOT NULL REFERENCES workspace_licenses(id) ON DELETE CASCADE,
            company_id INTEGER REFERENCES companies(id) ON DELETE SET NULL,
            client_id INTEGER REFERENCES companies(id) ON DELETE SET NULL,
            thread_id INTEGER REFERENCES team_chat_threads(id) ON DELETE SET NULL,
            sender_id INTEGER REFERENCES global_users(id) ON DELETE SET NULL,
            author_name VARCHAR(255) NOT NULL,
            message TEXT NOT NULL,
            content TEXT,
            mentions JSONB NOT NULL DEFAULT '[]'::jsonb,
            created_at TIMESTAMPTZ DEFAULT NOW(),
            updated_at TIMESTAMPTZ DEFAULT NOW(),
            deleted_at TIMESTAMPTZ
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS team_chat_thread_members (
            id SERIAL PRIMARY KEY,
            thread_id INTEGER NOT NULL REFERENCES team_chat_threads(id) ON DELETE CASCADE,
            user_id INTEGER NOT NULL REFERENCES global_users(id) ON DELETE CASCADE,
            role VARCHAR(40) NOT NULL DEFAULT 'member',
            last_read_message_id INTEGER REFERENCES team_chat_messages(id) ON DELETE SET NULL,
            joined_at TIMESTAMPTZ DEFAULT NOW()
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS team_attachments (
            id SERIAL PRIMARY KEY,
            workspace_id INTEGER NOT NULL REFERENCES workspace_licenses(id) ON DELETE CASCADE,
            company_id INTEGER REFERENCES companies(id) ON DELETE SET NULL,
            entity_type VARCHAR(80) NOT NULL,
            entity_id INTEGER NOT NULL,
            original_file_name VARCHAR(255) NOT NULL,
            stored_file_name VARCHAR(255) NOT NULL,
            file_path TEXT NOT NULL,
            mime_type VARCHAR(120),
            file_size BIGINT,
            uploaded_by INTEGER REFERENCES global_users(id) ON DELETE SET NULL,
            description TEXT,
            created_at TIMESTAMPTZ DEFAULT NOW(),
            deleted_at TIMESTAMPTZ
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS team_share_links (
            id SERIAL PRIMARY KEY,
            workspace_id INTEGER NOT NULL REFERENCES workspace_licenses(id) ON DELETE CASCADE,
            company_id INTEGER REFERENCES companies(id) ON DELETE SET NULL,
            client_id INTEGER REFERENCES companies(id) ON DELETE SET NULL,
            feature_key VARCHAR(80),
            label VARCHAR(255),
            target_path VARCHAR(255),
            token VARCHAR(120) NOT NULL UNIQUE,
            status VARCHAR(40) NOT NULL DEFAULT 'active',
            slug VARCHAR(120),
            name VARCHAR(255),
            task_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
            allowed_columns JSONB NOT NULL DEFAULT '[]'::jsonb,
            protection VARCHAR(40) NOT NULL DEFAULT 'open',
            password_hash VARCHAR(255),
            expires_at TIMESTAMPTZ,
            revoked_at TIMESTAMPTZ,
            created_by VARCHAR(255),
            view_count INTEGER NOT NULL DEFAULT 0,
            last_accessed_at TIMESTAMPTZ,
            unlock_attempts INTEGER NOT NULL DEFAULT 0,
            created_at TIMESTAMPTZ DEFAULT NOW(),
            updated_at TIMESTAMPTZ DEFAULT NOW()
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS team_saved_views (
            id SERIAL PRIMARY KEY,
            workspace_id INTEGER NOT NULL REFERENCES workspace_licenses(id) ON DELETE CASCADE,
            company_id INTEGER REFERENCES companies(id) ON DELETE SET NULL,
            client_id INTEGER REFERENCES companies(id) ON DELETE SET NULL,
            feature_key VARCHAR(80),
            name VARCHAR(255),
            filters_json JSONB NOT NULL DEFAULT '{}'::jsonb,
            created_by VARCHAR(255),
            user_id INTEGER REFERENCES global_users(id) ON DELETE SET NULL,
            view_name VARCHAR(255),
            module VARCHAR(80),
            filters JSONB NOT NULL DEFAULT '{}'::jsonb,
            sorting JSONB NOT NULL DEFAULT '{}'::jsonb,
            grouping JSONB NOT NULL DEFAULT '{}'::jsonb,
            columns JSONB NOT NULL DEFAULT '[]'::jsonb,
            is_default BOOLEAN NOT NULL DEFAULT FALSE,
            created_at TIMESTAMPTZ DEFAULT NOW(),
            updated_at TIMESTAMPTZ DEFAULT NOW()
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS team_project_settings (
            id SERIAL PRIMARY KEY,
            project_id INTEGER NOT NULL REFERENCES team_projects(id) ON DELETE CASCADE,
            admins_can_approve BOOLEAN NOT NULL DEFAULT TRUE,
            only_owner_approves BOOLEAN NOT NULL DEFAULT FALSE,
            members_can_create_tasks BOOLEAN NOT NULL DEFAULT TRUE,
            require_rejection_reason BOOLEAN NOT NULL DEFAULT FALSE,
            allow_multi_project_links BOOLEAN NOT NULL DEFAULT FALSE,
            auto_approve_owner_tasks BOOLEAN NOT NULL DEFAULT FALSE,
            auto_approve_admin_tasks BOOLEAN NOT NULL DEFAULT FALSE,
            approval_tagged_member_id INTEGER REFERENCES global_users(id) ON DELETE SET NULL,
            escalation_enabled BOOLEAN NOT NULL DEFAULT FALSE,
            escalation_hours INTEGER,
            reminder_interval_hours INTEGER,
            created_at TIMESTAMPTZ DEFAULT NOW(),
            updated_at TIMESTAMPTZ DEFAULT NOW()
        )
        """,
    ]

    additive_columns = {
        "team_projects": [
            "company_id INTEGER REFERENCES companies(id) ON DELETE SET NULL",
            "primary_client_id INTEGER REFERENCES team_clients(id) ON DELETE SET NULL",
            "project_code VARCHAR(80)",
            "project_name VARCHAR(255)",
            "icon VARCHAR(80)",
            "color VARCHAR(40)",
            "owner_user_id INTEGER REFERENCES global_users(id) ON DELETE SET NULL",
            "start_date DATE",
            "target_date DATE",
            "settings_json JSONB NOT NULL DEFAULT '{}'::jsonb",
            "updated_by INTEGER REFERENCES global_users(id) ON DELETE SET NULL",
            "archived_at TIMESTAMPTZ",
            "deleted_at TIMESTAMPTZ",
        ],
        "team_tasks": [
            "company_id INTEGER REFERENCES companies(id) ON DELETE SET NULL",
            "task_code VARCHAR(80)",
            "name VARCHAR(255)",
            "assignee_id INTEGER REFERENCES global_users(id) ON DELETE SET NULL",
            "stage VARCHAR(40)",
            "target_date DATE",
            "start_date DATE",
            "completed_at TIMESTAMPTZ",
            "approved_at TIMESTAMPTZ",
            "category VARCHAR(120)",
            "section VARCHAR(120)",
            "estimated_hours DOUBLE PRECISION",
            "actual_hours DOUBLE PRECISION",
            "completion_percentage INTEGER NOT NULL DEFAULT 0",
            "tags JSONB NOT NULL DEFAULT '[]'::jsonb",
            "external_id VARCHAR(120)",
            "notes TEXT",
            "updated_by INTEGER REFERENCES global_users(id) ON DELETE SET NULL",
            "archived_at TIMESTAMPTZ",
            "deleted_at TIMESTAMPTZ",
        ],
        "team_activity_logs": [
            "company_id INTEGER REFERENCES companies(id) ON DELETE SET NULL",
            "project_id INTEGER REFERENCES team_projects(id) ON DELETE SET NULL",
            "task_id INTEGER REFERENCES team_tasks(id) ON DELETE SET NULL",
            "user_id INTEGER REFERENCES global_users(id) ON DELETE SET NULL",
            "module VARCHAR(80)",
            "description TEXT",
            "metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb",
        ],
        "team_chat_messages": [
            "company_id INTEGER REFERENCES companies(id) ON DELETE SET NULL",
            "thread_id INTEGER REFERENCES team_chat_threads(id) ON DELETE SET NULL",
            "sender_id INTEGER REFERENCES global_users(id) ON DELETE SET NULL",
            "content TEXT",
            "mentions JSONB NOT NULL DEFAULT '[]'::jsonb",
            "updated_at TIMESTAMPTZ DEFAULT NOW()",
            "deleted_at TIMESTAMPTZ",
        ],
        "team_notifications": [
            "company_id INTEGER REFERENCES companies(id) ON DELETE SET NULL",
            "user_id INTEGER REFERENCES global_users(id) ON DELETE SET NULL",
            "type VARCHAR(80)",
            "action_url VARCHAR(255)",
            "metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb",
            "read_at TIMESTAMPTZ",
        ],
        "team_saved_views": [
            "company_id INTEGER REFERENCES companies(id) ON DELETE SET NULL",
            "user_id INTEGER REFERENCES global_users(id) ON DELETE SET NULL",
            "view_name VARCHAR(255)",
            "module VARCHAR(80)",
            "filters JSONB NOT NULL DEFAULT '{}'::jsonb",
            "sorting JSONB NOT NULL DEFAULT '{}'::jsonb",
            "grouping JSONB NOT NULL DEFAULT '{}'::jsonb",
            "columns JSONB NOT NULL DEFAULT '[]'::jsonb",
            "is_default BOOLEAN NOT NULL DEFAULT FALSE",
            "updated_at TIMESTAMPTZ DEFAULT NOW()",
        ],
        "team_share_links": [
            "company_id INTEGER REFERENCES companies(id) ON DELETE SET NULL",
            "slug VARCHAR(120)",
            "name VARCHAR(255)",
            "task_ids JSONB NOT NULL DEFAULT '[]'::jsonb",
            "allowed_columns JSONB NOT NULL DEFAULT '[]'::jsonb",
            "protection VARCHAR(40) NOT NULL DEFAULT 'open'",
            "password_hash VARCHAR(255)",
            "expires_at TIMESTAMPTZ",
            "revoked_at TIMESTAMPTZ",
            "view_count INTEGER NOT NULL DEFAULT 0",
            "last_accessed_at TIMESTAMPTZ",
            "unlock_attempts INTEGER NOT NULL DEFAULT 0",
            "updated_at TIMESTAMPTZ DEFAULT NOW()",
        ],
    }
    for table_name, columns in additive_columns.items():
        for definition in columns:
            statements.append(f"ALTER TABLE {table_name} ADD COLUMN IF NOT EXISTS {definition}")

    statements.extend(
        [
            "CREATE INDEX IF NOT EXISTS ix_team_clients_workspace_id ON team_clients (workspace_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_clients_company_id ON team_clients (company_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_clients_client_code ON team_clients (client_code)",
            "CREATE INDEX IF NOT EXISTS ix_team_clients_owner_user_id ON team_clients (owner_user_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_clients_status ON team_clients (status)",
            "CREATE INDEX IF NOT EXISTS ix_team_clients_workspace_status_updated ON team_clients (workspace_id, status, updated_at DESC)",
            "CREATE INDEX IF NOT EXISTS ix_team_clients_workspace_deleted_updated ON team_clients (workspace_id, deleted_at, updated_at DESC)",
            "CREATE INDEX IF NOT EXISTS ix_team_projects_workspace_id ON team_projects (workspace_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_projects_company_id ON team_projects (company_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_projects_client_id ON team_projects (client_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_projects_primary_client_id ON team_projects (primary_client_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_projects_project_code ON team_projects (project_code)",
            "CREATE INDEX IF NOT EXISTS ix_team_projects_owner_user_id ON team_projects (owner_user_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_projects_due_date ON team_projects (due_date)",
            "CREATE INDEX IF NOT EXISTS ix_team_projects_target_date ON team_projects (target_date)",
            "CREATE INDEX IF NOT EXISTS ix_team_projects_status ON team_projects (status)",
            "CREATE INDEX IF NOT EXISTS ix_team_projects_workspace_client_updated ON team_projects (workspace_id, client_id, updated_at DESC)",
            "CREATE INDEX IF NOT EXISTS ix_team_projects_workspace_status_updated ON team_projects (workspace_id, status, updated_at DESC)",
            "CREATE INDEX IF NOT EXISTS ix_team_projects_workspace_owner_updated ON team_projects (workspace_id, owner_user_id, updated_at DESC)",
            "CREATE INDEX IF NOT EXISTS ix_team_project_clients_project_id ON team_project_clients (project_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_project_clients_client_id ON team_project_clients (client_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_project_clients_is_primary ON team_project_clients (is_primary)",
            "CREATE INDEX IF NOT EXISTS ix_team_project_members_project_id ON team_project_members (project_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_project_members_user_id ON team_project_members (user_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_project_members_role ON team_project_members (role)",
            "CREATE INDEX IF NOT EXISTS ix_team_tasks_workspace_id ON team_tasks (workspace_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_tasks_company_id ON team_tasks (company_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_tasks_client_id ON team_tasks (client_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_tasks_project_id ON team_tasks (project_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_tasks_task_code ON team_tasks (task_code)",
            "CREATE INDEX IF NOT EXISTS ix_team_tasks_assignee_id ON team_tasks (assignee_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_tasks_due_date ON team_tasks (due_date)",
            "CREATE INDEX IF NOT EXISTS ix_team_tasks_target_date ON team_tasks (target_date)",
            "CREATE INDEX IF NOT EXISTS ix_team_tasks_status ON team_tasks (status)",
            "CREATE INDEX IF NOT EXISTS ix_team_tasks_stage ON team_tasks (stage)",
            "CREATE INDEX IF NOT EXISTS ix_team_tasks_priority ON team_tasks (priority)",
            "CREATE INDEX IF NOT EXISTS ix_team_tasks_workspace_client_updated ON team_tasks (workspace_id, client_id, updated_at DESC)",
            "CREATE INDEX IF NOT EXISTS ix_team_tasks_workspace_project_updated ON team_tasks (workspace_id, project_id, updated_at DESC)",
            "CREATE INDEX IF NOT EXISTS ix_team_tasks_workspace_assignee_updated ON team_tasks (workspace_id, assignee_id, updated_at DESC)",
            "CREATE INDEX IF NOT EXISTS ix_team_tasks_workspace_status_due ON team_tasks (workspace_id, status, due_date)",
            "CREATE INDEX IF NOT EXISTS ix_team_tasks_workspace_stage_updated ON team_tasks (workspace_id, stage, updated_at DESC)",
            "CREATE INDEX IF NOT EXISTS ix_team_tasks_workspace_priority_updated ON team_tasks (workspace_id, priority, updated_at DESC)",
            "CREATE INDEX IF NOT EXISTS ix_team_tasks_workspace_due_date_id ON team_tasks (workspace_id, due_date, id)",
            "CREATE INDEX IF NOT EXISTS ix_team_tasks_workspace_target_date_id ON team_tasks (workspace_id, target_date, id)",
            "CREATE INDEX IF NOT EXISTS ix_team_tasks_workspace_created_at ON team_tasks (workspace_id, created_at DESC)",
            "CREATE INDEX IF NOT EXISTS ix_team_task_project_links_task_id ON team_task_project_links (task_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_task_project_links_project_id ON team_task_project_links (project_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_task_collaborators_task_id ON team_task_collaborators (task_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_task_collaborators_user_id ON team_task_collaborators (user_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_approvals_workspace_id ON team_approvals (workspace_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_approvals_company_id ON team_approvals (company_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_approvals_task_id ON team_approvals (task_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_approvals_project_id ON team_approvals (project_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_approvals_client_id ON team_approvals (client_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_approvals_approver_id ON team_approvals (approver_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_approvals_status ON team_approvals (status)",
            "CREATE INDEX IF NOT EXISTS ix_team_approvals_workspace_status_updated ON team_approvals (workspace_id, status, updated_at DESC)",
            "CREATE INDEX IF NOT EXISTS ix_team_approvals_workspace_project_updated ON team_approvals (workspace_id, project_id, updated_at DESC)",
            "CREATE INDEX IF NOT EXISTS ix_team_approvals_workspace_approver_updated ON team_approvals (workspace_id, approver_id, updated_at DESC)",
            "CREATE INDEX IF NOT EXISTS ix_team_approvals_workspace_created_at ON team_approvals (workspace_id, created_at DESC)",
            "CREATE INDEX IF NOT EXISTS ix_team_approval_audit_logs_approval_id ON team_approval_audit_logs (approval_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_approval_audit_logs_action ON team_approval_audit_logs (action)",
            "CREATE INDEX IF NOT EXISTS ix_team_activity_logs_workspace_id ON team_activity_logs (workspace_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_activity_logs_company_id ON team_activity_logs (company_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_activity_logs_project_id ON team_activity_logs (project_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_activity_logs_task_id ON team_activity_logs (task_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_activity_logs_client_id ON team_activity_logs (client_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_activity_logs_user_id ON team_activity_logs (user_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_activity_logs_module ON team_activity_logs (module)",
            "CREATE INDEX IF NOT EXISTS ix_team_activity_logs_action ON team_activity_logs (action)",
            "CREATE INDEX IF NOT EXISTS ix_team_activity_logs_workspace_created ON team_activity_logs (workspace_id, created_at DESC)",
            "CREATE INDEX IF NOT EXISTS ix_team_activity_logs_workspace_module_created ON team_activity_logs (workspace_id, module, created_at DESC)",
            "CREATE INDEX IF NOT EXISTS ix_team_activity_logs_workspace_client_created ON team_activity_logs (workspace_id, client_id, created_at DESC)",
            "CREATE INDEX IF NOT EXISTS ix_team_notifications_workspace_id ON team_notifications (workspace_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_notifications_company_id ON team_notifications (company_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_notifications_client_id ON team_notifications (client_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_notifications_user_id ON team_notifications (user_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_notifications_type ON team_notifications (type)",
            "CREATE INDEX IF NOT EXISTS ix_team_notifications_is_read ON team_notifications (is_read)",
            "CREATE INDEX IF NOT EXISTS ix_team_notifications_workspace_user_read_created ON team_notifications (workspace_id, user_id, is_read, created_at DESC)",
            "CREATE INDEX IF NOT EXISTS ix_team_notifications_workspace_client_created ON team_notifications (workspace_id, client_id, created_at DESC)",
            "CREATE INDEX IF NOT EXISTS ix_team_recurring_series_workspace_id ON team_recurring_series (workspace_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_recurring_series_company_id ON team_recurring_series (company_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_recurring_series_project_id ON team_recurring_series (project_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_recurring_series_client_id ON team_recurring_series (client_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_recurring_series_default_assignee_id ON team_recurring_series (default_assignee_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_recurring_series_status ON team_recurring_series (status)",
            "CREATE INDEX IF NOT EXISTS ix_team_recurring_series_workspace_status_updated ON team_recurring_series (workspace_id, status, updated_at DESC)",
            "CREATE INDEX IF NOT EXISTS ix_team_recurring_series_workspace_client_updated ON team_recurring_series (workspace_id, client_id, updated_at DESC)",
            "CREATE INDEX IF NOT EXISTS ix_team_recurring_exceptions_series_id ON team_recurring_exceptions (series_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_recurring_exceptions_original_date ON team_recurring_exceptions (original_date)",
            "CREATE INDEX IF NOT EXISTS ix_team_recurring_exceptions_new_date ON team_recurring_exceptions (new_date)",
            "CREATE INDEX IF NOT EXISTS ix_team_checklist_items_workspace_id ON team_checklist_items (workspace_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_checklist_items_company_id ON team_checklist_items (company_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_checklist_items_client_id ON team_checklist_items (client_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_checklist_items_frequency ON team_checklist_items (frequency)",
            "CREATE INDEX IF NOT EXISTS ix_team_checklist_items_status ON team_checklist_items (status)",
            "CREATE INDEX IF NOT EXISTS ix_team_checklist_assignments_checklist_item_id ON team_checklist_assignments (checklist_item_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_checklist_assignments_user_id ON team_checklist_assignments (user_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_checklist_occurrences_checklist_item_id ON team_checklist_occurrences (checklist_item_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_checklist_occurrences_client_id ON team_checklist_occurrences (client_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_checklist_occurrences_occurrence_date ON team_checklist_occurrences (occurrence_date)",
            "CREATE INDEX IF NOT EXISTS ix_team_checklist_occurrences_status ON team_checklist_occurrences (status)",
            "CREATE INDEX IF NOT EXISTS ix_team_checklist_occurrences_client_date_status ON team_checklist_occurrences (client_id, occurrence_date, status)",
            "CREATE INDEX IF NOT EXISTS ix_team_checklist_occurrences_item_date ON team_checklist_occurrences (checklist_item_id, occurrence_date)",
            "CREATE INDEX IF NOT EXISTS ix_team_checklist_holidays_workspace_id ON team_checklist_holidays (workspace_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_checklist_holidays_company_id ON team_checklist_holidays (company_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_checklist_holidays_client_id ON team_checklist_holidays (client_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_checklist_holidays_holiday_date ON team_checklist_holidays (holiday_date)",
            "CREATE INDEX IF NOT EXISTS ix_team_chat_threads_workspace_id ON team_chat_threads (workspace_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_chat_threads_company_id ON team_chat_threads (company_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_chat_threads_thread_type ON team_chat_threads (thread_type)",
            "CREATE INDEX IF NOT EXISTS ix_team_chat_messages_workspace_id ON team_chat_messages (workspace_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_chat_messages_company_id ON team_chat_messages (company_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_chat_messages_client_id ON team_chat_messages (client_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_chat_messages_thread_id ON team_chat_messages (thread_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_chat_messages_sender_id ON team_chat_messages (sender_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_chat_threads_workspace_updated ON team_chat_threads (workspace_id, updated_at DESC)",
            "CREATE INDEX IF NOT EXISTS ix_team_chat_messages_thread_created_id ON team_chat_messages (thread_id, created_at DESC, id DESC)",
            "CREATE INDEX IF NOT EXISTS ix_team_chat_messages_workspace_thread_created ON team_chat_messages (workspace_id, thread_id, created_at DESC)",
            "CREATE INDEX IF NOT EXISTS ix_team_chat_thread_members_thread_id ON team_chat_thread_members (thread_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_chat_thread_members_user_id ON team_chat_thread_members (user_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_chat_thread_members_user_thread ON team_chat_thread_members (user_id, thread_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_attachments_workspace_id ON team_attachments (workspace_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_attachments_company_id ON team_attachments (company_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_attachments_entity_type ON team_attachments (entity_type)",
            "CREATE INDEX IF NOT EXISTS ix_team_attachments_entity_id ON team_attachments (entity_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_attachments_uploaded_by ON team_attachments (uploaded_by)",
            "CREATE INDEX IF NOT EXISTS ix_team_attachments_workspace_entity_created ON team_attachments (workspace_id, entity_type, entity_id, created_at DESC)",
            "CREATE INDEX IF NOT EXISTS ix_team_share_links_workspace_id ON team_share_links (workspace_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_share_links_company_id ON team_share_links (company_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_share_links_client_id ON team_share_links (client_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_share_links_slug ON team_share_links (slug)",
            "CREATE INDEX IF NOT EXISTS ix_team_share_links_status ON team_share_links (status)",
            "CREATE INDEX IF NOT EXISTS ix_team_share_links_workspace_client_created ON team_share_links (workspace_id, client_id, created_at DESC)",
            "CREATE INDEX IF NOT EXISTS ix_team_share_links_workspace_created_by_created ON team_share_links (workspace_id, created_by, created_at DESC)",
            "CREATE INDEX IF NOT EXISTS ix_team_saved_views_workspace_id ON team_saved_views (workspace_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_saved_views_company_id ON team_saved_views (company_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_saved_views_client_id ON team_saved_views (client_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_saved_views_user_id ON team_saved_views (user_id)",
            "CREATE INDEX IF NOT EXISTS ix_team_saved_views_module ON team_saved_views (module)",
            "CREATE INDEX IF NOT EXISTS ix_team_saved_views_is_default ON team_saved_views (is_default)",
            "CREATE INDEX IF NOT EXISTS ix_team_project_settings_project_id ON team_project_settings (project_id)",
        ]
    )
    return statements


@app.on_event("startup")
def apply_schema_migrations() -> None:
    """Add new columns to existing tables without breaking running instances."""
    if not settings.STARTUP_SCHEMA_MIGRATIONS_ENABLED:
        logging.getLogger(__name__).info("Schema migrations on startup are disabled by configuration.")
        return

    max_budget_seconds = max(0, int(settings.STARTUP_SCHEMA_MIGRATIONS_MAX_SECONDS))
    deadline = time.monotonic() + max_budget_seconds if max_budget_seconds > 0 else 0.0
    lock_timeout_cap_ms = max(250, int(settings.STARTUP_SCHEMA_MIGRATIONS_LOCK_TIMEOUT_MS))
    statement_timeout_cap_ms = max(500, int(settings.STARTUP_SCHEMA_MIGRATIONS_STATEMENT_TIMEOUT_MS))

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
        "ALTER TABLE global_users ADD COLUMN IF NOT EXISTS phone VARCHAR(40)",
        "ALTER TABLE global_users ADD COLUMN IF NOT EXISTS full_name VARCHAR(255)",
        "ALTER TABLE global_users ADD COLUMN IF NOT EXISTS role VARCHAR(50) NOT NULL DEFAULT 'ADMIN'",
        "ALTER TABLE global_users ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE",
        "ALTER TABLE global_users ADD COLUMN IF NOT EXISTS password_hash VARCHAR(255)",
        "ALTER TABLE global_users ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMPTZ",
        "ALTER TABLE global_users ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT NOW()",
        "ALTER TABLE global_users ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW()",
        "UPDATE global_users SET full_name = username WHERE full_name IS NULL OR btrim(full_name) = ''",
        "UPDATE global_users SET role = upper(role) WHERE role IS NOT NULL",
        "UPDATE global_users SET role = 'ADMIN' WHERE role IS NULL OR btrim(role) = ''",
        "UPDATE global_users SET is_active = TRUE WHERE is_active IS NULL",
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
        "ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS token_hash VARCHAR(128)",
        "ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ",
        "ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS revoked_at TIMESTAMPTZ",
        "ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT NOW()",
        "ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW()",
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
            target_agent_id VARCHAR(120),
            requested_by_user_id INTEGER REFERENCES global_users(id) ON DELETE SET NULL,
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
        "ALTER TABLE workspace_licenses ADD COLUMN IF NOT EXISTS owner_username VARCHAR(120)",
        "ALTER TABLE workspace_licenses ADD COLUMN IF NOT EXISTS is_active BOOLEAN DEFAULT TRUE",
        "ALTER TABLE workspace_licenses ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT NOW()",
        "ALTER TABLE workspace_licenses ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW()",
        "UPDATE workspace_licenses SET license_name = CONCAT('License ', id::text) WHERE license_name IS NULL OR btrim(license_name) = ''",
        "UPDATE workspace_licenses SET is_active = TRUE WHERE is_active IS NULL",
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
        "ALTER TABLE workspace_user_access ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE",
        "ALTER TABLE workspace_user_access ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT NOW()",
        "ALTER TABLE workspace_user_access ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW()",
        "UPDATE workspace_user_access SET is_active = TRUE WHERE is_active IS NULL",
        """
        CREATE TABLE IF NOT EXISTS admin_financial_years (
            id SERIAL PRIMARY KEY,
            workspace_id INTEGER NOT NULL REFERENCES workspace_licenses(id) ON DELETE CASCADE,
            name VARCHAR(255) NOT NULL,
            fy_year VARCHAR(20) NOT NULL,
            start_date DATE NOT NULL,
            end_date DATE NOT NULL,
            is_active BOOLEAN NOT NULL DEFAULT FALSE,
            created_at TIMESTAMPTZ DEFAULT NOW(),
            updated_at TIMESTAMPTZ DEFAULT NOW()
        )
        """,
        "ALTER TABLE admin_financial_years ADD COLUMN IF NOT EXISTS workspace_id INTEGER REFERENCES workspace_licenses(id) ON DELETE CASCADE",
        "ALTER TABLE admin_financial_years ALTER COLUMN is_active SET DEFAULT FALSE",
        "UPDATE admin_financial_years SET workspace_id = (SELECT id FROM workspace_licenses ORDER BY id LIMIT 1) WHERE workspace_id IS NULL",
        "CREATE INDEX IF NOT EXISTS ix_admin_financial_years_workspace_id ON admin_financial_years (workspace_id)",
        "ALTER TABLE admin_financial_years DROP CONSTRAINT IF EXISTS ix_admin_financial_years_fy_year",
        "DROP INDEX IF EXISTS ix_admin_financial_years_fy_year",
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
        "ALTER TABLE companies ADD COLUMN IF NOT EXISTS pan VARCHAR(15)",
        "ALTER TABLE companies ADD COLUMN IF NOT EXISTS gstin VARCHAR(20)",
        "ALTER TABLE companies ADD COLUMN IF NOT EXISTS branch_name VARCHAR(255)",
        "ALTER TABLE companies ADD COLUMN IF NOT EXISTS notes TEXT",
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
        CREATE TABLE IF NOT EXISTS entity_gstins (
            id SERIAL PRIMARY KEY,
            workspace_id INTEGER REFERENCES workspace_licenses(id) ON DELETE CASCADE,
            entity_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
            gstin VARCHAR(20) NOT NULL,
            pan VARCHAR(15) NOT NULL,
            state_code VARCHAR(2),
            state_name VARCHAR(100),
            registration_type VARCHAR(50),
            gstn_username VARCHAR(150),
            gstn_password_encrypted TEXT,
            whitebooks_base_url VARCHAR(255),
            whitebooks_email VARCHAR(255),
            whitebooks_gstin_override VARCHAR(20),
            whitebooks_client_id VARCHAR(255),
            whitebooks_client_secret_encrypted TEXT,
            whitebooks_gst_username VARCHAR(150),
            whitebooks_ip_address VARCHAR(64),
            whitebooks_txn_encrypted TEXT,
            whitebooks_token_status VARCHAR(30),
            whitebooks_last_gstr2b_request_id VARCHAR(120),
            whitebooks_last_otp_at TIMESTAMPTZ,
            whitebooks_last_auth_at TIMESTAMPTZ,
            whitebooks_last_gstr2b_test_at TIMESTAMPTZ,
            e_invoice_applicable BOOLEAN DEFAULT TRUE,
            is_active BOOLEAN DEFAULT TRUE,
            created_at TIMESTAMPTZ DEFAULT NOW(),
            updated_at TIMESTAMPTZ DEFAULT NOW()
        )
        """,
        "ALTER TABLE entity_gstins ADD COLUMN IF NOT EXISTS workspace_id INTEGER REFERENCES workspace_licenses(id) ON DELETE CASCADE",
        """
        UPDATE entity_gstins eg
        SET workspace_id = c.workspace_id
        FROM companies c
        WHERE eg.entity_id = c.id
          AND c.workspace_id IS NOT NULL
          AND (eg.workspace_id IS NULL OR eg.workspace_id <> c.workspace_id)
        """,
        "ALTER TABLE entity_gstins ADD COLUMN IF NOT EXISTS gstn_username VARCHAR(150)",
        "ALTER TABLE entity_gstins ADD COLUMN IF NOT EXISTS gstn_password_encrypted TEXT",
        "ALTER TABLE entity_gstins ADD COLUMN IF NOT EXISTS whitebooks_base_url VARCHAR(255)",
        "ALTER TABLE entity_gstins ADD COLUMN IF NOT EXISTS whitebooks_email VARCHAR(255)",
        "ALTER TABLE entity_gstins ADD COLUMN IF NOT EXISTS whitebooks_gstin_override VARCHAR(20)",
        "ALTER TABLE entity_gstins ADD COLUMN IF NOT EXISTS whitebooks_client_id VARCHAR(255)",
        "ALTER TABLE entity_gstins ADD COLUMN IF NOT EXISTS whitebooks_client_secret_encrypted TEXT",
        "ALTER TABLE entity_gstins ADD COLUMN IF NOT EXISTS whitebooks_gst_username VARCHAR(150)",
        "ALTER TABLE entity_gstins ADD COLUMN IF NOT EXISTS whitebooks_ip_address VARCHAR(64)",
        "ALTER TABLE entity_gstins ADD COLUMN IF NOT EXISTS whitebooks_txn_encrypted TEXT",
        "ALTER TABLE entity_gstins ADD COLUMN IF NOT EXISTS whitebooks_token_status VARCHAR(30)",
        "ALTER TABLE entity_gstins ADD COLUMN IF NOT EXISTS whitebooks_last_gstr2b_request_id VARCHAR(120)",
        "ALTER TABLE entity_gstins ADD COLUMN IF NOT EXISTS whitebooks_last_otp_at TIMESTAMPTZ",
        "ALTER TABLE entity_gstins ADD COLUMN IF NOT EXISTS whitebooks_last_auth_at TIMESTAMPTZ",
        "ALTER TABLE entity_gstins ADD COLUMN IF NOT EXISTS whitebooks_last_gstr2b_test_at TIMESTAMPTZ",
        "ALTER TABLE entity_gstins ADD COLUMN IF NOT EXISTS e_invoice_applicable BOOLEAN DEFAULT TRUE",
        "ALTER TABLE entity_gstins DROP CONSTRAINT IF EXISTS ux_entity_gstins_gstin_ci",
        "DROP INDEX IF EXISTS ux_entity_gstins_gstin_ci",
        "CREATE INDEX IF NOT EXISTS ix_entity_gstins_gstin_ci ON entity_gstins (lower(gstin))",
        "CREATE UNIQUE INDEX IF NOT EXISTS ux_entity_gstins_workspace_gstin_ci ON entity_gstins (workspace_id, lower(gstin)) WHERE workspace_id IS NOT NULL",
        "CREATE INDEX IF NOT EXISTS ix_entity_gstins_workspace_id ON entity_gstins (workspace_id)",
        "CREATE INDEX IF NOT EXISTS ix_entity_gstins_entity_id ON entity_gstins (entity_id)",
        """
        CREATE TABLE IF NOT EXISTS entity_books (
            id SERIAL PRIMARY KEY,
            entity_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
            book_name VARCHAR(255) NOT NULL,
            source_type VARCHAR(30) NOT NULL DEFAULT 'tally',
            tally_company_name VARCHAR(255),
            tally_host VARCHAR(255) DEFAULT 'localhost',
            tally_port INTEGER DEFAULT 9000,
            zoho_client_id VARCHAR(255),
            zoho_client_secret_encrypted TEXT,
            zoho_refresh_token_encrypted TEXT,
            zoho_accounts_domain VARCHAR(255),
            zoho_api_domain VARCHAR(255),
            zoho_organization_id VARCHAR(80),
            zoho_organization_name VARCHAR(255),
            zoho_token_status VARCHAR(30),
            zoho_last_token_verified_at TIMESTAMPTZ,
            is_primary BOOLEAN DEFAULT FALSE,
            is_active BOOLEAN DEFAULT TRUE,
            notes TEXT,
            created_at TIMESTAMPTZ DEFAULT NOW(),
            updated_at TIMESTAMPTZ DEFAULT NOW()
        )
        """,
        "ALTER TABLE entity_books ADD COLUMN IF NOT EXISTS source_type VARCHAR(30) NOT NULL DEFAULT 'tally'",
        "UPDATE entity_books SET source_type = 'tally' WHERE source_type IS NULL OR btrim(source_type) = ''",
        "ALTER TABLE entity_books ADD COLUMN IF NOT EXISTS zoho_client_id VARCHAR(255)",
        "ALTER TABLE entity_books ADD COLUMN IF NOT EXISTS zoho_client_secret_encrypted TEXT",
        "ALTER TABLE entity_books ADD COLUMN IF NOT EXISTS zoho_refresh_token_encrypted TEXT",
        "ALTER TABLE entity_books ADD COLUMN IF NOT EXISTS zoho_accounts_domain VARCHAR(255)",
        "ALTER TABLE entity_books ADD COLUMN IF NOT EXISTS zoho_api_domain VARCHAR(255)",
        "ALTER TABLE entity_books ADD COLUMN IF NOT EXISTS zoho_organization_id VARCHAR(80)",
        "ALTER TABLE entity_books ADD COLUMN IF NOT EXISTS zoho_organization_name VARCHAR(255)",
        "ALTER TABLE entity_books ADD COLUMN IF NOT EXISTS zoho_token_status VARCHAR(30)",
        "ALTER TABLE entity_books ADD COLUMN IF NOT EXISTS zoho_last_token_verified_at TIMESTAMPTZ",
        "CREATE UNIQUE INDEX IF NOT EXISTS ux_entity_books_entity_book_name_ci ON entity_books (entity_id, lower(book_name))",
        "CREATE INDEX IF NOT EXISTS ix_entity_books_entity_id ON entity_books (entity_id)",
        "ALTER TABLE sync_agent_jobs ADD COLUMN IF NOT EXISTS entity_book_id INTEGER REFERENCES entity_books(id) ON DELETE SET NULL",
        "ALTER TABLE sync_agent_jobs ADD COLUMN IF NOT EXISTS target_agent_id VARCHAR(120)",
        "ALTER TABLE sync_agent_jobs ADD COLUMN IF NOT EXISTS requested_by_user_id INTEGER REFERENCES global_users(id) ON DELETE SET NULL",
        "CREATE INDEX IF NOT EXISTS ix_sync_agent_jobs_entity_book_id ON sync_agent_jobs (entity_book_id)",
        "CREATE INDEX IF NOT EXISTS ix_sync_agent_jobs_target_agent_id ON sync_agent_jobs (target_agent_id)",
        "CREATE INDEX IF NOT EXISTS ix_sync_agent_jobs_requested_by_user_id ON sync_agent_jobs (requested_by_user_id)",
        "ALTER TABLE entity_gstins ADD COLUMN IF NOT EXISTS book_id INTEGER REFERENCES entity_books(id) ON DELETE SET NULL",
        "CREATE INDEX IF NOT EXISTS ix_entity_gstins_book_id ON entity_gstins (book_id)",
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
        "ALTER TABLE sync_runs ADD COLUMN IF NOT EXISTS strategy VARCHAR(30) DEFAULT 'offline_only'",
        "ALTER TABLE sync_runs ALTER COLUMN strategy SET DEFAULT 'offline_only'",
        "ALTER TABLE sync_runs ADD COLUMN IF NOT EXISTS load_mode VARCHAR(30) DEFAULT 'full'",
        "ALTER TABLE sync_runs ALTER COLUMN load_mode SET DEFAULT 'full'",
        "ALTER TABLE sync_runs ADD COLUMN IF NOT EXISTS offline_source_id INTEGER REFERENCES sync_offline_sources(id) ON DELETE SET NULL",
        "ALTER TABLE sync_runs ADD COLUMN IF NOT EXISTS stage VARCHAR(50)",
        "ALTER TABLE sync_runs ADD COLUMN IF NOT EXISTS stage_status VARCHAR(30)",
        "ALTER TABLE sync_runs ADD COLUMN IF NOT EXISTS last_activity_at TIMESTAMPTZ",
        "ALTER TABLE sync_runs ADD COLUMN IF NOT EXISTS fallback_reason TEXT",
        "ALTER TABLE sync_runs ADD COLUMN IF NOT EXISTS checkpoint_token TEXT",
        "ALTER TABLE sync_collector_pairings ADD COLUMN IF NOT EXISTS workspace_id INTEGER REFERENCES workspace_licenses(id) ON DELETE SET NULL",
        "ALTER TABLE sync_agent_registrations ADD COLUMN IF NOT EXISTS workspace_id INTEGER REFERENCES workspace_licenses(id) ON DELETE SET NULL",
        "CREATE INDEX IF NOT EXISTS ix_sync_collector_pairings_workspace_id ON sync_collector_pairings (workspace_id)",
        "CREATE INDEX IF NOT EXISTS ix_sync_agent_registrations_workspace_id ON sync_agent_registrations (workspace_id)",
        "ALTER TABLE browser_automation_agents ADD COLUMN IF NOT EXISTS workspace_id INTEGER REFERENCES workspace_licenses(id) ON DELETE SET NULL",
        "ALTER TABLE browser_automation_agents ADD COLUMN IF NOT EXISTS paired_by_user_id INTEGER REFERENCES global_users(id) ON DELETE SET NULL",
        "CREATE INDEX IF NOT EXISTS ix_browser_automation_agents_workspace_id ON browser_automation_agents (workspace_id)",
        "CREATE INDEX IF NOT EXISTS ix_browser_automation_agents_paired_by_user_id ON browser_automation_agents (paired_by_user_id)",
        """
        UPDATE sync_collector_pairings scp
        SET workspace_id = c.workspace_id
        FROM companies c
        WHERE scp.workspace_id IS NULL
          AND scp.company_id = c.id
          AND c.workspace_id IS NOT NULL
        """,
        """
        UPDATE sync_agent_registrations sar
        SET workspace_id = c.workspace_id
        FROM companies c
        WHERE sar.workspace_id IS NULL
          AND sar.company_id = c.id
          AND c.workspace_id IS NOT NULL
        """,
        "ALTER TABLE companies ADD COLUMN IF NOT EXISTS voucher_type_category_map JSON",
        "ALTER TABLE companies ADD COLUMN IF NOT EXISTS ledger_tax_tag_map JSON",
        "CREATE INDEX IF NOT EXISTS ix_group_company_name ON group_master (company_id, name)",
        "CREATE INDEX IF NOT EXISTS ix_voucher_type_company_name ON voucher_type_master (company_id, name)",
        "CREATE INDEX IF NOT EXISTS ix_godown_company_name ON godown_master (company_id, name)",
        "CREATE INDEX IF NOT EXISTS ix_cost_centre_company_name ON cost_centre_master (company_id, name)",
        "CREATE INDEX IF NOT EXISTS ix_unit_company_symbol ON unit_master (company_id, symbol)",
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
        "CREATE INDEX IF NOT EXISTS ix_svat_company_mode_active_source ON stock_value_adjustment_tags (company_id, mode, is_active, source_signature_hash)",
        """
        CREATE TABLE IF NOT EXISTS stock_value_adjustment_allocations (
            id SERIAL PRIMARY KEY,
            company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
            source_signature_hash VARCHAR(128) NOT NULL,
            source_signature JSON NOT NULL,
            target_signature_hash VARCHAR(128) NOT NULL,
            target_signature JSON NOT NULL,
            allocation_value NUMERIC(18,2) NOT NULL,
            tag_id INTEGER REFERENCES stock_value_adjustment_tags(id) ON DELETE SET NULL,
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
        "CREATE INDEX IF NOT EXISTS ix_sva_company_mode_active_source ON stock_value_adjustment_allocations (company_id, mode, is_active, source_signature_hash)",
        "ALTER TABLE financial_periods ADD COLUMN IF NOT EXISTS financial_basis VARCHAR(40)",
        "UPDATE financial_periods SET financial_basis = 'general_mis_fin' WHERE COALESCE(financial_basis, '') = ''",
        "ALTER TABLE financial_periods ALTER COLUMN financial_basis SET DEFAULT 'general_mis_fin'",
        "ALTER TABLE trial_balances ADD COLUMN IF NOT EXISTS financial_basis VARCHAR(40)",
        "UPDATE trial_balances SET financial_basis = 'general_mis_fin' WHERE COALESCE(financial_basis, '') = ''",
        "ALTER TABLE trial_balances ALTER COLUMN financial_basis SET DEFAULT 'general_mis_fin'",
        "ALTER TABLE period_locks ADD COLUMN IF NOT EXISTS financial_basis VARCHAR(40)",
        "UPDATE period_locks SET financial_basis = 'general_mis_fin' WHERE COALESCE(financial_basis, '') = ''",
        "ALTER TABLE period_locks ALTER COLUMN financial_basis SET DEFAULT 'general_mis_fin'",
        "DROP INDEX IF EXISTS ix_pl_company_period",
        "CREATE UNIQUE INDEX IF NOT EXISTS ix_pl_company_basis_period ON period_locks (company_id, financial_basis, period_year, period_month)",
        """
        CREATE TABLE IF NOT EXISTS retail_mis_structure_order_audit (
            id SERIAL PRIMARY KEY,
            company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
            statement_type VARCHAR(40) NOT NULL,
            order_snapshot JSON,
            created_by VARCHAR(120),
            created_at TIMESTAMPTZ DEFAULT NOW()
        )
        """,
        "CREATE INDEX IF NOT EXISTS ix_retail_mis_order_audit_company_stmt_created ON retail_mis_structure_order_audit (company_id, statement_type, created_at)",
        "ALTER TABLE retail_mis_structure_library_item ADD COLUMN IF NOT EXISTS display_order INTEGER DEFAULT 0",
        "CREATE INDEX IF NOT EXISTS ix_retail_mis_library_company_stmt_order ON retail_mis_structure_library_item (company_id, statement_type, display_order)",
        """
        CREATE TABLE IF NOT EXISTS lower_no_deduction (
            id SERIAL PRIMARY KEY,
            entity_id INTEGER NOT NULL,
            deductee_id INTEGER NOT NULL,
            pan VARCHAR(16) NOT NULL,
            financial_year VARCHAR(16) NOT NULL,
            certificate_number VARCHAR(128) NOT NULL,
            validation_status VARCHAR(32) NOT NULL DEFAULT 'pending',
            validity_status VARCHAR(32) NOT NULL DEFAULT 'unknown',
            remarks TEXT NOT NULL DEFAULT '',
            created_by VARCHAR(120) NOT NULL DEFAULT 'system',
            updated_by VARCHAR(120) NOT NULL DEFAULT 'system',
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
        """,
        "CREATE UNIQUE INDEX IF NOT EXISTS uq_lower_no_deduction_entity_pan_fy_cert ON lower_no_deduction (entity_id, pan, financial_year, certificate_number)",
        "CREATE INDEX IF NOT EXISTS ix_lower_no_deduction_entity_pan_fy ON lower_no_deduction (entity_id, pan, financial_year)",
        # Performance indexes for TDS ingestion saved-data load paths.
        "CREATE INDEX IF NOT EXISTS ix_tds_records_company_type_record_key_not_deleted ON compliance_tds_records (company_id, record_type, record_key) WHERE status <> 'deleted'",
        "CREATE INDEX IF NOT EXISTS ix_tds_records_company_type_updated_not_deleted ON compliance_tds_records (company_id, record_type, updated_at DESC, id DESC) WHERE status <> 'deleted'",
        "CREATE INDEX IF NOT EXISTS ix_tds_records_company_type_id_updated ON compliance_tds_records (company_id, record_type, id DESC, updated_at DESC)",
        """
        CREATE TABLE IF NOT EXISTS kyc_registrations (
            id SERIAL PRIMARY KEY,
            workspace_id INTEGER NOT NULL REFERENCES workspace_licenses(id) ON DELETE CASCADE,
            entity_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
            registration_type VARCHAR(60) NOT NULL,
            display_name VARCHAR(255),
            registration_number VARCHAR(120),
            issuing_authority VARCHAR(255),
            login_id VARCHAR(255),
            effective_date DATE,
            expiry_date DATE,
            is_active BOOLEAN NOT NULL DEFAULT TRUE,
            remarks TEXT,
            attachments JSON NOT NULL DEFAULT '[]'::json,
            extra_details JSON NOT NULL DEFAULT '{}'::json,
            source VARCHAR(40) NOT NULL DEFAULT 'manual',
            created_by INTEGER REFERENCES global_users(id) ON DELETE SET NULL,
            updated_by INTEGER REFERENCES global_users(id) ON DELETE SET NULL,
            created_at TIMESTAMPTZ DEFAULT NOW(),
            updated_at TIMESTAMPTZ DEFAULT NOW()
        )
        """,
        "CREATE INDEX IF NOT EXISTS ix_kyc_registrations_workspace_id ON kyc_registrations (workspace_id)",
        "CREATE INDEX IF NOT EXISTS ix_kyc_registrations_entity_id ON kyc_registrations (entity_id)",
        "CREATE INDEX IF NOT EXISTS ix_kyc_registrations_entity_type ON kyc_registrations (entity_id, registration_type)",
        """
        DO $$
        BEGIN
            IF NOT EXISTS (
                SELECT 1 FROM pg_constraint
                WHERE conname = 'uq_kyc_registration_entity_type_number'
            ) THEN
                ALTER TABLE kyc_registrations
                ADD CONSTRAINT uq_kyc_registration_entity_type_number
                UNIQUE (entity_id, registration_type, registration_number);
            END IF;
        END $$;
        """,
        """
        CREATE TABLE IF NOT EXISTS kyc_parties (
            id SERIAL PRIMARY KEY,
            workspace_id INTEGER NOT NULL REFERENCES workspace_licenses(id) ON DELETE CASCADE,
            entity_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
            party_type VARCHAR(20) NOT NULL,
            legal_name VARCHAR(255) NOT NULL,
            trade_name VARCHAR(255),
            gstin VARCHAR(20),
            pan VARCHAR(15),
            tan VARCHAR(15),
            state VARCHAR(100),
            address TEXT,
            email VARCHAR(255),
            mobile VARCHAR(40),
            contact_person VARCHAR(255),
            is_non_party BOOLEAN NOT NULL DEFAULT FALSE,
            is_non_gst BOOLEAN NOT NULL DEFAULT FALSE,
            msme_status VARCHAR(80),
            tds_applicable BOOLEAN NOT NULL DEFAULT FALSE,
            gst_status VARCHAR(80),
            bank_name VARCHAR(255),
            bank_account_number VARCHAR(80),
            bank_ifsc VARCHAR(20),
            payment_terms VARCHAR(120),
            credit_terms VARCHAR(120),
            source VARCHAR(60) NOT NULL DEFAULT 'manual',
            source_reference VARCHAR(255),
            last_transaction_date DATE,
            reviewed_at TIMESTAMPTZ,
            is_active BOOLEAN NOT NULL DEFAULT TRUE,
            remarks TEXT,
            attachments JSON NOT NULL DEFAULT '[]'::json,
            extra_details JSON NOT NULL DEFAULT '{}'::json,
            created_by INTEGER REFERENCES global_users(id) ON DELETE SET NULL,
            updated_by INTEGER REFERENCES global_users(id) ON DELETE SET NULL,
            created_at TIMESTAMPTZ DEFAULT NOW(),
            updated_at TIMESTAMPTZ DEFAULT NOW()
        )
        """,
        "CREATE INDEX IF NOT EXISTS ix_kyc_parties_workspace_id ON kyc_parties (workspace_id)",
        "ALTER TABLE kyc_parties ADD COLUMN IF NOT EXISTS is_non_party BOOLEAN NOT NULL DEFAULT FALSE",
        "ALTER TABLE kyc_parties ALTER COLUMN is_non_party SET DEFAULT FALSE",
        "UPDATE kyc_parties SET is_non_party = FALSE WHERE is_non_party IS NULL",
        "ALTER TABLE kyc_parties ADD COLUMN IF NOT EXISTS is_non_gst BOOLEAN NOT NULL DEFAULT FALSE",
        "ALTER TABLE kyc_parties ALTER COLUMN is_non_gst SET DEFAULT FALSE",
        "UPDATE kyc_parties SET is_non_gst = FALSE WHERE is_non_gst IS NULL",
        "CREATE INDEX IF NOT EXISTS ix_kyc_parties_entity_id ON kyc_parties (entity_id)",
        "CREATE INDEX IF NOT EXISTS ix_kyc_parties_party_type ON kyc_parties (party_type)",
        "CREATE INDEX IF NOT EXISTS ix_kyc_parties_entity_type_status ON kyc_parties (entity_id, party_type, is_active)",
        "CREATE INDEX IF NOT EXISTS ix_kyc_parties_entity_gstin ON kyc_parties (entity_id, gstin)",
        "CREATE INDEX IF NOT EXISTS ix_kyc_parties_entity_pan ON kyc_parties (entity_id, pan)",
        """
        CREATE TABLE IF NOT EXISTS kyc_contacts (
            id SERIAL PRIMARY KEY,
            workspace_id INTEGER NOT NULL REFERENCES workspace_licenses(id) ON DELETE CASCADE,
            entity_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
            contact_type VARCHAR(40) NOT NULL,
            linked_party_id INTEGER REFERENCES kyc_parties(id) ON DELETE SET NULL,
            linked_user_id INTEGER REFERENCES global_users(id) ON DELETE SET NULL,
            name VARCHAR(255) NOT NULL,
            designation VARCHAR(255),
            department VARCHAR(255),
            mobile VARCHAR(40),
            email VARCHAR(255),
            is_active BOOLEAN NOT NULL DEFAULT TRUE,
            remarks TEXT,
            extra_details JSON NOT NULL DEFAULT '{}'::json,
            created_by INTEGER REFERENCES global_users(id) ON DELETE SET NULL,
            updated_by INTEGER REFERENCES global_users(id) ON DELETE SET NULL,
            created_at TIMESTAMPTZ DEFAULT NOW(),
            updated_at TIMESTAMPTZ DEFAULT NOW()
        )
        """,
        "CREATE INDEX IF NOT EXISTS ix_kyc_contacts_workspace_id ON kyc_contacts (workspace_id)",
        "CREATE INDEX IF NOT EXISTS ix_kyc_contacts_entity_id ON kyc_contacts (entity_id)",
        "CREATE INDEX IF NOT EXISTS ix_kyc_contacts_linked_party_id ON kyc_contacts (linked_party_id)",
        "CREATE INDEX IF NOT EXISTS ix_kyc_contacts_linked_user_id ON kyc_contacts (linked_user_id)",
        "CREATE INDEX IF NOT EXISTS ix_kyc_contacts_entity_type ON kyc_contacts (entity_id, contact_type)",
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
        "ALTER TABLE debtor_sales_reps ADD COLUMN IF NOT EXISTS employee_code VARCHAR(120)",
        "ALTER TABLE debtor_sales_reps ADD COLUMN IF NOT EXISTS designation VARCHAR(255)",
        "ALTER TABLE debtor_sales_reps ADD COLUMN IF NOT EXISTS notes TEXT",
        "ALTER TABLE debtor_customers ADD COLUMN IF NOT EXISTS legal_name VARCHAR(255)",
        "ALTER TABLE debtor_customers ADD COLUMN IF NOT EXISTS gstin VARCHAR(20)",
        "ALTER TABLE debtor_customers ADD COLUMN IF NOT EXISTS pan VARCHAR(20)",
        "ALTER TABLE debtor_customers ADD COLUMN IF NOT EXISTS alternate_phone VARCHAR(40)",
        "ALTER TABLE debtor_customers ADD COLUMN IF NOT EXISTS address TEXT",
        "ALTER TABLE debtor_customers ADD COLUMN IF NOT EXISTS city VARCHAR(120)",
        "ALTER TABLE debtor_customers ADD COLUMN IF NOT EXISTS state VARCHAR(120)",
        "ALTER TABLE debtor_customers ADD COLUMN IF NOT EXISTS pincode VARCHAR(20)",
        "ALTER TABLE debtor_customers ADD COLUMN IF NOT EXISTS tags JSONB",
        "ALTER TABLE debtor_customers ADD COLUMN IF NOT EXISTS credit_limit NUMERIC(18, 2)",
        "ALTER TABLE debtor_customers ADD COLUMN IF NOT EXISTS payment_terms VARCHAR(120)",
        "ALTER TABLE debtor_customers ADD COLUMN IF NOT EXISTS opening_outstanding NUMERIC(18, 2)",
        "ALTER TABLE debtor_customers ADD COLUMN IF NOT EXISTS notes TEXT",
        *_team_schema_migrations(),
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
    migration_logger = logging.getLogger(__name__)
    try:
        with engine.connect() as conn:
            for stmt in migrations:
                if deadline and time.monotonic() >= deadline:
                    migration_logger.warning(
                        "Schema migration startup budget reached (%ss). Remaining statements will be skipped for fast boot.",
                        max_budget_seconds,
                    )
                    break
                lock_timeout_ms, statement_timeout_ms = _migration_timeouts_ms(stmt)
                lock_timeout_ms = min(lock_timeout_ms, lock_timeout_cap_ms)
                statement_timeout_ms = min(statement_timeout_ms, statement_timeout_cap_ms)
                try:
                    parsed_add_column = _parse_add_column_if_not_exists(stmt)
                    if parsed_add_column:
                        table_name, column_name = parsed_add_column
                        if _column_exists(conn, table_name, column_name):
                            migration_logger.info(
                                "Schema migration skipped (already exists): %s.%s",
                                table_name,
                                column_name,
                            )
                            conn.rollback()
                            continue

                    conn.execute(text(f"SET LOCAL lock_timeout = '{lock_timeout_ms}ms'"))
                    conn.execute(text(f"SET LOCAL statement_timeout = '{statement_timeout_ms}ms'"))
                    conn.execute(text(stmt))
                    conn.commit()
                except Exception as exc:
                    conn.rollback()
                    compact_stmt = " ".join((stmt or "").split())
                    migration_logger.warning(
                        "Schema migration statement skipped (lock_timeout=%sms, statement_timeout=%sms): %s | SQL: %s",
                        lock_timeout_ms,
                        statement_timeout_ms,
                        exc,
                        compact_stmt[:220],
                    )
    except Exception as exc:
        migration_logger.warning("Schema migrations skipped because database is unreachable: %s", exc)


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
            "connectors.create",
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
            "payroll.view",
            "payroll.open",
            "kyc.view",
            "kyc.open",
            "tracker.view",
            "tracker.open",
            "team.view",
            "team.open",
            "books.view",
            "books.open",
            "debtors_followup.view",
            "debtors_followup.open",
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


def _license_feature_keys(raw: object) -> list[str]:
    parsed = raw
    if isinstance(raw, str):
        try:
            parsed = json.loads(raw)
        except json.JSONDecodeError:
            parsed = [part.strip() for part in raw.split(",")]
    if isinstance(parsed, dict):
        values = [key for key, enabled in parsed.items() if enabled]
    elif isinstance(parsed, list):
        values = parsed
    else:
        values = []

    keys: list[str] = []
    seen: set[str] = set()
    for value in values:
        key = str(value or "").strip().lower().replace("-", "_")
        if not key or key in seen:
            continue
        keys.append(key)
        seen.add(key)
    return keys


def _access_payload(raw: object) -> dict[str, object]:
    parsed = raw
    if isinstance(raw, str):
        try:
            parsed = json.loads(raw)
        except json.JSONDecodeError:
            parsed = [part.strip() for part in raw.split(",")]

    if isinstance(parsed, list):
        return {"modules": _license_feature_keys(parsed), "entities": {}}

    if not isinstance(parsed, dict):
        return {"modules": [], "entities": {}}

    modules = _license_feature_keys(parsed.get("modules"))
    raw_entities = parsed.get("entities")
    entities = raw_entities if isinstance(raw_entities, dict) else {}
    return {"modules": modules, "entities": entities}


def _append_module_to_access(access_payload: dict[str, object], module_key: str) -> bool:
    modules = _license_feature_keys(access_payload.get("modules"))
    if not modules or module_key in modules:
        access_payload["modules"] = modules
        return False
    modules.append(module_key)
    access_payload["modules"] = modules
    return True


@app.on_event("startup")
def seed_kyc_business_license_access() -> None:
    """Expose newly added KYC module to existing active licenses with module access."""
    db = SessionLocal()
    try:
        rows = db.execute(
            text(
                """
                SELECT id, allowed_features
                FROM licenses
                WHERE is_active = TRUE
                  AND lower(COALESCE(status, 'active')) = 'active'
                """
            )
        ).fetchall()

        dialect_name = (db.bind.dialect.name if db.bind else "").lower()
        update_sql = (
            """
            UPDATE licenses
            SET allowed_features = CAST(:allowed_features AS jsonb),
                permission_version = COALESCE(permission_version, 1) + 1,
                updated_at = now()
            WHERE id = :license_id
            """
            if dialect_name == "postgresql"
            else """
            UPDATE licenses
            SET allowed_features = :allowed_features,
                permission_version = COALESCE(permission_version, 1) + 1,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = :license_id
            """
        )

        updated_count = 0
        for row in rows:
            feature_keys = _license_feature_keys(row.allowed_features)
            if not feature_keys or KYC_MODULE_KEY in feature_keys:
                continue
            feature_keys.append(KYC_MODULE_KEY)
            db.execute(
                text(update_sql),
                {
                    "license_id": int(row.id),
                    "allowed_features": json.dumps(feature_keys),
                },
            )
            updated_count += 1

        user_rows = db.execute(
            text(
                """
                SELECT user_id, allowed_access, effective_access
                FROM user_allowed_access
                """
            )
        ).fetchall()

        feature_insert_sql = (
            """
            INSERT INTO user_allowed_features (user_id, feature_key)
            VALUES (:user_id, :feature_key)
            ON CONFLICT (user_id, feature_key) DO NOTHING
            """
            if dialect_name == "postgresql"
            else """
            INSERT OR IGNORE INTO user_allowed_features (user_id, feature_key)
            VALUES (:user_id, :feature_key)
            """
        )
        user_access_update_sql = (
            """
            UPDATE user_allowed_access
            SET allowed_access = CAST(:allowed_access AS jsonb),
                effective_access = CAST(:effective_access AS jsonb),
                updated_at = now()
            WHERE user_id = :user_id
            """
            if dialect_name == "postgresql"
            else """
            UPDATE user_allowed_access
            SET allowed_access = :allowed_access,
                effective_access = :effective_access,
                updated_at = CURRENT_TIMESTAMP
            WHERE user_id = :user_id
            """
        )

        updated_user_count = 0
        for row in user_rows:
            allowed_access = _access_payload(row.allowed_access)
            effective_access = _access_payload(row.effective_access)
            access_modules = set(_license_feature_keys(allowed_access.get("modules")))
            access_modules.update(_license_feature_keys(effective_access.get("modules")))
            if "admin" not in access_modules:
                continue

            allowed_updated = _append_module_to_access(allowed_access, KYC_MODULE_KEY)
            effective_updated = _append_module_to_access(effective_access, KYC_MODULE_KEY)
            if not allowed_updated and not effective_updated:
                continue

            db.execute(
                text(user_access_update_sql),
                {
                    "user_id": int(row.user_id),
                    "allowed_access": json.dumps(allowed_access),
                    "effective_access": json.dumps(effective_access),
                },
            )
            db.execute(
                text(feature_insert_sql),
                {
                    "user_id": int(row.user_id),
                    "feature_key": KYC_MODULE_KEY,
                },
            )
            updated_user_count += 1

        feature_only_rows = db.execute(
            text(
                """
                SELECT DISTINCT admin_features.user_id
                FROM user_allowed_features admin_features
                LEFT JOIN user_allowed_features kyc_features
                  ON kyc_features.user_id = admin_features.user_id
                 AND lower(kyc_features.feature_key) = :kyc_module
                WHERE lower(admin_features.feature_key) = 'admin'
                  AND kyc_features.id IS NULL
                """
            ),
            {"kyc_module": KYC_MODULE_KEY},
        ).fetchall()

        updated_feature_count = 0
        for row in feature_only_rows:
            db.execute(
                text(feature_insert_sql),
                {
                    "user_id": int(row.user_id),
                    "feature_key": KYC_MODULE_KEY,
                },
            )
            updated_feature_count += 1

        assignment_rows = db.execute(
            text(
                """
                SELECT bua.id, bua.module_keys
                FROM business_user_assignments bua
                JOIN licenses l ON l.id = bua.license_id
                WHERE bua.status IN ('pending', 'invited', 'active')
                  AND l.is_active = TRUE
                  AND lower(COALESCE(l.status, 'active')) = 'active'
                """
            )
        ).fetchall()
        assignment_update_sql = (
            """
            UPDATE business_user_assignments
            SET module_keys = CAST(:module_keys AS jsonb),
                updated_at = now()
            WHERE id = :assignment_id
            """
            if dialect_name == "postgresql"
            else """
            UPDATE business_user_assignments
            SET module_keys = :module_keys,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = :assignment_id
            """
        )

        updated_assignment_count = 0
        for row in assignment_rows:
            module_keys = _license_feature_keys(row.module_keys)
            if "admin" not in module_keys or KYC_MODULE_KEY in module_keys:
                continue
            module_keys.append(KYC_MODULE_KEY)
            db.execute(
                text(assignment_update_sql),
                {
                    "assignment_id": int(row.id),
                    "module_keys": json.dumps(module_keys),
                },
            )
            updated_assignment_count += 1

        db.commit()
        if updated_count:
            logging.getLogger(__name__).info(
                "KYC module added to %s active business license(s).",
                updated_count,
            )
        if updated_user_count:
            logging.getLogger(__name__).info(
                "KYC module added to %s admin user access override(s).",
                updated_user_count,
            )
        if updated_feature_count:
            logging.getLogger(__name__).info(
                "KYC module added to %s admin feature override(s).",
                updated_feature_count,
            )
        if updated_assignment_count:
            logging.getLogger(__name__).info(
                "KYC module added to %s admin assignment(s).",
                updated_assignment_count,
            )
    except Exception as exc:
        db.rollback()
        logging.getLogger(__name__).warning("KYC license access seed skipped: %s", exc)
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

    repo_root = Path(__file__).resolve().parents[3]
    reload_dirs = [
        str((repo_root / "platform" / "backend").resolve()),
        str((repo_root / "modules" / "gst portal" / "backend").resolve()),
        str((repo_root / "modules" / "PayRoll" / "backend").resolve()),
    ]
    uvicorn.run(
        "app.main:app",
        host="127.0.0.1",
        port=8116,
        reload=settings.ENVIRONMENT == "development",
        reload_dirs=reload_dirs if settings.ENVIRONMENT == "development" else None,
    )


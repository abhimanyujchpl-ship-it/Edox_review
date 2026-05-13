from __future__ import annotations

import json
import shutil
import os
import subprocess
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

from sqlalchemy import text

from app.core.database import engine

BASE_DIR = Path(__file__).resolve().parents[6]
TRACES_BACKEND_DIR = BASE_DIR / "modules" / "External_Connectors" / "Traces" / "backend"
TRACES_NODE_ENTRY = TRACES_BACKEND_DIR / "src" / "server.js"
TRACES_NODE_URL = "http://127.0.0.1:4105"
STATUS_ACTIVE = "ACTIVE"
STATUS_INACTIVE = "INACTIVE"
TRACE_DEBUG_PATHS = {
    "/api/traces/cached-rows",
    "/api/traces/fetch-rows",
    "/api/traces/request-number",
    "/api/traces/date-range",
    "/api/traces/select-row",
    "/api/traces/download-row",
    "/api/traces/statement-status",
    "/api/traces/statement-status/cached-rows",
}


def _entity_session_relative_path(entity_id: str) -> str:
    return f"modules/External_Connectors/Traces/backend/src/storage/entities/{entity_id}/sessions"


def _safe_user_part(user_id: int | str) -> str:
    return str(user_id).strip() or "0"


def _tmp_dir(user_id: int | str, entity_id: str) -> Path:
    return BASE_DIR / "modules" / "External_Connectors" / "Traces" / "backend" / "downloads" / "tmp" / _safe_user_part(user_id) / entity_id


def _archive_dir(user_id: int | str, entity_id: str) -> Path:
    return BASE_DIR / "modules" / "External_Connectors" / "Traces" / "backend" / "downloads" / "archive" / _safe_user_part(user_id) / entity_id


def _node_user_id(entity_id: str) -> str:
    # Traces backend contract expects userId aligned with the Traces workspace/entity context.
    return str(entity_id).strip()


def _run_json_request(path: str, payload: dict, timeout: float = 300.0) -> dict:
    if path in TRACE_DEBUG_PATHS:
        print(f"[traces][node-request] url={TRACES_NODE_URL}{path} payload={payload}")
    request = urllib.request.Request(
        f"{TRACES_NODE_URL}{path}",
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            body = response.read().decode("utf-8")
            parsed = json.loads(body or "{}")
            if path in TRACE_DEBUG_PATHS:
                rows_len = len(parsed.get("rows") or []) if isinstance(parsed, dict) else 0
                print(f"[traces][node-response] path={path} raw={parsed} rows.length={rows_len}")
            return parsed
    except urllib.error.HTTPError as error:
        body = error.read().decode("utf-8") if error.fp else ""
        parsed = {}
        if body:
            try:
                parsed = json.loads(body)
            except Exception:
                parsed = {"message": body}
        result = {
            "success": False,
            "status_code": error.code,
            "error": parsed.get("error") or parsed.get("message") or parsed.get("detail") or f"HTTP {error.code}",
            "detail": parsed,
        }
        if path in TRACE_DEBUG_PATHS:
            print(f"[traces][node-response] path={path} raw={result} rows.length=0")
        return result
    except urllib.error.URLError as error:
        result = {
            "success": False,
            "status_code": 503,
            "error": f"TRACES automation service is unreachable: {error.reason}",
        }
        if path in TRACE_DEBUG_PATHS:
            print(f"[traces][node-response] path={path} raw={result} rows.length=0")
        return result


def _assert_entity_access(entity_id: str, user_id: int | None) -> None:
    if user_id is None:
        return
    with engine.begin() as connection:
        row = connection.execute(
            text("""
                SELECT 1
                FROM companies c
                INNER JOIN workspace_user_access wua
                  ON wua.workspace_id = c.workspace_id
                WHERE c.id::text = :entity_id
                  AND wua.user_id = :user_id
                  AND wua.is_active = TRUE
                LIMIT 1
            """),
            {"entity_id": str(entity_id).strip(), "user_id": user_id},
        ).first()
    if not row:
        raise PermissionError("Entity is not accessible for this user")


def _is_node_server_alive() -> bool:
    try:
        with urllib.request.urlopen(f"{TRACES_NODE_URL}/api/health", timeout=2.0) as response:
            payload = json.loads(response.read().decode("utf-8") or "{}")
            return bool(payload.get("success"))
    except Exception:
        return False


def ensure_traces_node_server() -> None:
    if _is_node_server_alive():
        return

    if not TRACES_NODE_ENTRY.exists():
        raise FileNotFoundError(f"TRACES node server entry missing at {TRACES_NODE_ENTRY}")

    creation_flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    env = {
        **os.environ,
        "PORT": "4105",
        "TRACES_LOGIN_URL": "https://traces.tdscpc.gov.in/auth/login/loginScreen",
        "DOWNLOAD_TEMP_ROOT": "./src/storage/entities",
    }

    subprocess.Popen(
        ["node", str(TRACES_NODE_ENTRY)],
        cwd=str(TRACES_BACKEND_DIR),
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        creationflags=creation_flags,
        env=env,
    )

    deadline = time.time() + 25
    while time.time() < deadline:
        if _is_node_server_alive():
            return
        time.sleep(0.5)

    raise RuntimeError("TRACES node automation server failed to start")


def ensure_traces_tables() -> None:
    with engine.begin() as connection:
        connection.execute(text("ALTER TABLE IF EXISTS trace_accounts ADD COLUMN IF NOT EXISTS user_id INTEGER"))
        connection.execute(text("ALTER TABLE IF EXISTS trace_sessions ADD COLUMN IF NOT EXISTS user_id INTEGER"))
        connection.execute(text("ALTER TABLE IF EXISTS trace_download_requests ADD COLUMN IF NOT EXISTS user_id INTEGER"))
        connection.execute(text("ALTER TABLE IF EXISTS trace_downloads ADD COLUMN IF NOT EXISTS user_id INTEGER"))
        connection.execute(text("ALTER TABLE IF EXISTS trace_statement_status ADD COLUMN IF NOT EXISTS user_id INTEGER"))
        connection.execute(text("ALTER TABLE IF EXISTS trace_job_logs ADD COLUMN IF NOT EXISTS user_id INTEGER"))

        connection.execute(text("""
            CREATE TABLE IF NOT EXISTS trace_accounts (
                id SERIAL PRIMARY KEY,
                user_id INTEGER,
                entity_id TEXT NOT NULL,
                tan_number TEXT NOT NULL,
                traces_username TEXT,
                encrypted_password TEXT,
                session_status TEXT NOT NULL DEFAULT 'INACTIVE',
                cookie_path TEXT,
                last_login_at TIMESTAMPTZ,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            )
        """))
        connection.execute(text("ALTER TABLE trace_accounts ALTER COLUMN session_status SET DEFAULT 'INACTIVE'"))
        connection.execute(text("""
            UPDATE trace_accounts
            SET session_status = CASE WHEN upper(coalesce(session_status, '')) = 'ACTIVE' THEN 'ACTIVE' ELSE 'INACTIVE' END,
                updated_at = NOW()
            WHERE session_status IS DISTINCT FROM CASE WHEN upper(coalesce(session_status, '')) = 'ACTIVE' THEN 'ACTIVE' ELSE 'INACTIVE' END
        """))

        connection.execute(text("""
            CREATE TABLE IF NOT EXISTS trace_sessions (
                id SERIAL PRIMARY KEY,
                user_id INTEGER,
                entity_id TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'INACTIVE',
                started_at TIMESTAMPTZ,
                last_active_at TIMESTAMPTZ,
                closed_at TIMESTAMPTZ,
                session_path TEXT,
                expires_at TIMESTAMPTZ,
                is_active BOOLEAN NOT NULL DEFAULT TRUE,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            )
        """))
        connection.execute(text("ALTER TABLE trace_sessions ADD COLUMN IF NOT EXISTS user_id INTEGER"))
        connection.execute(text("ALTER TABLE trace_sessions ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'INACTIVE'"))
        connection.execute(text("ALTER TABLE trace_sessions ADD COLUMN IF NOT EXISTS started_at TIMESTAMPTZ"))
        connection.execute(text("ALTER TABLE trace_sessions ADD COLUMN IF NOT EXISTS last_active_at TIMESTAMPTZ"))
        connection.execute(text("ALTER TABLE trace_sessions ADD COLUMN IF NOT EXISTS closed_at TIMESTAMPTZ"))
        connection.execute(text("UPDATE trace_sessions SET status = COALESCE(NULLIF(status, ''), 'INACTIVE') WHERE status IS NULL OR status = ''"))

        connection.execute(text("""
            CREATE TABLE IF NOT EXISTS trace_download_requests (
                id SERIAL PRIMARY KEY,
                user_id INTEGER,
                entity_id TEXT NOT NULL,
                request_type TEXT NOT NULL,
                fy TEXT,
                quarter TEXT,
                form_type TEXT,
                status TEXT NOT NULL DEFAULT 'queued',
                request_reference TEXT,
                created_by TEXT,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            )
        """))
        connection.execute(text("ALTER TABLE trace_download_requests ADD COLUMN IF NOT EXISTS user_id INTEGER"))
        connection.execute(text("ALTER TABLE trace_download_requests ADD COLUMN IF NOT EXISTS entity_id TEXT"))
        connection.execute(text("ALTER TABLE trace_download_requests ADD COLUMN IF NOT EXISTS request_type TEXT"))
        connection.execute(text("ALTER TABLE trace_download_requests ADD COLUMN IF NOT EXISTS fy TEXT"))
        connection.execute(text("ALTER TABLE trace_download_requests ADD COLUMN IF NOT EXISTS quarter TEXT"))
        connection.execute(text("ALTER TABLE trace_download_requests ADD COLUMN IF NOT EXISTS form_type TEXT"))
        connection.execute(text("ALTER TABLE trace_download_requests ADD COLUMN IF NOT EXISTS status TEXT"))
        connection.execute(text("ALTER TABLE trace_download_requests ADD COLUMN IF NOT EXISTS request_reference TEXT"))
        connection.execute(text("ALTER TABLE trace_download_requests ADD COLUMN IF NOT EXISTS created_by TEXT"))

        connection.execute(text("""
            CREATE TABLE IF NOT EXISTS trace_downloads (
                id SERIAL PRIMARY KEY,
                user_id INTEGER,
                entity_id TEXT NOT NULL,
                request_id INTEGER REFERENCES trace_download_requests(id) ON DELETE SET NULL,
                request_date TEXT,
                request_number TEXT,
                financial_year TEXT,
                quarter TEXT,
                form_type TEXT,
                file_processed TEXT,
                traces_status TEXT,
                local_file_status TEXT,
                file_name TEXT,
                file_path TEXT,
                download_type TEXT,
                status TEXT,
                downloaded_at TIMESTAMPTZ,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            )
        """))
        connection.execute(text("ALTER TABLE trace_downloads ADD COLUMN IF NOT EXISTS request_date TEXT"))
        connection.execute(text("ALTER TABLE trace_downloads ADD COLUMN IF NOT EXISTS request_number TEXT"))
        connection.execute(text("ALTER TABLE trace_downloads ADD COLUMN IF NOT EXISTS financial_year TEXT"))
        connection.execute(text("ALTER TABLE trace_downloads ADD COLUMN IF NOT EXISTS quarter TEXT"))
        connection.execute(text("ALTER TABLE trace_downloads ADD COLUMN IF NOT EXISTS form_type TEXT"))
        connection.execute(text("ALTER TABLE trace_downloads ADD COLUMN IF NOT EXISTS file_processed TEXT"))
        connection.execute(text("ALTER TABLE trace_downloads ADD COLUMN IF NOT EXISTS traces_status TEXT"))
        connection.execute(text("ALTER TABLE trace_downloads ADD COLUMN IF NOT EXISTS local_file_status TEXT"))
        connection.execute(text("ALTER TABLE trace_downloads ADD COLUMN IF NOT EXISTS downloaded_at TIMESTAMPTZ"))
        connection.execute(text("ALTER TABLE trace_downloads ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()"))
        connection.execute(text("ALTER TABLE trace_downloads ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()"))
        connection.execute(text("CREATE UNIQUE INDEX IF NOT EXISTS ux_trace_downloads_entity_request_number ON trace_downloads(entity_id, request_number) WHERE request_number IS NOT NULL"))
        connection.execute(text("CREATE INDEX IF NOT EXISTS ix_trace_downloads_entity_id ON trace_downloads(entity_id)"))
        connection.execute(text("CREATE INDEX IF NOT EXISTS ix_trace_downloads_request_number ON trace_downloads(request_number)"))
        connection.execute(text("CREATE INDEX IF NOT EXISTS ix_trace_downloads_created_at ON trace_downloads(created_at)"))
        connection.execute(text("CREATE INDEX IF NOT EXISTS ix_trace_downloads_entity_updated_at ON trace_downloads(entity_id, updated_at DESC)"))
        connection.execute(text("CREATE INDEX IF NOT EXISTS ix_trace_downloads_filters ON trace_downloads(entity_id, financial_year, quarter, form_type, status)"))

        connection.execute(text("""
            CREATE TABLE IF NOT EXISTS trace_statement_status (
                id SERIAL PRIMARY KEY,
                user_id INTEGER,
                entity_id TEXT NOT NULL,
                token_number TEXT,
                statement_type TEXT,
                financial_year TEXT,
                quarter TEXT,
                form_type TEXT,
                filing_date TEXT,
                traces_status TEXT,
                status_as_on_date TEXT,
                remarks TEXT,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            )
        """))
        connection.execute(text("ALTER TABLE trace_statement_status ADD COLUMN IF NOT EXISTS user_id INTEGER"))
        connection.execute(text("ALTER TABLE trace_statement_status ADD COLUMN IF NOT EXISTS entity_id TEXT"))
        connection.execute(text("ALTER TABLE trace_statement_status ADD COLUMN IF NOT EXISTS token_number TEXT"))
        connection.execute(text("ALTER TABLE trace_statement_status ADD COLUMN IF NOT EXISTS statement_type TEXT"))
        connection.execute(text("ALTER TABLE trace_statement_status ADD COLUMN IF NOT EXISTS financial_year TEXT"))
        connection.execute(text("ALTER TABLE trace_statement_status ADD COLUMN IF NOT EXISTS quarter TEXT"))
        connection.execute(text("ALTER TABLE trace_statement_status ADD COLUMN IF NOT EXISTS form_type TEXT"))
        connection.execute(text("ALTER TABLE trace_statement_status ADD COLUMN IF NOT EXISTS filing_date TEXT"))
        connection.execute(text("ALTER TABLE trace_statement_status ADD COLUMN IF NOT EXISTS traces_status TEXT"))
        connection.execute(text("ALTER TABLE trace_statement_status ADD COLUMN IF NOT EXISTS status_as_on_date TEXT"))
        connection.execute(text("ALTER TABLE trace_statement_status ADD COLUMN IF NOT EXISTS remarks TEXT"))
        connection.execute(text("ALTER TABLE trace_statement_status ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()"))
        connection.execute(text("CREATE UNIQUE INDEX IF NOT EXISTS ux_trace_statement_status_entity_token ON trace_statement_status(entity_id, token_number) WHERE token_number IS NOT NULL"))
        connection.execute(text("CREATE INDEX IF NOT EXISTS ix_trace_statement_status_entity_id ON trace_statement_status(entity_id)"))
        connection.execute(text("CREATE INDEX IF NOT EXISTS ix_trace_statement_status_token_number ON trace_statement_status(token_number)"))
        connection.execute(text("CREATE INDEX IF NOT EXISTS ix_trace_statement_status_created_at ON trace_statement_status(created_at)"))
        connection.execute(text("CREATE INDEX IF NOT EXISTS ix_trace_statement_status_entity_updated_at ON trace_statement_status(entity_id, updated_at DESC)"))
        connection.execute(text("CREATE INDEX IF NOT EXISTS ix_trace_statement_status_filters ON trace_statement_status(entity_id, financial_year, quarter, form_type, traces_status)"))

        connection.execute(text("""
            CREATE TABLE IF NOT EXISTS trace_job_logs (
                id SERIAL PRIMARY KEY,
                user_id INTEGER,
                entity_id TEXT NOT NULL,
                job_type TEXT NOT NULL,
                status TEXT NOT NULL,
                log_message TEXT,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            )
        """))

        connection.execute(text("""
            CREATE TABLE IF NOT EXISTS downloaded_documents (
                id SERIAL PRIMARY KEY,
                user_id INTEGER NOT NULL,
                entity_id TEXT NOT NULL,
                request_number TEXT,
                financial_year TEXT,
                quarter TEXT,
                form_type TEXT,
                file_processed TEXT,
                status TEXT,
                row_data JSONB,
                stored_file_name TEXT,
                original_file_name TEXT,
                file_path TEXT,
                file_size BIGINT,
                downloaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            )
        """))
        connection.execute(text("ALTER TABLE downloaded_documents ADD COLUMN IF NOT EXISTS user_id INTEGER"))
        connection.execute(text("ALTER TABLE downloaded_documents ADD COLUMN IF NOT EXISTS entity_id TEXT"))
        connection.execute(text("ALTER TABLE downloaded_documents ADD COLUMN IF NOT EXISTS request_number TEXT"))
        connection.execute(text("ALTER TABLE downloaded_documents ADD COLUMN IF NOT EXISTS financial_year TEXT"))
        connection.execute(text("ALTER TABLE downloaded_documents ADD COLUMN IF NOT EXISTS quarter TEXT"))
        connection.execute(text("ALTER TABLE downloaded_documents ADD COLUMN IF NOT EXISTS form_type TEXT"))
        connection.execute(text("ALTER TABLE downloaded_documents ADD COLUMN IF NOT EXISTS file_processed TEXT"))
        connection.execute(text("ALTER TABLE downloaded_documents ADD COLUMN IF NOT EXISTS status TEXT"))
        connection.execute(text("ALTER TABLE downloaded_documents ADD COLUMN IF NOT EXISTS row_data JSONB"))
        connection.execute(text("ALTER TABLE downloaded_documents ADD COLUMN IF NOT EXISTS stored_file_name TEXT"))
        connection.execute(text("ALTER TABLE downloaded_documents ADD COLUMN IF NOT EXISTS original_file_name TEXT"))
        connection.execute(text("ALTER TABLE downloaded_documents ADD COLUMN IF NOT EXISTS file_path TEXT"))
        connection.execute(text("ALTER TABLE downloaded_documents ADD COLUMN IF NOT EXISTS file_size BIGINT"))
        connection.execute(text("ALTER TABLE downloaded_documents ADD COLUMN IF NOT EXISTS downloaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()"))
        connection.execute(text("ALTER TABLE downloaded_documents ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()"))
        connection.execute(text("CREATE INDEX IF NOT EXISTS ix_downloaded_documents_user_entity ON downloaded_documents(user_id, entity_id)"))
        connection.execute(text("CREATE INDEX IF NOT EXISTS ix_downloaded_documents_entity_id ON downloaded_documents(entity_id)"))
        connection.execute(text("CREATE INDEX IF NOT EXISTS ix_downloaded_documents_request_number ON downloaded_documents(request_number)"))
        connection.execute(text("CREATE INDEX IF NOT EXISTS ix_downloaded_documents_downloaded_at ON downloaded_documents(downloaded_at DESC)"))
        connection.execute(text("CREATE INDEX IF NOT EXISTS ix_downloaded_documents_filters ON downloaded_documents(entity_id, financial_year, quarter, form_type, status)"))
        connection.execute(text("CREATE UNIQUE INDEX IF NOT EXISTS ux_downloaded_documents_user_entity_request_file ON downloaded_documents(user_id, entity_id, request_number, stored_file_name)"))

        connection.execute(text("""
            CREATE TABLE IF NOT EXISTS requested_download_rows_cache (
                id SERIAL PRIMARY KEY,
                user_id INTEGER NOT NULL,
                entity_id TEXT NOT NULL,
                request_date TEXT,
                request_number TEXT,
                financial_year TEXT,
                quarter TEXT,
                form_type TEXT,
                file_processed TEXT,
                status TEXT,
                row_data JSONB,
                fetched_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            )
        """))
        connection.execute(text("ALTER TABLE requested_download_rows_cache ADD COLUMN IF NOT EXISTS user_id INTEGER"))
        connection.execute(text("ALTER TABLE requested_download_rows_cache ADD COLUMN IF NOT EXISTS entity_id TEXT"))
        connection.execute(text("ALTER TABLE requested_download_rows_cache ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()"))
        connection.execute(text("CREATE UNIQUE INDEX IF NOT EXISTS ux_req_cache_user_entity_reqno ON requested_download_rows_cache(user_id, entity_id, request_number) WHERE request_number IS NOT NULL"))
        connection.execute(text("CREATE INDEX IF NOT EXISTS ix_req_cache_entity_fetched_at ON requested_download_rows_cache(entity_id, fetched_at DESC)"))
        connection.execute(text("CREATE INDEX IF NOT EXISTS ix_req_cache_filters ON requested_download_rows_cache(entity_id, financial_year, quarter, form_type, status)"))

        connection.execute(text("""
            CREATE TABLE IF NOT EXISTS statement_status_rows_cache (
                id SERIAL PRIMARY KEY,
                user_id INTEGER NOT NULL,
                entity_id TEXT NOT NULL,
                token_number TEXT,
                statement_type TEXT,
                financial_year TEXT,
                quarter TEXT,
                form_type TEXT,
                filing_date TEXT,
                status TEXT,
                status_as_on_date TEXT,
                remarks TEXT,
                row_data JSONB,
                fetched_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            )
        """))
        connection.execute(text("ALTER TABLE statement_status_rows_cache ADD COLUMN IF NOT EXISTS user_id INTEGER"))
        connection.execute(text("ALTER TABLE statement_status_rows_cache ADD COLUMN IF NOT EXISTS entity_id TEXT"))
        connection.execute(text("ALTER TABLE statement_status_rows_cache ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()"))
        connection.execute(text("CREATE UNIQUE INDEX IF NOT EXISTS ux_stmt_cache_user_entity_token ON statement_status_rows_cache(user_id, entity_id, token_number) WHERE token_number IS NOT NULL"))
        connection.execute(text("CREATE INDEX IF NOT EXISTS ix_stmt_cache_entity_fetched_at ON statement_status_rows_cache(entity_id, fetched_at DESC)"))
        connection.execute(text("CREATE INDEX IF NOT EXISTS ix_stmt_cache_filters ON statement_status_rows_cache(entity_id, financial_year, quarter, form_type, status)"))

        connection.execute(text("""
            CREATE TABLE IF NOT EXISTS traces_requested_downloads (
                id UUID PRIMARY KEY DEFAULT (md5(random()::text || clock_timestamp()::text)::uuid),
                entity_id TEXT NOT NULL,
                request_number TEXT NOT NULL,
                request_date TEXT,
                financial_year TEXT,
                quarter TEXT,
                form_type TEXT,
                file_processed TEXT,
                status TEXT,
                remarks TEXT,
                traces_user_id TEXT,
                raw_payload JSONB,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            )
        """))
        connection.execute(text("ALTER TABLE traces_requested_downloads ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()"))
        connection.execute(text("CREATE UNIQUE INDEX IF NOT EXISTS ux_traces_requested_downloads_entity_request ON traces_requested_downloads(entity_id, request_number)"))
        connection.execute(text("CREATE INDEX IF NOT EXISTS ix_traces_requested_downloads_entity_id ON traces_requested_downloads(entity_id)"))
        connection.execute(text("CREATE INDEX IF NOT EXISTS ix_traces_requested_downloads_request_number ON traces_requested_downloads(request_number)"))
        connection.execute(text("CREATE INDEX IF NOT EXISTS ix_traces_requested_downloads_created_at ON traces_requested_downloads(created_at)"))
        connection.execute(text("CREATE INDEX IF NOT EXISTS ix_traces_requested_downloads_filters ON traces_requested_downloads(entity_id, financial_year, quarter, form_type, status)"))

        connection.execute(text("""
            CREATE TABLE IF NOT EXISTS traces_statement_status (
                id UUID PRIMARY KEY DEFAULT (md5(random()::text || clock_timestamp()::text)::uuid),
                entity_id TEXT NOT NULL,
                token_number TEXT NOT NULL,
                statement_type TEXT,
                financial_year TEXT,
                quarter TEXT,
                form_type TEXT,
                date_of_filing TEXT,
                status TEXT,
                remarks TEXT,
                raw_payload JSONB,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            )
        """))
        connection.execute(text("ALTER TABLE traces_statement_status ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()"))
        connection.execute(text("CREATE UNIQUE INDEX IF NOT EXISTS ux_traces_statement_status_entity_token ON traces_statement_status(entity_id, token_number)"))
        connection.execute(text("CREATE INDEX IF NOT EXISTS ix_traces_statement_status_entity_id ON traces_statement_status(entity_id)"))
        connection.execute(text("CREATE INDEX IF NOT EXISTS ix_traces_statement_status_token_number ON traces_statement_status(token_number)"))
        connection.execute(text("CREATE INDEX IF NOT EXISTS ix_traces_statement_status_created_at ON traces_statement_status(created_at)"))
        connection.execute(text("CREATE INDEX IF NOT EXISTS ix_traces_statement_status_filters ON traces_statement_status(entity_id, financial_year, quarter, form_type, status)"))

        for table_name in ("traces_statement_status_rows", "traces_statement_last3_rows"):
            connection.execute(text(f"""
                CREATE TABLE IF NOT EXISTS {table_name} (
                    id UUID PRIMARY KEY DEFAULT (md5(random()::text || clock_timestamp()::text)::uuid),
                    entity_id TEXT NOT NULL,
                    token_number TEXT NOT NULL,
                    statement_type TEXT,
                    financial_year TEXT,
                    quarter TEXT,
                    form_type TEXT,
                    date_of_filing TEXT,
                    status TEXT,
                    status_as_on_date TEXT,
                    remarks TEXT,
                    raw_payload JSONB,
                    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
                )
            """))
            connection.execute(text(f"ALTER TABLE {table_name} ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()"))
            connection.execute(text(f"ALTER TABLE {table_name} ADD COLUMN IF NOT EXISTS status_as_on_date TEXT"))
            connection.execute(text(f"CREATE UNIQUE INDEX IF NOT EXISTS ux_{table_name}_entity_token ON {table_name}(entity_id, token_number)"))
            connection.execute(text(f"CREATE INDEX IF NOT EXISTS ix_{table_name}_entity_id ON {table_name}(entity_id)"))
            connection.execute(text(f"CREATE INDEX IF NOT EXISTS ix_{table_name}_token_number ON {table_name}(token_number)"))
            connection.execute(text(f"CREATE INDEX IF NOT EXISTS ix_{table_name}_created_at ON {table_name}(created_at)"))
            connection.execute(text(f"CREATE INDEX IF NOT EXISTS ix_{table_name}_filters ON {table_name}(entity_id, financial_year, quarter, form_type, status)"))

        connection.execute(text("""
            CREATE TABLE IF NOT EXISTS traces_download_history (
                id UUID PRIMARY KEY DEFAULT (md5(random()::text || clock_timestamp()::text)::uuid),
                entity_id TEXT NOT NULL,
                request_number TEXT NOT NULL,
                file_name TEXT,
                storage_path TEXT,
                mime_type TEXT,
                downloaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                downloaded_by INTEGER,
                metadata JSONB,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            )
        """))
        connection.execute(text("ALTER TABLE traces_download_history ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()"))
        connection.execute(text("CREATE UNIQUE INDEX IF NOT EXISTS ux_traces_download_history_entity_request ON traces_download_history(entity_id, request_number)"))
        connection.execute(text("CREATE INDEX IF NOT EXISTS ix_traces_download_history_entity_id ON traces_download_history(entity_id)"))
        connection.execute(text("CREATE INDEX IF NOT EXISTS ix_traces_download_history_request_number ON traces_download_history(request_number)"))
        connection.execute(text("CREATE INDEX IF NOT EXISTS ix_traces_download_history_downloaded_at ON traces_download_history(downloaded_at DESC)"))


def _insert_job_log(entity_id: str, job_type: str, status: str, message: str, user_id: int | None = None) -> None:
    print(f"[traces][job-log] entity={entity_id} job={job_type} status={status} message={message}")
    with engine.begin() as connection:
        connection.execute(
            text("""
                INSERT INTO trace_job_logs (user_id, entity_id, job_type, status, log_message)
                VALUES (:user_id, :entity_id, :job_type, :status, :log_message)
            """),
            {
                "user_id": user_id,
                "entity_id": entity_id,
                "job_type": job_type,
                "status": status,
                "log_message": message,
            },
        )


def _normalize_statement_mode(mode: str | None) -> str:
    normalized = str(mode or "viewAll").replace("_", "").replace("-", "").replace(" ", "").lower()
    if normalized == "statementstatus":
        return "statementStatus"
    if normalized in {"last3months", "duringlast3months"}:
        return "last3Months"
    if normalized == "viewall":
        return "viewAll"
    return str(mode or "viewAll")


def _statement_filter_table(mode: str | None) -> str | None:
    normalized = _normalize_statement_mode(mode)
    if normalized == "statementStatus":
        return "traces_statement_status_rows"
    if normalized == "last3Months":
        return "traces_statement_last3_rows"
    return None


def _select_statement_rows(connection, table_name: str, entity_id: str) -> list[dict]:
    rows = connection.execute(
        text(f"""
            SELECT id::text AS id, entity_id, token_number, statement_type, financial_year, quarter,
                   form_type, date_of_filing AS filing_date,
                   COALESCE(NULLIF(status, ''), '-') AS traces_status,
                   status_as_on_date, remarks
            FROM {table_name}
            WHERE entity_id = :entity_id
            ORDER BY updated_at DESC, created_at DESC
            LIMIT 500
        """),
        {"entity_id": entity_id},
    ).mappings().all()
    return [dict(row) for row in rows]


def _merge_statement_rows(connection, entity_id: str) -> list[dict]:
    status_rows = _select_statement_rows(connection, "traces_statement_status_rows", entity_id)
    last3_rows = _select_statement_rows(connection, "traces_statement_last3_rows", entity_id)
    merged: dict[str, dict] = {}

    for source_row in [*status_rows, *last3_rows]:
        token = str(source_row.get("token_number") or "").strip()
        if not token:
            continue
        if token not in merged:
            merged[token] = {
                **source_row,
                "traces_status": source_row.get("traces_status") or "-",
            }
            continue

        existing = merged[token]
        for key, value in source_row.items():
            if key == "traces_status":
                if (not existing.get(key) or existing.get(key) == "-") and value:
                    existing[key] = value
                continue
            if existing.get(key) in (None, "") and value not in (None, ""):
                existing[key] = value

    return list(merged.values())[:500]


def _update_account_status(entity_id: str, status: str, tan_number: str | None = None, user_id: int | None = None) -> None:
    with engine.begin() as connection:
        if tan_number:
            connection.execute(
                text("""
                    INSERT INTO trace_accounts (user_id, entity_id, tan_number, traces_username, session_status, cookie_path, last_login_at, updated_at)
                    VALUES (:user_id, :entity_id, :tan_number, :traces_username, :session_status, :cookie_path, NOW(), NOW())
                """),
                {
                    "user_id": user_id,
                    "entity_id": entity_id,
                    "tan_number": tan_number,
                    "traces_username": tan_number,
                    "session_status": status,
                    "cookie_path": _entity_session_relative_path(entity_id),
                },
            )
            return

        connection.execute(
            text("""
                UPDATE trace_accounts
                SET session_status = :status, updated_at = NOW()
                WHERE id = (
                    SELECT id FROM trace_accounts
                    WHERE entity_id = :entity_id
                    AND (:user_id IS NULL OR user_id = :user_id)
                    ORDER BY updated_at DESC NULLS LAST, id DESC
                    LIMIT 1
                )
            """),
            {"entity_id": entity_id, "status": status, "user_id": user_id},
        )


def fast_session_status(entity_id: str, user_id: int | None = None) -> dict:
    """Return runtime TRACES status without starting Playwright or doing DOM checks."""
    _assert_entity_access(entity_id, user_id)
    safe_inactive = {
        "entityId": entity_id,
        "tanNumber": None,
        "sessionStatus": STATUS_INACTIVE,
        "apiStatus": STATUS_INACTIVE,
        "lastLoginAt": None,
        "hasValidSession": False,
        "complianceReady": False,
        "sessionKey": None,
        "currentModule": None,
        "isBusy": False,
        "currentActionName": None,
    }
    if not _is_node_server_alive():
        return safe_inactive

    node_result = _run_json_request(
        "/api/traces/session-status",
        {"entityId": entity_id, "userId": _node_user_id(entity_id)},
        timeout=5.0,
    )
    node_success = bool(node_result.get("success"))
    node_status = str(node_result.get("status") or "").upper()
    node_active = node_success and bool(node_result.get("active"))
    node_compliance_ready = node_success and bool(node_result.get("complianceReady"))
    has_live_session = node_success and node_active and node_compliance_ready and node_status == STATUS_ACTIVE
    if not has_live_session:
        return {
            **safe_inactive,
            "sessionKey": node_result.get("sessionKey"),
            "currentModule": node_result.get("currentModule"),
            "isBusy": bool(node_result.get("isBusy")),
            "currentActionName": node_result.get("currentActionName"),
        }

    return {
        "entityId": entity_id,
        "tanNumber": node_result.get("tanNumber"),
        "sessionStatus": STATUS_ACTIVE,
        "apiStatus": STATUS_ACTIVE,
        "lastLoginAt": node_result.get("lastActiveAt"),
        "lastCheckedAt": datetime.now(timezone.utc).isoformat(),
        "hasValidSession": True,
        "complianceReady": True,
        "sessionKey": node_result.get("sessionKey"),
        "currentModule": node_result.get("currentModule"),
        "isBusy": bool(node_result.get("isBusy")),
        "currentActionName": node_result.get("currentActionName"),
    }


def session_status(entity_id: str, user_id: int | None = None) -> dict:
    _assert_entity_access(entity_id, user_id)
    safe_inactive = {
        "entityId": entity_id,
        "tanNumber": None,
        "sessionStatus": STATUS_INACTIVE,
        "lastLoginAt": None,
        "hasValidSession": False,
        "complianceReady": False,
        "sessionKey": None,
        "currentModule": None,
        "isBusy": False,
        "currentActionName": None,
    }
    ensure_traces_node_server()
    node_result = _run_json_request("/api/traces/session-status", {"entityId": entity_id, "userId": _node_user_id(entity_id)}, timeout=20.0)
    node_success = bool(node_result.get("success"))
    node_active = node_success and bool(node_result.get("active"))
    node_logged_in = node_success and bool(node_result.get("loggedIn"))
    node_compliance_ready = node_success and bool(node_result.get("complianceReady"))
    node_status = str(node_result.get("status") or "").upper()
    node_tan = node_result.get("tanNumber")
    node_last_active = node_result.get("lastActiveAt")
    node_live_session = bool(
        node_success
        and node_active
        and node_compliance_ready
        and node_status == STATUS_ACTIVE
    )

    if node_live_session:
        print(
            f"[traces][status] entity={entity_id} user={user_id} node_status={node_status} "
            f"node_active={node_active} node_logged_in={node_logged_in} node_compliance_ready={node_compliance_ready} -> ACTIVE"
        )
        try:
            ensure_traces_tables()
            _update_account_status(entity_id, STATUS_ACTIVE, user_id=user_id)
            with engine.begin() as connection:
                updated_sessions = connection.execute(
                    text("""
                        UPDATE trace_sessions
                        SET status = 'ACTIVE',
                            is_active = TRUE,
                            closed_at = NULL,
                            last_active_at = NOW()
                        WHERE entity_id = :entity_id
                          AND (:user_id IS NULL OR user_id = :user_id)
                    """),
                    {"entity_id": entity_id, "user_id": user_id},
                )
                if updated_sessions.rowcount == 0:
                    connection.execute(
                        text("""
                            INSERT INTO trace_sessions (user_id, entity_id, status, started_at, last_active_at, closed_at, is_active, created_at)
                            VALUES (:user_id, :entity_id, 'ACTIVE', NOW(), NOW(), NULL, TRUE, NOW())
                        """),
                        {"user_id": user_id, "entity_id": entity_id},
                    )
        except Exception as sync_error:
            print(f"[traces][status] non-fatal ACTIVE sync issue for entity={entity_id}, user={user_id}: {sync_error}")

        return {
            "entityId": entity_id,
            "tanNumber": node_tan,
            "sessionStatus": STATUS_ACTIVE,
            "lastLoginAt": node_last_active,
            "hasValidSession": True,
            "complianceReady": node_compliance_ready or node_status == STATUS_ACTIVE,
            "sessionKey": node_result.get("sessionKey"),
            "currentModule": node_result.get("currentModule"),
            "isBusy": bool(node_result.get("isBusy")),
            "currentActionName": node_result.get("currentActionName"),
        }

    try:
        ensure_traces_tables()
        with engine.begin() as connection:
            row = connection.execute(
                text("""
                    SELECT tan_number, last_login_at, cookie_path
                    FROM trace_accounts
                    WHERE entity_id = :entity_id
                      AND (:user_id IS NULL OR user_id = :user_id)
                    ORDER BY updated_at DESC NULLS LAST, id DESC
                    LIMIT 1
                """),
                {"entity_id": entity_id, "user_id": user_id},
            ).mappings().first()
            session_row = connection.execute(
                text("""
                    SELECT status, is_active, closed_at
                    FROM trace_sessions
                    WHERE entity_id = :entity_id
                      AND (:user_id IS NULL OR user_id = :user_id)
                    ORDER BY created_at DESC, id DESC
                    LIMIT 1
                """),
                {"entity_id": entity_id, "user_id": user_id},
            ).mappings().first()

        db_active_session = False
        next_status = STATUS_INACTIVE
        print(
            f"[traces][status] entity={entity_id} user={user_id} node_status={node_status or 'UNKNOWN'} "
            f"db_active_session={db_active_session} -> {next_status}"
        )
        return {
            "entityId": entity_id,
            "tanNumber": row["tan_number"] if row else None,
            "sessionStatus": next_status,
            "lastLoginAt": row["last_login_at"].isoformat() if row and row["last_login_at"] else None,
            "hasValidSession": False,
            "complianceReady": False,
            "sessionKey": node_result.get("sessionKey"),
            "currentModule": node_result.get("currentModule"),
            "isBusy": bool(node_result.get("isBusy")),
            "currentActionName": node_result.get("currentActionName"),
        }
    except Exception as error:
        print(f"[traces][status] fallback INACTIVE for entity={entity_id}, user={user_id}, error={error}")
        return safe_inactive


def login(entity_id: str, tan_number: str | None = None, user_id: int | None = None) -> dict:
    _assert_entity_access(entity_id, user_id)
    ensure_traces_tables()
    ensure_traces_node_server()

    clean_tan = (tan_number or "").strip().upper()
    node_payload = {"entityId": entity_id, "userId": _node_user_id(entity_id)}
    if clean_tan:
        node_payload["tanNumber"] = clean_tan
    result = _run_json_request("/api/traces/open-login", node_payload, timeout=240.0)
    print(f"[traces][login] entity={entity_id} has_tan={bool(clean_tan)} result_success={result.get('success')}")

    with engine.begin() as connection:
        connection.execute(
            text("""
                INSERT INTO trace_accounts (user_id, entity_id, tan_number, traces_username, session_status, cookie_path, last_login_at, updated_at)
                VALUES (:user_id, :entity_id, :tan_number, :traces_username, :session_status, :cookie_path, :last_login_at, NOW())
            """),
            {
                "user_id": user_id,
                "entity_id": entity_id,
                "tan_number": clean_tan,
                "traces_username": clean_tan or None,
                # Opening login browser is not equal to successful TRACES login.
                "session_status": STATUS_INACTIVE,
                "cookie_path": _entity_session_relative_path(entity_id),
                "last_login_at": datetime.now(timezone.utc),
            },
        )
        connection.execute(
            text("""
                INSERT INTO trace_sessions (user_id, entity_id, status, started_at, last_active_at, session_path, expires_at, is_active)
                VALUES (:user_id, :entity_id, :status, NOW(), NOW(), :session_path, :expires_at, TRUE)
            """),
            {
                "user_id": user_id,
                "entity_id": entity_id,
                "status": STATUS_INACTIVE,
                "session_path": _entity_session_relative_path(entity_id),
                "expires_at": None,
            },
        )

    _insert_job_log(entity_id, "login", "success" if result.get("success") else "failed", result.get("message", ""), user_id=user_id)
    return result


def refresh_login_captcha(entity_id: str, user_id: int | None = None) -> dict:
    _assert_entity_access(entity_id, user_id)
    ensure_traces_node_server()
    result = _run_json_request(
        "/api/traces/captcha/refresh",
        {"entityId": entity_id, "userId": _node_user_id(entity_id)},
        timeout=60.0,
    )
    return result


def submit_assisted_login(entity_id: str, tan_number: str | None, password: str, captcha_value: str, user_id: int | None = None) -> dict:
    _assert_entity_access(entity_id, user_id)
    ensure_traces_tables()
    ensure_traces_node_server()
    clean_tan = (tan_number or "").strip().upper()
    result = _run_json_request(
        "/api/traces/submit-login",
        {
            "entityId": entity_id,
            "userId": _node_user_id(entity_id),
            "tanNumber": clean_tan,
            "password": password,
            "captchaValue": captcha_value,
        },
        timeout=240.0,
    )
    if result.get("success"):
        _update_account_status(entity_id, STATUS_ACTIVE, tan_number=clean_tan or None, user_id=user_id)
    _insert_job_log(
        entity_id,
        "assisted_login",
        "success" if result.get("success") else "failed",
        result.get("message") or result.get("error") or "Assisted login completed",
        user_id=user_id,
    )
    return result


def fetch_downloads(entity_id: str, payload: dict, user_id: int | None = None) -> dict:
    try:
        _assert_entity_access(entity_id, user_id)
        ensure_traces_tables()
        ensure_traces_node_server()
    except Exception as error:
        print(f"[traces][downloads-fetch] startup/access failed; returning DB cache if possible: entity={entity_id}, user={user_id}, error={error}")
        try:
            cache = get_downloads_cache(entity_id, user_id=user_id, skip_access_check=True)
            cache_rows = cache.get("rows", [])
        except Exception as cache_error:
            print(f"[traces][downloads-fetch] DB cache fallback failed: entity={entity_id}, user={user_id}, error={cache_error}")
            cache_rows = []
        return {
            "success": True,
            "source": "DB_CACHE",
            "rows": cache_rows,
            "count": len(cache_rows),
            "cachedOnly": True,
            "sessionStatus": STATUS_INACTIVE,
            "error": str(error),
        }

    current_status = session_status(entity_id, user_id=user_id)
    node_status = str(current_status.get("sessionStatus") or "").upper()
    has_active_session = node_status == STATUS_ACTIVE and bool(current_status.get("hasValidSession"))
    print(
        f"[traces][downloads-fetch] session check entity={entity_id} user={user_id} "
        f"node_status={node_status or 'UNKNOWN'} complianceReady={current_status.get('complianceReady')} "
        f"hasActiveSession={has_active_session}"
    )

    mode = payload.get("mode", "viewAll")
    traces_active = has_active_session
    fallback_to_cache_on_error = bool(payload.get("fallbackToCacheOnError", True))
    if traces_active:
        filters = {
            "mode": mode,
            "requestNumber": payload.get("request_number"),
            "fromDate": payload.get("from_date"),
            "toDate": payload.get("to_date"),
        }
        result = _run_json_request("/api/traces/fetch-rows", {"entityId": entity_id, "userId": _node_user_id(entity_id), "filters": filters}, timeout=300.0)
        if not result.get("success") and not fallback_to_cache_on_error:
            return {
                "success": False,
                "status_code": int(result.get("status_code") or 400),
                "error": result.get("error") or "Failed to fetch rows from TRACES live session",
                "source": "TRACES_LIVE",
                "cachedOnly": False,
                "sessionStatus": STATUS_ACTIVE,
            }
        if not result.get("success") and fallback_to_cache_on_error:
            cache = get_downloads_cache(entity_id, user_id=user_id)
            cache_rows = cache.get("rows", [])
            live_error = result.get("error") or "Live TRACES fetch failed"
            return {
                "success": True,
                "rows": cache_rows,
                "count": len(cache_rows),
                "source": "DB_CACHE",
                "cachedOnly": True,
                "sessionStatus": STATUS_ACTIVE,
                "error": live_error,
                "message": f"Loaded {len(cache_rows)} cached rows (live fetch failed: {live_error}).",
            }
    else:
        result = {"success": True, "rows": [], "cachedOnly": True}
    live_request_numbers: set[str] = set()

    try:
        with engine.begin() as connection:
            request_id = connection.execute(
                text("""
                    INSERT INTO trace_download_requests (user_id, entity_id, request_type, fy, quarter, form_type, status, request_reference, created_by)
                    VALUES (:user_id, :entity_id, :request_type, :fy, :quarter, :form_type, :status, :request_reference, :created_by)
                    RETURNING id
                """),
                {
                    "user_id": user_id,
                    "entity_id": entity_id,
                    "request_type": payload.get("download_type") or "requested-downloads",
                    "fy": payload.get("financial_year"),
                    "quarter": payload.get("quarter"),
                    "form_type": payload.get("form_type"),
                    "status": "success" if result.get("success") else "failed",
                    "request_reference": payload.get("request_number"),
                    "created_by": payload.get("created_by") or "system",
                },
            ).scalar_one()

            if traces_active:
                upserted_count = 0
                live_rows = result.get("rows") or []
                print(f"[traces] Saving rows to DB: {len(live_rows)}")
                for row in live_rows:
                    values = row.get("values") or {}
                    request_number = (
                        row.get("requestNumber")
                        or values.get("Request Number")
                        or row.get("request_number")
                    )
                    request_date = (
                        row.get("requestDate")
                        or values.get("Request Date")
                        or row.get("request_date")
                    )
                    financial_year = (
                        row.get("financialYear")
                        or values.get("Financial Year")
                        or row.get("financial_year")
                    )
                    quarter = row.get("quarter") or values.get("Quarter")
                    form_type = (
                        row.get("formType")
                        or values.get("Form Type")
                        or row.get("form_type")
                    )
                    file_processed = (
                        row.get("fileProcessed")
                        or values.get("File Processed")
                        or row.get("file_processed")
                    )
                    traces_status = row.get("status") or values.get("Status") or row.get("traces_status")
                    if not request_number:
                        continue
                    live_request_numbers.add(str(request_number))

                    params = {
                        "entity_id": entity_id,
                        "user_id": user_id,
                        "request_id": request_id,
                        "request_date": request_date,
                        "request_number": request_number,
                        "financial_year": financial_year,
                        "quarter": quarter,
                        "form_type": form_type,
                        "file_processed": file_processed,
                        "traces_status": traces_status,
                        "local_file_status": "NOT_DOWNLOADED",
                        "file_name": None,
                        "file_path": None,
                        "download_type": payload.get("download_type") or "requested-downloads",
                        "status": traces_status or "Processing",
                        "downloaded_at": None,
                    }
                    updated = connection.execute(
                        text("""
                            UPDATE trace_downloads
                            SET request_date = :request_date,
                                financial_year = :financial_year,
                                quarter = :quarter,
                                form_type = :form_type,
                                file_processed = :file_processed,
                                traces_status = :traces_status,
                                download_type = :download_type,
                                status = :status,
                                request_id = :request_id,
                                user_id = :user_id,
                                updated_at = NOW()
                            WHERE entity_id = :entity_id
                              AND request_number = :request_number
                        """),
                        params,
                    )
                    if updated.rowcount == 0:
                        connection.execute(
                            text("""
                                INSERT INTO trace_downloads (
                                    user_id, entity_id, request_id, request_date, request_number, financial_year, quarter,
                                    form_type, file_processed, traces_status, local_file_status, file_name, file_path,
                                    download_type, status, downloaded_at, created_at, updated_at
                                ) VALUES (
                                    :user_id, :entity_id, :request_id, :request_date, :request_number, :financial_year, :quarter,
                                    :form_type, :file_processed, :traces_status, :local_file_status, :file_name, :file_path,
                                    :download_type, :status, :downloaded_at, NOW(), NOW()
                                )
                            """),
                            params,
                        )
                    cache_updated = connection.execute(
                        text("""
                            UPDATE requested_download_rows_cache
                            SET request_date = :request_date,
                                financial_year = :financial_year,
                                quarter = :quarter,
                                form_type = :form_type,
                                file_processed = :file_processed,
                                status = :status,
                                row_data = CAST(:row_data AS JSONB),
                                fetched_at = NOW(),
                                updated_at = NOW()
                            WHERE user_id = :user_id
                              AND entity_id = :entity_id
                              AND request_number = :request_number
                        """),
                        {
                            "user_id": user_id or 0,
                            "entity_id": entity_id,
                            "request_date": request_date,
                            "request_number": request_number,
                            "financial_year": financial_year,
                            "quarter": quarter,
                            "form_type": form_type,
                            "file_processed": file_processed,
                            "status": traces_status,
                            "row_data": json.dumps({
                                **(values if isinstance(values, dict) else {}),
                                "Request Date": request_date,
                                "Request Number": request_number,
                                "Financial Year": financial_year,
                                "Quarter": quarter,
                                "Form Type": form_type,
                                "File Processed": file_processed,
                                "Status": traces_status,
                            }),
                        },
                    )
                    if cache_updated.rowcount == 0:
                        connection.execute(
                        text("""
                            INSERT INTO requested_download_rows_cache (
                                user_id, entity_id, request_date, request_number, financial_year, quarter,
                                form_type, file_processed, status, row_data, fetched_at, created_at, updated_at
                            ) VALUES (
                                :user_id, :entity_id, :request_date, :request_number, :financial_year, :quarter,
                                :form_type, :file_processed, :status, CAST(:row_data AS JSONB), NOW(), NOW(), NOW()
                            )
                        """),
                        {
                            "user_id": user_id or 0,
                            "entity_id": entity_id,
                            "request_date": request_date,
                            "request_number": request_number,
                            "financial_year": financial_year,
                            "quarter": quarter,
                            "form_type": form_type,
                            "file_processed": file_processed,
                            "status": traces_status,
                            "row_data": json.dumps({
                                **(values if isinstance(values, dict) else {}),
                                "Request Date": request_date,
                                "Request Number": request_number,
                                "Financial Year": financial_year,
                                "Quarter": quarter,
                                "Form Type": form_type,
                                "File Processed": file_processed,
                                "Status": traces_status,
                            }),
                        },
                    )
                    connection.execute(
                        text("""
                            INSERT INTO traces_requested_downloads (
                                entity_id, request_number, request_date, financial_year, quarter,
                                form_type, file_processed, status, remarks, traces_user_id, raw_payload, created_at, updated_at
                            ) VALUES (
                                :entity_id, :request_number, :request_date, :financial_year, :quarter,
                                :form_type, :file_processed, :status, :remarks, :traces_user_id, CAST(:raw_payload AS JSONB), NOW(), NOW()
                            )
                            ON CONFLICT (entity_id, request_number) DO UPDATE SET
                                request_date = EXCLUDED.request_date,
                                financial_year = EXCLUDED.financial_year,
                                quarter = EXCLUDED.quarter,
                                form_type = EXCLUDED.form_type,
                                file_processed = EXCLUDED.file_processed,
                                status = EXCLUDED.status,
                                remarks = EXCLUDED.remarks,
                                traces_user_id = EXCLUDED.traces_user_id,
                                raw_payload = EXCLUDED.raw_payload,
                                updated_at = NOW()
                        """),
                        {
                            "entity_id": entity_id,
                            "request_number": request_number,
                            "request_date": request_date,
                            "financial_year": financial_year,
                            "quarter": quarter,
                            "form_type": form_type,
                            "file_processed": file_processed,
                            "status": traces_status,
                            "remarks": row.get("remarks"),
                            "traces_user_id": _node_user_id(entity_id),
                            "raw_payload": json.dumps(row),
                        },
                    )
                    upserted_count += 1
                print(f"[traces] DB upsert rows count: {upserted_count}")

            rows = connection.execute(
                text("""
                    SELECT id, entity_id, request_date, request_number, financial_year, quarter, form_type,
                           file_processed, traces_status, local_file_status, file_name, file_path, downloaded_at
                    FROM trace_downloads
                    WHERE entity_id = :entity_id
                    AND (:user_id IS NULL OR user_id = :user_id)
                    ORDER BY updated_at DESC, id DESC
                    LIMIT 500
                """),
                {"entity_id": entity_id, "user_id": user_id},
            ).mappings().all()
    except Exception as error:
        print(f"[traces][downloads_fetch] fallback to cache due to error: entity={entity_id}, user={user_id}, error={error}")
        try:
            cache = get_downloads_cache(entity_id, user_id=user_id)
            cache_rows = cache.get("rows", [])
        except Exception as cache_error:
            print(f"[traces][downloads_fetch] DB cache fallback failed: entity={entity_id}, user={user_id}, error={cache_error}")
            cache_rows = []
        source = "DB_CACHE"
        session_status_value = STATUS_ACTIVE if traces_active else STATUS_INACTIVE
        return {
            "success": True,
            "rows": cache_rows,
            "count": len(cache_rows),
            "source": source,
            "message": (
                f"Loaded {len(cache_rows)} cached rows (live fetch failed)."
                if traces_active
                else ("No requested download rows found" if len(cache_rows) == 0 else None)
            ),
            "error": str(error),
            "sessionStatus": session_status_value,
            "cachedOnly": True,
        }

    filtered_rows = [dict(r) for r in rows]
    if traces_active and bool(result.get("success")):
        if live_request_numbers:
            filtered_rows = [
                r for r in filtered_rows
                if str(r.get("request_number") or "") in live_request_numbers
            ]
        else:
            filtered_rows = []

    if not traces_active:
        mode_value = (mode or "viewAll").strip()
        request_number = (payload.get("request_number") or "").strip().lower()
        from_date = (payload.get("from_date") or "").strip()
        to_date = (payload.get("to_date") or "").strip()

        if mode_value == "requestNumber" and request_number:
            filtered_rows = [r for r in filtered_rows if request_number in str(r.get("request_number") or "").lower()]
        elif mode_value == "dateRange" and from_date and to_date:
            filtered_rows = [
                r for r in filtered_rows
                if from_date <= str(r.get("request_date") or "") <= to_date
            ]

    _insert_job_log(
        entity_id,
        "downloads_fetch",
        "success" if result.get("success") else "failed",
        result.get("error") or ("Loaded cached rows (session inactive)" if not traces_active else "Rows fetched"),
        user_id=user_id,
    )

    response_session_status = STATUS_ACTIVE if traces_active else STATUS_INACTIVE
    response = {
        "success": bool(result.get("success")),
        "rows": filtered_rows,
        "count": len(filtered_rows),
        "source": "TRACES_LIVE" if traces_active else "CACHE",
        "message": (
            (f"Loaded {len(filtered_rows)} cached rows (TRACES session inactive)." if not traces_active else None)
            or ("No requested download rows found" if len(filtered_rows) == 0 else None)
        ),
        "error": result.get("error"),
        "sessionStatus": response_session_status,
        "cachedOnly": not traces_active,
    }
    print(f"[traces] API returning rows count: {len(filtered_rows)}")
    return response


def _load_download_row(entity_id: str, download_id: int, user_id: int | None = None) -> dict | None:
    with engine.begin() as connection:
        row = connection.execute(
            text("""
                SELECT id, entity_id, request_number, file_name, file_path, local_file_status
                FROM trace_downloads
                WHERE id = :id AND entity_id = :entity_id
                AND (:user_id IS NULL OR user_id = :user_id)
                LIMIT 1
            """),
            {"id": download_id, "entity_id": entity_id, "user_id": user_id},
        ).mappings().first()
    return dict(row) if row else None


def resolve_download_request_number(entity_id: str, download_id: int, user_id: int | None = None) -> str | None:
    row = _load_download_row(entity_id, download_id, user_id=user_id)
    if not row:
        return None
    value = str(row.get("request_number") or "").strip()
    return value or None


def download_file(entity_id: str, download_id: int, user_id: int | None = None) -> dict:
    _assert_entity_access(entity_id, user_id)
    ensure_traces_tables()
    ensure_traces_node_server()
    current_status = session_status(entity_id, user_id=user_id)
    if current_status.get("sessionStatus") != STATUS_ACTIVE:
        return {
            "success": False,
            "status_code": 400,
            "error": "TRACES login required for live download",
        }

    row = _load_download_row(entity_id, download_id, user_id=user_id)
    if not row:
        return {"success": False, "status_code": 404, "error": "Download row not found"}
    if not row.get("request_number"):
        return {"success": False, "status_code": 400, "error": "Request Number missing for selected row"}

    result = _run_json_request(
        "/api/traces/download-row",
        {"entityId": entity_id, "userId": _node_user_id(entity_id), "requestNumber": row["request_number"]},
        timeout=300.0,
    )

    if not result.get("success"):
        _insert_job_log(entity_id, "downloads_download", "failed", str(result.get("error") or "Download failed"), user_id=user_id)
        return result

    source_path = Path(result.get("filePath") or "")
    archive_root = _archive_dir(user_id or 0, entity_id)
    archive_root.mkdir(parents=True, exist_ok=True)
    stored_file_name = f"{int(time.time())}_{source_path.name}" if source_path.name else f"{int(time.time())}.zip"
    archive_path = archive_root / stored_file_name
    if source_path.exists():
        shutil.copy2(source_path, archive_path)
        file_size = archive_path.stat().st_size
        try:
            source_path.unlink()
        except Exception:
            pass
    else:
        file_size = None

    with engine.begin() as connection:
        connection.execute(
            text("""
                UPDATE trace_downloads
                SET local_file_status = 'DOWNLOADED',
                    file_name = :file_name,
                    file_path = :file_path,
                    downloaded_at = NOW(),
                    updated_at = NOW()
                WHERE id = :id AND entity_id = :entity_id
            """),
            {
                "id": download_id,
                "entity_id": entity_id,
                "file_name": result.get("originalFileName"),
                "file_path": str(archive_path),
            },
        )
        connection.execute(
            text("""
                INSERT INTO downloaded_documents (
                    user_id, entity_id, request_number, financial_year, quarter, form_type,
                    file_processed, status, row_data, stored_file_name, original_file_name,
                    file_path, file_size, downloaded_at, created_at, updated_at
                )
                SELECT
                    :user_id, td.entity_id, td.request_number, td.financial_year, td.quarter, td.form_type,
                    td.file_processed, td.traces_status,
                    jsonb_build_object(
                        'request_date', td.request_date,
                        'request_number', td.request_number,
                        'financial_year', td.financial_year,
                        'quarter', td.quarter,
                        'form_type', td.form_type,
                        'file_processed', td.file_processed,
                        'status', td.traces_status
                    ),
                    :stored_file_name, :original_file_name, :archive_path, :file_size, NOW(), NOW(), NOW()
                FROM trace_downloads td
                WHERE td.id = :id AND td.entity_id = :entity_id
                LIMIT 1
            """),
            {
                "user_id": user_id or 0,
                "id": download_id,
                "entity_id": entity_id,
                "stored_file_name": stored_file_name,
                "original_file_name": result.get("originalFileName"),
                "archive_path": str(archive_path),
                "file_size": file_size,
            },
        )
        connection.execute(
            text("""
                INSERT INTO traces_download_history (
                    entity_id, request_number, file_name, storage_path, mime_type, downloaded_at, downloaded_by, metadata, created_at, updated_at
                )
                SELECT
                    td.entity_id,
                    td.request_number,
                    :file_name,
                    :storage_path,
                    'application/zip',
                    NOW(),
                    :downloaded_by,
                    jsonb_build_object(
                        'financial_year', td.financial_year,
                        'quarter', td.quarter,
                        'form_type', td.form_type,
                        'file_processed', td.file_processed,
                        'status', td.traces_status,
                        'source', 'traces_live_download'
                    ),
                    NOW(),
                    NOW()
                FROM trace_downloads td
                WHERE td.id = :id AND td.entity_id = :entity_id
                ON CONFLICT (entity_id, request_number) DO UPDATE SET
                    file_name = EXCLUDED.file_name,
                    storage_path = EXCLUDED.storage_path,
                    mime_type = EXCLUDED.mime_type,
                    downloaded_at = NOW(),
                    downloaded_by = EXCLUDED.downloaded_by,
                    metadata = EXCLUDED.metadata,
                    updated_at = NOW()
            """),
            {
                "entity_id": entity_id,
                "id": download_id,
                "file_name": result.get("originalFileName"),
                "storage_path": str(archive_path),
                "downloaded_by": user_id,
            },
        )

    _insert_job_log(entity_id, "downloads_download", "success", f"Downloaded {row['request_number']}", user_id=user_id)
    return {"success": True, "archivePath": str(archive_path), "fileName": result.get("originalFileName")}


def redownload_file(entity_id: str, download_id: int, user_id: int | None = None) -> dict:
    _assert_entity_access(entity_id, user_id)
    ensure_traces_tables()
    row = _load_download_row(entity_id, download_id, user_id=user_id)
    if not row:
        return {"success": False, "status_code": 404, "error": "Download row not found"}
    if row.get("local_file_status") == "DOWNLOADED" and row.get("file_path"):
        path_obj = Path(row["file_path"])
        if path_obj.exists():
            _insert_job_log(entity_id, "downloads_redownload", "success", f"File already exists for row {download_id}", user_id=user_id)
            return {"success": True, "fromCache": True, "filePath": str(path_obj), "fileName": row.get("file_name")}
    return download_file(entity_id, download_id, user_id=user_id)


def logout(entity_id: str, user_id: int | None = None) -> dict:
    _assert_entity_access(entity_id, user_id)
    ensure_traces_tables()
    ensure_traces_node_server()
    result = _run_json_request("/api/traces/close-session", {"entityId": entity_id, "userId": _node_user_id(entity_id)}, timeout=60.0)
    _update_account_status(entity_id, STATUS_INACTIVE, user_id=user_id)
    with engine.begin() as connection:
        connection.execute(
            text("""
                UPDATE trace_sessions
                SET status = :status, last_active_at = NOW(), closed_at = NOW(), is_active = FALSE
                WHERE entity_id = :entity_id
                AND (:user_id IS NULL OR user_id = :user_id)
                AND is_active = TRUE
            """),
            {"status": STATUS_INACTIVE, "entity_id": entity_id, "user_id": user_id},
        )
    _insert_job_log(entity_id, "logout", "success" if result.get("success") else "failed", result.get("error") or "Session closed", user_id=user_id)
    return {"success": bool(result.get("success"))}


def delete_download(entity_id: str, download_id: int, user_id: int | None = None) -> dict:
    _assert_entity_access(entity_id, user_id)
    ensure_traces_tables()
    row = _load_download_row(entity_id, download_id, user_id=user_id)
    if not row:
        return {"success": False, "status_code": 404, "error": "Download row not found"}

    file_path = row.get("file_path")
    if file_path:
        try:
            path_obj = Path(file_path)
            if path_obj.exists():
                path_obj.unlink()
        except Exception:
            pass

    with engine.begin() as connection:
        connection.execute(
            text("""
                UPDATE trace_downloads
                SET local_file_status = 'DELETED',
                    file_name = NULL,
                    file_path = NULL,
                    updated_at = NOW()
                WHERE id = :id AND entity_id = :entity_id
                AND (:user_id IS NULL OR user_id = :user_id)
            """),
            {"id": download_id, "entity_id": entity_id, "user_id": user_id},
        )

    _insert_job_log(entity_id, "downloads_delete", "success", f"Deleted local file for row {download_id}", user_id=user_id)
    return {"success": True}


def fetch_statements(entity_id: str, payload: dict, user_id: int | None = None) -> dict:
    _assert_entity_access(entity_id, user_id)
    ensure_traces_tables()
    ensure_traces_node_server()
    current_status = session_status(entity_id, user_id=user_id)
    traces_active = current_status.get("sessionStatus") == STATUS_ACTIVE

    mode = _normalize_statement_mode(payload.get("mode", "viewAll"))
    target_table = _statement_filter_table(mode)

    if mode == "viewAll":
        with engine.begin() as connection:
            rows = _merge_statement_rows(connection, entity_id)
        return {
            "success": True,
            "rows": rows,
            "error": None,
            "sessionStatus": current_status.get("sessionStatus"),
            "cachedOnly": True,
            "source": "DB_MERGED",
            "mode": mode,
        }

    if traces_active:
        filters = {
            "mode": mode,
            "tokenNumber": payload.get("token_number"),
            "financialYear": payload.get("financial_year"),
            "finYear": payload.get("financial_year"),
            "quarter": payload.get("quarter"),
            "qrtr": payload.get("quarter"),
            "formType": payload.get("form_type"),
            "frmType": payload.get("form_type"),
            "status": payload.get("status") or payload.get("statement_status"),
            "statementStatus": payload.get("status") or payload.get("statement_status"),
        }
        result = _run_json_request("/api/traces/statement-status", {"entityId": entity_id, "userId": _node_user_id(entity_id), "filters": filters}, timeout=300.0)
    else:
        result = {"success": True, "rows": [], "cachedOnly": True}

    try:
        with engine.begin() as connection:
            if traces_active:
                for row in (result.get("rows") or []):
                    values = row.get("values") or {}
                    token_number = (
                        row.get("tokenNumber")
                        or values.get("Token Number")
                        or row.get("token_number")
                    )
                    statement_type = row.get("statementType") or values.get("Statement Type") or row.get("statement_type")
                    financial_year = row.get("financialYear") or values.get("Financial Year") or row.get("financial_year")
                    quarter = row.get("quarter") or values.get("Quarter")
                    form_type = row.get("formType") or values.get("Form Type") or row.get("form_type")
                    filing_date = row.get("dateOfFiling") or values.get("Date of Filing") or row.get("filing_date")
                    traces_status = row.get("status") or values.get("Status") or row.get("traces_status")
                    status_as_on_date = row.get("statusAsOnDate") or values.get("Status As On Date") or row.get("status_as_on_date")
                    remarks = row.get("remarks") or values.get("Remarks")
                    if not token_number:
                        continue
                    stmt_updated = connection.execute(
                        text("""
                            UPDATE trace_statement_status
                            SET statement_type = :statement_type,
                                financial_year = :financial_year,
                                quarter = :quarter,
                                form_type = :form_type,
                                filing_date = :filing_date,
                                traces_status = :traces_status,
                                status_as_on_date = :status_as_on_date,
                                remarks = :remarks,
                                user_id = :user_id,
                                updated_at = NOW()
                            WHERE entity_id = :entity_id
                              AND token_number = :token_number
                        """),
                        {
                            "user_id": user_id,
                            "entity_id": entity_id,
                            "token_number": token_number,
                            "statement_type": statement_type,
                            "financial_year": financial_year,
                            "quarter": quarter,
                            "form_type": form_type,
                            "filing_date": filing_date,
                            "traces_status": traces_status,
                            "status_as_on_date": status_as_on_date,
                            "remarks": remarks,
                        },
                    )
                    if stmt_updated.rowcount == 0:
                        connection.execute(
                        text("""
                            INSERT INTO trace_statement_status (
                              user_id, entity_id, token_number, statement_type, financial_year, quarter,
                              form_type, filing_date, traces_status, status_as_on_date, remarks, created_at, updated_at
                            ) VALUES (
                              :user_id, :entity_id, :token_number, :statement_type, :financial_year, :quarter,
                              :form_type, :filing_date, :traces_status, :status_as_on_date, :remarks, NOW(), NOW()
                            )
                        """),
                        {
                            "user_id": user_id,
                            "entity_id": entity_id,
                            "token_number": token_number,
                            "statement_type": statement_type,
                            "financial_year": financial_year,
                            "quarter": quarter,
                            "form_type": form_type,
                            "filing_date": filing_date,
                            "traces_status": traces_status,
                            "status_as_on_date": status_as_on_date,
                            "remarks": remarks,
                        },
                    )
                    stmt_cache_updated = connection.execute(
                        text("""
                            UPDATE statement_status_rows_cache
                            SET statement_type = :statement_type,
                                financial_year = :financial_year,
                                quarter = :quarter,
                                form_type = :form_type,
                                filing_date = :filing_date,
                                status = :status,
                                status_as_on_date = :status_as_on_date,
                                remarks = :remarks,
                                row_data = CAST(:row_data AS JSONB),
                                fetched_at = NOW(),
                                updated_at = NOW()
                            WHERE user_id = :user_id
                              AND entity_id = :entity_id
                              AND token_number = :token_number
                        """),
                        {
                            "user_id": user_id or 0,
                            "entity_id": entity_id,
                            "token_number": token_number,
                            "statement_type": statement_type,
                            "financial_year": financial_year,
                            "quarter": quarter,
                            "form_type": form_type,
                            "filing_date": filing_date,
                            "status": traces_status,
                            "status_as_on_date": status_as_on_date,
                            "remarks": remarks,
                            "row_data": json.dumps({
                                **(values if isinstance(values, dict) else {}),
                                "Token Number": token_number,
                                "Statement Type": statement_type,
                                "Financial Year": financial_year,
                                "Quarter": quarter,
                                "Form Type": form_type,
                                "Date of Filing": filing_date,
                                "Status": traces_status,
                                "Status As On Date": status_as_on_date,
                                "Remarks": remarks,
                            }),
                        },
                    )
                    if stmt_cache_updated.rowcount == 0:
                        connection.execute(
                        text("""
                            INSERT INTO statement_status_rows_cache (
                                user_id, entity_id, token_number, statement_type, financial_year, quarter,
                                form_type, filing_date, status, status_as_on_date, remarks, row_data, fetched_at, created_at, updated_at
                            ) VALUES (
                                :user_id, :entity_id, :token_number, :statement_type, :financial_year, :quarter,
                                :form_type, :filing_date, :status, :status_as_on_date, :remarks, CAST(:row_data AS JSONB), NOW(), NOW(), NOW()
                            )
                        """),
                        {
                            "user_id": user_id or 0,
                            "entity_id": entity_id,
                            "token_number": token_number,
                            "statement_type": statement_type,
                            "financial_year": financial_year,
                            "quarter": quarter,
                            "form_type": form_type,
                            "filing_date": filing_date,
                            "status": traces_status,
                            "status_as_on_date": status_as_on_date,
                            "remarks": remarks,
                            "row_data": json.dumps({
                                **(values if isinstance(values, dict) else {}),
                                "Token Number": token_number,
                                "Statement Type": statement_type,
                                "Financial Year": financial_year,
                                "Quarter": quarter,
                                "Form Type": form_type,
                                "Date of Filing": filing_date,
                                "Status": traces_status,
                                "Status As On Date": status_as_on_date,
                                "Remarks": remarks,
                            }),
                        },
                    )
                    connection.execute(
                        text("""
                            INSERT INTO traces_statement_status (
                                entity_id, token_number, statement_type, financial_year, quarter, form_type,
                                date_of_filing, status, remarks, raw_payload, created_at, updated_at
                            ) VALUES (
                                :entity_id, :token_number, :statement_type, :financial_year, :quarter, :form_type,
                                :date_of_filing, :status, :remarks, CAST(:raw_payload AS JSONB), NOW(), NOW()
                            )
                            ON CONFLICT (entity_id, token_number) DO UPDATE SET
                                statement_type = EXCLUDED.statement_type,
                                financial_year = EXCLUDED.financial_year,
                                quarter = EXCLUDED.quarter,
                                form_type = EXCLUDED.form_type,
                                date_of_filing = EXCLUDED.date_of_filing,
                                status = EXCLUDED.status,
                                remarks = EXCLUDED.remarks,
                                raw_payload = EXCLUDED.raw_payload,
                                updated_at = NOW()
                        """),
                        {
                            "entity_id": entity_id,
                            "token_number": token_number,
                            "statement_type": statement_type,
                            "financial_year": financial_year,
                            "quarter": quarter,
                            "form_type": form_type,
                            "date_of_filing": filing_date,
                            "status": traces_status,
                            "remarks": remarks,
                            "raw_payload": json.dumps(row),
                        },
                    )
                    if target_table:
                        connection.execute(
                            text(f"""
                                INSERT INTO {target_table} (
                                    entity_id, token_number, statement_type, financial_year, quarter, form_type,
                                    date_of_filing, status, status_as_on_date, remarks, raw_payload, created_at, updated_at
                                ) VALUES (
                                    :entity_id, :token_number, :statement_type, :financial_year, :quarter, :form_type,
                                    :date_of_filing, :status, :status_as_on_date, :remarks, CAST(:raw_payload AS JSONB), NOW(), NOW()
                                )
                                ON CONFLICT (entity_id, token_number) DO UPDATE SET
                                    statement_type = EXCLUDED.statement_type,
                                    financial_year = EXCLUDED.financial_year,
                                    quarter = EXCLUDED.quarter,
                                    form_type = EXCLUDED.form_type,
                                    date_of_filing = EXCLUDED.date_of_filing,
                                    status = EXCLUDED.status,
                                    status_as_on_date = EXCLUDED.status_as_on_date,
                                    remarks = EXCLUDED.remarks,
                                    raw_payload = EXCLUDED.raw_payload,
                                    updated_at = NOW()
                            """),
                            {
                                "entity_id": entity_id,
                                "token_number": token_number,
                                "statement_type": statement_type,
                                "financial_year": financial_year,
                                "quarter": quarter,
                                "form_type": form_type,
                                "date_of_filing": filing_date,
                                "status": traces_status,
                                "status_as_on_date": status_as_on_date,
                                "remarks": remarks,
                                "raw_payload": json.dumps(row),
                            },
                        )

            rows = _select_statement_rows(connection, target_table, entity_id) if target_table else _merge_statement_rows(connection, entity_id)
    except Exception as error:
        print(f"[traces][statements_fetch] fallback to cache due to error: entity={entity_id}, user={user_id}, error={error}")
        with engine.begin() as connection:
            cache_rows = _select_statement_rows(connection, target_table, entity_id) if target_table else _merge_statement_rows(connection, entity_id)
        return {
            "success": True,
            "rows": cache_rows,
            "error": None,
            "sessionStatus": current_status.get("sessionStatus"),
            "cachedOnly": True,
            "source": "DB_CACHE",
            "mode": mode,
        }

    _insert_job_log(
        entity_id,
        "statements_fetch",
        "success" if result.get("success") else "failed",
        result.get("error") or ("Loaded cached statement rows (session inactive)" if not traces_active else "Statement rows fetched"),
        user_id=user_id,
    )

    return {
        "success": bool(result.get("success")),
        "rows": [dict(r) for r in rows],
        "error": result.get("error"),
        "sessionStatus": current_status.get("sessionStatus"),
        "cachedOnly": not traces_active,
        "source": "TRACES_LIVE" if traces_active else "DB_CACHE",
        "mode": mode,
    }


def select_download_row(entity_id: str, request_number: str, user_id: int | None = None) -> dict:
    _assert_entity_access(entity_id, user_id)
    ensure_traces_tables()
    ensure_traces_node_server()
    current_status = session_status(entity_id, user_id=user_id)
    if current_status.get("sessionStatus") != STATUS_ACTIVE:
        return {"success": False, "status_code": 400, "error": "TRACES login required for live row selection"}
    result = _run_json_request(
        "/api/traces/select-row",
        {"entityId": entity_id, "userId": _node_user_id(entity_id), "requestNumber": request_number},
        timeout=120.0,
    )
    _insert_job_log(entity_id, "downloads_select_row", "success" if result.get("success") else "failed", result.get("error") or request_number, user_id=user_id)
    return result


def get_downloads_cache(entity_id: str, user_id: int | None = None, skip_access_check: bool = False) -> dict:
    if not skip_access_check:
        _assert_entity_access(entity_id, user_id)
    ensure_traces_tables()
    try:
        with engine.begin() as connection:
            rows = connection.execute(
                text("""
                    SELECT id, request_date, request_number, financial_year, quarter, form_type,
                           file_processed, status, row_data, fetched_at, updated_at
                    FROM requested_download_rows_cache
                    WHERE entity_id = :entity_id
                      AND user_id = :user_id
                    ORDER BY updated_at DESC, id DESC
                    LIMIT 500
                """),
                {"entity_id": entity_id, "user_id": user_id or 0},
            ).mappings().all()
    except Exception as error:
        print(f"[traces][downloads-cache] failed, returning empty cache: entity={entity_id}, user={user_id}, error={error}")
        rows = []
    return {"success": True, "rows": [dict(r) for r in rows]}


def get_download_history(entity_id: str, user_id: int | None = None) -> dict:
    try:
        _assert_entity_access(entity_id, user_id)
        ensure_traces_tables()
        with engine.begin() as connection:
            rows = connection.execute(
                text("""
                    SELECT id, request_number, financial_year, quarter, form_type, file_processed,
                           status, stored_file_name, original_file_name, file_path, file_size, downloaded_at, updated_at
                    FROM downloaded_documents
                    WHERE entity_id = :entity_id
                      AND user_id = :user_id
                    ORDER BY downloaded_at DESC, id DESC
                    LIMIT 500
                """),
                {"entity_id": entity_id, "user_id": user_id or 0},
            ).mappings().all()
    except Exception as error:
        print(f"[traces][downloads-history] failed, returning empty history: entity={entity_id}, user={user_id}, error={error}")
        rows = []
    return {"success": True, "rows": [dict(r) for r in rows]}


def get_statement_cache(entity_id: str, user_id: int | None = None) -> dict:
    _assert_entity_access(entity_id, user_id)
    ensure_traces_tables()
    with engine.begin() as connection:
        rows = _merge_statement_rows(connection, entity_id)
    return {"success": True, "rows": rows, "cachedOnly": True, "source": "DB_MERGED", "mode": "viewAll"}


def get_history_document_path(entity_id: str, document_id: int, user_id: int | None = None) -> dict:
    _assert_entity_access(entity_id, user_id)
    ensure_traces_tables()
    with engine.begin() as connection:
        row = connection.execute(
            text("""
                SELECT id, file_path, original_file_name, stored_file_name
                FROM downloaded_documents
                WHERE id = :id AND entity_id = :entity_id AND user_id = :user_id
                LIMIT 1
            """),
            {"id": document_id, "entity_id": entity_id, "user_id": user_id or 0},
        ).mappings().first()
    if not row:
        return {"success": False, "status_code": 404, "error": "Document not found"}
    file_path = str(row["file_path"] or "")
    if not file_path or not Path(file_path).exists():
        return {"success": False, "status_code": 404, "error": "Saved file not found in archive."}
    return {
        "success": True,
        "filePath": file_path,
        "fileName": row["original_file_name"] or row["stored_file_name"] or "traces-download.zip",
        "mimeType": "application/zip",
    }


def get_history_document_path_by_request(entity_id: str, request_number: str, user_id: int | None = None) -> dict:
    _assert_entity_access(entity_id, user_id)
    ensure_traces_tables()
    normalized_request = str(request_number or "").strip()
    if not normalized_request:
        return {"success": False, "status_code": 400, "error": "request_number is required"}

    with engine.begin() as connection:
        row = connection.execute(
            text("""
                SELECT file_path, original_file_name, stored_file_name, 'application/zip' AS mime_type
                FROM downloaded_documents
                WHERE entity_id = :entity_id
                  AND user_id = :user_id
                  AND request_number = :request_number
                ORDER BY downloaded_at DESC NULLS LAST, id DESC
                LIMIT 1
            """),
            {
                "entity_id": entity_id,
                "user_id": user_id or 0,
                "request_number": normalized_request,
            },
        ).mappings().first()

        if not row:
            row = connection.execute(
                text("""
                    SELECT storage_path AS file_path, file_name AS original_file_name, file_name AS stored_file_name, mime_type
                    FROM traces_download_history
                    WHERE entity_id = :entity_id
                      AND request_number = :request_number
                      AND (:user_id IS NULL OR downloaded_by = :user_id OR downloaded_by IS NULL)
                    ORDER BY downloaded_at DESC NULLS LAST, updated_at DESC NULLS LAST
                    LIMIT 1
                """),
                {
                    "entity_id": entity_id,
                    "user_id": user_id,
                    "request_number": normalized_request,
                },
            ).mappings().first()

    if not row:
        return {"success": False, "status_code": 404, "error": "Saved file not found in archive."}

    file_path = str(row["file_path"] or "")
    if not file_path or not Path(file_path).exists():
        return {"success": False, "status_code": 404, "error": "Saved file not found in archive."}

    return {
        "success": True,
        "filePath": file_path,
        "fileName": row["original_file_name"] or row["stored_file_name"] or f"{normalized_request}.zip",
        "mimeType": row["mime_type"] or "application/zip",
    }


def delete_history_document(entity_id: str, document_id: int, user_id: int | None = None) -> dict:
    _assert_entity_access(entity_id, user_id)
    ensure_traces_tables()
    with engine.begin() as connection:
        row = connection.execute(
            text("""
                SELECT id, file_path
                FROM downloaded_documents
                WHERE id = :id AND entity_id = :entity_id AND user_id = :user_id
                LIMIT 1
            """),
            {"id": document_id, "entity_id": entity_id, "user_id": user_id or 0},
        ).mappings().first()
        if not row:
            return {"success": False, "status_code": 404, "error": "Document not found"}
        connection.execute(
            text("DELETE FROM downloaded_documents WHERE id = :id AND entity_id = :entity_id AND user_id = :user_id"),
            {"id": document_id, "entity_id": entity_id, "user_id": user_id or 0},
        )
    file_path = str(row["file_path"] or "")
    if file_path:
        path_obj = Path(file_path)
        if path_obj.exists():
            try:
                path_obj.unlink()
            except Exception:
                pass
    return {"success": True}


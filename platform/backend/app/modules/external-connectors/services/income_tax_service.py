from __future__ import annotations

import json
import os
import re
import subprocess
import threading
import time
from datetime import date, datetime, timezone
import hashlib
from pathlib import Path
from queue import Queue
from typing import Any, Callable
from uuid import uuid4

from sqlalchemy import text

from app.core.database import engine

BASE_DIR = Path(__file__).resolve().parents[6]
INCOME_TAX_DIR = BASE_DIR / "modules" / "External_Connectors" / "Income_Tax"
INCOME_TAX_BACKEND_DIR = INCOME_TAX_DIR / "backend"
DATA_DIR = INCOME_TAX_BACKEND_DIR / "data"
DOWNLOADS_DIR = DATA_DIR / "downloads"
METADATA_DIR = DATA_DIR / "metadata"
DIAGNOSTICS_DIR = DATA_DIR / "diagnostics"
TMP_DIR = DATA_DIR / "tmp"
PROFILES_DIR = TMP_DIR / "profiles"
LOGIN_TEST_CLI_FILE = INCOME_TAX_BACKEND_DIR / "src" / "cli" / "loginTest.cli.js"
ITR_DOWNLOAD_CLI_FILE = INCOME_TAX_BACKEND_DIR / "src" / "cli" / "itrDownload.cli.js"
FORM26AS_EXPORT_CLI_FILE = INCOME_TAX_BACKEND_DIR / "src" / "cli" / "form26asExport.cli.js"
AIS_EXPORT_CLI_FILE = INCOME_TAX_BACKEND_DIR / "src" / "cli" / "aisExport.cli.js"
SESSION_MANAGER_CLI_FILE = INCOME_TAX_BACKEND_DIR / "src" / "cli" / "sessionManager.cli.js"
LOGIN_TEST_TIMEOUT_SECONDS = (8 * 60) + 60
ITR_DOWNLOAD_TIMEOUT_SECONDS = (12 * 60) + 60
FORM26AS_EXPORT_TIMEOUT_SECONDS = (14 * 60) + 60
AIS_EXPORT_TIMEOUT_SECONDS = (14 * 60) + 60
SESSION_MANAGER_TIMEOUT_SECONDS = (18 * 60) + 60

FILES_METADATA_FILE = METADATA_DIR / "files.json"
FILES_METADATA_VERSION = 1
INCOME_TAX_SAVED_FILES_TABLE = "income_tax_saved_files"
INCOME_TAX_EPAY_TAX_ROWS_TABLE = "income_tax_epay_tax_rows"
INCOME_TAX_EPAY_ACTS_TABLE = "income_tax_epay_applicable_acts"
INCOME_TAX_FORM26AS_OPTIONS_TABLE = "income_tax_form26as_options"
INCOME_TAX_FILED_FORMS_TABLE = "income_tax_filed_forms"
INCOME_TAX_FILED_FORM_DETAILS_TABLE = "income_tax_filed_form_details"
INCOME_TAX_EPAY_SOURCE_MODULE = "epay_payment_history"
INCOME_TAX_EPAY_TAB_SAVED_DRAFTS = "saved_drafts"
INCOME_TAX_EPAY_TAB_GENERATED_CHALLANS = "generated_challans"
INCOME_TAX_EPAY_TAB_PAYMENT_HISTORY = "payment_history"
INCOME_TAX_EPAY_TAB_KEYS = {
    INCOME_TAX_EPAY_TAB_SAVED_DRAFTS,
    INCOME_TAX_EPAY_TAB_GENERATED_CHALLANS,
    INCOME_TAX_EPAY_TAB_PAYMENT_HISTORY,
}

ASSESSMENT_YEAR_START = 2025
ASSESSMENT_YEAR_END = 2009

JOB_STATUS_QUEUED = "queued"
JOB_STATUS_RUNNING = "running"
JOB_STATUS_WAITING_FOR_USER = "waiting_for_user"
JOB_STATUS_COMPLETED = "completed"
JOB_STATUS_FAILED = "failed"
JOB_STATUS_CANCELLED = "cancelled"
ITR_JOB_STATUS_OPENING_BROWSER = "opening_browser"
ITR_JOB_STATUS_LOGGING_IN = "logging_in"
ITR_JOB_STATUS_OPENING_FILED_RETURNS = "opening_filed_returns"
ITR_JOB_STATUS_SEARCHING_ASSESSMENT_YEAR = "searching_assessment_year"
ITR_JOB_STATUS_TRIGGERING_DOWNLOAD = "triggering_download"
ITR_JOB_STATUS_SAVING_FILE = "saving_file"
ITR_JOB_PROGRESS_VALUES = {
    ITR_JOB_STATUS_OPENING_BROWSER,
    ITR_JOB_STATUS_LOGGING_IN,
    ITR_JOB_STATUS_OPENING_FILED_RETURNS,
    ITR_JOB_STATUS_SEARCHING_ASSESSMENT_YEAR,
    ITR_JOB_STATUS_TRIGGERING_DOWNLOAD,
    ITR_JOB_STATUS_SAVING_FILE,
}

JOB_STATUS_VALUES = {
    JOB_STATUS_QUEUED,
    JOB_STATUS_RUNNING,
    JOB_STATUS_WAITING_FOR_USER,
    JOB_STATUS_COMPLETED,
    JOB_STATUS_FAILED,
    JOB_STATUS_CANCELLED,
    *ITR_JOB_PROGRESS_VALUES,
}

JOB_TTL_SECONDS = 2 * 60 * 60

ITR_DOCUMENT_KINDS = {"form", "receipt", "json", "intimation"}
ITR_DOCUMENT_KIND_ALIASES = {
    "form": "form",
    "receipt-form": "form",
    "itr-form": "form",
    "receipt": "receipt",
    "acknowledgement": "receipt",
    "json": "json",
    "xml": "json",
    "intimation": "intimation",
    "intimation-order": "intimation",
}
FORM26AS_VIEW_TYPES = {"HTML", "TEXT", "PDF"}
AIS_DOCUMENT_TYPES = {"AIS", "TIS"}
INCOME_TAX_WORKFLOW_TYPES = {"deductor", "tax_payer"}
DEFAULT_INCOME_TAX_WORKFLOW_TYPE = "deductor"
INCOME_TAX_SESSION_INACTIVE_MESSAGE = "Income Tax session is inactive. Please login using Income TAX Session Manager."
INCOME_TAX_SESSION_EXPIRED_MESSAGE = "Income Tax session expired. Please login again using Income TAX Session Manager."
INCOME_TAX_SESSION_BUSY_MESSAGE = "Income Tax session is currently busy. Please wait for the running process to finish."

_METADATA_LOCK = threading.RLock()
_FILES_DB_LOCK = threading.RLock()
_JOBS_LOCK = threading.RLock()
_JOBS: dict[str, dict[str, Any]] = {}
_JOB_QUEUE: Queue[tuple[str, Callable[[dict[str, Any]], dict[str, Any]]]] = Queue()
_WORKER_STARTED = False
_WORKER_START_LOCK = threading.Lock()
_SESSION_DAEMON_LOCK = threading.RLock()
_SESSION_DAEMON_COMMAND_LOCK = threading.RLock()
_SESSION_DAEMON_PROCESS: subprocess.Popen[str] | None = None


def _now_utc() -> datetime:
    return datetime.now(timezone.utc)


def _now_iso() -> str:
    return _now_utc().isoformat()


def _ensure_storage_dirs() -> None:
    for path in (
        DATA_DIR,
        DOWNLOADS_DIR,
        DOWNLOADS_DIR / "itr",
        DOWNLOADS_DIR / "form26as",
        DOWNLOADS_DIR / "ais",
        METADATA_DIR,
        DIAGNOSTICS_DIR,
        TMP_DIR,
        PROFILES_DIR,
    ):
        path.mkdir(parents=True, exist_ok=True)
    if not FILES_METADATA_FILE.exists():
        _write_files_metadata({"version": FILES_METADATA_VERSION, "items": []})


def ensure_income_tax_saved_files_table() -> None:
    with _FILES_DB_LOCK:
        with engine.begin() as connection:
            connection.execute(text(f"""
                CREATE TABLE IF NOT EXISTS {INCOME_TAX_SAVED_FILES_TABLE} (
                    id BIGSERIAL PRIMARY KEY,
                    user_id INTEGER NOT NULL,
                    entity_id TEXT NOT NULL,
                    workflow_type TEXT NOT NULL DEFAULT 'deductor',
                    file_id TEXT NOT NULL,
                    category TEXT,
                    source TEXT,
                    assessment_year TEXT,
                    financial_year TEXT,
                    document_kind TEXT,
                    document_type TEXT,
                    view_as TEXT,
                    file_name TEXT,
                    original_file_name TEXT,
                    stored_file_name TEXT,
                    storage_path TEXT,
                    mime_type TEXT,
                    file_size BIGINT,
                    downloaded_at TIMESTAMPTZ,
                    portal_user_id_masked TEXT,
                    company_id TEXT,
                    metadata JSONB,
                    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
                )
            """))
            connection.execute(text(
                f"CREATE UNIQUE INDEX IF NOT EXISTS ux_{INCOME_TAX_SAVED_FILES_TABLE}_scope_file "
                f"ON {INCOME_TAX_SAVED_FILES_TABLE}(user_id, entity_id, workflow_type, file_id)"
            ))
            connection.execute(text(
                f"CREATE INDEX IF NOT EXISTS ix_{INCOME_TAX_SAVED_FILES_TABLE}_scope_downloaded "
                f"ON {INCOME_TAX_SAVED_FILES_TABLE}(user_id, entity_id, workflow_type, downloaded_at DESC NULLS LAST, updated_at DESC)"
            ))
            connection.execute(text(
                f"CREATE INDEX IF NOT EXISTS ix_{INCOME_TAX_SAVED_FILES_TABLE}_file_id "
                f"ON {INCOME_TAX_SAVED_FILES_TABLE}(file_id)"
            ))
            connection.execute(text(f"ALTER TABLE {INCOME_TAX_SAVED_FILES_TABLE} ADD COLUMN IF NOT EXISTS source_module TEXT"))
            connection.execute(text(f"ALTER TABLE {INCOME_TAX_SAVED_FILES_TABLE} ADD COLUMN IF NOT EXISTS assessment_year_display TEXT"))
            connection.execute(text(f"ALTER TABLE {INCOME_TAX_SAVED_FILES_TABLE} ADD COLUMN IF NOT EXISTS filing_type TEXT"))
            connection.execute(text(f"ALTER TABLE {INCOME_TAX_SAVED_FILES_TABLE} ADD COLUMN IF NOT EXISTS latest_status TEXT"))
            connection.execute(text(f"ALTER TABLE {INCOME_TAX_SAVED_FILES_TABLE} ADD COLUMN IF NOT EXISTS latest_status_date TEXT"))
            connection.execute(text(f"ALTER TABLE {INCOME_TAX_SAVED_FILES_TABLE} ADD COLUMN IF NOT EXISTS acknowledgement_no TEXT"))
            connection.execute(text(f"ALTER TABLE {INCOME_TAX_SAVED_FILES_TABLE} ADD COLUMN IF NOT EXISTS filing_date TEXT"))
            connection.execute(text(f"ALTER TABLE {INCOME_TAX_SAVED_FILES_TABLE} ADD COLUMN IF NOT EXISTS itr_type TEXT"))
            connection.execute(text(f"ALTER TABLE {INCOME_TAX_SAVED_FILES_TABLE} ADD COLUMN IF NOT EXISTS filed_by TEXT"))
            connection.execute(text(f"ALTER TABLE {INCOME_TAX_SAVED_FILES_TABLE} ADD COLUMN IF NOT EXISTS filing_section TEXT"))
            connection.execute(text(f"ALTER TABLE {INCOME_TAX_SAVED_FILES_TABLE} ADD COLUMN IF NOT EXISTS download_status TEXT"))
            connection.execute(text(f"ALTER TABLE {INCOME_TAX_SAVED_FILES_TABLE} ADD COLUMN IF NOT EXISTS storage_key TEXT"))
            connection.execute(text(f"ALTER TABLE {INCOME_TAX_SAVED_FILES_TABLE} ADD COLUMN IF NOT EXISTS status_history_json JSONB"))
            connection.execute(text(f"ALTER TABLE {INCOME_TAX_SAVED_FILES_TABLE} ADD COLUMN IF NOT EXISTS portal_card_index INTEGER"))
            connection.execute(text(f"ALTER TABLE {INCOME_TAX_SAVED_FILES_TABLE} ADD COLUMN IF NOT EXISTS is_latest_for_year BOOLEAN NOT NULL DEFAULT FALSE"))
            connection.execute(text(f"ALTER TABLE {INCOME_TAX_SAVED_FILES_TABLE} ADD COLUMN IF NOT EXISTS return_record_uid TEXT"))
            connection.execute(text(
                f"CREATE UNIQUE INDEX IF NOT EXISTS ux_{INCOME_TAX_SAVED_FILES_TABLE}_return_uid_doc "
                f"ON {INCOME_TAX_SAVED_FILES_TABLE}(user_id, entity_id, workflow_type, return_record_uid, document_type) "
                f"WHERE return_record_uid IS NOT NULL AND document_type IS NOT NULL"
            ))
            connection.execute(text(
                f"CREATE INDEX IF NOT EXISTS ix_{INCOME_TAX_SAVED_FILES_TABLE}_scope_assessment "
                f"ON {INCOME_TAX_SAVED_FILES_TABLE}(user_id, entity_id, workflow_type, assessment_year, portal_card_index)"
            ))


def ensure_income_tax_epay_tax_rows_table() -> None:
    with _FILES_DB_LOCK:
        with engine.begin() as connection:
            connection.execute(text(f"""
                CREATE TABLE IF NOT EXISTS {INCOME_TAX_EPAY_TAX_ROWS_TABLE} (
                    id BIGSERIAL PRIMARY KEY,
                    user_id INTEGER NOT NULL,
                    entity_id TEXT NOT NULL,
                    workflow_type TEXT NOT NULL DEFAULT 'deductor',
                    tab_key TEXT NOT NULL,
                    row_key TEXT NOT NULL,
                    row_uid TEXT,
                    row_hash TEXT,
                    applicable_act_key TEXT,
                    applicable_act_label TEXT,
                    tab_type TEXT,
                    assessment_year TEXT,
                    type_of_payment TEXT,
                    amount_value TEXT,
                    saved_on_text TEXT,
                    crn TEXT,
                    cin TEXT,
                    bank_reference_number TEXT,
                    payment_date_time_text TEXT,
                    payment_type TEXT,
                    tax_year TEXT,
                    amount_text TEXT,
                    mode TEXT,
                    status TEXT,
                    created_on_text TEXT,
                    valid_till_text TEXT,
                    saved_on_date DATE,
                    file_id TEXT,
                    original_file_name TEXT,
                    stored_file_name TEXT,
                    mime_type TEXT,
                    file_size BIGINT,
                    storage_key TEXT,
                    download_status TEXT,
                    downloaded_at TIMESTAMPTZ,
                    source_url TEXT,
                    source_captured_at TIMESTAMPTZ,
                    portal_row_index INTEGER,
                    portal_page_number INTEGER,
                    last_seen_at TIMESTAMPTZ,
                    portal_row JSONB,
                    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
                )
            """))
            connection.execute(text(f"ALTER TABLE {INCOME_TAX_EPAY_TAX_ROWS_TABLE} ADD COLUMN IF NOT EXISTS row_uid TEXT"))
            connection.execute(text(f"ALTER TABLE {INCOME_TAX_EPAY_TAX_ROWS_TABLE} ADD COLUMN IF NOT EXISTS row_hash TEXT"))
            connection.execute(text(f"ALTER TABLE {INCOME_TAX_EPAY_TAX_ROWS_TABLE} ADD COLUMN IF NOT EXISTS applicable_act_key TEXT"))
            connection.execute(text(f"ALTER TABLE {INCOME_TAX_EPAY_TAX_ROWS_TABLE} ADD COLUMN IF NOT EXISTS applicable_act_label TEXT"))
            connection.execute(text(f"ALTER TABLE {INCOME_TAX_EPAY_TAX_ROWS_TABLE} ADD COLUMN IF NOT EXISTS tab_type TEXT"))
            connection.execute(text(f"ALTER TABLE {INCOME_TAX_EPAY_TAX_ROWS_TABLE} ADD COLUMN IF NOT EXISTS assessment_year TEXT"))
            connection.execute(text(f"ALTER TABLE {INCOME_TAX_EPAY_TAX_ROWS_TABLE} ADD COLUMN IF NOT EXISTS type_of_payment TEXT"))
            connection.execute(text(f"ALTER TABLE {INCOME_TAX_EPAY_TAX_ROWS_TABLE} ADD COLUMN IF NOT EXISTS amount_value TEXT"))
            connection.execute(text(f"ALTER TABLE {INCOME_TAX_EPAY_TAX_ROWS_TABLE} ADD COLUMN IF NOT EXISTS saved_on_text TEXT"))
            connection.execute(text(f"ALTER TABLE {INCOME_TAX_EPAY_TAX_ROWS_TABLE} ADD COLUMN IF NOT EXISTS cin TEXT"))
            connection.execute(text(f"ALTER TABLE {INCOME_TAX_EPAY_TAX_ROWS_TABLE} ADD COLUMN IF NOT EXISTS bank_reference_number TEXT"))
            connection.execute(text(f"ALTER TABLE {INCOME_TAX_EPAY_TAX_ROWS_TABLE} ADD COLUMN IF NOT EXISTS payment_date_time_text TEXT"))
            connection.execute(text(f"ALTER TABLE {INCOME_TAX_EPAY_TAX_ROWS_TABLE} ADD COLUMN IF NOT EXISTS file_id TEXT"))
            connection.execute(text(f"ALTER TABLE {INCOME_TAX_EPAY_TAX_ROWS_TABLE} ADD COLUMN IF NOT EXISTS original_file_name TEXT"))
            connection.execute(text(f"ALTER TABLE {INCOME_TAX_EPAY_TAX_ROWS_TABLE} ADD COLUMN IF NOT EXISTS stored_file_name TEXT"))
            connection.execute(text(f"ALTER TABLE {INCOME_TAX_EPAY_TAX_ROWS_TABLE} ADD COLUMN IF NOT EXISTS mime_type TEXT"))
            connection.execute(text(f"ALTER TABLE {INCOME_TAX_EPAY_TAX_ROWS_TABLE} ADD COLUMN IF NOT EXISTS file_size BIGINT"))
            connection.execute(text(f"ALTER TABLE {INCOME_TAX_EPAY_TAX_ROWS_TABLE} ADD COLUMN IF NOT EXISTS storage_key TEXT"))
            connection.execute(text(f"ALTER TABLE {INCOME_TAX_EPAY_TAX_ROWS_TABLE} ADD COLUMN IF NOT EXISTS download_status TEXT"))
            connection.execute(text(f"ALTER TABLE {INCOME_TAX_EPAY_TAX_ROWS_TABLE} ADD COLUMN IF NOT EXISTS downloaded_at TIMESTAMPTZ"))
            connection.execute(text(f"ALTER TABLE {INCOME_TAX_EPAY_TAX_ROWS_TABLE} ADD COLUMN IF NOT EXISTS portal_row_index INTEGER"))
            connection.execute(text(f"ALTER TABLE {INCOME_TAX_EPAY_TAX_ROWS_TABLE} ADD COLUMN IF NOT EXISTS portal_page_number INTEGER"))
            connection.execute(text(f"ALTER TABLE {INCOME_TAX_EPAY_TAX_ROWS_TABLE} ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ"))
            connection.execute(text(f"DROP INDEX IF EXISTS ux_{INCOME_TAX_EPAY_TAX_ROWS_TABLE}_scope_row"))
            connection.execute(text(
                f"CREATE UNIQUE INDEX IF NOT EXISTS ux_{INCOME_TAX_EPAY_TAX_ROWS_TABLE}_scope_row "
                f"ON {INCOME_TAX_EPAY_TAX_ROWS_TABLE}(user_id, entity_id, workflow_type, applicable_act_key, tab_key, row_uid)"
            ))
            connection.execute(text(
                f"CREATE INDEX IF NOT EXISTS ix_{INCOME_TAX_EPAY_TAX_ROWS_TABLE}_scope_tab "
                f"ON {INCOME_TAX_EPAY_TAX_ROWS_TABLE}(user_id, entity_id, workflow_type, applicable_act_key, tab_key)"
            ))
            connection.execute(text(
                f"CREATE INDEX IF NOT EXISTS ix_{INCOME_TAX_EPAY_TAX_ROWS_TABLE}_saved_on "
                f"ON {INCOME_TAX_EPAY_TAX_ROWS_TABLE}(saved_on_date DESC NULLS LAST, updated_at DESC)"
            ))
            connection.execute(text(
                f"CREATE INDEX IF NOT EXISTS ix_{INCOME_TAX_EPAY_TAX_ROWS_TABLE}_file_scope "
                f"ON {INCOME_TAX_EPAY_TAX_ROWS_TABLE}(user_id, entity_id, workflow_type, file_id)"
            ))


def ensure_income_tax_epay_acts_table() -> None:
    with _FILES_DB_LOCK:
        with engine.begin() as connection:
            connection.execute(text(f"""
                CREATE TABLE IF NOT EXISTS {INCOME_TAX_EPAY_ACTS_TABLE} (
                    id BIGSERIAL PRIMARY KEY,
                    user_id INTEGER NOT NULL,
                    entity_id TEXT NOT NULL,
                    company_id TEXT,
                    workflow_type TEXT NOT NULL DEFAULT 'deductor',
                    applicable_act_key TEXT NOT NULL,
                    applicable_act_label TEXT NOT NULL,
                    portal_order INTEGER,
                    fetched_at TIMESTAMPTZ,
                    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
                )
            """))
            connection.execute(text(
                f"CREATE UNIQUE INDEX IF NOT EXISTS ux_{INCOME_TAX_EPAY_ACTS_TABLE}_scope_act "
                f"ON {INCOME_TAX_EPAY_ACTS_TABLE}(user_id, entity_id, workflow_type, applicable_act_key)"
            ))
            connection.execute(text(
                f"CREATE INDEX IF NOT EXISTS ix_{INCOME_TAX_EPAY_ACTS_TABLE}_scope_order "
                f"ON {INCOME_TAX_EPAY_ACTS_TABLE}(user_id, entity_id, workflow_type, portal_order)"
            ))


def ensure_income_tax_form26as_options_table() -> None:
    with _FILES_DB_LOCK:
        with engine.begin() as connection:
            connection.execute(text(f"""
                CREATE TABLE IF NOT EXISTS {INCOME_TAX_FORM26AS_OPTIONS_TABLE} (
                    id BIGSERIAL PRIMARY KEY,
                    user_id INTEGER NOT NULL,
                    entity_id TEXT NOT NULL,
                    company_id TEXT,
                    workflow_type TEXT NOT NULL DEFAULT 'deductor',
                    assessment_years JSONB NOT NULL DEFAULT '[]'::jsonb,
                    view_types JSONB NOT NULL DEFAULT '[]'::jsonb,
                    fetched_at TIMESTAMPTZ,
                    source TEXT,
                    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
                )
            """))
            connection.execute(text(
                f"CREATE UNIQUE INDEX IF NOT EXISTS ux_{INCOME_TAX_FORM26AS_OPTIONS_TABLE}_scope "
                f"ON {INCOME_TAX_FORM26AS_OPTIONS_TABLE}(user_id, entity_id, workflow_type)"
            ))
            connection.execute(text(
                f"CREATE INDEX IF NOT EXISTS ix_{INCOME_TAX_FORM26AS_OPTIONS_TABLE}_scope_updated "
                f"ON {INCOME_TAX_FORM26AS_OPTIONS_TABLE}(user_id, entity_id, workflow_type, updated_at DESC)"
            ))


def ensure_income_tax_filed_forms_table() -> None:
    with _FILES_DB_LOCK:
        with engine.begin() as connection:
            connection.execute(text(f"""
                CREATE TABLE IF NOT EXISTS {INCOME_TAX_FILED_FORMS_TABLE} (
                    id BIGSERIAL PRIMARY KEY,
                    user_id INTEGER NOT NULL,
                    entity_id TEXT NOT NULL,
                    workflow_type TEXT NOT NULL DEFAULT 'deductor',
                    applicable_form_act_key TEXT NOT NULL,
                    applicable_form_act_label TEXT NOT NULL,
                    form_type TEXT,
                    form_name TEXT,
                    statement_description TEXT,
                    filings_till_date TEXT,
                    recently_filed_assessment_years_json JSONB NOT NULL DEFAULT '[]'::jsonb,
                    has_view_all BOOLEAN NOT NULL DEFAULT FALSE,
                    portal_card_index INTEGER,
                    portal_page_number INTEGER,
                    row_uid TEXT NOT NULL,
                    last_synced_at TIMESTAMPTZ,
                    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
                )
            """))
            connection.execute(text(
                f"CREATE UNIQUE INDEX IF NOT EXISTS ux_{INCOME_TAX_FILED_FORMS_TABLE}_scope_uid "
                f"ON {INCOME_TAX_FILED_FORMS_TABLE}(user_id, entity_id, workflow_type, applicable_form_act_key, row_uid)"
            ))
            connection.execute(text(
                f"CREATE INDEX IF NOT EXISTS ix_{INCOME_TAX_FILED_FORMS_TABLE}_scope_act "
                f"ON {INCOME_TAX_FILED_FORMS_TABLE}(user_id, entity_id, workflow_type, applicable_form_act_key)"
            ))
            connection.execute(text(
                f"CREATE INDEX IF NOT EXISTS ix_{INCOME_TAX_FILED_FORMS_TABLE}_sync "
                f"ON {INCOME_TAX_FILED_FORMS_TABLE}(user_id, entity_id, workflow_type, last_synced_at DESC)"
            ))


def ensure_income_tax_filed_form_details_table() -> None:
    with _FILES_DB_LOCK:
        with engine.begin() as connection:
            connection.execute(text(f"""
                CREATE TABLE IF NOT EXISTS {INCOME_TAX_FILED_FORM_DETAILS_TABLE} (
                    id BIGSERIAL PRIMARY KEY,
                    user_id INTEGER NOT NULL,
                    entity_id TEXT NOT NULL,
                    workflow_type TEXT NOT NULL DEFAULT 'deductor',
                    filed_form_id BIGINT NOT NULL,
                    applicable_form_act_key TEXT,
                    form_type TEXT,
                    form_name TEXT,
                    assessment_year TEXT,
                    assessment_year_display TEXT,
                    filing_type TEXT,
                    latest_status TEXT,
                    latest_status_date TEXT,
                    acknowledgement_no TEXT,
                    filing_date TEXT,
                    filed_by TEXT,
                    document_type TEXT,
                    available_documents_json JSONB NOT NULL DEFAULT '[]'::jsonb,
                    status_history_json JSONB NOT NULL DEFAULT '[]'::jsonb,
                    file_id TEXT,
                    original_file_name TEXT,
                    stored_file_name TEXT,
                    mime_type TEXT,
                    file_size BIGINT,
                    storage_key TEXT,
                    downloaded_at TIMESTAMPTZ,
                    download_status TEXT,
                    portal_card_index INTEGER,
                    row_uid TEXT NOT NULL,
                    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
                )
            """))
            connection.execute(text(
                f"CREATE UNIQUE INDEX IF NOT EXISTS ux_{INCOME_TAX_FILED_FORM_DETAILS_TABLE}_scope_uid "
                f"ON {INCOME_TAX_FILED_FORM_DETAILS_TABLE}(user_id, entity_id, workflow_type, filed_form_id, row_uid)"
            ))
            connection.execute(text(
                f"CREATE INDEX IF NOT EXISTS ix_{INCOME_TAX_FILED_FORM_DETAILS_TABLE}_scope "
                f"ON {INCOME_TAX_FILED_FORM_DETAILS_TABLE}(user_id, entity_id, workflow_type, filed_form_id)"
            ))
            connection.execute(text(
                f"CREATE INDEX IF NOT EXISTS ix_{INCOME_TAX_FILED_FORM_DETAILS_TABLE}_ack "
                f"ON {INCOME_TAX_FILED_FORM_DETAILS_TABLE}(user_id, entity_id, workflow_type, acknowledgement_no)"
            ))


def _parse_iso_datetime(value: Any) -> datetime | None:
    token = str(value or "").strip()
    if not token:
        return None
    normalized = token.replace("Z", "+00:00") if token.endswith("Z") else token
    try:
        parsed = datetime.fromisoformat(normalized)
    except Exception:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed


def _safe_user_id(user_id: int | str | None) -> str:
    text_value = str(user_id or "").strip()
    return text_value or "0"


def _safe_entity_id(entity_id: str | int | None) -> str:
    text_value = str(entity_id or "").strip()
    return text_value


def _normalize_workflow_type(workflow_type: str | None) -> str:
    token = str(workflow_type or "").strip().lower()
    return token if token in INCOME_TAX_WORKFLOW_TYPES else DEFAULT_INCOME_TAX_WORKFLOW_TYPE


def _safe_workflow_type(workflow_type: str | None) -> str:
    return _normalize_workflow_type(workflow_type)


def _normalize_path_segment(value: str | int | None, fallback: str) -> str:
    raw = str(value or "").strip()
    if not raw:
        return fallback
    allowed = []
    for char in raw:
        if char.isalnum() or char in {"-", "_"}:
            allowed.append(char)
        else:
            allowed.append("-")
    cleaned = "".join(allowed).strip("-_")
    return cleaned or fallback


def _scope_download_root(
    user_id: int | str,
    entity_id: str,
    category: str | None = None,
    workflow_type: str | None = None,
) -> Path:
    user_segment = _normalize_path_segment(_safe_user_id(user_id), "0")
    entity_segment = _normalize_path_segment(_safe_entity_id(entity_id), "0")
    workflow_segment = _normalize_path_segment(_safe_workflow_type(workflow_type), DEFAULT_INCOME_TAX_WORKFLOW_TYPE)
    root = DOWNLOADS_DIR / user_segment / entity_segment / workflow_segment
    if category:
        root = root / _normalize_path_segment(str(category).strip().lower(), "misc")
    root.mkdir(parents=True, exist_ok=True)
    return root


def _assert_download_path(path_obj: Path, user_id: int | str, entity_id: str, workflow_type: str | None = None) -> Path:
    scoped_root = _scope_download_root(user_id, entity_id, workflow_type=workflow_type).resolve()
    resolved = path_obj.resolve()
    try:
        resolved.relative_to(scoped_root)
    except ValueError as error:
        raise ValueError("Resolved file path is outside scoped directory")
    return resolved


def _normalize_status(value: str | None) -> str:
    normalized = str(value or "").strip().lower()
    return normalized if normalized in JOB_STATUS_VALUES else JOB_STATUS_QUEUED


def _redact_sensitive(payload: Any) -> Any:
    if isinstance(payload, dict):
        masked: dict[str, Any] = {}
        for key, value in payload.items():
            lowered = str(key).strip().lower()
            if lowered in {"portalpassword", "password", "pass", "secret"}:
                masked[key] = "***REDACTED***"
            else:
                masked[key] = _redact_sensitive(value)
        return masked
    if isinstance(payload, list):
        return [_redact_sensitive(item) for item in payload]
    return payload


def _sanitize_diagnostics_payload(payload: Any) -> dict[str, Any] | None:
    if not isinstance(payload, dict):
        return None
    code = str(payload.get("code") or "").strip() or None
    stage = str(payload.get("stage") or "").strip() or None
    captured_at = str(payload.get("capturedAt") or payload.get("at") or "").strip() or None
    return {
        "available": True,
        "code": code,
        "stage": stage,
        "capturedAt": captured_at,
    }


def _session_scope_key(user_id: int | str, entity_id: str | int, workflow_type: str | None = None) -> str:
    return f"{_safe_user_id(user_id)}:{_safe_entity_id(entity_id)}:{_safe_workflow_type(workflow_type)}"


def _terminate_session_daemon_locked() -> None:
    global _SESSION_DAEMON_PROCESS
    process = _SESSION_DAEMON_PROCESS
    _SESSION_DAEMON_PROCESS = None
    if not process:
        return
    try:
        process.terminate()
        process.wait(timeout=5)
    except Exception:
        try:
            process.kill()
            process.wait(timeout=2)
        except Exception:
            pass


def _ensure_session_daemon_process_locked() -> subprocess.Popen[str]:
    global _SESSION_DAEMON_PROCESS

    process = _SESSION_DAEMON_PROCESS
    if process and process.poll() is None:
        return process

    _terminate_session_daemon_locked()

    if not SESSION_MANAGER_CLI_FILE.exists():
        raise FileNotFoundError(f"Income Tax session manager runner not found at {SESSION_MANAGER_CLI_FILE}")

    creation_flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    _SESSION_DAEMON_PROCESS = subprocess.Popen(
        ["node", str(SESSION_MANAGER_CLI_FILE)],
        cwd=str(INCOME_TAX_DIR),
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        encoding="utf-8",
        errors="replace",
        bufsize=1,
        creationflags=creation_flags,
        env={**os.environ},
    )
    return _SESSION_DAEMON_PROCESS


def _send_session_daemon_command(
    *,
    action: str,
    payload: dict[str, Any] | None = None,
    timeout_seconds: int = SESSION_MANAGER_TIMEOUT_SECONDS,
    on_progress: Callable[[dict[str, Any]], None] | None = None,
    _allow_unknown_action_retry: bool = True,
) -> dict[str, Any]:
    request_id = uuid4().hex
    command = {
        "requestId": request_id,
        "action": str(action or "").strip(),
        "payload": payload or {},
    }

    with _SESSION_DAEMON_LOCK:
        process = _ensure_session_daemon_process_locked()

    if process.stdin is None or process.stdout is None:
        raise RuntimeError("Income Tax session manager process streams are unavailable")

    with _SESSION_DAEMON_COMMAND_LOCK:
        try:
            process.stdin.write(f"{json.dumps(command)}\n")
            process.stdin.flush()
        except Exception:
            with _SESSION_DAEMON_LOCK:
                _terminate_session_daemon_locked()
            raise RuntimeError("Failed to send command to Income Tax session manager process")

        deadline = time.time() + max(5, int(timeout_seconds))
        while time.time() < deadline:
            if process.poll() is not None:
                with _SESSION_DAEMON_LOCK:
                    _terminate_session_daemon_locked()
                raise RuntimeError("Income Tax session manager process exited unexpectedly")

            line = process.stdout.readline()
            if line is None:
                time.sleep(0.05)
                continue
            text_line = str(line or "").strip()
            if not text_line:
                time.sleep(0.02)
                continue

            try:
                event = json.loads(text_line)
            except Exception:
                continue
            if not isinstance(event, dict):
                continue

            event_request_id = str(event.get("requestId") or "").strip()
            if event_request_id and event_request_id != request_id:
                continue

            event_type = str(event.get("type") or "").strip().lower()
            if event_type == "progress":
                if callable(on_progress):
                    try:
                        on_progress(event)
                    except Exception:
                        pass
                continue

            if event_type == "final" or "success" in event or "status" in event:
                event_code = str(event.get("code") or "").strip().upper()
                if _allow_unknown_action_retry and event_code == "UNKNOWN_ACTION":
                    with _SESSION_DAEMON_LOCK:
                        _terminate_session_daemon_locked()
                    return _send_session_daemon_command(
                        action=action,
                        payload=payload,
                        timeout_seconds=timeout_seconds,
                        on_progress=on_progress,
                        _allow_unknown_action_retry=False,
                    )
                return event

        raise TimeoutError(f"Income Tax session manager command '{action}' timed out")


def get_income_tax_session_status(*, user_id: int, entity_id: str, workflow_type: str | None = None) -> dict[str, Any]:
    scoped_entity_id = _safe_entity_id(entity_id)
    normalized_workflow_type = _safe_workflow_type(workflow_type)
    response = _send_session_daemon_command(
        action="session_status",
        payload={
            "edoxUserId": str(user_id),
            "companyId": scoped_entity_id,
            "workflowType": normalized_workflow_type,
        },
        timeout_seconds=30,
    )
    session = response.get("session") if isinstance(response.get("session"), dict) else None
    if session is None:
        session = response.get("data", {}).get("session") if isinstance(response.get("data"), dict) else None
    if not isinstance(session, dict):
        session = {
            "status": "inactive",
            "sessionKey": _session_scope_key(user_id, scoped_entity_id, normalized_workflow_type),
            "workflowType": normalized_workflow_type,
        }
    session.setdefault("workflowType", normalized_workflow_type)
    return {
        "success": bool(response.get("success", True)),
        "status": str(session.get("status") or "inactive").strip().lower(),
        "session": session,
        "error": str(response.get("error") or "").strip() or None,
        "code": str(response.get("code") or "").strip() or None,
    }


def close_income_tax_active_session(*, user_id: int, entity_id: str, workflow_type: str | None = None) -> dict[str, Any]:
    scoped_entity_id = _safe_entity_id(entity_id)
    normalized_workflow_type = _safe_workflow_type(workflow_type)
    response = _send_session_daemon_command(
        action="session_logout",
        payload={
            "edoxUserId": str(user_id),
            "companyId": scoped_entity_id,
            "workflowType": normalized_workflow_type,
        },
        timeout_seconds=60,
    )
    session = response.get("session") if isinstance(response.get("session"), dict) else None
    if session is None and isinstance(response.get("data"), dict):
        session = response.get("data", {}).get("session")
    if not isinstance(session, dict):
        session = {
            "status": "inactive",
            "sessionKey": _session_scope_key(user_id, scoped_entity_id, normalized_workflow_type),
            "workflowType": normalized_workflow_type,
        }
    session.setdefault("workflowType", normalized_workflow_type)
    return {
        "success": bool(response.get("success", True)),
        "status": str(session.get("status") or "inactive").strip().lower(),
        "session": session,
        "error": str(response.get("error") or "").strip() or None,
        "code": str(response.get("code") or "").strip() or None,
    }


def refresh_income_tax_session(*, user_id: int, entity_id: str, workflow_type: str | None = None) -> dict[str, Any]:
    scoped_entity_id = _safe_entity_id(entity_id)
    normalized_workflow_type = _safe_workflow_type(workflow_type)
    response = _send_session_daemon_command(
        action="session_refresh",
        payload={
            "edoxUserId": str(user_id),
            "companyId": scoped_entity_id,
            "workflowType": normalized_workflow_type,
        },
        timeout_seconds=60,
    )
    session = response.get("session") if isinstance(response.get("session"), dict) else None
    if session is None and isinstance(response.get("data"), dict):
        session = response.get("data", {}).get("session")
    if not isinstance(session, dict):
        session = {
            "status": "inactive",
            "sessionKey": _session_scope_key(user_id, scoped_entity_id, normalized_workflow_type),
            "workflowType": normalized_workflow_type,
        }
    session.setdefault("workflowType", normalized_workflow_type)
    return {
        "success": bool(response.get("success", True)),
        "status": str(response.get("status") or session.get("status") or "inactive").strip().lower(),
        "session": session,
        "error": str(response.get("error") or "").strip() or None,
        "code": str(response.get("code") or "").strip() or None,
    }


def assert_income_tax_active_session(*, user_id: int, entity_id: str, workflow_type: str | None = None) -> dict[str, Any]:
    status_payload = get_income_tax_session_status(user_id=user_id, entity_id=entity_id, workflow_type=workflow_type)
    status = str(status_payload.get("status") or "").strip().lower()
    if status == "busy":
        raise ValueError(INCOME_TAX_SESSION_BUSY_MESSAGE)
    if status == "expired":
        raise ValueError(INCOME_TAX_SESSION_EXPIRED_MESSAGE)
    if status not in {"active"}:
        if status == "waiting_for_user":
            raise ValueError("Income Tax session is waiting for CAPTCHA/OTP completion in the active browser window.")
        raise ValueError(INCOME_TAX_SESSION_INACTIVE_MESSAGE)
    return status_payload


def start_income_tax_active_session(
    *,
    user_id: int,
    entity_id: str,
    workflow_type: str | None = None,
    company_id: str | None,
    portal_user_id: str,
    portal_password: str,
    pan_number: str | None = None,
    tan_number: str | None = None,
    on_progress: Callable[[dict[str, Any]], None] | None = None,
) -> dict[str, Any]:
    scoped_entity_id = _safe_entity_id(entity_id)
    normalized_workflow_type = _safe_workflow_type(workflow_type)
    payload = {
        "edoxUserId": str(user_id),
        "companyId": scoped_entity_id,
        "workflowType": normalized_workflow_type,
        "company_id": str(company_id or scoped_entity_id),
        "portalUserId": str(portal_user_id or "").strip(),
        "portalPassword": str(portal_password or ""),
        "panNumber": str(pan_number or "").strip() or None,
        "tanNumber": str(tan_number or "").strip() or None,
        "runId": f"itx_session_{uuid4().hex}",
    }
    return _send_session_daemon_command(
        action="session_login",
        payload=payload,
        timeout_seconds=LOGIN_TEST_TIMEOUT_SECONDS,
        on_progress=on_progress,
    )


def open_income_tax_epay_tax_dashboard(
    *,
    user_id: int,
    entity_id: str,
    workflow_type: str | None = None,
    company_id: str | None = None,
    on_progress: Callable[[dict[str, Any]], None] | None = None,
) -> dict[str, Any]:
    scoped_entity_id = _safe_entity_id(entity_id)
    normalized_workflow_type = _safe_workflow_type(workflow_type)

    assert_income_tax_active_session(
        user_id=user_id,
        entity_id=scoped_entity_id,
        workflow_type=normalized_workflow_type,
    )

    return _send_session_daemon_command(
        action="epay_tax_open",
        payload={
            "edoxUserId": str(user_id),
            "companyId": scoped_entity_id,
            "workflowType": normalized_workflow_type,
            "company_id": str(company_id or scoped_entity_id),
        },
        timeout_seconds=120,
        on_progress=on_progress,
    )


def continue_income_tax_epay_tax_selection(
    *,
    user_id: int,
    entity_id: str,
    workflow_type: str | None = None,
    company_id: str | None = None,
    selected_act_code: str | None = None,
    selected_input_id: str | None = None,
    selected_title: str | None = None,
    on_progress: Callable[[dict[str, Any]], None] | None = None,
) -> dict[str, Any]:
    scoped_entity_id = _safe_entity_id(entity_id)
    normalized_workflow_type = _safe_workflow_type(workflow_type)

    assert_income_tax_active_session(
        user_id=user_id,
        entity_id=scoped_entity_id,
        workflow_type=normalized_workflow_type,
    )

    normalized_act_code = str(selected_act_code or "").strip()
    normalized_input_id = str(selected_input_id or "").strip()
    normalized_title = str(selected_title or "").strip()
    if not normalized_act_code and not normalized_input_id and not normalized_title:
        raise ValueError("selectedActCode or selectedInputId is required")

    return _send_session_daemon_command(
        action="epay_tax_continue",
        payload={
            "edoxUserId": str(user_id),
            "companyId": scoped_entity_id,
            "workflowType": normalized_workflow_type,
            "company_id": str(company_id or scoped_entity_id),
            "selectedActCode": normalized_act_code or None,
            "selectedInputId": normalized_input_id or None,
            "selectedTitle": normalized_title or None,
        },
        timeout_seconds=120,
        on_progress=on_progress,
    )


def sync_income_tax_epay_tax_data(
    *,
    user_id: int,
    entity_id: str,
    workflow_type: str | None = None,
    company_id: str | None = None,
    applicable_act_key: str | None = None,
    applicable_act_label: str | None = None,
    tabs: list[str] | None = None,
    on_progress: Callable[[dict[str, Any]], None] | None = None,
) -> dict[str, Any]:
    scoped_entity_id = _safe_entity_id(entity_id)
    normalized_workflow_type = _safe_workflow_type(workflow_type)
    normalized_act_key = normalize_epay_applicable_act_key(applicable_act_key, applicable_act_label) if str(applicable_act_key or applicable_act_label or "").strip() else None
    normalized_act_label = normalize_epay_applicable_act_label(normalized_act_key, applicable_act_label) if normalized_act_key else None
    normalized_tabs = normalize_epay_tab_keys(tabs)

    assert_income_tax_active_session(
        user_id=user_id,
        entity_id=scoped_entity_id,
        workflow_type=normalized_workflow_type,
    )

    response = _send_session_daemon_command(
        action="epay_tax_sync",
        payload={
            "edoxUserId": str(user_id),
            "companyId": scoped_entity_id,
            "workflowType": normalized_workflow_type,
            "company_id": str(company_id or scoped_entity_id),
            "applicableActKey": normalized_act_key,
            "applicableActLabel": normalized_act_label,
            "tabs": normalized_tabs,
        },
        timeout_seconds=SESSION_MANAGER_TIMEOUT_SECONDS,
        on_progress=on_progress,
    )

    success = bool(response.get("success"))
    code = str(response.get("code") or "").strip() or None
    error_text = str(response.get("error") or "").strip()
    if not success:
        if code in {"SESSION_REQUIRED", "SESSION_BUSY", "WAITING_FOR_USER", "SESSION_EXPIRED"}:
            raise ValueError(error_text or INCOME_TAX_SESSION_INACTIVE_MESSAGE)
        runtime_error = RuntimeError(error_text or "Failed to sync e-Pay Tax data")
        setattr(runtime_error, "code", code or "EPAY_DB_SYNC_FAILED")
        raise runtime_error

    try:
        _sync_scoped_file_metadata_to_db(
            user_id=user_id,
            entity_id=scoped_entity_id,
            workflow_type=normalized_workflow_type,
        )
    except Exception:
        pass

    results = response.get("results") if isinstance(response.get("results"), list) else []
    acts = response.get("acts") if isinstance(response.get("acts"), list) else []
    return {
        "success": True,
        "workflowType": normalized_workflow_type,
        "status": str(response.get("status") or "completed").strip().lower() or "completed",
        "syncStatus": str(response.get("syncStatus") or "success").strip().lower() or "success",
        "acts": acts,
        "results": results,
        "currentUrl": str(response.get("currentUrl") or "").strip() or None,
    }


def download_income_tax_epay_payment_history(
    *,
    user_id: int,
    entity_id: str,
    workflow_type: str | None = None,
    company_id: str | None = None,
    applicable_act_key: str | None = None,
    applicable_act_label: str | None = None,
    cin: str | None = None,
    bank_reference_number: str | None = None,
    assessment_year: str | None = None,
    type_of_payment: str | None = None,
    amount: str | None = None,
    payment_date_time: str | None = None,
    on_progress: Callable[[dict[str, Any]], None] | None = None,
) -> dict[str, Any]:
    scoped_entity_id = _safe_entity_id(entity_id)
    normalized_workflow_type = _safe_workflow_type(workflow_type)
    normalized_act_key = normalize_epay_applicable_act_key(applicable_act_key, applicable_act_label)
    normalized_act_label = normalize_epay_applicable_act_label(normalized_act_key, applicable_act_label)

    assert_income_tax_active_session(
        user_id=user_id,
        entity_id=scoped_entity_id,
        workflow_type=normalized_workflow_type,
    )

    response = _send_session_daemon_command(
        action="epay_tax_payment_history_download",
        payload={
            "edoxUserId": str(user_id),
            "companyId": scoped_entity_id,
            "workflowType": normalized_workflow_type,
            "company_id": str(company_id or scoped_entity_id),
            "applicableActKey": normalized_act_key,
            "applicableActLabel": normalized_act_label,
            "cin": _normalize_epay_text(cin),
            "bankReferenceNumber": _normalize_epay_text(bank_reference_number),
            "assessmentYear": _normalize_epay_text(assessment_year),
            "typeOfPayment": _normalize_epay_text(type_of_payment),
            "amount": _normalize_epay_text(amount),
            "paymentDateTime": _normalize_epay_text(payment_date_time),
        },
        timeout_seconds=SESSION_MANAGER_TIMEOUT_SECONDS,
        on_progress=on_progress,
    )

    success = bool(response.get("success"))
    code = str(response.get("code") or "").strip() or None
    error_text = str(response.get("error") or "").strip()
    if not success:
        if code in {"SESSION_REQUIRED", "SESSION_BUSY", "WAITING_FOR_USER", "SESSION_EXPIRED"}:
            raise ValueError(error_text or INCOME_TAX_SESSION_INACTIVE_MESSAGE)
        runtime_error = RuntimeError(error_text or "Failed to download e-Pay payment history document")
        setattr(runtime_error, "code", code or "EPAY_DOWNLOAD_FAILED")
        raise runtime_error

    try:
        _sync_scoped_file_metadata_to_db(
            user_id=user_id,
            entity_id=scoped_entity_id,
            workflow_type=normalized_workflow_type,
        )
    except Exception:
        pass

    file_payload = response.get("file")
    if not isinstance(file_payload, dict):
        file_payload = response.get("data", {}).get("file") if isinstance(response.get("data"), dict) else {}
    if not isinstance(file_payload, dict):
        file_payload = {}

    return {
        "success": True,
        "workflowType": normalized_workflow_type,
        "status": str(response.get("status") or "completed").strip().lower() or "completed",
        "file": file_payload,
        "applicableActKey": normalize_epay_applicable_act_key(
            response.get("applicableActKey"),
            response.get("applicableActLabel"),
        ) if str(response.get("applicableActKey") or response.get("applicableActLabel") or "").strip() else normalized_act_key,
        "applicableActLabel": normalize_epay_applicable_act_label(
            response.get("applicableActKey") or normalized_act_key,
            response.get("applicableActLabel") or normalized_act_label,
        ),
        "currentUrl": str(response.get("currentUrl") or "").strip() or None,
    }


def sync_income_tax_filed_forms_data(
    *,
    user_id: int,
    entity_id: str,
    workflow_type: str | None = None,
    company_id: str | None = None,
    applicable_form_act_key: str | None = None,
    applicable_form_act_label: str | None = None,
    on_progress: Callable[[dict[str, Any]], None] | None = None,
) -> dict[str, Any]:
    scoped_entity_id = _safe_entity_id(entity_id)
    normalized_workflow_type = _safe_workflow_type(workflow_type)
    normalized_act_key = normalize_filed_forms_act_key(applicable_form_act_key, applicable_form_act_label)
    normalized_act_label = normalize_filed_forms_act_label(normalized_act_key, applicable_form_act_label)

    assert_income_tax_active_session(
        user_id=user_id,
        entity_id=scoped_entity_id,
        workflow_type=normalized_workflow_type,
    )

    response = _send_session_daemon_command(
        action="filed_forms_sync",
        payload={
            "edoxUserId": str(user_id),
            "companyId": scoped_entity_id,
            "workflowType": normalized_workflow_type,
            "company_id": str(company_id or scoped_entity_id),
            "applicableFormActKey": normalized_act_key,
            "applicableFormActLabel": normalized_act_label,
        },
        timeout_seconds=SESSION_MANAGER_TIMEOUT_SECONDS,
        on_progress=on_progress,
    )

    success = bool(response.get("success"))
    code = str(response.get("code") or "").strip() or None
    error_text = str(response.get("error") or "").strip()
    if not success:
        if code in {"SESSION_REQUIRED", "SESSION_BUSY", "WAITING_FOR_USER", "SESSION_EXPIRED"}:
            raise ValueError(error_text or INCOME_TAX_SESSION_INACTIVE_MESSAGE)
        runtime_error = RuntimeError(error_text or "Failed to sync filed forms data")
        setattr(runtime_error, "code", code or "DB_SYNC_FAILED")
        raise runtime_error

    return {
        "success": True,
        "workflowType": normalized_workflow_type,
        "status": str(response.get("status") or "completed").strip().lower() or "completed",
        "syncStatus": str(response.get("syncStatus") or "success").strip().lower() or "success",
        "applicableFormActKey": normalize_filed_forms_act_key(
            response.get("applicableFormActKey"),
            response.get("applicableFormActLabel"),
        ),
        "applicableFormActLabel": normalize_filed_forms_act_label(
            response.get("applicableFormActKey") or normalized_act_key,
            response.get("applicableFormActLabel") or normalized_act_label,
        ),
        "rows": response.get("rows") if isinstance(response.get("rows"), list) else [],
        "currentUrl": str(response.get("currentUrl") or "").strip() or None,
    }


def view_all_income_tax_filed_form_details(
    *,
    user_id: int,
    entity_id: str,
    workflow_type: str | None = None,
    company_id: str | None = None,
    applicable_form_act_key: str | None = None,
    applicable_form_act_label: str | None = None,
    form_type: str | None = None,
    form_name: str | None = None,
    statement_description: str | None = None,
    on_progress: Callable[[dict[str, Any]], None] | None = None,
) -> dict[str, Any]:
    scoped_entity_id = _safe_entity_id(entity_id)
    normalized_workflow_type = _safe_workflow_type(workflow_type)
    normalized_act_key = normalize_filed_forms_act_key(applicable_form_act_key, applicable_form_act_label)
    normalized_act_label = normalize_filed_forms_act_label(normalized_act_key, applicable_form_act_label)

    assert_income_tax_active_session(
        user_id=user_id,
        entity_id=scoped_entity_id,
        workflow_type=normalized_workflow_type,
    )

    response = _send_session_daemon_command(
        action="filed_forms_view_all",
        payload={
            "edoxUserId": str(user_id),
            "companyId": scoped_entity_id,
            "workflowType": normalized_workflow_type,
            "company_id": str(company_id or scoped_entity_id),
            "applicableFormActKey": normalized_act_key,
            "applicableFormActLabel": normalized_act_label,
            "formType": str(form_type or "").strip() or None,
            "formName": str(form_name or "").strip() or None,
            "statementDescription": str(statement_description or "").strip() or None,
        },
        timeout_seconds=SESSION_MANAGER_TIMEOUT_SECONDS,
        on_progress=on_progress,
    )

    success = bool(response.get("success"))
    code = str(response.get("code") or "").strip() or None
    error_text = str(response.get("error") or "").strip()
    if not success:
        if code in {"SESSION_REQUIRED", "SESSION_BUSY", "WAITING_FOR_USER", "SESSION_EXPIRED"}:
            raise ValueError(error_text or INCOME_TAX_SESSION_INACTIVE_MESSAGE)
        runtime_error = RuntimeError(error_text or "Failed to fetch filed form details")
        setattr(runtime_error, "code", code or "FILED_FORM_DETAILS_NOT_FOUND")
        raise runtime_error

    return {
        "success": True,
        "workflowType": normalized_workflow_type,
        "status": str(response.get("status") or "completed").strip().lower() or "completed",
        "applicableFormActKey": normalize_filed_forms_act_key(
            response.get("applicableFormActKey"),
            response.get("applicableFormActLabel"),
        ),
        "applicableFormActLabel": normalize_filed_forms_act_label(
            response.get("applicableFormActKey") or normalized_act_key,
            response.get("applicableFormActLabel") or normalized_act_label,
        ),
        "details": response.get("details") if isinstance(response.get("details"), list) else [],
        "currentUrl": str(response.get("currentUrl") or "").strip() or None,
    }


def download_income_tax_filed_form_detail_document(
    *,
    user_id: int,
    entity_id: str,
    workflow_type: str | None = None,
    company_id: str | None = None,
    applicable_form_act_key: str | None = None,
    applicable_form_act_label: str | None = None,
    form_type: str | None = None,
    form_name: str | None = None,
    statement_description: str | None = None,
    assessment_year: str | None = None,
    assessment_year_display: str | None = None,
    filing_type: str | None = None,
    filing_date: str | None = None,
    acknowledgement_no: str | None = None,
    document_type: str | None = None,
    on_progress: Callable[[dict[str, Any]], None] | None = None,
) -> dict[str, Any]:
    scoped_entity_id = _safe_entity_id(entity_id)
    normalized_workflow_type = _safe_workflow_type(workflow_type)
    normalized_act_key = normalize_filed_forms_act_key(applicable_form_act_key, applicable_form_act_label)
    normalized_act_label = normalize_filed_forms_act_label(normalized_act_key, applicable_form_act_label)
    normalized_document_type = str(document_type or "form").strip().lower() or "form"

    assert_income_tax_active_session(
        user_id=user_id,
        entity_id=scoped_entity_id,
        workflow_type=normalized_workflow_type,
    )

    response = _send_session_daemon_command(
        action="filed_forms_details_download",
        payload={
            "edoxUserId": str(user_id),
            "companyId": scoped_entity_id,
            "workflowType": normalized_workflow_type,
            "company_id": str(company_id or scoped_entity_id),
            "applicableFormActKey": normalized_act_key,
            "applicableFormActLabel": normalized_act_label,
            "formType": str(form_type or "").strip() or None,
            "formName": str(form_name or "").strip() or None,
            "statementDescription": str(statement_description or "").strip() or None,
            "assessmentYear": str(assessment_year or "").strip() or None,
            "assessmentYearDisplay": str(assessment_year_display or "").strip() or None,
            "filingType": str(filing_type or "").strip() or None,
            "filingDate": str(filing_date or "").strip() or None,
            "acknowledgementNo": str(acknowledgement_no or "").strip() or None,
            "documentType": normalized_document_type,
        },
        timeout_seconds=SESSION_MANAGER_TIMEOUT_SECONDS,
        on_progress=on_progress,
    )

    success = bool(response.get("success"))
    code = str(response.get("code") or "").strip() or None
    error_text = str(response.get("error") or "").strip()
    if not success:
        if code in {"SESSION_REQUIRED", "SESSION_BUSY", "WAITING_FOR_USER", "SESSION_EXPIRED"}:
            raise ValueError(error_text or INCOME_TAX_SESSION_INACTIVE_MESSAGE)
        runtime_error = RuntimeError(error_text or "Failed to download filed form document")
        setattr(runtime_error, "code", code or "FILED_FORM_DOWNLOAD_FAILED")
        raise runtime_error

    try:
        _sync_scoped_file_metadata_to_db(
            user_id=user_id,
            entity_id=scoped_entity_id,
            workflow_type=normalized_workflow_type,
        )
    except Exception:
        pass

    file_payload = response.get("file")
    if not isinstance(file_payload, dict):
        file_payload = response.get("data", {}).get("file") if isinstance(response.get("data"), dict) else {}
    if not isinstance(file_payload, dict):
        file_payload = {}

    return {
        "success": True,
        "workflowType": normalized_workflow_type,
        "status": str(response.get("status") or "completed").strip().lower() or "completed",
        "documentType": str(response.get("documentType") or normalized_document_type),
        "file": file_payload,
        "applicableFormActKey": normalize_filed_forms_act_key(
            response.get("applicableFormActKey"),
            response.get("applicableFormActLabel"),
        ),
        "applicableFormActLabel": normalize_filed_forms_act_label(
            response.get("applicableFormActKey") or normalized_act_key,
            response.get("applicableFormActLabel") or normalized_act_label,
        ),
        "currentUrl": str(response.get("currentUrl") or "").strip() or None,
    }


def _is_income_tax_inactive_or_expired_error_text(value: str | None) -> bool:
    token = str(value or "").strip().lower()
    if not token:
        return False
    return (
        "session is inactive" in token
        or "session expired" in token
        or "please login again" in token
        or "session required" in token
    )


def _normalize_form26as_assessment_year_options(options: list[Any] | None) -> list[dict[str, str]]:
    rows = options if isinstance(options, list) else []
    normalized: list[dict[str, str]] = []
    seen: set[str] = set()

    for row in rows:
        if isinstance(row, dict):
            raw_value = str(row.get("value") or "").strip()
            raw_label = str(row.get("label") or row.get("text") or row.get("title") or "").strip()
            base = raw_label or raw_value
        else:
            raw_value = ""
            raw_label = ""
            base = str(row or "").strip()

        label = normalize_assessment_year_label(base)
        if not label:
            continue
        value = normalize_assessment_year_label(raw_value) if raw_value else label
        if not value:
            value = label
        dedupe_key = f"{value}::{label}"
        if dedupe_key in seen:
            continue
        seen.add(dedupe_key)
        normalized.append({
            "value": value,
            "label": label,
        })

    def _start_year(option: dict[str, str]) -> int:
        token = str(option.get("label") or option.get("value") or "")
        match = re.search(r"(20\d{2})\s*-\s*(\d{2})", token)
        return int(match.group(1)) if match else -1

    normalized.sort(key=_start_year, reverse=True)
    return normalized


def _normalize_form26as_view_type_options(options: list[Any] | None) -> list[dict[str, str]]:
    rows = options if isinstance(options, list) else []
    normalized: list[dict[str, str]] = []
    seen: set[str] = set()

    for row in rows:
        if isinstance(row, dict):
            raw_value = str(row.get("value") or row.get("key") or row.get("id") or "").strip()
            raw_label = str(row.get("label") or row.get("text") or row.get("title") or row.get("value") or "").strip()
        else:
            raw_value = str(row or "").strip()
            raw_label = str(row or "").strip()

        token = str(raw_value or raw_label).strip().upper()
        if token == "PDF":
            token = "HTML"
        if token not in {"HTML", "TEXT"}:
            continue
        if token in seen:
            continue
        seen.add(token)
        normalized.append({
            "value": token,
            "label": "HTML" if token == "HTML" else "Text",
        })

    if normalized:
        return normalized
    return [
        {"value": "HTML", "label": "HTML"},
        {"value": "TEXT", "label": "Text"},
    ]


def upsert_income_tax_form26as_options(
    *,
    user_id: int,
    entity_id: str,
    workflow_type: str,
    assessment_years: list[Any] | None,
    view_types: list[Any] | None,
    source: str = "portal",
    fetched_at: datetime | None = None,
) -> dict[str, Any]:
    ensure_income_tax_form26as_options_table()
    safe_entity = _safe_entity_id(entity_id)
    safe_workflow_type = _safe_workflow_type(workflow_type)
    normalized_years = _normalize_form26as_assessment_year_options(assessment_years)
    normalized_view_types = _normalize_form26as_view_type_options(view_types)
    captured_at = fetched_at or _now_utc()

    with engine.begin() as connection:
        connection.execute(
            text(f"""
                INSERT INTO {INCOME_TAX_FORM26AS_OPTIONS_TABLE} (
                    user_id, entity_id, company_id, workflow_type,
                    assessment_years, view_types, fetched_at, source, created_at, updated_at
                ) VALUES (
                    :user_id, :entity_id, :company_id, :workflow_type,
                    CAST(:assessment_years AS jsonb), CAST(:view_types AS jsonb), :fetched_at, :source, NOW(), NOW()
                )
                ON CONFLICT (user_id, entity_id, workflow_type) DO UPDATE SET
                    assessment_years = EXCLUDED.assessment_years,
                    view_types = EXCLUDED.view_types,
                    fetched_at = EXCLUDED.fetched_at,
                    source = EXCLUDED.source,
                    updated_at = NOW()
            """),
            {
                "user_id": int(user_id),
                "entity_id": safe_entity,
                "company_id": safe_entity,
                "workflow_type": safe_workflow_type,
                "assessment_years": json.dumps(normalized_years),
                "view_types": json.dumps(normalized_view_types),
                "fetched_at": captured_at,
                "source": str(source or "portal"),
            },
        )

    return {
        "assessmentYears": normalized_years,
        "viewTypes": normalized_view_types,
        "fetchedAt": captured_at.isoformat(),
        "source": str(source or "portal"),
    }


def get_income_tax_form26as_options(
    *,
    user_id: int,
    entity_id: str,
    workflow_type: str,
) -> dict[str, Any]:
    ensure_income_tax_form26as_options_table()
    safe_entity = _safe_entity_id(entity_id)
    safe_workflow_type = _safe_workflow_type(workflow_type)
    with engine.begin() as connection:
        row = connection.execute(
            text(f"""
                SELECT assessment_years, view_types, fetched_at, source, created_at, updated_at
                FROM {INCOME_TAX_FORM26AS_OPTIONS_TABLE}
                WHERE user_id = :user_id
                  AND entity_id = :entity_id
                  AND workflow_type = :workflow_type
                LIMIT 1
            """),
            {
                "user_id": int(user_id),
                "entity_id": safe_entity,
                "workflow_type": safe_workflow_type,
            },
        ).mappings().first()

    if not row:
        return {
            "assessmentYears": [],
            "viewTypes": [],
            "fetchedAt": None,
            "source": None,
        }

    return {
        "assessmentYears": _normalize_form26as_assessment_year_options(row.get("assessment_years") if isinstance(row.get("assessment_years"), list) else []),
        "viewTypes": _normalize_form26as_view_type_options(row.get("view_types") if isinstance(row.get("view_types"), list) else []),
        "fetchedAt": row.get("fetched_at").isoformat() if getattr(row.get("fetched_at"), "isoformat", None) else None,
        "source": str(row.get("source") or "").strip() or None,
        "createdAt": row.get("created_at").isoformat() if getattr(row.get("created_at"), "isoformat", None) else None,
        "updatedAt": row.get("updated_at").isoformat() if getattr(row.get("updated_at"), "isoformat", None) else None,
    }


def prepare_income_tax_form26as(
    *,
    user_id: int,
    entity_id: str,
    workflow_type: str | None = None,
    company_id: str | None = None,
    on_progress: Callable[[dict[str, Any]], None] | None = None,
) -> dict[str, Any]:
    scoped_entity_id = _safe_entity_id(entity_id)
    normalized_workflow_type = _safe_workflow_type(workflow_type)
    try:
        assert_income_tax_active_session(
            user_id=user_id,
            entity_id=scoped_entity_id,
            workflow_type=normalized_workflow_type,
        )
    except ValueError as session_error:
        if _is_income_tax_inactive_or_expired_error_text(str(session_error)):
            cached = get_income_tax_form26as_options(
                user_id=user_id,
                entity_id=scoped_entity_id,
                workflow_type=normalized_workflow_type,
            )
            cached_years = cached.get("assessmentYears") if isinstance(cached.get("assessmentYears"), list) else []
            cached_views = cached.get("viewTypes") if isinstance(cached.get("viewTypes"), list) else []
            if cached_years and cached_views:
                return {
                    "success": True,
                    "workflowType": normalized_workflow_type,
                    "status": "ready",
                    "assessmentYears": cached_years,
                    "viewTypes": cached_views,
                    "currentUrl": None,
                    "source": "cache",
                    "cached": True,
                    "fetchedAt": cached.get("fetchedAt"),
                }
        raise

    response = _send_session_daemon_command(
        action="form26as_prepare",
        payload={
            "edoxUserId": str(user_id),
            "companyId": scoped_entity_id,
            "workflowType": normalized_workflow_type,
            "company_id": str(company_id or scoped_entity_id),
        },
        timeout_seconds=FORM26AS_EXPORT_TIMEOUT_SECONDS,
        on_progress=on_progress,
    )

    success = bool(response.get("success"))
    code = str(response.get("code") or "").strip() or None
    error_text = str(response.get("error") or "").strip()

    if not success:
        if code in {"SESSION_REQUIRED", "SESSION_EXPIRED"} or _is_income_tax_inactive_or_expired_error_text(error_text):
            cached = get_income_tax_form26as_options(
                user_id=user_id,
                entity_id=scoped_entity_id,
                workflow_type=normalized_workflow_type,
            )
            cached_years = cached.get("assessmentYears") if isinstance(cached.get("assessmentYears"), list) else []
            cached_views = cached.get("viewTypes") if isinstance(cached.get("viewTypes"), list) else []
            if cached_years and cached_views:
                return {
                    "success": True,
                    "workflowType": normalized_workflow_type,
                    "status": "ready",
                    "assessmentYears": cached_years,
                    "viewTypes": cached_views,
                    "currentUrl": None,
                    "source": "cache",
                    "cached": True,
                    "fetchedAt": cached.get("fetchedAt"),
                }
        if code in {"SESSION_REQUIRED", "SESSION_BUSY", "WAITING_FOR_USER"}:
            raise ValueError(error_text or INCOME_TAX_SESSION_INACTIVE_MESSAGE)
        raise RuntimeError(error_text or "Form 26AS prepare failed")

    data = response.get("data") if isinstance(response.get("data"), dict) else {}
    assessment_years = response.get("assessmentYears")
    if not isinstance(assessment_years, list):
        assessment_years = data.get("assessmentYears") if isinstance(data.get("assessmentYears"), list) else []
    view_types = response.get("viewTypes")
    if not isinstance(view_types, list):
        view_types = data.get("viewTypes") if isinstance(data.get("viewTypes"), list) else []
    status = str(response.get("status") or data.get("status") or "ready").strip().lower() or "ready"

    normalized_years = _normalize_form26as_assessment_year_options(assessment_years)
    normalized_views = _normalize_form26as_view_type_options(view_types)
    if normalized_years and normalized_views:
        upsert_income_tax_form26as_options(
            user_id=user_id,
            entity_id=scoped_entity_id,
            workflow_type=normalized_workflow_type,
            assessment_years=normalized_years,
            view_types=normalized_views,
            source="portal",
        )

    return {
        "success": True,
        "workflowType": normalized_workflow_type,
        "status": status,
        "assessmentYears": normalized_years,
        "viewTypes": normalized_views,
        "currentUrl": str(response.get("currentUrl") or data.get("currentUrl") or "").strip() or None,
        "source": "portal",
        "cached": False,
    }


def download_income_tax_form26as(
    *,
    user_id: int,
    entity_id: str,
    workflow_type: str | None = None,
    company_id: str | None = None,
    assessment_year_value: str,
    assessment_year_label: str,
    view_type: str,
    on_progress: Callable[[dict[str, Any]], None] | None = None,
) -> dict[str, Any]:
    scoped_entity_id = _safe_entity_id(entity_id)
    normalized_workflow_type = _safe_workflow_type(workflow_type)
    assert_income_tax_active_session(
        user_id=user_id,
        entity_id=scoped_entity_id,
        workflow_type=normalized_workflow_type,
    )

    normalized_view_type = normalize_form26as_download_view_type(view_type)
    normalized_value = normalize_assessment_year_value(assessment_year_value)
    normalized_label = normalize_assessment_year_label_for_download(assessment_year_label)

    response = _send_session_daemon_command(
        action="form26as_download",
        payload={
            "edoxUserId": str(user_id),
            "companyId": scoped_entity_id,
            "workflowType": normalized_workflow_type,
            "company_id": str(company_id or scoped_entity_id),
            "assessmentYearValue": normalized_value,
            "assessmentYearLabel": normalized_label,
            "viewType": normalized_view_type,
            "viewAs": normalized_view_type,
        },
        timeout_seconds=FORM26AS_EXPORT_TIMEOUT_SECONDS,
        on_progress=on_progress,
    )

    success = bool(response.get("success"))
    code = str(response.get("code") or "").strip() or None
    error_text = str(response.get("error") or "").strip()
    if not success:
        if code == "FORM26AS_LARGE_ON_DEMAND_REQUIRED":
            data_payload = response.get("data") if isinstance(response.get("data"), dict) else {}
            return {
                "success": False,
                "workflowType": normalized_workflow_type,
                "status": "on_demand_required",
                "code": code,
                "error": error_text or "This Form 26AS is too large to download directly. Please login to TRACES and submit an on-demand Text download request.",
                "data": data_payload if isinstance(data_payload, dict) else {},
                "assessmentYearValue": str(response.get("assessmentYearValue") or normalized_value),
                "assessmentYearLabel": str(response.get("assessmentYearLabel") or normalized_label),
                "viewType": str(response.get("viewType") or normalized_view_type),
            }
        if code in {"SESSION_REQUIRED", "SESSION_BUSY", "WAITING_FOR_USER"}:
            raise ValueError(error_text or INCOME_TAX_SESSION_INACTIVE_MESSAGE)
        raise RuntimeError(error_text or "Form 26AS download failed")

    file_payload = response.get("file") if isinstance(response.get("file"), dict) else (
        response.get("data", {}).get("file") if isinstance(response.get("data"), dict) else {}
    )

    try:
        _sync_scoped_file_metadata_to_db(
            user_id=user_id,
            entity_id=scoped_entity_id,
            workflow_type=normalized_workflow_type,
        )
    except Exception:
        pass

    return {
        "success": True,
        "workflowType": normalized_workflow_type,
        "status": str(response.get("status") or "completed").strip().lower() or "completed",
        "assessmentYearValue": str(response.get("assessmentYearValue") or normalized_value),
        "assessmentYearLabel": str(response.get("assessmentYearLabel") or normalized_label),
        "viewType": str(response.get("viewType") or normalized_view_type),
        "file": file_payload if isinstance(file_payload, dict) else {},
    }


def _normalize_epay_tab_key(value: str | None) -> str:
    token = str(value or "").strip().lower().replace("-", "_").replace(" ", "_")
    aliases = {
        "saved_draft": INCOME_TAX_EPAY_TAB_SAVED_DRAFTS,
        "saved_drafts": INCOME_TAX_EPAY_TAB_SAVED_DRAFTS,
        "saveddrafts": INCOME_TAX_EPAY_TAB_SAVED_DRAFTS,
        "generated_challan": INCOME_TAX_EPAY_TAB_GENERATED_CHALLANS,
        "generated_challans": INCOME_TAX_EPAY_TAB_GENERATED_CHALLANS,
        "generatedchallans": INCOME_TAX_EPAY_TAB_GENERATED_CHALLANS,
        "payment_history": INCOME_TAX_EPAY_TAB_PAYMENT_HISTORY,
        "payment_histories": INCOME_TAX_EPAY_TAB_PAYMENT_HISTORY,
        "paymenthistory": INCOME_TAX_EPAY_TAB_PAYMENT_HISTORY,
    }
    if token in aliases:
        return aliases[token]
    return INCOME_TAX_EPAY_TAB_GENERATED_CHALLANS


def normalize_epay_applicable_act_key(value: str | None, label: str | None = None) -> str:
    token = str(value or "").strip().lower().replace("-", "_").replace(" ", "_")
    if token in {"income_tax_act_2025", "it_act_2025"}:
        return "income_tax_act_2025"
    if token in {"income_tax_act_1961", "it_act_1961"}:
        return "income_tax_act_1961"
    label_token = str(label or "").strip().lower()
    if "2025" in label_token:
        return "income_tax_act_2025"
    if "1961" in label_token:
        return "income_tax_act_1961"
    return token or "income_tax_act_unknown"


def normalize_epay_applicable_act_label(key: str | None, label: str | None = None) -> str:
    raw = str(label or "").strip()
    if raw:
        return raw
    normalized_key = normalize_epay_applicable_act_key(key, label)
    if normalized_key == "income_tax_act_2025":
        return "Income-tax Act, 2025"
    if normalized_key == "income_tax_act_1961":
        return "Income-tax Act, 1961"
    return "Income-tax Act"


def normalize_filed_forms_act_key(value: str | None, label: str | None = None) -> str:
    token = str(value or "").strip().lower().replace("-", "_").replace(" ", "_")
    if token in {"income_tax_act_2025", "it_act_2025"}:
        return "income_tax_act_2025"
    if token in {"income_tax_act_1961", "it_act_1961"}:
        return "income_tax_act_1961"
    if token in {"other_acts", "other_act"}:
        return "other_acts"
    label_token = str(label or "").strip().lower()
    if "2025" in label_token:
        return "income_tax_act_2025"
    if "1961" in label_token:
        return "income_tax_act_1961"
    if "other acts" in label_token:
        return "other_acts"
    return "income_tax_act_1961"


def normalize_filed_forms_act_label(key: str | None, label: str | None = None) -> str:
    raw = str(label or "").strip()
    if raw:
        return raw
    normalized_key = normalize_filed_forms_act_key(key, label)
    if normalized_key == "income_tax_act_2025":
        return "Forms as per Income Tax Act 2025"
    if normalized_key == "income_tax_act_1961":
        return "Forms as per Income Tax Act 1961"
    if normalized_key == "other_acts":
        return "Forms as per Other Acts"
    return "Forms as per Income Tax Act 1961"


def normalize_epay_tab_keys(values: list[str] | None = None) -> list[str]:
    raw_values = values if isinstance(values, list) else []
    normalized: list[str] = []
    seen: set[str] = set()
    for raw in raw_values:
        token = _normalize_epay_tab_key(raw)
        if token in seen:
            continue
        seen.add(token)
        normalized.append(token)
    if not normalized:
        return [
            INCOME_TAX_EPAY_TAB_SAVED_DRAFTS,
            INCOME_TAX_EPAY_TAB_GENERATED_CHALLANS,
            INCOME_TAX_EPAY_TAB_PAYMENT_HISTORY,
        ]
    return normalized


def get_income_tax_epay_tab_label(tab_key: str | None) -> str:
    normalized_tab_key = _normalize_epay_tab_key(tab_key)
    if normalized_tab_key == INCOME_TAX_EPAY_TAB_SAVED_DRAFTS:
        return "Saved Drafts"
    if normalized_tab_key == INCOME_TAX_EPAY_TAB_PAYMENT_HISTORY:
        return "Payment History"
    return "Generated Challans"


def _normalize_epay_text(value: Any) -> str | None:
    token = str(value or "").replace("\xa0", " ").strip()
    return token or None


def _parse_epay_saved_on_date(value: Any) -> date | None:
    raw = str(value or "").strip()
    if not raw:
        return None
    token = raw.split(" ")[0].strip()
    for fmt in ("%d/%m/%Y", "%d-%m-%Y", "%d/%m/%y", "%d-%m-%y", "%Y-%m-%d"):
        try:
            return datetime.strptime(token, fmt).date()
        except Exception:
            continue
    return None


def _normalize_epay_row_key(row_payload: dict[str, Any], tab_key: str, row_index: int) -> str:
    explicit_uid = _normalize_epay_text(row_payload.get("rowUid"))
    if explicit_uid:
        return hashlib.sha1(explicit_uid.encode("utf-8")).hexdigest()
    explicit_key = _normalize_epay_text(row_payload.get("rowKey"))
    if explicit_key:
        return hashlib.sha1(explicit_key.encode("utf-8")).hexdigest()
    fields = [
        _normalize_epay_text(row_payload.get("crn")),
        _normalize_epay_text(row_payload.get("cin")),
        _normalize_epay_text(row_payload.get("bankReferenceNumber")),
        _normalize_epay_text(row_payload.get("paymentType")),
        _normalize_epay_text(row_payload.get("typeOfPayment")),
        _normalize_epay_text(row_payload.get("assessmentYear")),
        _normalize_epay_text(row_payload.get("taxYear")),
        _normalize_epay_text(row_payload.get("amount")),
        _normalize_epay_text(row_payload.get("mode")),
        _normalize_epay_text(row_payload.get("status")),
        _normalize_epay_text(row_payload.get("createdOn")),
        _normalize_epay_text(row_payload.get("savedOn")),
        _normalize_epay_text(row_payload.get("validTill")),
        _normalize_epay_text(row_payload.get("paymentDateTime")),
    ]
    compact = "|".join(item for item in fields if item)
    if not compact:
        compact = f"{tab_key}|row-{row_index + 1}"
    return hashlib.sha1(compact.encode("utf-8")).hexdigest()


def _normalize_epay_portal_row(row_payload: dict[str, Any], tab_key: str, row_index: int) -> dict[str, Any]:
    normalized_tab_key = _normalize_epay_tab_key(tab_key)
    created_on = _normalize_epay_text(row_payload.get("createdOn"))
    saved_on = _normalize_epay_text(row_payload.get("savedOn")) or created_on
    assessment_year = _normalize_epay_text(row_payload.get("assessmentYear")) or _normalize_epay_text(row_payload.get("taxYear"))
    type_of_payment = _normalize_epay_text(row_payload.get("typeOfPayment")) or _normalize_epay_text(row_payload.get("paymentType"))
    amount_text = _normalize_epay_text(row_payload.get("amount"))
    applicable_act_key = normalize_epay_applicable_act_key(
        row_payload.get("applicableActKey"),
        row_payload.get("applicableActLabel"),
    )
    applicable_act_label = normalize_epay_applicable_act_label(
        applicable_act_key,
        row_payload.get("applicableActLabel"),
    )
    row_uid = _normalize_epay_text(row_payload.get("rowUid")) or _normalize_epay_row_key(row_payload, normalized_tab_key, row_index)
    row_hash = hashlib.sha1(row_uid.encode("utf-8")).hexdigest() if row_uid else None
    normalized = {
        "rowKey": _normalize_epay_row_key(row_payload, normalized_tab_key, row_index),
        "rowUid": row_uid,
        "rowHash": row_hash,
        "tabKey": normalized_tab_key,
        "tabType": normalized_tab_key,
        "applicableActKey": applicable_act_key,
        "applicableActLabel": applicable_act_label,
        "assessmentYear": assessment_year,
        "typeOfPayment": type_of_payment,
        "savedOnText": saved_on,
        "crn": _normalize_epay_text(row_payload.get("crn")),
        "cin": _normalize_epay_text(row_payload.get("cin")),
        "bankReferenceNumber": _normalize_epay_text(row_payload.get("bankReferenceNumber")),
        "paymentDateTime": _normalize_epay_text(row_payload.get("paymentDateTime")),
        "paymentType": _normalize_epay_text(row_payload.get("paymentType")),
        "taxYear": _normalize_epay_text(row_payload.get("taxYear")) or assessment_year,
        "amount": amount_text,
        "amountValue": amount_text,
        "mode": _normalize_epay_text(row_payload.get("mode")),
        "status": _normalize_epay_text(row_payload.get("status")),
        "createdOn": created_on,
        "validTill": _normalize_epay_text(row_payload.get("validTill")),
        "savedOn": saved_on,
        "savedOnDate": _parse_epay_saved_on_date(saved_on),
        "portalRowIndex": row_payload.get("portalRowIndex"),
        "portalPageNumber": row_payload.get("portalPageNumber"),
        "fileId": _normalize_epay_text(row_payload.get("fileId")),
        "originalFileName": _normalize_epay_text(row_payload.get("originalFileName")),
        "storedFileName": _normalize_epay_text(row_payload.get("storedFileName")),
        "mimeType": _normalize_epay_text(row_payload.get("mimeType")),
        "fileSize": row_payload.get("fileSize"),
        "storageKey": _normalize_epay_text(row_payload.get("storageKey")),
        "downloadStatus": _normalize_epay_text(row_payload.get("downloadStatus")),
        "downloadedAt": _parse_iso_datetime(row_payload.get("downloadedAt")),
        "portalRow": row_payload,
    }
    return normalized


def _replace_epay_tab_rows(
    *,
    user_id: int,
    entity_id: str,
    workflow_type: str,
    tab_key: str,
    applicable_act_key: str,
    applicable_act_label: str,
    rows: list[dict[str, Any]],
    source_url: str | None = None,
    source_captured_at: datetime | None = None,
) -> None:
    ensure_income_tax_epay_tax_rows_table()
    safe_entity = _safe_entity_id(entity_id)
    safe_workflow_type = _safe_workflow_type(workflow_type)
    normalized_tab_key = _normalize_epay_tab_key(tab_key)
    normalized_act_key = normalize_epay_applicable_act_key(applicable_act_key, applicable_act_label)
    normalized_act_label = normalize_epay_applicable_act_label(normalized_act_key, applicable_act_label)
    captured_at = source_captured_at or _now_utc()

    with engine.begin() as connection:
        for row in rows:
            portal_row = row.get("portalRow")
            portal_row_json = json.dumps(portal_row, default=str) if isinstance(portal_row, (dict, list)) else None
            row_uid = str(row.get("rowUid") or row.get("rowKey") or "").strip() or _normalize_epay_row_key(row, normalized_tab_key, 0)
            row_hash = str(row.get("rowHash") or "").strip() or hashlib.sha1(row_uid.encode("utf-8")).hexdigest()
            connection.execute(
                text(f"""
                    INSERT INTO {INCOME_TAX_EPAY_TAX_ROWS_TABLE} (
                        user_id, entity_id, workflow_type, tab_key, tab_type, row_key, row_uid, row_hash,
                        applicable_act_key, applicable_act_label,
                        assessment_year, type_of_payment, amount_value, saved_on_text,
                        crn, cin, bank_reference_number, payment_date_time_text,
                        payment_type, tax_year, amount_text, mode, status,
                        created_on_text, valid_till_text, saved_on_date,
                        file_id, original_file_name, stored_file_name, mime_type, file_size, storage_key, download_status, downloaded_at,
                        source_url, source_captured_at, portal_row_index, portal_page_number, last_seen_at, portal_row, created_at, updated_at
                    ) VALUES (
                        :user_id, :entity_id, :workflow_type, :tab_key, :tab_type, :row_key, :row_uid, :row_hash,
                        :applicable_act_key, :applicable_act_label,
                        :assessment_year, :type_of_payment, :amount_value, :saved_on_text,
                        :crn, :cin, :bank_reference_number, :payment_date_time_text,
                        :payment_type, :tax_year, :amount_text, :mode, :status,
                        :created_on_text, :valid_till_text, :saved_on_date,
                        :file_id, :original_file_name, :stored_file_name, :mime_type, :file_size, :storage_key, :download_status, :downloaded_at,
                        :source_url, :source_captured_at, :portal_row_index, :portal_page_number, :last_seen_at, CAST(:portal_row AS JSONB),
                        NOW(), NOW()
                    )
                    ON CONFLICT (user_id, entity_id, workflow_type, applicable_act_key, tab_key, row_uid) DO UPDATE SET
                        row_hash = EXCLUDED.row_hash,
                        row_key = EXCLUDED.row_key,
                        tab_type = EXCLUDED.tab_type,
                        applicable_act_label = EXCLUDED.applicable_act_label,
                        assessment_year = EXCLUDED.assessment_year,
                        type_of_payment = EXCLUDED.type_of_payment,
                        amount_value = EXCLUDED.amount_value,
                        saved_on_text = EXCLUDED.saved_on_text,
                        crn = EXCLUDED.crn,
                        cin = EXCLUDED.cin,
                        bank_reference_number = EXCLUDED.bank_reference_number,
                        payment_date_time_text = EXCLUDED.payment_date_time_text,
                        payment_type = EXCLUDED.payment_type,
                        tax_year = EXCLUDED.tax_year,
                        amount_text = EXCLUDED.amount_text,
                        mode = EXCLUDED.mode,
                        status = EXCLUDED.status,
                        created_on_text = EXCLUDED.created_on_text,
                        valid_till_text = EXCLUDED.valid_till_text,
                        saved_on_date = EXCLUDED.saved_on_date,
                        file_id = COALESCE({INCOME_TAX_EPAY_TAX_ROWS_TABLE}.file_id, EXCLUDED.file_id),
                        original_file_name = COALESCE({INCOME_TAX_EPAY_TAX_ROWS_TABLE}.original_file_name, EXCLUDED.original_file_name),
                        stored_file_name = COALESCE({INCOME_TAX_EPAY_TAX_ROWS_TABLE}.stored_file_name, EXCLUDED.stored_file_name),
                        mime_type = COALESCE({INCOME_TAX_EPAY_TAX_ROWS_TABLE}.mime_type, EXCLUDED.mime_type),
                        file_size = COALESCE({INCOME_TAX_EPAY_TAX_ROWS_TABLE}.file_size, EXCLUDED.file_size),
                        storage_key = COALESCE({INCOME_TAX_EPAY_TAX_ROWS_TABLE}.storage_key, EXCLUDED.storage_key),
                        download_status = COALESCE({INCOME_TAX_EPAY_TAX_ROWS_TABLE}.download_status, EXCLUDED.download_status),
                        downloaded_at = COALESCE({INCOME_TAX_EPAY_TAX_ROWS_TABLE}.downloaded_at, EXCLUDED.downloaded_at),
                        source_url = EXCLUDED.source_url,
                        source_captured_at = EXCLUDED.source_captured_at,
                        portal_row_index = EXCLUDED.portal_row_index,
                        portal_page_number = EXCLUDED.portal_page_number,
                        last_seen_at = EXCLUDED.last_seen_at,
                        portal_row = EXCLUDED.portal_row,
                        updated_at = NOW()
                """),
                {
                    "user_id": int(user_id),
                    "entity_id": safe_entity,
                    "workflow_type": safe_workflow_type,
                    "tab_key": normalized_tab_key,
                    "tab_type": normalized_tab_key,
                    "row_key": str(row.get("rowKey") or "").strip(),
                    "row_uid": row_uid,
                    "row_hash": row_hash,
                    "applicable_act_key": normalized_act_key,
                    "applicable_act_label": normalized_act_label,
                    "assessment_year": _normalize_epay_text(row.get("assessmentYear")) or _normalize_epay_text(row.get("taxYear")),
                    "type_of_payment": _normalize_epay_text(row.get("typeOfPayment")) or _normalize_epay_text(row.get("paymentType")),
                    "amount_value": _normalize_epay_text(row.get("amountValue")) or _normalize_epay_text(row.get("amount")),
                    "saved_on_text": _normalize_epay_text(row.get("savedOnText")) or _normalize_epay_text(row.get("savedOn")),
                    "crn": _normalize_epay_text(row.get("crn")),
                    "cin": _normalize_epay_text(row.get("cin")),
                    "bank_reference_number": _normalize_epay_text(row.get("bankReferenceNumber")),
                    "payment_date_time_text": _normalize_epay_text(row.get("paymentDateTime")),
                    "payment_type": _normalize_epay_text(row.get("paymentType")),
                    "tax_year": _normalize_epay_text(row.get("taxYear")),
                    "amount_text": _normalize_epay_text(row.get("amount")),
                    "mode": _normalize_epay_text(row.get("mode")),
                    "status": _normalize_epay_text(row.get("status")),
                    "created_on_text": _normalize_epay_text(row.get("createdOn")),
                    "valid_till_text": _normalize_epay_text(row.get("validTill")),
                    "saved_on_date": row.get("savedOnDate"),
                    "file_id": _normalize_epay_text(row.get("fileId")),
                    "original_file_name": _normalize_epay_text(row.get("originalFileName")),
                    "stored_file_name": _normalize_epay_text(row.get("storedFileName")),
                    "mime_type": _normalize_epay_text(row.get("mimeType")),
                    "file_size": int(row.get("fileSize") or 0) if str(row.get("fileSize") or "").strip() else None,
                    "storage_key": _normalize_epay_text(row.get("storageKey")),
                    "download_status": _normalize_epay_text(row.get("downloadStatus")),
                    "downloaded_at": row.get("downloadedAt"),
                    "source_url": _normalize_epay_text(source_url),
                    "source_captured_at": captured_at,
                    "portal_row_index": int(row.get("portalRowIndex") or 0) if str(row.get("portalRowIndex") or "").strip() else None,
                    "portal_page_number": int(row.get("portalPageNumber") or 0) if str(row.get("portalPageNumber") or "").strip() else None,
                    "last_seen_at": captured_at,
                    "portal_row": portal_row_json,
                },
            )


def upsert_income_tax_epay_applicable_acts(
    *,
    user_id: int,
    entity_id: str,
    workflow_type: str,
    acts: list[dict[str, Any]] | None = None,
    fetched_at: datetime | None = None,
) -> list[dict[str, Any]]:
    ensure_income_tax_epay_acts_table()
    safe_entity = _safe_entity_id(entity_id)
    safe_workflow_type = _safe_workflow_type(workflow_type)
    captured_at = fetched_at or _now_utc()

    normalized_rows: list[dict[str, Any]] = []
    for index, item in enumerate(acts or []):
        if not isinstance(item, dict):
            continue
        key = normalize_epay_applicable_act_key(
            item.get("applicableActKey") or item.get("actCode"),
            item.get("applicableActLabel") or item.get("title"),
        )
        label = normalize_epay_applicable_act_label(
            key,
            item.get("applicableActLabel") or item.get("title"),
        )
        portal_order = item.get("portalOrder")
        if portal_order is None:
            portal_order = index + 1
        try:
            portal_order_value = int(portal_order)
        except Exception:
            portal_order_value = index + 1
        normalized_rows.append({
            "applicableActKey": key,
            "applicableActLabel": label,
            "portalOrder": portal_order_value,
        })

    if not normalized_rows:
        return []

    with engine.begin() as connection:
        for row in normalized_rows:
            connection.execute(
                text(f"""
                    INSERT INTO {INCOME_TAX_EPAY_ACTS_TABLE} (
                        user_id, entity_id, company_id, workflow_type,
                        applicable_act_key, applicable_act_label, portal_order,
                        fetched_at, created_at, updated_at
                    ) VALUES (
                        :user_id, :entity_id, :company_id, :workflow_type,
                        :applicable_act_key, :applicable_act_label, :portal_order,
                        :fetched_at, NOW(), NOW()
                    )
                    ON CONFLICT (user_id, entity_id, workflow_type, applicable_act_key) DO UPDATE SET
                        applicable_act_label = EXCLUDED.applicable_act_label,
                        portal_order = EXCLUDED.portal_order,
                        fetched_at = EXCLUDED.fetched_at,
                        updated_at = NOW()
                """),
                {
                    "user_id": int(user_id),
                    "entity_id": safe_entity,
                    "company_id": safe_entity,
                    "workflow_type": safe_workflow_type,
                    "applicable_act_key": row["applicableActKey"],
                    "applicable_act_label": row["applicableActLabel"],
                    "portal_order": row["portalOrder"],
                    "fetched_at": captured_at,
                },
            )
    return normalized_rows


def list_income_tax_epay_applicable_acts(
    *,
    user_id: int,
    entity_id: str,
    workflow_type: str | None = None,
) -> list[dict[str, Any]]:
    ensure_income_tax_epay_acts_table()
    safe_entity = _safe_entity_id(entity_id)
    safe_workflow_type = _safe_workflow_type(workflow_type)
    with engine.begin() as connection:
        rows = connection.execute(
            text(f"""
                SELECT applicable_act_key, applicable_act_label, portal_order, fetched_at, created_at, updated_at
                FROM {INCOME_TAX_EPAY_ACTS_TABLE}
                WHERE user_id = :user_id
                  AND entity_id = :entity_id
                  AND workflow_type = :workflow_type
                ORDER BY portal_order ASC NULLS LAST, applicable_act_label ASC
            """),
            {
                "user_id": int(user_id),
                "entity_id": safe_entity,
                "workflow_type": safe_workflow_type,
            },
        ).mappings().all()

    return [
        {
            "applicableActKey": normalize_epay_applicable_act_key(row.get("applicable_act_key"), row.get("applicable_act_label")),
            "applicableActLabel": normalize_epay_applicable_act_label(row.get("applicable_act_key"), row.get("applicable_act_label")),
            "portalOrder": int(row.get("portal_order") or 0) if row.get("portal_order") is not None else None,
            "fetchedAt": row.get("fetched_at").isoformat() if getattr(row.get("fetched_at"), "isoformat", None) else None,
            "createdAt": row.get("created_at").isoformat() if getattr(row.get("created_at"), "isoformat", None) else None,
            "updatedAt": row.get("updated_at").isoformat() if getattr(row.get("updated_at"), "isoformat", None) else None,
        }
        for row in rows
    ]


def persist_income_tax_epay_tax_rows(
    *,
    user_id: int,
    entity_id: str,
    workflow_type: str | None = None,
    content_payload: dict[str, Any] | None = None,
) -> dict[str, Any]:
    safe_entity = _safe_entity_id(entity_id)
    safe_workflow_type = _safe_workflow_type(workflow_type)
    ensure_income_tax_epay_tax_rows_table()
    ensure_income_tax_epay_acts_table()
    content = content_payload if isinstance(content_payload, dict) else {}
    sync_results = content.get("results") if isinstance(content.get("results"), list) else []
    table_data = content.get("tableData") if isinstance(content.get("tableData"), dict) else None

    acts_payload = content.get("acts") if isinstance(content.get("acts"), list) else []
    if isinstance(content.get("content"), dict) and isinstance(content.get("content", {}).get("options"), list):
        acts_payload = acts_payload + list(content.get("content", {}).get("options", []))
    persisted_acts = upsert_income_tax_epay_applicable_acts(
        user_id=user_id,
        entity_id=safe_entity,
        workflow_type=safe_workflow_type,
        acts=acts_payload,
    )

    datasets: list[dict[str, Any]] = []
    if isinstance(table_data, dict):
        datasets.append({
            "applicableActKey": table_data.get("applicableActKey") or content.get("selectedAct", {}).get("applicableActKey") if isinstance(content.get("selectedAct"), dict) else content.get("applicableActKey"),
            "applicableActLabel": table_data.get("applicableActLabel") or content.get("selectedAct", {}).get("applicableActLabel") if isinstance(content.get("selectedAct"), dict) else content.get("applicableActLabel"),
            "tableData": table_data,
            "status": "success",
        })
    for item in sync_results:
        if not isinstance(item, dict):
            continue
        if not isinstance(item.get("tableData"), dict):
            continue
        datasets.append({
            "applicableActKey": item.get("applicableActKey"),
            "applicableActLabel": item.get("applicableActLabel"),
            "tableData": item.get("tableData"),
            "status": item.get("status") or "success",
        })

    if not datasets:
        return {
            "persisted": False,
            "rowsPersisted": 0,
            "actsPersisted": len(persisted_acts),
            "tabs": [],
        }

    tab_results: list[dict[str, Any]] = []
    total_rows = 0
    captured_at = _now_utc()
    persisted_tabs_count = 0

    for dataset in datasets:
        table_payload = dataset.get("tableData") if isinstance(dataset.get("tableData"), dict) else {}
        rows_by_tab = table_payload.get("rowsByTab") if isinstance(table_payload.get("rowsByTab"), dict) else {}
        if not rows_by_tab:
            continue
        dataset_captured_at = _parse_iso_datetime(table_payload.get("capturedAt")) or captured_at
        source_url = _normalize_epay_text(table_payload.get("currentUrl")) or _normalize_epay_text(content.get("currentUrl"))
        dataset_act_key = normalize_epay_applicable_act_key(
            dataset.get("applicableActKey"),
            dataset.get("applicableActLabel"),
        )
        dataset_act_label = normalize_epay_applicable_act_label(
            dataset_act_key,
            dataset.get("applicableActLabel"),
        )
        upsert_income_tax_epay_applicable_acts(
            user_id=user_id,
            entity_id=safe_entity,
            workflow_type=safe_workflow_type,
            acts=[{
                "applicableActKey": dataset_act_key,
                "applicableActLabel": dataset_act_label,
                "portalOrder": len(persisted_acts) + 1,
            }],
            fetched_at=dataset_captured_at,
        )

        tabs_payload = table_payload.get("tabs") if isinstance(table_payload.get("tabs"), list) else []
        tab_availability: dict[str, bool] = {}
        for tab_payload in tabs_payload:
            if not isinstance(tab_payload, dict):
                continue
            key = _normalize_epay_tab_key(tab_payload.get("key") or tab_payload.get("tabKey"))
            if "available" in tab_payload:
                tab_availability[key] = bool(tab_payload.get("available"))

        for tab_key_raw, rows in rows_by_tab.items():
            normalized_tab_key = _normalize_epay_tab_key(tab_key_raw)
            if normalized_tab_key in tab_availability and not tab_availability[normalized_tab_key]:
                tab_results.append({
                    "applicableActKey": dataset_act_key,
                    "applicableActLabel": dataset_act_label,
                    "tabKey": normalized_tab_key,
                    "tabLabel": get_income_tax_epay_tab_label(normalized_tab_key),
                    "rowsPersisted": 0,
                    "skipped": True,
                    "reason": "tab_unavailable_on_portal",
                })
                continue

            normalized_rows: list[dict[str, Any]] = []
            if isinstance(rows, list):
                for index, row in enumerate(rows):
                    if not isinstance(row, dict):
                        continue
                    enriched_row = {
                        **row,
                        "applicableActKey": row.get("applicableActKey") or dataset_act_key,
                        "applicableActLabel": row.get("applicableActLabel") or dataset_act_label,
                        "tabType": normalized_tab_key,
                    }
                    normalized_rows.append(_normalize_epay_portal_row(enriched_row, normalized_tab_key, index))
            _replace_epay_tab_rows(
                user_id=user_id,
                entity_id=safe_entity,
                workflow_type=safe_workflow_type,
                tab_key=normalized_tab_key,
                applicable_act_key=dataset_act_key,
                applicable_act_label=dataset_act_label,
                rows=normalized_rows,
                source_url=source_url,
                source_captured_at=dataset_captured_at,
            )
            persisted_tabs_count += 1
            total_rows += len(normalized_rows)
            tab_results.append({
                "applicableActKey": dataset_act_key,
                "applicableActLabel": dataset_act_label,
                "tabKey": normalized_tab_key,
                "tabLabel": get_income_tax_epay_tab_label(normalized_tab_key),
                "rowsPersisted": len(normalized_rows),
            })

    return {
        "persisted": persisted_tabs_count > 0,
        "rowsPersisted": total_rows,
        "actsPersisted": len(persisted_acts),
        "tabs": tab_results,
        "capturedAt": captured_at.isoformat(),
        "syncStatus": "partial" if any(bool(item.get("skipped")) for item in tab_results) else "success",
    }


def _list_epay_tab_summaries(
    *,
    user_id: int,
    entity_id: str,
    workflow_type: str,
    applicable_act_key: str | None = None,
) -> list[dict[str, Any]]:
    ensure_income_tax_epay_tax_rows_table()
    safe_entity = _safe_entity_id(entity_id)
    safe_workflow_type = _safe_workflow_type(workflow_type)
    normalized_act_key = normalize_epay_applicable_act_key(applicable_act_key, None) if applicable_act_key else None
    filters = [
        "user_id = :user_id",
        "entity_id = :entity_id",
        "workflow_type = :workflow_type",
    ]
    params: dict[str, Any] = {
        "user_id": int(user_id),
        "entity_id": safe_entity,
        "workflow_type": safe_workflow_type,
    }
    if normalized_act_key:
        filters.append("applicable_act_key = :applicable_act_key")
        params["applicable_act_key"] = normalized_act_key
    where_clause = " AND ".join(filters)

    with engine.begin() as connection:
        summary_rows = connection.execute(
            text(f"""
                SELECT tab_key, COUNT(*) AS row_count, MAX(source_captured_at) AS last_synced_at
                FROM {INCOME_TAX_EPAY_TAX_ROWS_TABLE}
                WHERE {where_clause}
                GROUP BY tab_key
            """),
            params,
        ).mappings().all()

    by_key: dict[str, dict[str, Any]] = {}
    for row in summary_rows:
        tab_key = _normalize_epay_tab_key(row.get("tab_key"))
        by_key[tab_key] = {
            "tabKey": tab_key,
            "tabLabel": get_income_tax_epay_tab_label(tab_key),
            "rowCount": int(row.get("row_count") or 0),
            "lastSyncedAt": row.get("last_synced_at").isoformat() if getattr(row.get("last_synced_at"), "isoformat", None) else None,
        }

    ordered: list[dict[str, Any]] = []
    for tab_key in (
        INCOME_TAX_EPAY_TAB_SAVED_DRAFTS,
        INCOME_TAX_EPAY_TAB_GENERATED_CHALLANS,
        INCOME_TAX_EPAY_TAB_PAYMENT_HISTORY,
    ):
        ordered.append(
            by_key.get(
                tab_key,
                {
                    "tabKey": tab_key,
                    "tabLabel": get_income_tax_epay_tab_label(tab_key),
                    "rowCount": 0,
                    "lastSyncedAt": None,
                },
            )
        )
    return ordered


def _list_epay_filter_options(
    *,
    user_id: int,
    entity_id: str,
    workflow_type: str,
    tab_key: str,
    applicable_act_key: str | None = None,
) -> dict[str, list[str]]:
    ensure_income_tax_epay_tax_rows_table()
    safe_entity = _safe_entity_id(entity_id)
    safe_workflow_type = _safe_workflow_type(workflow_type)
    normalized_tab_key = _normalize_epay_tab_key(tab_key)
    normalized_act_key = normalize_epay_applicable_act_key(applicable_act_key, None) if applicable_act_key else None
    filters = [
        "user_id = :user_id",
        "entity_id = :entity_id",
        "workflow_type = :workflow_type",
        "tab_key = :tab_key",
    ]
    params: dict[str, Any] = {
        "user_id": int(user_id),
        "entity_id": safe_entity,
        "workflow_type": safe_workflow_type,
        "tab_key": normalized_tab_key,
    }
    if normalized_act_key:
        filters.append("applicable_act_key = :applicable_act_key")
        params["applicable_act_key"] = normalized_act_key
    where_clause = " AND ".join(filters)
    with engine.begin() as connection:
        tax_year_rows = connection.execute(
            text(f"""
                SELECT DISTINCT COALESCE(assessment_year, tax_year) AS assessment_year
                FROM {INCOME_TAX_EPAY_TAX_ROWS_TABLE}
                WHERE {where_clause}
                  AND COALESCE(assessment_year, tax_year) IS NOT NULL
                  AND COALESCE(assessment_year, tax_year) <> ''
                ORDER BY assessment_year DESC
            """),
            params,
        ).all()
        payment_type_rows = connection.execute(
            text(f"""
                SELECT DISTINCT COALESCE(type_of_payment, payment_type) AS payment_type
                FROM {INCOME_TAX_EPAY_TAX_ROWS_TABLE}
                WHERE {where_clause}
                  AND COALESCE(type_of_payment, payment_type) IS NOT NULL
                  AND COALESCE(type_of_payment, payment_type) <> ''
                ORDER BY payment_type
            """),
            params,
        ).all()

    tax_years = [str(row[0]).strip() for row in tax_year_rows if str(row[0] or "").strip()]
    payment_types = [str(row[0]).strip() for row in payment_type_rows if str(row[0] or "").strip()]
    return {"taxYears": tax_years, "paymentTypes": payment_types}


def list_income_tax_epay_tax_rows(
    *,
    user_id: int,
    entity_id: str,
    workflow_type: str | None = None,
    applicable_act_key: str | None = None,
    tab_key: str | None = None,
    tax_year: str | None = None,
    payment_type: str | None = None,
    status: str | None = None,
    saved_on_from: str | None = None,
    saved_on_to: str | None = None,
    page: int = 1,
    page_size: int = 10,
) -> dict[str, Any]:
    ensure_income_tax_epay_tax_rows_table()
    safe_entity = _safe_entity_id(entity_id)
    safe_workflow_type = _safe_workflow_type(workflow_type)
    normalized_tab_key = _normalize_epay_tab_key(tab_key)
    normalized_act_key = normalize_epay_applicable_act_key(applicable_act_key, None) if applicable_act_key else None

    safe_page = max(1, int(page or 1))
    safe_page_size = max(1, min(200, int(page_size or 10)))
    offset = (safe_page - 1) * safe_page_size

    filters: list[str] = [
        "user_id = :user_id",
        "entity_id = :entity_id",
        "workflow_type = :workflow_type",
        "tab_key = :tab_key",
    ]
    params: dict[str, Any] = {
        "user_id": int(user_id),
        "entity_id": safe_entity,
        "workflow_type": safe_workflow_type,
        "tab_key": normalized_tab_key,
        "limit": safe_page_size,
        "offset": offset,
    }
    if normalized_act_key:
        filters.append("applicable_act_key = :applicable_act_key")
        params["applicable_act_key"] = normalized_act_key

    if _normalize_epay_text(tax_year):
        filters.append("COALESCE(assessment_year, tax_year) = :tax_year")
        params["tax_year"] = _normalize_epay_text(tax_year)
    if _normalize_epay_text(payment_type):
        filters.append("COALESCE(type_of_payment, payment_type) = :payment_type")
        params["payment_type"] = _normalize_epay_text(payment_type)
    if _normalize_epay_text(status):
        filters.append("LOWER(status) = LOWER(:status)")
        params["status"] = _normalize_epay_text(status)

    from_date = _parse_epay_saved_on_date(saved_on_from)
    to_date = _parse_epay_saved_on_date(saved_on_to)
    if saved_on_from and from_date is None:
        raise ValueError("Invalid savedOnFrom date. Expected format DD/MM/YYYY or YYYY-MM-DD.")
    if saved_on_to and to_date is None:
        raise ValueError("Invalid savedOnTo date. Expected format DD/MM/YYYY or YYYY-MM-DD.")
    if from_date:
        filters.append("saved_on_date >= :saved_on_from")
        params["saved_on_from"] = from_date
    if to_date:
        filters.append("saved_on_date <= :saved_on_to")
        params["saved_on_to"] = to_date

    where_clause = " AND ".join(filters)

    with engine.begin() as connection:
        total = int(connection.execute(
            text(f"SELECT COUNT(*) FROM {INCOME_TAX_EPAY_TAX_ROWS_TABLE} WHERE {where_clause}"),
            params,
        ).scalar() or 0)

        rows = connection.execute(
            text(f"""
                SELECT
                    id, tab_key, tab_type, row_key, row_uid, row_hash,
                    applicable_act_key, applicable_act_label,
                    assessment_year, type_of_payment, amount_value, saved_on_text,
                    crn, cin, bank_reference_number, payment_date_time_text,
                    payment_type, tax_year, amount_text, mode, status, created_on_text, valid_till_text,
                    saved_on_date, file_id, original_file_name, stored_file_name, mime_type, file_size, storage_key, download_status, downloaded_at,
                    source_url, source_captured_at, portal_row_index, portal_page_number, last_seen_at, portal_row, created_at, updated_at
                FROM {INCOME_TAX_EPAY_TAX_ROWS_TABLE}
                WHERE {where_clause}
                ORDER BY
                    saved_on_date DESC NULLS LAST,
                    source_captured_at DESC NULLS LAST,
                    updated_at DESC NULLS LAST,
                    id DESC
                LIMIT :limit
                OFFSET :offset
            """),
            params,
        ).mappings().all()

    items = []
    for row in rows:
        tab_row_key = _normalize_epay_tab_key(row.get("tab_key"))
        normalized_assessment_year = _normalize_epay_text(row.get("assessment_year")) or _normalize_epay_text(row.get("tax_year"))
        normalized_payment_type = _normalize_epay_text(row.get("type_of_payment")) or _normalize_epay_text(row.get("payment_type"))
        normalized_amount = _normalize_epay_text(row.get("amount_value")) or _normalize_epay_text(row.get("amount_text"))
        items.append({
            "id": str(row.get("id") or ""),
            "tabKey": tab_row_key,
            "tabLabel": get_income_tax_epay_tab_label(tab_row_key),
            "rowKey": str(row.get("row_key") or ""),
            "rowUid": _normalize_epay_text(row.get("row_uid")) or str(row.get("row_key") or ""),
            "rowHash": _normalize_epay_text(row.get("row_hash")),
            "applicableActKey": normalize_epay_applicable_act_key(row.get("applicable_act_key"), row.get("applicable_act_label")),
            "applicableActLabel": normalize_epay_applicable_act_label(row.get("applicable_act_key"), row.get("applicable_act_label")),
            "assessmentYear": normalized_assessment_year,
            "typeOfPayment": normalized_payment_type,
            "crn": _normalize_epay_text(row.get("crn")),
            "cin": _normalize_epay_text(row.get("cin")),
            "bankReferenceNumber": _normalize_epay_text(row.get("bank_reference_number")),
            "paymentDateTime": _normalize_epay_text(row.get("payment_date_time_text")),
            "paymentType": _normalize_epay_text(row.get("payment_type")) or normalized_payment_type,
            "taxYear": _normalize_epay_text(row.get("tax_year")) or normalized_assessment_year,
            "amount": normalized_amount,
            "mode": _normalize_epay_text(row.get("mode")),
            "status": _normalize_epay_text(row.get("status")),
            "createdOn": _normalize_epay_text(row.get("created_on_text")),
            "validTill": _normalize_epay_text(row.get("valid_till_text")),
            "savedOn": _normalize_epay_text(row.get("saved_on_text")) or (row.get("saved_on_date").isoformat() if getattr(row.get("saved_on_date"), "isoformat", None) else None),
            "fileId": _normalize_epay_text(row.get("file_id")),
            "originalFileName": _normalize_epay_text(row.get("original_file_name")),
            "storedFileName": _normalize_epay_text(row.get("stored_file_name")),
            "mimeType": _normalize_epay_text(row.get("mime_type")),
            "fileSize": int(row.get("file_size") or 0) if row.get("file_size") is not None else None,
            "storageKey": _normalize_epay_text(row.get("storage_key")),
            "downloadStatus": _normalize_epay_text(row.get("download_status")),
            "downloadedAt": row.get("downloaded_at").isoformat() if getattr(row.get("downloaded_at"), "isoformat", None) else None,
            "hasStoredFile": bool(_normalize_epay_text(row.get("file_id"))),
            "portalRowIndex": int(row.get("portal_row_index") or 0) if row.get("portal_row_index") is not None else None,
            "portalPageNumber": int(row.get("portal_page_number") or 0) if row.get("portal_page_number") is not None else None,
            "lastSeenAt": row.get("last_seen_at").isoformat() if getattr(row.get("last_seen_at"), "isoformat", None) else None,
            "sourceUrl": _normalize_epay_text(row.get("source_url")),
            "sourceCapturedAt": row.get("source_captured_at").isoformat() if getattr(row.get("source_captured_at"), "isoformat", None) else None,
            "createdAt": row.get("created_at").isoformat() if getattr(row.get("created_at"), "isoformat", None) else None,
            "updatedAt": row.get("updated_at").isoformat() if getattr(row.get("updated_at"), "isoformat", None) else None,
            "portalRow": row.get("portal_row") if isinstance(row.get("portal_row"), dict) else None,
        })

    return {
        "items": items,
        "total": total,
        "page": safe_page,
        "pageSize": safe_page_size,
        "tabKey": normalized_tab_key,
        "tabLabel": get_income_tax_epay_tab_label(normalized_tab_key),
        "tabs": _list_epay_tab_summaries(
            user_id=user_id,
            entity_id=safe_entity,
            workflow_type=safe_workflow_type,
            applicable_act_key=normalized_act_key,
        ),
        "filterOptions": _list_epay_filter_options(
            user_id=user_id,
            entity_id=safe_entity,
            workflow_type=safe_workflow_type,
            tab_key=normalized_tab_key,
            applicable_act_key=normalized_act_key,
        ),
        "applicableActKey": normalized_act_key,
        "applicableActLabel": normalize_epay_applicable_act_label(normalized_act_key, None) if normalized_act_key else None,
    }


def get_income_tax_epay_tax_row_by_id(
    *,
    user_id: int,
    entity_id: str,
    workflow_type: str | None = None,
    row_id: int | str,
) -> dict[str, Any] | None:
    ensure_income_tax_epay_tax_rows_table()
    safe_entity = _safe_entity_id(entity_id)
    safe_workflow_type = _safe_workflow_type(workflow_type)
    try:
        safe_row_id = int(str(row_id or "").strip())
    except Exception:
        return None
    if safe_row_id <= 0:
        return None

    with engine.begin() as connection:
        row = connection.execute(
            text(f"""
                SELECT
                    id, tab_key, tab_type, row_key, row_uid, row_hash,
                    applicable_act_key, applicable_act_label,
                    assessment_year, type_of_payment, amount_value, saved_on_text,
                    crn, cin, bank_reference_number, payment_date_time_text,
                    payment_type, tax_year, amount_text, mode, status, created_on_text, valid_till_text,
                    file_id, original_file_name, stored_file_name, mime_type, file_size, storage_key, download_status, downloaded_at,
                    portal_row_index, portal_page_number, source_url, source_captured_at, last_seen_at, created_at, updated_at
                FROM {INCOME_TAX_EPAY_TAX_ROWS_TABLE}
                WHERE id = :row_id
                  AND user_id = :user_id
                  AND entity_id = :entity_id
                  AND workflow_type = :workflow_type
                LIMIT 1
            """),
            {
                "row_id": safe_row_id,
                "user_id": int(user_id),
                "entity_id": safe_entity,
                "workflow_type": safe_workflow_type,
            },
        ).mappings().first()

    if not row:
        return None

    normalized_tab_key = _normalize_epay_tab_key(row.get("tab_key"))
    assessment_year = _normalize_epay_text(row.get("assessment_year")) or _normalize_epay_text(row.get("tax_year"))
    type_of_payment = _normalize_epay_text(row.get("type_of_payment")) or _normalize_epay_text(row.get("payment_type"))
    amount_text = _normalize_epay_text(row.get("amount_value")) or _normalize_epay_text(row.get("amount_text"))
    return {
        "id": str(row.get("id") or ""),
        "tabKey": normalized_tab_key,
        "tabType": _normalize_epay_tab_key(row.get("tab_type")),
        "tabLabel": get_income_tax_epay_tab_label(normalized_tab_key),
        "rowKey": str(row.get("row_key") or ""),
        "rowUid": _normalize_epay_text(row.get("row_uid")) or str(row.get("row_key") or ""),
        "rowHash": _normalize_epay_text(row.get("row_hash")),
        "applicableActKey": normalize_epay_applicable_act_key(row.get("applicable_act_key"), row.get("applicable_act_label")),
        "applicableActLabel": normalize_epay_applicable_act_label(row.get("applicable_act_key"), row.get("applicable_act_label")),
        "assessmentYear": assessment_year,
        "typeOfPayment": type_of_payment,
        "amount": amount_text,
        "savedOn": _normalize_epay_text(row.get("saved_on_text")),
        "crn": _normalize_epay_text(row.get("crn")),
        "cin": _normalize_epay_text(row.get("cin")),
        "bankReferenceNumber": _normalize_epay_text(row.get("bank_reference_number")),
        "paymentDateTime": _normalize_epay_text(row.get("payment_date_time_text")),
        "mode": _normalize_epay_text(row.get("mode")),
        "status": _normalize_epay_text(row.get("status")),
        "createdOn": _normalize_epay_text(row.get("created_on_text")),
        "validTill": _normalize_epay_text(row.get("valid_till_text")),
        "fileId": _normalize_epay_text(row.get("file_id")),
        "originalFileName": _normalize_epay_text(row.get("original_file_name")),
        "storedFileName": _normalize_epay_text(row.get("stored_file_name")),
        "mimeType": _normalize_epay_text(row.get("mime_type")),
        "fileSize": int(row.get("file_size") or 0) if row.get("file_size") is not None else None,
        "storageKey": _normalize_epay_text(row.get("storage_key")),
        "downloadStatus": _normalize_epay_text(row.get("download_status")),
        "downloadedAt": row.get("downloaded_at").isoformat() if getattr(row.get("downloaded_at"), "isoformat", None) else None,
        "sourceUrl": _normalize_epay_text(row.get("source_url")),
        "sourceCapturedAt": row.get("source_captured_at").isoformat() if getattr(row.get("source_captured_at"), "isoformat", None) else None,
        "portalRowIndex": int(row.get("portal_row_index") or 0) if row.get("portal_row_index") is not None else None,
        "portalPageNumber": int(row.get("portal_page_number") or 0) if row.get("portal_page_number") is not None else None,
        "lastSeenAt": row.get("last_seen_at").isoformat() if getattr(row.get("last_seen_at"), "isoformat", None) else None,
        "createdAt": row.get("created_at").isoformat() if getattr(row.get("created_at"), "isoformat", None) else None,
        "updatedAt": row.get("updated_at").isoformat() if getattr(row.get("updated_at"), "isoformat", None) else None,
    }


def attach_income_tax_epay_row_file_metadata(
    *,
    user_id: int,
    entity_id: str,
    workflow_type: str | None = None,
    row_id: int | str,
    file_payload: dict[str, Any],
) -> bool:
    ensure_income_tax_epay_tax_rows_table()
    safe_entity = _safe_entity_id(entity_id)
    safe_workflow_type = _safe_workflow_type(workflow_type)
    try:
        safe_row_id = int(str(row_id or "").strip())
    except Exception:
        return False
    if safe_row_id <= 0:
        return False

    file_id = _normalize_epay_text(file_payload.get("fileId") or file_payload.get("id"))
    if not file_id:
        return False

    downloaded_at = _parse_iso_datetime(file_payload.get("downloadedAt")) or _now_utc()
    file_size_raw = file_payload.get("fileSize") or file_payload.get("size")
    try:
        file_size = int(float(file_size_raw)) if file_size_raw is not None else None
    except Exception:
        file_size = None

    with engine.begin() as connection:
        updated = connection.execute(
            text(f"""
                UPDATE {INCOME_TAX_EPAY_TAX_ROWS_TABLE}
                SET
                    file_id = :file_id,
                    original_file_name = :original_file_name,
                    stored_file_name = :stored_file_name,
                    mime_type = :mime_type,
                    file_size = :file_size,
                    storage_key = :storage_key,
                    download_status = :download_status,
                    downloaded_at = :downloaded_at,
                    updated_at = NOW()
                WHERE id = :row_id
                  AND user_id = :user_id
                  AND entity_id = :entity_id
                  AND workflow_type = :workflow_type
            """),
            {
                "row_id": safe_row_id,
                "user_id": int(user_id),
                "entity_id": safe_entity,
                "workflow_type": safe_workflow_type,
                "file_id": file_id,
                "original_file_name": _normalize_epay_text(file_payload.get("originalFileName") or file_payload.get("fileName")),
                "stored_file_name": _normalize_epay_text(file_payload.get("storedFileName")),
                "mime_type": _normalize_epay_text(file_payload.get("mimeType")) or "application/octet-stream",
                "file_size": file_size,
                "storage_key": _normalize_epay_text(file_payload.get("storageKey") or file_payload.get("storagePath")),
                "download_status": _normalize_epay_text(file_payload.get("downloadStatus")) or "downloaded",
                "downloaded_at": downloaded_at,
            },
        )
    return bool(updated.rowcount)


def clear_income_tax_epay_row_file_metadata(
    *,
    user_id: int,
    entity_id: str,
    workflow_type: str | None = None,
    file_id: str,
) -> int:
    ensure_income_tax_epay_tax_rows_table()
    safe_entity = _safe_entity_id(entity_id)
    safe_workflow_type = _safe_workflow_type(workflow_type)
    normalized_file_id = _normalize_epay_text(file_id)
    if not normalized_file_id:
        return 0

    with engine.begin() as connection:
        updated = connection.execute(
            text(f"""
                UPDATE {INCOME_TAX_EPAY_TAX_ROWS_TABLE}
                SET
                    file_id = NULL,
                    original_file_name = NULL,
                    stored_file_name = NULL,
                    mime_type = NULL,
                    file_size = NULL,
                    storage_key = NULL,
                    download_status = NULL,
                    downloaded_at = NULL,
                    updated_at = NOW()
                WHERE user_id = :user_id
                  AND entity_id = :entity_id
                  AND workflow_type = :workflow_type
                  AND file_id = :file_id
            """),
            {
                "user_id": int(user_id),
                "entity_id": safe_entity,
                "workflow_type": safe_workflow_type,
                "file_id": normalized_file_id,
            },
        )
    return int(updated.rowcount or 0)


def _normalize_filed_forms_text(value: Any) -> str | None:
    token = str(value or "").replace("\xa0", " ").strip()
    return token or None


def _build_filed_forms_row_uid(
    *,
    entity_id: str,
    workflow_type: str,
    applicable_form_act_key: str,
    form_type: str | None,
    statement_description: str | None,
) -> str:
    base = "|".join([
        _safe_entity_id(entity_id),
        _safe_workflow_type(workflow_type),
        normalize_filed_forms_act_key(applicable_form_act_key, None),
        str(form_type or "").strip().lower() or "na",
        str(statement_description or "").strip().lower() or "na",
    ])
    return hashlib.sha1(base.encode("utf-8")).hexdigest()


def persist_income_tax_filed_forms_rows(
    *,
    user_id: int,
    entity_id: str,
    workflow_type: str | None = None,
    applicable_form_act_key: str,
    applicable_form_act_label: str | None = None,
    rows: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    ensure_income_tax_filed_forms_table()
    safe_entity = _safe_entity_id(entity_id)
    safe_workflow_type = _safe_workflow_type(workflow_type)
    normalized_act_key = normalize_filed_forms_act_key(applicable_form_act_key, applicable_form_act_label)
    normalized_act_label = normalize_filed_forms_act_label(normalized_act_key, applicable_form_act_label)
    payload_rows = rows if isinstance(rows, list) else []
    captured_at = _now_utc()
    persisted = 0

    with engine.begin() as connection:
        for index, row in enumerate(payload_rows):
            if not isinstance(row, dict):
                continue
            form_type = _normalize_filed_forms_text(row.get("formType") or row.get("form_type"))
            form_name = _normalize_filed_forms_text(row.get("formName") or row.get("form_name"))
            statement_description = _normalize_filed_forms_text(row.get("statementDescription") or row.get("statement_description"))
            filings_till_date = _normalize_filed_forms_text(row.get("filingsTillDate") or row.get("filings_till_date"))
            recently_years = row.get("recentlyFiledAssessmentYears") if isinstance(row.get("recentlyFiledAssessmentYears"), list) else (
                row.get("recently_filed_assessment_years_json") if isinstance(row.get("recently_filed_assessment_years_json"), list) else []
            )
            row_uid = _normalize_filed_forms_text(row.get("rowUid") or row.get("row_uid")) or _build_filed_forms_row_uid(
                entity_id=safe_entity,
                workflow_type=safe_workflow_type,
                applicable_form_act_key=normalized_act_key,
                form_type=form_type,
                statement_description=statement_description,
            )
            portal_card_index = row.get("portalCardIndex")
            portal_page_number = row.get("portalPageNumber")
            try:
                portal_card_index_value = int(portal_card_index) if portal_card_index is not None and str(portal_card_index).strip() else (index + 1)
            except Exception:
                portal_card_index_value = index + 1
            try:
                portal_page_number_value = int(portal_page_number) if portal_page_number is not None and str(portal_page_number).strip() else 1
            except Exception:
                portal_page_number_value = 1

            connection.execute(
                text(f"""
                    INSERT INTO {INCOME_TAX_FILED_FORMS_TABLE} (
                        user_id, entity_id, workflow_type,
                        applicable_form_act_key, applicable_form_act_label,
                        form_type, form_name, statement_description, filings_till_date,
                        recently_filed_assessment_years_json, has_view_all,
                        portal_card_index, portal_page_number, row_uid, last_synced_at, created_at, updated_at
                    ) VALUES (
                        :user_id, :entity_id, :workflow_type,
                        :applicable_form_act_key, :applicable_form_act_label,
                        :form_type, :form_name, :statement_description, :filings_till_date,
                        CAST(:recently_filed_assessment_years_json AS JSONB), :has_view_all,
                        :portal_card_index, :portal_page_number, :row_uid, :last_synced_at, NOW(), NOW()
                    )
                    ON CONFLICT (user_id, entity_id, workflow_type, applicable_form_act_key, row_uid) DO UPDATE SET
                        applicable_form_act_label = EXCLUDED.applicable_form_act_label,
                        form_type = EXCLUDED.form_type,
                        form_name = EXCLUDED.form_name,
                        statement_description = EXCLUDED.statement_description,
                        filings_till_date = EXCLUDED.filings_till_date,
                        recently_filed_assessment_years_json = EXCLUDED.recently_filed_assessment_years_json,
                        has_view_all = EXCLUDED.has_view_all,
                        portal_card_index = EXCLUDED.portal_card_index,
                        portal_page_number = EXCLUDED.portal_page_number,
                        last_synced_at = EXCLUDED.last_synced_at,
                        updated_at = NOW()
                """),
                {
                    "user_id": int(user_id),
                    "entity_id": safe_entity,
                    "workflow_type": safe_workflow_type,
                    "applicable_form_act_key": normalized_act_key,
                    "applicable_form_act_label": normalized_act_label,
                    "form_type": form_type,
                    "form_name": form_name,
                    "statement_description": statement_description,
                    "filings_till_date": filings_till_date,
                    "recently_filed_assessment_years_json": json.dumps(recently_years, default=str),
                    "has_view_all": bool(row.get("hasViewAll") if "hasViewAll" in row else row.get("has_view_all")),
                    "portal_card_index": portal_card_index_value,
                    "portal_page_number": portal_page_number_value,
                    "row_uid": row_uid,
                    "last_synced_at": captured_at,
                },
            )
            persisted += 1

    return {
        "persisted": bool(persisted),
        "rowsPersisted": int(persisted),
        "capturedAt": captured_at.isoformat(),
        "applicableFormActKey": normalized_act_key,
        "applicableFormActLabel": normalized_act_label,
    }


def list_income_tax_filed_forms_rows(
    *,
    user_id: int,
    entity_id: str,
    workflow_type: str | None = None,
    applicable_form_act_key: str,
) -> list[dict[str, Any]]:
    ensure_income_tax_filed_forms_table()
    safe_entity = _safe_entity_id(entity_id)
    safe_workflow_type = _safe_workflow_type(workflow_type)
    normalized_act_key = normalize_filed_forms_act_key(applicable_form_act_key, None)

    with engine.begin() as connection:
        rows = connection.execute(
            text(f"""
                SELECT
                    id, applicable_form_act_key, applicable_form_act_label,
                    form_type, form_name, statement_description, filings_till_date,
                    recently_filed_assessment_years_json, has_view_all,
                    portal_card_index, portal_page_number, row_uid, last_synced_at,
                    created_at, updated_at
                FROM {INCOME_TAX_FILED_FORMS_TABLE}
                WHERE user_id = :user_id
                  AND entity_id = :entity_id
                  AND workflow_type = :workflow_type
                  AND applicable_form_act_key = :applicable_form_act_key
                ORDER BY
                    portal_page_number ASC NULLS LAST,
                    portal_card_index ASC NULLS LAST,
                    updated_at DESC,
                    id DESC
            """),
            {
                "user_id": int(user_id),
                "entity_id": safe_entity,
                "workflow_type": safe_workflow_type,
                "applicable_form_act_key": normalized_act_key,
            },
        ).mappings().all()

    output: list[dict[str, Any]] = []
    for row in rows:
        years = row.get("recently_filed_assessment_years_json") if isinstance(row.get("recently_filed_assessment_years_json"), list) else []
        output.append({
            "id": str(row.get("id") or ""),
            "applicableFormActKey": normalize_filed_forms_act_key(row.get("applicable_form_act_key"), row.get("applicable_form_act_label")),
            "applicableFormActLabel": normalize_filed_forms_act_label(row.get("applicable_form_act_key"), row.get("applicable_form_act_label")),
            "formType": _normalize_filed_forms_text(row.get("form_type")),
            "formName": _normalize_filed_forms_text(row.get("form_name")),
            "statementDescription": _normalize_filed_forms_text(row.get("statement_description")),
            "filingsTillDate": _normalize_filed_forms_text(row.get("filings_till_date")) or "0",
            "recentlyFiledAssessmentYears": years,
            "hasViewAll": bool(row.get("has_view_all") or False),
            "portalCardIndex": int(row.get("portal_card_index") or 0) if row.get("portal_card_index") is not None else None,
            "portalPageNumber": int(row.get("portal_page_number") or 0) if row.get("portal_page_number") is not None else None,
            "rowUid": _normalize_filed_forms_text(row.get("row_uid")),
            "lastSyncedAt": row.get("last_synced_at").isoformat() if getattr(row.get("last_synced_at"), "isoformat", None) else None,
            "createdAt": row.get("created_at").isoformat() if getattr(row.get("created_at"), "isoformat", None) else None,
            "updatedAt": row.get("updated_at").isoformat() if getattr(row.get("updated_at"), "isoformat", None) else None,
        })
    return output


def get_income_tax_filed_form_row_by_id(
    *,
    user_id: int,
    entity_id: str,
    workflow_type: str | None = None,
    filed_form_id: str | int,
) -> dict[str, Any] | None:
    ensure_income_tax_filed_forms_table()
    safe_entity = _safe_entity_id(entity_id)
    safe_workflow_type = _safe_workflow_type(workflow_type)
    try:
        safe_row_id = int(str(filed_form_id or "").strip())
    except Exception:
        return None
    if safe_row_id <= 0:
        return None

    with engine.begin() as connection:
        row = connection.execute(
            text(f"""
                SELECT
                    id, applicable_form_act_key, applicable_form_act_label,
                    form_type, form_name, statement_description, filings_till_date,
                    recently_filed_assessment_years_json, has_view_all,
                    portal_card_index, portal_page_number, row_uid, last_synced_at,
                    created_at, updated_at
                FROM {INCOME_TAX_FILED_FORMS_TABLE}
                WHERE id = :id
                  AND user_id = :user_id
                  AND entity_id = :entity_id
                  AND workflow_type = :workflow_type
                LIMIT 1
            """),
            {
                "id": safe_row_id,
                "user_id": int(user_id),
                "entity_id": safe_entity,
                "workflow_type": safe_workflow_type,
            },
        ).mappings().first()

    if not row:
        return None
    years = row.get("recently_filed_assessment_years_json") if isinstance(row.get("recently_filed_assessment_years_json"), list) else []
    return {
        "id": str(row.get("id") or ""),
        "applicableFormActKey": normalize_filed_forms_act_key(row.get("applicable_form_act_key"), row.get("applicable_form_act_label")),
        "applicableFormActLabel": normalize_filed_forms_act_label(row.get("applicable_form_act_key"), row.get("applicable_form_act_label")),
        "formType": _normalize_filed_forms_text(row.get("form_type")),
        "formName": _normalize_filed_forms_text(row.get("form_name")),
        "statementDescription": _normalize_filed_forms_text(row.get("statement_description")),
        "filingsTillDate": _normalize_filed_forms_text(row.get("filings_till_date")) or "0",
        "recentlyFiledAssessmentYears": years,
        "hasViewAll": bool(row.get("has_view_all") or False),
        "portalCardIndex": int(row.get("portal_card_index") or 0) if row.get("portal_card_index") is not None else None,
        "portalPageNumber": int(row.get("portal_page_number") or 0) if row.get("portal_page_number") is not None else None,
        "rowUid": _normalize_filed_forms_text(row.get("row_uid")),
        "lastSyncedAt": row.get("last_synced_at").isoformat() if getattr(row.get("last_synced_at"), "isoformat", None) else None,
        "createdAt": row.get("created_at").isoformat() if getattr(row.get("created_at"), "isoformat", None) else None,
        "updatedAt": row.get("updated_at").isoformat() if getattr(row.get("updated_at"), "isoformat", None) else None,
    }


def persist_income_tax_filed_form_details(
    *,
    user_id: int,
    entity_id: str,
    workflow_type: str | None = None,
    filed_form_id: str | int,
    filed_form_row: dict[str, Any],
    details: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    ensure_income_tax_filed_form_details_table()
    safe_entity = _safe_entity_id(entity_id)
    safe_workflow_type = _safe_workflow_type(workflow_type)
    try:
        safe_filed_form_id = int(str(filed_form_id or "").strip())
    except Exception:
        raise ValueError("Invalid filedFormId")
    if safe_filed_form_id <= 0:
        raise ValueError("Invalid filedFormId")

    applicable_form_act_key = normalize_filed_forms_act_key(
        filed_form_row.get("applicableFormActKey"),
        filed_form_row.get("applicableFormActLabel"),
    )
    payload_rows = details if isinstance(details, list) else []
    persisted = 0

    with engine.begin() as connection:
        for index, row in enumerate(payload_rows):
            if not isinstance(row, dict):
                continue
            assessment_year = _normalize_filed_forms_text(row.get("assessmentYear"))
            assessment_year_display = _normalize_filed_forms_text(row.get("assessmentYearDisplay")) or assessment_year
            filing_type = _normalize_filed_forms_text(row.get("filingType"))
            latest_status = _normalize_filed_forms_text(row.get("latestStatus"))
            latest_status_date = _normalize_filed_forms_text(row.get("latestStatusDate"))
            acknowledgement_no = _normalize_filed_forms_text(row.get("acknowledgementNo"))
            filing_date = _normalize_filed_forms_text(row.get("filingDate"))
            filed_by = _normalize_filed_forms_text(row.get("filedBy"))
            document_type = str(row.get("documentType") or "form").strip().lower() or "form"
            available_documents = row.get("availableDocuments") if isinstance(row.get("availableDocuments"), list) else []
            status_history = row.get("statusHistory") if isinstance(row.get("statusHistory"), list) else []
            row_uid = _normalize_filed_forms_text(row.get("rowUid"))
            if not row_uid:
                row_uid_raw = "|".join([
                    safe_entity,
                    safe_workflow_type,
                    str(safe_filed_form_id),
                    str(acknowledgement_no or assessment_year_display or "na").lower(),
                    str(filing_type or "na").lower(),
                    str(filing_date or "na").lower(),
                    str(index + 1),
                ])
                row_uid = hashlib.sha1(row_uid_raw.encode("utf-8")).hexdigest()

            connection.execute(
                text(f"""
                    INSERT INTO {INCOME_TAX_FILED_FORM_DETAILS_TABLE} (
                        user_id, entity_id, workflow_type, filed_form_id,
                        applicable_form_act_key, form_type, form_name,
                        assessment_year, assessment_year_display,
                        filing_type, latest_status, latest_status_date,
                        acknowledgement_no, filing_date, filed_by, document_type,
                        available_documents_json, status_history_json,
                        portal_card_index, row_uid, created_at, updated_at
                    ) VALUES (
                        :user_id, :entity_id, :workflow_type, :filed_form_id,
                        :applicable_form_act_key, :form_type, :form_name,
                        :assessment_year, :assessment_year_display,
                        :filing_type, :latest_status, :latest_status_date,
                        :acknowledgement_no, :filing_date, :filed_by, :document_type,
                        CAST(:available_documents_json AS JSONB), CAST(:status_history_json AS JSONB),
                        :portal_card_index, :row_uid, NOW(), NOW()
                    )
                    ON CONFLICT (user_id, entity_id, workflow_type, filed_form_id, row_uid) DO UPDATE SET
                        applicable_form_act_key = EXCLUDED.applicable_form_act_key,
                        form_type = EXCLUDED.form_type,
                        form_name = EXCLUDED.form_name,
                        assessment_year = EXCLUDED.assessment_year,
                        assessment_year_display = EXCLUDED.assessment_year_display,
                        filing_type = EXCLUDED.filing_type,
                        latest_status = EXCLUDED.latest_status,
                        latest_status_date = EXCLUDED.latest_status_date,
                        acknowledgement_no = EXCLUDED.acknowledgement_no,
                        filing_date = EXCLUDED.filing_date,
                        filed_by = EXCLUDED.filed_by,
                        document_type = EXCLUDED.document_type,
                        available_documents_json = EXCLUDED.available_documents_json,
                        status_history_json = EXCLUDED.status_history_json,
                        portal_card_index = EXCLUDED.portal_card_index,
                        updated_at = NOW()
                """),
                {
                    "user_id": int(user_id),
                    "entity_id": safe_entity,
                    "workflow_type": safe_workflow_type,
                    "filed_form_id": safe_filed_form_id,
                    "applicable_form_act_key": applicable_form_act_key,
                    "form_type": _normalize_filed_forms_text(filed_form_row.get("formType")),
                    "form_name": _normalize_filed_forms_text(filed_form_row.get("formName")),
                    "assessment_year": assessment_year,
                    "assessment_year_display": assessment_year_display,
                    "filing_type": filing_type,
                    "latest_status": latest_status,
                    "latest_status_date": latest_status_date,
                    "acknowledgement_no": acknowledgement_no,
                    "filing_date": filing_date,
                    "filed_by": filed_by,
                    "document_type": document_type,
                    "available_documents_json": json.dumps(available_documents, default=str),
                    "status_history_json": json.dumps(status_history, default=str),
                    "portal_card_index": int(row.get("portalCardIndex") or (index + 1)),
                    "row_uid": row_uid,
                },
            )
            persisted += 1

    return {
        "persisted": bool(persisted),
        "rowsPersisted": int(persisted),
    }


def list_income_tax_filed_form_details(
    *,
    user_id: int,
    entity_id: str,
    workflow_type: str | None = None,
    filed_form_id: str | int,
) -> list[dict[str, Any]]:
    ensure_income_tax_filed_form_details_table()
    safe_entity = _safe_entity_id(entity_id)
    safe_workflow_type = _safe_workflow_type(workflow_type)
    try:
        safe_filed_form_id = int(str(filed_form_id or "").strip())
    except Exception:
        return []
    if safe_filed_form_id <= 0:
        return []

    with engine.begin() as connection:
        rows = connection.execute(
            text(f"""
                SELECT
                    id, filed_form_id, applicable_form_act_key, form_type, form_name,
                    assessment_year, assessment_year_display, filing_type, latest_status, latest_status_date,
                    acknowledgement_no, filing_date, filed_by, document_type,
                    available_documents_json, status_history_json,
                    file_id, original_file_name, stored_file_name, mime_type, file_size, storage_key,
                    downloaded_at, download_status, portal_card_index, row_uid, created_at, updated_at
                FROM {INCOME_TAX_FILED_FORM_DETAILS_TABLE}
                WHERE user_id = :user_id
                  AND entity_id = :entity_id
                  AND workflow_type = :workflow_type
                  AND filed_form_id = :filed_form_id
                ORDER BY
                    COALESCE(filing_date, '') DESC,
                    COALESCE(latest_status_date, '') DESC,
                    COALESCE(downloaded_at, created_at) DESC,
                    portal_card_index ASC,
                    id DESC
            """),
            {
                "user_id": int(user_id),
                "entity_id": safe_entity,
                "workflow_type": safe_workflow_type,
                "filed_form_id": safe_filed_form_id,
            },
        ).mappings().all()

    output: list[dict[str, Any]] = []
    for row in rows:
        output.append({
            "id": str(row.get("id") or ""),
            "filedFormId": str(row.get("filed_form_id") or ""),
            "applicableFormActKey": normalize_filed_forms_act_key(row.get("applicable_form_act_key"), None),
            "formType": _normalize_filed_forms_text(row.get("form_type")),
            "formName": _normalize_filed_forms_text(row.get("form_name")),
            "assessmentYear": _normalize_filed_forms_text(row.get("assessment_year")),
            "assessmentYearDisplay": _normalize_filed_forms_text(row.get("assessment_year_display")),
            "filingType": _normalize_filed_forms_text(row.get("filing_type")),
            "latestStatus": _normalize_filed_forms_text(row.get("latest_status")),
            "latestStatusDate": _normalize_filed_forms_text(row.get("latest_status_date")),
            "acknowledgementNo": _normalize_filed_forms_text(row.get("acknowledgement_no")),
            "filingDate": _normalize_filed_forms_text(row.get("filing_date")),
            "filedBy": _normalize_filed_forms_text(row.get("filed_by")),
            "documentType": _normalize_filed_forms_text(row.get("document_type")) or "form",
            "availableDocuments": row.get("available_documents_json") if isinstance(row.get("available_documents_json"), list) else [],
            "statusHistory": row.get("status_history_json") if isinstance(row.get("status_history_json"), list) else [],
            "fileId": _normalize_filed_forms_text(row.get("file_id")),
            "originalFileName": _normalize_filed_forms_text(row.get("original_file_name")),
            "storedFileName": _normalize_filed_forms_text(row.get("stored_file_name")),
            "mimeType": _normalize_filed_forms_text(row.get("mime_type")),
            "fileSize": int(row.get("file_size") or 0) if row.get("file_size") is not None else None,
            "storageKey": _normalize_filed_forms_text(row.get("storage_key")),
            "downloadedAt": row.get("downloaded_at").isoformat() if getattr(row.get("downloaded_at"), "isoformat", None) else None,
            "downloadStatus": _normalize_filed_forms_text(row.get("download_status")),
            "portalCardIndex": int(row.get("portal_card_index") or 0) if row.get("portal_card_index") is not None else None,
            "rowUid": _normalize_filed_forms_text(row.get("row_uid")),
            "createdAt": row.get("created_at").isoformat() if getattr(row.get("created_at"), "isoformat", None) else None,
            "updatedAt": row.get("updated_at").isoformat() if getattr(row.get("updated_at"), "isoformat", None) else None,
        })
    return output


def get_income_tax_filed_form_detail_row_by_id(
    *,
    user_id: int,
    entity_id: str,
    workflow_type: str | None = None,
    detail_row_id: str | int,
) -> dict[str, Any] | None:
    ensure_income_tax_filed_form_details_table()
    safe_entity = _safe_entity_id(entity_id)
    safe_workflow_type = _safe_workflow_type(workflow_type)
    try:
        safe_detail_id = int(str(detail_row_id or "").strip())
    except Exception:
        return None
    if safe_detail_id <= 0:
        return None

    with engine.begin() as connection:
        row = connection.execute(
            text(f"""
                SELECT
                    id, filed_form_id, applicable_form_act_key, form_type, form_name,
                    assessment_year, assessment_year_display, filing_type, latest_status, latest_status_date,
                    acknowledgement_no, filing_date, filed_by, document_type,
                    available_documents_json, status_history_json,
                    file_id, original_file_name, stored_file_name, mime_type, file_size, storage_key,
                    downloaded_at, download_status, portal_card_index, row_uid, created_at, updated_at
                FROM {INCOME_TAX_FILED_FORM_DETAILS_TABLE}
                WHERE id = :id
                  AND user_id = :user_id
                  AND entity_id = :entity_id
                  AND workflow_type = :workflow_type
                LIMIT 1
            """),
            {
                "id": safe_detail_id,
                "user_id": int(user_id),
                "entity_id": safe_entity,
                "workflow_type": safe_workflow_type,
            },
        ).mappings().first()
    if not row:
        return None
    details = list_income_tax_filed_form_details(
        user_id=user_id,
        entity_id=entity_id,
        workflow_type=workflow_type,
        filed_form_id=row.get("filed_form_id"),
    )
    return next((item for item in details if str(item.get("id") or "") == str(row.get("id") or "")), None)


def attach_income_tax_filed_form_detail_file_metadata(
    *,
    user_id: int,
    entity_id: str,
    workflow_type: str | None = None,
    detail_row_id: str | int,
    file_payload: dict[str, Any],
) -> bool:
    ensure_income_tax_filed_form_details_table()
    safe_entity = _safe_entity_id(entity_id)
    safe_workflow_type = _safe_workflow_type(workflow_type)
    try:
        safe_detail_id = int(str(detail_row_id or "").strip())
    except Exception:
        return False
    if safe_detail_id <= 0:
        return False

    file_id = _normalize_filed_forms_text(file_payload.get("fileId") or file_payload.get("id"))
    if not file_id:
        return False

    downloaded_at = _parse_iso_datetime(file_payload.get("downloadedAt")) or _now_utc()
    file_size_raw = file_payload.get("fileSize") or file_payload.get("size")
    try:
        file_size = int(float(file_size_raw)) if file_size_raw is not None else None
    except Exception:
        file_size = None

    with engine.begin() as connection:
        updated = connection.execute(
            text(f"""
                UPDATE {INCOME_TAX_FILED_FORM_DETAILS_TABLE}
                SET
                    file_id = :file_id,
                    original_file_name = :original_file_name,
                    stored_file_name = :stored_file_name,
                    mime_type = :mime_type,
                    file_size = :file_size,
                    storage_key = :storage_key,
                    download_status = :download_status,
                    downloaded_at = :downloaded_at,
                    updated_at = NOW()
                WHERE id = :id
                  AND user_id = :user_id
                  AND entity_id = :entity_id
                  AND workflow_type = :workflow_type
            """),
            {
                "id": safe_detail_id,
                "user_id": int(user_id),
                "entity_id": safe_entity,
                "workflow_type": safe_workflow_type,
                "file_id": file_id,
                "original_file_name": _normalize_filed_forms_text(file_payload.get("originalFileName") or file_payload.get("fileName")),
                "stored_file_name": _normalize_filed_forms_text(file_payload.get("storedFileName")),
                "mime_type": _normalize_filed_forms_text(file_payload.get("mimeType")) or "application/octet-stream",
                "file_size": file_size,
                "storage_key": _normalize_filed_forms_text(file_payload.get("storageKey") or file_payload.get("storagePath")),
                "download_status": _normalize_filed_forms_text(file_payload.get("downloadStatus")) or "downloaded",
                "downloaded_at": downloaded_at,
            },
        )
    return bool(updated.rowcount)


def clear_income_tax_filed_form_detail_file_metadata(
    *,
    user_id: int,
    entity_id: str,
    workflow_type: str | None = None,
    file_id: str,
) -> int:
    ensure_income_tax_filed_form_details_table()
    safe_entity = _safe_entity_id(entity_id)
    safe_workflow_type = _safe_workflow_type(workflow_type)
    normalized_file_id = _normalize_filed_forms_text(file_id)
    if not normalized_file_id:
        return 0

    with engine.begin() as connection:
        updated = connection.execute(
            text(f"""
                UPDATE {INCOME_TAX_FILED_FORM_DETAILS_TABLE}
                SET
                    file_id = NULL,
                    original_file_name = NULL,
                    stored_file_name = NULL,
                    mime_type = NULL,
                    file_size = NULL,
                    storage_key = NULL,
                    download_status = NULL,
                    downloaded_at = NULL,
                    updated_at = NOW()
                WHERE user_id = :user_id
                  AND entity_id = :entity_id
                  AND workflow_type = :workflow_type
                  AND file_id = :file_id
            """),
            {
                "user_id": int(user_id),
                "entity_id": safe_entity,
                "workflow_type": safe_workflow_type,
                "file_id": normalized_file_id,
            },
        )
    return int(updated.rowcount or 0)


def _read_files_metadata() -> dict[str, Any]:
    _ensure_storage_dirs()
    with _METADATA_LOCK:
        try:
            raw = FILES_METADATA_FILE.read_text(encoding="utf-8")
            parsed = json.loads(raw or "{}")
            if not isinstance(parsed, dict):
                return {"version": FILES_METADATA_VERSION, "items": []}
            items = parsed.get("items")
            if not isinstance(items, list):
                items = []
            return {"version": parsed.get("version") or FILES_METADATA_VERSION, "items": items}
        except Exception:
            return {"version": FILES_METADATA_VERSION, "items": []}


def _write_files_metadata(payload: dict[str, Any]) -> None:
    FILES_METADATA_FILE.parent.mkdir(parents=True, exist_ok=True)
    with _METADATA_LOCK:
        safe_payload = {
            "version": FILES_METADATA_VERSION,
            "items": payload.get("items") if isinstance(payload.get("items"), list) else [],
        }
        temp_file = FILES_METADATA_FILE.with_name(f"{FILES_METADATA_FILE.name}.tmp")
        temp_file.write_text(json.dumps(safe_payload, indent=2), encoding="utf-8")
        temp_file.replace(FILES_METADATA_FILE)


def _cleanup_jobs_locked() -> None:
    now_ts = _now_utc().timestamp()
    stale_job_ids: list[str] = []
    for job_id, job in _JOBS.items():
        status = str(job.get("status") or "")
        if status not in {JOB_STATUS_COMPLETED, JOB_STATUS_FAILED, JOB_STATUS_CANCELLED}:
            continue
        completed_at = str(job.get("completedAt") or "").strip()
        if not completed_at:
            continue
        try:
            completed_dt = datetime.fromisoformat(completed_at)
        except Exception:
            stale_job_ids.append(job_id)
            continue
        if completed_dt.tzinfo is None:
            completed_dt = completed_dt.replace(tzinfo=timezone.utc)
        if (now_ts - completed_dt.timestamp()) > JOB_TTL_SECONDS:
            stale_job_ids.append(job_id)
    for job_id in stale_job_ids:
        _JOBS.pop(job_id, None)


def _create_job_record(
    *,
    job_type: str,
    user_id: int,
    entity_id: str,
    workflow_type: str | None = None,
    payload: dict[str, Any] | None = None,
) -> dict[str, Any]:
    job_id = f"itx_{uuid4().hex}"
    safe_entity = _safe_entity_id(entity_id)
    safe_workflow_type = _safe_workflow_type(workflow_type)
    safe_payload = _redact_sensitive(payload or {})
    created_at = _now_iso()
    job = {
        "jobId": job_id,
        "type": str(job_type or "").strip() or "unknown",
        "status": JOB_STATUS_QUEUED,
        "userId": user_id,
        "entityId": safe_entity,
        "workflowType": safe_workflow_type,
        "payload": safe_payload,
        "createdAt": created_at,
        "updatedAt": created_at,
        "startedAt": None,
        "completedAt": None,
        "result": None,
        "error": None,
    }
    with _JOBS_LOCK:
        _cleanup_jobs_locked()
        _JOBS[job_id] = job
    return dict(job)


def _update_job_record(job_id: str, patch: dict[str, Any] | None = None) -> dict[str, Any] | None:
    normalized_job_id = str(job_id or "").strip()
    if not normalized_job_id:
        return None
    patch_payload = patch or {}
    with _JOBS_LOCK:
        active = _JOBS.get(normalized_job_id)
        if not active:
            return None
        next_status = _normalize_status(str(patch_payload.get("status") or active.get("status") or JOB_STATUS_QUEUED))
        active.update(patch_payload)
        active["status"] = next_status
        active["updatedAt"] = _now_iso()
        if next_status == JOB_STATUS_RUNNING and not active.get("startedAt"):
            active["startedAt"] = _now_iso()
        if next_status in {JOB_STATUS_COMPLETED, JOB_STATUS_FAILED, JOB_STATUS_CANCELLED} and not active.get("completedAt"):
            active["completedAt"] = _now_iso()
        _cleanup_jobs_locked()
        return dict(active)


def _parse_json_line_output(stdout: str) -> dict[str, Any]:
    lines = [line.strip() for line in str(stdout or "").splitlines() if line.strip()]
    for line in reversed(lines):
        try:
            parsed = json.loads(line)
            if isinstance(parsed, dict):
                return parsed
        except Exception:
            continue
    return {}


def _start_worker_if_needed() -> None:
    global _WORKER_STARTED
    if _WORKER_STARTED:
        return
    with _WORKER_START_LOCK:
        if _WORKER_STARTED:
            return
        thread = threading.Thread(target=_job_worker_loop, name="income-tax-job-worker", daemon=True)
        thread.start()
        _WORKER_STARTED = True


def _job_worker_loop() -> None:
    while True:
        job_id, runner = _JOB_QUEUE.get()
        try:
            with _JOBS_LOCK:
                job = _JOBS.get(job_id)
                if not job:
                    continue
                if str(job.get("status")) in {JOB_STATUS_CANCELLED, JOB_STATUS_COMPLETED, JOB_STATUS_FAILED}:
                    continue
                job["status"] = JOB_STATUS_RUNNING
                job["startedAt"] = _now_iso()
                job["updatedAt"] = _now_iso()
            result_payload = runner(job)
            with _JOBS_LOCK:
                active = _JOBS.get(job_id)
                if not active:
                    continue
                normalized_status = _normalize_status(str(result_payload.get("status") or JOB_STATUS_COMPLETED))
                active["status"] = normalized_status
                active["updatedAt"] = _now_iso()
                if normalized_status in {JOB_STATUS_COMPLETED, JOB_STATUS_FAILED, JOB_STATUS_CANCELLED}:
                    active["completedAt"] = _now_iso()
                if "result" in result_payload:
                    active["result"] = result_payload.get("result")
                if "error" in result_payload:
                    active["error"] = result_payload.get("error")
                _cleanup_jobs_locked()
        except Exception as error:
            with _JOBS_LOCK:
                active = _JOBS.get(job_id)
                if active:
                    active["status"] = JOB_STATUS_FAILED
                    active["error"] = str(error)
                    active["updatedAt"] = _now_iso()
                    active["completedAt"] = _now_iso()
                    _cleanup_jobs_locked()
        finally:
            _JOB_QUEUE.task_done()


def assert_entity_access(entity_id: str, user_id: int | None) -> None:
    if user_id is None:
        raise PermissionError("User authentication required")
    normalized_entity = _safe_entity_id(entity_id)
    if not normalized_entity:
        raise ValueError("entity_id is required")
    with engine.begin() as connection:
        row = connection.execute(
            text(
                """
                SELECT 1
                FROM companies c
                INNER JOIN workspace_user_access wua
                  ON wua.workspace_id = c.workspace_id
                WHERE c.id::text = :entity_id
                  AND wua.user_id = :user_id
                  AND wua.is_active = TRUE
                LIMIT 1
                """
            ),
            {"entity_id": normalized_entity, "user_id": user_id},
        ).first()
    if not row:
        raise PermissionError("Entity is not accessible for this user")


def get_assessment_years() -> list[str]:
    years: list[str] = []
    for start_year in range(ASSESSMENT_YEAR_START, ASSESSMENT_YEAR_END - 1, -1):
        end_short = str((start_year + 1) % 100).zfill(2)
        years.append(f"A.Y. {start_year}-{end_short}")
    return years


def _sort_and_dedupe_assessment_years(values: list[str]) -> list[str]:
    import re

    seen: set[str] = set()
    output: list[str] = []
    for value in values:
        normalized = normalize_assessment_year_label(value)
        if not normalized or normalized in seen:
            continue
        seen.add(normalized)
        output.append(normalized)

    def _start_year(row: str) -> int:
        match = re.search(r"(20\d{2})\s*-\s*(\d{2})", str(row))
        if not match:
            return -1
        return int(match.group(1))

    output.sort(key=_start_year, reverse=True)
    return output


def get_portal_assessment_years(*, user_id: int, entity_id: str, workflow_type: str | None = None) -> list[str]:
    scoped_entity_id = _safe_entity_id(entity_id)
    if not scoped_entity_id:
        return []
    normalized_workflow_type = _safe_workflow_type(workflow_type)
    try:
        response = _send_session_daemon_command(
            action="session_assessment_years",
            payload={
                "edoxUserId": str(user_id),
                "companyId": scoped_entity_id,
                "workflowType": normalized_workflow_type,
            },
            timeout_seconds=90,
        )
    except Exception:
        return []

    if not bool(response.get("success", True)):
        return []
    raw_years = response.get("years")
    if not isinstance(raw_years, list):
        raw_years = response.get("data", {}).get("years") if isinstance(response.get("data"), dict) else []
    if not isinstance(raw_years, list):
        return []
    return _sort_and_dedupe_assessment_years([str(item or "") for item in raw_years])


def get_assessment_years_for_scope(*, user_id: int, entity_id: str, workflow_type: str | None = None) -> list[str]:
    fallback_years = get_assessment_years()
    portal_years = get_portal_assessment_years(
        user_id=user_id,
        entity_id=entity_id,
        workflow_type=workflow_type,
    )
    return portal_years if portal_years else fallback_years


def get_supported_itr_document_kinds() -> list[str]:
    return sorted(ITR_DOCUMENT_KINDS)


def create_mock_job(
    *,
    job_type: str,
    user_id: int,
    entity_id: str,
    workflow_type: str | None = None,
    payload: dict[str, Any] | None = None,
    final_status: str = JOB_STATUS_COMPLETED,
    delay_seconds: float = 0.15,
) -> dict[str, Any]:
    _ensure_storage_dirs()
    _start_worker_if_needed()
    normalized_final_status = _normalize_status(final_status)
    job = _create_job_record(
        job_type=job_type,
        user_id=user_id,
        entity_id=entity_id,
        workflow_type=workflow_type,
        payload=payload,
    )
    job_id = str(job["jobId"])

    def _runner(_active_job: dict[str, Any]) -> dict[str, Any]:
        if delay_seconds > 0:
            time.sleep(delay_seconds)
        if normalized_final_status == JOB_STATUS_WAITING_FOR_USER:
            return {
                "status": JOB_STATUS_WAITING_FOR_USER,
                "result": {"message": "Waiting for manual captcha/otp/user action"},
            }
        if normalized_final_status == JOB_STATUS_FAILED:
            return {
                "status": JOB_STATUS_FAILED,
                "error": "Mock job failed (phase-2 stub)",
            }
        return {
            "status": JOB_STATUS_COMPLETED,
            "result": {"message": "Mock job completed (phase-2 stub)"},
        }

    _JOB_QUEUE.put((job_id, _runner))
    return dict(job)


def get_job(
    job_id: str,
    *,
    user_id: int,
    entity_id: str,
    workflow_type: str | None = None,
) -> dict[str, Any] | None:
    normalized_job_id = str(job_id or "").strip()
    safe_entity = _safe_entity_id(entity_id)
    safe_workflow_type = _safe_workflow_type(workflow_type)
    if not normalized_job_id or not safe_entity:
        return None
    with _JOBS_LOCK:
        _cleanup_jobs_locked()
        job = _JOBS.get(normalized_job_id)
        if not job:
            return None
        if int(job.get("userId") or 0) != int(user_id):
            return None
        if str(job.get("entityId") or "") != safe_entity:
            return None
        if _safe_workflow_type(job.get("workflowType")) != safe_workflow_type:
            return None
        return dict(job)


def list_jobs(
    *,
    user_id: int,
    entity_id: str,
    workflow_type: str | None = None,
    status: str | None = None,
) -> list[dict[str, Any]]:
    safe_entity = _safe_entity_id(entity_id)
    safe_workflow_type = _safe_workflow_type(workflow_type)
    normalized_status = _normalize_status(status) if status else None
    with _JOBS_LOCK:
        _cleanup_jobs_locked()
        rows: list[dict[str, Any]] = []
        for job in _JOBS.values():
            if int(job.get("userId") or 0) != int(user_id):
                continue
            if str(job.get("entityId") or "") != safe_entity:
                continue
            if _safe_workflow_type(job.get("workflowType")) != safe_workflow_type:
                continue
            if normalized_status and str(job.get("status") or "") != normalized_status:
                continue
            rows.append(dict(job))
    rows.sort(key=lambda item: str(item.get("createdAt") or ""), reverse=True)
    return rows


def _normalize_file_token(value: str | None) -> str:
    return str(value or "").strip().lower()


def _canonical_file_source(value: str | None) -> str:
    token = _normalize_file_token(value).replace(" ", "_")
    if token in {"itr", "income_tax_portal", "income-tax-portal", "income_tax"}:
        return "itr"
    if token in {"form26as", "26as", "form-26as", "form_26as"}:
        return "form26as"
    if token in {"ais", "ais_portal", "ais-portal", "tis", "tis_portal", "ais_tis"}:
        return "ais"
    return token


def _normalize_year_token(value: str | None) -> str:
    raw = str(value or "").strip()
    if not raw:
        return ""
    import re

    match = re.search(r"(20\d{2})\s*-\s*(\d{2})", raw)
    if match:
        return f"{match.group(1)}-{match.group(2)}"
    return raw.replace("A.Y.", "").replace("FY", "").replace(" ", "").strip()


def _item_matches_file_scope(
    item: dict[str, Any],
    user_id: int,
    entity_id: str,
    workflow_type: str | None = None,
) -> bool:
    try:
        item_user_id = int(item.get("userId") or item.get("edoxUserId") or 0)
    except Exception:
        return False
    user_match = item_user_id == int(user_id)
    entity_token = str(item.get("entityId") or item.get("companyId") or "").strip()
    item_workflow_type = _safe_workflow_type(item.get("workflowType"))
    expected_workflow_type = _safe_workflow_type(workflow_type)
    if not user_match or entity_token != entity_id:
        return False
    if item_workflow_type != expected_workflow_type:
        return False
    company_id = str(item.get("companyId") or "").strip()
    if company_id and company_id != entity_id:
        return False
    return True


def _to_public_file_metadata(item: dict[str, Any]) -> dict[str, Any]:
    def _safe_int(value: Any) -> int:
        try:
            if value is None or value == "":
                return 0
            return int(float(value))
        except Exception:
            return 0

    source = _canonical_file_source(str(item.get("source") or item.get("category") or ""))
    assessment_year = str(item.get("assessmentYear") or "").strip() or None
    assessment_year_display = str(item.get("assessmentYearDisplay") or "").strip() or None
    if not assessment_year_display and assessment_year:
        assessment_year_display = f"A.Y.  {assessment_year}"
    result: dict[str, Any] = {
        "fileId": str(item.get("fileId") or item.get("id") or ""),
        "id": str(item.get("id") or item.get("fileId") or ""),
        "category": _canonical_file_source(str(item.get("category") or source or "")),
        "source": source or _canonical_file_source(str(item.get("category") or "")),
        "assessmentYear": assessment_year,
        "assessmentYearDisplay": assessment_year_display,
        "financialYear": str(item.get("financialYear") or "").strip() or None,
        "documentKind": str(item.get("documentKind") or "").strip() or None,
        "documentType": str(item.get("documentType") or "").strip() or None,
        "sourceModule": str(item.get("sourceModule") or item.get("source_module") or "").strip() or None,
        "downloadStatus": str(item.get("downloadStatus") or "").strip().lower() or None,
        "filingType": str(item.get("filingType") or "").strip() or None,
        "latestStatus": str(item.get("latestStatus") or "").strip() or None,
        "latestStatusDate": str(item.get("latestStatusDate") or "").strip() or None,
        "acknowledgementNo": str(item.get("acknowledgementNo") or "").strip() or None,
        "filingDate": str(item.get("filingDate") or "").strip() or None,
        "itrType": str(item.get("itrType") or "").strip() or None,
        "filedBy": str(item.get("filedBy") or "").strip() or None,
        "filingSection": str(item.get("filingSection") or "").strip() or None,
        "portalCardIndex": _safe_int(item.get("portalCardIndex")) if str(item.get("portalCardIndex") or "").strip() else None,
        "returnRecordUid": str(item.get("returnRecordUid") or "").strip() or None,
        "statusHistory": item.get("statusHistory") if isinstance(item.get("statusHistory"), list) else [],
        "viewAs": str(item.get("viewAs") or "").strip() or None,
        "fileName": str(item.get("fileName") or "").strip() or None,
        "originalFileName": str(item.get("originalFileName") or item.get("fileName") or "").strip() or None,
        "storedFileName": str(item.get("storedFileName") or "").strip() or None,
        "mimeType": str(item.get("mimeType") or "application/octet-stream").strip(),
        "fileSize": _safe_int(item.get("fileSize") or item.get("size") or 0),
        "size": _safe_int(item.get("size") or item.get("fileSize") or 0),
        "downloadedAt": str(item.get("downloadedAt") or item.get("createdAt") or "").strip() or None,
        "createdAt": str(item.get("createdAt") or "").strip() or None,
        "updatedAt": str(item.get("updatedAt") or "").strip() or None,
        "companyId": str(item.get("companyId") or item.get("entityId") or "").strip() or None,
        "edoxUserId": str(item.get("edoxUserId") or item.get("userId") or "").strip() or None,
        "workflowType": _safe_workflow_type(item.get("workflowType")),
        "portalUserIdMasked": str(item.get("portalUserIdMasked") or "").strip() or None,
    }
    if not result["fileId"]:
        result["fileId"] = result["id"] or ""
    if not result["id"]:
        result["id"] = result["fileId"] or ""
    return result


def _list_file_metadata_from_json(
    *,
    user_id: int,
    entity_id: str,
    workflow_type: str | None = None,
    category: str | None = None,
    source: str | None = None,
    document_kind: str | None = None,
    assessment_year: str | None = None,
    financial_year: str | None = None,
    download_status: str | None = None,
    include_private: bool = False,
) -> list[dict[str, Any]]:
    safe_entity = _safe_entity_id(entity_id)
    safe_workflow_type = _safe_workflow_type(workflow_type)
    normalized_category = _canonical_file_source(category)
    normalized_source = _canonical_file_source(source)
    normalized_document_kind = _normalize_file_token(document_kind)
    normalized_assessment_year = _normalize_year_token(assessment_year)
    normalized_financial_year = _normalize_year_token(financial_year)
    normalized_download_status = _normalize_file_token(download_status)
    store = _read_files_metadata()
    items = store.get("items") if isinstance(store.get("items"), list) else []
    scoped_rows: list[dict[str, Any]] = []
    for item in items:
        if not isinstance(item, dict):
            continue
        if not _item_matches_file_scope(item, user_id, safe_entity, safe_workflow_type):
            continue
        record_source = _canonical_file_source(str(item.get("source") or item.get("category") or ""))
        record_category = _canonical_file_source(str(item.get("category") or record_source or ""))
        if normalized_category and record_category != normalized_category:
            continue
        if normalized_source and record_source != normalized_source:
            continue
        record_document_kind = _normalize_file_token(
            str(item.get("documentKind") or item.get("documentType") or item.get("viewAs") or "")
        )
        if normalized_document_kind and record_document_kind != normalized_document_kind:
            continue
        record_assessment_year = _normalize_year_token(str(item.get("assessmentYear") or ""))
        if normalized_assessment_year and record_assessment_year != normalized_assessment_year:
            continue
        record_financial_year = _normalize_year_token(str(item.get("financialYear") or ""))
        if normalized_financial_year and record_financial_year != normalized_financial_year:
            continue
        metadata_payload = item.get("metadata") if isinstance(item.get("metadata"), dict) else {}
        record_download_status = _normalize_file_token(
            str(item.get("downloadStatus") or metadata_payload.get("downloadStatus") or "downloaded")
        )
        if normalized_download_status and record_download_status != normalized_download_status:
            continue
        scoped_rows.append(dict(item) if include_private else _to_public_file_metadata(item))
    scoped_rows.sort(key=lambda item: str(item.get("createdAt") or ""), reverse=True)
    return scoped_rows


def _to_private_file_metadata(item: dict[str, Any]) -> dict[str, Any]:
    public_payload = _to_public_file_metadata(item)
    metadata_payload = item.get("metadata") if isinstance(item.get("metadata"), dict) else {}
    payload = {
        **public_payload,
        "storagePath": str(item.get("storagePath") or item.get("storage_path") or "").strip() or None,
        "metadata": item.get("metadata"),
        "assessmentYearDisplay": str(item.get("assessmentYearDisplay") or metadata_payload.get("assessmentYearDisplay") or public_payload.get("assessmentYearDisplay") or "").strip() or None,
        "sourceModule": str(item.get("sourceModule") or item.get("source_module") or metadata_payload.get("sourceModule") or "").strip() or None,
        "downloadStatus": str(item.get("downloadStatus") or metadata_payload.get("downloadStatus") or public_payload.get("downloadStatus") or "").strip().lower() or None,
        "filingType": str(item.get("filingType") or metadata_payload.get("filingType") or "").strip() or None,
        "latestStatus": str(item.get("latestStatus") or metadata_payload.get("latestStatus") or "").strip() or None,
        "latestStatusDate": str(item.get("latestStatusDate") or metadata_payload.get("latestStatusDate") or "").strip() or None,
        "acknowledgementNo": str(item.get("acknowledgementNo") or metadata_payload.get("acknowledgementNo") or "").strip() or None,
        "filingDate": str(item.get("filingDate") or metadata_payload.get("filingDate") or "").strip() or None,
        "itrType": str(item.get("itrType") or metadata_payload.get("itrType") or "").strip() or None,
        "filedBy": str(item.get("filedBy") or metadata_payload.get("filedBy") or "").strip() or None,
        "filingSection": str(item.get("filingSection") or metadata_payload.get("filingSection") or "").strip() or None,
        "returnRecordUid": str(item.get("returnRecordUid") or metadata_payload.get("returnRecordUid") or "").strip() or None,
        "portalCardIndex": item.get("portalCardIndex") if item.get("portalCardIndex") is not None else metadata_payload.get("portalCardIndex"),
        "statusHistory": item.get("statusHistory") if isinstance(item.get("statusHistory"), list) else (
            metadata_payload.get("statusHistory") if isinstance(metadata_payload.get("statusHistory"), list) else []
        ),
    }
    payload["entityId"] = str(item.get("entityId") or item.get("entity_id") or payload.get("companyId") or "").strip() or None
    payload["userId"] = str(item.get("userId") or item.get("user_id") or payload.get("edoxUserId") or "").strip() or None
    payload["companyId"] = str(payload.get("companyId") or payload.get("entityId") or "").strip() or None
    payload["workflowType"] = _safe_workflow_type(item.get("workflowType") or item.get("workflow_type") or payload.get("workflowType"))
    return payload


def _sync_scoped_file_metadata_to_db(
    *,
    user_id: int,
    entity_id: str,
    workflow_type: str | None = None,
) -> None:
    safe_entity = _safe_entity_id(entity_id)
    safe_workflow_type = _safe_workflow_type(workflow_type)
    if not safe_entity:
        return

    ensure_income_tax_saved_files_table()
    scoped_items = _list_file_metadata_from_json(
        user_id=user_id,
        entity_id=safe_entity,
        workflow_type=safe_workflow_type,
        include_private=True,
    )
    if not scoped_items:
        return

    with engine.begin() as connection:
        for item in scoped_items:
            payload = _to_private_file_metadata(item)
            file_id = str(payload.get("fileId") or payload.get("id") or "").strip()
            if not file_id:
                continue
            file_size_raw = payload.get("fileSize") or payload.get("size") or 0
            try:
                file_size = int(float(file_size_raw))
            except Exception:
                file_size = 0
            downloaded_at = _parse_iso_datetime(payload.get("downloadedAt") or payload.get("createdAt"))
            created_at = _parse_iso_datetime(payload.get("createdAt"))
            updated_at = _parse_iso_datetime(payload.get("updatedAt")) or created_at or downloaded_at
            metadata_payload = payload.get("metadata")
            metadata_json = json.dumps(metadata_payload, default=str) if isinstance(metadata_payload, (dict, list)) else None
            status_history_payload = payload.get("statusHistory")
            status_history_json = json.dumps(status_history_payload, default=str) if isinstance(status_history_payload, list) else "[]"
            return_record_uid = str(payload.get("returnRecordUid") or "").strip() or None
            document_type = str(payload.get("documentType") or "").strip().lower() or None
            portal_card_index_raw = payload.get("portalCardIndex")
            try:
                portal_card_index = int(float(portal_card_index_raw)) if str(portal_card_index_raw or "").strip() else None
            except Exception:
                portal_card_index = None
            latest_status_raw = str(payload.get("latestStatus") or "").strip() or None
            latest_status = _shorten_latest_status(latest_status_raw)
            params = {
                "user_id": int(user_id),
                "entity_id": safe_entity,
                "workflow_type": safe_workflow_type,
                "file_id": file_id,
                "category": str(payload.get("category") or "").strip() or None,
                "source": _canonical_file_source(str(payload.get("source") or payload.get("category") or "")) or None,
                "assessment_year": str(payload.get("assessmentYear") or "").strip() or None,
                "assessment_year_display": str(payload.get("assessmentYearDisplay") or "").strip() or None,
                "financial_year": str(payload.get("financialYear") or "").strip() or None,
                "document_kind": str(payload.get("documentKind") or "").strip() or None,
                "document_type": document_type,
                "view_as": str(payload.get("viewAs") or "").strip() or None,
                "file_name": str(payload.get("fileName") or "").strip() or None,
                "original_file_name": str(payload.get("originalFileName") or payload.get("fileName") or "").strip() or None,
                "stored_file_name": str(payload.get("storedFileName") or "").strip() or None,
                "storage_path": str(payload.get("storagePath") or "").strip() or None,
                "storage_key": str(payload.get("storageKey") or payload.get("storagePath") or "").strip() or None,
                "mime_type": str(payload.get("mimeType") or "application/octet-stream").strip(),
                "file_size": file_size,
                "downloaded_at": downloaded_at,
                "portal_user_id_masked": str(payload.get("portalUserIdMasked") or "").strip() or None,
                "company_id": str(payload.get("companyId") or safe_entity).strip() or safe_entity,
                "source_module": str(payload.get("sourceModule") or "").strip() or None,
                "filing_type": str(payload.get("filingType") or "").strip() or None,
                "latest_status": latest_status,
                "latest_status_date": str(payload.get("latestStatusDate") or "").strip() or None,
                "acknowledgement_no": str(payload.get("acknowledgementNo") or "").strip() or None,
                "filing_date": str(payload.get("filingDate") or "").strip() or None,
                "itr_type": str(payload.get("itrType") or "").strip() or None,
                "filed_by": str(payload.get("filedBy") or "").strip() or None,
                "filing_section": str(payload.get("filingSection") or "").strip() or None,
                "download_status": str(payload.get("downloadStatus") or "downloaded").strip().lower() or "downloaded",
                "status_history_json": status_history_json,
                "portal_card_index": portal_card_index,
                "is_latest_for_year": bool(payload.get("isLatestForYear") or False),
                "return_record_uid": return_record_uid,
                "metadata": metadata_json,
                "created_at": created_at,
                "updated_at": updated_at,
            }

            if return_record_uid and document_type:
                updated_existing = connection.execute(
                    text(f"""
                        UPDATE {INCOME_TAX_SAVED_FILES_TABLE}
                        SET
                            file_id = :file_id,
                            category = :category,
                            source = :source,
                            assessment_year = :assessment_year,
                            assessment_year_display = :assessment_year_display,
                            financial_year = :financial_year,
                            document_kind = :document_kind,
                            document_type = :document_type,
                            view_as = :view_as,
                            file_name = :file_name,
                            original_file_name = :original_file_name,
                            stored_file_name = :stored_file_name,
                            storage_path = :storage_path,
                            storage_key = :storage_key,
                            mime_type = :mime_type,
                            file_size = :file_size,
                            downloaded_at = :downloaded_at,
                            portal_user_id_masked = :portal_user_id_masked,
                            company_id = :company_id,
                            source_module = :source_module,
                            filing_type = :filing_type,
                            latest_status = :latest_status,
                            latest_status_date = :latest_status_date,
                            acknowledgement_no = :acknowledgement_no,
                            filing_date = :filing_date,
                            itr_type = :itr_type,
                            filed_by = :filed_by,
                            filing_section = :filing_section,
                            download_status = :download_status,
                            status_history_json = CAST(:status_history_json AS JSONB),
                            portal_card_index = :portal_card_index,
                            is_latest_for_year = :is_latest_for_year,
                            return_record_uid = :return_record_uid,
                            metadata = CAST(:metadata AS JSONB),
                            updated_at = NOW()
                        WHERE user_id = :user_id
                          AND entity_id = :entity_id
                          AND workflow_type = :workflow_type
                          AND return_record_uid = :return_record_uid
                          AND document_type = :document_type
                    """),
                    params,
                )
                if updated_existing.rowcount:
                    continue

            connection.execute(
                text(f"""
                    INSERT INTO {INCOME_TAX_SAVED_FILES_TABLE} (
                        user_id, entity_id, workflow_type, file_id,
                        source_module, assessment_year_display, filing_type,
                        latest_status, latest_status_date, acknowledgement_no, filing_date,
                        itr_type, filed_by, filing_section, download_status,
                        storage_key, status_history_json, portal_card_index, is_latest_for_year, return_record_uid,
                        category, source, assessment_year, financial_year,
                        document_kind, document_type, view_as,
                        file_name, original_file_name, stored_file_name,
                        storage_path, mime_type, file_size, downloaded_at,
                        portal_user_id_masked, company_id, metadata, created_at, updated_at
                    ) VALUES (
                        :user_id, :entity_id, :workflow_type, :file_id,
                        :source_module, :assessment_year_display, :filing_type,
                        :latest_status, :latest_status_date, :acknowledgement_no, :filing_date,
                        :itr_type, :filed_by, :filing_section, :download_status,
                        :storage_key, CAST(:status_history_json AS JSONB), :portal_card_index, :is_latest_for_year, :return_record_uid,
                        :category, :source, :assessment_year, :financial_year,
                        :document_kind, :document_type, :view_as,
                        :file_name, :original_file_name, :stored_file_name,
                        :storage_path, :mime_type, :file_size, :downloaded_at,
                        :portal_user_id_masked, :company_id, CAST(:metadata AS JSONB),
                        COALESCE(:created_at, NOW()), COALESCE(:updated_at, NOW())
                    )
                    ON CONFLICT (user_id, entity_id, workflow_type, file_id) DO UPDATE SET
                        category = EXCLUDED.category,
                        source = EXCLUDED.source,
                        assessment_year = EXCLUDED.assessment_year,
                        financial_year = EXCLUDED.financial_year,
                        document_kind = EXCLUDED.document_kind,
                        document_type = EXCLUDED.document_type,
                        view_as = EXCLUDED.view_as,
                        file_name = EXCLUDED.file_name,
                        original_file_name = EXCLUDED.original_file_name,
                        stored_file_name = EXCLUDED.stored_file_name,
                        storage_path = EXCLUDED.storage_path,
                        mime_type = EXCLUDED.mime_type,
                        file_size = EXCLUDED.file_size,
                        downloaded_at = EXCLUDED.downloaded_at,
                        portal_user_id_masked = EXCLUDED.portal_user_id_masked,
                        company_id = EXCLUDED.company_id,
                        source_module = EXCLUDED.source_module,
                        assessment_year_display = EXCLUDED.assessment_year_display,
                        filing_type = EXCLUDED.filing_type,
                        latest_status = EXCLUDED.latest_status,
                        latest_status_date = EXCLUDED.latest_status_date,
                        acknowledgement_no = EXCLUDED.acknowledgement_no,
                        filing_date = EXCLUDED.filing_date,
                        itr_type = EXCLUDED.itr_type,
                        filed_by = EXCLUDED.filed_by,
                        filing_section = EXCLUDED.filing_section,
                        download_status = EXCLUDED.download_status,
                        storage_key = EXCLUDED.storage_key,
                        status_history_json = EXCLUDED.status_history_json,
                        portal_card_index = EXCLUDED.portal_card_index,
                        is_latest_for_year = EXCLUDED.is_latest_for_year,
                        return_record_uid = EXCLUDED.return_record_uid,
                        metadata = EXCLUDED.metadata,
                        updated_at = NOW()
                """),
                params,
            )


def _normalize_assessment_year_display(value: str | None, fallback_assessment_year: str | None = None) -> str:
    raw = str(value or "").strip()
    import re

    match = re.search(r"(20\d{2})\s*-\s*(\d{2})", raw)
    if match:
        return f"A.Y.  {match.group(1)}-{match.group(2)}"
    fallback = _normalize_year_token(fallback_assessment_year)
    if fallback:
        return f"A.Y.  {fallback}"
    return raw


def _build_return_record_uid(
    *,
    entity_id: str,
    workflow_type: str,
    assessment_year: str | None,
    acknowledgement_no: str | None,
    filing_type: str | None,
    filing_date: str | None,
    document_type: str | None,
) -> str:
    year_token = _normalize_year_token(assessment_year) or "na"
    ack_token = str(acknowledgement_no or "").strip() or "na"
    filing_type_token = str(filing_type or "").strip().lower() or "na"
    filing_date_token = str(filing_date or "").strip().lower() or "na"
    return "|".join([
        _safe_entity_id(entity_id),
        _safe_workflow_type(workflow_type),
        year_token,
        ack_token,
        filing_type_token,
        filing_date_token,
    ])


def _parse_portal_text_date(value: Any) -> datetime | None:
    token = str(value or "").strip()
    if not token:
        return None
    parsed_iso = _parse_iso_datetime(token)
    if parsed_iso:
        return parsed_iso
    for fmt in ("%b %d, %Y", "%B %d, %Y", "%d %b %Y", "%d %B %Y"):
        try:
            parsed = datetime.strptime(token, fmt)
            return parsed.replace(tzinfo=timezone.utc)
        except Exception:
            continue
    return None


def _shorten_latest_status(value: Any, *, max_words: int = 14, max_chars: int = 96) -> str | None:
    token = str(value or "").strip()
    if not token:
        return None
    compact = " ".join(token.split())
    if len(compact) <= max_chars and len(compact.split()) <= max_words:
        return compact
    words = compact.split()
    clipped = " ".join(words[:max_words]) if words else compact
    if len(clipped) > max_chars:
        clipped = clipped[:max_chars].rstrip(" .,:;-")
    return f"{clipped}..."


def _filed_return_sort_key(row: dict[str, Any]) -> tuple[float, float, float, int]:
    filing_date = _parse_portal_text_date(row.get("filingDate"))
    status_date = _parse_portal_text_date(row.get("latestStatusDate"))
    downloaded_at = _parse_iso_datetime(row.get("downloadedAt"))
    try:
        card_index = int(float(row.get("portalCardIndex") or 0))
    except Exception:
        card_index = 0
    return (
        filing_date.timestamp() if filing_date else float("-inf"),
        status_date.timestamp() if status_date else float("-inf"),
        downloaded_at.timestamp() if downloaded_at else float("-inf"),
        -card_index if card_index > 0 else 0,
    )


def _build_metadata_file_id(
    *,
    user_id: int,
    entity_id: str,
    workflow_type: str,
    return_record_uid: str,
    document_type: str,
) -> str:
    raw = f"{int(user_id)}|{_safe_entity_id(entity_id)}|{_safe_workflow_type(workflow_type)}|{return_record_uid}|{_normalize_file_token(document_type)}"
    digest = hashlib.sha1(raw.encode("utf-8")).hexdigest()[:24]
    return f"itxmeta_{digest}"


def persist_filed_return_records(
    *,
    user_id: int,
    entity_id: str,
    workflow_type: str | None,
    document_kind: str | None,
    rows: list[dict[str, Any]] | None,
) -> int:
    safe_entity = _safe_entity_id(entity_id)
    safe_workflow_type = _safe_workflow_type(workflow_type)
    normalized_document_kind = _normalize_file_token(document_kind) or "receipt"
    input_rows = rows if isinstance(rows, list) else []
    if not input_rows:
        return 0

    ensure_income_tax_saved_files_table()
    processed: list[dict[str, Any]] = []
    with engine.begin() as connection:
        for row in input_rows:
            if not isinstance(row, dict):
                continue
            assessment_year = _normalize_year_token(
                row.get("assessmentYear")
                or row.get("assessmentYearNormalized")
                or row.get("assessmentYearDisplay")
                or ""
            )
            assessment_year_display = _normalize_assessment_year_display(
                row.get("assessmentYearDisplay"),
                assessment_year,
            )
            document_type = _normalize_file_token(
                row.get("documentType")
                or row.get("documentKind")
                or normalized_document_kind
            ) or normalized_document_kind
            filing_type = str(row.get("filingType") or "").strip() or None
            acknowledgement_no = str(row.get("acknowledgementNo") or "").strip() or None
            filing_date = str(row.get("filingDate") or "").strip() or None
            latest_status_full = str(row.get("latestStatus") or "").strip() or None
            latest_status = _shorten_latest_status(latest_status_full)
            latest_status_date = str(row.get("latestStatusDate") or "").strip() or None
            itr_type = str(row.get("itrType") or "").strip() or None
            filed_by = str(row.get("filedBy") or "").strip() or None
            filing_section = str(row.get("filingSection") or "").strip() or None
            source_module = str(row.get("sourceModule") or "view_filed_returns").strip() or "view_filed_returns"
            download_status = str(row.get("downloadStatus") or "metadata_only").strip().lower() or "metadata_only"
            return_record_uid = str(row.get("returnRecordUid") or "").strip() or _build_return_record_uid(
                entity_id=safe_entity,
                workflow_type=safe_workflow_type,
                assessment_year=assessment_year,
                acknowledgement_no=acknowledgement_no,
                filing_type=filing_type,
                filing_date=filing_date,
                document_type=document_type,
            )
            file_id = str(row.get("fileId") or "").strip() or _build_metadata_file_id(
                user_id=user_id,
                entity_id=safe_entity,
                workflow_type=safe_workflow_type,
                return_record_uid=return_record_uid,
                document_type=document_type,
            )
            file_name = str(row.get("fileName") or "").strip() or None
            original_file_name = str(row.get("originalFileName") or file_name or "").strip() or None
            stored_file_name = str(row.get("storedFileName") or "").strip() or None
            storage_path = str(row.get("storagePath") or "").strip() or None
            storage_key = str(row.get("storageKey") or storage_path or "").strip() or None
            mime_type = str(row.get("mimeType") or "application/octet-stream").strip() or "application/octet-stream"
            try:
                file_size = int(float(row.get("fileSize") or row.get("size") or 0))
            except Exception:
                file_size = 0
            downloaded_at = _parse_iso_datetime(row.get("downloadedAt"))
            try:
                portal_card_index = int(float(row.get("portalCardIndex") or 0)) if str(row.get("portalCardIndex") or "").strip() else None
            except Exception:
                portal_card_index = None
            status_history = row.get("statusHistory") if isinstance(row.get("statusHistory"), list) else []
            metadata_payload = row.get("metadata") if isinstance(row.get("metadata"), dict) else {}
            if not metadata_payload:
                metadata_payload = {}
            metadata_payload.update({
                "sourceModule": source_module,
                "assessmentYearDisplay": assessment_year_display or None,
                "downloadStatus": download_status,
                "returnRecordUid": return_record_uid,
                "statusHistory": status_history,
                "latestStatusFull": latest_status_full,
                "latestStatus": latest_status,
            })
            metadata_json = json.dumps(metadata_payload, default=str)
            status_history_json = json.dumps(status_history, default=str)

            params = {
                "user_id": int(user_id),
                "entity_id": safe_entity,
                "workflow_type": safe_workflow_type,
                "file_id": file_id,
                "category": "itr",
                "source": "itr",
                "assessment_year": assessment_year or None,
                "assessment_year_display": assessment_year_display or None,
                "financial_year": None,
                "document_kind": document_type,
                "document_type": document_type,
                "view_as": None,
                "source_module": source_module,
                "filing_type": filing_type,
                "latest_status": latest_status,
                "latest_status_date": latest_status_date,
                "acknowledgement_no": acknowledgement_no,
                "filing_date": filing_date,
                "itr_type": itr_type,
                "filed_by": filed_by,
                "filing_section": filing_section,
                "download_status": download_status,
                "status_history_json": status_history_json,
                "portal_card_index": portal_card_index,
                "is_latest_for_year": False,
                "return_record_uid": return_record_uid,
                "file_name": file_name,
                "original_file_name": original_file_name,
                "stored_file_name": stored_file_name,
                "storage_path": storage_path,
                "storage_key": storage_key,
                "mime_type": mime_type,
                "file_size": file_size,
                "downloaded_at": downloaded_at,
                "portal_user_id_masked": str(row.get("portalUserIdMasked") or "").strip() or None,
                "company_id": str(row.get("companyId") or safe_entity).strip() or safe_entity,
                "metadata": metadata_json,
            }

            updated = connection.execute(
                text(f"""
                    UPDATE {INCOME_TAX_SAVED_FILES_TABLE}
                    SET
                        file_id = :file_id,
                        category = :category,
                        source = :source,
                        assessment_year = :assessment_year,
                        assessment_year_display = :assessment_year_display,
                        financial_year = :financial_year,
                        document_kind = :document_kind,
                        document_type = :document_type,
                        view_as = :view_as,
                        source_module = :source_module,
                        filing_type = :filing_type,
                        latest_status = :latest_status,
                        latest_status_date = :latest_status_date,
                        acknowledgement_no = :acknowledgement_no,
                        filing_date = :filing_date,
                        itr_type = :itr_type,
                        filed_by = :filed_by,
                        filing_section = :filing_section,
                        download_status = :download_status,
                        status_history_json = CAST(:status_history_json AS JSONB),
                        portal_card_index = :portal_card_index,
                        is_latest_for_year = :is_latest_for_year,
                        return_record_uid = :return_record_uid,
                        file_name = :file_name,
                        original_file_name = :original_file_name,
                        stored_file_name = :stored_file_name,
                        storage_path = :storage_path,
                        storage_key = :storage_key,
                        mime_type = :mime_type,
                        file_size = :file_size,
                        downloaded_at = :downloaded_at,
                        portal_user_id_masked = :portal_user_id_masked,
                        company_id = :company_id,
                        metadata = CAST(:metadata AS JSONB),
                        updated_at = NOW()
                    WHERE user_id = :user_id
                      AND entity_id = :entity_id
                      AND workflow_type = :workflow_type
                      AND return_record_uid = :return_record_uid
                      AND document_type = :document_type
                """),
                params,
            )
            if not updated.rowcount:
                connection.execute(
                    text(f"""
                        INSERT INTO {INCOME_TAX_SAVED_FILES_TABLE} (
                            user_id, entity_id, workflow_type, file_id,
                            source_module, assessment_year_display, filing_type,
                            latest_status, latest_status_date, acknowledgement_no, filing_date,
                            itr_type, filed_by, filing_section, download_status,
                            storage_key, status_history_json, portal_card_index, is_latest_for_year, return_record_uid,
                            category, source, assessment_year, financial_year,
                            document_kind, document_type, view_as,
                            file_name, original_file_name, stored_file_name,
                            storage_path, mime_type, file_size, downloaded_at,
                            portal_user_id_masked, company_id, metadata, created_at, updated_at
                        ) VALUES (
                            :user_id, :entity_id, :workflow_type, :file_id,
                            :source_module, :assessment_year_display, :filing_type,
                            :latest_status, :latest_status_date, :acknowledgement_no, :filing_date,
                            :itr_type, :filed_by, :filing_section, :download_status,
                            :storage_key, CAST(:status_history_json AS JSONB), :portal_card_index, :is_latest_for_year, :return_record_uid,
                            :category, :source, :assessment_year, :financial_year,
                            :document_kind, :document_type, :view_as,
                            :file_name, :original_file_name, :stored_file_name,
                            :storage_path, :mime_type, :file_size, :downloaded_at,
                            :portal_user_id_masked, :company_id, CAST(:metadata AS JSONB), NOW(), NOW()
                        )
                        ON CONFLICT (user_id, entity_id, workflow_type, file_id) DO UPDATE SET
                            source_module = EXCLUDED.source_module,
                            assessment_year_display = EXCLUDED.assessment_year_display,
                            filing_type = EXCLUDED.filing_type,
                            latest_status = EXCLUDED.latest_status,
                            latest_status_date = EXCLUDED.latest_status_date,
                            acknowledgement_no = EXCLUDED.acknowledgement_no,
                            filing_date = EXCLUDED.filing_date,
                            itr_type = EXCLUDED.itr_type,
                            filed_by = EXCLUDED.filed_by,
                            filing_section = EXCLUDED.filing_section,
                            download_status = EXCLUDED.download_status,
                            storage_key = EXCLUDED.storage_key,
                            status_history_json = EXCLUDED.status_history_json,
                            portal_card_index = EXCLUDED.portal_card_index,
                            is_latest_for_year = EXCLUDED.is_latest_for_year,
                            return_record_uid = EXCLUDED.return_record_uid,
                            category = EXCLUDED.category,
                            source = EXCLUDED.source,
                            assessment_year = EXCLUDED.assessment_year,
                            document_kind = EXCLUDED.document_kind,
                            document_type = EXCLUDED.document_type,
                            file_name = EXCLUDED.file_name,
                            original_file_name = EXCLUDED.original_file_name,
                            stored_file_name = EXCLUDED.stored_file_name,
                            storage_path = EXCLUDED.storage_path,
                            mime_type = EXCLUDED.mime_type,
                            file_size = EXCLUDED.file_size,
                            downloaded_at = EXCLUDED.downloaded_at,
                            portal_user_id_masked = EXCLUDED.portal_user_id_masked,
                            company_id = EXCLUDED.company_id,
                            metadata = EXCLUDED.metadata,
                            updated_at = NOW()
                    """),
                    params,
                )
            processed.append({
                "assessmentYear": assessment_year,
                "documentType": document_type,
                "returnRecordUid": return_record_uid,
                "downloadStatus": download_status,
                "portalCardIndex": portal_card_index,
                "filingDate": filing_date,
                "latestStatusDate": latest_status_date,
                "downloadedAt": downloaded_at.isoformat() if downloaded_at else None,
            })

        if processed:
            rows_db = connection.execute(
                text(f"""
                    SELECT id, assessment_year, document_type, return_record_uid, filing_date, latest_status_date,
                           downloaded_at, portal_card_index
                    FROM {INCOME_TAX_SAVED_FILES_TABLE}
                    WHERE user_id = :user_id
                      AND entity_id = :entity_id
                      AND workflow_type = :workflow_type
                      AND source_module = 'view_filed_returns'
                """),
                {
                    "user_id": int(user_id),
                    "entity_id": safe_entity,
                    "workflow_type": safe_workflow_type,
                },
            ).mappings().all()
            grouped: dict[str, list[dict[str, Any]]] = {}
            for row in rows_db:
                year_key = _normalize_year_token(row.get("assessment_year"))
                if not year_key:
                    continue
                grouped.setdefault(year_key, []).append({
                    "id": int(row.get("id")),
                    "filingDate": str(row.get("filing_date") or "").strip() or None,
                    "latestStatusDate": str(row.get("latest_status_date") or "").strip() or None,
                    "downloadedAt": row.get("downloaded_at").isoformat() if getattr(row.get("downloaded_at"), "isoformat", None) else None,
                    "portalCardIndex": row.get("portal_card_index"),
                })
            for year_rows in grouped.values():
                sorted_rows = sorted(year_rows, key=_filed_return_sort_key, reverse=True)
                latest_id = int(sorted_rows[0]["id"]) if sorted_rows else None
                for row_item in year_rows:
                    connection.execute(
                        text(f"""
                            UPDATE {INCOME_TAX_SAVED_FILES_TABLE}
                            SET is_latest_for_year = :is_latest_for_year,
                                updated_at = NOW()
                            WHERE id = :id
                        """),
                        {
                            "id": int(row_item["id"]),
                            "is_latest_for_year": bool(latest_id and int(row_item["id"]) == latest_id),
                        },
                    )
    return len(processed)


def _extract_filed_return_cards_from_node_result(payload: Any) -> list[dict[str, Any]]:
    if not isinstance(payload, dict):
        return []

    rows: list[dict[str, Any]] = []
    seen: set[str] = set()

    def _append_rows(raw_rows: Any) -> None:
        if not isinstance(raw_rows, list):
            return
        for item in raw_rows:
            if not isinstance(item, dict):
                continue
            serialized = json.dumps(item, sort_keys=True, default=str)
            if serialized in seen:
                continue
            seen.add(serialized)
            rows.append(dict(item))

    _append_rows(payload.get("filedReturnCards"))

    data_payload = payload.get("data")
    if isinstance(data_payload, dict):
        _append_rows(data_payload.get("filedReturnCards"))

    for collection_key in ("years", "results"):
        collection_rows = payload.get(collection_key)
        if isinstance(collection_rows, list):
            for entry in collection_rows:
                if isinstance(entry, dict):
                    _append_rows(entry.get("filedReturnCards"))
        if isinstance(data_payload, dict):
            nested_collection_rows = data_payload.get(collection_key)
            if isinstance(nested_collection_rows, list):
                for entry in nested_collection_rows:
                    if isinstance(entry, dict):
                        _append_rows(entry.get("filedReturnCards"))

    return rows


def _build_filed_return_group_row(row: dict[str, Any]) -> dict[str, Any]:
    payload = _to_public_file_metadata(row if isinstance(row, dict) else {})
    normalized_year = _normalize_year_token(
        payload.get("assessmentYear")
        or payload.get("assessmentYearDisplay")
        or ""
    )
    payload["assessmentYear"] = normalized_year or str(payload.get("assessmentYear") or "").strip() or None
    payload["assessmentYearDisplay"] = _normalize_assessment_year_display(
        payload.get("assessmentYearDisplay"),
        payload.get("assessmentYear"),
    )
    payload["documentType"] = str(payload.get("documentType") or payload.get("documentKind") or "").strip().lower() or None
    payload["documentKind"] = str(payload.get("documentKind") or payload.get("documentType") or "").strip().lower() or None
    payload["sourceModule"] = str(payload.get("sourceModule") or "").strip() or None
    payload["downloadStatus"] = str(payload.get("downloadStatus") or "").strip().lower() or None
    payload["statusHistory"] = payload.get("statusHistory") if isinstance(payload.get("statusHistory"), list) else []
    payload["returnRecordUid"] = str(payload.get("returnRecordUid") or "").strip() or None
    return payload


def list_filed_return_groups(
    *,
    user_id: int,
    entity_id: str,
    workflow_type: str | None = None,
    assessment_year: str | None = None,
    document_kind: str | None = None,
) -> dict[str, Any]:
    normalized_assessment_year = _normalize_year_token(assessment_year)
    normalized_document_kind = _normalize_file_token(document_kind)

    rows = list_file_metadata(
        user_id=user_id,
        entity_id=entity_id,
        workflow_type=workflow_type,
        source="itr",
        assessment_year=normalized_assessment_year or None,
        document_kind=normalized_document_kind or None,
        download_status=None,
        include_private=False,
    )

    filtered_rows: list[dict[str, Any]] = []
    for row in rows:
        normalized_row = _build_filed_return_group_row(row if isinstance(row, dict) else {})
        source_module = str(normalized_row.get("sourceModule") or "").strip().lower()
        has_filed_return_metadata = bool(
            normalized_row.get("assessmentYear")
            and (
                normalized_row.get("filingType")
                or normalized_row.get("acknowledgementNo")
                or normalized_row.get("latestStatus")
                or normalized_row.get("filingDate")
                or normalized_row.get("returnRecordUid")
            )
        )
        if source_module and source_module != "view_filed_returns":
            continue
        if not source_module and not has_filed_return_metadata:
            continue
        row_year = _normalize_year_token(normalized_row.get("assessmentYear"))
        if normalized_assessment_year and row_year != normalized_assessment_year:
            continue
        row_document_kind = _normalize_file_token(
            normalized_row.get("documentType")
            or normalized_row.get("documentKind")
            or ""
        )
        if normalized_document_kind and row_document_kind != normalized_document_kind:
            continue
        filtered_rows.append(normalized_row)

    grouped: dict[str, list[dict[str, Any]]] = {}
    for row in filtered_rows:
        group_year = _normalize_year_token(row.get("assessmentYear"))
        if not group_year:
            continue
        grouped.setdefault(group_year, []).append(row)

    grouped_rows: list[dict[str, Any]] = []
    for year_key, year_rows in grouped.items():
        sorted_year_rows = sorted(year_rows, key=_filed_return_sort_key, reverse=True)
        latest_row = dict(sorted_year_rows[0]) if sorted_year_rows else None
        other_rows = [dict(item) for item in sorted_year_rows[1:]]
        year_display = _normalize_assessment_year_display(
            latest_row.get("assessmentYearDisplay") if isinstance(latest_row, dict) else None,
            year_key,
        )
        grouped_rows.append({
            "assessmentYear": year_key,
            "assessmentYearDisplay": year_display,
            "latestRow": latest_row,
            "otherRows": other_rows,
            "rowCount": len(sorted_year_rows),
            "hasMore": len(sorted_year_rows) > 1,
        })

    grouped_rows.sort(
        key=lambda item: _filed_return_sort_key(item.get("latestRow") if isinstance(item.get("latestRow"), dict) else {}),
        reverse=True,
    )
    all_rows: list[dict[str, Any]] = []
    for group in grouped_rows:
        latest_row = group.get("latestRow")
        if isinstance(latest_row, dict):
            all_rows.append(latest_row)
        for row in (group.get("otherRows") if isinstance(group.get("otherRows"), list) else []):
            if isinstance(row, dict):
                all_rows.append(row)

    return {
        "workflowType": _safe_workflow_type(workflow_type),
        "groupedRows": grouped_rows,
        "allRows": all_rows,
        "totalGroups": len(grouped_rows),
        "totalRows": len(all_rows),
    }


def _list_file_metadata_from_db(
    *,
    user_id: int,
    entity_id: str,
    workflow_type: str | None = None,
    category: str | None = None,
    source: str | None = None,
    document_kind: str | None = None,
    assessment_year: str | None = None,
    financial_year: str | None = None,
    download_status: str | None = None,
    include_private: bool = False,
) -> list[dict[str, Any]]:
    safe_entity = _safe_entity_id(entity_id)
    safe_workflow_type = _safe_workflow_type(workflow_type)
    normalized_category = _canonical_file_source(category)
    normalized_source = _canonical_file_source(source)
    normalized_document_kind = _normalize_file_token(document_kind)
    normalized_assessment_year = _normalize_year_token(assessment_year)
    normalized_financial_year = _normalize_year_token(financial_year)
    normalized_download_status = _normalize_file_token(download_status)

    ensure_income_tax_saved_files_table()
    with engine.begin() as connection:
        rows = connection.execute(
            text(f"""
                SELECT
                    file_id, category, source, assessment_year, financial_year,
                    document_kind, document_type, view_as, source_module, assessment_year_display,
                    filing_type, latest_status, latest_status_date, acknowledgement_no,
                    filing_date, itr_type, filed_by, filing_section,
                    download_status, storage_key, status_history_json, portal_card_index,
                    is_latest_for_year, return_record_uid,
                    file_name, original_file_name,
                    stored_file_name, storage_path, mime_type, file_size, downloaded_at,
                    portal_user_id_masked, company_id, metadata, created_at, updated_at,
                    user_id, entity_id, workflow_type
                FROM {INCOME_TAX_SAVED_FILES_TABLE}
                WHERE user_id = :user_id
                  AND entity_id = :entity_id
                  AND workflow_type = :workflow_type
                ORDER BY downloaded_at DESC NULLS LAST, updated_at DESC NULLS LAST, id DESC
            """),
            {
                "user_id": int(user_id),
                "entity_id": safe_entity,
                "workflow_type": safe_workflow_type,
            },
        ).mappings().all()

    scoped_rows: list[dict[str, Any]] = []
    for row in rows:
        payload = {
            "fileId": str(row.get("file_id") or "").strip(),
            "id": str(row.get("file_id") or "").strip(),
            "category": str(row.get("category") or "").strip() or None,
            "source": str(row.get("source") or "").strip() or None,
            "assessmentYear": str(row.get("assessment_year") or "").strip() or None,
            "assessmentYearDisplay": str(row.get("assessment_year_display") or "").strip() or None,
            "financialYear": str(row.get("financial_year") or "").strip() or None,
            "documentKind": str(row.get("document_kind") or "").strip() or None,
            "documentType": str(row.get("document_type") or "").strip() or None,
            "sourceModule": str(row.get("source_module") or "").strip() or None,
            "downloadStatus": str(row.get("download_status") or "").strip().lower() or None,
            "filingType": str(row.get("filing_type") or "").strip() or None,
            "latestStatus": str(row.get("latest_status") or "").strip() or None,
            "latestStatusDate": str(row.get("latest_status_date") or "").strip() or None,
            "acknowledgementNo": str(row.get("acknowledgement_no") or "").strip() or None,
            "filingDate": str(row.get("filing_date") or "").strip() or None,
            "itrType": str(row.get("itr_type") or "").strip() or None,
            "filedBy": str(row.get("filed_by") or "").strip() or None,
            "filingSection": str(row.get("filing_section") or "").strip() or None,
            "storageKey": str(row.get("storage_key") or "").strip() or None,
            "portalCardIndex": int(row.get("portal_card_index")) if row.get("portal_card_index") is not None else None,
            "isLatestForYear": bool(row.get("is_latest_for_year") or False),
            "returnRecordUid": str(row.get("return_record_uid") or "").strip() or None,
            "statusHistory": row.get("status_history_json") if isinstance(row.get("status_history_json"), list) else [],
            "viewAs": str(row.get("view_as") or "").strip() or None,
            "fileName": str(row.get("file_name") or "").strip() or None,
            "originalFileName": str(row.get("original_file_name") or "").strip() or None,
            "storedFileName": str(row.get("stored_file_name") or "").strip() or None,
            "storagePath": str(row.get("storage_path") or "").strip() or None,
            "mimeType": str(row.get("mime_type") or "application/octet-stream").strip(),
            "fileSize": int(row.get("file_size") or 0),
            "size": int(row.get("file_size") or 0),
            "downloadedAt": row.get("downloaded_at").isoformat() if getattr(row.get("downloaded_at"), "isoformat", None) else None,
            "createdAt": row.get("created_at").isoformat() if getattr(row.get("created_at"), "isoformat", None) else None,
            "updatedAt": row.get("updated_at").isoformat() if getattr(row.get("updated_at"), "isoformat", None) else None,
            "companyId": str(row.get("company_id") or safe_entity).strip() or safe_entity,
            "entityId": str(row.get("entity_id") or safe_entity).strip() or safe_entity,
            "userId": str(row.get("user_id") or user_id),
            "edoxUserId": str(row.get("user_id") or user_id),
            "workflowType": _safe_workflow_type(str(row.get("workflow_type") or safe_workflow_type)),
            "portalUserIdMasked": str(row.get("portal_user_id_masked") or "").strip() or None,
            "metadata": row.get("metadata"),
        }
        record_source = _canonical_file_source(str(payload.get("source") or payload.get("category") or ""))
        record_category = _canonical_file_source(str(payload.get("category") or record_source or ""))
        if normalized_category and record_category != normalized_category:
            continue
        if normalized_source and record_source != normalized_source:
            continue
        record_document_kind = _normalize_file_token(
            str(payload.get("documentKind") or payload.get("documentType") or payload.get("viewAs") or "")
        )
        if normalized_document_kind and record_document_kind != normalized_document_kind:
            continue
        record_assessment_year = _normalize_year_token(str(payload.get("assessmentYear") or ""))
        if normalized_assessment_year and record_assessment_year != normalized_assessment_year:
            continue
        record_financial_year = _normalize_year_token(str(payload.get("financialYear") or ""))
        if normalized_financial_year and record_financial_year != normalized_financial_year:
            continue
        record_download_status = _normalize_file_token(str(payload.get("downloadStatus") or "downloaded"))
        if normalized_download_status and record_download_status != normalized_download_status:
            continue
        scoped_rows.append(payload if include_private else _to_public_file_metadata(payload))

    return scoped_rows


def _delete_file_metadata_from_json(
    *,
    file_id: str,
    user_id: int,
    entity_id: str,
    workflow_type: str | None = None,
) -> bool:
    normalized_file_id = str(file_id or "").strip()
    if not normalized_file_id:
        return False
    safe_entity = _safe_entity_id(entity_id)
    safe_workflow_type = _safe_workflow_type(workflow_type)
    store = _read_files_metadata()
    items = store.get("items") if isinstance(store.get("items"), list) else []
    next_items: list[dict[str, Any]] = []
    deleted = False
    for item in items:
        if not isinstance(item, dict):
            continue
        matches_scope = (
            _item_matches_file_scope(item, user_id, safe_entity, safe_workflow_type)
            and str(item.get("fileId") or item.get("id") or "") == normalized_file_id
        )
        if matches_scope:
            deleted = True
            continue
        next_items.append(item)
    if deleted:
        _write_files_metadata({"items": next_items})
    return deleted


def _delete_file_metadata_from_db(
    *,
    file_id: str,
    user_id: int,
    entity_id: str,
    workflow_type: str | None = None,
) -> bool:
    normalized_file_id = str(file_id or "").strip()
    if not normalized_file_id:
        return False
    safe_entity = _safe_entity_id(entity_id)
    safe_workflow_type = _safe_workflow_type(workflow_type)
    ensure_income_tax_saved_files_table()
    with engine.begin() as connection:
        result = connection.execute(
            text(f"""
                DELETE FROM {INCOME_TAX_SAVED_FILES_TABLE}
                WHERE user_id = :user_id
                  AND entity_id = :entity_id
                  AND workflow_type = :workflow_type
                  AND file_id = :file_id
            """),
            {
                "user_id": int(user_id),
                "entity_id": safe_entity,
                "workflow_type": safe_workflow_type,
                "file_id": normalized_file_id,
            },
        )
    return bool(result.rowcount)


def list_file_metadata(
    *,
    user_id: int,
    entity_id: str,
    workflow_type: str | None = None,
    category: str | None = None,
    source: str | None = None,
    document_kind: str | None = None,
    assessment_year: str | None = None,
    financial_year: str | None = None,
    download_status: str | None = "downloaded",
    include_private: bool = False,
) -> list[dict[str, Any]]:
    safe_entity = _safe_entity_id(entity_id)
    safe_workflow_type = _safe_workflow_type(workflow_type)

    try:
        _sync_scoped_file_metadata_to_db(
            user_id=user_id,
            entity_id=safe_entity,
            workflow_type=safe_workflow_type,
        )
        db_rows = _list_file_metadata_from_db(
            user_id=user_id,
            entity_id=safe_entity,
            workflow_type=safe_workflow_type,
            category=category,
            source=source,
            document_kind=document_kind,
            assessment_year=assessment_year,
            financial_year=financial_year,
            download_status=download_status,
            include_private=include_private,
        )
        if db_rows:
            return db_rows
    except Exception:
        # Fallback to scoped JSON metadata to keep legacy flow resilient.
        pass

    return _list_file_metadata_from_json(
        user_id=user_id,
        entity_id=safe_entity,
        workflow_type=safe_workflow_type,
        category=category,
        source=source,
        document_kind=document_kind,
        assessment_year=assessment_year,
        financial_year=financial_year,
        download_status=download_status,
        include_private=include_private,
    )


def get_file_metadata(
    *,
    file_id: str,
    user_id: int,
    entity_id: str,
    workflow_type: str | None = None,
) -> dict[str, Any] | None:
    normalized_file_id = str(file_id or "").strip()
    if not normalized_file_id:
        return None
    for item in list_file_metadata(
        user_id=user_id,
        entity_id=entity_id,
        workflow_type=workflow_type,
        include_private=True,
    ):
        if str(item.get("fileId") or item.get("id") or "") == normalized_file_id:
            return item
    return None


def delete_file_metadata(
    *,
    file_id: str,
    user_id: int,
    entity_id: str,
    workflow_type: str | None = None,
) -> bool:
    normalized_file_id = str(file_id or "").strip()
    if not normalized_file_id:
        return False
    safe_workflow_type = _safe_workflow_type(workflow_type)

    record = get_file_metadata(
        file_id=normalized_file_id,
        user_id=user_id,
        entity_id=entity_id,
        workflow_type=safe_workflow_type,
    )
    storage_path = str(record.get("storagePath") or "").strip() if isinstance(record, dict) else ""
    if storage_path:
        try:
            resolved = _assert_download_path(
                Path(storage_path),
                user_id=user_id,
                entity_id=entity_id,
                workflow_type=safe_workflow_type,
            )
            if resolved.exists():
                resolved.unlink()
        except Exception:
            # File cleanup is best effort; metadata consistency is primary.
            pass

    deleted_json = _delete_file_metadata_from_json(
        file_id=normalized_file_id,
        user_id=user_id,
        entity_id=entity_id,
        workflow_type=safe_workflow_type,
    )
    deleted_db = False
    try:
        deleted_db = _delete_file_metadata_from_db(
            file_id=normalized_file_id,
            user_id=user_id,
            entity_id=entity_id,
            workflow_type=safe_workflow_type,
        )
    except Exception:
        deleted_db = False

    try:
        clear_income_tax_epay_row_file_metadata(
            file_id=normalized_file_id,
            user_id=user_id,
            entity_id=entity_id,
            workflow_type=safe_workflow_type,
        )
    except Exception:
        pass
    try:
        clear_income_tax_filed_form_detail_file_metadata(
            file_id=normalized_file_id,
            user_id=user_id,
            entity_id=entity_id,
            workflow_type=safe_workflow_type,
        )
    except Exception:
        pass

    return bool(deleted_json or deleted_db or record)


def resolve_file_stream_payload(
    *,
    file_id: str,
    user_id: int,
    entity_id: str,
    workflow_type: str | None = None,
    mode: str = "download",
) -> dict[str, Any] | None:
    record = get_file_metadata(file_id=file_id, user_id=user_id, entity_id=entity_id, workflow_type=workflow_type)
    if not record:
        return None
    storage_path = str(record.get("storagePath") or "").strip()
    if not storage_path:
        return None
    try:
        resolved = _assert_download_path(
            Path(storage_path),
            user_id=user_id,
            entity_id=entity_id,
            workflow_type=workflow_type,
        )
    except Exception:
        return None
    if not resolved.exists() or not resolved.is_file():
        return None
    return {
        "filePath": str(resolved),
        "fileName": str(record.get("originalFileName") or record.get("fileName") or resolved.name),
        "mimeType": str(record.get("mimeType") or "application/octet-stream"),
        "mode": "view" if str(mode or "").strip().lower() == "view" else "download",
    }


def run_portal_login_test(
    *,
    user_id: int,
    entity_id: str,
    workflow_type: str | None = None,
    company_id: str | None,
    portal_user_id: str,
    portal_password: str,
    pan_number: str | None = None,
    tan_number: str | None = None,
) -> dict[str, Any]:
    _ensure_storage_dirs()
    normalized_workflow_type = _safe_workflow_type(workflow_type)

    job = _create_job_record(
        job_type="portal_login_test",
        user_id=user_id,
        entity_id=entity_id,
        workflow_type=normalized_workflow_type,
        payload={
            "entity_id": entity_id,
            "company_id": company_id,
            "workflowType": normalized_workflow_type,
            "panNumber": pan_number,
            "tanNumber": tan_number,
            "portalUserId": portal_user_id,
            "portalPassword": portal_password,
        },
    )
    job_id = str(job["jobId"])
    _update_job_record(job_id, {"status": JOB_STATUS_RUNNING, "startedAt": _now_iso()})
    progress_steps: list[dict[str, Any]] = []

    def _capture_progress(event: dict[str, Any]) -> None:
        step = str(event.get("step") or event.get("status") or "").strip() or "running"
        progress_steps.append({
            "at": str(event.get("at") or _now_iso()),
            "step": step,
            **{
                key: value
                for key, value in event.items()
                if key not in {"type", "requestId", "at", "step", "portalPassword", "password"}
            },
        })
        _update_job_progress(job_id, step, {
            key: value
            for key, value in event.items()
            if key not in {"type", "requestId", "portalPassword", "password"}
        })

    try:
        daemon_result = start_income_tax_active_session(
            user_id=user_id,
            entity_id=entity_id,
            workflow_type=normalized_workflow_type,
            company_id=company_id,
            portal_user_id=portal_user_id,
            portal_password=portal_password,
            pan_number=pan_number,
            tan_number=tan_number,
            on_progress=_capture_progress,
        )
    except TimeoutError:
        updated = _update_job_record(
            job_id,
            {
                "status": JOB_STATUS_FAILED,
                "error": "Portal login test timed out before completion",
                "completedAt": _now_iso(),
            },
        )
        return {
            "success": False,
            "job": updated or job,
            "status": JOB_STATUS_FAILED,
            "dashboardReached": False,
            "steps": progress_steps,
            "diagnostics": None,
            "error": "Portal login test timed out before completion",
            "code": "LOGIN_TEST_TIMEOUT",
        }

    node_success = bool(daemon_result.get("success"))
    session_payload = daemon_result.get("session") if isinstance(daemon_result.get("session"), dict) else {}
    raw_status = str(daemon_result.get("status") or session_payload.get("status") or "").strip().lower()
    if raw_status == "active":
        node_status = JOB_STATUS_COMPLETED
    elif raw_status == "busy":
        node_status = JOB_STATUS_RUNNING
    elif raw_status == "waiting_for_user":
        node_status = JOB_STATUS_WAITING_FOR_USER
    elif raw_status:
        node_status = _normalize_status(raw_status)
    else:
        node_status = JOB_STATUS_COMPLETED if node_success else JOB_STATUS_FAILED
    node_error = str(daemon_result.get("error") or "").strip()
    node_code = str(daemon_result.get("code") or "").strip() or None
    next_status = node_status if node_status in JOB_STATUS_VALUES else (JOB_STATUS_COMPLETED if node_success else JOB_STATUS_FAILED)
    if not node_success and next_status == JOB_STATUS_COMPLETED:
        next_status = JOB_STATUS_FAILED

    diagnostics_payload = _sanitize_diagnostics_payload(daemon_result.get("diagnostics"))
    updated_job = _update_job_record(
        job_id,
        {
            "status": next_status,
            "result": {
                "dashboardReached": bool(daemon_result.get("dashboardReached", node_success)),
                "steps": progress_steps,
                "diagnostics": diagnostics_payload,
                "session": session_payload if isinstance(session_payload, dict) else None,
            },
            "error": node_error or None,
            "completedAt": _now_iso() if next_status in {JOB_STATUS_COMPLETED, JOB_STATUS_FAILED, JOB_STATUS_CANCELLED, JOB_STATUS_WAITING_FOR_USER} else None,
        },
    )

    return {
        "success": node_success,
        "job": updated_job or job,
        "status": next_status,
        "dashboardReached": bool(daemon_result.get("dashboardReached", node_success)),
        "steps": progress_steps,
        "diagnostics": diagnostics_payload,
        "error": node_error or None,
        "code": node_code,
        "stdout": None,
        "stderr": None,
    }


def normalize_assessment_year_label(value: str | None) -> str:
    raw = str(value or "").strip()
    if not raw:
        return ""
    compact = raw.replace("A.Y.", "").replace("a.y.", "").strip()
    if compact.lower().startswith("a.y"):
        compact = compact[3:].strip()
    compact = compact.replace(" ", "")
    if compact and compact[0].lower() == "a" and compact[1:3].lower() == ".y":
        compact = compact[3:].strip()
    match = None
    import re

    match = re.search(r"(20\d{2})\s*-\s*(\d{2})", compact)
    if not match:
        return raw
    return f"A.Y. {match.group(1)}-{match.group(2)}"


def compact_assessment_year(value: str | None) -> str:
    normalized = normalize_assessment_year_label(value)
    return normalized.replace("A.Y.", "").replace(" ", "").strip()


def normalize_itr_document_kind(value: str | None) -> str:
    raw = str(value or "").strip().lower()
    normalized = ITR_DOCUMENT_KIND_ALIASES.get(raw, "")
    if normalized in ITR_DOCUMENT_KINDS:
        return normalized
    raise ValueError("documentKind is invalid")


def normalize_form26as_view_type(value: str | None) -> str:
    normalized = str(value or "").strip().upper()
    if normalized in FORM26AS_VIEW_TYPES:
        return normalized
    raise ValueError("viewAs/viewType is invalid")


def normalize_form26as_download_view_type(value: str | None) -> str:
    normalized = str(value or "").strip().upper()
    if normalized in {"HTML", "TEXT"}:
        return normalized
    raise ValueError("viewType must be HTML or Text")


def normalize_assessment_year_value(value: str | None) -> str:
    token = str(value or "").strip()
    if not token:
        raise ValueError("assessmentYearValue is required")
    import re

    match = re.search(r"(20\d{2})", token)
    if match:
        return match.group(1)
    return token


def normalize_assessment_year_label_for_download(value: str | None) -> str:
    token = str(value or "").strip()
    if not token:
        raise ValueError("assessmentYearLabel is required")
    import re

    match = re.search(r"(20\d{2})\s*-\s*(\d{2})", token)
    if match:
        return f"{match.group(1)}-{match.group(2)}"
    return token


def normalize_financial_year(value: str | None) -> str:
    raw = str(value or "").strip()
    if not raw:
        raise ValueError("financialYear is required")
    import re

    match = re.search(r"(20\d{2})\s*-\s*(\d{2})", raw)
    if not match:
        raise ValueError("financialYear is invalid")
    return f"FY {match.group(1)}-{match.group(2)}"


def compact_financial_year(value: str | None) -> str:
    normalized = normalize_financial_year(value)
    return normalized.replace("FY", "").strip()


def normalize_ais_document_type(value: str | None) -> str:
    normalized = str(value or "").strip().upper()
    if normalized in AIS_DOCUMENT_TYPES:
        return normalized
    raise ValueError("documentType is invalid")


def normalize_bulk_assessment_years(values: list[str] | None) -> list[str]:
    rows = values if isinstance(values, list) else []
    normalized: list[str] = []
    for row in rows:
        year = normalize_assessment_year_label(str(row or "").strip())
        if year:
            normalized.append(year)
    if not normalized:
        raise ValueError("assessmentYears must include at least one value")
    allowed = set(get_assessment_years())
    invalid = [year for year in normalized if year not in allowed]
    if invalid:
        raise ValueError(f"Invalid assessmentYears: {', '.join(invalid)}")
    return normalized


def normalize_single_assessment_year(value: str | None) -> str:
    normalized = normalize_assessment_year_label(value)
    if not normalized:
        raise ValueError("assessmentYear is required")
    if normalized not in set(get_assessment_years()):
        raise ValueError("assessmentYear is outside configured range")
    return normalized


def _update_job_progress(job_id: str, step: str, details: dict[str, Any] | None = None) -> dict[str, Any] | None:
    detail_payload = details if isinstance(details, dict) else {}
    active = _update_job_record(job_id, {}) or {}
    previous_result = active.get("result") if isinstance(active.get("result"), dict) else {}
    history = previous_result.get("progress") if isinstance(previous_result.get("progress"), list) else []
    progress_event = {
        "step": str(step or "").strip() or "running",
        "at": _now_iso(),
    }
    for key, value in detail_payload.items():
        if key in {"portalPassword", "password"}:
            continue
        progress_event[key] = value
    history = [*history, progress_event]

    next_result = {
        **previous_result,
        "progressStep": progress_event["step"],
        "progress": history[-200:],
    }
    normalized_step = progress_event["step"]
    next_status = JOB_STATUS_RUNNING
    if normalized_step in JOB_STATUS_VALUES:
        next_status = normalized_step

    return _update_job_record(
        job_id,
        {
            "status": next_status,
            "progressStep": normalized_step,
            "result": next_result,
        },
    )


def _run_itr_cli_job(
    *,
    job_id: str,
    user_id: int,
    entity_id: str,
    workflow_type: str | None,
    company_id: str | None,
    portal_user_id: str | None,
    portal_password: str | None,
    document_kind: str,
    assessment_year: str | None = None,
    assessment_years: list[str] | None = None,
    pan_number: str | None = None,
    tan_number: str | None = None,
    mode: str = "single",
) -> dict[str, Any]:
    _update_job_progress(job_id, "queued", {"mode": mode})
    normalized_workflow_type = _safe_workflow_type(workflow_type)
    try:
        assert_income_tax_active_session(user_id=user_id, entity_id=entity_id, workflow_type=normalized_workflow_type)
    except ValueError as error:
        error_message = str(error)
        error_code = "SESSION_BUSY" if "session is currently busy" in error_message.lower() else ("WAITING_FOR_USER" if "waiting for captcha" in error_message.lower() or "waiting for otp" in error_message.lower() else "SESSION_REQUIRED")
        _update_job_progress(job_id, "failed", {"mode": mode, "error": str(error)})
        return {
            "status": JOB_STATUS_FAILED,
            "error": error_message,
            "result": {
                "progressStep": "failed",
                "progress": [],
                "code": error_code,
            },
            "code": error_code,
        }

    command_payload: dict[str, Any] = {
        "jobId": job_id,
        "edoxUserId": str(user_id),
        "companyId": str(entity_id),
        "workflowType": normalized_workflow_type,
        "company_id": str(company_id or entity_id),
        "panNumber": str(pan_number or "").strip() or None,
        "tanNumber": str(tan_number or "").strip() or None,
        "documentKind": str(document_kind or "").strip().lower(),
    }
    if mode == "bulk":
        command_payload["assessmentYears"] = list(assessment_years or [])
        daemon_action = "itr_bulk_download"
    else:
        command_payload["assessmentYear"] = str(assessment_year or "")
        daemon_action = "itr_download"

    def _capture_progress(event: dict[str, Any]) -> None:
        step = str(event.get("step") or event.get("status") or "").strip() or "running"
        _update_job_progress(
            job_id,
            step,
            {
                key: value
                for key, value in event.items()
                if key not in {"type", "requestId", "step", "at", "portalPassword", "password"}
            },
        )

    try:
        parsed_final = _send_session_daemon_command(
            action=daemon_action,
            payload=command_payload,
            timeout_seconds=ITR_DOWNLOAD_TIMEOUT_SECONDS,
            on_progress=_capture_progress,
        )
    except TimeoutError:
        _update_job_progress(job_id, "failed", {"code": "ITR_DOWNLOAD_TIMEOUT"})
        return {
            "status": JOB_STATUS_FAILED,
            "error": "ITR automation timed out before completion",
            "result": {
                "progressStep": "failed",
                "progress": [],
                "code": "ITR_DOWNLOAD_TIMEOUT",
            },
            "code": "ITR_DOWNLOAD_TIMEOUT",
        }

    node_success = bool(parsed_final.get("success"))
    node_error = str(parsed_final.get("error") or "").strip()
    node_code = str(parsed_final.get("code") or "").strip() or None
    node_status_raw = str(parsed_final.get("status") or "").strip().lower()
    next_status = JOB_STATUS_COMPLETED if node_success else JOB_STATUS_FAILED
    if node_status_raw in {JOB_STATUS_WAITING_FOR_USER, JOB_STATUS_FAILED, JOB_STATUS_COMPLETED, JOB_STATUS_CANCELLED}:
        next_status = node_status_raw
    if not node_success and next_status == JOB_STATUS_COMPLETED:
        next_status = JOB_STATUS_FAILED

    result_payload = {
        "progressStep": "completed" if node_success else "failed",
        "progress": [],
        "mode": mode,
        "assessmentYear": compact_assessment_year(assessment_year) if assessment_year else None,
        "assessmentYears": [compact_assessment_year(year) for year in (assessment_years or [])],
        "documentKind": document_kind,
        "file": parsed_final.get("file") if isinstance(parsed_final.get("file"), dict) else (parsed_final.get("data", {}).get("file") if isinstance(parsed_final.get("data"), dict) else None),
        "years": parsed_final.get("years") if isinstance(parsed_final.get("years"), list) else None,
        "summary": parsed_final.get("summary") if isinstance(parsed_final.get("summary"), dict) else None,
        "diagnostics": _sanitize_diagnostics_payload(parsed_final.get("diagnostics")),
        "dashboardReached": bool(parsed_final.get("dashboardReached", True)),
    }

    filed_return_cards = _extract_filed_return_cards_from_node_result(parsed_final)
    if filed_return_cards:
        result_payload["filedReturnCards"] = filed_return_cards
    persisted_card_rows = 0
    if filed_return_cards:
        try:
            persisted_card_rows = persist_filed_return_records(
                user_id=user_id,
                entity_id=entity_id,
                workflow_type=normalized_workflow_type,
                document_kind=document_kind,
                rows=filed_return_cards,
            )
        except Exception:
            persisted_card_rows = 0
    result_payload["filedReturnCardsPersisted"] = int(persisted_card_rows)

    if node_success:
        _update_job_progress(job_id, "completed", {"mode": mode})
        try:
            _sync_scoped_file_metadata_to_db(
                user_id=user_id,
                entity_id=entity_id,
                workflow_type=normalized_workflow_type,
            )
        except Exception:
            pass
    else:
        _update_job_progress(job_id, "failed", {"mode": mode, "error": node_error or "ITR download failed"})

    latest_job = get_job(
        job_id,
        user_id=user_id,
        entity_id=entity_id,
        workflow_type=normalized_workflow_type,
    ) or {}
    latest_result = latest_job.get("result") if isinstance(latest_job.get("result"), dict) else {}
    result_payload["progress"] = latest_result.get("progress") if isinstance(latest_result.get("progress"), list) else []
    result_payload["progressStep"] = str(latest_result.get("progressStep") or result_payload["progressStep"])

    return {
        "status": next_status,
        "result": result_payload,
        "error": node_error or None,
        "code": node_code,
    }


def queue_itr_download_job(
    *,
    user_id: int,
    entity_id: str,
    workflow_type: str | None,
    company_id: str | None,
    portal_user_id: str | None = None,
    portal_password: str | None = None,
    assessment_year: str,
    document_kind: str,
    pan_number: str | None = None,
    tan_number: str | None = None,
) -> dict[str, Any]:
    _ensure_storage_dirs()
    _start_worker_if_needed()
    normalized_workflow_type = _safe_workflow_type(workflow_type)
    assert_income_tax_active_session(user_id=user_id, entity_id=entity_id, workflow_type=normalized_workflow_type)

    normalized_year = normalize_single_assessment_year(assessment_year)
    normalized_kind = normalize_itr_document_kind(document_kind)

    job = _create_job_record(
        job_type="itr_download",
        user_id=user_id,
        entity_id=entity_id,
        workflow_type=normalized_workflow_type,
        payload={
            "entity_id": entity_id,
            "company_id": company_id,
            "workflowType": normalized_workflow_type,
            "assessmentYear": normalized_year,
            "documentKind": normalized_kind,
            "panNumber": pan_number,
            "tanNumber": tan_number,
        },
    )
    job_id = str(job["jobId"])
    _update_job_progress(job_id, "queued", {"assessmentYear": compact_assessment_year(normalized_year), "documentKind": normalized_kind})

    def _runner(_active_job: dict[str, Any]) -> dict[str, Any]:
        return _run_itr_cli_job(
            job_id=job_id,
            user_id=user_id,
            entity_id=entity_id,
            workflow_type=normalized_workflow_type,
            company_id=company_id,
            portal_user_id=portal_user_id,
            portal_password=portal_password,
            document_kind=normalized_kind,
            assessment_year=normalized_year,
            pan_number=pan_number,
            tan_number=tan_number,
            mode="single",
        )

    _JOB_QUEUE.put((job_id, _runner))
    return get_job(
        job_id,
        user_id=user_id,
        entity_id=entity_id,
        workflow_type=normalized_workflow_type,
    ) or job


def queue_itr_bulk_download_job(
    *,
    user_id: int,
    entity_id: str,
    workflow_type: str | None,
    company_id: str | None,
    portal_user_id: str | None = None,
    portal_password: str | None = None,
    assessment_years: list[str],
    document_kind: str,
    pan_number: str | None = None,
    tan_number: str | None = None,
) -> dict[str, Any]:
    _ensure_storage_dirs()
    _start_worker_if_needed()
    normalized_workflow_type = _safe_workflow_type(workflow_type)
    assert_income_tax_active_session(user_id=user_id, entity_id=entity_id, workflow_type=normalized_workflow_type)

    normalized_years = normalize_bulk_assessment_years(assessment_years)
    normalized_kind = normalize_itr_document_kind(document_kind)

    job = _create_job_record(
        job_type="itr_bulk_download",
        user_id=user_id,
        entity_id=entity_id,
        workflow_type=normalized_workflow_type,
        payload={
            "entity_id": entity_id,
            "company_id": company_id,
            "workflowType": normalized_workflow_type,
            "assessmentYears": normalized_years,
            "documentKind": normalized_kind,
            "panNumber": pan_number,
            "tanNumber": tan_number,
        },
    )
    job_id = str(job["jobId"])
    _update_job_progress(
        job_id,
        "queued",
        {
            "assessmentYears": [compact_assessment_year(year) for year in normalized_years],
            "documentKind": normalized_kind,
        },
    )

    def _runner(_active_job: dict[str, Any]) -> dict[str, Any]:
        return _run_itr_cli_job(
            job_id=job_id,
            user_id=user_id,
            entity_id=entity_id,
            workflow_type=normalized_workflow_type,
            company_id=company_id,
            portal_user_id=portal_user_id,
            portal_password=portal_password,
            document_kind=normalized_kind,
            assessment_years=normalized_years,
            pan_number=pan_number,
            tan_number=tan_number,
            mode="bulk",
        )

    _JOB_QUEUE.put((job_id, _runner))
    return get_job(
        job_id,
        user_id=user_id,
        entity_id=entity_id,
        workflow_type=normalized_workflow_type,
    ) or job


def _run_form26as_cli_job(
    *,
    job_id: str,
    user_id: int,
    entity_id: str,
    workflow_type: str | None,
    company_id: str | None,
    portal_user_id: str | None,
    portal_password: str | None,
    assessment_year: str,
    view_as: str,
    pan_number: str | None = None,
    tan_number: str | None = None,
) -> dict[str, Any]:
    _update_job_progress(job_id, "queued", {"mode": "form26as"})
    normalized_workflow_type = _safe_workflow_type(workflow_type)
    try:
        assert_income_tax_active_session(user_id=user_id, entity_id=entity_id, workflow_type=normalized_workflow_type)
    except ValueError as error:
        error_message = str(error)
        error_code = "SESSION_BUSY" if "session is currently busy" in error_message.lower() else ("WAITING_FOR_USER" if "waiting for captcha" in error_message.lower() or "waiting for otp" in error_message.lower() else "SESSION_REQUIRED")
        _update_job_progress(job_id, "failed", {"mode": "form26as", "error": str(error)})
        return {
            "status": JOB_STATUS_FAILED,
            "error": error_message,
            "result": {
                "progressStep": "failed",
                "progress": [],
                "code": error_code,
            },
            "code": error_code,
        }

    command_payload: dict[str, Any] = {
        "jobId": job_id,
        "edoxUserId": str(user_id),
        "companyId": str(entity_id),
        "workflowType": normalized_workflow_type,
        "company_id": str(company_id or entity_id),
        "assessmentYear": str(assessment_year or ""),
        "viewAs": str(view_as or "").strip().upper(),
        "panNumber": str(pan_number or "").strip() or None,
        "tanNumber": str(tan_number or "").strip() or None,
    }

    def _capture_progress(event: dict[str, Any]) -> None:
        step = str(event.get("step") or event.get("status") or "").strip() or "running"
        _update_job_progress(
            job_id,
            step,
            {
                key: value
                for key, value in event.items()
                if key not in {"type", "requestId", "step", "at", "portalPassword", "password"}
            },
        )

    try:
        parsed_final = _send_session_daemon_command(
            action="form26as_export",
            payload=command_payload,
            timeout_seconds=FORM26AS_EXPORT_TIMEOUT_SECONDS,
            on_progress=_capture_progress,
        )
    except TimeoutError:
        _update_job_progress(job_id, "failed", {"code": "FORM26AS_EXPORT_TIMEOUT"})
        return {
            "status": JOB_STATUS_FAILED,
            "error": "Form 26AS export timed out before completion",
            "result": {
                "progressStep": "failed",
                "progress": [],
                "code": "FORM26AS_EXPORT_TIMEOUT",
            },
            "code": "FORM26AS_EXPORT_TIMEOUT",
        }

    node_success = bool(parsed_final.get("success"))
    node_error = str(parsed_final.get("error") or "").strip()
    node_code = str(parsed_final.get("code") or "").strip() or None
    node_status_raw = str(parsed_final.get("status") or "").strip().lower()
    next_status = JOB_STATUS_COMPLETED if node_success else JOB_STATUS_FAILED
    if node_status_raw in {JOB_STATUS_WAITING_FOR_USER, JOB_STATUS_FAILED, JOB_STATUS_COMPLETED, JOB_STATUS_CANCELLED}:
        next_status = node_status_raw
    if not node_success and next_status == JOB_STATUS_COMPLETED:
        next_status = JOB_STATUS_FAILED

    result_payload = {
        "progressStep": "completed" if node_success else "failed",
        "progress": [],
        "assessmentYear": compact_assessment_year(parsed_final.get("assessmentYear") or assessment_year),
        "viewAs": str(parsed_final.get("viewAs") or view_as).upper(),
        "file": parsed_final.get("file") if isinstance(parsed_final.get("file"), dict) else (parsed_final.get("data", {}).get("file") if isinstance(parsed_final.get("data"), dict) else None),
        "diagnostics": _sanitize_diagnostics_payload(parsed_final.get("diagnostics")),
        "dashboardReached": bool(parsed_final.get("dashboardReached", True)),
    }

    if node_success:
        _update_job_progress(job_id, "completed", {"mode": "form26as"})
        try:
            _sync_scoped_file_metadata_to_db(
                user_id=user_id,
                entity_id=entity_id,
                workflow_type=normalized_workflow_type,
            )
        except Exception:
            pass
    else:
        _update_job_progress(job_id, "failed", {"mode": "form26as", "error": node_error or "Form 26AS export failed"})

    latest_job = get_job(
        job_id,
        user_id=user_id,
        entity_id=entity_id,
        workflow_type=normalized_workflow_type,
    ) or {}
    latest_result = latest_job.get("result") if isinstance(latest_job.get("result"), dict) else {}
    result_payload["progress"] = latest_result.get("progress") if isinstance(latest_result.get("progress"), list) else []
    result_payload["progressStep"] = str(latest_result.get("progressStep") or result_payload["progressStep"])

    return {
        "status": next_status,
        "result": result_payload,
        "error": node_error or None,
        "code": node_code,
    }


def _run_ais_cli_job(
    *,
    job_id: str,
    user_id: int,
    entity_id: str,
    workflow_type: str | None,
    company_id: str | None,
    portal_user_id: str | None,
    portal_password: str | None,
    financial_year: str,
    document_type: str,
    pan_number: str | None = None,
    tan_number: str | None = None,
) -> dict[str, Any]:
    _update_job_progress(job_id, "queued", {"mode": "ais"})
    normalized_workflow_type = _safe_workflow_type(workflow_type)
    try:
        assert_income_tax_active_session(user_id=user_id, entity_id=entity_id, workflow_type=normalized_workflow_type)
    except ValueError as error:
        error_message = str(error)
        error_code = "SESSION_BUSY" if "session is currently busy" in error_message.lower() else ("WAITING_FOR_USER" if "waiting for captcha" in error_message.lower() or "waiting for otp" in error_message.lower() else "SESSION_REQUIRED")
        _update_job_progress(job_id, "failed", {"mode": "ais", "error": str(error)})
        return {
            "status": JOB_STATUS_FAILED,
            "error": error_message,
            "result": {
                "progressStep": "failed",
                "progress": [],
                "code": error_code,
            },
            "code": error_code,
        }

    command_payload: dict[str, Any] = {
        "jobId": job_id,
        "edoxUserId": str(user_id),
        "companyId": str(entity_id),
        "workflowType": normalized_workflow_type,
        "company_id": str(company_id or entity_id),
        "financialYear": str(financial_year or ""),
        "documentType": str(document_type or "").strip().upper(),
        "panNumber": str(pan_number or "").strip() or None,
        "tanNumber": str(tan_number or "").strip() or None,
    }

    def _capture_progress(event: dict[str, Any]) -> None:
        step = str(event.get("step") or event.get("status") or "").strip() or "running"
        _update_job_progress(
            job_id,
            step,
            {
                key: value
                for key, value in event.items()
                if key not in {"type", "requestId", "step", "at", "portalPassword", "password"}
            },
        )

    try:
        parsed_final = _send_session_daemon_command(
            action="ais_export",
            payload=command_payload,
            timeout_seconds=AIS_EXPORT_TIMEOUT_SECONDS,
            on_progress=_capture_progress,
        )
    except TimeoutError:
        _update_job_progress(job_id, "failed", {"code": "AIS_EXPORT_TIMEOUT"})
        return {
            "status": JOB_STATUS_FAILED,
            "error": "AIS export timed out before completion",
            "result": {
                "progressStep": "failed",
                "progress": [],
                "code": "AIS_EXPORT_TIMEOUT",
            },
            "code": "AIS_EXPORT_TIMEOUT",
        }

    node_success = bool(parsed_final.get("success"))
    node_error = str(parsed_final.get("error") or "").strip()
    node_code = str(parsed_final.get("code") or "").strip() or None
    node_status_raw = str(parsed_final.get("status") or "").strip().lower()
    next_status = JOB_STATUS_COMPLETED if node_success else JOB_STATUS_FAILED
    if node_status_raw in {JOB_STATUS_WAITING_FOR_USER, JOB_STATUS_FAILED, JOB_STATUS_COMPLETED, JOB_STATUS_CANCELLED}:
        next_status = node_status_raw
    if not node_success and next_status == JOB_STATUS_COMPLETED:
        next_status = JOB_STATUS_FAILED

    result_payload = {
        "progressStep": "completed" if node_success else "failed",
        "progress": [],
        "financialYear": compact_financial_year(parsed_final.get("financialYear") or financial_year),
        "documentType": str(parsed_final.get("documentType") or document_type).upper(),
        "file": parsed_final.get("file") if isinstance(parsed_final.get("file"), dict) else (parsed_final.get("data", {}).get("file") if isinstance(parsed_final.get("data"), dict) else None),
        "diagnostics": _sanitize_diagnostics_payload(parsed_final.get("diagnostics")),
        "dashboardReached": bool(parsed_final.get("dashboardReached", True)),
    }

    if node_success:
        _update_job_progress(job_id, "completed", {"mode": "ais"})
        try:
            _sync_scoped_file_metadata_to_db(
                user_id=user_id,
                entity_id=entity_id,
                workflow_type=normalized_workflow_type,
            )
        except Exception:
            pass
    else:
        _update_job_progress(job_id, "failed", {"mode": "ais", "error": node_error or "AIS export failed"})

    latest_job = get_job(
        job_id,
        user_id=user_id,
        entity_id=entity_id,
        workflow_type=normalized_workflow_type,
    ) or {}
    latest_result = latest_job.get("result") if isinstance(latest_job.get("result"), dict) else {}
    result_payload["progress"] = latest_result.get("progress") if isinstance(latest_result.get("progress"), list) else []
    result_payload["progressStep"] = str(latest_result.get("progressStep") or result_payload["progressStep"])

    return {
        "status": next_status,
        "result": result_payload,
        "error": node_error or None,
        "code": node_code,
    }


def queue_form26as_export_job(
    *,
    user_id: int,
    entity_id: str,
    workflow_type: str | None,
    company_id: str | None,
    portal_user_id: str | None = None,
    portal_password: str | None = None,
    assessment_year: str,
    view_as: str,
    pan_number: str | None = None,
    tan_number: str | None = None,
) -> dict[str, Any]:
    _ensure_storage_dirs()
    _start_worker_if_needed()
    normalized_workflow_type = _safe_workflow_type(workflow_type)
    assert_income_tax_active_session(user_id=user_id, entity_id=entity_id, workflow_type=normalized_workflow_type)

    normalized_year = normalize_single_assessment_year(assessment_year)
    normalized_view = normalize_form26as_view_type(view_as)

    job = _create_job_record(
        job_type="form26as_export_pdf",
        user_id=user_id,
        entity_id=entity_id,
        workflow_type=normalized_workflow_type,
        payload={
            "entity_id": entity_id,
            "company_id": company_id,
            "workflowType": normalized_workflow_type,
            "assessmentYear": normalized_year,
            "viewAs": normalized_view,
            "panNumber": pan_number,
            "tanNumber": tan_number,
        },
    )
    job_id = str(job["jobId"])
    _update_job_progress(
        job_id,
        "queued",
        {
            "assessmentYear": compact_assessment_year(normalized_year),
            "viewAs": normalized_view,
        },
    )

    def _runner(_active_job: dict[str, Any]) -> dict[str, Any]:
        return _run_form26as_cli_job(
            job_id=job_id,
            user_id=user_id,
            entity_id=entity_id,
            workflow_type=normalized_workflow_type,
            company_id=company_id,
            portal_user_id=portal_user_id,
            portal_password=portal_password,
            assessment_year=normalized_year,
            view_as=normalized_view,
            pan_number=pan_number,
            tan_number=tan_number,
        )

    _JOB_QUEUE.put((job_id, _runner))
    return get_job(
        job_id,
        user_id=user_id,
        entity_id=entity_id,
        workflow_type=normalized_workflow_type,
    ) or job


def queue_ais_export_job(
    *,
    user_id: int,
    entity_id: str,
    workflow_type: str | None,
    company_id: str | None,
    portal_user_id: str | None = None,
    portal_password: str | None = None,
    financial_year: str,
    document_type: str,
    pan_number: str | None = None,
    tan_number: str | None = None,
) -> dict[str, Any]:
    _ensure_storage_dirs()
    _start_worker_if_needed()
    normalized_workflow_type = _safe_workflow_type(workflow_type)
    assert_income_tax_active_session(user_id=user_id, entity_id=entity_id, workflow_type=normalized_workflow_type)

    normalized_year = normalize_financial_year(financial_year)
    normalized_doc_type = normalize_ais_document_type(document_type)

    job = _create_job_record(
        job_type="ais_export",
        user_id=user_id,
        entity_id=entity_id,
        workflow_type=normalized_workflow_type,
        payload={
            "entity_id": entity_id,
            "company_id": company_id,
            "workflowType": normalized_workflow_type,
            "financialYear": normalized_year,
            "documentType": normalized_doc_type,
            "panNumber": pan_number,
            "tanNumber": tan_number,
        },
    )
    job_id = str(job["jobId"])
    _update_job_progress(
        job_id,
        "queued",
        {
            "financialYear": compact_financial_year(normalized_year),
            "documentType": normalized_doc_type,
        },
    )

    def _runner(_active_job: dict[str, Any]) -> dict[str, Any]:
        return _run_ais_cli_job(
            job_id=job_id,
            user_id=user_id,
            entity_id=entity_id,
            workflow_type=normalized_workflow_type,
            company_id=company_id,
            portal_user_id=portal_user_id,
            portal_password=portal_password,
            financial_year=normalized_year,
            document_type=normalized_doc_type,
            pan_number=pan_number,
            tan_number=tan_number,
        )

    _JOB_QUEUE.put((job_id, _runner))
    return get_job(
        job_id,
        user_id=user_id,
        entity_id=entity_id,
        workflow_type=normalized_workflow_type,
    ) or job

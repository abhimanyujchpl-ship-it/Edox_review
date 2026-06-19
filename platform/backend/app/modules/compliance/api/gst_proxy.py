from __future__ import annotations

import csv
from dataclasses import dataclass
from datetime import date, datetime
from decimal import Decimal
import gzip
import hashlib
import io
import json
from pathlib import Path
import re
import threading
import time
from typing import Any, Dict
import zipfile
import zlib

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from sqlalchemy import func as sqlfunc, text
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.database import get_db
from app.core.gstn_credentials import decrypt_gstn_password
from app.core.license_access import resolve_user_workspace
from app.core.security import LocalAuthUser, get_current_user
from app.models.admin import AdminFinancialYear
from app.models.company import Company
from app.models.tenancy import EntityBook, EntityBranch, EntityGstin, WorkspaceLicense
from app.modules.compliance.services.gst_books_connector import build_tally_connector_books_stage
from app.modules.compliance.services.gst_portal_cloud_files import (
    GstPortalCloudFileError,
    get_gst_portal_cloud_file,
    list_gst_portal_cloud_files,
    normalize_gstin as normalize_cloud_gstin,
    parse_positive_int as parse_cloud_positive_int,
    parse_portal_db_file_id,
    safe_file_name as safe_cloud_file_name,
    store_gst_portal_cloud_file,
)
from app.services.kyc_party import assert_kyc_parties_usable, seed_kyc_party

router = APIRouter(prefix="/api/compliance/gst", tags=["Compliance - GST"])

HOP_BY_HOP_HEADERS = {
    "connection",
    "keep-alive",
    "proxy-authenticate",
    "proxy-authorization",
    "te",
    "trailer",
    "transfer-encoding",
    "upgrade",
    "host",
    "content-length",
}

FORWARDED_RESPONSE_HEADERS = {
    "content-type",
    "content-disposition",
    "cache-control",
    "etag",
    "last-modified",
}

SCOPE_CACHE_TTL_SECONDS = 15.0
SCOPE_CACHE_MAX_ITEMS = 1024
RESPONSE_CACHE_TTL_SECONDS = 5.0
RESPONSE_CACHE_MAX_ITEMS = 2048
GENERATED_RECONCILIATION_PARTY_RE = re.compile(
    r"^\s*\d+\s*(?:books|gstr\s*-?\s*1)\s+row\(s\)\s*$",
    re.IGNORECASE,
)
GSTIN_RE = re.compile(r"^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][A-Z0-9]Z[A-Z0-9]$")
PORTAL_RETURN_TYPES = {"GSTR1", "GSTR2B", "GSTR3B", "EINVOICE"}
PORTAL_MONTHS: tuple[tuple[str, str], ...] = (
    ("JANUARY", "01"),
    ("FEBRUARY", "02"),
    ("MARCH", "03"),
    ("APRIL", "04"),
    ("MAY", "05"),
    ("JUNE", "06"),
    ("JULY", "07"),
    ("AUGUST", "08"),
    ("SEPTEMBER", "09"),
    ("OCTOBER", "10"),
    ("NOVEMBER", "11"),
    ("DECEMBER", "12"),
)
PORTAL_MONTH_BY_NAME = {
    alias: mm
    for name, mm in PORTAL_MONTHS
    for alias in (name, name[:3], *(("SEPT",) if name == "SEPTEMBER" else ()))
}
PORTAL_MONTH_NAME_BY_MM = {mm: name for name, mm in PORTAL_MONTHS}
PORTAL_ALLOWED_EXTENSIONS = {
    "GSTR1": {".zip", ".json"},
    "GSTR2B": {".json", ".xlsx", ".xls", ".zip"},
    "GSTR3B": {".pdf"},
    "EINVOICE": {".xlsx", ".xls", ".csv"},
}

PREDEFINED_FINANCIAL_YEARS: tuple[tuple[date, date, str], ...] = tuple(
    (
        date(start_year, 4, 1),
        date(start_year + 1, 3, 31),
        f"{start_year}-{str(start_year + 1)[-2:]}",
    )
    for start_year in range(2017, 2028)
)


@dataclass(frozen=True)
class ScopeSnapshot:
    workspace_id: int
    workspace_name: str
    company_id: int
    company_name: str
    company_gstin: str | None = None
    entity_gstin_id: int | None = None
    entity_gstin: str | None = None
    gstn_username: str | None = None
    gstn_password: str | None = None


@dataclass(frozen=True)
class GstinScope:
    gstin_id: int | None
    gstin: str
    requested: bool


_scope_cache_lock = threading.Lock()
_scope_cache: dict[str, tuple[float, ScopeSnapshot]] = {}

_response_cache_lock = threading.Lock()
_response_cache: dict[str, tuple[float, Response]] = {}


def _parse_positive_int(raw: str | None) -> int | None:
    if raw is None:
        return None
    try:
        value = int(raw)
    except (TypeError, ValueError):
        return None
    return value if value > 0 else None


def _clean_text(value: Any, *, uppercase: bool = False) -> str:
    text = str(value or "").strip()
    return text.upper() if uppercase else text


def _clean_optional_text(value: Any, *, uppercase: bool = False) -> str | None:
    text = _clean_text(value, uppercase=uppercase)
    return text or None


def _clean_gstin(value: Any) -> str | None:
    gstin = _clean_optional_text(value, uppercase=True)
    if not gstin:
        return None
    if not GSTIN_RE.match(gstin):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid GSTIN format.")
    return gstin


def _gstin_pan(gstin: str) -> str:
    return gstin[2:12]


def _parse_iso_date(value: Any, field_name: str) -> date:
    text = _clean_optional_text(value)
    if not text:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"{field_name} is required.")
    try:
        return date.fromisoformat(text[:10])
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"{field_name} must be a valid ISO date.",
        ) from exc


def _http_success(data: dict[str, Any] | None = None, *, message: str | None = None) -> dict[str, Any]:
    payload: dict[str, Any] = {"success": True}
    if message:
        payload["message"] = message
    if data is not None:
        payload["data"] = data
    return payload


def _current_financial_year_name() -> str:
    today = date.today()
    start_year = today.year if today.month >= 4 else today.year - 1
    return f"{start_year}-{str(start_year + 1)[-2:]}"


def _resolve_workspace_for_compliance_gst(
    db: Session,
    request: Request,
    user: LocalAuthUser,
    explicit_workspace_id: int | None = None,
) -> WorkspaceLicense:
    return resolve_user_workspace(
        db=db,
        user_id=user.id,
        request=request,
        explicit_workspace_id=explicit_workspace_id,
    )


def _company_or_404(db: Session, workspace_id: int, company_id: int) -> Company:
    company = db.query(Company).filter(Company.id == company_id).first()
    if not company or int(company.workspace_id or 0) != int(workspace_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Client not found.")
    return company


def _workspace_gstin_exists(
    db: Session,
    *,
    workspace_id: int,
    gstin: str,
    exclude_company_id: int | None = None,
    exclude_gstin_id: int | None = None,
) -> bool:
    normalized = gstin.lower()
    company_query = (
        db.query(Company.id)
        .filter(Company.workspace_id == workspace_id)
        .filter(Company.gstin.isnot(None))
        .filter(sqlfunc.lower(Company.gstin) == normalized)
    )
    if exclude_company_id is not None:
        company_query = company_query.filter(Company.id != exclude_company_id)
    if company_query.first():
        return True

    gstin_query = (
        db.query(EntityGstin.id)
        .join(Company, Company.id == EntityGstin.entity_id)
        .filter(Company.workspace_id == workspace_id)
        .filter(sqlfunc.lower(EntityGstin.gstin) == normalized)
    )
    if exclude_gstin_id is not None:
        gstin_query = gstin_query.filter(EntityGstin.id != exclude_gstin_id)
    if exclude_company_id is not None:
        gstin_query = gstin_query.filter(EntityGstin.entity_id != exclude_company_id)
    return gstin_query.first() is not None


def _company_gstins(db: Session, company_id: int) -> list[EntityGstin]:
    return (
        db.query(EntityGstin)
        .filter(EntityGstin.entity_id == company_id)
        .order_by(EntityGstin.is_active.desc(), EntityGstin.id.asc())
        .all()
    )


def _primary_gstin(company: Company, gstins: list[EntityGstin]) -> EntityGstin | None:
    company_gstin = _clean_text(company.gstin, uppercase=True)
    if company_gstin:
        for row in gstins:
            if _clean_text(row.gstin, uppercase=True) == company_gstin:
                return row
    return next((row for row in gstins if row.is_active), None) or (gstins[0] if gstins else None)


def _is_primary_gstin(company: Company, row: EntityGstin, gstins: list[EntityGstin]) -> bool:
    primary = _primary_gstin(company, gstins)
    return bool(primary and int(primary.id) == int(row.id))


def _ensure_compliance_company_defaults(db: Session, company: Company) -> None:
    branch = (
        db.query(EntityBranch)
        .filter(EntityBranch.entity_id == company.id)
        .order_by(EntityBranch.id.asc())
        .first()
    )
    if not branch:
        db.add(
            EntityBranch(
                entity_id=company.id,
                branch_name=company.branch_name or "Main Branch",
                is_primary=True,
                is_active=True,
            )
        )

    book = (
        db.query(EntityBook)
        .filter(EntityBook.entity_id == company.id)
        .order_by(EntityBook.id.asc())
        .first()
    )
    if not book:
        db.add(
            EntityBook(
                entity_id=company.id,
                book_name=company.tally_company_name or company.display_name or "Main Books",
                tally_company_name=company.tally_company_name or company.display_name or "Main Books",
                tally_host=company.tally_host or "localhost",
                tally_port=company.tally_port or 9000,
                is_primary=True,
                is_active=True,
            )
        )


def _compliance_gstin_to_dict(row: EntityGstin, company: Company, gstins: list[EntityGstin]) -> dict[str, Any]:
    is_primary = _is_primary_gstin(company, row, gstins)
    state = row.state_name or None
    return {
        "id": row.id,
        "client_id": row.entity_id,
        "entity_id": row.entity_id,
        "gstin": row.gstin,
        "trade_name": company.display_name,
        "legal_name": company.display_name,
        "state": state,
        "state_code": row.state_code,
        "is_primary": is_primary,
        "is_active": bool(row.is_active),
        "gstn_username": row.gstn_username,
        "e_invoice_applicable": row.e_invoice_applicable is not False,
        "registration_type": row.registration_type,
        "gstin_status": "Active" if row.is_active else "Inactive",
        "created_at": row.created_at,
        "updated_at": row.updated_at,
        "gstr1_count": 0,
        "gstr2b_count": 0,
        "sales_count": 0,
        "purchases_count": 0,
    }


def _company_to_compliance_client(db: Session, company: Company, *, include_gstins: bool = False) -> dict[str, Any]:
    gstins = _company_gstins(db, int(company.id))
    primary = _primary_gstin(company, gstins)
    selected_gstin = _clean_text((primary.gstin if primary else company.gstin), uppercase=True)
    state = primary.state_name if primary else None
    state_code = primary.state_code if primary else (selected_gstin[:2] if selected_gstin else None)
    gstin_rows = [_compliance_gstin_to_dict(row, company, gstins) for row in gstins]
    client = {
        "id": company.id,
        "workspace_id": company.workspace_id,
        "name": company.display_name,
        "display_name": company.display_name,
        "gstin": selected_gstin or None,
        "trade_name": company.display_name,
        "legal_name": company.display_name,
        "address": company.notes,
        "state": state,
        "state_code": state_code,
        "pin_code": None,
        "email": None,
        "phone": None,
        "registration_type": primary.registration_type if primary else None,
        "is_active": bool(company.is_active),
        "created_at": company.created_at,
        "updated_at": company.updated_at,
        "entity_gstin_id": primary.id if primary else None,
        "entity_gstin": selected_gstin,
        "selected_gstin": selected_gstin,
        "gstin_count": len(gstins),
        "state_codes": sorted({row.state_code for row in gstins if row.state_code}),
        "gstins_list": gstin_rows,
    }
    if include_gstins:
        client["gstins"] = gstin_rows
    return client


def _ensure_financial_years_for_workspace(
    db: Session,
    workspace_id: int,
    *,
    active_years: set[str] | None = None,
) -> list[AdminFinancialYear]:
    rows = (
        db.query(AdminFinancialYear)
        .filter(AdminFinancialYear.workspace_id == workspace_id)
        .order_by(AdminFinancialYear.start_date.desc(), AdminFinancialYear.id.desc())
        .all()
    )
    if rows:
        return rows

    current_fy = _current_financial_year_name()
    for start_date, end_date, name in PREDEFINED_FINANCIAL_YEARS:
        is_active = name in active_years if active_years is not None else name == current_fy
        db.add(
            AdminFinancialYear(
                workspace_id=workspace_id,
                name=name,
                fy_year=name,
                start_date=start_date,
                end_date=end_date,
                is_active=is_active,
            )
        )
    db.commit()
    return (
        db.query(AdminFinancialYear)
        .filter(AdminFinancialYear.workspace_id == workspace_id)
        .order_by(AdminFinancialYear.start_date.desc(), AdminFinancialYear.id.desc())
        .all()
    )


def _financial_year_to_compliance_dict(row: AdminFinancialYear, client_id: int | None = None) -> dict[str, Any]:
    token = _admin_financial_year_token(row) or row.fy_year or row.name
    return {
        "id": row.id,
        "client_id": client_id,
        "workspace_id": row.workspace_id,
        "year_start": row.start_date.isoformat() if row.start_date else None,
        "year_end": row.end_date.isoformat() if row.end_date else None,
        "start_date": row.start_date.isoformat() if row.start_date else None,
        "end_date": row.end_date.isoformat() if row.end_date else None,
        "name": token,
        "fy_year": row.fy_year,
        "is_active": bool(row.is_active),
        "created_at": row.created_at,
        "updated_at": row.updated_at,
    }


def _financial_year_or_404(db: Session, workspace_id: int, financial_year_id: int) -> AdminFinancialYear:
    row = (
        db.query(AdminFinancialYear)
        .filter(AdminFinancialYear.id == financial_year_id, AdminFinancialYear.workspace_id == workspace_id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Financial year not found.")
    return row


def _repo_root() -> Path:
    return Path(__file__).resolve().parents[6]


def _compliance_uploads_root() -> Path:
    return (_repo_root() / "modules" / "compliance_gst" / "Finance Tool" / "server" / "uploads").resolve()


def _sql_row_dict(row: Any) -> dict[str, Any]:
    return dict(row._mapping if hasattr(row, "_mapping") else row)


def _parse_page(value: str | None, default: int = 1) -> int:
    parsed = _parse_positive_int(value)
    return parsed or default


def _parse_page_size(value: str | None, default: int = 50, maximum: int = 200) -> int:
    parsed = _parse_positive_int(value) or default
    return max(1, min(parsed, maximum))


UPLOAD_ERROR_COUNT_SQL = "(SELECT COUNT(*)::int FROM upload_validations uv WHERE uv.upload_id = u.id)"
UPLOAD_STATUS_CATEGORY_SQL = f"""
CASE
  WHEN LOWER(COALESCE(u.status, '')) IN ('error', 'rejected', 'failed') THEN 'error'
  WHEN LOWER(COALESCE(u.status, '')) IN ('processing', 'pending', 'not_processed') THEN 'not_processed'
  WHEN LOWER(COALESCE(u.status, '')) IN ('partial', 'overwritten', 'processed', 'imported', 'completed', 'success') THEN 'processed'
  WHEN (COALESCE(u.records_failed, 0) + COALESCE({UPLOAD_ERROR_COUNT_SQL}, 0)) > 0 THEN 'processed'
  ELSE 'not_processed'
END
"""


def _build_upload_filters(
    *,
    client_id: int,
    query: Any,
) -> tuple[str, dict[str, Any]]:
    filters = ["u.client_id = :client_id"]
    params: dict[str, Any] = {"client_id": client_id}

    financial_year_id = _parse_positive_int(query.get("financialYearId") or query.get("financial_year_id"))
    if financial_year_id:
        filters.append("u.financial_year_id = :financial_year_id")
        params["financial_year_id"] = financial_year_id

    for query_keys, column_name, param_name in (
        (("uploadType", "upload_type"), "upload_type", "upload_type"),
        (("status",), "status", "upload_status"),
        (("returnPeriod", "return_period"), "return_period", "return_period"),
    ):
        value = ""
        for query_key in query_keys:
            value = str(query.get(query_key) or "").strip()
            if value:
                break
        if value:
            filters.append(f"u.{column_name} = :{param_name}")
            params[param_name] = value

    status_category = str(query.get("statusCategory") or query.get("status_category") or "").strip().lower()
    if status_category:
        filters.append(f"{UPLOAD_STATUS_CATEGORY_SQL} = :status_category")
        params["status_category"] = status_category

    file_type = str(query.get("fileType") or query.get("file_type") or "").strip().replace(".", "").lower()
    if file_type:
        filters.append(
            """
            (
              LOWER(COALESCE(u.file_type, '')) = :file_type
              OR LOWER(COALESCE(u.original_filename, '')) LIKE :file_ext
              OR LOWER(COALESCE(u.file_name, '')) LIKE :file_ext
            )
            """
        )
        params["file_type"] = file_type
        params["file_ext"] = f"%.{file_type}"

    search = str(query.get("search") or "").strip().lower()
    if search:
        filters.append(
            """
            (
              LOWER(COALESCE(u.original_filename, '')) LIKE :search
              OR LOWER(COALESCE(u.file_name, '')) LIKE :search
              OR LOWER(COALESCE(u.upload_type, '')) LIKE :search
            )
            """
        )
        params["search"] = f"%{search}%"

    from_date = str(query.get("fromDate") or query.get("from_date") or "").strip()
    if from_date:
        filters.append("u.created_at >= CAST(:from_date AS timestamp)")
        params["from_date"] = from_date

    to_date = str(query.get("toDate") or query.get("to_date") or "").strip()
    if to_date:
        filters.append("u.created_at <= CAST(:to_date AS timestamp)")
        params["to_date"] = to_date

    return " AND ".join(filters), params


def _upload_to_dict(row: dict[str, Any], company: Company, financial_year_name: str | None = None) -> dict[str, Any]:
    payload = dict(row)
    payload["client_name"] = company.display_name
    payload["client_gstin"] = _clean_text(company.gstin, uppercase=True)
    if financial_year_name:
        payload["financial_year_name"] = financial_year_name
    payload.setdefault("error_count", 0)
    return payload


def _select_upload_row(db: Session, upload_id: int) -> dict[str, Any]:
    row = db.execute(
        text(
            f"""
            SELECT u.*, COALESCE({UPLOAD_ERROR_COUNT_SQL}, 0) AS error_count
              FROM uploads u
             WHERE u.id = :upload_id
             LIMIT 1
            """
        ),
        {"upload_id": upload_id},
    ).mappings().first()
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Upload not found.")
    return _sql_row_dict(row)


def _derive_upload_file_type(file_name: Any, content_type: Any = "") -> str | None:
    ext = Path(str(file_name or "")).suffix.replace(".", "").upper()
    if ext:
        return ext
    fallback = str(content_type or "").strip().upper()
    return fallback or None


def _create_gst_upload_record(
    db: Session,
    *,
    client_id: int,
    financial_year_id: int,
    user_id: int | None,
    upload_type: str,
    return_period: str | None,
    original_filename: str,
    stored_filename: str,
    file_size: int,
    content_type: str = "",
) -> dict[str, Any]:
    row = db.execute(
        text(
            """
            INSERT INTO uploads (
                client_id, financial_year_id, user_id,
                file_name, file_type, upload_type, status,
                records_processed, records_success, records_failed, error_message,
                original_filename, stored_filename, file_size, return_period
            ) VALUES (
                :client_id, :financial_year_id, :user_id,
                :file_name, :file_type, :upload_type, 'processing',
                0, 0, 0, NULL,
                :original_filename, :stored_filename, :file_size, :return_period
            )
            RETURNING *
            """
        ),
        {
            "client_id": client_id,
            "financial_year_id": financial_year_id,
            "user_id": user_id,
            "file_name": stored_filename or original_filename or "upload",
            "file_type": _derive_upload_file_type(original_filename or stored_filename, content_type),
            "upload_type": upload_type,
            "original_filename": original_filename or stored_filename or "upload",
            "stored_filename": stored_filename or original_filename or "upload",
            "file_size": file_size,
            "return_period": return_period or None,
        },
    ).mappings().first()
    db.commit()
    if not row:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Failed to create upload record.")
    return _sql_row_dict(row)


def _derive_upload_status(success_count: int, failed_count: int) -> str:
    if failed_count > 0 and success_count > 0:
        return "partial"
    if failed_count > 0 and success_count == 0:
        return "error"
    return "processed"


def _finalize_gst_upload(
    db: Session,
    upload_id: int,
    *,
    processed: int = 0,
    success_count: int = 0,
    failed_count: int = 0,
    error_message: str | None = None,
    return_period: str | None = None,
    final_status: str | None = None,
) -> None:
    db.execute(
        text(
            """
            UPDATE uploads
               SET status = :status,
                   records_processed = :records_processed,
                   records_success = :records_success,
                   records_failed = :records_failed,
                   error_message = :error_message,
                   return_period = COALESCE(:return_period, return_period)
             WHERE id = :upload_id
            """
        ),
        {
            "status": final_status or _derive_upload_status(success_count, failed_count),
            "records_processed": processed,
            "records_success": success_count,
            "records_failed": failed_count,
            "error_message": error_message,
            "return_period": return_period,
            "upload_id": upload_id,
        },
    )
    db.commit()


def _nullable_upload_row_number(value: Any) -> int | None:
    return _parse_positive_int(str(value or ""))


def _record_gst_upload_validation_errors(db: Session, upload_id: int, errors: list[dict[str, Any]]) -> None:
    if not errors:
        return
    for error in errors[:100]:
        raw_row_ref = error.get("row_number") if error.get("row_number") is not None else error.get("row") or error.get("invoice")
        row_number = _nullable_upload_row_number(raw_row_ref)
        row_ref_text = str(raw_row_ref).strip() if row_number is None and raw_row_ref is not None else None
        field_name = error.get("field_name") or ("row_ref" if row_ref_text else None)
        field_value = error.get("error_value") or error.get("field_value") or row_ref_text
        db.execute(
            text(
                """
                INSERT INTO upload_validations (upload_id, row_number, field_name, field_value, error_message)
                VALUES (:upload_id, :row_number, :field_name, :field_value, :error_message)
                """
            ),
            {
                "upload_id": upload_id,
                "row_number": row_number,
                "field_name": field_name,
                "field_value": field_value,
                "error_message": error.get("error") or error.get("error_message") or str(error),
            },
        )
    db.commit()


def _admin_financial_year_name_by_id(db: Session, workspace_id: int, ids: set[int]) -> dict[int, str]:
    if not ids:
        return {}
    rows = (
        db.query(AdminFinancialYear)
        .filter(AdminFinancialYear.workspace_id == workspace_id, AdminFinancialYear.id.in_(ids))
        .all()
    )
    return {int(row.id): _admin_financial_year_token(row) or row.name for row in rows}


def _upload_file_response(row: dict[str, Any]) -> FileResponse:
    stored_name = str(row.get("stored_filename") or row.get("file_name") or row.get("original_filename") or "").strip()
    if not stored_name:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="File not available.")

    uploads_root = _compliance_uploads_root()
    normalized = stored_name.replace("\\", "/")
    relative = normalized if normalized.startswith("imports/") else Path(normalized).name
    target = (uploads_root / relative).resolve()
    try:
        target.relative_to(uploads_root)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid stored file path.") from exc
    if not target.exists() or not target.is_file():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="File not found on server.")
    download_name = str(row.get("original_filename") or row.get("file_name") or target.name).strip() or target.name
    return FileResponse(path=str(target), filename=Path(download_name).name)


def _raise_cloud_error(error: GstPortalCloudFileError) -> None:
    raise HTTPException(status_code=error.status_code, detail=error.message)


def _assert_cloud_file_scope(
    *,
    row: dict[str, Any],
    workspace_id: int,
    company: Company,
    selected_gstin: str = "",
) -> None:
    row_client_id = _parse_positive_int(str(row.get("client_id") or ""))
    if row_client_id and row_client_id != int(company.id):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Access denied for GST Portal cloud file.")
    row_workspace_id = _parse_positive_int(str(row.get("workspace_id") or ""))
    if row_workspace_id and row_workspace_id != int(workspace_id):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Access denied for GST Portal cloud file.")
    row_gstin = normalize_cloud_gstin(row.get("gstin"))
    if selected_gstin and row_gstin and selected_gstin != row_gstin:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Access denied for GST Portal cloud file.")


def _request_gstin_id(request: Request, payload: dict[str, Any] | None = None) -> int | None:
    payload = payload or {}
    for source in (payload, request.query_params):
        for key in ("gstinId", "gstin_id", "selectedGstinId", "selected_gstin_id"):
            parsed = _parse_positive_int(str(source.get(key) or ""))
            if parsed:
                return parsed
    return None


def _normalize_return_gstin(value: Any) -> str:
    normalized = _clean_text(value, uppercase=True)
    return normalized if re.match(r"^[0-9A-Z]{15}$", normalized) else ""


def _selected_gstin_from_request(request: Request, payload: dict[str, Any] | None = None, explicit: Any = None) -> str:
    payload = payload or {}
    candidates = [
        explicit,
        payload.get("gstin"),
        payload.get("gstinNumber"),
        payload.get("selectedGstin"),
        payload.get("selected_gstin"),
        request.query_params.get("gstin"),
        request.query_params.get("gstinNumber"),
        request.query_params.get("selectedGstin"),
        request.query_params.get("selected_gstin"),
        request.headers.get("x-selected-gstin"),
        request.headers.get("x-company-gstin"),
    ]
    for candidate in candidates:
        normalized = _normalize_return_gstin(candidate)
        if normalized:
            return normalized
    return ""


def _has_requested_gstin_scope(
    request: Request,
    payload: dict[str, Any] | None = None,
    *,
    requested_gstin_id: int | None = None,
    gstin: Any = None,
) -> bool:
    return bool(
        requested_gstin_id
        or _request_gstin_id(request, payload)
        or _selected_gstin_from_request(request, payload, gstin)
    )


def _resolve_return_gstin_scope(
    db: Session,
    company: Company,
    request: Request,
    payload: dict[str, Any] | None = None,
    *,
    requested_gstin_id: int | None = None,
    gstin: Any = None,
    fallback_to_primary: bool = False,
) -> GstinScope:
    payload = payload or {}
    direct_id = requested_gstin_id or _request_gstin_id(request, payload)
    selected_gstin = _selected_gstin_from_request(request, payload, gstin)
    requested = bool(direct_id or selected_gstin)
    client_id = int(company.id)

    if selected_gstin:
        row = db.execute(
            text(
                """
                SELECT id, gstin
                  FROM client_gstins
                 WHERE client_id = :client_id AND UPPER(COALESCE(gstin, '')) = :gstin
                 LIMIT 1
                """
            ),
            {"client_id": client_id, "gstin": selected_gstin},
        ).mappings().first()
        if row:
            return GstinScope(gstin_id=int(row["id"]), gstin=_clean_text(row.get("gstin"), uppercase=True), requested=requested)
        company_gstin = _clean_text(company.gstin, uppercase=True)
        if company_gstin == selected_gstin or any(
            _clean_text(item.gstin, uppercase=True) == selected_gstin for item in _company_gstins(db, client_id)
        ):
            return GstinScope(gstin_id=None, gstin=selected_gstin, requested=requested)

    if direct_id:
        row = db.execute(
            text(
                """
                SELECT id, gstin
                  FROM client_gstins
                 WHERE client_id = :client_id AND id = :gstin_id
                 LIMIT 1
                """
            ),
            {"client_id": client_id, "gstin_id": direct_id},
        ).mappings().first()
        if row:
            return GstinScope(gstin_id=int(row["id"]), gstin=_clean_text(row.get("gstin"), uppercase=True), requested=requested)

        platform_gstin = (
            db.query(EntityGstin)
            .filter(EntityGstin.entity_id == client_id, EntityGstin.id == direct_id)
            .first()
        )
        if platform_gstin:
            mapped_gstin = _clean_text(platform_gstin.gstin, uppercase=True)
            sidecar_row = db.execute(
                text(
                    """
                    SELECT id, gstin
                      FROM client_gstins
                     WHERE client_id = :client_id AND UPPER(COALESCE(gstin, '')) = :gstin
                     LIMIT 1
                    """
                ),
                {"client_id": client_id, "gstin": mapped_gstin},
            ).mappings().first()
            if sidecar_row:
                return GstinScope(
                    gstin_id=int(sidecar_row["id"]),
                    gstin=_clean_text(sidecar_row.get("gstin"), uppercase=True),
                    requested=requested,
                )
            return GstinScope(gstin_id=direct_id, gstin=mapped_gstin, requested=requested)

    if requested or not fallback_to_primary:
        return GstinScope(gstin_id=None, gstin=selected_gstin, requested=requested)

    primary = db.execute(
        text(
            """
            SELECT id, gstin
              FROM client_gstins
             WHERE client_id = :client_id
             ORDER BY is_primary DESC, created_at
             LIMIT 1
            """
        ),
        {"client_id": client_id},
    ).mappings().first()
    if primary:
        return GstinScope(gstin_id=int(primary["id"]), gstin=_clean_text(primary.get("gstin"), uppercase=True), requested=False)
    return GstinScope(gstin_id=None, gstin="", requested=False)


def _append_return_gstin_scope(filters: list[str], params: dict[str, Any], scope: GstinScope, *, alias: str = "") -> None:
    column = f"{alias}.gstin_id" if alias else "gstin_id"
    if scope.gstin_id:
        filters.append(f"{column} = :gstin_id")
        params["gstin_id"] = scope.gstin_id
    elif scope.requested:
        filters.append("1 = 0")


def _append_return_gstin_text_scope(
    filters: list[str],
    params: dict[str, Any],
    scope: GstinScope,
    *,
    alias: str = "",
    text_column: str = "gstin",
) -> None:
    id_column = f"{alias}.gstin_id" if alias else "gstin_id"
    gstin_column = f"{alias}.{text_column}" if alias else text_column
    if scope.gstin_id and scope.gstin:
        filters.append(f"({id_column} = :gstin_id OR UPPER(COALESCE({gstin_column}, '')) = :gstin_text)")
        params["gstin_id"] = scope.gstin_id
        params["gstin_text"] = scope.gstin
    elif scope.gstin_id:
        filters.append(f"{id_column} = :gstin_id")
        params["gstin_id"] = scope.gstin_id
    elif scope.gstin:
        filters.append(f"UPPER(COALESCE({gstin_column}, '')) = :gstin_text")
        params["gstin_text"] = scope.gstin
    elif scope.requested:
        filters.append("1 = 0")


def _normalize_gst_date(value: Any) -> str | None:
    if value is None:
        return None
    if isinstance(value, datetime):
        return value.date().isoformat()
    if isinstance(value, date):
        return value.isoformat()
    raw = str(value or "").strip()
    if not raw:
        return None
    iso = re.match(r"^(\d{4})-(\d{2})-(\d{2})", raw)
    if iso:
        return f"{iso.group(1)}-{iso.group(2)}-{iso.group(3)}"
    dmy = re.match(r"^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$", raw)
    if dmy:
        return f"{dmy.group(3)}-{dmy.group(2).zfill(2)}-{dmy.group(1).zfill(2)}"
    try:
        return datetime.fromisoformat(raw.replace("Z", "+00:00")).date().isoformat()
    except ValueError:
        return raw


GSTR1_AMENDMENT_TYPES = {
    "B2BA",
    "B2CLA",
    "B2CSA",
    "CDNRA",
    "CDNRA-C",
    "CDNRA-D",
    "CDNURA",
    "CDNURA-C",
    "CDNURA-D",
    "EXP-A",
    "EXPA",
}
GSTR1_ORIGINAL_NUMBER_KEYS = (
    "oinum",
    "ont_num",
    "old_inum",
    "old_nt_num",
    "orig_inum",
    "orig_nt_num",
    "original_invoice_number",
    "original_note_number",
    "odoc_num",
    "odocnum",
)
GSTR1_ORIGINAL_DATE_KEYS = (
    "oidt",
    "ont_dt",
    "old_idt",
    "old_nt_dt",
    "orig_idt",
    "orig_nt_dt",
    "original_invoice_date",
    "original_note_date",
    "odoc_dt",
    "odocdt",
)
GSTR1_CURRENT_NUMBER_KEYS = ("inum", "nt_num", "doc_num", "invoice_number", "note_number")
GSTR1_CURRENT_DATE_KEYS = ("idt", "nt_dt", "doc_dt", "invoice_date", "note_date")
GSTR1_STATE_CODE_TO_NAME = {
    "01": "Jammu and Kashmir",
    "02": "Himachal Pradesh",
    "03": "Punjab",
    "04": "Chandigarh",
    "05": "Uttarakhand",
    "06": "Haryana",
    "07": "Delhi",
    "08": "Rajasthan",
    "09": "Uttar Pradesh",
    "10": "Bihar",
    "11": "Sikkim",
    "12": "Arunachal Pradesh",
    "13": "Nagaland",
    "14": "Manipur",
    "15": "Mizoram",
    "16": "Tripura",
    "17": "Meghalaya",
    "18": "Assam",
    "19": "West Bengal",
    "20": "Jharkhand",
    "21": "Odisha",
    "22": "Chhattisgarh",
    "23": "Madhya Pradesh",
    "24": "Gujarat",
    "26": "Dadra and Nagar Haveli and Daman and Diu",
    "27": "Maharashtra",
    "28": "Andhra Pradesh (Old)",
    "29": "Karnataka",
    "30": "Goa",
    "31": "Lakshadweep",
    "32": "Kerala",
    "33": "Tamil Nadu",
    "34": "Puducherry",
    "35": "Andaman and Nicobar Islands",
    "36": "Telangana",
    "37": "Andhra Pradesh",
    "38": "Ladakh",
    "97": "Other Territory",
}


def _gstr1_raw_data(row: dict[str, Any]) -> dict[str, Any]:
    raw_data = row.get("raw_data")
    if isinstance(raw_data, dict):
        return raw_data
    if not isinstance(raw_data, str) or not raw_data.strip():
        return {}
    try:
        parsed = json.loads(raw_data)
    except json.JSONDecodeError:
        return {}
    return parsed if isinstance(parsed, dict) else {}


def _gstr1_first_value(source: dict[str, Any], keys: tuple[str, ...]) -> Any:
    for key in keys:
        value = source.get(key)
        if value is not None and str(value).strip():
            return value
    return ""


def _gstr1_amount(value: Any) -> float:
    parsed = _einvoice_parse_number(value, 0)
    return float(parsed or 0)


def _gstr1_parse_date(value: Any) -> str | None:
    return _einvoice_parse_date_value(value)


def _gstr1_state_value_to_name(value: Any) -> str:
    text_value = str(value or "").strip()
    return GSTR1_STATE_CODE_TO_NAME.get(text_value) or text_value


def _gstr1_total_item_amounts(items: Any) -> dict[str, float]:
    totals = {"taxable": 0.0, "igst": 0.0, "cgst": 0.0, "sgst": 0.0, "cess": 0.0, "rate": 0.0}
    if not isinstance(items, list):
        return totals
    for item in items:
        if not isinstance(item, dict):
            continue
        details = item.get("itm_det") if isinstance(item.get("itm_det"), dict) else item
        totals["taxable"] += _gstr1_amount(details.get("txval") or details.get("ad_amt"))
        totals["igst"] += _gstr1_amount(details.get("iamt"))
        totals["cgst"] += _gstr1_amount(details.get("camt"))
        totals["sgst"] += _gstr1_amount(details.get("samt"))
        totals["cess"] += _gstr1_amount(details.get("csamt"))
        if details.get("rt") not in (None, ""):
            totals["rate"] = _gstr1_amount(details.get("rt"))
    return totals


def _gstr1_push_invoice_record(
    records: list[dict[str, Any]],
    *,
    invoice_type: str,
    filer_gstin: str,
    receiver_gstin: str = "",
    receiver_name: str = "",
    invoice: dict[str, Any] | None = None,
    place_of_supply: Any = "",
    reverse_charge: Any = "N",
    raw_data: dict[str, Any] | None = None,
    note_type: str | None = None,
) -> None:
    invoice = invoice or {}
    totals = _gstr1_total_item_amounts(invoice.get("itms") if isinstance(invoice.get("itms"), list) else [])
    records.append(
        {
            "invoice_type": invoice_type,
            "supplier_gstin": filer_gstin,
            "receiver_gstin": receiver_gstin,
            "receiver_name": receiver_name or receiver_gstin or "",
            "invoice_number": invoice.get("inum") or invoice.get("nt_num") or invoice.get("doc_num") or "",
            "invoice_date": _gstr1_parse_date(invoice.get("idt") or invoice.get("nt_dt") or invoice.get("doc_dt")),
            "invoice_value": _gstr1_amount(invoice.get("val")),
            "place_of_supply": _gstr1_state_value_to_name(place_of_supply or invoice.get("pos")),
            "reverse_charge": reverse_charge or invoice.get("rchrg") or "N",
            "taxable_value": totals["taxable"],
            "igst": totals["igst"],
            "cgst": totals["cgst"],
            "sgst": totals["sgst"],
            "cess": totals["cess"],
            "rate": totals["rate"],
            "note_type": note_type,
            "raw_data": raw_data or invoice,
        }
    )


def _gstr1_build_fingerprint(record: dict[str, Any]) -> str:
    return _create_import_fingerprint(
        [
            record.get("invoice_type"),
            record.get("receiver_gstin") or record.get("party_gstin") or "",
            record.get("invoice_number"),
            record.get("invoice_date") or "",
            record.get("taxable_value") or 0,
            record.get("igst") or 0,
            record.get("cgst") or 0,
            record.get("sgst") or 0,
            record.get("cess") or 0,
            record.get("invoice_value") or 0,
            record.get("place_of_supply") or "",
            record.get("note_type") or "",
            record.get("hsn_code") or "",
            record.get("description") or "",
            record.get("uqc") or "",
            record.get("quantity") or 0,
            record.get("nil_rated") or 0,
            record.get("exempted") or 0,
            record.get("non_gst") or 0,
        ]
    )


def _parse_gstr1_json(payload: dict[str, Any]) -> dict[str, Any]:
    records: list[dict[str, Any]] = []
    return_period = str(payload.get("fp") or "").strip()
    filer_gstin = str(payload.get("gstin") or "").strip()
    filing_date = _gstr1_parse_date(payload.get("fil_dt"))

    for party in payload.get("b2b") if isinstance(payload.get("b2b"), list) else []:
        if not isinstance(party, dict):
            continue
        receiver_gstin = str(party.get("ctin") or "")
        for invoice in party.get("inv") if isinstance(party.get("inv"), list) else []:
            if not isinstance(invoice, dict):
                continue
            totals = _gstr1_total_item_amounts(invoice.get("itms"))
            records.append(
                {
                    "invoice_type": "B2B",
                    "supplier_gstin": filer_gstin,
                    "receiver_gstin": receiver_gstin,
                    "receiver_name": receiver_gstin or "",
                    "invoice_number": invoice.get("inum") or "",
                    "invoice_date": _gstr1_parse_date(invoice.get("idt")),
                    "invoice_value": _gstr1_amount(invoice.get("val")),
                    "place_of_supply": _gstr1_state_value_to_name(invoice.get("pos")),
                    "reverse_charge": invoice.get("rchrg") or "N",
                    "taxable_value": totals["taxable"],
                    "igst": totals["igst"],
                    "cgst": totals["cgst"],
                    "sgst": totals["sgst"],
                    "cess": totals["cess"],
                    "rate": totals["rate"],
                    "raw_data": invoice,
                }
            )

    for item in payload.get("b2cs") if isinstance(payload.get("b2cs"), list) else []:
        if not isinstance(item, dict):
            continue
        records.append(
            {
                "invoice_type": "B2CS",
                "supplier_gstin": filer_gstin,
                "receiver_gstin": "",
                "receiver_name": "B2C Consumers",
                "invoice_number": "",
                "invoice_date": None,
                "invoice_value": 0,
                "place_of_supply": _gstr1_state_value_to_name(item.get("pos")),
                "reverse_charge": "N",
                "taxable_value": _gstr1_amount(item.get("txval")),
                "igst": _gstr1_amount(item.get("iamt")),
                "cgst": _gstr1_amount(item.get("camt")),
                "sgst": _gstr1_amount(item.get("samt")),
                "cess": _gstr1_amount(item.get("csamt")),
                "rate": _gstr1_amount(item.get("rt")),
                "raw_data": item,
            }
        )

    for state_row in payload.get("b2cl") if isinstance(payload.get("b2cl"), list) else []:
        if not isinstance(state_row, dict):
            continue
        for invoice in state_row.get("inv") if isinstance(state_row.get("inv"), list) else []:
            if not isinstance(invoice, dict):
                continue
            totals = _gstr1_total_item_amounts(invoice.get("itms"))
            records.append(
                {
                    "invoice_type": "B2CL",
                    "supplier_gstin": filer_gstin,
                    "receiver_gstin": "",
                    "receiver_name": "B2C Large Consumer",
                    "invoice_number": invoice.get("inum") or "",
                    "invoice_date": _gstr1_parse_date(invoice.get("idt")),
                    "invoice_value": _gstr1_amount(invoice.get("val")),
                    "place_of_supply": _gstr1_state_value_to_name(state_row.get("pos")),
                    "reverse_charge": "N",
                    "taxable_value": totals["taxable"],
                    "igst": totals["igst"],
                    "cgst": 0,
                    "sgst": 0,
                    "cess": totals["cess"],
                    "rate": totals["rate"],
                    "raw_data": invoice,
                }
            )

    for party in payload.get("cdnr") if isinstance(payload.get("cdnr"), list) else []:
        if not isinstance(party, dict):
            continue
        receiver_gstin = str(party.get("ctin") or "")
        for note in party.get("nt") if isinstance(party.get("nt"), list) else []:
            if not isinstance(note, dict):
                continue
            totals = _gstr1_total_item_amounts(note.get("itms"))
            note_is_credit = str(note.get("ntty") or "").upper() == "C"
            records.append(
                {
                    "invoice_type": "CDNR-C" if note_is_credit else "CDNR-D",
                    "supplier_gstin": filer_gstin,
                    "receiver_gstin": receiver_gstin,
                    "receiver_name": receiver_gstin or "",
                    "invoice_number": note.get("nt_num") or "",
                    "invoice_date": _gstr1_parse_date(note.get("nt_dt")),
                    "invoice_value": _gstr1_amount(note.get("val")),
                    "place_of_supply": _gstr1_state_value_to_name(note.get("pos")),
                    "reverse_charge": note.get("rchrg") or "N",
                    "taxable_value": totals["taxable"],
                    "igst": totals["igst"],
                    "cgst": totals["cgst"],
                    "sgst": totals["sgst"],
                    "cess": totals["cess"],
                    "rate": totals["rate"],
                    "note_type": "Credit Note" if note_is_credit else "Debit Note",
                    "raw_data": note,
                }
            )

    for note in payload.get("cdnur") if isinstance(payload.get("cdnur"), list) else []:
        if not isinstance(note, dict):
            continue
        totals = _gstr1_total_item_amounts(note.get("itms"))
        note_is_credit = str(note.get("ntty") or "").upper() == "C"
        records.append(
            {
                "invoice_type": "CDNUR-C" if note_is_credit else "CDNUR-D",
                "supplier_gstin": filer_gstin,
                "receiver_gstin": "",
                "receiver_name": "Unregistered",
                "invoice_number": note.get("nt_num") or "",
                "invoice_date": _gstr1_parse_date(note.get("nt_dt")),
                "invoice_value": _gstr1_amount(note.get("val")),
                "place_of_supply": _gstr1_state_value_to_name(note.get("pos")),
                "reverse_charge": "N",
                "taxable_value": totals["taxable"],
                "igst": totals["igst"],
                "cgst": 0,
                "sgst": 0,
                "cess": totals["cess"],
                "rate": totals["rate"],
                "note_type": "Credit Note" if note_is_credit else "Debit Note",
                "raw_data": note,
            }
        )

    for export_type in payload.get("exp") if isinstance(payload.get("exp"), list) else []:
        if not isinstance(export_type, dict):
            continue
        for invoice in export_type.get("inv") if isinstance(export_type.get("inv"), list) else []:
            if not isinstance(invoice, dict):
                continue
            totals = _gstr1_total_item_amounts(invoice.get("itms"))
            records.append(
                {
                    "invoice_type": "EXP",
                    "supplier_gstin": filer_gstin,
                    "receiver_gstin": "",
                    "receiver_name": "Export",
                    "invoice_number": invoice.get("inum") or "",
                    "invoice_date": _gstr1_parse_date(invoice.get("idt")),
                    "invoice_value": _gstr1_amount(invoice.get("val")),
                    "place_of_supply": "96-Foreign Country",
                    "reverse_charge": "N",
                    "taxable_value": totals["taxable"],
                    "igst": totals["igst"],
                    "cgst": 0,
                    "sgst": 0,
                    "cess": totals["cess"],
                    "rate": totals["rate"],
                    "raw_data": invoice,
                }
            )

    for party in payload.get("b2ba") if isinstance(payload.get("b2ba"), list) else []:
        if not isinstance(party, dict):
            continue
        receiver_gstin = str(party.get("ctin") or "")
        for invoice in party.get("inv") if isinstance(party.get("inv"), list) else []:
            if isinstance(invoice, dict):
                _gstr1_push_invoice_record(
                    records,
                    invoice_type="B2BA",
                    filer_gstin=filer_gstin,
                    receiver_gstin=receiver_gstin,
                    receiver_name=receiver_gstin,
                    invoice=invoice,
                    place_of_supply=invoice.get("pos"),
                    reverse_charge=invoice.get("rchrg"),
                )

    for state_row in payload.get("b2cla") if isinstance(payload.get("b2cla"), list) else []:
        if not isinstance(state_row, dict):
            continue
        for invoice in state_row.get("inv") if isinstance(state_row.get("inv"), list) else []:
            if isinstance(invoice, dict):
                _gstr1_push_invoice_record(
                    records,
                    invoice_type="B2CLA",
                    filer_gstin=filer_gstin,
                    receiver_name="B2C Large Consumer",
                    invoice=invoice,
                    place_of_supply=state_row.get("pos") or invoice.get("pos"),
                )

    for item in payload.get("b2csa") if isinstance(payload.get("b2csa"), list) else []:
        if not isinstance(item, dict):
            continue
        records.append(
            {
                "invoice_type": "B2CSA",
                "supplier_gstin": filer_gstin,
                "receiver_gstin": "",
                "receiver_name": "B2C Consumers",
                "invoice_number": "",
                "invoice_date": None,
                "invoice_value": _gstr1_amount(item.get("val")),
                "place_of_supply": _gstr1_state_value_to_name(item.get("pos")),
                "reverse_charge": "N",
                "taxable_value": _gstr1_amount(item.get("txval")),
                "igst": _gstr1_amount(item.get("iamt")),
                "cgst": _gstr1_amount(item.get("camt")),
                "sgst": _gstr1_amount(item.get("samt")),
                "cess": _gstr1_amount(item.get("csamt")),
                "rate": _gstr1_amount(item.get("rt")),
                "raw_data": item,
            }
        )

    for party in payload.get("cdnra") if isinstance(payload.get("cdnra"), list) else []:
        if not isinstance(party, dict):
            continue
        receiver_gstin = str(party.get("ctin") or "")
        for note in party.get("nt") if isinstance(party.get("nt"), list) else []:
            if not isinstance(note, dict):
                continue
            note_is_credit = str(note.get("ntty") or "").upper() == "C"
            _gstr1_push_invoice_record(
                records,
                invoice_type="CDNRA-C" if note_is_credit else "CDNRA-D",
                filer_gstin=filer_gstin,
                receiver_gstin=receiver_gstin,
                receiver_name=receiver_gstin,
                invoice=note,
                place_of_supply=note.get("pos"),
                reverse_charge=note.get("rchrg"),
                note_type="Credit Note" if note_is_credit else "Debit Note",
            )

    for note in payload.get("cdnura") if isinstance(payload.get("cdnura"), list) else []:
        if not isinstance(note, dict):
            continue
        note_is_credit = str(note.get("ntty") or "").upper() == "C"
        _gstr1_push_invoice_record(
            records,
            invoice_type="CDNURA-C" if note_is_credit else "CDNURA-D",
            filer_gstin=filer_gstin,
            receiver_name="Unregistered",
            invoice=note,
            place_of_supply=note.get("pos"),
            note_type="Credit Note" if note_is_credit else "Debit Note",
        )

    for export_type in payload.get("expa") if isinstance(payload.get("expa"), list) else []:
        if not isinstance(export_type, dict):
            continue
        for invoice in export_type.get("inv") if isinstance(export_type.get("inv"), list) else []:
            if isinstance(invoice, dict):
                _gstr1_push_invoice_record(
                    records,
                    invoice_type="EXP-A",
                    filer_gstin=filer_gstin,
                    receiver_name="Export",
                    invoice=invoice,
                    place_of_supply="96-Foreign Country",
                )

    for key, invoice_type in (("at", "AT"), ("ata", "AT"), ("txpd", "ATADJ"), ("txpda", "ATADJ"), ("atadj", "ATADJ")):
        if not isinstance(payload.get(key), list):
            continue
        for index, item in enumerate(payload[key], start=1):
            if not isinstance(item, dict):
                continue
            totals = (
                _gstr1_total_item_amounts(item.get("itms"))
                if item.get("itms")
                else {
                    "taxable": _gstr1_amount(item.get("ad_amt") or item.get("txval")),
                    "igst": _gstr1_amount(item.get("iamt")),
                    "cgst": _gstr1_amount(item.get("camt")),
                    "sgst": _gstr1_amount(item.get("samt")),
                    "cess": _gstr1_amount(item.get("csamt")),
                    "rate": _gstr1_amount(item.get("rt")),
                }
            )
            records.append(
                {
                    "invoice_type": invoice_type,
                    "supplier_gstin": filer_gstin,
                    "receiver_gstin": "",
                    "receiver_name": "Advance Tax" if invoice_type == "AT" else "Advance Adjustment",
                    "invoice_number": f"{invoice_type}-{key.upper()}-{index}",
                    "invoice_date": None,
                    "invoice_value": totals["taxable"] + totals["igst"] + totals["cgst"] + totals["sgst"] + totals["cess"],
                    "place_of_supply": _gstr1_state_value_to_name(item.get("pos")),
                    "reverse_charge": "N",
                    "taxable_value": totals["taxable"],
                    "igst": totals["igst"],
                    "cgst": totals["cgst"],
                    "sgst": totals["sgst"],
                    "cess": totals["cess"],
                    "rate": totals["rate"],
                    "raw_data": item,
                }
            )

    nil_payload = payload.get("nil")
    nil_rows = nil_payload.get("inv") if isinstance(nil_payload, dict) and isinstance(nil_payload.get("inv"), list) else nil_payload
    for index, item in enumerate(nil_rows if isinstance(nil_rows, list) else [], start=1):
        if not isinstance(item, dict):
            continue
        nil_rated = _gstr1_amount(item.get("nil_amt") or item.get("nil_rated"))
        exempted = _gstr1_amount(item.get("expt_amt") or item.get("exempted"))
        non_gst = _gstr1_amount(item.get("ngsup_amt") or item.get("non_gst"))
        records.append(
            {
                "invoice_type": "NIL",
                "supplier_gstin": filer_gstin,
                "receiver_gstin": "",
                "receiver_name": "Nil/Exempt Supplies",
                "invoice_number": f"NIL-{index}",
                "invoice_date": None,
                "invoice_value": nil_rated + exempted + non_gst,
                "place_of_supply": _gstr1_state_value_to_name(item.get("pos")),
                "reverse_charge": "N",
                "taxable_value": nil_rated + exempted + non_gst,
                "igst": 0,
                "cgst": 0,
                "sgst": 0,
                "cess": 0,
                "rate": 0,
                "description": item.get("sply_ty") or "Nil/Exempt/Non-GST supplies",
                "nil_rated": nil_rated,
                "exempted": exempted,
                "non_gst": non_gst,
                "raw_data": item,
            }
        )

    hsn_payload = payload.get("hsn")
    hsn_rows = hsn_payload.get("data") if isinstance(hsn_payload, dict) and isinstance(hsn_payload.get("data"), list) else hsn_payload
    for index, item in enumerate(hsn_rows if isinstance(hsn_rows, list) else [], start=1):
        if not isinstance(item, dict):
            continue
        taxable = _gstr1_amount(item.get("txval"))
        igst = _gstr1_amount(item.get("iamt"))
        cgst = _gstr1_amount(item.get("camt"))
        sgst = _gstr1_amount(item.get("samt"))
        cess = _gstr1_amount(item.get("csamt"))
        hsn_code = item.get("hsn_sc") or item.get("hsn") or item.get("hsn_code") or ""
        records.append(
            {
                "invoice_type": "HSN",
                "supplier_gstin": filer_gstin,
                "receiver_gstin": "",
                "receiver_name": "HSN Summary",
                "invoice_number": f"HSN-{hsn_code or index}",
                "invoice_date": None,
                "invoice_value": _gstr1_amount(item.get("val")) or taxable + igst + cgst + sgst + cess,
                "place_of_supply": "",
                "reverse_charge": "N",
                "taxable_value": taxable,
                "igst": igst,
                "cgst": cgst,
                "sgst": sgst,
                "cess": cess,
                "rate": _gstr1_amount(item.get("rt")),
                "hsn_code": hsn_code,
                "description": item.get("desc") or item.get("description") or "",
                "uqc": item.get("uqc") or "",
                "quantity": _gstr1_amount(item.get("qty") or item.get("quantity")),
                "raw_data": item,
            }
        )

    return {"records": records, "returnPeriod": return_period, "filerGstin": filer_gstin, "filingDate": filing_date}


def _gstr1_row_value(row: dict[str, Any], aliases: tuple[str, ...], fallback: Any = "") -> Any:
    for alias in aliases:
        value = row.get(alias)
        if value is not None and str(value).strip():
            return value
    normalized_lookup = {_einvoice_normalize_header_key(key): value for key, value in row.items()}
    for alias in aliases:
        value = normalized_lookup.get(_einvoice_normalize_header_key(alias))
        if value is not None and str(value).strip():
            return value
    return fallback


def _gstr1_rows_to_dicts(rows: list[list[Any]]) -> list[dict[str, Any]]:
    header_index = next((index for index, row in enumerate(rows) if any(str(cell or "").strip() for cell in row)), None)
    if header_index is None:
        return []
    headers = [str(cell or "").strip() for cell in rows[header_index]]
    dict_rows: list[dict[str, Any]] = []
    for values in rows[header_index + 1 :]:
        row: dict[str, Any] = {}
        for index, header in enumerate(headers):
            if header:
                row[header] = values[index] if index < len(values) else ""
        if any(str(value or "").strip() for value in row.values()):
            dict_rows.append(row)
    return dict_rows


def _gstr1_find_sheet(sheets: dict[str, list[dict[str, Any]]], names: tuple[str, ...]) -> list[dict[str, Any]]:
    for name in names:
        if name in sheets:
            return sheets[name]
    targets = {_einvoice_normalize_header_key(name) for name in names}
    for name, rows in sheets.items():
        if _einvoice_normalize_header_key(name) in targets:
            return rows
    return []


def _gstr1_normalize_b2b(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [
        {
            "receiver_gstin": _gstr1_row_value(row, ("GSTIN/UIN of Recipient", "GSTIN", "gstin")),
            "receiver_name": _gstr1_row_value(
                row,
                ("Receiver Name", "Trade/Legal Name", "Party Name", "GSTIN/UIN of Recipient", "GSTIN", "gstin"),
            ),
            "invoice_number": _gstr1_row_value(row, ("Invoice Number", "Invoice No", "Inv No")),
            "invoice_date": _gstr1_parse_date(_gstr1_row_value(row, ("Invoice Date", "Inv Date"))),
            "invoice_value": _gstr1_amount(_gstr1_row_value(row, ("Invoice Value", "Total Value"))),
            "place_of_supply": _gstr1_row_value(row, ("Place Of Supply", "POS")),
            "reverse_charge": _gstr1_row_value(row, ("Reverse Charge", "RC"), "N"),
            "taxable_value": _gstr1_amount(_gstr1_row_value(row, ("Taxable Value",))),
            "igst": _gstr1_amount(_gstr1_row_value(row, ("Integrated Tax", "IGST"))),
            "cgst": _gstr1_amount(_gstr1_row_value(row, ("Central Tax", "CGST"))),
            "sgst": _gstr1_amount(_gstr1_row_value(row, ("State/UT Tax", "SGST"))),
            "cess": _gstr1_amount(_gstr1_row_value(row, ("Cess",))),
            "rate": _gstr1_amount(_gstr1_row_value(row, ("Rate", "Tax Rate"))),
            "invoice_type": "B2B",
        }
        for row in rows
    ]


def _gstr1_normalize_b2c(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [
        {
            "place_of_supply": _gstr1_row_value(row, ("Place Of Supply", "POS")),
            "taxable_value": _gstr1_amount(_gstr1_row_value(row, ("Taxable Value",))),
            "igst": _gstr1_amount(_gstr1_row_value(row, ("Integrated Tax", "IGST"))),
            "cgst": _gstr1_amount(_gstr1_row_value(row, ("Central Tax", "CGST"))),
            "sgst": _gstr1_amount(_gstr1_row_value(row, ("State/UT Tax", "SGST"))),
            "cess": _gstr1_amount(_gstr1_row_value(row, ("Cess",))),
            "rate": _gstr1_amount(_gstr1_row_value(row, ("Rate", "Tax Rate"))),
            "invoice_type": "B2C",
        }
        for row in rows
    ]


def _gstr1_normalize_cdnr(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    records: list[dict[str, Any]] = []
    for row in rows:
        note_type_raw = str(_gstr1_row_value(row, ("Note Type",))).strip()
        note_type_upper = note_type_raw.upper()
        is_credit = note_type_upper in {"C", "CR", "CREDIT", "CREDIT NOTE"}
        records.append(
            {
                "receiver_gstin": _gstr1_row_value(row, ("GSTIN/UIN of Recipient", "GSTIN")),
                "receiver_name": _gstr1_row_value(row, ("Receiver Name", "GSTIN/UIN of Recipient", "GSTIN")),
                "invoice_number": _gstr1_row_value(row, ("Note Number", "Credit/Debit Note No")),
                "invoice_date": _gstr1_parse_date(_gstr1_row_value(row, ("Note Date",))),
                "invoice_value": _gstr1_amount(_gstr1_row_value(row, ("Note Value",))),
                "place_of_supply": _gstr1_row_value(row, ("Place Of Supply",)),
                "taxable_value": _gstr1_amount(_gstr1_row_value(row, ("Taxable Value",))),
                "igst": _gstr1_amount(_gstr1_row_value(row, ("Integrated Tax", "IGST"))),
                "cgst": _gstr1_amount(_gstr1_row_value(row, ("Central Tax", "CGST"))),
                "sgst": _gstr1_amount(_gstr1_row_value(row, ("State/UT Tax", "SGST"))),
                "cess": _gstr1_amount(_gstr1_row_value(row, ("Cess",))),
                "invoice_type": "CDNR-C" if is_credit else "CDNR-D",
                "note_type": "Credit Note" if is_credit else ("Debit Note" if note_type_upper in {"D", "DR", "DEBIT", "DEBIT NOTE"} else note_type_raw),
            }
        )
    return records


def _gstr1_normalize_hsn(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    records: list[dict[str, Any]] = []
    for index, row in enumerate(rows, start=1):
        taxable = _gstr1_amount(_gstr1_row_value(row, ("Taxable Value", "Taxable value", "Total Taxable Value")))
        igst = _gstr1_amount(_gstr1_row_value(row, ("Integrated Tax", "IGST")))
        cgst = _gstr1_amount(_gstr1_row_value(row, ("Central Tax", "CGST")))
        sgst = _gstr1_amount(_gstr1_row_value(row, ("State/UT Tax", "SGST")))
        cess = _gstr1_amount(_gstr1_row_value(row, ("Cess",)))
        hsn_code = _gstr1_row_value(row, ("HSN Code", "HSN", "HSN/SAC", "HSN/SAC Code"))
        records.append(
            {
                "invoice_type": "HSN",
                "receiver_name": "HSN Summary",
                "invoice_number": f"HSN-{hsn_code or index}",
                "taxable_value": taxable,
                "igst": igst,
                "cgst": cgst,
                "sgst": sgst,
                "cess": cess,
                "invoice_value": _gstr1_amount(_gstr1_row_value(row, ("Total Value", "Invoice Value"))) or taxable + igst + cgst + sgst + cess,
                "rate": _gstr1_amount(_gstr1_row_value(row, ("Rate", "Tax Rate"))),
                "hsn_code": hsn_code,
                "description": _gstr1_row_value(row, ("Description", "Goods Description", "Item Description")),
                "uqc": _gstr1_row_value(row, ("UQC", "Unit")),
                "quantity": _gstr1_amount(_gstr1_row_value(row, ("Quantity", "Qty"))),
            }
        )
    return records


def _gstr1_normalize_nil(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    records: list[dict[str, Any]] = []
    for index, row in enumerate(rows, start=1):
        nil_rated = _gstr1_amount(_gstr1_row_value(row, ("Nil Rated Supplies", "Nil Rated", "Nil Amount")))
        exempted = _gstr1_amount(_gstr1_row_value(row, ("Exempted", "Exempted Supplies", "Exempted Amount")))
        non_gst = _gstr1_amount(_gstr1_row_value(row, ("Non-GST", "Non GST", "Non-GST Supplies")))
        records.append(
            {
                "invoice_type": "NIL",
                "receiver_name": "Nil/Exempt Supplies",
                "invoice_number": f"NIL-{index}",
                "taxable_value": nil_rated + exempted + non_gst,
                "invoice_value": nil_rated + exempted + non_gst,
                "description": _gstr1_row_value(row, ("Description", "Supply Type"), "Nil/Exempt/Non-GST supplies"),
                "nil_rated": nil_rated,
                "exempted": exempted,
                "non_gst": non_gst,
            }
        )
    return records


def _gstr1_normalize_at(rows: list[dict[str, Any]], invoice_type: str = "AT") -> list[dict[str, Any]]:
    records: list[dict[str, Any]] = []
    for index, row in enumerate(rows, start=1):
        taxable = _gstr1_amount(_gstr1_row_value(row, ("Advance Amount", "Gross Advance Received", "Taxable Value")))
        igst = _gstr1_amount(_gstr1_row_value(row, ("Integrated Tax", "IGST")))
        cgst = _gstr1_amount(_gstr1_row_value(row, ("Central Tax", "CGST")))
        sgst = _gstr1_amount(_gstr1_row_value(row, ("State/UT Tax", "SGST")))
        cess = _gstr1_amount(_gstr1_row_value(row, ("Cess",)))
        records.append(
            {
                "invoice_type": invoice_type,
                "receiver_name": "Advance Tax" if invoice_type == "AT" else "Advance Adjustment",
                "invoice_number": f"{invoice_type}-{index}",
                "place_of_supply": _gstr1_row_value(row, ("Place Of Supply", "POS")),
                "taxable_value": taxable,
                "igst": igst,
                "cgst": cgst,
                "sgst": sgst,
                "cess": cess,
                "invoice_value": taxable + igst + cgst + sgst + cess,
                "rate": _gstr1_amount(_gstr1_row_value(row, ("Rate", "Tax Rate"))),
            }
        )
    return records


def _parse_gstr1_workbook(content: bytes, filename: str) -> list[dict[str, Any]]:
    sheets = {name: _gstr1_rows_to_dicts(rows) for name, rows in _einvoice_load_sheets(content, filename).items()}
    b2b_rows = _gstr1_find_sheet(sheets, ("B2B", "b2b", "B2B Invoices"))
    b2c_rows = _gstr1_find_sheet(sheets, ("B2C", "b2c", "B2CL", "B2CS"))
    cdnr_rows = _gstr1_find_sheet(sheets, ("CDNR", "cdnr", "Credit/Debit Notes"))
    hsn_rows = _gstr1_find_sheet(sheets, ("HSN", "hsn", "HSN Summary"))
    nil_rows = _gstr1_find_sheet(sheets, ("NIL", "Nil Rated", "Nil Rated Supplies"))
    at_rows = _gstr1_find_sheet(sheets, ("AT", "Advance Tax", "Advances"))
    atadj_rows = _gstr1_find_sheet(sheets, ("ATADJ", "TXPD", "Advance Adjustment"))
    return [
        *_gstr1_normalize_b2b(b2b_rows),
        *_gstr1_normalize_b2c(b2c_rows),
        *_gstr1_normalize_cdnr(cdnr_rows),
        *_gstr1_normalize_hsn(hsn_rows),
        *_gstr1_normalize_nil(nil_rows),
        *_gstr1_normalize_at(at_rows, "AT"),
        *_gstr1_normalize_at(atadj_rows, "ATADJ"),
    ]


def _insert_gstr1_record(
    db: Session,
    *,
    client_id: int,
    financial_year_id: int,
    return_period: str,
    record: dict[str, Any],
    filing_date: str | None = None,
    gstin_id: int | None = None,
) -> dict[str, Any] | None:
    fingerprint = _gstr1_build_fingerprint(record)
    row = db.execute(
        text(
            """
            INSERT INTO gstr1_data (
                client_id, financial_year_id, return_period, invoice_type,
                receiver_gstin, receiver_name, invoice_number, invoice_date,
                invoice_value, place_of_supply, reverse_charge, taxable_value,
                igst, cgst, sgst, cess, rate, filing_date, arn, raw_data, gstin_id, fingerprint,
                note_type, hsn_code, description, uqc, quantity, nil_rated, exempted, non_gst
            ) VALUES (
                :client_id, :financial_year_id, :return_period, :invoice_type,
                :receiver_gstin, :receiver_name, :invoice_number, :invoice_date,
                :invoice_value, :place_of_supply, :reverse_charge, :taxable_value,
                :igst, :cgst, :sgst, :cess, :rate, :filing_date, :arn, CAST(:raw_data AS jsonb), :gstin_id, :fingerprint,
                :note_type, :hsn_code, :description, :uqc, :quantity, :nil_rated, :exempted, :non_gst
            )
            ON CONFLICT (client_id, financial_year_id, return_period, fingerprint)
            WHERE fingerprint IS NOT NULL
            DO NOTHING
            RETURNING id
            """
        ),
        {
            "client_id": client_id,
            "financial_year_id": financial_year_id,
            "return_period": return_period,
            "invoice_type": record.get("invoice_type") or None,
            "receiver_gstin": record.get("receiver_gstin") or record.get("party_gstin") or None,
            "receiver_name": record.get("receiver_name") or None,
            "invoice_number": record.get("invoice_number") or None,
            "invoice_date": record.get("invoice_date") or None,
            "invoice_value": record.get("invoice_value") or 0,
            "place_of_supply": record.get("place_of_supply") or None,
            "reverse_charge": record.get("reverse_charge") or "N",
            "taxable_value": record.get("taxable_value") or 0,
            "igst": record.get("igst") or 0,
            "cgst": record.get("cgst") or 0,
            "sgst": record.get("sgst") or 0,
            "cess": record.get("cess") or 0,
            "rate": record.get("rate") or 0,
            "filing_date": filing_date or record.get("filing_date") or None,
            "arn": record.get("arn") or None,
            "raw_data": json.dumps(_einvoice_json_safe(record.get("raw_data") or record), separators=(",", ":")),
            "gstin_id": gstin_id,
            "fingerprint": fingerprint,
            "note_type": record.get("note_type") or None,
            "hsn_code": record.get("hsn_code") or None,
            "description": record.get("description") or None,
            "uqc": record.get("uqc") or None,
            "quantity": record.get("quantity") or 0,
            "nil_rated": record.get("nil_rated") or 0,
            "exempted": record.get("exempted") or 0,
            "non_gst": record.get("non_gst") or 0,
        },
    ).mappings().first()
    return _sql_row_dict(row) if row else None


def _gstr1_type(value: Any) -> str:
    return re.sub(r"\s+", "", str(value or "").upper()).strip()


def _gstr1_doc_number(value: Any) -> str:
    return re.sub(r"[^A-Z0-9]", "", str(value or "").upper().strip())


def _gstr1_period_sort(value: Any) -> int:
    match = re.match(r"^(\d{2})(\d{4})$", str(value or ""))
    return int(f"{match.group(2)}{match.group(1)}") if match else 0


def _gstr1_date_sort(value: Any) -> int:
    normalized = _normalize_gst_date(value)
    if not normalized:
        return 0
    try:
        return date.fromisoformat(normalized[:10]).toordinal()
    except ValueError:
        return 0


def _gstr1_sort_key(row: dict[str, Any]) -> tuple[int, int, int, int]:
    return (
        _gstr1_period_sort(row.get("return_period")),
        _gstr1_date_sort(row.get("filing_date") or row.get("invoice_date") or row.get("created_at")),
        _gstr1_date_sort(row.get("created_at")),
        int(row.get("id") or 0),
    )


def _gstr1_base_type(row: dict[str, Any]) -> str:
    row_type = _gstr1_type(row.get("invoice_type"))
    if row_type == "B2BA":
        return "B2B"
    if row_type == "B2CLA":
        return "B2CL"
    if row_type == "B2CSA":
        return "B2CS"
    if row_type in {"EXP-A", "EXPA"}:
        return "EXP"
    if row_type.startswith("CDNRA"):
        if "-D" in row_type:
            return "CDNR-D"
        if "-C" in row_type:
            return "CDNR-C"
        return "CDNR-D" if "DEBIT" in _gstr1_type(row.get("note_type")) else "CDNR-C"
    if row_type.startswith("CDNURA"):
        if "-D" in row_type:
            return "CDNUR-D"
        if "-C" in row_type:
            return "CDNUR-C"
        return "CDNUR-D" if "DEBIT" in _gstr1_type(row.get("note_type")) else "CDNUR-C"
    return row_type


def _gstr1_is_amendment(row: dict[str, Any]) -> bool:
    row_type = _gstr1_type(row.get("invoice_type"))
    if row_type in GSTR1_AMENDMENT_TYPES:
        return True
    if row_type.endswith("A") and any(row_type.startswith(prefix) for prefix in ("B2B", "B2CL", "B2CS", "EXP")):
        return True
    raw_data = _gstr1_raw_data(row)
    return bool(_gstr1_first_value(raw_data, GSTR1_ORIGINAL_NUMBER_KEYS) or _gstr1_first_value(raw_data, GSTR1_ORIGINAL_DATE_KEYS))


def _gstr1_party_key(row: dict[str, Any]) -> str:
    return _clean_text(row.get("receiver_gstin") or row.get("party_gstin") or row.get("supplier_gstin"), uppercase=True)


def _gstr1_original_reference(row: dict[str, Any]) -> dict[str, str]:
    raw_data = _gstr1_raw_data(row)
    number = (
        _gstr1_first_value(raw_data, GSTR1_ORIGINAL_NUMBER_KEYS)
        or row.get("original_invoice_number")
        or row.get("invoice_number")
        or ""
    )
    raw_date = (
        _gstr1_first_value(raw_data, GSTR1_ORIGINAL_DATE_KEYS)
        or row.get("original_invoice_date")
        or row.get("invoice_date")
    )
    return {"number": str(number or ""), "date": _normalize_gst_date(raw_date) or ""}


def _gstr1_current_reference(row: dict[str, Any]) -> dict[str, str]:
    raw_data = _gstr1_raw_data(row)
    number = row.get("invoice_number") or _gstr1_first_value(raw_data, GSTR1_CURRENT_NUMBER_KEYS) or ""
    raw_date = row.get("invoice_date") or _gstr1_first_value(raw_data, GSTR1_CURRENT_DATE_KEYS)
    return {"number": str(number or ""), "date": _normalize_gst_date(raw_date) or ""}


def _gstr1_group_key(row: dict[str, Any], reference: dict[str, str]) -> str | None:
    number = _gstr1_doc_number(reference.get("number"))
    if not number:
        return None
    return "|".join([_gstr1_base_type(row), _gstr1_party_key(row), number, reference.get("date") or ""])


def _gstr1_compact_transaction(row: dict[str, Any] | None, version_type: str = "") -> dict[str, Any] | None:
    if not row:
        return None
    payload = {
        "id": row.get("id"),
        "invoice_type": row.get("invoice_type"),
        "note_type": row.get("note_type"),
        "return_period": row.get("return_period"),
        "invoice_number": row.get("invoice_number"),
        "invoice_date": row.get("invoice_date"),
        "original_invoice_number": row.get("original_invoice_number"),
        "original_invoice_date": row.get("original_invoice_date"),
        "receiver_gstin": row.get("receiver_gstin") or row.get("party_gstin") or "",
        "receiver_name": row.get("receiver_name") or "",
        "place_of_supply": row.get("place_of_supply"),
        "taxable_value": row.get("taxable_value") or 0,
        "igst": row.get("igst") or 0,
        "cgst": row.get("cgst") or 0,
        "sgst": row.get("sgst") or 0,
        "cess": row.get("cess") or 0,
        "invoice_value": row.get("invoice_value") or 0,
    }
    if version_type:
        payload["version_type"] = version_type
    return payload


def _gstr1_decorate_amendment(
    row: dict[str, Any] | None,
    original: dict[str, Any] | None,
    amendments: list[dict[str, Any]],
) -> dict[str, Any]:
    sorted_amendments = sorted(amendments, key=_gstr1_sort_key)
    latest = row or sorted_amendments[-1]
    original_ref = _gstr1_original_reference(latest)
    original_snapshot = _gstr1_compact_transaction(original, "original")
    history: list[dict[str, Any]] = []
    if original_snapshot:
        history.append(original_snapshot)
    for index, amendment in enumerate(sorted_amendments, start=1):
        compact = _gstr1_compact_transaction(amendment, "amendment") or {}
        amendment_ref = _gstr1_original_reference(amendment)
        compact.update(
            {
                "amendment_sequence": index,
                "original_invoice_number": amendment_ref.get("number") or original_ref.get("number"),
                "original_invoice_date": amendment_ref.get("date") or original_ref.get("date"),
            }
        )
        history.append(compact)
    payload = dict(latest)
    payload.update(
        {
            "is_amended": True,
            "is_amendment_record": True,
            "amendment_count": len(sorted_amendments),
            "original_invoice_number": original_ref.get("number") or (original or {}).get("invoice_number") or "",
            "original_invoice_date": original_ref.get("date") or _normalize_gst_date((original or {}).get("invoice_date")),
            "original_transaction": original_snapshot,
            "amendment_history": history,
            "superseded_gstr1_ids": [
                *(([original["id"]] if original and original.get("id") else [])),
                *[amendment["id"] for amendment in sorted_amendments if amendment.get("id")],
            ],
        }
    )
    return payload


def _build_effective_gstr1_rows(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    groups: dict[str, dict[str, list[dict[str, Any]]]] = {}
    passthrough: list[dict[str, Any]] = []
    for row in rows:
        if _gstr1_is_amendment(row):
            key = _gstr1_group_key(row, _gstr1_original_reference(row))
            if not key:
                passthrough.append(_gstr1_decorate_amendment(row, None, [row]))
                continue
            groups.setdefault(key, {"originals": [], "amendments": []})["amendments"].append(row)
            continue
        key = _gstr1_group_key(row, _gstr1_current_reference(row))
        if not key:
            passthrough.append(row)
            continue
        groups.setdefault(key, {"originals": [], "amendments": []})["originals"].append(row)

    effective = list(passthrough)
    for group in groups.values():
        if not group["amendments"]:
            effective.extend(group["originals"])
            continue
        original = sorted(group["originals"], key=_gstr1_sort_key)[0] if group["originals"] else None
        latest = sorted(group["amendments"], key=_gstr1_sort_key)[-1]
        effective.append(_gstr1_decorate_amendment(latest, original, group["amendments"]))
    return sorted(effective, key=_gstr1_sort_key, reverse=True)


def _gstr1_has_date_in_range(row: dict[str, Any], start_date: str | None, end_date: str | None) -> bool:
    if not start_date and not end_date:
        return True
    candidates = [
        row.get("invoice_date"),
        row.get("original_invoice_date"),
        (row.get("original_transaction") or {}).get("invoice_date") if isinstance(row.get("original_transaction"), dict) else None,
    ]
    for candidate in [value for value in candidates if value]:
        normalized = _normalize_gst_date(candidate)
        if not normalized:
            continue
        if start_date and normalized < (_normalize_gst_date(start_date) or start_date):
            continue
        if end_date and normalized > (_normalize_gst_date(end_date) or end_date):
            continue
        return True
    return False


def _gstr1_matches_return_period(row: dict[str, Any], return_period: str | None) -> bool:
    if not return_period:
        return True
    if row.get("return_period") == return_period:
        return True
    original_transaction = row.get("original_transaction") if isinstance(row.get("original_transaction"), dict) else {}
    if original_transaction.get("return_period") == return_period:
        return True
    history = row.get("amendment_history")
    return isinstance(history, list) and any(isinstance(item, dict) and item.get("return_period") == return_period for item in history)


def _filter_effective_gstr1_rows(
    rows: list[dict[str, Any]],
    *,
    return_period: str | None,
    start_date: str | None,
    end_date: str | None,
) -> list[dict[str, Any]]:
    return [
        row
        for row in rows
        if _gstr1_matches_return_period(row, return_period) and _gstr1_has_date_in_range(row, start_date, end_date)
    ]


def _number_value(value: Any) -> float:
    try:
        return float(value or 0)
    except (TypeError, ValueError):
        return 0.0


def _gstr1_note_signal(row: dict[str, Any]) -> str:
    return " ".join(
        str(row.get(key) or "").lower()
        for key in ("note_type", "document_type", "invoice_type", "vch_type", "voucher_reference", "invoice_number")
    )


def _gstr1_has_debit_note_signal(row: dict[str, Any]) -> bool:
    return bool(re.search(r"\b(debit|dr[ ._-]?note|dn|dbn|cdnr-d|cdnur-d|cdnra-d|cdnura-d)\b", _gstr1_note_signal(row)))


def _gstr1_has_credit_note_signal(row: dict[str, Any]) -> bool:
    if _gstr1_has_debit_note_signal(row):
        return False
    return bool(
        re.search(r"\b(credit|cr[ ._-]?note|cn|crn|cdnr-c|cdnur-c|cdnra-c|cdnura-c)\b", _gstr1_note_signal(row))
        or _number_value(row.get("taxable_value")) < 0
        or _number_value(row.get("invoice_value")) < 0
    )


def _gstr1_signed_amount(row: dict[str, Any], field_name: str) -> float:
    value = _number_value(row.get(field_name))
    if _gstr1_has_debit_note_signal(row):
        return abs(value)
    if _gstr1_has_credit_note_signal(row):
        return -abs(value)
    return value


def _summarize_gstr1_rows(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    summary: dict[str, dict[str, Any]] = {}
    for row in rows:
        invoice_type = str(row.get("invoice_type") or "UNKNOWN")
        bucket = summary.setdefault(
            invoice_type,
            {
                "invoice_type": invoice_type,
                "count": 0,
                "total_taxable": 0,
                "total_igst": 0,
                "total_cgst": 0,
                "total_sgst": 0,
                "total_cess": 0,
            },
        )
        bucket["count"] += 1
        bucket["total_taxable"] += _gstr1_signed_amount(row, "taxable_value")
        bucket["total_igst"] += _gstr1_signed_amount(row, "igst")
        bucket["total_cgst"] += _gstr1_signed_amount(row, "cgst")
        bucket["total_sgst"] += _gstr1_signed_amount(row, "sgst")
        bucket["total_cess"] += _gstr1_signed_amount(row, "cess")
    return list(summary.values())


GSTR2B_PERIOD_DATE_EXPR = "COALESCE(invoice_date, to_date(return_period, 'MMYYYY'))"
GSTR2B_STATE_CODE_TO_NAME = {
    "01": "Jammu & Kashmir",
    "02": "Himachal Pradesh",
    "03": "Punjab",
    "04": "Chandigarh",
    "05": "Uttarakhand",
    "06": "Haryana",
    "07": "Delhi",
    "08": "Rajasthan",
    "09": "Uttar Pradesh",
    "10": "Bihar",
    "11": "Sikkim",
    "12": "Arunachal Pradesh",
    "13": "Nagaland",
    "14": "Manipur",
    "15": "Mizoram",
    "16": "Tripura",
    "17": "Meghalaya",
    "18": "Assam",
    "19": "West Bengal",
    "20": "Jharkhand",
    "21": "Odisha",
    "22": "Chhattisgarh",
    "23": "Madhya Pradesh",
    "24": "Gujarat",
    "26": "Dadra & Nagar Haveli and Daman & Diu",
    "27": "Maharashtra",
    "28": "Andhra Pradesh (Old)",
    "29": "Karnataka",
    "30": "Goa",
    "31": "Lakshadweep",
    "32": "Kerala",
    "33": "Tamil Nadu",
    "34": "Puducherry",
    "35": "Andaman & Nicobar",
    "36": "Telangana",
    "37": "Andhra Pradesh",
    "38": "Ladakh",
    "97": "Other Territory",
}


def _gstr2b_build_fingerprint(record: dict[str, Any]) -> str:
    return _create_import_fingerprint(
        [
            record.get("document_type"),
            record.get("supplier_gstin"),
            record.get("invoice_number"),
            record.get("invoice_date") or "",
            record.get("taxable_value") or 0,
            record.get("igst") or 0,
            record.get("cgst") or 0,
            record.get("sgst") or 0,
            record.get("cess") or 0,
            record.get("invoice_value") or 0,
            record.get("note_number") or "",
        ]
    )


def _gstr2b_float(value: Any) -> float:
    parsed = _einvoice_parse_number(value, 0)
    return float(parsed or 0)


def _gstr2b_resolve_ims_status(source: Any) -> str | None:
    if not isinstance(source, dict):
        return None
    for key in ("imsStatus", "ims_status", "imsstatus", "imsSts", "ims_sts", "actionStatus", "action_status", "action"):
        value = str(source.get(key) or "").strip()
        if value:
            return value
    return None


def _gstr2b_parse_json(payload: dict[str, Any]) -> dict[str, Any]:
    records: list[dict[str, Any]] = []
    data = payload.get("data") if isinstance(payload.get("data"), dict) else payload
    return_period = str(data.get("rtnprd") or "").strip()
    gstin = str(data.get("gstin") or "").strip()
    generated_date = _einvoice_parse_date_value(data.get("gendt"))

    def place_of_supply(value: Any) -> str:
        text_value = str(value or "").strip()
        return GSTR2B_STATE_CODE_TO_NAME.get(text_value) or text_value

    def process_b2b_invoices(suppliers: Any, document_type: str, is_rejected: bool = False) -> None:
        if not isinstance(suppliers, list):
            return
        for supplier in suppliers:
            if not isinstance(supplier, dict):
                continue
            supplier_gstin = str(supplier.get("ctin") or "")
            trade_name = str(supplier.get("trdnm") or "")
            supplier_filing_period = str(supplier.get("supprd") or "")
            supplier_filing_date = _einvoice_parse_date_value(supplier.get("supfildt"))
            invoices = supplier.get("inv") if isinstance(supplier.get("inv"), list) else []
            for invoice in invoices:
                if not isinstance(invoice, dict):
                    continue
                records.append(
                    {
                        "document_type": document_type,
                        "is_rejected": is_rejected,
                        "supplier_gstin": supplier_gstin,
                        "trade_name": trade_name,
                        "supplier_name": trade_name,
                        "supplier_filing_period": supplier_filing_period,
                        "supplier_filing_date": supplier_filing_date,
                        "invoice_number": invoice.get("inum") or "",
                        "invoice_date": _einvoice_parse_date_value(invoice.get("dt")),
                        "invoice_value": _gstr2b_float(invoice.get("val")),
                        "place_of_supply": place_of_supply(invoice.get("pos")),
                        "reverse_charge": invoice.get("rev") or "N",
                        "taxable_value": _gstr2b_float(invoice.get("txval")),
                        "igst": _gstr2b_float(invoice.get("igst")),
                        "cgst": _gstr2b_float(invoice.get("cgst")),
                        "sgst": _gstr2b_float(invoice.get("sgst")),
                        "cess": _gstr2b_float(invoice.get("cess")),
                        "itc_availability": invoice.get("itcavl") or "Y",
                        "reason": invoice.get("rsn") or "",
                        "irn": invoice.get("irn") or None,
                        "irn_date": _einvoice_parse_date_value(invoice.get("irngendate")),
                        "source_type": invoice.get("srctyp") or "GSTR-1",
                        "ims_status": _gstr2b_resolve_ims_status(invoice),
                        "raw_data": invoice,
                    }
                )

    def process_cdnr(suppliers: Any, document_type: str, is_rejected: bool = False) -> None:
        if not isinstance(suppliers, list):
            return
        for supplier in suppliers:
            if not isinstance(supplier, dict):
                continue
            supplier_gstin = str(supplier.get("ctin") or "")
            trade_name = str(supplier.get("trdnm") or "")
            supplier_filing_period = str(supplier.get("supprd") or "")
            supplier_filing_date = _einvoice_parse_date_value(supplier.get("supfildt"))
            notes = supplier.get("nt") if isinstance(supplier.get("nt"), list) else []
            for note in notes:
                if not isinstance(note, dict):
                    continue
                note_number = note.get("nt_num") or note.get("ntnum") or ""
                note_date = _einvoice_parse_date_value(note.get("nt_dt") or note.get("ntdt"))
                records.append(
                    {
                        "document_type": document_type,
                        "is_rejected": is_rejected,
                        "supplier_gstin": supplier_gstin,
                        "trade_name": trade_name,
                        "supplier_name": trade_name,
                        "supplier_filing_period": supplier_filing_period,
                        "supplier_filing_date": supplier_filing_date,
                        "note_type": note.get("ntty") or ("Credit Note" if note.get("typ") == "C" else "Debit Note"),
                        "note_number": note_number,
                        "note_date": note_date,
                        "invoice_number": note_number,
                        "invoice_date": note_date,
                        "invoice_value": _gstr2b_float(note.get("val")),
                        "place_of_supply": place_of_supply(note.get("pos")),
                        "reverse_charge": note.get("rev") or "N",
                        "taxable_value": _gstr2b_float(note.get("txval")),
                        "igst": _gstr2b_float(note.get("igst")),
                        "cgst": _gstr2b_float(note.get("cgst")),
                        "sgst": _gstr2b_float(note.get("sgst")),
                        "cess": _gstr2b_float(note.get("cess")),
                        "itc_availability": note.get("itcavl") or "Y",
                        "reason": note.get("rsn") or "",
                        "original_invoice_number": note.get("inum") or "",
                        "original_invoice_date": _einvoice_parse_date_value(note.get("idt")),
                        "ims_status": _gstr2b_resolve_ims_status(note),
                        "raw_data": note,
                    }
                )

    def process_isd(suppliers: Any, document_type: str, is_rejected: bool = False) -> None:
        if not isinstance(suppliers, list):
            return
        for supplier in suppliers:
            if not isinstance(supplier, dict):
                continue
            supplier_gstin = str(supplier.get("ctin") or "")
            trade_name = str(supplier.get("trdnm") or "")
            docs = supplier.get("doclist") if isinstance(supplier.get("doclist"), list) else []
            for doc in docs:
                if not isinstance(doc, dict):
                    continue
                doc_date = _einvoice_parse_date_value(doc.get("docdt"))
                records.append(
                    {
                        "document_type": document_type,
                        "is_rejected": is_rejected,
                        "supplier_gstin": supplier_gstin,
                        "trade_name": trade_name,
                        "supplier_name": trade_name,
                        "isd_doc_type": doc.get("isd_docty") or "",
                        "isd_doc_number": doc.get("docnum") or "",
                        "isd_doc_date": doc_date,
                        "invoice_number": doc.get("docnum") or "",
                        "invoice_date": doc_date,
                        "invoice_value": _gstr2b_float(doc.get("val")),
                        "taxable_value": _gstr2b_float(doc.get("txval")),
                        "igst": _gstr2b_float(doc.get("igst")),
                        "cgst": _gstr2b_float(doc.get("cgst")),
                        "sgst": _gstr2b_float(doc.get("sgst")),
                        "cess": _gstr2b_float(doc.get("cess")),
                        "itc_availability": doc.get("itcavl") or "Y",
                        "ims_status": _gstr2b_resolve_ims_status(doc),
                        "raw_data": doc,
                    }
                )

    def process_impg(imports: Any, document_type: str, is_rejected: bool = False) -> None:
        if not isinstance(imports, list):
            return
        for import_row in imports:
            if not isinstance(import_row, dict):
                continue
            boe_date = _einvoice_parse_date_value(import_row.get("bedt"))
            records.append(
                {
                    "document_type": document_type,
                    "is_rejected": is_rejected,
                    "port_code": import_row.get("portcd") or "",
                    "boe_number": import_row.get("benum") or "",
                    "boe_date": boe_date,
                    "invoice_number": import_row.get("benum") or "",
                    "invoice_date": boe_date,
                    "invoice_value": _gstr2b_float(import_row.get("txval")),
                    "taxable_value": _gstr2b_float(import_row.get("txval")),
                    "igst": _gstr2b_float(import_row.get("igst")),
                    "cgst": 0,
                    "sgst": 0,
                    "cess": _gstr2b_float(import_row.get("cess")),
                    "itc_availability": import_row.get("itcavl") or "Y",
                    "ims_status": _gstr2b_resolve_ims_status(import_row),
                    "raw_data": import_row,
                }
            )

    docdata = data.get("docdata") if isinstance(data.get("docdata"), dict) else {}
    process_b2b_invoices(docdata.get("b2b"), "B2B", False)
    process_b2b_invoices(docdata.get("b2ba"), "B2BA", False)
    process_cdnr(docdata.get("cdnr"), "CDNR", False)
    process_cdnr(docdata.get("cdnra"), "CDNRA", False)
    process_b2b_invoices(docdata.get("eco"), "ECO", False)
    process_b2b_invoices(docdata.get("ecoa"), "ECOA", False)
    process_isd(docdata.get("isd"), "ISD", False)
    process_isd(docdata.get("isda"), "ISDA", False)
    process_impg(docdata.get("impg"), "IMPG", False)
    process_impg(docdata.get("impga"), "IMPGA", False)
    process_b2b_invoices(docdata.get("impgsez"), "IMPGSEZ", False)
    process_b2b_invoices(docdata.get("impgseza"), "IMPGSEZA", False)

    doc_rejdata = data.get("docRejdata") if isinstance(data.get("docRejdata"), dict) else {}
    process_b2b_invoices(doc_rejdata.get("b2b"), "B2B", True)
    process_b2b_invoices(doc_rejdata.get("b2ba"), "B2BA", True)
    process_cdnr(doc_rejdata.get("cdnr"), "CDNR", True)
    process_cdnr(doc_rejdata.get("cdnra"), "CDNRA", True)
    process_b2b_invoices(doc_rejdata.get("eco"), "ECO", True)
    process_b2b_invoices(doc_rejdata.get("ecoa"), "ECOA", True)
    process_isd(doc_rejdata.get("isd"), "ISD", True)
    process_isd(doc_rejdata.get("isda"), "ISDA", True)

    itc_rev = data.get("itcRev") if isinstance(data.get("itcRev"), dict) else {}
    process_b2b_invoices(itc_rev.get("b2b"), "B2B-ITCR", False)
    process_b2b_invoices(itc_rev.get("b2ba"), "B2BA-ITCR", False)
    return {"records": records, "returnPeriod": return_period, "gstin": gstin, "generatedDate": generated_date}


GSTR2B_SHEET_CONFIGS = {
    "B2B": {"docType": "B2B", "rejected": False, "type": "b2b", "startRow": 6},
    "B2BA": {"docType": "B2BA", "rejected": False, "type": "b2b", "startRow": 6},
    "B2B-CDNR": {"docType": "CDNR", "rejected": False, "type": "cdnr", "startRow": 6},
    "B2B-CDNRA": {"docType": "CDNRA", "rejected": False, "type": "cdnr", "startRow": 6},
    "ECO": {"docType": "ECO", "rejected": False, "type": "b2b", "startRow": 6},
    "ECOA": {"docType": "ECOA", "rejected": False, "type": "b2b", "startRow": 6},
    "ISD": {"docType": "ISD", "rejected": False, "type": "isd", "startRow": 6},
    "ISDA": {"docType": "ISDA", "rejected": False, "type": "isd", "startRow": 6},
    "IMPG": {"docType": "IMPG", "rejected": False, "type": "impg", "startRow": 6},
    "IMPGA": {"docType": "IMPGA", "rejected": False, "type": "impg", "startRow": 6},
    "IMPGSEZ": {"docType": "IMPGSEZ", "rejected": False, "type": "impgsez", "startRow": 6},
    "IMPGSEZA": {"docType": "IMPGSEZA", "rejected": False, "type": "impgsez", "startRow": 6},
    "B2B (ITC Reversal)": {"docType": "B2B-ITCR", "rejected": False, "type": "b2b", "startRow": 6},
    "B2BA (ITC Reversal)": {"docType": "B2BA-ITCR", "rejected": False, "type": "b2b", "startRow": 6},
    "B2B-DNR": {"docType": "DNR", "rejected": False, "type": "cdnr", "startRow": 6},
    "B2B-DNRA": {"docType": "DNRA", "rejected": False, "type": "cdnr", "startRow": 6},
    "B2B(Rejected)": {"docType": "B2B", "rejected": True, "type": "b2b", "startRow": 6},
    "B2BA(Rejected)": {"docType": "B2BA", "rejected": True, "type": "b2b", "startRow": 6},
    "B2B-CDNR(Rejected)": {"docType": "CDNR", "rejected": True, "type": "cdnr", "startRow": 6},
    "B2B-CDNRA(Rejected)": {"docType": "CDNRA", "rejected": True, "type": "cdnr", "startRow": 6},
    "ECO(Rejected)": {"docType": "ECO", "rejected": True, "type": "b2b", "startRow": 6},
    "ECOA(Rejected)": {"docType": "ECOA", "rejected": True, "type": "b2b", "startRow": 6},
    "ISD(Rejected)": {"docType": "ISD", "rejected": True, "type": "isd", "startRow": 6},
    "ISDA(Rejected)": {"docType": "ISDA", "rejected": True, "type": "isd", "startRow": 6},
}


def _parse_gstr2b_workbook(content: bytes, filename: str) -> dict[str, Any]:
    sheets = _einvoice_load_sheets(content, filename)
    records: list[dict[str, Any]] = []

    generated_date = None
    readme_name = next((name for name in sheets if _einvoice_normalize_header_key(name) == "readme"), None)
    if readme_name:
        rows = sheets[readme_name]
        if len(rows) >= 9 and len(rows[8]) >= 3 and rows[8][2]:
            generated_date = _einvoice_parse_date_value(rows[8][2])
        if not generated_date:
            for row in rows:
                for index, cell in enumerate(row):
                    if isinstance(cell, str) and "date of generation" in cell.lower():
                        for candidate_index in (2, 1, 3):
                            if candidate_index < len(row) and row[candidate_index]:
                                generated_date = _einvoice_parse_date_value(row[candidate_index])
                                break
                    if generated_date:
                        break
                if generated_date:
                    break

    def row_value(row: list[Any], index: int, fallback: Any = "") -> Any:
        return row[index] if index < len(row) and row[index] is not None else fallback

    for sheet_name, rows in sheets.items():
        config = GSTR2B_SHEET_CONFIGS.get(sheet_name)
        if not config:
            continue
        for row in rows[int(config["startRow"]) :]:
            if not row or not row_value(row, 0):
                continue
            record: dict[str, Any] = {
                "document_type": config["docType"],
                "is_rejected": bool(config["rejected"]),
            }
            config_type = config["type"]
            if config_type == "b2b":
                record.update(
                    {
                        "supplier_gstin": str(row_value(row, 0)),
                        "trade_name": str(row_value(row, 1)),
                        "supplier_name": str(row_value(row, 1)),
                        "invoice_number": str(row_value(row, 2)),
                        "invoice_type": str(row_value(row, 3)),
                        "invoice_date": _einvoice_parse_date_value(row_value(row, 4)),
                        "invoice_value": _gstr2b_float(row_value(row, 5)),
                        "place_of_supply": str(row_value(row, 6)),
                        "reverse_charge": str(row_value(row, 7, "N") or "N"),
                        "taxable_value": _gstr2b_float(row_value(row, 8)),
                        "igst": _gstr2b_float(row_value(row, 9)),
                        "cgst": _gstr2b_float(row_value(row, 10)),
                        "sgst": _gstr2b_float(row_value(row, 11)),
                        "cess": _gstr2b_float(row_value(row, 12)),
                    }
                )
            elif config_type == "cdnr":
                note_date = _einvoice_parse_date_value(row_value(row, 5))
                record.update(
                    {
                        "supplier_gstin": str(row_value(row, 0)),
                        "trade_name": str(row_value(row, 1)),
                        "supplier_name": str(row_value(row, 1)),
                        "note_number": str(row_value(row, 2)),
                        "note_type": str(row_value(row, 3)),
                        "invoice_number": str(row_value(row, 2)),
                        "note_date": note_date,
                        "invoice_date": note_date,
                        "invoice_value": _gstr2b_float(row_value(row, 6)),
                        "place_of_supply": str(row_value(row, 7)),
                        "reverse_charge": str(row_value(row, 8, "N") or "N"),
                        "taxable_value": _gstr2b_float(row_value(row, 9)),
                        "igst": _gstr2b_float(row_value(row, 10)),
                        "cgst": _gstr2b_float(row_value(row, 11)),
                        "sgst": _gstr2b_float(row_value(row, 12)),
                        "cess": _gstr2b_float(row_value(row, 13)),
                    }
                )
            elif config_type == "isd":
                doc_date = _einvoice_parse_date_value(row_value(row, 4))
                record.update(
                    {
                        "supplier_gstin": str(row_value(row, 0)),
                        "trade_name": str(row_value(row, 1)),
                        "supplier_name": str(row_value(row, 1)),
                        "isd_doc_type": str(row_value(row, 2)),
                        "isd_doc_number": str(row_value(row, 3)),
                        "invoice_number": str(row_value(row, 3)),
                        "isd_doc_date": doc_date,
                        "invoice_date": doc_date,
                        "original_invoice_number": str(row_value(row, 5)),
                        "original_invoice_date": _einvoice_parse_date_value(row_value(row, 6)),
                        "igst": _gstr2b_float(row_value(row, 7)),
                        "cgst": _gstr2b_float(row_value(row, 8)),
                        "sgst": _gstr2b_float(row_value(row, 9)),
                        "taxable_value": 0,
                        "invoice_value": 0,
                    }
                )
            elif config_type == "impg":
                boe_date = _einvoice_parse_date_value(row_value(row, 3))
                record.update(
                    {
                        "port_code": str(row_value(row, 1)),
                        "boe_number": str(row_value(row, 2)),
                        "invoice_number": str(row_value(row, 2)),
                        "boe_date": boe_date,
                        "invoice_date": boe_date,
                        "taxable_value": _gstr2b_float(row_value(row, 4)),
                        "invoice_value": _gstr2b_float(row_value(row, 4)),
                        "igst": _gstr2b_float(row_value(row, 5)),
                        "cess": _gstr2b_float(row_value(row, 6)),
                        "cgst": 0,
                        "sgst": 0,
                    }
                )
            elif config_type == "impgsez":
                boe_date = _einvoice_parse_date_value(row_value(row, 3))
                record.update(
                    {
                        "supplier_gstin": str(row_value(row, 0)),
                        "trade_name": str(row_value(row, 1)),
                        "supplier_name": str(row_value(row, 1)),
                        "boe_number": str(row_value(row, 2)),
                        "invoice_number": str(row_value(row, 2)),
                        "boe_date": boe_date,
                        "invoice_date": boe_date,
                        "taxable_value": _gstr2b_float(row_value(row, 4)),
                        "invoice_value": _gstr2b_float(row_value(row, 4)),
                        "igst": _gstr2b_float(row_value(row, 5)),
                        "cess": _gstr2b_float(row_value(row, 6)),
                        "cgst": 0,
                        "sgst": 0,
                    }
                )
            record["raw_data"] = _einvoice_json_safe(row)
            if record.get("supplier_gstin") or record.get("invoice_number") or record.get("boe_number"):
                records.append(record)
    return {"records": records, "generatedDate": generated_date}


def _query_financial_year_id(query: Any, *, required: bool = False) -> int | None:
    financial_year_id = _parse_positive_int(str(query.get("financialYearId") or query.get("financial_year_id") or ""))
    if required and not financial_year_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Financial year is required.")
    return financial_year_id


def _append_gstr2b_filters(
    filters: list[str],
    params: dict[str, Any],
    query: Any,
    scope: GstinScope,
    *,
    require_financial_year: bool = False,
    include_document_filters: bool = False,
) -> None:
    return_period = str(query.get("returnPeriod") or query.get("return_period") or "").strip()
    if return_period:
        filters.append("return_period = :return_period")
        params["return_period"] = return_period

    start_date = str(query.get("start_date") or query.get("startDate") or "").strip()
    if start_date:
        filters.append(f"{GSTR2B_PERIOD_DATE_EXPR} >= CAST(:start_date AS date)")
        params["start_date"] = start_date

    end_date = str(query.get("end_date") or query.get("endDate") or "").strip()
    if end_date:
        filters.append(f"{GSTR2B_PERIOD_DATE_EXPR} <= CAST(:end_date AS date)")
        params["end_date"] = end_date

    financial_year_id = _query_financial_year_id(query, required=require_financial_year)
    if financial_year_id:
        filters.append("financial_year_id = :financial_year_id")
        params["financial_year_id"] = financial_year_id

    if include_document_filters:
        document_type = str(query.get("document_type") or query.get("documentType") or "").strip()
        if document_type:
            filters.append("document_type = :document_type")
            params["document_type"] = document_type
        if "is_rejected" in query or "isRejected" in query:
            raw = str(query.get("is_rejected") if "is_rejected" in query else query.get("isRejected")).strip().lower()
            filters.append("is_rejected = :is_rejected")
            params["is_rejected"] = raw == "true"

    _append_return_gstin_scope(filters, params, scope)


GSTR3B_PERIOD_DATE_EXPR = "to_date(return_period, 'MMYYYY')"
GSTR3B_MONTHS = ("04", "05", "06", "07", "08", "09", "10", "11", "12", "01", "02", "03")
GSTR3B_MONTH_LABELS = {
    "01": "Jan",
    "02": "Feb",
    "03": "Mar",
    "04": "Apr",
    "05": "May",
    "06": "Jun",
    "07": "Jul",
    "08": "Aug",
    "09": "Sep",
    "10": "Oct",
    "11": "Nov",
    "12": "Dec",
}
GSTR3B_NUMBER_COLUMNS: tuple[tuple[str, tuple[str, ...]], ...] = (
    ("outward_taxable_value", ("outward_taxable_value", "table3_1_a_taxable_value")),
    ("outward_taxable_igst", ("outward_taxable_igst", "table3_1_a_igst")),
    ("outward_taxable_cgst", ("outward_taxable_cgst", "table3_1_a_cgst")),
    ("outward_taxable_sgst", ("outward_taxable_sgst", "table3_1_a_sgst")),
    ("outward_taxable_cess", ("outward_taxable_cess", "table3_1_a_cess")),
    ("outward_zero_rated", ("outward_zero_rated", "table3_1_b_taxable_value")),
    ("outward_nil_rated", ("outward_nil_rated", "table3_1_c_taxable_value")),
    ("outward_exempt", ("outward_exempt",)),
    ("inward_reverse_charge", ("inward_reverse_charge",)),
    ("inward_reverse_charge_value", ("inward_reverse_charge_value", "table3_1_d_taxable_value")),
    ("inward_reverse_charge_igst", ("inward_reverse_charge_igst", "table3_1_d_igst")),
    ("inward_reverse_charge_cgst", ("inward_reverse_charge_cgst", "table3_1_d_cgst")),
    ("inward_reverse_charge_sgst", ("inward_reverse_charge_sgst", "table3_1_d_sgst")),
    ("inward_reverse_charge_cess", ("inward_reverse_charge_cess", "table3_1_d_cess")),
    ("non_gst_outward", ("non_gst_outward", "table3_1_e_taxable_value")),
    ("interstate_unreg_taxable", ("interstate_unreg_taxable", "table3_2_unreg_taxable_value")),
    ("interstate_unreg_igst", ("interstate_unreg_igst", "table3_2_unreg_igst")),
    ("interstate_comp_taxable", ("interstate_comp_taxable", "table3_2_comp_taxable_value")),
    ("interstate_comp_igst", ("interstate_comp_igst", "table3_2_comp_igst")),
    ("itc_igst", ("itc_igst", "table4_a_igst")),
    ("itc_cgst", ("itc_cgst", "table4_a_cgst")),
    ("itc_sgst", ("itc_sgst", "table4_a_sgst")),
    ("itc_cess", ("itc_cess", "table4_a_cess")),
    ("itc_reversed_igst", ("itc_reversed_igst", "table4_b1_igst")),
    ("itc_reversed_cgst", ("itc_reversed_cgst", "table4_b1_cgst")),
    ("itc_reversed_sgst", ("itc_reversed_sgst", "table4_b1_sgst")),
    ("itc_reversed_cess", ("itc_reversed_cess", "table4_b1_cess")),
    ("itc_net_igst", ("itc_net_igst", "table4_c_igst")),
    ("itc_net_cgst", ("itc_net_cgst", "table4_c_cgst")),
    ("itc_net_sgst", ("itc_net_sgst", "table4_c_sgst")),
    ("itc_net_cess", ("itc_net_cess", "table4_c_cess")),
    ("itc_ineligible_igst", ("itc_ineligible_igst", "table4_d1_igst")),
    ("itc_ineligible_cgst", ("itc_ineligible_cgst", "table4_d1_cgst")),
    ("itc_ineligible_sgst", ("itc_ineligible_sgst", "table4_d1_sgst")),
    ("itc_ineligible_cess", ("itc_ineligible_cess", "table4_d1_cess")),
    ("exempt_inter", ("exempt_inter", "table5_a_interstate")),
    ("exempt_intra", ("exempt_intra", "table5_a_intrastate")),
    ("nil_inter", ("nil_inter", "table5_b_interstate")),
    ("nil_intra", ("nil_intra", "table5_b_intrastate")),
    ("non_gst_inter", ("non_gst_inter", "table5_c_interstate")),
    ("non_gst_intra", ("non_gst_intra", "table5_c_intrastate")),
    ("tax_payable_igst", ("tax_payable_igst", "table6_1_igst_payable")),
    ("tax_payable_cgst", ("tax_payable_cgst", "table6_1_cgst_payable")),
    ("tax_payable_sgst", ("tax_payable_sgst", "table6_1_sgst_payable")),
    ("tax_payable_cess", ("tax_payable_cess", "table6_1_cess_payable")),
    ("tax_paid_cash_igst", ("tax_paid_cash_igst",)),
    ("tax_paid_cash_cgst", ("tax_paid_cash_cgst",)),
    ("tax_paid_cash_sgst", ("tax_paid_cash_sgst",)),
    ("tax_paid_cash_cess", ("tax_paid_cash_cess",)),
    ("tax_paid_itc_igst", ("tax_paid_itc_igst",)),
    ("tax_paid_itc_cgst", ("tax_paid_itc_cgst",)),
    ("tax_paid_itc_sgst", ("tax_paid_itc_sgst",)),
    ("tax_paid_itc_cess", ("tax_paid_itc_cess",)),
    ("tax_payable_rcm_igst", ("tax_payable_rcm_igst",)),
    ("tax_payable_rcm_cgst", ("tax_payable_rcm_cgst",)),
    ("tax_payable_rcm_sgst", ("tax_payable_rcm_sgst",)),
    ("tax_payable_rcm_cess", ("tax_payable_rcm_cess",)),
    ("tax_paid_cash_rcm_igst", ("tax_paid_cash_rcm_igst",)),
    ("tax_paid_cash_rcm_cgst", ("tax_paid_cash_rcm_cgst",)),
    ("tax_paid_cash_rcm_sgst", ("tax_paid_cash_rcm_sgst",)),
    ("tax_paid_cash_rcm_cess", ("tax_paid_cash_rcm_cess",)),
    ("interest", ("interest",)),
    ("late_fee", ("late_fee",)),
)
GSTR3B_IMPORT_FIELDS: tuple[str, ...] = (
    "gstin",
    "legal_name",
    "trade_name",
    "arn",
    "filing_date",
    "filing_status",
    "outward_taxable_value",
    "outward_taxable_igst",
    "outward_taxable_cgst",
    "outward_taxable_sgst",
    "outward_taxable_cess",
    "outward_zero_rated",
    "inward_reverse_charge_value",
    "inward_reverse_charge_igst",
    "inward_reverse_charge_cgst",
    "inward_reverse_charge_sgst",
    "inward_reverse_charge_cess",
    "non_gst_outward",
    "interstate_unreg_taxable",
    "interstate_unreg_igst",
    "interstate_comp_taxable",
    "interstate_comp_igst",
    "itc_import_goods_igst",
    "itc_import_goods_cgst",
    "itc_import_goods_sgst",
    "itc_import_goods_cess",
    "itc_import_services_igst",
    "itc_import_services_cgst",
    "itc_import_services_sgst",
    "itc_import_services_cess",
    "itc_reverse_charge_igst",
    "itc_reverse_charge_cgst",
    "itc_reverse_charge_sgst",
    "itc_reverse_charge_cess",
    "itc_isd_igst",
    "itc_isd_cgst",
    "itc_isd_sgst",
    "itc_isd_cess",
    "itc_other_igst",
    "itc_other_cgst",
    "itc_other_sgst",
    "itc_other_cess",
    "itc_net_igst",
    "itc_net_cgst",
    "itc_net_sgst",
    "itc_net_cess",
    "itc_ineligible_igst",
    "itc_ineligible_cgst",
    "itc_ineligible_sgst",
    "itc_ineligible_cess",
    "exempt_inter",
    "exempt_intra",
    "non_gst_inter",
    "non_gst_intra",
    "tax_payable_igst",
    "tax_payable_cgst",
    "tax_payable_sgst",
    "tax_payable_cess",
    "tax_paid_cash_igst",
    "tax_paid_cash_cgst",
    "tax_paid_cash_sgst",
    "tax_paid_cash_cess",
    "tax_paid_itc_igst",
    "tax_paid_itc_cgst",
    "tax_paid_itc_sgst",
    "tax_paid_itc_cess",
    "tax_payable_rcm_igst",
    "tax_payable_rcm_cgst",
    "tax_payable_rcm_sgst",
    "tax_payable_rcm_cess",
    "tax_paid_cash_rcm_igst",
    "tax_paid_cash_rcm_cgst",
    "tax_paid_cash_rcm_sgst",
    "tax_paid_cash_rcm_cess",
    "interest_igst",
    "interest_cgst",
    "interest_sgst",
    "interest_cess",
    "late_fee_cgst",
    "late_fee_sgst",
)
GSTR3B_NUMERIC_IMPORT_FIELDS = tuple(
    field for field in GSTR3B_IMPORT_FIELDS if field not in {"gstin", "legal_name", "trade_name", "arn", "filing_date", "filing_status"}
)
GSTR3B_MONTH_NAME_TO_MM = {
    "january": "01",
    "february": "02",
    "march": "03",
    "april": "04",
    "may": "05",
    "june": "06",
    "july": "07",
    "august": "08",
    "september": "09",
    "october": "10",
    "november": "11",
    "december": "12",
}


def _gstr3b_empty_import_payload() -> dict[str, Any]:
    payload: dict[str, Any] = {
        "gstin": "",
        "legal_name": "",
        "trade_name": "",
        "arn": "",
        "filing_date": None,
        "return_period": "",
        "filing_status": "Filed",
    }
    for field in GSTR3B_NUMERIC_IMPORT_FIELDS:
        payload[field] = 0
    return payload


def _gstr3b_parse_number(value: Any) -> float:
    return float(_einvoice_parse_number(value, 0) or 0)


def _gstr3b_token_norm(value: Any) -> str:
    return re.sub(r"[^a-z0-9]+", "", str(value or "").lower())


def _gstr3b_tokens(text_value: str) -> list[str]:
    return re.findall(r"[A-Za-z0-9][A-Za-z0-9/().&%-]*|-", text_value or "")


def _gstr3b_find_sequence(tokens: list[str], sequence: tuple[str, ...], start: int = 0, end: int | None = None) -> int:
    normalized = [_gstr3b_token_norm(item) for item in sequence if _gstr3b_token_norm(item)]
    if not normalized:
        return -1
    end_index = min(end if end is not None else len(tokens), len(tokens))
    token_norms = [_gstr3b_token_norm(token) for token in tokens]
    for index in range(max(0, start), max(0, end_index - len(normalized) + 1)):
        if token_norms[index : index + len(normalized)] == normalized:
            return index
    return -1


def _gstr3b_is_number_token(token: str) -> bool:
    return token == "-" or bool(re.fullmatch(r"\(?-?[\d,]+(?:\.\d+)?\)?", str(token or "").strip()))


def _gstr3b_numbers_after(
    tokens: list[str],
    sequence: tuple[str, ...],
    count: int,
    *,
    start: int = 0,
    end: int | None = None,
    window: int = 80,
) -> list[float]:
    index = _gstr3b_find_sequence(tokens, sequence, start=start, end=end)
    if index < 0:
        return []
    cursor = index + len(sequence)
    limit = min(end if end is not None else len(tokens), cursor + window, len(tokens))
    values: list[float] = []
    for token in tokens[cursor:limit]:
        if _gstr3b_is_number_token(token):
            values.append(0 if token == "-" else _gstr3b_parse_number(token))
            if len(values) >= count:
                break
    return values


def _gstr3b_assign_numbers(data: dict[str, Any], fields: tuple[str, ...], values: list[float]) -> None:
    for index, field in enumerate(fields):
        if index < len(values):
            data[field] = values[index]


def _gstr3b_return_period_from_month_year(month_name: str, year_text: str) -> str:
    month = GSTR3B_MONTH_NAME_TO_MM.get(str(month_name or "").lower())
    if not month:
        return ""
    year_value = str(year_text or "")
    fy = re.search(r"(\d{4})\s*[-/]\s*(\d{2,4})", year_value)
    if fy:
        first_year = int(fy.group(1))
        second_raw = fy.group(2)
        second_year = int(f"{str(first_year)[:2]}{second_raw}") if len(second_raw) == 2 else int(second_raw)
        calendar_year = second_year if int(month) <= 3 else first_year
        return f"{month}{calendar_year}"
    year = re.search(r"(\d{4})", year_value)
    return f"{month}{year.group(1)}" if year else ""


def _gstr3b_extract_return_period(tokens: list[str], full_text: str) -> str:
    token_norms = [_gstr3b_token_norm(token) for token in tokens]
    for index, token in enumerate(token_norms):
        if token != "period":
            continue
        month_name = next((tokens[j] for j in range(index + 1, min(index + 8, len(tokens))) if tokens[j].lower() in GSTR3B_MONTH_NAME_TO_MM), "")
        if not month_name:
            continue
        year_text = ""
        for j in range(index + 1, min(index + 20, len(tokens))):
            if re.fullmatch(r"\d{4}[-/]\d{2,4}", tokens[j]) or re.fullmatch(r"\d{4}", tokens[j]):
                year_text = tokens[j]
                break
        period = _gstr3b_return_period_from_month_year(month_name, year_text)
        if period:
            return period
    for month_name in GSTR3B_MONTH_NAME_TO_MM:
        match = re.search(rf"\b{month_name}\b[^\n\r]{{0,80}}?(\d{{4}}\s*[-/]\s*\d{{2,4}}|\d{{4}})", full_text, flags=re.IGNORECASE)
        if match:
            period = _gstr3b_return_period_from_month_year(month_name, match.group(1))
            if period:
                return period
    return ""


def _gstr3b_text_between(full_text: str, start_pattern: str, end_pattern: str) -> str:
    match = re.search(start_pattern + r"(.*?)" + end_pattern, full_text, flags=re.IGNORECASE | re.DOTALL)
    if not match:
        return ""
    return re.sub(r"\s+", " ", match.group(1)).strip()


def _gstr3b_map_payment_values(values: list[float]) -> dict[str, float]:
    has_adjustment = len(values) >= 9

    def pick(index_with_adjustment: int, index_without_adjustment: int) -> float:
        index = index_with_adjustment if has_adjustment else index_without_adjustment
        return values[index] if index < len(values) else 0

    return {
        "payable": values[0] if values else 0,
        "itc_igst": pick(3, 1),
        "itc_cgst": pick(4, 2),
        "itc_sgst": pick(5, 3),
        "itc_cess": pick(6, 4),
        "cash": pick(7, 5),
        "interest": pick(8, 6),
        "late_fee": pick(9, 7),
    }


def _gstr3b_parse_payment_rows(tokens: list[str], data: dict[str, Any]) -> None:
    payment_start = _gstr3b_find_sequence(tokens, ("payment", "of", "tax"))
    if payment_start < 0:
        payment_start = _gstr3b_find_sequence(tokens, ("6.1",))
    if payment_start < 0:
        payment_start = 0
    section_a = _gstr3b_find_sequence(tokens, ("other", "than", "reverse", "charge"), start=payment_start)
    section_b = _gstr3b_find_sequence(tokens, ("reverse", "charge", "and"), start=max(section_a, payment_start) + 1)
    a_start = section_a if section_a >= 0 else payment_start
    a_end = section_b if section_b >= 0 else min(len(tokens), a_start + 300)
    b_start = section_b if section_b >= 0 else -1
    b_end = min(len(tokens), b_start + 200) if b_start >= 0 else -1

    def row(sequence: tuple[str, ...], start: int, end: int) -> dict[str, float]:
        return _gstr3b_map_payment_values(_gstr3b_numbers_after(tokens, sequence, 11, start=start, end=end, window=80))

    igst_a = row(("integrated", "tax"), a_start, a_end)
    cgst_a = row(("central", "tax"), a_start, a_end)
    sgst_a = row(("state", "ut", "tax"), a_start, a_end)
    if not any(sgst_a.values()):
        sgst_a = row(("state/ut", "tax"), a_start, a_end)
    cess_a = row(("cess",), a_start, a_end)

    data["tax_payable_igst"] = igst_a["payable"]
    data["tax_payable_cgst"] = cgst_a["payable"]
    data["tax_payable_sgst"] = sgst_a["payable"]
    data["tax_payable_cess"] = cess_a["payable"]
    data["tax_paid_itc_igst"] = igst_a["itc_igst"] + igst_a["itc_cgst"] + igst_a["itc_sgst"]
    data["tax_paid_itc_cgst"] = cgst_a["itc_cgst"]
    data["tax_paid_itc_sgst"] = sgst_a["itc_sgst"]
    data["tax_paid_itc_cess"] = cess_a["itc_cess"]
    data["tax_paid_cash_igst"] = igst_a["cash"]
    data["tax_paid_cash_cgst"] = cgst_a["cash"]
    data["tax_paid_cash_sgst"] = sgst_a["cash"]
    data["tax_paid_cash_cess"] = cess_a["cash"]
    data["interest_igst"] = igst_a["interest"]
    data["interest_cgst"] = cgst_a["interest"]
    data["interest_sgst"] = sgst_a["interest"]
    data["interest_cess"] = cess_a["interest"]
    data["late_fee_cgst"] = cgst_a["late_fee"]
    data["late_fee_sgst"] = sgst_a["late_fee"]

    if b_start < 0:
        return
    igst_b = row(("integrated", "tax"), b_start, b_end)
    cgst_b = row(("central", "tax"), b_start, b_end)
    sgst_b = row(("state", "ut", "tax"), b_start, b_end)
    if not any(sgst_b.values()):
        sgst_b = row(("state/ut", "tax"), b_start, b_end)
    cess_b = row(("cess",), b_start, b_end)
    data["tax_payable_rcm_igst"] = igst_b["payable"]
    data["tax_payable_rcm_cgst"] = cgst_b["payable"]
    data["tax_payable_rcm_sgst"] = sgst_b["payable"]
    data["tax_payable_rcm_cess"] = cess_b["payable"]
    data["tax_paid_cash_rcm_igst"] = igst_b["cash"]
    data["tax_paid_cash_rcm_cgst"] = cgst_b["cash"]
    data["tax_paid_cash_rcm_sgst"] = sgst_b["cash"]
    data["tax_paid_cash_rcm_cess"] = cess_b["cash"]
    data["tax_payable_igst"] += igst_b["payable"]
    data["tax_payable_cgst"] += cgst_b["payable"]
    data["tax_payable_sgst"] += sgst_b["payable"]
    data["tax_payable_cess"] += cess_b["payable"]
    data["tax_paid_cash_igst"] += igst_b["cash"]
    data["tax_paid_cash_cgst"] += cgst_b["cash"]
    data["tax_paid_cash_sgst"] += sgst_b["cash"]
    data["tax_paid_cash_cess"] += cess_b["cash"]


def _parse_gstr3b_text(full_text: str) -> dict[str, Any]:
    data = _gstr3b_empty_import_payload()
    normalized_text = re.sub(r"[ \t]+", " ", full_text or "")
    tokens = _gstr3b_tokens(normalized_text)

    gstin_match = re.search(r"\b\d{2}[A-Z]{5}\d{4}[A-Z][A-Z0-9]Z[A-Z0-9]\b", normalized_text)
    if gstin_match:
        data["gstin"] = gstin_match.group(0)
    arn_match = re.search(r"\b[A-Z]{2}\d{6,}[A-Z]\b", normalized_text)
    if arn_match:
        data["arn"] = arn_match.group(0)
    date_match = re.search(r"\b(\d{2})[/-](\d{2})[/-](\d{4})\b", normalized_text)
    if date_match:
        data["filing_date"] = f"{date_match.group(3)}-{date_match.group(2)}-{date_match.group(1)}"
    data["return_period"] = _gstr3b_extract_return_period(tokens, normalized_text)
    data["legal_name"] = _gstr3b_text_between(normalized_text, r"2\(a\)\.?\s*Legal.*?person", r"2\(b\)\.?")[:255]
    data["trade_name"] = _gstr3b_text_between(normalized_text, r"2\(b\)\.?\s*Trade.*?any", r"2\(c\)\.?")[:255]

    _gstr3b_assign_numbers(
        data,
        ("outward_taxable_value", "outward_taxable_igst", "outward_taxable_cgst", "outward_taxable_sgst", "outward_taxable_cess"),
        _gstr3b_numbers_after(tokens, ("outward", "taxable", "supplies"), 5),
    )
    _gstr3b_assign_numbers(data, ("outward_zero_rated",), _gstr3b_numbers_after(tokens, ("zero", "rated"), 1))
    _gstr3b_assign_numbers(data, ("outward_nil_rated",), _gstr3b_numbers_after(tokens, ("nil", "rated"), 1))
    _gstr3b_assign_numbers(
        data,
        ("inward_reverse_charge_value", "inward_reverse_charge_igst", "inward_reverse_charge_cgst", "inward_reverse_charge_sgst", "inward_reverse_charge_cess"),
        _gstr3b_numbers_after(tokens, ("inward", "supplies", "liable", "to", "reverse", "charge"), 5),
    )
    _gstr3b_assign_numbers(data, ("non_gst_outward",), _gstr3b_numbers_after(tokens, ("non", "gst", "outward", "supplies"), 1))
    _gstr3b_assign_numbers(data, ("interstate_unreg_taxable", "interstate_unreg_igst"), _gstr3b_numbers_after(tokens, ("unregistered", "persons"), 2))
    _gstr3b_assign_numbers(data, ("interstate_comp_taxable", "interstate_comp_igst"), _gstr3b_numbers_after(tokens, ("composition", "taxable"), 2))

    itc_start = _gstr3b_find_sequence(tokens, ("eligible", "itc"))
    if itc_start < 0:
        itc_start = _gstr3b_find_sequence(tokens, ("itc", "available"))
    itc_start = max(itc_start, 0)
    _gstr3b_assign_numbers(
        data,
        ("itc_import_goods_igst", "itc_import_goods_cgst", "itc_import_goods_sgst", "itc_import_goods_cess"),
        _gstr3b_numbers_after(tokens, ("import", "of", "goods"), 4, start=itc_start),
    )
    _gstr3b_assign_numbers(
        data,
        ("itc_import_services_igst", "itc_import_services_cgst", "itc_import_services_sgst", "itc_import_services_cess"),
        _gstr3b_numbers_after(tokens, ("import", "of", "services"), 4, start=itc_start),
    )
    _gstr3b_assign_numbers(
        data,
        ("itc_reverse_charge_igst", "itc_reverse_charge_cgst", "itc_reverse_charge_sgst", "itc_reverse_charge_cess"),
        _gstr3b_numbers_after(tokens, ("inward", "supplies", "liable", "to", "reverse", "charge"), 4, start=itc_start),
    )
    _gstr3b_assign_numbers(
        data,
        ("itc_isd_igst", "itc_isd_cgst", "itc_isd_sgst", "itc_isd_cess"),
        _gstr3b_numbers_after(tokens, ("inward", "supplies", "from", "isd"), 4, start=itc_start),
    )
    _gstr3b_assign_numbers(
        data,
        ("itc_other_igst", "itc_other_cgst", "itc_other_sgst", "itc_other_cess"),
        _gstr3b_numbers_after(tokens, ("all", "other", "itc"), 4, start=itc_start),
    )
    _gstr3b_assign_numbers(
        data,
        ("itc_net_igst", "itc_net_cgst", "itc_net_sgst", "itc_net_cess"),
        _gstr3b_numbers_after(tokens, ("net", "itc", "available"), 4, start=itc_start),
    )
    _gstr3b_assign_numbers(
        data,
        ("itc_ineligible_igst", "itc_ineligible_cgst", "itc_ineligible_sgst", "itc_ineligible_cess"),
        _gstr3b_numbers_after(tokens, ("ineligible", "itc"), 4, start=itc_start),
    )
    _gstr3b_assign_numbers(data, ("exempt_inter", "exempt_intra"), _gstr3b_numbers_after(tokens, ("exempt",), 2))
    _gstr3b_assign_numbers(data, ("non_gst_inter", "non_gst_intra"), _gstr3b_numbers_after(tokens, ("non", "gst", "supply"), 2))
    _gstr3b_parse_payment_rows(tokens, data)
    return data


def _parse_gstr3b_pdf_bytes(content: bytes) -> dict[str, Any]:
    try:
        from pdfminer.high_level import extract_text
    except ImportError as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="pdfminer.six is required for GSTR-3B PDF imports. Install backend requirements first.",
        ) from exc
    text_value = extract_text(io.BytesIO(content))
    if not text_value or not text_value.strip():
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Could not extract text from GSTR-3B PDF.")
    return _parse_gstr3b_text(text_value)


def _upsert_gstr3b_import_record(
    db: Session,
    *,
    client_id: int,
    financial_year_id: int,
    return_period: str,
    pdf_data: dict[str, Any],
    scope: GstinScope,
) -> dict[str, Any]:
    filters = ["client_id = :client_id", "return_period = :return_period"]
    params: dict[str, Any] = {"client_id": client_id, "return_period": return_period}
    _append_return_gstin_text_scope(filters, params, scope)
    existing = db.execute(
        text(f"SELECT id, is_frozen FROM gstr3b_data WHERE {' AND '.join(filters)} LIMIT 1"),
        params,
    ).mappings().first()
    if existing and existing.get("is_frozen"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This GSTR-3B record is frozen. Please unfreeze it first to import new data.",
        )

    values = {field: pdf_data.get(field) for field in GSTR3B_IMPORT_FIELDS}
    values["financial_year_id"] = financial_year_id
    values["gstin_id"] = scope.gstin_id
    values["gstin"] = values.get("gstin") or scope.gstin or None
    if existing:
        update_values = {**values, "record_id": int(existing["id"])}
        assignments = ", ".join([f"{column} = :{column}" for column in values])
        row = db.execute(
            text(f"UPDATE gstr3b_data SET {assignments}, updated_at = NOW() WHERE id = :record_id RETURNING *"),
            update_values,
        ).mappings().first()
    else:
        insert_values = {
            "client_id": client_id,
            "return_period": return_period,
            "is_frozen": True,
            **values,
        }
        columns = ["client_id", "return_period", *values.keys(), "is_frozen"]
        row = db.execute(
            text(
                f"""
                INSERT INTO gstr3b_data ({', '.join(columns)})
                VALUES ({', '.join(f':{column}' for column in columns)})
                RETURNING *
                """
            ),
            insert_values,
        ).mappings().first()
    if not row:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Failed to save GSTR-3B import.")
    return _sql_row_dict(row)


def _payload_first(payload: dict[str, Any], *keys: str) -> Any:
    for key in keys:
        if key in payload and payload.get(key) not in (None, ""):
            return payload.get(key)
    return None


def _payload_number(payload: dict[str, Any], *keys: str) -> float:
    return _number_value(_payload_first(payload, *keys))


def _map_gstr3b_to_frontend(record: dict[str, Any] | None) -> dict[str, Any] | None:
    if not record:
        return None
    payload = dict(record)
    payload.update(
        {
            "table3_1_a_taxable_value": record.get("outward_taxable_value") or 0,
            "table3_1_a_igst": record.get("outward_taxable_igst") or 0,
            "table3_1_a_cgst": record.get("outward_taxable_cgst") or 0,
            "table3_1_a_sgst": record.get("outward_taxable_sgst") or 0,
            "table3_1_a_cess": record.get("outward_taxable_cess") or 0,
            "table3_1_b_taxable_value": record.get("outward_zero_rated") or 0,
            "table3_1_b_igst": 0,
            "table3_1_c_taxable_value": record.get("outward_nil_rated") or 0,
            "table3_1_c_igst": 0,
            "table3_1_c_cgst": 0,
            "table3_1_c_sgst": 0,
            "table3_1_c_cess": 0,
            "table3_1_d_taxable_value": record.get("inward_reverse_charge_value") or 0,
            "table3_1_d_igst": record.get("inward_reverse_charge_igst") or 0,
            "table3_1_d_cgst": record.get("inward_reverse_charge_cgst") or 0,
            "table3_1_d_sgst": record.get("inward_reverse_charge_sgst") or 0,
            "table3_1_d_cess": record.get("inward_reverse_charge_cess") or 0,
            "table3_1_e_taxable_value": record.get("non_gst_outward") or 0,
            "table3_2_unreg_taxable_value": record.get("interstate_unreg_taxable") or 0,
            "table3_2_unreg_igst": record.get("interstate_unreg_igst") or 0,
            "table3_2_comp_taxable_value": record.get("interstate_comp_taxable") or 0,
            "table3_2_comp_igst": record.get("interstate_comp_igst") or 0,
            "table3_2_uin_taxable_value": 0,
            "table3_2_uin_igst": 0,
            "table4_a_igst": record.get("itc_igst") or 0,
            "table4_a_cgst": record.get("itc_cgst") or 0,
            "table4_a_sgst": record.get("itc_sgst") or 0,
            "table4_a_cess": record.get("itc_cess") or 0,
            "table4_b1_igst": record.get("itc_reversed_igst") or 0,
            "table4_b1_cgst": record.get("itc_reversed_cgst") or 0,
            "table4_b1_sgst": record.get("itc_reversed_sgst") or 0,
            "table4_b1_cess": record.get("itc_reversed_cess") or 0,
            "table4_b2_igst": 0,
            "table4_b2_cgst": 0,
            "table4_b2_sgst": 0,
            "table4_b2_cess": 0,
            "table4_c_igst": record.get("itc_net_igst") or 0,
            "table4_c_cgst": record.get("itc_net_cgst") or 0,
            "table4_c_sgst": record.get("itc_net_sgst") or 0,
            "table4_c_cess": record.get("itc_net_cess") or 0,
            "table4_d1_igst": record.get("itc_ineligible_igst") or 0,
            "table4_d1_cgst": record.get("itc_ineligible_cgst") or 0,
            "table4_d1_sgst": record.get("itc_ineligible_sgst") or 0,
            "table4_d1_cess": record.get("itc_ineligible_cess") or 0,
            "table4_d2_igst": 0,
            "table4_d2_cgst": 0,
            "table4_d2_sgst": 0,
            "table4_d2_cess": 0,
            "table5_a_interstate": record.get("exempt_inter") or 0,
            "table5_a_intrastate": record.get("exempt_intra") or 0,
            "table5_b_interstate": record.get("nil_inter") or 0,
            "table5_b_intrastate": record.get("nil_intra") or 0,
            "table5_c_interstate": record.get("non_gst_inter") or 0,
            "table5_c_intrastate": record.get("non_gst_intra") or 0,
            "table6_1_igst_payable": record.get("tax_payable_igst") or 0,
            "table6_1_igst_paid": record.get("tax_paid_cash_igst") or record.get("tax_paid_itc_igst") or 0,
            "table6_1_cgst_payable": record.get("tax_payable_cgst") or 0,
            "table6_1_cgst_paid": record.get("tax_paid_cash_cgst") or record.get("tax_paid_itc_cgst") or 0,
            "table6_1_sgst_payable": record.get("tax_payable_sgst") or 0,
            "table6_1_sgst_paid": record.get("tax_paid_cash_sgst") or record.get("tax_paid_itc_sgst") or 0,
            "table6_1_cess_payable": record.get("tax_payable_cess") or 0,
            "table6_1_cess_paid": record.get("tax_paid_cash_cess") or record.get("tax_paid_itc_cess") or 0,
        }
    )
    return payload


def _append_gstr3b_filters(filters: list[str], params: dict[str, Any], query: Any, scope: GstinScope) -> None:
    return_period = str(query.get("returnPeriod") or query.get("return_period") or "").strip()
    if return_period:
        filters.append("return_period = :return_period")
        params["return_period"] = return_period
    start_date = str(query.get("start_date") or query.get("startDate") or "").strip()
    if start_date:
        filters.append(f"{GSTR3B_PERIOD_DATE_EXPR} >= CAST(:start_date AS date)")
        params["start_date"] = start_date
    end_date = str(query.get("end_date") or query.get("endDate") or "").strip()
    if end_date:
        filters.append(f"{GSTR3B_PERIOD_DATE_EXPR} <= CAST(:end_date AS date)")
        params["end_date"] = end_date
    financial_year_id = _query_financial_year_id(query)
    if financial_year_id:
        filters.append("financial_year_id = :financial_year_id")
        params["financial_year_id"] = financial_year_id
    _append_return_gstin_text_scope(filters, params, scope)


def _gstr3b_month_label(month: str) -> str:
    return GSTR3B_MONTH_LABELS.get(month, month)


def _gstr3b_year_start(financial_year_name: str) -> int:
    match = re.search(r"(\d{4})", financial_year_name or "")
    return int(match.group(1)) if match else 2024


def _gstr3b_period_label(return_period: str) -> str:
    period = str(return_period or "")
    if len(period) >= 6:
        month = period[:2]
        year = period[2:]
        return f"{_gstr3b_month_label(month)} {year}"
    return period


def _xlsx_stream_response(workbook: Any, filename: str) -> StreamingResponse:
    buffer = io.BytesIO()
    workbook.save(buffer)
    buffer.seek(0)
    safe_name = re.sub(r"[^A-Za-z0-9_.-]+", "_", filename).strip("_") or "export.xlsx"
    if not safe_name.lower().endswith(".xlsx"):
        safe_name += ".xlsx"
    return StreamingResponse(
        buffer,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{safe_name}"'},
    )


def _style_gstr3b_sheet(sheet: Any) -> None:
    try:
        from openpyxl.styles import Font
        from openpyxl.utils import get_column_letter
    except ImportError:
        return
    for row in sheet.iter_rows():
        first = row[0].value if row else None
        if first and str(first).upper() == str(first) and len(str(first)) > 4:
            for cell in row:
                cell.font = Font(bold=True)
        elif len(row) == 1 or (first and str(first).startswith(("GSTR-3B", "Client:", "Financial Year:"))):
            for cell in row:
                cell.font = Font(bold=True)
    for index, width in enumerate([42, 18, 14, 14, 14, 14, 14, 14, 14, 14, 14, 14, 14, 16], start=1):
        sheet.column_dimensions[get_column_letter(index)].width = width


def _build_gstr3b_single_workbook(row: dict[str, Any], return_period: str, financial_year_name: str) -> Any:
    try:
        from openpyxl import Workbook
    except ImportError as exc:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=f"openpyxl unavailable: {exc}") from exc

    workbook = Workbook()
    summary = workbook.active
    summary.title = "Summary"
    summary_rows = [
        ["GSTR-3B Summary"],
        [],
        ["Client", row.get("client_name") or ""],
        ["GSTIN", row.get("gstin") or ""],
        ["Legal Name", row.get("legal_name") or ""],
        ["Trade Name", row.get("trade_name") or ""],
        ["Return Period", _gstr3b_period_label(return_period)],
        ["Financial Year", financial_year_name],
        ["ARN", row.get("arn") or ""],
        ["Filing Date", str(row.get("filing_date") or "")],
    ]
    for item in summary_rows:
        summary.append(item)

    outward = workbook.create_sheet("3.1 Outward Supplies")
    for item in [
        ["3.1 Details of Outward Supplies and Inward Supplies liable to Reverse Charge"],
        [],
        ["Nature of Supplies", "Taxable Value", "IGST", "CGST", "SGST/UTGST", "CESS"],
        [
            "(a) Outward taxable supplies",
            row.get("outward_taxable_value") or 0,
            row.get("outward_taxable_igst") or 0,
            row.get("outward_taxable_cgst") or 0,
            row.get("outward_taxable_sgst") or 0,
            row.get("outward_taxable_cess") or 0,
        ],
        [
            "(b) Outward taxable supplies (zero rated)",
            row.get("outward_zero_rated_value") or row.get("outward_zero_rated") or 0,
            row.get("outward_zero_rated_igst") or 0,
            "",
            "",
            "",
        ],
        [
            "(c) Other outward supplies (Nil rated, exempted)",
            row.get("outward_nil_rated_value") or 0,
            row.get("outward_nil_rated_igst") or 0,
            row.get("outward_nil_rated_cgst") or 0,
            row.get("outward_nil_rated_sgst") or 0,
            row.get("outward_nil_rated_cess") or 0,
        ],
        [
            "(d) Inward supplies (liable to reverse charge)",
            row.get("inward_reverse_charge_value") or 0,
            row.get("inward_reverse_charge_igst") or 0,
            row.get("inward_reverse_charge_cgst") or 0,
            row.get("inward_reverse_charge_sgst") or 0,
            row.get("inward_reverse_charge_cess") or 0,
        ],
        ["(e) Non-GST outward supplies", row.get("non_gst_outward") or 0, "", "", "", ""],
    ]:
        outward.append(item)

    itc = workbook.create_sheet("4. Eligible ITC")
    for item in [
        ["4. Eligible ITC"],
        [],
        ["Details", "IGST", "CGST", "SGST/UTGST", "CESS"],
        ["(A) ITC Available"],
        ["(1) Import of goods", row.get("itc_import_goods_igst") or 0, row.get("itc_import_goods_cgst") or 0, row.get("itc_import_goods_sgst") or 0, row.get("itc_import_goods_cess") or 0],
        ["(2) Import of services", row.get("itc_import_services_igst") or 0, row.get("itc_import_services_cgst") or 0, row.get("itc_import_services_sgst") or 0, row.get("itc_import_services_cess") or 0],
        ["(3) Inward supplies liable to RCM", row.get("itc_reverse_charge_igst") or 0, row.get("itc_reverse_charge_cgst") or 0, row.get("itc_reverse_charge_sgst") or 0, row.get("itc_reverse_charge_cess") or 0],
        ["(4) Inward supplies from ISD", row.get("itc_isd_igst") or 0, row.get("itc_isd_cgst") or 0, row.get("itc_isd_sgst") or 0, row.get("itc_isd_cess") or 0],
        ["(5) All other ITC", row.get("itc_other_igst") or 0, row.get("itc_other_cgst") or 0, row.get("itc_other_sgst") or 0, row.get("itc_other_cess") or 0],
        ["Total ITC Available", row.get("itc_igst") or 0, row.get("itc_cgst") or 0, row.get("itc_sgst") or 0, row.get("itc_cess") or 0],
        [],
        ["(B) ITC Reversed"],
        ["(1) As per rules 42 & 43", row.get("itc_reversed_igst") or 0, row.get("itc_reversed_cgst") or 0, row.get("itc_reversed_sgst") or 0, row.get("itc_reversed_cess") or 0],
        ["(2) Others", row.get("itc_reversed_other_igst") or 0, row.get("itc_reversed_other_cgst") or 0, row.get("itc_reversed_other_sgst") or 0, row.get("itc_reversed_other_cess") or 0],
        [],
        ["(C) Net ITC Available", row.get("itc_net_igst") or 0, row.get("itc_net_cgst") or 0, row.get("itc_net_sgst") or 0, row.get("itc_net_cess") or 0],
        [],
        ["(D) Ineligible ITC"],
        ["(1) As per section 17(5)", row.get("itc_ineligible_igst") or 0, row.get("itc_ineligible_cgst") or 0, row.get("itc_ineligible_sgst") or 0, row.get("itc_ineligible_cess") or 0],
        ["(2) Others", row.get("itc_ineligible_other_igst") or 0, row.get("itc_ineligible_other_cgst") or 0, row.get("itc_ineligible_other_sgst") or 0, row.get("itc_ineligible_other_cess") or 0],
    ]:
        itc.append(item)

    payment = workbook.create_sheet("6.1 Payment")
    for item in [
        ["6.1 Payment of Tax"],
        [],
        ["Description", "Tax Payable", "Paid through ITC", "Paid in Cash", "Total Tax Paid"],
        ["Integrated Tax", row.get("tax_payable_igst") or 0, row.get("tax_paid_itc_igst") or 0, row.get("tax_paid_cash_igst") or 0, _number_value(row.get("tax_paid_itc_igst")) + _number_value(row.get("tax_paid_cash_igst"))],
        ["Central Tax", row.get("tax_payable_cgst") or 0, row.get("tax_paid_itc_cgst") or 0, row.get("tax_paid_cash_cgst") or 0, _number_value(row.get("tax_paid_itc_cgst")) + _number_value(row.get("tax_paid_cash_cgst"))],
        ["State/UT Tax", row.get("tax_payable_sgst") or 0, row.get("tax_paid_itc_sgst") or 0, row.get("tax_paid_cash_sgst") or 0, _number_value(row.get("tax_paid_itc_sgst")) + _number_value(row.get("tax_paid_cash_sgst"))],
        ["Cess", row.get("tax_payable_cess") or 0, row.get("tax_paid_itc_cess") or 0, row.get("tax_paid_cash_cess") or 0, _number_value(row.get("tax_paid_itc_cess")) + _number_value(row.get("tax_paid_cash_cess"))],
        [],
        ["Interest & Late Fee"],
        ["Description", "IGST", "CGST", "SGST/UTGST", "CESS"],
        ["Interest", row.get("interest_igst") or 0, row.get("interest_cgst") or 0, row.get("interest_sgst") or 0, row.get("interest_cess") or 0],
        ["Late Fee", "", row.get("late_fee_cgst") or 0, row.get("late_fee_sgst") or 0, ""],
    ]:
        payment.append(item)

    for sheet in workbook.worksheets:
        _style_gstr3b_sheet(sheet)
    return workbook


def _build_gstr3b_monthly_workbook(rows: list[dict[str, Any]], months: list[dict[str, str]], client_name: str, financial_year_name: str) -> Any:
    try:
        from openpyxl import Workbook
    except ImportError as exc:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=f"openpyxl unavailable: {exc}") from exc

    records_by_period = {str(row.get("return_period")): row for row in rows if row.get("return_period")}

    def value(period: str, field: str) -> float:
        return _number_value((records_by_period.get(period) or {}).get(field))

    def row_total(field: str) -> float:
        return sum(value(str(month["period"]), field) for month in months)

    def metric(label: str, field: str) -> list[Any]:
        return [label, *[value(str(month["period"]), field) for month in months], row_total(field)]

    header = ["Particulars", *[month["label"] for month in months], "Total"]
    data_rows: list[list[Any]] = [
        ["GSTR-3B Month-on-Month Summary"],
        [f"Client: {client_name}"],
        [f"Financial Year: {financial_year_name}"],
        [],
        ["3.1 OUTWARD SUPPLIES", *["" for _ in range(len(months) + 1)]],
        header,
        metric("(a) Outward taxable supplies - Taxable Value", "outward_taxable_value"),
        metric("    IGST", "outward_taxable_igst"),
        metric("    CGST", "outward_taxable_cgst"),
        metric("    SGST/UTGST", "outward_taxable_sgst"),
        metric("    CESS", "outward_taxable_cess"),
        [],
        metric("(b) Zero Rated - Taxable Value", "outward_zero_rated"),
        metric("    IGST", "outward_zero_rated_igst"),
        [],
        metric("(d) Inward RCM - Taxable Value", "inward_reverse_charge_value"),
        metric("    IGST", "inward_reverse_charge_igst"),
        metric("    CGST", "inward_reverse_charge_cgst"),
        metric("    SGST/UTGST", "inward_reverse_charge_sgst"),
        [],
        ["4. ELIGIBLE ITC", *["" for _ in range(len(months) + 1)]],
        header,
        metric("(A) ITC Available - IGST", "itc_igst"),
        metric("(A) ITC Available - CGST", "itc_cgst"),
        metric("(A) ITC Available - SGST", "itc_sgst"),
        metric("(A) ITC Available - CESS", "itc_cess"),
        [],
        metric("(C) Net ITC - IGST", "itc_net_igst"),
        metric("(C) Net ITC - CGST", "itc_net_cgst"),
        metric("(C) Net ITC - SGST", "itc_net_sgst"),
        metric("(C) Net ITC - CESS", "itc_net_cess"),
        [],
        ["6.1 PAYMENT OF TAX", *["" for _ in range(len(months) + 1)]],
        header,
        metric("Tax Payable - IGST", "tax_payable_igst"),
        metric("Tax Payable - CGST", "tax_payable_cgst"),
        metric("Tax Payable - SGST", "tax_payable_sgst"),
        metric("Tax Payable - CESS", "tax_payable_cess"),
        [],
        metric("Paid through ITC - IGST", "tax_paid_itc_igst"),
        metric("Paid through ITC - CGST", "tax_paid_itc_cgst"),
        metric("Paid through ITC - SGST", "tax_paid_itc_sgst"),
        metric("Paid through ITC - CESS", "tax_paid_itc_cess"),
        [],
        metric("Paid in Cash - IGST", "tax_paid_cash_igst"),
        metric("Paid in Cash - CGST", "tax_paid_cash_cgst"),
        metric("Paid in Cash - SGST", "tax_paid_cash_sgst"),
        metric("Paid in Cash - CESS", "tax_paid_cash_cess"),
        [],
        metric("Interest - IGST", "interest_igst"),
        metric("Interest - CGST", "interest_cgst"),
        metric("Interest - SGST", "interest_sgst"),
        metric("Late Fee - CGST", "late_fee_cgst"),
        metric("Late Fee - SGST", "late_fee_sgst"),
    ]

    workbook = Workbook()
    sheet = workbook.active
    sheet.title = "GSTR-3B Monthly"
    for item in data_rows:
        sheet.append(item)
    _style_gstr3b_sheet(sheet)
    return workbook


EINVOICE_PERIOD_DATE_EXPR = "COALESCE(invoice_date, to_date(return_period, 'MMYYYY'))"


def _einvoice_signed_amount_sql(column: str) -> str:
    signal = "LOWER(CONCAT_WS(' ', note_type, document_type, invoice_type, note_number, invoice_number))"
    credit = (
        f"(UPPER(COALESCE(note_type, '')) = 'C' OR {signal} ~ '\\m(credit|cr[ ._-]?note|cn|crn)\\M' "
        "OR COALESCE(taxable_value, 0) < 0 OR COALESCE(invoice_value, 0) < 0)"
    )
    debit = f"(UPPER(COALESCE(note_type, '')) = 'D' OR {signal} ~ '\\m(debit|dr[ ._-]?note|dn|dbn)\\M')"
    value = f"COALESCE({column}, 0)"
    return f"CASE WHEN {debit} THEN ABS({value}) WHEN {credit} THEN -ABS({value}) ELSE {value} END"


def _append_einvoice_filters(
    filters: list[str],
    params: dict[str, Any],
    query: Any,
    scope: GstinScope,
    *,
    include_document_filters: bool = False,
) -> None:
    return_period = str(query.get("returnPeriod") or query.get("return_period") or "").strip()
    if return_period:
        filters.append("return_period = :return_period")
        params["return_period"] = return_period
    start_date = str(query.get("start_date") or query.get("startDate") or "").strip()
    if start_date:
        filters.append(f"{EINVOICE_PERIOD_DATE_EXPR} >= CAST(:start_date AS date)")
        params["start_date"] = start_date
    end_date = str(query.get("end_date") or query.get("endDate") or "").strip()
    if end_date:
        filters.append(f"{EINVOICE_PERIOD_DATE_EXPR} <= CAST(:end_date AS date)")
        params["end_date"] = end_date
    financial_year_id = _query_financial_year_id(query)
    if financial_year_id:
        filters.append("(financial_year_id = :financial_year_id OR financial_year_id IS NULL)")
        params["financial_year_id"] = financial_year_id
    _append_return_gstin_scope(filters, params, scope)
    if include_document_filters:
        document_type = str(query.get("document_type") or query.get("documentType") or "").strip()
        if document_type:
            filters.append("document_type = :document_type")
            params["document_type"] = document_type
        section = str(query.get("section") or "all").strip().lower()
        if section == "b2b":
            filters.append("COALESCE(UPPER(document_type), UPPER(invoice_type), '') NOT IN ('CDNR', 'CDNUR', 'EXP')")
        elif section in {"cdnr", "cdnur", "exp"}:
            filters.append("COALESCE(UPPER(document_type), UPPER(invoice_type)) = :section")
            params["section"] = section.upper()


def _fingerprint_string(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, datetime):
        return value.date().isoformat().upper()
    if isinstance(value, date):
        return value.isoformat().upper()
    if isinstance(value, float) and value.is_integer():
        return str(int(value)).upper()
    return str(value).strip().upper()


def _create_import_fingerprint(parts: list[Any]) -> str:
    payload = "|".join(_fingerprint_string(part) for part in parts)
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def _einvoice_build_fingerprint(record: dict[str, Any], gstin_id: int | None) -> str:
    return _create_import_fingerprint(
        [
            gstin_id or "",
            record.get("document_type") or "",
            record.get("receiver_gstin") or "",
            record.get("invoice_number") or record.get("note_number") or "",
            record.get("invoice_date") or record.get("note_date") or "",
            record.get("taxable_value") or 0,
            record.get("igst") or 0,
            record.get("cgst") or 0,
            record.get("sgst") or 0,
            record.get("cess") or 0,
            record.get("irn") or "",
        ]
    )


def _einvoice_parse_number(value: Any, fallback: float | None = 0.0) -> float | None:
    if value is None or value == "":
        return fallback
    if isinstance(value, (int, float)):
        return float(value) if value == value else fallback
    text_value = str(value).strip()
    if not text_value:
        return fallback
    negative = False
    if re.match(r"^\(.*\)$", text_value):
        negative = True
        text_value = text_value[1:-1]
    if re.search(r"-\s*$", text_value):
        negative = True
        text_value = re.sub(r"-\s*$", "", text_value)
    if re.search(r"\b(CR|CREDIT)\b", text_value, flags=re.IGNORECASE):
        negative = True
    text_value = re.sub(r"\b(CR|CREDIT|DR|DEBIT)\b", "", text_value, flags=re.IGNORECASE)
    text_value = re.sub(r"[^0-9.\-+]", "", text_value)
    try:
        parsed = float(text_value)
    except ValueError:
        return fallback
    return -abs(parsed) if negative else parsed


def _einvoice_parse_date_value(value: Any) -> str | None:
    if value is None or value == "":
        return None
    if isinstance(value, datetime):
        return value.date().isoformat()
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, (int, float)):
        try:
            from openpyxl.utils.datetime import from_excel

            parsed = from_excel(value)
            return parsed.date().isoformat() if isinstance(parsed, datetime) else parsed.isoformat()
        except Exception:
            return None
    text_value = str(value).strip()
    if not text_value:
        return None
    if " " in text_value:
        text_value = text_value.split(" ")[0]
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", text_value):
        return text_value
    ymd = re.match(r"^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$", text_value)
    if ymd:
        return f"{ymd.group(1)}-{ymd.group(2).zfill(2)}-{ymd.group(3).zfill(2)}"
    dmy = re.match(r"^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$", text_value)
    if dmy:
        year = dmy.group(3)
        if len(year) == 2:
            year = f"19{year}" if int(year) >= 50 else f"20{year}"
        return f"{year}-{dmy.group(2).zfill(2)}-{dmy.group(1).zfill(2)}"
    dmmmy = re.match(r"^(\d{1,2})-([A-Za-z]{3})-(\d{4})$", text_value)
    if dmmmy:
        month = {
            "jan": "01",
            "feb": "02",
            "mar": "03",
            "apr": "04",
            "may": "05",
            "jun": "06",
            "jul": "07",
            "aug": "08",
            "sep": "09",
            "oct": "10",
            "nov": "11",
            "dec": "12",
        }.get(dmmmy.group(2).lower())
        if month:
            return f"{dmmmy.group(3)}-{month}-{dmmmy.group(1).zfill(2)}"
    return None


def _einvoice_normalize_return_period(value: Any) -> str | None:
    text_value = str(value or "").strip()
    if not text_value:
        return None
    if re.fullmatch(r"\d{6}", text_value):
        return text_value
    mmyyyy = re.match(r"^(\d{2})[/-](\d{4})$", text_value)
    if mmyyyy:
        return f"{mmyyyy.group(1)}{mmyyyy.group(2)}"
    mmmyyyy = re.match(r"^([A-Za-z]{3})[/-](\d{4})$", text_value)
    if mmmyyyy:
        month = {
            "jan": "01",
            "feb": "02",
            "mar": "03",
            "apr": "04",
            "may": "05",
            "jun": "06",
            "jul": "07",
            "aug": "08",
            "sep": "09",
            "oct": "10",
            "nov": "11",
            "dec": "12",
        }.get(mmmyyyy.group(1).lower())
        if month:
            return f"{month}{mmmyyyy.group(2)}"
    return None


def _einvoice_return_period_from_date(value: Any) -> str | None:
    parsed = _einvoice_parse_date_value(value)
    if not parsed:
        return None
    parts = parsed.split("-")
    if len(parts) < 2:
        return None
    return f"{parts[1].zfill(2)}{parts[0]}"


def _einvoice_normalize_header_key(value: Any) -> str:
    return re.sub(r"[^a-z0-9]", "", str(value or "").lower())


def _einvoice_has_cell_value(value: Any) -> bool:
    return value is not None and str(value).strip() != ""


def _einvoice_find_header_row_index(rows: list[list[Any]], aliases: list[str], fallback: int = 3) -> int:
    wanted = {_einvoice_normalize_header_key(alias) for alias in aliases if _einvoice_normalize_header_key(alias)}
    best_index = fallback
    best_hits = 0
    for index, row in enumerate(rows[:20]):
        hits = sum(1 for cell in row if _einvoice_normalize_header_key(cell) in wanted)
        if hits > best_hits:
            best_index = index
            best_hits = hits
    return best_index if best_hits >= 2 else fallback


def _einvoice_sheet_dict_rows(rows: list[list[Any]], header_aliases: list[str]) -> list[dict[str, Any]]:
    if not rows:
        return []
    header_index = _einvoice_find_header_row_index(rows, header_aliases)
    if header_index >= len(rows):
        return []
    headers = [str(cell or "").strip() for cell in rows[header_index]]
    dict_rows: list[dict[str, Any]] = []
    for values in rows[header_index + 1 :]:
        row: dict[str, Any] = {}
        for index, header in enumerate(headers):
            if not header:
                continue
            if header not in row:
                row[header] = values[index] if index < len(values) else ""
        if any(_einvoice_has_cell_value(value) for value in row.values()):
            dict_rows.append(row)
    return dict_rows


def _einvoice_get_row_value(row: dict[str, Any], aliases: list[str], fallback: Any = "") -> Any:
    lookup: dict[str, Any] = {}
    for key, value in row.items():
        normalized = _einvoice_normalize_header_key(key)
        if normalized and normalized not in lookup:
            lookup[normalized] = value
    for alias in aliases:
        if alias in row and _einvoice_has_cell_value(row[alias]):
            return row[alias]
        normalized = _einvoice_normalize_header_key(alias)
        if normalized and _einvoice_has_cell_value(lookup.get(normalized)):
            return lookup[normalized]
    return fallback


def _einvoice_find_sheet(sheets: dict[str, list[list[Any]]], names: list[str]) -> str | None:
    target = {name.lower() for name in names}
    return next((sheet for sheet in sheets if sheet.lower() in target), None)


def _einvoice_find_sheet_by_predicate(sheets: dict[str, list[list[Any]]], predicate) -> str | None:
    for sheet in sheets:
        normalized = _einvoice_normalize_header_key(sheet)
        if normalized == "readme":
            continue
        if predicate(normalized, sheet):
            return sheet
    return None


def _einvoice_infer_invoice_document_type(supply_type: Any) -> str:
    normalized = re.sub(r"\s+", "", str(supply_type or "").upper())
    return "EXP" if normalized.startswith("EXP") else "B2B"


def _einvoice_infer_credit_document_type(receiver_gstin: Any) -> str:
    return "CDNR" if receiver_gstin else "CDNUR"


def _einvoice_json_safe(value: Any) -> Any:
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    if isinstance(value, dict):
        return {str(key): _einvoice_json_safe(item) for key, item in value.items()}
    if isinstance(value, list):
        return [_einvoice_json_safe(item) for item in value]
    return value


def _einvoice_load_sheets(content: bytes, filename: str) -> dict[str, list[list[Any]]]:
    suffix = Path(filename or "").suffix.lower()
    if suffix in {".xlsx", ".xlsm"}:
        from openpyxl import load_workbook

        workbook = load_workbook(io.BytesIO(content), data_only=True, read_only=True)
        return {
            sheet_name: [list(row) for row in workbook[sheet_name].iter_rows(values_only=True)]
            for sheet_name in workbook.sheetnames
        }
    if suffix == ".xls":
        import xlrd

        workbook = xlrd.open_workbook(file_contents=content)
        sheets: dict[str, list[list[Any]]] = {}
        for sheet in workbook.sheets():
            rows: list[list[Any]] = []
            for row_index in range(sheet.nrows):
                values: list[Any] = []
                for col_index in range(sheet.ncols):
                    cell = sheet.cell(row_index, col_index)
                    if cell.ctype == xlrd.XL_CELL_DATE:
                        try:
                            values.append(xlrd.xldate.xldate_as_datetime(cell.value, workbook.datemode))
                        except Exception:
                            values.append(cell.value)
                    else:
                        values.append(cell.value)
                rows.append(values)
            sheets[sheet.name] = rows
        return sheets
    if suffix == ".csv":
        try:
            text_value = content.decode("utf-8-sig")
        except UnicodeDecodeError:
            text_value = content.decode("cp1252", errors="replace")
        rows = [row for row in csv.reader(io.StringIO(text_value))]
        return {Path(filename or "csv").stem or "CSV": rows}
    raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Only Excel and CSV files are allowed.")


def _einvoice_extract_readme_info(sheets: dict[str, list[list[Any]]]) -> dict[str, str | None]:
    readme_name = _einvoice_find_sheet(sheets, ["Read me", "Readme", "README"])
    if not readme_name:
        return {"gstin": None, "taxPeriod": None}
    gstin = None
    tax_period = None
    for row in sheets.get(readme_name, []):
        label = str(row[0] if row else "").lower().strip()
        if label == "gstin":
            gstin = next((row[index] for index in (2, 1, 3) if index < len(row) and _einvoice_has_cell_value(row[index])), None)
        if label in {"tax period", "period"}:
            tax_period = next((row[index] for index in (2, 1, 3) if index < len(row) and _einvoice_has_cell_value(row[index])), None)
    return {
        "gstin": str(gstin).strip() if gstin else None,
        "taxPeriod": _einvoice_normalize_return_period(tax_period),
    }


def _parse_einvoice_workbook(content: bytes, filename: str) -> dict[str, Any]:
    sheets = _einvoice_load_sheets(content, filename)
    readme = _einvoice_extract_readme_info(sheets)
    records: list[dict[str, Any]] = []

    b2b_sheet_name = _einvoice_find_sheet(sheets, ["b2b, sez, de", "B2B, SEZ, DE", "B2B"])
    generated_invoice_sheet_name = _einvoice_find_sheet_by_predicate(
        sheets,
        lambda sheet, _raw: sheet.startswith("invoices") and ("b2b" in sheet or "exp" in sheet),
    )
    cdnr_sheet_name = _einvoice_find_sheet(sheets, ["cdnr", "CDNR"])
    generated_cdn_sheet_name = _einvoice_find_sheet_by_predicate(
        sheets,
        lambda sheet, _raw: sheet not in {"cdnr", "cdnur"} and (sheet.startswith("cdn") or "creditdebitnote" in sheet),
    )
    cdnur_sheet_name = _einvoice_find_sheet(sheets, ["cdnur", "CDNUR"])
    exp_sheet_name = _einvoice_find_sheet(sheets, ["exp", "EXP"])
    if len(sheets) == 1 and not any([b2b_sheet_name, generated_invoice_sheet_name, cdnr_sheet_name, cdnur_sheet_name, exp_sheet_name]):
        only_sheet = next(iter(sheets))
        if _einvoice_normalize_header_key(only_sheet) != "readme":
            b2b_sheet_name = only_sheet

    common_header_aliases = [
        "GSTIN/UIN of Recipient",
        "Recipient GSTIN",
        "Invoice number",
        "Invoice Number",
        "Document Number",
        "Invoice date",
        "Invoice Date",
        "Document Date",
        "Note Number",
        "Note Date",
        "IRN",
    ]

    def push_record(record: dict[str, Any]) -> None:
        if not record.get("invoice_number") and not record.get("note_number"):
            return
        record["raw_data"] = _einvoice_json_safe(record.get("raw_data") or record)
        records.append(record)

    tax_period = readme.get("taxPeriod")
    invoice_sheet_name = b2b_sheet_name or generated_invoice_sheet_name
    if invoice_sheet_name:
        for row in _einvoice_sheet_dict_rows(sheets[invoice_sheet_name], common_header_aliases):
            invoice_date = _einvoice_parse_date_value(_einvoice_get_row_value(row, ["Invoice date", "Invoice Date", "Document Date"]))
            supply_type = _einvoice_get_row_value(row, ["Supply Type Code", "Supply Type"])
            push_record(
                {
                    "document_type": _einvoice_infer_invoice_document_type(supply_type),
                    "receiver_gstin": _einvoice_get_row_value(row, ["GSTIN/UIN of Recipient", "Recipient GSTIN"]),
                    "receiver_name": _einvoice_get_row_value(row, ["Receiver Name", "Recipient Name"]),
                    "invoice_number": _einvoice_get_row_value(row, ["Invoice number", "Invoice Number", "Document Number"]),
                    "invoice_date": invoice_date,
                    "invoice_value": _einvoice_parse_number(_einvoice_get_row_value(row, ["Invoice value", "Invoice Value", "Total Invoice Amount"])),
                    "place_of_supply": _einvoice_get_row_value(row, ["Place of Supply"]),
                    "reverse_charge": _einvoice_get_row_value(row, ["Reverse Charge"], None),
                    "applicable_tax_rate_pct": _einvoice_parse_number(_einvoice_get_row_value(row, ["Applicable % of Tax Rate"]), None),
                    "invoice_type": _einvoice_get_row_value(row, ["Invoice Type", "Supply Type Code", "Supply Type"], None),
                    "ecommerce_gstin": _einvoice_get_row_value(row, ["E-Commerce GSTIN"], None),
                    "rate": _einvoice_parse_number(_einvoice_get_row_value(row, ["Rate"]), None),
                    "taxable_value": _einvoice_parse_number(_einvoice_get_row_value(row, ["Taxable Value"])),
                    "igst": _einvoice_parse_number(_einvoice_get_row_value(row, ["Integrated Tax", "IGST"])),
                    "cgst": _einvoice_parse_number(_einvoice_get_row_value(row, ["Central Tax", "CGST"])),
                    "sgst": _einvoice_parse_number(_einvoice_get_row_value(row, ["State/UT Tax", "State Tax", "SGST"])),
                    "cess": _einvoice_parse_number(_einvoice_get_row_value(row, ["Cess Amount", "Cess"])),
                    "irn": _einvoice_get_row_value(row, ["IRN"], None),
                    "irn_date": _einvoice_parse_date_value(_einvoice_get_row_value(row, ["IRN date", "IRN Date"])),
                    "einvoice_status": _einvoice_get_row_value(row, ["E-invoice status", "IRN Status"], None),
                    "gstr1_autopop_date": _einvoice_parse_date_value(
                        _einvoice_get_row_value(row, ["GSTR-1 auto-population/ deletion upon cancellation date"])
                    ),
                    "gstr1_autopop_status": _einvoice_get_row_value(row, ["GSTR-1 auto-population/ deletion status"], None),
                    "gstr1_autopop_error": _einvoice_get_row_value(row, ["Error in auto-population/ deletion"], None),
                    "raw_data": row,
                    "return_period": _einvoice_return_period_from_date(invoice_date) or tax_period,
                }
            )

    registered_cdn_sheet_name = cdnr_sheet_name or generated_cdn_sheet_name
    if registered_cdn_sheet_name:
        for row in _einvoice_sheet_dict_rows(sheets[registered_cdn_sheet_name], common_header_aliases):
            receiver_gstin = _einvoice_get_row_value(row, ["GSTIN/UIN of Recipient", "Recipient GSTIN"])
            note_date = _einvoice_parse_date_value(_einvoice_get_row_value(row, ["Note Date", "Document Date"]))
            note_number = _einvoice_get_row_value(row, ["Note Number", "Document Number"])
            push_record(
                {
                    "document_type": _einvoice_infer_credit_document_type(receiver_gstin),
                    "receiver_gstin": receiver_gstin,
                    "receiver_name": _einvoice_get_row_value(row, ["Receiver Name", "Recipient Name"]),
                    "invoice_number": note_number,
                    "invoice_date": note_date,
                    "invoice_value": _einvoice_parse_number(_einvoice_get_row_value(row, ["Note value", "Note Value", "Total Invoice Amount"])),
                    "place_of_supply": _einvoice_get_row_value(row, ["Place of Supply"]),
                    "reverse_charge": _einvoice_get_row_value(row, ["Reverse Charge"], None),
                    "applicable_tax_rate_pct": _einvoice_parse_number(_einvoice_get_row_value(row, ["Applicable % of Tax Rate"]), None),
                    "note_number": note_number,
                    "note_date": note_date,
                    "note_type": _einvoice_get_row_value(row, ["Note Type", "Document Type"], None),
                    "note_supply_type": _einvoice_get_row_value(row, ["Note Supply Type", "Supply Type Code", "Supply Type"], None),
                    "rate": _einvoice_parse_number(_einvoice_get_row_value(row, ["Rate"]), None),
                    "taxable_value": _einvoice_parse_number(_einvoice_get_row_value(row, ["Taxable Value"])),
                    "igst": _einvoice_parse_number(_einvoice_get_row_value(row, ["Integrated Tax", "IGST"])),
                    "cgst": _einvoice_parse_number(_einvoice_get_row_value(row, ["Central Tax", "CGST"])),
                    "sgst": _einvoice_parse_number(_einvoice_get_row_value(row, ["State/UT Tax", "State Tax", "SGST"])),
                    "cess": _einvoice_parse_number(_einvoice_get_row_value(row, ["Cess Amount", "Cess"])),
                    "irn": _einvoice_get_row_value(row, ["IRN"], None),
                    "irn_date": _einvoice_parse_date_value(_einvoice_get_row_value(row, ["IRN date", "IRN Date"])),
                    "einvoice_status": _einvoice_get_row_value(row, ["E-invoice status", "IRN Status"], None),
                    "gstr1_autopop_date": _einvoice_parse_date_value(
                        _einvoice_get_row_value(row, ["GSTR-1 auto-population/ deletion upon cancellation date"])
                    ),
                    "gstr1_autopop_status": _einvoice_get_row_value(row, ["GSTR-1 auto-population/ deletion status"], None),
                    "gstr1_autopop_error": _einvoice_get_row_value(row, ["Error in auto-population/ deletion"], None),
                    "raw_data": row,
                    "return_period": _einvoice_return_period_from_date(note_date) or tax_period,
                }
            )

    if cdnur_sheet_name:
        for row in _einvoice_sheet_dict_rows(sheets[cdnur_sheet_name], common_header_aliases):
            note_date = _einvoice_parse_date_value(_einvoice_get_row_value(row, ["Note Date", "Document Date"]))
            note_number = _einvoice_get_row_value(row, ["Note Number", "Document Number"])
            push_record(
                {
                    "document_type": "CDNUR",
                    "receiver_gstin": None,
                    "receiver_name": None,
                    "invoice_number": note_number,
                    "invoice_date": note_date,
                    "invoice_value": _einvoice_parse_number(_einvoice_get_row_value(row, ["Note value", "Note Value", "Total Invoice Amount"])),
                    "place_of_supply": _einvoice_get_row_value(row, ["Place of Supply"]),
                    "applicable_tax_rate_pct": _einvoice_parse_number(_einvoice_get_row_value(row, ["Applicable % of Tax Rate"]), None),
                    "note_number": note_number,
                    "note_date": note_date,
                    "note_type": _einvoice_get_row_value(row, ["Note Type", "Document Type"], None),
                    "ur_type": _einvoice_get_row_value(row, ["UR Type"], None),
                    "rate": _einvoice_parse_number(_einvoice_get_row_value(row, ["Rate"]), None),
                    "taxable_value": _einvoice_parse_number(_einvoice_get_row_value(row, ["Taxable Value"])),
                    "igst": _einvoice_parse_number(_einvoice_get_row_value(row, ["Integrated Tax", "IGST"])),
                    "cgst": 0,
                    "sgst": 0,
                    "cess": _einvoice_parse_number(_einvoice_get_row_value(row, ["Cess Amount", "Cess"])),
                    "irn": _einvoice_get_row_value(row, ["IRN"], None),
                    "irn_date": _einvoice_parse_date_value(_einvoice_get_row_value(row, ["IRN date", "IRN Date"])),
                    "einvoice_status": _einvoice_get_row_value(row, ["E-invoice status", "IRN Status"], None),
                    "gstr1_autopop_date": _einvoice_parse_date_value(
                        _einvoice_get_row_value(row, ["GSTR-1 auto-population/ deletion upon cancellation date"])
                    ),
                    "gstr1_autopop_status": _einvoice_get_row_value(row, ["GSTR-1 auto-population/ deletion status"], None),
                    "gstr1_autopop_error": _einvoice_get_row_value(row, ["Error in auto-population/ deletion"], None),
                    "raw_data": row,
                    "return_period": _einvoice_return_period_from_date(note_date) or tax_period,
                }
            )

    if exp_sheet_name:
        for row in _einvoice_sheet_dict_rows(sheets[exp_sheet_name], common_header_aliases):
            invoice_date = _einvoice_parse_date_value(_einvoice_get_row_value(row, ["Invoice Date", "Invoice date", "Document Date"]))
            push_record(
                {
                    "document_type": "EXP",
                    "receiver_gstin": None,
                    "receiver_name": None,
                    "invoice_number": _einvoice_get_row_value(row, ["Invoice Number", "Invoice number", "Document Number"]),
                    "invoice_date": invoice_date,
                    "invoice_value": _einvoice_parse_number(_einvoice_get_row_value(row, ["Invoice value", "Invoice Value", "Total Invoice Amount"])),
                    "export_type": _einvoice_get_row_value(row, ["Export Type", "Supply Type Code", "Supply Type"], None),
                    "port_code": _einvoice_get_row_value(row, ["Port Code"], None),
                    "shipping_bill_number": _einvoice_get_row_value(row, ["Shipping Bill Number"], None),
                    "shipping_bill_date": _einvoice_parse_date_value(_einvoice_get_row_value(row, ["Shipping Bill Date"])),
                    "rate": _einvoice_parse_number(_einvoice_get_row_value(row, ["Rate"]), None),
                    "taxable_value": _einvoice_parse_number(_einvoice_get_row_value(row, ["Taxable Value"])),
                    "igst": _einvoice_parse_number(_einvoice_get_row_value(row, ["Integrated Tax", "IGST"])),
                    "cgst": 0,
                    "sgst": 0,
                    "cess": _einvoice_parse_number(_einvoice_get_row_value(row, ["Cess Amount", "Cess"])),
                    "irn": _einvoice_get_row_value(row, ["IRN"], None),
                    "irn_date": _einvoice_parse_date_value(_einvoice_get_row_value(row, ["IRN date", "IRN Date"])),
                    "einvoice_status": _einvoice_get_row_value(row, ["E-invoice status", "IRN Status"], None),
                    "gstr1_autopop_date": _einvoice_parse_date_value(
                        _einvoice_get_row_value(row, ["GSTR-1 auto-population/ deletion upon cancellation date"])
                    ),
                    "gstr1_autopop_status": _einvoice_get_row_value(row, ["GSTR-1 auto-population/ deletion status"], None),
                    "gstr1_autopop_error": _einvoice_get_row_value(row, ["Error in auto-population/ deletion"], None),
                    "raw_data": row,
                    "return_period": _einvoice_return_period_from_date(invoice_date) or tax_period,
                }
            )

    return {"records": records, "gstin": readme.get("gstin"), "taxPeriod": tax_period}


def _return_period_in_financial_year(return_period: Any, financial_year: dict[str, Any]) -> bool:
    normalized = _einvoice_normalize_return_period(return_period)
    if not normalized:
        return False
    start = _normalize_gst_date(financial_year.get("year_start") or financial_year.get("start_date"))
    end = _normalize_gst_date(financial_year.get("year_end") or financial_year.get("end_date"))
    if not start or not end:
        return False
    try:
        start_date = date.fromisoformat(start)
        end_date = date.fromisoformat(end)
    except ValueError:
        return False
    month = int(normalized[:2])
    year = int(normalized[2:])
    period_date = date(year, month, 1)
    start_month = date(start_date.year, start_date.month, 1)
    end_month = date(end_date.year, end_date.month, 1)
    return start_month <= period_date <= end_month


BOOKS_SALES_SORT_COLUMNS = {
    "invoice_number": "invoice_number",
    "invoice_date": "invoice_date",
    "book_date": "book_date",
    "customer_name": "customer_name",
    "customer_gstin": "customer_gstin",
    "voucher_reference": "voucher_reference",
    "vch_type": "vch_type",
    "taxable_value": "taxable_value",
    "igst": "igst",
    "cgst": "cgst",
    "sgst": "sgst",
    "cess": "cess",
    "invoice_value": "invoice_value",
    "return_period": "return_period",
    "created_at": "created_at",
}
BOOKS_PURCHASE_SORT_COLUMNS = {
    "invoice_number": "invoice_number",
    "invoice_date": "invoice_date",
    "book_voucher_date": "book_voucher_date",
    "supplier_name": "supplier_name",
    "supplier_gstin": "supplier_gstin",
    "book_voucher_number": "book_voucher_number",
    "voucher_type": "voucher_type",
    "taxable_value": "taxable_value",
    "igst": "igst",
    "cgst": "cgst",
    "sgst": "sgst",
    "cess": "cess",
    "invoice_value": "invoice_value",
    "return_period": "return_period",
    "created_at": "created_at",
}
BOOKS_CONFIG = {
    "sales": {
        "table": "books_sales",
        "party_field": "customer_name",
        "gstin_field": "customer_gstin",
        "date_expr": "COALESCE(book_date, invoice_date, to_date(return_period, 'MMYYYY'))",
        "date_column": "book_date",
        "sort_columns": BOOKS_SALES_SORT_COLUMNS,
        "sort_default": "book_date",
    },
    "purchases": {
        "table": "books_purchases",
        "party_field": "supplier_name",
        "gstin_field": "supplier_gstin",
        "date_expr": "COALESCE(book_voucher_date, invoice_date, to_date(return_period, 'MMYYYY'))",
        "date_column": "book_voucher_date",
        "sort_columns": BOOKS_PURCHASE_SORT_COLUMNS,
        "sort_default": "book_voucher_date",
    },
}


def _books_query_text(query: Any, *keys: str) -> str:
    for key in keys:
        value = query.get(key)
        if value is not None:
            return str(value).strip()
    return ""


def _books_parse_bool(value: Any) -> bool | None:
    if value is None or value == "":
        return None
    normalized = str(value).strip().lower()
    if normalized in {"true", "1", "yes", "y"}:
        return True
    if normalized in {"false", "0", "no", "n"}:
        return False
    return None


def _books_parse_number(value: Any, fallback: float | None = None) -> float | None:
    return _einvoice_parse_number(value, fallback)


def _books_sort_column(value: Any, module_key: str) -> str:
    config = BOOKS_CONFIG[module_key]
    key = str(value or "").strip().lower()
    return config["sort_columns"].get(key) or config["sort_default"]


def _books_sort_direction(value: Any) -> str:
    return "ASC" if str(value or "").strip().upper() == "ASC" else "DESC"


def _books_parse_filter_date(value: Any) -> str | None:
    raw = str(value or "").strip()
    if not raw:
        return None
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", raw):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid date format. Use YYYY-MM-DD.")
    try:
        date.fromisoformat(raw)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid date format. Use YYYY-MM-DD.") from exc
    return raw


def _books_validate_date_range(start_date: str | None, end_date: str | None) -> None:
    if start_date and end_date and date.fromisoformat(start_date) > date.fromisoformat(end_date):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Start date cannot be after end date.")


def _books_return_period_from_date(value: Any) -> str | None:
    parsed = _einvoice_parse_date_value(value)
    if not parsed:
        return None
    parts = parsed.split("-")
    if len(parts) < 2:
        return None
    return f"{parts[1].zfill(2)}{parts[0]}"


def _books_body_text(payload: dict[str, Any], key: str) -> str | None:
    if key not in payload:
        return None
    value = payload.get(key)
    if value is None:
        return None
    return str(value)


def _books_payload_get(payload: dict[str, Any], *keys: str) -> Any:
    for key in keys:
        if key in payload:
            return payload.get(key)
    return None


def _books_body_date(payload: dict[str, Any], key: str) -> str | None:
    if key not in payload:
        return None
    return _einvoice_parse_date_value(payload.get(key))


def _books_body_number(payload: dict[str, Any], key: str, fallback: float | None = None) -> float | None:
    if key not in payload:
        return None
    return _books_parse_number(payload.get(key), fallback)


def _books_body_bool(payload: dict[str, Any], key: str, fallback: bool = True) -> bool:
    if key not in payload:
        return fallback
    parsed = _books_parse_bool(payload.get(key))
    if parsed is None:
        return bool(payload.get(key)) if isinstance(payload.get(key), bool) else fallback
    return parsed


def _books_parse_filters(db: Session, company: Company, request: Request, module_key: str) -> dict[str, Any]:
    query = request.query_params
    financial_year_id = _query_financial_year_id(query)
    start_date = _books_parse_filter_date(_books_query_text(query, "start_date", "startDate"))
    end_date = _books_parse_filter_date(_books_query_text(query, "end_date", "endDate"))
    _books_validate_date_range(start_date, end_date)

    raw_gstin_id = _parse_positive_int(_books_query_text(query, "gstin_id", "gstinId"))
    gstin_id: int | None = None
    force_no_rows = False
    if raw_gstin_id:
        row = db.execute(
            text("SELECT id FROM client_gstins WHERE client_id = :client_id AND id = :gstin_id LIMIT 1"),
            {"client_id": int(company.id), "gstin_id": raw_gstin_id},
        ).mappings().first()
        if row:
            gstin_id = int(row["id"])
        else:
            platform_gstin = (
                db.query(EntityGstin)
                .filter(EntityGstin.entity_id == int(company.id), EntityGstin.id == raw_gstin_id)
                .first()
            )
            mapped_gstin = _clean_text(platform_gstin.gstin, uppercase=True) if platform_gstin else ""
            mapped = None
            if mapped_gstin:
                mapped = db.execute(
                    text(
                        """
                        SELECT id
                          FROM client_gstins
                         WHERE client_id = :client_id AND UPPER(COALESCE(gstin, '')) = :gstin
                         LIMIT 1
                        """
                    ),
                    {"client_id": int(company.id), "gstin": mapped_gstin},
                ).mappings().first()
            if mapped:
                gstin_id = int(mapped["id"])
            else:
                force_no_rows = True

    return {
        "financialYearId": financial_year_id,
        "returnPeriod": _books_query_text(query, "returnPeriod", "return_period") or None,
        "startDate": start_date,
        "endDate": end_date,
        "search": _books_query_text(query, "search") or None,
        "invoiceNumber": _books_query_text(query, "invoice_number", "invoiceNumber") or None,
        "partyName": _books_query_text(query, "party_name", "partyName") or None,
        "gstin": _books_query_text(query, "gstin").upper() or None,
        "voucherType": _books_query_text(query, "voucher_type", "voucherType") or None,
        "minTaxable": _books_parse_number(_books_query_text(query, "min_taxable", "minTaxable"), None),
        "maxTaxable": _books_parse_number(_books_query_text(query, "max_taxable", "maxTaxable"), None),
        "gstinId": gstin_id,
        "forceNoRows": force_no_rows,
        "itcEligible": _books_parse_bool(_books_query_text(query, "itc_eligible", "itcEligible"))
        if module_key == "purchases"
        else None,
        "sortBy": _books_sort_column(_books_query_text(query, "sort_by", "sortBy"), module_key),
        "sortDir": _books_sort_direction(_books_query_text(query, "sort_dir", "sortDir")),
    }


def _books_append_where(
    *,
    where_clauses: list[str],
    params: dict[str, Any],
    filters: dict[str, Any],
    module_key: str,
) -> None:
    config = BOOKS_CONFIG[module_key]
    where_clauses.append("financial_year_id = :financial_year_id")
    params["financial_year_id"] = filters["financialYearId"]

    if filters.get("forceNoRows"):
        where_clauses.append("1 = 0")
    if filters.get("returnPeriod"):
        where_clauses.append("return_period = :return_period")
        params["return_period"] = filters["returnPeriod"]
    if filters.get("startDate"):
        where_clauses.append(f"{config['date_expr']} >= CAST(:start_date AS date)")
        params["start_date"] = filters["startDate"]
    if filters.get("endDate"):
        where_clauses.append(f"{config['date_expr']} <= CAST(:end_date AS date)")
        params["end_date"] = filters["endDate"]
    if filters.get("search"):
        where_clauses.append(
            f"""(
              invoice_number ILIKE :search
              OR {config['party_field']} ILIKE :search
              OR {config['gstin_field']} ILIKE :search
              OR {"voucher_reference" if module_key == "sales" else "book_voucher_number"} ILIKE :search
              OR {"vch_type" if module_key == "sales" else "voucher_type"} ILIKE :search
            )"""
        )
        params["search"] = f"%{filters['search']}%"
    if filters.get("invoiceNumber"):
        where_clauses.append("invoice_number ILIKE :invoice_number")
        params["invoice_number"] = f"%{filters['invoiceNumber']}%"
    if filters.get("partyName"):
        where_clauses.append(f"{config['party_field']} ILIKE :party_name")
        params["party_name"] = f"%{filters['partyName']}%"
    if filters.get("gstin"):
        where_clauses.append(f"UPPER(COALESCE({config['gstin_field']}, '')) = :party_gstin")
        params["party_gstin"] = filters["gstin"]
    if filters.get("voucherType"):
        voucher_field = "vch_type" if module_key == "sales" else "voucher_type"
        where_clauses.append(f"{voucher_field} ILIKE :voucher_type")
        params["voucher_type"] = f"%{filters['voucherType']}%"
    if filters.get("minTaxable") is not None:
        where_clauses.append("COALESCE(taxable_value, 0) >= :min_taxable")
        params["min_taxable"] = filters["minTaxable"]
    if filters.get("maxTaxable") is not None:
        where_clauses.append("COALESCE(taxable_value, 0) <= :max_taxable")
        params["max_taxable"] = filters["maxTaxable"]
    if filters.get("gstinId"):
        where_clauses.append("gstin_id = :gstin_id")
        params["gstin_id"] = filters["gstinId"]
    if module_key == "purchases" and filters.get("itcEligible") is not None:
        where_clauses.append("COALESCE(itc_eligible, TRUE) = :itc_eligible")
        params["itc_eligible"] = filters["itcEligible"]


def _books_sales_note_signal_sql(alias: str = "") -> str:
    prefix = f"{alias}." if alias else ""
    return (
        f"LOWER(CONCAT_WS(' ', {prefix}note_type, {prefix}invoice_type, "
        f"{prefix}vch_type, {prefix}voucher_reference, {prefix}invoice_number))"
    )


def _books_sales_credit_note_sql(alias: str = "") -> str:
    prefix = f"{alias}." if alias else ""
    signal = _books_sales_note_signal_sql(alias)
    return (
        f"({signal} ~ '\\m(credit|cr[ ._-]?note|cn)\\M' "
        f"OR COALESCE({prefix}taxable_value, 0) < 0 "
        f"OR COALESCE({prefix}invoice_value, 0) < 0)"
    )


def _books_sales_debit_note_sql(alias: str = "") -> str:
    return f"({_books_sales_note_signal_sql(alias)} ~ '\\m(debit|dr[ ._-]?note|dn)\\M')"


def _books_sales_signed_amount_sql(column: str, alias: str = "") -> str:
    prefix = f"{alias}." if alias else ""
    value = f"COALESCE({prefix}{column}, 0)"
    return f"""CASE
      WHEN {_books_sales_debit_note_sql(alias)} THEN ABS({value})
      WHEN {_books_sales_credit_note_sql(alias)} THEN -ABS({value})
      ELSE {value}
    END"""


def _books_select_fields_sql(module_key: str) -> str:
    config = BOOKS_CONFIG[module_key]
    gstin_field = config["gstin_field"]
    date_expr = config["date_expr"]
    sales_note_fields = ""
    if module_key == "sales":
        sales_note_fields = f""",
    CASE WHEN {_books_sales_credit_note_sql()} AND NOT {_books_sales_debit_note_sql()} THEN TRUE ELSE FALSE END AS is_credit_note,
    CASE WHEN {_books_sales_debit_note_sql()} THEN TRUE ELSE FALSE END AS is_debit_note,
    {_books_sales_signed_amount_sql('invoice_value')} AS signed_invoice_value,
    {_books_sales_signed_amount_sql('taxable_value')} AS signed_taxable_value,
    {_books_sales_signed_amount_sql('igst')} AS signed_igst,
    {_books_sales_signed_amount_sql('cgst')} AS signed_cgst,
    {_books_sales_signed_amount_sql('sgst')} AS signed_sgst,
    {_books_sales_signed_amount_sql('cess')} AS signed_cess"""
    purchase_fields = ", COALESCE(itc_eligible, TRUE) AS itc_eligible_normalized" if module_key == "purchases" else ""
    return f"""
    *,
    CASE
      WHEN COALESCE({gstin_field}, '') = '' THEN FALSE
      ELSE NOT (UPPER({gstin_field}) ~ '^[0-9]{{2}}[A-Z]{{5}}[0-9]{{4}}[A-Z][1-9A-Z]Z[0-9A-Z]$')
    END AS invalid_gstin,
    CASE
      WHEN COALESCE(return_period, '') = '' THEN FALSE
      ELSE return_period <> to_char({date_expr}, 'MMYYYY')
    END AS out_of_period,
    CASE
      WHEN COALESCE(invoice_value, 0) + 1 < (
        COALESCE(taxable_value, 0) +
        COALESCE(igst, 0) +
        COALESCE(cgst, 0) +
        COALESCE(sgst, 0) +
        COALESCE(cess, 0) +
        COALESCE(other_amount, 0)
      ) THEN TRUE ELSE FALSE
    END AS amount_mismatch,
    COUNT(*) OVER (
      PARTITION BY client_id, financial_year_id, return_period,
      LOWER(REGEXP_REPLACE(COALESCE(invoice_number, ''), '[^a-z0-9]', '', 'g')),
      UPPER(REGEXP_REPLACE(COALESCE({gstin_field}, ''), '[^A-Z0-9]', '', 'g'))
    )::int AS duplicate_count
    {sales_note_fields}
    {purchase_fields}
    """


def _books_summary_fields_sql(module_key: str) -> str:
    if module_key == "sales":
        return f"""
      COALESCE(SUM({_books_sales_signed_amount_sql('taxable_value')}), 0) AS total_taxable,
      COALESCE(SUM({_books_sales_signed_amount_sql('igst')}), 0) AS total_igst,
      COALESCE(SUM({_books_sales_signed_amount_sql('cgst')}), 0) AS total_cgst,
      COALESCE(SUM({_books_sales_signed_amount_sql('sgst')}), 0) AS total_sgst,
      COALESCE(SUM({_books_sales_signed_amount_sql('cess')}), 0) AS total_cess,
      COALESCE(SUM({_books_sales_signed_amount_sql('invoice_value')}), 0) AS total_value"""
    return """
      COALESCE(SUM(taxable_value), 0) AS total_taxable,
      COALESCE(SUM(igst), 0) AS total_igst,
      COALESCE(SUM(cgst), 0) AS total_cgst,
      COALESCE(SUM(sgst), 0) AS total_sgst,
      COALESCE(SUM(cess), 0) AS total_cess,
      COALESCE(SUM(invoice_value), 0) AS total_value,
      COALESCE(SUM(CASE WHEN COALESCE(itc_eligible, TRUE) THEN COALESCE(igst,0)+COALESCE(cgst,0)+COALESCE(sgst,0)+COALESCE(cess,0) ELSE 0 END), 0) AS eligible_itc
    """


def _books_load_dataset(
    db: Session,
    *,
    module_key: str,
    client_id: int,
    filters: dict[str, Any],
    page: int,
    limit: int,
    ids: list[int] | None = None,
) -> dict[str, Any]:
    config = BOOKS_CONFIG[module_key]
    params: dict[str, Any] = {"client_id": client_id}
    where_clauses = ["client_id = :client_id"]
    _books_append_where(where_clauses=where_clauses, params=params, filters=filters, module_key=module_key)
    if ids:
        where_clauses.append("id = ANY(:ids)")
        params["ids"] = ids
    where_sql = " AND ".join(where_clauses)

    data_params = dict(params)
    limit_sql = ""
    if limit > 0:
        data_params["limit"] = limit
        data_params["offset"] = (max(1, page) - 1) * limit
        limit_sql = " LIMIT :limit OFFSET :offset"

    records = db.execute(
        text(
            f"""
            SELECT {_books_select_fields_sql(module_key)}
              FROM {config['table']}
             WHERE {where_sql}
             ORDER BY {filters['sortBy']} {filters['sortDir']} NULLS LAST, id DESC
             {limit_sql}
            """
        ),
        data_params,
    ).mappings().all()
    summary = db.execute(
        text(
            f"""
            SELECT
              COUNT(*)::int AS total_invoices,
              {_books_summary_fields_sql(module_key)}
              FROM {config['table']}
             WHERE {where_sql}
            """
        ),
        params,
    ).mappings().first()
    total_row = db.execute(
        text(f"SELECT COUNT(*)::int AS total FROM {config['table']} WHERE {where_sql}"),
        params,
    ).mappings().first()
    total_records = int((total_row or {}).get("total") or 0)
    return {
        "records": [_sql_row_dict(row) for row in records],
        "summary": _sql_row_dict(summary) if summary else None,
        "totalRecords": total_records,
        "pagination": {
            "page": max(1, page),
            "limit": limit if limit > 0 else total_records or len(records) or 25,
            "totalRecords": total_records,
            "totalPages": max(1, (total_records + limit - 1) // limit) if limit > 0 else 1,
        },
    }


BOOKS_SALES_EXPORT_COLUMN_ORDER = [
    "id",
    "client_id",
    "financial_year_id",
    "return_period",
    "gstin_id",
    "invoice_number",
    "invoice_date",
    "book_date",
    "customer_name",
    "customer_gstin",
    "place_of_supply",
    "reverse_charge",
    "applicable_tax_rate_pct",
    "invoice_type",
    "note_type",
    "ecommerce_gstin",
    "other_amount",
    "sales_ledger_name",
    "voucher_reference",
    "vch_type",
    "invoice_value",
    "taxable_value",
    "igst",
    "cgst",
    "sgst",
    "cess",
    "rate",
    "hsn_code",
    "description",
    "fingerprint",
    "created_at",
    "updated_at",
    "invalid_gstin",
    "out_of_period",
    "amount_mismatch",
    "duplicate_count",
]
BOOKS_PURCHASE_EXPORT_COLUMN_ORDER = [
    "id",
    "client_id",
    "financial_year_id",
    "return_period",
    "gstin_id",
    "invoice_number",
    "invoice_date",
    "supplier_name",
    "supplier_gstin",
    "book_voucher_number",
    "voucher_type",
    "book_voucher_date",
    "ledger_name",
    "expense_category",
    "place_of_supply",
    "reverse_charge",
    "applicable_tax_rate_pct",
    "note_type",
    "other_amount",
    "boe_date",
    "boe_number",
    "invoice_value",
    "taxable_value",
    "igst",
    "cgst",
    "sgst",
    "cess",
    "rate",
    "hsn_code",
    "description",
    "itc_eligible",
    "itc_eligible_normalized",
    "fingerprint",
    "created_at",
    "updated_at",
    "invalid_gstin",
    "out_of_period",
    "amount_mismatch",
    "duplicate_count",
]


def _books_parse_ids(value: Any) -> list[int]:
    if isinstance(value, list):
        raw_items = value
    else:
        text_value = str(value or "").strip()
        raw_items = text_value.split(",") if text_value else []
    parsed: list[int] = []
    seen: set[int] = set()
    for item in raw_items:
        item_id = _parse_positive_int(str(item or ""))
        if item_id and item_id not in seen:
            parsed.append(item_id)
            seen.add(item_id)
    return parsed


def _export_scalar(value: Any) -> Any:
    if isinstance(value, (date, datetime)):
        return value.isoformat()
    if isinstance(value, Decimal):
        return float(value)
    if isinstance(value, (dict, list)):
        return json.dumps(value, default=str, separators=(",", ":"))
    return "" if value is None else value


def _ordered_export_rows(rows: list[dict[str, Any]], preferred_columns: list[str]) -> list[dict[str, Any]]:
    preferred = set(preferred_columns)
    ordered_rows: list[dict[str, Any]] = []
    for row in rows:
        ordered: dict[str, Any] = {}
        for column in preferred_columns:
            if column in row:
                ordered[column] = _export_scalar(row.get(column))
        for column, value in row.items():
            if column not in preferred:
                ordered[column] = _export_scalar(value)
        ordered_rows.append(ordered)
    return ordered_rows


def _rows_to_csv_response(rows: list[dict[str, Any]], filename: str) -> StreamingResponse:
    buffer = io.StringIO()
    if rows:
        writer = csv.DictWriter(buffer, fieldnames=list(rows[0].keys()), lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)
    safe_name = re.sub(r"[^A-Za-z0-9_.-]+", "_", filename).strip("_") or "export.csv"
    if not safe_name.lower().endswith(".csv"):
        safe_name += ".csv"
    return StreamingResponse(
        io.BytesIO(buffer.getvalue().encode("utf-8")),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{safe_name}"'},
    )


def _rows_to_xlsx_workbook(sheets: dict[str, list[dict[str, Any]]]) -> Any:
    try:
        from openpyxl import Workbook
        from openpyxl.styles import Font, PatternFill
        from openpyxl.utils import get_column_letter
    except ImportError as exc:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=f"openpyxl unavailable: {exc}") from exc

    workbook = Workbook()
    default_sheet = workbook.active
    first = True
    for sheet_name, rows in sheets.items():
        sheet = default_sheet if first else workbook.create_sheet()
        first = False
        sheet.title = re.sub(r"[:\\/?*\[\]]+", "_", sheet_name)[:31] or "Sheet"
        headers = list(rows[0].keys()) if rows else []
        if headers:
            sheet.append(headers)
            for cell in sheet[1]:
                cell.font = Font(bold=True, color="FFFFFFFF")
                cell.fill = PatternFill("solid", fgColor="FF37474F")
            for row in rows:
                sheet.append([_export_scalar(row.get(header)) for header in headers])
            for column_index, header in enumerate(headers, start=1):
                max_width = min(48, max(len(str(header)) + 2, 12))
                sheet.column_dimensions[get_column_letter(column_index)].width = max_width
            sheet.freeze_panes = "A2"
    return workbook


def _rows_to_xlsx_response(rows: list[dict[str, Any]], sheet_name: str, filename: str) -> StreamingResponse:
    return _xlsx_stream_response(_rows_to_xlsx_workbook({sheet_name: rows}), filename)


def _books_selected_gstin_id(
    db: Session,
    company: Company,
    request: Request,
    payload: dict[str, Any],
) -> int | None:
    requested_id = _parse_positive_int(str(payload.get("gstin_id") or payload.get("gstinId") or ""))
    gstin_payload = {
        "gstinId": requested_id,
        "selectedGstin": payload.get("selectedGstin") or payload.get("selected_gstin") or payload.get("gstinNumber"),
        "selected_gstin": payload.get("selected_gstin"),
    }
    scope = _resolve_return_gstin_scope(
        db,
        company,
        request,
        gstin_payload,
        requested_gstin_id=requested_id,
        fallback_to_primary=True,
    )
    if scope.gstin_id:
        row = db.execute(
            text("SELECT id FROM client_gstins WHERE client_id = :client_id AND id = :gstin_id LIMIT 1"),
            {"client_id": int(company.id), "gstin_id": scope.gstin_id},
        ).mappings().first()
        if row:
            return int(row["id"])
    if _has_requested_gstin_scope(request, gstin_payload, requested_gstin_id=requested_id):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Selected GSTIN does not belong to selected client.")
    return None


def _books_scoped_record(
    db: Session,
    request: Request,
    user: LocalAuthUser,
    *,
    table_name: str,
    record_id: int,
) -> dict[str, Any]:
    row = db.execute(
        text(f"SELECT id, client_id FROM {table_name} WHERE id = :record_id LIMIT 1"),
        {"record_id": record_id},
    ).mappings().first()
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Record not found.")
    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    _company_or_404(db, workspace.id, int(row["client_id"]))
    return _sql_row_dict(row)


BOOKS_GSTR1_JSON_VERSION = "GST3.2.2"
BOOKS_GSTR1_B2CL_INVOICE_THRESHOLD = 250000
BOOKS_GSTR1_STATE_NAME_TO_CODE = {
    re.sub(r"[^a-z0-9]+", "", name.lower()): code
    for code, name in GSTR1_STATE_CODE_TO_NAME.items()
}


def _books_gstr1_round_money(value: Any) -> float:
    parsed = _books_parse_number(value, 0)
    return round(float(parsed or 0), 2)


def _books_gstr1_normalize_token(value: Any) -> str:
    return re.sub(r"[^a-z0-9]+", "", str(value or "").strip().lower())


def _books_gstr1_normalize_gstin(value: Any) -> str:
    gstin = _clean_text(value, uppercase=True)
    return gstin if GSTIN_RE.match(gstin) else ""


def _books_gstr1_format_date(value: Any) -> str:
    parsed = _einvoice_parse_date_value(value)
    if parsed:
        try:
            return date.fromisoformat(parsed).strftime("%d-%m-%Y")
        except ValueError:
            return parsed
    text_value = str(value or "").strip()
    dmy = re.match(r"^(\d{2})-(\d{2})-(\d{4})", text_value)
    return f"{dmy.group(1)}-{dmy.group(2)}-{dmy.group(3)}" if dmy else text_value


def _books_gstr1_resolve_state_code(value: Any, fallback_code: str = "") -> str:
    raw = str(value or "").strip()
    if not raw:
        return fallback_code
    code_match = re.match(r"^([0-9]{2})", raw)
    if code_match and code_match.group(1) in GSTR1_STATE_CODE_TO_NAME:
        return code_match.group(1)
    return BOOKS_GSTR1_STATE_NAME_TO_CODE.get(_books_gstr1_normalize_token(raw), fallback_code)


def _books_gstr1_sale_pos_code(row: dict[str, Any], supplier_state_code: str) -> str:
    customer_gstin = _books_gstr1_normalize_gstin(row.get("customer_gstin"))
    fallback = customer_gstin[:2] if customer_gstin else supplier_state_code
    return _books_gstr1_resolve_state_code(row.get("place_of_supply"), fallback)


def _books_gstr1_invoice_value(row: dict[str, Any], *, absolute: bool = False) -> float:
    calculated = sum(
        _books_gstr1_round_money(row.get(field))
        for field in ("taxable_value", "igst", "cgst", "sgst", "cess", "other_amount")
    )
    value = _books_gstr1_round_money(row.get("invoice_value")) or _books_gstr1_round_money(calculated)
    return abs(value) if absolute else value


def _books_gstr1_note_kind(row: dict[str, Any]) -> str | None:
    signal = " ".join(
        str(row.get(field) or "").lower()
        for field in ("note_type", "invoice_type", "vch_type", "voucher_reference", "invoice_number")
    )
    if re.search(r"\b(credit|cr[ ._-]?note|cn)\b", signal):
        return "C"
    if re.search(r"\b(debit|dr[ ._-]?note|dn)\b", signal):
        return "D"
    if _books_gstr1_round_money(row.get("taxable_value")) < 0 or _books_gstr1_round_money(row.get("invoice_value")) < 0:
        return "C"
    return None


def _books_gstr1_signed_amount(row: dict[str, Any], field: str, note_kind: str | None) -> float:
    value = _books_gstr1_round_money(row.get(field))
    if note_kind == "C" and value > 0:
        return -value
    if note_kind == "D" and value < 0:
        return abs(value)
    return value


def _books_gstr1_rate(row: dict[str, Any]) -> float:
    return _books_gstr1_round_money(
        row.get("rate") or row.get("tax_rate") or row.get("applicable_tax_rate_pct")
    )


def _books_gstr1_yes_no(value: Any) -> str:
    normalized = str(value or "").strip().lower()
    return "Yes" if normalized in {"yes", "y", "true", "1"} else "No"


def _books_gstr1_item(row: dict[str, Any], index: int, *, absolute: bool = False, sign_multiplier: float = 1) -> dict[str, Any]:
    def amount(field: str) -> float:
        value = _books_gstr1_round_money(row.get(field))
        return abs(value) if absolute else _books_gstr1_round_money(value * sign_multiplier)

    detail: dict[str, Any] = {"txval": amount("taxable_value"), "rt": _books_gstr1_rate(row)}
    taxes = {
        "iamt": amount("igst"),
        "camt": amount("cgst"),
        "samt": amount("sgst"),
        "csamt": amount("cess"),
    }
    detail.update({key: value for key, value in taxes.items() if value != 0})
    return {"num": index, "itm_det": detail}


def _books_gstr1_append_hsn_row(
    bucket: dict[str, dict[str, Any]],
    row: dict[str, Any],
    supply_group: str,
    note_kind: str | None,
) -> None:
    hsn = str(row.get("hsn_code") or "").strip()
    if not hsn:
        return
    rate = _books_gstr1_rate(row)
    key = f"{supply_group}|{hsn}|{rate}"
    current = bucket.setdefault(
        key,
        {
            "hsn_sc": hsn,
            "uqc": "NA",
            "qty": 0,
            "txval": 0,
            "rt": rate,
            "iamt": 0,
            "samt": 0,
            "camt": 0,
            "csamt": 0,
        },
    )
    sign = -1 if note_kind == "C" else 1
    current["txval"] = _books_gstr1_round_money(current["txval"] + abs(_books_gstr1_round_money(row.get("taxable_value"))) * sign)
    current["iamt"] = _books_gstr1_round_money(current["iamt"] + abs(_books_gstr1_round_money(row.get("igst"))) * sign)
    current["camt"] = _books_gstr1_round_money(current["camt"] + abs(_books_gstr1_round_money(row.get("cgst"))) * sign)
    current["samt"] = _books_gstr1_round_money(current["samt"] + abs(_books_gstr1_round_money(row.get("sgst"))) * sign)
    current["csamt"] = _books_gstr1_round_money(current["csamt"] + abs(_books_gstr1_round_money(row.get("cess"))) * sign)


def _books_gstr1_append_doc_issue(
    bucket: dict[int, list[dict[str, Any]]],
    row: dict[str, Any],
    note_kind: str | None,
) -> None:
    invoice_number = str(row.get("invoice_number") or "").strip()
    if not invoice_number:
        return
    doc_num = 4 if note_kind == "D" else 5 if note_kind == "C" else 1
    docs = bucket.setdefault(doc_num, [])
    if any(doc.get("from") == invoice_number and doc.get("to") == invoice_number for doc in docs):
        return
    docs.append({"num": len(docs) + 1, "from": invoice_number, "to": invoice_number, "totnum": 1, "cancel": 0, "net_issue": 1})


def _books_gstr1_json_list(value: Any) -> list[Any] | None:
    if isinstance(value, list):
        return value
    if isinstance(value, str) and value.strip():
        try:
            parsed = json.loads(value)
        except json.JSONDecodeError:
            return None
        return parsed if isinstance(parsed, list) else None
    return None


def _books_gstr1_manual_document_summary(value: Any) -> list[dict[str, Any]] | None:
    items = _books_gstr1_json_list(value)
    if items is None:
        return None
    groups: dict[int, list[dict[str, Any]]] = {}
    for item in items:
        if not isinstance(item, dict):
            continue
        doc_num = _parse_positive_int(str(item.get("docNum") or item.get("doc_num") or item.get("docType") or item.get("doc_type") or ""))
        if not doc_num or doc_num < 1 or doc_num > 12:
            continue
        from_value = _clean_text(item.get("from") or item.get("srFrom") or item.get("sr_from"))
        to_value = _clean_text(item.get("to") or item.get("srTo") or item.get("sr_to"))
        total = max(0, int(_books_gstr1_round_money(item.get("total") or item.get("totalNumber") or item.get("total_number"))))
        cancelled = max(0, int(_books_gstr1_round_money(item.get("cancelled") or item.get("cancel") or item.get("cancelledNumber"))))
        if not from_value or not to_value or total <= 0:
            continue
        safe_cancelled = min(cancelled, total)
        groups.setdefault(doc_num, []).append(
            {"from": from_value, "to": to_value, "totnum": total, "cancel": safe_cancelled, "net_issue": max(0, total - safe_cancelled)}
        )
    result = [
        {"doc_num": doc_num, "docs": [{"num": index + 1, **doc} for index, doc in enumerate(docs)]}
        for doc_num, docs in sorted(groups.items())
        if docs
    ]
    return result


def _books_gstr1_manual_hsn_summary(value: Any) -> dict[str, list[dict[str, Any]]] | None:
    items = _books_gstr1_json_list(value)
    if items is None:
        return None
    hsn: dict[str, list[dict[str, Any]]] = {"hsn_b2b": [], "hsn_b2c": []}
    for item in items:
        if not isinstance(item, dict):
            continue
        bucket = "hsn_b2b" if _clean_text(item.get("supplyType") or item.get("supply_type"), uppercase=True) == "B2B" else "hsn_b2c"
        hsn_code = _clean_text(item.get("hsnCode") or item.get("hsn_code") or item.get("hsn_sc"))
        taxable_value = _books_gstr1_round_money(item.get("taxableValue") or item.get("taxable_value") or item.get("txval"))
        if not hsn_code or taxable_value <= 0:
            continue
        row = {
            "hsn_sc": hsn_code,
            "uqc": _clean_text(item.get("uqc") or "NA") or "NA",
            "qty": _books_gstr1_round_money(item.get("quantity") or item.get("qty")),
            "txval": taxable_value,
            "rt": _books_gstr1_round_money(item.get("rate") or item.get("rt")),
            "iamt": _books_gstr1_round_money(item.get("igst") or item.get("iamt")),
            "camt": _books_gstr1_round_money(item.get("cgst") or item.get("camt")),
            "samt": _books_gstr1_round_money(item.get("sgst") or item.get("samt")),
            "csamt": _books_gstr1_round_money(item.get("cess") or item.get("csamt")),
        }
        description = _clean_optional_text(item.get("description") or item.get("desc") or item.get("productName") or item.get("product_name"))
        if description:
            row["desc"] = description
        hsn[bucket].append(row)
    hsn["hsn_b2b"] = [{"num": index + 1, **row} for index, row in enumerate(hsn["hsn_b2b"])]
    hsn["hsn_b2c"] = [{"num": index + 1, **row} for index, row in enumerate(hsn["hsn_b2c"])]
    return hsn if hsn["hsn_b2b"] or hsn["hsn_b2c"] else None


def _books_gstr1_finalize_hsn(bucket: dict[str, dict[str, Any]]) -> list[dict[str, Any]]:
    rows = sorted(bucket.values(), key=lambda row: f"{row.get('hsn_sc')}-{row.get('rt')}")
    return [{"num": index + 1, **row} for index, row in enumerate(rows)]


def _books_gstr1_build_json(
    rows: list[dict[str, Any]],
    supplier_profile: dict[str, Any],
    *,
    document_summary: Any = None,
    hsn_summary: Any = None,
) -> dict[str, Any]:
    if not rows:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Select at least one Books Sales transaction.")
    return_periods = sorted({str(row.get("return_period") or "").strip() for row in rows if str(row.get("return_period") or "").strip()})
    if len(return_periods) != 1:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Selected rows must belong to one return period before generating GSTR-1 JSON.",
        )
    unsupported_exports = [row for row in rows if re.search(r"export|exp", str(row.get("invoice_type") or ""), flags=re.IGNORECASE)]
    if unsupported_exports:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Export invoice JSON is not enabled yet. Remove export rows from the selection for this first GSTR-1 JSON flow.",
        )
    invalid_gstins = [
        row for row in rows
        if str(row.get("customer_gstin") or "").strip() and not _books_gstr1_normalize_gstin(row.get("customer_gstin"))
    ]
    if invalid_gstins:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Selected rows include {len(invalid_gstins)} invalid customer GSTIN value(s). Fix or exclude them before generating GSTR-1 JSON.",
        )
    missing_invoice_fields = [
        row for row in rows
        if not str(row.get("invoice_number") or "").strip() or not _books_gstr1_format_date(row.get("invoice_date") or row.get("book_date"))
    ]
    if missing_invoice_fields:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Selected rows include {len(missing_invoice_fields)} row(s) without invoice number or invoice/book date.",
        )

    manual_doc_summary = _books_gstr1_manual_document_summary(document_summary)
    has_manual_doc_summary = manual_doc_summary is not None
    manual_hsn_summary = _books_gstr1_manual_hsn_summary(hsn_summary)
    supplier_gstin = _books_gstr1_normalize_gstin(supplier_profile.get("gstin"))
    supplier_state_code = _books_gstr1_resolve_state_code(supplier_profile.get("state_code"), supplier_gstin[:2])

    b2b_by_gstin: dict[str, dict[str, Any]] = {}
    b2cl_by_pos: dict[str, dict[str, Any]] = {}
    cdnr_by_gstin: dict[str, dict[str, Any]] = {}
    cdnur: list[dict[str, Any]] = []
    b2cs_by_key: dict[str, dict[str, Any]] = {}
    hsn_b2b: dict[str, dict[str, Any]] = {}
    hsn_b2c: dict[str, dict[str, Any]] = {}
    doc_issue_by_type: dict[int, list[dict[str, Any]]] = {}

    for row in rows:
        invoice_number = str(row.get("invoice_number") or "").strip()
        invoice_date = _books_gstr1_format_date(row.get("invoice_date") or row.get("book_date"))
        pos = _books_gstr1_sale_pos_code(row, supplier_state_code)
        supply_type = "INTRA" if pos == supplier_state_code else "INTER"
        customer_gstin = _books_gstr1_normalize_gstin(row.get("customer_gstin"))
        note_kind = _books_gstr1_note_kind(row)
        invoice_value = _books_gstr1_invoice_value(row, absolute=bool(note_kind))
        is_b2c_large = (
            not customer_gstin
            and supply_type == "INTER"
            and abs(_books_gstr1_invoice_value(row, absolute=True)) > BOOKS_GSTR1_B2CL_INVOICE_THRESHOLD
        )
        _books_gstr1_append_hsn_row(hsn_b2b if customer_gstin else hsn_b2c, row, "b2b" if customer_gstin else "b2c", note_kind)
        if not has_manual_doc_summary:
            _books_gstr1_append_doc_issue(doc_issue_by_type, row, note_kind)

        if customer_gstin:
            if note_kind:
                party = cdnr_by_gstin.setdefault(customer_gstin, {"ctin": customer_gstin, "nt": []})
                party["nt"].append(
                    {
                        "ntty": note_kind,
                        "nt_num": invoice_number,
                        "nt_dt": invoice_date,
                        "p_gst": "N",
                        "val": invoice_value,
                        "pos": pos,
                        "rchrg": "Y" if _books_gstr1_yes_no(row.get("reverse_charge")) == "Yes" else "N",
                        "itms": [_books_gstr1_item(row, 1, absolute=True)],
                    }
                )
            else:
                party = b2b_by_gstin.setdefault(customer_gstin, {"ctin": customer_gstin, "inv": []})
                party["inv"].append(
                    {
                        "inum": invoice_number,
                        "idt": invoice_date,
                        "val": invoice_value,
                        "pos": pos,
                        "rchrg": "Y" if _books_gstr1_yes_no(row.get("reverse_charge")) == "Yes" else "N",
                        "inv_typ": "R",
                        "itms": [_books_gstr1_item(row, 1)],
                    }
                )
            continue

        if note_kind and is_b2c_large:
            cdnur.append(
                {
                    "typ": "B2CL",
                    "ntty": note_kind,
                    "nt_num": invoice_number,
                    "nt_dt": invoice_date,
                    "p_gst": "N",
                    "val": invoice_value,
                    "pos": pos,
                    "itms": [_books_gstr1_item(row, 1, absolute=True)],
                }
            )
            continue
        if not note_kind and is_b2c_large:
            state = b2cl_by_pos.setdefault(pos, {"pos": pos, "inv": []})
            state["inv"].append({"inum": invoice_number, "idt": invoice_date, "val": invoice_value, "itms": [_books_gstr1_item(row, 1)]})
            continue

        rate = _books_gstr1_rate(row)
        b2cs_key = f"{supply_type}|{pos}|{rate}|OE"
        summary = b2cs_by_key.setdefault(
            b2cs_key,
            {"sply_ty": supply_type, "rt": rate, "typ": "OE", "pos": pos, "txval": 0, "iamt": 0, "camt": 0, "samt": 0, "csamt": 0},
        )
        summary["txval"] = _books_gstr1_round_money(summary["txval"] + _books_gstr1_signed_amount(row, "taxable_value", note_kind))
        summary["iamt"] = _books_gstr1_round_money(summary["iamt"] + _books_gstr1_signed_amount(row, "igst", note_kind))
        summary["camt"] = _books_gstr1_round_money(summary["camt"] + _books_gstr1_signed_amount(row, "cgst", note_kind))
        summary["samt"] = _books_gstr1_round_money(summary["samt"] + _books_gstr1_signed_amount(row, "sgst", note_kind))
        summary["csamt"] = _books_gstr1_round_money(summary["csamt"] + _books_gstr1_signed_amount(row, "cess", note_kind))

    payload: dict[str, Any] = {
        "gstin": supplier_gstin,
        "fp": return_periods[0],
        "version": BOOKS_GSTR1_JSON_VERSION,
        "hash": "hash",
    }
    b2b = sorted(b2b_by_gstin.values(), key=lambda row: row["ctin"])
    b2cl = sorted(b2cl_by_pos.values(), key=lambda row: row["pos"])
    cdnr = sorted(cdnr_by_gstin.values(), key=lambda row: row["ctin"])
    b2cs_rows: list[dict[str, Any]] = []
    for row in sorted(b2cs_by_key.values(), key=lambda item: f"{item.get('pos')}-{item.get('rt')}"):
        next_row = dict(row)
        for tax_key in ("iamt", "camt", "samt", "csamt"):
            if next_row.get(tax_key) == 0:
                next_row.pop(tax_key, None)
        if next_row.get("txval") != 0 or any(next_row.get(key) for key in ("iamt", "camt", "samt", "csamt")):
            b2cs_rows.append(next_row)
    if b2b:
        payload["b2b"] = b2b
    if b2cl:
        payload["b2cl"] = b2cl
    if b2cs_rows:
        payload["b2cs"] = b2cs_rows
    if cdnr:
        payload["cdnr"] = cdnr
    if cdnur:
        payload["cdnur"] = cdnur

    hsn = {"hsn_b2b": _books_gstr1_finalize_hsn(hsn_b2b), "hsn_b2c": _books_gstr1_finalize_hsn(hsn_b2c)}
    if manual_hsn_summary:
        payload["hsn"] = manual_hsn_summary
    elif hsn["hsn_b2b"] or hsn["hsn_b2c"]:
        payload["hsn"] = hsn

    doc_det = manual_doc_summary if has_manual_doc_summary else [
        {"doc_num": doc_num, "docs": [{"num": index + 1, **doc} for index, doc in enumerate(docs)]}
        for doc_num, docs in sorted(doc_issue_by_type.items())
    ]
    if doc_det:
        payload["doc_issue"] = {"doc_det": doc_det}
    return payload


def _books_gstr1_section_summary(payload: dict[str, Any]) -> dict[str, int]:
    def count_invoices(parties: Any) -> int:
        return sum(len(party.get("inv") or []) for party in parties) if isinstance(parties, list) else 0

    def count_notes(parties: Any) -> int:
        return sum(len(party.get("nt") or []) for party in parties) if isinstance(parties, list) else 0

    doc_det = payload.get("doc_issue", {}).get("doc_det") if isinstance(payload.get("doc_issue"), dict) else []
    return {
        "b2b_parties": len(payload.get("b2b") or []) if isinstance(payload.get("b2b"), list) else 0,
        "b2b_invoices": count_invoices(payload.get("b2b")),
        "b2cl_states": len(payload.get("b2cl") or []) if isinstance(payload.get("b2cl"), list) else 0,
        "b2cl_invoices": count_invoices(payload.get("b2cl")),
        "b2cs_rows": len(payload.get("b2cs") or []) if isinstance(payload.get("b2cs"), list) else 0,
        "cdnr_parties": len(payload.get("cdnr") or []) if isinstance(payload.get("cdnr"), list) else 0,
        "cdnr_notes": count_notes(payload.get("cdnr")),
        "cdnur_notes": len(payload.get("cdnur") or []) if isinstance(payload.get("cdnur"), list) else 0,
        "hsn_b2b_rows": len(payload.get("hsn", {}).get("hsn_b2b") or []) if isinstance(payload.get("hsn"), dict) else 0,
        "hsn_b2c_rows": len(payload.get("hsn", {}).get("hsn_b2c") or []) if isinstance(payload.get("hsn"), dict) else 0,
        "doc_issue_types": len(doc_det) if isinstance(doc_det, list) else 0,
        "doc_issue_rows": sum(len(doc.get("docs") or []) for doc in doc_det) if isinstance(doc_det, list) else 0,
    }


def _books_gstr1_totals(rows: list[dict[str, Any]]) -> dict[str, float]:
    totals = {"taxable": 0.0, "igst": 0.0, "cgst": 0.0, "sgst": 0.0, "cess": 0.0, "invoice_value": 0.0}
    for row in rows:
        note_kind = _books_gstr1_note_kind(row)
        invoice_value = _books_gstr1_invoice_value(row)
        totals["taxable"] = _books_gstr1_round_money(totals["taxable"] + _books_gstr1_signed_amount(row, "taxable_value", note_kind))
        totals["igst"] = _books_gstr1_round_money(totals["igst"] + _books_gstr1_signed_amount(row, "igst", note_kind))
        totals["cgst"] = _books_gstr1_round_money(totals["cgst"] + _books_gstr1_signed_amount(row, "cgst", note_kind))
        totals["sgst"] = _books_gstr1_round_money(totals["sgst"] + _books_gstr1_signed_amount(row, "sgst", note_kind))
        totals["cess"] = _books_gstr1_round_money(totals["cess"] + _books_gstr1_signed_amount(row, "cess", note_kind))
        if note_kind == "C" and invoice_value > 0:
            invoice_value = -invoice_value
        elif note_kind == "D" and invoice_value < 0:
            invoice_value = abs(invoice_value)
        totals["invoice_value"] = _books_gstr1_round_money(totals["invoice_value"] + invoice_value)
    return totals


def _books_gstr1_safe_download_filename(value: Any, fallback: str = "gstr1_books_selected.json") -> str:
    raw = str(value or fallback).replace("\\", "/").split("?")[0].split("#")[0]
    base = Path(raw).name or fallback
    cleaned = re.sub(r'[<>:"/\\|?*\x00-\x1f]+', "-", base)
    cleaned = re.sub(r"\s+", " ", cleaned).strip().lstrip(".")[:180]
    return cleaned or fallback


def _books_gstr1_save_download_file(
    *,
    client_id: int,
    financial_year_id: int | None,
    filename: str,
    payload: dict[str, Any],
) -> dict[str, Any]:
    safe_filename = _books_gstr1_safe_download_filename(filename)
    buffer = json.dumps(_einvoice_json_safe(payload), indent=2).encode("utf-8")
    uploads_root = _compliance_uploads_root().resolve()
    generated_root = (uploads_root / "generated" / "gstr1").resolve()
    target_dir = (generated_root / f"client-{client_id or 'unknown'}" / f"fy-{financial_year_id or 'unknown'}").resolve()
    try:
        target_dir.relative_to(generated_root)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid generated GSTR-1 download directory.") from exc
    target_dir.mkdir(parents=True, exist_ok=True)
    timestamp = datetime.utcnow().strftime("%Y%m%dT%H%M%SZ")
    target_path = (target_dir / f"{timestamp}_{safe_filename}").resolve()
    try:
        target_path.relative_to(generated_root)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid generated GSTR-1 download path.") from exc
    target_path.write_bytes(buffer)
    return {
        "path": target_path.relative_to(uploads_root).as_posix(),
        "filename": safe_filename,
        "contentType": "application/json; charset=utf-8",
        "bytes": len(buffer),
    }


def _books_gstr1_resolve_download_path(stored_path: Any) -> Path | None:
    normalized = str(stored_path or "").replace("\\", "/").strip()
    if not normalized or "\x00" in normalized or normalized.startswith("/") or re.match(r"^[A-Za-z]:", normalized):
        return None
    if not normalized.startswith("generated/gstr1/"):
        return None
    uploads_root = _compliance_uploads_root().resolve()
    generated_root = (uploads_root / "generated" / "gstr1").resolve()
    target = (uploads_root / normalized).resolve()
    try:
        target.relative_to(generated_root)
    except ValueError:
        return None
    return target


def _books_log_gst_activity(
    db: Session,
    *,
    client_id: int,
    financial_year_id: int | None,
    module_key: str,
    action_type: str,
    severity: str = "info",
    entity_type: str | None = None,
    entity_ids: dict[str, Any] | None = None,
    details: dict[str, Any] | None = None,
    created_by: int | None = None,
) -> int | None:
    row = db.execute(
        text(
            """
            INSERT INTO gst_activity_log (
                client_id, financial_year_id, module_key, action_type, severity,
                entity_type, entity_ids, details, created_by
            ) VALUES (
                :client_id, :financial_year_id, :module_key, :action_type, :severity,
                :entity_type, CAST(:entity_ids AS jsonb), CAST(:details AS jsonb), :created_by
            )
            RETURNING id
            """
        ),
        {
            "client_id": client_id,
            "financial_year_id": financial_year_id,
            "module_key": module_key,
            "action_type": action_type,
            "severity": severity,
            "entity_type": entity_type,
            "entity_ids": json.dumps(_einvoice_json_safe(entity_ids), default=str) if entity_ids is not None else None,
            "details": json.dumps(_einvoice_json_safe(details), default=str) if details is not None else None,
            "created_by": created_by,
        },
    ).mappings().first()
    return int(row["id"]) if row and row.get("id") is not None else None


def _books_gstr1_file_filters(financial_year_id: int, return_period: str, gstin_id: int | None) -> dict[str, Any]:
    return {
        "financialYearId": financial_year_id,
        "returnPeriod": return_period,
        "startDate": None,
        "endDate": None,
        "search": None,
        "invoiceNumber": None,
        "partyName": None,
        "gstin": None,
        "voucherType": None,
        "minTaxable": None,
        "maxTaxable": None,
        "gstinId": gstin_id,
        "forceNoRows": False,
        "itcEligible": None,
        "sortBy": "book_date",
        "sortDir": "ASC",
    }


def _books_gstr1_row_issue(row: dict[str, Any], code: str, message: str, severity: str = "error") -> dict[str, Any]:
    return {
        "code": code,
        "severity": severity,
        "message": message,
        "rowId": row.get("id"),
        "invoiceNumber": row.get("invoice_number"),
        "party": row.get("customer_name"),
    }


def _books_gstr1_file_issues(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    issues: list[dict[str, Any]] = []
    for row in rows:
        invoice_number = str(row.get("invoice_number") or "").strip()
        invoice_date = _books_gstr1_format_date(row.get("invoice_date") or row.get("book_date"))
        if not invoice_number or not invoice_date:
            issues.append(_books_gstr1_row_issue(row, "MISSING_INVOICE_FIELDS", "Invoice number and invoice/book date are required."))
        if row.get("invalid_gstin"):
            issues.append(_books_gstr1_row_issue(row, "INVALID_CUSTOMER_GSTIN", "Customer GSTIN is invalid."))
        if row.get("out_of_period"):
            issues.append(_books_gstr1_row_issue(row, "OUT_OF_PERIOD", "Invoice/book date does not match the return period.", "warning"))
        if row.get("amount_mismatch"):
            issues.append(_books_gstr1_row_issue(row, "AMOUNT_MISMATCH", "Invoice value is lower than taxable value plus tax.", "warning"))
        if int(row.get("duplicate_count") or 0) > 1:
            issues.append(_books_gstr1_row_issue(row, "DUPLICATE_INVOICE", "Possible duplicate invoice for the same customer GSTIN.", "warning"))
        if re.search(r"export|exp", str(row.get("invoice_type") or ""), flags=re.IGNORECASE):
            issues.append(_books_gstr1_row_issue(row, "EXPORT_NOT_SUPPORTED", "Export invoice JSON is not enabled yet."))
    return issues


def _books_gstr1_issue_counts(issues: list[dict[str, Any]]) -> dict[str, int]:
    return {
        "errors": sum(1 for issue in issues if issue.get("severity") == "error"),
        "warnings": sum(1 for issue in issues if issue.get("severity") != "error"),
    }


def _books_gstr1_sort_value(return_period: Any) -> int:
    normalized = _einvoice_normalize_return_period(return_period)
    if not normalized:
        return 10**12
    return int(normalized[2:]) * 12 + int(normalized[:2])


def _books_gstr1_month_name(return_period: Any) -> str:
    return PORTAL_MONTH_NAME_BY_MM.get(str(return_period or "")[:2], "").title()


def _books_gstr1_label(return_period: Any) -> str:
    normalized = _einvoice_normalize_return_period(return_period)
    if not normalized:
        return str(return_period or "")
    month = _books_gstr1_month_name(normalized)[:3] or normalized[:2]
    return f"{month} {normalized[2:]}"


def _books_gstr1_financial_year_periods(financial_year: dict[str, Any]) -> list[str]:
    start = _normalize_gst_date(financial_year.get("year_start") or financial_year.get("start_date"))
    end = _normalize_gst_date(financial_year.get("year_end") or financial_year.get("end_date"))
    if not start or not end:
        return []
    try:
        cursor = date.fromisoformat(start).replace(day=1)
        end_date = date.fromisoformat(end).replace(day=1)
    except ValueError:
        return []
    periods: list[str] = []
    while cursor <= end_date:
        periods.append(f"{cursor.month:02d}{cursor.year}")
        cursor = date(cursor.year + 1, 1, 1) if cursor.month == 12 else date(cursor.year, cursor.month + 1, 1)
    return periods


def _books_gstr1_normalize_filing_status(value: Any) -> str:
    normalized = re.sub(r"[^A-Z_]+", "", str(value or "").strip().upper().replace("-", "_").replace(" ", "_"))
    if not normalized:
        return "NOT_FILED"
    if normalized in {"FILED", "SUBMITTED", "DONE", "YES"}:
        return "FILED"
    if normalized in {"NIL", "NILRETURN", "NIL_FILED"}:
        return "NIL_FILED"
    if normalized in {"NOTAPPLICABLE", "NOT_APPLICABLE", "NA"}:
        return "NOT_APPLICABLE"
    if normalized in {"PENDING", "IN_PROGRESS", "DUE", "OVERDUE"}:
        return "PENDING"
    return "NOT_FILED"


def _books_gstr1_status_is_filed(value: Any) -> bool:
    return _books_gstr1_normalize_filing_status(value) in {"FILED", "NIL_FILED"}


def _books_gstr1_filing_status_map(
    db: Session,
    *,
    client_id: int,
    financial_year_id: int,
    periods: list[str],
) -> dict[str, dict[str, Any]]:
    if not periods:
        return {}
    summary_rows = db.execute(
        text(
            """
            SELECT return_period, filing_status, filed_date, arn, source, synced_at, updated_at
              FROM gst_filing_summary
             WHERE client_id = :client_id
               AND financial_year_id = :financial_year_id
               AND return_period = ANY(:periods)
               AND UPPER(REPLACE(COALESCE(return_type, ''), '-', '')) = 'GSTR1'
            """
        ),
        {"client_id": client_id, "financial_year_id": financial_year_id, "periods": periods},
    ).mappings().all()
    imported_rows = db.execute(
        text(
            """
            SELECT return_period,
                   MAX(filing_date) AS filing_date,
                   MAX(arn) AS arn,
                   BOOL_OR(
                     filing_date IS NOT NULL
                     OR NULLIF(TRIM(COALESCE(arn, '')), '') IS NOT NULL
                   ) AS is_filed
              FROM gstr1_data
             WHERE client_id = :client_id
               AND financial_year_id = :financial_year_id
               AND return_period = ANY(:periods)
             GROUP BY return_period
            """
        ),
        {"client_id": client_id, "financial_year_id": financial_year_id, "periods": periods},
    ).mappings().all()
    summary_by_period = {str(row.get("return_period")): _sql_row_dict(row) for row in summary_rows}
    imported_by_period = {str(row.get("return_period")): _sql_row_dict(row) for row in imported_rows}
    status_map: dict[str, dict[str, Any]] = {}
    for period in periods:
        summary = summary_by_period.get(period)
        imported = imported_by_period.get(period)
        has_summary_filed_evidence = bool(summary and (summary.get("filed_date") or _clean_text(summary.get("arn"))))
        if summary:
            filing_status = "FILED" if has_summary_filed_evidence else _books_gstr1_normalize_filing_status(summary.get("filing_status"))
        elif imported and imported.get("is_filed"):
            filing_status = "FILED"
        else:
            filing_status = "NOT_FILED"
        status_map[period] = {
            "returnPeriod": period,
            "label": _books_gstr1_label(period),
            "filingStatus": filing_status,
            "filed": _books_gstr1_status_is_filed(filing_status),
            "filedDate": (summary or {}).get("filed_date") or (imported or {}).get("filing_date"),
            "arn": (summary or {}).get("arn") or (imported or {}).get("arn"),
            "source": (summary or {}).get("source") or ("DERIVED_DATA" if imported and imported.get("is_filed") else "NONE"),
            "syncedAt": (summary or {}).get("synced_at"),
            "updatedAt": (summary or {}).get("updated_at"),
        }
    return status_map


def _books_gstr1_eligible_periods(financial_year: dict[str, Any], filing_map: dict[str, dict[str, Any]]) -> list[dict[str, Any]]:
    periods = sorted(_books_gstr1_financial_year_periods(financial_year), key=_books_gstr1_sort_value)
    first_open = next((period for period in periods if not filing_map.get(period, {}).get("filed")), None)
    if not first_open:
        return []
    row = filing_map.get(first_open) or {"returnPeriod": first_open, "filingStatus": "NOT_FILED", "filed": False}
    return [{"returnPeriod": first_open, "label": _books_gstr1_label(first_open), "filingStatus": row.get("filingStatus") or "NOT_FILED", "filed": False}]


def _books_effective_gstin(
    db: Session,
    company: Company,
    request: Request,
    payload: dict[str, Any],
) -> dict[str, Any] | None:
    gstin_id = _books_selected_gstin_id(db, company, request, payload)
    if not gstin_id:
        return None
    row = db.execute(
        text(
            """
            SELECT id, gstin, state_code, trade_name, NULL::text AS legal_name
              FROM client_gstins
             WHERE client_id = :client_id AND id = :gstin_id
             LIMIT 1
            """
        ),
        {"client_id": int(company.id), "gstin_id": gstin_id},
    ).mappings().first()
    return _sql_row_dict(row) if row else None


def _books_gstr1_export_profile(
    db: Session,
    company: Company,
    *,
    requested_gstin_id: int | None,
    rows: list[dict[str, Any]],
) -> dict[str, Any]:
    row_gstin_ids = sorted({int(row.get("gstin_id")) for row in rows if _parse_positive_int(str(row.get("gstin_id") or ""))})
    target_gstin_id = requested_gstin_id
    if not target_gstin_id and len(row_gstin_ids) == 1:
        target_gstin_id = row_gstin_ids[0]
    if not target_gstin_id and len(row_gstin_ids) > 1:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Selected rows contain multiple supplier GSTINs. Select one GSTIN scope before generating GSTR-1 JSON.",
        )
    if target_gstin_id and any(row_id != target_gstin_id for row_id in row_gstin_ids):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Selected rows do not match the selected supplier GSTIN scope.")

    row = None
    if target_gstin_id:
        row = db.execute(
            text(
                """
                SELECT id, gstin, state_code, trade_name, NULL::text AS legal_name
                  FROM client_gstins
                 WHERE client_id = :client_id AND id = :gstin_id
                 LIMIT 1
                """
            ),
            {"client_id": int(company.id), "gstin_id": target_gstin_id},
        ).mappings().first()
    if not row:
        row = db.execute(
            text(
                """
                SELECT id, gstin, state_code, trade_name, NULL::text AS legal_name
                  FROM client_gstins
                 WHERE client_id = :client_id
                 ORDER BY COALESCE(is_primary, false) DESC, created_at, id
                 LIMIT 1
                """
            ),
            {"client_id": int(company.id)},
        ).mappings().first()
    profile = _sql_row_dict(row) if row else {}
    if not profile:
        entity_gstin = None
        if target_gstin_id:
            entity_gstin = (
                db.query(EntityGstin)
                .filter(EntityGstin.entity_id == int(company.id), EntityGstin.id == target_gstin_id)
                .first()
            )
        entity_gstin = entity_gstin or (
            db.query(EntityGstin)
            .filter(EntityGstin.entity_id == int(company.id))
            .order_by(EntityGstin.is_primary.desc(), EntityGstin.id.asc())
            .first()
        )
        if entity_gstin:
            profile = {
                "id": None,
                "gstin": entity_gstin.gstin,
                "state_code": getattr(entity_gstin, "state_code", None),
                "trade_name": getattr(company, "display_name", None),
                "legal_name": getattr(company, "legal_name", None),
            }
    if not profile:
        profile = {
            "id": None,
            "gstin": getattr(company, "gstin", None),
            "state_code": getattr(company, "state_code", None),
            "trade_name": getattr(company, "display_name", None),
            "legal_name": getattr(company, "legal_name", None),
        }
    gstin = _books_gstr1_normalize_gstin(profile.get("gstin"))
    if not gstin:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="A valid supplier GSTIN is required before generating GSTR-1 JSON.")
    return {**profile, "gstin": gstin, "state_code": _books_gstr1_resolve_state_code(profile.get("state_code"), gstin[:2])}


def _books_generate_gstr1_file(
    db: Session,
    *,
    user: LocalAuthUser,
    company: Company,
    client_id: int,
    financial_year_id: int,
    return_period: str,
    gstin_id: int | None,
    selected_ids: Any,
    document_summary: Any = None,
    hsn_summary: Any = None,
) -> dict[str, Any]:
    filters = _books_gstr1_file_filters(financial_year_id, return_period, gstin_id)
    ids = _books_parse_ids(selected_ids)
    dataset = _books_load_dataset(db, module_key="sales", client_id=client_id, filters=filters, page=1, limit=0, ids=ids)
    if not dataset["records"]:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="No Books Sales transactions found for selected GSTR-1 period.")
    if ids and len(dataset["records"]) != len(ids):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Some selected Books Sales rows are outside the selected client, FY, period, or GSTIN scope.",
        )
    supplier_profile = _books_gstr1_export_profile(db, company, requested_gstin_id=filters.get("gstinId"), rows=dataset["records"])
    issues = _books_gstr1_file_issues(dataset["records"])
    issue_counts = _books_gstr1_issue_counts(issues)
    if issue_counts["errors"] > 0:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Resolve {issue_counts['errors']} blocking issue(s) before generating GSTR-1 JSON.",
        )
    payload = _books_gstr1_build_json(dataset["records"], supplier_profile, document_summary=document_summary, hsn_summary=hsn_summary)
    filename = f"gstr1_books_{payload['gstin']}_{payload['fp']}_{'selected' if ids else 'period'}.json"
    generated_file = _books_gstr1_save_download_file(
        client_id=client_id,
        financial_year_id=financial_year_id,
        filename=filename,
        payload=payload,
    )
    section_summary = _books_gstr1_section_summary(payload)
    totals = _books_gstr1_totals(dataset["records"])
    activity_id = _books_log_gst_activity(
        db,
        client_id=client_id,
        financial_year_id=financial_year_id,
        module_key="gstr1",
        action_type="gstr1_json_generated",
        severity="info",
        entity_type="books_sales",
        entity_ids={"booksSalesIds": [row.get("id") for row in dataset["records"]]},
        details={
            "source": "file_gstr1_selected" if ids else "file_gstr1_period",
            "format": "json",
            "version": payload.get("version"),
            "gstin": payload.get("gstin"),
            "returnPeriod": payload.get("fp"),
            "selectedCount": len(dataset["records"]),
            "filename": filename,
            "generatedFile": generated_file,
            "sections": section_summary,
            "totals": totals,
            "issueCounts": issue_counts,
        },
        created_by=int(user.id) if getattr(user, "id", None) else None,
    )
    db.commit()
    return {
        "payload": payload,
        "filename": filename,
        "generatedFile": generated_file,
        "downloadId": activity_id,
        "recordCount": len(dataset["records"]),
        "sectionSummary": section_summary,
        "totals": totals,
        "issueCounts": issue_counts,
    }


def _books_direct_import_fingerprint(record: dict[str, Any], module: str) -> str:
    if module == "sales":
        return _create_import_fingerprint(
            [
                record.get("invoice_type") or "",
                record.get("customer_gstin") or "",
                record.get("invoice_number") or "",
                record.get("invoice_date") or "",
                record.get("taxable_value") or 0,
                record.get("igst") or 0,
                record.get("cgst") or 0,
                record.get("sgst") or 0,
                record.get("cess") or 0,
                record.get("invoice_value") or 0,
                record.get("voucher_reference") or "",
            ]
        )
    return _create_import_fingerprint(
        [
            record.get("invoice_type") or "",
            record.get("supplier_gstin") or "",
            record.get("invoice_number") or "",
            record.get("invoice_date") or "",
            record.get("taxable_value") or 0,
            record.get("igst") or 0,
            record.get("cgst") or 0,
            record.get("sgst") or 0,
            record.get("cess") or 0,
            record.get("invoice_value") or 0,
            record.get("book_voucher_number") or "",
        ]
    )


def _books_direct_import_insert_sql(module: str) -> Any:
    if module == "sales":
        return text(
            """
            INSERT INTO books_sales (
                client_id, financial_year_id, return_period, invoice_number, invoice_date, book_date,
                customer_name, customer_gstin, place_of_supply, reverse_charge, applicable_tax_rate_pct,
                invoice_type, note_type, ecommerce_gstin, other_amount, sales_ledger_name, vch_type, voucher_reference,
                invoice_value, taxable_value, igst, cgst, sgst, cess, rate, hsn_code, description, gstin_id, fingerprint
            ) VALUES (
                :client_id, :financial_year_id, :return_period, :invoice_number, :invoice_date, :book_date,
                :customer_name, :customer_gstin, :place_of_supply, :reverse_charge, :applicable_tax_rate_pct,
                :invoice_type, :note_type, :ecommerce_gstin, :other_amount, :sales_ledger_name, :vch_type, :voucher_reference,
                :invoice_value, :taxable_value, :igst, :cgst, :sgst, :cess, :rate, :hsn_code, :description, :gstin_id, :fingerprint
            )
            ON CONFLICT (client_id, financial_year_id, return_period, fingerprint)
            WHERE fingerprint IS NOT NULL
            DO NOTHING
            """
        )
    return text(
        """
        INSERT INTO books_purchases (
            client_id, financial_year_id, return_period, invoice_number, invoice_date,
            supplier_name, supplier_gstin, book_voucher_number, book_voucher_date, voucher_type,
            ledger_name, expense_category, place_of_supply, reverse_charge, applicable_tax_rate_pct,
            note_type, other_amount, boe_date, boe_number, invoice_value,
            taxable_value, igst, cgst, sgst, cess, rate, hsn_code, description, itc_eligible, gstin_id, fingerprint
        ) VALUES (
            :client_id, :financial_year_id, :return_period, :invoice_number, :invoice_date,
            :supplier_name, :supplier_gstin, :book_voucher_number, :book_voucher_date, :voucher_type,
            :ledger_name, :expense_category, :place_of_supply, :reverse_charge, :applicable_tax_rate_pct,
            :note_type, :other_amount, :boe_date, :boe_number, :invoice_value,
            :taxable_value, :igst, :cgst, :sgst, :cess, :rate, :hsn_code, :description, :itc_eligible, :gstin_id, :fingerprint
        )
        ON CONFLICT (client_id, financial_year_id, return_period, fingerprint)
        WHERE fingerprint IS NOT NULL
        DO NOTHING
        """
    )


def _books_direct_import_params(
    *,
    module: str,
    client_id: int,
    financial_year_id: int,
    gstin_id: int | None,
    return_period: str,
    record: dict[str, Any],
    fingerprint: str,
) -> dict[str, Any]:
    base = {
        "client_id": client_id,
        "financial_year_id": financial_year_id,
        "return_period": return_period,
        "gstin_id": gstin_id,
        "fingerprint": fingerprint,
    }
    if module == "sales":
        return {
            **base,
            **{field: record.get(field) for field in BOOKS_IMPORT_SALES_STAGE_FIELDS},
        }
    return {
        **base,
        **{field: record.get(field) for field in BOOKS_IMPORT_PURCHASE_STAGE_FIELDS},
    }


async def _books_direct_file_import(
    *,
    module: str,
    request: Request,
    db: Session,
    user: LocalAuthUser,
) -> dict[str, Any]:
    form = await request.form()
    file_item = form.get("file")
    if file_item is None or not hasattr(file_item, "filename"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="No file uploaded.")
    client_id = _parse_positive_int(_multipart_form_text(form, "clientId", "client_id"))
    financial_year_id = _parse_positive_int(_multipart_form_text(form, "financialYearId", "financial_year_id"))
    requested_return_period = _einvoice_normalize_return_period(_multipart_form_text(form, "returnPeriod", "return_period"))
    if not client_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Client ID is required.")
    if not financial_year_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Financial year is required.")

    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    company = _company_or_404(db, workspace.id, client_id)
    financial_year = _portal_financial_year_context(
        db,
        workspace_id=int(workspace.id),
        client_id=client_id,
        financial_year_id=financial_year_id,
    )
    gstin_id = _books_selected_gstin_id(
        db,
        company,
        request,
        {
            "gstinId": _multipart_form_text(form, "gstinId", "gstin_id"),
            "selectedGstin": _multipart_form_text(form, "selectedGstin", "selected_gstin", "gstinNumber", "gstin_number"),
        },
    )

    original_filename = _books_gstr1_safe_download_filename(getattr(file_item, "filename", None), f"books_{module}_upload.xlsx")
    content = await file_item.read()
    stored_filename = _books_import_store_uploaded_file(original_filename, content)
    upload = _create_gst_upload_record(
        db,
        client_id=client_id,
        financial_year_id=financial_year_id,
        user_id=int(user.id) if getattr(user, "id", None) else None,
        upload_type=f"books_{module}",
        return_period=requested_return_period,
        original_filename=original_filename,
        stored_filename=stored_filename,
        file_size=len(content),
        content_type=getattr(file_item, "content_type", "") or "",
    )
    upload_id = int(upload["id"])
    imported_count = 0
    errors: list[dict[str, Any]] = []
    date_field = "book_date" if module == "sales" else "book_voucher_date"
    date_label = "Book Date" if module == "sales" else "Book Voucher Date"
    normalizer = _books_import_normalize_sales_row if module == "sales" else _books_import_normalize_purchase_row
    insert_sql = _books_direct_import_insert_sql(module)
    try:
        parsed = _books_import_parse_tabular_file(original_filename, content)
        data_rows = parsed.get("data") if isinstance(parsed.get("data"), list) else []
        sample_row = next((row for row in data_rows if isinstance(row, dict)), {})
        mapping = _books_import_detect_column_mapping(sample_row, module)
        mapped_rows = _books_import_upload_rows_for_staging(data_rows, mapping)
        for index, mapped_row in enumerate(mapped_rows, start=1):
            row_number = _parse_positive_int(str(mapped_row.get("_source_row_number") or "")) or index + 1
            record = normalizer(mapped_row)
            record_date = record.get(date_field)
            if not record_date:
                errors.append({"row_number": row_number, "field_name": date_label, "field_value": record_date or "", "error": f"{date_label} is required"})
                continue
            record_return_period = _books_return_period_from_date(record_date)
            if not _return_period_in_financial_year(record_return_period, financial_year):
                errors.append(
                    {
                        "row_number": row_number,
                        "field_name": "Return Period",
                        "field_value": record_return_period or "",
                        "error": f"{date_label} maps to period {record_return_period or '-'} outside financial year {financial_year.get('name') or financial_year_id}",
                    }
                )
                continue
            try:
                params = _books_direct_import_params(
                    module=module,
                    client_id=client_id,
                    financial_year_id=financial_year_id,
                    gstin_id=gstin_id,
                    return_period=record_return_period or "",
                    record=record,
                    fingerprint=_books_direct_import_fingerprint(record, module),
                )
                with db.begin_nested():
                    result = db.execute(insert_sql, params)
                imported_count += int(result.rowcount or 0)
            except Exception as exc:
                errors.append(
                    {
                        "row_number": row_number,
                        "field_name": "Invoice Number",
                        "field_value": record.get("invoice_number"),
                        "error": str(exc),
                    }
                )
        if errors:
            _record_gst_upload_validation_errors(db, upload_id, errors)
        _finalize_gst_upload(
            db,
            upload_id,
            processed=imported_count + len(errors),
            success_count=imported_count,
            failed_count=len(errors),
            error_message=errors[0]["error"] if errors else None,
            return_period=requested_return_period,
        )
        label = "sales" if module == "sales" else "purchase"
        return _http_success(
            {"imported": imported_count, "errors": len(errors), "errorDetails": errors[:10]},
            message=f"Imported {imported_count} {label} records.",
        )
    except Exception as exc:
        db.rollback()
        _finalize_gst_upload(
            db,
            upload_id,
            processed=0,
            success_count=0,
            failed_count=1,
            error_message=str(getattr(exc, "detail", exc)),
            final_status="error",
        )
        raise


RECON_V2_LARGE_DATASET_THRESHOLD = 10000
RECON_V2_SORT_ORDERS = {"ASC", "DESC"}


def _recon_float(value: Any) -> float:
    if isinstance(value, Decimal):
        return float(value)
    parsed = _books_parse_number(value, 0)
    return float(parsed or 0)


def _recon_int(value: Any) -> int:
    try:
        return int(value or 0)
    except (TypeError, ValueError):
        return 0


def _recon_normalize_invoice_number_expr(column: str) -> str:
    return f"UPPER(TRIM(COALESCE({column}, '')))"


def _recon_v2_pagination(request: Request) -> dict[str, Any]:
    page = _parse_page(request.query_params.get("page"))
    requested_limit = _parse_positive_int(str(request.query_params.get("limit") or "")) or 100
    limit = min(1000, max(1, requested_limit))
    sort_order = str(request.query_params.get("sortOrder") or "DESC").strip().upper()
    if sort_order not in RECON_V2_SORT_ORDERS:
        sort_order = "DESC"
    return {
        "page": page,
        "limit": limit,
        "offset": (page - 1) * limit,
        "sortBy": str(request.query_params.get("sortBy") or "id").strip(),
        "sortOrder": sort_order,
        "search": str(request.query_params.get("search") or "").strip(),
    }


def _recon_v2_paginated_response(records: list[dict[str, Any]], total_records: int, pagination: dict[str, Any]) -> dict[str, Any]:
    limit = int(pagination["limit"])
    page = int(pagination["page"])
    total_pages = max(1, (total_records + limit - 1) // limit)
    return _http_success(
        {
            "records": records,
            "pagination": {
                "page": page,
                "limit": limit,
                "totalRecords": total_records,
                "totalPages": total_pages,
                "hasNextPage": page < total_pages,
                "hasPrevPage": page > 1,
            },
        }
    )


def _recon_v2_context(
    db: Session,
    request: Request,
    user: LocalAuthUser,
    *,
    client_id: int,
) -> tuple[Company, int, GstinScope, str | None]:
    financial_year_id = _query_financial_year_id(request.query_params, required=True)
    assert financial_year_id is not None
    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    company = _company_or_404(db, workspace.id, client_id)
    _portal_financial_year_context(
        db,
        workspace_id=int(workspace.id),
        client_id=client_id,
        financial_year_id=financial_year_id,
    )
    scope = _resolve_return_gstin_scope(db, company, request, fallback_to_primary=False)
    return_period = _einvoice_normalize_return_period(request.query_params.get("returnPeriod") or request.query_params.get("return_period"))
    return company, financial_year_id, scope, return_period


def _recon_v2_table_summary(
    db: Session,
    *,
    table_name: str,
    client_id: int,
    financial_year_id: int,
    return_period: str | None,
    scope: GstinScope,
) -> dict[str, Any]:
    filters = ["client_id = :client_id", "financial_year_id = :financial_year_id"]
    params: dict[str, Any] = {"client_id": client_id, "financial_year_id": financial_year_id}
    if return_period:
        filters.append("return_period = :return_period")
        params["return_period"] = return_period
    _append_return_gstin_scope(filters, params, scope)
    row = db.execute(
        text(
            f"""
            SELECT COUNT(*)::int AS count,
                   COALESCE(SUM(taxable_value), 0) AS taxable_value,
                   COALESCE(SUM(COALESCE(igst, 0) + COALESCE(cgst, 0) + COALESCE(sgst, 0)), 0) AS total_tax
              FROM {table_name}
             WHERE {' AND '.join(filters)}
            """
        ),
        params,
    ).mappings().first()
    return _sql_row_dict(row) if row else {"count": 0, "taxable_value": 0, "total_tax": 0}


def _recon_v2_sales_tagged_count(
    db: Session,
    *,
    client_id: int,
    financial_year_id: int,
    return_period: str | None,
    scope: GstinScope,
) -> int:
    from_sql = """
        gstr1_books_tags t
        JOIN gstr1_data g ON g.id = t.gstr1_id
        JOIN books_sales b ON b.id = t.books_sales_id
    """
    filters = [
        "t.client_id = :client_id",
        "t.financial_year_id = :financial_year_id",
        "COALESCE(t.is_confirmed, false) = true",
    ]
    params: dict[str, Any] = {"client_id": client_id, "financial_year_id": financial_year_id}
    if return_period:
        filters.append("(g.return_period = :return_period OR b.return_period = :return_period)")
        params["return_period"] = return_period
    if scope.gstin_id:
        filters.append("g.gstin_id = :gstin_id")
        filters.append("b.gstin_id = :gstin_id")
        params["gstin_id"] = scope.gstin_id
    elif scope.requested:
        filters.append("1 = 0")
    row = db.execute(
        text(f"SELECT COUNT(*)::int AS count FROM {from_sql} WHERE {' AND '.join(filters)}"),
        params,
    ).mappings().first()
    return _recon_int((row or {}).get("count"))


def _recon_v2_sales_summary(
    db: Session,
    *,
    client_id: int,
    financial_year_id: int,
    return_period: str | None,
    scope: GstinScope,
) -> dict[str, Any]:
    gstr1 = _recon_v2_table_summary(
        db,
        table_name="gstr1_data",
        client_id=client_id,
        financial_year_id=financial_year_id,
        return_period=return_period,
        scope=scope,
    )
    books = _recon_v2_table_summary(
        db,
        table_name="books_sales",
        client_id=client_id,
        financial_year_id=financial_year_id,
        return_period=return_period,
        scope=scope,
    )
    filters = [
        "g.client_id = :client_id",
        "g.financial_year_id = :financial_year_id",
        f"{_recon_normalize_invoice_number_expr('g.invoice_number')} = {_recon_normalize_invoice_number_expr('b.invoice_number')}",
    ]
    params: dict[str, Any] = {"client_id": client_id, "financial_year_id": financial_year_id}
    if return_period:
        filters.append("g.return_period = :return_period")
        params["return_period"] = return_period
    _append_return_gstin_scope(filters, params, scope, alias="g")
    _append_return_gstin_scope(filters, params, scope, alias="b")
    matched_row = db.execute(
        text(
            f"""
            SELECT COUNT(*)::int AS count
              FROM gstr1_data g
              JOIN books_sales b
                ON g.client_id = b.client_id
               AND g.financial_year_id = b.financial_year_id
             WHERE {' AND '.join(filters)}
            """
        ),
        params,
    ).mappings().first()
    matched = _recon_int((matched_row or {}).get("count"))
    tagged = _recon_v2_sales_tagged_count(
        db,
        client_id=client_id,
        financial_year_id=financial_year_id,
        return_period=return_period,
        scope=scope,
    )
    gstr1_count = _recon_int(gstr1.get("count"))
    books_count = _recon_int(books.get("count"))
    gstr1_taxable = _recon_float(gstr1.get("taxable_value"))
    books_taxable = _recon_float(books.get("taxable_value"))
    gstr1_tax = _recon_float(gstr1.get("total_tax"))
    books_tax = _recon_float(books.get("total_tax"))
    return {
        "totalGstr1": gstr1_count,
        "totalBooks": books_count,
        "matched": matched + tagged,
        "missingInGstr1": max(0, books_count - matched - tagged),
        "missingInBooks": max(0, gstr1_count - matched - tagged),
        "gstr1TaxableValue": gstr1_taxable,
        "booksTaxableValue": books_taxable,
        "gstr1TotalTax": gstr1_tax,
        "booksTotalTax": books_tax,
        "taxableValueDifference": gstr1_taxable - books_taxable,
        "taxDifference": gstr1_tax - books_tax,
        "isLargeDataset": gstr1_count + books_count > RECON_V2_LARGE_DATASET_THRESHOLD,
    }


def _recon_v2_purchase_summary(
    db: Session,
    *,
    client_id: int,
    financial_year_id: int,
    return_period: str | None,
    scope: GstinScope,
) -> dict[str, Any]:
    gstr2b = _recon_v2_table_summary(
        db,
        table_name="gstr2b_data",
        client_id=client_id,
        financial_year_id=financial_year_id,
        return_period=return_period,
        scope=scope,
    )
    books = _recon_v2_table_summary(
        db,
        table_name="books_purchases",
        client_id=client_id,
        financial_year_id=financial_year_id,
        return_period=return_period,
        scope=scope,
    )
    filters = [
        "g.client_id = :client_id",
        "g.financial_year_id = :financial_year_id",
        f"{_recon_normalize_invoice_number_expr('g.invoice_number')} = {_recon_normalize_invoice_number_expr('b.invoice_number')}",
    ]
    params: dict[str, Any] = {"client_id": client_id, "financial_year_id": financial_year_id}
    if return_period:
        filters.append("g.return_period = :return_period")
        params["return_period"] = return_period
    _append_return_gstin_scope(filters, params, scope, alias="g")
    _append_return_gstin_scope(filters, params, scope, alias="b")
    matched_row = db.execute(
        text(
            f"""
            SELECT COUNT(*)::int AS count
              FROM gstr2b_data g
              JOIN books_purchases b
                ON g.client_id = b.client_id
               AND g.financial_year_id = b.financial_year_id
             WHERE {' AND '.join(filters)}
            """
        ),
        params,
    ).mappings().first()
    matched = _recon_int((matched_row or {}).get("count"))
    gstr2b_count = _recon_int(gstr2b.get("count"))
    books_count = _recon_int(books.get("count"))
    gstr2b_taxable = _recon_float(gstr2b.get("taxable_value"))
    books_taxable = _recon_float(books.get("taxable_value"))
    gstr2b_tax = _recon_float(gstr2b.get("total_tax"))
    books_tax = _recon_float(books.get("total_tax"))
    return {
        "totalGstr2b": gstr2b_count,
        "totalBooks": books_count,
        "matched": matched,
        "missingIn2B": max(0, books_count - matched),
        "missingInBooks": max(0, gstr2b_count - matched),
        "gstr2bTaxableValue": gstr2b_taxable,
        "booksTaxableValue": books_taxable,
        "gstr2bTotalTax": gstr2b_tax,
        "booksTotalTax": books_tax,
        "taxableValueDifference": gstr2b_taxable - books_taxable,
        "taxDifference": gstr2b_tax - books_tax,
        "isLargeDataset": gstr2b_count + books_count > RECON_V2_LARGE_DATASET_THRESHOLD,
    }


def _recon_v2_sales_join_where(
    *,
    client_id: int,
    financial_year_id: int,
    return_period: str | None,
    scope: GstinScope,
    search: str,
    mismatch_type: str | None = None,
) -> tuple[str, dict[str, Any]]:
    filters = ["g.client_id = :client_id", "g.financial_year_id = :financial_year_id"]
    params: dict[str, Any] = {"client_id": client_id, "financial_year_id": financial_year_id}
    if return_period:
        filters.append("g.return_period = :return_period")
        params["return_period"] = return_period
    _append_return_gstin_scope(filters, params, scope, alias="g")
    _append_return_gstin_scope(filters, params, scope, alias="b")
    if search:
        filters.append("(g.invoice_number ILIKE :search OR b.invoice_number ILIKE :search OR g.receiver_name ILIKE :search OR b.customer_name ILIKE :search)")
        params["search"] = f"%{search}%"
    filters.append(f"{_recon_normalize_invoice_number_expr('g.invoice_number')} = {_recon_normalize_invoice_number_expr('b.invoice_number')}")
    if mismatch_type is None:
        filters.append("ABS(COALESCE(g.taxable_value, 0) - COALESCE(b.taxable_value, 0)) < 1")
    else:
        mismatch_filter = """(
            ABS(COALESCE(g.taxable_value, 0) - COALESCE(b.taxable_value, 0)) >= 1 OR
            ABS(COALESCE(g.igst, 0) - COALESCE(b.igst, 0)) >= 1 OR
            ABS(COALESCE(g.cgst, 0) - COALESCE(b.cgst, 0)) >= 1 OR
            ABS(COALESCE(g.sgst, 0) - COALESCE(b.sgst, 0)) >= 1
        )"""
        if mismatch_type == "taxable":
            mismatch_filter = "ABS(COALESCE(g.taxable_value, 0) - COALESCE(b.taxable_value, 0)) >= 1"
        elif mismatch_type == "tax":
            mismatch_filter = """(
                ABS(COALESCE(g.igst, 0) - COALESCE(b.igst, 0)) >= 1 OR
                ABS(COALESCE(g.cgst, 0) - COALESCE(b.cgst, 0)) >= 1 OR
                ABS(COALESCE(g.sgst, 0) - COALESCE(b.sgst, 0)) >= 1
            )"""
        filters.append(mismatch_filter)
    return " AND ".join(filters), params


def _recon_v2_sales_join_records(
    db: Session,
    *,
    client_id: int,
    financial_year_id: int,
    return_period: str | None,
    scope: GstinScope,
    pagination: dict[str, Any],
    mismatch_type: str | None = None,
) -> dict[str, Any]:
    where_sql, params = _recon_v2_sales_join_where(
        client_id=client_id,
        financial_year_id=financial_year_id,
        return_period=return_period,
        scope=scope,
        search=pagination["search"],
        mismatch_type=mismatch_type,
    )
    count_row = db.execute(
        text(
            f"""
            SELECT COUNT(*)::int AS total
              FROM gstr1_data g
              JOIN books_sales b
                ON g.client_id = b.client_id
               AND g.financial_year_id = b.financial_year_id
             WHERE {where_sql}
            """
        ),
        params,
    ).mappings().first()
    order_column = "g.invoice_date" if pagination["sortBy"] == "invoice_date" else "g.invoice_number"
    rows = db.execute(
        text(
            f"""
            SELECT g.id AS gstr1_id,
                   g.invoice_number,
                   g.invoice_date,
                   g.receiver_gstin,
                   g.receiver_name,
                   g.taxable_value AS gstr1_taxable,
                   g.igst AS gstr1_igst,
                   g.cgst AS gstr1_cgst,
                   g.sgst AS gstr1_sgst,
                   b.id AS books_id,
                   b.invoice_number AS books_invoice,
                   b.invoice_date AS books_date,
                   b.customer_gstin,
                   b.customer_name,
                   b.taxable_value AS books_taxable,
                   b.igst AS books_igst,
                   b.cgst AS books_cgst,
                   b.sgst AS books_sgst,
                   COALESCE(g.taxable_value, 0) - COALESCE(b.taxable_value, 0) AS taxable_diff,
                   COALESCE(g.igst, 0) - COALESCE(b.igst, 0) AS igst_diff,
                   COALESCE(g.cgst, 0) - COALESCE(b.cgst, 0) AS cgst_diff,
                   COALESCE(g.sgst, 0) - COALESCE(b.sgst, 0) AS sgst_diff
              FROM gstr1_data g
              JOIN books_sales b
                ON g.client_id = b.client_id
               AND g.financial_year_id = b.financial_year_id
             WHERE {where_sql}
             ORDER BY {order_column} {pagination['sortOrder']}
             LIMIT :limit OFFSET :offset
            """
        ),
        {**params, "limit": pagination["limit"], "offset": pagination["offset"]},
    ).mappings().all()
    return _recon_v2_paginated_response(
        [_sql_row_dict(row) for row in rows],
        _recon_int((count_row or {}).get("total")),
        pagination,
    )


def _recon_v2_sales_missing_records(
    db: Session,
    *,
    client_id: int,
    financial_year_id: int,
    return_period: str | None,
    scope: GstinScope,
    pagination: dict[str, Any],
    direction: str,
) -> dict[str, Any]:
    if direction == "missing_in_gstr1":
        table_alias = "b"
        source_table = "books_sales b"
        other_table = "gstr1_data g"
        other_alias = "g"
        select_sql = """
            b.id, b.invoice_number, b.invoice_date, b.return_period,
            b.customer_gstin, b.customer_name, b.place_of_supply,
            b.taxable_value, b.igst, b.cgst, b.sgst, b.cess, b.invoice_value
        """
        search_sql = "(b.invoice_number ILIKE :search OR b.customer_name ILIKE :search)"
    else:
        table_alias = "g"
        source_table = "gstr1_data g"
        other_table = "books_sales b"
        other_alias = "b"
        select_sql = """
            g.id, g.invoice_number, g.invoice_date, g.return_period,
            g.receiver_gstin, g.receiver_name, g.place_of_supply,
            g.taxable_value, g.igst, g.cgst, g.sgst, g.cess, g.invoice_value
        """
        search_sql = "(g.invoice_number ILIKE :search OR g.receiver_name ILIKE :search)"

    filters = [f"{table_alias}.client_id = :client_id", f"{table_alias}.financial_year_id = :financial_year_id"]
    params: dict[str, Any] = {"client_id": client_id, "financial_year_id": financial_year_id}
    if return_period:
        filters.append(f"{table_alias}.return_period = :return_period")
        params["return_period"] = return_period
    _append_return_gstin_scope(filters, params, scope, alias=table_alias)
    if pagination["search"]:
        filters.append(search_sql)
        params["search"] = f"%{pagination['search']}%"
    other_scope_sql = f"AND {other_alias}.gstin_id = :gstin_id" if scope.gstin_id else ""
    filters.append(
        f"""NOT EXISTS (
            SELECT 1 FROM {other_table}
             WHERE {other_alias}.client_id = {table_alias}.client_id
               AND {other_alias}.financial_year_id = {table_alias}.financial_year_id
               AND {_recon_normalize_invoice_number_expr(f'{other_alias}.invoice_number')} = {_recon_normalize_invoice_number_expr(f'{table_alias}.invoice_number')}
               {other_scope_sql}
        )"""
    )
    where_sql = " AND ".join(filters)
    count_row = db.execute(text(f"SELECT COUNT(*)::int AS total FROM {source_table} WHERE {where_sql}"), params).mappings().first()
    order_column = f"{table_alias}.invoice_date" if pagination["sortBy"] == "invoice_date" else f"{table_alias}.invoice_number"
    rows = db.execute(
        text(
            f"""
            SELECT {select_sql}
              FROM {source_table}
             WHERE {where_sql}
             ORDER BY {order_column} {pagination['sortOrder']}
             LIMIT :limit OFFSET :offset
            """
        ),
        {**params, "limit": pagination["limit"], "offset": pagination["offset"]},
    ).mappings().all()
    return _recon_v2_paginated_response(
        [_sql_row_dict(row) for row in rows],
        _recon_int((count_row or {}).get("total")),
        pagination,
    )


RECON_MONEY_TOLERANCE = 1.0
RECON_GST_STATE_NAME_TO_CODE = {
    re.sub(r"[^A-Z0-9]", "", name.upper()): code
    for code, name in GSTR1_STATE_CODE_TO_NAME.items()
}


def _recon_normalize_text(value: Any) -> str:
    return str(value or "").strip().upper()


def _recon_normalize_invoice_number(value: Any) -> str:
    return re.sub(r"[^A-Z0-9]", "", _recon_normalize_text(value))


def _recon_normalize_gstin(value: Any) -> str:
    return _recon_normalize_text(value)


def _recon_normalize_date_key(value: Any) -> str:
    normalized = _normalize_gst_date(value)
    return normalized[:10] if normalized else ""


def _recon_normalize_pos(value: Any) -> str:
    raw = _recon_normalize_text(value)
    if not raw:
        return ""
    code = re.search(r"\b\d{2}\b", raw)
    if code and code.group(0) in GSTR1_STATE_CODE_TO_NAME:
        return code.group(0)
    without_prefix = re.sub(r"^\d{1,2}\s*[-–]\s*", "", raw)
    normalized_name = re.sub(r"[^A-Z0-9]", "", without_prefix)
    return RECON_GST_STATE_NAME_TO_CODE.get(normalized_name) or normalized_name


def _recon_valid_gstin(value: Any) -> bool:
    return bool(GSTIN_RE.match(_recon_normalize_gstin(value)))


def _recon_amount(value: Any) -> float:
    return _recon_float(value)


def _recon_note_signal(row: dict[str, Any]) -> str:
    return " ".join(
        str(row.get(key) or "").lower()
        for key in ("note_type", "document_type", "invoice_type", "vch_type", "voucher_reference", "invoice_number")
    )


def _recon_has_debit_note_signal(row: dict[str, Any]) -> bool:
    return bool(re.search(r"\b(debit|dr[ ._-]?note|dn|dbn|cdnr-d|cdnur-d|cdnra-d|cdnura-d)\b", _recon_note_signal(row)))


def _recon_has_credit_note_signal(row: dict[str, Any]) -> bool:
    if _recon_has_debit_note_signal(row):
        return False
    return bool(
        re.search(r"\b(credit|cr[ ._-]?note|cn|crn|cdnr-c|cdnur-c|cdnra-c|cdnura-c)\b", _recon_note_signal(row))
        or _recon_amount(row.get("taxable_value")) < 0
        or _recon_amount(row.get("invoice_value")) < 0
    )


def _recon_is_credit_or_debit_note(row: dict[str, Any]) -> bool:
    return (
        _recon_has_credit_note_signal(row)
        or _recon_has_debit_note_signal(row)
        or _recon_normalize_text(row.get("document_type") or row.get("invoice_type")) in {"CDNR", "CDNUR"}
    )


def _recon_signed_amount(row: dict[str, Any], field_name: str) -> float:
    value = _recon_amount(row.get(field_name))
    if _recon_has_debit_note_signal(row):
        return abs(value)
    if _recon_has_credit_note_signal(row):
        return -abs(value)
    return value


def _recon_signed_tax_total(row: dict[str, Any]) -> float:
    return sum(_recon_signed_amount(row, field_name) for field_name in ("igst", "cgst", "sgst", "cess"))


def _recon_sum_signed_amount(rows: list[dict[str, Any]], field_name: str) -> float:
    return sum(_recon_signed_amount(row, field_name) for row in rows)


def _recon_sum_signed_tax_total(rows: list[dict[str, Any]]) -> float:
    return sum(_recon_signed_tax_total(row) for row in rows)


def _recon_money_diff(left: Any, right: Any, *, absolute: bool = False, left_key: str, right_key: str) -> dict[str, Any]:
    raw_left = _recon_amount(left)
    raw_right = _recon_amount(right)
    left_number = abs(raw_left) if absolute else raw_left
    right_number = abs(raw_right) if absolute else raw_right
    return {
        left_key: left_number,
        right_key: right_number,
        "difference": left_number - right_number,
        "mismatched": abs(left_number - right_number) > RECON_MONEY_TOLERANCE,
    }


def _recon_sales_infer_gstr1_section(row: dict[str, Any]) -> str:
    row_type = _recon_normalize_text(row.get("invoice_type"))
    if "B2B" in row_type:
        return "B2B"
    if "B2CL" in row_type:
        return "B2CL"
    if "B2CS" in row_type or row_type == "B2C":
        return "B2C"
    if any(token in row_type for token in ("CDNR", "CDNUR", "CREDIT", "DEBIT")):
        return "CREDIT_DEBIT_NOTE"
    if "EXP" in row_type or "EXPORT" in row_type:
        return "EXPORT"
    if "NIL" in row_type or "EXEMPT" in row_type:
        return "NIL_EXEMPT"
    if "HSN" in row_type:
        return "HSN"
    return row_type or ("B2B" if _recon_valid_gstin(row.get("receiver_gstin") or row.get("party_gstin")) else "B2C")


def _recon_sales_infer_books_section(row: dict[str, Any]) -> str:
    row_type = _recon_normalize_text(row.get("invoice_type"))
    if "B2B" in row_type:
        return "B2B"
    if "B2CL" in row_type:
        return "B2CL"
    if "B2CS" in row_type or "B2C" in row_type:
        return "B2C"
    if any(token in row_type for token in ("CDNR", "CDNUR", "CREDIT", "DEBIT")):
        return "CREDIT_DEBIT_NOTE"
    if "EXP" in row_type or "EXPORT" in row_type:
        return "EXPORT"
    return "B2B" if _recon_valid_gstin(row.get("customer_gstin")) else "B2C"


def _recon_format_section(section: str) -> str:
    if section == "CREDIT_DEBIT_NOTE":
        return "Credit/Debit Note"
    if section == "NIL_EXEMPT":
        return "Nil/Exempt"
    if section == "IMPORT_SEZ":
        return "Import SEZ"
    if section == "B2B_AMENDMENT":
        return "B2B Amendment"
    return section or "-"


def _recon_sales_difference(field: str, code: str, gstr1: Any, books: Any, diff_value: Any = None) -> dict[str, Any]:
    return {"field": field, "code": code, "gstr1": gstr1, "books": books, "difference": diff_value}


def _recon_sales_compare_invoices(gstr1_item: dict[str, Any], books_item: dict[str, Any]) -> list[dict[str, Any]]:
    differences: list[dict[str, Any]] = []
    gstr1_invoice = _recon_normalize_invoice_number(gstr1_item.get("invoice_number"))
    books_invoice = _recon_normalize_invoice_number(books_item.get("invoice_number"))
    if gstr1_invoice and books_invoice and gstr1_invoice != books_invoice:
        differences.append(_recon_sales_difference("Invoice Number", "INVOICE_NUMBER_MISMATCH", gstr1_item.get("invoice_number") or "", books_item.get("invoice_number") or "", "Invoice number mismatch"))

    gstr1_section = _recon_sales_infer_gstr1_section(gstr1_item)
    books_section = _recon_sales_infer_books_section(books_item)
    if gstr1_section and books_section and gstr1_section != books_section:
        differences.append(_recon_sales_difference("Classification", "SECTION_MISMATCH", _recon_format_section(gstr1_section), _recon_format_section(books_section), f"{_recon_format_section(gstr1_section)} vs {_recon_format_section(books_section)}"))

    gstr1_gstin = _recon_normalize_gstin(gstr1_item.get("party_gstin") or gstr1_item.get("receiver_gstin"))
    books_gstin = _recon_normalize_gstin(books_item.get("customer_gstin"))
    if (gstr1_section == "B2B" or books_section == "B2B") and gstr1_gstin != books_gstin:
        differences.append(_recon_sales_difference("Customer GSTIN", "GSTIN_MISMATCH", gstr1_gstin or "-", books_gstin or "-", "GSTIN mismatch"))

    gstr1_pos = _recon_normalize_pos(gstr1_item.get("place_of_supply"))
    books_pos = _recon_normalize_pos(books_item.get("place_of_supply"))
    if gstr1_pos and books_pos and gstr1_pos != books_pos:
        differences.append(_recon_sales_difference("Place of Supply", "POS_MISMATCH", gstr1_item.get("place_of_supply") or gstr1_pos, books_item.get("place_of_supply") or books_pos, "POS mismatch"))

    rate = _recon_money_diff(gstr1_item.get("tax_rate"), books_item.get("tax_rate"), left_key="gstr1", right_key="books")
    if rate["mismatched"] and (gstr1_item.get("tax_rate") is not None or books_item.get("tax_rate") is not None):
        differences.append(_recon_sales_difference("Tax Rate", "TAX_RATE_MISMATCH", rate["gstr1"], rate["books"], rate["difference"]))

    compare_abs = _recon_is_credit_or_debit_note(gstr1_item) or _recon_is_credit_or_debit_note(books_item)
    for field, code, key in (
        ("Taxable Value", "TAXABLE_VALUE_MISMATCH", "taxable_value"),
        ("IGST", "IGST_MISMATCH", "igst"),
        ("CGST", "CGST_MISMATCH", "cgst"),
        ("SGST", "SGST_MISMATCH", "sgst"),
        ("CESS", "CESS_MISMATCH", "cess"),
        ("Invoice Value", "INVOICE_VALUE_MISMATCH", "invoice_value"),
    ):
        amount = _recon_money_diff(gstr1_item.get(key), books_item.get(key), absolute=compare_abs, left_key="gstr1", right_key="books")
        if amount["mismatched"]:
            differences.append(_recon_sales_difference(field, code, amount["gstr1"], amount["books"], amount["difference"]))

    def tax_value(row: dict[str, Any], key: str) -> float:
        value = _recon_amount(row.get(key))
        return abs(value) if compare_abs else value

    gstr1_tax = sum(tax_value(gstr1_item, field) for field in ("igst", "cgst", "sgst", "cess"))
    books_tax = sum(tax_value(books_item, field) for field in ("igst", "cgst", "sgst", "cess"))
    if any(item["code"] in {"IGST_MISMATCH", "CGST_MISMATCH", "SGST_MISMATCH", "CESS_MISMATCH"} for item in differences) and abs(gstr1_tax - books_tax) <= RECON_MONEY_TOLERANCE:
        differences.append(_recon_sales_difference("Tax Head Split", "TAX_HEAD_MISMATCH", gstr1_tax, books_tax, "Tax total matches, head split differs"))

    gstr1_date = _recon_normalize_date_key(gstr1_item.get("invoice_date"))
    books_date = _recon_normalize_date_key(books_item.get("book_date") or books_item.get("invoice_date"))
    if gstr1_date and books_date and gstr1_date != books_date:
        differences.append(_recon_sales_difference("Invoice vs Book Date", "DATE_MISMATCH", gstr1_item.get("invoice_date"), books_item.get("book_date") or books_item.get("invoice_date"), "Date mismatch"))

    gstr1_period = _recon_normalize_text(gstr1_item.get("return_period"))
    books_period = _recon_normalize_text(books_item.get("return_period"))
    if gstr1_period and books_period and gstr1_period != books_period:
        differences.append(_recon_sales_difference("Return Period", "RETURN_PERIOD_MISMATCH", gstr1_item.get("return_period"), books_item.get("return_period"), "Return period mismatch"))

    return differences


def _recon_sales_classify_section_action(gstr1: dict[str, Any], books: dict[str, Any]) -> str:
    gstr1_section = _recon_sales_infer_gstr1_section(gstr1)
    books_section = _recon_sales_infer_books_section(books)
    if gstr1_section == "B2C" and books_section == "B2B":
        return "B2C to B2B Amendment"
    if gstr1_section == "B2B" and books_section == "B2C":
        return "B2B to B2C Amendment"
    if gstr1_section == "B2CL" and books_section == "B2B":
        return "B2CL to B2B Amendment"
    if gstr1_section == "B2B" and books_section == "B2CL":
        return "B2B to B2CL Amendment"
    return "Amendment Required - Classification Issue"


def _recon_sales_choose_action_label(differences: list[dict[str, Any]], gstr1: dict[str, Any], books: dict[str, Any]) -> str:
    codes = {item.get("code") for item in differences}
    if "SECTION_MISMATCH" in codes:
        return _recon_sales_classify_section_action(gstr1, books)
    if "TAX_HEAD_MISMATCH" in codes:
        return "Tax Head Reclassification"
    if "GSTIN_MISMATCH" in codes:
        return "Customer GSTIN Amendment Required"
    if "INVOICE_NUMBER_MISMATCH" in codes:
        return "Invoice Number Amendment Required"
    if "POS_MISMATCH" in codes:
        return "POS Amendment Required"
    if "TAX_RATE_MISMATCH" in codes:
        return "Rate Amendment Required"
    if "DATE_MISMATCH" in codes:
        return "Date Amendment Required"
    if "RETURN_PERIOD_MISMATCH" in codes:
        return "Period Review"
    if any(str(code or "").endswith("_MISMATCH") for code in codes):
        return "Value/Tax Amendment Required"
    return "Need Amendment / Correction"


def _recon_sales_classify_pair(
    *,
    gstr1: dict[str, Any],
    books: dict[str, Any],
    differences: list[dict[str, Any]],
    tag_type: str | None = None,
    multiple_books: bool = False,
) -> dict[str, Any]:
    reason_codes = [item["code"] for item in differences if item.get("code")]
    is_amended = bool(gstr1.get("is_amended") or _recon_int(gstr1.get("amendment_count")) > 0)
    if not differences:
        return {
            "tag_status": "tagged" if tag_type else "auto_matched",
            "reconciliation_status": "matched_amended" if is_amended else "matched",
            "action_bucket": "matched",
            "action_label": "Matched - Amended" if is_amended else "Matched",
            "reason_codes": [],
            "action_severity": "success",
            "requires_action": False,
            "is_amended_effective": is_amended,
        }
    if "SECTION_MISMATCH" in reason_codes:
        return {
            "tag_status": "tagged" if tag_type else "auto_matched",
            "reconciliation_status": "classification_issue",
            "action_bucket": "classification_issue",
            "action_label": _recon_sales_choose_action_label(differences, gstr1, books),
            "reason_codes": reason_codes,
            "action_severity": "warning",
            "requires_action": True,
            "is_amended_effective": is_amended,
            "multiple_books": multiple_books,
        }
    return {
        "tag_status": "tagged" if tag_type else "auto_matched",
        "reconciliation_status": "need_further_amendment" if is_amended else "need_amendment",
        "action_bucket": "need_amendment",
        "action_label": "Need Further Amendment" if is_amended else _recon_sales_choose_action_label(differences, gstr1, books),
        "reason_codes": reason_codes,
        "action_severity": "warning",
        "requires_action": True,
        "is_amended_effective": is_amended,
        "multiple_books": multiple_books,
    }


def _recon_sales_classify_missing_books(row: dict[str, Any]) -> dict[str, Any]:
    payload = {
        "tag_status": "untagged",
        "reconciliation_status": "invoice_to_add",
        "action_bucket": "invoice_to_add",
        "action_label": "Invoice to be Added",
        "reason_codes": ["MISSING_IN_GSTR1"],
        "action_severity": "error",
        "requires_action": True,
        "issue": "Invoice available in Books but not in GSTR-1",
        "suggested_action": "Add or amend this invoice into GSTR-1.",
    }
    payload.update(row)
    return payload


def _recon_sales_classify_missing_gstr1(row: dict[str, Any]) -> dict[str, Any]:
    payload = {
        "tag_status": "untagged",
        "reconciliation_status": "delete_from_gstr1",
        "action_bucket": "delete_from_gstr1",
        "action_label": "Delete / Amend from GSTR-1",
        "reason_codes": ["MISSING_IN_BOOKS"],
        "action_severity": "info",
        "requires_action": True,
        "issue": "Invoice available in GSTR-1 but not in Books",
        "suggested_action": "Amend or delete this invoice from GSTR-1, unless Books import is incomplete.",
    }
    payload.update(row)
    return payload


def _recon_duplicate_groups(rows: list[dict[str, Any]], key_fn) -> list[dict[str, Any]]:
    groups: dict[str, list[dict[str, Any]]] = {}
    for row in rows:
        key = key_fn(row)
        if not key or key == "_":
            continue
        groups.setdefault(key, []).append(row)
    return [{"key": key, "records": items} for key, items in groups.items() if len(items) > 1]


def _recon_sales_duplicate_review(source: str, group: dict[str, Any]) -> dict[str, Any]:
    is_gstr1 = source == "gstr1"
    first = group["records"][0] if group.get("records") else {}
    return {
        "id": f"{source}-duplicate-{group.get('key')}",
        "source": source,
        "invoice_number": first.get("invoice_number") or group.get("key"),
        "record_count": len(group.get("records") or []),
        "records": group.get("records") or [],
        "tag_status": "review",
        "reconciliation_status": "review_required",
        "action_bucket": "review_required",
        "action_label": "Duplicate in GSTR-1" if is_gstr1 else "Duplicate in Books",
        "reason_codes": ["DUPLICATE_GSTR1" if is_gstr1 else "DUPLICATE_BOOKS"],
        "action_severity": "warning",
        "requires_action": True,
        "issue": "Multiple GSTR-1 records share the same invoice number" if is_gstr1 else "Multiple Books records share the same invoice number",
    }


def _recon_is_b2c_sales_section(section: str) -> bool:
    return section in {"B2C", "B2CL"}


def _recon_is_regular_gstr1_sales_row(row: dict[str, Any]) -> bool:
    return not _recon_is_b2c_sales_section(_recon_sales_infer_gstr1_section(row))


def _recon_is_regular_books_sales_row(row: dict[str, Any]) -> bool:
    return not _recon_is_b2c_sales_section(_recon_sales_infer_books_section(row))


def _recon_gst_state_text(value: Any) -> str:
    text = str(value or "").strip()
    code = _recon_normalize_pos(text)
    if code.startswith("state:"):
        code = code.split(":", 1)[1]
    if code in GSTR1_STATE_CODE_TO_NAME:
        return f"{code} - {GSTR1_STATE_CODE_TO_NAME[code]}"
    return text or "-"


def _recon_gst_place_key(value: Any) -> str:
    code = _recon_normalize_pos(value)
    if code in GSTR1_STATE_CODE_TO_NAME:
        return f"state:{code}"
    text = re.sub(r"[^a-z0-9]+", "", str(value or "").lower().replace("&", "and"))
    return f"text:{text}" if text else "blank"


def _recon_b2c_side_total(bucket: dict[str, Any]) -> float:
    return sum(_recon_amount(bucket.get(field)) for field in ("igst", "cgst", "sgst", "cess"))


def _recon_b2c_bucket_matched(bucket: dict[str, Any]) -> bool:
    return all(
        abs(_recon_amount(bucket["gstr1"].get(field)) - _recon_amount(bucket["books"].get(field))) < RECON_MONEY_TOLERANCE
        for field in ("taxable_value", "igst", "cgst", "sgst", "cess")
    )


def _recon_add_b2c_aggregate_side(side: dict[str, Any], row: dict[str, Any], prefix: str) -> None:
    for field in ("taxable_value", "igst", "cgst", "sgst", "cess"):
        side[field] += _recon_amount(row.get(f"{prefix}_{field}"))


def _recon_sales_b2c_tagged_matches(
    db: Session,
    *,
    client_id: int,
    financial_year_id: int,
    period_scope: dict[str, Any],
    scope: GstinScope,
) -> list[dict[str, Any]]:
    filters = [
        "t.client_id = :client_id",
        "t.financial_year_id = :financial_year_id",
        "COALESCE(t.is_confirmed, false) = true",
        """(
            g.invoice_type IN ('B2CS', 'B2CL')
            OR UPPER(COALESCE(b.invoice_type, '')) LIKE 'B2C%'
            OR NULLIF(TRIM(COALESCE(b.customer_gstin, '')), '') IS NULL
            OR UPPER(TRIM(COALESCE(b.customer_gstin, ''))) IN ('NA', 'B2C', 'URP', 'UNREGISTERED')
        )""",
    ]
    params: dict[str, Any] = {"client_id": client_id, "financial_year_id": financial_year_id}
    _append_return_gstin_scope(filters, params, scope, alias="g")
    _append_return_gstin_scope(filters, params, scope, alias="b")
    _recon_append_period_filters(filters, params, period_scope, alias="g", date_expr="COALESCE(g.invoice_date, to_date(g.return_period, 'MMYYYY'))")
    rows = db.execute(
        text(
            f"""
            SELECT t.id AS tag_id,
                   t.match_type,
                   g.id AS gstr1_id,
                   g.invoice_type AS gstr1_invoice_type,
                   g.return_period AS gstr1_return_period,
                   g.invoice_number AS gstr1_invoice_number,
                   g.invoice_date AS gstr1_invoice_date,
                   g.receiver_name AS gstr1_receiver_name,
                   g.receiver_gstin AS gstr1_receiver_gstin,
                   g.place_of_supply AS gstr1_place_of_supply,
                   g.taxable_value AS gstr1_taxable_value,
                   g.igst AS gstr1_igst,
                   g.cgst AS gstr1_cgst,
                   g.sgst AS gstr1_sgst,
                   g.cess AS gstr1_cess,
                   g.invoice_value AS gstr1_invoice_value,
                   g.rate AS gstr1_rate,
                   b.id AS books_sales_id,
                   b.invoice_type AS books_invoice_type,
                   b.return_period AS books_return_period,
                   b.invoice_number AS books_invoice_number,
                   b.invoice_date AS books_invoice_date,
                   b.book_date AS books_book_date,
                   b.customer_name AS books_customer_name,
                   b.customer_gstin AS books_customer_gstin,
                   b.place_of_supply AS books_place_of_supply,
                   b.taxable_value AS books_taxable_value,
                   b.igst AS books_igst,
                   b.cgst AS books_cgst,
                   b.sgst AS books_sgst,
                   b.cess AS books_cess,
                   b.invoice_value AS books_invoice_value,
                   b.rate AS books_rate
              FROM gstr1_books_tags t
              JOIN gstr1_data g ON t.gstr1_id = g.id
              JOIN books_sales b ON t.books_sales_id = b.id
             WHERE {' AND '.join(filters)}
            """
        ),
        params,
    ).mappings().all()
    buckets: dict[str, dict[str, Any]] = {}
    for raw_row in rows:
        row = _sql_row_dict(raw_row)
        raw_pos = row.get("gstr1_place_of_supply") or row.get("books_place_of_supply") or ""
        key = _recon_gst_place_key(raw_pos)
        if key not in buckets:
            buckets[key] = {
                "pos": raw_pos or "",
                "posLabel": _recon_gst_state_text(raw_pos),
                "tagIds": [],
                "matchTypes": set(),
                "gstr1Ids": set(),
                "booksIds": set(),
                "gstr1": {"taxable_value": 0.0, "igst": 0.0, "cgst": 0.0, "sgst": 0.0, "cess": 0.0, "transactions": []},
                "books": {"taxable_value": 0.0, "igst": 0.0, "cgst": 0.0, "sgst": 0.0, "cess": 0.0, "transactions": []},
            }
        bucket = buckets[key]
        bucket["tagIds"].append(row.get("tag_id"))
        bucket["matchTypes"].add(row.get("match_type") or "manual")
        if row.get("gstr1_id") not in bucket["gstr1Ids"]:
            bucket["gstr1Ids"].add(row.get("gstr1_id"))
            _recon_add_b2c_aggregate_side(bucket["gstr1"], row, "gstr1")
            bucket["gstr1"]["transactions"].append(
                {
                    "id": row.get("gstr1_id"),
                    "invoice_type": row.get("gstr1_invoice_type"),
                    "return_period": row.get("gstr1_return_period"),
                    "invoice_number": row.get("gstr1_invoice_number"),
                    "invoice_date": row.get("gstr1_invoice_date"),
                    "receiver_name": row.get("gstr1_receiver_name"),
                    "receiver_gstin": row.get("gstr1_receiver_gstin"),
                    "place_of_supply": row.get("gstr1_place_of_supply"),
                    "taxable_value": row.get("gstr1_taxable_value"),
                    "igst": row.get("gstr1_igst"),
                    "cgst": row.get("gstr1_cgst"),
                    "sgst": row.get("gstr1_sgst"),
                    "cess": row.get("gstr1_cess"),
                    "invoice_value": row.get("gstr1_invoice_value"),
                    "rate": row.get("gstr1_rate"),
                }
            )
        if row.get("books_sales_id") not in bucket["booksIds"]:
            bucket["booksIds"].add(row.get("books_sales_id"))
            _recon_add_b2c_aggregate_side(bucket["books"], row, "books")
            bucket["books"]["transactions"].append(
                {
                    "id": row.get("books_sales_id"),
                    "invoice_type": row.get("books_invoice_type"),
                    "return_period": row.get("books_return_period"),
                    "invoice_number": row.get("books_invoice_number"),
                    "invoice_date": row.get("books_invoice_date"),
                    "book_date": row.get("books_book_date"),
                    "customer_name": row.get("books_customer_name"),
                    "customer_gstin": row.get("books_customer_gstin"),
                    "place_of_supply": row.get("books_place_of_supply"),
                    "taxable_value": row.get("books_taxable_value"),
                    "igst": row.get("books_igst"),
                    "cgst": row.get("books_cgst"),
                    "sgst": row.get("books_sgst"),
                    "cess": row.get("books_cess"),
                    "invoice_value": row.get("books_invoice_value"),
                    "rate": row.get("books_rate"),
                }
            )

    matches: list[dict[str, Any]] = []
    for bucket in buckets.values():
        if not _recon_b2c_bucket_matched(bucket):
            continue
        gstr1_tax = _recon_b2c_side_total(bucket["gstr1"])
        books_tax = _recon_b2c_side_total(bucket["books"])
        gstr1_count = len(bucket["gstr1Ids"])
        books_count = len(bucket["booksIds"])
        matches.append(
            {
                "gstr1": {
                    "id": ",".join(str(value) for value in bucket["gstr1Ids"]),
                    "invoice_number": f"B2C {bucket['posLabel']}",
                    "invoice_type": "B2C Tagged",
                    "place_of_supply": bucket["posLabel"],
                    "receiver_name": f"{gstr1_count} GSTR-1 row(s)",
                    "taxable_value": bucket["gstr1"]["taxable_value"],
                    "igst": bucket["gstr1"]["igst"],
                    "cgst": bucket["gstr1"]["cgst"],
                    "sgst": bucket["gstr1"]["sgst"],
                    "cess": bucket["gstr1"]["cess"],
                    "invoice_value": bucket["gstr1"]["taxable_value"] + gstr1_tax,
                    "_transactions": bucket["gstr1"]["transactions"],
                },
                "books": {
                    "id": ",".join(str(value) for value in bucket["booksIds"]),
                    "invoice_number": f"B2C {bucket['posLabel']}",
                    "invoice_type": "B2C Tagged",
                    "place_of_supply": bucket["posLabel"],
                    "customer_name": f"{books_count} Books row(s)",
                    "taxable_value": bucket["books"]["taxable_value"],
                    "igst": bucket["books"]["igst"],
                    "cgst": bucket["books"]["cgst"],
                    "sgst": bucket["books"]["sgst"],
                    "cess": bucket["books"]["cess"],
                    "invoice_value": bucket["books"]["taxable_value"] + books_tax,
                    "_books_details": bucket["books"]["transactions"],
                },
                "source_scope": "b2c",
                "match_by": bucket["posLabel"],
                "tag_type": ", ".join(sorted(bucket["matchTypes"])),
                "tagged_count": len(bucket["tagIds"]),
                "gstr1_count": gstr1_count,
                "books_count": books_count,
                "differences": [],
                "tag_status": "tagged",
                "reconciliation_status": "matched",
                "action_bucket": "matched",
                "action_label": "B2C Tagged Matched",
                "reason_codes": [],
                "action_severity": "success",
                "requires_action": False,
            }
        )
    return matches


def _recon_aggregate_books_rows(rows: list[dict[str, Any]], *, id_field: str = "id") -> dict[str, Any]:
    if len(rows) == 1:
        return rows[0]
    aggregate = dict(rows[0])
    aggregate.update(
        {
            "id": ",".join(str(row.get(id_field)) for row in rows),
            "invoice_number": ", ".join(str(row.get("invoice_number") or "") for row in rows),
            "invoice_date": rows[0].get("invoice_date"),
            "taxable_value": sum(_recon_amount(row.get("taxable_value")) for row in rows),
            "igst": sum(_recon_amount(row.get("igst")) for row in rows),
            "cgst": sum(_recon_amount(row.get("cgst")) for row in rows),
            "sgst": sum(_recon_amount(row.get("sgst")) for row in rows),
            "cess": sum(_recon_amount(row.get("cess")) for row in rows),
            "invoice_value": sum(_recon_amount(row.get("invoice_value")) for row in rows),
            "_multiple": True,
            "_books_count": len(rows),
            "_books_details": rows,
        }
    )
    if any(bool(row.get("itc_claimed")) for row in rows):
        aggregate["itc_claimed"] = True
    return aggregate


def _recon_sales_response(
    db: Session,
    *,
    client_id: int,
    financial_year_id: int,
    period_scope: dict[str, Any],
    scope: GstinScope,
) -> dict[str, Any]:
    gstr1_filters = ["client_id = :client_id", "financial_year_id = :financial_year_id"]
    gstr1_params: dict[str, Any] = {"client_id": client_id, "financial_year_id": financial_year_id}
    _append_return_gstin_scope(gstr1_filters, gstr1_params, scope)
    gstr1_rows = db.execute(
        text(
            f"""
            SELECT id, invoice_number, invoice_date, return_period, receiver_gstin, receiver_name,
                   party_gstin, place_of_supply, invoice_type, note_type, taxable_value,
                   COALESCE(tax_rate, rate) AS tax_rate, igst, cgst, sgst, cess, invoice_value,
                   filing_date, created_at, supplier_gstin, raw_data
              FROM gstr1_data
             WHERE {' AND '.join(gstr1_filters)}
             ORDER BY invoice_number
            """
        ),
        gstr1_params,
    ).mappings().all()

    books_filters = ["client_id = :client_id", "financial_year_id = :financial_year_id", "COALESCE(is_ignored, false) = false"]
    books_params: dict[str, Any] = {"client_id": client_id, "financial_year_id": financial_year_id}
    _append_return_gstin_scope(books_filters, books_params, scope)
    _recon_append_period_filters(books_filters, books_params, period_scope, date_expr="COALESCE(book_date, invoice_date, to_date(return_period, 'MMYYYY'))")
    books_rows = db.execute(
        text(
            f"""
            SELECT id, invoice_number, invoice_date, book_date, return_period, customer_gstin,
                   place_of_supply, taxable_value, COALESCE(tax_rate, rate) AS tax_rate,
                   igst, cgst, sgst, cess, invoice_value, customer_name, invoice_type, note_type
              FROM books_sales
             WHERE {' AND '.join(books_filters)}
             ORDER BY invoice_number
            """
        ),
        books_params,
    ).mappings().all()

    tags_filters = [
        "t.client_id = :client_id",
        "t.financial_year_id = :financial_year_id",
        "COALESCE(t.is_confirmed, false) = true",
    ]
    tags_params: dict[str, Any] = {"client_id": client_id, "financial_year_id": financial_year_id}
    _append_return_gstin_scope(tags_filters, tags_params, scope, alias="g")
    _append_return_gstin_scope(tags_filters, tags_params, scope, alias="b")
    _recon_append_period_filters(tags_filters, tags_params, period_scope, alias="b", date_expr="COALESCE(b.book_date, b.invoice_date, to_date(b.return_period, 'MMYYYY'))")
    tag_rows = db.execute(
        text(
            f"""
            SELECT t.gstr1_id, t.books_sales_id, t.match_type
              FROM gstr1_books_tags t
              JOIN gstr1_data g ON g.id = t.gstr1_id
              JOIN books_sales b ON b.id = t.books_sales_id
             WHERE {' AND '.join(tags_filters)}
            """
        ),
        tags_params,
    ).mappings().all()

    raw_gstr1 = [_sql_row_dict(row) for row in gstr1_rows]
    gstr1_data = _filter_effective_gstr1_rows(
        _build_effective_gstr1_rows(raw_gstr1),
        return_period=period_scope.get("returnPeriod"),
        start_date=period_scope.get("startDate"),
        end_date=period_scope.get("endDate"),
    )
    books_data = [_sql_row_dict(row) for row in books_rows]
    regular_gstr1 = [row for row in gstr1_data if _recon_is_regular_gstr1_sales_row(row)]
    regular_books = [row for row in books_data if _recon_is_regular_books_sales_row(row)]
    gstr1_by_id: dict[Any, dict[str, Any]] = {}
    for item in regular_gstr1:
        gstr1_by_id[item.get("id")] = item
        for superseded_id in item.get("superseded_gstr1_ids") or []:
            gstr1_by_id[superseded_id] = item
    books_by_id = {item.get("id"): item for item in regular_books}

    matched: list[dict[str, Any]] = []
    mismatched: list[dict[str, Any]] = []
    missing_in_gstr1: list[dict[str, Any]] = []
    missing_in_books: list[dict[str, Any]] = []
    need_amendment: list[dict[str, Any]] = []
    invoice_to_add: list[dict[str, Any]] = []
    delete_from_gstr1: list[dict[str, Any]] = []
    classification_issues: list[dict[str, Any]] = []
    review_required: list[dict[str, Any]] = []
    tagged_gstr1_ids: set[Any] = set()
    tagged_books_ids: set[Any] = set()
    tag_groups: dict[Any, dict[str, Any]] = {}
    for raw_tag in tag_rows:
        tag = _sql_row_dict(raw_tag)
        gstr1_item = gstr1_by_id.get(tag.get("gstr1_id"))
        books_item = books_by_id.get(tag.get("books_sales_id"))
        if not gstr1_item or not books_item:
            continue
        tagged_gstr1_ids.add(gstr1_item.get("id"))
        tagged_books_ids.add(books_item.get("id"))
        group = tag_groups.setdefault(gstr1_item.get("id"), {"gstr1": gstr1_item, "booksItems": [], "matchTypes": []})
        group["booksItems"].append(books_item)
        group["matchTypes"].append(tag.get("match_type"))

    for group in tag_groups.values():
        gstr1_item = group["gstr1"]
        books_items = group["booksItems"]
        tag_type = ", ".join(str(value or "") for value in group["matchTypes"])
        aggregated_books = _recon_aggregate_books_rows(books_items)
        differences = _recon_sales_compare_invoices(gstr1_item, aggregated_books)
        action = _recon_sales_classify_pair(gstr1=gstr1_item, books=aggregated_books, differences=differences, tag_type=tag_type, multiple_books=len(books_items) > 1)
        result = {
            "gstr1": gstr1_item,
            "books": aggregated_books,
            "tag_type": tag_type,
            "multiple_books": len(books_items) > 1,
            "books_count": len(books_items),
            "differences": differences,
            **action,
        }
        if action["action_bucket"] == "matched":
            matched.append(result)
        elif action["action_bucket"] == "classification_issue":
            classification_issues.append(result)
            mismatched.append(result)
        elif action["action_bucket"] == "need_amendment":
            need_amendment.append(result)
            mismatched.append(result)
        else:
            review_required.append(result)
            mismatched.append(result)

    gstr1_map = {
        _recon_normalize_invoice_number(item.get("invoice_number")): item
        for item in regular_gstr1
        if item.get("id") not in tagged_gstr1_ids
    }
    books_map = {
        _recon_normalize_invoice_number(item.get("invoice_number")): item
        for item in regular_books
        if item.get("id") not in tagged_books_ids
    }

    for books_item in regular_books:
        if books_item.get("id") in tagged_books_ids:
            continue
        gstr1_item = gstr1_map.get(_recon_normalize_invoice_number(books_item.get("invoice_number")))
        if not gstr1_item:
            item = _recon_sales_classify_missing_books({"source": "books", **books_item})
            missing_in_gstr1.append(item)
            invoice_to_add.append(item)
            continue
        differences = _recon_sales_compare_invoices(gstr1_item, books_item)
        action = _recon_sales_classify_pair(gstr1=gstr1_item, books=books_item, differences=differences)
        result = {"gstr1": gstr1_item, "books": books_item, "differences": differences, **action}
        if action["action_bucket"] == "matched":
            matched.append(result)
        elif action["action_bucket"] == "classification_issue":
            classification_issues.append(result)
            mismatched.append(result)
        elif action["action_bucket"] == "need_amendment":
            need_amendment.append(result)
            mismatched.append(result)
        else:
            review_required.append(result)
            mismatched.append(result)

    for gstr1_item in regular_gstr1:
        if gstr1_item.get("id") in tagged_gstr1_ids:
            continue
        if _recon_normalize_invoice_number(gstr1_item.get("invoice_number")) not in books_map:
            item = _recon_sales_classify_missing_gstr1({"source": "gstr1", **gstr1_item})
            missing_in_books.append(item)
            delete_from_gstr1.append(item)

    for group in _recon_duplicate_groups(regular_gstr1, lambda row: _recon_normalize_invoice_number(row.get("invoice_number"))):
        review_required.append(_recon_sales_duplicate_review("gstr1", group))
    for group in _recon_duplicate_groups(regular_books, lambda row: _recon_normalize_invoice_number(row.get("invoice_number"))):
        review_required.append(_recon_sales_duplicate_review("books", group))

    regular_matched_count = len(matched)
    b2c_tagged_matched = _recon_sales_b2c_tagged_matches(
        db,
        client_id=client_id,
        financial_year_id=financial_year_id,
        period_scope=period_scope,
        scope=scope,
    )
    matched.extend(b2c_tagged_matched)
    summary = {
        "totalGstr1": len(regular_gstr1),
        "totalBooks": len(regular_books),
        "b2cGstr1Excluded": len(gstr1_data) - len(regular_gstr1),
        "b2cBooksExcluded": len(books_data) - len(regular_books),
        "regularMatched": regular_matched_count,
        "b2cTaggedMatched": len(b2c_tagged_matched),
        "matched": len(matched),
        "mismatched": len(mismatched),
        "missingInGstr1": len(missing_in_gstr1),
        "missingInBooks": len(missing_in_books),
        "needAmendment": len(need_amendment),
        "invoiceToAdd": len(invoice_to_add),
        "deleteFromGstr1": len(delete_from_gstr1),
        "classificationIssues": len(classification_issues),
        "reviewRequired": len(review_required),
        "gstr1TaxableValue": _recon_sum_signed_amount(regular_gstr1, "taxable_value"),
        "booksTaxableValue": _recon_sum_signed_amount(regular_books, "taxable_value"),
        "gstr1TotalTax": _recon_sum_signed_tax_total(regular_gstr1),
        "booksTotalTax": _recon_sum_signed_tax_total(regular_books),
    }
    summary["taxableValueDifference"] = summary["gstr1TaxableValue"] - summary["booksTaxableValue"]
    summary["taxDifference"] = summary["gstr1TotalTax"] - summary["booksTotalTax"]
    return {
        "summary": summary,
        "matched": matched,
        "mismatched": mismatched,
        "missingInGstr1": missing_in_gstr1,
        "missingInBooks": missing_in_books,
        "needAmendment": need_amendment,
        "invoiceToAdd": invoice_to_add,
        "deleteFromGstr1": delete_from_gstr1,
        "classificationIssues": classification_issues,
        "reviewRequired": review_required,
    }


def _recon_truthy_flag(value: Any) -> bool:
    return _recon_normalize_text(value) in {"Y", "YES", "TRUE", "AVAILABLE", "AVAIL", "ELIGIBLE", "1"}


def _recon_falsey_flag(value: Any) -> bool:
    return _recon_normalize_text(value) in {"N", "NO", "FALSE", "UNAVAILABLE", "NOT AVAILABLE", "INELIGIBLE", "0"}


def _recon_gstr2b_itc_available_flag(value: Any) -> bool:
    if value is None or value == "":
        return True
    if _recon_falsey_flag(value):
        return False
    if _recon_truthy_flag(value):
        return True
    return True


def _recon_books_itc_claimed(value: Any) -> bool:
    if value is False:
        return False
    if value is True:
        return True
    if value is None or value == "":
        return True
    if _recon_falsey_flag(value):
        return False
    if _recon_truthy_flag(value):
        return True
    return True


def _recon_purchase_infer_gstr2b_section(row: dict[str, Any]) -> str:
    if row.get("is_rejected") is True or _recon_normalize_text(row.get("is_rejected")) == "TRUE":
        return "REJECTED"
    raw = _recon_normalize_text(row.get("document_type") or row.get("invoice_type") or row.get("note_type") or row.get("source_type"))
    note = _recon_normalize_text(row.get("note_type"))
    source = _recon_normalize_text(row.get("source_type"))
    reverse_charge = _recon_normalize_text(row.get("reverse_charge"))
    if "ISD" in raw or "ISD" in source:
        return "ISD"
    if "IMPGSEZ" in raw:
        return "IMPORT_SEZ"
    if "IMPG" in raw or "IMPORT" in raw:
        return "IMPORT"
    if any(token in raw for token in ("CDN", "DNR")) or "CREDIT" in note or "DEBIT" in note:
        return "CREDIT_DEBIT_NOTE"
    if "B2BA" in raw or "AMEND" in raw:
        return "B2B_AMENDMENT"
    if reverse_charge in {"Y", "YES"} or "RCM" in raw:
        return "RCM"
    if "B2B" in raw:
        return "B2B"
    return raw or "B2B"


def _recon_purchase_infer_books_section(row: dict[str, Any]) -> str:
    raw = _recon_normalize_text(row.get("invoice_type") or row.get("note_type") or row.get("voucher_type"))
    note = _recon_normalize_text(row.get("note_type"))
    reverse_charge = _recon_normalize_text(row.get("reverse_charge"))
    if "ISD" in raw:
        return "ISD"
    if "IMPGSEZ" in raw:
        return "IMPORT_SEZ"
    if "IMPG" in raw or "IMPORT" in raw or row.get("boe_number") or row.get("boe_date"):
        return "IMPORT"
    if any(token in raw for token in ("CDN", "DNR")) or "CREDIT" in note or "DEBIT" in note:
        return "CREDIT_DEBIT_NOTE"
    if reverse_charge in {"Y", "YES"} or "RCM" in raw:
        return "RCM"
    if "B2B" in raw:
        return "B2B"
    return raw or "B2B"


def _recon_purchase_difference(field: str, code: str, gstr2b: Any, books: Any, diff_value: Any = None) -> dict[str, Any]:
    return {"field": field, "code": code, "gstr2b": gstr2b, "books": books, "difference": diff_value}


def _recon_purchase_compare_invoices(gstr2b_item: dict[str, Any], books_item: dict[str, Any]) -> list[dict[str, Any]]:
    differences: list[dict[str, Any]] = []
    gstr2b_invoice = _recon_normalize_invoice_number(gstr2b_item.get("invoice_number"))
    books_invoice = _recon_normalize_invoice_number(books_item.get("invoice_number"))
    if gstr2b_invoice and books_invoice and gstr2b_invoice != books_invoice:
        differences.append(_recon_purchase_difference("Invoice Number", "INVOICE_NUMBER_MISMATCH", gstr2b_item.get("invoice_number") or "", books_item.get("invoice_number") or "", "Invoice number mismatch"))

    gstr2b_section = _recon_purchase_infer_gstr2b_section(gstr2b_item)
    books_section = _recon_purchase_infer_books_section(books_item)
    if gstr2b_section and books_section and gstr2b_section != books_section:
        differences.append(_recon_purchase_difference("Classification", "SECTION_MISMATCH", _recon_format_section(gstr2b_section), _recon_format_section(books_section), f"{_recon_format_section(gstr2b_section)} vs {_recon_format_section(books_section)}"))

    gstr2b_gstin = _recon_normalize_gstin(gstr2b_item.get("supplier_gstin"))
    books_gstin = _recon_normalize_gstin(books_item.get("supplier_gstin"))
    if gstr2b_gstin and books_gstin and gstr2b_gstin != books_gstin:
        differences.append(_recon_purchase_difference("Supplier GSTIN", "GSTIN_MISMATCH", gstr2b_gstin, books_gstin, "Supplier GSTIN mismatch"))

    gstr2b_pos = _recon_normalize_pos(gstr2b_item.get("place_of_supply"))
    books_pos = _recon_normalize_pos(books_item.get("place_of_supply"))
    if gstr2b_pos and books_pos and gstr2b_pos != books_pos:
        differences.append(_recon_purchase_difference("Place of Supply", "POS_MISMATCH", gstr2b_item.get("place_of_supply") or gstr2b_pos, books_item.get("place_of_supply") or books_pos, "POS mismatch"))

    for field, code, key in (
        ("Taxable Value", "TAXABLE_VALUE_MISMATCH", "taxable_value"),
        ("IGST", "IGST_MISMATCH", "igst"),
        ("CGST", "CGST_MISMATCH", "cgst"),
        ("SGST", "SGST_MISMATCH", "sgst"),
        ("CESS", "CESS_MISMATCH", "cess"),
        ("Invoice Value", "INVOICE_VALUE_MISMATCH", "invoice_value"),
    ):
        amount = _recon_money_diff(gstr2b_item.get(key), books_item.get(key), left_key="gstr2b", right_key="books")
        if amount["mismatched"]:
            differences.append(_recon_purchase_difference(field, code, amount["gstr2b"], amount["books"], amount["difference"]))

    gstr2b_tax = sum(_recon_amount(gstr2b_item.get(field)) for field in ("igst", "cgst", "sgst", "cess"))
    books_tax = sum(_recon_amount(books_item.get(field)) for field in ("igst", "cgst", "sgst", "cess"))
    if any(item["code"] in {"IGST_MISMATCH", "CGST_MISMATCH", "SGST_MISMATCH", "CESS_MISMATCH"} for item in differences) and abs(gstr2b_tax - books_tax) <= RECON_MONEY_TOLERANCE:
        differences.append(_recon_purchase_difference("Tax Head Split", "TAX_HEAD_MISMATCH", gstr2b_tax, books_tax, "Tax total matches, head split differs"))

    gstr2b_date = _recon_normalize_date_key(gstr2b_item.get("invoice_date"))
    books_date = _recon_normalize_date_key(books_item.get("book_voucher_date") or books_item.get("invoice_date"))
    if gstr2b_date and books_date and gstr2b_date != books_date:
        differences.append(_recon_purchase_difference("Invoice vs Book Date", "DATE_MISMATCH", gstr2b_item.get("invoice_date"), books_item.get("book_voucher_date") or books_item.get("invoice_date"), "Date mismatch"))

    gstr2b_period = _recon_normalize_text(gstr2b_item.get("return_period"))
    books_period = _recon_normalize_text(books_item.get("return_period"))
    if gstr2b_period and books_period and gstr2b_period != books_period:
        differences.append(_recon_purchase_difference("Return Period", "RETURN_PERIOD_MISMATCH", gstr2b_item.get("return_period"), books_item.get("return_period"), "Return period mismatch"))
    return differences


def _recon_purchase_itc_issue(gstr2b_item: dict[str, Any], books_item: dict[str, Any]) -> dict[str, Any] | None:
    gstr2b_available = _recon_gstr2b_itc_available_flag(gstr2b_item.get("itc_availability"))
    books_claimed = _recon_books_itc_claimed(books_item.get("itc_eligible"))
    if gstr2b_available and not books_claimed:
        return {
            "issue": "ITC available in GSTR-2B but not claimed in Books",
            "code": "ITC_AVAILABLE_NOT_CLAIMED",
            "action_label": "ITC Claim Opportunity",
            "action_bucket": "itc_opportunity",
            "action_severity": "info",
        }
    if not gstr2b_available and books_claimed:
        return {
            "issue": f"ITC claimed in Books but not available in GSTR-2B. Reason: {gstr2b_item.get('reason') or 'Unknown'}",
            "code": "ITC_CLAIMED_NOT_AVAILABLE",
            "action_label": "Reverse / Defer ITC",
            "action_bucket": "itc_at_risk",
            "action_severity": "error",
        }
    return None


def _recon_purchase_choose_label(differences: list[dict[str, Any]]) -> str:
    codes = {item.get("code") for item in differences}
    if "SECTION_MISMATCH" in codes:
        return "Classification Review Required"
    if "TAX_HEAD_MISMATCH" in codes:
        return "Tax Head Reclassification"
    if "GSTIN_MISMATCH" in codes:
        return "Supplier GSTIN Review"
    if "INVOICE_NUMBER_MISMATCH" in codes:
        return "Invoice Number Review"
    if "POS_MISMATCH" in codes:
        return "Place of Supply Review"
    if "DATE_MISMATCH" in codes:
        return "Period / Date Review"
    if "RETURN_PERIOD_MISMATCH" in codes:
        return "Return Period Review"
    if any(str(code or "").endswith("_MISMATCH") for code in codes):
        return "Value / ITC Correction Required"
    return "Need Correction / Supplier Amendment"


def _recon_purchase_classify_pair(
    *,
    gstr2b: dict[str, Any],
    books: dict[str, Any],
    differences: list[dict[str, Any]],
    tag_type: str | None = None,
    multiple_books: bool = False,
) -> dict[str, Any]:
    itc_issue = _recon_purchase_itc_issue(gstr2b, books)
    reason_codes = [item["code"] for item in differences if item.get("code")]
    if itc_issue:
        reason_codes.append(itc_issue["code"])
    if not differences and not itc_issue:
        return {
            "tag_status": "tagged" if tag_type else "auto_matched",
            "reconciliation_status": "matched",
            "action_bucket": "matched",
            "action_label": "Matched",
            "reason_codes": [],
            "action_severity": "success",
            "requires_action": False,
            "multiple_books": multiple_books,
        }
    if itc_issue and not differences:
        return {
            "tag_status": "tagged" if tag_type else "auto_matched",
            "reconciliation_status": itc_issue["action_bucket"],
            "action_bucket": itc_issue["action_bucket"],
            "action_label": itc_issue["action_label"],
            "reason_codes": reason_codes,
            "action_severity": itc_issue["action_severity"],
            "requires_action": True,
            "issue": itc_issue["issue"],
            "multiple_books": multiple_books,
        }
    if "SECTION_MISMATCH" in reason_codes:
        return {
            "tag_status": "tagged" if tag_type else "auto_matched",
            "reconciliation_status": "classification_issue",
            "action_bucket": "classification_issue",
            "action_label": "Classification Review Required",
            "reason_codes": reason_codes,
            "action_severity": "warning",
            "requires_action": True,
            "issue": itc_issue["issue"] if itc_issue else "GSTR-2B and Books classify the inward supply differently.",
            "multiple_books": multiple_books,
        }
    return {
        "tag_status": "tagged" if tag_type else "auto_matched",
        "reconciliation_status": itc_issue["action_bucket"] if itc_issue else "need_correction",
        "action_bucket": itc_issue["action_bucket"] if itc_issue else "need_correction",
        "action_label": itc_issue["action_label"] if itc_issue else _recon_purchase_choose_label(differences),
        "reason_codes": reason_codes,
        "action_severity": itc_issue["action_severity"] if itc_issue else "warning",
        "requires_action": True,
        "issue": itc_issue["issue"] if itc_issue else "Tagged GSTR-2B and Books purchase values do not match.",
        "multiple_books": multiple_books,
    }


def _recon_purchase_classify_missing_books(row: dict[str, Any]) -> dict[str, Any]:
    payload = {
        "tag_status": "untagged",
        "reconciliation_status": "itc_at_risk",
        "action_bucket": "itc_at_risk",
        "action_label": "ITC at Risk - Missing in GSTR-2B",
        "reason_codes": ["MISSING_IN_GSTR2B"],
        "action_severity": "error",
        "requires_action": True,
        "issue": "Invoice available in Books but not in GSTR-2B; ITC should be held or supplier follow-up is required.",
        "suggested_action": "Do not consider this invoice for ITC claim until it appears in GSTR-2B or a conscious override is recorded.",
    }
    payload.update(row)
    return payload


def _recon_purchase_classify_missing_gstr2b(row: dict[str, Any]) -> dict[str, Any]:
    payload = {
        "tag_status": "untagged",
        "reconciliation_status": "potential_itc_claim",
        "action_bucket": "potential_itc_claim",
        "action_label": "Potential ITC Claim - Missing in Books",
        "reason_codes": ["MISSING_IN_BOOKS"],
        "action_severity": "info",
        "requires_action": True,
        "issue": "Invoice available in GSTR-2B but not in Books; Books purchase entry or claim review may be required.",
        "suggested_action": "Verify whether the purchase is unbooked, booked under another voucher, or intentionally ignored.",
    }
    payload.update(row)
    return payload


def _recon_purchase_duplicate_review(source: str, group: dict[str, Any]) -> dict[str, Any]:
    is_gstr2b = source == "gstr2b"
    first = group["records"][0] if group.get("records") else {}
    return {
        "id": f"{source}-duplicate-{group.get('key')}",
        "source": source,
        "invoice_number": first.get("invoice_number") or group.get("key"),
        "supplier_gstin": first.get("supplier_gstin") or "",
        "record_count": len(group.get("records") or []),
        "records": group.get("records") or [],
        "tag_status": "review",
        "reconciliation_status": "review_required",
        "action_bucket": "review_required",
        "action_label": "Duplicate in GSTR-2B" if is_gstr2b else "Duplicate in Books Purchases",
        "reason_codes": ["DUPLICATE_GSTR2B" if is_gstr2b else "DUPLICATE_BOOKS_PURCHASES"],
        "action_severity": "warning",
        "requires_action": True,
        "issue": "Multiple GSTR-2B records share the same supplier GSTIN and invoice number" if is_gstr2b else "Multiple Books purchases share the same supplier GSTIN and invoice number",
    }


def _recon_purchase_match_key(row: dict[str, Any]) -> str:
    return f"{_recon_normalize_gstin(row.get('supplier_gstin'))}_{_recon_normalize_invoice_number(row.get('invoice_number'))}"


def _recon_purchase_response(
    db: Session,
    *,
    client_id: int,
    financial_year_id: int,
    period_scope: dict[str, Any],
    scope: GstinScope,
) -> dict[str, Any]:
    gstr2b_filters = ["client_id = :client_id", "financial_year_id = :financial_year_id"]
    gstr2b_params: dict[str, Any] = {"client_id": client_id, "financial_year_id": financial_year_id}
    _append_return_gstin_scope(gstr2b_filters, gstr2b_params, scope)
    _recon_append_period_filters(gstr2b_filters, gstr2b_params, period_scope, date_expr="COALESCE(invoice_date, to_date(return_period, 'MMYYYY'))")
    gstr2b_rows = db.execute(
        text(
            f"""
            SELECT id, supplier_gstin, supplier_name, invoice_number, invoice_date, return_period,
                   place_of_supply, reverse_charge, taxable_value, igst, cgst, sgst, cess,
                   itc_availability, reason, invoice_value, document_type, source_type, note_type, is_rejected
              FROM gstr2b_data
             WHERE {' AND '.join(gstr2b_filters)}
             ORDER BY supplier_gstin, invoice_number
            """
        ),
        gstr2b_params,
    ).mappings().all()

    books_filters = ["client_id = :client_id", "financial_year_id = :financial_year_id"]
    books_params: dict[str, Any] = {"client_id": client_id, "financial_year_id": financial_year_id}
    _append_return_gstin_scope(books_filters, books_params, scope)
    _recon_append_period_filters(books_filters, books_params, period_scope, date_expr="COALESCE(book_voucher_date, invoice_date, to_date(return_period, 'MMYYYY'))")
    books_rows = db.execute(
        text(
            f"""
            SELECT id, supplier_gstin, supplier_name, invoice_number, invoice_date, book_voucher_date,
                   return_period, place_of_supply, reverse_charge, note_type, boe_number, boe_date,
                   taxable_value, COALESCE(tax_rate, rate) AS tax_rate, igst, cgst, sgst, cess,
                   itc_eligible, invoice_value
              FROM books_purchases
             WHERE {' AND '.join(books_filters)}
             ORDER BY supplier_gstin, invoice_number
            """
        ),
        books_params,
    ).mappings().all()

    tags_filters = ["t.client_id = :client_id", "t.financial_year_id = :financial_year_id", "COALESCE(t.is_confirmed, false) = true"]
    tags_params: dict[str, Any] = {"client_id": client_id, "financial_year_id": financial_year_id}
    _append_return_gstin_scope(tags_filters, tags_params, scope, alias="g")
    _append_return_gstin_scope(tags_filters, tags_params, scope, alias="b")
    _recon_append_period_filters(tags_filters, tags_params, period_scope, alias="g", date_expr="COALESCE(g.invoice_date, to_date(g.return_period, 'MMYYYY'))")
    _recon_append_period_filters(tags_filters, tags_params, period_scope, alias="b", date_expr="COALESCE(b.book_voucher_date, b.invoice_date, to_date(b.return_period, 'MMYYYY'))")
    tag_rows = db.execute(
        text(
            f"""
            SELECT t.gstr2b_id, t.books_purchases_id, t.match_type
              FROM gstr2b_purchases_tags t
              JOIN gstr2b_data g ON g.id = t.gstr2b_id
              JOIN books_purchases b ON b.id = t.books_purchases_id
             WHERE {' AND '.join(tags_filters)}
            """
        ),
        tags_params,
    ).mappings().all()

    gstr2b_data = [_sql_row_dict(row) for row in gstr2b_rows]
    books_data = [_sql_row_dict(row) for row in books_rows]
    gstr2b_by_id = {item.get("id"): item for item in gstr2b_data}
    books_by_id = {item.get("id"): item for item in books_data}
    matched: list[dict[str, Any]] = []
    mismatched: list[dict[str, Any]] = []
    missing_in_2b: list[dict[str, Any]] = []
    missing_in_books: list[dict[str, Any]] = []
    itc_mismatches: list[dict[str, Any]] = []
    need_correction: list[dict[str, Any]] = []
    itc_at_risk: list[dict[str, Any]] = []
    itc_opportunity: list[dict[str, Any]] = []
    classification_issues: list[dict[str, Any]] = []
    review_required: list[dict[str, Any]] = []
    tagged_gstr2b_ids: set[Any] = set()
    tagged_books_ids: set[Any] = set()
    tag_groups: dict[Any, dict[str, Any]] = {}
    for raw_tag in tag_rows:
        tag = _sql_row_dict(raw_tag)
        gstr2b_item = gstr2b_by_id.get(tag.get("gstr2b_id"))
        books_item = books_by_id.get(tag.get("books_purchases_id"))
        if not gstr2b_item or not books_item:
            continue
        tagged_gstr2b_ids.add(gstr2b_item.get("id"))
        tagged_books_ids.add(books_item.get("id"))
        group = tag_groups.setdefault(tag.get("gstr2b_id"), {"gstr2b": gstr2b_item, "booksItems": [], "matchTypes": []})
        group["booksItems"].append(books_item)
        group["matchTypes"].append(tag.get("match_type"))

    def append_purchase_result(result: dict[str, Any], action: dict[str, Any]) -> None:
        if any(str(code).startswith("ITC_") for code in action.get("reason_codes") or []):
            itc_mismatches.append(result)
        if action["action_bucket"] == "matched":
            matched.append(result)
            return
        mismatched.append(result)
        if action["action_bucket"] == "classification_issue":
            classification_issues.append(result)
        elif action["action_bucket"] == "itc_at_risk":
            itc_at_risk.append(result)
        elif action["action_bucket"] == "itc_opportunity":
            itc_opportunity.append(result)
        else:
            need_correction.append(result)

    for group in tag_groups.values():
        gstr2b_item = group["gstr2b"]
        books_items = group["booksItems"]
        tag_type = ", ".join(str(value or "") for value in group["matchTypes"])
        aggregated_books = _recon_aggregate_books_rows(books_items)
        differences = _recon_purchase_compare_invoices(gstr2b_item, aggregated_books)
        action = _recon_purchase_classify_pair(gstr2b=gstr2b_item, books=aggregated_books, differences=differences, tag_type=tag_type, multiple_books=len(books_items) > 1)
        result = {
            "gstr2b": gstr2b_item,
            "books": aggregated_books,
            "tag_type": tag_type,
            "multiple_books": len(books_items) > 1,
            "books_count": len(books_items),
            "differences": differences,
            **action,
        }
        append_purchase_result(result, action)

    gstr2b_map = {
        _recon_purchase_match_key(item): item
        for item in gstr2b_data
        if item.get("id") not in tagged_gstr2b_ids
    }
    books_map = {
        _recon_purchase_match_key(item): item
        for item in books_data
        if item.get("id") not in tagged_books_ids
    }
    for books_item in books_data:
        if books_item.get("id") in tagged_books_ids:
            continue
        gstr2b_item = gstr2b_map.get(_recon_purchase_match_key(books_item))
        if not gstr2b_item:
            item = _recon_purchase_classify_missing_books({"source": "books", **books_item})
            missing_in_2b.append(item)
            itc_at_risk.append(item)
            continue
        differences = _recon_purchase_compare_invoices(gstr2b_item, books_item)
        action = _recon_purchase_classify_pair(gstr2b=gstr2b_item, books=books_item, differences=differences)
        result = {"gstr2b": gstr2b_item, "books": books_item, "differences": differences, **action}
        append_purchase_result(result, action)

    for gstr2b_item in gstr2b_data:
        if gstr2b_item.get("id") in tagged_gstr2b_ids:
            continue
        if _recon_purchase_match_key(gstr2b_item) not in books_map:
            item = _recon_purchase_classify_missing_gstr2b({"source": "gstr2b", **gstr2b_item})
            missing_in_books.append(item)
            itc_opportunity.append(item)

    for group in _recon_duplicate_groups(gstr2b_data, _recon_purchase_match_key):
        review_required.append(_recon_purchase_duplicate_review("gstr2b", group))
    for group in _recon_duplicate_groups(books_data, _recon_purchase_match_key):
        review_required.append(_recon_purchase_duplicate_review("books", group))

    gstr2b_itc_available = sum(
        sum(_recon_amount(item.get(field)) for field in ("igst", "cgst", "sgst", "cess"))
        for item in gstr2b_data
        if _recon_gstr2b_itc_available_flag(item.get("itc_availability"))
    )
    books_itc_claimed = sum(
        sum(_recon_amount(item.get(field)) for field in ("igst", "cgst", "sgst", "cess"))
        for item in books_data
        if _recon_books_itc_claimed(item.get("itc_eligible"))
    )
    summary = {
        "totalGstr2b": len(gstr2b_data),
        "totalBooks": len(books_data),
        "matched": len(matched),
        "mismatched": len(mismatched),
        "missingIn2B": len(missing_in_2b),
        "missingInBooks": len(missing_in_books),
        "itcMismatches": len(itc_mismatches),
        "needCorrection": len(need_correction),
        "itcAtRisk": len(itc_at_risk),
        "itcOpportunity": len(itc_opportunity),
        "classificationIssues": len(classification_issues),
        "reviewRequired": len(review_required),
        "gstr2bTaxableValue": sum(_recon_amount(item.get("taxable_value")) for item in gstr2b_data),
        "booksTaxableValue": sum(_recon_amount(item.get("taxable_value")) for item in books_data),
        "gstr2bItcAvailable": gstr2b_itc_available,
        "booksItcClaimed": books_itc_claimed,
        "itcDifference": gstr2b_itc_available - books_itc_claimed,
    }
    return {
        "summary": summary,
        "matched": matched,
        "mismatched": mismatched,
        "missingIn2B": missing_in_2b,
        "missingInBooks": missing_in_books,
        "itcMismatches": itc_mismatches,
        "needCorrection": need_correction,
        "itcAtRisk": itc_at_risk,
        "itcOpportunity": itc_opportunity,
        "classificationIssues": classification_issues,
        "reviewRequired": review_required,
    }


RECON_EINVOICE_APPLICABLE_DOCUMENT_TYPES = {"B2B", "CDNR"}
RECON_EINVOICE_GENERATION_WINDOW_DAYS = 30
RECON_EINVOICE_EXPIRING_SOON_DAYS = 5


def _recon_einvoice_document_type(value: Any) -> str:
    return _recon_normalize_text(value)


def _recon_einvoice_applicable_document(row: dict[str, Any]) -> bool:
    return _recon_einvoice_document_type(row.get("document_type") or row.get("invoice_type")) in RECON_EINVOICE_APPLICABLE_DOCUMENT_TYPES


def _recon_count_by(rows: list[dict[str, Any]], key_fn) -> dict[str, int]:
    counts: dict[str, int] = {}
    for row in rows:
        key = key_fn(row) or "unknown"
        counts[key] = counts.get(key, 0) + 1
    return counts


def _recon_einvoice_valid_gstin(value: Any) -> bool:
    return bool(GSTIN_RE.match(_recon_normalize_gstin(value)))


def _recon_einvoice_books_document_type(row: dict[str, Any]) -> str:
    invoice_type = _recon_normalize_text(row.get("invoice_type"))
    note_type = _recon_normalize_text(row.get("note_type"))
    if "EXPORT" in invoice_type or invoice_type in {"EXP", "EXPWP", "EXPWOP"}:
        return "EXP"
    if "CREDIT" in note_type or "DEBIT" in note_type:
        return "CDNR" if _recon_normalize_gstin(row.get("customer_gstin")) else "CDNUR"
    return "B2B" if _recon_normalize_gstin(row.get("customer_gstin")) else "B2C"


def _recon_einvoice_books_exclusion(row: dict[str, Any]) -> dict[str, Any] | None:
    invoice_type = _recon_normalize_text(row.get("invoice_type"))
    document_type = _recon_einvoice_books_document_type(row)
    books_section = _recon_sales_infer_books_section(row)
    total_tax = sum(_recon_amount(row.get(field)) for field in ("igst", "cgst", "sgst", "cess"))
    taxable_value = _recon_amount(row.get("taxable_value"))
    explicit_b2b = "B2B" in invoice_type or document_type == "CDNR"

    if row.get("is_ignored") is True or str(row.get("is_ignored") or "").strip().lower() == "true":
        return {
            "action_bucket": "einvoice_excluded_ignored",
            "action_label": "Ignored in Books",
            "exclusion_reason": "Books row is marked ignored",
            "exception_code": "IGNORED",
        }
    if document_type == "EXP":
        return {
            "action_bucket": "einvoice_excluded_export",
            "action_label": "Export row excluded",
            "exclusion_reason": "Export transactions are outside this B2B E-Invoice vs Sales queue",
            "exception_code": "EXPORT",
        }
    if not _recon_normalize_gstin(row.get("customer_gstin")):
        if explicit_b2b:
            return {
                "action_bucket": "einvoice_gstin_missing",
                "action_label": "GSTIN missing",
                "exclusion_reason": "B2B transaction is missing customer GSTIN",
                "exception_code": "GSTIN_MISSING",
            }
        return {
            "action_bucket": "einvoice_excluded_b2c",
            "action_label": "B2C not required",
            "exclusion_reason": "B2C sales and B2C credit/debit notes do not require E-Invoice",
            "exception_code": "B2C",
        }
    if _recon_is_b2c_sales_section(books_section) or document_type in {"B2C", "CDNUR"}:
        return {
            "action_bucket": "einvoice_excluded_b2c",
            "action_label": "B2C not required",
            "exclusion_reason": "B2C sales and B2C credit/debit notes do not require E-Invoice",
            "exception_code": "B2C",
        }
    if document_type not in RECON_EINVOICE_APPLICABLE_DOCUMENT_TYPES:
        return {
            "action_bucket": "einvoice_invalid_b2b_data",
            "action_label": "Invalid document type",
            "exclusion_reason": f"Document type {document_type or '-'} is not part of the B2B E-Invoice reconciliation queue",
            "exception_code": "INVALID_DOCUMENT_TYPE",
        }
    if abs(taxable_value) <= 0.005 and abs(total_tax) <= 0.005:
        return {
            "action_bucket": "einvoice_invalid_b2b_data",
            "action_label": "Non-taxable row",
            "exclusion_reason": "Taxable value and tax breakup are both zero",
            "exception_code": "NON_TAXABLE",
        }
    return None


def _recon_einvoice_books_candidate(row: dict[str, Any]) -> bool:
    return _recon_einvoice_books_exclusion(row) is None


def _recon_einvoice_match_key(row: dict[str, Any]) -> str:
    return "_".join(
        [
            _recon_einvoice_document_type(row.get("document_type") or row.get("invoice_type")),
            _recon_normalize_gstin(row.get("receiver_gstin")),
            _recon_normalize_invoice_number(row.get("invoice_number") or row.get("note_number")),
        ]
    )


def _recon_books_einvoice_match_key(row: dict[str, Any]) -> str:
    return "_".join(
        [
            _recon_einvoice_books_document_type(row),
            _recon_normalize_gstin(row.get("customer_gstin")),
            _recon_normalize_invoice_number(row.get("invoice_number")),
        ]
    )


def _recon_date_only(value: Any) -> date | None:
    normalized = _normalize_gst_date(value)
    if not normalized:
        return None
    try:
        return date.fromisoformat(normalized[:10])
    except ValueError:
        return None


def _recon_days_between(from_value: Any, to_value: Any | None = None) -> int | None:
    from_date = _recon_date_only(from_value)
    to_date = _recon_date_only(to_value) if to_value is not None else date.today()
    if from_date is None or to_date is None:
        return None
    return (to_date - from_date).days


def _recon_einvoice_validate_books_generation(books_item: dict[str, Any]) -> dict[str, Any]:
    document_type = _recon_einvoice_books_document_type(books_item)
    total_tax = sum(_recon_amount(books_item.get(field)) for field in ("igst", "cgst", "sgst", "cess"))
    taxable_value = _recon_amount(books_item.get("taxable_value"))
    invoice_value = _recon_amount(books_item.get("invoice_value"))
    errors: list[dict[str, str]] = []
    if document_type not in RECON_EINVOICE_APPLICABLE_DOCUMENT_TYPES:
        errors.append({"code": "INVALID_DOCUMENT_TYPE", "message": "Document type is not valid for B2B E-Invoice creation."})
    if not _recon_normalize_invoice_number(books_item.get("invoice_number")):
        errors.append({"code": "INVOICE_NUMBER_MISSING", "message": "Invoice number is missing."})
    if not _recon_normalize_gstin(books_item.get("customer_gstin")):
        errors.append({"code": "GSTIN_MISSING", "message": "Customer GSTIN is missing."})
    elif not _recon_einvoice_valid_gstin(books_item.get("customer_gstin")):
        errors.append({"code": "GSTIN_INVALID", "message": "Customer GSTIN format is invalid."})
    if not books_item.get("invoice_date") and not books_item.get("book_date"):
        errors.append({"code": "INVOICE_DATE_MISSING", "message": "Invoice date is missing."})
    if abs(invoice_value) <= 0.005:
        errors.append({"code": "INVOICE_VALUE_MISSING", "message": "Invoice value must be non-zero."})
    if abs(taxable_value) <= 0.005 and abs(total_tax) <= 0.005:
        errors.append({"code": "TAX_BREAKUP_MISSING", "message": "Taxable value or tax breakup is required."})
    if not str(books_item.get("place_of_supply") or "").strip():
        errors.append({"code": "PLACE_OF_SUPPLY_MISSING", "message": "Place of supply is missing."})
    if not str(books_item.get("hsn_code") or books_item.get("description") or "").strip():
        errors.append({"code": "ITEM_DETAILS_MISSING", "message": "HSN or item description is missing."})
    return {"valid": not errors, "errors": errors, "document_type": document_type}


def _recon_einvoice_generation_status(books_item: dict[str, Any]) -> dict[str, Any]:
    validation = _recon_einvoice_validate_books_generation(books_item)
    gstin_error = next((error for error in validation["errors"] if error["code"] in {"GSTIN_MISSING", "GSTIN_INVALID"}), None)
    if gstin_error:
        return {
            "action_bucket": "einvoice_gstin_missing",
            "action_label": "GSTIN invalid" if gstin_error["code"] == "GSTIN_INVALID" else "GSTIN missing",
            "validation_errors": validation["errors"],
            "reason_codes": [error["code"] for error in validation["errors"]],
            "days_since_invoice": None,
            "days_remaining": None,
        }
    date_error = next((error for error in validation["errors"] if error["code"] == "INVOICE_DATE_MISSING"), None)
    if date_error:
        return {
            "action_bucket": "einvoice_date_missing",
            "action_label": "Invoice date missing",
            "validation_errors": validation["errors"],
            "reason_codes": [error["code"] for error in validation["errors"]],
            "days_since_invoice": None,
            "days_remaining": None,
        }
    if not validation["valid"]:
        return {
            "action_bucket": "einvoice_invalid_b2b_data",
            "action_label": "Invalid B2B data",
            "validation_errors": validation["errors"],
            "reason_codes": [error["code"] for error in validation["errors"]],
            "days_since_invoice": None,
            "days_remaining": None,
        }
    source_date = books_item.get("invoice_date") or books_item.get("book_date")
    days_since_invoice = _recon_days_between(source_date)
    if days_since_invoice is None:
        return {
            "action_bucket": "einvoice_date_missing",
            "action_label": "Invoice date missing",
            "days_since_invoice": None,
            "days_remaining": None,
        }
    if days_since_invoice <= RECON_EINVOICE_GENERATION_WINDOW_DAYS:
        normalized_days = max(0, days_since_invoice)
        days_remaining = max(0, RECON_EINVOICE_GENERATION_WINDOW_DAYS - normalized_days)
        if days_remaining <= RECON_EINVOICE_EXPIRING_SOON_DAYS:
            return {
                "action_bucket": "einvoice_expiring_soon",
                "action_label": "Expiring soon - create E-Invoice",
                "validation_errors": [],
                "reason_codes": [],
                "days_since_invoice": normalized_days,
                "days_remaining": days_remaining,
            }
        return {
            "action_bucket": "can_create_einvoice",
            "action_label": "You can create E-Invoice",
            "validation_errors": [],
            "reason_codes": [],
            "days_since_invoice": normalized_days,
            "days_remaining": days_remaining,
        }
    return {
        "action_bucket": "einvoice_creation_expired",
        "action_label": "Invoice creation not possible",
        "validation_errors": [],
        "reason_codes": [],
        "days_since_invoice": days_since_invoice,
        "days_remaining": 0,
    }


def _recon_einvoice_irn_status(row: dict[str, Any]) -> str:
    status_text = " ".join(
        str(row.get(key) or "").strip().upper()
        for key in ("einvoice_status", "irn_status", "gstr1_autopop_status")
        if str(row.get(key) or "").strip()
    )
    if "CANCEL" in status_text:
        return "cancelled"
    if any(token in status_text for token in ("FAIL", "ERROR", "REJECT")):
        return "failed"
    if "PENDING" in status_text or "PROCESS" in status_text:
        return "pending"
    if str(row.get("irn") or "").strip():
        return "generated"
    return "not_generated"


def _recon_einvoice_status_label(status_value: str) -> str:
    return {
        "generated": "Generated",
        "cancelled": "Cancelled",
        "pending": "Pending",
        "failed": "Failed",
        "not_generated": "Not Generated",
    }.get(status_value, "Unknown")


def _recon_einvoice_enrich(row: dict[str, Any]) -> dict[str, Any]:
    status_value = _recon_einvoice_irn_status(row)
    payload = dict(row)
    payload["irn_status_bucket"] = status_value
    payload["irn_status_label"] = _recon_einvoice_status_label(status_value)
    return payload


def _recon_books_einvoice_enrich(row: dict[str, Any]) -> dict[str, Any]:
    payload = dict(row)
    payload["einvoice_document_type"] = _recon_einvoice_books_document_type(row)
    return payload


def _recon_einvoice_duplicate_warnings(einvoice_rows: list[dict[str, Any]], books_rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    warnings: list[dict[str, Any]] = []

    def group_rows(rows: list[dict[str, Any]], key_fn) -> list[tuple[str, list[dict[str, Any]]]]:
        groups: dict[str, list[dict[str, Any]]] = {}
        for row in rows:
            key = key_fn(row)
            if not key:
                continue
            groups.setdefault(key, []).append(row)
        return [(key, items) for key, items in groups.items() if len(items) > 1]

    def add_groups(source: str, duplicate_type: str, groups: list[tuple[str, list[dict[str, Any]]]]) -> None:
        for key, rows in groups:
            warnings.append(
                {
                    "source": source,
                    "duplicate_type": duplicate_type,
                    "duplicate_key": key,
                    "count": len(rows),
                    "action_bucket": "duplicate_warning",
                    "action_label": "Duplicate IRN" if duplicate_type == "IRN" else "Duplicate invoice/GSTIN",
                    "records": [
                        {
                            "id": row.get("id"),
                            "invoice_number": row.get("invoice_number") or row.get("note_number") or "",
                            "invoice_date": row.get("invoice_date") or row.get("note_date") or "",
                            "gstin": row.get("receiver_gstin") or row.get("customer_gstin") or "",
                            "irn": row.get("irn") or "",
                        }
                        for row in rows
                    ],
                }
            )

    add_groups("einvoice", "IRN", group_rows(einvoice_rows, lambda row: _recon_normalize_text(row.get("irn"))))
    add_groups(
        "einvoice",
        "Invoice/GSTIN",
        group_rows(
            einvoice_rows,
            lambda row: _recon_einvoice_match_key(row) if _recon_normalize_invoice_number(row.get("invoice_number") or row.get("note_number")) else "",
        ),
    )
    add_groups(
        "books",
        "Invoice/GSTIN",
        group_rows(
            books_rows,
            lambda row: _recon_books_einvoice_match_key(row) if _recon_normalize_invoice_number(row.get("invoice_number")) else "",
        ),
    )
    return warnings


def _recon_einvoice_text_difference(
    differences: list[dict[str, Any]],
    field: str,
    einvoice_value: Any,
    books_value: Any,
    normalizer=None,
) -> None:
    normalizer = normalizer or (lambda value: str(value or "").strip().upper())
    left = normalizer(einvoice_value)
    right = normalizer(books_value)
    if left and right and left != right:
        differences.append({"field": field, "einvoice": einvoice_value or "", "books": books_value or "", "difference": "Mismatch"})


def _recon_einvoice_compare_invoices(einvoice_item: dict[str, Any], books_item: dict[str, Any]) -> list[dict[str, Any]]:
    differences: list[dict[str, Any]] = []
    einvoice_document_type = _recon_einvoice_document_type(einvoice_item.get("document_type") or einvoice_item.get("invoice_type"))
    books_document_type = _recon_einvoice_books_document_type(books_item)
    compare_note_amounts_by_magnitude = _recon_is_credit_or_debit_note(einvoice_item) or _recon_is_credit_or_debit_note(books_item)

    def comparable_amount(row: dict[str, Any], field_name: str) -> float:
        value = _recon_amount(row.get(field_name))
        return abs(value) if compare_note_amounts_by_magnitude else value

    if einvoice_document_type and books_document_type and einvoice_document_type != books_document_type:
        differences.append({"field": "Document Type", "einvoice": einvoice_document_type, "books": books_document_type, "difference": "Mismatch"})

    irn_status = _recon_einvoice_irn_status(einvoice_item)
    if irn_status != "generated":
        differences.append(
            {
                "field": "IRN Status",
                "einvoice": _recon_einvoice_status_label(irn_status),
                "books": "Generated E-Invoice required",
                "difference": "Cancelled E-Invoice cannot be treated as a valid match"
                if irn_status == "cancelled"
                else "E-Invoice is not in generated status",
            }
        )

    _recon_einvoice_text_difference(differences, "Receiver GSTIN", einvoice_item.get("receiver_gstin"), books_item.get("customer_gstin"), _recon_normalize_gstin)
    _recon_einvoice_text_difference(differences, "Place of Supply", einvoice_item.get("place_of_supply"), books_item.get("place_of_supply"))

    einvoice_rate = _recon_amount(einvoice_item.get("tax_rate") or einvoice_item.get("rate"))
    books_rate = _recon_amount(books_item.get("tax_rate") or books_item.get("rate"))
    if (einvoice_rate or books_rate) and abs(einvoice_rate - books_rate) > 0.01:
        differences.append({"field": "Tax Rate", "einvoice": einvoice_rate, "books": books_rate, "difference": einvoice_rate - books_rate})

    for field, key in (
        ("Taxable Value", "taxable_value"),
        ("IGST", "igst"),
        ("CGST", "cgst"),
        ("SGST", "sgst"),
        ("CESS", "cess"),
        ("Invoice Value", "invoice_value"),
    ):
        einvoice_value = comparable_amount(einvoice_item, key)
        books_value = comparable_amount(books_item, key)
        if (key != "invoice_value" or einvoice_value or books_value) and abs(einvoice_value - books_value) > RECON_MONEY_TOLERANCE:
            differences.append({"field": field, "einvoice": einvoice_value, "books": books_value, "difference": einvoice_value - books_value})

    einvoice_date = _recon_date_only(einvoice_item.get("invoice_date"))
    books_date_value = books_item.get("book_date") or books_item.get("invoice_date")
    books_date = _recon_date_only(books_date_value)
    if einvoice_date is not None and books_date is not None and einvoice_date != books_date:
        differences.append({"field": "Invoice vs Book Date", "einvoice": einvoice_item.get("invoice_date"), "books": books_date_value, "difference": "Date mismatch"})
    return differences


def _recon_einvoice_response(
    db: Session,
    *,
    client_id: int,
    financial_year_id: int,
    period_scope: dict[str, Any],
    scope: GstinScope,
) -> dict[str, Any]:
    einvoice_filters = ["client_id = :client_id", "financial_year_id = :financial_year_id"]
    einvoice_params: dict[str, Any] = {"client_id": client_id, "financial_year_id": financial_year_id}
    _append_return_gstin_scope(einvoice_filters, einvoice_params, scope)
    _recon_append_period_filters(einvoice_filters, einvoice_params, period_scope, date_expr="COALESCE(invoice_date, to_date(return_period, 'MMYYYY'))")
    einvoice_rows = db.execute(
        text(
            f"""
            SELECT id, invoice_number, invoice_date, return_period, receiver_gstin, receiver_name,
                   place_of_supply, document_type, invoice_type, export_type, taxable_value,
                   rate AS tax_rate, igst, cgst, sgst, cess, invoice_value, einvoice_status,
                   irn, irn_date, gstr1_autopop_status
              FROM e_invoice_data
             WHERE {' AND '.join(einvoice_filters)}
             ORDER BY invoice_number
            """
        ),
        einvoice_params,
    ).mappings().all()

    books_filters = ["client_id = :client_id", "financial_year_id = :financial_year_id"]
    books_params: dict[str, Any] = {"client_id": client_id, "financial_year_id": financial_year_id}
    _append_return_gstin_scope(books_filters, books_params, scope)
    _recon_append_period_filters(books_filters, books_params, period_scope, date_expr="COALESCE(book_date, invoice_date, to_date(return_period, 'MMYYYY'))")
    books_rows = db.execute(
        text(
            f"""
            SELECT id, invoice_number, invoice_date, book_date, return_period, customer_gstin,
                   place_of_supply, taxable_value, COALESCE(tax_rate, rate) AS tax_rate,
                   igst, cgst, sgst, cess, invoice_value, customer_name, invoice_type,
                   note_type, hsn_code, description, is_ignored
              FROM books_sales
             WHERE {' AND '.join(books_filters)}
             ORDER BY invoice_number
            """
        ),
        books_params,
    ).mappings().all()

    raw_einvoice_data = [_sql_row_dict(row) for row in einvoice_rows]
    raw_books_data = [_sql_row_dict(row) for row in books_rows]
    raw_einvoice_by_id = {row.get("id"): _recon_einvoice_enrich(row) for row in raw_einvoice_data}
    raw_books_by_id = {row.get("id"): _recon_books_einvoice_enrich(row) for row in raw_books_data}
    einvoice_data = [_recon_einvoice_enrich(row) for row in raw_einvoice_data if _recon_einvoice_applicable_document(row)]
    excluded_books = [
        {"source": "books", **_recon_books_einvoice_enrich(row), **exclusion}
        for row in raw_books_data
        for exclusion in [_recon_einvoice_books_exclusion(row)]
        if exclusion
    ]
    excluded_books_by_id = {row.get("id"): row for row in excluded_books}
    books_data = [_recon_books_einvoice_enrich(row) for row in raw_books_data if _recon_einvoice_books_candidate(row)]
    duplicate_warnings = _recon_einvoice_duplicate_warnings(einvoice_data, books_data)
    einvoice_by_id = {item.get("id"): item for item in einvoice_data}
    books_by_id = {item.get("id"): item for item in books_data}

    tags_filters = ["t.client_id = :client_id", "t.financial_year_id = :financial_year_id", "COALESCE(t.is_confirmed, false) = true"]
    tags_params: dict[str, Any] = {"client_id": client_id, "financial_year_id": financial_year_id}
    _append_return_gstin_scope(tags_filters, tags_params, scope, alias="e")
    _append_return_gstin_scope(tags_filters, tags_params, scope, alias="b")
    _recon_append_period_filters(tags_filters, tags_params, period_scope, alias="e", date_expr="COALESCE(e.invoice_date, to_date(e.return_period, 'MMYYYY'))")
    _recon_append_period_filters(tags_filters, tags_params, period_scope, alias="b", date_expr="COALESCE(b.book_date, b.invoice_date, to_date(b.return_period, 'MMYYYY'))")
    tag_rows = db.execute(
        text(
            f"""
            SELECT t.id AS tag_id, t.einvoice_id, t.books_sales_id, t.match_type
              FROM einvoice_books_tags t
              JOIN e_invoice_data e ON e.id = t.einvoice_id
              JOIN books_sales b ON b.id = t.books_sales_id
             WHERE {' AND '.join(tags_filters)}
            """
        ),
        tags_params,
    ).mappings().all()

    matched: list[dict[str, Any]] = []
    mismatched: list[dict[str, Any]] = []
    missing_in_einvoice: list[dict[str, Any]] = []
    missing_in_books: list[dict[str, Any]] = []
    tagged_einvoice_ids: set[Any] = set()
    tagged_books_ids: set[Any] = set()
    out_of_scope_tagged_count = 0
    for raw_tag in tag_rows:
        tag = _sql_row_dict(raw_tag)
        einvoice_item = einvoice_by_id.get(tag.get("einvoice_id")) or raw_einvoice_by_id.get(tag.get("einvoice_id"))
        books_item = books_by_id.get(tag.get("books_sales_id")) or excluded_books_by_id.get(tag.get("books_sales_id")) or raw_books_by_id.get(tag.get("books_sales_id"))
        if not einvoice_item or not books_item:
            continue
        tagged_einvoice_ids.add(einvoice_item.get("id"))
        tagged_books_ids.add(books_item.get("id"))
        differences = _recon_einvoice_compare_invoices(einvoice_item, books_item)
        scope_differences: list[dict[str, Any]] = []
        if tag.get("einvoice_id") not in einvoice_by_id:
            scope_differences.append(
                {
                    "field": "E-Invoice Scope",
                    "einvoice": _recon_einvoice_document_type(einvoice_item.get("document_type") or einvoice_item.get("invoice_type")) or "Unknown",
                    "books": "B2B/CDNR only",
                    "difference": "Tagged E-Invoice row is outside E-Invoice vs Books reconciliation scope",
                }
            )
        if tag.get("books_sales_id") not in books_by_id:
            exclusion = excluded_books_by_id.get(tag.get("books_sales_id")) or {}
            scope_differences.append(
                {
                    "field": "Books Scope",
                    "einvoice": "Tagged",
                    "books": exclusion.get("reason") or exclusion.get("action_label") or "Books row is outside E-Invoice reconciliation scope",
                    "difference": "Tagged Books row is outside E-Invoice reconciliation scope",
                }
            )
        if scope_differences:
            out_of_scope_tagged_count += 1
            mismatched.append(
                {
                    "einvoice": einvoice_item,
                    "books": books_item,
                    "differences": [*scope_differences, *differences],
                    "tag_type": tag.get("match_type"),
                    "tag_id": tag.get("tag_id"),
                    "reconciliation_status": "tagged_out_of_scope",
                    "action_bucket": "tagged_out_of_scope",
                    "action_label": "Tagged row outside current E-Invoice scope",
                    "reason_codes": ["TAGGED_OUT_OF_SCOPE"],
                    "requires_action": True,
                }
            )
            continue
        if differences:
            mismatched.append({"einvoice": einvoice_item, "books": books_item, "differences": differences, "tag_type": tag.get("match_type"), "tag_id": tag.get("tag_id")})
        else:
            matched.append({"einvoice": einvoice_item, "books": books_item, "tag_type": tag.get("match_type"), "tag_id": tag.get("tag_id")})

    used_einvoice_ids = set(tagged_einvoice_ids)
    used_books_ids = set(tagged_books_ids)
    einvoice_buckets: dict[str, list[dict[str, Any]]] = {}
    for item in einvoice_data:
        if item.get("id") in used_einvoice_ids:
            continue
        einvoice_buckets.setdefault(_recon_einvoice_match_key(item), []).append(item)
    status_rank = {"generated": 0, "pending": 1, "failed": 2, "not_generated": 3, "cancelled": 4}
    for bucket in einvoice_buckets.values():
        bucket.sort(key=lambda row: status_rank.get(row.get("irn_status_bucket"), 9))

    for books_item in books_data:
        if books_item.get("id") in used_books_ids:
            continue
        bucket = einvoice_buckets.get(_recon_books_einvoice_match_key(books_item), [])
        einvoice_item = next((item for item in bucket if item.get("id") not in used_einvoice_ids), None)
        if not einvoice_item:
            missing_in_einvoice.append(
                {
                    "source": "books",
                    **books_item,
                    "issue": "Invoice present in Books but missing in E-Invoice",
                    **_recon_einvoice_generation_status(books_item),
                }
            )
            continue
        used_einvoice_ids.add(einvoice_item.get("id"))
        used_books_ids.add(books_item.get("id"))
        differences = _recon_einvoice_compare_invoices(einvoice_item, books_item)
        if differences:
            mismatched.append({"einvoice": einvoice_item, "books": books_item, "differences": differences})
        else:
            matched.append({"einvoice": einvoice_item, "books": books_item})

    for einvoice_item in einvoice_data:
        if einvoice_item.get("id") in used_einvoice_ids:
            continue
        missing_in_books.append(
            {
                "source": "einvoice",
                **einvoice_item,
                "issue": "Invoice present in E-Invoice but missing in Books",
                "action_bucket": "add_to_books",
                "action_label": "Add or verify Books entry",
            }
        )

    einvoice_action_queue = [
        *missing_in_einvoice,
        *[
            item
            for item in excluded_books
            if item.get("action_bucket") in {"einvoice_gstin_missing", "einvoice_invalid_b2b_data", "einvoice_date_missing"}
        ],
    ]
    action_counts = _recon_count_by(einvoice_action_queue, lambda item: item.get("action_bucket"))
    excluded_counts = _recon_count_by(excluded_books, lambda item: item.get("exception_code"))
    duplicate_counts = _recon_count_by(duplicate_warnings, lambda item: f"{item.get('source')}_{item.get('duplicate_type')}")
    irn_counts = _recon_count_by(einvoice_data, lambda item: item.get("irn_status_bucket"))
    books_with_einvoice_count = max(0, len(books_data) - len(missing_in_einvoice))
    generated_percent = round((books_with_einvoice_count / len(books_data)) * 100, 2) if books_data else 0
    summary = {
        "totalEinvoice": len(einvoice_data),
        "totalBooks": len(books_data),
        "nonApplicableEinvoiceExcluded": len(raw_einvoice_data) - len(einvoice_data),
        "nonApplicableBooksExcluded": len(excluded_books),
        "matched": len(matched),
        "mismatched": len(mismatched),
        "missingInEinvoice": len(missing_in_einvoice),
        "missingInBooks": len(missing_in_books),
        "actionQueue": len(einvoice_action_queue),
        "canCreateEinvoice": action_counts.get("can_create_einvoice", 0),
        "expiringSoonEinvoice": action_counts.get("einvoice_expiring_soon", 0),
        "einvoiceCreationExpired": action_counts.get("einvoice_creation_expired", 0),
        "einvoiceDateMissing": action_counts.get("einvoice_date_missing", 0),
        "einvoiceGstinMissing": action_counts.get("einvoice_gstin_missing", 0),
        "invalidB2bEinvoiceData": action_counts.get("einvoice_invalid_b2b_data", 0),
        "excludedBooksCounts": excluded_counts,
        "duplicateWarnings": len(duplicate_warnings),
        "duplicateWarningCounts": duplicate_counts,
        "irnStatusCounts": irn_counts,
        "outOfScopeTagged": out_of_scope_tagged_count,
        "periodDashboard": {
            "booksB2bCount": len(books_data),
            "einvoiceCount": len(einvoice_data),
            "generatedCount": books_with_einvoice_count,
            "generatedPercent": generated_percent,
            "missingCount": len(missing_in_einvoice),
            "expiredCount": action_counts.get("einvoice_creation_expired", 0),
            "canCreateCount": action_counts.get("can_create_einvoice", 0),
            "expiringSoonCount": action_counts.get("einvoice_expiring_soon", 0),
        },
        "einvoiceTaxableValue": _recon_sum_signed_amount(einvoice_data, "taxable_value"),
        "booksTaxableValue": _recon_sum_signed_amount(books_data, "taxable_value"),
        "einvoiceTotalTax": _recon_sum_signed_tax_total(einvoice_data),
        "booksTotalTax": _recon_sum_signed_tax_total(books_data),
    }
    summary["taxableValueDifference"] = summary["einvoiceTaxableValue"] - summary["booksTaxableValue"]
    summary["taxDifference"] = summary["einvoiceTotalTax"] - summary["booksTotalTax"]
    return {
        "summary": summary,
        "matched": matched,
        "mismatched": mismatched,
        "missingInEinvoice": missing_in_einvoice,
        "missingInBooks": missing_in_books,
        "einvoiceActionQueue": einvoice_action_queue,
        "excludedBooks": excluded_books,
        "duplicateWarnings": duplicate_warnings,
    }


RECON_GSTR3B_SUM_FIELDS = (
    "outward_taxable_value",
    "outward_taxable_igst",
    "outward_taxable_cgst",
    "outward_taxable_sgst",
    "outward_taxable_cess",
    "itc_igst",
    "itc_cgst",
    "itc_sgst",
    "itc_cess",
    "itc_net_igst",
    "itc_net_cgst",
    "itc_net_sgst",
    "itc_net_cess",
    "itc_reversed_igst",
    "itc_reversed_cgst",
    "itc_reversed_sgst",
    "itc_reversed_cess",
    "itc_reversed_other_igst",
    "itc_reversed_other_cgst",
    "itc_reversed_other_sgst",
    "itc_reversed_other_cess",
    "itc_ineligible_igst",
    "itc_ineligible_cgst",
    "itc_ineligible_sgst",
    "itc_ineligible_cess",
    "itc_ineligible_other_igst",
    "itc_ineligible_other_cgst",
    "itc_ineligible_other_sgst",
    "itc_ineligible_other_cess",
    "tax_paid_cash_igst",
    "tax_paid_cash_cgst",
    "tax_paid_cash_sgst",
    "tax_paid_cash_cess",
    "tax_paid_itc_igst",
    "tax_paid_itc_cgst",
    "tax_paid_itc_sgst",
    "tax_paid_itc_cess",
    "tax_payable_igst",
    "tax_payable_cgst",
    "tax_payable_sgst",
    "tax_payable_cess",
)


def _recon_period_scope_from_request(request: Request) -> dict[str, Any]:
    start_date = _books_parse_filter_date(_books_query_text(request.query_params, "start_date", "startDate"))
    end_date = _books_parse_filter_date(_books_query_text(request.query_params, "end_date", "endDate"))
    _books_validate_date_range(start_date, end_date)
    return {
        "returnPeriod": _einvoice_normalize_return_period(request.query_params.get("returnPeriod") or request.query_params.get("return_period")),
        "startDate": start_date,
        "endDate": end_date,
    }


def _recon_append_period_filters(
    filters: list[str],
    params: dict[str, Any],
    period_scope: dict[str, Any],
    *,
    alias: str = "",
    date_expr: str | None = None,
) -> None:
    prefix = f"{alias}." if alias else ""
    return_period = period_scope.get("returnPeriod")
    if return_period:
        filters.append(f"{prefix}return_period = :return_period")
        params["return_period"] = return_period
    period_date_expr = date_expr or f"to_date({prefix}return_period, 'MMYYYY')"
    if period_scope.get("startDate"):
        filters.append(f"{period_date_expr} >= CAST(:start_date AS date)")
        params["start_date"] = period_scope["startDate"]
    if period_scope.get("endDate"):
        filters.append(f"{period_date_expr} <= CAST(:end_date AS date)")
        params["end_date"] = period_scope["endDate"]


TAGGING_BOOKS_SALES_NOT_IGNORED_CONDITION = "COALESCE({alias}.is_ignored, false) = false"
TAGGING_BOOKS_SALES_B2C_CONDITION = """(
    UPPER(COALESCE({alias}.invoice_type, '')) LIKE 'B2C%'
    OR NULLIF(TRIM(COALESCE({alias}.customer_gstin, '')), '') IS NULL
    OR UPPER(TRIM(COALESCE({alias}.customer_gstin, ''))) IN ('NA', 'B2C', 'URP', 'UNREGISTERED')
)"""
TAGGING_B2C_GSTR_DATE_EXPR = "COALESCE(g.invoice_date, to_date(g.return_period, 'MMYYYY'))"
TAGGING_B2C_BOOKS_DATE_EXPR = "COALESCE(b.book_date, b.invoice_date, to_date(b.return_period, 'MMYYYY'))"
TAGGING_B2C_GSTR_CONDITION = "g.invoice_type IN ('B2CS', 'B2CL')"
TAGGING_B2C_TAGGED_CONDITION = f"""(
    g.invoice_type IN ('B2CS', 'B2CL')
    OR {TAGGING_BOOKS_SALES_B2C_CONDITION.format(alias='b')}
)"""
REPORTS_PERIOD_DATE_EXPR = "to_date({alias}.return_period, 'MMYYYY')"
REPORTS_NORMALIZED_INVOICE_EXPR = "UPPER(REGEXP_REPLACE(COALESCE({column}, ''), '[^A-Z0-9]', '', 'g'))"
REPORTS_NORMALIZED_GSTIN_EXPR = "UPPER(REPLACE(COALESCE({column}, ''), ' ', ''))"
TAGGING_EINVOICE_DOCUMENT_CONDITION = """COALESCE(
    NULLIF(UPPER(TRIM({alias}.document_type)), ''),
    NULLIF(UPPER(TRIM({alias}.invoice_type)), '')
) IN ('B2B', 'CDNR')"""


COMPLIANCE_GST_TAGGING_CONFIGS: dict[str, dict[str, Any]] = {
    "gstr1_books": {
        "tag_table": "gstr1_books_tags",
        "route_slug": "gstr1-books",
        "left_table": "gstr1_data",
        "left_alias": "g",
        "left_id_column": "gstr1_id",
        "left_source": "gstr1",
        "left_total_key": "gstr1Total",
        "left_unmatched_key": "unmatchedGstr1",
        "left_date_expr": "COALESCE(g.invoice_date, to_date(g.return_period, 'MMYYYY'))",
        "right_table": "books_sales",
        "right_alias": "b",
        "right_id_column": "books_sales_id",
        "right_payload_keys": ("booksSalesId", "books_sales_id"),
        "right_date_expr": "COALESCE(b.book_date, b.invoice_date, to_date(b.return_period, 'MMYYYY'))",
        "right_record_conditions": (TAGGING_BOOKS_SALES_NOT_IGNORED_CONDITION,),
        "right_manual_conditions": (TAGGING_BOOKS_SALES_NOT_IGNORED_CONDITION,),
        "left_fingerprint_column": "fingerprint",
        "left_fingerprint_tag_column": "gstr1_fingerprint",
        "right_fingerprint_column": "fingerprint",
        "right_fingerprint_tag_column": "books_fingerprint",
        "left_invoice_fields": ("invoice_number",),
        "right_invoice_fields": ("invoice_number",),
        "left_gstin_fields": ("receiver_gstin", "party_gstin"),
        "right_gstin_fields": ("customer_gstin",),
        "auto_conflict_update_fingerprints": True,
        "all_left_date_alias": "gstr1_date",
        "all_left_select_sql": """
            g.id::text AS id,
            g.id AS gstr1_id,
            b.id AS books_id,
            t.id AS tag_id,
            COALESCE(t.match_type, 'untagged') AS match_type,
            t.match_score,
            t.is_confirmed,
            g.invoice_number AS gstr1_invoice,
            g.invoice_date AS gstr1_date,
            g.receiver_gstin AS gstr1_gstin,
            g.receiver_name AS gstr1_party,
            g.taxable_value AS gstr1_taxable,
            g.igst AS gstr1_igst,
            g.cgst AS gstr1_cgst,
            g.sgst AS gstr1_sgst,
            g.cess AS gstr1_cess,
            g.return_period,
            b.invoice_number AS books_invoice,
            b.invoice_date AS books_date,
            b.customer_gstin AS books_gstin,
            b.customer_name AS books_party,
            b.taxable_value AS books_taxable,
            b.igst AS books_igst,
            b.cgst AS books_cgst,
            b.sgst AS books_sgst,
            b.cess AS books_cess,
            CASE
              WHEN COALESCE(t.is_confirmed, false) = true THEN 'Tagged'
              WHEN t.id IS NOT NULL AND NOT COALESCE(t.is_confirmed, false) THEN 'Pending'
              ELSE 'Untagged'
            END AS status,
            'gstr1' AS source
        """,
        "all_right_select_sql": """
            ('B-' || b.id)::text AS id,
            NULL::integer AS gstr1_id,
            b.id AS books_id,
            NULL::integer AS tag_id,
            'untagged' AS match_type,
            NULL::numeric AS match_score,
            NULL::boolean AS is_confirmed,
            NULL::text AS gstr1_invoice,
            NULL::date AS gstr1_date,
            NULL::text AS gstr1_gstin,
            NULL::text AS gstr1_party,
            NULL::numeric AS gstr1_taxable,
            NULL::numeric AS gstr1_igst,
            NULL::numeric AS gstr1_cgst,
            NULL::numeric AS gstr1_sgst,
            NULL::numeric AS gstr1_cess,
            b.return_period,
            b.invoice_number AS books_invoice,
            b.invoice_date AS books_date,
            b.customer_gstin AS books_gstin,
            b.customer_name AS books_party,
            b.taxable_value AS books_taxable,
            b.igst AS books_igst,
            b.cgst AS books_cgst,
            b.sgst AS books_sgst,
            b.cess AS books_cess,
            'Untagged' AS status,
            'books' AS source
        """,
        "select_sql": """
            g.invoice_number AS gstr1_invoice,
            g.invoice_date AS gstr1_date,
            g.receiver_gstin AS gstr1_gstin,
            g.receiver_name AS gstr1_party,
            g.taxable_value AS gstr1_taxable,
            g.igst AS gstr1_igst,
            g.cgst AS gstr1_cgst,
            g.sgst AS gstr1_sgst,
            g.cess AS gstr1_cess,
            b.invoice_number AS books_invoice,
            b.invoice_date AS books_date,
            b.customer_gstin AS books_gstin,
            b.customer_name AS books_party,
            b.taxable_value AS books_taxable,
            b.igst AS books_igst,
            b.cgst AS books_cgst,
            b.sgst AS books_sgst,
            b.cess AS books_cess
        """,
    },
    "einvoice_books": {
        "tag_table": "einvoice_books_tags",
        "route_slug": "einvoice-books",
        "left_table": "e_invoice_data",
        "left_alias": "e",
        "left_id_column": "einvoice_id",
        "left_payload_keys": ("einvoiceId", "einvoice_id"),
        "left_source": "einvoice",
        "left_total_key": "einvoiceTotal",
        "left_unmatched_key": "unmatchedEinvoice",
        "left_date_expr": "COALESCE(e.invoice_date, to_date(e.return_period, 'MMYYYY'))",
        "left_conditions": (TAGGING_EINVOICE_DOCUMENT_CONDITION,),
        "right_table": "books_sales",
        "right_alias": "b",
        "right_id_column": "books_sales_id",
        "right_payload_keys": ("booksSalesId", "books_sales_id"),
        "right_date_expr": "COALESCE(b.book_date, b.invoice_date, to_date(b.return_period, 'MMYYYY'))",
        "right_summary_conditions": (
            TAGGING_BOOKS_SALES_NOT_IGNORED_CONDITION,
            f"NOT {TAGGING_BOOKS_SALES_B2C_CONDITION}",
        ),
        "right_record_conditions": (
            TAGGING_BOOKS_SALES_NOT_IGNORED_CONDITION,
            f"NOT {TAGGING_BOOKS_SALES_B2C_CONDITION}",
        ),
        "right_manual_conditions": (
            TAGGING_BOOKS_SALES_NOT_IGNORED_CONDITION,
            f"NOT {TAGGING_BOOKS_SALES_B2C_CONDITION}",
        ),
        "tag_left_conditions": (TAGGING_EINVOICE_DOCUMENT_CONDITION,),
        "tag_right_conditions": (
            TAGGING_BOOKS_SALES_NOT_IGNORED_CONDITION,
            f"NOT {TAGGING_BOOKS_SALES_B2C_CONDITION}",
        ),
        "one_to_one_confirmed": True,
        "left_invoice_fields": ("invoice_number",),
        "right_invoice_fields": ("invoice_number",),
        "left_gstin_fields": ("receiver_gstin",),
        "right_gstin_fields": ("customer_gstin",),
        "exact_requires_gstin": True,
        "fuzzy_requires_exact_gstin": True,
        "select_sql": """
            e.invoice_number AS einvoice_invoice,
            e.invoice_date AS einvoice_date,
            e.receiver_gstin AS einvoice_gstin,
            e.receiver_name AS einvoice_party,
            e.taxable_value AS einvoice_taxable,
            e.igst AS einvoice_igst,
            e.cgst AS einvoice_cgst,
            e.sgst AS einvoice_sgst,
            e.cess AS einvoice_cess,
            e.einvoice_status,
            e.irn,
            b.invoice_number AS books_invoice,
            b.invoice_date AS books_date,
            b.customer_gstin AS books_gstin,
            b.customer_name AS books_party,
            b.taxable_value AS books_taxable,
            b.igst AS books_igst,
            b.cgst AS books_cgst,
            b.sgst AS books_sgst,
            b.cess AS books_cess
        """,
    },
    "gstr2b_purchases": {
        "tag_table": "gstr2b_purchases_tags",
        "route_slug": "gstr2b-purchases",
        "left_table": "gstr2b_data",
        "left_alias": "g",
        "left_id_column": "gstr2b_id",
        "left_payload_keys": ("gstr2bId", "gstr2b_id"),
        "left_source": "gstr2b",
        "left_total_key": "gstr2bTotal",
        "left_unmatched_key": "unmatchedGstr2b",
        "left_date_expr": "COALESCE(g.invoice_date, to_date(g.return_period, 'MMYYYY'))",
        "right_table": "books_purchases",
        "right_alias": "b",
        "right_id_column": "books_purchases_id",
        "right_payload_keys": ("booksPurchasesId", "books_purchases_id"),
        "right_date_expr": "COALESCE(b.book_voucher_date, b.invoice_date, to_date(b.return_period, 'MMYYYY'))",
        "left_fingerprint_column": "fingerprint",
        "left_fingerprint_tag_column": "gstr2b_fingerprint",
        "right_fingerprint_column": "fingerprint",
        "right_fingerprint_tag_column": "books_fingerprint",
        "left_invoice_fields": ("invoice_number",),
        "right_invoice_fields": ("invoice_number",),
        "left_gstin_fields": ("supplier_gstin",),
        "right_gstin_fields": ("supplier_gstin",),
        "exact_requires_gstin": True,
        "exact_normalized_invoice": False,
        "all_left_date_alias": "gstr2b_date",
        "all_left_select_sql": """
            g.id::text AS id,
            g.id AS gstr2b_id,
            b.id AS books_id,
            t.id AS tag_id,
            COALESCE(t.match_type, 'untagged') AS match_type,
            t.match_score,
            t.is_confirmed,
            g.invoice_number AS gstr2b_invoice,
            g.invoice_date AS gstr2b_date,
            g.supplier_gstin AS gstr2b_gstin,
            g.supplier_name AS gstr2b_party,
            g.taxable_value AS gstr2b_taxable,
            g.igst AS gstr2b_igst,
            g.cgst AS gstr2b_cgst,
            g.sgst AS gstr2b_sgst,
            g.cess AS gstr2b_cess,
            g.return_period,
            b.invoice_number AS books_invoice,
            b.invoice_date AS books_date,
            b.supplier_gstin AS books_gstin,
            b.supplier_name AS books_party,
            b.taxable_value AS books_taxable,
            b.igst AS books_igst,
            b.cgst AS books_cgst,
            b.sgst AS books_sgst,
            b.cess AS books_cess,
            CASE
              WHEN COALESCE(t.is_confirmed, false) = true THEN 'Tagged'
              WHEN t.id IS NOT NULL AND NOT COALESCE(t.is_confirmed, false) THEN 'Pending'
              ELSE 'Untagged'
            END AS status,
            'gstr2b' AS source
        """,
        "all_right_select_sql": """
            ('B-' || b.id)::text AS id,
            NULL::integer AS gstr2b_id,
            b.id AS books_id,
            NULL::integer AS tag_id,
            'untagged' AS match_type,
            NULL::numeric AS match_score,
            NULL::boolean AS is_confirmed,
            NULL::text AS gstr2b_invoice,
            NULL::date AS gstr2b_date,
            NULL::text AS gstr2b_gstin,
            NULL::text AS gstr2b_party,
            NULL::numeric AS gstr2b_taxable,
            NULL::numeric AS gstr2b_igst,
            NULL::numeric AS gstr2b_cgst,
            NULL::numeric AS gstr2b_sgst,
            NULL::numeric AS gstr2b_cess,
            b.return_period,
            b.invoice_number AS books_invoice,
            b.invoice_date AS books_date,
            b.supplier_gstin AS books_gstin,
            b.supplier_name AS books_party,
            b.taxable_value AS books_taxable,
            b.igst AS books_igst,
            b.cgst AS books_cgst,
            b.sgst AS books_sgst,
            b.cess AS books_cess,
            'Untagged' AS status,
            'books' AS source
        """,
        "select_sql": """
            g.invoice_number AS gstr2b_invoice,
            g.invoice_date AS gstr2b_date,
            g.supplier_gstin AS gstr2b_gstin,
            g.supplier_name AS gstr2b_party,
            g.taxable_value AS gstr2b_taxable,
            g.igst AS gstr2b_igst,
            g.cgst AS gstr2b_cgst,
            g.sgst AS gstr2b_sgst,
            g.cess AS gstr2b_cess,
            b.invoice_number AS books_invoice,
            b.invoice_date AS books_date,
            b.supplier_gstin AS books_gstin,
            b.supplier_name AS books_party,
            b.taxable_value AS books_taxable,
            b.igst AS books_igst,
            b.cgst AS books_cgst,
            b.sgst AS books_sgst,
            b.cess AS books_cess
        """,
    },
}


def _tagging_format_conditions(conditions: tuple[str, ...], alias: str) -> list[str]:
    return [condition.format(alias=alias) for condition in conditions]


def _tagging_payload_int(payload: dict[str, Any], *keys: str, field_name: str, required: bool = True) -> int | None:
    for key in keys:
        parsed = _parse_positive_int(str(payload.get(key) or ""))
        if parsed:
            return parsed
    if required:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"{field_name} is required.")
    return None


def _tagging_clean_id_list(values: Any) -> list[int]:
    if not isinstance(values, list):
        return []
    clean_ids: list[int] = []
    seen: set[int] = set()
    for raw_value in values:
        parsed = _parse_positive_int(str(raw_value or ""))
        if parsed and parsed not in seen:
            clean_ids.append(parsed)
            seen.add(parsed)
    return clean_ids


def _tagging_id_predicate(column: str, values: list[int], params: dict[str, Any], prefix: str) -> str:
    placeholders: list[str] = []
    for index, value in enumerate(values):
        param_name = f"{prefix}_{index}"
        params[param_name] = value
        placeholders.append(f":{param_name}")
    return f"{column} IN ({', '.join(placeholders)})"


def _tagging_user_id(user: LocalAuthUser) -> int | None:
    return int(user.id) if getattr(user, "id", None) else None


def _tagging_period_scope_from_payload(payload: dict[str, Any]) -> dict[str, Any]:
    start_date = _books_parse_filter_date(payload.get("start_date") or payload.get("startDate"))
    end_date = _books_parse_filter_date(payload.get("end_date") or payload.get("endDate"))
    _books_validate_date_range(start_date, end_date)
    return {
        "returnPeriod": _einvoice_normalize_return_period(payload.get("returnPeriod") or payload.get("return_period")),
        "startDate": start_date,
        "endDate": end_date,
    }


def _tagging_context_from_query(
    db: Session,
    request: Request,
    user: LocalAuthUser,
    *,
    client_id: int,
) -> tuple[int, GstinScope, dict[str, Any]]:
    financial_year_id = _query_financial_year_id(request.query_params, required=True)
    assert financial_year_id is not None
    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    company = _company_or_404(db, workspace.id, client_id)
    _portal_financial_year_context(
        db,
        workspace_id=int(workspace.id),
        client_id=client_id,
        financial_year_id=financial_year_id,
    )
    scope = _resolve_return_gstin_scope(db, company, request, fallback_to_primary=False)
    return financial_year_id, scope, _recon_period_scope_from_request(request)


def _tagging_context_from_payload(
    db: Session,
    request: Request,
    user: LocalAuthUser,
    payload: dict[str, Any],
    *,
    client_id: int | None = None,
) -> tuple[int, int, GstinScope]:
    resolved_client_id = client_id or _tagging_payload_int(payload, "clientId", "client_id", field_name="Client")
    financial_year_id = _tagging_payload_int(payload, "financialYearId", "financial_year_id", field_name="Financial year")
    assert resolved_client_id is not None and financial_year_id is not None
    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    company = _company_or_404(db, workspace.id, resolved_client_id)
    _portal_financial_year_context(
        db,
        workspace_id=int(workspace.id),
        client_id=resolved_client_id,
        financial_year_id=financial_year_id,
    )
    scope = _resolve_return_gstin_scope(db, company, request, payload, fallback_to_primary=False)
    return resolved_client_id, financial_year_id, scope


def _tagging_first_value(row: dict[str, Any], fields: tuple[str, ...]) -> Any:
    for field in fields:
        value = row.get(field)
        if value is not None and str(value).strip():
            return value
    return ""


def _tagging_levenshtein(left: str, right: str) -> int:
    if left == right:
        return 0
    if not left:
        return len(right)
    if not right:
        return len(left)
    previous_row = list(range(len(right) + 1))
    for left_index, left_char in enumerate(left, start=1):
        current_row = [left_index]
        for right_index, right_char in enumerate(right, start=1):
            insert_cost = current_row[right_index - 1] + 1
            delete_cost = previous_row[right_index] + 1
            replace_cost = previous_row[right_index - 1] + (left_char != right_char)
            current_row.append(min(insert_cost, delete_cost, replace_cost))
        previous_row = current_row
    return previous_row[-1]


def _tagging_similarity(left: Any, right: Any) -> float:
    left_text = _recon_normalize_text(left)
    right_text = _recon_normalize_text(right)
    if not left_text and not right_text:
        return 100.0
    if not left_text or not right_text:
        return 0.0
    max_len = max(len(left_text), len(right_text))
    if max_len == 0:
        return 100.0
    return ((max_len - _tagging_levenshtein(left_text, right_text)) / max_len) * 100


def _tagging_invoice_exact(left: Any, right: Any, *, normalized: bool) -> bool:
    left_text = _recon_normalize_invoice_number(left) if normalized else _recon_normalize_text(left)
    right_text = _recon_normalize_invoice_number(right) if normalized else _recon_normalize_text(right)
    return bool(left_text and right_text and left_text == right_text)


def _tagging_amount_similarity(left: Any, right: Any) -> float:
    left_amount = _recon_amount(left)
    right_amount = _recon_amount(right)
    if left_amount <= 0:
        return 0.0
    amount_diff = abs(left_amount - right_amount)
    return max(0.0, 100 - ((amount_diff / left_amount) * 100))


def _tagging_find_auto_matches(
    cfg: dict[str, Any],
    left_rows: list[dict[str, Any]],
    right_rows: list[dict[str, Any]],
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    exact_matches: list[dict[str, Any]] = []
    partial_matches: list[dict[str, Any]] = []
    used_left: set[Any] = set()
    used_right: set[Any] = set()
    exact_normalized_invoice = cfg.get("exact_normalized_invoice", True)

    for left_row in left_rows:
        left_id = left_row.get("id")
        if left_id in used_left:
            continue
        for right_row in right_rows:
            right_id = right_row.get("id")
            if right_id in used_right:
                continue
            left_invoice = _tagging_first_value(left_row, cfg.get("left_invoice_fields", ("invoice_number",)))
            right_invoice = _tagging_first_value(right_row, cfg.get("right_invoice_fields", ("invoice_number",)))
            if not _tagging_invoice_exact(left_invoice, right_invoice, normalized=exact_normalized_invoice):
                continue
            left_gstin = _recon_normalize_gstin(_tagging_first_value(left_row, cfg.get("left_gstin_fields", ())))
            right_gstin = _recon_normalize_gstin(_tagging_first_value(right_row, cfg.get("right_gstin_fields", ())))
            gstin_match = bool(left_gstin and right_gstin and left_gstin == right_gstin)
            if cfg.get("exact_requires_gstin") and not gstin_match:
                continue
            exact_matches.append(
                {
                    cfg["left_id_column"]: left_id,
                    cfg["right_id_column"]: right_id,
                    "match_type": "exact",
                    "match_score": 100,
                    "match_fields": {"invoice_number": True, "gstin": gstin_match},
                    "is_confirmed": True,
                }
            )
            used_left.add(left_id)
            used_right.add(right_id)
            break

    for left_row in left_rows:
        left_id = left_row.get("id")
        if left_id in used_left:
            continue
        best_match: dict[str, Any] | None = None
        best_score = 0.0
        for right_row in right_rows:
            right_id = right_row.get("id")
            if right_id in used_right:
                continue
            left_invoice = _tagging_first_value(left_row, cfg.get("left_invoice_fields", ("invoice_number",)))
            right_invoice = _tagging_first_value(right_row, cfg.get("right_invoice_fields", ("invoice_number",)))
            left_gstin = _tagging_first_value(left_row, cfg.get("left_gstin_fields", ()))
            right_gstin = _tagging_first_value(right_row, cfg.get("right_gstin_fields", ()))
            invoice_similarity = _tagging_similarity(left_invoice, right_invoice)
            gstin_similarity = _tagging_similarity(left_gstin, right_gstin)
            amount_similarity = _tagging_amount_similarity(left_row.get("taxable_value"), right_row.get("taxable_value"))
            score = (invoice_similarity * 0.5) + (gstin_similarity * 0.3) + (amount_similarity * 0.2)
            if cfg.get("fuzzy_requires_exact_gstin") and gstin_similarity != 100:
                continue
            if score >= 80 and score > best_score:
                best_score = score
                best_match = {
                    cfg["left_id_column"]: left_id,
                    cfg["right_id_column"]: right_id,
                    "match_type": "partial",
                    "match_score": round(score, 2),
                    "match_fields": {
                        "invoice_number": invoice_similarity >= 80,
                        "gstin": gstin_similarity >= 80,
                        "amount": amount_similarity >= 90,
                    },
                    "is_confirmed": False,
                }
        if best_match:
            partial_matches.append(best_match)
            used_left.add(left_id)
            used_right.add(best_match[cfg["right_id_column"]])

    return exact_matches, partial_matches


def _tagging_count_rows(
    db: Session,
    *,
    table_name: str,
    alias: str,
    client_id: int,
    financial_year_id: int,
    period_scope: dict[str, Any],
    scope: GstinScope,
    date_expr: str,
    conditions: tuple[str, ...] = (),
) -> int:
    filters = [f"{alias}.client_id = :client_id", f"{alias}.financial_year_id = :financial_year_id"]
    params: dict[str, Any] = {"client_id": client_id, "financial_year_id": financial_year_id}
    filters.extend(_tagging_format_conditions(conditions, alias))
    _append_return_gstin_scope(filters, params, scope, alias=alias)
    _recon_append_period_filters(filters, params, period_scope, alias=alias, date_expr=date_expr)
    row = db.execute(
        text(
            f"""
            SELECT COUNT(*)::int AS count
              FROM {table_name} {alias}
             WHERE {' AND '.join(filters)}
            """
        ),
        params,
    ).mappings().first()
    return int((row or {}).get("count") or 0)


def _tagging_tag_count_summary(
    db: Session,
    cfg: dict[str, Any],
    *,
    client_id: int,
    financial_year_id: int,
    period_scope: dict[str, Any],
    scope: GstinScope,
) -> dict[str, int]:
    left_alias = cfg["left_alias"]
    right_alias = cfg["right_alias"]
    filters = [
        "t.client_id = :client_id",
        "t.financial_year_id = :financial_year_id",
    ]
    params: dict[str, Any] = {"client_id": client_id, "financial_year_id": financial_year_id}
    _append_return_gstin_scope(filters, params, scope, alias=left_alias)
    filters.extend(_tagging_format_conditions(cfg.get("tag_left_conditions", ()), left_alias))
    _recon_append_period_filters(filters, params, period_scope, alias=left_alias, date_expr=cfg["left_date_expr"])
    if cfg.get("tag_right_conditions") and right_alias:
        filters.extend(_tagging_format_conditions(cfg.get("tag_right_conditions", ()), right_alias))
        _append_return_gstin_scope(filters, params, scope, alias=right_alias)
        _recon_append_period_filters(filters, params, period_scope, alias=right_alias, date_expr=cfg["right_date_expr"])

    row = db.execute(
        text(
            f"""
            SELECT COUNT(*) FILTER (WHERE t.match_type = 'exact' AND COALESCE(t.is_confirmed, false))::int AS exact_confirmed,
                   COUNT(*) FILTER (WHERE t.match_type = 'partial' AND COALESCE(t.is_confirmed, false))::int AS partial_confirmed,
                   COUNT(*) FILTER (WHERE t.match_type = 'partial' AND NOT COALESCE(t.is_confirmed, false))::int AS pending_confirmation,
                   COUNT(*) FILTER (WHERE t.match_type = 'manual')::int AS manual_tagged
              FROM {cfg['tag_table']} t
              JOIN {cfg['left_table']} {left_alias} ON {left_alias}.id = t.{cfg['left_id_column']}
              JOIN {cfg['right_table']} {right_alias} ON {right_alias}.id = t.{cfg['right_id_column']}
             WHERE {' AND '.join(filters)}
            """
        ),
        params,
    ).mappings().first()
    data = _sql_row_dict(row) if row else {}
    return {
        "exactConfirmed": int(data.get("exact_confirmed") or 0),
        "partialConfirmed": int(data.get("partial_confirmed") or 0),
        "pendingConfirmation": int(data.get("pending_confirmation") or 0),
        "manualTagged": int(data.get("manual_tagged") or 0),
    }


def _tagging_summary_response(
    db: Session,
    cfg: dict[str, Any],
    *,
    client_id: int,
    financial_year_id: int,
    period_scope: dict[str, Any],
    scope: GstinScope,
) -> dict[str, Any]:
    left_total = _tagging_count_rows(
        db,
        table_name=cfg["left_table"],
        alias=cfg["left_alias"],
        client_id=client_id,
        financial_year_id=financial_year_id,
        period_scope=period_scope,
        scope=scope,
        date_expr=cfg["left_date_expr"],
        conditions=cfg.get("left_conditions", ()),
    )
    books_total = _tagging_count_rows(
        db,
        table_name=cfg["right_table"],
        alias=cfg["right_alias"],
        client_id=client_id,
        financial_year_id=financial_year_id,
        period_scope=period_scope,
        scope=scope,
        date_expr=cfg["right_date_expr"],
        conditions=cfg.get("right_summary_conditions", ()),
    )
    stats = _tagging_tag_count_summary(
        db,
        cfg,
        client_id=client_id,
        financial_year_id=financial_year_id,
        period_scope=period_scope,
        scope=scope,
    )
    total_tagged = stats["exactConfirmed"] + stats["partialConfirmed"] + stats["manualTagged"]
    return _http_success(
        {
            cfg["left_total_key"]: left_total,
            "booksTotal": books_total,
            **stats,
            "totalTagged": total_tagged,
            cfg["left_unmatched_key"]: left_total - total_tagged,
            "unmatchedBooks": books_total - total_tagged,
        }
    )


def _tagging_rows(
    db: Session,
    cfg: dict[str, Any],
    *,
    client_id: int,
    financial_year_id: int,
    period_scope: dict[str, Any],
    scope: GstinScope,
    confirmed: bool | None,
    match_type: str | None = None,
) -> list[dict[str, Any]]:
    left_alias = cfg["left_alias"]
    right_alias = cfg["right_alias"]
    filters = [
        "t.client_id = :client_id",
        "t.financial_year_id = :financial_year_id",
    ]
    params: dict[str, Any] = {"client_id": client_id, "financial_year_id": financial_year_id}
    if confirmed is True:
        filters.append("COALESCE(t.is_confirmed, false) = true")
    elif confirmed is False:
        filters.append("NOT COALESCE(t.is_confirmed, false)")
    if match_type:
        filters.append("t.match_type = :match_type")
        params["match_type"] = match_type
    _append_return_gstin_scope(filters, params, scope, alias=left_alias)
    _recon_append_period_filters(filters, params, period_scope, alias=left_alias, date_expr=cfg["left_date_expr"])
    rows = db.execute(
        text(
            f"""
            SELECT t.*,
                   {cfg['select_sql']}
              FROM {cfg['tag_table']} t
              JOIN {cfg['left_table']} {left_alias} ON t.{cfg['left_id_column']} = {left_alias}.id
              JOIN {cfg['right_table']} {right_alias} ON t.{cfg['right_id_column']} = {right_alias}.id
             WHERE {' AND '.join(filters)}
             ORDER BY {"t.match_score DESC" if confirmed is False else f"{left_alias}.invoice_date DESC NULLS LAST, t.id DESC"}
            """
        ),
        params,
    ).mappings().all()
    return [_sql_row_dict(row) for row in rows]


def _tagging_confirm(
    db: Session,
    request: Request,
    user: LocalAuthUser,
    cfg: dict[str, Any],
    *,
    tag_id: int,
    payload: dict[str, Any],
) -> dict[str, Any]:
    row = db.execute(text(f"SELECT * FROM {cfg['tag_table']} WHERE id = :tag_id"), {"tag_id": tag_id}).mappings().first()
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Tag not found.")
    tag = _sql_row_dict(row)
    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    _company_or_404(db, workspace.id, int(tag["client_id"]))
    parsed_confirm = _books_parse_bool(payload.get("confirm"))
    confirm = parsed_confirm if parsed_confirm is not None else bool(payload.get("confirm"))
    if confirm:
        db.execute(text(f"UPDATE {cfg['tag_table']} SET is_confirmed = true WHERE id = :tag_id"), {"tag_id": tag_id})
        message = "Tag confirmed."
    else:
        db.execute(text(f"DELETE FROM {cfg['tag_table']} WHERE id = :tag_id"), {"tag_id": tag_id})
        message = "Tag removed."
    db.commit()
    return {"success": True, "message": message}


def _tagging_delete(
    db: Session,
    request: Request,
    user: LocalAuthUser,
    cfg: dict[str, Any],
    *,
    tag_id: int,
) -> dict[str, Any]:
    row = db.execute(text(f"SELECT * FROM {cfg['tag_table']} WHERE id = :tag_id"), {"tag_id": tag_id}).mappings().first()
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Tag not found.")
    tag = _sql_row_dict(row)
    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    _company_or_404(db, workspace.id, int(tag["client_id"]))
    db.execute(text(f"DELETE FROM {cfg['tag_table']} WHERE id = :tag_id"), {"tag_id": tag_id})
    db.commit()
    return {"success": True, "message": "Tag removed."}


def _tagging_manual(
    db: Session,
    request: Request,
    user: LocalAuthUser,
    cfg: dict[str, Any],
    payload: dict[str, Any],
) -> dict[str, Any]:
    client_id, financial_year_id, scope = _tagging_context_from_payload(db, request, user, payload)
    left_keys = cfg.get("left_payload_keys") or (f"{cfg['left_source']}Id", cfg["left_id_column"])
    left_id = _tagging_payload_int(payload, *left_keys, field_name=cfg["left_source"])
    right_id = _tagging_payload_int(payload, *cfg["right_payload_keys"], field_name="Books")
    assert left_id is not None and right_id is not None
    notes = _clean_optional_text(payload.get("notes"))

    pair_filters = [
        "l.id = :left_id",
        "l.client_id = :client_id",
        "l.financial_year_id = :financial_year_id",
        "r.id = :right_id",
        "r.client_id = :client_id",
        "r.financial_year_id = :financial_year_id",
    ]
    params: dict[str, Any] = {
        "client_id": client_id,
        "financial_year_id": financial_year_id,
        "left_id": left_id,
        "right_id": right_id,
    }
    pair_filters.extend(_tagging_format_conditions(cfg.get("left_conditions", ()), "l"))
    pair_filters.extend(_tagging_format_conditions(cfg.get("right_manual_conditions", ()), "r"))
    _append_return_gstin_scope(pair_filters, params, scope, alias="l")
    _append_return_gstin_scope(pair_filters, params, scope, alias="r")
    select_fields = ["l.id AS left_id", "r.id AS right_id"]
    if cfg.get("left_fingerprint_column"):
        select_fields.append(f"l.{cfg['left_fingerprint_column']} AS left_fingerprint")
    if cfg.get("right_fingerprint_column"):
        select_fields.append(f"r.{cfg['right_fingerprint_column']} AS right_fingerprint")
    pair = db.execute(
        text(
            f"""
            SELECT {', '.join(select_fields)}
              FROM {cfg['left_table']} l
              JOIN {cfg['right_table']} r ON r.id = :right_id
             WHERE {' AND '.join(pair_filters)}
             LIMIT 1
            """
        ),
        params,
    ).mappings().first()
    if not pair:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Selected records not found or outside tagging scope.")

    if cfg.get("one_to_one_confirmed"):
        existing = db.execute(
            text(
                f"""
                SELECT id
                  FROM {cfg['tag_table']}
                 WHERE client_id = :client_id
                   AND financial_year_id = :financial_year_id
                   AND COALESCE(is_confirmed, false) = true
                   AND ({cfg['left_id_column']} = :left_id OR {cfg['right_id_column']} = :right_id)
                   AND NOT ({cfg['left_id_column']} = :left_id AND {cfg['right_id_column']} = :right_id)
                 LIMIT 1
                """
            ),
            params,
        ).mappings().first()
        if existing:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="E-Invoice tagging supports one-to-one links only. One selected record is already tagged.",
            )

    insert_columns = [
        "client_id",
        "financial_year_id",
        cfg["left_id_column"],
        cfg["right_id_column"],
        "match_type",
        "match_score",
        "is_confirmed",
        "tagged_by",
        "notes",
    ]
    insert_values = [
        ":client_id",
        ":financial_year_id",
        ":left_id",
        ":right_id",
        "'manual'",
        "100",
        "true",
        ":tagged_by",
        ":notes",
    ]
    insert_params = {
        **params,
        "tagged_by": _tagging_user_id(user),
        "notes": notes,
    }
    update_assignments = [
        "match_type = 'manual'",
        "match_score = 100",
        "is_confirmed = true",
        "tagged_by = EXCLUDED.tagged_by",
        "tagged_at = CURRENT_TIMESTAMP",
        "notes = EXCLUDED.notes",
    ]
    pair_data = _sql_row_dict(pair)
    if cfg.get("left_fingerprint_tag_column"):
        insert_columns.append(cfg["left_fingerprint_tag_column"])
        insert_values.append(":left_fingerprint")
        insert_params["left_fingerprint"] = pair_data.get("left_fingerprint")
        update_assignments.append(
            f"{cfg['left_fingerprint_tag_column']} = COALESCE(EXCLUDED.{cfg['left_fingerprint_tag_column']}, {cfg['tag_table']}.{cfg['left_fingerprint_tag_column']})"
        )
    if cfg.get("right_fingerprint_tag_column"):
        insert_columns.append(cfg["right_fingerprint_tag_column"])
        insert_values.append(":right_fingerprint")
        insert_params["right_fingerprint"] = pair_data.get("right_fingerprint")
        update_assignments.append(
            f"{cfg['right_fingerprint_tag_column']} = COALESCE(EXCLUDED.{cfg['right_fingerprint_tag_column']}, {cfg['tag_table']}.{cfg['right_fingerprint_tag_column']})"
        )
    db.execute(
        text(
            f"""
            INSERT INTO {cfg['tag_table']} ({', '.join(insert_columns)})
            VALUES ({', '.join(insert_values)})
            ON CONFLICT ({cfg['left_id_column']}, {cfg['right_id_column']}) DO UPDATE SET
              {', '.join(update_assignments)}
            """
        ),
        insert_params,
    )
    db.commit()
    return {"success": True, "message": "Manual tag created."}


def _tagging_untagged_response(
    db: Session,
    cfg: dict[str, Any],
    *,
    client_id: int,
    financial_year_id: int,
    period_scope: dict[str, Any],
    scope: GstinScope,
    source: str,
) -> dict[str, Any]:
    use_left = source == cfg["left_source"]
    table_name = cfg["left_table"] if use_left else cfg["right_table"]
    alias = cfg["left_alias"] if use_left else cfg["right_alias"]
    tag_column = cfg["left_id_column"] if use_left else cfg["right_id_column"]
    date_expr = cfg["left_date_expr"] if use_left else cfg["right_date_expr"]
    conditions = cfg.get("left_conditions" if use_left else "right_record_conditions", ())
    filters = [
        f"{alias}.client_id = :client_id",
        f"{alias}.financial_year_id = :financial_year_id",
        "t.id IS NULL",
    ]
    params: dict[str, Any] = {"client_id": client_id, "financial_year_id": financial_year_id}
    filters.extend(_tagging_format_conditions(conditions, alias))
    _append_return_gstin_scope(filters, params, scope, alias=alias)
    _recon_append_period_filters(filters, params, period_scope, alias=alias, date_expr=date_expr)
    rows = db.execute(
        text(
            f"""
            SELECT {alias}.*
              FROM {table_name} {alias}
              LEFT JOIN {cfg['tag_table']} t ON {alias}.id = t.{tag_column}
             WHERE {' AND '.join(filters)}
             ORDER BY {alias}.invoice_date DESC NULLS LAST, {alias}.id DESC
            """
        ),
        params,
    ).mappings().all()
    return _http_success({"records": [_sql_row_dict(row) for row in rows]})


def _tagging_fetch_untagged_records(
    db: Session,
    cfg: dict[str, Any],
    *,
    client_id: int,
    financial_year_id: int,
    period_scope: dict[str, Any],
    scope: GstinScope,
    use_left: bool,
) -> list[dict[str, Any]]:
    table_name = cfg["left_table"] if use_left else cfg["right_table"]
    alias = cfg["left_alias"] if use_left else cfg["right_alias"]
    tag_column = cfg["left_id_column"] if use_left else cfg["right_id_column"]
    date_expr = cfg["left_date_expr"] if use_left else cfg["right_date_expr"]
    conditions = cfg.get("left_conditions" if use_left else "right_record_conditions", ())
    filters = [
        f"{alias}.client_id = :client_id",
        f"{alias}.financial_year_id = :financial_year_id",
        "t.id IS NULL",
    ]
    params: dict[str, Any] = {"client_id": client_id, "financial_year_id": financial_year_id}
    filters.extend(_tagging_format_conditions(conditions, alias))
    _append_return_gstin_scope(filters, params, scope, alias=alias)
    _recon_append_period_filters(filters, params, period_scope, alias=alias, date_expr=date_expr)
    rows = db.execute(
        text(
            f"""
            SELECT {alias}.*
              FROM {table_name} {alias}
              LEFT JOIN {cfg['tag_table']} t ON {alias}.id = t.{tag_column}
             WHERE {' AND '.join(filters)}
             ORDER BY {alias}.id
            """
        ),
        params,
    ).mappings().all()
    return [_sql_row_dict(row) for row in rows]


def _tagging_insert_auto_matches(
    db: Session,
    cfg: dict[str, Any],
    *,
    client_id: int,
    financial_year_id: int,
    matches: list[dict[str, Any]],
    left_rows: list[dict[str, Any]],
    right_rows: list[dict[str, Any]],
    user: LocalAuthUser,
) -> None:
    if not matches:
        return
    left_by_id = {row.get("id"): row for row in left_rows}
    right_by_id = {row.get("id"): row for row in right_rows}
    insert_columns = [
        "client_id",
        "financial_year_id",
        cfg["left_id_column"],
        cfg["right_id_column"],
        "match_type",
        "match_score",
        "match_fields",
        "is_confirmed",
        "tagged_by",
    ]
    insert_values = [
        ":client_id",
        ":financial_year_id",
        ":left_id",
        ":right_id",
        ":match_type",
        ":match_score",
        "CAST(:match_fields AS jsonb)",
        ":is_confirmed",
        ":tagged_by",
    ]
    update_assignments: list[str] = []
    if cfg.get("left_fingerprint_tag_column"):
        insert_columns.append(cfg["left_fingerprint_tag_column"])
        insert_values.append(":left_fingerprint")
        update_assignments.append(
            f"{cfg['left_fingerprint_tag_column']} = COALESCE(EXCLUDED.{cfg['left_fingerprint_tag_column']}, {cfg['tag_table']}.{cfg['left_fingerprint_tag_column']})"
        )
    if cfg.get("right_fingerprint_tag_column"):
        insert_columns.append(cfg["right_fingerprint_tag_column"])
        insert_values.append(":right_fingerprint")
        update_assignments.append(
            f"{cfg['right_fingerprint_tag_column']} = COALESCE(EXCLUDED.{cfg['right_fingerprint_tag_column']}, {cfg['tag_table']}.{cfg['right_fingerprint_tag_column']})"
        )
    conflict_sql = f"DO UPDATE SET {', '.join(update_assignments)}" if cfg.get("auto_conflict_update_fingerprints") and update_assignments else "DO NOTHING"
    insert_sql = text(
        f"""
        INSERT INTO {cfg['tag_table']} ({', '.join(insert_columns)})
        VALUES ({', '.join(insert_values)})
        ON CONFLICT ({cfg['left_id_column']}, {cfg['right_id_column']}) {conflict_sql}
        """
    )
    for match in matches:
        left_id = match[cfg["left_id_column"]]
        right_id = match[cfg["right_id_column"]]
        left_row = left_by_id.get(left_id) or {}
        right_row = right_by_id.get(right_id) or {}
        db.execute(
            insert_sql,
            {
                "client_id": client_id,
                "financial_year_id": financial_year_id,
                "left_id": left_id,
                "right_id": right_id,
                "match_type": match["match_type"],
                "match_score": match["match_score"],
                "match_fields": json.dumps(match["match_fields"]),
                "is_confirmed": match["is_confirmed"],
                "tagged_by": _tagging_user_id(user),
                "left_fingerprint": left_row.get(cfg.get("left_fingerprint_column") or ""),
                "right_fingerprint": right_row.get(cfg.get("right_fingerprint_column") or ""),
            },
        )


def _tagging_auto_tag_response(
    db: Session,
    request: Request,
    user: LocalAuthUser,
    cfg: dict[str, Any],
    *,
    client_id: int,
    payload: dict[str, Any],
) -> dict[str, Any]:
    client_id, financial_year_id, scope = _tagging_context_from_payload(db, request, user, payload, client_id=client_id)
    period_scope = _tagging_period_scope_from_payload(payload)
    left_rows = _tagging_fetch_untagged_records(
        db,
        cfg,
        client_id=client_id,
        financial_year_id=financial_year_id,
        period_scope=period_scope,
        scope=scope,
        use_left=True,
    )
    right_rows = _tagging_fetch_untagged_records(
        db,
        cfg,
        client_id=client_id,
        financial_year_id=financial_year_id,
        period_scope=period_scope,
        scope=scope,
        use_left=False,
    )
    exact_matches, partial_matches = _tagging_find_auto_matches(cfg, left_rows, right_rows)
    all_matches = [*exact_matches, *partial_matches]
    _tagging_insert_auto_matches(
        db,
        cfg,
        client_id=client_id,
        financial_year_id=financial_year_id,
        matches=all_matches,
        left_rows=left_rows,
        right_rows=right_rows,
        user=user,
    )
    db.commit()
    return _http_success(
        {
            "exactMatches": len(exact_matches),
            "partialMatches": len(partial_matches),
            "totalProcessed": len(left_rows),
            "unmatched": len(left_rows) - len(exact_matches) - len(partial_matches),
        }
    )


def _tagging_restore_tags_response(
    db: Session,
    request: Request,
    user: LocalAuthUser,
    cfg: dict[str, Any],
    *,
    client_id: int,
    payload: dict[str, Any],
) -> dict[str, Any]:
    client_id, financial_year_id, scope = _tagging_context_from_payload(db, request, user, payload, client_id=client_id)
    left_fingerprint_tag_column = cfg.get("left_fingerprint_tag_column")
    right_fingerprint_tag_column = cfg.get("right_fingerprint_tag_column")
    left_fingerprint_column = cfg.get("left_fingerprint_column")
    right_fingerprint_column = cfg.get("right_fingerprint_column")
    if not all((left_fingerprint_tag_column, right_fingerprint_tag_column, left_fingerprint_column, right_fingerprint_column)):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Restore is not supported for this tagging group.")

    filters = ["l.financial_year_id = :financial_year_id", "r.financial_year_id = :financial_year_id"]
    params: dict[str, Any] = {"client_id": client_id, "financial_year_id": financial_year_id}
    filters.extend(_tagging_format_conditions(cfg.get("left_conditions", ()), "l"))
    filters.extend(_tagging_format_conditions(cfg.get("right_record_conditions", ()), "r"))
    _append_return_gstin_scope(filters, params, scope, alias="l")
    _append_return_gstin_scope(filters, params, scope, alias="r")
    rows = db.execute(
        text(
            f"""
            WITH orphaned_tags AS (
                SELECT t.id,
                       t.{left_fingerprint_tag_column} AS left_fingerprint,
                       t.{right_fingerprint_tag_column} AS right_fingerprint
                  FROM {cfg['tag_table']} t
                  LEFT JOIN {cfg['left_table']} old_l ON old_l.id = t.{cfg['left_id_column']}
                  LEFT JOIN {cfg['right_table']} old_r ON old_r.id = t.{cfg['right_id_column']}
                 WHERE t.client_id = :client_id
                   AND t.financial_year_id = :financial_year_id
                   AND t.{left_fingerprint_tag_column} IS NOT NULL
                   AND t.{right_fingerprint_tag_column} IS NOT NULL
                   AND (old_l.id IS NULL OR old_r.id IS NULL)
            ),
            new_matches AS (
                SELECT o.id AS old_tag_id,
                       l.id AS new_left_id,
                       r.id AS new_right_id
                  FROM orphaned_tags o
                  JOIN {cfg['left_table']} l
                    ON l.{left_fingerprint_column} = o.left_fingerprint
                   AND l.client_id = :client_id
                  JOIN {cfg['right_table']} r
                    ON r.{right_fingerprint_column} = o.right_fingerprint
                   AND r.client_id = :client_id
                 WHERE {' AND '.join(filters)}
            )
            UPDATE {cfg['tag_table']} t
               SET {cfg['left_id_column']} = nm.new_left_id,
                   {cfg['right_id_column']} = nm.new_right_id
              FROM new_matches nm
             WHERE t.id = nm.old_tag_id
               AND NOT EXISTS (
                    SELECT 1
                      FROM {cfg['tag_table']} existing
                     WHERE existing.{cfg['left_id_column']} = nm.new_left_id
                       AND existing.{cfg['right_id_column']} = nm.new_right_id
                       AND existing.id <> t.id
               )
             RETURNING t.id
            """
        ),
        params,
    ).mappings().all()
    db.commit()
    return _http_success({"restoredTags": len(rows)})


def _tagging_all_records_response(
    db: Session,
    cfg: dict[str, Any],
    *,
    client_id: int,
    financial_year_id: int,
    period_scope: dict[str, Any],
    scope: GstinScope,
) -> dict[str, Any]:
    left_alias = cfg["left_alias"]
    right_alias = cfg["right_alias"]
    left_filters = [f"{left_alias}.client_id = :client_id", f"{left_alias}.financial_year_id = :financial_year_id"]
    right_filters = [
        f"{right_alias}.client_id = :client_id",
        f"{right_alias}.financial_year_id = :financial_year_id",
        "t.id IS NULL",
    ]
    params: dict[str, Any] = {"client_id": client_id, "financial_year_id": financial_year_id}
    left_filters.extend(_tagging_format_conditions(cfg.get("left_conditions", ()), left_alias))
    right_filters.extend(_tagging_format_conditions(cfg.get("right_record_conditions", ()), right_alias))
    _append_return_gstin_scope(left_filters, params, scope, alias=left_alias)
    _append_return_gstin_scope(right_filters, params, scope, alias=right_alias)
    _recon_append_period_filters(left_filters, params, period_scope, alias=left_alias, date_expr=cfg["left_date_expr"])
    _recon_append_period_filters(right_filters, params, period_scope, alias=right_alias, date_expr=cfg["right_date_expr"])
    rows = db.execute(
        text(
            f"""
            SELECT *
              FROM (
                SELECT {cfg['all_left_select_sql']}
                  FROM {cfg['left_table']} {left_alias}
                  LEFT JOIN {cfg['tag_table']} t ON {left_alias}.id = t.{cfg['left_id_column']}
                  LEFT JOIN {cfg['right_table']} {right_alias} ON t.{cfg['right_id_column']} = {right_alias}.id
                 WHERE {' AND '.join(left_filters)}

                UNION ALL

                SELECT {cfg['all_right_select_sql']}
                  FROM {cfg['right_table']} {right_alias}
                  LEFT JOIN {cfg['tag_table']} t ON {right_alias}.id = t.{cfg['right_id_column']}
                 WHERE {' AND '.join(right_filters)}
              ) x
             ORDER BY COALESCE(x.{cfg['all_left_date_alias']}, x.books_date) DESC NULLS LAST
            """
        ),
        params,
    ).mappings().all()
    return _http_success({"records": [_sql_row_dict(row) for row in rows]})


def _tagging_b2c_total(rows: list[dict[str, Any]], *, include_invoices: bool = False) -> dict[str, Any]:
    total: dict[str, Any] = {"taxable": 0.0, "tax": 0.0}
    if include_invoices:
        total["invoices"] = 0
    for row in rows:
        total["taxable"] += _recon_amount(row.get("taxable_value"))
        total["tax"] += _recon_amount(row.get("igst")) + _recon_amount(row.get("cgst")) + _recon_amount(row.get("sgst"))
        if include_invoices:
            total["invoices"] += int(row.get("invoice_count") or 0)
    return total


def _tagging_b2c_summary_response(
    db: Session,
    *,
    client_id: int,
    financial_year_id: int,
    period_scope: dict[str, Any],
    scope: GstinScope,
) -> dict[str, Any]:
    b2cs_filters = [
        "g.client_id = :client_id",
        "g.financial_year_id = :financial_year_id",
        "g.invoice_type = 'B2CS'",
    ]
    b2cs_params: dict[str, Any] = {"client_id": client_id, "financial_year_id": financial_year_id}
    _append_return_gstin_scope(b2cs_filters, b2cs_params, scope, alias="g")
    _recon_append_period_filters(b2cs_filters, b2cs_params, period_scope, alias="g", date_expr=TAGGING_B2C_GSTR_DATE_EXPR)
    b2cs_rows = [
        _sql_row_dict(row)
        for row in db.execute(
            text(
                f"""
                SELECT g.place_of_supply AS pos,
                       g.rate,
                       g.return_period,
                       COALESCE(SUM(g.taxable_value), 0) AS taxable_value,
                       COALESCE(SUM(g.igst), 0) AS igst,
                       COALESCE(SUM(g.cgst), 0) AS cgst,
                       COALESCE(SUM(g.sgst), 0) AS sgst,
                       COALESCE(SUM(g.cess), 0) AS cess
                  FROM gstr1_data g
                 WHERE {' AND '.join(b2cs_filters)}
                 GROUP BY g.place_of_supply, g.rate, g.return_period
                 ORDER BY g.return_period, g.place_of_supply, g.rate
                """
            ),
            b2cs_params,
        ).mappings().all()
    ]

    b2cl_filters = [
        "g.client_id = :client_id",
        "g.financial_year_id = :financial_year_id",
        "g.invoice_type = 'B2CL'",
    ]
    b2cl_params: dict[str, Any] = {"client_id": client_id, "financial_year_id": financial_year_id}
    _append_return_gstin_scope(b2cl_filters, b2cl_params, scope, alias="g")
    _recon_append_period_filters(b2cl_filters, b2cl_params, period_scope, alias="g", date_expr=TAGGING_B2C_GSTR_DATE_EXPR)
    b2cl_rows = [
        _sql_row_dict(row)
        for row in db.execute(
            text(
                f"""
                SELECT g.*
                  FROM gstr1_data g
                 WHERE {' AND '.join(b2cl_filters)}
                 ORDER BY g.invoice_date DESC NULLS LAST, g.id DESC
                """
            ),
            b2cl_params,
        ).mappings().all()
    ]

    books_filters = [
        "b.client_id = :client_id",
        "b.financial_year_id = :financial_year_id",
        TAGGING_BOOKS_SALES_B2C_CONDITION.format(alias="b"),
        TAGGING_BOOKS_SALES_NOT_IGNORED_CONDITION.format(alias="b"),
    ]
    books_params: dict[str, Any] = {"client_id": client_id, "financial_year_id": financial_year_id}
    _append_return_gstin_scope(books_filters, books_params, scope, alias="b")
    _recon_append_period_filters(books_filters, books_params, period_scope, alias="b", date_expr=TAGGING_B2C_BOOKS_DATE_EXPR)
    books_rows = [
        _sql_row_dict(row)
        for row in db.execute(
            text(
                f"""
                SELECT b.place_of_supply AS pos,
                       b.rate,
                       b.return_period,
                       COALESCE(SUM(b.taxable_value), 0) AS taxable_value,
                       COALESCE(SUM(b.igst), 0) AS igst,
                       COALESCE(SUM(b.cgst), 0) AS cgst,
                       COALESCE(SUM(b.sgst), 0) AS sgst,
                       COALESCE(SUM(b.cess), 0) AS cess,
                       COUNT(*)::int AS invoice_count
                  FROM books_sales b
                 WHERE {' AND '.join(books_filters)}
                 GROUP BY b.place_of_supply, b.rate, b.return_period
                 ORDER BY b.return_period, b.place_of_supply, b.rate
                """
            ),
            books_params,
        ).mappings().all()
    ]

    gstr_b2cs_total = _tagging_b2c_total(b2cs_rows)
    gstr_b2cl_total = _tagging_b2c_total(b2cl_rows)
    books_total = _tagging_b2c_total(books_rows, include_invoices=True)
    return _http_success(
        {
            "b2cs": {"gstr1": b2cs_rows, "gstr1Total": gstr_b2cs_total},
            "b2cl": {"gstr1": b2cl_rows, "gstr1Total": gstr_b2cl_total},
            "books": {"aggregated": books_rows, "total": books_total},
            "variance": {
                "taxable": (gstr_b2cs_total["taxable"] + gstr_b2cl_total["taxable"]) - books_total["taxable"],
                "tax": (gstr_b2cs_total["tax"] + gstr_b2cl_total["tax"]) - books_total["tax"],
            },
        }
    )


def _tagging_b2c_empty_bucket(raw_pos: Any, *, tagged: bool = False) -> dict[str, Any]:
    pos = raw_pos or ""
    pos_label = _recon_gst_state_text(pos)
    bucket: dict[str, Any] = {
        "pos": pos,
        "pos_label": pos_label,
        "match_by": pos_label,
        "gstr1_taxable": 0.0,
        "gstr1_igst": 0.0,
        "gstr1_cgst": 0.0,
        "gstr1_sgst": 0.0,
        "gstr1_cess": 0.0,
        "gstr1_count": 0,
        "books_taxable": 0.0,
        "books_igst": 0.0,
        "books_cgst": 0.0,
        "books_sgst": 0.0,
        "books_cess": 0.0,
        "books_count": 0,
        "gstr1_transactions": [],
        "books_transactions": [],
    }
    if tagged:
        bucket.update(
            {
                "tagged_pairs": [],
                "gstr1_seen_ids": set(),
                "books_seen_ids": set(),
            }
        )
    return bucket


def _tagging_b2c_bucket(buckets: dict[str, dict[str, Any]], raw_pos: Any, *, tagged: bool = False) -> dict[str, Any]:
    key = _recon_gst_place_key(raw_pos)
    if key not in buckets:
        buckets[key] = _tagging_b2c_empty_bucket(raw_pos, tagged=tagged)
    return buckets[key]


def _tagging_b2c_add_aggregate(bucket: dict[str, Any], row: dict[str, Any], prefix: str) -> None:
    bucket[f"{prefix}_taxable"] += _recon_amount(row.get(f"{prefix}_taxable"))
    for field in ("igst", "cgst", "sgst", "cess"):
        bucket[f"{prefix}_{field}"] += _recon_amount(row.get(f"{prefix}_{field}"))
    bucket[f"{prefix}_count"] += int(row.get("invoice_count") or 0)


def _tagging_b2c_add_diff_fields(record: dict[str, Any], *, strict_tax_match: bool) -> dict[str, Any]:
    record["diff_taxable"] = record["gstr1_taxable"] - record["books_taxable"]
    record["diff_igst"] = record["gstr1_igst"] - record["books_igst"]
    record["diff_cgst"] = record["gstr1_cgst"] - record["books_cgst"]
    record["diff_sgst"] = record["gstr1_sgst"] - record["books_sgst"]
    record["diff_cess"] = record["gstr1_cess"] - record["books_cess"]
    record["diff_total"] = (
        record["gstr1_taxable"]
        + record["gstr1_igst"]
        + record["gstr1_cgst"]
        + record["gstr1_sgst"]
        + record["gstr1_cess"]
        - record["books_taxable"]
        - record["books_igst"]
        - record["books_cgst"]
        - record["books_sgst"]
        - record["books_cess"]
    )
    if strict_tax_match:
        matched = all(
            abs(record[f"diff_{field}"]) < 1
            for field in ("taxable", "igst", "cgst", "sgst", "cess")
        )
    else:
        matched = abs(record["diff_taxable"]) < 1
    record["status"] = "matched" if matched else "variance"
    return record


def _tagging_b2c_sorted_records(buckets: dict[str, dict[str, Any]], *, strict_tax_match: bool) -> list[dict[str, Any]]:
    records = [_tagging_b2c_add_diff_fields(bucket, strict_tax_match=strict_tax_match) for bucket in buckets.values()]
    return sorted(records, key=lambda item: str(item.get("pos_label") or item.get("pos") or ""))


def _tagging_b2c_detailed_response(
    db: Session,
    *,
    client_id: int,
    financial_year_id: int,
    period_scope: dict[str, Any],
    scope: GstinScope,
) -> dict[str, Any]:
    gstr_filters = [
        "g.client_id = :client_id",
        "g.financial_year_id = :financial_year_id",
        TAGGING_B2C_GSTR_CONDITION,
        "t.id IS NULL",
    ]
    gstr_params: dict[str, Any] = {"client_id": client_id, "financial_year_id": financial_year_id}
    _append_return_gstin_scope(gstr_filters, gstr_params, scope, alias="g")
    _recon_append_period_filters(gstr_filters, gstr_params, period_scope, alias="g", date_expr=TAGGING_B2C_GSTR_DATE_EXPR)
    gstr_aggregate_rows = [
        _sql_row_dict(row)
        for row in db.execute(
            text(
                f"""
                SELECT g.place_of_supply AS pos,
                       COALESCE(SUM(g.taxable_value), 0) AS gstr1_taxable,
                       COALESCE(SUM(g.igst), 0) AS gstr1_igst,
                       COALESCE(SUM(g.cgst), 0) AS gstr1_cgst,
                       COALESCE(SUM(g.sgst), 0) AS gstr1_sgst,
                       COALESCE(SUM(g.cess), 0) AS gstr1_cess,
                       COUNT(*)::int AS invoice_count
                  FROM gstr1_data g
                  LEFT JOIN gstr1_books_tags t
                    ON t.gstr1_id = g.id
                   AND t.client_id = g.client_id
                   AND t.financial_year_id = g.financial_year_id
                   AND COALESCE(t.is_confirmed, false) = true
                 WHERE {' AND '.join(gstr_filters)}
                 GROUP BY g.place_of_supply
                """
            ),
            gstr_params,
        ).mappings().all()
    ]

    books_filters = [
        "b.client_id = :client_id",
        "b.financial_year_id = :financial_year_id",
        TAGGING_BOOKS_SALES_B2C_CONDITION.format(alias="b"),
        TAGGING_BOOKS_SALES_NOT_IGNORED_CONDITION.format(alias="b"),
        "t.id IS NULL",
    ]
    books_params: dict[str, Any] = {"client_id": client_id, "financial_year_id": financial_year_id}
    _append_return_gstin_scope(books_filters, books_params, scope, alias="b")
    _recon_append_period_filters(books_filters, books_params, period_scope, alias="b", date_expr=TAGGING_B2C_BOOKS_DATE_EXPR)
    books_aggregate_rows = [
        _sql_row_dict(row)
        for row in db.execute(
            text(
                f"""
                SELECT b.place_of_supply AS pos,
                       COALESCE(SUM(b.taxable_value), 0) AS books_taxable,
                       COALESCE(SUM(b.igst), 0) AS books_igst,
                       COALESCE(SUM(b.cgst), 0) AS books_cgst,
                       COALESCE(SUM(b.sgst), 0) AS books_sgst,
                       COALESCE(SUM(b.cess), 0) AS books_cess,
                       COUNT(*)::int AS invoice_count
                  FROM books_sales b
                  LEFT JOIN gstr1_books_tags t
                    ON t.books_sales_id = b.id
                   AND t.client_id = b.client_id
                   AND t.financial_year_id = b.financial_year_id
                   AND COALESCE(t.is_confirmed, false) = true
                 WHERE {' AND '.join(books_filters)}
                 GROUP BY b.place_of_supply
                """
            ),
            books_params,
        ).mappings().all()
    ]

    gstr_transaction_rows = [
        _sql_row_dict(row)
        for row in db.execute(
            text(
                f"""
                SELECT g.id,
                       g.invoice_type,
                       g.return_period,
                       g.invoice_number,
                       g.invoice_date,
                       g.receiver_name,
                       g.receiver_gstin,
                       g.place_of_supply,
                       g.taxable_value,
                       g.igst,
                       g.cgst,
                       g.sgst,
                       g.cess,
                       g.invoice_value,
                       g.rate
                  FROM gstr1_data g
                  LEFT JOIN gstr1_books_tags t
                    ON t.gstr1_id = g.id
                   AND t.client_id = g.client_id
                   AND t.financial_year_id = g.financial_year_id
                   AND COALESCE(t.is_confirmed, false) = true
                 WHERE {' AND '.join(gstr_filters)}
                 ORDER BY g.invoice_date DESC NULLS LAST, g.id DESC
                """
            ),
            gstr_params,
        ).mappings().all()
    ]

    books_transaction_rows = [
        _sql_row_dict(row)
        for row in db.execute(
            text(
                f"""
                SELECT b.id,
                       b.invoice_type,
                       b.return_period,
                       b.invoice_number,
                       b.invoice_date,
                       b.book_date,
                       b.customer_name,
                       b.customer_gstin,
                       b.place_of_supply,
                       b.taxable_value,
                       b.igst,
                       b.cgst,
                       b.sgst,
                       b.cess,
                       b.invoice_value,
                       b.rate
                  FROM books_sales b
                  LEFT JOIN gstr1_books_tags t
                    ON t.books_sales_id = b.id
                   AND t.client_id = b.client_id
                   AND t.financial_year_id = b.financial_year_id
                   AND COALESCE(t.is_confirmed, false) = true
                 WHERE {' AND '.join(books_filters)}
                 ORDER BY COALESCE(b.book_date, b.invoice_date) DESC NULLS LAST, b.id DESC
                """
            ),
            books_params,
        ).mappings().all()
    ]

    buckets: dict[str, dict[str, Any]] = {}
    for row in gstr_aggregate_rows:
        _tagging_b2c_add_aggregate(_tagging_b2c_bucket(buckets, row.get("pos")), row, "gstr1")
    for row in books_aggregate_rows:
        _tagging_b2c_add_aggregate(_tagging_b2c_bucket(buckets, row.get("pos")), row, "books")
    for row in gstr_transaction_rows:
        bucket = _tagging_b2c_bucket(buckets, row.get("place_of_supply"))
        record = dict(row)
        record["match_by"] = _recon_gst_state_text(row.get("place_of_supply"))
        bucket["gstr1_transactions"].append(record)
    for row in books_transaction_rows:
        bucket = _tagging_b2c_bucket(buckets, row.get("place_of_supply"))
        record = dict(row)
        record["match_by"] = _recon_gst_state_text(row.get("place_of_supply"))
        bucket["books_transactions"].append(record)

    return _http_success({"records": _tagging_b2c_sorted_records(buckets, strict_tax_match=False)})


def _tagging_b2c_gstr_transaction(row: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": row.get("gstr1_id"),
        "tag_id": row.get("tag_id"),
        "invoice_type": row.get("gstr1_invoice_type"),
        "return_period": row.get("gstr1_return_period"),
        "invoice_number": row.get("gstr1_invoice_number"),
        "invoice_date": row.get("gstr1_invoice_date"),
        "receiver_name": row.get("gstr1_receiver_name"),
        "receiver_gstin": row.get("gstr1_receiver_gstin"),
        "place_of_supply": row.get("gstr1_place_of_supply"),
        "match_by": _recon_gst_state_text(row.get("gstr1_place_of_supply")),
        "taxable_value": row.get("gstr1_taxable_value"),
        "igst": row.get("gstr1_igst"),
        "cgst": row.get("gstr1_cgst"),
        "sgst": row.get("gstr1_sgst"),
        "cess": row.get("gstr1_cess"),
        "invoice_value": row.get("gstr1_invoice_value"),
        "rate": row.get("gstr1_rate"),
    }


def _tagging_b2c_books_transaction(row: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": row.get("books_sales_id"),
        "tag_id": row.get("tag_id"),
        "invoice_type": row.get("books_invoice_type"),
        "return_period": row.get("books_return_period"),
        "invoice_number": row.get("books_invoice_number"),
        "invoice_date": row.get("books_invoice_date"),
        "book_date": row.get("books_book_date"),
        "customer_name": row.get("books_customer_name"),
        "customer_gstin": row.get("books_customer_gstin"),
        "place_of_supply": row.get("books_place_of_supply"),
        "match_by": _recon_gst_state_text(row.get("books_place_of_supply")),
        "taxable_value": row.get("books_taxable_value"),
        "igst": row.get("books_igst"),
        "cgst": row.get("books_cgst"),
        "sgst": row.get("books_sgst"),
        "cess": row.get("books_cess"),
        "invoice_value": row.get("books_invoice_value"),
        "rate": row.get("books_rate"),
    }


def _tagging_b2c_tagged_response(
    db: Session,
    *,
    client_id: int,
    financial_year_id: int,
    period_scope: dict[str, Any],
    scope: GstinScope,
) -> dict[str, Any]:
    filters = [
        "t.client_id = :client_id",
        "t.financial_year_id = :financial_year_id",
        "COALESCE(t.is_confirmed, false) = true",
        TAGGING_B2C_TAGGED_CONDITION,
    ]
    params: dict[str, Any] = {"client_id": client_id, "financial_year_id": financial_year_id}
    _append_return_gstin_scope(filters, params, scope, alias="g")
    _append_return_gstin_scope(filters, params, scope, alias="b")
    _recon_append_period_filters(filters, params, period_scope, alias="g", date_expr=TAGGING_B2C_GSTR_DATE_EXPR)
    rows = [
        _sql_row_dict(row)
        for row in db.execute(
            text(
                f"""
                SELECT t.id AS tag_id,
                       t.match_type,
                       t.match_score,
                       t.match_fields,
                       t.tagged_at,
                       t.notes,
                       g.id AS gstr1_id,
                       g.invoice_type AS gstr1_invoice_type,
                       g.return_period AS gstr1_return_period,
                       g.invoice_number AS gstr1_invoice_number,
                       g.invoice_date AS gstr1_invoice_date,
                       g.receiver_name AS gstr1_receiver_name,
                       g.receiver_gstin AS gstr1_receiver_gstin,
                       g.place_of_supply AS gstr1_place_of_supply,
                       g.taxable_value AS gstr1_taxable_value,
                       g.igst AS gstr1_igst,
                       g.cgst AS gstr1_cgst,
                       g.sgst AS gstr1_sgst,
                       g.cess AS gstr1_cess,
                       g.invoice_value AS gstr1_invoice_value,
                       g.rate AS gstr1_rate,
                       b.id AS books_sales_id,
                       b.invoice_type AS books_invoice_type,
                       b.return_period AS books_return_period,
                       b.invoice_number AS books_invoice_number,
                       b.invoice_date AS books_invoice_date,
                       b.book_date AS books_book_date,
                       b.customer_name AS books_customer_name,
                       b.customer_gstin AS books_customer_gstin,
                       b.place_of_supply AS books_place_of_supply,
                       b.taxable_value AS books_taxable_value,
                       b.igst AS books_igst,
                       b.cgst AS books_cgst,
                       b.sgst AS books_sgst,
                       b.cess AS books_cess,
                       b.invoice_value AS books_invoice_value,
                       b.rate AS books_rate
                  FROM gstr1_books_tags t
                  JOIN gstr1_data g ON t.gstr1_id = g.id
                  JOIN books_sales b ON t.books_sales_id = b.id
                 WHERE {' AND '.join(filters)}
                 ORDER BY COALESCE(g.invoice_date, b.book_date, b.invoice_date) DESC NULLS LAST, t.id DESC
                """
            ),
            params,
        ).mappings().all()
    ]

    buckets: dict[str, dict[str, Any]] = {}
    for row in rows:
        raw_pos = row.get("gstr1_place_of_supply") or row.get("books_place_of_supply") or ""
        bucket = _tagging_b2c_bucket(buckets, raw_pos, tagged=True)
        gstr1_transaction = _tagging_b2c_gstr_transaction(row)
        books_transaction = _tagging_b2c_books_transaction(row)

        gstr1_id = row.get("gstr1_id")
        if gstr1_id not in bucket["gstr1_seen_ids"]:
            bucket["gstr1_seen_ids"].add(gstr1_id)
            bucket["gstr1_taxable"] += _recon_amount(row.get("gstr1_taxable_value"))
            bucket["gstr1_igst"] += _recon_amount(row.get("gstr1_igst"))
            bucket["gstr1_cgst"] += _recon_amount(row.get("gstr1_cgst"))
            bucket["gstr1_sgst"] += _recon_amount(row.get("gstr1_sgst"))
            bucket["gstr1_cess"] += _recon_amount(row.get("gstr1_cess"))
            bucket["gstr1_count"] += 1
            bucket["gstr1_transactions"].append(gstr1_transaction)

        books_id = row.get("books_sales_id")
        if books_id not in bucket["books_seen_ids"]:
            bucket["books_seen_ids"].add(books_id)
            bucket["books_taxable"] += _recon_amount(row.get("books_taxable_value"))
            bucket["books_igst"] += _recon_amount(row.get("books_igst"))
            bucket["books_cgst"] += _recon_amount(row.get("books_cgst"))
            bucket["books_sgst"] += _recon_amount(row.get("books_sgst"))
            bucket["books_cess"] += _recon_amount(row.get("books_cess"))
            bucket["books_count"] += 1
            bucket["books_transactions"].append(books_transaction)

        bucket["tagged_pairs"].append(
            {
                "tag_id": row.get("tag_id"),
                "match_type": row.get("match_type"),
                "match_score": row.get("match_score"),
                "match_fields": row.get("match_fields"),
                "tagged_at": row.get("tagged_at"),
                "notes": row.get("notes"),
                "match_by": bucket["pos_label"],
                "gstr1": gstr1_transaction,
                "books": books_transaction,
            }
        )

    records: list[dict[str, Any]] = []
    for bucket in buckets.values():
        record = {key: value for key, value in bucket.items() if key not in {"gstr1_seen_ids", "books_seen_ids"}}
        record["tagged_count"] = len(record["tagged_pairs"])
        records.append(_tagging_b2c_add_diff_fields(record, strict_tax_match=True))
    records.sort(key=lambda item: str(item.get("pos_label") or item.get("pos") or ""))
    return _http_success({"records": records})


def _reports_context_from_query(
    db: Session,
    request: Request,
    user: LocalAuthUser,
    *,
    client_id: int,
) -> tuple[int, GstinScope, dict[str, Any]]:
    return _tagging_context_from_query(db, request, user, client_id=client_id)


def _reports_normalized_invoice_sql(column: str) -> str:
    return REPORTS_NORMALIZED_INVOICE_EXPR.format(column=column)


def _reports_normalized_gstin_sql(column: str) -> str:
    return REPORTS_NORMALIZED_GSTIN_EXPR.format(column=column)


def _reports_period_date_expr(alias: str) -> str:
    return REPORTS_PERIOD_DATE_EXPR.format(alias=alias)


def _reports_append_period_scope(filters: list[str], params: dict[str, Any], period_scope: dict[str, Any], *, alias: str) -> None:
    _recon_append_period_filters(
        filters,
        params,
        period_scope,
        alias=alias,
        date_expr=_reports_period_date_expr(alias),
    )


def _reports_rows(db: Session, sql: str, params: dict[str, Any]) -> list[dict[str, Any]]:
    return [_sql_row_dict(row) for row in db.execute(text(sql), params).mappings().all()]


def _reports_map_by_period(rows: list[dict[str, Any]]) -> dict[Any, dict[str, Any]]:
    by_period: dict[Any, dict[str, Any]] = {}
    for row in rows:
        by_period[row.get("return_period")] = row
    return by_period


def _reports_report_type(request: Request) -> str | None:
    report_type = str(request.query_params.get("type") or "").strip().lower()
    return report_type or None


def _reports_missing_source(request: Request) -> str | None:
    source = str(request.query_params.get("source") or "").strip().lower()
    return source or None


def _reports_gstin_id_scope_sql(alias: str, scope: GstinScope) -> str:
    if scope.gstin_id:
        return f"AND {alias}.gstin_id = :gstin_id"
    if scope.requested:
        return "AND 1 = 0"
    return ""


def _reports_reconciliation_summary_response(
    db: Session,
    *,
    client_id: int,
    financial_year_id: int,
    period_scope: dict[str, Any],
    scope: GstinScope,
) -> dict[str, Any]:
    period_params: dict[str, Any] = {"client_id": client_id, "financial_year_id": financial_year_id}
    gstr1_period_filters = ["g.client_id = :client_id", "g.financial_year_id = :financial_year_id"]
    gstr2b_period_filters = ["p.client_id = :client_id", "p.financial_year_id = :financial_year_id"]
    _append_return_gstin_scope(gstr1_period_filters, period_params, scope, alias="g")
    _append_return_gstin_scope(gstr2b_period_filters, period_params, scope, alias="p")
    _reports_append_period_scope(gstr1_period_filters, period_params, period_scope, alias="g")
    _reports_append_period_scope(gstr2b_period_filters, period_params, period_scope, alias="p")
    periods = _reports_rows(
        db,
        f"""
        SELECT DISTINCT return_period
          FROM (
            SELECT g.return_period
              FROM gstr1_data g
             WHERE {' AND '.join(gstr1_period_filters)}
            UNION
            SELECT p.return_period
              FROM gstr2b_data p
             WHERE {' AND '.join(gstr2b_period_filters)}
          ) periods
         ORDER BY return_period
        """,
        period_params,
    )

    aggregate_params: dict[str, Any] = {"client_id": client_id, "financial_year_id": financial_year_id}
    gstr1_filters = ["g.client_id = :client_id", "g.financial_year_id = :financial_year_id"]
    books_sales_filters = ["b.client_id = :client_id", "b.financial_year_id = :financial_year_id"]
    gstr2b_filters = ["g.client_id = :client_id", "g.financial_year_id = :financial_year_id"]
    books_purchase_filters = ["b.client_id = :client_id", "b.financial_year_id = :financial_year_id"]
    gstr3b_filters = ["g.client_id = :client_id", "g.financial_year_id = :financial_year_id"]
    _append_return_gstin_scope(gstr1_filters, aggregate_params, scope, alias="g")
    _append_return_gstin_scope(books_sales_filters, aggregate_params, scope, alias="b")
    _append_return_gstin_scope(gstr2b_filters, aggregate_params, scope, alias="g")
    _append_return_gstin_scope(books_purchase_filters, aggregate_params, scope, alias="b")
    _append_return_gstin_text_scope(gstr3b_filters, aggregate_params, scope, alias="g")

    gstr1_map = _reports_map_by_period(
        _reports_rows(
            db,
            f"""
            SELECT g.return_period, COUNT(*)::int AS count, COALESCE(SUM(g.taxable_value), 0) AS total
              FROM gstr1_data g
             WHERE {' AND '.join(gstr1_filters)}
             GROUP BY g.return_period
            """,
            aggregate_params,
        )
    )
    books_sales_map = _reports_map_by_period(
        _reports_rows(
            db,
            f"""
            SELECT b.return_period, COUNT(*)::int AS count, COALESCE(SUM(b.taxable_value), 0) AS total
              FROM books_sales b
             WHERE {' AND '.join(books_sales_filters)}
             GROUP BY b.return_period
            """,
            aggregate_params,
        )
    )
    gstr2b_map = _reports_map_by_period(
        _reports_rows(
            db,
            f"""
            SELECT g.return_period,
                   COUNT(*)::int AS count,
                   COALESCE(SUM(g.taxable_value), 0) AS total,
                   COALESCE(SUM(CASE WHEN g.itc_availability IN ('Y', 'Yes', 'Available') THEN COALESCE(g.igst, 0) + COALESCE(g.cgst, 0) + COALESCE(g.sgst, 0) ELSE 0 END), 0) AS itc_available
              FROM gstr2b_data g
             WHERE {' AND '.join(gstr2b_filters)}
             GROUP BY g.return_period
            """,
            aggregate_params,
        )
    )
    books_purchases_map = _reports_map_by_period(
        _reports_rows(
            db,
            f"""
            SELECT b.return_period,
                   COUNT(*)::int AS count,
                   COALESCE(SUM(b.taxable_value), 0) AS total,
                   COALESCE(SUM(CASE WHEN COALESCE(b.itc_eligible, false) = true THEN COALESCE(b.igst, 0) + COALESCE(b.cgst, 0) + COALESCE(b.sgst, 0) ELSE 0 END), 0) AS itc_claimed
              FROM books_purchases b
             WHERE {' AND '.join(books_purchase_filters)}
             GROUP BY b.return_period
            """,
            aggregate_params,
        )
    )
    gstr3b_map = _reports_map_by_period(
        _reports_rows(
            db,
            f"SELECT g.* FROM gstr3b_data g WHERE {' AND '.join(gstr3b_filters)}",
            aggregate_params,
        )
    )

    summary_by_period: list[dict[str, Any]] = []
    for period in periods:
        return_period = period.get("return_period")
        gstr1 = gstr1_map.get(return_period) or {}
        books_sales = books_sales_map.get(return_period) or {}
        gstr2b = gstr2b_map.get(return_period) or {}
        books_purchases = books_purchases_map.get(return_period) or {}
        gstr1_total = _recon_amount(gstr1.get("total"))
        books_total = _recon_amount(books_sales.get("total"))
        summary_by_period.append(
            {
                "returnPeriod": return_period,
                "sales": {
                    "gstr1Count": int(gstr1.get("count") or 0),
                    "gstr1Total": gstr1_total,
                    "booksCount": int(books_sales.get("count") or 0),
                    "booksTotal": books_total,
                    "difference": gstr1_total - books_total,
                },
                "purchases": {
                    "gstr2bCount": int(gstr2b.get("count") or 0),
                    "gstr2bTotal": _recon_amount(gstr2b.get("total")),
                    "itcAvailable": _recon_amount(gstr2b.get("itc_available")),
                    "booksCount": int(books_purchases.get("count") or 0),
                    "booksTotal": _recon_amount(books_purchases.get("total")),
                    "itcClaimed": _recon_amount(books_purchases.get("itc_claimed")),
                },
                "gstr3b": gstr3b_map.get(return_period),
            }
        )

    totals = {
        "gstr1Total": sum(period["sales"]["gstr1Total"] for period in summary_by_period),
        "booksTotal": sum(period["sales"]["booksTotal"] for period in summary_by_period),
        "gstr2bTotal": sum(period["purchases"]["gstr2bTotal"] for period in summary_by_period),
        "purchasesTotal": sum(period["purchases"]["booksTotal"] for period in summary_by_period),
        "itcAvailable": sum(period["purchases"]["itcAvailable"] for period in summary_by_period),
        "itcClaimed": sum(period["purchases"]["itcClaimed"] for period in summary_by_period),
    }
    return {"data": {"periods": summary_by_period, "totals": totals}}


def _reports_matched_response(
    db: Session,
    *,
    client_id: int,
    financial_year_id: int,
    period_scope: dict[str, Any],
    scope: GstinScope,
    report_type: str | None,
) -> dict[str, Any]:
    rows: list[dict[str, Any]] = []
    if report_type in {None, "sales"}:
        params: dict[str, Any] = {"client_id": client_id, "financial_year_id": financial_year_id}
        filters = [
            "g.client_id = :client_id",
            "g.financial_year_id = :financial_year_id",
            "b.client_id = g.client_id",
            "b.financial_year_id = g.financial_year_id",
            f"{_reports_normalized_invoice_sql('g.invoice_number')} = {_reports_normalized_invoice_sql('b.invoice_number')}",
            "ABS(COALESCE(g.taxable_value, 0) - COALESCE(b.taxable_value, 0)) <= 1",
        ]
        _append_return_gstin_scope(filters, params, scope, alias="g")
        _append_return_gstin_scope(filters, params, scope, alias="b")
        _reports_append_period_scope(filters, params, period_scope, alias="g")
        rows.extend(
            _reports_rows(
                db,
                f"""
                SELECT g.invoice_number,
                       g.invoice_date,
                       g.receiver_gstin,
                       g.taxable_value,
                       g.igst,
                       g.cgst,
                       g.sgst,
                       g.return_period,
                       'sales' AS type
                  FROM gstr1_data g
                  JOIN books_sales b ON {' AND '.join(filters[2:6])}
                 WHERE {' AND '.join(filters[:2] + filters[6:])}
                """,
                params,
            )
        )

    if report_type in {None, "purchases"}:
        params = {"client_id": client_id, "financial_year_id": financial_year_id}
        filters = [
            "g.client_id = :client_id",
            "g.financial_year_id = :financial_year_id",
            "b.client_id = g.client_id",
            "b.financial_year_id = g.financial_year_id",
            f"{_reports_normalized_gstin_sql('g.supplier_gstin')} = {_reports_normalized_gstin_sql('b.supplier_gstin')}",
            f"{_reports_normalized_invoice_sql('g.invoice_number')} = {_reports_normalized_invoice_sql('b.invoice_number')}",
            "ABS(COALESCE(g.taxable_value, 0) - COALESCE(b.taxable_value, 0)) <= 1",
        ]
        _append_return_gstin_scope(filters, params, scope, alias="g")
        _append_return_gstin_scope(filters, params, scope, alias="b")
        _reports_append_period_scope(filters, params, period_scope, alias="g")
        rows.extend(
            _reports_rows(
                db,
                f"""
                SELECT g.supplier_gstin,
                       g.invoice_number,
                       g.invoice_date,
                       g.taxable_value,
                       g.igst,
                       g.cgst,
                       g.sgst,
                       g.itc_availability,
                       g.return_period,
                       'purchases' AS type
                  FROM gstr2b_data g
                  JOIN books_purchases b ON {' AND '.join(filters[2:7])}
                 WHERE {' AND '.join(filters[:2] + filters[7:])}
                """,
                params,
            )
        )

    return {"data": rows, "count": len(rows)}


def _reports_mismatched_response(
    db: Session,
    *,
    client_id: int,
    financial_year_id: int,
    period_scope: dict[str, Any],
    scope: GstinScope,
    report_type: str | None,
) -> dict[str, Any]:
    rows: list[dict[str, Any]] = []
    if report_type in {None, "sales"}:
        params: dict[str, Any] = {"client_id": client_id, "financial_year_id": financial_year_id}
        filters = [
            "g.client_id = :client_id",
            "g.financial_year_id = :financial_year_id",
            "b.client_id = g.client_id",
            "b.financial_year_id = g.financial_year_id",
            f"{_reports_normalized_invoice_sql('g.invoice_number')} = {_reports_normalized_invoice_sql('b.invoice_number')}",
            """(
                ABS(COALESCE(g.taxable_value, 0) - COALESCE(b.taxable_value, 0)) > 1
                OR ABS(COALESCE(g.igst, 0) - COALESCE(b.igst, 0)) > 1
                OR ABS(COALESCE(g.cgst, 0) - COALESCE(b.cgst, 0)) > 1
                OR ABS(COALESCE(g.sgst, 0) - COALESCE(b.sgst, 0)) > 1
            )""",
        ]
        _append_return_gstin_scope(filters, params, scope, alias="g")
        _append_return_gstin_scope(filters, params, scope, alias="b")
        _reports_append_period_scope(filters, params, period_scope, alias="g")
        rows.extend(
            _reports_rows(
                db,
                f"""
                SELECT g.invoice_number,
                       g.invoice_date,
                       g.receiver_gstin,
                       g.taxable_value AS gstr1_taxable,
                       b.taxable_value AS books_taxable,
                       g.igst AS gstr1_igst,
                       b.igst AS books_igst,
                       g.cgst AS gstr1_cgst,
                       b.cgst AS books_cgst,
                       g.sgst AS gstr1_sgst,
                       b.sgst AS books_sgst,
                       g.return_period,
                       'sales' AS type
                  FROM gstr1_data g
                  JOIN books_sales b ON {' AND '.join(filters[2:5])}
                 WHERE {' AND '.join(filters[:2] + filters[5:])}
                """,
                params,
            )
        )

    if report_type in {None, "purchases"}:
        params = {"client_id": client_id, "financial_year_id": financial_year_id}
        filters = [
            "g.client_id = :client_id",
            "g.financial_year_id = :financial_year_id",
            "b.client_id = g.client_id",
            "b.financial_year_id = g.financial_year_id",
            f"{_reports_normalized_gstin_sql('g.supplier_gstin')} = {_reports_normalized_gstin_sql('b.supplier_gstin')}",
            f"{_reports_normalized_invoice_sql('g.invoice_number')} = {_reports_normalized_invoice_sql('b.invoice_number')}",
            """(
                ABS(COALESCE(g.taxable_value, 0) - COALESCE(b.taxable_value, 0)) > 1
                OR ABS(COALESCE(g.igst, 0) - COALESCE(b.igst, 0)) > 1
                OR ABS(COALESCE(g.cgst, 0) - COALESCE(b.cgst, 0)) > 1
                OR ABS(COALESCE(g.sgst, 0) - COALESCE(b.sgst, 0)) > 1
            )""",
        ]
        _append_return_gstin_scope(filters, params, scope, alias="g")
        _append_return_gstin_scope(filters, params, scope, alias="b")
        _reports_append_period_scope(filters, params, period_scope, alias="g")
        rows.extend(
            _reports_rows(
                db,
                f"""
                SELECT g.supplier_gstin,
                       g.invoice_number,
                       g.invoice_date,
                       g.taxable_value AS gstr2b_taxable,
                       b.taxable_value AS books_taxable,
                       g.igst AS gstr2b_igst,
                       b.igst AS books_igst,
                       g.cgst AS gstr2b_cgst,
                       b.cgst AS books_cgst,
                       g.sgst AS gstr2b_sgst,
                       b.sgst AS books_sgst,
                       g.itc_availability,
                       b.itc_eligible,
                       g.return_period,
                       'purchases' AS type
                  FROM gstr2b_data g
                  JOIN books_purchases b ON {' AND '.join(filters[2:6])}
                 WHERE {' AND '.join(filters[:2] + filters[6:])}
                """,
                params,
            )
        )

    return {"data": rows, "count": len(rows)}


def _reports_missing_response(
    db: Session,
    *,
    client_id: int,
    financial_year_id: int,
    period_scope: dict[str, Any],
    scope: GstinScope,
    report_type: str | None,
    source: str | None,
) -> dict[str, Any]:
    rows: list[dict[str, Any]] = []
    if report_type in {None, "sales"}:
        if source in {None, "gstr1"}:
            params: dict[str, Any] = {"client_id": client_id, "financial_year_id": financial_year_id}
            filters = ["b.client_id = :client_id", "b.financial_year_id = :financial_year_id"]
            _append_return_gstin_scope(filters, params, scope, alias="b")
            _reports_append_period_scope(filters, params, period_scope, alias="b")
            rows.extend(
                _reports_rows(
                    db,
                    f"""
                    SELECT b.invoice_number,
                           COALESCE(b.book_date, b.invoice_date) AS invoice_date,
                           b.customer_gstin,
                           b.customer_name,
                           b.taxable_value,
                           b.igst,
                           b.cgst,
                           b.sgst,
                           b.return_period,
                           'sales' AS type,
                           'missing_in_gstr1' AS issue
                      FROM books_sales b
                     WHERE {' AND '.join(filters)}
                       AND NOT EXISTS (
                            SELECT 1
                              FROM gstr1_data g
                             WHERE g.client_id = b.client_id
                               AND g.financial_year_id = b.financial_year_id
                               {_reports_gstin_id_scope_sql('g', scope)}
                               AND {_reports_normalized_invoice_sql('g.invoice_number')} = {_reports_normalized_invoice_sql('b.invoice_number')}
                       )
                    """,
                    params,
                )
            )
        if source in {None, "books"}:
            params = {"client_id": client_id, "financial_year_id": financial_year_id}
            filters = ["g.client_id = :client_id", "g.financial_year_id = :financial_year_id"]
            _append_return_gstin_scope(filters, params, scope, alias="g")
            _reports_append_period_scope(filters, params, period_scope, alias="g")
            rows.extend(
                _reports_rows(
                    db,
                    f"""
                    SELECT g.invoice_number,
                           g.invoice_date,
                           g.receiver_gstin,
                           g.taxable_value,
                           g.igst,
                           g.cgst,
                           g.sgst,
                           g.return_period,
                           g.invoice_type,
                           'sales' AS type,
                           'missing_in_books' AS issue
                      FROM gstr1_data g
                     WHERE {' AND '.join(filters)}
                       AND NOT EXISTS (
                            SELECT 1
                              FROM books_sales b
                             WHERE b.client_id = g.client_id
                               AND b.financial_year_id = g.financial_year_id
                               {_reports_gstin_id_scope_sql('b', scope)}
                               AND {_reports_normalized_invoice_sql('b.invoice_number')} = {_reports_normalized_invoice_sql('g.invoice_number')}
                       )
                    """,
                    params,
                )
            )

    if report_type in {None, "purchases"}:
        if source in {None, "gstr2b"}:
            params = {"client_id": client_id, "financial_year_id": financial_year_id}
            filters = ["b.client_id = :client_id", "b.financial_year_id = :financial_year_id"]
            _append_return_gstin_scope(filters, params, scope, alias="b")
            _reports_append_period_scope(filters, params, period_scope, alias="b")
            rows.extend(
                _reports_rows(
                    db,
                    f"""
                    SELECT b.invoice_number,
                           COALESCE(b.book_voucher_date, b.invoice_date) AS invoice_date,
                           b.supplier_gstin,
                           b.supplier_name,
                           b.taxable_value,
                           b.igst,
                           b.cgst,
                           b.sgst,
                           b.itc_eligible,
                           b.return_period,
                           'purchases' AS type,
                           'missing_in_gstr2b' AS issue
                      FROM books_purchases b
                     WHERE {' AND '.join(filters)}
                       AND NOT EXISTS (
                            SELECT 1
                              FROM gstr2b_data g
                             WHERE g.client_id = b.client_id
                               AND g.financial_year_id = b.financial_year_id
                               {_reports_gstin_id_scope_sql('g', scope)}
                               AND {_reports_normalized_gstin_sql('g.supplier_gstin')} = {_reports_normalized_gstin_sql('b.supplier_gstin')}
                               AND {_reports_normalized_invoice_sql('g.invoice_number')} = {_reports_normalized_invoice_sql('b.invoice_number')}
                       )
                    """,
                    params,
                )
            )
        if source in {None, "books"}:
            params = {"client_id": client_id, "financial_year_id": financial_year_id}
            filters = ["g.client_id = :client_id", "g.financial_year_id = :financial_year_id"]
            _append_return_gstin_scope(filters, params, scope, alias="g")
            _reports_append_period_scope(filters, params, period_scope, alias="g")
            rows.extend(
                _reports_rows(
                    db,
                    f"""
                    SELECT g.invoice_number,
                           g.invoice_date,
                           g.supplier_gstin,
                           g.taxable_value,
                           g.igst,
                           g.cgst,
                           g.sgst,
                           g.itc_availability,
                           g.return_period,
                           'purchases' AS type,
                           'missing_in_books' AS issue
                      FROM gstr2b_data g
                     WHERE {' AND '.join(filters)}
                       AND NOT EXISTS (
                            SELECT 1
                              FROM books_purchases b
                             WHERE b.client_id = g.client_id
                               AND b.financial_year_id = g.financial_year_id
                               {_reports_gstin_id_scope_sql('b', scope)}
                               AND {_reports_normalized_gstin_sql('b.supplier_gstin')} = {_reports_normalized_gstin_sql('g.supplier_gstin')}
                               AND {_reports_normalized_invoice_sql('b.invoice_number')} = {_reports_normalized_invoice_sql('g.invoice_number')}
                       )
                    """,
                    params,
                )
            )

    return {"data": rows, "count": len(rows)}


def _tagging_ignore_books_sales(
    db: Session,
    request: Request,
    user: LocalAuthUser,
    payload: dict[str, Any],
) -> dict[str, Any]:
    client_id, financial_year_id, _ = _tagging_context_from_payload(db, request, user, payload)
    ids = _tagging_clean_id_list(payload.get("booksSalesIds") or payload.get("books_sales_ids"))
    remarks = _clean_text(payload.get("remarks"))
    if not ids:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Select at least one Books Sales B2C row to ignore.")
    if not remarks:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Remarks are required for ignoring Books Sales B2C rows.")
    params: dict[str, Any] = {
        "client_id": client_id,
        "financial_year_id": financial_year_id,
        "remarks": remarks,
        "user_id": _tagging_user_id(user),
    }
    id_filter = _tagging_id_predicate("b.id", ids, params, "books_sales_id")
    rows = db.execute(
        text(
            f"""
            UPDATE books_sales b
               SET is_ignored = true,
                   ignore_reason = :remarks,
                   ignored_by = :user_id,
                   ignored_at = CURRENT_TIMESTAMP
             WHERE b.client_id = :client_id
               AND b.financial_year_id = :financial_year_id
               AND {id_filter}
               AND {TAGGING_BOOKS_SALES_B2C_CONDITION.format(alias='b')}
             RETURNING b.id, b.invoice_number
            """
        ),
        params,
    ).mappings().all()
    db.commit()
    records = [_sql_row_dict(row) for row in rows]
    return {
        "success": True,
        "message": f"Ignored {len(records)} Books Sales B2C row(s).",
        "data": {"ignoredCount": len(records), "records": records},
    }


def _recon_gstr3b_aggregate_rows(rows: list[dict[str, Any]]) -> dict[str, Any] | None:
    if not rows:
        return None
    if len(rows) == 1:
        return dict(rows[0])
    aggregate = dict(rows[0])
    for field in RECON_GSTR3B_SUM_FIELDS:
        aggregate[field] = sum(_recon_float(row.get(field)) for row in rows)
    aggregate["return_period"] = None
    return aggregate


def _recon_gstr1_credit_note_type(invoice_type: Any) -> bool:
    normalized = str(invoice_type or "").strip().upper()
    return (
        normalized in {"CDNR", "CDNUR", "CREDIT NOTE"}
        or "CDNR-C" in normalized
        or "CDNUR-C" in normalized
    ) and "CDNR-D" not in normalized and "CDNUR-D" not in normalized


def _recon_gstr1_totals(summary_rows: list[dict[str, Any]]) -> dict[str, float]:
    totals = {"taxableValue": 0.0, "igst": 0.0, "cgst": 0.0, "sgst": 0.0, "cess": 0.0}
    for row in summary_rows:
        multiplier = -1 if _recon_gstr1_credit_note_type(row.get("invoice_type")) else 1
        totals["taxableValue"] += multiplier * _recon_float(row.get("taxable_value"))
        totals["igst"] += multiplier * _recon_float(row.get("igst"))
        totals["cgst"] += multiplier * _recon_float(row.get("cgst"))
        totals["sgst"] += multiplier * _recon_float(row.get("sgst"))
        totals["cess"] += multiplier * _recon_float(row.get("cess"))
    return totals


def _recon_itc_available(value: Any) -> bool:
    normalized = " ".join(str(value or "").strip().lower().replace("_", " ").replace("-", " ").split())
    if not normalized:
        return False
    if normalized in {"n", "no", "not available", "not avail", "unavailable", "false", "ineligible"}:
        return False
    if normalized.startswith("not ") or normalized.startswith("non ") or normalized.startswith("unavail"):
        return False
    return normalized in {"y", "yes", "available", "avail", "true", "eligible"} or "avail" in normalized


def _recon_credit_note(value: Any) -> bool:
    normalized = str(value or "").strip().upper()
    return normalized in {"C", "CN"} or "CREDIT" in normalized


def _recon_gstr2b_totals(summary_rows: list[dict[str, Any]]) -> dict[str, dict[str, float]]:
    totals = {
        "itcAvailable": {"igst": 0.0, "cgst": 0.0, "sgst": 0.0, "cess": 0.0},
        "itcNotAvailable": {"igst": 0.0, "cgst": 0.0, "sgst": 0.0, "cess": 0.0},
    }
    for row in summary_rows:
        bucket = "itcAvailable" if _recon_itc_available(row.get("itc_availability")) else "itcNotAvailable"
        multiplier = -1 if _recon_credit_note(row.get("note_type")) else 1
        for field in ("igst", "cgst", "sgst", "cess"):
            totals[bucket][field] += multiplier * _recon_float(row.get(field))
    return totals


def _recon_resolved_itc(base: Any, net: Any, reversed_value: Any, ineligible: Any, paid_itc: Any) -> float:
    base_number = _recon_float(base)
    net_number = _recon_float(net)
    reversed_number = _recon_float(reversed_value)
    ineligible_number = _recon_float(ineligible)
    paid_itc_number = _recon_float(paid_itc)
    if net_number > 0:
        return net_number
    if base_number > 0:
        return base_number - reversed_number - ineligible_number
    return paid_itc_number if paid_itc_number > 0 else 0.0


def _recon_comparison(field: str, left_label: str, left_value: float, right_label: str, right_value: float) -> dict[str, Any]:
    difference = left_value - right_value
    return {
        "field": field,
        left_label: left_value,
        right_label: right_value,
        "difference": difference,
        "status": "match" if abs(difference) < 1 else "mismatch",
    }


def _recon_gstr3b_comparison_payload(
    *,
    gstr3b: dict[str, Any] | None,
    gstr1_totals: dict[str, float],
    gstr2b_totals: dict[str, dict[str, float]],
) -> dict[str, Any]:
    reconciliation: dict[str, Any] = {
        "gstr3bExists": bool(gstr3b),
        "outwardSupplies": {"title": "Table 3.1 - Outward Supplies", "comparisons": []},
        "itcClaimed": {"title": "Table 4 - ITC Claimed", "comparisons": []},
        "taxLiability": {"title": "Table 6.1 - Tax Liability", "comparisons": []},
    }
    if not gstr3b:
        return reconciliation

    gstr3b_outward = {
        "igst": _recon_float(gstr3b.get("outward_taxable_igst")),
        "cgst": _recon_float(gstr3b.get("outward_taxable_cgst")),
        "sgst": _recon_float(gstr3b.get("outward_taxable_sgst")),
        "cess": _recon_float(gstr3b.get("outward_taxable_cess")),
    }
    reconciliation["outwardSupplies"]["comparisons"] = [
        _recon_comparison("IGST", "gstr1", gstr1_totals["igst"], "gstr3b", gstr3b_outward["igst"]),
        _recon_comparison("CGST", "gstr1", gstr1_totals["cgst"], "gstr3b", gstr3b_outward["cgst"]),
        _recon_comparison("SGST/UTGST", "gstr1", gstr1_totals["sgst"], "gstr3b", gstr3b_outward["sgst"]),
    ]

    gstr3b_itc = {
        "igst": _recon_resolved_itc(
            gstr3b.get("itc_igst"),
            gstr3b.get("itc_net_igst"),
            _recon_float(gstr3b.get("itc_reversed_igst")) + _recon_float(gstr3b.get("itc_reversed_other_igst")),
            _recon_float(gstr3b.get("itc_ineligible_igst")) + _recon_float(gstr3b.get("itc_ineligible_other_igst")),
            gstr3b.get("tax_paid_itc_igst"),
        ),
        "cgst": _recon_resolved_itc(
            gstr3b.get("itc_cgst"),
            gstr3b.get("itc_net_cgst"),
            _recon_float(gstr3b.get("itc_reversed_cgst")) + _recon_float(gstr3b.get("itc_reversed_other_cgst")),
            _recon_float(gstr3b.get("itc_ineligible_cgst")) + _recon_float(gstr3b.get("itc_ineligible_other_cgst")),
            gstr3b.get("tax_paid_itc_cgst"),
        ),
        "sgst": _recon_resolved_itc(
            gstr3b.get("itc_sgst"),
            gstr3b.get("itc_net_sgst"),
            _recon_float(gstr3b.get("itc_reversed_sgst")) + _recon_float(gstr3b.get("itc_reversed_other_sgst")),
            _recon_float(gstr3b.get("itc_ineligible_sgst")) + _recon_float(gstr3b.get("itc_ineligible_other_sgst")),
            gstr3b.get("tax_paid_itc_sgst"),
        ),
        "cess": _recon_resolved_itc(
            gstr3b.get("itc_cess"),
            gstr3b.get("itc_net_cess"),
            _recon_float(gstr3b.get("itc_reversed_cess")) + _recon_float(gstr3b.get("itc_reversed_other_cess")),
            _recon_float(gstr3b.get("itc_ineligible_cess")) + _recon_float(gstr3b.get("itc_ineligible_other_cess")),
            gstr3b.get("tax_paid_itc_cess"),
        ),
    }
    available_itc = gstr2b_totals["itcAvailable"]
    reconciliation["itcClaimed"]["comparisons"] = [
        _recon_comparison("IGST", "gstr2b", available_itc["igst"], "gstr3b", gstr3b_itc["igst"]),
        _recon_comparison("CGST", "gstr2b", available_itc["cgst"], "gstr3b", gstr3b_itc["cgst"]),
        _recon_comparison("SGST/UTGST", "gstr2b", available_itc["sgst"], "gstr3b", gstr3b_itc["sgst"]),
    ]

    net_liability = {
        "igst": gstr3b_outward["igst"] - gstr3b_itc["igst"],
        "cgst": gstr3b_outward["cgst"] - gstr3b_itc["cgst"],
        "sgst": gstr3b_outward["sgst"] - gstr3b_itc["sgst"],
    }
    tax_paid = {
        "igst": _recon_float(gstr3b.get("tax_paid_cash_igst")) + _recon_float(gstr3b.get("tax_paid_itc_igst")),
        "cgst": _recon_float(gstr3b.get("tax_paid_cash_cgst")) + _recon_float(gstr3b.get("tax_paid_itc_cgst")),
        "sgst": _recon_float(gstr3b.get("tax_paid_cash_sgst")) + _recon_float(gstr3b.get("tax_paid_itc_sgst")),
    }
    reconciliation["taxLiability"]["comparisons"] = [
        {
            "field": "IGST Liability",
            "computed": max(net_liability["igst"], 0),
            "declared": _recon_float(gstr3b.get("tax_payable_igst")),
            "paid": tax_paid["igst"],
            "status": "match" if abs(max(net_liability["igst"], 0) - _recon_float(gstr3b.get("tax_payable_igst"))) < 1 else "mismatch",
        },
        {
            "field": "CGST Liability",
            "computed": max(net_liability["cgst"], 0),
            "declared": _recon_float(gstr3b.get("tax_payable_cgst")),
            "paid": tax_paid["cgst"],
            "status": "match" if abs(max(net_liability["cgst"], 0) - _recon_float(gstr3b.get("tax_payable_cgst"))) < 1 else "mismatch",
        },
        {
            "field": "SGST/UTGST Liability",
            "computed": max(net_liability["sgst"], 0),
            "declared": _recon_float(gstr3b.get("tax_payable_sgst")),
            "paid": tax_paid["sgst"],
            "status": "match" if abs(max(net_liability["sgst"], 0) - _recon_float(gstr3b.get("tax_payable_sgst"))) < 1 else "mismatch",
        },
    ]
    return reconciliation


def _recon_gstr3b_response(
    db: Session,
    *,
    client_id: int,
    financial_year_id: int,
    period_scope: dict[str, Any],
    scope: GstinScope,
) -> dict[str, Any]:
    gstr3b_filters = ["client_id = :client_id", "financial_year_id = :financial_year_id"]
    gstr3b_params: dict[str, Any] = {"client_id": client_id, "financial_year_id": financial_year_id}
    _recon_append_period_filters(gstr3b_filters, gstr3b_params, period_scope, date_expr=GSTR3B_PERIOD_DATE_EXPR)
    _append_return_gstin_text_scope(gstr3b_filters, gstr3b_params, scope)
    gstr3b_rows = db.execute(
        text(f"SELECT * FROM gstr3b_data WHERE {' AND '.join(gstr3b_filters)}"),
        gstr3b_params,
    ).mappings().all()
    gstr3b = _recon_gstr3b_aggregate_rows([_sql_row_dict(row) for row in gstr3b_rows])

    gstr1_filters = ["client_id = :client_id", "financial_year_id = :financial_year_id"]
    gstr1_params: dict[str, Any] = {"client_id": client_id, "financial_year_id": financial_year_id}
    _recon_append_period_filters(gstr1_filters, gstr1_params, period_scope)
    _append_return_gstin_scope(gstr1_filters, gstr1_params, scope)
    gstr1_rows = db.execute(
        text(
            f"""
            SELECT invoice_type,
                   SUM(taxable_value) AS taxable_value,
                   SUM(igst) AS igst,
                   SUM(cgst) AS cgst,
                   SUM(sgst) AS sgst,
                   SUM(cess) AS cess,
                   COUNT(*)::int AS invoice_count
              FROM gstr1_data
             WHERE {' AND '.join(gstr1_filters)}
             GROUP BY invoice_type
            """
        ),
        gstr1_params,
    ).mappings().all()
    gstr1_summary = [_sql_row_dict(row) for row in gstr1_rows]
    gstr1_totals = _recon_gstr1_totals(gstr1_summary)

    gstr2b_filters = ["client_id = :client_id", "financial_year_id = :financial_year_id"]
    gstr2b_params: dict[str, Any] = {"client_id": client_id, "financial_year_id": financial_year_id}
    _recon_append_period_filters(gstr2b_filters, gstr2b_params, period_scope)
    _append_return_gstin_scope(gstr2b_filters, gstr2b_params, scope)
    gstr2b_rows = db.execute(
        text(
            f"""
            SELECT itc_availability,
                   note_type,
                   SUM(taxable_value) AS taxable_value,
                   SUM(igst) AS igst,
                   SUM(cgst) AS cgst,
                   SUM(sgst) AS sgst,
                   SUM(cess) AS cess,
                   COUNT(*)::int AS invoice_count
              FROM gstr2b_data
             WHERE {' AND '.join(gstr2b_filters)}
             GROUP BY itc_availability, note_type
            """
        ),
        gstr2b_params,
    ).mappings().all()
    gstr2b_summary = [_sql_row_dict(row) for row in gstr2b_rows]
    gstr2b_totals = _recon_gstr2b_totals(gstr2b_summary)
    return {
        "gstr3b": gstr3b,
        "gstr1Summary": gstr1_summary,
        "gstr1Totals": gstr1_totals,
        "gstr2bSummary": gstr2b_summary,
        "gstr2bTotals": gstr2b_totals,
        "reconciliation": _recon_gstr3b_comparison_payload(
            gstr3b=gstr3b,
            gstr1_totals=gstr1_totals,
            gstr2b_totals=gstr2b_totals,
        ),
    }


BOOKS_IMPORT_STAGING_TABLES = {
    "sales": "books_import_staging_sales",
    "purchases": "books_import_staging_purchases",
}
BOOKS_IMPORT_BOOKS_TABLES = {
    "sales": "books_sales",
    "purchases": "books_purchases",
}
BOOKS_IMPORT_RESULT_STATUS_VALUES = {"all", "imported", "updated", "ignored", "flagged", "pending"}
BOOKS_IMPORT_SALES_STAGE_FIELDS = [
    "invoice_number",
    "invoice_date",
    "book_date",
    "customer_name",
    "customer_gstin",
    "place_of_supply",
    "reverse_charge",
    "applicable_tax_rate_pct",
    "invoice_type",
    "note_type",
    "ecommerce_gstin",
    "other_amount",
    "sales_ledger_name",
    "vch_type",
    "voucher_reference",
    "invoice_value",
    "taxable_value",
    "igst",
    "cgst",
    "sgst",
    "cess",
    "rate",
    "hsn_code",
    "description",
]
BOOKS_IMPORT_PURCHASE_STAGE_FIELDS = [
    "invoice_number",
    "invoice_date",
    "supplier_name",
    "supplier_gstin",
    "book_voucher_number",
    "book_voucher_date",
    "voucher_type",
    "ledger_name",
    "expense_category",
    "place_of_supply",
    "reverse_charge",
    "applicable_tax_rate_pct",
    "note_type",
    "other_amount",
    "boe_date",
    "boe_number",
    "invoice_value",
    "taxable_value",
    "igst",
    "cgst",
    "sgst",
    "cess",
    "rate",
    "hsn_code",
    "description",
    "itc_eligible",
]
BOOKS_IMPORT_NON_GST_FLAG_HEADERS = {
    "is_non_gst",
    "nongst",
    "non_gst",
    "party_non_gst",
    "party_is_non_gst",
    "customer_non_gst",
    "customer_is_non_gst",
    "supplier_non_gst",
    "supplier_is_non_gst",
}
BOOKS_IMPORT_SALES_COLUMN_ALIASES = {
    "invoice_number": (
        "invoice number",
        "invoice no",
        "inv no",
        "inv number",
        "bill no",
        "bill number",
        "voucher no",
        "voucher number",
        "vch no",
        "vch number",
        "reference no",
        "reference number",
        "ref no",
        "ref number",
        "doc no",
        "doc number",
        "sales invoice no",
        "sales invoice number",
        "invoice ref",
        "inv num",
        "billno",
        "invno",
        "document no",
        "document number",
        "order no",
        "serial no",
        "sr no",
        "sno",
        "s no",
        "sl no",
        "invoice id",
        "bill id",
    ),
    "invoice_date": (
        "invoice date",
        "date",
        "bill date",
        "inv date",
        "doc date",
        "document date",
        "sales date",
        "transaction date",
        "txn date",
        "voucher date",
        "entry date",
        "invoice dt",
        "date of invoice",
        "inv dt",
        "bill dt",
        "date of supply",
    ),
    "book_date": (
        "book date",
        "book voucher date",
        "posting date",
        "book entry date",
        "accounting date",
        "ledger date",
        "journal date",
    ),
    "customer_name": (
        "customer name",
        "party name",
        "buyer name",
        "client name",
        "name",
        "customer",
        "party",
        "buyer",
        "sold to",
        "bill to",
        "account name",
        "ledger name",
        "debtor name",
        "receiver",
        "consignee",
        "party account name",
        "recipient name",
        "customer party name",
    ),
    "customer_gstin": (
        "customer gstin",
        "gstin",
        "gst no",
        "gst number",
        "gstin no",
        "gstin number",
        "buyer gstin",
        "party gstin",
        "gst registration no",
        "gst reg no",
        "gstin uin",
        "gstin or uin",
        "gstin uin of recipient",
        "gstin of buyer",
        "gst in",
        "gstin of recipient",
        "gstn",
    ),
    "place_of_supply": (
        "place of supply",
        "pos",
        "state",
        "supply state",
        "destination state",
        "supply place",
        "state of supply",
        "place",
        "state code",
    ),
    "reverse_charge": (
        "reverse charge",
        "reverse charge yes no",
        "reverse charge applicable",
        "rc applicable",
        "rc",
        "is reverse charge",
    ),
    "applicable_tax_rate_pct": (
        "applicable of tax rate",
        "applicable tax rate",
        "applicable rate",
        "applicable tax",
        "applicable of tax rate only for leasing business",
        "applicable tax rate pct",
    ),
    "invoice_type": (
        "invoice type",
        "type",
        "bill type",
        "supply type",
        "transaction type",
        "gstr 1 type",
        "invoice type gstr 1",
        "invoice type books",
        "doc type",
    ),
    "note_type": ("note type", "credit note type", "debit note type", "cn dn type"),
    "ecommerce_gstin": (
        "ecommerce gstin",
        "e commerce gstin",
        "ecom gstin",
        "e commerce operator gstin",
        "ecommerce operator gstin",
    ),
    "other_amount": ("other amount", "other amounts", "other charges", "other"),
    "sales_ledger_name": (
        "sales ledger name",
        "sales ledger",
        "ledger name",
        "ledger",
        "account",
        "account name",
        "income ledger",
        "revenue ledger",
    ),
    "vch_type": ("vch type", "voucher type", "voucher_type", "type of voucher", "vch"),
    "voucher_reference": ("voucher reference", "voucher ref", "vch ref", "ref"),
    "invoice_value": (
        "invoice value",
        "total invoice value",
        "total",
        "amount",
        "bill amount",
        "gross amount",
        "grand total",
        "total amount",
        "net amount",
        "invoice total",
        "total value",
        "invoice amount",
        "gross total",
        "value",
    ),
    "taxable_value": (
        "taxable value",
        "taxable amount",
        "base amount",
        "taxable",
        "assessable value",
        "taxable supply",
        "net taxable value",
        "taxable turnover",
        "basic amount",
    ),
    "igst": ("igst", "integrated tax", "integrated gst", "igst amount", "i gst", "igst amt", "int tax"),
    "cgst": ("cgst", "central tax", "central gst", "cgst amount", "c gst", "cgst amt"),
    "sgst": (
        "sgst",
        "state tax",
        "state gst",
        "sgst amount",
        "sgst utgst",
        "utgst",
        "s gst",
        "sgst amt",
        "sgst and utgst",
    ),
    "cess": ("cess", "cess amount", "compensation cess", "cess amt"),
    "rate": (
        "rate",
        "tax rate",
        "gst rate",
        "rate percent",
        "gst percent",
        "tax percent",
        "rate of tax",
        "gst rate percent",
        "tax rate percent",
    ),
    "hsn_code": (
        "hsn code",
        "hsn",
        "sac",
        "hsn sac",
        "hsn sac code",
        "hsn no",
        "service code",
        "hsn code sac",
        "hsn code or sac",
    ),
    "description": (
        "description",
        "remarks",
        "particulars",
        "item",
        "narration",
        "details",
        "item description",
        "goods description",
        "notes",
        "desc",
    ),
}
BOOKS_IMPORT_PURCHASE_COLUMN_ALIASES = {
    "invoice_number": (
        "invoice number",
        "invoice no",
        "inv no",
        "bill no",
        "bill number",
        "supplier invoice no",
        "vendor invoice no",
        "purchase invoice no",
        "document no",
        "doc no",
        "ref no",
        "reference no",
        "po no",
        "purchase no",
        "sr no",
        "sno",
        "s no",
        "invoice id",
        "bill id",
    ),
    "invoice_date": (
        "invoice date",
        "date",
        "bill date",
        "inv date",
        "doc date",
        "supplier invoice date",
        "purchase date",
        "transaction date",
        "document date",
        "date of invoice",
        "inv dt",
        "bill dt",
    ),
    "supplier_name": (
        "supplier name",
        "vendor name",
        "party name",
        "name",
        "seller name",
        "supplier",
        "vendor",
        "party",
        "account name",
        "creditor name",
        "purchase party",
        "sold by",
        "party account name",
        "ledger name",
    ),
    "supplier_gstin": (
        "supplier gstin",
        "vendor gstin",
        "gstin",
        "gst no",
        "gst number",
        "party gstin",
        "gstin no",
        "gstin of supplier",
        "seller gstin",
        "gstin uin",
        "gstin or uin",
        "gst in",
        "gstn",
    ),
    "book_voucher_number": (
        "book voucher number",
        "book voucher no",
        "voucher number",
        "voucher no",
        "vch no",
        "vch number",
        "voucher reference",
        "voucher ref",
    ),
    "book_voucher_date": (
        "book voucher date",
        "book date",
        "voucher date",
        "posting date",
        "entry date",
        "book entry date",
        "accounting date",
        "journal date",
    ),
    "voucher_type": ("voucher type", "voucher_type", "vch type", "type of voucher", "vch"),
    "ledger_name": (
        "ledger name",
        "purchase ledger name",
        "purchase ledger",
        "ledger",
        "account name",
        "account",
        "expense account",
    ),
    "expense_category": (
        "expense category",
        "category",
        "expense",
        "itc classification",
        "itc type",
        "purchase category",
        "item category",
    ),
    "place_of_supply": ("place of supply", "pos", "state", "supply state", "place", "state code"),
    "reverse_charge": (
        "reverse charge",
        "reverse charge yes no",
        "reverse charge applicable",
        "rc",
        "is reverse charge",
    ),
    "applicable_tax_rate_pct": (
        "applicable of tax rate",
        "applicable tax rate",
        "applicable rate",
        "applicable tax rate pct",
    ),
    "note_type": ("note type", "credit note type", "debit note type"),
    "other_amount": ("other amount", "other amounts", "other charges"),
    "boe_date": ("boe date", "bill of entry date", "boe"),
    "boe_number": ("boe number", "boe no", "bill of entry number", "bill of entry no"),
    "invoice_value": (
        "invoice value",
        "total invoice value",
        "total",
        "amount",
        "bill amount",
        "gross amount",
        "total amount",
        "grand total",
        "net amount",
        "invoice total",
        "invoice amount",
        "gross total",
        "value",
    ),
    "taxable_value": (
        "taxable value",
        "taxable amount",
        "base amount",
        "taxable",
        "assessable value",
        "net taxable value",
        "taxable turnover",
        "basic amount",
    ),
    "igst": ("igst", "integrated tax", "integrated gst", "igst amount", "igst amt"),
    "cgst": ("cgst", "central tax", "central gst", "cgst amount", "cgst amt"),
    "sgst": (
        "sgst",
        "state tax",
        "state gst",
        "sgst amount",
        "utgst",
        "sgst utgst",
        "sgst amt",
        "sgst and utgst",
    ),
    "cess": ("cess", "compensation cess", "cess amount", "cess amt"),
    "rate": ("rate", "tax rate", "gst rate", "rate percent", "gst rate percent"),
    "hsn_code": ("hsn code", "hsn", "sac", "hsn sac", "hsn no", "hsn code or sac"),
    "description": (
        "description",
        "remarks",
        "particulars",
        "item",
        "narration",
        "details",
        "item description",
        "notes",
        "desc",
    ),
    "itc_eligible": (
        "itc eligible",
        "itc",
        "eligible for itc",
        "input tax credit",
        "itc eligibility",
        "input credit",
    ),
}
BOOKS_IMPORT_ALLOWED_FILE_EXTENSIONS = {".csv", ".xlsx", ".xlsm", ".xls"}


def _books_import_json_dump(value: Any) -> str:
    return json.dumps(value, default=str, separators=(",", ":"))


def _books_import_json_array(value: Any) -> list[Any]:
    return value if isinstance(value, list) else []


def _books_import_json_source_object(value: Any) -> dict[str, Any]:
    return value if isinstance(value, dict) else {}


def _books_import_batch_code() -> str:
    token = hashlib.sha1(f"{time.time_ns()}".encode("utf-8")).hexdigest()[:6].upper()
    return f"IMP-{int(time.time() * 1000):X}-{token}"


def _books_import_camel_key(value: str) -> str:
    parts = value.split("_")
    return parts[0] + "".join(part[:1].upper() + part[1:] for part in parts[1:])


def _books_import_row_value(row: dict[str, Any], field: str, *aliases: str) -> Any:
    keys = (field, _books_import_camel_key(field), *aliases)
    for key in keys:
        if key in row:
            return row.get(key)
    return None


def _books_import_text(value: Any, *, uppercase: bool = False, limit: int | None = None) -> str:
    text_value = str(value or "").strip()
    if uppercase:
        text_value = text_value.upper()
    if limit is not None:
        return text_value[:limit]
    return text_value


def _books_import_number(value: Any, fallback: float = 0.0) -> float:
    parsed = _books_parse_number(value, fallback)
    return float(parsed if parsed is not None else fallback)


def _books_import_amount(value: Any, fallback: float = 0.0) -> float:
    return round(_books_import_number(value, fallback), 2)


def _books_import_rate(value: Any) -> float | None:
    parsed = _books_parse_number(value, None)
    return None if parsed is None else round(float(parsed), 2)


def _books_import_date(value: Any) -> str | None:
    parsed = _einvoice_parse_date_value(value)
    if parsed:
        return parsed
    text_value = str(value or "").strip()
    if not text_value:
        return None
    month_map = {
        "jan": "01",
        "feb": "02",
        "mar": "03",
        "apr": "04",
        "may": "05",
        "jun": "06",
        "jul": "07",
        "aug": "08",
        "sep": "09",
        "oct": "10",
        "nov": "11",
        "dec": "12",
    }
    dmy = re.match(r"^(\d{1,2})[/-]([A-Za-z]{3,9})[/-](\d{2,4})$", text_value)
    if dmy:
        month = month_map.get(dmy.group(2).lower()[:3])
        if month:
            year = dmy.group(3)
            if len(year) == 2:
                year = f"19{year}" if int(year) >= 50 else f"20{year}"
            return f"{year}-{month}-{dmy.group(1).zfill(2)}"
    mdy = re.match(r"^([A-Za-z]{3,9})[/-](\d{1,2})[/-](\d{2,4})$", text_value)
    if mdy:
        month = month_map.get(mdy.group(1).lower()[:3])
        if month:
            year = mdy.group(3)
            if len(year) == 2:
                year = f"19{year}" if int(year) >= 50 else f"20{year}"
            return f"{year}-{month}-{mdy.group(2).zfill(2)}"
    return None


def _books_import_return_period(value: Any) -> str | None:
    parsed = _books_import_date(value)
    if not parsed:
        return None
    parts = parsed.split("-")
    if len(parts) < 2:
        return None
    return f"{parts[1].zfill(2)}{parts[0]}"


def _books_import_normalize_invoice_number(value: Any) -> str:
    return re.sub(r"[^a-z0-9]", "", str(value or "").strip().lower())


def _books_import_normalize_gstin(value: Any) -> str:
    return re.sub(r"[^A-Z0-9]", "", str(value or "").strip().upper())


def _books_import_yes_no(value: Any) -> str | None:
    if value is None or value == "":
        return None
    normalized = str(value).strip().lower()
    if normalized in {"y", "yes", "true", "1"}:
        return "Yes"
    if normalized in {"n", "no", "false", "0"}:
        return "No"
    return str(value).strip()


def _books_import_truthy_flag(value: Any) -> bool:
    if value is True:
        return True
    if value is False or value is None:
        return False
    if isinstance(value, (int, float)):
        return value != 0
    normalized = re.sub(r"[^a-z0-9]+", "", str(value or "").strip().lower())
    return normalized in {"1", "true", "yes", "y", "nongst", "nonregistered", "unregistered"}


def _books_import_header_key(value: Any) -> str:
    return re.sub(r"[^a-z0-9_]+", "", re.sub(r"[\s\-/().[\]]+", "_", str(value or "").strip().lower())).strip("_")


def _books_import_source_warnings(row: dict[str, Any]) -> list[Any]:
    warnings: list[Any] = []
    for key in ("sourceWarnings", "_sourceWarnings", "source_warnings"):
        value = row.get(key)
        if isinstance(value, list):
            warnings.extend(value)
    normalized: list[Any] = []
    for item in warnings:
        if item is None:
            continue
        if isinstance(item, str):
            normalized.append({"field": "connector_source", "message": item})
        elif isinstance(item, dict):
            normalized.append(item)
        else:
            normalized.append({"field": "connector_source", "message": str(item)})
    return normalized


def _books_import_column_aliases(module: str) -> dict[str, tuple[str, ...]]:
    if module == "sales":
        return BOOKS_IMPORT_SALES_COLUMN_ALIASES
    if module == "purchases":
        return BOOKS_IMPORT_PURCHASE_COLUMN_ALIASES
    raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Module must be sales or purchases")


def _books_import_normalize_header(value: Any) -> str:
    normalized = re.sub(r"[\s\-_\/\.\(\)\[\]]+", " ", str(value or "").lower())
    normalized = re.sub(r"[^a-z0-9 ]+", "", normalized)
    return normalized.strip()


def _books_import_header_alias_map(module: str) -> dict[str, str]:
    aliases = _books_import_column_aliases(module)
    header_map: dict[str, str] = {}
    for field, header_list in aliases.items():
        candidates = (field, field.replace("_", " "), _books_import_camel_key(field), *header_list)
        for header in candidates:
            key = _books_import_normalize_header(header)
            if key and key not in header_map:
                header_map[key] = field
    return header_map


def _books_import_detect_column_mapping(sample_row: dict[str, Any], module: str) -> dict[str, str]:
    header_map = _books_import_header_alias_map(module)
    mapping: dict[str, str] = {}
    for raw_key in sample_row.keys():
        if raw_key == "_source_row_number":
            continue
        field = header_map.get(_books_import_normalize_header(raw_key))
        if field and field not in mapping:
            mapping[field] = str(raw_key)
    return mapping


def _books_import_cell_has_value(value: Any) -> bool:
    return value is not None and str(value).strip() != ""


def _books_import_trim_row(row: list[Any] | tuple[Any, ...]) -> list[Any]:
    values = list(row)
    while values and not _books_import_cell_has_value(values[-1]):
        values.pop()
    return values


def _books_import_score_header_row(row: list[Any] | tuple[Any, ...]) -> int:
    score = 0
    for cell in row:
        text_value = str(cell or "").strip()
        if not text_value or text_value == "0":
            continue
        if isinstance(cell, str) and not re.fullmatch(r"\d+(\.\d+)?", text_value) and len(text_value) < 80:
            score += 2
        elif isinstance(cell, (int, float, Decimal)):
            score -= 1
        else:
            score += 1
    return score


def _books_import_detect_header_index(rows: list[list[Any]]) -> int:
    best_index = 0
    best_score = -10**9
    for index, row in enumerate(rows[:10]):
        non_empty = sum(1 for cell in row if _books_import_cell_has_value(cell))
        if non_empty < 3:
            continue
        score = _books_import_score_header_row(row)
        if score > best_score:
            best_score = score
            best_index = index
    return best_index


def _books_import_unique_headers(raw_headers: list[Any]) -> list[str]:
    headers: list[str] = []
    counts: dict[str, int] = {}
    for index, raw_header in enumerate(raw_headers, start=1):
        header = str(raw_header or "").strip() or f"Column {index}"
        base = header
        key = _books_import_normalize_header(base) or f"column {index}"
        count = counts.get(key, 0) + 1
        counts[key] = count
        if count > 1:
            header = f"{base} {count}"
        headers.append(header)
    return headers


def _books_import_grid_to_rows(rows: list[list[Any]], sheet_name: str) -> dict[str, Any]:
    trimmed_rows = [_books_import_trim_row(row) for row in rows]
    if not any(trimmed_rows):
        return {"data": [], "headerRowIdx": 0, "rawHeaders": [], "sheetName": sheet_name}

    header_row_idx = _books_import_detect_header_index(trimmed_rows)
    header_source = trimmed_rows[header_row_idx] if header_row_idx < len(trimmed_rows) else []
    headers = _books_import_unique_headers(header_source)
    data: list[dict[str, Any]] = []
    for row_index, raw_row in enumerate(trimmed_rows[header_row_idx + 1 :], start=header_row_idx + 2):
        if not any(_books_import_cell_has_value(cell) for cell in raw_row):
            continue
        width = max(len(headers), len(raw_row))
        if width > len(headers):
            headers = _books_import_unique_headers([*headers, *[f"Column {index}" for index in range(len(headers) + 1, width + 1)]])
        item = {
            headers[index]: raw_row[index] if index < len(raw_row) else ""
            for index in range(width)
        }
        item["_source_row_number"] = row_index
        data.append(item)
    return {"data": data, "headerRowIdx": header_row_idx, "rawHeaders": headers, "sheetName": sheet_name}


def _books_import_parse_csv_content(content: bytes, filename: str) -> dict[str, Any]:
    try:
        text_value = content.decode("utf-8-sig")
    except UnicodeDecodeError:
        text_value = content.decode("cp1252", errors="replace")
    sample = text_value[:4096]
    try:
        dialect = csv.Sniffer().sniff(sample)
    except csv.Error:
        dialect = csv.excel
    rows = [row for row in csv.reader(io.StringIO(text_value), dialect)]
    sheet_name = Path(filename or "CSV").stem or "CSV"
    return _books_import_grid_to_rows(rows, sheet_name)


def _books_import_parse_xlsx_content(content: bytes) -> dict[str, Any]:
    from openpyxl import load_workbook

    workbook = load_workbook(io.BytesIO(content), data_only=True, read_only=True)
    worksheet = None
    for candidate in workbook.worksheets:
        if getattr(candidate, "sheet_state", "visible") == "visible" and candidate.title != "_Lists":
            worksheet = candidate
            break
    worksheet = worksheet or workbook.worksheets[0]
    rows = [list(row) for row in worksheet.iter_rows(values_only=True)]
    return _books_import_grid_to_rows(rows, worksheet.title)


def _books_import_parse_xls_content(content: bytes) -> dict[str, Any]:
    try:
        import xlrd
    except ImportError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Legacy .xls files require xlrd on the backend. Save the workbook as .xlsx or .csv and upload again.",
        ) from exc

    workbook = xlrd.open_workbook(file_contents=content)
    sheet = None
    for candidate in workbook.sheets():
        if getattr(candidate, "visibility", 0) == 0 and candidate.name != "_Lists":
            sheet = candidate
            break
    sheet = sheet or workbook.sheet_by_index(0)
    rows: list[list[Any]] = []
    for row_index in range(sheet.nrows):
        values: list[Any] = []
        for col_index in range(sheet.ncols):
            cell = sheet.cell(row_index, col_index)
            if cell.ctype == xlrd.XL_CELL_DATE:
                try:
                    values.append(xlrd.xldate.xldate_as_datetime(cell.value, workbook.datemode))
                except Exception:
                    values.append(cell.value)
            else:
                values.append(cell.value)
        rows.append(values)
    return _books_import_grid_to_rows(rows, sheet.name)


def _books_import_parse_tabular_file(filename: str, content: bytes) -> dict[str, Any]:
    suffix = Path(filename or "").suffix.lower()
    if suffix not in BOOKS_IMPORT_ALLOWED_FILE_EXTENSIONS:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Only Excel and CSV files are allowed.")
    if not content:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="No file uploaded")
    if suffix == ".csv":
        return _books_import_parse_csv_content(content, filename)
    if suffix in {".xlsx", ".xlsm"}:
        return _books_import_parse_xlsx_content(content)
    return _books_import_parse_xls_content(content)


def _books_import_mapped_upload_row(row: dict[str, Any], mapping: dict[str, str]) -> dict[str, Any]:
    mapped = dict(row)
    for field, raw_key in mapping.items():
        mapped[field] = row.get(raw_key)
    return mapped


def _books_import_is_upload_data_row(row: dict[str, Any]) -> bool:
    values = [
        value
        for key, value in row.items()
        if key != "_source_row_number" and _books_import_cell_has_value(value)
    ]
    if len(values) < 2:
        return False
    first_value = str(values[0] or "").strip().lower()
    return first_value not in {"total", "grand total", "sub total", "subtotal", "sum"}


def _books_import_upload_rows_for_staging(data: list[dict[str, Any]], mapping: dict[str, str]) -> list[dict[str, Any]]:
    return [
        _books_import_mapped_upload_row(row, mapping)
        for row in data
        if isinstance(row, dict) and _books_import_is_upload_data_row(row)
    ]


def _books_import_normalize_mapped_row(row: dict[str, Any], mapping: dict[str, str], module: str) -> dict[str, Any]:
    mapped = _books_import_mapped_upload_row(row, mapping)
    normalizer = _books_import_normalize_sales_row if module == "sales" else _books_import_normalize_purchase_row
    return normalizer(mapped)


def _books_import_analyze_parsed_file(parsed: dict[str, Any], module: str) -> dict[str, Any]:
    aliases = _books_import_column_aliases(module)
    data = parsed.get("data") if isinstance(parsed.get("data"), list) else []
    sample_row = next((row for row in data if isinstance(row, dict)), {})
    column_mapping = _books_import_detect_column_mapping(sample_row, module)
    raw_headers = [
        str(header)
        for header in (parsed.get("rawHeaders") if isinstance(parsed.get("rawHeaders"), list) else list(sample_row.keys()))
        if str(header) != "_source_row_number"
    ]
    header_map = _books_import_header_alias_map(module)
    unmapped_raw_headers = [
        header
        for header in raw_headers
        if _books_import_normalize_header(header) not in header_map
    ]
    expected_fields = list(aliases.keys())
    return {
        "headerRowIdx": int(parsed.get("headerRowIdx") or 0),
        "totalRows": len(data),
        "rawHeaders": raw_headers,
        "columnMapping": column_mapping,
        "mappedCount": len(column_mapping),
        "totalExpected": len(expected_fields),
        "unmappedRawHeaders": unmapped_raw_headers,
        "unmappedExpectedFields": [field for field in expected_fields if field not in column_mapping],
        "sampleRows": [
            _books_import_normalize_mapped_row(row, column_mapping, module)
            for row in data[:3]
            if isinstance(row, dict)
        ],
    }


def _books_import_missing_critical_fields(module: str, column_mapping: dict[str, str]) -> list[str]:
    critical_fields = (
        ("invoice_date", "book_date", "taxable_value")
        if module == "sales"
        else ("invoice_date", "book_voucher_date", "taxable_value")
    )
    missing = [field for field in critical_fields if field not in column_mapping]
    return missing if len(missing) == len(critical_fields) else []


def _books_import_decision(value: Any) -> str | None:
    normalized = str(value or "").strip().lower().replace("_", " ").replace("-", " ")
    if not normalized:
        return None
    if normalized in {"skip", "ignore", "ignored", "skip ignore", "skip/ignore"}:
        return "skip"
    if normalized in {"import", "imported", "accept uploaded", "replace"}:
        return "import"
    if normalized in {"hold", "review", "needs review"}:
        return "hold"
    return None


def _books_import_decision_reason(row: dict[str, Any], fallback: str | None = None) -> str | None:
    value = _books_import_row_value(
        row,
        "decision_reason",
        "decisionReason",
        "defaultDecisionReason",
        "default_decision_reason",
    )
    reason = str(value or "").strip()
    return reason or fallback


def _books_import_is_non_gst_row(row: dict[str, Any], normalized: dict[str, Any], module: str) -> bool:
    direct_flags = [
        row.get("is_non_gst"),
        row.get("isNonGst"),
        row.get("non_gst"),
        row.get("nonGst"),
        row.get("party_is_non_gst"),
        row.get("partyIsNonGst"),
        row.get("customer_is_non_gst"),
        row.get("customerIsNonGst"),
        row.get("supplier_is_non_gst"),
        row.get("supplierIsNonGst"),
    ]
    if any(_books_import_truthy_flag(value) for value in direct_flags):
        return True
    for key, value in row.items():
        if _books_import_header_key(key) in BOOKS_IMPORT_NON_GST_FLAG_HEADERS and _books_import_truthy_flag(value):
            return True
    party_name = normalized.get("customer_name") if module == "sales" else normalized.get("supplier_name")
    return re.sub(r"[^a-z0-9]+", "", str(party_name or "").strip().lower()) == "nongst"


def _books_import_default_decision(row: dict[str, Any], normalized: dict[str, Any], module: str) -> dict[str, Any]:
    explicit = _books_import_decision(_books_import_row_value(row, "default_decision", "defaultDecision"))
    non_gst = _books_import_is_non_gst_row(row, normalized, module)
    if explicit:
        return {"decision": explicit, "reason": _books_import_decision_reason(row), "non_gst": non_gst}
    if non_gst:
        return {
            "decision": "skip",
            "reason": _books_import_decision_reason(row, "Party marked Non GST in KYC."),
            "non_gst": True,
        }
    return {"decision": "pending", "reason": None, "non_gst": False}


def _books_import_normalize_sales_row(row: dict[str, Any]) -> dict[str, Any]:
    taxable = _books_import_amount(_books_import_row_value(row, "taxable_value"))
    igst = _books_import_amount(_books_import_row_value(row, "igst"))
    cgst = _books_import_amount(_books_import_row_value(row, "cgst"))
    sgst = _books_import_amount(_books_import_row_value(row, "sgst"))
    cess = _books_import_amount(_books_import_row_value(row, "cess"))
    other = _books_import_amount(_books_import_row_value(row, "other_amount"))
    raw_invoice_value = _books_import_number(_books_import_row_value(row, "invoice_value"), 0.0)
    invoice_value = round(raw_invoice_value if raw_invoice_value != 0 else taxable + igst + cgst + sgst + cess + other, 2)
    return {
        "invoice_number": _books_import_text(_books_import_row_value(row, "invoice_number")),
        "invoice_date": _books_import_date(_books_import_row_value(row, "invoice_date")),
        "book_date": _books_import_date(_books_import_row_value(row, "book_date")),
        "customer_name": _books_import_text(_books_import_row_value(row, "customer_name"), limit=255),
        "customer_gstin": _books_import_normalize_gstin(_books_import_row_value(row, "customer_gstin"))[:15],
        "place_of_supply": _books_import_text(_books_import_row_value(row, "place_of_supply"), limit=100),
        "reverse_charge": _books_import_yes_no(_books_import_row_value(row, "reverse_charge")),
        "applicable_tax_rate_pct": _books_import_rate(_books_import_row_value(row, "applicable_tax_rate_pct")),
        "invoice_type": _books_import_text(_books_import_row_value(row, "invoice_type"), limit=50),
        "note_type": _books_import_text(_books_import_row_value(row, "note_type"), limit=20),
        "ecommerce_gstin": _books_import_normalize_gstin(_books_import_row_value(row, "ecommerce_gstin"))[:15],
        "other_amount": other,
        "sales_ledger_name": _books_import_text(_books_import_row_value(row, "sales_ledger_name"), limit=255),
        "vch_type": _books_import_text(_books_import_row_value(row, "vch_type"), limit=50),
        "voucher_reference": _books_import_text(_books_import_row_value(row, "voucher_reference"), limit=100),
        "invoice_value": invoice_value,
        "taxable_value": taxable,
        "igst": igst,
        "cgst": cgst,
        "sgst": sgst,
        "cess": cess,
        "rate": _books_import_rate(_books_import_row_value(row, "rate")) or 0.0,
        "hsn_code": _books_import_text(_books_import_row_value(row, "hsn_code"), limit=10),
        "description": _books_import_text(_books_import_row_value(row, "description")),
    }


def _books_import_normalize_purchase_row(row: dict[str, Any]) -> dict[str, Any]:
    taxable = _books_import_amount(_books_import_row_value(row, "taxable_value"))
    igst = _books_import_amount(_books_import_row_value(row, "igst"))
    cgst = _books_import_amount(_books_import_row_value(row, "cgst"))
    sgst = _books_import_amount(_books_import_row_value(row, "sgst"))
    cess = _books_import_amount(_books_import_row_value(row, "cess"))
    other = _books_import_amount(_books_import_row_value(row, "other_amount"))
    raw_invoice_value = _books_import_number(_books_import_row_value(row, "invoice_value"), 0.0)
    invoice_value = round(raw_invoice_value if raw_invoice_value != 0 else taxable + igst + cgst + sgst + cess + other, 2)
    itc_value = _books_import_row_value(row, "itc_eligible")
    itc_eligible = True if itc_value is None else str(itc_value).strip().lower() not in {"no", "n", "false", "0"}
    return {
        "invoice_number": _books_import_text(_books_import_row_value(row, "invoice_number"), limit=100),
        "invoice_date": _books_import_date(_books_import_row_value(row, "invoice_date")),
        "supplier_name": _books_import_text(_books_import_row_value(row, "supplier_name"), limit=255),
        "supplier_gstin": _books_import_normalize_gstin(_books_import_row_value(row, "supplier_gstin"))[:15],
        "book_voucher_number": _books_import_text(_books_import_row_value(row, "book_voucher_number"), limit=100),
        "book_voucher_date": _books_import_date(_books_import_row_value(row, "book_voucher_date")),
        "voucher_type": _books_import_text(_books_import_row_value(row, "voucher_type"), limit=50),
        "ledger_name": _books_import_text(_books_import_row_value(row, "ledger_name"), limit=255),
        "expense_category": _books_import_text(_books_import_row_value(row, "expense_category"), limit=255),
        "place_of_supply": _books_import_text(_books_import_row_value(row, "place_of_supply"), limit=100),
        "reverse_charge": _books_import_yes_no(_books_import_row_value(row, "reverse_charge")),
        "applicable_tax_rate_pct": _books_import_rate(_books_import_row_value(row, "applicable_tax_rate_pct")),
        "note_type": _books_import_text(_books_import_row_value(row, "note_type"), limit=20),
        "other_amount": other,
        "boe_date": _books_import_date(_books_import_row_value(row, "boe_date")),
        "boe_number": _books_import_text(_books_import_row_value(row, "boe_number"), limit=100),
        "invoice_value": invoice_value,
        "taxable_value": taxable,
        "igst": igst,
        "cgst": cgst,
        "sgst": sgst,
        "cess": cess,
        "rate": _books_import_rate(_books_import_row_value(row, "rate")) or 0.0,
        "hsn_code": _books_import_text(_books_import_row_value(row, "hsn_code"), limit=10),
        "description": _books_import_text(_books_import_row_value(row, "description")),
        "itc_eligible": itc_eligible,
    }


def _books_import_resolve_gstin_id(
    db: Session,
    company: Company,
    *,
    gstin_id: Any = None,
    gstin_number: Any = None,
) -> int | None:
    client_id = int(company.id)
    parsed_gstin_id = _parse_positive_int(str(gstin_id or ""))
    if parsed_gstin_id:
        row = db.execute(
            text("SELECT id FROM client_gstins WHERE id = :gstin_id AND client_id = :client_id LIMIT 1"),
            {"gstin_id": parsed_gstin_id, "client_id": client_id},
        ).mappings().first()
        if row:
            return parsed_gstin_id
        platform_gstin = (
            db.query(EntityGstin)
            .filter(EntityGstin.entity_id == client_id, EntityGstin.id == parsed_gstin_id)
            .first()
        )
        if platform_gstin:
            mapped_gstin = _books_import_normalize_gstin(platform_gstin.gstin)
            sidecar_row = db.execute(
                text(
                    """
                    SELECT id
                      FROM client_gstins
                     WHERE client_id = :client_id
                       AND UPPER(REGEXP_REPLACE(COALESCE(gstin, ''), '[^A-Za-z0-9]', '', 'g')) = :gstin
                     ORDER BY is_primary DESC, id ASC
                     LIMIT 1
                    """
                ),
                {"client_id": client_id, "gstin": mapped_gstin},
            ).mappings().first()
            return int(sidecar_row["id"]) if sidecar_row else parsed_gstin_id
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Selected GSTIN is not valid for this client.")

    normalized_gstin = _books_import_normalize_gstin(gstin_number)
    if normalized_gstin:
        row = db.execute(
            text(
                """
                SELECT id
                  FROM client_gstins
                 WHERE client_id = :client_id
                   AND UPPER(REGEXP_REPLACE(COALESCE(gstin, ''), '[^A-Za-z0-9]', '', 'g')) = :gstin
                 ORDER BY is_primary DESC, id ASC
                 LIMIT 1
                """
            ),
            {"client_id": client_id, "gstin": normalized_gstin},
        ).mappings().first()
        if row:
            return int(row["id"])
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="GSTIN from source data is not registered under this client.",
        )

    rows = db.execute(
        text(
            """
            SELECT id
              FROM client_gstins
             WHERE client_id = :client_id
               AND COALESCE(is_active, true) = true
             ORDER BY COALESCE(is_primary, false) DESC, id ASC
            """
        ),
        {"client_id": client_id},
    ).mappings().all()
    if len(rows) == 1:
        return int(rows[0]["id"])
    if len(rows) > 1:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Please select a GSTIN before importing Books data for this client.",
        )
    return None


def _books_import_normalize_transfer_row(row: dict[str, Any], row_number: int, module: str, transfer_tolerance: float) -> dict[str, Any]:
    debit_total = _books_import_amount(_books_import_row_value(row, "debit_total"))
    credit_total = _books_import_amount(_books_import_row_value(row, "credit_total"))
    computed_difference = abs(debit_total - credit_total)
    parsed_difference = _books_parse_number(_books_import_row_value(row, "difference"), None)
    parsed_tolerance = _books_parse_number(_books_import_row_value(row, "tolerance"), None)
    difference = float(parsed_difference) if parsed_difference is not None else computed_difference
    tolerance = float(parsed_tolerance) if parsed_tolerance is not None else transfer_tolerance
    raw_status = str(_books_import_row_value(row, "classification_status", "classificationStatus") or "").strip().lower()
    classification_status = raw_status or ("balanced" if difference <= tolerance else "needs_review")
    unknown_ledgers = _books_import_json_array(_books_import_row_value(row, "unknown_ledgers", "unknownLedgers"))
    warnings = _books_import_source_warnings(row)
    if unknown_ledgers:
        warnings.append(
            {
                "field": "ledger_tax_map",
                "message": "Complete Ledger Tax Map for GST-looking ledgers before confirming this transfer.",
                "ledgers": unknown_ledgers,
            }
        )
    if difference > tolerance:
        warnings.append(
            {
                "field": "balance",
                "message": f"Debit and credit totals differ by {difference:.2f}, above tolerance {tolerance:.2f}.",
            }
        )
    return {
        "module": module,
        "row_number": row_number,
        "voucher_id": _parse_positive_int(str(_books_import_row_value(row, "voucher_id", "voucherId") or "")),
        "voucher_number": _books_import_text(_books_import_row_value(row, "voucher_number", "voucherNumber"), limit=100),
        "voucher_date": _books_import_date(_books_import_row_value(row, "voucher_date", "voucherDate")),
        "effective_date": _books_import_date(_books_import_row_value(row, "effective_date", "effectiveDate")),
        "voucher_type": _books_import_text(_books_import_row_value(row, "voucher_type", "voucherType"), limit=100),
        "reference_number": _books_import_text(_books_import_row_value(row, "reference_number", "referenceNumber"), limit=100),
        "party_name": _books_import_text(_books_import_row_value(row, "party_name", "partyName"), limit=255),
        "debit_total": debit_total,
        "credit_total": credit_total,
        "difference": round(difference, 2),
        "tolerance": round(tolerance, 2),
        "classification_status": "balanced" if classification_status == "balanced" else "needs_review",
        "transfer_reason": _books_import_text(_books_import_row_value(row, "transfer_reason", "transferReason")),
        "needs_ledger_mapping": bool(
            _books_import_row_value(row, "needs_ledger_mapping", "needsLedgerMapping") or unknown_ledgers
        ),
        "unknown_ledgers": unknown_ledgers,
        "debit_ledgers": _books_import_json_array(_books_import_row_value(row, "debit_ledgers", "debitLedgers")),
        "credit_ledgers": _books_import_json_array(_books_import_row_value(row, "credit_ledgers", "creditLedgers")),
        "ledger_lines": _books_import_json_array(_books_import_row_value(row, "ledger_lines", "ledgerLines")),
        "source_details": _books_import_json_source_object(_books_import_row_value(row, "source_details", "sourceDetails")),
        "validation_warnings": warnings,
        "decision": "pending",
    }


def _books_import_match_confidence(uploaded: dict[str, Any], existing: dict[str, Any], module: str) -> tuple[int, list[dict[str, Any]]]:
    differences: list[dict[str, Any]] = []
    score = 0
    max_score = 0
    uploaded_invoice = _books_import_normalize_invoice_number(uploaded.get("invoice_number"))
    existing_invoice = _books_import_normalize_invoice_number(existing.get("invoice_number"))
    uploaded_gstin = _books_import_normalize_gstin(uploaded.get("customer_gstin" if module == "sales" else "supplier_gstin"))
    existing_gstin = _books_import_normalize_gstin(existing.get("customer_gstin" if module == "sales" else "supplier_gstin"))

    max_score += 40
    if uploaded_invoice == existing_invoice:
        score += 40
    elif uploaded_invoice and existing_invoice and (uploaded_invoice in existing_invoice or existing_invoice in uploaded_invoice):
        score += 20
        differences.append(
            {
                "field": "invoice_number",
                "uploaded": uploaded.get("invoice_number"),
                "existing": existing.get("invoice_number"),
                "type": "partial_match",
            }
        )
    else:
        differences.append(
            {
                "field": "invoice_number",
                "uploaded": uploaded.get("invoice_number"),
                "existing": existing.get("invoice_number"),
                "type": "mismatch",
            }
        )

    max_score += 25
    if uploaded_gstin == existing_gstin or (not uploaded_gstin and not existing_gstin):
        score += 25
    elif not uploaded_gstin or not existing_gstin:
        score += 10
        differences.append(
            {
                "field": "customer_gstin" if module == "sales" else "supplier_gstin",
                "uploaded": uploaded_gstin or "(empty)",
                "existing": existing_gstin or "(empty)",
                "type": "one_missing",
            }
        )
    else:
        differences.append(
            {
                "field": "customer_gstin" if module == "sales" else "supplier_gstin",
                "uploaded": uploaded_gstin,
                "existing": existing_gstin,
                "type": "mismatch",
            }
        )

    max_score += 15
    uploaded_date = _books_import_date(uploaded.get("invoice_date") or uploaded.get("book_date") or uploaded.get("book_voucher_date"))
    existing_date = _books_import_date(existing.get("invoice_date") or existing.get("book_date") or existing.get("book_voucher_date"))
    if uploaded_date and existing_date:
        try:
            days_diff = abs((date.fromisoformat(uploaded_date) - date.fromisoformat(existing_date)).days)
        except ValueError:
            days_diff = 999999
        if days_diff == 0:
            score += 15
        elif days_diff <= 2:
            score += 10
            differences.append(
                {"field": "invoice_date", "uploaded": uploaded_date, "existing": existing_date, "type": "date_variance", "variance": days_diff}
            )
        elif days_diff <= 7:
            score += 5
            differences.append(
                {"field": "invoice_date", "uploaded": uploaded_date, "existing": existing_date, "type": "date_variance", "variance": days_diff}
            )
        else:
            differences.append(
                {"field": "invoice_date", "uploaded": uploaded_date, "existing": existing_date, "type": "mismatch", "variance": days_diff}
            )
    elif not uploaded_date and not existing_date:
        score += 15

    max_score += 10
    taxable_uploaded = _books_import_number(uploaded.get("taxable_value"), 0.0)
    taxable_existing = _books_import_number(existing.get("taxable_value"), 0.0)
    taxable_diff = abs(taxable_uploaded - taxable_existing)
    if taxable_diff <= 1:
        score += 10
    elif taxable_existing and taxable_diff <= abs(taxable_existing) * 0.01:
        score += 7
        differences.append(
            {
                "field": "taxable_value",
                "uploaded": taxable_uploaded,
                "existing": taxable_existing,
                "type": "amount_variance",
                "variance": taxable_diff,
            }
        )
    else:
        differences.append(
            {
                "field": "taxable_value",
                "uploaded": taxable_uploaded,
                "existing": taxable_existing,
                "type": "mismatch",
                "variance": taxable_diff,
            }
        )

    max_score += 10
    igst_uploaded = _books_import_number(uploaded.get("igst"), 0.0)
    igst_existing = _books_import_number(existing.get("igst"), 0.0)
    cgst_uploaded = _books_import_number(uploaded.get("cgst"), 0.0)
    cgst_existing = _books_import_number(existing.get("cgst"), 0.0)
    sgst_uploaded = _books_import_number(uploaded.get("sgst"), 0.0)
    sgst_existing = _books_import_number(existing.get("sgst"), 0.0)
    tax_uploaded = igst_uploaded + cgst_uploaded + sgst_uploaded
    tax_existing = igst_existing + cgst_existing + sgst_existing
    tax_diff = abs(tax_uploaded - tax_existing)
    if tax_diff <= 1:
        score += 10
    elif tax_existing and tax_diff <= abs(tax_existing) * 0.01:
        score += 7
    for field, first, second in (
        ("igst", igst_uploaded, igst_existing),
        ("cgst", cgst_uploaded, cgst_existing),
        ("sgst", sgst_uploaded, sgst_existing),
    ):
        if abs(first - second) > 1:
            differences.append({"field": field, "uploaded": first, "existing": second, "type": "amount_variance", "variance": first - second})

    return round((score / max_score) * 100) if max_score else 0, differences


def _books_import_run_matching_engine(
    db: Session,
    *,
    batch_id: int,
    module: str,
    client_id: int,
    financial_year_id: int,
    period_filter: dict[str, Any],
) -> dict[str, int]:
    staging_table = BOOKS_IMPORT_STAGING_TABLES[module]
    books_table = BOOKS_IMPORT_BOOKS_TABLES[module]
    date_field = "book_date" if module == "sales" else "book_voucher_date"
    staged_rows = [
        _sql_row_dict(row)
        for row in db.execute(
            text(f"SELECT * FROM {staging_table} WHERE batch_id = :batch_id ORDER BY row_number"),
            {"batch_id": batch_id},
        ).mappings().all()
    ]

    filters = ["client_id = :client_id", "financial_year_id = :financial_year_id"]
    params: dict[str, Any] = {"client_id": client_id, "financial_year_id": financial_year_id}
    if period_filter.get("returnPeriod"):
        filters.append("return_period = :return_period")
        params["return_period"] = period_filter["returnPeriod"]
    elif period_filter.get("startDate") and period_filter.get("endDate"):
        filters.append(f"{date_field} >= :start_date AND {date_field} <= :end_date")
        params["start_date"] = period_filter["startDate"]
        params["end_date"] = period_filter["endDate"]
    if period_filter.get("gstinId"):
        filters.append("gstin_id = :gstin_id")
        params["gstin_id"] = period_filter["gstinId"]
    existing_rows = [
        _sql_row_dict(row)
        for row in db.execute(
            text(f"SELECT * FROM {books_table} WHERE {' AND '.join(filters)}"),
            params,
        ).mappings().all()
    ]

    existing_by_invoice: dict[str, list[dict[str, Any]]] = {}
    for row in existing_rows:
        existing_by_invoice.setdefault(_books_import_normalize_invoice_number(row.get("invoice_number")), []).append(row)

    results = {"matched": 0, "conflict": 0, "new": 0, "duplicatesInUpload": 0}
    uploaded_invoice_ids: dict[str, list[int]] = {}
    for row in staged_rows:
        uploaded_invoice_ids.setdefault(_books_import_normalize_invoice_number(row.get("invoice_number")), []).append(int(row["id"]))
    duplicate_ids: list[int] = []
    for ids in uploaded_invoice_ids.values():
        if len(ids) > 1:
            results["duplicatesInUpload"] += len(ids) - 1
            duplicate_ids.extend(ids[1:])
    for duplicate_id in duplicate_ids:
        db.execute(
            text(f"UPDATE {staging_table} SET is_duplicate_in_upload = true WHERE id = :row_id"),
            {"row_id": duplicate_id},
        )

    matched_existing_ids: set[int] = set()
    for row in staged_rows:
        candidates = existing_by_invoice.get(_books_import_normalize_invoice_number(row.get("invoice_number")), [])
        best_match: dict[str, Any] | None = None
        best_confidence = 0
        best_differences: list[dict[str, Any]] = []
        for candidate in candidates:
            candidate_id = int(candidate["id"])
            if candidate_id in matched_existing_ids:
                continue
            confidence, differences = _books_import_match_confidence(row, candidate, module)
            if confidence > best_confidence and confidence >= 60:
                best_match = candidate
                best_confidence = confidence
                best_differences = differences

        category = "new"
        matched_id = None
        if best_match is not None:
            matched_id = int(best_match["id"])
            matched_existing_ids.add(matched_id)
            has_mismatch = any(item.get("type") == "mismatch" for item in best_differences)
            if best_confidence >= 95 and not has_mismatch:
                category = "matched"
                results["matched"] += 1
            else:
                category = "conflict"
                results["conflict"] += 1
        else:
            results["new"] += 1

        variance_taxable = _books_import_number(row.get("taxable_value"), 0.0) - _books_import_number((best_match or {}).get("taxable_value"), 0.0)
        variance_igst = _books_import_number(row.get("igst"), 0.0) - _books_import_number((best_match or {}).get("igst"), 0.0)
        variance_cgst = _books_import_number(row.get("cgst"), 0.0) - _books_import_number((best_match or {}).get("cgst"), 0.0)
        variance_sgst = _books_import_number(row.get("sgst"), 0.0) - _books_import_number((best_match or {}).get("sgst"), 0.0)
        db.execute(
            text(
                f"""
                UPDATE {staging_table}
                   SET match_category = :category,
                       match_confidence = :confidence,
                       matched_existing_id = :matched_id,
                       differences = CAST(:differences AS jsonb),
                       variance_taxable = :variance_taxable,
                       variance_igst = :variance_igst,
                       variance_cgst = :variance_cgst,
                       variance_sgst = :variance_sgst,
                       variance_total = :variance_total
                 WHERE id = :row_id
                """
            ),
            {
                "category": category,
                "confidence": best_confidence,
                "matched_id": matched_id,
                "differences": _books_import_json_dump(best_differences),
                "variance_taxable": round(variance_taxable, 2),
                "variance_igst": round(variance_igst, 2),
                "variance_cgst": round(variance_cgst, 2),
                "variance_sgst": round(variance_sgst, 2),
                "variance_total": round(variance_taxable + variance_igst + variance_cgst + variance_sgst, 2),
                "row_id": int(row["id"]),
            },
        )

    missing_items = [row for row in existing_rows if int(row["id"]) not in matched_existing_ids]
    for row in missing_items:
        db.execute(
            text(
                """
                INSERT INTO books_import_missing_items (
                    batch_id, module, existing_record_id, invoice_number, invoice_date,
                    party_name, party_gstin, taxable_value, igst, cgst, sgst, invoice_value
                ) VALUES (
                    :batch_id, :module, :existing_record_id, :invoice_number, :invoice_date,
                    :party_name, :party_gstin, :taxable_value, :igst, :cgst, :sgst, :invoice_value
                )
                """
            ),
            {
                "batch_id": batch_id,
                "module": module,
                "existing_record_id": int(row["id"]),
                "invoice_number": row.get("invoice_number"),
                "invoice_date": row.get("invoice_date"),
                "party_name": row.get("customer_name") if module == "sales" else row.get("supplier_name"),
                "party_gstin": row.get("customer_gstin") if module == "sales" else row.get("supplier_gstin"),
                "taxable_value": row.get("taxable_value"),
                "igst": row.get("igst"),
                "cgst": row.get("cgst"),
                "sgst": row.get("sgst"),
                "invoice_value": row.get("invoice_value"),
            },
        )
    return {**results, "missing": len(missing_items)}


def _books_import_stage_rows(
    *,
    db: Session,
    batch_id: int,
    module: str,
    rows: list[dict[str, Any]],
    import_mode: str,
    period_type: str,
    return_period: str | None,
    start_date: str | None,
    end_date: str | None,
) -> tuple[int, dict[str, float], list[dict[str, Any]]]:
    staging_table = BOOKS_IMPORT_STAGING_TABLES[module]
    field_list = BOOKS_IMPORT_SALES_STAGE_FIELDS if module == "sales" else BOOKS_IMPORT_PURCHASE_STAGE_FIELDS
    normalizer = _books_import_normalize_sales_row if module == "sales" else _books_import_normalize_purchase_row
    totals = {"taxable": 0.0, "igst": 0.0, "cgst": 0.0, "sgst": 0.0, "cess": 0.0}
    validation_issues: list[dict[str, Any]] = []
    date_column_candidates = ("book_date", "invoice_date", "book_voucher_date")
    column_sql = ", ".join(
        [
            "batch_id",
            "row_number",
            *field_list,
            "computed_return_period",
            "validation_errors",
            "validation_warnings",
            "is_valid",
            "is_out_of_period",
            "decision",
            "decision_reason",
        ]
    )
    value_sql = ", ".join(
        [
            ":batch_id",
            ":row_number",
            *[f":{field}" for field in field_list],
            ":computed_return_period",
            "CAST(:validation_errors AS jsonb)",
            "CAST(:validation_warnings AS jsonb)",
            ":is_valid",
            ":is_out_of_period",
            ":decision",
            ":decision_reason",
        ]
    )
    insert_sql = text(f"INSERT INTO {staging_table} ({column_sql}) VALUES ({value_sql})")
    params_list: list[dict[str, Any]] = []
    for index, raw in enumerate(rows, start=1):
        raw_row = raw if isinstance(raw, dict) else {}
        row_number = _parse_positive_int(str(raw_row.get("_source_row_number") or "")) or index
        normalized = normalizer(raw_row)
        effective_date = next((normalized.get(field) for field in date_column_candidates if normalized.get(field)), None)
        computed_return_period = _books_import_return_period(effective_date)
        errors: list[dict[str, Any]] = []
        warnings = _books_import_source_warnings(raw_row)
        default_decision = _books_import_default_decision(raw_row, normalized, module)
        is_valid = True
        is_out_of_period = False
        if default_decision.get("non_gst") and not any(item.get("field") == "party_non_gst" for item in warnings if isinstance(item, dict)):
            warnings.append({"field": "party_non_gst", "message": "Party is marked Non GST; default decision is Ignore."})
        if not effective_date:
            errors.append({"field": "date", "message": "Book/Invoice date is required"})
            is_valid = False
        if import_mode == "strict" and effective_date:
            if period_type == "month" and return_period and computed_return_period != return_period:
                is_out_of_period = True
                warnings.append(
                    {
                        "field": "date",
                        "message": f"Invoice date falls in {computed_return_period}, not selected period {return_period}",
                    }
                )
            elif period_type == "range" and start_date and end_date:
                try:
                    effective = date.fromisoformat(effective_date)
                    start = date.fromisoformat(start_date)
                    end = date.fromisoformat(end_date)
                except ValueError:
                    effective = start = end = None
                if effective and start and end and (effective < start or effective > end):
                    is_out_of_period = True
                    warnings.append({"field": "date", "message": f"Invoice date {effective_date} is outside selected range"})
        if errors:
            validation_issues.append({"row": row_number, "errors": errors})
        for key in totals:
            totals[key] += _books_import_number(normalized.get(key), 0.0)
        params = {
            "batch_id": batch_id,
            "row_number": row_number,
            "computed_return_period": computed_return_period,
            "validation_errors": _books_import_json_dump(errors),
            "validation_warnings": _books_import_json_dump(warnings),
            "is_valid": is_valid,
            "is_out_of_period": is_out_of_period,
            "decision": default_decision["decision"],
            "decision_reason": default_decision.get("reason"),
        }
        params.update({field: normalized.get(field) for field in field_list})
        params_list.append(params)
    if params_list:
        db.execute(insert_sql, params_list)
    return len(params_list), {key: round(value, 2) for key, value in totals.items()}, validation_issues


def _books_import_stage_transfers(
    *,
    db: Session,
    batch_id: int,
    module: str,
    rows: list[dict[str, Any]],
    transfer_tolerance: float,
) -> dict[str, Any]:
    transfer_items = [
        _books_import_normalize_transfer_row(row if isinstance(row, dict) else {}, index, module, transfer_tolerance)
        for index, row in enumerate(rows, start=1)
    ]
    if transfer_items:
        db.execute(
            text(
                """
                INSERT INTO books_import_transfer_items (
                    batch_id, module, row_number, voucher_id, voucher_number, voucher_date, effective_date,
                    voucher_type, reference_number, party_name, debit_total, credit_total, difference,
                    tolerance, classification_status, transfer_reason, needs_ledger_mapping, unknown_ledgers,
                    debit_ledgers, credit_ledgers, ledger_lines, source_details, validation_warnings, decision, created_at
                ) VALUES (
                    :batch_id, :module, :row_number, :voucher_id, :voucher_number, :voucher_date, :effective_date,
                    :voucher_type, :reference_number, :party_name, :debit_total, :credit_total, :difference,
                    :tolerance, :classification_status, :transfer_reason, :needs_ledger_mapping, CAST(:unknown_ledgers AS jsonb),
                    CAST(:debit_ledgers AS jsonb), CAST(:credit_ledgers AS jsonb), CAST(:ledger_lines AS jsonb),
                    CAST(:source_details AS jsonb), CAST(:validation_warnings AS jsonb), :decision, NOW()
                )
                """
            ),
            [
                {
                    **item,
                    "batch_id": batch_id,
                    "unknown_ledgers": _books_import_json_dump(item["unknown_ledgers"]),
                    "debit_ledgers": _books_import_json_dump(item["debit_ledgers"]),
                    "credit_ledgers": _books_import_json_dump(item["credit_ledgers"]),
                    "ledger_lines": _books_import_json_dump(item["ledger_lines"]),
                    "source_details": _books_import_json_dump(item["source_details"]),
                    "validation_warnings": _books_import_json_dump(item["validation_warnings"]),
                }
                for item in transfer_items
            ],
        )
    needs_review = sum(1 for item in transfer_items if item["classification_status"] == "needs_review")
    return {
        "count": len(transfer_items),
        "balanced": len(transfer_items) - needs_review,
        "needsReview": needs_review,
        "tolerance": transfer_tolerance,
    }


def _books_import_stage_json_rows(
    *,
    db: Session,
    request: Request,
    user: LocalAuthUser,
    payload: dict[str, Any],
) -> dict[str, Any]:
    client_id = _parse_positive_int(str(payload.get("clientId") or payload.get("client_id") or ""))
    financial_year_id = _parse_positive_int(str(payload.get("financialYearId") or payload.get("financial_year_id") or ""))
    module = str(payload.get("module") or "").strip().lower()
    raw_import_mode = str(payload.get("importMode") or payload.get("import_mode") or "strict").strip().lower()
    import_mode = "flexible" if raw_import_mode == "relaxed" else raw_import_mode
    period_type = str(payload.get("periodType") or payload.get("period_type") or "month").strip().lower()
    return_period = _clean_optional_text(payload.get("returnPeriod") or payload.get("return_period"))
    start_date = _books_import_date(payload.get("startDate") or payload.get("start_date"))
    end_date = _books_import_date(payload.get("endDate") or payload.get("end_date"))
    source_type = _clean_text(payload.get("sourceType") or payload.get("source_type") or "json") or "json"
    source_label = _clean_text(payload.get("sourceLabel") or payload.get("source_label") or source_type or "JSON source")
    original_filename = _clean_text(payload.get("originalFilename") or payload.get("original_filename") or source_label) or source_label
    stored_filename = _clean_text(payload.get("storedFilename") or payload.get("stored_filename"))
    raw_file_size = _parse_positive_int(str(payload.get("fileSize") or payload.get("file_size") or ""))
    file_size = raw_file_size or len(_books_import_json_dump({"rows": payload.get("rows") or [], "transferRows": payload.get("transferRows") or []}).encode("utf-8"))
    rows = payload.get("rows") if isinstance(payload.get("rows"), list) else []
    transfer_rows = payload.get("transferRows") if isinstance(payload.get("transferRows"), list) else payload.get("transfer_rows")
    transfer_rows = transfer_rows if isinstance(transfer_rows, list) else []
    transfer_tolerance = max(0.0, _books_import_number(payload.get("transferTolerance") or payload.get("transfer_tolerance"), 0.01))

    if not client_id or not financial_year_id or not module:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Client, financial year, and module are required")
    if module not in {"sales", "purchases"}:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Module must be sales or purchases")
    if import_mode not in {"strict", "flexible"}:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Import mode must be 'strict' or 'flexible'")
    if period_type not in {"month", "range"}:
        period_type = "month"
    if not rows and not transfer_rows:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="No connector rows were available for the selected scope.")

    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    company = _company_or_404(db, workspace.id, client_id)
    _seed_gst_kyc_from_rows(
        db,
        scope=ScopeSnapshot(
            workspace_id=int(workspace.id),
            workspace_name=str(getattr(workspace, "license_name", "") or ""),
            company_id=int(company.id),
            company_name=str(getattr(company, "display_name", "") or ""),
            company_gstin=_clean_text(getattr(company, "gstin", ""), uppercase=True) or None,
        ),
        rows=[row for row in rows if isinstance(row, dict)],
        default_party_type="customer" if module == "sales" else "vendor",
        source="sales_import" if module == "sales" else "purchase_import",
        block_usage=False,
        usage_label=f"Books {module.title()} staging",
    )
    resolved_gstin_id = _books_import_resolve_gstin_id(
        db,
        company,
        gstin_id=payload.get("gstinId") or payload.get("gstin_id"),
        gstin_number=payload.get("gstinNumber") or payload.get("gstin_number"),
    )

    batch_id: int | None = None
    try:
        batch_row = db.execute(
            text(
                """
                INSERT INTO books_import_batches (
                    client_id, financial_year_id, gstin_id, user_id, batch_code, module, import_mode,
                    period_type, return_period, start_date, end_date,
                    original_filename, stored_filename, file_size, status
                ) VALUES (
                    :client_id, :financial_year_id, :gstin_id, :user_id, :batch_code, :module, :import_mode,
                    :period_type, :return_period, :start_date, :end_date,
                    :original_filename, :stored_filename, :file_size, 'processing'
                )
                RETURNING *
                """
            ),
            {
                "client_id": client_id,
                "financial_year_id": financial_year_id,
                "gstin_id": resolved_gstin_id,
                "user_id": int(user.id) if getattr(user, "id", None) else None,
                "batch_code": _books_import_batch_code(),
                "module": module,
                "import_mode": import_mode,
                "period_type": period_type,
                "return_period": return_period,
                "start_date": start_date,
                "end_date": end_date,
                "original_filename": original_filename[:180],
                "stored_filename": (stored_filename or f"{source_type[:60]}:{int(time.time() * 1000)}")[:255],
                "file_size": file_size,
            },
        ).mappings().first()
        batch = _sql_row_dict(batch_row)
        batch_id = int(batch["id"])
        db.commit()

        entry_count, totals, validation_issues = _books_import_stage_rows(
            db=db,
            batch_id=batch_id,
            module=module,
            rows=rows,
            import_mode=import_mode,
            period_type=period_type,
            return_period=return_period,
            start_date=start_date,
            end_date=end_date,
        )
        transfer_summary = _books_import_stage_transfers(
            db=db,
            batch_id=batch_id,
            module=module,
            rows=transfer_rows,
            transfer_tolerance=transfer_tolerance,
        )
        match_results = _books_import_run_matching_engine(
            db,
            batch_id=batch_id,
            module=module,
            client_id=client_id,
            financial_year_id=financial_year_id,
            period_filter={"returnPeriod": return_period, "startDate": start_date, "endDate": end_date, "gstinId": resolved_gstin_id},
        )
        total_rows = entry_count + int(transfer_summary["count"])
        db.execute(
            text(
                """
                UPDATE books_import_batches
                   SET status = 'staged',
                       staged_at = NOW(),
                       total_rows = :total_rows,
                       matched_count = :matched,
                       conflict_count = :conflict,
                       missing_count = :missing,
                       new_count = :new,
                       total_taxable_value = :taxable,
                       total_igst = :igst,
                       total_cgst = :cgst,
                       total_sgst = :sgst,
                       total_cess = :cess,
                       error_details = CAST(:error_details AS jsonb)
                 WHERE id = :batch_id
                """
            ),
            {
                "total_rows": total_rows,
                "matched": match_results["matched"],
                "conflict": match_results["conflict"],
                "missing": match_results["missing"],
                "new": match_results["new"],
                "taxable": totals["taxable"],
                "igst": totals["igst"],
                "cgst": totals["cgst"],
                "sgst": totals["sgst"],
                "cess": totals["cess"],
                "error_details": _books_import_json_dump({"sourceType": source_type, "sourceLabel": source_label[:180]}),
                "batch_id": batch_id,
            },
        )
        db.commit()
        return {
            "batch": batch,
            "totalRows": total_rows,
            "matchResults": match_results,
            "validationIssues": validation_issues,
            "transferSummary": transfer_summary,
            "totals": totals,
            "sourceType": source_type,
            "sourceLabel": source_label,
        }
    except Exception as exc:
        db.rollback()
        if batch_id:
            db.execute(
                text("UPDATE books_import_batches SET status = 'error', error_message = :message WHERE id = :batch_id"),
                {"message": str(getattr(exc, "detail", exc)), "batch_id": batch_id},
            )
            db.commit()
        raise


def _books_import_stage_json_response(staged: dict[str, Any]) -> dict[str, Any]:
    match_results = staged["matchResults"]
    transfer_summary = staged["transferSummary"]
    batch = staged["batch"]
    return _http_success(
        {
            "batchId": batch["id"],
            "batchCode": batch.get("batch_code"),
            "totalRows": staged["totalRows"],
            "matched": match_results["matched"],
            "conflicts": match_results["conflict"],
            "missingInUpload": match_results["missing"],
            "newRecords": match_results["new"],
            "transferCount": transfer_summary["count"],
            "transferBalanced": transfer_summary["balanced"],
            "transferNeedsReview": transfer_summary["needsReview"],
            "transferTolerance": transfer_summary["tolerance"],
            "duplicatesInUpload": match_results["duplicatesInUpload"],
            "validationIssues": staged["validationIssues"][:10],
            "totals": staged["totals"],
            "sourceType": staged["sourceType"] or "json",
        },
        message=f"{staged['sourceLabel'] or 'Source data'} staged successfully",
    )


def _multipart_form_text(form: Any, *keys: str, default: str = "") -> str:
    for key in keys:
        value = form.get(key)
        if value is None or hasattr(value, "filename"):
            continue
        text_value = str(value).strip()
        if text_value:
            return text_value
    return default


def _books_import_store_uploaded_file(original_filename: str, content: bytes) -> str:
    safe_name = safe_cloud_file_name(original_filename, "books-import-upload")
    token = hashlib.sha1(f"{time.time_ns()}:{safe_name}".encode("utf-8")).hexdigest()[:8]
    stored_filename = f"imports/{int(time.time() * 1000)}-{token}-{safe_name}"
    uploads_root = _compliance_uploads_root()
    target = (uploads_root / stored_filename).resolve()
    try:
        target.relative_to(uploads_root)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid upload file name.") from exc
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(content)
    return stored_filename


def _books_import_upload_validation_entries(validation_issues: list[dict[str, Any]]) -> list[dict[str, Any]]:
    entries: list[dict[str, Any]] = []
    for issue in validation_issues:
        issue_errors = issue.get("errors") if isinstance(issue.get("errors"), list) else []
        for item in issue_errors:
            item = item if isinstance(item, dict) else {"message": str(item)}
            entries.append(
                {
                    "row_number": issue.get("row"),
                    "field_name": item.get("field"),
                    "error_value": None,
                    "error": item.get("message") or "Validation error",
                }
            )
    return entries


def _books_import_varchar_limits(db: Session, table_name: str) -> dict[str, int]:
    rows = db.execute(
        text(
            """
            SELECT column_name, character_maximum_length
              FROM information_schema.columns
             WHERE table_schema = 'public'
               AND table_name = :table_name
               AND data_type = 'character varying'
               AND character_maximum_length IS NOT NULL
            """
        ),
        {"table_name": table_name},
    ).mappings().all()
    return {
        str(row["column_name"]): int(row["character_maximum_length"])
        for row in rows
        if row.get("column_name") and row.get("character_maximum_length")
    }


def _books_import_fit(limits: dict[str, int], column_name: str, value: Any) -> Any:
    if value is None:
        return None
    max_length = limits.get(column_name)
    if not max_length:
        return value
    return str(value)[:max_length]


def _books_import_book_params(batch: dict[str, Any], row: dict[str, Any], module: str, limits: dict[str, int]) -> dict[str, Any]:
    base = {
        "client_id": int(batch["client_id"]),
        "financial_year_id": batch.get("financial_year_id"),
        "return_period": _books_import_fit(limits, "return_period", row.get("computed_return_period")),
        "gstin_id": batch.get("gstin_id"),
    }
    if module == "sales":
        return {
            **base,
            "invoice_number": _books_import_fit(limits, "invoice_number", row.get("invoice_number")),
            "invoice_date": row.get("invoice_date"),
            "book_date": row.get("book_date"),
            "customer_name": _books_import_fit(limits, "customer_name", row.get("customer_name")),
            "customer_gstin": _books_import_fit(limits, "customer_gstin", row.get("customer_gstin")),
            "place_of_supply": _books_import_fit(limits, "place_of_supply", row.get("place_of_supply")),
            "reverse_charge": _books_import_fit(limits, "reverse_charge", row.get("reverse_charge")),
            "applicable_tax_rate_pct": row.get("applicable_tax_rate_pct"),
            "invoice_type": _books_import_fit(limits, "invoice_type", row.get("invoice_type")),
            "note_type": _books_import_fit(limits, "note_type", row.get("note_type")),
            "ecommerce_gstin": _books_import_fit(limits, "ecommerce_gstin", row.get("ecommerce_gstin")),
            "other_amount": row.get("other_amount"),
            "sales_ledger_name": _books_import_fit(limits, "sales_ledger_name", row.get("sales_ledger_name")),
            "vch_type": _books_import_fit(limits, "vch_type", row.get("vch_type")),
            "voucher_reference": _books_import_fit(limits, "voucher_reference", row.get("voucher_reference")),
            "invoice_value": row.get("invoice_value"),
            "taxable_value": row.get("taxable_value"),
            "igst": row.get("igst"),
            "cgst": row.get("cgst"),
            "sgst": row.get("sgst"),
            "cess": row.get("cess"),
            "rate": row.get("rate"),
            "hsn_code": _books_import_fit(limits, "hsn_code", row.get("hsn_code")),
            "description": row.get("description"),
        }
    return {
        **base,
        "invoice_number": _books_import_fit(limits, "invoice_number", row.get("invoice_number")),
        "invoice_date": row.get("invoice_date"),
        "supplier_name": _books_import_fit(limits, "supplier_name", row.get("supplier_name")),
        "supplier_gstin": _books_import_fit(limits, "supplier_gstin", row.get("supplier_gstin")),
        "book_voucher_number": _books_import_fit(limits, "book_voucher_number", row.get("book_voucher_number")),
        "book_voucher_date": row.get("book_voucher_date"),
        "voucher_type": _books_import_fit(limits, "voucher_type", row.get("voucher_type")),
        "ledger_name": _books_import_fit(limits, "ledger_name", row.get("ledger_name")),
        "expense_category": _books_import_fit(limits, "expense_category", row.get("expense_category")),
        "place_of_supply": _books_import_fit(limits, "place_of_supply", row.get("place_of_supply")),
        "reverse_charge": _books_import_fit(limits, "reverse_charge", row.get("reverse_charge")),
        "applicable_tax_rate_pct": row.get("applicable_tax_rate_pct"),
        "note_type": _books_import_fit(limits, "note_type", row.get("note_type")),
        "other_amount": row.get("other_amount"),
        "boe_date": row.get("boe_date"),
        "boe_number": _books_import_fit(limits, "boe_number", row.get("boe_number")),
        "invoice_value": row.get("invoice_value"),
        "taxable_value": row.get("taxable_value"),
        "igst": row.get("igst"),
        "cgst": row.get("cgst"),
        "sgst": row.get("sgst"),
        "cess": row.get("cess"),
        "rate": row.get("rate"),
        "hsn_code": _books_import_fit(limits, "hsn_code", row.get("hsn_code")),
        "description": row.get("description"),
        "itc_eligible": row.get("itc_eligible"),
    }


def _books_import_insert_book_record(db: Session, batch: dict[str, Any], row: dict[str, Any], module: str, limits: dict[str, int]) -> int:
    params = _books_import_book_params(batch, row, module, limits)
    if module == "sales":
        sql = """
            INSERT INTO books_sales (
                client_id, financial_year_id, return_period, gstin_id,
                invoice_number, invoice_date, book_date, customer_name, customer_gstin,
                place_of_supply, reverse_charge, applicable_tax_rate_pct, invoice_type,
                note_type, ecommerce_gstin, other_amount, sales_ledger_name, vch_type,
                voucher_reference, invoice_value, taxable_value, igst, cgst, sgst, cess,
                rate, hsn_code, description
            ) VALUES (
                :client_id, :financial_year_id, :return_period, :gstin_id,
                :invoice_number, :invoice_date, :book_date, :customer_name, :customer_gstin,
                :place_of_supply, :reverse_charge, :applicable_tax_rate_pct, :invoice_type,
                :note_type, :ecommerce_gstin, :other_amount, :sales_ledger_name, :vch_type,
                :voucher_reference, :invoice_value, :taxable_value, :igst, :cgst, :sgst, :cess,
                :rate, :hsn_code, :description
            )
            RETURNING id
        """
    else:
        sql = """
            INSERT INTO books_purchases (
                client_id, financial_year_id, return_period, gstin_id,
                invoice_number, invoice_date, supplier_name, supplier_gstin,
                book_voucher_number, book_voucher_date, voucher_type, ledger_name,
                expense_category, place_of_supply, reverse_charge, applicable_tax_rate_pct,
                note_type, other_amount, boe_date, boe_number, invoice_value, taxable_value,
                igst, cgst, sgst, cess, rate, hsn_code, description, itc_eligible
            ) VALUES (
                :client_id, :financial_year_id, :return_period, :gstin_id,
                :invoice_number, :invoice_date, :supplier_name, :supplier_gstin,
                :book_voucher_number, :book_voucher_date, :voucher_type, :ledger_name,
                :expense_category, :place_of_supply, :reverse_charge, :applicable_tax_rate_pct,
                :note_type, :other_amount, :boe_date, :boe_number, :invoice_value, :taxable_value,
                :igst, :cgst, :sgst, :cess, :rate, :hsn_code, :description, :itc_eligible
            )
            RETURNING id
        """
    inserted = db.execute(text(sql), params).mappings().first()
    if not inserted:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Failed to insert books record.")
    return int(inserted["id"])


def _books_import_snapshot_existing_record(db: Session, batch: dict[str, Any], row: dict[str, Any], module: str, books_table: str) -> None:
    matched_existing_id = _parse_positive_int(str(row.get("matched_existing_id") or ""))
    if not matched_existing_id:
        return
    snapshot = db.execute(
        text(f"SELECT to_jsonb(t.*) AS snapshot FROM {books_table} t WHERE t.id = :record_id LIMIT 1"),
        {"record_id": matched_existing_id},
    ).mappings().first()
    if not snapshot or not snapshot.get("snapshot"):
        return
    db.execute(
        text(
            """
            INSERT INTO books_import_update_snapshots (
                batch_id, module, target_table, target_record_id, old_data, created_at
            ) VALUES (
                :batch_id, :module, :target_table, :target_record_id, CAST(:old_data AS jsonb), NOW()
            )
            ON CONFLICT (batch_id, target_table, target_record_id) DO NOTHING
            """
        ),
        {
            "batch_id": int(batch["id"]),
            "module": module,
            "target_table": books_table,
            "target_record_id": matched_existing_id,
            "old_data": _books_import_json_dump(snapshot["snapshot"]),
        },
    )


def _books_import_update_book_record(
    db: Session,
    batch: dict[str, Any],
    row: dict[str, Any],
    module: str,
    limits: dict[str, int],
) -> int:
    matched_existing_id = _parse_positive_int(str(row.get("matched_existing_id") or ""))
    if not matched_existing_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Conflict row is missing a matched existing record.")
    params = _books_import_book_params(batch, row, module, limits)
    params["record_id"] = matched_existing_id
    if module == "sales":
        sql = """
            UPDATE books_sales SET
                return_period = :return_period,
                gstin_id = :gstin_id,
                invoice_number = :invoice_number,
                invoice_date = :invoice_date,
                book_date = :book_date,
                customer_name = :customer_name,
                customer_gstin = :customer_gstin,
                place_of_supply = :place_of_supply,
                reverse_charge = :reverse_charge,
                applicable_tax_rate_pct = :applicable_tax_rate_pct,
                invoice_type = :invoice_type,
                note_type = :note_type,
                ecommerce_gstin = :ecommerce_gstin,
                other_amount = :other_amount,
                sales_ledger_name = :sales_ledger_name,
                vch_type = :vch_type,
                voucher_reference = :voucher_reference,
                invoice_value = :invoice_value,
                taxable_value = :taxable_value,
                igst = :igst,
                cgst = :cgst,
                sgst = :sgst,
                cess = :cess,
                rate = :rate,
                hsn_code = :hsn_code,
                description = :description
             WHERE id = :record_id
        """
    else:
        sql = """
            UPDATE books_purchases SET
                return_period = :return_period,
                gstin_id = :gstin_id,
                invoice_number = :invoice_number,
                invoice_date = :invoice_date,
                supplier_name = :supplier_name,
                supplier_gstin = :supplier_gstin,
                book_voucher_number = :book_voucher_number,
                book_voucher_date = :book_voucher_date,
                voucher_type = :voucher_type,
                ledger_name = :ledger_name,
                expense_category = :expense_category,
                place_of_supply = :place_of_supply,
                reverse_charge = :reverse_charge,
                applicable_tax_rate_pct = :applicable_tax_rate_pct,
                note_type = :note_type,
                other_amount = :other_amount,
                boe_date = :boe_date,
                boe_number = :boe_number,
                invoice_value = :invoice_value,
                taxable_value = :taxable_value,
                igst = :igst,
                cgst = :cgst,
                sgst = :sgst,
                cess = :cess,
                rate = :rate,
                hsn_code = :hsn_code,
                description = :description,
                itc_eligible = :itc_eligible
             WHERE id = :record_id
        """
    result = db.execute(text(sql), params)
    if int(result.rowcount or 0) == 0:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Matched books record was not found.")
    return matched_existing_id


def _books_import_count_update(db: Session, sql: str, params: dict[str, Any]) -> int:
    rows = db.execute(text(sql), params).mappings().all()
    return len(rows)


def _books_import_json_object(value: Any) -> dict[str, Any]:
    if isinstance(value, dict):
        return value
    if not isinstance(value, str) or not value.strip():
        return {}
    try:
        parsed = json.loads(value)
    except json.JSONDecodeError:
        return {}
    return parsed if isinstance(parsed, dict) else {}


def _books_import_batch_or_404(
    db: Session,
    request: Request,
    user: LocalAuthUser,
    batch_id: int,
) -> dict[str, Any]:
    parsed_batch_id = _parse_positive_int(str(batch_id or ""))
    if not parsed_batch_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid batch id.")
    row = db.execute(
        text(
            """
            SELECT b.*, c.workspace_id, u.name AS user_name, u.email AS user_email
              FROM books_import_batches b
              LEFT JOIN clients c ON c.id = b.client_id
              LEFT JOIN users u ON u.id = b.user_id
             WHERE b.id = :batch_id
            """
        ),
        {"batch_id": parsed_batch_id},
    ).mappings().first()
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Batch not found")
    batch = _sql_row_dict(row)
    client_id = _parse_positive_int(str(batch.get("client_id") or ""))
    if not client_id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Access denied for client scope.")
    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    company = _company_or_404(db, workspace.id, client_id)
    batch["workspace_id"] = batch.get("workspace_id") or int(workspace.id)
    batch["_company_id"] = int(company.id)
    return batch


def _books_import_page(query: Any, *, default_limit: int = 50, max_limit: int = 500) -> tuple[int, int, int]:
    page = _parse_page(query.get("page"))
    limit = _parse_page_size(query.get("limit"), default=default_limit, maximum=max_limit)
    offset = (page - 1) * limit
    return page, limit, offset


def _books_import_search_clause(alias: str, search: Any, params: dict[str, Any], *extra_expressions: str) -> str:
    text_value = str(search or "").strip()
    if not text_value:
        return ""
    params["search"] = f"%{text_value}%"
    clauses = [f"to_jsonb({alias})::text ILIKE :search"]
    clauses.extend(f"COALESCE({expression}::text, '') ILIKE :search" for expression in extra_expressions)
    return f" AND ({' OR '.join(clauses)})"


def _books_import_staging_issue_clause(alias: str = "s") -> str:
    return (
        f" AND ({alias}.is_valid = false OR {alias}.is_out_of_period = true "
        f"OR {alias}.is_duplicate_in_upload = true "
        f"OR jsonb_array_length(COALESCE({alias}.validation_warnings, '[]'::jsonb)) > 0)"
    )


def _books_import_source_info(batch: dict[str, Any]) -> dict[str, str]:
    details = _books_import_json_object(batch.get("error_details"))
    source_type = _clean_text(details.get("sourceType") or details.get("source_type"))
    stored_filename = str(batch.get("stored_filename") or "")
    if not source_type and stored_filename.startswith("tally_connector:"):
        source_type = "tally_connector"
    source_label = _clean_text(details.get("sourceLabel") or details.get("source_label") or batch.get("original_filename"))
    normalized_source = "tally_connector" if source_type == "tally_connector" else (source_type or "file")
    return {
        "source_type": normalized_source,
        "source_label": source_label or ("Tally Connector" if normalized_source == "tally_connector" else "Excel / CSV Upload"),
        "how_imported": "Tally Connector" if normalized_source == "tally_connector" else "Excel / CSV Upload",
    }


def _books_import_result_base_cte(batch: dict[str, Any]) -> str:
    module = str(batch.get("module") or "").strip()
    staging_table = BOOKS_IMPORT_STAGING_TABLES.get(module, "books_import_staging_purchases")
    books_table = BOOKS_IMPORT_BOOKS_TABLES.get(module, "books_purchases")
    return f"""
    WITH result_rows AS (
      SELECT
        'staged'::text AS record_scope,
        COALESCE(s.final_status, 'pending')::text AS result_status,
        COALESCE(s.row_number, s.id) AS result_sort,
        s.id AS result_id,
        to_jsonb(s)
          || jsonb_build_object(
            'record_scope', 'staged',
            'final_status', COALESCE(s.final_status, 'pending'),
            'result_status', COALESCE(s.final_status, 'pending'),
            'decision_by_name', COALESCE(u.name, u.email),
            'existing_record', CASE WHEN s.matched_existing_id IS NOT NULL THEN to_jsonb(e) ELSE NULL END
          ) AS payload
      FROM {staging_table} s
      LEFT JOIN {books_table} e ON e.id = s.matched_existing_id
      LEFT JOIN users u ON u.id = s.decision_by
      WHERE s.batch_id = :batch_id

      UNION ALL

      SELECT
        'missing_in_upload'::text AS record_scope,
        COALESCE(
          m.final_status,
          CASE
            WHEN COALESCE(m.decision, 'pending') IN ('pending', 'keep') THEN 'ignored'
            ELSE 'flagged'
          END
        )::text AS result_status,
        COALESCE(m.id, 0) + 100000000 AS result_sort,
        m.id AS result_id,
        to_jsonb(m)
          || jsonb_build_object(
            'record_scope', 'missing_in_upload',
            'match_category', 'missing_in_upload',
            'final_status', COALESCE(
              m.final_status,
              CASE
                WHEN COALESCE(m.decision, 'pending') IN ('pending', 'keep') THEN 'ignored'
                ELSE 'flagged'
              END
            ),
            'result_status', COALESCE(
              m.final_status,
              CASE
                WHEN COALESCE(m.decision, 'pending') IN ('pending', 'keep') THEN 'ignored'
                ELSE 'flagged'
              END
            ),
            'decision_by_name', COALESCE(u.name, u.email),
            'existing_record', NULL
          ) AS payload
      FROM books_import_missing_items m
      LEFT JOIN users u ON u.id = m.decision_by
      WHERE m.batch_id = :batch_id

      UNION ALL

      SELECT
        'transfer'::text AS record_scope,
        COALESCE(t.final_status, 'pending')::text AS result_status,
        COALESCE(t.row_number, t.id) + 200000000 AS result_sort,
        t.id AS result_id,
        to_jsonb(t)
          || jsonb_build_object(
            'record_scope', 'transfer',
            'match_category', 'transfer',
            'final_status', COALESCE(t.final_status, 'pending'),
            'result_status', COALESCE(t.final_status, 'pending'),
            'decision_by_name', COALESCE(u.name, u.email),
            'existing_record', NULL
          ) AS payload
      FROM books_import_transfer_items t
      LEFT JOIN users u ON u.id = t.decision_by
      WHERE t.batch_id = :batch_id
    )
    """


def _books_import_result_where(params: dict[str, Any], *, status_filter: str, search: str) -> str:
    clauses: list[str] = []
    if status_filter != "all":
        params["result_status"] = status_filter
        clauses.append("result_status = :result_status")
    if search:
        params["result_search"] = f"%{search}%"
        clauses.append("payload::text ILIKE :result_search")
    return f"WHERE {' AND '.join(clauses)}" if clauses else ""


def _books_import_result_summary(db: Session, batch: dict[str, Any]) -> dict[str, int]:
    params = {"batch_id": int(batch["id"])}
    rows = db.execute(
        text(
            f"""
            {_books_import_result_base_cte(batch)}
            SELECT result_status, COUNT(*)::int AS count
              FROM result_rows
             GROUP BY result_status
            """
        ),
        params,
    ).mappings().all()
    summary = {"all": 0, "imported": 0, "updated": 0, "ignored": 0, "flagged": 0, "pending": 0}
    for row in rows:
        key = str(row.get("result_status") or "")
        count = int(row.get("count") or 0)
        summary[key] = count
        summary["all"] += count
    return summary


def _books_import_result_rows(
    db: Session,
    batch: dict[str, Any],
    *,
    status_filter: str = "all",
    search: str = "",
    page: int = 1,
    limit: int = 50,
    include_pagination: bool = True,
) -> dict[str, Any]:
    final_status = status_filter if status_filter in BOOKS_IMPORT_RESULT_STATUS_VALUES else "all"
    params: dict[str, Any] = {"batch_id": int(batch["id"])}
    where_sql = _books_import_result_where(params, status_filter=final_status, search=search)
    cte = _books_import_result_base_cte(batch)
    source_info = _books_import_source_info(batch)
    total: int | None = None
    if include_pagination:
        total_row = db.execute(
            text(
                f"""
                {cte}
                SELECT COUNT(*)::int AS total
                  FROM result_rows
                {where_sql}
                """
            ),
            params,
        ).mappings().first()
        total = int((total_row or {}).get("total") or 0)
        params["limit"] = limit
        params["offset"] = (max(1, page) - 1) * limit
        pagination_sql = "LIMIT :limit OFFSET :offset"
    else:
        pagination_sql = ""

    rows = db.execute(
        text(
            f"""
            {cte}
            SELECT payload
              FROM result_rows
            {where_sql}
             ORDER BY result_sort NULLS LAST, record_scope, result_id
            {pagination_sql}
            """
        ),
        params,
    ).mappings().all()
    fallback_decision_by = batch.get("user_name") or batch.get("user_email") or (
        f"User #{batch.get('user_id')}" if batch.get("user_id") else None
    )
    fallback_decision_at = (
        batch.get("completed_at")
        or batch.get("applied_at")
        or batch.get("reviewed_at")
        or batch.get("staged_at")
        or batch.get("created_at")
    )
    records: list[dict[str, Any]] = []
    for row in rows:
        payload = _books_import_json_object(row.get("payload"))
        resolved_status = payload.get("final_status") or payload.get("result_status")
        payload["decision_by_name"] = payload.get("decision_by_name") or payload.get("decision_by") or fallback_decision_by
        if not payload.get("decision_at") and resolved_status and resolved_status != "pending":
            payload["decision_at"] = fallback_decision_at
        payload.update(source_info)
        payload["batch_code"] = batch.get("batch_code")
        payload["module"] = batch.get("module")
        records.append(payload)
    return {"records": records, "total": total, "sourceInfo": source_info}


def _books_import_export_value(row: dict[str, Any], *keys: str) -> Any:
    for key in keys:
        value = row.get(key)
        if value is not None and value != "":
            return value
    return ""


def _books_import_result_export_row(row: dict[str, Any]) -> dict[str, Any]:
    return {
        "Batch Code": row.get("batch_code") or "",
        "Module": row.get("module") or "",
        "How Imported": row.get("how_imported") or "",
        "Source Details": row.get("source_label") or "",
        "Record Scope": row.get("record_scope") or "",
        "Final Status": row.get("final_status") or row.get("result_status") or "",
        "Row Number": row.get("row_number") or "",
        "Staging ID": row.get("id") or "",
        "Books Result ID": row.get("final_result_id") or row.get("existing_record_id") or "",
        "Invoice Number": row.get("invoice_number") or "",
        "Invoice Date": row.get("invoice_date") or "",
        "Book Date": _books_import_export_value(row, "book_date", "book_voucher_date"),
        "Party Name": _books_import_export_value(row, "customer_name", "supplier_name", "party_name"),
        "Party GSTIN": _books_import_export_value(row, "customer_gstin", "supplier_gstin", "party_gstin"),
        "Place of Supply": row.get("place_of_supply") or "",
        "Invoice Type": row.get("invoice_type") or "",
        "Note Type": row.get("note_type") or "",
        "Voucher Type": _books_import_export_value(row, "vch_type", "voucher_type"),
        "Reference": _books_import_export_value(row, "voucher_reference", "book_voucher_number"),
        "Return Period": row.get("computed_return_period") or "",
        "Invoice Value": row.get("invoice_value") or "",
        "Taxable Value": row.get("taxable_value") or "",
        "IGST": row.get("igst") or "",
        "CGST": row.get("cgst") or "",
        "SGST": row.get("sgst") or "",
        "Cess": row.get("cess") or "",
        "Match Category": row.get("match_category") or "",
        "Match Confidence": row.get("match_confidence") or "",
        "Decision": row.get("decision") or "",
        "Reason": row.get("decision_reason") or "",
        "Updated By": row.get("decision_by_name") or row.get("decision_by") or "",
        "Updated At": row.get("decision_at") or "",
        "Valid": "" if row.get("is_valid") is None else row.get("is_valid"),
        "Out of Period": "" if row.get("is_out_of_period") is None else row.get("is_out_of_period"),
        "Duplicate in Upload": "" if row.get("is_duplicate_in_upload") is None else row.get("is_duplicate_in_upload"),
        "Validation Errors": _export_scalar(row.get("validation_errors") or []),
        "Validation Warnings": _export_scalar(row.get("validation_warnings") or []),
        "Differences": _export_scalar(row.get("differences") or []),
        "Existing Record": _export_scalar(row.get("existing_record") or None),
    }


def _books_import_template_workbook(module_key: str) -> Any:
    try:
        from openpyxl import Workbook
        from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
        from openpyxl.utils import get_column_letter
        from openpyxl.worksheet.datavalidation import DataValidation
    except ImportError as exc:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=f"openpyxl unavailable: {exc}") from exc

    invoice_types_sales = [
        "Regular B2B",
        "SEZ with payment",
        "SEZ without payment",
        "Deemed Exports",
        "Exports with payment",
        "Exports without payment",
        "B2C (Large)",
        "B2C (Small)",
        "Reverse Charge B2B",
    ]
    place_of_supply = [
        "01 - Jammu & Kashmir",
        "02 - Himachal Pradesh",
        "03 - Punjab",
        "04 - Chandigarh",
        "05 - Uttarakhand",
        "06 - Haryana",
        "07 - Delhi",
        "08 - Rajasthan",
        "09 - Uttar Pradesh",
        "10 - Bihar",
        "11 - Sikkim",
        "12 - Arunachal Pradesh",
        "13 - Nagaland",
        "14 - Manipur",
        "15 - Mizoram",
        "16 - Tripura",
        "17 - Meghalaya",
        "18 - Assam",
        "19 - West Bengal",
        "20 - Jharkhand",
        "21 - Odisha",
        "22 - Chhattisgarh",
        "23 - Madhya Pradesh",
        "24 - Gujarat",
        "26 - Dadra & Nagar Haveli and Daman & Diu",
        "27 - Maharashtra",
        "28 - Andhra Pradesh",
        "29 - Karnataka",
        "30 - Goa",
        "31 - Lakshadweep",
        "32 - Kerala",
        "33 - Tamil Nadu",
        "34 - Puducherry",
        "35 - Andaman & Nicobar Islands",
        "36 - Telangana",
        "37 - Andhra Pradesh (New)",
        "38 - Ladakh",
        "97 - Other Territory",
        "96 - Other Country",
    ]
    reverse_charge = ["Y", "N"]
    note_types = ["Invoice", "Debit Note", "Credit Note"]
    itc_eligible = ["Yes", "No"]
    itc_classification = ["Inputs", "Capital Goods", "Input Services", "Ineligible"]
    sales_columns = [
        ("invoice_number", 22, None),
        ("invoice_date", 15, None),
        ("customer_gstin", 20, None),
        ("customer_name", 32, None),
        ("invoice_type", 24, "invoice_types_sales"),
        ("place_of_supply", 34, "place_of_supply"),
        ("reverse_charge", 16, "reverse_charge"),
        ("applicable_tax_rate_pct", 22, None),
        ("taxable_value", 16, None),
        ("igst", 12, None),
        ("cgst", 12, None),
        ("sgst", 12, None),
        ("cess", 12, None),
        ("invoice_value", 16, None),
        ("note_type", 16, "note_types"),
        ("original_invoice_number", 24, None),
        ("original_invoice_date", 22, None),
        ("ecommerce_gstin", 20, None),
        ("sales_ledger_name", 22, None),
        ("voucher_reference", 20, None),
        ("voucher_type", 18, None),
        ("remarks", 30, None),
    ]
    purchase_columns = [
        ("invoice_number", 22, None),
        ("invoice_date", 15, None),
        ("supplier_gstin", 20, None),
        ("supplier_name", 32, None),
        ("invoice_type", 16, None),
        ("place_of_supply", 34, "place_of_supply"),
        ("reverse_charge", 16, "reverse_charge"),
        ("applicable_tax_rate_pct", 22, None),
        ("taxable_value", 16, None),
        ("igst", 12, None),
        ("cgst", 12, None),
        ("sgst", 12, None),
        ("cess", 12, None),
        ("invoice_value", 16, None),
        ("note_type", 16, "note_types"),
        ("original_invoice_number", 24, None),
        ("original_invoice_date", 22, None),
        ("itc_eligible", 14, "itc_eligible"),
        ("itc_classification", 22, "itc_classification"),
        ("purchase_ledger_name", 22, None),
        ("voucher_reference", 20, None),
        ("voucher_type", 18, None),
        ("remarks", 30, None),
    ]
    sample_sales = {
        "invoice_number": "INV-001",
        "invoice_date": "2025-04-01",
        "customer_gstin": "29AABCT1332L1ZV",
        "customer_name": "Sample Customer Pvt Ltd",
        "invoice_type": "Regular B2B",
        "place_of_supply": "29 - Karnataka",
        "reverse_charge": "N",
        "taxable_value": 100000,
        "igst": 0,
        "cgst": 9000,
        "sgst": 9000,
        "cess": 0,
        "invoice_value": 118000,
        "note_type": "Invoice",
        "sales_ledger_name": "Sales",
        "voucher_type": "Sales",
    }
    sample_purchases = {
        "invoice_number": "BILL-001",
        "invoice_date": "2025-04-01",
        "supplier_gstin": "27AABCT1332L1ZV",
        "supplier_name": "Sample Supplier Pvt Ltd",
        "invoice_type": "B2B",
        "place_of_supply": "27 - Maharashtra",
        "reverse_charge": "N",
        "taxable_value": 100000,
        "igst": 0,
        "cgst": 9000,
        "sgst": 9000,
        "cess": 0,
        "invoice_value": 118000,
        "note_type": "Invoice",
        "itc_eligible": "Yes",
        "itc_classification": "Inputs",
        "purchase_ledger_name": "Purchases",
        "voucher_type": "Purchase",
    }
    list_values = {
        "invoice_types_sales": invoice_types_sales,
        "place_of_supply": place_of_supply,
        "reverse_charge": reverse_charge,
        "note_types": note_types,
        "itc_eligible": itc_eligible,
        "itc_classification": itc_classification,
    }
    columns = sales_columns if module_key == "sales" else purchase_columns
    sample = sample_sales if module_key == "sales" else sample_purchases
    workbook = Workbook()
    sheet = workbook.active
    sheet.title = "Sales" if module_key == "sales" else "Purchases"
    lists_sheet = workbook.create_sheet("_Lists")
    lists_sheet.sheet_state = "veryHidden"
    for list_index, values in enumerate(list_values.values(), start=1):
        for row_index, value in enumerate(values, start=1):
            lists_sheet.cell(row=row_index, column=list_index, value=value)

    header_fill = PatternFill("solid", fgColor="FF37474F")
    dropdown_fill = PatternFill("solid", fgColor="FF6A1B9A")
    sample_fill = PatternFill("solid", fgColor="FFF3E5F5")
    bottom_border = Border(bottom=Side(style="thin", color="FFFFFFFF"))
    for column_index, (key, width, list_key) in enumerate(columns, start=1):
        cell = sheet.cell(row=1, column=column_index, value=key)
        cell.font = Font(bold=True, color="FFFFFFFF", size=10)
        cell.fill = dropdown_fill if list_key else header_fill
        cell.alignment = Alignment(horizontal="center", vertical="center")
        cell.border = bottom_border
        sheet.column_dimensions[get_column_letter(column_index)].width = width
        sample_cell = sheet.cell(row=2, column=column_index, value=sample.get(key, ""))
        sample_cell.fill = sample_fill
        sample_cell.font = Font(color="FF757575", italic=True, size=10)
        if list_key:
            list_column = list(list_values).index(list_key) + 1
            list_letter = get_column_letter(list_column)
            validation = DataValidation(
                type="list",
                formula1=f"='_Lists'!${list_letter}$1:${'$'}{list_letter}${'$'}{len(list_values[list_key])}",
                allow_blank=True,
                showErrorMessage=True,
                errorTitle="Select a valid value",
                error=f'Please select a value from the dropdown list for "{key}".',
            )
            sheet.add_data_validation(validation)
            validation.add(f"{get_column_letter(column_index)}2:{get_column_letter(column_index)}1000")
    hint_cell = sheet.cell(row=3, column=1, value="Delete this sample row before uploading. Purple columns have dropdowns.")
    hint_cell.font = Font(italic=True, color="FF757575", size=9)
    sheet.merge_cells(start_row=3, start_column=1, end_row=3, end_column=len(columns))
    sheet.freeze_panes = "A2"
    return workbook


REVIEW_WORKBOOK_DECISIONS = ["Import", "Ignore", "Transfer entry"]


def _review_workbook_cell_text(cell: Any) -> str:
    if not cell:
        return ""
    value = cell.value
    if value is None:
        return ""
    if isinstance(value, (date, datetime)):
        return value.isoformat()[:10]
    return str(value).strip()


def _review_workbook_header_key(value: Any) -> str:
    return re.sub(r"[^a-z0-9]+", "_", str(value or "").strip().lower()).strip("_")


def _review_workbook_positive_int(value: Any) -> int | None:
    if value is None or value == "":
        return None
    if isinstance(value, int):
        return value if value > 0 else None
    if isinstance(value, float) and value.is_integer():
        return int(value) if value > 0 else None
    text_value = str(value).strip()
    if re.fullmatch(r"\d+(\.0+)?", text_value):
        return int(float(text_value))
    return _parse_positive_int(text_value)


def _normalize_review_workbook_decision(value: Any) -> str:
    normalized = re.sub(r"[_-]+", " ", str(value or "").strip().lower())
    if not normalized:
        return ""
    if normalized in {"import", "imported", "accept uploaded", "replace"}:
        return "Import"
    if normalized in {"ignore", "skip", "skip ignore", "skip/ignore", "ignored", "keep", "keep existing", "no action"}:
        return "Ignore"
    if normalized in {"transfer", "transfer entry", "confirm transfer", "confirm as transfer"}:
        return "Transfer entry"
    return ""


def _review_decision_from_internal(scope: str, row: dict[str, Any]) -> str:
    record_scope = str(scope or "").strip().lower()
    category = str(row.get("match_category") or "").strip().lower()
    decision = str(row.get("decision") or "pending").strip().lower()
    if record_scope == "transfer":
        if decision == "confirm_transfer":
            return "Transfer entry"
        if decision == "not_transfer":
            return "Ignore"
        return "Transfer entry" if row.get("classification_status") == "balanced" else ""
    if record_scope == "missing":
        return "Ignore" if decision in {"pending", "keep"} else ""
    if category == "new":
        if decision == "skip":
            return "Ignore"
        if decision == "hold":
            return ""
        return "Import"
    if category == "matched":
        return "Ignore"
    if category == "conflict":
        if decision == "accept_uploaded":
            return "Import"
        if decision in {"keep_existing", "skip", "reject", "mark_duplicate"}:
            return "Ignore"
    return ""


def _review_workbook_decision_to_internal(*, scope: str, match_category: str, decision: str) -> dict[str, Any]:
    record_scope = str(scope or "").strip().lower()
    category = str(match_category or "").strip().lower()
    label = _normalize_review_workbook_decision(decision)
    if not label:
        return {"decision": None, "table_type": None, "error": "Decision must be Import, Ignore, or Transfer entry."}
    if record_scope == "transfer":
        if label == "Transfer entry":
            return {"decision": "confirm_transfer", "table_type": "transfer"}
        if label == "Ignore":
            return {"decision": "not_transfer", "table_type": "transfer"}
        return {"decision": None, "table_type": "transfer", "error": "Import is not valid for transfer records."}
    if record_scope == "missing":
        if label == "Ignore":
            return {"decision": "keep", "table_type": "missing"}
        return {
            "decision": None,
            "table_type": "missing",
            "error": f"{label} is not valid for records missing from connector/upload.",
        }
    if record_scope not in {"entry", "staged"}:
        return {"decision": None, "table_type": None, "error": "Record Scope must be Entry, Missing, or Transfer."}
    if label == "Transfer entry":
        return {"decision": None, "table_type": "staged", "error": "Transfer entry is valid only for transfer records."}
    if category == "new":
        return {"decision": "import" if label == "Import" else "skip", "table_type": "staged"}
    if category == "conflict":
        return {"decision": "accept_uploaded" if label == "Import" else "keep_existing", "table_type": "staged"}
    if category == "matched":
        if label == "Ignore":
            return {"decision": "pending", "table_type": "staged"}
        return {"decision": None, "table_type": "staged", "error": "Import is not valid for already matched records."}
    return {"decision": None, "table_type": "staged", "error": f"Unsupported match category: {match_category or '-'}."}


def _review_workbook_value(row: dict[str, Any], *keys: str) -> Any:
    for key in keys:
        value = row.get(key)
        if value is not None and value != "":
            return value
    return ""


def _review_workbook_parse_value(value: Any) -> Any:
    if value is None or value == "":
        return None
    if isinstance(value, str):
        text_value = value.strip()
        if not text_value:
            return None
        try:
            return json.loads(text_value)
        except json.JSONDecodeError:
            return text_value
    return value


def _review_workbook_issue_text(issue: Any) -> str:
    parsed = _review_workbook_parse_value(issue)
    if parsed is None or parsed == "":
        return ""
    if isinstance(parsed, list):
        return "; ".join(filter(None, (_review_workbook_issue_text(item) for item in parsed)))
    if not isinstance(parsed, dict):
        return str(parsed)
    details = _review_workbook_parse_value(parsed.get("details")) or {}
    nested = details.get("exceptions") if isinstance(details, dict) else None
    if not isinstance(nested, list):
        nested = parsed.get("exceptions")
    if isinstance(nested, list) and nested:
        return "; ".join(filter(None, (_review_workbook_issue_text(item) for item in nested)))
    message = parsed.get("message") or parsed.get("why") or parsed.get("issue") or parsed.get("error") or parsed.get("reason")
    field = parsed.get("field") or parsed.get("column") or parsed.get("key")
    severity = parsed.get("severity")
    parts = [str(item) for item in (field, message) if item]
    if severity and message != severity:
        parts.append(f"Severity: {severity}")
    return " - ".join(parts) if parts else _export_scalar(parsed)


def _review_workbook_issue_list(value: Any) -> str:
    parsed = _review_workbook_parse_value(value)
    if parsed is None or parsed == "":
        return ""
    items = parsed if isinstance(parsed, list) else [parsed]
    return "; ".join(filter(None, (_review_workbook_issue_text(item) for item in items)))


def _review_workbook_source_detail(row: dict[str, Any], *keys: str) -> Any:
    details = _books_import_json_object(row.get("source_details"))
    for key in keys:
        value = details.get(key)
        if value is not None and value != "":
            return value
    return ""


def _review_workbook_voucher_number(row: dict[str, Any]) -> Any:
    return _review_workbook_value(
        row,
        "voucher_number",
        "book_voucher_number",
        "voucher_reference",
        "reference_number",
        "invoice_number",
    ) or _review_workbook_source_detail(row, "voucher_number", "voucherNumber", "voucherNo", "number")


def _review_workbook_voucher_date(row: dict[str, Any]) -> Any:
    return _review_workbook_value(
        row,
        "voucher_date",
        "book_voucher_date",
        "book_date",
        "invoice_date",
    ) or _review_workbook_source_detail(row, "voucher_date", "voucherDate", "date")


def _review_workbook_debit_total(batch: dict[str, Any], scope: str, row: dict[str, Any]) -> Any:
    direct = _review_workbook_value(row, "debit_total")
    if direct != "":
        return direct
    if scope == "transfer":
        return ""
    return _review_workbook_value(row, "invoice_value") if batch.get("module") == "purchases" else ""


def _review_workbook_credit_total(batch: dict[str, Any], scope: str, row: dict[str, Any]) -> Any:
    direct = _review_workbook_value(row, "credit_total")
    if direct != "":
        return direct
    if scope == "transfer":
        return ""
    return _review_workbook_value(row, "invoice_value") if batch.get("module") in {"sales", "purchases"} else ""


def _review_workbook_row(*, batch: dict[str, Any], source_info: dict[str, str], scope: str, row: dict[str, Any]) -> dict[str, Any]:
    record_scope = "Missing" if scope == "missing" else "Transfer" if scope == "transfer" else "Entry"
    match_category = "missing_in_upload" if scope == "missing" else "transfer" if scope == "transfer" else row.get("match_category") or ""
    fallback_decision_by = batch.get("user_name") or batch.get("user_email") or (
        f"User #{batch.get('user_id')}" if batch.get("user_id") else ""
    )
    fallback_decision_at = batch.get("reviewed_at") or batch.get("staged_at") or batch.get("created_at") or ""
    return {
        "Batch ID": batch.get("id"),
        "Batch Code": batch.get("batch_code") or "",
        "Module": batch.get("module") or "",
        "How Imported": source_info.get("how_imported") or "",
        "Record Scope": record_scope,
        "Record ID": row.get("id") or "",
        "Row Number": row.get("row_number") or "",
        "Match Category": match_category,
        "Decision": _review_decision_from_internal(scope, row),
        "Reason": row.get("decision_reason") or "",
        "Current Internal Decision": row.get("decision") or "",
        "Updated By": row.get("decision_by_name") or row.get("decision_by") or fallback_decision_by,
        "Updated At": row.get("decision_at") or fallback_decision_at,
        "Invoice Number": _review_workbook_value(row, "invoice_number"),
        "Invoice Date": _review_workbook_value(row, "invoice_date"),
        "Book Date": _review_workbook_value(row, "book_date", "book_voucher_date"),
        "Voucher Number": _review_workbook_voucher_number(row),
        "Voucher Date": _review_workbook_voucher_date(row),
        "Voucher Type": _review_workbook_value(row, "vch_type", "voucher_type"),
        "Reference": _review_workbook_value(row, "voucher_reference", "reference_number", "book_voucher_number"),
        "Party Name": _review_workbook_value(row, "customer_name", "supplier_name", "party_name"),
        "Party GSTIN": _review_workbook_value(row, "customer_gstin", "supplier_gstin", "party_gstin"),
        "Place of Supply": row.get("place_of_supply") or "",
        "Invoice Type": row.get("invoice_type") or "",
        "Note Type": row.get("note_type") or "",
        "Invoice Value": _review_workbook_value(row, "invoice_value"),
        "Taxable Value": _review_workbook_value(row, "taxable_value"),
        "IGST": _review_workbook_value(row, "igst"),
        "CGST": _review_workbook_value(row, "cgst"),
        "SGST": _review_workbook_value(row, "sgst"),
        "Cess": _review_workbook_value(row, "cess"),
        "Debit Total": _review_workbook_debit_total(batch, scope, row),
        "Credit Total": _review_workbook_credit_total(batch, scope, row),
        "Difference": _review_workbook_value(row, "difference", "variance_total"),
        "Transfer Status": row.get("classification_status") or "",
        "Transfer Reason": row.get("transfer_reason") or "",
        "Needs Ledger Mapping": "" if row.get("needs_ledger_mapping") is None else row.get("needs_ledger_mapping"),
        "Unknown Ledgers": _export_scalar(row.get("unknown_ledgers") or ""),
        "Valid": "" if row.get("is_valid") is None else row.get("is_valid"),
        "Validation Errors": _review_workbook_issue_list(row.get("validation_errors") or []),
        "Validation Warnings": _review_workbook_issue_list(row.get("validation_warnings") or []),
        "Differences": _review_workbook_issue_list(row.get("differences") or []),
    }


def _review_workbook_rows(db: Session, batch: dict[str, Any]) -> list[dict[str, Any]]:
    module = str(batch.get("module") or "")
    staging_table = BOOKS_IMPORT_STAGING_TABLES.get(module, "books_import_staging_purchases")
    books_table = BOOKS_IMPORT_BOOKS_TABLES.get(module, "books_purchases")
    params = {"batch_id": int(batch["id"])}
    staged = db.execute(
        text(
            f"""
            SELECT s.*, COALESCE(u.name, u.email) AS decision_by_name,
                   CASE WHEN s.matched_existing_id IS NOT NULL THEN to_jsonb(e) ELSE NULL END AS existing_record
              FROM {staging_table} s
              LEFT JOIN {books_table} e ON e.id = s.matched_existing_id
              LEFT JOIN users u ON u.id = s.decision_by
             WHERE s.batch_id = :batch_id
             ORDER BY s.row_number ASC, s.id ASC
            """
        ),
        params,
    ).mappings().all()
    missing = db.execute(
        text(
            """
            SELECT m.*, COALESCE(u.name, u.email) AS decision_by_name
              FROM books_import_missing_items m
              LEFT JOIN users u ON u.id = m.decision_by
             WHERE m.batch_id = :batch_id
             ORDER BY m.invoice_date ASC NULLS LAST, m.id ASC
            """
        ),
        params,
    ).mappings().all()
    transfers = db.execute(
        text(
            """
            SELECT t.*, COALESCE(u.name, u.email) AS decision_by_name
              FROM books_import_transfer_items t
              LEFT JOIN users u ON u.id = t.decision_by
             WHERE t.batch_id = :batch_id
             ORDER BY t.classification_status ASC, t.voucher_date ASC NULLS LAST, t.row_number ASC, t.id ASC
            """
        ),
        params,
    ).mappings().all()
    source_info = _books_import_source_info(batch)
    return [
        *[
            _review_workbook_row(batch=batch, source_info=source_info, scope="entry", row=_sql_row_dict(row))
            for row in staged
        ],
        *[
            _review_workbook_row(batch=batch, source_info=source_info, scope="missing", row=_sql_row_dict(row))
            for row in missing
        ],
        *[
            _review_workbook_row(batch=batch, source_info=source_info, scope="transfer", row=_sql_row_dict(row))
            for row in transfers
        ],
    ]


def _review_workbook_response(batch: dict[str, Any], records: list[dict[str, Any]]) -> StreamingResponse:
    try:
        from openpyxl import Workbook
        from openpyxl.styles import Alignment, Font, PatternFill
        from openpyxl.utils import get_column_letter
        from openpyxl.worksheet.datavalidation import DataValidation
    except ImportError as exc:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=f"openpyxl unavailable: {exc}") from exc

    workbook = Workbook()
    summary = workbook.active
    summary.title = "Summary"
    summary.append(["Metric", "Value"])
    for item in [
        ("Batch ID", batch.get("id")),
        ("Batch Code", batch.get("batch_code") or ""),
        ("Module", batch.get("module") or ""),
        ("Status", batch.get("status") or ""),
        ("Total Review Rows", len(records)),
        ("Editable Columns", "Decision, Reason"),
        ("Allowed Decisions", ", ".join(REVIEW_WORKBOOK_DECISIONS)),
    ]:
        summary.append(list(item))
    summary["A1"].font = Font(bold=True)
    summary["B1"].font = Font(bold=True)
    summary.column_dimensions["A"].width = 28
    summary.column_dimensions["B"].width = 40

    lists_sheet = workbook.create_sheet("_Lists")
    lists_sheet.sheet_state = "veryHidden"
    for index, item in enumerate(REVIEW_WORKBOOK_DECISIONS, start=1):
        lists_sheet.cell(row=index, column=1, value=item)

    review = workbook.create_sheet("Review Decisions")
    headers = list(records[0].keys()) if records else [
        "Batch ID",
        "Batch Code",
        "Module",
        "How Imported",
        "Record Scope",
        "Record ID",
        "Row Number",
        "Match Category",
        "Decision",
        "Reason",
        "Current Internal Decision",
        "Updated By",
        "Updated At",
    ]
    review.append(headers)
    header_fill = PatternFill("solid", fgColor="FF37474F")
    editable_fill = PatternFill("solid", fgColor="FF00695C")
    for column_index, header in enumerate(headers, start=1):
        cell = review.cell(row=1, column=column_index)
        editable = header in {"Decision", "Reason"}
        cell.font = Font(bold=True, color="FFFFFFFF", size=10)
        cell.fill = editable_fill if editable else header_fill
        cell.alignment = Alignment(horizontal="center", vertical="center")
        review.column_dimensions[get_column_letter(column_index)].width = 22 if editable else min(max(len(header) + 4, 14), 34)
    for row in records:
        review.append([_export_scalar(row.get(header)) for header in headers])
    review.freeze_panes = "A2"
    if headers:
        review.auto_filter.ref = f"A1:{get_column_letter(len(headers))}{max(1, len(records) + 1)}"
    decision_index = headers.index("Decision") + 1 if "Decision" in headers else 0
    if decision_index and records:
        validation = DataValidation(
            type="list",
            formula1=f"='_Lists'!$A$1:$A${'$'}{len(REVIEW_WORKBOOK_DECISIONS)}",
            allow_blank=True,
            showErrorMessage=True,
            errorTitle="Select a valid decision",
            error=f"Use one of: {', '.join(REVIEW_WORKBOOK_DECISIONS)}",
        )
        review.add_data_validation(validation)
        decision_letter = get_column_letter(decision_index)
        validation.add(f"{decision_letter}2:{decision_letter}{len(records) + 1}")
    return _xlsx_stream_response(workbook, f"review_workbook_{batch.get('batch_code') or batch.get('id')}.xlsx")


def _cache_get_scope(key: str) -> ScopeSnapshot | None:
    now = time.monotonic()
    with _scope_cache_lock:
        cached = _scope_cache.get(key)
        if not cached:
            return None
        expires_at, snapshot = cached
        if expires_at <= now:
            _scope_cache.pop(key, None)
            return None
        return snapshot


def _cache_set_scope(key: str, snapshot: ScopeSnapshot) -> None:
    now = time.monotonic()
    with _scope_cache_lock:
        if len(_scope_cache) >= SCOPE_CACHE_MAX_ITEMS:
            expired = [cache_key for cache_key, (expires_at, _) in _scope_cache.items() if expires_at <= now]
            for cache_key in expired:
                _scope_cache.pop(cache_key, None)
            if len(_scope_cache) >= SCOPE_CACHE_MAX_ITEMS:
                _scope_cache.clear()
        _scope_cache[key] = (now + SCOPE_CACHE_TTL_SECONDS, snapshot)


def _should_cache_response(method: str, target_path: str) -> bool:
    if method.upper() != "GET":
        return False
    cleaned = target_path.strip("/").lower()
    return cleaned.startswith("reports/dashboard/") or cleaned.startswith("reports/dashboard-overall/")


def _cache_get_response(key: str) -> Response | None:
    now = time.monotonic()
    with _response_cache_lock:
        cached = _response_cache.get(key)
        if not cached:
            return None
        expires_at, response = cached
        if expires_at <= now:
            _response_cache.pop(key, None)
            return None
        return Response(
            content=response.body,
            status_code=response.status_code,
            headers=dict(response.headers),
            media_type=response.media_type,
        )


def _cache_set_response(key: str, response: Response) -> None:
    if response.status_code >= 500:
        return
    now = time.monotonic()
    with _response_cache_lock:
        if len(_response_cache) >= RESPONSE_CACHE_MAX_ITEMS:
            expired = [cache_key for cache_key, (expires_at, _) in _response_cache.items() if expires_at <= now]
            for cache_key in expired:
                _response_cache.pop(cache_key, None)
            if len(_response_cache) >= RESPONSE_CACHE_MAX_ITEMS:
                _response_cache.clear()
        _response_cache[key] = (
            now + RESPONSE_CACHE_TTL_SECONDS,
            Response(
                content=response.body,
                status_code=response.status_code,
                headers=dict(response.headers),
                media_type=response.media_type,
            ),
        )


def _resolve_scope(db: Session, request: Request, user: LocalAuthUser, *, use_cache: bool = True) -> ScopeSnapshot:
    company_id = (
        _parse_positive_int(request.query_params.get("company_id"))
        or _parse_positive_int(request.headers.get("x-company-id"))
        or _parse_positive_int(request.headers.get("x-selected-company-id"))
    )
    entity_gstin_id = (
        _parse_positive_int(request.query_params.get("entity_gstin_id"))
        or _parse_positive_int(request.headers.get("x-entity-gstin-id"))
        or _parse_positive_int(request.headers.get("x-selected-entity-gstin-id"))
    )
    if not company_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Select an entity first. Missing company_id.",
        )

    license_id = request.headers.get("x-license-id", "").strip()
    cache_key = f"{user.id}:{license_id}:{company_id}:{entity_gstin_id or 0}"
    cached = _cache_get_scope(cache_key) if use_cache else None
    if cached:
        return cached

    workspace = resolve_user_workspace(db=db, user_id=user.id, request=request)

    company = (
        db.query(Company)
        .filter(Company.id == company_id)
        .filter(Company.workspace_id == workspace.id)
        .first()
    )

    company_name = (
        company.display_name
        if company
        else (request.headers.get("x-company-name") or f"Entity {company_id}")
    )

    selected_gstin_id: int | None = None
    selected_gstin: str | None = None
    gstn_username: str | None = None
    gstn_password: str | None = None
    company_gstin: str | None = (company.gstin or "").strip().upper() if company and company.gstin else None

    if entity_gstin_id:
        if not company:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Selected entity scope not found for GSTIN selection.",
            )
        gstin_row = (
            db.query(EntityGstin)
            .filter(
                EntityGstin.id == entity_gstin_id,
                EntityGstin.entity_id == company_id,
            )
            .first()
        )
        if not gstin_row:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Selected GSTIN does not belong to selected entity.",
            )
        selected_gstin_id = int(gstin_row.id)
        selected_gstin = (gstin_row.gstin or "").strip().upper() or None
        gstn_username = (gstin_row.gstn_username or "").strip() or None
        gstn_password = decrypt_gstn_password(gstin_row.gstn_password_encrypted)
        if not company_gstin:
            company_gstin = selected_gstin

    if not company_gstin and company:
        fallback_gstin_row = (
            db.query(EntityGstin)
            .filter(EntityGstin.entity_id == company_id)
            .filter(EntityGstin.is_active == True)  # noqa: E712
            .order_by(EntityGstin.id.asc())
            .first()
        )
        if fallback_gstin_row:
            company_gstin = (fallback_gstin_row.gstin or "").strip().upper() or None
            if not selected_gstin_id:
                selected_gstin_id = int(fallback_gstin_row.id)
            if not selected_gstin:
                selected_gstin = company_gstin
            if not gstn_username:
                gstn_username = (fallback_gstin_row.gstn_username or "").strip() or None
            if not gstn_password:
                gstn_password = decrypt_gstn_password(fallback_gstin_row.gstn_password_encrypted)
    elif company and (not gstn_username or not gstn_password):
        fallback_gstin_row = (
            db.query(EntityGstin)
            .filter(EntityGstin.entity_id == company_id)
            .filter(EntityGstin.is_active == True)  # noqa: E712
            .order_by(EntityGstin.id.asc())
            .first()
        )
        if fallback_gstin_row:
            if not selected_gstin_id:
                selected_gstin_id = int(fallback_gstin_row.id)
            if not selected_gstin:
                selected_gstin = (fallback_gstin_row.gstin or "").strip().upper() or None
            if not gstn_username:
                gstn_username = (fallback_gstin_row.gstn_username or "").strip() or None
            if not gstn_password:
                gstn_password = decrypt_gstn_password(fallback_gstin_row.gstn_password_encrypted)

    snapshot = ScopeSnapshot(
        workspace_id=workspace.id,
        workspace_name=workspace.license_name,
        company_id=company.id if company else company_id,
        company_name=company_name,
        company_gstin=company_gstin,
        entity_gstin_id=selected_gstin_id,
        entity_gstin=selected_gstin,
        gstn_username=gstn_username,
        gstn_password=gstn_password,
    )
    if use_cache:
        _cache_set_scope(cache_key, snapshot)
    return snapshot


def _resolve_connector_book_id(db: Session, scope: ScopeSnapshot, explicit_book_id: int | None) -> int | None:
    if explicit_book_id:
        book = (
            db.query(EntityBook)
            .filter(EntityBook.id == explicit_book_id, EntityBook.entity_id == scope.company_id)
            .first()
        )
        if not book:
            raise HTTPException(status_code=400, detail="Selected Book does not belong to selected entity.")
        if not book.is_active:
            raise HTTPException(status_code=400, detail="Selected Book is inactive.")
        return int(book.id)

    if scope.entity_gstin_id:
        gstin_row = (
            db.query(EntityGstin)
            .filter(EntityGstin.id == scope.entity_gstin_id, EntityGstin.entity_id == scope.company_id)
            .first()
        )
        linked_book_id = _parse_positive_int(str(getattr(gstin_row, "book_id", "") or "")) if gstin_row else None
        if linked_book_id:
            book = (
                db.query(EntityBook)
                .filter(EntityBook.id == linked_book_id, EntityBook.entity_id == scope.company_id)
                .first()
            )
            if book and book.is_active:
                return int(book.id)

    active_books = (
        db.query(EntityBook)
        .filter(EntityBook.entity_id == scope.company_id, EntityBook.is_active == True)  # noqa: E712
        .order_by(EntityBook.is_primary.desc(), EntityBook.id.asc())
        .all()
    )
    if len(active_books) == 1:
        return int(active_books[0].id)
    return None


def _normalize_company_role(role: str | None) -> str:
    txt = (role or "").strip().lower()
    if txt in {"super_admin", "admin"}:
        return "admin"
    if txt in {"accountant", "finance", "manager"}:
        return "editor"
    return "viewer"


def _build_forward_headers(
    request: Request,
    user: LocalAuthUser,
    scope: ScopeSnapshot,
) -> Dict[str, str]:
    blocked = HOP_BY_HOP_HEADERS.union(
        {
            "accept-encoding",
            "authorization",
            "x-platform-gateway-token",
            "x-workspace-id",
            "x-workspace-name",
            "x-company-id",
            "x-company-name",
            "x-company-gstin",
            "x-company-role",
            "x-entity-gstin-id",
            "x-selected-entity-gstin-id",
            "x-selected-gstin",
            "x-user-id",
            "x-user-name",
            "x-user-email",
            "x-user-role",
            "x-gstn-username",
            "x-gstn-password",
        }
    )
    forwarded: Dict[str, str] = {}
    for key, value in request.headers.items():
        lk = key.lower()
        if lk in blocked:
            continue
        forwarded[key] = value

    settings = get_settings()
    forwarded["x-platform-gateway-token"] = settings.COMPLIANCE_GST_GATEWAY_TOKEN
    forwarded["accept-encoding"] = "identity"
    forwarded["x-workspace-id"] = str(scope.workspace_id)
    forwarded["x-workspace-name"] = scope.workspace_name
    forwarded["x-company-id"] = str(scope.company_id)
    forwarded["x-company-name"] = scope.company_name
    if scope.company_gstin:
        forwarded["x-company-gstin"] = scope.company_gstin
    forwarded["x-company-role"] = _normalize_company_role(user.role)
    if scope.entity_gstin_id:
        forwarded["x-entity-gstin-id"] = str(scope.entity_gstin_id)
    if scope.entity_gstin or scope.company_gstin:
        forwarded["x-selected-gstin"] = scope.entity_gstin or scope.company_gstin
    if scope.gstn_username:
        forwarded["x-gstn-username"] = scope.gstn_username
    if scope.gstn_password:
        forwarded["x-gstn-password"] = scope.gstn_password
    forwarded["x-user-id"] = f"platform-user-{user.username}"
    forwarded["x-user-name"] = user.full_name or user.username
    forwarded["x-user-email"] = user.email
    forwarded["x-user-role"] = _normalize_company_role(user.role)
    return forwarded


def _build_workspace_forward_headers(
    request: Request,
    user: LocalAuthUser,
    workspace_id: int,
    workspace_name: str,
) -> Dict[str, str]:
    blocked = HOP_BY_HOP_HEADERS.union(
        {
            "accept-encoding",
            "authorization",
            "x-platform-gateway-token",
            "x-workspace-id",
            "x-workspace-name",
            "x-company-id",
            "x-company-name",
            "x-company-gstin",
            "x-company-role",
            "x-entity-gstin-id",
            "x-selected-entity-gstin-id",
            "x-selected-gstin",
            "x-user-id",
            "x-user-name",
            "x-user-email",
            "x-user-role",
            "x-gstn-username",
            "x-gstn-password",
        }
    )
    forwarded: Dict[str, str] = {}
    for key, value in request.headers.items():
        lk = key.lower()
        if lk in blocked:
            continue
        forwarded[key] = value

    settings = get_settings()
    forwarded["x-platform-gateway-token"] = settings.COMPLIANCE_GST_GATEWAY_TOKEN
    forwarded["accept-encoding"] = "identity"
    forwarded["x-workspace-id"] = str(workspace_id)
    forwarded["x-workspace-name"] = workspace_name
    forwarded["x-company-role"] = _normalize_company_role(user.role)
    forwarded["x-user-id"] = f"platform-user-{user.username}"
    forwarded["x-user-name"] = user.full_name or user.username
    forwarded["x-user-email"] = user.email
    forwarded["x-user-role"] = _normalize_company_role(user.role)
    return forwarded


def _filter_query_params(request: Request) -> list[tuple[str, str]]:
    return [(key, value) for key, value in request.query_params.multi_items() if key.lower() != "company_id"]


def _decode_upstream_content(content: bytes, encoding: str | None) -> bytes:
    enc = (encoding or "").strip().lower()
    if not enc:
        return content
    if enc in {"gzip", "x-gzip"}:
        try:
            return gzip.decompress(content)
        except Exception:
            return content
    if enc == "deflate":
        try:
            return zlib.decompress(content)
        except Exception:
            try:
                return zlib.decompress(content, -zlib.MAX_WBITS)
            except Exception:
                return content
    return content


def _financial_year_token(value: str | None) -> str:
    raw = (value or "").strip()
    if not raw:
        return ""
    match = re.search(r"(\d{4})\D+(\d{2,4})", raw)
    if not match:
        return ""
    start = match.group(1)
    end = match.group(2)
    if len(end) == 4:
        end = end[-2:]
    return f"{start}-{end}"


def _admin_financial_year_token(row: AdminFinancialYear) -> str:
    candidates = [
        str(getattr(row, "fy_year", "") or ""),
        str(getattr(row, "name", "") or ""),
    ]
    start_date = getattr(row, "start_date", None)
    end_date = getattr(row, "end_date", None)
    if start_date and end_date:
        candidates.append(f"{start_date.year}-{end_date.year}")
    for candidate in candidates:
        token = _financial_year_token(candidate)
        if token:
            return token
    return ""


def _sidecar_financial_year_token(row: dict[str, Any]) -> str:
    for key in ("name", "fy_year"):
        token = _financial_year_token(str(row.get(key) or ""))
        if token:
            return token
    start = str(row.get("year_start") or row.get("start_date") or "")
    end = str(row.get("year_end") or row.get("end_date") or "")
    if len(start) >= 4 and len(end) >= 4 and start[:4].isdigit() and end[:4].isdigit():
        return f"{start[:4]}-{end[:4][-2:]}"
    return ""


def _sidecar_financial_year_id(row: dict[str, Any]) -> int:
    try:
        value = int(row.get("id") or 0)
    except (TypeError, ValueError):
        return 0
    return value if value > 0 else 0


def _portal_downloads_root() -> Path:
    return (_repo_root() / "GSTDownloads").resolve()


def _portal_automation_runs_path() -> Path:
    return _portal_downloads_root() / "_automation_runs.json"


def _portal_normalize_return_type(value: Any) -> str:
    token = re.sub(r"[\s_-]+", "", str(value or "").strip().upper())
    if token in {"EINVOICE", "EINV"}:
        return "EINVOICE"
    if token in {"GSTR1", "R1"}:
        return "GSTR1"
    if token in {"GSTR2B", "R2B"}:
        return "GSTR2B"
    if token in {"GSTR3B", "R3B"}:
        return "GSTR3B"
    return token


def _portal_month_name_from_return_period(return_period: Any) -> str:
    return PORTAL_MONTH_NAME_BY_MM.get(str(return_period or "")[:2], "")


def _portal_format_return_period(return_period: Any) -> str:
    text_value = str(return_period or "").strip()
    if not re.fullmatch(r"\d{6}", text_value):
        return text_value or "-"
    return f"{_portal_month_name_from_return_period(text_value) or text_value[:2]} {text_value[2:]}"


def _portal_financial_year_parts(financial_year: Any) -> dict[str, Any] | None:
    if isinstance(financial_year, dict):
        raw = str(
            financial_year.get("name")
            or financial_year.get("year_name")
            or financial_year.get("fy_year")
            or financial_year
            or ""
        ).strip()
    else:
        raw = str(financial_year or "").strip()
    match = re.search(r"(20\d{2})\D*(\d{2,4})", raw)
    if not match:
        return None
    start = int(match.group(1))
    end = int(f"20{match.group(2)}" if len(match.group(2)) == 2 else match.group(2))
    if not start or not end:
        return None
    return {"start": start, "end": end, "short": f"{start}-{str(end)[-2:]}", "long": f"{start}-{end}"}


def _portal_financial_year_aliases(financial_year: Any) -> list[str]:
    parts = _portal_financial_year_parts(financial_year)
    if not parts:
        return []
    return [
        parts["short"],
        parts["long"],
        f"FY{parts['short']}",
        f"FY{parts['long']}",
        f"FY {parts['short']}",
        f"FY {parts['long']}",
    ]


def _portal_normalize_financial_year_label(value: Any) -> str:
    parts = _portal_financial_year_parts(value)
    return str(parts["short"]).upper() if parts else str(value or "").strip().upper()


def _portal_return_period_from_month(month_name: Any, financial_year: Any) -> str:
    parts = _portal_financial_year_parts(financial_year)
    month = PORTAL_MONTH_BY_NAME.get(str(month_name or "").strip().upper())
    if not parts or not month:
        return ""
    year = parts["start"] if int(month) >= 4 else parts["end"]
    return f"{month}{year}"


def _portal_return_period_from_text(value: Any) -> str:
    text_value = str(value or "").upper()
    matches = list(re.finditer(r"(?:^|[^0-9])((0[1-9]|1[0-2])20\d{2})(?:[^0-9]|$)", text_value))
    if matches:
        return matches[-1].group(1)

    month_token = (
        r"(JAN(?:UARY)?|FEB(?:RUARY)?|MAR(?:CH)?|APR(?:IL)?|MAY|JUN(?:E)?|JUL(?:Y)?|"
        r"AUG(?:UST)?|SEP(?:T|TEMBER)?|OCT(?:OBER)?|NOV(?:EMBER)?|DEC(?:EMBER)?)"
    )
    month_first = list(re.finditer(rf"\b{month_token}[\s._-]*(20\d{{2}})\b", text_value))
    if month_first:
        match = month_first[-1]
        month = PORTAL_MONTH_BY_NAME.get(match.group(1)) or PORTAL_MONTH_BY_NAME.get(match.group(1)[:3])
        if month:
            return f"{month}{match.group(2)}"

    year_first = list(re.finditer(rf"\b(20\d{{2}})[\s._-]*{month_token}\b", text_value))
    if year_first:
        match = year_first[-1]
        month = PORTAL_MONTH_BY_NAME.get(match.group(2)) or PORTAL_MONTH_BY_NAME.get(match.group(2)[:3])
        if month:
            return f"{month}{match.group(1)}"
    return ""


def _portal_return_period_from_path(file_path: Path, financial_year: Any) -> str:
    file_period = _portal_return_period_from_text(file_path.name)
    if file_period:
        return file_period
    for part in file_path.parts:
        if PORTAL_MONTH_BY_NAME.get(str(part or "").strip().upper()):
            return _portal_return_period_from_month(part, financial_year)
    return ""


def _portal_extract_gstins_from_text(value: Any) -> list[str]:
    matches = re.findall(r"[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]{3}", str(value or "").upper())
    return list(dict.fromkeys(matches))


def _portal_unique_gstins(values: list[Any] | tuple[Any, ...]) -> list[str]:
    return list(dict.fromkeys(filter(None, (_normalize_return_gstin(value) for value in values))))


def _portal_is_plain_dict(value: Any) -> bool:
    return isinstance(value, dict)


def _portal_read_json_file(file_path: Path) -> Any:
    return json.loads(file_path.read_text(encoding="utf-8"))


def _portal_infer_json_scope(value: Any, fallback_text: str = "") -> dict[str, Any]:
    if not _portal_is_plain_dict(value):
        return {"gstins": _portal_extract_gstins_from_text(fallback_text), "returnPeriod": _portal_return_period_from_text(fallback_text)}
    data = value.get("data") if isinstance(value.get("data"), dict) else {}
    gstins = _portal_unique_gstins(
        [
            value.get("gstin"),
            value.get("gstn"),
            value.get("gstinNo"),
            value.get("gstin_no"),
            value.get("ctin"),
            data.get("gstin"),
            data.get("gstn"),
            data.get("gstinNo"),
            *_portal_extract_gstins_from_text(fallback_text),
        ]
    )
    return_period = _portal_return_period_from_text(
        value.get("fp")
        or value.get("rtnprd")
        or value.get("returnPeriod")
        or value.get("return_period")
        or value.get("period")
        or data.get("fp")
        or data.get("rtnprd")
        or data.get("returnPeriod")
        or data.get("return_period")
        or fallback_text
    )
    return {"gstins": gstins, "returnPeriod": return_period}


def _portal_infer_file_content_scope(file_path: Path, return_type: str) -> dict[str, Any]:
    ext = file_path.suffix.lower()
    if return_type not in {"GSTR1", "GSTR2B"} or ext not in {".json", ".zip"}:
        return {"gstins": [], "returnPeriod": ""}
    try:
        if ext == ".json":
            return _portal_infer_json_scope(_portal_read_json_file(file_path), file_path.name)
        with zipfile.ZipFile(file_path) as archive:
            json_names = [name for name in archive.namelist() if name.lower().endswith(".json")]
            if not json_names:
                return {"gstins": [], "returnPeriod": ""}
            with archive.open(json_names[0]) as handle:
                payload = json.loads(handle.read().decode("utf-8"))
            return _portal_infer_json_scope(payload, f"{file_path.name} {Path(json_names[0]).name}")
    except Exception:
        return {"gstins": [], "returnPeriod": ""}


def _portal_candidate_matches_return_type(file_path: Path, return_type: str) -> bool:
    if file_path.suffix.lower() not in PORTAL_ALLOWED_EXTENSIONS.get(return_type, set()):
        return False
    path_text = str(file_path).lower()
    file_name = file_path.name.lower()
    parts = [part.lower() for part in file_path.parts]
    if return_type == "EINVOICE":
        return "einvoice" in parts or file_name.startswith("einv_") or "e-invoice" in file_name
    if return_type == "GSTR1":
        return "gstr1" in parts and not file_name.startswith("einv_") and "einvoice" not in parts
    if return_type == "GSTR2B":
        return "gstr2b" in parts or "_r2b_" in path_text
    if return_type == "GSTR3B":
        return "gstr3b" in parts or "gstr3b" in file_name
    return False


def _portal_read_automation_runs() -> list[dict[str, Any]]:
    path = _portal_automation_runs_path()
    if not path.exists() or not path.is_file():
        return []
    try:
        parsed = json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return []
    runs = parsed.get("runs") if isinstance(parsed, dict) else parsed
    if isinstance(runs, dict):
        return [item for item in runs.values() if isinstance(item, dict)]
    if isinstance(runs, list):
        return [item for item in runs if isinstance(item, dict)]
    return []


def _portal_automation_run_gstins(run: dict[str, Any]) -> list[str]:
    return _portal_unique_gstins(
        [
            run.get("selected_gstin"),
            run.get("entity_gstin"),
            run.get("company_gstin"),
            run.get("gstin"),
            run.get("gstin_number"),
        ]
    )


def _portal_automation_record_return_period(record: dict[str, Any], financial_year: Any) -> str:
    direct = _portal_return_period_from_text(
        record.get("returnPeriod")
        or record.get("return_period")
        or record.get("period")
        or record.get("file_name")
        or record.get("file_path")
        or ""
    )
    return direct or _portal_return_period_from_month(record.get("month"), financial_year)


def _portal_gst_downloads_root_from_path(file_path: Any) -> Path | None:
    try:
        resolved = Path(str(file_path or "")).resolve()
    except Exception:
        return None
    parts = resolved.parts
    for index, part in enumerate(parts):
        if part.lower() == "gstdownloads":
            return Path(*parts[: index + 1]).resolve()
    return None


def _portal_current_root_path_for_recorded_path(file_path: Any) -> Path | None:
    source_root = _portal_gst_downloads_root_from_path(file_path)
    if not source_root:
        return None
    try:
        relative = Path(str(file_path)).resolve().relative_to(source_root)
    except Exception:
        return None
    return (_portal_downloads_root() / relative).resolve()


def _portal_download_roots() -> list[Path]:
    roots: dict[str, Path] = {}
    root = _portal_downloads_root()
    if root.exists() and root.is_dir():
        roots[str(root).lower()] = root
    for run in _portal_read_automation_runs():
        file_paths = list(run.get("downloaded_files") if isinstance(run.get("downloaded_files"), list) else [])
        records = run.get("download_records") if isinstance(run.get("download_records"), list) else []
        file_paths.extend(record.get("file_path") or record.get("filePath") for record in records if isinstance(record, dict))
        for file_path in file_paths:
            candidate = _portal_gst_downloads_root_from_path(file_path)
            if candidate and candidate.exists() and candidate.is_dir():
                roots[str(candidate).lower()] = candidate
    return list(roots.values())


def _portal_walk_files(root: Path, limit: int = 1500) -> list[Path]:
    files: list[Path] = []
    stack = [root]
    while stack and len(files) < limit:
        current = stack.pop()
        try:
            entries = list(current.iterdir())
        except OSError:
            continue
        for entry in entries:
            if len(files) >= limit:
                break
            name = entry.name.lower()
            try:
                if entry.is_dir():
                    if name.startswith("_") or name == "notices":
                        continue
                    stack.append(entry)
                elif entry.is_file():
                    files.append(entry.resolve())
            except OSError:
                continue
    return files


def _portal_find_files_by_name(
    file_name: Any,
    *,
    company_name: Any = "",
    financial_year: Any = "",
    return_type: str = "",
    month: Any = "",
    limit: int = 20,
) -> list[Path]:
    target = str(file_name or "").strip().lower()
    if not target:
        return []
    company = str(company_name or "").strip().upper()
    month_name = str(month or "").strip().upper()
    aliases = [alias.upper() for alias in _portal_financial_year_aliases(financial_year)]
    matches: list[Path] = []
    for root in _portal_download_roots():
        for candidate in _portal_walk_files(root):
            if len(matches) >= limit:
                return matches
            if candidate.name.lower() != target:
                continue
            upper_path = str(candidate).upper()
            parts = [part.upper() for part in candidate.parts]
            if company and company not in upper_path:
                continue
            if month_name and month_name not in parts:
                continue
            if return_type and return_type not in parts:
                continue
            if aliases and not any(alias in upper_path for alias in aliases):
                continue
            matches.append(candidate)
    return matches


def _portal_resolve_automation_record_file_path(
    *,
    file_path: Any = "",
    file_name: Any = "",
    company_name: Any = "",
    financial_year: Any = "",
    return_type: str = "",
    month: Any = "",
    allow_name_search: bool = True,
) -> Path | None:
    candidates: list[Path] = []
    recorded_path = str(file_path or "").strip()
    recorded_name = str(file_name or (Path(recorded_path).name if recorded_path else "")).strip()
    if recorded_path:
        candidates.append(Path(recorded_path).resolve())
        remapped = _portal_current_root_path_for_recorded_path(recorded_path)
        if remapped:
            candidates.append(remapped)
    if recorded_name and allow_name_search:
        company = str(company_name or "").strip()
        month_name = str(month or "").strip()
        for alias in _portal_financial_year_aliases(financial_year):
            if company and month_name and return_type:
                candidates.append((_portal_downloads_root() / company / f"FY{alias}" / return_type / month_name / recorded_name).resolve())
        if company and month_name and return_type and _portal_financial_year_aliases(financial_year):
            candidates.extend(
                _portal_find_files_by_name(
                    recorded_name,
                    company_name=company,
                    financial_year=financial_year,
                    return_type=return_type,
                    month=month_name,
                )
            )
    seen: set[str] = set()
    for candidate in candidates:
        key = str(candidate).lower()
        if key in seen:
            continue
        seen.add(key)
        try:
            if candidate.exists() and candidate.is_file():
                return candidate
        except OSError:
            continue
    return None


def _portal_record_file_exists(record: dict[str, Any], run: dict[str, Any], financial_year: Any, return_type: str) -> bool:
    record_period = _portal_automation_record_return_period(record, financial_year)
    return (
        _portal_resolve_automation_record_file_path(
            file_path=record.get("file_path") or record.get("filePath"),
            file_name=record.get("file_name") or record.get("fileName"),
            company_name=run.get("company_name"),
            financial_year=financial_year or run.get("financial_year") or run.get("financialYear"),
            return_type=return_type,
            month=record.get("month") or _portal_month_name_from_return_period(record_period),
            allow_name_search=False,
        )
        is not None
    )


def _portal_list_download_diagnostics(
    *,
    return_type: str,
    financial_year: Any,
    return_period: str,
    selected_gstin: str,
) -> list[dict[str, Any]]:
    selected = _normalize_return_gstin(selected_gstin)
    target_fy = _portal_normalize_financial_year_label(financial_year)
    diagnostics: list[dict[str, Any]] = []
    for run in _portal_read_automation_runs():
        run_return_type = _portal_normalize_return_type(run.get("active_return_tab") or run.get("return_type") or "")
        run_return_types = [
            _portal_normalize_return_type(item)
            for item in (run.get("return_types") if isinstance(run.get("return_types"), list) else [])
        ]
        if run_return_type != return_type and return_type not in run_return_types:
            continue
        run_fy = _portal_normalize_financial_year_label(run.get("financial_year") or run.get("financialYear") or "")
        if target_fy and run_fy and run_fy != target_fy:
            continue
        run_gstins = _portal_automation_run_gstins(run)
        if selected and run_gstins and selected not in run_gstins:
            continue
        records = run.get("download_records") if isinstance(run.get("download_records"), list) else []
        for record in records:
            if not isinstance(record, dict):
                continue
            if _portal_normalize_return_type(record.get("return_type") or record.get("returnType") or run_return_type) != return_type:
                continue
            record_period = _portal_automation_record_return_period(record, financial_year)
            if return_period and record_period and record_period != return_period:
                continue
            if return_period and not record_period:
                continue
            status_text = str(record.get("status") or "").strip().lower()
            file_path = str(record.get("file_path") or record.get("filePath") or "").strip()
            file_exists = _portal_record_file_exists(record, run, financial_year, return_type)
            if status_text == "downloaded" and file_path and file_exists:
                continue
            diagnostic_status = "missing_file" if status_text == "downloaded" and file_path and not file_exists else status_text or "unknown"
            diagnostics.append(
                {
                    "runId": str(run.get("id") or ""),
                    "runStatus": str(run.get("status") or ""),
                    "month": str(record.get("month") or ""),
                    "returnPeriod": record_period,
                    "returnType": return_type,
                    "status": diagnostic_status,
                    "message": (
                        "GST Portal recorded this as downloaded, but the ZIP file is missing on this machine. "
                        "Re-fetch this period from GST Portal."
                    )
                    if diagnostic_status == "missing_file"
                    else str(record.get("message") or run.get("error") or ""),
                    "filePath": file_path,
                    "fileName": str(record.get("file_name") or record.get("fileName") or (Path(file_path).name if file_path else "")),
                    "fileExists": file_exists,
                    "downloadDate": str(record.get("download_date") or record.get("downloadDate") or run.get("updated_at") or ""),
                }
            )
    diagnostics.sort(key=lambda item: str(item.get("downloadDate") or ""), reverse=True)
    return diagnostics[:10]


def _portal_iso_datetime(value: Any) -> str:
    if isinstance(value, datetime):
        return value.isoformat()
    text_value = str(value or "").strip()
    if text_value:
        return text_value
    return datetime.utcnow().isoformat()


def _portal_infer_cloud_return_period(row: dict[str, Any], financial_year: Any) -> str:
    direct = _portal_return_period_from_text(
        row.get("returnPeriod")
        or row.get("return_period")
        or row.get("fileName")
        or row.get("file_name")
        or row.get("localFilePath")
        or row.get("local_file_path")
        or ""
    )
    return direct or _portal_return_period_from_month(row.get("month"), financial_year)


def _portal_cloud_candidate_files(
    db: Session,
    *,
    client_id: int,
    workspace_id: int,
    return_type: str,
    financial_year: Any,
    return_period: str,
    selected_gstin: str,
) -> list[dict[str, Any]]:
    rows = list_gst_portal_cloud_files(
        db,
        client_id=client_id,
        workspace_id=workspace_id,
        return_type=return_type,
        gstin=selected_gstin,
        limit=250,
    )
    selected = _normalize_return_gstin(selected_gstin)
    target_fy = _portal_normalize_financial_year_label(financial_year)
    files: list[dict[str, Any]] = []
    for row in rows:
        row_gstin = _normalize_return_gstin(row.get("gstin"))
        if selected and row_gstin != selected:
            continue
        row_fy = _portal_normalize_financial_year_label(row.get("financialYear") or "")
        if target_fy and row_fy and row_fy != target_fy:
            continue
        inferred_return_period = _portal_infer_cloud_return_period(row, financial_year)
        if return_period and inferred_return_period != return_period:
            continue
        file_name = safe_cloud_file_name(row.get("fileName"), "portal-download")
        ext = (
            Path(file_name).suffix.replace(".", "")
            or str(row.get("fileExt") or "").replace(".", "")
            or str(row.get("fileFormat") or "")
            or "-"
        ).upper()
        files.append(
            {
                "filePath": row.get("filePath"),
                "fileName": file_name,
                "format": ext,
                "returnType": return_type,
                "inferredReturnPeriod": inferred_return_period,
                "inferredPeriodLabel": _portal_format_return_period(inferred_return_period),
                "size": int(row.get("size") or 0),
                "modifiedAt": _portal_iso_datetime(row.get("downloadedAt") or row.get("updatedAt")),
                "gstins": [row_gstin] if row_gstin else [],
                "matchesSelectedPeriod": bool(return_period and inferred_return_period == return_period),
                "source": "database",
                "cloudFileId": row.get("id"),
                "sha256": row.get("sha256") or "",
            }
        )
    return files


def _portal_list_candidate_files(
    db: Session,
    *,
    client_id: int,
    workspace_id: int,
    return_type: str,
    financial_year: Any,
    return_period: str,
    selected_gstin: str,
) -> list[dict[str, Any]]:
    aliases = [alias.upper() for alias in _portal_financial_year_aliases(financial_year)]
    selected = _normalize_return_gstin(selected_gstin)
    files_by_path: dict[str, dict[str, Any]] = {}
    logical_keys: set[str] = set()

    def add_candidate_object(candidate: dict[str, Any]) -> None:
        if not candidate.get("filePath") or not candidate.get("fileName"):
            return
        inferred_return_period = str(candidate.get("inferredReturnPeriod") or "")
        if return_period and inferred_return_period != return_period:
            return
        file_gstins = _portal_unique_gstins(list(candidate.get("gstins") or []))
        if selected and (not file_gstins or selected not in file_gstins):
            return
        logical_key = "|".join(
            [
                return_type,
                inferred_return_period,
                ",".join(file_gstins),
                str(candidate.get("fileName") or "").lower(),
                str(candidate.get("size") or ""),
            ]
        )
        if logical_key in logical_keys:
            return
        logical_keys.add(logical_key)
        candidate["gstins"] = file_gstins
        files_by_path[str(candidate["filePath"])] = candidate

    def add_local_candidate(file_path: Path) -> None:
        upper_path = str(file_path).upper()
        if aliases and not any(alias in upper_path for alias in aliases):
            return
        if not _portal_candidate_matches_return_type(file_path, return_type):
            return
        path_gstins = _portal_extract_gstins_from_text(str(file_path))
        if selected and path_gstins and selected not in path_gstins:
            return
        resolved = file_path.resolve()
        if str(resolved) in files_by_path:
            return
        try:
            stat_result = resolved.stat()
        except OSError:
            return
        content_scope = _portal_infer_file_content_scope(resolved, return_type)
        file_gstins = _portal_unique_gstins([*path_gstins, *list(content_scope.get("gstins") or [])])
        if selected and (not file_gstins or selected not in file_gstins):
            return
        inferred_return_period = str(content_scope.get("returnPeriod") or "") or _portal_return_period_from_path(resolved, financial_year)
        if return_period and inferred_return_period != return_period:
            return
        add_candidate_object(
            {
                "filePath": str(resolved),
                "fileName": resolved.name,
                "format": resolved.suffix.replace(".", "").upper() or "-",
                "returnType": return_type,
                "inferredReturnPeriod": inferred_return_period,
                "inferredPeriodLabel": _portal_format_return_period(inferred_return_period),
                "size": stat_result.st_size,
                "modifiedAt": datetime.fromtimestamp(stat_result.st_mtime).isoformat(),
                "gstins": file_gstins,
                "matchesSelectedPeriod": bool(return_period and inferred_return_period == return_period),
                "source": "local",
            }
        )

    for candidate in _portal_cloud_candidate_files(
        db,
        client_id=client_id,
        workspace_id=workspace_id,
        return_type=return_type,
        financial_year=financial_year,
        return_period=return_period,
        selected_gstin=selected,
    ):
        add_candidate_object(candidate)

    for root in _portal_download_roots():
        for candidate_path in _portal_walk_files(root):
            add_local_candidate(candidate_path)

    for run in _portal_read_automation_runs():
        run_return_type = _portal_normalize_return_type(run.get("active_return_tab") or run.get("return_type") or "")
        run_return_types = [
            _portal_normalize_return_type(item)
            for item in (run.get("return_types") if isinstance(run.get("return_types"), list) else [])
        ]
        if run_return_type != return_type and return_type not in run_return_types:
            continue
        run_fy = _portal_normalize_financial_year_label(run.get("financial_year") or run.get("financialYear") or "")
        target_fy = _portal_normalize_financial_year_label(financial_year)
        if target_fy and run_fy and run_fy != target_fy:
            continue
        run_gstins = _portal_automation_run_gstins(run)
        if selected and run_gstins and selected not in run_gstins:
            continue
        records = run.get("download_records") if isinstance(run.get("download_records"), list) else []
        for record in records:
            if not isinstance(record, dict):
                continue
            if _portal_normalize_return_type(record.get("return_type") or record.get("returnType") or run_return_type) != return_type:
                continue
            record_period = _portal_automation_record_return_period(record, financial_year)
            if return_period and record_period and record_period != return_period:
                continue
            if return_period and not record_period:
                continue
            resolved = _portal_resolve_automation_record_file_path(
                file_path=record.get("file_path") or record.get("filePath"),
                file_name=record.get("file_name") or record.get("fileName"),
                company_name=run.get("company_name"),
                financial_year=financial_year or run.get("financial_year") or run.get("financialYear"),
                return_type=return_type,
                month=record.get("month") or _portal_month_name_from_return_period(record_period),
            )
            if resolved:
                add_local_candidate(resolved)

    files = list(files_by_path.values())
    files.sort(key=lambda item: str(item.get("modifiedAt") or ""), reverse=True)
    latest_by_period: dict[str, str] = {}
    for file_item in files:
        key = str(file_item.get("inferredReturnPeriod") or "unknown")
        latest_by_period.setdefault(key, str(file_item.get("filePath") or ""))
    for index, file_item in enumerate(files):
        inferred_return_period = str(file_item.get("inferredReturnPeriod") or "")
        latest_key = inferred_return_period or "unknown"
        file_item["isLatestForPeriod"] = latest_by_period.get(latest_key) == str(file_item.get("filePath") or "")
        file_item["isPreferred"] = (
            inferred_return_period == return_period and latest_by_period.get(return_period) == str(file_item.get("filePath") or "")
            if return_period
            else index == 0
        )
    return files


def _portal_financial_year_context(
    db: Session,
    *,
    workspace_id: int,
    client_id: int,
    financial_year_id: int,
) -> dict[str, Any]:
    admin_row = (
        db.query(AdminFinancialYear)
        .filter(AdminFinancialYear.id == financial_year_id, AdminFinancialYear.workspace_id == workspace_id)
        .first()
    )
    if admin_row:
        token = _admin_financial_year_token(admin_row) or str(admin_row.name or "")
        return {
            "id": int(admin_row.id),
            "client_id": client_id,
            "name": token,
            "fy_year": str(admin_row.fy_year or ""),
            "year_start": admin_row.start_date.isoformat() if admin_row.start_date else None,
            "year_end": admin_row.end_date.isoformat() if admin_row.end_date else None,
            "is_active": bool(admin_row.is_active),
        }

    sidecar_row = db.execute(
        text(
            """
            SELECT id, client_id, year_start, year_end, name, is_active
              FROM financial_years
             WHERE id = :financial_year_id AND client_id = :client_id
             LIMIT 1
            """
        ),
        {"financial_year_id": financial_year_id, "client_id": client_id},
    ).mappings().first()
    if not sidecar_row:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid financial year.")
    row = _sql_row_dict(sidecar_row)
    row["name"] = _sidecar_financial_year_token(row) or row.get("name") or ""
    return row


def _portal_company_gstin_values(db: Session, company: Company) -> set[str]:
    values = {_clean_text(company.gstin, uppercase=True)} if _clean_text(company.gstin, uppercase=True) else set()
    values.update(_clean_text(row.gstin, uppercase=True) for row in _company_gstins(db, int(company.id)))
    rows = db.execute(
        text("SELECT gstin FROM client_gstins WHERE client_id = :client_id"),
        {"client_id": int(company.id)},
    ).mappings().all()
    values.update(_clean_text(row.get("gstin"), uppercase=True) for row in rows)
    return {value for value in values if value}


def _portal_path_inside_download_roots(target: Path) -> bool:
    resolved = target.resolve()
    for root in _portal_download_roots():
        try:
            resolved.relative_to(root.resolve())
            return True
        except ValueError:
            continue
    return False


def _portal_infer_selected_file_return_period(db: Session, file_path: Any, financial_year: Any) -> str:
    cloud_file_id = parse_portal_db_file_id(file_path)
    if cloud_file_id:
        row = db.execute(
            text(
                """
                SELECT return_period, month, file_name, local_file_path
                  FROM gst_portal_download_files
                 WHERE id = :file_id
                 LIMIT 1
                """
            ),
            {"file_id": cloud_file_id},
        ).mappings().first()
        if row:
            return _portal_infer_cloud_return_period(_sql_row_dict(row), financial_year)
    raw_path = str(file_path or "").strip()
    return _portal_return_period_from_path(Path(raw_path), financial_year) if raw_path else ""


def _portal_resolve_file_content(
    db: Session,
    *,
    file_path: Any,
    workspace_id: int,
    company: Company,
    selected_gstin: str,
) -> dict[str, Any]:
    if not str(file_path or "").strip():
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Portal file path is required.")

    cloud_file_id = parse_portal_db_file_id(file_path)
    if cloud_file_id:
        try:
            row, content = get_gst_portal_cloud_file(db, cloud_file_id)
        except GstPortalCloudFileError as exc:
            _raise_cloud_error(exc)
        _assert_cloud_file_scope(row=row, workspace_id=workspace_id, company=company, selected_gstin=selected_gstin)
        file_name = safe_cloud_file_name(row.get("file_name"), f"portal-db-{cloud_file_id}")
        return {
            "filePath": f"portal-db:{cloud_file_id}",
            "fileName": file_name,
            "suffix": Path(file_name).suffix.lower(),
            "content": content,
            "size": len(content),
            "contentType": row.get("content_type") or "application/octet-stream",
        }

    resolved = Path(str(file_path)).resolve()
    if not _portal_path_inside_download_roots(resolved):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Selected file is outside GST Portal downloads storage.")
    if not resolved.exists() or not resolved.is_file():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Selected GST Portal file was not found.")
    content = resolved.read_bytes()
    return {
        "filePath": str(resolved),
        "fileName": resolved.name,
        "suffix": resolved.suffix.lower(),
        "content": content,
        "size": len(content),
        "contentType": "application/octet-stream",
    }


def _portal_json_from_bytes(content: bytes, filename: str) -> dict[str, Any]:
    try:
        parsed = json.loads(content.decode("utf-8-sig"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"Invalid JSON file {filename}: {exc}") from exc
    if not isinstance(parsed, dict):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid JSON file: expected an object payload.")
    return parsed


def _portal_first_zip_json(content: bytes, filename: str) -> tuple[str, dict[str, Any]]:
    try:
        with zipfile.ZipFile(io.BytesIO(content)) as archive:
            for name in archive.namelist():
                if not name.lower().endswith(".json"):
                    continue
                with archive.open(name) as handle:
                    parsed = json.loads(handle.read().decode("utf-8-sig"))
                if isinstance(parsed, dict):
                    return name, parsed
    except (OSError, zipfile.BadZipFile, UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"Could not read GST Portal ZIP file {filename}: {exc}") from exc
    raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="No JSON file was found inside the GST Portal ZIP.")


def _portal_parse_file_content(file_info: dict[str, Any], return_type: str) -> dict[str, Any]:
    suffix = str(file_info.get("suffix") or "").lower()
    file_name = str(file_info.get("fileName") or "portal-file")
    content = file_info.get("content") or b""
    if suffix not in PORTAL_ALLOWED_EXTENSIONS.get(return_type, set()):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Unsupported file format for selected return type.")

    if return_type == "GSTR1":
        if suffix == ".zip":
            _json_name, payload = _portal_first_zip_json(content, file_name)
            source_format = "ZIP_JSON"
        else:
            payload = _portal_json_from_bytes(content, file_name)
            source_format = "JSON"
        parsed = _parse_gstr1_json(payload)
        return {
            "returnType": "GSTR1",
            "records": list(parsed.get("records") or []),
            "detectedReturnPeriod": _einvoice_normalize_return_period(parsed.get("returnPeriod")) or "",
            "detectedGstin": parsed.get("filerGstin") or payload.get("gstin") or "",
            "filingDate": parsed.get("filingDate"),
            "sourceFormat": source_format,
        }

    if return_type == "GSTR2B":
        if suffix in {".json", ".zip"}:
            if suffix == ".zip":
                _json_name, payload = _portal_first_zip_json(content, file_name)
                source_format = "ZIP_JSON"
            else:
                payload = _portal_json_from_bytes(content, file_name)
                source_format = "JSON"
            parsed = _gstr2b_parse_json(payload)
            data = payload.get("data") if isinstance(payload.get("data"), dict) else payload
            return {
                "returnType": "GSTR2B",
                "records": list(parsed.get("records") or []),
                "detectedReturnPeriod": _einvoice_normalize_return_period(parsed.get("returnPeriod")) or "",
                "detectedGstin": parsed.get("gstin") or data.get("gstin") or payload.get("gstin") or "",
                "generatedDate": parsed.get("generatedDate"),
                "sourceFormat": source_format,
            }
        parsed = _parse_gstr2b_workbook(content, file_name)
        return {
            "returnType": "GSTR2B",
            "records": list(parsed.get("records") or []),
            "detectedReturnPeriod": "",
            "detectedGstin": "",
            "generatedDate": parsed.get("generatedDate"),
            "sourceFormat": "EXCEL",
        }

    if return_type == "GSTR3B":
        parsed = _parse_gstr3b_pdf_bytes(content)
        return {
            "returnType": "GSTR3B",
            "records": [parsed] if parsed else [],
            "pdfData": parsed,
            "detectedReturnPeriod": _einvoice_normalize_return_period(parsed.get("return_period")) or "",
            "detectedGstin": parsed.get("gstin") or "",
            "sourceFormat": "PDF",
        }

    if return_type == "EINVOICE":
        parsed = _parse_einvoice_workbook(content, file_name)
        return {
            "returnType": "EINVOICE",
            "records": list(parsed.get("records") or []),
            "detectedReturnPeriod": _einvoice_normalize_return_period(parsed.get("taxPeriod")) or "",
            "detectedGstin": parsed.get("gstin") or "",
            "sourceFormat": "EXCEL",
        }

    raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Unsupported return type.")


def _portal_to_amount(value: Any) -> float:
    parsed = _einvoice_parse_number(value, 0)
    return round(float(parsed or 0), 2)


def _portal_normalized_date(value: Any) -> str:
    return _normalize_gst_date(value) or ""


def _portal_totals_for_records(records: list[dict[str, Any]]) -> dict[str, float]:
    totals = {"taxable": 0.0, "igst": 0.0, "cgst": 0.0, "sgst": 0.0, "cess": 0.0, "invoiceValue": 0.0}
    for row in records:
        totals["taxable"] += _portal_to_amount(row.get("taxable_value"))
        totals["igst"] += _portal_to_amount(row.get("igst"))
        totals["cgst"] += _portal_to_amount(row.get("cgst"))
        totals["sgst"] += _portal_to_amount(row.get("sgst"))
        totals["cess"] += _portal_to_amount(row.get("cess"))
        totals["invoiceValue"] += _portal_to_amount(row.get("invoice_value"))
    return {key: round(value, 2) for key, value in totals.items()}


def _portal_gstr1_identity(record: dict[str, Any]) -> str:
    return "|".join(
        [
            str(record.get("invoice_type") or ""),
            _normalize_return_gstin(record.get("receiver_gstin") or record.get("party_gstin")),
            str(record.get("invoice_number") or "").strip().upper(),
            _portal_normalized_date(record.get("invoice_date")),
            str(record.get("note_type") or "").strip().upper(),
        ]
    )


def _portal_gstr2b_identity(record: dict[str, Any]) -> str:
    return "|".join(
        [
            str(record.get("document_type") or ""),
            _normalize_return_gstin(record.get("supplier_gstin")),
            str(record.get("invoice_number") or record.get("note_number") or "").strip().upper(),
            _portal_normalized_date(record.get("invoice_date") or record.get("note_date")),
            str(record.get("note_number") or "").strip().upper(),
        ]
    )


def _portal_einvoice_identity(record: dict[str, Any]) -> str:
    irn = str(record.get("irn") or "").strip().upper()
    if irn:
        return f"IRN|{irn}"
    return "|".join(
        [
            str(record.get("document_type") or ""),
            _normalize_return_gstin(record.get("receiver_gstin")),
            str(record.get("invoice_number") or record.get("note_number") or "").strip().upper(),
            _portal_normalized_date(record.get("invoice_date") or record.get("note_date")),
        ]
    )


def _portal_einvoice_fingerprint(record: dict[str, Any]) -> str:
    return _create_import_fingerprint(
        [
            record.get("document_type"),
            record.get("receiver_gstin"),
            record.get("invoice_number"),
            record.get("invoice_date") or "",
            record.get("invoice_value") or 0,
            record.get("taxable_value") or 0,
            record.get("igst") or 0,
            record.get("cgst") or 0,
            record.get("sgst") or 0,
            record.get("cess") or 0,
            record.get("irn") or "",
            record.get("note_number") or "",
        ]
    )


def _portal_row_comparable(record: dict[str, Any], return_type: str) -> str:
    if return_type == "GSTR1":
        values = [
            record.get("invoice_type"),
            record.get("receiver_gstin") or record.get("party_gstin"),
            record.get("invoice_number"),
            _portal_normalized_date(record.get("invoice_date")),
            _portal_to_amount(record.get("invoice_value")),
            _portal_to_amount(record.get("taxable_value")),
            _portal_to_amount(record.get("igst")),
            _portal_to_amount(record.get("cgst")),
            _portal_to_amount(record.get("sgst")),
            _portal_to_amount(record.get("cess")),
        ]
    elif return_type == "GSTR2B":
        values = [
            record.get("document_type"),
            record.get("supplier_gstin"),
            record.get("invoice_number"),
            _portal_normalized_date(record.get("invoice_date")),
            _portal_to_amount(record.get("invoice_value")),
            _portal_to_amount(record.get("taxable_value")),
            _portal_to_amount(record.get("igst")),
            _portal_to_amount(record.get("cgst")),
            _portal_to_amount(record.get("sgst")),
            _portal_to_amount(record.get("cess")),
            "Y" if record.get("is_rejected") else "N",
        ]
    else:
        values = [
            record.get("document_type"),
            record.get("receiver_gstin"),
            record.get("invoice_number"),
            _portal_normalized_date(record.get("invoice_date")),
            _portal_to_amount(record.get("invoice_value")),
            _portal_to_amount(record.get("taxable_value")),
            _portal_to_amount(record.get("igst")),
            _portal_to_amount(record.get("cgst")),
            _portal_to_amount(record.get("sgst")),
            _portal_to_amount(record.get("cess")),
            record.get("irn") or "",
        ]
    return "|".join(str(value or "").strip().upper() for value in values)


def _portal_record_keys(record: dict[str, Any], return_type: str) -> dict[str, str]:
    if return_type == "GSTR1":
        return {
            "identity": _portal_gstr1_identity(record),
            "exact": _gstr1_build_fingerprint(record),
            "comparable": _portal_row_comparable(record, return_type),
        }
    if return_type == "GSTR2B":
        return {
            "identity": _portal_gstr2b_identity(record),
            "exact": _gstr2b_build_fingerprint(record),
            "comparable": _portal_row_comparable(record, return_type),
        }
    return {
        "identity": _portal_einvoice_identity(record),
        "exact": _portal_einvoice_fingerprint(record),
        "comparable": _portal_row_comparable(record, return_type),
    }


def _portal_load_existing_rows(
    db: Session,
    *,
    client_id: int,
    financial_year_id: int,
    return_period: str,
    return_type: str,
    gstin_id: int | None,
) -> list[dict[str, Any]]:
    table = "gstr1_data" if return_type == "GSTR1" else "gstr2b_data" if return_type == "GSTR2B" else "e_invoice_data"
    filters = ["client_id = :client_id", "financial_year_id = :financial_year_id", "return_period = :return_period"]
    params: dict[str, Any] = {
        "client_id": client_id,
        "financial_year_id": financial_year_id,
        "return_period": return_period,
    }
    if gstin_id:
        filters.append("gstin_id = :gstin_id")
        params["gstin_id"] = gstin_id
    rows = db.execute(text(f"SELECT * FROM {table} WHERE {' AND '.join(filters)}"), params).mappings().all()
    return [_sql_row_dict(row) for row in rows]


def _portal_classify_records(incoming: list[dict[str, Any]], existing: list[dict[str, Any]], return_type: str) -> dict[str, Any]:
    existing_exact: set[str] = set()
    existing_by_identity: dict[str, set[str]] = {}
    for row in existing:
        keys = _portal_record_keys(row, return_type)
        existing_exact.add(keys["exact"])
        existing_by_identity.setdefault(keys["identity"], set()).add(keys["comparable"])

    duplicates = 0
    mismatches = 0
    new_records = 0
    incoming_identities: set[str] = set()
    row_statuses: list[dict[str, Any]] = []
    for index, record in enumerate(incoming):
        keys = _portal_record_keys(record, return_type)
        incoming_identities.add(keys["identity"])
        if keys["exact"] in existing_exact:
            duplicates += 1
            row_statuses.append({"index": index, "status": "duplicate", "identity": keys["identity"], "exact": keys["exact"]})
            continue
        if keys["identity"] in existing_by_identity and keys["comparable"] not in existing_by_identity[keys["identity"]]:
            mismatches += 1
            row_statuses.append({"index": index, "status": "mismatch", "identity": keys["identity"], "exact": keys["exact"]})
            continue
        new_records += 1
        row_statuses.append({"index": index, "status": "new", "identity": keys["identity"], "exact": keys["exact"]})

    existing_only = sum(1 for identity in existing_by_identity if identity not in incoming_identities)
    return {
        "duplicates": duplicates,
        "mismatches": mismatches,
        "newRecords": new_records,
        "existingOnly": existing_only,
        "rowStatuses": row_statuses,
    }


def _portal_gstr3b_comparable(row: dict[str, Any] | None) -> str:
    values: list[str] = []
    row = row or {}
    for field in GSTR3B_IMPORT_FIELDS:
        value = row.get(field)
        if "date" in field:
            values.append(_portal_normalized_date(value))
        elif field in GSTR3B_NUMERIC_IMPORT_FIELDS:
            values.append(str(_portal_to_amount(value)))
        else:
            values.append(str(value or "").strip().upper())
    return "|".join(values)


def _portal_classify_gstr3b(
    db: Session,
    *,
    client_id: int,
    financial_year_id: int,
    return_period: str,
    pdf_data: dict[str, Any],
    gstin_id: int | None,
) -> dict[str, Any]:
    filters = [
        "client_id = :client_id",
        "return_period = :return_period",
        "(financial_year_id = :financial_year_id OR financial_year_id IS NULL)",
    ]
    params: dict[str, Any] = {
        "client_id": client_id,
        "return_period": return_period,
        "financial_year_id": financial_year_id,
    }
    if gstin_id:
        filters.append("gstin_id = :gstin_id")
        params["gstin_id"] = gstin_id
    elif _normalize_return_gstin(pdf_data.get("gstin")):
        filters.append("UPPER(COALESCE(gstin, '')) = :gstin")
        params["gstin"] = _normalize_return_gstin(pdf_data.get("gstin"))
    row = db.execute(text(f"SELECT * FROM gstr3b_data WHERE {' AND '.join(filters)} LIMIT 1"), params).mappings().first()
    if not row:
        return {"duplicates": 0, "mismatches": 0, "newRecords": 1, "existingOnly": 0, "isFrozen": False}
    existing = _sql_row_dict(row)
    duplicate = _portal_gstr3b_comparable(existing) == _portal_gstr3b_comparable(pdf_data)
    return {
        "duplicates": 1 if duplicate else 0,
        "mismatches": 0 if duplicate else 1,
        "newRecords": 0,
        "existingOnly": 0,
        "isFrozen": bool(existing.get("is_frozen")),
    }


def _portal_validate_parsed_scope(
    *,
    parsed: dict[str, Any],
    selected_gstin: str,
    return_period: str,
    financial_year: dict[str, Any],
) -> str:
    parsed_gstin = _normalize_return_gstin(parsed.get("detectedGstin"))
    if parsed_gstin and selected_gstin and parsed_gstin != selected_gstin:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Selected file belongs to GSTIN {parsed_gstin}, not selected GSTIN {selected_gstin}.",
        )
    detected_period = _einvoice_normalize_return_period(parsed.get("detectedReturnPeriod")) or _einvoice_normalize_return_period(return_period)
    if not detected_period:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Return period could not be detected from selected portal file.")
    if return_period and detected_period != _einvoice_normalize_return_period(return_period):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                f"Selected file is for {_portal_format_return_period(detected_period)}, "
                f"not selected period {_portal_format_return_period(return_period)}."
            ),
        )
    if not _return_period_in_financial_year(detected_period, financial_year):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Return period {detected_period} is outside financial year {financial_year.get('name')}.",
        )
    return detected_period


def _portal_build_preview(
    db: Session,
    request: Request,
    user: LocalAuthUser,
    payload: dict[str, Any],
) -> dict[str, Any]:
    client_id = _parse_positive_int(str(payload.get("clientId") or payload.get("client_id") or ""))
    financial_year_id = _parse_positive_int(str(payload.get("financialYearId") or payload.get("financial_year_id") or ""))
    if not client_id or not financial_year_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Client and financial year are required.")

    return_type = _portal_normalize_return_type(payload.get("returnType") or payload.get("return_type"))
    if return_type not in PORTAL_RETURN_TYPES:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Unsupported return type.")

    workspace_id = _parse_positive_int(str(payload.get("workspaceId") or payload.get("workspace_id") or request.headers.get("x-workspace-id") or ""))
    workspace = _resolve_workspace_for_compliance_gst(db, request, user, workspace_id)
    company = _company_or_404(db, workspace.id, client_id)
    financial_year = _portal_financial_year_context(
        db,
        workspace_id=workspace.id,
        client_id=client_id,
        financial_year_id=financial_year_id,
    )

    requested_gstin_id = _parse_positive_int(
        str(payload.get("gstinId") or payload.get("gstin_id") or payload.get("selectedGstinId") or payload.get("selected_gstin_id") or "")
    )
    requested_gstin = _normalize_return_gstin(
        payload.get("gstin")
        or payload.get("gstinNumber")
        or payload.get("selectedGstin")
        or payload.get("selected_gstin")
        or request.headers.get("x-selected-gstin")
    )
    allowed_gstins = _portal_company_gstin_values(db, company)
    if requested_gstin and requested_gstin not in allowed_gstins:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Selected GSTIN {requested_gstin} does not belong to selected client.",
        )
    gstin_scope = _resolve_return_gstin_scope(
        db,
        company,
        request,
        payload,
        requested_gstin_id=requested_gstin_id,
        gstin=requested_gstin,
        fallback_to_primary=True,
    )
    if requested_gstin_id and not gstin_scope.gstin:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Selected GSTIN does not belong to selected client.")
    selected_gstin = gstin_scope.gstin or requested_gstin or _clean_text(company.gstin, uppercase=True)

    raw_return_period = str(payload.get("returnPeriod") or payload.get("return_period") or "").strip()
    return_period = _einvoice_normalize_return_period(raw_return_period) or raw_return_period
    file_path = payload.get("filePath") or payload.get("file_path")
    file_scope_return_period = _portal_infer_selected_file_return_period(db, file_path, financial_year)
    file_info = _portal_resolve_file_content(
        db,
        file_path=file_path,
        workspace_id=workspace.id,
        company=company,
        selected_gstin=selected_gstin,
    )
    parsed = _portal_parse_file_content(file_info, return_type)
    scoped_parsed = dict(parsed)
    if return_type == "EINVOICE":
        scoped_parsed["detectedReturnPeriod"] = file_scope_return_period or return_period or parsed.get("detectedReturnPeriod") or ""
    detected_return_period = _portal_validate_parsed_scope(
        parsed=scoped_parsed,
        selected_gstin=selected_gstin,
        return_period=return_period,
        financial_year=financial_year,
    )

    records = list(parsed.get("records") or [])
    if return_type == "GSTR3B":
        classification = _portal_classify_gstr3b(
            db,
            client_id=client_id,
            financial_year_id=financial_year_id,
            return_period=detected_return_period,
            pdf_data=parsed.get("pdfData") or {},
            gstin_id=gstin_scope.gstin_id,
        )
    else:
        existing = _portal_load_existing_rows(
            db,
            client_id=client_id,
            financial_year_id=financial_year_id,
            return_period=detected_return_period,
            return_type=return_type,
            gstin_id=gstin_scope.gstin_id,
        )
        classification = _portal_classify_records(records, existing, return_type)

    warning = ""
    if classification.get("isFrozen"):
        warning = "This GSTR-3B period is frozen. Unfreeze before importing from GST Portal."
    elif classification.get("mismatches"):
        warning = "Mismatched records are shown for review. Merge import will skip mismatches to avoid duplicate rows."

    return {
        "returnType": return_type,
        "file": {
            "filePath": file_info["filePath"],
            "fileName": file_info["fileName"],
            "format": parsed.get("sourceFormat"),
            "size": file_info["size"],
        },
        "detected": {
            "gstin": _normalize_return_gstin(parsed.get("detectedGstin")) or selected_gstin or "",
            "returnPeriod": detected_return_period,
            "periodLabel": _portal_format_return_period(detected_return_period),
            "sourceFormat": parsed.get("sourceFormat"),
        },
        "summary": {
            "totalRecords": len(records),
            "duplicates": classification.get("duplicates") or 0,
            "mismatches": classification.get("mismatches") or 0,
            "newRecords": classification.get("newRecords") or 0,
            "existingOnly": classification.get("existingOnly") or 0,
            "isFrozen": bool(classification.get("isFrozen")),
            "totals": None if return_type == "GSTR3B" else _portal_totals_for_records(records),
        },
        "canApply": not classification.get("isFrozen") and len(records) > 0,
        "warning": warning,
        "_clientId": client_id,
        "_financialYearId": financial_year_id,
        "_financialYear": financial_year,
        "_resolvedGstinId": gstin_scope.gstin_id,
        "_parsed": parsed,
        "_classification": classification,
    }


def _insert_gstr2b_record(
    db: Session,
    *,
    client_id: int,
    financial_year_id: int,
    return_period: str,
    generated_date: str | None,
    record: dict[str, Any],
    gstin_id: int | None,
) -> dict[str, Any] | None:
    fingerprint = _gstr2b_build_fingerprint(record)
    row = db.execute(
        text(
            """
            INSERT INTO gstr2b_data (
                client_id, financial_year_id, return_period, generated_date, document_type, is_rejected,
                supplier_gstin, supplier_name, trade_name, supplier_filing_period, supplier_filing_date,
                invoice_number, invoice_date, invoice_value, place_of_supply, reverse_charge,
                taxable_value, igst, cgst, sgst, cess, itc_availability, reason,
                irn, irn_date, source_type, ims_status, note_type, note_number, note_date,
                original_invoice_number, original_invoice_date, port_code, boe_number, boe_date,
                isd_doc_number, isd_doc_date, isd_doc_type, raw_data, gstin_id, fingerprint
            ) VALUES (
                :client_id, :financial_year_id, :return_period, :generated_date, :document_type, :is_rejected,
                :supplier_gstin, :supplier_name, :trade_name, :supplier_filing_period, :supplier_filing_date,
                :invoice_number, :invoice_date, :invoice_value, :place_of_supply, :reverse_charge,
                :taxable_value, :igst, :cgst, :sgst, :cess, :itc_availability, :reason,
                :irn, :irn_date, :source_type, :ims_status, :note_type, :note_number, :note_date,
                :original_invoice_number, :original_invoice_date, :port_code, :boe_number, :boe_date,
                :isd_doc_number, :isd_doc_date, :isd_doc_type, CAST(:raw_data AS jsonb), :gstin_id, :fingerprint
            )
            ON CONFLICT (client_id, financial_year_id, return_period, fingerprint)
            WHERE fingerprint IS NOT NULL
            DO NOTHING
            RETURNING id
            """
        ),
        {
            "client_id": client_id,
            "financial_year_id": financial_year_id,
            "return_period": return_period,
            "generated_date": generated_date,
            "document_type": record.get("document_type") or None,
            "is_rejected": bool(record.get("is_rejected") or False),
            "supplier_gstin": record.get("supplier_gstin") or None,
            "supplier_name": record.get("supplier_name") or None,
            "trade_name": record.get("trade_name") or None,
            "supplier_filing_period": record.get("supplier_filing_period") or None,
            "supplier_filing_date": record.get("supplier_filing_date") or None,
            "invoice_number": record.get("invoice_number") or None,
            "invoice_date": record.get("invoice_date") or None,
            "invoice_value": record.get("invoice_value") or 0,
            "place_of_supply": record.get("place_of_supply") or None,
            "reverse_charge": record.get("reverse_charge") or "N",
            "taxable_value": record.get("taxable_value") or 0,
            "igst": record.get("igst") or 0,
            "cgst": record.get("cgst") or 0,
            "sgst": record.get("sgst") or 0,
            "cess": record.get("cess") or 0,
            "itc_availability": record.get("itc_availability") or "Y",
            "reason": record.get("reason") or None,
            "irn": record.get("irn") or None,
            "irn_date": record.get("irn_date") or None,
            "source_type": record.get("source_type") or None,
            "ims_status": record.get("ims_status") or None,
            "note_type": record.get("note_type") or None,
            "note_number": record.get("note_number") or None,
            "note_date": record.get("note_date") or None,
            "original_invoice_number": record.get("original_invoice_number") or None,
            "original_invoice_date": record.get("original_invoice_date") or None,
            "port_code": record.get("port_code") or None,
            "boe_number": record.get("boe_number") or None,
            "boe_date": record.get("boe_date") or None,
            "isd_doc_number": record.get("isd_doc_number") or None,
            "isd_doc_date": record.get("isd_doc_date") or None,
            "isd_doc_type": record.get("isd_doc_type") or None,
            "raw_data": json.dumps(_einvoice_json_safe(record.get("raw_data") or record), separators=(",", ":")),
            "gstin_id": gstin_id,
            "fingerprint": fingerprint,
        },
    ).mappings().first()
    return _sql_row_dict(row) if row else None


def _insert_einvoice_record(
    db: Session,
    *,
    client_id: int,
    financial_year_id: int,
    return_period: str,
    record: dict[str, Any],
    gstin_id: int | None,
) -> dict[str, Any] | None:
    fingerprint = _einvoice_build_fingerprint(record, gstin_id)
    row = db.execute(
        text(
            """
            INSERT INTO e_invoice_data (
                client_id, financial_year_id, return_period, document_type,
                receiver_gstin, receiver_name, invoice_number, invoice_date,
                invoice_value, place_of_supply, reverse_charge, applicable_tax_rate_pct,
                invoice_type, ecommerce_gstin, rate, taxable_value,
                igst, cgst, sgst, cess,
                note_number, note_date, note_type, note_supply_type, ur_type, export_type,
                port_code, shipping_bill_number, shipping_bill_date,
                irn, irn_date, einvoice_status,
                gstr1_autopop_date, gstr1_autopop_status, gstr1_autopop_error,
                raw_data, gstin_id, fingerprint
            ) VALUES (
                :client_id, :financial_year_id, :return_period, :document_type,
                :receiver_gstin, :receiver_name, :invoice_number, :invoice_date,
                :invoice_value, :place_of_supply, :reverse_charge, :applicable_tax_rate_pct,
                :invoice_type, :ecommerce_gstin, :rate, :taxable_value,
                :igst, :cgst, :sgst, :cess,
                :note_number, :note_date, :note_type, :note_supply_type, :ur_type, :export_type,
                :port_code, :shipping_bill_number, :shipping_bill_date,
                :irn, :irn_date, :einvoice_status,
                :gstr1_autopop_date, :gstr1_autopop_status, :gstr1_autopop_error,
                CAST(:raw_data AS jsonb), :gstin_id, :fingerprint
            )
            ON CONFLICT (client_id, financial_year_id, return_period, fingerprint)
            WHERE fingerprint IS NOT NULL
            DO NOTHING
            RETURNING id
            """
        ),
        {
            "client_id": client_id,
            "financial_year_id": financial_year_id,
            "return_period": return_period,
            "document_type": record.get("document_type"),
            "receiver_gstin": record.get("receiver_gstin") or None,
            "receiver_name": record.get("receiver_name") or None,
            "invoice_number": record.get("invoice_number") or None,
            "invoice_date": record.get("invoice_date") or None,
            "invoice_value": record.get("invoice_value") or 0,
            "place_of_supply": record.get("place_of_supply") or None,
            "reverse_charge": record.get("reverse_charge") or None,
            "applicable_tax_rate_pct": record.get("applicable_tax_rate_pct"),
            "invoice_type": record.get("invoice_type") or None,
            "ecommerce_gstin": record.get("ecommerce_gstin") or None,
            "rate": record.get("rate"),
            "taxable_value": record.get("taxable_value") or 0,
            "igst": record.get("igst") or 0,
            "cgst": record.get("cgst") or 0,
            "sgst": record.get("sgst") or 0,
            "cess": record.get("cess") or 0,
            "note_number": record.get("note_number") or None,
            "note_date": record.get("note_date") or None,
            "note_type": record.get("note_type") or None,
            "note_supply_type": record.get("note_supply_type") or None,
            "ur_type": record.get("ur_type") or None,
            "export_type": record.get("export_type") or None,
            "port_code": record.get("port_code") or None,
            "shipping_bill_number": record.get("shipping_bill_number") or None,
            "shipping_bill_date": record.get("shipping_bill_date") or None,
            "irn": record.get("irn") or None,
            "irn_date": record.get("irn_date") or None,
            "einvoice_status": record.get("einvoice_status") or None,
            "gstr1_autopop_date": record.get("gstr1_autopop_date") or None,
            "gstr1_autopop_status": record.get("gstr1_autopop_status") or None,
            "gstr1_autopop_error": record.get("gstr1_autopop_error") or None,
            "raw_data": json.dumps(_einvoice_json_safe(record.get("raw_data") or record), separators=(",", ":")),
            "gstin_id": gstin_id,
            "fingerprint": fingerprint,
        },
    ).mappings().first()
    return _sql_row_dict(row) if row else None


def _portal_delete_period_rows(
    db: Session,
    *,
    client_id: int,
    financial_year_id: int,
    return_period: str,
    return_type: str,
    gstin_id: int | None,
) -> int:
    table = "gstr1_data" if return_type == "GSTR1" else "gstr2b_data" if return_type == "GSTR2B" else "e_invoice_data"
    filters = ["client_id = :client_id", "financial_year_id = :financial_year_id", "return_period = :return_period"]
    params: dict[str, Any] = {
        "client_id": client_id,
        "financial_year_id": financial_year_id,
        "return_period": return_period,
    }
    if gstin_id:
        filters.append("gstin_id = :gstin_id")
        params["gstin_id"] = gstin_id
    result = db.execute(text(f"DELETE FROM {table} WHERE {' AND '.join(filters)}"), params)
    return int(result.rowcount or 0)


def _portal_status_by_index(preview: dict[str, Any]) -> dict[int, str]:
    rows = (preview.get("_classification") or {}).get("rowStatuses") or []
    return {int(row.get("index")): str(row.get("status") or "") for row in rows if row.get("index") is not None}


def _portal_apply_gstr1(
    db: Session,
    *,
    preview: dict[str, Any],
    client_id: int,
    financial_year_id: int,
    gstin_id: int | None,
    apply_mode: str,
) -> dict[str, Any]:
    records = list((preview.get("_parsed") or {}).get("records") or [])
    status_by_index = _portal_status_by_index(preview)
    deleted = 0
    if apply_mode == "replace_period":
        deleted = _portal_delete_period_rows(
            db,
            client_id=client_id,
            financial_year_id=financial_year_id,
            return_period=preview["detected"]["returnPeriod"],
            return_type="GSTR1",
            gstin_id=gstin_id,
        )
    imported = 0
    errors: list[dict[str, Any]] = []
    for index, record in enumerate(records):
        row_status = "new" if apply_mode == "replace_period" else status_by_index.get(index)
        if row_status != "new":
            continue
        try:
            with db.begin_nested():
                inserted = _insert_gstr1_record(
                    db,
                    client_id=client_id,
                    financial_year_id=financial_year_id,
                    return_period=preview["detected"]["returnPeriod"],
                    record=record,
                    filing_date=(preview.get("_parsed") or {}).get("filingDate"),
                    gstin_id=gstin_id,
                )
            if inserted:
                imported += 1
        except Exception as exc:
            errors.append({"row": record.get("invoice_number") or record.get("invoice_type") or index + 1, "error": str(exc)})
    return {"imported": imported, "updated": 0, "deleted": deleted, "errors": errors}


def _portal_apply_gstr2b(
    db: Session,
    *,
    preview: dict[str, Any],
    client_id: int,
    financial_year_id: int,
    gstin_id: int | None,
    apply_mode: str,
) -> dict[str, Any]:
    records = list((preview.get("_parsed") or {}).get("records") or [])
    status_by_index = _portal_status_by_index(preview)
    deleted = 0
    if apply_mode == "replace_period":
        deleted = _portal_delete_period_rows(
            db,
            client_id=client_id,
            financial_year_id=financial_year_id,
            return_period=preview["detected"]["returnPeriod"],
            return_type="GSTR2B",
            gstin_id=gstin_id,
        )
    imported = 0
    errors: list[dict[str, Any]] = []
    for index, record in enumerate(records):
        row_status = "new" if apply_mode == "replace_period" else status_by_index.get(index)
        if row_status != "new":
            continue
        try:
            with db.begin_nested():
                inserted = _insert_gstr2b_record(
                    db,
                    client_id=client_id,
                    financial_year_id=financial_year_id,
                    return_period=preview["detected"]["returnPeriod"],
                    generated_date=(preview.get("_parsed") or {}).get("generatedDate"),
                    record=record,
                    gstin_id=gstin_id,
                )
            if inserted:
                imported += 1
        except Exception as exc:
            errors.append({"row": record.get("invoice_number") or record.get("note_number") or index + 1, "error": str(exc)})
    return {"imported": imported, "updated": 0, "deleted": deleted, "errors": errors}


def _portal_apply_einvoice(
    db: Session,
    *,
    preview: dict[str, Any],
    client_id: int,
    financial_year_id: int,
    gstin_id: int | None,
    apply_mode: str,
) -> dict[str, Any]:
    records = list((preview.get("_parsed") or {}).get("records") or [])
    status_by_index = _portal_status_by_index(preview)
    deleted = 0
    if apply_mode == "replace_period":
        deleted = _portal_delete_period_rows(
            db,
            client_id=client_id,
            financial_year_id=financial_year_id,
            return_period=preview["detected"]["returnPeriod"],
            return_type="EINVOICE",
            gstin_id=gstin_id,
        )
    imported = 0
    errors: list[dict[str, Any]] = []
    for index, record in enumerate(records):
        row_status = "new" if apply_mode == "replace_period" else status_by_index.get(index)
        if row_status != "new":
            continue
        try:
            with db.begin_nested():
                inserted = _insert_einvoice_record(
                    db,
                    client_id=client_id,
                    financial_year_id=financial_year_id,
                    return_period=record.get("return_period") or preview["detected"]["returnPeriod"],
                    record=record,
                    gstin_id=gstin_id,
                )
            if inserted:
                imported += 1
        except Exception as exc:
            errors.append({"row": record.get("invoice_number") or record.get("note_number") or index + 1, "error": str(exc)})
    return {"imported": imported, "updated": 0, "deleted": deleted, "errors": errors}


def _portal_apply_gstr3b(
    db: Session,
    *,
    preview: dict[str, Any],
    client_id: int,
    financial_year_id: int,
    gstin_id: int | None,
) -> dict[str, Any]:
    pdf_data = (preview.get("_parsed") or {}).get("pdfData") or {}
    classification = preview.get("_classification") or {}
    scope = GstinScope(gstin_id=gstin_id, gstin=_normalize_return_gstin(pdf_data.get("gstin")), requested=bool(gstin_id or pdf_data.get("gstin")))
    _upsert_gstr3b_import_record(
        db,
        client_id=client_id,
        financial_year_id=financial_year_id,
        return_period=preview["detected"]["returnPeriod"],
        pdf_data=pdf_data,
        scope=scope,
    )
    return {
        "imported": 1 if classification.get("newRecords") else 0,
        "updated": 0 if classification.get("newRecords") else 1,
        "deleted": 0,
        "errors": [],
    }


def _portal_public_preview(preview: dict[str, Any]) -> dict[str, Any]:
    return {key: value for key, value in preview.items() if not key.startswith("_")}


def _filter_platform_context_financial_years(
    *,
    admin_years: list[AdminFinancialYear] | None,
    content: bytes,
) -> bytes:
    try:
        payload = json.loads(content.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        return content
    if not isinstance(payload, dict):
        return content
    data = payload.get("data")
    if not isinstance(data, dict):
        return content
    sidecar_years = data.get("financialYears")
    if not isinstance(sidecar_years, list):
        return content

    if not admin_years:
        return content

    sidecar_by_token: dict[str, dict[str, Any]] = {}
    for raw_year in sidecar_years:
        if not isinstance(raw_year, dict):
            continue
        token = _sidecar_financial_year_token(raw_year)
        if not token:
            continue
        existing = sidecar_by_token.get(token)
        if existing is None:
            sidecar_by_token[token] = raw_year
            continue
        existing_id = _sidecar_financial_year_id(existing)
        candidate_id = _sidecar_financial_year_id(raw_year)
        if candidate_id and (not existing_id or candidate_id < existing_id):
            sidecar_by_token[token] = raw_year

    filtered_years: list[dict[str, Any]] = []
    for admin_year in admin_years:
        token = _admin_financial_year_token(admin_year)
        sidecar_year = sidecar_by_token.get(token)
        if not token or not sidecar_year:
            continue
        normalized_year = dict(sidecar_year)
        normalized_year["name"] = token
        normalized_year["fy_year"] = str(getattr(admin_year, "fy_year", "") or "")
        normalized_year["is_active"] = bool(getattr(admin_year, "is_active", False))
        if getattr(admin_year, "start_date", None):
            normalized_year["year_start"] = admin_year.start_date.isoformat()
            normalized_year["start_date"] = admin_year.start_date.isoformat()
        if getattr(admin_year, "end_date", None):
            normalized_year["year_end"] = admin_year.end_date.isoformat()
            normalized_year["end_date"] = admin_year.end_date.isoformat()
        filtered_years.append(normalized_year)

    if not filtered_years:
        return content

    data["financialYears"] = filtered_years
    data["activeFinancialYearId"] = None
    return json.dumps(payload, separators=(",", ":")).encode("utf-8")


def _json_body(body: bytes, content_type: str | None) -> dict[str, Any] | None:
    if not body:
        return None
    if content_type and "json" not in content_type.lower():
        return None
    try:
        parsed = json.loads(body.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        return None
    return parsed if isinstance(parsed, dict) else None


def _iter_party_like_rows(value: Any, *, limit: int = 3000):
    seen = 0

    def is_generated_party_label(raw: Any) -> bool:
        return bool(GENERATED_RECONCILIATION_PARTY_RE.match(str(raw or "").strip()))

    def is_generated_party_row(node: dict[str, Any]) -> bool:
        invoice_type = str(node.get("invoice_type") or "").strip().lower()
        if invoice_type == "b2c tagged":
            return True
        return any(
            is_generated_party_label(node.get(key))
            for key in (
                "customer_name",
                "receiver_name",
                "supplier_name",
                "trade_name",
                "party_name",
                "name",
            )
        )

    def walk(node: Any):
        nonlocal seen
        if seen >= limit:
            return
        if isinstance(node, list):
            for item in node:
                yield from walk(item)
            return
        if not isinstance(node, dict):
            return
        has_party_key = any(
            key in node
            for key in (
                "customer_name",
                "customer_gstin",
                "receiver_name",
                "receiver_gstin",
                "party_gstin",
                "supplier_name",
                "supplier_gstin",
                "trade_name",
            )
        )
        if has_party_key and not is_generated_party_row(node):
            seen += 1
            yield node
        for child in node.values():
            if isinstance(child, (dict, list)):
                yield from walk(child)

    yield from walk(value)


def _seed_gst_kyc_from_rows(
    db: Session,
    *,
    scope: ScopeSnapshot,
    rows: list[dict[str, Any]],
    default_party_type: str | None,
    source: str,
    block_usage: bool,
    usage_label: str,
) -> None:
    if not rows:
        return
    seeded = []
    seen: set[tuple[str, str, str, str]] = set()
    for row in rows:
        supplier_gstin = row.get("supplier_gstin")
        supplier_name = row.get("supplier_name") or row.get("trade_name")
        customer_gstin = row.get("customer_gstin") or row.get("receiver_gstin") or row.get("party_gstin")
        customer_name = row.get("customer_name") or row.get("receiver_name")
        if supplier_gstin or supplier_name:
            party_type = "vendor"
            name = supplier_name
            gstin = supplier_gstin
        elif customer_gstin or customer_name:
            party_type = "customer"
            name = customer_name
            gstin = customer_gstin
        elif default_party_type:
            party_type = default_party_type
            name = row.get("party_name") or row.get("name")
            gstin = row.get("gstin") or row.get("party_gstin")
        else:
            continue
        if default_party_type and party_type != default_party_type and not (supplier_gstin or customer_gstin):
            party_type = default_party_type
        if not any((name, gstin)):
            continue
        if GENERATED_RECONCILIATION_PARTY_RE.match(str(name or "").strip()):
            continue
        key = (party_type, str(name or "").strip().lower(), str(gstin or "").strip().upper(), source)
        if key in seen:
            continue
        seen.add(key)
        seeded_row = seed_kyc_party(
            db,
            workspace_id=scope.workspace_id,
            entity_id=scope.company_id,
            party_type=party_type,
            legal_name=name or gstin,
            gstin=gstin,
            state=row.get("place_of_supply") or row.get("pos"),
            source=source,
            source_reference=f"{source}:{row.get('invoice_number') or row.get('voucher_reference') or row.get('id') or ''}"[:255],
            is_non_gst=bool(row.get("is_non_gst") or row.get("party_is_non_gst") or row.get("non_gst")),
            extra_details={
                "source_module": source,
                "return_period": row.get("return_period"),
                "invoice_number": row.get("invoice_number"),
            },
        )
        if seeded_row is not None:
            seeded.append(seeded_row)
    db.commit()
    if block_usage:
        assert_kyc_parties_usable(db, usage_label=usage_label, parties=seeded)


def _kyc_seed_from_gst_request(
    db: Session,
    *,
    scope: ScopeSnapshot,
    target_path: str,
    body: bytes,
    content_type: str | None,
) -> None:
    method_path = target_path.strip("/").lower()
    if method_path != "books-import/stage-json":
        return
    payload = _json_body(body, content_type)
    if not payload:
        return
    module = str(payload.get("module") or "").strip().lower()
    default_party_type = "customer" if module == "sales" else "vendor" if module == "purchases" else None
    source = "sales_import" if module == "sales" else "purchase_import" if module == "purchases" else "imported"
    rows = [row for row in payload.get("rows") or [] if isinstance(row, dict)]
    _seed_gst_kyc_from_rows(
        db,
        scope=scope,
        rows=rows,
        default_party_type=default_party_type,
        source=source,
        block_usage=False,
        usage_label=f"Books {module.title() if module else 'GST'} staging",
    )


def _kyc_seed_from_gst_response(
    db: Session,
    *,
    scope: ScopeSnapshot,
    target_path: str,
    content: bytes,
    status_code: int,
) -> None:
    if status_code >= 400 or not content:
        return
    path = target_path.strip("/").lower()
    source = ""
    default_party_type: str | None = None
    block_usage = False
    usage_label = "GST usage"
    if path.startswith("gstr1/"):
        source = "gstr1"
        default_party_type = "customer"
    elif path.startswith("gstr2b/"):
        source = "gstr2b"
        default_party_type = "vendor"
    elif path.startswith("books/") or path.startswith("books-import/"):
        if "purchase" in path:
            source = "purchase_import"
            default_party_type = "vendor"
        elif "sales" in path:
            source = "sales_import"
            default_party_type = "customer"
    elif path.startswith("reconciliation/sales") or "gstr1-vs-books" in path:
        source = "gstr1"
        default_party_type = "customer"
        block_usage = True
        usage_label = "Sales GST reconciliation"
    elif path.startswith("reconciliation/purchases") or "gstr2b-vs-books" in path:
        source = "gstr2b"
        default_party_type = "vendor"
        block_usage = True
        usage_label = "Purchase ITC reconciliation"
    if not source:
        return
    try:
        payload = json.loads(content.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        return
    rows = [row for row in _iter_party_like_rows(payload) if isinstance(row, dict)]
    _seed_gst_kyc_from_rows(
        db,
        scope=scope,
        rows=rows,
        default_party_type=default_party_type,
        source=source,
        block_usage=block_usage,
        usage_label=usage_label,
    )


async def _forward_request(
    request: Request,
    target_path: str,
    db: Session,
    user: LocalAuthUser,
) -> Response:
    settings = get_settings()
    # Resolve DB-backed scope in worker thread to keep event loop responsive.
    scope = await run_in_threadpool(_resolve_scope, db, request, user)
    normalized_target_path = target_path.strip("/").lower()
    context_admin_years: list[AdminFinancialYear] | None = None
    if request.method.upper() == "GET" and normalized_target_path == "platform/context":
        context_admin_years = await run_in_threadpool(
            lambda: (
                db.query(AdminFinancialYear)
                .filter(AdminFinancialYear.workspace_id == scope.workspace_id)
                .order_by(AdminFinancialYear.start_date.desc(), AdminFinancialYear.id.desc())
                .all()
            )
        )
    # Release DB connection before waiting on potentially slow upstream GST requests.
    await run_in_threadpool(db.close)

    headers = _build_forward_headers(request, user, scope)
    params = _filter_query_params(request)
    body = await request.body()
    _kyc_seed_from_gst_request(
        db,
        scope=scope,
        target_path=target_path,
        body=body,
        content_type=request.headers.get("content-type"),
    )

    response_cache_key = ""
    if _should_cache_response(request.method, target_path):
        params_key = "&".join(f"{key}={value}" for key, value in params)
        response_cache_key = (
            f"{user.id}:{scope.workspace_id}:{scope.company_id}:{scope.entity_gstin_id or 0}:{target_path}:{params_key}"
        )
        cached_response = _cache_get_response(response_cache_key)
        if cached_response is not None:
            return cached_response

    base_url = settings.COMPLIANCE_GST_BASE_URL.rstrip("/")
    relative = target_path.strip("/")
    upstream_url = f"{base_url}/{relative}" if relative else base_url

    is_interactive = "fetch-portal-interactive" in target_path or "push-portal-interactive" in target_path
    timeout = httpx.Timeout(900.0 if is_interactive else settings.COMPLIANCE_GST_TIMEOUT_SECONDS)
    try:
        async with httpx.AsyncClient(timeout=timeout, follow_redirects=True) as client:
            upstream = await client.request(
                method=request.method,
                url=upstream_url,
                headers=headers,
                params=params,
                content=body if body else None,
            )
    except httpx.TimeoutException as exc:
        raise HTTPException(
            status_code=status.HTTP_504_GATEWAY_TIMEOUT,
            detail=f"GST sidecar timeout: {exc}",
        ) from exc
    except httpx.HTTPError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"GST sidecar request failed: {exc}",
        ) from exc

    response_headers = {
        key: value
        for key, value in upstream.headers.items()
        if key.lower() in FORWARDED_RESPONSE_HEADERS
    }
    response_headers["cache-control"] = "no-store"
    response_headers.pop("etag", None)
    response_headers.pop("last-modified", None)
    decoded_content = await run_in_threadpool(
        _decode_upstream_content,
        upstream.content,
        upstream.headers.get("content-encoding"),
    )
    if (
        upstream.status_code < 400
        and request.method.upper() == "GET"
        and normalized_target_path == "platform/context"
    ):
        decoded_content = await run_in_threadpool(
            _filter_platform_context_financial_years,
            admin_years=context_admin_years,
            content=decoded_content,
        )
    _kyc_seed_from_gst_response(
        db,
        scope=scope,
        target_path=target_path,
        content=decoded_content,
        status_code=upstream.status_code,
    )
    response_headers["content-encoding"] = "identity"
    response = Response(
        content=decoded_content,
        status_code=upstream.status_code,
        headers=response_headers,
    )
    if response_cache_key:
        _cache_set_response(response_cache_key, response)
    return response


@router.get("/platform/context")
async def gst_platform_context(
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    workspace = await run_in_threadpool(_resolve_workspace_for_compliance_gst, db, request, user)
    company_id = (
        _parse_positive_int(request.query_params.get("company_id"))
        or _parse_positive_int(request.headers.get("x-company-id"))
        or _parse_positive_int(request.headers.get("x-selected-company-id"))
    )
    entity_gstin_id = (
        _parse_positive_int(request.query_params.get("entity_gstin_id"))
        or _parse_positive_int(request.headers.get("x-entity-gstin-id"))
        or _parse_positive_int(request.headers.get("x-selected-entity-gstin-id"))
    )

    company: Company | None = None
    selected_gstin_row: EntityGstin | None = None
    gstins: list[EntityGstin] = []
    if company_id:
        company = await run_in_threadpool(_company_or_404, db, workspace.id, company_id)
        gstins = await run_in_threadpool(_company_gstins, db, int(company.id))
        if entity_gstin_id:
            selected_gstin_row = next((row for row in gstins if int(row.id) == int(entity_gstin_id)), None)
        if not selected_gstin_row:
            selected_header_gstin = _clean_text(
                request.headers.get("x-selected-gstin") or request.query_params.get("selectedGstin"),
                uppercase=True,
            )
            if selected_header_gstin:
                selected_gstin_row = next(
                    (row for row in gstins if _clean_text(row.gstin, uppercase=True) == selected_header_gstin),
                    None,
                )
        if not selected_gstin_row:
            selected_gstin_row = _primary_gstin(company, gstins)

    financial_years = await run_in_threadpool(_ensure_financial_years_for_workspace, db, workspace.id)
    active_financial_year = next((row for row in financial_years if row.is_active), None) or (
        financial_years[0] if financial_years else None
    )
    selected_gstin = _clean_text(selected_gstin_row.gstin if selected_gstin_row else (company.gstin if company else ""), uppercase=True)

    return _http_success(
        {
            "trustedGateway": False,
            "user": {
                "id": user.id,
                "email": user.email,
                "name": user.full_name or user.username,
                "is_active": True,
            },
            "workspaceId": workspace.id,
            "clientId": company.id if company else None,
            "entityGstinId": selected_gstin_row.id if selected_gstin_row else None,
            "entity_gstin_id": selected_gstin_row.id if selected_gstin_row else None,
            "entityGstin": selected_gstin,
            "entity_gstin": selected_gstin,
            "selectedGstin": selected_gstin,
            "selected_gstin": selected_gstin,
            "workspace": {
                "id": workspace.id,
                "name": workspace.license_name,
                "description": None,
                "owner_id": None,
            },
            "client": _company_to_compliance_client(db, company) if company else None,
            "financialYears": [
                _financial_year_to_compliance_dict(row, company.id if company else None)
                for row in financial_years
            ],
            "activeFinancialYearId": active_financial_year.id if active_financial_year else None,
        }
    )


@router.get("/platform/entities")
async def gst_platform_entities(
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    workspace = await run_in_threadpool(_resolve_workspace_for_compliance_gst, db, request, user)
    companies = await run_in_threadpool(
        lambda: (
            db.query(Company)
            .filter(Company.workspace_id == workspace.id)
            .order_by(Company.is_active.desc(), Company.display_name.asc(), Company.id.asc())
            .all()
        )
    )
    return _http_success(
        {
            "workspaceId": workspace.id,
            "entities": [_company_to_compliance_client(db, company) for company in companies],
        }
    )


@router.get("/clients/workspace/{workspace_id}")
async def gst_clients_for_workspace(
    workspace_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    workspace = await run_in_threadpool(_resolve_workspace_for_compliance_gst, db, request, user, workspace_id)
    companies = await run_in_threadpool(
        lambda: (
            db.query(Company)
            .filter(Company.workspace_id == workspace.id)
            .order_by(Company.display_name.asc(), Company.id.asc())
            .all()
        )
    )
    return _http_success({"clients": [_company_to_compliance_client(db, company) for company in companies]})


@router.post("/clients")
async def gst_create_client(
    payload: Dict[str, Any],
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    workspace_id = _parse_positive_int(str(payload.get("workspace_id") or ""))
    workspace = _resolve_workspace_for_compliance_gst(db, request, user, workspace_id)
    name = _clean_optional_text(payload.get("name") or payload.get("display_name"))
    if not name:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Workspace ID and client name are required.")

    gstin = _clean_gstin(payload.get("gstin"))
    if gstin and _workspace_gstin_exists(db, workspace_id=workspace.id, gstin=gstin):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="GSTIN already exists for this license.")

    company = Company(
        workspace_id=workspace.id,
        display_name=name,
        tally_company_name=_clean_optional_text(payload.get("tally_company_name")) or name,
        gstin=gstin,
        pan=_gstin_pan(gstin) if gstin else _clean_optional_text(payload.get("pan"), uppercase=True),
        branch_name=_clean_optional_text(payload.get("branch_name")) or "Main Branch",
        notes=_clean_optional_text(payload.get("address")),
        is_active=True,
    )
    db.add(company)
    db.flush()
    _ensure_compliance_company_defaults(db, company)
    if gstin:
        db.add(
            EntityGstin(
                workspace_id=workspace.id,
                entity_id=company.id,
                gstin=gstin,
                pan=_gstin_pan(gstin),
                state_code=_clean_optional_text(payload.get("state_code")) or gstin[:2],
                state_name=_clean_optional_text(payload.get("state")),
                registration_type=_clean_optional_text(payload.get("registration_type")),
                gstn_username=_clean_optional_text(payload.get("gstn_username")),
                e_invoice_applicable=True,
                is_active=True,
            )
        )
    db.commit()
    db.refresh(company)
    return _http_success({"client": _company_to_compliance_client(db, company)}, message="Client created successfully.")


@router.get("/clients/{client_id}")
async def gst_get_client(
    client_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    company = _company_or_404(db, workspace.id, client_id)
    return _http_success({"client": _company_to_compliance_client(db, company, include_gstins=True)})


@router.put("/clients/{client_id}")
async def gst_update_client(
    client_id: int,
    payload: Dict[str, Any],
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    company = _company_or_404(db, workspace.id, client_id)

    name = _clean_optional_text(payload.get("name") or payload.get("display_name"))
    if name:
        company.display_name = name
        company.tally_company_name = _clean_optional_text(payload.get("tally_company_name")) or company.tally_company_name or name
    if "address" in payload:
        company.notes = _clean_optional_text(payload.get("address"))
    if "is_active" in payload:
        company.is_active = bool(payload.get("is_active"))

    if "gstin" in payload:
        gstin = _clean_gstin(payload.get("gstin"))
        if gstin and _workspace_gstin_exists(db, workspace_id=workspace.id, gstin=gstin, exclude_company_id=company.id):
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="GSTIN already exists for this license.")
        company.gstin = gstin
        company.pan = _gstin_pan(gstin) if gstin else company.pan
        if gstin:
            gstins = _company_gstins(db, int(company.id))
            existing = next((row for row in gstins if _clean_text(row.gstin, uppercase=True) == gstin), None)
            if not existing:
                db.add(
                    EntityGstin(
                        workspace_id=workspace.id,
                        entity_id=company.id,
                        gstin=gstin,
                        pan=_gstin_pan(gstin),
                        state_code=_clean_optional_text(payload.get("state_code")) or gstin[:2],
                        state_name=_clean_optional_text(payload.get("state")),
                        registration_type=_clean_optional_text(payload.get("registration_type")),
                        is_active=True,
                    )
                )

    _ensure_compliance_company_defaults(db, company)
    db.commit()
    db.refresh(company)
    return _http_success({"client": _company_to_compliance_client(db, company)}, message="Client updated successfully.")


@router.delete("/clients/{client_id}")
async def gst_delete_client(
    client_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    company = _company_or_404(db, workspace.id, client_id)
    company.is_active = False
    db.commit()
    return _http_success(message="Client deleted successfully.")


@router.get("/clients/{client_id}/gstins")
async def gst_list_client_gstins(
    client_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    company = _company_or_404(db, workspace.id, client_id)
    gstins = _company_gstins(db, int(company.id))
    return _http_success({"gstins": [_compliance_gstin_to_dict(row, company, gstins) for row in gstins]})


@router.post("/clients/{client_id}/gstins")
async def gst_add_client_gstin(
    client_id: int,
    payload: Dict[str, Any],
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    company = _company_or_404(db, workspace.id, client_id)
    gstin = _clean_gstin(payload.get("gstin"))
    if not gstin:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="GSTIN is required.")
    existing_company_gstins = _company_gstins(db, int(company.id))
    if any(_clean_text(row.gstin, uppercase=True) == gstin for row in existing_company_gstins):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="This GSTIN already exists for this client.")
    if _workspace_gstin_exists(db, workspace_id=workspace.id, gstin=gstin, exclude_company_id=company.id):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="This GSTIN already exists for this client.")

    if bool(payload.get("is_primary")) or not _clean_text(company.gstin, uppercase=True):
        company.gstin = gstin
    row = EntityGstin(
        workspace_id=workspace.id,
        entity_id=company.id,
        gstin=gstin,
        pan=_gstin_pan(gstin),
        state_code=_clean_optional_text(payload.get("state_code")) or gstin[:2],
        state_name=_clean_optional_text(payload.get("state")),
        registration_type=_clean_optional_text(payload.get("registration_type")) or "Regular",
        gstn_username=_clean_optional_text(payload.get("gstn_username")),
        e_invoice_applicable=payload.get("e_invoice_applicable") is not False,
        is_active=True,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    gstins = _company_gstins(db, int(company.id))
    return _http_success({"gstin": _compliance_gstin_to_dict(row, company, gstins)})


@router.put("/clients/gstins/{gstin_id}")
async def gst_update_client_gstin(
    gstin_id: int,
    payload: Dict[str, Any],
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    row = (
        db.query(EntityGstin)
        .join(Company, Company.id == EntityGstin.entity_id)
        .filter(EntityGstin.id == gstin_id, Company.workspace_id == workspace.id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="GSTIN not found.")
    company = db.query(Company).filter(Company.id == row.entity_id).first()
    if not company:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Client not found.")

    if "gstin" in payload:
        next_gstin = _clean_gstin(payload.get("gstin")) or row.gstin
        company_gstins = _company_gstins(db, int(company.id))
        if any(
            int(existing.id) != int(row.id) and _clean_text(existing.gstin, uppercase=True) == next_gstin
            for existing in company_gstins
        ):
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="This GSTIN already exists for this client.")
        if next_gstin != row.gstin and _workspace_gstin_exists(
            db,
            workspace_id=workspace.id,
            gstin=next_gstin,
            exclude_company_id=company.id,
            exclude_gstin_id=row.id,
        ):
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="This GSTIN already exists for this client.")
        row.gstin = next_gstin
        row.pan = _gstin_pan(next_gstin)
        row.state_code = _clean_optional_text(payload.get("state_code")) or row.state_code or next_gstin[:2]
    if "state" in payload:
        row.state_name = _clean_optional_text(payload.get("state"))
    if "state_code" in payload:
        row.state_code = _clean_optional_text(payload.get("state_code")) or row.state_code
    if "registration_type" in payload:
        row.registration_type = _clean_optional_text(payload.get("registration_type"))
    if "gstn_username" in payload:
        row.gstn_username = _clean_optional_text(payload.get("gstn_username"))
    if "e_invoice_applicable" in payload:
        row.e_invoice_applicable = payload.get("e_invoice_applicable") is not False
    if "is_active" in payload:
        row.is_active = bool(payload.get("is_active"))
    if bool(payload.get("is_primary")):
        company.gstin = row.gstin

    db.commit()
    db.refresh(row)
    gstins = _company_gstins(db, int(company.id))
    return _http_success({"gstin": _compliance_gstin_to_dict(row, company, gstins)})


@router.delete("/clients/gstins/{gstin_id}")
async def gst_delete_client_gstin(
    gstin_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    row = (
        db.query(EntityGstin)
        .join(Company, Company.id == EntityGstin.entity_id)
        .filter(EntityGstin.id == gstin_id, Company.workspace_id == workspace.id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="GSTIN not found.")
    company = db.query(Company).filter(Company.id == row.entity_id).first()
    if company and _clean_text(company.gstin, uppercase=True) == _clean_text(row.gstin, uppercase=True):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Cannot delete primary GSTIN. Set another GSTIN as primary first.")
    db.delete(row)
    db.commit()
    return _http_success(message="GSTIN deleted.")


@router.post("/financial-years/initialize/{client_id}")
async def gst_initialize_financial_years(
    client_id: int,
    request: Request,
    payload: Dict[str, Any] | None = None,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    company = _company_or_404(db, workspace.id, client_id)
    active_years = {
        str(item or "").strip()
        for item in ((payload or {}).get("activeYears") or (payload or {}).get("active_years") or [])
        if str(item or "").strip()
    }
    existing_before = db.query(AdminFinancialYear.id).filter(AdminFinancialYear.workspace_id == workspace.id).count()
    years = _ensure_financial_years_for_workspace(db, workspace.id, active_years=active_years)
    inserted = years if existing_before == 0 else []
    return _http_success(
        {"inserted": [_financial_year_to_compliance_dict(row, company.id) for row in inserted]},
        message=f"Initialized {len(inserted)} financial years",
    )


@router.get("/financial-years/client/{client_id}")
async def gst_financial_years_for_client(
    client_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    company = _company_or_404(db, workspace.id, client_id)
    years = _ensure_financial_years_for_workspace(db, workspace.id)
    return _http_success({"financialYears": [_financial_year_to_compliance_dict(row, company.id) for row in years]})


@router.post("/financial-years")
async def gst_create_financial_year(
    payload: Dict[str, Any],
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    client_id = _parse_positive_int(str(payload.get("client_id") or payload.get("clientId") or ""))
    if not client_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Client is required.")
    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    company = _company_or_404(db, workspace.id, client_id)
    name = _clean_optional_text(payload.get("name"))
    year_start = _clean_optional_text(payload.get("year_start") or payload.get("start_date"))
    year_end = _clean_optional_text(payload.get("year_end") or payload.get("end_date"))
    if not name or not year_start or not year_end:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="All fields are required.")
    start_date = _parse_iso_date(year_start, "year_start")
    end_date = _parse_iso_date(year_end, "year_end")
    if end_date < start_date:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="year_end cannot be before year_start.")
    row = AdminFinancialYear(
        workspace_id=workspace.id,
        name=name,
        fy_year=name,
        start_date=start_date,
        end_date=end_date,
        is_active=bool(payload.get("is_active")),
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return _http_success({"financialYear": _financial_year_to_compliance_dict(row, company.id)}, message="Financial year created.")


@router.patch("/financial-years/{financial_year_id}/toggle-active")
async def gst_toggle_financial_year(
    financial_year_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    row = _financial_year_or_404(db, workspace.id, financial_year_id)
    row.is_active = not bool(row.is_active)
    db.commit()
    db.refresh(row)
    return _http_success(
        {"financialYear": _financial_year_to_compliance_dict(row)},
        message=f"Financial year {'activated' if row.is_active else 'deactivated'}.",
    )


@router.put("/financial-years/{financial_year_id}")
async def gst_update_financial_year(
    financial_year_id: int,
    payload: Dict[str, Any],
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    row = _financial_year_or_404(db, workspace.id, financial_year_id)
    if "name" in payload:
        next_name = _clean_optional_text(payload.get("name"))
        if next_name:
            row.name = next_name
            row.fy_year = next_name
    if "is_active" in payload:
        row.is_active = bool(payload.get("is_active"))
    db.commit()
    db.refresh(row)
    return _http_success({"financialYear": _financial_year_to_compliance_dict(row)}, message="Financial year updated.")


@router.delete("/financial-years/{financial_year_id}")
async def gst_delete_financial_year(
    financial_year_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    row = _financial_year_or_404(db, workspace.id, financial_year_id)
    db.delete(row)
    db.commit()
    return _http_success(message="Financial year deleted.")


@router.get("/uploads/client/{client_id}")
async def gst_uploads_for_client(
    client_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    company = _company_or_404(db, workspace.id, client_id)
    where_sql, params = _build_upload_filters(client_id=client_id, query=request.query_params)
    page = _parse_page(request.query_params.get("page"))
    page_size = _parse_page_size(request.query_params.get("pageSize") or request.query_params.get("page_size"))
    offset = (page - 1) * page_size

    summary = db.execute(
        text(
            f"""
            SELECT
                COUNT(*)::int AS total,
                SUM(CASE WHEN {UPLOAD_STATUS_CATEGORY_SQL} = 'processed' THEN 1 ELSE 0 END)::int AS processed,
                SUM(CASE WHEN {UPLOAD_STATUS_CATEGORY_SQL} = 'error' THEN 1 ELSE 0 END)::int AS error,
                SUM(CASE WHEN {UPLOAD_STATUS_CATEGORY_SQL} = 'not_processed' THEN 1 ELSE 0 END)::int AS not_processed
              FROM uploads u
             WHERE {where_sql}
            """
        ),
        params,
    ).mappings().first()
    summary_row = dict(summary or {})

    rows = db.execute(
        text(
            f"""
            SELECT u.*, COALESCE({UPLOAD_ERROR_COUNT_SQL}, 0) AS error_count
              FROM uploads u
             WHERE {where_sql}
             ORDER BY u.created_at DESC, u.id DESC
             LIMIT :limit OFFSET :offset
            """
        ),
        {**params, "limit": page_size, "offset": offset},
    ).mappings().all()

    financial_year_ids = {
        int(row["financial_year_id"])
        for row in rows
        if row.get("financial_year_id") is not None and str(row.get("financial_year_id")).isdigit()
    }
    financial_year_names = _admin_financial_year_name_by_id(db, workspace.id, financial_year_ids)
    uploads = [
        _upload_to_dict(
            _sql_row_dict(row),
            company,
            financial_year_names.get(int(row["financial_year_id"])) if row.get("financial_year_id") else None,
        )
        for row in rows
    ]

    total = int(summary_row.get("total") or 0)
    return _http_success(
        {
            "uploads": uploads,
            "summary": {
                "total": total,
                "processed": int(summary_row.get("processed") or 0),
                "error": int(summary_row.get("error") or 0),
                "not_processed": int(summary_row.get("not_processed") or 0),
            },
            "pagination": {
                "page": page,
                "pageSize": page_size,
                "total": total,
                "totalPages": (total + page_size - 1) // page_size if page_size else 0,
            },
        }
    )


@router.get("/uploads/{upload_id}/download")
async def gst_download_upload(
    upload_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> FileResponse:
    row = _select_upload_row(db, upload_id)
    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    _company_or_404(db, workspace.id, int(row["client_id"]))
    return _upload_file_response(row)


@router.patch("/uploads/{upload_id}/status")
async def gst_update_upload_status(
    upload_id: int,
    payload: Dict[str, Any],
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    row = _select_upload_row(db, upload_id)
    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    _company_or_404(db, workspace.id, int(row["client_id"]))
    next_status = _clean_optional_text(payload.get("status"))
    if not next_status:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Status is required.")
    db.execute(text("UPDATE uploads SET status = :status WHERE id = :upload_id"), {"status": next_status, "upload_id": upload_id})
    db.commit()
    return _http_success(message="Status updated.")


@router.get("/uploads/{upload_id}")
async def gst_get_upload(
    upload_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    row = _select_upload_row(db, upload_id)
    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    company = _company_or_404(db, workspace.id, int(row["client_id"]))
    validations = db.execute(
        text(
            """
            SELECT *
              FROM upload_validations
             WHERE upload_id = :upload_id
             ORDER BY row_number, id
            """
        ),
        {"upload_id": upload_id},
    ).mappings().all()
    financial_year_id = _parse_positive_int(str(row.get("financial_year_id") or ""))
    financial_year_name = None
    if financial_year_id:
        financial_year_name = _admin_financial_year_name_by_id(db, workspace.id, {financial_year_id}).get(financial_year_id)
    return _http_success(
        {
            "upload": _upload_to_dict(row, company, financial_year_name),
            "validations": [_sql_row_dict(item) for item in validations],
        }
    )


@router.delete("/uploads/{upload_id}")
async def gst_delete_upload(
    upload_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    row = _select_upload_row(db, upload_id)
    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    _company_or_404(db, workspace.id, int(row["client_id"]))
    db.execute(text("DELETE FROM upload_validations WHERE upload_id = :upload_id"), {"upload_id": upload_id})
    db.execute(text("DELETE FROM uploads WHERE id = :upload_id"), {"upload_id": upload_id})
    db.commit()
    return _http_success(message="Upload deleted.")


@router.post("/portal-import/cloud-files")
async def gst_store_portal_cloud_file(
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    form = await request.form()
    upload = form.get("file")
    if not upload or not hasattr(upload, "read"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="GST Portal file is required.")

    def form_text(*keys: str) -> str:
        for key in keys:
            value = form.get(key)
            if value is not None:
                return str(value).strip()
        return ""

    client_id = (
        parse_cloud_positive_int(form_text("clientId", "client_id"))
        or _parse_positive_int(request.headers.get("x-company-id"))
    )
    workspace_id = (
        parse_cloud_positive_int(form_text("workspaceId", "workspace_id"))
        or _parse_positive_int(request.headers.get("x-workspace-id"))
    )
    if not client_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Client is required for GST Portal cloud file storage.")
    workspace = _resolve_workspace_for_compliance_gst(db, request, user, workspace_id)
    company = _company_or_404(db, workspace.id, client_id)
    selected_gstin = normalize_cloud_gstin(
        form_text("gstin", "selectedGstin", "selected_gstin")
        or request.headers.get("x-selected-gstin")
        or request.headers.get("x-company-gstin")
    )
    if selected_gstin:
        company_gstins = {_clean_text(row.gstin, uppercase=True) for row in _company_gstins(db, int(company.id))}
        company_gstin = _clean_text(company.gstin, uppercase=True)
        if selected_gstin not in company_gstins and selected_gstin != company_gstin:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Access denied for GST Portal cloud file.")

    file_name = form_text("fileName", "file_name") or safe_cloud_file_name(getattr(upload, "filename", "") or "portal-download")
    try:
        content = await upload.read()
        result = store_gst_portal_cloud_file(
            db,
            workspace_id=workspace.id,
            client_id=client_id,
            source_run_id=form_text("runId", "run_id"),
            company_name=form_text("companyName", "company_name") or company.display_name,
            gstin=selected_gstin,
            financial_year=form_text("financialYear", "financial_year"),
            return_period=form_text("returnPeriod", "return_period"),
            return_type=form_text("returnType", "return_type"),
            quarter=form_text("quarter"),
            month=form_text("month"),
            file_format=form_text("fileFormat", "file_format"),
            file_name=file_name,
            local_file_path=form_text("localFilePath", "local_file_path"),
            content_type=getattr(upload, "content_type", "") or form_text("contentType", "content_type"),
            content=content,
            metadata=form_text("metadata"),
            downloaded_at=form_text("downloadedAt", "downloaded_at"),
        )
    except GstPortalCloudFileError as exc:
        _raise_cloud_error(exc)
    return _http_success(result)


@router.get("/portal-import/cloud-files")
async def gst_list_portal_cloud_files(
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    query = request.query_params
    client_id = (
        _parse_positive_int(query.get("clientId") or query.get("client_id"))
        or _parse_positive_int(request.headers.get("x-company-id"))
    )
    workspace_id = (
        _parse_positive_int(query.get("workspaceId") or query.get("workspace_id"))
        or _parse_positive_int(request.headers.get("x-workspace-id"))
    )
    if not client_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Client is required to list GST Portal cloud files.")
    workspace = _resolve_workspace_for_compliance_gst(db, request, user, workspace_id)
    company = _company_or_404(db, workspace.id, client_id)
    selected_gstin = normalize_cloud_gstin(
        query.get("gstin") or query.get("selectedGstin") or query.get("selected_gstin") or request.headers.get("x-selected-gstin")
    )
    if selected_gstin:
        company_gstins = {_clean_text(row.gstin, uppercase=True) for row in _company_gstins(db, int(company.id))}
        company_gstin = _clean_text(company.gstin, uppercase=True)
        if selected_gstin not in company_gstins and selected_gstin != company_gstin:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Access denied for GST Portal cloud file.")
    try:
        rows = list_gst_portal_cloud_files(
            db,
            client_id=client_id,
            workspace_id=workspace.id,
            return_type=query.get("returnType") or query.get("return_type") or "",
            financial_year=query.get("financialYear") or query.get("financial_year") or "",
            gstin=selected_gstin,
            limit=_parse_positive_int(query.get("limit")) or 200,
        )
    except GstPortalCloudFileError as exc:
        _raise_cloud_error(exc)
    return _http_success(rows)


@router.get("/portal-import/cloud-files/{file_id}/download")
async def gst_download_portal_cloud_file(
    file_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> Response:
    try:
        row, content = get_gst_portal_cloud_file(db, file_id)
    except GstPortalCloudFileError as exc:
        _raise_cloud_error(exc)
    workspace_id = _parse_positive_int(str(row.get("workspace_id") or "")) or _parse_positive_int(request.headers.get("x-workspace-id"))
    workspace = _resolve_workspace_for_compliance_gst(db, request, user, workspace_id)
    company = _company_or_404(db, workspace.id, int(row["client_id"]))
    selected_gstin = normalize_cloud_gstin(
        request.query_params.get("gstin")
        or request.query_params.get("selectedGstin")
        or request.query_params.get("selected_gstin")
        or request.headers.get("x-selected-gstin")
    )
    _assert_cloud_file_scope(row=row, workspace_id=workspace.id, company=company, selected_gstin=selected_gstin)
    file_name = safe_cloud_file_name(row.get("file_name"), f"portal-db-{file_id}")
    return Response(
        content=content,
        media_type=str(row.get("content_type") or "application/octet-stream"),
        headers={
            "content-length": str(len(content)),
            "content-disposition": f'attachment; filename="{file_name.replace(chr(34), "_")}"',
        },
    )


@router.get("/portal-import/files")
async def gst_list_portal_import_files(
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    query = request.query_params
    client_id = (
        _parse_positive_int(query.get("clientId") or query.get("client_id"))
        or _parse_positive_int(request.headers.get("x-company-id"))
    )
    financial_year_id = _query_financial_year_id(query)
    if not client_id or not financial_year_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Client and financial year are required.")

    return_type = _portal_normalize_return_type(query.get("returnType") or query.get("return_type"))
    if return_type not in PORTAL_RETURN_TYPES:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Unsupported return type.")

    workspace_id = (
        _parse_positive_int(query.get("workspaceId") or query.get("workspace_id"))
        or _parse_positive_int(request.headers.get("x-workspace-id"))
    )
    workspace = _resolve_workspace_for_compliance_gst(db, request, user, workspace_id)
    company = _company_or_404(db, workspace.id, client_id)
    financial_year = _portal_financial_year_context(
        db,
        workspace_id=workspace.id,
        client_id=client_id,
        financial_year_id=financial_year_id,
    )

    requested_gstin_id = _request_gstin_id(request)
    requested_gstin = _selected_gstin_from_request(request)
    gstin_scope = _resolve_return_gstin_scope(
        db,
        company,
        request,
        requested_gstin_id=requested_gstin_id,
        gstin=requested_gstin,
        fallback_to_primary=True,
    )
    allowed_gstins = _portal_company_gstin_values(db, company)
    if requested_gstin and requested_gstin not in allowed_gstins:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Selected GSTIN {requested_gstin} does not belong to selected client.",
        )
    if requested_gstin_id and not gstin_scope.gstin:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Selected GSTIN does not belong to selected client.")
    selected_gstin = gstin_scope.gstin or requested_gstin or _clean_text(company.gstin, uppercase=True)
    return_period = str(query.get("returnPeriod") or query.get("return_period") or "").strip()

    try:
        files = _portal_list_candidate_files(
            db,
            client_id=client_id,
            workspace_id=workspace.id,
            return_type=return_type,
            financial_year=financial_year,
            return_period=return_period,
            selected_gstin=selected_gstin,
        )
    except GstPortalCloudFileError as exc:
        _raise_cloud_error(exc)

    diagnostics = _portal_list_download_diagnostics(
        return_type=return_type,
        financial_year=financial_year,
        return_period=return_period,
        selected_gstin=selected_gstin,
    )
    preferred = next((file for file in files if file.get("isPreferred")), None) or (files[0] if files else None)
    return _http_success({"files": files, "preferred": preferred, "diagnostics": diagnostics})


@router.post("/portal-import/preview")
async def gst_preview_portal_import(
    payload: Dict[str, Any],
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    preview = _portal_build_preview(db, request, user, payload)
    return _http_success(_portal_public_preview(preview))


@router.post("/portal-import/apply")
async def gst_apply_portal_import(
    payload: Dict[str, Any],
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    upload_record: dict[str, Any] | None = None
    try:
        preview = _portal_build_preview(db, request, user, payload)
        if not preview.get("canApply"):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=preview.get("warning") or "Selected portal file cannot be imported.",
            )

        return_type = str(preview.get("returnType") or "")
        apply_mode = (
            "replace_period"
            if str(payload.get("applyMode") or payload.get("apply_mode") or "merge").strip().lower() == "replace_period"
            else "merge"
        )
        file_info = preview.get("file") or {}
        file_name = safe_cloud_file_name(file_info.get("fileName"), "gst-portal-file")
        upload_type = "einvoice" if return_type == "EINVOICE" else return_type.lower()
        upload_record = _create_gst_upload_record(
            db,
            client_id=int(preview["_clientId"]),
            financial_year_id=int(preview["_financialYearId"]),
            user_id=int(user.id) if getattr(user, "id", None) else None,
            upload_type=upload_type,
            return_period=preview["detected"]["returnPeriod"],
            original_filename=safe_cloud_file_name(f"GST Portal - {file_name}", file_name),
            stored_filename=file_name,
            file_size=int(file_info.get("size") or 0),
            content_type="application/octet-stream",
        )

        target_gstin_id = preview.get("_resolvedGstinId")
        if return_type == "GSTR1":
            result = _portal_apply_gstr1(
                db,
                preview=preview,
                client_id=int(preview["_clientId"]),
                financial_year_id=int(preview["_financialYearId"]),
                gstin_id=target_gstin_id,
                apply_mode=apply_mode,
            )
        elif return_type == "GSTR2B":
            result = _portal_apply_gstr2b(
                db,
                preview=preview,
                client_id=int(preview["_clientId"]),
                financial_year_id=int(preview["_financialYearId"]),
                gstin_id=target_gstin_id,
                apply_mode=apply_mode,
            )
        elif return_type == "GSTR3B":
            result = _portal_apply_gstr3b(
                db,
                preview=preview,
                client_id=int(preview["_clientId"]),
                financial_year_id=int(preview["_financialYearId"]),
                gstin_id=target_gstin_id,
            )
        else:
            result = _portal_apply_einvoice(
                db,
                preview=preview,
                client_id=int(preview["_clientId"]),
                financial_year_id=int(preview["_financialYearId"]),
                gstin_id=target_gstin_id,
                apply_mode=apply_mode,
            )
        db.commit()

        errors = list(result.get("errors") or [])
        skipped_duplicates = int((preview.get("summary") or {}).get("duplicates") or 0)
        skipped_mismatches = 0 if apply_mode == "replace_period" else int((preview.get("summary") or {}).get("mismatches") or 0)
        imported = int(result.get("imported") or 0)
        updated = int(result.get("updated") or 0)
        processed = imported + updated + skipped_duplicates + skipped_mismatches + len(errors)
        _record_gst_upload_validation_errors(db, int(upload_record["id"]), errors)
        _finalize_gst_upload(
            db,
            int(upload_record["id"]),
            processed=processed,
            success_count=imported + updated,
            failed_count=len(errors),
            error_message=errors[0]["error"] if errors else None,
            return_period=preview["detected"]["returnPeriod"],
        )

        mismatch_suffix = f", {skipped_mismatches} mismatch skipped" if skipped_mismatches else ""
        return {
            "success": True,
            "message": (
                f"Imported from GST Portal: {imported} new, {updated} updated, "
                f"{skipped_duplicates} duplicate skipped{mismatch_suffix}."
            ),
            "data": {
                "returnType": return_type,
                "returnPeriod": preview["detected"]["returnPeriod"],
                "imported": imported,
                "updated": updated,
                "deleted": int(result.get("deleted") or 0),
                "skippedDuplicates": skipped_duplicates,
                "skippedMismatches": skipped_mismatches,
                "errors": len(errors),
                "errorDetails": errors[:10],
                "uploadId": upload_record["id"],
            },
        }
    except HTTPException as exc:
        db.rollback()
        if upload_record:
            try:
                _finalize_gst_upload(
                    db,
                    int(upload_record["id"]),
                    processed=0,
                    success_count=0,
                    failed_count=1,
                    error_message=str(exc.detail),
                    final_status="error",
                )
            except Exception:
                db.rollback()
        raise
    except Exception as exc:
        db.rollback()
        if upload_record:
            try:
                _finalize_gst_upload(
                    db,
                    int(upload_record["id"]),
                    processed=0,
                    success_count=0,
                    failed_count=1,
                    error_message=str(exc),
                    final_status="error",
                )
            except Exception:
                db.rollback()
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=f"Failed to import portal file: {exc}") from exc


@router.post("/books-import/analyze-columns")
async def gst_books_import_analyze_columns(
    request: Request,
    user: LocalAuthUser = Depends(get_current_user),
) -> Any:
    try:
        form = await request.form()
        upload = form.get("file")
        if upload is None or not hasattr(upload, "read"):
            return JSONResponse(
                status_code=status.HTTP_400_BAD_REQUEST,
                content={"success": False, "message": "No file uploaded"},
            )
        module = _multipart_form_text(form, "module", default="sales").lower()
        _books_import_column_aliases(module)
        filename = getattr(upload, "filename", "") or "books-import-upload"
        content = await upload.read()
        parsed = _books_import_parse_tabular_file(filename, content)
        if not parsed.get("data"):
            return JSONResponse(
                status_code=status.HTTP_400_BAD_REQUEST,
                content={"success": False, "message": "No data found in file"},
            )
        return {"success": True, **_books_import_analyze_parsed_file(parsed, module)}
    except HTTPException as exc:
        return JSONResponse(
            status_code=exc.status_code,
            content={"success": False, "message": str(exc.detail), "error": str(exc.detail)},
        )
    except Exception as exc:
        return JSONResponse(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            content={"success": False, "message": str(exc), "error": str(exc)},
        )


@router.post("/books-import/upload")
async def gst_books_import_upload(
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> Any:
    upload_record: dict[str, Any] | None = None
    try:
        form = await request.form()
        upload = form.get("file")
        if upload is None or not hasattr(upload, "read"):
            return JSONResponse(
                status_code=status.HTTP_400_BAD_REQUEST,
                content={"success": False, "message": "No file uploaded"},
            )

        client_id = _parse_positive_int(_multipart_form_text(form, "clientId", "client_id"))
        financial_year_id = _parse_positive_int(_multipart_form_text(form, "financialYearId", "financial_year_id"))
        module = _multipart_form_text(form, "module").lower()
        raw_import_mode = _multipart_form_text(form, "importMode", "import_mode", default="strict").lower()
        import_mode = "flexible" if raw_import_mode == "relaxed" else raw_import_mode
        period_type = _multipart_form_text(form, "periodType", "period_type", default="month").lower()
        return_period = _clean_optional_text(_multipart_form_text(form, "returnPeriod", "return_period"))
        start_date = _books_import_date(_multipart_form_text(form, "startDate", "start_date"))
        end_date = _books_import_date(_multipart_form_text(form, "endDate", "end_date"))
        gstin_id = _multipart_form_text(form, "gstinId", "gstin_id")

        if not client_id or not financial_year_id or not module:
            return JSONResponse(
                status_code=status.HTTP_400_BAD_REQUEST,
                content={"success": False, "message": "Client, financial year, and module are required"},
            )
        if module not in {"sales", "purchases"}:
            return JSONResponse(
                status_code=status.HTTP_400_BAD_REQUEST,
                content={"success": False, "message": "Module must be sales or purchases"},
            )
        if import_mode not in {"strict", "flexible"}:
            return JSONResponse(
                status_code=status.HTTP_400_BAD_REQUEST,
                content={"success": False, "message": "Import mode must be 'strict' or 'flexible'"},
            )
        if period_type not in {"month", "range"}:
            period_type = "month"

        workspace = _resolve_workspace_for_compliance_gst(db, request, user)
        _company_or_404(db, workspace.id, client_id)
        _financial_year_or_404(db, workspace.id, financial_year_id)

        raw_filename = getattr(upload, "filename", "") or "books-import-upload"
        original_filename = safe_cloud_file_name(raw_filename, "books-import-upload")
        content_type = str(getattr(upload, "content_type", "") or "")
        content = await upload.read()
        stored_filename = _books_import_store_uploaded_file(original_filename, content)

        upload_record = _create_gst_upload_record(
            db,
            client_id=client_id,
            financial_year_id=financial_year_id,
            user_id=int(user.id) if getattr(user, "id", None) else None,
            upload_type="books_sales_import" if module == "sales" else "books_purchases_import",
            return_period=return_period if period_type == "month" else None,
            original_filename=original_filename,
            stored_filename=stored_filename,
            file_size=len(content),
            content_type=content_type,
        )

        parsed = _books_import_parse_tabular_file(original_filename, content)
        data = parsed.get("data") if isinstance(parsed.get("data"), list) else []
        if not data:
            _finalize_gst_upload(
                db,
                int(upload_record["id"]),
                processed=0,
                success_count=0,
                failed_count=1,
                error_message="No data found in file",
                return_period=return_period if period_type == "month" else None,
                final_status="error",
            )
            return JSONResponse(
                status_code=status.HTTP_400_BAD_REQUEST,
                content={"success": False, "message": "No data found in file"},
            )

        analysis = _books_import_analyze_parsed_file(parsed, module)
        column_mapping = analysis["columnMapping"]
        missing_critical = _books_import_missing_critical_fields(module, column_mapping)
        if missing_critical:
            error_message = (
                "Column headers in the uploaded file do not match any recognised format. "
                f"Detected columns: {', '.join(analysis['rawHeaders'][:10])}. "
                "Expected columns like: Invoice Date, Party Name, GSTIN, Taxable Value, IGST, CGST, SGST."
            )
            _finalize_gst_upload(
                db,
                int(upload_record["id"]),
                processed=0,
                success_count=0,
                failed_count=1,
                error_message=error_message,
                return_period=return_period if period_type == "month" else None,
                final_status="error",
            )
            return JSONResponse(
                status_code=status.HTTP_400_BAD_REQUEST,
                content={
                    "success": False,
                    "message": "The uploaded file columns could not be recognised.",
                    "details": {
                        "detectedColumns": analysis["rawHeaders"][:20],
                        "unmappedColumns": analysis["unmappedRawHeaders"][:20],
                        "unmappedExpectedFields": analysis["unmappedExpectedFields"][:20],
                        "hint": "Ensure your file has standard column headers like: Invoice No, Invoice Date, Party Name, GSTIN, Taxable Value, IGST, CGST, SGST.",
                    },
                },
            )

        staging_rows = _books_import_upload_rows_for_staging(data, column_mapping)
        if not staging_rows:
            _finalize_gst_upload(
                db,
                int(upload_record["id"]),
                processed=0,
                success_count=0,
                failed_count=1,
                error_message="No data found in file",
                return_period=return_period if period_type == "month" else None,
                final_status="error",
            )
            return JSONResponse(
                status_code=status.HTTP_400_BAD_REQUEST,
                content={"success": False, "message": "No data found in file"},
            )

        staged = _books_import_stage_json_rows(
            db=db,
            request=request,
            user=user,
            payload={
                "clientId": client_id,
                "financialYearId": financial_year_id,
                "module": module,
                "importMode": import_mode,
                "periodType": period_type,
                "returnPeriod": return_period,
                "startDate": start_date,
                "endDate": end_date,
                "gstinId": gstin_id,
                "sourceType": "file_upload",
                "sourceLabel": original_filename,
                "originalFilename": original_filename,
                "storedFilename": stored_filename,
                "fileSize": len(content),
                "rows": staging_rows,
            },
        )

        response_payload = _books_import_stage_json_response(staged)
        response_payload["message"] = "File uploaded and staged successfully"
        response_data = response_payload.setdefault("data", {})
        response_data["uploadId"] = upload_record["id"]
        response_data["columnMapping"] = column_mapping
        response_data["columnDiagnostics"] = {
            "mappedColumns": column_mapping,
            "unmappedFileColumns": analysis["unmappedRawHeaders"],
            "unmappedExpectedFields": analysis["unmappedExpectedFields"],
            "headerRowDetected": analysis["headerRowIdx"],
        }

        validation_entries = _books_import_upload_validation_entries(staged["validationIssues"])
        if validation_entries:
            _record_gst_upload_validation_errors(db, int(upload_record["id"]), validation_entries)
        validation_error_count = len(staged["validationIssues"])
        _finalize_gst_upload(
            db,
            int(upload_record["id"]),
            processed=int(staged["totalRows"]),
            success_count=max(int(staged["totalRows"]) - validation_error_count, 0),
            failed_count=validation_error_count,
            return_period=return_period if period_type == "month" else None,
        )
        return response_payload
    except HTTPException as exc:
        db.rollback()
        if upload_record:
            try:
                _finalize_gst_upload(
                    db,
                    int(upload_record["id"]),
                    processed=0,
                    success_count=0,
                    failed_count=1,
                    error_message=str(exc.detail),
                    final_status="error",
                )
            except Exception:
                db.rollback()
        return JSONResponse(
            status_code=exc.status_code,
            content={"success": False, "message": str(exc.detail), "error": str(exc.detail)},
        )
    except Exception as exc:
        db.rollback()
        if upload_record:
            try:
                _finalize_gst_upload(
                    db,
                    int(upload_record["id"]),
                    processed=0,
                    success_count=0,
                    failed_count=1,
                    error_message=str(exc),
                    final_status="error",
                )
            except Exception:
                db.rollback()
        return JSONResponse(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            content={"success": False, "message": "Failed to upload file", "error": str(exc)},
        )


@router.post("/books-import/stage-json")
async def gst_books_import_stage_json(
    payload: Dict[str, Any],
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> Any:
    try:
        staged = _books_import_stage_json_rows(db=db, request=request, user=user, payload=payload)
    except HTTPException as exc:
        return JSONResponse(
            status_code=exc.status_code,
            content={"success": False, "message": str(exc.detail), "error": str(exc.detail)},
        )
    except Exception as exc:
        return JSONResponse(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            content={"success": False, "message": "Failed to stage source data", "error": str(exc)},
        )
    return _books_import_stage_json_response(staged)


@router.post("/books-import/from-connector")
async def gst_books_import_from_connector(
    payload: Dict[str, Any],
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    scope = _resolve_scope(db, request, user, use_cache=False)
    module = str(payload.get("module") or "").strip().lower()
    client_id = _parse_positive_int(str(payload.get("clientId") or payload.get("client_id") or ""))
    financial_year_id = _parse_positive_int(str(payload.get("financialYearId") or payload.get("financial_year_id") or ""))
    entity_book_id = _resolve_connector_book_id(
        db,
        scope,
        _parse_positive_int(str(payload.get("entityBookId") or payload.get("entity_book_id") or "")),
    )
    date_from = str(payload.get("dateFrom") or payload.get("date_from") or payload.get("startDate") or "").strip()
    date_to = str(payload.get("dateTo") or payload.get("date_to") or payload.get("endDate") or "").strip()
    period_type = str(payload.get("periodType") or payload.get("period_type") or "month").strip().lower()
    return_period = str(payload.get("returnPeriod") or payload.get("return_period") or "").strip()
    start_date = str(payload.get("startDate") or payload.get("start_date") or "").strip()
    end_date = str(payload.get("endDate") or payload.get("end_date") or "").strip()
    try:
        transfer_tolerance = float(payload.get("transferTolerance") or payload.get("transfer_tolerance") or 0.01)
    except (TypeError, ValueError):
        transfer_tolerance = 0.01
    transfer_tolerance = max(0.0, transfer_tolerance)

    if not client_id or not financial_year_id:
        raise HTTPException(status_code=400, detail="Client and financial year are required.")
    if module not in {"sales", "purchases"}:
        raise HTTPException(status_code=400, detail="Module must be sales or purchases.")
    if not date_from or not date_to:
        raise HTTPException(status_code=400, detail="Select a return period, date range, or financial year before fetching connector data.")
    if not entity_book_id:
        raise HTTPException(
            status_code=400,
            detail="Link a Book to the selected GSTIN in GSTIN master, or keep only one active Book for this entity.",
        )

    connector_stage = build_tally_connector_books_stage(
        db,
        company_id=scope.company_id,
        module=module,
        entity_gstin_id=scope.entity_gstin_id,
        entity_book_id=entity_book_id,
        date_from=date_from,
        date_to=date_to,
        transfer_tolerance=transfer_tolerance,
    )

    sidecar_payload = {
        "clientId": client_id,
        "financialYearId": financial_year_id,
        "module": module,
        "importMode": str(payload.get("importMode") or payload.get("import_mode") or "strict"),
        "periodType": period_type,
        "returnPeriod": return_period or None,
        "startDate": start_date or None,
        "endDate": end_date or None,
        "gstinId": payload.get("gstinId") or payload.get("gstin_id") or None,
        "gstinNumber": scope.entity_gstin or scope.company_gstin,
        "sourceType": "tally_connector",
        "sourceLabel": f"Tally Connector {module.title()} {date_from} to {date_to}",
        "sourceMeta": connector_stage["meta"],
        "rows": connector_stage["rows"],
        "transferRows": connector_stage.get("transferRows") or [],
        "transferTolerance": transfer_tolerance,
    }

    staged = _books_import_stage_json_rows(db=db, request=request, user=user, payload=sidecar_payload)
    return _books_import_stage_json_response(staged)


@router.get("/books-import/batch/{batch_id}")
async def gst_books_import_batch(
    batch_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    batch = _books_import_batch_or_404(db, request, user, batch_id)
    transfer_summary = db.execute(
        text(
            """
            SELECT
                COUNT(*)::int AS transfer_count,
                COUNT(*) FILTER (WHERE classification_status = 'balanced')::int AS transfer_balanced,
                COUNT(*) FILTER (WHERE classification_status = 'needs_review')::int AS transfer_needs_review,
                COUNT(*) FILTER (WHERE decision = 'confirm_transfer')::int AS transfer_confirmed
              FROM books_import_transfer_items
             WHERE batch_id = :batch_id
            """
        ),
        {"batch_id": int(batch["id"])},
    ).mappings().first()
    payload = dict(batch)
    payload.pop("_company_id", None)
    payload.update(_sql_row_dict(transfer_summary) if transfer_summary else {})
    return _http_success(payload)


@router.get("/books-import/batch/{batch_id}/staged")
async def gst_books_import_staged(
    batch_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    batch = _books_import_batch_or_404(db, request, user, batch_id)
    module = str(batch.get("module") or "")
    staging_table = BOOKS_IMPORT_STAGING_TABLES.get(module, "books_import_staging_purchases")
    books_table = BOOKS_IMPORT_BOOKS_TABLES.get(module, "books_purchases")
    page, limit, offset = _books_import_page(request.query_params, default_limit=50, max_limit=500)
    params: dict[str, Any] = {"batch_id": int(batch["id"])}
    filters = ""
    category = str(request.query_params.get("category") or "").strip()
    if category and category != "all":
        filters += " AND s.match_category = :category"
        params["category"] = category
    filters += _books_import_search_clause("s", request.query_params.get("search"), params, "u.name")
    if str(request.query_params.get("showOnlyIssues") or request.query_params.get("show_only_issues") or "").lower() == "true":
        filters += _books_import_staging_issue_clause("s")

    base_sql = f"""
        SELECT s.*,
               u.name AS decision_by_name,
               CASE WHEN s.matched_existing_id IS NOT NULL THEN row_to_json(e.*) ELSE NULL END AS existing_record
          FROM {staging_table} s
          LEFT JOIN {books_table} e ON e.id = s.matched_existing_id
          LEFT JOIN users u ON u.id = s.decision_by
         WHERE s.batch_id = :batch_id
        {filters}
    """
    total_row = db.execute(text(f"SELECT COUNT(*)::int AS total FROM ({base_sql}) sq"), params).mappings().first()
    total = int((total_row or {}).get("total") or 0)
    data_params = dict(params, limit=limit, offset=offset)
    records = db.execute(
        text(f"{base_sql} ORDER BY s.row_number LIMIT :limit OFFSET :offset"),
        data_params,
    ).mappings().all()
    summary_rows = db.execute(
        text(
            f"""
            SELECT
                match_category,
                COUNT(*)::int AS count,
                SUM(taxable_value) AS taxable_sum,
                SUM(igst) AS igst_sum,
                SUM(cgst) AS cgst_sum,
                SUM(sgst) AS sgst_sum,
                SUM(ABS(variance_total)) AS variance_sum
              FROM {staging_table}
             WHERE batch_id = :batch_id
             GROUP BY match_category
            """
        ),
        {"batch_id": int(batch["id"])},
    ).mappings().all()
    summary: dict[str, Any] = {}
    for row in summary_rows:
        summary[str(row.get("match_category") or "")] = {
            "count": int(row.get("count") or 0),
            "taxable": float(row.get("taxable_sum") or 0),
            "igst": float(row.get("igst_sum") or 0),
            "cgst": float(row.get("cgst_sum") or 0),
            "sgst": float(row.get("sgst_sum") or 0),
            "variance": float(row.get("variance_sum") or 0),
        }
    return _http_success(
        {
            "records": [_sql_row_dict(row) for row in records],
            "total": total,
            "page": page,
            "limit": limit,
            "totalPages": (total + limit - 1) // limit,
            "summary": summary,
        }
    )


@router.get("/books-import/batch/{batch_id}/staged/ids")
async def gst_books_import_staged_ids(
    batch_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    batch = _books_import_batch_or_404(db, request, user, batch_id)
    staging_table = BOOKS_IMPORT_STAGING_TABLES.get(str(batch.get("module") or ""), "books_import_staging_purchases")
    params: dict[str, Any] = {"batch_id": int(batch["id"])}
    filters = ""
    category = str(request.query_params.get("category") or "").strip()
    if category and category != "all":
        filters += " AND s.match_category = :category"
        params["category"] = category
    filters += _books_import_search_clause("s", request.query_params.get("search"), params, "u.name")
    if str(request.query_params.get("showOnlyIssues") or request.query_params.get("show_only_issues") or "").lower() == "true":
        filters += _books_import_staging_issue_clause("s")
    rows = db.execute(
        text(
            f"""
            SELECT s.id
              FROM {staging_table} s
              LEFT JOIN users u ON u.id = s.decision_by
             WHERE s.batch_id = :batch_id
            {filters}
             ORDER BY s.row_number
            """
        ),
        params,
    ).mappings().all()
    return _http_success({"ids": [int(row["id"]) for row in rows]})


@router.get("/books-import/batch/{batch_id}/missing")
async def gst_books_import_missing(
    batch_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    batch = _books_import_batch_or_404(db, request, user, batch_id)
    page, limit, offset = _books_import_page(request.query_params, default_limit=50, max_limit=500)
    params: dict[str, Any] = {"batch_id": int(batch["id"])}
    filters = _books_import_search_clause("m", request.query_params.get("search"), params, "u.name")
    base_sql = f"""
        SELECT m.*, u.name AS decision_by_name
          FROM books_import_missing_items m
          LEFT JOIN users u ON u.id = m.decision_by
         WHERE m.batch_id = :batch_id
        {filters}
    """
    total_row = db.execute(text(f"SELECT COUNT(*)::int AS total FROM ({base_sql}) sq"), params).mappings().first()
    total = int((total_row or {}).get("total") or 0)
    records = db.execute(
        text(f"{base_sql} ORDER BY m.invoice_date DESC LIMIT :limit OFFSET :offset"),
        dict(params, limit=limit, offset=offset),
    ).mappings().all()
    summary = db.execute(
        text(
            """
            SELECT COUNT(*)::int AS count,
                   SUM(taxable_value) AS taxable,
                   SUM(igst) AS igst,
                   SUM(cgst) AS cgst,
                   SUM(sgst) AS sgst,
                   SUM(invoice_value) AS total
              FROM books_import_missing_items
             WHERE batch_id = :batch_id
            """
        ),
        {"batch_id": int(batch["id"])},
    ).mappings().first()
    return _http_success(
        {
            "records": [_sql_row_dict(row) for row in records],
            "total": total,
            "page": page,
            "limit": limit,
            "summary": _sql_row_dict(summary) if summary else {},
        }
    )


@router.get("/books-import/batch/{batch_id}/missing/ids")
async def gst_books_import_missing_ids(
    batch_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    batch = _books_import_batch_or_404(db, request, user, batch_id)
    params: dict[str, Any] = {"batch_id": int(batch["id"])}
    filters = _books_import_search_clause("m", request.query_params.get("search"), params, "u.name")
    rows = db.execute(
        text(
            f"""
            SELECT m.id
              FROM books_import_missing_items m
              LEFT JOIN users u ON u.id = m.decision_by
             WHERE m.batch_id = :batch_id
            {filters}
             ORDER BY m.id
            """
        ),
        params,
    ).mappings().all()
    return _http_success({"ids": [int(row["id"]) for row in rows]})


@router.get("/books-import/batch/{batch_id}/transfers")
async def gst_books_import_transfers(
    batch_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    batch = _books_import_batch_or_404(db, request, user, batch_id)
    page, limit, offset = _books_import_page(request.query_params, default_limit=50, max_limit=500)
    params: dict[str, Any] = {"batch_id": int(batch["id"])}
    filters = ""
    status_filter = str(request.query_params.get("status") or "all").strip().lower()
    if status_filter != "all":
        filters += " AND t.classification_status = :classification_status"
        params["classification_status"] = status_filter
    filters += _books_import_search_clause("t", request.query_params.get("search"), params, "u.name")
    base_sql = f"""
        SELECT t.*, 'transfer'::text AS match_category, u.name AS decision_by_name
          FROM books_import_transfer_items t
          LEFT JOIN users u ON u.id = t.decision_by
         WHERE t.batch_id = :batch_id
        {filters}
    """
    total_row = db.execute(text(f"SELECT COUNT(*)::int AS total FROM ({base_sql}) sq"), params).mappings().first()
    total = int((total_row or {}).get("total") or 0)
    records = db.execute(
        text(
            f"""
            {base_sql}
             ORDER BY t.classification_status ASC, t.voucher_date ASC NULLS LAST, t.row_number ASC
             LIMIT :limit OFFSET :offset
            """
        ),
        dict(params, limit=limit, offset=offset),
    ).mappings().all()
    summary = db.execute(
        text(
            """
            SELECT
                COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE classification_status = 'balanced')::int AS balanced,
                COUNT(*) FILTER (WHERE classification_status = 'needs_review')::int AS needs_review,
                COUNT(*) FILTER (WHERE decision = 'confirm_transfer')::int AS confirmed,
                COUNT(*) FILTER (WHERE decision = 'not_transfer')::int AS not_transfer
              FROM books_import_transfer_items
             WHERE batch_id = :batch_id
            """
        ),
        {"batch_id": int(batch["id"])},
    ).mappings().first()
    return _http_success(
        {
            "records": [_sql_row_dict(row) for row in records],
            "total": total,
            "page": page,
            "limit": limit,
            "totalPages": (total + limit - 1) // limit,
            "summary": _sql_row_dict(summary) if summary else {},
        }
    )


@router.get("/books-import/batch/{batch_id}/transfers/ids")
async def gst_books_import_transfer_ids(
    batch_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    batch = _books_import_batch_or_404(db, request, user, batch_id)
    params: dict[str, Any] = {"batch_id": int(batch["id"])}
    filters = ""
    status_filter = str(request.query_params.get("status") or "all").strip().lower()
    if status_filter != "all":
        filters += " AND t.classification_status = :classification_status"
        params["classification_status"] = status_filter
    filters += _books_import_search_clause("t", request.query_params.get("search"), params, "u.name")
    rows = db.execute(
        text(
            f"""
            SELECT t.id
              FROM books_import_transfer_items t
              LEFT JOIN users u ON u.id = t.decision_by
             WHERE t.batch_id = :batch_id
            {filters}
             ORDER BY t.classification_status ASC, t.voucher_date ASC NULLS LAST, t.row_number ASC
            """
        ),
        params,
    ).mappings().all()
    return _http_success({"ids": [int(row["id"]) for row in rows]})


@router.put("/books-import/batch/{batch_id}/decision")
async def gst_update_books_import_decision(
    batch_id: int,
    payload: Dict[str, Any],
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    batch = _books_import_batch_or_404(db, request, user, batch_id)
    data = payload or {}
    record_ids = [_parse_positive_int(str(item or "")) for item in (data.get("recordIds") or data.get("record_ids") or [])]
    record_ids = [item for item in record_ids if item]
    if not record_ids:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Record IDs are required")
    target_table = (
        "books_import_transfer_items"
        if data.get("isTransfer") or data.get("is_transfer")
        else "books_import_missing_items"
        if data.get("isMissing") or data.get("is_missing")
        else BOOKS_IMPORT_STAGING_TABLES.get(str(batch.get("module") or ""), "books_import_staging_purchases")
    )
    decision = data.get("decision")
    reason = data.get("reason")
    user_id = int(user.id) if getattr(user, "id", None) else None
    for record_id in record_ids:
        db.execute(
            text(
                f"""
                UPDATE {target_table}
                   SET decision = :decision,
                       decision_reason = :reason,
                       decision_by = :user_id,
                       decision_at = NOW()
                 WHERE id = :record_id AND batch_id = :batch_id
                """
            ),
            {
                "decision": decision,
                "reason": reason or None,
                "user_id": user_id,
                "record_id": record_id,
                "batch_id": int(batch["id"]),
            },
        )
        db.execute(
            text(
                """
                INSERT INTO books_import_audit_log (
                    batch_id, user_id, client_id, workspace_id,
                    action, entity_type, entity_id, new_values
                ) VALUES (
                    :batch_id, :user_id, :client_id, :workspace_id,
                    'decision_update', :entity_type, :entity_id, CAST(:new_values AS jsonb)
                )
                """
            ),
            {
                "batch_id": int(batch["id"]),
                "user_id": user_id,
                "client_id": batch.get("client_id"),
                "workspace_id": batch.get("workspace_id"),
                "entity_type": target_table,
                "entity_id": record_id,
                "new_values": json.dumps({"decision": decision, "reason": reason}, separators=(",", ":")),
            },
        )
    db.commit()
    return _http_success(message=f"Updated {len(record_ids)} record(s)")


@router.get("/books-import/batch/{batch_id}/export-review-workbook")
async def gst_books_import_export_review_workbook(
    batch_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> StreamingResponse:
    batch = _books_import_batch_or_404(db, request, user, batch_id)
    if str(batch.get("status") or "").lower() == "completed":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Review workbook is available only before applying the batch.",
        )
    return _review_workbook_response(batch, _review_workbook_rows(db, batch))


@router.post("/books-import/batch/{batch_id}/import-review-workbook")
async def gst_books_import_import_review_workbook(
    batch_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> Any:
    form = await request.form()
    upload = form.get("file")
    if not upload or not hasattr(upload, "read"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Review workbook file is required.")
    original_filename = str(getattr(upload, "filename", "") or "")
    if not original_filename.lower().endswith(".xlsx"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Upload the .xlsx review workbook downloaded from this batch.",
        )
    content = await upload.read()
    if not content:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Review workbook file is required.")
    try:
        from openpyxl import load_workbook
    except ImportError as exc:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=f"openpyxl unavailable: {exc}") from exc
    try:
        workbook = load_workbook(io.BytesIO(content), data_only=True)
    except Exception as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Review workbook is not a valid .xlsx file.") from exc
    sheet = workbook["Review Decisions"] if "Review Decisions" in workbook.sheetnames else workbook.worksheets[0]

    batch = _books_import_batch_or_404(db, request, user, batch_id)
    if str(batch.get("status") or "").lower() == "completed":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Review workbook can be uploaded only before applying the batch.",
        )

    header_cells = next(sheet.iter_rows(min_row=1, max_row=1), None)
    if not header_cells:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Review workbook does not contain a header row.")
    header_map: dict[str, int] = {}
    for column_index, cell in enumerate(header_cells, start=1):
        key = _review_workbook_header_key(_review_workbook_cell_text(cell))
        if key:
            header_map[key] = column_index
    required_headers = ["batch_id", "record_scope", "record_id", "match_category", "decision"]
    missing_headers = [key for key in required_headers if key not in header_map]
    if missing_headers:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Review workbook is missing required column(s): {', '.join(missing_headers)}",
        )

    def cell_text(row_cells: tuple[Any, ...], key: str) -> str:
        column = header_map.get(key)
        if not column or column > len(row_cells):
            return ""
        return _review_workbook_cell_text(row_cells[column - 1])

    table_by_type = {
        "staged": BOOKS_IMPORT_STAGING_TABLES.get(str(batch.get("module") or ""), "books_import_staging_purchases"),
        "missing": "books_import_missing_items",
        "transfer": "books_import_transfer_items",
    }
    updates: list[dict[str, Any]] = []
    skipped = 0
    invalid = 0
    errors: list[dict[str, Any]] = []
    by_decision = {"Import": 0, "Ignore": 0, "Transfer entry": 0}

    for row_number, row_cells in enumerate(sheet.iter_rows(min_row=2), start=2):
        record_id = _review_workbook_positive_int(cell_text(row_cells, "record_id"))
        batch_id_from_row = _review_workbook_positive_int(cell_text(row_cells, "batch_id"))
        raw_scope = cell_text(row_cells, "record_scope")
        normalized_scope = raw_scope.strip().lower()
        scope = "missing" if normalized_scope in {"missing in upload", "missing_in_upload"} else normalized_scope
        match_category = cell_text(row_cells, "match_category")
        uploaded_decision = _normalize_review_workbook_decision(cell_text(row_cells, "decision"))
        reason = cell_text(row_cells, "reason") or None
        if not record_id and not raw_scope and not uploaded_decision:
            skipped += 1
            continue
        if not uploaded_decision:
            skipped += 1
            continue
        if batch_id_from_row != int(batch["id"]):
            invalid += 1
            if len(errors) < 20:
                errors.append({"row": row_number, "message": "Batch ID does not match this batch."})
            continue
        if not record_id:
            invalid += 1
            if len(errors) < 20:
                errors.append({"row": row_number, "message": "Record ID is required."})
            continue
        mapped = _review_workbook_decision_to_internal(
            scope=scope,
            match_category=match_category,
            decision=uploaded_decision,
        )
        if not mapped.get("decision") or not mapped.get("table_type"):
            invalid += 1
            if len(errors) < 20:
                errors.append(
                    {
                        "row": row_number,
                        "recordId": record_id,
                        "message": mapped.get("error") or "Decision is invalid.",
                    }
                )
            continue
        table = table_by_type[str(mapped["table_type"])]
        exists = db.execute(
            text(f"SELECT id FROM {table} WHERE id = :record_id AND batch_id = :batch_id LIMIT 1"),
            {"record_id": record_id, "batch_id": int(batch["id"])},
        ).mappings().first()
        if not exists:
            invalid += 1
            if len(errors) < 20:
                errors.append({"row": row_number, "recordId": record_id, "message": "Record was not found in this batch."})
            continue
        updates.append(
            {
                "table": table,
                "record_id": record_id,
                "decision": mapped["decision"],
                "review_decision": uploaded_decision,
                "reason": reason,
            }
        )

    if invalid > 0:
        db.rollback()
        return JSONResponse(
            status_code=status.HTTP_400_BAD_REQUEST,
            content={
                "success": False,
                "message": f"Review workbook has {invalid} invalid row(s). No decisions were updated.",
                "data": {
                    "updated": 0,
                    "skipped": skipped,
                    "invalid": invalid,
                    "byDecision": {"Import": 0, "Ignore": 0, "Transfer entry": 0},
                    "errors": errors,
                },
            },
        )

    user_id = int(user.id) if getattr(user, "id", None) else batch.get("user_id")
    try:
        for update in updates:
            result = db.execute(
                text(
                    f"""
                    UPDATE {update['table']}
                       SET decision = :decision,
                           decision_reason = :reason,
                           decision_by = :user_id,
                           decision_at = NOW()
                     WHERE id = :record_id AND batch_id = :batch_id
                    """
                ),
                {
                    "decision": update["decision"],
                    "reason": update["reason"],
                    "user_id": user_id,
                    "record_id": update["record_id"],
                    "batch_id": int(batch["id"]),
                },
            )
            if result.rowcount == 0:
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Review workbook changed during import.")
            by_decision[str(update["review_decision"])] = by_decision.get(str(update["review_decision"]), 0) + 1
            db.execute(
                text(
                    """
                    INSERT INTO books_import_audit_log (
                        batch_id, user_id, client_id, workspace_id,
                        action, entity_type, entity_id, new_values
                    ) VALUES (
                        :batch_id, :user_id, :client_id, :workspace_id,
                        'review_workbook_decision_update', :entity_type, :entity_id, CAST(:new_values AS jsonb)
                    )
                    """
                ),
                {
                    "batch_id": int(batch["id"]),
                    "user_id": user_id,
                    "client_id": batch.get("client_id"),
                    "workspace_id": batch.get("workspace_id"),
                    "entity_type": update["table"],
                    "entity_id": update["record_id"],
                    "new_values": json.dumps(
                        {
                            "decision": update["decision"],
                            "reviewDecision": update["review_decision"],
                            "reason": update["reason"],
                        },
                        separators=(",", ":"),
                    ),
                },
            )
        db.commit()
    except Exception:
        db.rollback()
        raise

    updated = len(updates)
    return _http_success(
        {"updated": updated, "skipped": skipped, "invalid": 0, "byDecision": by_decision, "errors": errors},
        message=f"Review workbook processed. Updated {updated} row(s).",
    )


@router.get("/books-import/batch/{batch_id}/dry-run")
async def gst_books_import_dry_run(
    batch_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    batch = _books_import_batch_or_404(db, request, user, batch_id)
    module = str(batch.get("module") or "")
    staging_table = BOOKS_IMPORT_STAGING_TABLES.get(module, "books_import_staging_purchases")
    staged_counts = db.execute(
        text(
            f"""
            SELECT decision,
                   match_category,
                   COUNT(*) AS count,
                   SUM(taxable_value) AS taxable,
                   SUM(igst + cgst + sgst) AS tax
              FROM {staging_table}
             WHERE batch_id = :batch_id
             GROUP BY decision, match_category
            """
        ),
        {"batch_id": int(batch["id"])},
    ).mappings().all()
    missing_counts = db.execute(
        text(
            """
            SELECT decision,
                   COUNT(*) AS count,
                   SUM(taxable_value) AS taxable,
                   SUM(igst + cgst + sgst) AS tax
              FROM books_import_missing_items
             WHERE batch_id = :batch_id
             GROUP BY decision
            """
        ),
        {"batch_id": int(batch["id"])},
    ).mappings().all()
    transfer_counts = db.execute(
        text(
            """
            SELECT decision,
                   classification_status,
                   COUNT(*) AS count,
                   SUM(debit_total) AS debit_total
              FROM books_import_transfer_items
             WHERE batch_id = :batch_id
             GROUP BY decision, classification_status
            """
        ),
        {"batch_id": int(batch["id"])},
    ).mappings().all()

    will_insert = will_update = will_ignore = will_flag = 0
    insert_taxable = update_taxable = ignore_taxable = 0.0
    for row in staged_counts:
        count = int(row.get("count") or 0)
        taxable = float(row.get("taxable") or 0)
        decision = str(row.get("decision") or "pending")
        match_category = str(row.get("match_category") or "")
        if match_category == "new" and decision in {"import", "pending"}:
            will_insert += count
            insert_taxable += taxable
        elif match_category == "conflict" and decision == "accept_uploaded":
            will_update += count
            update_taxable += taxable
        elif decision in {"skip", "keep_existing", "reject", "mark_duplicate"}:
            will_ignore += count
            ignore_taxable += taxable
        elif decision == "hold":
            will_flag += count
        elif decision == "pending" and match_category == "matched":
            will_ignore += count
    for row in missing_counts:
        count = int(row.get("count") or 0)
        taxable = float(row.get("taxable") or 0)
        decision = str(row.get("decision") or "pending")
        if decision in {"pending", "keep"}:
            will_ignore += count
            ignore_taxable += taxable
        else:
            will_flag += count
    for row in transfer_counts:
        count = int(row.get("count") or 0)
        if row.get("decision") == "confirm_transfer":
            will_ignore += count
        else:
            will_flag += count
    return _http_success(
        {
            "preview": {
                "willInsert": will_insert,
                "willUpdate": will_update,
                "willIgnore": will_ignore,
                "willFlag": will_flag,
                "totals": {
                    "insert": insert_taxable,
                    "update": update_taxable,
                    "ignore": ignore_taxable,
                },
            },
            "stagedBreakdown": [_sql_row_dict(row) for row in staged_counts],
            "missingBreakdown": [_sql_row_dict(row) for row in missing_counts],
            "transferBreakdown": [_sql_row_dict(row) for row in transfer_counts],
        }
    )


@router.post("/books-import/batch/{batch_id}/apply")
async def gst_books_import_apply(
    batch_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    batch = _books_import_batch_or_404(db, request, user, batch_id)
    db.execute(text("SELECT id FROM books_import_batches WHERE id = :batch_id FOR UPDATE"), {"batch_id": int(batch["id"])})
    if str(batch.get("status") or "") == "completed":
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Batch already applied")

    module = str(batch.get("module") or "")
    if module not in BOOKS_IMPORT_STAGING_TABLES:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Unsupported books import module.")
    staging_table = BOOKS_IMPORT_STAGING_TABLES[module]
    books_table = BOOKS_IMPORT_BOOKS_TABLES[module]
    limits = _books_import_varchar_limits(db, books_table)
    acting_user_id = int(user.id) if getattr(user, "id", None) else batch.get("user_id")

    try:
        db.execute(
            text("UPDATE books_import_batches SET status = 'applying', applied_at = NOW() WHERE id = :batch_id"),
            {"batch_id": int(batch["id"])},
        )

        inserted_count = 0
        updated_count = 0
        ignored_count = 0
        flagged_count = 0

        new_rows = [
            _sql_row_dict(row)
            for row in db.execute(
                text(
                    f"""
                    SELECT *
                      FROM {staging_table}
                     WHERE batch_id = :batch_id
                       AND match_category = 'new'
                       AND decision IN ('import', 'pending')
                       AND is_valid = true
                     ORDER BY row_number, id
                    """
                ),
                {"batch_id": int(batch["id"])},
            ).mappings().all()
        ]
        for row in new_rows:
            result_id = _books_import_insert_book_record(db, batch, row, module, limits)
            db.execute(
                text(
                    f"""
                    UPDATE {staging_table}
                       SET final_status = 'imported',
                           final_result_id = :result_id,
                           decision_by = COALESCE(decision_by, :user_id),
                           decision_at = COALESCE(decision_at, NOW())
                     WHERE id = :row_id
                    """
                ),
                {"result_id": result_id, "user_id": acting_user_id, "row_id": int(row["id"])},
            )
            inserted_count += 1

        conflict_rows = [
            _sql_row_dict(row)
            for row in db.execute(
                text(
                    f"""
                    SELECT *
                      FROM {staging_table}
                     WHERE batch_id = :batch_id
                       AND match_category = 'conflict'
                       AND decision = 'accept_uploaded'
                     ORDER BY row_number, id
                    """
                ),
                {"batch_id": int(batch["id"])},
            ).mappings().all()
        ]
        for row in conflict_rows:
            _books_import_snapshot_existing_record(db, batch, row, module, books_table)
            result_id = _books_import_update_book_record(db, batch, row, module, limits)
            db.execute(
                text(
                    f"""
                    UPDATE {staging_table}
                       SET final_status = 'updated',
                           final_result_id = :result_id,
                           decision_by = COALESCE(decision_by, :user_id),
                           decision_at = COALESCE(decision_at, NOW())
                     WHERE id = :row_id
                    """
                ),
                {"result_id": result_id, "user_id": acting_user_id, "row_id": int(row["id"])},
            )
            updated_count += 1

        ignored_count += _books_import_count_update(
            db,
            f"""
            UPDATE {staging_table}
               SET final_status = 'ignored',
                   decision_by = COALESCE(decision_by, :user_id),
                   decision_at = COALESCE(decision_at, NOW())
             WHERE batch_id = :batch_id
               AND decision IN ('skip', 'keep_existing', 'reject', 'mark_duplicate')
             RETURNING id
            """,
            {"batch_id": int(batch["id"]), "user_id": acting_user_id},
        )
        ignored_count += _books_import_count_update(
            db,
            f"""
            UPDATE {staging_table}
               SET final_status = 'ignored',
                   decision_by = COALESCE(decision_by, :user_id),
                   decision_at = COALESCE(decision_at, NOW())
             WHERE batch_id = :batch_id
               AND match_category = 'matched'
               AND COALESCE(decision, 'pending') = 'pending'
             RETURNING id
            """,
            {"batch_id": int(batch["id"]), "user_id": acting_user_id},
        )
        flagged_count += _books_import_count_update(
            db,
            f"""
            UPDATE {staging_table}
               SET final_status = 'flagged',
                   decision_by = COALESCE(decision_by, :user_id),
                   decision_at = COALESCE(decision_at, NOW())
             WHERE batch_id = :batch_id
               AND decision = 'hold'
             RETURNING id
            """,
            {"batch_id": int(batch["id"]), "user_id": acting_user_id},
        )
        ignored_count += _books_import_count_update(
            db,
            """
            UPDATE books_import_missing_items
               SET final_status = 'ignored',
                   decision_by = COALESCE(decision_by, :user_id),
                   decision_at = COALESCE(decision_at, NOW())
             WHERE batch_id = :batch_id
               AND COALESCE(decision, 'pending') IN ('pending', 'keep')
             RETURNING id
            """,
            {"batch_id": int(batch["id"]), "user_id": acting_user_id},
        )
        flagged_count += _books_import_count_update(
            db,
            """
            UPDATE books_import_missing_items
               SET final_status = 'flagged',
                   decision_by = COALESCE(decision_by, :user_id),
                   decision_at = COALESCE(decision_at, NOW())
             WHERE batch_id = :batch_id
               AND COALESCE(decision, 'pending') NOT IN ('pending', 'keep')
             RETURNING id
            """,
            {"batch_id": int(batch["id"]), "user_id": acting_user_id},
        )
        ignored_count += _books_import_count_update(
            db,
            """
            UPDATE books_import_transfer_items
               SET final_status = 'ignored',
                   decision_by = COALESCE(decision_by, :user_id),
                   decision_at = COALESCE(decision_at, NOW())
             WHERE batch_id = :batch_id
               AND decision = 'confirm_transfer'
             RETURNING id
            """,
            {"batch_id": int(batch["id"]), "user_id": acting_user_id},
        )
        flagged_count += _books_import_count_update(
            db,
            """
            UPDATE books_import_transfer_items
               SET final_status = 'flagged',
                   decision_by = COALESCE(decision_by, :user_id),
                   decision_at = COALESCE(decision_at, NOW())
             WHERE batch_id = :batch_id
               AND COALESCE(decision, 'pending') <> 'confirm_transfer'
             RETURNING id
            """,
            {"batch_id": int(batch["id"]), "user_id": acting_user_id},
        )

        db.execute(
            text(
                """
                UPDATE books_import_batches
                   SET status = 'completed',
                       completed_at = NOW(),
                       inserted_count = :inserted,
                       updated_count = :updated,
                       ignored_count = :ignored,
                       flagged_count = :flagged
                 WHERE id = :batch_id
                """
            ),
            {
                "batch_id": int(batch["id"]),
                "inserted": inserted_count,
                "updated": updated_count,
                "ignored": ignored_count,
                "flagged": flagged_count,
            },
        )
        db.execute(
            text(
                """
                INSERT INTO books_import_audit_log (batch_id, user_id, client_id, workspace_id, action, metadata)
                VALUES (:batch_id, :user_id, :client_id, :workspace_id, 'batch_applied', CAST(:metadata AS jsonb))
                """
            ),
            {
                "batch_id": int(batch["id"]),
                "user_id": acting_user_id,
                "client_id": batch.get("client_id"),
                "workspace_id": batch.get("workspace_id"),
                "metadata": _books_import_json_dump(
                    {
                        "insertedCount": inserted_count,
                        "updatedCount": updated_count,
                        "ignoredCount": ignored_count,
                        "flaggedCount": flagged_count,
                    }
                ),
            },
        )
        db.commit()
    except Exception:
        db.rollback()
        raise

    return _http_success(
        {"inserted": inserted_count, "updated": updated_count, "ignored": ignored_count, "flagged": flagged_count},
        message="Import applied successfully",
    )


@router.post("/books-import/batch/{batch_id}/rollback")
async def gst_books_import_rollback(
    batch_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    batch = _books_import_batch_or_404(db, request, user, batch_id)
    db.execute(text("SELECT id FROM books_import_batches WHERE id = :batch_id FOR UPDATE"), {"batch_id": int(batch["id"])})
    if str(batch.get("status") or "") != "completed":
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Only completed batches can be rolled back")

    module = str(batch.get("module") or "")
    if module not in BOOKS_IMPORT_STAGING_TABLES:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Unsupported books import module.")
    staging_table = BOOKS_IMPORT_STAGING_TABLES[module]
    books_table = BOOKS_IMPORT_BOOKS_TABLES[module]
    acting_user_id = int(user.id) if getattr(user, "id", None) else batch.get("user_id")

    try:
        inserted = db.execute(
            text(
                f"""
                SELECT final_result_id
                  FROM {staging_table}
                 WHERE batch_id = :batch_id
                   AND final_status = 'imported'
                   AND final_result_id IS NOT NULL
                """
            ),
            {"batch_id": int(batch["id"])},
        ).mappings().all()
        for row in inserted:
            db.execute(text(f"DELETE FROM {books_table} WHERE id = :record_id"), {"record_id": int(row["final_result_id"])})

        snapshots = db.execute(
            text(
                """
                SELECT target_record_id, old_data
                  FROM books_import_update_snapshots
                 WHERE batch_id = :batch_id
                   AND target_table = :target_table
                 ORDER BY id DESC
                """
            ),
            {"batch_id": int(batch["id"]), "target_table": books_table},
        ).mappings().all()
        for snapshot in snapshots:
            target_record_id = _parse_positive_int(str(snapshot.get("target_record_id") or ""))
            old_data = snapshot.get("old_data")
            if not target_record_id or not old_data:
                continue
            db.execute(text(f"DELETE FROM {books_table} WHERE id = :record_id"), {"record_id": target_record_id})
            db.execute(
                text(
                    f"""
                    INSERT INTO {books_table}
                    SELECT (json_populate_record(NULL::{books_table}, CAST(:old_data AS json))).*
                    """
                ),
                {"old_data": _books_import_json_dump(old_data)},
            )

        db.execute(
            text(f"UPDATE {staging_table} SET final_status = NULL, final_result_id = NULL WHERE batch_id = :batch_id"),
            {"batch_id": int(batch["id"])},
        )
        db.execute(
            text("DELETE FROM books_import_update_snapshots WHERE batch_id = :batch_id"),
            {"batch_id": int(batch["id"])},
        )
        db.execute(
            text(
                """
                UPDATE books_import_batches
                   SET status = 'staged',
                       completed_at = NULL,
                       inserted_count = 0,
                       updated_count = 0,
                       ignored_count = 0,
                       flagged_count = 0
                 WHERE id = :batch_id
                """
            ),
            {"batch_id": int(batch["id"])},
        )
        db.execute(
            text(
                """
                INSERT INTO books_import_audit_log (batch_id, user_id, client_id, workspace_id, action, metadata)
                VALUES (:batch_id, :user_id, :client_id, :workspace_id, 'batch_rollback', CAST(:metadata AS jsonb))
                """
            ),
            {
                "batch_id": int(batch["id"]),
                "user_id": acting_user_id,
                "client_id": batch.get("client_id"),
                "workspace_id": batch.get("workspace_id"),
                "metadata": _books_import_json_dump(
                    {"rolledBackInserts": len(inserted), "restoredUpdates": len(snapshots)}
                ),
            },
        )
        db.commit()
    except Exception:
        db.rollback()
        raise

    return _http_success(message=f"Rolled back {len(inserted)} inserted records and restored {len(snapshots)} updated records")


@router.delete("/books-import/batch/{batch_id}")
async def gst_delete_books_import_batch(
    batch_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    batch = _books_import_batch_or_404(db, request, user, batch_id)
    if str(batch.get("status") or "") == "completed":
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Cannot delete completed batch. Use rollback first.")
    db.execute(text("DELETE FROM books_import_batches WHERE id = :batch_id"), {"batch_id": int(batch["id"])})
    db.commit()
    return _http_success(message="Batch deleted")


@router.get("/books-import/batches")
async def gst_books_import_batches(
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    query = request.query_params
    client_id = _parse_positive_int(str(query.get("clientId") or query.get("client_id") or ""))
    if not client_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="clientId is required.")
    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    _company_or_404(db, workspace.id, client_id)
    page, limit, offset = _books_import_page(query, default_limit=20, max_limit=200)
    params: dict[str, Any] = {"client_id": client_id}
    filters = ["b.client_id = :client_id"]
    financial_year_id = _query_financial_year_id(query)
    if financial_year_id:
        filters.append("b.financial_year_id = :financial_year_id")
        params["financial_year_id"] = financial_year_id
    module = str(query.get("module") or "").strip()
    if module:
        filters.append("b.module = :module")
        params["module"] = module
    batch_status = str(query.get("status") or "").strip()
    if batch_status:
        filters.append("b.status = :batch_status")
        params["batch_status"] = batch_status
    search = str(query.get("search") or "").strip()
    if search:
        filters.append(
            """
            (
                b.batch_code ILIKE :search
                OR COALESCE(b.error_message, '') ILIKE :search
                OR COALESCE(b.original_filename, '') ILIKE :search
                OR COALESCE(b.stored_filename, '') ILIKE :search
                OR COALESCE(u.name, '') ILIKE :search
                OR COALESCE(u.email, '') ILIKE :search
            )
            """
        )
        params["search"] = f"%{search}%"
    where_sql = " AND ".join(filters)
    base_sql = f"""
        SELECT b.*, u.name AS user_name
          FROM books_import_batches b
          LEFT JOIN users u ON u.id = b.user_id
         WHERE {where_sql}
    """
    total_row = db.execute(text(f"SELECT COUNT(*)::int AS total FROM ({base_sql}) sq"), params).mappings().first()
    total_records = int((total_row or {}).get("total") or 0)
    rows = db.execute(
        text(f"{base_sql} ORDER BY b.created_at DESC LIMIT :limit OFFSET :offset"),
        dict(params, limit=limit, offset=offset),
    ).mappings().all()
    return _http_success(
        {
            "rows": [_sql_row_dict(row) for row in rows],
            "total": total_records,
            "paging": {
                "page": page,
                "limit": limit,
                "totalRecords": total_records,
                "totalPages": max(1, (total_records + limit - 1) // limit),
            },
        }
    )


@router.get("/books-import/batch/{batch_id}/results")
async def gst_books_import_batch_results(
    batch_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    batch = _books_import_batch_or_404(db, request, user, batch_id)
    page, limit, _offset = _books_import_page(request.query_params, default_limit=50, max_limit=500)
    status_filter = str(request.query_params.get("status") or "all").strip().lower()
    if status_filter not in BOOKS_IMPORT_RESULT_STATUS_VALUES:
        status_filter = "all"
    search = str(request.query_params.get("search") or "").strip()
    summary = _books_import_result_summary(db, batch)
    result = _books_import_result_rows(
        db,
        batch,
        status_filter=status_filter,
        search=search,
        page=page,
        limit=limit,
        include_pagination=True,
    )
    batch_payload = dict(batch)
    batch_payload.pop("_company_id", None)
    batch_payload.update(result["sourceInfo"])
    total = int(result.get("total") or 0)
    return _http_success(
        {
            "batch": batch_payload,
            "records": result["records"],
            "summary": summary,
            "total": total,
            "page": page,
            "limit": limit,
            "totalPages": max(1, (total + limit - 1) // limit),
        }
    )


@router.get("/books-import/batch/{batch_id}/export-results")
async def gst_books_import_export_results(
    batch_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> StreamingResponse:
    batch = _books_import_batch_or_404(db, request, user, batch_id)
    status_filter = str(request.query_params.get("status") or "all").strip().lower()
    if status_filter not in BOOKS_IMPORT_RESULT_STATUS_VALUES:
        status_filter = "all"
    search = str(request.query_params.get("search") or "").strip()
    summary = _books_import_result_summary(db, batch)
    result = _books_import_result_rows(
        db,
        batch,
        status_filter=status_filter,
        search=search,
        include_pagination=False,
    )
    summary_rows = [
        {"Metric": "Batch Code", "Value": batch.get("batch_code") or ""},
        {"Metric": "Module", "Value": batch.get("module") or ""},
        {"Metric": "How Imported", "Value": result["sourceInfo"].get("how_imported") or ""},
        {"Metric": "Source Details", "Value": result["sourceInfo"].get("source_label") or ""},
        {"Metric": "Status Filter", "Value": status_filter},
        {"Metric": "All Rows", "Value": summary.get("all", 0)},
        {"Metric": "Imported", "Value": summary.get("imported", 0)},
        {"Metric": "Updated", "Value": summary.get("updated", 0)},
        {"Metric": "Ignored", "Value": summary.get("ignored", 0)},
        {"Metric": "Flagged", "Value": summary.get("flagged", 0)},
        {"Metric": "Pending", "Value": summary.get("pending", 0)},
    ]
    workbook = _rows_to_xlsx_workbook(
        {
            "Summary": summary_rows,
            "Batch Results": [_books_import_result_export_row(row) for row in result["records"]],
        }
    )
    suffix = "all" if status_filter == "all" else status_filter
    return _xlsx_stream_response(workbook, f"batch_results_{batch.get('batch_code') or batch_id}_{suffix}.xlsx")


@router.get("/books-import/batch/{batch_id}/export-conflicts")
async def gst_books_import_export_conflicts(
    batch_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> StreamingResponse:
    batch = _books_import_batch_or_404(db, request, user, batch_id)
    module = str(batch.get("module") or "")
    staging_table = BOOKS_IMPORT_STAGING_TABLES.get(module, "books_import_staging_purchases")
    books_table = BOOKS_IMPORT_BOOKS_TABLES.get(module, "books_purchases")
    rows = db.execute(
        text(
            f"""
            SELECT s.*,
                   CASE WHEN s.matched_existing_id IS NOT NULL THEN row_to_json(e.*) ELSE NULL END AS existing_record
              FROM {staging_table} s
              LEFT JOIN {books_table} e ON e.id = s.matched_existing_id
             WHERE s.batch_id = :batch_id AND s.match_category = 'conflict'
             ORDER BY s.row_number
            """
        ),
        {"batch_id": int(batch["id"])},
    ).mappings().all()
    export_rows: list[dict[str, Any]] = []
    for row_mapping in rows:
        row = _sql_row_dict(row_mapping)
        existing = _books_import_json_object(row.get("existing_record")) or {}
        base = {
            "Row #": row.get("row_number"),
            "Match Confidence": f"{row.get('match_confidence') or 0}%",
            "Decision": row.get("decision") or "Pending",
            "Invoice Number (Uploaded)": row.get("invoice_number") or "",
            "Invoice Number (Existing)": existing.get("invoice_number") or "",
        }
        if module == "sales":
            base.update(
                {
                    "Customer Name (Uploaded)": row.get("customer_name") or "",
                    "Customer Name (Existing)": existing.get("customer_name") or "",
                    "Customer GSTIN (Uploaded)": row.get("customer_gstin") or "",
                    "Customer GSTIN (Existing)": existing.get("customer_gstin") or "",
                    "Date (Uploaded)": row.get("book_date") or row.get("invoice_date") or "",
                    "Date (Existing)": existing.get("book_date") or existing.get("invoice_date") or "",
                    "Taxable (Uploaded)": row.get("taxable_value") or "",
                    "Taxable (Existing)": existing.get("taxable_value") or "",
                    "Taxable Variance": row.get("variance_taxable") or "",
                    "IGST (Uploaded)": row.get("igst") or "",
                    "IGST (Existing)": existing.get("igst") or "",
                    "CGST (Uploaded)": row.get("cgst") or "",
                    "CGST (Existing)": existing.get("cgst") or "",
                    "SGST (Uploaded)": row.get("sgst") or "",
                    "SGST (Existing)": existing.get("sgst") or "",
                    "Total Variance": row.get("variance_total") or "",
                    "Differences": _export_scalar(row.get("differences")),
                }
            )
        else:
            base.update(
                {
                    "Supplier Name (Uploaded)": row.get("supplier_name") or "",
                    "Supplier Name (Existing)": existing.get("supplier_name") or "",
                    "Supplier GSTIN (Uploaded)": row.get("supplier_gstin") or "",
                    "Supplier GSTIN (Existing)": existing.get("supplier_gstin") or "",
                    "Date (Uploaded)": row.get("book_voucher_date") or row.get("invoice_date") or "",
                    "Date (Existing)": existing.get("book_voucher_date") or existing.get("invoice_date") or "",
                    "Taxable (Uploaded)": row.get("taxable_value") or "",
                    "Taxable (Existing)": existing.get("taxable_value") or "",
                    "Taxable Variance": row.get("variance_taxable") or "",
                    "IGST (Uploaded)": row.get("igst") or "",
                    "IGST (Existing)": existing.get("igst") or "",
                    "CGST (Uploaded)": row.get("cgst") or "",
                    "CGST (Existing)": existing.get("cgst") or "",
                    "SGST (Uploaded)": row.get("sgst") or "",
                    "SGST (Existing)": existing.get("sgst") or "",
                    "Total Variance": row.get("variance_total") or "",
                    "ITC Eligible": "Yes" if row.get("itc_eligible") else "No",
                    "Differences": _export_scalar(row.get("differences")),
                }
            )
        export_rows.append(base)
    return _rows_to_xlsx_response(export_rows, "Conflicts", f"conflicts_{batch.get('batch_code') or batch_id}.xlsx")


@router.get("/books-import/batch/{batch_id}/export-errors")
async def gst_books_import_export_errors(
    batch_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> StreamingResponse:
    batch = _books_import_batch_or_404(db, request, user, batch_id)
    module = str(batch.get("module") or "")
    staging_table = BOOKS_IMPORT_STAGING_TABLES.get(module, "books_import_staging_purchases")
    party_select = (
        "s.customer_name AS party_name, s.customer_gstin AS party_gstin"
        if module == "sales"
        else "s.supplier_name AS party_name, s.supplier_gstin AS party_gstin"
    )
    rows = db.execute(
        text(
            f"""
            SELECT
               s.row_number,
               s.match_category,
               s.invoice_number,
               s.invoice_date,
               {party_select},
               s.taxable_value,
               s.igst,
               s.cgst,
               s.sgst,
               s.cess,
               s.invoice_value,
               s.computed_return_period,
               s.is_valid,
               s.is_out_of_period,
               s.is_duplicate_in_upload,
               s.validation_errors,
               s.validation_warnings,
               s.decision,
               s.decision_reason,
               s.match_confidence
              FROM {staging_table} s
             WHERE s.batch_id = :batch_id
               AND (
                 s.is_valid = FALSE
                 OR s.is_out_of_period = TRUE
                 OR s.is_duplicate_in_upload = TRUE
                 OR jsonb_array_length(COALESCE(s.validation_errors, '[]'::jsonb)) > 0
                 OR jsonb_array_length(COALESCE(s.validation_warnings, '[]'::jsonb)) > 0
               )
             ORDER BY s.row_number
            """
        ),
        {"batch_id": int(batch["id"])},
    ).mappings().all()
    export_rows = [
        {
            "row_number": row.get("row_number"),
            "match_category": row.get("match_category"),
            "invoice_number": row.get("invoice_number"),
            "invoice_date": row.get("invoice_date"),
            "party_name": row.get("party_name"),
            "party_gstin": row.get("party_gstin"),
            "taxable_value": row.get("taxable_value"),
            "igst": row.get("igst"),
            "cgst": row.get("cgst"),
            "sgst": row.get("sgst"),
            "cess": row.get("cess"),
            "invoice_value": row.get("invoice_value"),
            "computed_return_period": row.get("computed_return_period"),
            "is_valid": row.get("is_valid"),
            "is_out_of_period": row.get("is_out_of_period"),
            "is_duplicate_in_upload": row.get("is_duplicate_in_upload"),
            "validation_errors": _export_scalar(row.get("validation_errors") or []),
            "validation_warnings": _export_scalar(row.get("validation_warnings") or []),
            "decision": row.get("decision") or "pending",
            "decision_reason": row.get("decision_reason") or "",
            "match_confidence": row.get("match_confidence"),
        }
        for row in rows
    ]
    return _rows_to_xlsx_response(export_rows, "Import Issues", f"import_issues_{batch.get('batch_code') or batch_id}.xlsx")


@router.get("/books-import/template/{module}")
async def gst_books_import_template(
    module: str,
    request: Request,
    user: LocalAuthUser = Depends(get_current_user),
) -> StreamingResponse:
    _ = (request, user)
    module_name = str(module or "").strip().lower()
    if module_name not in {"sales", "purchases"}:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Module must be sales or purchases")
    return _xlsx_stream_response(_books_import_template_workbook(module_name), f"books_{module_name}_template.xlsx")


@router.get("/books/sales/client/{client_id}/file-gstr1/options")
async def gst_books_sales_file_gstr1_options(
    client_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    financial_year_id = _query_financial_year_id(request.query_params, required=True)
    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    company = _company_or_404(db, workspace.id, client_id)
    financial_year = _portal_financial_year_context(
        db,
        workspace_id=int(workspace.id),
        client_id=client_id,
        financial_year_id=int(financial_year_id),
    )
    periods = sorted(_books_gstr1_financial_year_periods(financial_year), key=_books_gstr1_sort_value)
    filing_map = _books_gstr1_filing_status_map(db, client_id=client_id, financial_year_id=int(financial_year_id), periods=periods)
    gstin = _books_effective_gstin(db, company, request, {"gstinId": request.query_params.get("gstinId") or request.query_params.get("gstin_id")})
    return _http_success(
        {
            "financialYear": financial_year,
            "financialYearId": financial_year_id,
            "requestedFinancialYearId": financial_year_id,
            "financialYearRemapped": False,
            "financialYearResolutionReason": None,
            "gstin": gstin,
            "eligiblePeriods": _books_gstr1_eligible_periods(financial_year, filing_map),
            "periods": [
                filing_map.get(period)
                or {"returnPeriod": period, "label": _books_gstr1_label(period), "filingStatus": "NOT_FILED", "filed": False}
                for period in periods
            ],
        }
    )


@router.get("/books/sales/client/{client_id}/file-gstr1/preview")
async def gst_books_sales_file_gstr1_preview(
    client_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    financial_year_id = _query_financial_year_id(request.query_params, required=True)
    return_period = _einvoice_normalize_return_period(request.query_params.get("returnPeriod") or request.query_params.get("return_period"))
    if not return_period:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid returnPeriod is required.")
    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    company = _company_or_404(db, workspace.id, client_id)
    financial_year = _portal_financial_year_context(
        db,
        workspace_id=int(workspace.id),
        client_id=client_id,
        financial_year_id=int(financial_year_id),
    )
    if not _return_period_in_financial_year(return_period, financial_year):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Return period is outside the selected financial year.")
    gstin = _books_effective_gstin(db, company, request, {"gstinId": request.query_params.get("gstinId") or request.query_params.get("gstin_id")})
    filters = _books_gstr1_file_filters(int(financial_year_id), return_period, int(gstin["id"]) if gstin and gstin.get("id") else None)
    page = _parse_page(request.query_params.get("page"))
    limit = min(500, max(1, _parse_positive_int(str(request.query_params.get("limit") or "")) or 50))
    dataset = _books_load_dataset(db, module_key="sales", client_id=client_id, filters=filters, page=page, limit=limit)
    all_dataset = _books_load_dataset(db, module_key="sales", client_id=client_id, filters=filters, page=1, limit=0)
    issues = _books_gstr1_file_issues(all_dataset["records"])
    issue_counts = _books_gstr1_issue_counts(issues)
    can_generate = bool(all_dataset["records"]) and issue_counts["errors"] == 0
    json_preview = None
    if can_generate:
        try:
            supplier_profile = _books_gstr1_export_profile(
                db,
                company,
                requested_gstin_id=filters.get("gstinId"),
                rows=all_dataset["records"],
            )
            payload = _books_gstr1_build_json(all_dataset["records"], supplier_profile)
            json_preview = {
                "gstin": payload.get("gstin"),
                "returnPeriod": payload.get("fp"),
                "sections": _books_gstr1_section_summary(payload),
                "totals": _books_gstr1_totals(all_dataset["records"]),
            }
        except HTTPException as exc:
            can_generate = False
            issues.insert(
                0,
                {
                    "code": "JSON_BUILD_ERROR",
                    "severity": "error",
                    "message": str(exc.detail),
                    "rowId": None,
                    "invoiceNumber": None,
                    "party": None,
                },
            )
    return _http_success(
        {
            "gstin": gstin,
            "financialYearId": financial_year_id,
            "requestedFinancialYearId": financial_year_id,
            "financialYearRemapped": False,
            "returnPeriod": return_period,
            "label": _books_gstr1_label(return_period),
            "month": _books_gstr1_month_name(return_period),
            "records": dataset["records"],
            "summary": dataset["summary"],
            "total": all_dataset["totalRecords"],
            "pagination": dataset["pagination"],
            "issues": issues,
            "issueCounts": _books_gstr1_issue_counts(issues),
            "canGenerate": can_generate,
            "noTransactions": all_dataset["totalRecords"] == 0,
            "jsonPreview": json_preview,
        }
    )


@router.post("/books/sales/client/{client_id}/file-gstr1/generate")
async def gst_books_sales_file_gstr1_generate(
    client_id: int,
    payload: Dict[str, Any],
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    data = payload or {}
    financial_year_id = _parse_positive_int(str(data.get("financialYearId") or data.get("financial_year_id") or request.query_params.get("financialYearId") or ""))
    return_period = _einvoice_normalize_return_period(data.get("returnPeriod") or data.get("return_period") or request.query_params.get("returnPeriod"))
    if not financial_year_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="financialYearId is required.")
    if not return_period:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid returnPeriod is required.")
    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    company = _company_or_404(db, workspace.id, client_id)
    financial_year = _portal_financial_year_context(
        db,
        workspace_id=int(workspace.id),
        client_id=client_id,
        financial_year_id=financial_year_id,
    )
    if not _return_period_in_financial_year(return_period, financial_year):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Return period is outside the selected financial year.")
    gstin = _books_effective_gstin(
        db,
        company,
        request,
        {"gstinId": data.get("gstinId") or data.get("gstin_id") or request.query_params.get("gstinId") or request.query_params.get("gstin_id")},
    )
    generated = _books_generate_gstr1_file(
        db,
        user=user,
        company=company,
        client_id=client_id,
        financial_year_id=financial_year_id,
        return_period=return_period,
        gstin_id=int(gstin["id"]) if gstin and gstin.get("id") else None,
        selected_ids=data.get("selectedIds") or data.get("ids") or request.query_params.get("ids"),
        document_summary=data.get("documentSummary") or data.get("document_summary"),
        hsn_summary=data.get("hsnSummary") or data.get("hsn_summary"),
    )
    return _http_success(
        {
            "downloadId": generated["downloadId"],
            "financialYearId": financial_year_id,
            "requestedFinancialYearId": financial_year_id,
            "financialYearRemapped": False,
            "filename": generated["filename"],
            "generatedFile": generated["generatedFile"],
            "recordCount": generated["recordCount"],
            "sectionSummary": generated["sectionSummary"],
            "totals": generated["totals"],
            "issueCounts": generated["issueCounts"],
            "payload": generated["payload"],
        },
        message="GSTR-1 JSON generated.",
    )


@router.post("/books/sales/client/{client_id}/file-gstr1/mark-filed")
async def gst_books_sales_file_gstr1_mark_filed(
    client_id: int,
    payload: Dict[str, Any],
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    data = payload or {}
    financial_year_id = _parse_positive_int(str(data.get("financialYearId") or data.get("financial_year_id") or ""))
    return_period = _einvoice_normalize_return_period(data.get("returnPeriod") or data.get("return_period"))
    filed_date = _einvoice_parse_date_value(data.get("filedDate") or data.get("filed_date") or date.today().isoformat())
    arn = (_clean_optional_text(data.get("arn")) or "")[:64] or None
    if not financial_year_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="financialYearId is required.")
    if not return_period:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid returnPeriod is required.")
    if not filed_date:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid filedDate is required.")
    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    _company_or_404(db, workspace.id, client_id)
    financial_year = _portal_financial_year_context(
        db,
        workspace_id=int(workspace.id),
        client_id=client_id,
        financial_year_id=financial_year_id,
    )
    if not _return_period_in_financial_year(return_period, financial_year):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Return period is outside the selected financial year.")
    db.execute(
        text(
            """
            INSERT INTO gst_filing_summary (
                client_id, financial_year_id, return_period, return_type, filing_status,
                filed_date, arn, source, raw_data, synced_at, created_by, updated_at
            ) VALUES (
                :client_id, :financial_year_id, :return_period, 'GSTR1', 'FILED',
                CAST(:filed_date AS date), :arn, 'MANUAL_FILE_GSTR1', CAST(:raw_data AS jsonb), CURRENT_TIMESTAMP, :created_by, CURRENT_TIMESTAMP
            )
            ON CONFLICT (client_id, financial_year_id, return_period, return_type)
            DO UPDATE SET
                filing_status = 'FILED',
                filed_date = EXCLUDED.filed_date,
                arn = EXCLUDED.arn,
                source = EXCLUDED.source,
                raw_data = EXCLUDED.raw_data,
                synced_at = CURRENT_TIMESTAMP,
                created_by = EXCLUDED.created_by,
                updated_at = CURRENT_TIMESTAMP
            """
        ),
        {
            "client_id": client_id,
            "financial_year_id": financial_year_id,
            "return_period": return_period,
            "filed_date": filed_date,
            "arn": arn,
            "raw_data": json.dumps({"updatedFrom": "file_gstr1", "filedDate": filed_date, "arn": arn}),
            "created_by": int(user.id) if getattr(user, "id", None) else None,
        },
    )
    db.execute(
        text(
            """
            UPDATE gstr1_data
               SET filing_date = COALESCE(CAST(:filed_date AS date), filing_date),
                   arn = COALESCE(:arn, arn)
             WHERE client_id = :client_id
               AND financial_year_id = :financial_year_id
               AND return_period = :return_period
            """
        ),
        {"client_id": client_id, "financial_year_id": financial_year_id, "return_period": return_period, "filed_date": filed_date, "arn": arn},
    )
    _books_log_gst_activity(
        db,
        client_id=client_id,
        financial_year_id=financial_year_id,
        module_key="gstr1",
        action_type="gstr1_return_marked_filed",
        severity="info",
        entity_type="gst_filing_summary",
        entity_ids={"returnPeriod": return_period},
        details={"returnPeriod": return_period, "filedDate": filed_date, "arn": arn},
        created_by=int(user.id) if getattr(user, "id", None) else None,
    )
    db.commit()
    return _http_success(
        {"returnPeriod": return_period, "filedDate": filed_date, "arn": arn, "filingStatus": "FILED"},
        message=f"GSTR-1 marked filed for {_books_gstr1_label(return_period)}.",
    )


@router.get("/books/sales/client/{client_id}/gstr1-json")
async def gst_books_sales_gstr1_json(
    client_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> StreamingResponse:
    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    company = _company_or_404(db, workspace.id, client_id)
    filters = _books_parse_filters(db, company, request, "sales")
    if not filters.get("financialYearId"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Financial year is required.")
    ids = _books_parse_ids(request.query_params.get("ids"))
    if not ids:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Select Books Sales transactions before generating GSTR-1 JSON.")
    dataset = _books_load_dataset(db, module_key="sales", client_id=client_id, filters=filters, page=1, limit=0, ids=ids)
    if not dataset["records"]:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No selected Books Sales rows were found for the current scope.")
    if len(dataset["records"]) != len(ids):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Some selected rows are outside the current client, financial year, period, or GSTIN scope.",
        )
    supplier_profile = _books_gstr1_export_profile(db, company, requested_gstin_id=filters.get("gstinId"), rows=dataset["records"])
    payload = _books_gstr1_build_json(dataset["records"], supplier_profile)
    filename = f"gstr1_books_{payload.get('gstin') or 'gstin'}_{payload.get('fp') or filters.get('returnPeriod') or 'period'}_selected.json"
    generated_file = _books_gstr1_save_download_file(
        client_id=client_id,
        financial_year_id=int(filters["financialYearId"]),
        filename=filename,
        payload=payload,
    )
    _books_log_gst_activity(
        db,
        client_id=client_id,
        financial_year_id=int(filters["financialYearId"]),
        module_key="gstr1",
        action_type="gstr1_json_generated",
        severity="info",
        entity_type="books_sales",
        entity_ids={"booksSalesIds": ids},
        details={
            "source": "books_sales_selected",
            "format": "json",
            "version": payload.get("version"),
            "gstin": payload.get("gstin"),
            "returnPeriod": payload.get("fp"),
            "selectedCount": len(dataset["records"]),
            "filename": filename,
            "generatedFile": generated_file,
            "sections": _books_gstr1_section_summary(payload),
            "totals": _books_gstr1_totals(dataset["records"]),
        },
        created_by=int(user.id) if getattr(user, "id", None) else None,
    )
    db.commit()
    return StreamingResponse(
        io.BytesIO(json.dumps(_einvoice_json_safe(payload), indent=2).encode("utf-8")),
        media_type="application/json; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{_books_gstr1_safe_download_filename(filename)}"'},
    )


@router.get("/books/downloads/client/{client_id}")
async def gst_books_generated_downloads(
    client_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    _company_or_404(db, workspace.id, client_id)
    financial_year_id = _query_financial_year_id(request.query_params)
    page = _parse_page(request.query_params.get("page"))
    page_size = _parse_page_size(request.query_params.get("pageSize") or request.query_params.get("page_size"), default=50, maximum=200)
    offset = (page - 1) * page_size
    filters = ["a.client_id = :client_id", "a.module_key = 'gstr1'", "a.action_type = 'gstr1_json_generated'"]
    params: dict[str, Any] = {"client_id": client_id}
    if financial_year_id:
        filters.append("a.financial_year_id = :financial_year_id")
        params["financial_year_id"] = financial_year_id
    where_sql = " AND ".join(filters)
    summary = db.execute(
        text(
            f"""
            SELECT COUNT(*)::int AS total,
                   COALESCE(SUM(CASE WHEN a.severity = 'info' THEN 1 ELSE 0 END), 0)::int AS completed,
                   COALESCE(SUM(CASE WHEN (a.details->>'source') = 'books_sales_selected' THEN 1 ELSE 0 END), 0)::int AS books_sales,
                   COALESCE(SUM(CASE WHEN (a.details->'generatedFile'->>'path') IS NOT NULL THEN 1 ELSE 0 END), 0)::int AS available_files
              FROM gst_activity_log a
             WHERE {where_sql}
            """
        ),
        params,
    ).mappings().first()
    rows = db.execute(
        text(
            f"""
            SELECT a.id,
                   a.client_id,
                   a.financial_year_id,
                   NULL::text AS financial_year_name,
                   a.action_type,
                   a.severity,
                   a.entity_type,
                   a.entity_ids,
                   a.details,
                   a.created_by,
                   COALESCE(u.name, u.email, CONCAT('User #', a.created_by::text)) AS actor_name,
                   a.created_at
              FROM gst_activity_log a
              LEFT JOIN users u ON u.id = a.created_by
             WHERE {where_sql}
             ORDER BY a.created_at DESC, a.id DESC
             LIMIT :limit OFFSET :offset
            """
        ),
        {**params, "limit": page_size, "offset": offset},
    ).mappings().all()
    summary_data = _sql_row_dict(summary) if summary else {"total": 0, "completed": 0, "books_sales": 0, "available_files": 0}
    return _http_success(
        {
            "rows": [_sql_row_dict(row) for row in rows],
            "summary": summary_data,
            "pagination": {
                "page": page,
                "pageSize": page_size,
                "total": int(summary_data.get("total") or 0),
                "totalPages": max(1, (int(summary_data.get("total") or 0) + page_size - 1) // page_size),
            },
        }
    )


@router.get("/books/downloads/client/{client_id}/{download_id}/download")
async def gst_books_generated_download_file(
    client_id: int,
    download_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> FileResponse:
    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    _company_or_404(db, workspace.id, client_id)
    row = db.execute(
        text(
            """
            SELECT id, client_id, financial_year_id, action_type, details, created_at
              FROM gst_activity_log
             WHERE id = :download_id
               AND client_id = :client_id
               AND module_key = 'gstr1'
               AND action_type = 'gstr1_json_generated'
             LIMIT 1
            """
        ),
        {"download_id": download_id, "client_id": client_id},
    ).mappings().first()
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Generated GSTR-1 JSON download not found.")
    details = row.get("details") if isinstance(row.get("details"), dict) else {}
    file_info = details.get("generatedFile") if isinstance(details.get("generatedFile"), dict) else {}
    file_path = _books_gstr1_resolve_download_path(file_info.get("path"))
    if not file_info.get("path") or not file_path:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Generated GSTR-1 JSON file is not available.")
    if not file_path.exists():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Generated GSTR-1 JSON file was not found on server.")
    download_name = _books_gstr1_safe_download_filename(file_info.get("filename") or details.get("filename") or file_path.name)
    return FileResponse(file_path, filename=download_name, media_type="application/json; charset=utf-8")


@router.post("/books/sales/import")
async def gst_books_sales_direct_import(
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return await _books_direct_file_import(module="sales", request=request, db=db, user=user)


@router.post("/books/purchases/import")
async def gst_books_purchases_direct_import(
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return await _books_direct_file_import(module="purchases", request=request, db=db, user=user)


def _books_export_response(
    *,
    module_key: str,
    client_id: int,
    request: Request,
    db: Session,
    user: LocalAuthUser,
) -> StreamingResponse:
    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    company = _company_or_404(db, workspace.id, client_id)
    filters = _books_parse_filters(db, company, request, module_key)
    if not filters.get("financialYearId"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Financial year is required.")
    export_format = str(request.query_params.get("format") or "csv").strip().lower()
    if export_format not in {"csv", "xlsx"}:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Unsupported export format. Use csv or xlsx.")
    ids = _books_parse_ids(request.query_params.get("ids"))
    dataset = _books_load_dataset(
        db,
        module_key=module_key,
        client_id=client_id,
        filters=filters,
        page=1,
        limit=0,
        ids=ids,
    )
    preferred_columns = BOOKS_SALES_EXPORT_COLUMN_ORDER if module_key == "sales" else BOOKS_PURCHASE_EXPORT_COLUMN_ORDER
    rows = _ordered_export_rows(dataset["records"], preferred_columns)
    safe_period = filters.get("returnPeriod") or "all"
    safe_scope = "selected" if ids else "filtered"
    filename = f"books_{module_key}_{filters['financialYearId']}_{safe_period}_{safe_scope}.{export_format}"
    if export_format == "xlsx":
        return _rows_to_xlsx_response(rows, f"books_{module_key}", filename)
    return _rows_to_csv_response(rows, filename)


@router.get("/books/sales/client/{client_id}/export")
async def gst_books_sales_export(
    client_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> StreamingResponse:
    return _books_export_response(module_key="sales", client_id=client_id, request=request, db=db, user=user)


@router.get("/books/purchases/client/{client_id}/export")
async def gst_books_purchases_export(
    client_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> StreamingResponse:
    return _books_export_response(module_key="purchases", client_id=client_id, request=request, db=db, user=user)


@router.get("/books/sales/client/{client_id}")
async def gst_books_sales_for_client(
    client_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    company = _company_or_404(db, workspace.id, client_id)
    filters = _books_parse_filters(db, company, request, "sales")
    if not filters.get("financialYearId"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Financial year is required.")
    page = _parse_page(request.query_params.get("page"))
    requested_limit = _parse_positive_int(request.query_params.get("limit")) or 25
    limit = min(1000, max(1, requested_limit))
    dataset = _books_load_dataset(db, module_key="sales", client_id=client_id, filters=filters, page=page, limit=limit)
    return _http_success(
        {
            "records": dataset["records"],
            "summary": dataset["summary"],
            "total": dataset["totalRecords"],
            "pagination": dataset["pagination"],
        }
    )


@router.post("/books/sales", status_code=status.HTTP_201_CREATED)
async def gst_create_books_sale(
    payload: Dict[str, Any],
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    data = payload or {}
    client_id = _parse_positive_int(str(_books_payload_get(data, "client_id", "clientId") or ""))
    invoice_number = _clean_optional_text(_books_payload_get(data, "invoice_number", "invoiceNumber"))
    if not client_id or not invoice_number:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Client ID and Invoice Number are required.")

    book_date_raw = _books_payload_get(data, "book_date", "bookDate")
    book_date = _einvoice_parse_date_value(book_date_raw)
    if not book_date:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Book Date is required.")
    record_return_period = _books_return_period_from_date(book_date)
    if not record_return_period:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Book Date is required.")

    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    company = _company_or_404(db, workspace.id, client_id)
    gstin_id = _books_selected_gstin_id(db, company, request, data)
    row = db.execute(
        text(
            """
            INSERT INTO books_sales (
                client_id, financial_year_id, return_period, invoice_number, invoice_date, book_date,
                customer_name, customer_gstin, place_of_supply, reverse_charge, applicable_tax_rate_pct,
                invoice_type, note_type, ecommerce_gstin, other_amount, sales_ledger_name, vch_type, voucher_reference,
                invoice_value, taxable_value, igst, cgst, sgst, cess, rate, hsn_code, description, gstin_id
            ) VALUES (
                :client_id, :financial_year_id, :return_period, :invoice_number, :invoice_date, :book_date,
                :customer_name, :customer_gstin, :place_of_supply, :reverse_charge, :applicable_tax_rate_pct,
                :invoice_type, :note_type, :ecommerce_gstin, :other_amount, :sales_ledger_name, :vch_type, :voucher_reference,
                :invoice_value, :taxable_value, :igst, :cgst, :sgst, :cess, :rate, :hsn_code, :description, :gstin_id
            )
            RETURNING *
            """
        ),
        {
            "client_id": client_id,
            "financial_year_id": _parse_positive_int(str(_books_payload_get(data, "financial_year_id", "financialYearId") or "")),
            "return_period": record_return_period,
            "invoice_number": invoice_number,
            "invoice_date": _einvoice_parse_date_value(_books_payload_get(data, "invoice_date", "invoiceDate")),
            "book_date": book_date,
            "customer_name": _books_payload_get(data, "customer_name", "customerName"),
            "customer_gstin": _books_payload_get(data, "customer_gstin", "customerGstin"),
            "place_of_supply": _books_payload_get(data, "place_of_supply", "placeOfSupply"),
            "reverse_charge": _books_payload_get(data, "reverse_charge", "reverseCharge"),
            "applicable_tax_rate_pct": _books_parse_number(_books_payload_get(data, "applicable_tax_rate_pct", "applicableTaxRatePct"), None),
            "invoice_type": _books_payload_get(data, "invoice_type", "invoiceType"),
            "note_type": _books_payload_get(data, "note_type", "noteType"),
            "ecommerce_gstin": _books_payload_get(data, "ecommerce_gstin", "ecommerceGstin"),
            "other_amount": _books_parse_number(_books_payload_get(data, "other_amount", "otherAmount"), 0) or 0,
            "sales_ledger_name": _books_payload_get(data, "sales_ledger_name", "salesLedgerName"),
            "vch_type": _books_payload_get(data, "vch_type", "vchType"),
            "voucher_reference": _books_payload_get(data, "voucher_reference", "voucherReference"),
            "invoice_value": _books_parse_number(_books_payload_get(data, "invoice_value", "invoiceValue"), 0) or 0,
            "taxable_value": _books_parse_number(_books_payload_get(data, "taxable_value", "taxableValue"), 0) or 0,
            "igst": _books_parse_number(_books_payload_get(data, "igst"), 0) or 0,
            "cgst": _books_parse_number(_books_payload_get(data, "cgst"), 0) or 0,
            "sgst": _books_parse_number(_books_payload_get(data, "sgst"), 0) or 0,
            "cess": _books_parse_number(_books_payload_get(data, "cess"), 0) or 0,
            "rate": _books_parse_number(_books_payload_get(data, "rate"), 0) or 0,
            "hsn_code": _books_payload_get(data, "hsn_code", "hsnCode"),
            "description": _books_payload_get(data, "description"),
            "gstin_id": gstin_id,
        },
    ).mappings().first()
    db.commit()
    return _http_success({"record": _sql_row_dict(row)}, message="Sales record added.")


@router.put("/books/sales/{record_id}")
async def gst_update_books_sale(
    record_id: int,
    payload: Dict[str, Any],
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    if record_id <= 0:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid record id is required.")
    scoped = _books_scoped_record(db, request, user, table_name="books_sales", record_id=record_id)
    data = payload or {}
    has_book_date = "book_date" in data or "bookDate" in data
    book_date = None
    next_return_period = None
    if has_book_date:
        raw_book_date = _books_payload_get(data, "book_date", "bookDate")
        book_date = _einvoice_parse_date_value(raw_book_date)
        if not book_date:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Book Date is required.")
        next_return_period = _books_return_period_from_date(book_date)

    row = db.execute(
        text(
            """
            UPDATE books_sales SET
                invoice_number = COALESCE(:invoice_number, invoice_number),
                invoice_date = COALESCE(:invoice_date, invoice_date),
                book_date = COALESCE(:book_date, book_date),
                return_period = COALESCE(:return_period, return_period),
                customer_name = COALESCE(:customer_name, customer_name),
                customer_gstin = COALESCE(:customer_gstin, customer_gstin),
                place_of_supply = COALESCE(:place_of_supply, place_of_supply),
                reverse_charge = COALESCE(:reverse_charge, reverse_charge),
                applicable_tax_rate_pct = COALESCE(:applicable_tax_rate_pct, applicable_tax_rate_pct),
                invoice_type = COALESCE(:invoice_type, invoice_type),
                note_type = COALESCE(:note_type, note_type),
                ecommerce_gstin = COALESCE(:ecommerce_gstin, ecommerce_gstin),
                other_amount = COALESCE(:other_amount, other_amount),
                sales_ledger_name = COALESCE(:sales_ledger_name, sales_ledger_name),
                vch_type = COALESCE(:vch_type, vch_type),
                voucher_reference = COALESCE(:voucher_reference, voucher_reference),
                invoice_value = COALESCE(:invoice_value, invoice_value),
                taxable_value = COALESCE(:taxable_value, taxable_value),
                igst = COALESCE(:igst, igst),
                cgst = COALESCE(:cgst, cgst),
                sgst = COALESCE(:sgst, sgst),
                cess = COALESCE(:cess, cess),
                rate = COALESCE(:rate, rate),
                hsn_code = COALESCE(:hsn_code, hsn_code),
                description = COALESCE(:description, description)
             WHERE id = :record_id AND client_id = :client_id
             RETURNING *
            """
        ),
        {
            "record_id": record_id,
            "client_id": int(scoped["client_id"]),
            "invoice_number": _books_body_text(data, "invoice_number") if "invoice_number" in data else _books_body_text(data, "invoiceNumber"),
            "invoice_date": _einvoice_parse_date_value(_books_payload_get(data, "invoice_date", "invoiceDate"))
            if ("invoice_date" in data or "invoiceDate" in data)
            else None,
            "book_date": book_date,
            "return_period": next_return_period,
            "customer_name": _books_body_text(data, "customer_name") if "customer_name" in data else _books_body_text(data, "customerName"),
            "customer_gstin": _books_body_text(data, "customer_gstin") if "customer_gstin" in data else _books_body_text(data, "customerGstin"),
            "place_of_supply": _books_body_text(data, "place_of_supply") if "place_of_supply" in data else _books_body_text(data, "placeOfSupply"),
            "reverse_charge": _books_body_text(data, "reverse_charge") if "reverse_charge" in data else _books_body_text(data, "reverseCharge"),
            "applicable_tax_rate_pct": _books_body_number(data, "applicable_tax_rate_pct")
            if "applicable_tax_rate_pct" in data
            else _books_body_number(data, "applicableTaxRatePct"),
            "invoice_type": _books_body_text(data, "invoice_type") if "invoice_type" in data else _books_body_text(data, "invoiceType"),
            "note_type": _books_body_text(data, "note_type") if "note_type" in data else _books_body_text(data, "noteType"),
            "ecommerce_gstin": _books_body_text(data, "ecommerce_gstin") if "ecommerce_gstin" in data else _books_body_text(data, "ecommerceGstin"),
            "other_amount": _books_body_number(data, "other_amount") if "other_amount" in data else _books_body_number(data, "otherAmount"),
            "sales_ledger_name": _books_body_text(data, "sales_ledger_name") if "sales_ledger_name" in data else _books_body_text(data, "salesLedgerName"),
            "vch_type": _books_body_text(data, "vch_type") if "vch_type" in data else _books_body_text(data, "vchType"),
            "voucher_reference": _books_body_text(data, "voucher_reference") if "voucher_reference" in data else _books_body_text(data, "voucherReference"),
            "invoice_value": _books_body_number(data, "invoice_value") if "invoice_value" in data else _books_body_number(data, "invoiceValue"),
            "taxable_value": _books_body_number(data, "taxable_value") if "taxable_value" in data else _books_body_number(data, "taxableValue"),
            "igst": _books_body_number(data, "igst"),
            "cgst": _books_body_number(data, "cgst"),
            "sgst": _books_body_number(data, "sgst"),
            "cess": _books_body_number(data, "cess"),
            "rate": _books_body_number(data, "rate"),
            "hsn_code": _books_body_text(data, "hsn_code") if "hsn_code" in data else _books_body_text(data, "hsnCode"),
            "description": _books_body_text(data, "description"),
        },
    ).mappings().first()
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Sales record not found.")
    db.commit()
    return _http_success({"record": _sql_row_dict(row)}, message="Sales record updated.")


@router.delete("/books/sales/{record_id}")
async def gst_delete_books_sale(
    record_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    if record_id <= 0:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid record id is required.")
    scoped = _books_scoped_record(db, request, user, table_name="books_sales", record_id=record_id)
    result = db.execute(
        text("DELETE FROM books_sales WHERE id = :record_id AND client_id = :client_id"),
        {"record_id": record_id, "client_id": int(scoped["client_id"])},
    )
    db.commit()
    if not int(result.rowcount or 0):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Sales record not found.")
    return _http_success(message="Sales record deleted.")


@router.delete("/books/sales/client/{client_id}")
async def gst_delete_books_sales_for_client(
    client_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    _company_or_404(db, workspace.id, client_id)
    db.execute(text("DELETE FROM books_sales WHERE client_id = :client_id"), {"client_id": client_id})
    db.commit()
    return _http_success(message="All sales records deleted.")


@router.delete("/books/sales/client/{client_id}/period/{return_period}")
async def gst_delete_books_sales_period(
    client_id: int,
    return_period: str,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    _company_or_404(db, workspace.id, client_id)
    filters = ["client_id = :client_id", "return_period = :return_period"]
    params: dict[str, Any] = {"client_id": client_id, "return_period": return_period}
    financial_year_id = _query_financial_year_id(request.query_params)
    if financial_year_id:
        filters.append("financial_year_id = :financial_year_id")
        params["financial_year_id"] = financial_year_id
    db.execute(text(f"DELETE FROM books_sales WHERE {' AND '.join(filters)}"), params)
    db.commit()
    return _http_success(message="Sales records for the period deleted.")


@router.delete("/books/sales/client/{client_id}/range")
async def gst_delete_books_sales_range(
    client_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    _company_or_404(db, workspace.id, client_id)
    start_date = _books_parse_filter_date(_books_query_text(request.query_params, "start_date", "startDate"))
    end_date = _books_parse_filter_date(_books_query_text(request.query_params, "end_date", "endDate"))
    if not start_date or not end_date:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="start_date and end_date are required")
    _books_validate_date_range(start_date, end_date)
    filters = ["client_id = :client_id", "COALESCE(book_date, invoice_date) BETWEEN CAST(:start_date AS date) AND CAST(:end_date AS date)"]
    params: dict[str, Any] = {"client_id": client_id, "start_date": start_date, "end_date": end_date}
    financial_year_id = _query_financial_year_id(request.query_params)
    if financial_year_id:
        filters.append("financial_year_id = :financial_year_id")
        params["financial_year_id"] = financial_year_id
    db.execute(text(f"DELETE FROM books_sales WHERE {' AND '.join(filters)}"), params)
    db.commit()
    return _http_success(message="Sales records for the range deleted.")


@router.get("/books/purchases/client/{client_id}")
async def gst_books_purchases_for_client(
    client_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    company = _company_or_404(db, workspace.id, client_id)
    filters = _books_parse_filters(db, company, request, "purchases")
    if not filters.get("financialYearId"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Financial year is required.")
    page = _parse_page(request.query_params.get("page"))
    requested_limit = _parse_positive_int(request.query_params.get("limit")) or 25
    limit = min(1000, max(1, requested_limit))
    dataset = _books_load_dataset(db, module_key="purchases", client_id=client_id, filters=filters, page=page, limit=limit)
    return _http_success(
        {
            "records": dataset["records"],
            "summary": dataset["summary"],
            "total": dataset["totalRecords"],
            "pagination": dataset["pagination"],
        }
    )


@router.post("/books/purchases", status_code=status.HTTP_201_CREATED)
async def gst_create_books_purchase(
    payload: Dict[str, Any],
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    data = payload or {}
    client_id = _parse_positive_int(str(_books_payload_get(data, "client_id", "clientId") or ""))
    invoice_number = _clean_optional_text(_books_payload_get(data, "invoice_number", "invoiceNumber"))
    if not client_id or not invoice_number:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Client ID and Invoice Number are required.")

    book_voucher_date_raw = _books_payload_get(data, "book_voucher_date", "bookVoucherDate")
    book_voucher_date = _einvoice_parse_date_value(book_voucher_date_raw)
    if not book_voucher_date:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Book Voucher Date is required.")
    record_return_period = _books_return_period_from_date(book_voucher_date)
    if not record_return_period:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Book Voucher Date is required.")

    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    company = _company_or_404(db, workspace.id, client_id)
    gstin_id = _books_selected_gstin_id(db, company, request, data)
    row = db.execute(
        text(
            """
            INSERT INTO books_purchases (
                client_id, financial_year_id, return_period, invoice_number, invoice_date,
                supplier_name, supplier_gstin, book_voucher_number, book_voucher_date, voucher_type,
                ledger_name, expense_category, place_of_supply, reverse_charge, applicable_tax_rate_pct,
                note_type, other_amount, boe_date, boe_number, invoice_value,
                taxable_value, igst, cgst, sgst, cess, rate, hsn_code, description, itc_eligible, gstin_id
            ) VALUES (
                :client_id, :financial_year_id, :return_period, :invoice_number, :invoice_date,
                :supplier_name, :supplier_gstin, :book_voucher_number, :book_voucher_date, :voucher_type,
                :ledger_name, :expense_category, :place_of_supply, :reverse_charge, :applicable_tax_rate_pct,
                :note_type, :other_amount, :boe_date, :boe_number, :invoice_value,
                :taxable_value, :igst, :cgst, :sgst, :cess, :rate, :hsn_code, :description, :itc_eligible, :gstin_id
            )
            RETURNING *
            """
        ),
        {
            "client_id": client_id,
            "financial_year_id": _parse_positive_int(str(_books_payload_get(data, "financial_year_id", "financialYearId") or "")),
            "return_period": record_return_period,
            "invoice_number": invoice_number,
            "invoice_date": _einvoice_parse_date_value(_books_payload_get(data, "invoice_date", "invoiceDate")),
            "supplier_name": _books_payload_get(data, "supplier_name", "supplierName"),
            "supplier_gstin": _books_payload_get(data, "supplier_gstin", "supplierGstin"),
            "book_voucher_number": _books_payload_get(data, "book_voucher_number", "bookVoucherNumber"),
            "book_voucher_date": book_voucher_date,
            "voucher_type": _books_payload_get(data, "voucher_type", "voucherType"),
            "ledger_name": _books_payload_get(data, "ledger_name", "ledgerName"),
            "expense_category": _books_payload_get(data, "expense_category", "expenseCategory"),
            "place_of_supply": _books_payload_get(data, "place_of_supply", "placeOfSupply"),
            "reverse_charge": _books_payload_get(data, "reverse_charge", "reverseCharge"),
            "applicable_tax_rate_pct": _books_parse_number(_books_payload_get(data, "applicable_tax_rate_pct", "applicableTaxRatePct"), None),
            "note_type": _books_payload_get(data, "note_type", "noteType"),
            "other_amount": _books_parse_number(_books_payload_get(data, "other_amount", "otherAmount"), 0) or 0,
            "boe_date": _einvoice_parse_date_value(_books_payload_get(data, "boe_date", "boeDate")),
            "boe_number": _books_payload_get(data, "boe_number", "boeNumber"),
            "invoice_value": _books_parse_number(_books_payload_get(data, "invoice_value", "invoiceValue"), 0) or 0,
            "taxable_value": _books_parse_number(_books_payload_get(data, "taxable_value", "taxableValue"), 0) or 0,
            "igst": _books_parse_number(_books_payload_get(data, "igst"), 0) or 0,
            "cgst": _books_parse_number(_books_payload_get(data, "cgst"), 0) or 0,
            "sgst": _books_parse_number(_books_payload_get(data, "sgst"), 0) or 0,
            "cess": _books_parse_number(_books_payload_get(data, "cess"), 0) or 0,
            "rate": _books_parse_number(_books_payload_get(data, "rate"), 0) or 0,
            "hsn_code": _books_payload_get(data, "hsn_code", "hsnCode"),
            "description": _books_payload_get(data, "description"),
            "itc_eligible": _books_body_bool(data, "itc_eligible", True)
            if "itc_eligible" in data
            else _books_body_bool(data, "itcEligible", True),
            "gstin_id": gstin_id,
        },
    ).mappings().first()
    db.commit()
    return _http_success({"record": _sql_row_dict(row)}, message="Purchase record added.")


@router.put("/books/purchases/{record_id}")
async def gst_update_books_purchase(
    record_id: int,
    payload: Dict[str, Any],
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    if record_id <= 0:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid record id is required.")
    scoped = _books_scoped_record(db, request, user, table_name="books_purchases", record_id=record_id)
    data = payload or {}
    has_book_voucher_date = "book_voucher_date" in data or "bookVoucherDate" in data
    book_voucher_date = None
    next_return_period = None
    if has_book_voucher_date:
        raw_book_voucher_date = _books_payload_get(data, "book_voucher_date", "bookVoucherDate")
        book_voucher_date = _einvoice_parse_date_value(raw_book_voucher_date)
        if not book_voucher_date:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Book Voucher Date is required.")
        next_return_period = _books_return_period_from_date(book_voucher_date)

    row = db.execute(
        text(
            """
            UPDATE books_purchases SET
                invoice_number = COALESCE(:invoice_number, invoice_number),
                invoice_date = COALESCE(:invoice_date, invoice_date),
                return_period = COALESCE(:return_period, return_period),
                supplier_name = COALESCE(:supplier_name, supplier_name),
                supplier_gstin = COALESCE(:supplier_gstin, supplier_gstin),
                book_voucher_number = COALESCE(:book_voucher_number, book_voucher_number),
                book_voucher_date = COALESCE(:book_voucher_date, book_voucher_date),
                voucher_type = COALESCE(:voucher_type, voucher_type),
                ledger_name = COALESCE(:ledger_name, ledger_name),
                expense_category = COALESCE(:expense_category, expense_category),
                place_of_supply = COALESCE(:place_of_supply, place_of_supply),
                reverse_charge = COALESCE(:reverse_charge, reverse_charge),
                applicable_tax_rate_pct = COALESCE(:applicable_tax_rate_pct, applicable_tax_rate_pct),
                note_type = COALESCE(:note_type, note_type),
                other_amount = COALESCE(:other_amount, other_amount),
                boe_date = COALESCE(:boe_date, boe_date),
                boe_number = COALESCE(:boe_number, boe_number),
                invoice_value = COALESCE(:invoice_value, invoice_value),
                taxable_value = COALESCE(:taxable_value, taxable_value),
                igst = COALESCE(:igst, igst),
                cgst = COALESCE(:cgst, cgst),
                sgst = COALESCE(:sgst, sgst),
                cess = COALESCE(:cess, cess),
                rate = COALESCE(:rate, rate),
                hsn_code = COALESCE(:hsn_code, hsn_code),
                description = COALESCE(:description, description),
                itc_eligible = COALESCE(:itc_eligible, itc_eligible)
             WHERE id = :record_id AND client_id = :client_id
             RETURNING *
            """
        ),
        {
            "record_id": record_id,
            "client_id": int(scoped["client_id"]),
            "invoice_number": _books_body_text(data, "invoice_number") if "invoice_number" in data else _books_body_text(data, "invoiceNumber"),
            "invoice_date": _einvoice_parse_date_value(_books_payload_get(data, "invoice_date", "invoiceDate"))
            if ("invoice_date" in data or "invoiceDate" in data)
            else None,
            "return_period": next_return_period,
            "supplier_name": _books_body_text(data, "supplier_name") if "supplier_name" in data else _books_body_text(data, "supplierName"),
            "supplier_gstin": _books_body_text(data, "supplier_gstin") if "supplier_gstin" in data else _books_body_text(data, "supplierGstin"),
            "book_voucher_number": _books_body_text(data, "book_voucher_number")
            if "book_voucher_number" in data
            else _books_body_text(data, "bookVoucherNumber"),
            "book_voucher_date": book_voucher_date,
            "voucher_type": _books_body_text(data, "voucher_type") if "voucher_type" in data else _books_body_text(data, "voucherType"),
            "ledger_name": _books_body_text(data, "ledger_name") if "ledger_name" in data else _books_body_text(data, "ledgerName"),
            "expense_category": _books_body_text(data, "expense_category")
            if "expense_category" in data
            else _books_body_text(data, "expenseCategory"),
            "place_of_supply": _books_body_text(data, "place_of_supply") if "place_of_supply" in data else _books_body_text(data, "placeOfSupply"),
            "reverse_charge": _books_body_text(data, "reverse_charge") if "reverse_charge" in data else _books_body_text(data, "reverseCharge"),
            "applicable_tax_rate_pct": _books_body_number(data, "applicable_tax_rate_pct")
            if "applicable_tax_rate_pct" in data
            else _books_body_number(data, "applicableTaxRatePct"),
            "note_type": _books_body_text(data, "note_type") if "note_type" in data else _books_body_text(data, "noteType"),
            "other_amount": _books_body_number(data, "other_amount") if "other_amount" in data else _books_body_number(data, "otherAmount"),
            "boe_date": _einvoice_parse_date_value(_books_payload_get(data, "boe_date", "boeDate"))
            if ("boe_date" in data or "boeDate" in data)
            else None,
            "boe_number": _books_body_text(data, "boe_number") if "boe_number" in data else _books_body_text(data, "boeNumber"),
            "invoice_value": _books_body_number(data, "invoice_value") if "invoice_value" in data else _books_body_number(data, "invoiceValue"),
            "taxable_value": _books_body_number(data, "taxable_value") if "taxable_value" in data else _books_body_number(data, "taxableValue"),
            "igst": _books_body_number(data, "igst"),
            "cgst": _books_body_number(data, "cgst"),
            "sgst": _books_body_number(data, "sgst"),
            "cess": _books_body_number(data, "cess"),
            "rate": _books_body_number(data, "rate"),
            "hsn_code": _books_body_text(data, "hsn_code") if "hsn_code" in data else _books_body_text(data, "hsnCode"),
            "description": _books_body_text(data, "description"),
            "itc_eligible": _books_parse_bool(_books_payload_get(data, "itc_eligible", "itcEligible"))
            if ("itc_eligible" in data or "itcEligible" in data)
            else None,
        },
    ).mappings().first()
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Purchase record not found.")
    db.commit()
    return _http_success({"record": _sql_row_dict(row)}, message="Purchase record updated.")


@router.delete("/books/purchases/{record_id}")
async def gst_delete_books_purchase(
    record_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    if record_id <= 0:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid record id is required.")
    scoped = _books_scoped_record(db, request, user, table_name="books_purchases", record_id=record_id)
    result = db.execute(
        text("DELETE FROM books_purchases WHERE id = :record_id AND client_id = :client_id"),
        {"record_id": record_id, "client_id": int(scoped["client_id"])},
    )
    db.commit()
    if not int(result.rowcount or 0):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Purchase record not found.")
    return _http_success(message="Purchase record deleted.")


@router.delete("/books/purchases/client/{client_id}")
async def gst_delete_books_purchases_for_client(
    client_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    _company_or_404(db, workspace.id, client_id)
    db.execute(text("DELETE FROM books_purchases WHERE client_id = :client_id"), {"client_id": client_id})
    db.commit()
    return _http_success(message="All purchase records deleted.")


@router.delete("/books/purchases/client/{client_id}/period/{return_period}")
async def gst_delete_books_purchases_period(
    client_id: int,
    return_period: str,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    _company_or_404(db, workspace.id, client_id)
    filters = ["client_id = :client_id", "return_period = :return_period"]
    params: dict[str, Any] = {"client_id": client_id, "return_period": return_period}
    financial_year_id = _query_financial_year_id(request.query_params)
    if financial_year_id:
        filters.append("financial_year_id = :financial_year_id")
        params["financial_year_id"] = financial_year_id
    db.execute(text(f"DELETE FROM books_purchases WHERE {' AND '.join(filters)}"), params)
    db.commit()
    return _http_success(message="Purchase records for the period deleted.")


@router.delete("/books/purchases/client/{client_id}/range")
async def gst_delete_books_purchases_range(
    client_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    _company_or_404(db, workspace.id, client_id)
    start_date = _books_parse_filter_date(_books_query_text(request.query_params, "start_date", "startDate"))
    end_date = _books_parse_filter_date(_books_query_text(request.query_params, "end_date", "endDate"))
    if not start_date or not end_date:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="start_date and end_date are required")
    _books_validate_date_range(start_date, end_date)
    filters = ["client_id = :client_id", "COALESCE(book_voucher_date, invoice_date) BETWEEN CAST(:start_date AS date) AND CAST(:end_date AS date)"]
    params: dict[str, Any] = {"client_id": client_id, "start_date": start_date, "end_date": end_date}
    financial_year_id = _query_financial_year_id(request.query_params)
    if financial_year_id:
        filters.append("financial_year_id = :financial_year_id")
        params["financial_year_id"] = financial_year_id
    db.execute(text(f"DELETE FROM books_purchases WHERE {' AND '.join(filters)}"), params)
    db.commit()
    return _http_success(message="Purchase records for the range deleted.")


@router.post("/gstr1/import")
async def gst_import_gstr1(
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    form = await request.form()
    upload = form.get("file")
    if not upload or not hasattr(upload, "read"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="No file uploaded.")

    def form_text(*keys: str) -> str:
        for key in keys:
            value = form.get(key)
            if value is not None:
                return str(value).strip()
        return ""

    client_id = _parse_positive_int(form_text("clientId", "client_id"))
    financial_year_id = _parse_positive_int(form_text("financialYearId", "financial_year_id"))
    requested_gstin_id = _parse_positive_int(form_text("gstinId", "gstin_id", "selectedGstinId", "selected_gstin_id"))
    return_period_input = form_text("returnPeriod", "return_period")
    if not client_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Client ID is required.")
    if not financial_year_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Financial year is required.")

    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    company = _company_or_404(db, workspace.id, client_id)
    financial_year = _portal_financial_year_context(
        db,
        workspace_id=workspace.id,
        client_id=client_id,
        financial_year_id=financial_year_id,
    )

    original_filename = safe_cloud_file_name(getattr(upload, "filename", "") or "gstr1-upload")
    suffix = Path(original_filename).suffix.lower()
    if suffix not in {".xlsx", ".xls", ".csv", ".json"}:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Only Excel, CSV and JSON files are allowed.")
    content = await upload.read()
    if not content:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="No file uploaded.")
    if len(content) > 10 * 1024 * 1024:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="File size exceeds 10MB limit.")

    stored_filename = f"{int(time.time() * 1000)}-{original_filename}"
    upload_record = _create_gst_upload_record(
        db,
        client_id=client_id,
        financial_year_id=financial_year_id,
        user_id=int(user.id) if getattr(user, "id", None) else None,
        upload_type="gstr1",
        return_period=_einvoice_normalize_return_period(return_period_input) or return_period_input or None,
        original_filename=original_filename,
        stored_filename=stored_filename,
        file_size=len(content),
        content_type=getattr(upload, "content_type", "") or "",
    )

    def fail_import(message: str, *, return_period: str | None = None) -> None:
        _finalize_gst_upload(
            db,
            int(upload_record["id"]),
            processed=0,
            success_count=0,
            failed_count=1,
            error_message=message,
            return_period=return_period,
            final_status="error",
        )
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=message)

    try:
        payload = {
            "gstinId": requested_gstin_id,
            "gstin": form_text("gstin", "gstinNumber", "selectedGstin", "selected_gstin"),
        }
        imported_count = 0
        errors: list[dict[str, Any]] = []

        if suffix == ".json":
            try:
                decoded = content.decode("utf-8-sig")
                json_payload = json.loads(decoded)
            except (UnicodeDecodeError, json.JSONDecodeError) as exc:
                fail_import(f"Invalid JSON file: {exc}")
            if not isinstance(json_payload, dict):
                fail_import("Invalid JSON file: expected an object payload.")

            parsed = _parse_gstr1_json(json_payload)
            records = list(parsed.get("records") or [])
            filer_gstin = str(parsed.get("filerGstin") or "")
            filing_date = parsed.get("filingDate")
            final_return_period = _einvoice_normalize_return_period(return_period_input) or _einvoice_normalize_return_period(parsed.get("returnPeriod"))

            gstin_scope = _resolve_return_gstin_scope(
                db,
                company,
                request,
                payload,
                requested_gstin_id=requested_gstin_id,
                gstin=filer_gstin,
                fallback_to_primary=True,
            )

            if not final_return_period:
                fail_import("Return period could not be determined from the JSON file.")
            if not _return_period_in_financial_year(final_return_period, financial_year):
                message = f"Return period {final_return_period} is outside financial year {financial_year.get('name') or financial_year_id}."
                fail_import(message, return_period=final_return_period)
            if _has_requested_gstin_scope(request, payload, requested_gstin_id=requested_gstin_id, gstin=filer_gstin) and not gstin_scope.gstin_id:
                fail_import("Selected GSTIN does not belong to selected client.", return_period=final_return_period)

            for record in records:
                try:
                    with db.begin_nested():
                        inserted = _insert_gstr1_record(
                            db,
                            client_id=client_id,
                            financial_year_id=financial_year_id,
                            return_period=final_return_period,
                            record=record,
                            filing_date=filing_date,
                            gstin_id=gstin_scope.gstin_id,
                        )
                    if inserted:
                        imported_count += 1
                except Exception as exc:
                    errors.append({"row": record.get("invoice_number") or record.get("invoice_type"), "error": str(exc)})
            db.commit()

            _record_gst_upload_validation_errors(db, int(upload_record["id"]), errors)
            _finalize_gst_upload(
                db,
                int(upload_record["id"]),
                processed=imported_count + len(errors),
                success_count=imported_count,
                failed_count=len(errors),
                error_message=errors[0]["error"] if errors else None,
                return_period=final_return_period,
            )
            return {
                "success": True,
                "message": f"Imported {imported_count} records from JSON.",
                "data": {
                    "imported": imported_count,
                    "errors": len(errors),
                    "errorDetails": errors[:10],
                    "returnPeriod": final_return_period,
                    "filerGstin": filer_gstin,
                    "filingDate": filing_date,
                    "source": "json",
                },
            }

        final_return_period = _einvoice_normalize_return_period(return_period_input)
        if not final_return_period:
            fail_import("Return period is required for Excel imports.")
        if not _return_period_in_financial_year(final_return_period, financial_year):
            message = f"Return period {final_return_period} is outside financial year {financial_year.get('name') or financial_year_id}."
            fail_import(message, return_period=final_return_period)

        gstin_scope = _resolve_return_gstin_scope(
            db,
            company,
            request,
            payload,
            requested_gstin_id=requested_gstin_id,
            fallback_to_primary=True,
        )
        if _has_requested_gstin_scope(request, payload, requested_gstin_id=requested_gstin_id) and not gstin_scope.gstin_id:
            fail_import("Selected GSTIN does not belong to selected client.", return_period=final_return_period)

        records = _parse_gstr1_workbook(content, original_filename)
        for record in records:
            try:
                with db.begin_nested():
                    inserted = _insert_gstr1_record(
                        db,
                        client_id=client_id,
                        financial_year_id=financial_year_id,
                        return_period=final_return_period,
                        record=record,
                        gstin_id=gstin_scope.gstin_id,
                    )
                if inserted:
                    imported_count += 1
            except Exception as exc:
                errors.append({"row": record.get("invoice_number") or record.get("invoice_type"), "error": str(exc)})
        db.commit()

        _record_gst_upload_validation_errors(db, int(upload_record["id"]), errors)
        _finalize_gst_upload(
            db,
            int(upload_record["id"]),
            processed=imported_count + len(errors),
            success_count=imported_count,
            failed_count=len(errors),
            error_message=errors[0]["error"] if errors else None,
            return_period=final_return_period,
        )
        return {
            "success": True,
            "message": f"Imported {imported_count} records.",
            "data": {
                "imported": imported_count,
                "errors": len(errors),
                "errorDetails": errors[:10],
            },
        }
    except HTTPException:
        raise
    except Exception as exc:
        db.rollback()
        try:
            _finalize_gst_upload(
                db,
                int(upload_record["id"]),
                processed=0,
                success_count=0,
                failed_count=1,
                error_message=str(exc),
                final_status="error",
            )
        except Exception:
            db.rollback()
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Server error during import.") from exc


@router.get("/gstr1/client/{client_id}")
async def gst_gstr1_for_client(
    client_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    company = _company_or_404(db, workspace.id, client_id)
    financial_year_id = _query_financial_year_id(request.query_params, required=True)
    page = _parse_page(request.query_params.get("page"))
    requested_limit = _parse_positive_int(request.query_params.get("limit")) or 0
    limit = min(1000, requested_limit) if requested_limit > 0 else 0
    offset = (page - 1) * limit if limit > 0 else 0
    scope = _resolve_return_gstin_scope(db, company, request, fallback_to_primary=False)

    filters = ["g.client_id = :client_id", "(g.financial_year_id = :financial_year_id OR g.financial_year_id IS NULL)"]
    params: dict[str, Any] = {"client_id": client_id, "financial_year_id": financial_year_id}
    _append_return_gstin_scope(filters, params, scope, alias="g")
    where_sql = " AND ".join(filters)
    rows = db.execute(
        text(
            f"""
            SELECT
                g.*,
                COALESCE(NULLIF(g.supplier_gstin, ''), NULLIF(cg.gstin, ''), NULLIF(c.gstin, '')) AS supplier_gstin_fallback,
                COALESCE(
                  NULLIF(g.receiver_name, ''),
                  NULLIF(g.raw_data->>'receiver_name', ''),
                  NULLIF(g.raw_data->>'cname', ''),
                  NULLIF(g.raw_data->>'party_name', ''),
                  NULLIF(g.receiver_gstin, ''),
                  NULLIF(g.party_gstin, ''),
                  'Unregistered'
                ) AS receiver_name_fallback
              FROM gstr1_data g
              LEFT JOIN client_gstins cg ON cg.id = g.gstin_id
              LEFT JOIN clients c ON c.id = g.client_id
             WHERE {where_sql}
             ORDER BY COALESCE(g.invoice_date, to_date(g.return_period, 'MMYYYY')) DESC NULLS LAST, g.invoice_date DESC
            """
        ),
        params,
    ).mappings().all()
    raw_records: list[dict[str, Any]] = []
    for row in rows:
        record = _sql_row_dict(row)
        supplier_gstin = record.get("supplier_gstin") or record.get("supplier_gstin_fallback") or None
        receiver_name = record.get("receiver_name") or record.get("receiver_name_fallback") or None
        record.pop("supplier_gstin_fallback", None)
        record.pop("receiver_name_fallback", None)
        record["supplier_gstin"] = supplier_gstin
        record["receiver_name"] = receiver_name
        raw_records.append(record)

    effective_records = _filter_effective_gstr1_rows(
        _build_effective_gstr1_rows(raw_records),
        return_period=request.query_params.get("returnPeriod") or request.query_params.get("return_period"),
        start_date=request.query_params.get("start_date") or request.query_params.get("startDate"),
        end_date=request.query_params.get("end_date") or request.query_params.get("endDate"),
    )
    records = effective_records[offset : offset + limit] if limit > 0 else effective_records
    total_records = len(effective_records)
    return {
        "success": True,
        "data": {
            "records": records,
            "summary": _summarize_gstr1_rows(effective_records),
            "total": total_records,
            "pagination": {
                "page": page,
                "limit": limit or total_records or len(records),
                "totalRecords": total_records,
                "totalPages": max(1, (total_records + limit - 1) // limit) if limit > 0 else 1,
            },
        },
    }


@router.put("/gstr1/filing/{client_id}/{return_period}")
async def gst_update_gstr1_filing(
    client_id: int,
    return_period: str,
    payload: Dict[str, Any],
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    _company_or_404(db, workspace.id, client_id)
    updates: list[str] = []
    params: dict[str, Any] = {"client_id": client_id, "return_period": return_period}

    if "arn" in payload:
        updates.append("arn = :arn")
        params["arn"] = _clean_optional_text(payload.get("arn"))

    if "filingDate" in payload or "filing_date" in payload:
        raw_date = _clean_text(payload.get("filingDate") if "filingDate" in payload else payload.get("filing_date"))
        normalized = None
        if raw_date and (re.match(r"^\d{2}-\d{2}-\d{4}$", raw_date) or re.match(r"^\d{4}-\d{2}-\d{2}$", raw_date)):
            normalized = _normalize_gst_date(raw_date)
        updates.append("filing_date = :filing_date")
        params["filing_date"] = normalized

    if not updates:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="No fields to update.")

    filters = ["client_id = :client_id", "return_period = :return_period"]
    financial_year_id = _parse_positive_int(str(payload.get("financialYearId") or payload.get("financial_year_id") or ""))
    if financial_year_id:
        filters.append("financial_year_id = :financial_year_id")
        params["financial_year_id"] = financial_year_id

    result = db.execute(
        text(f"UPDATE gstr1_data SET {', '.join(updates)} WHERE {' AND '.join(filters)}"),
        params,
    )
    db.commit()
    updated = int(result.rowcount or 0)
    return {
        "success": True,
        "updated": updated,
        "message": "GSTR-1 filing info updated." if updated > 0 else "No GSTR-1 records found for the period.",
    }


@router.delete("/gstr1/client/{client_id}/period/{return_period}")
async def gst_delete_gstr1_period(
    client_id: int,
    return_period: str,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    company = _company_or_404(db, workspace.id, client_id)
    scope = _resolve_return_gstin_scope(db, company, request, fallback_to_primary=False)
    filters = ["client_id = :client_id", "return_period = :return_period"]
    params: dict[str, Any] = {"client_id": client_id, "return_period": return_period}
    financial_year_id = _query_financial_year_id(request.query_params)
    if financial_year_id:
        filters.append("financial_year_id = :financial_year_id")
        params["financial_year_id"] = financial_year_id
    _append_return_gstin_scope(filters, params, scope)
    result = db.execute(text(f"DELETE FROM gstr1_data WHERE {' AND '.join(filters)}"), params)
    db.commit()
    return {"success": True, "message": f"Deleted {int(result.rowcount or 0)} GSTR-1 records."}


@router.post("/gstr2b/import")
async def gst_import_gstr2b(
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    form = await request.form()
    upload = form.get("file")
    if not upload or not hasattr(upload, "read"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="No file uploaded.")

    def form_text(*keys: str) -> str:
        for key in keys:
            value = form.get(key)
            if value is not None:
                return str(value).strip()
        return ""

    client_id = _parse_positive_int(form_text("clientId", "client_id"))
    financial_year_id = _parse_positive_int(form_text("financialYearId", "financial_year_id"))
    requested_gstin_id = _parse_positive_int(form_text("gstinId", "gstin_id", "selectedGstinId", "selected_gstin_id"))
    return_period_input = form_text("returnPeriod", "return_period")
    if not client_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Client ID is required.")
    if not financial_year_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Financial year is required.")

    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    company = _company_or_404(db, workspace.id, client_id)
    financial_year = _portal_financial_year_context(
        db,
        workspace_id=workspace.id,
        client_id=client_id,
        financial_year_id=financial_year_id,
    )

    original_filename = safe_cloud_file_name(getattr(upload, "filename", "") or "gstr2b-upload")
    suffix = Path(original_filename).suffix.lower()
    if suffix not in {".xlsx", ".xls", ".csv", ".json"}:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Only Excel, CSV, and JSON files are allowed.")
    content = await upload.read()
    if not content:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="No file uploaded.")
    if len(content) > 50 * 1024 * 1024:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="File size exceeds 50MB limit.")

    stored_filename = f"{int(time.time() * 1000)}-{original_filename}"
    upload_type = "ims" if form_text("uploadType", "upload_type").lower() == "ims" else "gstr2b"
    upload_record = _create_gst_upload_record(
        db,
        client_id=client_id,
        financial_year_id=financial_year_id,
        user_id=int(user.id) if getattr(user, "id", None) else None,
        upload_type=upload_type,
        return_period=_einvoice_normalize_return_period(return_period_input) or return_period_input or None,
        original_filename=original_filename,
        stored_filename=stored_filename,
        file_size=len(content),
        content_type=getattr(upload, "content_type", "") or "",
    )

    def fail_import(message: str, *, return_period: str | None = None) -> None:
        _finalize_gst_upload(
            db,
            int(upload_record["id"]),
            processed=0,
            success_count=0,
            failed_count=1,
            error_message=message,
            return_period=return_period,
            final_status="error",
        )
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=message)

    try:
        payload = {
            "gstinId": requested_gstin_id,
            "gstin": form_text("gstin", "gstinNumber", "selectedGstin", "selected_gstin"),
        }
        source = "JSON" if suffix == ".json" else "Excel"
        parsed_gstin = None
        if suffix == ".json":
            try:
                decoded = content.decode("utf-8-sig")
                json_payload = json.loads(decoded)
            except (UnicodeDecodeError, json.JSONDecodeError) as exc:
                fail_import(f"Invalid JSON file: {exc}")
            if not isinstance(json_payload, dict):
                fail_import("Invalid JSON file: expected an object payload.")
            parsed = _gstr2b_parse_json(json_payload)
            records = list(parsed.get("records") or [])
            detected_return_period = _einvoice_normalize_return_period(parsed.get("returnPeriod")) or _einvoice_normalize_return_period(return_period_input)
            generated_date = parsed.get("generatedDate")
            parsed_gstin = parsed.get("gstin")
        else:
            detected_return_period = _einvoice_normalize_return_period(return_period_input)
            if not detected_return_period:
                fail_import("Return period is required for Excel imports.")
            parsed = _parse_gstr2b_workbook(content, original_filename)
            records = list(parsed.get("records") or [])
            generated_date = parsed.get("generatedDate")

        gstin_scope = _resolve_return_gstin_scope(
            db,
            company,
            request,
            payload,
            requested_gstin_id=requested_gstin_id,
            gstin=parsed_gstin,
            fallback_to_primary=True,
        )

        if not detected_return_period:
            fail_import("Return period not found in JSON and not provided.")

        if not _return_period_in_financial_year(detected_return_period, financial_year):
            message = f"Return period {detected_return_period} is outside financial year {financial_year.get('name') or financial_year_id}."
            fail_import(message, return_period=detected_return_period)

        if _has_requested_gstin_scope(request, payload, requested_gstin_id=requested_gstin_id, gstin=parsed_gstin) and not gstin_scope.gstin_id:
            fail_import("Selected GSTIN does not belong to selected client.", return_period=detected_return_period)

        imported_count = 0
        errors: list[dict[str, Any]] = []
        for record in records:
            try:
                fingerprint = _gstr2b_build_fingerprint(record)
                with db.begin_nested():
                    inserted = db.execute(
                        text(
                            """
                            INSERT INTO gstr2b_data (
                                client_id, financial_year_id, return_period, generated_date, document_type, is_rejected,
                                supplier_gstin, supplier_name, trade_name, supplier_filing_period, supplier_filing_date,
                                invoice_number, invoice_date, invoice_value, place_of_supply, reverse_charge,
                                taxable_value, igst, cgst, sgst, cess, itc_availability, reason,
                                irn, irn_date, source_type, ims_status, note_type, note_number, note_date,
                                original_invoice_number, original_invoice_date, port_code, boe_number, boe_date,
                                isd_doc_number, isd_doc_date, isd_doc_type, raw_data, gstin_id, fingerprint
                            ) VALUES (
                                :client_id, :financial_year_id, :return_period, :generated_date, :document_type, :is_rejected,
                                :supplier_gstin, :supplier_name, :trade_name, :supplier_filing_period, :supplier_filing_date,
                                :invoice_number, :invoice_date, :invoice_value, :place_of_supply, :reverse_charge,
                                :taxable_value, :igst, :cgst, :sgst, :cess, :itc_availability, :reason,
                                :irn, :irn_date, :source_type, :ims_status, :note_type, :note_number, :note_date,
                                :original_invoice_number, :original_invoice_date, :port_code, :boe_number, :boe_date,
                                :isd_doc_number, :isd_doc_date, :isd_doc_type, CAST(:raw_data AS jsonb), :gstin_id, :fingerprint
                            )
                            ON CONFLICT (client_id, financial_year_id, return_period, fingerprint)
                            WHERE fingerprint IS NOT NULL
                            DO NOTHING
                            RETURNING id
                            """
                        ),
                        {
                            "client_id": client_id,
                            "financial_year_id": financial_year_id,
                            "return_period": detected_return_period,
                            "generated_date": generated_date,
                            "document_type": record.get("document_type") or None,
                            "is_rejected": bool(record.get("is_rejected") or False),
                            "supplier_gstin": record.get("supplier_gstin") or None,
                            "supplier_name": record.get("supplier_name") or None,
                            "trade_name": record.get("trade_name") or None,
                            "supplier_filing_period": record.get("supplier_filing_period") or None,
                            "supplier_filing_date": record.get("supplier_filing_date") or None,
                            "invoice_number": record.get("invoice_number") or None,
                            "invoice_date": record.get("invoice_date") or None,
                            "invoice_value": record.get("invoice_value") or 0,
                            "place_of_supply": record.get("place_of_supply") or None,
                            "reverse_charge": record.get("reverse_charge") or "N",
                            "taxable_value": record.get("taxable_value") or 0,
                            "igst": record.get("igst") or 0,
                            "cgst": record.get("cgst") or 0,
                            "sgst": record.get("sgst") or 0,
                            "cess": record.get("cess") or 0,
                            "itc_availability": record.get("itc_availability") or "Y",
                            "reason": record.get("reason") or None,
                            "irn": record.get("irn") or None,
                            "irn_date": record.get("irn_date") or None,
                            "source_type": record.get("source_type") or None,
                            "ims_status": record.get("ims_status") or None,
                            "note_type": record.get("note_type") or None,
                            "note_number": record.get("note_number") or None,
                            "note_date": record.get("note_date") or None,
                            "original_invoice_number": record.get("original_invoice_number") or None,
                            "original_invoice_date": record.get("original_invoice_date") or None,
                            "port_code": record.get("port_code") or None,
                            "boe_number": record.get("boe_number") or None,
                            "boe_date": record.get("boe_date") or None,
                            "isd_doc_number": record.get("isd_doc_number") or None,
                            "isd_doc_date": record.get("isd_doc_date") or None,
                            "isd_doc_type": record.get("isd_doc_type") or None,
                            "raw_data": json.dumps(_einvoice_json_safe(record.get("raw_data") or record), separators=(",", ":")),
                            "gstin_id": gstin_scope.gstin_id,
                            "fingerprint": fingerprint,
                        },
                    ).mappings().first()
                if inserted:
                    imported_count += 1
            except Exception as exc:
                errors.append({"invoice": record.get("invoice_number"), "error": str(exc)})
        db.commit()

        _record_gst_upload_validation_errors(db, int(upload_record["id"]), errors)
        _finalize_gst_upload(
            db,
            int(upload_record["id"]),
            processed=imported_count + len(errors),
            success_count=imported_count,
            failed_count=len(errors),
            error_message=errors[0]["error"] if errors else None,
            return_period=detected_return_period,
        )
        return {
            "success": True,
            "message": f"Imported {imported_count} records from {source}.",
            "data": {
                "imported": imported_count,
                "errors": len(errors),
                "errorDetails": errors[:10],
                "returnPeriod": detected_return_period,
                "source": source,
            },
        }
    except HTTPException:
        raise
    except Exception as exc:
        db.rollback()
        try:
            _finalize_gst_upload(
                db,
                int(upload_record["id"]),
                processed=0,
                success_count=0,
                failed_count=1,
                error_message=str(exc),
                final_status="error",
            )
        except Exception:
            db.rollback()
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Server error during import.") from exc


@router.get("/gstr2b/client/{client_id}")
async def gst_gstr2b_for_client(
    client_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    company = _company_or_404(db, workspace.id, client_id)
    scope = _resolve_return_gstin_scope(db, company, request, fallback_to_primary=False)
    page = _parse_page(request.query_params.get("page"))
    requested_limit = _parse_positive_int(request.query_params.get("limit")) or 0
    limit = min(1000, requested_limit) if requested_limit > 0 else 0
    offset = (page - 1) * limit if limit > 0 else 0

    data_filters = ["client_id = :client_id"]
    data_params: dict[str, Any] = {"client_id": client_id}
    _append_gstr2b_filters(
        data_filters,
        data_params,
        request.query_params,
        scope,
        require_financial_year=True,
        include_document_filters=True,
    )
    data_sql = f"""
        SELECT *
          FROM gstr2b_data
         WHERE {' AND '.join(data_filters)}
         ORDER BY document_type, {GSTR2B_PERIOD_DATE_EXPR} DESC NULLS LAST
    """
    if limit > 0:
        data_sql += " LIMIT :limit OFFSET :offset"
        data_params.update({"limit": limit, "offset": offset})

    summary_filters = ["client_id = :client_id"]
    summary_params: dict[str, Any] = {"client_id": client_id}
    _append_gstr2b_filters(
        summary_filters,
        summary_params,
        request.query_params,
        scope,
        require_financial_year=True,
        include_document_filters=False,
    )

    count_filters = ["client_id = :client_id"]
    count_params: dict[str, Any] = {"client_id": client_id}
    _append_gstr2b_filters(
        count_filters,
        count_params,
        request.query_params,
        scope,
        require_financial_year=True,
        include_document_filters=True,
    )

    records = [_sql_row_dict(row) for row in db.execute(text(data_sql), data_params).mappings().all()]
    summary_rows = db.execute(
        text(
            f"""
            SELECT
                document_type,
                is_rejected,
                COUNT(*) AS count,
                SUM(taxable_value) AS total_taxable,
                SUM(igst) AS total_igst,
                SUM(cgst) AS total_cgst,
                SUM(sgst) AS total_sgst,
                SUM(cess) AS total_cess
              FROM gstr2b_data
             WHERE {' AND '.join(summary_filters)}
             GROUP BY document_type, is_rejected
             ORDER BY document_type
            """
        ),
        summary_params,
    ).mappings().all()
    total_row = db.execute(
        text(f"SELECT COUNT(*)::int AS total FROM gstr2b_data WHERE {' AND '.join(count_filters)}"),
        count_params,
    ).mappings().first()
    total_records = len(records) if limit == 0 else int((total_row or {}).get("total") or 0)
    return {
        "success": True,
        "data": {
            "records": records,
            "summary": [_sql_row_dict(row) for row in summary_rows],
            "total": total_records,
            "pagination": {
                "page": page,
                "limit": limit or total_records or len(records),
                "totalRecords": total_records,
                "totalPages": max(1, (total_records + limit - 1) // limit) if limit > 0 else 1,
            },
        },
    }


@router.delete("/gstr2b/client/{client_id}/period/{return_period}")
async def gst_delete_gstr2b_period(
    client_id: int,
    return_period: str,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    company = _company_or_404(db, workspace.id, client_id)
    scope = _resolve_return_gstin_scope(db, company, request, fallback_to_primary=False)
    filters = ["client_id = :client_id", "return_period = :return_period"]
    params: dict[str, Any] = {"client_id": client_id, "return_period": return_period}
    financial_year_id = _query_financial_year_id(request.query_params)
    if financial_year_id:
        filters.append("financial_year_id = :financial_year_id")
        params["financial_year_id"] = financial_year_id
    _append_return_gstin_scope(filters, params, scope)
    result = db.execute(text(f"DELETE FROM gstr2b_data WHERE {' AND '.join(filters)}"), params)
    db.commit()
    return {"success": True, "message": f"Deleted {int(result.rowcount or 0)} GSTR-2B records."}


@router.delete("/gstr2b/client/{client_id}/range")
async def gst_delete_gstr2b_range(
    client_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    company = _company_or_404(db, workspace.id, client_id)
    scope = _resolve_return_gstin_scope(db, company, request, fallback_to_primary=False)
    financial_year_id = _query_financial_year_id(request.query_params, required=True)
    start_date = str(request.query_params.get("start_date") or request.query_params.get("startDate") or "").strip()
    end_date = str(request.query_params.get("end_date") or request.query_params.get("endDate") or "").strip()
    if not start_date or not end_date:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="financialYearId, start_date and end_date are required.")
    filters = [
        "client_id = :client_id",
        "financial_year_id = :financial_year_id",
        f"{GSTR2B_PERIOD_DATE_EXPR} >= CAST(:start_date AS date)",
        f"{GSTR2B_PERIOD_DATE_EXPR} <= CAST(:end_date AS date)",
    ]
    params: dict[str, Any] = {
        "client_id": client_id,
        "financial_year_id": financial_year_id,
        "start_date": start_date,
        "end_date": end_date,
    }
    _append_return_gstin_scope(filters, params, scope)
    result = db.execute(text(f"DELETE FROM gstr2b_data WHERE {' AND '.join(filters)}"), params)
    db.commit()
    return {"success": True, "message": f"Deleted {int(result.rowcount or 0)} GSTR-2B records."}


@router.get("/gstr2b/client/{client_id}/document-summary")
async def gst_gstr2b_document_summary(
    client_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    company = _company_or_404(db, workspace.id, client_id)
    scope = _resolve_return_gstin_scope(db, company, request, fallback_to_primary=False)
    filters = ["client_id = :client_id"]
    params: dict[str, Any] = {"client_id": client_id}
    _append_gstr2b_filters(filters, params, request.query_params, scope)
    rows = db.execute(
        text(
            f"""
            SELECT
                document_type,
                is_rejected,
                COUNT(*) AS count,
                SUM(taxable_value) AS total_taxable,
                SUM(igst) AS total_igst,
                SUM(cgst) AS total_cgst,
                SUM(sgst) AS total_sgst,
                SUM(cess) AS total_cess
              FROM gstr2b_data
             WHERE {' AND '.join(filters)}
             GROUP BY document_type, is_rejected
             ORDER BY document_type, is_rejected
            """
        ),
        params,
    ).mappings().all()
    return {"success": True, "data": {"summary": [_sql_row_dict(row) for row in rows]}}


@router.get("/gstr2b/client/{client_id}/supplier-summary")
async def gst_gstr2b_supplier_summary(
    client_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    company = _company_or_404(db, workspace.id, client_id)
    scope = _resolve_return_gstin_scope(db, company, request, fallback_to_primary=False)
    filters = ["client_id = :client_id"]
    params: dict[str, Any] = {"client_id": client_id}
    _append_gstr2b_filters(filters, params, request.query_params, scope)
    rows = db.execute(
        text(
            f"""
            SELECT
                supplier_gstin,
                supplier_name,
                COUNT(*) AS invoice_count,
                SUM(taxable_value) AS total_taxable,
                SUM(igst + cgst + sgst) AS total_tax,
                SUM(CASE WHEN NOT is_rejected THEN igst + cgst + sgst ELSE 0 END) AS eligible_itc,
                SUM(CASE WHEN is_rejected THEN igst + cgst + sgst ELSE 0 END) AS ineligible_itc
              FROM gstr2b_data
             WHERE {' AND '.join(filters)}
             GROUP BY supplier_gstin, supplier_name
             ORDER BY total_taxable DESC
            """
        ),
        params,
    ).mappings().all()
    return {"success": True, "data": {"suppliers": [_sql_row_dict(row) for row in rows]}}


@router.delete("/gstr2b/{record_id}")
async def gst_delete_gstr2b_record(
    record_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    row = db.execute(
        text("SELECT client_id FROM gstr2b_data WHERE id = :record_id LIMIT 1"),
        {"record_id": record_id},
    ).mappings().first()
    if row:
        workspace = _resolve_workspace_for_compliance_gst(db, request, user)
        _company_or_404(db, workspace.id, int(row["client_id"]))
        db.execute(text("DELETE FROM gstr2b_data WHERE id = :record_id"), {"record_id": record_id})
        db.commit()
    return {"success": True, "message": "Record deleted."}


@router.post("/gstr3b/import")
async def gst_import_gstr3b(
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    form = await request.form()
    upload = form.get("file")
    if not upload or not hasattr(upload, "read"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="No file uploaded.")

    def form_text(*keys: str) -> str:
        for key in keys:
            value = form.get(key)
            if value is not None:
                return str(value).strip()
        return ""

    client_id = _parse_positive_int(form_text("clientId", "client_id"))
    financial_year_id = _parse_positive_int(form_text("financialYearId", "financial_year_id"))
    requested_gstin_id = _parse_positive_int(form_text("gstinId", "gstin_id", "selectedGstinId", "selected_gstin_id"))
    return_period_input = form_text("returnPeriod", "return_period")
    if not client_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Client ID is required.")
    if not financial_year_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Financial year is required.")

    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    company = _company_or_404(db, workspace.id, client_id)
    financial_year = _portal_financial_year_context(
        db,
        workspace_id=workspace.id,
        client_id=client_id,
        financial_year_id=financial_year_id,
    )

    original_filename = safe_cloud_file_name(getattr(upload, "filename", "") or "gstr3b-upload.pdf")
    if Path(original_filename).suffix.lower() != ".pdf":
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Only PDF files are allowed.")
    content = await upload.read()
    if not content:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="No file uploaded.")
    if len(content) > 10 * 1024 * 1024:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="File size exceeds 10MB limit.")

    stored_filename = f"gstr3b-{int(time.time() * 1000)}-{original_filename}"
    upload_record = _create_gst_upload_record(
        db,
        client_id=client_id,
        financial_year_id=financial_year_id,
        user_id=int(user.id) if getattr(user, "id", None) else None,
        upload_type="gstr3b",
        return_period=_einvoice_normalize_return_period(return_period_input) or return_period_input or None,
        original_filename=original_filename,
        stored_filename=stored_filename,
        file_size=len(content),
        content_type=getattr(upload, "content_type", "") or "application/pdf",
    )
    upload_finalized = False

    def fail_import(message: str, *, return_period: str | None = None) -> None:
        nonlocal upload_finalized
        _finalize_gst_upload(
            db,
            int(upload_record["id"]),
            processed=0,
            success_count=0,
            failed_count=1,
            error_message=message,
            return_period=return_period or _einvoice_normalize_return_period(return_period_input) or return_period_input or None,
            final_status="error",
        )
        upload_finalized = True
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=message)

    try:
        pdf_data = _parse_gstr3b_pdf_bytes(content)
        final_return_period = _einvoice_normalize_return_period(pdf_data.get("return_period")) or _einvoice_normalize_return_period(return_period_input)
        if not final_return_period:
            fail_import("Could not detect return period from PDF. Please provide it manually.")
        if not _return_period_in_financial_year(final_return_period, financial_year):
            message = f"Return period {final_return_period} is outside financial year {financial_year.get('name') or financial_year_id}."
            fail_import(message, return_period=final_return_period)

        payload = {
            "gstinId": requested_gstin_id,
            "gstin": form_text("gstin", "gstinNumber", "selectedGstin", "selected_gstin"),
        }
        parsed_gstin = pdf_data.get("gstin")
        gstin_scope = _resolve_return_gstin_scope(
            db,
            company,
            request,
            payload,
            requested_gstin_id=requested_gstin_id,
            gstin=parsed_gstin,
            fallback_to_primary=True,
        )
        if (_has_requested_gstin_scope(request, payload, requested_gstin_id=requested_gstin_id, gstin=parsed_gstin) or _normalize_return_gstin(parsed_gstin)) and not (
            gstin_scope.gstin_id or gstin_scope.gstin
        ):
            fail_import("GSTR-3B GSTIN does not belong to selected client.", return_period=final_return_period)

        row = _upsert_gstr3b_import_record(
            db,
            client_id=client_id,
            financial_year_id=financial_year_id,
            return_period=final_return_period,
            pdf_data=pdf_data,
            scope=gstin_scope,
        )
        db.commit()
        _finalize_gst_upload(
            db,
            int(upload_record["id"]),
            processed=1,
            success_count=1,
            failed_count=0,
            return_period=final_return_period,
        )
        upload_finalized = True
        return {
            "success": True,
            "message": f"GSTR-3B imported successfully for period {final_return_period}.",
            "data": {
                "record": row,
                "detected": {
                    "gstin": pdf_data.get("gstin") or "",
                    "arn": pdf_data.get("arn") or "",
                    "period": final_return_period,
                    "filing_date": pdf_data.get("filing_date"),
                },
            },
        }
    except HTTPException as exc:
        if not upload_finalized:
            db.rollback()
            try:
                _finalize_gst_upload(
                    db,
                    int(upload_record["id"]),
                    processed=0,
                    success_count=0,
                    failed_count=1,
                    error_message=str(exc.detail),
                    return_period=_einvoice_normalize_return_period(return_period_input) or return_period_input or None,
                    final_status="error",
                )
            except Exception:
                db.rollback()
        raise
    except Exception as exc:
        db.rollback()
        try:
            _finalize_gst_upload(
                db,
                int(upload_record["id"]),
                processed=0,
                success_count=0,
                failed_count=1,
                error_message=str(exc),
                return_period=_einvoice_normalize_return_period(return_period_input) or return_period_input or None,
                final_status="error",
            )
        except Exception:
            db.rollback()
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=f"Server error: {exc}") from exc


@router.get("/gstr3b/client/{client_id}")
async def gst_gstr3b_for_client(
    client_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    company = _company_or_404(db, workspace.id, client_id)
    scope = _resolve_return_gstin_scope(db, company, request, fallback_to_primary=False)
    filters = ["client_id = :client_id"]
    params: dict[str, Any] = {"client_id": client_id}
    _append_gstr3b_filters(filters, params, request.query_params, scope)
    rows = db.execute(
        text(f"SELECT * FROM gstr3b_data WHERE {' AND '.join(filters)} ORDER BY return_period DESC"),
        params,
    ).mappings().all()
    return {
        "success": True,
        "data": {"records": [_map_gstr3b_to_frontend(_sql_row_dict(row)) for row in rows]},
    }


@router.get("/gstr3b/client/{client_id}/{return_period}")
async def gst_gstr3b_record(
    client_id: int,
    return_period: str,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    company = _company_or_404(db, workspace.id, client_id)
    scope = _resolve_return_gstin_scope(db, company, request, fallback_to_primary=False)
    filters = ["client_id = :client_id", "return_period = :return_period"]
    params: dict[str, Any] = {"client_id": client_id, "return_period": return_period}
    _append_return_gstin_text_scope(filters, params, scope)
    row = db.execute(
        text(f"SELECT * FROM gstr3b_data WHERE {' AND '.join(filters)} LIMIT 1"),
        params,
    ).mappings().first()
    return {"success": True, "data": {"record": _map_gstr3b_to_frontend(_sql_row_dict(row)) if row else None}}


@router.post("/gstr3b/toggle-freeze/{client_id}/{return_period}")
async def gst_toggle_gstr3b_freeze(
    client_id: int,
    return_period: str,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    company = _company_or_404(db, workspace.id, client_id)
    scope = _resolve_return_gstin_scope(db, company, request, fallback_to_primary=False)
    filters = ["client_id = :client_id", "return_period = :return_period"]
    params: dict[str, Any] = {"client_id": client_id, "return_period": return_period}
    _append_return_gstin_text_scope(filters, params, scope)
    row = db.execute(
        text(
            f"""
            UPDATE gstr3b_data
               SET is_frozen = NOT is_frozen,
                   updated_at = NOW()
             WHERE {' AND '.join(filters)}
             RETURNING *
            """
        ),
        params,
    ).mappings().first()
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Record not found.")
    db.commit()
    record = _sql_row_dict(row)
    is_frozen = bool(record.get("is_frozen"))
    return {
        "success": True,
        "message": "GSTR-3B is now frozen." if is_frozen else "GSTR-3B is now editable.",
        "data": {"record": record},
    }


@router.post("/gstr3b")
async def gst_save_gstr3b(
    payload: Dict[str, Any],
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    client_id = _parse_positive_int(str(payload.get("clientId") or payload.get("client_id") or ""))
    return_period = _clean_optional_text(payload.get("returnPeriod") or payload.get("return_period"))
    if not client_id or not return_period:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Client ID and return period are required.")

    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    company = _company_or_404(db, workspace.id, client_id)
    requested_gstin_id = _parse_positive_int(str(payload.get("gstinId") or payload.get("gstin_id") or ""))
    scope = _resolve_return_gstin_scope(
        db,
        company,
        request,
        payload,
        requested_gstin_id=requested_gstin_id,
        gstin=payload.get("gstin"),
        fallback_to_primary=False,
    )
    if _has_requested_gstin_scope(request, payload, requested_gstin_id=requested_gstin_id, gstin=payload.get("gstin")) and not (
        scope.gstin_id or scope.gstin
    ):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Selected GSTIN does not belong to selected client.")

    existing_filters = ["client_id = :client_id", "return_period = :return_period"]
    existing_params: dict[str, Any] = {"client_id": client_id, "return_period": return_period}
    _append_return_gstin_text_scope(existing_filters, existing_params, scope)
    existing = db.execute(
        text(f"SELECT id, is_frozen FROM gstr3b_data WHERE {' AND '.join(existing_filters)} LIMIT 1"),
        existing_params,
    ).mappings().first()
    if existing and existing.get("is_frozen"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This GSTR-3B record is frozen and cannot be edited. Please unfreeze it first.",
        )

    financial_year_id = _parse_positive_int(str(payload.get("financialYearId") or payload.get("financial_year_id") or ""))
    values: dict[str, Any] = {"financial_year_id": financial_year_id}
    for column_name, keys in GSTR3B_NUMBER_COLUMNS:
        values[column_name] = _payload_number(payload, *keys)
    values["filing_status"] = _clean_optional_text(payload.get("filing_status")) or "Not Filed"
    values["filing_date"] = _clean_optional_text(payload.get("filing_date"))
    values["arn"] = _clean_optional_text(payload.get("arn"))
    if scope.gstin_id or scope.gstin:
        values["gstin_id"] = scope.gstin_id
        values["gstin"] = scope.gstin or _clean_optional_text(payload.get("gstin"), uppercase=True)

    if existing:
        params = {**values, "record_id": int(existing["id"])}
        assignments = ", ".join([f"{column_name} = :{column_name}" for column_name in values])
        row = db.execute(
            text(f"UPDATE gstr3b_data SET {assignments}, updated_at = NOW() WHERE id = :record_id RETURNING *"),
            params,
        ).mappings().first()
    else:
        params = {"client_id": client_id, "return_period": return_period, **values}
        columns = ["client_id", "return_period", *values.keys()]
        row = db.execute(
            text(
                f"""
                INSERT INTO gstr3b_data ({', '.join(columns)})
                VALUES ({', '.join(f':{column}' for column in columns)})
                RETURNING *
                """
            ),
            params,
        ).mappings().first()
    db.commit()
    return {"success": True, "message": "GSTR-3B saved successfully.", "data": {"record": _sql_row_dict(row)}}


@router.delete("/gstr3b/{client_id}/{return_period}")
async def gst_delete_gstr3b(
    client_id: int,
    return_period: str,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    company = _company_or_404(db, workspace.id, client_id)
    scope = _resolve_return_gstin_scope(db, company, request, fallback_to_primary=False)
    filters = ["client_id = :client_id", "return_period = :return_period"]
    params: dict[str, Any] = {"client_id": client_id, "return_period": return_period}
    _append_return_gstin_text_scope(filters, params, scope)
    db.execute(text(f"DELETE FROM gstr3b_data WHERE {' AND '.join(filters)}"), params)
    db.commit()
    return {"success": True, "message": "GSTR-3B deleted."}


@router.get("/gstr3b/monthly-consolidated/{client_id}")
async def gst_gstr3b_monthly_consolidated(
    client_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    financial_year_id = _query_financial_year_id(request.query_params, required=True)
    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    company = _company_or_404(db, workspace.id, client_id)
    scope = _resolve_return_gstin_scope(db, company, request, fallback_to_primary=False)
    filters = ["client_id = :client_id", "financial_year_id = :financial_year_id"]
    params: dict[str, Any] = {"client_id": client_id, "financial_year_id": financial_year_id}
    _append_return_gstin_text_scope(filters, params, scope)
    rows = db.execute(
        text(f"SELECT * FROM gstr3b_data WHERE {' AND '.join(filters)} ORDER BY return_period ASC"),
        params,
    ).mappings().all()

    sidecar_year = db.execute(
        text("SELECT name FROM financial_years WHERE id = :financial_year_id LIMIT 1"),
        {"financial_year_id": financial_year_id},
    ).mappings().first()
    financial_year_name = str((sidecar_year or {}).get("name") or "")
    if not financial_year_name:
        admin_year = db.query(AdminFinancialYear).filter(AdminFinancialYear.id == financial_year_id, AdminFinancialYear.workspace_id == workspace.id).first()
        financial_year_name = _admin_financial_year_token(admin_year) if admin_year else ""
    fy_start_year = _gstr3b_year_start(financial_year_name)

    from_month = _parse_positive_int(request.query_params.get("fromMonth"))
    from_year = _parse_positive_int(request.query_params.get("fromYear"))
    to_month = _parse_positive_int(request.query_params.get("toMonth"))
    to_year = _parse_positive_int(request.query_params.get("toYear"))
    months = []
    for index, month in enumerate(GSTR3B_MONTHS):
        year = fy_start_year if index < 9 else fy_start_year + 1
        if from_month and from_year and to_month and to_year:
            month_date = year * 100 + int(month)
            if month_date < from_year * 100 + from_month or month_date > to_year * 100 + to_month:
                continue
        months.append({"period": f"{month}{year}", "label": f"{_gstr3b_month_label(month)}'{str(year)[-2:]}"})

    records_by_period = {
        str(row["return_period"]): _map_gstr3b_to_frontend(_sql_row_dict(row))
        for row in rows
        if row.get("return_period")
    }
    return {
        "success": True,
        "data": {
            "months": months,
            "records": records_by_period,
            "financialYear": financial_year_name,
        },
    }


@router.get("/gstr3b/export/single/{client_id}")
async def gst_export_single_gstr3b(
    client_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> StreamingResponse:
    financial_year_id = _query_financial_year_id(request.query_params, required=True)
    return_period = _clean_optional_text(request.query_params.get("returnPeriod") or request.query_params.get("return_period"))
    if not return_period:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Financial year ID and return period are required.")
    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    company = _company_or_404(db, workspace.id, client_id)
    scope = _resolve_return_gstin_scope(db, company, request, fallback_to_primary=False)
    filters = [
        "g.client_id = :client_id",
        "g.financial_year_id = :financial_year_id",
        "g.return_period = :return_period",
    ]
    params: dict[str, Any] = {
        "client_id": client_id,
        "financial_year_id": financial_year_id,
        "return_period": return_period,
    }
    _append_return_gstin_text_scope(filters, params, scope, alias="g")
    row = db.execute(
        text(
            f"""
            SELECT g.*, c.trade_name AS client_name, fy.name AS fy_name
              FROM gstr3b_data g
              LEFT JOIN clients c ON g.client_id = c.id
              LEFT JOIN financial_years fy ON g.financial_year_id = fy.id
             WHERE {' AND '.join(filters)}
             LIMIT 1
            """
        ),
        params,
    ).mappings().first()
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No GSTR-3B data found for the specified period.")
    data = _sql_row_dict(row)
    data["client_name"] = data.get("client_name") or company.display_name
    financial_year_name = str(data.get("fy_name") or "")
    if not financial_year_name:
        admin_year = db.query(AdminFinancialYear).filter(AdminFinancialYear.id == financial_year_id, AdminFinancialYear.workspace_id == workspace.id).first()
        financial_year_name = _admin_financial_year_token(admin_year) if admin_year else ""
    workbook = _build_gstr3b_single_workbook(data, return_period, financial_year_name)
    return _xlsx_stream_response(workbook, f"GSTR3B_{return_period}.xlsx")


@router.get("/gstr3b/export/monthly/{client_id}")
async def gst_export_monthly_gstr3b(
    client_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> StreamingResponse:
    financial_year_id = _query_financial_year_id(request.query_params, required=True)
    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    company = _company_or_404(db, workspace.id, client_id)
    scope = _resolve_return_gstin_scope(db, company, request, fallback_to_primary=False)
    filters = ["g.client_id = :client_id", "g.financial_year_id = :financial_year_id"]
    params: dict[str, Any] = {"client_id": client_id, "financial_year_id": financial_year_id}
    _append_return_gstin_text_scope(filters, params, scope, alias="g")
    rows = db.execute(
        text(
            f"""
            SELECT g.*, c.trade_name AS client_name, fy.name AS fy_name
              FROM gstr3b_data g
              LEFT JOIN clients c ON g.client_id = c.id
              LEFT JOIN financial_years fy ON g.financial_year_id = fy.id
             WHERE {' AND '.join(filters)}
             ORDER BY g.return_period ASC
            """
        ),
        params,
    ).mappings().all()
    records = [_sql_row_dict(row) for row in rows]

    sidecar_year = db.execute(
        text("SELECT name FROM financial_years WHERE id = :financial_year_id LIMIT 1"),
        {"financial_year_id": financial_year_id},
    ).mappings().first()
    financial_year_name = str((records[0] if records else {}).get("fy_name") or (sidecar_year or {}).get("name") or "")
    if not financial_year_name:
        admin_year = db.query(AdminFinancialYear).filter(AdminFinancialYear.id == financial_year_id, AdminFinancialYear.workspace_id == workspace.id).first()
        financial_year_name = _admin_financial_year_token(admin_year) if admin_year else ""
    fy_start_year = _gstr3b_year_start(financial_year_name)
    months = [
        {
            "period": f"{month}{fy_start_year if index < 9 else fy_start_year + 1}",
            "label": f"{_gstr3b_month_label(month)}'{str(fy_start_year if index < 9 else fy_start_year + 1)[-2:]}",
        }
        for index, month in enumerate(GSTR3B_MONTHS)
    ]
    client_name = str((records[0] if records else {}).get("client_name") or company.display_name or "")
    workbook = _build_gstr3b_monthly_workbook(records, months, client_name, financial_year_name)
    safe_fy = re.sub(r"[/\\]+", "-", financial_year_name or str(financial_year_id))
    return _xlsx_stream_response(workbook, f"GSTR3B_Monthly_{safe_fy}.xlsx")


@router.post("/einvoice/import")
async def gst_import_einvoice(
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    form = await request.form()
    upload = form.get("file")
    if not upload or not hasattr(upload, "read"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="No file uploaded.")

    def form_text(*keys: str) -> str:
        for key in keys:
            value = form.get(key)
            if value is not None:
                return str(value).strip()
        return ""

    client_id = _parse_positive_int(form_text("clientId", "client_id"))
    financial_year_id = _parse_positive_int(form_text("financialYearId", "financial_year_id"))
    requested_gstin_id = _parse_positive_int(form_text("gstinId", "gstin_id", "selectedGstinId", "selected_gstin_id"))
    return_period = form_text("returnPeriod", "return_period")
    if not client_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Client ID is required.")
    if not financial_year_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Financial year is required.")

    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    company = _company_or_404(db, workspace.id, client_id)
    financial_year = _portal_financial_year_context(
        db,
        workspace_id=workspace.id,
        client_id=client_id,
        financial_year_id=financial_year_id,
    )

    original_filename = safe_cloud_file_name(getattr(upload, "filename", "") or "einvoice-upload")
    suffix = Path(original_filename).suffix.lower()
    if suffix not in {".xlsx", ".xls", ".csv"}:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Only Excel and CSV files are allowed.")
    content = await upload.read()
    if not content:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="No file uploaded.")

    stored_filename = f"{int(time.time() * 1000)}-{original_filename}"
    upload_record = _create_gst_upload_record(
        db,
        client_id=client_id,
        financial_year_id=financial_year_id,
        user_id=int(user.id) if getattr(user, "id", None) else None,
        upload_type="einvoice",
        return_period=return_period or None,
        original_filename=original_filename,
        stored_filename=stored_filename,
        file_size=len(content),
        content_type=getattr(upload, "content_type", "") or "",
    )

    try:
        parsed = _parse_einvoice_workbook(content, original_filename)
        detected_return_period = _einvoice_normalize_return_period(return_period) or parsed.get("taxPeriod")
        payload = {
            "gstinId": requested_gstin_id,
            "gstin": form_text("gstin", "gstinNumber", "selectedGstin", "selected_gstin"),
        }
        gstin_scope = _resolve_return_gstin_scope(
            db,
            company,
            request,
            payload,
            requested_gstin_id=requested_gstin_id,
            gstin=parsed.get("gstin"),
            fallback_to_primary=True,
        )

        if not detected_return_period:
            _finalize_gst_upload(
                db,
                int(upload_record["id"]),
                processed=0,
                success_count=0,
                failed_count=1,
                error_message="Return period is required or should be detectable from file.",
                final_status="error",
            )
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Return period is required or should be detectable from file.",
            )

        if not _return_period_in_financial_year(detected_return_period, financial_year):
            message = f"Return period {detected_return_period} is outside financial year {financial_year.get('name') or financial_year_id}."
            _finalize_gst_upload(
                db,
                int(upload_record["id"]),
                processed=0,
                success_count=0,
                failed_count=1,
                error_message=message,
                return_period=detected_return_period,
                final_status="error",
            )
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=message)

        if _has_requested_gstin_scope(request, payload, requested_gstin_id=requested_gstin_id) and not gstin_scope.gstin_id:
            _finalize_gst_upload(
                db,
                int(upload_record["id"]),
                processed=0,
                success_count=0,
                failed_count=1,
                error_message="Selected GSTIN does not belong to selected client.",
                return_period=detected_return_period,
                final_status="error",
            )
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Selected GSTIN does not belong to selected client.")

        imported_count = 0
        duplicate_count = 0
        errors: list[dict[str, Any]] = []
        for index, record in enumerate(list(parsed.get("records") or [])):
            record_return_period = record.get("return_period") or detected_return_period
            if not _return_period_in_financial_year(record_return_period, financial_year):
                errors.append(
                    {
                        "row_number": index + 5,
                        "field_name": "Return Period",
                        "field_value": record_return_period or "",
                        "error": f"Return period {record_return_period or '-'} is outside financial year {financial_year.get('name') or financial_year_id}",
                    }
                )
                continue
            try:
                fingerprint = _einvoice_build_fingerprint(record, gstin_scope.gstin_id)
                with db.begin_nested():
                    inserted = db.execute(
                        text(
                            """
                            INSERT INTO e_invoice_data (
                                client_id, financial_year_id, return_period, document_type,
                                receiver_gstin, receiver_name, invoice_number, invoice_date,
                                invoice_value, place_of_supply, reverse_charge, applicable_tax_rate_pct,
                                invoice_type, ecommerce_gstin, rate, taxable_value,
                                igst, cgst, sgst, cess,
                                note_number, note_date, note_type, note_supply_type, ur_type, export_type,
                                port_code, shipping_bill_number, shipping_bill_date,
                                irn, irn_date, einvoice_status,
                                gstr1_autopop_date, gstr1_autopop_status, gstr1_autopop_error,
                                raw_data, gstin_id, fingerprint
                            ) VALUES (
                                :client_id, :financial_year_id, :return_period, :document_type,
                                :receiver_gstin, :receiver_name, :invoice_number, :invoice_date,
                                :invoice_value, :place_of_supply, :reverse_charge, :applicable_tax_rate_pct,
                                :invoice_type, :ecommerce_gstin, :rate, :taxable_value,
                                :igst, :cgst, :sgst, :cess,
                                :note_number, :note_date, :note_type, :note_supply_type, :ur_type, :export_type,
                                :port_code, :shipping_bill_number, :shipping_bill_date,
                                :irn, :irn_date, :einvoice_status,
                                :gstr1_autopop_date, :gstr1_autopop_status, :gstr1_autopop_error,
                                CAST(:raw_data AS jsonb), :gstin_id, :fingerprint
                            )
                            ON CONFLICT (client_id, financial_year_id, return_period, fingerprint)
                            WHERE fingerprint IS NOT NULL
                            DO NOTHING
                            RETURNING id
                            """
                        ),
                        {
                            "client_id": client_id,
                            "financial_year_id": financial_year_id,
                            "return_period": record_return_period,
                            "document_type": record.get("document_type"),
                            "receiver_gstin": record.get("receiver_gstin") or None,
                            "receiver_name": record.get("receiver_name") or None,
                            "invoice_number": record.get("invoice_number") or None,
                            "invoice_date": record.get("invoice_date") or None,
                            "invoice_value": record.get("invoice_value") or 0,
                            "place_of_supply": record.get("place_of_supply") or None,
                            "reverse_charge": record.get("reverse_charge") or None,
                            "applicable_tax_rate_pct": record.get("applicable_tax_rate_pct"),
                            "invoice_type": record.get("invoice_type") or None,
                            "ecommerce_gstin": record.get("ecommerce_gstin") or None,
                            "rate": record.get("rate"),
                            "taxable_value": record.get("taxable_value") or 0,
                            "igst": record.get("igst") or 0,
                            "cgst": record.get("cgst") or 0,
                            "sgst": record.get("sgst") or 0,
                            "cess": record.get("cess") or 0,
                            "note_number": record.get("note_number") or None,
                            "note_date": record.get("note_date") or None,
                            "note_type": record.get("note_type") or None,
                            "note_supply_type": record.get("note_supply_type") or None,
                            "ur_type": record.get("ur_type") or None,
                            "export_type": record.get("export_type") or None,
                            "port_code": record.get("port_code") or None,
                            "shipping_bill_number": record.get("shipping_bill_number") or None,
                            "shipping_bill_date": record.get("shipping_bill_date") or None,
                            "irn": record.get("irn") or None,
                            "irn_date": record.get("irn_date") or None,
                            "einvoice_status": record.get("einvoice_status") or None,
                            "gstr1_autopop_date": record.get("gstr1_autopop_date") or None,
                            "gstr1_autopop_status": record.get("gstr1_autopop_status") or None,
                            "gstr1_autopop_error": record.get("gstr1_autopop_error") or None,
                            "raw_data": json.dumps(_einvoice_json_safe(record.get("raw_data") or record), separators=(",", ":")),
                            "gstin_id": gstin_scope.gstin_id,
                            "fingerprint": fingerprint,
                        },
                    ).mappings().first()
                if inserted:
                    imported_count += 1
                else:
                    duplicate_count += 1
            except Exception as exc:
                errors.append(
                    {
                        "row_number": index + 5,
                        "field_name": "Invoice/Note Number",
                        "field_value": record.get("invoice_number") or record.get("note_number") or "",
                        "error": str(exc),
                    }
                )
        db.commit()

        _record_gst_upload_validation_errors(db, int(upload_record["id"]), errors)
        _finalize_gst_upload(
            db,
            int(upload_record["id"]),
            processed=imported_count + duplicate_count + len(errors),
            success_count=imported_count,
            failed_count=len(errors),
            error_message=errors[0]["error"] if errors else None,
            return_period=detected_return_period,
        )
        duplicate_suffix = f", skipped {duplicate_count} duplicate(s)" if duplicate_count else ""
        return {
            "success": True,
            "message": f"Imported {imported_count} e-invoice records{duplicate_suffix}.",
            "data": {
                "imported": imported_count,
                "duplicates": duplicate_count,
                "errors": len(errors),
                "errorDetails": errors[:10],
                "returnPeriod": detected_return_period,
            },
        }
    except HTTPException:
        raise
    except Exception as exc:
        db.rollback()
        try:
            _finalize_gst_upload(
                db,
                int(upload_record["id"]),
                processed=0,
                success_count=0,
                failed_count=1,
                error_message=str(exc),
                final_status="error",
            )
        except Exception:
            db.rollback()
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Server error during import.") from exc


@router.get("/einvoice/client/{client_id}")
async def gst_einvoice_for_client(
    client_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    company = _company_or_404(db, workspace.id, client_id)
    scope = _resolve_return_gstin_scope(db, company, request, fallback_to_primary=False)
    page = _parse_page(request.query_params.get("page"))
    requested_limit = _parse_positive_int(request.query_params.get("limit")) or 0
    limit = min(1000, requested_limit) if requested_limit > 0 else 0
    offset = (page - 1) * limit if limit > 0 else 0

    data_filters = ["client_id = :client_id"]
    data_params: dict[str, Any] = {"client_id": client_id}
    _append_einvoice_filters(data_filters, data_params, request.query_params, scope, include_document_filters=True)
    data_sql = f"""
        SELECT *
          FROM e_invoice_data
         WHERE {' AND '.join(data_filters)}
         ORDER BY {EINVOICE_PERIOD_DATE_EXPR} DESC NULLS LAST
    """
    if limit > 0:
        data_sql += " LIMIT :limit OFFSET :offset"
        data_params.update({"limit": limit, "offset": offset})

    summary_filters = ["client_id = :client_id"]
    summary_params: dict[str, Any] = {"client_id": client_id}
    _append_einvoice_filters(summary_filters, summary_params, request.query_params, scope)
    count_filters = ["client_id = :client_id"]
    count_params: dict[str, Any] = {"client_id": client_id}
    _append_einvoice_filters(count_filters, count_params, request.query_params, scope, include_document_filters=True)

    records = [_sql_row_dict(row) for row in db.execute(text(data_sql), data_params).mappings().all()]
    summary_rows = db.execute(
        text(
            f"""
            SELECT
                document_type,
                COUNT(*) AS count,
                SUM({_einvoice_signed_amount_sql('taxable_value')}) AS total_taxable,
                SUM({_einvoice_signed_amount_sql('igst')}) AS total_igst,
                SUM({_einvoice_signed_amount_sql('cgst')}) AS total_cgst,
                SUM({_einvoice_signed_amount_sql('sgst')}) AS total_sgst,
                SUM({_einvoice_signed_amount_sql('cess')}) AS total_cess
              FROM e_invoice_data
             WHERE {' AND '.join(summary_filters)}
             GROUP BY document_type
             ORDER BY document_type
            """
        ),
        summary_params,
    ).mappings().all()
    total_row = db.execute(
        text(f"SELECT COUNT(*)::int AS total FROM e_invoice_data WHERE {' AND '.join(count_filters)}"),
        count_params,
    ).mappings().first()
    total_records = len(records) if limit == 0 else int((total_row or {}).get("total") or 0)
    return {
        "success": True,
        "data": {
            "records": records,
            "summary": [_sql_row_dict(row) for row in summary_rows],
            "total": total_records,
            "pagination": {
                "page": page,
                "limit": limit or total_records or len(records),
                "totalRecords": total_records,
                "totalPages": max(1, (total_records + limit - 1) // limit) if limit > 0 else 1,
            },
        },
    }


@router.delete("/einvoice/client/{client_id}/period/{return_period}")
async def gst_delete_einvoice_period(
    client_id: int,
    return_period: str,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    company = _company_or_404(db, workspace.id, client_id)
    scope = _resolve_return_gstin_scope(db, company, request, fallback_to_primary=False)
    filters = ["client_id = :client_id", "return_period = :return_period"]
    params: dict[str, Any] = {"client_id": client_id, "return_period": return_period}
    financial_year_id = _query_financial_year_id(request.query_params)
    if financial_year_id:
        filters.append("financial_year_id = :financial_year_id")
        params["financial_year_id"] = financial_year_id
    _append_return_gstin_scope(filters, params, scope)
    result = db.execute(text(f"DELETE FROM e_invoice_data WHERE {' AND '.join(filters)}"), params)
    db.commit()
    return {"success": True, "message": f"Deleted {int(result.rowcount or 0)} e-invoice records."}


@router.delete("/einvoice/{record_id}")
async def gst_delete_einvoice_record(
    record_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    row = db.execute(
        text("SELECT client_id FROM e_invoice_data WHERE id = :record_id LIMIT 1"),
        {"record_id": record_id},
    ).mappings().first()
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Record not found.")
    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    _company_or_404(db, workspace.id, int(row["client_id"]))
    db.execute(
        text("DELETE FROM e_invoice_data WHERE id = :record_id AND client_id = :client_id"),
        {"record_id": record_id, "client_id": int(row["client_id"])},
    )
    db.commit()
    return {"success": True, "message": "Record deleted."}


@router.get("/reconciliation-v2/sales/summary/{client_id}")
async def gst_reconciliation_v2_sales_summary(
    client_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    _, financial_year_id, scope, return_period = _recon_v2_context(db, request, user, client_id=client_id)
    summary = _recon_v2_sales_summary(
        db,
        client_id=client_id,
        financial_year_id=financial_year_id,
        return_period=return_period,
        scope=scope,
    )
    return _http_success({"summary": summary})


@router.get("/reconciliation-v2/sales/matched/{client_id}")
async def gst_reconciliation_v2_sales_matched(
    client_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    _, financial_year_id, scope, return_period = _recon_v2_context(db, request, user, client_id=client_id)
    return _recon_v2_sales_join_records(
        db,
        client_id=client_id,
        financial_year_id=financial_year_id,
        return_period=return_period,
        scope=scope,
        pagination=_recon_v2_pagination(request),
    )


@router.get("/reconciliation-v2/sales/mismatched/{client_id}")
async def gst_reconciliation_v2_sales_mismatched(
    client_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    _, financial_year_id, scope, return_period = _recon_v2_context(db, request, user, client_id=client_id)
    mismatch_type = str(request.query_params.get("mismatchType") or request.query_params.get("mismatch_type") or "").strip().lower() or "all"
    return _recon_v2_sales_join_records(
        db,
        client_id=client_id,
        financial_year_id=financial_year_id,
        return_period=return_period,
        scope=scope,
        pagination=_recon_v2_pagination(request),
        mismatch_type=mismatch_type,
    )


@router.get("/reconciliation-v2/sales/missing-in-gstr1/{client_id}")
async def gst_reconciliation_v2_sales_missing_in_gstr1(
    client_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    _, financial_year_id, scope, return_period = _recon_v2_context(db, request, user, client_id=client_id)
    return _recon_v2_sales_missing_records(
        db,
        client_id=client_id,
        financial_year_id=financial_year_id,
        return_period=return_period,
        scope=scope,
        pagination=_recon_v2_pagination(request),
        direction="missing_in_gstr1",
    )


@router.get("/reconciliation-v2/sales/missing-in-books/{client_id}")
async def gst_reconciliation_v2_sales_missing_in_books(
    client_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    _, financial_year_id, scope, return_period = _recon_v2_context(db, request, user, client_id=client_id)
    return _recon_v2_sales_missing_records(
        db,
        client_id=client_id,
        financial_year_id=financial_year_id,
        return_period=return_period,
        scope=scope,
        pagination=_recon_v2_pagination(request),
        direction="missing_in_books",
    )


@router.get("/reconciliation-v2/purchase/summary/{client_id}")
async def gst_reconciliation_v2_purchase_summary(
    client_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    _, financial_year_id, scope, return_period = _recon_v2_context(db, request, user, client_id=client_id)
    summary = _recon_v2_purchase_summary(
        db,
        client_id=client_id,
        financial_year_id=financial_year_id,
        return_period=return_period,
        scope=scope,
    )
    return _http_success({"summary": summary})


@router.get("/reconciliation/sales/{client_id}")
async def gst_reconciliation_sales(
    client_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    financial_year_id = _query_financial_year_id(request.query_params, required=True)
    assert financial_year_id is not None
    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    company = _company_or_404(db, workspace.id, client_id)
    _portal_financial_year_context(
        db,
        workspace_id=int(workspace.id),
        client_id=client_id,
        financial_year_id=financial_year_id,
    )
    scope = _resolve_return_gstin_scope(db, company, request, fallback_to_primary=False)
    return _http_success(
        _recon_sales_response(
            db,
            client_id=client_id,
            financial_year_id=financial_year_id,
            period_scope=_recon_period_scope_from_request(request),
            scope=scope,
        )
    )


@router.get("/reconciliation/purchases/{client_id}")
async def gst_reconciliation_purchases(
    client_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    financial_year_id = _query_financial_year_id(request.query_params, required=True)
    assert financial_year_id is not None
    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    company = _company_or_404(db, workspace.id, client_id)
    _portal_financial_year_context(
        db,
        workspace_id=int(workspace.id),
        client_id=client_id,
        financial_year_id=financial_year_id,
    )
    scope = _resolve_return_gstin_scope(db, company, request, fallback_to_primary=False)
    return _http_success(
        _recon_purchase_response(
            db,
            client_id=client_id,
            financial_year_id=financial_year_id,
            period_scope=_recon_period_scope_from_request(request),
            scope=scope,
        )
    )


@router.get("/reconciliation/einvoice/{client_id}")
async def gst_reconciliation_einvoice(
    client_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    financial_year_id = _query_financial_year_id(request.query_params, required=True)
    assert financial_year_id is not None
    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    company = _company_or_404(db, workspace.id, client_id)
    _portal_financial_year_context(
        db,
        workspace_id=int(workspace.id),
        client_id=client_id,
        financial_year_id=financial_year_id,
    )
    scope = _resolve_return_gstin_scope(db, company, request, fallback_to_primary=False)
    return _http_success(
        _recon_einvoice_response(
            db,
            client_id=client_id,
            financial_year_id=financial_year_id,
            period_scope=_recon_period_scope_from_request(request),
            scope=scope,
        )
    )


@router.get("/reconciliation/gstr3b/{client_id}")
async def gst_reconciliation_gstr3b(
    client_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    financial_year_id = _query_financial_year_id(request.query_params, required=True)
    assert financial_year_id is not None
    workspace = _resolve_workspace_for_compliance_gst(db, request, user)
    company = _company_or_404(db, workspace.id, client_id)
    _portal_financial_year_context(
        db,
        workspace_id=int(workspace.id),
        client_id=client_id,
        financial_year_id=financial_year_id,
    )
    scope = _resolve_return_gstin_scope(db, company, request, fallback_to_primary=False)
    period_scope = _recon_period_scope_from_request(request)
    return _http_success(
        _recon_gstr3b_response(
            db,
            client_id=client_id,
            financial_year_id=financial_year_id,
            period_scope=period_scope,
            scope=scope,
        )
    )


@router.get("/reports/reconciliation-summary/{client_id}")
async def gst_reports_reconciliation_summary(
    client_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    financial_year_id, scope, period_scope = _reports_context_from_query(db, request, user, client_id=client_id)
    return _reports_reconciliation_summary_response(
        db,
        client_id=client_id,
        financial_year_id=financial_year_id,
        period_scope=period_scope,
        scope=scope,
    )


@router.get("/reports/matched/{client_id}")
async def gst_reports_matched(
    client_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    financial_year_id, scope, period_scope = _reports_context_from_query(db, request, user, client_id=client_id)
    return _reports_matched_response(
        db,
        client_id=client_id,
        financial_year_id=financial_year_id,
        period_scope=period_scope,
        scope=scope,
        report_type=_reports_report_type(request),
    )


@router.get("/reports/mismatched/{client_id}")
async def gst_reports_mismatched(
    client_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    financial_year_id, scope, period_scope = _reports_context_from_query(db, request, user, client_id=client_id)
    return _reports_mismatched_response(
        db,
        client_id=client_id,
        financial_year_id=financial_year_id,
        period_scope=period_scope,
        scope=scope,
        report_type=_reports_report_type(request),
    )


@router.get("/reports/missing/{client_id}")
async def gst_reports_missing(
    client_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    financial_year_id, scope, period_scope = _reports_context_from_query(db, request, user, client_id=client_id)
    return _reports_missing_response(
        db,
        client_id=client_id,
        financial_year_id=financial_year_id,
        period_scope=period_scope,
        scope=scope,
        report_type=_reports_report_type(request),
        source=_reports_missing_source(request),
    )


@router.post("/tagging/gstr1-books/auto-tag/{client_id}")
async def gst_tagging_gstr1_books_auto_tag(
    client_id: int,
    payload: Dict[str, Any],
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return _tagging_auto_tag_response(
        db,
        request,
        user,
        COMPLIANCE_GST_TAGGING_CONFIGS["gstr1_books"],
        client_id=client_id,
        payload=payload,
    )


@router.get("/tagging/gstr1-books/summary/{client_id}")
async def gst_tagging_gstr1_books_summary(
    client_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cfg = COMPLIANCE_GST_TAGGING_CONFIGS["gstr1_books"]
    financial_year_id, scope, period_scope = _tagging_context_from_query(db, request, user, client_id=client_id)
    return _tagging_summary_response(
        db,
        cfg,
        client_id=client_id,
        financial_year_id=financial_year_id,
        period_scope=period_scope,
        scope=scope,
    )


@router.get("/tagging/gstr1-books/pending/{client_id}")
async def gst_tagging_gstr1_books_pending(
    client_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cfg = COMPLIANCE_GST_TAGGING_CONFIGS["gstr1_books"]
    financial_year_id, scope, period_scope = _tagging_context_from_query(db, request, user, client_id=client_id)
    return _http_success(
        {
            "pendingTags": _tagging_rows(
                db,
                cfg,
                client_id=client_id,
                financial_year_id=financial_year_id,
                period_scope=period_scope,
                scope=scope,
                confirmed=False,
            )
        }
    )


@router.patch("/tagging/gstr1-books/{tag_id}/confirm")
async def gst_tagging_gstr1_books_confirm(
    tag_id: int,
    payload: Dict[str, Any],
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return _tagging_confirm(db, request, user, COMPLIANCE_GST_TAGGING_CONFIGS["gstr1_books"], tag_id=tag_id, payload=payload)


@router.post("/tagging/gstr1-books/manual")
async def gst_tagging_gstr1_books_manual(
    payload: Dict[str, Any],
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return _tagging_manual(db, request, user, COMPLIANCE_GST_TAGGING_CONFIGS["gstr1_books"], payload)


@router.post("/tagging/gstr1-books/books-sales/ignore")
async def gst_tagging_gstr1_books_sales_ignore(
    payload: Dict[str, Any],
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return _tagging_ignore_books_sales(db, request, user, payload)


@router.delete("/tagging/gstr1-books/{tag_id}")
async def gst_tagging_gstr1_books_delete(
    tag_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return _tagging_delete(db, request, user, COMPLIANCE_GST_TAGGING_CONFIGS["gstr1_books"], tag_id=tag_id)


@router.get("/tagging/gstr1-books/untagged/{client_id}")
async def gst_tagging_gstr1_books_untagged(
    client_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cfg = COMPLIANCE_GST_TAGGING_CONFIGS["gstr1_books"]
    financial_year_id, scope, period_scope = _tagging_context_from_query(db, request, user, client_id=client_id)
    source = _clean_text(request.query_params.get("source")) or "books"
    return _tagging_untagged_response(
        db,
        cfg,
        client_id=client_id,
        financial_year_id=financial_year_id,
        period_scope=period_scope,
        scope=scope,
        source=source,
    )


@router.get("/tagging/gstr1-books/tagged/{client_id}")
async def gst_tagging_gstr1_books_tagged(
    client_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cfg = COMPLIANCE_GST_TAGGING_CONFIGS["gstr1_books"]
    financial_year_id, scope, period_scope = _tagging_context_from_query(db, request, user, client_id=client_id)
    match_type = _clean_text(request.query_params.get("matchType") or request.query_params.get("match_type")) or None
    return _http_success(
        {
            "records": _tagging_rows(
                db,
                cfg,
                client_id=client_id,
                financial_year_id=financial_year_id,
                period_scope=period_scope,
                scope=scope,
                confirmed=True,
                match_type=match_type,
            )
        }
    )


@router.post("/tagging/gstr1-books/restore-tags/{client_id}")
async def gst_tagging_gstr1_books_restore_tags(
    client_id: int,
    payload: Dict[str, Any],
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return _tagging_restore_tags_response(
        db,
        request,
        user,
        COMPLIANCE_GST_TAGGING_CONFIGS["gstr1_books"],
        client_id=client_id,
        payload=payload,
    )


@router.get("/tagging/gstr1-books/all/{client_id}")
async def gst_tagging_gstr1_books_all(
    client_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cfg = COMPLIANCE_GST_TAGGING_CONFIGS["gstr1_books"]
    financial_year_id, scope, period_scope = _tagging_context_from_query(db, request, user, client_id=client_id)
    return _tagging_all_records_response(
        db,
        cfg,
        client_id=client_id,
        financial_year_id=financial_year_id,
        period_scope=period_scope,
        scope=scope,
    )


@router.post("/tagging/einvoice-books/auto-tag/{client_id}")
async def gst_tagging_einvoice_books_auto_tag(
    client_id: int,
    payload: Dict[str, Any],
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return _tagging_auto_tag_response(
        db,
        request,
        user,
        COMPLIANCE_GST_TAGGING_CONFIGS["einvoice_books"],
        client_id=client_id,
        payload=payload,
    )


@router.get("/tagging/einvoice-books/summary/{client_id}")
async def gst_tagging_einvoice_books_summary(
    client_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cfg = COMPLIANCE_GST_TAGGING_CONFIGS["einvoice_books"]
    financial_year_id, scope, period_scope = _tagging_context_from_query(db, request, user, client_id=client_id)
    return _tagging_summary_response(
        db,
        cfg,
        client_id=client_id,
        financial_year_id=financial_year_id,
        period_scope=period_scope,
        scope=scope,
    )


@router.get("/tagging/einvoice-books/pending/{client_id}")
async def gst_tagging_einvoice_books_pending(
    client_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cfg = COMPLIANCE_GST_TAGGING_CONFIGS["einvoice_books"]
    financial_year_id, scope, period_scope = _tagging_context_from_query(db, request, user, client_id=client_id)
    return _http_success(
        {
            "pendingTags": _tagging_rows(
                db,
                cfg,
                client_id=client_id,
                financial_year_id=financial_year_id,
                period_scope=period_scope,
                scope=scope,
                confirmed=False,
            )
        }
    )


@router.patch("/tagging/einvoice-books/{tag_id}/confirm")
async def gst_tagging_einvoice_books_confirm(
    tag_id: int,
    payload: Dict[str, Any],
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return _tagging_confirm(db, request, user, COMPLIANCE_GST_TAGGING_CONFIGS["einvoice_books"], tag_id=tag_id, payload=payload)


@router.post("/tagging/einvoice-books/manual")
async def gst_tagging_einvoice_books_manual(
    payload: Dict[str, Any],
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return _tagging_manual(db, request, user, COMPLIANCE_GST_TAGGING_CONFIGS["einvoice_books"], payload)


@router.delete("/tagging/einvoice-books/{tag_id}")
async def gst_tagging_einvoice_books_delete(
    tag_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return _tagging_delete(db, request, user, COMPLIANCE_GST_TAGGING_CONFIGS["einvoice_books"], tag_id=tag_id)


@router.get("/tagging/einvoice-books/untagged/{client_id}")
async def gst_tagging_einvoice_books_untagged(
    client_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cfg = COMPLIANCE_GST_TAGGING_CONFIGS["einvoice_books"]
    financial_year_id, scope, period_scope = _tagging_context_from_query(db, request, user, client_id=client_id)
    source = _clean_text(request.query_params.get("source")) or "books"
    return _tagging_untagged_response(
        db,
        cfg,
        client_id=client_id,
        financial_year_id=financial_year_id,
        period_scope=period_scope,
        scope=scope,
        source=source,
    )


@router.get("/tagging/einvoice-books/tagged/{client_id}")
async def gst_tagging_einvoice_books_tagged(
    client_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cfg = COMPLIANCE_GST_TAGGING_CONFIGS["einvoice_books"]
    financial_year_id, scope, period_scope = _tagging_context_from_query(db, request, user, client_id=client_id)
    match_type = _clean_text(request.query_params.get("matchType") or request.query_params.get("match_type")) or None
    return _http_success(
        {
            "records": _tagging_rows(
                db,
                cfg,
                client_id=client_id,
                financial_year_id=financial_year_id,
                period_scope=period_scope,
                scope=scope,
                confirmed=True,
                match_type=match_type,
            )
        }
    )


@router.post("/tagging/gstr2b-purchases/auto-tag/{client_id}")
async def gst_tagging_gstr2b_purchases_auto_tag(
    client_id: int,
    payload: Dict[str, Any],
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return _tagging_auto_tag_response(
        db,
        request,
        user,
        COMPLIANCE_GST_TAGGING_CONFIGS["gstr2b_purchases"],
        client_id=client_id,
        payload=payload,
    )


@router.get("/tagging/gstr2b-purchases/summary/{client_id}")
async def gst_tagging_gstr2b_purchases_summary(
    client_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cfg = COMPLIANCE_GST_TAGGING_CONFIGS["gstr2b_purchases"]
    financial_year_id, scope, period_scope = _tagging_context_from_query(db, request, user, client_id=client_id)
    return _tagging_summary_response(
        db,
        cfg,
        client_id=client_id,
        financial_year_id=financial_year_id,
        period_scope=period_scope,
        scope=scope,
    )


@router.get("/tagging/gstr2b-purchases/pending/{client_id}")
async def gst_tagging_gstr2b_purchases_pending(
    client_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cfg = COMPLIANCE_GST_TAGGING_CONFIGS["gstr2b_purchases"]
    financial_year_id, scope, period_scope = _tagging_context_from_query(db, request, user, client_id=client_id)
    return _http_success(
        {
            "pendingTags": _tagging_rows(
                db,
                cfg,
                client_id=client_id,
                financial_year_id=financial_year_id,
                period_scope=period_scope,
                scope=scope,
                confirmed=False,
            )
        }
    )


@router.patch("/tagging/gstr2b-purchases/{tag_id}/confirm")
async def gst_tagging_gstr2b_purchases_confirm(
    tag_id: int,
    payload: Dict[str, Any],
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return _tagging_confirm(db, request, user, COMPLIANCE_GST_TAGGING_CONFIGS["gstr2b_purchases"], tag_id=tag_id, payload=payload)


@router.post("/tagging/gstr2b-purchases/manual")
async def gst_tagging_gstr2b_purchases_manual(
    payload: Dict[str, Any],
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return _tagging_manual(db, request, user, COMPLIANCE_GST_TAGGING_CONFIGS["gstr2b_purchases"], payload)


@router.delete("/tagging/gstr2b-purchases/{tag_id}")
async def gst_tagging_gstr2b_purchases_delete(
    tag_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return _tagging_delete(db, request, user, COMPLIANCE_GST_TAGGING_CONFIGS["gstr2b_purchases"], tag_id=tag_id)


@router.get("/tagging/gstr2b-purchases/untagged/{client_id}")
async def gst_tagging_gstr2b_purchases_untagged(
    client_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cfg = COMPLIANCE_GST_TAGGING_CONFIGS["gstr2b_purchases"]
    financial_year_id, scope, period_scope = _tagging_context_from_query(db, request, user, client_id=client_id)
    source = _clean_text(request.query_params.get("source")) or "books"
    return _tagging_untagged_response(
        db,
        cfg,
        client_id=client_id,
        financial_year_id=financial_year_id,
        period_scope=period_scope,
        scope=scope,
        source=source,
    )


@router.get("/tagging/gstr2b-purchases/tagged/{client_id}")
async def gst_tagging_gstr2b_purchases_tagged(
    client_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cfg = COMPLIANCE_GST_TAGGING_CONFIGS["gstr2b_purchases"]
    financial_year_id, scope, period_scope = _tagging_context_from_query(db, request, user, client_id=client_id)
    match_type = _clean_text(request.query_params.get("matchType") or request.query_params.get("match_type")) or None
    return _http_success(
        {
            "records": _tagging_rows(
                db,
                cfg,
                client_id=client_id,
                financial_year_id=financial_year_id,
                period_scope=period_scope,
                scope=scope,
                confirmed=True,
                match_type=match_type,
            )
        }
    )


@router.post("/tagging/gstr2b-purchases/restore-tags/{client_id}")
async def gst_tagging_gstr2b_purchases_restore_tags(
    client_id: int,
    payload: Dict[str, Any],
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return _tagging_restore_tags_response(
        db,
        request,
        user,
        COMPLIANCE_GST_TAGGING_CONFIGS["gstr2b_purchases"],
        client_id=client_id,
        payload=payload,
    )


@router.get("/tagging/gstr2b-purchases/all/{client_id}")
async def gst_tagging_gstr2b_purchases_all(
    client_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cfg = COMPLIANCE_GST_TAGGING_CONFIGS["gstr2b_purchases"]
    financial_year_id, scope, period_scope = _tagging_context_from_query(db, request, user, client_id=client_id)
    return _tagging_all_records_response(
        db,
        cfg,
        client_id=client_id,
        financial_year_id=financial_year_id,
        period_scope=period_scope,
        scope=scope,
    )


@router.get("/tagging/b2c/summary/{client_id}")
async def gst_tagging_b2c_summary(
    client_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    financial_year_id, scope, period_scope = _tagging_context_from_query(db, request, user, client_id=client_id)
    return _tagging_b2c_summary_response(
        db,
        client_id=client_id,
        financial_year_id=financial_year_id,
        period_scope=period_scope,
        scope=scope,
    )


@router.get("/tagging/b2c/detailed/{client_id}")
async def gst_tagging_b2c_detailed(
    client_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    financial_year_id, scope, period_scope = _tagging_context_from_query(db, request, user, client_id=client_id)
    return _tagging_b2c_detailed_response(
        db,
        client_id=client_id,
        financial_year_id=financial_year_id,
        period_scope=period_scope,
        scope=scope,
    )


@router.get("/tagging/b2c/tagged/{client_id}")
async def gst_tagging_b2c_tagged(
    client_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    financial_year_id, scope, period_scope = _tagging_context_from_query(db, request, user, client_id=client_id)
    return _tagging_b2c_tagged_response(
        db,
        client_id=client_id,
        financial_year_id=financial_year_id,
        period_scope=period_scope,
        scope=scope,
    )


@router.api_route(
    "",
    methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
)
async def proxy_gst_root(
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> Response:
    return await _forward_request(request, "", db, user)


@router.api_route(
    "/{target_path:path}",
    methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
)
async def proxy_gst(
    target_path: str,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> Response:
    return await _forward_request(request, target_path, db, user)

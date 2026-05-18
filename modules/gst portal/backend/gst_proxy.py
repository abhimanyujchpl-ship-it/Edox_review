from __future__ import annotations

import asyncio
import csv
from dataclasses import dataclass
from datetime import datetime
import gzip
import io
import json
import re
import threading
import time
from pathlib import Path
from typing import Any, Dict, Literal
from uuid import uuid4
import zlib

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.database import get_db
from app.core.gstn_credentials import decrypt_gstn_password
from app.core.license_access import resolve_user_workspace
from app.core.security import LocalAuthUser, get_current_user
from app.models.admin import AdminFinancialYear
from app.models.company import Company
from app.models.tenancy import EntityGstin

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
GST_PORTAL_URL = "https://services.gst.gov.in/"
GST_PORTAL_LOGIN_URL = "https://services.gst.gov.in/services/login"
GST_PORTAL_SERVICES_DASHBOARD_URL = "https://services.gst.gov.in/services/auth/dashboard"
GST_PORTAL_WELCOME_URL_FRAGMENT = "services/auth/fowelcome"
GST_PORTAL_RETURNS_DASHBOARD_URL = "https://return.gst.gov.in/returns/auth/dashboard"
GST_PORTAL_VIEW_FILED_RETURNS_URL = "https://return.gst.gov.in/returns/auth/efiledreturns"
GST_PORTAL_CASH_LEDGER_URL = "https://payment.gst.gov.in/payment/auth/ledger/cashledger"
GST_PORTAL_CASH_LEDGER_DETAIL_URL = "https://payment.gst.gov.in/payment/auth/ledger/detailedledger"
GST_PORTAL_CREDIT_LEDGER_URL = "https://return.gst.gov.in/returns/auth/ledger/itcledger"
GST_PORTAL_CREDIT_LEDGER_DETAIL_URL = "https://return.gst.gov.in/returns/auth/ledger/detailedledger"
AUTOMATION_HISTORY_MAX_ITEMS = 50
GST_AUTOMATION_ENGINE_VERSION = "2026-05-15-credit-ledger-detailed-click-fix-30__gst-returns-fresh-session-retry-fix-33__gst-platform-context-local-fix-34__gst-view-filed-select-fix-35__gst-einvoice-quarterly-automation-36__app-month-exact-select-fix-37__gstr1-view-filed-json-fix-38__gstr1-exact-label-search-fix-39__gstr1-view-download-fix-40__gstr3b-summary-close-fix-41__gstr1-page-download-fix-42__gstr1-view-row-click-fix-43__einvoice-stable-flow-44__einvoice-runtime-flow-45__gstr1-immediate-download-close-fix-46__gstr1-dashboard-json-zip-fix-47__gstr1-generate-poll-download-fix-48__gst-services-menu-click-fix-49__gst-dashboard-ready-wait-fix-50__gst-dashboard-gstr-page-false-positive-fix-51__gst-returns-dashboard-filter-fill-fix-52__gst-gstr1-card-download-fix-53__einvoice-view-filed-restore-fix-54__gstr2-json-excel-sequence-fix-55__gstr2-dashboard-card-flow-fix-56__gstr2-fast-offline-download-fix-57__gstr2a-long-generate-wait-fix-58__gstr2b-card-context-return-fix-59__returns-dashboard-final-filter-verify-fix-60__gstr2a-generate-reclick-fix-61__filesystem-history-fallback-fix-62__gstr2a-excel-after-json-click-fix-63__gstr2a-generate-both-before-poll-fix-64__gstr2a-click-generated-link-fix-65__gstr2a-strict-generate-click-fix-66__gstr2a-json-complete-before-excel-fix-67__gstr2a-generate-once-only-fix-68__gstr2a-gstr1-style-link-first-fix-69__gstr2a-excel-zip-classification-fix-70__gstr2a-ignore-json-zip-during-excel-fix-71__gstr2a-link-first-5sec-poll-fix-72__q4-period-verify-retry-fix-73"
ALL_GSTR_RETURN_TYPES: tuple[str, ...] = ("GSTR1", "GSTR2A", "GSTR2B", "GSTR3B")
DOWNLOAD_FORMATS: dict[str, tuple[str, ...]] = {
    "GSTR1": ("JSON", "Excel", "PDF"),
    "GSTR2A": ("JSON", "Excel"),
    "GSTR2B": ("JSON", "Excel"),
    "GSTR3B": ("PDF",),
}
DOWNLOAD_FORMAT_TOKENS: dict[str, tuple[str, ...]] = {
    "EXCEL": ("Excel", "XLSX", "XLS"),
    "JSON": ("JSON",),
    "PDF": ("PDF",),
}
QUARTER_MONTHS: tuple[tuple[str, tuple[str, ...], tuple[str, ...]], ...] = (
    ("Q1", ("Quarter 1", "Q1", "Apr - Jun"), ("April", "May", "June")),
    ("Q2", ("Quarter 2", "Q2", "Jul - Sep"), ("July", "August", "September")),
    ("Q3", ("Quarter 3", "Q3", "Oct - Dec"), ("October", "November", "December")),
    ("Q4", ("Quarter 4", "Q4", "Jan - Mar"), ("January", "February", "March")),
)
FINANCIAL_YEAR_MONTH_ORDER: tuple[str, ...] = (
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
    "January",
    "February",
    "March",
)
QUARTER_SELECTORS: tuple[str, ...] = (
    "select[name*='quarter' i]",
    "select[id*='quarter' i]",
    "select[aria-label*='quarter' i]",
    "select[formcontrolname*='quarter' i]",
)
PERIOD_SELECTORS: tuple[str, ...] = (
    "select[name*='period' i]",
    "select[id*='period' i]",
    "select[name*='month' i]",
    "select[id*='month' i]",
    "select[name*='tax' i]",
    "select[id*='tax' i]",
    "select[name*='ret' i]",
    "select[id*='ret' i]",
    "select[aria-label*='period' i]",
    "select[aria-label*='month' i]",
    "select[aria-label*='tax' i]",
    "select[aria-label*='return period' i]",
    "select[formcontrolname*='period' i]",
    "select[formcontrolname*='month' i]",
    "select[formcontrolname*='tax' i]",
    "select[formcontrolname*='ret' i]",
    "select[data-testid*='period' i]",
    "select[data-testid*='month' i]",
    "select[data-testid*='tax' i]",
)
MONTH_ALIASES: dict[str, tuple[str, ...]] = {
    "January": ("January", "Jan"),
    "February": ("February", "Feb"),
    "March": ("March", "Mar"),
    "April": ("April", "Apr"),
    "May": ("May",),
    "June": ("June", "Jun"),
    "July": ("July", "Jul"),
    "August": ("August", "Aug"),
    "September": ("September", "Sep", "Sept"),
    "October": ("October", "Oct"),
    "November": ("November", "Nov"),
    "December": ("December", "Dec"),
}
MONTH_NUMBER_ALIASES: dict[str, tuple[str, ...]] = {
    "January": ("1", "01"),
    "February": ("2", "02"),
    "March": ("3", "03"),
    "April": ("4", "04"),
    "May": ("5", "05"),
    "June": ("6", "06"),
    "July": ("7", "07"),
    "August": ("8", "08"),
    "September": ("9", "09"),
    "October": ("10",),
    "November": ("11",),
    "December": ("12",),
}
SELECT_PLACEHOLDER_TOKENS = {
    "select",
    "select one",
    "select month",
    "select period",
    "select quarter",
    "--select--",
    "-",
    "--",
}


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


_scope_cache_lock = threading.Lock()
_scope_cache: dict[str, tuple[float, ScopeSnapshot]] = {}

_response_cache_lock = threading.Lock()
_response_cache: dict[str, tuple[float, Response]] = {}

_automation_lock = threading.Lock()
_automation_runs: dict[str, dict] = {}
_automation_history: list[str] = []
_automation_store_loaded = False
_credentials_lock = threading.Lock()


class GstAutomationFetchRequest(BaseModel):
    username: str = Field(default="")
    password: str = Field(default="")
    gstin: str = Field(default="")
    company_name: str = Field(default="")
    financial_year_id: int | None = None
    financial_year: str = Field(min_length=1)
    return_type: Literal["ALL", "GSTR1", "GSTR2A", "GSTR2B", "GSTR3B"] = "GSTR3B"
    return_types: list[Literal["GSTR1", "GSTR2A", "GSTR2B", "GSTR3B"]] | None = None
    automation_kind: str | None = None
    active_return_tab: str | None = None
    process_mode: Literal["single_period", "all_periods"] = "all_periods"
    quarter: str | None = None
    month: str | None = None
    months: list[str] | str | None = None
    selectedMonths: list[str] | str | None = None
    selected_months: list[str] | str | None = None


class GstLedgerAutomationRequest(BaseModel):
    ledger_type: Literal["cash", "credit"] = "cash"
    from_date: str = Field(min_length=10)
    to_date: str = Field(min_length=10)
    username: str = Field(default="")
    password: str = Field(default="")
    gstin: str = Field(default="")
    company_name: str = Field(default="")
    financial_year_id: int | None = None
    financial_year: str = Field(default="")


class GstEinvoiceAutomationRequest(BaseModel):
    username: str = Field(default="")
    password: str = Field(default="")
    gstin: str = Field(default="")
    company_name: str = Field(default="")
    financial_year_id: int | None = None
    financial_year: str = Field(min_length=1)
    quarter: str = Field(min_length=2)


class GstPortalCredentialsRequest(BaseModel):
    username: str = Field(default="")
    password: str = Field(default="")


def _parse_positive_int(raw: str | None) -> int | None:
    if raw is None:
        return None
    try:
        value = int(raw)
    except (TypeError, ValueError):
        return None
    return value if value > 0 else None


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


def _resolve_scope(db: Session, request: Request, user: LocalAuthUser) -> ScopeSnapshot:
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
    cached = _cache_get_scope(cache_key)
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
    _cache_set_scope(cache_key, snapshot)
    return snapshot


def _raw_month_values(value: list[str] | str | None) -> list[str]:
    if value is None:
        return []
    if isinstance(value, str):
        return [item.strip() for item in re.split(r"[,;|]+", value) if item.strip()]
    try:
        return [str(item).strip() for item in value if str(item).strip()]
    except TypeError:
        text = str(value).strip()
        return [text] if text else []


def _payload_to_dict(payload: GstAutomationFetchRequest) -> dict:
    dump = getattr(payload, "model_dump", None)
    if callable(dump):
        return dump()
    legacy_dump = getattr(payload, "dict", None)
    if callable(legacy_dump):
        return legacy_dump()
    return {
        "username": payload.username,
        "password": payload.password,
        "gstin": payload.gstin,
        "company_name": payload.company_name,
        "financial_year_id": payload.financial_year_id,
        "financial_year": payload.financial_year,
        "return_type": payload.return_type,
        "return_types": list(payload.return_types or []),
        "automation_kind": payload.automation_kind,
        "active_return_tab": payload.active_return_tab,
        "process_mode": payload.process_mode,
        "quarter": payload.quarter,
        "month": payload.month,
        "months": _raw_month_values(payload.months),
        "selectedMonths": _raw_month_values(payload.selectedMonths),
        "selected_months": _raw_month_values(payload.selected_months),
    }


def _normalize_gstin(value: str | None) -> str:
    text = re.sub(r"[^0-9A-Za-z]+", "", (value or "").strip()).upper()
    return text


def _resolve_company_and_gstin_for_automation(
    db: Session,
    request: Request,
    user: LocalAuthUser,
) -> tuple[str, str]:
    scope = _resolve_scope(db, request, user)

    company = (
        db.query(Company)
        .filter(Company.id == scope.company_id)
        .filter(Company.workspace_id == scope.workspace_id)
        .first()
    )

    company_name = (scope.company_name or "").strip()
    if not company_name:
        company_name = ((company.display_name if company else "") or f"Entity {scope.company_id}").strip()

    gstin_candidates: list[str] = []
    if scope.entity_gstin:
        gstin_candidates.append(scope.entity_gstin)
    if company and company.gstin:
        gstin_candidates.append(company.gstin)

    preferred_gstin = (
        db.query(EntityGstin)
        .filter(EntityGstin.entity_id == scope.company_id)
        .filter(EntityGstin.is_active.is_(True))
        .order_by(EntityGstin.id.asc())
        .first()
    )
    if preferred_gstin and preferred_gstin.gstin:
        gstin_candidates.insert(0, preferred_gstin.gstin)

    if scope.entity_gstin_id and not scope.entity_gstin:
        selected_gstin = (
            db.query(EntityGstin)
            .filter(EntityGstin.entity_id == scope.company_id)
            .filter(EntityGstin.id == scope.entity_gstin_id)
            .first()
        )
        if selected_gstin and selected_gstin.gstin:
            gstin_candidates.insert(0, selected_gstin.gstin)

    raw_fallback = (
        db.query(EntityGstin)
        .filter(EntityGstin.entity_id == scope.company_id)
        .order_by(EntityGstin.id.asc())
        .first()
    )
    if raw_fallback and raw_fallback.gstin:
        gstin_candidates.append(raw_fallback.gstin)

    gstin = ""
    for candidate in gstin_candidates:
        normalized = _normalize_gstin(candidate)
        if len(normalized) == 15:
            gstin = normalized
            break

    if not gstin:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Selected company does not have an active GSTIN. Configure GSTIN in Workspace -> Companies & Branches.",
        )

    return company_name, gstin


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
            "x-company-role",
            "x-entity-gstin-id",
            "x-selected-entity-gstin-id",
            "x-selected-gstin",
            "x-user-id",
            "x-user-name",
            "x-user-email",
            "x-user-role",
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


def _repo_root() -> Path:
    return Path(__file__).resolve().parents[3]


def _safe_path_segment(value: str) -> str:
    cleaned = re.sub(r'[<>:"/\\|?*\x00-\x1f]+', "-", value.strip())
    cleaned = re.sub(r"\s+", " ", cleaned).strip(" .")
    return cleaned or "Unknown"


def _format_financial_year(value: str) -> str:
    raw = value.strip()
    match = re.search(r"(\d{4})\D+(\d{2,4})", raw)
    if not match:
        return raw
    start = match.group(1)
    end = match.group(2)
    if len(end) == 2:
        end = f"{start[:2]}{end}"
    return f"FY{start}-{end}"


def _financial_year_parts(value: str | None) -> tuple[str, str, str] | None:
    raw = (value or "").strip()
    match = re.search(r"(\d{4})\D+(\d{2,4})", raw)
    if not match:
        return None
    start = match.group(1)
    end_raw = match.group(2)
    end_full = f"{start[:2]}{end_raw}" if len(end_raw) == 2 else end_raw
    end_short = end_full[-2:]
    return start, end_full, end_short


def _portal_financial_year_label(value: str | None) -> str:
    parts = _financial_year_parts(value)
    if not parts:
        return (value or "").strip()
    start, _, end_short = parts
    return f"{start}-{end_short}"


def _admin_financial_year_label(row: AdminFinancialYear) -> str:
    candidates = [
        str(getattr(row, "fy_year", "") or "").strip(),
        str(getattr(row, "name", "") or "").strip(),
    ]
    for candidate in candidates:
        if _financial_year_parts(candidate):
            return candidate
    start_date = getattr(row, "start_date", None)
    end_date = getattr(row, "end_date", None)
    if start_date and end_date:
        return f"{start_date.year}-{end_date.year}"
    return candidates[0] or candidates[1]


def _admin_financial_year_payload(row: AdminFinancialYear) -> dict[str, Any]:
    label = _portal_financial_year_label(_admin_financial_year_label(row))
    if not label:
        label = (getattr(row, "name", "") or getattr(row, "fy_year", "") or "").strip()
    start_date = getattr(row, "start_date", None)
    end_date = getattr(row, "end_date", None)
    return {
        "id": int(row.id),
        "name": label,
        "fy_year": (getattr(row, "fy_year", "") or "").strip(),
        "is_active": bool(getattr(row, "is_active", False)),
        "year_start": start_date.isoformat() if start_date else "",
        "year_end": end_date.isoformat() if end_date else "",
        "start_date": start_date.isoformat() if start_date else "",
        "end_date": end_date.isoformat() if end_date else "",
    }


def _list_workspace_financial_year_payloads(db: Session, workspace_id: int) -> list[dict[str, Any]]:
    rows = (
        db.query(AdminFinancialYear)
        .filter(AdminFinancialYear.workspace_id == workspace_id)
        .order_by(AdminFinancialYear.start_date.desc(), AdminFinancialYear.id.desc())
        .all()
    )
    return [_admin_financial_year_payload(row) for row in rows]


def _normalize_financial_year_token(value: str) -> str:
    text = (value or "").strip().lower()
    if not text:
        return ""
    text = re.sub(r"\bfy\b", "", text)
    text = re.sub(r"\s+", "", text)
    match = re.search(r"(\d{4})-(\d{2,4})", text)
    if not match:
        return text
    start = match.group(1)
    end = match.group(2)
    if len(end) == 4:
        end = end[-2:]
    return f"{start}-{end}"


def _financial_year_label_candidates(value: str) -> list[str]:
    raw = (value or "").strip()
    if not raw:
        return []
    labels: list[str] = []

    def push(item: str) -> None:
        candidate = item.strip()
        if candidate and candidate not in labels:
            labels.append(candidate)

    push(raw)
    formatted = _format_financial_year(raw)
    push(formatted)
    push(formatted.replace("FY", "FY "))

    parts = _financial_year_parts(raw) or _financial_year_parts(formatted)
    if not parts:
        return labels
    start, end_full, end_short = parts

    variants = [
        f"{start}-{end_short}",
        f"{start}-{end_full}",
        f"{start} - {end_short}",
        f"{start} - {end_full}",
        f"FY {start}-{end_short}",
        f"FY {start}-{end_full}",
        f"FY{start}-{end_short}",
        f"FY{start}-{end_full}",
        f"{start}/{end_short}",
        f"{start}/{end_full}",
        f"{start}_{end_short}",
        f"{start}_{end_full}",
        f"{start}{end_short}",
        f"{start}{end_full}",
    ]
    for variant in variants:
        push(variant)
    return labels


def _financial_year_tokens(value: str | None) -> set[str]:
    tokens: set[str] = set()
    for label in _financial_year_label_candidates(value or ""):
        token = _normalize_financial_year_token(label)
        if token:
            tokens.add(token)
        compact = _normalize_matching_token(label)
        if compact:
            tokens.add(compact)
    return tokens


def _financial_year_labels_match(left: str | None, right: str | None) -> bool:
    left_tokens = _financial_year_tokens(left)
    right_tokens = _financial_year_tokens(right)
    return bool(left_tokens and right_tokens and left_tokens.intersection(right_tokens))


def _normalize_matching_token(value: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", (value or "").strip().lower()).strip()


def _escape_selector_text(value: str) -> str:
    return (value or "").replace("\\", "\\\\").replace('"', '\\"')


def _option_matches_expected(label: str, value: str, expected_tokens: list[str]) -> bool:
    label_l = label.lower()
    value_l = value.lower()
    normalized_label = _normalize_matching_token(label)
    normalized_value = _normalize_matching_token(value)
    for token in expected_tokens:
        token_l = token.strip().lower()
        if not token_l:
            continue
        normalized_token = _normalize_matching_token(token_l)
        if not normalized_token:
            continue
        if (
            token_l == label_l
            or token_l == value_l
            or token_l in label_l
            or token_l in value_l
            or normalized_token == normalized_label
            or normalized_token == normalized_value
            or normalized_token in normalized_label
            or normalized_token in normalized_value
        ):
            return True
    return False


def _month_number_from_label(month_label: str) -> str | None:
    raw = (month_label or "").strip()
    if not raw:
        return None
    aliases = {raw.lower(), *[item.lower() for item in MONTH_ALIASES.get(raw, ())]}
    for month_name, numbers in MONTH_NUMBER_ALIASES.items():
        month_aliases = {month_name.lower(), *[item.lower() for item in MONTH_ALIASES.get(month_name, ())]}
        if aliases & month_aliases:
            return numbers[0].zfill(2)
    return None


def _month_period_value_candidates(month_label: str, financial_year: str | None = None) -> list[str]:
    labels = _month_label_candidates(month_label)

    def push(value: str) -> None:
        candidate = value.strip()
        if candidate and candidate not in labels:
            labels.append(candidate)

    month_number = _month_number_from_label(month_label)
    if not month_number:
        return labels

    fy_match = re.search(r"(\d{4})\D+(\d{2,4})", financial_year or "")
    if fy_match:
        start_year = fy_match.group(1)
        end_raw = fy_match.group(2)
        end_year = f"{start_year[:2]}{end_raw}" if len(end_raw) == 2 else end_raw
        period_year = start_year if int(month_number) >= 4 else end_year
        push(f"{month_number}{period_year}")
        push(f"{month_number}/{period_year}")
        push(f"{month_number}-{period_year}")
        push(f"{month_number}{period_year[-2:]}")
        push(f"{month_number}/{period_year[-2:]}")
        push(f"{month_number}-{period_year[-2:]}")

    return labels


def _quarter_month_slot_tokens(quarter_key: str, month_label: str) -> list[str]:
    for key, _, months in QUARTER_MONTHS:
        if key != quarter_key:
            continue
        for index, month_name in enumerate(months, start=1):
            if _normalize_matching_token(month_name) != _normalize_matching_token(month_label):
                continue
            slot = f"M{index}"
            return [
                slot,
                slot.lower(),
                f"({slot})",
                f"({slot.lower()})",
                f"month {index}",
            ]
        break
    return []


def _quarter_month_index(quarter_key: str, month_label: str) -> int | None:
    month_token = _normalize_matching_token(month_label)
    for key, _, months in QUARTER_MONTHS:
        if key != quarter_key:
            continue
        for index, item in enumerate(months):
            if _normalize_matching_token(item) == month_token:
                return index
    return None


def _month_selection_candidates(
    month_label: str,
    financial_year: str | None = None,
    quarter_key: str | None = None,
) -> list[str]:
    labels = _month_period_value_candidates(month_label, financial_year)
    if quarter_key:
        for slot_token in _quarter_month_slot_tokens(quarter_key, month_label):
            token = slot_token.strip()
            if token and token not in labels:
                labels.append(token)
    return labels


def _months_available_for_quarter(
    quarter_key: str,
    months: tuple[str, ...],
    period_options: list[dict[str, str]],
    financial_year: str | None = None,
) -> list[str]:
    available: list[str] = []
    if not period_options:
        return available
    for month_label in months:
        expected_tokens = _month_selection_candidates(month_label, financial_year, quarter_key)
        matched = False
        for option in period_options:
            if not isinstance(option, dict):
                continue
            label = str(option.get("label") or "").strip()
            value = str(option.get("value") or "").strip()
            normalized_label = _normalize_matching_token(label)
            normalized_value = _normalize_matching_token(value)
            if normalized_label in SELECT_PLACEHOLDER_TOKENS or normalized_value in SELECT_PLACEHOLDER_TOKENS:
                continue
            if _option_matches_expected(label, value, expected_tokens):
                matched = True
                break
        if matched:
            available.append(month_label)
    return available


def _portal_ordered_months_for_quarter(
    quarter_key: str,
    months: tuple[str, ...],
    period_options: list[dict[str, str]],
    financial_year: str | None = None,
) -> list[str]:
    ordered: list[str] = []
    if not period_options:
        return ordered

    quarter_months = tuple(months)
    slot_map = {
        "m1": quarter_months[0] if len(quarter_months) > 0 else "",
        "m2": quarter_months[1] if len(quarter_months) > 1 else "",
        "m3": quarter_months[2] if len(quarter_months) > 2 else "",
    }
    month_name_by_number = {
        "01": "January",
        "02": "February",
        "03": "March",
        "04": "April",
        "05": "May",
        "06": "June",
        "07": "July",
        "08": "August",
        "09": "September",
        "10": "October",
        "11": "November",
        "12": "December",
    }

    for option in period_options:
        if not isinstance(option, dict):
            continue
        label = str(option.get("label") or "").strip()
        value = str(option.get("value") or "").strip()
        normalized_label = _normalize_matching_token(label)
        normalized_value = _normalize_matching_token(value)
        if normalized_label in SELECT_PLACEHOLDER_TOKENS or normalized_value in SELECT_PLACEHOLDER_TOKENS:
            continue

        matched_month: str | None = None
        for month_label in quarter_months:
            expected_tokens = _month_selection_candidates(month_label, financial_year, quarter_key)
            if _option_matches_expected(label, value, expected_tokens):
                matched_month = month_label
                break

        if not matched_month:
            merged = f"{normalized_label} {normalized_value}".strip()
            slot_match = re.search(r"\bm\s*([123])\b", merged)
            if slot_match:
                matched_month = slot_map.get(f"m{slot_match.group(1)}") or None

        if not matched_month:
            digits = re.sub(r"[^0-9]", "", f"{label}{value}")
            if len(digits) >= 2:
                month_number = digits[:2]
                month_name = month_name_by_number.get(month_number)
                if month_name and any(
                    _normalize_matching_token(month_name) == _normalize_matching_token(candidate)
                    for candidate in quarter_months
                ):
                    matched_month = month_name

        if matched_month and matched_month not in ordered:
            ordered.append(matched_month)

    return ordered


def _month_label_candidates(month_label: str) -> list[str]:
    labels: list[str] = []

    def push(value: str) -> None:
        candidate = value.strip()
        if candidate and candidate not in labels:
            labels.append(candidate)

    raw = month_label.strip()
    if not raw:
        return labels
    push(raw)
    aliases = MONTH_ALIASES.get(raw, ())
    for alias in aliases:
        push(alias)
    number_aliases = MONTH_NUMBER_ALIASES.get(raw, ())
    for number_token in number_aliases:
        push(number_token)
        push(f"/{number_token}/")
        push(f"-{number_token}-")
        push(f"{number_token}/")
        push(f"/{number_token}")
    return labels


def _quarter_label_candidates(quarter_label: str) -> list[str]:
    labels: list[str] = []

    def push(value: str) -> None:
        candidate = value.strip()
        if candidate and candidate not in labels:
            labels.append(candidate)

    raw = (quarter_label or "").strip()
    if not raw:
        return labels
    push(raw)
    for key, quarter_aliases, _ in QUARTER_MONTHS:
        if raw.upper() == key.upper() or any(raw.lower() in alias.lower() for alias in quarter_aliases):
            push(key)
            for alias in quarter_aliases:
                push(alias)
            break
    return labels


def _resolve_quarter_selection(quarter_label: str | None) -> tuple[str, tuple[str, ...], tuple[str, ...]]:
    requested_quarter_tokens = _quarter_label_candidates(quarter_label or "")
    for quarter_key, quarter_labels, months in QUARTER_MONTHS:
        if any(
            _option_matches_expected(candidate, candidate, requested_quarter_tokens)
            for candidate in [quarter_key, *quarter_labels]
        ):
            return quarter_key, quarter_labels, months
    raise HTTPException(
        status_code=status.HTTP_400_BAD_REQUEST,
        detail="Select a valid quarter (Quarter 1/2/3/4).",
    )


def _resolve_single_period_target(payload: GstAutomationFetchRequest) -> tuple[str, tuple[str, ...], str]:
    selected_quarter = QUARTER_MONTHS[0]
    requested_quarter_tokens = _quarter_label_candidates(payload.quarter or "")
    if requested_quarter_tokens:
        for quarter_key, quarter_labels, months in QUARTER_MONTHS:
            if any(
                _option_matches_expected(candidate, candidate, requested_quarter_tokens)
                for candidate in [quarter_key, *quarter_labels]
            ):
                selected_quarter = (quarter_key, quarter_labels, months)
                break

    quarter_key, quarter_labels, months = selected_quarter
    selected_month = months[0]
    requested_month_tokens = _month_label_candidates(payload.month or "")
    if requested_month_tokens:
        for month_label in months:
            if _option_matches_expected(month_label, month_label, requested_month_tokens):
                selected_month = month_label
                break

    return quarter_key, quarter_labels, selected_month


def _quarter_for_month(month_label: str) -> str:
    normalized = _normalize_matching_token(month_label)
    for quarter_key, _, months in QUARTER_MONTHS:
        for month in months:
            if _normalize_matching_token(month) == normalized:
                return quarter_key
    return "Q1"


def _normalize_month_label(value: str | None) -> str | None:
    normalized = _normalize_matching_token(value or "")
    if not normalized:
        return None
    for month in FINANCIAL_YEAR_MONTH_ORDER:
        candidates = [month, *MONTH_ALIASES.get(month, ())]
        for candidate in candidates:
            if _normalize_matching_token(candidate) == normalized:
                return month
    return None


def _resolve_months_for_fetch(payload: GstAutomationFetchRequest) -> list[str]:
    selected_months: list[str] = []
    raw_month_groups = (
        payload.months,
        payload.selectedMonths,
        payload.selected_months,
    )
    explicit_month_payload_received = any(group is not None for group in raw_month_groups)
    for raw_group in raw_month_groups:
        for raw_month in _raw_month_values(raw_group):
            normalized = _normalize_month_label(raw_month)
            if normalized and normalized not in selected_months:
                selected_months.append(normalized)
    if selected_months:
        selected_set = set(selected_months)
        return [month for month in FINANCIAL_YEAR_MONTH_ORDER if month in selected_set]
    if explicit_month_payload_received:
        return []
    return []


def _resolve_fetch_return_types(payload: GstAutomationFetchRequest) -> list[str]:
    selected: list[str] = []
    for item in list(payload.return_types or []):
        token = str(item).strip().upper()
        if token in ALL_GSTR_RETURN_TYPES and token not in selected:
            selected.append(token)
    if selected:
        return [item for item in ALL_GSTR_RETURN_TYPES if item in selected]
    if payload.return_type == "ALL":
        return list(ALL_GSTR_RETURN_TYPES)
    if payload.return_type in ALL_GSTR_RETURN_TYPES:
        return [payload.return_type]
    return ["GSTR3B"]


def _download_format_selector_tokens(file_format: str) -> list[str]:
    key = (file_format or "").strip().upper()
    tokens = list(DOWNLOAD_FORMAT_TOKENS.get(key, (file_format,)))
    deduped: list[str] = []
    for token in tokens:
        candidate = token.strip()
        if candidate and candidate not in deduped:
            deduped.append(candidate)
    return deduped


def _download_file_format_from_path(path: Path) -> str:
    suffix = path.suffix.lower()
    if suffix in {".xlsx", ".xls"}:
        return "Excel"
    if suffix == ".json":
        return "JSON"
    if suffix == ".pdf":
        return "PDF"
    if suffix == ".zip":
        return "ZIP"
    return suffix.lstrip(".").upper() or "UNKNOWN"


def _download_path_financial_year_label(parts: list[str]) -> str:
    for part in parts:
        if _financial_year_parts(part):
            return _format_financial_year(part)
    return ""


def _download_path_month_label(parts: list[str]) -> str:
    for part in parts:
        month = _normalize_month_label(part)
        if month:
            return month
    return ""


def _download_path_return_type(parts: list[str]) -> str:
    for part in parts:
        normalized = re.sub(r"[^A-Z0-9]+", "", part.upper())
        if normalized in ALL_GSTR_RETURN_TYPES:
            return normalized
    return ""


def _filesystem_download_history_runs(
    *,
    company_name: str,
    created_by: str,
    existing_file_paths: set[str] | None = None,
) -> list[dict]:
    existing_file_paths = existing_file_paths or set()
    downloads_root = (_repo_root() / "GSTDownloads").resolve()
    company_roots: list[Path] = []
    for candidate_name in {
        company_name,
        _safe_path_segment(company_name),
    }:
        cleaned = (candidate_name or "").strip()
        if not cleaned:
            continue
        candidate = downloads_root / cleaned
        if candidate.exists() and candidate.is_dir() and candidate not in company_roots:
            company_roots.append(candidate)

    grouped: dict[tuple[str, str], dict[str, Any]] = {}
    for company_root in company_roots:
        try:
            files = [path for path in company_root.rglob("*") if path.is_file()]
        except OSError:
            continue
        for file_path in files:
            if any(part.startswith("_") for part in file_path.relative_to(company_root).parts):
                continue
            resolved_path = str(file_path.resolve())
            if resolved_path in existing_file_paths:
                continue
            relative_parts = list(file_path.relative_to(company_root).parts)
            financial_year = _download_path_financial_year_label(relative_parts)
            month = _download_path_month_label(relative_parts)
            return_type = _download_path_return_type(relative_parts)
            if not financial_year or not month or not return_type:
                continue
            try:
                modified_at = datetime.utcfromtimestamp(file_path.stat().st_mtime).isoformat()
            except OSError:
                modified_at = datetime.utcnow().isoformat()
            record = {
                "quarter": _quarter_for_month(month),
                "month": month,
                "return_type": return_type,
                "format": _download_file_format_from_path(file_path),
                "status": "downloaded",
                "file_path": resolved_path,
                "file_name": file_path.name,
                "download_date": modified_at,
                "message": "Imported from local GSTDownloads storage.",
            }
            key = (financial_year, return_type)
            bucket = grouped.setdefault(
                key,
                {
                    "financial_year": financial_year,
                    "return_type": return_type,
                    "records": [],
                    "downloaded_files": [],
                    "created_at": modified_at,
                    "updated_at": modified_at,
                },
            )
            bucket["records"].append(record)
            bucket["downloaded_files"].append(resolved_path)
            if modified_at < bucket["created_at"]:
                bucket["created_at"] = modified_at
            if modified_at > bucket["updated_at"]:
                bucket["updated_at"] = modified_at

    runs: list[dict] = []
    for (financial_year, return_type), bucket in grouped.items():
        records = sorted(
            bucket["records"],
            key=lambda item: str(item.get("download_date") or ""),
            reverse=True,
        )
        downloaded_files = list(dict.fromkeys(bucket["downloaded_files"]))
        safe_company = re.sub(r"[^a-z0-9]+", "-", _safe_path_segment(company_name).lower()).strip("-")
        run_id = f"filesystem-{safe_company or 'company'}-{financial_year}-{return_type}"
        runs.append(
            {
                "id": run_id,
                "status": "completed",
                "progress": 100,
                "messages": ["Imported files found in local GSTDownloads storage."],
                "log_entries": [
                    {
                        "at": bucket["updated_at"],
                        "message": "Imported files found in local GSTDownloads storage.",
                    }
                ],
                "downloaded_files": downloaded_files,
                "download_records": records,
                "tracker": {
                    "current_quarter": "",
                    "current_month": "",
                    "current_return_type": return_type,
                    "downloaded_files_count": len(downloaded_files),
                    "failed_downloads_count": 0,
                },
                "error": "",
                "company_name": company_name,
                "financial_year": financial_year,
                "return_type": return_type,
                "return_types": [return_type],
                "automation_kind": "filesystem_history",
                "active_return_tab": return_type,
                "process_mode": "all_periods",
                "created_by": created_by,
                "created_at": bucket["created_at"],
                "updated_at": bucket["updated_at"],
            }
        )
    return sorted(runs, key=lambda item: str(item.get("updated_at") or ""), reverse=True)


def _automation_store_path() -> Path:
    return _repo_root() / "GSTDownloads" / "_automation_runs.json"


def _credentials_store_path() -> Path:
    return _repo_root() / "GSTDownloads" / "_portal_credentials.json"


def _credentials_scope_key(scope: ScopeSnapshot) -> str:
    return f"{scope.workspace_id}:{scope.company_id}:{scope.entity_gstin_id or 0}"


def _credentials_fallback_keys(scope: ScopeSnapshot) -> list[str]:
    keys = [_credentials_scope_key(scope)]
    company_key = f"{scope.workspace_id}:{scope.company_id}:0"
    workspace_key = f"{scope.workspace_id}:0:0"
    for key in (company_key, workspace_key):
        if key not in keys:
            keys.append(key)
    return keys


def _read_credentials_store_locked() -> dict:
    path = _credentials_store_path()
    if not path.exists():
        return {"credentials": {}, "items": {}}
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return {"credentials": {}, "items": {}}
    if not isinstance(payload, dict):
        return {"credentials": {}, "items": {}}
    credentials = payload.get("credentials")
    legacy_items = payload.get("items")
    if not isinstance(credentials, dict) and isinstance(legacy_items, dict):
        credentials = legacy_items
    if not isinstance(credentials, dict):
        credentials = {}
    payload["credentials"] = credentials
    if not isinstance(legacy_items, dict):
        payload["items"] = credentials
    return payload


def _write_credentials_store_locked(payload: dict) -> None:
    path = _credentials_store_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    credentials = payload.get("credentials")
    if not isinstance(credentials, dict):
        credentials = {}
    payload["credentials"] = credentials
    payload["items"] = credentials
    path.write_text(json.dumps(payload, indent=2), encoding="utf-8")


def _credentials_response(row: dict | None) -> dict:
    if not isinstance(row, dict):
        return {
            "configured": False,
            "username": "",
            "password": "",
            "updated_at": "",
            "updatedAt": "",
        }
    updated_at = str(row.get("updated_at") or "")
    return {
        "configured": bool((row.get("username") or "").strip() and row.get("password")),
        "username": str(row.get("username") or "").strip(),
        "password": str(row.get("password") or ""),
        "updated_at": updated_at,
        "updatedAt": updated_at,
    }


GSTIN_CREDENTIALS_MISSING_DETAIL = (
    "GST portal username/password not configured for selected GSTIN. "
    "Update GSTN credentials in Workspace -> Companies & Branches -> GSTINs."
)


def _load_entity_gstin_credentials(db: Session, scope: ScopeSnapshot) -> tuple[str, str, bool]:
    row: EntityGstin | None = None
    if scope.entity_gstin_id:
        row = (
            db.query(EntityGstin)
            .filter(EntityGstin.id == scope.entity_gstin_id)
            .filter(EntityGstin.entity_id == scope.company_id)
            .first()
        )

    if not row:
        row = (
            db.query(EntityGstin)
            .filter(EntityGstin.entity_id == scope.company_id)
            .filter(EntityGstin.is_active == True)  # noqa: E712
            .order_by(EntityGstin.id.asc())
            .first()
        )

    if not row:
        return "", "", False

    username = (row.gstn_username or "").strip()
    password = decrypt_gstn_password(row.gstn_password_encrypted) or ""
    return username, password, True


def _load_legacy_saved_credentials(scope: ScopeSnapshot) -> tuple[str, str]:
    with _credentials_lock:
        store = _read_credentials_store_locked()
        credentials = store.get("credentials", {})
        if isinstance(credentials, dict):
            for key in _credentials_fallback_keys(scope):
                row = credentials.get(key)
                if not isinstance(row, dict):
                    continue
                username = str(row.get("username") or "").strip()
                password = str(row.get("password") or "")
                if username and password.strip():
                    return username, password
    return "", ""


def _resolve_gst_portal_login_credentials(
    db: Session,
    scope: ScopeSnapshot,
    *,
    payload_username: str = "",
    payload_password: str = "",
) -> tuple[str, str, str]:
    username, password, has_entity_gstin_row = _load_entity_gstin_credentials(db, scope)
    if username and password.strip():
        return username, password, "entity_gstin"

    if has_entity_gstin_row:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=GSTIN_CREDENTIALS_MISSING_DETAIL,
        )

    username = (payload_username or "").strip()
    password = payload_password or ""
    if username and password.strip():
        return username, password, "request"

    username, password = _load_legacy_saved_credentials(scope)
    if username and password.strip():
        return username, password, "legacy_workspace"

    raise HTTPException(
        status_code=status.HTTP_400_BAD_REQUEST,
        detail=GSTIN_CREDENTIALS_MISSING_DETAIL,
    )


def _load_automation_store() -> None:
    global _automation_store_loaded
    with _automation_lock:
        if _automation_store_loaded:
            return
        _automation_store_loaded = True
        path = _automation_store_path()
        if not path.exists():
            return
        try:
            payload = json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            return
        runs = payload.get("runs") if isinstance(payload, dict) else None
        history = payload.get("history") if isinstance(payload, dict) else None
        if isinstance(runs, dict):
            for run_id, raw_run in runs.items():
                if not isinstance(raw_run, dict):
                    continue
                run = dict(raw_run)
                if run.get("status") not in {"completed", "failed"}:
                    run["status"] = "failed"
                    run["progress"] = 100
                    run["error"] = "Automation run interrupted. Please start again."
                    run.setdefault("messages", []).append("Automation run interrupted. Please start again.")
                    interrupted_at = datetime.utcnow().isoformat()
                    run.setdefault("log_entries", []).append(
                        {"at": interrupted_at, "message": "Automation run interrupted. Please start again."}
                    )
                    run["updated_at"] = interrupted_at
                _automation_runs[str(run_id)] = run
        if isinstance(history, list):
            _automation_history[:] = [str(item) for item in history if str(item) in _automation_runs][
                :AUTOMATION_HISTORY_MAX_ITEMS
            ]


def _persist_automation_store_locked() -> None:
    path = _automation_store_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "history": _automation_history[:AUTOMATION_HISTORY_MAX_ITEMS],
        "runs": {run_id: _automation_runs[run_id] for run_id in _automation_history if run_id in _automation_runs},
    }
    path.write_text(json.dumps(payload, indent=2), encoding="utf-8")


def _run_snapshot(run_id: str) -> dict:
    _load_automation_store()
    with _automation_lock:
        run = dict(_automation_runs[run_id])
        run["messages"] = list(run.get("messages", []))
        raw_log_entries = run.get("log_entries")
        if isinstance(raw_log_entries, list):
            log_entries: list[dict] = []
            for item in raw_log_entries:
                if not isinstance(item, dict):
                    continue
                message = str(item.get("message") or "").strip()
                if not message:
                    continue
                log_entries.append(
                    {
                        "at": str(item.get("at") or run.get("updated_at") or run.get("created_at") or ""),
                        "message": message,
                    }
                )
            run["log_entries"] = log_entries
        else:
            fallback_at = str(run.get("updated_at") or run.get("created_at") or "")
            run["log_entries"] = [{"at": fallback_at, "message": str(msg)} for msg in run.get("messages", []) if str(msg).strip()]
        run["downloaded_files"] = list(run.get("downloaded_files", []))
        run["download_records"] = [dict(item) for item in run.get("download_records", [])]
        run["tracker"] = dict(run.get("tracker", {}))
        return run


def _normalize_scope_text(value: Any) -> str:
    return re.sub(r"\s+", " ", str(value or "").strip()).lower()


def _normalize_scope_gstin(value: Any) -> str:
    return re.sub(r"[^0-9A-Za-z]+", "", str(value or "").strip()).upper()


def _scope_metadata(scope: ScopeSnapshot) -> dict[str, Any]:
    selected_gstin = _normalize_scope_gstin(scope.entity_gstin or scope.company_gstin)
    return {
        "workspace_id": scope.workspace_id,
        "workspace_name": scope.workspace_name,
        "company_id": scope.company_id,
        "company_name": scope.company_name,
        "company_gstin": _normalize_scope_gstin(scope.company_gstin),
        "entity_gstin_id": scope.entity_gstin_id,
        "entity_gstin": _normalize_scope_gstin(scope.entity_gstin),
        "selected_gstin": selected_gstin,
        "gstin": selected_gstin,
    }


def _tag_automation_run_scope(run_id: str, scope: ScopeSnapshot) -> None:
    metadata = _scope_metadata(scope)
    with _automation_lock:
        run = _automation_runs.get(run_id)
        if not run:
            return
        run.update(metadata)
        run["updated_at"] = datetime.utcnow().isoformat()
        _persist_automation_store_locked()


def _run_matches_scope(run: dict, scope: ScopeSnapshot) -> bool:
    run_workspace_id = _parse_positive_int(str(run.get("workspace_id") or "")) if run.get("workspace_id") else None
    if run_workspace_id and run_workspace_id != scope.workspace_id:
        return False

    run_company_id = _parse_positive_int(str(run.get("company_id") or "")) if run.get("company_id") else None
    if run_company_id:
        if run_company_id != scope.company_id:
            return False
    else:
        run_company_name = _normalize_scope_text(run.get("company_name"))
        if run_company_name and run_company_name != _normalize_scope_text(scope.company_name):
            return False
        if not run_company_name:
            return False

    scope_gstin = _normalize_scope_gstin(scope.entity_gstin or scope.company_gstin)
    run_gstin = _normalize_scope_gstin(
        run.get("entity_gstin") or run.get("selected_gstin") or run.get("gstin") or run.get("company_gstin")
    )
    if scope_gstin:
        if not run_gstin:
            return False
        if run_gstin != scope_gstin:
            return False

    run_gstin_id = _parse_positive_int(str(run.get("entity_gstin_id") or "")) if run.get("entity_gstin_id") else None
    if run_gstin_id and scope.entity_gstin_id and run_gstin_id != scope.entity_gstin_id:
        return False

    return True


def _create_automation_run(payload: GstAutomationFetchRequest, user: LocalAuthUser) -> dict:
    _load_automation_store()
    now = datetime.utcnow().isoformat()
    run_id = uuid4().hex
    run = {
        "id": run_id,
        "status": "queued",
        "progress": 0,
        "messages": ["Opening GST Portal..."],
        "log_entries": [{"at": now, "message": "Opening GST Portal..."}],
        "downloaded_files": [],
        "download_records": [],
        "tracker": {
            "current_quarter": "",
            "current_month": "",
            "current_return_type": "",
            "downloaded_files_count": 0,
            "failed_downloads_count": 0,
        },
        "error": "",
        "company_name": payload.company_name,
        "financial_year": payload.financial_year,
        "return_type": payload.return_type,
        "return_types": list(payload.return_types or []),
        "automation_kind": payload.automation_kind or "returns",
        "active_return_tab": payload.active_return_tab or "",
        "process_mode": payload.process_mode,
        "quarter": payload.quarter or "",
        "month": payload.month or "",
        "months": _raw_month_values(payload.months),
        "selectedMonths": _raw_month_values(payload.selectedMonths),
        "selected_months": _raw_month_values(payload.selected_months),
        "created_by": user.username,
        "created_at": now,
        "updated_at": now,
    }
    with _automation_lock:
        _automation_runs[run_id] = run
        _automation_history.insert(0, run_id)
        del _automation_history[AUTOMATION_HISTORY_MAX_ITEMS:]
        _persist_automation_store_locked()
    return _run_snapshot(run_id)


def _create_ledger_automation_run(payload: GstLedgerAutomationRequest, user: LocalAuthUser) -> dict:
    _load_automation_store()
    now = datetime.utcnow().isoformat()
    run_id = uuid4().hex
    ledger_token = payload.ledger_type.upper()
    run = {
        "id": run_id,
        "status": "queued",
        "progress": 0,
        "messages": [f"Opening GST Portal for Electronic {ledger_token.title()} Ledger..."],
        "log_entries": [{"at": now, "message": f"Opening GST Portal for Electronic {ledger_token.title()} Ledger..."}],
        "downloaded_files": [],
        "download_records": [],
        "tracker": {
            "current_quarter": "",
            "current_month": "",
            "current_return_type": f"LEDGER_{ledger_token}",
            "downloaded_files_count": 0,
            "failed_downloads_count": 0,
        },
        "error": "",
        "company_name": payload.company_name,
        "financial_year": payload.financial_year,
        "return_type": f"LEDGER_{ledger_token}",
        "return_types": [],
        "process_mode": "single_period",
        "quarter": "",
        "month": "",
        "months": [],
        "automation_kind": "ledgers",
        "ledger_type": payload.ledger_type,
        "from_date": payload.from_date,
        "to_date": payload.to_date,
        "ledger_row_count": 0,
        "ledger_excel_file": "",
        "ledger_data_file": "",
        "created_by": user.username,
        "created_at": now,
        "updated_at": now,
    }
    with _automation_lock:
        _automation_runs[run_id] = run
        _automation_history.insert(0, run_id)
        del _automation_history[AUTOMATION_HISTORY_MAX_ITEMS:]
        _persist_automation_store_locked()
    return _run_snapshot(run_id)


def _create_einvoice_automation_run(
    payload: GstEinvoiceAutomationRequest,
    user: LocalAuthUser,
    *,
    quarter_key: str,
    months: list[str],
) -> dict:
    _load_automation_store()
    now = datetime.utcnow().isoformat()
    run_id = uuid4().hex
    run = {
        "id": run_id,
        "status": "queued",
        "progress": 0,
        "messages": [f"Opening GST Portal for E-Invoice ({quarter_key})..."],
        "log_entries": [{"at": now, "message": f"Opening GST Portal for E-Invoice ({quarter_key})..."}],
        "downloaded_files": [],
        "download_records": [],
        "tracker": {
            "current_quarter": quarter_key,
            "current_month": "",
            "current_return_type": "EINVOICE",
            "downloaded_files_count": 0,
            "failed_downloads_count": 0,
        },
        "error": "",
        "company_name": payload.company_name,
        "financial_year": payload.financial_year,
        "return_type": "EINVOICE",
        "return_types": ["EINVOICE"],
        "process_mode": "quarterly",
        "quarter": quarter_key,
        "month": "",
        "months": list(months),
        "selectedMonths": list(months),
        "selected_months": list(months),
        "automation_kind": "einvoice",
        "created_by": user.username,
        "created_at": now,
        "updated_at": now,
    }
    with _automation_lock:
        _automation_runs[run_id] = run
        _automation_history.insert(0, run_id)
        del _automation_history[AUTOMATION_HISTORY_MAX_ITEMS:]
        _persist_automation_store_locked()
    return _run_snapshot(run_id)


def _update_automation_run(
    run_id: str,
    *,
    status: str | None = None,
    progress: int | None = None,
    message: str | None = None,
    error: str | None = None,
    downloaded_file: str | None = None,
) -> None:
    with _automation_lock:
        run = _automation_runs.get(run_id)
        if not run:
            return
        now = datetime.utcnow().isoformat()
        if status is not None:
            run["status"] = status
            if status != "failed":
                run["error"] = ""
        if progress is not None:
            run["progress"] = max(0, min(100, int(progress)))
        if message:
            run.setdefault("messages", []).append(message)
            run.setdefault("log_entries", []).append({"at": now, "message": message})
        if error is not None:
            run["error"] = error
        if downloaded_file:
            run.setdefault("downloaded_files", []).append(downloaded_file)
        run["updated_at"] = now
        _persist_automation_store_locked()


def _set_automation_tracker(
    run_id: str,
    *,
    current_quarter: str | None = None,
    current_month: str | None = None,
    current_return_type: str | None = None,
) -> None:
    with _automation_lock:
        run = _automation_runs.get(run_id)
        if not run:
            return
        tracker = run.setdefault("tracker", {})
        if current_quarter is not None:
            tracker["current_quarter"] = current_quarter
        if current_month is not None:
            tracker["current_month"] = current_month
        if current_return_type is not None:
            tracker["current_return_type"] = current_return_type
        run["updated_at"] = datetime.utcnow().isoformat()
        _persist_automation_store_locked()


def _append_download_record(
    run_id: str,
    *,
    quarter: str,
    month: str,
    return_type: str,
    file_format: str,
    status: str,
    file_path: str = "",
    file_name: str = "",
    message: str = "",
) -> None:
    now = datetime.utcnow().isoformat()
    with _automation_lock:
        run = _automation_runs.get(run_id)
        if not run:
            return
        record = {
            "quarter": quarter,
            "month": month,
            "return_type": return_type,
            "format": file_format,
            "status": status,
            "file_path": file_path,
            "file_name": file_name or (Path(file_path).name if file_path else ""),
            "download_date": now,
            "message": message,
        }
        run.setdefault("download_records", []).append(record)
        tracker = run.setdefault("tracker", {})
        if status == "downloaded":
            tracker["downloaded_files_count"] = int(tracker.get("downloaded_files_count", 0) or 0) + 1
            if file_path:
                run.setdefault("downloaded_files", []).append(file_path)
        elif status in {"failed", "missing", "error"}:
            tracker["failed_downloads_count"] = int(tracker.get("failed_downloads_count", 0) or 0) + 1
        run["updated_at"] = now
        _persist_automation_store_locked()


def _ledger_payload_to_dict(payload: GstLedgerAutomationRequest) -> dict:
    dump = getattr(payload, "model_dump", None)
    if callable(dump):
        return dump()
    legacy_dump = getattr(payload, "dict", None)
    if callable(legacy_dump):
        return legacy_dump()
    return {
        "ledger_type": payload.ledger_type,
        "from_date": payload.from_date,
        "to_date": payload.to_date,
        "username": payload.username,
        "password": payload.password,
        "gstin": payload.gstin,
        "company_name": payload.company_name,
        "financial_year_id": payload.financial_year_id,
        "financial_year": payload.financial_year,
    }


def _einvoice_payload_to_dict(payload: GstEinvoiceAutomationRequest) -> dict:
    dump = getattr(payload, "model_dump", None)
    if callable(dump):
        return dump()
    legacy_dump = getattr(payload, "dict", None)
    if callable(legacy_dump):
        return legacy_dump()
    return {
        "username": payload.username,
        "password": payload.password,
        "gstin": payload.gstin,
        "company_name": payload.company_name,
        "financial_year_id": payload.financial_year_id,
        "financial_year": payload.financial_year,
        "quarter": payload.quarter,
    }


def _parse_iso_date_or_raise(value: str, field_name: str) -> datetime:
    try:
        return datetime.strptime((value or "").strip(), "%Y-%m-%d")
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Invalid {field_name}. Use YYYY-MM-DD format.",
        ) from exc


def _format_ledger_portal_date(value: str) -> str:
    dt = _parse_iso_date_or_raise(value, "date")
    return dt.strftime("%d/%m/%Y")


def _ledger_download_dir(payload: GstLedgerAutomationRequest, run_id: str) -> Path:
    stamp = datetime.utcnow().strftime("%Y%m%d_%H%M%S")
    return (
        _repo_root()
        / "GSTDownloads"
        / "_ledger_automation"
        / _safe_path_segment(payload.company_name or payload.gstin or "workspace")
        / _safe_path_segment(payload.ledger_type)
        / f"{stamp}_{_safe_path_segment(run_id[:8])}"
    )


def _normalize_ledger_cell(value: Any) -> Any:
    if value is None:
        return None
    if isinstance(value, datetime):
        return value.strftime("%Y-%m-%d %H:%M:%S") if value.time() != datetime.min.time() else value.strftime("%Y-%m-%d")
    if isinstance(value, bool):
        return value
    if isinstance(value, int):
        return value
    if isinstance(value, float):
        if value.is_integer():
            return int(value)
        return round(value, 6)
    text = str(value).strip()
    return text if text else None


def _dedupe_ledger_headers(headers: list[str]) -> list[str]:
    seen: dict[str, int] = {}
    resolved: list[str] = []
    for index, raw in enumerate(headers):
        base = str(raw or "").strip() or f"Column {index + 1}"
        count = seen.get(base, 0)
        seen[base] = count + 1
        resolved.append(base if count == 0 else f"{base}_{count + 1}")
    return resolved


def _clean_ledger_header_text(value: Any) -> str:
    text = str(value or "").replace("\u00a0", " ").strip()
    text = re.sub(r"\s+", " ", text)
    return text


def _normalize_ledger_rows(rows: list[list[Any]]) -> list[list[Any]]:
    if not rows:
        return []
    max_width = max((len(row) for row in rows), default=0)
    padded = [list(row) + [None] * (max_width - len(row)) for row in rows]
    last_non_empty = -1
    for col_idx in range(max_width):
        if any(_clean_ledger_header_text(row[col_idx]) for row in padded):
            last_non_empty = col_idx
    width = last_non_empty + 1 if last_non_empty >= 0 else 0
    return [row[:width] for row in padded]


def _score_ledger_header_row(row: list[Any]) -> int:
    cells = [_clean_ledger_header_text(item) for item in row if _clean_ledger_header_text(item)]
    if not cells:
        return -9999
    joined = " ".join(cells).lower()
    score = 0
    if "sr.no" in joined or "sr no" in joined or "srno" in joined:
        score += 10
    header_tokens = [
        "date",
        "reference",
        "tax period",
        "description",
        "transaction",
        "debit",
        "credit",
        "amount",
        "balance",
    ]
    score += sum(1 for token in header_tokens if token in joined)
    numeric_like = sum(1 for cell in cells if re.fullmatch(r"[\d,.\-/:]+", cell))
    if cells and re.fullmatch(r"\d+", cells[0]):
        score -= 3
    if numeric_like >= max(3, int(len(cells) * 0.5)):
        score -= 8
    score += min(len(cells), 20)
    return score


def _pick_header_row_index(rows: list[list[Any]]) -> int:
    if not rows:
        return 0
    best_index = 0
    best_score = -9999
    scan_limit = min(len(rows), 60)
    for idx in range(scan_limit):
        score = _score_ledger_header_row(rows[idx])
        if score > best_score:
            best_score = score
            best_index = idx
    if best_score <= 0:
        # Fallback to densest row when no clear header markers are found.
        best_score = -1
        for idx in range(scan_limit):
            row = rows[idx]
            score = sum(1 for item in row if _clean_ledger_header_text(item))
            if score > best_score:
                best_score = score
                best_index = idx
    return best_index


def _looks_like_ledger_sub_header_row(row: list[Any]) -> bool:
    tokens = [_clean_ledger_header_text(item).lower() for item in row if _clean_ledger_header_text(item)]
    if not tokens:
        return False
    if any(re.search(r"\b\d{1,2}/\d{1,2}/\d{2,4}\b", token) for token in tokens):
        return False
    if any(token in {"debit", "credit", "opening balance", "closing balance"} for token in tokens):
        return False
    allowed = {"tax", "interest", "penalty", "fee", "fees", "others", "other", "total"}
    allowed_hits = sum(1 for token in tokens if token in allowed)
    return allowed_hits >= max(4, int(len(tokens) * 0.6))


def _combine_ledger_header_rows(primary_row: list[Any], sub_row: list[Any] | None) -> list[str]:
    width = max(len(primary_row), len(sub_row or []))
    primary = [_clean_ledger_header_text(primary_row[idx] if idx < len(primary_row) else "") for idx in range(width)]
    secondary = [
        _clean_ledger_header_text(sub_row[idx] if sub_row is not None and idx < len(sub_row) else "")
        for idx in range(width)
    ]

    carry = ""
    carried_primary: list[str] = []
    for value in primary:
        if value:
            carry = value
        carried_primary.append(carry)

    merged: list[str] = []
    for idx in range(width):
        parent = carried_primary[idx]
        child = secondary[idx]
        if child:
            if parent and child.lower() not in parent.lower():
                merged.append(f"{parent} - {child}")
            else:
                merged.append(parent or child)
        else:
            merged.append(parent)
    return _dedupe_ledger_headers(merged)


def _rows_to_ledger_table(rows_raw: list[list[Any]]) -> tuple[list[str], list[dict[str, Any]]]:
    rows = _normalize_ledger_rows(rows_raw)
    if not rows:
        return [], []

    header_idx = _pick_header_row_index(rows)
    sub_idx = header_idx + 1
    has_sub_header = sub_idx < len(rows) and _looks_like_ledger_sub_header_row(rows[sub_idx])

    headers = _combine_ledger_header_rows(rows[header_idx], rows[sub_idx] if has_sub_header else None)
    data_start = header_idx + (2 if has_sub_header else 1)
    mapped_rows: list[dict[str, Any]] = []
    for row in rows[data_start:]:
        if not any(_clean_ledger_header_text(item) for item in row):
            continue
        mapped_rows.append({headers[idx]: row[idx] if idx < len(row) else None for idx in range(len(headers))})
    return headers, mapped_rows


def _is_ledger_placeholder_header(header: Any) -> bool:
    text = _clean_ledger_header_text(header)
    if not text:
        return True
    low = text.lower()
    if low.startswith("column "):
        return True
    if re.fullmatch(r"-(_\d+)?", text):
        return True
    if re.fullmatch(r"\d+(_\d+)?", text):
        return True
    return False


def _ledger_headers_need_reparse(columns: list[str]) -> bool:
    cleaned = [_clean_ledger_header_text(item) for item in columns if _clean_ledger_header_text(item)]
    if not cleaned:
        return True
    placeholder_count = sum(1 for item in cleaned if _is_ledger_placeholder_header(item))
    token_pool = (
        "sr.no",
        "date",
        "reporting",
        "reference",
        "tax period",
        "description",
        "transaction",
        "debit",
        "credit",
        "amount",
        "balance",
        "integrated tax",
        "central tax",
        "state tax",
        "cess",
    )
    semantic_hits = sum(1 for item in cleaned if any(token in item.lower() for token in token_pool))
    return placeholder_count >= max(3, len(cleaned) // 4) and semantic_hits < 3


def _parse_ledger_excel_file(target: Path) -> tuple[list[str], list[dict[str, Any]]]:
    suffix = target.suffix.lower()
    if suffix in {".csv", ".txt"}:
        rows_raw: list[list[Any]] = []
        with target.open("r", encoding="utf-8-sig", newline="") as handle:
            reader = csv.reader(handle)
            for row in reader:
                normalized = [_normalize_ledger_cell(item) for item in row]
                if any(item not in (None, "") for item in normalized):
                    rows_raw.append(normalized)
        if not rows_raw:
            return [], []
        return _rows_to_ledger_table(rows_raw)

    import openpyxl

    try:
        workbook = openpyxl.load_workbook(filename=str(target), data_only=True, read_only=True)
    except Exception:
        # GST portal may occasionally return text-based "excel" content.
        text_rows: list[list[Any]] = []
        raw_text = target.read_text(encoding="utf-8", errors="ignore")
        try:
            dialect = csv.Sniffer().sniff(raw_text[:2048])
        except Exception:
            dialect = csv.excel
        reader = csv.reader(io.StringIO(raw_text), dialect=dialect)
        for row in reader:
            normalized = [_normalize_ledger_cell(item) for item in row]
            if any(item not in (None, "") for item in normalized):
                text_rows.append(normalized)
        if not text_rows:
            return [], []
        return _rows_to_ledger_table(text_rows)
    try:
        sheet = workbook.active
        raw_rows: list[list[Any]] = []
        for row in sheet.iter_rows(values_only=True):
            normalized = [_normalize_ledger_cell(cell) for cell in row]
            if any(cell not in (None, "") for cell in normalized):
                raw_rows.append(normalized)
    finally:
        workbook.close()

    if not raw_rows:
        return [], []

    return _rows_to_ledger_table(raw_rows)


def _persist_ledger_data(run_id: str, columns: list[str], rows: list[dict[str, Any]]) -> str:
    path = _repo_root() / "GSTDownloads" / "_ledger_automation" / "_parsed"
    path.mkdir(parents=True, exist_ok=True)
    target = path / f"{_safe_path_segment(run_id)}.json"
    target.write_text(
        json.dumps({"columns": columns, "rows": rows}, ensure_ascii=False),
        encoding="utf-8",
    )
    return str(target)


def _set_ledger_run_result(
    run_id: str,
    *,
    excel_path: str,
    data_path: str,
    row_count: int,
) -> None:
    with _automation_lock:
        run = _automation_runs.get(run_id)
        if not run:
            return
        run["ledger_excel_file"] = excel_path
        run["ledger_data_file"] = data_path
        run["ledger_row_count"] = max(0, int(row_count))
        run["updated_at"] = datetime.utcnow().isoformat()
        _persist_automation_store_locked()


async def _extract_ledger_table_from_dom(page, *, interaction_scope: Any | None = None) -> tuple[list[str], list[dict[str, Any]]]:
    target_scope = interaction_scope or page
    payload = await target_scope.evaluate(
        """() => {
            const norm = (value) => (value || '').toString().replace(/\\s+/g, ' ').trim();
            const isVisible = (el) => !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
            const tables = Array.from(document.querySelectorAll('table')).filter(isVisible);
            if (!tables.length) return { columns: [], rows: [] };
            const ranked = tables
              .map((table) => ({ table, cells: table.querySelectorAll('tbody tr td').length + table.querySelectorAll('tbody tr th').length }))
              .sort((a, b) => b.cells - a.cells);
            const target = ranked[0]?.table;
            if (!target) return { columns: [], rows: [] };

            const headerCells = Array.from(target.querySelectorAll('thead tr th, thead tr td'));
            let columns = headerCells.map((cell) => norm(cell.innerText || cell.textContent || ''));
            if (!columns.length) {
              const first = target.querySelector('tr');
              if (first) {
                columns = Array.from(first.querySelectorAll('th, td')).map((cell) => norm(cell.innerText || cell.textContent || ''));
              }
            }
            columns = columns.map((value, idx) => value || `Column ${idx + 1}`);

            const bodyRows = Array.from(target.querySelectorAll('tbody tr'));
            const rows = bodyRows.map((row) => {
              const cells = Array.from(row.querySelectorAll('td, th')).map((cell) => norm(cell.innerText || cell.textContent || ''));
              const obj = {};
              columns.forEach((col, idx) => {
                obj[col] = cells[idx] || null;
              });
              return obj;
            }).filter((row) => Object.values(row).some((value) => value !== null && value !== ''));

            return { columns, rows };
        }""",
    )
    if not isinstance(payload, dict):
        return [], []
    columns_raw = payload.get("columns")
    rows_raw = payload.get("rows")
    columns = _dedupe_ledger_headers([str(item or "").strip() for item in columns_raw]) if isinstance(columns_raw, list) else []
    rows: list[dict[str, Any]] = []
    if isinstance(rows_raw, list):
        for item in rows_raw:
            if isinstance(item, dict):
                rows.append({str(key): _normalize_ledger_cell(value) for key, value in item.items()})
    return columns, rows


def _ledger_scopes(page) -> list[tuple[str, Any]]:
    scopes: list[tuple[str, Any]] = [("main", page)]
    try:
        frames = list(page.frames)
        main_frame = page.main_frame
    except Exception:
        return scopes
    frame_counter = 0
    for frame in frames:
        try:
            if frame == main_frame:
                continue
        except Exception:
            pass
        frame_counter += 1
        scopes.append((f"iframe#{frame_counter}", frame))
    return scopes


async def _log_ledger_runtime_context(run_id: str, page, *, stage: str) -> None:
    current_url = ""
    title = ""
    iframe_count = 0
    try:
        current_url = str(page.url or "")
    except Exception:
        current_url = ""
    try:
        title = str(await page.title() or "")
    except Exception:
        title = ""
    try:
        iframe_count = max(0, len(page.frames) - 1)
    except Exception:
        iframe_count = 0
    _update_automation_run(run_id, message=f"{stage} URL: {current_url or '-'}")
    if title:
        _update_automation_run(run_id, message=f"{stage} Title: {title}")
    _update_automation_run(run_id, message=f"{stage} Iframes: {iframe_count}")


async def _wait_for_ledger_date_scope(page, *, timeout_seconds: int = 40) -> tuple[Any, str] | None:
    selectors = [
        "input[placeholder*='DD/MM/YYYY' i]",
        "input[placeholder*='MM/YYYY' i]",
        "input[name*='from' i][name*='date' i]",
        "input[id*='from' i][id*='date' i]",
        "input[name*='to' i][name*='date' i]",
        "input[id*='to' i][id*='date' i]",
        "input[formcontrolname*='from' i]",
        "input[formcontrolname*='to' i]",
        "input[type='date']",
        "input[type='text']",
    ]
    deadline = time.monotonic() + max(10, timeout_seconds)
    while time.monotonic() < deadline:
        for scope_name, scope in _ledger_scopes(page):
            if await _wait_for_any_visible(scope, selectors, timeout=450):
                return scope, scope_name
        await asyncio.sleep(1)
    return None


async def _fill_ledger_date_by_position_dom(scope, *, field_kind: Literal["from", "to"], value: str) -> bool:
    target_index = 0 if field_kind == "from" else 1
    try:
        return bool(
            await scope.evaluate(
                """([targetIndex, value]) => {
                    const normalize = (x) => (x || '').toString().toLowerCase();
                    const isVisible = (el) => !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
                    const digits = (x) => (x || '').toString().replace(/\\D/g, '');
                    const attrsText = (el) => [
                        el.getAttribute('name'),
                        el.getAttribute('id'),
                        el.getAttribute('placeholder'),
                        el.getAttribute('aria-label'),
                        el.getAttribute('ng-model'),
                        el.getAttribute('formcontrolname')
                    ].map(normalize).join(' ');
                    const all = Array.from(document.querySelectorAll('input')).filter((el) => {
                        if (!isVisible(el) || el.disabled) return false;
                        const type = normalize(el.getAttribute('type') || el.type);
                        if (type && !['text', 'date', '', 'tel'].includes(type)) return false;
                        return true;
                    });
                    if (!all.length) return false;
                    const dateLike = all.filter((el) => {
                        const hay = attrsText(el);
                        return (
                            hay.includes('date') ||
                            hay.includes('dd/mm') ||
                            hay.includes('mm/yyyy') ||
                            hay.includes('from') ||
                            hay.includes('to') ||
                            hay.includes('start') ||
                            hay.includes('end')
                        );
                    });
                    const candidates = (dateLike.length ? dateLike : all).sort((a, b) => {
                        const ra = a.getBoundingClientRect();
                        const rb = b.getBoundingClientRect();
                        if (Math.abs(ra.top - rb.top) > 6) return ra.top - rb.top;
                        return ra.left - rb.left;
                    });
                    if (!candidates.length) return false;
                    if (targetIndex > 0 && candidates.length <= targetIndex) return false;
                    const target = candidates[targetIndex];
                    if (!target) return false;
                    const wasReadOnly = !!target.readOnly;
                    if (wasReadOnly) {
                        try { target.readOnly = false; } catch (e) {}
                        try { target.removeAttribute('readonly'); } catch (e) {}
                    }
                    target.focus();
                    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
                    if (setter) {
                        setter.call(target, '');
                    } else {
                        target.value = '';
                    }
                    target.dispatchEvent(new Event('input', { bubbles: true }));
                    target.dispatchEvent(new Event('change', { bubbles: true }));
                    if (setter) {
                        setter.call(target, value);
                    } else {
                        target.value = value;
                    }
                    target.dispatchEvent(new Event('input', { bubbles: true }));
                    target.dispatchEvent(new Event('change', { bubbles: true }));
                    target.dispatchEvent(new Event('blur', { bubbles: true }));
                    const ok = digits(target.value) === digits(value);
                    if (wasReadOnly) {
                        try { target.readOnly = true; } catch (e) {}
                        try { target.setAttribute('readonly', 'readonly'); } catch (e) {}
                    }
                    return ok;
                }""",
                [target_index, value],
            )
        )
    except Exception:
        return False


async def _fill_ledger_date_range_dom(scope, *, from_value: str, to_value: str) -> dict[str, Any]:
    try:
        result = await scope.evaluate(
            """([fromValue, toValue]) => {
                const normalize = (x) => (x || '').toString().toLowerCase();
                const digits = (x) => (x || '').toString().replace(/\\D/g, '');
                const isVisible = (el) => !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
                const attrsText = (el) => [
                    el.getAttribute('name'),
                    el.getAttribute('id'),
                    el.getAttribute('placeholder'),
                    el.getAttribute('aria-label'),
                    el.getAttribute('ng-model'),
                    el.getAttribute('formcontrolname')
                ].map(normalize).join(' ');
                const all = Array.from(document.querySelectorAll('input')).filter((el) => {
                    if (!isVisible(el) || el.disabled) return false;
                    const type = normalize(el.getAttribute('type') || el.type);
                    if (type && !['text', 'date', '', 'tel'].includes(type)) return false;
                    return true;
                });
                const dateLike = all.filter((el) => {
                    const hay = attrsText(el);
                    return (
                        hay.includes('date') ||
                        hay.includes('dd/mm') ||
                        hay.includes('mm/yyyy') ||
                        hay.includes('from') ||
                        hay.includes('to') ||
                        hay.includes('start') ||
                        hay.includes('end')
                    );
                });
                const sortedDateLike = dateLike.sort((a, b) => {
                    const ra = a.getBoundingClientRect();
                    const rb = b.getBoundingClientRect();
                    if (Math.abs(ra.top - rb.top) > 6) return ra.top - rb.top;
                    return ra.left - rb.left;
                });
                const sortedAll = all.sort((a, b) => {
                    const ra = a.getBoundingClientRect();
                    const rb = b.getBoundingClientRect();
                    if (Math.abs(ra.top - rb.top) > 6) return ra.top - rb.top;
                    return ra.left - rb.left;
                });
                // Enforce separate fields by position:
                // first input -> From Date, second input -> To Date.
                const candidates =
                    sortedDateLike.length >= 2
                        ? sortedDateLike
                        : sortedAll;
                const fromInput = candidates[0] || null;
                const toInput = candidates[1] || null;

                const writeValue = (input, value) => {
                    if (!input) return '';
                    const wasReadOnly = !!input.readOnly;
                    if (wasReadOnly) {
                        try { input.readOnly = false; } catch (e) {}
                        try { input.removeAttribute('readonly'); } catch (e) {}
                    }
                    try { input.focus(); } catch (e) {}
                    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
                    if (setter) {
                        setter.call(input, '');
                    } else {
                        input.value = '';
                    }
                    input.dispatchEvent(new Event('input', { bubbles: true }));
                    input.dispatchEvent(new Event('change', { bubbles: true }));
                    if (setter) {
                        setter.call(input, value);
                    } else {
                        input.value = value;
                    }
                    input.dispatchEvent(new Event('input', { bubbles: true }));
                    input.dispatchEvent(new Event('change', { bubbles: true }));
                    input.dispatchEvent(new Event('blur', { bubbles: true }));
                    const current = (input.value || '').toString().trim();
                    if (wasReadOnly) {
                        try { input.readOnly = true; } catch (e) {}
                        try { input.setAttribute('readonly', 'readonly'); } catch (e) {}
                    }
                    return current;
                };

                const actualFrom = writeValue(fromInput, fromValue);
                const actualTo = writeValue(toInput, toValue);
                return {
                    fromValue: actualFrom,
                    toValue: actualTo,
                    fromDigits: digits(actualFrom),
                    toDigits: digits(actualTo),
                    expectedFromDigits: digits(fromValue),
                    expectedToDigits: digits(toValue),
                    inputCount: candidates.length,
                };
            }""",
            [from_value, to_value],
        )
        if isinstance(result, dict):
            return result
    except Exception:
        pass
    return {
        "fromValue": "",
        "toValue": "",
        "fromDigits": "",
        "toDigits": "",
        "expectedFromDigits": re.sub(r"\D", "", from_value),
        "expectedToDigits": re.sub(r"\D", "", to_value),
        "inputCount": 0,
    }


async def _fill_ledger_date_input_dom(page, *, field_kind: Literal["from", "to"], value: str) -> bool:
    tokens = ["from", "start"] if field_kind == "from" else ["to", "end"]
    try:
        return bool(
            await page.evaluate(
                """([tokens, value]) => {
                    const normalize = (x) => (x || '').toString().toLowerCase();
                    const isVisible = (el) => !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
                    const inputs = Array.from(document.querySelectorAll('input'));
                    const target = inputs.find((el) => {
                        if (!isVisible(el) || el.disabled) return false;
                        const type = normalize(el.getAttribute('type') || el.type);
                        if (type && !['text', 'date', '', 'tel'].includes(type)) return false;
                        const hay = [
                          el.getAttribute('name'),
                          el.getAttribute('id'),
                          el.getAttribute('placeholder'),
                          el.getAttribute('aria-label'),
                          el.getAttribute('ng-model'),
                          el.getAttribute('formcontrolname')
                        ].map(normalize).join(' ');
                        return tokens.some((token) => hay.includes(token)) && hay.includes('date');
                    }) || inputs.find((el) => {
                        if (!isVisible(el) || el.disabled) return false;
                        const hay = [
                          el.getAttribute('name'),
                          el.getAttribute('id'),
                          el.getAttribute('placeholder'),
                          el.getAttribute('aria-label')
                        ].map(normalize).join(' ');
                        return tokens.some((token) => hay.includes(token));
                    });
                    if (!target) return false;
                    const wasReadOnly = !!target.readOnly;
                    if (wasReadOnly) {
                        try { target.readOnly = false; } catch (e) {}
                        try { target.removeAttribute('readonly'); } catch (e) {}
                    }
                    target.focus();
                    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
                    if (setter) {
                      setter.call(target, '');
                    } else {
                      target.value = '';
                    }
                    target.dispatchEvent(new Event('input', { bubbles: true }));
                    target.dispatchEvent(new Event('change', { bubbles: true }));
                    if (setter) {
                      setter.call(target, value);
                    } else {
                      target.value = value;
                    }
                    target.dispatchEvent(new Event('input', { bubbles: true }));
                    target.dispatchEvent(new Event('change', { bubbles: true }));
                    target.dispatchEvent(new Event('blur', { bubbles: true }));
                    if (wasReadOnly) {
                        try { target.readOnly = true; } catch (e) {}
                        try { target.setAttribute('readonly', 'readonly'); } catch (e) {}
                    }
                    return true;
                }""",
                [tokens, value],
            )
        )
    except Exception:
        return False


async def _fill_ledger_date_filters(
    run_id: str,
    page,
    *,
    from_date: str,
    to_date: str,
    interaction_scope: Any | None = None,
) -> Any:
    from_portal = _format_ledger_portal_date(from_date)
    to_portal = _format_ledger_portal_date(to_date)
    await _log_ledger_runtime_context(run_id, page, stage="Before Date Selection")
    date_scope = interaction_scope
    scope_label = "main"
    if date_scope is None:
        resolved_scope = await _wait_for_ledger_date_scope(page, timeout_seconds=45)
        if resolved_scope:
            date_scope, scope_label = resolved_scope
    else:
        for name, scope in _ledger_scopes(page):
            if scope is date_scope:
                scope_label = name
                break
    if date_scope is None:
        debug_path = await _capture_page_debug(run_id, page, "ledger_date_scope_not_found")
        raise RuntimeError(f"From Date field not found on GST portal ledger page. Debug saved: {debug_path}")

    _update_automation_run(run_id, message=f"Date fields detected in {scope_label}.")
    expected_from_digits = re.sub(r"\D", "", from_portal)
    expected_to_digits = re.sub(r"\D", "", to_portal)

    _update_automation_run(run_id, status="selecting", progress=70, message=f"Setting From Date: {from_portal}")
    _update_automation_run(run_id, status="selecting", progress=72, message=f"Setting To Date: {to_portal}")
    # Prefer atomic date-range fill so both fields are set together and never overwrite each other.
    initial_date_values = await _fill_ledger_date_range_dom(
        date_scope,
        from_value=from_portal,
        to_value=to_portal,
    )
    initial_from_digits = str(initial_date_values.get("fromDigits") or "").strip()
    initial_to_digits = str(initial_date_values.get("toDigits") or "").strip()
    initial_from_value = str(initial_date_values.get("fromValue") or "").strip()
    initial_to_value = str(initial_date_values.get("toValue") or "").strip()
    if initial_from_digits == expected_from_digits and initial_to_digits == expected_to_digits:
        _update_automation_run(
            run_id,
            message=f"Date values after fill: From={initial_from_value or '-'} | To={initial_to_value or '-'}",
        )
        return date_scope

    # Prefer strict positional targeting so From/To never share the same input.
    from_ok = await _fill_ledger_date_by_position_dom(date_scope, field_kind="from", value=from_portal)
    if not from_ok:
        from_ok = await _fill_first(
            date_scope,
            [
                "input[name*='from' i][name*='date' i]",
                "input[id*='from' i][id*='date' i]",
                "input[placeholder*='from' i]",
                "input[aria-label*='from' i]",
                "input[formcontrolname*='from' i]",
            ],
            from_portal,
            timeout=4000,
        )
    if not from_ok:
        from_ok = await _fill_ledger_date_input_dom(date_scope, field_kind="from", value=from_portal)
    if not from_ok:
        from_ok = await _fill_ledger_date_input_dom(date_scope, field_kind="from", value=from_date)
    if not from_ok:
        await _log_ledger_runtime_context(run_id, page, stage="From Date Missing")
        debug_path = await _capture_page_debug(run_id, page, "ledger_from_date_not_found")
        raise RuntimeError(f"From Date field not found on GST portal ledger page. Debug saved: {debug_path}")

    # Prefer strict positional targeting so From/To never share the same input.
    to_ok = await _fill_ledger_date_by_position_dom(date_scope, field_kind="to", value=to_portal)
    if not to_ok:
        to_ok = await _fill_first(
            date_scope,
            [
                "input[name*='to' i][name*='date' i]",
                "input[id*='to' i][id*='date' i]",
                "input[placeholder*='to' i]",
                "input[aria-label*='to' i]",
                "input[formcontrolname*='to' i]",
            ],
            to_portal,
            timeout=4000,
        )
    if not to_ok:
        to_ok = await _fill_ledger_date_input_dom(date_scope, field_kind="to", value=to_portal)
    if not to_ok:
        to_ok = await _fill_ledger_date_input_dom(date_scope, field_kind="to", value=to_date)
    if not to_ok:
        await _log_ledger_runtime_context(run_id, page, stage="To Date Missing")
        debug_path = await _capture_page_debug(run_id, page, "ledger_to_date_not_found")
        raise RuntimeError(f"To Date field not found on GST portal ledger page. Debug saved: {debug_path}")

    date_values = await _fill_ledger_date_range_dom(
        date_scope,
        from_value=from_portal,
        to_value=to_portal,
    )
    actual_from = str(date_values.get("fromValue") or "").strip()
    actual_to = str(date_values.get("toValue") or "").strip()
    from_digits = str(date_values.get("fromDigits") or "").strip()
    to_digits = str(date_values.get("toDigits") or "").strip()
    _update_automation_run(
        run_id,
        message=f"Date values after fill: From={actual_from or '-'} | To={actual_to or '-'}",
    )
    if from_digits != expected_from_digits or to_digits != expected_to_digits:
        await _log_ledger_runtime_context(run_id, page, stage="Date Value Mismatch")
        debug_path = await _capture_page_debug(run_id, page, "ledger_date_value_mismatch")
        raise RuntimeError(
            "GST ledger date values did not apply correctly. "
            f"Expected {from_portal} to {to_portal}, got {actual_from or '-'} to {actual_to or '-'}. "
            f"Debug saved: {debug_path}"
        )
    return date_scope


async def _click_ledger_go(run_id: str, page, *, interaction_scope: Any | None = None) -> None:
    target_scope = interaction_scope or page
    _update_automation_run(run_id, status="fetching", progress=76, message="Clicking GO...")
    clicked = await _click_first(
        target_scope,
        [
            "button:visible:has-text('GO')",
            "button:visible:has-text('Go')",
            "button:visible:has-text('Search')",
            "input[type='button'][value*='GO' i]",
            "input[type='submit'][value*='GO' i]",
            "a:visible:has-text('GO')",
        ],
        timeout=5000,
    )
    if not clicked:
        clicked = await _click_visible_control_by_text_dom(
            target_scope,
            ["go", "search", "view"],
            exclude_patterns=["logout", "back"],
        )
    if not clicked and target_scope is not page:
        clicked = await _click_first(
            page,
            [
                "button:visible:has-text('GO')",
                "button:visible:has-text('Go')",
                "button:visible:has-text('Search')",
                "input[type='button'][value*='GO' i]",
                "input[type='submit'][value*='GO' i]",
                "a:visible:has-text('GO')",
            ],
            timeout=5000,
        )
    if not clicked and target_scope is not page:
        clicked = await _click_visible_control_by_text_dom(
            page,
            ["go", "search", "view"],
            exclude_patterns=["logout", "back"],
        )
    if not clicked:
        raise RuntimeError("GO button not found on ledger page.")


async def _wait_for_ledger_results(
    run_id: str,
    page,
    *,
    timeout_seconds: int = 90,
    interaction_scope: Any | None = None,
) -> None:
    target_scope = interaction_scope or page
    _update_automation_run(run_id, status="fetching", progress=82, message="Waiting for ledger table...")
    deadline = time.monotonic() + max(10, timeout_seconds)
    while time.monotonic() < deadline:
        if await _is_access_denied_page(page):
            raise RuntimeError("GST Access Denied")
        try:
            row_count = await target_scope.locator("table tbody tr").count()
            if row_count > 0:
                return
        except Exception:
            pass
        if target_scope is not page:
            try:
                row_count = await page.locator("table tbody tr").count()
                if row_count > 0:
                    return
            except Exception:
                pass
        if await _has_visible_text(page, ["no records", "no data", "no transaction"], timeout=250):
            return
        await asyncio.sleep(1)
    # Non-fatal timeout; we continue and try export/table extraction.
    _update_automation_run(run_id, message="Ledger table wait timed out, trying export anyway.")


async def _is_ledger_page_ready(page, ledger_type: Literal["cash", "credit"]) -> bool:
    if await _is_access_denied_page(page):
        return False
    current_url = (page.url or "").lower()
    if ledger_type == "cash":
        if "payment.gst.gov.in" in current_url and (
            "payment/auth/ledger/detailedledger" in current_url or "payment/auth/ledger/cashledger" in current_url
        ):
            return True
        return await _has_visible_text(
            page,
            ["electronic cash ledger", "save as excel", "date of deposit", "tax period"],
            timeout=600,
        )
    if "returns/auth/ledger/itcledger" in current_url or "returns/auth/ledger/detailedledger" in current_url:
        return True
    return await _has_visible_text(
        page,
        ["electronic credit ledger", "save as excel", "tax period", "transaction type"],
        timeout=600,
    )


async def _open_ledger_page_from_services_menu(run_id: str, page, *, ledger_type: Literal["cash", "credit"]) -> Any | None:
    ledger_label = "Electronic Cash Ledger" if ledger_type == "cash" else "Electronic Credit Ledger"
    ledgers_progress_message = f"Opening Services -> Ledgers -> {ledger_label}..."
    if ledger_type == "credit":
        preferred_href_patterns = ["returns/auth/ledger/itcledger", "returns/auth/ledger/detailedledger", "returns/auth/ledger"]
        fallback_href_patterns = ["payment/auth/ledger/cashledger", "payment/auth/ledger"]
        href_text_patterns = ["electronic credit ledger", "credit ledger", "ledgers", "ledger"]
        exclude_href_patterns = ["payment/auth/ledger/cashledger", "payment/auth/ledger/detailedledger"]
    else:
        preferred_href_patterns = ["payment/auth/ledger/detailedledger", "payment/auth/ledger/cashledger", "payment/auth/ledger"]
        fallback_href_patterns = ["returns/auth/ledger"]
        href_text_patterns = ["electronic cash ledger", "cash ledger", "ledgers", "ledger"]
        exclude_href_patterns = ["returns/auth/ledger/itcledger", "returns/auth/ledger/detailedledger"]
    for attempt in range(1, 5):
        if await _session_expired_on_page(page):
            raise RuntimeError("Session Expired")

        if await _is_access_denied_page(page):
            _update_automation_run(
                run_id,
                message=f"Access denied detected while opening {ledger_label}. Returning to GST home and retrying ({attempt}/4)...",
            )
            try:
                await page.goto(GST_PORTAL_URL, wait_until="domcontentloaded", timeout=120000)
                try:
                    await page.wait_for_load_state("networkidle", timeout=12000)
                except Exception:
                    pass
            except Exception:
                pass
            await asyncio.sleep(1.2)

        _update_automation_run(run_id, message=ledgers_progress_message)
        try:
            await page.evaluate("() => window.scrollTo(0, 0)")
        except Exception:
            pass

        hovered_services = await _hover_first(
            page,
            [
                "a.dropdown-toggle:visible:has-text('Services')",
                "a:visible:has-text('Services')",
                "button:visible:has-text('Services')",
                "a:visible:has-text('SERVICES')",
                "button:visible:has-text('SERVICES')",
            ],
            timeout=5000,
        )
        # GST top-nav behaves like a hover dropdown; avoid unnecessary click toggles first.
        clicked_services = hovered_services
        await asyncio.sleep(0.3)
        if not await _has_visible_text(page, ["registration", "ledgers", "returns", "payments"], timeout=400):
            clicked_services = await _click_first(
                page,
                [
                    "a.dropdown-toggle:visible:has-text('Services')",
                    "a:visible:has-text('Services')",
                    "button:visible:has-text('Services')",
                    "a:visible:has-text('SERVICES')",
                    "button:visible:has-text('SERVICES')",
                ],
                timeout=4500,
            )
        if not clicked_services:
            clicked_services = await _click_visible_control_by_text_dom(page, ["Services", "SERVICES"], exact=True)
        if not clicked_services:
            _update_automation_run(run_id, message=f"Services menu not clickable. Retrying ({attempt}/4)...")
            await asyncio.sleep(1.0)
            continue

        await asyncio.sleep(1.0)
        await _hover_first(
            page,
            [
                "a:visible:has-text('Ledgers')",
                "button:visible:has-text('Ledgers')",
                "li:visible:has-text('Ledgers')",
                "text=/^\\s*Ledgers\\s*$/i",
            ],
            timeout=4500,
        )
        await _hover_visible_control_by_text_dom(
            page,
            ["Ledgers", "LEDGERS"],
            exact=True,
            exclude_patterns=["electronic", "download", "help"],
        )
        existing_pages = [item for item in page.context.pages if not item.is_closed()]
        existing_page_ids = {id(item) for item in existing_pages}
        opened_via_dom = await _open_services_ledgers_link_dom(page)
        clicked_ledgers = opened_via_dom

        # Even if DOM navigation reports success, still force a reliable ledger href click when
        # URL is unchanged (GST menu often keeps Ledgers href under the Services dropdown).
        provisional_url = (page.url or "").lower()
        if "payment.gst.gov.in" not in provisional_url and "returns/auth/ledger" not in provisional_url:
            clicked_ledgers = bool(
                await _click_link_by_href_dom(
                    page,
                    preferred_href_patterns,
                    text_patterns=href_text_patterns,
                    exclude_href_patterns=exclude_href_patterns,
                )
            ) or clicked_ledgers
            if not clicked_ledgers and fallback_href_patterns:
                clicked_ledgers = bool(
                    await _click_link_by_href_dom(
                        page,
                        fallback_href_patterns,
                        text_patterns=href_text_patterns,
                    )
                ) or clicked_ledgers

        if not clicked_ledgers:
            clicked_ledgers = await _click_first(
                page,
                [
                    "a:visible:has-text('Ledgers')",
                    "button:visible:has-text('Ledgers')",
                    "li:visible:has-text('Ledgers')",
                    "text=/^\\s*Ledgers\\s*$/i",
                ],
                timeout=4500,
            )
        if not clicked_ledgers:
            clicked_ledgers = await _click_visible_control_by_text_dom(
                page,
                ["Ledgers", "LEDGERS"],
                exact=True,
                exclude_patterns=["electronic", "download", "help"],
            )
        if not clicked_ledgers:
            _update_automation_run(run_id, message=f"Services -> Ledgers link not clickable. Retrying ({attempt}/4)...")
            await asyncio.sleep(1.2)
            continue
        if opened_via_dom:
            _update_automation_run(run_id, message="Clicked Services -> Ledgers link from GST menu.")
        await asyncio.sleep(2.0)

        active_page = page
        try:
            for _ in range(8):
                pages_now = [item for item in page.context.pages if not item.is_closed()]
                new_pages = [item for item in pages_now if id(item) not in existing_page_ids]
                if new_pages:
                    active_page = new_pages[-1]
                    break
                await asyncio.sleep(0.5)
        except Exception:
            active_page = page
        if active_page is not page:
            _update_automation_run(run_id, message="Ledger opened in new tab. Switching to new tab...")
            try:
                await active_page.bring_to_front()
            except Exception:
                pass

        # On GST home, Ledgers may need one explicit href click after Services -> Ledgers.
        current_url = (active_page.url or "").lower()
        if "payment.gst.gov.in" not in current_url and "returns/auth/ledger" not in current_url:
            clicked_by_href = await _click_link_by_href_dom(
                active_page,
                preferred_href_patterns,
                text_patterns=href_text_patterns,
                exclude_href_patterns=exclude_href_patterns,
            )
            if not clicked_by_href and fallback_href_patterns:
                await _click_link_by_href_dom(
                    active_page,
                    fallback_href_patterns,
                    text_patterns=href_text_patterns,
                )

        try:
            await active_page.wait_for_load_state("domcontentloaded", timeout=20000)
        except Exception:
            pass
        try:
            await active_page.wait_for_load_state("networkidle", timeout=15000)
        except Exception:
            pass
        await asyncio.sleep(5.0)
        await _log_ledger_runtime_context(run_id, active_page, stage=f"{ledger_label} Open Attempt {attempt}")

        if await _is_access_denied_page(active_page):
            _update_automation_run(run_id, message=f"GST opened access denied after {ledger_label} click. Retrying...")
            try:
                await _capture_page_debug(run_id, active_page, f"ledger_access_denied_{ledger_type}_attempt_{attempt}")
            except Exception:
                pass
            continue

        if await _is_ledger_page_ready(active_page, ledger_type):
            return active_page

    return None


async def _open_cash_ledger_page(run_id: str, page):
    _update_automation_run(run_id, status="navigating", progress=56, message="Opening Electronic Cash Ledger...")
    active_page = await _open_ledger_page_from_services_menu(run_id, page, ledger_type="cash")
    if not active_page:
        _update_automation_run(run_id, message="Services menu did not open cash ledger. Trying direct cash ledger URL...")
        opened_direct = await _open_authenticated_gst_url(
            run_id,
            page,
            GST_PORTAL_CASH_LEDGER_DETAIL_URL,
            label="Electronic Cash Ledger",
        )
        if opened_direct:
            current_url = (page.url or "").lower()
            date_scope = await _wait_for_ledger_date_scope(page, timeout_seconds=8)
            if "payment/auth/ledger/detailedledger" in current_url or date_scope:
                active_page = page
        if not active_page:
            debug_path = await _capture_page_debug(run_id, page, "cash_ledger_menu_navigation_failed")
            raise RuntimeError(f"Unable to open Electronic Cash Ledger via Services -> Ledgers. Debug saved: {debug_path}")

    if "payment/auth/ledger/detailedledger" not in (active_page.url or "").lower():
        clicked_cash = await _click_first(
            active_page,
            [
                "a:visible:has-text('Electronic Cash Ledger')",
                "button:visible:has-text('Electronic Cash Ledger')",
                "text=Electronic Cash Ledger",
            ],
            timeout=5000,
        )
        if not clicked_cash:
            clicked_cash = await _click_visible_control_by_text_dom(
                active_page,
                ["Electronic Cash Ledger", "Cash Ledger"],
                exclude_patterns=["credit", "liability"],
            )
        await _click_link_by_href_dom(active_page, ["ledger/detailedledger"], text_patterns=["electronic cash ledger", "cash ledger"])
        try:
            await active_page.wait_for_load_state("domcontentloaded", timeout=15000)
        except Exception:
            pass
        try:
            await active_page.wait_for_load_state("networkidle", timeout=12000)
        except Exception:
            pass
        await asyncio.sleep(2.5)
        if "payment/auth/ledger/detailedledger" not in (active_page.url or "").lower():
            date_scope = await _wait_for_ledger_date_scope(active_page, timeout_seconds=10)
            if not date_scope:
                debug_path = await _capture_page_debug(run_id, active_page, "cash_ledger_detailed_page_not_opened")
                raise RuntimeError(f"Electronic Cash Ledger detailed page not opened. Debug saved: {debug_path}")

    if await _is_access_denied_page(active_page):
        raise RuntimeError("GST Access Denied while opening Electronic Cash Ledger")
    await asyncio.sleep(5.0)
    return active_page


async def _open_credit_ledger_page(run_id: str, page):
    _update_automation_run(run_id, status="navigating", progress=56, message="Opening Electronic Credit Ledger...")
    active_page = await _open_ledger_page_from_services_menu(run_id, page, ledger_type="credit")
    if not active_page:
        # Services -> Ledgers may land on cash ledger; continue with same page and
        # force credit ledger navigation steps below.
        active_page = page

    credit_url_patterns = ["returns/auth/ledger/itcledger", "returns/auth/ledger/detailedledger"]
    credit_detailed_url_patterns = ["returns/auth/ledger/detailedledger"]

    def _matches_any(url_text: str, patterns: list[str]) -> bool:
        lowered = (url_text or "").lower()
        return any(pattern in lowered for pattern in patterns)

    current_url = (active_page.url or "").lower()
    on_credit_ledger_url = _matches_any(current_url, credit_url_patterns)
    on_credit_detailed_url = _matches_any(current_url, credit_detailed_url_patterns)

    if not on_credit_ledger_url:
        # Land on ITC credit-ledger page first, then drill down to detailed report page.
        try:
            await active_page.goto(GST_PORTAL_CREDIT_LEDGER_URL, wait_until="domcontentloaded", timeout=90000)
            try:
                await active_page.wait_for_load_state("networkidle", timeout=12000)
            except Exception:
                pass
            await asyncio.sleep(2.0)
        except Exception:
            pass
        current_url = (active_page.url or "").lower()
        on_credit_ledger_url = _matches_any(current_url, credit_url_patterns)
        on_credit_detailed_url = _matches_any(current_url, credit_detailed_url_patterns)

    if not on_credit_detailed_url:
        if "returns/auth/ledger/itcledger" in current_url:
            _update_automation_run(
                run_id,
                message="Credit ledger summary page opened. Clicking Electronic Credit Ledger detailed link...",
            )

        clicked_credit = await _click_first(
            active_page,
            [
                "ol li a:visible:has-text('Electronic Credit Ledger')",
                "ul li a:visible:has-text('Electronic Credit Ledger')",
                "a:visible:has-text('Electronic Credit Ledger')",
                "button:visible:has-text('Electronic Credit Ledger')",
                "text=Electronic Credit Ledger",
            ],
            timeout=7000,
        )
        if not clicked_credit:
            clicked_credit = await _click_visible_control_by_text_dom(
                active_page,
                ["Electronic Credit Ledger", "Credit Ledger"],
                exclude_patterns=["cash", "liability", "blocked credit balance", "provisional credit balance"],
            )
        clicked_detailed_href = await _click_link_by_href_dom(
            active_page,
            ["returns/auth/ledger/detailedledger", "ledger/detailedledger"],
            text_patterns=["electronic credit ledger", "credit ledger"],
            exclude_href_patterns=["payment/auth/ledger/cashledger", "payment/auth/ledger/detailedledger"],
        )
        if not clicked_detailed_href:
            clicked_detailed_href = await _click_link_by_href_dom(
                active_page,
                ["returns/auth/ledger/detailedledger", "ledger/detailedledger"],
                exclude_href_patterns=["payment/auth/ledger/cashledger", "payment/auth/ledger/detailedledger"],
            )
        if not clicked_credit and not clicked_detailed_href:
            _update_automation_run(run_id, message="Detailed credit ledger link not clickable. Trying direct detailed URL...")
        try:
            await active_page.wait_for_load_state("domcontentloaded", timeout=15000)
        except Exception:
            pass
        try:
            await active_page.wait_for_load_state("networkidle", timeout=12000)
        except Exception:
            pass
        await asyncio.sleep(2.5)
        current_url = (active_page.url or "").lower()
        on_credit_detailed_url = _matches_any(current_url, credit_detailed_url_patterns)

    if not on_credit_detailed_url:
        try:
            await active_page.goto(GST_PORTAL_CREDIT_LEDGER_DETAIL_URL, wait_until="domcontentloaded", timeout=90000)
            try:
                await active_page.wait_for_load_state("networkidle", timeout=12000)
            except Exception:
                pass
            await asyncio.sleep(2.0)
        except Exception:
            pass
        current_url = (active_page.url or "").lower()
        on_credit_detailed_url = _matches_any(current_url, credit_detailed_url_patterns)

    # Some GST deployments may keep summary URL while rendering detailed widget.
    # Accept only if date inputs are detectable.
    if not on_credit_detailed_url:
        resolved_scope = await _wait_for_ledger_date_scope(active_page, timeout_seconds=8)
        if resolved_scope:
            on_credit_detailed_url = True

    if not on_credit_detailed_url:
        debug_path = await _capture_page_debug(run_id, active_page, "credit_ledger_detailed_page_not_opened")
        current_url = (active_page.url or "").strip()
        raise RuntimeError(
            f"Electronic Credit Ledger detailed page not opened. Current URL: {current_url}. Debug saved: {debug_path}"
        )

    if await _is_access_denied_page(active_page):
        raise RuntimeError("GST Access Denied while opening Electronic Credit Ledger")
    if not on_credit_detailed_url:
        debug_path = await _capture_page_debug(run_id, active_page, "credit_ledger_wrong_page_opened")
        current_url = (active_page.url or "").strip()
        raise RuntimeError(
            f"Electronic Credit Ledger page not detected after navigation. Current URL: {current_url}. Debug saved: {debug_path}"
        )
    await asyncio.sleep(5.0)
    return active_page


async def _download_ledger_excel(
    run_id: str,
    page,
    payload: GstLedgerAutomationRequest,
    *,
    interaction_scope: Any | None = None,
) -> Path:
    target_scope = interaction_scope or page
    _update_automation_run(run_id, status="downloading", progress=88, message="Clicking SAVE AS EXCEL...")
    download = None
    save_selectors = [
        "button:visible:has-text('SAVE AS EXCEL')",
        "button:visible:has-text('Save As Excel')",
        "a:visible:has-text('SAVE AS EXCEL')",
        "a:visible:has-text('Save As Excel')",
        "input[type='button'][value*='EXCEL' i]",
        "input[type='submit'][value*='EXCEL' i]",
        "text=SAVE AS EXCEL",
        "text=Save As Excel",
    ]
    await _wait_for_any_visible(target_scope, save_selectors, timeout=5000)
    if target_scope is not page:
        await _wait_for_any_visible(page, save_selectors, timeout=2500)
    async with page.expect_download(timeout=120000) as download_info:
        clicked = await _click_first(
            target_scope,
            save_selectors,
            timeout=10000,
        )
        if not clicked:
            clicked = await _click_visible_control_by_text_dom(
                target_scope,
                ["save as excel", "download excel", "excel"],
                exclude_patterns=["json", "pdf"],
            )
        if not clicked:
            clicked = await _click_save_excel_dom(target_scope)
        if not clicked and target_scope is not page:
            clicked = await _click_first(
                page,
                save_selectors,
                timeout=8000,
            )
        if not clicked and target_scope is not page:
            clicked = await _click_visible_control_by_text_dom(
                page,
                ["save as excel", "download excel", "excel"],
                exclude_patterns=["json", "pdf"],
            )
        if not clicked and target_scope is not page:
            clicked = await _click_save_excel_dom(page)
        if not clicked:
            await _log_ledger_runtime_context(run_id, page, stage="Save As Excel Missing")
            debug_path = await _capture_page_debug(run_id, page, "ledger_save_as_excel_not_found")
            raise RuntimeError(f"SAVE AS EXCEL button not found. Debug saved: {debug_path}")
    download = await download_info.value

    download_dir = _ledger_download_dir(payload, run_id)
    download_dir.mkdir(parents=True, exist_ok=True)
    suggested = (download.suggested_filename or "").strip() or f"electronic_{payload.ledger_type}_ledger.xlsx"
    suffix = Path(suggested).suffix or ".xlsx"
    base_name = Path(suggested).stem or f"electronic_{payload.ledger_type}_ledger"
    target = download_dir / f"{_safe_path_segment(base_name)}{suffix}"
    counter = 1
    while target.exists():
        counter += 1
        target = download_dir / f"{_safe_path_segment(base_name)}_{counter}{suffix}"
    await download.save_as(str(target))

    _append_download_record(
        run_id,
        quarter="-",
        month="-",
        return_type=f"LEDGER_{payload.ledger_type.upper()}",
        file_format="EXCEL",
        status="downloaded",
        file_path=str(target),
        file_name=target.name,
        message="Ledger Excel downloaded.",
    )
    _update_automation_run(run_id, message=f"File Saved: {target.name}")
    return target


async def _run_gst_ledger_automation_async(run_id: str, payload: GstLedgerAutomationRequest) -> None:
    browser = None
    try:
        try:
            from playwright.async_api import async_playwright
        except Exception as exc:
            raise RuntimeError("Playwright not installed. Install Python package 'playwright' and browser binaries.") from exc

        _update_automation_run(run_id, status="opening", progress=10, message="Opening GST Portal...")
        async with async_playwright() as playwright:
            browser = await playwright.chromium.launch(
                headless=False,
                slow_mo=150,
                args=["--start-maximized", "--disable-blink-features=AutomationControlled"],
            )
            context = await browser.new_context(
                accept_downloads=True,
                viewport=None,
                locale="en-IN",
                timezone_id="Asia/Kolkata",
            )
            page = await context.new_page()
            await page.bring_to_front()
            await _open_gst_login_page(run_id, page)
            login_form_visible = await _login_form_visible(page, timeout=15000)
            if not login_form_visible:
                debug_path = await _capture_page_debug(run_id, page, "ledger_login_form_not_found")
                raise RuntimeError(f"GST Portal username field not found. Debug saved: {debug_path}")

            _update_automation_run(run_id, status="login", progress=25, message="Filling Username...")
            _update_automation_run(run_id, message="Filling Password...")
            username_ok, password_ok = await _fill_login_credentials_fast(page, payload.username, payload.password)

            if not username_ok:
                raise RuntimeError("GST Portal username field not found.")
            if not password_ok:
                raise RuntimeError("GST Portal password field not found.")

            _update_automation_run(run_id, message="Login details auto-filled. Enter CAPTCHA and click LOGIN manually.")
            await _wait_for_manual_captcha_and_submit(run_id, page, allow_auto_login_click=False)
            await _wait_for_login_result(run_id, page)

            _update_automation_run(run_id, status="logged_in", progress=50, message="Login Successful...")
            _update_automation_run(run_id, message="Dashboard detected. Stabilizing session before opening Ledgers...")
            await asyncio.sleep(5.0)
            if payload.ledger_type == "cash":
                _update_automation_run(run_id, message="Applying ledger workflow: Electronic Cash Ledger")
                page = await _open_cash_ledger_page(run_id, page)
            else:
                _update_automation_run(run_id, message="Applying ledger workflow: Electronic Credit Ledger")
                page = await _open_credit_ledger_page(run_id, page)

            await _log_ledger_runtime_context(run_id, page, stage="Before Date Field Detection")
            interaction_scope = await _fill_ledger_date_filters(
                run_id,
                page,
                from_date=payload.from_date,
                to_date=payload.to_date,
            )
            _update_automation_run(run_id, message="Waiting for GST ledger filters to settle...")
            await asyncio.sleep(3.0)
            await _click_ledger_go(run_id, page, interaction_scope=interaction_scope)
            await _wait_for_ledger_results(run_id, page, interaction_scope=interaction_scope)

            _update_automation_run(run_id, message="Waiting before SAVE AS EXCEL click...")
            await asyncio.sleep(3.0)
            excel_path = await _download_ledger_excel(run_id, page, payload, interaction_scope=interaction_scope)
            columns, rows = _parse_ledger_excel_file(excel_path)
            if not rows:
                dom_columns, dom_rows = await _extract_ledger_table_from_dom(page, interaction_scope=interaction_scope)
                if dom_rows:
                    columns, rows = dom_columns, dom_rows
            if not columns and rows:
                columns = list(rows[0].keys())

            data_path = _persist_ledger_data(run_id, columns, rows)
            _set_ledger_run_result(
                run_id,
                excel_path=str(excel_path),
                data_path=data_path,
                row_count=len(rows),
            )

            _update_automation_run(run_id, status="completed", progress=100, message="Ledger automation completed.")
            await context.close()
            await browser.close()
    except Exception as exc:
        message = (str(exc) or exc.__class__.__name__).strip() or "Ledger automation failed."
        lowered = message.lower()
        if "invalid gst credentials" in lowered or ("invalid" in lowered and ("username" in lowered or "password" in lowered)):
            normalized = "Invalid Username/Password"
        elif "captcha" in lowered and ("failed" in lowered or "invalid" in lowered):
            normalized = "CAPTCHA Failed"
        elif "session" in lowered and "expired" in lowered:
            normalized = "GST Session Expired"
        elif "access denied" in lowered:
            normalized = "GST Access Denied"
        elif "save as excel button not found" in lowered:
            normalized = "SAVE AS EXCEL button not found."
        elif "go button not found" in lowered:
            normalized = "GO button not found."
        else:
            normalized = message
        _update_automation_run(run_id, status="failed", progress=100, message=normalized, error=normalized)
        try:
            if browser:
                await browser.close()
        except Exception:
            pass


def _run_gst_ledger_automation(run_id: str, payload: GstLedgerAutomationRequest) -> None:
    if hasattr(asyncio, "ProactorEventLoop"):
        loop = asyncio.ProactorEventLoop()
        try:
            asyncio.set_event_loop(loop)
            loop.run_until_complete(_run_gst_ledger_automation_async(run_id, payload))
        finally:
            try:
                loop.run_until_complete(loop.shutdown_asyncgens())
            except Exception:
                pass
            asyncio.set_event_loop(None)
            loop.close()
        return
    asyncio.run(_run_gst_ledger_automation_async(run_id, payload))


def _download_dir(payload: GstAutomationFetchRequest, quarter: str, month: str, return_type: str) -> Path:
    return (
        _repo_root()
        / "GSTDownloads"
        / _safe_path_segment(payload.company_name)
        / _safe_path_segment(_format_financial_year(payload.financial_year))
        / _safe_path_segment(quarter)
        / _safe_path_segment(month)
        / _safe_path_segment(return_type)
    )


def _gstr3b_download_dir(payload: GstAutomationFetchRequest, month: str) -> Path:
    return (
        _repo_root()
        / "GSTDownloads"
        / _safe_path_segment(payload.company_name)
        / _safe_path_segment(_format_financial_year(payload.financial_year))
        / "GSTR3B"
        / _safe_path_segment(month)
    )


def _resolve_download_file(file_path: str) -> Path:
    downloads_root = (_repo_root() / "GSTDownloads").resolve()
    target = Path(file_path).resolve()
    try:
        target.relative_to(downloads_root)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid download file path.") from exc
    if not target.exists() or not target.is_file():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Downloaded file not found.")
    return target


def _return_types_to_fetch(return_type: str) -> list[str]:
    if return_type == "ALL":
        return list(ALL_GSTR_RETURN_TYPES)
    return [return_type]


def _return_type_labels(return_type: str) -> list[str]:
    labels = {
        "GSTR1": ["GSTR-1/IFF/GSTR-1A", "GSTR-1/IFF", "GSTR1", "GSTR-1", "GSTR1/IFF/GSTR1A", "FORM GSTR-1", "Details of outward supplies"],
        "GSTR2A": ["GSTR2A", "GSTR-2A", "FORM GSTR-2A", "Auto-drafted details"],
        "GSTR2B": ["GSTR2B", "GSTR-2B", "FORM GSTR-2B", "Auto-drafted ITC Statement"],
        "GSTR3B": ["GSTR3B", "GSTR-3B", "FORM GSTR-3B", "Monthly Return"],
    }
    return labels.get(return_type, [return_type])


def _return_type_result_tokens(return_type: str) -> list[str]:
    tokens = _return_type_labels(return_type)
    extras = {
        "GSTR1": ["gstr 1", "gstr-1/iff", "gstr-1/iff/gstr-1a", "gstr1/iff/gstr1a", "gstr-1a", "iff"],
        "GSTR2A": ["gstr 2a", "gstr-2a"],
        "GSTR2B": ["gstr 2b", "gstr-2b"],
        "GSTR3B": ["gstr 3b", "gstr-3b"],
    }
    for item in extras.get(return_type, []):
        if item not in tokens:
            tokens.append(item)
    return tokens


def _file_extension_for_format(file_format: str) -> str:
    token = (file_format or "").strip().upper()
    if token == "EXCEL":
        return ".xlsx"
    if token == "JSON":
        return ".json"
    if token == "ZIP":
        return ".zip"
    return ".pdf"


async def _session_expired_on_page(page) -> bool:
    lowered_url = page.url.lower()
    if "services/login" in lowered_url:
        return True
    return await _has_visible_text(
        page,
        [
            "session expired",
            "login again",
            "user id",
            "password",
            "enter captcha",
            "invalid session",
        ],
        timeout=300,
    )


async def _is_access_denied_page(page) -> bool:
    lowered_url = (page.url or "").lower()
    if "error/accessdenied" in lowered_url:
        return True
    return await _has_visible_text(
        page,
        [
            "access denied",
            "don't have permission to access the requested page",
            "click here to login",
        ],
        timeout=400,
    )


def _is_gst_welcome_url(url: str | None) -> bool:
    return GST_PORTAL_WELCOME_URL_FRAGMENT in (url or "").lower()


async def _open_authenticated_gst_url(
    run_id: str,
    page,
    url: str,
    *,
    label: str,
    networkidle_timeout: int = 15000,
) -> bool:
    _update_automation_run(run_id, message=f"Opening {label} directly...")
    try:
        await page.goto(url, wait_until="domcontentloaded", timeout=120000)
    except Exception as exc:
        _update_automation_run(run_id, message=f"Direct {label} navigation failed: {exc.__class__.__name__}")
        return False
    try:
        await page.wait_for_load_state("networkidle", timeout=networkidle_timeout)
    except Exception:
        pass
    await asyncio.sleep(1.5)
    if await _session_expired_on_page(page):
        _update_automation_run(run_id, message=f"Session expired after opening {label}.")
        return False
    if await _is_access_denied_page(page):
        _update_automation_run(run_id, message=f"Access denied after direct {label} navigation.")
        return False
    return True


async def _advance_from_gst_welcome_page(
    run_id: str,
    page,
    *,
    preferred_url: str | None = None,
    label: str = "GST dashboard",
) -> bool:
    if not _is_gst_welcome_url(page.url):
        return True

    _update_automation_run(run_id, message="GST welcome page detected. Continuing to authenticated page...")
    clicked_dashboard = await _click_link_by_text_or_href_dom(
        page,
        ["Dashboard", "Continue to Dashboard", "Return Dashboard", "Returns Dashboard", "Services"],
        ["services/auth/dashboard", "returns/auth/dashboard", "returns/auth/efiledreturns"],
    )
    if not clicked_dashboard:
        clicked_dashboard = await _click_visible_text_with_mouse(
            page,
            ["Dashboard", "Continue to Dashboard", "Return Dashboard", "Returns Dashboard", "Services"],
            exact=False,
            top_band_only=False,
        )
    if clicked_dashboard:
        try:
            await page.wait_for_load_state("domcontentloaded", timeout=15000)
        except Exception:
            pass
        try:
            await page.wait_for_load_state("networkidle", timeout=12000)
        except Exception:
            pass
        await asyncio.sleep(1.5)
        if not _is_gst_welcome_url(page.url) and not await _is_access_denied_page(page):
            return True

    if preferred_url and await _open_authenticated_gst_url(run_id, page, preferred_url, label=label):
        return True

    return await _open_authenticated_gst_url(
        run_id,
        page,
        GST_PORTAL_SERVICES_DASHBOARD_URL,
        label="GST services dashboard",
    )


async def _is_authenticated_gst_home(page) -> bool:
    try:
        current_url = (page.url or "").lower().rstrip("/")
        if current_url not in {"https://www.gst.gov.in", "https://www.gst.gov.in/"}:
            return False
        return bool(
            await page.evaluate(
                """() => {
                    const normalize = (value) => (value || '').toString().replace(/\\s+/g, ' ').trim().toLowerCase();
                    const isVisible = (node) => !!(node && (node.offsetWidth || node.offsetHeight || node.getClientRects().length));
                    const body = normalize(document.body?.innerText || '');
                    const visibleLinks = Array.from(document.querySelectorAll('a, button, [role=button]'))
                        .filter(isVisible)
                        .map((node) => normalize(node.innerText || node.textContent || node.getAttribute('aria-label') || node.getAttribute('title') || ''));
                    const hasDashboard = visibleLinks.some((text) => text === 'dashboard' || text.startsWith('dashboard '));
                    const hasServices = visibleLinks.some((text) => text === 'services' || text.startsWith('services '));
                    const hasPublicLogin = body.includes('register login') || visibleLinks.some((text) => text === 'login' || text === 'register');
                    return hasDashboard && hasServices && !hasPublicLogin;
                }"""
            )
        )
    except Exception:
        return False


async def _is_offline_download_page(page) -> bool:
    try:
        if "returns/auth/gstr/offlinedownload" in (page.url or "").lower():
            return True
    except Exception:
        pass
    return await _has_visible_text(
        page,
        [
            "offline download",
            "download details",
            "download json",
            "download excel",
            "download pdf",
        ],
        timeout=400,
    )


async def _detect_return_type_on_page(page) -> str | None:
    try:
        detected = await page.evaluate(
            """() => {
                const normalize = (value) => (value || '').toString().replace(/\\s+/g, ' ').trim().toLowerCase();
                const body = normalize(document.body?.innerText || '');
                if (body.includes('gstr-1') || body.includes('gstr1') || body.includes('outward supplies')) return 'GSTR1';
                if (body.includes('gstr-2a') || body.includes('gstr2a') || body.includes('auto-drafted details')) return 'GSTR2A';
                if (body.includes('gstr-2b') || body.includes('gstr2b') || body.includes('auto-drafted itc')) return 'GSTR2B';
                if (body.includes('gstr-3b') || body.includes('gstr3b') || body.includes('monthly return')) return 'GSTR3B';
                return null;
            }"""
        )
        if detected in {"GSTR1", "GSTR2A", "GSTR2B", "GSTR3B"}:
            return str(detected)
    except Exception:
        pass
    return None


async def _detect_available_return_types(page) -> list[str]:
    try:
        detected = await page.evaluate(
            """() => {
                const normalize = (value) => (value || '').toString().replace(/\\s+/g, ' ').trim().toLowerCase();
                const isVisible = (node) => !!(node && (node.offsetWidth || node.offsetHeight || node.getClientRects().length));
                const cards = Array.from(document.querySelectorAll('tr, li, section, article, div')).filter((node) => isVisible(node));
                const hasCard = (tokens) => cards.some((card) => {
                    const text = normalize(card.innerText || card.textContent || '');
                    if (!text) return false;
                    if (!tokens.some((token) => token && text.includes(token))) return false;
                    return ['view', 'download', 'generate', 'return', 'filed'].some((action) => text.includes(action));
                });
                const result = [];
                if (hasCard(['gstr1', 'gstr-1', 'form gstr-1', 'outward supplies'])) result.push('GSTR1');
                if (hasCard(['gstr2a', 'gstr-2a', 'form gstr-2a', 'auto-drafted details'])) result.push('GSTR2A');
                if (hasCard(['gstr2b', 'gstr-2b', 'form gstr-2b', 'auto-drafted itc statement'])) result.push('GSTR2B');
                if (hasCard(['gstr3b', 'gstr-3b', 'form gstr-3b', 'monthly return'])) result.push('GSTR3B');
                return result;
            }"""
        )
        if isinstance(detected, list):
            return [str(item) for item in detected if str(item) in {"GSTR1", "GSTR2A", "GSTR2B", "GSTR3B"}]
    except Exception:
        pass
    return []


async def _wait_for_returns_cards(run_id: str, page, timeout_ms: int = 25000) -> list[str]:
    _update_automation_run(run_id, message="Searching Returns...")
    deadline = time.monotonic() + (timeout_ms / 1000.0)
    last_detected: list[str] = []
    while time.monotonic() < deadline:
        if await _session_expired_on_page(page):
            raise RuntimeError("Session Expired")
        if await _is_offline_download_page(page):
            _update_automation_run(run_id, message="Offline download page detected after Search.")
            return []
        last_detected = await _detect_available_return_types(page)
        if last_detected:
            return last_detected
        try:
            await page.wait_for_load_state("networkidle", timeout=2000)
        except Exception:
            pass
        await asyncio.sleep(0.5)

    debug_path = await _capture_page_debug(run_id, page, "returns_cards_not_loaded")
    _update_automation_run(run_id, message=f"Returns card debug saved: {debug_path}")
    return last_detected


async def _click_selector_open_popup(page, selector: str, timeout: int = 5000):
    popup_page = None
    try:
        async with page.expect_popup(timeout=1500) as popup_info:
            await page.locator(selector).first.click(timeout=timeout)
        popup_page = await popup_info.value
        try:
            await popup_page.wait_for_load_state("domcontentloaded", timeout=7000)
        except Exception:
            pass
        return True, popup_page
    except Exception:
        pass
    try:
        await page.locator(selector).first.click(timeout=timeout)
        return True, None
    except Exception:
        return False, None


async def _wait_for_saved_file(target: Path, timeout_ms: int = 30000) -> bool:
    deadline = time.monotonic() + (timeout_ms / 1000.0)
    while time.monotonic() < deadline:
        try:
            if target.exists() and target.is_file() and target.stat().st_size > 0:
                return True
        except Exception:
            pass
        await asyncio.sleep(0.4)
    return False


async def _click_download_menu_option(page, file_format: str, timeout: int = 5000) -> bool:
    tokens = _download_format_selector_tokens(file_format)
    selectors: list[str] = []
    for token in tokens:
        escaped = _escape_selector_text(token)
        selectors.extend(
            [
                f"button:visible:has-text('{token}')",
                f"a:visible:has-text('{token}')",
                f"li:visible:has-text('{token}')",
                f"div[role='menuitem']:visible:has-text('{token}')",
                f"div[role='option']:visible:has-text('{token}')",
                f"span:visible:has-text('{token}')",
                f"input[type='button'][value*='{escaped}' i]",
                f"input[type='submit'][value*='{escaped}' i]",
                f"text=/{re.escape(token)}/i",
            ]
        )
    return await _click_first(page, selectors, timeout=timeout)


async def _open_return_card_view(
    run_id: str,
    page,
    return_type: str,
    return_labels: list[str],
    *,
    prefer_download: bool = False,
):
    _update_automation_run(run_id, message=f"Opening {return_type} Card...")
    card_blocks = ("tr", "li", "section", "article", "div")
    view_tokens = ("View", "VIEW", "View Details", "VIEW DETAILS")
    download_tokens = ("Download", "DOWNLOAD", "Downloads", "DOWNLOADS", "Generate", "GENERATE", "Export", "EXPORT")

    if prefer_download:
        direct_download_actions = [
            "download",
            "downloads",
            "download json",
            "generate",
            "generate json",
            "generate json file to download",
            "prepare offline",
            "offline",
            "export",
        ]
        try:
            async with page.expect_popup(timeout=1200) as popup_info:
                download_clicked = await _click_card_action_dom(page, return_labels, direct_download_actions)
            popup_page = await popup_info.value
            try:
                await popup_page.wait_for_load_state("domcontentloaded", timeout=7000)
            except Exception:
                pass
            if download_clicked:
                return popup_page, popup_page
        except Exception:
            download_clicked = await _click_card_action_dom(page, return_labels, direct_download_actions)
            if download_clicked:
                try:
                    await page.wait_for_load_state("domcontentloaded", timeout=7000)
                except Exception:
                    pass
                return page, None

        for label in return_labels:
            escaped_label = _escape_selector_text(label)
            for block in card_blocks:
                for token in download_tokens:
                    selector = f"{block}:has-text(\"{escaped_label}\") button:visible:has-text(\"{token}\")"
                    clicked, maybe_popup = await _click_selector_open_popup(page, selector, timeout=3500)
                    if clicked:
                        return (maybe_popup or page), maybe_popup
                    selector = f"{block}:has-text(\"{escaped_label}\") a:visible:has-text(\"{token}\")"
                    clicked, maybe_popup = await _click_selector_open_popup(page, selector, timeout=3500)
                    if clicked:
                        return (maybe_popup or page), maybe_popup
                    selector = (
                        f"{block}:has-text(\"{escaped_label}\") "
                        f"input[type='button'][value*='{_escape_selector_text(token)}' i]"
                    )
                    clicked, maybe_popup = await _click_selector_open_popup(page, selector, timeout=3500)
                    if clicked:
                        return (maybe_popup or page), maybe_popup
                    selector = (
                        f"{block}:has-text(\"{escaped_label}\") "
                        f"input[type='submit'][value*='{_escape_selector_text(token)}' i]"
                    )
                    clicked, maybe_popup = await _click_selector_open_popup(page, selector, timeout=3500)
                    if clicked:
                        return (maybe_popup or page), maybe_popup

        try:
            async with page.expect_popup(timeout=1500) as popup_info:
                download_clicked = await _click_card_action_dom(page, return_labels, ["download", "downloads", "generate", "export"])
            popup_page = await popup_info.value
            try:
                await popup_page.wait_for_load_state("domcontentloaded", timeout=7000)
            except Exception:
                pass
            if download_clicked:
                return popup_page, popup_page
        except Exception:
            download_clicked = await _click_card_action_dom(page, return_labels, ["download", "downloads", "generate", "export"])
            if download_clicked:
                return page, None

    for label in return_labels:
        escaped_label = _escape_selector_text(label)
        for block in card_blocks:
            for token in view_tokens:
                selector = f"{block}:has-text(\"{escaped_label}\") button:visible:has-text(\"{token}\")"
                clicked, maybe_popup = await _click_selector_open_popup(page, selector, timeout=3500)
                if clicked:
                    return (maybe_popup or page), maybe_popup
                selector = f"{block}:has-text(\"{escaped_label}\") a:visible:has-text(\"{token}\")"
                clicked, maybe_popup = await _click_selector_open_popup(page, selector, timeout=3500)
                if clicked:
                    return (maybe_popup or page), maybe_popup

    try:
        async with page.expect_popup(timeout=1500) as popup_info:
            view_clicked = await _click_card_action_dom(page, return_labels, ["view", "view details"])
        popup_page = await popup_info.value
        try:
            await popup_page.wait_for_load_state("domcontentloaded", timeout=7000)
        except Exception:
            pass
        return popup_page, popup_page
    except Exception:
        view_clicked = await _click_card_action_dom(page, return_labels, ["view", "view details"])
        if view_clicked:
            return page, None

    clicked_label = False
    popup_page = None
    for label in return_labels:
        label_selectors = [
            f"text={label}",
            f"a:has-text('{label}')",
            f"button:has-text('{label}')",
            f"div:has-text('{label}')",
        ]
        for selector in label_selectors:
            clicked, maybe_popup = await _click_selector_open_popup(page, selector, timeout=3500)
            if clicked:
                clicked_label = True
                popup_page = maybe_popup
                break
        if clicked_label:
            break

    if not clicked_label:
        clicked_label = await _click_link_by_text_or_href_dom(
            page,
            return_labels,
            [return_type.lower(), return_type.replace("GSTR", "gstr").lower()],
        )

    if clicked_label and popup_page is None:
        try:
            async with page.expect_popup(timeout=1200) as popup_info:
                await _click_card_action_dom(page, return_labels, ["view", "view details"])
            popup_page = await popup_info.value
        except Exception:
            await _click_card_action_dom(page, return_labels, ["view", "view details"])
    if popup_page is not None:
        try:
            await popup_page.wait_for_load_state("domcontentloaded", timeout=7000)
        except Exception:
            pass
        return popup_page, popup_page
    return (page if clicked_label else None), None


async def _attempt_download_from_selector(page, selector: str, file_format: str, timeout: int = 30000):
    # Attempt direct download from current page.
    try:
        async with page.expect_download(timeout=timeout) as download_info:
            await page.locator(selector).first.click(timeout=5000)
        download = await download_info.value
        return download, None, ""
    except Exception:
        pass

    clicked, popup_page = await _click_selector_open_popup(page, selector, timeout=5000)
    if not clicked:
        return None, None, "Download button not found"
    if popup_page is None:
        return None, None, "File generation failed"

    # Some GST flows trigger download immediately when popup opens.
    try:
        download = await popup_page.wait_for_event("download", timeout=10000)
        return download, popup_page, ""
    except Exception:
        pass

    # Fallback: choose format from popup download controls.
    try:
        async with popup_page.expect_download(timeout=timeout) as download_info:
            if not await _click_download_menu_option(popup_page, file_format, timeout=4000):
                await _click_first(
                    popup_page,
                    [
                        "button:visible:has-text('Download')",
                        "button:visible:has-text('DOWNLOAD')",
                        "a:visible:has-text('Download')",
                        "a:visible:has-text('DOWNLOAD')",
                    ],
                    timeout=3000,
                )
                await _click_download_menu_option(popup_page, file_format, timeout=3000)
        download = await download_info.value
        return download, popup_page, ""
    except Exception:
        return None, popup_page, "Popup blocked"


async def _click_first(page, selectors: list[str], timeout: int = 3000) -> bool:
    for selector in selectors:
        try:
            locator = page.locator(selector).first
            await locator.wait_for(state="visible", timeout=timeout)
            await locator.click(timeout=timeout)
            return True
        except Exception:
            continue
    return False


async def _hover_first(page, selectors: list[str], timeout: int = 3000) -> bool:
    for selector in selectors:
        try:
            locator = page.locator(selector).first
            await locator.wait_for(state="visible", timeout=timeout)
            await locator.hover(timeout=timeout)
            return True
        except Exception:
            continue
    return False


async def _click_link_by_text_or_href_dom(page, text_patterns: list[str], href_patterns: list[str]) -> bool:
    try:
        return bool(
            await page.evaluate(
                """([textPatterns, hrefPatterns]) => {
                    const normalize = (value) => (value || '').toString().replace(/\\s+/g, ' ').trim().toLowerCase();
                    const textNeedles = textPatterns.map(normalize);
                    const hrefNeedles = hrefPatterns.map(normalize);
                    const nodes = Array.from(document.querySelectorAll('a, button, input[type=button], input[type=submit]'));
                    const target = nodes.find((node) => {
                        const text = normalize(node.innerText || node.textContent || node.value);
                        const href = normalize(node.href || node.getAttribute('href') || '');
                        return textNeedles.some((needle) => needle && text.includes(needle)) ||
                            hrefNeedles.some((needle) => needle && href.includes(needle));
                    });
                    if (!target) return false;
                    target.scrollIntoView({ block: 'center', inline: 'center' });
                    target.click();
                    return true;
                }""",
                [text_patterns, href_patterns],
            )
        )
    except Exception:
        return False


async def _click_link_by_href_dom(
    page,
    href_patterns: list[str],
    *,
    text_patterns: list[str] | None = None,
    exclude_href_patterns: list[str] | None = None,
) -> bool:
    try:
        return bool(
            await page.evaluate(
                """([hrefPatterns, textPatterns, excludeHrefPatterns]) => {
                    const normalize = (value) => (value || '').toString().replace(/\\s+/g, ' ').trim().toLowerCase();
                    const hrefNeedles = (hrefPatterns || []).map(normalize).filter(Boolean);
                    const textNeedles = (textPatterns || []).map(normalize).filter(Boolean);
                    const excludeHrefNeedles = (excludeHrefPatterns || []).map(normalize).filter(Boolean);
                    const isVisible = (item) => !!(item && (item.offsetWidth || item.offsetHeight || item.getClientRects().length));
                    const nodes = Array.from(document.querySelectorAll('a, button, input[type=button], input[type=submit]'));
                    const target = nodes.find((node) => {
                        if (!isVisible(node)) return false;
                        const href = normalize(node.href || node.getAttribute('href') || '');
                        const text = normalize(node.innerText || node.textContent || node.value || '');
                        if (!hrefNeedles.some((needle) => href.includes(needle))) return false;
                        if (excludeHrefNeedles.some((needle) => href.includes(needle))) return false;
                        if (textNeedles.length && !textNeedles.some((needle) => text.includes(needle))) return false;
                        return true;
                    });
                    if (!target) return false;
                    target.scrollIntoView({ block: 'center', inline: 'center' });
                    try { target.focus(); } catch (e) {}
                    target.click();
                    return true;
                }""",
                [href_patterns, text_patterns or [], exclude_href_patterns or []],
            )
        )
    except Exception:
        return False


async def _click_visible_control_by_text_dom(
    page,
    text_patterns: list[str],
    *,
    exact: bool = False,
    href_patterns: list[str] | None = None,
    exclude_patterns: list[str] | None = None,
) -> bool:
    try:
        return bool(
            await page.evaluate(
                """([textPatterns, exact, hrefPatterns, excludePatterns]) => {
                    const normalize = (value) => (value || '').toString().replace(/\\s+/g, ' ').trim().toLowerCase();
                    const textNeedles = (textPatterns || []).map(normalize).filter(Boolean);
                    const hrefNeedles = (hrefPatterns || []).map(normalize).filter(Boolean);
                    const excludeNeedles = (excludePatterns || []).map(normalize).filter(Boolean);
                    const isVisible = (item) => !!(item && (item.offsetWidth || item.offsetHeight || item.getClientRects().length));
                    const nodes = Array.from(document.querySelectorAll('a, button, input[type=button], input[type=submit], [role=button], [role=menuitem], li, span, div'));
                    const target = nodes.find((node) => {
                        if (!isVisible(node)) return false;
                        const text = normalize(node.innerText || node.textContent || node.value || node.getAttribute('aria-label') || node.getAttribute('title') || '');
                        const href = normalize(node.href || node.getAttribute('href') || '');
                        if (excludeNeedles.some((needle) => text.includes(needle) || href.includes(needle))) return false;
                        const textOk = exact
                            ? textNeedles.some((needle) => text === needle)
                            : textNeedles.some((needle) => text.includes(needle));
                        const hrefOk = hrefNeedles.some((needle) => href.includes(needle));
                        return textOk || hrefOk;
                    });
                    if (!target) return false;
                    const clickable = target.closest('a, button, input[type=button], input[type=submit], [role=button], [role=menuitem], li') || target;
                    clickable.scrollIntoView({ block: 'center', inline: 'center' });
                    try { clickable.focus(); } catch (e) {}
                    clickable.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, cancelable: true, view: window }));
                    clickable.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true, cancelable: true, view: window }));
                    clickable.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, view: window }));
                    clickable.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, view: window }));
                    clickable.click();
                    return true;
                }""",
                [text_patterns, exact, href_patterns or [], exclude_patterns or []],
            )
        )
    except Exception:
        return False


async def _click_save_excel_dom(scope) -> bool:
    try:
        return bool(
            await scope.evaluate(
                """() => {
                    const normalize = (value) => (value || '').toString().replace(/\\s+/g, ' ').trim().toLowerCase();
                    const isVisible = (item) => !!(item && (item.offsetWidth || item.offsetHeight || item.getClientRects().length));
                    const validHref = (href) => {
                        const h = normalize(href);
                        return !!h && h !== '#' && !h.startsWith('javascript:');
                    };
                    const controls = Array.from(
                        document.querySelectorAll('a, button, input[type=button], input[type=submit], [role=button], [role=menuitem]')
                    ).filter((node) => {
                        if (!isVisible(node) || node.disabled) return false;
                        const text = normalize(node.innerText || node.textContent || node.value || node.getAttribute('aria-label') || node.getAttribute('title') || '');
                        const href = normalize(node.getAttribute('href') || node.href || '');
                        if (text.includes('pdf') || text.includes('json') || text.includes('csv')) return false;
                        return text.includes('excel') || href.includes('excel') || href.includes('.xlsx') || href.includes('.xls');
                    });
                    const target = controls.find((node) => {
                        const text = normalize(node.innerText || node.textContent || node.value || node.getAttribute('aria-label') || node.getAttribute('title') || '');
                        return text.includes('save') || text.includes('download') || text.includes('export');
                    }) || controls[0];
                    if (!target) return false;
                    const clickable = target.closest('a, button, input[type=button], input[type=submit], [role=button], [role=menuitem]') || target;
                    clickable.scrollIntoView({ block: 'center', inline: 'center' });
                    try { clickable.focus(); } catch (e) {}
                    for (const eventName of ['mouseover', 'mouseenter', 'mousedown', 'mouseup', 'click']) {
                        try { clickable.dispatchEvent(new MouseEvent(eventName, { bubbles: true, cancelable: true, view: window })); } catch (e) {}
                    }
                    try { clickable.click(); } catch (e) {}
                    const href = (clickable.getAttribute('href') || clickable.href || '').toString().trim();
                    if (validHref(href) && (normalize(href).includes('excel') || normalize(href).includes('.xlsx') || normalize(href).includes('.xls'))) {
                        try { window.location.assign(href); } catch (e) {}
                    }
                    return true;
                }""",
            )
        )
    except Exception:
        return False


async def _hover_visible_control_by_text_dom(
    page,
    text_patterns: list[str],
    *,
    exact: bool = False,
    exclude_patterns: list[str] | None = None,
) -> bool:
    try:
        return bool(
            await page.evaluate(
                """([textPatterns, exact, excludePatterns]) => {
                    const normalize = (value) => (value || '').toString().replace(/\\s+/g, ' ').trim().toLowerCase();
                    const textNeedles = (textPatterns || []).map(normalize).filter(Boolean);
                    const excludeNeedles = (excludePatterns || []).map(normalize).filter(Boolean);
                    const isVisible = (item) => !!(item && (item.offsetWidth || item.offsetHeight || item.getClientRects().length));
                    const nodes = Array.from(document.querySelectorAll('a, button, [role=button], [role=menuitem], li, span, div'));
                    const target = nodes.find((node) => {
                        if (!isVisible(node)) return false;
                        const text = normalize(node.innerText || node.textContent || node.getAttribute('aria-label') || node.getAttribute('title') || '');
                        if (excludeNeedles.some((needle) => text.includes(needle))) return false;
                        return exact ? textNeedles.some((needle) => text === needle) : textNeedles.some((needle) => text.includes(needle));
                    });
                    if (!target) return false;
                    const hoverTarget = target.closest('a, button, [role=button], [role=menuitem], li') || target;
                    hoverTarget.scrollIntoView({ block: 'center', inline: 'center' });
                    hoverTarget.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, cancelable: true, view: window }));
                    hoverTarget.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true, cancelable: true, view: window }));
                    return true;
                }""",
                [text_patterns, exact, exclude_patterns or []],
            )
        )
    except Exception:
        return False


async def _click_visible_text_with_mouse(
    page,
    text_patterns: list[str],
    *,
    exact: bool = False,
    href_patterns: list[str] | None = None,
    exclude_patterns: list[str] | None = None,
    top_band_only: bool = False,
) -> bool:
    try:
        target = await page.evaluate(
            """([textPatterns, exact, hrefPatterns, excludePatterns, topBandOnly]) => {
                const normalize = (value) => (value || '').toString().replace(/\\s+/g, ' ').trim().toLowerCase();
                const textNeedles = (textPatterns || []).map(normalize).filter(Boolean);
                const hrefNeedles = (hrefPatterns || []).map(normalize).filter(Boolean);
                const excludeNeedles = (excludePatterns || []).map(normalize).filter(Boolean);
                const isVisible = (node) => !!(node && (node.offsetWidth || node.offsetHeight || node.getClientRects().length));
                const textOf = (node) => normalize(
                    node?.innerText || node?.textContent || node?.value || node?.getAttribute?.('aria-label') || node?.getAttribute?.('title') || ''
                );
                const hrefOf = (node) => normalize(node?.href || node?.getAttribute?.('href') || '');
                const clickTargetOf = (node) => node?.closest?.('a, button, [role=button], [role=menuitem], li') || node;
                const matchesText = (text) => exact
                    ? textNeedles.some((needle) => text === needle || text.startsWith(`${needle} `))
                    : textNeedles.some((needle) => text.includes(needle));
                const matchesHref = (href) => hrefNeedles.some((needle) => href.includes(needle));
                const candidates = Array.from(document.querySelectorAll('a, button, input[type=button], input[type=submit], [role=button], [role=menuitem], li, span'))
                    .map((node) => clickTargetOf(node))
                    .filter((node, index, list) => node && list.indexOf(node) === index)
                    .filter((node) => {
                        if (!isVisible(node)) return false;
                        const rect = node.getBoundingClientRect();
                        if (!rect || rect.width < 3 || rect.height < 3) return false;
                        if (topBandOnly && (rect.top < 0 || rect.top > 340)) return false;
                        const text = textOf(node);
                        const href = hrefOf(node);
                        if (excludeNeedles.some((needle) => text.includes(needle) || href.includes(needle))) return false;
                        return matchesText(text) || matchesHref(href);
                    })
                    .map((node) => {
                        const rect = node.getBoundingClientRect();
                        const tag = (node.tagName || '').toLowerCase();
                        const href = hrefOf(node);
                        const text = textOf(node);
                        let score = 0;
                        if (tag === 'a' || tag === 'button') score += 30;
                        if (hrefNeedles.length && matchesHref(href)) score += 25;
                        if (textNeedles.some((needle) => text === needle || text.startsWith(`${needle} `))) score += 20;
                        if (rect.top >= 90 && rect.top <= 260) score += 12;
                        if (rect.width <= 260 && rect.height <= 80) score += 8;
                        return { node, rect, score, text, href };
                    })
                    .sort((a, b) => b.score - a.score || a.rect.top - b.rect.top || a.rect.left - b.rect.left);
                const best = candidates[0];
                if (!best) return null;
                try { best.node.scrollIntoView({ block: 'center', inline: 'center' }); } catch (e) {}
                const rect = best.node.getBoundingClientRect();
                return {
                    x: rect.left + (rect.width / 2),
                    y: rect.top + (rect.height / 2),
                    text: best.text,
                    href: best.href,
                };
            }""",
            [text_patterns, exact, href_patterns or [], exclude_patterns or [], top_band_only],
        )
        if not target:
            return False
        await page.mouse.move(float(target["x"]), float(target["y"]))
        await asyncio.sleep(0.15)
        await page.mouse.down()
        await asyncio.sleep(0.08)
        await page.mouse.up()
        return True
    except Exception:
        return False


async def _hover_visible_text_with_mouse(
    page,
    text_patterns: list[str],
    *,
    exact: bool = False,
    exclude_patterns: list[str] | None = None,
    top_band_only: bool = False,
) -> bool:
    try:
        target = await page.evaluate(
            """([textPatterns, exact, excludePatterns, topBandOnly]) => {
                const normalize = (value) => (value || '').toString().replace(/\\s+/g, ' ').trim().toLowerCase();
                const textNeedles = (textPatterns || []).map(normalize).filter(Boolean);
                const excludeNeedles = (excludePatterns || []).map(normalize).filter(Boolean);
                const isVisible = (node) => !!(node && (node.offsetWidth || node.offsetHeight || node.getClientRects().length));
                const textOf = (node) => normalize(node?.innerText || node?.textContent || node?.getAttribute?.('aria-label') || node?.getAttribute?.('title') || '');
                const clickTargetOf = (node) => node?.closest?.('a, button, [role=button], [role=menuitem], li') || node;
                const candidates = Array.from(document.querySelectorAll('a, button, [role=button], [role=menuitem], li, span'))
                    .map((node) => clickTargetOf(node))
                    .filter((node, index, list) => node && list.indexOf(node) === index)
                    .filter((node) => {
                        if (!isVisible(node)) return false;
                        const rect = node.getBoundingClientRect();
                        if (!rect || rect.width < 3 || rect.height < 3) return false;
                        if (topBandOnly && (rect.top < 0 || rect.top > 340)) return false;
                        const text = textOf(node);
                        if (excludeNeedles.some((needle) => text.includes(needle))) return false;
                        return exact
                            ? textNeedles.some((needle) => text === needle || text.startsWith(`${needle} `))
                            : textNeedles.some((needle) => text.includes(needle));
                    })
                    .sort((a, b) => {
                        const ar = a.getBoundingClientRect();
                        const br = b.getBoundingClientRect();
                        return ar.top - br.top || ar.left - br.left;
                    });
                const best = candidates[0];
                if (!best) return null;
                try { best.scrollIntoView({ block: 'center', inline: 'center' }); } catch (e) {}
                const rect = best.getBoundingClientRect();
                return { x: rect.left + (rect.width / 2), y: rect.top + (rect.height / 2) };
            }""",
            [text_patterns, exact, exclude_patterns or [], top_band_only],
        )
        if not target:
            return False
        await page.mouse.move(float(target["x"]), float(target["y"]))
        return True
    except Exception:
        return False


async def _click_view_filed_returns_from_current_page(page) -> bool:
    clicked = await _click_first(
        page,
        [
            "a:visible:has-text('View Filed Returns')",
            "button:visible:has-text('View Filed Returns')",
            "a:visible:has-text('VIEW FILED RETURNS')",
            "button:visible:has-text('VIEW FILED RETURNS')",
            "a:visible:has-text('View Filed Forms')",
            "button:visible:has-text('View Filed Forms')",
            "a:visible:has-text('VIEW FILED FORMS')",
            "button:visible:has-text('VIEW FILED FORMS')",
            "a[href*='efiledReturns']:visible",
            "a[href*='efiledreturns']:visible",
        ],
        timeout=3500,
    )
    if clicked:
        return True
    clicked = await _click_visible_text_with_mouse(
        page,
        ["View Filed Returns", "VIEW FILED RETURNS", "View Filed Forms", "VIEW FILED FORMS"],
        href_patterns=["efiledreturns"],
        exclude_patterns=["help/returns"],
    )
    if clicked:
        return True
    return await _click_visible_control_by_text_dom(
        page,
        ["View Filed Returns", "VIEW FILED RETURNS", "View Filed Forms", "VIEW FILED FORMS"],
        href_patterns=["efiledreturns"],
        exclude_patterns=["help/returns"],
    )


async def _open_services_ledgers_link_dom(page) -> bool:
    try:
        return bool(
            await page.evaluate(
                """() => {
                    const normalize = (value) => (value || '').toString().replace(/\\s+/g, ' ').trim().toLowerCase();
                    const isVisible = (item) => !!(item && (item.offsetWidth || item.offsetHeight || item.getClientRects().length));
                    const clickLikeUser = (node) => {
                        if (!node) return false;
                        const target = node.closest('a, button, [role=menuitem], li, span, div') || node;
                        try { target.scrollIntoView({ block: 'center', inline: 'center' }); } catch (e) {}
                        for (const eventName of ['mouseover', 'mouseenter', 'mousedown', 'mouseup', 'click']) {
                            try { target.dispatchEvent(new MouseEvent(eventName, { bubbles: true, cancelable: true, view: window })); } catch (e) {}
                        }
                        try { target.click(); } catch (e) {}
                        return true;
                    };
                    const validHref = (href) => {
                        const h = normalize(href);
                        return !!h && h !== '#' && !h.startsWith('javascript:');
                    };
                    const textValue = (node) => normalize(
                        node?.innerText || node?.textContent || node?.getAttribute?.('aria-label') || node?.getAttribute?.('title') || ''
                    );
                    const isTopBandNode = (node) => {
                        if (!node || !isVisible(node)) return false;
                        const rect = node.getBoundingClientRect();
                        return rect.top >= 0 && rect.top < 260 && rect.left >= 0;
                    };

                    const serviceCandidates = Array.from(
                        document.querySelectorAll(
                            "a.dropdown-toggle, a[data-toggle='dropdown'], a[data-bs-toggle='dropdown'], a[aria-haspopup='true'], a, button, [role=button]"
                        )
                    ).filter((node) => {
                        if (!isTopBandNode(node)) return false;
                        const text = textValue(node);
                        return text === 'services' || text.startsWith('services ');
                    });
                    const services = serviceCandidates.find((node) => normalize(node.className || '').includes('dropdown-toggle'))
                        || serviceCandidates[0]
                        || null;
                    if (!services) return false;

                    const serviceItem = services.closest('li') || services.parentElement || services;
                    clickLikeUser(services);
                    try {
                        serviceItem?.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, cancelable: true, view: window }));
                        serviceItem?.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true, cancelable: true, view: window }));
                    } catch (e) {}

                    const menuRoot = serviceItem.querySelector('ul, div, [role=menu]') || serviceItem.parentElement || document;
                    const localLedgers = Array.from(menuRoot.querySelectorAll('a, button, [role=menuitem]')).filter((node) => {
                        if (!isVisible(node)) return false;
                        const text = textValue(node);
                        return text === 'ledgers' || text.startsWith('ledgers ');
                    });
                    const globalLedgers = Array.from(document.querySelectorAll('a, button, [role=menuitem]')).filter((node) => {
                        if (!isTopBandNode(node)) return false;
                        const text = textValue(node);
                        return (text === 'ledgers' || text.startsWith('ledgers ')) && !text.includes('electronic');
                    });
                    const ledgersCandidates = localLedgers.length ? localLedgers : globalLedgers;
                    if (!ledgersCandidates.length) return false;

                    const preferred = ledgersCandidates.find((node) => {
                        const href = normalize(node.getAttribute?.('href') || node.href || '');
                        return validHref(href) && (href.includes('ledger') || href.includes('payment.gst.gov.in') || href.includes('return.gst.gov.in'));
                    }) || ledgersCandidates.find((node) => validHref(node.getAttribute?.('href') || node.href || '')) || ledgersCandidates[0];

                    if (!preferred) return false;
                    const href = (preferred.getAttribute?.('href') || preferred.href || '').toString().trim();
                    clickLikeUser(preferred);

                    if (validHref(href)) {
                        try { window.location.assign(href); } catch (e) {}
                        return true;
                    }

                    const onclickText = normalize(preferred.getAttribute?.('onclick') || preferred.getAttribute?.('ng-click') || '');
                    if (onclickText.includes('ledger') || onclickText.includes('payment') || onclickText.includes('return')) {
                        return true;
                    }
                    return false;
                }""",
            )
        )
    except Exception:
        return False


async def _click_login_button_dom(page) -> bool:
    try:
        return bool(
            await page.evaluate(
                """() => {
                    const normalize = (value) => (value || '').toString().replace(/\\s+/g, ' ').trim().toLowerCase();
                    const isVisible = (item) => !!(item.offsetWidth || item.offsetHeight || item.getClientRects().length);
                    const controls = Array.from(document.querySelectorAll('button, input[type=submit], input[type=button], a'));
                    const target = controls.find((item) => {
                        if (!isVisible(item) || item.disabled) return false;
                        const text = normalize(item.innerText || item.textContent || item.value || item.getAttribute('title'));
                        return text === 'login' || text === 'sign in' || text.includes('login');
                    });
                    if (target) {
                        target.scrollIntoView({ block: 'center', inline: 'center' });
                        target.focus();
                        target.click();
                        return true;
                    }
                    const forms = Array.from(document.querySelectorAll('form')).filter(isVisible);
                    const form = forms[0] || document.querySelector('form');
                    if (form) {
                        if (typeof form.requestSubmit === 'function') {
                            form.requestSubmit();
                        } else {
                            form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
                            form.submit();
                        }
                        return true;
                    }
                    return false;
                }""",
            )
        )
    except Exception:
        return False


async def _fill_first(page, selectors: list[str], value: str, timeout: int = 3000) -> bool:
    for selector in selectors:
        try:
            locator = page.locator(selector).first
            await locator.wait_for(state="visible", timeout=timeout)
            await locator.fill(value, timeout=timeout)
            return True
        except Exception:
            continue
    return False


async def _fill_login_input_from_dom(page, field: Literal["username", "password"], value: str) -> bool:
    try:
        result = await page.evaluate(
            """([field, value]) => {
                const normalize = (item) => (item || '').toString().toLowerCase();
                const isVisible = (item) => !!(item.offsetWidth || item.offsetHeight || item.getClientRects().length);
                const inputs = Array.from(document.querySelectorAll('input'));
                const candidates = inputs.filter((item) => {
                    if (item.disabled || item.readOnly) return false;
                    const type = normalize(item.getAttribute('type') || item.type);
                    const name = normalize(item.getAttribute('name'));
                    const id = normalize(item.getAttribute('id'));
                    const placeholder = normalize(item.getAttribute('placeholder'));
                    const model = normalize(item.getAttribute('ng-model') || item.getAttribute('data-ng-model'));
                    const haystack = `${type} ${name} ${id} ${placeholder} ${model}`;
                    if (field === 'password') {
                        return type === 'password' || haystack.includes('user_pass') || haystack.includes('password');
                    }
                    return type !== 'password' && (
                        haystack.includes('user_name') ||
                        haystack.includes('username') ||
                        haystack.includes('user id') ||
                        haystack.includes('login')
                    );
                });
                const target = candidates.find(isVisible) || candidates[0];
                if (!target) return false;
                target.focus();
                const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
                setter.call(target, value);
                target.dispatchEvent(new Event('input', { bubbles: true }));
                target.dispatchEvent(new Event('change', { bubbles: true }));
                target.dispatchEvent(new Event('blur', { bubbles: true }));
                return true;
            }""",
            [field, value],
        )
        return bool(result)
    except Exception:
        return False


async def _login_input_has_value(page, field: Literal["username", "password"]) -> bool:
    try:
        return bool(
            await page.evaluate(
                """(field) => {
                    const normalize = (item) => (item || '').toString().toLowerCase();
                    const isVisible = (item) => !!(item.offsetWidth || item.offsetHeight || item.getClientRects().length);
                    const inputs = Array.from(document.querySelectorAll('input'));
                    const candidates = inputs.filter((item) => {
                        const type = normalize(item.getAttribute('type') || item.type);
                        const name = normalize(item.getAttribute('name'));
                        const id = normalize(item.getAttribute('id'));
                        const placeholder = normalize(item.getAttribute('placeholder'));
                        const model = normalize(item.getAttribute('ng-model') || item.getAttribute('data-ng-model'));
                        const haystack = `${type} ${name} ${id} ${placeholder} ${model}`;
                        if (field === 'password') {
                            return type === 'password' || haystack.includes('user_pass') || haystack.includes('password');
                        }
                        return type !== 'password' && (
                            haystack.includes('user_name') ||
                            haystack.includes('username') ||
                            haystack.includes('user id') ||
                            haystack.includes('login')
                        );
                    });
                    const target = candidates.find(isVisible) || candidates[0];
                    return !!(target && target.value && target.value.trim());
                }""",
                field,
            )
        )
    except Exception:
        return False


async def _fill_login_credentials_fast(page, username: str, password: str) -> tuple[bool, bool]:
    username_ok = await _fill_login_input_from_dom(page, "username", username)
    password_ok = await _fill_login_input_from_dom(page, "password", password)

    if not username_ok or not await _login_input_has_value(page, "username"):
        username_ok = await _fill_first(
            page,
            [
                "input[name='username']",
                "input[id='username']",
                "input[name='user_name']",
                "input[id*='user' i]",
                "input[placeholder*='username' i]",
                "input[autocomplete='username']",
            ],
            username,
            timeout=1200,
        ) or username_ok

    if not password_ok or not await _login_input_has_value(page, "password"):
        password_ok = await _fill_first(
            page,
            [
                "input[name='user_pass']",
                "input[id='user_pass']",
                "input[type='password']",
                "input[name='password']",
                "input[id*='password' i]",
                "input[placeholder*='password' i]",
                "input[autocomplete='current-password']",
            ],
            password,
            timeout=1200,
        ) or password_ok

    username_ok = username_ok and await _login_input_has_value(page, "username")
    password_ok = password_ok and await _login_input_has_value(page, "password")
    return username_ok, password_ok


async def _captcha_input_has_value_dom(page) -> bool:
    try:
        return bool(
            await page.evaluate(
                """() => {
                    const normalize = (item) => (item || '').toString().toLowerCase();
                    const isVisible = (item) => !!(item.offsetWidth || item.offsetHeight || item.getClientRects().length);
                    const inputs = Array.from(document.querySelectorAll('input')).filter((item) => {
                        if (!isVisible(item) || item.disabled || item.readOnly) return false;
                        const type = normalize(item.getAttribute('type') || item.type);
                        if (['hidden', 'password', 'submit', 'button', 'checkbox', 'radio'].includes(type)) return false;
                        const name = normalize(item.getAttribute('name'));
                        const id = normalize(item.getAttribute('id'));
                        const placeholder = normalize(item.getAttribute('placeholder'));
                        const label = normalize(item.getAttribute('aria-label'));
                        const model = normalize(item.getAttribute('ng-model') || item.getAttribute('data-ng-model') || item.getAttribute('formcontrolname'));
                        const haystack = `${type} ${name} ${id} ${placeholder} ${label} ${model}`;
                        if (haystack.includes('user') || haystack.includes('login') || haystack.includes('email') || haystack.includes('mobile')) return false;
                        return haystack.includes('captcha') || item.maxLength === 6 || item.maxLength === 7 || item.value.trim().length > 0;
                    });
                    const captcha = inputs.find((item) => {
                        const attrs = `${normalize(item.name)} ${normalize(item.id)} ${normalize(item.placeholder)} ${normalize(item.getAttribute('aria-label'))}`;
                        return attrs.includes('captcha') && item.value.trim().length > 0;
                    }) || inputs.find((item) => item.value.trim().length > 0);
                    return !!captcha;
                }""",
            )
        )
    except Exception:
        return False


async def _wait_for_any_visible(page, selectors: list[str], timeout: int = 3000) -> bool:
    for selector in selectors:
        try:
            await page.locator(selector).first.wait_for(state="visible", timeout=timeout)
            return True
        except Exception:
            continue
    return False


async def _wait_for_login_dom(page, timeout: int = 60000) -> bool:
    try:
        await page.wait_for_function(
            """() => {
                const inputs = Array.from(document.querySelectorAll('input'));
                return inputs.some((item) => {
                    const type = (item.getAttribute('type') || item.type || '').toLowerCase();
                    const name = (item.getAttribute('name') || '').toLowerCase();
                    const id = (item.getAttribute('id') || '').toLowerCase();
                    const placeholder = (item.getAttribute('placeholder') || '').toLowerCase();
                    const text = `${type} ${name} ${id} ${placeholder}`;
                    return type !== 'password' && (
                        text.includes('user_name') ||
                        text.includes('username') ||
                        text.includes('enter username')
                    );
                });
            }""",
            timeout=timeout,
        )
        return True
    except Exception:
        return False


async def _login_form_present_dom(page) -> bool:
    try:
        return bool(
            await page.evaluate(
                """() => {
                    const normalize = (value) => (value || '').toString().toLowerCase();
                    const isVisible = (item) => !!(item && (item.offsetWidth || item.offsetHeight || item.getClientRects().length));
                    return Array.from(document.querySelectorAll('input')).some((item) => {
                        if (!isVisible(item) || item.disabled) return false;
                        const type = normalize(item.getAttribute('type') || item.type);
                        const name = normalize(item.getAttribute('name'));
                        const id = normalize(item.getAttribute('id'));
                        const placeholder = normalize(item.getAttribute('placeholder'));
                        const haystack = `${type} ${name} ${id} ${placeholder}`;
                        return type !== 'password' && (
                            haystack.includes('user_name') ||
                            haystack.includes('username') ||
                            haystack.includes('enter username')
                        );
                    });
                }"""
            )
        )
    except Exception:
        return False


async def _login_form_visible(page, timeout: int = 2500) -> bool:
    if await _login_form_present_dom(page):
        return True
    return await _wait_for_login_dom(page, timeout=timeout) or await _wait_for_any_visible(
        page,
        [
            "input[name='user_name']",
            "input[id='username']",
            "input[placeholder*='username' i]",
            "input[name='username']",
        ],
        timeout=timeout,
    )


async def _goto_with_retry(page, url: str, *, wait_until: str = "domcontentloaded", timeout: int = 120000, attempts: int = 2) -> str | None:
    last_error: str | None = None
    for attempt in range(1, max(1, attempts) + 1):
        try:
            await page.goto(url, wait_until=wait_until, timeout=timeout)
            return None
        except Exception as exc:
            last_error = (str(exc) or exc.__class__.__name__).strip() or exc.__class__.__name__
            if attempt < attempts:
                await asyncio.sleep(min(2.0 * attempt, 3.0))
    return last_error


async def _click_public_gst_login(page) -> bool:
    clicked = await _click_first(
        page,
        [
            "a[href*='services/login']",
            "a[href*='/login']",
            "a:visible:has-text('LOGIN')",
            "a:visible:has-text('Login')",
            "button:visible:has-text('LOGIN')",
            "button:visible:has-text('Login')",
            "input[type='button'][value*='Login' i]",
            "input[type='submit'][value*='Login' i]",
            "text=/^\\s*LOGIN\\s*$/i",
        ],
        timeout=4000,
    )
    if clicked:
        return True
    return await _click_visible_control_by_text_dom(
        page,
        ["LOGIN", "Login"],
        href_patterns=["services/login", "/login"],
        exclude_patterns=["register", "search"],
    )


async def _open_gst_login_page(run_id: str, page) -> None:
    _update_automation_run(run_id, status="opening", progress=12, message="Opening GST Portal...")
    home_error = await _goto_with_retry(page, GST_PORTAL_URL, wait_until="domcontentloaded", timeout=90000, attempts=2)
    if home_error:
        _update_automation_run(run_id, message="GST home page timed out. Opening GST Login page directly...")
        login_error = await _goto_with_retry(page, GST_PORTAL_LOGIN_URL, wait_until="domcontentloaded", timeout=120000, attempts=2)
        if login_error:
            raise RuntimeError(
                f"Unable to open GST Portal. Home error: {home_error}. Login error: {login_error}"
            )
    if await _login_form_present_dom(page):
        return
    try:
        await page.wait_for_load_state("networkidle", timeout=2500)
    except Exception:
        pass

    if await _login_form_visible(page, timeout=1200):
        return

    _update_automation_run(run_id, message="Clicking GST Portal LOGIN...")
    clicked_login = await _click_public_gst_login(page)
    if clicked_login:
        try:
            await page.wait_for_load_state("domcontentloaded", timeout=8000)
        except Exception:
            pass
        if await _login_form_visible(page, timeout=2500):
            return
        try:
            await page.wait_for_load_state("networkidle", timeout=5000)
        except Exception:
            pass
        if await _login_form_visible(page, timeout=4000):
            return

    _update_automation_run(run_id, message="Opening GST Login page...")
    login_error = await _goto_with_retry(page, GST_PORTAL_LOGIN_URL, wait_until="domcontentloaded", timeout=120000, attempts=2)
    if login_error:
        raise RuntimeError(f"Unable to open GST Login page: {login_error}")
    if await _login_form_present_dom(page):
        return
    try:
        await page.wait_for_load_state("networkidle", timeout=5000)
    except Exception:
        pass
    await _login_form_visible(page, timeout=3000)


async def _capture_page_debug(run_id: str, page, label: str) -> str:
    debug_dir = _repo_root() / "GSTDownloads" / "_debug"
    debug_dir.mkdir(parents=True, exist_ok=True)
    safe_label = _safe_path_segment(label)
    screenshot_path = debug_dir / f"{run_id}_{safe_label}.png"
    details_path = debug_dir / f"{run_id}_{safe_label}.json"
    try:
        await page.screenshot(path=str(screenshot_path), full_page=True)
    except Exception:
        pass
    details: dict[str, object] = {"label": label}
    try:
        details["url"] = page.url
        details["title"] = await page.title()
        details["body_text"] = (await page.locator("body").inner_text(timeout=5000))[:2000]
        details["inputs"] = await page.locator("input").evaluate_all(
            """els => els.map((item) => ({
                type: item.getAttribute('type') || item.type || '',
                name: item.getAttribute('name') || '',
                id: item.getAttribute('id') || '',
                placeholder: item.getAttribute('placeholder') || '',
                visible: !!(item.offsetWidth || item.offsetHeight || item.getClientRects().length)
            }))"""
        )
        details["selects"] = await page.locator("select").evaluate_all(
            """els => els.map((item) => ({
                name: item.getAttribute('name') || '',
                id: item.getAttribute('id') || '',
                ariaLabel: item.getAttribute('aria-label') || '',
                formcontrolname: item.getAttribute('formcontrolname') || '',
                ngModel: item.getAttribute('ng-model') || item.getAttribute('data-ng-model') || '',
                ngOptions: item.getAttribute('ng-options') || item.getAttribute('data-ng-options') || '',
                className: item.className || '',
                value: item.value || '',
                selectedText: (item.options && item.selectedIndex >= 0 && item.options[item.selectedIndex])
                    ? ((item.options[item.selectedIndex].textContent || '').replace(/\\s+/g, ' ').trim())
                    : '',
                optionCount: item.options ? item.options.length : 0,
                optionsPreview: Array.from(item.options || []).slice(0, 40).map((opt) => ({
                    value: (opt.value || '').trim(),
                    label: ((opt.textContent || opt.label || '').replace(/\\s+/g, ' ').trim())
                })),
                visible: !!(item.offsetWidth || item.offsetHeight || item.getClientRects().length)
            }))"""
        )
        details["search_controls"] = await page.evaluate(
            """() => {
                const normalize = (value) => (value || '').toString().replace(/\\s+/g, ' ').trim();
                const isVisible = (el) => !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
                return Array.from(document.querySelectorAll('button, a, input[type=button], input[type=submit], [role=button]'))
                    .filter((el) => {
                        if (!isVisible(el)) return false;
                        const text = normalize(el.innerText || el.textContent || el.value || el.getAttribute('aria-label') || el.getAttribute('title'));
                        return text.toLowerCase().includes('search');
                    })
                    .slice(0, 20)
                    .map((el) => ({
                        tag: el.tagName || '',
                        text: normalize(el.innerText || el.textContent || el.value || el.getAttribute('aria-label') || el.getAttribute('title')),
                        id: el.id || '',
                        className: el.className || '',
                        name: el.getAttribute('name') || '',
                        href: el.getAttribute('href') || '',
                        ngClick: el.getAttribute('ng-click') || el.getAttribute('data-ng-click') || '',
                        disabled: !!(el.disabled || el.getAttribute('aria-disabled') === 'true' || el.classList.contains('disabled')),
                    }));
            }"""
        )
    except Exception as exc:
        details["debug_error"] = str(exc)
    details_path.write_text(json.dumps(details, indent=2), encoding="utf-8")
    return str(screenshot_path)


async def _has_visible_text(page, patterns: list[str], timeout: int = 1500) -> bool:
    for pattern in patterns:
        try:
            locator = page.locator(f"text=/{pattern}/i").first
            await locator.wait_for(state="visible", timeout=timeout)
            return True
        except Exception:
            continue
    return False


async def _select_option_by_label(page, selectors: list[str], labels: list[str], timeout: int = 3000) -> bool:
    for selector in selectors:
        try:
            group = page.locator(selector)
            count = await group.count()
        except Exception:
            continue
        for index in range(count):
            locator = group.nth(index)
            try:
                await locator.wait_for(state="visible", timeout=max(1000, timeout // 2))
            except Exception:
                continue
            for label in labels:
                try:
                    await locator.select_option(label=label, timeout=timeout)
                    return True
                except Exception:
                    try:
                        await locator.select_option(value=label, timeout=timeout)
                        return True
                    except Exception:
                        continue
    return False


async def _select_option_with_preferences(
    page,
    selectors: list[str],
    preferred_labels: list[str],
    timeout: int = 3000,
) -> str | None:
    for selector in selectors:
        try:
            group = page.locator(selector)
            count = await group.count()
        except Exception:
            continue
        for index in range(count):
            locator = group.nth(index)
            try:
                await locator.wait_for(state="visible", timeout=max(1000, timeout // 2))
            except Exception:
                continue
            try:
                options = await locator.evaluate(
                    """(el) => Array.from(el.options || []).map((option) => ({
                        value: (option.value || '').trim(),
                        label: ((option.textContent || option.label || '').replace(/\\s+/g, ' ').trim())
                    }))"""
                )
            except Exception:
                continue
            if not isinstance(options, list) or not options:
                continue

            usable: list[dict[str, str]] = []
            for option in options:
                if not isinstance(option, dict):
                    continue
                raw_label = str(option.get("label") or "").strip()
                raw_value = str(option.get("value") or "").strip()
                if not raw_label:
                    continue
                normalized_label = _normalize_matching_token(raw_label)
                if normalized_label in SELECT_PLACEHOLDER_TOKENS:
                    continue
                if "select" in normalized_label and not raw_value:
                    continue
                usable.append({"label": raw_label, "value": raw_value})
            if not usable:
                continue

            target = None
            for preferred in preferred_labels:
                needle = preferred.strip()
                if not needle:
                    continue
                for option in usable:
                    if _option_matches_expected(option["label"], option["value"], [needle]):
                        target = option
                        break
                if target:
                    break
            if target is None:
                target = usable[0]

            try:
                if target["value"]:
                    await locator.select_option(value=target["value"], timeout=timeout)
                else:
                    await locator.select_option(label=target["label"], timeout=timeout)
                return target["label"]
            except Exception:
                try:
                    await locator.select_option(label=target["label"], timeout=timeout)
                    return target["label"]
                except Exception:
                    continue
    return None


async def _select_option_strict(
    page,
    selectors: list[str],
    expected_labels: list[str],
    timeout: int = 4000,
) -> str | None:
    expected = [item.strip() for item in expected_labels if item and item.strip()]
    for selector in selectors:
        try:
            group = page.locator(selector)
            count = await group.count()
        except Exception:
            continue
        for index in range(count):
            locator = group.nth(index)
            try:
                await locator.wait_for(state="visible", timeout=max(1000, timeout // 2))
            except Exception:
                continue
            try:
                options = await locator.evaluate(
                    """(el) => Array.from(el.options || []).map((option) => ({
                        value: (option.value || '').trim(),
                        label: ((option.textContent || option.label || '').replace(/\\s+/g, ' ').trim())
                    }))"""
                )
            except Exception:
                continue
            if not isinstance(options, list):
                continue
            for item in options:
                if not isinstance(item, dict):
                    continue
                label = str(item.get("label") or "").strip()
                value = str(item.get("value") or "").strip()
                match = _option_matches_expected(label, value, expected)
                if not match:
                    continue
                try:
                    if value:
                        await locator.select_option(value=value, timeout=timeout)
                    else:
                        await locator.select_option(label=label, timeout=timeout)
                    return label
                except Exception:
                    try:
                        await locator.select_option(label=label, timeout=timeout)
                        return label
                    except Exception:
                        continue
    custom_selected = await _select_non_native_dropdown_option(page, selectors, expected, timeout=timeout)
    if custom_selected:
        return custom_selected
    return None


async def _list_select_options(
    page,
    selectors: tuple[str, ...],
    timeout: int = 3500,
    expected_tokens: list[str] | None = None,
    include_generic_select: bool = False,
) -> list[dict[str, str]]:
    selector_list = list(selectors)
    if include_generic_select and "select" not in selector_list:
        selector_list.append("select")

    for selector in selector_list:
        try:
            group = page.locator(selector)
            count = await group.count()
        except Exception:
            continue
        for index in range(count):
            locator = group.nth(index)
            try:
                await locator.wait_for(state="visible", timeout=max(1000, timeout // 2))
            except Exception:
                continue
            try:
                options = await locator.evaluate(
                    """(el) => Array.from(el.options || []).map((option) => ({
                        value: (option.value || '').trim(),
                        label: ((option.textContent || option.label || '').replace(/\\s+/g, ' ').trim())
                    }))"""
                )
            except Exception:
                continue
            if not isinstance(options, list):
                continue
            usable: list[dict[str, str]] = []
            for option in options:
                if not isinstance(option, dict):
                    continue
                label = str(option.get("label") or "").strip()
                value = str(option.get("value") or "").strip()
                if not label:
                    continue
                normalized_label = _normalize_matching_token(label)
                if normalized_label in SELECT_PLACEHOLDER_TOKENS:
                    continue
                if "select" in normalized_label and not value:
                    continue
                usable.append({"label": label, "value": value})
            if usable and expected_tokens:
                matched = [option for option in usable if _option_matches_expected(option["label"], option["value"], expected_tokens)]
                if matched:
                    return matched
                if selector == "select":
                    # For generic fallback, avoid returning a non-month/quarter select when expected tokens are missing.
                    continue
            if usable:
                return usable
    return []


async def _select_option_from_choice(
    page,
    selectors: tuple[str, ...],
    choice: dict[str, str],
    timeout: int = 5000,
) -> str | None:
    target_label = str(choice.get("label") or "").strip()
    target_value = str(choice.get("value") or "").strip()
    for selector in selectors:
        try:
            group = page.locator(selector)
            count = await group.count()
        except Exception:
            continue
        for index in range(count):
            locator = group.nth(index)
            try:
                await locator.wait_for(state="visible", timeout=max(1000, timeout // 2))
            except Exception:
                continue
            try:
                if target_value:
                    await locator.select_option(value=target_value, timeout=timeout)
                else:
                    await locator.select_option(label=target_label, timeout=timeout)
                return target_label or target_value
            except Exception:
                try:
                    if target_label:
                        await locator.select_option(label=target_label, timeout=timeout)
                        return target_label
                except Exception:
                    continue
    custom_expected = [target_label, target_value]
    custom_selected = await _select_non_native_dropdown_option(page, list(selectors), custom_expected, timeout=timeout)
    if custom_selected:
        return custom_selected
    return None


async def _period_options_from_returns_filter(page) -> list[dict[str, str]]:
    try:
        options = await page.evaluate(
            """() => {
                const normalize = (value) => (value || '').toString().replace(/\\s+/g, ' ').trim();
                const isVisible = (el) => !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
                const resolveHint = (el) => normalize(
                    el.getAttribute('name')
                    || el.getAttribute('id')
                    || el.getAttribute('aria-label')
                    || el.getAttribute('formcontrolname')
                    || el.getAttribute('data-ng-model')
                    || el.getAttribute('ng-model')
                    || el.getAttribute('data-ng-options')
                    || el.getAttribute('ng-options')
                    || ''
                ).toLowerCase();
                const isPeriodControl = (el) => {
                    const hint = resolveHint(el);
                    if (
                        hint.includes('period')
                        || hint.includes('month')
                        || hint.includes('tax')
                        || hint.includes('ret')
                        || hint === 'mon'
                        || hint.includes('reqmonth')
                    ) {
                        return true;
                    }
                    const ngModel = normalize(el.getAttribute('data-ng-model') || el.getAttribute('ng-model') || '').toLowerCase();
                    const ngOptions = normalize(el.getAttribute('data-ng-options') || el.getAttribute('ng-options') || '').toLowerCase();
                    return ngModel.includes('reqmonth') || ngOptions.includes('item.month');
                };

                const blocks = Array.from(document.querySelectorAll('form, section, div')).filter((block) => {
                    if (!isVisible(block)) return false;
                    const text = normalize(block.innerText || block.textContent || '').toLowerCase();
                    return text.includes('financial year') && text.includes('quarter') && text.includes('period');
                });
                blocks.sort((a, b) => {
                    const aLen = normalize(a.innerText || a.textContent || '').length;
                    const bLen = normalize(b.innerText || b.textContent || '').length;
                    return aLen - bLen;
                });
                const root = blocks[0] || document;
                const selects = Array.from(root.querySelectorAll('select')).filter((el) => isVisible(el));
                if (!selects.length) return [];
                const periodSelect =
                    selects.find((el) => isPeriodControl(el))
                    || selects[2]
                    || selects[selects.length - 1]
                    || null;
                if (!periodSelect) return [];
                return Array.from(periodSelect.options || []).map((option) => ({
                    value: normalize(option.value || ''),
                    label: normalize(option.textContent || option.label || ''),
                }));
            }"""
        )
    except Exception:
        return []

    if not isinstance(options, list):
        return []
    usable: list[dict[str, str]] = []
    for option in options:
        if not isinstance(option, dict):
            continue
        label = str(option.get("label") or "").strip()
        value = str(option.get("value") or "").strip()
        if not label and not value:
            continue
        normalized_label = _normalize_matching_token(label)
        normalized_value = _normalize_matching_token(value)
        if normalized_label in SELECT_PLACEHOLDER_TOKENS and normalized_value in SELECT_PLACEHOLDER_TOKENS:
            continue
        usable.append({"label": label, "value": value})
    return usable


async def _set_period_from_returns_filter(page, expected_tokens: list[str]) -> str | None:
    if not expected_tokens:
        return None
    try:
        selected = await page.evaluate(
            """(rawNeedles) => {
                const normalize = (value) => (value || '').toString().replace(/\\s+/g, ' ').trim().toLowerCase();
                const compact = (value) => normalize(value).replace(/[^a-z0-9]/g, '');
                const needles = (rawNeedles || []).map(normalize).filter(Boolean);
                const compactNeedles = needles.map(compact).filter(Boolean);
                const isVisible = (el) => !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
                const resolveHint = (el) => normalize(
                    el.getAttribute('name')
                    || el.getAttribute('id')
                    || el.getAttribute('aria-label')
                    || el.getAttribute('formcontrolname')
                    || el.getAttribute('data-ng-model')
                    || el.getAttribute('ng-model')
                    || el.getAttribute('data-ng-options')
                    || el.getAttribute('ng-options')
                    || ''
                );
                const isPeriodControl = (el) => {
                    const hint = resolveHint(el);
                    if (
                        hint.includes('period')
                        || hint.includes('month')
                        || hint.includes('tax')
                        || hint.includes('ret')
                        || hint === 'mon'
                        || hint.includes('reqmonth')
                    ) {
                        return true;
                    }
                    const ngModel = normalize(el.getAttribute('data-ng-model') || el.getAttribute('ng-model') || '');
                    const ngOptions = normalize(el.getAttribute('data-ng-options') || el.getAttribute('ng-options') || '');
                    return ngModel.includes('reqmonth') || ngOptions.includes('item.month');
                };
                const optionMatches = (option) => {
                    const label = normalize(option.textContent || option.label || '');
                    const value = normalize(option.value || '');
                    const labelCompact = compact(label);
                    const valueCompact = compact(value);
                    return needles.some((needle) => (
                        label === needle || value === needle || label.includes(needle) || value.includes(needle)
                    )) || compactNeedles.some((needle) => (
                        labelCompact === needle || valueCompact === needle || labelCompact.includes(needle) || valueCompact.includes(needle)
                    ));
                };

                const blocks = Array.from(document.querySelectorAll('form, section, div')).filter((block) => {
                    if (!isVisible(block)) return false;
                    const text = normalize(block.innerText || block.textContent || '');
                    return text.includes('financial year') && text.includes('quarter') && text.includes('period');
                });
                blocks.sort((a, b) => {
                    const aLen = normalize(a.innerText || a.textContent || '').length;
                    const bLen = normalize(b.innerText || b.textContent || '').length;
                    return aLen - bLen;
                });
                const root = blocks[0] || document;
                const selects = Array.from(root.querySelectorAll('select')).filter((el) => isVisible(el));
                if (!selects.length) return '';

                const periodSelect =
                    selects.find((el) => isPeriodControl(el))
                    || selects.find((el) => Array.from(el.options || []).some((option) => optionMatches(option)))
                    || selects[2]
                    || selects[selects.length - 1]
                    || null;
                if (!periodSelect) return '';

                const options = Array.from(periodSelect.options || []);
                const index = options.findIndex((option) => optionMatches(option));
                if (index < 0) return '';
                try { periodSelect.selectedIndex = index; } catch (e) {}
                const selectedOption = options[index];
                if (selectedOption && selectedOption.value !== undefined) {
                    try { periodSelect.value = selectedOption.value; } catch (e) {}
                }
                for (const eventName of ['input', 'change', 'blur']) {
                    try { periodSelect.dispatchEvent(new Event(eventName, { bubbles: true, cancelable: true })); } catch (e) {}
                }
                try { periodSelect.blur(); } catch (e) {}
                if (window.angular) {
                    try {
                        const ngEl = window.angular.element(periodSelect);
                        ngEl.triggerHandler('change');
                        const scope = (ngEl.scope && ngEl.scope()) || (ngEl.isolateScope && ngEl.isolateScope());
                        if (scope && scope.$applyAsync) scope.$applyAsync();
                    } catch (e) {}
                }
                return normalize(selectedOption?.textContent || selectedOption?.label || selectedOption?.value || '');
            }""",
            expected_tokens,
        )
    except Exception:
        return None

    text = str(selected or "").strip()
    return text or None


async def _set_period_from_quarter_month_order(
    page,
    *,
    quarter_key: str,
    month_label: str,
) -> str | None:
    month_index = _quarter_month_index(quarter_key, month_label)
    if month_index is None:
        return None
    month_needles = _month_label_candidates(month_label)
    try:
        selected = await page.evaluate(
            """([rawIndex, rawNeedles]) => {
                const normalize = (value) => (value || '').toString().replace(/\\s+/g, ' ').trim().toLowerCase();
                const compact = (value) => normalize(value).replace(/[^a-z0-9]/g, '');
                const monthIndex = Number(rawIndex);
                const needles = (rawNeedles || []).map(normalize).filter(Boolean);
                const compactNeedles = needles.map(compact).filter(Boolean);
                const isVisible = (el) => !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
                const resolveHint = (el) => normalize(
                    el.getAttribute('name')
                    || el.getAttribute('id')
                    || el.getAttribute('aria-label')
                    || el.getAttribute('formcontrolname')
                    || el.getAttribute('data-ng-model')
                    || el.getAttribute('ng-model')
                    || el.getAttribute('data-ng-options')
                    || el.getAttribute('ng-options')
                    || ''
                );
                const isPeriodControl = (el) => {
                    const hint = resolveHint(el);
                    if (
                        hint.includes('period')
                        || hint.includes('month')
                        || hint.includes('tax')
                        || hint.includes('ret')
                        || hint === 'mon'
                        || hint.includes('reqmonth')
                    ) {
                        return true;
                    }
                    const ngModel = normalize(el.getAttribute('data-ng-model') || el.getAttribute('ng-model') || '');
                    const ngOptions = normalize(el.getAttribute('data-ng-options') || el.getAttribute('ng-options') || '');
                    return ngModel.includes('reqmonth') || ngOptions.includes('item.month');
                };
                const isPlaceholder = (label, value) => {
                    const l = normalize(label);
                    const v = normalize(value);
                    return (
                        !l
                        || l === 'select'
                        || l === 'select one'
                        || l === 'select month'
                        || l === 'select period'
                        || l === '--select--'
                        || l === '-'
                        || l === '--'
                    ) && (!v || v === '-' || v === '--');
                };
                const optionMatches = (label, value) => {
                    const l = normalize(label);
                    const v = normalize(value);
                    const lCompact = compact(l);
                    const vCompact = compact(v);
                    return needles.some((needle) => {
                        if (needle.length <= 2) {
                            return l === needle || v === needle || lCompact === compact(needle) || vCompact === compact(needle);
                        }
                        return l === needle || v === needle || l.includes(needle) || v.includes(needle);
                    }) || compactNeedles.some((needle) => (
                        lCompact === needle || vCompact === needle || lCompact.includes(needle) || vCompact.includes(needle)
                    ));
                };

                const blocks = Array.from(document.querySelectorAll('form, section, div')).filter((block) => {
                    if (!isVisible(block)) return false;
                    const text = normalize(block.innerText || block.textContent || '');
                    return text.includes('financial year') && text.includes('quarter') && text.includes('period');
                });
                blocks.sort((a, b) => {
                    const aLen = normalize(a.innerText || a.textContent || '').length;
                    const bLen = normalize(b.innerText || b.textContent || '').length;
                    return aLen - bLen;
                });
                const root = blocks[0] || document;
                const selects = Array.from(root.querySelectorAll('select')).filter((el) => isVisible(el));
                if (!selects.length) return '';

                const periodSelect =
                    selects.find((el) => isPeriodControl(el))
                    || selects.find((el) => Array.from(el.options || []).some((option) => optionMatches(option.textContent || option.label || '', option.value || '')))
                    || selects[2]
                    || selects[selects.length - 1]
                    || null;
                if (!periodSelect) return '';

                const options = Array.from(periodSelect.options || []);
                const usable = options
                    .map((option, index) => ({
                        option,
                        index,
                        label: normalize(option.textContent || option.label || ''),
                        value: normalize(option.value || ''),
                    }))
                    .filter((item) => !isPlaceholder(item.label, item.value));
                if (!usable.length) return '';

                let target = usable.find((item) => optionMatches(item.label, item.value)) || null;
                if (!target && Number.isInteger(monthIndex) && monthIndex >= 0 && monthIndex < usable.length) {
                    target = usable[monthIndex];
                }
                if (!target) return '';

                try { periodSelect.selectedIndex = target.index; } catch (e) {}
                if (target.option && target.option.value !== undefined) {
                    try { periodSelect.value = target.option.value; } catch (e) {}
                }
                for (const eventName of ['input', 'change', 'blur']) {
                    try { periodSelect.dispatchEvent(new Event(eventName, { bubbles: true, cancelable: true })); } catch (e) {}
                }
                try { periodSelect.blur(); } catch (e) {}
                if (window.angular) {
                    try {
                        const ngEl = window.angular.element(periodSelect);
                        ngEl.triggerHandler('change');
                        const scope = (ngEl.scope && ngEl.scope()) || (ngEl.isolateScope && ngEl.isolateScope());
                        if (scope && scope.$applyAsync) scope.$applyAsync();
                    } catch (e) {}
                }
                return normalize(target.option?.textContent || target.option?.label || target.option?.value || '');
            }""",
            [month_index, month_needles],
        )
    except Exception:
        return None
    text = str(selected or "").strip()
    return text or None


async def _set_quarter_from_returns_filter(page, expected_tokens: list[str]) -> str | None:
    if not expected_tokens:
        return None
    try:
        selected = await page.evaluate(
            """(rawNeedles) => {
                const normalize = (value) => (value || '').toString().replace(/\\s+/g, ' ').trim().toLowerCase();
                const compact = (value) => normalize(value).replace(/[^a-z0-9]/g, '');
                const needles = (rawNeedles || []).map(normalize).filter(Boolean);
                const compactNeedles = needles.map(compact).filter(Boolean);
                const isVisible = (el) => !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
                const resolveHint = (el) => normalize(
                    el.getAttribute('name')
                    || el.getAttribute('id')
                    || el.getAttribute('aria-label')
                    || el.getAttribute('formcontrolname')
                    || el.getAttribute('data-ng-model')
                    || el.getAttribute('ng-model')
                    || el.getAttribute('data-ng-options')
                    || el.getAttribute('ng-options')
                    || ''
                );
                const optionMatches = (option) => {
                    const label = normalize(option.textContent || option.label || '');
                    const value = normalize(option.value || '');
                    const labelCompact = compact(label);
                    const valueCompact = compact(value);
                    return needles.some((needle) => (
                        label === needle || value === needle || label.includes(needle) || value.includes(needle)
                    )) || compactNeedles.some((needle) => (
                        labelCompact === needle || valueCompact === needle || labelCompact.includes(needle) || valueCompact.includes(needle)
                    ));
                };

                const blocks = Array.from(document.querySelectorAll('form, section, div')).filter((block) => {
                    if (!isVisible(block)) return false;
                    const text = normalize(block.innerText || block.textContent || '');
                    return text.includes('financial year') && text.includes('quarter') && text.includes('period');
                });
                blocks.sort((a, b) => {
                    const aLen = normalize(a.innerText || a.textContent || '').length;
                    const bLen = normalize(b.innerText || b.textContent || '').length;
                    return aLen - bLen;
                });
                const root = blocks[0] || document;
                const selects = Array.from(root.querySelectorAll('select')).filter((el) => isVisible(el));
                if (!selects.length) return '';

                const quarterSelect =
                    selects.find((el) => resolveHint(el).includes('quarter'))
                    || selects.find((el) => Array.from(el.options || []).some((option) => optionMatches(option)))
                    || selects[1]
                    || selects[0]
                    || null;
                if (!quarterSelect) return '';

                const options = Array.from(quarterSelect.options || []);
                const index = options.findIndex((option) => optionMatches(option));
                if (index < 0) return '';
                try { quarterSelect.selectedIndex = index; } catch (e) {}
                const selectedOption = options[index];
                if (selectedOption && selectedOption.value !== undefined) {
                    try { quarterSelect.value = selectedOption.value; } catch (e) {}
                }
                for (const eventName of ['input', 'change', 'blur']) {
                    try { quarterSelect.dispatchEvent(new Event(eventName, { bubbles: true, cancelable: true })); } catch (e) {}
                }
                try { quarterSelect.blur(); } catch (e) {}
                if (window.angular) {
                    try {
                        const ngEl = window.angular.element(quarterSelect);
                        ngEl.triggerHandler('change');
                        const scope = (ngEl.scope && ngEl.scope()) || (ngEl.isolateScope && ngEl.isolateScope());
                        if (scope && scope.$applyAsync) scope.$applyAsync();
                    } catch (e) {}
                }
                return normalize(selectedOption?.textContent || selectedOption?.label || selectedOption?.value || '');
            }""",
            expected_tokens,
        )
    except Exception:
        return None

    text = str(selected or "").strip()
    return text or None


async def _select_period_via_mon_locator(page, expected_tokens: list[str], timeout: int = 5000) -> str | None:
    if not expected_tokens:
        return None
    selectors = [
        "form:has-text('Financial Year'):has-text('Quarter'):has-text('Period') select[name='mon']",
        "form:has-text('Financial Year'):has-text('Quarter'):has-text('Period') select[data-ng-model*='reqmonth' i]",
        "form:has-text('Financial Year'):has-text('Quarter'):has-text('Period') select[ng-model*='reqmonth' i]",
        "form:has-text('Financial Year'):has-text('Quarter'):has-text('Period') select[data-ng-options*='item.month' i]",
        "select[name='mon']",
        "select[data-ng-model*='reqmonth' i]",
        "select[ng-model*='reqmonth' i]",
        "select[data-ng-options*='item.month' i]",
    ]
    click_labels: list[str] = []
    for token in expected_tokens:
        label = str(token or "").strip()
        if not label:
            continue
        if not re.search(r"[A-Za-z]", label):
            continue
        if len(label) < 3:
            continue
        if label not in click_labels:
            click_labels.append(label)
    if click_labels:
        selected_via_click = await _select_non_native_dropdown_option(
            page,
            [*selectors, "#mon", "select#mon", "select[name='mon']"],
            click_labels,
            timeout=max(3500, timeout),
        )
        if selected_via_click and _option_matches_expected(selected_via_click, selected_via_click, expected_tokens):
            return selected_via_click

    for selector in selectors:
        try:
            group = page.locator(selector)
            count = await group.count()
        except Exception:
            continue
        for index in range(count):
            locator = group.nth(index)
            try:
                await locator.wait_for(state="visible", timeout=max(1000, timeout // 2))
            except Exception:
                continue
            try:
                options = await locator.evaluate(
                    """(el) => Array.from(el.options || []).map((option) => ({
                        value: (option.value || '').trim(),
                        label: ((option.textContent || option.label || '').replace(/\\s+/g, ' ').trim())
                    }))"""
                )
            except Exception:
                continue
            if not isinstance(options, list):
                continue

            target_label = ""
            target_value = ""
            for option in options:
                if not isinstance(option, dict):
                    continue
                label = str(option.get("label") or "").strip()
                value = str(option.get("value") or "").strip()
                if not label and not value:
                    continue
                if _option_matches_expected(label, value, expected_tokens):
                    target_label = label
                    target_value = value
                    break
            if not target_label and not target_value:
                continue

            try:
                if target_value:
                    await locator.select_option(value=target_value, timeout=timeout)
                else:
                    await locator.select_option(label=target_label, timeout=timeout)
                return target_label or target_value
            except Exception:
                try:
                    await locator.select_option(label=target_label, timeout=timeout)
                    return target_label
                except Exception:
                    continue
    return None


async def _select_quarter_via_qtr_locator(page, expected_tokens: list[str], timeout: int = 5000) -> str | None:
    if not expected_tokens:
        return None
    selectors = [
        "form:has-text('Financial Year'):has-text('Quarter'):has-text('Period') select[name='qtr']",
        "form:has-text('Financial Year'):has-text('Quarter'):has-text('Period') select[data-ng-model*='reqquarter' i]",
        "form:has-text('Financial Year'):has-text('Quarter'):has-text('Period') select[ng-model*='reqquarter' i]",
        "form:has-text('Financial Year'):has-text('Quarter'):has-text('Period') select[data-ng-options*='item.quarter' i]",
        "select[name='qtr']",
        "select[data-ng-model*='reqquarter' i]",
        "select[ng-model*='reqquarter' i]",
        "select[data-ng-options*='item.quarter' i]",
    ]
    for selector in selectors:
        try:
            group = page.locator(selector)
            count = await group.count()
        except Exception:
            continue
        for index in range(count):
            locator = group.nth(index)
            try:
                await locator.wait_for(state="visible", timeout=max(1000, timeout // 2))
            except Exception:
                continue
            try:
                options = await locator.evaluate(
                    """(el) => Array.from(el.options || []).map((option) => ({
                        value: (option.value || '').trim(),
                        label: ((option.textContent || option.label || '').replace(/\\s+/g, ' ').trim())
                    }))"""
                )
            except Exception:
                continue
            if not isinstance(options, list):
                continue

            target_label = ""
            target_value = ""
            for option in options:
                if not isinstance(option, dict):
                    continue
                label = str(option.get("label") or "").strip()
                value = str(option.get("value") or "").strip()
                if not label and not value:
                    continue
                if _option_matches_expected(label, value, expected_tokens):
                    target_label = label
                    target_value = value
                    break
            if not target_label and not target_value:
                continue

            try:
                if target_value:
                    await locator.select_option(value=target_value, timeout=timeout)
                else:
                    await locator.select_option(label=target_label, timeout=timeout)
                return target_label or target_value
            except Exception:
                try:
                    await locator.select_option(label=target_label, timeout=timeout)
                    return target_label
                except Exception:
                    continue
    return None


async def _read_selected_dashboard_financial_year_text(page) -> str | None:
    try:
        selected = await page.evaluate(
            """() => {
                const normalize = (value) => (value || '').toString().replace(/\\s+/g, ' ').trim();
                const isVisible = (el) => !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
                const hintOf = (el) => normalize([
                    el.getAttribute('name') || '',
                    el.getAttribute('id') || '',
                    el.getAttribute('aria-label') || '',
                    el.getAttribute('formcontrolname') || '',
                    el.getAttribute('data-ng-model') || '',
                    el.getAttribute('ng-model') || '',
                    el.getAttribute('data-ng-options') || '',
                    el.getAttribute('ng-options') || '',
                ].join(' ')).toLowerCase();
                const blocks = Array.from(document.querySelectorAll('form, section, div')).filter((block) => {
                    if (!isVisible(block)) return false;
                    const text = normalize(block.innerText || block.textContent || '').toLowerCase();
                    return text.includes('financial year') && text.includes('quarter') && text.includes('period');
                });
                blocks.sort((a, b) => {
                    const aLen = normalize(a.innerText || a.textContent || '').length;
                    const bLen = normalize(b.innerText || b.textContent || '').length;
                    return aLen - bLen;
                });
                const root = blocks[0] || document;
                const selects = Array.from(root.querySelectorAll('select')).filter((el) => isVisible(el) && !el.disabled);
                if (!selects.length) return '';
                const fySelect =
                    selects.find((el) => {
                        const hint = hintOf(el);
                        return hint.includes('fin') || hint.includes('year') || hint.includes('fy');
                    })
                    || selects[0]
                    || null;
                if (!fySelect) return '';
                const selectedOption =
                    fySelect.options && fySelect.selectedIndex >= 0
                        ? fySelect.options[fySelect.selectedIndex]
                        : null;
                if (!selectedOption) return '';
                return normalize(selectedOption.textContent || selectedOption.label || fySelect.value || '');
            }"""
        )
    except Exception:
        return None
    text = str(selected or "").strip()
    return text or None


async def _read_selected_quarter_text(page) -> str | None:
    try:
        selected = await page.evaluate(
            """() => {
                const normalize = (value) => (value || '').toString().replace(/\\s+/g, ' ').trim();
                const isVisible = (el) => !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
                const resolveHint = (el) => normalize(
                    el.getAttribute('name')
                    || el.getAttribute('id')
                    || el.getAttribute('aria-label')
                    || el.getAttribute('formcontrolname')
                    || el.getAttribute('data-ng-model')
                    || el.getAttribute('ng-model')
                    || el.getAttribute('data-ng-options')
                    || el.getAttribute('ng-options')
                    || ''
                ).toLowerCase();

                const blocks = Array.from(document.querySelectorAll('form, section, div')).filter((block) => {
                    if (!isVisible(block)) return false;
                    const text = normalize(block.innerText || block.textContent || '').toLowerCase();
                    return text.includes('financial year') && text.includes('quarter') && text.includes('period');
                });
                blocks.sort((a, b) => {
                    const aLen = normalize(a.innerText || a.textContent || '').length;
                    const bLen = normalize(b.innerText || b.textContent || '').length;
                    return aLen - bLen;
                });
                const root = blocks[0] || document;
                const selects = Array.from(root.querySelectorAll('select')).filter((el) => isVisible(el));
                if (!selects.length) return '';
                const quarterSelect =
                    selects.find((el) => {
                        const hint = resolveHint(el);
                        return hint.includes('quarter') || hint.includes('reqquarter') || hint === 'qtr';
                    })
                    || selects[1]
                    || selects[0]
                    || null;
                if (!quarterSelect) return '';
                const selectedOption =
                    quarterSelect.options && quarterSelect.selectedIndex >= 0
                        ? quarterSelect.options[quarterSelect.selectedIndex]
                        : null;
                if (!selectedOption) return '';
                return normalize(selectedOption.textContent || selectedOption.label || quarterSelect.value || '');
            }"""
        )
    except Exception:
        return None
    text = str(selected or "").strip()
    return text or None


async def _read_selected_period_text(page) -> str | None:
    try:
        selected = await page.evaluate(
            """() => {
                const normalize = (value) => (value || '').toString().replace(/\\s+/g, ' ').trim();
                const isVisible = (el) => !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
                const resolveHint = (el) => normalize(
                    el.getAttribute('name')
                    || el.getAttribute('id')
                    || el.getAttribute('aria-label')
                    || el.getAttribute('formcontrolname')
                    || ''
                ).toLowerCase();

                const blocks = Array.from(document.querySelectorAll('form, section, div')).filter((block) => {
                    if (!isVisible(block)) return false;
                    const text = normalize(block.innerText || block.textContent || '').toLowerCase();
                    return text.includes('financial year') && text.includes('quarter') && text.includes('period');
                });
                blocks.sort((a, b) => {
                    const aLen = normalize(a.innerText || a.textContent || '').length;
                    const bLen = normalize(b.innerText || b.textContent || '').length;
                    return aLen - bLen;
                });
                const root = blocks[0] || document;
                const selects = Array.from(root.querySelectorAll('select')).filter((el) => isVisible(el));
                if (!selects.length) return '';
                const periodSelect =
                    selects.find((el) => {
                        const hint = resolveHint(el);
                        return hint.includes('period') || hint.includes('month') || hint.includes('tax') || hint.includes('ret');
                    })
                    || selects[2]
                    || selects[selects.length - 1]
                    || null;
                if (!periodSelect) return '';
                const selectedOption =
                    periodSelect.options && periodSelect.selectedIndex >= 0
                        ? periodSelect.options[periodSelect.selectedIndex]
                        : null;
                if (!selectedOption) return '';
                return normalize(selectedOption.textContent || selectedOption.label || periodSelect.value || '');
            }"""
        )
    except Exception:
        return None

    text = str(selected or "").strip()
    if not text:
        return None
    if _normalize_matching_token(text) in SELECT_PLACEHOLDER_TOKENS:
        return None
    return text


async def _dashboard_has_quarter_control(page) -> bool:
    try:
        return bool(
            await page.evaluate(
                """() => {
                    const normalize = (value) => (value || '').toString().replace(/\\s+/g, ' ').trim().toLowerCase();
                    const isVisible = (el) => !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
                    const selects = Array.from(document.querySelectorAll('select')).filter((el) => isVisible(el) && !el.disabled);
                    return selects.some((el) => {
                        const attrs = [
                            el.getAttribute('name') || '',
                            el.getAttribute('id') || '',
                            el.getAttribute('aria-label') || '',
                            el.getAttribute('formcontrolname') || '',
                            el.getAttribute('data-ng-model') || '',
                            el.getAttribute('ng-model') || '',
                            el.getAttribute('data-ng-options') || '',
                            el.getAttribute('ng-options') || '',
                        ].join(' ');
                        const hint = normalize(attrs);
                        if (hint.includes('quarter') || hint.includes('qtr')) return true;
                        return Array.from(el.options || []).some((option) => {
                            const text = normalize(option.textContent || option.label || option.value || '');
                            return text.includes('quarter') || /^q[1-4]$/.test(text) || /apr.*jun|jul.*sep|oct.*dec|jan.*mar/.test(text);
                        });
                    });
                }"""
            )
        )
    except Exception:
        return False


async def _select_period_with_fallback(
    page,
    month_label: str,
    financial_year: str | None = None,
    quarter_key: str | None = None,
    timeout: int = 7000,
) -> str | None:
    month_candidates = _month_selection_candidates(month_label, financial_year, quarter_key)

    async def _verified_period(selection_label: str | None, method_name: str) -> str | None:
        if not selection_label:
            return None
        await asyncio.sleep(0.8)
        selected_text = await _read_selected_period_text(page)
        if selected_text and _option_matches_expected(selected_text, selected_text, month_candidates):
            return selected_text
        # GST's Angular dashboard can briefly accept a value and then reset it to the previous month.
        # Treat that as an unverified selection so the next, stricter strategy can try.
        return None

    if quarter_key:
        selected_by_order = await _set_period_from_quarter_month_order(
            page,
            quarter_key=quarter_key,
            month_label=month_label,
        )
        verified_by_order = await _verified_period(selected_by_order, "quarter month order")
        if verified_by_order:
            return verified_by_order

    month_click_labels = _month_label_candidates(month_label)
    selected_via_click = await _select_non_native_dropdown_option(
        page,
        [
            "select[name='mon']",
            "select[id='mon']",
            "select[data-ng-model*='reqmonth' i]",
            "select[ng-model*='reqmonth' i]",
            "select[name*='period' i]",
            "select[id*='period' i]",
            "select[name*='month' i]",
            "select[id*='month' i]",
            "select",
        ],
        month_click_labels,
        timeout=max(5000, timeout),
    )
    verified_via_click = await _verified_period(selected_via_click, "dropdown click")
    if verified_via_click:
        return verified_via_click

    selected_via_mon = await _select_period_via_mon_locator(page, month_candidates, timeout=max(5000, timeout))
    verified_via_mon = await _verified_period(selected_via_mon, "mon locator")
    if verified_via_mon:
        return verified_via_mon

    selected_in_block = await _set_period_from_returns_filter(page, month_candidates)
    verified_in_block = await _verified_period(selected_in_block, "returns filter")
    if verified_in_block:
        return verified_in_block

    forced_first = await _force_set_returns_filters(page, [], month_candidates)
    if forced_first:
        selected_text = await _read_selected_period_text(page)
        if selected_text and _option_matches_expected(selected_text, selected_text, month_candidates):
            return selected_text

    selected = await _select_option_strict(
        page,
        list((*PERIOD_SELECTORS, "select")),
        month_candidates,
        timeout=timeout,
    )
    verified_selected = await _verified_period(selected, "strict select")
    if verified_selected:
        return verified_selected

    options = await _list_select_options(
        page,
        PERIOD_SELECTORS,
        timeout=max(2500, timeout // 2),
        expected_tokens=month_candidates,
        include_generic_select=True,
    )
    if options:
        for choice in options:
            label = str(choice.get("label") or "").strip()
            value = str(choice.get("value") or "").strip()
            if _option_matches_expected(label, value, month_candidates):
                selected_choice = await _select_option_from_choice(
                    page,
                    list((*PERIOD_SELECTORS, "select")),
                    choice,
                    timeout=timeout,
                )
                verified_choice = await _verified_period(selected_choice, "option choice")
                if verified_choice:
                    return verified_choice

    forced = await _force_set_returns_filters(page, [], month_candidates)
    if forced:
        selected_text = await _read_selected_period_text(page)
        if selected_text and _option_matches_expected(selected_text, selected_text, month_candidates):
            return selected_text
        return month_label

    selected_text = await _read_selected_period_text(page)
    if selected_text and _option_matches_expected(selected_text, selected_text, month_candidates):
        return selected_text
    return None


async def _wait_for_period_options_ready(
    page,
    expected_tokens: list[str] | None = None,
    timeout_ms: int = 9000,
) -> bool:
    deadline = time.monotonic() + (timeout_ms / 1000.0)
    while time.monotonic() < deadline:
        options = await _list_select_options(
            page,
            PERIOD_SELECTORS,
            timeout=2000,
            expected_tokens=expected_tokens,
            include_generic_select=True,
        )
        if options:
            return True
        await asyncio.sleep(0.35)
    return False


async def _force_set_returns_filters(page, quarter_labels: list[str], month_labels: list[str]) -> bool:
    quarter_tokens = [item for item in quarter_labels if item and item.strip()]
    month_tokens = [item for item in month_labels if item and item.strip()]
    if not quarter_tokens and not month_tokens:
        return False
    try:
        return bool(
            await page.evaluate(
                """([quarterNeedles, monthNeedles]) => {
                    const normalize = (value) => (value || '').toString().replace(/\\s+/g, ' ').trim().toLowerCase();
                    const compact = (value) => normalize(value).replace(/[^a-z0-9]/g, '');
                    const isVisible = (el) => !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
                    const needlesQuarter = (quarterNeedles || []).map(normalize).filter(Boolean);
                    const needlesMonth = (monthNeedles || []).map(normalize).filter(Boolean);
                    const compactQuarter = needlesQuarter.map(compact).filter(Boolean);
                    const compactMonth = needlesMonth.map(compact).filter(Boolean);

                    const resolveHint = (el) => normalize(
                        el.getAttribute('name')
                        || el.getAttribute('id')
                        || el.getAttribute('aria-label')
                        || el.getAttribute('formcontrolname')
                        || ''
                    );
                    const blocks = Array.from(document.querySelectorAll('form, section, div')).filter((block) => {
                        if (!isVisible(block)) return false;
                        const text = normalize(block.innerText || block.textContent || '');
                        return text.includes('financial year') && text.includes('quarter') && text.includes('period');
                    });
                    blocks.sort((a, b) => {
                        const aLen = normalize(a.innerText || a.textContent || '').length;
                        const bLen = normalize(b.innerText || b.textContent || '').length;
                        return aLen - bLen;
                    });
                    const root = blocks[0] || document;
                    const allSelects = Array.from(root.querySelectorAll('select')).filter((el) => isVisible(el));
                    if (!allSelects.length) return false;

                    const optionMatches = (option, needles, compactNeedles) => {
                        const label = normalize(option.textContent || option.label || '');
                        const value = normalize(option.value || '');
                        const labelCompact = compact(label);
                        const valueCompact = compact(value);
                        return needles.some((needle) => (
                            label === needle || value === needle || label.includes(needle) || value.includes(needle)
                        )) || compactNeedles.some((needle) => (
                            labelCompact === needle || valueCompact === needle || labelCompact.includes(needle) || valueCompact.includes(needle)
                        ));
                    };
                    const hasOption = (selectEl, needles, compactNeedles) => {
                        if (!selectEl || !needles.length) return false;
                        return Array.from(selectEl.options || []).some((option) => optionMatches(option, needles, compactNeedles));
                    };
                    const quarterSelect =
                        allSelects.find((el) => resolveHint(el).includes('quarter'))
                        || allSelects.find((el) => hasOption(el, needlesQuarter, compactQuarter))
                        || allSelects[1]
                        || allSelects[0]
                        || null;
                    const periodSelect =
                        allSelects.find((el) => hasOption(el, needlesMonth, compactMonth))
                        ||
                        allSelects.find((el) => {
                            const hint = resolveHint(el);
                            return hint.includes('period') || hint.includes('month') || hint.includes('tax') || hint.includes('ret');
                        })
                        || allSelects[2]
                        || allSelects[allSelects.length - 1]
                        || null;

                    const setFromNeedles = (selectEl, needles) => {
                        if (!selectEl || !needles.length) return false;
                        const options = Array.from(selectEl.options || []);
                        if (!options.length) return false;
                        let targetIndex = -1;
                        const compactNeedles = needles.map(compact).filter(Boolean);
                        for (const needle of needles) {
                            targetIndex = options.findIndex((option) => optionMatches(option, [needle], compactNeedles));
                            if (targetIndex >= 0) break;
                        }
                        if (targetIndex < 0) return false;
                        try { selectEl.selectedIndex = targetIndex; } catch (e) {}
                        const targetOption = options[targetIndex];
                        if (targetOption && targetOption.value !== undefined) {
                            try { selectEl.value = targetOption.value; } catch (e) {}
                        }
                        const events = ['input', 'change', 'blur'];
                        for (const eventName of events) {
                            try { selectEl.dispatchEvent(new Event(eventName, { bubbles: true, cancelable: true })); } catch (e) {}
                        }
                        try { selectEl.blur(); } catch (e) {}

                        if (window.angular) {
                            try {
                                const ngEl = window.angular.element(selectEl);
                                ngEl.triggerHandler('change');
                                const scope = (ngEl.scope && ngEl.scope()) || (ngEl.isolateScope && ngEl.isolateScope());
                                if (scope && scope.$applyAsync) {
                                    scope.$applyAsync();
                                }
                            } catch (e) {}
                        }
                        return true;
                    };

                    const quarterOk = !needlesQuarter.length || setFromNeedles(quarterSelect, needlesQuarter);
                    const monthOk = !needlesMonth.length || setFromNeedles(periodSelect, needlesMonth);
                    return !!(quarterOk && monthOk);
                }""",
                [quarter_tokens, month_tokens],
            )
        )
    except Exception:
        return False


async def _stabilize_returns_filter_controls(page, timeout_ms: int = 3000) -> bool:
    deadline = time.monotonic() + (max(timeout_ms, 500) / 1000.0)
    while time.monotonic() < deadline:
        try:
            state = await page.evaluate(
                """() => {
                    const normalize = (value) => (value || '').toString().replace(/\\s+/g, ' ').trim().toLowerCase();
                    const isVisible = (el) => !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
                    const blocks = Array.from(document.querySelectorAll('form, section, div')).filter((block) => {
                        if (!isVisible(block)) return false;
                        const text = normalize(block.innerText || block.textContent || '');
                        return text.includes('financial year') && text.includes('quarter') && text.includes('period');
                    });
                    if (!blocks.length) {
                        return { found: false, quarterValue: '', periodValue: '', searchEnabled: false };
                    }
                    blocks.sort((a, b) => {
                        const aLen = normalize(a.innerText || a.textContent || '').length;
                        const bLen = normalize(b.innerText || b.textContent || '').length;
                        return aLen - bLen;
                    });
                    const block = blocks[0];
                    const selects = Array.from(block.querySelectorAll('select')).filter((el) => isVisible(el));
                    const events = ['input', 'change', 'blur'];
                    for (const select of selects) {
                        for (const eventName of events) {
                            try {
                                select.dispatchEvent(new Event(eventName, { bubbles: true, cancelable: true }));
                            } catch (e) {}
                        }
                    }

                    const resolveHint = (el) => normalize(
                        el.getAttribute('name')
                        || el.getAttribute('id')
                        || el.getAttribute('aria-label')
                        || el.getAttribute('formcontrolname')
                        || ''
                    );
                    const quarterSelect = selects.find((el) => resolveHint(el).includes('quarter')) || null;
                    const periodSelect =
                        selects.find((el) => {
                            const hint = resolveHint(el);
                            return hint.includes('period') || hint.includes('month') || hint.includes('tax');
                        }) || null;
                    const fallbackQuarter = quarterSelect || selects[1] || selects[0] || null;
                    const fallbackPeriod = periodSelect || selects[2] || selects[selects.length - 1] || null;

                    const quarterValue = fallbackQuarter ? normalize(fallbackQuarter.value || '') : '';
                    const periodValue = fallbackPeriod ? normalize(fallbackPeriod.value || '') : '';

                    const control = Array.from(
                        block.querySelectorAll('button, a, input[type=button], input[type=submit], [role=button]')
                    ).find((el) => {
                        if (!isVisible(el)) return false;
                        const text = normalize(
                            el.innerText
                            || el.textContent
                            || el.value
                            || el.getAttribute('aria-label')
                            || el.getAttribute('title')
                        );
                        return text === 'search' || text.includes('search');
                    });
                    const searchEnabled = !!(
                        control
                        && !control.disabled
                        && control.getAttribute('aria-disabled') !== 'true'
                        && !control.classList.contains('disabled')
                        && normalize(control.style?.pointerEvents || '') !== 'none'
                    );
                    return {
                        found: true,
                        quarterValue,
                        periodValue,
                        searchEnabled,
                    };
                }"""
            )
        except Exception:
            await asyncio.sleep(0.15)
            continue

        if not isinstance(state, dict):
            await asyncio.sleep(0.15)
            continue
        quarter_value = str(state.get("quarterValue") or "").strip()
        period_value = str(state.get("periodValue") or "").strip()
        search_enabled = bool(state.get("searchEnabled"))
        if quarter_value and period_value and search_enabled:
            return True
        await asyncio.sleep(0.2)
    return False


async def _trigger_dashboard_search_via_angular(page) -> bool:
    try:
        return bool(
            await page.evaluate(
                """() => {
                    if (!window.angular) return false;
                    const normalize = (value) => (value || '').toString().replace(/\\s+/g, ' ').trim().toLowerCase();
                    const isVisible = (el) => !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
                    const blocks = Array.from(document.querySelectorAll('form, section, div')).filter((block) => {
                        if (!isVisible(block)) return false;
                        const text = normalize(block.innerText || block.textContent || '');
                        return text.includes('financial year') && text.includes('quarter') && text.includes('period');
                    });
                    const block = blocks[0];
                    if (!block) return false;

                    const controls = Array.from(
                        block.querySelectorAll('button, a, input[type=button], input[type=submit], [role=button]')
                    ).filter((el) => {
                        if (!isVisible(el)) return false;
                        const text = normalize(
                            el.innerText || el.textContent || el.value || el.getAttribute('aria-label') || el.getAttribute('title')
                        );
                        return text === 'search' || text.includes('search');
                    });
                    const target = controls[0] || null;
                    if (!target) return false;

                    const ngEl = window.angular.element(target);
                    const scope = (ngEl.scope && ngEl.scope()) || (ngEl.isolateScope && ngEl.isolateScope());
                    const expr = (
                        target.getAttribute('ng-click')
                        || target.getAttribute('data-ng-click')
                        || ''
                    ).trim();

                    if (scope && expr) {
                        try {
                            if (scope.$applyAsync) {
                                scope.$applyAsync(() => {
                                    try { scope.$eval(expr); } catch (e) {}
                                });
                            } else if (scope.$apply) {
                                scope.$apply(() => {
                                    try { scope.$eval(expr); } catch (e) {}
                                });
                            } else {
                                try { scope.$eval(expr); } catch (e) {}
                            }
                            return true;
                        } catch (e) {}
                    }

                    const maybeScope = scope || (window.angular.element(block).scope && window.angular.element(block).scope());
                    if (maybeScope && typeof maybeScope.finprd === 'function') {
                        try {
                            if (maybeScope.$applyAsync) {
                                maybeScope.$applyAsync(() => {
                                    try { maybeScope.finprd(); } catch (e) {}
                                });
                            } else {
                                maybeScope.finprd();
                            }
                            return true;
                        } catch (e) {}
                    }
                    return false;
                }"""
            )
        )
    except Exception:
        return False


async def _force_submit_returns_filter_form(page) -> bool:
    try:
        return bool(
            await page.evaluate(
                """() => {
                    const normalize = (value) => (value || '').toString().replace(/\\s+/g, ' ').trim().toLowerCase();
                    const isVisible = (el) => !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
                    const blocks = Array.from(document.querySelectorAll('form, section, div')).filter((block) => {
                        if (!isVisible(block)) return false;
                        const text = normalize(block.innerText || block.textContent || '');
                        return text.includes('financial year') && text.includes('quarter') && text.includes('period');
                    });
                    const block = blocks[0];
                    if (!block) return false;
                    const form = block.closest('form') || block.querySelector('form');
                    if (!form) return false;
                    try {
                        if (typeof form.requestSubmit === 'function') form.requestSubmit();
                        else form.submit();
                        return true;
                    } catch (e) {
                        return false;
                    }
                }"""
            )
        )
    except Exception:
        return False


async def _click_search_button_dom(page) -> bool:
    try:
        return bool(
            await page.evaluate(
                """() => {
                    const normalize = (value) => (value || '').toString().replace(/\\s+/g, ' ').trim().toLowerCase();
                    const isVisible = (el) => !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
                    const controlsSelector = 'button, a, input[type=button], input[type=submit], [role=button]';
                    const getControlText = (control) => normalize(
                        control.innerText
                        || control.textContent
                        || control.value
                        || control.getAttribute('aria-label')
                        || control.getAttribute('title')
                    );
                    const invokeAngularClick = (control) => {
                        try {
                            if (!window.angular || !control) return;
                            const ngEl = window.angular.element(control);
                            try { ngEl.triggerHandler('click'); } catch (e) {}
                            const scope = (ngEl.scope && ngEl.scope()) || (ngEl.isolateScope && ngEl.isolateScope());
                            if (!scope) return;
                            const ngExpr = (
                                control.getAttribute('ng-click')
                                || control.getAttribute('data-ng-click')
                                || ''
                            ).trim();
                            if (!ngExpr) {
                                if (scope.$applyAsync) scope.$applyAsync();
                                return;
                            }
                            const fnMatch = ngExpr.match(/^\\s*([a-zA-Z_$][\\w$]*)\\s*\\(/);
                            if (fnMatch && typeof scope[fnMatch[1]] === 'function') {
                                const fnName = fnMatch[1];
                                if (scope.$applyAsync) {
                                    scope.$applyAsync(() => {
                                        try { scope[fnName](); } catch (e) {}
                                    });
                                } else {
                                    try { scope[fnName](); } catch (e) {}
                                }
                                return;
                            }
                            if (scope.$applyAsync) scope.$applyAsync();
                        } catch (e) {}
                    };
                    const clickControl = (control) => {
                        try { control.focus(); } catch (e) {}
                        try { control.scrollIntoView({ block: 'center', inline: 'center' }); } catch (e) {}
                        const events = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'];
                        for (const eventName of events) {
                            try {
                                control.dispatchEvent(new MouseEvent(eventName, { bubbles: true, cancelable: true, view: window }));
                            } catch (e) {}
                        }
                        try { control.click(); } catch (e) {}
                        invokeAngularClick(control);
                    };
                    const isDisabled = (control) =>
                        !!(
                            control.disabled
                            || control.getAttribute('aria-disabled') === 'true'
                            || control.classList.contains('disabled')
                            || normalize(control.style?.pointerEvents || '') === 'none'
                        );

                    // Highest priority: Search button near period/month select in same row/container.
                    const periodSelect = Array.from(document.querySelectorAll('select')).find((el) => {
                        if (!isVisible(el)) return false;
                        const hint = normalize(
                            el.getAttribute('name')
                            || el.getAttribute('id')
                            || el.getAttribute('aria-label')
                            || el.getAttribute('formcontrolname')
                            || ''
                        );
                        return hint.includes('period') || hint.includes('month');
                    });
                    if (periodSelect) {
                        const containers = [
                            periodSelect.closest('tr'),
                            periodSelect.closest('div'),
                            periodSelect.closest('section'),
                            periodSelect.closest('form'),
                            periodSelect.parentElement,
                        ].filter(Boolean);
                        for (const container of containers) {
                            const controls = Array.from(container.querySelectorAll(controlsSelector));
                            const target = controls.find((control) => {
                                if (!isVisible(control) || isDisabled(control)) return false;
                                const text = getControlText(control);
                                return text === 'search' || text.includes('search');
                            });
                            if (target) {
                                clickControl(target);
                                return true;
                            }
                        }
                    }

                    // Prefer the search button inside the returns filter block containing
                    // Financial Year + Quarter + Period labels.
                    const blocks = Array.from(document.querySelectorAll('form, section, div')).filter((block) => {
                        if (!isVisible(block)) return false;
                        const text = normalize(block.innerText || block.textContent || '');
                        return text.includes('financial year') && text.includes('quarter') && text.includes('period');
                    });
                    for (const block of blocks) {
                        const inBlock = Array.from(block.querySelectorAll(controlsSelector));
                        const targetInBlock = inBlock.find((control) => {
                            if (!isVisible(control) || isDisabled(control)) return false;
                            const text = getControlText(control);
                            return text === 'search' || text.includes('search');
                        });
                        if (targetInBlock) {
                            clickControl(targetInBlock);
                            return true;
                        }
                    }

                    // Global fallback but explicitly avoid header/nav search menus.
                    const controls = Array.from(document.querySelectorAll(controlsSelector));
                    const target = controls.find((control) => {
                        if (!isVisible(control) || isDisabled(control)) return false;
                        if (control.closest('header, nav, .navbar, .topnav, .menu')) return false;
                        const text = getControlText(control);
                        return text === 'search' || text.includes('search');
                    });
                    if (!target) return false;
                    clickControl(target);
                    return true;
                }"""
            )
        )
    except Exception:
        return False


async def _click_search_button_srchbtn(page, timeout: int = 6000) -> bool:
    selectors = [
        "button.btn.btn-primary.srchbtn:visible",
        "button.srchbtn:visible",
        "input[type='submit'].srchbtn:visible",
        "input[type='button'].srchbtn:visible",
        ".srchbtn:visible",
        "xpath=//button[contains(concat(' ', normalize-space(@class), ' '), ' srchbtn ')]",
        "xpath=//input[contains(concat(' ', normalize-space(@class), ' '), ' srchbtn ')]",
    ]
    for selector in selectors:
        try:
            locator = page.locator(selector).first
            await locator.wait_for(state="visible", timeout=timeout)
            disabled = await locator.evaluate(
                "(el) => !!(el.disabled || el.getAttribute('aria-disabled') === 'true' || el.classList.contains('disabled'))"
            )
            if disabled:
                continue
            try:
                await locator.scroll_into_view_if_needed(timeout=1000)
            except Exception:
                pass
            try:
                await locator.click(timeout=1500, force=True)
                return True
            except Exception:
                pass
            box = await locator.bounding_box()
            if box:
                await page.mouse.click(box["x"] + (box["width"] / 2), box["y"] + (box["height"] / 2))
                return True
        except Exception:
            continue

    # JS fallback: click srchbtn and submit nearest form.
    try:
        return bool(
            await page.evaluate(
                """() => {
                    const isVisible = (el) => !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
                    const btn = Array.from(document.querySelectorAll('button.srchbtn, input.srchbtn, .srchbtn')).find((el) => isVisible(el));
                    if (!btn) return false;
                    try { btn.focus(); } catch (e) {}
                    try { btn.click(); } catch (e) {}
                    try {
                        const form = btn.closest('form');
                        if (form) {
                            if (typeof form.requestSubmit === 'function') form.requestSubmit();
                            else form.submit();
                        }
                    } catch (e) {}
                    return true;
                }"""
            )
        )
    except Exception:
        return False


async def _click_search_button(page, timeout: int = 5000) -> bool:
    deadline = time.monotonic() + max(timeout, 1000) / 1000.0
    selectors = [
        "button.btn.btn-primary.srchbtn:visible",
        "button.srchbtn:visible",
        "input[type='submit'].srchbtn:visible",
        ".srchbtn:visible",
        "form:has-text('Financial Year'):has-text('Quarter'):has-text('Period') button.btn.btn-primary:visible:has-text('SEARCH')",
        "form:has-text('Financial Year'):has-text('Quarter'):has-text('Period') a.btn.btn-primary:visible:has-text('SEARCH')",
        "form:has-text('Financial Year'):has-text('Quarter'):has-text('Period') button:visible:has-text('SEARCH')",
        "form:has-text('Financial Year'):has-text('Quarter'):has-text('Period') a:visible:has-text('SEARCH')",
        "div:has-text('Financial Year'):has-text('Quarter'):has-text('Period') button.btn.btn-primary:visible:has-text('SEARCH')",
        "div:has-text('Financial Year'):has-text('Quarter'):has-text('Period') a.btn.btn-primary:visible:has-text('SEARCH')",
        "div:has-text('Financial Year'):has-text('Quarter'):has-text('Period') button:visible:has-text('SEARCH')",
        "div:has-text('Financial Year'):has-text('Quarter'):has-text('Period') a:visible:has-text('SEARCH')",
        "button.btn.btn-primary:visible:has-text('SEARCH')",
        "a.btn.btn-primary:visible:has-text('SEARCH')",
        "button.btn.btn-primary:visible:has-text('Search')",
        "a.btn.btn-primary:visible:has-text('Search')",
        "button:visible:has-text('Search')",
        "button:visible:has-text('SEARCH')",
        "a:visible:has-text('Search')",
        "a:visible:has-text('SEARCH')",
        "button[aria-label*='Search' i]:visible",
        "a[aria-label*='Search' i]:visible",
        "button[title*='Search' i]:visible",
        "a[title*='Search' i]:visible",
        "input[type='submit'][value*='Search' i]",
        "input[type='button'][value*='Search' i]",
    ]
    while time.monotonic() < deadline:
        remaining_ms = int((deadline - time.monotonic()) * 1000)
        per_try_timeout = max(400, min(1200, remaining_ms))
        clicked = False
        for selector in selectors:
            try:
                locator = page.locator(selector).first
                await locator.wait_for(state="visible", timeout=per_try_timeout)
                disabled = await locator.evaluate(
                    "(el) => !!(el.disabled || el.getAttribute('aria-disabled') === 'true' || el.classList.contains('disabled') || ((el.style && el.style.pointerEvents) || '').toLowerCase() === 'none')"
                )
                if disabled:
                    continue
                await locator.click(timeout=per_try_timeout, force=True)
                clicked = True
                break
            except Exception:
                continue
        if not clicked:
            clicked = await _click_search_button_dom(page)
        if clicked:
            await asyncio.sleep(0.25)
            return True
        await asyncio.sleep(0.35)

    # Final fallback: submit active form with Enter once.
    try:
        await page.keyboard.press("Enter")
        await asyncio.sleep(0.25)
        return await _click_search_button_dom(page)
    except Exception:
        return False


async def _click_search_button_hard(page, timeout: int = 7000) -> bool:
    # Hard fallback for GST Returns page: click SEARCH near Period field using strict locators.
    strict_selectors = [
        "xpath=//label[contains(translate(normalize-space(.),'abcdefghijklmnopqrstuvwxyz','ABCDEFGHIJKLMNOPQRSTUVWXYZ'),'PERIOD')]/following::button[contains(translate(normalize-space(.),'abcdefghijklmnopqrstuvwxyz','ABCDEFGHIJKLMNOPQRSTUVWXYZ'),'SEARCH')][1]",
        "xpath=//label[contains(translate(normalize-space(.),'abcdefghijklmnopqrstuvwxyz','ABCDEFGHIJKLMNOPQRSTUVWXYZ'),'PERIOD')]/following::a[contains(translate(normalize-space(.),'abcdefghijklmnopqrstuvwxyz','ABCDEFGHIJKLMNOPQRSTUVWXYZ'),'SEARCH')][1]",
        "xpath=//label[contains(translate(normalize-space(.),'abcdefghijklmnopqrstuvwxyz','ABCDEFGHIJKLMNOPQRSTUVWXYZ'),'PERIOD')]/following::input[contains(translate(@value,'abcdefghijklmnopqrstuvwxyz','ABCDEFGHIJKLMNOPQRSTUVWXYZ'),'SEARCH')][1]",
        "xpath=//label[contains(translate(normalize-space(.),'abcdefghijklmnopqrstuvwxyz','ABCDEFGHIJKLMNOPQRSTUVWXYZ'),'QUARTER')]/following::button[contains(translate(normalize-space(.),'abcdefghijklmnopqrstuvwxyz','ABCDEFGHIJKLMNOPQRSTUVWXYZ'),'SEARCH')][1]",
        "xpath=//label[contains(translate(normalize-space(.),'abcdefghijklmnopqrstuvwxyz','ABCDEFGHIJKLMNOPQRSTUVWXYZ'),'QUARTER')]/following::a[contains(translate(normalize-space(.),'abcdefghijklmnopqrstuvwxyz','ABCDEFGHIJKLMNOPQRSTUVWXYZ'),'SEARCH')][1]",
        "xpath=//h1[contains(translate(normalize-space(.),'abcdefghijklmnopqrstuvwxyz','ABCDEFGHIJKLMNOPQRSTUVWXYZ'),'FILE RETURNS')]/following::button[contains(translate(normalize-space(.),'abcdefghijklmnopqrstuvwxyz','ABCDEFGHIJKLMNOPQRSTUVWXYZ'),'SEARCH')][1]",
        "xpath=//h1[contains(translate(normalize-space(.),'abcdefghijklmnopqrstuvwxyz','ABCDEFGHIJKLMNOPQRSTUVWXYZ'),'FILE RETURNS')]/following::a[contains(translate(normalize-space(.),'abcdefghijklmnopqrstuvwxyz','ABCDEFGHIJKLMNOPQRSTUVWXYZ'),'SEARCH')][1]",
        "xpath=//h2[contains(translate(normalize-space(.),'abcdefghijklmnopqrstuvwxyz','ABCDEFGHIJKLMNOPQRSTUVWXYZ'),'FILE RETURNS')]/following::button[contains(translate(normalize-space(.),'abcdefghijklmnopqrstuvwxyz','ABCDEFGHIJKLMNOPQRSTUVWXYZ'),'SEARCH')][1]",
        "xpath=//h2[contains(translate(normalize-space(.),'abcdefghijklmnopqrstuvwxyz','ABCDEFGHIJKLMNOPQRSTUVWXYZ'),'FILE RETURNS')]/following::a[contains(translate(normalize-space(.),'abcdefghijklmnopqrstuvwxyz','ABCDEFGHIJKLMNOPQRSTUVWXYZ'),'SEARCH')][1]",
    ]
    for selector in strict_selectors:
        try:
            locator = page.locator(selector).first
            await locator.wait_for(state="visible", timeout=timeout)
            disabled = await locator.evaluate(
                "(el) => !!(el.disabled || el.getAttribute('aria-disabled') === 'true' || el.classList.contains('disabled') || ((el.style && el.style.pointerEvents) || '').toLowerCase() === 'none')"
            )
            if disabled:
                continue
            # Use mouse-click at center to bypass synthetic-event issues.
            box = await locator.bounding_box()
            if box:
                await page.mouse.click(box["x"] + (box["width"] / 2), box["y"] + (box["height"] / 2))
            try:
                await locator.click(timeout=1500, force=True)
            except Exception:
                pass
            await asyncio.sleep(0.2)
            return True
        except Exception:
            continue

    # Final JS form submit fallback from returns filter container.
    try:
        return bool(
            await page.evaluate(
                """() => {
                    const normalize = (value) => (value || '').toString().replace(/\\s+/g, ' ').trim().toLowerCase();
                    const isVisible = (el) => !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
                    const blocks = Array.from(document.querySelectorAll('form, section, div')).filter((block) => {
                        if (!isVisible(block)) return false;
                        const text = normalize(block.innerText || block.textContent || '');
                        return text.includes('financial year') && text.includes('quarter') && text.includes('period');
                    });
                    const block = blocks[0];
                    if (!block) return false;
                    const btn = Array.from(block.querySelectorAll('button, input[type=button], input[type=submit], a')).find((el) => {
                        if (!isVisible(el) || el.disabled) return false;
                        const text = normalize(el.innerText || el.textContent || el.value || el.getAttribute('title') || el.getAttribute('aria-label'));
                        return text.includes('search');
                    });
                    if (btn) {
                        try { btn.focus(); } catch (e) {}
                        try { btn.click(); } catch (e) {}
                        try {
                            if (window.angular) {
                                const ngEl = window.angular.element(btn);
                                try { ngEl.triggerHandler('click'); } catch (e) {}
                                const scope = (ngEl.scope && ngEl.scope()) || (ngEl.isolateScope && ngEl.isolateScope());
                                if (scope && scope.$applyAsync) scope.$applyAsync();
                            }
                        } catch (e) {}
                    }
                    const form = block.closest('form') || block.querySelector('form');
                    if (form) {
                        try {
                            if (typeof form.requestSubmit === 'function') form.requestSubmit();
                            else form.submit();
                        } catch (e) {}
                    }
                    return !!btn || !!form;
                }"""
            )
        )
    except Exception:
        return False


async def _wait_for_search_results_ready(page, timeout_ms: int = 15000) -> bool:
    deadline = time.monotonic() + (timeout_ms / 1000.0)
    while time.monotonic() < deadline:
        if await _session_expired_on_page(page):
            raise RuntimeError("Session Expired")
        if await _is_offline_download_page(page):
            return True
        detected = await _detect_available_return_types(page)
        if detected:
            return True
        if await _has_visible_text(
            page,
            [
                "no return filed",
                "empty return",
                "no records found",
                "no data found",
                "return not filed",
                "view",
                "download",
            ],
            timeout=600,
        ):
            return True
        try:
            await page.wait_for_load_state("networkidle", timeout=1500)
        except Exception:
            pass
        await asyncio.sleep(0.35)
    return False


async def _ensure_returns_dashboard_filters_before_search(
    run_id: str,
    page,
    *,
    financial_year: str | None,
    quarter: str,
    month: str,
) -> bool:
    portal_fy = _portal_financial_year_label(financial_year or "")
    fy_labels = _financial_year_label_candidates(portal_fy) + _financial_year_label_candidates(financial_year or "")
    quarter_candidates = _quarter_label_candidates(quarter)
    month_candidates = _month_selection_candidates(month, financial_year, quarter)

    for verify_attempt in range(1, 4):
        if portal_fy:
            actual_fy = await _read_selected_dashboard_financial_year_text(page)
            if not actual_fy or not _financial_year_labels_match(actual_fy, portal_fy):
                _update_automation_run(
                    run_id,
                    message=(
                        f"Financial Year before SEARCH mismatch. Expected {portal_fy}, "
                        f"portal shows {actual_fy or 'not selected'} (attempt {verify_attempt}/3)."
                    ),
                )
                await _select_financial_year_from_dashboard(page, fy_labels, timeout=6000)
                await asyncio.sleep(0.9)

        actual_quarter = await _read_selected_quarter_text(page)
        if quarter_candidates and not (
            actual_quarter
            and _option_matches_expected(actual_quarter, actual_quarter, quarter_candidates)
        ):
            _update_automation_run(
                run_id,
                message=(
                    f"Quarter before SEARCH mismatch. Expected {quarter}, "
                    f"portal shows {actual_quarter or 'not selected'} (attempt {verify_attempt}/3)."
                ),
            )
            selected_quarter = await _select_quarter_via_qtr_locator(page, quarter_candidates, timeout=7000)
            if not selected_quarter:
                selected_quarter = await _set_quarter_from_returns_filter(page, quarter_candidates)
            if not selected_quarter:
                selected_quarter = await _select_option_strict(
                    page,
                    list((*QUARTER_SELECTORS, "select")),
                    quarter_candidates,
                    timeout=7000,
                )
            await asyncio.sleep(0.8)
            await _wait_for_period_options_ready(page, expected_tokens=month_candidates, timeout_ms=7000)

        selected_period = await _select_period_with_fallback(
            page,
            month,
            financial_year,
            quarter,
            timeout=8000,
        )
        await _stabilize_returns_filter_controls(page, timeout_ms=3000)
        await asyncio.sleep(0.35)

        actual_fy = await _read_selected_dashboard_financial_year_text(page)
        actual_quarter = await _read_selected_quarter_text(page)
        actual_period = await _read_selected_period_text(page)

        fy_ok = not portal_fy or bool(actual_fy and _financial_year_labels_match(actual_fy, portal_fy))
        quarter_ok = not quarter_candidates or bool(
            actual_quarter
            and _option_matches_expected(actual_quarter, actual_quarter, quarter_candidates)
        )
        period_ok = bool(
            actual_period
            and _option_matches_expected(actual_period, actual_period, month_candidates)
        )

        _update_automation_run(
            run_id,
            message=(
                "GST selected values before SEARCH: "
                f"Financial Year={actual_fy or 'not selected'}, "
                f"Quarter={actual_quarter or 'not selected'}, "
                f"Period={actual_period or selected_period or 'not selected'}"
            ),
        )

        if fy_ok and quarter_ok and period_ok:
            return True

        _update_automation_run(
            run_id,
            message=(
                f"GST filter verification failed before SEARCH "
                f"(FY={fy_ok}, Quarter={quarter_ok}, Period={period_ok}). Retrying..."
            ),
        )
        await asyncio.sleep(0.8)

    debug_path = await _capture_page_debug(
        run_id,
        page,
        f"returns_dashboard_filter_verify_failed_{_safe_path_segment(quarter)}_{_safe_path_segment(month)}",
    )
    _update_automation_run(run_id, message=f"Returns Dashboard filter verification debug saved: {debug_path}")
    return False


async def _click_search_and_wait(
    run_id: str,
    page,
    *,
    quarter: str,
    month: str,
    financial_year: str | None = None,
    max_retries: int = 3,
) -> bool:
    quarter_candidates = _quarter_label_candidates(quarter)
    month_candidates = _month_selection_candidates(month, financial_year, quarter)
    for attempt in range(1, max_retries + 1):
        previous_url = (page.url or "").strip().lower()
        # Close any open dropdown/popper and blur active control so GST form value changes are committed.
        try:
            await page.keyboard.press("Escape")
        except Exception:
            pass
        try:
            await page.evaluate(
                """() => {
                    const active = document.activeElement;
                    if (active && typeof active.blur === 'function') active.blur();
                }"""
            )
        except Exception:
            pass
        await _force_set_returns_filters(page, quarter_candidates, month_candidates)
        await _stabilize_returns_filter_controls(page, timeout_ms=2500)
        await asyncio.sleep(0.2)
        filters_ready = await _ensure_returns_dashboard_filters_before_search(
            run_id,
            page,
            financial_year=financial_year,
            quarter=quarter,
            month=month,
        )
        if not filters_ready:
            _update_automation_run(
                run_id,
                message=f"Search retry {attempt}/{max_retries} for {quarter}/{month}: GST filters not ready.",
            )
            await asyncio.sleep(0.8)
            continue

        _update_automation_run(run_id, message="Auto-clicking Search button...")
        clicked = await _click_search_button_srchbtn(page, timeout=6000)
        if not clicked:
            _update_automation_run(run_id, message="srchbtn Search click failed. Trying strict Search click...")
        # On GST returns dashboard, strict locator click is more reliable than generic selectors.
        if not clicked:
            clicked = await _click_search_button_hard(page, timeout=7000)
        if not clicked:
            _update_automation_run(run_id, message="Strict Search click failed. Trying generic Search click...")
            clicked = await _click_search_button(page, timeout=7000)
        if not clicked:
            _update_automation_run(run_id, message="Generic Search click failed. Trying Enter key fallback...")
            try:
                await page.keyboard.press("Enter")
                await asyncio.sleep(0.25)
                clicked = await _click_search_button_dom(page)
            except Exception:
                clicked = False
        if not clicked:
            _update_automation_run(run_id, message="Trying Angular Search handler fallback...")
            clicked = await _trigger_dashboard_search_via_angular(page)
        if not clicked:
            _update_automation_run(run_id, message="Trying form-submit Search fallback...")
            clicked = await _force_submit_returns_filter_form(page)
        if clicked:
            try:
                await page.wait_for_url("**/returns/auth/gstr/**", timeout=4500)
            except Exception:
                pass
            try:
                await page.wait_for_load_state("networkidle", timeout=10000)
            except Exception:
                pass
            current_url = (page.url or "").strip().lower()
            if (
                current_url
                and current_url != previous_url
                and ("returns/auth/gstr/" in current_url or "returns/auth/" in current_url)
            ):
                _update_automation_run(run_id, message="Search navigation detected.")
                return True
            if await _is_offline_download_page(page):
                _update_automation_run(run_id, message="Offline download page opened after Search.")
                return True
            if await _wait_for_search_results_ready(page, timeout_ms=12000):
                _update_automation_run(run_id, message="Search results loaded.")
                return True

        _update_automation_run(
            run_id,
            message=f"Search retry {attempt}/{max_retries} for {quarter}/{month}...",
        )
        await asyncio.sleep(0.6)
    try:
        debug_path = await _capture_page_debug(run_id, page, f"search_click_failed_{quarter}_{month}")
        _update_automation_run(run_id, message=f"Search click debug saved: {debug_path}")
    except Exception:
        pass
    return False


async def _click_card_action_dom(page, return_labels: list[str], action_labels: list[str]) -> bool:
    try:
        return bool(
            await page.evaluate(
                """([returnsList, actionsList]) => {
                    const normalize = (value) => (value || '').toString().replace(/\\s+/g, ' ').trim().toLowerCase();
                    const isVisible = (el) => !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
                    const returnNeedles = returnsList.map(normalize).filter(Boolean);
                    const actionNeedles = actionsList.map(normalize).filter(Boolean);
                    const isNavNode = (node) => !!node.closest('nav, header, .navbar, .dropdown-menu, .top-menu, .menu');
                    const controlsSelector = 'button, a, input[type=button], input[type=submit], [role=button]';
                    const cards = Array.from(document.querySelectorAll('tr, li, div, section, article')).filter((node) => {
                        if (!isVisible(node)) return false;
                        if (isNavNode(node)) return false;
                        const text = normalize(node.innerText || node.textContent);
                        if (!returnNeedles.some((needle) => text.includes(needle))) return false;
                        if (text.length > 3500) return false;
                        return Array.from(node.querySelectorAll(controlsSelector)).some((control) => {
                            if (!isVisible(control) || control.disabled || isNavNode(control)) return false;
                            const controlText = normalize(
                                control.innerText
                                || control.textContent
                                || control.value
                                || control.getAttribute('aria-label')
                                || control.getAttribute('title')
                                || control.getAttribute('href')
                                || ''
                            );
                            return actionNeedles.some((needle) => controlText === needle || controlText.includes(needle));
                        });
                    });
                    cards.sort((a, b) => {
                        const aLen = normalize(a.innerText || a.textContent).length;
                        const bLen = normalize(b.innerText || b.textContent).length;
                        return aLen - bLen;
                    });
                    for (const card of cards) {
                        const controls = Array.from(card.querySelectorAll(controlsSelector));
                        const ranked = controls
                            .filter((control) => {
                                if (!isVisible(control) || control.disabled || isNavNode(control)) return false;
                                const rect = control.getBoundingClientRect();
                                return rect && rect.width >= 5 && rect.height >= 5;
                            })
                            .map((control) => {
                                const text = normalize(
                                    control.innerText
                                    || control.textContent
                                    || control.value
                                    || control.getAttribute('aria-label')
                                    || control.getAttribute('title')
                                    || control.getAttribute('href')
                                    || ''
                                );
                                let score = 0;
                                for (const needle of actionNeedles) {
                                    if (!needle) continue;
                                    if (text === needle) score = Math.max(score, 120);
                                    else if (text.includes(needle)) score = Math.max(score, 100);
                                }
                                if (text.includes('download')) score += 30;
                                if (text.includes('generate')) score += 20;
                                if (text.includes('view')) score += 10;
                                return { control, score, text };
                            })
                            .filter((item) => item.score > 0)
                            .sort((left, right) => right.score - left.score);
                        const target = ranked[0]?.control || null;
                        if (target) {
                            target.scrollIntoView({ block: 'center', inline: 'center' });
                            try { target.focus(); } catch (e) {}
                            for (const eventName of ['mouseover', 'mouseenter', 'mousedown', 'mouseup', 'click']) {
                                try { target.dispatchEvent(new MouseEvent(eventName, { bubbles: true, cancelable: true, view: window })); } catch (e) {}
                            }
                            try { target.click(); } catch (e) {}
                            return true;
                        }
                    }
                    return false;
                }""",
                [return_labels, action_labels],
            )
        )
    except Exception:
        return False


async def _return_card_action_visible(page, return_labels: list[str], action_labels: list[str]) -> bool:
    try:
        return bool(
            await page.evaluate(
                """([returnsList, actionsList]) => {
                    const normalize = (value) => (value || '').toString().replace(/\\s+/g, ' ').trim().toLowerCase();
                    const isVisible = (el) => !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
                    const returnNeedles = returnsList.map(normalize).filter(Boolean);
                    const actionNeedles = actionsList.map(normalize).filter(Boolean);
                    const isNavNode = (node) => !!node.closest('nav, header, .navbar, .dropdown-menu, .top-menu, .menu');
                    const controlsSelector = 'button, a, input[type=button], input[type=submit], [role=button]';
                    return Array.from(document.querySelectorAll('tr, li, div, section, article')).some((node) => {
                        if (!isVisible(node) || isNavNode(node)) return false;
                        const text = normalize(node.innerText || node.textContent || '');
                        if (!returnNeedles.some((needle) => text.includes(needle))) return false;
                        if (text.length > 3500) return false;
                        return Array.from(node.querySelectorAll(controlsSelector)).some((control) => {
                            if (!isVisible(control) || control.disabled || isNavNode(control)) return false;
                            const text = normalize(
                                control.innerText
                                || control.textContent
                                || control.value
                                || control.getAttribute('aria-label')
                                || control.getAttribute('title')
                                || control.getAttribute('href')
                                || ''
                            );
                            return actionNeedles.some((needle) => text === needle || text.includes(needle));
                        });
                    });
                }""",
                [return_labels, action_labels],
            )
        )
    except Exception:
        return False


def _build_option_click_selectors(label: str) -> list[str]:
    escaped = _escape_selector_text(label)
    regex = re.escape(label)
    return [
        f"li:visible:has-text(\"{escaped}\")",
        f"div[role='option']:visible:has-text(\"{escaped}\")",
        f"option:visible:has-text(\"{escaped}\")",
        f"a:visible:has-text(\"{escaped}\")",
        f"button:visible:has-text(\"{escaped}\")",
        f"span:visible:has-text(\"{escaped}\")",
        f"text=/{regex}/i",
    ]


async def _select_non_native_dropdown_option(
    page,
    trigger_selectors: list[str],
    expected_labels: list[str],
    timeout: int = 5000,
) -> str | None:
    labels = [item.strip() for item in expected_labels if item and item.strip()]
    if not labels:
        return None

    trigger_candidates: list[str] = []
    for selector in trigger_selectors:
        cleaned = selector.strip()
        if not cleaned or cleaned == "select":
            continue
        if cleaned not in trigger_candidates:
            trigger_candidates.append(cleaned)
    trigger_candidates.extend(
        [
            "[role='combobox']",
            "[aria-haspopup='listbox']",
            "[aria-expanded='false'][aria-haspopup]",
            "button[aria-haspopup='listbox']",
            "div[aria-haspopup='listbox']",
            "input[aria-haspopup='listbox']",
            ".select2-selection",
            ".ng-select-container",
        ]
    )

    for trigger in trigger_candidates:
        clicked_trigger = False
        try:
            locator = page.locator(trigger).first
            await locator.wait_for(state="visible", timeout=max(1200, timeout // 2))
            await locator.click(timeout=max(1200, timeout // 2))
            clicked_trigger = True
        except Exception:
            continue
        if not clicked_trigger:
            continue
        await asyncio.sleep(0.25)

        for label in labels:
            selectors = _build_option_click_selectors(label)
            if await _click_first(page, selectors, timeout=max(1000, timeout // 2)):
                return label

        try:
            await page.keyboard.press("Escape")
        except Exception:
            pass
        await asyncio.sleep(0.15)

    return None


async def _select_financial_year_from_dashboard(
    page,
    desired_labels: list[str],
    timeout: int = 8000,
) -> str | None:
    desired_labels_clean = [item.strip() for item in desired_labels if item and item.strip()]
    desired_tokens = {
        _normalize_financial_year_token(item)
        for item in desired_labels_clean
        if _normalize_financial_year_token(item)
    }
    try:
        selected_direct = await page.evaluate(
            """(desiredLabels) => {
                const normalize = (value) => (value || '').toString().replace(/\\s+/g, ' ').trim();
                const lower = (value) => normalize(value).toLowerCase();
                const token = (value) => {
                    let text = lower(value).replace(/\\bfy\\b/g, '').replace(/\\s+/g, '');
                    const match = text.match(/(\\d{4})\\D*(\\d{2,4})/);
                    if (!match) return text;
                    const start = match[1];
                    let end = match[2];
                    if (end.length === 4) end = end.slice(-2);
                    return `${start}-${end}`;
                };
                const isVisible = (el) => !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
                const labels = (desiredLabels || []).map(normalize).filter(Boolean);
                const tokens = labels.map(token).filter(Boolean);
                if (!labels.length && !tokens.length) return '';
                const hintOf = (el) => lower([
                    el.getAttribute('name') || '',
                    el.getAttribute('id') || '',
                    el.getAttribute('aria-label') || '',
                    el.getAttribute('formcontrolname') || '',
                    el.getAttribute('data-ng-model') || '',
                    el.getAttribute('ng-model') || '',
                    el.getAttribute('data-ng-options') || '',
                    el.getAttribute('ng-options') || '',
                ].join(' '));
                const optionMatches = (option) => {
                    const optionLabel = normalize(option.textContent || option.label || '');
                    const optionValue = normalize(option.value || '');
                    const optionLower = lower(`${optionLabel} ${optionValue}`);
                    const optionTokens = [token(optionLabel), token(optionValue)].filter(Boolean);
                    return labels.some((label) => optionLower.includes(lower(label)))
                        || tokens.some((needle) => optionTokens.includes(needle));
                };
                const blocks = Array.from(document.querySelectorAll('form, section, div')).filter((block) => {
                    if (!isVisible(block)) return false;
                    const text = lower(block.innerText || block.textContent || '');
                    return text.includes('financial year') && text.includes('quarter') && text.includes('period');
                });
                blocks.sort((a, b) => {
                    const aLen = normalize(a.innerText || a.textContent || '').length;
                    const bLen = normalize(b.innerText || b.textContent || '').length;
                    return aLen - bLen;
                });
                const root = blocks[0] || document;
                const selects = Array.from(root.querySelectorAll('select')).filter((el) => isVisible(el) && !el.disabled);
                if (!selects.length) return '';
                const ordered = [
                    ...selects.filter((el) => {
                        const hint = hintOf(el);
                        return hint.includes('fin') || hint.includes('year') || hint.includes('fy');
                    }),
                    ...selects.filter((el) => Array.from(el.options || []).some(optionMatches)),
                    selects[0],
                ].filter(Boolean);
                const seen = new Set();
                for (const selectEl of ordered) {
                    if (!selectEl || seen.has(selectEl)) continue;
                    seen.add(selectEl);
                    const options = Array.from(selectEl.options || []);
                    const index = options.findIndex(optionMatches);
                    if (index < 0) continue;
                    try { selectEl.selectedIndex = index; } catch (e) {}
                    const selectedOption = options[index];
                    if (selectedOption && selectedOption.value !== undefined) {
                        try { selectEl.value = selectedOption.value; } catch (e) {}
                    }
                    for (const eventName of ['input', 'change', 'blur']) {
                        try { selectEl.dispatchEvent(new Event(eventName, { bubbles: true, cancelable: true })); } catch (e) {}
                    }
                    try { selectEl.blur(); } catch (e) {}
                    if (window.angular) {
                        try {
                            const ngEl = window.angular.element(selectEl);
                            ngEl.triggerHandler('change');
                            const scope = (ngEl.scope && ngEl.scope()) || (ngEl.isolateScope && ngEl.isolateScope());
                            if (scope && scope.$applyAsync) scope.$applyAsync();
                        } catch (e) {}
                    }
                    return normalize(selectedOption?.textContent || selectedOption?.label || selectedOption?.value || '');
                }
                return '';
            }""",
            desired_labels_clean,
        )
        selected_text = str(selected_direct or "").strip()
        if selected_text:
            return selected_text
    except Exception:
        pass

    selectors = [
        "select[name*='fin' i]",
        "select[id*='fin' i]",
        "select[aria-label*='financial' i]",
        "select[formcontrolname*='financial' i]",
        "select[formcontrolname*='year' i]",
        "select",
    ]

    for selector in selectors:
        group = page.locator(selector)
        try:
            count = await group.count()
        except Exception:
            continue
        for index in range(count):
            locator = group.nth(index)
            try:
                await locator.wait_for(state="visible", timeout=1200)
            except Exception:
                continue
            try:
                options = await locator.evaluate(
                    """(el) => Array.from(el.options || []).map((option) => ({
                        value: (option.value || '').trim(),
                        label: ((option.textContent || option.label || '').replace(/\\s+/g, ' ').trim())
                    }))"""
                )
            except Exception:
                continue
            if not isinstance(options, list) or not options:
                continue

            candidates: list[dict[str, str]] = []
            for option in options:
                if not isinstance(option, dict):
                    continue
                label = str(option.get("label") or "").strip()
                value = str(option.get("value") or "").strip()
                if not label:
                    continue
                if label.lower() in {"select", "select one", "--select--", "-"}:
                    continue
                token_label = _normalize_financial_year_token(label)
                token_value = _normalize_financial_year_token(value)
                if token_label or token_value:
                    candidates.append({"label": label, "value": value})

            # Generic select fallback should only run against FY-like dropdowns.
            if selector == "select" and len(candidates) < 2:
                continue
            if not candidates:
                continue

            target: dict[str, str] | None = None
            for desired in desired_labels_clean:
                needle = desired.lower()
                for option in candidates:
                    label = option["label"].lower()
                    value = option["value"].lower()
                    if needle == label or needle == value or needle in label or needle in value:
                        target = option
                        break
                if target:
                    break
            if target is None and desired_tokens:
                for option in candidates:
                    label_token = _normalize_financial_year_token(option["label"])
                    value_token = _normalize_financial_year_token(option["value"])
                    if label_token in desired_tokens or value_token in desired_tokens:
                        target = option
                        break
            if target is None:
                continue

            try:
                if target["value"]:
                    await locator.select_option(value=target["value"], timeout=timeout)
                else:
                    await locator.select_option(label=target["label"], timeout=timeout)
                return target["label"]
            except Exception:
                try:
                    await locator.select_option(label=target["label"], timeout=timeout)
                    return target["label"]
                except Exception:
                    continue
    selected_via_click = await _select_non_native_dropdown_option(
        page,
        [
            "[role='combobox']",
            "[aria-haspopup='listbox']",
            "button[aria-haspopup='listbox']",
            "div[aria-haspopup='listbox']",
            "input[aria-haspopup='listbox']",
            ".select2-selection",
            ".ng-select-container",
        ],
        desired_labels_clean,
        timeout=min(max(2500, timeout // 2), 5000),
    )
    if selected_via_click and _option_matches_expected(selected_via_click, selected_via_click, desired_labels_clean):
        return selected_via_click
    return None


async def _login_transition_detected(page) -> bool:
    current_url = page.url.lower()
    if "/auth/" in current_url or "dashboard" in current_url or _is_gst_welcome_url(current_url):
        return True
    return await _has_visible_text(page, ["logout", "dashboard", "return dashboard"], timeout=300)


async def _wait_for_manual_captcha_and_submit(
    run_id: str,
    page,
    *,
    allow_auto_login_click: bool = True,
) -> None:
    _update_automation_run(
        run_id,
        status="waiting_captcha",
        progress=35,
        message="Waiting For CAPTCHA...",
    )
    captcha_selectors = [
        "input[name='captcha']",
        "input[id='captcha']",
        "input[id*='cap' i]",
        "input[name*='cap' i]",
        "input[name*='captcha' i]",
        "input[id*='captcha' i]",
        "input[placeholder*='captcha' i]",
        "input[aria-label*='captcha' i]",
        "input[ng-model*='captcha' i]",
        "input[data-ng-model*='captcha' i]",
        "input[formcontrolname*='captcha' i]",
        "input[maxlength='6']",
        "input[maxlength='7']",
    ]
    captcha = None
    for _ in range(240):
        if await _login_transition_detected(page):
            _update_automation_run(run_id, status="waiting_manual_login", progress=42, message="Login detected. Continuing automation...")
            return
        for selector in captcha_selectors:
            try:
                locator = page.locator(selector).first
                await locator.wait_for(state="visible", timeout=1000)
                locator_name = (await locator.get_attribute("name", timeout=1000) or "").lower()
                locator_id = (await locator.get_attribute("id", timeout=1000) or "").lower()
                locator_type = (await locator.get_attribute("type", timeout=1000) or "").lower()
                if locator_type == "password" or "user" in locator_name or "user" in locator_id:
                    continue
                captcha = locator
                break
            except Exception:
                continue
        if captcha:
            break
        if await _captcha_input_has_value_dom(page):
            break
        await asyncio.sleep(1)

    if not captcha:
        for _ in range(240):
            if await _login_transition_detected(page):
                _update_automation_run(run_id, status="waiting_manual_login", progress=42, message="Login detected. Continuing automation...")
                return
            if await _captcha_input_has_value_dom(page):
                break
            await asyncio.sleep(1)
        else:
            _update_automation_run(
                run_id,
                status="waiting_manual_login",
                progress=42,
                message="CAPTCHA was not detected as entered. If GST does not continue, click Login manually; automation will continue after login.",
            )
            return

    if captcha:
        for _ in range(240):
            if await _login_transition_detected(page):
                _update_automation_run(run_id, status="waiting_manual_login", progress=42, message="Login detected. Continuing automation...")
                return
            try:
                value = await captcha.input_value(timeout=1000)
                if value.strip():
                    break
            except Exception:
                if await _captcha_input_has_value_dom(page):
                    break
            await asyncio.sleep(1)
        else:
            _update_automation_run(
                run_id,
                status="waiting_manual_login",
                progress=42,
                message="CAPTCHA was not detected as entered. If GST does not continue, click Login manually; automation will continue after login.",
            )
            return

    _update_automation_run(
        run_id,
        status="waiting_manual_login",
        progress=42,
        message="CAPTCHA entered. Click Login manually; automation continues automatically.",
    )
    for _ in range(45):
        if await _login_transition_detected(page):
            _update_automation_run(run_id, status="waiting_manual_login", progress=44, message="Login detected. Continuing automation...")
            return
        await asyncio.sleep(1)

    if not allow_auto_login_click:
        _update_automation_run(
            run_id,
            status="waiting_manual_login",
            progress=44,
            message="Manual LOGIN click required. Waiting for user action...",
        )
        return

    _update_automation_run(run_id, status="submitting_login", progress=44, message="Manual login click not detected. Clicking Login automatically...")
    clicked = await _click_first(
        page,
        [
            "button[type='submit']:visible:has-text('LOGIN')",
            "button[type='submit']:visible:has-text('Login')",
            "button:visible:has-text('LOGIN')",
            "button:visible:has-text('Login')",
            "input[type='submit'][value*='Login' i]",
            "input[type='button'][value*='Login' i]",
        ],
        timeout=8000,
    )
    if not clicked:
        clicked = await _click_login_button_dom(page)
    if not clicked:
        await page.keyboard.press("Enter")
        await asyncio.sleep(1)
        await _click_login_button_dom(page)


async def _wait_for_login_result(run_id: str, page) -> None:
    _update_automation_run(run_id, status="logging_in", progress=45, message="Waiting for GST Portal login...")
    for _ in range(120):
        current_url = page.url.lower()
        if "services/auth/fowelcome" in current_url:
            _update_automation_run(run_id, message="GST welcome page detected.")
            return
        if "/dashboard" in current_url and "login" not in current_url:
            _update_automation_run(run_id, message="GST dashboard URL detected.")
            try:
                await page.wait_for_load_state("networkidle", timeout=10000)
            except Exception:
                pass
            return
        if "return.gst.gov.in/returns/auth/dashboard" in current_url:
            _update_automation_run(run_id, message="GST login detected. Continuing automation...")
            return
        if "services/auth/dashboard" in current_url:
            _update_automation_run(run_id, message="GST services dashboard detected.")
            return
        if await _has_visible_text(page, ["invalid username", "invalid password", "incorrect username", "incorrect password"], timeout=300):
            raise RuntimeError("Invalid GST Credentials")
        if await _has_visible_text(page, ["invalid captcha", "captcha.*incorrect", "captcha.*invalid"], timeout=300):
            raise RuntimeError("CAPTCHA Verification Failed")
        if await _has_visible_text(
            page,
            [
                "return dashboard",
                "continue to dashboard",
                "create challan",
                "view notice",
                "logout",
                "my profile",
                "file returns",
                "financial year",
                "indicates mandatory fields",
            ],
            timeout=500,
        ):
            try:
                await page.wait_for_load_state("networkidle", timeout=10000)
            except Exception:
                pass
            return
        await asyncio.sleep(1)
    debug_path = await _capture_page_debug(run_id, page, "login_result_timeout")
    raise RuntimeError(f"GST Portal Temporarily Unavailable. Debug saved: {debug_path}")


async def _wait_for_dashboard_or_view_filed(page, timeout_ms: int = 30000) -> Literal["dashboard", "services_dashboard", "view_filed_returns", "access_denied", "timeout"]:
    deadline = time.monotonic() + (timeout_ms / 1000.0)
    while time.monotonic() < deadline:
        current_url = (page.url or "").lower()
        if "returns/auth/efiledreturns" in current_url:
            return "view_filed_returns"
        if "returns/auth/dashboard" in current_url:
            return "dashboard"
        if "services/auth/dashboard" in current_url or _is_gst_welcome_url(current_url):
            return "services_dashboard"
        if "error/accessdenied" in current_url:
            return "access_denied"
        await asyncio.sleep(0.35)
    return "timeout"


async def _wait_for_gst_loaders_hidden(run_id: str, page, timeout_ms: int = 45000) -> None:
    _update_automation_run(run_id, message="Waiting For GST Loaders...")
    deadline = time.monotonic() + (timeout_ms / 1000.0)
    last_blockers: list[str] = []
    while time.monotonic() < deadline:
        if await _dashboard_services_menu_visible(page, timeout_ms=250):
            return
        try:
            last_blockers = await page.evaluate(
                """() => {
                    const normalize = (value) => (value || '').toString().replace(/\\s+/g, ' ').trim().toLowerCase();
                    const isVisible = (node) => !!(node && (node.offsetWidth || node.offsetHeight || node.getClientRects().length));
                    const selectors = [
                        '.blockUI', '.blockOverlay', '.modal-backdrop', '.ngx-spinner-overlay', '.ngx-spinner',
                        '.loader', '.loading', '.loading-overlay', '.spinner', '.preloader', '.pace-active',
                        '[class*="loader" i]', '[class*="spinner" i]', '[class*="loading" i]',
                        '[id*="loader" i]', '[id*="spinner" i]', '[id*="loading" i]',
                        '[aria-busy="true"]'
                    ];
                    const blockers = [];
                    const seen = new Set();
                    for (const selector of selectors) {
                        for (const node of Array.from(document.querySelectorAll(selector))) {
                            if (!node || seen.has(node) || !isVisible(node)) continue;
                            seen.add(node);
                            const style = window.getComputedStyle(node);
                            if (!style || style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity || '1') === 0) continue;
                            const rect = node.getBoundingClientRect();
                            if (!rect || rect.width < 8 || rect.height < 8) continue;
                            const position = normalize(style.position);
                            const zIndex = Number.parseInt(style.zIndex || '0', 10) || 0;
                            const text = normalize(node.innerText || node.textContent || node.getAttribute('aria-label') || node.getAttribute('title') || '');
                            const className = normalize(node.className || '');
                            const id = normalize(node.id || '');
                            const blocksViewport = rect.width >= window.innerWidth * 0.55 && rect.height >= window.innerHeight * 0.35;
                            const looksLikeLoader =
                                text.includes('loading') || text.includes('please wait') || text.includes('processing') ||
                                className.includes('loader') || className.includes('spinner') || className.includes('loading') ||
                                id.includes('loader') || id.includes('spinner') || id.includes('loading') ||
                                node.getAttribute('aria-busy') === 'true';
                            const blocksScreen = (position === 'fixed' || position === 'absolute' || zIndex >= 100 || blocksViewport);
                            if (looksLikeLoader && blocksScreen) {
                                blockers.push(`${node.tagName || 'node'}#${id}.${className}`.slice(0, 120));
                            }
                        }
                    }
                    return blockers.slice(0, 8);
                }"""
            )
        except Exception:
            last_blockers = []
        if not last_blockers:
            return
        await asyncio.sleep(0.6)
    if last_blockers:
        _update_automation_run(run_id, message=f"GST loader wait timed out; continuing after blockers: {', '.join(last_blockers[:3])}")


async def _dashboard_services_menu_visible(page, timeout_ms: int = 2000) -> bool:
    deadline = time.monotonic() + (timeout_ms / 1000.0)
    while time.monotonic() < deadline:
        try:
            visible = await page.evaluate(
                """() => {
                    const normalize = (value) => (value || '').toString().replace(/\\s+/g, ' ').trim().toLowerCase();
                    const isVisible = (node) => !!(node && (node.offsetWidth || node.offsetHeight || node.getClientRects().length));
                    const nodes = Array.from(document.querySelectorAll('nav a, nav button, .navbar a, .navbar button, header a, header button, a, button, [role=button], [role=menuitem], li, span'));
                    return nodes.some((node) => {
                        if (!isVisible(node)) return false;
                        const rect = node.getBoundingClientRect();
                        if (!rect || rect.top < 0 || rect.top > 360 || rect.width < 3 || rect.height < 3) return false;
                        const text = normalize(node.innerText || node.textContent || node.getAttribute('aria-label') || node.getAttribute('title') || '');
                        return text === 'services' || text.startsWith('services ');
                    });
                }"""
            )
            if visible:
                return True
        except Exception:
            pass
        await asyncio.sleep(0.4)
    return False


async def _wait_for_gst_dashboard_interactive(run_id: str, page, *, force_delay: bool = False) -> bool:
    current_url = (page.url or "").lower()
    if "returns/auth/dashboard" in current_url or "returns/auth/efiledreturns" in current_url:
        return True
    if _is_gst_welcome_url(current_url):
        if not await _advance_from_gst_welcome_page(run_id, page):
            return False
        current_url = (page.url or "").lower()
        if "returns/auth/dashboard" in current_url or "returns/auth/efiledreturns" in current_url:
            return True
        if _is_gst_welcome_url(current_url):
            return False

    _update_automation_run(run_id, message="GST Dashboard Detected...")
    _update_automation_run(run_id, message="Waiting Dashboard Initialization...")
    try:
        await page.wait_for_load_state("domcontentloaded", timeout=20000)
    except Exception:
        pass
    try:
        await page.wait_for_load_state("networkidle", timeout=20000)
    except Exception:
        pass

    await _wait_for_gst_loaders_hidden(run_id, page)
    # GSTN's Angular dashboard often renders the navbar late even after networkidle.
    await asyncio.sleep(10.0 if force_delay else 8.0)

    for _ in range(20):
        if await _session_expired_on_page(page):
            raise RuntimeError("Session Expired")
        try:
            await page.evaluate("() => window.scrollTo(0, 0)")
        except Exception:
            pass
        if await _dashboard_services_menu_visible(page, timeout_ms=1200):
            _update_automation_run(run_id, message="Dashboard Fully Loaded...")
            return True
        await _wait_for_gst_loaders_hidden(run_id, page, timeout_ms=3000)
        await asyncio.sleep(1.0)

    debug_path = await _capture_page_debug(run_id, page, "dashboard_not_interactive")
    _update_automation_run(run_id, message=f"Dashboard not fully interactive. Debug saved: {debug_path}")
    return False


async def _ensure_returns_dashboard_after_login(run_id: str, page) -> None:
    current_url = (page.url or "").lower()
    if "returns/auth/" in current_url:
        return
    if _is_gst_welcome_url(current_url):
        await _advance_from_gst_welcome_page(run_id, page)
        current_url = (page.url or "").lower()
        if "returns/auth/" in current_url:
            return
    if "services/auth/dashboard" in current_url:
        await _wait_for_gst_dashboard_interactive(run_id, page, force_delay=True)
        return
    if await _is_authenticated_gst_home(page):
        await _wait_for_gst_dashboard_interactive(run_id, page, force_delay=True)
        return

    # Give GST a little time to finish its authenticated handoff, but never
    # jump to return.gst.gov.in ourselves. GST blocks stale/direct return URLs.
    redirect_state = await _wait_for_dashboard_or_view_filed(page, timeout_ms=25000)
    if redirect_state == "services_dashboard":
        await _wait_for_gst_dashboard_interactive(run_id, page, force_delay=True)
        return
    if redirect_state in {"dashboard", "view_filed_returns", "access_denied"}:
        return

    if _is_gst_welcome_url(current_url) or await _has_visible_text(
        page,
        ["continue to dashboard", "return dashboard"],
        timeout=1000,
    ):
        await _wait_for_gst_dashboard_interactive(run_id, page, force_delay=True)
        return

    current_url = (page.url or "").lower()
    if "returns/auth/dashboard" in current_url or "returns/auth/efiledreturns" in current_url:
        return
    if "services/auth/dashboard" in current_url:
        await _wait_for_gst_dashboard_interactive(run_id, page, force_delay=True)
        return


async def _open_services_menu_from_dashboard(run_id: str, page, *, attempt: int) -> bool:
    current_url = (page.url or "").lower()
    if _is_gst_welcome_url(current_url):
        await _advance_from_gst_welcome_page(run_id, page)
        current_url = (page.url or "").lower()
    if attempt == 1:
        await _wait_for_gst_dashboard_interactive(run_id, page, force_delay=True)
    elif "services/auth/dashboard" in current_url or _is_gst_welcome_url(current_url) or current_url.startswith("https://www.gst.gov.in"):
        _update_automation_run(run_id, message="Refreshing GST Dashboard before Services retry...")
        try:
            await page.reload(wait_until="domcontentloaded", timeout=30000)
        except Exception:
            pass
        await _wait_for_gst_dashboard_interactive(run_id, page, force_delay=True)

    _update_automation_run(run_id, message="Locating Services Menu...")
    _update_automation_run(run_id, message="Clicking Services...")
    services_opened = await _hover_visible_text_with_mouse(
        page,
        ["Services", "SERVICES"],
        exact=True,
        top_band_only=True,
    )
    if not services_opened:
        services_opened = await _hover_first(
            page,
            [
                "a.dropdown-toggle:visible:has-text('Services')",
                "a:visible:has-text('Services')",
                "button:visible:has-text('Services')",
                "a.dropdown-toggle:visible:has-text('SERVICES')",
                "a:visible:has-text('SERVICES')",
                "button:visible:has-text('SERVICES')",
            ],
            timeout=5000,
        )
    services_opened = await _hover_visible_control_by_text_dom(
        page,
        ["Services", "SERVICES"],
        exact=True,
    ) or services_opened
    if services_opened:
        _update_automation_run(run_id, message="Hovering Services Menu...")
    await asyncio.sleep(0.6)

    clicked_services = await _click_visible_text_with_mouse(
        page,
        ["Services", "SERVICES"],
        exact=True,
        top_band_only=True,
    )
    if not clicked_services:
        clicked_services = await _click_first(
            page,
            [
                "a.dropdown-toggle:visible:has-text('Services')",
                "a:visible:has-text('Services')",
                "button:visible:has-text('Services')",
                "a.dropdown-toggle:visible:has-text('SERVICES')",
                "a:visible:has-text('SERVICES')",
                "button:visible:has-text('SERVICES')",
            ],
            timeout=5000,
        )
    if not clicked_services:
        clicked_services = await _click_visible_control_by_text_dom(page, ["Services", "SERVICES"], exact=True)
    if not clicked_services:
        try:
            clicked_services = bool(
                await page.evaluate(
                    """() => {
                        const normalize = (value) => (value || '').toString().replace(/\\s+/g, ' ').trim().toLowerCase();
                        const isVisible = (node) => !!(node && (node.offsetWidth || node.offsetHeight || node.getClientRects().length));
                        const candidates = Array.from(document.querySelectorAll('nav a, nav button, .navbar a, .navbar button, header a, header button, a, button, [role=button], [role=menuitem], li, span'))
                            .filter((node) => {
                                if (!isVisible(node)) return false;
                                const rect = node.getBoundingClientRect();
                                if (!rect || rect.top < 0 || rect.top > 340 || rect.width < 3 || rect.height < 3) return false;
                                const text = normalize(node.innerText || node.textContent || node.getAttribute('aria-label') || node.getAttribute('title') || '');
                                return text === 'services' || text.startsWith('services ');
                            });
                        const target = candidates
                            .map((node) => node.closest('a, button, [role=button], [role=menuitem], li') || node)
                            .filter((node, index, list) => node && list.indexOf(node) === index)[0];
                        if (!target) return false;
                        target.scrollIntoView({ block: 'center', inline: 'center' });
                        try { target.focus(); } catch (e) {}
                        for (const eventName of ['mouseover', 'mouseenter', 'mousemove', 'mousedown', 'mouseup', 'click']) {
                            try { target.dispatchEvent(new MouseEvent(eventName, { bubbles: true, cancelable: true, view: window })); } catch (e) {}
                        }
                        try { target.click(); } catch (e) {}
                        return true;
                    }"""
                )
            )
        except Exception:
            clicked_services = False

    await asyncio.sleep(1.2 if clicked_services or services_opened else 0.8)
    if await _has_visible_text(page, ["Returns", "RETURNS", "Returns Dashboard", "Return Dashboard"], timeout=1000):
        return True
    if clicked_services or services_opened:
        return True

    _update_automation_run(run_id, message=f"Services menu not clickable. Retry {attempt}/3...")
    await _capture_page_debug(run_id, page, f"services_menu_not_clickable_attempt_{attempt}")
    return False


async def _open_view_filed_forms_from_dashboard_menu(run_id: str, page) -> bool:
    for attempt in range(1, 4):
        if await _session_expired_on_page(page):
            raise RuntimeError("Session Expired")
        if await _is_access_denied_page(page):
            _update_automation_run(run_id, message="Access denied page detected. Recovering with GST menu navigation...")
        try:
            await page.evaluate("() => window.scrollTo(0, 0)")
        except Exception:
            pass

        _update_automation_run(run_id, message="Waiting For Services Menu...")
        await asyncio.sleep(1.5 if attempt == 1 else 2.5)
        if not await _open_services_menu_from_dashboard(run_id, page, attempt=attempt):
            continue

        await asyncio.sleep(1.5)
        _update_automation_run(run_id, message="Clicking Returns...")
        returns_menu_opened = await _hover_visible_text_with_mouse(
            page,
            ["Returns", "RETURNS"],
            exact=True,
            exclude_patterns=["View Filed", "Dashboard", "Help"],
            top_band_only=True,
        )
        if not returns_menu_opened:
            returns_menu_opened = await _hover_first(
                page,
                [
                    "a:visible:has-text('Returns')",
                    "button:visible:has-text('Returns')",
                    "li:visible:has-text('Returns')",
                    "text=/^\\s*Returns\\s*$/i",
                ],
                timeout=3500,
            )
        returns_menu_opened = await _hover_visible_control_by_text_dom(
            page,
            ["Returns", "RETURNS"],
            exact=True,
            exclude_patterns=["View Filed", "Dashboard", "Help"],
        ) or returns_menu_opened
        await asyncio.sleep(1.2 if returns_menu_opened else 0.8)

        _update_automation_run(run_id, message="Opening View Filed Returns...")
        clicked_view_filed = await _click_view_filed_returns_from_current_page(page)
        if not clicked_view_filed:
            _update_automation_run(run_id, message="Returns submenu not visible. Opening Returns page...")
            clicked_returns = await _click_visible_text_with_mouse(
                page,
                ["Returns", "RETURNS"],
                exact=True,
                exclude_patterns=["View Filed", "Dashboard", "Help"],
                top_band_only=True,
            )
            if not clicked_returns:
                clicked_returns = await _click_visible_control_by_text_dom(
                    page,
                    ["Returns", "RETURNS"],
                    exact=True,
                    exclude_patterns=["View Filed", "Dashboard", "Help"],
                )
            if not clicked_returns:
                clicked_returns = await _click_first(
                    page,
                    [
                        "a:visible:has-text('Returns')",
                        "button:visible:has-text('Returns')",
                        "li:visible:has-text('Returns')",
                    ],
                    timeout=3500,
                )
            if not clicked_returns:
                _update_automation_run(run_id, message=f"Returns menu not clickable. Retry {attempt}/3...")
                await _capture_page_debug(run_id, page, f"returns_menu_not_clickable_attempt_{attempt}")
                continue

            try:
                await page.wait_for_load_state("domcontentloaded", timeout=20000)
            except Exception:
                pass
            try:
                await page.wait_for_load_state("networkidle", timeout=25000)
            except Exception:
                pass
            await asyncio.sleep(2.5)

            if await _is_access_denied_page(page):
                _update_automation_run(run_id, message="Access denied after Returns click. Retrying Services menu...")
                await _capture_page_debug(run_id, page, f"returns_page_access_denied_attempt_{attempt}")
                continue
            if "help/returns" in (page.url or "").lower():
                _update_automation_run(run_id, message="GST Help/Returns page opened; retrying real Services -> Returns menu...")
                await _capture_page_debug(run_id, page, f"unexpected_help_returns_parent_attempt_{attempt}")
                continue
            if "returns/auth/efiledreturns" in (page.url or "").lower():
                return True

            _update_automation_run(run_id, message="Opening View Filed Returns from Returns page...")
            clicked_view_filed = await _click_view_filed_returns_from_current_page(page)

        if not clicked_view_filed:
            _update_automation_run(run_id, message=f"View Filed Returns menu not clickable. Retry {attempt}/3...")
            await _capture_page_debug(run_id, page, f"view_filed_returns_not_clickable_attempt_{attempt}")
            continue

        try:
            await page.wait_for_load_state("domcontentloaded", timeout=20000)
        except Exception:
            pass
        try:
            await page.wait_for_load_state("networkidle", timeout=25000)
        except Exception:
            pass
        await asyncio.sleep(2.0)

        current_url = (page.url or "").lower()
        if "help/returns" in current_url:
            _update_automation_run(run_id, message="GST Help/Returns page opened; retrying real Services -> Returns -> View Filed Returns menu...")
            await _capture_page_debug(run_id, page, f"unexpected_help_returns_attempt_{attempt}")
            continue
        if await _is_access_denied_page(page):
            _update_automation_run(run_id, message="Access denied encountered after menu click. Retrying fresh menu navigation...")
            await _capture_page_debug(run_id, page, f"view_filed_returns_access_denied_attempt_{attempt}")
            continue
        if "returns/auth/efiledreturns" in current_url:
            return True
        if await _has_visible_text(page, ["view filed forms", "view filed returns"], timeout=1800):
            return True
    return False


async def _open_view_filed_returns_direct(run_id: str, page) -> bool:
    opened = await _open_authenticated_gst_url(
        run_id,
        page,
        GST_PORTAL_VIEW_FILED_RETURNS_URL,
        label="View Filed Returns",
    )
    if not opened:
        return False
    current_url = (page.url or "").lower()
    if "returns/auth/efiledreturns" in current_url:
        return True
    if await _has_visible_text(page, ["view filed forms", "view filed returns"], timeout=2000):
        return True
    return False


async def _open_view_filed_forms(run_id: str, page, *, force_menu: bool = False) -> None:
    _update_automation_run(run_id, status="navigating", progress=55, message="Opening View Filed Returns...")
    try:
        await page.wait_for_load_state("networkidle", timeout=10000)
    except Exception:
        pass

    if not force_menu and await _open_view_filed_returns_direct(run_id, page):
        _update_automation_run(run_id, message="View Filed Returns opened.")
        return

    if not force_menu and _is_gst_welcome_url(page.url):
        await _advance_from_gst_welcome_page(
            run_id,
            page,
            preferred_url=GST_PORTAL_VIEW_FILED_RETURNS_URL,
            label="View Filed Returns",
        )
        if "returns/auth/efiledreturns" in (page.url or "").lower() or await _has_visible_text(
            page,
            ["view filed forms", "view filed returns"],
            timeout=1200,
        ):
            _update_automation_run(run_id, message="View Filed Returns opened.")
            return

    await _ensure_returns_dashboard_after_login(run_id, page)

    if await _session_expired_on_page(page):
        raise RuntimeError("Session Expired")
    access_denied_precheck = await _is_access_denied_page(page)
    if access_denied_precheck:
        _update_automation_run(
            run_id,
            message="GST dashboard access denied page detected. Trying Services -> Returns -> View Filed Returns...",
        )
    if not force_menu and "returns/auth/efiledreturns" in (page.url or "").lower():
        _update_automation_run(run_id, message="View Filed Returns opened.")
        return
    current_url = (page.url or "").lower()
    if not force_menu and "returns/auth/efiledreturns" in current_url and not access_denied_precheck:
        _update_automation_run(run_id, message="View Filed Returns opened.")
        return

    menu_opened = await _open_view_filed_forms_from_dashboard_menu(run_id, page)
    if menu_opened and "returns/auth/efiledreturns" in (page.url or "").lower():
        _update_automation_run(run_id, message="View Filed Returns opened.")
        return
    if menu_opened and await _has_visible_text(page, ["view filed forms", "view filed returns"], timeout=1200):
        _update_automation_run(run_id, message="View Filed Returns opened.")
        return

    if "returns/auth/efiledreturns" not in (page.url or "").lower():
        debug_path = await _capture_page_debug(run_id, page, "view_filed_returns_not_found")
        raise RuntimeError(f"View Filed Returns page not found. Debug saved: {debug_path}")
    _update_automation_run(run_id, message="View Filed Returns opened.")


async def _is_returns_dashboard_filter_page(page, timeout: int = 1200) -> bool:
    current_url = (page.url or "").lower()
    if "returns/auth/dashboard" in current_url:
        return True
    if "returns/auth/gstr" in current_url:
        return False
    return await _has_visible_text(
        page,
        ["financial year.*period.*search", "financial year.*quarter.*period.*search"],
        timeout=timeout,
    )


async def _open_returns_dashboard_direct(run_id: str, page) -> bool:
    opened = await _open_authenticated_gst_url(
        run_id,
        page,
        GST_PORTAL_RETURNS_DASHBOARD_URL,
        label="Returns Dashboard",
    )
    if not opened:
        return False
    if await _is_returns_dashboard_filter_page(page, timeout=3500):
        _update_automation_run(run_id, message="Returns Dashboard opened.")
        return True
    return False


async def _open_returns_dashboard_from_dashboard_menu(run_id: str, page) -> bool:
    if await _is_returns_dashboard_filter_page(page, timeout=800):
        _update_automation_run(run_id, message="Returns Dashboard opened.")
        return True
    if await _open_returns_dashboard_direct(run_id, page):
        return True
    if _is_gst_welcome_url(page.url):
        await _advance_from_gst_welcome_page(
            run_id,
            page,
            preferred_url=GST_PORTAL_RETURNS_DASHBOARD_URL,
            label="Returns Dashboard",
        )
        if await _is_returns_dashboard_filter_page(page, timeout=1200):
            _update_automation_run(run_id, message="Returns Dashboard opened.")
            return True

    for attempt in range(1, 4):
        if await _session_expired_on_page(page):
            raise RuntimeError("Session Expired")
        if await _is_access_denied_page(page):
            _update_automation_run(run_id, message="Access denied page detected. Recovering with GST menu navigation...")
        try:
            await page.evaluate("() => window.scrollTo(0, 0)")
        except Exception:
            pass

        _update_automation_run(run_id, message="Waiting For Services Menu...")
        await asyncio.sleep(1.2 if attempt == 1 else 2.2)
        if not await _open_services_menu_from_dashboard(run_id, page, attempt=attempt):
            continue

        _update_automation_run(run_id, message="Clicking Returns...")
        returns_opened = await _hover_visible_text_with_mouse(
            page,
            ["Returns", "RETURNS"],
            exact=True,
            exclude_patterns=["View Filed", "Dashboard", "Help"],
            top_band_only=True,
        )
        if not returns_opened:
            returns_opened = await _hover_first(
                page,
                [
                    "a:visible:has-text('Returns')",
                    "button:visible:has-text('Returns')",
                    "li:visible:has-text('Returns')",
                    "text=/^\\s*Returns\\s*$/i",
                ],
                timeout=3500,
            )
        returns_opened = await _hover_visible_control_by_text_dom(
            page,
            ["Returns", "RETURNS"],
            exact=True,
            exclude_patterns=["View Filed", "Dashboard", "Help"],
        ) or returns_opened
        await asyncio.sleep(1.0 if returns_opened else 0.7)

        _update_automation_run(run_id, message="Opening Returns Dashboard...")
        clicked_returns_dashboard = await _click_visible_text_with_mouse(
            page,
            ["Returns Dashboard", "Return Dashboard", "RETURNS DASHBOARD"],
            exact=False,
            top_band_only=False,
        )
        if not clicked_returns_dashboard:
            clicked_returns_dashboard = await _click_link_by_text_or_href_dom(
                page,
                ["Returns Dashboard", "Return Dashboard", "RETURNS DASHBOARD", "File Returns"],
                ["returns/auth/dashboard", "returnsdashboard", "returns-dashboard", "returns/auth/gstr"],
            )
        if clicked_returns_dashboard:
            try:
                await page.wait_for_load_state("domcontentloaded", timeout=16000)
            except Exception:
                pass
            try:
                await page.wait_for_load_state("networkidle", timeout=22000)
            except Exception:
                pass
            await asyncio.sleep(1.2)
            if await _is_returns_dashboard_filter_page(page):
                _update_automation_run(run_id, message="Returns Dashboard opened.")
                return True
            if "help/returns" in (page.url or "").lower():
                _update_automation_run(run_id, message="GST Help/Returns page opened; retrying Services -> Returns Dashboard menu...")
                await _capture_page_debug(run_id, page, f"unexpected_help_returns_dashboard_direct_attempt_{attempt}")
                continue
            if await _is_access_denied_page(page):
                _update_automation_run(run_id, message="Access denied after Returns Dashboard click. Retrying Services menu...")
                await _capture_page_debug(run_id, page, f"returns_dashboard_direct_access_denied_attempt_{attempt}")
                continue

        clicked_returns = await _click_visible_text_with_mouse(
            page,
            ["Returns", "RETURNS"],
            exact=True,
            exclude_patterns=["View Filed", "Dashboard", "Help"],
            top_band_only=True,
        )
        if not clicked_returns:
            clicked_returns = await _click_visible_control_by_text_dom(
                page,
                ["Returns", "RETURNS"],
                exact=True,
                exclude_patterns=["View Filed", "Dashboard", "Help"],
            )
        if not clicked_returns:
            clicked_returns = await _click_first(
                page,
                [
                    "a:visible:has-text('Returns')",
                    "button:visible:has-text('Returns')",
                    "li:visible:has-text('Returns')",
                ],
                timeout=3500,
            )
        if not clicked_returns:
            _update_automation_run(run_id, message=f"Returns menu not clickable. Retry {attempt}/3...")
            await _capture_page_debug(run_id, page, f"returns_dashboard_menu_not_clickable_attempt_{attempt}")
            continue

        try:
            await page.wait_for_load_state("domcontentloaded", timeout=20000)
        except Exception:
            pass
        try:
            await page.wait_for_load_state("networkidle", timeout=25000)
        except Exception:
            pass
        await asyncio.sleep(2.0)

        current_url = (page.url or "").lower()
        if "help/returns" in current_url:
            _update_automation_run(run_id, message="GST Help/Returns page opened; retrying Services -> Returns menu...")
            await _capture_page_debug(run_id, page, f"unexpected_help_returns_dashboard_attempt_{attempt}")
            continue
        if await _is_access_denied_page(page):
            _update_automation_run(run_id, message="Access denied after Returns click. Retrying Services menu...")
            await _capture_page_debug(run_id, page, f"returns_dashboard_access_denied_attempt_{attempt}")
            continue

        if await _is_returns_dashboard_filter_page(page):
            _update_automation_run(run_id, message="Returns Dashboard opened.")
            return True

        clicked_returns_dashboard = await _click_visible_text_with_mouse(
            page,
            ["Returns Dashboard", "Return Dashboard", "RETURNS DASHBOARD"],
            exact=False,
            top_band_only=False,
        )
        if not clicked_returns_dashboard:
            clicked_returns_dashboard = await _click_link_by_text_or_href_dom(
                page,
                ["Returns Dashboard", "Return Dashboard", "RETURNS DASHBOARD", "File Returns"],
                ["returns/auth/dashboard", "returnsdashboard", "returns-dashboard", "filedreturn", "returns/auth/gstr"],
            )
        if clicked_returns_dashboard:
            try:
                await page.wait_for_load_state("networkidle", timeout=18000)
            except Exception:
                pass
            await asyncio.sleep(1.2)
            if await _is_returns_dashboard_filter_page(page):
                _update_automation_run(run_id, message="Returns Dashboard opened.")
                return True

        _update_automation_run(run_id, message=f"Returns Dashboard not ready. Retry {attempt}/3...")
        await _capture_page_debug(run_id, page, f"returns_dashboard_not_ready_attempt_{attempt}")

    return False


async def _mark_view_filed_select(page, select_kind: str) -> str | None:
    marker = f"gst-auto-{select_kind}-{uuid4().hex}"
    try:
        found = await page.evaluate(
            """([kind, marker]) => {
                const normalize = (value) => (value || '').toString().replace(/\\s+/g, ' ').trim().toLowerCase();
                const isVisible = (el) => !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
                const textOf = (el) => normalize(el ? (el.innerText || el.textContent || '') : '');
                const selects = Array.from(document.querySelectorAll('select')).filter((el) => isVisible(el) && !el.disabled);
                const byId = (id) => selects.find((el) => normalize(el.getAttribute('id') || '') === id);
                const fieldHint = (el) => {
                    const attrs = [
                        el.getAttribute('name') || '',
                        el.getAttribute('id') || '',
                        el.getAttribute('aria-label') || '',
                        el.getAttribute('title') || '',
                        el.getAttribute('placeholder') || '',
                        el.getAttribute('ng-model') || '',
                        el.getAttribute('data-ng-model') || '',
                        el.getAttribute('ng-options') || '',
                        el.getAttribute('data-ng-options') || '',
                        el.getAttribute('formcontrolname') || '',
                        el.className || '',
                    ].join(' ');
                    const box = el.closest('.form-group, .form-field, .row, td, th, div');
                    return `${normalize(attrs)} ${textOf(box)}`;
                };

                let target = null;
                if (kind === 'financial_year') {
                    target = byId('finyr') || selects.find((el) => fieldHint(el).includes('financial year'));
                } else if (kind === 'filing_period') {
                    target = byId('optvalue') || selects.find((el) => fieldHint(el).includes('return filing period'));
                } else if (kind === 'return_type') {
                    target = byId('rettyp') || selects.find((el) => fieldHint(el).includes('return type'));
                } else if (kind === 'month') {
                    const period = byId('optvalue');
                    const returnType = byId('rettyp');
                    const periodIndex = period ? selects.indexOf(period) : -1;
                    const returnIndex = returnType ? selects.indexOf(returnType) : -1;
                    if (periodIndex >= 0 && returnIndex > periodIndex) {
                        target = selects.slice(periodIndex + 1, returnIndex).find((el) => {
                            const id = normalize(el.getAttribute('id') || '');
                            return id !== 'finyr' && id !== 'optvalue' && id !== 'rettyp';
                        }) || null;
                    }
                    if (!target) {
                        target = selects.find((el) => {
                            const id = normalize(el.getAttribute('id') || '');
                            const hint = fieldHint(el);
                            return id !== 'finyr'
                                && id !== 'optvalue'
                                && id !== 'rettyp'
                                && /\\bmonth\\b/.test(hint)
                                && !hint.includes('return filing period')
                                && !hint.includes('financial year')
                                && !hint.includes('return type');
                        }) || null;
                    }
                }
                if (!target) return false;
                target.setAttribute('data-gst-automation-select', marker);
                return true;
            }""",
            [select_kind, marker],
        )
        if found:
            return f"select[data-gst-automation-select='{marker}']"
    except Exception:
        return None
    return None


async def _view_filed_selected_text_exact(page, select_kind: str) -> str | None:
    selector = await _mark_view_filed_select(page, select_kind)
    if not selector:
        return None
    try:
        text = await page.locator(selector).first.evaluate(
            """(el) => {
                const option = el.options && el.selectedIndex >= 0 ? el.options[el.selectedIndex] : null;
                return option ? ((option.textContent || option.label || option.value || '').replace(/\\s+/g, ' ').trim()) : '';
            }"""
        )
    except Exception:
        return None
    text = str(text or "").strip()
    return text or None


async def _select_view_filed_exact_option(
    page,
    *,
    select_kind: str,
    expected_tokens: list[str],
    timeout: int = 9000,
) -> str | None:
    selector = await _mark_view_filed_select(page, select_kind)
    if not selector:
        return None
    locator = page.locator(selector).first
    try:
        await locator.wait_for(state="visible", timeout=timeout)
    except Exception:
        return None
    try:
        options = await locator.evaluate(
            """(el) => Array.from(el.options || []).map((option) => ({
                value: (option.value || '').trim(),
                label: ((option.textContent || option.label || option.value || '').replace(/\\s+/g, ' ').trim())
            }))"""
        )
    except Exception:
        return None
    if not isinstance(options, list):
        return None

    expected = [item.strip() for item in expected_tokens if item and item.strip()]
    target: dict[str, str] | None = None
    for option in options:
        if not isinstance(option, dict):
            continue
        label = str(option.get("label") or "").strip()
        value = str(option.get("value") or "").strip()
        label_token = _normalize_matching_token(label)
        if not label or label_token in SELECT_PLACEHOLDER_TOKENS or label_token == "undefined":
            continue
        if _option_matches_expected(label, value, expected):
            target = {"label": label, "value": value}
            break
    if not target:
        return None

    for mode in ("label", "value"):
        try:
            if mode == "label" and target["label"]:
                await locator.select_option(label=target["label"], timeout=timeout)
            elif mode == "value" and target["value"]:
                await locator.select_option(value=target["value"], timeout=timeout)
            else:
                continue
            await asyncio.sleep(0.7)
            selected_text = await _view_filed_selected_text_exact(page, select_kind)
            if selected_text and _option_matches_expected(selected_text, selected_text, expected):
                return selected_text
        except Exception:
            continue
    return None


async def _select_view_filed_option_from_dom(
    page,
    *,
    select_kind: str,
    expected_tokens: list[str],
) -> str | None:
    tokens = [item.strip() for item in expected_tokens if item and item.strip()]
    if not tokens:
        return None
    try:
        selected = await page.evaluate(
            """([kind, needles]) => {
                const normalize = (value) => (value || '').toString().replace(/\\s+/g, ' ').trim().toLowerCase();
                const normalizedNeedles = (needles || []).map(normalize).filter(Boolean);
                if (!normalizedNeedles.length) return '';
                const isVisible = (el) => !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
                const textOf = (el) => normalize(el ? (el.innerText || el.textContent || '') : '');
                const hintOf = (el) => {
                    if (!el) return '';
                    const attrs = [
                        el.getAttribute('name') || '',
                        el.getAttribute('id') || '',
                        el.getAttribute('aria-label') || '',
                        el.getAttribute('title') || '',
                        el.getAttribute('placeholder') || '',
                        el.getAttribute('ng-model') || '',
                        el.getAttribute('data-ng-model') || '',
                        el.getAttribute('ng-options') || '',
                        el.getAttribute('data-ng-options') || '',
                        el.getAttribute('formcontrolname') || '',
                        el.className || '',
                    ].join(' ');
                    const label = el.closest('.form-group, .form-field, .row, td, th, div');
                    return `${normalize(attrs)} ${textOf(label)}`;
                };
                const placeholderTokens = new Set(['select', 'select one', 'select month', 'select period', '--select--', '-', '--']);
                const isPlaceholder = (label, value) => {
                    const ll = normalize(label);
                    const vv = normalize(value);
                    if (!ll) return true;
                    if (placeholderTokens.has(ll)) return true;
                    if (ll.includes('select') && !vv) return true;
                    return false;
                };
                const optionMatches = (optionLabel, optionValue) => {
                    const label = normalize(optionLabel);
                    const value = normalize(optionValue);
                    return normalizedNeedles.some((needle) => {
                        if (!needle) return false;
                        return label === needle || value === needle || label.includes(needle) || value.includes(needle);
                    });
                };
                const matchesKind = (el) => {
                    const hint = hintOf(el);
                    const id = normalize(el.getAttribute('id') || '');
                    const optionsText = Array.from(el.options || []).map((opt) => normalize(opt.textContent || opt.label || '')).join(' ');
                    if (kind === 'financial_year') {
                        return id === 'finyr' || hint.includes('financial year') || hint.includes('finyr')
                            || hint.includes('fin year') || hint.includes('reqyear') || hint.includes('fy');
                    }
                    if (kind === 'filing_period') {
                        return id === 'optvalue' || hint.includes('filing period') || hint.includes('periodicity') || hint.includes('frequency')
                            || hint.includes('reqperiod') || optionsText.includes('monthly');
                    }
                    if (kind === 'month') {
                        const index = selects.indexOf(el);
                        const filingIndex = selects.findIndex((candidate) => normalize(candidate.getAttribute('id') || '') === 'optvalue');
                        const returnIndex = selects.findIndex((candidate) => normalize(candidate.getAttribute('id') || '') === 'rettyp');
                        const isMonthByPosition = filingIndex >= 0 && returnIndex >= 0 && index > filingIndex && index < returnIndex;
                        return isMonthByPosition || hint.includes('reqmonth') || /\\bmonth\\b/.test(hint) || hint.includes('name mon') || hint.includes(' item.month');
                    }
                    if (kind === 'return_type') {
                        return id === 'rettyp' || hint.includes('return type') || hint.includes('type of return') || hint.includes('reqreturn')
                            || hint.includes('reqret') || optionsText.includes('gstr');
                    }
                    return false;
                };
                const selects = Array.from(document.querySelectorAll('select')).filter((el) => isVisible(el) && !el.disabled);
                if (!selects.length) return '';
                const candidates = selects.filter(matchesKind);
                const pool = candidates.length ? candidates : selects;
                for (const select of pool) {
                    const options = Array.from(select.options || []);
                    const target = options.find((opt) => {
                        const label = (opt.textContent || opt.label || '').toString().replace(/\\s+/g, ' ').trim();
                        const value = (opt.value || '').toString().trim();
                        if (isPlaceholder(label, value)) return false;
                        return optionMatches(label, value);
                    });
                    if (!target) continue;
                    const idx = options.indexOf(target);
                    try { select.selectedIndex = idx; } catch (e) {}
                    try { select.value = target.value; } catch (e) {}
                    for (const eventName of ['input', 'change', 'blur']) {
                        try { select.dispatchEvent(new Event(eventName, { bubbles: true, cancelable: true })); } catch (e) {}
                    }
                    try {
                        if (window.angular) {
                            const ngEl = window.angular.element(select);
                            try { ngEl.triggerHandler('change'); } catch (e) {}
                            const scope = (ngEl.scope && ngEl.scope()) || (ngEl.isolateScope && ngEl.isolateScope());
                            if (scope && scope.$applyAsync) scope.$applyAsync();
                        }
                    } catch (e) {}
                    return (target.textContent || target.label || target.value || '').toString().replace(/\\s+/g, ' ').trim();
                }
                return '';
            }""",
            [select_kind, tokens],
        )
        selected_text = str(selected or "").strip()
        return selected_text or None
    except Exception:
        return None


async def _select_view_filed_option(
    page,
    *,
    select_kind: str,
    selectors: list[str],
    expected_tokens: list[str],
    timeout: int = 7000,
) -> str | None:
    _ = selectors
    # View Filed Returns has stable field identities: finYr, optValue, retTyp,
    # and a single Month select between optValue and retTyp. Never fall back to
    # generic dropdown scanning here, because it can select "Monthly" as Month.
    return await _select_view_filed_exact_option(
        page,
        select_kind=select_kind,
        expected_tokens=expected_tokens,
        timeout=timeout,
    )


async def _select_view_filed_option_verified(
    page,
    *,
    select_kind: str,
    selectors: list[str],
    expected_tokens: list[str],
    attempts: int = 3,
    timeout: int = 7000,
    settle_seconds: float = 1.0,
) -> str | None:
    for _ in range(max(1, attempts)):
        selected_text = await _selected_view_filed_option_text(page, select_kind)
        if selected_text and _option_matches_expected(selected_text, selected_text, expected_tokens):
            return selected_text
        await _select_view_filed_option(
            page,
            select_kind=select_kind,
            selectors=selectors,
            expected_tokens=expected_tokens,
            timeout=timeout,
        )
        await asyncio.sleep(settle_seconds)
        selected_text = await _selected_view_filed_option_text(page, select_kind)
        if selected_text and _option_matches_expected(selected_text, selected_text, expected_tokens):
            return selected_text
    return None


async def _wait_for_view_filed_month_dropdown(page, expected_tokens: list[str], timeout_ms: int = 9000) -> bool:
    deadline = time.monotonic() + (timeout_ms / 1000.0)
    while time.monotonic() < deadline:
        selector = await _mark_view_filed_select(page, "month")
        if selector:
            try:
                options = await page.locator(selector).first.evaluate(
                    """(el) => Array.from(el.options || []).map((option) => ({
                        value: (option.value || '').trim(),
                        label: ((option.textContent || option.label || option.value || '').replace(/\\s+/g, ' ').trim())
                    }))"""
                )
            except Exception:
                options = []
            if isinstance(options, list):
                for option in options:
                    if not isinstance(option, dict):
                        continue
                    label = str(option.get("label") or "").strip()
                    value = str(option.get("value") or "").strip()
                    if label and _option_matches_expected(label, value, expected_tokens):
                        return True
        await asyncio.sleep(0.4)
    return False


async def _selected_view_filed_option_text(page, select_kind: str) -> str | None:
    exact_text = await _view_filed_selected_text_exact(page, select_kind)
    if exact_text:
        return exact_text
    try:
        selected = await page.evaluate(
            """(kind) => {
                const normalize = (value) => (value || '').toString().replace(/\\s+/g, ' ').trim().toLowerCase();
                const isVisible = (el) => !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
                const textOf = (el) => normalize(el ? (el.innerText || el.textContent || '') : '');
                const hintOf = (el) => {
                    if (!el) return '';
                    const attrs = [
                        el.getAttribute('name') || '',
                        el.getAttribute('id') || '',
                        el.getAttribute('aria-label') || '',
                        el.getAttribute('title') || '',
                        el.getAttribute('placeholder') || '',
                        el.getAttribute('ng-model') || '',
                        el.getAttribute('data-ng-model') || '',
                        el.getAttribute('ng-options') || '',
                        el.getAttribute('data-ng-options') || '',
                        el.getAttribute('formcontrolname') || '',
                        el.className || '',
                    ].join(' ');
                    const label = el.closest('.form-group, .form-field, .row, td, th, div');
                    return `${normalize(attrs)} ${textOf(label)}`;
                };
                const matchesKind = (el) => {
                    const hint = hintOf(el);
                    const id = normalize(el.getAttribute('id') || '');
                    if (kind === 'financial_year') {
                        return id === 'finyr' || hint.includes('financial year') || hint.includes('finyr')
                            || hint.includes('fin year') || hint.includes('reqyear') || hint.includes('fy');
                    }
                    if (kind === 'filing_period') {
                        return id === 'optvalue' || hint.includes('filing period') || hint.includes('periodicity')
                            || hint.includes('frequency') || hint.includes('reqperiod');
                    }
                    if (kind === 'month') {
                        const index = selects.indexOf(el);
                        const filingIndex = selects.findIndex((candidate) => normalize(candidate.getAttribute('id') || '') === 'optvalue');
                        const returnIndex = selects.findIndex((candidate) => normalize(candidate.getAttribute('id') || '') === 'rettyp');
                        const isMonthByPosition = filingIndex >= 0 && returnIndex >= 0 && index > filingIndex && index < returnIndex;
                        return isMonthByPosition || hint.includes('reqmonth') || /\\bmonth\\b/.test(hint) || hint.includes('name mon') || hint.includes(' item.month');
                    }
                    if (kind === 'return_type') {
                        return id === 'rettyp' || hint.includes('return type') || hint.includes('type of return')
                            || hint.includes('reqreturn') || hint.includes('reqret');
                    }
                    return false;
                };
                const selects = Array.from(document.querySelectorAll('select')).filter((el) => isVisible(el) && !el.disabled);
                const select = selects.find(matchesKind);
                if (!select) return '';
                const option = select.options && select.selectedIndex >= 0 ? select.options[select.selectedIndex] : null;
                return option ? ((option.textContent || option.label || option.value || '').replace(/\\s+/g, ' ').trim()) : '';
            }""",
            select_kind,
        )
        text = str(selected or "").strip()
        return text or None
    except Exception:
        return None


def _view_filed_financial_year_selectors() -> list[str]:
    return [
        "select#finYr",
        "select[id='finYr']",
        "select[name*='financial' i]",
        "select[name*='year' i]",
        "select[id*='fin' i]",
        "select[id*='financial' i]",
        "select[id*='year' i]",
        "select[data-ng-model*='year' i]",
        "select[ng-model*='year' i]",
        "form:has-text('Financial Year') select",
    ]


async def _select_and_verify_view_filed_financial_year(
    run_id: str,
    page,
    payload: GstAutomationFetchRequest,
    *,
    stage: str,
    attempts: int = 3,
) -> str:
    portal_fy = _portal_financial_year_label(payload.financial_year)
    fy_labels = _financial_year_label_candidates(portal_fy) + _financial_year_label_candidates(payload.financial_year)
    current_fy = await _selected_view_filed_option_text(page, "financial_year")
    if current_fy and _financial_year_labels_match(current_fy, portal_fy):
        _update_automation_run(run_id, message=f"Financial Year verified: {current_fy} ({stage})")
        return current_fy
    for attempt in range(1, attempts + 1):
        _update_automation_run(run_id, message=f"Selecting Financial Year: {portal_fy} ({stage}, attempt {attempt}/{attempts})")
        await _select_view_filed_option(
            page,
            select_kind="financial_year",
            selectors=_view_filed_financial_year_selectors(),
            expected_tokens=fy_labels,
            timeout=9000,
        )
        await asyncio.sleep(1.0)
        verified_fy = await _selected_view_filed_option_text(page, "financial_year")
        if verified_fy and _financial_year_labels_match(verified_fy, portal_fy):
            _update_automation_run(run_id, message=f"Financial Year verified: {verified_fy} ({stage})")
            return verified_fy
        _update_automation_run(
            run_id,
            message=f"Financial Year still wrong after {stage}: expected {portal_fy}, portal shows {verified_fy or 'not selected'}. Retrying...",
        )
    debug_path = await _capture_page_debug(run_id, page, f"financial_year_mismatch_{_safe_path_segment(stage)}_{_safe_path_segment(portal_fy)}")
    actual_text = await _selected_view_filed_option_text(page, "financial_year") or "not selected"
    raise RuntimeError(
        f"Financial Year mismatch. Application selected {portal_fy}, but GST portal shows {actual_text}. Debug saved: {debug_path}"
    )


async def _reset_view_filed_forms_dropdowns(page) -> None:
    # The GST View Filed Returns page is Angular-backed. Directly resetting
    # every <select> to "Select" can desync Angular's model and leave the Month
    # dropdown full of undefined values. A fresh menu navigation already opens
    # a clean form, so we only wait for the controls to exist here.
    try:
        await page.wait_for_selector("select#finYr, select#optValue, select#retTyp, select", timeout=9000)
    except Exception:
        pass
    await asyncio.sleep(0.8)


async def _set_view_filed_forms_filters_for_month(
    run_id: str,
    page,
    payload: GstAutomationFetchRequest,
    *,
    month_label: str,
    return_type: str = "GSTR3B",
) -> tuple[str | None, str | None, str | None, str | None]:
    _update_automation_run(run_id, message="Preparing GST portal selections from GSTPORTAL module...")
    await _reset_view_filed_forms_dropdowns(page)
    _update_automation_run(run_id, status="selecting", progress=66, message="Selecting Financial Year...")
    selected_fy = await _select_and_verify_view_filed_financial_year(
        run_id,
        page,
        payload,
        stage="initial",
        attempts=3,
    )

    filing_period_tokens = ["Monthly"]
    filing_period_selectors = [
        "select#optValue",
        "select[name*='filing' i]",
        "select[name*='frequency' i]",
        "select[name*='periodicity' i]",
        "select[name*='period' i]",
        "select[id*='filing' i]",
        "select[id*='frequency' i]",
        "select[id*='periodicity' i]",
        "select[data-ng-model*='period' i]",
        "select[ng-model*='period' i]",
        "form:has-text('Return Filing Period') select",
    ]

    return_type_tokens = _return_type_labels(return_type)
    return_type_selectors = [
        "select#retTyp",
        "select[name*='return' i]",
        "select[id*='return' i]",
        "select[name*='rtype' i]",
        "select[id*='rtype' i]",
        "select[name*='type' i]",
        "select[id*='type' i]",
        "select[data-ng-model*='reqret' i]",
        "select[ng-model*='reqret' i]",
        "form:has-text('Return Type') select",
    ]

    quarter_key = _quarter_for_month(month_label)
    month_tokens = _month_selection_candidates(month_label, payload.financial_year, quarter_key)
    month_selectors = [
        "select[name='mon']",
        "select[id='mon']",
        "select[data-ng-model*='reqmonth' i]",
        "select[ng-model*='reqmonth' i]",
        "select[data-ng-options*='item.month' i]",
        "select[name*='month' i]",
        "select[id*='month' i]",
        "form:has-text('Month') select",
    ]

    async def _ensure_monthly_month_and_return_type() -> tuple[str | None, str | None, str | None]:
        selected_filing_text: str | None = None
        selected_month_text: str | None = None
        selected_return_text: str | None = None
        for attempt in range(1, 4):
            _update_automation_run(run_id, status="selecting", progress=70, message=f"Selecting Return Type: {return_type}...")
            selected_return_text = await _select_view_filed_option_verified(
                page,
                select_kind="return_type",
                selectors=return_type_selectors,
                expected_tokens=return_type_tokens,
                attempts=2,
                timeout=9000,
                settle_seconds=1.0,
            )
            await asyncio.sleep(1.0)
            _update_automation_run(run_id, status="selecting", progress=71, message="Selecting Return Filing Period: Monthly...")
            selected_filing_text = await _select_view_filed_option_verified(
                page,
                select_kind="filing_period",
                selectors=filing_period_selectors,
                expected_tokens=filing_period_tokens,
                attempts=2,
                timeout=9000,
                settle_seconds=1.0,
            )
            await asyncio.sleep(1.2)
            _update_automation_run(run_id, status="selecting", progress=72, message=f"Waiting for Month dropdown for {month_label}...")
            await _wait_for_view_filed_month_dropdown(page, month_tokens, timeout_ms=9000)
            _update_automation_run(run_id, status="selecting", progress=73, message=f"Selecting Month {month_label}...")
            selected_month_text = await _select_view_filed_option_verified(
                page,
                select_kind="month",
                selectors=month_selectors,
                expected_tokens=month_tokens,
                attempts=2,
                timeout=9000,
                settle_seconds=1.0,
            )
            await asyncio.sleep(1.0)
            current_return = await _selected_view_filed_option_text(page, "return_type")
            current_filing = await _selected_view_filed_option_text(page, "filing_period")
            current_month = await _selected_view_filed_option_text(page, "month")
            return_ok = bool(current_return and _option_matches_expected(current_return, current_return, return_type_tokens))
            filing_ok = bool(current_filing and _option_matches_expected(current_filing, current_filing, filing_period_tokens))
            month_ok = bool(current_month and _option_matches_expected(current_month, current_month, month_tokens))
            if filing_ok and month_ok and return_ok:
                return current_filing, current_month, current_return
            _update_automation_run(
                run_id,
                message=(
                    f"GST dropdowns not stable yet (attempt {attempt}/3): "
                    f"Filing Period={current_filing or 'Select'}, "
                    f"Month={current_month or 'Select'}, "
                    f"Return Type={current_return or 'Select'}"
                ),
            )
        return selected_filing_text, selected_month_text, selected_return_text

    selected_filing, selected_month, selected_return_type = await _ensure_monthly_month_and_return_type()
    filing_selected = selected_filing

    _update_automation_run(run_id, message="Re-verifying Financial Year before SEARCH...")
    selected_fy = await _select_and_verify_view_filed_financial_year(
        run_id,
        page,
        payload,
        stage="before SEARCH",
        attempts=2,
    )

    current_filing = await _selected_view_filed_option_text(page, "filing_period")
    current_return_type = await _selected_view_filed_option_text(page, "return_type")
    current_month = await _selected_view_filed_option_text(page, "month")
    if not (
        current_filing
        and _option_matches_expected(current_filing, current_filing, filing_period_tokens)
        and current_return_type
        and _option_matches_expected(current_return_type, current_return_type, return_type_tokens)
        and current_month
        and _option_matches_expected(current_month, current_month, month_tokens)
    ):
        _update_automation_run(run_id, message="Dropdown reset detected before SEARCH. Reapplying Return Type, Monthly, and Month...")
        filing_selected, selected_month, selected_return_type = await _ensure_monthly_month_and_return_type()
        current_filing = await _selected_view_filed_option_text(page, "filing_period")
        current_return_type = await _selected_view_filed_option_text(page, "return_type")
        current_month = await _selected_view_filed_option_text(page, "month")
    filing_selected = current_filing if current_filing and _option_matches_expected(current_filing, current_filing, filing_period_tokens) else None
    selected_return_type = (
        current_return_type
        if current_return_type and _option_matches_expected(current_return_type, current_return_type, return_type_tokens)
        else None
    )
    selected_month = current_month if current_month and _option_matches_expected(current_month, current_month, month_tokens) else None
    _update_automation_run(
        run_id,
        message=(
            "GST selected values before SEARCH: "
            f"Financial Year={selected_fy or 'Select'}, "
            f"Filing Period={current_filing or 'Select'}, "
            f"Return Type={current_return_type or 'Select'}, "
            f"Month={current_month or 'Select'}"
        ),
    )
    if selected_fy:
        _update_automation_run(run_id, message=f"Verified Financial Year: {selected_fy}")
    if filing_selected:
        _update_automation_run(run_id, message=f"Verified Return Filing Period: {filing_selected}")
    if selected_return_type:
        _update_automation_run(run_id, message=f"Verified GSTR Type: {selected_return_type}")
        if return_type == "GSTR1":
            _update_automation_run(run_id, message="Verified GST Portal Return Type Label: GSTR-1/IFF/GSTR-1A")
    if selected_month:
        _update_automation_run(run_id, message=f"Verified Selected Month: {selected_month}")

    return selected_fy, filing_selected, selected_month, selected_return_type


async def _click_search_on_view_filed_forms(page) -> bool:
    try:
        clicked = bool(
            await page.evaluate(
                """() => {
                    const normalize = (value) => (value || '').toString().replace(/\\s+/g, ' ').trim().toLowerCase();
                    const isVisible = (el) => !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
                    const controls = Array.from(document.querySelectorAll('button, a, input[type=button], input[type=submit], [role=button]'));
                    const target = controls.find((control) => {
                        if (!isVisible(control) || control.disabled) return false;
                        const id = normalize(control.id || '');
                        const ngClick = normalize(control.getAttribute('ng-click') || control.getAttribute('data-ng-click') || '');
                        const text = normalize(control.innerText || control.textContent || control.value || control.getAttribute('aria-label') || control.getAttribute('title'));
                        return id === 'lotsearch' || id === 'srchbtn' || ngClick.includes('getefiledreturns') || text === 'search';
                    });
                    if (!target) return false;
                    target.scrollIntoView({ block: 'center', inline: 'center' });
                    try { target.focus(); } catch (e) {}
                    target.click();
                    return true;
                }""",
            )
        )
        if clicked:
            return True
    except Exception:
        pass
    clicked = await _click_first(
        page,
        [
            "#lotsearch",
            "button#lotsearch",
            "#srchbtn",
            "button#srchbtn",
            "input#srchbtn",
            "button:visible:has-text('SEARCH')",
            "input[type='button'][value*='SEARCH' i]",
            "input[type='submit'][value*='SEARCH' i]",
            "a:visible:has-text('SEARCH')",
        ],
        timeout=8000,
    )
    if clicked:
        return True
    clicked = await _click_search_button_srchbtn(page, timeout=8000)
    if clicked:
        return True
    clicked = await _click_search_button_hard(page, timeout=7000)
    if clicked:
        return True
    clicked = await _click_search_button(page, timeout=7000)
    if clicked:
        return True
    clicked = await _click_search_button_dom(page)
    if clicked:
        return True
    return False


async def _detect_efiled_return_row_state(page, return_type: str) -> dict[str, bool]:
    tokens = _return_type_result_tokens(return_type)
    try:
        state = await page.evaluate(
            """(tokens) => {
                const normalize = (value) => (value || '').toString().replace(/\\s+/g, ' ').trim().toLowerCase();
                const normalizedTokens = (tokens || []).map(normalize).filter(Boolean);
                const isVisible = (el) => !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
                const rows = Array.from(document.querySelectorAll('table tr, tbody tr, div[role=row], li, .table-row, .tbl-row'))
                    .filter((row) => isVisible(row));
                const matchesReturn = (text) => normalizedTokens.some((token) => token && text.includes(token));
                for (const row of rows) {
                    const text = normalize(row.innerText || row.textContent || '');
                    if (!matchesReturn(text)) continue;
                    const controls = Array.from(row.querySelectorAll('button, a, input[type=button], input[type=submit], [role=button]'));
                    const viewControl = controls.find((control) => {
                        if (!isVisible(control) || control.disabled) return false;
                        const controlText = normalize(
                            control.innerText || control.textContent || control.value || control.getAttribute('aria-label') || control.getAttribute('title')
                        );
                        return controlText === 'view' || controlText.includes('view');
                    });
                    return { row_found: true, view_found: !!viewControl };
                }
                const allViewControls = Array.from(document.querySelectorAll('button, a, input[type=button], input[type=submit], [role=button]'))
                    .filter((control) => {
                        if (!isVisible(control) || control.disabled) return false;
                        const text = normalize(control.innerText || control.textContent || control.value || control.getAttribute('aria-label') || control.getAttribute('title'));
                        return text === 'view' || text.includes('view');
                    });
                if (allViewControls.length === 1) {
                    return { row_found: true, view_found: true };
                }
                return { row_found: false, view_found: false };
            }""",
            tokens,
        )
        if isinstance(state, dict):
            return {
                "row_found": bool(state.get("row_found")),
                "view_found": bool(state.get("view_found")),
            }
    except Exception:
        pass
    return {"row_found": False, "view_found": False}


async def _detect_efiled_gstr3b_row_state(page) -> dict[str, bool]:
    return await _detect_efiled_return_row_state(page, "GSTR3B")


async def _click_locator_with_mouse_fallback(page, locator, timeout: int = 3000) -> bool:
    try:
        await locator.wait_for(state="visible", timeout=timeout)
    except Exception:
        return False
    try:
        disabled = await locator.evaluate(
            "(el) => !!(el.disabled || el.getAttribute('aria-disabled') === 'true' || el.classList.contains('disabled'))"
        )
        if disabled:
            return False
    except Exception:
        pass
    try:
        await locator.scroll_into_view_if_needed(timeout=1200)
    except Exception:
        pass
    try:
        await locator.click(timeout=timeout)
        await asyncio.sleep(0.25)
        return True
    except Exception:
        pass
    try:
        await locator.click(timeout=timeout, force=True)
        await asyncio.sleep(0.25)
        return True
    except Exception:
        pass
    try:
        box = await locator.bounding_box()
        if box:
            await page.mouse.click(box["x"] + (box["width"] / 2), box["y"] + (box["height"] / 2))
            await asyncio.sleep(0.25)
            return True
    except Exception:
        pass
    return False


async def _click_gstr2_generate_button_exact(page, file_format: str) -> bool:
    format_token = (file_format or "").strip().upper()
    exact_text = (
        "generate json file to download"
        if format_token == "JSON"
        else "generate excel file to download"
        if format_token == "EXCEL"
        else ""
    )
    if not exact_text:
        return False
    try:
        target = await page.evaluate(
            """(exactText) => {
                const normalize = (value) => (value || '').toString().replace(/\\s+/g, ' ').trim().toLowerCase();
                const isVisible = (el) => !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
                const controls = Array.from(document.querySelectorAll(
                    'button, a, input[type=button], input[type=submit], [role=button], [ng-click], [data-ng-click], [onclick], .btn'
                )).filter((control, index, array) => array.indexOf(control) === index);
                const target = controls.find((control) => {
                    if (!isVisible(control) || control.disabled || control.closest('.navbar, nav, header, .top-menu, .menu')) return false;
                    const text = normalize(
                        control.innerText ||
                        control.textContent ||
                        control.value ||
                        control.getAttribute('aria-label') ||
                        control.getAttribute('title') ||
                        control.getAttribute('ng-click') ||
                        control.getAttribute('data-ng-click') ||
                        control.getAttribute('onclick') ||
                        ''
                    );
                    return text === exactText || text.includes(exactText);
                });
                if (!target) return null;
                target.scrollIntoView({ block: 'center', inline: 'center' });
                try { target.focus(); } catch (e) {}
                const rect = target.getBoundingClientRect();
                return {
                    x: rect.left + (rect.width / 2),
                    y: rect.top + (rect.height / 2),
                    width: rect.width,
                    height: rect.height,
                };
            }""",
            exact_text,
        )
    except Exception:
        target = None
    if not target:
        return False
    try:
        await page.mouse.move(float(target["x"]), float(target["y"]))
        await asyncio.sleep(0.15)
        await page.mouse.down()
        await asyncio.sleep(0.12)
        await page.mouse.up()
        await asyncio.sleep(0.35)
        return True
    except Exception:
        pass
    try:
        await page.keyboard.press("Enter")
        await asyncio.sleep(0.35)
        return True
    except Exception:
        pass
    try:
        return bool(
            await page.evaluate(
                """(exactText) => {
                    const normalize = (value) => (value || '').toString().replace(/\\s+/g, ' ').trim().toLowerCase();
                    const isVisible = (el) => !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
                    const controls = Array.from(document.querySelectorAll(
                        'button, a, input[type=button], input[type=submit], [role=button], [ng-click], [data-ng-click], [onclick], .btn'
                    ));
                    const target = controls.find((control) => {
                        if (!isVisible(control) || control.disabled || control.closest('.navbar, nav, header, .top-menu, .menu')) return false;
                        const text = normalize(control.innerText || control.textContent || control.value || control.getAttribute('aria-label') || control.getAttribute('title') || '');
                        return text === exactText || text.includes(exactText);
                    });
                    if (!target) return false;
                    target.scrollIntoView({ block: 'center', inline: 'center' });
                    try { target.focus(); } catch (e) {}
                    for (const eventName of ['pointerover', 'pointerenter', 'mouseover', 'mouseenter', 'pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
                        try {
                            target.dispatchEvent(new MouseEvent(eventName, { bubbles: true, cancelable: true, view: window }));
                        } catch (e) {}
                    }
                    try { target.click(); } catch (e) {}
                    return true;
                }""",
                exact_text,
            )
        )
    except Exception:
        return False


async def _wait_for_efiled_results(
    run_id: str,
    page,
    *,
    month: str,
    return_type: str = "GSTR3B",
    timeout_ms: int = 30000,
) -> str:
    deadline = time.monotonic() + (timeout_ms / 1000.0)
    while time.monotonic() < deadline:
        if await _session_expired_on_page(page):
            raise RuntimeError("GST Session Expired")
        row_state = await _detect_efiled_return_row_state(page, return_type)
        if row_state.get("row_found"):
            return "found"
        if await _has_visible_text(
            page,
            [
                "no records found",
                "no return filed",
                "no data found",
                "record not found",
                "return not filed",
            ],
            timeout=600,
        ):
            return "empty"
        try:
            await page.wait_for_load_state("networkidle", timeout=1200)
        except Exception:
            pass
        await asyncio.sleep(0.35)
    debug_path = await _capture_page_debug(run_id, page, f"efiled_results_timeout_{month}")
    _update_automation_run(run_id, message=f"Results wait debug saved: {debug_path}")
    return "timeout"


async def _click_view_download_cell_for_return_row(page, return_type: str) -> bool:
    tokens = _return_type_result_tokens(return_type)
    selectors: list[str] = []
    for token in tokens:
        escaped = _escape_selector_text(token)
        selectors.extend(
            [
                f'table tr:has-text("{escaped}") td:last-child a:visible:has-text("View")',
                f'table tr:has-text("{escaped}") td:last-child button:visible:has-text("View")',
                f'table tr:has-text("{escaped}") td:last-child input[type="button"][value*="View" i]:visible',
                f'table tr:has-text("{escaped}") td:last-child input[type="submit"][value*="View" i]:visible',
                f'table tr:has-text("{escaped}") td:last-child [role="button"]:visible:has-text("View")',
                f'table tr:has-text("{escaped}") td:last-child [ng-click]:visible:has-text("View")',
                f'table tr:has-text("{escaped}") td:last-child [data-ng-click]:visible:has-text("View")',
                f'table tr:has-text("{escaped}") td:last-child a:visible',
                f'table tr:has-text("{escaped}") td:last-child button:visible',
            ]
        )
    for selector in selectors:
        try:
            locator = page.locator(selector).first
            if await page.locator(selector).count() < 1:
                continue
            if await _click_locator_with_mouse_fallback(page, locator, timeout=3500):
                return True
        except Exception:
            continue

    try:
        return bool(
            await page.evaluate(
                """(tokens) => {
                    const normalize = (value) => (value || '').toString().replace(/\\s+/g, ' ').trim().toLowerCase();
                    const normalizedTokens = (tokens || []).map(normalize).filter(Boolean);
                    const isVisible = (el) => !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
                    const dispatchClick = (target) => {
                        if (!target || !isVisible(target)) return false;
                        target.scrollIntoView({ block: 'center', inline: 'center' });
                        try { target.focus(); } catch (e) {}
                        for (const eventName of ['mouseover', 'mouseenter', 'mousedown', 'mouseup', 'click']) {
                            try { target.dispatchEvent(new MouseEvent(eventName, { bubbles: true, cancelable: true, view: window })); } catch (e) {}
                        }
                        try { target.click(); } catch (e) {}
                        return true;
                    };
                    const matchesReturn = (text) => normalizedTokens.some((token) => token && text.includes(token));
                    const rows = Array.from(document.querySelectorAll('table tr, tbody tr'))
                        .filter((row) => isVisible(row));
                    for (const row of rows) {
                        const rowText = normalize(row.innerText || row.textContent || '');
                        if (!matchesReturn(rowText)) continue;
                        const cells = Array.from(row.querySelectorAll('td, [role=cell]')).filter((cell) => isVisible(cell));
                        const cellCandidates = [];
                        if (cells.length) {
                            cellCandidates.push(cells[cells.length - 1]);
                            if (cells.length > 1) cellCandidates.push(cells[cells.length - 2]);
                        }
                        cellCandidates.push(row);
                        for (const cell of cellCandidates) {
                            const controls = Array.from(cell.querySelectorAll('a, button, input[type=button], input[type=submit], [role=button], [ng-click], [data-ng-click]'));
                            const viewControl = controls.find((control) => {
                                if (!isVisible(control) || control.disabled) return false;
                                const text = normalize(
                                    control.innerText ||
                                    control.textContent ||
                                    control.value ||
                                    control.getAttribute('aria-label') ||
                                    control.getAttribute('title') ||
                                    control.getAttribute('ng-click') ||
                                    control.getAttribute('data-ng-click')
                                );
                                return text === 'view' || text.includes('view');
                            });
                            if (viewControl && dispatchClick(viewControl)) return true;
                        }
                    }
                    const allRows = rows.filter((row) => !normalize(row.innerText || row.textContent || '').includes('return type financial year'));
                    const allViewControls = Array.from(document.querySelectorAll('table a, table button, table input[type=button], table input[type=submit], table [role=button], table [ng-click], table [data-ng-click]'))
                        .filter((control) => {
                            if (!isVisible(control) || control.disabled) return false;
                            const text = normalize(
                                control.innerText ||
                                control.textContent ||
                                control.value ||
                                control.getAttribute('aria-label') ||
                                control.getAttribute('title') ||
                                control.getAttribute('ng-click') ||
                                control.getAttribute('data-ng-click')
                            );
                            return text === 'view' || text.includes('view');
                        });
                    if (allRows.length === 1 && allViewControls.length === 1) {
                        return dispatchClick(allViewControls[0]);
                    }
                    return false;
                }""",
                tokens,
            )
        )
    except Exception:
        return False


async def _click_view_for_return_row(page, return_type: str) -> bool:
    clicked = await _click_view_download_cell_for_return_row(page, return_type)
    if clicked:
        return True
    tokens = _return_type_result_tokens(return_type)
    clicked = await _click_first(
        page,
        [
            *[
                f"tr:has-text('{_escape_selector_text(token)}') button:visible:has-text('VIEW')"
                for token in tokens
            ],
            *[
                f"tr:has-text('{_escape_selector_text(token)}') a:visible:has-text('VIEW')"
                for token in tokens
            ],
            *[
                f"tr:has-text('{_escape_selector_text(token)}') input[type='button'][value*='VIEW' i]"
                for token in tokens
            ],
        ],
        timeout=7000,
    )
    if clicked:
        return True
    try:
        clicked = bool(
            await page.evaluate(
                """(tokens) => {
                    const normalize = (value) => (value || '').toString().replace(/\\s+/g, ' ').trim().toLowerCase();
                    const normalizedTokens = (tokens || []).map(normalize).filter(Boolean);
                    const isVisible = (el) => !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
                    const rows = Array.from(document.querySelectorAll('table tr, tbody tr, div[role=row], li, .table-row, .tbl-row'))
                        .filter((row) => isVisible(row));
                    const matchesReturn = (text) => normalizedTokens.some((token) => token && text.includes(token));
                    for (const row of rows) {
                        const text = normalize(row.innerText || row.textContent || '');
                        if (!matchesReturn(text)) continue;
                        const controls = Array.from(row.querySelectorAll('button, a, input[type=button], input[type=submit], [role=button]'));
                        const viewControl = controls.find((control) => {
                            if (!isVisible(control) || control.disabled) return false;
                            const controlText = normalize(
                                control.innerText || control.textContent || control.value || control.getAttribute('aria-label') || control.getAttribute('title')
                            );
                            return controlText === 'view' || controlText.includes('view');
                        });
                        if (viewControl) {
                            viewControl.scrollIntoView({ block: 'center', inline: 'center' });
                            try { viewControl.focus(); } catch (e) {}
                            viewControl.click();
                            return true;
                        }
                    }
                    const allViewControls = Array.from(document.querySelectorAll('button, a, input[type=button], input[type=submit], [role=button]'))
                        .filter((control) => {
                            if (!isVisible(control) || control.disabled) return false;
                            const text = normalize(control.innerText || control.textContent || control.value || control.getAttribute('aria-label') || control.getAttribute('title'));
                            return text === 'view' || text.includes('view');
                        });
                    if (allViewControls.length === 1) {
                        const target = allViewControls[0];
                        target.scrollIntoView({ block: 'center', inline: 'center' });
                        try { target.focus(); } catch (e) {}
                        target.click();
                        return true;
                    }
                    return false;
                }""",
                tokens,
            )
        )
        return clicked
    except Exception:
        return False


async def _click_view_for_gstr3b_row(page) -> bool:
    return await _click_view_for_return_row(page, "GSTR3B")


async def _open_return_form_from_results(run_id: str, page, *, month: str, return_type: str):
    row_state = await _detect_efiled_return_row_state(page, return_type)
    if not row_state.get("row_found"):
        raise RuntimeError("Return Not Found")
    if not row_state.get("view_found"):
        raise RuntimeError("View Button Missing")

    before_pages = list(page.context.pages)
    before_url = (page.url or "").lower()
    _update_automation_run(run_id, message=f"Clicking View button for {return_type} row...")
    clicked = await _click_view_for_return_row(page, return_type)
    if not clicked:
        raise RuntimeError("View Button Missing")

    await asyncio.sleep(0.5)
    current_pages = list(page.context.pages)
    target_page = page
    if len(current_pages) > len(before_pages):
        target_page = current_pages[-1]
    try:
        await target_page.bring_to_front()
    except Exception:
        pass
    try:
        await target_page.wait_for_load_state("networkidle", timeout=20000)
    except Exception:
        pass
    try:
        await target_page.wait_for_url(lambda url: "efiledreturns" not in url.lower(), timeout=8000)
    except Exception:
        pass

    url = (target_page.url or "").lower()
    if "returns/auth/efiledreturns" in url and url == before_url:
        _update_automation_run(run_id, message=f"View click did not navigate yet. Retrying {return_type} View/Download cell...")
        clicked_again = await _click_view_download_cell_for_return_row(page, return_type)
        if clicked_again:
            try:
                await target_page.wait_for_load_state("networkidle", timeout=20000)
            except Exception:
                pass
            try:
                await target_page.wait_for_url(lambda changed_url: "efiledreturns" not in changed_url.lower(), timeout=10000)
            except Exception:
                pass
            url = (target_page.url or "").lower()
        if "returns/auth/efiledreturns" in url:
            debug_path = await _capture_page_debug(run_id, target_page, f"{return_type.lower()}_view_still_on_efiled_{month}")
            raise RuntimeError(f"VIEW Button did not open {return_type} form. Debug saved: {debug_path}")
    if return_type == "GSTR3B" and ("returns/auth/gstr3b" in url or "returns/auth/gstr/3b" in url):
        return target_page
    if return_type == "GSTR1" and ("returns/auth/gstr1" in url or "returns/auth/gstr/1" in url):
        return target_page
    if await _has_visible_text(target_page, _return_type_result_tokens(return_type) + ["download", "download json"], timeout=2500):
        return target_page

    debug_path = await _capture_page_debug(run_id, target_page, f"{return_type.lower()}_open_failed_{month}")
    raise RuntimeError(f"VIEW Button did not open {return_type} form. Debug saved: {debug_path}")


async def _open_gstr3b_form_from_results(run_id: str, page, *, month: str):
    return await _open_return_form_from_results(run_id, page, month=month, return_type="GSTR3B")


async def _click_download_filed_gstr3b(page) -> bool:
    await _close_gstr3b_system_summary_modal(page)
    clicked = await _click_first(
        page,
        [
            "button:visible:has-text('Download Filed GSTR3B')",
            "a:visible:has-text('Download Filed GSTR3B')",
            "input[type='button'][value*='Download Filed GSTR3B' i]",
            "input[type='submit'][value*='Download Filed GSTR3B' i]",
            "button:visible:has-text('Download GSTR3B')",
            "a:visible:has-text('Download GSTR3B')",
            "button:visible:has-text('Download')",
            "a:visible:has-text('Download')",
        ],
        timeout=9000,
    )
    if clicked:
        return True
    try:
        return bool(
            await page.evaluate(
                """() => {
                    const normalize = (value) => (value || '').toString().replace(/\\s+/g, ' ').trim().toLowerCase();
                    const isVisible = (el) => !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
                    const controls = Array.from(document.querySelectorAll('button, a, input[type=button], input[type=submit], [role=button]'));
                    const target = controls.find((control) => {
                        if (!isVisible(control) || control.disabled) return false;
                        const text = normalize(control.innerText || control.textContent || control.value || control.getAttribute('aria-label') || control.getAttribute('title'));
                        return (
                            text.includes('download filed gstr3b')
                            || text.includes('download gstr3b')
                            || (text.includes('download') && text.includes('gstr-3b'))
                        );
                    });
                    if (!target) return false;
                    target.scrollIntoView({ block: 'center', inline: 'center' });
                    try { target.focus(); } catch (e) {}
                    target.click();
                    return true;
                }""",
            )
        )
    except Exception:
        return False


async def _close_gstr3b_system_summary_modal(page) -> bool:
    closed = False
    for _ in range(4):
        try:
            has_modal = await page.evaluate(
                """() => {
                    const normalize = (value) => (value || '').toString().replace(/\\s+/g, ' ').trim().toLowerCase();
                    const isVisible = (el) => !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
                    const body = normalize(document.body?.innerText || '');
                    if (!body.includes('system generated summary for gstr-3b')) return false;
                    return Array.from(document.querySelectorAll('button, a, input[type=button], input[type=submit], [role=button]'))
                        .some((control) => {
                            if (!isVisible(control) || control.disabled) return false;
                            const text = normalize(control.innerText || control.textContent || control.value || control.getAttribute('aria-label') || control.getAttribute('title'));
                            return text === 'close' || text.includes('close');
                        });
                }"""
            )
        except Exception:
            has_modal = False
        if not has_modal:
            break
        try:
            clicked = bool(
                await page.evaluate(
                    """() => {
                        const normalize = (value) => (value || '').toString().replace(/\\s+/g, ' ').trim().toLowerCase();
                        const isVisible = (el) => !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
                        const controls = Array.from(document.querySelectorAll('button, a, input[type=button], input[type=submit], [role=button]'));
                        const target = controls.reverse().find((control) => {
                            if (!isVisible(control) || control.disabled) return false;
                            const text = normalize(control.innerText || control.textContent || control.value || control.getAttribute('aria-label') || control.getAttribute('title'));
                            return text === 'close' || text.includes('close');
                        });
                        if (!target) return false;
                        target.scrollIntoView({ block: 'center', inline: 'center' });
                        try { target.focus(); } catch (e) {}
                        target.click();
                        return true;
                    }"""
                )
            )
            closed = clicked or closed
        except Exception:
            pass
        await asyncio.sleep(1.0)
        try:
            await page.wait_for_function(
                """() => !(document.body?.innerText || '').toLowerCase().includes('system generated summary for gstr-3b')""",
                timeout=3000,
            )
            break
        except Exception:
            pass
    return closed


async def _download_gstr3b_pdf_for_month(
    run_id: str,
    page,
    payload: GstAutomationFetchRequest,
    *,
    month: str,
) -> None:
    download_dir = _gstr3b_download_dir(payload, month)
    download_dir.mkdir(parents=True, exist_ok=True)

    clicked = False
    download = None
    try:
        async with page.expect_download(timeout=60000) as download_info:
            if await _close_gstr3b_system_summary_modal(page):
                _update_automation_run(run_id, message="Closed GSTR3B system generated summary popup.")
                await asyncio.sleep(1.0)
            clicked = await _click_download_filed_gstr3b(page)
            if not clicked:
                raise RuntimeError("Download Button Missing")
        download = await download_info.value
    except RuntimeError:
        raise
    except Exception:
        if not clicked:
            raise RuntimeError("Download Button Missing")
        raise RuntimeError("File Download Failed")

    if not download:
        raise RuntimeError("File Download Failed")

    suggested = (download.suggested_filename or "").strip() or f"GSTR3B_{month}_{_format_financial_year(payload.financial_year)}.pdf"
    suffix = Path(suggested).suffix or ".pdf"
    if suffix.lower() != ".pdf":
        suffix = ".pdf"
    base_name = Path(suggested).stem or f"GSTR3B_{month}_{_format_financial_year(payload.financial_year)}"
    target = download_dir / f"{_safe_path_segment(base_name)}{suffix}"
    counter = 1
    while target.exists():
        counter += 1
        target = download_dir / f"{_safe_path_segment(base_name)}_{counter}{suffix}"

    try:
        await download.save_as(str(target))
    except Exception as exc:
        raise RuntimeError(f"File Download Failed: {exc}") from exc

    quarter = _quarter_for_month(month)
    _append_download_record(
        run_id,
        quarter=quarter,
        month=month,
        return_type="GSTR3B",
        file_format="PDF",
        status="downloaded",
        file_path=str(target),
        file_name=target.name,
        message="Download Completed",
    )
    _update_automation_run(run_id, message=f"File Saved: {target.name}")


def _return_download_dir(payload: GstAutomationFetchRequest, month: str, return_type: str) -> Path:
    return (
        _repo_root()
        / "GSTDownloads"
        / _safe_path_segment(payload.company_name)
        / _safe_path_segment(_format_financial_year(payload.financial_year))
        / _safe_path_segment(return_type)
        / _safe_path_segment(month)
    )


async def _click_gstr1_download_control(page, file_format: str) -> bool:
    await _close_return_page_overlays(page)
    format_token = (file_format or "").strip().upper()
    if format_token == "JSON":
        selectors = [
            "button:visible:has-text('DOWNLOAD JSON')",
            "a:visible:has-text('DOWNLOAD JSON')",
            "button:visible:has-text('Download JSON')",
            "a:visible:has-text('Download JSON')",
            "button:visible:has-text('GENERATE JSON')",
            "a:visible:has-text('GENERATE JSON')",
            "button:visible:has-text('Generate JSON')",
            "a:visible:has-text('Generate JSON')",
            "button:visible:has-text('DOWNLOAD GSTR1')",
            "a:visible:has-text('DOWNLOAD GSTR1')",
            "button:visible:has-text('DOWNLOAD GSTR-1')",
            "a:visible:has-text('DOWNLOAD GSTR-1')",
            "input[type='button'][value*='DOWNLOAD JSON' i]:visible",
            "input[type='submit'][value*='DOWNLOAD JSON' i]:visible",
            "input[type='button'][value*='GENERATE JSON' i]:visible",
            "input[type='submit'][value*='GENERATE JSON' i]:visible",
            "input[type='button'][value*='DOWNLOAD GSTR' i]:visible",
            "input[type='submit'][value*='DOWNLOAD GSTR' i]:visible",
        ]
    elif format_token == "EXCEL":
        selectors = [
            "button:visible:has-text('DOWNLOAD EXCEL')",
            "a:visible:has-text('DOWNLOAD EXCEL')",
            "button:visible:has-text('Download Excel')",
            "a:visible:has-text('Download Excel')",
            "button:visible:has-text('DOWNLOAD XLS')",
            "a:visible:has-text('DOWNLOAD XLS')",
            "button:visible:has-text('DOWNLOAD XLSX')",
            "a:visible:has-text('DOWNLOAD XLSX')",
            "input[type='button'][value*='DOWNLOAD EXCEL' i]:visible",
            "input[type='submit'][value*='DOWNLOAD EXCEL' i]:visible",
            "input[type='button'][value*='XLS' i]:visible",
            "input[type='submit'][value*='XLS' i]:visible",
        ]
    else:
        selectors = [
            "button:visible:has-text('DOWNLOAD PDF')",
            "a:visible:has-text('DOWNLOAD PDF')",
            "button:visible:has-text('Download PDF')",
            "a:visible:has-text('Download PDF')",
            "button:visible:has-text('DOWNLOAD GSTR1 PDF')",
            "a:visible:has-text('DOWNLOAD GSTR1 PDF')",
            "button:visible:has-text('DOWNLOAD GSTR-1 PDF')",
            "a:visible:has-text('DOWNLOAD GSTR-1 PDF')",
            "input[type='button'][value*='DOWNLOAD PDF' i]:visible",
            "input[type='submit'][value*='DOWNLOAD PDF' i]:visible",
        ]

    for selector in selectors:
        try:
            locator_group = page.locator(selector)
            if await locator_group.count() < 1:
                continue
            if await _click_locator_with_mouse_fallback(page, locator_group.first, timeout=3500):
                return True
        except Exception:
            continue

    format_tokens = {
        "JSON": ["json", ".json"],
        "EXCEL": ["excel", "xlsx", "xls", ".xlsx", ".xls"],
        "PDF": ["pdf", ".pdf"],
    }.get(format_token, [format_token.lower()])
    try:
        return bool(
            await page.evaluate(
                """([formatTokens]) => {
                    const normalize = (value) => (value || '').toString().replace(/\\s+/g, ' ').trim().toLowerCase();
                    const isVisible = (el) => !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
                    const formatNeedles = (formatTokens || []).map(normalize).filter(Boolean);
                    const isHeaderDownloadMenu = (control, text) => {
                        const href = normalize(control.getAttribute('href') || '');
                        const className = normalize(control.className || '');
                        if (control.closest('.navbar, nav, header, .dropdown-menu, .top-menu, .menu')) return true;
                        if ((text === 'downloads' || text === 'download') && (href === '#' || className.includes('dropdown'))) return true;
                        return false;
                    };
                    const controls = Array.from(document.querySelectorAll(
                        'main button, main a, main input[type=button], main input[type=submit], main [role=button], main [ng-click], main [data-ng-click], main [onclick], ' +
                        'section button, section a, section input[type=button], section input[type=submit], section [role=button], section [ng-click], section [data-ng-click], section [onclick], ' +
                        '.container button, .container a, .container input[type=button], .container input[type=submit], .container [role=button], .container [ng-click], .container [data-ng-click], .container [onclick], ' +
                        '.content button, .content a, .content input[type=button], .content input[type=submit], .content [role=button], .content [ng-click], .content [data-ng-click], .content [onclick], ' +
                        'button, a, input[type=button], input[type=submit], [role=button], [ng-click], [data-ng-click], [onclick]'
                    ))
                        .filter((control, index, array) => array.indexOf(control) === index)
                        .filter((control) => isVisible(control) && !control.disabled);
                    const textOf = (control) => normalize(
                        control.innerText ||
                        control.textContent ||
                        control.value ||
                        control.getAttribute('aria-label') ||
                        control.getAttribute('title') ||
                        control.getAttribute('ng-click') ||
                        control.getAttribute('data-ng-click') ||
                        control.getAttribute('onclick') ||
                        control.getAttribute('href') ||
                        ''
                    );
                    const score = (control) => {
                        const text = textOf(control);
                        if (!text || isHeaderDownloadMenu(control, text)) return 0;
                        const hasFormat = formatNeedles.some((token) => token && text.includes(token));
                        const hasDownload = text.includes('download');
                        const hasGenerate = text.includes('generate');
                        const hasGstr1 = text.includes('gstr1') || text.includes('gstr-1') || text.includes('gstr 1');
                        const isJson = formatNeedles.some((token) => token === 'json' || token === '.json');
                        if (isJson && hasDownload && hasFormat) return 180;
                        if (isJson && hasGenerate && hasFormat) return 170;
                        if (isJson && hasDownload && hasGstr1) return 150;
                        if (hasDownload && hasFormat && hasGstr1) return 140;
                        if (hasDownload && hasFormat) return 130;
                        if (hasGenerate && hasFormat) return 120;
                        if (hasFormat && hasGstr1) return 100;
                        return 0;
                    };
                    const scrollPoints = [0, Math.floor(document.body.scrollHeight * 0.25), Math.floor(document.body.scrollHeight * 0.55), Math.floor(document.body.scrollHeight * 0.85), document.body.scrollHeight];
                    for (const point of scrollPoints) {
                        try { window.scrollTo(0, point); } catch (e) {}
                        const ranked = controls
                            .filter((control) => isVisible(control))
                            .map((control) => ({ control, score: score(control) }))
                            .filter((item) => item.score >= 100)
                            .sort((left, right) => right.score - left.score);
                        if (ranked.length) {
                            const target = ranked[0].control;
                            target.scrollIntoView({ block: 'center', inline: 'center' });
                            try { target.focus(); } catch (e) {}
                            for (const eventName of ['mouseover', 'mouseenter', 'mousedown', 'mouseup', 'click']) {
                                try { target.dispatchEvent(new MouseEvent(eventName, { bubbles: true, cancelable: true, view: window })); } catch (e) {}
                            }
                            try { target.click(); } catch (e) {}
                            return true;
                        }
                    }
                    return false;
                }""",
                [format_tokens],
            )
        )
    except Exception:
        return False


async def _click_gstr2_generate_file_control(page, file_format: str) -> bool:
    await _close_return_page_overlays(page)
    await _wait_for_page_blockers_hidden(page, timeout_ms=8000)
    format_token = (file_format or "").strip().upper()
    if format_token == "JSON":
        selectors = [
            "button:visible:has-text('GENERATE JSON FILE TO DOWNLOAD')",
            "a:visible:has-text('GENERATE JSON FILE TO DOWNLOAD')",
            "button:visible:has-text('Generate JSON File to Download')",
            "a:visible:has-text('Generate JSON File to Download')",
            "button:visible:has-text('GENERATE JSON')",
            "a:visible:has-text('GENERATE JSON')",
            "input[type='button'][value*='GENERATE JSON FILE TO DOWNLOAD' i]:visible",
            "input[type='submit'][value*='GENERATE JSON FILE TO DOWNLOAD' i]:visible",
            "input[type='button'][value*='GENERATE JSON' i]:visible",
            "input[type='submit'][value*='GENERATE JSON' i]:visible",
        ]
    elif format_token == "EXCEL":
        selectors = [
            "button:visible:has-text('GENERATE EXCEL FILE TO DOWNLOAD')",
            "a:visible:has-text('GENERATE EXCEL FILE TO DOWNLOAD')",
            "button:visible:has-text('Generate Excel File to Download')",
            "a:visible:has-text('Generate Excel File to Download')",
            "button:visible:has-text('GENERATE EXCEL')",
            "a:visible:has-text('GENERATE EXCEL')",
            "button:visible:has-text('GENERATE XLS')",
            "a:visible:has-text('GENERATE XLS')",
            "input[type='button'][value*='GENERATE EXCEL FILE TO DOWNLOAD' i]:visible",
            "input[type='submit'][value*='GENERATE EXCEL FILE TO DOWNLOAD' i]:visible",
            "input[type='button'][value*='GENERATE EXCEL' i]:visible",
            "input[type='submit'][value*='GENERATE EXCEL' i]:visible",
            "input[type='button'][value*='GENERATE XLS' i]:visible",
            "input[type='submit'][value*='GENERATE XLS' i]:visible",
        ]
    else:
        selectors = []

    exact_text = (
        "generate json file to download"
        if format_token == "JSON"
        else "generate excel file to download"
        if format_token == "EXCEL"
        else ""
    )
    if await _click_gstr2_generate_button_exact(page, format_token):
        return True

    for selector in selectors:
        try:
            locator_group = page.locator(selector)
            if await locator_group.count() < 1:
                continue
            if await _click_locator_with_mouse_fallback(page, locator_group.first, timeout=5000):
                return True
        except Exception:
            continue

    if exact_text:
        try:
            clicked = await page.evaluate(
                """(exactText) => {
                    const normalize = (value) => (value || '').toString().replace(/\\s+/g, ' ').trim().toLowerCase();
                    const isVisible = (el) => !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
                    const controls = Array.from(document.querySelectorAll(
                        'button, a, input[type=button], input[type=submit], [role=button], [ng-click], [data-ng-click], [onclick], .btn'
                    )).filter((control, index, array) => array.indexOf(control) === index);
                    const target = controls.find((control) => {
                        if (!isVisible(control) || control.disabled || control.closest('.navbar, nav, header, .top-menu, .menu')) return false;
                        const text = normalize(
                            control.innerText ||
                            control.textContent ||
                            control.value ||
                            control.getAttribute('aria-label') ||
                            control.getAttribute('title') ||
                            control.getAttribute('ng-click') ||
                            control.getAttribute('data-ng-click') ||
                            control.getAttribute('onclick') ||
                            ''
                        );
                        return text === exactText || text.includes(exactText);
                    });
                    if (!target) return false;
                    target.scrollIntoView({ block: 'center', inline: 'center' });
                    try { target.focus(); } catch (e) {}
                    for (const eventName of ['pointerover', 'pointerenter', 'mouseover', 'mouseenter', 'pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
                        try {
                            target.dispatchEvent(new MouseEvent(eventName, { bubbles: true, cancelable: true, view: window }));
                        } catch (e) {}
                    }
                    try { target.click(); } catch (e) {}
                    return true;
                }""",
                exact_text,
            )
            if clicked:
                await asyncio.sleep(0.5)
                return True
        except Exception:
            pass

    format_needles = ["json"] if format_token == "JSON" else ["excel", "xls", "xlsx"]
    try:
        return bool(
            await page.evaluate(
                """([needles]) => {
                    const normalize = (value) => (value || '').toString().replace(/\\s+/g, ' ').trim().toLowerCase();
                    const isVisible = (el) => !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
                    const formatNeedles = (needles || []).map(normalize).filter(Boolean);
                    const controls = Array.from(document.querySelectorAll(
                        'main button, main a, main input[type=button], main input[type=submit], main [role=button], main [ng-click], main [data-ng-click], main [onclick], ' +
                        'section button, section a, section input[type=button], section input[type=submit], section [role=button], section [ng-click], section [data-ng-click], section [onclick], ' +
                        '.container button, .container a, .container input[type=button], .container input[type=submit], .container [role=button], .container [ng-click], .container [data-ng-click], .container [onclick], ' +
                        'button, a, input[type=button], input[type=submit], [role=button], [ng-click], [data-ng-click], [onclick]'
                    ))
                        .filter((control, index, array) => array.indexOf(control) === index)
                        .filter((control) => isVisible(control) && !control.disabled && !control.closest('.navbar, nav, header, .top-menu, .menu'));
                    const textOf = (control) => normalize(
                        control.innerText ||
                        control.textContent ||
                        control.value ||
                        control.getAttribute('aria-label') ||
                        control.getAttribute('title') ||
                        control.getAttribute('ng-click') ||
                        control.getAttribute('data-ng-click') ||
                        control.getAttribute('onclick') ||
                        ''
                    );
                    const target = controls
                        .map((control) => {
                            const text = textOf(control);
                            const hasGenerate = text.includes('generate');
                            const hasFile = text.includes('file') || text.includes('download');
                            const hasFormat = formatNeedles.some((needle) => needle && text.includes(needle));
                            const score = hasGenerate && hasFormat && hasFile ? 100 : hasGenerate && hasFormat ? 80 : 0;
                            return { control, score };
                        })
                        .filter((item) => item.score > 0)
                        .sort((left, right) => right.score - left.score)[0]?.control || null;
                    if (!target) return false;
                    target.scrollIntoView({ block: 'center', inline: 'center' });
                    try { target.focus(); } catch (e) {}
                    for (const eventName of ['mouseover', 'mouseenter', 'mousedown', 'mouseup', 'click']) {
                        try { target.dispatchEvent(new MouseEvent(eventName, { bubbles: true, cancelable: true, view: window })); } catch (e) {}
                    }
                    try { target.click(); } catch (e) {}
                    return true;
                }""",
                [format_needles],
            )
        )
    except Exception:
        return False


async def _wait_for_gstr2_generate_file_control_ready(page, file_format: str, timeout_ms: int = 12000) -> bool:
    format_token = (file_format or "").strip().upper()
    exact_text = (
        "generate json file to download"
        if format_token == "JSON"
        else "generate excel file to download"
        if format_token == "EXCEL"
        else ""
    )
    if not exact_text:
        return False
    deadline = time.monotonic() + (timeout_ms / 1000.0)
    while time.monotonic() < deadline:
        try:
            ready = await page.evaluate(
                """(exactText) => {
                    const normalize = (value) => (value || '').toString().replace(/\\s+/g, ' ').trim().toLowerCase();
                    const isVisible = (el) => !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
                    const controls = Array.from(document.querySelectorAll(
                        'button, a, input[type=button], input[type=submit], [role=button], [ng-click], [data-ng-click], [onclick], .btn'
                    ));
                    const target = controls.find((control) => {
                        if (!isVisible(control) || control.disabled || control.closest('.navbar, nav, header, .top-menu, .menu')) return false;
                        const text = normalize(
                            control.innerText ||
                            control.textContent ||
                            control.value ||
                            control.getAttribute('aria-label') ||
                            control.getAttribute('title') ||
                            control.getAttribute('ng-click') ||
                            control.getAttribute('data-ng-click') ||
                            control.getAttribute('onclick') ||
                            ''
                        );
                        return text === exactText || text.includes(exactText);
                    });
                    if (!target) return false;
                    target.scrollIntoView({ block: 'center', inline: 'center' });
                    return true;
                }""",
                exact_text,
            )
            if ready:
                return True
        except Exception:
            pass
        await asyncio.sleep(0.5)
    return False


async def _gstr2_generation_in_progress_visible(page) -> bool:
    try:
        return bool(
            await page.evaluate(
                """() => {
                    const normalize = (value) => (value || '').toString().replace(/\\s+/g, ' ').trim().toLowerCase();
                    const body = normalize(document.body?.innerText || '');
                    return (
                        body.includes('file generation is in progress')
                        || body.includes('generation is in progress')
                        || body.includes('may take upto 20 minutes')
                        || body.includes('may take up to 20 minutes')
                    );
                }"""
            )
        )
    except Exception:
        return False


async def _click_download_return_format(page, return_type: str, file_format: str) -> bool:
    if return_type == "GSTR1":
        return await _click_gstr1_download_control(page, file_format)
    if return_type in {"GSTR2A", "GSTR2B"} and (file_format or "").strip().upper() in {"JSON", "EXCEL"}:
        clicked_generate = await _click_gstr2_generate_file_control(page, file_format)
        if clicked_generate:
            return True
    await _close_return_page_overlays(page)
    format_token = (file_format or "").strip().upper()
    return_tokens = _return_type_result_tokens(return_type)
    format_tokens = {
        "JSON": ["json", ".json"],
        "EXCEL": ["excel", "xlsx", "xls", ".xlsx", ".xls"],
        "PDF": ["pdf", ".pdf"],
    }.get(format_token, [format_token.lower()])
    try:
        return bool(
            await page.evaluate(
                """([returnTokens, formatTokens]) => {
                    const normalize = (value) => (value || '').toString().replace(/\\s+/g, ' ').trim().toLowerCase();
                    const isVisible = (el) => !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
                    const returnNeedles = (returnTokens || []).map(normalize).filter(Boolean);
                    const formatNeedles = (formatTokens || []).map(normalize).filter(Boolean);
                    const isHeaderDownloadMenu = (control, text) => {
                        const tag = (control.tagName || '').toLowerCase();
                        const href = normalize(control.getAttribute('href') || '');
                        const className = normalize(control.className || '');
                        const parentText = normalize(control.closest('nav, header, .navbar, .dropdown-menu, .top-menu, .menu')?.innerText || '');
                        if (text === 'downloads' || text === 'download') {
                            if (className.includes('dropdown-toggle') || href === '#' || parentText.includes('offline tools')) return true;
                            if (control.closest('.navbar, nav, header') && !formatNeedles.some((token) => text.includes(token))) return true;
                        }
                        if (tag === 'a' && href === '#' && className.includes('dropdown')) return true;
                        return false;
                    };
                    const controls = Array.from(document.querySelectorAll('main button, main a, main input[type=button], main input[type=submit], main [role=button], main [ng-click], main [data-ng-click], main [onclick], main .btn, section button, section a, section input[type=button], section input[type=submit], section [role=button], section [ng-click], section [data-ng-click], section [onclick], section .btn, .container button, .container a, .container input[type=button], .container input[type=submit], .container [role=button], .container [ng-click], .container [data-ng-click], .container [onclick], .container .btn, .content button, .content a, .content input[type=button], .content input[type=submit], .content [role=button], .content [ng-click], .content [data-ng-click], .content [onclick], .content .btn, button, a, input[type=button], input[type=submit], [role=button], [ng-click], [data-ng-click], [onclick], .btn'))
                        .filter((control, index, array) => array.indexOf(control) === index)
                        .filter((control) => isVisible(control) && !control.disabled);
                    const textOf = (control) => normalize(
                        control.innerText
                        || control.textContent
                        || control.value
                        || control.getAttribute('aria-label')
                        || control.getAttribute('title')
                        || control.getAttribute('ng-click')
                        || control.getAttribute('data-ng-click')
                        || control.getAttribute('onclick')
                        || control.getAttribute('href')
                        || ''
                    );
                    const score = (control) => {
                        const text = textOf(control);
                        if (!text) return 0;
                        if (isHeaderDownloadMenu(control, text)) return 0;
                        const hasDownload = text.includes('download') || text.includes('generate');
                        const hasFormat = formatNeedles.some((token) => token && text.includes(token));
                        const hasReturn = returnNeedles.some((token) => token && text.includes(token));
                        const inMainContent = !control.closest('.navbar, nav, header, .dropdown-menu, .top-menu, .menu');
                        const isJsonFlow = formatNeedles.some((token) => token === 'json' || token === '.json');
                        if (isJsonFlow && text.includes('generate') && text.includes('json')) return 120;
                        if (isJsonFlow && hasDownload && hasFormat) return 130;
                        if (isJsonFlow && text.includes('json')) return 110;
                        if (hasDownload && hasFormat && hasReturn) return 100;
                        if (hasDownload && hasFormat) return 90;
                        if (hasFormat && hasReturn) return 80;
                        if (hasDownload && hasReturn) return 70;
                        if (inMainContent && hasDownload && !text.includes('offline tools')) return 60;
                        if (hasDownload && text.includes('file')) return 50;
                        return 0;
                    };
                    const positions = [0, Math.floor(document.body.scrollHeight * 0.35), Math.floor(document.body.scrollHeight * 0.7), document.body.scrollHeight];
                    for (const position of positions) {
                        try { window.scrollTo(0, position); } catch (e) {}
                        const ranked = controls
                            .filter((control) => isVisible(control))
                            .map((control) => ({ control, score: score(control) }))
                            .filter((item) => item.score >= 50)
                            .sort((left, right) => right.score - left.score);
                        const target = ranked.length ? ranked[0].control : null;
                        if (target) {
                            target.scrollIntoView({ block: 'center', inline: 'center' });
                            try { target.focus(); } catch (e) {}
                            target.click();
                            return true;
                        }
                    }
                    const ranked = controls
                        .map((control) => ({ control, score: score(control) }))
                        .filter((item) => item.score >= 50)
                        .sort((left, right) => right.score - left.score);
                    const target = ranked.length ? ranked[0].control : null;
                    if (!target) return false;
                    target.scrollIntoView({ block: 'center', inline: 'center' });
                    try { target.focus(); } catch (e) {}
                    target.click();
                    return true;
                }""",
                [return_tokens, format_tokens],
            )
        )
    except Exception:
        return False


async def _close_return_page_overlays(page) -> bool:
    closed = False
    try:
        await page.keyboard.press("Escape")
        await asyncio.sleep(0.3)
    except Exception:
        pass
    for _ in range(3):
        try:
            clicked = bool(
                await page.evaluate(
                    """() => {
                        const normalize = (value) => (value || '').toString().replace(/\\s+/g, ' ').trim().toLowerCase();
                        const isVisible = (el) => !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
                        const overlays = Array.from(document.querySelectorAll('.modal, .modal-dialog, .modal-content, [role=dialog], .popover, .bootbox, .swal2-popup'))
                            .filter((overlay) => isVisible(overlay));
                        for (const overlay of overlays) {
                            const controls = Array.from(overlay.querySelectorAll('button, a, input[type=button], input[type=submit], [role=button]'));
                            const target = controls.reverse().find((control) => {
                                if (!isVisible(control) || control.disabled) return false;
                                const text = normalize(control.innerText || control.textContent || control.value || control.getAttribute('aria-label') || control.getAttribute('title'));
                                return text === 'close' || text === 'ok' || text.includes('close');
                            });
                            if (target) {
                                target.scrollIntoView({ block: 'center', inline: 'center' });
                                try { target.focus(); } catch (e) {}
                                target.click();
                                return true;
                            }
                        }
                        return false;
                    }"""
                )
            )
            if not clicked:
                break
            closed = True
            await asyncio.sleep(0.8)
        except Exception:
            break
    return closed


async def _dismiss_gst_inline_alerts(page) -> bool:
    """Close non-modal GST alert banners without touching page form controls."""
    try:
        return bool(
            await page.evaluate(
                """() => {
                    const normalize = (value) => (value || '').toString().replace(/\\s+/g, ' ').trim().toLowerCase();
                    const isVisible = (el) => !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
                    const alerts = Array.from(document.querySelectorAll('.alert, [role=alert], .alert-danger, .alert-warning, .alert-info, .toast'))
                        .filter((alert) => isVisible(alert) && !alert.closest('.modal, [role=dialog]'));
                    for (const alert of alerts) {
                        const text = normalize(alert.innerText || alert.textContent || '');
                        if (text.includes('file generation') || text.includes('may take')) continue;
                        if (!text.includes('download')) continue;
                        const controls = Array.from(alert.querySelectorAll('button.close, .close, [data-dismiss=alert], [aria-label=Close], [aria-label=close], button, a'))
                            .filter((control) => isVisible(control) && !control.disabled);
                        const target = controls.find((control) => {
                            const label = normalize(control.innerText || control.textContent || control.value || control.getAttribute('aria-label') || control.getAttribute('title') || '');
                            return label === 'x' || label === 'Ã—' || label === 'close' || label.includes('close') || control.classList.contains('close');
                        });
                        if (!target) continue;
                        target.scrollIntoView({ block: 'center', inline: 'center' });
                        try { target.focus(); } catch (e) {}
                        target.click();
                        return true;
                    }
                    return false;
                }"""
            )
        )
    except Exception:
        return False


async def _wait_for_page_blockers_hidden(page, timeout_ms: int = 30000) -> bool:
    deadline = time.monotonic() + (timeout_ms / 1000.0)
    last_blockers: list[str] = []
    while time.monotonic() < deadline:
        try:
            last_blockers = await page.evaluate(
                """() => {
                    const normalize = (value) => (value || '').toString().replace(/\\s+/g, ' ').trim().toLowerCase();
                    const isVisible = (node) => !!(node && (node.offsetWidth || node.offsetHeight || node.getClientRects().length));
                    const selectors = [
                        '.blockUI', '.blockOverlay', '.modal-backdrop', '.ngx-spinner-overlay', '.ngx-spinner',
                        '.loader', '.loading', '.loading-overlay', '.spinner', '.preloader', '.pace-active',
                        '[class*="loader" i]', '[class*="spinner" i]', '[class*="loading" i]',
                        '[id*="loader" i]', '[id*="spinner" i]', '[id*="loading" i]',
                        '[aria-busy="true"]'
                    ];
                    const blockers = [];
                    const seen = new Set();
                    for (const selector of selectors) {
                        for (const node of Array.from(document.querySelectorAll(selector))) {
                            if (!node || seen.has(node) || !isVisible(node)) continue;
                            seen.add(node);
                            const style = window.getComputedStyle(node);
                            if (!style || style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity || '1') === 0) continue;
                            const rect = node.getBoundingClientRect();
                            if (!rect || rect.width < 8 || rect.height < 8) continue;
                            const position = normalize(style.position);
                            const zIndex = Number.parseInt(style.zIndex || '0', 10) || 0;
                            const text = normalize(node.innerText || node.textContent || node.getAttribute('aria-label') || node.getAttribute('title') || '');
                            const className = normalize(node.className || '');
                            const id = normalize(node.id || '');
                            const blocksViewport = rect.width >= window.innerWidth * 0.45 && rect.height >= window.innerHeight * 0.25;
                            const looksLikeLoader =
                                text.includes('loading') || text.includes('please wait') || text.includes('processing') ||
                                className.includes('loader') || className.includes('spinner') || className.includes('loading') ||
                                id.includes('loader') || id.includes('spinner') || id.includes('loading') ||
                                node.getAttribute('aria-busy') === 'true';
                            const blocksScreen = (position === 'fixed' || position === 'absolute' || zIndex >= 10 || blocksViewport);
                            if (looksLikeLoader && blocksScreen) {
                                blockers.push(`${node.tagName || 'node'}#${id}.${className}`.slice(0, 120));
                            }
                        }
                    }
                    return blockers.slice(0, 8);
                }"""
            )
        except Exception:
            last_blockers = []
        if not last_blockers:
            return True
        await asyncio.sleep(0.5)
    return not last_blockers


async def _read_gstr2_portal_error_text(page) -> str | None:
    try:
        message = await page.evaluate(
            """() => {
                const normalize = (value) => (value || '').toString().replace(/\\s+/g, ' ').trim();
                const lower = (value) => normalize(value).toLowerCase();
                const isVisible = (node) => !!(node && (node.offsetWidth || node.offsetHeight || node.getClientRects().length));
                const nodes = Array.from(document.querySelectorAll('.alert, [role=alert], .alert-danger, .alert-warning, div, section, p'))
                    .filter((node) => isVisible(node));
                for (const node of nodes) {
                    const text = normalize(node.innerText || node.textContent || '');
                    const lowered = lower(text);
                    if (
                        lowered.includes('either there is no record for gstr 2b') ||
                        lowered.includes('gstr 2b for current return period is not generated') ||
                        lowered.includes('gstr-2b for current return period is not generated') ||
                        lowered.includes('no record for gstr 2b')
                    ) {
                        return text;
                    }
                }
                return '';
            }"""
        )
    except Exception:
        return None
    text = str(message or "").strip()
    return text or None


async def _download_return_format_file(
    run_id: str,
    page,
    payload: GstAutomationFetchRequest,
    *,
    month: str,
    return_type: str,
    file_format: str,
) -> None:
    download_dir = _return_download_dir(payload, month, return_type)
    download_dir.mkdir(parents=True, exist_ok=True)

    expected_suffix = _file_extension_for_format(file_format)
    clicked = False
    download = None
    for attempt in range(1, 5):
        try:
            async with page.expect_download(timeout=70000) as download_info:
                clicked = await _click_download_return_format(page, return_type, file_format)
                if not clicked:
                    debug_path = await _capture_page_debug(
                        run_id,
                        page,
                        f"download_button_missing_{return_type}_{file_format}_{month}",
                    )
                    raise RuntimeError(f"Download Button Missing. Debug saved: {debug_path}")
            download = await download_info.value
            break
        except RuntimeError:
            raise
        except Exception:
            if not clicked:
                raise RuntimeError("Download Button Missing")
            _update_automation_run(
                run_id,
                message=f"Waiting for {return_type} {file_format} download link... Attempt {attempt}/4",
            )
            await asyncio.sleep(3.0)

    if not download:
        raise RuntimeError("File Download Failed")

    suggested = (download.suggested_filename or "").strip() or f"{return_type}_{month}_{_format_financial_year(payload.financial_year)}{expected_suffix}"
    suffix = Path(suggested).suffix or expected_suffix
    if file_format.strip().upper() == "JSON" and suffix.lower() not in {".json", ".zip"}:
        suffix = ".json"
    elif file_format.strip().upper() == "EXCEL" and suffix.lower() not in {".xlsx", ".xls"}:
        suffix = ".xlsx"
    elif file_format.strip().upper() == "PDF" and suffix.lower() != ".pdf":
        suffix = ".pdf"
    base_name = Path(suggested).stem or f"{return_type}_{month}_{_format_financial_year(payload.financial_year)}"
    target = download_dir / f"{_safe_path_segment(base_name)}{suffix}"
    counter = 1
    while target.exists():
        counter += 1
        target = download_dir / f"{_safe_path_segment(base_name)}_{counter}{suffix}"

    try:
        await download.save_as(str(target))
    except Exception as exc:
        raise RuntimeError(f"File Download Failed: {exc}") from exc

    _append_download_record(
        run_id,
        quarter=_quarter_for_month(month),
        month=month,
        return_type=return_type,
        file_format=file_format,
        status="downloaded",
        file_path=str(target),
        file_name=target.name,
        message="Download Completed",
    )
    _update_automation_run(run_id, message=f"File Saved: {target.name}")


async def _download_gstr1_files_for_month(
    run_id: str,
    page,
    payload: GstAutomationFetchRequest,
    *,
    month: str,
) -> None:
    _update_automation_run(run_id, message="Opening GSTR1 Session...")
    try:
        await page.wait_for_load_state("domcontentloaded", timeout=15000)
    except Exception:
        pass
    try:
        await page.wait_for_load_state("networkidle", timeout=15000)
    except Exception:
        pass
    await asyncio.sleep(1.0)
    _update_automation_run(run_id, message=f"Waiting for {return_type} download page to become ready...")
    await _wait_for_page_blockers_hidden(page, timeout_ms=30000)
    if await _session_expired_on_page(page):
        raise RuntimeError("GST Session Expired")
    if return_type == "GSTR2B":
        portal_error = await _read_gstr2_portal_error_text(page)
        if portal_error:
            _update_automation_run(run_id, message="GSTR2B portal returned no-record/not-generated alert. Refreshing download status once...")
            await _refresh_gstr_offline_download_status(page)
            await _wait_for_page_blockers_hidden(page, timeout_ms=15000)
            portal_error = await _read_gstr2_portal_error_text(page)
            if portal_error:
                raise RuntimeError(f"Return Not Available: {portal_error}")

    downloaded_formats: list[str] = []
    failures: list[str] = []
    for file_format in DOWNLOAD_FORMATS.get("GSTR1", ("JSON",)):
        try:
            _update_automation_run(run_id, message="Locating DOWNLOAD GSTR1 button...")
            _update_automation_run(run_id, message=f"Downloading GSTR1 {file_format}...")
            await _download_return_format_file(
                run_id,
                page,
                payload,
                month=month,
                return_type="GSTR1",
                file_format=file_format,
            )
            downloaded_formats.append(file_format)
            _update_automation_run(run_id, message=f"Download Successful: GSTR1 {file_format}")
            await asyncio.sleep(1.0)
        except Exception as exc:
            message = (str(exc) or exc.__class__.__name__).strip() or "Download Failed"
            failures.append(f"{file_format}: {message}")
            _update_automation_run(run_id, message=f"GSTR1 {file_format} not available or not downloaded: {message}")
            await _close_return_page_overlays(page)
            await asyncio.sleep(1.0)

    if downloaded_formats:
        _update_automation_run(run_id, message=f"GSTR1 downloaded formats: {', '.join(downloaded_formats)}")
        return

    raise RuntimeError(f"Download Button Not Found: {'; '.join(failures) if failures else 'GSTR1'}")


async def _download_gstr2_files_for_month(
    run_id: str,
    page,
    payload: GstAutomationFetchRequest,
    *,
    month: str,
    return_type: Literal["GSTR2A", "GSTR2B"],
) -> None:
    if return_type == "GSTR2A":
        await _download_gstr2a_files_for_month(run_id, page, payload, month=month)
        return

    _update_automation_run(run_id, message=f"Opening {return_type} Session...")
    try:
        await page.wait_for_load_state("domcontentloaded", timeout=15000)
    except Exception:
        pass
    try:
        await page.wait_for_load_state("networkidle", timeout=15000)
    except Exception:
        pass
    await asyncio.sleep(1.0)
    if await _session_expired_on_page(page):
        raise RuntimeError("GST Session Expired")

    downloaded_formats: list[str] = []
    failures: list[str] = []
    for index, file_format in enumerate(("JSON", "Excel")):
        try:
            if file_format == "JSON":
                _update_automation_run(run_id, message=f"Clicking GENERATE JSON FILE TO DOWNLOAD for {month} {return_type}...")
            else:
                _update_automation_run(run_id, message="JSON download completed. Waiting 5 seconds before Excel generation...")
                await asyncio.sleep(5.0)
                try:
                    await page.bring_to_front()
                except Exception:
                    pass
                await _wait_for_page_blockers_hidden(page, timeout_ms=12000)
                _update_automation_run(run_id, message=f"Re-locating GENERATE EXCEL FILE TO DOWNLOAD for {month} {return_type}...")
                await _wait_for_gstr2_generate_file_control_ready(page, file_format, timeout_ms=12000)
                _update_automation_run(run_id, message=f"Clicking GENERATE EXCEL FILE TO DOWNLOAD for {month} {return_type}...")

            await _download_gstr2_generated_file(
                run_id,
                page,
                payload,
                month=month,
                return_type=return_type,
                file_format=file_format,
            )
            downloaded_formats.append(file_format)
            _update_automation_run(run_id, message=f"Download Successful: {return_type} {file_format}")
            if index == 0:
                await _close_return_page_overlays(page)
        except Exception as exc:
            message = (str(exc) or exc.__class__.__name__).strip() or "Download Failed"
            failures.append(f"{file_format}: {message}")
            _update_automation_run(run_id, message=f"{return_type} {file_format} not available or not downloaded: {message}")
            await _close_return_page_overlays(page)
            if index == 0:
                # Still try Excel even if JSON generation fails, matching the month-wise continuation rule.
                await asyncio.sleep(5.0)

    if downloaded_formats:
        _update_automation_run(run_id, message=f"{return_type} downloaded formats: {', '.join(downloaded_formats)}")
        return

    raise RuntimeError(f"Download Button Not Found: {'; '.join(failures) if failures else return_type}")


async def _click_gstr2_generated_download_link(page, file_format: str) -> bool:
    format_token = (file_format or "").strip().upper()
    selectors: list[str] = []
    if format_token == "JSON":
        selectors.extend(
            [
                "a:visible:has-text('Click here to download JSON')",
                "button:visible:has-text('Click here to download JSON')",
                "a:visible:has-text('download JSON - File')",
                "button:visible:has-text('download JSON - File')",
                "a:visible:has-text('JSON - File')",
                "button:visible:has-text('JSON - File')",
            ]
        )
    elif format_token == "EXCEL":
        selectors.extend(
            [
                "a:visible:has-text('Click here to download Excel')",
                "button:visible:has-text('Click here to download Excel')",
                "a:visible:has-text('download Excel - File')",
                "button:visible:has-text('download Excel - File')",
                "a:visible:has-text('Excel - File')",
                "button:visible:has-text('Excel - File')",
            ]
        )
    if await _click_first(page, selectors, timeout=2500):
        return True
    try:
        return bool(
            await page.evaluate(
                """(formatToken) => {
                    const normalize = (value) => (value || '').toString().replace(/\\s+/g, ' ').trim().toLowerCase();
                    const isVisible = (el) => !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
                    const wanted = normalize(formatToken);
                    const controls = Array.from(document.querySelectorAll('a, button, input[type=button], input[type=submit], [role=button]'))
                        .filter((control) => isVisible(control) && !control.disabled && !control.closest('.navbar, nav, header, .top-menu, .menu'));
                    const score = (control) => {
                        const text = normalize(control.innerText || control.textContent || control.value || control.getAttribute('aria-label') || control.getAttribute('title') || control.getAttribute('href') || '');
                        const context = normalize(control.closest('tr, li, .row, .panel, .card, .table-row, div')?.innerText || '');
                        const combined = `${text} ${context}`;
                        if (text.includes('generate')) return 0;
                        if (!text.includes('click here') && !text.includes('download')) return 0;
                        if (wanted === 'json') {
                            if (text.includes('click here') && text.includes('json')) return 140;
                            if (combined.includes('click here') && combined.includes('json')) return 120;
                            if (text.includes('download') && text.includes('json')) return 100;
                        }
                        if (wanted === 'excel') {
                            if (text.includes('click here') && (text.includes('excel') || text.includes('xls'))) return 140;
                            if (combined.includes('click here') && (combined.includes('excel') || combined.includes('xls'))) return 120;
                            if (text.includes('download') && (text.includes('excel') || text.includes('xls'))) return 100;
                        }
                        return 0;
                    };
                    const target = controls
                        .map((control) => ({ control, score: score(control) }))
                        .filter((item) => item.score > 0)
                        .sort((left, right) => right.score - left.score)[0]?.control || null;
                    if (!target) return false;
                    target.scrollIntoView({ block: 'center', inline: 'center' });
                    try { target.focus(); } catch (e) {}
                    for (const eventName of ['mouseover', 'mouseenter', 'mousedown', 'mouseup', 'click']) {
                        try { target.dispatchEvent(new MouseEvent(eventName, { bubbles: true, cancelable: true, view: window })); } catch (e) {}
                    }
                    try { target.click(); } catch (e) {}
                    return true;
                }""",
                format_token,
            )
        )
    except Exception:
        return False


async def _gstr2_generated_download_link_visible(page, file_format: str) -> bool:
    format_token = (file_format or "").strip().upper()
    try:
        return bool(
            await page.evaluate(
                """(formatToken) => {
                    const normalize = (value) => (value || '').toString().replace(/\\s+/g, ' ').trim().toLowerCase();
                    const isVisible = (el) => !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
                    const wanted = normalize(formatToken);
                    const controls = Array.from(document.querySelectorAll('a, button, input[type=button], input[type=submit], [role=button]'))
                        .filter((control) => isVisible(control) && !control.disabled && !control.closest('.navbar, nav, header, .top-menu, .menu'));
                    return controls.some((control) => {
                        const text = normalize(control.innerText || control.textContent || control.value || control.getAttribute('aria-label') || control.getAttribute('title') || control.getAttribute('href') || '');
                        if (text.includes('generate')) return false;
                        if (!text.includes('click here') && !text.includes('download')) return false;
                        if (wanted === 'json') return text.includes('json');
                        if (wanted === 'excel') return text.includes('excel') || text.includes('xls');
                        return false;
                    });
                }""",
                format_token,
            )
        )
    except Exception:
        return False


async def _refresh_gstr_offline_download_status(page) -> bool:
    selectors = [
        "button:visible:has(.glyphicon-refresh)",
        "a:visible:has(.glyphicon-refresh)",
        "button:visible:has(.fa-refresh)",
        "a:visible:has(.fa-refresh)",
        "button:visible:has(.fa-sync)",
        "a:visible:has(.fa-sync)",
        ".glyphicon-refresh:visible",
        ".fa-refresh:visible",
        ".fa-sync:visible",
        "[class*='refresh' i]:visible",
        "button[title*='refresh' i]:visible",
        "a[title*='refresh' i]:visible",
        "button[aria-label*='refresh' i]:visible",
        "a[aria-label*='refresh' i]:visible",
    ]
    if await _click_first(page, selectors, timeout=1800):
        try:
            await page.wait_for_load_state("networkidle", timeout=5000)
        except Exception:
            pass
        return True
    try:
        clicked = bool(
            await page.evaluate(
                """() => {
                    const isVisible = (el) => !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
                    const normalize = (value) => (value || '').toString().replace(/\\s+/g, ' ').trim().toLowerCase();
                    const candidates = Array.from(document.querySelectorAll(
                        '.glyphicon-refresh, .fa-refresh, .fa-sync, [class*=refresh], [title*=refresh i], [aria-label*=refresh i]'
                    )).filter((node) => isVisible(node));
                    const target = candidates.find((node) => {
                        const text = normalize(node.innerText || node.textContent || node.getAttribute('title') || node.getAttribute('aria-label') || node.className || '');
                        if (node.closest('.navbar, nav, header, .top-menu, .menu')) return false;
                        return text.includes('refresh') || normalize(node.className || '').includes('refresh');
                    });
                    if (!target) return false;
                    const clickable = target.closest('a, button, [role=button], input[type=button], input[type=submit]') || target;
                    clickable.scrollIntoView({ block: 'center', inline: 'center' });
                    try { clickable.focus(); } catch (e) {}
                    for (const eventName of ['mouseover', 'mouseenter', 'mousedown', 'mouseup', 'click']) {
                        try { clickable.dispatchEvent(new MouseEvent(eventName, { bubbles: true, cancelable: true, view: window })); } catch (e) {}
                    }
                    try { clickable.click(); } catch (e) {}
                    return true;
                }"""
            )
        )
        if clicked:
            try:
                await page.wait_for_load_state("networkidle", timeout=5000)
            except Exception:
                pass
        return clicked
    except Exception:
        return False


async def _wait_for_gstr2_generated_download(
    run_id: str,
    page,
    download_events: list,
    *,
    start_index: int,
    month: str,
    return_type: Literal["GSTR2A", "GSTR2B"],
    file_format: str,
):
    long_generation = return_type == "GSTR2A"
    format_token = (file_format or "").strip().upper()
    quick_timeout_ms = 15000 if long_generation else 18000
    download = await _wait_for_download_event(download_events, start_index, timeout_ms=quick_timeout_ms)
    if download:
        return download

    max_wait_seconds = (20 * 60) + 30 if long_generation else 45
    poll_interval_seconds = 10.0 if long_generation else 3.0
    deadline = time.monotonic() + max_wait_seconds
    attempt = 0
    if long_generation:
        _update_automation_run(
            run_id,
            message=f"{return_type} {format_token} generation is in progress for {month}. Waiting up to 20 minutes...",
        )
    else:
        _update_automation_run(run_id, message=f"{return_type} {format_token} did not auto-download yet. Checking download link...")

    while time.monotonic() < deadline:
        attempt += 1
        if await _session_expired_on_page(page):
            raise RuntimeError("GST Session Expired")

        link_start_index = len(download_events)
        if await _click_gstr2_generated_download_link(page, file_format):
            download = await _wait_for_download_event(download_events, link_start_index, timeout_ms=12000)
            if download:
                return download

        if long_generation:
            elapsed = int(max(0, max_wait_seconds - (deadline - time.monotonic())))
            generation_visible = await _gstr2_generation_in_progress_visible(page)
            if not generation_visible and attempt <= 6:
                _update_automation_run(
                    run_id,
                    message=f"{return_type} {format_token} generation banner not visible. Re-clicking GENERATE button...",
                )
                reclick_start_index = len(download_events)
                if await _click_gstr2_generate_file_control(page, file_format):
                    download = await _wait_for_download_event(download_events, reclick_start_index, timeout_ms=12000)
                    if download:
                        return download
                await asyncio.sleep(1.0)
                generation_visible = await _gstr2_generation_in_progress_visible(page)
            if attempt == 1 or attempt % 3 == 0:
                _update_automation_run(
                    run_id,
                    message=(
                        f"Waiting for {return_type} {format_token} file generation... "
                        f"elapsed {elapsed}s"
                    ),
                )
            await _refresh_gstr_offline_download_status(page)
            await _dismiss_gst_inline_alerts(page)
        else:
            await _dismiss_gst_inline_alerts(page)

        await asyncio.sleep(poll_interval_seconds)

    return None


def _classify_gstr2_download_format(download, fallback_format: str = "") -> str:
    fallback = (fallback_format or "").strip().upper()
    try:
        suggested = (download.suggested_filename or "").strip().lower()
    except Exception:
        suggested = ""
    if suggested.endswith((".xlsx", ".xls")) or any(token in suggested for token in ("excel", "xlsx", "xls")):
        return "EXCEL"
    if (
        suggested.endswith(".json")
        or "json" in suggested
        or "r2a_others" in suggested
        or "r2b_others" in suggested
    ):
        return "JSON"
    if fallback == "EXCEL":
        return "EXCEL"
    if fallback == "JSON":
        return "JSON"
    if suggested.endswith(".zip"):
        return "JSON"
    return fallback or "JSON"


async def _save_gstr2_download_event(
    run_id: str,
    payload: GstAutomationFetchRequest,
    *,
    month: str,
    return_type: Literal["GSTR2A", "GSTR2B"],
    file_format: str,
    download,
) -> Path:
    download_dir = _return_download_dir(payload, month, return_type)
    download_dir.mkdir(parents=True, exist_ok=True)

    format_token = (file_format or "").strip().upper()
    expected_suffix = ".xlsx" if format_token == "EXCEL" else ".zip"
    suggested = (download.suggested_filename or "").strip() or f"{return_type}_{month}_{_format_financial_year(payload.financial_year)}_{format_token}{expected_suffix}"
    suffix = Path(suggested).suffix or expected_suffix
    if format_token == "JSON" and suffix.lower() not in {".json", ".zip"}:
        suffix = ".json"
    elif format_token == "EXCEL" and suffix.lower() not in {".xlsx", ".xls", ".zip"}:
        suffix = ".xlsx"
    base_name = Path(suggested).stem or f"{return_type}_{month}_{_format_financial_year(payload.financial_year)}_{format_token}"
    target = download_dir / f"{_safe_path_segment(base_name)}{suffix}"
    counter = 1
    while target.exists():
        counter += 1
        target = download_dir / f"{_safe_path_segment(base_name)}_{counter}{suffix}"

    try:
        await download.save_as(str(target))
    except Exception as exc:
        raise RuntimeError(f"File Download Failed: {exc}") from exc

    if not await _wait_for_saved_file(target, timeout_ms=20000):
        raise RuntimeError("File Download Failed")

    _append_download_record(
        run_id,
        quarter=_quarter_for_month(month),
        month=month,
        return_type=return_type,
        file_format=file_format,
        status="downloaded",
        file_path=str(target),
        file_name=target.name,
        message="Download Completed",
    )
    _update_automation_run(run_id, message=f"File Saved: {target.name}")
    return target


async def _download_gstr2a_files_for_month(
    run_id: str,
    page,
    payload: GstAutomationFetchRequest,
    *,
    month: str,
) -> None:
    return_type: Literal["GSTR2A"] = "GSTR2A"
    _update_automation_run(run_id, message="Opening GSTR2A Session...")
    _update_automation_run(run_id, message="Opening GSTR2A Download Page...")
    try:
        await page.wait_for_load_state("domcontentloaded", timeout=15000)
    except Exception:
        pass
    try:
        await page.wait_for_load_state("networkidle", timeout=15000)
    except Exception:
        pass
    await asyncio.sleep(1.0)
    await _wait_for_page_blockers_hidden(page, timeout_ms=30000)
    if await _session_expired_on_page(page):
        raise RuntimeError("GST Session Expired")

    download_events: list = []
    processed_download_ids: set[int] = set()
    downloaded_formats: list[str] = []
    failures: list[str] = []

    def _remember_download(download) -> None:
        download_events.append(download)

    async def _save_new_downloads(*, fallback_format: str = "", force_format: bool = False) -> bool:
        saved_any = False
        expected_format = (fallback_format or "").strip().upper()
        for download in list(download_events):
            download_id = id(download)
            if download_id in processed_download_ids:
                continue
            if force_format and expected_format in {"JSON", "EXCEL"}:
                detected_format = expected_format
            else:
                detected_format = _classify_gstr2_download_format(download, fallback_format)
            if detected_format not in {"JSON", "EXCEL"}:
                detected_format = (fallback_format or "JSON").strip().upper()
            if (
                not force_format
                and expected_format == "EXCEL"
                and detected_format == "JSON"
                and "JSON" in {item.upper() for item in downloaded_formats}
            ):
                _update_automation_run(
                    run_id,
                    message="Ignoring duplicate GSTR2A JSON download while waiting for Excel...",
                )
                processed_download_ids.add(download_id)
                continue
            if detected_format == "EXCEL":
                display_format = "Excel"
            else:
                display_format = "JSON"
            await _save_gstr2_download_event(
                run_id,
                payload,
                month=month,
                return_type=return_type,
                file_format=display_format,
                download=download,
            )
            processed_download_ids.add(download_id)
            if display_format not in downloaded_formats:
                downloaded_formats.append(display_format)
            saved_any = True
        return saved_any

    async def _click_generated_link_when_visible(file_format: str, *, timeout_ms: int = 12000) -> bool:
        format_token = (file_format or "").strip().upper()
        deadline = time.monotonic() + (timeout_ms / 1000.0)
        while time.monotonic() < deadline:
            await _save_new_downloads(fallback_format=format_token)
            if format_token in {item.upper() for item in downloaded_formats}:
                return True
            link_start_index = len(download_events)
            if await _click_gstr2_generated_download_link(page, format_token):
                _update_automation_run(run_id, message=f"Clicking generated {format_token} download link...")
                download = await _wait_for_download_event(download_events, link_start_index, timeout_ms=12000)
                if download:
                    await _save_new_downloads(fallback_format=format_token, force_format=True)
                    if format_token in {item.upper() for item in downloaded_formats}:
                        return True
            await asyncio.sleep(1.0)
        return False

    async def _click_generate_once(file_format: str) -> bool:
        format_token = (file_format or "").strip().upper()
        clicked = await _click_gstr2_generate_file_control(page, format_token)
        if clicked:
            _update_automation_run(run_id, message=f"GENERATE {format_token} clicked once. Waiting for generated link/download.")
        return clicked

    try:
        page.on("download", _remember_download)
    except Exception:
        pass

    try:
        try:
            await page.bring_to_front()
        except Exception:
            pass
        await _close_return_page_overlays(page)
        _update_automation_run(run_id, message="Using GSTR1-style generated file workflow for GSTR2A...")

        async def _generate_and_download_format(file_format: str, *, max_wait_seconds: int = 20 * 60) -> bool:
            format_token = (file_format or "").strip().upper()
            display_format = "Excel" if format_token == "EXCEL" else "JSON"
            _update_automation_run(run_id, message=f"Checking {display_format} Download Link...")
            await _save_new_downloads(fallback_format=format_token)
            if format_token in {item.upper() for item in downloaded_formats}:
                return True

            if await _gstr2_generated_download_link_visible(page, format_token):
                _update_automation_run(run_id, message=f"{display_format} Link Already Available...")
                _update_automation_run(run_id, message=f"Downloading {display_format} File...")
                for link_attempt in range(1, 3):
                    if await _click_generated_link_when_visible(format_token, timeout_ms=15000):
                        if format_token in {item.upper() for item in downloaded_formats}:
                            return True
                    if link_attempt == 1:
                        _update_automation_run(run_id, message=f"{display_format} download link click did not complete. Retrying once...")
                debug_path = await _capture_page_debug(run_id, page, f"gstr2_existing_link_download_failed_GSTR2A_{display_format}_{month}")
                failures.append(f"{display_format}: Existing download link failed. Debug saved: {debug_path}")
                return False

            _update_automation_run(run_id, message=f"{display_format} Link Not Available...")
            _update_automation_run(run_id, message=f"Clicking GENERATE {format_token}...")
            await _wait_for_gstr2_generate_file_control_ready(page, display_format, timeout_ms=12000)
            start_index = len(download_events)
            clicked = await _click_generate_once(format_token)
            if not clicked:
                debug_path = await _capture_page_debug(run_id, page, f"gstr2_generate_button_missing_GSTR2A_{display_format}_{month}")
                failures.append(f"{display_format}: Download Button Missing. Debug saved: {debug_path}")
                return False

            _update_automation_run(run_id, message=f"Waiting For {display_format} Generation...")
            _update_automation_run(run_id, message=f"GST Portal {display_format} Generation In Progress...")
            _update_automation_run(run_id, message=f"Polling {display_format} Download Link Every 5 Seconds...")
            immediate_download = await _wait_for_download_event(download_events, start_index, timeout_ms=15000)
            if immediate_download:
                await _save_new_downloads(fallback_format=format_token, force_format=True)
                if format_token in {item.upper() for item in downloaded_formats}:
                    return True

            _update_automation_run(
                run_id,
                message=f"Waiting for GSTR2A {format_token} generated file. Generate button will not be clicked again.",
            )
            deadline = time.monotonic() + max_wait_seconds
            attempt = 0
            while time.monotonic() < deadline:
                attempt += 1
                await asyncio.sleep(5.0)
                if await _session_expired_on_page(page):
                    raise RuntimeError("GST Session Expired")
                try:
                    await page.evaluate("() => document.body && document.body.innerText ? document.body.innerText.length : 0")
                except Exception:
                    pass
                await _save_new_downloads(fallback_format=format_token)
                if format_token in {item.upper() for item in downloaded_formats}:
                    return True

                if await _gstr2_generated_download_link_visible(page, format_token):
                    _update_automation_run(run_id, message=f"{display_format} Download Link Visible...")
                    _update_automation_run(run_id, message=f"Downloading {display_format} File...")
                    if await _click_generated_link_when_visible(format_token, timeout_ms=15000):
                        if format_token in {item.upper() for item in downloaded_formats}:
                            return True
                    _update_automation_run(run_id, message=f"{display_format} link was visible but download did not complete yet. Continuing poll...")

                if attempt == 1 or attempt % 12 == 0:
                    elapsed = int(max_wait_seconds - max(0, deadline - time.monotonic()))
                    _update_automation_run(
                        run_id,
                        message=f"GST Portal Generation In Progress... Waiting For {display_format} Generation... elapsed {elapsed}s",
                    )
            debug_path = await _capture_page_debug(run_id, page, f"gstr2_download_not_started_GSTR2A_{display_format}_{month}")
            failures.append(f"{display_format}: File Download Failed. Debug saved: {debug_path}")
            return False

        json_completed = await _generate_and_download_format("JSON")
        if json_completed:
            _update_automation_run(run_id, message="GSTR2A JSON download completed. Waiting 5 seconds before Excel generation...")
            await asyncio.sleep(5.0)
            try:
                await page.bring_to_front()
            except Exception:
                pass
            await _wait_for_page_blockers_hidden(page, timeout_ms=12000)
            await _generate_and_download_format("Excel")
        else:
            _update_automation_run(run_id, message="GSTR2A JSON download not completed. Excel generation skipped.")

        completed_formats = {item.upper() for item in downloaded_formats}
        required_formats = {"JSON", "EXCEL"}
        if required_formats.issubset(completed_formats):
            _update_automation_run(run_id, message=f"GSTR2A downloaded formats: {', '.join(downloaded_formats)}")
            return
        if downloaded_formats:
            missing_formats = ", ".join(sorted(required_formats - completed_formats))
            failure_text = "; ".join(failures)
            if failure_text:
                failure_text = f" {failure_text}"
            raise RuntimeError(
                f"GSTR2A incomplete download. Missing: {missing_formats}. "
                f"Downloaded: {', '.join(downloaded_formats)}.{failure_text}".strip()
            )
        debug_path = await _capture_page_debug(run_id, page, f"gstr2_download_not_started_GSTR2A_JSON_EXCEL_{month}")
        failure_text = "; ".join(failures) if failures else f"File Download Failed. Debug saved: {debug_path}"
        raise RuntimeError(failure_text)
    finally:
        try:
            page.remove_listener("download", _remember_download)
        except Exception:
            pass


async def _download_gstr2_generated_file(
    run_id: str,
    page,
    payload: GstAutomationFetchRequest,
    *,
    month: str,
    return_type: Literal["GSTR2A", "GSTR2B"],
    file_format: str,
) -> None:
    download_dir = _return_download_dir(payload, month, return_type)
    download_dir.mkdir(parents=True, exist_ok=True)

    format_token = (file_format or "").strip().upper()
    expected_suffix = ".xlsx" if format_token == "EXCEL" else ".zip"
    download_events: list = []

    def _remember_download(download) -> None:
        download_events.append(download)

    try:
        page.on("download", _remember_download)
    except Exception:
        pass

    try:
        try:
            await page.bring_to_front()
        except Exception:
            pass
        await _close_return_page_overlays(page)
        if return_type != "GSTR2A":
            await _dismiss_gst_inline_alerts(page)
        await _wait_for_gstr2_generate_file_control_ready(page, file_format, timeout_ms=8000)
        start_index = len(download_events)
        clicked = await _click_gstr2_generate_file_control(page, file_format)
        if not clicked:
            debug_path = await _capture_page_debug(run_id, page, f"gstr2_generate_button_missing_{return_type}_{file_format}_{month}")
            raise RuntimeError(f"Download Button Missing. Debug saved: {debug_path}")

        if return_type == "GSTR2A":
            _update_automation_run(run_id, message=f"Waiting for {return_type} {file_format} generation/download...")
        else:
            _update_automation_run(run_id, message=f"Waiting briefly for {return_type} {file_format} download...")
        download = await _wait_for_gstr2_generated_download(
            run_id,
            page,
            download_events,
            start_index=start_index,
            month=month,
            return_type=return_type,
            file_format=file_format,
        )

        if not download:
            debug_path = await _capture_page_debug(run_id, page, f"gstr2_download_not_started_{return_type}_{file_format}_{month}")
            raise RuntimeError(f"File Download Failed. Debug saved: {debug_path}")

        suggested = (download.suggested_filename or "").strip() or f"{return_type}_{month}_{_format_financial_year(payload.financial_year)}_{format_token}{expected_suffix}"
        suffix = Path(suggested).suffix or expected_suffix
        if format_token == "JSON" and suffix.lower() not in {".json", ".zip"}:
            suffix = ".json"
        elif format_token == "EXCEL" and suffix.lower() not in {".xlsx", ".xls"}:
            suffix = ".xlsx"
        base_name = Path(suggested).stem or f"{return_type}_{month}_{_format_financial_year(payload.financial_year)}_{format_token}"
        target = download_dir / f"{_safe_path_segment(base_name)}{suffix}"
        counter = 1
        while target.exists():
            counter += 1
            target = download_dir / f"{_safe_path_segment(base_name)}_{counter}{suffix}"

        try:
            await download.save_as(str(target))
        except Exception as exc:
            raise RuntimeError(f"File Download Failed: {exc}") from exc

        if not await _wait_for_saved_file(target, timeout_ms=20000):
            raise RuntimeError("File Download Failed")

        _append_download_record(
            run_id,
            quarter=_quarter_for_month(month),
            month=month,
            return_type=return_type,
            file_format=file_format,
            status="downloaded",
            file_path=str(target),
            file_name=target.name,
            message="Download Completed",
        )
        _update_automation_run(run_id, message=f"File Saved: {target.name}")
    finally:
        if return_type != "GSTR2A":
            try:
                await _dismiss_gst_inline_alerts(page)
            except Exception:
                pass
        try:
            page.remove_listener("download", _remember_download)
        except Exception:
            pass


async def _download_return_files_for_month(
    run_id: str,
    page,
    payload: GstAutomationFetchRequest,
    *,
    month: str,
    return_type: str,
) -> None:
    if return_type == "GSTR3B":
        await _download_gstr3b_pdf_for_month(run_id, page, payload, month=month)
        return
    if return_type == "GSTR1":
        await _download_gstr1_files_for_month(run_id, page, payload, month=month)
        return
    if return_type in {"GSTR2A", "GSTR2B"}:
        await _download_gstr2_files_for_month(run_id, page, payload, month=month, return_type=return_type)
        return
    formats = DOWNLOAD_FORMATS.get(return_type)
    if not formats:
        raise RuntimeError(f"{return_type} download is not configured.")
    for file_format in formats:
        _update_automation_run(run_id, message=f"Downloading {month} {return_type} {file_format}...")
        await _download_return_format_file(
            run_id,
            page,
            payload,
            month=month,
            return_type=return_type,
            file_format=file_format,
        )


async def _click_download_einvoice_excel(page) -> bool:
    clicked = await _click_first(
        page,
        [
            "button:visible:has-text('DOWNLOAD DETAILS FROM E-INVOICES')",
            "a:visible:has-text('DOWNLOAD DETAILS FROM E-INVOICES')",
            "button:visible:has-text('DOWNLOAD DETAILS FROM E-INVOICE')",
            "a:visible:has-text('DOWNLOAD DETAILS FROM E-INVOICE')",
            "button:visible:has-text('DOWNLOAD E-INVOICE')",
            "a:visible:has-text('DOWNLOAD E-INVOICE')",
            "button:visible:has-text('E-INVOICE')",
            "a:visible:has-text('E-INVOICE')",
            "input[type='button'][value*='E-INVOICE' i]",
            "input[type='submit'][value*='E-INVOICE' i]",
            "input[type='button'][value*='E INVOICE' i]",
            "input[type='submit'][value*='E INVOICE' i]",
        ],
        timeout=9000,
    )
    if clicked:
        return True
    try:
        return bool(
            await page.evaluate(
                """() => {
                    const normalize = (value) => (value || '').toString().replace(/\\s+/g, ' ').trim().toLowerCase();
                    const isVisible = (el) => !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
                    const controls = Array.from(document.querySelectorAll('button, a, input[type=button], input[type=submit], [role=button]'));
                    const target = controls.find((control) => {
                        if (!isVisible(control) || control.disabled) return false;
                        const text = normalize(
                            control.innerText
                            || control.textContent
                            || control.value
                            || control.getAttribute('aria-label')
                            || control.getAttribute('title')
                        );
                        return (
                            (text.includes('download') && (text.includes('e-invoice') || text.includes('e invoice')))
                            || text.includes('download details from e-invoice')
                            || text.includes('download details from e-invoices')
                        );
                    });
                    if (!target) return false;
                    target.scrollIntoView({ block: 'center', inline: 'center' });
                    try { target.focus(); } catch (e) {}
                    target.click();
                    return true;
                }""",
            )
        )
    except Exception:
        return False


async def _download_gstr1_einvoice_excel_for_month(
    run_id: str,
    page,
    payload: GstEinvoiceAutomationRequest,
    *,
    quarter: str,
    month: str,
) -> str:
    download_dir = _download_dir(
        GstAutomationFetchRequest(
            username=payload.username,
            password=payload.password,
            gstin=payload.gstin,
            company_name=payload.company_name,
            financial_year_id=payload.financial_year_id,
            financial_year=payload.financial_year,
            return_type="GSTR1",
            return_types=["GSTR1"],
            process_mode="single_period",
            quarter=quarter,
            month=month,
            months=[month],
            selectedMonths=[month],
            selected_months=[month],
        ),
        quarter,
        month,
        "EINVOICE",
    )
    download_dir.mkdir(parents=True, exist_ok=True)

    existing = sorted([*download_dir.glob("*.xlsx"), *download_dir.glob("*.xls")], key=lambda item: item.stat().st_mtime)
    if existing:
        latest = existing[-1]
        _append_download_record(
            run_id,
            quarter=quarter,
            month=month,
            return_type="EINVOICE",
            file_format="EXCEL",
            status="skipped",
            file_path=str(latest),
            file_name=latest.name,
            message="Skipped duplicate file.",
        )
        _update_automation_run(run_id, message=f"Skipped duplicate: {latest.name}")
        return "skipped"

    clicked = False
    download = None
    try:
        async with page.expect_download(timeout=90000) as download_info:
            clicked = await _click_download_einvoice_excel(page)
            if not clicked:
                raise RuntimeError("Download Button Not Found")
        download = await download_info.value
    except RuntimeError:
        raise
    except Exception:
        if not clicked:
            raise RuntimeError("Download Button Not Found")
        raise RuntimeError("File Download Failed")

    if not download:
        raise RuntimeError("File Download Failed")

    suggested = (download.suggested_filename or "").strip() or f"EINVOICE_{month}_{_format_financial_year(payload.financial_year)}.xlsx"
    suffix = Path(suggested).suffix or ".xlsx"
    if suffix.lower() not in {".xlsx", ".xls"}:
        suffix = ".xlsx"
    base_name = Path(suggested).stem or f"EINVOICE_{month}_{_format_financial_year(payload.financial_year)}"
    target = download_dir / f"{_safe_path_segment(base_name)}{suffix}"
    counter = 1
    while target.exists():
        counter += 1
        target = download_dir / f"{_safe_path_segment(base_name)}_{counter}{suffix}"

    try:
        await download.save_as(str(target))
    except Exception as exc:
        raise RuntimeError(f"File Download Failed: {exc}") from exc

    _append_download_record(
        run_id,
        quarter=quarter,
        month=month,
        return_type="EINVOICE",
        file_format="EXCEL",
        status="downloaded",
        file_path=str(target),
        file_name=target.name,
        message="Download Completed",
    )
    _update_automation_run(run_id, message=f"File Saved: {target.name}")
    return "downloaded"


def _einvoice_failure_status(message: str) -> str:
    lowered = (message or "").lower()
    if "not available" in lowered or "no return filed" in lowered or "return not found" in lowered:
        return "missing"
    return "failed"


async def _process_one_einvoice_month_attempt(
    run_id: str,
    page,
    payload: GstEinvoiceAutomationRequest | GstAutomationFetchRequest,
    *,
    quarter_key: str,
    quarter_labels: tuple[str, ...],
    month_label: str,
    progress: int,
    attempt: int,
    max_attempts: int,
) -> str:
    _update_automation_run(run_id, message=f"Opening Fresh View Filed Returns Session... Attempt {attempt}/{max_attempts}")
    page = await _activate_dashboard_parent_tab(run_id, page)

    _update_automation_run(run_id, message="Opening Services -> Returns -> View Filed Returns...")
    await _open_view_filed_forms(run_id, page, force_menu=True)
    try:
        await page.wait_for_load_state("domcontentloaded", timeout=12000)
    except Exception:
        pass
    try:
        await page.wait_for_load_state("networkidle", timeout=12000)
    except Exception:
        pass
    if await _session_expired_on_page(page):
        raise RuntimeError("GST Session Expired")

    view_payload = GstAutomationFetchRequest(
        username=payload.username,
        password=payload.password,
        gstin=payload.gstin,
        company_name=payload.company_name,
        financial_year_id=payload.financial_year_id,
        financial_year=payload.financial_year,
        return_type="GSTR1",
        return_types=["GSTR1"],
        process_mode="single_period",
        quarter=quarter_key,
        month=month_label,
        months=[month_label],
        selectedMonths=[month_label],
        selected_months=[month_label],
    )

    _update_automation_run(run_id, message="View Filed Returns page opened. Auto-filling E-Invoice details...")
    selected_fy, filing_selected, selected_month, selected_return_type = await _set_view_filed_forms_filters_for_month(
        run_id,
        page,
        view_payload,
        month_label=month_label,
        return_type="GSTR1",
    )

    _update_automation_run(
        run_id,
        message=(
            "Auto-selected E-Invoice Filters -> "
            f"Financial Year: {selected_fy or _portal_financial_year_label(payload.financial_year)} | "
            f"Return Filing Period: {filing_selected or 'Select'} | "
            f"Month: {selected_month or 'Select'} | "
            f"Return Type: {selected_return_type or 'Select'}"
        ),
    )
    if not selected_fy:
        raise RuntimeError(f"Financial Year not selected for {payload.financial_year}")
    if not filing_selected:
        raise RuntimeError("Return Filing Period Monthly not selected")
    if not selected_month:
        debug_path = await _capture_page_debug(run_id, page, f"einvoice_month_selection_failed_{quarter_key}_{month_label}_attempt_{attempt}")
        raise RuntimeError(f"Month selection failed for {month_label}. Debug saved: {debug_path}")
    if not selected_return_type:
        raise RuntimeError("Return Type GSTR1 not selected")

    _update_automation_run(run_id, status="fetching", progress=progress, message="Clicking SEARCH...")
    clicked_search = await _click_search_on_view_filed_forms(page)
    if not clicked_search:
        debug_path = await _capture_page_debug(run_id, page, f"einvoice_search_click_failed_{quarter_key}_{month_label}_attempt_{attempt}")
        raise RuntimeError(f"SEARCH Failed. Debug saved: {debug_path}")

    results_state = await _wait_for_efiled_results(run_id, page, month=month_label, return_type="GSTR1", timeout_ms=30000)
    if results_state == "empty":
        raise RuntimeError("Return Not Available")
    if results_state == "timeout":
        raise RuntimeError("SEARCH Failed")

    _update_automation_run(run_id, status="fetching", progress=progress, message="Opening GSTR1 View for E-Invoice...")
    view_page = await _open_return_form_from_results(run_id, page, month=month_label, return_type="GSTR1")

    try:
        _update_automation_run(run_id, status="downloading", progress=progress, message=f"Downloading E-Invoice ({month_label})...")
        result = await _download_gstr1_einvoice_excel_for_month(
            run_id,
            view_page,
            payload,
            quarter=quarter_key,
            month=month_label,
        )
        if result == "skipped":
            _update_automation_run(run_id, message=f"Duplicate E-Invoice skipped for {month_label}.")
        else:
            _update_automation_run(run_id, message=f"{month_label} E-Invoice Download Completed.")
        return result
    finally:
        if view_page is not page:
            try:
                await view_page.close()
            except Exception:
                pass
            _update_automation_run(run_id, message="Child Tab Closed Successfully...")
        try:
            await page.bring_to_front()
        except Exception:
            pass


async def _process_einvoice_quarterly_downloads(run_id: str, page, payload: GstEinvoiceAutomationRequest) -> None:
    quarter_key, quarter_labels, quarter_months = _resolve_quarter_selection(payload.quarter)
    months = list(quarter_months)
    total_months = max(len(months), 1)
    max_attempts = 3

    _set_automation_tracker(run_id, current_quarter=quarter_key, current_month="", current_return_type="EINVOICE")
    _update_automation_run(run_id, message=f"Selected Financial Year: {_portal_financial_year_label(payload.financial_year)}")
    _update_automation_run(run_id, message=f"Selected Quarter: {quarter_labels[0]}")
    _update_automation_run(run_id, message=f"Months in Quarter: {', '.join(months)}")

    for index, month_label in enumerate(months, start=1):
        if await _session_expired_on_page(page):
            raise RuntimeError("GST Session Expired")

        progress = 68 + int((index / max(total_months, 1)) * 28)
        _set_automation_tracker(run_id, current_quarter=quarter_key, current_month=month_label, current_return_type="EINVOICE")
        _update_automation_run(run_id, status="selecting", progress=progress, message=f"Processing Month: {month_label}...")

        downloaded = False
        last_message = "Download Failed"
        last_status = "failed"
        for attempt in range(1, max_attempts + 1):
            try:
                result = await _process_one_einvoice_month_attempt(
                    run_id,
                    page,
                    payload,
                    quarter_key=quarter_key,
                    quarter_labels=quarter_labels,
                    month_label=month_label,
                    progress=progress,
                    attempt=attempt,
                    max_attempts=max_attempts,
                )
                downloaded = True
                if result == "skipped":
                    last_status = "skipped"
                    last_message = "Skipped duplicate file."
                else:
                    last_status = "downloaded"
                    last_message = "Download Completed"
                break
            except Exception as exc:
                message = (str(exc) or exc.__class__.__name__).strip() or "Download Failed"
                if "session expired" in message.lower():
                    raise RuntimeError("GST Session Expired") from exc
                last_message = message
                last_status = _einvoice_failure_status(message)
                _update_automation_run(run_id, message=f"Attempt {attempt}/{max_attempts} failed for {month_label}: {message}")
                await _close_gst_child_tabs_for_parent(run_id, page)
                try:
                    await page.bring_to_front()
                except Exception:
                    pass
                if attempt < max_attempts:
                    _update_automation_run(run_id, message=f"Retrying {month_label} E-Invoice download...")
                    await asyncio.sleep(2.5)
                    continue
                break

        if not downloaded and last_status in {"failed", "missing"}:
            _append_download_record(
                run_id,
                quarter=quarter_key,
                month=month_label,
                return_type="EINVOICE",
                file_format="EXCEL",
                status=last_status,
                message=last_message,
            )
            _update_automation_run(run_id, message=f"{last_message}: {month_label}")

        await _activate_dashboard_parent_tab(run_id, page)
        _update_automation_run(run_id, message="Moving To Next Month...")

    _set_automation_tracker(run_id, current_quarter="", current_month="", current_return_type="")


async def _process_view_filed_einvoice_month_downloads(run_id: str, page, payload: GstAutomationFetchRequest) -> None:
    months = _resolve_months_for_fetch(payload)
    total_months = max(len(months), 1)
    max_attempts = 3

    _set_automation_tracker(run_id, current_quarter="", current_month="", current_return_type="EINVOICE")
    _update_automation_run(run_id, message="Using E-Invoice View Filed Returns workflow...")
    _update_automation_run(run_id, message=f"Selected Financial Year: {_portal_financial_year_label(payload.financial_year)}")
    _update_automation_run(run_id, message=f"Selected Months: {', '.join(months)}")
    _update_automation_run(run_id, message=f"Selected Months Count: {len(months)}")

    for index, month_label in enumerate(months, start=1):
        if await _session_expired_on_page(page):
            raise RuntimeError("GST Session Expired")

        quarter_key = _quarter_for_month(month_label)
        quarter_labels = _quarter_labels_for_key(quarter_key)
        progress = 68 + int((index / max(total_months, 1)) * 28)
        _set_automation_tracker(run_id, current_quarter=quarter_key, current_month=month_label, current_return_type="EINVOICE")
        _update_automation_run(run_id, status="selecting", progress=progress, message=f"Processing E-Invoice Month: {month_label}...")

        downloaded = False
        last_message = "Download Failed"
        last_status = "failed"
        for attempt in range(1, max_attempts + 1):
            try:
                result = await _process_one_einvoice_month_attempt(
                    run_id,
                    page,
                    payload,
                    quarter_key=quarter_key,
                    quarter_labels=quarter_labels,
                    month_label=month_label,
                    progress=progress,
                    attempt=attempt,
                    max_attempts=max_attempts,
                )
                downloaded = True
                if result == "skipped":
                    last_status = "skipped"
                    last_message = "Skipped duplicate file."
                else:
                    last_status = "downloaded"
                    last_message = "Download Completed"
                break
            except Exception as exc:
                message = (str(exc) or exc.__class__.__name__).strip() or "Download Failed"
                if "session expired" in message.lower():
                    raise RuntimeError("GST Session Expired") from exc
                last_message = message
                last_status = _einvoice_failure_status(message)
                _update_automation_run(run_id, message=f"Attempt {attempt}/{max_attempts} failed for {month_label}: {message}")
                await _close_gst_child_tabs_for_parent(run_id, page)
                try:
                    await page.bring_to_front()
                except Exception:
                    pass
                if attempt < max_attempts:
                    _update_automation_run(run_id, message=f"Retrying {month_label} E-Invoice download...")
                    await asyncio.sleep(2.5)
                    continue
                break

        if not downloaded and last_status in {"failed", "missing"}:
            _append_download_record(
                run_id,
                quarter=quarter_key,
                month=month_label,
                return_type="EINVOICE",
                file_format="EXCEL",
                status=last_status,
                message=last_message,
            )
            _update_automation_run(run_id, message=f"{last_message}: {month_label}")

        await _activate_dashboard_parent_tab(run_id, page)
        _update_automation_run(run_id, message="Moving To Next Month...")

    _set_automation_tracker(run_id, current_quarter="", current_month="", current_return_type="")


def _is_einvoice_fetch(payload: GstAutomationFetchRequest) -> bool:
    workflow = (payload.automation_kind or "").strip().lower()
    active_tab = (payload.active_return_tab or "").strip().upper()
    return workflow == "einvoice" or active_tab == "EINVOICE"


def _is_gstr1_dashboard_fetch(payload: GstAutomationFetchRequest, selected_return_types: list[str] | None = None) -> bool:
    workflow = (payload.automation_kind or "").strip().lower()
    active_tab = (payload.active_return_tab or "").strip().upper()
    selected = selected_return_types if selected_return_types is not None else _resolve_fetch_return_types(payload)
    return selected == ["GSTR1"] and (workflow in {"gstr1", "gstr1_dashboard", "gstr1_download"} or active_tab == "GSTR1")


def _gstr2_dashboard_fetch_type(
    payload: GstAutomationFetchRequest,
    selected_return_types: list[str] | None = None,
) -> Literal["GSTR2A", "GSTR2B"] | None:
    active_tab = (payload.active_return_tab or "").strip().upper()
    selected = selected_return_types if selected_return_types is not None else _resolve_fetch_return_types(payload)
    if len(selected) != 1 or selected[0] not in {"GSTR2A", "GSTR2B"}:
        return None
    if active_tab in {"GSTR2A", "GSTR2B"}:
        return active_tab  # type: ignore[return-value]
    workflow = (payload.automation_kind or "").strip().lower()
    if workflow in {"gstr2a", "gstr2b", "gstr2_dashboard", "gstr2_download"}:
        return selected[0]  # type: ignore[return-value]
    return None


def _quarter_labels_for_key(quarter_key: str) -> tuple[str, ...]:
    for key, labels, _ in QUARTER_MONTHS:
        if key == quarter_key:
            return labels
    return QUARTER_MONTHS[0][1]


async def _select_gstr1_return_type_if_present(run_id: str, page) -> str | None:
    candidates = [
        "GSTR1",
        "GSTR-1",
        "FORM GSTR-1",
        "GSTR-1/IFF/GSTR-1A",
        "GSTR1/IFF/GSTR1A",
        *_return_type_labels("GSTR1"),
    ]
    selectors = [
        "select[name*='returntype' i]",
        "select[id*='returntype' i]",
        "select[name*='return_type' i]",
        "select[id*='return_type' i]",
        "select[name*='return-type' i]",
        "select[id*='return-type' i]",
        "select[name*='rettype' i]",
        "select[id*='rettype' i]",
        "select[name*='rettyp' i]",
        "select[id*='rettyp' i]",
        "select[aria-label*='return type' i]",
        "select[formcontrolname*='return' i]",
    ]
    try:
        selected = await _select_option_strict(page, selectors, candidates, timeout=1800)
    except Exception:
        selected = None
    if selected:
        _update_automation_run(run_id, message=f"Return Type selected: {selected}")
        return selected
    _update_automation_run(run_id, message="Return Type = GSTR1 will be selected from the GSTR1 card.")
    return None


async def _wait_for_download_event(download_events: list, start_index: int, timeout_ms: int = 15000):
    deadline = time.monotonic() + (timeout_ms / 1000.0)
    while time.monotonic() < deadline:
        if len(download_events) > start_index:
            return download_events[start_index]
        await asyncio.sleep(0.25)
    return None


async def _click_gstr1_json_action(page, action: str) -> bool:
    await _close_return_page_overlays(page)
    action_token = (action or "").strip().lower()
    if action_token == "generate":
        clicked = await _click_first(
            page,
            [
                "button:visible:has-text('GENERATE JSON FILE TO DOWNLOAD')",
                "a:visible:has-text('GENERATE JSON FILE TO DOWNLOAD')",
                "button:visible:has-text('Generate JSON File to Download')",
                "a:visible:has-text('Generate JSON File to Download')",
                "button:visible:has-text('GENERATE JSON')",
                "a:visible:has-text('GENERATE JSON')",
                "button:visible:has-text('Generate JSON')",
                "a:visible:has-text('Generate JSON')",
                "input[type='button'][value*='GENERATE JSON FILE TO DOWNLOAD' i]:visible",
                "input[type='submit'][value*='GENERATE JSON FILE TO DOWNLOAD' i]:visible",
                "input[type='button'][value*='GENERATE JSON' i]:visible",
                "input[type='submit'][value*='GENERATE JSON' i]:visible",
            ],
            timeout=2500,
        )
        if clicked:
            return True

    try:
        return bool(
            await page.evaluate(
                """([action]) => {
                    const normalize = (value) => (value || '').toString().replace(/\\s+/g, ' ').trim().toLowerCase();
                    const isVisible = (el) => !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
                    const isHeaderControl = (control, text) => {
                        const href = normalize(control.getAttribute('href') || '');
                        const className = normalize(control.className || '');
                        const navText = normalize(control.closest('.navbar, nav, header, .dropdown-menu, .top-menu, .menu')?.innerText || '');
                        if (control.closest('.navbar, nav, header, .dropdown-menu, .top-menu, .menu')) return true;
                        if ((text === 'download' || text === 'downloads') && (href === '#' || className.includes('dropdown') || navText.includes('offline tools'))) return true;
                        return false;
                    };
                    const controls = Array.from(document.querySelectorAll(
                        'main button, main a, main input[type=button], main input[type=submit], main [role=button], main [ng-click], main [data-ng-click], main [onclick], ' +
                        'section button, section a, section input[type=button], section input[type=submit], section [role=button], section [ng-click], section [data-ng-click], section [onclick], ' +
                        '.container button, .container a, .container input[type=button], .container input[type=submit], .container [role=button], .container [ng-click], .container [data-ng-click], .container [onclick], ' +
                        '.content button, .content a, .content input[type=button], .content input[type=submit], .content [role=button], .content [ng-click], .content [data-ng-click], .content [onclick], ' +
                        'button, a, input[type=button], input[type=submit], [role=button], [ng-click], [data-ng-click], [onclick]'
                    ))
                        .filter((control, index, array) => array.indexOf(control) === index)
                        .filter((control) => isVisible(control) && !control.disabled);
                    const textOf = (control) => normalize(
                        control.innerText
                        || control.textContent
                        || control.value
                        || control.getAttribute('aria-label')
                        || control.getAttribute('title')
                        || control.getAttribute('ng-click')
                        || control.getAttribute('data-ng-click')
                        || control.getAttribute('onclick')
                        || control.getAttribute('href')
                        || ''
                    );
                    const score = (control) => {
                        const text = textOf(control);
                        if (!text || isHeaderControl(control, text)) return 0;
                        const hasDownload = text.includes('download');
                        const hasGenerate = text.includes('generate');
                        const hasJson = text.includes('json');
                        const hasGstr1 = text.includes('gstr1') || text.includes('gstr-1') || text.includes('gstr 1');
                        const inMain = !control.closest('.navbar, nav, header, .dropdown-menu, .top-menu, .menu');
                        if (action === 'generate') {
                            if (hasGenerate && hasJson && text.includes('file')) return 220;
                            if (hasGenerate && hasJson) return 200;
                            if (hasJson && hasDownload && text.includes('file')) return 160;
                            return 0;
                        }
                        if (hasDownload && hasGstr1) return 180;
                        if (hasDownload && hasJson) return 170;
                        if (hasDownload && inMain && text !== 'downloads') return 120;
                        return 0;
                    };
                    const scrollPoints = [0, Math.floor(document.body.scrollHeight * 0.3), Math.floor(document.body.scrollHeight * 0.65), document.body.scrollHeight];
                    for (const point of scrollPoints) {
                        try { window.scrollTo(0, point); } catch (e) {}
                        const target = controls
                            .filter((control) => isVisible(control))
                            .map((control) => ({ control, score: score(control) }))
                            .filter((item) => item.score >= 100)
                            .sort((left, right) => right.score - left.score)[0]?.control;
                        if (target) {
                            target.scrollIntoView({ block: 'center', inline: 'center' });
                            try { target.focus(); } catch (e) {}
                            for (const eventName of ['mouseover', 'mouseenter', 'mousedown', 'mouseup', 'click']) {
                                try { target.dispatchEvent(new MouseEvent(eventName, { bubbles: true, cancelable: true, view: window })); } catch (e) {}
                            }
                            try { target.click(); } catch (e) {}
                            return true;
                        }
                    }
                    return false;
                }""",
                [action_token],
            )
        )
    except Exception:
        return False


async def _click_gstr1_generated_file_link(page) -> bool:
    clicked = await _click_first(
        page,
        [
            "a:visible:has-text('Click here to download - File 1')",
            "button:visible:has-text('Click here to download - File 1')",
            "a:visible:has-text('Click here to download')",
            "button:visible:has-text('Click here to download')",
            "a:visible:has-text('File 1')",
            "button:visible:has-text('File 1')",
        ],
        timeout=1800,
    )
    if clicked:
        return True

    try:
        return bool(
            await page.evaluate(
                """() => {
                    const normalize = (value) => (value || '').toString().replace(/\\s+/g, ' ').trim().toLowerCase();
                    const isVisible = (el) => !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
                    const controls = Array.from(document.querySelectorAll('a, button, input[type=button], input[type=submit], [role=button], [ng-click], [data-ng-click], [onclick]'))
                        .filter((control) => isVisible(control) && !control.disabled);
                    const target = controls
                        .map((control) => {
                            const text = normalize(control.innerText || control.textContent || control.value || control.getAttribute('aria-label') || control.getAttribute('title') || '');
                            const href = normalize(control.getAttribute('href') || '');
                            let score = 0;
                            if (text.includes('click here to download') && text.includes('file 1')) score = 220;
                            else if (text.includes('click here to download')) score = 200;
                            else if (text.includes('file 1') && (href.includes('download') || href.includes('json') || href.includes('zip'))) score = 180;
                            else if (href.includes('download') && (href.includes('json') || href.includes('zip'))) score = 140;
                            return { control, score };
                        })
                        .filter((item) => item.score > 0)
                        .sort((left, right) => right.score - left.score)[0]?.control;
                    if (!target) return false;
                    target.scrollIntoView({ block: 'center', inline: 'center' });
                    try { target.focus(); } catch (e) {}
                    target.click();
                    return true;
                }"""
            )
        )
    except Exception:
        return False


def _format_from_download_suffix(suffix: str) -> tuple[str, str]:
    normalized = (suffix or "").strip().lower()
    if normalized == ".pdf":
        return ".pdf", "PDF"
    if normalized in {".xlsx", ".xls"}:
        return normalized, "EXCEL"
    if normalized == ".json":
        return ".json", "JSON"
    return ".zip", "ZIP"


async def _gstr1_download_control_visible(page) -> bool:
    await _close_return_page_overlays(page)
    selectors = [
        "a:visible:has-text('Click here to download - File 1')",
        "button:visible:has-text('Click here to download - File 1')",
        "a:visible:has-text('Click here to download')",
        "button:visible:has-text('Click here to download')",
        "button:visible:has-text('DOWNLOAD JSON')",
        "a:visible:has-text('DOWNLOAD JSON')",
        "button:visible:has-text('DOWNLOAD EXCEL')",
        "a:visible:has-text('DOWNLOAD EXCEL')",
        "button:visible:has-text('DOWNLOAD PDF')",
        "a:visible:has-text('DOWNLOAD PDF')",
        "button:visible:has-text('DOWNLOAD GSTR1')",
        "a:visible:has-text('DOWNLOAD GSTR1')",
        "button:visible:has-text('DOWNLOAD GSTR-1')",
        "a:visible:has-text('DOWNLOAD GSTR-1')",
        "input[type='button'][value*='DOWNLOAD' i]:visible",
        "input[type='submit'][value*='DOWNLOAD' i]:visible",
    ]
    for selector in selectors:
        try:
            if await page.locator(selector).count() > 0:
                return True
        except Exception:
            continue
    try:
        return bool(
            await page.evaluate(
                """() => {
                    const normalize = (value) => (value || '').toString().replace(/\\s+/g, ' ').trim().toLowerCase();
                    const isVisible = (el) => !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
                    const controls = Array.from(document.querySelectorAll('main a, main button, main input[type=button], main input[type=submit], section a, section button, section input[type=button], section input[type=submit], .container a, .container button, .container input[type=button], .container input[type=submit], a, button, input[type=button], input[type=submit], [role=button], [ng-click], [data-ng-click], [onclick]'))
                        .filter((control, index, array) => array.indexOf(control) === index)
                        .filter((control) => isVisible(control) && !control.disabled);
                    const isHeaderControl = (control, text) => {
                        const href = normalize(control.getAttribute('href') || '');
                        const className = normalize(control.className || '');
                        if (control.closest('.navbar, nav, header, .dropdown-menu, .top-menu, .menu')) return true;
                        if ((text === 'download' || text === 'downloads') && (href === '#' || className.includes('dropdown'))) return true;
                        return false;
                    };
                    return controls.some((control) => {
                        const text = normalize(control.innerText || control.textContent || control.value || control.getAttribute('aria-label') || control.getAttribute('title') || control.getAttribute('href') || '');
                        if (!text || isHeaderControl(control, text)) return false;
                        if (text.includes('click here to download')) return true;
                        if (!text.includes('download')) return false;
                        return text.includes('json') || text.includes('excel') || text.includes('xls') || text.includes('pdf') || text.includes('gstr1') || text.includes('gstr-1') || text.includes('file');
                    });
                }"""
            )
        )
    except Exception:
        return False


async def _click_gstr1_download_control_and_wait(
    run_id: str,
    page,
    download_events: list,
    *,
    month: str,
    timeout_ms: int = 30000,
):
    start_index = len(download_events)
    if await _click_gstr1_generated_file_link(page):
        _update_automation_run(run_id, message=f"DOWNLOAD button visible. Downloading GSTR1 for {month}...")
        download = await _wait_for_download_event(download_events, start_index, timeout_ms=timeout_ms)
        if download:
            return download

    start_index = len(download_events)
    if await _click_gstr1_json_action(page, "download"):
        _update_automation_run(run_id, message=f"DOWNLOAD button visible. Downloading GSTR1 for {month}...")
        download = await _wait_for_download_event(download_events, start_index, timeout_ms=timeout_ms)
        if download:
            return download

    return None


async def _download_gstr1_json_zip_for_month(
    run_id: str,
    page,
    payload: GstAutomationFetchRequest,
    *,
    quarter: str,
    month: str,
) -> str:
    _update_automation_run(run_id, message="Opening GSTR1 Download page...")
    try:
        await page.wait_for_load_state("domcontentloaded", timeout=15000)
    except Exception:
        pass
    try:
        await page.wait_for_load_state("networkidle", timeout=15000)
    except Exception:
        pass
    await asyncio.sleep(1.0)

    if await _session_expired_on_page(page):
        raise RuntimeError("GST Session Expired")

    download_dir = _return_download_dir(payload, month, "GSTR1")
    download_dir.mkdir(parents=True, exist_ok=True)

    download_events: list = []

    def _remember_download(download) -> None:
        download_events.append(download)

    try:
        page.on("download", _remember_download)
    except Exception:
        pass

    download = None
    try:
        _update_automation_run(run_id, message="Locating DOWNLOAD button...")
        if await _gstr1_download_control_visible(page):
            download = await _click_gstr1_download_control_and_wait(
                run_id,
                page,
                download_events,
                month=month,
                timeout_ms=30000,
            )

        generate_clicked = False
        if not download:
            _update_automation_run(run_id, message="DOWNLOAD button not visible. Locating GENERATE button...")
            for generate_attempt in range(1, 4):
                start_index = len(download_events)
                _update_automation_run(run_id, message=f"Searching GENERATE button for {month}... Attempt {generate_attempt}/3")
                if await _click_gstr1_json_action(page, "generate"):
                    generate_clicked = True
                    _update_automation_run(run_id, message="GENERATE button found...")
                    _update_automation_run(run_id, message="Generating file...")
                    download = await _wait_for_download_event(download_events, start_index, timeout_ms=15000)
                    if download:
                        break
                    try:
                        await page.wait_for_load_state("networkidle", timeout=10000)
                    except Exception:
                        pass
                    _update_automation_run(run_id, message="Waiting for DOWNLOAD button...")
                else:
                    _update_automation_run(run_id, message=f"GENERATE button not ready. Retry {generate_attempt}/3...")

                if await _session_expired_on_page(page):
                    raise RuntimeError("GST Session Expired")

                for poll_attempt in range(1, 37):
                    if await _session_expired_on_page(page):
                        raise RuntimeError("GST Session Expired")
                    if download_events:
                        download = download_events[0]
                        break
                    if await _gstr1_download_control_visible(page):
                        _update_automation_run(run_id, message="DOWNLOAD button visible...")
                        download = await _click_gstr1_download_control_and_wait(
                            run_id,
                            page,
                            download_events,
                            month=month,
                            timeout_ms=30000,
                        )
                        if download:
                            break
                    _update_automation_run(
                        run_id,
                        message=f"Waiting for DOWNLOAD button... Poll {poll_attempt}/36",
                    )
                    await asyncio.sleep(5.0)

                if download:
                    break

        if not download and not generate_clicked:
            for attempt in range(1, 4):
                _update_automation_run(run_id, message=f"Fallback locating DOWNLOAD GSTR1 button... Attempt {attempt}/3")
                download = await _click_gstr1_download_control_and_wait(
                    run_id,
                    page,
                    download_events,
                    month=month,
                    timeout_ms=20000,
                )
                if download:
                    break
                await asyncio.sleep(2.0)

        if not download:
            _update_automation_run(run_id, message="Waiting for generated JSON download link...")
            for wait_attempt in range(1, 25):
                if await _session_expired_on_page(page):
                    raise RuntimeError("GST Session Expired")
                if await _gstr1_download_control_visible(page):
                    _update_automation_run(run_id, message="DOWNLOAD button visible...")
                    download = await _click_gstr1_download_control_and_wait(
                        run_id,
                        page,
                        download_events,
                        month=month,
                        timeout_ms=30000,
                    )
                    if download:
                        break
                await asyncio.sleep(5.0)

        if not download:
            debug_path = await _capture_page_debug(run_id, page, f"gstr1_json_download_link_not_found_{quarter}_{month}")
            raise RuntimeError(f"Download Button Not Found. Debug saved: {debug_path}")

        suggested = (download.suggested_filename or "").strip()
        suffix, file_format = _format_from_download_suffix(Path(suggested).suffix)
        target = download_dir / f"{_safe_path_segment(_portal_financial_year_label(payload.financial_year))}_{_safe_path_segment(month)}{suffix}"
        try:
            if target.exists():
                target.unlink()
        except Exception:
            pass
        try:
            await download.save_as(str(target))
        except Exception as exc:
            raise RuntimeError(f"File Download Failed: {exc}") from exc

        if not await _wait_for_saved_file(target, timeout_ms=30000):
            raise RuntimeError("File Download Failed")

        _append_download_record(
            run_id,
            quarter=quarter,
            month=month,
            return_type="GSTR1",
            file_format=file_format,
            status="downloaded",
            file_path=str(target),
            file_name=target.name,
            message="Download Completed",
        )
        _update_automation_run(run_id, message=f"File Saved: {target.name}")
        return "downloaded"
    finally:
        try:
            page.remove_listener("download", _remember_download)
        except Exception:
            pass


async def _process_one_gstr1_dashboard_month_attempt(
    run_id: str,
    page,
    payload: GstAutomationFetchRequest,
    *,
    quarter_key: str,
    quarter_labels: tuple[str, ...],
    month_label: str,
    progress: int,
    attempt: int,
    max_attempts: int,
) -> str:
    _update_automation_run(run_id, message=f"Opening Fresh Returns Dashboard Session... Attempt {attempt}/{max_attempts}")
    page = await _activate_dashboard_parent_tab(run_id, page)

    _update_automation_run(run_id, message="Opening Services -> Returns -> Returns Dashboard...")
    opened_returns_dashboard = await _open_returns_dashboard_from_dashboard_menu(run_id, page)
    if not opened_returns_dashboard:
        debug_path = await _capture_page_debug(run_id, page, f"returns_dashboard_open_failed_gstr1_{quarter_key}_{month_label}_attempt_{attempt}")
        raise RuntimeError(f"Returns Dashboard not found. Debug saved: {debug_path}")

    prepared = await _prepare_month_cycle_filters(
        run_id,
        page,
        payload,
        quarter_key=quarter_key,
        quarter_labels=quarter_labels,
    )
    if not prepared:
        raise RuntimeError(f"Quarter Not Available: {quarter_labels[0]}")

    _update_automation_run(run_id, message=f"Selecting Period Month: {month_label}...")
    selected_period = await _select_period_with_fallback(
        page,
        month_label,
        payload.financial_year,
        quarter_key,
        timeout=8000,
    )
    actual_period = await _read_selected_period_text(page)
    if not selected_period or not (
        actual_period
        and _option_matches_expected(
            actual_period,
            actual_period,
            _month_selection_candidates(month_label, payload.financial_year, quarter_key),
        )
    ):
        debug_path = await _capture_page_debug(run_id, page, f"period_selection_failed_gstr1_{quarter_key}_{month_label}_attempt_{attempt}")
        raise RuntimeError(
            f"Period selection failed for {month_label}. Portal shows {actual_period or selected_period or 'not selected'}. Debug saved: {debug_path}"
        )
    _update_automation_run(run_id, message=f"Period selected: {actual_period}")

    await _select_gstr1_return_type_if_present(run_id, page)

    _update_automation_run(
        run_id,
        message=f"Auto-selected Filters -> Financial Year: {_portal_financial_year_label(payload.financial_year)} | Quarter: {quarter_labels[0]} | Period: {month_label}",
    )

    _update_automation_run(run_id, status="fetching", progress=progress, message="Clicking SEARCH...")
    searched = await _click_search_and_wait(
        run_id,
        page,
        quarter=quarter_key,
        month=month_label,
        financial_year=payload.financial_year,
        max_retries=3,
    )
    if not searched:
        raise RuntimeError("SEARCH Failed")

    _update_automation_run(run_id, message="Waiting for GSTR1 tile...")
    available_types = await _wait_for_returns_cards(run_id, page, timeout_ms=30000)
    if available_types and "GSTR1" not in available_types:
        raise RuntimeError("Return Not Available")
    if not available_types and await _has_visible_text(
        page,
        ["no return filed", "empty return", "no records found", "no data found", "return not filed"],
        timeout=1200,
    ):
        raise RuntimeError("Return Not Available")

    _update_automation_run(run_id, status="fetching", progress=progress, message="Opening GSTR1...")
    _update_automation_run(run_id, message="Clicking GSTR1 DOWNLOAD button...")
    view_page, popup_page = await _open_return_card_view(run_id, page, "GSTR1", _return_type_labels("GSTR1"), prefer_download=True)
    if view_page is None:
        _update_automation_run(run_id, message="GSTR1 DOWNLOAD button not found. Trying GSTR1 card View...")
        view_page, popup_page = await _open_return_card_view(
            run_id,
            page,
            "GSTR1",
            _return_type_labels("GSTR1"),
            prefer_download=False,
        )
    if view_page is None:
        raise RuntimeError("VIEW Button Not Found")

    if popup_page is not None:
        _update_automation_run(run_id, message="GSTR1 Download page opened in new tab.")

    try:
        _update_automation_run(run_id, status="downloading", progress=progress, message=f"Downloading GSTR1 JSON ZIP for {month_label}...")
        result = await _download_gstr1_json_zip_for_month(
            run_id,
            view_page,
            payload,
            quarter=quarter_key,
            month=month_label,
        )
        _update_automation_run(run_id, message=f"{month_label} GSTR1 Download Completed.")
        return result
    finally:
        if popup_page is not None:
            try:
                await popup_page.close()
            except Exception:
                pass
            _update_automation_run(run_id, message="Child Tab Closed Successfully...")
        try:
            await page.bring_to_front()
        except Exception:
            pass


async def _process_gstr1_dashboard_json_downloads(run_id: str, page, payload: GstAutomationFetchRequest) -> None:
    months = _resolve_months_for_fetch(payload)
    total_months = max(len(months), 1)
    max_attempts = 3

    _set_automation_tracker(run_id, current_quarter="", current_month="", current_return_type="GSTR1")
    _update_automation_run(run_id, message="Reading Financial Year from GSTPORTAL...")
    _update_automation_run(run_id, message=f"Selected Financial Year: {_portal_financial_year_label(payload.financial_year)}")
    _update_automation_run(run_id, message="Reading Selected Quarters / Months...")
    _update_automation_run(run_id, message=f"Selected Months: {', '.join(months)}")
    _update_automation_run(run_id, message=f"Selected Months Count: {len(months)}")
    _update_automation_run(run_id, message="Selected GST Return Types: GSTR1")

    last_announced_quarter = ""
    for index, month_label in enumerate(months, start=1):
        if await _session_expired_on_page(page):
            raise RuntimeError("GST Session Expired")

        quarter_key = _quarter_for_month(month_label)
        quarter_labels = _quarter_labels_for_key(quarter_key)
        if quarter_key != last_announced_quarter:
            _update_automation_run(run_id, message=f"Processing {quarter_labels[0]}...")
            last_announced_quarter = quarter_key
        progress = 68 + int((index / max(total_months, 1)) * 28)
        _set_automation_tracker(run_id, current_quarter=quarter_key, current_month=month_label, current_return_type="GSTR1")
        _update_automation_run(run_id, status="selecting", progress=progress, message=f"Processing Month: {month_label}...")

        downloaded = False
        last_message = "Download Failed"
        last_status = "failed"
        for attempt in range(1, max_attempts + 1):
            try:
                await _process_one_gstr1_dashboard_month_attempt(
                    run_id,
                    page,
                    payload,
                    quarter_key=quarter_key,
                    quarter_labels=quarter_labels,
                    month_label=month_label,
                    progress=progress,
                    attempt=attempt,
                    max_attempts=max_attempts,
                )
                downloaded = True
                last_status = "downloaded"
                last_message = "Download Completed"
                break
            except Exception as exc:
                message = (str(exc) or exc.__class__.__name__).strip() or "Download Failed"
                if "session expired" in message.lower():
                    raise RuntimeError("GST Session Expired") from exc
                last_message = message
                last_status = "missing" if "not available" in message.lower() or "not found" in message.lower() else "failed"
                _update_automation_run(run_id, message=f"Attempt {attempt}/{max_attempts} failed for {month_label}: {message}")
                await _close_gst_child_tabs_for_parent(run_id, page)
                try:
                    await page.bring_to_front()
                except Exception:
                    pass
                if attempt < max_attempts:
                    _update_automation_run(run_id, message=f"Retrying {month_label} GSTR1 download...")
                    await asyncio.sleep(2.5)
                    continue
                break

        if not downloaded:
            _append_download_record(
                run_id,
                quarter=quarter_key,
                month=month_label,
                return_type="GSTR1",
                file_format="ZIP",
                status=last_status,
                message=last_message,
            )
            _update_automation_run(run_id, message=f"{last_message}: {month_label}")

        await _activate_dashboard_parent_tab(run_id, page)
        _update_automation_run(run_id, message="Moving To Next Month...")

    _set_automation_tracker(run_id, current_quarter="", current_month="", current_return_type="")


async def _process_one_gstr2_dashboard_month_attempt(
    run_id: str,
    page,
    payload: GstAutomationFetchRequest,
    *,
    return_type: Literal["GSTR2A", "GSTR2B"],
    quarter_key: str,
    quarter_labels: tuple[str, ...],
    month_label: str,
    progress: int,
    attempt: int,
    max_attempts: int,
) -> str:
    _update_automation_run(run_id, message=f"Opening Fresh Returns Dashboard Session... Attempt {attempt}/{max_attempts}")
    page = await _activate_dashboard_parent_tab(run_id, page)

    _update_automation_run(run_id, message="Opening Services -> Returns -> Returns Dashboard...")
    opened_returns_dashboard = await _open_returns_dashboard_from_dashboard_menu(run_id, page)
    if not opened_returns_dashboard:
        debug_path = await _capture_page_debug(run_id, page, f"returns_dashboard_open_failed_{return_type}_{quarter_key}_{month_label}_attempt_{attempt}")
        raise RuntimeError(f"Returns Dashboard not found. Debug saved: {debug_path}")

    prepared = await _prepare_month_cycle_filters(
        run_id,
        page,
        payload,
        quarter_key=quarter_key,
        quarter_labels=quarter_labels,
    )
    if not prepared:
        raise RuntimeError(f"Quarter Not Available: {quarter_labels[0]}")

    _update_automation_run(run_id, message=f"Selecting Period Month: {month_label}...")
    selected_period = await _select_period_with_fallback(
        page,
        month_label,
        payload.financial_year,
        quarter_key,
        timeout=8000,
    )
    actual_period = await _read_selected_period_text(page)
    if not selected_period or not (
        actual_period
        and _option_matches_expected(
            actual_period,
            actual_period,
            _month_selection_candidates(month_label, payload.financial_year, quarter_key),
        )
    ):
        debug_path = await _capture_page_debug(run_id, page, f"period_selection_failed_{return_type}_{quarter_key}_{month_label}_attempt_{attempt}")
        raise RuntimeError(
            f"Period selection failed for {month_label}. Portal shows {actual_period or selected_period or 'not selected'}. Debug saved: {debug_path}"
        )
    _update_automation_run(run_id, message=f"Period selected: {actual_period}")

    _update_automation_run(
        run_id,
        message=f"Auto-selected Filters -> Financial Year: {_portal_financial_year_label(payload.financial_year)} | Quarter: {quarter_labels[0]} | Period: {month_label}",
    )

    _update_automation_run(run_id, status="fetching", progress=progress, message="Clicking SEARCH...")
    searched = await _click_search_and_wait(
        run_id,
        page,
        quarter=quarter_key,
        month=month_label,
        financial_year=payload.financial_year,
        max_retries=3,
    )
    if not searched:
        raise RuntimeError("SEARCH Failed")

    _update_automation_run(run_id, message=f"Waiting for {return_type} tile...")
    available_types = await _wait_for_returns_cards(run_id, page, timeout_ms=30000)
    if available_types and return_type not in available_types:
        raise RuntimeError("Return Not Available")
    if not available_types and await _has_visible_text(
        page,
        ["no return filed", "empty return", "no records found", "no data found", "return not filed"],
        timeout=1200,
    ):
        raise RuntimeError("Return Not Available")
    if not await _return_card_action_visible(
        page,
        _return_type_labels(return_type),
        ["download", "downloads", "generate", "export", "view", "view details"],
    ):
        debug_path = await _capture_page_debug(run_id, page, f"{return_type.lower()}_card_action_not_ready_{quarter_key}_{month_label}_attempt_{attempt}")
        raise RuntimeError(f"{return_type} card action not ready after SEARCH. Debug saved: {debug_path}")

    _update_automation_run(run_id, status="fetching", progress=progress, message=f"Opening {return_type}...")
    _update_automation_run(run_id, message=f"Clicking {return_type} DOWNLOAD button...")
    view_page, popup_page = await _open_return_card_view(run_id, page, return_type, _return_type_labels(return_type), prefer_download=True)
    if view_page is None:
        _update_automation_run(run_id, message=f"{return_type} DOWNLOAD button not found. Trying {return_type} card View...")
        view_page, popup_page = await _open_return_card_view(
            run_id,
            page,
            return_type,
            _return_type_labels(return_type),
            prefer_download=False,
        )
    if view_page is None:
        raise RuntimeError("VIEW Button Not Found")

    if popup_page is not None:
        _update_automation_run(run_id, message=f"{return_type} Download page opened in new tab.")

    try:
        _update_automation_run(run_id, status="downloading", progress=progress, message=f"Downloading {return_type} JSON and Excel for {month_label}...")
        await _download_gstr2_files_for_month(
            run_id,
            view_page,
            payload,
            month=month_label,
            return_type=return_type,
        )
        _update_automation_run(run_id, message=f"{month_label} {return_type} Download Completed.")
        return "downloaded"
    finally:
        if popup_page is not None:
            try:
                await popup_page.close()
            except Exception:
                pass
            _update_automation_run(run_id, message="Child Tab Closed Successfully...")
        else:
            await _return_from_gstr_download_page_to_returns_dashboard(run_id, page)
        try:
            await page.bring_to_front()
        except Exception:
            pass


async def _process_gstr2_dashboard_downloads(
    run_id: str,
    page,
    payload: GstAutomationFetchRequest,
    *,
    return_type: Literal["GSTR2A", "GSTR2B"],
) -> None:
    months = _resolve_months_for_fetch(payload)
    total_months = max(len(months), 1)
    max_attempts = 3

    _set_automation_tracker(run_id, current_quarter="", current_month="", current_return_type=return_type)
    _update_automation_run(run_id, message="Reading Financial Year from GSTPORTAL...")
    _update_automation_run(run_id, message=f"Selected Financial Year: {_portal_financial_year_label(payload.financial_year)}")
    _update_automation_run(run_id, message="Reading Selected Quarters / Months...")
    _update_automation_run(run_id, message=f"Selected Months: {', '.join(months)}")
    _update_automation_run(run_id, message=f"Selected Months Count: {len(months)}")
    _update_automation_run(run_id, message=f"Selected GST Return Types: {return_type}")

    last_announced_quarter = ""
    for index, month_label in enumerate(months, start=1):
        if await _session_expired_on_page(page):
            raise RuntimeError("GST Session Expired")

        quarter_key = _quarter_for_month(month_label)
        quarter_labels = _quarter_labels_for_key(quarter_key)
        if quarter_key != last_announced_quarter:
            _update_automation_run(run_id, message=f"Processing {quarter_labels[0]}...")
            last_announced_quarter = quarter_key
        progress = 68 + int((index / max(total_months, 1)) * 28)
        _set_automation_tracker(run_id, current_quarter=quarter_key, current_month=month_label, current_return_type=return_type)
        _update_automation_run(run_id, status="selecting", progress=progress, message=f"Processing Month: {month_label}...")

        downloaded = False
        last_message = "Download Failed"
        last_status = "failed"
        for attempt in range(1, max_attempts + 1):
            try:
                await _process_one_gstr2_dashboard_month_attempt(
                    run_id,
                    page,
                    payload,
                    return_type=return_type,
                    quarter_key=quarter_key,
                    quarter_labels=quarter_labels,
                    month_label=month_label,
                    progress=progress,
                    attempt=attempt,
                    max_attempts=max_attempts,
                )
                downloaded = True
                last_status = "downloaded"
                last_message = "Download Completed"
                break
            except Exception as exc:
                message = (str(exc) or exc.__class__.__name__).strip() or "Download Failed"
                if "session expired" in message.lower():
                    raise RuntimeError("GST Session Expired") from exc
                last_message = message
                last_status = "missing" if "not available" in message.lower() or "not found" in message.lower() else "failed"
                _update_automation_run(run_id, message=f"Attempt {attempt}/{max_attempts} failed for {month_label}: {message}")
                await _close_gst_child_tabs_for_parent(run_id, page)
                try:
                    await page.bring_to_front()
                except Exception:
                    pass
                if attempt < max_attempts:
                    _update_automation_run(run_id, message=f"Retrying {month_label} {return_type} download...")
                    await asyncio.sleep(2.5)
                    continue
                break

        if not downloaded:
            for file_format in ("JSON", "Excel"):
                _append_download_record(
                    run_id,
                    quarter=quarter_key,
                    month=month_label,
                    return_type=return_type,
                    file_format=file_format,
                    status=last_status,
                    message=last_message,
                )
            _update_automation_run(run_id, message=f"{last_message}: {month_label}")

        await _activate_dashboard_parent_tab(run_id, page)
        _update_automation_run(run_id, message="Moving To Next Month...")

    _set_automation_tracker(run_id, current_quarter="", current_month="", current_return_type="")


async def _return_from_gstr_download_page_to_returns_dashboard(run_id: str, page) -> None:
    try:
        current_url = (page.url or "").lower()
    except Exception:
        current_url = ""
    if not (
        "gstr2b" in current_url
        or "returns/auth/gstr/offlinedownload" in current_url
        or "returns/auth/gstr" in current_url
    ):
        return

    _update_automation_run(run_id, message="Returning from GSTR download page to Returns Dashboard...")
    clicked_back = await _click_first(
        page,
        [
            "button:visible:has-text('BACK')",
            "a:visible:has-text('BACK')",
            "button:visible:has-text('Back')",
            "a:visible:has-text('Back')",
            "input[type='button'][value*='BACK' i]:visible",
            "input[type='submit'][value*='BACK' i]:visible",
        ],
        timeout=4000,
    )
    if clicked_back:
        try:
            await page.wait_for_load_state("domcontentloaded", timeout=8000)
        except Exception:
            pass
        try:
            await page.wait_for_load_state("networkidle", timeout=8000)
        except Exception:
            pass
        await asyncio.sleep(1.0)
        try:
            if "returns/auth/dashboard" in (page.url or "").lower():
                _update_automation_run(run_id, message="Returns Dashboard restored.")
                return
        except Exception:
            pass

    try:
        await page.keyboard.press("Escape")
    except Exception:
        pass
    opened = await _open_returns_dashboard_from_dashboard_menu(run_id, page)
    if opened:
        _update_automation_run(run_id, message="Returns Dashboard restored.")
    else:
        _update_automation_run(run_id, message="Returns Dashboard could not be restored from current GSTR page; next retry will reopen fresh session.")


async def _return_to_gst_home_for_next_month(run_id: str, page):
    active_page = page
    try:
        if getattr(active_page, "is_closed", lambda: False)():
            pages = [item for item in active_page.context.pages if not item.is_closed()]
            active_page = pages[0] if pages else active_page
    except Exception:
        pass

    _update_automation_run(run_id, message="Keeping current authenticated GST tab for next month...")
    try:
        await active_page.wait_for_load_state("domcontentloaded", timeout=8000)
    except Exception:
        pass
    try:
        await active_page.wait_for_load_state("networkidle", timeout=8000)
    except Exception:
        pass
    await asyncio.sleep(1.5)
    if await _login_form_visible(active_page, timeout=800):
        raise RuntimeError("GST Session Expired")
    try:
        await active_page.bring_to_front()
    except Exception:
        pass
    _update_automation_run(run_id, message="GST Session Active...")
    return active_page


async def _close_gst_child_tabs_for_parent(run_id: str, page) -> None:
    try:
        pages = list(page.context.pages)
    except Exception:
        return
    for candidate in pages:
        if candidate is page:
            continue
        try:
            if candidate.is_closed():
                continue
        except Exception:
            continue
        try:
            await candidate.close()
            _update_automation_run(run_id, message="Child Tab Closed Successfully...")
        except Exception:
            pass


async def _activate_dashboard_parent_tab(run_id: str, page):
    await _close_gst_child_tabs_for_parent(run_id, page)
    try:
        await page.bring_to_front()
    except Exception:
        pass
    if await _session_expired_on_page(page):
        raise RuntimeError("GST Session Expired")

    _update_automation_run(run_id, message="Returning To Dashboard Parent Tab...")
    clicked_dashboard = await _click_first(
        page,
        [
            "a:visible:has-text('Dashboard')",
            "button:visible:has-text('Dashboard')",
            "a:visible:has-text('DASHBOARD')",
            "button:visible:has-text('DASHBOARD')",
        ],
        timeout=3000,
    )
    if not clicked_dashboard:
        clicked_dashboard = await _click_visible_control_by_text_dom(
            page,
            ["Dashboard", "DASHBOARD"],
            exact=True,
        )
    if clicked_dashboard:
        try:
            await page.wait_for_load_state("domcontentloaded", timeout=12000)
        except Exception:
            pass
        try:
            await page.wait_for_load_state("networkidle", timeout=12000)
        except Exception:
            pass
    await asyncio.sleep(3.0)
    if await _session_expired_on_page(page):
        raise RuntimeError("GST Session Expired")
    _update_automation_run(run_id, message="Dashboard Session Active...")
    return page


async def _process_one_gstr3b_month_fresh_attempt(
    run_id: str,
    page,
    payload: GstAutomationFetchRequest,
    *,
    month_label: str,
    return_type: str,
    progress: int,
    attempt: int,
    max_attempts: int,
) -> Literal["downloaded", "missing"]:
    _update_automation_run(run_id, message=f"Opening Fresh GST Return Session... Attempt {attempt}/{max_attempts}")
    page = await _activate_dashboard_parent_tab(run_id, page)

    _update_automation_run(run_id, message="Reopening View Filed Returns...")
    await _open_view_filed_forms(run_id, page, force_menu=True)
    try:
        await page.wait_for_load_state("domcontentloaded", timeout=12000)
    except Exception:
        pass
    try:
        await page.wait_for_load_state("networkidle", timeout=12000)
    except Exception:
        pass
    if await _session_expired_on_page(page):
        raise RuntimeError("GST Session Expired")

    _update_automation_run(run_id, message="View Filed Returns page opened. Auto-filling details...")
    selected_fy, filing_selected, selected_month, selected_return_type = await _set_view_filed_forms_filters_for_month(
        run_id,
        page,
        payload,
        month_label=month_label,
        return_type=return_type,
    )

    _update_automation_run(run_id, message=f"Processing Month: {month_label}")
    _update_automation_run(run_id, message=f"Expected Selected Month: {month_label}")
    _update_automation_run(run_id, message=f"Actual Dropdown Selected Month: {selected_month or 'Select'}")
    _update_automation_run(run_id, message=f"Financial Year: {selected_fy or 'Select'}")
    _update_automation_run(run_id, message=f"GSTR Type: {selected_return_type or 'Select'}")

    if not selected_fy:
        raise RuntimeError(f"Financial Year not selected for {payload.financial_year}")
    if not filing_selected:
        raise RuntimeError("Return Filing Period Monthly not selected")
    if not selected_month:
        debug_path = await _capture_page_debug(run_id, page, f"month_selection_failed_{month_label}_attempt_{attempt}")
        raise RuntimeError(f"Month selection failed for {month_label}. Debug saved: {debug_path}")
    if not selected_return_type:
        raise RuntimeError(f"Return Type {return_type} not selected")

    _update_automation_run(run_id, status="fetching", progress=progress, message="Clicking SEARCH...")
    clicked_search = await _click_search_on_view_filed_forms(page)
    if not clicked_search:
        debug_path = await _capture_page_debug(run_id, page, f"search_click_failed_{month_label}_attempt_{attempt}")
        raise RuntimeError(f"SEARCH Failed. Debug saved: {debug_path}")

    results_state = await _wait_for_efiled_results(run_id, page, month=month_label, return_type=return_type, timeout_ms=30000)
    if results_state == "empty":
        raise RuntimeError("Return Not Available")
    if results_state == "timeout":
        raise RuntimeError("SEARCH Failed")

    gstr_page = page
    try:
        open_message = "Opening GSTR1 Session..." if return_type == "GSTR1" else f"Opening {return_type} Form..."
        _update_automation_run(run_id, status="fetching", progress=progress, message=open_message)
        gstr_page = await _open_return_form_from_results(run_id, page, month=month_label, return_type=return_type)
        _update_automation_run(run_id, status="downloading", progress=progress, message=f"Downloading {month_label} {return_type}...")
        await _download_return_files_for_month(
            run_id,
            gstr_page,
            payload,
            month=month_label,
            return_type=return_type,
        )
        _update_automation_run(run_id, message=f"{month_label} {return_type} Download Completed...")
        return "downloaded"
    finally:
        if gstr_page is not page:
            if return_type == "GSTR1":
                _update_automation_run(run_id, message="Closing GSTR1 Tab...")
            try:
                await gstr_page.close()
            except Exception:
                pass
            _update_automation_run(run_id, message="Child Tab Closed Successfully...")
        elif return_type == "GSTR1":
            _update_automation_run(run_id, message="Leaving GSTR1 page and returning to Dashboard...")
            try:
                page = await _activate_dashboard_parent_tab(run_id, page)
            except Exception:
                pass
        try:
            await page.bring_to_front()
        except Exception:
            pass


async def _process_view_filed_gstr3b_monthly_fresh(run_id: str, page, payload: GstAutomationFetchRequest) -> None:
    months = _resolve_months_for_fetch(payload)
    selected_return_types = _resolve_fetch_return_types(payload)
    total_months = max(len(months), 1)
    max_attempts = 3

    _set_automation_tracker(run_id, current_quarter="", current_month="", current_return_type="")
    _update_automation_run(run_id, message="Reading Financial Year from GSTPORTAL...")
    _update_automation_run(run_id, message=f"GSTPORTAL Financial Year: {_portal_financial_year_label(payload.financial_year)}")
    _update_automation_run(run_id, message="Reading Selected Months...")
    _update_automation_run(run_id, message=f"Selected Months: {', '.join(months)}")
    _update_automation_run(run_id, message=f"Selected Months Count: {len(months)}")
    for selected_month_name in months:
        _update_automation_run(run_id, message=f"* {selected_month_name}")
    _update_automation_run(run_id, message="Reading Selected GSTR Type...")
    _update_automation_run(run_id, message=f"Selected GST Return Types: {', '.join(selected_return_types)}")

    for index, month_label in enumerate(months, start=1):
        if await _session_expired_on_page(page):
            raise RuntimeError("GST Session Expired")
        quarter = _quarter_for_month(month_label)
        progress = 72 + int((index / max(total_months, 1)) * 22)
        _set_automation_tracker(run_id, current_quarter=quarter, current_month=month_label, current_return_type="")
        _update_automation_run(run_id, status="selecting", progress=progress, message=f"Processing Selected Month: {month_label}...")

        for return_type in selected_return_types:
            _set_automation_tracker(run_id, current_return_type=return_type)
            _update_automation_run(run_id, message=f"Current Financial Year: {_portal_financial_year_label(payload.financial_year)}")
            _update_automation_run(run_id, message=f"Current Processing Month: {month_label}")
            _update_automation_run(run_id, message=f"Current GSTR Type: {return_type}")

            last_message = "Download Failed"
            last_status = "failed"
            downloaded = False
            for attempt in range(1, max_attempts + 1):
                try:
                    result = await _process_one_gstr3b_month_fresh_attempt(
                        run_id,
                        page,
                        payload,
                        month_label=month_label,
                        return_type=return_type,
                        progress=progress,
                        attempt=attempt,
                        max_attempts=max_attempts,
                    )
                    if result == "downloaded":
                        downloaded = True
                        break
                except Exception as exc:
                    message = (str(exc) or exc.__class__.__name__).strip() or "Download Failed"
                    if "session expired" in message.lower() or "session" in message.lower() and "expired" in message.lower():
                        raise RuntimeError("GST Session Expired") from exc
                    last_message = message
                    last_status = "missing" if message == "Return Not Available" else "failed"
                    _update_automation_run(run_id, message=f"Attempt {attempt}/{max_attempts} failed for {month_label}: {message}")
                    await _close_gst_child_tabs_for_parent(run_id, page)
                    try:
                        await page.bring_to_front()
                    except Exception:
                        pass
                    if attempt < max_attempts:
                        _update_automation_run(run_id, message=f"Retrying fresh View Filed Returns session for {month_label}...")
                        await asyncio.sleep(3.0)
                        continue
                    break

            if not downloaded:
                _append_download_record(
                    run_id,
                    quarter=quarter,
                    month=month_label,
                    return_type=return_type,
                    file_format=DOWNLOAD_FORMATS.get(return_type, ("PDF",))[0],
                    status=last_status,
                    message=last_message,
                )
                _update_automation_run(run_id, message=f"{last_message}: {month_label}")

            await _activate_dashboard_parent_tab(run_id, page)
            _update_automation_run(run_id, message="Moving To Next Month...")

    _set_automation_tracker(run_id, current_quarter="", current_month="", current_return_type="")


async def _process_view_filed_gstr3b_monthly(run_id: str, page, payload: GstAutomationFetchRequest) -> None:
    months = _resolve_months_for_fetch(payload)
    selected_return_types = _resolve_fetch_return_types(payload)
    total_months = max(len(months), 1)
    strict_mode = payload.process_mode == "single_period"
    _set_automation_tracker(run_id, current_quarter="", current_month="", current_return_type="")
    _update_automation_run(run_id, message="Reading Financial Year from GSTPORTAL...")
    _update_automation_run(run_id, message=f"GSTPORTAL Financial Year: {_portal_financial_year_label(payload.financial_year)}")
    _update_automation_run(run_id, message="Reading Selected Months...")
    _update_automation_run(run_id, message=f"Selected Months: {', '.join(months)}")
    _update_automation_run(run_id, message=f"Selected Months Count: {len(months)}")
    for selected_month_name in months:
        _update_automation_run(run_id, message=f"* {selected_month_name}")
    _update_automation_run(run_id, message="Reading Selected GSTR Type...")
    _update_automation_run(run_id, message=f"Selected GST Return Types: {', '.join(selected_return_types)}")

    for index, month_label in enumerate(months, start=1):
        if await _session_expired_on_page(page):
            raise RuntimeError("GST Session Expired")

        quarter = _quarter_for_month(month_label)
        progress = 72 + int((index / max(total_months, 1)) * 22)
        _set_automation_tracker(run_id, current_quarter=quarter, current_month=month_label, current_return_type="")
        _update_automation_run(run_id, status="selecting", progress=progress, message=f"Processing Selected Month: {month_label}...")

        for return_type in selected_return_types:
            _set_automation_tracker(run_id, current_return_type=return_type)
            _update_automation_run(run_id, message=f"Current Financial Year: {_portal_financial_year_label(payload.financial_year)}")
            _update_automation_run(run_id, message=f"Current Processing Month: {month_label}")
            _update_automation_run(run_id, message=f"Current GSTR Type: {return_type}")
            _update_automation_run(run_id, message="Returning To Dashboard Parent Tab...")
            _update_automation_run(run_id, message="Reopening View Filed Returns...")
            await _open_view_filed_forms(run_id, page, force_menu=True)
            try:
                await page.wait_for_load_state("networkidle", timeout=12000)
            except Exception:
                pass
            if await _session_expired_on_page(page):
                raise RuntimeError("GST Session Expired")

            _update_automation_run(run_id, message="View Filed Returns page opened. Auto-filling details...")
            selected_fy, filing_selected, selected_month, selected_return_type = await _set_view_filed_forms_filters_for_month(
                run_id,
                page,
                payload,
                month_label=month_label,
                return_type=return_type,
            )

            if not selected_fy:
                _update_automation_run(
                    run_id,
                    message=f"Financial Year not matched for {payload.financial_year}. Continuing with current portal selection.",
                )
            else:
                _update_automation_run(run_id, message=f"Financial Year selected: {selected_fy}")

            if not filing_selected:
                message = "Return Filing Period Monthly not selected"
                _append_download_record(
                    run_id,
                    quarter=quarter,
                    month=month_label,
                    return_type=return_type,
                    file_format=DOWNLOAD_FORMATS.get(return_type, ("PDF",))[0],
                    status="failed",
                    message=message,
                )
                _update_automation_run(run_id, message=f"{message}: {month_label}")
                if strict_mode:
                    raise RuntimeError(message)
                continue
            if not selected_return_type:
                message = f"Return Type {return_type} not selected"
                _append_download_record(
                    run_id,
                    quarter=quarter,
                    month=month_label,
                    return_type=return_type,
                    file_format=DOWNLOAD_FORMATS.get(return_type, ("PDF",))[0],
                    status="failed",
                    message=message,
                )
                _update_automation_run(run_id, message=f"{message}: {month_label}")
                if strict_mode:
                    raise RuntimeError(message)
                continue
            if not selected_month:
                debug_path = await _capture_page_debug(run_id, page, f"month_selection_failed_{month_label}")
                message = f"Month selection failed for {month_label}. Debug saved: {debug_path}"
                _append_download_record(
                    run_id,
                    quarter=quarter,
                    month=month_label,
                    return_type=return_type,
                    file_format=DOWNLOAD_FORMATS.get(return_type, ("PDF",))[0],
                    status="failed",
                    message=message,
                )
                _update_automation_run(run_id, message=message)
                if strict_mode:
                    raise RuntimeError(message)
                continue

            if return_type != "GSTR3B":
                message = f"{return_type} download is not available in this GSTR3B PDF flow."
                for file_format in DOWNLOAD_FORMATS.get(return_type, ("PDF",)):
                    _append_download_record(
                        run_id,
                        quarter=quarter,
                        month=month_label,
                        return_type=return_type,
                        file_format=file_format,
                        status="failed",
                        message=message,
                    )
                _update_automation_run(run_id, message=message)
                if strict_mode:
                    raise RuntimeError(message)
                continue

            _update_automation_run(run_id, status="fetching", progress=progress, message="Clicking SEARCH...")
            clicked_search = await _click_search_on_view_filed_forms(page)
            if not clicked_search:
                message = "SEARCH Failed"
                _append_download_record(
                    run_id,
                    quarter=quarter,
                    month=month_label,
                    return_type="GSTR3B",
                    file_format="PDF",
                    status="failed",
                    message=message,
                )
                _update_automation_run(run_id, message=f"{message}: {month_label}")
                if strict_mode:
                    raise RuntimeError(message)
                continue

            results_state = await _wait_for_efiled_results(run_id, page, month=month_label, timeout_ms=30000)
            if results_state == "empty":
                message = "Return Not Available"
                _append_download_record(
                    run_id,
                    quarter=quarter,
                    month=month_label,
                    return_type="GSTR3B",
                    file_format="PDF",
                    status="missing",
                    message=message,
                )
                _update_automation_run(run_id, message=f"{message}: GSTR3B ({month_label})")
                if strict_mode:
                    raise RuntimeError(message)
                continue
            if results_state == "timeout":
                message = "SEARCH Failed"
                _append_download_record(
                    run_id,
                    quarter=quarter,
                    month=month_label,
                    return_type="GSTR3B",
                    file_format="PDF",
                    status="failed",
                    message=message,
                )
                _update_automation_run(run_id, message=f"{message}: {month_label}")
                if strict_mode:
                    raise RuntimeError(message)
                continue

            _update_automation_run(run_id, status="fetching", progress=progress, message="Opening GSTR3B Form...")
            try:
                gstr_page = await _open_gstr3b_form_from_results(run_id, page, month=month_label)
            except Exception as exc:
                message = (str(exc) or "Return Not Available").strip()
                if "session" in message.lower():
                    raise
                lowered = message.lower()
                if "view button" in lowered:
                    message = "VIEW Button Not Found"
                elif "not found" in lowered:
                    message = "Return Not Available"
                status = "missing" if message == "Return Not Available" else "failed"
                _append_download_record(
                    run_id,
                    quarter=quarter,
                    month=month_label,
                    return_type="GSTR3B",
                    file_format="PDF",
                    status=status,
                    message=message,
                )
                _update_automation_run(run_id, message=message)
                if strict_mode:
                    raise RuntimeError(message)
                continue

            _update_automation_run(run_id, status="downloading", progress=progress, message=f"Downloading {month_label} GSTR3B...")
            try:
                await _download_gstr3b_pdf_for_month(
                    run_id,
                    gstr_page,
                    payload,
                    month=month_label,
                )
                _update_automation_run(run_id, message=f"{month_label} Download Completed...")
            except Exception as exc:
                message = (str(exc) or "File Download Failed").strip()
                lowered = message.lower()
                if "download button" in lowered:
                    message = "Download Button Not Found"
                elif "file download failed" not in lowered:
                    message = "File Download Failed"
                status = "failed"
                _append_download_record(
                    run_id,
                    quarter=quarter,
                    month=month_label,
                    return_type="GSTR3B",
                    file_format="PDF",
                    status=status,
                    message=message,
                )
                _update_automation_run(run_id, message=message)
                if strict_mode:
                    raise RuntimeError(message)
            finally:
                if gstr_page is not page:
                    try:
                        await gstr_page.close()
                    except Exception:
                        pass
                    _update_automation_run(run_id, message="Child Tab Closed Successfully...")
                try:
                    await page.bring_to_front()
                except Exception:
                    pass
                page = await _return_to_gst_home_for_next_month(run_id, page)
                _update_automation_run(run_id, message="Moving To Next Month...")

    _set_automation_tracker(run_id, current_quarter="", current_month="", current_return_type="")


async def _open_returns_dashboard(run_id: str, page) -> None:
    # Legacy entrypoint retained for backward compatibility. Force the new
    # Services -> Returns -> View Filed Returns route instead of dashboard flow.
    _update_automation_run(
        run_id,
        status="navigating",
        progress=55,
        message="Legacy dashboard workflow disabled. Opening View Filed Returns...",
    )
    await _open_view_filed_forms(run_id, page)


async def _apply_returns_dashboard_filters(run_id: str, page, payload: GstAutomationFetchRequest) -> None:
    # Dashboard filters are no longer used in active flow.
    _update_automation_run(run_id, message="Legacy dashboard filter workflow disabled.")


async def _download_format_with_retry(
    run_id: str,
    page,
    payload: GstAutomationFetchRequest,
    *,
    quarter: str,
    month: str,
    return_type: str,
    return_labels: list[str],
    file_format: str,
    max_retries: int = 3,
) -> None:
    download_dir = _download_dir(payload, quarter, month, return_type)
    download_dir.mkdir(parents=True, exist_ok=True)
    format_suffix = _file_extension_for_format(file_format)
    candidate_patterns = [f"*_{file_format}*"]
    if file_format.strip().upper() == "EXCEL":
        candidate_patterns.extend(["*.xlsx", "*.xls"])
    elif file_format.strip().upper() == "JSON":
        candidate_patterns.append("*.json")
    else:
        candidate_patterns.append("*.pdf")
    existing_files: list[Path] = []
    for candidate in candidate_patterns:
        for existing in sorted(download_dir.glob(candidate)):
            if existing not in existing_files:
                existing_files.append(existing)
    if existing_files:
        existing = existing_files[-1]
        _append_download_record(
            run_id,
            quarter=quarter,
            month=month,
            return_type=return_type,
            file_format=file_format,
            status="skipped",
            file_path=str(existing),
            file_name=existing.name,
            message="Skipped duplicate file.",
        )
        _update_automation_run(run_id, message=f"Skipped duplicate: {existing.name}")
        return

    _update_automation_run(run_id, status="downloading", progress=84, message="Clicking Download...")
    format_tokens = _download_format_selector_tokens(file_format)
    selectors: list[str] = []
    # Prioritize download controls inside the selected GST return card.
    for label in return_labels:
        escaped_label = _escape_selector_text(label)
        for token in format_tokens:
            escaped_token = _escape_selector_text(token)
            selectors.extend(
                [
                    f"tr:has-text(\"{escaped_label}\") a:visible:has-text(\"{escaped_token}\")",
                    f"tr:has-text(\"{escaped_label}\") button:visible:has-text(\"{escaped_token}\")",
                    f"tr:has-text(\"{escaped_label}\") li:visible:has-text(\"{escaped_token}\")",
                    f"tr:has-text(\"{escaped_label}\") div[role='menuitem']:visible:has-text(\"{escaped_token}\")",
                    f"tr:has-text(\"{escaped_label}\") div[role='option']:visible:has-text(\"{escaped_token}\")",
                    f"tr:has-text(\"{escaped_label}\") input[type='button'][value*='{escaped_token}' i]",
                    f"tr:has-text(\"{escaped_label}\") input[type='submit'][value*='{escaped_token}' i]",
                    f"div:has-text(\"{escaped_label}\") a:visible:has-text(\"{escaped_token}\")",
                    f"div:has-text(\"{escaped_label}\") button:visible:has-text(\"{escaped_token}\")",
                    f"div:has-text(\"{escaped_label}\") li:visible:has-text(\"{escaped_token}\")",
                    f"div:has-text(\"{escaped_label}\") div[role='menuitem']:visible:has-text(\"{escaped_token}\")",
                    f"div:has-text(\"{escaped_label}\") div[role='option']:visible:has-text(\"{escaped_token}\")",
                    f"div:has-text(\"{escaped_label}\") input[type='button'][value*='{escaped_token}' i]",
                    f"div:has-text(\"{escaped_label}\") input[type='submit'][value*='{escaped_token}' i]",
                ]
            )
        selectors.extend(
            [
                f"tr:has-text(\"{escaped_label}\") button:visible:has-text('Download')",
                f"tr:has-text(\"{escaped_label}\") button:visible:has-text('DOWNLOAD')",
                f"tr:has-text(\"{escaped_label}\") a:visible:has-text('Download')",
                f"tr:has-text(\"{escaped_label}\") a:visible:has-text('DOWNLOAD')",
                f"div:has-text(\"{escaped_label}\") button:visible:has-text('Download')",
                f"div:has-text(\"{escaped_label}\") button:visible:has-text('DOWNLOAD')",
                f"div:has-text(\"{escaped_label}\") a:visible:has-text('Download')",
                f"div:has-text(\"{escaped_label}\") a:visible:has-text('DOWNLOAD')",
            ]
        )
    for token in format_tokens:
        escaped_token = _escape_selector_text(token)
        escaped_regex = re.escape(token)
        selectors.extend(
            [
                f"a[download]:visible:has-text('{token}')",
                f"button[download]:visible:has-text('{token}')",
                f"li:visible:has-text('{token}')",
                f"div[role='menuitem']:visible:has-text('{token}')",
                f"div[role='option']:visible:has-text('{token}')",
                f"a:visible:has-text('{token}')",
                f"button:visible:has-text('{token}')",
                f"input[type='button'][value*='{escaped_token}' i]",
                f"input[type='submit'][value*='{escaped_token}' i]",
                f"text=/(download|generate|export).+{escaped_regex}/i",
                f"text=/{escaped_regex}/i",
            ]
        )
    selectors.extend(
        [
            "button:visible:has-text('Download')",
            "button:visible:has-text('DOWNLOAD')",
            "a:visible:has-text('Download')",
            "a:visible:has-text('DOWNLOAD')",
            "input[type='button'][value*='Download' i]",
            "input[type='submit'][value*='Download' i]",
        ]
    )
    deduped_selectors: list[str] = []
    for selector in selectors:
        if selector not in deduped_selectors:
            deduped_selectors.append(selector)

    last_failure = "File not downloaded"
    for attempt in range(1, max_retries + 1):
        if await _session_expired_on_page(page):
            raise RuntimeError("Session Expired")
        await _click_card_action_dom(page, return_labels, ["download", "downloads", "generate", "export"])
        _update_automation_run(
            run_id,
            status="downloading",
            progress=85,
            message=f"Downloading {return_type} {file_format.upper()}...",
        )

        downloaded = None
        popup_page = None
        for selector in deduped_selectors:
            download, temp_popup, reason = await _attempt_download_from_selector(
                page,
                selector,
                file_format,
                timeout=30000,
            )
            if reason:
                last_failure = reason
            if download:
                downloaded = download
                popup_page = temp_popup
                break

        if downloaded:
            suggested = downloaded.suggested_filename or f"{return_type}_{file_format}{format_suffix}"
            suffix = Path(suggested).suffix or format_suffix
            target = download_dir / f"{return_type}_{_format_financial_year(payload.financial_year)}_{file_format}{suffix}"
            counter = 1
            while target.exists():
                target = download_dir / f"{return_type}_{_format_financial_year(payload.financial_year)}_{file_format}_{counter}{suffix}"
                counter += 1
            try:
                await downloaded.save_as(str(target))
            except Exception:
                last_failure = "File generation failed"
                if popup_page and popup_page is not page:
                    try:
                        await popup_page.close()
                    except Exception:
                        pass
                await asyncio.sleep(1)
                continue

            file_saved = await _wait_for_saved_file(target, timeout_ms=20000)
            if file_saved:
                _update_automation_run(run_id, message="File Saved Successfully...")
                _append_download_record(
                    run_id,
                    quarter=quarter,
                    month=month,
                    return_type=return_type,
                    file_format=file_format,
                    status="downloaded",
                    file_path=str(target),
                    file_name=target.name,
                    message="Download completed.",
                )
                _update_automation_run(run_id, message="Updating GSTPORTAL Returns Page...")
                _update_automation_run(run_id, message="Download Completed...")
                if popup_page and popup_page is not page:
                    try:
                        await popup_page.close()
                    except Exception:
                        pass
                return

            last_failure = "File not downloaded"
            if popup_page and popup_page is not page:
                try:
                    await popup_page.close()
                except Exception:
                    pass
            try:
                if target.exists():
                    target.unlink()
            except Exception:
                pass

        _update_automation_run(
            run_id,
            message=f"Retry {attempt}/{max_retries} failed for {return_type} {file_format}: {last_failure}",
        )
        await asyncio.sleep(1)

    _append_download_record(
        run_id,
        quarter=quarter,
        month=month,
        return_type=return_type,
        file_format=file_format,
        status="failed",
        message=last_failure,
    )
    _update_automation_run(run_id, message=f"File Download Failed: {return_type} {file_format} ({quarter}/{month}) - {last_failure}")


async def _download_matching_files(
    run_id: str,
    page,
    payload: GstAutomationFetchRequest,
    *,
    quarter: str,
    month: str,
    return_type: str,
) -> None:
    formats = DOWNLOAD_FORMATS[return_type]
    _set_automation_tracker(run_id, current_return_type=return_type)
    _update_automation_run(run_id, status="fetching", progress=80, message=f"Opening {return_type} Card...")

    return_labels = _return_type_labels(return_type)
    if await _is_offline_download_page(page):
        view_page = page
        popup_page = None
        _update_automation_run(run_id, message="Offline download page opened. Clicking Download...")
        detected_type = await _detect_return_type_on_page(page)
        if detected_type and detected_type != return_type:
            _update_automation_run(
                run_id,
                message=f"Offline page has {detected_type}; skipping {return_type} for {quarter}/{month}.",
            )
            for file_format in formats:
                _append_download_record(
                    run_id,
                    quarter=quarter,
                    month=month,
                    return_type=return_type,
                    file_format=file_format,
                    status="missing",
                    message=f"{return_type} not available on offline page.",
                )
            return
    else:
        prefer_download = return_type == "GSTR3B"
        if prefer_download:
            _update_automation_run(run_id, message="GSTR3B shown after Search. Clicking Download in GSTR3B card...")
        view_page, popup_page = await _open_return_card_view(
            run_id,
            page,
            return_type,
            return_labels,
            prefer_download=prefer_download,
        )
        if view_page is None:
            _update_automation_run(run_id, message=f"No Return Filed / tile unavailable for {return_type} ({quarter}/{month}).")
            for file_format in formats:
                _append_download_record(
                    run_id,
                    quarter=quarter,
                    month=month,
                    return_type=return_type,
                    file_format=file_format,
                    status="missing",
                    message="No Return Filed",
                )
            return

    if popup_page is not None:
        _update_automation_run(run_id, message=f"{return_type} View opened in new tab.")

    try:
        await view_page.wait_for_load_state("networkidle", timeout=9000)
    except Exception:
        pass
    if await _is_offline_download_page(view_page):
        await _wait_for_any_visible(
            view_page,
            [
                "button:visible:has-text('Download')",
                "button:visible:has-text('DOWNLOAD')",
                "a:visible:has-text('Download')",
                "a:visible:has-text('DOWNLOAD')",
                "input[type='button'][value*='Download' i]",
                "input[type='submit'][value*='Download' i]",
            ],
            timeout=7000,
        )
    if await _session_expired_on_page(view_page):
        raise RuntimeError("Session Expired")
    if await _has_visible_text(
        view_page,
        [
            "no return filed",
            "empty return",
            "no records found",
            "no data found",
            "return not filed",
        ],
        timeout=1200,
    ):
        _update_automation_run(run_id, message=f"Empty return: {return_type} ({quarter}/{month})")
        for file_format in formats:
            _append_download_record(
                run_id,
                quarter=quarter,
                month=month,
                return_type=return_type,
                file_format=file_format,
                status="missing",
                message="Empty return",
            )
        if popup_page is not None:
            try:
                await popup_page.close()
            except Exception:
                pass
        return

    for file_format in formats:
        await _download_format_with_retry(
            run_id,
            view_page,
            payload,
            quarter=quarter,
            month=month,
            return_type=return_type,
            return_labels=return_labels,
            file_format=file_format,
            max_retries=3,
        )

    if popup_page is not None:
        try:
            await popup_page.close()
        except Exception:
            pass
    else:
        await _click_first(
            page,
            [
                "button:visible:has-text('Back')",
                "button:visible:has-text('BACK')",
                "a:visible:has-text('Back')",
                "a:visible:has-text('BACK')",
                "button:visible:has-text('Return')",
                "a:visible:has-text('Return')",
                "button:visible:has-text('Dashboard')",
                "a:visible:has-text('Dashboard')",
            ],
            timeout=2500,
        )
        try:
            await page.wait_for_load_state("networkidle", timeout=6000)
        except Exception:
            pass


def _append_missing_return_records(
    run_id: str,
    *,
    quarter: str,
    month: str,
    return_type: str,
    message: str,
) -> None:
    for file_format in DOWNLOAD_FORMATS[return_type]:
        _append_download_record(
            run_id,
            quarter=quarter,
            month=month,
            return_type=return_type,
            file_format=file_format,
            status="missing",
            message=message,
        )


def _resolve_return_types_for_period(
    selected_return_types: list[str],
    requested_return_type: str,
    available_types: list[str],
) -> tuple[list[str], list[str]]:
    ordered_available = [item for item in ("GSTR1", "GSTR2B", "GSTR3B") if item in available_types]
    if requested_return_type == "ALL":
        if ordered_available:
            return ordered_available, []
        return selected_return_types, []

    requested = selected_return_types[0]
    if ordered_available and requested not in ordered_available:
        return [], [requested]
    return [requested], []


async def _prepare_month_cycle_filters(
    run_id: str,
    page,
    payload: GstAutomationFetchRequest,
    *,
    quarter_key: str,
    quarter_labels: tuple[str, ...],
) -> bool:
    _update_automation_run(run_id, message="Selecting Financial Year...")
    portal_fy = _portal_financial_year_label(payload.financial_year)
    fy_labels = _financial_year_label_candidates(portal_fy) + _financial_year_label_candidates(payload.financial_year)
    selected_fy = None
    actual_fy = None
    for fy_attempt in range(1, 4):
        selected_fy = await _select_financial_year_from_dashboard(page, fy_labels, timeout=5000)
        await asyncio.sleep(0.9)
        actual_fy = await _read_selected_dashboard_financial_year_text(page)
        if actual_fy and _financial_year_labels_match(actual_fy, portal_fy):
            _update_automation_run(run_id, message=f"Financial Year selected: {actual_fy}")
            break
        _update_automation_run(
            run_id,
            message=(
                f"Financial Year mismatch on Returns Dashboard. Expected {portal_fy}, "
                f"portal shows {actual_fy or selected_fy or 'not selected'} "
                f"(attempt {fy_attempt}/3). Retrying..."
            ),
        )
    else:
        debug_path = await _capture_page_debug(run_id, page, f"returns_dashboard_financial_year_mismatch_{_safe_path_segment(portal_fy)}")
        raise RuntimeError(
            f"Financial Year mismatch. Application selected {portal_fy}, "
            f"but GST portal shows {actual_fy or selected_fy or 'not selected'}. Debug saved: {debug_path}"
        )

    selected_quarter = await _select_quarter_via_qtr_locator(page, list(quarter_labels), timeout=7000)
    if not selected_quarter:
        selected_quarter = await _set_quarter_from_returns_filter(page, list(quarter_labels))
    if not selected_quarter:
        selected_quarter = await _select_option_strict(
            page,
            list((*QUARTER_SELECTORS, "select")),
            list(quarter_labels),
            timeout=7000,
        )
    if not selected_quarter:
        if await _dashboard_has_quarter_control(page):
            _update_automation_run(
                run_id,
                message=f"Quarter dropdown did not match {quarter_labels[0]}. Continuing with Period Month selection.",
            )
        else:
            _update_automation_run(
                run_id,
                message="Quarter dropdown not shown on GST page. Continuing with Period Month selection.",
            )
    else:
        selected_quarter_text = await _read_selected_quarter_text(page)
        _update_automation_run(
            run_id,
            message=f"Quarter selected: {quarter_labels[0]} (portal shows: {selected_quarter_text or selected_quarter})",
        )
    expected_period_tokens: list[str] = []
    for key, _, months in QUARTER_MONTHS:
        if key != quarter_key:
            continue
        for month_name in months:
            for token in _month_selection_candidates(month_name, payload.financial_year, quarter_key):
                if token not in expected_period_tokens:
                    expected_period_tokens.append(token)
        break
    if await _wait_for_period_options_ready(page, expected_tokens=expected_period_tokens, timeout_ms=9000):
        _update_automation_run(run_id, message="Period dropdown loaded.")
    else:
        _update_automation_run(run_id, message="Period dropdown not fully ready; trying with current selection.")
    _set_automation_tracker(run_id, current_quarter=quarter_key)
    return True


async def _process_selected_period_downloads(
    run_id: str,
    page,
    payload: GstAutomationFetchRequest,
    *,
    quarter: str,
    month: str,
    selected_return_types: list[str],
) -> None:
    available_types = await _wait_for_returns_cards(run_id, page, timeout_ms=25000)
    if available_types:
        _update_automation_run(run_id, message=f"Return cards found: {', '.join(available_types)}")

    if await _session_expired_on_page(page):
        raise RuntimeError("Session Expired")

    if not available_types:
        no_data = await _has_visible_text(
            page,
            [
                "no return filed",
                "empty return",
                "no records found",
                "no data found",
                "return not filed",
            ],
            timeout=1200,
        )
        if no_data:
            missing_targets = selected_return_types if payload.return_type != "ALL" else ["GSTR1", "GSTR2B", "GSTR3B"]
            for missing_type in missing_targets:
                _append_missing_return_records(
                    run_id,
                    quarter=quarter,
                    month=month,
                    return_type=missing_type,
                    message="Empty return",
                )
            _update_automation_run(run_id, message=f"Empty return for {quarter}/{month}.")
            return

    target_return_types, missing_requested = _resolve_return_types_for_period(
        selected_return_types,
        payload.return_type,
        available_types,
    )
    for missing_type in missing_requested:
        _update_automation_run(run_id, message=f"No Return Filed for {missing_type} ({quarter}/{month}).")
        _append_missing_return_records(
            run_id,
            quarter=quarter,
            month=month,
            return_type=missing_type,
            message="No Return Filed",
        )

    for return_type in target_return_types:
        await _download_matching_files(
            run_id,
            page,
            payload,
            quarter=quarter,
            month=month,
            return_type=return_type,
        )


async def _process_quarter_month_downloads(run_id: str, page, payload: GstAutomationFetchRequest) -> None:
    # Legacy quarter/period workflow disabled. Route to View Filed Returns flow.
    _update_automation_run(run_id, message="Legacy quarter workflow disabled. Switching to View Filed Returns flow...")
    await _process_view_filed_gstr3b_monthly_fresh(run_id, page, payload)


async def _run_gst_portal_automation_async(run_id: str, payload: GstAutomationFetchRequest) -> None:
    browser = None
    try:
        try:
            from playwright.async_api import async_playwright
        except Exception as exc:
            raise RuntimeError("Playwright not installed. Install Python package 'playwright' and browser binaries.") from exc

        _update_automation_run(run_id, status="opening", progress=10, message="Opening GST Portal...")
        async with async_playwright() as playwright:
            browser = await playwright.chromium.launch(
                headless=False,
                slow_mo=150,
                args=["--start-maximized", "--disable-blink-features=AutomationControlled"],
            )
            context = await browser.new_context(
                accept_downloads=True,
                viewport=None,
                locale="en-IN",
                timezone_id="Asia/Kolkata",
            )
            page = await context.new_page()
            await page.bring_to_front()
            _update_automation_run(run_id, message="GST Portal browser opened.")
            await _open_gst_login_page(run_id, page)
            login_form_visible = await _login_form_visible(page, timeout=15000)
            if not login_form_visible:
                debug_path = await _capture_page_debug(run_id, page, "login_form_not_found")
                raise RuntimeError(f"GST Portal username field not found. Debug saved: {debug_path}")
            _update_automation_run(run_id, status="login", progress=25, message="Filling Username...")
            _update_automation_run(run_id, message="Filling Password...")
            username_ok, password_ok = await _fill_login_credentials_fast(page, payload.username, payload.password)
            if not username_ok:
                debug_path = await _capture_page_debug(run_id, page, "username_fill_failed")
                raise RuntimeError(f"GST Portal username field not found. Debug saved: {debug_path}")
            if not password_ok:
                debug_path = await _capture_page_debug(run_id, page, "password_fill_failed")
                raise RuntimeError(f"GST Portal password field not found. Debug saved: {debug_path}")
            _update_automation_run(run_id, message="Login details auto-filled. Enter CAPTCHA and click Login.")

            await _wait_for_manual_captcha_and_submit(run_id, page)
            await _wait_for_login_result(run_id, page)

            _update_automation_run(run_id, status="logged_in", progress=50, message="Login Successful...")
            _update_automation_run(run_id, message=f"Automation Engine: {GST_AUTOMATION_ENGINE_VERSION}")
            selected_return_types = _resolve_fetch_return_types(payload)
            gstr2_dashboard_type = _gstr2_dashboard_fetch_type(payload, selected_return_types)
            if _is_einvoice_fetch(payload):
                _update_automation_run(run_id, status="navigating", progress=52, message="Opening Services -> Returns -> View Filed Returns...")
                await _process_view_filed_einvoice_month_downloads(run_id, page, payload)
            elif _is_gstr1_dashboard_fetch(payload, selected_return_types):
                _update_automation_run(run_id, status="navigating", progress=52, message="Opening Services -> Returns -> Returns Dashboard...")
                await _process_gstr1_dashboard_json_downloads(run_id, page, payload)
            elif gstr2_dashboard_type:
                _update_automation_run(run_id, status="navigating", progress=52, message="Opening Services -> Returns -> Returns Dashboard...")
                await _process_gstr2_dashboard_downloads(run_id, page, payload, return_type=gstr2_dashboard_type)
            else:
                _update_automation_run(run_id, status="navigating", progress=52, message="Opening Dashboard...")
                await _open_view_filed_forms(run_id, page)
                _update_automation_run(run_id, status="fetching", progress=65, message="Fetching GST Return Data...")
                await _process_view_filed_gstr3b_monthly_fresh(run_id, page, payload)
            _update_automation_run(run_id, status="fetching", progress=98, message="All Downloads Completed...")
            _update_automation_run(run_id, status="completed", progress=100, message="Download Completed...")
            await context.close()
            await browser.close()
    except Exception as exc:
        message = (str(exc) or exc.__class__.__name__).strip() or "Download Failed"
        normalized = message
        lowered = message.lower()
        if "access denied" in lowered:
            normalized = message
        elif "invalid gst credentials" in lowered or ("invalid" in lowered and ("username" in lowered or "password" in lowered)):
            normalized = "Invalid Username/Password"
        elif "captcha" in lowered and ("failed" in lowered or "invalid" in lowered):
            normalized = "CAPTCHA Failed"
        elif "search failed" in lowered or ("search" in lowered and "failed" in lowered):
            normalized = "SEARCH Failed"
        elif "return not found" in lowered or "return not available" in lowered:
            normalized = "Return Not Available"
        elif "view button missing" in lowered or "view button not found" in lowered:
            normalized = "VIEW Button Not Found"
        elif "download button missing" in lowered or "download button not found" in lowered:
            normalized = "Download Button Not Found"
        elif "file download failed" in lowered:
            normalized = "File Download Failed"
        elif "session expired" in lowered or "gst session expired" in lowered:
            normalized = "GST Session Expired"
        elif "notimplementederror" in lowered:
            normalized = "GST automation runtime issue. Please start fetch again."
        elif "timeout" in lowered:
            normalized = "GST Portal Temporarily Unavailable"
        elif "session" in lowered:
            normalized = "GST Session Expired"
        elif "download" in lowered and "debug saved" not in lowered:
            normalized = "File Download Failed"
        _update_automation_run(run_id, status="failed", progress=100, message=normalized, error=normalized)
        try:
            if browser:
                await browser.close()
        except Exception:
            pass


def _run_gst_portal_automation(run_id: str, payload: GstAutomationFetchRequest) -> None:
    # On Windows + reload mode, FastAPI background tasks can run on an event loop
    # that does not support subprocess APIs used by Playwright. Run automation on
    # a dedicated Proactor loop to guarantee browser launch.
    if hasattr(asyncio, "ProactorEventLoop"):
        loop = asyncio.ProactorEventLoop()
        try:
            asyncio.set_event_loop(loop)
            loop.run_until_complete(_run_gst_portal_automation_async(run_id, payload))
        finally:
            try:
                loop.run_until_complete(loop.shutdown_asyncgens())
            except Exception:
                pass
            asyncio.set_event_loop(None)
            loop.close()
        return
    asyncio.run(_run_gst_portal_automation_async(run_id, payload))


async def _run_gst_einvoice_automation_async(run_id: str, payload: GstEinvoiceAutomationRequest) -> None:
    browser = None
    try:
        try:
            from playwright.async_api import async_playwright
        except Exception as exc:
            raise RuntimeError("Playwright not installed. Install Python package 'playwright' and browser binaries.") from exc

        _resolve_quarter_selection(payload.quarter)
        _update_automation_run(run_id, status="opening", progress=10, message="Opening GST Portal...")
        async with async_playwright() as playwright:
            _update_automation_run(run_id, message="Launching Chromium browser...")
            try:
                browser = await asyncio.wait_for(
                    playwright.chromium.launch(
                        headless=False,
                        slow_mo=150,
                        args=["--start-maximized", "--disable-blink-features=AutomationControlled"],
                    ),
                    timeout=45,
                )
            except asyncio.TimeoutError as exc:
                raise RuntimeError("Timed out while launching GST Portal browser. Please click Search and try again.") from exc
            context = await asyncio.wait_for(
                browser.new_context(
                    accept_downloads=True,
                    viewport=None,
                    locale="en-IN",
                    timezone_id="Asia/Kolkata",
                ),
                timeout=20,
            )
            page = await asyncio.wait_for(context.new_page(), timeout=20)
            await asyncio.wait_for(page.bring_to_front(), timeout=10)
            _update_automation_run(run_id, message="GST Portal browser opened.")

            await _open_gst_login_page(run_id, page)
            login_form_visible = await _login_form_visible(page, timeout=15000)
            if not login_form_visible:
                debug_path = await _capture_page_debug(run_id, page, "einvoice_login_form_not_found")
                raise RuntimeError(f"GST Portal username field not found. Debug saved: {debug_path}")

            _update_automation_run(run_id, status="login", progress=24, message="Filling Username...")
            _update_automation_run(run_id, message="Filling Password...")
            username_ok, password_ok = await _fill_login_credentials_fast(page, payload.username, payload.password)
            if not username_ok:
                debug_path = await _capture_page_debug(run_id, page, "einvoice_username_fill_failed")
                raise RuntimeError(f"GST Portal username field not found. Debug saved: {debug_path}")
            if not password_ok:
                debug_path = await _capture_page_debug(run_id, page, "einvoice_password_fill_failed")
                raise RuntimeError(f"GST Portal password field not found. Debug saved: {debug_path}")

            _update_automation_run(run_id, message="Login details auto-filled. Enter CAPTCHA and click Login.")
            await _wait_for_manual_captcha_and_submit(run_id, page)
            await _wait_for_login_result(run_id, page)

            _update_automation_run(run_id, status="logged_in", progress=50, message="Login Successful...")
            _update_automation_run(run_id, status="navigating", progress=54, message="Opening Services -> Returns -> View Filed Returns...")
            _update_automation_run(run_id, status="fetching", progress=64, message="Starting View Filed Returns E-Invoice downloads...")
            await _process_einvoice_quarterly_downloads(run_id, page, payload)
            _update_automation_run(run_id, status="fetching", progress=98, message="All quarter months processed.")
            _update_automation_run(run_id, status="completed", progress=100, message="E-Invoice automation completed.")

            await context.close()
            await browser.close()
    except Exception as exc:
        message = (str(exc) or exc.__class__.__name__).strip() or "E-Invoice automation failed."
        normalized = message
        lowered = message.lower()
        if "access denied" in lowered:
            normalized = "GST Access Denied"
        elif "invalid gst credentials" in lowered or ("invalid" in lowered and ("username" in lowered or "password" in lowered)):
            normalized = "Invalid Username/Password"
        elif "captcha" in lowered and ("failed" in lowered or "invalid" in lowered):
            normalized = "CAPTCHA Failed"
        elif "search failed" in lowered or ("search" in lowered and "failed" in lowered):
            normalized = "SEARCH Failed"
        elif "return not found" in lowered or "return not available" in lowered:
            normalized = "Return Not Available"
        elif "view button missing" in lowered or "view button not found" in lowered:
            normalized = "VIEW Button Not Found"
        elif "download button missing" in lowered or "download button not found" in lowered:
            normalized = "Download Button Not Found"
        elif "file download failed" in lowered:
            normalized = "File Download Failed"
        elif "session expired" in lowered or "gst session expired" in lowered:
            normalized = "GST Session Expired"
        elif "timeout" in lowered:
            normalized = "GST Portal Temporarily Unavailable"
        _update_automation_run(run_id, status="failed", progress=100, message=normalized, error=normalized)
        try:
            if browser:
                await browser.close()
        except Exception:
            pass


def _run_gst_einvoice_automation(run_id: str, payload: GstEinvoiceAutomationRequest) -> None:
    try:
        if hasattr(asyncio, "ProactorEventLoop"):
            loop = asyncio.ProactorEventLoop()
            try:
                asyncio.set_event_loop(loop)
                loop.run_until_complete(_run_gst_einvoice_automation_async(run_id, payload))
            finally:
                try:
                    loop.run_until_complete(loop.shutdown_asyncgens())
                except Exception:
                    pass
                asyncio.set_event_loop(None)
                loop.close()
            return
        asyncio.run(_run_gst_einvoice_automation_async(run_id, payload))
    except Exception as exc:
        message = (str(exc) or exc.__class__.__name__).strip() or "E-Invoice automation failed."
        _update_automation_run(run_id, status="failed", progress=100, message=message, error=message)


async def _forward_request(
    request: Request,
    target_path: str,
    db: Session,
    user: LocalAuthUser,
) -> Response:
    settings = get_settings()
    scope = _resolve_scope(db, request, user)
    headers = _build_forward_headers(request, user, scope)
    params = _filter_query_params(request)
    body = await request.body()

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

    timeout = httpx.Timeout(settings.COMPLIANCE_GST_TIMEOUT_SECONDS)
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
    decoded_content = _decode_upstream_content(
        upstream.content,
        upstream.headers.get("content-encoding"),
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
) -> dict:
    workspace = resolve_user_workspace(db=db, user_id=user.id, request=request)
    selected_company_id = (
        _parse_positive_int(request.query_params.get("company_id"))
        or _parse_positive_int(request.headers.get("x-company-id"))
        or _parse_positive_int(request.headers.get("x-selected-company-id"))
    )
    company_query = db.query(Company).filter(Company.workspace_id == workspace.id)
    company = None
    if selected_company_id:
        company = company_query.filter(Company.id == selected_company_id).first()
    if not company:
        company = (
            company_query.filter(Company.is_active.is_(True))
            .order_by(Company.display_name.asc(), Company.id.asc())
            .first()
        )
    if not company:
        company = company_query.order_by(Company.display_name.asc(), Company.id.asc()).first()

    financial_years = _list_workspace_financial_year_payloads(db, workspace.id)
    active_financial_year = next((year for year in financial_years if year.get("is_active")), None)
    if not active_financial_year and financial_years:
        active_financial_year = financial_years[0]

    client_name = (
        (getattr(company, "display_name", "") or getattr(company, "tally_company_name", "") or "").strip()
        if company
        else ""
    )
    payload = {
        "workspaceId": int(workspace.id),
        "clientId": int(company.id) if company else None,
        "activeFinancialYearId": active_financial_year.get("id") if active_financial_year else None,
        "financialYears": financial_years,
        "workspace": {
            "id": int(workspace.id),
            "name": workspace.license_name,
            "license_name": workspace.license_name,
        },
        "client": {
            "id": int(company.id) if company else None,
            "name": client_name,
            "display_name": client_name,
            "gstin": (getattr(company, "gstin", "") or "").strip() if company else "",
            "is_active": bool(getattr(company, "is_active", False)) if company else False,
        },
    }
    return {"data": payload}


@router.get("/platform/entities")
async def gst_platform_entities(
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict:
    workspace = resolve_user_workspace(db=db, user_id=user.id, request=request)
    companies = (
        db.query(Company)
        .filter(Company.workspace_id == workspace.id)
        .order_by(Company.display_name.asc(), Company.id.asc())
        .all()
    )
    entities = []
    for company in companies:
        name = (company.display_name or company.tally_company_name or company.gstin or "").strip()
        entities.append(
            {
                "id": int(company.id),
                "name": name or f"Entity {company.id}",
                "display_name": name or f"Entity {company.id}",
                "trade_name": company.tally_company_name,
                "gstin": (company.gstin or "").strip(),
                "is_active": bool(company.is_active),
            }
        )
    return {
        "data": {
            "workspace": {"id": int(workspace.id), "name": workspace.license_name},
            "entities": entities,
        }
    }


@router.get("/automation/credentials")
async def get_gst_portal_credentials(
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict:
    scope = _resolve_scope(db, request, user)
    with _credentials_lock:
        store = _read_credentials_store_locked()
        credentials = store.get("credentials", {})
        for key in _credentials_fallback_keys(scope):
            row = credentials.get(key)
            if isinstance(row, dict) and (row.get("username") or row.get("password")):
                return _credentials_response(row)
    return _credentials_response(None)


@router.post("/automation/credentials")
async def save_gst_portal_credentials(
    payload: GstPortalCredentialsRequest,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict:
    scope = _resolve_scope(db, request, user)
    username = (payload.username or "").strip()
    password = payload.password or ""
    if not username or not password.strip():
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Enter GST portal username and password.",
        )

    now = datetime.utcnow().isoformat()
    row = {
        "username": username,
        "password": password,
        "updated_at": now,
        "workspace_id": scope.workspace_id,
        "company_id": scope.company_id,
        "entity_gstin_id": scope.entity_gstin_id,
        "updated_by": user.username,
    }
    with _credentials_lock:
        store = _read_credentials_store_locked()
        credentials = store.setdefault("credentials", {})
        if not isinstance(credentials, dict):
            credentials = {}
            store["credentials"] = credentials
        credentials[_credentials_scope_key(scope)] = row
        company_key = f"{scope.workspace_id}:{scope.company_id}:0"
        credentials[company_key] = row
        _write_credentials_store_locked(store)
    return _credentials_response(row)


@router.post("/automation/fetch")
async def start_gst_portal_fetch(
    payload: GstAutomationFetchRequest,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict:
    scope = _resolve_scope(db, request, user)
    username, password, credentials_source = _resolve_gst_portal_login_credentials(
        db,
        scope,
        payload_username=payload.username,
        payload_password=payload.password,
    )

    company_name, gstin = _resolve_company_and_gstin_for_automation(db, request, user)

    returns_tab_financial_year = (payload.financial_year or "").strip()
    financial_year_source = returns_tab_financial_year
    selected_financial_year_id = payload.financial_year_id
    selected_financial_year_label = ""
    if selected_financial_year_id:
        selected_financial_year = (
            db.query(AdminFinancialYear)
            .filter(AdminFinancialYear.id == selected_financial_year_id)
            .filter(AdminFinancialYear.workspace_id == scope.workspace_id)
            .first()
        )
        if not selected_financial_year:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Selected Financial Year was not found in Workspace.",
            )
        selected_financial_year_label = _admin_financial_year_label(selected_financial_year)
        if not financial_year_source:
            financial_year_source = selected_financial_year_label
    requested_financial_year = _portal_financial_year_label(financial_year_source)
    if not _financial_year_parts(requested_financial_year):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Selected Financial Year is invalid. Please select a valid Workspace financial year.",
        )

    selected_return_types = _resolve_fetch_return_types(payload)
    selected_months = _resolve_months_for_fetch(payload)
    if not selected_months:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Select at least one valid Month in the Returns tab before fetching from GST Portal.",
        )
    normalized_return_type = "ALL" if len(selected_return_types) == len(ALL_GSTR_RETURN_TYPES) else selected_return_types[0]
    process_mode = "all_periods"

    payload_data = _payload_to_dict(payload)
    payload_data.update(
        {
            "username": username,
            "password": password,
            "gstin": gstin,
            "company_name": company_name,
            "financial_year_id": selected_financial_year_id,
            "financial_year": requested_financial_year,
            "return_type": normalized_return_type,
            "return_types": selected_return_types,
            "process_mode": process_mode,
            "quarter": "",
            "month": "",
            "months": selected_months,
            "selectedMonths": selected_months,
            "selected_months": selected_months,
        }
    )
    normalized_payload = GstAutomationFetchRequest(**payload_data)

    run = _create_automation_run(normalized_payload, user)
    _tag_automation_run_scope(run["id"], scope)
    _update_automation_run(run["id"], status="queued", progress=3, message="Preparing GST automation...")
    _update_automation_run(run["id"], message=f"Automation Engine: {GST_AUTOMATION_ENGINE_VERSION}")
    if credentials_source == "entity_gstin":
        _update_automation_run(run["id"], message="Using GST Portal login saved in selected GSTIN settings.")
    elif credentials_source == "legacy_workspace":
        _update_automation_run(run["id"], message="Using saved GST Portal credentials from Workspace settings.")
    _update_automation_run(run["id"], message="Reading Financial Year from GSTPORTAL...")
    _update_automation_run(run["id"], message=f"Returns tab raw Financial Year: {returns_tab_financial_year}")
    if selected_financial_year_id and selected_financial_year_label and not _financial_year_labels_match(returns_tab_financial_year, selected_financial_year_label):
        _update_automation_run(
            run["id"],
            message=f"Financial Year ID row shows {selected_financial_year_label}; using Returns tab selected value {returns_tab_financial_year}.",
        )
    _update_automation_run(run["id"], message=f"GSTPORTAL Financial Year: {requested_financial_year}")
    _update_automation_run(run["id"], message=f"Selected Financial Year: {requested_financial_year}")
    _update_automation_run(run["id"], message="Reading Selected Months...")
    _update_automation_run(run["id"], message=f"Returns tab selected months: {', '.join(selected_months)}")
    _update_automation_run(run["id"], message=f"Selected Months Count: {len(selected_months)}")
    for selected_month_name in selected_months:
        _update_automation_run(run["id"], message=f"* {selected_month_name}")
    _update_automation_run(run["id"], message="Reading Selected GSTR Type...")
    _update_automation_run(run["id"], message=f"GSTPORTAL GSTR Type: {', '.join(selected_return_types)}")
    _update_automation_run(run["id"], message=f"Selected GSTR Type: {', '.join(selected_return_types)}")

    worker = threading.Thread(
        target=_run_gst_portal_automation,
        args=(run["id"], normalized_payload),
        daemon=True,
        name=f"gst-automation-{run['id'][:8]}",
    )
    worker.start()
    return _run_snapshot(run["id"])


@router.post("/automation/einvoice/fetch")
async def start_gst_portal_einvoice_fetch(
    payload: GstEinvoiceAutomationRequest,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict:
    scope = _resolve_scope(db, request, user)
    payload_data = _einvoice_payload_to_dict(payload)
    username, password, credentials_source = _resolve_gst_portal_login_credentials(
        db,
        scope,
        payload_username=str(payload_data.get("username") or ""),
        payload_password=str(payload_data.get("password") or ""),
    )

    company_name, gstin = _resolve_company_and_gstin_for_automation(db, request, user)
    if not (payload_data.get("company_name") or "").strip():
        payload_data["company_name"] = company_name
    if not (payload_data.get("gstin") or "").strip():
        payload_data["gstin"] = gstin

    selected_financial_year_id = payload_data.get("financial_year_id")
    selected_financial_year_label = ""
    raw_financial_year = str(payload_data.get("financial_year") or "").strip()
    financial_year_source = raw_financial_year
    if selected_financial_year_id:
        selected_financial_year = (
            db.query(AdminFinancialYear)
            .filter(AdminFinancialYear.id == selected_financial_year_id)
            .filter(AdminFinancialYear.workspace_id == scope.workspace_id)
            .first()
        )
        if not selected_financial_year:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Selected Financial Year was not found in Workspace.",
            )
        selected_financial_year_label = _admin_financial_year_label(selected_financial_year)
        if not financial_year_source:
            financial_year_source = selected_financial_year_label
    requested_financial_year = _portal_financial_year_label(financial_year_source)
    if not _financial_year_parts(requested_financial_year):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Selected Financial Year is invalid. Please select a valid Workspace financial year.",
        )

    quarter_raw = str(payload_data.get("quarter") or "").strip()
    quarter_key, quarter_labels, quarter_months = _resolve_quarter_selection(quarter_raw)
    payload_data.update(
        {
            "username": username,
            "password": password,
            "financial_year_id": selected_financial_year_id,
            "financial_year": requested_financial_year,
            "quarter": quarter_key,
        }
    )
    normalized_payload = GstEinvoiceAutomationRequest(**payload_data)
    run = _create_einvoice_automation_run(
        normalized_payload,
        user,
        quarter_key=quarter_key,
        months=list(quarter_months),
    )
    _tag_automation_run_scope(run["id"], scope)
    _update_automation_run(run["id"], status="queued", progress=3, message="Preparing E-Invoice automation...")
    _update_automation_run(run["id"], message=f"Automation Engine: {GST_AUTOMATION_ENGINE_VERSION}")
    if credentials_source == "entity_gstin":
        _update_automation_run(run["id"], message="Using GST Portal login saved in selected GSTIN settings.")
    elif credentials_source == "legacy_workspace":
        _update_automation_run(run["id"], message="Using saved GST Portal credentials from Workspace settings.")
    _update_automation_run(run["id"], message=f"Selected Financial Year: {requested_financial_year}")
    if selected_financial_year_id and selected_financial_year_label and not _financial_year_labels_match(raw_financial_year, selected_financial_year_label):
        _update_automation_run(
            run["id"],
            message=f"Financial Year ID row shows {selected_financial_year_label}; using selected value {requested_financial_year}.",
        )
    _update_automation_run(run["id"], message=f"Selected Quarter: {quarter_labels[0]}")
    _update_automation_run(run["id"], message=f"Selected Months: {', '.join(quarter_months)}")

    worker = threading.Thread(
        target=_run_gst_einvoice_automation,
        args=(run["id"], normalized_payload),
        daemon=True,
        name=f"gst-einvoice-automation-{run['id'][:8]}",
    )
    worker.start()
    return _run_snapshot(run["id"])


@router.get("/automation/einvoice/runs/{run_id}")
async def get_gst_portal_einvoice_run(
    run_id: str,
    user: LocalAuthUser = Depends(get_current_user),
) -> dict:
    _load_automation_store()
    with _automation_lock:
        run = _automation_runs.get(run_id)
        if not run:
            now = datetime.utcnow().isoformat()
            return {
                "id": run_id,
                "status": "failed",
                "progress": 100,
                "messages": ["E-Invoice automation run was not found. Please start again."],
                "downloaded_files": [],
                "error": "E-Invoice automation run was not found. Please start again.",
                "company_name": "",
                "financial_year": "",
                "return_type": "EINVOICE",
                "created_by": user.username,
                "created_at": now,
                "updated_at": now,
            }
        if run.get("created_by") != user.username:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="E-Invoice automation run access denied.")
        if run.get("automation_kind") != "einvoice":
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Run does not belong to E-Invoice automation.")
    return _run_snapshot(run_id)



@router.get("/automation/runs/{run_id}")
async def get_gst_portal_fetch_run(
    run_id: str,
    user: LocalAuthUser = Depends(get_current_user),
) -> dict:
    _load_automation_store()
    with _automation_lock:
        run = _automation_runs.get(run_id)
        if not run:
            now = datetime.utcnow().isoformat()
            return {
                "id": run_id,
                "status": "failed",
                "progress": 100,
                "messages": ["Automation run was not found. Please start again."],
                "downloaded_files": [],
                "error": "Automation run was not found. Please start again.",
                "company_name": "",
                "financial_year": "",
                "return_type": "",
                "created_by": user.username,
                "created_at": now,
                "updated_at": now,
            }
        if run.get("created_by") != user.username:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Automation run access denied.")
    return _run_snapshot(run_id)


@router.get("/automation/history")
async def list_gst_portal_fetch_history(
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> list[dict]:
    _load_automation_store()
    try:
        scope = _resolve_scope(db, request, user)
    except HTTPException as exc:
        if exc.status_code != status.HTTP_400_BAD_REQUEST:
            raise
        scope = None

    with _automation_lock:
        run_ids = list(_automation_history)
    runs: list[dict] = []
    existing_file_paths: set[str] = set()
    for run_id in run_ids:
        run = _run_snapshot(run_id)
        if run.get("created_by") == user.username and (scope is None or _run_matches_scope(run, scope)):
            runs.append(run)
            for file_path in run.get("downloaded_files", []):
                if not file_path:
                    continue
                try:
                    existing_file_paths.add(str(Path(str(file_path)).resolve()))
                except Exception:
                    existing_file_paths.add(str(file_path))
            for record in run.get("download_records", []):
                file_path = record.get("file_path") if isinstance(record, dict) else ""
                if not file_path:
                    continue
                try:
                    existing_file_paths.add(str(Path(str(file_path)).resolve()))
                except Exception:
                    existing_file_paths.add(str(file_path))

    if scope and scope.company_name:
        filesystem_runs = _filesystem_download_history_runs(
            company_name=scope.company_name,
            created_by=user.username,
            existing_file_paths=existing_file_paths,
        )
        for run in filesystem_runs:
            run.update(_scope_metadata(scope))
            if _run_matches_scope(run, scope):
                runs.append(run)
    return sorted(runs, key=lambda item: str(item.get("updated_at") or item.get("created_at") or ""), reverse=True)[
        :AUTOMATION_HISTORY_MAX_ITEMS
    ]


@router.get("/automation/version")
async def get_gst_portal_automation_version(
    user: LocalAuthUser = Depends(get_current_user),
) -> dict:
    return {
        "engine": GST_AUTOMATION_ENGINE_VERSION,
        "supported_return_types": list(ALL_GSTR_RETURN_TYPES),
        "month_order": list(FINANCIAL_YEAR_MONTH_ORDER),
    }


@router.get("/automation/files")
async def get_gst_portal_download_file(
    file_path: str = Query(..., min_length=1),
    user: LocalAuthUser = Depends(get_current_user),
) -> FileResponse:
    target = _resolve_download_file(file_path)
    return FileResponse(path=str(target), filename=target.name)


@router.post("/automation/ledgers/fetch")
async def start_gst_portal_ledger_fetch(
    payload: GstLedgerAutomationRequest,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict:
    scope = _resolve_scope(db, request, user)
    payload_data = _ledger_payload_to_dict(payload)
    username, password, credentials_source = _resolve_gst_portal_login_credentials(
        db,
        scope,
        payload_username=str(payload_data.get("username") or ""),
        payload_password=str(payload_data.get("password") or ""),
    )

    from_date = str(payload_data.get("from_date") or "").strip()
    to_date = str(payload_data.get("to_date") or "").strip()
    from_dt = _parse_iso_date_or_raise(from_date, "From Date")
    to_dt = _parse_iso_date_or_raise(to_date, "To Date")
    if from_dt > to_dt:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="From Date cannot be greater than To Date.",
        )

    company_name, gstin = _resolve_company_and_gstin_for_automation(db, request, user)
    if not (payload_data.get("company_name") or "").strip():
        payload_data["company_name"] = company_name
    if not (payload_data.get("gstin") or "").strip():
        payload_data["gstin"] = gstin
    payload_data.update({"username": username, "password": password})

    normalized_payload = GstLedgerAutomationRequest(**payload_data)
    run = _create_ledger_automation_run(normalized_payload, user)
    _tag_automation_run_scope(run["id"], scope)
    _update_automation_run(run["id"], status="queued", progress=3, message="Preparing ledger automation...")
    if credentials_source == "entity_gstin":
        _update_automation_run(run["id"], message="Using GST Portal login saved in selected GSTIN settings.")
    elif credentials_source == "legacy_workspace":
        _update_automation_run(run["id"], message="Using saved GST Portal credentials from Workspace settings.")
    _update_automation_run(
        run["id"],
        message=f"Selected Ledger: Electronic {'Cash' if normalized_payload.ledger_type == 'cash' else 'Credit'} Ledger",
    )
    _update_automation_run(run["id"], message=f"From Date: {_format_ledger_portal_date(normalized_payload.from_date)}")
    _update_automation_run(run["id"], message=f"To Date: {_format_ledger_portal_date(normalized_payload.to_date)}")

    worker = threading.Thread(
        target=_run_gst_ledger_automation,
        args=(run["id"], normalized_payload),
        daemon=True,
        name=f"gst-ledger-automation-{run['id'][:8]}",
    )
    worker.start()
    return _run_snapshot(run["id"])


@router.get("/automation/ledgers/runs/{run_id}")
async def get_gst_portal_ledger_run(
    run_id: str,
    user: LocalAuthUser = Depends(get_current_user),
) -> dict:
    _load_automation_store()
    with _automation_lock:
        run = _automation_runs.get(run_id)
        if not run:
            now = datetime.utcnow().isoformat()
            return {
                "id": run_id,
                "status": "failed",
                "progress": 100,
                "messages": ["Ledger automation run was not found. Please start again."],
                "downloaded_files": [],
                "error": "Ledger automation run was not found. Please start again.",
                "company_name": "",
                "financial_year": "",
                "return_type": "LEDGER",
                "created_by": user.username,
                "created_at": now,
                "updated_at": now,
            }
        if run.get("created_by") != user.username:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Ledger automation run access denied.")
        if run.get("automation_kind") != "ledgers":
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Run does not belong to ledger automation.")
    return _run_snapshot(run_id)


@router.get("/automation/ledgers/runs/{run_id}/data")
async def get_gst_portal_ledger_run_data(
    run_id: str,
    user: LocalAuthUser = Depends(get_current_user),
) -> dict:
    _load_automation_store()
    with _automation_lock:
        run = _automation_runs.get(run_id)
        if not run:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Ledger automation run not found.")
        if run.get("created_by") != user.username:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Ledger automation run access denied.")
        if run.get("automation_kind") != "ledgers":
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Run does not belong to ledger automation.")
        data_path = str(run.get("ledger_data_file") or "").strip()
        excel_path = str(run.get("ledger_excel_file") or "").strip()
        row_count = int(run.get("ledger_row_count") or 0)
        status_value = str(run.get("status") or "")

    if not data_path:
        return {"columns": [], "rows": [], "row_count": row_count, "status": status_value, "excel_file": excel_path}

    target = _resolve_download_file(data_path)
    try:
        payload = json.loads(target.read_text(encoding="utf-8"))
    except Exception as exc:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=f"Failed to read parsed ledger data: {exc}") from exc

    columns = payload.get("columns") if isinstance(payload, dict) else []
    rows = payload.get("rows") if isinstance(payload, dict) else []
    if not isinstance(columns, list):
        columns = []
    if not isinstance(rows, list):
        rows = []
    columns_out = [str(item) for item in columns]
    rows_out = rows

    # Self-heal old saved parsed files that contain placeholder headers like "-2", "0_5", etc.
    # In that case, reparse from the original saved portal Excel/CSV and return canonical headers.
    if excel_path and _ledger_headers_need_reparse(columns_out):
        try:
            excel_target = _resolve_download_file(excel_path)
            reparsed_columns, reparsed_rows = _parse_ledger_excel_file(excel_target)
        except Exception:
            reparsed_columns, reparsed_rows = [], []
        if reparsed_columns:
            columns_out = [str(item) for item in reparsed_columns]
            rows_out = reparsed_rows
            row_count = len(reparsed_rows)
            try:
                target.write_text(
                    json.dumps({"columns": columns_out, "rows": rows_out}, ensure_ascii=False),
                    encoding="utf-8",
                )
            except Exception:
                # File may be locked by another process; still return repaired payload in response.
                pass
            with _automation_lock:
                existing_run = _automation_runs.get(run_id)
                if isinstance(existing_run, dict):
                    existing_run["ledger_row_count"] = row_count
                    existing_run["updated_at"] = datetime.utcnow().isoformat()
                    _persist_automation_store_locked()
    return {
        "columns": columns_out,
        "rows": rows_out,
        "row_count": len(rows_out),
        "status": status_value,
        "excel_file": excel_path,
    }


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

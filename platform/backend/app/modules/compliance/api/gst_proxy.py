from __future__ import annotations

from dataclasses import dataclass
import gzip
import json
import re
import threading
import time
from typing import Any, Dict
import zlib

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from fastapi.concurrency import run_in_threadpool
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.database import get_db
from app.core.gstn_credentials import decrypt_gstn_password
from app.core.license_access import resolve_user_workspace
from app.core.security import LocalAuthUser, get_current_user
from app.models.admin import AdminFinancialYear
from app.models.company import Company
from app.models.tenancy import EntityBook, EntityGstin
from app.modules.compliance.services.gst_books_connector import build_tally_connector_books_stage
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


@router.get("/platform/entities")
async def gst_platform_entities(
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> Response:
    settings = get_settings()
    workspace = await run_in_threadpool(
        resolve_user_workspace,
        db=db,
        user_id=user.id,
        request=request,
    )
    await run_in_threadpool(db.close)
    headers = _build_workspace_forward_headers(request, user, workspace.id, workspace.license_name)

    base_url = settings.COMPLIANCE_GST_BASE_URL.rstrip("/")
    upstream_url = f"{base_url}/platform/entities"

    timeout = httpx.Timeout(settings.COMPLIANCE_GST_TIMEOUT_SECONDS)
    try:
        async with httpx.AsyncClient(timeout=timeout, follow_redirects=True) as client:
            upstream = await client.get(
                url=upstream_url,
                headers=headers,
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
    return Response(
        content=upstream.content,
        status_code=upstream.status_code,
        headers=response_headers,
    )


@router.post("/books-import/from-connector")
async def gst_books_import_from_connector(
    payload: Dict[str, Any],
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> Response:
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

    settings = get_settings()
    headers = _build_forward_headers(request, user, scope)
    base_url = settings.COMPLIANCE_GST_BASE_URL.rstrip("/")
    upstream_url = f"{base_url}/books-import/stage-json"
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(settings.COMPLIANCE_GST_TIMEOUT_SECONDS), follow_redirects=True) as client:
            upstream = await client.post(
                url=upstream_url,
                headers=headers,
                json=sidecar_payload,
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
    response_headers["content-encoding"] = "identity"
    decoded_content = _decode_upstream_content(
        upstream.content,
        upstream.headers.get("content-encoding"),
    )
    return Response(
        content=decoded_content,
        status_code=upstream.status_code,
        headers=response_headers,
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

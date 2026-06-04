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

    active_year = next((year for year in filtered_years if year.get("is_active")), None) or filtered_years[0]
    data["financialYears"] = filtered_years
    data["activeFinancialYearId"] = active_year.get("id")
    return json.dumps(payload, separators=(",", ":")).encode("utf-8")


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
    timeout = httpx.Timeout(900.0 if "push-portal-interactive" in target_path else 480.0 if is_interactive else settings.COMPLIANCE_GST_TIMEOUT_SECONDS)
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

from __future__ import annotations

import json
from typing import Any, Dict, Tuple

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from fastapi.concurrency import run_in_threadpool
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.database import get_db
from app.core.license_access import resolve_user_workspace
from app.core.permissions import require_entity_access
from app.core.security import LocalAuthUser, get_current_user
from app.models.company import Company
from app.models.tenancy import WorkspaceLicense
from app.services.kyc_party import assert_kyc_parties_usable, seed_kyc_party

router = APIRouter(prefix="/api/compliance/tds", tags=["Compliance - TDS"])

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


def _parse_positive_int(raw: str | None) -> int | None:
    if raw is None:
        return None
    try:
        value = int(raw)
    except (TypeError, ValueError):
        return None
    return value if value > 0 else None


def _resolve_scope(db: Session, request: Request, user: LocalAuthUser) -> Tuple[Company, WorkspaceLicense]:
    workspace = resolve_user_workspace(db=db, user_id=user.id, request=request)
    company_id = (
        _parse_positive_int(request.query_params.get("company_id"))
        or _parse_positive_int(request.headers.get("x-company-id"))
        or _parse_positive_int(request.headers.get("x-selected-company-id"))
    )
    if not company_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Select an entity first. Missing company_id.",
        )

    company = (
        db.query(Company)
        .filter(Company.id == company_id)
        .filter(Company.workspace_id == workspace.id)
        .first()
    )
    if not company:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Entity not found in selected license",
        )

    return company, workspace


def _normalize_company_role(role: str | None) -> str:
    txt = (role or "").strip().lower()
    if txt in {"super_admin", "admin"}:
        return "ADMIN"
    if txt in {"accountant", "finance", "manager"}:
        return "ACCOUNTANT"
    return "VIEWER"


def _build_forward_headers(
    request: Request,
    user: LocalAuthUser,
    company: Company,
    workspace: WorkspaceLicense,
) -> Dict[str, str]:
    blocked = HOP_BY_HOP_HEADERS.union(
        {
            "authorization",
            "x-platform-gateway-token",
            "x-workspace-id",
            "x-workspace-name",
            "x-company-id",
            "x-company-name",
            "x-company-role",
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
    forwarded["x-platform-gateway-token"] = settings.COMPLIANCE_TDS_GATEWAY_TOKEN
    forwarded["x-workspace-id"] = f"license-{workspace.id}"
    forwarded["x-workspace-name"] = workspace.license_name
    forwarded["x-company-id"] = f"entity-{company.id}"
    forwarded["x-company-name"] = company.display_name
    forwarded["x-company-role"] = _normalize_company_role(user.role)
    forwarded["x-user-id"] = f"platform-user-{user.username}"
    forwarded["x-user-name"] = user.full_name or user.username
    forwarded["x-user-email"] = user.email
    forwarded["x-user-role"] = _normalize_company_role(user.role)
    return forwarded


def _filter_query_params(request: Request) -> list[tuple[str, str]]:
    return [(key, value) for key, value in request.query_params.multi_items() if key.lower() != "company_id"]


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


def _iter_tds_party_rows(value: Any, *, limit: int = 3000):
    seen = 0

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
                "vendor_name",
                "vendor",
                "party_name",
                "deductee_name",
                "customer_name",
                "name",
                "pan",
                "vendor_pan",
                "party_pan",
                "deductee_pan",
            )
        )
        if has_party_key:
            seen += 1
            yield node
        for child in node.values():
            if isinstance(child, (dict, list)):
                yield from walk(child)

    yield from walk(value)


def _seed_tds_kyc_from_rows(
    db: Session,
    *,
    company: Company,
    rows: list[dict[str, Any]],
    party_type: str,
    source: str,
    block_usage: bool,
    usage_label: str,
) -> None:
    if not rows or not getattr(company, "workspace_id", None):
        return
    seeded = []
    seen: set[tuple[str, str, str, str]] = set()
    for row in rows:
        if party_type == "customer":
            name = row.get("customer_name") or row.get("name") or row.get("party_name")
        else:
            name = (
                row.get("vendor_name")
                or row.get("vendor")
                or row.get("party_name")
                or row.get("deductee_name")
                or row.get("name")
            )
        pan = row.get("vendor_pan") or row.get("party_pan") or row.get("deductee_pan") or row.get("pan")
        gstin = row.get("vendor_gstin") or row.get("party_gstin") or row.get("customer_gstin") or row.get("gstin")
        if not any((name, pan, gstin)):
            continue
        key = (party_type, str(name or "").strip().lower(), str(pan or "").strip().upper(), str(gstin or "").strip().upper())
        if key in seen:
            continue
        seen.add(key)
        seeded_row = seed_kyc_party(
            db,
            workspace_id=int(company.workspace_id),
            entity_id=int(company.id),
            party_type=party_type,
            legal_name=name or pan or gstin,
            gstin=gstin,
            pan=pan,
            tan=row.get("tan") or row.get("vendor_tan") or row.get("deductee_tan"),
            state=row.get("state") or row.get("place_of_supply"),
            address=row.get("address"),
            email=row.get("email"),
            mobile=row.get("mobile") or row.get("phone"),
            contact_person=row.get("contact_person"),
            source=source,
            source_reference=f"{source}:{row.get('record_key') or row.get('transaction_key') or row.get('voucher_no') or ''}"[:255],
            extra_details={
                "source_module": source,
                "tds_section": row.get("section") or row.get("tds_section"),
                "financial_year": row.get("financial_year"),
            },
        )
        if seeded_row is not None:
            seeded.append(seeded_row)
    db.commit()
    if block_usage:
        assert_kyc_parties_usable(db, usage_label=usage_label, parties=seeded)


def _kyc_seed_from_tds_request(
    db: Session,
    *,
    company: Company,
    target_path: str,
    body: bytes,
    content_type: str | None,
) -> None:
    path = target_path.strip("/").lower()
    payload = _json_body(body, content_type)
    if not payload:
        return

    rows: list[dict[str, Any]] = []
    party_type = "vendor"
    source = "tds_master"
    block_usage = False
    usage_label = "TDS usage"

    if path.startswith("masters/vendor/") or path.startswith("masters/deductee/"):
        rows = [row for row in _iter_tds_party_rows(payload.get("rows") or payload.get("payload") or payload) if isinstance(row, dict)]
        party_type = "vendor"
        source = "tds_master"
    elif path.startswith("masters/customer/"):
        rows = [row for row in _iter_tds_party_rows(payload.get("rows") or payload.get("payload") or payload) if isinstance(row, dict)]
        party_type = "customer"
        source = "tds_master"
    elif path.endswith("/commit") and path.startswith(("ingestion/transactions/", "ingestion/tds_working/", "ingestion/ledger/")):
        rows = [row for row in _iter_tds_party_rows(payload.get("rows") or payload) if isinstance(row, dict)]
        party_type = "vendor"
        source = "tds_consol"
        block_usage = True
        usage_label = "TDS ingestion commit"
    elif path == "traces/save":
        rows = [row for row in _iter_tds_party_rows(payload.get("structured_data") or payload) if isinstance(row, dict)]
        party_type = "vendor"
        source = "tds_traces"
        block_usage = True
        usage_label = "TRACES TDS import"

    _seed_tds_kyc_from_rows(
        db,
        company=company,
        rows=rows,
        party_type=party_type,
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
    # Resolve DB-backed scope in worker thread to avoid blocking ASGI event loop.
    company, workspace = await run_in_threadpool(_resolve_scope, db, request, user)
    headers = _build_forward_headers(request, user, company, workspace)
    params = _filter_query_params(request)
    body = await request.body()
    _kyc_seed_from_tds_request(
        db,
        company=company,
        target_path=target_path,
        body=body,
        content_type=request.headers.get("content-type"),
    )

    base_url = settings.COMPLIANCE_TDS_BASE_URL.rstrip("/")
    relative = target_path.strip("/")
    upstream_url = f"{base_url}/{relative}" if relative else base_url

    timeout = httpx.Timeout(settings.COMPLIANCE_TDS_TIMEOUT_SECONDS)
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
            detail=f"TDS sidecar timeout: {exc}",
        ) from exc
    except httpx.HTTPError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"TDS sidecar request failed: {exc}",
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
async def proxy_tds_root(
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(require_entity_access("compliance", "tds")),
) -> Response:
    return await _forward_request(request, "", db, user)


@router.api_route(
    "/{target_path:path}",
    methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
)
async def proxy_tds(
    target_path: str,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(require_entity_access("compliance", "tds")),
) -> Response:
    return await _forward_request(request, target_path, db, user)


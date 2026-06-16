from __future__ import annotations

from urllib.parse import urlparse

import httpx
from fastapi import APIRouter, Depends, Query, Request, Response, status
from fastapi.responses import JSONResponse
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.config import get_settings
from app.core.security import LocalAuthUser, get_current_user
from app.modules.tracker.fixed_assets import (
    get_fixed_asset_cost_centres,
    get_fixed_asset_depreciation,
    get_fixed_asset_depreciation_schedule,
    get_fixed_asset_groups,
    get_fixed_asset_items,
    get_fixed_asset_locations,
    get_fixed_asset_monthly_far,
    get_fixed_asset_schedule_iii,
    get_fixed_asset_template_payload,
    get_fixed_asset_test_payload,
    get_fixed_asset_tracker_history,
    get_fixed_asset_tracker_status,
    get_fixed_asset_useful_lives,
    get_fixed_asset_vendors,
    get_fixed_assets,
    get_fixed_assets_export,
)
from app.modules.tracker.service import (
    can_manage_tracker_entities,
    get_tracker_dashboard,
    get_tracker_tb_mock,
    list_tracker_entities,
    tracker_health_payload,
    tracker_ping_payload,
)

router = APIRouter(prefix="/api/tracker", tags=["Tracker"])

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


def _get_upstream_base_url() -> str:
    return get_settings().TRACKER_BASE_URL.rstrip("/")


def _get_configured_tracker_port() -> int:
    parsed = urlparse(_get_upstream_base_url())
    return int(parsed.port or 5201)


def _get_upstream_base_urls() -> list[str]:
    primary = _get_upstream_base_url()
    candidates = [primary]

    if "127.0.0.1" in primary:
        candidates.append(primary.replace("127.0.0.1", "localhost"))
        candidates.append(primary.replace("127.0.0.1", "host.docker.internal"))
    elif "localhost" in primary:
        candidates.append(primary.replace("localhost", "127.0.0.1"))
        candidates.append(primary.replace("localhost", "host.docker.internal"))

    deduped: list[str] = []
    for candidate in candidates:
        value = candidate.strip().rstrip("/")
        if value and value not in deduped:
            deduped.append(value)
    return deduped


def _build_forward_headers(request: Request) -> dict[str, str]:
    blocked = HOP_BY_HOP_HEADERS.union({"x-platform-gateway-token"})
    headers: dict[str, str] = {}
    for key, value in request.headers.items():
        if key.lower() in blocked:
            continue
        headers[key] = value
    headers["x-platform-gateway-token"] = get_settings().TRACKER_GATEWAY_TOKEN
    return headers


async def _forward_request(request: Request, target_path: str) -> Response:
    settings = get_settings()
    headers = _build_forward_headers(request)
    params = list(request.query_params.multi_items())
    body = await request.body()

    timeout = httpx.Timeout(settings.TRACKER_TIMEOUT_SECONDS)
    relative = target_path.strip("/")
    attempted_urls: list[str] = []
    connection_errors: list[str] = []
    timeout_errors: list[str] = []

    async with httpx.AsyncClient(timeout=timeout, follow_redirects=True) as client:
        for base_url in _get_upstream_base_urls():
            upstream_url = f"{base_url}/{relative}" if relative else base_url
            attempted_urls.append(upstream_url)
            try:
                upstream = await client.request(
                    method=request.method,
                    url=upstream_url,
                    headers=headers,
                    params=params,
                    content=body if body else None,
                )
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
            except httpx.TimeoutException as exc:
                timeout_errors.append(f"{upstream_url} ({exc})")
            except httpx.HTTPError as exc:
                connection_errors.append(f"{upstream_url} ({exc})")

    if timeout_errors and not connection_errors:
        return JSONResponse(
            status_code=status.HTTP_504_GATEWAY_TIMEOUT,
            content={
                "error": "Tracker backend timeout",
                "attempted": attempted_urls,
                "details": timeout_errors,
            },
        )
    return JSONResponse(
        status_code=status.HTTP_502_BAD_GATEWAY,
        content={
            "error": "Tracker backend unavailable: all connection attempts failed",
            "attempted": attempted_urls,
            "details": connection_errors + timeout_errors,
        },
    )


@router.get("/health")
def tracker_health() -> dict:
    return tracker_health_payload(_get_configured_tracker_port())


@router.get("/ping")
def tracker_ping() -> dict:
    return tracker_ping_payload()


@router.get("/entities")
def tracker_entities(
    response: Response,
    status_filter: str | None = Query(default=None, alias="status"),
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> list[dict]:
    response.headers["x-entity-can-manage"] = "true" if can_manage_tracker_entities(current_user) else "false"
    return list_tracker_entities(db, current_user, status_filter=status_filter)


@router.get("/dashboard")
def tracker_dashboard(
    entity_id: str | None = None,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> dict:
    return get_tracker_dashboard(db, current_user, entity_id=entity_id)


@router.get("/validation/tb-mock")
def tracker_validation_tb_mock(
    entity_id: str | None = None,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> dict:
    return get_tracker_tb_mock(db, current_user, entity_id=entity_id)


@router.get("/fixed-assets/test")
def tracker_fixed_asset_test() -> dict:
    return get_fixed_asset_test_payload()


@router.get("/fixed-assets/assets")
def tracker_fixed_assets(
    entity_id: str | None = None,
    method: str | None = None,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> list[dict]:
    return get_fixed_assets(db, current_user, entity_id=entity_id, method=method)


@router.get("/fixed-assets/export")
def tracker_fixed_assets_export(
    entity_id: str | None = None,
    method: str | None = None,
    search: str | None = None,
    category: str | None = None,
    status_filter: str | None = Query(default=None, alias="status"),
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> dict:
    return get_fixed_assets_export(
        db,
        current_user,
        entity_id=entity_id,
        method=method,
        search=search,
        category=category,
        status_filter=status_filter,
    )


@router.get("/fixed-assets/template")
def tracker_fixed_assets_template() -> dict:
    return get_fixed_asset_template_payload()


@router.get("/fixed-assets/assets/{asset_code}/depreciation")
def tracker_fixed_asset_depreciation(
    asset_code: str,
    entity_id: str | None = None,
    method: str | None = None,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> Response:
    payload = get_fixed_asset_depreciation(
        db,
        current_user,
        entity_id=entity_id,
        asset_code=asset_code,
        method=method,
    )
    if payload is None:
        return JSONResponse(status_code=status.HTTP_404_NOT_FOUND, content={"success": False, "message": "Asset not found"})
    return JSONResponse(content=payload)


@router.get("/fixed-assets/depreciation-schedule")
def tracker_fixed_asset_depreciation_schedule(
    entity_id: str | None = None,
    method: str | None = None,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> dict:
    return get_fixed_asset_depreciation_schedule(db, current_user, entity_id=entity_id, method=method)


@router.get("/fixed-assets/reports/monthly-far")
def tracker_fixed_asset_monthly_far(
    entity_id: str | None = None,
    month: str | None = None,
    year: str | None = None,
    method: str | None = None,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> Response:
    try:
        parsed_month = int(str(month or "").strip())
        parsed_year = int(str(year or "").strip())
    except ValueError:
        parsed_month = 0
        parsed_year = 0
    if parsed_month < 1 or parsed_month > 12 or parsed_year < 1900:
        return JSONResponse(
            status_code=status.HTTP_400_BAD_REQUEST,
            content={"success": False, "message": "Valid month (1-12) and year are required."},
        )
    return JSONResponse(
        content=get_fixed_asset_monthly_far(
            db,
            current_user,
            entity_id=entity_id,
            month=parsed_month,
            year=parsed_year,
            method=method,
        )
    )


@router.get("/fixed-assets/reports/schedule-iii")
def tracker_fixed_asset_schedule_iii(
    entity_id: str | None = None,
    method: str | None = None,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> dict:
    return get_fixed_asset_schedule_iii(db, current_user, entity_id=entity_id, method=method)


@router.get("/fixed-assets/tracker-status")
def tracker_fixed_asset_status(
    entity_id: str | None = None,
    method: str | None = None,
    status_filter: str | None = Query(default=None, alias="status"),
    category: str | None = None,
    location: str | None = None,
    condition: str | None = None,
    assigned_to: str | None = Query(default=None, alias="assignedTo"),
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> dict:
    return get_fixed_asset_tracker_status(
        db,
        current_user,
        entity_id=entity_id,
        method=method,
        status_filter=status_filter,
        category=category,
        location=location,
        condition=condition,
        assigned_to=assigned_to,
    )


@router.get("/fixed-assets/tracker-status/{asset_id}/history")
def tracker_fixed_asset_status_history(
    asset_id: str,
    entity_id: str | None = None,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> dict:
    return get_fixed_asset_tracker_history(db, current_user, entity_id=entity_id, asset_id=asset_id)


@router.get("/fixed-assets/masters/useful-life")
def tracker_fixed_asset_useful_lives(
    entity_id: str | None = None,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> list[dict]:
    return get_fixed_asset_useful_lives(db, current_user, entity_id=entity_id)


@router.get("/fixed-assets/masters/groups")
def tracker_fixed_asset_groups(
    entity_id: str | None = None,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> list[dict]:
    return get_fixed_asset_groups(db, current_user, entity_id=entity_id)


@router.get("/fixed-assets/masters/items")
def tracker_fixed_asset_items(
    entity_id: str | None = None,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> list[dict]:
    return get_fixed_asset_items(db, current_user, entity_id=entity_id)


@router.get("/fixed-assets/masters/vendors")
def tracker_fixed_asset_vendors(
    entity_id: str | None = None,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> list[dict]:
    return get_fixed_asset_vendors(db, current_user, entity_id=entity_id)


@router.get("/fixed-assets/masters/locations")
def tracker_fixed_asset_locations(
    entity_id: str | None = None,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> list[dict]:
    return get_fixed_asset_locations(db, current_user, entity_id=entity_id)


@router.get("/fixed-assets/masters/cost-centres")
def tracker_fixed_asset_cost_centres(
    entity_id: str | None = None,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> list[dict]:
    return get_fixed_asset_cost_centres(db, current_user, entity_id=entity_id)


@router.api_route(
    "",
    methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
)
async def proxy_tracker_root(request: Request) -> Response:
    return await _forward_request(request, "")


@router.api_route(
    "/{target_path:path}",
    methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
)
async def proxy_tracker(target_path: str, request: Request) -> Response:
    return await _forward_request(request, target_path)

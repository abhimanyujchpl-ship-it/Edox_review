from __future__ import annotations

from urllib.parse import urlparse

import httpx
from fastapi import APIRouter, Depends, Query, Request, Response, status
from fastapi.responses import JSONResponse
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.config import get_settings
from app.core.security import LocalAuthUser, get_current_user
from app.modules.tracker.service import (
    can_manage_tracker_entities,
    get_tracker_dashboard,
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

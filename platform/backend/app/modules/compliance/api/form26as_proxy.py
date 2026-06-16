from __future__ import annotations

import httpx
from fastapi import APIRouter, Request, Response, status
from fastapi.responses import JSONResponse

from app.core.config import get_settings

router = APIRouter(prefix="/api/compliance_26as", tags=["Compliance - 26AS"])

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
    settings = get_settings()
    return settings.COMPLIANCE_26AS_BASE_URL.rstrip("/")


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
        if not value or value in deduped:
            continue
        deduped.append(value)
    return deduped


def _build_forward_headers(request: Request) -> dict[str, str]:
    blocked = HOP_BY_HOP_HEADERS.union({"x-platform-gateway-token"})
    forwarded: dict[str, str] = {}
    for key, value in request.headers.items():
        if key.lower() in blocked:
            continue
        forwarded[key] = value
    forwarded["x-platform-gateway-token"] = get_settings().COMPLIANCE_26AS_GATEWAY_TOKEN
    return forwarded


async def _forward_request(request: Request, target_path: str) -> Response:
    settings = get_settings()
    headers = _build_forward_headers(request)
    params = list(request.query_params.multi_items())
    body = await request.body()

    timeout = httpx.Timeout(settings.COMPLIANCE_26AS_TIMEOUT_SECONDS)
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
                "error": "26AS backend timeout",
                "attempted": attempted_urls,
                "details": timeout_errors,
            },
        )
    details = connection_errors + timeout_errors
    return JSONResponse(
        status_code=status.HTTP_502_BAD_GATEWAY,
        content={
            "error": "26AS backend unavailable: All connection attempts failed",
            "attempted": attempted_urls,
            "details": details,
        },
    )


@router.api_route(
    "",
    methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
)
async def proxy_26as_root(request: Request) -> Response:
    return await _forward_request(request, "")


@router.api_route(
    "/{target_path:path}",
    methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
)
async def proxy_26as(target_path: str, request: Request) -> Response:
    return await _forward_request(request, target_path)

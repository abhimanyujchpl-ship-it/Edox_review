from __future__ import annotations

from urllib.parse import urlparse

import httpx
from fastapi import APIRouter, Body, Depends, Query, Request, Response, status
from fastapi.encoders import jsonable_encoder
from fastapi.responses import JSONResponse
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.config import get_settings
from app.core.security import LocalAuthUser, get_current_user
from app.modules.tracker.fixed_assets import (
    FixedAssetServiceError,
    add_fixed_asset_asset,
    add_fixed_asset_attachment,
    add_fixed_asset_cost_centre,
    add_fixed_asset_group,
    add_fixed_asset_item,
    add_fixed_asset_location,
    add_fixed_asset_useful_life,
    add_fixed_asset_vendor,
    delete_fixed_asset_asset,
    delete_fixed_asset_group,
    delete_fixed_asset_item,
    delete_fixed_asset_useful_life,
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
    import_fixed_asset_assets,
    update_fixed_asset_asset,
    update_fixed_asset_tracker_status,
    update_fixed_asset_group,
    update_fixed_asset_item,
    update_fixed_asset_useful_life,
)
from app.modules.tracker.generic_modules import (
    TrackerModuleError,
    add_module_attachment,
    create_module_record,
    delete_module_record,
    delete_module_upload_batch,
    get_module_record,
    get_module_upload_batch,
    import_module_rows,
    list_module_records,
    list_module_upload_batches,
    preview_module_import,
    update_module_record,
)
from app.modules.tracker.rent import (
    RentServiceError,
    add_rent_attachment,
    create_rent,
    delete_rent,
    delete_rent_upload_batch,
    get_rent,
    get_rent_upload_batch,
    import_rent_rows,
    list_rent_upload_batches,
    list_rents,
    preview_rent_import,
    update_rent,
)
from app.modules.tracker.service import (
    can_manage_tracker_entities,
    create_tracker_entity,
    deactivate_tracker_entity,
    get_tracker_dashboard,
    get_tracker_tb_mock,
    list_tracker_entities,
    tracker_health_payload,
    tracker_ping_payload,
    update_tracker_entity,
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


def _fixed_asset_service_error_response(error: FixedAssetServiceError) -> JSONResponse:
    return JSONResponse(
        status_code=error.status_code,
        content={"success": False, "message": error.message},
    )


def _rent_service_error_response(error: RentServiceError) -> JSONResponse:
    content: dict[str, object] = {"detail": error.message}
    if error.details:
        content["details"] = error.details
    return JSONResponse(status_code=error.status_code, content=content)


def _tracker_module_error_response(error: TrackerModuleError) -> JSONResponse:
    content: dict[str, object] = {"detail": error.message}
    if error.details:
        content["details"] = error.details
    return JSONResponse(status_code=error.status_code, content=content)


def _json_response(content: object, *, status_code: int = status.HTTP_200_OK) -> JSONResponse:
    return JSONResponse(status_code=status_code, content=jsonable_encoder(content))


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


@router.post("/entities")
def tracker_create_entity(
    payload: dict | None = Body(default=None),
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> Response:
    return _json_response(create_tracker_entity(db, current_user, payload=payload), status_code=status.HTTP_201_CREATED)


@router.put("/entities/{entity_id}")
def tracker_update_entity(
    entity_id: str,
    payload: dict | None = Body(default=None),
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> dict:
    return update_tracker_entity(db, current_user, entity_id=entity_id, payload=payload)


@router.delete("/entities/{entity_id}")
def tracker_deactivate_entity(
    entity_id: str,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> dict:
    return deactivate_tracker_entity(db, current_user, entity_id=entity_id)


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


@router.post("/rent/import/preview")
def tracker_preview_rent_import(
    entity_id: str | None = None,
    payload: dict | None = Body(default=None),
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> Response:
    try:
        return _json_response(preview_rent_import(db, current_user, entity_id=entity_id, payload=payload))
    except RentServiceError as exc:
        return _rent_service_error_response(exc)


@router.post("/rent/import")
def tracker_import_rent(
    entity_id: str | None = None,
    payload: dict | None = Body(default=None),
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> Response:
    try:
        return _json_response(import_rent_rows(db, current_user, entity_id=entity_id, payload=payload))
    except RentServiceError as exc:
        return _rent_service_error_response(exc)


@router.get("/rent/upload-batches")
def tracker_list_rent_upload_batches(
    entity_id: str | None = None,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> Response:
    try:
        return _json_response(list_rent_upload_batches(db, current_user, entity_id=entity_id))
    except RentServiceError as exc:
        return _rent_service_error_response(exc)


@router.get("/rent/upload-batches/{batch_id}")
def tracker_get_rent_upload_batch(
    batch_id: str,
    entity_id: str | None = None,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> Response:
    try:
        return _json_response(get_rent_upload_batch(db, current_user, entity_id=entity_id, batch_id=batch_id))
    except RentServiceError as exc:
        return _rent_service_error_response(exc)


@router.delete("/rent/upload-batches/{batch_id}")
def tracker_delete_rent_upload_batch(
    batch_id: str,
    entity_id: str | None = None,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> Response:
    try:
        return _json_response(delete_rent_upload_batch(db, current_user, entity_id=entity_id, batch_id=batch_id))
    except RentServiceError as exc:
        return _rent_service_error_response(exc)


@router.get("/rent")
def tracker_list_rents(
    entity_id: str | None = None,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> Response:
    try:
        return _json_response(list_rents(db, current_user, entity_id=entity_id))
    except RentServiceError as exc:
        return _rent_service_error_response(exc)


@router.post("/rent")
def tracker_create_rent(
    entity_id: str | None = None,
    payload: dict | None = Body(default=None),
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> Response:
    try:
        saved = create_rent(db, current_user, entity_id=entity_id, payload=payload)
    except RentServiceError as exc:
        return _rent_service_error_response(exc)
    return _json_response(saved, status_code=status.HTTP_201_CREATED)


@router.get("/rent/{rent_id}")
def tracker_get_rent(
    rent_id: str,
    entity_id: str | None = None,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> Response:
    try:
        return _json_response(get_rent(db, current_user, entity_id=entity_id, rent_id=rent_id))
    except RentServiceError as exc:
        return _rent_service_error_response(exc)


@router.put("/rent/{rent_id}")
def tracker_update_rent(
    rent_id: str,
    entity_id: str | None = None,
    payload: dict | None = Body(default=None),
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> Response:
    try:
        updated = update_rent(db, current_user, entity_id=entity_id, rent_id=rent_id, payload=payload)
    except RentServiceError as exc:
        return _rent_service_error_response(exc)
    return _json_response(updated)


@router.delete("/rent/{rent_id}")
def tracker_delete_rent(
    rent_id: str,
    entity_id: str | None = None,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> Response:
    try:
        deleted = delete_rent(db, current_user, entity_id=entity_id, rent_id=rent_id)
    except RentServiceError as exc:
        return _rent_service_error_response(exc)
    return _json_response(deleted)


@router.post("/rent/{rent_id}/attachments")
def tracker_add_rent_attachment(
    rent_id: str,
    entity_id: str | None = None,
    payload: dict | None = Body(default=None),
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> Response:
    try:
        updated = add_rent_attachment(db, current_user, entity_id=entity_id, rent_id=rent_id, payload=payload)
    except RentServiceError as exc:
        return _rent_service_error_response(exc)
    return _json_response(updated)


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


@router.post("/fixed-assets/assets")
def tracker_add_fixed_asset_asset(
    entity_id: str | None = None,
    payload: dict | None = Body(default=None),
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> Response:
    try:
        saved = add_fixed_asset_asset(db, current_user, entity_id=entity_id, payload=payload)
    except FixedAssetServiceError as exc:
        return _fixed_asset_service_error_response(exc)
    return _json_response({"message": "Asset added successfully", "data": saved}, status_code=status.HTTP_201_CREATED)


@router.post("/fixed-assets/import")
@router.post("/fixed-assets/assets/import")
def tracker_import_fixed_asset_assets(
    entity_id: str | None = None,
    payload: dict | None = Body(default=None),
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> Response:
    try:
        result = import_fixed_asset_assets(db, current_user, entity_id=entity_id, payload=payload)
    except FixedAssetServiceError as exc:
        return _fixed_asset_service_error_response(exc)
    return _json_response(result)


@router.put("/fixed-assets/assets/{asset_id}")
def tracker_update_fixed_asset_asset(
    asset_id: str,
    entity_id: str | None = None,
    payload: dict | None = Body(default=None),
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> Response:
    try:
        updated = update_fixed_asset_asset(db, current_user, entity_id=entity_id, asset_id=asset_id, payload=payload)
    except FixedAssetServiceError as exc:
        return _fixed_asset_service_error_response(exc)
    if not updated:
        return JSONResponse(status_code=status.HTTP_404_NOT_FOUND, content={"success": False, "message": "Asset not found"})
    return _json_response({"success": True, "data": updated})


@router.delete("/fixed-assets/assets/{asset_id}")
def tracker_delete_fixed_asset_asset(
    asset_id: str,
    entity_id: str | None = None,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> Response:
    deleted = delete_fixed_asset_asset(db, current_user, entity_id=entity_id, asset_id=asset_id)
    if not deleted:
        return JSONResponse(status_code=status.HTTP_404_NOT_FOUND, content={"success": False, "message": "Asset not found"})
    return _json_response({"success": True, "message": "Asset deleted"})


@router.post("/fixed-assets/assets/{asset_id}/attachments")
def tracker_add_fixed_asset_attachment(
    asset_id: str,
    entity_id: str | None = None,
    payload: dict | None = Body(default=None),
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> Response:
    try:
        updated = add_fixed_asset_attachment(db, current_user, entity_id=entity_id, asset_id=asset_id, payload=payload)
    except FixedAssetServiceError as exc:
        return _fixed_asset_service_error_response(exc)
    if not updated:
        return JSONResponse(status_code=status.HTTP_404_NOT_FOUND, content={"success": False, "message": "Asset not found"})
    return _json_response({"success": True, "data": updated})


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


@router.put("/fixed-assets/tracker-status/{asset_id}")
def tracker_update_fixed_asset_status(
    asset_id: str,
    entity_id: str | None = None,
    payload: dict | None = Body(default=None),
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> Response:
    updated = update_fixed_asset_tracker_status(db, current_user, entity_id=entity_id, asset_id=asset_id, payload=payload)
    if not updated:
        return JSONResponse(status_code=status.HTTP_404_NOT_FOUND, content={"success": False, "message": "Asset not found"})
    return _json_response({"success": True, "data": updated})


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


@router.post("/fixed-assets/masters/useful-life")
def tracker_add_fixed_asset_useful_life(
    entity_id: str | None = None,
    payload: dict | None = Body(default=None),
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> Response:
    try:
        saved = add_fixed_asset_useful_life(db, current_user, entity_id=entity_id, payload=payload)
    except FixedAssetServiceError as exc:
        return _fixed_asset_service_error_response(exc)
    return JSONResponse(status_code=status.HTTP_201_CREATED, content={"message": "Useful life added successfully", "data": saved})


@router.put("/fixed-assets/masters/useful-life/{useful_life_id}")
def tracker_update_fixed_asset_useful_life(
    useful_life_id: str,
    entity_id: str | None = None,
    payload: dict | None = Body(default=None),
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> Response:
    try:
        updated = update_fixed_asset_useful_life(
            db,
            current_user,
            entity_id=entity_id,
            useful_life_id=useful_life_id,
            payload=payload,
        )
    except FixedAssetServiceError as exc:
        return _fixed_asset_service_error_response(exc)
    if not updated:
        return JSONResponse(status_code=status.HTTP_404_NOT_FOUND, content={"success": False, "message": "Useful life not found"})
    return JSONResponse(content={"success": True, "data": updated})


@router.delete("/fixed-assets/masters/useful-life/{useful_life_id}")
def tracker_delete_fixed_asset_useful_life(
    useful_life_id: str,
    entity_id: str | None = None,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> Response:
    deleted = delete_fixed_asset_useful_life(db, current_user, entity_id=entity_id, useful_life_id=useful_life_id)
    if not deleted:
        return JSONResponse(status_code=status.HTTP_404_NOT_FOUND, content={"success": False, "message": "Useful life not found"})
    return JSONResponse(content={"success": True})


@router.get("/fixed-assets/masters/groups")
def tracker_fixed_asset_groups(
    entity_id: str | None = None,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> list[dict]:
    return get_fixed_asset_groups(db, current_user, entity_id=entity_id)


@router.post("/fixed-assets/masters/groups")
def tracker_add_fixed_asset_group(
    entity_id: str | None = None,
    payload: dict | None = Body(default=None),
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> Response:
    try:
        saved = add_fixed_asset_group(db, current_user, entity_id=entity_id, payload=payload)
    except FixedAssetServiceError as exc:
        return _fixed_asset_service_error_response(exc)
    return JSONResponse(status_code=status.HTTP_201_CREATED, content={"message": "Group added successfully", "data": saved})


@router.put("/fixed-assets/masters/groups/{group_id}")
def tracker_update_fixed_asset_group(
    group_id: str,
    entity_id: str | None = None,
    payload: dict | None = Body(default=None),
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> Response:
    try:
        updated = update_fixed_asset_group(db, current_user, entity_id=entity_id, group_id=group_id, payload=payload)
    except FixedAssetServiceError as exc:
        return _fixed_asset_service_error_response(exc)
    if not updated:
        return JSONResponse(status_code=status.HTTP_404_NOT_FOUND, content={"success": False, "message": "Class of assets not found"})
    return JSONResponse(content={"success": True, "data": updated})


@router.delete("/fixed-assets/masters/groups/{group_id}")
def tracker_delete_fixed_asset_group(
    group_id: str,
    entity_id: str | None = None,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> Response:
    deleted = delete_fixed_asset_group(db, current_user, entity_id=entity_id, group_id=group_id)
    if not deleted:
        return JSONResponse(status_code=status.HTTP_404_NOT_FOUND, content={"success": False, "message": "Class of assets not found"})
    return JSONResponse(content={"success": True})


@router.get("/fixed-assets/masters/items")
def tracker_fixed_asset_items(
    entity_id: str | None = None,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> list[dict]:
    return get_fixed_asset_items(db, current_user, entity_id=entity_id)


@router.post("/fixed-assets/masters/items")
def tracker_add_fixed_asset_item(
    entity_id: str | None = None,
    payload: dict | None = Body(default=None),
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> Response:
    try:
        saved = add_fixed_asset_item(db, current_user, entity_id=entity_id, payload=payload)
    except FixedAssetServiceError as exc:
        return _fixed_asset_service_error_response(exc)
    return JSONResponse(status_code=status.HTTP_201_CREATED, content={"message": "Item added successfully", "data": saved})


@router.put("/fixed-assets/masters/items/{item_id}")
def tracker_update_fixed_asset_item(
    item_id: str,
    entity_id: str | None = None,
    payload: dict | None = Body(default=None),
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> Response:
    updated = update_fixed_asset_item(db, current_user, entity_id=entity_id, item_id=item_id, payload=payload)
    if not updated:
        return JSONResponse(status_code=status.HTTP_404_NOT_FOUND, content={"success": False, "message": "Group of assets not found"})
    return JSONResponse(content={"success": True, "data": updated})


@router.delete("/fixed-assets/masters/items/{item_id}")
def tracker_delete_fixed_asset_item(
    item_id: str,
    entity_id: str | None = None,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> Response:
    deleted = delete_fixed_asset_item(db, current_user, entity_id=entity_id, item_id=item_id)
    if not deleted:
        return JSONResponse(status_code=status.HTTP_404_NOT_FOUND, content={"success": False, "message": "Group of assets not found"})
    return JSONResponse(content={"success": True})


@router.get("/fixed-assets/masters/vendors")
def tracker_fixed_asset_vendors(
    entity_id: str | None = None,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> list[dict]:
    return get_fixed_asset_vendors(db, current_user, entity_id=entity_id)


@router.post("/fixed-assets/masters/vendors")
def tracker_add_fixed_asset_vendor(
    entity_id: str | None = None,
    payload: dict | None = Body(default=None),
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> Response:
    try:
        saved = add_fixed_asset_vendor(db, current_user, entity_id=entity_id, payload=payload)
    except FixedAssetServiceError as exc:
        return _fixed_asset_service_error_response(exc)
    return JSONResponse(status_code=status.HTTP_201_CREATED, content={"message": "Vendor added successfully", "data": saved})


@router.get("/fixed-assets/masters/locations")
def tracker_fixed_asset_locations(
    entity_id: str | None = None,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> list[dict]:
    return get_fixed_asset_locations(db, current_user, entity_id=entity_id)


@router.post("/fixed-assets/masters/locations")
def tracker_add_fixed_asset_location(
    entity_id: str | None = None,
    payload: dict | None = Body(default=None),
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> Response:
    try:
        saved = add_fixed_asset_location(db, current_user, entity_id=entity_id, payload=payload)
    except FixedAssetServiceError as exc:
        return _fixed_asset_service_error_response(exc)
    return JSONResponse(status_code=status.HTTP_201_CREATED, content={"message": "Location added successfully", "data": saved})


@router.get("/fixed-assets/masters/cost-centres")
def tracker_fixed_asset_cost_centres(
    entity_id: str | None = None,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> list[dict]:
    return get_fixed_asset_cost_centres(db, current_user, entity_id=entity_id)


@router.post("/fixed-assets/masters/cost-centres")
def tracker_add_fixed_asset_cost_centre(
    entity_id: str | None = None,
    payload: dict | None = Body(default=None),
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> Response:
    try:
        saved = add_fixed_asset_cost_centre(db, current_user, entity_id=entity_id, payload=payload)
    except FixedAssetServiceError as exc:
        return _fixed_asset_service_error_response(exc)
    return JSONResponse(status_code=status.HTTP_201_CREATED, content={"message": "Cost centre added successfully", "data": saved})


@router.post("/{module_key}/import/preview")
def tracker_preview_module_import(
    module_key: str,
    entity_id: str | None = None,
    payload: dict | None = Body(default=None),
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> Response:
    try:
        return _json_response(preview_module_import(db, current_user, module_key=module_key, entity_id=entity_id, payload=payload))
    except TrackerModuleError as exc:
        return _tracker_module_error_response(exc)


@router.post("/{module_key}/import")
def tracker_import_module(
    module_key: str,
    entity_id: str | None = None,
    payload: dict | None = Body(default=None),
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> Response:
    try:
        return _json_response(import_module_rows(db, current_user, module_key=module_key, entity_id=entity_id, payload=payload))
    except TrackerModuleError as exc:
        return _tracker_module_error_response(exc)


@router.get("/{module_key}/upload-batches")
def tracker_list_module_upload_batches(
    module_key: str,
    entity_id: str | None = None,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> Response:
    try:
        return _json_response(list_module_upload_batches(db, current_user, module_key=module_key, entity_id=entity_id))
    except TrackerModuleError as exc:
        return _tracker_module_error_response(exc)


@router.get("/{module_key}/upload-batches/{batch_id}")
def tracker_get_module_upload_batch(
    module_key: str,
    batch_id: str,
    entity_id: str | None = None,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> Response:
    try:
        return _json_response(get_module_upload_batch(db, current_user, module_key=module_key, entity_id=entity_id, batch_id=batch_id))
    except TrackerModuleError as exc:
        return _tracker_module_error_response(exc)


@router.delete("/{module_key}/upload-batches/{batch_id}")
def tracker_delete_module_upload_batch(
    module_key: str,
    batch_id: str,
    entity_id: str | None = None,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> Response:
    try:
        return _json_response(delete_module_upload_batch(db, current_user, module_key=module_key, entity_id=entity_id, batch_id=batch_id))
    except TrackerModuleError as exc:
        return _tracker_module_error_response(exc)


@router.get("/{module_key}")
def tracker_list_module_records(
    module_key: str,
    entity_id: str | None = None,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> Response:
    try:
        return _json_response(list_module_records(db, current_user, module_key=module_key, entity_id=entity_id))
    except TrackerModuleError as exc:
        return _tracker_module_error_response(exc)


@router.post("/{module_key}")
def tracker_create_module_record(
    module_key: str,
    entity_id: str | None = None,
    payload: dict | None = Body(default=None),
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> Response:
    try:
        return _json_response(
            create_module_record(db, current_user, module_key=module_key, entity_id=entity_id, payload=payload),
            status_code=status.HTTP_201_CREATED,
        )
    except TrackerModuleError as exc:
        return _tracker_module_error_response(exc)


@router.get("/{module_key}/{record_id}")
def tracker_get_module_record(
    module_key: str,
    record_id: str,
    entity_id: str | None = None,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> Response:
    try:
        return _json_response(get_module_record(db, current_user, module_key=module_key, entity_id=entity_id, record_id=record_id))
    except TrackerModuleError as exc:
        return _tracker_module_error_response(exc)


@router.put("/{module_key}/{record_id}")
def tracker_update_module_record(
    module_key: str,
    record_id: str,
    entity_id: str | None = None,
    payload: dict | None = Body(default=None),
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> Response:
    try:
        return _json_response(update_module_record(db, current_user, module_key=module_key, entity_id=entity_id, record_id=record_id, payload=payload))
    except TrackerModuleError as exc:
        return _tracker_module_error_response(exc)


@router.delete("/{module_key}/{record_id}")
def tracker_delete_module_record(
    module_key: str,
    record_id: str,
    entity_id: str | None = None,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> Response:
    try:
        return _json_response(delete_module_record(db, current_user, module_key=module_key, entity_id=entity_id, record_id=record_id))
    except TrackerModuleError as exc:
        return _tracker_module_error_response(exc)


@router.post("/{module_key}/{record_id}/attachments")
def tracker_add_module_attachment(
    module_key: str,
    record_id: str,
    entity_id: str | None = None,
    payload: dict | None = Body(default=None),
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> Response:
    try:
        return _json_response(add_module_attachment(db, current_user, module_key=module_key, entity_id=entity_id, record_id=record_id, payload=payload))
    except TrackerModuleError as exc:
        return _tracker_module_error_response(exc)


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

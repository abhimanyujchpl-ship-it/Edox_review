from __future__ import annotations

import importlib.util
from pathlib import Path

from fastapi import APIRouter, HTTPException, Query
from fastapi import Depends
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel, Field
from app.core.security import LocalAuthUser, get_current_user

services_file = Path(__file__).resolve().parents[1] / "services" / "traces_service.py"
spec = importlib.util.spec_from_file_location("external_connectors_traces_service", services_file)
if spec is None or spec.loader is None:
    raise RuntimeError(f"Unable to load traces service module from {services_file}")
traces_service_module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(traces_service_module)

router = APIRouter(prefix="/api/external-connectors", tags=["External Connectors"])


class TracesLoginRequest(BaseModel):
    entity_id: str = Field(..., min_length=1)
    tanNumber: str | None = None
    panNumber: str | None = None
    sessionType: str | None = None


class TracesSubmitLoginRequest(BaseModel):
    entity_id: str = Field(..., min_length=1)
    tanNumber: str | None = None
    panNumber: str | None = None
    sessionType: str | None = None
    password: str = Field(..., min_length=1)
    captchaValue: str = Field(..., min_length=1)


class TracesTaxpayerTaxCreditRequest(BaseModel):
    entity_id: str = Field(..., min_length=1)
    userId: str | None = None
    sessionType: str = "taxpayer"
    assessmentYear: str = Field(..., min_length=1)
    assessmentYearLabel: str | None = None
    viewType: str = "HTML"


class TracesDownloadsFetchRequest(BaseModel):
    entity_id: str = Field(..., min_length=1)
    sessionType: str | None = None
    mode: str = "viewAll"
    request_number: str | None = None
    from_date: str | None = None
    to_date: str | None = None
    financial_year: str | None = None
    quarter: str | None = None
    form_type: str | None = None
    download_type: str | None = None


class TracesDownloadActionRequest(BaseModel):
    entity_id: str | None = None
    entityId: str | None = None
    sessionType: str | None = None
    id: int
    request_number: str | None = None
    requestNumber: str | None = None
    userId: str | None = None
    row: dict | None = None


class TracesSelectRowRequest(BaseModel):
    entity_id: str | None = None
    entityId: str | None = None
    sessionType: str | None = None
    request_number: str | None = None
    requestNumber: str | None = None
    userId: str | None = None
    row: dict | None = None
    id: int | None = None


def _resolve_traces_entity_id(payload) -> str:
    entity_id = str(getattr(payload, "entity_id", None) or getattr(payload, "entityId", None) or "").strip()
    if not entity_id:
        raise HTTPException(status_code=400, detail="entity_id is required")
    return entity_id


class TracesLogoutRequest(BaseModel):
    entity_id: str = Field(..., min_length=1)
    sessionType: str | None = None


class TracesEntityRequest(BaseModel):
    entity_id: str = Field(..., min_length=1)
    sessionType: str | None = None


class TracesStatementsFetchRequest(BaseModel):
    entity_id: str = Field(..., min_length=1)
    mode: str = "viewAll"
    token_number: str | None = None
    financial_year: str | None = None
    quarter: str | None = None
    form_type: str | None = None
    status: str | None = None
    statement_status: str | None = None


class TracesRequestNumberFetchRequest(BaseModel):
    entity_id: str = Field(..., min_length=1)
    request_number: str = Field(..., min_length=1)


class TracesDateRangeFetchRequest(BaseModel):
    entity_id: str = Field(..., min_length=1)
    from_date: str = Field(..., min_length=1)
    to_date: str = Field(..., min_length=1)


@router.get("/health")
def health() -> dict:
    return {"status": "ok", "module": "external-connectors"}


@router.get("/traces/status/{entity_id}")
def traces_status(
    entity_id: str,
    session_type: str = Query("deductor", alias="sessionType"),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> dict:
    resolved_entity_id = (entity_id or "").strip()
    if not resolved_entity_id:
        raise HTTPException(status_code=400, detail="entity_id is required")

    try:
        return traces_service_module.fast_session_status(resolved_entity_id, user_id=current_user.id, session_type=session_type)
    except Exception as error:
        print(f"[traces][api] status failed, returning INACTIVE fallback: entity={resolved_entity_id}, user={current_user.id}, error={error}")
        return {
            "entityId": resolved_entity_id,
            "tanNumber": None,
            "sessionStatus": "INACTIVE",
            "lastLoginAt": None,
            "hasValidSession": False,
            "complianceReady": False,
            "sessionType": session_type,
        }


@router.post("/traces/login")
def traces_login(payload: TracesLoginRequest, current_user: LocalAuthUser = Depends(get_current_user)) -> dict:
    try:
        tan_number = payload.tanNumber.strip().upper() if payload.tanNumber else None
        pan_number = payload.panNumber.strip().upper() if payload.panNumber else None
        result = traces_service_module.login(
            payload.entity_id.strip(),
            tan_number,
            user_id=current_user.id,
            session_type=payload.sessionType,
            pan_number=pan_number,
        )
        if not result.get("success"):
            status_code = int(result.get("status_code") or 400)
            raise HTTPException(status_code=status_code, detail=result.get("error") or "TRACES login failed")
        return result
    except HTTPException:
        raise
    except FileNotFoundError as error:
        raise HTTPException(status_code=500, detail=str(error)) from error
    except PermissionError as error:
        raise HTTPException(status_code=403, detail=str(error)) from error
    except Exception as error:
        raise HTTPException(status_code=500, detail=f"Failed to start TRACES automation: {error}") from error


@router.post("/traces/downloads/fetch")
def traces_downloads_fetch(payload: TracesDownloadsFetchRequest, current_user: LocalAuthUser = Depends(get_current_user)) -> dict:
    try:
        result = traces_service_module.fetch_downloads(payload.entity_id.strip(), payload.model_dump(), user_id=current_user.id)
    except Exception as error:
        print(f"[traces][api][downloads-fetch] non-fatal fallback: entity={payload.entity_id}, user={current_user.id}, error={error}")
        try:
            result = traces_service_module.get_downloads_cache(payload.entity_id.strip(), user_id=current_user.id, session_type=payload.sessionType)
            rows = result.get("rows") or []
            return {"success": True, "source": "DB_CACHE", "rows": rows, "count": len(rows), "cachedOnly": True}
        except Exception as cache_error:
            print(f"[traces][api][downloads-fetch] cache fallback failed: entity={payload.entity_id}, user={current_user.id}, error={cache_error}")
            return {"success": True, "source": "DB_CACHE", "rows": [], "count": 0, "cachedOnly": True}
    if not result.get("success"):
        status_code = int(result.get("status_code") or 400)
        raise HTTPException(status_code=status_code, detail=result.get("error") or result.get("message") or "TRACES downloads fetch failed")
    return result


@router.post("/traces/fetch-rows")
def traces_fetch_rows(payload: TracesDownloadsFetchRequest, current_user: LocalAuthUser = Depends(get_current_user)) -> dict:
    return traces_downloads_fetch(payload, current_user)


@router.post("/traces/request-number")
def traces_request_number(payload: TracesRequestNumberFetchRequest, current_user: LocalAuthUser = Depends(get_current_user)) -> dict:
    normalized = TracesDownloadsFetchRequest(entity_id=payload.entity_id, mode="requestNumber", request_number=payload.request_number)
    return traces_downloads_fetch(normalized, current_user)


@router.post("/traces/date-range")
def traces_date_range(payload: TracesDateRangeFetchRequest, current_user: LocalAuthUser = Depends(get_current_user)) -> dict:
    normalized = TracesDownloadsFetchRequest(entity_id=payload.entity_id, mode="dateRange", from_date=payload.from_date, to_date=payload.to_date)
    return traces_downloads_fetch(normalized, current_user)


@router.post("/traces/downloads/download")
def traces_downloads_download(payload: TracesDownloadActionRequest, current_user: LocalAuthUser = Depends(get_current_user)):
    entity_id = _resolve_traces_entity_id(payload)
    result = traces_service_module.download_file(entity_id, payload.id, user_id=current_user.id, session_type=payload.sessionType)
    if not result.get("success"):
        status_code = int(result.get("status_code") or 400)
        raise HTTPException(status_code=status_code, detail=result.get("error") or result.get("message") or "TRACES download failed")
    archive_path = str(result.get("archivePath") or "").strip()
    if not archive_path:
        raise HTTPException(status_code=500, detail="Downloaded file archive path not available")
    archive_file = Path(archive_path)
    if not archive_file.exists():
        raise HTTPException(status_code=404, detail="Downloaded file not found in archive")
    return FileResponse(path=str(archive_file), filename=result.get("fileName") or archive_file.name, media_type="application/zip")


@router.post("/traces/download")
def traces_download(payload: TracesDownloadActionRequest, current_user: LocalAuthUser = Depends(get_current_user)):
    return traces_downloads_download(payload, current_user)


@router.post("/traces/downloads/redownload")
def traces_downloads_redownload(payload: TracesDownloadActionRequest, current_user: LocalAuthUser = Depends(get_current_user)) -> dict:
    entity_id = _resolve_traces_entity_id(payload)
    result = traces_service_module.redownload_file(entity_id, payload.id, user_id=current_user.id, session_type=payload.sessionType)
    if not result.get("success"):
        status_code = int(result.get("status_code") or 400)
        raise HTTPException(status_code=status_code, detail=result.get("error") or result.get("message") or "TRACES re-download failed")
    return result


@router.post("/traces/downloads/select-row")
def traces_downloads_select_row(payload: TracesSelectRowRequest, current_user: LocalAuthUser = Depends(get_current_user)) -> dict:
    print(f"[traces][api][select-row] body={payload.model_dump()}")
    entity_id = _resolve_traces_entity_id(payload)
    request_number = (payload.request_number or payload.requestNumber or "").strip()
    if not request_number and payload.id:
        request_number = str(traces_service_module.resolve_download_request_number(entity_id, payload.id, user_id=current_user.id, session_type=payload.sessionType) or "").strip()
    if not request_number:
        raise HTTPException(status_code=400, detail="request_number is required")
    try:
        result = traces_service_module.select_download_row(entity_id, request_number, user_id=current_user.id, session_type=payload.sessionType)
    except PermissionError as error:
        raise HTTPException(status_code=403, detail=str(error)) from error
    except Exception as error:
        print(f"[traces][api][select-row] failed: entity={entity_id}, user={current_user.id}, request_number={request_number}, error={error}")
        raise HTTPException(status_code=400, detail=str(error) or "TRACES row select failed") from error
    if not result.get("success"):
        status_code = int(result.get("status_code") or 400)
        raise HTTPException(status_code=status_code, detail=result.get("error") or result.get("message") or "TRACES row select failed")
    return result


@router.post("/traces/select-row")
def traces_select_row(payload: TracesSelectRowRequest, current_user: LocalAuthUser = Depends(get_current_user)) -> dict:
    return traces_downloads_select_row(payload, current_user)


@router.delete("/traces/downloads/{download_id}")
def traces_downloads_delete(
    download_id: int,
    entity_id: str,
    session_type: str = Query("deductor", alias="sessionType"),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> dict:
    result = traces_service_module.delete_download(entity_id.strip(), download_id, user_id=current_user.id, session_type=session_type)
    if not result.get("success"):
        status_code = int(result.get("status_code") or 400)
        raise HTTPException(status_code=status_code, detail=result.get("error") or "TRACES delete failed")
    return result


@router.post("/traces/statements/fetch")
def traces_statements_fetch(payload: TracesStatementsFetchRequest, current_user: LocalAuthUser = Depends(get_current_user)) -> dict:
    result = traces_service_module.fetch_statements(payload.entity_id.strip(), payload.model_dump(), user_id=current_user.id)
    if not result.get("success"):
        status_code = int(result.get("status_code") or 400)
        raise HTTPException(status_code=status_code, detail=result.get("error") or result.get("message") or "TRACES statements fetch failed")
    return result


@router.post("/traces/statement-status")
def traces_statement_status(payload: TracesStatementsFetchRequest, current_user: LocalAuthUser = Depends(get_current_user)) -> dict:
    return traces_statements_fetch(payload, current_user)


@router.post("/traces/logout")
def traces_logout(payload: TracesLogoutRequest, current_user: LocalAuthUser = Depends(get_current_user)) -> dict:
    result = traces_service_module.logout(payload.entity_id.strip(), user_id=current_user.id, session_type=payload.sessionType)
    if not result.get("success"):
        status_code = int(result.get("status_code") or 400)
        raise HTTPException(status_code=status_code, detail=result.get("error") or "TRACES logout failed")
    return result


@router.post("/traces/open-login")
def traces_open_login(payload: TracesLoginRequest, current_user: LocalAuthUser = Depends(get_current_user)) -> dict:
    return traces_login(payload, current_user)


@router.post("/traces/refresh-captcha")
def traces_refresh_captcha(payload: TracesEntityRequest, current_user: LocalAuthUser = Depends(get_current_user)) -> dict:
    result = traces_service_module.refresh_login_captcha(payload.entity_id.strip(), user_id=current_user.id, session_type=payload.sessionType)
    if not result.get("success"):
        status_code = int(result.get("status_code") or 400)
        raise HTTPException(status_code=status_code, detail=result.get("error") or result.get("message") or "Failed to refresh CAPTCHA.")
    return result


@router.post("/traces/captcha/refresh")
def traces_captcha_refresh(payload: TracesEntityRequest, current_user: LocalAuthUser = Depends(get_current_user)) -> dict:
    return traces_refresh_captcha(payload, current_user)


@router.post("/traces/submit-login")
def traces_submit_login(payload: TracesSubmitLoginRequest, current_user: LocalAuthUser = Depends(get_current_user)) -> dict:
    result = traces_service_module.submit_assisted_login(
        payload.entity_id.strip(),
        payload.tanNumber.strip().upper() if payload.tanNumber else None,
        payload.password,
        payload.captchaValue,
        user_id=current_user.id,
        session_type=payload.sessionType,
        pan_number=payload.panNumber.strip().upper() if payload.panNumber else None,
    )
    if not result.get("success"):
        status_code = int(result.get("status_code") or 400)
        raise HTTPException(status_code=status_code, detail=result.get("error") or result.get("message") or "TRACES login failed.")
    return result


@router.post("/traces/session-status")
def traces_session_status(payload: TracesEntityRequest, current_user: LocalAuthUser = Depends(get_current_user)) -> dict:
    return traces_service_module.session_status(payload.entity_id.strip(), user_id=current_user.id, session_type=payload.sessionType)


@router.post("/traces/taxpayer/tax-credit/view-download")
def traces_taxpayer_tax_credit_view_download(payload: TracesTaxpayerTaxCreditRequest, current_user: LocalAuthUser = Depends(get_current_user)):
    result = traces_service_module.request_taxpayer_tax_credit(
        payload.entity_id.strip(),
        payload.model_dump(),
        user_id=current_user.id,
    )
    if not result.get("success"):
        status_code = int(result.get("status_code") or 400)
        raise HTTPException(status_code=status_code, detail=result.get("error") or result.get("message") or "Failed to fetch/download Form 26AS.")

    archive_path = str(result.get("archivePath") or "").strip()
    if archive_path:
        archive_file = Path(archive_path)
        if not archive_file.exists():
            raise HTTPException(status_code=404, detail="Tax credit file not found in archive.")
        return FileResponse(
            path=str(archive_file),
            filename=result.get("fileName") or archive_file.name,
            media_type=result.get("mimeType") or "application/octet-stream",
            headers={
                "X-Tax-Credit-History-Id": str(result.get("historyId") or ""),
                "X-Tax-Credit-Assessment-Year": str(result.get("assessmentYear") or ""),
                "X-Tax-Credit-View-Type": str(result.get("viewType") or ""),
            },
        )

    return result


@router.get("/traces/taxpayer/tax-credit/history")
def traces_taxpayer_tax_credit_history(
    entity_id: str,
    current_user: LocalAuthUser = Depends(get_current_user),
) -> dict:
    return traces_service_module.get_taxpayer_tax_credit_history(entity_id.strip(), user_id=current_user.id)


@router.get("/traces/taxpayer/tax-credit/history/download/{document_id}")
def traces_taxpayer_tax_credit_history_download(
    document_id: str,
    entity_id: str,
    current_user: LocalAuthUser = Depends(get_current_user),
):
    result = traces_service_module.get_taxpayer_tax_credit_history_file(
        entity_id.strip(),
        document_id.strip(),
        user_id=current_user.id,
    )
    if not result.get("success"):
        status_code = int(result.get("status_code") or 404)
        return JSONResponse(
            status_code=status_code,
            content={"success": False, "message": result.get("error") or "Saved tax credit document not found."},
        )
    return FileResponse(
        path=result["filePath"],
        filename=result["fileName"],
        media_type=result.get("mimeType") or "application/octet-stream",
    )


@router.delete("/traces/taxpayer/tax-credit/history/{document_id}")
def traces_taxpayer_tax_credit_history_delete(
    document_id: str,
    entity_id: str,
    current_user: LocalAuthUser = Depends(get_current_user),
) -> dict:
    result = traces_service_module.delete_taxpayer_tax_credit_history_document(
        entity_id.strip(),
        document_id.strip(),
        user_id=current_user.id,
    )
    if not result.get("success"):
        status_code = int(result.get("status_code") or 404)
        raise HTTPException(status_code=status_code, detail=result.get("error") or "Delete failed")
    return result


@router.post("/traces/taxpayer/form26as/confirm-request")
def traces_taxpayer_form26as_confirm_request(payload: TracesTaxpayerTaxCreditRequest, current_user: LocalAuthUser = Depends(get_current_user)) -> dict:
    result = traces_service_module.confirm_taxpayer_form26as_request(
        payload.entity_id.strip(),
        payload.model_dump(),
        user_id=current_user.id,
    )
    if not result.get("success"):
        status_code = int(result.get("status_code") or 400)
        raise HTTPException(status_code=status_code, detail=result.get("error") or result.get("message") or "Failed to submit Form 26AS request.")
    return result


@router.post("/traces/taxpayer/form26as/cancel-request")
def traces_taxpayer_form26as_cancel_request(payload: TracesTaxpayerTaxCreditRequest, current_user: LocalAuthUser = Depends(get_current_user)) -> dict:
    result = traces_service_module.cancel_taxpayer_form26as_request(
        payload.entity_id.strip(),
        payload.model_dump(),
        user_id=current_user.id,
    )
    if not result.get("success"):
        status_code = int(result.get("status_code") or 400)
        raise HTTPException(status_code=status_code, detail=result.get("error") or result.get("message") or "Failed to cancel Form 26AS request.")
    return result


@router.post("/traces/close-session")
def traces_close_session(payload: TracesEntityRequest, current_user: LocalAuthUser = Depends(get_current_user)) -> dict:
    result = traces_service_module.logout(payload.entity_id.strip(), user_id=current_user.id, session_type=payload.sessionType)
    if not result.get("success"):
        status_code = int(result.get("status_code") or 400)
        raise HTTPException(status_code=status_code, detail=result.get("error") or "TRACES close-session failed")
    return result


@router.get("/traces/downloads/cache")
def traces_downloads_cache(
    entity_id: str,
    session_type: str = Query("deductor", alias="sessionType"),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> dict:
    return traces_service_module.get_downloads_cache(entity_id.strip(), user_id=current_user.id, session_type=session_type)


@router.post("/traces/cached-rows")
def traces_cached_rows(payload: TracesEntityRequest, current_user: LocalAuthUser = Depends(get_current_user)) -> dict:
    return traces_service_module.get_downloads_cache(payload.entity_id.strip(), user_id=current_user.id, session_type=payload.sessionType)


@router.get("/traces/downloads/history")
def traces_downloads_history(
    entity_id: str,
    session_type: str = Query("deductor", alias="sessionType"),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> dict:
    return traces_service_module.get_download_history(entity_id.strip(), user_id=current_user.id, session_type=session_type)


@router.post("/traces/statement-status/cached-rows")
def traces_statement_status_cached_rows(payload: TracesEntityRequest, current_user: LocalAuthUser = Depends(get_current_user)) -> dict:
    return traces_service_module.get_statement_cache(payload.entity_id.strip(), user_id=current_user.id)


@router.get("/traces/downloads/history/download")
def traces_downloads_history_download_by_request(
    entity_id: str,
    request_number: str,
    session_type: str = Query("deductor", alias="sessionType"),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    result = traces_service_module.get_history_document_path_by_request(
        entity_id.strip(),
        request_number.strip(),
        user_id=current_user.id,
        session_type=session_type,
    )
    if not result.get("success"):
        status_code = int(result.get("status_code") or 404)
        return JSONResponse(
            status_code=status_code,
            content={"success": False, "message": result.get("error") or "Saved file not found in archive."},
        )
    return FileResponse(
        path=result["filePath"],
        filename=result["fileName"],
        media_type=result.get("mimeType") or "application/zip",
    )


@router.get("/traces/downloads/history/download/{document_id}")
def traces_downloads_history_download(
    document_id: int,
    entity_id: str,
    session_type: str = Query("deductor", alias="sessionType"),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    result = traces_service_module.get_history_document_path(entity_id.strip(), document_id, user_id=current_user.id, session_type=session_type)
    if not result.get("success"):
        status_code = int(result.get("status_code") or 404)
        return JSONResponse(
            status_code=status_code,
            content={"success": False, "message": result.get("error") or "Saved file not found in archive."},
        )
    return FileResponse(path=result["filePath"], filename=result["fileName"], media_type=result.get("mimeType") or "application/zip")


@router.delete("/traces/downloads/history/{document_id}")
def traces_downloads_history_delete(
    document_id: int,
    entity_id: str,
    session_type: str = Query("deductor", alias="sessionType"),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> dict:
    result = traces_service_module.delete_history_document(entity_id.strip(), document_id, user_id=current_user.id, session_type=session_type)
    if not result.get("success"):
        status_code = int(result.get("status_code") or 404)
        raise HTTPException(status_code=status_code, detail=result.get("error") or "Delete failed")
    return result

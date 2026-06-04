from __future__ import annotations

import importlib.util
import os
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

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

income_tax_services_file = Path(__file__).resolve().parents[1] / "services" / "income_tax_service.py"
income_tax_spec = importlib.util.spec_from_file_location("external_connectors_income_tax_service", income_tax_services_file)
if income_tax_spec is None or income_tax_spec.loader is None:
    raise RuntimeError(f"Unable to load income tax service module from {income_tax_services_file}")
income_tax_service_module = importlib.util.module_from_spec(income_tax_spec)
income_tax_spec.loader.exec_module(income_tax_service_module)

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


class TracesTaxpayerOtpSendRequest(BaseModel):
    entity_id: str = Field(..., min_length=1)
    userId: str | None = None
    sessionType: str = "taxpayer"
    otpMode: str = Field(..., min_length=1)


class TracesTaxpayerOtpSubmitRequest(BaseModel):
    entity_id: str = Field(..., min_length=1)
    userId: str | None = None
    sessionType: str = "taxpayer"
    otp: str = Field(..., min_length=1)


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


class IncomeTaxBaseScopedRequest(BaseModel):
    entity_id: str | None = None
    company_id: str | None = None
    workflowType: str | None = None
    panNumber: str | None = None
    tanNumber: str | None = None
    portalUserId: str | None = None
    portalPassword: str | None = None


class IncomeTaxItrDownloadRequest(IncomeTaxBaseScopedRequest):
    assessmentYear: str = Field(..., min_length=1)
    documentKind: str = Field(..., min_length=1)


class IncomeTaxLogoutRequest(IncomeTaxBaseScopedRequest):
    workflowTypes: list[str] = Field(default_factory=list)


class IncomeTaxItrBulkDownloadRequest(IncomeTaxBaseScopedRequest):
    assessmentYears: list[str] = Field(default_factory=list)
    documentKind: str | None = None
    documentKinds: list[str] = Field(default_factory=list)


class IncomeTaxForm26AsExportRequest(IncomeTaxBaseScopedRequest):
    assessmentYear: str = Field(..., min_length=1)
    viewAs: str | None = None
    viewType: str | None = None


class IncomeTaxForm26AsPrepareRequest(IncomeTaxBaseScopedRequest):
    pass


class IncomeTaxForm26AsDownloadRequest(IncomeTaxBaseScopedRequest):
    assessmentYearValue: str = Field(..., min_length=1)
    assessmentYearLabel: str = Field(..., min_length=1)
    viewType: str = Field(..., min_length=1)


class IncomeTaxForm26AsViewRequest(IncomeTaxBaseScopedRequest):
    assessmentYear: str = Field(..., min_length=1)
    viewAs: str | None = None
    viewType: str | None = None


class IncomeTaxAisExportRequest(IncomeTaxBaseScopedRequest):
    financialYear: str = Field(..., min_length=1)
    documentType: str = Field(..., min_length=1)


class IncomeTaxCaptchaRefreshRequest(IncomeTaxBaseScopedRequest):
    pass


class IncomeTaxEpayTaxContinueRequest(IncomeTaxBaseScopedRequest):
    selectedActCode: str | None = None
    selectedInputId: str | None = None
    selectedTitle: str | None = None


class IncomeTaxEpaySyncRequest(IncomeTaxBaseScopedRequest):
    applicableActKey: str | None = None
    applicableActLabel: str | None = None
    tabs: list[str] = Field(default_factory=list)


class IncomeTaxEpayPaymentHistoryDownloadRequest(IncomeTaxBaseScopedRequest):
    rowId: str = Field(..., min_length=1)
    applicableActKey: str | None = None
    applicableActLabel: str | None = None


class IncomeTaxFiledFormsSyncRequest(IncomeTaxBaseScopedRequest):
    applicableFormActKey: str = Field(..., min_length=1)
    applicableFormActLabel: str | None = None


class IncomeTaxFiledFormsViewAllRequest(IncomeTaxBaseScopedRequest):
    filedFormId: str = Field(..., min_length=1)


class IncomeTaxFiledFormsDetailsDownloadRequest(IncomeTaxBaseScopedRequest):
    detailRowId: str = Field(..., min_length=1)
    documentType: str | None = None


class IncomeTaxLoginTestRequest(IncomeTaxBaseScopedRequest):
    portalUserId: str = Field(..., min_length=1)
    portalPassword: str = Field(..., min_length=1)


def _income_tax_ok(data: Any | None = None, status_code: int = 200) -> JSONResponse:
    payload = {"success": True, "data": data if data is not None else {}}
    return JSONResponse(status_code=status_code, content=payload)


def _income_tax_error(error: str, status_code: int = 400, code: str | None = None) -> JSONResponse:
    payload: dict[str, Any] = {"success": False, "error": str(error or "Unknown error")}
    if code:
        payload["code"] = code
    return JSONResponse(status_code=status_code, content=payload)


def _income_tax_error_with_data(error: str, data: Any, status_code: int = 400, code: str | None = None) -> JSONResponse:
    payload: dict[str, Any] = {
        "success": False,
        "error": str(error or "Unknown error"),
        "data": data if data is not None else {},
    }
    if code:
        payload["code"] = code
    return JSONResponse(status_code=status_code, content=payload)


def _resolve_income_tax_entity_id(
    payload: IncomeTaxBaseScopedRequest | None = None,
    *,
    entity_id: str | None = None,
    company_id: str | None = None,
) -> str:
    resolved = (
        str(entity_id or "").strip()
        or str(company_id or "").strip()
        or str(getattr(payload, "entity_id", None) or "").strip()
        or str(getattr(payload, "company_id", None) or "").strip()
    )
    return resolved


def _require_income_tax_entity_id(
    payload: IncomeTaxBaseScopedRequest | None = None,
    *,
    entity_id: str | None = None,
    company_id: str | None = None,
) -> str:
    resolved = _resolve_income_tax_entity_id(payload, entity_id=entity_id, company_id=company_id)
    if not resolved:
        raise ValueError("entity_id is required")
    return resolved


def _require_income_tax_credentials(payload: IncomeTaxBaseScopedRequest) -> tuple[str, str]:
    portal_user_id = str(getattr(payload, "portalUserId", None) or "").strip()
    portal_password = str(getattr(payload, "portalPassword", None) or "")
    if not portal_user_id or not portal_password:
        raise ValueError("portalUserId and portalPassword are required")
    return portal_user_id, portal_password


def _normalize_assessment_year(value: str) -> str:
    return str(value or "").strip()


def _normalize_income_tax_workflow_type(value: str | None) -> str:
    token = str(value or "").strip().lower()
    if token in {"deductor", "tax_payer"}:
        return token
    if not token:
        return "deductor"
    raise ValueError("workflowType must be either 'deductor' or 'tax_payer'")


def _resolve_income_tax_workflow_type(
    payload: IncomeTaxBaseScopedRequest | None = None,
    *,
    workflow_type: str | None = None,
) -> str:
    token = (
        str(workflow_type or "").strip()
        or str(getattr(payload, "workflowType", None) or "").strip()
    )
    return _normalize_income_tax_workflow_type(token)


def _resolve_income_tax_workflow_types(
    payload: IncomeTaxLogoutRequest | None = None,
    *,
    workflow_types: list[str] | None = None,
    workflow_type: str | None = None,
) -> list[str]:
    values: list[str] = []
    if isinstance(workflow_types, list):
        values.extend([str(item or "").strip() for item in workflow_types])
    elif isinstance(getattr(payload, "workflowTypes", None), list):
        values.extend([str(item or "").strip() for item in getattr(payload, "workflowTypes", [])])

    fallback = str(workflow_type or getattr(payload, "workflowType", None) or "").strip()
    if fallback:
        values.append(fallback)

    if not values:
        raise ValueError("workflowType or workflowTypes is required")

    normalized: list[str] = []
    seen: set[str] = set()
    for raw in values:
        token = _normalize_income_tax_workflow_type(raw)
        if token in seen:
            continue
        seen.add(token)
        normalized.append(token)

    if not normalized:
        raise ValueError("At least one valid workflowType is required")
    return normalized


def _normalize_form26as_status_payload(job: dict[str, Any], entity_id: str, workflow_type: str) -> dict[str, Any]:
    result = job.get("result") if isinstance(job.get("result"), dict) else {}
    payload = job.get("payload") if isinstance(job.get("payload"), dict) else {}
    file_info = result.get("file") if isinstance(result.get("file"), dict) else {}
    file_id = str(file_info.get("fileId") or file_info.get("id") or "").strip()
    download_url = (
        f"/api/external-connectors/income-tax/files/{file_id}?entity_id={entity_id}&workflowType={workflow_type}"
        if file_id
        else ""
    )
    return {
        "jobId": str(job.get("jobId") or ""),
        "jobStatus": str(job.get("status") or ""),
        "step": str(job.get("progressStep") or result.get("progressStep") or ""),
        "assessmentYear": str(result.get("assessmentYear") or payload.get("assessmentYear") or ""),
        "fileId": file_id,
        "downloadUrl": download_url,
        "error": str(job.get("error") or ""),
        "workflowType": workflow_type,
        "createdAt": str(job.get("createdAt") or ""),
        "updatedAt": str(job.get("updatedAt") or ""),
        "completedAt": str(job.get("completedAt") or ""),
    }


def _normalize_file_mode(value: str | None) -> str:
    token = str(value or "").strip().lower()
    if token in {"view", "download"}:
        return token
    raise ValueError("mode must be either 'view' or 'download'")


def _build_file_disposition_headers(file_name: str, mode: str) -> dict[str, str]:
    safe_name = str(file_name or "income-tax-file").replace("\\", "_").replace('"', "")
    disposition = "inline" if mode == "view" else "attachment"
    return {"Content-Disposition": f'{disposition}; filename="{safe_name}"'}


def _assert_income_tax_entity_access(entity_id: str, user_id: int) -> None:
    income_tax_service_module.assert_entity_access(entity_id, user_id)


def _is_income_tax_session_inactive_error(error_message: str | None) -> bool:
    token = str(error_message or "").strip().lower()
    return "income tax session is inactive" in token or "session is inactive" in token


def _is_income_tax_waiting_for_user_error(error_message: str | None) -> bool:
    token = str(error_message or "").strip().lower()
    return (
        "waiting for captcha" in token
        or "waiting for otp" in token
        or "waiting for manual captcha" in token
        or "waiting for manual otp" in token
        or "captcha/otp completion" in token
    )


def _is_income_tax_session_busy_error(error_message: str | None) -> bool:
    token = str(error_message or "").strip().lower()
    return "session is currently busy" in token or "please wait for the running process to finish" in token


def _is_income_tax_session_expired_error(error_message: str | None) -> bool:
    token = str(error_message or "").strip().lower()
    return "session expired" in token or "session has expired" in token


def _parse_income_tax_iso_datetime(value: Any) -> datetime | None:
    text = str(value or "").strip()
    if not text:
        return None
    normalized = text.replace("Z", "+00:00")
    try:
        parsed = datetime.fromisoformat(normalized)
    except Exception:
        return None
    if parsed.tzinfo is None:
        return parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def _parse_income_tax_session_seconds(value: Any) -> int:
    if value is None:
        return 0
    try:
        numeric = int(float(value))
        return max(0, numeric)
    except Exception:
        pass
    token = str(value or "").strip()
    if not token:
        return 0
    match = re.search(r"(\d{1,2})\s*:\s*(\d{1,2})(?:\s*:\s*(\d{1,2}))?", token)
    if not match:
        return 0
    first = int(match.group(1) or 0)
    second = int(match.group(2) or 0)
    third = int(match.group(3) or 0)
    if match.group(3) is not None:
        return max(0, (first * 3600) + (second * 60) + third)
    return max(0, (first * 60) + second)


def _format_income_tax_session_time(total_seconds: int) -> str:
    safe_seconds = max(0, int(total_seconds or 0))
    hours = safe_seconds // 3600
    minutes = (safe_seconds % 3600) // 60
    seconds = safe_seconds % 60
    if hours > 0:
        return f"{hours:02d}:{minutes:02d}:{seconds:02d}"
    return f"{minutes:02d}:{seconds:02d}"


def _is_income_tax_active_status(status: str) -> bool:
    return str(status or "").strip().lower() in {"active", "busy", "running"}


def _to_income_tax_bool(value: Any) -> bool:
    if isinstance(value, bool):
        return value
    token = str(value or "").strip().lower()
    return token in {"1", "true", "yes", "y"}


def _normalize_income_tax_session_payload(
    *,
    session_payload: dict[str, Any] | None,
    company_id: str,
    workflow_type: str,
) -> dict[str, Any]:
    session = session_payload if isinstance(session_payload, dict) else {}
    status = str(session.get("status") or "inactive").strip().lower() or "inactive"
    session_id = str(session.get("sessionId") or "").strip()
    session_started_at_dt = _parse_income_tax_iso_datetime(
        session.get("sessionStartedAt") or session.get("createdAt")
    )
    session_started_at = session_started_at_dt.isoformat() if session_started_at_dt else None
    last_active_at_dt = _parse_income_tax_iso_datetime(session.get("lastActiveAt"))
    last_active_at = last_active_at_dt.isoformat() if last_active_at_dt else None
    server_now_dt = _parse_income_tax_iso_datetime(session.get("serverNow")) or datetime.now(timezone.utc)
    server_now = server_now_dt.isoformat()
    session_time_seconds = _parse_income_tax_session_seconds(session.get("sessionTimeSeconds"))
    if session_time_seconds <= 0:
        session_time_seconds = _parse_income_tax_session_seconds(
            session.get("sessionTimeLabel") or session.get("portalSessionTime")
        )
    if session_time_seconds <= 0 and session_started_at_dt is not None:
        session_time_seconds = max(0, int((server_now_dt - session_started_at_dt).total_seconds()))

    has_valid_session = _to_income_tax_bool(session.get("hasValidSession"))
    if not has_valid_session and _is_income_tax_active_status(status):
        has_valid_session = bool(session_id or session.get("sessionKey") or session_started_at)
    if not _is_income_tax_active_status(status):
        has_valid_session = False
        session_time_seconds = 0

    session_time_label = _format_income_tax_session_time(session_time_seconds) if _is_income_tax_active_status(status) else "--:--"
    portal_session_time = str(session.get("portalSessionTime") or "").strip() or None
    if not portal_session_time and _is_income_tax_active_status(status):
        portal_session_time = session_time_label

    return {
        "sessionId": session_id,
        "status": status,
        "workflowType": _normalize_income_tax_workflow_type(str(session.get("workflowType") or workflow_type)),
        "portalUserIdMasked": str(session.get("portalUserIdMasked") or ""),
        "portalSessionTime": portal_session_time,
        "company_id": str(company_id),
        "lastActiveAt": last_active_at,
        "currentJobId": session.get("currentJobId"),
        "error": session.get("error"),
        "hasValidSession": has_valid_session,
        "sessionStartedAt": session_started_at,
        "serverNow": server_now,
        "sessionTimeSeconds": session_time_seconds,
        "sessionTimeLabel": session_time_label,
    }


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


@router.post("/traces/taxpayer/otp/send")
def traces_taxpayer_otp_send(payload: TracesTaxpayerOtpSendRequest, current_user: LocalAuthUser = Depends(get_current_user)) -> dict:
    result = traces_service_module.send_taxpayer_login_otp(
        payload.entity_id.strip(),
        payload.model_dump(),
        user_id=current_user.id,
    )
    if not result.get("success"):
        status_code = int(result.get("status_code") or 400)
        raise HTTPException(status_code=status_code, detail=result.get("error") or result.get("message") or "Failed to send TAX PAYER OTP.")
    return result


@router.post("/traces/taxpayer/otp/submit")
def traces_taxpayer_otp_submit(payload: TracesTaxpayerOtpSubmitRequest, current_user: LocalAuthUser = Depends(get_current_user)) -> dict:
    try:
        result = traces_service_module.submit_taxpayer_login_otp(
            payload.entity_id.strip(),
            payload.model_dump(),
            user_id=current_user.id,
        )
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc) or "Entity is not accessible for this user.") from exc
    except Exception as exc:
        return {
            "success": False,
            "status_code": 400,
            "requiresOtpSubmit": True,
            "message": str(exc) or "Failed to submit TAX PAYER OTP.",
        }
    if result.get("otpInvalid") or result.get("requiresOtpSubmit"):
        return result
    if not result.get("success"):
        status_code = int(result.get("status_code") or 400)
        raise HTTPException(status_code=status_code, detail=result.get("error") or result.get("message") or "Failed to submit TAX PAYER OTP.")
    return result


@router.post("/traces/taxpayer/otp/resend")
def traces_taxpayer_otp_resend(payload: TracesTaxpayerOtpSendRequest, current_user: LocalAuthUser = Depends(get_current_user)) -> dict:
    result = traces_service_module.resend_taxpayer_login_otp(
        payload.entity_id.strip(),
        payload.model_dump(),
        user_id=current_user.id,
    )
    if not result.get("success"):
        status_code = int(result.get("status_code") or 400)
        raise HTTPException(status_code=status_code, detail=result.get("error") or result.get("message") or "Failed to resend TAX PAYER OTP.")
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


@router.get("/income-tax/health")
def income_tax_health() -> JSONResponse:
    return _income_tax_ok(
        {
            "module": "income-tax",
            "status": "ok",
            "phase": "phase-2-core-scaffold",
        }
    )


@router.get("/income-tax/years")
def income_tax_years(
    entity_id: str | None = None,
    company_id: str | None = None,
    workflowType: str | None = Query("deductor"),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> JSONResponse:
    try:
        scoped_entity_id = _require_income_tax_entity_id(None, entity_id=entity_id, company_id=company_id)
        workflow_type = _resolve_income_tax_workflow_type(workflow_type=workflowType)
        _assert_income_tax_entity_access(scoped_entity_id, current_user.id)
        years = income_tax_service_module.get_assessment_years_for_scope(
            user_id=current_user.id,
            entity_id=scoped_entity_id,
            workflow_type=workflow_type,
        )
        return _income_tax_ok(
            {
                "entity_id": scoped_entity_id,
                "workflowType": workflow_type,
                "years": years,
                "from": years[0] if years else None,
                "to": years[-1] if years else None,
            }
        )
    except PermissionError as error:
        return _income_tax_error(str(error), status_code=403, code="ENTITY_ACCESS_DENIED")
    except ValueError as error:
        return _income_tax_error(str(error), status_code=400, code="VALIDATION_ERROR")
    except Exception as error:
        return _income_tax_error(f"Failed to fetch assessment years: {error}", status_code=500, code="INTERNAL_ERROR")


@router.get("/income-tax/session-status")
def income_tax_session_status(
    entity_id: str | None = None,
    company_id: str | None = None,
    workflowType: str | None = Query("deductor"),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> JSONResponse:
    # Backward-compatible alias. Preferred endpoint: /income-tax/session/status
    return income_tax_session_status_v2(
        entity_id=entity_id,
        company_id=company_id,
        workflowType=workflowType,
        current_user=current_user,
    )


@router.post("/income-tax/session/login")
def income_tax_session_login(payload: IncomeTaxLoginTestRequest, current_user: LocalAuthUser = Depends(get_current_user)) -> JSONResponse:
    try:
        scoped_entity_id = _require_income_tax_entity_id(payload)
        workflow_type = _resolve_income_tax_workflow_type(payload)
        _assert_income_tax_entity_access(scoped_entity_id, current_user.id)
        portal_user_id, portal_password = _require_income_tax_credentials(payload)

        progress_steps: list[dict[str, Any]] = []

        def _capture_progress(event: dict[str, Any]) -> None:
            progress_steps.append({
                "at": str(event.get("at") or ""),
                "step": str(event.get("step") or event.get("status") or ""),
            })

        result = income_tax_service_module.start_income_tax_active_session(
            user_id=current_user.id,
            entity_id=scoped_entity_id,
            workflow_type=workflow_type,
            company_id=getattr(payload, "company_id", None),
            portal_user_id=portal_user_id,
            portal_password=portal_password,
            pan_number=getattr(payload, "panNumber", None),
            tan_number=getattr(payload, "tanNumber", None),
            on_progress=_capture_progress,
        )
        session_payload = result.get("session") if isinstance(result.get("session"), dict) else {}
        data = _normalize_income_tax_session_payload(
            session_payload=session_payload,
            company_id=scoped_entity_id,
            workflow_type=workflow_type,
        )
        data["message"] = (
            "Income Tax portal session is active."
            if str(data.get("status") or "").lower() == "active"
            else ("Income Tax portal session is waiting for manual CAPTCHA/OTP completion." if str(data.get("status") or "").lower() == "waiting_for_user" else "Income Tax portal session status updated.")
        )
        data["steps"] = progress_steps

        if bool(result.get("success")) or str(result.get("status") or "").lower() == "waiting_for_user":
            return _income_tax_ok(data)

        raw_code = str(result.get("code") or "").strip().upper()
        raw_error = str(result.get("error") or "").strip()
        invalid_user_id_detected = (
            raw_code == "PORTAL_INVALID_USER_ID"
            or "invalid user id" in raw_error.lower()
        )
        if invalid_user_id_detected:
            return _income_tax_error_with_data(
                "Incorrect User ID",
                data,
                status_code=400,
                code="PORTAL_INVALID_USER_ID",
            )
        invalid_password_detected = (
            raw_code == "PORTAL_INVALID_PASSWORD"
            or "invalid password" in raw_error.lower()
            or "incorrect password" in raw_error.lower()
        )
        if invalid_password_detected:
            return _income_tax_error_with_data(
                "Entered password is Incorrect",
                data,
                status_code=400,
                code="PORTAL_INVALID_PASSWORD",
            )
        error_code = "PORTAL_TIMEOUT" if "TIMEOUT" in raw_code else "LOGIN_FAILED"
        return _income_tax_error_with_data(
            str(result.get("error") or "Income Tax portal login failed."),
            data,
            status_code=400,
            code=error_code,
        )
    except PermissionError as error:
        return _income_tax_error(str(error), status_code=403, code="ENTITY_ACCESS_DENIED")
    except ValueError as error:
        return _income_tax_error(str(error), status_code=400, code="INVALID_INPUT")
    except FileNotFoundError as error:
        return _income_tax_error(str(error), status_code=500, code="AUTOMATION_RUNNER_MISSING")
    except Exception as error:
        return _income_tax_error(f"Failed to start Income Tax session: {error}", status_code=500, code="INTERNAL_ERROR")


@router.get("/income-tax/session/status")
def income_tax_session_status_v2(
    entity_id: str | None = None,
    company_id: str | None = None,
    workflowType: str | None = Query("deductor"),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> JSONResponse:
    try:
        scoped_entity_id = _require_income_tax_entity_id(None, entity_id=entity_id, company_id=company_id)
        workflow_type = _resolve_income_tax_workflow_type(None, workflow_type=workflowType)
        _assert_income_tax_entity_access(scoped_entity_id, current_user.id)
        status_payload = income_tax_service_module.refresh_income_tax_session(
            user_id=current_user.id,
            entity_id=scoped_entity_id,
            workflow_type=workflow_type,
        )
        session_payload = status_payload.get("session") if isinstance(status_payload.get("session"), dict) else {}
        data = _normalize_income_tax_session_payload(
            session_payload=session_payload,
            company_id=scoped_entity_id,
            workflow_type=workflow_type,
        )
        normalized_status = str(data.get("status") or "").lower()
        if normalized_status == "expired":
            data["message"] = income_tax_service_module.INCOME_TAX_SESSION_EXPIRED_MESSAGE
        elif normalized_status == "inactive":
            data["message"] = income_tax_service_module.INCOME_TAX_SESSION_INACTIVE_MESSAGE
        return _income_tax_ok(data)
    except PermissionError as error:
        return _income_tax_error(str(error), status_code=403, code="ENTITY_ACCESS_DENIED")
    except ValueError as error:
        return _income_tax_error(str(error), status_code=400, code="INVALID_INPUT")
    except Exception as error:
        return _income_tax_error(f"Failed to fetch Income Tax session status: {error}", status_code=500, code="INTERNAL_ERROR")


@router.post("/income-tax/session/logout")
def income_tax_session_logout(payload: IncomeTaxLogoutRequest, current_user: LocalAuthUser = Depends(get_current_user)) -> JSONResponse:
    try:
        scoped_entity_id = _require_income_tax_entity_id(payload)
        workflow_types = _resolve_income_tax_workflow_types(payload)
        _assert_income_tax_entity_access(scoped_entity_id, current_user.id)
        workflow_results: list[dict[str, Any]] = []
        has_failures = False
        has_successful_logout = False

        for workflow_type in workflow_types:
            result = income_tax_service_module.close_income_tax_active_session(
                user_id=current_user.id,
                entity_id=scoped_entity_id,
                workflow_type=workflow_type,
            )
            session_payload = result.get("session") if isinstance(result.get("session"), dict) else {}
            normalized_session = _normalize_income_tax_session_payload(
                session_payload=session_payload,
                company_id=scoped_entity_id,
                workflow_type=workflow_type,
            )
            status_value = str(result.get("status") or normalized_session.get("status") or "inactive").strip().lower() or "inactive"
            code = str(result.get("code") or "").strip().upper() or None
            is_success = bool(result.get("success", False))
            is_session_not_found = code == "SESSION_NOT_FOUND"
            logged_out = is_success and not is_session_not_found
            if logged_out:
                has_successful_logout = True
            if not is_success:
                has_failures = True

            workflow_label = "Deductor" if workflow_type == "deductor" else "TAX Payers"
            message = str(result.get("message") or result.get("error") or "").strip()
            if is_session_not_found:
                message = f"{workflow_label} session was already inactive."
            elif code == "SESSION_EXPIRED":
                message = f"{workflow_label} session was already expired."
            elif logged_out:
                message = f"{workflow_label} session logged out successfully."
            if not message:
                message = f"Unable to logout {workflow_label} session."

            workflow_result: dict[str, Any] = {
                "workflowType": workflow_type,
                "status": status_value,
                "loggedOut": logged_out,
                "message": message,
                "session": normalized_session,
            }
            if code:
                workflow_result["code"] = code
            if not is_success and result.get("error"):
                workflow_result["error"] = str(result.get("error"))
            workflow_results.append(workflow_result)

        if has_failures:
            summary_message = (
                "Selected Income Tax sessions were partially logged out."
                if has_successful_logout
                else "Failed to logout selected Income Tax sessions."
            )
        elif has_successful_logout:
            summary_message = "Selected Income Tax session logged out successfully."
        else:
            summary_message = "Selected Income Tax sessions were already inactive."

        response_data: dict[str, Any] = {
            "results": workflow_results,
            "company_id": scoped_entity_id,
            "workflowTypes": workflow_types,
            "message": summary_message,
        }

        if len(workflow_results) == 1:
            first = workflow_results[0]
            response_data.update({
                "workflowType": first.get("workflowType"),
                "status": first.get("status"),
                "loggedOut": first.get("loggedOut"),
                "session": first.get("session"),
            })

        return _income_tax_ok(response_data)
    except PermissionError as error:
        return _income_tax_error(str(error), status_code=403, code="ENTITY_ACCESS_DENIED")
    except ValueError as error:
        return _income_tax_error(str(error), status_code=400, code="INVALID_INPUT")
    except Exception as error:
        return _income_tax_error(f"Failed to logout Income Tax session: {error}", status_code=500, code="INTERNAL_ERROR")


@router.post("/income-tax/session/refresh")
def income_tax_session_refresh(payload: IncomeTaxBaseScopedRequest, current_user: LocalAuthUser = Depends(get_current_user)) -> JSONResponse:
    try:
        scoped_entity_id = _require_income_tax_entity_id(payload)
        workflow_type = _resolve_income_tax_workflow_type(payload)
        _assert_income_tax_entity_access(scoped_entity_id, current_user.id)
        result = income_tax_service_module.refresh_income_tax_session(
            user_id=current_user.id,
            entity_id=scoped_entity_id,
            workflow_type=workflow_type,
        )
        session_payload = result.get("session") if isinstance(result.get("session"), dict) else {}
        data = _normalize_income_tax_session_payload(
            session_payload=session_payload,
            company_id=scoped_entity_id,
            workflow_type=workflow_type,
        )
        normalized_status = str(data.get("status") or "").lower()
        if normalized_status == "expired":
            data["message"] = income_tax_service_module.INCOME_TAX_SESSION_EXPIRED_MESSAGE
        elif normalized_status == "inactive":
            data["message"] = income_tax_service_module.INCOME_TAX_SESSION_INACTIVE_MESSAGE
        return _income_tax_ok(data)
    except PermissionError as error:
        return _income_tax_error(str(error), status_code=403, code="ENTITY_ACCESS_DENIED")
    except ValueError as error:
        return _income_tax_error(str(error), status_code=400, code="INVALID_INPUT")
    except Exception as error:
        return _income_tax_error(f"Failed to refresh Income Tax session: {error}", status_code=500, code="INTERNAL_ERROR")


@router.post("/income-tax/epay-tax/open")
def income_tax_epay_tax_open(payload: IncomeTaxBaseScopedRequest, current_user: LocalAuthUser = Depends(get_current_user)) -> JSONResponse:
    try:
        scoped_entity_id = _require_income_tax_entity_id(payload)
        workflow_type = _resolve_income_tax_workflow_type(payload)
        _assert_income_tax_entity_access(scoped_entity_id, current_user.id)
        income_tax_service_module.assert_income_tax_active_session(
            user_id=current_user.id,
            entity_id=scoped_entity_id,
            workflow_type=workflow_type,
        )

        progress_steps: list[dict[str, Any]] = []

        def _capture_progress(event: dict[str, Any]) -> None:
            progress_steps.append({
                "at": str(event.get("at") or ""),
                "step": str(event.get("step") or event.get("status") or ""),
            })

        result = income_tax_service_module.open_income_tax_epay_tax_dashboard(
            user_id=current_user.id,
            entity_id=scoped_entity_id,
            workflow_type=workflow_type,
            company_id=getattr(payload, "company_id", None),
            on_progress=_capture_progress,
        )
        if not bool(result.get("success", False)):
            return _income_tax_error(
                str(result.get("error") or "Failed to open e-Pay Tax dashboard."),
                status_code=400,
                code=str(result.get("code") or "EPAY_TAX_OPEN_FAILED"),
            )

        content_payload = result.get("content") if isinstance(result.get("content"), dict) else {}
        content_options = content_payload.get("options") if isinstance(content_payload.get("options"), list) else []
        if content_options:
            try:
                income_tax_service_module.upsert_income_tax_epay_applicable_acts(
                    user_id=current_user.id,
                    entity_id=scoped_entity_id,
                    workflow_type=workflow_type,
                    acts=[
                        {
                            "applicableActKey": item.get("applicableActKey") or item.get("actCode"),
                            "applicableActLabel": item.get("applicableActLabel") or item.get("title"),
                            "portalOrder": item.get("portalOrder"),
                        }
                        for item in content_options
                        if isinstance(item, dict)
                    ],
                )
            except Exception:
                # Do not fail open flow if acts cache upsert fails.
                pass
        table_sync: dict[str, Any] | None = None
        if isinstance(content_payload.get("tableData"), dict):
            try:
                table_sync = income_tax_service_module.persist_income_tax_epay_tax_rows(
                    user_id=current_user.id,
                    entity_id=scoped_entity_id,
                    workflow_type=workflow_type,
                    content_payload=content_payload,
                )
            except Exception as persist_error:
                table_sync = {
                    "persisted": False,
                    "rowsPersisted": 0,
                    "error": str(persist_error),
                }
        data = {
            "status": str(result.get("status") or "completed").strip().lower(),
            "workflowType": workflow_type,
            "entity_id": scoped_entity_id,
            "dashboardUrl": str(result.get("dashboardUrl") or content_payload.get("currentUrl") or ""),
            "content": {
                "heading": str(content_payload.get("heading") or "Select Applicable Income Tax Act"),
                "options": content_options,
                "currentUrl": str(content_payload.get("currentUrl") or ""),
            },
            "steps": progress_steps,
        }
        if isinstance(table_sync, dict):
            data["tableSync"] = table_sync
        return _income_tax_ok(data)
    except PermissionError as error:
        return _income_tax_error(str(error), status_code=403, code="ENTITY_ACCESS_DENIED")
    except ValueError as error:
        if _is_income_tax_session_busy_error(str(error)):
            return _income_tax_error(str(error), status_code=409, code="SESSION_BUSY")
        if _is_income_tax_session_expired_error(str(error)):
            return _income_tax_error(str(error), status_code=409, code="SESSION_EXPIRED")
        if _is_income_tax_session_inactive_error(str(error)):
            return _income_tax_error(str(error), status_code=409, code="SESSION_REQUIRED")
        if _is_income_tax_waiting_for_user_error(str(error)):
            return _income_tax_error(str(error), status_code=409, code="WAITING_FOR_USER")
        return _income_tax_error(str(error), status_code=400, code="INVALID_INPUT")
    except FileNotFoundError as error:
        return _income_tax_error(str(error), status_code=500, code="AUTOMATION_RUNNER_MISSING")
    except Exception as error:
        return _income_tax_error(f"Failed to open e-Pay Tax dashboard: {error}", status_code=500, code="INTERNAL_ERROR")


@router.post("/income-tax/epay-tax/continue")
def income_tax_epay_tax_continue(payload: IncomeTaxEpayTaxContinueRequest, current_user: LocalAuthUser = Depends(get_current_user)) -> JSONResponse:
    try:
        scoped_entity_id = _require_income_tax_entity_id(payload)
        workflow_type = _resolve_income_tax_workflow_type(payload)
        _assert_income_tax_entity_access(scoped_entity_id, current_user.id)
        income_tax_service_module.assert_income_tax_active_session(
            user_id=current_user.id,
            entity_id=scoped_entity_id,
            workflow_type=workflow_type,
        )

        selected_act_code = str(getattr(payload, "selectedActCode", None) or "").strip()
        selected_input_id = str(getattr(payload, "selectedInputId", None) or "").strip()
        selected_title = str(getattr(payload, "selectedTitle", None) or "").strip()
        if not selected_act_code and not selected_input_id and not selected_title:
            raise ValueError("selectedActCode or selectedInputId is required")

        progress_steps: list[dict[str, Any]] = []

        def _capture_progress(event: dict[str, Any]) -> None:
            progress_steps.append({
                "at": str(event.get("at") or ""),
                "step": str(event.get("step") or event.get("status") or ""),
            })

        result = income_tax_service_module.continue_income_tax_epay_tax_selection(
            user_id=current_user.id,
            entity_id=scoped_entity_id,
            workflow_type=workflow_type,
            company_id=getattr(payload, "company_id", None),
            selected_act_code=selected_act_code or None,
            selected_input_id=selected_input_id or None,
            selected_title=selected_title or None,
            on_progress=_capture_progress,
        )

        if not bool(result.get("success", False)):
            return _income_tax_error(
                str(result.get("error") or "Failed to continue e-Pay Tax selection."),
                status_code=400,
                code=str(result.get("code") or "EPAY_TAX_CONTINUE_FAILED"),
            )

        content_payload = result.get("content") if isinstance(result.get("content"), dict) else {}
        table_sync: dict[str, Any] | None = None
        if isinstance(content_payload.get("tableData"), dict):
            try:
                table_sync = income_tax_service_module.persist_income_tax_epay_tax_rows(
                    user_id=current_user.id,
                    entity_id=scoped_entity_id,
                    workflow_type=workflow_type,
                    content_payload=content_payload,
                )
            except Exception as persist_error:
                table_sync = {
                    "persisted": False,
                    "rowsPersisted": 0,
                    "error": str(persist_error),
                }

        response_payload = {
            "status": str(result.get("status") or "completed").strip().lower(),
            "workflowType": workflow_type,
            "entity_id": scoped_entity_id,
            "currentUrl": str(result.get("currentUrl") or ""),
            "message": str(result.get("message") or "Income Tax Act selection submitted."),
            "steps": progress_steps,
        }
        if isinstance(table_sync, dict):
            response_payload["tableSync"] = table_sync
        return _income_tax_ok(response_payload)
    except PermissionError as error:
        return _income_tax_error(str(error), status_code=403, code="ENTITY_ACCESS_DENIED")
    except ValueError as error:
        if _is_income_tax_session_busy_error(str(error)):
            return _income_tax_error(str(error), status_code=409, code="SESSION_BUSY")
        if _is_income_tax_session_expired_error(str(error)):
            return _income_tax_error(str(error), status_code=409, code="SESSION_EXPIRED")
        if _is_income_tax_session_inactive_error(str(error)):
            return _income_tax_error(str(error), status_code=409, code="SESSION_REQUIRED")
        if _is_income_tax_waiting_for_user_error(str(error)):
            return _income_tax_error(str(error), status_code=409, code="WAITING_FOR_USER")
        return _income_tax_error(str(error), status_code=400, code="INVALID_INPUT")
    except FileNotFoundError as error:
        return _income_tax_error(str(error), status_code=500, code="AUTOMATION_RUNNER_MISSING")
    except Exception as error:
        return _income_tax_error(f"Failed to continue e-Pay Tax selection: {error}", status_code=500, code="INTERNAL_ERROR")


@router.get("/income-tax/epay-tax/rows")
def income_tax_epay_tax_rows(
    entity_id: str | None = None,
    company_id: str | None = None,
    workflowType: str | None = Query("deductor"),
    tabKey: str | None = Query("generated_challans"),
    applicableActKey: str | None = None,
    taxYear: str | None = None,
    typeOfPayment: str | None = None,
    status: str | None = None,
    savedOnFrom: str | None = None,
    savedOnTo: str | None = None,
    page: int = Query(1, ge=1),
    pageSize: int = Query(10, ge=1, le=200),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> JSONResponse:
    try:
        scoped_entity_id = _require_income_tax_entity_id(None, entity_id=entity_id, company_id=company_id)
        workflow_type = _resolve_income_tax_workflow_type(None, workflow_type=workflowType)
        _assert_income_tax_entity_access(scoped_entity_id, current_user.id)
        rows_payload = income_tax_service_module.list_income_tax_epay_tax_rows(
            user_id=current_user.id,
            entity_id=scoped_entity_id,
            workflow_type=workflow_type,
            applicable_act_key=applicableActKey,
            tab_key=tabKey,
            tax_year=taxYear,
            payment_type=typeOfPayment,
            status=status,
            saved_on_from=savedOnFrom,
            saved_on_to=savedOnTo,
            page=page,
            page_size=pageSize,
        )
        data = {
            **rows_payload,
            "entity_id": scoped_entity_id,
            "workflowType": workflow_type,
        }
        return _income_tax_ok(data)
    except PermissionError as error:
        return _income_tax_error(str(error), status_code=403, code="ENTITY_ACCESS_DENIED")
    except ValueError as error:
        return _income_tax_error(str(error), status_code=400, code="INVALID_INPUT")
    except Exception as error:
        return _income_tax_error(f"Failed to fetch e-Pay Tax rows: {error}", status_code=500, code="INTERNAL_ERROR")


@router.get("/income-tax/epay/acts")
def income_tax_epay_acts(
    entity_id: str | None = None,
    company_id: str | None = None,
    workflowType: str | None = Query("deductor"),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> JSONResponse:
    try:
        scoped_entity_id = _require_income_tax_entity_id(None, entity_id=entity_id, company_id=company_id)
        workflow_type = _resolve_income_tax_workflow_type(None, workflow_type=workflowType)
        _assert_income_tax_entity_access(scoped_entity_id, current_user.id)
        acts = income_tax_service_module.list_income_tax_epay_applicable_acts(
            user_id=current_user.id,
            entity_id=scoped_entity_id,
            workflow_type=workflow_type,
        )
        return _income_tax_ok(
            {
                "acts": acts,
                "entity_id": scoped_entity_id,
                "workflowType": workflow_type,
            }
        )
    except PermissionError as error:
        return _income_tax_error(str(error), status_code=403, code="ENTITY_ACCESS_DENIED")
    except ValueError as error:
        return _income_tax_error(str(error), status_code=400, code="INVALID_INPUT")
    except Exception as error:
        return _income_tax_error(f"Failed to fetch e-Pay Tax acts: {error}", status_code=500, code="INTERNAL_ERROR")


@router.post("/income-tax/epay/sync")
def income_tax_epay_sync(payload: IncomeTaxEpaySyncRequest, current_user: LocalAuthUser = Depends(get_current_user)) -> JSONResponse:
    try:
        scoped_entity_id = _require_income_tax_entity_id(payload)
        workflow_type = _resolve_income_tax_workflow_type(payload)
        _assert_income_tax_entity_access(scoped_entity_id, current_user.id)
        tabs = getattr(payload, "tabs", None)
        if tabs and isinstance(tabs, list):
            tabs = [str(item or "").strip() for item in tabs if str(item or "").strip()]
        else:
            tabs = []

        sync_result = income_tax_service_module.sync_income_tax_epay_tax_data(
            user_id=current_user.id,
            entity_id=scoped_entity_id,
            workflow_type=workflow_type,
            company_id=getattr(payload, "company_id", None),
            applicable_act_key=getattr(payload, "applicableActKey", None),
            applicable_act_label=getattr(payload, "applicableActLabel", None),
            tabs=tabs,
        )

        table_sync: dict[str, Any] | None = None
        try:
            table_sync = income_tax_service_module.persist_income_tax_epay_tax_rows(
                user_id=current_user.id,
                entity_id=scoped_entity_id,
                workflow_type=workflow_type,
                content_payload=sync_result,
            )
        except Exception as persist_error:
            table_sync = {
                "persisted": False,
                "rowsPersisted": 0,
                "error": str(persist_error),
            }

        acts = income_tax_service_module.list_income_tax_epay_applicable_acts(
            user_id=current_user.id,
            entity_id=scoped_entity_id,
            workflow_type=workflow_type,
        )

        data = {
            "status": str(sync_result.get("status") or "completed"),
            "syncStatus": str(sync_result.get("syncStatus") or "success"),
            "acts": acts,
            "results": sync_result.get("results") if isinstance(sync_result.get("results"), list) else [],
            "workflowType": workflow_type,
            "entity_id": scoped_entity_id,
        }
        if isinstance(table_sync, dict):
            data["tableSync"] = table_sync
        return _income_tax_ok(data)
    except PermissionError as error:
        return _income_tax_error(str(error), status_code=403, code="ENTITY_ACCESS_DENIED")
    except ValueError as error:
        if _is_income_tax_session_busy_error(str(error)):
            return _income_tax_error(str(error), status_code=409, code="SESSION_BUSY")
        if _is_income_tax_session_expired_error(str(error)):
            return _income_tax_error(str(error), status_code=409, code="SESSION_EXPIRED")
        if _is_income_tax_session_inactive_error(str(error)):
            return _income_tax_error(str(error), status_code=409, code="SESSION_REQUIRED")
        if _is_income_tax_waiting_for_user_error(str(error)):
            return _income_tax_error(str(error), status_code=409, code="WAITING_FOR_USER")
        return _income_tax_error(str(error), status_code=400, code="INVALID_INPUT")
    except FileNotFoundError as error:
        return _income_tax_error(str(error), status_code=500, code="AUTOMATION_RUNNER_MISSING")
    except RuntimeError as error:
        error_code = str(getattr(error, "code", None) or "EPAY_DB_SYNC_FAILED").strip() or "EPAY_DB_SYNC_FAILED"
        client_codes = {
            "EPAY_ACT_DROPDOWN_NOT_FOUND",
            "EPAY_ACT_OPTIONS_NOT_FOUND",
            "EPAY_TAB_NOT_FOUND",
            "EPAY_TABLE_NOT_FOUND",
            "EPAY_PAGINATION_FAILED",
            "EPAY_DB_SYNC_FAILED",
            "UNKNOWN_ACTION",
        }
        status_code = 400 if error_code in client_codes else 500
        return _income_tax_error(str(error), status_code=status_code, code=error_code)
    except Exception as error:
        return _income_tax_error(f"Failed to sync e-Pay Tax rows: {error}", status_code=500, code="INTERNAL_ERROR")


@router.get("/income-tax/epay/rows")
def income_tax_epay_rows(
    entity_id: str | None = None,
    company_id: str | None = None,
    workflowType: str | None = Query("deductor"),
    applicableActKey: str | None = None,
    tabType: str | None = Query("saved_drafts"),
    tabKey: str | None = None,
    taxYear: str | None = None,
    typeOfPayment: str | None = None,
    status: str | None = None,
    savedOnFrom: str | None = None,
    savedOnTo: str | None = None,
    page: int = Query(1, ge=1),
    pageSize: int = Query(50, ge=1, le=200),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> JSONResponse:
    try:
        scoped_entity_id = _require_income_tax_entity_id(None, entity_id=entity_id, company_id=company_id)
        workflow_type = _resolve_income_tax_workflow_type(None, workflow_type=workflowType)
        _assert_income_tax_entity_access(scoped_entity_id, current_user.id)

        effective_tab = tabKey or tabType
        rows_payload = income_tax_service_module.list_income_tax_epay_tax_rows(
            user_id=current_user.id,
            entity_id=scoped_entity_id,
            workflow_type=workflow_type,
            applicable_act_key=applicableActKey,
            tab_key=effective_tab,
            tax_year=taxYear,
            payment_type=typeOfPayment,
            status=status,
            saved_on_from=savedOnFrom,
            saved_on_to=savedOnTo,
            page=page,
            page_size=pageSize,
        )

        data = {
            **rows_payload,
            "entity_id": scoped_entity_id,
            "workflowType": workflow_type,
            "tabType": rows_payload.get("tabKey"),
        }
        return _income_tax_ok(data)
    except PermissionError as error:
        return _income_tax_error(str(error), status_code=403, code="ENTITY_ACCESS_DENIED")
    except ValueError as error:
        return _income_tax_error(str(error), status_code=400, code="INVALID_INPUT")
    except Exception as error:
        return _income_tax_error(f"Failed to fetch e-Pay rows: {error}", status_code=500, code="INTERNAL_ERROR")


@router.post("/income-tax/epay/payment-history/download")
def income_tax_epay_payment_history_download(
    payload: IncomeTaxEpayPaymentHistoryDownloadRequest,
    current_user: LocalAuthUser = Depends(get_current_user),
) -> JSONResponse:
    try:
        scoped_entity_id = _require_income_tax_entity_id(payload)
        workflow_type = _resolve_income_tax_workflow_type(payload)
        _assert_income_tax_entity_access(scoped_entity_id, current_user.id)

        row_id = str(getattr(payload, "rowId", None) or "").strip()
        if not row_id:
            raise ValueError("rowId is required")

        row_record = income_tax_service_module.get_income_tax_epay_tax_row_by_id(
            user_id=current_user.id,
            entity_id=scoped_entity_id,
            workflow_type=workflow_type,
            row_id=row_id,
        )
        if not row_record:
            return _income_tax_error("E-Pay row not found", status_code=404, code="EPAY_ROW_NOT_FOUND")

        row_tab_key = str(row_record.get("tabKey") or "")
        if row_tab_key != income_tax_service_module.INCOME_TAX_EPAY_TAB_PAYMENT_HISTORY:
            return _income_tax_error("Download from portal is supported only for Payment History rows", status_code=400, code="EPAY_INVALID_TAB")

        applicable_act_key = str(getattr(payload, "applicableActKey", None) or row_record.get("applicableActKey") or "").strip()
        applicable_act_label = str(getattr(payload, "applicableActLabel", None) or row_record.get("applicableActLabel") or "").strip()

        download_result = income_tax_service_module.download_income_tax_epay_payment_history(
            user_id=current_user.id,
            entity_id=scoped_entity_id,
            workflow_type=workflow_type,
            company_id=getattr(payload, "company_id", None),
            applicable_act_key=applicable_act_key or None,
            applicable_act_label=applicable_act_label or None,
            cin=str(row_record.get("cin") or "").strip() or None,
            bank_reference_number=str(row_record.get("bankReferenceNumber") or "").strip() or None,
            assessment_year=str(row_record.get("assessmentYear") or "").strip() or None,
            type_of_payment=str(row_record.get("typeOfPayment") or "").strip() or None,
            amount=str(row_record.get("amount") or "").strip() or None,
            payment_date_time=str(row_record.get("paymentDateTime") or "").strip() or None,
        )

        file_payload = download_result.get("file") if isinstance(download_result.get("file"), dict) else {}
        if not file_payload:
            return _income_tax_error("Failed to capture downloaded file.", status_code=500, code="EPAY_DOWNLOAD_FAILED")

        income_tax_service_module.attach_income_tax_epay_row_file_metadata(
            user_id=current_user.id,
            entity_id=scoped_entity_id,
            workflow_type=workflow_type,
            row_id=row_id,
            file_payload=file_payload,
        )

        refreshed_row = income_tax_service_module.get_income_tax_epay_tax_row_by_id(
            user_id=current_user.id,
            entity_id=scoped_entity_id,
            workflow_type=workflow_type,
            row_id=row_id,
        )

        return _income_tax_ok(
            {
                "status": str(download_result.get("status") or "completed"),
                "workflowType": workflow_type,
                "entity_id": scoped_entity_id,
                "applicableActKey": str(download_result.get("applicableActKey") or applicable_act_key or ""),
                "applicableActLabel": str(download_result.get("applicableActLabel") or applicable_act_label or ""),
                "file": file_payload,
                "row": refreshed_row if isinstance(refreshed_row, dict) else row_record,
            }
        )
    except PermissionError as error:
        return _income_tax_error(str(error), status_code=403, code="ENTITY_ACCESS_DENIED")
    except ValueError as error:
        if _is_income_tax_session_busy_error(str(error)):
            return _income_tax_error(str(error), status_code=409, code="SESSION_BUSY")
        if _is_income_tax_session_expired_error(str(error)):
            return _income_tax_error(str(error), status_code=409, code="SESSION_EXPIRED")
        if _is_income_tax_session_inactive_error(str(error)):
            return _income_tax_error(str(error), status_code=409, code="SESSION_REQUIRED")
        if _is_income_tax_waiting_for_user_error(str(error)):
            return _income_tax_error(str(error), status_code=409, code="WAITING_FOR_USER")
        return _income_tax_error(str(error), status_code=400, code="INVALID_INPUT")
    except FileNotFoundError as error:
        return _income_tax_error(str(error), status_code=500, code="AUTOMATION_RUNNER_MISSING")
    except RuntimeError as error:
        error_code = str(getattr(error, "code", None) or "EPAY_DOWNLOAD_FAILED").strip() or "EPAY_DOWNLOAD_FAILED"
        status_code = 400 if error_code in {"EPAY_ROW_NOT_FOUND", "EPAY_DOWNLOAD_MENU_NOT_FOUND", "EPAY_DOWNLOAD_FAILED"} else 500
        return _income_tax_error(str(error), status_code=status_code, code=error_code)
    except Exception as error:
        return _income_tax_error(f"Failed to download payment history document: {error}", status_code=500, code="INTERNAL_ERROR")


@router.get("/income-tax/epay/files/{fileId}")
def income_tax_epay_file_download(
    fileId: str,
    entity_id: str | None = None,
    company_id: str | None = None,
    workflowType: str | None = Query("deductor"),
    mode: str = Query("download"),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    return income_tax_file_download(
        fileId=fileId,
        entity_id=entity_id,
        company_id=company_id,
        workflowType=workflowType,
        mode=mode,
        current_user=current_user,
    )


@router.delete("/income-tax/epay/files/{fileId}")
def income_tax_epay_file_delete(
    fileId: str,
    entity_id: str | None = None,
    company_id: str | None = None,
    workflowType: str | None = Query("deductor"),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> JSONResponse:
    return income_tax_file_delete(
        fileId=fileId,
        entity_id=entity_id,
        company_id=company_id,
        workflowType=workflowType,
        current_user=current_user,
    )


@router.get("/income-tax/filed-forms/list")
def income_tax_filed_forms_list(
    entity_id: str | None = None,
    company_id: str | None = None,
    workflowType: str | None = Query("deductor"),
    applicableFormActKey: str | None = Query(None),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> JSONResponse:
    try:
        scoped_entity_id = _require_income_tax_entity_id(None, entity_id=entity_id, company_id=company_id)
        workflow_type = _resolve_income_tax_workflow_type(None, workflow_type=workflowType)
        _assert_income_tax_entity_access(scoped_entity_id, current_user.id)
        if not str(applicableFormActKey or "").strip():
            return _income_tax_error("applicableFormActKey is required", status_code=400, code="INVALID_INPUT")

        rows = income_tax_service_module.list_income_tax_filed_forms_rows(
            user_id=current_user.id,
            entity_id=scoped_entity_id,
            workflow_type=workflow_type,
            applicable_form_act_key=str(applicableFormActKey or "").strip(),
        )
        applicable_key = income_tax_service_module.normalize_filed_forms_act_key(applicableFormActKey, None)
        applicable_label = income_tax_service_module.normalize_filed_forms_act_label(applicable_key, None)

        return _income_tax_ok(
            {
                "items": rows,
                "total": len(rows),
                "applicableFormActKey": applicable_key,
                "applicableFormActLabel": applicable_label,
                "entity_id": scoped_entity_id,
                "workflowType": workflow_type,
            }
        )
    except PermissionError as error:
        return _income_tax_error(str(error), status_code=403, code="ENTITY_ACCESS_DENIED")
    except ValueError as error:
        return _income_tax_error(str(error), status_code=400, code="INVALID_INPUT")
    except Exception as error:
        return _income_tax_error(f"Failed to fetch filed forms list: {error}", status_code=500, code="INTERNAL_ERROR")


@router.post("/income-tax/filed-forms/sync")
def income_tax_filed_forms_sync(payload: IncomeTaxFiledFormsSyncRequest, current_user: LocalAuthUser = Depends(get_current_user)) -> JSONResponse:
    try:
        scoped_entity_id = _require_income_tax_entity_id(payload)
        workflow_type = _resolve_income_tax_workflow_type(payload)
        _assert_income_tax_entity_access(scoped_entity_id, current_user.id)

        applicable_key = income_tax_service_module.normalize_filed_forms_act_key(
            getattr(payload, "applicableFormActKey", None),
            getattr(payload, "applicableFormActLabel", None),
        )
        applicable_label = income_tax_service_module.normalize_filed_forms_act_label(
            applicable_key,
            getattr(payload, "applicableFormActLabel", None),
        )

        sync_result = income_tax_service_module.sync_income_tax_filed_forms_data(
            user_id=current_user.id,
            entity_id=scoped_entity_id,
            workflow_type=workflow_type,
            company_id=getattr(payload, "company_id", None),
            applicable_form_act_key=applicable_key,
            applicable_form_act_label=applicable_label,
        )
        rows = sync_result.get("rows") if isinstance(sync_result.get("rows"), list) else []
        persist_result = income_tax_service_module.persist_income_tax_filed_forms_rows(
            user_id=current_user.id,
            entity_id=scoped_entity_id,
            workflow_type=workflow_type,
            applicable_form_act_key=applicable_key,
            applicable_form_act_label=applicable_label,
            rows=rows,
        )
        db_rows = income_tax_service_module.list_income_tax_filed_forms_rows(
            user_id=current_user.id,
            entity_id=scoped_entity_id,
            workflow_type=workflow_type,
            applicable_form_act_key=applicable_key,
        )

        return _income_tax_ok(
            {
                "status": str(sync_result.get("status") or "completed"),
                "syncStatus": str(sync_result.get("syncStatus") or "success"),
                "applicableFormActKey": applicable_key,
                "applicableFormActLabel": applicable_label,
                "rows": db_rows,
                "tableSync": persist_result,
                "entity_id": scoped_entity_id,
                "workflowType": workflow_type,
            }
        )
    except PermissionError as error:
        return _income_tax_error(str(error), status_code=403, code="ENTITY_ACCESS_DENIED")
    except ValueError as error:
        if _is_income_tax_session_busy_error(str(error)):
            return _income_tax_error(str(error), status_code=409, code="SESSION_BUSY")
        if _is_income_tax_session_expired_error(str(error)):
            return _income_tax_error(str(error), status_code=409, code="SESSION_EXPIRED")
        if _is_income_tax_session_inactive_error(str(error)):
            return _income_tax_error(str(error), status_code=409, code="SESSION_REQUIRED")
        if _is_income_tax_waiting_for_user_error(str(error)):
            return _income_tax_error(str(error), status_code=409, code="WAITING_FOR_USER")
        return _income_tax_error(str(error), status_code=400, code="INVALID_INPUT")
    except FileNotFoundError as error:
        return _income_tax_error(str(error), status_code=500, code="AUTOMATION_RUNNER_MISSING")
    except RuntimeError as error:
        error_code = str(getattr(error, "code", None) or "DB_SYNC_FAILED").strip() or "DB_SYNC_FAILED"
        return _income_tax_error(str(error), status_code=400, code=error_code)
    except Exception as error:
        return _income_tax_error(f"Failed to sync filed forms: {error}", status_code=500, code="INTERNAL_ERROR")


@router.post("/income-tax/filed-forms/view-all")
def income_tax_filed_forms_view_all(
    payload: IncomeTaxFiledFormsViewAllRequest,
    current_user: LocalAuthUser = Depends(get_current_user),
) -> JSONResponse:
    try:
        scoped_entity_id = _require_income_tax_entity_id(payload)
        workflow_type = _resolve_income_tax_workflow_type(payload)
        _assert_income_tax_entity_access(scoped_entity_id, current_user.id)

        filed_form_id = str(getattr(payload, "filedFormId", None) or "").strip()
        filed_form = income_tax_service_module.get_income_tax_filed_form_row_by_id(
            user_id=current_user.id,
            entity_id=scoped_entity_id,
            workflow_type=workflow_type,
            filed_form_id=filed_form_id,
        )
        if not filed_form:
            return _income_tax_error("Filed form row not found", status_code=404, code="FILED_FORM_ROW_NOT_FOUND")

        sync_result = income_tax_service_module.view_all_income_tax_filed_form_details(
            user_id=current_user.id,
            entity_id=scoped_entity_id,
            workflow_type=workflow_type,
            company_id=getattr(payload, "company_id", None),
            applicable_form_act_key=filed_form.get("applicableFormActKey"),
            applicable_form_act_label=filed_form.get("applicableFormActLabel"),
            form_type=filed_form.get("formType"),
            form_name=filed_form.get("formName"),
            statement_description=filed_form.get("statementDescription"),
        )
        details = sync_result.get("details") if isinstance(sync_result.get("details"), list) else []
        income_tax_service_module.persist_income_tax_filed_form_details(
            user_id=current_user.id,
            entity_id=scoped_entity_id,
            workflow_type=workflow_type,
            filed_form_id=filed_form_id,
            filed_form_row=filed_form,
            details=details,
        )
        db_details = income_tax_service_module.list_income_tax_filed_form_details(
            user_id=current_user.id,
            entity_id=scoped_entity_id,
            workflow_type=workflow_type,
            filed_form_id=filed_form_id,
        )
        return _income_tax_ok(
            {
                "status": str(sync_result.get("status") or "completed"),
                "filedForm": filed_form,
                "details": db_details,
                "entity_id": scoped_entity_id,
                "workflowType": workflow_type,
            }
        )
    except PermissionError as error:
        return _income_tax_error(str(error), status_code=403, code="ENTITY_ACCESS_DENIED")
    except ValueError as error:
        message = str(error)
        if _is_income_tax_session_busy_error(message):
            return _income_tax_error(message, status_code=409, code="SESSION_BUSY")
        if _is_income_tax_session_expired_error(message):
            return _income_tax_error(message, status_code=409, code="SESSION_EXPIRED")
        if _is_income_tax_session_inactive_error(message):
            return _income_tax_error(message, status_code=409, code="SESSION_REQUIRED")
        if _is_income_tax_waiting_for_user_error(message):
            return _income_tax_error(message, status_code=409, code="WAITING_FOR_USER")
        return _income_tax_error(message, status_code=400, code="INVALID_INPUT")
    except RuntimeError as error:
        error_code = str(getattr(error, "code", None) or "FILED_FORM_DETAILS_NOT_FOUND").strip() or "FILED_FORM_DETAILS_NOT_FOUND"
        return _income_tax_error(str(error), status_code=400, code=error_code)
    except FileNotFoundError as error:
        return _income_tax_error(str(error), status_code=500, code="AUTOMATION_RUNNER_MISSING")
    except Exception as error:
        return _income_tax_error(f"Failed to fetch filed form details: {error}", status_code=500, code="INTERNAL_ERROR")


@router.get("/income-tax/filed-forms/{filedFormId}/details")
def income_tax_filed_forms_details(
    filedFormId: str,
    entity_id: str | None = None,
    company_id: str | None = None,
    workflowType: str | None = Query("deductor"),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> JSONResponse:
    try:
        scoped_entity_id = _require_income_tax_entity_id(None, entity_id=entity_id, company_id=company_id)
        workflow_type = _resolve_income_tax_workflow_type(None, workflow_type=workflowType)
        _assert_income_tax_entity_access(scoped_entity_id, current_user.id)

        filed_form = income_tax_service_module.get_income_tax_filed_form_row_by_id(
            user_id=current_user.id,
            entity_id=scoped_entity_id,
            workflow_type=workflow_type,
            filed_form_id=filedFormId,
        )
        if not filed_form:
            return _income_tax_error("Filed form row not found", status_code=404, code="FILED_FORM_ROW_NOT_FOUND")

        details = income_tax_service_module.list_income_tax_filed_form_details(
            user_id=current_user.id,
            entity_id=scoped_entity_id,
            workflow_type=workflow_type,
            filed_form_id=filedFormId,
        )
        return _income_tax_ok(
            {
                "filedForm": filed_form,
                "details": details,
                "entity_id": scoped_entity_id,
                "workflowType": workflow_type,
            }
        )
    except PermissionError as error:
        return _income_tax_error(str(error), status_code=403, code="ENTITY_ACCESS_DENIED")
    except ValueError as error:
        return _income_tax_error(str(error), status_code=400, code="INVALID_INPUT")
    except Exception as error:
        return _income_tax_error(f"Failed to fetch filed form details: {error}", status_code=500, code="INTERNAL_ERROR")


@router.post("/income-tax/filed-forms/details/download")
def income_tax_filed_forms_details_download(
    payload: IncomeTaxFiledFormsDetailsDownloadRequest,
    current_user: LocalAuthUser = Depends(get_current_user),
) -> JSONResponse:
    try:
        scoped_entity_id = _require_income_tax_entity_id(payload)
        workflow_type = _resolve_income_tax_workflow_type(payload)
        _assert_income_tax_entity_access(scoped_entity_id, current_user.id)

        detail_row_id = str(getattr(payload, "detailRowId", None) or "").strip()
        detail_row = income_tax_service_module.get_income_tax_filed_form_detail_row_by_id(
            user_id=current_user.id,
            entity_id=scoped_entity_id,
            workflow_type=workflow_type,
            detail_row_id=detail_row_id,
        )
        if not detail_row:
            return _income_tax_error("Filed form detail row not found", status_code=404, code="FILED_FORM_DETAILS_NOT_FOUND")

        filed_form = income_tax_service_module.get_income_tax_filed_form_row_by_id(
            user_id=current_user.id,
            entity_id=scoped_entity_id,
            workflow_type=workflow_type,
            filed_form_id=detail_row.get("filedFormId"),
        )
        if not filed_form:
            return _income_tax_error("Filed form row not found", status_code=404, code="FILED_FORM_ROW_NOT_FOUND")

        document_type = str(getattr(payload, "documentType", None) or detail_row.get("documentType") or "form").strip().lower() or "form"
        download_result = income_tax_service_module.download_income_tax_filed_form_detail_document(
            user_id=current_user.id,
            entity_id=scoped_entity_id,
            workflow_type=workflow_type,
            company_id=getattr(payload, "company_id", None),
            applicable_form_act_key=filed_form.get("applicableFormActKey"),
            applicable_form_act_label=filed_form.get("applicableFormActLabel"),
            form_type=filed_form.get("formType"),
            form_name=filed_form.get("formName"),
            statement_description=filed_form.get("statementDescription"),
            assessment_year=detail_row.get("assessmentYear"),
            assessment_year_display=detail_row.get("assessmentYearDisplay"),
            filing_type=detail_row.get("filingType"),
            filing_date=detail_row.get("filingDate"),
            acknowledgement_no=detail_row.get("acknowledgementNo"),
            document_type=document_type,
        )

        file_payload = download_result.get("file") if isinstance(download_result.get("file"), dict) else {}
        if not file_payload:
            return _income_tax_error("Failed to capture downloaded file.", status_code=500, code="FILED_FORM_DOWNLOAD_FAILED")

        income_tax_service_module.attach_income_tax_filed_form_detail_file_metadata(
            user_id=current_user.id,
            entity_id=scoped_entity_id,
            workflow_type=workflow_type,
            detail_row_id=detail_row_id,
            file_payload=file_payload,
        )
        refreshed_detail = income_tax_service_module.get_income_tax_filed_form_detail_row_by_id(
            user_id=current_user.id,
            entity_id=scoped_entity_id,
            workflow_type=workflow_type,
            detail_row_id=detail_row_id,
        )
        return _income_tax_ok(
            {
                "status": str(download_result.get("status") or "completed"),
                "documentType": str(download_result.get("documentType") or document_type),
                "file": file_payload,
                "detail": refreshed_detail if isinstance(refreshed_detail, dict) else detail_row,
                "entity_id": scoped_entity_id,
                "workflowType": workflow_type,
            }
        )
    except PermissionError as error:
        return _income_tax_error(str(error), status_code=403, code="ENTITY_ACCESS_DENIED")
    except ValueError as error:
        message = str(error)
        if _is_income_tax_session_busy_error(message):
            return _income_tax_error(message, status_code=409, code="SESSION_BUSY")
        if _is_income_tax_session_expired_error(message):
            return _income_tax_error(message, status_code=409, code="SESSION_EXPIRED")
        if _is_income_tax_session_inactive_error(message):
            return _income_tax_error(message, status_code=409, code="SESSION_REQUIRED")
        if _is_income_tax_waiting_for_user_error(message):
            return _income_tax_error(message, status_code=409, code="WAITING_FOR_USER")
        return _income_tax_error(message, status_code=400, code="INVALID_INPUT")
    except RuntimeError as error:
        error_code = str(getattr(error, "code", None) or "FILED_FORM_DOWNLOAD_FAILED").strip() or "FILED_FORM_DOWNLOAD_FAILED"
        return _income_tax_error(str(error), status_code=400, code=error_code)
    except FileNotFoundError as error:
        return _income_tax_error(str(error), status_code=500, code="AUTOMATION_RUNNER_MISSING")
    except Exception as error:
        return _income_tax_error(f"Failed to download filed form detail document: {error}", status_code=500, code="INTERNAL_ERROR")


@router.post("/income-tax/login-test")
def income_tax_login_test(payload: IncomeTaxLoginTestRequest, current_user: LocalAuthUser = Depends(get_current_user)) -> JSONResponse:
    try:
        scoped_entity_id = _require_income_tax_entity_id(payload)
        workflow_type = _resolve_income_tax_workflow_type(payload)
        _assert_income_tax_entity_access(scoped_entity_id, current_user.id)
        portal_user_id, portal_password = _require_income_tax_credentials(payload)

        # Phase 3: Playwright login smoke test with diagnostics and supervised CAPTCHA/OTP wait flow.
        result = income_tax_service_module.run_portal_login_test(
            user_id=current_user.id,
            entity_id=scoped_entity_id,
            workflow_type=workflow_type,
            company_id=getattr(payload, "company_id", None),
            portal_user_id=portal_user_id,
            portal_password=portal_password,
            pan_number=getattr(payload, "panNumber", None),
            tan_number=getattr(payload, "tanNumber", None),
        )

        response_data = {
            "job": result.get("job"),
            "status": result.get("status"),
            "workflowType": workflow_type,
            "dashboardReached": bool(result.get("dashboardReached")),
            "steps": result.get("steps") if isinstance(result.get("steps"), list) else [],
            "diagnostics": result.get("diagnostics") if isinstance(result.get("diagnostics"), dict) else None,
            "entity_id": scoped_entity_id,
        }

        if bool(result.get("success")):
            return _income_tax_ok(response_data)

        error_message = str(result.get("error") or "Portal login test failed")
        error_code = str(result.get("code") or "PORTAL_LOGIN_TEST_FAILED")
        status_code = 400
        if str(result.get("status") or "") == "waiting_for_user":
            status_code = 409
        return _income_tax_error_with_data(error_message, response_data, status_code=status_code, code=error_code)
    except PermissionError as error:
        return _income_tax_error(str(error), status_code=403, code="ENTITY_ACCESS_DENIED")
    except ValueError as error:
        return _income_tax_error(str(error), status_code=400, code="INVALID_INPUT")
    except FileNotFoundError as error:
        return _income_tax_error(str(error), status_code=500, code="AUTOMATION_RUNNER_MISSING")
    except Exception as error:
        return _income_tax_error(f"Failed to run login smoke test: {error}", status_code=500, code="INTERNAL_ERROR")


@router.post("/income-tax/itr/download")
def income_tax_itr_download(payload: IncomeTaxItrDownloadRequest, current_user: LocalAuthUser = Depends(get_current_user)) -> JSONResponse:
    try:
        scoped_entity_id = _require_income_tax_entity_id(payload)
        workflow_type = _resolve_income_tax_workflow_type(payload)
        _assert_income_tax_entity_access(scoped_entity_id, current_user.id)
        assessment_year = income_tax_service_module.normalize_single_assessment_year(payload.assessmentYear)
        document_kind = income_tax_service_module.normalize_itr_document_kind(payload.documentKind)
        income_tax_service_module.assert_income_tax_active_session(
            user_id=current_user.id,
            entity_id=scoped_entity_id,
            workflow_type=workflow_type,
        )

        # Reuse active backend Income Tax Playwright session opened by Session Manager.
        job = income_tax_service_module.queue_itr_download_job(
            user_id=current_user.id,
            entity_id=scoped_entity_id,
            workflow_type=workflow_type,
            company_id=getattr(payload, "company_id", None),
            assessment_year=assessment_year,
            document_kind=document_kind,
            pan_number=getattr(payload, "panNumber", None),
            tan_number=getattr(payload, "tanNumber", None),
        )
        return _income_tax_ok(
            {
                "jobId": job["jobId"],
                "status": job["status"],
                "workflowType": workflow_type,
                "progressStep": job.get("progressStep"),
                "job": job,
                "entity_id": scoped_entity_id,
            }
        )
    except PermissionError as error:
        return _income_tax_error(str(error), status_code=403, code="ENTITY_ACCESS_DENIED")
    except ValueError as error:
        if _is_income_tax_session_busy_error(str(error)):
            return _income_tax_error(str(error), status_code=409, code="SESSION_BUSY")
        if _is_income_tax_session_expired_error(str(error)):
            return _income_tax_error(str(error), status_code=409, code="SESSION_EXPIRED")
        if _is_income_tax_session_inactive_error(str(error)):
            return _income_tax_error(str(error), status_code=409, code="SESSION_REQUIRED")
        if _is_income_tax_waiting_for_user_error(str(error)):
            return _income_tax_error(str(error), status_code=409, code="WAITING_FOR_USER")
        return _income_tax_error(str(error), status_code=400, code="INVALID_INPUT")
    except FileNotFoundError as error:
        return _income_tax_error(str(error), status_code=500, code="AUTOMATION_RUNNER_MISSING")
    except Exception as error:
        return _income_tax_error(f"Failed to queue ITR download: {error}", status_code=500, code="INTERNAL_ERROR")


@router.post("/income-tax/itr/bulk-download")
def income_tax_itr_bulk_download(payload: IncomeTaxItrBulkDownloadRequest, current_user: LocalAuthUser = Depends(get_current_user)) -> JSONResponse:
    try:
        scoped_entity_id = _require_income_tax_entity_id(payload)
        workflow_type = _resolve_income_tax_workflow_type(payload)
        _assert_income_tax_entity_access(scoped_entity_id, current_user.id)

        years = income_tax_service_module.normalize_bulk_assessment_years(payload.assessmentYears)
        document_kind = str(getattr(payload, "documentKind", None) or "").strip().lower()
        if not document_kind:
            fallback_kinds = [str(item or "").strip().lower() for item in getattr(payload, "documentKinds", [])]
            fallback_kinds = [kind for kind in fallback_kinds if kind]
            document_kind = fallback_kinds[0] if fallback_kinds else ""
        if not document_kind:
            raise ValueError("documentKind is required")
        normalized_kind = income_tax_service_module.normalize_itr_document_kind(document_kind)
        income_tax_service_module.assert_income_tax_active_session(
            user_id=current_user.id,
            entity_id=scoped_entity_id,
            workflow_type=workflow_type,
        )

        # Reuse active backend Income Tax Playwright session opened by Session Manager.
        job = income_tax_service_module.queue_itr_bulk_download_job(
            user_id=current_user.id,
            entity_id=scoped_entity_id,
            workflow_type=workflow_type,
            company_id=getattr(payload, "company_id", None),
            assessment_years=years,
            document_kind=normalized_kind,
            pan_number=getattr(payload, "panNumber", None),
            tan_number=getattr(payload, "tanNumber", None),
        )
        return _income_tax_ok(
            {
                "jobId": job["jobId"],
                "status": job["status"],
                "workflowType": workflow_type,
                "progressStep": job.get("progressStep"),
                "job": job,
                "entity_id": scoped_entity_id,
            }
        )
    except PermissionError as error:
        return _income_tax_error(str(error), status_code=403, code="ENTITY_ACCESS_DENIED")
    except ValueError as error:
        if _is_income_tax_session_busy_error(str(error)):
            return _income_tax_error(str(error), status_code=409, code="SESSION_BUSY")
        if _is_income_tax_session_expired_error(str(error)):
            return _income_tax_error(str(error), status_code=409, code="SESSION_EXPIRED")
        if _is_income_tax_session_inactive_error(str(error)):
            return _income_tax_error(str(error), status_code=409, code="SESSION_REQUIRED")
        if _is_income_tax_waiting_for_user_error(str(error)):
            return _income_tax_error(str(error), status_code=409, code="WAITING_FOR_USER")
        return _income_tax_error(str(error), status_code=400, code="INVALID_INPUT")
    except FileNotFoundError as error:
        return _income_tax_error(str(error), status_code=500, code="AUTOMATION_RUNNER_MISSING")
    except Exception as error:
        return _income_tax_error(f"Failed to queue bulk ITR download: {error}", status_code=500, code="INTERNAL_ERROR")


@router.post("/income-tax/26as/export-pdf")
def income_tax_26as_export_pdf(payload: IncomeTaxForm26AsExportRequest, current_user: LocalAuthUser = Depends(get_current_user)) -> JSONResponse:
    try:
        scoped_entity_id = _require_income_tax_entity_id(payload)
        workflow_type = _resolve_income_tax_workflow_type(payload)
        _assert_income_tax_entity_access(scoped_entity_id, current_user.id)

        assessment_year = income_tax_service_module.normalize_single_assessment_year(payload.assessmentYear)
        view_as_raw = str(getattr(payload, "viewAs", None) or getattr(payload, "viewType", None) or "").strip()
        if not view_as_raw:
            raise ValueError("viewAs is required")
        view_as = income_tax_service_module.normalize_form26as_view_type(view_as_raw)
        income_tax_service_module.assert_income_tax_active_session(
            user_id=current_user.id,
            entity_id=scoped_entity_id,
            workflow_type=workflow_type,
        )

        # Reuse active backend Income Tax Playwright session opened by Session Manager.
        job = income_tax_service_module.queue_form26as_export_job(
            user_id=current_user.id,
            entity_id=scoped_entity_id,
            workflow_type=workflow_type,
            company_id=getattr(payload, "company_id", None),
            assessment_year=assessment_year,
            view_as=view_as,
            pan_number=getattr(payload, "panNumber", None),
            tan_number=getattr(payload, "tanNumber", None),
        )
        job_id = str(job.get("jobId") or "")
        return _income_tax_ok(
            {
                "jobId": job_id,
                "jobStatus": str(job.get("status") or "queued"),
                "statusUrl": f"/api/external-connectors/income-tax/26as/export-status/{job_id}?company_id={scoped_entity_id}&workflowType={workflow_type}",
                "workflowType": workflow_type,
                "entity_id": scoped_entity_id,
            }
        )
    except PermissionError as error:
        return _income_tax_error(str(error), status_code=403, code="ENTITY_ACCESS_DENIED")
    except ValueError as error:
        if _is_income_tax_session_busy_error(str(error)):
            return _income_tax_error(str(error), status_code=409, code="SESSION_BUSY")
        if _is_income_tax_session_expired_error(str(error)):
            return _income_tax_error(str(error), status_code=409, code="SESSION_EXPIRED")
        if _is_income_tax_session_inactive_error(str(error)):
            return _income_tax_error(str(error), status_code=409, code="SESSION_REQUIRED")
        if _is_income_tax_waiting_for_user_error(str(error)):
            return _income_tax_error(str(error), status_code=409, code="WAITING_FOR_USER")
        return _income_tax_error(str(error), status_code=400, code="INVALID_INPUT")
    except FileNotFoundError as error:
        return _income_tax_error(str(error), status_code=500, code="AUTOMATION_RUNNER_MISSING")
    except Exception as error:
        return _income_tax_error(f"Failed to queue Form 26AS export: {error}", status_code=500, code="INTERNAL_ERROR")


@router.post("/income-tax/26as/prepare")
def income_tax_26as_prepare(payload: IncomeTaxForm26AsPrepareRequest, current_user: LocalAuthUser = Depends(get_current_user)) -> JSONResponse:
    try:
        scoped_entity_id = _require_income_tax_entity_id(payload)
        workflow_type = _resolve_income_tax_workflow_type(payload)
        _assert_income_tax_entity_access(scoped_entity_id, current_user.id)

        prepared = income_tax_service_module.prepare_income_tax_form26as(
            user_id=current_user.id,
            entity_id=scoped_entity_id,
            workflow_type=workflow_type,
            company_id=getattr(payload, "company_id", None),
        )

        return _income_tax_ok(
            {
                "workflowType": workflow_type,
                "status": str(prepared.get("status") or "ready"),
                "assessmentYears": prepared.get("assessmentYears") if isinstance(prepared.get("assessmentYears"), list) else [],
                "viewTypes": prepared.get("viewTypes") if isinstance(prepared.get("viewTypes"), list) else [],
                "source": str(prepared.get("source") or "portal"),
                "cached": bool(prepared.get("cached")),
            }
        )
    except PermissionError as error:
        return _income_tax_error(str(error), status_code=403, code="ENTITY_ACCESS_DENIED")
    except ValueError as error:
        if _is_income_tax_session_busy_error(str(error)):
            return _income_tax_error(str(error), status_code=409, code="SESSION_BUSY")
        if _is_income_tax_session_expired_error(str(error)):
            return _income_tax_error(str(error), status_code=409, code="SESSION_EXPIRED")
        if _is_income_tax_session_inactive_error(str(error)):
            return _income_tax_error(str(error), status_code=409, code="SESSION_REQUIRED")
        if _is_income_tax_waiting_for_user_error(str(error)):
            return _income_tax_error(str(error), status_code=409, code="WAITING_FOR_USER")
        return _income_tax_error(str(error), status_code=400, code="INVALID_INPUT")
    except RuntimeError as error:
        return _income_tax_error(str(error), status_code=500, code="FORM26AS_PREPARE_FAILED")
    except FileNotFoundError as error:
        return _income_tax_error(str(error), status_code=500, code="AUTOMATION_RUNNER_MISSING")
    except Exception as error:
        return _income_tax_error(f"Failed to prepare Form 26AS: {error}", status_code=500, code="INTERNAL_ERROR")


@router.post("/income-tax/26as/download")
def income_tax_26as_download(payload: IncomeTaxForm26AsDownloadRequest, current_user: LocalAuthUser = Depends(get_current_user)) -> JSONResponse:
    try:
        scoped_entity_id = _require_income_tax_entity_id(payload)
        workflow_type = _resolve_income_tax_workflow_type(payload)
        _assert_income_tax_entity_access(scoped_entity_id, current_user.id)
        income_tax_service_module.assert_income_tax_active_session(
            user_id=current_user.id,
            entity_id=scoped_entity_id,
            workflow_type=workflow_type,
        )

        assessment_year_value = str(getattr(payload, "assessmentYearValue", None) or "").strip()
        assessment_year_label = str(getattr(payload, "assessmentYearLabel", None) or "").strip()
        view_type = str(getattr(payload, "viewType", None) or "").strip()
        if not assessment_year_value:
            raise ValueError("assessmentYearValue is required")
        if not assessment_year_label:
            raise ValueError("assessmentYearLabel is required")
        if not view_type:
            raise ValueError("viewType is required")

        result = income_tax_service_module.download_income_tax_form26as(
            user_id=current_user.id,
            entity_id=scoped_entity_id,
            workflow_type=workflow_type,
            company_id=getattr(payload, "company_id", None),
            assessment_year_value=assessment_year_value,
            assessment_year_label=assessment_year_label,
            view_type=view_type,
        )
        if not bool(result.get("success", True)):
            result_code = str(result.get("code") or "").strip() or "FORM26AS_DOWNLOAD_FAILED"
            status_code = 409 if result_code == "FORM26AS_LARGE_ON_DEMAND_REQUIRED" else 400
            return _income_tax_error_with_data(
                str(result.get("error") or "Form 26AS download failed"),
                result.get("data") if isinstance(result.get("data"), dict) else {},
                status_code=status_code,
                code=result_code,
            )
        return _income_tax_ok(
            {
                "workflowType": workflow_type,
                "status": str(result.get("status") or "completed"),
                "assessmentYearValue": str(result.get("assessmentYearValue") or assessment_year_value),
                "assessmentYearLabel": str(result.get("assessmentYearLabel") or assessment_year_label),
                "viewType": str(result.get("viewType") or view_type).upper(),
                "file": result.get("file") if isinstance(result.get("file"), dict) else {},
            }
        )
    except PermissionError as error:
        return _income_tax_error(str(error), status_code=403, code="ENTITY_ACCESS_DENIED")
    except ValueError as error:
        if _is_income_tax_session_busy_error(str(error)):
            return _income_tax_error(str(error), status_code=409, code="SESSION_BUSY")
        if _is_income_tax_session_expired_error(str(error)):
            return _income_tax_error(str(error), status_code=409, code="SESSION_EXPIRED")
        if _is_income_tax_session_inactive_error(str(error)):
            return _income_tax_error(str(error), status_code=409, code="SESSION_REQUIRED")
        if _is_income_tax_waiting_for_user_error(str(error)):
            return _income_tax_error(str(error), status_code=409, code="WAITING_FOR_USER")
        return _income_tax_error(str(error), status_code=400, code="INVALID_INPUT")
    except RuntimeError as error:
        return _income_tax_error(str(error), status_code=500, code="FORM26AS_DOWNLOAD_FAILED")
    except FileNotFoundError as error:
        return _income_tax_error(str(error), status_code=500, code="AUTOMATION_RUNNER_MISSING")
    except Exception as error:
        return _income_tax_error(f"Failed to download Form 26AS: {error}", status_code=500, code="INTERNAL_ERROR")


@router.get("/income-tax/26as/export-status/{jobId}")
def income_tax_26as_export_status(
    jobId: str,
    entity_id: str | None = None,
    company_id: str | None = None,
    workflowType: str | None = Query("deductor"),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> JSONResponse:
    try:
        scoped_entity_id = _require_income_tax_entity_id(None, entity_id=entity_id, company_id=company_id)
        workflow_type = _resolve_income_tax_workflow_type(None, workflow_type=workflowType)
        _assert_income_tax_entity_access(scoped_entity_id, current_user.id)
        job = income_tax_service_module.get_job(
            jobId,
            user_id=current_user.id,
            entity_id=scoped_entity_id,
            workflow_type=workflow_type,
        )
        if not job:
            return _income_tax_error("Job not found", status_code=404, code="JOB_NOT_FOUND")
        status_payload = _normalize_form26as_status_payload(job, scoped_entity_id, workflow_type)
        return _income_tax_ok(status_payload)
    except PermissionError as error:
        return _income_tax_error(str(error), status_code=403, code="ENTITY_ACCESS_DENIED")
    except ValueError as error:
        return _income_tax_error(str(error), status_code=400, code="INVALID_INPUT")
    except Exception as error:
        return _income_tax_error(f"Failed to fetch Form 26AS export status: {error}", status_code=500, code="INTERNAL_ERROR")


@router.post("/income-tax/26as/view")
def income_tax_26as_view(payload: IncomeTaxForm26AsViewRequest, current_user: LocalAuthUser = Depends(get_current_user)) -> JSONResponse:
    try:
        scoped_entity_id = _require_income_tax_entity_id(payload)
        workflow_type = _resolve_income_tax_workflow_type(payload)
        _assert_income_tax_entity_access(scoped_entity_id, current_user.id)
        assessment_year = income_tax_service_module.normalize_single_assessment_year(payload.assessmentYear)
        view_as_raw = str(getattr(payload, "viewAs", None) or getattr(payload, "viewType", None) or "").strip()
        if not view_as_raw:
            raise ValueError("viewAs is required")
        view_as = income_tax_service_module.normalize_form26as_view_type(view_as_raw)

        enable_mocks = str(os.getenv("ENABLE_INCOME_TAX_MOCKS", "false")).strip().lower() == "true"
        if not enable_mocks:
            return _income_tax_error(
                "Form 26AS view endpoint is disabled in production. Use /income-tax/26as/export-pdf for real portal export.",
                status_code=501,
                code="FORM26AS_VIEW_DISABLED",
            )

        return _income_tax_ok(
            {
                "entity_id": scoped_entity_id,
                "workflowType": workflow_type,
                "assessmentYear": assessment_year,
                "viewAs": view_as,
                "isMock": True,
                "status": "mock",
                "statement": "Development-only mock output. This is not live portal data.",
            }
        )
    except PermissionError as error:
        return _income_tax_error(str(error), status_code=403, code="ENTITY_ACCESS_DENIED")
    except ValueError as error:
        return _income_tax_error(str(error), status_code=400, code="INVALID_INPUT")
    except Exception as error:
        return _income_tax_error(f"Failed to prepare Form 26AS view: {error}", status_code=500, code="INTERNAL_ERROR")


@router.post("/income-tax/ais/export")
def income_tax_ais_export(payload: IncomeTaxAisExportRequest, current_user: LocalAuthUser = Depends(get_current_user)) -> JSONResponse:
    try:
        scoped_entity_id = _require_income_tax_entity_id(payload)
        workflow_type = _resolve_income_tax_workflow_type(payload)
        _assert_income_tax_entity_access(scoped_entity_id, current_user.id)

        financial_year = income_tax_service_module.normalize_financial_year(payload.financialYear)
        document_type = income_tax_service_module.normalize_ais_document_type(payload.documentType)
        income_tax_service_module.assert_income_tax_active_session(
            user_id=current_user.id,
            entity_id=scoped_entity_id,
            workflow_type=workflow_type,
        )

        # Reuse active backend Income Tax Playwright session opened by Session Manager.
        job = income_tax_service_module.queue_ais_export_job(
            user_id=current_user.id,
            entity_id=scoped_entity_id,
            workflow_type=workflow_type,
            company_id=getattr(payload, "company_id", None),
            financial_year=financial_year,
            document_type=document_type,
            pan_number=getattr(payload, "panNumber", None),
            tan_number=getattr(payload, "tanNumber", None),
        )
        return _income_tax_ok(
            {
                "jobId": job["jobId"],
                "jobStatus": job["status"],
                "workflowType": workflow_type,
                "entity_id": scoped_entity_id,
                "statusUrl": f"/api/external-connectors/income-tax/jobs/{job['jobId']}?entity_id={scoped_entity_id}&workflowType={workflow_type}",
            }
        )
    except PermissionError as error:
        return _income_tax_error(str(error), status_code=403, code="ENTITY_ACCESS_DENIED")
    except ValueError as error:
        if _is_income_tax_session_busy_error(str(error)):
            return _income_tax_error(str(error), status_code=409, code="SESSION_BUSY")
        if _is_income_tax_session_expired_error(str(error)):
            return _income_tax_error(str(error), status_code=409, code="SESSION_EXPIRED")
        if _is_income_tax_session_inactive_error(str(error)):
            return _income_tax_error(str(error), status_code=409, code="SESSION_REQUIRED")
        if _is_income_tax_waiting_for_user_error(str(error)):
            return _income_tax_error(str(error), status_code=409, code="WAITING_FOR_USER")
        return _income_tax_error(str(error), status_code=400, code="INVALID_INPUT")
    except FileNotFoundError as error:
        return _income_tax_error(str(error), status_code=500, code="AUTOMATION_RUNNER_MISSING")
    except Exception as error:
        return _income_tax_error(f"Failed to queue AIS export: {error}", status_code=500, code="INTERNAL_ERROR")


@router.get("/income-tax/files")
def income_tax_files(
    entity_id: str | None = None,
    company_id: str | None = None,
    workflowType: str | None = Query("deductor"),
    category: str | None = None,
    source: str | None = None,
    documentKind: str | None = None,
    document_kind: str | None = Query(None, alias="document_kind"),
    assessmentYear: str | None = None,
    assessment_year: str | None = Query(None, alias="assessment_year"),
    financialYear: str | None = None,
    financial_year: str | None = Query(None, alias="financial_year"),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> JSONResponse:
    try:
        scoped_entity_id = _require_income_tax_entity_id(None, entity_id=entity_id, company_id=company_id)
        workflow_type = _resolve_income_tax_workflow_type(None, workflow_type=workflowType)
        _assert_income_tax_entity_access(scoped_entity_id, current_user.id)
        items = income_tax_service_module.list_file_metadata(
            user_id=current_user.id,
            entity_id=scoped_entity_id,
            workflow_type=workflow_type,
            category=category,
            source=source,
            document_kind=documentKind or document_kind,
            assessment_year=assessmentYear or assessment_year,
            financial_year=financialYear or financial_year,
        )
        return _income_tax_ok({
            "items": items,
            "total": len(items),
            "entity_id": scoped_entity_id,
            "workflowType": workflow_type,
        })
    except PermissionError as error:
        return _income_tax_error(str(error), status_code=403, code="ENTITY_ACCESS_DENIED")
    except ValueError as error:
        return _income_tax_error(str(error), status_code=400, code="INVALID_INPUT")
    except Exception as error:
        return _income_tax_error(f"Failed to list files: {error}", status_code=500, code="INTERNAL_ERROR")


@router.get("/income-tax/filed-returns")
def income_tax_filed_returns(
    entity_id: str | None = None,
    company_id: str | None = None,
    workflowType: str | None = Query("deductor"),
    assessmentYear: str | None = None,
    assessment_year: str | None = Query(None, alias="assessment_year"),
    documentKind: str | None = None,
    document_kind: str | None = Query(None, alias="document_kind"),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> JSONResponse:
    try:
        scoped_entity_id = _require_income_tax_entity_id(None, entity_id=entity_id, company_id=company_id)
        workflow_type = _resolve_income_tax_workflow_type(None, workflow_type=workflowType)
        _assert_income_tax_entity_access(scoped_entity_id, current_user.id)
        grouped = income_tax_service_module.list_filed_return_groups(
            user_id=current_user.id,
            entity_id=scoped_entity_id,
            workflow_type=workflow_type,
            assessment_year=assessmentYear or assessment_year,
            document_kind=documentKind or document_kind,
        )
        grouped["entity_id"] = scoped_entity_id
        return _income_tax_ok(grouped)
    except PermissionError as error:
        return _income_tax_error(str(error), status_code=403, code="ENTITY_ACCESS_DENIED")
    except ValueError as error:
        return _income_tax_error(str(error), status_code=400, code="INVALID_INPUT")
    except Exception as error:
        return _income_tax_error(f"Failed to list filed returns: {error}", status_code=500, code="INTERNAL_ERROR")


@router.get("/income-tax/files/{fileId}")
def income_tax_file_download(
    fileId: str,
    entity_id: str | None = None,
    company_id: str | None = None,
    workflowType: str | None = Query("deductor"),
    mode: str = Query("download"),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    try:
        scoped_entity_id = _require_income_tax_entity_id(None, entity_id=entity_id, company_id=company_id)
        workflow_type = _resolve_income_tax_workflow_type(None, workflow_type=workflowType)
        _assert_income_tax_entity_access(scoped_entity_id, current_user.id)
        resolved_mode = _normalize_file_mode(mode)
        stream_payload = income_tax_service_module.resolve_file_stream_payload(
            file_id=fileId,
            user_id=current_user.id,
            entity_id=scoped_entity_id,
            workflow_type=workflow_type,
            mode=resolved_mode,
        )
        if not stream_payload:
            return _income_tax_error("File not found", status_code=404, code="FILE_NOT_FOUND")
        response_mode = str(stream_payload.get("mode") or resolved_mode)
        headers = _build_file_disposition_headers(str(stream_payload["fileName"]), response_mode)
        return FileResponse(
            path=stream_payload["filePath"],
            media_type=stream_payload["mimeType"],
            headers=headers,
        )
    except PermissionError as error:
        return _income_tax_error(str(error), status_code=403, code="ENTITY_ACCESS_DENIED")
    except ValueError as error:
        return _income_tax_error(str(error), status_code=400, code="INVALID_INPUT")
    except Exception as error:
        return _income_tax_error(f"Failed to stream file: {error}", status_code=500, code="INTERNAL_ERROR")


@router.delete("/income-tax/files/{fileId}")
def income_tax_file_delete(
    fileId: str,
    entity_id: str | None = None,
    company_id: str | None = None,
    workflowType: str | None = Query("deductor"),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> JSONResponse:
    try:
        scoped_entity_id = _require_income_tax_entity_id(None, entity_id=entity_id, company_id=company_id)
        workflow_type = _resolve_income_tax_workflow_type(None, workflow_type=workflowType)
        _assert_income_tax_entity_access(scoped_entity_id, current_user.id)
        deleted = income_tax_service_module.delete_file_metadata(
            file_id=fileId,
            user_id=current_user.id,
            entity_id=scoped_entity_id,
            workflow_type=workflow_type,
        )
        if not deleted:
            return _income_tax_error("File not found", status_code=404, code="FILE_NOT_FOUND")
        return _income_tax_ok({
            "deleted": True,
            "fileId": fileId,
            "entity_id": scoped_entity_id,
            "workflowType": workflow_type,
        })
    except PermissionError as error:
        return _income_tax_error(str(error), status_code=403, code="ENTITY_ACCESS_DENIED")
    except ValueError as error:
        return _income_tax_error(str(error), status_code=400, code="INVALID_INPUT")
    except Exception as error:
        return _income_tax_error(f"Failed to delete file: {error}", status_code=500, code="INTERNAL_ERROR")


@router.get("/income-tax/jobs")
def income_tax_jobs(
    entity_id: str | None = None,
    company_id: str | None = None,
    workflowType: str | None = Query("deductor"),
    status: str | None = None,
    current_user: LocalAuthUser = Depends(get_current_user),
) -> JSONResponse:
    try:
        scoped_entity_id = _require_income_tax_entity_id(None, entity_id=entity_id, company_id=company_id)
        workflow_type = _resolve_income_tax_workflow_type(None, workflow_type=workflowType)
        _assert_income_tax_entity_access(scoped_entity_id, current_user.id)
        jobs = income_tax_service_module.list_jobs(
            user_id=current_user.id,
            entity_id=scoped_entity_id,
            workflow_type=workflow_type,
            status=status,
        )
        return _income_tax_ok({
            "items": jobs,
            "total": len(jobs),
            "entity_id": scoped_entity_id,
            "workflowType": workflow_type,
        })
    except PermissionError as error:
        return _income_tax_error(str(error), status_code=403, code="ENTITY_ACCESS_DENIED")
    except ValueError as error:
        return _income_tax_error(str(error), status_code=400, code="INVALID_INPUT")
    except Exception as error:
        return _income_tax_error(f"Failed to list jobs: {error}", status_code=500, code="INTERNAL_ERROR")


@router.get("/income-tax/jobs/{jobId}")
def income_tax_job(
    jobId: str,
    entity_id: str | None = None,
    company_id: str | None = None,
    workflowType: str | None = Query("deductor"),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> JSONResponse:
    try:
        scoped_entity_id = _require_income_tax_entity_id(None, entity_id=entity_id, company_id=company_id)
        workflow_type = _resolve_income_tax_workflow_type(None, workflow_type=workflowType)
        _assert_income_tax_entity_access(scoped_entity_id, current_user.id)
        job = income_tax_service_module.get_job(
            jobId,
            user_id=current_user.id,
            entity_id=scoped_entity_id,
            workflow_type=workflow_type,
        )
        if not job:
            return _income_tax_error("Job not found", status_code=404, code="JOB_NOT_FOUND")
        return _income_tax_ok({
            "job": job,
            "entity_id": scoped_entity_id,
            "workflowType": workflow_type,
        })
    except PermissionError as error:
        return _income_tax_error(str(error), status_code=403, code="ENTITY_ACCESS_DENIED")
    except ValueError as error:
        return _income_tax_error(str(error), status_code=400, code="INVALID_INPUT")
    except Exception as error:
        return _income_tax_error(f"Failed to fetch job: {error}", status_code=500, code="INTERNAL_ERROR")


@router.post("/income-tax/captcha/refresh")
def income_tax_captcha_refresh(payload: IncomeTaxCaptchaRefreshRequest, current_user: LocalAuthUser = Depends(get_current_user)) -> JSONResponse:
    try:
        scoped_entity_id = _require_income_tax_entity_id(payload)
        workflow_type = _resolve_income_tax_workflow_type(payload)
        _assert_income_tax_entity_access(scoped_entity_id, current_user.id)
        _require_income_tax_credentials(payload)

        # Placeholder: Playwright captcha refresh flow will be connected here in Phase 3.
        return _income_tax_ok(
            {
                "entity_id": scoped_entity_id,
                "workflowType": workflow_type,
                "status": "waiting_for_user",
                "captchaImage": None,
                "message": "Phase 2 stub. Live captcha refresh will be wired with portal automation in Phase 3.",
            }
        )
    except PermissionError as error:
        return _income_tax_error(str(error), status_code=403, code="ENTITY_ACCESS_DENIED")
    except ValueError as error:
        return _income_tax_error(str(error), status_code=400, code="INVALID_INPUT")
    except Exception as error:
        return _income_tax_error(f"Failed to refresh captcha: {error}", status_code=500, code="INTERNAL_ERROR")

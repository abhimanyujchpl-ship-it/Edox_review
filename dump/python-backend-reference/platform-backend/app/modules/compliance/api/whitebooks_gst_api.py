from __future__ import annotations

from datetime import datetime, timezone
import json
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.connectors.security import ConnectorEncryptionConfigError, decrypt_value, encrypt_value
from app.core.database import get_db
from app.core.license_access import resolve_user_workspace
from app.core.security import LocalAuthUser, get_current_user
from app.models.company import Company
from app.models.tenancy import EntityGstin
from app.modules.compliance.services.whitebooks_gst_client import (
    WhiteBooksGstApiError,
    WhiteBooksGstClient,
    WhiteBooksGstConfigError,
    WhiteBooksGstCredentials,
    extract_int_tran_id,
    extract_status,
    extract_txn,
)

router = APIRouter(prefix="/api/compliance/gst/whitebooks", tags=["Compliance - WhiteBooks GST"])

DEFAULT_WHITEBOOKS_SANDBOX_URL = "https://apisandbox.whitebooks.in"


class WhiteBooksCredentialUpdate(BaseModel):
    base_url: str | None = None
    email: str | None = None
    gstin_override: str | None = None
    client_id: str | None = None
    client_secret: str | None = None
    clear_client_secret: bool | None = None
    gst_username: str | None = None
    ip_address: str | None = None


class WhiteBooksCredentialOut(BaseModel):
    company_id: int
    entity_gstin_id: int
    gstin: str
    api_gstin: str
    gstin_override: str | None = None
    state_cd: str | None = None
    base_url: str | None = None
    email: str | None = None
    client_id: str | None = None
    gst_username: str | None = None
    ip_address: str | None = None
    token_status: str | None = None
    last_otp_at: datetime | None = None
    last_auth_at: datetime | None = None
    last_gstr2b_test_at: datetime | None = None
    last_gstr2b_request_id: str | None = None
    has_client_secret: bool = False
    has_txn: bool = False


class WhiteBooksAuthTokenIn(BaseModel):
    otp: str = "575757"
    txn: str | None = None


class WhiteBooksGstr2bTestIn(BaseModel):
    return_period: str
    file_number: str | None = None


class WhiteBooksGstr2bStatusIn(BaseModel):
    int_tran_id: str | None = None


class WhiteBooksActionOut(BaseModel):
    ok: bool
    message: str
    status_cd: str | None = None
    status_desc: str | None = None
    txn_saved: bool = False
    int_tran_id: str | None = None
    response_preview: Any = None


def _clean_text(value: Any) -> str | None:
    text = str(value or "").strip()
    return text or None


def _normalize_base_url(value: str | None) -> str | None:
    text = _clean_text(value)
    if not text:
        return None
    return text.rstrip("/")


def _redacted_preview(value: Any, *, limit: int = 5000) -> Any:
    def scrub(item: Any) -> Any:
        if isinstance(item, dict):
            out: dict[str, Any] = {}
            for key, val in item.items():
                key_lower = str(key).lower()
                if any(secret_key in key_lower for secret_key in ("secret", "password", "token", "authkey", "sek")):
                    out[key] = "<redacted>"
                else:
                    out[key] = scrub(val)
            return out
        if isinstance(item, list):
            return [scrub(child) for child in item[:25]]
        return item

    scrubbed = scrub(value)
    text = json.dumps(scrubbed, ensure_ascii=True, default=str) if isinstance(scrubbed, (dict, list)) else str(scrubbed)
    if len(text) <= limit:
        return scrubbed
    return f"{text[:limit]}... [truncated {len(text) - limit} chars]"


def _resolve_context(
    db: Session,
    request: Request,
    current_user: LocalAuthUser,
    *,
    company_id: int | None,
    entity_gstin_id: int | None,
) -> tuple[Company, EntityGstin]:
    if not company_id:
        raise HTTPException(status_code=400, detail="Select an entity first.")

    workspace = resolve_user_workspace(db=db, user_id=current_user.id, request=request)
    company = (
        db.query(Company)
        .filter(Company.id == int(company_id))
        .filter(Company.workspace_id == workspace.id)
        .first()
    )
    if not company:
        raise HTTPException(status_code=404, detail="Company not found in selected license.")

    gstin_query = db.query(EntityGstin).filter(EntityGstin.entity_id == company.id)
    if entity_gstin_id:
        gstin = gstin_query.filter(EntityGstin.id == int(entity_gstin_id)).first()
    else:
        active_gstins = gstin_query.filter(EntityGstin.is_active == True).order_by(EntityGstin.id.asc()).all()  # noqa: E712
        gstin = active_gstins[0] if len(active_gstins) == 1 else None
    if not gstin:
        raise HTTPException(status_code=400, detail="Select one GSTIN before using GST API setup.")
    return company, gstin


def _credential_out(company: Company, gstin: EntityGstin) -> WhiteBooksCredentialOut:
    api_gstin = (gstin.whitebooks_gstin_override or gstin.gstin or "").strip().upper()
    return WhiteBooksCredentialOut(
        company_id=int(company.id),
        entity_gstin_id=int(gstin.id),
        gstin=str(gstin.gstin or ""),
        api_gstin=api_gstin,
        gstin_override=gstin.whitebooks_gstin_override,
        state_cd=str((api_gstin[:2] if api_gstin else "") or gstin.state_code or (str(gstin.gstin or "")[:2] if gstin.gstin else "")) or None,
        base_url=gstin.whitebooks_base_url,
        email=gstin.whitebooks_email,
        client_id=gstin.whitebooks_client_id,
        gst_username=gstin.whitebooks_gst_username or gstin.gstn_username,
        ip_address=gstin.whitebooks_ip_address,
        token_status=gstin.whitebooks_token_status,
        last_otp_at=gstin.whitebooks_last_otp_at,
        last_auth_at=gstin.whitebooks_last_auth_at,
        last_gstr2b_test_at=gstin.whitebooks_last_gstr2b_test_at,
        last_gstr2b_request_id=gstin.whitebooks_last_gstr2b_request_id,
        has_client_secret=bool(gstin.whitebooks_client_secret_encrypted),
        has_txn=bool(gstin.whitebooks_txn_encrypted),
    )


def _build_credentials(gstin: EntityGstin) -> WhiteBooksGstCredentials:
    try:
        client_secret = decrypt_value(gstin.whitebooks_client_secret_encrypted)
    except ConnectorEncryptionConfigError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    api_gstin = (gstin.whitebooks_gstin_override or gstin.gstin or "").strip().upper()
    return WhiteBooksGstCredentials(
        base_url=gstin.whitebooks_base_url or DEFAULT_WHITEBOOKS_SANDBOX_URL,
        email=gstin.whitebooks_email or "",
        client_id=gstin.whitebooks_client_id or "",
        client_secret=client_secret,
        gst_username=gstin.whitebooks_gst_username or gstin.gstn_username or "",
        gstin=api_gstin,
        state_cd=(api_gstin[:2] if api_gstin else None) or gstin.state_code or str(gstin.gstin or "")[:2],
        ip_address=gstin.whitebooks_ip_address or "",
    )


def _stored_txn(gstin: EntityGstin) -> str | None:
    if not gstin.whitebooks_txn_encrypted:
        return None
    try:
        return decrypt_value(gstin.whitebooks_txn_encrypted)
    except ConnectorEncryptionConfigError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


def _save_txn(gstin: EntityGstin, value: str | None) -> bool:
    clean = _clean_text(value)
    if not clean:
        return False
    gstin.whitebooks_txn_encrypted = encrypt_value(clean)
    return True


def _action_response(
    message: str,
    response: Any,
    *,
    txn_saved: bool = False,
    int_tran_id: str | None = None,
) -> WhiteBooksActionOut:
    status_cd, status_desc = extract_status(response)
    return WhiteBooksActionOut(
        ok=True,
        message=message,
        status_cd=status_cd,
        status_desc=status_desc,
        txn_saved=txn_saved,
        int_tran_id=int_tran_id,
        response_preview=_redacted_preview(response),
    )


def _handle_whitebooks_error(exc: Exception) -> None:
    if isinstance(exc, WhiteBooksGstConfigError):
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if isinstance(exc, WhiteBooksGstApiError):
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    if isinstance(exc, ConnectorEncryptionConfigError):
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    raise exc


@router.get("/credentials", response_model=WhiteBooksCredentialOut)
def get_whitebooks_credentials(
    request: Request,
    company_id: int | None = None,
    entity_gstin_id: int | None = None,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    company, gstin = _resolve_context(
        db,
        request,
        current_user,
        company_id=company_id,
        entity_gstin_id=entity_gstin_id,
    )
    return _credential_out(company, gstin)


@router.put("/credentials", response_model=WhiteBooksCredentialOut)
def save_whitebooks_credentials(
    payload: WhiteBooksCredentialUpdate,
    request: Request,
    company_id: int | None = None,
    entity_gstin_id: int | None = None,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    company, gstin = _resolve_context(
        db,
        request,
        current_user,
        company_id=company_id,
        entity_gstin_id=entity_gstin_id,
    )
    data = payload.model_dump(exclude_unset=True)
    if "base_url" in data:
        gstin.whitebooks_base_url = _normalize_base_url(data["base_url"]) or DEFAULT_WHITEBOOKS_SANDBOX_URL
    if "email" in data:
        gstin.whitebooks_email = _clean_text(data["email"])
    if "gstin_override" in data:
        override = _clean_text(data["gstin_override"])
        gstin.whitebooks_gstin_override = override.upper() if override else None
    if "client_id" in data:
        gstin.whitebooks_client_id = _clean_text(data["client_id"])
    if "gst_username" in data:
        gstin.whitebooks_gst_username = _clean_text(data["gst_username"])
    if "ip_address" in data:
        gstin.whitebooks_ip_address = _clean_text(data["ip_address"])
    if bool(data.get("clear_client_secret")):
        gstin.whitebooks_client_secret_encrypted = None
        gstin.whitebooks_txn_encrypted = None
        gstin.whitebooks_token_status = None
    if "client_secret" in data:
        secret = _clean_text(data["client_secret"])
        if secret:
            gstin.whitebooks_client_secret_encrypted = encrypt_value(secret)
            gstin.whitebooks_txn_encrypted = None
            gstin.whitebooks_token_status = None
    db.commit()
    db.refresh(gstin)
    return _credential_out(company, gstin)


@router.post("/request-otp", response_model=WhiteBooksActionOut)
def request_whitebooks_otp(
    request: Request,
    company_id: int | None = None,
    entity_gstin_id: int | None = None,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    _company, gstin = _resolve_context(
        db,
        request,
        current_user,
        company_id=company_id,
        entity_gstin_id=entity_gstin_id,
    )
    client = None
    try:
        client = WhiteBooksGstClient(_build_credentials(gstin))
        response = client.request_otp()
        txn_saved = _save_txn(gstin, extract_txn(response))
        gstin.whitebooks_last_otp_at = datetime.now(timezone.utc)
        gstin.whitebooks_token_status = "otp_requested"
        db.commit()
        return _action_response("OTP request sent. Use sandbox OTP 575757 unless WhiteBooks sends a different OTP.", response, txn_saved=txn_saved)
    except Exception as exc:
        _handle_whitebooks_error(exc)
    finally:
        if client is not None:
            client.close()


@router.post("/auth-token", response_model=WhiteBooksActionOut)
def generate_whitebooks_auth_token(
    payload: WhiteBooksAuthTokenIn,
    request: Request,
    company_id: int | None = None,
    entity_gstin_id: int | None = None,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    _company, gstin = _resolve_context(
        db,
        request,
        current_user,
        company_id=company_id,
        entity_gstin_id=entity_gstin_id,
    )
    client = None
    try:
        txn = _clean_text(payload.txn) or _stored_txn(gstin)
        client = WhiteBooksGstClient(_build_credentials(gstin))
        response = client.auth_token(otp=payload.otp, txn=txn or "")
        txn_saved = _save_txn(gstin, extract_txn(response) or txn)
        gstin.whitebooks_last_auth_at = datetime.now(timezone.utc)
        gstin.whitebooks_token_status = "authenticated"
        db.commit()
        return _action_response("Authentication successful. Token/txn is stored for this GSTIN.", response, txn_saved=txn_saved)
    except Exception as exc:
        _handle_whitebooks_error(exc)
    finally:
        if client is not None:
            client.close()


@router.post("/refresh-token", response_model=WhiteBooksActionOut)
def refresh_whitebooks_auth_token(
    request: Request,
    company_id: int | None = None,
    entity_gstin_id: int | None = None,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    _company, gstin = _resolve_context(
        db,
        request,
        current_user,
        company_id=company_id,
        entity_gstin_id=entity_gstin_id,
    )
    client = None
    try:
        txn = _stored_txn(gstin)
        client = WhiteBooksGstClient(_build_credentials(gstin))
        response = client.refresh_token(txn=txn or "")
        txn_saved = _save_txn(gstin, extract_txn(response) or txn)
        gstin.whitebooks_last_auth_at = datetime.now(timezone.utc)
        gstin.whitebooks_token_status = "authenticated"
        db.commit()
        return _action_response("Authentication refreshed.", response, txn_saved=txn_saved)
    except Exception as exc:
        _handle_whitebooks_error(exc)
    finally:
        if client is not None:
            client.close()


@router.post("/gstr2b-test", response_model=WhiteBooksActionOut)
def test_whitebooks_gstr2b(
    payload: WhiteBooksGstr2bTestIn,
    request: Request,
    company_id: int | None = None,
    entity_gstin_id: int | None = None,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    _company, gstin = _resolve_context(
        db,
        request,
        current_user,
        company_id=company_id,
        entity_gstin_id=entity_gstin_id,
    )
    client = None
    try:
        txn = _stored_txn(gstin)
        client = WhiteBooksGstClient(_build_credentials(gstin), timeout_seconds=120.0)
        response = client.get_gstr2b_all(
            return_period=payload.return_period,
            file_number=payload.file_number,
            txn=txn or "",
        )
        gstin.whitebooks_last_gstr2b_test_at = datetime.now(timezone.utc)
        db.commit()
        return _action_response("GSTR2B test request completed.", response)
    except Exception as exc:
        _handle_whitebooks_error(exc)
    finally:
        if client is not None:
            client.close()


@router.post("/gstr2b-generate", response_model=WhiteBooksActionOut)
def generate_whitebooks_gstr2b_on_demand(
    payload: WhiteBooksGstr2bTestIn,
    request: Request,
    company_id: int | None = None,
    entity_gstin_id: int | None = None,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    _company, gstin = _resolve_context(
        db,
        request,
        current_user,
        company_id=company_id,
        entity_gstin_id=entity_gstin_id,
    )
    client = None
    try:
        txn = _stored_txn(gstin)
        client = WhiteBooksGstClient(_build_credentials(gstin), timeout_seconds=120.0)
        response = client.generate_gstr2b_on_demand(
            return_period=payload.return_period,
            txn=txn or "",
        )
        request_id = extract_int_tran_id(response)
        if request_id:
            gstin.whitebooks_last_gstr2b_request_id = request_id
        db.commit()
        return _action_response(
            "GSTR2B on-demand generation requested. Check status before pulling GSTR2B again.",
            response,
            int_tran_id=request_id,
        )
    except Exception as exc:
        _handle_whitebooks_error(exc)
    finally:
        if client is not None:
            client.close()


@router.post("/gstr2b-status", response_model=WhiteBooksActionOut)
def check_whitebooks_gstr2b_status(
    payload: WhiteBooksGstr2bStatusIn,
    request: Request,
    company_id: int | None = None,
    entity_gstin_id: int | None = None,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    _company, gstin = _resolve_context(
        db,
        request,
        current_user,
        company_id=company_id,
        entity_gstin_id=entity_gstin_id,
    )
    client = None
    try:
        txn = _stored_txn(gstin)
        request_id = _clean_text(payload.int_tran_id) or gstin.whitebooks_last_gstr2b_request_id
        client = WhiteBooksGstClient(_build_credentials(gstin), timeout_seconds=120.0)
        response = client.get_gstr2b_generate_status(
            int_tran_id=request_id or "",
            txn=txn or "",
        )
        db.commit()
        return _action_response(
            "GSTR2B on-demand status checked.",
            response,
            int_tran_id=request_id,
        )
    except Exception as exc:
        _handle_whitebooks_error(exc)
    finally:
        if client is not None:
            client.close()

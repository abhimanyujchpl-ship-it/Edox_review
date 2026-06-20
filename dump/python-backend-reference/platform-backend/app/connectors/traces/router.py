from __future__ import annotations

import json

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.connectors.traces.schemas import (
    ConnectorActionResponse,
    ConnectorClientOut,
    ConnectorFetchLogOut,
    TracesDataOut,
    TracesFetchRequest,
    TracesRefreshCaptchaRequest,
    TracesSessionRequest,
    TracesSessionCreateRequest,
    TracesStartBrowserLoginRequest,
    TracesSubmitCaptchaRequest,
)
from app.connectors.traces.service import TracesService
from app.connectors.traces.session_store import session_store
from app.core.database import get_db
from app.core.security import LocalAuthUser, get_current_user
from app.models.company import Company
from app.models.external_connectors import (
    ClientConnectorCredential,
    ConnectorFetchLog,
    ExternalConnector,
    ExternalConnectorClientAccess,
    TracesFetchedData,
)
from app.models.user import ROLE_ADMIN, ROLE_MASTER_ADMIN

router = APIRouter(prefix="/traces", tags=["External Connectors / TRACES"])


def _is_admin(user: LocalAuthUser) -> bool:
    return (user.role or "").strip().upper() in {ROLE_ADMIN, ROLE_MASTER_ADMIN}


def _get_client_if_authorized(db: Session, user: LocalAuthUser, client_id: int) -> Company:
    client = db.query(Company).filter(Company.id == client_id).first()
    if not client:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Client not found.")
    if _is_admin(user):
        return client
    mapped = (
        db.query(ExternalConnectorClientAccess.id)
        .filter(ExternalConnectorClientAccess.client_id == client_id)
        .filter(ExternalConnectorClientAccess.user_id == user.id)
        .filter(ExternalConnectorClientAccess.is_active.is_(True))
        .first()
    )
    if not mapped:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Permission denied for this client.")
    return client


def get_or_create_traces_connector(db: Session) -> ExternalConnector:
    connector = db.query(ExternalConnector).filter(func.lower(ExternalConnector.slug) == "traces").first()
    if connector:
        return connector
    connector = ExternalConnector(name="TRACES", slug="traces", status="ACTIVE")
    db.add(connector)
    db.commit()
    db.refresh(connector)
    return connector


@router.get("/clients", response_model=list[ConnectorClientOut])
def list_traces_clients(current_user: LocalAuthUser = Depends(get_current_user), db: Session = Depends(get_db)):
    query = db.query(Company).filter(Company.is_active.is_(True))
    if not _is_admin(current_user):
        query = (
            query.join(ExternalConnectorClientAccess, ExternalConnectorClientAccess.client_id == Company.id)
            .filter(ExternalConnectorClientAccess.user_id == current_user.id)
            .filter(ExternalConnectorClientAccess.is_active.is_(True))
        )
    items = query.order_by(Company.display_name.asc()).all()
    return [
        ConnectorClientOut(
            id=item.id,
            display_name=item.display_name,
            tally_company_name=item.tally_company_name,
            is_active=item.is_active,
        )
        for item in items
    ]


@router.post("/start-browser-login", response_model=ConnectorActionResponse)
def start_browser_login(
    payload: TracesStartBrowserLoginRequest,
    current_user: LocalAuthUser = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    identifier = (payload.identifier or "").strip().upper()
    if not identifier:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Identifier is required.")

    _get_client_if_authorized(db, current_user, payload.clientId)
    connector = get_or_create_traces_connector(db)
    result = TracesService().start_browser_login(
        db,
        client_id=payload.clientId,
        connector_id=connector.id,
        login_type=payload.loginType.strip().upper(),
        identifier=identifier,
    )
    return ConnectorActionResponse(**result)


@router.post("/session", response_model=ConnectorActionResponse)
def create_traces_session(
    payload: TracesSessionCreateRequest,
    current_user: LocalAuthUser = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    identifier = (payload.identifier or "").strip().upper()
    if not identifier:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Identifier is required.")
    _get_client_if_authorized(db, current_user, payload.clientId)
    connector = get_or_create_traces_connector(db)
    result = TracesService().create_session(
        db,
        client_id=payload.clientId,
        connector_id=connector.id,
        login_type=payload.loginType.strip().upper(),
        identifier=identifier,
    )
    if result.get("status") == "CAPTCHA_READY" and (not result.get("sessionId") or not result.get("captchaImage")):
        return ConnectorActionResponse(
            status="FAILED",
            message="TRACES session failed at step: create_session",
            step="create_session",
            details="CAPTCHA state was returned without both sessionId and captchaImage.",
            hint="Check Playwright install, TRACES availability, and backend logs.",
            debug={
                "step": "create_session",
                "error": "CAPTCHA state was returned without both sessionId and captchaImage.",
                "hint": "Check Playwright install, TRACES availability, and backend logs.",
            },
        )
    return ConnectorActionResponse(**result)


@router.get("/health", response_model=ConnectorActionResponse)
def traces_health():
    result = TracesService().health_check()
    return ConnectorActionResponse(**result)


@router.get("/playwright-health", response_model=ConnectorActionResponse)
def playwright_health():
    result = TracesService().playwright_health_check()
    return ConnectorActionResponse(**result)


@router.post("/check-connection", response_model=ConnectorActionResponse)
def check_connection(
    payload: TracesSessionRequest,
    current_user: LocalAuthUser = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    session_id = (payload.sessionId or "").strip()
    session = session_store.get(session_id)
    if not session:
        return ConnectorActionResponse(status="SESSION_EXPIRED", message="Session expired. Please start again.")

    _get_client_if_authorized(db, current_user, session.client_id)
    connector = get_or_create_traces_connector(db)
    result = TracesService().check_connection(
        db,
        client_id=session.client_id,
        connector_id=connector.id,
        session_id=session_id,
    )
    return ConnectorActionResponse(**result)


@router.post("/submit-captcha", response_model=ConnectorActionResponse)
def submit_captcha(
    payload: TracesSubmitCaptchaRequest,
    current_user: LocalAuthUser = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    session_id = (payload.sessionId or "").strip()
    captcha = (payload.captcha or "").strip()
    if not session_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Session ID is required.")
    if not captcha:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="CAPTCHA is required.")
    session = session_store.get(session_id)
    if not session:
        return ConnectorActionResponse(status="SESSION_EXPIRED", message="Session expired. Please start again.")
    _get_client_if_authorized(db, current_user, session.client_id)
    connector = get_or_create_traces_connector(db)
    result = TracesService().submit_captcha(
        db,
        client_id=session.client_id,
        connector_id=connector.id,
        session_id=session_id,
        captcha=captcha,
    )
    return ConnectorActionResponse(**result)


@router.post("/authenticate", response_model=ConnectorActionResponse)
def authenticate_traces(
    payload: TracesSubmitCaptchaRequest,
    current_user: LocalAuthUser = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    session_id = (payload.sessionId or "").strip()
    captcha = (payload.captcha or "").strip()
    if not session_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Session ID is required.")
    if not captcha:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="CAPTCHA is required.")
    session = session_store.get(session_id)
    if not session:
        return ConnectorActionResponse(status="SESSION_EXPIRED", message="Session expired. Please start again.")
    _get_client_if_authorized(db, current_user, session.client_id)
    connector = get_or_create_traces_connector(db)
    result = TracesService().submit_captcha(
        db,
        client_id=session.client_id,
        connector_id=connector.id,
        session_id=session_id,
        captcha=captcha,
    )
    return ConnectorActionResponse(**result)


@router.post("/refresh-captcha", response_model=ConnectorActionResponse)
def refresh_captcha(
    payload: TracesRefreshCaptchaRequest,
    current_user: LocalAuthUser = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    session_id = (payload.sessionId or "").strip()
    if not session_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Session ID is required.")
    session = session_store.get(session_id)
    if not session:
        return ConnectorActionResponse(status="SESSION_EXPIRED", message="Session expired. Please start again.")
    _get_client_if_authorized(db, current_user, session.client_id)
    connector = get_or_create_traces_connector(db)
    result = TracesService().refresh_captcha(
        db,
        client_id=session.client_id,
        connector_id=connector.id,
        session_id=session_id,
    )
    return ConnectorActionResponse(**result)


@router.post("/cancel-session", response_model=ConnectorActionResponse)
def cancel_session(payload: TracesSessionRequest):
    result = TracesService().cancel_session(session_id=(payload.sessionId or "").strip())
    return ConnectorActionResponse(**result)


@router.post("/fetch", response_model=ConnectorActionResponse)
def fetch_traces_data(
    payload: TracesFetchRequest,
    current_user: LocalAuthUser = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _get_client_if_authorized(db, current_user, payload.clientId)
    connector = get_or_create_traces_connector(db)
    result = TracesService().fetch_by_session(
        db,
        client_id=payload.clientId,
        connector_id=connector.id,
        session_id=(payload.sessionId or "").strip(),
        login_type=payload.loginType.strip().upper(),
        data_type=payload.dataType.strip(),
        financial_year=(payload.financialYear or "").strip() or None,
        quarter=(payload.quarter or "").strip() or None,
        fetched_by_user_id=current_user.id,
    )
    return ConnectorActionResponse(status=result["status"], message=result["message"])


@router.get("/data", response_model=list[TracesDataOut])
def list_traces_data(clientId: int, current_user: LocalAuthUser = Depends(get_current_user), db: Session = Depends(get_db)):
    _get_client_if_authorized(db, current_user, clientId)
    rows = (
        db.query(TracesFetchedData)
        .filter(TracesFetchedData.client_id == clientId)
        .order_by(TracesFetchedData.created_at.desc())
        .limit(300)
        .all()
    )
    out: list[TracesDataOut] = []
    for row in rows:
        cred = db.query(ClientConnectorCredential).filter(ClientConnectorCredential.id == row.connector_credential_id).first()
        identifier = cred.pan if cred and row.login_type == "PAN" else ((cred.username or cred.tan) if cred else None)
        out.append(
            TracesDataOut(
                id=row.id,
                loginType=row.login_type,
                identifier=identifier,
                dataType=row.data_type,
                financialYear=row.financial_year,
                quarter=row.quarter,
                payload=json.loads(row.payload_json),
                createdAt=row.created_at,
            )
        )
    return out


@router.get("/export/{recordId}")
def export_traces_data(
    recordId: int,
    format: str = Query("xlsx"),
    current_user: LocalAuthUser = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    row = db.query(TracesFetchedData).filter(TracesFetchedData.id == recordId).first()
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Data not found.")
    _get_client_if_authorized(db, current_user, row.client_id)
    return TracesService().export_record(db, record_id=recordId, file_format=format.strip().lower())


@router.get("/logs", response_model=list[ConnectorFetchLogOut])
def list_connector_logs(clientId: int, current_user: LocalAuthUser = Depends(get_current_user), db: Session = Depends(get_db)):
    _get_client_if_authorized(db, current_user, clientId)
    connector = get_or_create_traces_connector(db)
    rows = (
        db.query(ConnectorFetchLog)
        .filter(ConnectorFetchLog.client_id == clientId)
        .filter(ConnectorFetchLog.connector_id == connector.id)
        .order_by(ConnectorFetchLog.created_at.desc())
        .limit(300)
        .all()
    )
    return [ConnectorFetchLogOut(id=row.id, status=row.status, message=row.message, createdAt=row.created_at) for row in rows]


@router.get("/credential-status", response_model=ConnectorActionResponse)
def traces_credential_status(clientId: int, current_user: LocalAuthUser = Depends(get_current_user), db: Session = Depends(get_db)):
    _get_client_if_authorized(db, current_user, clientId)
    connector = get_or_create_traces_connector(db)
    cred = (
        db.query(ClientConnectorCredential)
        .filter(ClientConnectorCredential.client_id == clientId)
        .filter(ClientConnectorCredential.connector_id == connector.id)
        .first()
    )
    if not cred:
        return ConnectorActionResponse(status="NOT_STARTED", message="Not started.")
    return ConnectorActionResponse(status=cred.status or "NOT_STARTED", message="Credential status loaded.")

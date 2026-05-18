from __future__ import annotations

import json
from io import BytesIO, StringIO
import csv
import logging
from datetime import datetime, timezone
from typing import Any

from fastapi import HTTPException, status
from fastapi.responses import StreamingResponse
import openpyxl
from sqlalchemy.orm import Session

from app.connectors.security import ConnectorEncryptionConfigError, decrypt_value, encrypt_value
from app.connectors.traces.traces_connector import TracesConnector
from app.connectors.traces.traces_scraper import TracesScraper
from app.connectors.traces.session_store import session_store
from app.connectors.traces.traces_types import TracesLoginInput
from app.models.company import Company
from app.models.external_connectors import ClientConnectorCredential, ConnectorFetchLog, TracesFetchedData

logger = logging.getLogger(__name__)


class TracesService:
    def __init__(self) -> None:
        self.connector = TracesConnector()
        self.scraper = TracesScraper()

    @staticmethod
    def _raise_encryption_error(exc: ConnectorEncryptionConfigError) -> None:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=str(exc)) from exc

    def authenticate(
        self,
        db: Session,
        *,
        client_id: int,
        connector_id: int,
        login_type: str,
        pan: str | None,
        username: str | None,
        password: str,
        tan: str | None,
    ) -> tuple[str, str, bool]:
        try:
            encrypted_password = encrypt_value(password)
        except ConnectorEncryptionConfigError as exc:
            self._raise_encryption_error(exc)

        row = (
            db.query(ClientConnectorCredential)
            .filter(ClientConnectorCredential.client_id == client_id)
            .filter(ClientConnectorCredential.connector_id == connector_id)
            .first()
        )
        if not row:
            row = ClientConnectorCredential(
                client_id=client_id,
                connector_id=connector_id,
                login_type=login_type,
                pan=pan,
                username=username,
                encrypted_password=encrypted_password,
                tan=tan,
                status="AUTHENTICATING",
            )
            db.add(row)
        else:
            row.login_type = login_type
            row.pan = pan
            row.username = username
            row.encrypted_password = encrypted_password
            row.tan = tan
            row.status = "AUTHENTICATING"
            db.add(row)

        result = self.connector.authenticate(
            {"login_type": login_type, "pan": pan, "username": username, "password": password, "tan": tan}
        )
        row.status = result.status
        if result.status in {"AUTHENTICATED", "MANUAL_ACTION_REQUIRED", "DATA_FETCHED"}:
            row.last_authenticated_at = datetime.now(timezone.utc)
        db.add(row)
        db.add(
            ConnectorFetchLog(
                client_id=client_id,
                connector_id=connector_id,
                status=result.status,
                message=result.message,
            )
        )
        db.commit()
        return result.status, result.message, result.manual_action_required

    def start_login(
        self,
        db: Session,
        *,
        user_id: int,
        client_id: int,
        connector_id: int,
        login_type: str,
        pan: str | None,
        username: str | None,
        password: str,
        tan: str | None,
    ) -> dict[str, Any]:
        try:
            encrypted_password = encrypt_value(password)
        except ConnectorEncryptionConfigError as exc:
            self._raise_encryption_error(exc)

        row = (
            db.query(ClientConnectorCredential)
            .filter(ClientConnectorCredential.client_id == client_id)
            .filter(ClientConnectorCredential.connector_id == connector_id)
            .first()
        )
        if not row:
            row = ClientConnectorCredential(
                client_id=client_id,
                connector_id=connector_id,
                login_type=login_type,
                pan=pan,
                username=username,
                encrypted_password=encrypted_password,
                tan=tan,
                status="AUTHENTICATING",
            )
            db.add(row)
        else:
            row.login_type = login_type
            row.pan = pan
            row.username = username
            row.encrypted_password = encrypted_password
            row.tan = tan
            row.status = "AUTHENTICATING"
            db.add(row)

        result = self.scraper.start_login(
            client_id=client_id,
            login_input=TracesLoginInput(
                login_type=login_type, pan=pan, username=username, password=password, tan=tan
            ),
        )
        normalized_status = result.status
        if normalized_status in {"MANUAL_ACTION_REQUIRED", "CAPTCHA_FAILED"}:
            normalized_status = "CAPTCHA_REQUIRED"
        payload = result.payload or {}
        session_id = payload.get("sessionId")
        captcha_image = payload.get("captchaImage")
        if normalized_status == "CAPTCHA_REQUIRED" and (not session_id or not captcha_image):
            logger.error(
                "TRACES start-login missing captcha payload. sessionId=%s captchaImage=%s",
                bool(session_id),
                bool(captcha_image),
            )
            normalized_status = "FAILED"
            result = type(result)(
                status="FAILED",
                message="Unable to capture CAPTCHA from TRACES. Please check TRACES page loading or selectors.",
                payload={"debug": {"sessionCreated": bool(session_id)}},
                manual_action_required=False,
            )
            if session_id:
                session_store.remove(session_id)
            payload = result.payload or {}
        row.status = normalized_status
        if normalized_status == "AUTHENTICATED":
            row.last_authenticated_at = datetime.now(timezone.utc)
        db.add(row)
        db.add(
            ConnectorFetchLog(
                client_id=client_id,
                connector_id=connector_id,
                status=normalized_status,
                message=result.message,
            )
        )
        db.commit()

        response: dict[str, Any] = {"status": normalized_status, "message": result.message}
        if "sessionId" in payload:
            response["sessionId"] = payload["sessionId"]
        if "captchaImage" in payload:
            response["captchaImage"] = payload["captchaImage"]
        if "debug" in payload:
            response["debug"] = payload["debug"]
        return response

    def submit_captcha(
        self, db: Session, *, client_id: int, connector_id: int, session_id: str, captcha: str
    ) -> dict[str, Any]:
        result = self.scraper.submit_captcha(session_id=session_id, captcha=captcha)
        credential = (
            db.query(ClientConnectorCredential)
            .filter(ClientConnectorCredential.client_id == client_id)
            .filter(ClientConnectorCredential.connector_id == connector_id)
            .first()
        )
        if credential:
            credential.status = result.status
            if result.status == "AUTHENTICATED":
                credential.last_authenticated_at = datetime.now(timezone.utc)
            db.add(credential)
        db.add(
            ConnectorFetchLog(
                client_id=client_id,
                connector_id=connector_id,
                status=result.status,
                message=result.message,
            )
        )
        db.commit()

        response: dict[str, Any] = {"status": result.status, "message": result.message}
        if result.payload and result.payload.get("captchaImage"):
            response["captchaImage"] = result.payload["captchaImage"]
        return response

    def refresh_captcha(self, *, session_id: str) -> dict[str, Any]:
        result = self.scraper.refresh_captcha(session_id=session_id)
        response: dict[str, Any] = {"status": result.status, "message": result.message}
        if result.payload and result.payload.get("captchaImage"):
            response["captchaImage"] = result.payload["captchaImage"]
        return response

    def fetch(
        self,
        db: Session,
        *,
        client_id: int,
        connector_id: int,
        login_type: str,
        data_type: str,
        financial_year: str | None,
        quarter: str | None,
        fetched_by_user_id: int | None = None,
    ) -> tuple[str, str, bool]:
        credential = (
            db.query(ClientConnectorCredential)
            .filter(ClientConnectorCredential.client_id == client_id)
            .filter(ClientConnectorCredential.connector_id == connector_id)
            .first()
        )
        if not credential:
            return "FAILED", "Authenticate TRACES first for this client.", False
        if (credential.login_type or "PAN").upper() != login_type.upper():
            return "FAILED", f"Authenticate TRACES with {login_type.upper()} before fetching data.", False

        try:
            decrypted_password = decrypt_value(credential.encrypted_password)
        except ConnectorEncryptionConfigError as exc:
            self._raise_encryption_error(exc)

        result = self.connector.fetch(
            {
                "login_type": credential.login_type,
                "pan": credential.pan,
                "username": credential.username,
                "password": decrypted_password,
                "tan": credential.tan,
                "data_type": data_type,
                "financial_year": financial_year,
                "quarter": quarter,
            }
        )
        credential.status = result.status
        db.add(credential)
        db.add(
            ConnectorFetchLog(
                client_id=client_id,
                connector_id=connector_id,
                status=result.status,
                message=result.message,
            )
        )
        if result.payload is not None:
            db.add(
                TracesFetchedData(
                    client_id=client_id,
                    connector_credential_id=credential.id,
                    login_type=credential.login_type,
                    data_type=data_type,
                    financial_year=financial_year,
                    quarter=quarter,
                    payload_json=json.dumps(result.payload),
                    fetched_by_user_id=fetched_by_user_id,
                )
            )
        db.commit()
        return result.status, result.message, result.manual_action_required

    def fetch_by_session(
        self,
        db: Session,
        *,
        client_id: int,
        connector_id: int,
        session_id: str,
        login_type: str,
        data_type: str,
        financial_year: str | None,
        quarter: str | None,
        fetched_by_user_id: int,
    ) -> dict[str, Any]:
        session = session_store.get(session_id)
        if not session:
            return {"status": "SESSION_EXPIRED", "message": "Session expired. Please authenticate again.", "data": []}
        if session.client_id != client_id:
            return {"status": "FAILED", "message": "Session/client mismatch. Please authenticate again.", "data": []}
        credential = (
            db.query(ClientConnectorCredential)
            .filter(ClientConnectorCredential.client_id == client_id)
            .filter(ClientConnectorCredential.connector_id == connector_id)
            .first()
        )
        if not credential:
            return {"status": "FAILED", "message": "Authenticate TRACES first for this client.", "data": []}
        if (credential.login_type or "PAN").upper() != login_type.upper():
            return {"status": "FAILED", "message": f"Authenticate TRACES with {login_type.upper()} first.", "data": []}

        result = self.scraper.fetch_data_from_session(
            session_id=session_id,
            data_type=data_type,
            financial_year=financial_year,
            quarter=quarter,
        )
        credential.status = result.status
        db.add(credential)
        db.add(
            ConnectorFetchLog(
                client_id=client_id,
                connector_id=connector_id,
                status=result.status,
                message=result.message,
            )
        )
        if result.payload is not None:
            db.add(
                TracesFetchedData(
                    client_id=client_id,
                    connector_credential_id=credential.id,
                    login_type=credential.login_type,
                    data_type=data_type,
                    financial_year=financial_year,
                    quarter=quarter,
                    payload_json=json.dumps(result.payload),
                    fetched_by_user_id=fetched_by_user_id,
                )
            )
        db.commit()
        return {
            "status": "SUCCESS" if result.status == "DATA_FETCHED" else result.status,
            "message": result.message,
            "data": result.payload or {},
        }

    def export_record(
        self, db: Session, *, record_id: int, file_format: str
    ) -> StreamingResponse:
        row = db.query(TracesFetchedData).filter(TracesFetchedData.id == record_id).first()
        if not row:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Data not found.")

        payload = json.loads(row.payload_json or "{}")
        records = payload.get("records") if isinstance(payload, dict) else None
        records = records if isinstance(records, list) else []
        company = db.query(Company).filter(Company.id == row.client_id).first()
        client_name = company.display_name if company else f"Client {row.client_id}"
        metadata = [
            ["Client name", client_name],
            ["Data type", row.data_type],
            ["FY", row.financial_year or ""],
            ["Quarter", row.quarter or ""],
            ["Export timestamp", datetime.now(timezone.utc).isoformat()],
        ]

        if file_format == "csv":
            output = StringIO()
            writer = csv.writer(output)
            for m in metadata:
                writer.writerow(m)
            writer.writerow([])
            keys = sorted({k for item in records if isinstance(item, dict) for k in item.keys()})
            if keys:
                writer.writerow(keys)
                for item in records:
                    writer.writerow([item.get(k, "") if isinstance(item, dict) else "" for k in keys])
            bytes_data = output.getvalue().encode("utf-8")
            return StreamingResponse(
                BytesIO(bytes_data),
                media_type="text/csv",
                headers={"Content-Disposition": f"attachment; filename=traces_{record_id}.csv"},
            )

        if file_format == "xlsx":
            wb = openpyxl.Workbook()
            ws = wb.active
            ws.title = "TRACES"
            for idx, m in enumerate(metadata, start=1):
                ws.cell(row=idx, column=1, value=m[0])
                ws.cell(row=idx, column=2, value=m[1])
            start_row = len(metadata) + 2
            keys = sorted({k for item in records if isinstance(item, dict) for k in item.keys()})
            for col, key in enumerate(keys, start=1):
                ws.cell(row=start_row, column=col, value=key)
            for r_idx, item in enumerate(records, start=start_row + 1):
                for c_idx, key in enumerate(keys, start=1):
                    ws.cell(row=r_idx, column=c_idx, value=item.get(key, "") if isinstance(item, dict) else "")
            buffer = BytesIO()
            wb.save(buffer)
            buffer.seek(0)
            return StreamingResponse(
                buffer,
                media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                headers={"Content-Disposition": f"attachment; filename=traces_{record_id}.xlsx"},
            )

        if file_format == "pdf":
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="PDF export is not supported yet.")
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Unsupported format.")

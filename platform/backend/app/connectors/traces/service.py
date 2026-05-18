from __future__ import annotations

import csv
import json
from datetime import datetime, timezone
from io import BytesIO, StringIO
from typing import Any

import openpyxl
from fastapi import HTTPException, status
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from app.connectors.security import ConnectorEncryptionConfigError, encrypt_value
from app.connectors.traces.scraper import TracesScraper
from app.connectors.traces.session_store import session_store
from app.models.company import Company
from app.models.external_connectors import ClientConnectorCredential, ConnectorFetchLog, TracesFetchedData

SENTINEL_SECRET = "MANUAL_TRACES_BROWSER_LOGIN"


class TracesService:
    def __init__(self) -> None:
        self.scraper = TracesScraper()

    def health_check(self) -> dict[str, Any]:
        return {
            "status": "OK",
            "message": "TRACES route registered",
        }

    def playwright_health_check(self) -> dict[str, Any]:
        result = self.scraper.browser_health_check()
        response: dict[str, Any] = {
            "status": result.status,
            "message": result.message,
            "step": result.step,
            "details": result.details,
            "hint": result.hint,
            "debugScreenshot": result.debug_screenshot,
        }
        if result.debug:
            response["debug"] = result.debug
        return response

    @staticmethod
    def _upsert_credential(
        db: Session,
        *,
        client_id: int,
        connector_id: int,
        login_type: str,
        identifier: str,
        status_text: str,
    ) -> ClientConnectorCredential:
        row = (
            db.query(ClientConnectorCredential)
            .filter(ClientConnectorCredential.client_id == client_id)
            .filter(ClientConnectorCredential.connector_id == connector_id)
            .first()
        )
        encrypted_placeholder = encrypt_value(SENTINEL_SECRET)
        pan = identifier if login_type == "PAN" else None
        tan = identifier if login_type == "TAN" else None
        username = identifier if login_type == "TAN" else None

        if not row:
            row = ClientConnectorCredential(
                client_id=client_id,
                connector_id=connector_id,
                login_type=login_type,
                pan=pan,
                tan=tan,
                username=username,
                encrypted_password=encrypted_placeholder,
                status=status_text,
            )
        else:
            row.login_type = login_type
            row.pan = pan
            row.tan = tan
            row.username = username
            row.encrypted_password = encrypted_placeholder
            row.status = status_text
        db.add(row)
        return row

    @staticmethod
    def _log(db: Session, *, client_id: int, connector_id: int, status_text: str, message: str) -> None:
        db.add(
            ConnectorFetchLog(
                client_id=client_id,
                connector_id=connector_id,
                status=status_text,
                message=message,
            )
        )

    def start_browser_login(
        self,
        db: Session,
        *,
        client_id: int,
        connector_id: int,
        login_type: str,
        identifier: str,
    ) -> dict[str, Any]:
        try:
            self._upsert_credential(
                db,
                client_id=client_id,
                connector_id=connector_id,
                login_type=login_type,
                identifier=identifier,
                status_text="OPENING_BROWSER",
            )
            result = self.scraper.start_browser_login(client_id=client_id, login_type=login_type, identifier=identifier)
            status_text = result.status
            if status_text == "FAILED":
                self._upsert_credential(
                    db,
                    client_id=client_id,
                    connector_id=connector_id,
                    login_type=login_type,
                    identifier=identifier,
                    status_text="FAILED",
                )
            else:
                self._upsert_credential(
                    db,
                    client_id=client_id,
                    connector_id=connector_id,
                    login_type=login_type,
                    identifier=identifier,
                    status_text="CAPTCHA_READY" if status_text == "CAPTCHA_READY" else "WAITING_FOR_MANUAL_LOGIN",
                )
            self._log(db, client_id=client_id, connector_id=connector_id, status_text=result.status, message=result.message)
            db.commit()
            response: dict[str, Any] = {
                "status": result.status,
                "message": result.message,
                "sessionId": (result.payload or {}).get("sessionId"),
                "captchaImage": (result.payload or {}).get("captchaImage"),
                "step": result.step,
                "details": result.details,
                "hint": result.hint,
                "debugScreenshot": result.debug_screenshot,
            }
            if result.debug:
                response["debug"] = result.debug
            return response
        except ConnectorEncryptionConfigError as exc:
            raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=str(exc)) from exc

    def create_session(
        self,
        db: Session,
        *,
        client_id: int,
        connector_id: int,
        login_type: str,
        identifier: str,
    ) -> dict[str, Any]:
        return self.start_browser_login(
            db,
            client_id=client_id,
            connector_id=connector_id,
            login_type=login_type,
            identifier=identifier,
        )

    def check_connection(self, db: Session, *, client_id: int, connector_id: int, session_id: str) -> dict[str, Any]:
        result = self.scraper.check_connection(session_id=session_id)
        row = (
            db.query(ClientConnectorCredential)
            .filter(ClientConnectorCredential.client_id == client_id)
            .filter(ClientConnectorCredential.connector_id == connector_id)
            .first()
        )
        if row:
            row.status = result.status
            if result.status == "CONNECTED":
                row.last_authenticated_at = datetime.now(timezone.utc)
            db.add(row)
        self._log(db, client_id=client_id, connector_id=connector_id, status_text=result.status, message=result.message)
        db.commit()
        response: dict[str, Any] = {
            "status": result.status,
            "message": result.message,
            "step": result.step,
            "details": result.details,
            "hint": result.hint,
            "debugScreenshot": result.debug_screenshot,
        }
        if result.debug:
            response["debug"] = result.debug
        return response

    def cancel_session(self, *, session_id: str) -> dict[str, Any]:
        session_store.remove(session_id)
        return {"status": "NOT_STARTED", "message": "Session cancelled."}

    def submit_captcha(
        self,
        db: Session,
        *,
        client_id: int,
        connector_id: int,
        session_id: str,
        captcha: str,
    ) -> dict[str, Any]:
        result = self.scraper.submit_captcha(session_id=session_id, captcha=captcha)
        row = (
            db.query(ClientConnectorCredential)
            .filter(ClientConnectorCredential.client_id == client_id)
            .filter(ClientConnectorCredential.connector_id == connector_id)
            .first()
        )
        if row:
            row.status = result.status
            if result.status == "CONNECTED":
                row.last_authenticated_at = datetime.now(timezone.utc)
            db.add(row)
        self._log(db, client_id=client_id, connector_id=connector_id, status_text=result.status, message=result.message)
        db.commit()
        response: dict[str, Any] = {
            "status": result.status,
            "message": result.message,
            "step": result.step,
            "details": result.details,
            "hint": result.hint,
            "debugScreenshot": result.debug_screenshot,
        }
        if result.payload and result.payload.get("captchaImage"):
            response["captchaImage"] = result.payload.get("captchaImage")
        if result.debug:
            response["debug"] = result.debug
        return response

    def refresh_captcha(
        self,
        db: Session,
        *,
        client_id: int,
        connector_id: int,
        session_id: str,
    ) -> dict[str, Any]:
        result = self.scraper.refresh_captcha(session_id=session_id)
        self._log(db, client_id=client_id, connector_id=connector_id, status_text=result.status, message=result.message)
        db.commit()
        response: dict[str, Any] = {
            "status": result.status,
            "message": result.message,
            "step": result.step,
            "details": result.details,
            "hint": result.hint,
            "debugScreenshot": result.debug_screenshot,
        }
        if result.payload and result.payload.get("captchaImage"):
            response["captchaImage"] = result.payload.get("captchaImage")
        if result.debug:
            response["debug"] = result.debug
        return response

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
            return {"status": "SESSION_EXPIRED", "message": "Session expired. Please start again.", "data": {}}
        if session.client_id != client_id:
            return {"status": "FAILED", "message": "Session/client mismatch.", "data": {}}

        result = self.scraper.fetch_data_from_session(
            session_id=session_id,
            data_type=data_type,
            financial_year=financial_year,
            quarter=quarter,
        )

        credential = self._upsert_credential(
            db,
            client_id=client_id,
            connector_id=connector_id,
            login_type=login_type,
            identifier=session.identifier,
            status_text=result.status,
        )

        if result.payload is not None:
            db.add(
                TracesFetchedData(
                    client_id=client_id,
                    connector_credential_id=credential.id,
                    login_type=login_type,
                    data_type=data_type,
                    financial_year=financial_year,
                    quarter=quarter,
                    payload_json=json.dumps(result.payload),
                    fetched_by_user_id=fetched_by_user_id,
                )
            )
        self._log(db, client_id=client_id, connector_id=connector_id, status_text=result.status, message=result.message)
        db.commit()
        return {"status": result.status, "message": result.message, "data": result.payload or {}}

    def export_record(self, db: Session, *, record_id: int, file_format: str) -> StreamingResponse:
        row = db.query(TracesFetchedData).filter(TracesFetchedData.id == record_id).first()
        if not row:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Data not found.")

        payload = json.loads(row.payload_json or "{}")
        records = payload.get("records") if isinstance(payload, dict) else None
        records = records if isinstance(records, list) else []

        company = db.query(Company).filter(Company.id == row.client_id).first()
        credential = db.query(ClientConnectorCredential).filter(ClientConnectorCredential.id == row.connector_credential_id).first()
        identifier = ""
        if credential:
            identifier = credential.pan if row.login_type == "PAN" else (credential.username or credential.tan or "")

        metadata = [
            ["Client", company.display_name if company else f"Client {row.client_id}"],
            ["Login type", row.login_type],
            ["Identifier", identifier],
            ["Data type", row.data_type],
            ["FY", row.financial_year or ""],
            ["Quarter", row.quarter or ""],
            ["Export timestamp", datetime.now(timezone.utc).isoformat()],
        ]

        keys = sorted({k for item in records if isinstance(item, dict) for k in item.keys()})

        if file_format == "csv":
            output = StringIO()
            writer = csv.writer(output)
            for m in metadata:
                writer.writerow(m)
            writer.writerow([])
            if keys:
                writer.writerow(keys)
                for item in records:
                    writer.writerow([item.get(k, "") if isinstance(item, dict) else "" for k in keys])
            return StreamingResponse(
                BytesIO(output.getvalue().encode("utf-8")),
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

        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Unsupported format.")

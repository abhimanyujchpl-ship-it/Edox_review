from __future__ import annotations

from pydantic import BaseModel
from fastapi import APIRouter, Depends, HTTPException

from app.api.deps import AdminIdentity, require_admin
from app.services.email_service import send_email
from app.utils.email import get_smtp_settings, is_smtp_configured

router = APIRouter(prefix="/master-admin/settings", tags=["Master Admin Settings"])


class TestSmtpRequest(BaseModel):
    to_email: str


@router.get("/smtp-status")
def smtp_status(_: AdminIdentity = Depends(require_admin)) -> dict:
    smtp = get_smtp_settings()
    return {
        "configured": bool(is_smtp_configured()),
        "host_present": bool(smtp.host),
        "username_present": bool(smtp.username),
        "password_present": bool(smtp.password),
        "host": smtp.host or None,
        "port": smtp.port,
        "from_email": smtp.from_email or None,
        "from_name": smtp.from_name,
        "use_tls": bool(smtp.use_tls),
        "use_ssl": bool(smtp.use_ssl),
        "timeout_seconds": smtp.timeout_seconds,
    }


@router.post("/test-smtp")
def test_smtp(payload: TestSmtpRequest, _: AdminIdentity = Depends(require_admin)) -> dict:
    recipient = (payload.to_email or "").strip()
    if "@" not in recipient:
        raise HTTPException(status_code=422, detail="Valid to_email is required")

    subject = "EDOX SMTP Test"
    text_body = "This is a test email from EDOX Master Admin SMTP diagnostics."
    html_body = (
        "<html><body style='font-family: Arial, sans-serif;'>"
        "<p>This is a test email from <strong>EDOX Master Admin SMTP diagnostics</strong>.</p>"
        "</body></html>"
    )
    result = send_email(recipient, subject, html_body, text_body)
    return {
        "email_sent": bool(result.sent),
        "email_status": result.status,
        "email_warning": None if result.sent else result.detail,
        "sent": bool(result.sent),
        "status": result.status,
        "error": None if result.sent else result.detail,
    }

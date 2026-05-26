from __future__ import annotations

from app.core.config import get_settings
from app.services.email_service import send_email


def send_otp_email(to_email: str, otp: str) -> None:
    settings = get_settings()
    subject = "Edox Master Admin OTP"
    text_body = f"Your Edox Master Admin OTP is {otp}. It expires in {settings.MASTER_ADMIN_OTP_EXPIRY_MINUTES} minutes."
    html_body = (
        "<html><body style='font-family: Arial, sans-serif;'>"
        f"<p>Your Edox Master Admin OTP is <strong>{otp}</strong>.</p>"
        f"<p>It expires in {settings.MASTER_ADMIN_OTP_EXPIRY_MINUTES} minutes.</p>"
        "</body></html>"
    )
    send_email(to_email=to_email, subject=subject, html_body=html_body, text_body=text_body)

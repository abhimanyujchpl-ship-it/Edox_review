from __future__ import annotations

import smtplib
from email.mime.text import MIMEText

from app.core.config import get_settings


def send_otp_email(to_email: str, otp: str) -> None:
    settings = get_settings()
    if not (settings.MASTER_ADMIN_EMAIL_HOST and settings.MASTER_ADMIN_EMAIL_USER and settings.MASTER_ADMIN_EMAIL_PASS):
        return

    msg = MIMEText(f"Your Edox Master Admin OTP is {otp}. It expires in {settings.MASTER_ADMIN_OTP_EXPIRY_MINUTES} minutes.")
    msg["Subject"] = "Edox Master Admin OTP"
    msg["From"] = settings.MASTER_ADMIN_EMAIL_FROM or settings.MASTER_ADMIN_EMAIL_USER
    msg["To"] = to_email

    with smtplib.SMTP(settings.MASTER_ADMIN_EMAIL_HOST, settings.MASTER_ADMIN_EMAIL_PORT) as server:
        server.starttls()
        server.login(settings.MASTER_ADMIN_EMAIL_USER, settings.MASTER_ADMIN_EMAIL_PASS)
        server.send_message(msg)

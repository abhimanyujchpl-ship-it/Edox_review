from __future__ import annotations

from dataclasses import dataclass
from email.message import EmailMessage
from email.utils import formataddr
import logging
import smtplib
import ssl
from typing import Any

from fastapi import BackgroundTasks

from app.core.features import get_feature_catalog, safe_normalize_allowed_access
from app.utils.email import SMTPSettings, get_smtp_settings, is_smtp_configured

logger = logging.getLogger(__name__)


@dataclass
class EmailSendResult:
    status: str
    sent: bool
    detail: str | None = None
    error_type: str | None = None


def _masked_email(value: str) -> str:
    raw = str(value or "").strip()
    if "@" not in raw:
        return "***"
    local, domain = raw.split("@", 1)
    if len(local) <= 2:
        return f"{local[:1]}***@{domain}"
    return f"{local[:2]}***@{domain}"


def _title_case_key(raw: str) -> str:
    text = str(raw or "").strip().replace("-", "_")
    if not text:
        return ""
    return " ".join(part.capitalize() for part in text.split("_") if part)


def _feature_label_maps() -> tuple[dict[str, str], dict[str, dict[str, str]]]:
    modules: dict[str, str] = {}
    entities: dict[str, dict[str, str]] = {}
    for module in get_feature_catalog():
        module_key = str(module.get("key") or "").strip().lower()
        if not module_key:
            continue
        modules[module_key] = str(module.get("label") or _title_case_key(module_key)).strip()
        entity_map: dict[str, str] = {}
        for entity in module.get("entities") or []:
            entity_key = str(entity.get("key") or "").strip().lower()
            if not entity_key:
                continue
            entity_map[entity_key] = str(entity.get("label") or _title_case_key(entity_key)).strip()
        entities[module_key] = entity_map
    return modules, entities


def format_allowed_access_for_email(allowed_access: Any) -> tuple[str, str]:
    normalized = safe_normalize_allowed_access(allowed_access)
    modules = list(normalized.get("modules") or [])
    entities = dict(normalized.get("entities") or {})
    if not modules:
        fallback = "No modules/entities assigned."
        return fallback, fallback

    module_labels, entity_labels = _feature_label_maps()
    html_lines: list[str] = ["<ul>"]
    text_lines: list[str] = []
    for module_key in modules:
        module_label = module_labels.get(module_key, _title_case_key(module_key))
        module_entities = [str(value).strip().lower() for value in (entities.get(module_key) or []) if str(value).strip()]
        html_lines.append(f"<li><strong>{module_label}</strong>")
        if module_entities:
            html_lines.append("<ul>")
            text_lines.append(f"{module_label}:")
            for entity_key in module_entities:
                entity_label = entity_labels.get(module_key, {}).get(entity_key, _title_case_key(entity_key))
                html_lines.append(f"<li>{entity_label}</li>")
                text_lines.append(f"- {entity_label}")
            html_lines.append("</ul>")
            text_lines.append("")
        else:
            text_lines.append(module_label)
        html_lines.append("</li>")
    html_lines.append("</ul>")
    text_payload = "\n".join(line for line in text_lines).strip() or "No modules/entities assigned."
    return "".join(html_lines), text_payload


def send_email(to_email: str, subject: str, html_body: str, text_body: str) -> EmailSendResult:
    recipient = str(to_email or "").strip()
    if not recipient or "@" not in recipient:
        return EmailSendResult(status="failed", sent=False, detail="Invalid recipient email.", error_type="invalid_recipient")
    if not is_smtp_configured():
        return EmailSendResult(
            status="skipped",
            sent=False,
            detail="SMTP is not configured. Notification was skipped.",
            error_type="smtp_not_configured",
        )

    smtp = get_smtp_settings()
    message = EmailMessage()
    message["Subject"] = subject
    message["From"] = formataddr((smtp.from_name, smtp.from_email))
    message["To"] = recipient
    message.set_content(text_body or "")
    if html_body:
        message.add_alternative(html_body, subtype="html")

    try:
        if smtp.use_ssl:
            with smtplib.SMTP_SSL(
                host=smtp.host,
                port=smtp.port,
                timeout=smtp.timeout_seconds,
                context=ssl.create_default_context(),
            ) as server:
                server.login(smtp.username, smtp.password)
                server.send_message(message)
        else:
            with smtplib.SMTP(host=smtp.host, port=smtp.port, timeout=smtp.timeout_seconds) as server:
                server.ehlo()
                if smtp.use_tls:
                    server.starttls(context=ssl.create_default_context())
                    server.ehlo()
                server.login(smtp.username, smtp.password)
                server.send_message(message)
        logger.info("Email sent recipient=%s subject=%s", _masked_email(recipient), subject)
        return EmailSendResult(status="sent", sent=True)
    except Exception as exc:  # noqa: BLE001
        logger.warning(
            "Email send failed recipient=%s subject=%s error_type=%s error=%s",
            _masked_email(recipient),
            subject,
            exc.__class__.__name__,
            str(exc),
        )
        return EmailSendResult(
            status="failed",
            sent=False,
            detail="Email could not be sent. Please check SMTP configuration.",
            error_type=exc.__class__.__name__,
        )


def send_email_background(
    background_tasks: BackgroundTasks,
    *,
    to_email: str,
    subject: str,
    html_body: str,
    text_body: str,
) -> EmailSendResult:
    if not is_smtp_configured():
        return EmailSendResult(
            status="skipped",
            sent=False,
            detail="SMTP is not configured. Notification was skipped.",
            error_type="smtp_not_configured",
        )

    def _runner() -> None:
        send_email(to_email, subject, html_body, text_body)

    background_tasks.add_task(_runner)
    return EmailSendResult(status="queued", sent=False, detail="Email queued for delivery.")


def build_license_created_email(
    *,
    owner_name: str | None,
    owner_email: str,
    license_name: str,
    workspace_name: str,
    status: str,
    start_date: str | None,
    expiry_date: str | None,
    total_allowed_users: int,
    max_additional_users: int,
    allowed_access: Any,
    edox_app_url: str | None,
) -> tuple[str, str, str]:
    subject = "Your EDOX license has been created"
    greeting_name = (owner_name or owner_email or "User").strip()
    access_html, access_text = format_allowed_access_for_email(allowed_access)
    app_url = (edox_app_url or "").strip() or "https://edox.app"

    html_body = f"""
<html>
  <body style="font-family: Arial, sans-serif; color: #1f2937; line-height: 1.5;">
    <p>Hello {greeting_name},</p>
    <p>Your EDOX license has been created for <strong>{workspace_name}</strong>.</p>
    <h3>License Details</h3>
    <ul>
      <li><strong>License:</strong> {license_name}</li>
      <li><strong>Status:</strong> {status}</li>
      <li><strong>Start Date:</strong> {start_date or "-"}</li>
      <li><strong>Valid Until:</strong> {expiry_date or "-"}</li>
      <li><strong>User Allocation:</strong> 1 admin + {max_additional_users} users</li>
      <li><strong>Total Allowed Users:</strong> {total_allowed_users}</li>
    </ul>
    <h3>Allowed Access</h3>
    {access_html}
    <p>You can now register or login using this email: <strong>{owner_email}</strong></p>
    <p>Open EDOX: <a href="{app_url}">{app_url}</a></p>
    <p>Use the password shared securely by your administrator or use Forgot Password.</p>
    <p>If you did not request this access, please contact support.</p>
  </body>
</html>
""".strip()

    text_body = "\n".join(
        [
            f"Hello {greeting_name},",
            "",
            f"Your EDOX license has been created for {workspace_name}.",
            "",
            "License Details:",
            f"- License: {license_name}",
            f"- Status: {status}",
            f"- Start Date: {start_date or '-'}",
            f"- Valid Until: {expiry_date or '-'}",
            f"- User Allocation: 1 admin + {max_additional_users} users",
            f"- Total Allowed Users: {total_allowed_users}",
            "",
            "Allowed Access:",
            access_text,
            "",
            f"You can now register or login using this email: {owner_email}",
            f"Open EDOX: {app_url}",
            "Use the password shared securely by your administrator or use Forgot Password.",
            "If you did not request this access, please contact support.",
        ]
    )
    return subject, html_body, text_body


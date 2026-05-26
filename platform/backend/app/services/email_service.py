from __future__ import annotations

from dataclasses import dataclass
from email.message import EmailMessage
from email.utils import formataddr
import logging
import smtplib
import ssl
from typing import Any

from fastapi import BackgroundTasks

from app.utils.email import is_smtp_configured, get_smtp_settings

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


def format_allowed_access_for_email(allowed_access: Any) -> tuple[str, str]:
    modules = []
    entities_map: dict[str, list[str]] = {}
    if isinstance(allowed_access, dict):
        modules = [str(item).strip().lower().replace("-", "_") for item in (allowed_access.get("modules") or []) if str(item).strip()]
        raw_entities = allowed_access.get("entities")
        if isinstance(raw_entities, dict):
            for module_key_raw, values_raw in raw_entities.items():
                module_key = str(module_key_raw).strip().lower().replace("-", "_")
                values = [str(item).strip().lower().replace("-", "_") for item in (values_raw or []) if str(item).strip()]
                if module_key and values:
                    entities_map[module_key] = values

    if not modules:
        fallback = "No modules/entities assigned."
        return fallback, fallback

    html_lines: list[str] = ["<ul>"]
    text_lines: list[str] = []
    for module_key in modules:
        module_label = _title_case_key(module_key)
        entity_values = entities_map.get(module_key, [])
        html_lines.append(f"<li><strong>{module_label}</strong>")
        if entity_values:
            html_lines.append("<ul>")
            text_lines.append(f"{module_label}:")
            for entity_key in entity_values:
                entity_label = _title_case_key(entity_key)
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


def build_access_created_email(
    *,
    user_name: str | None,
    user_email: str,
    workspace_name: str,
    role: str,
    groups_text: str,
    entities_text: str,
    allowed_access: Any,
    edox_app_url: str | None,
) -> tuple[str, str, str]:
    subject = "Your EDOX access has been created"
    greeting_name = (user_name or user_email or "User").strip()
    access_html, access_text = format_allowed_access_for_email(allowed_access)
    app_url = (edox_app_url or "").strip() or "http://127.0.0.1:5013"

    html_body = f"""
<html>
  <body style="font-family: Arial, sans-serif; color: #1f2937; line-height: 1.5;">
    <p>Hello {greeting_name},</p>
    <p>Your EDOX access has been created for <strong>{workspace_name}</strong>.</p>
    <h3>Access Details</h3>
    <ul>
      <li><strong>Role:</strong> {role}</li>
      <li><strong>Workspace:</strong> {workspace_name}</li>
      <li><strong>Assigned Groups:</strong> {groups_text}</li>
      <li><strong>Assigned Business Entities:</strong> {entities_text}</li>
    </ul>
    <h3>Allowed Access</h3>
    {access_html}
    <p>Please register or login using this same email: <strong>{user_email}</strong></p>
    <p>Open EDOX: <a href="{app_url}">{app_url}</a></p>
    <p>Your access is limited to the modules and features assigned by your administrator.</p>
    <p>Use Forgot Password if you have not set your password yet.</p>
  </body>
</html>
""".strip()

    text_body = "\n".join(
        [
            f"Hello {greeting_name},",
            "",
            f"Your EDOX access has been created for {workspace_name}.",
            "",
            "Access Details:",
            f"- Role: {role}",
            f"- Workspace: {workspace_name}",
            f"- Assigned Groups: {groups_text}",
            f"- Assigned Business Entities: {entities_text}",
            "",
            "Allowed Access:",
            access_text,
            "",
            f"Please register or login using this same email: {user_email}",
            f"Open EDOX: {app_url}",
            "Your access is limited to the modules and features assigned by your administrator.",
            "Use Forgot Password if you have not set your password yet.",
        ]
    )
    return subject, html_body, text_body


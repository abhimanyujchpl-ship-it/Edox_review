from __future__ import annotations

from dataclasses import dataclass

from app.core.config import get_settings


@dataclass(frozen=True)
class SMTPSettings:
    host: str
    port: int
    username: str
    password: str
    from_email: str
    from_name: str
    require_auth: bool
    use_tls: bool
    use_ssl: bool
    timeout_seconds: float


def get_smtp_settings() -> SMTPSettings:
    settings = get_settings()
    username = (
        str(getattr(settings, "SMTP_USERNAME", "") or "").strip()
        or str(getattr(settings, "SMTP_USER", "") or "").strip()
        or str(getattr(settings, "MASTER_ADMIN_EMAIL_USER", "") or "").strip()
    )
    password = (
        str(getattr(settings, "SMTP_PASSWORD", "") or "").strip()
        or str(getattr(settings, "SMTP_PASS", "") or "").strip()
        or str(getattr(settings, "MASTER_ADMIN_EMAIL_PASS", "") or "").strip()
    )
    from_email = (
        str(getattr(settings, "SMTP_FROM_EMAIL", "") or "").strip()
        or str(getattr(settings, "MASTER_ADMIN_EMAIL_FROM", "") or "").strip()
        or username
    )
    from_name = str(getattr(settings, "SMTP_FROM_NAME", "EDOX") or "EDOX").strip() or "EDOX"
    require_auth = bool(getattr(settings, "SMTP_REQUIRE_AUTH", True))
    host = (
        str(getattr(settings, "SMTP_HOST", "") or "").strip()
        or str(getattr(settings, "MASTER_ADMIN_EMAIL_HOST", "") or "").strip()
    )
    try:
        port = int(getattr(settings, "SMTP_PORT", 0) or 0)
    except (TypeError, ValueError):
        port = 0
    if port <= 0:
        try:
            port = int(getattr(settings, "MASTER_ADMIN_EMAIL_PORT", 587) or 587)
        except (TypeError, ValueError):
            port = 587
    timeout_seconds = float(getattr(settings, "SMTP_TIMEOUT_SECONDS", 15) or 15)
    use_tls = bool(getattr(settings, "SMTP_USE_TLS", True))
    use_ssl = bool(getattr(settings, "SMTP_USE_SSL", False))
    if use_ssl and use_tls:
        use_tls = False
    if not use_ssl and not use_tls and port == 465:
        use_ssl = True
    return SMTPSettings(
        host=host,
        port=port,
        username=username,
        password=password,
        from_email=from_email,
        from_name=from_name,
        require_auth=require_auth,
        use_tls=use_tls,
        use_ssl=use_ssl,
        timeout_seconds=max(timeout_seconds, 1.0),
    )


def is_smtp_configured() -> bool:
    smtp = get_smtp_settings()
    if not (smtp.host and smtp.port > 0 and smtp.from_email):
        return False
    if (smtp.username and not smtp.password) or (smtp.password and not smtp.username):
        return False
    return True

from __future__ import annotations

import base64
import hashlib

from cryptography.fernet import Fernet, InvalidToken

from app.core.config import get_settings

MISSING_CONNECTOR_SECRET_MESSAGE = (
    "Connector encryption is not configured. Please configure CONNECTOR_SECRET_KEY in backend .env."
)
INVALID_CONNECTOR_SECRET_MESSAGE = (
    "Stored connector credentials could not be decrypted with the configured CONNECTOR_SECRET_KEY."
)


class ConnectorEncryptionConfigError(RuntimeError):
    pass


def connector_secret_is_configured() -> bool:
    return bool((get_settings().CONNECTOR_SECRET_KEY or "").strip())


def _build_fernet() -> Fernet:
    secret = (get_settings().CONNECTOR_SECRET_KEY or "").strip()
    if not secret:
        raise ConnectorEncryptionConfigError(MISSING_CONNECTOR_SECRET_MESSAGE)
    derived_key = base64.urlsafe_b64encode(hashlib.sha256(secret.encode("utf-8")).digest())
    return Fernet(derived_key)


def encrypt_value(value: str) -> str:
    if value is None:
        raise ConnectorEncryptionConfigError("Connector credential value is required for encryption.")
    fernet = _build_fernet()
    return fernet.encrypt(value.encode("utf-8")).decode("ascii")


def decrypt_value(value: str) -> str:
    if value is None:
        raise ConnectorEncryptionConfigError("Encrypted connector credential value is missing.")
    fernet = _build_fernet()
    try:
        decrypted = fernet.decrypt(value.encode("ascii"))
    except InvalidToken as exc:
        raise ConnectorEncryptionConfigError(INVALID_CONNECTOR_SECRET_MESSAGE) from exc
    return decrypted.decode("utf-8")

import base64
import hashlib
import hmac
import os
from typing import Optional

from app.core.config import get_settings

_VERSION_PREFIX = "v1:"
_NONCE_SIZE = 16
_BLOCK_SIZE = 32


def _secret_key_bytes() -> bytes:
    secret = get_settings().SECRET_KEY or "dev-only-change-me"
    return hashlib.sha256(secret.encode("utf-8")).digest()


def _xor_bytes(left: bytes, right: bytes) -> bytes:
    return bytes(a ^ b for a, b in zip(left, right))


def _keystream(key: bytes, nonce: bytes, length: int) -> bytes:
    blocks = []
    counter = 0
    produced = 0
    while produced < length:
        ctr = counter.to_bytes(4, "big")
        digest = hmac.new(key, nonce + ctr, hashlib.sha256).digest()
        blocks.append(digest)
        produced += len(digest)
        counter += 1
    return b"".join(blocks)[:length]


def encrypt_gstn_password(plain_text: Optional[str]) -> Optional[str]:
    if plain_text is None:
        return None
    raw = plain_text.strip()
    if not raw:
        return None
    payload = raw.encode("utf-8")
    key = _secret_key_bytes()
    nonce = os.urandom(_NONCE_SIZE)
    stream = _keystream(key, nonce, len(payload))
    cipher = _xor_bytes(payload, stream)
    token = base64.urlsafe_b64encode(nonce + cipher).decode("ascii")
    return f"{_VERSION_PREFIX}{token}"


def decrypt_gstn_password(cipher_text: Optional[str]) -> Optional[str]:
    if cipher_text is None:
        return None
    text = str(cipher_text).strip()
    if not text:
        return None
    if not text.startswith(_VERSION_PREFIX):
        # Backward-compatible fallback for old plain text values.
        return text
    encoded = text[len(_VERSION_PREFIX) :]
    try:
        packet = base64.urlsafe_b64decode(encoded.encode("ascii"))
    except Exception:
        return None
    if len(packet) < _NONCE_SIZE:
        return None
    nonce = packet[:_NONCE_SIZE]
    cipher = packet[_NONCE_SIZE:]
    key = _secret_key_bytes()
    stream = _keystream(key, nonce, len(cipher))
    plain = _xor_bytes(cipher, stream)
    try:
        return plain.decode("utf-8")
    except Exception:
        return None

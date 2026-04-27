"""In-memory OTP store — suitable for single-worker deployments."""
import secrets
import logging
from datetime import datetime, timezone, timedelta
from typing import Optional

logger = logging.getLogger(__name__)
_store: dict[str, dict] = {}  # {email_lower: {otp, expires, attempts}}
OTP_TTL_MINUTES = 10
MAX_VERIFY_ATTEMPTS = 5


def generate_and_store(email: str) -> str:
    """Generate a 6-digit OTP, store it, and print to terminal."""
    otp = f"{secrets.randbelow(1000000):06d}"
    key = email.strip().lower()
    _store[key] = {
        "otp": otp,
        "expires": datetime.now(timezone.utc) + timedelta(minutes=OTP_TTL_MINUTES),
        "attempts": 0,
    }
    # Print OTP to terminal (for dev/demo — no SMTP configured)
    logger.info("=" * 50)
    logger.info(f"  OTP for {email}: {otp}  (valid {OTP_TTL_MINUTES} min)")
    logger.info("=" * 50)
    print(f"\n{'='*50}\n  OTP for {email}: {otp}  (valid {OTP_TTL_MINUTES} min)\n{'='*50}\n")
    return otp


def verify(email: str, otp: str) -> Optional[str]:
    """
    Verify OTP. Returns None on success, or an error string.
    OTP is consumed on success.
    """
    key = email.strip().lower()
    entry = _store.get(key)
    if not entry:
        return "No OTP found for this email. Please request a new one."
    if datetime.now(timezone.utc) > entry["expires"]:
        del _store[key]
        return "OTP has expired. Please request a new one."
    entry["attempts"] += 1
    if entry["attempts"] > MAX_VERIFY_ATTEMPTS:
        del _store[key]
        return "Too many incorrect attempts. Please request a new OTP."
    if entry["otp"] != otp.strip():
        return f"Incorrect OTP. {MAX_VERIFY_ATTEMPTS - entry['attempts'] + 1} attempts remaining."
    # Correct — consume the OTP
    del _store[key]
    return None

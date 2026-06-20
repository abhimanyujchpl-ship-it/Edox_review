from datetime import datetime, timezone
import secrets

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.api.deps import AdminIdentity, require_admin
from app.core.config import get_settings
from app.core.database import get_db
from app.core.limiter import limiter
from app.core.security import expires_in, hash_otp, hash_password, hash_token, token, utc_now, verify_password
from app.models.master_admin import MasterAdminOtp, MasterAdminSession
from app.models.user import GlobalUser
from app.schemas.auth import ForgotPasswordRequest, LoginRequest, ResetPasswordRequest, TokenResponse, VerifyOtpRequest
from app.services.mailer import send_otp_email

router = APIRouter(prefix="/master-admin/auth", tags=["Master Admin Auth"])


def _resolve_identifier(payload: LoginRequest) -> str:
    raw = (payload.identifier or payload.username or payload.email or "").strip()
    return raw


def _find_master_admin(db: Session, identifier: str) -> GlobalUser | None:
    normalized = identifier.strip().lower()
    return (
        db.query(GlobalUser)
        .filter(
            (func.lower(GlobalUser.email) == normalized)
            | (func.lower(GlobalUser.username) == normalized)
        )
        .first()
    )


@router.post("/login", response_model=TokenResponse)
@limiter.limit("10/minute")
def login(request: Request, payload: LoginRequest, db: Session = Depends(get_db)):
    settings = get_settings()
    identifier = _resolve_identifier(payload)
    if not identifier:
        raise HTTPException(status_code=400, detail="identifier is required")

    user = _find_master_admin(db, identifier)
    if not user or (user.role or "").upper() != "MASTER_ADMIN":
        raise HTTPException(status_code=401, detail="Invalid credentials")

    allowed_identifiers = {settings.MASTER_ADMIN_EMAIL.strip().lower(), settings.MASTER_ADMIN_USERNAME.strip().lower()}
    allowed_identifiers = {i for i in allowed_identifiers if i}
    if allowed_identifiers and identifier.lower() not in allowed_identifiers:
        raise HTTPException(status_code=401, detail="Invalid credentials")

    password_matches = verify_password(payload.password, user.password_hash)
    if not password_matches and payload.password.strip() != payload.password:
        password_matches = verify_password(payload.password.strip(), user.password_hash)
    if not password_matches:
        raise HTTPException(status_code=401, detail="Invalid credentials")

    raw = token()
    expires_at = expires_in(settings.MASTER_ADMIN_TOKEN_EXPIRE_MINUTES)
    db.add(MasterAdminSession(user_id=user.id, token_hash=hash_token(raw), expires_at=expires_at))
    user.last_login_at = datetime.now(timezone.utc)
    db.add(user)
    db.commit()
    return TokenResponse(access_token=raw, expires_at=expires_at)


@router.post("/logout")
def logout(admin: AdminIdentity = Depends(require_admin), db: Session = Depends(get_db)):
    # Revoke all active sessions for defense-in-depth.
    db.query(MasterAdminSession).filter(MasterAdminSession.user_id == admin.id).filter(MasterAdminSession.revoked_at.is_(None)).update(
        {"revoked_at": utc_now()}, synchronize_session=False
    )
    db.commit()
    return {"message": "Logged out"}


@router.post("/forgot-password")
@limiter.limit("5/minute")
def forgot_password(request: Request, payload: ForgotPasswordRequest, db: Session = Depends(get_db)):
    settings = get_settings()
    user = _find_master_admin(db, payload.identifier)
    if not user or (user.role or "").upper() != "MASTER_ADMIN":
        return {"message": "If the account exists, OTP sent."}

    otp = f"{secrets.randbelow(900000) + 100000}"
    db.query(MasterAdminOtp).filter(func.lower(MasterAdminOtp.email) == user.email.lower()).filter(MasterAdminOtp.consumed_at.is_(None)).update(
        {"consumed_at": utc_now()}, synchronize_session=False
    )
    db.add(
        MasterAdminOtp(
            email=user.email.lower(),
            otp_hash=hash_otp(otp),
            expires_at=expires_in(settings.MASTER_ADMIN_OTP_EXPIRY_MINUTES),
        )
    )
    db.commit()
    send_otp_email(user.email, otp)
    return {"message": "OTP sent if account exists"}


@router.post("/verify-otp")
@limiter.limit("10/minute")
def verify_otp(request: Request, payload: VerifyOtpRequest, db: Session = Depends(get_db)):
    otp_row = (
        db.query(MasterAdminOtp)
        .filter(func.lower(MasterAdminOtp.email) == payload.email.lower())
        .filter(MasterAdminOtp.consumed_at.is_(None))
        .order_by(MasterAdminOtp.id.desc())
        .first()
    )
    if not otp_row or otp_row.expires_at <= utc_now() or otp_row.otp_hash != hash_otp(payload.otp):
        raise HTTPException(status_code=400, detail="Invalid or expired OTP")
    return {"verified": True}


@router.post("/reset-password")
@limiter.limit("5/minute")
def reset_password(request: Request, payload: ResetPasswordRequest, db: Session = Depends(get_db)):
    otp_row = (
        db.query(MasterAdminOtp)
        .filter(func.lower(MasterAdminOtp.email) == payload.email.lower())
        .filter(MasterAdminOtp.consumed_at.is_(None))
        .order_by(MasterAdminOtp.id.desc())
        .first()
    )
    if not otp_row or otp_row.expires_at <= utc_now() or otp_row.otp_hash != hash_otp(payload.otp):
        raise HTTPException(status_code=400, detail="Invalid or expired OTP")

    user = db.query(GlobalUser).filter(func.lower(GlobalUser.email) == payload.email.lower()).first()
    if not user or (user.role or "").upper() != "MASTER_ADMIN":
        raise HTTPException(status_code=404, detail="Admin account not found")

    user.password_hash = hash_password(payload.new_password)
    otp_row.consumed_at = utc_now()
    db.add(user)
    db.add(otp_row)
    db.commit()
    return {"message": "Password reset successful"}

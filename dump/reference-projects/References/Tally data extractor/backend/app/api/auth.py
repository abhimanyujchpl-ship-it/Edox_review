from datetime import datetime, timezone, timedelta
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import RedirectResponse
from sqlalchemy.orm import Session
from app.core.database import get_db
from app.core.limiter import limiter
from app.core.otp_store import generate_and_store, verify as verify_otp
from app.core.config import get_settings
from app.core.security import (
    hash_password, verify_password, create_access_token,
    get_current_user, require_roles
)
from app.models.user import User
from app.schemas.user import (
    UserCreate, UserUpdate, UserOut, LoginRequest, TokenOut,
    ForgotPasswordRequest, VerifyOtpRequest, ResetPasswordRequest, SignupRequest
)
from app.services.audit import log_action
from typing import List
import urllib.parse

settings = get_settings()
router = APIRouter(prefix="/api/auth", tags=["Authentication"])

MAX_FAILED_ATTEMPTS = 5
LOCKOUT_MINUTES = 15


@router.post("/login", response_model=TokenOut)
@limiter.limit("10/minute")
def login(request: Request, req: LoginRequest, db: Session = Depends(get_db)):
    user = db.query(User).filter(User.username == req.username).first()
    if not user or not verify_password(req.password, user.hashed_password):
        if user:
            user.failed_login_count = (user.failed_login_count or 0) + 1
            if user.failed_login_count >= MAX_FAILED_ATTEMPTS:
                user.locked_until = datetime.now(timezone.utc) + timedelta(minutes=LOCKOUT_MINUTES)
            db.commit()
        raise HTTPException(status_code=401, detail="Invalid credentials")
    if not user.is_active:
        raise HTTPException(status_code=403, detail="Account is disabled")
    if user.locked_until and user.locked_until > datetime.now(timezone.utc):
        raise HTTPException(status_code=423, detail=f"Account locked. Try again after {LOCKOUT_MINUTES} minutes.")
    user.failed_login_count = 0
    user.locked_until = None
    db.commit()
    token = create_access_token({"sub": str(user.id), "role": user.role})
    log_action(db, "LOGIN", user_id=user.id, username=user.username, resource="auth",
               ip_address=request.client.host if request.client else None)
    return TokenOut(access_token=token, user=UserOut.model_validate(user))


# ─── Forgot Password ────────────────────────────────────────────────────────

@router.post("/forgot-password")
@limiter.limit("5/minute")
def forgot_password(request: Request, req: ForgotPasswordRequest, db: Session = Depends(get_db)):
    """Send OTP to email (printed to terminal if no SMTP configured)."""
    user = db.query(User).filter(User.email == req.email.strip().lower()).first()
    # Don't reveal whether email exists — same response either way
    if user:
        generate_and_store(req.email)
    return {"detail": "If an account with that email exists, an OTP has been sent."}


@router.post("/verify-otp")
@limiter.limit("10/minute")
def verify_otp_endpoint(request: Request, req: VerifyOtpRequest):
    """Verify OTP for password reset or signup flow."""
    error = verify_otp(req.email, req.otp)
    if error:
        raise HTTPException(status_code=400, detail=error)
    return {"detail": "OTP verified successfully"}


@router.post("/reset-password")
@limiter.limit("5/minute")
def reset_password(request: Request, req: ResetPasswordRequest, db: Session = Depends(get_db)):
    """Reset password after OTP verified."""
    error = verify_otp(req.email, req.otp)
    if error:
        raise HTTPException(status_code=400, detail=error)
    user = db.query(User).filter(User.email == req.email.strip().lower()).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    if len(req.new_password) < 8:
        raise HTTPException(status_code=400, detail="Password must be at least 8 characters")
    user.hashed_password = hash_password(req.new_password)
    user.failed_login_count = 0
    user.locked_until = None
    db.commit()
    log_action(db, "PASSWORD_RESET", user_id=user.id, username=user.username, resource="auth",
               ip_address=request.client.host if request.client else None)
    return {"detail": "Password reset successfully. Please log in."}


# ─── Self Sign-Up ────────────────────────────────────────────────────────────

@router.post("/send-signup-otp")
@limiter.limit("5/minute")
def send_signup_otp(request: Request, req: ForgotPasswordRequest, db: Session = Depends(get_db)):
    """Send OTP to email for new account registration."""
    email = req.email.strip().lower()
    existing = db.query(User).filter(User.email == email).first()
    if existing:
        raise HTTPException(status_code=400, detail="An account with this email already exists.")
    generate_and_store(req.email)
    return {"detail": "OTP sent to your email."}


@router.post("/signup", response_model=TokenOut)
@limiter.limit("5/minute")
def signup(request: Request, req: SignupRequest, db: Session = Depends(get_db)):
    """Complete self-registration after OTP verification."""
    # Verify OTP
    error = verify_otp(req.email, req.otp)
    if error:
        raise HTTPException(status_code=400, detail=error)
    # Ensure email/username not taken
    email = req.email.strip().lower()
    if db.query(User).filter(User.email == email).first():
        raise HTTPException(status_code=400, detail="An account with this email already exists.")
    if db.query(User).filter(User.username == req.username.strip()).first():
        raise HTTPException(status_code=400, detail="Username is already taken.")
    if len(req.password) < 8:
        raise HTTPException(status_code=400, detail="Password must be at least 8 characters.")
    user = User(
        username=req.username.strip(),
        email=email,
        full_name=req.full_name.strip(),
        hashed_password=hash_password(req.password),
        role="viewer",
        is_active=True,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    token = create_access_token({"sub": str(user.id), "role": user.role})
    log_action(db, "SIGNUP", user_id=user.id, username=user.username, resource="auth",
               ip_address=request.client.host if request.client else None)
    return TokenOut(access_token=token, user=UserOut.model_validate(user))


# ─── Google OAuth ────────────────────────────────────────────────────────────

@router.get("/google")
def google_login():
    """Redirect to Google OAuth consent screen."""
    if not settings.GOOGLE_CLIENT_ID:
        raise HTTPException(status_code=501, detail="Google login is not configured on this server.")
    params = urllib.parse.urlencode({
        "client_id": settings.GOOGLE_CLIENT_ID,
        "redirect_uri": settings.GOOGLE_REDIRECT_URI,
        "response_type": "code",
        "scope": "openid email profile",
        "access_type": "offline",
    })
    return RedirectResponse(url=f"https://accounts.google.com/o/oauth2/v2/auth?{params}")


@router.get("/google/callback")
def google_callback(code: str = None, error: str = None):
    """Google OAuth callback — configured when GOOGLE_CLIENT_ID is set."""
    if error or not settings.GOOGLE_CLIENT_ID:
        return RedirectResponse(url="/?error=google_auth_failed")
    # TODO: Exchange code for token, upsert user, return JWT
    # Requires GOOGLE_CLIENT_SECRET to be configured in .env
    return RedirectResponse(url="/?error=google_not_fully_configured")


# ─── Admin User Management ───────────────────────────────────────────────────

@router.get("/me", response_model=UserOut)
def get_me(current_user=Depends(get_current_user)):
    return UserOut.model_validate(current_user)


@router.post("/users", response_model=UserOut)
def create_user(
    req: UserCreate,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin"))
):
    if db.query(User).filter((User.username == req.username) | (User.email == req.email)).first():
        raise HTTPException(status_code=400, detail="Username or email already exists")
    user = User(
        username=req.username,
        email=req.email,
        full_name=req.full_name,
        hashed_password=hash_password(req.password),
        role=req.role,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return UserOut.model_validate(user)


@router.get("/users", response_model=List[UserOut])
def list_users(
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin"))
):
    return [UserOut.model_validate(u) for u in db.query(User).order_by(User.id).all()]


@router.put("/users/{user_id}", response_model=UserOut)
def update_user(
    user_id: int,
    req: UserUpdate,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin"))
):
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    for field, value in req.model_dump(exclude_unset=True).items():
        setattr(user, field, value)
    db.commit()
    db.refresh(user)
    return UserOut.model_validate(user)


@router.delete("/users/{user_id}")
def delete_user(
    user_id: int,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin"))
):
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    if user.id == current_user.id:
        raise HTTPException(status_code=400, detail="Cannot delete yourself")
    db.delete(user)
    db.commit()
    return {"detail": "User deleted"}

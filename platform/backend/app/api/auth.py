from __future__ import annotations

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from app.core.auth_utils import (
    build_session_expiry,
    generate_session_token,
    hash_password,
    hash_session_token,
    verify_password,
)
from app.core.database import get_db
from app.core.license_access import list_user_workspaces, resolve_requested_workspace_id
from app.core.permissions import get_user_permissions
from app.core.security import LocalAuthUser, get_current_user
from app.models.user import GlobalUser, ROLE_MASTER_ADMIN, ROLE_USER, UserSession
from app.schemas.auth import (
    AccessibleLicenseOut,
    AuthUserOut,
    LoginRequest,
    LoginResponse,
    MasterAdminLoginRequest,
    MessageResponse,
    RegisterRequest,
    ResetPasswordRequest,
)

router = APIRouter(prefix="/api/auth", tags=["Auth"])


def _normalize_identifier(value: str) -> str:
    return (value or "").strip().lower()


def _normalize_username(value: str) -> str:
    return (value or "").strip()


def _serialize_user(db: Session, user: GlobalUser, request: Request | None = None) -> AuthUserOut:
    workspaces = list_user_workspaces(db, user.id)
    workspace_ids = {workspace.id for workspace in workspaces}
    requested_workspace_id = resolve_requested_workspace_id(request) if request else None
    active_license_id = requested_workspace_id if requested_workspace_id in workspace_ids else None
    if active_license_id is None and workspaces:
        active_license_id = workspaces[0].id

    accessible_licenses = [
        AccessibleLicenseOut(
            id=workspace.id,
            license_name=workspace.license_name,
            owner_username=workspace.owner_username,
        )
        for workspace in workspaces
    ]

    base = AuthUserOut.model_validate(user)
    permission_codes = sorted(get_user_permissions(db, user.id))
    modules = sorted({code.split(".", 1)[0] for code in permission_codes if "." in code})
    return base.model_copy(
        update={
            "has_license_access": bool(workspaces),
            "license_count": len(workspaces),
            "primary_license_name": workspaces[0].license_name if workspaces else None,
            "active_license_id": active_license_id,
            "accessible_licenses": accessible_licenses,
            "permissions": permission_codes,
            "modules": modules,
        }
    )


def _create_session(db: Session, user: GlobalUser) -> tuple[str, datetime]:
    token = generate_session_token()
    expires_at = build_session_expiry()
    now_utc = datetime.now(timezone.utc)

    session = UserSession(
        user_id=user.id,
        token_hash=hash_session_token(token),
        expires_at=expires_at,
        revoked_at=None,
    )
    user.last_login_at = now_utc
    db.add(session)
    db.add(user)
    db.commit()
    return token, expires_at


def _find_user_for_login(db: Session, identifier: str) -> GlobalUser | None:
    normalized = _normalize_identifier(identifier)
    if not normalized:
        return None

    return (
        db.query(GlobalUser)
        .filter(
            or_(
                func.lower(GlobalUser.username) == normalized,
                func.lower(GlobalUser.email) == normalized,
            )
        )
        .first()
    )


@router.post("/login", response_model=LoginResponse)
def login(payload: LoginRequest, db: Session = Depends(get_db)) -> LoginResponse:
    user = _find_user_for_login(db, payload.username)
    if not user or not verify_password(payload.password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid username/email or password.",
        )
    if not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This account is inactive.",
        )

    token, expires_at = _create_session(db, user)
    db.refresh(user)
    return LoginResponse(
        access_token=token,
        token_type="bearer",
        expires_at=expires_at,
        user=_serialize_user(db, user),
    )


@router.post("/master-admin/login", response_model=LoginResponse)
def master_admin_login(
    request: Request,
    payload: MasterAdminLoginRequest,
    db: Session = Depends(get_db),
) -> LoginResponse:
    email = _normalize_identifier(payload.email)
    password = payload.password or ""

    if not email or "@" not in email:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="A valid email is required.")
    if not password:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Password is required.")

    # Placeholder application-level rate limit. Back with Redis or gateway rules in production.
    user = _find_user_for_login(db, email)
    if not user or not verify_password(password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password.",
        )
    if not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This account is inactive.",
        )
    if (user.role or "").strip().upper() != ROLE_MASTER_ADMIN:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have Master Admin access.",
        )

    token, expires_at = _create_session(db, user)
    db.refresh(user)
    return LoginResponse(
        access_token=token,
        token_type="bearer",
        expires_at=expires_at,
        user=_serialize_user(db, user),
    )


@router.get("/me", response_model=AuthUserOut)
def me(
    request: Request,
    current_user: LocalAuthUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> AuthUserOut:
    user = db.query(GlobalUser).filter(GlobalUser.id == current_user.id).first()
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")
    return _serialize_user(db, user, request=request)


@router.post("/register", response_model=LoginResponse)
def register(payload: RegisterRequest, db: Session = Depends(get_db)) -> LoginResponse:
    username = _normalize_username(payload.username)
    email = _normalize_identifier(payload.email)
    full_name = (payload.full_name or "").strip()
    password = payload.password or ""
    phone = (payload.phone or "").strip() or None

    if not username or not email or not full_name or not password:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="All required fields must be provided.")
    if len(password) < 8:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Password must be at least 8 characters.")

    duplicate = (
        db.query(GlobalUser)
        .filter(
            or_(
                func.lower(GlobalUser.username) == username.lower(),
                func.lower(GlobalUser.email) == email,
            )
        )
        .first()
    )
    if duplicate:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Username or email already exists.")

    user = GlobalUser(
        username=username,
        email=email,
        phone=phone,
        full_name=full_name,
        role=ROLE_USER,
        is_active=True,
        password_hash=hash_password(password),
    )
    db.add(user)
    db.commit()
    db.refresh(user)

    token, expires_at = _create_session(db, user)
    db.refresh(user)
    return LoginResponse(
        access_token=token,
        token_type="bearer",
        expires_at=expires_at,
        user=_serialize_user(db, user),
    )


@router.post("/reset-password", response_model=MessageResponse)
def reset_password(payload: ResetPasswordRequest, db: Session = Depends(get_db)) -> MessageResponse:
    email = _normalize_identifier(payload.email)
    new_password = payload.new_password or ""
    if not email or not new_password:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Email and new password are required.",
        )
    if len(new_password) < 8:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Password must be at least 8 characters.")

    user = db.query(GlobalUser).filter(func.lower(GlobalUser.email) == email).first()
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No user found with this email.")

    now_utc = datetime.now(timezone.utc)
    user.password_hash = hash_password(new_password)
    db.add(user)
    (
        db.query(UserSession)
        .filter(UserSession.user_id == user.id)
        .filter(UserSession.revoked_at.is_(None))
        .update({"revoked_at": now_utc}, synchronize_session=False)
    )
    db.commit()
    return MessageResponse(message="Password updated successfully.")


@router.post("/logout", response_model=MessageResponse)
def logout(
    request: Request,
    current_user: LocalAuthUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MessageResponse:
    auth_header = request.headers.get("Authorization") or ""
    token = None
    if auth_header.lower().startswith("bearer "):
        token = auth_header[7:].strip()

    if token:
        now_utc = datetime.now(timezone.utc)
        (
            db.query(UserSession)
            .filter(UserSession.user_id == current_user.id)
            .filter(UserSession.token_hash == hash_session_token(token))
            .filter(UserSession.revoked_at.is_(None))
            .update({"revoked_at": now_utc}, synchronize_session=False)
        )
        db.commit()
    return MessageResponse(message="Logged out.")

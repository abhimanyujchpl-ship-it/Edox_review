from __future__ import annotations

from datetime import datetime, timezone
import logging

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import func, or_
from sqlalchemy.exc import OperationalError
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
from app.core.user_access import activate_assignments_for_user, load_user_access_profile, normalize_email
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
logger = logging.getLogger(__name__)


def _normalize_identifier(value: str) -> str:
    return (value or "").strip().lower()


def _normalize_username(value: str) -> str:
    return (value or "").strip()


def _raise_db_unavailable(exc: Exception) -> None:
    message = str(exc).lower()
    if "max clients reached" in message or "emaxconnsession" in message:
        detail = "Database session limit reached. Please retry in a few seconds."
    else:
        detail = "Database temporarily unavailable. Please retry."
    raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=detail) from exc


def _serialize_user(db: Session, user: GlobalUser, request: Request | None = None) -> AuthUserOut:
    try:
        activate_assignments_for_user(db, user_id=user.id, user_email=user.email)
        workspaces = list_user_workspaces(db, user.id)
    except OperationalError:
        raise
    except Exception as error:
        logger.warning("License lookup failed while serializing auth user %s: %s", user.id, error)
        workspaces = []

    workspace_ids = {workspace.id for workspace in workspaces}
    requested_workspace_id = resolve_requested_workspace_id(request) if request else None

    access_profile = load_user_access_profile(
        db,
        user.id,
        workspace_id_hint=requested_workspace_id,
        user_email=user.email,
    )
    profile_workspace_id = access_profile.get("workspace_id")
    active_license_id = requested_workspace_id if requested_workspace_id in workspace_ids else None
    if active_license_id is None and profile_workspace_id in workspace_ids:
        active_license_id = int(profile_workspace_id)
    if active_license_id is None and workspaces:
        active_license_id = workspaces[0].id

    accessible_licenses: list[AccessibleLicenseOut] = []
    for workspace in workspaces:
        license_name = (workspace.license_name or "").strip() or f"License {workspace.id}"
        accessible_licenses.append(
            AccessibleLicenseOut(
                id=workspace.id,
                license_name=license_name,
                owner_username=(workspace.owner_username or None),
            )
        )

    permission_codes = sorted(get_user_permissions(db, user.id))
    modules = access_profile.get("effective_features") or sorted(
        {code.split(".", 1)[0] for code in permission_codes if "." in code}
    )
    has_access = bool(workspaces) or bool(access_profile.get("license_id")) or bool(access_profile.get("assignment_id"))
    primary_license_name = next(
        (item.license_name for item in accessible_licenses if item.id == active_license_id),
        accessible_licenses[0].license_name if accessible_licenses else None,
    )

    return AuthUserOut(
        id=user.id,
        username=(user.username or "").strip(),
        email=(user.email or "").strip(),
        phone=user.phone,
        full_name=(user.full_name or user.username or user.email or "User").strip(),
        role=(user.role or "admin").strip(),
        is_active=bool(user.is_active),
        has_license_access=has_access,
        license_count=len(workspaces),
        primary_license_name=primary_license_name,
        active_license_id=active_license_id,
        accessible_licenses=accessible_licenses,
        permissions=permission_codes,
        modules=modules,
        allowed_features=access_profile.get("allowed_features") or [],
        allowed_access=access_profile.get("allowed_access") or {"modules": [], "entities": {}},
        effective_features=access_profile.get("effective_features") or [],
        effective_access=access_profile.get("effective_access") or {"modules": [], "entities": {}},
        license_id=access_profile.get("license_id"),
        workspace_id=access_profile.get("workspace_id"),
        is_business_owner=bool(access_profile.get("is_business_owner")),
        license_status=access_profile.get("license_status"),
        license_expiry=access_profile.get("license_expiry"),
        license_updated_at=access_profile.get("license_updated_at"),
        license_permission_version=access_profile.get("license_permission_version"),
        license_allowed_features=access_profile.get("license_allowed_features") or [],
        license_allowed_access=access_profile.get("license_allowed_access") or {"modules": [], "entities": {}},
        assignable_features=access_profile.get("assignable_features") or [],
        assignable_access=access_profile.get("assignable_access") or {"modules": [], "entities": {}},
        license_is_active=bool(access_profile.get("license_is_active")),
        license_is_expired=bool(access_profile.get("license_is_expired")),
        license_is_read_only=bool(access_profile.get("license_is_read_only")),
        workspace_role=str(access_profile.get("workspace_role") or "viewer"),
        has_user_access_override=bool(access_profile.get("has_user_access_override")),
        is_assigned_user=bool(access_profile.get("is_assigned_user")),
        license_owner_id=access_profile.get("license_owner_id"),
        assignment_id=access_profile.get("assignment_id"),
        assignment_status=access_profile.get("assignment_status"),
        assigned_group_ids=list(access_profile.get("assigned_group_ids") or []),
        assigned_entity_ids=list(access_profile.get("assigned_entity_ids") or []),
        assignment_permissions=dict(access_profile.get("assignment_permissions") or {}),
        assignment_updated_at=access_profile.get("assignment_updated_at"),
        permission_version=access_profile.get("permission_version"),
        updated_at=access_profile.get("updated_at"),
        owner_included=bool(access_profile.get("owner_included", True)),
        max_additional_users=int(access_profile.get("max_additional_users") or 0),
        total_allowed_users=int(access_profile.get("total_allowed_users") or 0),
        assigned_users_used=int(access_profile.get("assigned_users_used") or 0),
        current_active_users=int(access_profile.get("current_active_users") or 0),
        available_slots=int(access_profile.get("available_slots") or 0),
        created_at=user.created_at,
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


def _enforce_account_access_policy(db: Session, user: GlobalUser, *, require_license: bool = True) -> None:
    access_profile = load_user_access_profile(db, user.id, user_email=user.email)
    assignment_status = str(access_profile.get("assignment_status") or "").strip().lower()
    if assignment_status in {"disabled", "removed"}:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Your access has been disabled by your administrator.",
        )
    if require_license and not access_profile.get("license_id"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="No license or access assignment found for this email. Please contact your administrator.",
        )
    if (
        bool(access_profile.get("is_assigned_user"))
        and not bool(access_profile.get("license_is_active"))
        and not bool(access_profile.get("license_is_read_only"))
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Your organization license is inactive. Please contact your administrator.",
        )


@router.post("/login", response_model=LoginResponse)
def login(payload: LoginRequest, db: Session = Depends(get_db)) -> LoginResponse:
    try:
        user = _find_user_for_login(db, payload.username)
    except OperationalError as exc:
        _raise_db_unavailable(exc)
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

    try:
        activate_assignments_for_user(db, user_id=user.id, user_email=user.email)
        _enforce_account_access_policy(db, user, require_license=False)
        db.commit()
        token, expires_at = _create_session(db, user)
        db.refresh(user)
        serialized_user = _serialize_user(db, user)
    except OperationalError as exc:
        db.rollback()
        _raise_db_unavailable(exc)

    return LoginResponse(
        access_token=token,
        token_type="bearer",
        expires_at=expires_at,
        user=serialized_user,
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

    try:
        user = _find_user_for_login(db, email)
    except OperationalError as exc:
        _raise_db_unavailable(exc)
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

    try:
        token, expires_at = _create_session(db, user)
        db.refresh(user)
        serialized_user = _serialize_user(db, user)
    except OperationalError as exc:
        db.rollback()
        _raise_db_unavailable(exc)
    return LoginResponse(
        access_token=token,
        token_type="bearer",
        expires_at=expires_at,
        user=serialized_user,
    )


@router.get("/me", response_model=AuthUserOut)
def me(
    request: Request,
    current_user: LocalAuthUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> AuthUserOut:
    try:
        user = db.query(GlobalUser).filter(GlobalUser.id == current_user.id).first()
    except OperationalError as exc:
        _raise_db_unavailable(exc)
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")
    try:
        return _serialize_user(db, user, request=request)
    except OperationalError as exc:
        _raise_db_unavailable(exc)


@router.post("/register", response_model=LoginResponse)
def register(payload: RegisterRequest, db: Session = Depends(get_db)) -> LoginResponse:
    username = _normalize_username(payload.username)
    email = normalize_email(payload.email)
    full_name = (payload.full_name or "").strip()
    password = payload.password or ""
    phone = (payload.phone or "").strip() or None

    if not username or not email or not full_name or not password:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="All required fields must be provided.")
    if len(password) < 8:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Password must be at least 8 characters.")

    try:
        existing_by_email = db.query(GlobalUser).filter(func.lower(GlobalUser.email) == email).first()
        existing_by_username = db.query(GlobalUser).filter(func.lower(GlobalUser.username) == username.lower()).first()
    except OperationalError as exc:
        _raise_db_unavailable(exc)

    if existing_by_username and (not existing_by_email or int(existing_by_username.id) != int(existing_by_email.id)):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Username already exists.")

    try:
        if existing_by_email:
            user = existing_by_email
            user.username = username
            user.email = email
            user.phone = phone
            user.full_name = full_name
            user.role = user.role or ROLE_USER
            user.is_active = True
            user.password_hash = hash_password(password)
            db.add(user)
            db.commit()
            db.refresh(user)
        else:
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

        activate_assignments_for_user(db, user_id=user.id, user_email=user.email)
        _enforce_account_access_policy(db, user, require_license=False)
        db.commit()

        token, expires_at = _create_session(db, user)
        db.refresh(user)
        serialized_user = _serialize_user(db, user)
    except OperationalError as exc:
        db.rollback()
        _raise_db_unavailable(exc)

    return LoginResponse(
        access_token=token,
        token_type="bearer",
        expires_at=expires_at,
        user=serialized_user,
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

    try:
        user = db.query(GlobalUser).filter(func.lower(GlobalUser.email) == email).first()
    except OperationalError as exc:
        _raise_db_unavailable(exc)
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No user found with this email.")

    now_utc = datetime.now(timezone.utc)
    try:
        user.password_hash = hash_password(new_password)
        db.add(user)
        (
            db.query(UserSession)
            .filter(UserSession.user_id == user.id)
            .filter(UserSession.revoked_at.is_(None))
            .update({"revoked_at": now_utc}, synchronize_session=False)
        )
        db.commit()
    except OperationalError as exc:
        db.rollback()
        _raise_db_unavailable(exc)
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
        try:
            (
                db.query(UserSession)
                .filter(UserSession.user_id == current_user.id)
                .filter(UserSession.token_hash == hash_session_token(token))
                .filter(UserSession.revoked_at.is_(None))
                .update({"revoked_at": now_utc}, synchronize_session=False)
            )
            db.commit()
        except OperationalError as exc:
            db.rollback()
            _raise_db_unavailable(exc)
    return MessageResponse(message="Logged out.")

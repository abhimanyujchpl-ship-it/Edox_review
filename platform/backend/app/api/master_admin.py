from datetime import date

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.core.auth_utils import hash_password
from app.core.database import get_db
from app.core.permissions import MODULE_KEYS, get_user_direct_permissions, get_user_permissions
from app.core.security import LocalAuthUser, require_roles
from app.models.company import Company
from app.models.permissions import Permission, UserPermission, UserRole
from app.models.tenancy import TenantGroup, WorkspaceLicense
from app.models.user import GlobalUser, ROLE_ADMIN, ROLE_MASTER_ADMIN, ROLE_USER

router = APIRouter(prefix="/api/master-admin", tags=["Master Admin"])

MODULE_LABELS: dict[str, str] = {
    "admin": "Admin",
    "external_connectors": "External Connectors",
    "connectors": "Connectors",
    "compliance": "Compliance",
    "gst_portal": "GST Portal",
    "finance_reporting": "Finance Reporting",
    "books_closure": "Books Closure",
    "payroll": "Payroll",
    "kyc": "KYC",
    "tracker": "Tracker",
    "team": "TEAM",
    "books": "Books",
    "debtors_followup": "Debtors Follow-up",
}


def _master_admin_only(user: LocalAuthUser = Depends(require_roles(ROLE_MASTER_ADMIN))) -> LocalAuthUser:
    return user


class CreateLicenseRequest(BaseModel):
    license_name: str = Field(min_length=2, max_length=255)
    owner_username: str | None = Field(default=None, max_length=120)
    is_active: bool = True
    expiry_date: date | None = None


class UpdateLicenseRequest(BaseModel):
    owner_username: str | None = Field(default=None, max_length=120)
    is_active: bool | None = None
    expiry_date: date | None = None


class SetUserRoleRequest(BaseModel):
    role: str


class SetUserStatusRequest(BaseModel):
    is_active: bool


class CreateUserRequest(BaseModel):
    username: str = Field(min_length=3, max_length=120)
    email: str = Field(min_length=3, max_length=255)
    full_name: str = Field(min_length=2, max_length=255)
    password: str = Field(min_length=8, max_length=255)
    phone: str | None = Field(default=None, max_length=40)
    role: str = ROLE_USER
    is_active: bool = True
    permissions: list[str] = Field(default_factory=list)
    modules: list[str] = Field(default_factory=list)


class UpdateUserRequest(BaseModel):
    username: str | None = Field(default=None, min_length=3, max_length=120)
    email: str | None = Field(default=None, min_length=3, max_length=255)
    full_name: str | None = Field(default=None, min_length=2, max_length=255)
    phone: str | None = Field(default=None, max_length=40)
    role: str | None = None
    is_active: bool | None = None
    password: str | None = Field(default=None, min_length=8, max_length=255)
    permissions: list[str] | None = None
    modules: list[str] | None = None


class SetPermissionsRequest(BaseModel):
    permissions: list[str] = Field(default_factory=list)


class CreateOrganizationRequest(BaseModel):
    name: str = Field(min_length=2, max_length=255)
    display_name: str | None = Field(default=None, max_length=255)
    workspace_id: int | None = None
    is_active: bool = True


class AssignOrganizationLicenseRequest(BaseModel):
    workspace_id: int


def _normalize_role(value: str) -> str:
    return (value or "").strip().upper()


def _normalize_permission(value: str) -> str:
    return (value or "").strip().lower()


def _sync_user_role_links(db: Session, user: GlobalUser) -> None:
    from app.models.permissions import Role

    role_code = _normalize_role(user.role or ROLE_USER)
    role = db.query(Role).filter(Role.code == role_code).first()
    if not role:
        role = db.query(Role).filter(Role.code == ROLE_USER).first()
    if not role:
        return
    existing = db.query(UserRole).filter(UserRole.user_id == user.id).all()
    for row in existing:
        if row.role_id != role.id:
            db.delete(row)
    has_link = db.query(UserRole.id).filter(UserRole.user_id == user.id, UserRole.role_id == role.id).first()
    if not has_link:
        db.add(UserRole(user_id=user.id, role_id=role.id))


def _normalize_module(value: str) -> str:
    return (value or "").strip().lower()


def _module_permissions(module: str) -> set[str]:
    module_key = _normalize_module(module)
    return {f"{module_key}.view", f"{module_key}.open"}


def _modules_from_permissions(permissions: list[str] | set[str]) -> list[str]:
    return sorted({code.split(".", 1)[0] for code in permissions if "." in code})


def _user_permission_payload(db: Session, user_id: int) -> dict[str, list[str]]:
    direct_permissions = sorted(get_user_direct_permissions(db, user_id))
    effective_permissions = sorted(get_user_permissions(db, user_id))
    return {
        "permissions": direct_permissions,
        "modules": _modules_from_permissions(direct_permissions),
        "effective_permissions": effective_permissions,
        "effective_modules": _modules_from_permissions(effective_permissions),
    }


@router.get("/dashboard")
def dashboard_metrics(
    _: LocalAuthUser = Depends(_master_admin_only),
    db: Session = Depends(get_db),
) -> dict:
    total_licenses = db.query(func.count(WorkspaceLicense.id)).scalar() or 0
    active_users = db.query(func.count(GlobalUser.id)).filter(GlobalUser.is_active.is_(True)).scalar() or 0
    organizations = db.query(func.count(Company.id)).scalar() or 0
    expiring_licenses = 0

    return {
        "total_licenses": total_licenses,
        "active_users": active_users,
        "organizations": organizations,
        "expiring_licenses": expiring_licenses,
        "empty_state": expiring_licenses == 0,
    }


@router.get("/licenses")
def list_licenses(
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=200, ge=1, le=500),
    _: LocalAuthUser = Depends(_master_admin_only),
    db: Session = Depends(get_db),
) -> dict:
    query = db.query(WorkspaceLicense)
    total = query.count()
    items = query.order_by(WorkspaceLicense.created_at.desc()).offset((page - 1) * page_size).limit(page_size).all()
    return {
        "total": total,
        "page": page,
        "page_size": page_size,
        "items": [
            {
                "id": item.id,
                "license_name": item.license_name,
                "owner_username": item.owner_username,
                "is_active": item.is_active,
                "expiry_date": None,
                "created_at": item.created_at,
                "updated_at": item.updated_at,
            }
            for item in items
        ]
    }


@router.post("/licenses", status_code=status.HTTP_201_CREATED)
def create_license(
    payload: CreateLicenseRequest,
    _: LocalAuthUser = Depends(_master_admin_only),
    db: Session = Depends(get_db),
) -> dict:
    license_name = payload.license_name.strip()
    duplicate = db.query(WorkspaceLicense).filter(func.lower(WorkspaceLicense.license_name) == license_name.lower()).first()
    if duplicate:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="License name already exists.")

    item = WorkspaceLicense(
        license_name=license_name,
        owner_username=(payload.owner_username or "").strip() or None,
        is_active=payload.is_active,
    )
    db.add(item)
    db.commit()
    db.refresh(item)
    return {"id": item.id, "message": "License created."}


@router.patch("/licenses/{license_id}")
def update_license(
    license_id: int,
    payload: UpdateLicenseRequest,
    _: LocalAuthUser = Depends(_master_admin_only),
    db: Session = Depends(get_db),
) -> dict:
    item = db.query(WorkspaceLicense).filter(WorkspaceLicense.id == license_id).first()
    if not item:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="License not found.")

    if payload.is_active is not None:
        item.is_active = payload.is_active
    if payload.owner_username is not None:
        item.owner_username = payload.owner_username.strip() or None
    db.add(item)
    db.commit()
    return {"message": "License updated."}


@router.get("/users")
def list_users(
    search: str | None = None,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=200, ge=1, le=500),
    _: LocalAuthUser = Depends(_master_admin_only),
    db: Session = Depends(get_db),
) -> dict:
    query = db.query(GlobalUser)
    if search:
        like = f"%{search.strip().lower()}%"
        query = query.filter(
            func.lower(GlobalUser.username).like(like)
            | func.lower(GlobalUser.email).like(like)
            | func.lower(GlobalUser.full_name).like(like)
        )

    total = query.count()
    items = query.order_by(GlobalUser.created_at.desc()).offset((page - 1) * page_size).limit(page_size).all()
    return {
        "total": total,
        "page": page,
        "page_size": page_size,
        "items": [
            (lambda permission_payload: {
                "id": item.id,
                "username": item.username,
                "email": item.email,
                "full_name": item.full_name,
                "role": item.role,
                "is_active": item.is_active,
                "created_at": item.created_at,
                **permission_payload,
            })(_user_permission_payload(db, item.id))
            for item in items
        ]
    }


@router.post("/users", status_code=status.HTTP_201_CREATED)
def create_user(
    payload: CreateUserRequest,
    _: LocalAuthUser = Depends(_master_admin_only),
    db: Session = Depends(get_db),
) -> dict:
    username = payload.username.strip()
    email = payload.email.strip().lower()
    full_name = payload.full_name.strip()
    role = _normalize_role(payload.role or ROLE_USER)
    if role not in {ROLE_USER, ROLE_ADMIN, ROLE_MASTER_ADMIN}:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid role.")

    duplicate = (
        db.query(GlobalUser)
        .filter(
            (func.lower(GlobalUser.username) == username.lower()) | (func.lower(GlobalUser.email) == email)
        )
        .first()
    )
    if duplicate:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Username or email already exists.")

    item = GlobalUser(
        username=username,
        email=email,
        full_name=full_name,
        phone=(payload.phone or "").strip() or None,
        role=role,
        is_active=payload.is_active,
        password_hash=hash_password(payload.password),
    )
    db.add(item)
    db.flush()
    _sync_user_role_links(db, item)
    desired = {_normalize_permission(code) for code in payload.permissions if _normalize_permission(code)}
    for module in payload.modules:
        desired.update(_module_permissions(module))
    if desired:
        by_code = {row.code.lower(): row for row in db.query(Permission).filter(Permission.is_active.is_(True)).all()}
        unknown = sorted(desired - set(by_code.keys()))
        if unknown:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"Unknown permissions: {', '.join(unknown)}")
        for code in desired:
            db.add(UserPermission(user_id=item.id, permission_id=by_code[code].id))
    db.commit()
    db.refresh(item)
    return {"id": item.id, "message": "User created."}


@router.get("/users/{user_id}")
def get_user(
    user_id: int,
    _: LocalAuthUser = Depends(_master_admin_only),
    db: Session = Depends(get_db),
) -> dict:
    item = db.query(GlobalUser).filter(GlobalUser.id == user_id).first()
    if not item:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")
    permission_payload = _user_permission_payload(db, item.id)
    return {
        "id": item.id,
        "username": item.username,
        "email": item.email,
        "full_name": item.full_name,
        "role": item.role,
        "phone": item.phone,
        "is_active": item.is_active,
        **permission_payload,
    }


@router.patch("/users/{user_id}")
def update_user(
    user_id: int,
    payload: UpdateUserRequest,
    _: LocalAuthUser = Depends(_master_admin_only),
    db: Session = Depends(get_db),
) -> dict:
    item = db.query(GlobalUser).filter(GlobalUser.id == user_id).first()
    if not item:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")

    data = payload.model_dump(exclude_unset=True)
    if "username" in data:
        username = (data["username"] or "").strip()
        exists = (
            db.query(GlobalUser.id)
            .filter(func.lower(GlobalUser.username) == username.lower(), GlobalUser.id != user_id)
            .first()
        )
        if exists:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Username already exists.")
        item.username = username
    if "email" in data:
        email = (data["email"] or "").strip().lower()
        exists = db.query(GlobalUser.id).filter(func.lower(GlobalUser.email) == email, GlobalUser.id != user_id).first()
        if exists:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Email already exists.")
        item.email = email
    if "full_name" in data:
        item.full_name = (data["full_name"] or "").strip()
    if "phone" in data:
        item.phone = (data["phone"] or "").strip() or None
    if "is_active" in data:
        item.is_active = bool(data["is_active"])
    if "role" in data and data["role"] is not None:
        role = _normalize_role(data["role"])
        if role not in {ROLE_USER, ROLE_ADMIN, ROLE_MASTER_ADMIN}:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid role.")
        item.role = role
    if "password" in data and data["password"]:
        item.password_hash = hash_password(data["password"])
    if "permissions" in data and data["permissions"] is not None:
        desired = {_normalize_permission(code) for code in (data["permissions"] or []) if _normalize_permission(code)}
        for module in (data.get("modules") or []):
            desired.update(_module_permissions(module))
        by_code = {row.code.lower(): row for row in db.query(Permission).filter(Permission.is_active.is_(True)).all()}
        unknown = sorted(desired - set(by_code.keys()))
        if unknown:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"Unknown permissions: {', '.join(unknown)}")
        current = db.query(UserPermission).filter(UserPermission.user_id == user_id).all()
        for row in current:
            db.delete(row)
        for code in desired:
            db.add(UserPermission(user_id=user_id, permission_id=by_code[code].id))
    elif "modules" in data and data["modules"] is not None:
        desired = set()
        for module in (data.get("modules") or []):
            desired.update(_module_permissions(module))
        by_code = {row.code.lower(): row for row in db.query(Permission).filter(Permission.is_active.is_(True)).all()}
        unknown = sorted(desired - set(by_code.keys()))
        if unknown:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"Unknown permissions: {', '.join(unknown)}")
        current = db.query(UserPermission).filter(UserPermission.user_id == user_id).all()
        for row in current:
            db.delete(row)
        for code in desired:
            db.add(UserPermission(user_id=user_id, permission_id=by_code[code].id))

    db.add(item)
    db.flush()
    _sync_user_role_links(db, item)
    db.commit()
    return {"message": "User updated."}


@router.post("/users/{user_id}/role")
def set_user_role(
    user_id: int,
    payload: SetUserRoleRequest,
    _: LocalAuthUser = Depends(_master_admin_only),
    db: Session = Depends(get_db),
) -> dict:
    user = db.query(GlobalUser).filter(GlobalUser.id == user_id).first()
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")

    role = _normalize_role(payload.role)
    if role not in {ROLE_USER, ROLE_ADMIN, ROLE_MASTER_ADMIN}:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid role.")
    user.role = role
    db.add(user)
    db.flush()
    _sync_user_role_links(db, user)
    db.commit()
    return {"message": "User role updated."}


@router.post("/users/{user_id}/status")
def set_user_status(
    user_id: int,
    payload: SetUserStatusRequest,
    _: LocalAuthUser = Depends(_master_admin_only),
    db: Session = Depends(get_db),
) -> dict:
    user = db.query(GlobalUser).filter(GlobalUser.id == user_id).first()
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")
    user.is_active = payload.is_active
    db.add(user)
    db.commit()
    return {"message": "User status updated."}


@router.delete("/users/{user_id}")
def delete_user(
    user_id: int,
    current_user: LocalAuthUser = Depends(_master_admin_only),
    db: Session = Depends(get_db),
) -> dict:
    if current_user.id == user_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Master Admin cannot delete own account.")
    user = db.query(GlobalUser).filter(GlobalUser.id == user_id).first()
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")
    user.is_active = False
    db.add(user)
    db.query(UserPermission).filter(UserPermission.user_id == user_id).delete()
    from app.models.user import UserSession
    db.query(UserSession).filter(UserSession.user_id == user_id, UserSession.revoked_at.is_(None)).update(
        {"revoked_at": func.now()},
        synchronize_session=False,
    )
    db.commit()
    return {"message": "User deleted (deactivated)."}


@router.get("/modules")
def list_modules(
    _: LocalAuthUser = Depends(_master_admin_only),
) -> dict:
    return {"items": [{"key": key, "label": MODULE_LABELS.get(key, key)} for key in MODULE_KEYS]}


@router.get("/permissions")
def list_permissions(
    module: str | None = None,
    _: LocalAuthUser = Depends(_master_admin_only),
    db: Session = Depends(get_db),
) -> dict:
    query = db.query(Permission).filter(Permission.is_active.is_(True))
    if module:
        query = query.filter(Permission.module == module.strip().lower())
    items = query.order_by(Permission.module.asc(), Permission.action.asc()).all()
    return {
        "items": [
            {
                "id": item.id,
                "code": item.code,
                "module": item.module,
                "action": item.action,
                "description": item.description,
            }
            for item in items
        ]
    }


@router.get("/users/{user_id}/permissions")
def get_user_permissions_api(
    user_id: int,
    _: LocalAuthUser = Depends(_master_admin_only),
    db: Session = Depends(get_db),
) -> dict:
    user = db.query(GlobalUser).filter(GlobalUser.id == user_id).first()
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")
    payload = _user_permission_payload(db, user_id)
    return {"user_id": user_id, **payload}


@router.put("/users/{user_id}/permissions")
def set_user_permissions_api(
    user_id: int,
    payload: SetPermissionsRequest,
    _: LocalAuthUser = Depends(_master_admin_only),
    db: Session = Depends(get_db),
) -> dict:
    user = db.query(GlobalUser).filter(GlobalUser.id == user_id).first()
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")

    desired_codes = {_normalize_permission(code) for code in payload.permissions if _normalize_permission(code)}
    valid_permissions = db.query(Permission).filter(Permission.is_active.is_(True)).all()
    by_code = {item.code.lower(): item for item in valid_permissions}

    unknown = sorted(desired_codes - set(by_code.keys()))
    if unknown:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"Unknown permissions: {', '.join(unknown)}")

    current = {
        row.permission_id: row
        for row in db.query(UserPermission).filter(UserPermission.user_id == user_id).all()
    }
    desired_ids = {by_code[code].id for code in desired_codes}

    for permission_id, row in current.items():
        if permission_id not in desired_ids:
            db.delete(row)
    existing_ids = set(current.keys())
    for permission_id in desired_ids:
        if permission_id not in existing_ids:
            db.add(UserPermission(user_id=user_id, permission_id=permission_id))

    db.commit()
    return {"message": "Permissions updated.", **_user_permission_payload(db, user_id)}


@router.post("/users/{user_id}/permissions")
def add_user_permissions_api(
    user_id: int,
    payload: SetPermissionsRequest,
    _: LocalAuthUser = Depends(_master_admin_only),
    db: Session = Depends(get_db),
) -> dict:
    user = db.query(GlobalUser).filter(GlobalUser.id == user_id).first()
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")
    requested = {_normalize_permission(code) for code in payload.permissions if _normalize_permission(code)}
    if not requested:
        return {"message": "No permissions provided.", **_user_permission_payload(db, user_id)}
    by_code = {item.code.lower(): item for item in db.query(Permission).filter(Permission.is_active.is_(True)).all()}
    for code in requested:
        permission = by_code.get(code)
        if not permission:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"Unknown permission: {code}")
        exists = db.query(UserPermission.id).filter(UserPermission.user_id == user_id, UserPermission.permission_id == permission.id).first()
        if not exists:
            db.add(UserPermission(user_id=user_id, permission_id=permission.id))
    db.commit()
    return {"message": "Permissions assigned.", **_user_permission_payload(db, user_id)}


@router.delete("/users/{user_id}/permissions")
def remove_user_permissions_api(
    user_id: int,
    payload: SetPermissionsRequest,
    _: LocalAuthUser = Depends(_master_admin_only),
    db: Session = Depends(get_db),
) -> dict:
    user = db.query(GlobalUser).filter(GlobalUser.id == user_id).first()
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")
    requested = {_normalize_permission(code) for code in payload.permissions if _normalize_permission(code)}
    if not requested:
        return {"message": "No permissions provided.", **_user_permission_payload(db, user_id)}
    by_code = {item.code.lower(): item for item in db.query(Permission).filter(Permission.is_active.is_(True)).all()}
    for code in requested:
        permission = by_code.get(code)
        if not permission:
            continue
        db.query(UserPermission).filter(UserPermission.user_id == user_id, UserPermission.permission_id == permission.id).delete()
    db.commit()
    return {"message": "Permissions removed.", **_user_permission_payload(db, user_id)}


@router.get("/organizations")
def list_organizations(
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=200, ge=1, le=500),
    _: LocalAuthUser = Depends(_master_admin_only),
    db: Session = Depends(get_db),
) -> dict:
    query = db.query(Company)
    total = query.count()
    items = query.order_by(Company.id.desc()).offset((page - 1) * page_size).limit(page_size).all()
    return {
        "total": total,
        "page": page,
        "page_size": page_size,
        "items": [
            {
                "id": item.id,
                "name": item.tally_company_name,
                "display_name": item.display_name,
                "workspace_id": item.workspace_id,
                "group_id": item.group_id,
                "is_active": item.is_active,
            }
            for item in items
        ]
    }


@router.post("/organizations", status_code=status.HTTP_201_CREATED)
def create_organization(
    payload: CreateOrganizationRequest,
    _: LocalAuthUser = Depends(_master_admin_only),
    db: Session = Depends(get_db),
) -> dict:
    workspace_id = payload.workspace_id
    if workspace_id is not None:
        exists = db.query(WorkspaceLicense.id).filter(WorkspaceLicense.id == workspace_id).first()
        if not exists:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid workspace/license id.")

    item = Company(
        display_name=(payload.display_name or payload.name).strip(),
        tally_company_name=payload.name.strip(),
        workspace_id=workspace_id,
        is_active=payload.is_active,
    )
    db.add(item)
    db.commit()
    db.refresh(item)
    return {"id": item.id, "message": "Organization created."}


@router.post("/organizations/{organization_id}/assign-license")
def assign_organization_license(
    organization_id: int,
    payload: AssignOrganizationLicenseRequest,
    _: LocalAuthUser = Depends(_master_admin_only),
    db: Session = Depends(get_db),
) -> dict:
    org = db.query(Company).filter(Company.id == organization_id).first()
    if not org:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Organization not found.")

    workspace = db.query(WorkspaceLicense).filter(WorkspaceLicense.id == payload.workspace_id).first()
    if not workspace:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="License not found.")

    org.workspace_id = workspace.id
    db.add(org)
    db.commit()
    return {"message": "Organization license assigned."}


@router.get("/settings")
def settings_overview(
    _: LocalAuthUser = Depends(_master_admin_only),
    db: Session = Depends(get_db),
) -> dict:
    tenant_group_count = db.query(func.count(TenantGroup.id)).scalar() or 0
    return {
        "permissions": [
            "manage licenses",
            "manage users",
            "manage organizations",
            "view platform activity",
            "manage settings",
        ],
        "tenant_group_count": tenant_group_count,
    }

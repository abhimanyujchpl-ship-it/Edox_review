from datetime import date

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.security import LocalAuthUser, require_roles
from app.models.company import Company
from app.models.tenancy import TenantGroup, WorkspaceLicense
from app.models.user import GlobalUser, ROLE_ADMIN, ROLE_MASTER_ADMIN, ROLE_USER

router = APIRouter(prefix="/api/master-admin", tags=["Master Admin"])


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


class CreateOrganizationRequest(BaseModel):
    name: str = Field(min_length=2, max_length=255)
    display_name: str | None = Field(default=None, max_length=255)
    workspace_id: int | None = None
    is_active: bool = True


class AssignOrganizationLicenseRequest(BaseModel):
    workspace_id: int


def _normalize_role(value: str) -> str:
    return (value or "").strip().upper()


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
    _: LocalAuthUser = Depends(_master_admin_only),
    db: Session = Depends(get_db),
) -> dict:
    items = db.query(WorkspaceLicense).order_by(WorkspaceLicense.created_at.desc()).limit(100).all()
    return {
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

    items = query.order_by(GlobalUser.created_at.desc()).limit(200).all()
    return {
        "items": [
            {
                "id": item.id,
                "username": item.username,
                "email": item.email,
                "full_name": item.full_name,
                "role": item.role,
                "is_active": item.is_active,
                "created_at": item.created_at,
            }
            for item in items
        ]
    }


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


@router.get("/organizations")
def list_organizations(
    _: LocalAuthUser = Depends(_master_admin_only),
    db: Session = Depends(get_db),
) -> dict:
    items = db.query(Company).order_by(Company.id.desc()).limit(200).all()
    return {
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

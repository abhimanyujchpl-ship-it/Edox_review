from datetime import date

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.license_access import list_owned_workspaces, resolve_user_workspace
from app.core.security import LocalAuthUser, require_roles
from app.models.admin import AdminFinancialYear
from app.models.tenancy import WorkspaceLicense, WorkspaceUserAccess
from app.models.user import GlobalUser
from app.schemas.admin import (
    AdminLicenseAccessAssignRequest,
    AdminLicenseAccessSnapshotOut,
    AdminLicenseOut,
    AdminUserLicenseAccessOut,
    FinancialYearCreate,
    FinancialYearOut,
)

router = APIRouter(prefix="/api/admin", tags=["Admin"])


def _build_fy_year(start_date: date, end_date: date) -> str:
    return f"FY {start_date.year}-{end_date.year}"


def _owned_license_ids(db: Session, current_user: LocalAuthUser) -> list[int]:
    owned = list_owned_workspaces(db, username=current_user.username, email=current_user.email)
    return [row.id for row in owned]


@router.get("/financial-years", response_model=list[FinancialYearOut])
def list_financial_years(
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(require_roles("admin")),
) -> list[FinancialYearOut]:
    workspace = resolve_user_workspace(db, current_user.id, request)
    rows = (
        db.query(AdminFinancialYear)
        .filter(AdminFinancialYear.workspace_id == workspace.id)
        .order_by(AdminFinancialYear.start_date.desc(), AdminFinancialYear.id.desc())
        .all()
    )
    return [FinancialYearOut.model_validate(row) for row in rows]


@router.post("/financial-years", response_model=FinancialYearOut, status_code=status.HTTP_201_CREATED)
def create_financial_year(
    payload: FinancialYearCreate,
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(require_roles("admin")),
) -> FinancialYearOut:
    workspace = resolve_user_workspace(db, current_user.id, request)
    name = (payload.name or "").strip()
    if not name:
        raise HTTPException(status_code=400, detail="Name is required.")
    if payload.end_date < payload.start_date:
        raise HTTPException(status_code=400, detail="To date must be on or after From date.")

    fy_year = _build_fy_year(payload.start_date, payload.end_date)
    duplicate = (
        db.query(AdminFinancialYear)
        .filter(AdminFinancialYear.workspace_id == workspace.id)
        .filter(func.lower(AdminFinancialYear.fy_year) == fy_year.lower())
        .first()
    )
    if duplicate:
        raise HTTPException(status_code=400, detail=f"{fy_year} already exists.")

    row = AdminFinancialYear(
        workspace_id=workspace.id,
        name=name,
        fy_year=fy_year,
        start_date=payload.start_date,
        end_date=payload.end_date,
        is_active=True,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return FinancialYearOut.model_validate(row)


@router.delete("/financial-years/{financial_year_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_financial_year(
    financial_year_id: int,
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(require_roles("admin")),
) -> None:
    workspace = resolve_user_workspace(db, current_user.id, request)
    row = (
        db.query(AdminFinancialYear)
        .filter(AdminFinancialYear.id == financial_year_id)
        .filter(AdminFinancialYear.workspace_id == workspace.id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Financial year not found.")
    db.delete(row)
    db.commit()


@router.get("/license-access", response_model=AdminLicenseAccessSnapshotOut)
def list_license_access(
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(require_roles("admin")),
) -> AdminLicenseAccessSnapshotOut:
    owned_license_ids = _owned_license_ids(db, current_user)
    if not owned_license_ids:
        raise HTTPException(status_code=403, detail="Only license owner can manage license access.")
    licenses = (
        db.query(WorkspaceLicense)
        .filter(WorkspaceLicense.id.in_(owned_license_ids))
        .order_by(func.lower(WorkspaceLicense.license_name).asc(), WorkspaceLicense.id.asc())
        .all()
    )

    access_rows = (
        db.query(WorkspaceUserAccess.user_id, WorkspaceUserAccess.workspace_id)
        .filter(WorkspaceUserAccess.is_active.is_(True))
        .filter(WorkspaceUserAccess.workspace_id.in_(owned_license_ids))
        .all()
    )

    license_to_users: dict[int, set[int]] = {}
    user_to_licenses: dict[int, set[int]] = {}
    for user_id, workspace_id in access_rows:
        license_to_users.setdefault(workspace_id, set()).add(user_id)
        user_to_licenses.setdefault(user_id, set()).add(workspace_id)

    assigned_user_ids = sorted(user_to_licenses.keys())
    users = []
    if assigned_user_ids:
        users = (
            db.query(GlobalUser)
            .filter(GlobalUser.id.in_(assigned_user_ids))
            .order_by(func.lower(GlobalUser.full_name).asc(), func.lower(GlobalUser.username).asc())
            .all()
        )

    license_out = [
        AdminLicenseOut(
            id=row.id,
            license_name=row.license_name,
            owner_username=row.owner_username,
            is_active=bool(row.is_active),
            user_count=len(license_to_users.get(row.id, set())),
        )
        for row in licenses
    ]

    user_out = [
        AdminUserLicenseAccessOut(
            id=row.id,
            username=row.username,
            email=row.email,
            full_name=row.full_name,
            phone=row.phone,
            role=row.role,
            is_active=bool(row.is_active),
            assigned_license_ids=sorted(user_to_licenses.get(row.id, set())),
        )
        for row in users
    ]

    return AdminLicenseAccessSnapshotOut(licenses=license_out, users=user_out)


@router.post("/license-access/assign")
def assign_license_access(
    payload: AdminLicenseAccessAssignRequest,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(require_roles("admin")),
) -> dict:
    owned_license_ids = _owned_license_ids(db, current_user)
    if payload.license_id not in owned_license_ids:
        raise HTTPException(status_code=403, detail="You can assign users only for your own license.")

    email = (payload.user_email or "").strip().lower()
    if not email:
        raise HTTPException(status_code=400, detail="User email is required.")

    user = db.query(GlobalUser).filter(func.lower(GlobalUser.email) == email).first()
    if not user:
        raise HTTPException(
            status_code=404,
            detail="User not found for this email. Ask user to sign up first.",
        )

    license_row = db.query(WorkspaceLicense).filter(WorkspaceLicense.id == payload.license_id).first()
    if not license_row:
        raise HTTPException(status_code=404, detail="License not found.")
    if not license_row.is_active:
        raise HTTPException(status_code=400, detail="Cannot assign access to an inactive license.")

    access = (
        db.query(WorkspaceUserAccess)
        .filter(WorkspaceUserAccess.user_id == user.id)
        .filter(WorkspaceUserAccess.workspace_id == payload.license_id)
        .first()
    )
    if access:
        access.is_active = True
    else:
        db.add(
            WorkspaceUserAccess(
                user_id=user.id,
                workspace_id=payload.license_id,
                is_active=True,
            )
        )
    db.commit()
    return {"detail": "License access assigned."}


@router.delete("/license-access/{license_id}/users/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_license_access(
    license_id: int,
    user_id: int,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(require_roles("admin")),
) -> None:
    owned_license_ids = _owned_license_ids(db, current_user)
    if license_id not in owned_license_ids:
        raise HTTPException(status_code=403, detail="You can remove users only from your own license.")

    access = (
        db.query(WorkspaceUserAccess)
        .filter(WorkspaceUserAccess.user_id == user_id)
        .filter(WorkspaceUserAccess.workspace_id == license_id)
        .first()
    )
    if not access:
        raise HTTPException(status_code=404, detail="License access mapping not found.")

    if current_user.id == user_id:
        active_access_count = (
            db.query(WorkspaceUserAccess.id)
            .filter(WorkspaceUserAccess.user_id == user_id)
            .filter(WorkspaceUserAccess.is_active.is_(True))
            .count()
        )
        if active_access_count <= 1:
            raise HTTPException(
                status_code=400,
                detail="You cannot remove your own last license access.",
            )

    db.delete(access)
    db.commit()

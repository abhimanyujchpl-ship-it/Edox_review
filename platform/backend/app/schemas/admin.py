from datetime import date, datetime

from pydantic import BaseModel


class FinancialYearCreate(BaseModel):
    name: str
    start_date: date
    end_date: date


class FinancialYearOut(BaseModel):
    id: int
    workspace_id: int
    name: str
    fy_year: str
    start_date: date
    end_date: date
    is_active: bool
    created_at: datetime | None = None
    updated_at: datetime | None = None

    class Config:
        from_attributes = True


class AdminLicenseOut(BaseModel):
    id: int
    license_name: str
    owner_username: str | None = None
    is_active: bool
    user_count: int = 0


class AdminUserLicenseAccessOut(BaseModel):
    id: int
    username: str
    email: str
    full_name: str
    phone: str | None = None
    role: str
    is_active: bool
    assigned_license_ids: list[int] = []


class AdminLicenseAccessSnapshotOut(BaseModel):
    licenses: list[AdminLicenseOut]
    users: list[AdminUserLicenseAccessOut]


class AdminLicenseAccessAssignRequest(BaseModel):
    user_email: str
    license_id: int

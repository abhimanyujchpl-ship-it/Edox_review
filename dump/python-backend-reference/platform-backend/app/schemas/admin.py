from datetime import date, datetime

from pydantic import BaseModel, Field


class FinancialYearCreate(BaseModel):
    name: str
    start_date: date
    end_date: date


class FinancialYearUpdate(BaseModel):
    is_active: bool | None = None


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
    owner_included: bool = True
    max_additional_users: int = 0
    total_allowed_users: int = 0
    current_active_users: int = 0
    available_slots: int = 0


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
    role: str = "viewer"
    send_access_email: bool = True


class AdminLicenseCurrentOut(BaseModel):
    license_id: int
    workspace_id: int
    license_name: str
    plan_name: str | None = None
    status: str
    expires_at: datetime | None = None
    owner_included: bool = True
    max_additional_users: int = 0
    total_allowed_users: int = 0
    assigned_users_used: int = 0
    current_active_users: int = 0
    available_slots: int = 0
    modules: list[str] = Field(default_factory=list)
    entities: dict[str, list[str]] = Field(default_factory=dict)


class AdminAssignmentBase(BaseModel):
    email: str
    name: str | None = None
    role: str = "viewer"
    module_keys: list[str] = Field(default_factory=list)
    module_entities: dict[str, list[str]] = Field(default_factory=dict)
    group_ids: list[int] = Field(default_factory=list)
    entity_ids: list[int] = Field(default_factory=list)
    permissions: dict[str, bool] = Field(default_factory=dict)
    send_access_email: bool = True


class AdminAssignmentCreateRequest(AdminAssignmentBase):
    license_id: int | None = None
    workspace_id: int | None = None


class AdminAssignmentUpdateRequest(BaseModel):
    name: str | None = None
    role: str | None = None
    module_keys: list[str] | None = None
    module_entities: dict[str, list[str]] | None = None
    group_ids: list[int] | None = None
    entity_ids: list[int] | None = None
    permissions: dict[str, bool] | None = None
    status: str | None = None
    send_access_email: bool | None = None


class AdminAssignmentStatusRequest(BaseModel):
    status: str


class AdminAssignmentOut(BaseModel):
    id: int
    admin_user_id: int
    license_id: int
    workspace_id: int
    email: str
    name: str | None = None
    assigned_user_id: int | None = None
    status: str
    role: str
    module_keys: list[str] = Field(default_factory=list)
    module_entities: dict[str, list[str]] = Field(default_factory=dict)
    group_ids: list[int] = Field(default_factory=list)
    entity_ids: list[int] = Field(default_factory=list)
    permissions: dict[str, bool] = Field(default_factory=dict)
    license_name: str | None = None
    last_login_at: datetime | None = None
    activated_at: datetime | None = None
    created_at: datetime | None = None
    updated_at: datetime | None = None


class AdminAssignmentsListOut(BaseModel):
    current_license: AdminLicenseCurrentOut | None = None
    assignments: list[AdminAssignmentOut] = Field(default_factory=list)

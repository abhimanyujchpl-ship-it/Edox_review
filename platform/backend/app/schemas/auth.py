from datetime import datetime
from typing import Optional

from pydantic import BaseModel, Field


class AccessibleLicenseOut(BaseModel):
    id: int
    license_name: str
    owner_username: Optional[str] = None


class AuthUserOut(BaseModel):
    id: int
    username: str
    email: str
    phone: Optional[str] = None
    full_name: str
    role: str
    is_active: bool
    has_license_access: bool = False
    license_count: int = 0
    primary_license_name: Optional[str] = None
    active_license_id: Optional[int] = None
    accessible_licenses: list[AccessibleLicenseOut] = Field(default_factory=list)
    permissions: list[str] = Field(default_factory=list)
    modules: list[str] = Field(default_factory=list)
    allowed_features: list[str] = Field(default_factory=list)
    allowed_access: dict = Field(default_factory=lambda: {"modules": [], "entities": {}})
    effective_features: list[str] = Field(default_factory=list)
    effective_access: dict = Field(default_factory=lambda: {"modules": [], "entities": {}})
    license_id: Optional[int] = None
    workspace_id: Optional[int] = None
    is_business_owner: bool = False
    license_status: Optional[str] = None
    license_expiry: Optional[datetime] = None
    license_updated_at: Optional[datetime] = None
    license_permission_version: Optional[int] = None
    license_allowed_features: list[str] = Field(default_factory=list)
    license_allowed_access: dict = Field(default_factory=lambda: {"modules": [], "entities": {}})
    assignable_features: list[str] = Field(default_factory=list)
    assignable_access: dict = Field(default_factory=lambda: {"modules": [], "entities": {}})
    license_is_active: bool = False
    license_is_expired: bool = False
    license_is_read_only: bool = False
    workspace_role: str = "viewer"
    has_user_access_override: bool = False
    is_assigned_user: bool = False
    license_owner_id: Optional[int] = None
    assignment_id: Optional[int] = None
    assignment_status: Optional[str] = None
    assigned_group_ids: list[int] = Field(default_factory=list)
    assigned_entity_ids: list[int] = Field(default_factory=list)
    assignment_permissions: dict = Field(default_factory=dict)
    assignment_updated_at: Optional[datetime] = None
    permission_version: Optional[int] = None
    updated_at: Optional[datetime] = None
    owner_included: bool = True
    max_additional_users: int = 0
    total_allowed_users: int = 0
    assigned_users_used: int = 0
    current_active_users: int = 0
    available_slots: int = 0
    created_at: Optional[datetime] = None

    class Config:
        from_attributes = True


class LoginRequest(BaseModel):
    username: str
    password: str


class MasterAdminLoginRequest(BaseModel):
    email: str
    password: str


class RegisterRequest(BaseModel):
    username: str
    email: str
    full_name: str
    password: str
    phone: Optional[str] = None


class ResetPasswordRequest(BaseModel):
    email: str
    new_password: str


class LoginResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    expires_at: datetime
    user: AuthUserOut


class MessageResponse(BaseModel):
    message: str

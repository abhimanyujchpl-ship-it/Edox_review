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

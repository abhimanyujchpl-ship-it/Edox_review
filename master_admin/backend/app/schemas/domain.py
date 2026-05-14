from datetime import datetime
from typing import Any

from pydantic import BaseModel, Field, AliasChoices


class LicenseCreate(BaseModel):
    user_name: str = Field(min_length=2, max_length=255)
    user_email: str = Field(min_length=3, max_length=255)
    workspace_name: str = Field(min_length=2, max_length=255)
    initial_password: str = Field(min_length=8, max_length=128)
    max_collaborators: int = Field(ge=1, le=500)
    allowed_features: list[str] | dict[str, Any] = Field(default_factory=list)
    expires_at: datetime
    notes: str | None = None


class LicenseUpdate(BaseModel):
    status: str | None = None
    max_collaborators: int | None = Field(default=None, ge=1, le=500)
    allowed_features: list[str] | dict[str, Any] | None = None
    expires_at: datetime | None = None
    notes: str | None = None
    initial_password_changed: bool | None = None


class LicenseOut(BaseModel):
    id: int
    license_key: str
    user_id: int
    user_email: str
    user_name: str
    workspace_id: int
    workspace_name: str
    status: str
    max_collaborators: int
    allowed_features: list[str] | dict[str, Any]
    issued_at: datetime
    expires_at: datetime
    created_by: str
    updated_by: str | None
    initial_password_changed: bool
    notes: str | None
    is_active: bool


class UserCreate(BaseModel):
    username: str | None = Field(default=None, min_length=2, max_length=120)
    full_name: str | None = Field(default=None, validation_alias=AliasChoices("full_name", "name"), min_length=2, max_length=255)
    email: str = Field(min_length=3, max_length=255)
    password: str | None = Field(default=None, min_length=8, max_length=128)
    role: str = "USER"
    is_active: bool = True
    status: str | None = None
    workspace_id: int | None = Field(default=None, validation_alias=AliasChoices("workspace_id", "workspaceId"))
    license_id: int | None = Field(default=None, validation_alias=AliasChoices("license_id", "licenseId"))
    allowed_features: list[str] | dict[str, Any] = Field(default_factory=list, validation_alias=AliasChoices("allowed_features", "allowedFeatures"))


class UserUpdate(BaseModel):
    full_name: str | None = None
    email: str | None = None
    role: str | None = None
    is_active: bool | None = None


class WorkspaceCreate(BaseModel):
    workspace_name: str = Field(min_length=2, max_length=255)
    owner_user_id: int | None = None
    is_active: bool = True


class WorkspaceUpdate(BaseModel):
    workspace_name: str | None = None
    owner_user_id: int | None = None
    is_active: bool | None = None


class WorkspaceUserAssign(BaseModel):
    user_id: int
    role: str = "member"

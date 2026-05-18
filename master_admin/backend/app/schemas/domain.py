from datetime import datetime
from typing import Any

from pydantic import AliasChoices, BaseModel, Field, model_validator


def _looks_like_email(value: str | None) -> bool:
    if not value:
        return False
    text = value.strip()
    return "@" in text and "." in text.split("@")[-1]


class LicenseCreate(BaseModel):
    user_id: int | None = Field(default=None, validation_alias=AliasChoices("user_id", "userId"))
    user_name: str | None = Field(default=None, min_length=2, max_length=255, validation_alias=AliasChoices("user_name", "userName"))
    user_email: str | None = Field(default=None, min_length=3, max_length=255, validation_alias=AliasChoices("user_email", "userEmail"))
    username: str | None = Field(default=None, min_length=2, max_length=120)
    initial_password: str | None = Field(default=None, min_length=8, max_length=128, validation_alias=AliasChoices("initial_password", "initialPassword"))
    confirm_password: str | None = Field(default=None, min_length=8, max_length=128, validation_alias=AliasChoices("confirm_password", "confirmPassword"))
    workspace_id: int | None = Field(default=None, validation_alias=AliasChoices("workspace_id", "workspaceId"))
    workspace_name: str | None = Field(default=None, min_length=2, max_length=255, validation_alias=AliasChoices("workspace_name", "workspaceName"))
    max_collaborators: int = Field(ge=1, le=500, validation_alias=AliasChoices("max_collaborators", "maxCollaborators"))
    allowed_features: list[str] | dict[str, Any] = Field(default_factory=list, validation_alias=AliasChoices("allowed_features", "allowedFeatures"))
    expires_at: datetime = Field(validation_alias=AliasChoices("expires_at", "expiry_date", "expiryDate"))
    notes: str | None = None
    status: str = "active"

    @model_validator(mode="after")
    def validate_inputs(self):
        if self.user_id is None and not self.user_email:
            raise ValueError("Either user_id or user_email is required")
        if self.user_id is None and not self.initial_password:
            raise ValueError("initial_password is required when creating a new user")
        if self.user_id is None and not self.user_name:
            raise ValueError("user_name is required when creating a new user")
        if self.user_email and not _looks_like_email(self.user_email):
            raise ValueError("user_email must be a valid email address")
        if self.user_id is None and self.confirm_password and self.initial_password != self.confirm_password:
            raise ValueError("Password and confirm password must match")
        if self.workspace_id is None and not self.workspace_name:
            raise ValueError("Either workspace_id or workspace_name is required")
        return self


class LicenseUpdate(BaseModel):
    user_id: int | None = Field(default=None, validation_alias=AliasChoices("user_id", "userId"))
    workspace_id: int | None = Field(default=None, validation_alias=AliasChoices("workspace_id", "workspaceId"))
    status: str | None = None
    max_collaborators: int | None = Field(default=None, ge=1, le=500, validation_alias=AliasChoices("max_collaborators", "maxCollaborators"))
    allowed_features: list[str] | dict[str, Any] | None = Field(default=None, validation_alias=AliasChoices("allowed_features", "allowedFeatures"))
    expires_at: datetime | None = Field(default=None, validation_alias=AliasChoices("expires_at", "expiry_date", "expiryDate"))
    notes: str | None = None
    initial_password_changed: bool | None = Field(default=None, validation_alias=AliasChoices("initial_password_changed", "initialPasswordChanged"))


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
    allowed_features: list[str]
    issued_at: datetime
    expires_at: datetime
    created_by: str
    updated_by: str | None
    initial_password_changed: bool
    notes: str | None
    is_active: bool


class UserCreate(BaseModel):
    username: str | None = Field(default=None, min_length=2, max_length=120)
    full_name: str = Field(min_length=2, max_length=255, validation_alias=AliasChoices("full_name", "name"))
    email: str = Field(min_length=3, max_length=255)
    password: str = Field(min_length=8, max_length=128)
    confirm_password: str | None = Field(default=None, min_length=8, max_length=128, validation_alias=AliasChoices("confirm_password", "confirmPassword"))
    role: str = "USER"
    is_active: bool = True
    status: str | None = None
    workspace_id: int | None = Field(default=None, validation_alias=AliasChoices("workspace_id", "workspaceId"))
    license_id: int | None = Field(default=None, validation_alias=AliasChoices("license_id", "licenseId"))
    allowed_features: list[str] | dict[str, Any] = Field(default_factory=list, validation_alias=AliasChoices("allowed_features", "allowedFeatures"))

    @model_validator(mode="after")
    def validate_password_match(self):
        if not _looks_like_email(self.email):
            raise ValueError("email must be a valid email address")
        if self.confirm_password and self.password != self.confirm_password:
            raise ValueError("Password and confirm password must match")
        return self


class UserUpdate(BaseModel):
    username: str | None = Field(default=None, min_length=2, max_length=120)
    full_name: str | None = Field(default=None, min_length=2, max_length=255, validation_alias=AliasChoices("full_name", "name"))
    email: str | None = Field(default=None, min_length=3, max_length=255)
    password: str | None = Field(default=None, min_length=8, max_length=128)
    confirm_password: str | None = Field(default=None, min_length=8, max_length=128, validation_alias=AliasChoices("confirm_password", "confirmPassword"))
    role: str | None = None
    is_active: bool | None = None
    status: str | None = None
    workspace_id: int | None = Field(default=None, validation_alias=AliasChoices("workspace_id", "workspaceId"))
    license_id: int | None = Field(default=None, validation_alias=AliasChoices("license_id", "licenseId"))
    allowed_features: list[str] | dict[str, Any] | None = Field(default=None, validation_alias=AliasChoices("allowed_features", "allowedFeatures"))

    @model_validator(mode="after")
    def validate_password_match(self):
        if self.email and not _looks_like_email(self.email):
            raise ValueError("email must be a valid email address")
        if self.password and self.confirm_password and self.password != self.confirm_password:
            raise ValueError("Password and confirm password must match")
        return self


class WorkspaceCreate(BaseModel):
    workspace_name: str = Field(min_length=2, max_length=255, validation_alias=AliasChoices("workspace_name", "workspaceName"))
    owner_user_id: int | None = Field(default=None, validation_alias=AliasChoices("owner_user_id", "ownerUserId"))
    is_active: bool = True


class WorkspaceUpdate(BaseModel):
    workspace_name: str | None = Field(default=None, min_length=2, max_length=255, validation_alias=AliasChoices("workspace_name", "workspaceName"))
    owner_user_id: int | None = Field(default=None, validation_alias=AliasChoices("owner_user_id", "ownerUserId"))
    is_active: bool | None = None


class WorkspaceUserAssign(BaseModel):
    user_id: int = Field(validation_alias=AliasChoices("user_id", "userId"))
    role: str = "member"

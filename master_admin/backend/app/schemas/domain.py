from datetime import datetime
from typing import Any

from pydantic import AliasChoices, BaseModel, Field, model_validator


def _looks_like_email(value: str | None) -> bool:
    if not value:
        return False
    text = value.strip()
    return "@" in text and "." in text.split("@")[-1]


class LicenseCreate(BaseModel):
    license_name: str | None = Field(default=None, min_length=2, max_length=255, validation_alias=AliasChoices("license_name", "licenseName"))
    plan_name: str | None = Field(default=None, min_length=1, max_length=255, validation_alias=AliasChoices("plan_name", "planName"))
    plan_type: str | None = Field(default=None, min_length=1, max_length=120, validation_alias=AliasChoices("plan_type", "planType"))
    owner_role: str | None = Field(default="business_owner", validation_alias=AliasChoices("owner_role", "ownerRole"))
    user_id: int | None = Field(default=None, validation_alias=AliasChoices("user_id", "userId"))
    user_name: str | None = Field(default=None, min_length=2, max_length=255, validation_alias=AliasChoices("user_name", "userName"))
    user_email: str | None = Field(default=None, min_length=3, max_length=255, validation_alias=AliasChoices("user_email", "userEmail"))
    username: str | None = Field(default=None, min_length=2, max_length=120)
    initial_password: str | None = Field(default=None, min_length=8, max_length=128, validation_alias=AliasChoices("initial_password", "initialPassword"))
    confirm_password: str | None = Field(default=None, min_length=8, max_length=128, validation_alias=AliasChoices("confirm_password", "confirmPassword"))
    workspace_id: int | None = Field(default=None, validation_alias=AliasChoices("workspace_id", "workspaceId"))
    workspace_name: str | None = Field(default=None, min_length=2, max_length=255, validation_alias=AliasChoices("workspace_name", "workspaceName"))
    max_collaborators: int | None = Field(
        default=None,
        ge=1,
        le=500,
        validation_alias=AliasChoices(
            "max_collaborators",
            "maxCollaborators",
            "total_allowed_users",
            "totalAllowedUsers",
            "max_users",
            "maxUsers",
        ),
    )
    max_additional_users: int | None = Field(
        default=None,
        ge=0,
        le=499,
        validation_alias=AliasChoices("max_additional_users", "maxAdditionalUsers"),
    )
    owner_included: bool = Field(default=True, validation_alias=AliasChoices("owner_included", "ownerIncluded"))
    allowed_features: list[str] | dict[str, Any] = Field(default_factory=list, validation_alias=AliasChoices("allowed_features", "allowedFeatures"))
    allowed_access: dict[str, Any] | None = Field(default=None, validation_alias=AliasChoices("allowed_access", "allowedAccess"))
    start_date: datetime | None = Field(default=None, validation_alias=AliasChoices("start_date", "startDate"))
    expires_at: datetime = Field(validation_alias=AliasChoices("expires_at", "expiry_date", "expiryDate"))
    renewal_date: datetime | None = Field(default=None, validation_alias=AliasChoices("renewal_date", "renewalDate"))
    notes: str | None = None
    status: str = "active"
    send_notification_email: bool = Field(default=True, validation_alias=AliasChoices("send_notification_email", "sendNotificationEmail"))

    @model_validator(mode="after")
    def validate_inputs(self):
        if self.user_id is None and not self.user_email:
            raise ValueError("Either user_id or user_email is required")
        if self.user_email and not _looks_like_email(self.user_email):
            raise ValueError("user_email must be a valid email address")
        if self.user_id is None and self.confirm_password and self.initial_password != self.confirm_password:
            raise ValueError("Password and confirm password must match")
        if self.workspace_id is None and not self.workspace_name:
            raise ValueError("Either workspace_id or workspace_name is required")
        return self


class LicenseUpdate(BaseModel):
    license_name: str | None = Field(default=None, min_length=2, max_length=255, validation_alias=AliasChoices("license_name", "licenseName"))
    plan_name: str | None = Field(default=None, min_length=1, max_length=255, validation_alias=AliasChoices("plan_name", "planName"))
    plan_type: str | None = Field(default=None, min_length=1, max_length=120, validation_alias=AliasChoices("plan_type", "planType"))
    owner_role: str | None = Field(default=None, validation_alias=AliasChoices("owner_role", "ownerRole"))
    user_id: int | None = Field(default=None, validation_alias=AliasChoices("user_id", "userId"))
    workspace_id: int | None = Field(default=None, validation_alias=AliasChoices("workspace_id", "workspaceId"))
    status: str | None = None
    max_collaborators: int | None = Field(
        default=None,
        ge=1,
        le=500,
        validation_alias=AliasChoices(
            "max_collaborators",
            "maxCollaborators",
            "total_allowed_users",
            "totalAllowedUsers",
            "max_users",
            "maxUsers",
        ),
    )
    max_additional_users: int | None = Field(
        default=None,
        ge=0,
        le=499,
        validation_alias=AliasChoices("max_additional_users", "maxAdditionalUsers"),
    )
    owner_included: bool | None = Field(default=None, validation_alias=AliasChoices("owner_included", "ownerIncluded"))
    allowed_features: list[str] | dict[str, Any] | None = Field(default=None, validation_alias=AliasChoices("allowed_features", "allowedFeatures"))
    allowed_access: dict[str, Any] | None = Field(default=None, validation_alias=AliasChoices("allowed_access", "allowedAccess"))
    start_date: datetime | None = Field(default=None, validation_alias=AliasChoices("start_date", "startDate"))
    expires_at: datetime | None = Field(default=None, validation_alias=AliasChoices("expires_at", "expiry_date", "expiryDate"))
    renewal_date: datetime | None = Field(default=None, validation_alias=AliasChoices("renewal_date", "renewalDate"))
    notes: str | None = None
    initial_password_changed: bool | None = Field(default=None, validation_alias=AliasChoices("initial_password_changed", "initialPasswordChanged"))
    send_notification_email: bool | None = Field(default=None, validation_alias=AliasChoices("send_notification_email", "sendNotificationEmail"))


class LicenseRenew(BaseModel):
    expires_at: datetime = Field(validation_alias=AliasChoices("expires_at", "expiry_date", "expiryDate"))
    renewal_date: datetime | None = Field(default=None, validation_alias=AliasChoices("renewal_date", "renewalDate"))
    notes: str | None = None
    activate: bool = True
    send_notification_email: bool = Field(default=False, validation_alias=AliasChoices("send_notification_email", "sendNotificationEmail"))


class LicenseOut(BaseModel):
    id: int
    license_key: str
    user_id: int
    user_email: str
    user_name: str
    owner_role: str = "business_owner"
    workspace_id: int
    workspace_name: str
    license_name: str | None = None
    plan_name: str | None = None
    plan_type: str | None = None
    status: str
    max_collaborators: int
    max_users: int
    owner_included: bool = True
    max_additional_users: int = 0
    total_allowed_users: int = 0
    active_user_count: int
    current_active_users: int = 0
    available_slots: int = 0
    allowed_features: list[str]
    allowed_access: dict[str, Any] = Field(default_factory=dict)
    issued_at: datetime
    start_date: datetime | None = None
    expires_at: datetime
    renewal_date: datetime | None = None
    permission_version: int = 1
    created_by: str
    updated_by: str | None
    initial_password_changed: bool
    notes: str | None
    is_active: bool
    access_mapping_status: dict[str, Any] = Field(default_factory=dict)
    created_at: datetime | None = None
    updated_at: datetime | None = None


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
    allowed_access: dict[str, Any] | None = Field(default=None, validation_alias=AliasChoices("allowed_access", "allowedAccess"))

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
    allowed_access: dict[str, Any] | None = Field(default=None, validation_alias=AliasChoices("allowed_access", "allowedAccess"))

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
    linked_license_id: int | None = Field(default=None, validation_alias=AliasChoices("linked_license_id", "linkedLicenseId", "license_id", "licenseId"))
    notes: str | None = None
    is_active: bool = True


class WorkspaceUpdate(BaseModel):
    workspace_name: str | None = Field(default=None, min_length=2, max_length=255, validation_alias=AliasChoices("workspace_name", "workspaceName"))
    owner_user_id: int | None = Field(default=None, validation_alias=AliasChoices("owner_user_id", "ownerUserId"))
    linked_license_id: int | None = Field(default=None, validation_alias=AliasChoices("linked_license_id", "linkedLicenseId", "license_id", "licenseId"))
    notes: str | None = None
    is_active: bool | None = None


class WorkspaceUserAssign(BaseModel):
    user_id: int = Field(validation_alias=AliasChoices("user_id", "userId"))
    role: str = "member"

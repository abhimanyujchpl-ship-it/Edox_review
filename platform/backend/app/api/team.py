from __future__ import annotations

import csv
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta, timezone
import html
import io
import mimetypes
from pathlib import Path
import re
import secrets
from typing import Any

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, UploadFile, status
from fastapi.responses import FileResponse, Response, StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import String, func, or_, text, true
from sqlalchemy.orm import Session

from app.core.auth_utils import hash_password, verify_password
from app.core.config import get_settings
from app.core.database import get_db
from app.core.license_access import resolve_user_workspace
from app.core.permissions import can_access_entity_id, evaluate_access, has_entity_access
from app.core.security import LocalAuthUser, get_current_user
from app.core.team_permissions import TeamPermissionContext, assert_team_action, can_perform_team_action
from app.models.company import Company
from app.models.system_setting import SystemSetting
from app.models.team import (
    TeamApproval,
    TeamApprovalAuditLog,
    TeamActivityLog,
    TeamAttachment,
    TeamChatThread,
    TeamChatThreadMember,
    TeamChatMessage,
    TeamChecklistAssignment,
    TeamChecklistHoliday,
    TeamChecklistItem,
    TeamChecklistOccurrence,
    TeamClient,
    TeamNotification,
    TeamProject,
    TeamProjectClient,
    TeamProjectMember,
    TeamProjectSetting,
    TeamRecurringException,
    TeamRecurringSeries,
    TeamSavedView,
    TeamShareLink,
    TeamTask,
    TeamTaskCollaborator,
    TeamTaskProjectLink,
)
from app.models.tenancy import WorkspaceLicense, WorkspaceUserAccess
from app.models.user import GlobalUser, ROLE_MASTER_ADMIN
from app.services.team_automation import TEAM_AUTOMATION_JOBS, run_all_team_automation_jobs, run_team_automation_job
from app.services.team_codes import generate_team_client_code, generate_team_project_code, generate_team_task_code

router = APIRouter(prefix="/api/team", tags=["TEAM"])
public_router = APIRouter(prefix="/public/team", tags=["TEAM Public"])

MODULE_KEY = "team"
SETTINGS_KEY = "team.settings"
NOTIFICATION_PREFERENCES_KEY = "team.notifications.preferences"
CHECKLIST_SETTINGS_KEY = "team.checklist.settings"
CHECKLIST_CATEGORIES_KEY = "team.checklist.categories"
RECENT_ITEMS_LIMIT = 15
_settings = get_settings()
_configured_team_upload_dir = Path(_settings.TEAM_UPLOAD_DIR)
TEAM_UPLOAD_DIR = _configured_team_upload_dir if _configured_team_upload_dir.is_absolute() else Path(__file__).resolve().parents[2] / _configured_team_upload_dir
MAX_ATTACHMENT_FILES = _settings.TEAM_MAX_ATTACHMENT_FILES
MAX_ATTACHMENT_SIZE_BYTES = _settings.TEAM_MAX_ATTACHMENT_SIZE_BYTES
MAX_PUBLIC_SHARE_UNLOCK_FAILURES = 10
ALLOWED_ATTACHMENT_EXTENSIONS = {
    ".pdf",
    ".png",
    ".jpg",
    ".jpeg",
    ".gif",
    ".bmp",
    ".webp",
    ".xlsx",
    ".xls",
    ".doc",
    ".docx",
    ".csv",
    ".txt",
    ".zip",
}
ALLOWED_ATTACHMENT_MIME_PREFIXES = {
    "application/pdf",
    "application/msword",
    "application/vnd.ms-excel",
    "application/vnd.openxmlformats-officedocument",
    "image/",
    "text/csv",
    "text/plain",
    "application/zip",
    "application/x-zip-compressed",
}
RESTRICTED_SHARE_COLUMNS = {
    "notes",
    "description",
    "estimated_hours",
    "actual_hours",
    "assignee_email",
    "external_id",
    "client_legal_name",
    "client_gstin",
    "client_pan",
    "client_billing_address",
    "review_notes",
    "rejection_reason",
    "metadata_json",
    "attachments_json",
}
PUBLIC_SHARE_COLUMNS = {
    "task_code",
    "title",
    "project",
    "client",
    "assignee_name",
    "stage",
    "status",
    "priority",
    "due_date",
    "target_date",
    "completion_percentage",
    "category",
    "section",
    "tags",
    *RESTRICTED_SHARE_COLUMNS,
}
DEFAULT_TEAM_SETTINGS = {
    "default_landing": "dashboard",
    "notify_on_due_tasks": True,
    "approvals_required": False,
    "calendar_start_week": "monday",
}
DEFAULT_NOTIFICATION_PREFERENCES = {
    "in_app": True,
    "chat": True,
    "approvals": True,
    "tasks": True,
    "clients": True,
    "checklist": True,
    "mentions": True,
    "daily_summary": False,
    "email_digest": False,
    "quiet_hours_start": "",
    "quiet_hours_end": "",
}
DEFAULT_CHECKLIST_SETTINGS = {
    "week_starts_on": "monday",
    "show_holidays": True,
    "late_confirmation_window_hours": 24,
    "daily_reminder_time": "09:00",
    "weekly_reminder_day": "monday",
    "monthly_reminder_day": 1,
    "auto_mark_missed": True,
    "allow_late_confirmation": True,
    "default_completion_rule": "all",
    "include_secondary_assignments": True,
}
EMAIL_RE = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")
PAN_RE = re.compile(r"^[A-Z]{5}[0-9]{4}[A-Z]$")
GSTIN_RE = re.compile(r"^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$")


@dataclass
class AccessContext:
    user: LocalAuthUser
    workspace: WorkspaceLicense


class ProjectCreate(BaseModel):
    client_id: int
    name: str = Field(min_length=2, max_length=255)
    code: str | None = Field(default=None, max_length=80)
    description: str | None = None
    status: str = Field(default="planned", max_length=40)
    priority: str = Field(default="medium", max_length=40)
    start_date: date | None = None
    due_date: date | None = None
    target_date: date | None = None
    icon: str | None = None
    color: str | None = None
    attachments: list[str] = Field(default_factory=list)


class TaskCreate(BaseModel):
    client_id: int | None = None
    project_id: int | None = None
    title: str = Field(min_length=2, max_length=255)
    description: str | None = None
    assignee_id: int | None = None
    stage: str | None = Field(default=None, max_length=40)
    status: str = Field(default="todo", max_length=40)
    priority: str = Field(default="medium", max_length=40)
    start_date: date | None = None
    target_date: date | None = None
    category: str | None = None
    section: str | None = None
    estimated_hours: float | None = None
    actual_hours: float | None = None
    completion_percentage: int | None = None
    tags: list[str] = Field(default_factory=list)
    external_id: str | None = None
    notes: str | None = None
    task_type: str = Field(default="task", max_length=40)
    approval_status: str = Field(default="not_required", max_length=40)
    recurrence_rule: str | None = Field(default=None, max_length=120)
    due_date: date | None = None
    assignee_name: str | None = Field(default=None, max_length=255)
    attachments: list[str] = Field(default_factory=list)


class ChatCreate(BaseModel):
    client_id: int | None = None
    message: str = Field(min_length=1)


class SavedViewCreate(BaseModel):
    client_id: int | None = None
    feature_key: str = Field(min_length=2, max_length=80)
    name: str = Field(min_length=2, max_length=255)
    filters_json: dict[str, Any] = Field(default_factory=dict)
    sorting: dict[str, Any] = Field(default_factory=dict)
    grouping: dict[str, Any] = Field(default_factory=dict)
    columns: list[str] = Field(default_factory=list)
    is_default: bool = False


class NotificationReadPayload(BaseModel):
    is_read: bool = True


class SettingsUpdate(BaseModel):
    default_landing: str | None = Field(default=None, max_length=80)
    notify_on_due_tasks: bool | None = None
    approvals_required: bool | None = None
    calendar_start_week: str | None = Field(default=None, max_length=20)


class TeamClientCreate(BaseModel):
    company_id: int | None = None
    client_name: str = Field(min_length=2, max_length=255)
    legal_name: str | None = None
    gstin: str | None = None
    pan: str | None = None
    email: str | None = None
    phone: str | None = None
    billing_address: str | None = None
    shipping_address: str | None = None
    payment_terms: str | None = None
    client_group: str | None = None
    series_no: int | None = None
    tags: list[str] = Field(default_factory=list)
    owner_user_id: int | None = None
    status: str = Field(default="active", max_length=40)
    notes: str | None = None


class TeamClientUpdate(BaseModel):
    company_id: int | None = None
    client_name: str | None = Field(default=None, min_length=2, max_length=255)
    legal_name: str | None = None
    gstin: str | None = None
    pan: str | None = None
    email: str | None = None
    phone: str | None = None
    billing_address: str | None = None
    shipping_address: str | None = None
    payment_terms: str | None = None
    client_group: str | None = None
    series_no: int | None = None
    tags: list[str] | None = None
    owner_user_id: int | None = None
    status: str | None = Field(default=None, max_length=40)
    notes: str | None = None


class TeamClientStatusPayload(BaseModel):
    is_active: bool


class ProjectUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=255)
    description: str | None = None
    status: str | None = Field(default=None, max_length=40)
    priority: str | None = Field(default=None, max_length=40)
    start_date: date | None = None
    due_date: date | None = None
    target_date: date | None = None
    icon: str | None = None
    color: str | None = None
    attachments: list[str] | None = None


class ProjectMemberPayload(BaseModel):
    user_id: int
    role: str = Field(default="member", max_length=40)


class ProjectClientLinkPayload(BaseModel):
    team_client_id: int
    role: str | None = None
    is_primary: bool = False


class ProjectPrimaryClientPayload(BaseModel):
    team_client_id: int


class ProjectSettingsPayload(BaseModel):
    admins_can_approve: bool | None = None
    only_owner_approves: bool | None = None
    members_can_create_tasks: bool | None = None
    require_rejection_reason: bool | None = None
    allow_multi_project_links: bool | None = None
    auto_approve_owner_tasks: bool | None = None
    auto_approve_admin_tasks: bool | None = None
    approval_tagged_member_id: int | None = None
    escalation_enabled: bool | None = None
    escalation_hours: int | None = None
    reminder_interval_hours: int | None = None


class OwnershipTransferPayload(BaseModel):
    user_id: int


class TaskUpdate(BaseModel):
    project_id: int | None = None
    client_id: int | None = None
    title: str | None = Field(default=None, min_length=2, max_length=255)
    description: str | None = None
    assignee_id: int | None = None
    assignee_name: str | None = None
    stage: str | None = Field(default=None, max_length=40)
    status: str | None = Field(default=None, max_length=40)
    priority: str | None = Field(default=None, max_length=40)
    due_date: date | None = None
    target_date: date | None = None
    start_date: date | None = None
    category: str | None = None
    section: str | None = None
    estimated_hours: float | None = None
    actual_hours: float | None = None
    completion_percentage: int | None = None
    tags: list[str] | None = None
    external_id: str | None = None
    notes: str | None = None
    task_type: str | None = Field(default=None, max_length=40)
    approval_status: str | None = Field(default=None, max_length=40)
    recurrence_rule: str | None = None
    attachments: list[str] | None = None


class TaskBulkUpdatePayload(BaseModel):
    task_ids: list[int] = Field(min_length=1)
    status: str | None = None
    stage: str | None = None
    priority: str | None = None
    assignee_id: int | None = None
    due_date: date | None = None
    target_date: date | None = None
    project_id: int | None = None
    archive: bool | None = None
    delete_soft: bool | None = None


class TaskCollaboratorPayload(BaseModel):
    user_id: int


class TaskProjectLinkPayload(BaseModel):
    project_id: int


class TaskReschedulePayload(BaseModel):
    due_date: date | None = None
    target_date: date | None = None
    start_date: date | None = None


class ApprovalCreatePayload(BaseModel):
    task_id: int
    approver_id: int
    approval_type: str | None = None
    reason: str | None = None


class ApprovalDecisionPayload(BaseModel):
    review_notes: str | None = None
    rejection_reason: str | None = None


class ApprovalCommentPayload(BaseModel):
    comment: str = Field(min_length=1)


class ProjectApproverPayload(BaseModel):
    user_id: int
    role: str = Field(default="admin", max_length=40)
    priority: int | None = None
    can_approve: bool = True
    can_reject: bool = True


class ChecklistItemPayload(BaseModel):
    client_id: int | None = None
    title: str = Field(min_length=2, max_length=255)
    description: str | None = None
    category: str | None = None
    frequency: str = Field(default="monthly", max_length=40)
    effective_from: date | None = None
    effective_to: date | None = None
    completion_rule: str = Field(default="all", max_length=40)
    remarks_required: bool = False
    schedule_options: dict[str, Any] = Field(default_factory=dict)
    custom_fields: dict[str, Any] = Field(default_factory=dict)
    status: str = Field(default="active", max_length=40)


class ChecklistItemUpdate(BaseModel):
    client_id: int | None = None
    title: str | None = Field(default=None, min_length=2, max_length=255)
    description: str | None = None
    category: str | None = None
    frequency: str | None = Field(default=None, max_length=40)
    effective_from: date | None = None
    effective_to: date | None = None
    completion_rule: str | None = Field(default=None, max_length=40)
    remarks_required: bool | None = None
    schedule_options: dict[str, Any] | None = None
    custom_fields: dict[str, Any] | None = None
    status: str | None = Field(default=None, max_length=40)


class ChecklistAssignmentPayload(BaseModel):
    user_id: int
    assignment_role: str = Field(default="primary", max_length=40)
    assigned_from: date | None = None
    assigned_to: date | None = None


class ChecklistConfirmPayload(BaseModel):
    remarks: str | None = None
    custom_field_values: dict[str, Any] = Field(default_factory=dict)


class ChecklistLateConfirmPayload(ChecklistConfirmPayload):
    late_confirm_reason: str = Field(min_length=1)
    user_id: int | None = None


class ChecklistHolidayPayload(BaseModel):
    client_id: int | None = None
    holiday_date: date
    holiday_name: str = Field(min_length=2, max_length=255)
    description: str | None = None
    is_weekend_exemption: bool = False


class ChecklistCategoryPayload(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    color: str | None = None
    icon: str | None = None
    display_order: int | None = None
    status: str = Field(default="active", max_length=40)


class ChecklistSettingsPayload(BaseModel):
    week_starts_on: str | None = None
    show_holidays: bool | None = None
    late_confirmation_window_hours: int | None = None
    daily_reminder_time: str | None = None
    weekly_reminder_day: str | None = None
    monthly_reminder_day: int | None = None
    auto_mark_missed: bool | None = None
    allow_late_confirmation: bool | None = None
    default_completion_rule: str | None = None
    include_secondary_assignments: bool | None = None


class RecurringSeriesPayload(BaseModel):
    project_id: int | None = None
    client_id: int | None = None
    title: str = Field(min_length=2, max_length=255)
    description: str | None = None
    recurrence_rule: dict[str, Any] = Field(default_factory=dict)
    start_date: date | None = None
    end_date: date | None = None
    timezone: str | None = None
    assignment_strategy: str = Field(default="fixed", max_length=40)
    default_assignee_id: int | None = None
    rotation_members: list[int] = Field(default_factory=list)
    task_template: dict[str, Any] = Field(default_factory=dict)
    status: str = Field(default="active", max_length=40)


class RecurringSeriesUpdate(BaseModel):
    project_id: int | None = None
    client_id: int | None = None
    title: str | None = Field(default=None, min_length=2, max_length=255)
    description: str | None = None
    recurrence_rule: dict[str, Any] | None = None
    start_date: date | None = None
    end_date: date | None = None
    timezone: str | None = None
    assignment_strategy: str | None = None
    default_assignee_id: int | None = None
    rotation_members: list[int] | None = None
    task_template: dict[str, Any] | None = None
    status: str | None = None


class RecurringGeneratePayload(BaseModel):
    until_date: date | None = None
    occurrence_count: int = Field(default=10, ge=1, le=50)


class RecurringExceptionPayload(BaseModel):
    original_date: date
    exception_type: str = Field(pattern="^(skip|move)$")
    new_date: date | None = None
    reason: str | None = None


class ChatThreadCreatePayload(BaseModel):
    target_user_id: int | None = None
    member_id: int | None = None
    member_ids: list[int] = Field(default_factory=list)
    user_ids: list[int] = Field(default_factory=list)
    client_id: int | None = None
    name: str | None = None


class ChatGroupUpdatePayload(BaseModel):
    name: str = Field(min_length=2, max_length=255)


class ChatMemberPayload(BaseModel):
    user_id: int
    role: str = Field(default="member", max_length=40)


class ChatMessagePayload(BaseModel):
    thread_id: int
    message: str = Field(min_length=1)
    mentions: list[int] = Field(default_factory=list)


class ChatReadPayload(BaseModel):
    thread_id: int
    last_read_message_id: int | None = None


class ShareLinkAdvancedCreate(BaseModel):
    client_id: int | None = None
    feature_key: str = Field(min_length=2, max_length=80)
    label: str = Field(min_length=2, max_length=255)
    target_path: str = Field(min_length=1, max_length=255)
    task_ids: list[int] = Field(default_factory=list)
    allowed_columns: list[str] = Field(default_factory=list)
    protection: str = Field(default="open", max_length=40)
    password: str | None = None
    expires_at: datetime | None = None


class ShareLinkExpiryPayload(BaseModel):
    expires_at: datetime


class ShareLinkUnlockPayload(BaseModel):
    password: str = Field(min_length=1)


class ShareLinkTasksPayload(BaseModel):
    password: str | None = None


class SavedViewUpdate(BaseModel):
    feature_key: str | None = None
    name: str | None = None
    filters_json: dict[str, Any] | None = None
    sorting: dict[str, Any] | None = None
    grouping: dict[str, Any] | None = None
    columns: list[str] | None = None


class SavedViewDefaultPayload(BaseModel):
    is_default: bool = True


class NotificationPreferencesPayload(BaseModel):
    in_app: bool | None = None
    chat: bool | None = None
    approvals: bool | None = None
    tasks: bool | None = None
    clients: bool | None = None
    checklist: bool | None = None
    mentions: bool | None = None
    daily_summary: bool | None = None
    email_digest: bool | None = None
    quiet_hours_start: str | None = None
    quiet_hours_end: str | None = None


class TeamAutomationRunPayload(BaseModel):
    job: str = Field(default="all", max_length=120)


def _clean(value: Any) -> str:
    return str(value or "").strip()


def _clean_list(values: list[str] | None) -> list[str]:
    cleaned: list[str] = []
    seen: set[str] = set()
    for value in values or []:
        item = _clean(value)
        if not item or item in seen:
            continue
        seen.add(item)
        cleaned.append(item)
    return cleaned


def _clean_email(value: str | None) -> str | None:
    email = _clean(value).lower()
    if not email:
        return None
    if not EMAIL_RE.match(email):
        raise HTTPException(status_code=422, detail="Email format is invalid.")
    return email


def _clean_pan(value: str | None) -> str | None:
    pan = _clean(value).upper()
    if not pan:
        return None
    if not PAN_RE.match(pan):
        raise HTTPException(status_code=422, detail="PAN format is invalid.")
    return pan


def _clean_gstin(value: str | None) -> str | None:
    gstin = _clean(value).upper()
    if not gstin:
        return None
    if not GSTIN_RE.match(gstin):
        raise HTTPException(status_code=422, detail="GSTIN format is invalid.")
    return gstin


def _feature_key(value: str) -> str:
    return _clean(value).lower().replace("-", "_").replace(" ", "_")


def _task_stage_from_status(status: str) -> str:
    normalized = _feature_key(status)
    if normalized in {"done", "approved", "closed"}:
        return "completed"
    if normalized in {"in_progress", "pending_approval", "rejected", "blocked"}:
        return "in_process"
    if normalized in {"on_hold"}:
        return "on_hold"
    return "planned"


def _now_utc() -> datetime:
    return datetime.now(timezone.utc)


def _is_admin_like(user: LocalAuthUser) -> bool:
    workspace_role = _feature_key(getattr(user, "workspace_role", ""))
    return (user.role or "").strip().upper() == ROLE_MASTER_ADMIN or workspace_role in {"owner", "admin"}


def _is_workspace_owner(user: LocalAuthUser) -> bool:
    return (user.role or "").strip().upper() == ROLE_MASTER_ADMIN or _feature_key(getattr(user, "workspace_role", "")) == "owner"


def _is_workspace_admin(user: LocalAuthUser) -> bool:
    return (user.role or "").strip().upper() == ROLE_MASTER_ADMIN or _feature_key(getattr(user, "workspace_role", "")) in {"owner", "admin"}


def _safe_list(value: Any) -> list[Any]:
    return value if isinstance(value, list) else []


def _safe_dict(value: Any) -> dict[str, Any]:
    return value if isinstance(value, dict) else {}


def _pagination(page: int, page_size: int, *, max_page_size: int = 200) -> tuple[int, int]:
    safe_page = max(1, int(page or 1))
    safe_page_size = min(max(1, int(page_size or 100)), max_page_size)
    return safe_page, safe_page_size


def _paginate_query(query: Any, page: int, page_size: int, *, max_page_size: int = 200) -> tuple[list[Any], dict[str, int]]:
    safe_page, safe_page_size = _pagination(page, page_size, max_page_size=max_page_size)
    total = query.count()
    rows = query.limit(safe_page_size).offset((safe_page - 1) * safe_page_size).all()
    return rows, {"page": safe_page, "page_size": safe_page_size, "total": total}


def _paginate_rows(rows: list[Any], page: int, page_size: int, *, max_page_size: int = 200) -> tuple[list[Any], dict[str, int]]:
    safe_page, safe_page_size = _pagination(page, page_size, max_page_size=max_page_size)
    total = len(rows)
    start = (safe_page - 1) * safe_page_size
    return rows[start : start + safe_page_size], {"page": safe_page, "page_size": safe_page_size, "total": total}


def _safe_public_value(value: Any) -> Any:
    if isinstance(value, str):
        return html.escape(value, quote=False)
    return value


def _workspace_user_ids(db: Session, workspace_id: int) -> list[int]:
    return [
        int(row.user_id)
        for row in db.query(WorkspaceUserAccess.user_id)
        .filter(WorkspaceUserAccess.workspace_id == workspace_id)
        .filter(WorkspaceUserAccess.is_active.is_(True))
        .all()
        if row.user_id is not None
    ]


def _sanitize_original_filename(filename: str | None, fallback: str) -> str:
    cleaned = Path(filename or "").name.strip().replace("\x00", "")
    cleaned = re.sub(r"[^A-Za-z0-9._()\\[\\] -]", "_", cleaned)
    return cleaned[:180] or fallback


def _attachment_mime_allowed(filename: str, content_type: str | None) -> bool:
    guessed_type = mimetypes.guess_type(filename)[0] or ""
    submitted_type = _clean(content_type).lower()
    candidates = [value.lower() for value in {guessed_type, submitted_type} if value]
    if not candidates:
        return True
    return all(any(candidate == allowed or candidate.startswith(allowed) for allowed in ALLOWED_ATTACHMENT_MIME_PREFIXES) for candidate in candidates)


def _safe_attachment_path(file_path: str | None) -> Path:
    base = TEAM_UPLOAD_DIR.resolve()
    candidate = Path(file_path or "").resolve()
    try:
        candidate.relative_to(base)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail="Attachment file not found.") from exc
    return candidate


def _share_link_created_by_user(row: TeamShareLink, user: LocalAuthUser) -> bool:
    created_by = _clean(row.created_by)
    if not created_by:
        return False
    identifiers = {
        str(user.id),
        _clean(getattr(user, "email", "")),
        _clean(getattr(user, "username", "")),
        _clean(getattr(user, "full_name", "")),
    }
    return created_by in {item for item in identifiers if item}


def _assert_share_link_owner_or_admin(ctx: AccessContext, row: TeamShareLink, action_key: str, detail: str) -> bool:
    is_owner = _share_link_created_by_user(row, ctx.user)
    assert_team_action(
        ctx.user,
        action_key if is_owner else "share_links.revoke_all",
        TeamPermissionContext(is_own_record=is_owner),
        detail=detail,
    )
    return is_owner


def _resolve_public_share_link(db: Session, slug: str) -> TeamShareLink:
    row = db.query(TeamShareLink).filter(TeamShareLink.slug == _clean(slug)).first()
    if not row or row.status != "active" or row.revoked_at is not None:
        raise HTTPException(status_code=404, detail="Share link not found.")
    if row.expires_at and (row.expires_at if row.expires_at.tzinfo else row.expires_at.replace(tzinfo=timezone.utc)) <= _now_utc():
        raise HTTPException(status_code=410, detail="Share link has expired.")
    return row


def _public_share_task_rows(db: Session, row: TeamShareLink, password: str | None = None) -> list[dict[str, Any]]:
    if row.protection == "password":
        if not password or not row.password_hash or not verify_password(password, row.password_hash):
            raise HTTPException(status_code=403, detail="Password required.")
    row.view_count = int(row.view_count or 0) + 1
    row.last_accessed_at = _now_utc()
    db.add(row)
    db.commit()
    allowed_columns = _sanitize_columns(
        [str(item) for item in _safe_list(row.allowed_columns)],
        can_view_restricted=any(str(item) in RESTRICTED_SHARE_COLUMNS for item in _safe_list(row.allowed_columns)),
    ) or ["task_code", "title", "status", "priority", "due_date"]
    tasks = (
        db.query(TeamTask)
        .filter(TeamTask.workspace_id == row.workspace_id)
        .filter(TeamTask.id.in_(_safe_list(row.task_ids) or [-1]))
        .filter(TeamTask.deleted_at.is_(None))
        .all()
    )
    project_names = _project_name_map(db, row.workspace_id)
    clients = {item.id: item for item in db.query(Company).filter(Company.workspace_id == row.workspace_id).all()}
    task_assignee_ids = [int(task.assignee_id) for task in tasks if task.assignee_id]
    users = {item.id: item for item in db.query(GlobalUser).filter(GlobalUser.id.in_(task_assignee_ids or [-1])).all()}
    output: list[dict[str, Any]] = []
    for task in tasks:
        assignee = users.get(task.assignee_id or -1)
        client = clients.get(task.client_id or -1)
        raw = {
            "task_code": task.task_code,
            "title": task.title,
            "project": project_names.get(task.project_id or -1),
            "client": client.display_name if client else None,
            "status": task.status,
            "stage": task.stage,
            "priority": task.priority,
            "due_date": task.due_date.isoformat() if task.due_date else None,
            "target_date": task.target_date.isoformat() if task.target_date else None,
            "assignee_name": task.assignee_name,
            "completion_percentage": task.completion_percentage,
            "category": task.category,
            "section": task.section,
            "tags": ", ".join(_safe_list(task.tags)),
            "description": task.description,
            "notes": task.notes,
            "estimated_hours": task.estimated_hours,
            "actual_hours": task.actual_hours,
            "assignee_email": assignee.email if assignee else None,
            "external_id": task.external_id,
            "client_legal_name": getattr(client, "legal_name", None) if client else None,
            "client_gstin": getattr(client, "gstin", None) if client else None,
            "client_pan": getattr(client, "pan", None) if client else None,
            "client_billing_address": getattr(client, "billing_address", None) if client else None,
        }
        output.append({key: _safe_public_value(raw.get(key)) for key in allowed_columns if key in raw})
    return output


def _team_setting(db: Session, workspace_id: int, key: str, default: dict[str, Any]) -> dict[str, Any]:
    row = (
        db.query(SystemSetting)
        .filter(SystemSetting.workspace_id == workspace_id)
        .filter(SystemSetting.key == key)
        .first()
    )
    payload = row.value_json if row and isinstance(row.value_json, dict) else {}
    merged = dict(default)
    merged.update(payload or {})
    return merged


def _set_team_setting(db: Session, workspace_id: int, key: str, values: dict[str, Any], default: dict[str, Any]) -> dict[str, Any]:
    current = _team_setting(db, workspace_id, key, default)
    current.update(values)
    row = (
        db.query(SystemSetting)
        .filter(SystemSetting.workspace_id == workspace_id)
        .filter(SystemSetting.key == key)
        .first()
    )
    if row is None:
        row = SystemSetting(workspace_id=workspace_id, key=key, value_json=current)
    else:
        row.value_json = current
    db.add(row)
    db.flush()
    return current


def _require_access(entity: str, action: str):
    def _dependency(
        request: Request,
        db: Session = Depends(get_db),
        user: LocalAuthUser = Depends(get_current_user),
    ) -> AccessContext:
        workspace = resolve_user_workspace(db=db, user_id=user.id, request=request)
        evaluate_access(user, MODULE_KEY, action, entity=entity)
        if not has_entity_access(user, MODULE_KEY, entity):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Access denied for {MODULE_KEY} > {entity}",
            )
        assert_team_action(user, f"{entity}.{action}")
        return AccessContext(user=user, workspace=workspace)

    return _dependency


def _require_module_access(action: str):
    def _dependency(
        request: Request,
        db: Session = Depends(get_db),
        user: LocalAuthUser = Depends(get_current_user),
    ) -> AccessContext:
        workspace = resolve_user_workspace(db=db, user_id=user.id, request=request)
        evaluate_access(user, MODULE_KEY, action)
        return AccessContext(user=user, workspace=workspace)

    return _dependency


def _team_clients(db: Session, ctx: AccessContext) -> list[Company]:
    rows = (
        db.query(Company)
        .filter(Company.workspace_id == ctx.workspace.id)
        .filter(Company.is_active.is_(True))
        .order_by(func.lower(func.coalesce(Company.display_name, Company.tally_company_name)).asc(), Company.id.asc())
        .all()
    )
    return [row for row in rows if can_access_entity_id(ctx.user, row.id)]


def _visible_team_clients(db: Session, ctx: AccessContext) -> list[TeamClient]:
    rows = (
        db.query(TeamClient)
        .filter(TeamClient.workspace_id == ctx.workspace.id)
        .filter(TeamClient.deleted_at.is_(None))
        .order_by(func.lower(func.coalesce(TeamClient.client_name, "")).asc(), TeamClient.id.asc())
        .all()
    )
    visible: list[TeamClient] = []
    for row in rows:
        if row.company_id and not can_access_entity_id(ctx.user, row.company_id):
            continue
        visible.append(row)
    return visible


def _resolve_client(
    db: Session,
    ctx: AccessContext,
    client_id: int | None,
    *,
    required: bool = False,
) -> Company | None:
    if client_id is None:
        if required:
            raise HTTPException(status_code=422, detail="client_id is required.")
        return None
    company = (
        db.query(Company)
        .filter(Company.workspace_id == ctx.workspace.id)
        .filter(Company.id == int(client_id))
        .filter(Company.is_active.is_(True))
        .first()
    )
    if not company or not can_access_entity_id(ctx.user, company.id):
        raise HTTPException(status_code=404, detail="Client not found.")
    return company


def _resolve_user(db: Session, user_id: int, ctx: AccessContext | None = None) -> GlobalUser:
    row = db.query(GlobalUser).filter(GlobalUser.id == int(user_id)).first()
    if not row or not row.is_active:
        raise HTTPException(status_code=404, detail="User not found.")
    if ctx is not None:
        membership = (
            db.query(WorkspaceUserAccess.id)
            .filter(WorkspaceUserAccess.workspace_id == ctx.workspace.id)
            .filter(WorkspaceUserAccess.user_id == row.id)
            .filter(WorkspaceUserAccess.is_active.is_(True))
            .first()
        )
        if not membership:
            raise HTTPException(status_code=404, detail="User not found.")
    return row


def _resolve_team_client(db: Session, ctx: AccessContext, team_client_id: int) -> TeamClient:
    row = (
        db.query(TeamClient)
        .filter(TeamClient.workspace_id == ctx.workspace.id)
        .filter(TeamClient.id == int(team_client_id))
        .filter(TeamClient.deleted_at.is_(None))
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="TEAM client not found.")
    if row.company_id and not can_access_entity_id(ctx.user, row.company_id):
        raise HTTPException(status_code=404, detail="TEAM client not found.")
    return row


def _resolve_team_client_filter(db: Session, ctx: AccessContext, client_id: int | None, *, required: bool = False) -> TeamClient | None:
    if client_id is None:
        if required:
            raise HTTPException(status_code=422, detail="Client is required.")
        return None
    row = (
        db.query(TeamClient)
        .filter(TeamClient.workspace_id == ctx.workspace.id)
        .filter(TeamClient.company_id == int(client_id))
        .filter(TeamClient.deleted_at.is_(None))
        .first()
    )
    if row is None:
        row = (
            db.query(TeamClient)
            .filter(TeamClient.workspace_id == ctx.workspace.id)
            .filter(TeamClient.id == int(client_id))
            .filter(TeamClient.deleted_at.is_(None))
            .first()
        )
    if not row or (row.company_id and not can_access_entity_id(ctx.user, row.company_id)):
        raise HTTPException(status_code=404, detail="TEAM client not found.")
    return row


def _resolve_project(db: Session, ctx: AccessContext, project_id: int) -> TeamProject:
    row = (
        db.query(TeamProject)
        .filter(TeamProject.workspace_id == ctx.workspace.id)
        .filter(TeamProject.id == int(project_id))
        .filter(TeamProject.deleted_at.is_(None))
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Project not found.")
    if row.client_id and not can_access_entity_id(ctx.user, row.client_id):
        raise HTTPException(status_code=404, detail="Project not found.")
    return row


def _resolve_task(db: Session, ctx: AccessContext, task_id: int) -> TeamTask:
    try:
        normalized_task_id = int(task_id)
    except (TypeError, ValueError):
        raise HTTPException(status_code=400, detail="Invalid task id.")
    row = (
        db.query(TeamTask)
        .filter(TeamTask.workspace_id == ctx.workspace.id)
        .filter(TeamTask.id == normalized_task_id)
        .filter(TeamTask.deleted_at.is_(None))
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Task not found.")
    if row.client_id and not can_access_entity_id(ctx.user, row.client_id):
        raise HTTPException(status_code=403, detail="You do not have access to this task.")
    return row


def _resolve_approval(db: Session, ctx: AccessContext, approval_id: int) -> TeamApproval:
    row = (
        db.query(TeamApproval)
        .filter(TeamApproval.workspace_id == ctx.workspace.id)
        .filter(TeamApproval.id == int(approval_id))
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Approval not found.")
    if row.company_id and not can_access_entity_id(ctx.user, row.company_id):
        raise HTTPException(status_code=404, detail="Approval not found.")
    return row


def _resolve_checklist_item(db: Session, ctx: AccessContext, item_id: int) -> TeamChecklistItem:
    row = (
        db.query(TeamChecklistItem)
        .filter(TeamChecklistItem.workspace_id == ctx.workspace.id)
        .filter(TeamChecklistItem.id == int(item_id))
        .filter(TeamChecklistItem.deleted_at.is_(None))
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Checklist item not found.")
    if row.company_id and not can_access_entity_id(ctx.user, row.company_id):
        raise HTTPException(status_code=404, detail="Checklist item not found.")
    return row


def _resolve_checklist_occurrence(db: Session, ctx: AccessContext, occurrence_id: int) -> TeamChecklistOccurrence:
    row = (
        db.query(TeamChecklistOccurrence)
        .join(TeamChecklistItem, TeamChecklistItem.id == TeamChecklistOccurrence.checklist_item_id)
        .filter(TeamChecklistOccurrence.id == int(occurrence_id))
        .filter(TeamChecklistItem.workspace_id == ctx.workspace.id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Checklist occurrence not found.")
    item = db.query(TeamChecklistItem).filter(TeamChecklistItem.id == row.checklist_item_id).first()
    if item and item.company_id and not can_access_entity_id(ctx.user, item.company_id):
        raise HTTPException(status_code=404, detail="Checklist occurrence not found.")
    return row


def _resolve_recurring_series(db: Session, ctx: AccessContext, series_id: int) -> TeamRecurringSeries:
    row = (
        db.query(TeamRecurringSeries)
        .filter(TeamRecurringSeries.workspace_id == ctx.workspace.id)
        .filter(TeamRecurringSeries.id == int(series_id))
        .filter(TeamRecurringSeries.deleted_at.is_(None))
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Recurring series not found.")
    if row.company_id and not can_access_entity_id(ctx.user, row.company_id):
        raise HTTPException(status_code=404, detail="Recurring series not found.")
    return row


def _resolve_thread(db: Session, ctx: AccessContext, thread_id: int) -> TeamChatThread:
    row = (
        db.query(TeamChatThread)
        .filter(TeamChatThread.workspace_id == ctx.workspace.id)
        .filter(TeamChatThread.id == int(thread_id))
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Chat thread not found.")
    membership = db.query(TeamChatThreadMember).filter(TeamChatThreadMember.thread_id == row.id, TeamChatThreadMember.user_id == ctx.user.id).first()
    if not membership and not _is_workspace_admin(ctx.user):
        raise HTTPException(status_code=404, detail="Chat thread not found.")
    return row


def _unique_positive_ids(values: list[int] | None) -> list[int]:
    normalized: list[int] = []
    for value in values or []:
        try:
            user_id = int(value)
        except (TypeError, ValueError):
            continue
        if user_id > 0 and user_id not in normalized:
            normalized.append(user_id)
    return normalized


def _chat_payload_member_ids(payload: ChatThreadCreatePayload) -> list[int]:
    return _unique_positive_ids(payload.member_ids or payload.user_ids)


def _chat_target_user_id(payload: ChatThreadCreatePayload) -> int | None:
    try:
        target_id = int(payload.target_user_id or payload.member_id or 0)
    except (TypeError, ValueError):
        target_id = 0
    if target_id > 0:
        return target_id
    fallback_ids = _unique_positive_ids(payload.user_ids)
    return fallback_ids[0] if len(fallback_ids) == 1 else None


def _resolve_share_link(db: Session, ctx: AccessContext, share_link_id: int) -> TeamShareLink:
    row = (
        db.query(TeamShareLink)
        .filter(TeamShareLink.workspace_id == ctx.workspace.id)
        .filter(TeamShareLink.id == int(share_link_id))
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Share link not found.")
    return row


def _ensure_project_settings(db: Session, project_id: int) -> TeamProjectSetting:
    row = db.query(TeamProjectSetting).filter(TeamProjectSetting.project_id == project_id).first()
    if row is None:
        row = TeamProjectSetting(project_id=project_id)
        db.add(row)
        db.flush()
    return row


def _project_members_map(db: Session, project_ids: list[int]) -> dict[int, list[TeamProjectMember]]:
    rows = (
        db.query(TeamProjectMember)
        .filter(TeamProjectMember.project_id.in_(project_ids or [-1]))
        .order_by(TeamProjectMember.project_id.asc(), TeamProjectMember.id.asc())
        .all()
    )
    grouped: dict[int, list[TeamProjectMember]] = {}
    for row in rows:
        grouped.setdefault(row.project_id, []).append(row)
    return grouped


def _project_member_role(db: Session, project_id: int, user_id: int) -> str | None:
    row = (
        db.query(TeamProjectMember)
        .filter(TeamProjectMember.project_id == project_id)
        .filter(TeamProjectMember.user_id == user_id)
        .first()
    )
    return _feature_key(row.role) if row else None


def _can_manage_project_settings(db: Session, ctx: AccessContext, project: TeamProject) -> bool:
    project_role = _project_member_role(db, project.id, ctx.user.id)
    return can_perform_team_action(
        ctx.user,
        "projects.settings.update",
        TeamPermissionContext(
            project_role=project_role,
            is_project_owner=bool(project.owner_user_id and int(project.owner_user_id) == int(ctx.user.id)),
        ),
    )


def _assert_project_settings_manage_access(db: Session, ctx: AccessContext, project: TeamProject) -> None:
    if not _can_manage_project_settings(db, ctx, project):
        raise HTTPException(
            status_code=403,
            detail="Only workspace owners/admins or project owners/admins can change project settings.",
        )


def _should_auto_approve_project_task(db: Session, ctx: AccessContext, project: TeamProject | None) -> bool:
    if project is None:
        return False
    settings = _ensure_project_settings(db, project.id)
    if project.owner_user_id and int(project.owner_user_id) == int(ctx.user.id) and settings.auto_approve_owner_tasks:
        return True
    member_role = _project_member_role(db, project.id, ctx.user.id)
    if settings.auto_approve_admin_tasks and (_is_workspace_admin(ctx.user) or member_role in {"owner", "admin"}):
        return True
    return False


def _can_decide_project_approval(db: Session, ctx: AccessContext, row: TeamApproval, project: TeamProject | None) -> bool:
    if row.approver_id and int(row.approver_id) == int(ctx.user.id):
        assigned_match = True
    else:
        assigned_match = False
    if project is None:
        return assigned_match or can_perform_team_action(ctx.user, "approvals.approve")

    settings = _ensure_project_settings(db, project.id)
    member_role = _project_member_role(db, project.id, ctx.user.id)
    is_project_owner = bool(project.owner_user_id and int(project.owner_user_id) == int(ctx.user.id))
    is_workspace_owner = _is_workspace_owner(ctx.user)
    is_workspace_admin = _is_workspace_admin(ctx.user)

    if settings.only_owner_approves:
        return is_project_owner or is_workspace_owner
    if settings.approval_tagged_member_id and int(settings.approval_tagged_member_id) == int(ctx.user.id):
        return True
    if assigned_match:
        return True
    if is_project_owner or is_workspace_owner:
        return True
    if settings.admins_can_approve and (is_workspace_admin or member_role in {"owner", "admin"}):
        return True
    return False


def _approval_status_key(value: Any) -> str:
    return _feature_key(str(value or "").replace(" ", "_").replace("-", "_"))


def _is_approval_pending_status(value: Any, *, is_escalated: bool = False) -> bool:
    status_key = _approval_status_key(value)
    return status_key in {"pending", "pending_approval", "awaiting_approval", "escalated"} or bool(is_escalated)


def _is_approval_approved_status(value: Any) -> bool:
    return _approval_status_key(value) in {"approved", "closed"}


def _is_approval_rejected_status(value: Any) -> bool:
    return _approval_status_key(value) in {"rejected", "cancelled", "canceled"}


def _approval_decision_flags(
    db: Session,
    ctx: AccessContext,
    row: TeamApproval,
    project: TeamProject | None,
    task: TeamTask | None,
) -> dict[str, bool]:
    pending = _is_approval_pending_status(row.status, is_escalated=_approval_is_escalated(row))
    has_project_permission = _can_decide_project_approval(db, ctx, row, project)
    can_decide_own_task = _can_decide_own_task(db, ctx, row, project, task)
    allowed = bool(pending and has_project_permission and can_decide_own_task)
    return {
        "is_pending": pending,
        "is_approved": _is_approval_approved_status(row.status),
        "is_rejected": _is_approval_rejected_status(row.status),
        "can_approve": allowed,
        "can_reject": allowed,
        "can_decide": allowed,
    }


def _serialize_team_client(item: TeamClient, *, company: Company | None = None, owner: GlobalUser | None = None) -> dict[str, Any]:
    return {
        "id": item.id,
        "company_id": item.company_id,
        "company_name": company.display_name if company else None,
        "display_name": item.client_name,
        "tally_company_name": item.legal_name or item.client_name,
        "client_code": item.client_code,
        "client_name": item.client_name,
        "legal_name": item.legal_name,
        "gstin": item.gstin,
        "pan": item.pan,
        "email": item.email,
        "phone": item.phone,
        "billing_address": item.billing_address,
        "shipping_address": item.shipping_address,
        "payment_terms": item.payment_terms,
        "client_group": item.client_group,
        "series_no": item.series_no,
        "tags": _safe_list(item.tags),
        "owner_user_id": item.owner_user_id,
        "owner_name": owner.full_name if owner else None,
        "status": item.status,
        "is_active": item.status == "active" and item.deleted_at is None,
        "notes": item.notes,
        "created_at": item.created_at,
        "updated_at": item.updated_at,
    }


def _serialize_project_member(item: TeamProjectMember, *, user: GlobalUser | None = None) -> dict[str, Any]:
    return {
        "id": item.id,
        "user_id": item.user_id,
        "user_name": user.full_name if user else None,
        "role": item.role,
        "created_at": item.created_at,
        "updated_at": item.updated_at,
    }


def _serialize_project_client_link(item: TeamProjectClient, *, team_client: TeamClient | None = None) -> dict[str, Any]:
    return {
        "id": item.id,
        "client_id": item.client_id,
        "client_name": team_client.client_name if team_client else None,
        "is_primary": bool(item.is_primary),
        "role": item.role,
        "created_at": item.created_at,
    }


def _serialize_approval(item: TeamApproval) -> dict[str, Any]:
    return {
        "id": item.id,
        "task_id": item.task_id,
        "project_id": item.project_id,
        "client_id": item.client_id,
        "requester_id": item.requester_id,
        "approver_id": item.approver_id,
        "approval_type": item.approval_type,
        "status": item.status,
        "reason": item.reason,
        "rejection_reason": item.rejection_reason,
        "review_notes": item.review_notes,
        "reviewed_by": item.reviewed_by,
        "reviewed_at": item.reviewed_at,
        "escalation_deadline": item.escalation_deadline,
        "created_at": item.created_at,
        "updated_at": item.updated_at,
    }


def _serialize_approval_audit(item: TeamApprovalAuditLog, *, user_names: dict[int, str]) -> dict[str, Any]:
    return {
        "id": item.id,
        "approval_id": item.approval_id,
        "action": item.action,
        "old_status": item.old_status,
        "new_status": item.new_status,
        "performed_by": item.performed_by,
        "performed_by_name": user_names.get(item.performed_by or -1),
        "comments": item.comments,
        "created_at": item.created_at,
    }


def _approval_display_maps(db: Session, ctx: AccessContext, approvals: list[TeamApproval]) -> dict[str, Any]:
    task_ids = [item.task_id for item in approvals if item.task_id]
    project_ids = [item.project_id for item in approvals if item.project_id]
    company_ids = [item.company_id for item in approvals if item.company_id]
    user_ids: list[int] = []
    for item in approvals:
        user_ids.extend([value for value in [item.requester_id, item.approver_id, item.reviewed_by] if value])
    tasks = {
        row.id: row
        for row in db.query(TeamTask).filter(TeamTask.workspace_id == ctx.workspace.id, TeamTask.id.in_(task_ids or [-1])).all()
        if not row.client_id or can_access_entity_id(ctx.user, row.client_id)
    }
    projects = {
        row.id: row
        for row in db.query(TeamProject).filter(TeamProject.workspace_id == ctx.workspace.id, TeamProject.id.in_(project_ids or [-1])).all()
        if not row.client_id or can_access_entity_id(ctx.user, row.client_id)
    }
    companies = {
        row.id: row
        for row in db.query(Company).filter(Company.workspace_id == ctx.workspace.id, Company.id.in_(company_ids or [-1])).all()
        if can_access_entity_id(ctx.user, row.id)
    }
    user_names = _user_name_map(db, user_ids)
    return {"tasks": tasks, "projects": projects, "companies": companies, "user_names": user_names}


def _approval_is_escalated(item: TeamApproval) -> bool:
    if item.status != "pending" or not item.escalation_deadline:
        return False
    deadline = item.escalation_deadline if item.escalation_deadline.tzinfo else item.escalation_deadline.replace(tzinfo=timezone.utc)
    return deadline <= _now_utc()


def _can_decide_own_task(db: Session, ctx: AccessContext, approval: TeamApproval, project: TeamProject | None, task: TeamTask | None) -> bool:
    if not task:
        return True
    if task.created_by != ctx.user.id and approval.requester_id != ctx.user.id:
        return True
    if project is None:
        return _is_workspace_owner(ctx.user)
    settings = _ensure_project_settings(db, project.id)
    member_role = _project_member_role(db, project.id, ctx.user.id)
    if project.owner_user_id == ctx.user.id and settings.auto_approve_owner_tasks:
        return True
    if settings.auto_approve_admin_tasks and (_is_workspace_admin(ctx.user) or member_role in {"owner", "admin"}):
        return True
    return False


def _serialize_approval_enriched(
    db: Session,
    ctx: AccessContext,
    item: TeamApproval,
    *,
    maps: dict[str, Any] | None = None,
    include_detail: bool = False,
) -> dict[str, Any]:
    maps = maps or _approval_display_maps(db, ctx, [item])
    tasks: dict[int, TeamTask] = maps["tasks"]
    projects: dict[int, TeamProject] = maps["projects"]
    companies: dict[int, Company] = maps["companies"]
    user_names: dict[int, str] = maps["user_names"]
    task = tasks.get(item.task_id or -1)
    project = projects.get(item.project_id or -1)
    company = companies.get(item.company_id or -1)
    settings = _ensure_project_settings(db, project.id) if project else None
    decision_flags = _approval_decision_flags(db, ctx, item, project, task)
    base = {
        **_serialize_approval(item),
        "approval_id": f"APR-{item.id}",
        "task_code": task.task_code if task else None,
        "task_name": task.title if task else None,
        "task_status": task.status if task else None,
        "task_approval_status": task.approval_status if task else None,
        "project_name": project.name if project else None,
        "client_name": (company.display_name or company.tally_company_name) if company else None,
        "requested_by_name": user_names.get(item.requester_id or -1),
        "approver_name": user_names.get(item.approver_id or -1),
        "reviewed_by_name": user_names.get(item.reviewed_by or -1),
        "is_escalated": _approval_is_escalated(item),
        "require_rejection_reason": bool(settings.require_rejection_reason) if settings else False,
        **decision_flags,
    }
    if include_detail:
        audits = (
            db.query(TeamApprovalAuditLog)
            .filter(TeamApprovalAuditLog.approval_id == item.id)
            .order_by(TeamApprovalAuditLog.created_at.desc(), TeamApprovalAuditLog.id.desc())
            .all()
        )
        audit_user_names = _user_name_map(db, [row.performed_by for row in audits if row.performed_by])
        base.update(
            {
                "task": _serialize_task(task, client_name=base["client_name"], project_name=base["project_name"]) if task else None,
                "project": _serialize_project(project, client_name=base["client_name"], task_count=0) if project else None,
                "client": {
                    "id": company.id,
                    "display_name": company.display_name,
                    "tally_company_name": company.tally_company_name,
                    "entity_code": company.entity_code,
                    "gstin": company.gstin,
                    "pan": company.pan,
                }
                if company
                else None,
                "settings": _serialize_project_settings(settings) if settings else None,
                "audit_logs": [_serialize_approval_audit(row, user_names=audit_user_names) for row in audits],
                "comments": [_serialize_approval_audit(row, user_names=audit_user_names) for row in audits if row.action == "commented"],
                "approval_history": [_serialize_approval_audit(row, user_names=audit_user_names) for row in audits if row.action != "commented"],
            }
        )
    return base


def _checklist_assignment_payloads(db: Session, item_ids: list[int]) -> dict[int, list[dict[str, Any]]]:
    rows = (
        db.query(TeamChecklistAssignment)
        .filter(TeamChecklistAssignment.checklist_item_id.in_(item_ids or [-1]))
        .order_by(TeamChecklistAssignment.assignment_role.asc(), TeamChecklistAssignment.id.asc())
        .all()
    )
    user_names = _user_name_map(db, [row.user_id for row in rows])
    grouped: dict[int, list[dict[str, Any]]] = {}
    for row in rows:
        grouped.setdefault(row.checklist_item_id, []).append(
            {
                "id": row.id,
                "checklist_item_id": row.checklist_item_id,
                "user_id": row.user_id,
                "user_name": user_names.get(row.user_id),
                "assignment_role": row.assignment_role,
                "assigned_from": row.assigned_from,
                "assigned_to": row.assigned_to,
                "created_at": row.created_at,
            }
        )
    return grouped


def _checklist_client_map(db: Session, client_ids: list[int]) -> dict[int, TeamClient]:
    return {
        row.id: row
        for row in db.query(TeamClient).filter(TeamClient.id.in_(client_ids or [-1])).all()
    }


def _serialize_checklist_item(
    item: TeamChecklistItem,
    *,
    assignments: list[dict[str, Any]] | None = None,
    client: TeamClient | None = None,
) -> dict[str, Any]:
    assignments = assignments or []
    return {
        "id": item.id,
        "client_id": item.client_id,
        "company_id": item.company_id,
        "client_name": client.client_name if client else None,
        "title": item.title,
        "description": item.description,
        "category": item.category,
        "frequency": item.frequency,
        "effective_from": item.effective_from,
        "effective_to": item.effective_to,
        "completion_rule": item.completion_rule,
        "remarks_required": bool(item.remarks_required),
        "schedule_options": _safe_dict(item.schedule_options),
        "custom_fields": _safe_dict(item.custom_fields),
        "status": item.status,
        "assignments": assignments,
        "primary_assignees": [row for row in assignments if row.get("assignment_role") == "primary"],
        "secondary_assignees": [row for row in assignments if row.get("assignment_role") == "secondary"],
        "created_at": item.created_at,
        "updated_at": item.updated_at,
    }


def _serialize_checklist_occurrence(
    item: TeamChecklistOccurrence,
    *,
    checklist_item: TeamChecklistItem | None = None,
    assignments: list[dict[str, Any]] | None = None,
    client: TeamClient | None = None,
    confirmed_by_name: str | None = None,
    can_confirm: bool | None = None,
    can_late_confirm: bool | None = None,
) -> dict[str, Any]:
    assignments = assignments or []
    return {
        "id": item.id,
        "checklist_item_id": item.checklist_item_id,
        "client_id": item.client_id,
        "company_id": checklist_item.company_id if checklist_item else None,
        "client_name": client.client_name if client else None,
        "item_title": checklist_item.title if checklist_item else None,
        "title": checklist_item.title if checklist_item else None,
        "description": checklist_item.description if checklist_item else None,
        "category": checklist_item.category if checklist_item else None,
        "frequency": checklist_item.frequency if checklist_item else None,
        "remarks_required": bool(checklist_item.remarks_required) if checklist_item else False,
        "custom_fields": _safe_dict(checklist_item.custom_fields) if checklist_item else {},
        "assignments": assignments,
        "assigned_users": assignments,
        "occurrence_date": item.occurrence_date,
        "period_start_date": item.period_start_date,
        "period_end_date": item.period_end_date,
        "status": item.status,
        "confirmed_by": item.confirmed_by,
        "confirmed_by_name": confirmed_by_name,
        "confirmed_at": item.confirmed_at,
        "remarks": item.remarks,
        "custom_field_values": _safe_dict(item.custom_field_values),
        "is_late_confirm": bool(item.is_late_confirm),
        "late_confirm_reason": item.late_confirm_reason,
        "can_confirm": bool(can_confirm),
        "can_late_confirm": bool(can_late_confirm),
        "created_at": item.created_at,
        "updated_at": item.updated_at,
    }


def _serialize_holiday(item: TeamChecklistHoliday) -> dict[str, Any]:
    return {
        "id": item.id,
        "client_id": item.client_id,
        "company_id": item.company_id,
        "holiday_date": item.holiday_date,
        "holiday_name": item.holiday_name,
        "description": item.description,
        "is_weekend_exemption": bool(item.is_weekend_exemption),
        "created_at": item.created_at,
    }


def _month_bounds(year: int, month: int) -> tuple[date, date]:
    start = date(year, month, 1)
    end = date(year + (1 if month == 12 else 0), 1 if month == 12 else month + 1, 1) - timedelta(days=1)
    return start, end


def _weekday_tokens(value: Any) -> set[int]:
    lookup = {
        "mon": 0,
        "monday": 0,
        "tue": 1,
        "tuesday": 1,
        "wed": 2,
        "wednesday": 2,
        "thu": 3,
        "thursday": 3,
        "fri": 4,
        "friday": 4,
        "sat": 5,
        "saturday": 5,
        "sun": 6,
        "sunday": 6,
    }
    raw_items = value if isinstance(value, list) else str(value or "").split(",")
    out: set[int] = set()
    for raw in raw_items:
        token = str(raw).strip().lower()
        if token.isdigit():
            number = int(token)
            out.add(number - 1 if 1 <= number <= 7 else number)
        elif token in lookup:
            out.add(lookup[token])
    return {item for item in out if 0 <= item <= 6}


def _month_days(value: Any) -> set[int]:
    raw_items = value if isinstance(value, list) else str(value or "").split(",")
    out: set[int] = set()
    for raw in raw_items:
        try:
            number = int(str(raw).strip())
        except ValueError:
            continue
        if 1 <= number <= 31:
            out.add(number)
    return out


def _iter_checklist_dates(item: TeamChecklistItem, start: date, end: date) -> list[date]:
    if not item.effective_from:
        return []
    first = max(start, item.effective_from)
    last = min(end, item.effective_to) if item.effective_to else end
    if first > last:
        return []
    frequency = _feature_key(item.frequency) or "monthly"
    options = _safe_dict(item.schedule_options)
    dates: list[date] = []
    cursor = first
    if frequency == "daily":
        while cursor <= last:
            dates.append(cursor)
            cursor += timedelta(days=1)
        return dates
    if frequency == "weekly":
        weekdays = _weekday_tokens(options.get("weekdays") or options.get("days_of_week")) or {item.effective_from.weekday()}
        while cursor <= last:
            if cursor.weekday() in weekdays:
                dates.append(cursor)
            cursor += timedelta(days=1)
        return dates
    month_cursor = date(first.year, first.month, 1)
    days = _month_days(options.get("days") or options.get("days_of_month")) or {min(item.effective_from.day, 28)}
    while month_cursor <= last:
        month_end = _month_bounds(month_cursor.year, month_cursor.month)[1]
        for day_number in sorted(days):
            if day_number <= month_end.day:
                candidate = date(month_cursor.year, month_cursor.month, day_number)
                if first <= candidate <= last:
                    dates.append(candidate)
        month_cursor = date(month_cursor.year + (1 if month_cursor.month == 12 else 0), 1 if month_cursor.month == 12 else month_cursor.month + 1, 1)
    return dates


def _checklist_is_exempt(db: Session, ctx: AccessContext, item: TeamChecklistItem, occurrence_date: date) -> bool:
    holiday = (
        db.query(TeamChecklistHoliday)
        .filter(TeamChecklistHoliday.workspace_id == ctx.workspace.id)
        .filter(or_(TeamChecklistHoliday.client_id == item.client_id, TeamChecklistHoliday.client_id.is_(None)))
        .filter(TeamChecklistHoliday.holiday_date == occurrence_date)
        .first()
    )
    if holiday:
        return True
    if occurrence_date.weekday() >= 5:
        return (
            db.query(TeamChecklistHoliday)
            .filter(TeamChecklistHoliday.workspace_id == ctx.workspace.id)
            .filter(or_(TeamChecklistHoliday.client_id == item.client_id, TeamChecklistHoliday.client_id.is_(None)))
            .filter(TeamChecklistHoliday.is_weekend_exemption.is_(True))
            .first()
            is not None
        )
    return False


def _generate_checklist_occurrences(
    db: Session,
    ctx: AccessContext,
    *,
    client_id: int | None,
    start: date,
    end: date,
) -> int:
    query = (
        db.query(TeamChecklistItem)
        .filter(TeamChecklistItem.workspace_id == ctx.workspace.id)
        .filter(TeamChecklistItem.deleted_at.is_(None))
        .filter(TeamChecklistItem.status == "active")
    )
    if client_id is not None:
        query = query.filter(TeamChecklistItem.client_id == client_id)
    items = [row for row in query.all() if not row.company_id or can_access_entity_id(ctx.user, row.company_id)]
    today = date.today()
    settings = _team_setting(db, ctx.workspace.id, CHECKLIST_SETTINGS_KEY, DEFAULT_CHECKLIST_SETTINGS)
    created = 0
    for item in items:
        dates = _iter_checklist_dates(item, start, end)
        existing = {
            row.occurrence_date
            for row in db.query(TeamChecklistOccurrence)
            .filter(TeamChecklistOccurrence.checklist_item_id == item.id)
            .filter(TeamChecklistOccurrence.occurrence_date.in_(dates or [date(1900, 1, 1)]))
            .all()
        }
        for due_date in dates:
            if due_date in existing:
                continue
            status_value = "exempt" if _checklist_is_exempt(db, ctx, item, due_date) else "pending"
            if status_value == "pending" and settings.get("auto_mark_missed") and due_date < today:
                status_value = "missed"
            db.add(
                TeamChecklistOccurrence(
                    checklist_item_id=item.id,
                    client_id=item.client_id,
                    occurrence_date=due_date,
                    period_start_date=due_date,
                    period_end_date=due_date,
                    status=status_value,
                    custom_field_values={},
                )
            )
            created += 1
    if created:
        db.flush()
    return created


def _custom_field_defs(custom_fields: Any) -> list[dict[str, Any]]:
    if isinstance(custom_fields, dict):
        candidates = custom_fields.get("fields") or custom_fields.get("items") or []
    else:
        candidates = custom_fields
    if not isinstance(candidates, list):
        return []
    return [field for field in candidates if isinstance(field, dict)]


def _validate_checklist_confirmation(item: TeamChecklistItem, payload: ChecklistConfirmPayload) -> None:
    if item.remarks_required and not _clean(payload.remarks):
        raise HTTPException(status_code=422, detail="Remarks are required for this checklist item.")
    values = _safe_dict(payload.custom_field_values)
    missing: list[str] = []
    for field in _custom_field_defs(item.custom_fields):
        if not field.get("required"):
            continue
        key = str(field.get("key") or field.get("name") or field.get("label") or "").strip()
        if key and values.get(key) in (None, "", []):
            missing.append(str(field.get("label") or key))
    if missing:
        raise HTTPException(status_code=422, detail=f"Required custom fields missing: {', '.join(missing)}")


def _checklist_assigned_to_user(db: Session, occurrence: TeamChecklistOccurrence, user_id: int, *, include_secondary: bool) -> bool:
    query = (
        db.query(TeamChecklistAssignment)
        .filter(TeamChecklistAssignment.checklist_item_id == occurrence.checklist_item_id)
        .filter(TeamChecklistAssignment.user_id == user_id)
        .filter(or_(TeamChecklistAssignment.assigned_from.is_(None), TeamChecklistAssignment.assigned_from <= occurrence.occurrence_date))
        .filter(or_(TeamChecklistAssignment.assigned_to.is_(None), TeamChecklistAssignment.assigned_to >= occurrence.occurrence_date))
    )
    if not include_secondary:
        query = query.filter(TeamChecklistAssignment.assignment_role == "primary")
    return query.first() is not None


def _can_confirm_checklist(db: Session, ctx: AccessContext, occurrence: TeamChecklistOccurrence) -> bool:
    settings = _team_setting(db, ctx.workspace.id, CHECKLIST_SETTINGS_KEY, DEFAULT_CHECKLIST_SETTINGS)
    return can_perform_team_action(
        ctx.user,
        "checklist.confirm",
        TeamPermissionContext(
            checklist_assigned=_checklist_assigned_to_user(
                db,
                occurrence,
                ctx.user.id,
                include_secondary=bool(settings.get("include_secondary_assignments")),
            ),
            checklist_admin=_is_workspace_admin(ctx.user),
        ),
    )


def _serialize_checklist_items(db: Session, rows: list[TeamChecklistItem]) -> list[dict[str, Any]]:
    assignments = _checklist_assignment_payloads(db, [row.id for row in rows])
    clients = _checklist_client_map(db, [row.client_id for row in rows if row.client_id])
    return [
        _serialize_checklist_item(row, assignments=assignments.get(row.id, []), client=clients.get(row.client_id or -1))
        for row in rows
    ]


def _serialize_checklist_occurrences(db: Session, ctx: AccessContext, rows: list[TeamChecklistOccurrence]) -> list[dict[str, Any]]:
    item_ids = [row.checklist_item_id for row in rows]
    items = {row.id: row for row in db.query(TeamChecklistItem).filter(TeamChecklistItem.id.in_(item_ids or [-1])).all()}
    assignments = _checklist_assignment_payloads(db, item_ids)
    clients = _checklist_client_map(db, [row.client_id for row in rows if row.client_id])
    user_names = _user_name_map(db, [row.confirmed_by for row in rows if row.confirmed_by])
    return [
        _serialize_checklist_occurrence(
            row,
            checklist_item=items.get(row.checklist_item_id),
            assignments=assignments.get(row.checklist_item_id, []),
            client=clients.get(row.client_id or -1),
            confirmed_by_name=user_names.get(row.confirmed_by or -1),
            can_confirm=_can_confirm_checklist(db, ctx, row),
            can_late_confirm=_is_workspace_admin(ctx.user),
        )
        for row in rows
        if row.checklist_item_id in items
    ]


def _checklist_report_query(
    db: Session,
    ctx: AccessContext,
    *,
    client_id: int | None,
    date_from: date | None,
    date_to: date | None,
    frequency: str | None,
    status_value: str | None,
    assigned_user: int | None,
    category: str | None,
):
    query = (
        db.query(TeamChecklistOccurrence)
        .join(TeamChecklistItem, TeamChecklistItem.id == TeamChecklistOccurrence.checklist_item_id)
        .filter(TeamChecklistItem.workspace_id == ctx.workspace.id)
        .filter(TeamChecklistItem.deleted_at.is_(None))
    )
    accessible_company_ids = [row.id for row in _team_clients(db, ctx)]
    query = query.filter(or_(TeamChecklistItem.company_id.is_(None), TeamChecklistItem.company_id.in_(accessible_company_ids or [-1])))
    if client_id is not None:
        query = query.filter(TeamChecklistItem.client_id == client_id)
    if date_from:
        query = query.filter(TeamChecklistOccurrence.occurrence_date >= date_from)
    if date_to:
        query = query.filter(TeamChecklistOccurrence.occurrence_date <= date_to)
    if frequency:
        query = query.filter(TeamChecklistItem.frequency == _feature_key(frequency))
    if status_value:
        query = query.filter(TeamChecklistOccurrence.status == _feature_key(status_value))
    if category:
        query = query.filter(TeamChecklistItem.category == category)
    if assigned_user:
        query = query.join(TeamChecklistAssignment, TeamChecklistAssignment.checklist_item_id == TeamChecklistItem.id).filter(TeamChecklistAssignment.user_id == assigned_user)
    return query


def _recurring_client_map(db: Session, client_ids: list[int]) -> dict[int, TeamClient]:
    return {
        row.id: row
        for row in db.query(TeamClient).filter(TeamClient.id.in_(client_ids or [-1])).all()
    }


def _recurring_project_map(db: Session, project_ids: list[int]) -> dict[int, TeamProject]:
    return {
        row.id: row
        for row in db.query(TeamProject).filter(TeamProject.id.in_(project_ids or [-1])).all()
    }


def _normalize_recurrence_rule(rule: dict[str, Any]) -> dict[str, Any]:
    normalized = dict(rule or {})
    frequency = _feature_key(normalized.get("frequency") or normalized.get("freq") or "weekly")
    normalized["frequency"] = frequency if frequency in {"daily", "weekly", "monthly", "yearly"} else "weekly"
    try:
        interval = int(normalized.get("interval") or normalized.get("custom_interval") or 1)
    except (TypeError, ValueError):
        interval = 1
    normalized["interval"] = max(1, interval)
    return normalized


def _serialize_recurring_exception(item: TeamRecurringException) -> dict[str, Any]:
    return {
        "id": item.id,
        "series_id": item.series_id,
        "original_date": item.original_date,
        "exception_type": item.exception_type,
        "new_date": item.new_date,
        "reason": item.reason,
        "created_by": item.created_by,
        "created_at": item.created_at,
    }


def _serialize_recurring_series(
    item: TeamRecurringSeries,
    *,
    project: TeamProject | None = None,
    client: TeamClient | None = None,
    default_assignee_name: str | None = None,
    created_by_name: str | None = None,
    next_occurrence: date | None = None,
    exceptions: list[TeamRecurringException] | None = None,
) -> dict[str, Any]:
    return {
        "id": item.id,
        "project_id": item.project_id,
        "project_name": project.name if project else None,
        "client_id": item.client_id,
        "company_id": item.company_id,
        "client_name": client.client_name if client else None,
        "title": item.title,
        "description": item.description,
        "recurrence_rule": _safe_dict(item.recurrence_rule),
        "start_date": item.start_date,
        "end_date": item.end_date,
        "timezone": item.timezone,
        "assignment_strategy": item.assignment_strategy,
        "default_assignee_id": item.default_assignee_id,
        "default_assignee_name": default_assignee_name,
        "rotation_members": _safe_list(item.rotation_members),
        "task_template": _safe_dict(item.task_template),
        "status": item.status,
        "next_occurrence": next_occurrence,
        "created_by": item.created_by,
        "created_by_name": created_by_name,
        "exceptions": [_serialize_recurring_exception(row) for row in exceptions or []],
        "created_at": item.created_at,
        "updated_at": item.updated_at,
    }


def _next_month_date(current: date, interval: int) -> date:
    month_index = (current.year * 12 + current.month - 1) + interval
    year = month_index // 12
    month = month_index % 12 + 1
    month_end = _month_bounds(year, month)[1]
    return date(year, month, min(current.day, month_end.day))


def _recurring_weekdays(value: Any, fallback: int) -> set[int]:
    return _weekday_tokens(value) or {fallback}


def _iter_recurring_base_dates(series: TeamRecurringSeries, *, count: int, until_date: date | None) -> list[date]:
    rule = _normalize_recurrence_rule(_safe_dict(series.recurrence_rule))
    start = series.start_date or date.today()
    end_limit = min([item for item in [series.end_date, until_date] if item] or [date(2100, 12, 31)])
    if start > end_limit:
        return []
    count_limit = min(int(rule.get("end_after_count") or count), count)
    frequency = rule["frequency"]
    interval = int(rule["interval"])
    dates: list[date] = []
    if frequency == "daily":
        cursor = start
        while cursor <= end_limit and len(dates) < count_limit:
            dates.append(cursor)
            cursor += timedelta(days=interval)
    elif frequency == "weekly":
        weekdays = _recurring_weekdays(rule.get("weekdays") or rule.get("days_of_week"), start.weekday())
        cursor = start
        while cursor <= end_limit and len(dates) < count_limit:
            week_offset = ((cursor - start).days // 7)
            if week_offset % interval == 0 and cursor.weekday() in weekdays:
                dates.append(cursor)
            cursor += timedelta(days=1)
    elif frequency == "monthly":
        days = _month_days(rule.get("day_of_month") or rule.get("days") or rule.get("days_of_month")) or {start.day}
        cursor = date(start.year, start.month, 1)
        while cursor <= end_limit and len(dates) < count_limit:
            month_offset = (cursor.year - start.year) * 12 + (cursor.month - start.month)
            if month_offset >= 0 and month_offset % interval == 0:
                month_end = _month_bounds(cursor.year, cursor.month)[1]
                for day_number in sorted(days):
                    if len(dates) >= count_limit:
                        break
                    candidate = date(cursor.year, cursor.month, min(day_number, month_end.day))
                    if start <= candidate <= end_limit:
                        dates.append(candidate)
            cursor = _next_month_date(cursor, 1).replace(day=1)
    else:
        cursor = start
        while cursor <= end_limit and len(dates) < count_limit:
            dates.append(cursor)
            cursor = date(cursor.year + interval, cursor.month, min(cursor.day, _month_bounds(cursor.year + interval, cursor.month)[1].day))
    return sorted(set(dates))[:count]


def _recurring_preview_dates(db: Session, series: TeamRecurringSeries, payload: RecurringGeneratePayload) -> list[date]:
    base_dates = _iter_recurring_base_dates(series, count=payload.occurrence_count, until_date=payload.until_date)
    exceptions = {
        row.original_date: row
        for row in db.query(TeamRecurringException).filter(TeamRecurringException.series_id == series.id).all()
    }
    resolved: list[date] = []
    for occurrence_date in base_dates:
        exception = exceptions.get(occurrence_date)
        if exception and exception.exception_type == "skip":
            continue
        if exception and exception.exception_type == "move" and exception.new_date:
            resolved.append(exception.new_date)
            continue
        resolved.append(occurrence_date)
    return sorted(set(resolved))[: payload.occurrence_count]


def _recurring_task_external_id(series_id: int, occurrence_date: date) -> str:
    return f"recurring:{series_id}:{occurrence_date.isoformat()}"


def _serialize_recurring_series_rows(db: Session, rows: list[TeamRecurringSeries]) -> list[dict[str, Any]]:
    projects = _recurring_project_map(db, [row.project_id for row in rows if row.project_id])
    clients = _recurring_client_map(db, [row.client_id for row in rows if row.client_id])
    user_ids: list[int] = []
    for row in rows:
        if row.default_assignee_id:
            user_ids.append(row.default_assignee_id)
        if row.created_by:
            user_ids.append(row.created_by)
    user_names = _user_name_map(db, user_ids)
    exceptions = (
        db.query(TeamRecurringException)
        .filter(TeamRecurringException.series_id.in_([row.id for row in rows] or [-1]))
        .order_by(TeamRecurringException.original_date.asc())
        .all()
    )
    exception_map: dict[int, list[TeamRecurringException]] = {}
    for row in exceptions:
        exception_map.setdefault(row.series_id, []).append(row)
    return [
        _serialize_recurring_series(
            row,
            project=projects.get(row.project_id or -1),
            client=clients.get(row.client_id or -1),
            default_assignee_name=user_names.get(row.default_assignee_id or -1),
            created_by_name=user_names.get(row.created_by or -1),
            next_occurrence=(_recurring_preview_dates(db, row, RecurringGeneratePayload(occurrence_count=1)) or [None])[0],
            exceptions=exception_map.get(row.id, []),
        )
        for row in rows
    ]


def _serialize_thread(item: TeamChatThread) -> dict[str, Any]:
    return {
        "id": item.id,
        "thread_type": item.thread_type,
        "name": item.name,
        "company_id": item.company_id,
        "created_by": item.created_by,
        "created_at": item.created_at,
        "updated_at": item.updated_at,
    }


def _thread_member_payloads(db: Session, thread_ids: list[int]) -> dict[int, list[dict[str, Any]]]:
    rows = (
        db.query(TeamChatThreadMember)
        .filter(TeamChatThreadMember.thread_id.in_(thread_ids or [-1]))
        .order_by(TeamChatThreadMember.thread_id.asc(), TeamChatThreadMember.role.asc(), TeamChatThreadMember.id.asc())
        .all()
    )
    names = _user_name_map(db, [row.user_id for row in rows])
    grouped: dict[int, list[dict[str, Any]]] = {}
    for row in rows:
        grouped.setdefault(row.thread_id, []).append(
            {
                "id": row.id,
                "thread_id": row.thread_id,
                "user_id": row.user_id,
                "user_name": names.get(row.user_id),
                "role": row.role,
                "last_read_message_id": row.last_read_message_id,
                "joined_at": row.joined_at,
            }
        )
    return grouped


def _thread_user_role(db: Session, thread_id: int, user_id: int) -> str | None:
    row = db.query(TeamChatThreadMember).filter(TeamChatThreadMember.thread_id == thread_id, TeamChatThreadMember.user_id == user_id).first()
    return _feature_key(row.role) if row else None


def _can_manage_thread(db: Session, ctx: AccessContext, thread: TeamChatThread) -> bool:
    thread_role = _thread_user_role(db, thread.id, ctx.user.id)
    return can_perform_team_action(
        ctx.user,
        "chat.members.manage",
        TeamPermissionContext(
            chat_thread_role=thread_role,
            is_chat_thread_admin=bool(thread.created_by == ctx.user.id or thread_role == "admin"),
        ),
    )


def _serialize_thread_enriched(db: Session, ctx: AccessContext, item: TeamChatThread, *, members: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    members = members if members is not None else _thread_member_payloads(db, [item.id]).get(item.id, [])
    last_message = (
        db.query(TeamChatMessage)
        .filter(TeamChatMessage.thread_id == item.id)
        .filter(TeamChatMessage.deleted_at.is_(None))
        .order_by(TeamChatMessage.id.desc())
        .first()
    )
    current_member = next((row for row in members if row.get("user_id") == ctx.user.id), None)
    last_read_id = int(current_member.get("last_read_message_id") or 0) if current_member else 0
    unread_count = (
        db.query(TeamChatMessage)
        .filter(TeamChatMessage.thread_id == item.id)
        .filter(TeamChatMessage.deleted_at.is_(None))
        .filter(TeamChatMessage.id > last_read_id)
        .count()
    )
    display_name = item.name
    if item.thread_type == "dm" and not display_name:
        other_names = [row.get("user_name") for row in members if row.get("user_id") != ctx.user.id]
        display_name = ", ".join([str(name) for name in other_names if name]) or "Direct Message"
    return {
        **_serialize_thread(item),
        "display_name": display_name or "Group Chat",
        "members": members,
        "member_count": len(members),
        "last_message": _serialize_chat(last_message, client_name=None) if last_message else None,
        "last_message_text": (last_message.message or last_message.content) if last_message else None,
        "last_message_at": last_message.created_at if last_message else item.updated_at,
        "unread_count": unread_count,
        "can_manage": _can_manage_thread(db, ctx, item),
    }


def _serialize_attachment(item: TeamAttachment) -> dict[str, Any]:
    return {
        "id": item.id,
        "entity_type": item.entity_type,
        "entity_id": item.entity_id,
        "original_file_name": item.original_file_name,
        "stored_file_name": item.stored_file_name,
        "mime_type": item.mime_type,
        "file_size": item.file_size,
        "uploaded_by": item.uploaded_by,
        "description": item.description,
        "created_at": item.created_at,
    }


def _project_query(db: Session, workspace_id: int, client_id: int | None = None):
    query = (
        db.query(TeamProject)
        .filter(TeamProject.workspace_id == workspace_id)
        .filter(TeamProject.deleted_at.is_(None))
    )
    if client_id is not None:
        query = query.filter(TeamProject.client_id == client_id)
    return query


def _task_query(db: Session, workspace_id: int, client_id: int | None = None):
    query = (
        db.query(TeamTask)
        .filter(TeamTask.workspace_id == workspace_id)
        .filter(TeamTask.deleted_at.is_(None))
    )
    if client_id is not None:
        query = query.filter(TeamTask.client_id == client_id)
    return query


def _apply_task_access_filter(query: Any, ctx: AccessContext):
    if _is_admin_like(ctx.user) or not bool(getattr(ctx.user, "is_assigned_user", False)):
        return query
    allowed_entity_ids = [
        int(value)
        for value in (getattr(ctx.user, "assigned_entity_ids", None) or [])
        if str(value).isdigit()
    ]
    if not allowed_entity_ids:
        return query.filter(TeamTask.client_id.is_(None))
    return query.filter(or_(TeamTask.client_id.is_(None), TeamTask.client_id.in_(allowed_entity_ids)))


def _project_name_map(db: Session, workspace_id: int) -> dict[int, str]:
    return {
        row.id: row.name
        for row in db.query(TeamProject).filter(TeamProject.workspace_id == workspace_id).all()
    }


def _user_name_map(db: Session, user_ids: list[int]) -> dict[int, str]:
    return {
        row.id: _clean(row.full_name or row.username or row.email) or f"User {row.id}"
        for row in db.query(GlobalUser).filter(GlobalUser.id.in_(user_ids or [-1])).all()
    }


def _client_name_map(clients: list[Company]) -> dict[int, str]:
    return {
        row.id: (row.display_name or row.tally_company_name or f"Client {row.id}")
        for row in clients
    }


def _attachments_count(value: Any) -> int:
    return len(value) if isinstance(value, list) else 0


def _serialize_project(
    item: TeamProject,
    *,
    client_name: str | None,
    task_count: int,
) -> dict[str, Any]:
    return {
        "id": item.id,
        "client_id": item.client_id,
        "client_name": client_name,
        "code": item.code or item.project_code,
        "project_code": item.project_code or item.code,
        "name": item.name,
        "project_name": item.project_name or item.name,
        "description": item.description,
        "status": item.status,
        "priority": item.priority,
        "icon": item.icon,
        "color": item.color,
        "owner_user_id": item.owner_user_id,
        "start_date": item.start_date,
        "due_date": item.due_date,
        "target_date": item.target_date,
        "attachments_count": _attachments_count(item.attachments_json),
        "task_count": int(task_count or 0),
        "created_at": item.created_at,
        "updated_at": item.updated_at,
        "archived_at": item.archived_at,
    }


def _serialize_task(
    item: TeamTask,
    *,
    client_name: str | None,
    project_name: str | None,
    assignee_name: str | None = None,
    created_by_name: str | None = None,
) -> dict[str, Any]:
    return {
        "id": item.id,
        "client_id": item.client_id,
        "client_name": client_name,
        "project_id": item.project_id,
        "project_name": project_name,
        "task_code": item.task_code,
        "title": item.title,
        "description": item.description,
        "assignee_id": item.assignee_id,
        "stage": item.stage,
        "status": item.status,
        "priority": item.priority,
        "start_date": item.start_date,
        "task_type": item.task_type,
        "approval_status": item.approval_status,
        "recurrence_rule": item.recurrence_rule,
        "due_date": item.due_date,
        "target_date": item.target_date,
        "assignee_name": assignee_name or item.assignee_name,
        "category": item.category,
        "section": item.section,
        "estimated_hours": item.estimated_hours,
        "actual_hours": item.actual_hours,
        "completion_percentage": item.completion_percentage,
        "tags": _safe_list(item.tags),
        "external_id": item.external_id,
        "notes": item.notes,
        "created_by": item.created_by,
        "created_by_name": created_by_name,
        "attachments_count": _attachments_count(item.attachments_json),
        "created_at": item.created_at,
        "updated_at": item.updated_at,
        "archived_at": item.archived_at,
    }


def _serialize_activity(item: TeamActivityLog, *, client_name: str | None) -> dict[str, Any]:
    return {
        "id": item.id,
        "client_id": item.client_id,
        "client_name": client_name,
        "feature_key": item.feature_key,
        "action": item.action,
        "module": item.module or item.feature_key,
        "project_id": item.project_id,
        "task_id": item.task_id,
        "detail": item.detail or item.description,
        "description": item.description or item.detail,
        "metadata": _safe_dict(item.metadata_json),
        "actor_name": item.actor_name,
        "created_at": item.created_at,
    }


def _serialize_chat(item: TeamChatMessage, *, client_name: str | None) -> dict[str, Any]:
    return {
        "id": item.id,
        "client_id": item.client_id,
        "client_name": client_name,
        "thread_id": item.thread_id,
        "sender_id": item.sender_id,
        "author_name": item.author_name,
        "message": item.message or item.content,
        "content": item.content or item.message,
        "mentions": _safe_list(item.mentions),
        "created_at": item.created_at,
    }


def _serialize_notification(item: TeamNotification, *, client_name: str | None) -> dict[str, Any]:
    return {
        "id": item.id,
        "client_id": item.client_id,
        "client_name": client_name,
        "title": item.title,
        "message": item.message,
        "category": item.category,
        "type": item.type or item.category,
        "action_url": item.action_url,
        "metadata": _safe_dict(item.metadata_json),
        "is_read": bool(item.is_read),
        "read_at": item.read_at,
        "created_at": item.created_at,
    }


def _serialize_saved_view(item: TeamSavedView, *, client_name: str | None) -> dict[str, Any]:
    return {
        "id": item.id,
        "client_id": item.client_id,
        "client_name": client_name,
        "feature_key": item.feature_key,
        "name": item.name or item.view_name,
        "view_name": item.view_name or item.name,
        "module": item.module or item.feature_key,
        "filters_json": item.filters_json if isinstance(item.filters_json, dict) else {},
        "sorting": _safe_dict(item.sorting),
        "grouping": _safe_dict(item.grouping),
        "columns": _safe_list(item.columns_json),
        "is_default": bool(item.is_default),
        "user_id": item.user_id,
        "created_by": item.created_by,
        "created_at": item.created_at,
    }


def _serialize_share_link(item: TeamShareLink, *, client_name: str | None) -> dict[str, Any]:
    return {
        "id": item.id,
        "client_id": item.client_id,
        "client_name": client_name,
        "feature_key": item.feature_key,
        "label": item.label or item.name,
        "name": item.name or item.label,
        "slug": item.slug,
        "target_path": item.target_path,
        "token": item.token,
        "public_url": f"/team/share/{item.slug or item.token}",
        "task_ids": _safe_list(item.task_ids),
        "allowed_columns": _safe_list(item.allowed_columns),
        "protection": item.protection,
        "expires_at": item.expires_at,
        "view_count": int(item.view_count or 0),
        "last_accessed_at": item.last_accessed_at,
        "status": item.status,
        "created_by": item.created_by,
        "created_at": item.created_at,
    }


def _settings_row(db: Session, workspace_id: int) -> SystemSetting | None:
    return (
        db.query(SystemSetting)
        .filter(SystemSetting.workspace_id == workspace_id)
        .filter(SystemSetting.key == SETTINGS_KEY)
        .first()
    )


def _get_settings(db: Session, workspace_id: int) -> dict[str, Any]:
    row = _settings_row(db, workspace_id)
    payload = row.value_json if row and isinstance(row.value_json, dict) else {}
    settings = dict(DEFAULT_TEAM_SETTINGS)
    settings.update(payload or {})
    return settings


def _set_settings(db: Session, workspace_id: int, values: dict[str, Any]) -> dict[str, Any]:
    next_value = _get_settings(db, workspace_id)
    next_value.update(values)
    row = _settings_row(db, workspace_id)
    if row is None:
        row = SystemSetting(workspace_id=workspace_id, key=SETTINGS_KEY, value_json=next_value)
    else:
        row.value_json = next_value
    db.add(row)
    db.flush()
    return next_value


def _log_activity(
    db: Session,
    *,
    workspace_id: int,
    company_id: int | None,
    client_id: int | None,
    project_id: int | None = None,
    task_id: int | None = None,
    user_id: int | None = None,
    feature_key: str,
    action: str,
    detail: str,
    module: str | None = None,
    metadata: dict[str, Any] | None = None,
    actor_name: str,
) -> None:
    db.add(
        TeamActivityLog(
            workspace_id=workspace_id,
            company_id=company_id,
            client_id=client_id,
            project_id=project_id,
            task_id=task_id,
            user_id=user_id,
            feature_key=_feature_key(feature_key),
            action=_feature_key(action),
            module=_feature_key(module or feature_key) or None,
            detail=detail,
            description=detail,
            metadata_json=metadata or {},
            actor_name=actor_name,
        )
    )


def _create_notification(
    db: Session,
    *,
    workspace_id: int,
    company_id: int | None,
    client_id: int | None,
    user_id: int | None = None,
    title: str,
    message: str,
    category: str = "info",
    action_url: str | None = None,
    metadata: dict[str, Any] | None = None,
) -> None:
    notification_type = _feature_key(category) or "info"
    db.add(
        TeamNotification(
            workspace_id=workspace_id,
            company_id=company_id,
            client_id=client_id,
            user_id=user_id,
            title=title,
            message=message,
            category=notification_type,
            type=notification_type,
            action_url=_clean(action_url) or None,
            is_read=False,
            metadata_json=metadata or {},
        )
    )


def _touch_recent_activity(
    db: Session,
    *,
    workspace_id: int,
    client_id: int | None = None,
    limit: int = 10,
) -> list[dict[str, Any]]:
    clients = {
        row.id: row
        for row in db.query(Company).filter(Company.workspace_id == workspace_id).all()
    }
    query = db.query(TeamActivityLog).filter(TeamActivityLog.workspace_id == workspace_id)
    if client_id is not None:
        query = query.filter(TeamActivityLog.client_id == client_id)
    rows = query.order_by(TeamActivityLog.created_at.desc(), TeamActivityLog.id.desc()).limit(limit).all()
    return [
        _serialize_activity(item, client_name=(clients.get(item.client_id).display_name if clients.get(item.client_id) else None))
        for item in rows
    ]


def _csv_response(filename: str, rows: list[dict[str, Any]]) -> StreamingResponse:
    buffer = io.StringIO()
    if rows:
        writer = csv.DictWriter(buffer, fieldnames=list(rows[0].keys()))
        writer.writeheader()
        writer.writerows(rows)
    else:
        buffer.write("")
    buffer.seek(0)
    return StreamingResponse(
        iter([buffer.getvalue().encode("utf-8")]),
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


def _pdf_response(filename: str, lines: list[str]) -> Response:
    text_lines = [line.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)") for line in lines]
    stream = ["BT /F1 12 Tf 50 780 Td"]
    for index, line in enumerate(text_lines):
        prefix = "" if index == 0 else " T* "
        stream.append(f"{prefix}({line}) Tj")
    stream.append(" ET")
    stream_text = "".join(stream)
    pdf = (
        "%PDF-1.4\n"
        "1 0 obj<< /Type /Catalog /Pages 2 0 R >>endobj\n"
        "2 0 obj<< /Type /Pages /Kids [3 0 R] /Count 1 >>endobj\n"
        "3 0 obj<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>endobj\n"
        f"4 0 obj<< /Length {len(stream_text)} >>stream\n{stream_text}\nendstream endobj\n"
        "5 0 obj<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>endobj\n"
        "xref\n0 6\n0000000000 65535 f \n"
        "trailer<< /Size 6 /Root 1 0 R >>\nstartxref\n0\n%%EOF"
    ).encode("utf-8")
    return Response(
        content=pdf,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


def _sanitize_columns(columns: list[str], *, can_view_restricted: bool) -> list[str]:
    cleaned = [_feature_key(item) for item in columns if _feature_key(item)]
    cleaned = [item for item in cleaned if item in PUBLIC_SHARE_COLUMNS]
    if can_view_restricted:
        return cleaned
    return [item for item in cleaned if item not in RESTRICTED_SHARE_COLUMNS]


def _share_link_status(item: TeamShareLink) -> str:
    if item.revoked_at is not None or item.status == "revoked":
        return "revoked"
    if item.expires_at and (item.expires_at if item.expires_at.tzinfo else item.expires_at.replace(tzinfo=timezone.utc)) <= _now_utc():
        return "expired"
    return item.status or "active"


def _validate_future_datetime(value: datetime | None, *, field_name: str) -> datetime | None:
    if value is None:
        return None
    candidate = value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    if candidate <= _now_utc():
        raise HTTPException(status_code=422, detail=f"{field_name} must be a future date.")
    return candidate


def _validate_task_entity_access(db: Session, ctx: AccessContext, entity_type: str, entity_id: int) -> tuple[str, int, int | None]:
    normalized = _feature_key(entity_type)
    if normalized == "task":
        task = _resolve_task(db, ctx, entity_id)
        return normalized, task.id, task.client_id
    if normalized == "project":
        project = _resolve_project(db, ctx, entity_id)
        return normalized, project.id, project.client_id
    if normalized == "chat_message":
        item = (
            db.query(TeamChatMessage)
            .filter(TeamChatMessage.workspace_id == ctx.workspace.id)
            .filter(TeamChatMessage.id == entity_id)
            .filter(TeamChatMessage.deleted_at.is_(None))
            .first()
        )
        if not item:
            raise HTTPException(status_code=404, detail="Chat message not found.")
        _resolve_thread(db, ctx, item.thread_id)
        return normalized, item.id, item.client_id
    if normalized == "client":
        company = _resolve_client(db, ctx, entity_id, required=True)
        return normalized, company.id, company.id
    raise HTTPException(status_code=422, detail="Unsupported entity_type.")


def _upsert_project_approval_request(
    db: Session,
    *,
    ctx: AccessContext,
    task: TeamTask,
    project: TeamProject | None,
    reason: str | None = None,
) -> TeamApproval | None:
    if project is None:
        return None
    settings = _ensure_project_settings(db, project.id)
    approver_id = settings.approval_tagged_member_id or project.owner_user_id
    if settings.only_owner_approves and project.owner_user_id:
        approver_id = project.owner_user_id
    elif settings.admins_can_approve and approver_id is None:
        admin_member = (
            db.query(TeamProjectMember)
            .filter(TeamProjectMember.project_id == project.id)
            .filter(TeamProjectMember.role.in_(["admin", "owner"]))
            .order_by(TeamProjectMember.id.asc())
            .first()
        )
        approver_id = admin_member.user_id if admin_member else project.owner_user_id
    if approver_id is None:
        return None
    existing = (
        db.query(TeamApproval)
        .filter(TeamApproval.workspace_id == ctx.workspace.id)
        .filter(TeamApproval.task_id == task.id)
        .filter(TeamApproval.status == "pending")
        .first()
    )
    if existing:
        task.approval_status = "pending"
        return existing
    approval = TeamApproval(
        workspace_id=ctx.workspace.id,
        company_id=task.client_id,
        task_id=task.id,
        project_id=project.id,
        requester_id=ctx.user.id,
        approver_id=approver_id,
        approval_type="task_completion",
        status="pending",
        reason=reason or f"Approval requested for task '{task.title}'.",
    )
    db.add(approval)
    db.flush()
    db.add(
        TeamApprovalAuditLog(
            approval_id=approval.id,
            action="created",
            old_status=None,
            new_status="pending",
            performed_by=ctx.user.id,
            comments=approval.reason,
        )
    )
    task.approval_status = "pending"
    _create_notification(
        db,
        workspace_id=ctx.workspace.id,
        company_id=task.client_id,
        client_id=task.client_id,
        user_id=approver_id,
        title="Approval requested",
        message=f"Task '{task.title}' is awaiting approval.",
        category="approvals",
        action_url=f"/team/approvals?approval_id={approval.id}",
        metadata={"approval_id": approval.id, "task_id": task.id},
    )
    return approval


def _task_member_can_create(db: Session, ctx: AccessContext, project: TeamProject | None) -> None:
    if project is None or _is_admin_like(ctx.user):
        return
    settings = _ensure_project_settings(db, project.id)
    if settings.members_can_create_tasks:
        return
    member = (
        db.query(TeamProjectMember)
        .filter(TeamProjectMember.project_id == project.id)
        .filter(TeamProjectMember.user_id == ctx.user.id)
        .first()
    )
    if member and member.role not in {"owner", "admin"}:
        raise HTTPException(status_code=403, detail="Members cannot create tasks for this project.")


def _task_client_matches_project(db: Session, project: TeamProject, client_id: int) -> bool:
    if int(project.client_id or 0) == int(client_id):
        return True
    linked_team_client_ids = [
        row.client_id
        for row in db.query(TeamProjectClient).filter(TeamProjectClient.project_id == project.id).all()
    ]
    if not linked_team_client_ids:
        return False
    linked_company_ids = {
        row.company_id
        for row in db.query(TeamClient).filter(TeamClient.id.in_(linked_team_client_ids)).all()
        if row.company_id
    }
    return int(client_id) in {int(company_id) for company_id in linked_company_ids}


@router.get("/health")
def health(
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    workspace = resolve_user_workspace(db=db, user_id=user.id, request=request)
    evaluate_access(user, MODULE_KEY, "view")
    return {"status": "ok", "module": MODULE_KEY, "workspace_id": workspace.id}


@router.get("/client-options")
def client_options(
    search: str | None = Query(default=None),
    ctx: AccessContext = Depends(_require_module_access("view")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    rows = _team_clients(db, ctx)
    if search:
        query = search.strip().lower()
        rows = [
            row
            for row in rows
            if query in _clean(row.display_name).lower() or query in _clean(row.tally_company_name).lower()
        ]
    return {
        "rows": [
            {
                "id": row.id,
                "display_name": row.display_name,
                "tally_company_name": row.tally_company_name,
                "entity_code": row.entity_code,
                "gstin": row.gstin,
                "pan": row.pan,
                "is_active": bool(row.is_active),
            }
            for row in rows
        ]
    }


@router.get("/clients")
def list_clients(
    search: str | None = Query(default=None),
    status_filter: str | None = Query(default=None, alias="status"),
    group: str | None = Query(default=None),
    tag: str | None = Query(default=None),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=100, ge=1, le=200),
    ctx: AccessContext = Depends(_require_access("clients", "view")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    rows = _visible_team_clients(db, ctx)
    if status_filter:
        rows = [row for row in rows if _feature_key(row.status) == _feature_key(status_filter)]
    if group:
        group_key = group.strip().lower()
        rows = [row for row in rows if group_key in _clean(row.client_group).lower()]
    if search:
        term = search.strip().lower()
        rows = [
            row
            for row in rows
            if term in _clean(row.client_name).lower()
            or term in _clean(row.legal_name).lower()
            or term in _clean(row.email).lower()
            or term in _clean(row.phone).lower()
        ]
    if tag:
        tag_key = tag.strip().lower()
        rows = [row for row in rows if tag_key in {str(item).strip().lower() for item in _safe_list(row.tags)}]
    rows.sort(key=lambda item: ((item.updated_at or item.created_at or datetime.min.replace(tzinfo=timezone.utc)), item.id), reverse=True)

    if rows:
        rows, pagination = _paginate_rows(rows, page, page_size)
        companies = {
            row.id: row
            for row in db.query(Company).filter(Company.workspace_id == ctx.workspace.id).all()
        }
        owners = {
            row.id: row
            for row in db.query(GlobalUser).filter(GlobalUser.id.in_([item.owner_user_id for item in rows if item.owner_user_id] or [-1])).all()
        }
        return {"rows": [_serialize_team_client(row, company=companies.get(row.company_id or -1), owner=owners.get(row.owner_user_id or -1)) for row in rows], "pagination": pagination}

    fallback_rows = _team_clients(db, ctx)
    if search:
        term = search.strip().lower()
        fallback_rows = [
            row
            for row in fallback_rows
            if term in _clean(row.display_name).lower() or term in _clean(row.tally_company_name).lower()
        ]
    fallback_rows, pagination = _paginate_rows(fallback_rows, page, page_size)
    return {
        "rows": [
            {
                "id": row.id,
                "company_id": row.id,
                "client_code": row.entity_code,
                "client_name": row.display_name or row.tally_company_name,
                "legal_name": row.tally_company_name,
                "gstin": row.gstin,
                "pan": row.pan,
                "status": "active" if row.is_active else "inactive",
                "display_name": row.display_name,
                "tally_company_name": row.tally_company_name,
                "is_active": bool(row.is_active),
            }
            for row in fallback_rows
        ],
        "pagination": pagination,
    }


@router.get("/dashboard")
def dashboard(
    client_id: int | None = Query(default=None),
    project_id: int | None = Query(default=None),
    date_from: date | None = Query(default=None),
    date_to: date | None = Query(default=None),
    ctx: AccessContext = Depends(_require_access("dashboard", "view")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    client = _resolve_client(db, ctx, client_id)
    project_query = _project_query(db, ctx.workspace.id, client.id if client else None)
    task_query = _apply_task_access_filter(_task_query(db, ctx.workspace.id, client.id if client else None), ctx)
    notification_query = db.query(TeamNotification).filter(TeamNotification.workspace_id == ctx.workspace.id)
    activity_query = db.query(TeamActivityLog).filter(TeamActivityLog.workspace_id == ctx.workspace.id)
    if client:
        notification_query = notification_query.filter(TeamNotification.client_id == client.id)
        activity_query = activity_query.filter(TeamActivityLog.client_id == client.id)
    if project_id is not None:
        project = _resolve_project(db, ctx, project_id)
        project_query = project_query.filter(TeamProject.id == project.id)
        task_query = task_query.filter(TeamTask.project_id == project.id)
        activity_query = activity_query.filter(
            or_(TeamActivityLog.project_id == project.id, TeamActivityLog.task_id.in_(db.query(TeamTask.id).filter(TeamTask.project_id == project.id)))
        )
    if date_from:
        project_query = project_query.filter(TeamProject.created_at >= date_from)
        task_query = task_query.filter(TeamTask.created_at >= date_from)
        activity_query = activity_query.filter(TeamActivityLog.created_at >= date_from)
    if date_to:
        project_query = project_query.filter(TeamProject.created_at <= date_to)
        task_query = task_query.filter(TeamTask.created_at <= date_to)
        activity_query = activity_query.filter(TeamActivityLog.created_at <= date_to)

    total_projects = project_query.count()
    total_tasks = task_query.count()
    pending_approvals = task_query.filter(TeamTask.approval_status == "pending").count()
    recurring_count = task_query.filter(TeamTask.recurrence_rule.isnot(None)).count()
    unread_notifications = notification_query.filter(TeamNotification.is_read.is_(False)).count()
    active_projects = project_query.filter(TeamProject.status.in_(["active", "planned", "in_progress"])).count()
    open_tasks = task_query.filter(TeamTask.status.in_(["todo", "open", "in_progress", "pending_approval", "blocked"])).count()
    today = date.today()
    all_projects = project_query.order_by(TeamProject.updated_at.desc(), TeamProject.id.desc()).all()
    all_tasks = task_query.order_by(TeamTask.updated_at.desc(), TeamTask.id.desc()).all()
    overdue_tasks = task_query.filter(TeamTask.due_date.isnot(None)).filter(TeamTask.due_date < today).filter(
        TeamTask.status.notin_(["done", "closed", "approved"])
    ).count()
    due_today = task_query.filter(TeamTask.due_date == today).count()
    completed_tasks = task_query.filter(TeamTask.status.in_(["done", "closed", "approved"])).count()
    checklist_pending = task_query.filter(TeamTask.task_type == "checklist").filter(
        TeamTask.status.in_(["todo", "open", "in_progress", "pending"])
    ).count()
    checklist_missed = task_query.filter(TeamTask.task_type == "checklist").filter(TeamTask.due_date < today).filter(
        TeamTask.status.notin_(["done", "closed", "approved"])
    ).count()
    recent_projects = all_projects[:5]
    recent_tasks = all_tasks[:5]

    clients = _team_clients(db, ctx)
    client_names = _client_name_map(clients)
    project_names = _project_name_map(db, ctx.workspace.id)
    status_counts: dict[str, int] = {}
    priority_counts: dict[str, int] = {}
    task_counts_by_project: dict[int, int] = {}
    completed_counts_by_project: dict[int, int] = {}
    upcoming_due_tasks = [
        item
        for item in all_tasks
        if item.due_date is not None and item.due_date >= today and item.status not in {"done", "closed", "approved"}
    ]
    upcoming_due_tasks.sort(key=lambda item: (item.due_date or today, item.priority or "", item.id))
    for item in all_tasks:
        status_key = item.status or "unknown"
        priority_key = item.priority or "unknown"
        status_counts[status_key] = status_counts.get(status_key, 0) + 1
        priority_counts[priority_key] = priority_counts.get(priority_key, 0) + 1
        if item.project_id is not None:
            task_counts_by_project[item.project_id] = task_counts_by_project.get(item.project_id, 0) + 1
            if item.status in {"done", "closed", "approved"}:
                completed_counts_by_project[item.project_id] = completed_counts_by_project.get(item.project_id, 0) + 1

    return {
        "cards": {
            "clients": 1 if client else len(clients),
            "projects": total_projects,
            "active_projects": active_projects,
            "tasks": total_tasks,
            "open_tasks": open_tasks,
            "overdue_tasks": overdue_tasks,
            "due_today": due_today,
            "pending_approvals": pending_approvals,
            "completed_tasks": completed_tasks,
            "recurring_tasks": recurring_count,
            "checklist_pending": checklist_pending,
            "checklist_missed": checklist_missed,
            "notifications": unread_notifications,
        },
        "recent_projects": [
            _serialize_project(
                item,
                client_name=client_names.get(item.client_id or -1),
                task_count=task_counts_by_project.get(item.id, 0),
            )
            for item in recent_projects
        ],
        "recent_tasks": [
            _serialize_task(
                item,
                client_name=client_names.get(item.client_id or -1),
                project_name=project_names.get(item.project_id or -1),
            )
            for item in recent_tasks
        ],
        "recent_activity": _touch_recent_activity(db, workspace_id=ctx.workspace.id, client_id=client.id if client else None),
        "project_progress_list": [
            {
                "project_id": item.id,
                "project_name": item.name,
                "status": item.status,
                "progress_percentage": min(
                    100,
                    int(
                        round(
                            (completed_counts_by_project.get(item.id, 0) / max(1, task_counts_by_project.get(item.id, 0)))
                            * 100
                        )
                    ),
                ),
            }
            for item in all_projects[:8]
        ],
        "task_status_breakdown": [
            {"status": key, "count": count}
            for key, count in sorted(status_counts.items(), key=lambda item: (-item[1], item[0]))
        ],
        "priority_breakdown": [
            {"priority": key, "count": count}
            for key, count in sorted(priority_counts.items(), key=lambda item: (-item[1], item[0]))
        ],
        "upcoming_due_tasks": [
            _serialize_task(
                item,
                client_name=client_names.get(item.client_id or -1),
                project_name=project_names.get(item.project_id or -1),
            )
            for item in upcoming_due_tasks[:8]
        ],
        "recent_activity_count": activity_query.count(),
    }


@router.get("/projects")
def list_projects(
    client_id: int | None = Query(default=None),
    project_id: int | None = Query(default=None),
    status_filter: str | None = Query(default=None, alias="status"),
    owner_user_id: int | None = Query(default=None),
    date_from: date | None = Query(default=None),
    date_to: date | None = Query(default=None),
    include_archived: bool = Query(default=False),
    search: str | None = Query(default=None),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=100, ge=1, le=200),
    ctx: AccessContext = Depends(_require_access("projects", "view")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    client = _resolve_client(db, ctx, client_id)
    query = _project_query(db, ctx.workspace.id, client.id if client else None)
    if project_id is not None:
        query = query.filter(TeamProject.id == project_id)
    if status_filter:
        query = query.filter(TeamProject.status == _feature_key(status_filter))
    if owner_user_id is not None:
        query = query.filter(TeamProject.owner_user_id == owner_user_id)
    if date_from:
        query = query.filter(or_(TeamProject.start_date >= date_from, TeamProject.due_date >= date_from, TeamProject.target_date >= date_from))
    if date_to:
        query = query.filter(or_(TeamProject.start_date <= date_to, TeamProject.due_date <= date_to, TeamProject.target_date <= date_to))
    if not include_archived:
        query = query.filter(TeamProject.archived_at.is_(None))
    if search:
        term = f"%{search.strip()}%"
        query = query.filter(
            or_(
                TeamProject.name.ilike(term),
                TeamProject.description.ilike(term),
                TeamProject.code.ilike(term),
                TeamProject.project_code.ilike(term),
            )
        )
    ordered_query = query.order_by(
        TeamProject.updated_at.desc(),
        TeamProject.id.desc(),
    )
    rows, pagination = _paginate_query(ordered_query, page, page_size)
    client_names = _client_name_map(_team_clients(db, ctx))
    project_ids = [item.id for item in rows]
    owner_ids = [item.owner_user_id for item in rows if item.owner_user_id]
    primary_team_client_ids = [item.primary_client_id for item in rows if item.primary_client_id]
    owners = {
        row.id: row
        for row in db.query(GlobalUser).filter(GlobalUser.id.in_(owner_ids or [-1])).all()
    }
    team_clients = {
        row.id: row
        for row in db.query(TeamClient).filter(TeamClient.id.in_(primary_team_client_ids or [-1])).all()
    }
    tasks = (
        _apply_task_access_filter(_task_query(db, ctx.workspace.id), ctx)
        .filter(TeamTask.project_id.in_(project_ids or [-1]))
        .all()
    )
    task_counts: dict[int, int] = {}
    open_task_counts: dict[int, int] = {}
    completed_task_counts: dict[int, int] = {}
    for task in tasks:
        if task.project_id is None:
            continue
        task_counts[task.project_id] = task_counts.get(task.project_id, 0) + 1
        if task.status in {"done", "closed", "approved"}:
            completed_task_counts[task.project_id] = completed_task_counts.get(task.project_id, 0) + 1
        else:
            open_task_counts[task.project_id] = open_task_counts.get(task.project_id, 0) + 1
    pending_approval_counts = {
        current_project_id: count
        for current_project_id, count in db.query(TeamApproval.project_id, func.count(TeamApproval.id))
        .filter(TeamApproval.workspace_id == ctx.workspace.id)
        .filter(TeamApproval.project_id.in_(project_ids or [-1]))
        .filter(TeamApproval.status == "pending")
        .group_by(TeamApproval.project_id)
        .all()
        if current_project_id is not None
    }
    member_counts = {
        current_project_id: count
        for current_project_id, count in db.query(TeamProjectMember.project_id, func.count(TeamProjectMember.id))
        .filter(TeamProjectMember.project_id.in_(project_ids or [-1]))
        .group_by(TeamProjectMember.project_id)
        .all()
        if current_project_id is not None
    }
    return {
        "rows": [
            {
                **_serialize_project(
                    item,
                    client_name=client_names.get(item.client_id or -1),
                    task_count=task_counts.get(item.id, 0),
                ),
                "primary_client_id": item.primary_client_id,
                "primary_client_name": team_clients.get(item.primary_client_id or -1).client_name if item.primary_client_id and team_clients.get(item.primary_client_id or -1) else client_names.get(item.client_id or -1),
                "owner_name": owners.get(item.owner_user_id or -1).full_name if item.owner_user_id and owners.get(item.owner_user_id or -1) else None,
                "members_count": int(member_counts.get(item.id, 0)),
                "open_tasks_count": int(open_task_counts.get(item.id, 0)),
                "pending_approvals_count": int(pending_approval_counts.get(item.id, 0)),
                "completed_tasks_count": int(completed_task_counts.get(item.id, 0)),
                "progress_percentage": min(
                    100,
                    int(round((completed_task_counts.get(item.id, 0) / max(1, task_counts.get(item.id, 0))) * 100)),
                ),
            }
            for item in rows
        ],
        "pagination": pagination,
    }


@router.post("/projects", status_code=status.HTTP_201_CREATED)
def create_project(
    payload: ProjectCreate,
    ctx: AccessContext = Depends(_require_access("projects", "create")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    client = _resolve_client(db, ctx, payload.client_id, required=True)
    generated_code = _clean(payload.code) or generate_team_project_code(
        db,
        workspace_id=ctx.workspace.id,
        company_id=client.id,
    )
    item = TeamProject(
        workspace_id=ctx.workspace.id,
        company_id=client.id,
        client_id=client.id,
        code=generated_code,
        project_code=generated_code,
        name=_clean(payload.name),
        project_name=_clean(payload.name),
        description=_clean(payload.description) or None,
        status=_feature_key(payload.status) or "planned",
        priority=_feature_key(payload.priority) or "medium",
        owner_user_id=ctx.user.id,
        start_date=payload.start_date,
        due_date=payload.due_date,
        target_date=payload.target_date or payload.due_date,
        icon=_clean(payload.icon) or None,
        color=_clean(payload.color) or None,
        settings_json={},
        attachments_json=_clean_list(payload.attachments),
        created_by=ctx.user.id,
        updated_by=ctx.user.id,
    )
    db.add(item)
    db.flush()
    actor_name = _clean(ctx.user.full_name or ctx.user.username or ctx.user.email) or "EDOX User"
    _log_activity(
        db,
        workspace_id=ctx.workspace.id,
        company_id=client.id,
        client_id=client.id,
        project_id=item.id,
        user_id=ctx.user.id,
        feature_key="projects",
        action="created",
        detail=f"Project '{item.name}' created.",
        module="projects",
        metadata={"project_id": item.id},
        actor_name=actor_name,
    )
    _create_notification(
        db,
        workspace_id=ctx.workspace.id,
        company_id=client.id,
        client_id=client.id,
        user_id=ctx.user.id,
        title="Project created",
        message=f"{actor_name} created project '{item.name}'.",
        category="projects",
        action_url="/team/projects",
        metadata={"project_id": item.id},
    )
    db.commit()
    db.refresh(item)
    return _serialize_project(item, client_name=client.display_name or client.tally_company_name, task_count=0)


@router.get("/tasks")
def list_tasks(
    client_id: int | None = Query(default=None),
    include_completed: bool = Query(default=True),
    include_archived: bool = Query(default=False),
    task_id: int | None = Query(default=None),
    project_id: int | None = Query(default=None),
    assignee_id: int | None = Query(default=None),
    status_filter: str | None = Query(default=None, alias="status"),
    stage: str | None = Query(default=None),
    priority: str | None = Query(default=None),
    category: str | None = Query(default=None),
    section: str | None = Query(default=None),
    tag: str | None = Query(default=None),
    due_date_from: date | None = Query(default=None),
    due_date_to: date | None = Query(default=None),
    target_date_from: date | None = Query(default=None),
    target_date_to: date | None = Query(default=None),
    sort_by: str | None = Query(default=None),
    sort_direction: str | None = Query(default="desc"),
    search: str | None = Query(default=None),
    overdue: bool = Query(default=False),
    due_today: bool = Query(default=False),
    due_week: bool = Query(default=False),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=100, ge=1, le=200),
    ctx: AccessContext = Depends(_require_access("tasks", "view")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    client = _resolve_client(db, ctx, client_id)
    query = _apply_task_access_filter(_task_query(db, ctx.workspace.id, client.id if client else None), ctx)
    if task_id is not None:
        query = query.filter(TeamTask.id == task_id)
    if not include_archived:
        query = query.filter(TeamTask.archived_at.is_(None))
    if not include_completed:
        query = query.filter(TeamTask.status.notin_(["done", "closed", "approved"]))
    if project_id is not None:
        query = query.filter(TeamTask.project_id == project_id)
    if assignee_id is not None:
        query = query.filter(TeamTask.assignee_id == assignee_id)
    if status_filter:
        query = query.filter(TeamTask.status == _feature_key(status_filter))
    if stage:
        query = query.filter(TeamTask.stage == _feature_key(stage))
    if priority:
        query = query.filter(TeamTask.priority == _feature_key(priority))
    if category:
        query = query.filter(TeamTask.category == _clean(category))
    if section:
        query = query.filter(TeamTask.section == _clean(section))
    if tag:
        tag_key = _clean(tag).lower()
        query = query.filter(func.lower(func.cast(TeamTask.tags, String)).like(f"%{tag_key}%"))
    if due_date_from:
        query = query.filter(TeamTask.due_date >= due_date_from)
    if due_date_to:
        query = query.filter(TeamTask.due_date <= due_date_to)
    if target_date_from:
        query = query.filter(TeamTask.target_date >= target_date_from)
    if target_date_to:
        query = query.filter(TeamTask.target_date <= target_date_to)
    if search:
        term = f"%{search.strip()}%"
        query = query.filter(or_(TeamTask.title.ilike(term), TeamTask.description.ilike(term), TeamTask.task_code.ilike(term)))
    today = date.today()
    if overdue:
        query = query.filter(TeamTask.due_date.isnot(None)).filter(TeamTask.due_date < today).filter(
            TeamTask.status.notin_(["done", "closed", "approved"])
        )
    if due_today:
        query = query.filter(TeamTask.due_date == today)
    if due_week:
        query = query.filter(TeamTask.due_date.isnot(None)).filter(TeamTask.due_date >= today).filter(
            TeamTask.due_date <= date.fromordinal(today.toordinal() + 7)
        )
    sort_key = _feature_key(sort_by or "")
    sort_desc = _feature_key(sort_direction or "desc") != "asc"
    sort_map = {
        "created_at": TeamTask.created_at,
        "due_date": TeamTask.due_date,
        "target_date": TeamTask.target_date,
        "priority": TeamTask.priority,
        "status": TeamTask.status,
        "assignee": TeamTask.assignee_name,
        "project": TeamTask.project_id,
    }
    sort_column = sort_map.get(sort_key, TeamTask.updated_at)
    ordered_query = query.order_by(sort_column.desc() if sort_desc else sort_column.asc(), TeamTask.id.desc())
    rows, pagination = _paginate_query(ordered_query, page, page_size)
    client_names = _client_name_map(_team_clients(db, ctx))
    project_names = _project_name_map(db, ctx.workspace.id)
    user_ids = [item.assignee_id for item in rows if item.assignee_id] + [item.created_by for item in rows if item.created_by]
    user_names = _user_name_map(db, user_ids)
    return {
        "rows": [
            _serialize_task(
                item,
                client_name=client_names.get(item.client_id or -1),
                project_name=project_names.get(item.project_id or -1),
                assignee_name=user_names.get(item.assignee_id or -1),
                created_by_name=user_names.get(item.created_by or -1),
            )
            for item in rows
        ],
        "pagination": pagination,
    }


@router.post("/tasks", status_code=status.HTTP_201_CREATED)
def create_task(
    payload: TaskCreate,
    ctx: AccessContext = Depends(_require_access("tasks", "create")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    project_name: str | None = None
    project: TeamProject | None = None
    project_id = payload.project_id
    client: Company | None = None
    if payload.project_id is not None:
        project = (
            db.query(TeamProject)
            .filter(TeamProject.workspace_id == ctx.workspace.id)
            .filter(TeamProject.id == payload.project_id)
            .first()
        )
        if not project:
            raise HTTPException(status_code=404, detail="Project not found for the selected client.")
        project_name = project.name
        project_id = project.id
    resolved_client_id = payload.client_id or (project.client_id if project and project.client_id else None)
    client = _resolve_client(db, ctx, resolved_client_id, required=True)
    if project is not None and not _task_client_matches_project(db, project, client.id):
        raise HTTPException(status_code=422, detail="Selected client does not belong to this project.")
    _task_member_can_create(db, ctx, project)
    assignee = _resolve_user(db, payload.assignee_id, ctx) if payload.assignee_id else None

    generated_code = generate_team_task_code(
        db,
        workspace_id=ctx.workspace.id,
        company_id=client.id,
    )
    normalized_status = _feature_key(payload.status) or "todo"
    normalized_stage = _feature_key(payload.stage) or _task_stage_from_status(normalized_status)

    item = TeamTask(
        workspace_id=ctx.workspace.id,
        company_id=client.id,
        client_id=client.id,
        project_id=project_id,
        task_code=generated_code,
        title=_clean(payload.title),
        name=_clean(payload.title),
        description=_clean(payload.description) or None,
        assignee_id=assignee.id if assignee else None,
        stage=normalized_stage,
        status=normalized_status,
        priority=_feature_key(payload.priority) or "medium",
        start_date=payload.start_date,
        task_type=_feature_key(payload.task_type) or "task",
        approval_status=_feature_key(payload.approval_status) or "not_required",
        recurrence_rule=_clean(payload.recurrence_rule) or None,
        due_date=payload.due_date,
        target_date=payload.target_date or payload.due_date,
        category=_clean(payload.category) or None,
        section=_clean(payload.section) or None,
        estimated_hours=payload.estimated_hours,
        actual_hours=payload.actual_hours,
        completion_percentage=max(0, min(100, int(payload.completion_percentage or 0))),
        tags=_clean_list(payload.tags),
        external_id=_clean(payload.external_id) or None,
        notes=_clean(payload.notes) or None,
        assignee_name=_clean(payload.assignee_name) or (_clean(assignee.full_name or assignee.username or assignee.email) if assignee else None),
        attachments_json=_clean_list(payload.attachments),
        created_by=ctx.user.id,
        updated_by=ctx.user.id,
    )
    db.add(item)
    db.flush()
    if item.stage in {"completed", "done"} and project is not None:
        if _should_auto_approve_project_task(db, ctx, project):
            item.status = "closed"
            item.stage = "completed"
            item.approval_status = "approved"
            item.approved_at = _now_utc()
        else:
            approval = _upsert_project_approval_request(db, ctx=ctx, task=item, project=project, reason="Task created as completed.")
            if approval:
                item.status = "pending_approval"
    actor_name = _clean(ctx.user.full_name or ctx.user.username or ctx.user.email) or "EDOX User"
    _log_activity(
        db,
        workspace_id=ctx.workspace.id,
        company_id=client.id,
        client_id=client.id,
        project_id=project_id,
        task_id=item.id,
        user_id=ctx.user.id,
        feature_key="tasks",
        action="created",
        detail=f"Task '{item.title}' created.",
        module="tasks",
        metadata={"task_id": item.id, "project_id": project_id},
        actor_name=actor_name,
    )
    _create_notification(
        db,
        workspace_id=ctx.workspace.id,
        company_id=client.id,
        client_id=client.id,
        user_id=ctx.user.id,
        title="Task created",
        message=f"{actor_name} created task '{item.title}'.",
        category="tasks",
        action_url="/team/tasks",
        metadata={"task_id": item.id, "project_id": project_id},
    )
    stakeholder_ids = {value for value in [item.assignee_id] if value}
    for stakeholder_id in stakeholder_ids:
        if stakeholder_id == ctx.user.id:
            continue
        _create_notification(
            db,
            workspace_id=ctx.workspace.id,
            company_id=client.id,
            client_id=client.id,
            user_id=stakeholder_id,
            title="Task assigned",
            message=f"{actor_name} assigned task '{item.title}'.",
            category="tasks",
            action_url=f"/team/tasks/{item.id}",
            metadata={"task_id": item.id, "project_id": project_id},
        )
    db.commit()
    db.refresh(item)
    return _serialize_task(
        item,
        client_name=client.display_name or client.tally_company_name,
        project_name=project_name,
        assignee_name=item.assignee_name,
        created_by_name=actor_name,
    )


@router.get("/calendar")
def task_calendar(
    client_id: int | None = Query(default=None),
    mode: str = Query(default="due", pattern="^(due|target)$"),
    date_from: date | None = Query(default=None),
    date_to: date | None = Query(default=None),
    project_id: int | None = Query(default=None),
    assignee_id: int | None = Query(default=None),
    stage: str | None = Query(default=None),
    status: str | None = Query(default=None),
    priority: str | None = Query(default=None),
    overdue_only: bool = Query(default=False),
    search: str | None = Query(default=None),
    ctx: AccessContext = Depends(_require_access("task_calendar", "view")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    client = _resolve_client(db, ctx, client_id)
    date_column = TeamTask.target_date if mode == "target" else TeamTask.due_date
    query = _apply_task_access_filter(_task_query(db, ctx.workspace.id, client.id if client else None), ctx).filter(date_column.isnot(None))
    if project_id is not None:
        _resolve_project(db, ctx, project_id)
        query = query.filter(TeamTask.project_id == project_id)
    if assignee_id is not None:
        query = query.filter(TeamTask.assignee_id == assignee_id)
    if stage:
        query = query.filter(TeamTask.stage == _feature_key(stage))
    if status:
        query = query.filter(TeamTask.status == _feature_key(status))
    if priority:
        query = query.filter(TeamTask.priority == _feature_key(priority))
    if date_from is not None:
        query = query.filter(date_column >= date_from)
    if date_to is not None:
        query = query.filter(date_column <= date_to)
    if overdue_only:
        query = query.filter(date_column < date.today()).filter(TeamTask.status.notin_(["done", "approved", "closed"]))
    if search and search.strip():
        term = f"%{search.strip()}%"
        query = query.filter(or_(TeamTask.title.ilike(term), TeamTask.task_code.ilike(term), TeamTask.assignee_name.ilike(term)))
    rows = query.order_by(date_column.asc(), TeamTask.id.asc()).all()
    project_names = _project_name_map(db, ctx.workspace.id)
    client_names = _client_name_map(_team_clients(db, ctx))
    return {
        "rows": [
            _serialize_task(
                item,
                client_name=client_names.get(item.client_id or -1),
                project_name=project_names.get(item.project_id or -1),
            )
            for item in rows
        ]
    }


@router.get("/approvals")
def approvals(
    client_id: int | None = Query(default=None),
    project_id: int | None = Query(default=None),
    status_filter: str | None = Query(default=None, alias="status"),
    requested_by: int | None = Query(default=None),
    approver_id: int | None = Query(default=None),
    date_from: date | None = Query(default=None),
    date_to: date | None = Query(default=None),
    escalated: bool = Query(default=False),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=100, ge=1, le=200),
    ctx: AccessContext = Depends(_require_access("approvals", "view")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    client = _resolve_client(db, ctx, client_id)
    approval_query = db.query(TeamApproval).filter(TeamApproval.workspace_id == ctx.workspace.id)
    if client:
        approval_query = approval_query.filter(TeamApproval.company_id == client.id)
    if project_id is not None:
        _resolve_project(db, ctx, project_id)
        approval_query = approval_query.filter(TeamApproval.project_id == project_id)
    if status_filter and status_filter != "all":
        approval_query = approval_query.filter(TeamApproval.status == _feature_key(status_filter))
    if requested_by is not None:
        approval_query = approval_query.filter(TeamApproval.requester_id == requested_by)
    if approver_id is not None:
        approval_query = approval_query.filter(TeamApproval.approver_id == approver_id)
    if date_from is not None:
        approval_query = approval_query.filter(TeamApproval.created_at >= datetime.combine(date_from, time.min, tzinfo=timezone.utc))
    if date_to is not None:
        approval_query = approval_query.filter(TeamApproval.created_at <= datetime.combine(date_to, time.max, tzinfo=timezone.utc))
    if escalated:
        approval_query = approval_query.filter(TeamApproval.status == "pending", TeamApproval.escalation_deadline.isnot(None), TeamApproval.escalation_deadline <= _now_utc())
    approval_rows, pagination = _paginate_query(approval_query.order_by(TeamApproval.updated_at.desc(), TeamApproval.id.desc()), page, page_size)
    if approval_rows:
        maps = _approval_display_maps(db, ctx, approval_rows)
        return {"rows": [_serialize_approval_enriched(db, ctx, item, maps=maps) for item in approval_rows], "pagination": pagination}
    fallback_query = (
        _apply_task_access_filter(_task_query(db, ctx.workspace.id, client.id if client else None), ctx)
        .filter(TeamTask.approval_status != "not_required")
        .filter(TeamTask.project_id == project_id if project_id is not None else true())
        .order_by(TeamTask.updated_at.desc(), TeamTask.id.desc())
    )
    rows, pagination = _paginate_query(fallback_query, page, page_size)
    project_names = _project_name_map(db, ctx.workspace.id)
    client_names = _client_name_map(_team_clients(db, ctx))
    return {
        "rows": [
            _serialize_task(
                item,
                client_name=client_names.get(item.client_id or -1),
                project_name=project_names.get(item.project_id or -1),
            )
            for item in rows
        ],
        "pagination": pagination,
    }


@router.get("/checklist")
def checklist(
    client_id: int | None = Query(default=None),
    ctx: AccessContext = Depends(_require_access("client_checklist", "view")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    client = _resolve_client(db, ctx, client_id)
    rows = (
        _apply_task_access_filter(_task_query(db, ctx.workspace.id, client.id if client else None), ctx)
        .filter(TeamTask.task_type == "checklist")
        .order_by(TeamTask.updated_at.desc(), TeamTask.id.desc())
        .all()
    )
    project_names = _project_name_map(db, ctx.workspace.id)
    client_names = _client_name_map(_team_clients(db, ctx))
    return {
        "rows": [
            _serialize_task(
                item,
                client_name=client_names.get(item.client_id or -1),
                project_name=project_names.get(item.project_id or -1),
            )
            for item in rows
        ]
    }


@router.get("/recurring")
def recurring(
    client_id: int | None = Query(default=None),
    ctx: AccessContext = Depends(_require_access("recurring_tasks", "view")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    client = _resolve_client(db, ctx, client_id)
    rows = (
        _apply_task_access_filter(_task_query(db, ctx.workspace.id, client.id if client else None), ctx)
        .filter(TeamTask.recurrence_rule.isnot(None))
        .order_by(TeamTask.updated_at.desc(), TeamTask.id.desc())
        .all()
    )
    project_names = _project_name_map(db, ctx.workspace.id)
    client_names = _client_name_map(_team_clients(db, ctx))
    return {
        "rows": [
            _serialize_task(
                item,
                client_name=client_names.get(item.client_id or -1),
                project_name=project_names.get(item.project_id or -1),
            )
            for item in rows
        ]
    }


@router.get("/chat")
def list_chat(
    client_id: int | None = Query(default=None),
    ctx: AccessContext = Depends(_require_access("chat", "view")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    client = _resolve_client(db, ctx, client_id)
    query = db.query(TeamChatMessage).filter(TeamChatMessage.workspace_id == ctx.workspace.id)
    if client:
        query = query.filter(TeamChatMessage.client_id == client.id)
    rows = query.order_by(TeamChatMessage.created_at.desc(), TeamChatMessage.id.desc()).limit(100).all()
    client_names = _client_name_map(_team_clients(db, ctx))
    return {"rows": [_serialize_chat(item, client_name=client_names.get(item.client_id or -1)) for item in rows]}


@router.post("/chat", status_code=status.HTTP_201_CREATED)
def create_chat_message(
    payload: ChatCreate,
    ctx: AccessContext = Depends(_require_access("chat", "create")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    client = _resolve_client(db, ctx, payload.client_id)
    author_name = _clean(ctx.user.full_name or ctx.user.username or ctx.user.email) or "EDOX User"
    item = TeamChatMessage(
        workspace_id=ctx.workspace.id,
        company_id=client.id if client else None,
        client_id=client.id if client else None,
        sender_id=ctx.user.id,
        author_name=author_name,
        message=_clean(payload.message),
        content=_clean(payload.message),
        mentions=[],
    )
    db.add(item)
    db.flush()
    _log_activity(
        db,
        workspace_id=ctx.workspace.id,
        company_id=client.id if client else None,
        client_id=client.id if client else None,
        task_id=None,
        user_id=ctx.user.id,
        feature_key="chat",
        action="sent",
        detail=f"Chat message sent by {author_name}.",
        module="chat",
        metadata={"chat_message_id": item.id},
        actor_name=author_name,
    )
    _create_notification(
        db,
        workspace_id=ctx.workspace.id,
        company_id=client.id if client else None,
        client_id=client.id if client else None,
        user_id=ctx.user.id,
        title="New chat message",
        message=f"{author_name} posted a TEAM chat message.",
        category="chat",
        action_url="/team/chat",
        metadata={"chat_message_id": item.id},
    )
    db.commit()
    db.refresh(item)
    return _serialize_chat(item, client_name=client.display_name if client else None)


@router.get("/attachments")
def attachments(
    client_id: int | None = Query(default=None),
    project_id: int | None = Query(default=None),
    ctx: AccessContext = Depends(_require_access("attachments", "view")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    client = _resolve_client(db, ctx, client_id)
    upload_query = db.query(TeamAttachment).filter(TeamAttachment.workspace_id == ctx.workspace.id, TeamAttachment.deleted_at.is_(None))
    if client:
        upload_query = upload_query.filter(TeamAttachment.company_id == client.id)
    else:
        accessible_company_ids = [row.id for row in _team_clients(db, ctx)]
        upload_query = upload_query.filter(or_(TeamAttachment.company_id.is_(None), TeamAttachment.company_id.in_(accessible_company_ids or [-1])))
    project_rows = _project_query(db, ctx.workspace.id, client.id if client else None)
    task_rows = _apply_task_access_filter(_task_query(db, ctx.workspace.id, client.id if client else None), ctx)
    if project_id is not None:
        _resolve_project(db, ctx, project_id)
        upload_query = upload_query.filter(
            or_(
                (TeamAttachment.entity_type == "project") & (TeamAttachment.entity_id == project_id),
                TeamAttachment.entity_type == "task",
            )
        )
        project_rows = project_rows.filter(TeamProject.id == project_id)
        task_rows = task_rows.filter(TeamTask.project_id == project_id)
        task_ids = [row.id for row in task_rows.all()]
        task_rows = _apply_task_access_filter(_task_query(db, ctx.workspace.id, client.id if client else None), ctx).filter(TeamTask.project_id == project_id)
        upload_query = db.query(TeamAttachment).filter(TeamAttachment.workspace_id == ctx.workspace.id, TeamAttachment.deleted_at.is_(None)).filter(
            or_(
                (TeamAttachment.entity_type == "project") & (TeamAttachment.entity_id == project_id),
                (TeamAttachment.entity_type == "task") & (TeamAttachment.entity_id.in_(task_ids or [-1])),
            )
        )
    project_rows = project_rows.all()
    task_rows = task_rows.all()
    client_names = _client_name_map(_team_clients(db, ctx))
    users = {row.id: _clean(row.full_name or row.email) for row in db.query(GlobalUser).all()}
    rows: list[dict[str, Any]] = []
    for upload in upload_query.order_by(TeamAttachment.created_at.desc(), TeamAttachment.id.desc()).limit(200).all():
        source_name = None
        if upload.entity_type == "project":
            source = db.query(TeamProject).filter(TeamProject.workspace_id == ctx.workspace.id, TeamProject.id == upload.entity_id).first()
            source_name = source.name if source else None
        elif upload.entity_type == "task":
            source = db.query(TeamTask).filter(TeamTask.workspace_id == ctx.workspace.id, TeamTask.id == upload.entity_id).first()
            source_name = source.title if source else None
        elif upload.entity_type == "client":
            source = db.query(Company).filter(Company.id == upload.entity_id).first()
            source_name = source.display_name if source else None
        rows.append(
            {
                **_serialize_attachment(upload),
                "source_type": upload.entity_type,
                "source_id": upload.entity_id,
                "source_name": source_name or f"{upload.entity_type.title()} {upload.entity_id}",
                "client_id": upload.company_id,
                "client_name": client_names.get(upload.company_id or -1),
                "file_name": upload.original_file_name,
                "uploaded_by_name": users.get(upload.uploaded_by or -1),
                "is_uploaded_file": True,
            }
        )
    for project in project_rows:
        for file_name in project.attachments_json or []:
            rows.append(
                {
                    "id": None,
                    "source_type": "project",
                    "source_id": project.id,
                    "source_name": project.name,
                    "client_id": project.client_id,
                    "client_name": client_names.get(project.client_id or -1),
                    "file_name": file_name,
                    "original_file_name": file_name,
                    "mime_type": None,
                    "file_size": None,
                    "uploaded_by": None,
                    "uploaded_by_name": None,
                    "description": None,
                    "is_uploaded_file": False,
                    "created_at": project.updated_at or project.created_at,
                }
            )
    for task in task_rows:
        for file_name in task.attachments_json or []:
            rows.append(
                {
                    "id": None,
                    "source_type": "task",
                    "source_id": task.id,
                    "source_name": task.title,
                    "client_id": task.client_id,
                    "client_name": client_names.get(task.client_id or -1),
                    "file_name": file_name,
                    "original_file_name": file_name,
                    "mime_type": None,
                    "file_size": None,
                    "uploaded_by": None,
                    "uploaded_by_name": None,
                    "description": None,
                    "is_uploaded_file": False,
                    "created_at": task.updated_at or task.created_at,
                }
            )
    rows.sort(key=lambda item: item.get("created_at") or "", reverse=True)
    return {"rows": rows}


@router.get("/notifications")
def notifications(
    client_id: int | None = Query(default=None),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=100, ge=1, le=200),
    ctx: AccessContext = Depends(_require_access("notifications", "view")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    client = _resolve_client(db, ctx, client_id)
    query = db.query(TeamNotification).filter(TeamNotification.workspace_id == ctx.workspace.id)
    if client:
        query = query.filter(TeamNotification.client_id == client.id)
    else:
        accessible_company_ids = [row.id for row in _team_clients(db, ctx)]
        query = query.filter(or_(TeamNotification.client_id.is_(None), TeamNotification.client_id.in_(accessible_company_ids or [-1])))
    rows, pagination = _paginate_query(query.order_by(TeamNotification.created_at.desc(), TeamNotification.id.desc()), page, page_size)
    client_names = _client_name_map(_team_clients(db, ctx))
    return {
        "rows": [
            _serialize_notification(item, client_name=client_names.get(item.client_id or -1))
            for item in rows
        ],
        "pagination": pagination,
    }


@router.patch("/notifications/mark-all-read")
def mark_all_notifications_read(
    ctx: AccessContext = Depends(_require_access("notifications", "edit")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    accessible_company_ids = [row.id for row in _team_clients(db, ctx)]
    rows = db.query(TeamNotification).filter(TeamNotification.workspace_id == ctx.workspace.id, or_(TeamNotification.client_id.is_(None), TeamNotification.client_id.in_(accessible_company_ids or [-1])), TeamNotification.is_read.is_(False)).all()
    for row in rows:
        row.is_read = True
        row.read_at = _now_utc()
        db.add(row)
    db.commit()
    return {"detail": "All notifications marked read.", "updated_count": len(rows)}


@router.patch("/notifications/{notification_id}")
def update_notification(
    notification_id: int,
    payload: NotificationReadPayload,
    ctx: AccessContext = Depends(_require_access("notifications", "edit")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    row = (
        db.query(TeamNotification)
        .filter(TeamNotification.workspace_id == ctx.workspace.id)
        .filter(TeamNotification.id == notification_id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Notification not found.")
    if row.client_id and not can_access_entity_id(ctx.user, row.client_id):
        raise HTTPException(status_code=404, detail="Notification not found.")
    row.is_read = bool(payload.is_read)
    row.read_at = datetime.now(timezone.utc) if row.is_read else None
    db.add(row)
    db.commit()
    return {"detail": "Notification updated.", "is_read": bool(row.is_read)}


@router.get("/activity")
def activity(
    client_id: int | None = Query(default=None),
    project_id: int | None = Query(default=None),
    task_id: int | None = Query(default=None),
    user_id: int | None = Query(default=None),
    module: str | None = Query(default=None),
    action: str | None = Query(default=None),
    search: str | None = Query(default=None),
    date_from: date | None = Query(default=None),
    date_to: date | None = Query(default=None),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=100, ge=1, le=200),
    ctx: AccessContext = Depends(_require_access("activity_log", "view")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    client = _resolve_client(db, ctx, client_id)
    query = db.query(TeamActivityLog).filter(TeamActivityLog.workspace_id == ctx.workspace.id)
    if client:
        query = query.filter(TeamActivityLog.client_id == client.id)
    else:
        accessible_company_ids = [row.id for row in _team_clients(db, ctx)]
        query = query.filter(or_(TeamActivityLog.client_id.is_(None), TeamActivityLog.client_id.in_(accessible_company_ids or [-1])))
    if project_id is not None:
        query = query.filter(TeamActivityLog.project_id == project_id)
    if task_id is not None:
        query = query.filter(TeamActivityLog.task_id == task_id)
    if user_id is not None:
        query = query.filter(TeamActivityLog.user_id == user_id)
    if module:
        query = query.filter(TeamActivityLog.module == _feature_key(module))
    if action:
        query = query.filter(TeamActivityLog.action == _feature_key(action))
    if search:
        term = f"%{search.strip()}%"
        query = query.filter(or_(TeamActivityLog.detail.ilike(term), TeamActivityLog.description.ilike(term), TeamActivityLog.actor_name.ilike(term)))
    if date_from:
        query = query.filter(TeamActivityLog.created_at >= date_from)
    if date_to:
        query = query.filter(TeamActivityLog.created_at <= date_to)
    rows, pagination = _paginate_query(query.order_by(TeamActivityLog.created_at.desc(), TeamActivityLog.id.desc()), page, page_size)
    client_names = _client_name_map(_team_clients(db, ctx))
    return {"rows": [_serialize_activity(item, client_name=client_names.get(item.client_id or -1)) for item in rows], "pagination": pagination}


def _analytics_admin_guard(ctx: AccessContext) -> None:
    if not _is_workspace_admin(ctx.user):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="TEAM Admin Analytics requires Workspace/Entity Owner/Admin access.")


def _analytics_filtered_projects(
    db: Session,
    ctx: AccessContext,
    *,
    client_id: int | None,
    project_id: int | None,
) -> list[TeamProject]:
    query = _project_query(db, ctx.workspace.id, client_id)
    if project_id:
        query = query.filter(TeamProject.id == project_id)
    return query.order_by(TeamProject.name.asc()).all()


def _analytics_filtered_tasks(
    db: Session,
    ctx: AccessContext,
    *,
    client_id: int | None,
    project_id: int | None,
    user_id: int | None,
    status_value: str | None,
    priority: str | None,
    date_from: date | None,
    date_to: date | None,
) -> list[TeamTask]:
    query = _apply_task_access_filter(_task_query(db, ctx.workspace.id, client_id), ctx)
    if project_id:
        query = query.filter(TeamTask.project_id == project_id)
    if user_id:
        query = query.filter(TeamTask.assignee_id == user_id)
    if status_value:
        query = query.filter(TeamTask.status == _feature_key(status_value))
    if priority:
        query = query.filter(TeamTask.priority == _feature_key(priority))
    if date_from:
        query = query.filter(or_(TeamTask.created_at >= datetime.combine(date_from, time.min, tzinfo=timezone.utc), TeamTask.due_date >= date_from, TeamTask.target_date >= date_from))
    if date_to:
        query = query.filter(or_(TeamTask.created_at <= datetime.combine(date_to, time.max, tzinfo=timezone.utc), TeamTask.due_date <= date_to, TeamTask.target_date <= date_to))
    return query.order_by(TeamTask.updated_at.desc(), TeamTask.id.desc()).all()


def _analytics_filtered_approvals(
    db: Session,
    ctx: AccessContext,
    *,
    client_id: int | None,
    project_id: int | None,
    user_id: int | None,
    date_from: date | None,
    date_to: date | None,
) -> list[TeamApproval]:
    query = db.query(TeamApproval).filter(TeamApproval.workspace_id == ctx.workspace.id)
    if client_id:
        query = query.filter(TeamApproval.company_id == client_id)
    if project_id:
        query = query.filter(TeamApproval.project_id == project_id)
    if user_id:
        query = query.filter(or_(TeamApproval.approver_id == user_id, TeamApproval.requester_id == user_id))
    if date_from:
        query = query.filter(TeamApproval.created_at >= datetime.combine(date_from, time.min, tzinfo=timezone.utc))
    if date_to:
        query = query.filter(TeamApproval.created_at <= datetime.combine(date_to, time.max, tzinfo=timezone.utc))
    return query.order_by(TeamApproval.updated_at.desc(), TeamApproval.id.desc()).all()


def _analytics_filtered_checklist(
    db: Session,
    ctx: AccessContext,
    *,
    client_id: int | None,
    user_id: int | None,
    date_from: date | None,
    date_to: date | None,
) -> list[TeamChecklistOccurrence]:
    query = (
        db.query(TeamChecklistOccurrence)
        .join(TeamChecklistItem, TeamChecklistItem.id == TeamChecklistOccurrence.checklist_item_id)
        .filter(TeamChecklistItem.workspace_id == ctx.workspace.id)
        .filter(TeamChecklistItem.deleted_at.is_(None))
    )
    if client_id:
        query = query.filter(TeamChecklistItem.company_id == client_id)
    if date_from:
        query = query.filter(TeamChecklistOccurrence.occurrence_date >= date_from)
    if date_to:
        query = query.filter(TeamChecklistOccurrence.occurrence_date <= date_to)
    if user_id:
        query = query.join(TeamChecklistAssignment, TeamChecklistAssignment.checklist_item_id == TeamChecklistItem.id).filter(TeamChecklistAssignment.user_id == user_id)
    return query.order_by(TeamChecklistOccurrence.occurrence_date.desc(), TeamChecklistOccurrence.id.desc()).all()


def _analytics_percent(value: int | float, total: int | float) -> float:
    return round((float(value) / float(total)) * 100, 2) if total else 0.0


def _analytics_breakdown(rows: list[Any], attr: str) -> list[dict[str, Any]]:
    grouped: dict[str, int] = {}
    for row in rows:
        key = _feature_key(getattr(row, attr, None) or "unknown")
        grouped[key] = grouped.get(key, 0) + 1
    return [{"label": key, "count": count} for key, count in sorted(grouped.items())]


def _analytics_avg_approval_hours(rows: list[TeamApproval]) -> float:
    durations: list[float] = []
    for row in rows:
        if row.reviewed_at and row.created_at:
            start = row.created_at if row.created_at.tzinfo else row.created_at.replace(tzinfo=timezone.utc)
            end = row.reviewed_at if row.reviewed_at.tzinfo else row.reviewed_at.replace(tzinfo=timezone.utc)
            durations.append(max(0, (end - start).total_seconds() / 3600))
    return round(sum(durations) / len(durations), 2) if durations else 0.0


def _analytics_health(overdue: int, pending_approval: int, open_count: int) -> str:
    if overdue >= 5 or (open_count and overdue / open_count >= 0.35):
        return "critical"
    if overdue or pending_approval >= 3:
        return "attention"
    return "healthy"


def _analytics_payload(
    db: Session,
    ctx: AccessContext,
    *,
    client_id: int | None,
    project_id: int | None,
    user_id: int | None,
    date_from: date | None,
    date_to: date | None,
    status_value: str | None,
    priority: str | None,
) -> dict[str, Any]:
    today = date.today()
    projects = _analytics_filtered_projects(db, ctx, client_id=client_id, project_id=project_id)
    tasks = _analytics_filtered_tasks(db, ctx, client_id=client_id, project_id=project_id, user_id=user_id, status_value=status_value, priority=priority, date_from=date_from, date_to=date_to)
    approvals = _analytics_filtered_approvals(db, ctx, client_id=client_id, project_id=project_id, user_id=user_id, date_from=date_from, date_to=date_to)
    checklist = _analytics_filtered_checklist(db, ctx, client_id=client_id, user_id=user_id, date_from=date_from, date_to=date_to)
    clients = _team_clients(db, ctx)
    client_names = _client_name_map(clients)
    user_ids = list({task.assignee_id for task in tasks if task.assignee_id} | {project.owner_user_id for project in projects if project.owner_user_id})
    user_names = _user_name_map(db, user_ids)
    project_names = _project_name_map(db, ctx.workspace.id)
    team_clients_by_company = {row.company_id: row for row in _visible_team_clients(db, ctx) if row.company_id}
    project_members = db.query(TeamProjectMember).filter(TeamProjectMember.project_id.in_([row.id for row in projects] or [-1])).all()
    members_by_project: dict[int, list[TeamProjectMember]] = {}
    for member in project_members:
        members_by_project.setdefault(member.project_id, []).append(member)

    completed_statuses = {"done", "approved", "closed", "completed"}
    open_statuses = {"open", "todo", "in_progress", "pending_approval", "blocked", "rejected"}
    completed_tasks = [row for row in tasks if _feature_key(row.status) in completed_statuses]
    open_tasks = [row for row in tasks if _feature_key(row.status) in open_statuses]
    overdue_tasks = [row for row in tasks if row.due_date and row.due_date < today and _feature_key(row.status) not in completed_statuses]
    target_overdue_tasks = [row for row in tasks if row.target_date and row.target_date < today and _feature_key(row.status) not in completed_statuses]
    pending_approvals = [row for row in approvals if _feature_key(row.status) in {"pending", "escalated"}]
    checklist_done = [row for row in checklist if row.status in {"confirmed", "late_confirmed"}]
    checklist_completion = _analytics_percent(len(checklist_done), len([row for row in checklist if row.status != "exempt"]))

    project_rows: list[dict[str, Any]] = []
    for project in projects:
        project_tasks = [task for task in tasks if task.project_id == project.id]
        total = len(project_tasks)
        done = len([task for task in project_tasks if _feature_key(task.status) in completed_statuses])
        open_count = len([task for task in project_tasks if _feature_key(task.status) in open_statuses])
        pending = len([task for task in project_tasks if _feature_key(task.status) == "pending_approval"])
        overdue = len([task for task in project_tasks if task.due_date and task.due_date < today and _feature_key(task.status) not in completed_statuses])
        due_compliant = len([task for task in project_tasks if not task.due_date or task.due_date >= today or _feature_key(task.status) in completed_statuses])
        target_compliant = len([task for task in project_tasks if not task.target_date or task.target_date >= today or _feature_key(task.status) in completed_statuses])
        project_rows.append({
            "project_id": project.id,
            "project": project.name,
            "client_id": project.client_id,
            "client": client_names.get(project.client_id or -1),
            "owner": user_names.get(project.owner_user_id or -1),
            "members": len(members_by_project.get(project.id, [])),
            "total_tasks": total,
            "open": open_count,
            "completed": done,
            "pending_approval": pending,
            "overdue": overdue,
            "due_date_compliance_percentage": _analytics_percent(due_compliant, total),
            "target_date_compliance_percentage": _analytics_percent(target_compliant, total),
            "completion_percentage": _analytics_percent(done, total),
            "health": _analytics_health(overdue, pending, open_count),
        })

    user_rows: dict[int, dict[str, Any]] = {}
    for member in project_members:
        bucket = user_rows.setdefault(member.user_id, {"user_id": member.user_id, "user": user_names.get(member.user_id) or f"User {member.user_id}", "role": member.role, "assigned_tasks": 0, "completed_tasks": 0, "open_tasks": 0, "overdue_tasks": 0, "pending_approvals": 0, "checklist_assigned": 0, "checklist_confirmed": 0})
        if bucket.get("role") != "admin" and member.role in {"owner", "admin"}:
            bucket["role"] = member.role
    for task in tasks:
        if not task.assignee_id:
            continue
        bucket = user_rows.setdefault(task.assignee_id, {"user_id": task.assignee_id, "user": user_names.get(task.assignee_id) or task.assignee_name or f"User {task.assignee_id}", "role": "member", "assigned_tasks": 0, "completed_tasks": 0, "open_tasks": 0, "overdue_tasks": 0, "pending_approvals": 0, "checklist_assigned": 0, "checklist_confirmed": 0})
        bucket["assigned_tasks"] += 1
        if _feature_key(task.status) in completed_statuses:
            bucket["completed_tasks"] += 1
        if _feature_key(task.status) in open_statuses:
            bucket["open_tasks"] += 1
        if task.due_date and task.due_date < today and _feature_key(task.status) not in completed_statuses:
            bucket["overdue_tasks"] += 1
    for approval in approvals:
        if approval.approver_id:
            bucket = user_rows.setdefault(approval.approver_id, {"user_id": approval.approver_id, "user": user_names.get(approval.approver_id) or f"User {approval.approver_id}", "role": "member", "assigned_tasks": 0, "completed_tasks": 0, "open_tasks": 0, "overdue_tasks": 0, "pending_approvals": 0, "checklist_assigned": 0, "checklist_confirmed": 0})
            if _feature_key(approval.status) in {"pending", "escalated"}:
                bucket["pending_approvals"] += 1
    checklist_assignments = db.query(TeamChecklistAssignment).filter(TeamChecklistAssignment.checklist_item_id.in_([row.checklist_item_id for row in checklist] or [-1])).all()
    checklist_item_ids_by_user: dict[int, set[int]] = {}
    for assignment in checklist_assignments:
        checklist_item_ids_by_user.setdefault(assignment.user_id, set()).add(assignment.checklist_item_id)
    for assignment_user_id, item_ids in checklist_item_ids_by_user.items():
        bucket = user_rows.setdefault(assignment_user_id, {"user_id": assignment_user_id, "user": user_names.get(assignment_user_id) or f"User {assignment_user_id}", "role": "member", "assigned_tasks": 0, "completed_tasks": 0, "open_tasks": 0, "overdue_tasks": 0, "pending_approvals": 0, "checklist_assigned": 0, "checklist_confirmed": 0})
        assigned_occurrences = [row for row in checklist if row.checklist_item_id in item_ids]
        bucket["checklist_assigned"] += len(assigned_occurrences)
        bucket["checklist_confirmed"] += len([row for row in assigned_occurrences if row.status in {"confirmed", "late_confirmed"}])
    member_rows = []
    for bucket in user_rows.values():
        bucket["completion_rate"] = _analytics_percent(bucket["completed_tasks"] + bucket["checklist_confirmed"], bucket["assigned_tasks"] + bucket["checklist_assigned"])
        workload = bucket["open_tasks"] + bucket["pending_approvals"] + max(0, bucket["checklist_assigned"] - bucket["checklist_confirmed"])
        bucket["workload_badge"] = "heavy" if workload >= 12 else "balanced" if workload >= 4 else "light"
        member_rows.append(bucket)

    client_rows = []
    for client_row in clients:
        client_tasks = [task for task in tasks if task.client_id == client_row.id]
        client_projects = [project for project in projects if project.client_id == client_row.id]
        team_client = team_clients_by_company.get(client_row.id)
        client_checklist = [row for row in checklist if team_client and row.client_id == team_client.id]
        client_rows.append({
            "client_id": client_row.id,
            "client": client_names.get(client_row.id),
            "projects": len(client_projects),
            "tasks": len(client_tasks),
            "open_tasks": len([task for task in client_tasks if _feature_key(task.status) in open_statuses]),
            "overdue_tasks": len([task for task in client_tasks if task.due_date and task.due_date < today and _feature_key(task.status) not in completed_statuses]),
            "checklist_completion_percentage": _analytics_percent(len([row for row in client_checklist if row.status in {"confirmed", "late_confirmed"}]), len([row for row in client_checklist if row.status != "exempt"])),
        })

    approval_aging = []
    for row in pending_approvals:
        created_at = row.created_at if row.created_at and row.created_at.tzinfo else (row.created_at.replace(tzinfo=timezone.utc) if row.created_at else _now_utc())
        approval_aging.append({"approval_id": row.id, "task_id": row.task_id, "project_id": row.project_id, "client_id": row.company_id, "status": row.status, "age_hours": round((_now_utc() - created_at).total_seconds() / 3600, 2)})

    task_rows = [_serialize_task(task, client_name=client_names.get(task.client_id or -1), project_name=project_names.get(task.project_id or -1), assignee_name=user_names.get(task.assignee_id or -1)) for task in tasks[:250]]
    summary = {
        "total_projects": len(projects),
        "active_projects": len([row for row in projects if row.status == "active"]),
        "total_tasks": len(tasks),
        "completed_tasks": len(completed_tasks),
        "open_tasks": len(open_tasks),
        "overdue_tasks": len(overdue_tasks),
        "pending_approvals": len(pending_approvals),
        "approval_average_time_hours": _analytics_avg_approval_hours(approvals),
        "checklist_completion_percentage": checklist_completion,
    }
    return {
        "summary": summary,
        "client_workload": client_rows,
        "user_workload": sorted(member_rows, key=lambda row: row["user"]),
        "projects": project_rows,
        "team_members": sorted(member_rows, key=lambda row: row["user"]),
        "tasks": {
            "rows": task_rows,
            "status_breakdown": _analytics_breakdown(tasks, "status"),
            "stage_breakdown": _analytics_breakdown(tasks, "stage"),
            "priority_breakdown": _analytics_breakdown(tasks, "priority"),
            "due_date_overdue": len(overdue_tasks),
            "target_date_overdue": len(target_overdue_tasks),
            "recently_completed": [_serialize_task(task, client_name=client_names.get(task.client_id or -1), project_name=project_names.get(task.project_id or -1), assignee_name=user_names.get(task.assignee_id or -1)) for task in sorted(completed_tasks, key=lambda row: row.updated_at or row.created_at, reverse=True)[:10]],
            "completed_late": len([task for task in completed_tasks if task.due_date and task.completed_at and task.completed_at.date() > task.due_date]),
            "reopened_rejected": len([task for task in tasks if _feature_key(task.status) == "rejected"]),
        },
        "approvals": {
            "pending": len([row for row in approvals if row.status == "pending"]),
            "approved": len([row for row in approvals if row.status == "approved"]),
            "rejected": len([row for row in approvals if row.status == "rejected"]),
            "escalated": len([row for row in approvals if row.status == "escalated"]),
            "average_time_hours": _analytics_avg_approval_hours(approvals),
            "aging": approval_aging,
        },
        "clients": client_rows,
        "checklist": {
            "total_occurrences": len(checklist),
            "pending": len([row for row in checklist if row.status == "pending"]),
            "confirmed": len([row for row in checklist if row.status == "confirmed"]),
            "missed": len([row for row in checklist if row.status == "missed"]),
            "late_confirmed": len([row for row in checklist if row.status == "late_confirmed"]),
            "exempt": len([row for row in checklist if row.status == "exempt"]),
            "completion_percentage": checklist_completion,
        },
    }


@router.get("/analytics")
def analytics(
    client_id: int | None = Query(default=None),
    project_id: int | None = Query(default=None),
    user_id: int | None = Query(default=None),
    date_from: date | None = Query(default=None),
    date_to: date | None = Query(default=None),
    status_filter: str | None = Query(default=None, alias="status"),
    priority: str | None = Query(default=None),
    ctx: AccessContext = Depends(_require_access("admin_analytics", "view")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    _analytics_admin_guard(ctx)
    client = _resolve_client(db, ctx, client_id)
    return _analytics_payload(db, ctx, client_id=client.id if client else None, project_id=project_id, user_id=user_id, date_from=date_from, date_to=date_to, status_value=status_filter, priority=priority)


@router.get("/analytics/export/csv")
def analytics_export_csv(
    table: str = Query(default="projects"),
    client_id: int | None = Query(default=None),
    project_id: int | None = Query(default=None),
    user_id: int | None = Query(default=None),
    date_from: date | None = Query(default=None),
    date_to: date | None = Query(default=None),
    status_filter: str | None = Query(default=None, alias="status"),
    priority: str | None = Query(default=None),
    ctx: AccessContext = Depends(_require_access("admin_analytics", "export")),
    db: Session = Depends(get_db),
) -> StreamingResponse:
    _analytics_admin_guard(ctx)
    client = _resolve_client(db, ctx, client_id)
    payload = _analytics_payload(db, ctx, client_id=client.id if client else None, project_id=project_id, user_id=user_id, date_from=date_from, date_to=date_to, status_value=status_filter, priority=priority)
    normalized_table = _feature_key(table)
    if normalized_table == "team_members":
        rows = payload["team_members"]
    elif normalized_table == "tasks":
        rows = payload["tasks"]["rows"]
    elif normalized_table == "approvals":
        rows = payload["approvals"]["aging"]
    elif normalized_table == "clients":
        rows = payload["clients"]
    elif normalized_table == "checklist":
        rows = [payload["checklist"]]
    else:
        rows = payload["projects"]
    return _csv_response(f"team_admin_{normalized_table}.csv", rows)


@router.get("/settings")
def get_settings(
    ctx: AccessContext = Depends(_require_access("team_settings", "view")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    return {"settings": _get_settings(db, ctx.workspace.id)}


@router.patch("/settings")
def update_settings(
    payload: SettingsUpdate,
    ctx: AccessContext = Depends(_require_access("team_settings", "configure")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    settings = _set_settings(db, ctx.workspace.id, payload.model_dump(exclude_unset=True))
    db.commit()
    return {"detail": "TEAM settings updated.", "settings": settings}


@router.post("/automation/run")
def run_team_automation(
    payload: TeamAutomationRunPayload,
    ctx: AccessContext = Depends(_require_access("team_settings", "configure")),
) -> dict[str, Any]:
    job = _feature_key(payload.job or "all")
    if job == "all":
        return run_all_team_automation_jobs()
    if job not in TEAM_AUTOMATION_JOBS:
        raise HTTPException(status_code=422, detail=f"Unknown TEAM automation job. Allowed: all, {', '.join(sorted(TEAM_AUTOMATION_JOBS))}.")
    return run_team_automation_job(job)


@router.get("/saved-views")
def saved_views(
    client_id: int | None = Query(default=None),
    ctx: AccessContext = Depends(_require_access("saved_views", "view")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    client = _resolve_client(db, ctx, client_id)
    query = db.query(TeamSavedView).filter(TeamSavedView.workspace_id == ctx.workspace.id)
    if client:
        query = query.filter(TeamSavedView.client_id == client.id)
    rows = query.order_by(TeamSavedView.created_at.desc(), TeamSavedView.id.desc()).all()
    client_names = _client_name_map(_team_clients(db, ctx))
    return {"rows": [_serialize_saved_view(item, client_name=client_names.get(item.client_id or -1)) for item in rows]}


@router.post("/saved-views", status_code=status.HTTP_201_CREATED)
def create_saved_view(
    payload: SavedViewCreate,
    ctx: AccessContext = Depends(_require_access("saved_views", "create")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    client = _resolve_client(db, ctx, payload.client_id)
    actor_name = _clean(ctx.user.full_name or ctx.user.username or ctx.user.email) or "EDOX User"
    module_key = _feature_key(payload.feature_key)
    if payload.is_default:
        db.query(TeamSavedView).filter(TeamSavedView.workspace_id == ctx.workspace.id, TeamSavedView.user_id == ctx.user.id, TeamSavedView.module == module_key).update({"is_default": False})
    row = TeamSavedView(
        workspace_id=ctx.workspace.id,
        company_id=client.id if client else None,
        client_id=client.id if client else None,
        feature_key=module_key,
        name=_clean(payload.name),
        user_id=ctx.user.id,
        view_name=_clean(payload.name),
        module=module_key,
        filters_json=payload.filters_json or {},
        filters=payload.filters_json or {},
        sorting=payload.sorting or {},
        grouping=payload.grouping or {},
        columns_json=_clean_list(payload.columns),
        is_default=bool(payload.is_default),
        created_by=actor_name,
    )
    db.add(row)
    db.flush()
    _log_activity(
        db,
        workspace_id=ctx.workspace.id,
        company_id=client.id if client else None,
        client_id=client.id if client else None,
        user_id=ctx.user.id,
        feature_key="saved_views",
        action="created",
        detail=f"Saved view '{row.name}' created.",
        module="saved_views",
        metadata={"saved_view_id": row.id},
        actor_name=actor_name,
    )
    db.commit()
    db.refresh(row)
    return _serialize_saved_view(row, client_name=client.display_name if client else None)


@router.get("/share-links")
def share_links(
    client_id: int | None = Query(default=None),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=100, ge=1, le=200),
    ctx: AccessContext = Depends(_require_access("share_links", "view")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    client = _resolve_client(db, ctx, client_id)
    query = db.query(TeamShareLink).filter(TeamShareLink.workspace_id == ctx.workspace.id)
    if client:
        query = query.filter(TeamShareLink.client_id == client.id)
    if not can_perform_team_action(ctx.user, "share_links.view_all"):
        assert_team_action(ctx.user, "share_links.view_own", TeamPermissionContext(is_own_record=True))
        query = query.filter(
            TeamShareLink.created_by.in_(
                [
                    str(ctx.user.id),
                    _clean(ctx.user.email),
                    _clean(ctx.user.username),
                    _clean(ctx.user.full_name),
                ]
            )
        )
    rows, pagination = _paginate_query(query.order_by(TeamShareLink.created_at.desc(), TeamShareLink.id.desc()), page, page_size)
    client_names = _client_name_map(_team_clients(db, ctx))
    return {"rows": [_serialize_share_link(item, client_name=client_names.get(item.client_id or -1)) for item in rows], "pagination": pagination}


@router.post("/share-links", status_code=status.HTTP_201_CREATED)
def create_share_link(
    payload: ShareLinkAdvancedCreate,
    ctx: AccessContext = Depends(_require_access("share_links", "create")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    client = _resolve_client(db, ctx, payload.client_id)
    actor_name = _clean(ctx.user.full_name or ctx.user.username or ctx.user.email) or "EDOX User"
    token = secrets.token_urlsafe(8)
    protection = _feature_key(payload.protection) or "open"
    if protection not in {"open", "password"}:
        raise HTTPException(status_code=422, detail="Unsupported share link protection.")
    expires_at = _validate_future_datetime(payload.expires_at, field_name="expires_at")
    password_hash = None
    if protection == "password":
        if len(_clean(payload.password)) < 8:
            raise HTTPException(status_code=422, detail="Password-protected share links require a password with at least 8 characters.")
        password_hash = hash_password(_clean(payload.password))
    if not payload.task_ids:
        raise HTTPException(status_code=422, detail="At least one task is required.")
    task_ids: list[int] = []
    for task_id in payload.task_ids:
        task = _resolve_task(db, ctx, task_id)
        if client and task.client_id != client.id:
            raise HTTPException(status_code=422, detail="Selected tasks must belong to the selected client.")
        task_ids.append(task.id)
    allowed_columns = _sanitize_columns(
        payload.allowed_columns,
        can_view_restricted=can_perform_team_action(ctx.user, "share_links.restricted_columns.use"),
    )
    if not allowed_columns:
        raise HTTPException(status_code=422, detail="At least one allowed column is required.")
    row = TeamShareLink(
        workspace_id=ctx.workspace.id,
        company_id=client.id if client else None,
        client_id=client.id if client else None,
        feature_key=_feature_key(payload.feature_key),
        label=_clean(payload.label),
        name=_clean(payload.label),
        target_path=_clean(payload.target_path) or f"/team/share/{token.lower()}",
        token=token,
        slug=token.lower(),
        status="active",
        task_ids=task_ids,
        allowed_columns=allowed_columns,
        protection=protection,
        password_hash=password_hash,
        expires_at=expires_at,
        created_by=str(ctx.user.id),
    )
    db.add(row)
    db.flush()
    _log_activity(
        db,
        workspace_id=ctx.workspace.id,
        company_id=client.id if client else None,
        client_id=client.id if client else None,
        user_id=ctx.user.id,
        feature_key="share_links",
        action="created",
        detail=f"Share link '{row.label}' created.",
        module="share_links",
        metadata={"share_link_id": row.id},
        actor_name=actor_name,
    )
    _create_notification(
        db,
        workspace_id=ctx.workspace.id,
        company_id=client.id if client else None,
        client_id=client.id if client else None,
        user_id=ctx.user.id,
        title="Share link created",
        message=f"{actor_name} created share link '{row.label}'.",
        category="share_links",
        action_url="/team/share-links",
        metadata={"share_link_id": row.id},
    )
    db.commit()
    db.refresh(row)
    return _serialize_share_link(row, client_name=client.display_name if client else None)


@router.get("/search")
def search(
    q: str = Query(min_length=1),
    client_id: int | None = Query(default=None),
    ctx: AccessContext = Depends(_require_access("global_search", "view")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    client = _resolve_client(db, ctx, client_id)
    term = f"%{q.strip()}%"
    project_query = _project_query(db, ctx.workspace.id, client.id if client else None).filter(
        or_(TeamProject.name.ilike(term), TeamProject.description.ilike(term))
    )
    task_query = _apply_task_access_filter(_task_query(db, ctx.workspace.id, client.id if client else None), ctx).filter(
        or_(TeamTask.title.ilike(term), TeamTask.description.ilike(term), TeamTask.task_code.ilike(term))
    )
    client_query = db.query(TeamClient).filter(TeamClient.workspace_id == ctx.workspace.id, TeamClient.deleted_at.is_(None)).filter(
        or_(TeamClient.client_name.ilike(term), TeamClient.client_code.ilike(term), TeamClient.legal_name.ilike(term))
    )
    if client:
        client_query = client_query.filter(TeamClient.company_id == client.id)
    approval_query = db.query(TeamApproval).filter(TeamApproval.workspace_id == ctx.workspace.id).filter(
        or_(TeamApproval.reason.ilike(term), TeamApproval.status.ilike(term), TeamApproval.approval_type.ilike(term))
    )
    checklist_query = db.query(TeamChecklistItem).filter(TeamChecklistItem.workspace_id == ctx.workspace.id, TeamChecklistItem.deleted_at.is_(None)).filter(
        or_(TeamChecklistItem.title.ilike(term), TeamChecklistItem.description.ilike(term), TeamChecklistItem.category.ilike(term))
    )
    if client:
        approval_query = approval_query.filter(TeamApproval.company_id == client.id)
        checklist_query = checklist_query.filter(TeamChecklistItem.company_id == client.id)
    chat_query = db.query(TeamChatMessage).filter(TeamChatMessage.workspace_id == ctx.workspace.id).filter(
        TeamChatMessage.message.ilike(term)
    )
    member_thread_ids = [
        row.thread_id
        for row in db.query(TeamChatThreadMember.thread_id)
        .join(TeamChatThread, TeamChatThread.id == TeamChatThreadMember.thread_id)
        .filter(TeamChatThread.workspace_id == ctx.workspace.id)
        .filter(TeamChatThreadMember.user_id == ctx.user.id)
        .all()
    ]
    if not _is_admin_like(ctx.user):
        chat_query = chat_query.filter(TeamChatMessage.thread_id.in_(member_thread_ids or [-1]))
    if client:
        chat_query = chat_query.filter(TeamChatMessage.client_id == client.id)

    client_names = _client_name_map(_team_clients(db, ctx))
    project_names = _project_name_map(db, ctx.workspace.id)
    return {
        "rows": [
            *[
                {
                    "kind": "project",
                    **_serialize_project(
                        item,
                        client_name=client_names.get(item.client_id or -1),
                        task_count=0,
                    ),
                }
                for item in project_query.order_by(TeamProject.updated_at.desc(), TeamProject.id.desc()).limit(10).all()
            ],
            *[
                {
                    "kind": "task",
                    **_serialize_task(
                        item,
                        client_name=client_names.get(item.client_id or -1),
                        project_name=project_names.get(item.project_id or -1),
                    ),
                }
                for item in task_query.order_by(TeamTask.updated_at.desc(), TeamTask.id.desc()).limit(10).all()
            ],
            *[
                {
                    "kind": "client",
                    "id": item.id,
                    "client_id": item.company_id,
                    "client_name": item.client_name,
                    "title": item.client_name,
                    "message": item.legal_name,
                    "created_at": item.created_at,
                    "updated_at": item.updated_at,
                }
                for item in client_query.order_by(TeamClient.updated_at.desc(), TeamClient.id.desc()).limit(10).all()
            ],
            *[
                {
                    "kind": "chat",
                    **_serialize_chat(
                        item,
                        client_name=client_names.get(item.client_id or -1),
                    ),
                }
                for item in chat_query.order_by(TeamChatMessage.created_at.desc(), TeamChatMessage.id.desc()).limit(10).all()
            ],
            *[
                {
                    "kind": "approval",
                    "id": item.id,
                    "client_id": item.company_id,
                    "client_name": client_names.get(item.company_id or -1),
                    "title": f"Approval {item.id}",
                    "message": item.reason or item.status,
                    "project_name": project_names.get(item.project_id or -1),
                    "created_at": item.created_at,
                    "updated_at": item.updated_at,
                }
                for item in approval_query.order_by(TeamApproval.updated_at.desc(), TeamApproval.id.desc()).limit(10).all()
            ],
            *[
                {
                    "kind": "checklist",
                    "id": item.id,
                    "client_id": item.company_id,
                    "client_name": client_names.get(item.company_id or -1),
                    "title": item.title,
                    "message": item.description or item.category,
                    "created_at": item.created_at,
                    "updated_at": item.updated_at,
                }
                for item in checklist_query.order_by(TeamChecklistItem.updated_at.desc(), TeamChecklistItem.id.desc()).limit(10).all()
            ],
        ]
    }


@router.get("/search/recent-items")
def recent_search_items(
    ctx: AccessContext = Depends(_require_access("global_search", "view")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    clients = _client_name_map(_team_clients(db, ctx))
    project_names = _project_name_map(db, ctx.workspace.id)
    recent_projects = (
        db.query(TeamProject)
        .filter(TeamProject.workspace_id == ctx.workspace.id)
        .filter(TeamProject.deleted_at.is_(None))
        .order_by(TeamProject.updated_at.desc(), TeamProject.id.desc())
        .limit(5)
        .all()
    )
    recent_tasks = (
        db.query(TeamTask)
        .filter(TeamTask.workspace_id == ctx.workspace.id)
        .filter(TeamTask.deleted_at.is_(None))
        .order_by(TeamTask.updated_at.desc(), TeamTask.id.desc())
        .limit(5)
        .all()
    )
    return {
        "rows": [
            *[
                {"kind": "project", **_serialize_project(item, client_name=clients.get(item.client_id or -1), task_count=0)}
                for item in recent_projects
            ],
            *[
                {
                    "kind": "task",
                    **_serialize_task(
                        item,
                        client_name=clients.get(item.client_id or -1),
                        project_name=project_names.get(item.project_id or -1),
                    ),
                }
                for item in recent_tasks
            ],
        ]
    }


@router.get("/clients/dropdown")
def team_client_dropdown(
    search: str | None = Query(default=None),
    ctx: AccessContext = Depends(_require_access("clients", "view")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    team_rows = [
        row
        for row in _visible_team_clients(db, ctx)
        if row.status == "active" and row.company_id
    ]
    if search:
        term = search.strip().lower()
        team_rows = [row for row in team_rows if term in _clean(row.client_name).lower()]
    if team_rows:
        return {
            "rows": [
                {
                    "id": row.company_id,
                    "team_client_id": row.id,
                    "company_id": row.company_id,
                    "label": row.client_name,
                    "client_code": row.client_code,
                }
                for row in team_rows
            ]
        }
    companies = _team_clients(db, ctx)
    if search:
        term = search.strip().lower()
        companies = [row for row in companies if term in _clean(row.display_name).lower()]
    return {
        "rows": [
            {"id": row.id, "label": row.display_name or row.tally_company_name, "client_code": row.entity_code}
            for row in companies
        ]
    }


@router.get("/clients/{client_record_id}")
def team_client_detail(
    client_record_id: int,
    ctx: AccessContext = Depends(_require_access("clients", "view")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    row = _resolve_team_client(db, ctx, client_record_id)
    company = db.query(Company).filter(Company.id == row.company_id).first() if row.company_id else None
    owner = db.query(GlobalUser).filter(GlobalUser.id == row.owner_user_id).first() if row.owner_user_id else None
    return {"client": _serialize_team_client(row, company=company, owner=owner)}


@router.post("/clients", status_code=status.HTTP_201_CREATED)
def create_team_client(
    payload: TeamClientCreate,
    ctx: AccessContext = Depends(_require_access("clients", "create")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    company = _resolve_client(db, ctx, payload.company_id) if payload.company_id else None
    owner = _resolve_user(db, payload.owner_user_id, ctx) if payload.owner_user_id else None
    row = TeamClient(
        workspace_id=ctx.workspace.id,
        company_id=company.id if company else None,
        client_code=generate_team_client_code(db, workspace_id=ctx.workspace.id, company_id=company.id if company else None),
        client_name=_clean(payload.client_name),
        legal_name=_clean(payload.legal_name) or None,
        gstin=_clean_gstin(payload.gstin),
        pan=_clean_pan(payload.pan),
        email=_clean_email(payload.email),
        phone=_clean(payload.phone) or None,
        billing_address=_clean(payload.billing_address) or None,
        shipping_address=_clean(payload.shipping_address) or None,
        payment_terms=_clean(payload.payment_terms) or None,
        client_group=_clean(payload.client_group) or None,
        series_no=payload.series_no,
        tags=_clean_list(payload.tags),
        owner_user_id=owner.id if owner else None,
        status=_feature_key(payload.status) or "active",
        notes=_clean(payload.notes) or None,
        created_by=ctx.user.id,
        updated_by=ctx.user.id,
    )
    db.add(row)
    db.flush()
    _log_activity(
        db,
        workspace_id=ctx.workspace.id,
        company_id=company.id if company else None,
        client_id=company.id if company else None,
        user_id=ctx.user.id,
        feature_key="clients",
        action="created",
        detail=f"TEAM client '{row.client_name}' created.",
        module="clients",
        metadata={"team_client_id": row.id},
        actor_name=ctx.user.full_name,
    )
    db.commit()
    db.refresh(row)
    return {"client": _serialize_team_client(row, company=company, owner=owner)}


@router.put("/clients/{client_record_id}")
def update_team_client(
    client_record_id: int,
    payload: TeamClientUpdate,
    ctx: AccessContext = Depends(_require_access("clients", "edit")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    row = _resolve_team_client(db, ctx, client_record_id)
    company = _resolve_client(db, ctx, payload.company_id) if payload.company_id else None
    owner: GlobalUser | None = None
    if payload.client_name is not None:
        row.client_name = _clean(payload.client_name)
    if payload.legal_name is not None:
        row.legal_name = _clean(payload.legal_name) or None
    if payload.gstin is not None:
        row.gstin = _clean_gstin(payload.gstin)
    if payload.pan is not None:
        row.pan = _clean_pan(payload.pan)
    if payload.email is not None:
        row.email = _clean_email(payload.email)
    if payload.phone is not None:
        row.phone = _clean(payload.phone) or None
    if payload.billing_address is not None:
        row.billing_address = _clean(payload.billing_address) or None
    if payload.shipping_address is not None:
        row.shipping_address = _clean(payload.shipping_address) or None
    if payload.payment_terms is not None:
        row.payment_terms = _clean(payload.payment_terms) or None
    if payload.client_group is not None:
        row.client_group = _clean(payload.client_group) or None
    if payload.series_no is not None:
        row.series_no = payload.series_no
    if payload.tags is not None:
        row.tags = _clean_list(payload.tags)
    if payload.owner_user_id is not None:
        owner = _resolve_user(db, payload.owner_user_id, ctx) if payload.owner_user_id else None
        row.owner_user_id = owner.id if owner else None
    if payload.status is not None:
        row.status = _feature_key(payload.status) or row.status
    if payload.notes is not None:
        row.notes = _clean(payload.notes) or None
    if payload.company_id is not None:
        row.company_id = company.id if company else None
    row.updated_by = ctx.user.id
    db.add(row)
    _log_activity(
        db,
        workspace_id=ctx.workspace.id,
        company_id=row.company_id,
        client_id=row.company_id,
        user_id=ctx.user.id,
        feature_key="clients",
        action="updated",
        detail=f"TEAM client '{row.client_name}' updated.",
        module="clients",
        metadata={"team_client_id": row.id},
        actor_name=ctx.user.full_name,
    )
    db.commit()
    resolved_company = company or (db.query(Company).filter(Company.id == row.company_id).first() if row.company_id else None)
    resolved_owner = owner or (db.query(GlobalUser).filter(GlobalUser.id == row.owner_user_id).first() if row.owner_user_id else None)
    return {"client": _serialize_team_client(row, company=resolved_company, owner=resolved_owner)}


@router.delete("/clients/{client_record_id}")
def delete_team_client(
    client_record_id: int,
    ctx: AccessContext = Depends(_require_access("clients", "delete")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    row = _resolve_team_client(db, ctx, client_record_id)
    row.deleted_at = _now_utc()
    row.status = "inactive"
    row.updated_by = ctx.user.id
    db.add(row)
    _log_activity(
        db,
        workspace_id=ctx.workspace.id,
        company_id=row.company_id,
        client_id=row.company_id,
        user_id=ctx.user.id,
        feature_key="clients",
        action="deleted",
        detail=f"TEAM client '{row.client_name}' deleted.",
        module="clients",
        metadata={"team_client_id": row.id},
        actor_name=ctx.user.full_name,
    )
    db.commit()
    return {"detail": "TEAM client deleted."}


@router.patch("/clients/{client_record_id}/status")
def update_team_client_status(
    client_record_id: int,
    payload: TeamClientStatusPayload,
    ctx: AccessContext = Depends(_require_access("clients", "edit")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    row = _resolve_team_client(db, ctx, client_record_id)
    row.status = "active" if payload.is_active else "inactive"
    row.updated_by = ctx.user.id
    db.add(row)
    db.commit()
    return {"detail": "TEAM client status updated.", "status": row.status}


@router.get("/projects/{project_id}")
def project_detail(
    project_id: int,
    ctx: AccessContext = Depends(_require_access("projects", "view")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    project = _resolve_project(db, ctx, project_id)
    task_rows = (
        _apply_task_access_filter(_task_query(db, ctx.workspace.id), ctx)
        .filter(TeamTask.project_id == project.id)
        .order_by(TeamTask.updated_at.desc(), TeamTask.id.desc())
        .all()
    )
    task_count = len(task_rows)
    members = db.query(TeamProjectMember).filter(TeamProjectMember.project_id == project.id).order_by(TeamProjectMember.id.asc()).all()
    links = db.query(TeamProjectClient).filter(TeamProjectClient.project_id == project.id).order_by(TeamProjectClient.id.asc()).all()
    approval_rows = (
        db.query(TeamApproval)
        .filter(TeamApproval.workspace_id == ctx.workspace.id)
        .filter(TeamApproval.project_id == project.id)
        .order_by(TeamApproval.updated_at.desc(), TeamApproval.id.desc())
        .all()
    )
    activity_rows = (
        db.query(TeamActivityLog)
        .filter(TeamActivityLog.workspace_id == ctx.workspace.id)
        .filter(or_(TeamActivityLog.project_id == project.id, TeamActivityLog.task_id.in_([item.id for item in task_rows] or [-1])))
        .order_by(TeamActivityLog.created_at.desc(), TeamActivityLog.id.desc())
        .limit(20)
        .all()
    )
    user_map = {row.id: row for row in db.query(GlobalUser).filter(GlobalUser.id.in_([item.user_id for item in members] or [-1])).all()}
    client_map = {row.id: row for row in db.query(TeamClient).filter(TeamClient.id.in_([item.client_id for item in links] or [-1])).all()}
    owner = db.query(GlobalUser).filter(GlobalUser.id == project.owner_user_id).first() if project.owner_user_id else None
    company = db.query(Company).filter(Company.id == project.client_id).first() if project.client_id else None
    project_client_name = company.display_name if company else None
    completed_task_count = len([item for item in task_rows if item.status in {"done", "closed", "approved"}])
    open_task_count = len([item for item in task_rows if item.status not in {"done", "closed", "approved"}])
    pending_approvals_count = len([item for item in approval_rows if item.status == "pending"])
    task_status_breakdown: dict[str, int] = {}
    for task in task_rows:
        task_status_breakdown[task.status] = task_status_breakdown.get(task.status, 0) + 1
    project_attachments = [
        {
            "source_type": "project",
            "source_id": project.id,
            "source_name": project.name,
            "client_id": project.client_id,
            "client_name": project_client_name,
            "file_name": file_name,
            "created_at": project.updated_at or project.created_at,
        }
        for file_name in project.attachments_json or []
    ]
    task_attachments = [
        {
            "source_type": "task",
            "source_id": item.id,
            "source_name": item.title,
            "client_id": item.client_id,
            "client_name": project_client_name,
            "file_name": file_name,
            "created_at": item.updated_at or item.created_at,
        }
        for item in task_rows
        for file_name in item.attachments_json or []
    ]
    settings = _ensure_project_settings(db, project.id)
    return {
        "project": {
            **_serialize_project(
                project,
                client_name=project_client_name,
                task_count=task_count,
            ),
            "owner_name": owner.full_name if owner else None,
            "primary_client_id": project.primary_client_id,
            "primary_client_name": client_map.get(project.primary_client_id or -1).client_name if project.primary_client_id and client_map.get(project.primary_client_id or -1) else project_client_name,
            "members_count": len(members),
            "open_tasks_count": open_task_count,
            "pending_approvals_count": pending_approvals_count,
            "completed_tasks_count": completed_task_count,
            "progress_percentage": min(100, int(round((completed_task_count / max(1, task_count)) * 100))),
            "status_breakdown": [
                {"status": key, "count": count}
                for key, count in sorted(task_status_breakdown.items(), key=lambda item: (-item[1], item[0]))
            ],
            "recent_activity": [
                _serialize_activity(item, client_name=project_client_name)
                for item in activity_rows
            ],
            "approvals": [_serialize_approval(item) for item in approval_rows],
            "attachments": sorted(project_attachments + task_attachments, key=lambda item: item.get("created_at") or "", reverse=True),
            "settings": {
                "admins_can_approve": bool(settings.admins_can_approve),
                "only_owner_approves": bool(settings.only_owner_approves),
                "members_can_create_tasks": bool(settings.members_can_create_tasks),
                "require_rejection_reason": bool(settings.require_rejection_reason),
                "allow_multi_project_links": bool(settings.allow_multi_project_links),
                "auto_approve_owner_tasks": bool(settings.auto_approve_owner_tasks),
                "auto_approve_admin_tasks": bool(settings.auto_approve_admin_tasks),
                "approval_tagged_member_id": settings.approval_tagged_member_id,
                "escalation_enabled": bool(settings.escalation_enabled),
                "escalation_hours": settings.escalation_hours,
                "reminder_interval_hours": settings.reminder_interval_hours,
            },
            "members": [_serialize_project_member(item, user=user_map.get(item.user_id)) for item in members],
            "client_links": [_serialize_project_client_link(item, team_client=client_map.get(item.client_id)) for item in links],
        }
    }


@router.put("/projects/{project_id}")
def update_project(
    project_id: int,
    payload: ProjectUpdate,
    ctx: AccessContext = Depends(_require_access("projects", "edit")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    project = _resolve_project(db, ctx, project_id)
    if payload.name is not None:
        project.name = _clean(payload.name)
        project.project_name = _clean(payload.name)
    if payload.description is not None:
        project.description = _clean(payload.description) or None
    if payload.status is not None:
        project.status = _feature_key(payload.status) or project.status
    if payload.priority is not None:
        project.priority = _feature_key(payload.priority) or project.priority
    if payload.start_date is not None:
        project.start_date = payload.start_date
    if payload.due_date is not None:
        project.due_date = payload.due_date
    if payload.target_date is not None:
        project.target_date = payload.target_date
    if payload.icon is not None:
        project.icon = _clean(payload.icon) or None
    if payload.color is not None:
        project.color = _clean(payload.color) or None
    if payload.attachments is not None:
        project.attachments_json = _clean_list(payload.attachments)
    project.updated_by = ctx.user.id
    db.add(project)
    _log_activity(
        db,
        workspace_id=ctx.workspace.id,
        company_id=project.client_id,
        client_id=project.client_id,
        project_id=project.id,
        user_id=ctx.user.id,
        feature_key="projects",
        action="updated",
        detail=f"Project '{project.name}' updated.",
        module="projects",
        metadata={"project_id": project.id},
        actor_name=ctx.user.full_name,
    )
    db.commit()
    owner = db.query(GlobalUser).filter(GlobalUser.id == project.owner_user_id).first() if project.owner_user_id else None
    primary_team_client = db.query(TeamClient).filter(TeamClient.id == project.primary_client_id).first() if project.primary_client_id else None
    return {
        "project": {
            **_serialize_project(project, client_name=None, task_count=db.query(TeamTask.id).filter(TeamTask.project_id == project.id, TeamTask.deleted_at.is_(None)).count()),
            "owner_name": owner.full_name if owner else None,
            "primary_client_id": project.primary_client_id,
            "primary_client_name": primary_team_client.client_name if primary_team_client else None,
        }
    }


@router.delete("/projects/{project_id}")
def delete_project(
    project_id: int,
    ctx: AccessContext = Depends(_require_access("projects", "delete")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    project = _resolve_project(db, ctx, project_id)
    project.deleted_at = _now_utc()
    project.updated_by = ctx.user.id
    db.add(project)
    db.commit()
    return {"detail": "Project deleted."}


@router.patch("/projects/{project_id}/archive")
def archive_project(
    project_id: int,
    ctx: AccessContext = Depends(_require_access("projects", "edit")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    project = _resolve_project(db, ctx, project_id)
    project.archived_at = _now_utc()
    project.status = "archived"
    project.updated_by = ctx.user.id
    db.add(project)
    db.commit()
    return {"detail": "Project archived."}


@router.patch("/projects/{project_id}/unarchive")
def unarchive_project(
    project_id: int,
    ctx: AccessContext = Depends(_require_access("projects", "edit")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    project = _resolve_project(db, ctx, project_id)
    project.archived_at = None
    project.status = "active"
    project.updated_by = ctx.user.id
    db.add(project)
    db.commit()
    return {"detail": "Project unarchived."}


@router.post("/projects/{project_id}/members", status_code=status.HTTP_201_CREATED)
def add_project_member(
    project_id: int,
    payload: ProjectMemberPayload,
    ctx: AccessContext = Depends(_require_access("projects", "edit")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    project = _resolve_project(db, ctx, project_id)
    user = _resolve_user(db, payload.user_id, ctx)
    existing = (
        db.query(TeamProjectMember)
        .filter(TeamProjectMember.project_id == project.id)
        .filter(TeamProjectMember.user_id == user.id)
        .first()
    )
    if existing:
        existing.role = _feature_key(payload.role) or existing.role
        db.add(existing)
        db.commit()
        return {"member": _serialize_project_member(existing, user=user)}
    row = TeamProjectMember(project_id=project.id, user_id=user.id, role=_feature_key(payload.role) or "member")
    db.add(row)
    db.commit()
    db.refresh(row)
    return {"member": _serialize_project_member(row, user=user)}


@router.put("/projects/{project_id}/members/{member_id}")
def update_project_member_role(
    project_id: int,
    member_id: int,
    payload: ProjectMemberPayload,
    ctx: AccessContext = Depends(_require_access("projects", "edit")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    _resolve_project(db, ctx, project_id)
    member = db.query(TeamProjectMember).filter(TeamProjectMember.project_id == project_id, TeamProjectMember.id == member_id).first()
    if not member:
        raise HTTPException(status_code=404, detail="Project member not found.")
    member.role = _feature_key(payload.role) or member.role
    db.add(member)
    db.commit()
    user = db.query(GlobalUser).filter(GlobalUser.id == member.user_id).first()
    return {"member": _serialize_project_member(member, user=user)}


@router.delete("/projects/{project_id}/members/{member_id}")
def remove_project_member(
    project_id: int,
    member_id: int,
    ctx: AccessContext = Depends(_require_access("projects", "edit")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    _resolve_project(db, ctx, project_id)
    member = db.query(TeamProjectMember).filter(TeamProjectMember.project_id == project_id, TeamProjectMember.id == member_id).first()
    if not member:
        raise HTTPException(status_code=404, detail="Project member not found.")
    db.delete(member)
    db.commit()
    return {"detail": "Project member removed."}


@router.post("/projects/{project_id}/clients", status_code=status.HTTP_201_CREATED)
def link_project_client(
    project_id: int,
    payload: ProjectClientLinkPayload,
    ctx: AccessContext = Depends(_require_access("projects", "edit")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    project = _resolve_project(db, ctx, project_id)
    team_client = _resolve_team_client(db, ctx, payload.team_client_id)
    row = (
        db.query(TeamProjectClient)
        .filter(TeamProjectClient.project_id == project.id)
        .filter(TeamProjectClient.client_id == team_client.id)
        .first()
    )
    if payload.is_primary:
        db.query(TeamProjectClient).filter(TeamProjectClient.project_id == project.id).update({"is_primary": False})
        project.primary_client_id = team_client.id
        if team_client.company_id:
            project.client_id = team_client.company_id
            project.company_id = team_client.company_id
    if row is None:
        row = TeamProjectClient(project_id=project.id, client_id=team_client.id, is_primary=payload.is_primary, role=_clean(payload.role) or None)
    else:
        row.role = _clean(payload.role) or None
        row.is_primary = bool(payload.is_primary)
    db.add(row)
    db.add(project)
    db.commit()
    db.refresh(row)
    return {"link": _serialize_project_client_link(row, team_client=team_client)}


@router.delete("/projects/{project_id}/clients/{link_id}")
def unlink_project_client(
    project_id: int,
    link_id: int,
    ctx: AccessContext = Depends(_require_access("projects", "edit")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    project = _resolve_project(db, ctx, project_id)
    row = db.query(TeamProjectClient).filter(TeamProjectClient.project_id == project_id, TeamProjectClient.id == link_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Project client link not found.")
    if row.is_primary or int(project.primary_client_id or 0) == int(row.client_id):
        project.primary_client_id = None
        db.add(project)
    db.delete(row)
    db.commit()
    return {"detail": "Project client unlinked."}


@router.patch("/projects/{project_id}/primary-client")
def set_project_primary_client(
    project_id: int,
    payload: ProjectPrimaryClientPayload,
    ctx: AccessContext = Depends(_require_access("projects", "edit")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    project = _resolve_project(db, ctx, project_id)
    team_client = _resolve_team_client(db, ctx, payload.team_client_id)
    db.query(TeamProjectClient).filter(TeamProjectClient.project_id == project.id).update({"is_primary": False})
    link = (
        db.query(TeamProjectClient)
        .filter(TeamProjectClient.project_id == project.id, TeamProjectClient.client_id == team_client.id)
        .first()
    )
    if link is None:
        link = TeamProjectClient(project_id=project.id, client_id=team_client.id, is_primary=True)
        db.add(link)
    else:
        link.is_primary = True
    project.primary_client_id = team_client.id
    if team_client.company_id:
        project.client_id = team_client.company_id
        project.company_id = team_client.company_id
    db.add(project)
    db.commit()
    return {"detail": "Primary client updated."}


@router.get("/projects/{project_id}/settings")
def get_project_settings(
    project_id: int,
    ctx: AccessContext = Depends(_require_access("team_settings", "view")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    project = _resolve_project(db, ctx, project_id)
    row = _ensure_project_settings(db, project_id)
    return {
        "settings": {
            "admins_can_approve": bool(row.admins_can_approve),
            "only_owner_approves": bool(row.only_owner_approves),
            "members_can_create_tasks": bool(row.members_can_create_tasks),
            "require_rejection_reason": bool(row.require_rejection_reason),
            "allow_multi_project_links": bool(row.allow_multi_project_links),
            "auto_approve_owner_tasks": bool(row.auto_approve_owner_tasks),
            "auto_approve_admin_tasks": bool(row.auto_approve_admin_tasks),
            "approval_tagged_member_id": row.approval_tagged_member_id,
            "escalation_enabled": bool(row.escalation_enabled),
            "escalation_hours": row.escalation_hours,
            "reminder_interval_hours": row.reminder_interval_hours,
        }
    }


@router.put("/projects/{project_id}/settings")
def update_project_settings(
    project_id: int,
    payload: ProjectSettingsPayload,
    ctx: AccessContext = Depends(_require_access("team_settings", "configure")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    project = _resolve_project(db, ctx, project_id)
    _assert_project_settings_manage_access(db, ctx, project)
    row = _ensure_project_settings(db, project_id)
    for key, value in payload.model_dump(exclude_unset=True).items():
        setattr(row, key, value)
    db.add(row)
    db.commit()
    return {"detail": "Project settings updated."}


@router.post("/projects/{project_id}/transfer-ownership")
def transfer_project_ownership(
    project_id: int,
    payload: OwnershipTransferPayload,
    ctx: AccessContext = Depends(_require_access("projects", "edit")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    project = _resolve_project(db, ctx, project_id)
    user = _resolve_user(db, payload.user_id, ctx)
    previous_owner_id = project.owner_user_id
    project.owner_user_id = user.id
    project.updated_by = ctx.user.id
    db.add(project)
    row = (
        db.query(TeamProjectMember)
        .filter(TeamProjectMember.project_id == project.id, TeamProjectMember.user_id == user.id)
        .first()
    )
    if row is None:
        row = TeamProjectMember(project_id=project.id, user_id=user.id, role="owner")
    else:
        row.role = "owner"
    db.add(row)
    if previous_owner_id and previous_owner_id != user.id:
        previous_owner_member = (
            db.query(TeamProjectMember)
            .filter(TeamProjectMember.project_id == project.id, TeamProjectMember.user_id == previous_owner_id)
            .first()
        )
        if previous_owner_member:
            previous_owner_member.role = "admin"
            db.add(previous_owner_member)
    db.commit()
    return {"detail": "Project ownership transferred.", "owner_user_id": user.id}


@router.put("/tasks/bulk-update")
def bulk_update_tasks(
    payload: TaskBulkUpdatePayload,
    ctx: AccessContext = Depends(_require_access("tasks", "edit")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    rows = (
        db.query(TeamTask)
        .filter(TeamTask.workspace_id == ctx.workspace.id)
        .filter(TeamTask.id.in_(payload.task_ids))
        .filter(TeamTask.deleted_at.is_(None))
        .all()
    )
    target_project = _resolve_project(db, ctx, payload.project_id) if payload.project_id is not None else None
    assignee = _resolve_user(db, payload.assignee_id, ctx) if payload.assignee_id is not None else None
    actor_name = _clean(ctx.user.full_name or ctx.user.username or ctx.user.email) or "EDOX User"
    for row in rows:
        original_client_id = row.client_id
        project = target_project
        if project is None and row.project_id:
            project = db.query(TeamProject).filter(TeamProject.id == row.project_id).first()
        if payload.status is not None:
            row.status = _feature_key(payload.status) or row.status
        if payload.stage is not None:
            row.stage = _feature_key(payload.stage) or row.stage
        if payload.priority is not None:
            row.priority = _feature_key(payload.priority) or row.priority
        if payload.assignee_id is not None:
            row.assignee_id = assignee.id if assignee else None
            row.assignee_name = _clean(assignee.full_name or assignee.username or assignee.email) if assignee else None
        if payload.due_date is not None:
            row.due_date = payload.due_date
        if payload.target_date is not None:
            row.target_date = payload.target_date
        if target_project is not None:
            row.project_id = target_project.id
            if row.client_id is None or not _task_client_matches_project(db, target_project, row.client_id):
                row.client_id = target_project.client_id
                row.company_id = target_project.client_id
        if payload.archive:
            row.archived_at = _now_utc()
        if payload.delete_soft:
            row.deleted_at = _now_utc()
        if row.stage in {"completed", "done"} and project is not None:
            if _should_auto_approve_project_task(db, ctx, project):
                row.status = "closed"
                row.stage = "completed"
                row.approval_status = "approved"
                row.approved_at = _now_utc()
            else:
                approval = _upsert_project_approval_request(db, ctx=ctx, task=row, project=project, reason="Task updated via bulk action.")
                if approval:
                    row.status = "pending_approval"
        row.updated_by = ctx.user.id
        db.add(row)
        _log_activity(
            db,
            workspace_id=ctx.workspace.id,
            company_id=original_client_id,
            client_id=original_client_id,
            project_id=row.project_id,
            task_id=row.id,
            user_id=ctx.user.id,
            feature_key="tasks",
            action="bulk_updated",
            detail=f"Task '{row.title}' updated via bulk action.",
            module="tasks",
            metadata={"task_id": row.id, "project_id": row.project_id},
            actor_name=actor_name,
        )
        if assignee and assignee.id != ctx.user.id:
            _create_notification(
                db,
                workspace_id=ctx.workspace.id,
                company_id=row.client_id,
                client_id=row.client_id,
                user_id=assignee.id,
                title="Task assignment updated",
                message=f"{actor_name} updated task '{row.title}' and assigned it to you.",
                category="tasks",
                action_url=f"/team/tasks/{row.id}",
                metadata={"task_id": row.id, "project_id": row.project_id},
            )
    db.commit()
    return {"detail": "Tasks updated.", "updated_count": len(rows)}


@router.get("/tasks/calendar")
def calendar_tasks_alias(
    client_id: int | None = Query(default=None),
    mode: str = Query(default="due", pattern="^(due|target)$"),
    date_from: date | None = Query(default=None),
    date_to: date | None = Query(default=None),
    project_id: int | None = Query(default=None),
    assignee_id: int | None = Query(default=None),
    stage: str | None = Query(default=None),
    status: str | None = Query(default=None),
    priority: str | None = Query(default=None),
    overdue_only: bool = Query(default=False),
    search: str | None = Query(default=None),
    ctx: AccessContext = Depends(_require_access("task_calendar", "view")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    return task_calendar(
        client_id=client_id,
        mode=mode,
        date_from=date_from,
        date_to=date_to,
        project_id=project_id,
        assignee_id=assignee_id,
        stage=stage,
        status=status,
        priority=priority,
        overdue_only=overdue_only,
        search=search,
        ctx=ctx,
        db=db,
    )


@router.get("/tasks/{task_id}")
def task_detail(
    task_id: int,
    ctx: AccessContext = Depends(_require_access("tasks", "view")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    row = _resolve_task(db, ctx, task_id)
    collaborators = db.query(TeamTaskCollaborator).filter(TeamTaskCollaborator.task_id == row.id).all()
    project_links = db.query(TeamTaskProjectLink).filter(TeamTaskProjectLink.task_id == row.id).all()
    approval_rows = (
        db.query(TeamApproval)
        .filter(TeamApproval.workspace_id == ctx.workspace.id)
        .filter(TeamApproval.task_id == row.id)
        .order_by(TeamApproval.updated_at.desc(), TeamApproval.id.desc())
        .all()
    )
    activity_rows = (
        db.query(TeamActivityLog)
        .filter(TeamActivityLog.workspace_id == ctx.workspace.id)
        .filter(TeamActivityLog.task_id == row.id)
        .order_by(TeamActivityLog.created_at.desc(), TeamActivityLog.id.desc())
        .limit(20)
        .all()
    )
    project_rows = db.query(TeamProject).filter(TeamProject.id.in_([item.project_id for item in project_links] or [-1])).all()
    collaborator_user_names = _user_name_map(db, [item.user_id for item in collaborators] + ([row.assignee_id] if row.assignee_id else []) + ([row.created_by] if row.created_by else []))
    client_row = db.query(Company).filter(Company.id == row.client_id).first() if row.client_id else None
    project_row = db.query(TeamProject).filter(TeamProject.id == row.project_id).first() if row.project_id else None
    project_settings = _serialize_project_settings(_ensure_project_settings(db, row.project_id)) if row.project_id else None
    approval_maps = _approval_display_maps(db, ctx, approval_rows) if approval_rows else None
    task_payload = {
        **_serialize_task(
            row,
            client_name=client_row.display_name if client_row else None,
            project_name=project_row.name if project_row else None,
            assignee_name=collaborator_user_names.get(row.assignee_id or -1),
            created_by_name=collaborator_user_names.get(row.created_by or -1),
        ),
        "collaborators": [
            {
                "id": item.id,
                "user_id": item.user_id,
                "user_name": collaborator_user_names.get(item.user_id),
                "created_at": item.created_at,
            }
            for item in collaborators
        ],
        "linked_projects": [
            {
                "id": item.id,
                "project_id": item.project_id,
                "project_name": next((project.name for project in project_rows if project.id == item.project_id), None),
                "created_at": item.created_at,
            }
            for item in project_links
        ],
        "activity": [_serialize_activity(item, client_name=client_row.display_name if client_row else None) for item in activity_rows],
        "approvals": [
            _serialize_approval_enriched(db, ctx, item, maps=approval_maps)
            for item in approval_rows
        ],
        "attachments": [
            {
                "source_type": "task",
                "source_id": row.id,
                "source_name": row.title,
                "client_id": row.client_id,
                "client_name": client_row.display_name if client_row else None,
                "file_name": file_name,
                "created_at": row.updated_at or row.created_at,
            }
            for file_name in row.attachments_json or []
        ],
        "project_settings": project_settings,
    }
    return {"success": True, "data": task_payload, "task": task_payload}


@router.put("/tasks/{task_id}")
def update_task(
    task_id: int,
    payload: TaskUpdate,
    ctx: AccessContext = Depends(_require_access("tasks", "edit")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    row = _resolve_task(db, ctx, task_id)
    if row.archived_at is not None:
        raise HTTPException(status_code=409, detail="Archived tasks cannot be edited. Restore the task before editing.")
    original_assignee_id = row.assignee_id
    project = _resolve_project(db, ctx, payload.project_id) if payload.project_id else (db.query(TeamProject).filter(TeamProject.id == row.project_id).first() if row.project_id else None)
    if payload.project_id is not None:
        row.project_id = payload.project_id
    if payload.client_id is not None:
        client = _resolve_client(db, ctx, payload.client_id, required=True)
        if project is not None and not _task_client_matches_project(db, project, client.id):
            raise HTTPException(status_code=422, detail="Selected client does not belong to this project.")
        row.client_id = client.id
        row.company_id = client.id
    elif project is not None and project.client_id and (row.client_id is None or not _task_client_matches_project(db, project, row.client_id)):
        row.client_id = project.client_id
        row.company_id = project.client_id
    if payload.title is not None:
        row.title = _clean(payload.title)
        row.name = _clean(payload.title)
    if payload.description is not None:
        row.description = _clean(payload.description) or None
    if payload.assignee_id is not None:
        assignee = _resolve_user(db, payload.assignee_id, ctx) if payload.assignee_id else None
        row.assignee_id = assignee.id if assignee else None
        if payload.assignee_name is None:
            row.assignee_name = _clean(assignee.full_name or assignee.username or assignee.email) if assignee else None
    if payload.assignee_name is not None:
        row.assignee_name = _clean(payload.assignee_name) or None
    if payload.stage is not None:
        row.stage = _feature_key(payload.stage) or row.stage
    if payload.status is not None:
        row.status = _feature_key(payload.status) or row.status
    if payload.priority is not None:
        row.priority = _feature_key(payload.priority) or row.priority
    if payload.due_date is not None:
        row.due_date = payload.due_date
    if payload.target_date is not None:
        row.target_date = payload.target_date
    if payload.start_date is not None:
        row.start_date = payload.start_date
    if payload.category is not None:
        row.category = _clean(payload.category) or None
    if payload.section is not None:
        row.section = _clean(payload.section) or None
    if payload.estimated_hours is not None:
        row.estimated_hours = payload.estimated_hours
    if payload.actual_hours is not None:
        row.actual_hours = payload.actual_hours
    if payload.completion_percentage is not None:
        row.completion_percentage = max(0, min(100, int(payload.completion_percentage)))
    if payload.tags is not None:
        row.tags = _clean_list(payload.tags)
    if payload.external_id is not None:
        row.external_id = _clean(payload.external_id) or None
    if payload.notes is not None:
        row.notes = _clean(payload.notes) or None
    if payload.task_type is not None:
        row.task_type = _feature_key(payload.task_type) or row.task_type
    if payload.approval_status is not None:
        row.approval_status = _feature_key(payload.approval_status) or row.approval_status
    if payload.recurrence_rule is not None:
        row.recurrence_rule = _clean(payload.recurrence_rule) or None
    if payload.attachments is not None:
        row.attachments_json = _clean_list(payload.attachments)
    if row.stage in {"completed", "done"} and project is not None:
        if _should_auto_approve_project_task(db, ctx, project):
            row.status = "closed"
            row.stage = "completed"
            row.approval_status = "approved"
            row.approved_at = _now_utc()
        else:
            approval = _upsert_project_approval_request(db, ctx=ctx, task=row, project=project, reason="Task marked completed.")
            if approval:
                row.status = "pending_approval"
    row.updated_by = ctx.user.id
    db.add(row)
    _log_activity(
        db,
        workspace_id=ctx.workspace.id,
        company_id=row.client_id,
        client_id=row.client_id,
        project_id=row.project_id,
        task_id=row.id,
        user_id=ctx.user.id,
        feature_key="tasks",
        action="updated",
        detail=f"Task '{row.title}' updated.",
        module="tasks",
        metadata={"task_id": row.id},
        actor_name=ctx.user.full_name,
    )
    if row.assignee_id and row.assignee_id != ctx.user.id:
        _create_notification(
            db,
            workspace_id=ctx.workspace.id,
            company_id=row.client_id,
            client_id=row.client_id,
            user_id=row.assignee_id,
            title="Task updated",
            message=f"{ctx.user.full_name} updated task '{row.title}'.",
            category="tasks",
            action_url=f"/team/tasks/{row.id}",
            metadata={"task_id": row.id, "project_id": row.project_id},
        )
    if row.assignee_id and row.assignee_id != original_assignee_id and row.assignee_id != ctx.user.id:
        _create_notification(
            db,
            workspace_id=ctx.workspace.id,
            company_id=row.client_id,
            client_id=row.client_id,
            user_id=row.assignee_id,
            title="Task assigned",
            message=f"{ctx.user.full_name} assigned task '{row.title}' to you.",
            category="tasks",
            action_url=f"/team/tasks/{row.id}",
            metadata={"task_id": row.id, "project_id": row.project_id},
        )
    db.commit()
    creator_names = _user_name_map(db, [row.created_by] if row.created_by else [])
    assignee_names = _user_name_map(db, [row.assignee_id] if row.assignee_id else [])
    task_payload = _serialize_task(
        row,
        client_name=None,
        project_name=project.name if project else None,
        assignee_name=assignee_names.get(row.assignee_id or -1),
        created_by_name=creator_names.get(row.created_by or -1),
    )
    return {"success": True, "data": task_payload, "task": task_payload}


@router.delete("/tasks/{task_id}")
def delete_task(
    task_id: int,
    ctx: AccessContext = Depends(_require_access("tasks", "delete")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    row = _resolve_task(db, ctx, task_id)
    row.deleted_at = _now_utc()
    row.updated_by = ctx.user.id
    db.add(row)
    _log_activity(
        db,
        workspace_id=ctx.workspace.id,
        company_id=row.client_id,
        client_id=row.client_id,
        project_id=row.project_id,
        task_id=row.id,
        user_id=ctx.user.id,
        feature_key="tasks",
        action="deleted",
        detail=f"Task '{row.title}' deleted.",
        module="tasks",
        metadata={"task_id": row.id},
        actor_name=ctx.user.full_name,
    )
    db.commit()
    return {"detail": "Task deleted."}


@router.patch("/tasks/{task_id}/archive")
def archive_task(
    task_id: int,
    ctx: AccessContext = Depends(_require_access("tasks", "edit")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    row = _resolve_task(db, ctx, task_id)
    row.archived_at = _now_utc()
    row.updated_by = ctx.user.id
    db.add(row)
    _log_activity(
        db,
        workspace_id=ctx.workspace.id,
        company_id=row.client_id,
        client_id=row.client_id,
        project_id=row.project_id,
        task_id=row.id,
        user_id=ctx.user.id,
        feature_key="tasks",
        action="archived",
        detail=f"Task '{row.title}' archived.",
        module="tasks",
        metadata={"task_id": row.id},
        actor_name=ctx.user.full_name,
    )
    db.commit()
    return {"detail": "Task archived."}


@router.post("/tasks/{task_id}/collaborators", status_code=status.HTTP_201_CREATED)
def add_task_collaborator(
    task_id: int,
    payload: TaskCollaboratorPayload,
    ctx: AccessContext = Depends(_require_access("tasks", "edit")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    task = _resolve_task(db, ctx, task_id)
    user = _resolve_user(db, payload.user_id, ctx)
    existing = (
        db.query(TeamTaskCollaborator)
        .filter(TeamTaskCollaborator.task_id == task_id, TeamTaskCollaborator.user_id == payload.user_id)
        .first()
    )
    if existing:
        return {"collaborator": {"id": existing.id, "user_id": existing.user_id, "user_name": _clean(user.full_name or user.username or user.email)}}
    row = TeamTaskCollaborator(task_id=task_id, user_id=payload.user_id)
    db.add(row)
    _log_activity(
        db,
        workspace_id=ctx.workspace.id,
        company_id=task.client_id,
        client_id=task.client_id,
        project_id=task.project_id,
        task_id=task.id,
        user_id=ctx.user.id,
        feature_key="tasks",
        action="collaborator_added",
        detail=f"{ctx.user.full_name} added {_clean(user.full_name or user.username or user.email) or f'User {user.id}'} as collaborator.",
        module="tasks",
        metadata={"task_id": task.id, "collaborator_user_id": user.id},
        actor_name=ctx.user.full_name,
    )
    _create_notification(
        db,
        workspace_id=ctx.workspace.id,
        company_id=task.client_id,
        client_id=task.client_id,
        user_id=user.id,
        title="Added as collaborator",
        message=f"{ctx.user.full_name} added you as a collaborator on task '{task.title}'.",
        category="tasks",
        action_url=f"/team/tasks/{task.id}",
        metadata={"task_id": task.id, "project_id": task.project_id},
    )
    db.commit()
    db.refresh(row)
    return {"collaborator": {"id": row.id, "user_id": row.user_id, "user_name": _clean(user.full_name or user.username or user.email)}}


@router.delete("/tasks/{task_id}/collaborators/{collaborator_id}")
def remove_task_collaborator(
    task_id: int,
    collaborator_id: int,
    ctx: AccessContext = Depends(_require_access("tasks", "edit")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    task = _resolve_task(db, ctx, task_id)
    row = db.query(TeamTaskCollaborator).filter(TeamTaskCollaborator.task_id == task_id, TeamTaskCollaborator.id == collaborator_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Collaborator not found.")
    user = _resolve_user(db, row.user_id, ctx)
    _log_activity(
        db,
        workspace_id=ctx.workspace.id,
        company_id=task.client_id,
        client_id=task.client_id,
        project_id=task.project_id,
        task_id=task.id,
        user_id=ctx.user.id,
        feature_key="tasks",
        action="collaborator_removed",
        detail=f"{ctx.user.full_name} removed {_clean(user.full_name or user.username or user.email) or f'User {user.id}'} from collaborators.",
        module="tasks",
        metadata={"task_id": task.id, "collaborator_user_id": user.id},
        actor_name=ctx.user.full_name,
    )
    db.delete(row)
    db.commit()
    return {"detail": "Collaborator removed."}


@router.post("/tasks/{task_id}/projects", status_code=status.HTTP_201_CREATED)
def link_task_project(
    task_id: int,
    payload: TaskProjectLinkPayload,
    ctx: AccessContext = Depends(_require_access("tasks", "edit")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    task = _resolve_task(db, ctx, task_id)
    project = _resolve_project(db, ctx, payload.project_id)
    if task.project_id is None:
        task.project_id = payload.project_id
        db.add(task)
    else:
        settings = _ensure_project_settings(db, task.project_id)
        if not settings.allow_multi_project_links:
            raise HTTPException(status_code=422, detail="This project does not allow multi-project task links.")
    existing = (
        db.query(TeamTaskProjectLink)
        .filter(TeamTaskProjectLink.task_id == task.id, TeamTaskProjectLink.project_id == payload.project_id)
        .first()
    )
    if existing:
        return {"link": {"id": existing.id, "task_id": existing.task_id, "project_id": existing.project_id}}
    row = TeamTaskProjectLink(task_id=task.id, project_id=payload.project_id)
    db.add(row)
    _log_activity(
        db,
        workspace_id=ctx.workspace.id,
        company_id=task.client_id,
        client_id=task.client_id,
        project_id=task.project_id,
        task_id=task.id,
        user_id=ctx.user.id,
        feature_key="tasks",
        action="linked_project_added",
        detail=f"Task '{task.title}' linked to project '{project.name}'.",
        module="tasks",
        metadata={"task_id": task.id, "linked_project_id": project.id},
        actor_name=ctx.user.full_name,
    )
    db.commit()
    db.refresh(row)
    return {"link": {"id": row.id, "task_id": row.task_id, "project_id": row.project_id}}


@router.delete("/tasks/{task_id}/projects/{link_id}")
def unlink_task_project(
    task_id: int,
    link_id: int,
    ctx: AccessContext = Depends(_require_access("tasks", "edit")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    task = _resolve_task(db, ctx, task_id)
    row = db.query(TeamTaskProjectLink).filter(TeamTaskProjectLink.task_id == task_id, TeamTaskProjectLink.id == link_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Task project link not found.")
    _log_activity(
        db,
        workspace_id=ctx.workspace.id,
        company_id=task.client_id,
        client_id=task.client_id,
        project_id=task.project_id,
        task_id=task.id,
        user_id=ctx.user.id,
        feature_key="tasks",
        action="linked_project_removed",
        detail=f"Task '{task.title}' project link removed.",
        module="tasks",
        metadata={"task_id": task.id, "linked_project_id": row.project_id},
        actor_name=ctx.user.full_name,
    )
    db.delete(row)
    db.commit()
    return {"detail": "Task link removed."}


@router.patch("/tasks/{task_id}/reschedule")
def reschedule_task(
    task_id: int,
    payload: TaskReschedulePayload,
    ctx: AccessContext = Depends(_require_access("tasks", "edit")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    row = _resolve_task(db, ctx, task_id)
    if payload.due_date is not None:
        row.due_date = payload.due_date
    if payload.target_date is not None:
        row.target_date = payload.target_date
    if payload.start_date is not None:
        row.start_date = payload.start_date
    row.updated_by = ctx.user.id
    db.add(row)
    _log_activity(
        db,
        workspace_id=ctx.workspace.id,
        company_id=row.client_id,
        client_id=row.client_id,
        project_id=row.project_id,
        task_id=row.id,
        user_id=ctx.user.id,
        feature_key="tasks",
        action="rescheduled",
        detail=f"Task '{row.title}' dates updated.",
        module="tasks",
        metadata={"task_id": row.id},
        actor_name=ctx.user.full_name,
    )
    db.commit()
    db.refresh(row)
    project_names = _project_name_map(db, ctx.workspace.id)
    client_names = _client_name_map(_team_clients(db, ctx))
    return {
        "detail": "Task rescheduled.",
        "task": _serialize_task(
            row,
            client_name=client_names.get(row.client_id or -1),
            project_name=project_names.get(row.project_id or -1),
        ),
    }


@router.get("/approvals/count")
def approvals_count(
    client_id: int | None = Query(default=None),
    ctx: AccessContext = Depends(_require_access("approvals", "view")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    query = db.query(TeamApproval).filter(TeamApproval.workspace_id == ctx.workspace.id)
    if client_id is not None:
        query = query.filter(TeamApproval.company_id == client_id)
    return {"count": query.filter(TeamApproval.status == "pending").count()}


@router.post("/approvals", status_code=status.HTTP_201_CREATED)
def create_approval_request(
    payload: ApprovalCreatePayload,
    ctx: AccessContext = Depends(_require_access("approvals", "create")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    task = _resolve_task(db, ctx, payload.task_id)
    _resolve_user(db, payload.approver_id, ctx)
    row = TeamApproval(
        workspace_id=ctx.workspace.id,
        company_id=task.client_id,
        task_id=task.id,
        project_id=task.project_id,
        requester_id=ctx.user.id,
        approver_id=payload.approver_id,
        approval_type=_clean(payload.approval_type) or "manual",
        status="pending",
        reason=_clean(payload.reason) or None,
    )
    db.add(row)
    db.flush()
    db.add(TeamApprovalAuditLog(approval_id=row.id, action="created", new_status="pending", performed_by=ctx.user.id, comments=row.reason))
    task.approval_status = "pending"
    db.add(task)
    _create_notification(
        db,
        workspace_id=ctx.workspace.id,
        company_id=task.client_id,
        client_id=task.client_id,
        user_id=payload.approver_id,
        title="Approval requested",
        message=f"{ctx.user.full_name} requested approval for task '{task.title}'.",
        category="approvals",
        action_url=f"/team/approvals?approval_id={row.id}",
        metadata={"approval_id": row.id, "task_id": task.id, "project_id": task.project_id},
    )
    db.commit()
    return {"approval": _serialize_approval_enriched(db, ctx, row)}


@router.get("/approvals/{approval_id}/detail")
def approval_detail(
    approval_id: int,
    ctx: AccessContext = Depends(_require_access("approvals", "view")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    row = _resolve_approval(db, ctx, approval_id)
    return {"approval": _serialize_approval_enriched(db, ctx, row, include_detail=True)}


@router.patch("/approvals/{approval_id}/approve")
def approve_request(
    approval_id: int,
    payload: ApprovalDecisionPayload,
    ctx: AccessContext = Depends(_require_access("approvals", "view")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    row = _resolve_approval(db, ctx, approval_id)
    if not _is_approval_pending_status(row.status, is_escalated=_approval_is_escalated(row)):
        raise HTTPException(status_code=409, detail="Only pending approval requests can be approved.")
    project = _resolve_project(db, ctx, row.project_id) if row.project_id else None
    if not _can_decide_project_approval(db, ctx, row, project):
        raise HTTPException(status_code=403, detail="You do not have permission to approve this request for the selected project.")
    task = _resolve_task(db, ctx, row.task_id) if row.task_id else None
    if not _can_decide_own_task(db, ctx, row, project, task):
        raise HTTPException(status_code=403, detail="You cannot approve your own task unless project settings allow auto-approval.")
    old_status = row.status
    row.status = "approved"
    row.review_notes = _clean(payload.review_notes) or None
    row.reviewed_by = ctx.user.id
    row.reviewed_at = _now_utc()
    db.add(row)
    if task:
        task.status = "closed"
        task.stage = "completed"
        task.approval_status = "approved"
        task.approved_at = _now_utc()
        db.add(task)
    db.add(TeamApprovalAuditLog(approval_id=row.id, action="approved", old_status=old_status, new_status=row.status, performed_by=ctx.user.id, comments=row.review_notes))
    _log_activity(
        db,
        workspace_id=ctx.workspace.id,
        company_id=row.company_id,
        client_id=row.company_id,
        project_id=row.project_id,
        task_id=row.task_id,
        user_id=ctx.user.id,
        feature_key="approvals",
        action="approved",
        detail=f"Approval #{row.id} approved.",
        module="approvals",
        metadata={"approval_id": row.id},
        actor_name=ctx.user.full_name,
    )
    if row.requester_id and row.requester_id != ctx.user.id:
        _create_notification(
            db,
            workspace_id=ctx.workspace.id,
            company_id=row.company_id,
            client_id=row.company_id,
            user_id=row.requester_id,
            title="Approval approved",
            message=f"Approval #{row.id} was approved by {ctx.user.full_name}.",
            category="approvals",
            action_url=f"/team/approvals?approval_id={row.id}",
            metadata={"approval_id": row.id, "task_id": row.task_id, "project_id": row.project_id},
        )
    db.commit()
    db.refresh(row)
    approval_payload = _serialize_approval_enriched(db, ctx, row)
    return {
        "success": True,
        "message": "Approved successfully",
        "data": approval_payload,
        "approval": approval_payload,
    }


@router.patch("/approvals/{approval_id}/reject")
def reject_request(
    approval_id: int,
    payload: ApprovalDecisionPayload,
    ctx: AccessContext = Depends(_require_access("approvals", "view")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    row = _resolve_approval(db, ctx, approval_id)
    if not _is_approval_pending_status(row.status, is_escalated=_approval_is_escalated(row)):
        raise HTTPException(status_code=409, detail="Only pending approval requests can be rejected.")
    project = _resolve_project(db, ctx, row.project_id) if row.project_id else None
    if not _can_decide_project_approval(db, ctx, row, project):
        raise HTTPException(status_code=403, detail="You do not have permission to reject this request for the selected project.")
    task = _resolve_task(db, ctx, row.task_id) if row.task_id else None
    if not _can_decide_own_task(db, ctx, row, project, task):
        raise HTTPException(status_code=403, detail="You cannot reject your own task unless project settings allow auto-approval.")
    if row.project_id:
        settings = _ensure_project_settings(db, row.project_id)
        if settings.require_rejection_reason and not _clean(payload.rejection_reason):
            raise HTTPException(status_code=422, detail="Rejection reason is required for this project.")
    old_status = row.status
    row.status = "rejected"
    row.rejection_reason = _clean(payload.rejection_reason) or None
    row.review_notes = _clean(payload.review_notes) or None
    row.reviewed_by = ctx.user.id
    row.reviewed_at = _now_utc()
    db.add(row)
    if task:
        task.status = "rejected"
        task.stage = "planned"
        task.approval_status = "rejected"
        db.add(task)
    db.add(TeamApprovalAuditLog(approval_id=row.id, action="rejected", old_status=old_status, new_status=row.status, performed_by=ctx.user.id, comments=row.rejection_reason))
    _log_activity(
        db,
        workspace_id=ctx.workspace.id,
        company_id=row.company_id,
        client_id=row.company_id,
        project_id=row.project_id,
        task_id=row.task_id,
        user_id=ctx.user.id,
        feature_key="approvals",
        action="rejected",
        detail=f"Approval #{row.id} rejected.",
        module="approvals",
        metadata={"approval_id": row.id},
        actor_name=ctx.user.full_name,
    )
    if row.requester_id and row.requester_id != ctx.user.id:
        _create_notification(
            db,
            workspace_id=ctx.workspace.id,
            company_id=row.company_id,
            client_id=row.company_id,
            user_id=row.requester_id,
            title="Approval rejected",
            message=f"Approval #{row.id} was rejected by {ctx.user.full_name}.",
            category="approvals",
            action_url=f"/team/approvals?approval_id={row.id}",
            metadata={"approval_id": row.id, "task_id": row.task_id, "project_id": row.project_id},
        )
    db.commit()
    db.refresh(row)
    approval_payload = _serialize_approval_enriched(db, ctx, row)
    return {
        "success": True,
        "message": "Rejected successfully",
        "data": approval_payload,
        "approval": approval_payload,
    }


@router.get("/approvals/{approval_id}/audit-logs")
def approval_audit_logs(
    approval_id: int,
    ctx: AccessContext = Depends(_require_access("approvals", "view")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    _resolve_approval(db, ctx, approval_id)
    rows = db.query(TeamApprovalAuditLog).filter(TeamApprovalAuditLog.approval_id == approval_id).order_by(TeamApprovalAuditLog.created_at.desc()).all()
    user_names = _user_name_map(db, [row.performed_by for row in rows if row.performed_by])
    return {"rows": [_serialize_approval_audit(row, user_names=user_names) for row in rows]}


@router.post("/approvals/{approval_id}/comments", status_code=status.HTTP_201_CREATED)
def approval_comment(
    approval_id: int,
    payload: ApprovalCommentPayload,
    ctx: AccessContext = Depends(_require_access("approvals", "edit")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    _resolve_approval(db, ctx, approval_id)
    row = TeamApprovalAuditLog(
        approval_id=approval_id,
        action="commented",
        performed_by=ctx.user.id,
        comments=_clean(payload.comment),
    )
    db.add(row)
    approval = _resolve_approval(db, ctx, approval_id)
    _log_activity(
        db,
        workspace_id=ctx.workspace.id,
        company_id=approval.company_id,
        client_id=approval.company_id,
        project_id=approval.project_id,
        task_id=approval.task_id,
        user_id=ctx.user.id,
        feature_key="approvals",
        action="commented",
        detail=f"Internal note added to approval #{approval.id}.",
        module="approvals",
        metadata={"approval_id": approval.id},
        actor_name=ctx.user.full_name,
    )
    db.commit()
    db.refresh(row)
    return {"comment": _serialize_approval_audit(row, user_names={ctx.user.id: ctx.user.full_name})}


@router.get("/projects/{project_id}/approvers")
def project_approvers(
    project_id: int,
    ctx: AccessContext = Depends(_require_access("approvals", "view")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    _resolve_project(db, ctx, project_id)
    rows = db.query(TeamProjectMember).filter(TeamProjectMember.project_id == project_id, TeamProjectMember.role.in_(["owner", "admin"])).all()
    user_names = _user_name_map(db, [row.user_id for row in rows])
    return {
        "rows": [
            {
                "id": row.id,
                "user_id": row.user_id,
                "user_name": user_names.get(row.user_id),
                "role": row.role,
                "priority": 1 if row.role == "owner" else 2,
                "can_approve": True,
                "can_reject": True,
                "created_at": row.created_at,
                "updated_at": row.updated_at,
            }
            for row in rows
        ]
    }


@router.post("/projects/{project_id}/approvers", status_code=status.HTTP_201_CREATED)
def add_project_approver(
    project_id: int,
    payload: ProjectApproverPayload,
    ctx: AccessContext = Depends(_require_access("approvals", "edit")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    role = "owner" if _feature_key(payload.role) == "owner" else "admin"
    return add_project_member(project_id=project_id, payload=ProjectMemberPayload(user_id=payload.user_id, role=role), ctx=ctx, db=db)


@router.put("/projects/{project_id}/approvers/{member_id}")
def update_project_approver(
    project_id: int,
    member_id: int,
    payload: ProjectApproverPayload,
    ctx: AccessContext = Depends(_require_access("approvals", "edit")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    role = "owner" if _feature_key(payload.role) == "owner" else "admin"
    return update_project_member(project_id=project_id, member_id=member_id, payload=ProjectMemberPayload(user_id=payload.user_id, role=role), ctx=ctx, db=db)


@router.delete("/projects/{project_id}/approvers/{member_id}")
def remove_project_approver(
    project_id: int,
    member_id: int,
    ctx: AccessContext = Depends(_require_access("approvals", "edit")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    return remove_project_member(project_id=project_id, member_id=member_id, ctx=ctx, db=db)


@router.get("/approvals/project-approvers")
def approvals_project_approvers_alias(
    project_id: int,
    ctx: AccessContext = Depends(_require_access("approvals", "view")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    return project_approvers(project_id=project_id, ctx=ctx, db=db)


@router.post("/approvals/project-approvers", status_code=status.HTTP_201_CREATED)
def add_approval_project_approver_alias(
    project_id: int,
    payload: ProjectApproverPayload,
    ctx: AccessContext = Depends(_require_access("approvals", "edit")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    return add_project_approver(project_id=project_id, payload=payload, ctx=ctx, db=db)


@router.put("/approvals/project-approvers/{member_id}")
def update_approval_project_approver_alias(
    member_id: int,
    project_id: int,
    payload: ProjectApproverPayload,
    ctx: AccessContext = Depends(_require_access("approvals", "edit")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    return update_project_approver(project_id=project_id, member_id=member_id, payload=payload, ctx=ctx, db=db)


@router.delete("/approvals/project-approvers/{member_id}")
def remove_approval_project_approver_alias(
    member_id: int,
    project_id: int,
    ctx: AccessContext = Depends(_require_access("approvals", "edit")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    return remove_project_approver(project_id=project_id, member_id=member_id, ctx=ctx, db=db)


@router.get("/notifications/unread-count")
def unread_notification_count(
    ctx: AccessContext = Depends(_require_access("notifications", "view")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    accessible_company_ids = [row.id for row in _team_clients(db, ctx)]
    count = (
        db.query(TeamNotification)
        .filter(TeamNotification.workspace_id == ctx.workspace.id)
        .filter(or_(TeamNotification.client_id.is_(None), TeamNotification.client_id.in_(accessible_company_ids or [-1])))
        .filter(TeamNotification.is_read.is_(False))
        .count()
    )
    return {"count": count}


@router.delete("/notifications/clear-read")
def clear_read_notifications(
    ctx: AccessContext = Depends(_require_access("notifications", "delete")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    accessible_company_ids = [row.id for row in _team_clients(db, ctx)]
    deleted = db.query(TeamNotification).filter(TeamNotification.workspace_id == ctx.workspace.id, or_(TeamNotification.client_id.is_(None), TeamNotification.client_id.in_(accessible_company_ids or [-1])), TeamNotification.is_read.is_(True)).delete(synchronize_session=False)
    db.commit()
    return {"detail": "Read notifications cleared.", "deleted_count": deleted}


@router.delete("/notifications/{notification_id}")
def delete_notification(
    notification_id: int,
    ctx: AccessContext = Depends(_require_access("notifications", "delete")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    row = db.query(TeamNotification).filter(TeamNotification.workspace_id == ctx.workspace.id, TeamNotification.id == notification_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Notification not found.")
    if row.client_id and not can_access_entity_id(ctx.user, row.client_id):
        raise HTTPException(status_code=404, detail="Notification not found.")
    db.delete(row)
    db.commit()
    return {"detail": "Notification deleted."}


@router.get("/notifications/preferences")
def get_notification_preferences(
    ctx: AccessContext = Depends(_require_access("notifications", "view")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    return {"preferences": _team_setting(db, ctx.workspace.id, NOTIFICATION_PREFERENCES_KEY, DEFAULT_NOTIFICATION_PREFERENCES)}


@router.put("/notifications/preferences")
def update_notification_preferences(
    payload: NotificationPreferencesPayload,
    ctx: AccessContext = Depends(_require_access("notifications", "configure")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    prefs = _set_team_setting(
        db,
        ctx.workspace.id,
        NOTIFICATION_PREFERENCES_KEY,
        payload.model_dump(exclude_unset=True),
        DEFAULT_NOTIFICATION_PREFERENCES,
    )
    db.commit()
    return {"preferences": prefs}


@router.get("/checklist/items")
def checklist_items(
    client_id: int | None = Query(default=None),
    category: str | None = Query(default=None),
    status_filter: str | None = Query(default=None, alias="status"),
    frequency: str | None = Query(default=None),
    ctx: AccessContext = Depends(_require_access("client_checklist", "view")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    team_client = _resolve_team_client_filter(db, ctx, client_id) if client_id is not None else None
    query = db.query(TeamChecklistItem).filter(TeamChecklistItem.workspace_id == ctx.workspace.id, TeamChecklistItem.deleted_at.is_(None))
    accessible_company_ids = [row.id for row in _team_clients(db, ctx)]
    query = query.filter(or_(TeamChecklistItem.company_id.is_(None), TeamChecklistItem.company_id.in_(accessible_company_ids or [-1])))
    if team_client is not None:
        query = query.filter(TeamChecklistItem.client_id == team_client.id)
    if category:
        query = query.filter(TeamChecklistItem.category == category)
    if status_filter:
        query = query.filter(TeamChecklistItem.status == _feature_key(status_filter))
    if frequency:
        query = query.filter(TeamChecklistItem.frequency == _feature_key(frequency))
    rows = query.order_by(TeamChecklistItem.updated_at.desc(), TeamChecklistItem.id.desc()).all()
    return {"rows": _serialize_checklist_items(db, rows)}


@router.post("/checklist/items", status_code=status.HTTP_201_CREATED)
def create_checklist_item(
    payload: ChecklistItemPayload,
    ctx: AccessContext = Depends(_require_access("client_checklist", "create")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    team_client = _resolve_team_client_filter(db, ctx, payload.client_id, required=True)
    if not payload.effective_from:
        raise HTTPException(status_code=422, detail="Effective From is required.")
    row = TeamChecklistItem(
        workspace_id=ctx.workspace.id,
        company_id=team_client.company_id,
        client_id=team_client.id,
        title=_clean(payload.title),
        description=_clean(payload.description) or None,
        category=_clean(payload.category) or None,
        frequency=_feature_key(payload.frequency) or "monthly",
        effective_from=payload.effective_from,
        effective_to=payload.effective_to,
        completion_rule=_feature_key(payload.completion_rule) or "all",
        remarks_required=bool(payload.remarks_required),
        schedule_options=_safe_dict(payload.schedule_options),
        custom_fields=_safe_dict(payload.custom_fields),
        status=_feature_key(payload.status) or "active",
        created_by=ctx.user.id,
        updated_by=ctx.user.id,
    )
    db.add(row)
    db.flush()
    today = date.today()
    _generate_checklist_occurrences(db, ctx, client_id=team_client.id, start=_month_bounds(today.year, today.month)[0], end=_month_bounds(today.year, today.month)[1])
    _log_activity(
        db,
        workspace_id=ctx.workspace.id,
        company_id=team_client.company_id,
        client_id=team_client.id,
        user_id=ctx.user.id,
        feature_key="client_checklist",
        action="created",
        detail=f"Checklist item created: {row.title}",
        actor_name=ctx.user.full_name or ctx.user.email or "User",
    )
    db.commit()
    db.refresh(row)
    return {"item": _serialize_checklist_items(db, [row])[0]}


@router.put("/checklist/items/{item_id}")
def update_checklist_item(
    item_id: int,
    payload: ChecklistItemUpdate,
    ctx: AccessContext = Depends(_require_access("client_checklist", "edit")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    row = _resolve_checklist_item(db, ctx, item_id)
    for key, value in payload.model_dump(exclude_unset=True).items():
        if key == "client_id" and value is not None:
            team_client = _resolve_team_client_filter(db, ctx, value, required=True)
            row.client_id = team_client.id
            row.company_id = team_client.company_id
        elif key in {"frequency", "completion_rule", "status"} and value is not None:
            setattr(row, key, _feature_key(value))
        elif key in {"schedule_options", "custom_fields"} and value is not None:
            setattr(row, key, _safe_dict(value))
        elif key == "title" and value is not None:
            row.title = _clean(value)
        elif isinstance(value, str):
            setattr(row, key, _clean(value) or None)
        else:
            setattr(row, key, value)
    row.updated_by = ctx.user.id
    db.add(row)
    today = date.today()
    if row.client_id:
        _generate_checklist_occurrences(db, ctx, client_id=row.client_id, start=_month_bounds(today.year, today.month)[0], end=_month_bounds(today.year, today.month)[1])
    _log_activity(
        db,
        workspace_id=ctx.workspace.id,
        company_id=row.company_id,
        client_id=row.client_id,
        user_id=ctx.user.id,
        feature_key="client_checklist",
        action="updated",
        detail=f"Checklist item updated: {row.title}",
        actor_name=ctx.user.full_name or ctx.user.email or "User",
    )
    db.commit()
    return {"item": _serialize_checklist_items(db, [row])[0]}


@router.delete("/checklist/items/{item_id}")
def delete_checklist_item(
    item_id: int,
    ctx: AccessContext = Depends(_require_access("client_checklist", "delete")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    row = _resolve_checklist_item(db, ctx, item_id)
    row.deleted_at = _now_utc()
    row.updated_by = ctx.user.id
    db.add(row)
    _log_activity(
        db,
        workspace_id=ctx.workspace.id,
        company_id=row.company_id,
        client_id=row.client_id,
        user_id=ctx.user.id,
        feature_key="client_checklist",
        action="deleted",
        detail=f"Checklist item deleted: {row.title}",
        actor_name=ctx.user.full_name or ctx.user.email or "User",
    )
    db.commit()
    return {"detail": "Checklist item deleted."}


@router.post("/checklist/items/{item_id}/assignments", status_code=status.HTTP_201_CREATED)
def assign_checklist_user(
    item_id: int,
    payload: ChecklistAssignmentPayload,
    ctx: AccessContext = Depends(_require_access("client_checklist", "edit")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    item = _resolve_checklist_item(db, ctx, item_id)
    _resolve_user(db, payload.user_id, ctx)
    row = TeamChecklistAssignment(
        checklist_item_id=item_id,
        user_id=payload.user_id,
        assignment_role=_feature_key(payload.assignment_role) or "primary",
        assigned_from=payload.assigned_from,
        assigned_to=payload.assigned_to,
    )
    db.add(row)
    _log_activity(
        db,
        workspace_id=ctx.workspace.id,
        company_id=item.company_id,
        client_id=item.client_id,
        user_id=payload.user_id,
        feature_key="client_checklist",
        action="assigned",
        detail=f"Checklist assignment added: {item.title}",
        actor_name=ctx.user.full_name or ctx.user.email or "User",
    )
    db.commit()
    db.refresh(row)
    return {"assignment": _checklist_assignment_payloads(db, [item_id]).get(item_id, [])[-1]}


@router.delete("/checklist/assignments/{assignment_id}")
def delete_checklist_assignment(
    assignment_id: int,
    ctx: AccessContext = Depends(_require_access("client_checklist", "edit")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    row = db.query(TeamChecklistAssignment).filter(TeamChecklistAssignment.id == assignment_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Checklist assignment not found.")
    _resolve_checklist_item(db, ctx, row.checklist_item_id)
    db.delete(row)
    db.commit()
    return {"detail": "Checklist assignment removed."}


@router.get("/checklist/monthly-grid")
def checklist_monthly_grid(
    month: int = Query(default=date.today().month, ge=1, le=12),
    year: int = Query(default=date.today().year, ge=2000, le=2100),
    client_id: int | None = Query(default=None),
    ctx: AccessContext = Depends(_require_access("client_checklist", "view")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    team_client = _resolve_team_client_filter(db, ctx, client_id) if client_id is not None else None
    start, end = _month_bounds(year, month)
    generated = _generate_checklist_occurrences(db, ctx, client_id=team_client.id if team_client else None, start=start, end=end)
    rows = (
        db.query(TeamChecklistOccurrence)
        .join(TeamChecklistItem, TeamChecklistItem.id == TeamChecklistOccurrence.checklist_item_id)
        .filter(TeamChecklistItem.workspace_id == ctx.workspace.id)
        .filter(TeamChecklistOccurrence.occurrence_date >= start)
        .filter(TeamChecklistOccurrence.occurrence_date <= end)
        .order_by(TeamChecklistOccurrence.occurrence_date.asc(), TeamChecklistOccurrence.id.asc())
    )
    accessible_company_ids = [row.id for row in _team_clients(db, ctx)]
    rows = rows.filter(or_(TeamChecklistItem.company_id.is_(None), TeamChecklistItem.company_id.in_(accessible_company_ids or [-1])))
    if team_client:
        rows = rows.filter(TeamChecklistItem.client_id == team_client.id)
    result = rows.all()
    if generated:
        db.commit()
    return {"rows": _serialize_checklist_occurrences(db, ctx, result), "generated_count": generated}


@router.get("/checklist/focus")
def checklist_focus_view(
    client_id: int | None = Query(default=None),
    focus_date: date | None = Query(default=None, alias="date"),
    ctx: AccessContext = Depends(_require_access("client_checklist", "view")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    team_client = _resolve_team_client_filter(db, ctx, client_id) if client_id is not None else None
    today = focus_date or date.today()
    generated = _generate_checklist_occurrences(db, ctx, client_id=team_client.id if team_client else None, start=today, end=today)
    rows = (
        db.query(TeamChecklistOccurrence)
        .join(TeamChecklistItem, TeamChecklistItem.id == TeamChecklistOccurrence.checklist_item_id)
        .filter(TeamChecklistItem.workspace_id == ctx.workspace.id)
        .filter(TeamChecklistOccurrence.occurrence_date == today)
    )
    accessible_company_ids = [row.id for row in _team_clients(db, ctx)]
    rows = rows.filter(or_(TeamChecklistItem.company_id.is_(None), TeamChecklistItem.company_id.in_(accessible_company_ids or [-1])))
    if team_client:
        rows = rows.filter(TeamChecklistItem.client_id == team_client.id)
    result = rows.order_by(TeamChecklistOccurrence.status.asc(), TeamChecklistOccurrence.id.asc()).all()
    if generated:
        db.commit()
    return {"rows": _serialize_checklist_occurrences(db, ctx, result), "generated_count": generated}


@router.get("/checklist/today")
def checklist_today_view(
    client_id: int | None = Query(default=None),
    ctx: AccessContext = Depends(_require_access("client_checklist", "view")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    return checklist_focus_view(client_id=client_id, focus_date=date.today(), ctx=ctx, db=db)


@router.post("/checklist/occurrences/{occurrence_id}/confirm")
def confirm_checklist_occurrence(
    occurrence_id: int,
    payload: ChecklistConfirmPayload,
    ctx: AccessContext = Depends(_require_access("client_checklist", "edit")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    row = _resolve_checklist_occurrence(db, ctx, occurrence_id)
    item = db.query(TeamChecklistItem).filter(TeamChecklistItem.id == row.checklist_item_id).first()
    if not item:
        raise HTTPException(status_code=404, detail="Checklist item not found.")
    if not _can_confirm_checklist(db, ctx, row):
        raise HTTPException(status_code=403, detail="Only assigned users or admins can confirm this checklist item.")
    _validate_checklist_confirmation(item, payload)
    row.status = "confirmed"
    row.remarks = _clean(payload.remarks) or None
    row.custom_field_values = _safe_dict(payload.custom_field_values)
    row.confirmed_by = ctx.user.id
    row.confirmed_at = _now_utc()
    db.add(row)
    _log_activity(
        db,
        workspace_id=ctx.workspace.id,
        company_id=item.company_id,
        client_id=item.client_id,
        user_id=ctx.user.id,
        feature_key="client_checklist",
        action="confirmed",
        detail=f"Checklist confirmed: {item.title}",
        actor_name=ctx.user.full_name or ctx.user.email or "User",
    )
    db.commit()
    return {"occurrence": _serialize_checklist_occurrences(db, ctx, [row])[0]}


@router.post("/checklist/occurrences/{occurrence_id}/late-confirm")
def late_confirm_checklist_occurrence(
    occurrence_id: int,
    payload: ChecklistLateConfirmPayload,
    ctx: AccessContext = Depends(_require_access("client_checklist", "edit")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    row = _resolve_checklist_occurrence(db, ctx, occurrence_id)
    item = db.query(TeamChecklistItem).filter(TeamChecklistItem.id == row.checklist_item_id).first()
    if not item:
        raise HTTPException(status_code=404, detail="Checklist item not found.")
    settings = _team_setting(db, ctx.workspace.id, CHECKLIST_SETTINGS_KEY, DEFAULT_CHECKLIST_SETTINGS)
    if not settings.get("allow_late_confirmation", True):
        raise HTTPException(status_code=422, detail="Late confirmation is disabled in checklist settings.")
    if not _is_workspace_admin(ctx.user):
        raise HTTPException(status_code=403, detail="Only workspace owners/admins can late confirm checklist items.")
    if not _clean(payload.late_confirm_reason):
        raise HTTPException(status_code=422, detail="Late confirmation reason is required.")
    _validate_checklist_confirmation(item, payload)
    row.status = "late_confirmed"
    row.remarks = _clean(payload.remarks) or None
    row.custom_field_values = _safe_dict(payload.custom_field_values)
    row.is_late_confirm = True
    row.late_confirm_reason = _clean(payload.late_confirm_reason)
    row.confirmed_by = payload.user_id or ctx.user.id
    row.confirmed_at = _now_utc()
    db.add(row)
    _log_activity(
        db,
        workspace_id=ctx.workspace.id,
        company_id=item.company_id,
        client_id=item.client_id,
        user_id=row.confirmed_by,
        feature_key="client_checklist",
        action="late_confirmed",
        detail=f"Checklist late confirmed: {item.title}",
        actor_name=ctx.user.full_name or ctx.user.email or "User",
    )
    db.commit()
    return {"occurrence": _serialize_checklist_occurrences(db, ctx, [row])[0]}


@router.get("/checklist/holidays")
def checklist_holidays(
    client_id: int | None = Query(default=None),
    ctx: AccessContext = Depends(_require_access("client_checklist", "view")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    team_client = _resolve_team_client_filter(db, ctx, client_id) if client_id is not None else None
    query = db.query(TeamChecklistHoliday).filter(TeamChecklistHoliday.workspace_id == ctx.workspace.id)
    accessible_company_ids = [row.id for row in _team_clients(db, ctx)]
    query = query.filter(or_(TeamChecklistHoliday.company_id.is_(None), TeamChecklistHoliday.company_id.in_(accessible_company_ids or [-1])))
    if team_client:
        query = query.filter(TeamChecklistHoliday.client_id == team_client.id)
    rows = query.order_by(TeamChecklistHoliday.holiday_date.asc()).all()
    return {"rows": [_serialize_holiday(row) for row in rows]}


@router.post("/checklist/holidays", status_code=status.HTTP_201_CREATED)
def create_checklist_holiday(
    payload: ChecklistHolidayPayload,
    ctx: AccessContext = Depends(_require_access("client_checklist", "create")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    team_client = _resolve_team_client_filter(db, ctx, payload.client_id, required=True)
    row = TeamChecklistHoliday(
        workspace_id=ctx.workspace.id,
        company_id=team_client.company_id,
        client_id=team_client.id,
        holiday_date=payload.holiday_date,
        holiday_name=_clean(payload.holiday_name),
        description=_clean(payload.description) or None,
        is_weekend_exemption=bool(payload.is_weekend_exemption),
        created_by=ctx.user.id,
    )
    db.add(row)
    _log_activity(
        db,
        workspace_id=ctx.workspace.id,
        company_id=team_client.company_id,
        client_id=team_client.id,
        user_id=ctx.user.id,
        feature_key="client_checklist",
        action="holiday_created",
        detail=f"Checklist holiday added: {row.holiday_name}",
        actor_name=ctx.user.full_name or ctx.user.email or "User",
    )
    db.commit()
    db.refresh(row)
    return {"holiday": _serialize_holiday(row)}


@router.delete("/checklist/holidays/{holiday_id}")
def delete_checklist_holiday(
    holiday_id: int,
    ctx: AccessContext = Depends(_require_access("client_checklist", "delete")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    row = db.query(TeamChecklistHoliday).filter(TeamChecklistHoliday.id == holiday_id, TeamChecklistHoliday.workspace_id == ctx.workspace.id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Holiday not found.")
    if row.company_id and not can_access_entity_id(ctx.user, row.company_id):
        raise HTTPException(status_code=404, detail="Holiday not found.")
    db.delete(row)
    db.commit()
    return {"detail": "Holiday deleted."}


@router.get("/checklist/categories")
def checklist_categories(
    ctx: AccessContext = Depends(_require_access("client_checklist", "view")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    payload = _team_setting(db, ctx.workspace.id, CHECKLIST_CATEGORIES_KEY, {"items": []})
    return {"rows": _safe_list(payload.get("items"))}


@router.post("/checklist/categories", status_code=status.HTTP_201_CREATED)
def create_checklist_category(
    payload: ChecklistCategoryPayload,
    ctx: AccessContext = Depends(_require_access("client_checklist", "configure")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    current = _team_setting(db, ctx.workspace.id, CHECKLIST_CATEGORIES_KEY, {"items": []})
    items: list[dict[str, Any]] = []
    for item in _safe_list(current.get("items")):
        if isinstance(item, dict):
            items.append(item)
        else:
            items.append({"name": str(item), "color": "#64748b", "icon": "ListChecks", "display_order": len(items) + 1, "status": "active"})
    if not any(_feature_key(item.get("name")) == _feature_key(payload.name) for item in items):
        items.append(
            {
                "name": payload.name,
                "color": payload.color or "#2563eb",
                "icon": payload.icon or "ListChecks",
                "display_order": payload.display_order if payload.display_order is not None else len(items) + 1,
                "status": _feature_key(payload.status) or "active",
            }
        )
    updated = _set_team_setting(db, ctx.workspace.id, CHECKLIST_CATEGORIES_KEY, {"items": items}, {"items": []})
    db.commit()
    return {"rows": _safe_list(updated.get("items"))}


@router.get("/checklist/settings")
def get_checklist_settings(
    ctx: AccessContext = Depends(_require_access("client_checklist", "view")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    return {"settings": _team_setting(db, ctx.workspace.id, CHECKLIST_SETTINGS_KEY, DEFAULT_CHECKLIST_SETTINGS)}


@router.put("/checklist/settings")
def update_checklist_settings(
    payload: ChecklistSettingsPayload,
    ctx: AccessContext = Depends(_require_access("client_checklist", "configure")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    settings = _set_team_setting(db, ctx.workspace.id, CHECKLIST_SETTINGS_KEY, payload.model_dump(exclude_unset=True), DEFAULT_CHECKLIST_SETTINGS)
    db.commit()
    return {"settings": settings}


@router.get("/checklist/reports/summary")
def checklist_report_summary(
    client_id: int | None = Query(default=None),
    date_from: date | None = Query(default=None),
    date_to: date | None = Query(default=None),
    frequency: str | None = Query(default=None),
    status_filter: str | None = Query(default=None, alias="status"),
    assigned_user: int | None = Query(default=None),
    category: str | None = Query(default=None),
    ctx: AccessContext = Depends(_require_access("client_checklist", "view")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    team_client = _resolve_team_client_filter(db, ctx, client_id) if client_id is not None else None
    if date_from and date_to:
        _generate_checklist_occurrences(db, ctx, client_id=team_client.id if team_client else None, start=date_from, end=date_to)
    query = _checklist_report_query(
        db,
        ctx,
        client_id=team_client.id if team_client else None,
        date_from=date_from,
        date_to=date_to,
        frequency=frequency,
        status_value=status_filter,
        assigned_user=assigned_user,
        category=category,
    )
    total = query.count()
    confirmed = query.filter(TeamChecklistOccurrence.status == "confirmed").count()
    late_confirmed = query.filter(TeamChecklistOccurrence.status == "late_confirmed").count()
    return {
        "summary": {
            "total": total,
            "pending": query.filter(TeamChecklistOccurrence.status == "pending").count(),
            "confirmed": confirmed,
            "missed": query.filter(TeamChecklistOccurrence.status == "missed").count(),
            "late_confirmed": late_confirmed,
            "exempt": query.filter(TeamChecklistOccurrence.status == "exempt").count(),
            "completion_percentage": round(((confirmed + late_confirmed) / total) * 100, 2) if total else 0,
        }
    }


@router.get("/checklist/reports/detail")
def checklist_report_detail(
    client_id: int | None = Query(default=None),
    date_from: date | None = Query(default=None),
    date_to: date | None = Query(default=None),
    frequency: str | None = Query(default=None),
    status_filter: str | None = Query(default=None, alias="status"),
    assigned_user: int | None = Query(default=None),
    category: str | None = Query(default=None),
    ctx: AccessContext = Depends(_require_access("client_checklist", "view")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    team_client = _resolve_team_client_filter(db, ctx, client_id) if client_id is not None else None
    rows = (
        _checklist_report_query(
            db,
            ctx,
            client_id=team_client.id if team_client else None,
            date_from=date_from,
            date_to=date_to,
            frequency=frequency,
            status_value=status_filter,
            assigned_user=assigned_user,
            category=category,
        )
        .order_by(TeamChecklistOccurrence.occurrence_date.desc())
        .limit(200)
        .all()
    )
    return {"rows": _serialize_checklist_occurrences(db, ctx, rows)}


@router.get("/checklist/reports/item-performance")
def checklist_item_performance(
    client_id: int | None = Query(default=None),
    date_from: date | None = Query(default=None),
    date_to: date | None = Query(default=None),
    frequency: str | None = Query(default=None),
    status_filter: str | None = Query(default=None, alias="status"),
    assigned_user: int | None = Query(default=None),
    category: str | None = Query(default=None),
    ctx: AccessContext = Depends(_require_access("client_checklist", "view")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    team_client = _resolve_team_client_filter(db, ctx, client_id) if client_id is not None else None
    rows = _checklist_report_query(
        db,
        ctx,
        client_id=team_client.id if team_client else None,
        date_from=date_from,
        date_to=date_to,
        frequency=frequency,
        status_value=status_filter,
        assigned_user=assigned_user,
        category=category,
    ).all()
    grouped: dict[int, dict[str, Any]] = {}
    item_map = {row.id: row for row in db.query(TeamChecklistItem).filter(TeamChecklistItem.id.in_([row.checklist_item_id for row in rows] or [-1])).all()}
    for row in rows:
        item = item_map.get(row.checklist_item_id)
        bucket = grouped.setdefault(row.checklist_item_id, {"checklist_item_id": row.checklist_item_id, "title": item.title if item else "-", "total": 0, "confirmed": 0, "late_confirmed": 0, "missed": 0, "pending": 0, "exempt": 0})
        bucket["total"] += 1
        bucket[row.status] = bucket.get(row.status, 0) + 1
    for bucket in grouped.values():
        done = bucket.get("confirmed", 0) + bucket.get("late_confirmed", 0)
        bucket["completion_percentage"] = round((done / bucket["total"]) * 100, 2) if bucket["total"] else 0
    return {"rows": list(grouped.values())}


@router.get("/checklist/reports/user-performance")
def checklist_user_performance(
    client_id: int | None = Query(default=None),
    date_from: date | None = Query(default=None),
    date_to: date | None = Query(default=None),
    frequency: str | None = Query(default=None),
    status_filter: str | None = Query(default=None, alias="status"),
    assigned_user: int | None = Query(default=None),
    category: str | None = Query(default=None),
    ctx: AccessContext = Depends(_require_access("client_checklist", "view")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    team_client = _resolve_team_client_filter(db, ctx, client_id) if client_id is not None else None
    rows = (
        _checklist_report_query(
            db,
            ctx,
            client_id=team_client.id if team_client else None,
            date_from=date_from,
            date_to=date_to,
            frequency=frequency,
            status_value=status_filter,
            assigned_user=assigned_user,
            category=category,
        )
        .with_entities(TeamChecklistOccurrence.confirmed_by, func.count(TeamChecklistOccurrence.id))
        .filter(TeamChecklistOccurrence.confirmed_by.isnot(None))
        .group_by(TeamChecklistOccurrence.confirmed_by)
        .all()
    )
    names = _user_name_map(db, [user_id for user_id, _ in rows if user_id])
    return {"rows": [{"user_id": user_id, "user_name": names.get(user_id or -1), "confirmed_count": count} for user_id, count in rows]}


@router.get("/checklist/export/csv")
def checklist_export_csv(
    client_id: int | None = Query(default=None),
    date_from: date | None = Query(default=None),
    date_to: date | None = Query(default=None),
    frequency: str | None = Query(default=None),
    status_filter: str | None = Query(default=None, alias="status"),
    assigned_user: int | None = Query(default=None),
    category: str | None = Query(default=None),
    ctx: AccessContext = Depends(_require_access("client_checklist", "export")),
    db: Session = Depends(get_db),
) -> StreamingResponse:
    team_client = _resolve_team_client_filter(db, ctx, client_id) if client_id is not None else None
    rows = [
        row
        for row in (
            _checklist_report_query(
                db,
                ctx,
                client_id=team_client.id if team_client else None,
                date_from=date_from,
                date_to=date_to,
                frequency=frequency,
                status_value=status_filter,
                assigned_user=assigned_user,
                category=category,
            )
            .order_by(TeamChecklistOccurrence.occurrence_date.desc())
            .limit(500)
            .all()
        )
    ]
    return _csv_response("team_checklist.csv", _serialize_checklist_occurrences(db, ctx, rows))


@router.get("/checklist/export/pdf")
def checklist_export_pdf(
    client_id: int | None = Query(default=None),
    date_from: date | None = Query(default=None),
    date_to: date | None = Query(default=None),
    frequency: str | None = Query(default=None),
    status_filter: str | None = Query(default=None, alias="status"),
    assigned_user: int | None = Query(default=None),
    category: str | None = Query(default=None),
    ctx: AccessContext = Depends(_require_access("client_checklist", "export")),
    db: Session = Depends(get_db),
) -> Response:
    summary = checklist_report_summary(client_id=client_id, date_from=date_from, date_to=date_to, frequency=frequency, status_filter=status_filter, assigned_user=assigned_user, category=category, ctx=ctx, db=db)["summary"]
    lines = [
        "TEAM Checklist Summary",
        f"Total: {summary['total']}",
        f"Pending: {summary['pending']}",
        f"Confirmed: {summary['confirmed']}",
        f"Missed: {summary['missed']}",
        f"Late Confirmed: {summary['late_confirmed']}",
        f"Exempt: {summary['exempt']}",
        f"Completion: {summary['completion_percentage']}%",
    ]
    return _pdf_response("team_checklist.pdf", lines)


@router.get("/recurring/series")
def recurring_series_list(
    client_id: int | None = Query(default=None),
    project_id: int | None = Query(default=None),
    status_filter: str | None = Query(default=None, alias="status"),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=100, ge=1, le=200),
    ctx: AccessContext = Depends(_require_access("recurring_tasks", "view")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    team_client = _resolve_team_client_filter(db, ctx, client_id) if client_id is not None else None
    query = (
        db.query(TeamRecurringSeries)
        .filter(TeamRecurringSeries.workspace_id == ctx.workspace.id)
        .filter(TeamRecurringSeries.deleted_at.is_(None))
    )
    accessible_company_ids = [row.id for row in _team_clients(db, ctx)]
    query = query.filter(or_(TeamRecurringSeries.company_id.is_(None), TeamRecurringSeries.company_id.in_(accessible_company_ids or [-1])))
    if team_client:
        query = query.filter(TeamRecurringSeries.client_id == team_client.id)
    if project_id:
        query = query.filter(TeamRecurringSeries.project_id == project_id)
    if status_filter:
        query = query.filter(TeamRecurringSeries.status == _feature_key(status_filter))
    rows, pagination = _paginate_query(query.order_by(TeamRecurringSeries.updated_at.desc(), TeamRecurringSeries.id.desc()), page, page_size)
    return {"rows": _serialize_recurring_series_rows(db, rows), "pagination": pagination}


@router.get("/recurring/series/{series_id}")
def recurring_series_detail(
    series_id: int,
    ctx: AccessContext = Depends(_require_access("recurring_tasks", "view")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    row = _resolve_recurring_series(db, ctx, series_id)
    return {"series": _serialize_recurring_series_rows(db, [row])[0]}


@router.post("/recurring/series", status_code=status.HTTP_201_CREATED)
def create_recurring_series(
    payload: RecurringSeriesPayload,
    ctx: AccessContext = Depends(_require_access("recurring_tasks", "create")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    if payload.project_id is None:
        raise HTTPException(status_code=422, detail="Project is required.")
    if not payload.start_date:
        raise HTTPException(status_code=422, detail="Start Date is required.")
    if not _safe_dict(payload.recurrence_rule):
        raise HTTPException(status_code=422, detail="Recurrence Rule is required.")
    project = _resolve_project(db, ctx, payload.project_id)
    team_client = _resolve_team_client_filter(db, ctx, payload.client_id) if payload.client_id else None
    if team_client is None and project.client_id:
        team_client = (
            db.query(TeamClient)
            .filter(TeamClient.workspace_id == ctx.workspace.id)
            .filter(TeamClient.company_id == project.client_id)
            .filter(TeamClient.deleted_at.is_(None))
            .first()
        )
    company_id = team_client.company_id if team_client else project.client_id
    if company_id and not can_access_entity_id(ctx.user, company_id):
        raise HTTPException(status_code=404, detail="Client not found.")
    row = TeamRecurringSeries(
        workspace_id=ctx.workspace.id,
        company_id=company_id,
        project_id=project.id,
        client_id=team_client.id if team_client else None,
        title=_clean(payload.title),
        description=_clean(payload.description) or None,
        recurrence_rule=_normalize_recurrence_rule(_safe_dict(payload.recurrence_rule)),
        start_date=payload.start_date,
        end_date=payload.end_date,
        timezone=_clean(payload.timezone) or None,
        assignment_strategy=_feature_key(payload.assignment_strategy) or "fixed",
        default_assignee_id=payload.default_assignee_id,
        rotation_members=_safe_list(payload.rotation_members),
        task_template=_safe_dict(payload.task_template),
        status=_feature_key(payload.status) or "active",
        created_by=ctx.user.id,
        updated_by=ctx.user.id,
    )
    db.add(row)
    _log_activity(
        db,
        workspace_id=ctx.workspace.id,
        company_id=company_id,
        client_id=company_id,
        project_id=project.id,
        user_id=ctx.user.id,
        feature_key="recurring_tasks",
        action="created",
        module="recurring_tasks",
        detail=f"Recurring series created: {row.title}",
        actor_name=ctx.user.full_name or ctx.user.email or "User",
    )
    db.commit()
    db.refresh(row)
    return {"series": _serialize_recurring_series_rows(db, [row])[0]}


@router.put("/recurring/series/{series_id}")
def update_recurring_series(
    series_id: int,
    payload: RecurringSeriesUpdate,
    ctx: AccessContext = Depends(_require_access("recurring_tasks", "edit")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    row = _resolve_recurring_series(db, ctx, series_id)
    for key, value in payload.model_dump(exclude_unset=True).items():
        if key == "project_id" and value is not None:
            project = _resolve_project(db, ctx, value)
            row.project_id = project.id
            row.company_id = project.client_id
        elif key == "client_id" and value is not None:
            team_client = _resolve_team_client_filter(db, ctx, value)
            row.client_id = team_client.id if team_client else None
            row.company_id = team_client.company_id if team_client else row.company_id
        elif key in {"assignment_strategy", "status"} and value is not None:
            setattr(row, key, _feature_key(value))
        elif key == "recurrence_rule" and value is not None:
            row.recurrence_rule = _normalize_recurrence_rule(_safe_dict(value))
        elif key == "task_template" and value is not None:
            setattr(row, key, _safe_dict(value))
        elif key == "rotation_members" and value is not None:
            setattr(row, key, _safe_list(value))
        elif isinstance(value, str):
            setattr(row, key, _clean(value) or None)
        else:
            setattr(row, key, value)
    row.updated_by = ctx.user.id
    db.add(row)
    _log_activity(
        db,
        workspace_id=ctx.workspace.id,
        company_id=row.company_id,
        client_id=row.company_id,
        project_id=row.project_id,
        user_id=ctx.user.id,
        feature_key="recurring_tasks",
        action="updated",
        module="recurring_tasks",
        detail=f"Recurring series updated: {row.title}",
        actor_name=ctx.user.full_name or ctx.user.email or "User",
    )
    db.commit()
    return {"series": _serialize_recurring_series_rows(db, [row])[0]}


@router.delete("/recurring/series/{series_id}")
def delete_recurring_series(
    series_id: int,
    ctx: AccessContext = Depends(_require_access("recurring_tasks", "delete")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    row = _resolve_recurring_series(db, ctx, series_id)
    row.deleted_at = _now_utc()
    row.status = "deleted"
    db.add(row)
    _log_activity(
        db,
        workspace_id=ctx.workspace.id,
        company_id=row.company_id,
        client_id=row.company_id,
        project_id=row.project_id,
        user_id=ctx.user.id,
        feature_key="recurring_tasks",
        action="deleted",
        module="recurring_tasks",
        detail=f"Recurring series deleted: {row.title}",
        actor_name=ctx.user.full_name or ctx.user.email or "User",
    )
    db.commit()
    return {"detail": "Recurring series deleted."}


@router.patch("/recurring/series/{series_id}/pause")
def pause_recurring_series(
    series_id: int,
    ctx: AccessContext = Depends(_require_access("recurring_tasks", "edit")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    row = _resolve_recurring_series(db, ctx, series_id)
    row.status = "paused"
    db.add(row)
    _log_activity(
        db,
        workspace_id=ctx.workspace.id,
        company_id=row.company_id,
        client_id=row.company_id,
        project_id=row.project_id,
        user_id=ctx.user.id,
        feature_key="recurring_tasks",
        action="paused",
        module="recurring_tasks",
        detail=f"Recurring series paused: {row.title}",
        actor_name=ctx.user.full_name or ctx.user.email or "User",
    )
    db.commit()
    return {"detail": "Recurring series paused."}


@router.patch("/recurring/series/{series_id}/resume")
def resume_recurring_series(
    series_id: int,
    ctx: AccessContext = Depends(_require_access("recurring_tasks", "edit")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    row = _resolve_recurring_series(db, ctx, series_id)
    row.status = "active"
    db.add(row)
    _log_activity(
        db,
        workspace_id=ctx.workspace.id,
        company_id=row.company_id,
        client_id=row.company_id,
        project_id=row.project_id,
        user_id=ctx.user.id,
        feature_key="recurring_tasks",
        action="resumed",
        module="recurring_tasks",
        detail=f"Recurring series resumed: {row.title}",
        actor_name=ctx.user.full_name or ctx.user.email or "User",
    )
    db.commit()
    return {"detail": "Recurring series resumed."}


@router.post("/recurring/series/{series_id}/preview")
def preview_recurring_series(
    series_id: int,
    payload: RecurringGeneratePayload,
    ctx: AccessContext = Depends(_require_access("recurring_tasks", "view")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    row = _resolve_recurring_series(db, ctx, series_id)
    preview = _recurring_preview_dates(db, row, payload)
    return {"rows": [item.isoformat() for item in preview]}


@router.post("/recurring/series/{series_id}/generate")
def generate_recurring_instances(
    series_id: int,
    payload: RecurringGeneratePayload,
    ctx: AccessContext = Depends(_require_access("recurring_tasks", "create")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    row = _resolve_recurring_series(db, ctx, series_id)
    if row.status != "active":
        raise HTTPException(status_code=422, detail="Paused recurring series cannot generate tasks.")
    preview = _recurring_preview_dates(db, row, payload)
    created_ids: list[int] = []
    skipped_duplicates = 0
    project = _resolve_project(db, ctx, row.project_id) if row.project_id else None
    template = _safe_dict(row.task_template)
    rotation = [int(item) for item in _safe_list(row.rotation_members) if str(item).isdigit()]
    for index, occurrence_date in enumerate(preview):
        external_id = _recurring_task_external_id(row.id, occurrence_date)
        duplicate = db.query(TeamTask).filter(TeamTask.workspace_id == ctx.workspace.id, TeamTask.external_id == external_id, TeamTask.deleted_at.is_(None)).first()
        if duplicate:
            skipped_duplicates += 1
            continue
        due_offset = int(template.get("due_offset_days") or template.get("lead_days") or 0)
        due_date = occurrence_date + timedelta(days=due_offset)
        assignee_id = None
        strategy = _feature_key(row.assignment_strategy) or "fixed"
        if strategy == "fixed":
            assignee_id = row.default_assignee_id
        elif strategy == "round_robin" and rotation:
            assignee_id = rotation[index % len(rotation)]
        task = TeamTask(
            workspace_id=ctx.workspace.id,
            company_id=row.company_id or (project.client_id if project else None),
            client_id=row.company_id or (project.client_id if project else None),
            project_id=project.id if project else None,
            task_code=generate_team_task_code(db, workspace_id=ctx.workspace.id, company_id=row.company_id or (project.client_id if project else None)),
            title=_clean(template.get("task_name") or template.get("title") or row.title),
            name=_clean(template.get("task_name") or template.get("title") or row.title),
            description=_clean(template.get("description")) or row.description,
            assignee_id=assignee_id,
            stage=_feature_key(template.get("stage") or "planned"),
            status=_feature_key(template.get("status") or "open"),
            priority=_feature_key(template.get("priority") or "medium"),
            start_date=occurrence_date,
            due_date=due_date,
            target_date=due_date,
            task_type="task",
            approval_status="pending" if template.get("requires_approval") else "not_required",
            recurrence_rule=f"series:{row.id}",
            category=_clean(template.get("category")) or None,
            section=_clean(template.get("section")) or None,
            estimated_hours=float(template.get("estimated_hours")) if template.get("estimated_hours") not in (None, "") else None,
            tags=_clean_list(template.get("tags") if isinstance(template.get("tags"), list) else str(template.get("tags") or "").split(",")),
            external_id=external_id,
            notes=f"Generated from recurring series #{row.id} for {occurrence_date.isoformat()}",
            created_by=ctx.user.id,
            updated_by=ctx.user.id,
        )
        db.add(task)
        db.flush()
        created_ids.append(task.id)
        _log_activity(
            db,
            workspace_id=ctx.workspace.id,
            company_id=task.client_id,
            client_id=task.client_id,
            project_id=task.project_id,
            task_id=task.id,
            user_id=ctx.user.id,
            feature_key="recurring_tasks",
            action="generated",
            module="recurring_tasks",
            detail=f"Recurring task generated: {task.title} ({occurrence_date.isoformat()})",
            actor_name=ctx.user.full_name or ctx.user.email or "User",
        )
    db.commit()
    return {"created_task_ids": created_ids, "skipped_duplicates": skipped_duplicates}


@router.post("/recurring/series/{series_id}/exceptions", status_code=status.HTTP_201_CREATED)
def create_recurring_exception(
    series_id: int,
    payload: RecurringExceptionPayload,
    ctx: AccessContext = Depends(_require_access("recurring_tasks", "edit")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    series = _resolve_recurring_series(db, ctx, series_id)
    if payload.exception_type == "move" and not payload.new_date:
        raise HTTPException(status_code=422, detail="New date is required for move exceptions.")
    row = TeamRecurringException(
        series_id=series_id,
        original_date=payload.original_date,
        exception_type=_feature_key(payload.exception_type),
        new_date=payload.new_date,
        reason=_clean(payload.reason) or None,
        created_by=ctx.user.id,
    )
    db.add(row)
    _log_activity(
        db,
        workspace_id=ctx.workspace.id,
        company_id=series.company_id,
        client_id=series.company_id,
        project_id=series.project_id,
        user_id=ctx.user.id,
        feature_key="recurring_tasks",
        action=f"exception_{_feature_key(payload.exception_type)}",
        module="recurring_tasks",
        detail=f"Recurring exception added for {series.title}: {payload.original_date}",
        actor_name=ctx.user.full_name or ctx.user.email or "User",
    )
    db.commit()
    db.refresh(row)
    return {"exception": _serialize_recurring_exception(row)}


@router.delete("/recurring/exceptions/{exception_id}")
def delete_recurring_exception(
    exception_id: int,
    ctx: AccessContext = Depends(_require_access("recurring_tasks", "delete")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    row = db.query(TeamRecurringException).filter(TeamRecurringException.id == exception_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Recurring exception not found.")
    _resolve_recurring_series(db, ctx, row.series_id)
    db.delete(row)
    db.commit()
    return {"detail": "Recurring exception deleted."}


@router.get("/recurring/audit")
def recurring_audit(
    ctx: AccessContext = Depends(_require_access("recurring_tasks", "view")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    rows = db.query(TeamActivityLog).filter(TeamActivityLog.workspace_id == ctx.workspace.id, TeamActivityLog.module == "recurring_tasks").order_by(TeamActivityLog.created_at.desc()).limit(100).all()
    return {"rows": [_serialize_activity(row, client_name=None) for row in rows]}


@router.get("/chat/threads")
def chat_threads(
    q: str | None = Query(default=None),
    ctx: AccessContext = Depends(_require_access("chat", "view")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    member_thread_ids = [row.thread_id for row in db.query(TeamChatThreadMember).filter(TeamChatThreadMember.user_id == ctx.user.id).all()]
    query = db.query(TeamChatThread).filter(TeamChatThread.workspace_id == ctx.workspace.id, TeamChatThread.id.in_(member_thread_ids or [-1]))
    if q:
        query = query.filter(TeamChatThread.name.ilike(f"%{q.strip()}%"))
    rows = query.order_by(TeamChatThread.updated_at.desc()).all()
    members = _thread_member_payloads(db, [row.id for row in rows])
    return {"rows": [_serialize_thread_enriched(db, ctx, row, members=members.get(row.id, [])) for row in rows]}


@router.post("/chat/threads/dm", status_code=status.HTTP_201_CREATED)
@router.post("/chat/dm-thread", status_code=status.HTTP_201_CREATED)
def create_dm_thread(
    payload: ChatThreadCreatePayload,
    ctx: AccessContext = Depends(_require_access("chat", "create")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    client = _resolve_client(db, ctx, payload.client_id) if payload.client_id else None
    target_user_id = _chat_target_user_id(payload)
    if not target_user_id:
        raise HTTPException(status_code=422, detail="Please select a member to start chat.")
    if int(target_user_id) == int(ctx.user.id):
        raise HTTPException(status_code=422, detail="Select another member to start a direct message.")
    _resolve_user(db, target_user_id, ctx)
    user_ids = sorted({int(ctx.user.id), int(target_user_id)})
    query = db.query(TeamChatThread).filter(
        TeamChatThread.workspace_id == ctx.workspace.id,
        TeamChatThread.thread_type == "dm",
    )
    if client:
        query = query.filter(TeamChatThread.company_id == client.id)
    else:
        query = query.filter(TeamChatThread.company_id.is_(None))
    for candidate in query.all():
        candidate_member_ids = sorted(
            int(row.user_id)
            for row in db.query(TeamChatThreadMember.user_id).filter(TeamChatThreadMember.thread_id == candidate.id).all()
        )
        if candidate_member_ids == user_ids:
            return {"thread": _serialize_thread_enriched(db, ctx, candidate)}
    thread = TeamChatThread(workspace_id=ctx.workspace.id, company_id=client.id if client else None, thread_type="dm", name=None, created_by=ctx.user.id)
    db.add(thread)
    db.flush()
    for user_id in user_ids:
        db.add(TeamChatThreadMember(thread_id=thread.id, user_id=user_id, role="member"))
    db.commit()
    return {"thread": _serialize_thread_enriched(db, ctx, thread)}


@router.post("/chat/threads/group", status_code=status.HTTP_201_CREATED)
@router.post("/chat/group-thread", status_code=status.HTTP_201_CREATED)
def create_group_thread(
    payload: ChatThreadCreatePayload,
    ctx: AccessContext = Depends(_require_access("chat", "create")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    client = _resolve_client(db, ctx, payload.client_id) if payload.client_id else None
    group_name = _clean(payload.name)
    if not group_name:
        raise HTTPException(status_code=422, detail="Please enter group name.")
    selected_member_ids = [user_id for user_id in _chat_payload_member_ids(payload) if int(user_id) != int(ctx.user.id)]
    if not selected_member_ids:
        raise HTTPException(status_code=422, detail="Please select at least one member.")
    for user_id in selected_member_ids:
        _resolve_user(db, user_id, ctx)
    thread = TeamChatThread(workspace_id=ctx.workspace.id, company_id=client.id if client else None, thread_type="group", name=group_name, created_by=ctx.user.id)
    db.add(thread)
    db.flush()
    user_ids = [int(ctx.user.id), *selected_member_ids]
    for user_id in user_ids:
        db.add(TeamChatThreadMember(thread_id=thread.id, user_id=user_id, role="admin" if user_id == ctx.user.id else "member"))
    db.commit()
    return {"thread": _serialize_thread_enriched(db, ctx, thread)}


@router.put("/chat/group-thread/{thread_id}")
def update_group_thread(
    thread_id: int,
    payload: ChatGroupUpdatePayload,
    ctx: AccessContext = Depends(_require_access("chat", "edit")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    thread = _resolve_thread(db, ctx, thread_id)
    if thread.thread_type != "group":
        raise HTTPException(status_code=422, detail="Only group chats can be renamed.")
    if not _can_manage_thread(db, ctx, thread):
        raise HTTPException(status_code=403, detail="Only group admins can rename this group.")
    thread.name = _clean(payload.name)
    db.add(thread)
    db.commit()
    return {"thread": _serialize_thread_enriched(db, ctx, thread)}


@router.post("/chat/threads/{thread_id}/members", status_code=status.HTTP_201_CREATED)
def add_thread_member(
    thread_id: int,
    payload: ChatMemberPayload,
    ctx: AccessContext = Depends(_require_access("chat", "edit")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    thread = _resolve_thread(db, ctx, thread_id)
    if thread.thread_type != "group":
        raise HTTPException(status_code=422, detail="Members can only be managed for group chats.")
    if not _can_manage_thread(db, ctx, thread):
        raise HTTPException(status_code=403, detail="Only group admins can add members.")
    _resolve_user(db, payload.user_id, ctx)
    existing = db.query(TeamChatThreadMember).filter(TeamChatThreadMember.thread_id == thread_id, TeamChatThreadMember.user_id == payload.user_id).first()
    if existing:
        member_payload = next((item for item in _thread_member_payloads(db, [thread_id]).get(thread_id, []) if item.get("id") == existing.id), None)
        return {"member": member_payload or {"id": existing.id, "user_id": existing.user_id, "role": existing.role}}
    row = TeamChatThreadMember(thread_id=thread_id, user_id=payload.user_id, role=_feature_key(payload.role) or "member")
    db.add(row)
    db.commit()
    db.refresh(row)
    return {"member": {"id": row.id, "user_id": row.user_id, "role": row.role}}


@router.delete("/chat/threads/{thread_id}/members/{member_id}")
def remove_thread_member(
    thread_id: int,
    member_id: int,
    ctx: AccessContext = Depends(_require_access("chat", "edit")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    thread = _resolve_thread(db, ctx, thread_id)
    if thread.thread_type != "group":
        raise HTTPException(status_code=422, detail="Members can only be managed for group chats.")
    if not _can_manage_thread(db, ctx, thread):
        raise HTTPException(status_code=403, detail="Only group admins can remove members.")
    row = db.query(TeamChatThreadMember).filter(TeamChatThreadMember.thread_id == thread_id, TeamChatThreadMember.id == member_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Thread member not found.")
    db.delete(row)
    db.commit()
    return {"detail": "Thread member removed."}


@router.get("/chat/messages")
def chat_messages(
    thread_id: int,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=50, ge=1, le=200),
    ctx: AccessContext = Depends(_require_access("chat", "view")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    _resolve_thread(db, ctx, thread_id)
    query = db.query(TeamChatMessage).filter(TeamChatMessage.thread_id == thread_id, TeamChatMessage.deleted_at.is_(None))
    rows, pagination = _paginate_query(query.order_by(TeamChatMessage.created_at.desc(), TeamChatMessage.id.desc()), page, page_size)
    rows = list(reversed(rows))
    client_names = _client_name_map(_team_clients(db, ctx))
    return {"rows": [_serialize_chat(row, client_name=client_names.get(row.client_id or -1)) for row in rows], "pagination": pagination}


@router.post("/chat/messages", status_code=status.HTTP_201_CREATED)
def post_chat_message(
    payload: ChatMessagePayload,
    ctx: AccessContext = Depends(_require_access("chat", "create")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    thread = _resolve_thread(db, ctx, payload.thread_id)
    membership = db.query(TeamChatThreadMember).filter(TeamChatThreadMember.thread_id == thread.id, TeamChatThreadMember.user_id == ctx.user.id).first()
    if not membership:
        raise HTTPException(status_code=403, detail="You are not a member of this chat thread.")
    message_text = _clean(payload.message)
    if not message_text:
        raise HTTPException(status_code=422, detail="Message cannot be empty.")
    author_name = _clean(ctx.user.full_name or ctx.user.username or ctx.user.email) or "EDOX User"
    row = TeamChatMessage(
        workspace_id=ctx.workspace.id,
        company_id=thread.company_id,
        client_id=thread.company_id,
        thread_id=thread.id,
        sender_id=ctx.user.id,
        author_name=author_name,
        message=message_text,
        content=message_text,
        mentions=_safe_list(payload.mentions),
    )
    db.add(row)
    db.flush()
    thread.updated_at = _now_utc()
    db.add(thread)
    membership.last_read_message_id = row.id
    db.add(membership)
    for member in db.query(TeamChatThreadMember).filter(TeamChatThreadMember.thread_id == thread.id, TeamChatThreadMember.user_id != ctx.user.id).all():
        _create_notification(
            db,
            workspace_id=ctx.workspace.id,
            company_id=thread.company_id,
            client_id=thread.company_id,
            user_id=member.user_id,
            title=f"New message in {thread.name or 'TEAM chat'}",
            message=f"{author_name}: {message_text[:120]}",
            category="chat",
            action_url="/team/chat",
            metadata={"thread_id": thread.id, "chat_message_id": row.id},
        )
    for mentioned_user_id in _safe_list(payload.mentions):
        _create_notification(
            db,
            workspace_id=ctx.workspace.id,
            company_id=thread.company_id,
            client_id=thread.company_id,
            user_id=int(mentioned_user_id),
            title="You were mentioned",
            message=f"{author_name} mentioned you in TEAM chat.",
            category="chat",
            action_url="/team/chat",
            metadata={"thread_id": thread.id, "chat_message_id": row.id},
        )
    db.commit()
    db.refresh(row)
    return {"message": _serialize_chat(row, client_name=None)}


@router.patch("/chat/mark-read")
def mark_chat_read(
    payload: ChatReadPayload,
    ctx: AccessContext = Depends(_require_access("chat", "view")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    row = db.query(TeamChatThreadMember).filter(TeamChatThreadMember.thread_id == payload.thread_id, TeamChatThreadMember.user_id == ctx.user.id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Thread membership not found.")
    latest = db.query(func.max(TeamChatMessage.id)).filter(TeamChatMessage.thread_id == payload.thread_id, TeamChatMessage.deleted_at.is_(None)).scalar()
    row.last_read_message_id = payload.last_read_message_id or latest
    db.add(row)
    db.commit()
    return {"detail": "Chat thread marked read."}


@router.get("/chat/unread-count")
def unread_chat_count(
    ctx: AccessContext = Depends(_require_access("chat", "view")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    memberships = db.query(TeamChatThreadMember).filter(TeamChatThreadMember.user_id == ctx.user.id).all()
    count = 0
    for membership in memberships:
        latest = db.query(func.max(TeamChatMessage.id)).filter(TeamChatMessage.thread_id == membership.thread_id, TeamChatMessage.deleted_at.is_(None)).scalar()
        if latest and (membership.last_read_message_id or 0) < latest:
            count += 1
    return {"count": count}


@router.get("/chat/search-messages")
def search_chat_messages(
    q: str = Query(min_length=1),
    ctx: AccessContext = Depends(_require_access("chat", "view")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    term = f"%{q.strip()}%"
    member_thread_ids = [row.thread_id for row in db.query(TeamChatThreadMember).filter(TeamChatThreadMember.user_id == ctx.user.id).all()]
    rows = db.query(TeamChatMessage).filter(TeamChatMessage.workspace_id == ctx.workspace.id, TeamChatMessage.thread_id.in_(member_thread_ids or [-1]), TeamChatMessage.message.ilike(term), TeamChatMessage.deleted_at.is_(None)).order_by(TeamChatMessage.created_at.desc()).limit(50).all()
    return {"rows": [_serialize_chat(row, client_name=None) for row in rows]}


@router.get("/chat/mentionables")
def chat_mentionables(
    ctx: AccessContext = Depends(_require_access("chat", "view")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    workspace_user_ids = _workspace_user_ids(db, ctx.workspace.id)
    role_rows = db.execute(
        text(
            """
            SELECT user_id, role
            FROM workspace_user_links
            WHERE workspace_id = :workspace_id
            """
        ),
        {"workspace_id": ctx.workspace.id},
    ).fetchall()
    workspace_user_id_set = set(workspace_user_ids)
    roles_by_user_id = {int(row.user_id): row.role for row in role_rows if row.user_id is not None and int(row.user_id) in workspace_user_id_set}
    rows = (
        db.query(GlobalUser)
        .filter(GlobalUser.id.in_(workspace_user_ids or [-1]))
        .filter(GlobalUser.is_active.is_(True))
        .order_by(GlobalUser.full_name.asc())
        .all()
    )
    return {
        "rows": [
            {
                "id": row.id,
                "label": _clean(row.full_name or row.username or row.email) or f"User {row.id}",
                "email": row.email,
                "role": roles_by_user_id.get(int(row.id)),
            }
            for row in rows
        ]
    }


@router.get("/chat/mentionables/all")
def chat_mentionables_all(
    ctx: AccessContext = Depends(_require_access("chat", "view")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    workspace_user_ids = _workspace_user_ids(db, ctx.workspace.id)
    users = [
        {"id": row.id, "type": "user", "label": _clean(row.full_name or row.email) or f"User {row.id}", "subtitle": row.email}
        for row in db.query(GlobalUser).filter(GlobalUser.id.in_(workspace_user_ids or [-1])).filter(GlobalUser.is_active.is_(True)).order_by(GlobalUser.full_name.asc()).limit(100).all()
    ]
    projects = [
        {"id": row.id, "type": "project", "label": row.name, "subtitle": row.project_code or row.code}
        for row in db.query(TeamProject).filter(TeamProject.workspace_id == ctx.workspace.id, TeamProject.deleted_at.is_(None)).order_by(TeamProject.updated_at.desc()).limit(50).all()
        if not row.client_id or can_access_entity_id(ctx.user, row.client_id)
    ]
    tasks = [
        {"id": row.id, "type": "task", "label": row.title, "subtitle": row.task_code}
        for row in db.query(TeamTask).filter(TeamTask.workspace_id == ctx.workspace.id, TeamTask.deleted_at.is_(None)).order_by(TeamTask.updated_at.desc()).limit(50).all()
        if not row.client_id or can_access_entity_id(ctx.user, row.client_id)
    ]
    return {"rows": [*users, *projects, *tasks]}


@router.post("/attachments/upload", status_code=status.HTTP_201_CREATED)
def upload_team_attachments(
    entity_type: str = Form(...),
    entity_id: int = Form(...),
    description: str | None = Form(default=None),
    files: list[UploadFile] = File(...),
    ctx: AccessContext = Depends(_require_access("attachments", "create")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    if len(files) > MAX_ATTACHMENT_FILES:
        raise HTTPException(status_code=422, detail=f"Maximum {MAX_ATTACHMENT_FILES} files allowed per upload.")
    normalized_entity_type, normalized_entity_id, company_id = _validate_task_entity_access(db, ctx, entity_type, entity_id)
    TEAM_UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    rows: list[TeamAttachment] = []
    for upload in files:
        suffix = Path(upload.filename or "").suffix.lower()
        if suffix not in ALLOWED_ATTACHMENT_EXTENSIONS:
            raise HTTPException(status_code=422, detail=f"Unsupported file type: {suffix or 'unknown'}.")
        stored_name = f"{secrets.token_hex(8)}{suffix}"
        original_file_name = _sanitize_original_filename(upload.filename, stored_name)
        if not _attachment_mime_allowed(original_file_name, upload.content_type):
            raise HTTPException(status_code=422, detail="Uploaded file type does not match the allowed attachment types.")
        content = upload.file.read()
        if not content:
            raise HTTPException(status_code=422, detail=f"{original_file_name} is empty.")
        if len(content) > MAX_ATTACHMENT_SIZE_BYTES:
            raise HTTPException(status_code=422, detail=f"{original_file_name} exceeds the 10MB limit.")
        target = (TEAM_UPLOAD_DIR / stored_name).resolve()
        _safe_attachment_path(str(target))
        target.write_bytes(content)
        row = TeamAttachment(
            workspace_id=ctx.workspace.id,
            company_id=company_id,
            entity_type=normalized_entity_type,
            entity_id=normalized_entity_id,
            original_file_name=original_file_name,
            stored_file_name=stored_name,
            file_path=str(target),
            mime_type=mimetypes.guess_type(original_file_name)[0] or upload.content_type,
            file_size=len(content),
            uploaded_by=ctx.user.id,
            description=_clean(description) or None,
        )
        db.add(row)
        db.flush()
        _log_activity(
            db,
            workspace_id=ctx.workspace.id,
            company_id=company_id,
            client_id=company_id,
            user_id=ctx.user.id,
            feature_key="attachments",
            action="uploaded",
            detail=f"Attachment '{row.original_file_name}' uploaded.",
            module="attachments",
            metadata={"attachment_id": row.id, "entity_type": normalized_entity_type, "entity_id": normalized_entity_id},
            actor_name=ctx.user.full_name,
        )
        rows.append(row)
    db.commit()
    return {"rows": [_serialize_attachment(row) for row in rows]}


@router.get("/attachments/by-entity")
def list_attachments_by_entity(
    entity_type: str,
    entity_id: int,
    ctx: AccessContext = Depends(_require_access("attachments", "view")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    normalized_entity_type, normalized_entity_id, _ = _validate_task_entity_access(db, ctx, entity_type, entity_id)
    rows = db.query(TeamAttachment).filter(TeamAttachment.workspace_id == ctx.workspace.id, TeamAttachment.entity_type == normalized_entity_type, TeamAttachment.entity_id == normalized_entity_id, TeamAttachment.deleted_at.is_(None)).order_by(TeamAttachment.created_at.desc()).all()
    return {"rows": [_serialize_attachment(row) for row in rows]}


@router.get("/attachments/{attachment_id}/download")
def download_attachment(
    attachment_id: int,
    ctx: AccessContext = Depends(_require_access("attachments", "view")),
    db: Session = Depends(get_db),
) -> FileResponse:
    row = db.query(TeamAttachment).filter(TeamAttachment.workspace_id == ctx.workspace.id, TeamAttachment.id == attachment_id, TeamAttachment.deleted_at.is_(None)).first()
    if not row:
        raise HTTPException(status_code=404, detail="Attachment not found.")
    _validate_task_entity_access(db, ctx, row.entity_type, row.entity_id)
    path = _safe_attachment_path(row.file_path)
    if not path.exists():
        raise HTTPException(status_code=404, detail="Attachment file not found.")
    return FileResponse(path=str(path), filename=_sanitize_original_filename(row.original_file_name, row.stored_file_name), media_type=row.mime_type or "application/octet-stream")


@router.delete("/attachments/{attachment_id}")
def delete_attachment(
    attachment_id: int,
    ctx: AccessContext = Depends(_require_access("attachments", "delete")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    row = db.query(TeamAttachment).filter(TeamAttachment.workspace_id == ctx.workspace.id, TeamAttachment.id == attachment_id, TeamAttachment.deleted_at.is_(None)).first()
    if not row:
        raise HTTPException(status_code=404, detail="Attachment not found.")
    _validate_task_entity_access(db, ctx, row.entity_type, row.entity_id)
    if not _is_admin_like(ctx.user) and row.uploaded_by != ctx.user.id:
        raise HTTPException(status_code=403, detail="Only the uploader or an owner/admin can delete this attachment.")
    row.deleted_at = _now_utc()
    db.add(row)
    _log_activity(
        db,
        workspace_id=ctx.workspace.id,
        company_id=row.company_id,
        client_id=row.company_id,
        user_id=ctx.user.id,
        feature_key="attachments",
        action="deleted",
        detail=f"Attachment '{row.original_file_name}' deleted.",
        module="attachments",
        metadata={"attachment_id": row.id},
        actor_name=ctx.user.full_name,
    )
    db.commit()
    return {"detail": "Attachment deleted."}


@router.get("/share-links/{share_link_id}")
def share_link_detail(
    share_link_id: int,
    ctx: AccessContext = Depends(_require_access("share_links", "view")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    row = _resolve_share_link(db, ctx, share_link_id)
    is_owner = _share_link_created_by_user(row, ctx.user)
    assert_team_action(
        ctx.user,
        "share_links.view_own" if is_owner else "share_links.view_all",
        TeamPermissionContext(is_own_record=is_owner),
        detail="Only the share-link creator or a workspace owner/admin can view this share link.",
    )
    return {"share_link": _serialize_share_link(row, client_name=None)}


@router.patch("/share-links/{share_link_id}/revoke")
def revoke_share_link(
    share_link_id: int,
    ctx: AccessContext = Depends(_require_access("share_links", "edit")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    row = _resolve_share_link(db, ctx, share_link_id)
    _assert_share_link_owner_or_admin(
        ctx,
        row,
        "share_links.revoke_own",
        "Only the share-link creator or a workspace owner/admin can revoke this share link.",
    )
    row.status = "revoked"
    row.revoked_at = _now_utc()
    db.add(row)
    _log_activity(
        db,
        workspace_id=ctx.workspace.id,
        company_id=row.company_id,
        client_id=row.client_id,
        user_id=ctx.user.id,
        feature_key="share_links",
        action="revoked",
        detail=f"Share link '{row.name or row.label}' revoked.",
        module="share_links",
        metadata={"share_link_id": row.id},
        actor_name=ctx.user.full_name,
    )
    db.commit()
    return {"detail": "Share link revoked."}


@router.patch("/share-links/{share_link_id}/expiry")
def update_share_link_expiry(
    share_link_id: int,
    payload: ShareLinkExpiryPayload,
    ctx: AccessContext = Depends(_require_access("share_links", "edit")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    row = _resolve_share_link(db, ctx, share_link_id)
    _assert_share_link_owner_or_admin(
        ctx,
        row,
        "share_links.expiry.update",
        "Only the share-link creator or a workspace owner/admin can update this share link.",
    )
    row.expires_at = _validate_future_datetime(payload.expires_at, field_name="expires_at")
    db.add(row)
    db.commit()
    return {"detail": "Share link expiry updated.", "expires_at": row.expires_at}


@router.put("/saved-views/{view_id}")
def update_saved_view(
    view_id: int,
    payload: SavedViewUpdate,
    ctx: AccessContext = Depends(_require_access("saved_views", "edit")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    row = db.query(TeamSavedView).filter(TeamSavedView.workspace_id == ctx.workspace.id, TeamSavedView.id == view_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Saved view not found.")
    assert_team_action(
        ctx.user,
        "saved_views.edit_own",
        TeamPermissionContext(is_own_record=row.user_id == ctx.user.id),
        detail="Only the saved-view owner or a workspace owner/admin can edit this saved view.",
    )
    if payload.feature_key is not None:
        row.feature_key = _feature_key(payload.feature_key)
        row.module = _feature_key(payload.feature_key)
    if payload.name is not None:
        row.name = _clean(payload.name)
        row.view_name = _clean(payload.name)
    if payload.filters_json is not None:
        row.filters_json = _safe_dict(payload.filters_json)
        row.filters = _safe_dict(payload.filters_json)
    if payload.sorting is not None:
        row.sorting = _safe_dict(payload.sorting)
    if payload.grouping is not None:
        row.grouping = _safe_dict(payload.grouping)
    if payload.columns is not None:
        row.columns_json = _clean_list(payload.columns)
    db.add(row)
    db.commit()
    return {"view": _serialize_saved_view(row, client_name=None)}


@router.delete("/saved-views/{view_id}")
def delete_saved_view(
    view_id: int,
    ctx: AccessContext = Depends(_require_access("saved_views", "delete")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    row = db.query(TeamSavedView).filter(TeamSavedView.workspace_id == ctx.workspace.id, TeamSavedView.id == view_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Saved view not found.")
    assert_team_action(
        ctx.user,
        "saved_views.delete_own",
        TeamPermissionContext(is_own_record=row.user_id == ctx.user.id),
        detail="Only the saved-view owner or a workspace owner/admin can delete this saved view.",
    )
    db.delete(row)
    db.commit()
    return {"detail": "Saved view deleted."}


@router.patch("/saved-views/{view_id}/default")
def set_default_saved_view(
    view_id: int,
    payload: SavedViewDefaultPayload,
    ctx: AccessContext = Depends(_require_access("saved_views", "edit")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    row = db.query(TeamSavedView).filter(TeamSavedView.workspace_id == ctx.workspace.id, TeamSavedView.id == view_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Saved view not found.")
    assert_team_action(
        ctx.user,
        "saved_views.default.set",
        TeamPermissionContext(is_own_record=row.user_id == ctx.user.id),
        detail="Only the saved-view owner or a workspace owner/admin can set this default view.",
    )
    db.query(TeamSavedView).filter(TeamSavedView.workspace_id == ctx.workspace.id, TeamSavedView.user_id == ctx.user.id, TeamSavedView.module == row.module).update({"is_default": False})
    row.is_default = bool(payload.is_default)
    db.add(row)
    db.commit()
    return {"detail": "Saved view updated.", "is_default": row.is_default}


@public_router.get("/share/{slug}/meta")
def public_share_meta(slug: str, db: Session = Depends(get_db)) -> dict[str, Any]:
    row = _resolve_public_share_link(db, slug)
    return {
        "name": row.name or row.label,
        "protection": row.protection,
        "expires_at": row.expires_at,
        "requires_password": row.protection == "password",
    }


@public_router.post("/share/{slug}/unlock")
def public_share_unlock(slug: str, payload: ShareLinkUnlockPayload, db: Session = Depends(get_db)) -> dict[str, Any]:
    row = _resolve_public_share_link(db, slug)
    if row.protection != "password":
        return {"detail": "Share link does not require a password.", "unlocked": True}
    if int(row.unlock_attempts or 0) >= MAX_PUBLIC_SHARE_UNLOCK_FAILURES:
        raise HTTPException(status_code=429, detail="Too many unlock attempts. Ask the link owner to create a new share link.")
    if not row.password_hash or not verify_password(payload.password, row.password_hash):
        row.unlock_attempts = int(row.unlock_attempts or 0) + 1
        db.add(row)
        db.commit()
        raise HTTPException(status_code=403, detail="Invalid password.")
    db.add(row)
    db.commit()
    return {"detail": "Share link unlocked.", "unlocked": True}


@public_router.get("/share/{slug}/tasks")
def public_share_tasks(
    slug: str,
    password: str | None = Query(default=None),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    row = _resolve_public_share_link(db, slug)
    return {"rows": _public_share_task_rows(db, row, password)}


@public_router.post("/share/{slug}/tasks")
def public_share_tasks_post(
    slug: str,
    payload: ShareLinkTasksPayload,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    row = _resolve_public_share_link(db, slug)
    return {"rows": _public_share_task_rows(db, row, payload.password)}

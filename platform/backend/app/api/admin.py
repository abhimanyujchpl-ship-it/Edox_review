from datetime import date, datetime, timezone
import json
import re

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request, status
from fastapi.encoders import jsonable_encoder
from sqlalchemy import func, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.database import get_db
from app.core.license_access import list_owned_workspaces, list_user_workspace_ids, resolve_user_workspace
from app.core.security import LocalAuthUser, get_current_user
from app.core.user_access import (
    activate_assignments_for_user,
    load_user_access_profile,
    normalize_license_allowed_access,
    normalize_allowed_access,
    normalize_strict_allowed_access,
    recalculate_assigned_user_access,
)
from app.models.admin import AdminFinancialYear
from app.models.tenancy import WorkspaceLicense, WorkspaceUserAccess
from app.models.user import GlobalUser
from app.services.email_service import EmailSendResult, build_access_created_email, send_email, send_email_background
from app.utils.email import get_smtp_settings, is_smtp_configured
from app.schemas.admin import (
    AdminAssignmentCreateRequest,
    AdminAssignmentOut,
    AdminAssignmentStatusRequest,
    AdminAssignmentsListOut,
    AdminAssignmentUpdateRequest,
    AdminLicenseCurrentOut,
    AdminLicenseAccessAssignRequest,
    AdminLicenseAccessSnapshotOut,
    AdminLicenseOut,
    AdminUserLicenseAccessOut,
    FinancialYearCreate,
    FinancialYearOut,
    FinancialYearUpdate,
)

router = APIRouter(prefix="/api/admin", tags=["Admin"])
LICENSE_LIMIT_REACHED_MESSAGE = (
    "Your license user limit has been reached. Please extend your license or upgrade your plan to add more users."
)
LICENSE_EXPIRED_MESSAGE = "Your license has expired. Please renew your license to continue assigning users."
NO_ACTIVE_LICENSE_MESSAGE = "No active license is assigned to your account. Please contact Master Admin."
LICENSE_REVOKED_MESSAGE = "Your license has been revoked. Please contact Master Admin."
LICENSE_DISABLED_MESSAGE = "Your license is disabled. Please contact Master Admin."
WORKSPACE_FORBIDDEN_MESSAGE = "You can access assignable access only for your own workspace."
EMAIL_SKIPPED_BY_REQUEST = "Notification email was skipped."
EMAIL_QUEUED_MESSAGE = "Notification email queued for delivery."
MODULE_KEY_ALIASES = {
    "gst_returns": "gst",
    "gstn": "gst",
}
EMAIL_PATTERN = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
ASSIGNABLE_WORKSPACE_ROLES = {"admin", "editor", "reviewer", "viewer"}
MANAGER_WORKSPACE_ROLES = {"owner", "admin", "business_owner"}


def _raise_api_error(status_code: int, code: str, detail: str, **extra: object) -> None:
    payload: dict[str, object] = {"code": code, "detail": detail}
    for key, value in extra.items():
        if value is not None:
            payload[key] = value
    raise HTTPException(status_code=status_code, detail=jsonable_encoder(payload))


def require_workspace_admin(current_user: LocalAuthUser = Depends(get_current_user)) -> LocalAuthUser:
    role = (current_user.role or "").strip().upper()
    workspace_role = (current_user.workspace_role or "").strip().lower()
    if role in {"MASTER_ADMIN", "ADMIN"}:
        return current_user
    if workspace_role in {"owner", "admin"}:
        return current_user
    raise HTTPException(status_code=403, detail="Only workspace owner/admin can manage admin actions.")


def _build_fy_year(start_date: date, end_date: date) -> str:
    return f"FY {start_date.year}-{end_date.year}"


def _owned_license_ids(db: Session, current_user: LocalAuthUser) -> list[int]:
    # Support both business owner and delegated business admins for workspace-scoped admin actions.
    owned = list_owned_workspaces(db, username=current_user.username, email=current_user.email)
    managed_ids = {int(row.id) for row in owned}
    role_rows = db.execute(
        text(
            """
            SELECT DISTINCT wua.workspace_id
            FROM workspace_user_access wua
            LEFT JOIN workspace_user_links wul
              ON wul.workspace_id = wua.workspace_id
             AND wul.user_id = wua.user_id
            WHERE wua.user_id = :user_id
              AND wua.is_active = TRUE
              AND COALESCE(lower(wul.role), 'viewer') IN ('owner', 'admin', 'business_owner')
            """
        ),
        {"user_id": int(current_user.id)},
    ).fetchall()
    for row in role_rows:
        try:
            workspace_id = int(row[0])
        except (TypeError, ValueError, IndexError):
            continue
        if workspace_id > 0:
            managed_ids.add(workspace_id)
    direct_owner_rows = db.execute(
        text(
            """
            SELECT DISTINCT l.workspace_id
            FROM licenses l
            WHERE l.user_id = :user_id
            """
        ),
        {"user_id": int(current_user.id)},
    ).fetchall()
    for row in direct_owner_rows:
        try:
            workspace_id = int(row[0])
        except (TypeError, ValueError, IndexError):
            continue
        if workspace_id > 0:
            managed_ids.add(workspace_id)
    role_only_rows = db.execute(
        text(
            """
            SELECT DISTINCT wul.workspace_id
            FROM workspace_user_links wul
            WHERE wul.user_id = :user_id
              AND COALESCE(lower(wul.role), 'viewer') IN ('owner', 'admin', 'business_owner')
            """
        ),
        {"user_id": int(current_user.id)},
    ).fetchall()
    for row in role_only_rows:
        try:
            workspace_id = int(row[0])
        except (TypeError, ValueError, IndexError):
            continue
        if workspace_id > 0:
            managed_ids.add(workspace_id)
    return sorted(managed_ids)


def _workspace_id_for_business_license_id(db: Session, license_id: int | None) -> int | None:
    if not license_id or int(license_id) <= 0:
        return None
    row = db.execute(
        text(
            """
            SELECT workspace_id
            FROM licenses
            WHERE id = :license_id
            LIMIT 1
            """
        ),
        {"license_id": int(license_id)},
    ).first()
    if not row or row.workspace_id is None:
        return None
    try:
        workspace_id = int(row.workspace_id)
    except (TypeError, ValueError):
        return None
    return workspace_id if workspace_id > 0 else None


def _workspace_role_for_user(db: Session, workspace_id: int, user_id: int) -> str | None:
    row = db.execute(
        text(
            """
            SELECT role
            FROM workspace_user_links
            WHERE workspace_id = :workspace_id
              AND user_id = :user_id
            LIMIT 1
            """
        ),
        {"workspace_id": int(workspace_id), "user_id": int(user_id)},
    ).first()
    if not row:
        return None
    return str(row[0] or "").strip().lower()


def _has_active_workspace_access(db: Session, workspace_id: int, user_id: int) -> bool:
    row = db.execute(
        text(
            """
            SELECT id
            FROM workspace_user_access
            WHERE workspace_id = :workspace_id
              AND user_id = :user_id
              AND is_active = TRUE
            LIMIT 1
            """
        ),
        {"workspace_id": int(workspace_id), "user_id": int(user_id)},
    ).first()
    return row is not None


def _upsert_workspace_access(db: Session, workspace_id: int, user_id: int, *, is_active: bool) -> bool:
    row = db.execute(
        text(
            """
            SELECT id, is_active
            FROM workspace_user_access
            WHERE workspace_id = :workspace_id
              AND user_id = :user_id
            LIMIT 1
            """
        ),
        {"workspace_id": int(workspace_id), "user_id": int(user_id)},
    ).first()
    if row:
        if bool(row.is_active) == bool(is_active):
            return False
        db.execute(
            text(
                """
                UPDATE workspace_user_access
                SET is_active = :is_active,
                    updated_at = now()
                WHERE id = :id
                """
            ),
            {"id": int(row.id), "is_active": bool(is_active)},
        )
        return True
    db.execute(
        text(
            """
            INSERT INTO workspace_user_access (user_id, workspace_id, is_active, created_at, updated_at)
            VALUES (:user_id, :workspace_id, :is_active, now(), now())
            """
        ),
        {"user_id": int(user_id), "workspace_id": int(workspace_id), "is_active": bool(is_active)},
    )
    return True


def _upsert_workspace_role(db: Session, workspace_id: int, user_id: int, *, role: str) -> bool:
    normalized_role = (role or "viewer").strip().lower()
    row = db.execute(
        text(
            """
            SELECT id, role
            FROM workspace_user_links
            WHERE workspace_id = :workspace_id
              AND user_id = :user_id
            LIMIT 1
            """
        ),
        {"workspace_id": int(workspace_id), "user_id": int(user_id)},
    ).first()
    if row:
        current_role = str(row.role or "").strip().lower()
        if current_role == normalized_role:
            return False
        db.execute(
            text(
                """
                UPDATE workspace_user_links
                SET role = :role
                WHERE id = :id
                """
            ),
            {"id": int(row.id), "role": normalized_role},
        )
        return True
    db.execute(
        text(
            """
            INSERT INTO workspace_user_links (workspace_id, user_id, role, created_at)
            VALUES (:workspace_id, :user_id, :role, now())
            """
        ),
        {"workspace_id": int(workspace_id), "user_id": int(user_id), "role": normalized_role},
    )
    return True


def _owner_hint_matches_user(owner_hint: str | None, current_user: LocalAuthUser) -> bool:
    owner_norm = _normalize_email(owner_hint)
    if not owner_norm:
        return False
    return owner_norm in {
        _normalize_email(current_user.username),
        _normalize_email(current_user.email),
    }


def _repair_workspace_owner_mapping(db: Session, current_user: LocalAuthUser, workspace_id: int) -> bool:
    workspace_row = db.query(WorkspaceLicense).filter(WorkspaceLicense.id == int(workspace_id)).first()
    license_details = _get_active_license_details(db, int(workspace_id))
    changed = False

    owner_hint_matches = _owner_hint_matches_user(workspace_row.owner_username if workspace_row else None, current_user)

    if workspace_row and owner_hint_matches and not (workspace_row.owner_username or "").strip():
        workspace_row.owner_username = (current_user.username or current_user.email or "").strip() or None
        db.add(workspace_row)
        changed = True

    if license_details and owner_hint_matches:
        owner_user_id = int(license_details.owner_user_id or 0)
        if owner_user_id != int(current_user.id):
            db.execute(
                text(
                    """
                    UPDATE licenses
                    SET user_id = :user_id,
                        workspace_id = COALESCE(workspace_id, :workspace_id),
                        updated_at = now()
                    WHERE id = :license_id
                    """
                ),
                {
                    "user_id": int(current_user.id),
                    "workspace_id": int(workspace_id),
                    "license_id": int(license_details.id),
                },
            )
            changed = True

    if changed:
        db.flush()
        license_details = _get_active_license_details(db, int(workspace_id))

    if license_details:
        owner_user_id = int(license_details.owner_user_id or 0)
        if owner_user_id > 0:
            changed = _upsert_workspace_access(db, int(workspace_id), owner_user_id, is_active=True) or changed
            changed = _upsert_workspace_role(db, int(workspace_id), owner_user_id, role="owner") or changed

    current_role = _workspace_role_for_user(db, int(workspace_id), int(current_user.id))
    if current_role in MANAGER_WORKSPACE_ROLES and not _has_active_workspace_access(db, int(workspace_id), int(current_user.id)):
        changed = _upsert_workspace_access(db, int(workspace_id), int(current_user.id), is_active=True) or changed

    if owner_hint_matches and (current_role or "viewer") not in MANAGER_WORKSPACE_ROLES:
        changed = _upsert_workspace_role(db, int(workspace_id), int(current_user.id), role="owner") or changed
        changed = _upsert_workspace_access(db, int(workspace_id), int(current_user.id), is_active=True) or changed

    if changed:
        db.flush()
    return changed


def _license_state_details(license_details) -> dict[str, object]:
    if not license_details:
        return {
            "license_status": None,
            "is_assignable": False,
            "error_code": "NO_ACTIVE_LICENSE",
            "error_detail": NO_ACTIVE_LICENSE_MESSAGE,
            "license_expiry": None,
        }

    status_value = str(getattr(license_details, "status", "") or "").strip().lower()
    is_active_flag = bool(getattr(license_details, "is_active", False))
    expires_at = getattr(license_details, "expires_at", None)
    if expires_at and getattr(expires_at, "tzinfo", None) is None:
        expires_at = expires_at.replace(tzinfo=timezone.utc)
    now_utc = datetime.now(timezone.utc)
    expired_by_date = bool(expires_at and expires_at <= now_utc)

    if expired_by_date or status_value == "expired":
        return {
            "license_status": "expired",
            "is_assignable": False,
            "error_code": "LICENSE_EXPIRED",
            "error_detail": LICENSE_EXPIRED_MESSAGE,
            "license_expiry": expires_at,
        }
    if status_value == "revoked":
        return {
            "license_status": "revoked",
            "is_assignable": False,
            "error_code": "LICENSE_REVOKED",
            "error_detail": LICENSE_REVOKED_MESSAGE,
            "license_expiry": expires_at,
        }
    if status_value in {"disabled", "inactive"} or not is_active_flag:
        return {
            "license_status": "disabled",
            "is_assignable": False,
            "error_code": "LICENSE_DISABLED",
            "error_detail": LICENSE_DISABLED_MESSAGE,
            "license_expiry": expires_at,
        }
    if status_value != "active":
        return {
            "license_status": status_value or "disabled",
            "is_assignable": False,
            "error_code": "LICENSE_DISABLED",
            "error_detail": LICENSE_DISABLED_MESSAGE,
            "license_expiry": expires_at,
        }
    return {
        "license_status": "active",
        "is_assignable": True,
        "error_code": None,
        "error_detail": None,
        "license_expiry": expires_at,
    }


def _assert_license_assignable(license_details) -> dict[str, object]:
    state = _license_state_details(license_details)
    error_code = state.get("error_code")
    if error_code:
        _raise_api_error(
            403,
            str(error_code),
            str(state.get("error_detail") or "License is not assignable."),
            license_expiry=state.get("license_expiry"),
        )
    return state


def _is_workspace_managed_by_user(db: Session, current_user: LocalAuthUser, workspace_id: int) -> bool:
    managed_ids = set(_owned_license_ids(db, current_user))
    if int(workspace_id) in managed_ids:
        return True

    role = _workspace_role_for_user(db, int(workspace_id), int(current_user.id))
    if role in MANAGER_WORKSPACE_ROLES:
        return True

    workspace_row = db.query(WorkspaceLicense).filter(WorkspaceLicense.id == int(workspace_id)).first()
    if workspace_row and _owner_hint_matches_user(workspace_row.owner_username, current_user):
        return True

    license_details = _get_active_license_details(db, int(workspace_id))
    if license_details and int(license_details.owner_user_id or 0) == int(current_user.id):
        return True
    return False


def _resolve_admin_workspace_id_for_assignment(
    db: Session,
    *,
    current_user: LocalAuthUser,
    requested_workspace_id: int | None = None,
) -> int:
    if requested_workspace_id and int(requested_workspace_id) > 0:
        workspace_id = int(requested_workspace_id)
        if _repair_workspace_owner_mapping(db, current_user, workspace_id):
            db.commit()
        if not _is_workspace_managed_by_user(db, current_user, workspace_id):
            _raise_api_error(403, "WORKSPACE_FORBIDDEN", WORKSPACE_FORBIDDEN_MESSAGE)
        return workspace_id

    candidates: list[int] = []
    if current_user.workspace_id and int(current_user.workspace_id) > 0:
        candidates.append(int(current_user.workspace_id))
    workspace_from_license = _workspace_id_for_business_license_id(db, current_user.license_id)
    if workspace_from_license:
        candidates.append(workspace_from_license)
    candidates.extend(_owned_license_ids(db, current_user))
    candidates.extend(list_user_workspace_ids(db, int(current_user.id)))

    seen: set[int] = set()
    for workspace_id in candidates:
        if workspace_id <= 0 or workspace_id in seen:
            continue
        seen.add(workspace_id)
        if _repair_workspace_owner_mapping(db, current_user, workspace_id):
            db.commit()
        if _is_workspace_managed_by_user(db, current_user, workspace_id):
            return workspace_id

    if seen:
        _raise_api_error(403, "WORKSPACE_FORBIDDEN", WORKSPACE_FORBIDDEN_MESSAGE)
    _raise_api_error(403, "NO_ACTIVE_LICENSE", NO_ACTIVE_LICENSE_MESSAGE)


def _resolve_assignment_workspace_from_payload(
    db: Session,
    *,
    current_user: LocalAuthUser,
    workspace_id: int | None = None,
    license_id: int | None = None,
) -> int:
    requested_workspace_id = workspace_id
    if not requested_workspace_id and license_id:
        legacy_workspace_id = int(license_id)
        if _is_workspace_managed_by_user(db, current_user, legacy_workspace_id):
            requested_workspace_id = legacy_workspace_id
        else:
            requested_workspace_id = _workspace_id_for_business_license_id(db, license_id) or legacy_workspace_id
    return _resolve_admin_workspace_id_for_assignment(
        db,
        current_user=current_user,
        requested_workspace_id=requested_workspace_id,
    )


def _parse_feature_keys(raw: object) -> list[str]:
    if raw is None:
        return []
    if isinstance(raw, str):
        value = raw.strip()
        if not value:
            return []
        try:
            decoded = json.loads(value)
        except json.JSONDecodeError:
            decoded = [part.strip().lower() for part in value.split(",")]
    else:
        decoded = raw
    if isinstance(decoded, dict):
        return [str(key).strip().lower() for key, enabled in decoded.items() if enabled and str(key).strip()]
    if isinstance(decoded, list):
        return [str(item).strip().lower() for item in decoded if str(item).strip()]
    return []


def _normalize_workspace_role(value: str | None) -> str:
    role = (value or "viewer").strip().lower().replace("-", "_")
    if role in {"owner", "business_owner"}:
        return "owner"
    if role in {"admin", "super_admin"}:
        return "admin"
    if role in {"editor", "accountant", "finance", "manager", "operator"}:
        return "editor"
    if role in {"reviewer"}:
        return "reviewer"
    return "viewer"


def _validate_assignable_workspace_role(value: str | None) -> str:
    raw = (value or "").strip().lower().replace("-", "_")
    if raw in {"owner", "business_owner"}:
        raise HTTPException(status_code=422, detail="Role owner is not allowed for assignment.")
    if raw not in ASSIGNABLE_WORKSPACE_ROLES:
        raise HTTPException(status_code=422, detail=f"Role {raw or 'unknown'} is not allowed.")
    return raw


def _load_names_for_ids(db: Session, *, table_name: str, id_column: str, label_column: str, ids: list[int]) -> dict[int, str]:
    normalized_ids = sorted({int(value) for value in ids if int(value) > 0})
    if not normalized_ids:
        return {}
    rows = db.execute(
        text(
            f"""
            SELECT {id_column} AS item_id, {label_column} AS item_label
            FROM {table_name}
            WHERE {id_column} = ANY(:item_ids)
            """
        ),
        {"item_ids": normalized_ids},
    ).fetchall()
    labels: dict[int, str] = {}
    for row in rows:
        try:
            item_id = int(row.item_id)
        except (TypeError, ValueError):
            continue
        label = str(row.item_label or "").strip()
        if label:
            labels[item_id] = label
    return labels


def _send_assignment_access_email(
    db: Session,
    assignment_id: int,
    *,
    background_tasks: BackgroundTasks | None = None,
) -> EmailSendResult:
    row = db.execute(
        text(
            """
            SELECT
                bua.id,
                bua.assigned_email,
                bua.assigned_name,
                bua.workspace_role,
                bua.workspace_id,
                bua.module_keys,
                bua.module_entities,
                bua.group_ids,
                bua.entity_ids,
                wl.license_name AS workspace_name
            FROM business_user_assignments bua
            JOIN workspace_licenses wl ON wl.id = bua.workspace_id
            WHERE bua.id = :assignment_id
            LIMIT 1
            """
        ),
        {"assignment_id": int(assignment_id)},
    ).first()
    if not row:
        return EmailSendResult(status="failed", sent=False, detail="Assignment not found.", error_type="assignment_not_found")

    recipient_email = _normalize_email(row.assigned_email)
    if not recipient_email:
        return EmailSendResult(status="failed", sent=False, detail="Assigned email is missing.", error_type="missing_recipient")

    module_keys = _normalize_module_keys(_parse_feature_keys(row.module_keys))
    module_entities = _normalize_module_entities(
        row.module_entities if isinstance(row.module_entities, dict) else {}
    )
    allowed_access = {"modules": module_keys, "entities": module_entities}

    group_ids = _parse_int_list(row.group_ids)
    entity_ids = _parse_int_list(row.entity_ids)
    group_names_by_id = _load_names_for_ids(
        db,
        table_name="tenant_groups",
        id_column="id",
        label_column="name",
        ids=group_ids,
    )
    entity_names_by_id = _load_names_for_ids(
        db,
        table_name="companies",
        id_column="id",
        label_column="display_name",
        ids=entity_ids,
    )
    groups_text = ", ".join(
        [group_names_by_id.get(group_id, f"Group {group_id}") for group_id in group_ids]
    ) or "-"
    entities_text = ", ".join(
        [entity_names_by_id.get(entity_id, f"Entity {entity_id}") for entity_id in entity_ids]
    ) or "-"

    settings = get_settings()
    edox_app_url = (str(getattr(settings, "EDOX_APP_URL", "") or "").strip() or "http://127.0.0.1:5013")
    role_label = _normalize_workspace_role(row.workspace_role).replace("_", " ").title()
    subject, html_body, text_body = build_access_created_email(
        user_name=row.assigned_name,
        user_email=recipient_email,
        workspace_name=str(row.workspace_name or f"Workspace {row.workspace_id}"),
        role=role_label,
        groups_text=groups_text,
        entities_text=entities_text,
        allowed_access=allowed_access,
        edox_app_url=edox_app_url,
    )
    if background_tasks is not None:
        queued = send_email_background(
            background_tasks,
            to_email=recipient_email,
            subject=subject,
            html_body=html_body,
            text_body=text_body,
        )
        if queued.status == "queued":
            return EmailSendResult(status="queued", sent=False, detail=EMAIL_QUEUED_MESSAGE, error_type="queued")
        return queued
    return send_email(recipient_email, subject, html_body, text_body)


def _get_active_license_details(db: Session, workspace_id: int):
    return db.execute(
        text(
            """
            SELECT
                l.id,
                l.workspace_id,
                l.user_id AS owner_user_id,
                l.plan_name,
                l.max_collaborators,
                l.status,
                l.is_active,
                l.expires_at,
                l.allowed_features,
                la.allowed_access
            FROM licenses l
            LEFT JOIN license_allowed_access la ON la.license_id = l.id
            WHERE l.workspace_id = :workspace_id
            ORDER BY CASE WHEN l.is_active THEN 1 ELSE 0 END DESC, l.id DESC
            LIMIT 1
            """
        ),
        {"workspace_id": workspace_id},
    ).first()


def _active_user_count_for_workspace(db: Session, workspace_id: int) -> int:
    return int(
        db.execute(
            text(
                """
                SELECT COUNT(*)
                FROM workspace_user_access wua
                JOIN global_users gu ON gu.id = wua.user_id
                WHERE wua.workspace_id = :workspace_id
                  AND wua.is_active = TRUE
                  AND gu.is_active = TRUE
                """
            ),
            {"workspace_id": workspace_id},
        ).scalar()
        or 0
    )


def _inherit_license_access_to_user(
    db: Session,
    user_id: int,
    *,
    license_features_raw: object,
    license_allowed_access_raw: object,
) -> None:
    feature_keys = list(dict.fromkeys([key for key in _parse_feature_keys(license_features_raw) if key]))
    allowed_access = normalize_license_allowed_access(license_allowed_access_raw, feature_keys)
    dialect_name = (db.bind.dialect.name if db.bind else "").lower()
    payload_value = json.dumps(allowed_access) if dialect_name == "postgresql" else allowed_access

    db.execute(text("DELETE FROM user_allowed_features WHERE user_id = :user_id"), {"user_id": user_id})
    for feature_key in feature_keys:
        db.execute(
            text("INSERT INTO user_allowed_features (user_id, feature_key) VALUES (:user_id, :feature_key)"),
            {"user_id": user_id, "feature_key": feature_key},
        )

    if dialect_name == "postgresql":
        update_sql = """
            UPDATE user_allowed_access
            SET allowed_access = CAST(:payload AS jsonb), effective_access = CAST(:payload AS jsonb), updated_at = now()
            WHERE user_id = :user_id
        """
        insert_sql = """
            INSERT INTO user_allowed_access (user_id, allowed_access, effective_access, created_at, updated_at)
            VALUES (:user_id, CAST(:payload AS jsonb), CAST(:payload AS jsonb), now(), now())
        """
    else:
        update_sql = """
            UPDATE user_allowed_access
            SET allowed_access = :payload, effective_access = :payload, updated_at = CURRENT_TIMESTAMP
            WHERE user_id = :user_id
        """
        insert_sql = """
            INSERT INTO user_allowed_access (user_id, allowed_access, effective_access, created_at, updated_at)
            VALUES (:user_id, :payload, :payload, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
        """

    updated = db.execute(
        text(update_sql),
        {"user_id": user_id, "payload": payload_value},
    )
    if (updated.rowcount or 0) <= 0:
        db.execute(
            text(insert_sql),
            {"user_id": user_id, "payload": payload_value},
        )


def _normalize_email(value: str | None) -> str:
    return (value or "").strip().lower()


def _normalize_assignment_status(value: str | None) -> str:
    status_value = (value or "").strip().lower()
    if status_value == "invited":
        return "pending"
    if status_value in {"pending", "active", "disabled", "removed"}:
        return status_value
    return "pending"


def _parse_int_list(raw: object) -> list[int]:
    data = raw
    if isinstance(raw, str):
        try:
            data = json.loads(raw)
        except json.JSONDecodeError:
            data = []
    if not isinstance(data, list):
        return []
    values: list[int] = []
    for item in data:
        try:
            value = int(item)
        except (TypeError, ValueError):
            continue
        if value > 0:
            values.append(value)
    return list(dict.fromkeys(values))


def _normalize_module_keys(raw: list[str]) -> list[str]:
    result: list[str] = []
    for item in raw:
        module_key = (item or "").strip().lower().replace("-", "_")
        module_key = MODULE_KEY_ALIASES.get(module_key, module_key)
        if module_key and module_key not in result:
            result.append(module_key)
    return result


def _normalize_module_entities(raw: dict[str, list[str]] | None) -> dict[str, list[str]]:
    result: dict[str, list[str]] = {}
    for module_key_raw, entity_keys_raw in (raw or {}).items():
        module_key = (module_key_raw or "").strip().lower().replace("-", "_")
        if not module_key:
            continue
        entity_keys = _normalize_module_keys(_parse_feature_keys(entity_keys_raw))
        if entity_keys:
            result[module_key] = entity_keys
    return result


def _normalized_license_entities(raw: dict[str, object]) -> dict[str, set[str]]:
    result: dict[str, set[str]] = {}
    for module_key_raw, entity_keys_raw in (raw or {}).items():
        module_key = (module_key_raw or "").strip().lower().replace("-", "_")
        if not module_key:
            continue
        entity_keys = set(_normalize_module_keys(_parse_feature_keys(entity_keys_raw)))
        result[module_key] = entity_keys
    return result


def _derive_assignable_access_for_admin(
    *,
    is_master_admin: bool,
    effective_access: object,
    effective_features: object,
    license_modules: list[str],
    license_entities: dict[str, object],
) -> tuple[list[str], dict[str, list[str]]]:
    normalized_license_modules = _normalize_module_keys(license_modules)
    normalized_license_module_set = set(normalized_license_modules)
    normalized_license_entities = _normalized_license_entities(license_entities)
    ordered_license_entities = _normalize_module_entities(license_entities if isinstance(license_entities, dict) else {})

    if is_master_admin:
        scoped_entities: dict[str, list[str]] = {}
        for module_key in normalized_license_modules:
            values = list(ordered_license_entities.get(module_key, []))
            if values:
                scoped_entities[module_key] = values
        return normalized_license_modules, scoped_entities

    user_effective_access = normalize_allowed_access(
        effective_access,
        fallback_features=effective_features or [],
    )
    user_modules = _normalize_module_keys(list(user_effective_access.get("modules") or []))
    if not user_modules:
        return [], {}

    scoped_modules = [module_key for module_key in user_modules if module_key in normalized_license_module_set]
    scoped_entities: dict[str, list[str]] = {}
    user_entities = _normalize_module_entities(
        user_effective_access.get("entities") if isinstance(user_effective_access.get("entities"), dict) else {}
    )

    for module_key in scoped_modules:
        selected_entities = user_entities.get(module_key, [])
        if selected_entities:
            license_entity_set = normalized_license_entities.get(module_key, set())
            allowed_entities = [entity_key for entity_key in ordered_license_entities.get(module_key, []) if entity_key in selected_entities and entity_key in license_entity_set]
        else:
            allowed_entities = list(ordered_license_entities.get(module_key, []))
        if allowed_entities:
            scoped_entities[module_key] = allowed_entities

    return scoped_modules, scoped_entities


def _validate_assignment_scope_against_license(
    *,
    module_keys: list[str],
    module_entities: dict[str, list[str]],
    license_modules: list[str],
    license_entities: dict[str, object],
) -> tuple[list[str], dict[str, list[str]]]:
    normalized_module_entities = _normalize_module_entities(module_entities)
    normalized_module_keys = _normalize_module_keys(module_keys + list(normalized_module_entities.keys()))

    if not normalized_module_keys:
        raise HTTPException(status_code=422, detail="Select at least one licensed module or entity for this user.")

    licensed_modules = set(_normalize_module_keys(license_modules))
    for module_key in normalized_module_keys:
        if module_key not in licensed_modules:
            raise HTTPException(status_code=422, detail=f"Module {module_key} is not allowed by your license.")

    licensed_entities = _normalized_license_entities(license_entities)
    ordered_license_entities = _normalize_module_entities(license_entities if isinstance(license_entities, dict) else {})
    for module_key, selected_entities in normalized_module_entities.items():
        allowed_entities = licensed_entities.get(module_key, set())
        for entity_key in selected_entities:
            if entity_key not in allowed_entities:
                raise HTTPException(
                    status_code=422,
                    detail=f"Entity {entity_key} under {module_key} is not allowed by your license.",
                )

    scoped_entities: dict[str, list[str]] = {}
    for module_key in normalized_module_keys:
        selected_entities = normalized_module_entities.get(module_key, [])
        allowed_entities = licensed_entities.get(module_key, set())
        if selected_entities:
            scoped_values = [entity_key for entity_key in selected_entities if entity_key in allowed_entities]
        else:
            scoped_values = [entity_key for entity_key in ordered_license_entities.get(module_key, []) if entity_key in allowed_entities]
        if scoped_values:
            scoped_entities[module_key] = scoped_values

    return normalized_module_keys, scoped_entities


def _restrict_assignment_scope_to_license(
    *,
    module_keys: list[str],
    module_entities: dict[str, list[str]],
    license_modules: list[str],
    license_entities: dict[str, object],
) -> tuple[list[str], dict[str, list[str]]]:
    normalized_module_entities = _normalize_module_entities(module_entities)
    normalized_module_keys = _normalize_module_keys(module_keys + list(normalized_module_entities.keys()))
    licensed_module_set = set(_normalize_module_keys(license_modules))
    scoped_module_keys = [module_key for module_key in normalized_module_keys if module_key in licensed_module_set]

    scoped_entities: dict[str, list[str]] = {}
    licensed_entities = _normalized_license_entities(license_entities)
    ordered_license_entities = _normalize_module_entities(license_entities if isinstance(license_entities, dict) else {})
    for module_key in scoped_module_keys:
        selected_entities = normalized_module_entities.get(module_key, [])
        allowed_entities = licensed_entities.get(module_key, set())
        if selected_entities:
            scoped_values = [entity_key for entity_key in selected_entities if entity_key in allowed_entities]
        else:
            scoped_values = [entity_key for entity_key in ordered_license_entities.get(module_key, []) if entity_key in allowed_entities]
        if scoped_values:
            scoped_entities[module_key] = scoped_values

    return _normalize_module_keys(scoped_module_keys + list(scoped_entities.keys())), scoped_entities


def _resolve_current_user_assignable_scope(
    db: Session,
    *,
    current_user: LocalAuthUser,
    workspace_id: int,
) -> tuple[list[str], dict[str, list[str]]]:
    access_profile = load_user_access_profile(
        db,
        int(current_user.id),
        workspace_id_hint=int(workspace_id),
        user_email=current_user.email,
    )
    assignable_access = normalize_strict_allowed_access(access_profile.get("assignable_access"))
    return (
        _normalize_module_keys(list(assignable_access.get("modules") or [])),
        _normalize_module_entities(dict(assignable_access.get("entities") or {})),
    )


def _normalize_permissions_map(raw: dict[str, bool]) -> dict[str, bool]:
    result: dict[str, bool] = {}
    for key, value in (raw or {}).items():
        action_key = (key or "").strip().lower()
        if not action_key:
            continue
        result[action_key] = bool(value)
    return result


def _license_status_from_row(license_details) -> tuple[str, bool, bool]:
    state = _license_state_details(license_details)
    status_value = str(state.get("license_status") or "disabled")
    is_assignable = bool(state.get("is_assignable"))
    is_expired = status_value == "expired"
    return status_value, is_assignable, is_expired


def _count_active_assignments_for_license(db: Session, business_license_id: int) -> int:
    return int(
        db.execute(
            text(
                """
                SELECT COUNT(*)
                FROM business_user_assignments bua
                WHERE bua.license_id = :license_id
                  AND bua.status IN ('pending', 'invited', 'active')
                """
            ),
            {"license_id": int(business_license_id)},
        ).scalar()
        or 0
    )


def _validate_group_entity_scope(db: Session, workspace_id: int, group_ids: list[int], entity_ids: list[int]) -> None:
    if group_ids:
        valid_group_count = int(
            db.execute(
                text(
                    """
                    SELECT COUNT(*)
                    FROM tenant_groups tg
                    WHERE tg.workspace_id = :workspace_id
                      AND tg.id = ANY(:group_ids)
                    """
                ),
                {"workspace_id": int(workspace_id), "group_ids": group_ids},
            ).scalar()
            or 0
        )
        if valid_group_count != len(group_ids):
            raise HTTPException(status_code=422, detail="One or more selected groups are invalid for this workspace.")
    if entity_ids:
        valid_entity_count = int(
            db.execute(
                text(
                    """
                    SELECT COUNT(*)
                    FROM companies c
                    WHERE c.workspace_id = :workspace_id
                      AND c.id = ANY(:entity_ids)
                    """
                ),
                {"workspace_id": int(workspace_id), "entity_ids": entity_ids},
            ).scalar()
            or 0
        )
        if valid_entity_count != len(entity_ids):
            raise HTTPException(status_code=422, detail="One or more selected entities are invalid for this workspace.")


def _build_current_license_payload(
    db: Session,
    workspace_id: int,
    *,
    current_user: LocalAuthUser | None = None,
) -> AdminLicenseCurrentOut:
    workspace_row = db.query(WorkspaceLicense).filter(WorkspaceLicense.id == workspace_id).first()
    if not workspace_row:
        raise HTTPException(status_code=404, detail="Workspace license not found.")
    license_details = _get_active_license_details(db, workspace_id)
    if not license_details:
        raise HTTPException(status_code=404, detail="No active business license found for this workspace.")

    license_status, is_active_status, _is_expired = _license_status_from_row(license_details)
    license_access = normalize_license_allowed_access(
        license_details.allowed_access,
        license_details.allowed_features,
    )
    assignable_modules = list(license_access.get("modules") or [])
    assignable_entities = dict(license_access.get("entities") or {})
    if current_user is not None:
        scoped_modules, scoped_entities = _resolve_current_user_assignable_scope(
            db,
            current_user=current_user,
            workspace_id=workspace_id,
        )
        assignable_modules = scoped_modules
        assignable_entities = scoped_entities
    total_allowed_users = max(int(license_details.max_collaborators or 0), 1)
    max_additional_users = max(total_allowed_users - 1, 0)
    current_active_users = _active_user_count_for_workspace(db, workspace_id)
    assigned_users_used = _count_active_assignments_for_license(db, int(license_details.id))
    available_by_assignments = max(max_additional_users - assigned_users_used, 0)
    available_by_active_users = max(total_allowed_users - current_active_users, 0)
    available_slots = min(available_by_assignments, available_by_active_users)

    return AdminLicenseCurrentOut(
        license_id=int(license_details.id),
        workspace_id=int(workspace_id),
        license_name=workspace_row.license_name,
        plan_name=(str(license_details.plan_name).strip() if getattr(license_details, "plan_name", None) else None),
        status=license_status or ("active" if is_active_status else "disabled"),
        expires_at=license_details.expires_at,
        owner_included=True,
        max_additional_users=max_additional_users,
        total_allowed_users=total_allowed_users,
        assigned_users_used=assigned_users_used,
        current_active_users=current_active_users,
        available_slots=available_slots,
        modules=assignable_modules,
        entities=assignable_entities,
    )


def _create_or_update_assignment(
    db: Session,
    *,
    current_user: LocalAuthUser,
    workspace_id: int,
    business_license_id: int,
    email: str,
    name: str | None,
    role: str,
    module_keys: list[str],
    module_entities: dict[str, list[str]],
    group_ids: list[int],
    entity_ids: list[int],
    permissions: dict[str, bool],
    desired_status: str,
) -> int:
    normalized_email = _normalize_email(email)
    if not normalized_email:
        raise HTTPException(status_code=400, detail="Email is required.")
    if not EMAIL_PATTERN.match(normalized_email):
        raise HTTPException(status_code=400, detail="Enter a valid email address.")
    normalized_role = _validate_assignable_workspace_role(role)

    license_details = _get_active_license_details(db, workspace_id)
    if not license_details:
        _raise_api_error(403, "NO_ACTIVE_LICENSE", NO_ACTIVE_LICENSE_MESSAGE)
    _assert_license_assignable(license_details)
    current_license = _build_current_license_payload(db, workspace_id, current_user=current_user)
    assignable_modules, assignable_entities = _resolve_current_user_assignable_scope(
        db,
        current_user=current_user,
        workspace_id=workspace_id,
    )

    if not assignable_modules and not assignable_entities:
        raise HTTPException(status_code=422, detail="No module/entity is available in your license for assignment.")

    module_keys, module_entities = _validate_assignment_scope_against_license(
        module_keys=module_keys,
        module_entities=module_entities,
        license_modules=assignable_modules,
        license_entities=assignable_entities,
    )

    _validate_group_entity_scope(db, workspace_id, group_ids, entity_ids)

    existing = db.execute(
        text(
            """
            SELECT id, status
            FROM business_user_assignments
            WHERE lower(trim(assigned_email)) = :assigned_email
              AND workspace_id = :workspace_id
              AND status IN ('pending', 'invited', 'active', 'disabled')
            ORDER BY
              CASE
                WHEN status = 'active' THEN 0
                WHEN status = 'pending' THEN 1
                WHEN status = 'invited' THEN 2
                ELSE 3
              END ASC,
              updated_at DESC,
              id DESC
            LIMIT 1
            """
        ),
        {"assigned_email": normalized_email, "workspace_id": int(workspace_id)},
    ).first()

    should_count_new = True
    if existing and _normalize_assignment_status(existing.status) in {"pending", "active"}:
        should_count_new = False

    if should_count_new and current_license.available_slots <= 0:
        raise HTTPException(status_code=409, detail=LICENSE_LIMIT_REACHED_MESSAGE)

    linked_user = db.query(GlobalUser).filter(func.lower(GlobalUser.email) == normalized_email).first()
    assigned_user_id = int(linked_user.id) if linked_user else None
    next_status = _normalize_assignment_status(desired_status)
    if next_status == "pending" and assigned_user_id:
        next_status = "active"
    if next_status == "removed":
        next_status = "disabled"

    payload = {
        "admin_user_id": int(current_user.id),
        "license_id": int(business_license_id),
        "workspace_id": int(workspace_id),
        "assigned_email": normalized_email,
        "assigned_name": (name or "").strip() or None,
        "assigned_user_id": assigned_user_id,
        "status": next_status,
        "workspace_role": normalized_role,
        "module_keys": json.dumps(module_keys),
        "module_entities": json.dumps(module_entities),
        "group_ids": json.dumps(group_ids),
        "entity_ids": json.dumps(entity_ids),
        "permissions": json.dumps(_normalize_permissions_map(permissions)),
        "created_by": int(current_user.id),
    }

    if existing:
        db.execute(
            text(
                """
                UPDATE business_user_assignments
                SET license_id = :license_id,
                    workspace_id = :workspace_id,
                    assigned_name = :assigned_name,
                    assigned_user_id = COALESCE(:assigned_user_id, assigned_user_id),
                    status = :status,
                    workspace_role = :workspace_role,
                    module_keys = CAST(:module_keys AS jsonb),
                    module_entities = CAST(:module_entities AS jsonb),
                    group_ids = CAST(:group_ids AS jsonb),
                    entity_ids = CAST(:entity_ids AS jsonb),
                    permissions = CAST(:permissions AS jsonb),
                    activated_at = CASE
                        WHEN :status = 'active' THEN COALESCE(activated_at, now())
                        ELSE activated_at
                    END,
                    disabled_at = CASE
                        WHEN :status = 'disabled' THEN now()
                        ELSE disabled_at
                    END,
                    updated_at = now()
                WHERE id = :id
                """
            ),
            {**payload, "id": int(existing.id)},
        )
        assignment_id = int(existing.id)
    else:
        assignment_id = int(
            db.execute(
                text(
                    """
                    INSERT INTO business_user_assignments (
                        admin_user_id,
                        license_id,
                        workspace_id,
                        assigned_email,
                        assigned_name,
                        assigned_user_id,
                        status,
                        workspace_role,
                        module_keys,
                        module_entities,
                        group_ids,
                        entity_ids,
                        permissions,
                        created_by,
                        activated_at,
                        created_at,
                        updated_at
                    )
                    VALUES (
                        :admin_user_id,
                        :license_id,
                        :workspace_id,
                        :assigned_email,
                        :assigned_name,
                        :assigned_user_id,
                        :status,
                        :workspace_role,
                        CAST(:module_keys AS jsonb),
                        CAST(:module_entities AS jsonb),
                        CAST(:group_ids AS jsonb),
                        CAST(:entity_ids AS jsonb),
                        CAST(:permissions AS jsonb),
                        :created_by,
                        CASE WHEN :status = 'active' THEN now() ELSE NULL END,
                        now(),
                        now()
                    )
                    RETURNING id
                    """
                ),
                payload,
            ).scalar()
            or 0
        )

    if linked_user:
        activate_assignments_for_user(db, user_id=linked_user.id, user_email=linked_user.email, workspace_id_hint=workspace_id)

    recalculate_assigned_user_access(db, int(business_license_id))
    return assignment_id


@router.get("/financial-years", response_model=list[FinancialYearOut])
def list_financial_years(
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(require_workspace_admin),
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
    current_user: LocalAuthUser = Depends(require_workspace_admin),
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
        is_active=False,
    )
    db.add(row)
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        error_text = str(getattr(exc, "orig", exc)).lower()
        if "admin_financial_years" in error_text and "fy_year" in error_text:
            raise HTTPException(status_code=400, detail=f"{fy_year} already exists.") from exc
        raise
    db.refresh(row)
    return FinancialYearOut.model_validate(row)


@router.patch("/financial-years/{financial_year_id}", response_model=FinancialYearOut)
def update_financial_year(
    financial_year_id: int,
    payload: FinancialYearUpdate,
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(require_workspace_admin),
) -> FinancialYearOut:
    workspace = resolve_user_workspace(db, current_user.id, request)
    row = (
        db.query(AdminFinancialYear)
        .filter(AdminFinancialYear.id == financial_year_id)
        .filter(AdminFinancialYear.workspace_id == workspace.id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Financial year not found.")
    if payload.is_active is None:
        raise HTTPException(status_code=400, detail="is_active is required.")

    row.is_active = bool(payload.is_active)
    db.add(row)
    db.commit()
    db.refresh(row)
    return FinancialYearOut.model_validate(row)


@router.delete("/financial-years/{financial_year_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_financial_year(
    financial_year_id: int,
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(require_workspace_admin),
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


@router.get("/license/current", response_model=AdminLicenseCurrentOut)
def get_current_license(
    request: Request,
    workspace_id: int | None = None,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(require_workspace_admin),
) -> AdminLicenseCurrentOut:
    resolved_workspace_id = _resolve_admin_workspace_id_for_assignment(
        db,
        current_user=current_user,
        requested_workspace_id=workspace_id,
    )
    license_details = _get_active_license_details(db, resolved_workspace_id)
    if not license_details:
        _raise_api_error(403, "NO_ACTIVE_LICENSE", NO_ACTIVE_LICENSE_MESSAGE)
    return _build_current_license_payload(db, resolved_workspace_id, current_user=current_user)


@router.get("/assignable-access")
def get_assignable_access(
    request: Request,
    workspace_id: int | None = None,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(require_workspace_admin),
) -> dict:
    resolved_workspace_id = _resolve_admin_workspace_id_for_assignment(
        db,
        current_user=current_user,
        requested_workspace_id=workspace_id,
    )
    license_details = _get_active_license_details(db, resolved_workspace_id)
    _assert_license_assignable(license_details)

    access_profile = load_user_access_profile(
        db,
        current_user.id,
        workspace_id_hint=resolved_workspace_id,
        user_email=current_user.email,
    )
    assignable_access = normalize_strict_allowed_access(access_profile.get("assignable_access"))
    current_license = _build_current_license_payload(db, resolved_workspace_id, current_user=current_user)
    license_state = _license_state_details(license_details)
    return {
        "license_id": int(current_license.license_id),
        "workspace_id": int(current_license.workspace_id),
        "license_status": str(license_state.get("license_status") or current_license.status or "active"),
        "license_expiry": license_state.get("license_expiry") or current_license.expires_at,
        "assignable_features": list(assignable_access.get("modules") or []),
        "assignable_access": {
            "modules": list(assignable_access.get("modules") or []),
            "entities": dict(assignable_access.get("entities") or {}),
        },
        "modules": list(assignable_access.get("modules") or []),
        "entities": dict(assignable_access.get("entities") or {}),
        "current_active_users": int(current_license.current_active_users or 0),
        "total_allowed_users": int(current_license.total_allowed_users or 0),
        "available_slots": int(current_license.available_slots or 0),
    }


@router.get("/assignments", response_model=AdminAssignmentsListOut)
def list_assignments(
    request: Request,
    workspace_id: int | None = None,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(require_workspace_admin),
) -> AdminAssignmentsListOut:
    resolved_workspace_id = _resolve_admin_workspace_id_for_assignment(
        db,
        current_user=current_user,
        requested_workspace_id=workspace_id,
    )
    license_details = _get_active_license_details(db, resolved_workspace_id)
    if not license_details:
        _raise_api_error(403, "NO_ACTIVE_LICENSE", NO_ACTIVE_LICENSE_MESSAGE)

    current_license = _build_current_license_payload(db, resolved_workspace_id, current_user=current_user)
    rows = db.execute(
        text(
            """
            SELECT
                bua.id,
                bua.admin_user_id,
                bua.license_id,
                bua.workspace_id,
                bua.assigned_email,
                bua.assigned_name,
                bua.assigned_user_id,
                bua.status,
                bua.workspace_role,
                bua.module_keys,
                bua.module_entities,
                bua.group_ids,
                bua.entity_ids,
                bua.permissions,
                bua.activated_at,
                bua.created_at,
                bua.updated_at,
                wl.license_name,
                gu.last_login_at
            FROM business_user_assignments bua
            JOIN workspace_licenses wl ON wl.id = bua.workspace_id
            LEFT JOIN global_users gu ON gu.id = bua.assigned_user_id
            WHERE bua.workspace_id = :workspace_id
            ORDER BY bua.updated_at DESC, bua.id DESC
            """
        ),
        {"workspace_id": resolved_workspace_id},
    ).fetchall()

    assignments: list[AdminAssignmentOut] = []
    for row in rows:
        module_keys = _normalize_module_keys(_parse_feature_keys(row.module_keys))
        module_entities = _normalize_module_entities(row.module_entities if isinstance(row.module_entities, dict) else {})
        scoped_module_keys, scoped_module_entities = _restrict_assignment_scope_to_license(
            module_keys=module_keys,
            module_entities=module_entities,
            license_modules=list(current_license.modules or []),
            license_entities=dict(current_license.entities or {}),
        )

        assignments.append(
            AdminAssignmentOut(
                id=int(row.id),
                admin_user_id=int(row.admin_user_id),
                license_id=int(row.license_id),
                workspace_id=int(row.workspace_id),
                email=row.assigned_email,
                name=row.assigned_name,
                assigned_user_id=int(row.assigned_user_id) if row.assigned_user_id is not None else None,
                status=_normalize_assignment_status(row.status),
                role=_normalize_workspace_role(row.workspace_role),
                module_keys=scoped_module_keys,
                module_entities=scoped_module_entities,
                group_ids=_parse_int_list(row.group_ids),
                entity_ids=_parse_int_list(row.entity_ids),
                permissions=_normalize_permissions_map(row.permissions if isinstance(row.permissions, dict) else {}),
                license_name=row.license_name,
                last_login_at=row.last_login_at,
                activated_at=row.activated_at,
                created_at=row.created_at,
                updated_at=row.updated_at,
            )
        )

    return AdminAssignmentsListOut(current_license=current_license, assignments=assignments)


@router.get("/settings/smtp-status")
def smtp_status(
    _: LocalAuthUser = Depends(require_workspace_admin),
) -> dict:
    smtp = get_smtp_settings()
    return {
        "configured": bool(is_smtp_configured()),
        "host_present": bool(smtp.host),
        "username_present": bool(smtp.username),
        "password_present": bool(smtp.password),
        "host": smtp.host or None,
        "port": smtp.port,
        "from_email": smtp.from_email or None,
        "from_name": smtp.from_name,
        "use_tls": bool(smtp.use_tls),
        "use_ssl": bool(smtp.use_ssl),
        "timeout_seconds": smtp.timeout_seconds,
    }


@router.post("/assignments", status_code=status.HTTP_201_CREATED)
def create_assignment(
    payload: AdminAssignmentCreateRequest,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(require_workspace_admin),
) -> dict:
    workspace_id = _resolve_assignment_workspace_from_payload(
        db,
        current_user=current_user,
        workspace_id=payload.workspace_id,
        license_id=payload.license_id,
    )

    license_details = _get_active_license_details(db, workspace_id)
    if not license_details:
        _raise_api_error(403, "NO_ACTIVE_LICENSE", NO_ACTIVE_LICENSE_MESSAGE)
    _assert_license_assignable(license_details)

    assignment_id = _create_or_update_assignment(
        db,
        current_user=current_user,
        workspace_id=workspace_id,
        business_license_id=int(license_details.id),
        email=payload.email,
        name=payload.name,
        role=payload.role,
        module_keys=_normalize_module_keys(payload.module_keys),
        module_entities=_normalize_module_entities(payload.module_entities),
        group_ids=_parse_int_list(payload.group_ids),
        entity_ids=_parse_int_list(payload.entity_ids),
        permissions=_normalize_permissions_map(payload.permissions),
        desired_status="active",
    )
    db.commit()
    email_result = EmailSendResult(status="skipped", sent=False, detail=EMAIL_SKIPPED_BY_REQUEST, error_type="notification_disabled")
    if payload.send_access_email:
        email_result = _send_assignment_access_email(
            db,
            assignment_id,
            background_tasks=background_tasks,
        )
    assignment_payload = {
        "id": int(assignment_id),
        "email": _normalize_email(payload.email),
        "name": (payload.name or "").strip() or None,
        "role": _normalize_workspace_role(payload.role),
        "workspace_id": int(workspace_id),
        "license_id": int(license_details.id),
    }
    return {
        "assignment": assignment_payload,
        "id": assignment_id,
        "detail": "User access assigned successfully. The user can now register or login with this email.",
        "email_sent": bool(email_result.sent),
        "email_status": email_result.status,
        "email_warning": None if email_result.sent else email_result.detail,
    }


@router.patch("/assignments/{assignment_id}")
def update_assignment(
    assignment_id: int,
    payload: AdminAssignmentUpdateRequest,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(require_workspace_admin),
) -> dict:
    row = db.execute(
        text(
            """
            SELECT id, workspace_id, license_id, assigned_email, assigned_name, workspace_role, module_keys, module_entities, group_ids, entity_ids, permissions, status
            FROM business_user_assignments
            WHERE id = :id
            LIMIT 1
            """
        ),
        {"id": assignment_id},
    ).first()
    if not row:
        raise HTTPException(status_code=404, detail="Assignment not found.")

    _resolve_admin_workspace_id_for_assignment(
        db,
        current_user=current_user,
        requested_workspace_id=int(row.workspace_id),
    )

    assignable_modules, assignable_entities = _resolve_current_user_assignable_scope(
        db,
        current_user=current_user,
        workspace_id=int(row.workspace_id),
    )
    existing_module_keys = _normalize_module_keys(_parse_feature_keys(row.module_keys))
    existing_module_entities = _normalize_module_entities(row.module_entities if isinstance(row.module_entities, dict) else {})
    scoped_existing_module_keys, scoped_existing_module_entities = _restrict_assignment_scope_to_license(
        module_keys=existing_module_keys,
        module_entities=existing_module_entities,
        license_modules=assignable_modules,
        license_entities=assignable_entities,
    )

    module_keys = _normalize_module_keys(payload.module_keys) if payload.module_keys is not None else scoped_existing_module_keys
    module_entities = _normalize_module_entities(payload.module_entities) if payload.module_entities is not None else scoped_existing_module_entities
    group_ids = _parse_int_list(payload.group_ids) if payload.group_ids is not None else _parse_int_list(row.group_ids)
    entity_ids = _parse_int_list(payload.entity_ids) if payload.entity_ids is not None else _parse_int_list(row.entity_ids)
    permissions = _normalize_permissions_map(payload.permissions) if payload.permissions is not None else _normalize_permissions_map(row.permissions if isinstance(row.permissions, dict) else {})
    status_value = _normalize_assignment_status(payload.status) if payload.status is not None else _normalize_assignment_status(row.status)
    role_value = _normalize_workspace_role(payload.role) if payload.role is not None else _normalize_workspace_role(row.workspace_role)
    if role_value == "owner":
        role_value = "admin"
    name_value = payload.name if payload.name is not None else row.assigned_name

    assignment_out_id = _create_or_update_assignment(
        db,
        current_user=current_user,
        workspace_id=int(row.workspace_id),
        business_license_id=int(row.license_id),
        email=row.assigned_email,
        name=name_value,
        role=role_value,
        module_keys=module_keys,
        module_entities=module_entities,
        group_ids=group_ids,
        entity_ids=entity_ids,
        permissions=permissions,
        desired_status=status_value,
    )
    db.commit()
    email_result = EmailSendResult(status="skipped", sent=False, detail=EMAIL_SKIPPED_BY_REQUEST, error_type="notification_disabled")
    if payload.send_access_email:
        email_result = _send_assignment_access_email(db, int(assignment_out_id))
    return {
        "id": assignment_out_id,
        "detail": "Assignment updated.",
        "email_sent": bool(email_result.sent),
        "email_status": email_result.status,
        "email_warning": None if email_result.sent else email_result.detail,
    }


@router.patch("/assignments/{assignment_id}/status")
def update_assignment_status(
    assignment_id: int,
    payload: AdminAssignmentStatusRequest,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(require_workspace_admin),
) -> dict:
    status_value = _normalize_assignment_status(payload.status)
    if status_value not in {"active", "disabled"}:
        raise HTTPException(status_code=400, detail="Status must be active or disabled.")

    row = db.execute(
        text(
            """
            SELECT id, workspace_id, license_id, assigned_email
            FROM business_user_assignments
            WHERE id = :id
            LIMIT 1
            """
        ),
        {"id": assignment_id},
    ).first()
    if not row:
        raise HTTPException(status_code=404, detail="Assignment not found.")

    _resolve_admin_workspace_id_for_assignment(
        db,
        current_user=current_user,
        requested_workspace_id=int(row.workspace_id),
    )
    license_details = _get_active_license_details(db, int(row.workspace_id))
    _assert_license_assignable(license_details)

    db.execute(
        text(
            """
            UPDATE business_user_assignments
            SET status = :status,
                disabled_at = CASE WHEN :status = 'disabled' THEN now() ELSE NULL END,
                activated_at = CASE WHEN :status = 'active' THEN COALESCE(activated_at, now()) ELSE activated_at END,
                updated_at = now()
            WHERE id = :id
            """
        ),
        {"id": assignment_id, "status": status_value},
    )

    user_row = db.query(GlobalUser).filter(func.lower(GlobalUser.email) == str(row.assigned_email).strip().lower()).first()
    if user_row:
        activate_assignments_for_user(db, user_id=user_row.id, user_email=user_row.email, workspace_id_hint=int(row.workspace_id))

    recalculate_assigned_user_access(db, int(row.license_id))
    db.commit()
    return {"detail": "Assignment status updated."}


@router.post("/assignments/{assignment_id}/sync-license-access")
def sync_assignment_license_access(
    assignment_id: int,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(require_workspace_admin),
) -> dict:
    row = db.execute(
        text(
            """
            SELECT id, workspace_id, license_id, assigned_email, assigned_user_id
            FROM business_user_assignments
            WHERE id = :id
            LIMIT 1
            """
        ),
        {"id": assignment_id},
    ).first()
    if not row:
        raise HTTPException(status_code=404, detail="Assignment not found.")

    _resolve_admin_workspace_id_for_assignment(
        db,
        current_user=current_user,
        requested_workspace_id=int(row.workspace_id),
    )

    linked_user = None
    if row.assigned_user_id:
        linked_user = db.query(GlobalUser).filter(GlobalUser.id == int(row.assigned_user_id)).first()
    if not linked_user:
        linked_user = db.query(GlobalUser).filter(func.lower(GlobalUser.email) == str(row.assigned_email).strip().lower()).first()

    if not linked_user:
        return {
            "detail": "Assignment exists, but no registered user is linked yet.",
            "assignment_id": int(row.id),
            "assigned_email": str(row.assigned_email),
        }

    activate_assignments_for_user(
        db,
        user_id=int(linked_user.id),
        user_email=linked_user.email,
        workspace_id_hint=int(row.workspace_id),
    )
    recalculate_assigned_user_access(db, int(row.license_id))
    access_profile = load_user_access_profile(
        db,
        int(linked_user.id),
        workspace_id_hint=int(row.workspace_id),
        user_email=linked_user.email,
    )
    db.commit()
    return {
        "detail": "License access synced for assigned user.",
        "assignment_id": int(row.id),
        "user_id": int(linked_user.id),
        "license_id": access_profile.get("license_id"),
        "workspace_id": access_profile.get("workspace_id"),
        "assignment_status": access_profile.get("assignment_status"),
        "effective_features": access_profile.get("effective_features") or [],
        "effective_access": access_profile.get("effective_access") or {"modules": [], "entities": {}},
    }


@router.post("/assignments/{assignment_id}/send-access-email")
def resend_assignment_access_email(
    assignment_id: int,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(require_workspace_admin),
) -> dict:
    row = db.execute(
        text(
            """
            SELECT id, workspace_id
            FROM business_user_assignments
            WHERE id = :id
            LIMIT 1
            """
        ),
        {"id": assignment_id},
    ).first()
    if not row:
        raise HTTPException(status_code=404, detail="Assignment not found.")

    _resolve_admin_workspace_id_for_assignment(
        db,
        current_user=current_user,
        requested_workspace_id=int(row.workspace_id),
    )
    email_result = _send_assignment_access_email(db, int(assignment_id))
    return {
        "assignment_id": int(assignment_id),
        "email_sent": bool(email_result.sent),
        "email_status": email_result.status,
        "email_warning": None if email_result.sent else email_result.detail,
    }


@router.post("/users/{user_id}/send-access-email")
def resend_user_access_email(
    user_id: int,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(require_workspace_admin),
) -> dict:
    row = db.execute(
        text(
            """
            SELECT id, workspace_id
            FROM business_user_assignments
            WHERE assigned_user_id = :user_id
              AND status IN ('pending', 'invited', 'active', 'disabled')
            ORDER BY updated_at DESC, id DESC
            LIMIT 1
            """
        ),
        {"user_id": int(user_id)},
    ).first()
    if not row:
        raise HTTPException(status_code=404, detail="No assignment found for this user.")

    _resolve_admin_workspace_id_for_assignment(
        db,
        current_user=current_user,
        requested_workspace_id=int(row.workspace_id),
    )
    email_result = _send_assignment_access_email(db, int(row.id))
    return {
        "user_id": int(user_id),
        "assignment_id": int(row.id),
        "email_sent": bool(email_result.sent),
        "email_status": email_result.status,
        "email_warning": None if email_result.sent else email_result.detail,
    }


@router.delete("/assignments/{assignment_id}")
def remove_assignment(
    assignment_id: int,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(require_workspace_admin),
) -> dict:
    row = db.execute(
        text(
            """
            SELECT id, workspace_id, license_id, assigned_email, assigned_user_id
            FROM business_user_assignments
            WHERE id = :id
            LIMIT 1
            """
        ),
        {"id": assignment_id},
    ).first()
    if not row:
        raise HTTPException(status_code=404, detail="Assignment not found.")

    _resolve_admin_workspace_id_for_assignment(
        db,
        current_user=current_user,
        requested_workspace_id=int(row.workspace_id),
    )

    db.execute(
        text(
            """
            UPDATE business_user_assignments
            SET status = 'removed',
                removed_at = now(),
                updated_at = now()
            WHERE id = :id
            """
        ),
        {"id": assignment_id},
    )
    if row.assigned_user_id:
        db.execute(
            text(
                """
                UPDATE workspace_user_access
                SET is_active = FALSE, updated_at = now()
                WHERE user_id = :user_id
                  AND workspace_id = :workspace_id
                """
            ),
            {"user_id": int(row.assigned_user_id), "workspace_id": int(row.workspace_id)},
        )
    recalculate_assigned_user_access(db, int(row.license_id))
    db.commit()
    return {"detail": "Assignment removed."}


@router.get("/license-access", response_model=AdminLicenseAccessSnapshotOut)
def list_license_access(
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(require_workspace_admin),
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

    license_out: list[AdminLicenseOut] = []
    for row in licenses:
        details = _get_active_license_details(db, row.id)
        total_allowed_users = max(int(details.max_collaborators or 0), 1) if details else 1
        current_active_users = _active_user_count_for_workspace(db, row.id)
        max_additional_users = max(total_allowed_users - 1, 0)
        license_out.append(
            AdminLicenseOut(
                id=row.id,
                license_name=row.license_name,
                owner_username=row.owner_username,
                is_active=bool(row.is_active),
                user_count=len(license_to_users.get(row.id, set())),
                owner_included=True,
                max_additional_users=max_additional_users,
                total_allowed_users=total_allowed_users,
                current_active_users=current_active_users,
                available_slots=max(total_allowed_users - current_active_users, 0),
            )
        )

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
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(require_workspace_admin),
) -> dict:
    workspace_id = _resolve_admin_workspace_id_for_assignment(
        db,
        current_user=current_user,
        requested_workspace_id=payload.license_id,
    )
    role_value = _validate_assignable_workspace_role(payload.role)

    email = _normalize_email(payload.user_email)
    if not email:
        raise HTTPException(status_code=400, detail="User email is required.")

    license_row = db.query(WorkspaceLicense).filter(WorkspaceLicense.id == workspace_id).first()
    if not license_row:
        raise HTTPException(status_code=404, detail="License not found.")
    if not license_row.is_active:
        _raise_api_error(403, "LICENSE_DISABLED", LICENSE_DISABLED_MESSAGE)

    license_details = _get_active_license_details(db, workspace_id)
    if not license_details:
        _raise_api_error(403, "NO_ACTIVE_LICENSE", NO_ACTIVE_LICENSE_MESSAGE)
    _assert_license_assignable(license_details)
    current_license = _build_current_license_payload(db, workspace_id, current_user=current_user)
    module_keys = _normalize_module_keys(list(current_license.modules or []))
    module_entities = _normalize_module_entities(dict(current_license.entities or {}))
    if not module_keys and not module_entities:
        raise HTTPException(status_code=422, detail="No module/entity is available in your license for assignment.")

    assignment_id = _create_or_update_assignment(
        db,
        current_user=current_user,
        workspace_id=workspace_id,
        business_license_id=int(license_details.id),
        email=email,
        name=None,
        role=role_value,
        module_keys=module_keys,
        module_entities=module_entities,
        group_ids=[],
        entity_ids=[],
        permissions={},
        desired_status="active",
    )
    db.commit()
    email_result = EmailSendResult(status="skipped", sent=False, detail=EMAIL_SKIPPED_BY_REQUEST, error_type="notification_disabled")
    if payload.send_access_email:
        email_result = _send_assignment_access_email(
            db,
            assignment_id,
            background_tasks=background_tasks,
        )
    assignment_payload = {
        "id": int(assignment_id),
        "email": _normalize_email(payload.user_email),
        "name": None,
        "role": _normalize_workspace_role(role_value),
        "workspace_id": int(workspace_id),
        "license_id": int(license_details.id),
    }
    return {
        "assignment": assignment_payload,
        "detail": "License access assigned.",
        "workspace_role": role_value,
        "assignment_id": assignment_id,
        "email_sent": bool(email_result.sent),
        "email_status": email_result.status,
        "email_warning": None if email_result.sent else email_result.detail,
    }


@router.delete("/license-access/{license_id}/users/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_license_access(
    license_id: int,
    user_id: int,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(require_workspace_admin),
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
    db.execute(
        text(
            """
            DELETE FROM workspace_user_links
            WHERE workspace_id = :workspace_id AND user_id = :user_id
            """
        ),
        {"workspace_id": license_id, "user_id": user_id},
    )
    license_details = _get_active_license_details(db, license_id)
    if license_details:
        db.execute(
            text(
                """
                UPDATE business_user_assignments
                SET status = 'removed',
                    removed_at = now(),
                    updated_at = now()
                WHERE workspace_id = :workspace_id
                  AND assigned_user_id = :user_id
                  AND status IN ('pending', 'invited', 'active', 'disabled')
                """
            ),
            {"workspace_id": license_id, "user_id": user_id},
        )
        recalculate_assigned_user_access(db, int(license_details.id))
    db.commit()

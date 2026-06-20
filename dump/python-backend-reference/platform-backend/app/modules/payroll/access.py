from __future__ import annotations

import json
from typing import Any

from fastapi import HTTPException, status
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.core.permissions import can_access_entity_id
from app.core.security import LocalAuthUser


def _parse_positive_int(raw: Any) -> int | None:
    if raw is None:
        return None
    try:
        value = int(str(raw).strip())
    except (TypeError, ValueError):
        return None
    return value if value > 0 else None


def _parse_jsonish(raw: Any) -> Any:
    if not isinstance(raw, str):
        return raw
    value = raw.strip()
    if not value or (not value.startswith("[") and not value.startswith("{")):
        return raw
    try:
        return json.loads(value)
    except Exception:
        return raw


def _parse_int_list(raw: Any) -> list[int]:
    parsed = _parse_jsonish(raw)
    values = parsed if isinstance(parsed, list) else str(parsed or "").split(",")
    result: list[int] = []
    for item in values:
        value = _parse_positive_int(item)
        if value and value not in result:
            result.append(value)
    return result


def _normalize_token(raw: Any) -> str:
    return str(raw or "").strip().lower()


def _normalize_text(raw: Any) -> str:
    return str(raw or "").strip()


def _normalize_upper(raw: Any) -> str:
    return _normalize_text(raw).upper()


def _row_value(row: Any, key: str, default: Any = None) -> Any:
    if isinstance(row, dict):
        return row.get(key, default)
    return getattr(row, key, default)


def _json_dict(raw: Any) -> dict[str, Any]:
    parsed = _parse_jsonish(raw)
    return parsed if isinstance(parsed, dict) else {}


def _is_inactive_payroll_status(raw: Any) -> bool:
    return _normalize_token(raw) in {"inactive", "disabled", "deleted", "terminated", "resigned", "relieved"}


def _is_active_payroll_user_row(row: Any) -> bool:
    return _row_value(row, "is_active", True) is not False and not _is_inactive_payroll_status(
        _json_dict(_row_value(row, "payload")).get("status")
    )


def _is_active_employee_row(row: Any | None) -> bool:
    return bool(row) and _row_value(row, "is_active", True) is not False and not _is_inactive_payroll_status(
        _json_dict(_row_value(row, "payload")).get("employee_status")
    )


def _db_rows(result: Any) -> list[dict[str, Any]]:
    return [dict(row) for row in result.mappings().all()]


def _collect_payroll_role_values(payload: dict[str, Any]) -> list[Any]:
    return [
        payload.get("payroll_role"),
        payload.get("payroll_role_name"),
        payload.get("role"),
        payload.get("role_name"),
        payload.get("user_role"),
        payload.get("access_role"),
    ]


def _is_payroll_full_admin_role(raw: Any) -> bool:
    role = _normalize_token(raw)
    return bool(role) and ("owner" in role or "admin" in role or "hr" in role)


def is_payroll_approver_role(raw: Any) -> bool:
    role = _normalize_token(raw)
    return bool(role) and (
        _is_payroll_full_admin_role(role)
        or "manager" in role
        or "approver" in role
        or "reviewer" in role
        or "head" in role
    )


def _is_admin_like_payroll_role(payload: dict[str, Any]) -> bool:
    return any(_is_payroll_full_admin_role(value) for value in _collect_payroll_role_values(payload))


def _is_approver_like_payroll_role(payload: dict[str, Any]) -> bool:
    return any(is_payroll_approver_role(value) for value in _collect_payroll_role_values(payload))


def _payroll_user_applies_to_entity(row_or_payload: Any, entity_id: int) -> bool:
    payload = _json_dict(_row_value(row_or_payload, "payload", row_or_payload))
    entity_ids = _parse_int_list(payload.get("entity_access"))
    return not entity_ids or int(entity_id) in entity_ids


def _employee_matches_request_user(row: Any, email: str, username: str) -> bool:
    payload = _json_dict(_row_value(row, "payload"))
    email_candidates = [
        payload.get("linked_user_email"),
        payload.get("user_account_email"),
        payload.get("mapped_user_email"),
        payload.get("work_email"),
        payload.get("personal_email"),
        payload.get("email"),
        payload.get("user_email"),
        payload.get("login_email"),
    ]
    normalized_emails = {_normalize_token(value) for value in email_candidates if _normalize_token(value)}
    if email and email in normalized_emails:
        return True

    user_candidates = [
        payload.get("user_name"),
        payload.get("username"),
        payload.get("linked_username"),
        payload.get("login_user_name"),
        payload.get("login_username"),
    ]
    normalized_users = {_normalize_token(value) for value in user_candidates if _normalize_token(value)}
    return bool(username and username in normalized_users)


def _employee_from_master_row(row: Any | None) -> dict[str, Any] | None:
    if not row:
        return None
    payload = _json_dict(_row_value(row, "payload"))
    employee_code = _normalize_upper(payload.get("employee_code") or _row_value(row, "record_code"))
    employee_name = _normalize_text(payload.get("display_name") or payload.get("employee_name") or _row_value(row, "display_name"))
    return {
        "id": _row_value(row, "id"),
        "employeeCode": employee_code or None,
        "employeeName": employee_name or None,
        "departmentId": _parse_positive_int(payload.get("department_id") or payload.get("department")),
        "designationId": _parse_positive_int(payload.get("designation_id") or payload.get("designation")),
        "reportingManagerId": _parse_positive_int(payload.get("reporting_manager_id") or payload.get("reporting_manager")),
        "department": _normalize_text(payload.get("department") or payload.get("department_name")) or None,
        "designation": _normalize_text(payload.get("designation") or payload.get("designation_name")) or None,
        "reportingManager": _normalize_text(payload.get("reporting_manager") or payload.get("reporting_manager_name")) or None,
        "workEmail": _normalize_text(payload.get("work_email")) or None,
        "personalEmail": _normalize_text(payload.get("personal_email")) or None,
        "linkedUserEmail": _normalize_text(payload.get("linked_user_email") or payload.get("user_email") or payload.get("login_email")) or None,
        "payrollRole": _normalize_text(payload.get("payroll_role")) or None,
        "isLoginEnabled": None if payload.get("is_login_enabled") is None else bool(payload.get("is_login_enabled")),
    }


def _employee_from_payroll_user_payload(payload: dict[str, Any]) -> dict[str, Any] | None:
    employee_id = _parse_positive_int(payload.get("linked_employee_id") or payload.get("employee_id"))
    employee_code = _normalize_upper(payload.get("employee_code"))
    employee_name = _normalize_text(payload.get("employee_name") or payload.get("linked_employee"))
    if not employee_id and not employee_code and not employee_name:
        return None
    return {
        "id": employee_id,
        "employeeCode": employee_code or None,
        "employeeName": employee_name or None,
        "departmentId": _parse_positive_int(payload.get("department_id") or payload.get("department")),
        "designationId": _parse_positive_int(payload.get("designation_id") or payload.get("designation")),
        "reportingManagerId": _parse_positive_int(payload.get("reporting_manager_id") or payload.get("reporting_manager")),
        "department": _normalize_text(payload.get("department") or payload.get("department_name")) or None,
        "designation": _normalize_text(payload.get("designation") or payload.get("designation_name")) or None,
        "reportingManager": _normalize_text(payload.get("reporting_manager") or payload.get("reporting_manager_name")) or None,
        "workEmail": _normalize_text(payload.get("email") or payload.get("work_email")) or None,
        "personalEmail": None,
        "linkedUserEmail": _normalize_text(payload.get("email") or payload.get("linked_user_email")) or None,
        "payrollRole": _normalize_text(payload.get("payroll_role")) or None,
        "isLoginEnabled": None if payload.get("is_login_enabled") is None else bool(payload.get("is_login_enabled")),
    }


def _build_payroll_permissions(role_category: str) -> dict[str, bool]:
    is_admin = role_category == "admin"
    is_approver = role_category == "approver"
    return {
        "can_view": True,
        "can_create": is_admin,
        "can_edit": is_admin,
        "can_delete": is_admin,
        "can_approve": is_admin or is_approver,
        "can_export": is_admin,
        "can_manage": is_admin,
        "can_self_service": not is_admin,
    }


def _find_employee_by_payroll_user_mapping(db: Session, entity_id: int, payroll_user: dict[str, Any]) -> dict[str, Any] | None:
    payload = _json_dict(payroll_user.get("payload"))
    employee_id = _parse_positive_int(payload.get("linked_employee_id") or payload.get("employee_id"))
    if employee_id:
        rows = _db_rows(
            db.execute(
                text(
                    """
                    SELECT id, record_code, display_name, payload, is_active
                    FROM payroll_master_records
                    WHERE id = :employee_id
                      AND entity_id = :entity_id
                      AND master_type = 'employee'
                      AND deleted_at IS NULL
                    LIMIT 1
                    """
                ),
                {"employee_id": employee_id, "entity_id": entity_id},
            )
        )
        if rows and _is_active_employee_row(rows[0]):
            return _employee_from_master_row(rows[0])
    return _employee_from_payroll_user_payload(payload)


def _find_mapped_employee_for_request_user(db: Session, entity_id: int, email: str, username: str) -> dict[str, Any] | None:
    if not entity_id or (not email and not username):
        return None
    rows = _db_rows(
        db.execute(
            text(
                """
                SELECT id, record_code, display_name, payload, is_active
                FROM payroll_master_records
                WHERE entity_id = :entity_id
                  AND master_type = 'employee'
                  AND deleted_at IS NULL
                ORDER BY updated_at DESC, id DESC
                """
            ),
            {"entity_id": entity_id},
        )
    )
    for row in rows:
        if _is_active_employee_row(row) and _employee_matches_request_user(row, email, username):
            return _employee_from_master_row(row)
    return None


def get_payroll_access_context(db: Session, user: LocalAuthUser, entity_id: int) -> dict[str, Any]:
    email = _normalize_token(user.email)
    username = _normalize_token(user.username)
    empty = {
        "tracked": False,
        "email": email,
        "username": username,
        "payroll_user": None,
        "employee": None,
        "role_category": "unmapped",
        "permissions": _build_payroll_permissions("user"),
    }

    if not email or not entity_id:
        return empty

    rows = _db_rows(
        db.execute(
            text(
                """
                SELECT id, entity_id, record_code, display_name, payload, is_active
                FROM payroll_master_records
                WHERE master_type = 'payroll_user'
                  AND deleted_at IS NULL
                  AND lower(payload->>'email') = :email
                ORDER BY updated_at DESC, id DESC
                """
            ),
            {"email": email},
        )
    )

    applicable_users = [
        row
        for row in rows
        if _is_active_payroll_user_row(row) and _payroll_user_applies_to_entity(row, entity_id)
    ]
    payroll_user = next((row for row in applicable_users if int(row.get("entity_id") or 0) == int(entity_id)), None)
    if payroll_user is None and applicable_users:
        payroll_user = applicable_users[0]
    if payroll_user is None:
        return empty

    payload = _json_dict(payroll_user.get("payload"))
    if _is_admin_like_payroll_role(payload):
        role_category = "admin"
    elif _is_approver_like_payroll_role(payload):
        role_category = "approver"
    else:
        role_category = "user"

    employee = _find_employee_by_payroll_user_mapping(
        db,
        entity_id,
        payroll_user,
    ) or _find_mapped_employee_for_request_user(db, entity_id, email, username)

    return {
        "tracked": True,
        "email": email,
        "username": username,
        "payroll_user": payroll_user,
        "employee": employee,
        "role_category": role_category,
        "permissions": _build_payroll_permissions(role_category),
    }


def serialize_payroll_access_context(context: dict[str, Any]) -> dict[str, Any]:
    payroll_user = context.get("payroll_user") or {}
    payload = _json_dict(payroll_user.get("payload"))
    employee = context.get("employee")
    permissions = context.get("permissions") or _build_payroll_permissions("user")
    payroll_user_id = payroll_user.get("id") or None
    username = payload.get("user_name") or payroll_user.get("display_name") or context.get("username") or None
    email = payload.get("email") or context.get("email") or None
    role_category = context.get("role_category") or "unmapped"
    return {
        "user_id": payroll_user_id,
        "username": username,
        "email": email,
        "role_category": role_category,
        "payroll_role": payload.get("payroll_role") or payload.get("role") or None,
        "employee_id": employee.get("id") if employee else None,
        "employee_code": employee.get("employeeCode") if employee else None,
        "employee_name": employee.get("employeeName") if employee else None,
        "department_id": employee.get("departmentId") if employee else None,
        "designation_id": employee.get("designationId") if employee else None,
        "reporting_manager_id": employee.get("reportingManagerId") if employee else None,
        "allowed_permissions": permissions,
        "is_payroll_admin": role_category == "admin",
        "is_payroll_user": role_category == "user",
        "permissions": permissions,
        "employee": employee,
        "user": {
            "id": payroll_user.get("id"),
            "user_name": payload.get("user_name") or payroll_user.get("display_name") or None,
            "email": payload.get("email") or None,
            "status": payload.get("status") or None,
        }
        if payroll_user
        else None,
    }


def require_payroll_access_context(db: Session, user: LocalAuthUser, entity_id: int | None) -> tuple[int, dict[str, Any]]:
    if not entity_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="entity_id is required.")
    if not can_access_entity_id(user, entity_id):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Access denied for selected entity.")

    context = get_payroll_access_context(db, user, entity_id)
    if not context.get("tracked"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have permission to access this payroll resource.",
        )
    return entity_id, context


def list_payroll_leave_approvers(db: Session, entity_id: int) -> list[dict[str, Any]]:
    rows = _db_rows(
        db.execute(
            text(
                """
                SELECT id, record_code, display_name, payload, is_active
                FROM payroll_master_records
                WHERE master_type = 'payroll_user'
                  AND entity_id = :entity_id
                  AND deleted_at IS NULL
                  AND is_active = TRUE
                ORDER BY display_name ASC, id ASC
                """
            ),
            {"entity_id": entity_id},
        )
    )

    data = []
    for row in rows:
        payload = _json_dict(row.get("payload"))
        status_value = _normalize_token(payload.get("status"))
        if status_value in {"inactive", "disabled", "deleted"}:
            continue
        if not _payroll_user_applies_to_entity({"payload": payload}, entity_id):
            continue
        if not is_payroll_approver_role(payload.get("payroll_role") or payload.get("role")):
            continue
        display_name = _normalize_text(payload.get("user_name") or row.get("display_name"))
        data.append(
            {
                "id": row.get("id"),
                "record_code": row.get("record_code"),
                "display_name": display_name,
                "is_active": row.get("is_active"),
                "payload": {
                    "user_name": display_name,
                    "email": payload.get("email") or "",
                    "payroll_role": payload.get("payroll_role") or payload.get("role") or "",
                },
            }
        )

    return data

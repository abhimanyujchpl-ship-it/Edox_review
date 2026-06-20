from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
import json
import re
from typing import Any

from fastapi import HTTPException, status
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.core.security import LocalAuthUser
from app.modules.payroll.access import is_payroll_approver_role, require_payroll_access_context
from app.modules.payroll.leave_balances import (
    sync_leave_balances_for_application,
    validate_leave_application_business_rules,
)
from app.modules.payroll.operation_records import (
    _find_duplicate_attendance_record,
    _sync_attendance_record_columns,
)


INDIA_TIMEZONE = timezone(timedelta(hours=5, minutes=30))
YYYY_MM_DD_RE = r"^\d{4}-\d{2}-\d{2}$"
YYYY_MM_RE = r"^\d{4}-(0[1-9]|1[0-2])$"
MISSING_EMPLOYEE_MAPPING_MESSAGE = "No employee record is mapped to this user. Please contact Payroll Admin."
LEAVE_STATUS_UPDATE_FORBIDDEN_MESSAGE = "Only Payroll Admin, HR, or Manager can update leave application status."
LEAVE_ALLOWED_STATUSES = {"pending", "approved", "rejected", "cancelled", "send_back"}
LEAVE_REQUIRED_FIELDS = ("employee_name", "reporting_to", "leave_type", "from_date", "to_date", "reason")


def _rows(result: Any) -> list[dict[str, Any]]:
    return [dict(row) for row in result.mappings().all()]


def _parse_positive_int(raw: Any) -> int | None:
    if raw is None:
        return None
    try:
        value = int(str(raw).strip())
    except (TypeError, ValueError):
        return None
    return value if value > 0 else None


def _parse_number(raw: Any, fallback: float = 0.0) -> float:
    if raw is None or raw == "":
        return fallback
    try:
        value = float(str(raw).strip())
    except (TypeError, ValueError):
        return fallback
    return value if value == value and value not in {float("inf"), float("-inf")} else fallback


def _normalize_token(raw: Any) -> str:
    return str(raw or "").strip().lower()


def _nullable_string(raw: Any, *, upper: bool = False) -> str | None:
    if raw is None:
        return None
    value = str(raw).strip()
    if not value:
        return None
    return value.upper() if upper else value


def _has_value(value: Any) -> bool:
    if value is None:
        return False
    if isinstance(value, list):
        return bool(value)
    if isinstance(value, str):
        return bool(value.strip())
    return True


def _json_dict(raw: Any) -> dict[str, Any]:
    if isinstance(raw, dict):
        return raw
    if isinstance(raw, str):
        try:
            parsed = json.loads(raw)
        except Exception:
            return {}
        return parsed if isinstance(parsed, dict) else {}
    return {}


def _iso_datetime(value: Any) -> str | None:
    if value is None or value == "":
        return None
    if isinstance(value, datetime):
        return value.isoformat()
    if isinstance(value, date):
        return datetime.combine(value, datetime.min.time()).isoformat()
    raw = str(value).strip()
    if not raw:
        return None
    try:
        return datetime.fromisoformat(raw.replace("Z", "+00:00")).isoformat()
    except ValueError:
        return raw


def _current_india_date() -> str:
    return datetime.now(INDIA_TIMEZONE).date().isoformat()


def _date_range(start_date: Any, end_date: Any) -> list[str]:
    try:
        start = date.fromisoformat(str(start_date or "")[:10])
        end = date.fromisoformat(str(end_date or "")[:10])
    except ValueError:
        return []
    if end < start:
        return []
    output: list[str] = []
    cursor = start
    while cursor <= end and len(output) < 62:
        output.append(cursor.isoformat())
        cursor += timedelta(days=1)
    return output


def _field_label(field_name: str) -> str:
    return " ".join(part.capitalize() for part in str(field_name).split("_"))


def _is_date_field_name(field_name: str) -> bool:
    lower = field_name.lower()
    return lower == "date" or lower.endswith("_date") or lower.startswith("date_of_") or lower in {"from_date", "to_date"}


def _raise_validation(errors: dict[str, str], message: str = "Please fix the validation errors.") -> None:
    if errors:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail={"message": message, "errors": errors})


def _assert_entity_exists(db: Session, entity_id: int) -> None:
    exists = _rows(db.execute(text("SELECT 1 FROM companies WHERE id = :entity_id LIMIT 1"), {"entity_id": entity_id}))
    if not exists:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Selected entity does not exist.")


def _sanitize_payload(raw_payload: dict[str, Any]) -> dict[str, Any]:
    blocked = {"id", "entity_id", "created_at", "updated_at", "deleted_at", "created_by", "updated_by"}
    return {key: value for key, value in dict(raw_payload or {}).items() if key not in blocked}


def _serialize_row(row: dict[str, Any] | None) -> dict[str, Any] | None:
    if not row:
        return None
    data = dict(row)
    data["amount"] = None if data.get("amount") is None else float(data.get("amount"))
    data["payload"] = _json_dict(data.get("payload"))
    data["created_at"] = _iso_datetime(data.get("created_at"))
    data["updated_at"] = _iso_datetime(data.get("updated_at"))
    data["deleted_at"] = _iso_datetime(data.get("deleted_at"))
    return data


def _payroll_user_payload(context: dict[str, Any]) -> dict[str, Any]:
    return _json_dict((context.get("payroll_user") or {}).get("payload"))


def _role_values(context: dict[str, Any]) -> list[Any]:
    payload = _payroll_user_payload(context)
    return [
        payload.get("payroll_role"),
        payload.get("payroll_role_name"),
        payload.get("role"),
        payload.get("role_name"),
        payload.get("user_role"),
        payload.get("access_role"),
    ]


def _role_allows_employee_selection(context: dict[str, Any]) -> bool:
    for value in _role_values(context):
        role = _normalize_token(value)
        if role and any(keyword in role for keyword in ["owner", "admin", "hr", "manager", "approver", "reviewer", "finance"]):
            return True
    return False


def _role_allows_leave_approval(context: dict[str, Any]) -> bool:
    return any(is_payroll_approver_role(value) for value in _role_values(context))


def _role_sees_all_leave_applications(context: dict[str, Any]) -> bool:
    for value in _role_values(context):
        role = _normalize_token(value)
        if role and any(keyword in role for keyword in ["owner", "admin", "hr"]):
            return True
    return False


def _leave_actor(db: Session, user: LocalAuthUser, entity_id: int | None) -> tuple[int, dict[str, Any]]:
    normalized_entity_id, context = require_payroll_access_context(db, user, entity_id)
    context = dict(context)
    context["can_select_employee"] = _role_allows_employee_selection(context)
    return normalized_entity_id, context


def _employee_from_context(context: dict[str, Any]) -> dict[str, Any] | None:
    employee = context.get("employee") or {}
    if not employee:
        return None
    return {
        "id": _parse_positive_int(employee.get("id")),
        "employeeCode": _nullable_string(employee.get("employeeCode"), upper=True),
        "employeeName": _nullable_string(employee.get("employeeName")),
        "department": _nullable_string(employee.get("department")),
        "designation": _nullable_string(employee.get("designation")),
        "reportingManager": _nullable_string(employee.get("reportingManager")),
        "reportingManagerId": _parse_positive_int(employee.get("reportingManagerId")),
        "workEmail": _nullable_string(employee.get("workEmail")),
        "personalEmail": _nullable_string(employee.get("personalEmail")),
    }


def _operation_row_matches_employee(row: dict[str, Any], employee: dict[str, Any] | None) -> bool:
    if not row or not employee:
        return False
    payload = _json_dict(row.get("payload"))
    row_employee_id = str(row.get("employee_id") or payload.get("employee_id") or "").strip()
    row_employee_code = _nullable_string(row.get("employee_code") or payload.get("employee_code"), upper=True)
    row_employee_name = _normalize_token(row.get("employee_name") or payload.get("employee_name"))
    return bool(
        (employee.get("id") and row_employee_id == str(employee.get("id")))
        or (employee.get("employeeCode") and row_employee_code == employee.get("employeeCode"))
        or (employee.get("employeeName") and row_employee_name == _normalize_token(employee.get("employeeName")))
    )


def _leave_row_matches_assigned_approver(row: dict[str, Any], context: dict[str, Any]) -> bool:
    reporting_to = _normalize_token(_json_dict(row.get("payload")).get("reporting_to"))
    if not reporting_to:
        return False
    payroll_user = context.get("payroll_user") or {}
    payload = _json_dict(payroll_user.get("payload"))
    candidates = [
        context.get("email"),
        context.get("username"),
        payload.get("email"),
        payload.get("user_name"),
        payroll_user.get("display_name"),
    ]
    return reporting_to in {_normalize_token(value) for value in candidates if _normalize_token(value)}


def _scope_leave_rows(rows: list[dict[str, Any]], context: dict[str, Any]) -> list[dict[str, Any]]:
    if _role_sees_all_leave_applications(context):
        return rows
    employee = _employee_from_context(context)
    if context.get("can_select_employee") and _role_allows_leave_approval(context):
        return [row for row in rows if _leave_row_matches_assigned_approver(row, context) or _operation_row_matches_employee(row, employee)]
    if not context.get("can_select_employee"):
        return [row for row in rows if _operation_row_matches_employee(row, employee)] if employee else []
    return [row for row in rows if _operation_row_matches_employee(row, employee)] if employee else []


def _apply_leave_actor_employee(payload: dict[str, Any], context: dict[str, Any]) -> None:
    employee = _employee_from_context(context)
    if not employee:
        _raise_validation({"employee_name": MISSING_EMPLOYEE_MAPPING_MESSAGE}, MISSING_EMPLOYEE_MAPPING_MESSAGE)
    payload["employee_id"] = employee.get("id")
    payload["employee_code"] = employee.get("employeeCode")
    payload["employee_name"] = employee.get("employeeName")
    payload["department"] = employee.get("department")
    payload["designation"] = employee.get("designation")
    payload["reporting_manager"] = employee.get("reportingManager")
    payload["reporting_to"] = payload.get("reporting_to") or employee.get("reportingManager") or employee.get("reportingManagerId")
    payload["email"] = employee.get("workEmail")
    payload["employee_email"] = employee.get("workEmail") or employee.get("personalEmail")


def _resolve_employee_id(payload: dict[str, Any]) -> int | None:
    return _parse_positive_int(payload.get("employee_id") or payload.get("employeeId"))


def _resolve_employee_code(payload: dict[str, Any]) -> str | None:
    return _nullable_string(payload.get("employee_code") or payload.get("employeeCode"), upper=True)


def _resolve_employee_name(payload: dict[str, Any]) -> str | None:
    return _nullable_string(payload.get("employee_name") or payload.get("employeeName") or payload.get("display_name"))


def _resolve_payroll_month(payload: dict[str, Any]) -> str | None:
    return _nullable_string(payload.get("payroll_month") or payload.get("month"))


def _resolve_operation_date(payload: dict[str, Any]) -> str | None:
    return _nullable_string(payload.get("from_date") or payload.get("operation_date") or payload.get("date"))


def _resolve_operation_key(payload: dict[str, Any]) -> str | None:
    return _nullable_string(payload.get("leave_request_code") or payload.get("operation_key") or payload.get("request_code"), upper=True)


def _calculate_simple_leave_days(payload: dict[str, Any]) -> float:
    dates = _date_range(payload.get("from_date"), payload.get("to_date"))
    if not dates:
        return 0.0
    if payload.get("half_day") is True or _normalize_token(payload.get("half_day")) == "true":
        return 0.5 if payload.get("from_date") == payload.get("to_date") else 0.0
    return float(sum(1 for date_text in dates if date.fromisoformat(date_text).weekday() != 6))


def _normalize_leave_payload(payload: dict[str, Any], existing_payload: dict[str, Any] | None = None) -> None:
    payload.pop("approver_remarks", None)
    existing = existing_payload or {}
    if _has_value(existing.get("approver_remarks")):
        payload["approver_remarks"] = existing.get("approver_remarks")
    leave_days = _calculate_simple_leave_days(payload)
    if leave_days > 0:
        payload["leave_days"] = leave_days


def _validate_payload(payload: dict[str, Any], status_value: str) -> dict[str, str]:
    errors: dict[str, str] = {}
    if status_value not in LEAVE_ALLOWED_STATUSES:
        errors["status"] = "Select a valid status."
    for field in LEAVE_REQUIRED_FIELDS:
        if not _has_value(payload.get(field)):
            errors[field] = f"{_field_label(field)} is required."
    if not _resolve_employee_id(payload) and not _resolve_employee_code(payload) and not _resolve_employee_name(payload):
        errors["employee_name"] = "Employee is required."
    payroll_month = _resolve_payroll_month(payload)
    if payroll_month and not re.match(YYYY_MM_RE, payroll_month):
        errors["payroll_month"] = "Payroll month must be in YYYY-MM format."
    current_date = _current_india_date()
    for field, raw_value in payload.items():
        if not _has_value(raw_value):
            continue
        value = str(raw_value).strip()
        lower_field = field.lower()
        if _is_date_field_name(lower_field):
            if not re.match(YYYY_MM_DD_RE, value):
                errors[field] = "Enter a valid date."
            elif value > current_date:
                errors[field] = "Future dates are not allowed."
        if "month" in lower_field and not re.match(YYYY_MM_RE, value):
            errors[field] = "Enter a valid month in YYYY-MM format."
        if any(token in lower_field for token in ["amount", "days", "hours", "installments", "emi"]):
            numeric = _parse_number(value, -1)
            if numeric < 0:
                errors[field] = "Enter a valid non-negative number."
    if payload.get("from_date") and payload.get("to_date") and str(payload["to_date"]) < str(payload["from_date"]):
        errors["to_date"] = "End date cannot be before start date."
    reason = str(payload.get("reason") or "").strip()
    if len(reason) > 500:
        errors["reason"] = "Reason cannot exceed 500 characters."
    if (payload.get("half_day") is True or _normalize_token(payload.get("half_day")) == "true") and payload.get("from_date") and payload.get("to_date") and payload.get("from_date") != payload.get("to_date"):
        errors["half_day"] = "Half-day is only allowed for a single date application."
    if payload.get("from_date") and payload.get("to_date") and str(payload["to_date"]) >= str(payload["from_date"]):
        leave_days = _parse_number(payload.get("leave_days"), _calculate_simple_leave_days(payload))
        if leave_days <= 0:
            errors["leave_days"] = "Leave days must be greater than 0."
    return errors


def _parse_int_list(raw: Any) -> list[int]:
    parsed = raw
    if isinstance(raw, str):
        value = raw.strip()
        if value.startswith("[") or value.startswith("{"):
            try:
                parsed = json.loads(value)
            except Exception:
                parsed = raw
    values = parsed if isinstance(parsed, list) else str(parsed or "").split(",")
    result: list[int] = []
    for item in values:
        value = _parse_positive_int(item)
        if value and value not in result:
            result.append(value)
    return result


def _payroll_user_applies_to_entity(row: dict[str, Any], entity_id: int) -> bool:
    entity_ids = _parse_int_list(_json_dict(row.get("payload")).get("entity_access"))
    return not entity_ids or int(entity_id) in entity_ids


def _is_inactive_status(raw: Any) -> bool:
    return _normalize_token(raw) in {"inactive", "disabled", "terminated", "resigned", "relieved", "deleted"}


def _is_active_payroll_user(row: dict[str, Any]) -> bool:
    return row.get("is_active") is not False and not _is_inactive_status(_json_dict(row.get("payload")).get("status"))


def _payroll_user_matches_reporting_to(row: dict[str, Any], reporting_to: str) -> bool:
    token = _normalize_token(reporting_to)
    payload = _json_dict(row.get("payload"))
    candidates = [payload.get("email"), payload.get("user_name"), payload.get("username"), row.get("display_name"), row.get("record_code"), row.get("id")]
    return token in {_normalize_token(value) for value in candidates if _normalize_token(value)}


def _validate_reporting_to(db: Session, entity_id: int, payload: dict[str, Any]) -> dict[str, str]:
    reporting_to = _nullable_string(payload.get("reporting_to"))
    if not reporting_to:
        return {"reporting_to": "Reporting To is required."}
    rows = _rows(
        db.execute(
            text(
                """
                SELECT id, record_code, display_name, payload, is_active
                FROM payroll_master_records
                WHERE master_type = 'payroll_user'
                  AND deleted_at IS NULL
                ORDER BY updated_at DESC, id DESC
                """
            )
        )
    )
    approver = next(
        (
            row
            for row in rows
            if _is_active_payroll_user(row)
            and _payroll_user_applies_to_entity(row, entity_id)
            and any(is_payroll_approver_role(value) for value in _role_values({"payroll_user": row}))
            and _payroll_user_matches_reporting_to(row, reporting_to)
        ),
        None,
    )
    return {} if approver else {"reporting_to": "Select a valid Payroll Admin, HR, or Manager approver."}


def _load_leave_row(db: Session, entity_id: int, record_id: int) -> dict[str, Any] | None:
    rows = _rows(
        db.execute(
            text(
                """
                SELECT *
                FROM payroll_leave_applications
                WHERE id = :record_id
                  AND entity_id = :entity_id
                  AND deleted_at IS NULL
                LIMIT 1
                """
            ),
            {"record_id": record_id, "entity_id": entity_id},
        )
    )
    return rows[0] if rows else None


def _insert_leave_application(db: Session, entity_id: int, payload: dict[str, Any], status_value: str, user_id: int | None) -> dict[str, Any]:
    rows = _rows(
        db.execute(
            text(
                """
                INSERT INTO payroll_leave_applications (
                  entity_id, employee_id, employee_code, employee_name, operation_key,
                  payroll_month, operation_date, amount, status, payload, created_by, updated_by
                )
                VALUES (
                  :entity_id, :employee_id, :employee_code, :employee_name, :operation_key,
                  :payroll_month, :operation_date, NULL, :status, CAST(:payload AS jsonb), :user_id, :user_id
                )
                RETURNING *
                """
            ),
            {
                "entity_id": entity_id,
                "employee_id": _resolve_employee_id(payload),
                "employee_code": _resolve_employee_code(payload),
                "employee_name": _resolve_employee_name(payload),
                "operation_key": _resolve_operation_key(payload),
                "payroll_month": _resolve_payroll_month(payload),
                "operation_date": _resolve_operation_date(payload),
                "status": status_value,
                "payload": json.dumps(payload),
                "user_id": user_id,
            },
        )
    )
    return rows[0]


def _update_leave_application(db: Session, entity_id: int, record_id: int, payload: dict[str, Any], status_value: str, user_id: int | None) -> dict[str, Any] | None:
    rows = _rows(
        db.execute(
            text(
                """
                UPDATE payroll_leave_applications
                SET employee_id = :employee_id,
                    employee_code = :employee_code,
                    employee_name = :employee_name,
                    operation_key = :operation_key,
                    payroll_month = :payroll_month,
                    operation_date = :operation_date,
                    amount = NULL,
                    status = :status,
                    payload = CAST(:payload AS jsonb),
                    updated_by = :user_id,
                    updated_at = NOW()
                WHERE id = :record_id
                  AND entity_id = :entity_id
                  AND deleted_at IS NULL
                RETURNING *
                """
            ),
            {
                "employee_id": _resolve_employee_id(payload),
                "employee_code": _resolve_employee_code(payload),
                "employee_name": _resolve_employee_name(payload),
                "operation_key": _resolve_operation_key(payload),
                "payroll_month": _resolve_payroll_month(payload),
                "operation_date": _resolve_operation_date(payload),
                "status": status_value,
                "payload": json.dumps(payload),
                "user_id": user_id,
                "record_id": record_id,
                "entity_id": entity_id,
            },
        )
    )
    return rows[0] if rows else None


def _resolve_leave_attendance_status(payload: dict[str, Any]) -> str:
    leave_type = _normalize_token(payload.get("leave_type"))
    paid_unpaid = _normalize_token(payload.get("paid_unpaid") or payload.get("leave_payment_type"))
    return "lop" if "lop" in leave_type or "unpaid" in leave_type or "unpaid" in paid_unpaid else "leave"


def _sync_attendance_from_approved_leave(db: Session, entity_id: int, record_id: int, payload: dict[str, Any], user_id: int | None) -> None:
    dates = _date_range(payload.get("from_date"), payload.get("to_date"))
    if not dates:
        return
    attendance_status = _resolve_leave_attendance_status(payload)
    db.execute(
        text(
            """
            UPDATE payroll_attendance_records
            SET deleted_at = NOW(),
                updated_by = :user_id,
                updated_at = NOW()
            WHERE entity_id = :entity_id
              AND operation_key LIKE :operation_key
              AND payload->>'source' = 'leave_application'
              AND deleted_at IS NULL
            """
        ),
        {"entity_id": entity_id, "operation_key": f"LEAVE-{record_id}-%", "user_id": user_id},
    )
    for leave_date in dates:
        payroll_month = _resolve_payroll_month(payload) or leave_date[:7]
        attendance_payload = {
            "source": "leave_application",
            "leave_application_id": record_id,
            "employee_id": _resolve_employee_id(payload),
            "employee_code": _resolve_employee_code(payload),
            "employee_name": _resolve_employee_name(payload),
            "attendance_date": leave_date,
            "payroll_month": payroll_month,
            "status": attendance_status,
            "in_time": None,
            "out_time": None,
            "check_in_time": None,
            "check_out_time": None,
            "work_hours": "00:00",
            "ot_hours": "00:00",
            "late_by": "-",
            "early_exit": "-",
            "remarks": "Approved unpaid leave marked as LOP." if attendance_status == "lop" else "Approved paid leave marked as Leave.",
        }
        duplicate = _find_duplicate_attendance_record(db, entity_id, attendance_payload)
        if duplicate:
            merged_payload = {**_json_dict(duplicate.get("payload")), **attendance_payload}
            rows = _rows(
                db.execute(
                    text(
                        """
                        UPDATE payroll_attendance_records
                        SET status = :status,
                            payload = CAST(:payload AS jsonb),
                            updated_by = :user_id,
                            updated_at = NOW()
                        WHERE id = :record_id
                          AND entity_id = :entity_id
                          AND deleted_at IS NULL
                        RETURNING *
                        """
                    ),
                    {
                        "status": attendance_status,
                        "payload": json.dumps(merged_payload),
                        "user_id": user_id,
                        "record_id": duplicate.get("id"),
                        "entity_id": entity_id,
                    },
                )
            )
            if rows:
                _sync_attendance_record_columns(db, entity_id=entity_id, record_id=int(rows[0]["id"]), payload=merged_payload, status_value=attendance_status, row=rows[0])
            continue

        rows = _rows(
            db.execute(
                text(
                    """
                    INSERT INTO payroll_attendance_records (
                      entity_id, employee_id, employee_code, employee_name, operation_key, payroll_month,
                      operation_date, status, payload, created_by, updated_by
                    )
                    VALUES (
                      :entity_id, :employee_id, :employee_code, :employee_name, :operation_key, :payroll_month,
                      :operation_date, :status, CAST(:payload AS jsonb), :user_id, :user_id
                    )
                    RETURNING *
                    """
                ),
                {
                    "entity_id": entity_id,
                    "employee_id": _resolve_employee_id(payload),
                    "employee_code": _resolve_employee_code(payload),
                    "employee_name": _resolve_employee_name(payload),
                    "operation_key": f"LEAVE-{record_id}-{leave_date}",
                    "payroll_month": payroll_month,
                    "operation_date": leave_date,
                    "status": attendance_status,
                    "payload": json.dumps(attendance_payload),
                    "user_id": user_id,
                },
            )
        )
        if rows:
            _sync_attendance_record_columns(db, entity_id=entity_id, record_id=int(rows[0]["id"]), payload=attendance_payload, status_value=attendance_status, row=rows[0])


def _prepare_leave_payload_for_save(
    db: Session,
    *,
    entity_id: int,
    context: dict[str, Any],
    raw_payload: dict[str, Any],
    status_value: str,
    existing_payload: dict[str, Any] | None = None,
    record_id: int | None = None,
) -> dict[str, Any]:
    payload = _sanitize_payload(raw_payload)
    if not context.get("can_select_employee"):
        _apply_leave_actor_employee(payload, context)
    _normalize_leave_payload(payload, existing_payload)
    payload["status"] = status_value
    errors = _validate_payload(payload, status_value)
    errors.update(_validate_reporting_to(db, entity_id, payload))
    errors.update(validate_leave_application_business_rules(db, entity_id=entity_id, payload=payload, record_id=record_id))
    _raise_validation(errors)
    return payload


def list_leave_applications(
    db: Session,
    user: LocalAuthUser,
    *,
    entity_id: int | None,
    month: str | None = None,
    date_value: str | None = None,
    status_value: str | None = None,
) -> dict[str, Any]:
    normalized_entity_id, context = _leave_actor(db, user, entity_id)
    _assert_entity_exists(db, normalized_entity_id)
    params: dict[str, Any] = {"entity_id": normalized_entity_id}
    where = ["entity_id = :entity_id", "deleted_at IS NULL"]
    if month:
        params["month"] = str(month)
        where.append("payroll_month = :month")
    if date_value:
        params["date_value"] = str(date_value)
        where.append("operation_date = :date_value")
    if status_value:
        params["status_value"] = _normalize_token(status_value)
        where.append("status = :status_value")
    rows = _rows(
        db.execute(
            text(
                f"""
                SELECT *
                FROM payroll_leave_applications
                WHERE {" AND ".join(where)}
                ORDER BY updated_at DESC, id DESC
                """
            ),
            params,
        )
    )
    scoped_rows = _scope_leave_rows(rows, context)
    return {"success": True, "data": [_serialize_row(row) for row in scoped_rows]}


def get_leave_application(
    db: Session,
    user: LocalAuthUser,
    *,
    entity_id: int | None,
    record_id: int,
) -> dict[str, Any]:
    normalized_entity_id, context = _leave_actor(db, user, entity_id)
    row = _load_leave_row(db, normalized_entity_id, record_id)
    scoped_rows = _scope_leave_rows([row], context) if row else []
    scoped_row = scoped_rows[0] if scoped_rows else None
    if not scoped_row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Leave Application record not found.")
    return {"success": True, "data": _serialize_row(scoped_row)}


def save_leave_application(
    db: Session,
    user: LocalAuthUser,
    *,
    payload: dict[str, Any],
    record_id: int | None = None,
) -> dict[str, Any]:
    entity_id, context = _leave_actor(db, user, _parse_positive_int(payload.get("entity_id")))
    _assert_entity_exists(db, entity_id)
    user_id = _parse_positive_int(getattr(user, "id", None))
    current = _load_leave_row(db, entity_id, record_id) if record_id else None
    if record_id and not current:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Leave Application record not found.")
    if current and not _scope_leave_rows([current], context):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Leave Application record not found.")
    if current and _normalize_token(current.get("status")) in {"approved", "rejected", "cancelled"}:
        _raise_validation({"status": "Approved, rejected, and cancelled leave applications cannot be modified."})

    status_value = _normalize_token((current or {}).get("status")) if record_id else "pending"
    if not status_value:
        status_value = "pending"
    prepared_payload = _prepare_leave_payload_for_save(
        db,
        entity_id=entity_id,
        context=context,
        raw_payload=payload,
        status_value=status_value,
        existing_payload=_json_dict((current or {}).get("payload")),
        record_id=record_id,
    )
    if record_id:
        row = _update_leave_application(db, entity_id, record_id, prepared_payload, status_value, user_id)
        message = "Leave Application updated successfully."
    else:
        row = _insert_leave_application(db, entity_id, prepared_payload, status_value, user_id)
        record_id = _parse_positive_int(row.get("id"))
        message = "Leave Application saved successfully."
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Leave Application record not found.")
    if status_value == "approved" and record_id:
        _sync_attendance_from_approved_leave(db, entity_id, record_id, prepared_payload, user_id)
    sync_leave_balances_for_application(db, entity_id=entity_id, application_row_or_payload={**prepared_payload, "id": record_id}, user_id=user_id)
    db.commit()
    return {"success": True, "data": _serialize_row(row), "message": message}


def update_leave_application_status(
    db: Session,
    user: LocalAuthUser,
    *,
    entity_id: int | None,
    record_id: int,
    status_value: str | None,
    remarks: str | None = None,
) -> dict[str, Any]:
    normalized_entity_id, context = _leave_actor(db, user, entity_id)
    current = _load_leave_row(db, normalized_entity_id, record_id)
    if not current:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Leave Application record not found.")
    actor_can_see = bool(_scope_leave_rows([current], context))
    normalized_status = _normalize_token(status_value)
    self_cancel_pending = actor_can_see and normalized_status == "cancelled" and _normalize_token(current.get("status")) == "pending"
    if not self_cancel_pending:
        if not context.get("can_select_employee") or not _role_allows_leave_approval(context):
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=LEAVE_STATUS_UPDATE_FORBIDDEN_MESSAGE)
        if normalized_status in {"approved", "rejected", "send_back"} and _operation_row_matches_employee(current, _employee_from_context(context)):
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="You cannot approve or reject your own leave application.")
        if not _role_sees_all_leave_applications(context) and not _leave_row_matches_assigned_approver(current, context):
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only the selected Reporting To approver can update this leave application.")
    if not actor_can_see:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Leave Application record not found.")
    if normalized_status not in LEAVE_ALLOWED_STATUSES:
        _raise_validation({"status": "Select a valid status."})

    payload = {**_json_dict(current.get("payload")), "status": normalized_status}
    if _nullable_string(remarks):
        payload["approver_remarks"] = str(remarks)
    rows = _rows(
        db.execute(
            text(
                """
                UPDATE payroll_leave_applications
                SET status = :status,
                    payload = CAST(:payload AS jsonb),
                    updated_by = :user_id,
                    updated_at = NOW()
                WHERE id = :record_id
                  AND entity_id = :entity_id
                  AND deleted_at IS NULL
                RETURNING *
                """
            ),
            {
                "status": normalized_status,
                "payload": json.dumps(payload),
                "user_id": _parse_positive_int(getattr(user, "id", None)),
                "record_id": record_id,
                "entity_id": normalized_entity_id,
            },
        )
    )
    if not rows:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Leave Application record not found.")
    if normalized_status == "approved":
        _sync_attendance_from_approved_leave(db, normalized_entity_id, record_id, payload, _parse_positive_int(getattr(user, "id", None)))
    sync_leave_balances_for_application(
        db,
        entity_id=normalized_entity_id,
        application_row_or_payload={**payload, "id": record_id},
        user_id=_parse_positive_int(getattr(user, "id", None)),
    )
    db.commit()
    return {"success": True, "data": _serialize_row(rows[0]), "message": "Leave Application status updated successfully."}


def delete_leave_application(
    db: Session,
    user: LocalAuthUser,
    *,
    entity_id: int | None,
    record_id: int,
) -> dict[str, Any]:
    normalized_entity_id, context = _leave_actor(db, user, entity_id)
    current = _load_leave_row(db, normalized_entity_id, record_id)
    if not current or not _scope_leave_rows([current], context):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Leave Application record not found.")
    rows = _rows(
        db.execute(
            text(
                """
                UPDATE payroll_leave_applications
                SET deleted_at = NOW(),
                    updated_by = :user_id,
                    updated_at = NOW()
                WHERE id = :record_id
                  AND entity_id = :entity_id
                  AND deleted_at IS NULL
                RETURNING *
                """
            ),
            {
                "record_id": record_id,
                "entity_id": normalized_entity_id,
                "user_id": _parse_positive_int(getattr(user, "id", None)),
            },
        )
    )
    if not rows:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Leave Application record not found.")
    sync_leave_balances_for_application(
        db,
        entity_id=normalized_entity_id,
        application_row_or_payload=current,
        user_id=_parse_positive_int(getattr(user, "id", None)),
    )
    db.commit()
    return {"success": True, "data": _serialize_row(rows[0]), "message": "Leave Application deleted successfully."}

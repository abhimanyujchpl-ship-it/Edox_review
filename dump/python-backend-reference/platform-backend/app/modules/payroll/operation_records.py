from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
import json
import re
from typing import Any

from fastapi import HTTPException, status
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.core.security import LocalAuthUser
from app.modules.payroll.access import require_payroll_access_context


YYYY_MM_DD_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
YYYY_MM_RE = re.compile(r"^\d{4}-(0[1-9]|1[0-2])$")
INDIA_TIMEZONE = timezone(timedelta(hours=5, minutes=30))
SELF_CHECK_UNAUTHORIZED_MESSAGE = "You do not have permission to perform this payroll action."


@dataclass(frozen=True)
class OperationDefinition:
    route: str
    table_name: str
    label: str
    default_status: str
    allowed_statuses: tuple[str, ...] = ()
    required_fields: tuple[str, ...] = ()
    employee_required: bool = False
    payroll_month_required: bool = False
    operation_date_field: str | None = None
    operation_key_field: str | None = None


ATTENDANCE_OPERATION_DEFINITIONS: dict[str, OperationDefinition] = {
    "attendance": OperationDefinition(
        route="attendance",
        table_name="payroll_attendance_records",
        label="Attendance",
        default_status="present",
        allowed_statuses=("present", "absent", "half_day", "leave", "weekly_off", "holiday", "lop", "late", "missed_punch", "wfh"),
        required_fields=("payroll_month", "employee_name", "attendance_date", "status"),
        employee_required=True,
        payroll_month_required=True,
        operation_date_field="attendance_date",
        operation_key_field="attendance_key",
    ),
    "daily": OperationDefinition(
        route="daily",
        table_name="payroll_attendance_records",
        label="Daily Attendance",
        default_status="present",
        allowed_statuses=("present", "absent", "half_day", "leave", "weekly_off", "holiday", "lop", "late", "missed_punch", "wfh"),
        required_fields=("employee_name", "attendance_date", "status"),
        employee_required=True,
        operation_date_field="attendance_date",
        operation_key_field="daily_attendance_key",
    ),
    "checkins": OperationDefinition(
        route="checkins",
        table_name="payroll_attendance_records",
        label="Checkin",
        default_status="checked_in",
        allowed_statuses=("checked_in", "checked_out", "pending", "cancelled"),
        required_fields=("employee_name", "action_type", "check_date", "check_time"),
        employee_required=True,
        operation_date_field="check_date",
        operation_key_field="checkin_key",
    ),
    "reprocess": OperationDefinition(
        route="reprocess",
        table_name="payroll_approval_requests",
        label="Attendance Re-process",
        default_status="draft",
        allowed_statuses=("draft", "processed", "locked", "cancelled"),
        required_fields=("from_date", "to_date"),
        operation_key_field="reprocess_code",
    ),
    "advanced-shifts": OperationDefinition(
        route="advanced-shifts",
        table_name="payroll_approval_requests",
        label="Advanced Shift Management",
        default_status="pending",
        allowed_statuses=("draft", "pending", "approved", "rejected", "send_back", "cancelled"),
        required_fields=("employee_name", "request_type", "effective_from", "status"),
        employee_required=True,
        operation_key_field="shift_request_code",
    ),
}

ATTENDANCE_OPERATION_ROUTES = tuple(ATTENDANCE_OPERATION_DEFINITIONS)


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


def _parse_non_negative_int(raw: Any, fallback: int = 0) -> int:
    if raw is None or raw == "":
        return fallback
    try:
        value = int(str(raw).strip())
    except (TypeError, ValueError):
        return fallback
    return value if value >= 0 else fallback


def _nullable_string(value: Any) -> str | None:
    if value is None:
        return None
    text_value = str(value).strip()
    return text_value or None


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


def _date_text(value: Any) -> str | None:
    if value is None or value == "":
        return None
    if isinstance(value, datetime):
        return value.date().isoformat()
    if isinstance(value, date):
        return value.isoformat()
    raw = str(value).strip()
    if not raw:
        return None
    if YYYY_MM_DD_RE.match(raw[:10]):
        return raw[:10]
    try:
        return datetime.fromisoformat(raw.replace("Z", "+00:00")).date().isoformat()
    except ValueError:
        return raw[:10]


def _normalize_token(raw: Any) -> str:
    return str(raw or "").strip().lower()


def _normalize_upper(raw: Any) -> str:
    return str(raw or "").strip().upper()


def _has_value(value: Any) -> bool:
    if value is None:
        return False
    if isinstance(value, list):
        return bool(value)
    if isinstance(value, str):
        return bool(value.strip())
    return True


def _field_label(field_name: str) -> str:
    return " ".join(part.capitalize() for part in str(field_name).split("_"))


def _is_date_field_name(field_name: str) -> bool:
    lower_field = field_name.lower()
    return (
        lower_field == "date"
        or lower_field.endswith("_date")
        or lower_field.startswith("date_of_")
        or lower_field in {"effective_from", "effective_to", "from_date", "to_date"}
    )


def _normalize_decimal(value: Any) -> float | None:
    if value is None or value == "" or isinstance(value, bool):
        return None
    try:
        parsed = float(str(value).strip())
    except (TypeError, ValueError):
        return None
    return parsed if parsed == parsed and parsed not in {float("inf"), float("-inf")} else None


def _serialize_row(row: dict[str, Any] | None) -> dict[str, Any] | None:
    if not row:
        return None
    payload = _json_dict(row.get("payload"))
    data = dict(row)
    data["amount"] = None if data.get("amount") is None else float(data.get("amount"))
    data["payload"] = payload
    data["created_at"] = _iso_datetime(data.get("created_at"))
    data["updated_at"] = _iso_datetime(data.get("updated_at"))
    data["deleted_at"] = _iso_datetime(data.get("deleted_at"))

    for field_name in ("attendance_date", "check_date", "operation_date"):
        if data.get(field_name) is not None:
            data[field_name] = _date_text(data.get(field_name))

    for key, value in payload.items():
        if data.get(key) is None and key in {
            "attendance_date",
            "check_date",
            "check_in_time",
            "check_out_time",
            "in_time",
            "out_time",
            "work_hours",
            "ot_hours",
            "late_by",
            "early_exit",
            "department",
            "shift",
            "location_name",
            "activity_status",
            "final_attendance_status",
            "final_status",
        }:
            data[key] = value

    return data


def _assert_entity_exists(db: Session, entity_id: int) -> None:
    exists = _rows(
        db.execute(
            text("SELECT 1 FROM companies WHERE id = :entity_id LIMIT 1"),
            {"entity_id": entity_id},
        )
    )
    if not exists:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Selected entity does not exist.")


def _raise_validation(errors: dict[str, str]) -> None:
    if errors:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail={"message": "Please fix the validation errors.", "errors": errors},
        )


def _require_payroll_admin(db: Session, user: LocalAuthUser, entity_id: int | None) -> int:
    normalized_entity_id, context = require_payroll_access_context(db, user, entity_id)
    if context.get("role_category") != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have permission to access this payroll resource.",
        )
    return normalized_entity_id


def _require_self_check_context(db: Session, user: LocalAuthUser, entity_id: int | None) -> tuple[int, dict[str, Any], dict[str, Any]]:
    normalized_entity_id, context = require_payroll_access_context(db, user, entity_id)
    employee = _self_check_employee(context)
    if not employee:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=SELF_CHECK_UNAUTHORIZED_MESSAGE)
    return normalized_entity_id, context, employee


def _self_check_employee(context: dict[str, Any]) -> dict[str, Any] | None:
    employee = context.get("employee") or {}
    employee_id = _parse_positive_int(employee.get("id"))
    employee_code = _normalize_upper(employee.get("employeeCode"))
    employee_name = _nullable_string(employee.get("employeeName"))
    if not employee_id and not employee_code and not employee_name:
        return None
    return {
        "id": employee_id,
        "employeeCode": employee_code or None,
        "employeeName": employee_name,
        "departmentId": _parse_positive_int(employee.get("departmentId")),
        "designationId": _parse_positive_int(employee.get("designationId")),
        "department": _nullable_string(employee.get("department")),
        "designation": _nullable_string(employee.get("designation")),
    }


def _india_datetime_parts() -> tuple[str, str, str]:
    now = datetime.now(INDIA_TIMEZONE)
    return now.date().isoformat(), now.strftime("%Y-%m"), now.strftime("%I:%M:%S %p")


def _self_request_payload(payload: dict[str, Any]) -> dict[str, Any]:
    return {
        "location": _nullable_string(payload.get("location")),
        "location_address": _nullable_string(payload.get("location_address")),
        "latitude": _normalize_decimal(payload.get("latitude")),
        "longitude": _normalize_decimal(payload.get("longitude")),
        "remark": _nullable_string(payload.get("remark")),
    }


def _self_check_operation_key(employee: dict[str, Any], attendance_date: str) -> str:
    employee_key = employee.get("employeeCode") or employee.get("id") or employee.get("employeeName") or "EMPLOYEE"
    return f"SELF-CHECKIN-{employee_key}-{attendance_date}"


def _self_check_payload(
    *,
    employee: dict[str, Any],
    attendance_date: str,
    payroll_month: str,
    time_value: str,
    status_value: str,
    location: str | None,
    location_address: str | None,
    latitude: float | None,
    longitude: float | None,
    remark: str | None,
    existing_payload: dict[str, Any] | None = None,
) -> dict[str, Any]:
    current_status = "Checked Out" if status_value == "checked_out" else "Checked In"
    payload = dict(existing_payload or {})
    payload.update(
        {
            "source": "self_checkin",
            "employee_id": employee.get("id"),
            "employee_code": employee.get("employeeCode"),
            "employee_name": employee.get("employeeName"),
            "department_id": employee.get("departmentId"),
            "designation_id": employee.get("designationId"),
            "department": employee.get("department"),
            "designation": employee.get("designation"),
            "payroll_month": payroll_month,
            "attendance_date": attendance_date,
            "check_date": attendance_date,
            "check_time": time_value,
            "action_type": "check_out" if status_value == "checked_out" else "check_in",
            "current_status": current_status,
            "status": status_value,
            "location_placeholder": location,
            "location_address": location_address,
            "latitude": latitude,
            "longitude": longitude,
            "remarks": remark,
        }
    )
    return payload


def _find_today_self_check_row(
    db: Session,
    *,
    entity_id: int,
    employee: dict[str, Any],
    attendance_date: str,
) -> dict[str, Any] | None:
    params: dict[str, Any] = {"entity_id": entity_id, "attendance_date": attendance_date}
    identity_clauses: list[str] = []
    if employee.get("id"):
        params["employee_id"] = employee["id"]
        identity_clauses.append("employee_id = :employee_id")
    if employee.get("employeeCode"):
        params["employee_code"] = employee["employeeCode"]
        identity_clauses.append("upper(coalesce(employee_code, payload->>'employee_code', '')) = upper(:employee_code)")
    if employee.get("employeeName"):
        params["employee_name"] = employee["employeeName"]
        identity_clauses.append("lower(coalesce(employee_name, payload->>'employee_name', '')) = lower(:employee_name)")
    if not identity_clauses:
        return None

    rows = _rows(
        db.execute(
            text(
                f"""
                SELECT *
                FROM payroll_attendance_records
                WHERE entity_id = :entity_id
                  AND operation_date = :attendance_date
                  AND deleted_at IS NULL
                  AND payload->>'source' = 'self_checkin'
                  AND ({" OR ".join(identity_clauses)})
                ORDER BY updated_at DESC, id DESC
                LIMIT 1
                """
            ),
            params,
        )
    )
    return rows[0] if rows else None


def _self_check_is_checked_out(row: dict[str, Any]) -> bool:
    payload = _json_dict(row.get("payload"))
    current_status = _normalize_token(payload.get("current_status"))
    return (
        _normalize_token(row.get("status")) == "checked_out"
        or _has_value(payload.get("check_out_time"))
        or current_status in {"checked_out", "checked out"}
    )


def _employee_value_matches(row_value: Any, employee_value: Any, *, upper: bool = False) -> bool:
    if row_value is None or employee_value is None:
        return False
    left = str(row_value).strip()
    right = str(employee_value).strip()
    if not left or not right:
        return False
    if upper:
        return left.upper() == right.upper()
    return left.lower() == right.lower()


def _row_matches_employee(row: dict[str, Any], employee: dict[str, Any] | None) -> bool:
    if not employee:
        return False
    payload = _json_dict(row.get("payload"))
    employee_id = str(employee.get("id") or "").strip()
    if employee_id and str(row.get("employee_id") or payload.get("employee_id") or "").strip() == employee_id:
        return True
    if _employee_value_matches(row.get("employee_code") or payload.get("employee_code"), employee.get("employeeCode"), upper=True):
        return True
    return _employee_value_matches(
        row.get("employee_name") or payload.get("employee_name") or payload.get("display_name"),
        employee.get("employeeName"),
    )


def _scope_rows(rows: list[dict[str, Any]], context: dict[str, Any]) -> list[dict[str, Any]]:
    if context.get("role_category") == "admin":
        return rows
    employee = context.get("employee")
    if not employee:
        return []
    return [row for row in rows if _row_matches_employee(row, employee)]


def _attendance_date_expression() -> str:
    return """
        COALESCE(
          to_char(attendance_date, 'YYYY-MM-DD'),
          NULLIF(payload->>'attendance_date', ''),
          NULLIF(payload->>'check_date', ''),
          to_char(operation_date, 'YYYY-MM-DD')
        )
    """


def _is_attendance_record_definition(definition: OperationDefinition) -> bool:
    return definition.table_name == "payroll_attendance_records"


def _attendance_record_status(row: dict[str, Any]) -> str:
    payload = _json_dict(row.get("payload"))
    return _normalize_token(
        row.get("final_attendance_status")
        or row.get("attendance_status")
        or row.get("status")
        or payload.get("final_attendance_status")
        or payload.get("attendance_status")
        or payload.get("final_status")
        or payload.get("status")
    )


def _duration_to_minutes(raw: Any) -> int:
    if raw is None or raw == "":
        return 0
    if isinstance(raw, (int, float)):
        value = float(raw)
        return max(0, round(value if value > 24 else value * 60))
    text_value = str(raw).strip()
    if not text_value or text_value == "-":
        return 0
    hhmm = re.match(r"^(\d{1,3}):(\d{2})$", text_value)
    if hhmm:
        return int(hhmm.group(1)) * 60 + int(hhmm.group(2))
    numeric = None
    try:
        numeric = float(text_value)
    except ValueError:
        pass
    if numeric is not None:
        return max(0, round(numeric if numeric > 24 else numeric * 60))
    return 0


def _safe_int(raw: Any) -> int:
    if raw is None or raw == "":
        return 0
    try:
        return int(float(str(raw).strip()))
    except (TypeError, ValueError):
        return 0


def _format_duration(minutes: int) -> str:
    safe = max(0, int(round(minutes or 0)))
    return f"{safe // 60:02d}:{safe % 60:02d}"


def _attendance_summary(db: Session, entity_id: int, rows: list[dict[str, Any]], *, date_filter: str | None = None) -> dict[str, Any]:
    if date_filter:
        filtered_rows = []
        for row in rows:
            payload = _json_dict(row.get("payload"))
            row_date = _date_text(row.get("attendance_date") or row.get("check_date") or payload.get("attendance_date") or payload.get("check_date") or row.get("operation_date"))
            if row_date == date_filter:
                filtered_rows.append(row)
    else:
        filtered_rows = rows

    active_employee_rows = _rows(
        db.execute(
            text(
                """
                SELECT COUNT(*)::integer AS count
                FROM payroll_master_records
                WHERE entity_id = :entity_id
                  AND master_type = 'employee'
                  AND deleted_at IS NULL
                  AND is_active = TRUE
                """
            ),
            {"entity_id": entity_id},
        )
    )
    active_employees = int((active_employee_rows[0] if active_employee_rows else {}).get("count") or 0)
    present_like = {"present", "checked_in", "checked_out", "late", "wfh", "half_day"}
    present = sum(1 for row in filtered_rows if _attendance_record_status(row) in present_like)
    absent = sum(1 for row in filtered_rows if _attendance_record_status(row) == "absent")
    on_leave = sum(1 for row in filtered_rows if _attendance_record_status(row) in {"leave", "lop"})
    checked_in = sum(1 for row in filtered_rows if _attendance_record_status(row) == "checked_in")
    checked_out = sum(1 for row in filtered_rows if _attendance_record_status(row) == "checked_out")
    late_arrivals = sum(
        1
        for row in filtered_rows
        if _attendance_record_status(row) == "late"
        or bool(_json_dict(row.get("payload")).get("late_flag"))
        or _safe_int(row.get("late_by_minutes") or _json_dict(row.get("payload")).get("late_by_minutes")) > 0
    )
    early_exit = sum(
        1
        for row in filtered_rows
        if bool(_json_dict(row.get("payload")).get("early_exit_flag"))
        or _safe_int(row.get("early_exit_minutes") or _json_dict(row.get("payload")).get("early_exit_minutes")) > 0
    )
    total_work_minutes = sum(_duration_to_minutes(row.get("work_hours") or _json_dict(row.get("payload")).get("work_hours")) for row in filtered_rows)
    total_ot_minutes = sum(_duration_to_minutes(row.get("ot_hours") or _json_dict(row.get("payload")).get("ot_hours")) for row in filtered_rows)
    denominator = len(filtered_rows) or active_employees
    return {
        "date": date_filter,
        "present_today": present,
        "absent_today": absent,
        "on_leave": on_leave,
        "checked_in": checked_in,
        "checked_out": checked_out,
        "late_arrivals": late_arrivals,
        "early_exit": early_exit,
        "total_work_minutes": total_work_minutes,
        "total_work_hours": _format_duration(total_work_minutes),
        "total_ot_minutes": total_ot_minutes,
        "total_ot_hours": _format_duration(total_ot_minutes),
        "active_employees": active_employees,
        "attendance_percentage": round((present / denominator) * 100) if denominator else 0,
    }


def _definition(route: str) -> OperationDefinition:
    definition = ATTENDANCE_OPERATION_DEFINITIONS.get(route)
    if not definition:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Payroll attendance operation route not found.")
    return definition


def _approval_operation_definition(route: str) -> OperationDefinition:
    definition = _definition(route)
    if definition.table_name != "payroll_approval_requests":
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Payroll attendance approval operation route not found.")
    return definition


def _attendance_record_definition(route: str) -> OperationDefinition:
    definition = _definition(route)
    if not _is_attendance_record_definition(definition):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Payroll attendance record operation route not found.")
    return definition


def list_attendance_operation_records(
    db: Session,
    user: LocalAuthUser,
    *,
    operation_route: str,
    entity_id: int | None,
    month: str | None = None,
    date_value: str | None = None,
    status_value: str | None = None,
) -> dict[str, Any]:
    definition = _definition(operation_route)
    normalized_entity_id, context = require_payroll_access_context(db, user, entity_id)
    _assert_entity_exists(db, normalized_entity_id)

    params: dict[str, Any] = {"entity_id": normalized_entity_id}
    where = ["entity_id = :entity_id", "deleted_at IS NULL"]
    attendance_date_expression = _attendance_date_expression()

    if month:
        params["month"] = str(month)
        if _is_attendance_record_definition(definition):
            where.append(f"left({attendance_date_expression}, 7) = :month")
        else:
            where.append("payroll_month = :month")

    if date_value:
        params["date_value"] = str(date_value)
        if _is_attendance_record_definition(definition):
            where.append(f"{attendance_date_expression} = :date_value")
        else:
            where.append("operation_date = :date_value")

    if status_value and not _is_attendance_record_definition(definition):
        params["status_value"] = str(status_value).lower()
        where.append("lower(status) = :status_value")

    rows = _rows(
        db.execute(
            text(
                f"""
                SELECT *
                FROM {definition.table_name}
                WHERE {" AND ".join(where)}
                ORDER BY updated_at DESC, id DESC
                """
            ),
            params,
        )
    )
    scoped_rows = _scope_rows(rows, context)
    serialized_rows = [_serialize_row(row) for row in scoped_rows]
    serialized_rows = [row for row in serialized_rows if row is not None]

    if _is_attendance_record_definition(definition) and status_value:
        requested_status = str(status_value).lower()
        serialized_rows = [row for row in serialized_rows if _attendance_record_status(row) == requested_status]

    response: dict[str, Any] = {"success": True, "data": serialized_rows}
    if _is_attendance_record_definition(definition):
        response["summary"] = _attendance_summary(db, normalized_entity_id, serialized_rows, date_filter=date_value)
    return response


def get_attendance_operation_record(
    db: Session,
    user: LocalAuthUser,
    *,
    operation_route: str,
    entity_id: int | None,
    record_id: int,
) -> dict[str, Any]:
    definition = _definition(operation_route)
    normalized_entity_id, context = require_payroll_access_context(db, user, entity_id)
    rows = _rows(
        db.execute(
            text(
                f"""
                SELECT *
                FROM {definition.table_name}
                WHERE id = :record_id
                  AND entity_id = :entity_id
                  AND deleted_at IS NULL
                LIMIT 1
                """
            ),
            {"record_id": record_id, "entity_id": normalized_entity_id},
        )
    )
    scoped_rows = _scope_rows(rows, context)
    if not scoped_rows:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"{definition.label} record not found.")
    return {"success": True, "data": _serialize_row(scoped_rows[0])}


def _serialize_import_batch(row: dict[str, Any] | None) -> dict[str, Any] | None:
    if not row:
        return None
    data = dict(row)
    data["payload"] = _json_dict(data.get("payload"))
    data["created_at"] = _iso_datetime(data.get("created_at"))
    data["updated_at"] = _iso_datetime(data.get("updated_at"))
    data["deleted_at"] = _iso_datetime(data.get("deleted_at"))
    return data


def _import_batch_payload(raw_payload: dict[str, Any]) -> dict[str, Any]:
    payload = dict(raw_payload or {})
    payload.pop("entity_id", None)
    return payload


def _validate_import_batch_payload(payload: dict[str, Any]) -> None:
    errors: dict[str, str] = {}
    if not _nullable_string(payload.get("batch_name")):
        errors["batch_name"] = "Batch name is required."
    payroll_month = _nullable_string(payload.get("payroll_month"))
    if not payroll_month:
        errors["payroll_month"] = "Payroll month is required."
    elif not YYYY_MM_RE.match(payroll_month):
        errors["payroll_month"] = "Payroll month must be in YYYY-MM format."
    _raise_validation(errors)


def _sanitize_operation_payload(raw_payload: dict[str, Any]) -> dict[str, Any]:
    payload = dict(raw_payload or {})
    payload.pop("entity_id", None)
    payload.pop("save_mode", None)
    return payload


def _normalize_status(definition: OperationDefinition, raw_status: Any) -> str:
    return _normalize_token(raw_status) or definition.default_status or "draft"


def _resolve_employee_id(payload: dict[str, Any]) -> int | None:
    return _parse_positive_int(payload.get("employee_id"))


def _resolve_employee_code(payload: dict[str, Any]) -> str | None:
    return _normalize_upper(payload.get("employee_code") or payload.get("employeeCode")) or None


def _resolve_employee_name(payload: dict[str, Any]) -> str | None:
    return _nullable_string(payload.get("employee_name") or payload.get("employee") or payload.get("employee_display_name"))


def _resolve_payroll_month(payload: dict[str, Any]) -> str | None:
    return _nullable_string(payload.get("payroll_month") or payload.get("month") or payload.get("repayment_start_month"))


def _resolve_operation_date(definition: OperationDefinition, payload: dict[str, Any]) -> str | None:
    if definition.operation_date_field and payload.get(definition.operation_date_field):
        return _nullable_string(payload.get(definition.operation_date_field))
    return _nullable_string(
        payload.get("operation_date")
        or payload.get("date")
        or payload.get("from_date")
        or payload.get("claim_date")
        or payload.get("requested_date")
    )


def _resolve_operation_key(definition: OperationDefinition, payload: dict[str, Any]) -> str | None:
    if definition.operation_key_field:
        return _normalize_upper(payload.get(definition.operation_key_field)) or None
    return _normalize_upper(payload.get("operation_key") or payload.get("request_code") or payload.get("record_code")) or None


def _validate_operation_payload(definition: OperationDefinition, payload: dict[str, Any], status_value: str) -> None:
    errors: dict[str, str] = {}
    if definition.allowed_statuses and status_value not in definition.allowed_statuses:
        errors["status"] = "Select a valid status."

    for field_name in definition.required_fields:
        if not _has_value(payload.get(field_name)):
            errors[field_name] = f"{_field_label(field_name)} is required."

    if definition.employee_required and not _resolve_employee_id(payload) and not _resolve_employee_code(payload) and not _resolve_employee_name(payload):
        errors["employee_name"] = "Employee is required."

    payroll_month = _resolve_payroll_month(payload)
    if definition.payroll_month_required and not payroll_month:
        errors["payroll_month"] = "Payroll month is required."
    if payroll_month and not YYYY_MM_RE.match(payroll_month):
        errors["payroll_month"] = "Payroll month must be in YYYY-MM format."

    today = date.today().isoformat()
    for field_name, raw_value in payload.items():
        if not _has_value(raw_value):
            continue
        value = str(raw_value).strip()
        lower_field = field_name.lower()
        if _is_date_field_name(lower_field):
            if not YYYY_MM_DD_RE.match(value):
                errors[field_name] = "Enter a valid date."
            elif value > today:
                errors[field_name] = "Future dates are not allowed."
        if "month" in lower_field and not YYYY_MM_RE.match(value):
            errors[field_name] = "Enter a valid month in YYYY-MM format."
        if any(token in lower_field for token in ("amount", "days", "hours", "installments", "emi")):
            numeric = _normalize_decimal(value)
            if numeric is None or numeric < 0:
                errors[field_name] = "Enter a valid non-negative number."

    from_date = payload.get("from_date") or payload.get("effective_from")
    to_date = payload.get("to_date") or payload.get("effective_to")
    if from_date and to_date and str(to_date) < str(from_date):
        errors["to_date" if payload.get("to_date") else "effective_to"] = "End date cannot be before start date."

    _raise_validation(errors)


def _load_operation_row(db: Session, definition: OperationDefinition, entity_id: int, record_id: int) -> dict[str, Any] | None:
    rows = _rows(
        db.execute(
            text(
                f"""
                SELECT *
                FROM {definition.table_name}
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


def _attendance_operation_date(payload: dict[str, Any], row: dict[str, Any] | None = None) -> str | None:
    row = row or {}
    return _date_text(
        payload.get("attendance_date")
        or payload.get("check_date")
        or payload.get("date")
        or payload.get("operation_date")
        or row.get("attendance_date")
        or row.get("operation_date")
    )


def _find_duplicate_attendance_record(
    db: Session,
    entity_id: int,
    payload: dict[str, Any],
    *,
    exclude_record_id: int | None = None,
    row: dict[str, Any] | None = None,
) -> dict[str, Any] | None:
    attendance_date = _attendance_operation_date(payload, row)
    if not attendance_date:
        return None

    params: dict[str, Any] = {"entity_id": entity_id, "attendance_date": attendance_date}
    where = [
        "entity_id = :entity_id",
        "deleted_at IS NULL",
        f"{_attendance_date_expression()} = :attendance_date",
    ]
    identity_clauses: list[str] = []
    employee_id = _resolve_employee_id(payload) or _parse_positive_int((row or {}).get("employee_id"))
    employee_code = _resolve_employee_code(payload) or _normalize_upper((row or {}).get("employee_code")) or None
    employee_name = _resolve_employee_name(payload) or _nullable_string((row or {}).get("employee_name"))
    if employee_id:
        params["employee_id"] = employee_id
        identity_clauses.append("employee_id = :employee_id")
    if employee_code:
        params["employee_code"] = employee_code
        identity_clauses.append("upper(coalesce(employee_code, payload->>'employee_code', '')) = upper(:employee_code)")
    if employee_name:
        params["employee_name"] = employee_name
        identity_clauses.append("lower(coalesce(employee_name, payload->>'employee_name', payload->>'display_name', '')) = lower(:employee_name)")
    if not identity_clauses:
        return None
    where.append(f"({' OR '.join(identity_clauses)})")
    if exclude_record_id:
        params["exclude_record_id"] = exclude_record_id
        where.append("id <> :exclude_record_id")

    rows = _rows(
        db.execute(
            text(
                f"""
                SELECT *
                FROM payroll_attendance_records
                WHERE {" AND ".join(where)}
                ORDER BY updated_at DESC, id DESC
                LIMIT 1
                """
            ),
            params,
        )
    )
    return rows[0] if rows else None


def _duplicate_attendance_message(payload: dict[str, Any], row: dict[str, Any] | None = None) -> str:
    row = row or {}
    employee_name = _resolve_employee_name(payload) or _nullable_string(row.get("employee_name")) or _nullable_string(payload.get("display_name")) or "this employee"
    attendance_date = _attendance_operation_date(payload, row) or "this date"
    return f"Attendance already exists for {employee_name} on {attendance_date}. Please edit the existing row instead of creating a duplicate."


def _merge_manual_attendance_payload(definition: OperationDefinition, payload: dict[str, Any], duplicate: dict[str, Any]) -> dict[str, Any]:
    duplicate_payload = _json_dict(duplicate.get("payload"))
    merged = {**duplicate_payload, **payload, "source": payload.get("source") or "manual_attendance"}
    if definition.operation_key_field:
        existing_key = (
            _nullable_string(payload.get(definition.operation_key_field))
            or _nullable_string(duplicate_payload.get(definition.operation_key_field))
            or _nullable_string(duplicate.get("operation_key"))
        )
        if existing_key and not existing_key.upper().startswith("AUTO-ABSENT-"):
            merged[definition.operation_key_field] = existing_key
        else:
            merged.pop(definition.operation_key_field, None)
    if not merged.get("payroll_month"):
        merged["payroll_month"] = _nullable_string(duplicate.get("payroll_month") or duplicate_payload.get("payroll_month"))
    return merged


def _parse_time_to_minutes(value: Any) -> int | None:
    text_value = str(value or "").strip()
    if not text_value or text_value == "-":
        return None
    match = re.match(r"^(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)?$", text_value, re.IGNORECASE)
    if not match:
        return None
    hour = int(match.group(1))
    minute = int(match.group(2))
    meridiem = (match.group(3) or "").upper()
    if meridiem == "PM" and hour < 12:
        hour += 12
    if meridiem == "AM" and hour == 12:
        hour = 0
    if hour < 0 or hour > 23 or minute < 0 or minute > 59:
        return None
    return hour * 60 + minute


def _minutes_between(start_time: Any, end_time: Any) -> int | None:
    start = _parse_time_to_minutes(start_time)
    end = _parse_time_to_minutes(end_time)
    if start is None or end is None:
        return None
    return end - start if end >= start else end + 24 * 60 - start


def _format_nullable_duration(minutes: int | None) -> str | None:
    if minutes is None:
        return None
    return _format_duration(minutes)


def _attendance_column_patch(payload: dict[str, Any], status_value: str, row: dict[str, Any] | None = None) -> dict[str, Any]:
    row = row or {}
    attendance_date = _attendance_operation_date(payload, row)
    action_type = _normalize_token(payload.get("action_type"))
    check_in_time = _nullable_string(
        payload.get("check_in_time")
        or payload.get("in_time")
        or (payload.get("check_time") if action_type == "check_in" else None)
        or row.get("check_in_time")
    )
    check_out_time = _nullable_string(
        payload.get("check_out_time")
        or payload.get("out_time")
        or (payload.get("check_time") if action_type == "check_out" else None)
        or row.get("check_out_time")
    )
    computed_work_minutes = _minutes_between(check_in_time, check_out_time)
    work_minutes = computed_work_minutes
    if work_minutes is None:
        work_minutes = _duration_to_minutes(payload.get("work_minutes") or payload.get("work_hours") or payload.get("total_hours") or row.get("work_hours"))
    explicit_ot = _duration_to_minutes(payload.get("ot_minutes") or payload.get("ot_hours") or row.get("ot_hours"))
    ot_minutes = explicit_ot if explicit_ot > 0 else max((work_minutes or 0) - 9 * 60, 0)
    shift_start = _nullable_string(payload.get("shift_start_time")) or "09:00"
    shift_end = _nullable_string(payload.get("shift_end_time")) or "18:00"
    start_minutes = _parse_time_to_minutes(shift_start)
    end_minutes = _parse_time_to_minutes(shift_end)
    in_minutes = _parse_time_to_minutes(check_in_time)
    out_minutes = _parse_time_to_minutes(check_out_time)
    late_by_minutes = _safe_int(payload.get("late_by_minutes") or payload.get("late_by"))
    if not late_by_minutes and start_minutes is not None and in_minutes is not None and in_minutes > start_minutes:
        late_by_minutes = in_minutes - start_minutes
    early_exit_minutes = _safe_int(payload.get("early_exit_minutes") or payload.get("early_exit"))
    if not early_exit_minutes and end_minutes is not None and out_minutes is not None and out_minutes < end_minutes:
        early_exit_minutes = end_minutes - out_minutes
    activity_status = None
    if check_in_time and check_out_time:
        activity_status = "checked_out"
    elif check_in_time:
        activity_status = "checked_in"
    elif check_out_time:
        activity_status = "checked_out"
    elif status_value in {"checked_in", "checked_out"}:
        activity_status = status_value
    final_status = status_value
    if status_value in {"checked_in", "checked_out"}:
        final_status = activity_status or status_value
    return {
        "department_id": _parse_positive_int(payload.get("department_id") or row.get("department_id")),
        "shift_id": _parse_positive_int(payload.get("shift_id") or row.get("shift_id")),
        "attendance_date": attendance_date,
        "check_in_time": check_in_time,
        "check_out_time": check_out_time,
        "work_hours": _format_nullable_duration(work_minutes),
        "ot_hours": _format_duration(ot_minutes),
        "late_by_minutes": late_by_minutes,
        "early_exit_minutes": early_exit_minutes,
        "location_name": _nullable_string(payload.get("location_name") or payload.get("location_address") or payload.get("location_placeholder") or payload.get("location") or row.get("location_name")),
        "latitude": _normalize_decimal(payload.get("latitude") or row.get("latitude")),
        "longitude": _normalize_decimal(payload.get("longitude") or row.get("longitude")),
        "attendance_status": final_status,
        "activity_status": activity_status,
        "final_attendance_status": final_status,
    }


def _sync_attendance_record_columns(
    db: Session,
    *,
    entity_id: int,
    record_id: int,
    payload: dict[str, Any],
    status_value: str,
    row: dict[str, Any] | None = None,
) -> dict[str, Any]:
    patch = _attendance_column_patch(payload, status_value, row)
    db.execute(
        text(
            """
            UPDATE payroll_attendance_records
            SET department_id = :department_id,
                shift_id = :shift_id,
                attendance_date = :attendance_date,
                check_in_time = :check_in_time,
                check_out_time = :check_out_time,
                work_hours = :work_hours,
                ot_hours = :ot_hours,
                late_by_minutes = :late_by_minutes,
                early_exit_minutes = :early_exit_minutes,
                location_name = :location_name,
                latitude = :latitude,
                longitude = :longitude,
                attendance_status = :attendance_status,
                activity_status = :activity_status,
                final_attendance_status = :final_attendance_status,
                status = :attendance_status,
                updated_at = NOW()
            WHERE id = :record_id
              AND entity_id = :entity_id
            """
        ),
        {**patch, "record_id": record_id, "entity_id": entity_id},
    )
    return patch


def list_attendance_import_batches(
    db: Session,
    user: LocalAuthUser,
    *,
    entity_id: int | None,
    month: str | None = None,
    status_value: str | None = None,
) -> dict[str, Any]:
    normalized_entity_id, _context = require_payroll_access_context(db, user, entity_id)
    _assert_entity_exists(db, normalized_entity_id)
    params: dict[str, Any] = {"entity_id": normalized_entity_id}
    where = ["entity_id = :entity_id", "deleted_at IS NULL"]
    if month:
        params["month"] = str(month)
        where.append("payroll_month = :month")
    if status_value:
        params["status_value"] = str(status_value)
        where.append("status = :status_value")

    rows = _rows(
        db.execute(
            text(
                f"""
                SELECT *
                FROM payroll_attendance_import_batches
                WHERE {" AND ".join(where)}
                ORDER BY updated_at DESC, id DESC
                """
            ),
            params,
        )
    )
    return {"success": True, "data": [_serialize_import_batch(row) for row in rows]}


def save_attendance_import_batch(
    db: Session,
    user: LocalAuthUser,
    *,
    payload: dict[str, Any],
    record_id: int | None = None,
) -> dict[str, Any]:
    entity_id = _require_payroll_admin(db, user, _parse_positive_int(payload.get("entity_id")))
    if record_id is None:
        _assert_entity_exists(db, entity_id)
    batch_payload = _import_batch_payload(payload)
    _validate_import_batch_payload(batch_payload)
    status_value = _nullable_string(batch_payload.get("status")) or "draft"
    batch_payload["status"] = status_value
    user_id = _parse_positive_int(getattr(user, "id", None))
    params = {
        "entity_id": entity_id,
        "batch_name": _nullable_string(batch_payload.get("batch_name")),
        "payroll_month": _nullable_string(batch_payload.get("payroll_month")),
        "upload_file_name": _nullable_string(batch_payload.get("upload_file_name")),
        "total_rows": _parse_non_negative_int(batch_payload.get("total_rows")),
        "valid_rows": _parse_non_negative_int(batch_payload.get("valid_rows")),
        "error_rows": _parse_non_negative_int(batch_payload.get("error_rows")),
        "status": status_value,
        "payload": json.dumps(batch_payload),
        "user_id": user_id,
    }

    if record_id is None:
        rows = _rows(
            db.execute(
                text(
                    """
                    INSERT INTO payroll_attendance_import_batches (
                      entity_id, batch_name, payroll_month, upload_file_name, total_rows, valid_rows, error_rows,
                      status, payload, created_by, updated_by
                    )
                    VALUES (
                      :entity_id, :batch_name, :payroll_month, :upload_file_name, :total_rows, :valid_rows, :error_rows,
                      :status, CAST(:payload AS jsonb), :user_id, :user_id
                    )
                    RETURNING *
                    """
                ),
                params,
            )
        )
        message = "Attendance import batch saved successfully."
    else:
        params["record_id"] = record_id
        rows = _rows(
            db.execute(
                text(
                    """
                    UPDATE payroll_attendance_import_batches
                    SET batch_name = :batch_name,
                        payroll_month = :payroll_month,
                        upload_file_name = :upload_file_name,
                        total_rows = :total_rows,
                        valid_rows = :valid_rows,
                        error_rows = :error_rows,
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
                params,
            )
        )
        message = "Attendance import batch updated successfully."

    if not rows:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Attendance import batch not found.")
    db.commit()
    return {"success": True, "data": _serialize_import_batch(rows[0]), "message": message}


def update_attendance_import_batch_status(
    db: Session,
    user: LocalAuthUser,
    *,
    entity_id: int | None,
    record_id: int,
    status_value: str | None,
) -> dict[str, Any]:
    normalized_entity_id = _require_payroll_admin(db, user, entity_id)
    normalized_status = _nullable_string(status_value) or "imported"
    rows = _rows(
        db.execute(
            text(
                """
                UPDATE payroll_attendance_import_batches
                SET status = :status,
                    payload = COALESCE(payload, '{}'::jsonb) || CAST(:status_payload AS jsonb),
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
                "status_payload": json.dumps({"status": normalized_status}),
                "user_id": _parse_positive_int(getattr(user, "id", None)),
                "record_id": record_id,
                "entity_id": normalized_entity_id,
            },
        )
    )
    if not rows:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Attendance import batch not found.")
    db.commit()
    return {
        "success": True,
        "data": _serialize_import_batch(rows[0]),
        "message": "Attendance import status updated successfully.",
    }


def save_attendance_approval_operation(
    db: Session,
    user: LocalAuthUser,
    *,
    operation_route: str,
    payload: dict[str, Any],
    record_id: int | None = None,
) -> dict[str, Any]:
    definition = _approval_operation_definition(operation_route)
    entity_id = _require_payroll_admin(db, user, _parse_positive_int(payload.get("entity_id")))
    _assert_entity_exists(db, entity_id)
    current = _load_operation_row(db, definition, entity_id, record_id) if record_id else None
    if record_id and not current:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"{definition.label} record not found.")

    operation_payload = _sanitize_operation_payload(payload)
    status_value = _normalize_status(definition, operation_payload.get("status") or (current or {}).get("status"))
    operation_payload["status"] = status_value
    _validate_operation_payload(definition, operation_payload, status_value)

    params = {
        "entity_id": entity_id,
        "employee_id": _resolve_employee_id(operation_payload),
        "employee_code": _resolve_employee_code(operation_payload),
        "employee_name": _resolve_employee_name(operation_payload),
        "operation_key": _resolve_operation_key(definition, operation_payload),
        "payroll_month": _resolve_payroll_month(operation_payload),
        "operation_date": _resolve_operation_date(definition, operation_payload),
        "amount": None,
        "status": status_value,
        "payload": json.dumps(operation_payload),
        "user_id": _parse_positive_int(getattr(user, "id", None)),
    }

    if record_id:
        params["record_id"] = record_id
        rows = _rows(
            db.execute(
                text(
                    f"""
                    UPDATE {definition.table_name}
                    SET employee_id = :employee_id,
                        employee_code = :employee_code,
                        employee_name = :employee_name,
                        operation_key = :operation_key,
                        payroll_month = :payroll_month,
                        operation_date = :operation_date,
                        amount = :amount,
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
                params,
            )
        )
        message = f"{definition.label} updated successfully."
    else:
        rows = _rows(
            db.execute(
                text(
                    f"""
                    INSERT INTO {definition.table_name} (
                      entity_id, employee_id, employee_code, employee_name, operation_key,
                      payroll_month, operation_date, amount, status, payload, created_by, updated_by
                    )
                    VALUES (
                      :entity_id, :employee_id, :employee_code, :employee_name, :operation_key,
                      :payroll_month, :operation_date, :amount, :status, CAST(:payload AS jsonb), :user_id, :user_id
                    )
                    RETURNING *
                    """
                ),
                params,
            )
        )
        message = f"{definition.label} saved successfully."

    if not rows:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"{definition.label} record not found.")
    db.commit()
    return {"success": True, "data": _serialize_row(rows[0]), "message": message}


def update_attendance_approval_operation_status(
    db: Session,
    user: LocalAuthUser,
    *,
    operation_route: str,
    entity_id: int | None,
    record_id: int,
    status_value: str | None,
    remarks: str | None = None,
) -> dict[str, Any]:
    definition = _approval_operation_definition(operation_route)
    normalized_entity_id = _require_payroll_admin(db, user, entity_id)
    current = _load_operation_row(db, definition, normalized_entity_id, record_id)
    if not current:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"{definition.label} record not found.")

    normalized_status = _normalize_status(definition, status_value)
    if definition.allowed_statuses and normalized_status not in definition.allowed_statuses:
        _raise_validation({"status": "Select a valid status."})
    payload = _json_dict(current.get("payload"))
    if _nullable_string(remarks):
        payload["approver_remarks"] = str(remarks)
    payload["status"] = normalized_status
    rows = _rows(
        db.execute(
            text(
                f"""
                UPDATE {definition.table_name}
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
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"{definition.label} record not found.")
    db.commit()
    return {"success": True, "data": _serialize_row(rows[0]), "message": f"{definition.label} status updated successfully."}


def delete_attendance_approval_operation(
    db: Session,
    user: LocalAuthUser,
    *,
    operation_route: str,
    entity_id: int | None,
    record_id: int,
) -> dict[str, Any]:
    definition = _approval_operation_definition(operation_route)
    normalized_entity_id = _require_payroll_admin(db, user, entity_id)
    rows = _rows(
        db.execute(
            text(
                f"""
                UPDATE {definition.table_name}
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
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"{definition.label} record not found.")
    db.commit()
    return {"success": True, "data": _serialize_row(rows[0]), "message": f"{definition.label} deleted successfully."}


def save_attendance_record_operation(
    db: Session,
    user: LocalAuthUser,
    *,
    operation_route: str,
    payload: dict[str, Any],
    record_id: int | None = None,
) -> dict[str, Any]:
    definition = _attendance_record_definition(operation_route)
    entity_id = _require_payroll_admin(db, user, _parse_positive_int(payload.get("entity_id")))
    _assert_entity_exists(db, entity_id)
    current = _load_operation_row(db, definition, entity_id, record_id) if record_id else None
    if record_id and not current:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"{definition.label} record not found.")

    operation_payload = _sanitize_operation_payload(payload)
    status_value = _normalize_status(definition, operation_payload.get("status") or (current or {}).get("status"))
    operation_payload["status"] = status_value
    _validate_operation_payload(definition, operation_payload, status_value)

    duplicate = _find_duplicate_attendance_record(
        db,
        entity_id,
        operation_payload,
        exclude_record_id=record_id,
        row=current,
    )
    if duplicate and record_id:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=_duplicate_attendance_message(operation_payload, current))
    target_record_id = record_id
    if duplicate and not record_id:
        target_record_id = _parse_positive_int(duplicate.get("id"))
        operation_payload = _merge_manual_attendance_payload(definition, operation_payload, duplicate)

    params = {
        "entity_id": entity_id,
        "employee_id": _resolve_employee_id(operation_payload),
        "employee_code": _resolve_employee_code(operation_payload),
        "employee_name": _resolve_employee_name(operation_payload),
        "operation_key": _resolve_operation_key(definition, operation_payload),
        "payroll_month": _resolve_payroll_month(operation_payload),
        "operation_date": _resolve_operation_date(definition, operation_payload),
        "amount": None,
        "status": status_value,
        "payload": json.dumps(operation_payload),
        "user_id": _parse_positive_int(getattr(user, "id", None)),
    }

    if target_record_id:
        params["record_id"] = target_record_id
        rows = _rows(
            db.execute(
                text(
                    """
                    UPDATE payroll_attendance_records
                    SET employee_id = :employee_id,
                        employee_code = :employee_code,
                        employee_name = :employee_name,
                        operation_key = :operation_key,
                        payroll_month = :payroll_month,
                        operation_date = :operation_date,
                        amount = :amount,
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
                params,
            )
        )
        message = f"{definition.label} updated successfully."
    else:
        rows = _rows(
            db.execute(
                text(
                    """
                    INSERT INTO payroll_attendance_records (
                      entity_id, employee_id, employee_code, employee_name, operation_key,
                      payroll_month, operation_date, amount, status, payload, created_by, updated_by
                    )
                    VALUES (
                      :entity_id, :employee_id, :employee_code, :employee_name, :operation_key,
                      :payroll_month, :operation_date, :amount, :status, CAST(:payload AS jsonb), :user_id, :user_id
                    )
                    RETURNING *
                    """
                ),
                params,
            )
        )
        message = f"{definition.label} saved successfully."

    if not rows:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"{definition.label} record not found.")
    saved_row = rows[0]
    synced_columns = _sync_attendance_record_columns(
        db,
        entity_id=entity_id,
        record_id=int(saved_row["id"]),
        payload=operation_payload,
        status_value=status_value,
        row=saved_row,
    )
    db.commit()
    return {"success": True, "data": _serialize_row({**saved_row, **synced_columns, "status": synced_columns.get("attendance_status") or status_value}), "message": message}


def update_attendance_record_operation_status(
    db: Session,
    user: LocalAuthUser,
    *,
    operation_route: str,
    entity_id: int | None,
    record_id: int,
    status_value: str | None,
    remarks: str | None = None,
) -> dict[str, Any]:
    definition = _attendance_record_definition(operation_route)
    normalized_entity_id = _require_payroll_admin(db, user, entity_id)
    current = _load_operation_row(db, definition, normalized_entity_id, record_id)
    if not current:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"{definition.label} record not found.")
    normalized_status = _normalize_status(definition, status_value)
    if definition.allowed_statuses and normalized_status not in definition.allowed_statuses:
        _raise_validation({"status": "Select a valid status."})

    payload = _json_dict(current.get("payload"))
    if _nullable_string(remarks):
        payload["approver_remarks"] = str(remarks)
    payload["status"] = normalized_status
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
                "status": normalized_status,
                "payload": json.dumps(payload),
                "user_id": _parse_positive_int(getattr(user, "id", None)),
                "record_id": record_id,
                "entity_id": normalized_entity_id,
            },
        )
    )
    if not rows:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"{definition.label} record not found.")
    saved_row = rows[0]
    synced_columns = _sync_attendance_record_columns(
        db,
        entity_id=normalized_entity_id,
        record_id=record_id,
        payload=payload,
        status_value=normalized_status,
        row=saved_row,
    )
    db.commit()
    return {
        "success": True,
        "data": _serialize_row({**saved_row, **synced_columns, "status": synced_columns.get("attendance_status") or normalized_status}),
        "message": f"{definition.label} status updated successfully.",
    }


def delete_attendance_record_operation(
    db: Session,
    user: LocalAuthUser,
    *,
    operation_route: str,
    entity_id: int | None,
    record_id: int,
) -> dict[str, Any]:
    definition = _attendance_record_definition(operation_route)
    normalized_entity_id = _require_payroll_admin(db, user, entity_id)
    rows = _rows(
        db.execute(
            text(
                """
                UPDATE payroll_attendance_records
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
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"{definition.label} record not found.")
    db.commit()
    return {"success": True, "data": _serialize_row(rows[0]), "message": f"{definition.label} deleted successfully."}


def save_self_check_in(db: Session, user: LocalAuthUser, *, payload: dict[str, Any]) -> dict[str, Any]:
    entity_id, _context, employee = _require_self_check_context(
        db,
        user,
        _parse_positive_int(payload.get("entity_id")),
    )
    _assert_entity_exists(db, entity_id)
    request_payload = _self_request_payload(payload)
    attendance_date, payroll_month, time_value = _india_datetime_parts()

    existing = _find_today_self_check_row(db, entity_id=entity_id, employee=employee, attendance_date=attendance_date)
    if existing:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Check-in already completed for today.")

    operation_key = _self_check_operation_key(employee, attendance_date)
    operation_payload = _self_check_payload(
        employee=employee,
        attendance_date=attendance_date,
        payroll_month=payroll_month,
        time_value=time_value,
        status_value="checked_in",
        location=request_payload["location"],
        location_address=request_payload["location_address"],
        latitude=request_payload["latitude"],
        longitude=request_payload["longitude"],
        remark=request_payload["remark"],
    )
    operation_payload.update(
        {
            "checkin_key": operation_key,
            "check_in_time": time_value,
            "check_in_location": request_payload["location"],
            "check_in_location_address": request_payload["location_address"],
            "check_in_latitude": request_payload["latitude"],
            "check_in_longitude": request_payload["longitude"],
            "check_in_remark": request_payload["remark"],
        }
    )

    duplicate = _find_duplicate_attendance_record(db, entity_id, operation_payload)
    if duplicate:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=_duplicate_attendance_message(operation_payload))

    params = {
        "entity_id": entity_id,
        "employee_id": employee.get("id"),
        "employee_code": employee.get("employeeCode"),
        "employee_name": employee.get("employeeName"),
        "operation_key": operation_key,
        "payroll_month": payroll_month,
        "operation_date": attendance_date,
        "status": "checked_in",
        "payload": json.dumps(operation_payload),
        "user_id": _parse_positive_int(getattr(user, "id", None)),
    }
    rows = _rows(
        db.execute(
            text(
                """
                INSERT INTO payroll_attendance_records (
                  entity_id, employee_id, employee_code, employee_name, operation_key,
                  payroll_month, operation_date, status, payload, created_by, updated_by
                )
                VALUES (
                  :entity_id, :employee_id, :employee_code, :employee_name, :operation_key,
                  :payroll_month, :operation_date, :status, CAST(:payload AS jsonb), :user_id, :user_id
                )
                RETURNING *
                """
            ),
            params,
        )
    )
    if not rows:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Check-in record not found.")
    saved_row = rows[0]
    synced_columns = _sync_attendance_record_columns(
        db,
        entity_id=entity_id,
        record_id=int(saved_row["id"]),
        payload=operation_payload,
        status_value="checked_in",
        row=saved_row,
    )
    db.commit()
    return {
        "success": True,
        "data": _serialize_row({**saved_row, **synced_columns, "status": synced_columns.get("attendance_status") or "checked_in"}),
        "message": "Check-in saved successfully.",
    }


def save_self_check_out(db: Session, user: LocalAuthUser, *, payload: dict[str, Any]) -> dict[str, Any]:
    entity_id, _context, employee = _require_self_check_context(
        db,
        user,
        _parse_positive_int(payload.get("entity_id")),
    )
    _assert_entity_exists(db, entity_id)
    request_payload = _self_request_payload(payload)
    attendance_date, payroll_month, time_value = _india_datetime_parts()

    existing = _find_today_self_check_row(db, entity_id=entity_id, employee=employee, attendance_date=attendance_date)
    if not existing:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Please check in first before check out.")
    if _self_check_is_checked_out(existing):
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Check-out already completed for today.")

    operation_payload = _self_check_payload(
        employee=employee,
        attendance_date=attendance_date,
        payroll_month=payroll_month,
        time_value=time_value,
        status_value="checked_out",
        location=request_payload["location"],
        location_address=request_payload["location_address"],
        latitude=request_payload["latitude"],
        longitude=request_payload["longitude"],
        remark=request_payload["remark"],
        existing_payload=_json_dict(existing.get("payload")),
    )
    operation_payload.update(
        {
            "check_out_time": time_value,
            "check_out_location": request_payload["location"],
            "check_out_location_address": request_payload["location_address"],
            "check_out_latitude": request_payload["latitude"],
            "check_out_longitude": request_payload["longitude"],
            "check_out_remark": request_payload["remark"],
        }
    )

    rows = _rows(
        db.execute(
            text(
                """
                UPDATE payroll_attendance_records
                SET status = 'checked_out',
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
                "payload": json.dumps(operation_payload),
                "user_id": _parse_positive_int(getattr(user, "id", None)),
                "record_id": _parse_positive_int(existing.get("id")),
                "entity_id": entity_id,
            },
        )
    )
    if not rows:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Check-out record not found.")
    saved_row = rows[0]
    synced_columns = _sync_attendance_record_columns(
        db,
        entity_id=entity_id,
        record_id=int(saved_row["id"]),
        payload=operation_payload,
        status_value="checked_out",
        row=saved_row,
    )
    db.commit()
    return {
        "success": True,
        "data": _serialize_row({**saved_row, **synced_columns, "status": synced_columns.get("attendance_status") or "checked_out"}),
        "message": "Check-out saved successfully.",
    }

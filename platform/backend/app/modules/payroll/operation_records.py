from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime
import json
import re
from typing import Any

from fastapi import HTTPException, status
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.core.security import LocalAuthUser
from app.modules.payroll.access import require_payroll_access_context


YYYY_MM_DD_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


@dataclass(frozen=True)
class OperationDefinition:
    route: str
    table_name: str
    label: str
    default_status: str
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
        employee_required=True,
        operation_date_field="attendance_date",
        operation_key_field="daily_attendance_key",
    ),
    "checkins": OperationDefinition(
        route="checkins",
        table_name="payroll_attendance_records",
        label="Checkin",
        default_status="checked_in",
        employee_required=True,
        operation_date_field="check_date",
        operation_key_field="checkin_key",
    ),
    "reprocess": OperationDefinition(
        route="reprocess",
        table_name="payroll_approval_requests",
        label="Attendance Re-process",
        default_status="draft",
        operation_key_field="reprocess_code",
    ),
    "advanced-shifts": OperationDefinition(
        route="advanced-shifts",
        table_name="payroll_approval_requests",
        label="Advanced Shift Management",
        default_status="pending",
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

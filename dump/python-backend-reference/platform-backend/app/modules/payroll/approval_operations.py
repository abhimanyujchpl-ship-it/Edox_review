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
from app.modules.payroll.operation_records import (
    _find_duplicate_attendance_record,
    _sync_attendance_record_columns,
)


INDIA_TIMEZONE = timezone(timedelta(hours=5, minutes=30))
YYYY_MM_DD_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
YYYY_MM_RE = re.compile(r"^\d{4}-(0[1-9]|1[0-2])$")
PAYROLL_APPROVAL_FORBIDDEN_MESSAGE = "You do not have permission to access this payroll approval resource."
MISSING_EMPLOYEE_MAPPING_MESSAGE = "No employee record is mapped to this user. Please contact Payroll Admin."


@dataclass(frozen=True)
class ApprovalDefinition:
    route: str
    table_name: str
    label: str
    default_status: str
    allowed_statuses: tuple[str, ...]
    required_fields: tuple[str, ...]
    amount_field: str | None = None
    operation_date_field: str | None = None
    operation_key_field: str | None = None
    payroll_month_required: bool = False


APPROVAL_STATUSES = ("draft", "pending", "approved", "rejected", "send_back", "cancelled")
APPROVAL_OPERATION_DEFINITIONS: dict[str, ApprovalDefinition] = {
    "vouchers": ApprovalDefinition(
        route="vouchers",
        table_name="payroll_vouchers",
        label="Voucher",
        default_status="pending",
        allowed_statuses=APPROVAL_STATUSES,
        amount_field="amount",
        operation_key_field="voucher_code",
        required_fields=("employee_name", "voucher_type", "head", "amount", "payroll_month", "status"),
        payroll_month_required=True,
    ),
    "reimbursements": ApprovalDefinition(
        route="reimbursements",
        table_name="payroll_reimbursements",
        label="Reimbursement",
        default_status="pending",
        allowed_statuses=(*APPROVAL_STATUSES, "ready_for_payout"),
        amount_field="amount",
        operation_date_field="claim_date",
        operation_key_field="claim_code",
        required_fields=("employee_name", "expense_type", "claim_date", "amount", "status"),
    ),
    "missed-punch": ApprovalDefinition(
        route="missed-punch",
        table_name="payroll_missed_punch_requests",
        label="Missed Punch",
        default_status="pending",
        allowed_statuses=APPROVAL_STATUSES,
        operation_date_field="punch_date",
        operation_key_field="missed_punch_code",
        required_fields=("employee_name", "punch_date", "reason", "status"),
    ),
    "comp-off-request": ApprovalDefinition(
        route="comp-off-request",
        table_name="payroll_comp_off_requests",
        label="Comp-off Request",
        default_status="pending",
        allowed_statuses=APPROVAL_STATUSES,
        operation_date_field="worked_date",
        operation_key_field="comp_off_code",
        required_fields=("employee_name", "worked_date", "requested_comp_off_date", "reason", "status"),
    ),
    "wfh-approval": ApprovalDefinition(
        route="wfh-approval",
        table_name="payroll_wfh_requests",
        label="WFH Approval",
        default_status="pending",
        allowed_statuses=APPROVAL_STATUSES,
        operation_date_field="from_date",
        operation_key_field="wfh_request_code",
        required_fields=("employee_name", "from_date", "to_date", "reason", "status"),
    ),
}
SELF_SERVICE_APPROVAL_ROUTES = ("reimbursements", "missed-punch", "comp-off-request", "wfh-approval")
NATIVE_APPROVAL_ROUTES = tuple(APPROVAL_OPERATION_DEFINITIONS)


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


def _normalize_token(raw: Any) -> str:
    return str(raw or "").strip().lower()


def _nullable_string(raw: Any, *, upper: bool = False) -> str | None:
    if raw is None:
        return None
    value = str(raw).strip()
    if not value:
        return None
    return value.upper() if upper else value


def _parse_number(raw: Any) -> float | None:
    if raw is None or raw == "" or isinstance(raw, bool):
        return None
    try:
        value = float(str(raw).strip())
    except (TypeError, ValueError):
        return None
    return value if value == value and value not in {float("inf"), float("-inf")} else None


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


def _serialize_row(row: dict[str, Any] | None) -> dict[str, Any] | None:
    if not row:
        return None
    data = dict(row)
    data["amount"] = None if data.get("amount") is None else float(data.get("amount"))
    data["payload"] = _normalize_missed_punch_payload(_json_dict(data.get("payload")))
    data["created_at"] = _iso_datetime(data.get("created_at"))
    data["updated_at"] = _iso_datetime(data.get("updated_at"))
    data["deleted_at"] = _iso_datetime(data.get("deleted_at"))
    return data


def _definition(operation_route: str) -> ApprovalDefinition:
    definition = APPROVAL_OPERATION_DEFINITIONS.get(operation_route)
    if not definition:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Approval route not found.")
    return definition


def _is_admin_context(context: dict[str, Any]) -> bool:
    return context.get("role_category") == "admin"


def _is_self_service_definition(definition: ApprovalDefinition) -> bool:
    return definition.route in SELF_SERVICE_APPROVAL_ROUTES


def _require_approval_access(definition: ApprovalDefinition, context: dict[str, Any]) -> None:
    if _is_self_service_definition(definition):
        return
    if not _is_admin_context(context):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=PAYROLL_APPROVAL_FORBIDDEN_MESSAGE)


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


def _row_matches_employee(row: dict[str, Any], employee: dict[str, Any] | None) -> bool:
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


def _scope_rows(rows: list[dict[str, Any]], context: dict[str, Any]) -> list[dict[str, Any]]:
    if _is_admin_context(context):
        return rows
    employee = _employee_from_context(context)
    return [row for row in rows if _row_matches_employee(row, employee)] if employee else []


def _apply_context_employee(payload: dict[str, Any], context: dict[str, Any]) -> None:
    if _is_admin_context(context):
        return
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
    payload["email"] = employee.get("workEmail") or context.get("email")
    payload["employee_email"] = employee.get("workEmail") or employee.get("personalEmail") or context.get("email")


def _sanitize_payload(raw_payload: dict[str, Any]) -> dict[str, Any]:
    blocked = {"id", "entity_id", "created_at", "updated_at", "deleted_at", "created_by", "updated_by"}
    return {key: value for key, value in dict(raw_payload or {}).items() if key not in blocked}


def _resolve_employee_id(payload: dict[str, Any]) -> int | None:
    return _parse_positive_int(payload.get("employee_id") or payload.get("employeeId"))


def _resolve_employee_code(payload: dict[str, Any]) -> str | None:
    return _nullable_string(payload.get("employee_code") or payload.get("employeeCode"), upper=True)


def _resolve_employee_name(payload: dict[str, Any]) -> str | None:
    return _nullable_string(payload.get("employee_name") or payload.get("employeeName") or payload.get("display_name"))


def _resolve_payroll_month(payload: dict[str, Any]) -> str | None:
    return _nullable_string(payload.get("payroll_month") or payload.get("month") or payload.get("repayment_start_month"))


def _resolve_operation_date(definition: ApprovalDefinition, payload: dict[str, Any]) -> str | None:
    if definition.operation_date_field and payload.get(definition.operation_date_field):
        return _nullable_string(payload.get(definition.operation_date_field))
    return _nullable_string(payload.get("operation_date") or payload.get("date") or payload.get("from_date") or payload.get("claim_date") or payload.get("requested_date"))


def _resolve_operation_key(definition: ApprovalDefinition, payload: dict[str, Any]) -> str | None:
    if definition.operation_key_field:
        return _nullable_string(payload.get(definition.operation_key_field), upper=True)
    return _nullable_string(payload.get("operation_key") or payload.get("request_code") or payload.get("record_code"), upper=True)


def _resolve_amount(definition: ApprovalDefinition, payload: dict[str, Any]) -> float | None:
    if definition.amount_field:
        return _parse_number(payload.get(definition.amount_field))
    return _parse_number(payload.get("amount") or payload.get("approved_amount") or payload.get("claim_amount"))


def _normalize_status(definition: ApprovalDefinition, raw: Any) -> str:
    return _normalize_token(raw) or definition.default_status


def _validate_payload(definition: ApprovalDefinition, payload: dict[str, Any], status_value: str) -> dict[str, str]:
    errors: dict[str, str] = {}
    if status_value not in definition.allowed_statuses:
        errors["status"] = "Select a valid status."
    for field in definition.required_fields:
        if not _has_value(payload.get(field)):
            errors[field] = f"{_field_label(field)} is required."
    if not _resolve_employee_id(payload) and not _resolve_employee_code(payload) and not _resolve_employee_name(payload):
        errors["employee_name"] = "Employee is required."
    payroll_month = _resolve_payroll_month(payload)
    if definition.payroll_month_required and not payroll_month:
        errors["payroll_month"] = "Payroll month is required."
    if payroll_month and not YYYY_MM_RE.match(payroll_month):
        errors["payroll_month"] = "Payroll month must be in YYYY-MM format."
    current_date = _current_india_date()
    for field, raw_value in payload.items():
        if not _has_value(raw_value):
            continue
        value = str(raw_value).strip()
        lower_field = field.lower()
        if _is_date_field_name(lower_field):
            if not YYYY_MM_DD_RE.match(value):
                errors[field] = "Enter a valid date."
            elif value > current_date:
                errors[field] = "Future dates are not allowed."
        if "month" in lower_field and not YYYY_MM_RE.match(value):
            errors[field] = "Enter a valid month in YYYY-MM format."
        if any(token in lower_field for token in ["amount", "days", "hours", "installments", "emi"]):
            numeric = _parse_number(value)
            if numeric is None or numeric < 0:
                errors[field] = "Enter a valid non-negative number."
    from_date = payload.get("from_date") or payload.get("effective_from")
    to_date = payload.get("to_date") or payload.get("effective_to")
    if from_date and to_date and str(to_date) < str(from_date):
        errors["to_date" if payload.get("to_date") else "effective_to"] = "End date cannot be before start date."
    amount = _resolve_amount(definition, payload)
    if definition.amount_field and (amount is None or amount <= 0):
        errors[definition.amount_field] = "Amount must be greater than zero."
    approved_amount = _parse_number(payload.get("approved_amount"))
    claim_amount = _parse_number(payload.get("amount") or payload.get("claim_amount"))
    if approved_amount is not None and claim_amount is not None and approved_amount > claim_amount:
        errors["approved_amount"] = "Approved amount cannot exceed claim amount."
    return errors


def _missed_punch_requested_times(payload: dict[str, Any]) -> tuple[str | None, str | None]:
    punch_type = _normalize_token(payload.get("punch_type"))
    requested_time = _nullable_string(payload.get("requested_time") or payload.get("punch_time"))
    requested_in_time = _nullable_string(
        payload.get("requested_in_time")
        or payload.get("requested_check_in_time")
        or payload.get("in_time")
        or payload.get("check_in_time")
        or (requested_time if punch_type == "check_in" else None)
    )
    requested_out_time = _nullable_string(
        payload.get("requested_out_time")
        or payload.get("requested_check_out_time")
        or payload.get("out_time")
        or payload.get("check_out_time")
        or (requested_time if punch_type in {"check_out", "both"} else None)
    )
    return requested_in_time, requested_out_time


def _normalize_missed_punch_payload(payload: dict[str, Any]) -> dict[str, Any]:
    normalized = dict(payload or {})
    requested_in_time, requested_out_time = _missed_punch_requested_times(normalized)
    if not _has_value(normalized.get("punch_type")):
        if requested_in_time and requested_out_time:
            normalized["punch_type"] = "both"
        elif requested_out_time:
            normalized["punch_type"] = "check_out"
        elif requested_in_time:
            normalized["punch_type"] = "check_in"
    if not _has_value(normalized.get("requested_in_time")) and requested_in_time:
        normalized["requested_in_time"] = requested_in_time
    if not _has_value(normalized.get("requested_out_time")) and requested_out_time:
        normalized["requested_out_time"] = requested_out_time
    return normalized


def _normalize_payload_for_definition(definition: ApprovalDefinition, payload: dict[str, Any]) -> dict[str, Any]:
    if definition.route == "missed-punch":
        return _normalize_missed_punch_payload(payload)
    return payload


def _is_decided_missed_punch(definition: ApprovalDefinition, row: dict[str, Any] | None) -> bool:
    if definition.route != "missed-punch" or not row:
        return False
    return _normalize_token(row.get("status") or _json_dict(row.get("payload")).get("status")) in {"approved", "rejected", "send_back", "cancelled"}


def _is_missed_punch_decision_status(definition: ApprovalDefinition, status_value: str) -> bool:
    return definition.route == "missed-punch" and status_value in {"approved", "rejected", "send_back"}


def _load_operation_row(db: Session, definition: ApprovalDefinition, entity_id: int, record_id: int) -> dict[str, Any] | None:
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


def _insert_operation(db: Session, definition: ApprovalDefinition, entity_id: int, payload: dict[str, Any], status_value: str, user_id: int | None) -> dict[str, Any]:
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
            {
                "entity_id": entity_id,
                "employee_id": _resolve_employee_id(payload),
                "employee_code": _resolve_employee_code(payload),
                "employee_name": _resolve_employee_name(payload),
                "operation_key": _resolve_operation_key(definition, payload),
                "payroll_month": _resolve_payroll_month(payload),
                "operation_date": _resolve_operation_date(definition, payload),
                "amount": _resolve_amount(definition, payload),
                "status": status_value,
                "payload": json.dumps(payload),
                "user_id": user_id,
            },
        )
    )
    return rows[0]


def _update_operation(db: Session, definition: ApprovalDefinition, entity_id: int, record_id: int, payload: dict[str, Any], status_value: str, user_id: int | None) -> dict[str, Any] | None:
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
            {
                "employee_id": _resolve_employee_id(payload),
                "employee_code": _resolve_employee_code(payload),
                "employee_name": _resolve_employee_name(payload),
                "operation_key": _resolve_operation_key(definition, payload),
                "payroll_month": _resolve_payroll_month(payload),
                "operation_date": _resolve_operation_date(definition, payload),
                "amount": _resolve_amount(definition, payload),
                "status": status_value,
                "payload": json.dumps(payload),
                "user_id": user_id,
                "record_id": record_id,
                "entity_id": entity_id,
            },
        )
    )
    return rows[0] if rows else None


def _approved_missed_punch_attendance_payload(existing_payload: dict[str, Any], payload: dict[str, Any], record_id: int, punch_date: str) -> dict[str, Any]:
    requested_in_time, requested_out_time = _missed_punch_requested_times(payload)
    check_in_time = requested_in_time or _nullable_string(existing_payload.get("check_in_time") or existing_payload.get("in_time"))
    check_out_time = requested_out_time or _nullable_string(existing_payload.get("check_out_time") or existing_payload.get("out_time"))
    return {
        **existing_payload,
        "employee_id": _resolve_employee_id(payload) or _resolve_employee_id(existing_payload),
        "employee_code": _resolve_employee_code(payload) or _resolve_employee_code(existing_payload),
        "employee_name": _resolve_employee_name(payload) or _resolve_employee_name(existing_payload),
        "attendance_date": punch_date,
        "check_date": existing_payload.get("check_date") or punch_date,
        "payroll_month": existing_payload.get("payroll_month") or punch_date[:7],
        "check_in_time": check_in_time,
        "in_time": check_in_time,
        "check_out_time": check_out_time,
        "out_time": check_out_time,
        "requested_in_time": requested_in_time or existing_payload.get("requested_in_time"),
        "requested_out_time": requested_out_time or existing_payload.get("requested_out_time"),
        "status": "present",
        "final_status": "present",
        "final_attendance_status": "present",
        "missed_punch_request_id": record_id,
        "missed_punch_status": "approved",
        "correction_source": "missed_punch_approval",
        "remarks": payload.get("approver_remarks") or existing_payload.get("remarks") or "Approved missed punch correction applied.",
    }


def _upsert_approved_missed_punch_attendance(db: Session, entity_id: int, record_id: int, payload: dict[str, Any], user_id: int | None) -> None:
    punch_date = _nullable_string(payload.get("punch_date") or payload.get("operation_date") or payload.get("date"))
    if not punch_date:
        return
    lookup_payload = {**payload, "attendance_date": punch_date, "check_date": punch_date, "payroll_month": punch_date[:7]}
    duplicate = _find_duplicate_attendance_record(db, entity_id, lookup_payload)
    attendance_payload = _approved_missed_punch_attendance_payload(_json_dict((duplicate or {}).get("payload")), lookup_payload, record_id, punch_date)
    if duplicate:
        rows = _rows(
            db.execute(
                text(
                    """
                    UPDATE payroll_attendance_records
                    SET employee_id = :employee_id,
                        employee_code = :employee_code,
                        employee_name = :employee_name,
                        payroll_month = :payroll_month,
                        operation_date = :operation_date,
                        status = 'present',
                        attendance_status = 'present',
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
                    "employee_id": _resolve_employee_id(attendance_payload) or duplicate.get("employee_id"),
                    "employee_code": _resolve_employee_code(attendance_payload) or duplicate.get("employee_code"),
                    "employee_name": _resolve_employee_name(attendance_payload) or duplicate.get("employee_name"),
                    "payroll_month": attendance_payload.get("payroll_month"),
                    "operation_date": punch_date,
                    "payload": json.dumps(attendance_payload),
                    "user_id": user_id,
                    "record_id": duplicate.get("id"),
                    "entity_id": entity_id,
                },
            )
        )
        if rows:
            _sync_attendance_record_columns(db, entity_id=entity_id, record_id=int(rows[0]["id"]), payload=attendance_payload, status_value="present", row=rows[0])
        return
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
                  :operation_date, 'present', CAST(:payload AS jsonb), :user_id, :user_id
                )
                RETURNING *
                """
            ),
            {
                "entity_id": entity_id,
                "employee_id": _resolve_employee_id(attendance_payload),
                "employee_code": _resolve_employee_code(attendance_payload),
                "employee_name": _resolve_employee_name(attendance_payload),
                "operation_key": f"MISSED-PUNCH-{record_id}-{punch_date}",
                "payroll_month": attendance_payload.get("payroll_month"),
                "operation_date": punch_date,
                "payload": json.dumps(attendance_payload),
                "user_id": user_id,
            },
        )
    )
    if rows:
        _sync_attendance_record_columns(db, entity_id=entity_id, record_id=int(rows[0]["id"]), payload=attendance_payload, status_value="present", row=rows[0])


def _sync_approved_wfh_attendance(db: Session, entity_id: int, record_id: int, payload: dict[str, Any], user_id: int | None) -> None:
    dates = _date_range(payload.get("from_date"), payload.get("to_date"))
    if not dates:
        return
    db.execute(
        text(
            """
            UPDATE payroll_attendance_records
            SET deleted_at = NOW(),
                updated_by = :user_id,
                updated_at = NOW()
            WHERE entity_id = :entity_id
              AND operation_key LIKE :operation_key
              AND payload->>'source' = 'wfh_approval'
              AND deleted_at IS NULL
            """
        ),
        {"entity_id": entity_id, "operation_key": f"WFH-{record_id}-%", "user_id": user_id},
    )
    for wfh_date in dates:
        attendance_payload = {
            "source": "wfh_approval",
            "wfh_request_id": record_id,
            "employee_id": _resolve_employee_id(payload),
            "employee_code": _resolve_employee_code(payload),
            "employee_name": _resolve_employee_name(payload),
            "attendance_date": wfh_date,
            "payroll_month": wfh_date[:7],
            "status": "wfh",
            "remarks": "Approved work-from-home request marked as WFH.",
        }
        duplicate = _find_duplicate_attendance_record(db, entity_id, attendance_payload)
        if duplicate:
            merged_payload = {**_json_dict(duplicate.get("payload")), **attendance_payload}
            rows = _rows(
                db.execute(
                    text(
                        """
                        UPDATE payroll_attendance_records
                        SET status = 'wfh',
                            payload = CAST(:payload AS jsonb),
                            updated_by = :user_id,
                            updated_at = NOW()
                        WHERE id = :record_id
                          AND entity_id = :entity_id
                          AND deleted_at IS NULL
                        RETURNING *
                        """
                    ),
                    {"payload": json.dumps(merged_payload), "user_id": user_id, "record_id": duplicate.get("id"), "entity_id": entity_id},
                )
            )
            if rows:
                _sync_attendance_record_columns(db, entity_id=entity_id, record_id=int(rows[0]["id"]), payload=merged_payload, status_value="wfh", row=rows[0])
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
                      :operation_date, 'wfh', CAST(:payload AS jsonb), :user_id, :user_id
                    )
                    RETURNING *
                    """
                ),
                {
                    "entity_id": entity_id,
                    "employee_id": _resolve_employee_id(payload),
                    "employee_code": _resolve_employee_code(payload),
                    "employee_name": _resolve_employee_name(payload),
                    "operation_key": f"WFH-{record_id}-{wfh_date}",
                    "payroll_month": wfh_date[:7],
                    "operation_date": wfh_date,
                    "payload": json.dumps(attendance_payload),
                    "user_id": user_id,
                },
            )
        )
        if rows:
            _sync_attendance_record_columns(db, entity_id=entity_id, record_id=int(rows[0]["id"]), payload=attendance_payload, status_value="wfh", row=rows[0])


def _sync_approved_side_effects(db: Session, definition: ApprovalDefinition, entity_id: int, record_id: int, payload: dict[str, Any], user_id: int | None) -> None:
    if definition.route == "missed-punch":
        _upsert_approved_missed_punch_attendance(db, entity_id, record_id, payload, user_id)
    if definition.route == "wfh-approval":
        _sync_approved_wfh_attendance(db, entity_id, record_id, payload, user_id)


def list_approval_operations(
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
    _require_approval_access(definition, context)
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
                FROM {definition.table_name}
                WHERE {" AND ".join(where)}
                ORDER BY updated_at DESC, id DESC
                """
            ),
            params,
        )
    )
    return {"success": True, "data": [_serialize_row(row) for row in _scope_rows(rows, context)]}


def get_approval_operation(
    db: Session,
    user: LocalAuthUser,
    *,
    operation_route: str,
    entity_id: int | None,
    record_id: int,
) -> dict[str, Any]:
    definition = _definition(operation_route)
    normalized_entity_id, context = require_payroll_access_context(db, user, entity_id)
    _require_approval_access(definition, context)
    row = _load_operation_row(db, definition, normalized_entity_id, record_id)
    scoped = _scope_rows([row], context) if row else []
    if not scoped:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"{definition.label} record not found.")
    return {"success": True, "data": _serialize_row(scoped[0])}


def save_approval_operation(
    db: Session,
    user: LocalAuthUser,
    *,
    operation_route: str,
    payload: dict[str, Any],
    record_id: int | None = None,
) -> dict[str, Any]:
    definition = _definition(operation_route)
    entity_id, context = require_payroll_access_context(db, user, _parse_positive_int(payload.get("entity_id")))
    _require_approval_access(definition, context)
    _assert_entity_exists(db, entity_id)
    current = _load_operation_row(db, definition, entity_id, record_id) if record_id else None
    if record_id and not current:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"{definition.label} record not found.")
    if current and not _scope_rows([current], context):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"{definition.label} record not found.")
    if current and not _is_admin_context(context) and _normalize_token(current.get("status")) not in {"draft", "pending"}:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=PAYROLL_APPROVAL_FORBIDDEN_MESSAGE)
    if _is_decided_missed_punch(definition, current):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Decided missed punch requests are view-only.")

    operation_payload = _sanitize_payload(payload)
    _apply_context_employee(operation_payload, context)
    operation_payload = _normalize_payload_for_definition(definition, operation_payload)
    status_value = definition.default_status if not _is_admin_context(context) and not record_id else _normalize_status(definition, payload.get("status") or (current or {}).get("status"))
    if not _is_admin_context(context) and record_id and status_value not in {"draft", "pending"}:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=PAYROLL_APPROVAL_FORBIDDEN_MESSAGE)
    operation_payload["status"] = status_value
    _raise_validation(_validate_payload(definition, operation_payload, status_value))
    user_id = _parse_positive_int(getattr(user, "id", None))
    if record_id:
        row = _update_operation(db, definition, entity_id, record_id, operation_payload, status_value, user_id)
        message = f"{definition.label} updated successfully."
    else:
        row = _insert_operation(db, definition, entity_id, operation_payload, status_value, user_id)
        record_id = _parse_positive_int(row.get("id"))
        message = f"{definition.label} saved successfully."
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"{definition.label} record not found.")
    if status_value == "approved" and record_id:
        _sync_approved_side_effects(db, definition, entity_id, record_id, operation_payload, user_id)
    db.commit()
    return {"success": True, "data": _serialize_row(row), "message": message}


def update_approval_operation_status(
    db: Session,
    user: LocalAuthUser,
    *,
    operation_route: str,
    entity_id: int | None,
    record_id: int,
    status_value: str | None,
    remarks: str | None = None,
) -> dict[str, Any]:
    definition = _definition(operation_route)
    normalized_entity_id, context = require_payroll_access_context(db, user, entity_id)
    _require_approval_access(definition, context)
    current = _load_operation_row(db, definition, normalized_entity_id, record_id)
    if not current or not _scope_rows([current], context):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"{definition.label} record not found.")
    normalized_status = _normalize_status(definition, status_value)
    if _is_decided_missed_punch(definition, current):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Decided missed punch requests are view-only.")
    if not _is_admin_context(context) and (normalized_status != "cancelled" or _normalize_token(current.get("status")) != "pending"):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=PAYROLL_APPROVAL_FORBIDDEN_MESSAGE)
    if normalized_status not in definition.allowed_statuses:
        _raise_validation({"status": "Select a valid status."})
    if _is_missed_punch_decision_status(definition, normalized_status) and not _has_value(remarks):
        _raise_validation({"remarks": "Remark is required."})

    payload = {**_json_dict(current.get("payload")), **({"approver_remarks": str(remarks)} if _has_value(remarks) else {}), "status": normalized_status}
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
    if normalized_status == "approved":
        _sync_approved_side_effects(db, definition, normalized_entity_id, record_id, payload, _parse_positive_int(getattr(user, "id", None)))
    db.commit()
    return {"success": True, "data": _serialize_row(rows[0]), "message": f"{definition.label} status updated successfully."}


def delete_approval_operation(
    db: Session,
    user: LocalAuthUser,
    *,
    operation_route: str,
    entity_id: int | None,
    record_id: int,
) -> dict[str, Any]:
    definition = _definition(operation_route)
    normalized_entity_id, context = require_payroll_access_context(db, user, entity_id)
    _require_approval_access(definition, context)
    if not _is_admin_context(context):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=PAYROLL_APPROVAL_FORBIDDEN_MESSAGE)
    current = _load_operation_row(db, definition, normalized_entity_id, record_id)
    if not current:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"{definition.label} record not found.")
    if _is_decided_missed_punch(definition, current):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Decided missed punch requests are view-only.")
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
            {"record_id": record_id, "entity_id": normalized_entity_id, "user_id": _parse_positive_int(getattr(user, "id", None))},
        )
    )
    if not rows:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"{definition.label} record not found.")
    db.commit()
    return {"success": True, "data": _serialize_row(rows[0]), "message": f"{definition.label} deleted successfully."}

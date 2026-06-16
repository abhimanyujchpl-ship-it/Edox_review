from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
import json
from typing import Any

from fastapi import HTTPException, status
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.core.security import LocalAuthUser
from app.modules.payroll.access import require_payroll_access_context


INDIA_TIMEZONE = timezone(timedelta(hours=5, minutes=30))
MISSING_EMPLOYEE_MAPPING_MESSAGE = "No employee record is mapped to this user. Please contact Payroll Admin."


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


def _parse_number(raw: Any, fallback: float = 0.0) -> float:
    if raw is None or raw == "":
        return fallback
    try:
        value = float(str(raw).strip())
    except (TypeError, ValueError):
        return fallback
    return value if value == value and value not in {float("inf"), float("-inf")} else fallback


def _parse_bool(raw: Any, fallback: bool = False) -> bool:
    if raw is None or raw == "":
        return fallback
    if isinstance(raw, bool):
        return raw
    if isinstance(raw, (int, float)):
        return raw != 0
    token = _normalize_token(raw)
    if token in {"true", "1", "yes", "y", "on"}:
        return True
    if token in {"false", "0", "no", "n", "off"}:
        return False
    return fallback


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


def _current_balance_year() -> int:
    return datetime.now(INDIA_TIMEZONE).year


def _current_month_number() -> int:
    return datetime.now(INDIA_TIMEZONE).month


def _is_inactive_status(raw: Any) -> bool:
    return _normalize_token(raw) in {"inactive", "disabled", "terminated", "resigned", "relieved", "deleted"}


def _is_active_employee(row: dict[str, Any] | None) -> bool:
    if not row:
        return False
    return row.get("is_active") is not False and not _is_inactive_status(_json_dict(row.get("payload")).get("employee_status"))


def _is_active_leave_type(row: dict[str, Any] | None) -> bool:
    if not row:
        return False
    return row.get("is_active") is not False and not _is_inactive_status(_json_dict(row.get("payload")).get("status"))


def _employee_from_row(row: dict[str, Any] | None) -> dict[str, Any] | None:
    if not row:
        return None
    payload = _json_dict(row.get("payload"))
    return {
        "id": _parse_positive_int(row.get("id")),
        "employeeCode": _nullable_string(payload.get("employee_code") or row.get("record_code"), upper=True),
        "employeeName": _nullable_string(payload.get("display_name") or payload.get("employee_name") or row.get("display_name")),
        "department": _nullable_string(payload.get("department") or payload.get("department_name")),
        "designation": _nullable_string(payload.get("designation") or payload.get("designation_name")),
        "leaveTemplate": _nullable_string(payload.get("leave_template_mapping") or payload.get("leave_template") or payload.get("leave_template_name")),
    }


def _leave_type_from_row(row: dict[str, Any]) -> dict[str, Any] | None:
    payload = _json_dict(row.get("payload"))
    leave_type_name = _nullable_string(payload.get("leave_type_name") or row.get("display_name"))
    leave_type_code = _nullable_string(payload.get("leave_type_code") or row.get("record_code"), upper=True)
    if not leave_type_name and not leave_type_code:
        return None
    return {
        "id": _parse_positive_int(row.get("id")),
        "leaveTypeName": leave_type_name,
        "leaveTypeCode": leave_type_code,
        "paidUnpaid": _nullable_string(payload.get("paid_unpaid") or "Paid"),
        "annualQuota": _parse_number(payload.get("annual_quota"), 0),
        "monthlyAccrual": _parse_number(payload.get("monthly_accrual"), 0),
        "carryForwardAllowed": _parse_bool(payload.get("carry_forward_allowed"), False),
        "carryForwardLimit": _parse_number(payload.get("carry_forward_limit"), 0),
        "requiresAttachment": _parse_bool(payload.get("requires_attachment"), False),
        "requiresApproval": _parse_bool(payload.get("requires_approval"), True),
        "payload": payload,
    }


def _leave_type_matches_application(row_or_payload: dict[str, Any], leave_type: dict[str, Any]) -> bool:
    payload = _json_dict(row_or_payload.get("payload")) if isinstance(row_or_payload, dict) and "payload" in row_or_payload else row_or_payload
    token = _normalize_token(payload.get("leave_type") if isinstance(payload, dict) else "")
    code = _normalize_token(leave_type.get("leaveTypeCode"))
    name = _normalize_token(leave_type.get("leaveTypeName"))
    return bool(token and (token == code or token == name or (code and code in token) or (name and name in token)))


def _is_unpaid_leave(payload: dict[str, Any], leave_type: dict[str, Any] | None = None) -> bool:
    text_value = " ".join(
        _normalize_token(value)
        for value in [
            payload.get("leave_type"),
            payload.get("paid_unpaid"),
            payload.get("leave_payment_type"),
            (leave_type or {}).get("paidUnpaid"),
            (leave_type or {}).get("leaveTypeName"),
            (leave_type or {}).get("leaveTypeCode"),
        ]
    )
    return "unpaid" in text_value or "loss of pay" in text_value or "lop" in text_value.split() or "lwp" in text_value.split()


def _employee_matches_application(row: dict[str, Any], employee: dict[str, Any]) -> bool:
    payload = _json_dict(row.get("payload"))
    row_employee_id = str(row.get("employee_id") or payload.get("employee_id") or "").strip()
    row_employee_code = _nullable_string(row.get("employee_code") or payload.get("employee_code"), upper=True)
    row_employee_name = _normalize_token(row.get("employee_name") or payload.get("employee_name"))
    return bool(
        (employee.get("id") and row_employee_id == str(employee.get("id")))
        or (employee.get("employeeCode") and row_employee_code == employee.get("employeeCode"))
        or (employee.get("employeeName") and row_employee_name == _normalize_token(employee.get("employeeName")))
    )


def _overlap_dates(left_from: Any, left_to: Any, right_from: Any, right_to: Any) -> bool:
    if not left_from or not left_to or not right_from or not right_to:
        return False
    return str(left_from) <= str(right_to) and str(right_from) <= str(left_to)


def _date_range(start_date: Any, end_date: Any) -> list[str]:
    try:
        start = date.fromisoformat(str(start_date or "")[:10])
        end = date.fromisoformat(str(end_date or "")[:10])
    except ValueError:
        return []
    if end < start:
        return []
    dates: list[str] = []
    cursor = start
    while cursor <= end and len(dates) < 370:
        dates.append(cursor.isoformat())
        cursor += timedelta(days=1)
    return dates


def _calculate_leave_days(payload: dict[str, Any], holiday_dates: set[str]) -> float:
    dates = _date_range(payload.get("from_date"), payload.get("to_date"))
    if not dates:
        return 0.0
    if _parse_bool(payload.get("half_day"), False) and payload.get("from_date") == payload.get("to_date"):
        return 0.5
    return float(
        sum(
            1
            for date_text in dates
            if date.fromisoformat(date_text).weekday() != 6 and date_text not in holiday_dates
        )
    )


def _serialize_leave_row(row: dict[str, Any]) -> dict[str, Any]:
    data = dict(row)
    for key in [
        "opening_balance",
        "accrued_leave",
        "used_leave",
        "pending_leave",
        "available_balance",
        "lop_days",
        "credit",
        "debit",
        "balance",
    ]:
        if key in data:
            data[key] = _parse_number(data.get(key), 0)
    data["payload"] = _json_dict(data.get("payload"))
    if "created_at" in data:
        data["created_at"] = _iso_datetime(data.get("created_at"))
    if "updated_at" in data:
        data["updated_at"] = _iso_datetime(data.get("updated_at"))
    return data


def _load_active_employees(db: Session, entity_id: int, employee_id: int | None = None) -> list[dict[str, Any]]:
    params: dict[str, Any] = {"entity_id": entity_id}
    where = [
        "entity_id = :entity_id",
        "master_type = 'employee'",
        "deleted_at IS NULL",
        "is_active = TRUE",
        "lower(COALESCE(payload->>'employee_status', 'active')) NOT IN ('inactive', 'terminated', 'resigned', 'relieved', 'deleted')",
    ]
    if employee_id:
        params["employee_id"] = employee_id
        where.append("id = :employee_id")

    rows = _rows(
        db.execute(
            text(
                f"""
                SELECT id, record_code, display_name, payload, is_active
                FROM payroll_master_records
                WHERE {" AND ".join(where)}
                ORDER BY display_name ASC, id ASC
                """
            ),
            params,
        )
    )
    return [employee for employee in (_employee_from_row(row) for row in rows) if employee]


def _load_employee(db: Session, entity_id: int, payload: dict[str, Any]) -> dict[str, Any] | None:
    employee_id = _parse_positive_int(payload.get("employee_id") or payload.get("id"))
    employee_code = _nullable_string(payload.get("employee_code") or payload.get("employeeCode"), upper=True)
    employee_name = _nullable_string(payload.get("employee_name") or payload.get("employeeName"))
    params: dict[str, Any] = {"entity_id": entity_id}
    where = ["entity_id = :entity_id", "master_type = 'employee'", "deleted_at IS NULL"]

    if employee_id:
        params["employee_id"] = employee_id
        where.append("id = :employee_id")
    elif employee_code:
        params["employee_code"] = employee_code
        where.append("upper(COALESCE(payload->>'employee_code', record_code, '')) = upper(:employee_code)")
    elif employee_name:
        params["employee_name"] = employee_name
        where.append("lower(COALESCE(payload->>'display_name', payload->>'employee_name', display_name, '')) = lower(:employee_name)")
    else:
        return None

    rows = _rows(
        db.execute(
            text(
                f"""
                SELECT id, record_code, display_name, payload, is_active
                FROM payroll_master_records
                WHERE {" AND ".join(where)}
                ORDER BY updated_at DESC, id DESC
                LIMIT 1
                """
            ),
            params,
        )
    )
    return rows[0] if rows else None


def _load_active_leave_types(db: Session, entity_id: int) -> list[dict[str, Any]]:
    rows = _rows(
        db.execute(
            text(
                """
                SELECT id, record_code, display_name, payload, is_active
                FROM payroll_master_records
                WHERE entity_id = :entity_id
                  AND master_type = 'leave_type'
                  AND deleted_at IS NULL
                ORDER BY display_name ASC, id ASC
                """
            ),
            {"entity_id": entity_id},
        )
    )
    return [leave_type for leave_type in (_leave_type_from_row(row) for row in rows if _is_active_leave_type(row)) if leave_type]


def _load_holiday_dates(db: Session, entity_id: int) -> set[str]:
    rows = _rows(
        db.execute(
            text(
                """
                SELECT payload
                FROM payroll_master_records
                WHERE entity_id = :entity_id
                  AND master_type = 'holiday'
                  AND is_active = TRUE
                  AND deleted_at IS NULL
                """
            ),
            {"entity_id": entity_id},
        )
    )
    holiday_dates = set()
    for row in rows:
        holiday_date = _nullable_string(_json_dict(row.get("payload")).get("holiday_date"))
        if holiday_date:
            holiday_dates.add(holiday_date[:10])
    return holiday_dates


def _load_leave_template_quota_map(db: Session, entity_id: int, template_value: str | None) -> dict[str, float]:
    if not _normalize_token(template_value):
        return {}
    rows = _rows(
        db.execute(
            text(
                """
                SELECT payload
                FROM payroll_master_records
                WHERE entity_id = :entity_id
                  AND master_type = 'leave_template'
                  AND deleted_at IS NULL
                  AND (
                    lower(display_name) = lower(:template_value)
                    OR lower(record_code) = lower(:template_value)
                    OR lower(payload->>'template_name') = lower(:template_value)
                    OR lower(payload->>'template_code') = lower(:template_value)
                  )
                ORDER BY is_active DESC, updated_at DESC, id DESC
                LIMIT 1
                """
            ),
            {"entity_id": entity_id, "template_value": template_value},
        )
    )
    payload = _json_dict((rows[0] if rows else {}).get("payload"))
    quotas = _parse_jsonish(payload.get("leave_type_quotas") or payload.get("leave_types"))
    if isinstance(quotas, list):
        entries = quotas
    elif isinstance(quotas, dict):
        entries = [{"leave_type": key, "quota": value} for key, value in quotas.items()]
    else:
        entries = []

    quota_map: dict[str, float] = {}
    for item in entries:
        if not isinstance(item, dict):
            continue
        key = _normalize_token(item.get("leave_type") or item.get("leave_type_code") or item.get("code") or item.get("name"))
        if key:
            quota_map[key] = _parse_number(item.get("quota") or item.get("annual_quota") or item.get("days"), 0)
    return quota_map


def _resolve_opening_and_accrual(leave_type: dict[str, Any], quota_map: dict[str, float], month_number: int) -> tuple[float, float]:
    template_quota = quota_map.get(_normalize_token(leave_type.get("leaveTypeCode")))
    if template_quota is None:
        template_quota = quota_map.get(_normalize_token(leave_type.get("leaveTypeName")))
    if template_quota is not None:
        return template_quota, 0.0
    annual_quota = _parse_number(leave_type.get("annualQuota"), 0)
    if annual_quota > 0:
        return annual_quota, 0.0
    monthly_accrual = _parse_number(leave_type.get("monthlyAccrual"), 0)
    return 0.0, monthly_accrual * month_number if monthly_accrual > 0 else 0.0


def _load_employee_leave_applications(db: Session, entity_id: int, employee: dict[str, Any], year: int) -> list[dict[str, Any]]:
    rows = _rows(
        db.execute(
            text(
                """
                SELECT *
                FROM payroll_leave_applications
                WHERE entity_id = :entity_id
                  AND deleted_at IS NULL
                  AND (
                    employee_id = :employee_id
                    OR upper(COALESCE(employee_code, payload->>'employee_code', '')) = upper(:employee_code)
                    OR lower(COALESCE(employee_name, payload->>'employee_name', '')) = lower(:employee_name)
                  )
                  AND COALESCE(payload->>'from_date', to_char(operation_date, 'YYYY-MM-DD'), '') LIKE :year_prefix
                ORDER BY created_at ASC, id ASC
                """
            ),
            {
                "entity_id": entity_id,
                "employee_id": employee.get("id") or 0,
                "employee_code": employee.get("employeeCode") or "",
                "employee_name": employee.get("employeeName") or "",
                "year_prefix": f"{year}-%",
            },
        )
    )
    return rows


def _upsert_opening_ledger(
    db: Session,
    *,
    entity_id: int,
    employee: dict[str, Any],
    leave_type: dict[str, Any],
    opening_balance: float,
    balance: float,
    user_id: int | None,
) -> None:
    if opening_balance <= 0:
        return
    exists = _rows(
        db.execute(
            text(
                """
                SELECT 1
                FROM payroll_leave_ledger
                WHERE entity_id = :entity_id
                  AND employee_id = :employee_id
                  AND lower(COALESCE(leave_type_code, '')) = lower(:leave_type_code)
                  AND transaction_type = 'Opening Balance'
                  AND reference_type = 'leave_balance'
                LIMIT 1
                """
            ),
            {"entity_id": entity_id, "employee_id": employee.get("id"), "leave_type_code": leave_type.get("leaveTypeCode") or ""},
        )
    )
    if exists:
        return
    db.execute(
        text(
            """
            INSERT INTO payroll_leave_ledger (
              entity_id, employee_id, employee_code, employee_name, leave_type_id, leave_type_code,
              leave_type_name, transaction_type, credit, debit, balance, reference_type, remarks, created_by, updated_by
            )
            VALUES (
              :entity_id, :employee_id, :employee_code, :employee_name, :leave_type_id, :leave_type_code,
              :leave_type_name, 'Opening Balance', :credit, 0, :balance, 'leave_balance',
              'Opening balance initialized from leave setup.', :user_id, :user_id
            )
            """
        ),
        {
            "entity_id": entity_id,
            "employee_id": employee.get("id"),
            "employee_code": employee.get("employeeCode"),
            "employee_name": employee.get("employeeName"),
            "leave_type_id": leave_type.get("id"),
            "leave_type_code": leave_type.get("leaveTypeCode"),
            "leave_type_name": leave_type.get("leaveTypeName"),
            "credit": opening_balance,
            "balance": balance,
            "user_id": user_id,
        },
    )


def _write_application_ledger(
    db: Session,
    *,
    entity_id: int,
    employee: dict[str, Any],
    leave_type: dict[str, Any],
    application_id: int,
    status_value: str,
    days: float,
    balance: float,
    user_id: int | None,
) -> None:
    transaction_type = {
        "pending": "Leave Applied",
        "approved": "Leave Approved",
        "rejected": "Leave Rejected",
        "cancelled": "Leave Cancelled",
    }.get(_normalize_token(status_value))
    if not transaction_type:
        return
    exists = _rows(
        db.execute(
            text(
                """
                SELECT 1
                FROM payroll_leave_ledger
                WHERE entity_id = :entity_id
                  AND reference_type = 'leave_application'
                  AND reference_id = :application_id
                  AND transaction_type = :transaction_type
                LIMIT 1
                """
            ),
            {"entity_id": entity_id, "application_id": application_id, "transaction_type": transaction_type},
        )
    )
    if exists:
        return

    status_token = _normalize_token(status_value)
    db.execute(
        text(
            """
            INSERT INTO payroll_leave_ledger (
              entity_id, employee_id, employee_code, employee_name, leave_type_id, leave_type_code,
              leave_type_name, transaction_type, credit, debit, balance, reference_type, reference_id,
              remarks, created_by, updated_by
            )
            VALUES (
              :entity_id, :employee_id, :employee_code, :employee_name, :leave_type_id, :leave_type_code,
              :leave_type_name, :transaction_type, :credit, :debit, :balance, 'leave_application',
              :application_id, :remarks, :user_id, :user_id
            )
            """
        ),
        {
            "entity_id": entity_id,
            "employee_id": employee.get("id"),
            "employee_code": employee.get("employeeCode"),
            "employee_name": employee.get("employeeName"),
            "leave_type_id": leave_type.get("id"),
            "leave_type_code": leave_type.get("leaveTypeCode"),
            "leave_type_name": leave_type.get("leaveTypeName"),
            "transaction_type": transaction_type,
            "credit": days if status_token in {"rejected", "cancelled"} else 0,
            "debit": days if status_token in {"pending", "approved"} else 0,
            "balance": balance,
            "application_id": application_id,
            "remarks": f"{transaction_type} for {days:g} day(s).",
            "user_id": user_id,
        },
    )


def _recalculate_leave_balances_for_employee(
    db: Session,
    *,
    entity_id: int,
    employee_input: dict[str, Any],
    user_id: int | None,
) -> list[dict[str, Any]]:
    employee_row = _load_employee(
        db,
        entity_id,
        {"employee_id": employee_input.get("id")} if employee_input.get("id") else employee_input,
    )
    if not _is_active_employee(employee_row):
        return []
    employee = _employee_from_row(employee_row)
    if not employee or not employee.get("id"):
        return []

    year = _current_balance_year()
    month_number = _current_month_number()
    leave_types = _load_active_leave_types(db, entity_id)
    applications = _load_employee_leave_applications(db, entity_id, employee, year)
    quota_map = _load_leave_template_quota_map(db, entity_id, employee.get("leaveTemplate"))
    holiday_dates = _load_holiday_dates(db, entity_id)
    balances: list[dict[str, Any]] = []

    for leave_type in leave_types:
        opening_balance, accrued_leave = _resolve_opening_and_accrual(leave_type, quota_map, month_number)
        used_leave = 0.0
        pending_leave = 0.0
        lop_days = 0.0
        matching_applications = [row for row in applications if _leave_type_matches_application(row, leave_type)]

        for row in matching_applications:
            payload = _json_dict(row.get("payload"))
            days = _parse_number(payload.get("leave_days"), _calculate_leave_days(payload, holiday_dates))
            status_token = _normalize_token(row.get("status") or payload.get("status"))
            unpaid = _is_unpaid_leave(payload, leave_type)
            row_lop_days = _parse_number(payload.get("lop_days"), days if unpaid else 0)
            if status_token == "pending":
                pending_leave += 0 if unpaid else days
            if status_token == "approved":
                lop_days += row_lop_days
                used_leave += 0 if unpaid else max(days - row_lop_days, 0)

        available_balance = max(opening_balance + accrued_leave - used_leave - pending_leave, 0)
        payload = {"formula": "Opening + Accrued - Approved Used - Pending Blocked", "leave_template": employee.get("leaveTemplate")}
        rows = _rows(
            db.execute(
                text(
                    """
                    INSERT INTO payroll_leave_balances (
                      entity_id, employee_id, employee_code, employee_name, leave_type_id, leave_type_code,
                      leave_type_name, balance_year, opening_balance, accrued_leave, used_leave, pending_leave,
                      available_balance, lop_days, payload, is_active, created_by, updated_by
                    )
                    VALUES (
                      :entity_id, :employee_id, :employee_code, :employee_name, :leave_type_id, :leave_type_code,
                      :leave_type_name, :balance_year, :opening_balance, :accrued_leave, :used_leave, :pending_leave,
                      :available_balance, :lop_days, CAST(:payload AS jsonb), TRUE, :user_id, :user_id
                    )
                    ON CONFLICT (entity_id, employee_id, lower(leave_type_code), balance_year)
                    WHERE leave_type_code IS NOT NULL
                    DO UPDATE SET
                      employee_code = EXCLUDED.employee_code,
                      employee_name = EXCLUDED.employee_name,
                      leave_type_id = EXCLUDED.leave_type_id,
                      leave_type_name = EXCLUDED.leave_type_name,
                      opening_balance = EXCLUDED.opening_balance,
                      accrued_leave = EXCLUDED.accrued_leave,
                      used_leave = EXCLUDED.used_leave,
                      pending_leave = EXCLUDED.pending_leave,
                      available_balance = EXCLUDED.available_balance,
                      lop_days = EXCLUDED.lop_days,
                      payload = EXCLUDED.payload,
                      is_active = TRUE,
                      updated_by = EXCLUDED.updated_by,
                      updated_at = NOW()
                    RETURNING *
                    """
                ),
                {
                    "entity_id": entity_id,
                    "employee_id": employee.get("id"),
                    "employee_code": employee.get("employeeCode"),
                    "employee_name": employee.get("employeeName"),
                    "leave_type_id": leave_type.get("id"),
                    "leave_type_code": leave_type.get("leaveTypeCode"),
                    "leave_type_name": leave_type.get("leaveTypeName"),
                    "balance_year": year,
                    "opening_balance": opening_balance,
                    "accrued_leave": accrued_leave,
                    "used_leave": used_leave,
                    "pending_leave": pending_leave,
                    "available_balance": available_balance,
                    "lop_days": lop_days,
                    "payload": json.dumps(payload),
                    "user_id": user_id,
                },
            )
        )
        if not rows:
            continue
        balance_row = rows[0]
        balances.append(balance_row)
        _upsert_opening_ledger(
            db,
            entity_id=entity_id,
            employee=employee,
            leave_type=leave_type,
            opening_balance=opening_balance,
            balance=_parse_number(balance_row.get("available_balance"), 0),
            user_id=user_id,
        )
        for row in matching_applications:
            row_payload = _json_dict(row.get("payload"))
            days = _parse_number(row_payload.get("leave_days"), _calculate_leave_days(row_payload, holiday_dates))
            _write_application_ledger(
                db,
                entity_id=entity_id,
                employee=employee,
                leave_type=leave_type,
                application_id=_parse_positive_int(row.get("id")) or 0,
                status_value=str(row.get("status") or row_payload.get("status") or ""),
                days=days,
                balance=_parse_number(balance_row.get("available_balance"), 0),
                user_id=user_id,
            )

    return balances


def sync_leave_balances_for_application(
    db: Session,
    *,
    entity_id: int,
    application_row_or_payload: dict[str, Any],
    user_id: int | None = None,
) -> list[dict[str, Any]]:
    payload = _json_dict(application_row_or_payload.get("payload")) if "payload" in application_row_or_payload else application_row_or_payload
    employee_row = _load_employee(db, entity_id, payload)
    if not _is_active_employee(employee_row):
        return []
    employee = _employee_from_row(employee_row)
    if not employee:
        return []
    return _recalculate_leave_balances_for_employee(db, entity_id=entity_id, employee_input=employee, user_id=user_id)


def validate_leave_application_business_rules(
    db: Session,
    *,
    entity_id: int,
    payload: dict[str, Any],
    record_id: int | None = None,
) -> dict[str, str]:
    errors: dict[str, str] = {}
    employee_row = _load_employee(db, entity_id, payload)
    employee = _employee_from_row(employee_row)
    if not employee_row or not employee:
        errors["employee_name"] = "Select a valid employee."
        return errors
    if not _is_active_employee(employee_row):
        errors["employee_name"] = "Cannot apply leave for an inactive employee."
        return errors

    leave_types = _load_active_leave_types(db, entity_id)
    leave_type = next((row for row in leave_types if _leave_type_matches_application(payload, row)), None)
    if not leave_type:
        errors["leave_type"] = "Select a valid active leave type."
        return errors

    if leave_type.get("requiresAttachment") and not _nullable_string(
        payload.get("attachment_placeholder") or payload.get("attachment") or payload.get("attachment_name")
    ):
        errors["attachment_placeholder"] = "Attachment is required for this leave type."

    rows = _rows(
        db.execute(
            text(
                """
                SELECT id, employee_id, employee_code, employee_name, status, payload
                FROM payroll_leave_applications
                WHERE entity_id = :entity_id
                  AND deleted_at IS NULL
                  AND status IN ('pending', 'approved')
                  AND (:record_id IS NULL OR id <> :record_id)
                ORDER BY id DESC
                """
            ),
            {"entity_id": entity_id, "record_id": record_id},
        )
    )
    overlaps = any(
        _employee_matches_application(row, employee)
        and _overlap_dates(payload.get("from_date"), payload.get("to_date"), _json_dict(row.get("payload")).get("from_date"), _json_dict(row.get("payload")).get("to_date"))
        for row in rows
    )
    if overlaps:
        errors["from_date"] = "Leave overlaps an existing pending or approved leave request."

    holiday_dates = _load_holiday_dates(db, entity_id)
    requested_days = _parse_number(payload.get("leave_days"), _calculate_leave_days(payload, holiday_dates))
    payload["leave_days"] = requested_days
    current_balances = _recalculate_leave_balances_for_employee(db, entity_id=entity_id, employee_input=employee, user_id=None)
    balance_row = next(
        (row for row in current_balances if _normalize_token(row.get("leave_type_code")) == _normalize_token(leave_type.get("leaveTypeCode"))),
        None,
    )
    available_balance = _parse_number((balance_row or {}).get("available_balance"), 0)
    if not _is_unpaid_leave(payload, leave_type) and requested_days > available_balance:
        payload["insufficient_balance"] = True
        payload["leave_payment_type"] = "partially_lop"
        payload["lop_days"] = round(requested_days - available_balance, 2)
    elif _is_unpaid_leave(payload, leave_type):
        payload["leave_payment_type"] = "unpaid"
        payload["lop_days"] = requested_days
    else:
        payload["leave_payment_type"] = "paid"
        payload["lop_days"] = 0

    return errors


def _resolve_leave_access(
    db: Session,
    user: LocalAuthUser,
    *,
    entity_id: int | None,
    employee_id: int | None = None,
) -> tuple[int, dict[str, Any], list[dict[str, Any]], bool]:
    normalized_entity_id, context = require_payroll_access_context(db, user, entity_id)
    is_admin = context.get("role_category") == "admin"
    if is_admin:
        employees = _load_active_employees(db, normalized_entity_id, employee_id)
        return normalized_entity_id, context, employees, True

    employee = context.get("employee") or {}
    if not _parse_positive_int(employee.get("id")):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=MISSING_EMPLOYEE_MAPPING_MESSAGE)
    return normalized_entity_id, context, [employee], False


def _sync_requested_employee_balances(
    db: Session,
    *,
    entity_id: int,
    employees: list[dict[str, Any]],
    user_id: int | None,
) -> None:
    for employee in employees:
        _recalculate_leave_balances_for_employee(db, entity_id=entity_id, employee_input=employee, user_id=user_id)


def _list_leave_balances(db: Session, entity_id: int, *, employee: dict[str, Any] | None = None) -> list[dict[str, Any]]:
    params: dict[str, Any] = {"entity_id": entity_id, "balance_year": _current_balance_year()}
    where = ["entity_id = :entity_id", "balance_year = :balance_year"]
    if employee and employee.get("id"):
        params["employee_id"] = employee["id"]
        where.append("employee_id = :employee_id")
    return _rows(
        db.execute(
            text(
                f"""
                SELECT *
                FROM payroll_leave_balances
                WHERE {" AND ".join(where)}
                ORDER BY employee_name ASC, leave_type_name ASC
                """
            ),
            params,
        )
    )


def _list_leave_ledger(db: Session, entity_id: int, *, employee: dict[str, Any] | None = None) -> list[dict[str, Any]]:
    params: dict[str, Any] = {"entity_id": entity_id}
    where = ["entity_id = :entity_id"]
    if employee and employee.get("id"):
        params["employee_id"] = employee["id"]
        where.append("employee_id = :employee_id")
    return _rows(
        db.execute(
            text(
                f"""
                SELECT *
                FROM payroll_leave_ledger
                WHERE {" AND ".join(where)}
                ORDER BY transaction_date DESC, id DESC
                """
            ),
            params,
        )
    )


def list_leave_balances(
    db: Session,
    user: LocalAuthUser,
    *,
    entity_id: int | None,
    employee_id: int | None = None,
) -> dict[str, Any]:
    normalized_entity_id, _context, employees, is_admin = _resolve_leave_access(
        db,
        user,
        entity_id=entity_id,
        employee_id=employee_id,
    )
    _sync_requested_employee_balances(db, entity_id=normalized_entity_id, employees=employees, user_id=_parse_positive_int(getattr(user, "id", None)))
    employee = None if is_admin and not employee_id else (employees[0] if employees else None)
    rows = _list_leave_balances(db, normalized_entity_id, employee=employee)
    db.commit()
    return {"success": True, "data": [_serialize_leave_row(row) for row in rows]}


def list_leave_ledger(
    db: Session,
    user: LocalAuthUser,
    *,
    entity_id: int | None,
    employee_id: int | None = None,
) -> dict[str, Any]:
    normalized_entity_id, _context, employees, is_admin = _resolve_leave_access(
        db,
        user,
        entity_id=entity_id,
        employee_id=employee_id,
    )
    _sync_requested_employee_balances(db, entity_id=normalized_entity_id, employees=employees, user_id=_parse_positive_int(getattr(user, "id", None)))
    employee = None if is_admin and not employee_id else (employees[0] if employees else None)
    rows = _list_leave_ledger(db, normalized_entity_id, employee=employee)
    db.commit()
    return {"success": True, "data": [_serialize_leave_row(row) for row in rows]}


def get_leave_dashboard(
    db: Session,
    user: LocalAuthUser,
    *,
    entity_id: int | None,
    employee_id: int | None = None,
) -> dict[str, Any]:
    normalized_entity_id, _context, employees, is_admin = _resolve_leave_access(
        db,
        user,
        entity_id=entity_id,
        employee_id=employee_id,
    )
    _sync_requested_employee_balances(db, entity_id=normalized_entity_id, employees=employees, user_id=_parse_positive_int(getattr(user, "id", None)))
    employee = None if is_admin and not employee_id else (employees[0] if employees else None)
    balances = _list_leave_balances(db, normalized_entity_id, employee=employee)

    params: dict[str, Any] = {"entity_id": normalized_entity_id}
    where = ["entity_id = :entity_id", "deleted_at IS NULL"]
    if employee and employee.get("id"):
        params["employee_id"] = employee["id"]
        where.append("employee_id = :employee_id")
    status_rows = _rows(
        db.execute(
            text(
                f"""
                SELECT status, COUNT(*)::int AS count
                FROM payroll_leave_applications
                WHERE {" AND ".join(where)}
                GROUP BY status
                """
            ),
            params,
        )
    )
    count_by_status = {_normalize_token(row.get("status")): int(row.get("count") or 0) for row in status_rows}
    totals = {
        "available_leave": sum(_parse_number(row.get("available_balance"), 0) for row in balances),
        "pending_leave": sum(_parse_number(row.get("pending_leave"), 0) for row in balances),
        "used_leave": sum(_parse_number(row.get("used_leave"), 0) for row in balances),
        "lop_days": sum(_parse_number(row.get("lop_days"), 0) for row in balances),
    }
    db.commit()
    return {
        "success": True,
        "data": {
            "role": "admin" if is_admin else "user",
            "cards": {
                **totals,
                "total_leave_requests": sum(count_by_status.values()),
                "pending_requests": count_by_status.get("pending", 0),
                "approved_requests": count_by_status.get("approved", 0),
                "rejected_requests": count_by_status.get("rejected", 0),
                "cancelled_requests": count_by_status.get("cancelled", 0),
            },
            "balances": [_serialize_leave_row(row) for row in balances],
        },
    }

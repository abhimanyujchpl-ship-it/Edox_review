from __future__ import annotations

from datetime import date, datetime
import json
import re
from typing import Any

from fastapi import HTTPException, status
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.core.security import LocalAuthUser
from app.modules.payroll.access import require_payroll_access_context


SALARY_ADVICE_FORBIDDEN_MESSAGE = "You do not have permission to access this payroll resource."
YYYY_MM_RE = re.compile(r"^\d{4}-(0[1-9]|1[0-2])$")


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


def _nullable_string(raw: Any) -> str | None:
    if raw is None:
        return None
    value = str(raw).strip()
    return value or None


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


def _json_dumps(raw: Any) -> str:
    return json.dumps(raw, default=str)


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


def _number(raw: Any) -> float:
    if raw is None or raw == "":
        return 0.0
    try:
        value = float(str(raw).strip())
    except (TypeError, ValueError):
        return 0.0
    return value if value == value and value not in {float("inf"), float("-inf")} else 0.0


def _raise_month_validation(error: str) -> None:
    raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail={"message": error, "errors": {"payroll_month": error}})


def _validate_month(raw: Any) -> str:
    payroll_month = _nullable_string(raw)
    if not payroll_month:
        _raise_month_validation("Payroll month is required.")
    if not YYYY_MM_RE.match(payroll_month):
        _raise_month_validation("Payroll month must be in YYYY-MM format.")
    return payroll_month


def _assert_entity_exists(db: Session, entity_id: int) -> None:
    exists = _rows(db.execute(text("SELECT 1 FROM companies WHERE id = :entity_id LIMIT 1"), {"entity_id": entity_id}))
    if not exists:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Selected entity does not exist.")


def _require_salary_advice_admin(db: Session, user: LocalAuthUser, entity_id: int | None) -> int:
    normalized_entity_id, context = require_payroll_access_context(db, user, entity_id)
    if context.get("role_category") != "admin":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=SALARY_ADVICE_FORBIDDEN_MESSAGE)
    return normalized_entity_id


def _serialize_line(row: dict[str, Any] | None) -> dict[str, Any] | None:
    if not row:
        return None
    data = dict(row)
    for field in (
        "pay_days",
        "lop_days",
        "earnings_placeholder",
        "deductions_placeholder",
        "reimbursements",
        "loan_advance_recovery_placeholder",
        "draft_net_payable_placeholder",
    ):
        data[field] = _number(data.get(field))
    data["payload"] = _json_dict(data.get("payload"))
    data["created_at"] = _iso_datetime(data.get("created_at"))
    data["updated_at"] = _iso_datetime(data.get("updated_at"))
    return data


def _serialize_batch(row: dict[str, Any] | None, lines: list[dict[str, Any]] | None = None) -> dict[str, Any] | None:
    if not row:
        return None
    data = dict(row)
    data["payload"] = _json_dict(data.get("payload"))
    data["lines"] = lines or []
    data["created_at"] = _iso_datetime(data.get("created_at"))
    data["updated_at"] = _iso_datetime(data.get("updated_at"))
    data["deleted_at"] = _iso_datetime(data.get("deleted_at"))
    return data


def _load_batch_with_lines(db: Session, entity_id: int, batch_id: int) -> dict[str, Any] | None:
    batch_rows = _rows(
        db.execute(
            text(
                """
                SELECT *
                FROM payroll_salary_advice_batches
                WHERE id = :batch_id
                  AND entity_id = :entity_id
                  AND deleted_at IS NULL
                LIMIT 1
                """
            ),
            {"batch_id": batch_id, "entity_id": entity_id},
        )
    )
    if not batch_rows:
        return None
    line_rows = _rows(
        db.execute(
            text(
                """
                SELECT *
                FROM payroll_salary_advice_lines
                WHERE batch_id = :batch_id
                  AND entity_id = :entity_id
                ORDER BY employee_name ASC, id ASC
                """
            ),
            {"batch_id": batch_id, "entity_id": entity_id},
        )
    )
    return _serialize_batch(batch_rows[0], [_serialize_line(row) for row in line_rows])


def list_salary_advice_batches(
    db: Session,
    user: LocalAuthUser,
    *,
    entity_id: int | None,
    month: str | None = None,
) -> dict[str, Any]:
    normalized_entity_id = _require_salary_advice_admin(db, user, entity_id)
    _assert_entity_exists(db, normalized_entity_id)
    params: dict[str, Any] = {"entity_id": normalized_entity_id}
    where = ["entity_id = :entity_id", "deleted_at IS NULL"]
    if month:
        params["month"] = str(month)
        where.append("payroll_month = :month")
    batch_rows = _rows(
        db.execute(
            text(
                f"""
                SELECT *
                FROM payroll_salary_advice_batches
                WHERE {" AND ".join(where)}
                ORDER BY updated_at DESC, id DESC
                """
            ),
            params,
        )
    )
    batches = [_serialize_batch(row) for row in batch_rows]
    active_batch = _load_batch_with_lines(db, normalized_entity_id, int(batch_rows[0]["id"])) if batch_rows else None
    return {"success": True, "data": {"batches": batches, "active_batch": active_batch}}


def generate_draft_salary_advice(db: Session, user: LocalAuthUser, *, payload: dict[str, Any]) -> dict[str, Any]:
    entity_id = _require_salary_advice_admin(db, user, _parse_positive_int(payload.get("entity_id")))
    _assert_entity_exists(db, entity_id)
    payroll_month = _validate_month(payload.get("payroll_month"))
    department = _nullable_string(payload.get("department"))
    employee_group = _nullable_string(payload.get("employee_group"))
    params: dict[str, Any] = {"entity_id": entity_id}
    where = ["entity_id = :entity_id", "master_type = 'employee'", "deleted_at IS NULL", "is_active = TRUE"]
    if department:
        params["department"] = department
        where.append("payload->>'department' = :department")
    employee_rows = _rows(
        db.execute(
            text(
                f"""
                SELECT id, record_code, display_name, payload
                FROM payroll_master_records
                WHERE {" AND ".join(where)}
                ORDER BY display_name ASC, id ASC
                """
            ),
            params,
        )
    )

    user_id = _parse_positive_int(getattr(user, "id", None))
    batch_rows = _rows(
        db.execute(
            text(
                """
                INSERT INTO payroll_salary_advice_batches (
                  entity_id, payroll_month, department, employee_group, status, payload, created_by, updated_by
                )
                VALUES (
                  :entity_id, :payroll_month, :department, :employee_group, 'draft', CAST(:payload AS jsonb), :user_id, :user_id
                )
                RETURNING *
                """
            ),
            {
                "entity_id": entity_id,
                "payroll_month": payroll_month,
                "department": department,
                "employee_group": employee_group,
                "payload": _json_dumps(
                    {
                        "note": "Draft salary advice only. Final payout, payslip, and statutory filing are not triggered.",
                        "generated_from": ["employee_master", "salary_structure", "attendance_summary", "approved_inputs"],
                    }
                ),
                "user_id": user_id,
            },
        )
    )
    batch_id = _parse_positive_int(batch_rows[0].get("id") if batch_rows else None)
    if not batch_id:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Salary advice batch could not be created.")

    for employee in employee_rows:
        employee_payload = _json_dict(employee.get("payload"))
        db.execute(
            text(
                """
                INSERT INTO payroll_salary_advice_lines (
                  batch_id, entity_id, employee_id, employee_code, employee_name, department, designation,
                  pay_days, lop_days, earnings_placeholder, deductions_placeholder, reimbursements,
                  loan_advance_recovery_placeholder, draft_net_payable_placeholder, status, payload
                )
                VALUES (
                  :batch_id, :entity_id, :employee_id, :employee_code, :employee_name, :department, :designation,
                  :pay_days, :lop_days, 0, 0, 0, 0, 0, 'draft_advice', CAST(:payload AS jsonb)
                )
                """
            ),
            {
                "batch_id": batch_id,
                "entity_id": entity_id,
                "employee_id": _parse_positive_int(employee.get("id")),
                "employee_code": _nullable_string(employee.get("record_code")),
                "employee_name": _nullable_string(employee.get("display_name") or employee_payload.get("display_name") or employee_payload.get("employee_name")),
                "department": _nullable_string(employee_payload.get("department")),
                "designation": _nullable_string(employee_payload.get("designation")),
                "pay_days": _number(employee_payload.get("pay_days")),
                "lop_days": _number(employee_payload.get("lop_days")),
                "payload": _json_dumps(
                    {
                        "source_employee_payload": employee_payload,
                        "draft_note": "Values are editable placeholders. Salary calculation is intentionally not finalized in Phase 2.",
                    }
                ),
            },
        )

    db.commit()
    return {"success": True, "data": _load_batch_with_lines(db, entity_id, batch_id), "message": "Draft salary advice generated successfully."}


def save_draft_salary_advice(
    db: Session,
    user: LocalAuthUser,
    *,
    entity_id: int | None,
    batch_id: int,
    lines: Any,
) -> dict[str, Any]:
    normalized_entity_id = _require_salary_advice_admin(db, user, entity_id)
    batch = _load_batch_with_lines(db, normalized_entity_id, batch_id)
    if not batch:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Salary advice batch not found.")

    user_id = _parse_positive_int(getattr(user, "id", None))
    db.execute(
        text(
            """
            UPDATE payroll_salary_advice_batches
            SET status = 'draft',
                payload = COALESCE(payload, '{}'::jsonb) || CAST(:payload AS jsonb),
                updated_by = :user_id,
                updated_at = NOW()
            WHERE id = :batch_id
              AND entity_id = :entity_id
              AND deleted_at IS NULL
            """
        ),
        {"payload": _json_dumps({"last_action": "save_draft"}), "user_id": user_id, "batch_id": batch_id, "entity_id": normalized_entity_id},
    )

    for line in lines if isinstance(lines, list) else []:
        line_id = _parse_positive_int((line or {}).get("id"))
        if not line_id:
            continue
        db.execute(
            text(
                """
                UPDATE payroll_salary_advice_lines
                SET pay_days = :pay_days,
                    lop_days = :lop_days,
                    earnings_placeholder = :earnings_placeholder,
                    deductions_placeholder = :deductions_placeholder,
                    reimbursements = :reimbursements,
                    loan_advance_recovery_placeholder = :loan_advance_recovery_placeholder,
                    draft_net_payable_placeholder = :draft_net_payable_placeholder,
                    status = 'draft_advice',
                    payload = COALESCE(payload, '{}'::jsonb) || CAST(:payload AS jsonb),
                    updated_at = NOW()
                WHERE id = :line_id
                  AND batch_id = :batch_id
                  AND entity_id = :entity_id
                """
            ),
            {
                "pay_days": _number(line.get("pay_days")),
                "lop_days": _number(line.get("lop_days")),
                "earnings_placeholder": _number(line.get("earnings_placeholder")),
                "deductions_placeholder": _number(line.get("deductions_placeholder")),
                "reimbursements": _number(line.get("reimbursements")),
                "loan_advance_recovery_placeholder": _number(line.get("loan_advance_recovery_placeholder")),
                "draft_net_payable_placeholder": _number(line.get("draft_net_payable_placeholder")),
                "payload": _json_dumps({"manual_adjustment_remarks": line.get("manual_adjustment_remarks") or None}),
                "line_id": line_id,
                "batch_id": batch_id,
                "entity_id": normalized_entity_id,
            },
        )

    db.commit()
    return {"success": True, "data": _load_batch_with_lines(db, normalized_entity_id, batch_id), "message": "Draft salary advice saved successfully."}


def lock_draft_salary_advice(
    db: Session,
    user: LocalAuthUser,
    *,
    entity_id: int | None,
    batch_id: int,
) -> dict[str, Any]:
    normalized_entity_id = _require_salary_advice_admin(db, user, entity_id)
    user_id = _parse_positive_int(getattr(user, "id", None))
    updated_rows = _rows(
        db.execute(
            text(
                """
                UPDATE payroll_salary_advice_batches
                SET status = 'locked_for_review',
                    payload = COALESCE(payload, '{}'::jsonb) || CAST(:payload AS jsonb),
                    updated_by = :user_id,
                    updated_at = NOW()
                WHERE id = :batch_id
                  AND entity_id = :entity_id
                  AND deleted_at IS NULL
                RETURNING *
                """
            ),
            {
                "payload": _json_dumps(
                    {
                        "last_action": "lock_draft_for_review",
                        "note": "Draft locked for review only. Final payout is still not triggered.",
                    }
                ),
                "user_id": user_id,
                "batch_id": batch_id,
                "entity_id": normalized_entity_id,
            },
        )
    )
    if not updated_rows:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Salary advice batch not found.")
    db.execute(
        text(
            """
            UPDATE payroll_salary_advice_lines
            SET status = 'locked_for_review',
                updated_at = NOW()
            WHERE batch_id = :batch_id
              AND entity_id = :entity_id
            """
        ),
        {"batch_id": batch_id, "entity_id": normalized_entity_id},
    )
    db.commit()
    return {"success": True, "data": _load_batch_with_lines(db, normalized_entity_id, batch_id), "message": "Draft salary advice locked for review successfully."}

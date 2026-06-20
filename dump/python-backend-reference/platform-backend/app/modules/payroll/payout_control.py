from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
import json
import re
from typing import Any

from fastapi import HTTPException, status
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.core.security import LocalAuthUser
from app.modules.payroll.access import require_payroll_access_context


PAYOUT_FORBIDDEN_MESSAGE = "You do not have permission to access this payroll resource."
INDIA_TIMEZONE = timezone(timedelta(hours=5, minutes=30))
YYYY_MM_DD_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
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


def _integer(raw: Any) -> int:
    value = _parse_positive_int(raw)
    return value or 0


def _nullable_string(raw: Any) -> str | None:
    if raw is None:
        return None
    value = str(raw).strip()
    return value or None


def _current_india_date() -> str:
    return datetime.now(INDIA_TIMEZONE).date().isoformat()


def _parse_int_list(raw: Any) -> list[int]:
    values = raw if isinstance(raw, list) else []
    result: list[int] = []
    for item in values:
        value = _parse_positive_int(item)
        if value and value not in result:
            result.append(value)
    return result


def _raise_validation(errors: dict[str, str], message: str = "Please fix the validation errors.") -> None:
    if errors:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail={"message": message, "errors": errors})


def _assert_entity_exists(db: Session, entity_id: int) -> None:
    exists = _rows(db.execute(text("SELECT 1 FROM companies WHERE id = :entity_id LIMIT 1"), {"entity_id": entity_id}))
    if not exists:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Selected entity does not exist.")


def _require_payout_admin(db: Session, user: LocalAuthUser, entity_id: int | None) -> int:
    normalized_entity_id, context = require_payroll_access_context(db, user, entity_id)
    if context.get("role_category") != "admin":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=PAYOUT_FORBIDDEN_MESSAGE)
    return normalized_entity_id


def _serialize_line(row: dict[str, Any] | None) -> dict[str, Any] | None:
    if not row:
        return None
    data = dict(row)
    data["net_payable"] = _number(data.get("net_payable"))
    data["payload"] = _json_dict(data.get("payload"))
    data["created_at"] = _iso_datetime(data.get("created_at"))
    data["updated_at"] = _iso_datetime(data.get("updated_at"))
    return data


def _serialize_batch(row: dict[str, Any] | None, lines: list[dict[str, Any]] | None = None) -> dict[str, Any] | None:
    if not row:
        return None
    data = dict(row)
    data["total_employees"] = _integer(data.get("total_employees"))
    data["total_net_payable"] = _number(data.get("total_net_payable"))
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
                FROM payroll_payout_batches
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
                FROM payroll_payout_lines
                WHERE payout_batch_id = :batch_id
                  AND entity_id = :entity_id
                ORDER BY employee_name ASC, id ASC
                """
            ),
            {"batch_id": batch_id, "entity_id": entity_id},
        )
    )
    return _serialize_batch(batch_rows[0], [_serialize_line(row) for row in line_rows])


def _recalculate_batch(db: Session, entity_id: int, batch_id: int) -> None:
    rows = _rows(
        db.execute(
            text(
                """
                SELECT COUNT(*)::integer AS total_employees,
                       COALESCE(SUM(net_payable), 0)::numeric AS total_net_payable,
                       COUNT(*) FILTER (WHERE status = 'paid')::integer AS paid_count,
                       COUNT(*) FILTER (WHERE status = 'held')::integer AS held_count,
                       COUNT(*) FILTER (WHERE status = 'failed')::integer AS failed_count
                FROM payroll_payout_lines
                WHERE payout_batch_id = :batch_id
                  AND entity_id = :entity_id
                """
            ),
            {"batch_id": batch_id, "entity_id": entity_id},
        )
    )
    summary = rows[0] if rows else {}
    total_employees = _integer(summary.get("total_employees"))
    total_net_payable = _number(summary.get("total_net_payable"))
    status_value = "approved"
    if total_employees > 0 and _integer(summary.get("paid_count")) == total_employees:
        status_value = "paid"
    elif _integer(summary.get("held_count")) > 0:
        status_value = "held"
    elif _integer(summary.get("failed_count")) > 0:
        status_value = "failed"

    db.execute(
        text(
            """
            UPDATE payroll_payout_batches
            SET total_employees = :total_employees,
                total_net_payable = :total_net_payable,
                status = CASE WHEN status IN ('approved', 'held', 'paid', 'failed') THEN :status ELSE status END,
                updated_at = NOW()
            WHERE id = :batch_id
              AND entity_id = :entity_id
            """
        ),
        {
            "total_employees": total_employees,
            "total_net_payable": total_net_payable,
            "status": status_value,
            "batch_id": batch_id,
            "entity_id": entity_id,
        },
    )


def list_payout_batches(
    db: Session,
    user: LocalAuthUser,
    *,
    entity_id: int | None,
    month: str | None = None,
) -> dict[str, Any]:
    normalized_entity_id = _require_payout_admin(db, user, entity_id)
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
                FROM payroll_payout_batches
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


def create_payout_from_salary_advice(
    db: Session,
    user: LocalAuthUser,
    *,
    entity_id: int | None,
    payroll_month: Any,
) -> dict[str, Any]:
    normalized_entity_id = _require_payout_admin(db, user, entity_id)
    payroll_month_text = _nullable_string(payroll_month)
    if not payroll_month_text or not YYYY_MM_RE.match(payroll_month_text):
        _raise_validation(
            {"payroll_month": "Payroll month must be in YYYY-MM format."},
            "Payroll month is required.",
        )

    advice_rows = _rows(
        db.execute(
            text(
                """
                SELECT *
                FROM payroll_salary_advice_batches
                WHERE entity_id = :entity_id
                  AND payroll_month = :payroll_month
                  AND status = 'locked_for_review'
                  AND deleted_at IS NULL
                ORDER BY updated_at DESC, id DESC
                LIMIT 1
                """
            ),
            {"entity_id": normalized_entity_id, "payroll_month": payroll_month_text},
        )
    )
    if not advice_rows:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Locked draft salary advice is required before payout creation.",
        )
    advice_batch = advice_rows[0]
    advice_batch_id = _parse_positive_int(advice_batch.get("id"))

    line_rows = _rows(
        db.execute(
            text(
                """
                SELECT *
                FROM payroll_salary_advice_lines
                WHERE entity_id = :entity_id
                  AND batch_id = :batch_id
                ORDER BY employee_name ASC, id ASC
                """
            ),
            {"entity_id": normalized_entity_id, "batch_id": advice_batch_id},
        )
    )
    if not line_rows:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Salary advice has no lines to create payout.")

    user_id = _parse_positive_int(getattr(user, "id", None))
    total_net_payable = sum(_number(line.get("draft_net_payable_placeholder")) for line in line_rows)
    inserted_batch_rows = _rows(
        db.execute(
            text(
                """
                INSERT INTO payroll_payout_batches (
                  entity_id, salary_advice_batch_id, payroll_month, status, total_employees, total_net_payable,
                  payload, created_by, updated_by
                )
                VALUES (
                  :entity_id, :salary_advice_batch_id, :payroll_month, 'draft', :total_employees, :total_net_payable,
                  CAST(:payload AS jsonb), :user_id, :user_id
                )
                RETURNING *
                """
            ),
            {
                "entity_id": normalized_entity_id,
                "salary_advice_batch_id": advice_batch_id,
                "payroll_month": payroll_month_text,
                "total_employees": len(line_rows),
                "total_net_payable": total_net_payable,
                "payload": _json_dumps({"note": "Payout control batch only. No bank transfer is triggered."}),
                "user_id": user_id,
            },
        )
    )
    payout_batch_id = _parse_positive_int(inserted_batch_rows[0].get("id") if inserted_batch_rows else None)
    if not payout_batch_id:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Payout batch could not be created.")

    for line in line_rows:
        db.execute(
            text(
                """
                INSERT INTO payroll_payout_lines (
                  payout_batch_id, entity_id, salary_advice_line_id, employee_id, employee_code, employee_name,
                  department, designation, net_payable, status, payload, created_by, updated_by
                )
                VALUES (
                  :payout_batch_id, :entity_id, :salary_advice_line_id, :employee_id, :employee_code, :employee_name,
                  :department, :designation, :net_payable, 'draft', CAST(:payload AS jsonb), :user_id, :user_id
                )
                """
            ),
            {
                "payout_batch_id": payout_batch_id,
                "entity_id": normalized_entity_id,
                "salary_advice_line_id": _parse_positive_int(line.get("id")),
                "employee_id": _parse_positive_int(line.get("employee_id")),
                "employee_code": _nullable_string(line.get("employee_code")),
                "employee_name": _nullable_string(line.get("employee_name")),
                "department": _nullable_string(line.get("department")),
                "designation": _nullable_string(line.get("designation")),
                "net_payable": _number(line.get("draft_net_payable_placeholder")),
                "payload": _json_dumps({"salary_advice_line": line}),
                "user_id": user_id,
            },
        )

    db.commit()
    return {
        "success": True,
        "data": _load_batch_with_lines(db, normalized_entity_id, payout_batch_id),
        "message": "Payout batch created from locked draft salary advice.",
    }


def approve_payout_batch(
    db: Session,
    user: LocalAuthUser,
    *,
    entity_id: int | None,
    batch_id: int,
) -> dict[str, Any]:
    normalized_entity_id = _require_payout_admin(db, user, entity_id)
    _assert_entity_exists(db, normalized_entity_id)
    updated_rows = _rows(
        db.execute(
            text(
                """
                UPDATE payroll_payout_batches
                SET status = 'approved',
                    updated_by = :user_id,
                    updated_at = NOW()
                WHERE id = :batch_id
                  AND entity_id = :entity_id
                  AND deleted_at IS NULL
                  AND status NOT IN ('paid', 'cancelled')
                RETURNING *
                """
            ),
            {"user_id": _parse_positive_int(getattr(user, "id", None)), "batch_id": batch_id, "entity_id": normalized_entity_id},
        )
    )
    if not updated_rows:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Payout batch not found or cannot be approved.")

    db.execute(
        text(
            """
            UPDATE payroll_payout_lines
            SET status = CASE WHEN status = 'held' THEN status ELSE 'approved' END,
                updated_by = :user_id,
                updated_at = NOW()
            WHERE payout_batch_id = :batch_id
              AND entity_id = :entity_id
            """
        ),
        {"user_id": _parse_positive_int(getattr(user, "id", None)), "batch_id": batch_id, "entity_id": normalized_entity_id},
    )
    db.commit()
    return {"success": True, "data": _load_batch_with_lines(db, normalized_entity_id, batch_id), "message": "Payout approved successfully."}


def update_payout_hold_status(
    db: Session,
    user: LocalAuthUser,
    *,
    entity_id: int | None,
    batch_id: int,
    line_id: int | None = None,
    release: bool = False,
    remarks: str | None = None,
) -> dict[str, Any]:
    normalized_entity_id = _require_payout_admin(db, user, entity_id)
    _assert_entity_exists(db, normalized_entity_id)
    target_status = "approved" if release else "held"
    params: dict[str, Any] = {
        "status": target_status,
        "payment_remarks": str(remarks).strip() if remarks is not None and str(remarks).strip() else None,
        "user_id": _parse_positive_int(getattr(user, "id", None)),
        "batch_id": batch_id,
        "entity_id": normalized_entity_id,
    }
    where = ["payout_batch_id = :batch_id", "entity_id = :entity_id", "status <> 'paid'"]
    if line_id:
        params["line_id"] = line_id
        where.append("id = :line_id")

    db.execute(
        text(
            f"""
            UPDATE payroll_payout_lines
            SET status = :status,
                payment_remarks = COALESCE(:payment_remarks, payment_remarks),
                updated_by = :user_id,
                updated_at = NOW()
            WHERE {" AND ".join(where)}
            """
        ),
        params,
    )
    _recalculate_batch(db, normalized_entity_id, batch_id)
    db.commit()
    return {
        "success": True,
        "data": _load_batch_with_lines(db, normalized_entity_id, batch_id),
        "message": "Payout hold released successfully." if release else "Payout hold updated successfully.",
    }


def record_payout_payment(
    db: Session,
    user: LocalAuthUser,
    *,
    entity_id: int | None,
    batch_id: int,
    payment_mode: Any,
    payment_date: Any,
    payment_reference: Any = None,
    payment_remarks: Any = None,
    line_ids: Any = None,
) -> dict[str, Any]:
    normalized_entity_id = _require_payout_admin(db, user, entity_id)
    payment_mode_text = _nullable_string(payment_mode)
    payment_date_text = _nullable_string(payment_date)
    if not payment_mode_text or not payment_date_text:
        _raise_validation(
            {"payment_mode": "Payment mode is required.", "payment_date": "Payment date is required."},
            "Payment mode and payment date are required.",
        )
    if not YYYY_MM_DD_RE.match(payment_date_text):
        _raise_validation({"payment_date": "Enter a valid date."})
    if payment_date_text > _current_india_date():
        _raise_validation({"payment_date": "Future dates are not allowed."})

    batch = _load_batch_with_lines(db, normalized_entity_id, batch_id)
    if not batch:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Payout batch not found.")
    if str(batch.get("status") or "").strip().lower() not in {"approved", "held", "failed"}:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Payout must be approved before recording payment.")

    requested_line_ids = _parse_int_list(line_ids)
    eligible_lines = [
        line
        for line in batch.get("lines", [])
        if str(line.get("status") or "").strip().lower() not in {"paid", "held"}
        and (not requested_line_ids or _parse_positive_int(line.get("id")) in requested_line_ids)
    ]
    if not eligible_lines:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="No eligible payout lines are available for payment. Release held lines before marking paid.",
        )

    user_id = _parse_positive_int(getattr(user, "id", None))
    payment_reference_text = _nullable_string(payment_reference)
    payment_remarks_text = _nullable_string(payment_remarks)
    for line in eligible_lines:
        line_id = _parse_positive_int(line.get("id"))
        if not line_id:
            continue
        db.execute(
            text(
                """
                UPDATE payroll_payout_lines
                SET status = 'paid',
                    payment_mode = :payment_mode,
                    payment_date = :payment_date,
                    payment_reference = :payment_reference,
                    payment_remarks = :payment_remarks,
                    updated_by = :user_id,
                    updated_at = NOW()
                WHERE id = :line_id
                  AND entity_id = :entity_id
                """
            ),
            {
                "payment_mode": payment_mode_text,
                "payment_date": payment_date_text,
                "payment_reference": payment_reference_text,
                "payment_remarks": payment_remarks_text,
                "user_id": user_id,
                "line_id": line_id,
                "entity_id": normalized_entity_id,
            },
        )
        db.execute(
            text(
                """
                INSERT INTO payroll_payment_records (
                  entity_id, payout_batch_id, payout_line_id, employee_id, employee_code, employee_name,
                  payroll_month, payment_mode, payment_date, payment_reference, amount, status, payload, created_by, updated_by
                )
                VALUES (
                  :entity_id, :batch_id, :line_id, :employee_id, :employee_code, :employee_name,
                  :payroll_month, :payment_mode, :payment_date, :payment_reference, :amount, 'paid', CAST(:payload AS jsonb), :user_id, :user_id
                )
                """
            ),
            {
                "entity_id": normalized_entity_id,
                "batch_id": batch_id,
                "line_id": line_id,
                "employee_id": _parse_positive_int(line.get("employee_id")),
                "employee_code": _nullable_string(line.get("employee_code")),
                "employee_name": _nullable_string(line.get("employee_name")),
                "payroll_month": batch.get("payroll_month"),
                "payment_mode": payment_mode_text,
                "payment_date": payment_date_text,
                "payment_reference": payment_reference_text,
                "amount": _number(line.get("net_payable")),
                "payload": _json_dumps({"payment_remarks": payment_remarks_text}),
                "user_id": user_id,
            },
        )

    _recalculate_batch(db, normalized_entity_id, batch_id)
    db.commit()
    return {"success": True, "data": _load_batch_with_lines(db, normalized_entity_id, batch_id), "message": "Payment status recorded successfully."}

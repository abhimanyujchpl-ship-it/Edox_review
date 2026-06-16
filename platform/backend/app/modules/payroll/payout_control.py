from __future__ import annotations

from datetime import date, datetime
import json
from typing import Any

from fastapi import HTTPException, status
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.core.security import LocalAuthUser
from app.modules.payroll.access import require_payroll_access_context


PAYOUT_FORBIDDEN_MESSAGE = "You do not have permission to access this payroll resource."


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

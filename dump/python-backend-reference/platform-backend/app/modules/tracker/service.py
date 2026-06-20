from __future__ import annotations

from datetime import datetime
from decimal import Decimal
import re
from typing import Any
from uuid import uuid4

from fastapi import HTTPException, status
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.core.security import LocalAuthUser

TRACKER_MODULES = [
    {"key": "rent", "summary_key": "rent", "label": "Rent"},
    {"key": "insurance", "summary_key": "insurance", "label": "Insurance"},
    {"key": "prepaid-expenses", "summary_key": "prepaidExpenses", "label": "Prepaid Expenses"},
    {"key": "loans", "summary_key": "loans", "label": "Loans"},
    {"key": "investments", "summary_key": "investments", "label": "Investments"},
    {"key": "deposits", "summary_key": "deposits", "label": "Deposits"},
    {"key": "share-capital", "summary_key": "shareCapital", "label": "Share Capital"},
    {"key": "provisions", "summary_key": "provisions", "label": "Provisions"},
]

UUID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$", re.IGNORECASE)


def _rows(result: Any) -> list[dict[str, Any]]:
    mappings = result.mappings()
    if hasattr(mappings, "all"):
        return [dict(row) for row in mappings.all()]
    return [dict(row) for row in mappings]


def _number(value: Any) -> int | float:
    if value is None:
        return 0
    if isinstance(value, bool):
        return int(value)
    if isinstance(value, int):
        return value
    if isinstance(value, float):
        return value
    if isinstance(value, Decimal):
        value = float(value)
        return int(value) if value.is_integer() else value
    try:
        numeric = float(value)
    except (TypeError, ValueError):
        return 0
    return int(numeric) if numeric.is_integer() else numeric


def _date_string(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, datetime):
        return value.isoformat()
    return str(value)


def _license_id(user: LocalAuthUser) -> int:
    raw = getattr(user, "license_id", None) or getattr(user, "workspace_id", None)
    try:
        value = int(raw)
    except (TypeError, ValueError):
        value = 0
    if value <= 0:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="license_id context is required")
    return value


def _require_entity_id(entity_id: str | None) -> str:
    normalized = (entity_id or "").strip()
    if not normalized:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="entity_id is required")
    if not UUID_RE.match(normalized):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="entity_id must be a valid UUID")
    return normalized


def can_manage_tracker_entities(user: LocalAuthUser) -> bool:
    role = str(getattr(user, "role", "") or "").strip().lower()
    workspace_role = str(getattr(user, "workspace_role", "") or "").strip().lower()
    return (
        role in {"license_owner", "admin", "super_admin", "master_admin"}
        or workspace_role in {"owner", "admin", "super_admin"}
        or bool(getattr(user, "is_business_owner", False))
    )


def tracker_health_payload(port: int) -> dict[str, Any]:
    return {"status": "ok", "module": "tracker", "port": port}


def tracker_ping_payload() -> dict[str, str]:
    return {"message": "Tracker backend reachable via platform backend."}


def list_tracker_entities(db: Session, user: LocalAuthUser, *, status_filter: str | None = None) -> list[dict[str, Any]]:
    license_id = _license_id(user)
    normalized_status = (status_filter or "").strip().lower()

    if normalized_status and normalized_status != "all":
        rows = _rows(
            db.execute(
                text(
                    """
                    SELECT *
                    FROM tracker_entities
                    WHERE license_id = :license_id
                      AND lower(trim(coalesce(status, ''))) = :status
                    ORDER BY entity_name ASC
                    """
                ),
                {"license_id": license_id, "status": normalized_status},
            )
        )
    else:
        rows = _rows(
            db.execute(
                text(
                    """
                    SELECT *
                    FROM tracker_entities
                    WHERE license_id = :license_id
                    ORDER BY entity_name ASC
                    """
                ),
                {"license_id": license_id},
            )
        )

    return [
        {
            "id": row.get("id"),
            "license_id": int(row.get("license_id") or 0),
            "entity_name": row.get("entity_name"),
            "entity_code": row.get("entity_code") or "",
            "financial_year": row.get("financial_year") or "",
            "status": row.get("status") or "active",
            "created_by": int(row["created_by"]) if row.get("created_by") is not None else None,
            "created_at": row.get("created_at"),
            "updated_at": row.get("updated_at"),
        }
        for row in rows
    ]


def _normalize_entity_payload(payload: dict[str, Any] | None, *, partial: bool = False) -> dict[str, str]:
    source = payload if isinstance(payload, dict) else {}
    normalized = {
        "entity_name": str(source.get("entity_name") or "").strip(),
        "entity_code": str(source.get("entity_code") or "").strip(),
        "financial_year": str(source.get("financial_year") or "").strip(),
        "status": (str(source.get("status") or "active").strip().lower() or "active"),
    }
    if not partial:
        if not normalized["entity_name"]:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="entity_name is required")
        if normalized["status"] not in {"active", "inactive"}:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="status must be either active or inactive")
        return normalized

    out = {key: normalized[key] for key in normalized.keys() if key in source}
    if "status" in out and out["status"] not in {"active", "inactive"}:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="status must be either active or inactive")
    if not out:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="No valid entity fields provided")
    return out


def _require_entity_management(user: LocalAuthUser) -> None:
    if not can_manage_tracker_entities(user):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only license owner/admin can manage entities")


def create_tracker_entity(db: Session, user: LocalAuthUser, *, payload: dict[str, Any] | None) -> dict[str, Any]:
    _require_entity_management(user)
    license_id = _license_id(user)
    normalized = _normalize_entity_payload(payload, partial=False)
    rows = _rows(
        db.execute(
            text(
                """
                INSERT INTO tracker_entities (id, license_id, entity_name, entity_code, financial_year, status, created_by)
                VALUES (:id, :license_id, :entity_name, :entity_code, :financial_year, :status, :created_by)
                RETURNING *
                """
            ),
            {
                "id": str(uuid4()),
                "license_id": license_id,
                "entity_name": normalized["entity_name"],
                "entity_code": normalized["entity_code"],
                "financial_year": normalized["financial_year"],
                "status": normalized["status"],
                "created_by": getattr(user, "id", None),
            },
        )
    )
    commit = getattr(db, "commit", None)
    if callable(commit):
        commit()
    row = rows[0]
    return {
        "id": row.get("id"),
        "license_id": int(row.get("license_id") or 0),
        "entity_name": row.get("entity_name"),
        "entity_code": row.get("entity_code") or "",
        "financial_year": row.get("financial_year") or "",
        "status": row.get("status") or "active",
        "created_by": int(row["created_by"]) if row.get("created_by") is not None else None,
        "created_at": row.get("created_at"),
        "updated_at": row.get("updated_at"),
    }


def update_tracker_entity(db: Session, user: LocalAuthUser, *, entity_id: str, payload: dict[str, Any] | None) -> dict[str, Any]:
    _require_entity_management(user)
    normalized_entity_id = _require_entity_id(entity_id)
    license_id = _license_id(user)
    patch = _normalize_entity_payload(payload, partial=True)
    existing = _rows(
        db.execute(
            text(
                """
                SELECT *
                FROM tracker_entities
                WHERE id = :entity_id
                  AND license_id = :license_id
                LIMIT 1
                """
            ),
            {"entity_id": normalized_entity_id, "license_id": license_id},
        )
    )
    if not existing:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Entity not found")
    current = existing[0]
    next_values = {
        "entity_name": patch["entity_name"] if "entity_name" in patch else current.get("entity_name"),
        "entity_code": patch["entity_code"] if "entity_code" in patch else current.get("entity_code"),
        "financial_year": patch["financial_year"] if "financial_year" in patch else current.get("financial_year"),
        "status": patch["status"] if "status" in patch else current.get("status"),
    }
    rows = _rows(
        db.execute(
            text(
                """
                UPDATE tracker_entities
                SET entity_name = :entity_name,
                    entity_code = :entity_code,
                    financial_year = :financial_year,
                    status = :status,
                    updated_at = NOW()
                WHERE id = :entity_id
                  AND license_id = :license_id
                RETURNING *
                """
            ),
            {"entity_id": normalized_entity_id, "license_id": license_id, **next_values},
        )
    )
    commit = getattr(db, "commit", None)
    if callable(commit):
        commit()
    row = rows[0]
    return {
        "id": row.get("id"),
        "license_id": int(row.get("license_id") or 0),
        "entity_name": row.get("entity_name"),
        "entity_code": row.get("entity_code") or "",
        "financial_year": row.get("financial_year") or "",
        "status": row.get("status") or "active",
        "created_by": int(row["created_by"]) if row.get("created_by") is not None else None,
        "created_at": row.get("created_at"),
        "updated_at": row.get("updated_at"),
    }


def deactivate_tracker_entity(db: Session, user: LocalAuthUser, *, entity_id: str) -> dict[str, Any]:
    _require_entity_management(user)
    normalized_entity_id = _require_entity_id(entity_id)
    license_id = _license_id(user)
    rows = _rows(
        db.execute(
            text(
                """
                UPDATE tracker_entities
                SET status = 'inactive',
                    updated_at = NOW()
                WHERE id = :entity_id
                  AND license_id = :license_id
                RETURNING *
                """
            ),
            {"entity_id": normalized_entity_id, "license_id": license_id},
        )
    )
    commit = getattr(db, "commit", None)
    if callable(commit):
        commit()
    if not rows:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Entity not found")
    row = rows[0]
    return {
        "id": row.get("id"),
        "license_id": int(row.get("license_id") or 0),
        "entity_name": row.get("entity_name"),
        "entity_code": row.get("entity_code") or "",
        "financial_year": row.get("financial_year") or "",
        "status": row.get("status") or "active",
        "created_by": int(row["created_by"]) if row.get("created_by") is not None else None,
        "created_at": row.get("created_at"),
        "updated_at": row.get("updated_at"),
    }


def assert_tracker_entity_access(db: Session, user: LocalAuthUser, entity_id: str) -> None:
    normalized_entity_id = _require_entity_id(entity_id)
    license_id = _license_id(user)
    rows = _rows(
        db.execute(
            text(
                """
                SELECT 1
                FROM tracker_entities
                WHERE id = :entity_id
                  AND license_id = :license_id
                LIMIT 1
                """
            ),
            {"entity_id": normalized_entity_id, "license_id": license_id},
        )
    )
    if not rows:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Entity not accessible for your license",
        )


def get_tracker_dashboard(db: Session, user: LocalAuthUser, *, entity_id: str | None) -> dict[str, Any]:
    normalized_entity_id = _require_entity_id(entity_id)
    assert_tracker_entity_access(db, user, normalized_entity_id)

    summary: dict[str, dict[str, int | float]] = {}
    for module_item in TRACKER_MODULES:
        if module_item["key"] == "rent":
            rows = _rows(
                db.execute(
                    text(
                        """
                        SELECT
                          COUNT(*)::int AS records,
                          COUNT(*) FILTER (WHERE CURRENT_DATE < start_date OR CURRENT_DATE > end_date)::int AS pending,
                          COALESCE(SUM(rent_per_month), 0)::numeric AS value
                        FROM tracker_rents
                        WHERE entity_id = :entity_id
                        """
                    ),
                    {"entity_id": normalized_entity_id},
                )
            )
        else:
            rows = _rows(
                db.execute(
                    text(
                        """
                        SELECT
                          COUNT(*)::int AS records,
                          COUNT(*) FILTER (WHERE CURRENT_DATE < start_date OR CURRENT_DATE > end_date)::int AS pending,
                          COALESCE(SUM(amount), 0)::numeric AS value
                        FROM tracker_module_records
                        WHERE module_key = :module_key
                          AND entity_id = :entity_id
                        """
                    ),
                    {"module_key": module_item["key"], "entity_id": normalized_entity_id},
                )
            )
        row = rows[0] if rows else {"records": 0, "pending": 0, "value": 0}
        summary[str(module_item["summary_key"])] = {
            "records": int(row.get("records") or 0),
            "pending": int(row.get("pending") or 0),
            "amount": _number(row.get("value")),
        }

    activity_rows: list[dict[str, Any]] = []
    for module_item in TRACKER_MODULES:
        if module_item["key"] == "rent":
            activity_rows.extend(
                _rows(
                    db.execute(
                        text(
                            """
                            SELECT
                              updated_at AS activity_time,
                              'rent'::text AS module_type,
                              CASE WHEN created_at = updated_at THEN 'Rent record created' ELSE 'Rent record updated' END AS action,
                              party_name AS title
                            FROM tracker_rents
                            WHERE entity_id = :entity_id
                            ORDER BY updated_at DESC
                            LIMIT 6
                            """
                        ),
                        {"entity_id": normalized_entity_id},
                    )
                )
            )
            continue

        activity_rows.extend(
            _rows(
                db.execute(
                    text(
                        """
                        SELECT
                          updated_at AS activity_time,
                          CAST(:module_key AS text) AS module_type,
                          CASE WHEN created_at = updated_at THEN :created_action ELSE :updated_action END AS action,
                          COALESCE(
                            row_data->>'partyName',
                            row_data->>'policyNumber',
                            row_data->>'lenderName',
                            row_data->>'investmentParticulars',
                            row_data->>'shareholderName',
                            row_data->>'provisionName',
                            data->>'partyName',
                            data->>'policyNumber',
                            data->>'lenderName',
                            data->>'investmentParticulars',
                            data->>'shareholderName',
                            data->>'provisionName',
                            'Record'
                          ) AS title
                        FROM tracker_module_records
                        WHERE module_key = :module_key
                          AND entity_id = :entity_id
                        ORDER BY updated_at DESC
                        LIMIT 6
                        """
                    ),
                    {
                        "module_key": module_item["key"],
                        "created_action": f"{module_item['label']} record created",
                        "updated_action": f"{module_item['label']} record updated",
                        "entity_id": normalized_entity_id,
                    },
                )
            )
        )

    activity_rows.sort(key=lambda row: _date_string(row.get("activity_time")), reverse=True)
    return {"summary": summary, "activity": activity_rows[:12]}


def get_tracker_tb_mock(db: Session, user: LocalAuthUser, *, entity_id: str | None) -> dict[str, Any]:
    normalized_entity_id = _require_entity_id(entity_id)
    assert_tracker_entity_access(db, user, normalized_entity_id)

    debit_rows = _rows(
        db.execute(
            text(
                """
                SELECT COALESCE(SUM(rent_per_month), 0)::numeric AS total
                FROM tracker_rents
                WHERE entity_id = :entity_id
                UNION ALL
                SELECT COALESCE(SUM(amount), 0)::numeric AS total
                FROM tracker_module_records
                WHERE entity_id = :entity_id
                """
            ),
            {"entity_id": normalized_entity_id},
        )
    )
    credit_rows = _rows(
        db.execute(
            text(
                """
                SELECT COALESCE(SUM(deposit), 0)::numeric AS total
                FROM tracker_rents
                WHERE entity_id = :entity_id
                UNION ALL
                SELECT COALESCE(SUM(amount), 0)::numeric AS total
                FROM tracker_module_records
                WHERE entity_id = :entity_id
                """
            ),
            {"entity_id": normalized_entity_id},
        )
    )

    debit = sum(_number(row.get("total")) for row in debit_rows)
    credit = sum(_number(row.get("total")) for row in credit_rows)
    difference = round(debit - credit, 2)
    return {
        "status": "balanced" if difference == 0 else "unbalanced",
        "totals": {"debit": debit, "credit": credit, "difference": difference},
        "note": "Phase 3 structure for trial-balance validation.",
    }

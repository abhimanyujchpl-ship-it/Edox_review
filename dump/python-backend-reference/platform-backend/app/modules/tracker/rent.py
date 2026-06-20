from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
import json
import math
import re
from typing import Any
from uuid import uuid4

from sqlalchemy import text
from sqlalchemy.orm import Session

from app.core.security import LocalAuthUser
from app.modules.tracker.service import _require_entity_id, assert_tracker_entity_access
from app.modules.tracker.upload_batches import (
    create_upload_batch,
    delete_upload_batch,
    get_upload_batch,
    list_upload_batches as list_module_upload_batches,
)


class RentServiceError(Exception):
    def __init__(self, message: str, status_code: int = 400, details: list[dict[str, Any]] | None = None) -> None:
        super().__init__(message)
        self.message = message
        self.status_code = status_code
        self.details = details or []


def _rows(result: Any) -> list[dict[str, Any]]:
    mappings = result.mappings()
    if hasattr(mappings, "all"):
        return [dict(row) for row in mappings.all()]
    return [dict(row) for row in mappings]


def _rowcount(result: Any) -> int:
    value = getattr(result, "rowcount", None)
    return int(value or 0)


def _commit(db: Session) -> None:
    commit = getattr(db, "commit", None)
    if callable(commit):
        commit()


def _new_uuid() -> str:
    return str(uuid4())


def _normalize_text(value: Any) -> str:
    return str(value or "").strip()


def _to_float(value: Any, fallback: float = 0) -> float:
    candidate = fallback if value in (None, "") else value
    if isinstance(candidate, Decimal):
        candidate = float(candidate)
    try:
        numeric = float(candidate)
    except (TypeError, ValueError):
        numeric = float(fallback)
    return numeric if math.isfinite(numeric) else float(fallback)


def _to_number(value: Any, fallback: float = 0) -> int | float:
    numeric = _to_float(value, fallback)
    return int(numeric) if numeric.is_integer() else numeric


def _date_to_ymd(value: Any) -> str:
    if not value:
        return ""
    if isinstance(value, datetime):
        return value.date().isoformat()
    if isinstance(value, date):
        return value.isoformat()
    return str(value)[:10]


def _normalize_date_input(value: Any) -> str:
    raw = _normalize_text(value)
    if not raw:
        return ""
    if re.match(r"^\d{4}-\d{2}-\d{2}$", raw):
        return raw
    match = re.match(r"^(\d{2})[-/](\d{2})[-/](\d{4})$", raw)
    if match:
        return f"{match.group(3)}-{match.group(2)}-{match.group(1)}"
    match = re.match(r"^(\d{2})[-/](\d{2})[-/](\d{2})$", raw)
    if match:
        return f"20{match.group(3)}-{match.group(2)}-{match.group(1)}"
    return raw


def _pick_field(row: dict[str, Any], candidates: list[str]) -> Any:
    key_map: dict[str, str] = {}
    for key in row.keys():
        normalized = re.sub(r"[^a-z0-9]", "", key.lower())
        key_map[normalized] = key
    for candidate in candidates:
        normalized = re.sub(r"[^a-z0-9]", "", candidate.lower())
        actual = key_map.get(normalized)
        if actual and row.get(actual) is not None and _normalize_text(row.get(actual)) != "":
            return row.get(actual)
    return ""


def _parse_date(value: Any) -> date | None:
    normalized = _normalize_date_input(value)
    if not normalized:
        return None
    try:
        return datetime.fromisoformat(normalized[:10]).date()
    except ValueError:
        return None


def _attachment_list(value: Any) -> list[dict[str, Any]]:
    if isinstance(value, list):
        return [item for item in value if isinstance(item, dict)]
    if isinstance(value, str):
        try:
            parsed = json.loads(value)
        except ValueError:
            return []
        if isinstance(parsed, list):
            return [item for item in parsed if isinstance(item, dict)]
    return []


def _require_rent_entity_access(db: Session, user: LocalAuthUser, entity_id: str | None) -> str:
    normalized_entity_id = _require_entity_id(entity_id)
    assert_tracker_entity_access(db, user, normalized_entity_id)
    return normalized_entity_id


def _derive_renewal_status(start_date: Any, end_date: Any) -> str:
    start = _parse_date(start_date)
    end = _parse_date(end_date)
    if not start or not end:
        return "Renewal Pending"
    today = date.today()
    if today < start:
        return "Upcoming"
    if today > end:
        return "Renewal Pending"
    return "Active"


def _calc_total_rent_amount(record: dict[str, Any]) -> float:
    start = _parse_date(record.get("startDate"))
    end = _parse_date(record.get("endDate"))
    if not start or not end or end < start:
        return 0

    months = max(1, (end.year - start.year) * 12 + (end.month - start.month) + 1)
    monthly = _to_float(record.get("rentPerMonth"))
    increment = _to_float(record.get("incrementPercent"))
    total = 0.0
    for index in range(1, months + 1):
        if index > 1 and (index - 1) % 12 == 0:
            monthly += (monthly * increment) / 100
        total += monthly
    return round(total, 2)


def _canonical_date_key(value: Any) -> str:
    parsed = _parse_date(value)
    return parsed.isoformat() if parsed else ""


def _canonical_text_key(value: Any) -> str:
    return re.sub(r"\s+", " ", _normalize_text(value)).lower()


def _build_composite_key(party_name: Any, start_date: Any, end_date: Any) -> str:
    return f"{_canonical_text_key(party_name)}|{_canonical_date_key(start_date)}|{_canonical_date_key(end_date)}"


def _decorate_rent(record: dict[str, Any]) -> dict[str, Any]:
    return {
        **record,
        "renewalStatus": _derive_renewal_status(record.get("startDate"), record.get("endDate")),
        "totalRentAmount": _calc_total_rent_amount(record),
    }


def _map_rent_row(row: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": row.get("id"),
        "entity_id": row.get("entity_id") or "",
        "partyName": row.get("party_name") or "",
        "address": row.get("address") or "",
        "location": row.get("location") or "",
        "agreementDate": _date_to_ymd(row.get("agreement_date")),
        "startDate": _date_to_ymd(row.get("start_date")),
        "endDate": _date_to_ymd(row.get("end_date")),
        "deposit": _to_number(row.get("deposit")),
        "rentPerMonth": _to_number(row.get("rent_per_month")),
        "incrementPercent": _to_number(row.get("increment_percent")),
        "attachments": _attachment_list(row.get("attachments")),
        "createdAt": row.get("created_at"),
        "updatedAt": row.get("updated_at"),
    }


def _validate_rent_payload(payload: dict[str, Any], *, partial: bool = False) -> None:
    required = [
        "partyName",
        "address",
        "location",
        "agreementDate",
        "startDate",
        "endDate",
        "deposit",
        "rentPerMonth",
        "incrementPercent",
    ]
    if not partial:
        missing = [key for key in required if _normalize_text(payload.get(key)) == ""]
        if missing:
            raise RentServiceError(f"Missing required fields: {', '.join(missing)}", 400)

    if payload.get("startDate") and payload.get("endDate"):
        start = _parse_date(payload.get("startDate"))
        end = _parse_date(payload.get("endDate"))
        if not start or not end or end < start:
            raise RentServiceError("End date must be greater than or equal to start date", 400)


def _normalize_rent_input(payload: dict[str, Any] | None, *, partial: bool = False) -> dict[str, Any]:
    source = payload if isinstance(payload, dict) else {}
    _validate_rent_payload(source, partial=partial)
    normalized = {
        "partyName": _normalize_text(source.get("partyName")),
        "address": _normalize_text(source.get("address")),
        "location": _normalize_text(source.get("location")),
        "agreementDate": _normalize_date_input(source.get("agreementDate")),
        "startDate": _normalize_date_input(source.get("startDate")),
        "endDate": _normalize_date_input(source.get("endDate")),
        "deposit": _to_float(source.get("deposit")),
        "rentPerMonth": _to_float(source.get("rentPerMonth")),
        "incrementPercent": _to_float(source.get("incrementPercent")),
    }
    if not partial:
        return normalized
    return {key: value for key, value in normalized.items() if key in source}


def _normalize_import_rent_row(row: dict[str, Any]) -> dict[str, Any]:
    return _normalize_rent_input(
        {
            "partyName": _pick_field(row, ["partyName", "party name", "name"]),
            "address": _pick_field(row, ["address"]),
            "location": _pick_field(row, ["location", "site", "branch"]),
            "agreementDate": _pick_field(row, ["agreementDate", "agreement date", "agreement_dt", "agreement", "agreemen"]),
            "startDate": _pick_field(row, ["startDate", "start date", "from date", "from"]),
            "endDate": _pick_field(row, ["endDate", "end date", "to date", "to"]),
            "deposit": _pick_field(row, ["deposit", "security deposit"]),
            "rentPerMonth": _pick_field(row, ["rentPerMonth", "rent per month", "monthly rent", "rent"]),
            "incrementPercent": _pick_field(row, ["incrementPercent", "increment percent", "increment %", "increment"]),
        },
        partial=False,
    )


def _get_rent_row(db: Session, entity_id: str, rent_id: str) -> dict[str, Any] | None:
    rows = _rows(
        db.execute(
            text(
                """
                SELECT *
                FROM tracker_rents
                WHERE id = :id
                  AND entity_id = :entity_id
                LIMIT 1
                """
            ),
            {"id": rent_id, "entity_id": entity_id},
        )
    )
    return rows[0] if rows else None


def list_rents(db: Session, user: LocalAuthUser, *, entity_id: str | None) -> list[dict[str, Any]]:
    normalized_entity_id = _require_rent_entity_access(db, user, entity_id)
    rows = _rows(
        db.execute(
            text(
                """
                SELECT *
                FROM tracker_rents
                WHERE entity_id = :entity_id
                ORDER BY updated_at DESC, created_at DESC
                """
            ),
            {"entity_id": normalized_entity_id},
        )
    )
    return [_decorate_rent(_map_rent_row(row)) for row in rows]


def _list_rent_records_raw(db: Session, entity_id: str) -> list[dict[str, Any]]:
    rows = _rows(
        db.execute(
            text(
                """
                SELECT *
                FROM tracker_rents
                WHERE entity_id = :entity_id
                ORDER BY updated_at DESC, created_at DESC
                """
            ),
            {"entity_id": entity_id},
        )
    )
    return [_map_rent_row(row) for row in rows]


def get_rent(db: Session, user: LocalAuthUser, *, entity_id: str | None, rent_id: str) -> dict[str, Any]:
    normalized_entity_id = _require_rent_entity_access(db, user, entity_id)
    row = _get_rent_row(db, normalized_entity_id, rent_id)
    if not row:
        raise RentServiceError("Rent record not found", 404)
    return _decorate_rent(_map_rent_row(row))


def create_rent(db: Session, user: LocalAuthUser, *, entity_id: str | None, payload: dict[str, Any] | None) -> dict[str, Any]:
    normalized_entity_id = _require_rent_entity_access(db, user, entity_id)
    normalized = _normalize_rent_input(payload, partial=False)
    rows = _rows(
        db.execute(
            text(
                """
                INSERT INTO tracker_rents (
                  id, entity_id, party_name, address, location, agreement_date, start_date, end_date,
                  deposit, rent_per_month, increment_percent, attachments
                ) VALUES (
                  :id, :entity_id, :party_name, :address, :location,
                  CAST(:agreement_date AS date), CAST(:start_date AS date), CAST(:end_date AS date),
                  :deposit, :rent_per_month, :increment_percent, CAST(:attachments AS jsonb)
                )
                RETURNING *
                """
            ),
            {
                "id": _new_uuid(),
                "entity_id": normalized_entity_id,
                "party_name": normalized["partyName"],
                "address": normalized["address"],
                "location": normalized["location"],
                "agreement_date": normalized["agreementDate"],
                "start_date": normalized["startDate"],
                "end_date": normalized["endDate"],
                "deposit": normalized["deposit"],
                "rent_per_month": normalized["rentPerMonth"],
                "increment_percent": normalized["incrementPercent"],
                "attachments": json.dumps([]),
            },
        )
    )
    _commit(db)
    return _decorate_rent(_map_rent_row(rows[0]))


def update_rent(
    db: Session,
    user: LocalAuthUser,
    *,
    entity_id: str | None,
    rent_id: str,
    payload: dict[str, Any] | None,
) -> dict[str, Any]:
    normalized_entity_id = _require_rent_entity_access(db, user, entity_id)
    existing_row = _get_rent_row(db, normalized_entity_id, rent_id)
    if not existing_row:
        raise RentServiceError("Rent record not found", 404)

    existing = _map_rent_row(existing_row)
    patch = _normalize_rent_input(payload, partial=True)
    source = payload if isinstance(payload, dict) else {}
    if isinstance(source.get("attachments"), list):
        patch["attachments"] = [item for item in source["attachments"] if isinstance(item, dict)]
    next_record = {**existing, **patch}
    rows = _rows(
        db.execute(
            text(
                """
                UPDATE tracker_rents
                SET party_name = :party_name,
                    address = :address,
                    location = :location,
                    agreement_date = CAST(:agreement_date AS date),
                    start_date = CAST(:start_date AS date),
                    end_date = CAST(:end_date AS date),
                    deposit = :deposit,
                    rent_per_month = :rent_per_month,
                    increment_percent = :increment_percent,
                    attachments = CAST(:attachments AS jsonb),
                    updated_at = NOW()
                WHERE id = :id
                  AND entity_id = :entity_id
                RETURNING *
                """
            ),
            {
                "id": rent_id,
                "entity_id": normalized_entity_id,
                "party_name": next_record["partyName"],
                "address": next_record["address"],
                "location": next_record["location"],
                "agreement_date": next_record["agreementDate"],
                "start_date": next_record["startDate"],
                "end_date": next_record["endDate"],
                "deposit": _to_float(next_record.get("deposit")),
                "rent_per_month": _to_float(next_record.get("rentPerMonth")),
                "increment_percent": _to_float(next_record.get("incrementPercent")),
                "attachments": json.dumps(next_record.get("attachments") if isinstance(next_record.get("attachments"), list) else []),
            },
        )
    )
    _commit(db)
    if not rows:
        raise RentServiceError("Rent record not found", 404)
    return _decorate_rent(_map_rent_row(rows[0]))


def delete_rent(db: Session, user: LocalAuthUser, *, entity_id: str | None, rent_id: str) -> dict[str, str]:
    normalized_entity_id = _require_rent_entity_access(db, user, entity_id)
    result = db.execute(
        text(
            """
            DELETE FROM tracker_rents
            WHERE id = :id
              AND entity_id = :entity_id
            """
        ),
        {"id": rent_id, "entity_id": normalized_entity_id},
    )
    _commit(db)
    if _rowcount(result) <= 0:
        raise RentServiceError("Rent record not found", 404)
    return {"message": "Rent record deleted"}


def add_rent_attachment(
    db: Session,
    user: LocalAuthUser,
    *,
    entity_id: str | None,
    rent_id: str,
    payload: dict[str, Any] | None,
) -> dict[str, Any]:
    normalized_entity_id = _require_rent_entity_access(db, user, entity_id)
    existing_row = _get_rent_row(db, normalized_entity_id, rent_id)
    if not existing_row:
        raise RentServiceError("Rent record not found", 404)

    source = payload if isinstance(payload, dict) else {}
    file_url = _normalize_text(source.get("fileUrl") or source.get("file_url") or source.get("url"))
    if not file_url:
        raise RentServiceError("fileUrl is required for attachment", 400)
    filename = _normalize_text(source.get("filename") or source.get("name") or "attachment") or "attachment"
    existing = _map_rent_row(existing_row)
    next_attachments = [
        *(existing.get("attachments") if isinstance(existing.get("attachments"), list) else []),
        {"id": _new_uuid(), "filename": filename, "file_url": file_url},
    ]
    return update_rent(
        db,
        user,
        entity_id=normalized_entity_id,
        rent_id=rent_id,
        payload={"attachments": next_attachments},
    )


def preview_rent_import(db: Session, user: LocalAuthUser, *, entity_id: str | None, payload: dict[str, Any] | None) -> dict[str, Any]:
    normalized_entity_id = _require_rent_entity_access(db, user, entity_id)
    source = payload if isinstance(payload, dict) else {}
    rows = source.get("rows") if isinstance(source.get("rows"), list) else []
    if not rows:
        raise RentServiceError("rows must be a non-empty array", 400)

    existing_keys = {
        _build_composite_key(row.get("partyName"), row.get("startDate"), row.get("endDate"))
        for row in _list_rent_records_raw(db, normalized_entity_id)
    }
    preview_rows = []
    for index, raw in enumerate(rows):
        row = raw if isinstance(raw, dict) else {}
        try:
            normalized = _normalize_import_rent_row(row)
            key = _build_composite_key(normalized.get("partyName"), normalized.get("startDate"), normalized.get("endDate"))
            preview_rows.append(
                {
                    "rowNumber": index + 2,
                    "status": "existing" if key in existing_keys else "new",
                    "reason": "",
                    "data": normalized,
                }
            )
        except RentServiceError as exc:
            preview_rows.append(
                {
                    "rowNumber": index + 2,
                    "status": "invalid",
                    "reason": exc.message,
                    "data": {
                        "partyName": _normalize_text(_pick_field(row, ["partyName", "party name", "name"])),
                        "address": _normalize_text(_pick_field(row, ["address"])),
                        "location": _normalize_text(_pick_field(row, ["location", "site", "branch"])),
                        "agreementDate": _normalize_date_input(
                            _pick_field(row, ["agreementDate", "agreement date", "agreement_dt", "agreement", "agreemen"])
                        ),
                        "startDate": _normalize_date_input(_pick_field(row, ["startDate", "start date", "from date", "from"])),
                        "endDate": _normalize_date_input(_pick_field(row, ["endDate", "end date", "to date", "to"])),
                        "deposit": _normalize_text(_pick_field(row, ["deposit", "security deposit"])),
                        "rentPerMonth": _normalize_text(_pick_field(row, ["rentPerMonth", "rent per month", "monthly rent", "rent"])),
                        "incrementPercent": _normalize_text(
                            _pick_field(row, ["incrementPercent", "increment percent", "increment %", "increment"])
                        ),
                    },
                }
            )
    return {"total": len(rows), "rows": preview_rows}


def import_rent_rows(db: Session, user: LocalAuthUser, *, entity_id: str | None, payload: dict[str, Any] | None) -> dict[str, Any]:
    normalized_entity_id = _require_rent_entity_access(db, user, entity_id)
    source = payload if isinstance(payload, dict) else {}
    rows = source.get("rows") if isinstance(source.get("rows"), list) else []
    mode = _normalize_text(source.get("mode")).lower() or "overwrite_insert"
    meta = source.get("meta") if isinstance(source.get("meta"), dict) else {}
    if not rows:
        raise RentServiceError("rows must be a non-empty array", 400)

    current = _list_rent_records_raw(db, normalized_entity_id)
    by_composite = {
        _build_composite_key(row.get("partyName"), row.get("startDate"), row.get("endDate")): row
        for row in current
    }
    inserted = 0
    updated = 0
    skipped = 0
    duplicate_rows = 0
    errors: list[dict[str, Any]] = []

    for index, raw in enumerate(rows):
        try:
            row = raw if isinstance(raw, dict) else {}
            normalized = _normalize_import_rent_row(row)
            key = _build_composite_key(normalized.get("partyName"), normalized.get("startDate"), normalized.get("endDate"))
            existing = by_composite.get(key)
            if not existing and mode == "update_only":
                skipped += 1
                continue
            if existing and mode == "insert_only":
                skipped += 1
                duplicate_rows += 1
                continue
            if existing:
                updated_row = update_rent(
                    db,
                    user,
                    entity_id=normalized_entity_id,
                    rent_id=str(existing.get("id")),
                    payload=normalized,
                )
                by_composite[key] = updated_row
                updated += 1
            else:
                created = create_rent(db, user, entity_id=normalized_entity_id, payload=normalized)
                by_composite[key] = created
                inserted += 1
        except Exception as exc:
            skipped += 1
            errors.append({"rowNumber": index + 2, "message": exc.message if isinstance(exc, RentServiceError) else "Invalid row"})

    if inserted == 0 and updated == 0 and errors:
        first = errors[0]
        raise RentServiceError(
            f"Import failed. First row error (row {first['rowNumber']}): {first['message']}",
            400,
            errors[:20],
        )

    failed_rows = len(errors)
    success_rows = inserted + updated
    status_value = "Completed" if failed_rows == 0 else "Failed" if success_rows == 0 else "Partially Completed"
    batch_id = ""
    try:
        batch = create_upload_batch(
            db,
            module_key="rent",
            entity_id=normalized_entity_id,
            payload={
                "fileName": str(meta.get("fileName") or ""),
                "fileType": str(meta.get("fileType") or ""),
                "fileSize": _to_number(meta.get("fileSize")),
                "moduleName": "Rent",
                "uploadedBy": str(meta.get("uploadedBy") or ""),
                "totalRows": len(rows),
                "successRows": success_rows,
                "failedRows": failed_rows,
                "duplicateRows": duplicate_rows,
                "skippedRows": skipped,
                "status": status_value,
                "errorSummary": f"{failed_rows} rows failed validation/import." if failed_rows else "",
                "validationStatus": "Has Errors" if failed_rows else "Validated",
                "sourceRows": rows,
                "failedRowDetails": errors,
                "resultSummary": {
                    "inserted": inserted,
                    "updated": updated,
                    "skipped": skipped,
                    "duplicateRows": duplicate_rows,
                    "mode": mode,
                },
            },
        )
        batch_id = str(batch.get("id") or "")
    except Exception:
        batch_id = ""

    return {
        "mode": mode,
        "inserted": inserted,
        "updated": updated,
        "skipped": skipped,
        "duplicateRows": duplicate_rows,
        "total": len(rows),
        "errors": errors,
        "batchId": batch_id,
    }


def list_rent_upload_batches(db: Session, user: LocalAuthUser, *, entity_id: str | None) -> list[dict[str, Any]]:
    normalized_entity_id = _require_rent_entity_access(db, user, entity_id)
    return list_module_upload_batches(db, module_key="rent", entity_id=normalized_entity_id)


def get_rent_upload_batch(db: Session, user: LocalAuthUser, *, entity_id: str | None, batch_id: str) -> dict[str, Any]:
    normalized_entity_id = _require_rent_entity_access(db, user, entity_id)
    batch = get_upload_batch(db, module_key="rent", entity_id=normalized_entity_id, batch_id=batch_id)
    if not batch:
        raise RentServiceError("Upload batch not found", 404)
    return batch


def delete_rent_upload_batch(db: Session, user: LocalAuthUser, *, entity_id: str | None, batch_id: str) -> dict[str, str]:
    normalized_entity_id = _require_rent_entity_access(db, user, entity_id)
    if not delete_upload_batch(db, module_key="rent", entity_id=normalized_entity_id, batch_id=batch_id):
        raise RentServiceError("Upload batch not found", 404)
    return {"message": "Upload batch deleted"}

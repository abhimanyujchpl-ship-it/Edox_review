from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
import json
import math
import re
from typing import Any, Callable
from uuid import uuid4

from sqlalchemy import text
from sqlalchemy.orm import Session

from app.core.security import LocalAuthUser
from app.modules.tracker.service import _require_entity_id, assert_tracker_entity_access
from app.modules.tracker.upload_batches import (
    create_upload_batch,
    delete_upload_batch,
    get_upload_batch,
    list_upload_batches as list_upload_batch_rows,
)


class TrackerModuleError(Exception):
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


def _to_number(value: Any) -> int | float:
    numeric = _to_float(value)
    return int(numeric) if numeric.is_integer() else numeric


def _json_dict(value: Any) -> dict[str, Any]:
    if isinstance(value, dict):
        return value
    if isinstance(value, str):
        try:
            parsed = json.loads(value)
        except ValueError:
            return {}
        return parsed if isinstance(parsed, dict) else {}
    return {}


def _json_list(value: Any) -> list[Any]:
    if isinstance(value, list):
        return value
    if isinstance(value, str):
        try:
            parsed = json.loads(value)
        except ValueError:
            return []
        return parsed if isinstance(parsed, list) else []
    return []


def _date_to_ymd(value: Any) -> str:
    if not value:
        return ""
    if isinstance(value, datetime):
        return value.date().isoformat()
    if isinstance(value, date):
        return value.isoformat()
    return str(value)[:10]


def _is_iso_date(value: Any) -> bool:
    return bool(re.match(r"^\d{4}-\d{2}-\d{2}$", _normalize_text(value)))


def _normalize_date(value: Any) -> str:
    raw = _normalize_text(value)
    if not raw:
        return ""
    if _is_iso_date(raw):
        return raw
    match = re.match(r"^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})$", raw)
    if match:
        year = f"20{match.group(3)}" if len(match.group(3)) == 2 else match.group(3)
        return f"{year}-{match.group(2).zfill(2)}-{match.group(1).zfill(2)}"
    try:
        parsed = datetime.fromisoformat(raw.replace("Z", "+00:00")).date()
    except ValueError:
        return raw
    return parsed.isoformat()


def _parse_date(value: Any) -> date | None:
    normalized = _normalize_date(value)
    if not normalized:
        return None
    try:
        return datetime.fromisoformat(normalized[:10]).date()
    except ValueError:
        return None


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


def _required_missing(row: dict[str, Any], required: list[str]) -> list[str]:
    return [key for key in required if _normalize_text(row.get(key)) == ""]


def _import_key_insurance(row: dict[str, Any]) -> str:
    return _normalize_text(row.get("policyNumber")).lower()


def _import_key_prepaid(row: dict[str, Any]) -> str:
    return f"{_normalize_text(row.get('invoiceNumber')).lower()}|{_normalize_text(row.get('partyName')).lower()}"


def _import_key_loans(row: dict[str, Any]) -> str:
    return _normalize_text(row.get("loanAccountNumber")).lower()


def _import_key_investments(row: dict[str, Any]) -> str:
    return (
        f"{_normalize_text(row.get('investmentParticulars')).lower()}|"
        f"{_normalize_text(row.get('dateOfInvestment') or row.get('startDate'))}|"
        f"{_normalize_text(row.get('typeOfInvestment')).lower()}"
    )


def _import_key_deposits(row: dict[str, Any]) -> str:
    return (
        f"{_normalize_text(row.get('partyName')).lower()}|"
        f"{_normalize_text(row.get('agreementDate') or row.get('startDate'))}|"
        f"{_normalize_text(row.get('typeOfDeposit')).lower()}"
    )


def _import_key_share_capital(row: dict[str, Any]) -> str:
    return (
        f"{_normalize_text(row.get('shareholderName')).lower()}|"
        f"{_normalize_text(row.get('dateOfTransaction'))}|"
        f"{_normalize_text(row.get('typeOfShares')).lower()}"
    )


def _import_key_provisions(row: dict[str, Any]) -> str:
    return f"{_normalize_text(row.get('provisionName')).lower()}|{_normalize_text(row.get('typeOfProvision')).lower()}"


ModuleRule = dict[str, Any]

MODULE_RULES: dict[str, ModuleRule] = {
    "insurance": {
        "label": "Insurance",
        "required": ["policyNumber", "partyName", "premium", "startDate", "endDate"],
        "import_key": _import_key_insurance,
        "amount": lambda row: _to_float(row.get("premium")),
    },
    "prepaid-expenses": {
        "label": "Prepaid Expenses",
        "required": ["partyName", "invoiceNumber", "amount", "startDate", "endDate"],
        "import_key": _import_key_prepaid,
        "amount": lambda row: _to_float(row.get("amount")),
    },
    "loans": {
        "label": "Loans",
        "required": [
            "lenderName",
            "loanAccountNumber",
            "loanType",
            "startDate",
            "endDate",
            "initialAmountTaken",
            "closingBalance",
            "interestRate",
            "emiAmount",
        ],
        "import_key": _import_key_loans,
        "amount": lambda row: _to_float(row.get("closingBalance")),
    },
    "investments": {
        "label": "Investments",
        "required": ["investmentParticulars", "typeOfInvestment", "valueOfInvestment", "startDate", "endDate", "ledgerBooks"],
        "import_key": _import_key_investments,
        "amount": lambda row: _to_float(row.get("valueOfInvestment")),
    },
    "deposits": {
        "label": "Deposits",
        "required": [
            "partyName",
            "addressOfParty",
            "typeOfDeposit",
            "startDate",
            "endDate",
            "depositAmount",
            "depositLedgerBooks",
            "depositPaidDate",
        ],
        "import_key": _import_key_deposits,
        "amount": lambda row: _to_float(row.get("depositAmount")),
    },
    "share-capital": {
        "label": "Share Capital",
        "required": [
            "shareholderName",
            "typeOfShares",
            "transactionType",
            "startDate",
            "endDate",
            "issuePricePerShare",
            "premiumPricePerShare",
            "numberOfShares",
            "totalValueOfShares",
            "ledgerBooks",
        ],
        "import_key": _import_key_share_capital,
        "amount": lambda row: _to_float(row.get("totalValueOfShares")),
    },
    "provisions": {
        "label": "Provisions",
        "required": ["provisionName", "typeOfProvision", "startDate", "endDate", "ledgerBooks"],
        "import_key": _import_key_provisions,
        "amount": lambda row: _to_float(row.get("totalProvisionValue")),
    },
}

GENERIC_MODULE_KEYS = set(MODULE_RULES.keys())


def _rule(module_key: str) -> ModuleRule:
    if module_key not in MODULE_RULES:
        raise TrackerModuleError("Unknown tracker module", 404)
    return MODULE_RULES[module_key]


def _require_module_entity_access(db: Session, user: LocalAuthUser, entity_id: str | None) -> str:
    normalized_entity_id = _require_entity_id(entity_id)
    assert_tracker_entity_access(db, user, normalized_entity_id)
    return normalized_entity_id


def _normalize_row(row: dict[str, Any] | None) -> dict[str, Any]:
    out = {**(row if isinstance(row, dict) else {})}
    for key in ["startDate", "endDate", "agreementDate", "dateOfInvestment", "depositPaidDate", "dateOfTransaction"]:
        if out.get(key):
            out[key] = _normalize_date(out.get(key))
    if "monthlyProvisionTable" in out and not isinstance(out.get("monthlyProvisionTable"), list):
        parsed = _json_list(out.get("monthlyProvisionTable"))
        out["monthlyProvisionTable"] = parsed
    return out


def _validate_row(module_key: str, row: dict[str, Any]) -> tuple[bool, str]:
    rule = _rule(module_key)
    if _required_missing(row, rule["required"]):
        return False, "Missing required fields"
    if row.get("startDate") and not _is_iso_date(row.get("startDate")):
        return False, "Invalid date format"
    if row.get("endDate") and not _is_iso_date(row.get("endDate")):
        return False, "Invalid date format"
    if module_key == "provisions" and not isinstance(row.get("monthlyProvisionTable"), list):
        return False, "Invalid monthly provision table"
    return True, ""


def _decorate(row: dict[str, Any]) -> dict[str, Any]:
    return {**row, "renewalStatus": _derive_renewal_status(row.get("startDate"), row.get("endDate"))}


def _map_record_row(row: dict[str, Any]) -> dict[str, Any]:
    data_source = _json_dict(row.get("row_data")) or _json_dict(row.get("data"))
    attachments = _json_list(row.get("attachments"))
    return {
        "id": row.get("id"),
        "entity_id": row.get("entity_id") or "",
        **data_source,
        "startDate": data_source.get("startDate") or _date_to_ymd(row.get("start_date")),
        "endDate": data_source.get("endDate") or _date_to_ymd(row.get("end_date")),
        "attachments": attachments,
        "createdAt": row.get("created_at"),
        "updatedAt": row.get("updated_at"),
    }


def _record_payload(module_key: str, row: dict[str, Any], *, fallback_import_key: str | None = None) -> dict[str, Any]:
    rule = _rule(module_key)
    import_key_func: Callable[[dict[str, Any]], str] = rule["import_key"]
    import_key = import_key_func(row) or fallback_import_key or str(uuid4())
    amount_func: Callable[[dict[str, Any]], float] = rule["amount"]
    attachments = row.get("attachments") if isinstance(row.get("attachments"), list) else []
    return {
        "import_key": import_key,
        "start_date": row.get("startDate") or "",
        "end_date": row.get("endDate") or "",
        "amount": amount_func(row),
        "data": row,
        "attachments": attachments,
    }


def _get_record_by_id(db: Session, *, module_key: str, entity_id: str, record_id: str) -> dict[str, Any] | None:
    rows = _rows(
        db.execute(
            text(
                """
                SELECT *
                FROM tracker_module_records
                WHERE module_key = :module_key
                  AND id = :id
                  AND entity_id = :entity_id
                LIMIT 1
                """
            ),
            {"module_key": module_key, "id": record_id, "entity_id": entity_id},
        )
    )
    return _map_record_row(rows[0]) if rows else None


def _get_record_by_import_key(db: Session, *, module_key: str, entity_id: str, import_key: str) -> dict[str, Any] | None:
    rows = _rows(
        db.execute(
            text(
                """
                SELECT *
                FROM tracker_module_records
                WHERE module_key = :module_key
                  AND import_key = :import_key
                  AND entity_id = :entity_id
                LIMIT 1
                """
            ),
            {"module_key": module_key, "import_key": import_key, "entity_id": entity_id},
        )
    )
    return _map_record_row(rows[0]) if rows else None


def list_module_records(db: Session, user: LocalAuthUser, *, module_key: str, entity_id: str | None) -> list[dict[str, Any]]:
    _rule(module_key)
    normalized_entity_id = _require_module_entity_access(db, user, entity_id)
    rows = _rows(
        db.execute(
            text(
                """
                SELECT *
                FROM tracker_module_records
                WHERE module_key = :module_key
                  AND entity_id = :entity_id
                ORDER BY updated_at DESC, created_at DESC
                """
            ),
            {"module_key": module_key, "entity_id": normalized_entity_id},
        )
    )
    return [_decorate(_map_record_row(row)) for row in rows]


def get_module_record(db: Session, user: LocalAuthUser, *, module_key: str, entity_id: str | None, record_id: str) -> dict[str, Any]:
    rule = _rule(module_key)
    normalized_entity_id = _require_module_entity_access(db, user, entity_id)
    record = _get_record_by_id(db, module_key=module_key, entity_id=normalized_entity_id, record_id=record_id)
    if not record:
        raise TrackerModuleError(f"{rule['label']} record not found", 404)
    return _decorate(record)


def create_module_record(
    db: Session,
    user: LocalAuthUser,
    *,
    module_key: str,
    entity_id: str | None,
    payload: dict[str, Any] | None,
) -> dict[str, Any]:
    _rule(module_key)
    normalized_entity_id = _require_module_entity_access(db, user, entity_id)
    normalized = _normalize_row(payload)
    valid, reason = _validate_row(module_key, normalized)
    if not valid:
        raise TrackerModuleError(reason, 400)
    record = _record_payload(module_key, normalized)
    rows = _rows(
        db.execute(
            text(
                """
                INSERT INTO tracker_module_records (
                  id, entity_id, module_key, import_key, start_date, end_date, amount, data, row_data, attachments
                ) VALUES (
                  :id, :entity_id, :module_key, :import_key,
                  CAST(NULLIF(:start_date, '') AS date), CAST(NULLIF(:end_date, '') AS date),
                  :amount, CAST(:data AS jsonb), CAST(:row_data AS jsonb), CAST(:attachments AS jsonb)
                )
                RETURNING *
                """
            ),
            {
                "id": str(uuid4()),
                "entity_id": normalized_entity_id,
                "module_key": module_key,
                "import_key": record["import_key"],
                "start_date": record["start_date"],
                "end_date": record["end_date"],
                "amount": record["amount"],
                "data": json.dumps(record["data"]),
                "row_data": json.dumps(record["data"]),
                "attachments": json.dumps(record["attachments"]),
            },
        )
    )
    _commit(db)
    return _decorate(_map_record_row(rows[0]))


def update_module_record(
    db: Session,
    user: LocalAuthUser,
    *,
    module_key: str,
    entity_id: str | None,
    record_id: str,
    payload: dict[str, Any] | None,
) -> dict[str, Any]:
    rule = _rule(module_key)
    normalized_entity_id = _require_module_entity_access(db, user, entity_id)
    existing = _get_record_by_id(db, module_key=module_key, entity_id=normalized_entity_id, record_id=record_id)
    if not existing:
        raise TrackerModuleError(f"{rule['label']} record not found", 404)
    patch = payload if isinstance(payload, dict) else {}
    next_row = _normalize_row({**existing, **patch, "attachments": patch.get("attachments", existing.get("attachments"))})
    valid, reason = _validate_row(module_key, next_row)
    if not valid:
        raise TrackerModuleError(reason, 400)
    record = _record_payload(module_key, next_row, fallback_import_key=str(existing.get("id") or ""))
    rows = _rows(
        db.execute(
            text(
                """
                UPDATE tracker_module_records
                SET import_key = :import_key,
                    start_date = CAST(NULLIF(:start_date, '') AS date),
                    end_date = CAST(NULLIF(:end_date, '') AS date),
                    amount = :amount,
                    data = CAST(:data AS jsonb),
                    row_data = CAST(:row_data AS jsonb),
                    attachments = CAST(:attachments AS jsonb),
                    updated_at = NOW()
                WHERE module_key = :module_key
                  AND id = :id
                  AND entity_id = :entity_id
                RETURNING *
                """
            ),
            {
                "module_key": module_key,
                "id": record_id,
                "entity_id": normalized_entity_id,
                "import_key": record["import_key"],
                "start_date": record["start_date"],
                "end_date": record["end_date"],
                "amount": record["amount"],
                "data": json.dumps(record["data"]),
                "row_data": json.dumps(record["data"]),
                "attachments": json.dumps(record["attachments"]),
            },
        )
    )
    _commit(db)
    if not rows:
        raise TrackerModuleError(f"{rule['label']} record not found", 404)
    return _decorate(_map_record_row(rows[0]))


def delete_module_record(db: Session, user: LocalAuthUser, *, module_key: str, entity_id: str | None, record_id: str) -> dict[str, str]:
    rule = _rule(module_key)
    normalized_entity_id = _require_module_entity_access(db, user, entity_id)
    result = db.execute(
        text(
            """
            DELETE FROM tracker_module_records
            WHERE module_key = :module_key
              AND id = :id
              AND entity_id = :entity_id
            """
        ),
        {"module_key": module_key, "id": record_id, "entity_id": normalized_entity_id},
    )
    _commit(db)
    if _rowcount(result) <= 0:
        raise TrackerModuleError(f"{rule['label']} record not found", 404)
    return {"message": f"{rule['label']} record deleted"}


def preview_module_import(
    db: Session,
    user: LocalAuthUser,
    *,
    module_key: str,
    entity_id: str | None,
    payload: dict[str, Any] | None,
) -> dict[str, Any]:
    rule = _rule(module_key)
    normalized_entity_id = _require_module_entity_access(db, user, entity_id)
    source = payload if isinstance(payload, dict) else {}
    rows = source.get("rows") if isinstance(source.get("rows"), list) else []
    if not rows:
        raise TrackerModuleError("rows must be a non-empty array", 400)
    existing_keys = {
        rule["import_key"](_map_record_row(row))
        for row in _rows(
            db.execute(
                text(
                    """
                    SELECT *
                    FROM tracker_module_records
                    WHERE module_key = :module_key
                      AND entity_id = :entity_id
                    """
                ),
                {"module_key": module_key, "entity_id": normalized_entity_id},
            )
        )
    }
    output = []
    for index, raw in enumerate(rows):
        row = _normalize_row(raw if isinstance(raw, dict) else {})
        valid, reason = _validate_row(module_key, row)
        key = rule["import_key"](row)
        output.append(
            {
                "rowNumber": index + 2,
                "status": "invalid" if not valid else "existing" if key in existing_keys else "new",
                "reason": "" if valid else reason,
                "data": row,
            }
        )
    return {"total": len(rows), "rows": output}


def import_module_rows(
    db: Session,
    user: LocalAuthUser,
    *,
    module_key: str,
    entity_id: str | None,
    payload: dict[str, Any] | None,
) -> dict[str, Any]:
    rule = _rule(module_key)
    normalized_entity_id = _require_module_entity_access(db, user, entity_id)
    source = payload if isinstance(payload, dict) else {}
    rows = source.get("rows") if isinstance(source.get("rows"), list) else []
    mode = _normalize_text(source.get("mode")) or "overwrite_insert"
    meta = source.get("meta") if isinstance(source.get("meta"), dict) else {}
    if not rows:
        raise TrackerModuleError("rows must be a non-empty array", 400)

    inserted = 0
    updated = 0
    skipped = 0
    duplicate_rows = 0
    errors: list[dict[str, Any]] = []

    for index, raw in enumerate(rows):
        try:
            row = _normalize_row(raw if isinstance(raw, dict) else {})
            valid, reason = _validate_row(module_key, row)
            if not valid:
                raise TrackerModuleError(reason, 400)
            key = rule["import_key"](row)
            existing = _get_record_by_import_key(db, module_key=module_key, entity_id=normalized_entity_id, import_key=key)
            if mode == "insert_only" and existing:
                skipped += 1
                duplicate_rows += 1
                continue
            if mode == "update_only" and not existing:
                skipped += 1
                continue
            if existing:
                update_module_record(
                    db,
                    user,
                    module_key=module_key,
                    entity_id=normalized_entity_id,
                    record_id=str(existing.get("id")),
                    payload=row,
                )
                updated += 1
            else:
                create_module_record(db, user, module_key=module_key, entity_id=normalized_entity_id, payload=row)
                inserted += 1
        except Exception as exc:
            skipped += 1
            errors.append(
                {"rowNumber": index + 2, "message": exc.message if isinstance(exc, TrackerModuleError) else "Invalid row"}
            )

    failed_rows = len(errors)
    success_rows = inserted + updated
    status_value = "Completed" if failed_rows == 0 else "Failed" if success_rows == 0 else "Partially Completed"
    batch_id = ""
    try:
        batch = create_upload_batch(
            db,
            module_key=module_key,
            entity_id=normalized_entity_id,
            payload={
                "fileName": str(meta.get("fileName") or ""),
                "fileType": str(meta.get("fileType") or ""),
                "fileSize": _to_number(meta.get("fileSize")),
                "moduleName": rule["label"],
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


def add_module_attachment(
    db: Session,
    user: LocalAuthUser,
    *,
    module_key: str,
    entity_id: str | None,
    record_id: str,
    payload: dict[str, Any] | None,
) -> dict[str, Any]:
    rule = _rule(module_key)
    normalized_entity_id = _require_module_entity_access(db, user, entity_id)
    existing = _get_record_by_id(db, module_key=module_key, entity_id=normalized_entity_id, record_id=record_id)
    if not existing:
        raise TrackerModuleError(f"{rule['label']} record not found", 404)
    source = payload if isinstance(payload, dict) else {}
    file_url = _normalize_text(source.get("fileUrl") or source.get("file_url") or source.get("url"))
    if not file_url:
        raise TrackerModuleError("fileUrl is required for attachment", 400)
    filename = _normalize_text(source.get("filename") or source.get("name") or "attachment") or "attachment"
    attachments = existing.get("attachments") if isinstance(existing.get("attachments"), list) else []
    next_attachments = [*attachments, {"id": str(uuid4()), "filename": filename, "file_url": file_url}]
    return update_module_record(
        db,
        user,
        module_key=module_key,
        entity_id=normalized_entity_id,
        record_id=record_id,
        payload={**existing, "attachments": next_attachments},
    )


def list_module_upload_batches(db: Session, user: LocalAuthUser, *, module_key: str, entity_id: str | None) -> list[dict[str, Any]]:
    _rule(module_key)
    normalized_entity_id = _require_module_entity_access(db, user, entity_id)
    return list_upload_batch_rows(db, module_key=module_key, entity_id=normalized_entity_id)


def get_module_upload_batch(
    db: Session,
    user: LocalAuthUser,
    *,
    module_key: str,
    entity_id: str | None,
    batch_id: str,
) -> dict[str, Any]:
    _rule(module_key)
    normalized_entity_id = _require_module_entity_access(db, user, entity_id)
    batch = get_upload_batch(db, module_key=module_key, entity_id=normalized_entity_id, batch_id=batch_id)
    if not batch:
        raise TrackerModuleError("Upload batch not found", 404)
    return batch


def delete_module_upload_batch(
    db: Session,
    user: LocalAuthUser,
    *,
    module_key: str,
    entity_id: str | None,
    batch_id: str,
) -> dict[str, str]:
    _rule(module_key)
    normalized_entity_id = _require_module_entity_access(db, user, entity_id)
    if not delete_upload_batch(db, module_key=module_key, entity_id=normalized_entity_id, batch_id=batch_id):
        raise TrackerModuleError("Upload batch not found", 404)
    return {"message": "Upload batch deleted"}

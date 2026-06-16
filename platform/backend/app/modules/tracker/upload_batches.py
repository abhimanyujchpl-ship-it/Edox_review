from __future__ import annotations

from decimal import Decimal
import json
from typing import Any
from uuid import uuid4

from sqlalchemy import text
from sqlalchemy.orm import Session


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


def _to_number(value: Any) -> int | float:
    if value is None:
        return 0
    if isinstance(value, bool):
        return int(value)
    if isinstance(value, int):
        return value
    if isinstance(value, float):
        return int(value) if value.is_integer() else value
    if isinstance(value, Decimal):
        value = float(value)
        return int(value) if value.is_integer() else value
    try:
        numeric = float(value)
    except (TypeError, ValueError):
        return 0
    return int(numeric) if numeric.is_integer() else numeric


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


def map_upload_batch(row: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": row.get("id"),
        "entityId": row.get("entity_id") or "",
        "moduleKey": row.get("module_key") or "",
        "fileName": row.get("file_name") or "",
        "fileType": row.get("file_type") or "",
        "fileSize": _to_number(row.get("file_size")),
        "moduleName": row.get("module_name") or "",
        "uploadedBy": row.get("uploaded_by") or "",
        "totalRows": _to_number(row.get("total_rows")),
        "successRows": _to_number(row.get("success_rows")),
        "failedRows": _to_number(row.get("failed_rows")),
        "duplicateRows": _to_number(row.get("duplicate_rows")),
        "skippedRows": _to_number(row.get("skipped_rows")),
        "status": row.get("status") or "",
        "errorSummary": row.get("error_summary") or "",
        "validationStatus": row.get("validation_status") or "",
        "createdAt": row.get("created_at"),
        "completedAt": row.get("completed_at"),
        "sourceRows": _json_list(row.get("source_rows")),
        "failedRowDetails": _json_list(row.get("failed_row_details")),
        "resultSummary": _json_dict(row.get("result_summary")),
    }


def list_upload_batches(db: Session, *, module_key: str, entity_id: str) -> list[dict[str, Any]]:
    rows = _rows(
        db.execute(
            text(
                """
                SELECT *
                FROM tracker_upload_batches
                WHERE module_key = :module_key
                  AND entity_id = :entity_id
                ORDER BY created_at DESC
                """
            ),
            {"module_key": module_key, "entity_id": entity_id},
        )
    )
    return [map_upload_batch(row) for row in rows]


def get_upload_batch(db: Session, *, module_key: str, entity_id: str, batch_id: str) -> dict[str, Any] | None:
    rows = _rows(
        db.execute(
            text(
                """
                SELECT *
                FROM tracker_upload_batches
                WHERE module_key = :module_key
                  AND id = :id
                  AND entity_id = :entity_id
                LIMIT 1
                """
            ),
            {"module_key": module_key, "id": batch_id, "entity_id": entity_id},
        )
    )
    return map_upload_batch(rows[0]) if rows else None


def create_upload_batch(
    db: Session,
    *,
    module_key: str,
    entity_id: str,
    payload: dict[str, Any],
) -> dict[str, Any]:
    rows = _rows(
        db.execute(
            text(
                """
                INSERT INTO tracker_upload_batches (
                  id, entity_id, module_key, file_name, file_type, file_size, module_name, uploaded_by,
                  total_rows, success_rows, failed_rows, duplicate_rows, skipped_rows, status,
                  error_summary, validation_status, source_rows, failed_row_details, result_summary, completed_at
                ) VALUES (
                  :id, :entity_id, :module_key, :file_name, :file_type, :file_size, :module_name, :uploaded_by,
                  :total_rows, :success_rows, :failed_rows, :duplicate_rows, :skipped_rows, :status,
                  :error_summary, :validation_status, CAST(:source_rows AS jsonb), CAST(:failed_row_details AS jsonb),
                  CAST(:result_summary AS jsonb), NOW()
                )
                RETURNING *
                """
            ),
            {
                "id": str(uuid4()),
                "entity_id": entity_id,
                "module_key": module_key,
                "file_name": str(payload.get("fileName") or ""),
                "file_type": str(payload.get("fileType") or ""),
                "file_size": _to_number(payload.get("fileSize")),
                "module_name": str(payload.get("moduleName") or module_key),
                "uploaded_by": str(payload.get("uploadedBy") or ""),
                "total_rows": int(_to_number(payload.get("totalRows"))),
                "success_rows": int(_to_number(payload.get("successRows"))),
                "failed_rows": int(_to_number(payload.get("failedRows"))),
                "duplicate_rows": int(_to_number(payload.get("duplicateRows"))),
                "skipped_rows": int(_to_number(payload.get("skippedRows"))),
                "status": str(payload.get("status") or "Completed"),
                "error_summary": str(payload.get("errorSummary") or ""),
                "validation_status": str(payload.get("validationStatus") or ""),
                "source_rows": json.dumps(payload.get("sourceRows") if isinstance(payload.get("sourceRows"), list) else []),
                "failed_row_details": json.dumps(
                    payload.get("failedRowDetails") if isinstance(payload.get("failedRowDetails"), list) else []
                ),
                "result_summary": json.dumps(payload.get("resultSummary") if isinstance(payload.get("resultSummary"), dict) else {}),
            },
        )
    )
    _commit(db)
    return map_upload_batch(rows[0])


def delete_upload_batch(db: Session, *, module_key: str, entity_id: str, batch_id: str) -> bool:
    result = db.execute(
        text(
            """
            DELETE FROM tracker_upload_batches
            WHERE module_key = :module_key
              AND id = :id
              AND entity_id = :entity_id
            """
        ),
        {"module_key": module_key, "id": batch_id, "entity_id": entity_id},
    )
    _commit(db)
    return _rowcount(result) > 0

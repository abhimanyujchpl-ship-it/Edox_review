from __future__ import annotations

from datetime import datetime
import hashlib
import json
from pathlib import Path
import re
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

PORTAL_DB_FILE_PREFIX = "portal-db:"


class GstPortalCloudFileError(Exception):
    def __init__(self, status_code: int, message: str):
        super().__init__(message)
        self.status_code = status_code
        self.message = message


def parse_positive_int(value: Any) -> int | None:
    try:
        parsed = int(str(value or "").strip())
    except (TypeError, ValueError):
        return None
    return parsed if parsed > 0 else None


def portal_db_file_path(file_id: int) -> str:
    return f"{PORTAL_DB_FILE_PREFIX}{file_id}"


def parse_portal_db_file_id(file_path: Any) -> int | None:
    text_value = str(file_path or "").strip()
    if not text_value.lower().startswith(PORTAL_DB_FILE_PREFIX):
        return None
    return parse_positive_int(text_value[len(PORTAL_DB_FILE_PREFIX) :])


def normalize_return_type(value: Any) -> str:
    token = str(value or "").strip().upper().replace("-", "").replace("_", "").replace(" ", "")
    if token in {"EINV", "EINVOICE"}:
        return "EINVOICE"
    if token in {"R1", "GSTR1"}:
        return "GSTR1"
    if token in {"R2B", "GSTR2B"}:
        return "GSTR2B"
    if token in {"R3B", "GSTR3B"}:
        return "GSTR3B"
    return token


def normalize_gstin(value: Any) -> str:
    gstin = str(value or "").strip().upper()
    return gstin if re.fullmatch(r"[0-9A-Z]{15}", gstin) else ""


def safe_file_name(value: Any, fallback: str = "portal-download") -> str:
    name = Path(str(value or "").strip().replace("\\", "/")).name or fallback
    name = re.sub(r'[<>:"/\\|?*\x00-\x1F]+', "_", name).strip().strip(".")
    return name or fallback


def hash_bytes(content: bytes) -> str:
    return hashlib.sha256(content).hexdigest()


def iso_datetime(value: Any) -> str:
    text_value = str(value or "").strip()
    if not text_value:
        return datetime.utcnow().isoformat()
    return text_value


def _row_dict(row: Any) -> dict[str, Any]:
    return dict(row._mapping if hasattr(row, "_mapping") else row)


def _json_metadata(value: Any) -> dict[str, Any]:
    if isinstance(value, dict):
        return value
    if not value:
        return {}
    try:
        parsed = json.loads(str(value))
    except (TypeError, json.JSONDecodeError):
        return {}
    return parsed if isinstance(parsed, dict) else {}


def _cloud_file_buffer(row: dict[str, Any]) -> bytes:
    raw = row.get("file_content") or b""
    if isinstance(raw, memoryview):
        content = raw.tobytes()
    elif isinstance(raw, bytes):
        content = raw
    elif isinstance(raw, str):
        content = raw.encode("utf-8")
    else:
        content = bytes(raw)
    if not content:
        raise GstPortalCloudFileError(404, "Selected GST Portal cloud file is empty.")
    expected_hash = str(row.get("sha256") or "").strip().lower()
    if expected_hash and hash_bytes(content) != expected_hash:
        raise GstPortalCloudFileError(500, "Selected GST Portal cloud file failed integrity check.")
    return content


def store_gst_portal_cloud_file(
    db: Session,
    *,
    workspace_id: int | None,
    client_id: int,
    source_run_id: Any = "",
    company_name: Any = "",
    gstin: Any = "",
    financial_year: Any = "",
    return_period: Any = "",
    return_type: Any,
    quarter: Any = "",
    month: Any = "",
    file_format: Any = "",
    file_name: Any,
    local_file_path: Any = "",
    content_type: Any = "",
    content: bytes,
    metadata: Any = None,
    downloaded_at: Any = "",
) -> dict[str, Any]:
    if not client_id:
        raise GstPortalCloudFileError(400, "Client is required for GST Portal cloud file storage.")
    normalized_return_type = normalize_return_type(return_type)
    if not normalized_return_type or not re.fullmatch(r"[A-Z0-9_]{2,32}", normalized_return_type):
        raise GstPortalCloudFileError(400, "Return type is required.")
    if not content:
        raise GstPortalCloudFileError(400, "GST Portal file is required.")

    normalized_file_name = safe_file_name(file_name)
    file_hash = hash_bytes(content)
    file_ext = Path(normalized_file_name).suffix.replace(".", "").lower()
    metadata_json = json.dumps(_json_metadata(metadata), separators=(",", ":"))

    row = db.execute(
        text(
            """
            INSERT INTO gst_portal_download_files (
                workspace_id, client_id, source_run_id, company_name, gstin, financial_year,
                return_period, return_type, quarter, month, file_format, file_name, file_ext,
                content_type, file_size, sha256, local_file_path, file_content, metadata,
                downloaded_at, updated_at
            ) VALUES (
                :workspace_id, :client_id, :source_run_id, :company_name, :gstin, :financial_year,
                :return_period, :return_type, :quarter, :month, :file_format, :file_name, :file_ext,
                :content_type, :file_size, :sha256, :local_file_path, :file_content, CAST(:metadata AS jsonb),
                :downloaded_at, CURRENT_TIMESTAMP
            )
            ON CONFLICT (client_id, gstin, financial_year, return_type, return_period, file_name, sha256)
            DO UPDATE SET
                workspace_id = EXCLUDED.workspace_id,
                source_run_id = COALESCE(NULLIF(EXCLUDED.source_run_id, ''), gst_portal_download_files.source_run_id),
                company_name = COALESCE(NULLIF(EXCLUDED.company_name, ''), gst_portal_download_files.company_name),
                quarter = EXCLUDED.quarter,
                month = EXCLUDED.month,
                file_format = EXCLUDED.file_format,
                file_ext = EXCLUDED.file_ext,
                content_type = EXCLUDED.content_type,
                file_size = EXCLUDED.file_size,
                local_file_path = COALESCE(NULLIF(EXCLUDED.local_file_path, ''), gst_portal_download_files.local_file_path),
                file_content = EXCLUDED.file_content,
                metadata = COALESCE(gst_portal_download_files.metadata, '{}'::jsonb) || EXCLUDED.metadata,
                downloaded_at = GREATEST(gst_portal_download_files.downloaded_at, EXCLUDED.downloaded_at),
                updated_at = CURRENT_TIMESTAMP
            RETURNING id, file_name, file_size, sha256, downloaded_at
            """
        ),
        {
            "workspace_id": workspace_id,
            "client_id": client_id,
            "source_run_id": str(source_run_id or "").strip(),
            "company_name": str(company_name or "").strip(),
            "gstin": normalize_gstin(gstin),
            "financial_year": str(financial_year or "").strip(),
            "return_period": str(return_period or "").strip(),
            "return_type": normalized_return_type,
            "quarter": str(quarter or "").strip(),
            "month": str(month or "").strip(),
            "file_format": str(file_format or "").strip(),
            "file_name": normalized_file_name,
            "file_ext": file_ext,
            "content_type": str(content_type or "").strip(),
            "file_size": len(content),
            "sha256": file_hash,
            "local_file_path": str(local_file_path or "").strip(),
            "file_content": content,
            "metadata": metadata_json,
            "downloaded_at": iso_datetime(downloaded_at),
        },
    ).mappings().first()
    db.commit()
    if not row:
        raise GstPortalCloudFileError(500, "Cloud file store did not return file metadata.")
    result = dict(row)
    file_id = int(result["id"])
    return {
        "id": file_id,
        "filePath": portal_db_file_path(file_id),
        "fileName": result.get("file_name") or normalized_file_name,
        "size": int(result.get("file_size") or len(content)),
        "sha256": result.get("sha256") or file_hash,
        "downloadedAt": result.get("downloaded_at"),
    }


def list_gst_portal_cloud_files(
    db: Session,
    *,
    client_id: int,
    workspace_id: int | None = None,
    return_type: Any = "",
    financial_year: Any = "",
    gstin: Any = "",
    limit: int = 200,
) -> list[dict[str, Any]]:
    if not client_id:
        raise GstPortalCloudFileError(400, "Client is required to list GST Portal cloud files.")
    normalized_return_type = normalize_return_type(return_type)
    if normalized_return_type and not re.fullmatch(r"[A-Z0-9_]{2,32}", normalized_return_type):
        raise GstPortalCloudFileError(400, "Invalid return type.")

    filters = ["client_id = :client_id"]
    params: dict[str, Any] = {"client_id": client_id, "limit": max(1, min(int(limit or 200), 500))}
    if workspace_id:
        filters.append("workspace_id = :workspace_id")
        params["workspace_id"] = workspace_id
    if normalized_return_type:
        filters.append("return_type = :return_type")
        params["return_type"] = normalized_return_type
    if str(financial_year or "").strip():
        filters.append("financial_year = :financial_year")
        params["financial_year"] = str(financial_year or "").strip()
    normalized_gstin = normalize_gstin(gstin)
    if normalized_gstin:
        filters.append("gstin = :gstin")
        params["gstin"] = normalized_gstin

    rows = db.execute(
        text(
            f"""
            SELECT id, workspace_id, client_id, source_run_id, company_name, gstin, financial_year,
                   return_period, return_type, quarter, month, file_format, file_name, file_ext,
                   content_type, file_size, sha256, local_file_path, downloaded_at, created_at, updated_at
              FROM gst_portal_download_files
             WHERE {' AND '.join(filters)}
             ORDER BY COALESCE(downloaded_at, updated_at, created_at) DESC, id DESC
             LIMIT :limit
            """
        ),
        params,
    ).mappings().all()

    result: list[dict[str, Any]] = []
    for row in rows:
        item = dict(row)
        file_name = safe_file_name(item.get("file_name"))
        file_ext = item.get("file_ext") or Path(file_name).suffix.replace(".", "").lower()
        result.append(
            {
                "id": item.get("id"),
                "filePath": portal_db_file_path(int(item.get("id"))),
                "fileName": file_name,
                "size": int(item.get("file_size") or 0),
                "sha256": item.get("sha256") or "",
                "workspaceId": item.get("workspace_id"),
                "clientId": item.get("client_id"),
                "sourceRunId": item.get("source_run_id") or "",
                "companyName": item.get("company_name") or "",
                "gstin": item.get("gstin") or "",
                "financialYear": item.get("financial_year") or "",
                "returnPeriod": item.get("return_period") or "",
                "returnType": item.get("return_type") or "",
                "quarter": item.get("quarter") or "",
                "month": item.get("month") or "",
                "fileFormat": item.get("file_format") or (file_ext.upper() if file_ext else ""),
                "fileExt": file_ext,
                "contentType": item.get("content_type") or "",
                "localFilePath": item.get("local_file_path") or "",
                "downloadedAt": item.get("downloaded_at") or item.get("updated_at") or item.get("created_at"),
                "updatedAt": item.get("updated_at") or item.get("downloaded_at") or item.get("created_at"),
                "source": "database",
            }
        )
    return result


def get_gst_portal_cloud_file(db: Session, file_id: int) -> tuple[dict[str, Any], bytes]:
    if not file_id:
        raise GstPortalCloudFileError(400, "Invalid GST Portal database file reference.")
    row = db.execute(
        text(
            """
            SELECT id, workspace_id, client_id, gstin, file_name, content_type, file_size, sha256, file_content
              FROM gst_portal_download_files
             WHERE id = :file_id
             LIMIT 1
            """
        ),
        {"file_id": file_id},
    ).mappings().first()
    if not row:
        raise GstPortalCloudFileError(404, "Selected GST Portal cloud file was not found.")
    row_dict = _row_dict(row)
    return row_dict, _cloud_file_buffer(row_dict)

from __future__ import annotations

import json
import re
import uuid
from copy import deepcopy
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from app.core.config import get_settings


STATE_ROW_ID = 1
TABLE_NAME_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")

STATE_ARRAY_KEYS = (
    "clients",
    "clientYears",
    "portalConsents",
    "portalConnections",
    "portalDownloadJobs",
    "portalSyncLogs",
    "uploadedDocuments",
    "importBatches",
    "form26asRecords",
    "booksRecords",
    "reconciliationRuns",
    "matchResults",
    "mismatches",
    "reconciliationImpactSummaries",
    "users",
    "roles",
    "permissions",
    "auditLogs",
    "notifications",
    "firmSettings",
    "clientQueries",
    "documentTags",
    "form26ASData",
    "form26ASTCSData",
    "form26ASDefaultData",
    "form26ASImportBatch",
    "form26ASDocument",
    "form26ASPart",
    "form26ASTable",
    "form26ASRow",
    "form26ASSourceFiles",
    "form26ASSyncHistory",
    "form26ASSyncSessions",
    "portalCredentialVault",
    "portalAutomationRuns",
    "booksDataEntries",
    "booksUploadDrafts",
    "reconciliationRuleConfigs",
    "fieldMappings",
    "customerProfiles",
    "profileUploadConfigs",
    "tdsReceivablesFinalRows",
    "tdsReceivablesSectionMaps",
    "reconHubSavedSnapshots",
    "taxBridgeMappings",
    "taxBridgeSplitAllocations",
    "reportArtifacts",
)


def empty_state() -> dict[str, list[Any]]:
    return {key: [] for key in STATE_ARRAY_KEYS}


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def create_entity(payload: dict[str, Any] | None = None) -> dict[str, Any]:
    timestamp = now_iso()
    return {"id": str(uuid.uuid4()), "createdAt": timestamp, "updatedAt": timestamp, **(payload or {})}


def _state_table_name() -> str:
    table_name = get_settings().COMPLIANCE_26AS_STATE_TABLE.strip() or "compliance_26as_state"
    if not TABLE_NAME_RE.match(table_name):
        raise RuntimeError(f"Invalid COMPLIANCE_26AS_STATE_TABLE value: {table_name!r}")
    return table_name


def _ensure_state_table(db: Session) -> None:
    table_name = _state_table_name()
    db.execute(
        text(
            f"""
            CREATE TABLE IF NOT EXISTS "{table_name}" (
              id SMALLINT PRIMARY KEY,
              version INTEGER NOT NULL DEFAULT 1,
              saved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
              data JSONB NOT NULL
            )
            """
        )
    )


def _normalize_state(raw: Any) -> dict[str, list[Any]]:
    state = empty_state()
    if isinstance(raw, str):
        try:
            raw = json.loads(raw)
        except json.JSONDecodeError:
            raw = {}
    if isinstance(raw, dict):
        for key in STATE_ARRAY_KEYS:
            value = raw.get(key)
            if isinstance(value, list):
                state[key] = deepcopy(value)
    return state


def load_state(db: Session) -> dict[str, list[Any]]:
    _ensure_state_table(db)
    table_name = _state_table_name()
    rows = db.execute(
        text(f'SELECT data FROM "{table_name}" WHERE id = :row_id LIMIT 1'),
        {"row_id": STATE_ROW_ID},
    ).mappings().all()
    if not rows:
        state = empty_state()
        save_state(db, state)
        return state
    return _normalize_state(rows[0].get("data"))


def save_state(db: Session, state: dict[str, Any]) -> None:
    table_name = _state_table_name()
    normalized = _normalize_state(state)
    db.execute(
        text(
            f"""
            INSERT INTO "{table_name}" (id, version, saved_at, data)
            VALUES (:row_id, 1, NOW(), CAST(:data AS jsonb))
            ON CONFLICT (id)
            DO UPDATE
            SET version = EXCLUDED.version,
                saved_at = EXCLUDED.saved_at,
                data = EXCLUDED.data
            """
        ),
        {"row_id": STATE_ROW_ID, "data": json.dumps(normalized)},
    )


def push_audit(
    state: dict[str, Any],
    actor_id: str | None,
    action: str,
    entity_name: str,
    entity_id: str | None,
    before: Any,
    after: Any,
    meta: dict[str, Any] | None = None,
) -> dict[str, Any]:
    meta = meta or {}
    audit = create_entity(
        {
            "actorId": actor_id or "system",
            "userId": actor_id or "system",
            "action": action,
            "entityName": entity_name,
            "entityType": entity_name,
            "entityId": entity_id,
            "before": before,
            "after": after,
            "timestamp": now_iso(),
            "reconciliationRunId": meta.get("reconciliationRunId"),
            "clientId": meta.get("clientId"),
            "clientYearId": meta.get("clientYearId"),
        }
    )
    state.setdefault("auditLogs", []).append(audit)
    return audit


def find_by_id(rows: list[dict[str, Any]], row_id: str) -> dict[str, Any] | None:
    return next((row for row in rows if str(row.get("id") or "") == str(row_id)), None)

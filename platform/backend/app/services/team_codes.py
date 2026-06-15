from __future__ import annotations

import re
from typing import Any

from sqlalchemy.orm import Session

from app.models.team import TeamClient, TeamProject, TeamTask

CODE_PATTERN_TEMPLATE = r"^{prefix}-(\d+)$"
DEFAULT_CODE_PADDING = 4


def _normalize_prefix(prefix: str, fallback: str) -> str:
    cleaned = re.sub(r"[^A-Z0-9]+", "", str(prefix or "").upper())
    return cleaned or fallback


def _next_code(
    existing_codes: list[Any],
    *,
    prefix: str,
    padding: int = DEFAULT_CODE_PADDING,
) -> str:
    pattern = re.compile(CODE_PATTERN_TEMPLATE.format(prefix=re.escape(prefix)))
    max_sequence = 0
    for raw_code in existing_codes:
        code = str(raw_code or "").strip().upper()
        if not code:
            continue
        match = pattern.match(code)
        if not match:
            continue
        try:
            max_sequence = max(max_sequence, int(match.group(1)))
        except (TypeError, ValueError):
            continue
    return f"{prefix}-{max_sequence + 1:0{padding}d}"


def generate_team_client_code(
    db: Session,
    *,
    workspace_id: int,
    company_id: int | None = None,
    prefix: str = "TCL",
) -> str:
    normalized_prefix = _normalize_prefix(prefix, "TCL")
    query = db.query(TeamClient.client_code).filter(TeamClient.workspace_id == int(workspace_id))
    if company_id is not None:
        query = query.filter(TeamClient.company_id == int(company_id))
    existing = [row[0] for row in query.all()]
    return _next_code(existing, prefix=normalized_prefix)


def generate_team_project_code(
    db: Session,
    *,
    workspace_id: int,
    company_id: int | None = None,
    prefix: str = "TPR",
) -> str:
    normalized_prefix = _normalize_prefix(prefix, "TPR")
    query = db.query(TeamProject.project_code).filter(TeamProject.workspace_id == int(workspace_id))
    if company_id is not None:
        query = query.filter(TeamProject.company_id == int(company_id))
    existing = [row[0] for row in query.all()]
    return _next_code(existing, prefix=normalized_prefix)


def generate_team_task_code(
    db: Session,
    *,
    workspace_id: int,
    company_id: int | None = None,
    prefix: str = "TSK",
) -> str:
    normalized_prefix = _normalize_prefix(prefix, "TSK")
    query = db.query(TeamTask.task_code).filter(TeamTask.workspace_id == int(workspace_id))
    if company_id is not None:
        query = query.filter(TeamTask.company_id == int(company_id))
    existing = [row[0] for row in query.all()]
    return _next_code(existing, prefix=normalized_prefix)

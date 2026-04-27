from __future__ import annotations

from typing import Iterable

from sqlalchemy.orm import Session

from app.models.company import Company


def normalized_reporting_entity_name(company: Company | None) -> str:
    if company is None:
        return ""
    for raw in (
        getattr(company, "reporting_entity_name", None),
        getattr(company, "display_name", None),
        getattr(company, "tally_company_name", None),
    ):
        value = str(raw or "").strip()
        if value:
            return value.lower()
    return ""


def get_company_scope_ids(
    db: Session,
    company_id: int,
    *,
    active_only: bool = True,
) -> list[int]:
    """Return all company ids belonging to the same reporting entity as company_id.

    Falls back to [company_id] when grouping info is missing or no peers found.
    """
    try:
        requested_id = int(company_id)
    except (TypeError, ValueError):
        return []
    if requested_id <= 0:
        return []

    anchor = db.query(Company).filter(Company.id == requested_id).first()
    if not anchor:
        return [requested_id]

    workspace_id = anchor.workspace_id
    entity_key = normalized_reporting_entity_name(anchor)
    if not entity_key:
        return [requested_id]

    q = db.query(Company)
    if workspace_id is None:
        q = q.filter(Company.workspace_id.is_(None))
    else:
        q = q.filter(Company.workspace_id == workspace_id)
    if active_only:
        q = q.filter(Company.is_active == True)

    candidates = q.all()
    ids: list[int] = []
    for company in candidates:
        if normalized_reporting_entity_name(company) == entity_key:
            ids.append(int(company.id))

    if requested_id not in ids:
        ids.insert(0, requested_id)
    if not ids:
        return [requested_id]
    return sorted(set(ids))


def ensure_company_scope(
    db: Session,
    company_id: int,
    *,
    active_only: bool = True,
) -> tuple[int, list[int]]:
    """Return normalized anchor company id and grouped company ids."""
    ids = get_company_scope_ids(db, company_id, active_only=active_only)
    if not ids:
        return int(company_id), [int(company_id)]
    anchor = int(company_id)
    if anchor not in ids:
        ids = [anchor, *ids]
    return anchor, ids


def in_scope(company_ids: Iterable[int] | None) -> list[int]:
    if not company_ids:
        return []
    out: list[int] = []
    for raw in company_ids:
        try:
            cid = int(raw)
        except (TypeError, ValueError):
            continue
        if cid > 0:
            out.append(cid)
    return sorted(set(out))

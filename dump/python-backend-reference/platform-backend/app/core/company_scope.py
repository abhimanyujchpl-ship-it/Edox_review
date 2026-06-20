from __future__ import annotations

from typing import Iterable

from sqlalchemy.orm import Session

from app.models.company import Company


def get_company_scope_ids(
    db: Session,
    company_id: int,
    *,
    active_only: bool = True,
) -> list[int]:
    """Phase-1 scope: operate only on the selected entity (company row)."""
    try:
        requested_id = int(company_id)
    except (TypeError, ValueError):
        return []
    if requested_id <= 0:
        return []

    q = db.query(Company.id).filter(Company.id == requested_id)
    if active_only:
        q = q.filter(Company.is_active == True)  # noqa: E712
    found = q.first()
    return [requested_id] if found else []


def ensure_company_scope(
    db: Session,
    company_id: int,
    *,
    active_only: bool = True,
) -> tuple[int, list[int]]:
    ids = get_company_scope_ids(db, company_id, active_only=active_only)
    anchor = int(company_id)
    if not ids:
        return anchor, [anchor]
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

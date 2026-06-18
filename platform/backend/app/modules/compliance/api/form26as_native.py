from __future__ import annotations

from copy import deepcopy
from typing import Any

from fastapi import APIRouter, Depends, Request, status
from fastapi.responses import JSONResponse
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.modules.compliance.services.form26as_state import (
    create_entity,
    find_by_id,
    load_state,
    now_iso,
    push_audit,
    save_state,
)


router = APIRouter(prefix="/api/compliance_26as", tags=["Compliance - 26AS"])


def _actor_id(request: Request) -> str:
    return request.headers.get("x-user-id") or "system"


def _error(status_code: int, message: str) -> JSONResponse:
    return JSONResponse(status_code=status_code, content={"error": message})


def _normalize_financial_year(value: Any) -> str:
    text_value = str(value or "").strip().upper().replace(" ", "")
    if not text_value:
        return ""
    if len(text_value) == 7 and text_value[4] in {"-", "/"}:
        return f"{text_value[:4]}-{text_value[-2:]}"
    return text_value


def _assessment_year_from_fy(financial_year: str) -> str:
    try:
        start = int(str(financial_year or "").split("-")[0])
    except (TypeError, ValueError):
        return ""
    ay_start = start + 1
    return f"{ay_start}-{str((ay_start + 1) % 100).zfill(2)}"


def _num(value: Any) -> float:
    if value is None or isinstance(value, bool):
        return 0.0
    try:
        cleaned = str(value).replace(",", "").strip()
        return float(cleaned) if cleaned else 0.0
    except (TypeError, ValueError):
        return 0.0


def _first_amount(row: dict[str, Any], keys: tuple[str, ...]) -> float:
    for key in keys:
        value = row.get(key)
        if value not in (None, ""):
            return _num(value)
    return 0.0


def _scope_values(request: Request) -> set[str]:
    values: set[str] = set()
    for key in ("entity_id", "entityId", "clientId", "client_id", "company_id", "companyId"):
        raw = request.query_params.get(key)
        if raw:
            values.add(str(raw).strip())
    return {value for value in values if value}


def _row_matches_scope(row: dict[str, Any], scope: set[str]) -> bool:
    if not scope:
        return True
    candidates = (
        row.get("id"),
        row.get("clientId"),
        row.get("client_id"),
        row.get("entity_id"),
        row.get("entityId"),
        row.get("externalEntityId"),
        row.get("external_entity_id"),
        row.get("company_id"),
        row.get("companyId"),
    )
    return any(str(value or "").strip() in scope for value in candidates)


def _dashboard_payload(state: dict[str, list[Any]], request: Request) -> dict[str, Any]:
    scope = _scope_values(request)
    clients = [row for row in state["clients"] if _row_matches_scope(row, scope)]
    client_years = [row for row in state["clientYears"] if _row_matches_scope(row, scope)]
    reconciliation_runs = [row for row in state["reconciliationRuns"] if _row_matches_scope(row, scope)]
    run_ids = {str(row.get("id") or "") for row in reconciliation_runs}
    mismatches = [
        row
        for row in state["mismatches"]
        if _row_matches_scope(row, scope) or str(row.get("runId") or "") in run_ids
    ]
    form26as_rows = [row for row in state["form26ASData"] if _row_matches_scope(row, scope)]
    saved_books_rows = [row for row in state["booksDataEntries"] if _row_matches_scope(row, scope)]
    total_26as = sum(
        _first_amount(
            row,
            (
                "tds_deposited",
                "tax_deposited",
                "total_tax_deposited",
                "tdsAmount",
                "tds_amount",
                "amount",
            ),
        )
        for row in form26as_rows
    )
    total_books = sum(
        _first_amount(
            row,
            (
                "tds_receivable_amount",
                "tds_payable_amount",
                "tdsAmount",
                "tds_amount",
                "amount",
            ),
        )
        for row in saved_books_rows
    )
    return {
        "totalClients": len([row for row in clients if not row.get("archived")]),
        "clientsPending26AS": len([row for row in client_years if row.get("status") == "Portal Pending"]),
        "clientsPendingBooks": len([row for row in client_years if row.get("status") == "Data Pending"]),
        "reconciliationInProgress": len([row for row in client_years if row.get("status") == "Matching"]),
        "completed": len([row for row in client_years if row.get("status") == "Completed"]),
        "highRiskMismatches": len([row for row in mismatches if row.get("riskLevel") in {"High", "Critical"}]),
        "total26AS": total_26as,
        "totalBooks": total_books,
        "totalMismatch": abs(total_26as - total_books),
        "blockedTDS": max(0.0, total_26as - total_books),
        "pendingClientQueries": len(
            [
                row
                for row in state["clientQueries"]
                if row.get("status") == "Open" and _row_matches_scope(row, scope)
            ]
        ),
        "pendingReviewerApprovals": len([row for row in client_years if row.get("status") == "Under Review"]),
        "recentActivity": [
            row for row in state["auditLogs"] if _row_matches_scope(row, scope)
        ][-10:][::-1],
    }


@router.get("/health")
def form26as_health() -> dict[str, Any]:
    return {"module": "TaxLens 26AS", "ok": True, "backend": "platform"}


@router.get("/dashboard")
def form26as_dashboard(request: Request, db: Session = Depends(get_db)) -> dict[str, Any]:
    return _dashboard_payload(load_state(db), request)


@router.get("/clients")
def list_clients(db: Session = Depends(get_db)) -> list[dict[str, Any]]:
    return load_state(db)["clients"]


@router.post("/clients", status_code=status.HTTP_201_CREATED)
def create_client(request: Request, payload: dict[str, Any], db: Session = Depends(get_db)) -> dict[str, Any]:
    state = load_state(db)
    client = create_entity({"archived": False, **payload})
    state["clients"].append(client)
    push_audit(state, _actor_id(request), "ADD_CLIENT", "Client", client["id"], None, client)
    save_state(db, state)
    db.commit()
    return client


@router.patch("/clients/{client_id}")
def update_client(client_id: str, request: Request, payload: dict[str, Any], db: Session = Depends(get_db)) -> dict[str, Any]:
    state = load_state(db)
    client = find_by_id(state["clients"], client_id)
    if not client:
        return _error(status.HTTP_404_NOT_FOUND, "Client not found")
    before = deepcopy(client)
    client.update(payload)
    client["updatedAt"] = now_iso()
    push_audit(state, _actor_id(request), "UPDATE_CLIENT", "Client", client_id, before, client)
    save_state(db, state)
    db.commit()
    return client


@router.get("/years")
def list_years(db: Session = Depends(get_db)) -> list[dict[str, Any]]:
    return load_state(db)["clientYears"]


@router.post("/years", status_code=status.HTTP_201_CREATED)
def create_year(request: Request, payload: dict[str, Any], db: Session = Depends(get_db)) -> dict[str, Any]:
    state = load_state(db)
    client_id = str(payload.get("clientId") or payload.get("client_id") or "")
    financial_year = _normalize_financial_year(payload.get("financialYear") or payload.get("financial_year")) or str(
        payload.get("financialYear") or payload.get("financial_year") or ""
    )
    existing = next(
        (
            row
            for row in state["clientYears"]
            if str(row.get("clientId") or "") == client_id
            and _normalize_financial_year(row.get("financialYear")) == _normalize_financial_year(financial_year)
        ),
        None,
    )
    if existing:
        return existing
    year = create_entity(
        {
            "locked": False,
            **payload,
            "clientId": client_id,
            "financialYear": financial_year,
            "assessmentYear": str(payload.get("assessmentYear") or payload.get("assessment_year") or _assessment_year_from_fy(financial_year)),
        }
    )
    state["clientYears"].append(year)
    push_audit(state, _actor_id(request), "ADD_YEAR", "ClientYear", year["id"], None, year)
    save_state(db, state)
    db.commit()
    return year


@router.get("/client-room/queries")
def list_client_queries(db: Session = Depends(get_db)) -> list[dict[str, Any]]:
    return load_state(db)["clientQueries"]


@router.get("/client-room/{client_id}")
def get_client_room(client_id: str, db: Session = Depends(get_db)) -> dict[str, Any]:
    state = load_state(db)
    client = find_by_id(state["clients"], client_id)
    if not client:
        return _error(status.HTTP_404_NOT_FOUND, "Client not found")
    return {
        "client": client,
        "pendingDocuments": [
            row for row in state["uploadedDocuments"] if row.get("clientId") == client_id and not row.get("archived")
        ],
        "queries": [row for row in state["clientQueries"] if row.get("clientId") == client_id],
        "years": [row for row in state["clientYears"] if row.get("clientId") == client_id],
    }


@router.post("/client-room/query", status_code=status.HTTP_201_CREATED)
def create_client_query(payload: dict[str, Any], db: Session = Depends(get_db)) -> dict[str, Any]:
    state = load_state(db)
    query = create_entity({**payload, "status": payload.get("status") or "Open", "replies": payload.get("replies") or []})
    state["clientQueries"].append(query)
    state["notifications"].append(
        create_entity(
            {
                "userId": payload.get("assignedTo") or "manager",
                "title": "New Client Query",
                "message": f"Client query raised for client {payload.get('clientId')}",
                "read": False,
            }
        )
    )
    save_state(db, state)
    db.commit()
    return query


@router.patch("/client-room/query/{query_id}/reply")
def reply_client_query(query_id: str, payload: dict[str, Any], db: Session = Depends(get_db)) -> dict[str, Any]:
    state = load_state(db)
    query = find_by_id(state["clientQueries"], query_id)
    if not query:
        return _error(status.HTTP_404_NOT_FOUND, "Query not found")
    query["replies"] = [*(query.get("replies") or []), payload.get("reply")]
    if payload.get("status"):
        query["status"] = payload["status"]
    query["updatedAt"] = now_iso()
    save_state(db, state)
    db.commit()
    return query


@router.get("/documents")
def list_documents(db: Session = Depends(get_db)) -> list[dict[str, Any]]:
    return load_state(db)["uploadedDocuments"]


@router.patch("/documents/{document_id}/archive")
def archive_document(document_id: str, request: Request, db: Session = Depends(get_db)) -> dict[str, Any]:
    state = load_state(db)
    document = find_by_id(state["uploadedDocuments"], document_id)
    if not document:
        return _error(status.HTTP_404_NOT_FOUND, "Document not found")
    document["archived"] = True
    document["updatedAt"] = now_iso()
    push_audit(state, _actor_id(request), "ARCHIVE_DOCUMENT", "UploadedDocument", document_id, None, document)
    save_state(db, state)
    db.commit()
    return document


@router.patch("/documents/{document_id}/link-mismatch")
def link_document_mismatch(document_id: str, payload: dict[str, Any], db: Session = Depends(get_db)) -> dict[str, Any]:
    state = load_state(db)
    document = find_by_id(state["uploadedDocuments"], document_id)
    if not document:
        return _error(status.HTTP_404_NOT_FOUND, "Document not found")
    document["linkedMismatchId"] = payload.get("linkedMismatchId")
    document["updatedAt"] = now_iso()
    save_state(db, state)
    db.commit()
    return document


@router.post("/documents/{document_id}/tags", status_code=status.HTTP_201_CREATED)
def create_document_tag(document_id: str, payload: dict[str, Any], db: Session = Depends(get_db)) -> dict[str, Any]:
    state = load_state(db)
    tag = create_entity({"documentId": document_id, "tag": payload.get("tag")})
    state["documentTags"].append(tag)
    save_state(db, state)
    db.commit()
    return tag


@router.get("/documents/{document_id}/tags")
def list_document_tags(document_id: str, db: Session = Depends(get_db)) -> list[dict[str, Any]]:
    return [row for row in load_state(db)["documentTags"] if row.get("documentId") == document_id]


@router.get("/users")
def list_users(db: Session = Depends(get_db)) -> list[dict[str, Any]]:
    return load_state(db)["users"]


@router.post("/users", status_code=status.HTTP_201_CREATED)
def create_user(payload: dict[str, Any], db: Session = Depends(get_db)) -> dict[str, Any]:
    state = load_state(db)
    user = create_entity(payload)
    state["users"].append(user)
    save_state(db, state)
    db.commit()
    return user


@router.patch("/users/{user_id}")
def update_user(user_id: str, payload: dict[str, Any], db: Session = Depends(get_db)) -> dict[str, Any]:
    state = load_state(db)
    user = find_by_id(state["users"], user_id)
    if not user:
        return _error(status.HTTP_404_NOT_FOUND, "User not found")
    user.update(payload)
    user["updatedAt"] = now_iso()
    save_state(db, state)
    db.commit()
    return user


@router.get("/notifications")
def list_notifications(db: Session = Depends(get_db)) -> list[dict[str, Any]]:
    return load_state(db)["notifications"]


@router.patch("/notifications/{notification_id}/read")
def read_notification(notification_id: str, db: Session = Depends(get_db)) -> dict[str, Any]:
    state = load_state(db)
    notification = find_by_id(state["notifications"], notification_id)
    if not notification:
        return _error(status.HTTP_404_NOT_FOUND, "Notification not found")
    notification["read"] = True
    notification["updatedAt"] = now_iso()
    save_state(db, state)
    db.commit()
    return notification

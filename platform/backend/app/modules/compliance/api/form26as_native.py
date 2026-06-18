from __future__ import annotations

import csv
import io
import re
from copy import deepcopy
from typing import Any

from fastapi import APIRouter, Depends, File, Form, Request, UploadFile, status
from fastapi.responses import JSONResponse, Response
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
PAN_RE = re.compile(r"^[A-Z]{5}[0-9]{4}[A-Z]$")
TAN_RE = re.compile(r"^[A-Z]{4}[0-9]{5}[A-Z]$")
CUSTOMER_PROFILE_COLUMNS = ["Customer Name", "PAN", "TAN", "Ledgers"]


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


def _profile_text(value: Any) -> str:
    return str(value if value is not None else "").strip()


def _profile_pan(value: Any) -> str:
    return _profile_text(value).upper()


def _profile_entity_identity(source: dict[str, Any]) -> dict[str, str]:
    return {
        "entity_name": _profile_text(
            source.get("entity_name")
            or source.get("entityName")
            or source.get("company_name")
            or source.get("companyName")
        ),
        "entity_pan": _profile_pan(
            source.get("entity_pan")
            or source.get("entityPan")
            or source.get("company_pan")
            or source.get("companyPan")
            or source.get("pan")
        ),
    }


def _apply_profile_entity_identity(target: dict[str, Any], identity: dict[str, str]) -> dict[str, Any]:
    if identity.get("entity_name"):
        target["entity_name"] = identity["entity_name"]
    if identity.get("entity_pan"):
        target["entity_pan"] = identity["entity_pan"]
    return target


def _profile_entity_identity_matches(row: dict[str, Any], identity: dict[str, str]) -> bool:
    row_pan = _profile_pan(row.get("entity_pan") or row.get("entityPan") or row.get("company_pan") or row.get("companyPan"))
    row_name = _profile_text(row.get("entity_name") or row.get("entityName") or row.get("company_name") or row.get("companyName")).lower()
    identity_pan = _profile_pan(identity.get("entity_pan"))
    identity_name = _profile_text(identity.get("entity_name")).lower()
    return bool((identity_pan and row_pan == identity_pan) or (identity_name and row_name == identity_name))


def _recover_profile_rows_for_entity(
    rows: list[dict[str, Any]],
    entity_id: str,
    identity: dict[str, str],
    is_deleted: Any,
) -> bool:
    target_entity_id = str(entity_id or "")
    if not target_entity_id or (not identity.get("entity_name") and not identity.get("entity_pan")):
        return False
    has_current_rows = any(str(row.get("entity_id") or "") == target_entity_id and not is_deleted(row) for row in rows)
    if has_current_rows:
        return False

    candidates = [
        row
        for row in rows
        if str(row.get("entity_id") or "")
        and str(row.get("entity_id") or "") != target_entity_id
        and not is_deleted(row)
    ]
    matching_ids = {
        str(row.get("entity_id") or "")
        for row in candidates
        if _profile_entity_identity_matches(row, identity)
    }
    recover_from_entity_id = next(iter(matching_ids)) if len(matching_ids) == 1 else ""

    if not recover_from_entity_id:
        legacy_ids = {
            str(row.get("entity_id") or "")
            for row in candidates
            if not _profile_text(row.get("entity_name") or row.get("entityName"))
            and not _profile_pan(row.get("entity_pan") or row.get("entityPan"))
        }
        recover_from_entity_id = next(iter(legacy_ids)) if len(legacy_ids) == 1 else ""

    if not recover_from_entity_id:
        return False

    for row in rows:
        if str(row.get("entity_id") or "") != recover_from_entity_id:
            continue
        row["entity_id"] = target_entity_id
        _apply_profile_entity_identity(row, identity)
        row["updatedAt"] = now_iso()
    return True


def _profile_cell(row: dict[str, Any], candidates: tuple[str, ...]) -> Any:
    for key in candidates:
        value = row.get(key)
        if value is not None and str(value).strip() != "":
            return value

    normalized_map = {
        re.sub(r"[^a-z0-9]", "", str(key).strip().lower()): value
        for key, value in row.items()
    }
    for key in candidates:
        normalized_key = re.sub(r"[^a-z0-9]", "", str(key).strip().lower())
        if normalized_key in normalized_map:
            return normalized_map[normalized_key]
    return ""


def _profile_bool(value: Any) -> bool:
    return _profile_text(value).lower() in {"true", "yes", "y", "1"}


def _profile_upload_config_status(value: Any) -> str:
    raw = _profile_text(value).lower()
    if raw == "deleted":
        return "deleted"
    if raw == "inactive":
        return "inactive"
    return "active"


def _normalize_profile_upload_config_payload(row: dict[str, Any]) -> dict[str, Any]:
    payload = row.get("payload") if isinstance(row.get("payload"), dict) else row
    source = _profile_text(_profile_cell(payload, ("source", "data_source"))) or "tally"
    upload_mode = _profile_text(
        _profile_cell(payload, ("upload_mode", "upload_type", "books_template_or_ledger_upload"))
    ) or "books_template"
    has_multiple_branches = _profile_bool(
        _profile_cell(payload, ("has_multiple_branches", "multiple_branches", "is_multiple_branch"))
    )
    return {
        "upload_mode": upload_mode,
        "upload_type": upload_mode,
        "source": source,
        "data_source": source,
        "has_multiple_branches": has_multiple_branches,
        "tally_branch_mode": _profile_text(
            _profile_cell(payload, ("tally_branch_mode", "branch_mode", "tally_mode"))
        ),
        "branch_name": _profile_text(_profile_cell(payload, ("branch_name", "branch", "Branch Name"))),
        "tally_name": _profile_text(_profile_cell(payload, ("tally_name", "tally", "Tally Name"))),
    }


def _slugify_profile_key(value: Any) -> str:
    slug = re.sub(r"[^a-z0-9]+", "_", _profile_text(value).lower()).strip("_")
    return slug[:80]


def _build_profile_upload_config_key(payload: dict[str, Any], index: int) -> str:
    seed = "-".join(
        [
            _profile_text(payload.get("upload_mode")),
            _profile_text(payload.get("source")),
            _profile_text(payload.get("branch_name")),
            _profile_text(payload.get("tally_name")),
            "multi" if payload.get("has_multiple_branches") else "single",
            _profile_text(payload.get("tally_branch_mode")),
        ]
    )
    return f"profile-upload-config-{_slugify_profile_key(seed) or f'row_{index + 1}'}"


def _list_profile_upload_configs_for_entity(
    rows: list[dict[str, Any]],
    entity_id: str,
    include_deleted: bool = False,
) -> list[dict[str, Any]]:
    def _sort_key(row: dict[str, Any]) -> str:
        payload = row.get("payload") if isinstance(row.get("payload"), dict) else {}
        return _profile_text(payload.get("branch_name") or payload.get("tally_name") or row.get("record_key")).lower()

    return sorted(
        [
            row
            for row in rows
            if str(row.get("entity_id") or "") == str(entity_id or "")
            and (include_deleted or _profile_upload_config_status(row.get("status")) != "deleted")
        ],
        key=_sort_key,
    )


def _normalize_customer_profile_input(row: dict[str, Any]) -> dict[str, str]:
    return {
        "customer_name": _profile_text(
            _profile_cell(row, ("customer_name", "customerName", "Customer Name", "name", "Name", "Customer"))
        ),
        "pan": _profile_pan(_profile_cell(row, ("pan", "PAN", "Party PAN", "Customer PAN"))),
        "tan": _profile_pan(_profile_cell(row, ("tan", "TAN", "Party TAN", "Customer TAN"))),
        "ledgers": _profile_text(
            _profile_cell(row, ("ledgers", "Ledgers", "ledger", "Ledger", "ledger_name", "Ledger Name"))
        ),
    }


def _build_customer_profile_key(row: dict[str, Any]) -> str:
    pan = _profile_pan(row.get("pan"))
    if pan:
        return f"PAN:{pan}"
    return f"NAME:{_profile_text(row.get('customer_name')).lower()}"


def _validate_customer_profile(row: dict[str, Any]) -> list[str]:
    errors: list[str] = []
    if not _profile_text(row.get("customer_name")):
        errors.append("Customer Name is required")
    if not _profile_pan(row.get("pan")):
        errors.append("PAN is required")
    elif not PAN_RE.match(_profile_pan(row.get("pan"))):
        errors.append("PAN must be in valid format")
    if not _profile_pan(row.get("tan")):
        errors.append("TAN is required")
    elif not TAN_RE.match(_profile_pan(row.get("tan"))):
        errors.append("TAN must be in valid format")
    return errors


def _is_active_customer_profile(row: dict[str, Any]) -> bool:
    return _profile_text(row.get("status") or "active").lower() != "deleted"


def _find_existing_customer_profile(
    rows: list[dict[str, Any]],
    entity_id: str,
    row_id: str,
    record_key: str,
) -> dict[str, Any] | None:
    for candidate in rows:
        if str(candidate.get("entity_id") or "") != str(entity_id or ""):
            continue
        if row_id and str(candidate.get("id") or "") == str(row_id):
            return candidate
        if record_key and str(candidate.get("record_key") or "") == str(record_key):
            return candidate
    return None


def _customer_profile_duplicate_errors(
    row: dict[str, Any],
    rows: list[dict[str, Any]],
    current_id: str = "",
) -> list[str]:
    errors: list[str] = []
    pan = _profile_pan(row.get("pan"))
    tan = _profile_pan(row.get("tan"))
    duplicate_pan = next(
        (
            candidate
            for candidate in rows
            if _is_active_customer_profile(candidate)
            and str(candidate.get("id") or "") != str(current_id or "")
            and _profile_pan(candidate.get("pan")) == pan
        ),
        None,
    )
    if pan and duplicate_pan:
        errors.append(f"PAN {pan} already exists for another customer")
    duplicate_tan = next(
        (
            candidate
            for candidate in rows
            if _is_active_customer_profile(candidate)
            and str(candidate.get("id") or "") != str(current_id or "")
            and _profile_pan(candidate.get("tan")) == tan
        ),
        None,
    )
    if tan and duplicate_tan:
        errors.append(f"TAN {tan} already exists for another customer")
    return errors


def _list_customer_profiles_for_entity(
    rows: list[dict[str, Any]],
    entity_id: str,
    include_deleted: bool = False,
) -> list[dict[str, Any]]:
    return sorted(
        [
            row
            for row in rows
            if str(row.get("entity_id") or "") == str(entity_id or "")
            and (include_deleted or _is_active_customer_profile(row))
        ],
        key=lambda row: _profile_text(row.get("customer_name")).lower(),
    )


def _csv_response(rows: list[list[Any]], filename: str, quote_all: bool = False) -> Response:
    buffer = io.StringIO()
    writer = csv.writer(buffer, quoting=csv.QUOTE_ALL if quote_all else csv.QUOTE_MINIMAL, lineterminator="\n")
    writer.writerows(rows)
    return Response(
        content=buffer.getvalue().encode("utf-8"),
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


def _customer_profile_template_xlsx_response() -> Response:
    from openpyxl import Workbook

    workbook = Workbook()
    worksheet = workbook.active
    worksheet.title = "Customer Profile"
    worksheet.append(CUSTOMER_PROFILE_COLUMNS)
    worksheet.append(["Example Customer", "ABCDE1234F", "ABCD12345E", "Sales Ledger; TDS Receivable"])
    output = io.BytesIO()
    workbook.save(output)
    return Response(
        content=output.getvalue(),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": 'attachment; filename="26as_customer_profile_template.xlsx"'},
    )


def _parse_profile_upload_rows(file: UploadFile) -> list[dict[str, Any]]:
    content = file.file.read()
    filename = (file.filename or "").lower()
    content_type = (file.content_type or "").lower()
    if filename.endswith(".csv") or "csv" in content_type:
        text = content.decode("utf-8-sig")
        lines = [line for line in text.splitlines() if line.strip()]
        if not lines:
            return []
        reader = csv.reader(lines)
        parsed = list(reader)
        headers = parsed[0]
        return [
            {str(header): values[index] if index < len(values) else "" for index, header in enumerate(headers)}
            for values in parsed[1:]
        ]

    from openpyxl import load_workbook

    workbook = load_workbook(io.BytesIO(content), read_only=True, data_only=True)
    worksheet = workbook[workbook.sheetnames[0]]
    rows = list(worksheet.iter_rows(values_only=True))
    if not rows:
        return []
    headers = ["" if value is None else str(value) for value in rows[0]]
    parsed_rows: list[dict[str, Any]] = []
    for values in rows[1:]:
        parsed_rows.append(
            {
                header: "" if index >= len(values) or values[index] is None else values[index]
                for index, header in enumerate(headers)
            }
        )
    return parsed_rows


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


@router.get("/profile/upload-config")
def list_profile_upload_config(request: Request, db: Session = Depends(get_db)) -> dict[str, Any]:
    entity_id = str(request.query_params.get("entity_id") or request.query_params.get("entityId") or "")
    if not entity_id:
        return _error(status.HTTP_400_BAD_REQUEST, "entity_id is required")

    state = load_state(db)
    include_deleted = str(request.query_params.get("include_deleted") or "").lower() == "true"
    identity = _profile_entity_identity(dict(request.query_params))
    recovered = _recover_profile_rows_for_entity(
        state["profileUploadConfigs"],
        entity_id,
        identity,
        lambda row: _profile_upload_config_status(row.get("status")) == "deleted",
    )
    if recovered:
        save_state(db, state)
        db.commit()
    return {
        "entity_id": entity_id,
        "rows": _list_profile_upload_configs_for_entity(state["profileUploadConfigs"], entity_id, include_deleted),
    }


@router.post("/profile/upload-config/commit")
def commit_profile_upload_config(
    request: Request,
    payload: dict[str, Any],
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    entity_id = str(payload.get("entity_id") or payload.get("entityId") or "")
    if not entity_id:
        return _error(status.HTTP_400_BAD_REQUEST, "entity_id is required")

    state = load_state(db)
    state.setdefault("profileUploadConfigs", [])
    identity = _profile_entity_identity(payload)
    input_rows = payload.get("rows") if isinstance(payload.get("rows"), list) else []
    actor_id = _actor_id(request)
    counts = {"created": 0, "updated": 0, "deleted": 0, "skipped": 0}
    existing_rows = [
        row for row in state["profileUploadConfigs"] if str(row.get("entity_id") or "") == entity_id
    ]
    if not input_rows and existing_rows:
        return _error(
            status.HTTP_400_BAD_REQUEST,
            "No upload config rows were submitted. Existing upload configuration was left unchanged.",
        )

    existing_by_key = {str(row.get("record_key") or ""): row for row in existing_rows}
    next_rows: list[dict[str, Any]] = []
    used_keys: set[str] = set()

    for index, item in enumerate(input_rows):
        row_input = item if isinstance(item, dict) else {}
        row_payload = _normalize_profile_upload_config_payload(row_input)
        row_status = _profile_upload_config_status(row_input.get("status"))
        requested_key = _profile_text(row_input.get("record_key") or row_input.get("recordKey"))
        base_key = requested_key or _build_profile_upload_config_key(row_payload, index)
        record_key = base_key
        suffix = 1
        while record_key in used_keys:
            suffix += 1
            record_key = f"{base_key}-{suffix}"
        used_keys.add(record_key)
        existing = existing_by_key.get(record_key)

        if row_status == "deleted":
            if existing:
                push_audit(
                    state,
                    actor_id,
                    "PROFILE_UPLOAD_CONFIG_DELETE",
                    "ProfileUploadConfig",
                    existing.get("id"),
                    deepcopy(existing),
                    None,
                    {"entityId": entity_id},
                )
                counts["deleted"] += 1
            else:
                counts["skipped"] += 1
            continue

        if existing:
            before = deepcopy(existing)
            existing.update(
                {
                    "entity_id": entity_id,
                    "record_key": record_key,
                    "payload": row_payload,
                    "status": row_status,
                    "updatedAt": now_iso(),
                }
            )
            _apply_profile_entity_identity(existing, identity)
            next_rows.append(existing)
            push_audit(
                state,
                actor_id,
                "PROFILE_UPLOAD_CONFIG_UPDATE",
                "ProfileUploadConfig",
                existing.get("id"),
                before,
                existing,
                {"entityId": entity_id},
            )
            counts["updated"] += 1
            continue

        created = create_entity(
            {
                "entity_id": entity_id,
                **identity,
                "record_key": record_key,
                "payload": row_payload,
                "status": row_status,
            }
        )
        next_rows.append(created)
        push_audit(
            state,
            actor_id,
            "PROFILE_UPLOAD_CONFIG_CREATE",
            "ProfileUploadConfig",
            created["id"],
            None,
            created,
            {"entityId": entity_id},
        )
        counts["created"] += 1

    for row in existing_rows:
        record_key = str(row.get("record_key") or "")
        if record_key in used_keys:
            continue
        push_audit(
            state,
            actor_id,
            "PROFILE_UPLOAD_CONFIG_DELETE",
            "ProfileUploadConfig",
            row.get("id"),
            deepcopy(row),
            None,
            {"entityId": entity_id, "reason": "omitted_from_replace_request"},
        )
        counts["deleted"] += 1

    state["profileUploadConfigs"] = [
        row for row in state["profileUploadConfigs"] if str(row.get("entity_id") or "") != entity_id
    ] + next_rows
    save_state(db, state)
    db.commit()
    rows = _list_profile_upload_configs_for_entity(state["profileUploadConfigs"], entity_id, False)
    saved_at = now_iso()
    return {
        **counts,
        "entity_id": entity_id,
        "persisted": True,
        "database_rows": len(rows),
        "saved_at": saved_at,
        "rows": rows,
    }


@router.get("/profile/customers")
def list_profile_customers(request: Request, db: Session = Depends(get_db)) -> dict[str, Any]:
    entity_id = str(request.query_params.get("entity_id") or request.query_params.get("entityId") or "")
    if not entity_id:
        return _error(status.HTTP_400_BAD_REQUEST, "entity_id is required")

    state = load_state(db)
    include_deleted = str(request.query_params.get("include_deleted") or "").lower() == "true"
    identity = _profile_entity_identity(dict(request.query_params))
    recovered = _recover_profile_rows_for_entity(
        state["customerProfiles"],
        entity_id,
        identity,
        lambda row: not _is_active_customer_profile(row),
    )
    if recovered:
        save_state(db, state)
        db.commit()
    return {
        "entity_id": entity_id,
        "rows": _list_customer_profiles_for_entity(state["customerProfiles"], entity_id, include_deleted),
    }


@router.get("/profile/customers/template")
def download_profile_customers_template(request: Request) -> Response:
    rows = [
        CUSTOMER_PROFILE_COLUMNS,
        ["Example Customer", "ABCDE1234F", "ABCD12345E", "Sales Ledger; TDS Receivable"],
    ]
    if str(request.query_params.get("format") or "").lower() == "csv":
        return _csv_response(rows, "26as_customer_profile_template.csv", quote_all=True)
    return _customer_profile_template_xlsx_response()


@router.post("/profile/customers/upload-preview")
def preview_profile_customers_upload(
    file: UploadFile | None = File(None),
    entity_id: str = Form(""),
    entityId: str = Form(""),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    if not file:
        return _error(status.HTTP_400_BAD_REQUEST, "Upload file is required")

    state = load_state(db)
    parsed_rows = _parse_profile_upload_rows(file)
    resolved_entity_id = str(entity_id or entityId or "")
    saved_rows = (
        _list_customer_profiles_for_entity(state["customerProfiles"], resolved_entity_id, False)
        if resolved_entity_id
        else []
    )
    seen_pan: dict[str, int] = {}
    seen_tan: dict[str, int] = {}
    preview_rows: list[dict[str, Any]] = []

    for index, raw in enumerate(parsed_rows):
        row_payload = _normalize_customer_profile_input(raw)
        validation_errors = _validate_customer_profile(row_payload)
        record_key = _build_customer_profile_key(row_payload)
        pan = _profile_pan(row_payload.get("pan"))
        tan = _profile_pan(row_payload.get("tan"))
        if pan and pan in seen_pan:
            validation_errors.append(f"Duplicate PAN {pan} in upload file")
        if tan and tan in seen_tan:
            validation_errors.append(f"Duplicate TAN {tan} in upload file")
        if pan:
            seen_pan[pan] = seen_pan.get(pan, 0) + 1
        if tan:
            seen_tan[tan] = seen_tan.get(tan, 0) + 1

        saved_by_pan = next((row for row in saved_rows if pan and _profile_pan(row.get("pan")) == pan), None)
        duplicate_saved_tan = next(
            (
                row
                for row in saved_rows
                if tan
                and _profile_pan(row.get("tan")) == tan
                and (not saved_by_pan or str(row.get("id") or "") != str(saved_by_pan.get("id") or ""))
            ),
            None,
        )
        if duplicate_saved_tan:
            validation_errors.append(f"TAN {tan} already exists for another saved customer")

        preview_rows.append(
            {
                "row_number": index + 2,
                "status": "invalid" if validation_errors else "valid",
                "record_key": record_key,
                "payload": row_payload,
                "errors": validation_errors,
            }
        )

    return {
        "file_name": file.filename,
        "total_rows": len(preview_rows),
        "valid_rows": len([row for row in preview_rows if row["status"] == "valid"]),
        "invalid_rows": len([row for row in preview_rows if row["status"] != "valid"]),
        "preview_rows": preview_rows,
        "errors": [
            {"row_number": row["row_number"], "message": ", ".join(row["errors"])}
            for row in preview_rows
            if row["errors"]
        ],
    }


@router.post("/profile/customers/commit-summary")
def commit_profile_customers_summary(
    request: Request,
    payload: dict[str, Any],
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    entity_id = str(payload.get("entity_id") or payload.get("entityId") or "")
    if not entity_id:
        return _error(status.HTTP_400_BAD_REQUEST, "entity_id is required")

    state = load_state(db)
    state.setdefault("customerProfiles", [])
    identity = _profile_entity_identity(payload)
    items = payload.get("items") if isinstance(payload.get("items"), list) else []
    selected = [item for item in items if isinstance(item, dict) and item.get("saveable") is not False]
    actor_id = _actor_id(request)
    counts = {"created": 0, "updated": 0, "deleted": 0, "skipped": 0}
    operations: list[dict[str, Any]] = []

    for index, item in enumerate(selected):
        category = _profile_text(item.get("category")).lower()
        item_row = item.get("row") if isinstance(item.get("row"), dict) else {}
        source_row = item_row or item
        row_payload = _normalize_customer_profile_input(source_row)
        row_id = str(item.get("id") or item_row.get("id") or "")
        record_key = _build_customer_profile_key(row_payload)
        existing = _find_existing_customer_profile(state["customerProfiles"], entity_id, row_id, record_key)
        operations.append(
            {
                "item": item,
                "index": index,
                "category": category,
                "row": row_payload,
                "row_id": row_id,
                "record_key": record_key,
                "existing": existing,
            }
        )

    delete_ids = {
        str(operation["existing"].get("id") if operation.get("existing") else operation.get("row_id") or "")
        for operation in operations
        if operation["category"] == "deleted" or operation["item"].get("marked_deleted")
    }
    delete_ids.discard("")
    active_rows_after_deletes = [
        row
        for row in state["customerProfiles"]
        if str(row.get("entity_id") or "") == entity_id
        and _is_active_customer_profile(row)
        and str(row.get("id") or "") not in delete_ids
    ]
    validation_issues: list[str] = []
    selected_pan_owners: dict[str, str] = {}
    selected_tan_owners: dict[str, str] = {}

    for operation in operations:
        if operation["category"] == "deleted" or operation["item"].get("marked_deleted"):
            continue
        row_payload = operation["row"]
        row_label = row_payload.get("customer_name") or row_payload.get("pan") or f"Row {operation['index'] + 1}"
        current_id = str(operation["existing"].get("id") if operation.get("existing") else operation.get("row_id") or "")
        for message in _validate_customer_profile(row_payload):
            validation_issues.append(f"{row_label}: {message}")
        for message in _customer_profile_duplicate_errors(row_payload, active_rows_after_deletes, current_id):
            validation_issues.append(f"{row_label}: {message}")

        owner_key = (
            current_id
            or str(
                operation["item"].get("local_id")
                or (
                    operation["item"].get("row", {}).get("local_id")
                    if isinstance(operation["item"].get("row"), dict)
                    else ""
                )
                or ""
            )
            or f"new-{operation['index']}"
        )
        pan = _profile_pan(row_payload.get("pan"))
        tan = _profile_pan(row_payload.get("tan"))
        if pan:
            previous_owner = selected_pan_owners.get(pan)
            if previous_owner and previous_owner != owner_key:
                validation_issues.append(f"{row_label}: Duplicate PAN {pan} in selected rows")
            selected_pan_owners[pan] = owner_key
        if tan:
            previous_owner = selected_tan_owners.get(tan)
            if previous_owner and previous_owner != owner_key:
                validation_issues.append(f"{row_label}: Duplicate TAN {tan} in selected rows")
            selected_tan_owners[tan] = owner_key

    if validation_issues:
        return JSONResponse(
            status_code=status.HTTP_400_BAD_REQUEST,
            content={"error": validation_issues[0], "details": validation_issues},
        )

    for operation in operations:
        item = operation["item"]
        category = operation["category"]
        row_payload = operation["row"]
        record_key = operation["record_key"]
        existing = operation["existing"]

        if category == "deleted" or item.get("marked_deleted"):
            if not existing:
                counts["skipped"] += 1
                continue
            before = deepcopy(existing)
            existing["status"] = "deleted"
            existing["updatedAt"] = now_iso()
            push_audit(
                state,
                actor_id,
                "CUSTOMER_PROFILE_DELETE",
                "CustomerProfile",
                existing.get("id"),
                before,
                existing,
                {"entityId": entity_id},
            )
            counts["deleted"] += 1
            continue

        if existing:
            before = deepcopy(existing)
            existing.update(
                {
                    **row_payload,
                    "entity_id": entity_id,
                    "record_key": record_key,
                    "status": "active",
                    "updatedAt": now_iso(),
                }
            )
            _apply_profile_entity_identity(existing, identity)
            push_audit(
                state,
                actor_id,
                "CUSTOMER_PROFILE_UPDATE",
                "CustomerProfile",
                existing.get("id"),
                before,
                existing,
                {"entityId": entity_id},
            )
            counts["updated"] += 1
            continue

        created = create_entity(
            {
                "entity_id": entity_id,
                **identity,
                "record_key": record_key,
                "status": "active",
                **row_payload,
            }
        )
        state["customerProfiles"].append(created)
        push_audit(
            state,
            actor_id,
            "CUSTOMER_PROFILE_CREATE",
            "CustomerProfile",
            created["id"],
            None,
            created,
            {"entityId": entity_id},
        )
        counts["created"] += 1

    save_state(db, state)
    db.commit()
    rows = _list_customer_profiles_for_entity(state["customerProfiles"], entity_id, False)
    saved_at = now_iso()
    return {
        **counts,
        "entity_id": entity_id,
        "persisted": True,
        "database_rows": len(rows),
        "saved_at": saved_at,
        "rows": rows,
    }

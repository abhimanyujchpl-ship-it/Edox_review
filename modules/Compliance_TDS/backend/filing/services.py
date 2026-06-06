from __future__ import annotations

from collections import Counter, defaultdict
from datetime import datetime
import json
from typing import Any
from uuid import uuid4

from fastapi import HTTPException
from sqlalchemy import String, func
from sqlalchemy.orm import Session

from .constants import (
    CORE_ENTITY_ORDER,
    EDGE_CASES,
    ENTITY_DEFINITIONS,
    EXCEL_TEMPLATE_LIST,
    FILING_STATUSES,
    FORM_TYPES,
    REPORT_TYPES,
    RETURN_TYPES,
    VALIDATION_RULES,
    WORKFLOW_24Q,
    WORKFLOW_26Q,
)
from .excel import build_simple_pdf, export_rows_csv, export_rows_xlsx, parse_excel_rows
from .models import (
    ENTITY_MODEL_MAP,
    TdsCorrectionReturn,
    TdsCorrectionVersion,
    TdsExportHistory,
    TdsFilingAuditLog,
    TdsFilingSetup,
    TdsFilingStatusHistory,
    TdsForm16ARecord,
    TdsForm16Record,
    TdsFvuErrorReport,
    TdsFvuFile,
    TdsImportHistory,
    TdsReportSnapshot,
    TdsReturnFile,
    TdsValidationError,
)
from .validators import (
    build_cross_entity_validation,
    compute_24q_tax_summary,
    compute_26q_tds,
    get_entity_unique_key,
    normalize_pan,
    normalize_text,
    to_number,
    validate_entity_row,
)


def company_scope(company_id: int | None) -> int:
    if not company_id or company_id <= 0:
        raise HTTPException(status_code=400, detail="Missing company_id")
    return int(company_id)


def actor_name(user: Any) -> str:
    return str(
        getattr(user, "email", None)
        or getattr(user, "username", None)
        or getattr(user, "id", None)
        or "system"
    )


def _serialize_setup(row: TdsFilingSetup) -> dict[str, Any]:
    return {
        "id": row.id,
        "company_id": row.company_id,
        "filing_id": row.filing_id,
        "financial_year": row.financial_year,
        "quarter": row.quarter,
        "form_type": row.form_type,
        "return_type": row.return_type,
        "filing_status": row.filing_status,
        "token_number": row.token_number,
        "previous_token_number": row.previous_token_number,
        "correction_sequence": row.correction_sequence,
        "is_active": bool(row.is_active),
        "payload": row.payload or {},
        "created_at": row.created_at.isoformat() if row.created_at else None,
        "updated_at": row.updated_at.isoformat() if row.updated_at else None,
    }


def _serialize_entity_row(row: Any) -> dict[str, Any]:
    return {
        "id": row.id,
        "company_id": row.company_id,
        "filing_id": row.filing_id,
        "record_key": row.record_key,
        "status": row.status,
        "version_no": row.version_no,
        "payload": row.payload or {},
        "created_by": row.created_by,
        "updated_by": row.updated_by,
        "created_at": row.created_at.isoformat() if row.created_at else None,
        "updated_at": row.updated_at.isoformat() if row.updated_at else None,
    }


def _log_audit(
    db: Session,
    company_id: int,
    filing_id: str,
    module: str,
    action: str,
    entity_name: str,
    entity_key: str,
    actor: str,
    before_values: dict[str, Any] | None = None,
    after_values: dict[str, Any] | None = None,
    metadata: dict[str, Any] | None = None,
) -> None:
    db.add(
        TdsFilingAuditLog(
            company_id=company_id,
            filing_id=filing_id,
            module=module,
            action=action,
            entity_name=entity_name,
            entity_key=entity_key,
            before_values=before_values or {},
            after_values=after_values or {},
            metadata_json=metadata or {},
            actor=actor,
        )
    )


def get_manifest() -> dict[str, Any]:
    return {
        "forms": list(FORM_TYPES),
        "return_types": list(RETURN_TYPES),
        "filing_statuses": list(FILING_STATUSES),
        "excel_templates": list(EXCEL_TEMPLATE_LIST),
        "report_types": list(REPORT_TYPES),
        "validation_rules": list(VALIDATION_RULES),
        "edge_cases": list(EDGE_CASES),
        "workflow": {
            "24Q": WORKFLOW_24Q,
            "26Q": WORKFLOW_26Q,
            "27Q": WORKFLOW_26Q,
            "27EQ": WORKFLOW_26Q,
        },
        "entities": {
            key: {
                "label": definition.label,
                "fields": definition.fields,
                "required": sorted(list(definition.required)),
                "unique": definition.unique,
            }
            for key, definition in ENTITY_DEFINITIONS.items()
        },
    }


def save_filing_setup(
    db: Session,
    company_id: int,
    actor: str,
    payload: dict[str, Any],
) -> dict[str, Any]:
    filing_id = normalize_text(payload.get("filing_id")) or f"FILING-{datetime.utcnow().strftime('%Y%m%d%H%M%S')}-{uuid4().hex[:6]}"
    row = (
        db.query(TdsFilingSetup)
        .filter(TdsFilingSetup.company_id == company_id, TdsFilingSetup.filing_id == filing_id)
        .first()
    )
    before = _serialize_setup(row) if row else {}

    if row:
        row.financial_year = normalize_text(payload.get("financial_year") or row.financial_year)
        row.quarter = normalize_text(payload.get("quarter") or row.quarter).upper()
        row.form_type = normalize_text(payload.get("form_type") or row.form_type).upper()
        row.return_type = normalize_text(payload.get("return_type") or row.return_type)
        row.token_number = normalize_text(payload.get("token_number") or row.token_number)
        row.previous_token_number = normalize_text(payload.get("previous_token_number") or row.previous_token_number)
        row.correction_sequence = int(payload.get("correction_sequence") or row.correction_sequence or 0)
        row.updated_by = actor
        row.payload = {**(row.payload or {}), **(payload.get("payload") or {})}
    else:
        row = TdsFilingSetup(
            company_id=company_id,
            filing_id=filing_id,
            financial_year=normalize_text(payload.get("financial_year")),
            quarter=normalize_text(payload.get("quarter")).upper(),
            form_type=normalize_text(payload.get("form_type")).upper(),
            return_type=normalize_text(payload.get("return_type") or "Original"),
            token_number=normalize_text(payload.get("token_number")),
            previous_token_number=normalize_text(payload.get("previous_token_number")),
            correction_sequence=int(payload.get("correction_sequence") or 0),
            payload=payload.get("payload") or {},
            created_by=actor,
            updated_by=actor,
        )
        db.add(row)

    db.flush()
    db.add(
        TdsFilingStatusHistory(
            company_id=company_id,
            filing_id=filing_id,
            from_status=(before.get("filing_status") or "") if before else "",
            to_status=row.filing_status,
            notes="Setup saved",
            actor=actor,
        )
    )
    _log_audit(
        db,
        company_id,
        filing_id,
        module="setup",
        action="save",
        entity_name="filing_setups",
        entity_key=filing_id,
        actor=actor,
        before_values=before,
        after_values=_serialize_setup(row),
    )
    db.commit()
    db.refresh(row)
    return _serialize_setup(row)


def list_filing_setups(
    db: Session,
    company_id: int,
    financial_year: str = "",
    quarter: str = "",
    form_type: str = "",
    status: str = "",
) -> list[dict[str, Any]]:
    query = db.query(TdsFilingSetup).filter(TdsFilingSetup.company_id == company_id)
    if financial_year:
        query = query.filter(TdsFilingSetup.financial_year == financial_year)
    if quarter:
        query = query.filter(TdsFilingSetup.quarter == quarter.upper())
    if form_type:
        query = query.filter(TdsFilingSetup.form_type == form_type.upper())
    if status:
        query = query.filter(TdsFilingSetup.filing_status == status)
    rows = query.order_by(TdsFilingSetup.updated_at.desc(), TdsFilingSetup.id.desc()).all()
    return [_serialize_setup(x) for x in rows]


def get_filing_setup(db: Session, company_id: int, filing_id: str) -> TdsFilingSetup:
    row = (
        db.query(TdsFilingSetup)
        .filter(TdsFilingSetup.company_id == company_id, TdsFilingSetup.filing_id == filing_id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Filing setup not found")
    return row


def delete_filing_setup(db: Session, company_id: int, filing_id: str, actor: str) -> dict[str, Any]:
    row = get_filing_setup(db, company_id, filing_id)
    before = _serialize_setup(row)
    row.is_active = False
    row.updated_by = actor
    row.filing_status = "Draft"
    db.add(
        TdsFilingStatusHistory(
            company_id=company_id,
            filing_id=filing_id,
            from_status=before.get("filing_status", ""),
            to_status="Draft",
            notes="Filing archived",
            actor=actor,
        )
    )
    _log_audit(
        db,
        company_id,
        filing_id,
        module="setup",
        action="archive",
        entity_name="filing_setups",
        entity_key=filing_id,
        actor=actor,
        before_values=before,
        after_values=_serialize_setup(row),
    )
    db.commit()
    return {"detail": "Filing setup archived", "filing_id": filing_id}


def update_filing_status(
    db: Session,
    company_id: int,
    filing_id: str,
    to_status: str,
    notes: str,
    actor: str,
) -> dict[str, Any]:
    row = get_filing_setup(db, company_id, filing_id)
    from_status = row.filing_status
    row.filing_status = to_status
    row.updated_by = actor
    db.add(
        TdsFilingStatusHistory(
            company_id=company_id,
            filing_id=filing_id,
            from_status=from_status,
            to_status=to_status,
            notes=notes,
            actor=actor,
        )
    )
    _log_audit(
        db,
        company_id,
        filing_id,
        module="status",
        action="update",
        entity_name="filing_status_history",
        entity_key=filing_id,
        actor=actor,
        before_values={"status": from_status},
        after_values={"status": to_status},
        metadata={"notes": notes},
    )
    db.commit()
    return {"detail": "Status updated", "filing_id": filing_id, "from_status": from_status, "to_status": to_status}


def resolve_entity_model(entity_name: str) -> Any:
    model = ENTITY_MODEL_MAP.get(entity_name)
    if not model:
        raise HTTPException(status_code=400, detail=f"Unsupported entity: {entity_name}")
    return model


def _build_record_key(entity_name: str, payload: dict[str, Any], fallback: str = "") -> str:
    definition = ENTITY_DEFINITIONS.get(entity_name)
    if definition:
        unique_values = [normalize_text(payload.get(field)).upper() for field in definition.unique]
        joined = "|".join(unique_values).strip("|")
        if joined:
            return joined
    if fallback:
        return fallback
    return f"{entity_name.upper()}-{uuid4().hex[:10]}"


def list_entity_records(
    db: Session,
    company_id: int,
    filing_id: str,
    entity_name: str,
    search: str = "",
    status: str = "",
    page: int = 1,
    page_size: int = 100,
) -> dict[str, Any]:
    model = resolve_entity_model(entity_name)
    safe_page = max(page, 1)
    safe_size = max(1, min(page_size, 500))

    query = db.query(model).filter(model.company_id == company_id, model.filing_id == filing_id)
    if status:
        query = query.filter(model.status == status)
    if search:
        pattern = f"%{search.strip().lower()}%"
        query = query.filter(func.lower(func.cast(model.payload, String)).like(pattern))

    total = query.count()
    rows = (
        query.order_by(model.updated_at.desc(), model.id.desc())
        .offset((safe_page - 1) * safe_size)
        .limit(safe_size)
        .all()
    )
    return {
        "total": total,
        "page": safe_page,
        "page_size": safe_size,
        "rows": [_serialize_entity_row(x) for x in rows],
    }


def save_entity_record(
    db: Session,
    company_id: int,
    filing_id: str,
    entity_name: str,
    payload: dict[str, Any],
    actor: str,
    record_key: str = "",
    status: str = "active",
) -> dict[str, Any]:
    model = resolve_entity_model(entity_name)
    normalized, errors = validate_entity_row(entity_name, payload)
    if errors:
        raise HTTPException(status_code=400, detail={"message": "Validation failed", "errors": errors})

    key = record_key or _build_record_key(entity_name, normalized)
    row = (
        db.query(model)
        .filter(model.company_id == company_id, model.filing_id == filing_id, model.record_key == key)
        .first()
    )
    before = _serialize_entity_row(row) if row else {}
    if row:
        row.payload = normalized
        row.status = status or row.status
        row.updated_by = actor
        row.version_no = int(row.version_no or 1) + 1
    else:
        row = model(
            company_id=company_id,
            filing_id=filing_id,
            record_key=key,
            status=status or "active",
            payload=normalized,
            version_no=1,
            created_by=actor,
            updated_by=actor,
        )
        db.add(row)
    _log_audit(
        db,
        company_id,
        filing_id,
        module="entity",
        action="save" if before else "create",
        entity_name=entity_name,
        entity_key=key,
        actor=actor,
        before_values=before,
        after_values={"payload": normalized, "status": status or "active"},
    )
    db.commit()
    db.refresh(row)
    return _serialize_entity_row(row)


def delete_entity_record(
    db: Session,
    company_id: int,
    filing_id: str,
    entity_name: str,
    record_id: int,
    actor: str,
) -> dict[str, Any]:
    model = resolve_entity_model(entity_name)
    row = (
        db.query(model)
        .filter(model.company_id == company_id, model.filing_id == filing_id, model.id == record_id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Record not found")
    before = _serialize_entity_row(row)
    row.status = "deleted"
    row.version_no = int(row.version_no or 1) + 1
    row.updated_by = actor
    _log_audit(
        db,
        company_id,
        filing_id,
        module="entity",
        action="delete",
        entity_name=entity_name,
        entity_key=row.record_key,
        actor=actor,
        before_values=before,
        after_values={"status": "deleted"},
    )
    db.commit()
    return {"detail": "Record deleted", "id": record_id}


def bulk_save_entity_records(
    db: Session,
    company_id: int,
    filing_id: str,
    entity_name: str,
    rows: list[dict[str, Any]],
    actor: str,
    replace_existing: bool = False,
) -> dict[str, Any]:
    model = resolve_entity_model(entity_name)
    if replace_existing:
        db.query(model).filter(model.company_id == company_id, model.filing_id == filing_id).delete()

    seen_keys: set[str] = set()
    success_count = 0
    error_rows: list[dict[str, Any]] = []

    for idx, row in enumerate(rows, start=1):
        normalized, errors = validate_entity_row(entity_name, row)
        key = _build_record_key(entity_name, normalized, fallback=normalize_text(row.get("record_key")))
        if key in seen_keys:
            errors.append({"field": "record_key", "error_code": "DUPLICATE_RECORD", "message": "Duplicate unique key in upload"})
        seen_keys.add(key)
        if errors:
            error_rows.append({"row_number": idx, "row_key": key, "errors": errors, "row": row})
            continue

        existing = (
            db.query(model)
            .filter(model.company_id == company_id, model.filing_id == filing_id, model.record_key == key)
            .first()
        )
        if existing:
            existing.payload = normalized
            existing.updated_by = actor
            existing.version_no = int(existing.version_no or 1) + 1
            existing.status = "active"
        else:
            db.add(
                model(
                    company_id=company_id,
                    filing_id=filing_id,
                    record_key=key,
                    status="active",
                    version_no=1,
                    payload=normalized,
                    created_by=actor,
                    updated_by=actor,
                )
            )
        success_count += 1

    _log_audit(
        db,
        company_id,
        filing_id,
        module="entity_bulk",
        action="save",
        entity_name=entity_name,
        entity_key=filing_id,
        actor=actor,
        metadata={"total_rows": len(rows), "success_count": success_count, "error_count": len(error_rows)},
    )
    db.commit()
    return {
        "detail": "Bulk save processed",
        "entity_name": entity_name,
        "total_rows": len(rows),
        "saved_rows": success_count,
        "error_rows": len(error_rows),
        "errors": error_rows[:1000],
    }


def prepare_import_preview(
    db: Session,
    company_id: int,
    filing_id: str,
    entity_name: str,
    file_name: str,
    file_bytes: bytes,
    actor: str,
) -> dict[str, Any]:
    parsed_rows = parse_excel_rows(file_bytes)
    if not parsed_rows:
        raise HTTPException(status_code=400, detail="Uploaded file has no data rows")

    valid_rows: list[dict[str, Any]] = []
    invalid_rows: list[dict[str, Any]] = []
    unique_seen: set[str] = set()

    for row in parsed_rows:
        row_no = int(row.get("__row_number") or 0)
        source_row = {k: v for k, v in row.items() if not k.startswith("__")}
        normalized, errors = validate_entity_row(entity_name, source_row)
        unique_key = get_entity_unique_key(entity_name, normalized)
        if unique_key in unique_seen and unique_key:
            errors.append({"field": "record_key", "error_code": "DUPLICATE_RECORD", "message": "Duplicate row in upload"})
        if unique_key:
            unique_seen.add(unique_key)
        if errors:
            invalid_rows.append({"row_number": row_no, "row": source_row, "errors": errors})
        else:
            valid_rows.append({"row_number": row_no, "record_key": _build_record_key(entity_name, normalized), "payload": normalized})

    summary = {"total_rows": len(parsed_rows), "valid_rows": len(valid_rows), "invalid_rows": len(invalid_rows)}
    history = TdsImportHistory(
        company_id=company_id,
        filing_id=filing_id,
        entity_name=entity_name,
        file_name=file_name,
        status="previewed",
        summary=summary,
        payload={"valid_rows": valid_rows, "invalid_rows": invalid_rows},
        created_by=actor,
    )
    db.add(history)
    db.flush()
    _log_audit(
        db,
        company_id,
        filing_id,
        module="import",
        action="preview",
        entity_name=entity_name,
        entity_key=str(history.id),
        actor=actor,
        metadata=summary,
    )
    db.commit()
    return {"import_id": history.id, "summary": summary, "valid_rows": valid_rows[:1000], "invalid_rows": invalid_rows[:1000]}


def commit_import_preview(
    db: Session,
    company_id: int,
    filing_id: str,
    entity_name: str,
    import_id: int,
    actor: str,
    save_only_valid_rows: bool = True,
) -> dict[str, Any]:
    history = (
        db.query(TdsImportHistory)
        .filter(
            TdsImportHistory.id == import_id,
            TdsImportHistory.company_id == company_id,
            TdsImportHistory.filing_id == filing_id,
            TdsImportHistory.entity_name == entity_name,
        )
        .first()
    )
    if not history:
        raise HTTPException(status_code=404, detail="Import preview not found")
    payload = history.payload or {}
    valid_rows = list(payload.get("valid_rows") or [])
    invalid_rows = list(payload.get("invalid_rows") or [])
    if not save_only_valid_rows and invalid_rows:
        raise HTTPException(status_code=400, detail="Cannot commit with invalid rows when save_only_valid_rows is false")

    rows_to_save = [entry.get("payload") or {} for entry in valid_rows]
    result = bulk_save_entity_records(
        db,
        company_id,
        filing_id,
        entity_name,
        rows_to_save,
        actor,
        replace_existing=False,
    )
    history.status = "committed"
    history.summary = {
        **(history.summary or {}),
        "committed_rows": result.get("saved_rows", 0),
        "commit_failed_rows": result.get("error_rows", 0),
    }
    history.updated_at = datetime.utcnow()
    _log_audit(
        db,
        company_id,
        filing_id,
        module="import",
        action="commit",
        entity_name=entity_name,
        entity_key=str(import_id),
        actor=actor,
        metadata=history.summary,
    )
    db.commit()
    return {"detail": "Import committed", "import_id": import_id, "summary": history.summary, "result": result}


def export_entity_records(
    db: Session,
    company_id: int,
    filing_id: str,
    entity_name: str,
    format_name: str,
    actor: str,
) -> tuple[bytes, str, str]:
    model = resolve_entity_model(entity_name)
    definition = ENTITY_DEFINITIONS.get(entity_name)
    if not definition:
        raise HTTPException(status_code=400, detail="Template/export not supported for this entity")

    rows = (
        db.query(model)
        .filter(model.company_id == company_id, model.filing_id == filing_id, model.status != "deleted")
        .order_by(model.updated_at.desc(), model.id.desc())
        .all()
    )
    payload_rows = [row.payload or {} for row in rows]
    fields = definition.fields
    if format_name == "csv":
        blob = export_rows_csv(fields, payload_rows)
        content_type = "text/csv"
        ext = "csv"
    elif format_name == "pdf":
        lines = [json.dumps(row, ensure_ascii=False)[:300] for row in payload_rows[:500]]
        blob = build_simple_pdf(f"{entity_name} ({filing_id})", lines)
        content_type = "application/pdf"
        ext = "pdf"
    else:
        blob = export_rows_xlsx(fields, payload_rows)
        content_type = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        ext = "xlsx"

    db.add(
        TdsExportHistory(
            company_id=company_id,
            filing_id=filing_id,
            entity_name=entity_name,
            format=format_name,
            summary={"rows": len(payload_rows)},
            created_by=actor,
        )
    )
    _log_audit(
        db,
        company_id,
        filing_id,
        module="export",
        action="download",
        entity_name=entity_name,
        entity_key=filing_id,
        actor=actor,
        metadata={"rows": len(payload_rows), "format": format_name},
    )
    db.commit()
    return blob, f"{entity_name}_{filing_id}.{ext}", content_type


def list_entity_payloads(db: Session, company_id: int, filing_id: str, entity_name: str) -> list[dict[str, Any]]:
    model = resolve_entity_model(entity_name)
    rows = (
        db.query(model)
        .filter(model.company_id == company_id, model.filing_id == filing_id, model.status != "deleted")
        .order_by(model.updated_at.desc(), model.id.desc())
        .all()
    )
    return [dict(row.payload or {}) for row in rows]


def auto_compute_tax_and_tds(db: Session, company_id: int, filing_id: str, actor: str) -> dict[str, Any]:
    setup = get_filing_setup(db, company_id, filing_id)
    computed_tax_rows = 0
    computed_tx_rows = 0
    if setup.form_type == "24Q":
        employees = list_entity_payloads(db, company_id, filing_id, "employees")
        salary_rows = list_entity_payloads(db, company_id, filing_id, "salary_details")
        by_employee: dict[str, list[dict[str, Any]]] = defaultdict(list)
        for row in salary_rows:
            by_employee[normalize_text(row.get("employee_code"))].append(row)
        for emp in employees:
            emp_code = normalize_text(emp.get("employee_code"))
            regime = normalize_text(emp.get("tax_regime") or "new")
            summary = compute_24q_tax_summary(by_employee.get(emp_code, []), regime)
            payload = {
                "employee_code": emp_code,
                **summary,
                "annexure_i_generated": True,
                "annexure_ii_generated": setup.quarter == "Q4",
            }
            save_entity_record(
                db,
                company_id,
                filing_id,
                "tax_computations",
                payload,
                actor,
                record_key=f"{emp_code}|{summary.get('tax_regime')}",
            )
            computed_tax_rows += 1
    if setup.form_type == "26Q":
        vendors = {normalize_text(v.get("vendor_code")): v for v in list_entity_payloads(db, company_id, filing_id, "vendors")}
        tx_model = resolve_entity_model("deductee_transactions")
        rows = (
            db.query(tx_model)
            .filter(tx_model.company_id == company_id, tx_model.filing_id == filing_id, tx_model.status != "deleted")
            .all()
        )
        for row in rows:
            payload = dict(row.payload or {})
            vendor_code = normalize_text(payload.get("vendor_code"))
            vendor_pan = normalize_pan((vendors.get(vendor_code) or {}).get("pan"))
            payload = compute_26q_tds(payload, vendor_pan=vendor_pan)
            row.payload = payload
            row.updated_by = actor
            row.version_no = int(row.version_no or 1) + 1
            computed_tx_rows += 1
    _log_audit(
        db,
        company_id,
        filing_id,
        module="compute",
        action="auto_compute",
        entity_name=setup.form_type,
        entity_key=filing_id,
        actor=actor,
        metadata={"tax_rows": computed_tax_rows, "transaction_rows": computed_tx_rows},
    )
    db.commit()
    return {
        "detail": "Auto computation completed",
        "form_type": setup.form_type,
        "tax_rows": computed_tax_rows,
        "transaction_rows": computed_tx_rows,
    }


def run_filing_validation(
    db: Session,
    company_id: int,
    filing_id: str,
    actor: str,
    include_entities: list[str] | None = None,
    clear_previous_open: bool = True,
) -> dict[str, Any]:
    setup = get_filing_setup(db, company_id, filing_id)
    target_entities = include_entities or list(CORE_ENTITY_ORDER)
    if clear_previous_open:
        db.query(TdsValidationError).filter(
            TdsValidationError.company_id == company_id,
            TdsValidationError.filing_id == filing_id,
            TdsValidationError.resolved.is_(False),
        ).update({"resolved": True}, synchronize_session=False)

    issues: list[dict[str, Any]] = []
    all_payloads: dict[str, list[dict[str, Any]]] = {}
    for entity_name in target_entities:
        if entity_name not in ENTITY_DEFINITIONS or entity_name not in ENTITY_MODEL_MAP:
            continue
        rows = list_entity_payloads(db, company_id, filing_id, entity_name)
        all_payloads[entity_name] = rows
        seen: dict[str, int] = {}
        for idx, row in enumerate(rows, start=1):
            normalized, errors = validate_entity_row(entity_name, row)
            row_key = _build_record_key(entity_name, normalized, fallback=f"{entity_name}-{idx}")
            unique_key = get_entity_unique_key(entity_name, normalized)
            if unique_key:
                seen[unique_key] = seen.get(unique_key, 0) + 1
            for error in errors:
                issues.append(
                    {
                        "entity_name": entity_name,
                        "row_key": row_key,
                        "field_name": error.get("field", ""),
                        "error_code": error.get("error_code", "VALIDATION"),
                        "severity": "error",
                        "message": error.get("message", "Validation failed"),
                        "details": {"row_number": idx},
                    }
                )
        for unique_key, count in seen.items():
            if count > 1:
                issues.append(
                    {
                        "entity_name": entity_name,
                        "row_key": unique_key,
                        "field_name": "record_key",
                        "error_code": "DUPLICATE_RECORD",
                        "severity": "error",
                        "message": "Duplicate records found within filing",
                        "details": {"occurrences": count},
                    }
                )
    issues.extend(build_cross_entity_validation(setup.form_type, setup.quarter, all_payloads))

    for issue in issues:
        db.add(
            TdsValidationError(
                company_id=company_id,
                filing_id=filing_id,
                entity_name=issue.get("entity_name", ""),
                row_key=issue.get("row_key", ""),
                field_name=issue.get("field_name", ""),
                error_code=issue.get("error_code", "VALIDATION"),
                severity=issue.get("severity", "error"),
                message=issue.get("message", "Validation issue"),
                details=issue.get("details", {}),
                resolved=False,
            )
        )

    severity_counter = Counter(issue.get("severity", "error") for issue in issues)
    blocking_errors = sum(1 for issue in issues if issue.get("severity", "error") == "error")
    update_filing_status(
        db,
        company_id,
        filing_id,
        "Validated" if blocking_errors == 0 else "Data entered",
        notes="Validation run completed",
        actor=actor,
    )
    _log_audit(
        db,
        company_id,
        filing_id,
        module="validation",
        action="run",
        entity_name="validation_errors",
        entity_key=filing_id,
        actor=actor,
        metadata={"issues": len(issues), "severity": dict(severity_counter)},
    )
    db.commit()
    return {
        "detail": "Validation completed",
        "total_issues": len(issues),
        "blocking_errors": blocking_errors,
        "severity": dict(severity_counter),
        "issues": issues[:1000],
    }


def list_validation_errors(
    db: Session,
    company_id: int,
    filing_id: str,
    status: str = "",
    page: int = 1,
    page_size: int = 200,
) -> dict[str, Any]:
    safe_page = max(page, 1)
    safe_size = max(1, min(page_size, 500))
    query = db.query(TdsValidationError).filter(
        TdsValidationError.company_id == company_id,
        TdsValidationError.filing_id == filing_id,
    )
    if status == "open":
        query = query.filter(TdsValidationError.resolved.is_(False))
    elif status == "resolved":
        query = query.filter(TdsValidationError.resolved.is_(True))
    total = query.count()
    rows = (
        query.order_by(TdsValidationError.created_at.desc(), TdsValidationError.id.desc())
        .offset((safe_page - 1) * safe_size)
        .limit(safe_size)
        .all()
    )
    return {
        "total": total,
        "page": safe_page,
        "page_size": safe_size,
        "rows": [
            {
                "id": row.id,
                "entity_name": row.entity_name,
                "row_key": row.row_key,
                "field_name": row.field_name,
                "error_code": row.error_code,
                "severity": row.severity,
                "message": row.message,
                "details": row.details or {},
                "resolved": bool(row.resolved),
                "created_at": row.created_at.isoformat() if row.created_at else None,
            }
            for row in rows
        ],
    }


def resolve_validation_errors(
    db: Session,
    company_id: int,
    filing_id: str,
    ids: list[int],
    actor: str,
) -> dict[str, Any]:
    if not ids:
        return {"detail": "No IDs provided", "resolved": 0}
    updated = (
        db.query(TdsValidationError)
        .filter(
            TdsValidationError.company_id == company_id,
            TdsValidationError.filing_id == filing_id,
            TdsValidationError.id.in_(ids),
        )
        .update({"resolved": True, "updated_at": datetime.utcnow()}, synchronize_session=False)
    )
    _log_audit(
        db,
        company_id,
        filing_id,
        module="validation",
        action="resolve",
        entity_name="validation_errors",
        entity_key=filing_id,
        actor=actor,
        metadata={"resolved": updated},
    )
    db.commit()
    return {"detail": "Validation issues resolved", "resolved": int(updated)}


def _count_open_blocking_errors(db: Session, company_id: int, filing_id: str) -> int:
    return (
        db.query(TdsValidationError)
        .filter(
            TdsValidationError.company_id == company_id,
            TdsValidationError.filing_id == filing_id,
            TdsValidationError.resolved.is_(False),
            TdsValidationError.severity == "error",
        )
        .count()
    )


def _get_next_return_version(db: Session, company_id: int, filing_id: str) -> int:
    current = (
        db.query(func.max(TdsReturnFile.version_no))
        .filter(TdsReturnFile.company_id == company_id, TdsReturnFile.filing_id == filing_id)
        .scalar()
    )
    return int(current or 0) + 1


def _get_next_fvu_version(db: Session, company_id: int, filing_id: str) -> int:
    current = (
        db.query(func.max(TdsFvuFile.version_no))
        .filter(TdsFvuFile.company_id == company_id, TdsFvuFile.filing_id == filing_id)
        .scalar()
    )
    return int(current or 0) + 1


def _build_return_text(
    filing_id: str,
    setup: TdsFilingSetup,
    all_entities: dict[str, list[dict[str, Any]]],
    return_kind: str,
    version_no: int,
) -> str:
    lines = [
        f"HDR|TDS|{setup.form_type}|{setup.financial_year}|{setup.quarter}|{return_kind}|V{version_no}|{filing_id}",
        f"SETUP|{setup.return_type}|{setup.filing_status}|TOKEN:{setup.token_number}|PREV:{setup.previous_token_number}",
    ]
    for entity_name in CORE_ENTITY_ORDER:
        rows = all_entities.get(entity_name, [])
        if not rows:
            continue
        lines.append(f"SEC|{entity_name}|COUNT:{len(rows)}")
        for row in rows:
            compact = json.dumps(row, ensure_ascii=False, separators=(",", ":"))
            lines.append(f"ROW|{entity_name}|{compact}")
    lines.append("TRL|END")
    return "\n".join(lines)


def generate_return_file(
    db: Session,
    company_id: int,
    filing_id: str,
    actor: str,
    form_type: str,
    return_kind: str,
    force_generate: bool = False,
) -> dict[str, Any]:
    setup = get_filing_setup(db, company_id, filing_id)
    if setup.form_type != form_type:
        raise HTTPException(status_code=400, detail="Form type mismatch with filing setup")
    blocking_errors = _count_open_blocking_errors(db, company_id, filing_id)
    if blocking_errors > 0 and not force_generate:
        raise HTTPException(status_code=400, detail=f"Return generation blocked. Resolve {blocking_errors} validation errors first.")

    version_no = _get_next_return_version(db, company_id, filing_id)
    all_entities = {
        name: list_entity_payloads(db, company_id, filing_id, name)
        for name in CORE_ENTITY_ORDER
        if name in ENTITY_MODEL_MAP
    }
    content_text = _build_return_text(filing_id, setup, all_entities, return_kind, version_no)
    file_name = f"{form_type}_{setup.financial_year}_{setup.quarter}_V{version_no}.txt"
    row = TdsReturnFile(
        company_id=company_id,
        filing_id=filing_id,
        form_type=form_type,
        return_kind=return_kind,
        version_no=version_no,
        file_name=file_name,
        file_ext="txt",
        content_text=content_text,
        payload={
            "summary": {entity: len(rows) for entity, rows in all_entities.items()},
            "snapshots": all_entities,
            "blocking_errors_at_generation": blocking_errors,
        },
        generated_by=actor,
    )
    db.add(row)
    db.flush()
    update_filing_status(db, company_id, filing_id, "Return generated", "Return text file generated", actor)
    _log_audit(
        db,
        company_id,
        filing_id,
        module="generation",
        action="generate_return",
        entity_name="return_files",
        entity_key=str(row.id),
        actor=actor,
        metadata={"version_no": version_no, "file_name": file_name},
    )
    db.commit()
    return {"detail": "Return file generated", "id": row.id, "file_name": file_name, "version_no": version_no, "blocking_errors": blocking_errors}


def list_return_files(db: Session, company_id: int, filing_id: str) -> list[dict[str, Any]]:
    rows = (
        db.query(TdsReturnFile)
        .filter(TdsReturnFile.company_id == company_id, TdsReturnFile.filing_id == filing_id)
        .order_by(TdsReturnFile.version_no.desc(), TdsReturnFile.id.desc())
        .all()
    )
    return [
        {
            "id": row.id,
            "form_type": row.form_type,
            "return_kind": row.return_kind,
            "version_no": row.version_no,
            "file_name": row.file_name,
            "generated_by": row.generated_by,
            "generated_at": row.generated_at.isoformat() if row.generated_at else None,
            "payload": row.payload or {},
        }
        for row in rows
    ]


def get_return_file_content(db: Session, company_id: int, filing_id: str, file_id: int) -> tuple[str, str]:
    row = (
        db.query(TdsReturnFile)
        .filter(
            TdsReturnFile.id == file_id,
            TdsReturnFile.company_id == company_id,
            TdsReturnFile.filing_id == filing_id,
        )
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Return file not found")
    return row.file_name, row.content_text


def _build_fvu_errors(company_id: int, filing_id: str, transactions: list[dict[str, Any]]) -> list[dict[str, Any]]:
    errors: list[dict[str, Any]] = []
    for tx in transactions:
        voucher = normalize_text(tx.get("voucher_number")) or normalize_text(tx.get("record_key"))
        pan = normalize_text(tx.get("pan") or tx.get("vendor_pan"))
        section = normalize_text(tx.get("section_code"))
        tds_amount = to_number(tx.get("tds_amount"))
        rate = to_number(tx.get("tds_rate"))
        amount = to_number(tx.get("amount_paid_or_credited"))
        if not section:
            errors.append({"company_id": company_id, "filing_id": filing_id, "row_key": voucher, "error_code": "FVU_SECTION_MISSING", "message": "Section code is missing", "details": tx})
        if amount > 0 and rate <= 0:
            errors.append({"company_id": company_id, "filing_id": filing_id, "row_key": voucher, "error_code": "FVU_RATE_INVALID", "message": "TDS rate must be greater than zero", "details": tx})
        if amount > 0 and tds_amount < 0:
            errors.append({"company_id": company_id, "filing_id": filing_id, "row_key": voucher, "error_code": "FVU_TDS_NEGATIVE", "message": "TDS amount cannot be negative", "details": tx})
        if amount > 0 and not pan:
            errors.append({"company_id": company_id, "filing_id": filing_id, "row_key": voucher, "error_code": "FVU_PAN_MISSING", "message": "PAN is missing", "details": tx})
    return errors


def generate_fvu_file(
    db: Session,
    company_id: int,
    filing_id: str,
    actor: str,
    return_file_id: int | None,
) -> dict[str, Any]:
    setup = get_filing_setup(db, company_id, filing_id)
    return_query = db.query(TdsReturnFile).filter(TdsReturnFile.company_id == company_id, TdsReturnFile.filing_id == filing_id)
    if return_file_id:
        return_query = return_query.filter(TdsReturnFile.id == return_file_id)
    return_row = return_query.order_by(TdsReturnFile.version_no.desc(), TdsReturnFile.id.desc()).first()
    if not return_row:
        raise HTTPException(status_code=400, detail="Generate return file before FVU generation")

    transactions = list_entity_payloads(db, company_id, filing_id, "deductee_transactions")
    errors = _build_fvu_errors(company_id, filing_id, transactions)
    version_no = _get_next_fvu_version(db, company_id, filing_id)
    for error in errors:
        db.add(
            TdsFvuErrorReport(
                company_id=company_id,
                filing_id=filing_id,
                version_no=version_no,
                row_key=error["row_key"],
                error_code=error["error_code"],
                message=error["message"],
                details=error["details"],
            )
        )
    status = "error" if errors else "ready"
    file_name = f"{setup.form_type}_{setup.financial_year}_{setup.quarter}_FVU_V{version_no}.fvu"
    content_lines = [
        f"FVU|{setup.form_type}|{setup.financial_year}|{setup.quarter}|V{version_no}|STATUS:{status}",
        f"SOURCE_RETURN:{return_row.file_name}",
        f"ERROR_COUNT:{len(errors)}",
    ]
    for err in errors[:1000]:
        content_lines.append(f"ERR|{err['error_code']}|{err['row_key']}|{err['message']}")
    fvu_row = TdsFvuFile(
        company_id=company_id,
        filing_id=filing_id,
        version_no=version_no,
        file_name=file_name,
        status=status,
        content_text="\n".join(content_lines),
        payload={"return_file_id": return_row.id, "error_count": len(errors)},
        generated_by=actor,
    )
    db.add(fvu_row)
    if not errors:
        update_filing_status(db, company_id, filing_id, "FVU generated", "FVU generated successfully", actor)
    _log_audit(
        db,
        company_id,
        filing_id,
        module="generation",
        action="generate_fvu",
        entity_name="fvu_files",
        entity_key=file_name,
        actor=actor,
        metadata={"version_no": version_no, "status": status, "error_count": len(errors)},
    )
    db.commit()
    return {"detail": "FVU generation completed", "status": status, "version_no": version_no, "file_name": file_name, "error_count": len(errors)}


def list_fvu_files(db: Session, company_id: int, filing_id: str) -> dict[str, Any]:
    files = (
        db.query(TdsFvuFile)
        .filter(TdsFvuFile.company_id == company_id, TdsFvuFile.filing_id == filing_id)
        .order_by(TdsFvuFile.version_no.desc(), TdsFvuFile.id.desc())
        .all()
    )
    errors = (
        db.query(TdsFvuErrorReport)
        .filter(TdsFvuErrorReport.company_id == company_id, TdsFvuErrorReport.filing_id == filing_id)
        .order_by(TdsFvuErrorReport.id.desc())
        .limit(2000)
        .all()
    )
    return {
        "files": [
            {
                "id": file.id,
                "version_no": file.version_no,
                "file_name": file.file_name,
                "status": file.status,
                "generated_by": file.generated_by,
                "generated_at": file.generated_at.isoformat() if file.generated_at else None,
                "payload": file.payload or {},
            }
            for file in files
        ],
        "errors": [
            {
                "id": err.id,
                "version_no": err.version_no,
                "row_key": err.row_key,
                "error_code": err.error_code,
                "message": err.message,
                "details": err.details or {},
                "created_at": err.created_at.isoformat() if err.created_at else None,
            }
            for err in errors
        ],
    }


def get_fvu_file_content(db: Session, company_id: int, filing_id: str, file_id: int) -> tuple[str, str]:
    row = (
        db.query(TdsFvuFile)
        .filter(TdsFvuFile.id == file_id, TdsFvuFile.company_id == company_id, TdsFvuFile.filing_id == filing_id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="FVU file not found")
    return row.file_name, row.content_text


def setup_correction(
    db: Session,
    company_id: int,
    filing_id: str,
    actor: str,
    correction_type: str,
    original_token_number: str,
    previous_token_number: str,
    notes: str,
) -> dict[str, Any]:
    setup = get_filing_setup(db, company_id, filing_id)
    if not previous_token_number:
        raise HTTPException(status_code=400, detail="Correction must reference previous token number")
    next_sequence = int(setup.correction_sequence or 0) + 1
    correction_id = f"CORR-{filing_id}-{next_sequence:03d}"
    row = TdsCorrectionReturn(
        company_id=company_id,
        filing_id=filing_id,
        correction_id=correction_id,
        correction_type=correction_type,
        original_token_number=original_token_number,
        previous_token_number=previous_token_number,
        correction_sequence=next_sequence,
        status="Draft",
        payload={"notes": notes},
        created_by=actor,
        updated_by=actor,
    )
    db.add(row)
    setup.return_type = "Correction"
    setup.previous_token_number = previous_token_number
    setup.token_number = original_token_number
    setup.correction_sequence = next_sequence
    setup.filing_status = "Correction pending"
    setup.updated_by = actor
    db.add(
        TdsCorrectionVersion(
            company_id=company_id,
            filing_id=filing_id,
            correction_id=correction_id,
            version_no=1,
            status="Draft",
            change_reason=notes or "Initial correction draft",
            snapshot={"setup": _serialize_setup(setup)},
            created_by=actor,
        )
    )
    _log_audit(
        db,
        company_id,
        filing_id,
        module="correction",
        action="setup",
        entity_name="correction_returns",
        entity_key=correction_id,
        actor=actor,
        metadata={"correction_type": correction_type, "sequence": next_sequence},
    )
    db.commit()
    return {"detail": "Correction setup saved", "correction_id": correction_id, "correction_sequence": next_sequence, "status": "Draft"}


def _get_latest_correction(db: Session, company_id: int, filing_id: str, correction_id: str) -> TdsCorrectionReturn:
    row = (
        db.query(TdsCorrectionReturn)
        .filter(
            TdsCorrectionReturn.company_id == company_id,
            TdsCorrectionReturn.filing_id == filing_id,
            TdsCorrectionReturn.correction_id == correction_id,
        )
        .order_by(TdsCorrectionReturn.id.desc())
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Correction return not found")
    return row


def save_correction_dataset(
    db: Session,
    company_id: int,
    filing_id: str,
    correction_id: str,
    entity_name: str,
    rows: list[dict[str, Any]],
    actor: str,
) -> dict[str, Any]:
    correction = _get_latest_correction(db, company_id, filing_id, correction_id)
    if entity_name not in {"consolidated_files", "justification_reports"}:
        raise HTTPException(status_code=400, detail="Unsupported correction dataset")
    if not rows:
        raise HTTPException(status_code=400, detail="No rows provided")
    model = resolve_entity_model(entity_name)
    key_seed = datetime.utcnow().strftime("%Y%m%d%H%M%S")
    for idx, row in enumerate(rows, start=1):
        db.add(
            model(
                company_id=company_id,
                filing_id=filing_id,
                record_key=f"{correction_id}|{key_seed}|{idx}",
                status="active",
                version_no=1,
                payload={**row, "correction_id": correction_id},
                created_by=actor,
                updated_by=actor,
            )
        )
    correction.status = "Consolidated imported" if entity_name == "consolidated_files" else "Justification imported"
    correction.updated_by = actor
    correction.payload = {**(correction.payload or {}), entity_name: len(rows)}
    _log_audit(
        db,
        company_id,
        filing_id,
        module="correction",
        action=f"import_{entity_name}",
        entity_name=entity_name,
        entity_key=correction_id,
        actor=actor,
        metadata={"rows": len(rows)},
    )
    db.commit()
    return {"detail": f"{entity_name} imported", "rows": len(rows), "correction_id": correction_id}


def generate_correction_diff(
    db: Session,
    company_id: int,
    filing_id: str,
    correction_id: str,
    entity_name: str,
) -> dict[str, Any]:
    _get_latest_correction(db, company_id, filing_id, correction_id)
    if entity_name not in ENTITY_MODEL_MAP:
        raise HTTPException(status_code=400, detail="Unsupported entity for comparison")
    current_rows = list_entity_payloads(db, company_id, filing_id, entity_name)
    latest_return = (
        db.query(TdsReturnFile)
        .filter(TdsReturnFile.company_id == company_id, TdsReturnFile.filing_id == filing_id)
        .order_by(TdsReturnFile.version_no.desc(), TdsReturnFile.id.desc())
        .first()
    )
    original_rows: list[dict[str, Any]] = []
    if latest_return:
        summary = latest_return.payload or {}
        original_rows = list(summary.get("snapshots", {}).get(entity_name, []))
    original_map = {_build_record_key(entity_name, row): row for row in original_rows}
    current_map = {_build_record_key(entity_name, row): row for row in current_rows}
    diffs: list[dict[str, Any]] = []
    keys = sorted(set(original_map.keys()) | set(current_map.keys()))
    for key in keys:
        old = original_map.get(key)
        new = current_map.get(key)
        if old == new:
            continue
        if old is None:
            diffs.append({"record_key": key, "change_type": "added", "original": None, "corrected": new})
            continue
        if new is None:
            diffs.append({"record_key": key, "change_type": "deleted", "original": old, "corrected": None})
            continue
        changed_fields = []
        for field in set(old.keys()) | set(new.keys()):
            if old.get(field) != new.get(field):
                changed_fields.append({"field": field, "original_value": old.get(field), "corrected_value": new.get(field)})
        diffs.append({"record_key": key, "change_type": "modified", "original": old, "corrected": new, "changed_fields": changed_fields})
    return {
        "correction_id": correction_id,
        "entity_name": entity_name,
        "changes": diffs,
        "summary": {
            "total_changes": len(diffs),
            "added": len([d for d in diffs if d["change_type"] == "added"]),
            "deleted": len([d for d in diffs if d["change_type"] == "deleted"]),
            "modified": len([d for d in diffs if d["change_type"] == "modified"]),
        },
    }


def generate_correction_files(
    db: Session,
    company_id: int,
    filing_id: str,
    correction_id: str,
    correction_type: str,
    actor: str,
) -> dict[str, Any]:
    correction = _get_latest_correction(db, company_id, filing_id, correction_id)
    consolidated_count = (
        db.query(resolve_entity_model("consolidated_files"))
        .filter(
            resolve_entity_model("consolidated_files").company_id == company_id,
            resolve_entity_model("consolidated_files").filing_id == filing_id,
            resolve_entity_model("consolidated_files").status != "deleted",
        )
        .count()
    )
    if consolidated_count <= 0:
        raise HTTPException(status_code=400, detail="Correction return cannot be generated without consolidated file")
    validation_result = run_filing_validation(db, company_id, filing_id, actor, include_entities=[], clear_previous_open=False)
    if validation_result.get("blocking_errors", 0) > 0:
        raise HTTPException(status_code=400, detail="Correction validation failed. Resolve blocking issues first")

    return_result = generate_return_file(
        db,
        company_id,
        filing_id,
        actor,
        form_type=get_filing_setup(db, company_id, filing_id).form_type,
        return_kind="Correction",
        force_generate=True,
    )
    fvu_result = generate_fvu_file(db, company_id, filing_id, actor, return_file_id=return_result["id"])
    correction.status = "Corrected"
    correction.updated_by = actor
    correction.payload = {
        **(correction.payload or {}),
        "generated_return_file": return_result,
        "generated_fvu_file": fvu_result,
        "correction_type": correction_type,
    }
    latest_version = (
        db.query(func.max(TdsCorrectionVersion.version_no))
        .filter(
            TdsCorrectionVersion.company_id == company_id,
            TdsCorrectionVersion.filing_id == filing_id,
            TdsCorrectionVersion.correction_id == correction_id,
        )
        .scalar()
    )
    next_version = int(latest_version or 0) + 1
    db.add(
        TdsCorrectionVersion(
            company_id=company_id,
            filing_id=filing_id,
            correction_id=correction_id,
            version_no=next_version,
            status="Generated",
            change_reason=f"Correction generated: {correction_type}",
            snapshot={"return": return_result, "fvu": fvu_result, "generated_at": datetime.utcnow().isoformat()},
            created_by=actor,
        )
    )
    update_filing_status(db, company_id, filing_id, "Corrected", "Correction files generated", actor)
    _log_audit(
        db,
        company_id,
        filing_id,
        module="correction",
        action="generate_files",
        entity_name="correction_versions",
        entity_key=correction_id,
        actor=actor,
        metadata={"version": next_version, "correction_type": correction_type},
    )
    db.commit()
    return {"detail": "Correction package generated", "correction_id": correction_id, "version_no": next_version, "return": return_result, "fvu": fvu_result}


def list_correction_history(db: Session, company_id: int, filing_id: str) -> dict[str, Any]:
    corrections = (
        db.query(TdsCorrectionReturn)
        .filter(TdsCorrectionReturn.company_id == company_id, TdsCorrectionReturn.filing_id == filing_id)
        .order_by(TdsCorrectionReturn.correction_sequence.desc(), TdsCorrectionReturn.id.desc())
        .all()
    )
    versions = (
        db.query(TdsCorrectionVersion)
        .filter(TdsCorrectionVersion.company_id == company_id, TdsCorrectionVersion.filing_id == filing_id)
        .order_by(TdsCorrectionVersion.correction_id.asc(), TdsCorrectionVersion.version_no.desc())
        .all()
    )
    by_correction: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for version in versions:
        by_correction[version.correction_id].append(
            {
                "id": version.id,
                "version_no": version.version_no,
                "status": version.status,
                "change_reason": version.change_reason,
                "snapshot": version.snapshot or {},
                "created_by": version.created_by,
                "created_at": version.created_at.isoformat() if version.created_at else None,
            }
        )
    timeline = []
    for correction in corrections:
        timeline.append(
            {
                "id": correction.id,
                "correction_id": correction.correction_id,
                "correction_type": correction.correction_type,
                "status": correction.status,
                "original_token_number": correction.original_token_number,
                "previous_token_number": correction.previous_token_number,
                "correction_sequence": correction.correction_sequence,
                "payload": correction.payload or {},
                "created_by": correction.created_by,
                "updated_by": correction.updated_by,
                "created_at": correction.created_at.isoformat() if correction.created_at else None,
                "updated_at": correction.updated_at.isoformat() if correction.updated_at else None,
                "versions": by_correction.get(correction.correction_id, []),
            }
        )
    return {"timeline": timeline, "total": len(timeline)}


def generate_form_certificates(
    db: Session,
    company_id: int,
    filing_id: str,
    form: str,
    codes: list[str],
    bulk: bool,
    actor: str,
) -> dict[str, Any]:
    if form not in {"form16", "form16a"}:
        raise HTTPException(status_code=400, detail="Unsupported form")
    if form == "form16":
        sources = list_entity_payloads(db, company_id, filing_id, "employees")
        code_field = "employee_code"
        model = TdsForm16Record
    else:
        sources = list_entity_payloads(db, company_id, filing_id, "vendors")
        code_field = "vendor_code"
        model = TdsForm16ARecord
    selected_codes = set(code.strip() for code in codes if code.strip())
    selected = sources if bulk or not selected_codes else [row for row in sources if normalize_text(row.get(code_field)) in selected_codes]
    saved = 0
    for source in selected:
        key = normalize_text(source.get(code_field))
        if not key:
            continue
        record = (
            db.query(model)
            .filter(model.company_id == company_id, model.filing_id == filing_id, model.record_key == key)
            .first()
        )
        payload = {
            code_field: key,
            "name": source.get("employee_name") or source.get("vendor_name") or "",
            "pan": source.get("pan", ""),
            "status": "Generated",
            "generated_on": datetime.utcnow().date().isoformat(),
            "form": form.upper(),
        }
        if record:
            record.payload = payload
            record.updated_by = actor
            record.version_no = int(record.version_no or 1) + 1
            record.status = "active"
        else:
            db.add(
                model(
                    company_id=company_id,
                    filing_id=filing_id,
                    record_key=key,
                    status="active",
                    version_no=1,
                    payload=payload,
                    created_by=actor,
                    updated_by=actor,
                )
            )
        saved += 1
    _log_audit(
        db,
        company_id,
        filing_id,
        module="forms",
        action="generate",
        entity_name=form,
        entity_key=filing_id,
        actor=actor,
        metadata={"saved": saved, "bulk": bulk},
    )
    db.commit()
    return {"detail": f"{form.upper()} generated", "records": saved}


def list_form_records(
    db: Session,
    company_id: int,
    filing_id: str,
    form: str,
) -> list[dict[str, Any]]:
    model = TdsForm16Record if form == "form16" else TdsForm16ARecord
    rows = (
        db.query(model)
        .filter(model.company_id == company_id, model.filing_id == filing_id, model.status != "deleted")
        .order_by(model.updated_at.desc(), model.id.desc())
        .all()
    )
    return [_serialize_entity_row(row) for row in rows]


def generate_report_snapshot(
    db: Session,
    company_id: int,
    filing_id: str,
    report_type: str,
    filters: dict[str, Any],
    actor: str,
) -> dict[str, Any]:
    if report_type not in REPORT_TYPES:
        raise HTTPException(status_code=400, detail="Unsupported report type")
    transactions = list_entity_payloads(db, company_id, filing_id, "deductee_transactions")
    challans = list_entity_payloads(db, company_id, filing_id, "challans")
    allocations = list_entity_payloads(db, company_id, filing_id, "challan_allocations")
    employees = list_entity_payloads(db, company_id, filing_id, "employees")
    vendors = list_entity_payloads(db, company_id, filing_id, "vendors")
    section_totals: dict[str, float] = defaultdict(float)
    vendor_totals: dict[str, float] = defaultdict(float)
    for tx in transactions:
        section = normalize_text(tx.get("section_code")) or "UNSPECIFIED"
        vendor = normalize_text(tx.get("vendor_code")) or "UNSPECIFIED"
        tds_amount = to_number(tx.get("tds_amount"))
        section_totals[section] += tds_amount
        vendor_totals[vendor] += tds_amount
    snapshot_payload = {
        "report_type": report_type,
        "filters": filters,
        "summary": {
            "transaction_count": len(transactions),
            "challan_count": len(challans),
            "allocation_count": len(allocations),
            "employee_count": len(employees),
            "vendor_count": len(vendors),
            "total_tds": round(sum(to_number(tx.get("tds_amount")) for tx in transactions), 2),
        },
        "section_totals": dict(sorted(section_totals.items())),
        "vendor_totals": dict(sorted(vendor_totals.items())),
        "generated_at": datetime.utcnow().isoformat(),
    }
    current_version = (
        db.query(func.max(TdsReportSnapshot.version_no))
        .filter(
            TdsReportSnapshot.company_id == company_id,
            TdsReportSnapshot.filing_id == filing_id,
            TdsReportSnapshot.report_type == report_type,
        )
        .scalar()
    )
    version_no = int(current_version or 0) + 1
    row = TdsReportSnapshot(
        company_id=company_id,
        filing_id=filing_id,
        report_type=report_type,
        filters=filters,
        payload=snapshot_payload,
        version_no=version_no,
        created_by=actor,
    )
    db.add(row)
    _log_audit(
        db,
        company_id,
        filing_id,
        module="reports",
        action="generate",
        entity_name="report_snapshots",
        entity_key=f"{report_type}:v{version_no}",
        actor=actor,
        metadata={"report_type": report_type, "version": version_no},
    )
    db.commit()
    return {"detail": "Report snapshot generated", "id": row.id, "version_no": version_no, "payload": snapshot_payload}


def list_report_snapshots(
    db: Session,
    company_id: int,
    filing_id: str,
    report_type: str = "",
) -> list[dict[str, Any]]:
    query = db.query(TdsReportSnapshot).filter(
        TdsReportSnapshot.company_id == company_id,
        TdsReportSnapshot.filing_id == filing_id,
    )
    if report_type:
        query = query.filter(TdsReportSnapshot.report_type == report_type)
    rows = query.order_by(TdsReportSnapshot.created_at.desc(), TdsReportSnapshot.id.desc()).all()
    return [
        {
            "id": row.id,
            "report_type": row.report_type,
            "filters": row.filters or {},
            "payload": row.payload or {},
            "version_no": row.version_no,
            "created_by": row.created_by,
            "created_at": row.created_at.isoformat() if row.created_at else None,
        }
        for row in rows
    ]


def export_report_snapshot(
    db: Session,
    company_id: int,
    filing_id: str,
    report_snapshot_id: int,
    format_name: str,
    actor: str,
) -> tuple[bytes, str, str]:
    row = (
        db.query(TdsReportSnapshot)
        .filter(
            TdsReportSnapshot.company_id == company_id,
            TdsReportSnapshot.filing_id == filing_id,
            TdsReportSnapshot.id == report_snapshot_id,
        )
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Report snapshot not found")
    payload = row.payload or {}
    lines = [
        f"Report: {row.report_type}",
        f"Filing: {filing_id}",
        f"Generated by: {row.created_by}",
        f"Generated at: {row.created_at.isoformat() if row.created_at else ''}",
        "",
        json.dumps(payload, indent=2, ensure_ascii=False),
    ]
    if format_name == "pdf":
        blob = build_simple_pdf(f"Report - {row.report_type}", lines)
        content_type = "application/pdf"
        ext = "pdf"
    elif format_name == "csv":
        blob = export_rows_csv(["line"], [{"line": line} for line in lines])
        content_type = "text/csv"
        ext = "csv"
    else:
        blob = export_rows_xlsx(["line"], [{"line": line} for line in lines])
        content_type = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        ext = "xlsx"
    db.add(
        TdsExportHistory(
            company_id=company_id,
            filing_id=filing_id,
            entity_name="report_snapshots",
            format=format_name,
            summary={"report_snapshot_id": row.id, "report_type": row.report_type},
            created_by=actor,
        )
    )
    _log_audit(
        db,
        company_id,
        filing_id,
        module="reports",
        action="export",
        entity_name="report_snapshots",
        entity_key=str(row.id),
        actor=actor,
        metadata={"format": format_name},
    )
    db.commit()
    return blob, f"{row.report_type}_{filing_id}_v{row.version_no}.{ext}", content_type


def list_filing_dashboard(db: Session, company_id: int, filing_id: str) -> dict[str, Any]:
    setup = get_filing_setup(db, company_id, filing_id)
    entity_counts = {}
    for entity_name, model in ENTITY_MODEL_MAP.items():
        query = db.query(model).filter(model.company_id == company_id, model.filing_id == filing_id, model.status != "deleted")
        entity_counts[entity_name] = int(query.count())
    entity_counts["correction_returns"] = int(
        db.query(TdsCorrectionReturn)
        .filter(TdsCorrectionReturn.company_id == company_id, TdsCorrectionReturn.filing_id == filing_id)
        .count()
    )
    validation_open = _count_open_blocking_errors(db, company_id, filing_id)
    latest_return = (
        db.query(TdsReturnFile)
        .filter(TdsReturnFile.company_id == company_id, TdsReturnFile.filing_id == filing_id)
        .order_by(TdsReturnFile.version_no.desc(), TdsReturnFile.id.desc())
        .first()
    )
    latest_fvu = (
        db.query(TdsFvuFile)
        .filter(TdsFvuFile.company_id == company_id, TdsFvuFile.filing_id == filing_id)
        .order_by(TdsFvuFile.version_no.desc(), TdsFvuFile.id.desc())
        .first()
    )
    status_history = (
        db.query(TdsFilingStatusHistory)
        .filter(TdsFilingStatusHistory.company_id == company_id, TdsFilingStatusHistory.filing_id == filing_id)
        .order_by(TdsFilingStatusHistory.id.desc())
        .limit(25)
        .all()
    )
    correction_timeline = list_correction_history(db, company_id, filing_id)
    progress_steps = WORKFLOW_24Q if setup.form_type == "24Q" else WORKFLOW_26Q
    status_to_index = {"Draft": 1, "Data entered": 3, "Challan mapped": 8, "Validated": 9, "Return generated": 10, "FVU generated": 11, "Filed": 12, "Correction pending": 12, "Corrected": len(progress_steps)}
    completed_steps = status_to_index.get(setup.filing_status, 0)
    return {
        "setup": _serialize_setup(setup),
        "entity_counts": entity_counts,
        "validation_open_errors": validation_open,
        "latest_return": {
            "id": latest_return.id,
            "file_name": latest_return.file_name,
            "version_no": latest_return.version_no,
            "generated_at": latest_return.generated_at.isoformat() if latest_return and latest_return.generated_at else None,
        }
        if latest_return
        else None,
        "latest_fvu": {
            "id": latest_fvu.id,
            "file_name": latest_fvu.file_name,
            "version_no": latest_fvu.version_no,
            "status": latest_fvu.status,
            "generated_at": latest_fvu.generated_at.isoformat() if latest_fvu and latest_fvu.generated_at else None,
        }
        if latest_fvu
        else None,
        "status_history": [
            {"id": row.id, "from_status": row.from_status, "to_status": row.to_status, "notes": row.notes, "actor": row.actor, "created_at": row.created_at.isoformat() if row.created_at else None}
            for row in status_history
        ],
        "progress": {"steps": progress_steps, "completed_steps": completed_steps, "total_steps": len(progress_steps)},
        "correction_timeline": correction_timeline,
    }


def list_import_history(
    db: Session,
    company_id: int,
    filing_id: str,
    entity_name: str = "",
) -> list[dict[str, Any]]:
    query = db.query(TdsImportHistory).filter(TdsImportHistory.company_id == company_id, TdsImportHistory.filing_id == filing_id)
    if entity_name:
        query = query.filter(TdsImportHistory.entity_name == entity_name)
    rows = query.order_by(TdsImportHistory.id.desc()).limit(500).all()
    return [{"id": row.id, "entity_name": row.entity_name, "file_name": row.file_name, "status": row.status, "summary": row.summary or {}, "created_by": row.created_by, "created_at": row.created_at.isoformat() if row.created_at else None} for row in rows]


def list_export_history(
    db: Session,
    company_id: int,
    filing_id: str,
    entity_name: str = "",
) -> list[dict[str, Any]]:
    query = db.query(TdsExportHistory).filter(TdsExportHistory.company_id == company_id, TdsExportHistory.filing_id == filing_id)
    if entity_name:
        query = query.filter(TdsExportHistory.entity_name == entity_name)
    rows = query.order_by(TdsExportHistory.id.desc()).limit(500).all()
    return [{"id": row.id, "entity_name": row.entity_name, "format": row.format, "summary": row.summary or {}, "created_by": row.created_by, "created_at": row.created_at.isoformat() if row.created_at else None} for row in rows]


def list_audit_logs(
    db: Session,
    company_id: int,
    filing_id: str,
    module: str = "",
) -> list[dict[str, Any]]:
    query = db.query(TdsFilingAuditLog).filter(TdsFilingAuditLog.company_id == company_id, TdsFilingAuditLog.filing_id == filing_id)
    if module:
        query = query.filter(TdsFilingAuditLog.module == module)
    rows = query.order_by(TdsFilingAuditLog.id.desc()).limit(1000).all()
    return [
        {
            "id": row.id,
            "module": row.module,
            "action": row.action,
            "entity_name": row.entity_name,
            "entity_key": row.entity_key,
            "before_values": row.before_values or {},
            "after_values": row.after_values or {},
            "metadata": row.metadata_json or {},
            "actor": row.actor,
            "created_at": row.created_at.isoformat() if row.created_at else None,
        }
        for row in rows
    ]


def list_status_history(db: Session, company_id: int, filing_id: str) -> list[dict[str, Any]]:
    rows = (
        db.query(TdsFilingStatusHistory)
        .filter(TdsFilingStatusHistory.company_id == company_id, TdsFilingStatusHistory.filing_id == filing_id)
        .order_by(TdsFilingStatusHistory.id.desc())
        .limit(500)
        .all()
    )
    return [{"id": row.id, "from_status": row.from_status, "to_status": row.to_status, "notes": row.notes, "actor": row.actor, "created_at": row.created_at.isoformat() if row.created_at else None} for row in rows]

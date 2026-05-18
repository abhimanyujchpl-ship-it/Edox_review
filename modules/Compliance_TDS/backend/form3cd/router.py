from __future__ import annotations

from io import BytesIO

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.security import LocalAuthUser, get_current_user

from .excel import build_form3cd_pdf, build_form3cd_workbook
from .schemas import (
    CLAUSE_NUMBERS,
    Form3cdFinalizeRequest,
    Form3cdLoadRequest,
    Form3cdRefreshRequest,
    Form3cdSaveRequest,
    Form3cdUnlockRequest,
)
from .services import (
    actor_name,
    clause_rows_from_payload,
    company_scope,
    finalize_reports,
    get_manifest,
    list_audit_logs,
    load_report_bundle,
    refresh_from_source,
    require_saved_bundle,
    save_clause,
    unlock_reports,
)

router = APIRouter(prefix="/api/compliance/tds/form-3cd", tags=["Compliance - Form 3CD"])


def _normalize_clause(value: str | None) -> str | None:
    if value is None:
        return None
    text = str(value or "").strip().upper().replace("(B)", "B")
    if text == "21(B)":
        text = "21B"
    if text not in CLAUSE_NUMBERS:
        return None
    return text


def _download(blob: bytes, file_name: str, media_type: str) -> StreamingResponse:
    return StreamingResponse(
        BytesIO(blob),
        media_type=media_type,
        headers={"Content-Disposition": f"attachment; filename={file_name}"},
    )


@router.get("/manifest")
def manifest(
    company_id: int,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict:
    entity_id = company_scope(company_id)
    return get_manifest(db=db, entity_id=entity_id, user_role=user.role)


@router.post("/load")
def load_data(
    company_id: int,
    req: Form3cdLoadRequest,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict:
    entity_id = company_scope(company_id)
    return load_report_bundle(
        db=db,
        entity_id=entity_id,
        financial_year=req.financial_year,
        assessment_year=req.assessment_year,
        user_role=user.role,
        force_refresh=req.force_refresh,
    )


@router.post("/save")
def save_data(
    company_id: int,
    req: Form3cdSaveRequest,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict:
    entity_id = company_scope(company_id)
    payload = {
        "clause_no": req.clause_no,
        "rows": [],
    }
    for row in req.rows:
        payload["rows"].append(
            {
                "subsection": row.subsection,
                "row_order": row.row_order,
                "source_type": row.source_type,
                "row_data_json": row.row_data_json,
                "totals_json": row.totals_json,
            }
        )
    return save_clause(
        db=db,
        entity_id=entity_id,
        financial_year=req.financial_year,
        assessment_year=req.assessment_year,
        clause_no=req.clause_no,
        rows=payload["rows"],
        actor=actor_name(user),
        user_role=user.role,
    )


@router.post("/save-from-payload")
def save_from_payload(
    company_id: int,
    req: dict,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict:
    entity_id = company_scope(company_id)
    clause_no = _normalize_clause(req.get("clause_no"))
    if not clause_no:
        raise HTTPException(status_code=400, detail="Invalid clause_no")
    rows = clause_rows_from_payload(clause_no, dict(req.get("payload") or {}))
    return save_clause(
        db=db,
        entity_id=entity_id,
        financial_year=str(req.get("financial_year") or ""),
        assessment_year=str(req.get("assessment_year") or ""),
        clause_no=clause_no,
        rows=rows,
        actor=actor_name(user),
        user_role=user.role,
    )


@router.post("/refresh")
def refresh_data(
    company_id: int,
    req: Form3cdRefreshRequest,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict:
    entity_id = company_scope(company_id)
    return refresh_from_source(
        db=db,
        entity_id=entity_id,
        financial_year=req.financial_year,
        assessment_year=req.assessment_year,
        clause_no=req.clause_no,
        actor=actor_name(user),
        user_role=user.role,
    )


@router.post("/finalize")
def finalize(
    company_id: int,
    req: Form3cdFinalizeRequest,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict:
    entity_id = company_scope(company_id)
    return finalize_reports(
        db=db,
        entity_id=entity_id,
        financial_year=req.financial_year,
        assessment_year=req.assessment_year,
        clause_no=req.clause_no,
        target_status=req.target_status,
        actor=actor_name(user),
        user_role=user.role,
    )


@router.post("/unlock")
def unlock(
    company_id: int,
    req: Form3cdUnlockRequest,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict:
    entity_id = company_scope(company_id)
    return unlock_reports(
        db=db,
        entity_id=entity_id,
        financial_year=req.financial_year,
        clause_no=req.clause_no,
        actor=actor_name(user),
        user_role=user.role,
    )


@router.get("/export/excel")
def export_excel(
    company_id: int,
    financial_year: str,
    assessment_year: str = "",
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> StreamingResponse:
    entity_id = company_scope(company_id)
    bundle = require_saved_bundle(
        db=db,
        entity_id=entity_id,
        financial_year=financial_year,
        assessment_year=assessment_year,
        user_role=user.role,
    )
    payload = {
        "clause34": bundle.get("clause34") or {},
        "clause21b": bundle.get("clause21b") or {},
        "clause26": bundle.get("clause26") or {},
    }
    fy = bundle.get("meta", {}).get("financial_year") or financial_year
    ay = bundle.get("meta", {}).get("assessment_year") or assessment_year
    blob = build_form3cd_workbook(payload=payload, financial_year=fy, assessment_year=ay)
    return _download(blob, f"Form3CD_{fy}.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")


@router.get("/export/pdf")
def export_pdf(
    company_id: int,
    financial_year: str,
    assessment_year: str = "",
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> StreamingResponse:
    entity_id = company_scope(company_id)
    bundle = require_saved_bundle(
        db=db,
        entity_id=entity_id,
        financial_year=financial_year,
        assessment_year=assessment_year,
        user_role=user.role,
    )
    payload = {
        "clause34": bundle.get("clause34") or {},
        "clause21b": bundle.get("clause21b") or {},
        "clause26": bundle.get("clause26") or {},
    }
    fy = bundle.get("meta", {}).get("financial_year") or financial_year
    ay = bundle.get("meta", {}).get("assessment_year") or assessment_year
    blob = build_form3cd_pdf(payload=payload, financial_year=fy, assessment_year=ay)
    return _download(blob, f"Form3CD_{fy}.pdf", "application/pdf")


@router.get("/audit")
def audit_trail(
    company_id: int,
    financial_year: str,
    clause_no: str = "",
    limit: int = 200,
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict:
    entity_id = company_scope(company_id)
    normalized_clause = _normalize_clause(clause_no or None)
    rows = list_audit_logs(
        db=db,
        entity_id=entity_id,
        financial_year=financial_year,
        clause_no=normalized_clause,
        limit=limit,
    )
    return {"rows": rows, "total": len(rows)}

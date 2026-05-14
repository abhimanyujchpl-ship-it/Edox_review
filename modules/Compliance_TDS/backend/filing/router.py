from __future__ import annotations

from io import BytesIO
import json

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.security import LocalAuthUser, get_current_user

from .constants import ENTITY_DEFINITIONS
from .excel import build_simple_pdf, build_template_workbook, export_rows_csv, export_rows_xlsx
from .schemas import (
    CorrectionDiffRequest,
    CorrectionGenerateRequest,
    CorrectionSetupRequest,
    EntityBulkSaveRequest,
    EntityImportCommitRequest,
    EntitySaveRequest,
    FilingSetupSaveRequest,
    FilingStatusUpdateRequest,
    FormCertificateGenerationRequest,
    FvuGenerationRequest,
    ReportGenerateRequest,
    ReturnGenerationRequest,
    ValidationResolveRequest,
    ValidationRunRequest,
)
from .services import (
    actor_name,
    auto_compute_tax_and_tds,
    commit_import_preview,
    company_scope,
    delete_entity_record,
    delete_filing_setup,
    export_entity_records,
    export_report_snapshot,
    generate_correction_diff,
    generate_correction_files,
    generate_form_certificates,
    generate_fvu_file,
    generate_report_snapshot,
    generate_return_file,
    get_filing_setup,
    get_fvu_file_content,
    get_manifest,
    get_return_file_content,
    list_audit_logs,
    list_correction_history,
    list_entity_records,
    list_export_history,
    list_filing_dashboard,
    list_filing_setups,
    list_form_records,
    list_fvu_files,
    list_import_history,
    list_report_snapshots,
    list_return_files,
    list_status_history,
    list_validation_errors,
    prepare_import_preview,
    resolve_validation_errors,
    run_filing_validation,
    save_correction_dataset,
    save_entity_record,
    save_filing_setup,
    setup_correction,
    update_filing_status,
    bulk_save_entity_records,
)

router = APIRouter(prefix="/api/compliance/tds/filing", tags=["Compliance - TDS Filing"])


def _download_response(blob: bytes, filename: str, content_type: str) -> StreamingResponse:
    return StreamingResponse(
        BytesIO(blob),
        media_type=content_type,
        headers={"Content-Disposition": f"attachment; filename={filename}"},
    )


@router.get("/manifest")
def filing_manifest() -> dict:
    return get_manifest()


@router.post("/setup/save")
def setup_save(
    company_id: int,
    req: FilingSetupSaveRequest,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict:
    cid = company_scope(company_id)
    return save_filing_setup(db, cid, actor_name(user), req.model_dump())


@router.get("/setup/list")
def setup_list(
    company_id: int,
    financial_year: str = "",
    quarter: str = "",
    form_type: str = "",
    status: str = "",
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict:
    cid = company_scope(company_id)
    rows = list_filing_setups(db, cid, financial_year, quarter, form_type, status)
    return {"rows": rows, "total": len(rows)}


@router.get("/setup/{filing_id}")
def setup_get(
    filing_id: str,
    company_id: int,
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict:
    cid = company_scope(company_id)
    row = get_filing_setup(db, cid, filing_id)
    return {"row": row and {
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
        "payload": row.payload or {},
    }}


@router.delete("/setup/{filing_id}")
def setup_delete(
    filing_id: str,
    company_id: int,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict:
    cid = company_scope(company_id)
    return delete_filing_setup(db, cid, filing_id, actor_name(user))


@router.post("/setup/{filing_id}/status")
def setup_status(
    filing_id: str,
    company_id: int,
    req: FilingStatusUpdateRequest,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict:
    cid = company_scope(company_id)
    return update_filing_status(db, cid, filing_id, req.to_status, req.notes, actor_name(user))


@router.get("/dashboard/{filing_id}")
def filing_dashboard(
    filing_id: str,
    company_id: int,
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict:
    cid = company_scope(company_id)
    return list_filing_dashboard(db, cid, filing_id)


@router.get("/entities/{entity_name}")
def entity_list(
    entity_name: str,
    filing_id: str,
    company_id: int,
    search: str = "",
    status: str = "",
    page: int = 1,
    page_size: int = 100,
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict:
    cid = company_scope(company_id)
    return list_entity_records(db, cid, filing_id, entity_name, search, status, page, page_size)


@router.post("/entities/{entity_name}/save")
def entity_save(
    entity_name: str,
    company_id: int,
    req: EntitySaveRequest,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict:
    cid = company_scope(company_id)
    return save_entity_record(
        db,
        cid,
        req.filing_id,
        entity_name,
        req.payload,
        actor_name(user),
        record_key=req.record_key or "",
        status=req.status,
    )


@router.post("/entities/{entity_name}/bulk-save")
def entity_bulk_save(
    entity_name: str,
    company_id: int,
    req: EntityBulkSaveRequest,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict:
    cid = company_scope(company_id)
    return bulk_save_entity_records(
        db,
        cid,
        req.filing_id,
        entity_name,
        req.rows,
        actor_name(user),
        replace_existing=req.replace_existing,
    )


@router.delete("/entities/{entity_name}/{record_id}")
def entity_delete(
    entity_name: str,
    record_id: int,
    filing_id: str,
    company_id: int,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict:
    cid = company_scope(company_id)
    return delete_entity_record(db, cid, filing_id, entity_name, record_id, actor_name(user))


@router.get("/entities/{entity_name}/template")
def entity_template(
    entity_name: str,
    sample: bool = False,
    _: LocalAuthUser = Depends(get_current_user),
) -> StreamingResponse:
    if entity_name not in ENTITY_DEFINITIONS:
        raise HTTPException(status_code=400, detail="Unsupported template entity")
    blob = build_template_workbook(entity_name, sample=sample)
    suffix = "sample" if sample else "blank"
    return _download_response(
        blob,
        f"{entity_name}_{suffix}_template.xlsx",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    )


@router.post("/entities/{entity_name}/import/preview")
def entity_import_preview(
    entity_name: str,
    filing_id: str,
    company_id: int,
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict:
    cid = company_scope(company_id)
    content = file.file.read()
    return prepare_import_preview(db, cid, filing_id, entity_name, file.filename or "upload.xlsx", content, actor_name(user))


@router.post("/entities/{entity_name}/import/commit")
def entity_import_commit(
    entity_name: str,
    filing_id: str,
    company_id: int,
    req: EntityImportCommitRequest,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict:
    cid = company_scope(company_id)
    return commit_import_preview(
        db,
        cid,
        filing_id,
        entity_name,
        req.import_id,
        actor_name(user),
        save_only_valid_rows=req.save_only_valid_rows,
    )


@router.get("/entities/{entity_name}/export")
def entity_export(
    entity_name: str,
    filing_id: str,
    company_id: int,
    format: str = "xlsx",
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> StreamingResponse:
    cid = company_scope(company_id)
    blob, file_name, content_type = export_entity_records(db, cid, filing_id, entity_name, format, actor_name(user))
    return _download_response(blob, file_name, content_type)


@router.post("/compute/auto")
def compute_auto(
    company_id: int,
    filing_id: str,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict:
    cid = company_scope(company_id)
    return auto_compute_tax_and_tds(db, cid, filing_id, actor_name(user))


@router.post("/validation/run")
def validation_run(
    company_id: int,
    req: ValidationRunRequest,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict:
    cid = company_scope(company_id)
    return run_filing_validation(
        db,
        cid,
        req.filing_id,
        actor_name(user),
        include_entities=req.include_entities,
        clear_previous_open=req.clear_previous_open,
    )


@router.get("/validation/errors")
def validation_errors(
    filing_id: str,
    company_id: int,
    status: str = "",
    page: int = 1,
    page_size: int = 200,
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict:
    cid = company_scope(company_id)
    return list_validation_errors(db, cid, filing_id, status, page, page_size)


@router.post("/validation/resolve")
def validation_resolve(
    filing_id: str,
    company_id: int,
    req: ValidationResolveRequest,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict:
    cid = company_scope(company_id)
    return resolve_validation_errors(db, cid, filing_id, req.ids, actor_name(user))


@router.get("/validation/export")
def validation_export(
    filing_id: str,
    company_id: int,
    format: str = "xlsx",
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> StreamingResponse:
    cid = company_scope(company_id)
    data = list_validation_errors(db, cid, filing_id, "", 1, 5000)
    rows = data.get("rows", [])
    if format == "csv":
        blob = export_rows_csv(
            ["id", "entity_name", "row_key", "field_name", "error_code", "severity", "message", "resolved", "created_at"],
            rows,
        )
        content_type = "text/csv"
        file_name = f"validation_errors_{filing_id}.csv"
    elif format == "pdf":
        lines = [json.dumps(row, ensure_ascii=False)[:300] for row in rows[:1000]]
        blob = build_simple_pdf(f"Validation Errors - {filing_id}", lines)
        content_type = "application/pdf"
        file_name = f"validation_errors_{filing_id}.pdf"
    else:
        blob = export_rows_xlsx(
            ["id", "entity_name", "row_key", "field_name", "error_code", "severity", "message", "resolved", "created_at"],
            rows,
        )
        content_type = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        file_name = f"validation_errors_{filing_id}.xlsx"
    return _download_response(blob, file_name, content_type)


@router.post("/generation/return")
def generation_return(
    company_id: int,
    req: ReturnGenerationRequest,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict:
    cid = company_scope(company_id)
    return generate_return_file(db, cid, req.filing_id, actor_name(user), req.form_type, req.return_kind, req.force_generate)


@router.get("/generation/return/files")
def generation_return_files(
    filing_id: str,
    company_id: int,
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict:
    cid = company_scope(company_id)
    rows = list_return_files(db, cid, filing_id)
    return {"rows": rows, "total": len(rows)}


@router.get("/generation/return/{file_id}/download")
def generation_return_download(
    file_id: int,
    filing_id: str,
    company_id: int,
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> StreamingResponse:
    cid = company_scope(company_id)
    file_name, content = get_return_file_content(db, cid, filing_id, file_id)
    return _download_response(content.encode("utf-8"), file_name, "text/plain")


@router.post("/generation/fvu")
def generation_fvu(
    company_id: int,
    req: FvuGenerationRequest,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict:
    cid = company_scope(company_id)
    return generate_fvu_file(db, cid, req.filing_id, actor_name(user), req.return_file_id)


@router.get("/generation/fvu/files")
def generation_fvu_files(
    filing_id: str,
    company_id: int,
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict:
    cid = company_scope(company_id)
    return list_fvu_files(db, cid, filing_id)


@router.get("/generation/fvu/{file_id}/download")
def generation_fvu_download(
    file_id: int,
    filing_id: str,
    company_id: int,
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> StreamingResponse:
    cid = company_scope(company_id)
    file_name, content = get_fvu_file_content(db, cid, filing_id, file_id)
    return _download_response(content.encode("utf-8"), file_name, "text/plain")


@router.post("/corrections/setup")
def corrections_setup(
    company_id: int,
    req: CorrectionSetupRequest,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict:
    cid = company_scope(company_id)
    return setup_correction(
        db,
        cid,
        req.filing_id,
        actor_name(user),
        req.correction_type,
        req.original_token_number,
        req.previous_token_number,
        req.notes,
    )


@router.post("/corrections/{correction_id}/consolidated/import")
def corrections_consolidated_import(
    correction_id: str,
    filing_id: str,
    company_id: int,
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict:
    cid = company_scope(company_id)
    rows = parse_excel_rows(file.file.read())
    rows = [{k: v for k, v in row.items() if not k.startswith("__")} for row in rows]
    return save_correction_dataset(db, cid, filing_id, correction_id, "consolidated_files", rows, actor_name(user))


@router.post("/corrections/{correction_id}/justification/import")
def corrections_justification_import(
    correction_id: str,
    filing_id: str,
    company_id: int,
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict:
    cid = company_scope(company_id)
    rows = parse_excel_rows(file.file.read())
    rows = [{k: v for k, v in row.items() if not k.startswith("__")} for row in rows]
    return save_correction_dataset(db, cid, filing_id, correction_id, "justification_reports", rows, actor_name(user))


@router.post("/corrections/diff")
def corrections_diff(
    company_id: int,
    req: CorrectionDiffRequest,
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict:
    cid = company_scope(company_id)
    return generate_correction_diff(db, cid, req.filing_id, req.correction_id, req.entity_name)


@router.post("/corrections/generate")
def corrections_generate(
    company_id: int,
    req: CorrectionGenerateRequest,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict:
    cid = company_scope(company_id)
    return generate_correction_files(db, cid, req.filing_id, req.correction_id, req.correction_type, actor_name(user))


@router.get("/corrections/history")
def corrections_history(
    filing_id: str,
    company_id: int,
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict:
    cid = company_scope(company_id)
    return list_correction_history(db, cid, filing_id)


@router.post("/forms/generate")
def forms_generate(
    company_id: int,
    req: FormCertificateGenerationRequest,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict:
    cid = company_scope(company_id)
    return generate_form_certificates(db, cid, req.filing_id, req.form, req.codes, req.bulk, actor_name(user))


@router.get("/forms/{form}/records")
def forms_records(
    form: str,
    filing_id: str,
    company_id: int,
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict:
    cid = company_scope(company_id)
    rows = list_form_records(db, cid, filing_id, form)
    return {"rows": rows, "total": len(rows)}


@router.post("/reports/generate")
def reports_generate(
    company_id: int,
    req: ReportGenerateRequest,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict:
    cid = company_scope(company_id)
    return generate_report_snapshot(db, cid, req.filing_id, req.report_type, req.filters, actor_name(user))


@router.get("/reports/snapshots")
def reports_snapshots(
    filing_id: str,
    company_id: int,
    report_type: str = "",
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict:
    cid = company_scope(company_id)
    rows = list_report_snapshots(db, cid, filing_id, report_type)
    return {"rows": rows, "total": len(rows)}


@router.get("/reports/{snapshot_id}/export")
def reports_export(
    snapshot_id: int,
    filing_id: str,
    company_id: int,
    format: str = "xlsx",
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> StreamingResponse:
    cid = company_scope(company_id)
    blob, file_name, content_type = export_report_snapshot(db, cid, filing_id, snapshot_id, format, actor_name(user))
    return _download_response(blob, file_name, content_type)


@router.get("/history/imports")
def history_imports(
    filing_id: str,
    company_id: int,
    entity_name: str = "",
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict:
    cid = company_scope(company_id)
    rows = list_import_history(db, cid, filing_id, entity_name)
    return {"rows": rows, "total": len(rows)}


@router.get("/history/exports")
def history_exports(
    filing_id: str,
    company_id: int,
    entity_name: str = "",
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict:
    cid = company_scope(company_id)
    rows = list_export_history(db, cid, filing_id, entity_name)
    return {"rows": rows, "total": len(rows)}


@router.get("/history/status")
def history_status(
    filing_id: str,
    company_id: int,
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict:
    cid = company_scope(company_id)
    rows = list_status_history(db, cid, filing_id)
    return {"rows": rows, "total": len(rows)}


@router.get("/history/audit")
def history_audit(
    filing_id: str,
    company_id: int,
    module: str = "",
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict:
    cid = company_scope(company_id)
    rows = list_audit_logs(db, cid, filing_id, module)
    return {"rows": rows, "total": len(rows)}

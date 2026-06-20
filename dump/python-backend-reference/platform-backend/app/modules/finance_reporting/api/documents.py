"""Document management + review workflow API."""

from __future__ import annotations

from datetime import datetime, timezone
import os
import uuid
from typing import Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.permissions import evaluate_access, role_allows_action
from app.core.security import LocalAuthUser, get_current_user
from app.models.document import Document

router = APIRouter(prefix="/api/documents", tags=["Documents"])

UPLOAD_DIR = os.getenv("UPLOAD_DIR", "uploads/documents")
MAX_FILE_SIZE = 25 * 1024 * 1024  # 25 MB
ALLOWED_EXTENSIONS = {
    "pdf", "xlsx", "xls", "docx", "doc", "csv", "txt",
    "jpg", "jpeg", "png", "gif", "bmp", "tiff",
    "zip", "rar",
}

LOCKED_STATUSES = {"locked", "reviewed", "verified"}
EDITABLE_STATUSES = {"draft", "rejected"}
SUBMITTED_STATUS = "submitted_for_review"


class ReviewPayload(BaseModel):
    comments: str | None = None


def _safe_filename(filename: str) -> str:
    basename = os.path.basename(filename)
    return basename.replace("\\", "").replace("/", "")


def _now_utc() -> datetime:
    return datetime.now(timezone.utc)


def _normalize_status(value: str | None, fallback: str = "draft") -> str:
    status_value = (value or fallback).strip().lower()
    valid = {"draft", "submitted_for_review", "rejected", "reviewed", "verified", "locked"}
    if status_value not in valid:
        return fallback
    return status_value


def _ensure_action_access(user: LocalAuthUser, action: str, *, document_status: str | None = None) -> None:
    evaluate_access(user, "finance_reporting", action, document_status=document_status)


def _ensure_role_action(user: LocalAuthUser, action: str, detail: str) -> None:
    if not role_allows_action(user, action):
        raise HTTPException(status_code=403, detail=detail)


def _serialize_doc(doc: Document) -> dict:
    return {
        "id": doc.id,
        "company_id": doc.company_id,
        "title": doc.title,
        "description": doc.description,
        "file_name": doc.file_name,
        "file_type": doc.file_type,
        "file_size": doc.file_size,
        "mime_type": doc.mime_type,
        "entity_type": doc.entity_type,
        "entity_id": doc.entity_id,
        "category": doc.category,
        "tags": doc.tags,
        "uploaded_by": doc.uploaded_by,
        "workflow_status": _normalize_status(doc.workflow_status),
        "submitted_at": doc.submitted_at.isoformat() if doc.submitted_at else None,
        "reviewed_at": doc.reviewed_at.isoformat() if doc.reviewed_at else None,
        "reviewed_by": doc.reviewed_by,
        "review_comments": doc.review_comments,
        "locked_at": doc.locked_at.isoformat() if doc.locked_at else None,
        "locked_by": doc.locked_by,
        "created_at": doc.created_at.isoformat() if doc.created_at else None,
        "updated_at": doc.updated_at.isoformat() if doc.updated_at else None,
    }


def _get_doc_or_404(db: Session, doc_id: int) -> Document:
    doc = db.query(Document).filter(Document.id == doc_id, Document.is_active.is_(True)).first()
    if not doc:
        raise HTTPException(status_code=404, detail="Document not found")
    return doc


def _assert_editable_status(doc: Document) -> None:
    status_value = _normalize_status(doc.workflow_status)
    if status_value in LOCKED_STATUSES:
        raise HTTPException(status_code=403, detail="Data LOCKED — no further edits")


@router.post("/upload")
async def upload_document(
    company_id: int = Form(...),
    entity_type: str = Form("general"),  # voucher / ledger / note / adjustment / general
    entity_id: Optional[int] = Form(None),
    title: Optional[str] = Form(None),
    description: Optional[str] = Form(None),
    category: Optional[str] = Form(None),
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    _ensure_action_access(current_user, "create")
    _ensure_role_action(current_user, "create", "Viewer: View & Download only")

    safe_name = _safe_filename(file.filename or "unnamed")
    ext = safe_name.rsplit(".", 1)[-1].lower() if "." in safe_name else ""
    if ext not in ALLOWED_EXTENSIONS:
        raise HTTPException(400, f"File type .{ext} not allowed")

    contents = await file.read()
    if len(contents) > MAX_FILE_SIZE:
        raise HTTPException(400, f"File exceeds {MAX_FILE_SIZE // (1024 * 1024)} MB limit")

    unique_name = f"{uuid.uuid4().hex}_{safe_name}"
    company_dir = os.path.join(UPLOAD_DIR, str(company_id))
    os.makedirs(company_dir, exist_ok=True)
    storage_path = os.path.join(company_dir, unique_name)

    with open(storage_path, "wb") as handler:
        handler.write(contents)

    doc = Document(
        company_id=company_id,
        entity_type=entity_type,
        entity_id=entity_id,
        title=title or safe_name,
        description=description,
        file_name=safe_name,
        file_type=ext,
        file_size=len(contents),
        mime_type=file.content_type,
        storage_path=storage_path,
        category=category,
        uploaded_by=current_user.username,
        workflow_status="draft",
    )
    db.add(doc)
    db.commit()
    db.refresh(doc)
    return _serialize_doc(doc)


@router.get("/list")
def list_documents(
    company_id: int = Query(...),
    entity_type: Optional[str] = None,
    entity_id: Optional[int] = None,
    category: Optional[str] = None,
    search: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    _ensure_action_access(current_user, "view")

    query = db.query(Document).filter(Document.company_id == company_id, Document.is_active.is_(True))
    if entity_type:
        query = query.filter(Document.entity_type == entity_type)
    if entity_id is not None:
        query = query.filter(Document.entity_id == entity_id)
    if category:
        query = query.filter(Document.category == category)
    if search:
        term = f"%{search}%"
        query = query.filter(
            or_(
                Document.title.ilike(term),
                Document.description.ilike(term),
                Document.file_name.ilike(term),
            )
        )
    docs = query.order_by(Document.created_at.desc()).limit(200).all()
    return [_serialize_doc(doc) for doc in docs]


@router.get("/{doc_id}")
def get_document(
    doc_id: int,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    _ensure_action_access(current_user, "view")
    return _serialize_doc(_get_doc_or_404(db, doc_id))


@router.get("/{doc_id}/download")
def download_document(
    doc_id: int,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    _ensure_action_access(current_user, "view")
    doc = _get_doc_or_404(db, doc_id)
    if not os.path.exists(doc.storage_path):
        raise HTTPException(status_code=404, detail="File not found on server")
    return FileResponse(
        doc.storage_path,
        filename=doc.file_name,
        media_type=doc.mime_type or "application/octet-stream",
    )


@router.patch("/{doc_id}/submit-review")
def submit_for_review(
    doc_id: int,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    doc = _get_doc_or_404(db, doc_id)
    _ensure_action_access(current_user, "edit", document_status=doc.workflow_status)
    _ensure_role_action(current_user, "edit", "Only editor/owner/admin can submit for review")
    _assert_editable_status(doc)

    status_value = _normalize_status(doc.workflow_status)
    if status_value not in EDITABLE_STATUSES:
        raise HTTPException(status_code=409, detail="Only draft/rejected document can be submitted for review")

    doc.workflow_status = SUBMITTED_STATUS
    doc.submitted_at = _now_utc()
    doc.review_comments = None
    db.add(doc)
    db.commit()
    db.refresh(doc)
    return _serialize_doc(doc)


@router.patch("/{doc_id}/approve")
def approve_document(
    doc_id: int,
    payload: ReviewPayload,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    doc = _get_doc_or_404(db, doc_id)
    _ensure_action_access(current_user, "approve", document_status=doc.workflow_status)
    _ensure_role_action(current_user, "approve", "Only reviewer/owner/admin can approve document")

    if _normalize_status(doc.workflow_status) != SUBMITTED_STATUS:
        raise HTTPException(status_code=409, detail="Only submitted document can be approved")

    now_utc = _now_utc()
    doc.workflow_status = "reviewed"
    doc.reviewed_at = now_utc
    doc.reviewed_by = current_user.username
    doc.review_comments = (payload.comments or "").strip() or None
    doc.locked_at = now_utc
    doc.locked_by = current_user.username
    db.add(doc)
    db.commit()
    db.refresh(doc)
    return _serialize_doc(doc)


@router.patch("/{doc_id}/reject")
def reject_document(
    doc_id: int,
    payload: ReviewPayload,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    doc = _get_doc_or_404(db, doc_id)
    _ensure_action_access(current_user, "reject", document_status=doc.workflow_status)
    _ensure_role_action(current_user, "reject", "Only reviewer/owner/admin can reject document")

    if _normalize_status(doc.workflow_status) != SUBMITTED_STATUS:
        raise HTTPException(status_code=409, detail="Only submitted document can be rejected")

    doc.workflow_status = "rejected"
    doc.reviewed_at = _now_utc()
    doc.reviewed_by = current_user.username
    doc.review_comments = (payload.comments or "").strip() or None
    doc.locked_at = None
    doc.locked_by = None
    db.add(doc)
    db.commit()
    db.refresh(doc)
    return _serialize_doc(doc)


@router.patch("/{doc_id}/verify")
def verify_document(
    doc_id: int,
    payload: ReviewPayload,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    doc = _get_doc_or_404(db, doc_id)
    _ensure_action_access(current_user, "approve", document_status=doc.workflow_status)
    _ensure_role_action(current_user, "approve", "Only reviewer/owner/admin can verify document")

    if _normalize_status(doc.workflow_status) not in {"reviewed", "locked"}:
        raise HTTPException(status_code=409, detail="Only reviewed document can be verified")

    now_utc = _now_utc()
    doc.workflow_status = "verified"
    doc.reviewed_at = now_utc
    doc.reviewed_by = current_user.username
    doc.review_comments = (payload.comments or "").strip() or doc.review_comments
    doc.locked_at = doc.locked_at or now_utc
    doc.locked_by = doc.locked_by or current_user.username
    db.add(doc)
    db.commit()
    db.refresh(doc)
    return _serialize_doc(doc)


@router.put("/{doc_id}")
def update_document(
    doc_id: int,
    title: Optional[str] = None,
    description: Optional[str] = None,
    category: Optional[str] = None,
    entity_type: Optional[str] = None,
    entity_id: Optional[int] = None,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    doc = _get_doc_or_404(db, doc_id)
    _ensure_action_access(current_user, "edit", document_status=doc.workflow_status)
    _ensure_role_action(current_user, "edit", "Viewer: View & Download only")
    _assert_editable_status(doc)

    if _normalize_status(doc.workflow_status) not in EDITABLE_STATUSES:
        raise HTTPException(status_code=403, detail="Only draft/rejected document can be edited")

    if title is not None:
        doc.title = title
    if description is not None:
        doc.description = description
    if category is not None:
        doc.category = category
    if entity_type is not None:
        doc.entity_type = entity_type
    if entity_id is not None:
        doc.entity_id = entity_id
    db.add(doc)
    db.commit()
    db.refresh(doc)
    return _serialize_doc(doc)


@router.delete("/{doc_id}")
def delete_document(
    doc_id: int,
    hard_delete: bool = Query(False),
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    doc = _get_doc_or_404(db, doc_id)
    _ensure_action_access(current_user, "delete", document_status=doc.workflow_status)
    _ensure_role_action(current_user, "delete", "Only owner/admin can delete document")
    _assert_editable_status(doc)

    if hard_delete:
        if os.path.exists(doc.storage_path):
            os.remove(doc.storage_path)
        db.delete(doc)
    else:
        doc.is_active = False
        db.add(doc)
    db.commit()
    return {"detail": "Deleted"}


@router.get("/stats/summary")
def document_stats(
    company_id: int = Query(...),
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    _ensure_action_access(current_user, "view")

    base = db.query(Document).filter(Document.company_id == company_id, Document.is_active.is_(True))
    total = base.count()
    total_size = base.with_entities(func.sum(Document.file_size)).scalar() or 0
    by_type = base.with_entities(Document.file_type, func.count(Document.id)).group_by(Document.file_type).all()
    by_category = base.with_entities(Document.category, func.count(Document.id)).group_by(Document.category).all()
    by_workflow = base.with_entities(Document.workflow_status, func.count(Document.id)).group_by(Document.workflow_status).all()

    return {
        "total_documents": total,
        "total_size_bytes": total_size,
        "total_size_mb": round(total_size / (1024 * 1024), 2),
        "by_type": {(file_type or "unknown"): count for file_type, count in by_type},
        "by_category": {(category or "uncategorized"): count for category, count in by_category},
        "by_workflow_status": {(_normalize_status(status_value, fallback="draft")): count for status_value, count in by_workflow},
    }

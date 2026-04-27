"""Document Management API — Upload, download, attach, search documents."""

import os
import uuid
import shutil
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException, Query, UploadFile, File, Form
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session
from sqlalchemy import func, or_

from app.core.database import get_db
from app.core.security import get_current_user
from app.models.document import Document

router = APIRouter(prefix="/api/documents", tags=["Documents"])

UPLOAD_DIR = os.getenv("UPLOAD_DIR", "uploads/documents")
MAX_FILE_SIZE = 25 * 1024 * 1024  # 25 MB
ALLOWED_EXTENSIONS = {
    "pdf", "xlsx", "xls", "docx", "doc", "csv", "txt",
    "jpg", "jpeg", "png", "gif", "bmp", "tiff",
    "zip", "rar",
}


def _safe_filename(filename: str) -> str:
    """Sanitize filename to prevent path traversal."""
    basename = os.path.basename(filename)
    # Remove any remaining path separators
    basename = basename.replace("\\", "").replace("/", "")
    return basename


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
    current_user=Depends(get_current_user),
):
    """Upload a document and attach it to an entity."""
    safe_name = _safe_filename(file.filename or "unnamed")
    ext = safe_name.rsplit(".", 1)[-1].lower() if "." in safe_name else ""
    if ext not in ALLOWED_EXTENSIONS:
        raise HTTPException(400, f"File type .{ext} not allowed")

    # Read and check size
    contents = await file.read()
    if len(contents) > MAX_FILE_SIZE:
        raise HTTPException(400, f"File exceeds {MAX_FILE_SIZE // (1024*1024)} MB limit")

    # Generate storage path
    unique_name = f"{uuid.uuid4().hex}_{safe_name}"
    company_dir = os.path.join(UPLOAD_DIR, str(company_id))
    os.makedirs(company_dir, exist_ok=True)
    storage_path = os.path.join(company_dir, unique_name)

    with open(storage_path, "wb") as f:
        f.write(contents)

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
        uploaded_by=current_user.username if current_user else None,
    )
    db.add(doc)
    db.commit()
    db.refresh(doc)

    return {
        "id": doc.id,
        "title": doc.title,
        "file_name": doc.file_name,
        "file_size": doc.file_size,
        "entity_type": doc.entity_type,
    }


@router.get("/list")
def list_documents(
    company_id: int = Query(...),
    entity_type: Optional[str] = None,
    entity_id: Optional[int] = None,
    category: Optional[str] = None,
    search: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """List documents with filtering."""
    q = db.query(Document).filter(Document.company_id == company_id, Document.is_active == True)
    if entity_type:
        q = q.filter(Document.entity_type == entity_type)
    if entity_id is not None:
        q = q.filter(Document.entity_id == entity_id)
    if category:
        q = q.filter(Document.category == category)
    if search:
        term = f"%{search}%"
        q = q.filter(
            or_(
                Document.title.ilike(term),
                Document.description.ilike(term),
                Document.file_name.ilike(term),
            )
        )
    docs = q.order_by(Document.created_at.desc()).limit(200).all()
    return [
        {
            "id": d.id,
            "title": d.title,
            "file_name": d.file_name,
            "file_type": d.file_type,
            "file_size": d.file_size,
            "entity_type": d.entity_type,
            "entity_id": d.entity_id,
            "category": d.category,
            "uploaded_by": d.uploaded_by,
            "created_at": str(d.created_at) if d.created_at else None,
        }
        for d in docs
    ]


@router.get("/{doc_id}")
def get_document(
    doc_id: int,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Get document metadata."""
    d = db.query(Document).filter(Document.id == doc_id).first()
    if not d:
        raise HTTPException(404, "Document not found")
    return {
        "id": d.id,
        "company_id": d.company_id,
        "title": d.title,
        "description": d.description,
        "file_name": d.file_name,
        "file_type": d.file_type,
        "file_size": d.file_size,
        "mime_type": d.mime_type,
        "entity_type": d.entity_type,
        "entity_id": d.entity_id,
        "category": d.category,
        "tags": d.tags,
        "uploaded_by": d.uploaded_by,
        "created_at": str(d.created_at) if d.created_at else None,
    }


@router.get("/{doc_id}/download")
def download_document(
    doc_id: int,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Download a document file."""
    d = db.query(Document).filter(Document.id == doc_id).first()
    if not d:
        raise HTTPException(404, "Document not found")
    if not os.path.exists(d.storage_path):
        raise HTTPException(404, "File not found on server")
    return FileResponse(
        d.storage_path,
        filename=d.file_name,
        media_type=d.mime_type or "application/octet-stream",
    )


@router.put("/{doc_id}")
def update_document(
    doc_id: int,
    title: Optional[str] = None,
    description: Optional[str] = None,
    category: Optional[str] = None,
    entity_type: Optional[str] = None,
    entity_id: Optional[int] = None,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Update document metadata."""
    d = db.query(Document).filter(Document.id == doc_id).first()
    if not d:
        raise HTTPException(404, "Document not found")
    if title is not None:
        d.title = title
    if description is not None:
        d.description = description
    if category is not None:
        d.category = category
    if entity_type is not None:
        d.entity_type = entity_type
    if entity_id is not None:
        d.entity_id = entity_id
    db.commit()
    return {"detail": "Updated"}


@router.delete("/{doc_id}")
def delete_document(
    doc_id: int,
    hard_delete: bool = Query(False),
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Soft-delete or hard-delete a document."""
    d = db.query(Document).filter(Document.id == doc_id).first()
    if not d:
        raise HTTPException(404, "Document not found")

    if hard_delete:
        # Remove file from disk
        if os.path.exists(d.storage_path):
            os.remove(d.storage_path)
        db.delete(d)
    else:
        d.is_active = False
    db.commit()
    return {"detail": "Deleted"}


@router.get("/stats/summary")
def document_stats(
    company_id: int = Query(...),
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Get document statistics for a company."""
    base = db.query(Document).filter(Document.company_id == company_id, Document.is_active == True)

    total = base.count()
    total_size = base.with_entities(func.sum(Document.file_size)).scalar() or 0

    by_type = (
        base.with_entities(Document.file_type, func.count(Document.id))
        .group_by(Document.file_type)
        .all()
    )

    by_category = (
        base.with_entities(Document.category, func.count(Document.id))
        .group_by(Document.category)
        .all()
    )

    return {
        "total_documents": total,
        "total_size_bytes": total_size,
        "total_size_mb": round(total_size / (1024 * 1024), 2),
        "by_type": {(t or "unknown"): c for t, c in by_type},
        "by_category": {(cat or "uncategorized"): c for cat, c in by_category},
    }

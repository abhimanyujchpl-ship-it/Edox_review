from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.license_access import resolve_user_workspace
from app.core.permissions import can_access_entity_id
from app.core.security import LocalAuthUser, get_current_user
from app.models.books import BooksCreditNote, BooksSalesInvoice
from app.models.company import Company
from app.models.tenancy import EntityBook
from app.schemas.books import (
    BooksCreditNoteCreate,
    BooksCreditNoteOut,
    BooksSalesInvoiceCreate,
    BooksSalesInvoiceOut,
    BooksSalesInvoiceUpdate,
)

router = APIRouter(prefix="/api/books", tags=["Books"])


def _clean_text(value: Any, *, uppercase: bool = False, max_len: int | None = None) -> str | None:
    if value is None:
        return None
    text_value = str(value).strip()
    if not text_value:
        return None
    if uppercase:
        text_value = text_value.upper()
    if max_len is not None:
        text_value = text_value[:max_len]
    return text_value


def _workspace_id(db: Session, request: Request, user: LocalAuthUser) -> int | None:
    if user.workspace_id:
        return int(user.workspace_id)
    if (user.role or "").strip().upper() == "MASTER_ADMIN":
        return None
    return int(resolve_user_workspace(db, user.id, request).id)


def _company_or_404(db: Session, request: Request, user: LocalAuthUser, company_id: int | None) -> tuple[Company | None, int | None]:
    workspace_id = _workspace_id(db, request, user)
    if company_id is None:
        return None, workspace_id

    company = db.query(Company).filter(Company.id == int(company_id)).first()
    if not company:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Company not found")
    if company.workspace_id and workspace_id and int(company.workspace_id) != int(workspace_id):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Company does not belong to selected license")
    if not can_access_entity_id(user, int(company.id)):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="You do not have access to this entity")
    return company, workspace_id or company.workspace_id


def _validate_book(db: Session, company_id: int | None, entity_book_id: int | None) -> None:
    if entity_book_id is None:
        return
    if company_id is None:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="company_id is required when entity_book_id is provided")
    exists = (
        db.query(EntityBook.id)
        .filter(EntityBook.id == int(entity_book_id), EntityBook.entity_id == int(company_id))
        .first()
    )
    if not exists:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="entity_book_id does not belong to selected entity")


def _duplicate_invoice_exists(
    db: Session,
    *,
    invoice_number: str,
    workspace_id: int | None,
    company_id: int | None,
    entity_book_id: int | None,
    exclude_id: int | None = None,
) -> bool:
    q = db.query(BooksSalesInvoice.id).filter(func.lower(BooksSalesInvoice.invoice_number) == invoice_number.lower())
    if workspace_id is None:
        q = q.filter(BooksSalesInvoice.workspace_id.is_(None))
    else:
        q = q.filter(BooksSalesInvoice.workspace_id == int(workspace_id))
    if company_id is None:
        q = q.filter(BooksSalesInvoice.company_id.is_(None))
    else:
        q = q.filter(BooksSalesInvoice.company_id == int(company_id))
    if entity_book_id is None:
        q = q.filter(BooksSalesInvoice.entity_book_id.is_(None))
    else:
        q = q.filter(BooksSalesInvoice.entity_book_id == int(entity_book_id))
    if exclude_id is not None:
        q = q.filter(BooksSalesInvoice.id != int(exclude_id))
    return q.first() is not None


def _duplicate_credit_note_exists(
    db: Session,
    *,
    credit_note_number: str,
    workspace_id: int | None,
    company_id: int | None,
    entity_book_id: int | None,
) -> bool:
    q = db.query(BooksCreditNote.id).filter(func.lower(BooksCreditNote.credit_note_number) == credit_note_number.lower())
    if workspace_id is None:
        q = q.filter(BooksCreditNote.workspace_id.is_(None))
    else:
        q = q.filter(BooksCreditNote.workspace_id == int(workspace_id))
    if company_id is None:
        q = q.filter(BooksCreditNote.company_id.is_(None))
    else:
        q = q.filter(BooksCreditNote.company_id == int(company_id))
    if entity_book_id is None:
        q = q.filter(BooksCreditNote.entity_book_id.is_(None))
    else:
        q = q.filter(BooksCreditNote.entity_book_id == int(entity_book_id))
    return q.first() is not None


def _apply_payload(row: BooksSalesInvoice, payload: BooksSalesInvoiceCreate | BooksSalesInvoiceUpdate) -> None:
    row.invoice_number = _clean_text(payload.invoice_number, max_len=120) or ""
    row.invoice_date = payload.invoice_date
    row.customer_name = _clean_text(payload.customer_name, max_len=255) or ""
    row.customer_gstin = _clean_text(payload.customer_gstin, uppercase=True, max_len=20)
    row.customer_address = _clean_text(payload.customer_address)
    row.description = _clean_text(payload.description)
    row.taxable_value = payload.taxable_value
    row.gst_rate = _clean_text(payload.gst_rate, max_len=40)
    row.cgst = payload.cgst or 0
    row.sgst = payload.sgst or 0
    row.igst = payload.igst or 0
    row.total_invoice_value = payload.total_invoice_value
    row.payment_status = payload.payment_status
    row.remarks = _clean_text(payload.remarks)


def _serialize(row: BooksSalesInvoice) -> BooksSalesInvoiceOut:
    return BooksSalesInvoiceOut.model_validate(row)


def _serialize_credit_note(row: BooksCreditNote) -> BooksCreditNoteOut:
    return BooksCreditNoteOut.model_validate(row)


@router.get("/sales-invoices", response_model=list[BooksSalesInvoiceOut])
def list_sales_invoices(
    request: Request,
    company_id: int | None = Query(default=None),
    entity_book_id: int | None = Query(default=None),
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    company, workspace_id = _company_or_404(db, request, current_user, company_id)
    _validate_book(db, company.id if company else None, entity_book_id)

    q = db.query(BooksSalesInvoice)
    if company:
        q = q.filter(BooksSalesInvoice.company_id == int(company.id))
    elif workspace_id is not None:
        q = q.filter(BooksSalesInvoice.workspace_id == int(workspace_id))
    else:
        q = q.filter(BooksSalesInvoice.created_by_user_id == int(current_user.id))

    if entity_book_id is not None:
        q = q.filter(BooksSalesInvoice.entity_book_id == int(entity_book_id))

    rows = q.order_by(BooksSalesInvoice.invoice_date.desc(), BooksSalesInvoice.id.desc()).all()
    return [_serialize(row) for row in rows]


@router.post("/sales-invoices", response_model=BooksSalesInvoiceOut, status_code=status.HTTP_201_CREATED)
def create_sales_invoice(
    payload: BooksSalesInvoiceCreate,
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    company, workspace_id = _company_or_404(db, request, current_user, payload.company_id)
    company_id = int(company.id) if company else None
    _validate_book(db, company_id, payload.entity_book_id)

    invoice_number = _clean_text(payload.invoice_number, max_len=120)
    customer_name = _clean_text(payload.customer_name, max_len=255)
    if not invoice_number or not customer_name:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Invoice number and customer name are required")
    if payload.taxable_value <= 0 or payload.total_invoice_value <= 0:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Taxable value and total invoice value must be greater than zero")
    if _duplicate_invoice_exists(
        db,
        invoice_number=invoice_number,
        workspace_id=workspace_id,
        company_id=company_id,
        entity_book_id=payload.entity_book_id,
    ):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Invoice number already exists")

    row = BooksSalesInvoice(
        workspace_id=workspace_id,
        company_id=company_id,
        entity_book_id=payload.entity_book_id,
        created_by_user_id=current_user.id,
        created_by=current_user.username,
    )
    _apply_payload(row, payload)
    db.add(row)
    db.commit()
    db.refresh(row)
    return _serialize(row)


@router.put("/sales-invoices/{invoice_id}", response_model=BooksSalesInvoiceOut)
def update_sales_invoice(
    invoice_id: int,
    payload: BooksSalesInvoiceUpdate,
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    row = db.query(BooksSalesInvoice).filter(BooksSalesInvoice.id == int(invoice_id)).first()
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Sales invoice not found")

    row_company_id = int(row.company_id) if row.company_id is not None else None
    row_entity_book_id = int(row.entity_book_id) if row.entity_book_id is not None else None
    payload_company_id = int(payload.company_id) if payload.company_id is not None else None
    payload_entity_book_id = int(payload.entity_book_id) if payload.entity_book_id is not None else None
    if payload_company_id != row_company_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="company_id cannot be changed for a sales invoice")
    if payload_entity_book_id != row_entity_book_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="entity_book_id cannot be changed for a sales invoice")

    company, workspace_id = _company_or_404(db, request, current_user, row_company_id)
    company_id = int(company.id) if company else None
    _validate_book(db, company_id, payload_entity_book_id)

    if workspace_id is not None and row.workspace_id is not None and int(row.workspace_id) != int(workspace_id):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Sales invoice does not belong to selected license")

    invoice_number = _clean_text(payload.invoice_number, max_len=120)
    customer_name = _clean_text(payload.customer_name, max_len=255)
    if not invoice_number or not customer_name:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Invoice number and customer name are required")
    if payload.taxable_value <= 0 or payload.total_invoice_value <= 0:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Taxable value and total invoice value must be greater than zero")
    if _duplicate_invoice_exists(
        db,
        invoice_number=invoice_number,
        workspace_id=row.workspace_id,
        company_id=row.company_id,
        entity_book_id=row.entity_book_id,
        exclude_id=row.id,
    ):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Invoice number already exists")

    _apply_payload(row, payload)
    db.add(row)
    db.commit()
    db.refresh(row)
    return _serialize(row)


@router.get("/credit-notes", response_model=list[BooksCreditNoteOut])
def list_credit_notes(
    request: Request,
    company_id: int | None = Query(default=None),
    entity_book_id: int | None = Query(default=None),
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    company, workspace_id = _company_or_404(db, request, current_user, company_id)
    _validate_book(db, company.id if company else None, entity_book_id)

    q = db.query(BooksCreditNote)
    if company:
        q = q.filter(BooksCreditNote.company_id == int(company.id))
    elif workspace_id is not None:
        q = q.filter(BooksCreditNote.workspace_id == int(workspace_id))
    else:
        q = q.filter(BooksCreditNote.created_by_user_id == int(current_user.id))

    if entity_book_id is not None:
        q = q.filter(BooksCreditNote.entity_book_id == int(entity_book_id))

    rows = q.order_by(BooksCreditNote.credit_note_date.desc(), BooksCreditNote.id.desc()).all()
    return [_serialize_credit_note(row) for row in rows]


@router.post("/credit-notes", response_model=BooksCreditNoteOut, status_code=status.HTTP_201_CREATED)
def create_credit_note(
    payload: BooksCreditNoteCreate,
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    company, workspace_id = _company_or_404(db, request, current_user, payload.company_id)
    company_id = int(company.id) if company else None
    _validate_book(db, company_id, payload.entity_book_id)

    credit_note_number = _clean_text(payload.credit_note_number, max_len=120)
    original_invoice_number = _clean_text(payload.original_invoice_number, max_len=120)
    customer_name = _clean_text(payload.customer_name, max_len=255)
    if not credit_note_number or not original_invoice_number or not customer_name:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Credit note number, original invoice number, and customer name are required")
    if payload.taxable_value_reduction <= 0 or payload.total_credit_note_value <= 0:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Taxable value reduction and total credit note value must be greater than zero")
    if _duplicate_credit_note_exists(
        db,
        credit_note_number=credit_note_number,
        workspace_id=workspace_id,
        company_id=company_id,
        entity_book_id=payload.entity_book_id,
    ):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Credit note number already exists")

    row = BooksCreditNote(
        workspace_id=workspace_id,
        company_id=company_id,
        entity_book_id=payload.entity_book_id,
        credit_note_number=credit_note_number,
        credit_note_date=payload.credit_note_date,
        original_invoice_number=original_invoice_number,
        customer_name=customer_name,
        reason=_clean_text(payload.reason),
        taxable_value_reduction=payload.taxable_value_reduction,
        gst_reduction=payload.gst_reduction or 0,
        total_credit_note_value=payload.total_credit_note_value,
        created_by_user_id=current_user.id,
        created_by=current_user.username,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return _serialize_credit_note(row)

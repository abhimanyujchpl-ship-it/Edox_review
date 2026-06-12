from __future__ import annotations

from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, Field

SalesPaymentStatus = Literal["Paid", "Draft", "Submitted", "Partly Paid", "Unpaid", "Overdue"]


class BooksSalesInvoiceBase(BaseModel):
    company_id: int | None = None
    entity_book_id: int | None = None
    invoice_number: str = Field(..., min_length=1, max_length=120)
    invoice_date: date
    customer_name: str = Field(..., min_length=1, max_length=255)
    customer_gstin: str | None = Field(default=None, max_length=20)
    customer_address: str | None = None
    description: str | None = None
    taxable_value: float = Field(..., ge=0)
    gst_rate: str | None = Field(default=None, max_length=40)
    cgst: float = Field(default=0, ge=0)
    sgst: float = Field(default=0, ge=0)
    igst: float = Field(default=0, ge=0)
    total_invoice_value: float = Field(..., ge=0)
    payment_status: SalesPaymentStatus = "Draft"
    remarks: str | None = None


class BooksSalesInvoiceCreate(BooksSalesInvoiceBase):
    pass


class BooksSalesInvoiceUpdate(BooksSalesInvoiceBase):
    pass


class BooksSalesInvoiceOut(BooksSalesInvoiceBase):
    id: int
    workspace_id: int | None = None
    created_by_user_id: int | None = None
    created_by: str | None = None
    created_at: datetime | None = None
    updated_at: datetime | None = None

    class Config:
        from_attributes = True


class BooksCreditNoteBase(BaseModel):
    company_id: int | None = None
    entity_book_id: int | None = None
    credit_note_number: str = Field(..., min_length=1, max_length=120)
    credit_note_date: date
    original_invoice_number: str = Field(..., min_length=1, max_length=120)
    customer_name: str = Field(..., min_length=1, max_length=255)
    reason: str | None = None
    taxable_value_reduction: float = Field(..., ge=0)
    gst_reduction: float = Field(default=0, ge=0)
    total_credit_note_value: float = Field(..., ge=0)


class BooksCreditNoteCreate(BooksCreditNoteBase):
    pass


class BooksCreditNoteOut(BooksCreditNoteBase):
    id: int
    workspace_id: int | None = None
    created_by_user_id: int | None = None
    created_by: str | None = None
    created_at: datetime | None = None
    updated_at: datetime | None = None

    class Config:
        from_attributes = True

from __future__ import annotations

import csv
import io
import os
import re
import uuid
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation
from typing import Any, Iterable, Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy import and_, case, func, or_
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.license_access import resolve_user_workspace
from app.core.permissions import role_allows_action
from app.core.security import LocalAuthUser, get_current_user
from app.models.adjustment import AdjustmentEntry, AdjustmentLine, AdjustmentLog
from app.models.books_closure import (
    BooksClosureAdjustmentLink,
    BooksClosureBRSMatch,
    BooksClosureBankAccount,
    BooksClosureBankStatement,
    BooksClosureBankStatementLine,
    BooksClosureEvidence,
    BooksClosureMaster,
    BooksClosurePeriod,
    BooksClosureTask,
)
from app.models.company import Company
from app.models.masters import LedgerMaster
from app.models.tenancy import EntityBook, EntityBranch
from app.models.voucher import VoucherHeader, VoucherLedgerLine

router = APIRouter(prefix="/api/books-closure", tags=["Books Closure"])

STATUS_NOT_STARTED = "Not Started"
STATUS_IN_PROGRESS = "In Progress"
STATUS_EXCEPTION = "Exception Found"
STATUS_ADJUSTMENT = "Adjustment Proposed"
STATUS_PENDING_REVIEW = "Pending Review"
STATUS_REVIEWED = "Reviewed"
STATUS_CLOSED = "Closed"
STATUS_REOPENED = "Reopened"

TASK_STATUSES = {
    STATUS_NOT_STARTED,
    STATUS_IN_PROGRESS,
    STATUS_EXCEPTION,
    STATUS_ADJUSTMENT,
    STATUS_PENDING_REVIEW,
    STATUS_REVIEWED,
    STATUS_CLOSED,
    STATUS_REOPENED,
}
PERIOD_STATUSES = {STATUS_NOT_STARTED, STATUS_IN_PROGRESS, STATUS_CLOSED, STATUS_REOPENED}
MATCH_STATUSES = {"Suggested", "Confirmed", "Rejected"}
PNL_PRIMARY_GROUPS = {
    "Sales Accounts",
    "Purchase Accounts",
    "Direct Incomes",
    "Indirect Incomes",
    "Direct Expenses",
    "Indirect Expenses",
}
EXPENSE_PRIMARY_GROUPS = {"Direct Expenses", "Indirect Expenses"}

MASTER_TYPES = [
    {
        "key": "checklist_template",
        "label": "Checklist Templates",
        "hint": "Reusable close checklist rows and applicability rules.",
    },
    {
        "key": "bank_matching_rule",
        "label": "BRS Matching Rules",
        "hint": "Default tolerance, reference, and narration rules for auto-match.",
    },
    {
        "key": "ledger_classification",
        "label": "Ledger Classification Rules",
        "hint": "Closure classifications for suspense, accrual, provision, party, bank, and exception ledgers.",
    },
    {
        "key": "materiality_threshold",
        "label": "Materiality Thresholds",
        "hint": "Amount thresholds used to prioritize closure exceptions.",
    },
    {
        "key": "provision_type",
        "label": "Provision Types",
        "hint": "Audit fee, rent, electricity, bonus, gratuity, ECL, warranty, and other provision buckets.",
    },
    {
        "key": "accrual_type",
        "label": "Accrual Types",
        "hint": "Expense, revenue, salary, bonus, interest, utilities, and other month-end accruals.",
    },
    {
        "key": "statutory_checklist",
        "label": "Statutory Checklist Types",
        "hint": "GST, TDS, PF, ESI, PT, ROC, and future payroll-backed statutory checks.",
    },
]

DEFAULT_TASKS: list[dict[str, str]] = [
    {"area": "bank_reconciliation", "title": "Bank Reconciliation Statement (BRS)", "source": "books_closure"},
    {"area": "bank_reconciliation", "title": "Unpresented Cheques", "source": "books_closure"},
    {"area": "bank_reconciliation", "title": "Deposits in Transit", "source": "books_closure"},
    {"area": "bank_reconciliation", "title": "Unmatched Bank Transactions", "source": "books_closure"},
    {"area": "bank_reconciliation", "title": "Bank Charges Verification", "source": "books_closure"},
    {"area": "bank_reconciliation", "title": "Interest Verification", "source": "books_closure"},
    {"area": "bank_reconciliation", "title": "Multiple Bank Account Reconciliation", "source": "books_closure"},
    {"area": "general_ledger_review", "title": "Ledger Scrutiny", "source": "books_review"},
    {"area": "general_ledger_review", "title": "Negative Balance Review", "source": "books_review"},
    {"area": "general_ledger_review", "title": "Abnormal Balance Review", "source": "books_review"},
    {"area": "general_ledger_review", "title": "Dormant Ledger Review", "source": "books_review"},
    {"area": "general_ledger_review", "title": "Duplicate Entries Check", "source": "books_review"},
    {"area": "general_ledger_review", "title": "Suspense Account Review", "source": "books_review"},
    {"area": "general_ledger_review", "title": "Suspense Transactions List", "source": "books_review"},
    {"area": "general_ledger_review", "title": "Round Figure Transactions Review", "source": "books_review"},
    {"area": "journal_entry_review", "title": "Manual Journal Verification", "source": "adjustments"},
    {"area": "journal_entry_review", "title": "High Value Journal Entries", "source": "books_review"},
    {"area": "journal_entry_review", "title": "Backdated Entries", "source": "books_review"},
    {"area": "journal_entry_review", "title": "Reversal Entries Review", "source": "books_review"},
    {"area": "journal_entry_review", "title": "Unapproved Journals", "source": "adjustments"},
    {"area": "journal_entry_review", "title": "Journal Aging Analysis", "source": "books_review"},
    {"area": "month_end_accruals", "title": "Expense Accruals", "source": "books_closure"},
    {"area": "month_end_accruals", "title": "Revenue Accruals", "source": "books_closure"},
    {"area": "month_end_accruals", "title": "Salary Accruals", "source": "books_closure"},
    {"area": "month_end_accruals", "title": "Bonus Accruals", "source": "books_closure"},
    {"area": "month_end_accruals", "title": "Interest Accruals", "source": "books_closure"},
    {"area": "month_end_accruals", "title": "Utility Expense Accruals", "source": "books_closure"},
    {"area": "provisions", "title": "Audit Fee Provision", "source": "tracker"},
    {"area": "provisions", "title": "Professional Charges Provision", "source": "tracker"},
    {"area": "provisions", "title": "Rent Provision", "source": "tracker"},
    {"area": "provisions", "title": "Electricity Provision", "source": "tracker"},
    {"area": "provisions", "title": "Bonus Provision", "source": "tracker"},
    {"area": "provisions", "title": "Leave Encashment Provision", "source": "tracker"},
    {"area": "provisions", "title": "Warranty Provision", "source": "tracker"},
    {"area": "provisions", "title": "Expected Credit Loss (ECL) Provision", "source": "finance_reporting"},
    {"area": "provisions", "title": "Gratuity Provision", "source": "tracker"},
    {"area": "prepaid_expenses", "title": "Insurance Prepaid Schedule", "source": "tracker"},
    {"area": "prepaid_expenses", "title": "Rent Prepaid Schedule", "source": "tracker"},
    {"area": "prepaid_expenses", "title": "AMC Prepaid Schedule", "source": "tracker"},
    {"area": "prepaid_expenses", "title": "Software Subscription Prepaid Schedule", "source": "tracker"},
    {"area": "prepaid_expenses", "title": "Expense Amortization Schedule", "source": "tracker"},
    {"area": "fixed_asset_closure", "title": "Asset Addition Verification", "source": "tracker"},
    {"area": "fixed_asset_closure", "title": "Asset Disposal Verification", "source": "tracker"},
    {"area": "fixed_asset_closure", "title": "CWIP Review", "source": "finance_reporting"},
    {"area": "fixed_asset_closure", "title": "Capitalization Review", "source": "finance_reporting"},
    {"area": "fixed_asset_closure", "title": "Depreciation Calculation", "source": "tracker"},
    {"area": "fixed_asset_closure", "title": "Asset Register Reconciliation", "source": "tracker"},
    {"area": "receivables_review", "title": "Customer Aging", "source": "finance_reporting"},
    {"area": "receivables_review", "title": "Long Outstanding Receivables", "source": "finance_reporting"},
    {"area": "receivables_review", "title": "Credit Note Review", "source": "books_review"},
    {"area": "receivables_review", "title": "Bad Debt Analysis", "source": "books_review"},
    {"area": "receivables_review", "title": "Related Party Receivables", "source": "finance_reporting"},
    {"area": "receivables_review", "title": "Collection Efficiency Analysis", "source": "books_review"},
    {"area": "payables_review", "title": "Vendor Aging", "source": "finance_reporting"},
    {"area": "payables_review", "title": "Debit Balance Vendors", "source": "books_review"},
    {"area": "payables_review", "title": "GRN Pending Invoices", "source": "books_closure"},
    {"area": "payables_review", "title": "Advance to Vendors", "source": "books_review"},
    {"area": "payables_review", "title": "Related Party Payables", "source": "finance_reporting"},
    {"area": "payables_review", "title": "Outstanding Liability Review", "source": "finance_reporting"},
    {"area": "expense_closure", "title": "Expense Trend Analysis", "source": "books_review"},
    {"area": "expense_closure", "title": "Variance Analysis", "source": "books_review"},
    {"area": "expense_closure", "title": "Expense Variances", "source": "books_review"},
    {"area": "expense_closure", "title": "Exceptional Expenses", "source": "books_review"},
    {"area": "expense_closure", "title": "Capital vs Revenue Expenditure Check", "source": "books_review"},
    {"area": "expense_closure", "title": "Cost Centre Missing on P&L Transactions", "source": "books_review"},
    {"area": "expense_closure", "title": "Cost Centre Amount Mismatch on P&L Transactions", "source": "books_review"},
    {"area": "expense_closure", "title": "Related Party Expenses Review", "source": "finance_reporting"},
    {"area": "statutory_compliance", "title": "GST Compliance Status", "source": "compliance"},
    {"area": "statutory_compliance", "title": "E-Invoice Details Not Updated", "source": "compliance"},
    {"area": "statutory_compliance", "title": "E-Way Bill Details Not Updated", "source": "compliance"},
    {"area": "statutory_compliance", "title": "TDS Compliance Status", "source": "compliance"},
    {"area": "statutory_compliance", "title": "PF Compliance Status", "source": "manual"},
    {"area": "statutory_compliance", "title": "ESI Compliance Status", "source": "manual"},
    {"area": "statutory_compliance", "title": "PT Compliance Status", "source": "manual"},
    {"area": "statutory_compliance", "title": "ROC Compliance Status", "source": "manual"},
    {"area": "exception_reports", "title": "Negative Cash Balance", "source": "books_review"},
    {"area": "exception_reports", "title": "Negative Stock", "source": "connectors"},
    {"area": "exception_reports", "title": "Branch Balance Differences", "source": "books_review"},
    {"area": "exception_reports", "title": "Unusual Transactions", "source": "books_review"},
    {"area": "exception_reports", "title": "Large Value Transactions", "source": "books_review"},
    {"area": "exception_reports", "title": "Related Party Transactions", "source": "finance_reporting"},
    {"area": "exception_reports", "title": "Duplicate Payments", "source": "books_review"},
    {"area": "exception_reports", "title": "Duplicate Vendors", "source": "kyc"},
    {"area": "exception_reports", "title": "Duplicate Customers", "source": "kyc"},
]


class ClosurePeriodEnsureIn(BaseModel):
    company_id: int
    entity_book_id: Optional[int] = None
    period_year: int = Field(..., ge=2000, le=2100)
    period_month: int = Field(..., ge=1, le=12)


class ClosurePeriodUpdateIn(BaseModel):
    status: Optional[str] = None
    notes: Optional[str] = None


class ClosureTaskUpdateIn(BaseModel):
    status: Optional[str] = None
    owner: Optional[str] = None
    due_date: Optional[date] = None
    is_required: Optional[bool] = None
    is_waived: Optional[bool] = None
    materiality_amount: Optional[Decimal] = None
    remarks: Optional[str] = None
    source_url: Optional[str] = None
    extra: Optional[dict[str, Any]] = None


class ClosureMasterIn(BaseModel):
    company_id: int
    entity_book_id: Optional[int] = None
    master_type: str
    code: Optional[str] = None
    name: str
    description: Optional[str] = None
    config: Optional[dict[str, Any]] = None
    is_active: bool = True


class BankAccountIn(BaseModel):
    company_id: int
    entity_book_id: Optional[int] = None
    ledger_id: Optional[int] = None
    ledger_name: Optional[str] = None
    account_name: str
    bank_name: Optional[str] = None
    account_number: Optional[str] = None
    ifsc: Optional[str] = None
    branch_name: Optional[str] = None
    account_type: Optional[str] = None
    opening_balance: Optional[Decimal] = None
    is_active: bool = True
    notes: Optional[str] = None


class BRSMatchIn(BaseModel):
    statement_line_id: int
    voucher_id: Optional[int] = None
    voucher_ledger_line_id: Optional[int] = None
    amount: Decimal
    match_type: str = "manual"
    status: str = "Confirmed"
    notes: Optional[str] = None


class AdjustmentLineIn(BaseModel):
    ledger_name: str
    ledger_id: Optional[int] = None
    amount: Decimal
    is_debit: bool
    narration: Optional[str] = None
    cost_centre: Optional[str] = None


class ClosureAdjustmentIn(BaseModel):
    entry_date: date
    narration: Optional[str] = None
    financial_basis: str = "general_mis_fin"
    post_immediately: bool = True
    source_issue: Optional[str] = None
    lines: list[AdjustmentLineIn]


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _clean_text(value: Any, *, max_len: int | None = None) -> str | None:
    if value is None:
        return None
    text = str(value).strip()
    if not text:
        return None
    return text[:max_len] if max_len else text


def _slug(value: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", value.strip().lower()).strip("_")


def _quarter(month: int) -> int:
    return ((int(month) - 1) // 3) + 1


def _ensure_mutation_allowed(user: LocalAuthUser) -> None:
    if not role_allows_action(user, "edit"):
        raise HTTPException(status_code=403, detail="Viewer access cannot change Books Closure data")


def _company_or_404(db: Session, request: Request, user: LocalAuthUser, company_id: int) -> Company:
    workspace = resolve_user_workspace(db, user.id, request)
    company = db.query(Company).filter(Company.id == company_id).first()
    if not company:
        raise HTTPException(status_code=404, detail="Company not found")
    if company.workspace_id and company.workspace_id != workspace.id:
        raise HTTPException(status_code=403, detail="Company does not belong to selected license")
    return company


def _validate_book(db: Session, company_id: int, entity_book_id: int | None) -> None:
    if entity_book_id is None:
        return
    exists = (
        db.query(EntityBook.id)
        .filter(EntityBook.id == entity_book_id, EntityBook.entity_id == company_id)
        .first()
    )
    if not exists:
        raise HTTPException(status_code=400, detail="entity_book_id does not belong to selected entity")


def _period_query(db: Session, company_id: int, entity_book_id: int | None, year: int, month: int):
    q = db.query(BooksClosurePeriod).filter(
        BooksClosurePeriod.company_id == company_id,
        BooksClosurePeriod.period_year == year,
        BooksClosurePeriod.period_month == month,
    )
    if entity_book_id is None:
        q = q.filter(BooksClosurePeriod.entity_book_id.is_(None))
    else:
        q = q.filter(BooksClosurePeriod.entity_book_id == entity_book_id)
    return q


def _serialize_period(row: BooksClosurePeriod) -> dict[str, Any]:
    return {
        "id": row.id,
        "company_id": row.company_id,
        "entity_book_id": row.entity_book_id,
        "period_year": row.period_year,
        "period_month": row.period_month,
        "period_quarter": row.period_quarter,
        "status": row.status,
        "closed_by": row.closed_by,
        "closed_at": row.closed_at.isoformat() if row.closed_at else None,
        "reopened_by": row.reopened_by,
        "reopened_at": row.reopened_at.isoformat() if row.reopened_at else None,
        "notes": row.notes,
        "extra": row.extra or {},
        "created_by": row.created_by,
        "created_at": row.created_at.isoformat() if row.created_at else None,
        "updated_at": row.updated_at.isoformat() if row.updated_at else None,
    }


def _serialize_task(row: BooksClosureTask) -> dict[str, Any]:
    return {
        "id": row.id,
        "closure_period_id": row.closure_period_id,
        "company_id": row.company_id,
        "area_key": row.area_key,
        "item_key": row.item_key,
        "title": row.title,
        "status": row.status,
        "owner": row.owner,
        "due_date": row.due_date.isoformat() if row.due_date else None,
        "is_required": bool(row.is_required),
        "is_waived": bool(row.is_waived),
        "materiality_amount": float(row.materiality_amount) if row.materiality_amount is not None else None,
        "remarks": row.remarks,
        "source_module": row.source_module,
        "source_url": row.source_url,
        "extra": row.extra or {},
        "created_at": row.created_at.isoformat() if row.created_at else None,
        "updated_at": row.updated_at.isoformat() if row.updated_at else None,
    }


def _serialize_master(row: BooksClosureMaster) -> dict[str, Any]:
    return {
        "id": row.id,
        "company_id": row.company_id,
        "entity_book_id": row.entity_book_id,
        "master_type": row.master_type,
        "code": row.code,
        "name": row.name,
        "description": row.description,
        "config": row.config or {},
        "is_active": bool(row.is_active),
        "created_by": row.created_by,
        "created_at": row.created_at.isoformat() if row.created_at else None,
        "updated_at": row.updated_at.isoformat() if row.updated_at else None,
    }


def _serialize_bank_account(row: BooksClosureBankAccount) -> dict[str, Any]:
    return {
        "id": row.id,
        "company_id": row.company_id,
        "entity_book_id": row.entity_book_id,
        "ledger_id": row.ledger_id,
        "ledger_name": row.ledger_name,
        "account_name": row.account_name,
        "bank_name": row.bank_name,
        "account_number": row.account_number,
        "ifsc": row.ifsc,
        "branch_name": row.branch_name,
        "account_type": row.account_type,
        "opening_balance": float(row.opening_balance) if row.opening_balance is not None else None,
        "is_active": bool(row.is_active),
        "notes": row.notes,
        "created_by": row.created_by,
        "created_at": row.created_at.isoformat() if row.created_at else None,
        "updated_at": row.updated_at.isoformat() if row.updated_at else None,
    }


def _serialize_statement(row: BooksClosureBankStatement) -> dict[str, Any]:
    return {
        "id": row.id,
        "company_id": row.company_id,
        "entity_book_id": row.entity_book_id,
        "bank_account_id": row.bank_account_id,
        "closure_period_id": row.closure_period_id,
        "period_year": row.period_year,
        "period_month": row.period_month,
        "file_name": row.file_name,
        "file_type": row.file_type,
        "column_map": row.column_map or {},
        "status": row.status,
        "total_lines": int(row.total_lines or 0),
        "matched_lines": int(row.matched_lines or 0),
        "unmatched_lines": int(row.unmatched_lines or 0),
        "uploaded_by": row.uploaded_by,
        "created_at": row.created_at.isoformat() if row.created_at else None,
        "updated_at": row.updated_at.isoformat() if row.updated_at else None,
    }


def _serialize_statement_line(row: BooksClosureBankStatementLine) -> dict[str, Any]:
    return {
        "id": row.id,
        "statement_id": row.statement_id,
        "transaction_date": row.transaction_date.isoformat() if row.transaction_date else None,
        "value_date": row.value_date.isoformat() if row.value_date else None,
        "narration": row.narration,
        "reference": row.reference,
        "cheque_number": row.cheque_number,
        "debit": float(row.debit) if row.debit is not None else None,
        "credit": float(row.credit) if row.credit is not None else None,
        "amount": float(row.amount),
        "balance": float(row.balance) if row.balance is not None else None,
        "match_status": row.match_status,
        "matched_amount": float(row.matched_amount) if row.matched_amount is not None else None,
        "raw": row.raw or {},
    }


def _serialize_match(row: BooksClosureBRSMatch) -> dict[str, Any]:
    return {
        "id": row.id,
        "statement_id": row.statement_id,
        "statement_line_id": row.statement_line_id,
        "voucher_id": row.voucher_id,
        "voucher_ledger_line_id": row.voucher_ledger_line_id,
        "match_group_key": row.match_group_key,
        "match_type": row.match_type,
        "confidence": row.confidence,
        "amount": float(row.amount),
        "status": row.status,
        "notes": row.notes,
        "extra": row.extra or {},
        "created_by": row.created_by,
        "created_at": row.created_at.isoformat() if row.created_at else None,
    }


def _serialize_evidence(row: BooksClosureEvidence) -> dict[str, Any]:
    return {
        "id": row.id,
        "closure_period_id": row.closure_period_id,
        "task_id": row.task_id,
        "company_id": row.company_id,
        "title": row.title,
        "file_name": row.file_name,
        "file_type": row.file_type,
        "file_size": row.file_size,
        "notes": row.notes,
        "uploaded_by": row.uploaded_by,
        "created_at": row.created_at.isoformat() if row.created_at else None,
    }


def _seed_tasks(db: Session, period: BooksClosurePeriod) -> None:
    existing = {
        row[0]
        for row in db.query(BooksClosureTask.item_key)
        .filter(BooksClosureTask.closure_period_id == period.id)
        .all()
    }
    for item in DEFAULT_TASKS:
        key = f"{item['area']}__{_slug(item['title'])}"
        if key in existing:
            continue
        db.add(
            BooksClosureTask(
                closure_period_id=period.id,
                company_id=period.company_id,
                area_key=item["area"],
                item_key=key,
                title=item["title"],
                status=STATUS_NOT_STARTED,
                source_module=item["source"],
                is_required=True,
            )
        )


def _ensure_period(
    db: Session,
    *,
    company_id: int,
    entity_book_id: int | None,
    period_year: int,
    period_month: int,
    username: str | None,
) -> BooksClosurePeriod:
    period = _period_query(db, company_id, entity_book_id, period_year, period_month).first()
    if period:
        _seed_tasks(db, period)
        return period
    period = BooksClosurePeriod(
        company_id=company_id,
        entity_book_id=entity_book_id,
        period_year=period_year,
        period_month=period_month,
        period_quarter=_quarter(period_month),
        status=STATUS_NOT_STARTED,
        created_by=username,
    )
    db.add(period)
    db.flush()
    _seed_tasks(db, period)
    return period


def _month_date_range(period_year: int, period_month: int) -> tuple[date, date]:
    start = date(period_year, period_month, 1)
    if period_month == 12:
        next_month = date(period_year + 1, 1, 1)
    else:
        next_month = date(period_year, period_month + 1, 1)
    return start, next_month - timedelta(days=1)


def _previous_month_range(period_year: int, period_month: int) -> tuple[date, date]:
    if period_month == 1:
        return _month_date_range(period_year - 1, 12)
    return _month_date_range(period_year, period_month - 1)


def _apply_closure_voucher_scope(query, *, company_id: int, entity_book_id: int | None, start: date, end: date):
    query = query.filter(
        VoucherHeader.company_id == company_id,
        VoucherHeader.voucher_date >= start,
        VoucherHeader.voucher_date <= end,
        VoucherHeader.is_cancelled == False,  # noqa: E712
        VoucherHeader.is_optional == False,  # noqa: E712
    )
    if entity_book_id is not None:
        query = query.filter(VoucherHeader.entity_book_id == entity_book_id)
    return query


def _float_or_zero(value: Any) -> float:
    return float(value or 0)


def _blank_text(column):
    return or_(column.is_(None), func.trim(column) == "")


def _ledger_join_condition():
    return and_(
        LedgerMaster.company_id == VoucherHeader.company_id,
        func.lower(func.trim(LedgerMaster.name)) == func.lower(func.trim(VoucherLedgerLine.ledger_name)),
    )


def _pnl_group_filter():
    return or_(
        LedgerMaster.primary_group.in_(list(PNL_PRIMARY_GROUPS)),
        LedgerMaster.is_revenue == True,  # noqa: E712
        LedgerMaster.primary_group.ilike("%expense%"),
        LedgerMaster.primary_group.ilike("%income%"),
        LedgerMaster.primary_group.ilike("%sales%"),
        LedgerMaster.primary_group.ilike("%purchase%"),
    )


def _expense_group_filter():
    return or_(
        LedgerMaster.primary_group.in_(list(EXPENSE_PRIMARY_GROUPS)),
        LedgerMaster.primary_group.ilike("%expense%"),
    )


def _voucher_type_filter(*tokens: str):
    return or_(*[VoucherHeader.voucher_type.ilike(f"%{token}%") for token in tokens])


def _report_payload(
    *,
    key: str,
    title: str,
    description: str,
    period_year: int,
    period_month: int,
    columns: list[dict[str, str]],
    rows: list[dict[str, Any]],
    summary: dict[str, Any] | None = None,
    enabled: bool = True,
    note: str | None = None,
    page: int = 1,
    page_size: int = 200,
    total: int | None = None,
) -> dict[str, Any]:
    return {
        "key": key,
        "title": title,
        "description": description,
        "period": {"year": period_year, "month": period_month},
        "enabled": enabled,
        "note": note,
        "summary": summary or {},
        "columns": columns,
        "rows": rows,
        "page": page,
        "page_size": page_size,
        "total": len(rows) if total is None else total,
    }


def _slice_rows(rows: list[dict[str, Any]], page: int, page_size: int) -> list[dict[str, Any]]:
    start = (page - 1) * page_size
    return rows[start:start + page_size]


def _suspense_transactions_report(
    db: Session,
    *,
    company_id: int,
    entity_book_id: int | None,
    period_year: int,
    period_month: int,
    page: int,
    page_size: int,
) -> dict[str, Any]:
    start, end = _month_date_range(period_year, period_month)
    q = (
        db.query(
            VoucherHeader.id.label("voucher_id"),
            VoucherHeader.voucher_date,
            VoucherHeader.voucher_number,
            VoucherHeader.voucher_type,
            VoucherHeader.party_name,
            VoucherHeader.narration,
            VoucherLedgerLine.ledger_name,
            VoucherLedgerLine.amount,
            VoucherLedgerLine.is_debit,
        )
        .join(VoucherHeader, VoucherHeader.id == VoucherLedgerLine.voucher_id)
        .outerjoin(LedgerMaster, _ledger_join_condition())
        .filter(
            or_(
                VoucherLedgerLine.ledger_name.ilike("%suspense%"),
                LedgerMaster.name.ilike("%suspense%"),
                LedgerMaster.parent.ilike("%suspense%"),
            )
        )
    )
    q = _apply_closure_voucher_scope(q, company_id=company_id, entity_book_id=entity_book_id, start=start, end=end)
    total = q.count()
    rows = []
    debit_total = Decimal("0")
    credit_total = Decimal("0")
    for row in q.order_by(VoucherHeader.voucher_date.desc(), VoucherHeader.id.desc()).offset((page - 1) * page_size).limit(page_size).all():
        amount = Decimal(str(row.amount or 0))
        if row.is_debit:
            debit_total += amount
        else:
            credit_total += amount
        rows.append(
            {
                "date": row.voucher_date.isoformat() if row.voucher_date else None,
                "voucher": row.voucher_number,
                "type": row.voucher_type,
                "party": row.party_name,
                "ledger": row.ledger_name,
                "debit": float(amount) if row.is_debit else 0,
                "credit": 0 if row.is_debit else float(amount),
                "narration": (row.narration or "")[:160],
            }
        )
    return _report_payload(
        key="suspense_transactions",
        title="Suspense Transactions List",
        description="Voucher lines posted to suspense ledgers during the selected closure month.",
        period_year=period_year,
        period_month=period_month,
        summary={"transactions": total, "debit_total": float(debit_total), "credit_total": float(credit_total)},
        columns=[
            {"key": "date", "label": "Date"},
            {"key": "voucher", "label": "Voucher"},
            {"key": "type", "label": "Type"},
            {"key": "party", "label": "Party"},
            {"key": "ledger", "label": "Ledger"},
            {"key": "debit", "label": "Debit", "type": "amount"},
            {"key": "credit", "label": "Credit", "type": "amount"},
            {"key": "narration", "label": "Narration"},
        ],
        rows=rows,
        page=page,
        page_size=page_size,
        total=total,
    )


def _expense_variances_report(
    db: Session,
    *,
    company_id: int,
    entity_book_id: int | None,
    period_year: int,
    period_month: int,
    page: int,
    page_size: int,
) -> dict[str, Any]:
    start, end = _month_date_range(period_year, period_month)
    previous_start, previous_end = _previous_month_range(period_year, period_month)
    line_net = case((VoucherLedgerLine.is_debit == True, VoucherLedgerLine.amount), else_=-VoucherLedgerLine.amount)  # noqa: E712

    def expense_totals(from_date: date, to_date: date) -> dict[str, dict[str, Any]]:
        q = (
            db.query(
                VoucherLedgerLine.ledger_name.label("ledger"),
                LedgerMaster.primary_group.label("group"),
                func.sum(line_net).label("net"),
                func.count(VoucherLedgerLine.id).label("count"),
            )
            .join(VoucherHeader, VoucherHeader.id == VoucherLedgerLine.voucher_id)
            .outerjoin(LedgerMaster, _ledger_join_condition())
            .filter(_expense_group_filter())
        )
        q = _apply_closure_voucher_scope(q, company_id=company_id, entity_book_id=entity_book_id, start=from_date, end=to_date)
        return {
            str(row.ledger or "").strip(): {
                "ledger": row.ledger,
                "group": row.group,
                "amount": _float_or_zero(row.net),
                "count": int(row.count or 0),
            }
            for row in q.group_by(VoucherLedgerLine.ledger_name, LedgerMaster.primary_group).all()
            if str(row.ledger or "").strip()
        }

    current = expense_totals(start, end)
    previous = expense_totals(previous_start, previous_end)
    all_ledgers = sorted(set(current) | set(previous))
    rows = []
    current_total = 0.0
    previous_total = 0.0
    for ledger in all_ledgers:
        current_amount = float(current.get(ledger, {}).get("amount") or 0)
        previous_amount = float(previous.get(ledger, {}).get("amount") or 0)
        current_total += current_amount
        previous_total += previous_amount
        variance = current_amount - previous_amount
        if abs(variance) <= 0.01 and current_amount == 0 and previous_amount == 0:
            continue
        rows.append(
            {
                "ledger": ledger,
                "group": current.get(ledger, {}).get("group") or previous.get(ledger, {}).get("group") or "-",
                "current": current_amount,
                "previous": previous_amount,
                "variance": variance,
                "variance_pct": round((variance / abs(previous_amount)) * 100, 2) if previous_amount else None,
                "current_txns": int(current.get(ledger, {}).get("count") or 0),
            }
        )
    rows.sort(key=lambda item: abs(float(item["variance"] or 0)), reverse=True)
    return _report_payload(
        key="expense_variances",
        title="Expense Variances",
        description="P&L expense ledger movement compared with the immediately previous month.",
        period_year=period_year,
        period_month=period_month,
        summary={
            "current_total": round(current_total, 2),
            "previous_total": round(previous_total, 2),
            "variance": round(current_total - previous_total, 2),
            "variance_pct": round(((current_total - previous_total) / abs(previous_total)) * 100, 2) if previous_total else None,
        },
        columns=[
            {"key": "ledger", "label": "Ledger"},
            {"key": "group", "label": "Group"},
            {"key": "current", "label": "Current", "type": "amount"},
            {"key": "previous", "label": "Previous", "type": "amount"},
            {"key": "variance", "label": "Variance", "type": "amount"},
            {"key": "variance_pct", "label": "Variance %", "type": "percent"},
            {"key": "current_txns", "label": "Txns"},
        ],
        rows=_slice_rows(rows, page, page_size),
        page=page,
        page_size=page_size,
        total=len(rows),
    )


def _cost_centre_report(
    db: Session,
    *,
    company: Company,
    entity_book_id: int | None,
    period_year: int,
    period_month: int,
    page: int,
    page_size: int,
    mismatch: bool,
) -> dict[str, Any]:
    start, end = _month_date_range(period_year, period_month)
    q = (
        db.query(
            VoucherHeader.voucher_date,
            VoucherHeader.voucher_number,
            VoucherHeader.voucher_type,
            VoucherHeader.party_name,
            VoucherLedgerLine.ledger_name,
            LedgerMaster.primary_group.label("group"),
            VoucherLedgerLine.amount,
            VoucherLedgerLine.is_debit,
            VoucherLedgerLine.cost_centre,
            VoucherLedgerLine.cost_centre_status,
            VoucherLedgerLine.cost_centre_allocated_amount,
            VoucherLedgerLine.cost_centre_allocation_gap,
        )
        .join(VoucherHeader, VoucherHeader.id == VoucherLedgerLine.voucher_id)
        .outerjoin(LedgerMaster, _ledger_join_condition())
        .filter(_pnl_group_filter())
    )
    q = _apply_closure_voucher_scope(q, company_id=company.id, entity_book_id=entity_book_id, start=start, end=end)
    if mismatch:
        q = q.filter(
            or_(
                VoucherLedgerLine.cost_centre_status == "partial_allocation",
                func.abs(func.coalesce(VoucherLedgerLine.cost_centre_allocation_gap, 0)) > 1,
            )
        )
        key = "cost_centre_mismatch_pnl"
        title = "Cost Centre Amount Mismatch on P&L Transactions"
        description = "P&L transaction lines where cost-centre allocation does not match the ledger line amount."
    else:
        q = q.filter(
            or_(
                VoucherLedgerLine.cost_centre_status == "not_maintained",
                _blank_text(VoucherLedgerLine.cost_centre),
            )
        )
        key = "cost_centre_missing_pnl"
        title = "Cost Centre Missing on P&L Transactions"
        description = "P&L transaction lines where cost-centre allocation is missing."

    total = q.count()
    rows = []
    amount_total = 0.0
    gap_total = 0.0
    for row in q.order_by(VoucherHeader.voucher_date.desc(), VoucherHeader.id.desc()).offset((page - 1) * page_size).limit(page_size).all():
        amount = _float_or_zero(row.amount)
        allocated = _float_or_zero(row.cost_centre_allocated_amount)
        gap = _float_or_zero(row.cost_centre_allocation_gap)
        amount_total += amount
        gap_total += gap
        rows.append(
            {
                "date": row.voucher_date.isoformat() if row.voucher_date else None,
                "voucher": row.voucher_number,
                "type": row.voucher_type,
                "party": row.party_name,
                "ledger": row.ledger_name,
                "group": row.group,
                "amount": amount,
                "allocated": allocated,
                "gap": gap,
                "status": row.cost_centre_status or "unknown",
                "cost_centre": row.cost_centre,
            }
        )
    enabled = bool(company.enable_cost_centre_extraction)
    return _report_payload(
        key=key,
        title=title,
        description=description,
        period_year=period_year,
        period_month=period_month,
        enabled=enabled,
        note=None if enabled else "Cost-centre extraction is disabled for this entity; rows are shown only if historical data exists.",
        summary={"exceptions": total, "amount_total": round(amount_total, 2), "allocation_gap_total": round(gap_total, 2)},
        columns=[
            {"key": "date", "label": "Date"},
            {"key": "voucher", "label": "Voucher"},
            {"key": "type", "label": "Type"},
            {"key": "party", "label": "Party"},
            {"key": "ledger", "label": "Ledger"},
            {"key": "group", "label": "Group"},
            {"key": "amount", "label": "Amount", "type": "amount"},
            {"key": "allocated", "label": "Allocated", "type": "amount"},
            {"key": "gap", "label": "Gap", "type": "amount"},
            {"key": "status", "label": "Status"},
            {"key": "cost_centre", "label": "Cost Centre"},
        ],
        rows=rows,
        page=page,
        page_size=page_size,
        total=total,
    )


def _einvoice_report(
    db: Session,
    *,
    company: Company,
    entity_book_id: int | None,
    period_year: int,
    period_month: int,
    page: int,
    page_size: int,
) -> dict[str, Any]:
    start, end = _month_date_range(period_year, period_month)
    base = db.query(VoucherHeader).filter(_voucher_type_filter("sales", "debit note", "credit note"))
    base = _apply_closure_voucher_scope(base, company_id=company.id, entity_book_id=entity_book_id, start=start, end=end)
    total_applicable = base.count()
    q = base.filter(or_(_blank_text(VoucherHeader.irn), _blank_text(VoucherHeader.irn_ack_number)))
    total = q.count()
    rows = [
        {
            "date": row.voucher_date.isoformat() if row.voucher_date else None,
            "voucher": row.voucher_number,
            "type": row.voucher_type,
            "party": row.party_name,
            "gstin": row.party_gstin,
            "amount": _float_or_zero(row.amount),
            "irn": row.irn,
            "ack": row.irn_ack_number,
        }
        for row in q.order_by(VoucherHeader.voucher_date.desc(), VoucherHeader.id.desc()).offset((page - 1) * page_size).limit(page_size).all()
    ]
    enabled = bool(company.enable_einvoice)
    return _report_payload(
        key="einvoice_missing",
        title="E-Invoice Details Not Updated",
        description="Sales and note vouchers where IRN or acknowledgement details are missing.",
        period_year=period_year,
        period_month=period_month,
        enabled=enabled,
        note=None if enabled else "E-invoice tracking is disabled for this entity.",
        summary={"applicable_vouchers": total_applicable, "missing_details": total},
        columns=[
            {"key": "date", "label": "Date"},
            {"key": "voucher", "label": "Voucher"},
            {"key": "type", "label": "Type"},
            {"key": "party", "label": "Party"},
            {"key": "gstin", "label": "GSTIN"},
            {"key": "amount", "label": "Amount", "type": "amount"},
            {"key": "irn", "label": "IRN"},
            {"key": "ack", "label": "Ack No"},
        ],
        rows=rows,
        page=page,
        page_size=page_size,
        total=total,
    )


def _ewaybill_report(
    db: Session,
    *,
    company: Company,
    entity_book_id: int | None,
    period_year: int,
    period_month: int,
    page: int,
    page_size: int,
) -> dict[str, Any]:
    start, end = _month_date_range(period_year, period_month)
    base = db.query(VoucherHeader).filter(_voucher_type_filter("sales", "purchase", "delivery", "receipt note"))
    base = _apply_closure_voucher_scope(base, company_id=company.id, entity_book_id=entity_book_id, start=start, end=end)
    total_applicable = base.count()
    q = base.filter(_blank_text(VoucherHeader.eway_bill_number))
    total = q.count()
    rows = [
        {
            "date": row.voucher_date.isoformat() if row.voucher_date else None,
            "voucher": row.voucher_number,
            "type": row.voucher_type,
            "party": row.party_name,
            "amount": _float_or_zero(row.amount),
            "eway_bill": row.eway_bill_number,
            "vehicle": row.vehicle_number,
            "transporter": row.transporter_name,
        }
        for row in q.order_by(VoucherHeader.voucher_date.desc(), VoucherHeader.id.desc()).offset((page - 1) * page_size).limit(page_size).all()
    ]
    enabled = bool(company.enable_ewaybill)
    return _report_payload(
        key="ewaybill_missing",
        title="E-Way Bill Details Not Updated",
        description="Goods movement vouchers where e-way bill details are missing.",
        period_year=period_year,
        period_month=period_month,
        enabled=enabled,
        note=None if enabled else "E-way bill tracking is disabled for this entity.",
        summary={"applicable_vouchers": total_applicable, "missing_details": total},
        columns=[
            {"key": "date", "label": "Date"},
            {"key": "voucher", "label": "Voucher"},
            {"key": "type", "label": "Type"},
            {"key": "party", "label": "Party"},
            {"key": "amount", "label": "Amount", "type": "amount"},
            {"key": "eway_bill", "label": "E-Way Bill"},
            {"key": "vehicle", "label": "Vehicle"},
            {"key": "transporter", "label": "Transporter"},
        ],
        rows=rows,
        page=page,
        page_size=page_size,
        total=total,
    )


def _branch_balance_report(
    db: Session,
    *,
    company: Company,
    entity_book_id: int | None,
    period_year: int,
    period_month: int,
    page: int,
    page_size: int,
) -> dict[str, Any]:
    start, end = _month_date_range(period_year, period_month)
    line_net = case((VoucherLedgerLine.is_debit == True, VoucherLedgerLine.amount), else_=-VoucherLedgerLine.amount)  # noqa: E712
    assigned_net = case((VoucherHeader.branch_id.isnot(None), line_net), else_=0)
    unassigned_net = case((VoucherHeader.branch_id.is_(None), line_net), else_=0)
    branch_count = db.query(func.count(EntityBranch.id)).filter(
        EntityBranch.entity_id == company.id,
        EntityBranch.is_active == True,  # noqa: E712
    ).scalar() or 0
    q = (
        db.query(
            VoucherLedgerLine.ledger_name.label("ledger"),
            func.count(VoucherLedgerLine.id).label("line_count"),
            func.sum(line_net).label("entity_net"),
            func.sum(assigned_net).label("branch_net"),
            func.sum(unassigned_net).label("difference"),
            func.sum(case((VoucherHeader.branch_id.is_(None), 1), else_=0)).label("unassigned_lines"),
        )
        .join(VoucherHeader, VoucherHeader.id == VoucherLedgerLine.voucher_id)
    )
    q = _apply_closure_voucher_scope(q, company_id=company.id, entity_book_id=entity_book_id, start=start, end=end)
    rows = []
    for row in q.group_by(VoucherLedgerLine.ledger_name).all():
        difference = _float_or_zero(row.difference)
        if abs(difference) <= 0.01 and int(row.unassigned_lines or 0) == 0:
            continue
        rows.append(
            {
                "ledger": row.ledger,
                "entity_net": _float_or_zero(row.entity_net),
                "branch_net": _float_or_zero(row.branch_net),
                "difference": difference,
                "transactions": int(row.line_count or 0),
                "unassigned_transactions": int(row.unassigned_lines or 0),
            }
        )
    rows.sort(key=lambda item: abs(float(item["difference"] or 0)), reverse=True)
    return _report_payload(
        key="branch_balance_differences",
        title="Branch Balance Differences",
        description="Ledger movements not fully assigned to branches for the selected closure month.",
        period_year=period_year,
        period_month=period_month,
        enabled=bool(company.has_multiple_branches or branch_count),
        note=None if (company.has_multiple_branches or branch_count) else "No active branch master is configured for this entity.",
        summary={
            "branch_count": int(branch_count),
            "ledgers_with_difference": len(rows),
            "difference_total": round(sum(float(row["difference"] or 0) for row in rows), 2),
            "unassigned_transactions": sum(int(row["unassigned_transactions"] or 0) for row in rows),
        },
        columns=[
            {"key": "ledger", "label": "Ledger"},
            {"key": "entity_net", "label": "Entity Net", "type": "amount"},
            {"key": "branch_net", "label": "Branch Net", "type": "amount"},
            {"key": "difference", "label": "Difference", "type": "amount"},
            {"key": "transactions", "label": "Txns"},
            {"key": "unassigned_transactions", "label": "Unassigned Txns"},
        ],
        rows=_slice_rows(rows, page, page_size),
        page=page,
        page_size=page_size,
        total=len(rows),
    )


def _update_statement_counts(db: Session, statement_id: int) -> None:
    total = db.query(func.count(BooksClosureBankStatementLine.id)).filter(
        BooksClosureBankStatementLine.statement_id == statement_id
    ).scalar() or 0
    matched = db.query(func.count(BooksClosureBankStatementLine.id)).filter(
        BooksClosureBankStatementLine.statement_id == statement_id,
        BooksClosureBankStatementLine.match_status == "Matched",
    ).scalar() or 0
    statement = db.query(BooksClosureBankStatement).filter(BooksClosureBankStatement.id == statement_id).first()
    if statement:
        statement.total_lines = int(total)
        statement.matched_lines = int(matched)
        statement.unmatched_lines = max(int(total) - int(matched), 0)
        if int(total) == 0:
            statement.status = "Uploaded"
        elif int(total) == int(matched):
            statement.status = "Matched"
        elif int(matched) > 0:
            statement.status = "Partially Matched"
        else:
            statement.status = "Uploaded"


def _refresh_line_match_status(db: Session, line_id: int) -> None:
    line = db.query(BooksClosureBankStatementLine).filter(BooksClosureBankStatementLine.id == line_id).first()
    if not line:
        return
    confirmed_sum = db.query(func.coalesce(func.sum(BooksClosureBRSMatch.amount), 0)).filter(
        BooksClosureBRSMatch.statement_line_id == line_id,
        BooksClosureBRSMatch.status == "Confirmed",
    ).scalar() or Decimal("0")
    suggested_exists = db.query(BooksClosureBRSMatch.id).filter(
        BooksClosureBRSMatch.statement_line_id == line_id,
        BooksClosureBRSMatch.status == "Suggested",
    ).first()
    amount_abs = abs(Decimal(str(line.amount or 0)))
    confirmed_abs = abs(Decimal(str(confirmed_sum or 0)))
    if amount_abs and confirmed_abs >= amount_abs:
        line.match_status = "Matched"
        line.matched_amount = confirmed_abs
    elif suggested_exists:
        line.match_status = "Suggested"
        line.matched_amount = confirmed_abs if confirmed_abs else None
    else:
        line.match_status = "Unmatched"
        line.matched_amount = confirmed_abs if confirmed_abs else None
    _update_statement_counts(db, line.statement_id)


def _decimal(value: Any) -> Decimal | None:
    if value is None:
        return None
    if isinstance(value, Decimal):
        return value
    if isinstance(value, (int, float)):
        return Decimal(str(value))
    text = str(value).strip()
    if not text:
        return None
    neg = text.startswith("(") and text.endswith(")")
    cleaned = re.sub(r"[^0-9.\-]", "", text)
    if cleaned in {"", "-", ".", "-."}:
        return None
    try:
        result = Decimal(cleaned)
    except InvalidOperation:
        return None
    return -result if neg and result > 0 else result


def _parse_date(value: Any) -> date | None:
    if value is None:
        return None
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    text = str(value).strip()
    if not text:
        return None
    for fmt in ("%Y-%m-%d", "%d-%m-%Y", "%d/%m/%Y", "%m/%d/%Y", "%d.%m.%Y", "%d-%b-%Y", "%d %b %Y"):
        try:
            return datetime.strptime(text, fmt).date()
        except ValueError:
            pass
    try:
        from dateutil import parser as date_parser  # type: ignore

        return date_parser.parse(text, dayfirst=True).date()
    except Exception:
        return None


def _norm_header(value: Any) -> str:
    return re.sub(r"[^a-z0-9]+", "", str(value or "").strip().lower())


def _find_column(headers: Iterable[str], candidates: Iterable[str]) -> str | None:
    normalized = {_norm_header(header): header for header in headers}
    for candidate in candidates:
        key = _norm_header(candidate)
        if key in normalized:
            return normalized[key]
    for header in headers:
        key = _norm_header(header)
        if any(_norm_header(candidate) in key for candidate in candidates):
            return header
    return None


def _read_csv_rows(content: bytes) -> list[dict[str, Any]]:
    for encoding in ("utf-8-sig", "utf-8", "latin-1"):
        try:
            text = content.decode(encoding)
            break
        except UnicodeDecodeError:
            continue
    else:
        raise HTTPException(status_code=400, detail="Unable to read CSV encoding")
    reader = csv.DictReader(io.StringIO(text))
    return [dict(row) for row in reader]


def _read_xlsx_rows(content: bytes) -> list[dict[str, Any]]:
    try:
        from openpyxl import load_workbook
    except ImportError as exc:
        raise HTTPException(status_code=500, detail="Excel parsing dependency is not installed") from exc
    workbook = load_workbook(io.BytesIO(content), read_only=True, data_only=True)
    sheet = workbook.active
    rows = list(sheet.iter_rows(values_only=True))
    header_row_index = None
    for idx, row in enumerate(rows[:10]):
        filled = [cell for cell in row if str(cell or "").strip()]
        if len(filled) >= 2:
            header_row_index = idx
            break
    if header_row_index is None:
        return []
    headers = [str(cell or "").strip() or f"column_{idx + 1}" for idx, cell in enumerate(rows[header_row_index])]
    result: list[dict[str, Any]] = []
    for row in rows[header_row_index + 1 :]:
        if not any(str(cell or "").strip() for cell in row):
            continue
        result.append({headers[idx]: cell for idx, cell in enumerate(row) if idx < len(headers)})
    return result


def _parse_statement_rows(raw_rows: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], dict[str, str | None]]:
    if not raw_rows:
        return [], {}
    headers = list(raw_rows[0].keys())
    column_map = {
        "transaction_date": _find_column(headers, ["transaction date", "txn date", "date", "posting date"]),
        "value_date": _find_column(headers, ["value date", "valuedate"]),
        "narration": _find_column(headers, ["narration", "description", "particulars", "transaction remarks", "remarks"]),
        "reference": _find_column(headers, ["reference", "ref no", "utr", "transaction id", "instrument id"]),
        "cheque_number": _find_column(headers, ["cheque", "chq no", "cheque no", "instrument no"]),
        "debit": _find_column(headers, ["debit", "withdrawal", "withdrawals", "dr amount"]),
        "credit": _find_column(headers, ["credit", "deposit", "deposits", "cr amount"]),
        "amount": _find_column(headers, ["amount", "transaction amount"]),
        "balance": _find_column(headers, ["balance", "closing balance", "running balance"]),
    }
    rows: list[dict[str, Any]] = []
    for raw in raw_rows:
        tx_date = _parse_date(raw.get(column_map["transaction_date"] or ""))
        if not tx_date:
            continue
        debit = _decimal(raw.get(column_map["debit"] or "")) if column_map.get("debit") else None
        credit = _decimal(raw.get(column_map["credit"] or "")) if column_map.get("credit") else None
        amount = _decimal(raw.get(column_map["amount"] or "")) if column_map.get("amount") else None
        if amount is None:
            if credit is not None and credit != 0:
                amount = abs(credit)
            elif debit is not None and debit != 0:
                amount = -abs(debit)
        if amount is None or amount == 0:
            continue
        narration = _clean_text(raw.get(column_map["narration"] or ""), max_len=2000)
        reference = _clean_text(raw.get(column_map["reference"] or ""), max_len=255)
        cheque_number = _clean_text(raw.get(column_map["cheque_number"] or ""), max_len=120)
        rows.append(
            {
                "transaction_date": tx_date,
                "value_date": _parse_date(raw.get(column_map["value_date"] or "")) if column_map.get("value_date") else None,
                "narration": narration,
                "reference": reference,
                "cheque_number": cheque_number,
                "debit": abs(debit) if debit is not None else (abs(amount) if amount < 0 else None),
                "credit": abs(credit) if credit is not None else (abs(amount) if amount > 0 else None),
                "amount": amount,
                "balance": _decimal(raw.get(column_map["balance"] or "")) if column_map.get("balance") else None,
                "raw": {str(key): str(value) if value is not None else None for key, value in raw.items()},
            }
        )
    return rows, column_map


def _voucher_query_for_line(
    db: Session,
    statement: BooksClosureBankStatement,
    bank_account: BooksClosureBankAccount,
    statement_line: BooksClosureBankStatementLine,
    date_tolerance_days: int,
):
    tx_date = statement_line.transaction_date
    start = tx_date - timedelta(days=max(date_tolerance_days, 0))
    end = tx_date + timedelta(days=max(date_tolerance_days, 0))
    amount_abs = abs(Decimal(str(statement_line.amount)))
    q = (
        db.query(VoucherHeader, VoucherLedgerLine)
        .join(VoucherLedgerLine, VoucherLedgerLine.voucher_id == VoucherHeader.id)
        .filter(
            VoucherHeader.company_id == statement.company_id,
            VoucherHeader.is_cancelled == False,  # noqa: E712
            VoucherHeader.voucher_date >= start,
            VoucherHeader.voucher_date <= end,
            func.abs(VoucherLedgerLine.amount) == amount_abs,
        )
    )
    if statement.entity_book_id:
        q = q.filter(VoucherHeader.entity_book_id == statement.entity_book_id)
    if bank_account.ledger_name:
        q = q.filter(func.lower(VoucherLedgerLine.ledger_name) == bank_account.ledger_name.lower())
    return q.order_by(VoucherHeader.voucher_date.asc(), VoucherHeader.id.asc()).limit(25)


def _text_contains_reference(text: str, *refs: str | None) -> bool:
    haystack = text.lower()
    return any(ref and len(ref.strip()) >= 4 and ref.strip().lower() in haystack for ref in refs)


def _candidate_payload(
    header: VoucherHeader,
    line: VoucherLedgerLine,
    statement_line: BooksClosureBankStatementLine,
) -> dict[str, Any]:
    bank_json = str(line.bank_allocation or "")
    voucher_text = " ".join(
        [
            str(header.voucher_number or ""),
            str(header.reference_number or ""),
            str(header.narration or ""),
            str(header.party_name or ""),
            bank_json,
        ]
    )
    confidence = 70
    if header.voucher_date == statement_line.transaction_date:
        confidence += 10
    if _text_contains_reference(voucher_text, statement_line.reference, statement_line.cheque_number):
        confidence += 15
    if statement_line.narration and _text_contains_reference(statement_line.narration, header.voucher_number, header.reference_number):
        confidence += 5
    confidence = min(confidence, 98)
    return {
        "voucher_id": header.id,
        "voucher_ledger_line_id": line.id,
        "voucher_date": header.voucher_date.isoformat() if header.voucher_date else None,
        "voucher_number": header.voucher_number,
        "voucher_type": header.voucher_type,
        "party_name": header.party_name,
        "ledger_name": line.ledger_name,
        "amount": float(line.amount),
        "is_debit": bool(line.is_debit),
        "narration": header.narration,
        "confidence": confidence,
    }


@router.get("/master-types")
def list_master_types():
    return MASTER_TYPES


@router.post("/periods/ensure")
def ensure_period(
    payload: ClosurePeriodEnsureIn,
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    _ensure_mutation_allowed(current_user)
    _company_or_404(db, request, current_user, payload.company_id)
    _validate_book(db, payload.company_id, payload.entity_book_id)
    period = _ensure_period(
        db,
        company_id=payload.company_id,
        entity_book_id=payload.entity_book_id,
        period_year=payload.period_year,
        period_month=payload.period_month,
        username=current_user.username,
    )
    db.commit()
    db.refresh(period)
    return _serialize_period(period)


@router.get("/periods")
def list_periods(
    request: Request,
    company_id: int = Query(...),
    entity_book_id: Optional[int] = Query(None),
    period_year: Optional[int] = Query(None),
    period_quarter: Optional[int] = Query(None, ge=1, le=4),
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    _company_or_404(db, request, current_user, company_id)
    _validate_book(db, company_id, entity_book_id)
    q = db.query(BooksClosurePeriod).filter(BooksClosurePeriod.company_id == company_id)
    if entity_book_id is None:
        q = q.filter(BooksClosurePeriod.entity_book_id.is_(None))
    else:
        q = q.filter(BooksClosurePeriod.entity_book_id == entity_book_id)
    if period_year:
        q = q.filter(BooksClosurePeriod.period_year == period_year)
    if period_quarter:
        q = q.filter(BooksClosurePeriod.period_quarter == period_quarter)
    rows = q.order_by(BooksClosurePeriod.period_year.desc(), BooksClosurePeriod.period_month.desc()).all()
    return [_serialize_period(row) for row in rows]


@router.get("/summary")
def get_summary(
    request: Request,
    company_id: int = Query(...),
    entity_book_id: Optional[int] = Query(None),
    period_year: int = Query(..., ge=2000, le=2100),
    period_month: int = Query(..., ge=1, le=12),
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    _company_or_404(db, request, current_user, company_id)
    _validate_book(db, company_id, entity_book_id)
    period = _period_query(db, company_id, entity_book_id, period_year, period_month).first()
    if period:
        _seed_tasks(db, period)
        db.commit()
    tasks = []
    counts: dict[str, int] = {}
    area_counts: dict[str, dict[str, int]] = {}
    if period:
        task_rows = (
            db.query(BooksClosureTask)
            .filter(BooksClosureTask.closure_period_id == period.id)
            .order_by(BooksClosureTask.area_key.asc(), BooksClosureTask.id.asc())
            .all()
        )
        tasks = [_serialize_task(row) for row in task_rows]
        for row in task_rows:
            counts[row.status] = counts.get(row.status, 0) + 1
            bucket = area_counts.setdefault(row.area_key, {"total": 0, "closed": 0, "exceptions": 0})
            bucket["total"] += 1
            if row.status in {STATUS_CLOSED, STATUS_REVIEWED} or row.is_waived:
                bucket["closed"] += 1
            if row.status == STATUS_EXCEPTION:
                bucket["exceptions"] += 1
    bank_accounts = db.query(func.count(BooksClosureBankAccount.id)).filter(
        BooksClosureBankAccount.company_id == company_id,
        BooksClosureBankAccount.is_active == True,  # noqa: E712
    ).scalar() or 0
    statements = db.query(func.count(BooksClosureBankStatement.id)).filter(
        BooksClosureBankStatement.company_id == company_id,
        BooksClosureBankStatement.period_year == period_year,
        BooksClosureBankStatement.period_month == period_month,
    ).scalar() or 0
    unmatched = db.query(func.count(BooksClosureBankStatementLine.id)).join(
        BooksClosureBankStatement,
        BooksClosureBankStatement.id == BooksClosureBankStatementLine.statement_id,
    ).filter(
        BooksClosureBankStatement.company_id == company_id,
        BooksClosureBankStatement.period_year == period_year,
        BooksClosureBankStatement.period_month == period_month,
        BooksClosureBankStatementLine.match_status != "Matched",
    ).scalar() or 0
    return {
        "period": _serialize_period(period) if period else None,
        "tasks": tasks,
        "status_counts": counts,
        "area_counts": area_counts,
        "metrics": {
            "bank_accounts": int(bank_accounts),
            "bank_statements": int(statements),
            "unmatched_bank_lines": int(unmatched),
            "total_tasks": len(tasks),
            "closed_tasks": sum(1 for task in tasks if task["status"] in {STATUS_CLOSED, STATUS_REVIEWED} or task["is_waived"]),
        },
    }


@router.get("/reports/{report_key}")
def closure_report(
    report_key: str,
    request: Request,
    company_id: int = Query(...),
    entity_book_id: Optional[int] = Query(None),
    period_year: int = Query(..., ge=2000, le=2100),
    period_month: int = Query(..., ge=1, le=12),
    page: int = Query(1, ge=1),
    page_size: int = Query(200, ge=1, le=500),
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    company = _company_or_404(db, request, current_user, company_id)
    _validate_book(db, company_id, entity_book_id)
    if report_key == "suspense_transactions":
        return _suspense_transactions_report(
            db,
            company_id=company_id,
            entity_book_id=entity_book_id,
            period_year=period_year,
            period_month=period_month,
            page=page,
            page_size=page_size,
        )
    if report_key == "expense_variances":
        return _expense_variances_report(
            db,
            company_id=company_id,
            entity_book_id=entity_book_id,
            period_year=period_year,
            period_month=period_month,
            page=page,
            page_size=page_size,
        )
    if report_key == "cost_centre_missing_pnl":
        return _cost_centre_report(
            db,
            company=company,
            entity_book_id=entity_book_id,
            period_year=period_year,
            period_month=period_month,
            page=page,
            page_size=page_size,
            mismatch=False,
        )
    if report_key == "cost_centre_mismatch_pnl":
        return _cost_centre_report(
            db,
            company=company,
            entity_book_id=entity_book_id,
            period_year=period_year,
            period_month=period_month,
            page=page,
            page_size=page_size,
            mismatch=True,
        )
    if report_key == "einvoice_missing":
        return _einvoice_report(
            db,
            company=company,
            entity_book_id=entity_book_id,
            period_year=period_year,
            period_month=period_month,
            page=page,
            page_size=page_size,
        )
    if report_key == "ewaybill_missing":
        return _ewaybill_report(
            db,
            company=company,
            entity_book_id=entity_book_id,
            period_year=period_year,
            period_month=period_month,
            page=page,
            page_size=page_size,
        )
    if report_key == "branch_balance_differences":
        return _branch_balance_report(
            db,
            company=company,
            entity_book_id=entity_book_id,
            period_year=period_year,
            period_month=period_month,
            page=page,
            page_size=page_size,
        )
    raise HTTPException(status_code=404, detail="Books Closure report not found")


@router.patch("/periods/{period_id}")
def update_period(
    period_id: int,
    payload: ClosurePeriodUpdateIn,
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    _ensure_mutation_allowed(current_user)
    period = db.query(BooksClosurePeriod).filter(BooksClosurePeriod.id == period_id).first()
    if not period:
        raise HTTPException(status_code=404, detail="Closure period not found")
    _company_or_404(db, request, current_user, period.company_id)
    if payload.status is not None:
        if payload.status not in PERIOD_STATUSES:
            raise HTTPException(status_code=400, detail="Invalid period status")
        if payload.status == STATUS_REOPENED and period.status == STATUS_CLOSED:
            period.reopened_by = current_user.username
            period.reopened_at = _now()
        period.status = payload.status
    if payload.notes is not None:
        period.notes = _clean_text(payload.notes)
    db.commit()
    db.refresh(period)
    return _serialize_period(period)


@router.post("/periods/{period_id}/close")
def close_period(
    period_id: int,
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    _ensure_mutation_allowed(current_user)
    period = db.query(BooksClosurePeriod).filter(BooksClosurePeriod.id == period_id).first()
    if not period:
        raise HTTPException(status_code=404, detail="Closure period not found")
    _company_or_404(db, request, current_user, period.company_id)
    open_tasks = (
        db.query(BooksClosureTask)
        .filter(
            BooksClosureTask.closure_period_id == period.id,
            BooksClosureTask.is_required == True,  # noqa: E712
            BooksClosureTask.is_waived == False,  # noqa: E712
            ~BooksClosureTask.status.in_([STATUS_CLOSED, STATUS_REVIEWED]),
        )
        .order_by(BooksClosureTask.area_key.asc(), BooksClosureTask.title.asc())
        .limit(20)
        .all()
    )
    if open_tasks:
        raise HTTPException(
            status_code=409,
            detail={
                "message": "Cannot close month while required tasks are open.",
                "open_tasks": [_serialize_task(row) for row in open_tasks],
            },
        )
    period.status = STATUS_CLOSED
    period.closed_by = current_user.username
    period.closed_at = _now()
    db.commit()
    db.refresh(period)
    return _serialize_period(period)


@router.post("/quarters/close")
def close_quarter(
    request: Request,
    company_id: int = Query(...),
    entity_book_id: Optional[int] = Query(None),
    period_year: int = Query(..., ge=2000, le=2100),
    period_quarter: int = Query(..., ge=1, le=4),
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    _ensure_mutation_allowed(current_user)
    _company_or_404(db, request, current_user, company_id)
    _validate_book(db, company_id, entity_book_id)
    months = [((period_quarter - 1) * 3) + offset for offset in (1, 2, 3)]
    rows = []
    missing = []
    open_months = []
    for month in months:
        period = _period_query(db, company_id, entity_book_id, period_year, month).first()
        if not period:
            missing.append(month)
        elif period.status != STATUS_CLOSED:
            open_months.append(month)
        else:
            rows.append(period)
    if missing or open_months:
        raise HTTPException(
            status_code=409,
            detail={
                "message": "Quarter can close only after all three months are closed.",
                "missing_months": missing,
                "open_months": open_months,
            },
        )
    return {
        "detail": f"Q{period_quarter} {period_year} is ready as closed.",
        "period_year": period_year,
        "period_quarter": period_quarter,
        "months": [_serialize_period(row) for row in rows],
    }


@router.get("/periods/{period_id}/tasks")
def list_tasks(
    period_id: int,
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    period = db.query(BooksClosurePeriod).filter(BooksClosurePeriod.id == period_id).first()
    if not period:
        raise HTTPException(status_code=404, detail="Closure period not found")
    _company_or_404(db, request, current_user, period.company_id)
    _seed_tasks(db, period)
    db.commit()
    rows = (
        db.query(BooksClosureTask)
        .filter(BooksClosureTask.closure_period_id == period_id)
        .order_by(BooksClosureTask.area_key.asc(), BooksClosureTask.id.asc())
        .all()
    )
    return [_serialize_task(row) for row in rows]


@router.patch("/tasks/{task_id}")
def update_task(
    task_id: int,
    payload: ClosureTaskUpdateIn,
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    _ensure_mutation_allowed(current_user)
    row = db.query(BooksClosureTask).filter(BooksClosureTask.id == task_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Closure task not found")
    _company_or_404(db, request, current_user, row.company_id)
    data = payload.model_dump(exclude_unset=True)
    if "status" in data:
        status_value = data["status"]
        if status_value not in TASK_STATUSES:
            raise HTTPException(status_code=400, detail="Invalid task status")
        row.status = status_value
    for field in ("owner", "due_date", "is_required", "materiality_amount", "remarks", "source_url", "extra"):
        if field in data:
            setattr(row, field, data[field])
    if "is_waived" in data:
        next_value = bool(data["is_waived"])
        if next_value and not row.is_waived:
            row.waived_by = current_user.username
            row.waived_at = _now()
        if not next_value:
            row.waived_by = None
            row.waived_at = None
        row.is_waived = next_value
    period = db.query(BooksClosurePeriod).filter(BooksClosurePeriod.id == row.closure_period_id).first()
    if period and period.status == STATUS_NOT_STARTED:
        period.status = STATUS_IN_PROGRESS
    db.commit()
    db.refresh(row)
    return _serialize_task(row)


@router.get("/masters")
def list_masters(
    request: Request,
    company_id: int = Query(...),
    entity_book_id: Optional[int] = Query(None),
    master_type: Optional[str] = Query(None),
    include_inactive: bool = Query(False),
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    _company_or_404(db, request, current_user, company_id)
    _validate_book(db, company_id, entity_book_id)
    q = db.query(BooksClosureMaster).filter(BooksClosureMaster.company_id == company_id)
    if entity_book_id is not None:
        q = q.filter(or_(BooksClosureMaster.entity_book_id == entity_book_id, BooksClosureMaster.entity_book_id.is_(None)))
    if master_type:
        q = q.filter(BooksClosureMaster.master_type == master_type)
    if not include_inactive:
        q = q.filter(BooksClosureMaster.is_active == True)  # noqa: E712
    rows = q.order_by(BooksClosureMaster.master_type.asc(), BooksClosureMaster.name.asc()).all()
    return [_serialize_master(row) for row in rows]


@router.post("/masters")
def create_master(
    payload: ClosureMasterIn,
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    _ensure_mutation_allowed(current_user)
    _company_or_404(db, request, current_user, payload.company_id)
    _validate_book(db, payload.company_id, payload.entity_book_id)
    if payload.master_type not in {item["key"] for item in MASTER_TYPES}:
        raise HTTPException(status_code=400, detail="Invalid master type")
    name = _clean_text(payload.name, max_len=255)
    if not name:
        raise HTTPException(status_code=400, detail="Name is required")
    row = BooksClosureMaster(
        company_id=payload.company_id,
        entity_book_id=payload.entity_book_id,
        master_type=payload.master_type,
        code=_clean_text(payload.code, max_len=120),
        name=name,
        description=_clean_text(payload.description),
        config=payload.config or {},
        is_active=payload.is_active,
        created_by=current_user.username,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return _serialize_master(row)


@router.put("/masters/{master_id}")
def update_master(
    master_id: int,
    payload: ClosureMasterIn,
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    _ensure_mutation_allowed(current_user)
    row = db.query(BooksClosureMaster).filter(BooksClosureMaster.id == master_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Master row not found")
    _company_or_404(db, request, current_user, row.company_id)
    if payload.company_id != row.company_id:
        raise HTTPException(status_code=400, detail="company_id cannot be changed for a master row")
    _validate_book(db, payload.company_id, payload.entity_book_id)
    if payload.master_type not in {item["key"] for item in MASTER_TYPES}:
        raise HTTPException(status_code=400, detail="Invalid master type")
    row.entity_book_id = payload.entity_book_id
    row.master_type = payload.master_type
    row.code = _clean_text(payload.code, max_len=120)
    row.name = _clean_text(payload.name, max_len=255) or row.name
    row.description = _clean_text(payload.description)
    row.config = payload.config or {}
    row.is_active = payload.is_active
    db.commit()
    db.refresh(row)
    return _serialize_master(row)


@router.delete("/masters/{master_id}")
def delete_master(
    master_id: int,
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    _ensure_mutation_allowed(current_user)
    row = db.query(BooksClosureMaster).filter(BooksClosureMaster.id == master_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Master row not found")
    _company_or_404(db, request, current_user, row.company_id)
    row.is_active = False
    db.commit()
    return {"detail": "Master row deactivated"}


@router.get("/ledger-options")
def ledger_options(
    request: Request,
    company_id: int = Query(...),
    search: Optional[str] = Query(None),
    bank_only: bool = Query(True),
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    _company_or_404(db, request, current_user, company_id)
    q = db.query(LedgerMaster).filter(LedgerMaster.company_id == company_id)
    if search:
        q = q.filter(LedgerMaster.name.ilike(f"%{search.strip()}%"))
    if bank_only:
        q = q.filter(
            or_(
                LedgerMaster.name.ilike("%bank%"),
                LedgerMaster.parent.ilike("%bank%"),
                LedgerMaster.primary_group.ilike("%bank%"),
                LedgerMaster.name.ilike("%cash%"),
                LedgerMaster.parent.ilike("%cash%"),
                LedgerMaster.primary_group.ilike("%cash%"),
            )
        )
    rows = q.order_by(LedgerMaster.name.asc()).limit(50).all()
    return [
        {
            "id": row.id,
            "name": row.name,
            "parent": row.parent,
            "primary_group": row.primary_group,
            "closing_balance": float(row.closing_balance or 0),
        }
        for row in rows
    ]


@router.get("/bank-accounts")
def list_bank_accounts(
    request: Request,
    company_id: int = Query(...),
    entity_book_id: Optional[int] = Query(None),
    include_inactive: bool = Query(False),
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    _company_or_404(db, request, current_user, company_id)
    _validate_book(db, company_id, entity_book_id)
    q = db.query(BooksClosureBankAccount).filter(BooksClosureBankAccount.company_id == company_id)
    if entity_book_id is not None:
        q = q.filter(or_(BooksClosureBankAccount.entity_book_id == entity_book_id, BooksClosureBankAccount.entity_book_id.is_(None)))
    if not include_inactive:
        q = q.filter(BooksClosureBankAccount.is_active == True)  # noqa: E712
    return [_serialize_bank_account(row) for row in q.order_by(BooksClosureBankAccount.account_name.asc()).all()]


@router.post("/bank-accounts")
def create_bank_account(
    payload: BankAccountIn,
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    _ensure_mutation_allowed(current_user)
    _company_or_404(db, request, current_user, payload.company_id)
    _validate_book(db, payload.company_id, payload.entity_book_id)
    ledger_name = _clean_text(payload.ledger_name, max_len=500)
    if payload.ledger_id:
        ledger = db.query(LedgerMaster).filter(LedgerMaster.id == payload.ledger_id, LedgerMaster.company_id == payload.company_id).first()
        if not ledger:
            raise HTTPException(status_code=400, detail="ledger_id does not belong to selected entity")
        ledger_name = ledger.name
    row = BooksClosureBankAccount(
        company_id=payload.company_id,
        entity_book_id=payload.entity_book_id,
        ledger_id=payload.ledger_id,
        ledger_name=ledger_name,
        account_name=_clean_text(payload.account_name, max_len=255) or "Bank Account",
        bank_name=_clean_text(payload.bank_name, max_len=255),
        account_number=_clean_text(payload.account_number, max_len=80),
        ifsc=_clean_text(payload.ifsc, max_len=40),
        branch_name=_clean_text(payload.branch_name, max_len=255),
        account_type=_clean_text(payload.account_type, max_len=80),
        opening_balance=payload.opening_balance,
        is_active=payload.is_active,
        notes=_clean_text(payload.notes),
        created_by=current_user.username,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return _serialize_bank_account(row)


@router.put("/bank-accounts/{account_id}")
def update_bank_account(
    account_id: int,
    payload: BankAccountIn,
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    _ensure_mutation_allowed(current_user)
    row = db.query(BooksClosureBankAccount).filter(BooksClosureBankAccount.id == account_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Bank account not found")
    _company_or_404(db, request, current_user, row.company_id)
    if payload.company_id != row.company_id:
        raise HTTPException(status_code=400, detail="company_id cannot be changed for a bank account")
    _validate_book(db, payload.company_id, payload.entity_book_id)
    ledger_name = _clean_text(payload.ledger_name, max_len=500)
    if payload.ledger_id:
        ledger = db.query(LedgerMaster).filter(LedgerMaster.id == payload.ledger_id, LedgerMaster.company_id == payload.company_id).first()
        if not ledger:
            raise HTTPException(status_code=400, detail="ledger_id does not belong to selected entity")
        ledger_name = ledger.name
    row.entity_book_id = payload.entity_book_id
    row.ledger_id = payload.ledger_id
    row.ledger_name = ledger_name
    row.account_name = _clean_text(payload.account_name, max_len=255) or row.account_name
    row.bank_name = _clean_text(payload.bank_name, max_len=255)
    row.account_number = _clean_text(payload.account_number, max_len=80)
    row.ifsc = _clean_text(payload.ifsc, max_len=40)
    row.branch_name = _clean_text(payload.branch_name, max_len=255)
    row.account_type = _clean_text(payload.account_type, max_len=80)
    row.opening_balance = payload.opening_balance
    row.is_active = payload.is_active
    row.notes = _clean_text(payload.notes)
    db.commit()
    db.refresh(row)
    return _serialize_bank_account(row)


@router.post("/bank-statements/upload")
async def upload_bank_statement(
    request: Request,
    company_id: int = Form(...),
    bank_account_id: int = Form(...),
    entity_book_id: Optional[int] = Form(None),
    period_year: int = Form(...),
    period_month: int = Form(...),
    date_tolerance_days: int = Form(3),
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    _ensure_mutation_allowed(current_user)
    _company_or_404(db, request, current_user, company_id)
    _validate_book(db, company_id, entity_book_id)
    account = (
        db.query(BooksClosureBankAccount)
        .filter(BooksClosureBankAccount.id == bank_account_id, BooksClosureBankAccount.company_id == company_id)
        .first()
    )
    if not account:
        raise HTTPException(status_code=404, detail="Bank account not found")
    safe_name = os.path.basename(file.filename or "bank_statement")
    ext = safe_name.rsplit(".", 1)[-1].lower() if "." in safe_name else ""
    content = await file.read()
    if ext == "csv":
        raw_rows = _read_csv_rows(content)
    elif ext in {"xlsx", "xlsm"}:
        raw_rows = _read_xlsx_rows(content)
    else:
        raise HTTPException(status_code=400, detail="Only CSV and XLSX bank statements are supported now")
    parsed_rows, column_map = _parse_statement_rows(raw_rows)
    if not parsed_rows:
        raise HTTPException(status_code=400, detail="No usable bank statement rows found")
    period = _ensure_period(
        db,
        company_id=company_id,
        entity_book_id=entity_book_id,
        period_year=period_year,
        period_month=period_month,
        username=current_user.username,
    )
    statement = BooksClosureBankStatement(
        company_id=company_id,
        entity_book_id=entity_book_id,
        bank_account_id=bank_account_id,
        closure_period_id=period.id,
        period_year=period_year,
        period_month=period_month,
        file_name=safe_name,
        file_type=ext,
        column_map=column_map,
        status="Uploaded",
        total_lines=len(parsed_rows),
        unmatched_lines=len(parsed_rows),
        uploaded_by=current_user.username,
    )
    db.add(statement)
    db.flush()
    for item in parsed_rows:
        db.add(
            BooksClosureBankStatementLine(
                statement_id=statement.id,
                company_id=company_id,
                transaction_date=item["transaction_date"],
                value_date=item["value_date"],
                narration=item["narration"],
                reference=item["reference"],
                cheque_number=item["cheque_number"],
                debit=item["debit"],
                credit=item["credit"],
                amount=item["amount"],
                balance=item["balance"],
                raw=item["raw"],
            )
        )
    db.flush()
    suggestions = _auto_match_statement(db, statement, account, max(date_tolerance_days, 0))
    _update_statement_counts(db, statement.id)
    db.commit()
    db.refresh(statement)
    return {"statement": _serialize_statement(statement), "suggestions_created": suggestions}


def _auto_match_statement(
    db: Session,
    statement: BooksClosureBankStatement,
    bank_account: BooksClosureBankAccount,
    date_tolerance_days: int,
) -> int:
    db.query(BooksClosureBRSMatch).filter(
        BooksClosureBRSMatch.statement_id == statement.id,
        BooksClosureBRSMatch.status == "Suggested",
    ).delete(synchronize_session=False)
    created = 0
    lines = (
        db.query(BooksClosureBankStatementLine)
        .filter(BooksClosureBankStatementLine.statement_id == statement.id)
        .order_by(BooksClosureBankStatementLine.transaction_date.asc(), BooksClosureBankStatementLine.id.asc())
        .all()
    )
    for line in lines:
        candidates = _voucher_query_for_line(db, statement, bank_account, line, date_tolerance_days).all()
        if not candidates:
            _refresh_line_match_status(db, line.id)
            continue
        for header, voucher_line in candidates[:3]:
            payload = _candidate_payload(header, voucher_line, line)
            db.add(
                BooksClosureBRSMatch(
                    statement_id=statement.id,
                    statement_line_id=line.id,
                    voucher_id=header.id,
                    voucher_ledger_line_id=voucher_line.id,
                    match_group_key=f"auto-{statement.id}-{line.id}",
                    match_type="auto",
                    confidence=payload["confidence"],
                    amount=abs(Decimal(str(line.amount))),
                    status="Suggested",
                    notes="Auto-match suggestion",
                    extra=payload,
                )
            )
            created += 1
        db.flush()
        _refresh_line_match_status(db, line.id)
    return created


@router.post("/bank-statements/{statement_id}/auto-match")
def auto_match_statement(
    statement_id: int,
    request: Request,
    date_tolerance_days: int = Query(3, ge=0, le=30),
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    _ensure_mutation_allowed(current_user)
    statement = db.query(BooksClosureBankStatement).filter(BooksClosureBankStatement.id == statement_id).first()
    if not statement:
        raise HTTPException(status_code=404, detail="Bank statement not found")
    _company_or_404(db, request, current_user, statement.company_id)
    account = db.query(BooksClosureBankAccount).filter(BooksClosureBankAccount.id == statement.bank_account_id).first()
    if not account:
        raise HTTPException(status_code=404, detail="Bank account not found")
    created = _auto_match_statement(db, statement, account, date_tolerance_days)
    _update_statement_counts(db, statement.id)
    db.commit()
    return {"detail": "Auto-match completed", "suggestions_created": created}


@router.get("/bank-statements")
def list_bank_statements(
    request: Request,
    company_id: int = Query(...),
    entity_book_id: Optional[int] = Query(None),
    period_year: Optional[int] = Query(None),
    period_month: Optional[int] = Query(None),
    bank_account_id: Optional[int] = Query(None),
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    _company_or_404(db, request, current_user, company_id)
    q = db.query(BooksClosureBankStatement).filter(BooksClosureBankStatement.company_id == company_id)
    if entity_book_id is not None:
        q = q.filter(BooksClosureBankStatement.entity_book_id == entity_book_id)
    if period_year:
        q = q.filter(BooksClosureBankStatement.period_year == period_year)
    if period_month:
        q = q.filter(BooksClosureBankStatement.period_month == period_month)
    if bank_account_id:
        q = q.filter(BooksClosureBankStatement.bank_account_id == bank_account_id)
    return [_serialize_statement(row) for row in q.order_by(BooksClosureBankStatement.created_at.desc()).limit(50).all()]


@router.get("/bank-statements/{statement_id}/lines")
def list_statement_lines(
    statement_id: int,
    request: Request,
    status: Optional[str] = Query(None),
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    statement = db.query(BooksClosureBankStatement).filter(BooksClosureBankStatement.id == statement_id).first()
    if not statement:
        raise HTTPException(status_code=404, detail="Bank statement not found")
    _company_or_404(db, request, current_user, statement.company_id)
    q = db.query(BooksClosureBankStatementLine).filter(BooksClosureBankStatementLine.statement_id == statement_id)
    if status:
        q = q.filter(BooksClosureBankStatementLine.match_status == status)
    rows = q.order_by(BooksClosureBankStatementLine.transaction_date.asc(), BooksClosureBankStatementLine.id.asc()).limit(500).all()
    line_ids = [row.id for row in rows]
    matches = []
    if line_ids:
        matches = db.query(BooksClosureBRSMatch).filter(BooksClosureBRSMatch.statement_line_id.in_(line_ids)).all()
    by_line: dict[int, list[dict[str, Any]]] = {}
    for match in matches:
        by_line.setdefault(match.statement_line_id, []).append(_serialize_match(match))
    return [
        {
            **_serialize_statement_line(row),
            "matches": by_line.get(row.id, []),
        }
        for row in rows
    ]


@router.get("/bank-statements/{statement_id}/candidate-vouchers")
def candidate_vouchers(
    statement_id: int,
    request: Request,
    statement_line_id: int = Query(...),
    date_tolerance_days: int = Query(3, ge=0, le=30),
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    statement = db.query(BooksClosureBankStatement).filter(BooksClosureBankStatement.id == statement_id).first()
    if not statement:
        raise HTTPException(status_code=404, detail="Bank statement not found")
    _company_or_404(db, request, current_user, statement.company_id)
    account = db.query(BooksClosureBankAccount).filter(BooksClosureBankAccount.id == statement.bank_account_id).first()
    line = db.query(BooksClosureBankStatementLine).filter(
        BooksClosureBankStatementLine.id == statement_line_id,
        BooksClosureBankStatementLine.statement_id == statement_id,
    ).first()
    if not account or not line:
        raise HTTPException(status_code=404, detail="Statement line not found")
    return [
        _candidate_payload(header, voucher_line, line)
        for header, voucher_line in _voucher_query_for_line(db, statement, account, line, date_tolerance_days).all()
    ]


@router.post("/brs-matches")
def create_brs_match(
    payload: BRSMatchIn,
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    _ensure_mutation_allowed(current_user)
    line = db.query(BooksClosureBankStatementLine).filter(BooksClosureBankStatementLine.id == payload.statement_line_id).first()
    if not line:
        raise HTTPException(status_code=404, detail="Statement line not found")
    statement = db.query(BooksClosureBankStatement).filter(BooksClosureBankStatement.id == line.statement_id).first()
    if not statement:
        raise HTTPException(status_code=404, detail="Bank statement not found")
    _company_or_404(db, request, current_user, statement.company_id)
    if payload.status not in MATCH_STATUSES:
        raise HTTPException(status_code=400, detail="Invalid match status")
    match = BooksClosureBRSMatch(
        statement_id=statement.id,
        statement_line_id=line.id,
        voucher_id=payload.voucher_id,
        voucher_ledger_line_id=payload.voucher_ledger_line_id,
        match_group_key=f"manual-{statement.id}-{line.id}-{uuid.uuid4().hex[:8]}",
        match_type=payload.match_type,
        amount=abs(payload.amount),
        status=payload.status,
        notes=_clean_text(payload.notes),
        created_by=current_user.username,
    )
    db.add(match)
    db.flush()
    _refresh_line_match_status(db, line.id)
    db.commit()
    db.refresh(match)
    return _serialize_match(match)


@router.patch("/brs-matches/{match_id}")
def update_brs_match(
    match_id: int,
    request: Request,
    status: str = Query(...),
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    _ensure_mutation_allowed(current_user)
    match = db.query(BooksClosureBRSMatch).filter(BooksClosureBRSMatch.id == match_id).first()
    if not match:
        raise HTTPException(status_code=404, detail="BRS match not found")
    statement = db.query(BooksClosureBankStatement).filter(BooksClosureBankStatement.id == match.statement_id).first()
    if not statement:
        raise HTTPException(status_code=404, detail="Bank statement not found")
    _company_or_404(db, request, current_user, statement.company_id)
    if status not in MATCH_STATUSES:
        raise HTTPException(status_code=400, detail="Invalid match status")
    match.status = status
    _refresh_line_match_status(db, match.statement_line_id)
    db.commit()
    db.refresh(match)
    return _serialize_match(match)


@router.post("/tasks/{task_id}/evidence")
async def upload_evidence(
    task_id: int,
    request: Request,
    title: str = Form(...),
    notes: Optional[str] = Form(None),
    file: Optional[UploadFile] = File(None),
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    _ensure_mutation_allowed(current_user)
    task = db.query(BooksClosureTask).filter(BooksClosureTask.id == task_id).first()
    if not task:
        raise HTTPException(status_code=404, detail="Closure task not found")
    _company_or_404(db, request, current_user, task.company_id)
    storage_path = None
    file_name = None
    file_type = None
    file_size = None
    if file is not None:
        contents = await file.read()
        safe_name = os.path.basename(file.filename or "evidence")
        file_name = safe_name
        file_type = safe_name.rsplit(".", 1)[-1].lower() if "." in safe_name else None
        file_size = len(contents)
        company_dir = os.path.join(os.getenv("UPLOAD_DIR", "uploads"), "books-closure", str(task.company_id))
        os.makedirs(company_dir, exist_ok=True)
        storage_path = os.path.join(company_dir, f"{uuid.uuid4().hex}_{safe_name}")
        with open(storage_path, "wb") as handler:
            handler.write(contents)
    row = BooksClosureEvidence(
        closure_period_id=task.closure_period_id,
        task_id=task.id,
        company_id=task.company_id,
        title=_clean_text(title, max_len=255) or "Evidence",
        file_name=file_name,
        file_type=file_type,
        file_size=file_size,
        storage_path=storage_path,
        notes=_clean_text(notes),
        uploaded_by=current_user.username,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return _serialize_evidence(row)


@router.get("/tasks/{task_id}/evidence")
def list_evidence(
    task_id: int,
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    task = db.query(BooksClosureTask).filter(BooksClosureTask.id == task_id).first()
    if not task:
        raise HTTPException(status_code=404, detail="Closure task not found")
    _company_or_404(db, request, current_user, task.company_id)
    rows = db.query(BooksClosureEvidence).filter(BooksClosureEvidence.task_id == task_id).order_by(BooksClosureEvidence.created_at.desc()).all()
    return [_serialize_evidence(row) for row in rows]


@router.post("/tasks/{task_id}/adjustments")
def create_task_adjustment(
    task_id: int,
    payload: ClosureAdjustmentIn,
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    _ensure_mutation_allowed(current_user)
    task = db.query(BooksClosureTask).filter(BooksClosureTask.id == task_id).first()
    if not task:
        raise HTTPException(status_code=404, detail="Closure task not found")
    period = db.query(BooksClosurePeriod).filter(BooksClosurePeriod.id == task.closure_period_id).first()
    if not period:
        raise HTTPException(status_code=404, detail="Closure period not found")
    _company_or_404(db, request, current_user, task.company_id)
    if len(payload.lines) < 2:
        raise HTTPException(status_code=400, detail="Adjustment requires at least two lines")
    debit_total = sum(line.amount for line in payload.lines if line.is_debit)
    credit_total = sum(line.amount for line in payload.lines if not line.is_debit)
    if abs(debit_total - credit_total) > Decimal("0.01"):
        raise HTTPException(status_code=400, detail="Adjustment debit and credit totals must match")
    count = db.query(func.count(AdjustmentEntry.id)).filter(
        AdjustmentEntry.company_id == task.company_id,
        AdjustmentEntry.financial_basis == payload.financial_basis,
    ).scalar() or 0
    entry = AdjustmentEntry(
        company_id=task.company_id,
        financial_basis=payload.financial_basis,
        period_id=None,
        entry_number=f"BC-{period.period_year}{period.period_month:02d}-{int(count) + 1:04d}",
        entry_date=payload.entry_date,
        narration=_clean_text(payload.narration) or task.title,
        total_amount=debit_total,
        status="posted" if payload.post_immediately else "draft",
        created_by=current_user.username,
        approved_by=current_user.username if payload.post_immediately else None,
        approved_at=_now() if payload.post_immediately else None,
        tags=["books-closure", task.area_key],
    )
    db.add(entry)
    db.flush()
    for item in payload.lines:
        db.add(
            AdjustmentLine(
                adjustment_id=entry.id,
                ledger_name=item.ledger_name,
                ledger_id=item.ledger_id,
                amount=item.amount,
                is_debit=item.is_debit,
                narration=_clean_text(item.narration),
                cost_centre=_clean_text(item.cost_centre, max_len=255),
            )
        )
    db.add(
        AdjustmentLog(
            adjustment_id=entry.id,
            action="posted" if payload.post_immediately else "created",
            performed_by=current_user.username,
            new_data={"source": "books_closure", "task_id": task.id, "task_title": task.title},
            notes=payload.source_issue,
        )
    )
    db.add(
        BooksClosureAdjustmentLink(
            closure_period_id=period.id,
            task_id=task.id,
            adjustment_id=entry.id,
            company_id=task.company_id,
            source_issue=_clean_text(payload.source_issue, max_len=255),
            created_by=current_user.username,
        )
    )
    task.status = STATUS_ADJUSTMENT if not payload.post_immediately else STATUS_PENDING_REVIEW
    db.commit()
    db.refresh(entry)
    return {
        "id": entry.id,
        "entry_number": entry.entry_number,
        "status": entry.status,
        "total_amount": float(entry.total_amount or 0),
        "task": _serialize_task(task),
    }

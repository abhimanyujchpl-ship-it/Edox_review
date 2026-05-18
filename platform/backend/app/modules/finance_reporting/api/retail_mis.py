from __future__ import annotations

import re
from datetime import date, datetime, timezone
from typing import Any, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import func as sqlfunc, text
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.security import require_roles
from app.models.company import Company
from app.models.masters import GroupMaster, LedgerMaster
from app.models.retail_mis import (
    RetailMisConnectorSnapshot,
    RetailMisCostCentre,
    RetailMisCostCentreMapping,
    RetailMisImportAudit,
    RetailMisLedger,
    RetailMisLedgerConnectorSnapshot,
    RetailMisLedgerMapping,
    RetailMisMaster,
    RetailMisStructureItem,
    RetailMisStructureLibraryItem,
    RetailMisStructureOrderAudit,
)

router = APIRouter(prefix="/api/retail-mis", tags=["Retail MIS"])


def _ensure_company_exists(db: Session, company_id: int) -> None:
    exists = db.query(Company.id).filter(Company.id == company_id).first()
    if not exists:
        raise HTTPException(status_code=404, detail="Company not found")


def _to_float(value: Any) -> float:
    if value is None:
        return 0.0
    try:
        return float(value)
    except (TypeError, ValueError):
        return 0.0


def _normalize_key(value: Any) -> str:
    return str(value or "").strip().lower()


def _parse_csv_values(value: Optional[str]) -> list[str]:
    if value is None:
        return []
    parts: list[str] = []
    seen: set[str] = set()
    for raw in str(value).split(","):
        clean = raw.strip()
        if not clean:
            continue
        key = clean.lower()
        if key in seen:
            continue
        seen.add(key)
        parts.append(clean)
    return parts


def _normalize_group_key(value: Any) -> str:
    text = str(value or "").strip()
    if not text:
        return ""
    return re.sub(r"\s+", " ", text).lower()


def _build_group_parent_index(db: Session, company_id: int) -> tuple[dict[str, str | None], dict[str, str]]:
    rows = (
        db.query(GroupMaster.name, GroupMaster.parent)
        .filter(GroupMaster.company_id == company_id)
        .all()
    )
    parent_by_key: dict[str, str | None] = {}
    display_by_key: dict[str, str] = {}
    for name, parent in rows:
        clean_name = str(name or "").strip()
        if not clean_name:
            continue
        key = _normalize_group_key(clean_name)
        if not key:
            continue
        clean_parent = str(parent or "").strip()
        parent_by_key[key] = _normalize_group_key(clean_parent) or None
        display_by_key[key] = clean_name
    return parent_by_key, display_by_key


def _resolve_primary_group(
    primary_group: Any,
    parent: Any,
    group_parent_by_key: dict[str, str | None],
    group_display_by_key: dict[str, str],
) -> str:
    explicit = str(primary_group or "").strip()
    if explicit:
        return explicit

    current_raw = str(parent or "").strip()
    if not current_raw:
        return ""
    current_key = _normalize_group_key(current_raw)
    if not current_key:
        return current_raw

    visited: set[str] = set()
    last_known_key = current_key
    while current_key and current_key not in visited:
        visited.add(current_key)
        last_known_key = current_key
        parent_key = group_parent_by_key.get(current_key)
        if not parent_key:
            break
        current_key = parent_key

    resolved_key = current_key or last_known_key
    return group_display_by_key.get(resolved_key, group_display_by_key.get(last_known_key, current_raw))


def _slug_part(value: Any) -> str:
    raw = str(value or "").strip().lower()
    if not raw:
        return ""
    normalized = re.sub(r"[^a-z0-9]+", "_", raw)
    normalized = re.sub(r"_+", "_", normalized).strip("_")
    return normalized


def _build_identifier(statement_type: str, main_category: str, sub_category: str | None, sub_sub_category: str | None) -> str:
    prefix = "pl" if statement_type == "profit_loss" else "bs"
    parts = [prefix, _slug_part(main_category), _slug_part(sub_category), _slug_part(sub_sub_category)]
    filtered = [part for part in parts if part]
    return "_".join(filtered)[:160]


def _ensure_library_order_schema(db: Session) -> None:
    statements = [
        "ALTER TABLE retail_mis_structure_library_item ADD COLUMN IF NOT EXISTS display_order INTEGER DEFAULT 0",
        "CREATE INDEX IF NOT EXISTS ix_retail_mis_library_company_stmt_order ON retail_mis_structure_library_item (company_id, statement_type, display_order)",
        """
        WITH ranked AS (
            SELECT
                id,
                ROW_NUMBER() OVER (
                    PARTITION BY company_id, statement_type
                    ORDER BY lower(main_category), id
                ) * 10 AS order_value
            FROM retail_mis_structure_library_item
            WHERE COALESCE(NULLIF(btrim(sub_category), ''), '') = ''
              AND COALESCE(NULLIF(btrim(sub_sub_category), ''), '') = ''
        )
        UPDATE retail_mis_structure_library_item lib
        SET display_order = ranked.order_value
        FROM ranked
        WHERE lib.id = ranked.id
          AND COALESCE(lib.display_order, 0) = 0
        """,
        """
        UPDATE retail_mis_structure_library_item child
        SET display_order = parent.display_order
        FROM retail_mis_structure_library_item parent
        WHERE child.company_id = parent.company_id
          AND child.statement_type = parent.statement_type
          AND lower(child.main_category) = lower(parent.main_category)
          AND COALESCE(NULLIF(btrim(parent.sub_category), ''), '') = ''
          AND COALESCE(NULLIF(btrim(parent.sub_sub_category), ''), '') = ''
          AND COALESCE(child.display_order, 0) = 0
        """,
    ]
    for stmt in statements:
        try:
            db.execute(text(stmt))
            db.commit()
        except Exception:
            db.rollback()


def _ensure_library_order_audit_schema(db: Session) -> None:
    statements = [
        """
        CREATE TABLE IF NOT EXISTS retail_mis_structure_order_audit (
            id SERIAL PRIMARY KEY,
            company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
            statement_type VARCHAR(40) NOT NULL,
            action VARCHAR(60) NOT NULL DEFAULT 'manual_reorder',
            ordered_main_category_ids JSON NOT NULL,
            triggered_by_user_id INTEGER REFERENCES global_users(id) ON DELETE SET NULL,
            triggered_by_username VARCHAR(120),
            note TEXT,
            created_at TIMESTAMPTZ DEFAULT NOW()
        )
        """,
        "CREATE INDEX IF NOT EXISTS ix_retail_mis_order_audit_company_stmt_created ON retail_mis_structure_order_audit (company_id, statement_type, created_at)",
    ]
    for stmt in statements:
        try:
            db.execute(text(stmt))
            db.commit()
        except Exception:
            db.rollback()


DEFAULT_STRUCTURE_LIBRARY: dict[str, dict[str, dict[str, list[str]]]] = {
    "profit_loss": {
        "Revenue": {
            "Sale of Goods": ["Retail Sales", "Wholesale Sales", "Online Sales", "Franchise Sales"],
            "Service Income": ["Service Charges", "Consultancy Income", "AMC Income"],
            "Export Sales": ["Export Retail", "Export Wholesale"],
            "Domestic Sales": ["Domestic Retail", "Domestic Wholesale"],
            "Other Operating Revenue": ["Scrap Sales", "Recovery from Customers", "Operational Misc Income"],
        },
        "Other Income": {
            "Interest Income": ["Bank Interest", "FD Interest", "Interest on Loans"],
            "Commission Income": ["Sales Commission", "Referral Commission"],
            "Discount Received": ["Purchase Discount", "Cash Discount Received"],
            "Rental Income": ["Property Rent", "Equipment Rent"],
            "Miscellaneous Income": ["Sundry Income", "Prior Period Income"],
        },
        "Cost of Goods Sold": {
            "Opening Stock": ["Opening RM", "Opening FG", "Opening Trading Stock"],
            "Purchases": ["Raw Material Purchase", "Trading Goods Purchase", "Packing Material Purchase"],
            "Direct Expenses": ["Freight Inward", "Loading and Unloading", "Factory Direct Expense"],
            "Closing Stock Adjustment": ["Closing RM", "Closing FG", "Closing Trading Stock"],
        },
        "Employee Benefits Expense": {
            "Salaries and Wages": ["Office Salaries", "Factory Wages", "Contract Labour"],
            "Bonus and Incentives": ["Sales Incentives", "Performance Bonus"],
            "PF and ESIC": ["Employer PF", "Employer ESIC"],
            "Staff Welfare": ["Food and Refreshment", "Medical Welfare", "Uniform Expense"],
        },
        "Finance Cost": {
            "Interest on Borrowings": ["Term Loan Interest", "CC/OD Interest", "Unsecured Loan Interest"],
            "Bank Charges": ["Bank Charges", "Cheque Bounce Charges", "Payment Gateway Charges"],
            "Processing Charges": ["Loan Processing Charges", "LC/BG Charges"],
            "Foreign Exchange Loss": ["Forex Realized Loss", "Forex Unrealized Loss"],
        },
        "Depreciation and Amortization": {
            "Depreciation": ["Building Depreciation", "Plant Depreciation", "Computer Depreciation"],
            "Amortization": ["Software Amortization", "Intangible Amortization"],
        },
        "Other Expenses": {
            "Rent": ["Office Rent", "Warehouse Rent", "Store Rent"],
            "Power and Fuel": ["Electricity", "Diesel", "Gas"],
            "Repairs and Maintenance": ["Building Maintenance", "Machine Maintenance", "IT Maintenance"],
            "Selling and Distribution": ["Advertisement", "Freight Outward", "Commission on Sales"],
            "Administrative Expenses": ["Professional Fees", "Printing and Stationery", "Telephone and Internet"],
        },
        "Tax Expense": {
            "Current Tax": ["Income Tax Current Year", "MAT"],
            "Deferred Tax": ["Deferred Tax Liability", "Deferred Tax Asset"],
        },
        "Extraordinary Items": {
            "Exceptional Income": ["Profit on Sale of Asset", "Insurance Claim Income"],
            "Exceptional Expense": ["Loss on Sale of Asset", "One-time Settlement Loss"],
        },
    },
    "balance_sheet": {
        "Equity": {
            "Share Capital": ["Equity Share Capital", "Preference Share Capital"],
            "Reserves and Surplus": ["General Reserve", "Securities Premium", "Capital Reserve"],
            "Retained Earnings": ["Opening Retained Earnings", "Current Year Earnings"],
            "Other Equity": ["OCI Reserve", "ESOP Reserve"],
        },
        "Non-Current Liabilities": {
            "Long-term Borrowings": ["Term Loans", "Debentures", "Unsecured Long-term Loans"],
            "Deferred Tax Liabilities": ["DTL on Depreciation", "DTL Others"],
            "Long-term Provisions": ["Provision for Gratuity", "Provision for Leave Encashment"],
            "Lease Liabilities": ["Lease Liability Non-current"],
        },
        "Current Liabilities": {
            "Short-term Borrowings": ["CC/OD", "Short-term Loan", "Current Maturity of LT Debt"],
            "Trade Payables": ["Trade Payables MSME", "Trade Payables Others"],
            "Other Current Liabilities": ["Statutory Payables", "Advance from Customers", "Accrued Expenses"],
            "Short-term Provisions": ["Provision for Expenses", "Provision for Tax"],
        },
        "Non-Current Assets": {
            "Property Plant and Equipment": ["Land", "Building", "Plant and Machinery", "Furniture and Fixtures"],
            "Capital Work in Progress": ["CWIP Civil", "CWIP Machinery"],
            "Intangible Assets": ["Software", "Trademark", "Goodwill"],
            "Investments": ["Investments in Subsidiary", "Long-term Mutual Fund"],
            "Long-term Loans and Advances": ["Security Deposits", "Long-term Advances"],
        },
        "Current Assets": {
            "Inventories": ["Raw Material", "WIP", "Finished Goods", "Trading Stock"],
            "Trade Receivables": ["Receivables < 6 Months", "Receivables > 6 Months"],
            "Cash and Bank Balances": ["Cash in Hand", "Bank Current Account", "Bank Deposit < 3 Months"],
            "Short-term Loans and Advances": ["Advance to Vendors", "Employee Advances"],
            "Other Current Assets": ["Prepaid Expenses", "GST Receivable", "Other Receivables"],
        },
        "Contingent Liabilities": {
            "Guarantees": ["Bank Guarantees", "Corporate Guarantees"],
            "Claims Not Acknowledged as Debt": ["Tax Disputes", "Legal Claims"],
            "Other Contingent Liabilities": ["Performance Guarantees", "Other Contingencies"],
        },
    },
}


def _seed_structure_library_defaults(db: Session, company_id: int) -> None:
    existing = (
        db.query(RetailMisStructureLibraryItem.id)
        .filter(RetailMisStructureLibraryItem.company_id == company_id)
        .first()
    )
    if existing:
        return

    to_create: list[RetailMisStructureLibraryItem] = []
    for statement_type, mains in DEFAULT_STRUCTURE_LIBRARY.items():
        main_display_order = 10
        for main_category, subs in mains.items():
            to_create.append(
                RetailMisStructureLibraryItem(
                    company_id=company_id,
                    statement_type=statement_type,
                    main_category=main_category,
                    sub_category=None,
                    sub_sub_category=None,
                    display_order=main_display_order,
                    is_active=True,
                )
            )
            for sub_category, sub_sub_categories in subs.items():
                to_create.append(
                    RetailMisStructureLibraryItem(
                        company_id=company_id,
                        statement_type=statement_type,
                        main_category=main_category,
                        sub_category=sub_category,
                        sub_sub_category=None,
                        display_order=main_display_order,
                        is_active=True,
                    )
                )
                for sub_sub_category in sub_sub_categories:
                    to_create.append(
                        RetailMisStructureLibraryItem(
                            company_id=company_id,
                            statement_type=statement_type,
                            main_category=main_category,
                            sub_category=sub_category,
                            sub_sub_category=sub_sub_category,
                            display_order=main_display_order,
                            is_active=True,
                        )
                    )
            main_display_order += 10
    if to_create:
        db.bulk_save_objects(to_create)
        db.commit()


def _new_totals() -> dict[str, float | int]:
    return {
        "cost_centre_count": 0,
        "dr_amount": 0.0,
        "cr_amount": 0.0,
        "net_amount": 0.0,
        "line_count": 0,
        "voucher_count": 0,
    }


def _add_to_totals(totals: dict[str, float | int], row: dict[str, Any], *, count_cost_centre: bool = False) -> None:
    if count_cost_centre:
        totals["cost_centre_count"] = int(totals["cost_centre_count"]) + 1
    totals["dr_amount"] = _to_float(totals.get("dr_amount")) + _to_float(row.get("dr_amount"))
    totals["cr_amount"] = _to_float(totals.get("cr_amount")) + _to_float(row.get("cr_amount"))
    totals["net_amount"] = _to_float(totals.get("net_amount")) + _to_float(row.get("net_amount"))
    totals["line_count"] = int(totals.get("line_count") or 0) + int(row.get("line_count") or 0)
    totals["voucher_count"] = int(totals.get("voucher_count") or 0) + int(row.get("voucher_count") or 0)


def _compute_dependency_status(db: Session, company_id: int) -> dict[str, Any]:
    cost_centres = (
        db.query(RetailMisCostCentre)
        .filter(RetailMisCostCentre.company_id == company_id)
        .all()
    )
    mappings = (
        db.query(RetailMisCostCentreMapping)
        .filter(RetailMisCostCentreMapping.company_id == company_id)
        .all()
    )
    active_master_ids = {
        row_id
        for (row_id,) in (
            db.query(RetailMisMaster.id)
            .filter(RetailMisMaster.company_id == company_id, RetailMisMaster.is_active == True)
            .all()
        )
    }

    mapping_by_name = {_normalize_key(m.cost_centre_name): m for m in mappings}
    total_cost_centres = len(cost_centres)
    unmapped_names: list[str] = []
    invalid_mapping_names: list[str] = []
    mapped_count = 0
    allocable_count = 0

    for row in cost_centres:
        mapping = mapping_by_name.get(_normalize_key(row.name))
        if not mapping:
            unmapped_names.append(row.name)
            continue
        if mapping.mode == "allocable":
            allocable_count += 1
            continue
        if mapping.master_id and mapping.master_id in active_master_ids:
            mapped_count += 1
        else:
            invalid_mapping_names.append(row.name)

    warnings: list[str] = []
    if unmapped_names:
        warnings.append(f"{len(unmapped_names)} cost centre(s) are unmapped.")
    if invalid_mapping_names:
        warnings.append(
            f"{len(invalid_mapping_names)} mapped cost centre(s) point to deleted/missing masters."
        )

    return {
        "company_id": company_id,
        "as_of": datetime.now(timezone.utc).isoformat(),
        "total_cost_centres": total_cost_centres,
        "mapped_count": mapped_count,
        "allocable_count": allocable_count,
        "unmapped_count": len(unmapped_names),
        "invalid_mapping_count": len(invalid_mapping_names),
        "has_blockers": bool(unmapped_names or invalid_mapping_names),
        "warnings": warnings,
        "unmapped_names": unmapped_names,
        "invalid_mapping_names": invalid_mapping_names,
    }


class RetailMisMasterIn(BaseModel):
    store_code: str = Field(min_length=1, max_length=120)
    store_name: str = Field(min_length=1, max_length=500)
    sqf: Optional[float] = None
    investment: Optional[float] = None
    type: str = Field(min_length=1, max_length=80)
    category: str = Field(min_length=1, max_length=120)
    address: Optional[str] = None
    state: Optional[str] = None
    city: Optional[str] = None
    open_date: Optional[date] = None
    store_status: Optional[str] = None


class RetailMisMasterOut(BaseModel):
    id: int
    company_id: int
    store_code: str
    store_name: str
    sqf: Optional[float]
    investment: Optional[float]
    type: str
    category: str
    address: Optional[str]
    state: Optional[str]
    city: Optional[str]
    open_date: Optional[date]
    store_status: Optional[str]
    created_at: Optional[datetime]
    updated_at: Optional[datetime]

    class Config:
        from_attributes = True


class RetailMisMasterBulkUpsertIn(BaseModel):
    company_id: int
    rows: list[RetailMisMasterIn]
    update_existing: bool = True


class RetailMisCostCentreIn(BaseModel):
    name: str = Field(min_length=1, max_length=500)
    dr_amount: float = 0
    cr_amount: float = 0
    net_amount: float = 0
    line_count: int = 0
    voucher_count: int = 0
    source_kind: Literal["manual", "connector"] = "manual"


class RetailMisCostCentreBulkIn(BaseModel):
    company_id: int
    rows: list[RetailMisCostCentreIn]


class RetailMisCostCentreOut(BaseModel):
    id: int
    company_id: int
    name: str
    dr_amount: float
    cr_amount: float
    net_amount: float
    line_count: int
    voucher_count: int
    source_kind: str
    created_at: Optional[datetime]
    updated_at: Optional[datetime]

    class Config:
        from_attributes = True


class RetailMisMappingIn(BaseModel):
    cost_centre_name: str = Field(min_length=1, max_length=500)
    mode: Literal["master", "allocable"] = "master"
    master_id: Optional[int] = None


class RetailMisMappingBulkIn(BaseModel):
    company_id: int
    rows: list[RetailMisMappingIn]


class RetailMisMappingOut(BaseModel):
    id: int
    company_id: int
    cost_centre_name: str
    mode: str
    master_id: Optional[int]
    updated_at: Optional[datetime]

    class Config:
        from_attributes = True


class RetailMisSnapshotIn(BaseModel):
    name: str = Field(min_length=1, max_length=500)
    dr_amount: float = 0
    cr_amount: float = 0
    net_amount: float = 0
    line_count: int = 0
    voucher_count: int = 0
    fetched_at: datetime


class RetailMisSnapshotBulkIn(BaseModel):
    company_id: int
    rows: list[RetailMisSnapshotIn]


class RetailMisSnapshotOut(BaseModel):
    id: int
    company_id: int
    name: str
    dr_amount: float
    cr_amount: float
    net_amount: float
    line_count: int
    voucher_count: int
    fetched_at: datetime
    updated_at: Optional[datetime]

    class Config:
        from_attributes = True


class RetailMisImportAuditIn(BaseModel):
    company_id: int
    fetched_at: Optional[datetime] = None
    selected_buckets: list[str] = Field(default_factory=list)
    excess_action: Optional[Literal["remove", "keep"]] = None
    imported_count: int = 0
    updated_count: int = 0
    removed_count: int = 0
    matched_kept_count: int = 0
    selected_rows_count: int = 0
    summary: dict[str, Any] = Field(default_factory=dict)


class RetailMisImportAuditOut(BaseModel):
    id: int
    company_id: int
    fetched_at: Optional[datetime]
    selected_buckets: Optional[list[str]]
    excess_action: Optional[str]
    imported_count: int
    updated_count: int
    removed_count: int
    matched_kept_count: int
    selected_rows_count: int
    summary: Optional[dict[str, Any]]
    triggered_by_user_id: Optional[int]
    triggered_by_username: Optional[str]
    created_at: Optional[datetime]

    class Config:
        from_attributes = True


class RetailMisStructureIn(BaseModel):
    statement_type: Literal["profit_loss", "balance_sheet"]
    main_category: str = Field(min_length=1, max_length=255)
    sub_category: Optional[str] = None
    sub_sub_category: Optional[str] = None
    identifier: Optional[str] = None
    is_calculated: bool = False
    expression: Optional[str] = None
    display_order: int = 0


class RetailMisStructureOut(BaseModel):
    id: int
    company_id: int
    statement_type: str
    main_category: str
    sub_category: Optional[str]
    sub_sub_category: Optional[str]
    identifier: str
    is_calculated: bool
    expression: Optional[str]
    display_order: int
    created_at: Optional[datetime]
    updated_at: Optional[datetime]

    class Config:
        from_attributes = True


class RetailMisStructureLibraryIn(BaseModel):
    statement_type: Literal["profit_loss", "balance_sheet"]
    main_category: str = Field(min_length=1, max_length=255)
    sub_category: Optional[str] = None
    sub_sub_category: Optional[str] = None
    display_order: Optional[int] = None
    is_active: bool = True


class RetailMisStructureLibraryUpdateIn(BaseModel):
    main_category: str = Field(min_length=1, max_length=255)
    sub_category: Optional[str] = None
    sub_sub_category: Optional[str] = None
    display_order: Optional[int] = None
    is_active: bool = True


class RetailMisStructureLibraryStatusIn(BaseModel):
    is_active: bool


class RetailMisStructureLibraryOut(BaseModel):
    id: int
    company_id: int
    statement_type: str
    main_category: str
    sub_category: Optional[str]
    sub_sub_category: Optional[str]
    display_order: Optional[int] = 0
    is_active: bool
    created_at: Optional[datetime]
    updated_at: Optional[datetime]

    class Config:
        from_attributes = True


class RetailMisStructureLibraryReorderIn(BaseModel):
    company_id: int
    statement_type: Literal["profit_loss", "balance_sheet"]
    ordered_main_category_ids: list[int] = Field(default_factory=list)
    sync_structure_order: bool = True
    action: Optional[str] = None
    note: Optional[str] = None


class RetailMisStructureOrderAuditOut(BaseModel):
    id: int
    company_id: int
    statement_type: str
    action: str
    ordered_main_category_ids: list[int]
    triggered_by_user_id: Optional[int]
    triggered_by_username: Optional[str]
    note: Optional[str]
    created_at: Optional[datetime]

    class Config:
        from_attributes = True


class RetailMisLedgerIn(BaseModel):
    name: str = Field(min_length=1, max_length=500)
    parent: Optional[str] = None
    primary_group: Optional[str] = None
    is_revenue: bool = False
    opening_balance: float = 0
    closing_balance: float = 0
    source_kind: Literal["manual", "connector"] = "connector"


class RetailMisLedgerBulkIn(BaseModel):
    company_id: int
    rows: list[RetailMisLedgerIn]


class RetailMisLedgerOut(BaseModel):
    id: int
    company_id: int
    name: str
    parent: Optional[str]
    primary_group: Optional[str]
    is_revenue: bool
    opening_balance: float
    closing_balance: float
    source_kind: str
    created_at: Optional[datetime]
    updated_at: Optional[datetime]

    class Config:
        from_attributes = True


class RetailMisLedgerSnapshotIn(BaseModel):
    name: str = Field(min_length=1, max_length=500)
    parent: Optional[str] = None
    primary_group: Optional[str] = None
    is_revenue: bool = False
    opening_balance: float = 0
    closing_balance: float = 0
    fetched_at: datetime


class RetailMisLedgerSnapshotBulkIn(BaseModel):
    company_id: int
    rows: list[RetailMisLedgerSnapshotIn]


class RetailMisLedgerSnapshotOut(BaseModel):
    id: int
    company_id: int
    name: str
    parent: Optional[str]
    primary_group: Optional[str]
    is_revenue: bool
    opening_balance: float
    closing_balance: float
    fetched_at: datetime
    updated_at: Optional[datetime]

    class Config:
        from_attributes = True


class RetailMisLedgerMappingIn(BaseModel):
    ledger_name: str = Field(min_length=1, max_length=500)
    identifier: str = Field(min_length=1, max_length=160)


class RetailMisLedgerMappingBulkIn(BaseModel):
    company_id: int
    rows: list[RetailMisLedgerMappingIn]


class RetailMisLedgerMappingOut(BaseModel):
    id: int
    company_id: int
    ledger_name: str
    identifier: str
    updated_at: Optional[datetime]

    class Config:
        from_attributes = True


@router.get("/masters")
def list_masters(
    company_id: int,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator", "viewer")),
):
    _ensure_company_exists(db, company_id)
    rows = (
        db.query(RetailMisMaster)
        .filter(RetailMisMaster.company_id == company_id, RetailMisMaster.is_active == True)
        .order_by(sqlfunc.lower(RetailMisMaster.store_name), RetailMisMaster.id.asc())
        .all()
    )
    return [RetailMisMasterOut.model_validate(row).model_dump() for row in rows]


@router.post("/masters")
def create_master(
    company_id: int,
    payload: RetailMisMasterIn,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator")),
):
    _ensure_company_exists(db, company_id)
    code = payload.store_code.strip()
    duplicate = (
        db.query(RetailMisMaster.id)
        .filter(
            RetailMisMaster.company_id == company_id,
            RetailMisMaster.is_active == True,
            sqlfunc.lower(RetailMisMaster.store_code) == code.lower(),
        )
        .first()
    )
    if duplicate:
        raise HTTPException(status_code=400, detail=f'Store code "{code}" already exists')

    row = RetailMisMaster(
        company_id=company_id,
        store_code=code,
        store_name=payload.store_name.strip(),
        sqf=payload.sqf,
        investment=payload.investment,
        type=payload.type.strip(),
        category=payload.category.strip(),
        address=(payload.address or "").strip() or None,
        state=(payload.state or "").strip() or None,
        city=(payload.city or "").strip() or None,
        open_date=payload.open_date,
        store_status=(payload.store_status or "").strip() or None,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return RetailMisMasterOut.model_validate(row).model_dump()


@router.put("/masters/{master_id}")
def update_master(
    master_id: int,
    payload: RetailMisMasterIn,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator")),
):
    row = (
        db.query(RetailMisMaster)
        .filter(RetailMisMaster.id == master_id, RetailMisMaster.is_active == True)
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Master not found")

    code = payload.store_code.strip()
    duplicate = (
        db.query(RetailMisMaster.id)
        .filter(
            RetailMisMaster.company_id == row.company_id,
            RetailMisMaster.id != row.id,
            RetailMisMaster.is_active == True,
            sqlfunc.lower(RetailMisMaster.store_code) == code.lower(),
        )
        .first()
    )
    if duplicate:
        raise HTTPException(status_code=400, detail=f'Store code "{code}" already exists')

    row.store_code = code
    row.store_name = payload.store_name.strip()
    row.sqf = payload.sqf
    row.investment = payload.investment
    row.type = payload.type.strip()
    row.category = payload.category.strip()
    row.address = (payload.address or "").strip() or None
    row.state = (payload.state or "").strip() or None
    row.city = (payload.city or "").strip() or None
    row.open_date = payload.open_date
    row.store_status = (payload.store_status or "").strip() or None
    db.commit()
    db.refresh(row)
    return RetailMisMasterOut.model_validate(row).model_dump()


@router.delete("/masters/{master_id}")
def delete_master(
    master_id: int,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator")),
):
    row = (
        db.query(RetailMisMaster)
        .filter(RetailMisMaster.id == master_id, RetailMisMaster.is_active == True)
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Master not found")

    row.is_active = False
    db.query(RetailMisCostCentreMapping).filter(
        RetailMisCostCentreMapping.company_id == row.company_id,
        RetailMisCostCentreMapping.master_id == row.id,
    ).update({RetailMisCostCentreMapping.master_id: None}, synchronize_session=False)
    db.commit()
    return {"ok": True}


# Keep legacy route for backward compatibility, and add a non-conflicting route
# because /masters/{master_id} can otherwise capture "bulk-upsert".
@router.put("/masters/bulk/upsert")
@router.put("/masters/bulk-upsert")
def bulk_upsert_masters(
    payload: RetailMisMasterBulkUpsertIn,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator")),
):
    _ensure_company_exists(db, payload.company_id)

    normalized_rows: list[RetailMisMasterIn] = []
    seen_codes: set[str] = set()
    for row in payload.rows:
        code = row.store_code.strip()
        name = row.store_name.strip()
        if not code or not name:
            continue
        key = code.lower()
        if key in seen_codes:
            continue
        seen_codes.add(key)
        normalized_rows.append(
            RetailMisMasterIn(
                store_code=code,
                store_name=name,
                sqf=row.sqf,
                investment=row.investment,
                type=row.type.strip(),
                category=row.category.strip(),
                address=(row.address or "").strip() or None,
                state=(row.state or "").strip() or None,
                city=(row.city or "").strip() or None,
                open_date=row.open_date,
                store_status=(row.store_status or "").strip() or None,
            )
        )

    if not normalized_rows:
        return {"ok": True, "processed": 0, "inserted": 0, "updated": 0}

    existing_rows = (
        db.query(RetailMisMaster)
        .filter(RetailMisMaster.company_id == payload.company_id, RetailMisMaster.is_active == True)
        .all()
    )
    existing_by_code = {_normalize_key(row.store_code): row for row in existing_rows}

    inserted = 0
    updated = 0
    for row in normalized_rows:
        existing = existing_by_code.get(_normalize_key(row.store_code))
        if existing:
            if not payload.update_existing:
                continue
            existing.store_name = row.store_name
            existing.sqf = row.sqf
            existing.investment = row.investment
            existing.type = row.type
            existing.category = row.category
            existing.address = row.address
            existing.state = row.state
            existing.city = row.city
            existing.open_date = row.open_date
            existing.store_status = row.store_status
            updated += 1
            continue

        db.add(
            RetailMisMaster(
                company_id=payload.company_id,
                store_code=row.store_code,
                store_name=row.store_name,
                sqf=row.sqf,
                investment=row.investment,
                type=row.type,
                category=row.category,
                address=row.address,
                state=row.state,
                city=row.city,
                open_date=row.open_date,
                store_status=row.store_status,
            )
        )
        inserted += 1

    db.commit()
    return {
        "ok": True,
        "processed": len(normalized_rows),
        "inserted": inserted,
        "updated": updated,
    }


@router.get("/cost-centres")
def list_cost_centres(
    company_id: int,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator", "viewer")),
):
    _ensure_company_exists(db, company_id)
    rows = (
        db.query(RetailMisCostCentre)
        .filter(RetailMisCostCentre.company_id == company_id)
        .order_by(sqlfunc.lower(RetailMisCostCentre.name), RetailMisCostCentre.id.asc())
        .all()
    )
    return [
        {
            **RetailMisCostCentreOut.model_validate(row).model_dump(),
            "dr_amount": _to_float(row.dr_amount),
            "cr_amount": _to_float(row.cr_amount),
            "net_amount": _to_float(row.net_amount),
        }
        for row in rows
    ]


@router.post("/cost-centres")
def create_cost_centre(
    company_id: int,
    payload: RetailMisCostCentreIn,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator")),
):
    _ensure_company_exists(db, company_id)
    name = payload.name.strip()
    duplicate = (
        db.query(RetailMisCostCentre.id)
        .filter(
            RetailMisCostCentre.company_id == company_id,
            sqlfunc.lower(RetailMisCostCentre.name) == name.lower(),
        )
        .first()
    )
    if duplicate:
        raise HTTPException(status_code=400, detail=f'Cost centre "{name}" already exists')

    row = RetailMisCostCentre(
        company_id=company_id,
        name=name,
        dr_amount=payload.dr_amount,
        cr_amount=payload.cr_amount,
        net_amount=payload.net_amount,
        line_count=payload.line_count,
        voucher_count=payload.voucher_count,
        source_kind=payload.source_kind,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return {
        **RetailMisCostCentreOut.model_validate(row).model_dump(),
        "dr_amount": _to_float(row.dr_amount),
        "cr_amount": _to_float(row.cr_amount),
        "net_amount": _to_float(row.net_amount),
    }


@router.put("/cost-centres/bulk")
def replace_cost_centres_bulk(
    payload: RetailMisCostCentreBulkIn,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator")),
):
    _ensure_company_exists(db, payload.company_id)
    names_lower: set[str] = set()
    normalized_rows: list[RetailMisCostCentreIn] = []
    for row in payload.rows:
        name = row.name.strip()
        if not name:
            continue
        key = name.lower()
        if key in names_lower:
            continue
        names_lower.add(key)
        normalized_rows.append(
            RetailMisCostCentreIn(
                name=name,
                dr_amount=row.dr_amount,
                cr_amount=row.cr_amount,
                net_amount=row.net_amount,
                line_count=row.line_count,
                voucher_count=row.voucher_count,
                source_kind=row.source_kind,
            )
        )

    db.query(RetailMisCostCentre).filter(RetailMisCostCentre.company_id == payload.company_id).delete(
        synchronize_session=False
    )
    if normalized_rows:
        db.bulk_save_objects(
            [
                RetailMisCostCentre(
                    company_id=payload.company_id,
                    name=row.name,
                    dr_amount=row.dr_amount,
                    cr_amount=row.cr_amount,
                    net_amount=row.net_amount,
                    line_count=row.line_count,
                    voucher_count=row.voucher_count,
                    source_kind=row.source_kind,
                )
                for row in normalized_rows
            ]
        )

    valid_names = {row.name for row in normalized_rows}
    if valid_names:
        mapping_rows = (
            db.query(RetailMisCostCentreMapping)
            .filter(RetailMisCostCentreMapping.company_id == payload.company_id)
            .all()
        )
        for map_row in mapping_rows:
            if map_row.cost_centre_name not in valid_names:
                db.delete(map_row)
    else:
        db.query(RetailMisCostCentreMapping).filter(
            RetailMisCostCentreMapping.company_id == payload.company_id
        ).delete(synchronize_session=False)

    db.commit()
    return {"ok": True, "count": len(normalized_rows)}


@router.get("/mappings")
def list_mappings(
    company_id: int,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator", "viewer")),
):
    _ensure_company_exists(db, company_id)
    rows = (
        db.query(RetailMisCostCentreMapping)
        .filter(RetailMisCostCentreMapping.company_id == company_id)
        .order_by(sqlfunc.lower(RetailMisCostCentreMapping.cost_centre_name), RetailMisCostCentreMapping.id.asc())
        .all()
    )
    return [RetailMisMappingOut.model_validate(row).model_dump() for row in rows]


@router.put("/mappings/bulk")
def replace_mappings_bulk(
    payload: RetailMisMappingBulkIn,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator")),
):
    _ensure_company_exists(db, payload.company_id)

    master_ids = {row.master_id for row in payload.rows if row.mode == "master" and row.master_id}
    if master_ids:
        valid_master_ids = {
            row_id
            for (row_id,) in (
                db.query(RetailMisMaster.id)
                .filter(
                    RetailMisMaster.company_id == payload.company_id,
                    RetailMisMaster.is_active == True,
                    RetailMisMaster.id.in_(master_ids),
                )
                .all()
            )
        }
        invalid_master_ids = master_ids - valid_master_ids
        if invalid_master_ids:
            raise HTTPException(status_code=400, detail=f"Invalid master ids: {sorted(invalid_master_ids)}")

    normalized_rows: list[RetailMisMappingIn] = []
    seen_names: set[str] = set()
    for row in payload.rows:
        name = row.cost_centre_name.strip()
        if not name:
            continue
        key = name.lower()
        if key in seen_names:
            continue
        seen_names.add(key)
        normalized_rows.append(
            RetailMisMappingIn(
                cost_centre_name=name,
                mode=row.mode,
                master_id=row.master_id if row.mode == "master" else None,
            )
        )

    db.query(RetailMisCostCentreMapping).filter(
        RetailMisCostCentreMapping.company_id == payload.company_id
    ).delete(synchronize_session=False)

    if normalized_rows:
        db.bulk_save_objects(
            [
                RetailMisCostCentreMapping(
                    company_id=payload.company_id,
                    cost_centre_name=row.cost_centre_name,
                    mode=row.mode,
                    master_id=row.master_id if row.mode == "master" else None,
                )
                for row in normalized_rows
            ]
        )
    db.commit()
    return {"ok": True, "count": len(normalized_rows)}


@router.put("/mappings/{cost_centre_name}")
def upsert_mapping(
    cost_centre_name: str,
    company_id: int,
    mode: Literal["master", "allocable"] = Query("master"),
    master_id: Optional[int] = Query(None),
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator")),
):
    _ensure_company_exists(db, company_id)
    name = (cost_centre_name or "").strip()
    if not name:
        raise HTTPException(status_code=400, detail="cost_centre_name is required")

    if mode == "master":
        if not master_id:
            raise HTTPException(status_code=400, detail="master_id is required for master mode")
        master_exists = (
            db.query(RetailMisMaster.id)
            .filter(
                RetailMisMaster.id == master_id,
                RetailMisMaster.company_id == company_id,
                RetailMisMaster.is_active == True,
            )
            .first()
        )
        if not master_exists:
            raise HTTPException(status_code=400, detail="master_id is invalid for this company")
    else:
        master_id = None

    row = (
        db.query(RetailMisCostCentreMapping)
        .filter(
            RetailMisCostCentreMapping.company_id == company_id,
            sqlfunc.lower(RetailMisCostCentreMapping.cost_centre_name) == name.lower(),
        )
        .first()
    )
    if not row:
        row = RetailMisCostCentreMapping(
            company_id=company_id,
            cost_centre_name=name,
            mode=mode,
            master_id=master_id,
        )
        db.add(row)
    else:
        row.cost_centre_name = name
        row.mode = mode
        row.master_id = master_id

    db.commit()
    db.refresh(row)
    return RetailMisMappingOut.model_validate(row).model_dump()


@router.delete("/mappings/{cost_centre_name}")
def delete_mapping(
    cost_centre_name: str,
    company_id: int,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator")),
):
    _ensure_company_exists(db, company_id)
    name = (cost_centre_name or "").strip()
    if not name:
        raise HTTPException(status_code=400, detail="cost_centre_name is required")
    db.query(RetailMisCostCentreMapping).filter(
        RetailMisCostCentreMapping.company_id == company_id,
        sqlfunc.lower(RetailMisCostCentreMapping.cost_centre_name) == name.lower(),
    ).delete(synchronize_session=False)
    db.commit()
    return {"ok": True}


@router.get("/connector-snapshot")
def list_connector_snapshot(
    company_id: int,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator", "viewer")),
):
    _ensure_company_exists(db, company_id)
    rows = (
        db.query(RetailMisConnectorSnapshot)
        .filter(RetailMisConnectorSnapshot.company_id == company_id)
        .order_by(sqlfunc.lower(RetailMisConnectorSnapshot.name), RetailMisConnectorSnapshot.id.asc())
        .all()
    )
    return [
        {
            **RetailMisSnapshotOut.model_validate(row).model_dump(),
            "dr_amount": _to_float(row.dr_amount),
            "cr_amount": _to_float(row.cr_amount),
            "net_amount": _to_float(row.net_amount),
        }
        for row in rows
    ]


@router.put("/connector-snapshot/bulk")
def replace_connector_snapshot_bulk(
    payload: RetailMisSnapshotBulkIn,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator")),
):
    _ensure_company_exists(db, payload.company_id)
    normalized_rows: list[RetailMisSnapshotIn] = []
    seen_names: set[str] = set()
    for row in payload.rows:
        name = row.name.strip()
        if not name:
            continue
        key = name.lower()
        if key in seen_names:
            continue
        seen_names.add(key)
        normalized_rows.append(
            RetailMisSnapshotIn(
                name=name,
                dr_amount=row.dr_amount,
                cr_amount=row.cr_amount,
                net_amount=row.net_amount,
                line_count=row.line_count,
                voucher_count=row.voucher_count,
                fetched_at=row.fetched_at,
            )
        )

    db.query(RetailMisConnectorSnapshot).filter(
        RetailMisConnectorSnapshot.company_id == payload.company_id
    ).delete(synchronize_session=False)
    if normalized_rows:
        db.bulk_save_objects(
            [
                RetailMisConnectorSnapshot(
                    company_id=payload.company_id,
                    name=row.name,
                    dr_amount=row.dr_amount,
                    cr_amount=row.cr_amount,
                    net_amount=row.net_amount,
                    line_count=row.line_count,
                    voucher_count=row.voucher_count,
                    fetched_at=row.fetched_at,
                )
                for row in normalized_rows
            ]
        )
    db.commit()
    return {"ok": True, "count": len(normalized_rows)}


@router.post("/import-audit")
def create_import_audit(
    payload: RetailMisImportAuditIn,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator")),
):
    _ensure_company_exists(db, payload.company_id)
    row = RetailMisImportAudit(
        company_id=payload.company_id,
        fetched_at=payload.fetched_at,
        selected_buckets=payload.selected_buckets,
        excess_action=payload.excess_action,
        imported_count=payload.imported_count,
        updated_count=payload.updated_count,
        removed_count=payload.removed_count,
        matched_kept_count=payload.matched_kept_count,
        selected_rows_count=payload.selected_rows_count,
        summary=payload.summary,
        triggered_by_user_id=current_user.id,
        triggered_by_username=current_user.username,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return RetailMisImportAuditOut.model_validate(row).model_dump()


@router.get("/import-audit")
def list_import_audit(
    company_id: int,
    page: int = 1,
    page_size: int = 20,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator", "viewer")),
):
    _ensure_company_exists(db, company_id)
    page = max(1, int(page or 1))
    page_size = max(1, min(200, int(page_size or 20)))
    q = db.query(RetailMisImportAudit).filter(RetailMisImportAudit.company_id == company_id)
    total = q.count()
    items = (
        q.order_by(RetailMisImportAudit.created_at.desc(), RetailMisImportAudit.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
        .all()
    )
    return {
        "total": total,
        "page": page,
        "page_size": page_size,
        "items": [RetailMisImportAuditOut.model_validate(item).model_dump() for item in items],
    }


def _structure_library_exists(
    db: Session,
    company_id: int,
    statement_type: str,
    main_category: str,
    sub_category: str | None,
    sub_sub_category: str | None,
    exclude_id: int | None = None,
) -> bool:
    q = db.query(RetailMisStructureLibraryItem.id).filter(
        RetailMisStructureLibraryItem.company_id == company_id,
        RetailMisStructureLibraryItem.statement_type == statement_type,
        sqlfunc.lower(RetailMisStructureLibraryItem.main_category) == main_category.lower(),
        sqlfunc.lower(sqlfunc.coalesce(RetailMisStructureLibraryItem.sub_category, "")) == (sub_category or "").lower(),
        sqlfunc.lower(sqlfunc.coalesce(RetailMisStructureLibraryItem.sub_sub_category, "")) == (sub_sub_category or "").lower(),
    )
    if exclude_id:
        q = q.filter(RetailMisStructureLibraryItem.id != exclude_id)
    return q.first() is not None


def _is_blank_text(value: Any) -> bool:
    return not str(value or "").strip()


def _main_category_row_filter(company_id: int, statement_type: str):
    return (
        RetailMisStructureLibraryItem.company_id == company_id,
        RetailMisStructureLibraryItem.statement_type == statement_type,
        sqlfunc.length(sqlfunc.trim(sqlfunc.coalesce(RetailMisStructureLibraryItem.sub_category, ""))) == 0,
        sqlfunc.length(sqlfunc.trim(sqlfunc.coalesce(RetailMisStructureLibraryItem.sub_sub_category, ""))) == 0,
    )


def _next_library_display_order(db: Session, company_id: int, statement_type: str) -> int:
    max_order = (
        db.query(sqlfunc.max(RetailMisStructureLibraryItem.display_order))
        .filter(
            RetailMisStructureLibraryItem.company_id == company_id,
            RetailMisStructureLibraryItem.statement_type == statement_type,
        )
        .scalar()
    )
    try:
        base = int(max_order or 0)
    except Exception:
        base = 0
    return base + 10


def _main_category_order_map(db: Session, company_id: int, statement_type: str) -> dict[str, int]:
    rows = (
        db.query(
            RetailMisStructureLibraryItem.main_category,
            RetailMisStructureLibraryItem.display_order,
            RetailMisStructureLibraryItem.id,
        )
        .filter(*_main_category_row_filter(company_id, statement_type))
        .order_by(
            RetailMisStructureLibraryItem.display_order.asc(),
            RetailMisStructureLibraryItem.id.asc(),
        )
        .all()
    )
    out: dict[str, int] = {}
    fallback_rank = 10
    for main_category, display_order, _id in rows:
        key = _normalize_key(main_category)
        if not key or key in out:
            continue
        try:
            out[key] = int(display_order or fallback_rank)
        except Exception:
            out[key] = fallback_rank
        fallback_rank += 10
    return out


def _main_category_display_order(db: Session, company_id: int, statement_type: str, main_category: str) -> int | None:
    target_key = _normalize_key(main_category)
    if not target_key:
        return None
    rows = (
        db.query(
            RetailMisStructureLibraryItem.display_order,
            RetailMisStructureLibraryItem.id,
        )
        .filter(*_main_category_row_filter(company_id, statement_type))
        .filter(sqlfunc.lower(RetailMisStructureLibraryItem.main_category) == target_key)
        .order_by(
            RetailMisStructureLibraryItem.display_order.asc(),
            RetailMisStructureLibraryItem.id.asc(),
        )
        .all()
    )
    if not rows:
        return None
    display_order = rows[0][0]
    try:
        return int(display_order or 0)
    except Exception:
        return 0


def _sync_library_children_display_order(db: Session, company_id: int, statement_type: str) -> None:
    db.flush()
    main_order = _main_category_order_map(db, company_id, statement_type)
    if not main_order:
        return
    rows = (
        db.query(RetailMisStructureLibraryItem)
        .filter(
            RetailMisStructureLibraryItem.company_id == company_id,
            RetailMisStructureLibraryItem.statement_type == statement_type,
            (
                sqlfunc.length(sqlfunc.trim(sqlfunc.coalesce(RetailMisStructureLibraryItem.sub_category, "")))
                + sqlfunc.length(sqlfunc.trim(sqlfunc.coalesce(RetailMisStructureLibraryItem.sub_sub_category, "")))
            )
            > 0,
        )
        .all()
    )
    for row in rows:
        rank = main_order.get(_normalize_key(row.main_category))
        if rank is None:
            continue
        row.display_order = int(rank)


def _sync_structure_display_order_to_main_category_rank(
    db: Session,
    company_id: int,
    statement_type: str,
) -> None:
    db.flush()
    main_order = _main_category_order_map(db, company_id, statement_type)
    if not main_order:
        return
    rows = (
        db.query(RetailMisStructureItem)
        .filter(
            RetailMisStructureItem.company_id == company_id,
            RetailMisStructureItem.statement_type == statement_type,
            RetailMisStructureItem.is_active == True,
        )
        .order_by(RetailMisStructureItem.display_order.asc(), RetailMisStructureItem.id.asc())
        .all()
    )
    if not rows:
        return

    sorted_rows = sorted(
        rows,
        key=lambda row: (
            main_order.get(_normalize_key(row.main_category), 10**9),
            int(row.display_order or 0),
            int(row.id or 0),
        ),
    )
    for idx, row in enumerate(sorted_rows, start=1):
        row.display_order = idx * 10


def _create_structure_order_audit(
    db: Session,
    company_id: int,
    statement_type: str,
    ordered_main_category_ids: list[int],
    action: str,
    note: str | None,
    current_user: Any,
) -> None:
    db.add(
        RetailMisStructureOrderAudit(
            company_id=company_id,
            statement_type=statement_type,
            action=(action or "manual_reorder").strip()[:60] or "manual_reorder",
            ordered_main_category_ids=[int(value) for value in ordered_main_category_ids],
            triggered_by_user_id=getattr(current_user, "id", None),
            triggered_by_username=getattr(current_user, "username", None),
            note=(note or "").strip() or None,
        )
    )


@router.get("/structure-library")
def list_structure_library(
    company_id: int,
    statement_type: Optional[Literal["profit_loss", "balance_sheet"]] = None,
    include_inactive: bool = Query(True),
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator", "viewer")),
):
    _ensure_company_exists(db, company_id)
    _ensure_library_order_schema(db)
    _seed_structure_library_defaults(db, company_id)

    q = db.query(RetailMisStructureLibraryItem).filter(RetailMisStructureLibraryItem.company_id == company_id)
    if statement_type:
        q = q.filter(RetailMisStructureLibraryItem.statement_type == statement_type)
    if not include_inactive:
        q = q.filter(RetailMisStructureLibraryItem.is_active == True)
    rows = (
        q.order_by(
            RetailMisStructureLibraryItem.statement_type.asc(),
            RetailMisStructureLibraryItem.display_order.asc(),
            sqlfunc.lower(RetailMisStructureLibraryItem.main_category).asc(),
            sqlfunc.lower(sqlfunc.coalesce(RetailMisStructureLibraryItem.sub_category, "")).asc(),
            sqlfunc.lower(sqlfunc.coalesce(RetailMisStructureLibraryItem.sub_sub_category, "")).asc(),
            RetailMisStructureLibraryItem.id.asc(),
        )
        .all()
    )
    return [RetailMisStructureLibraryOut.model_validate(row).model_dump() for row in rows]


@router.post("/structure-library")
def create_structure_library_item(
    company_id: int,
    payload: RetailMisStructureLibraryIn,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator")),
):
    _ensure_company_exists(db, company_id)
    _ensure_library_order_schema(db)
    _seed_structure_library_defaults(db, company_id)

    main_category = payload.main_category.strip()
    sub_category = (payload.sub_category or "").strip() or None
    sub_sub_category = (payload.sub_sub_category or "").strip() or None
    if sub_sub_category and not sub_category:
        raise HTTPException(status_code=400, detail="Sub category is required when Sub Sub category is provided.")
    is_main_row = _is_blank_text(sub_category) and _is_blank_text(sub_sub_category)

    if _structure_library_exists(
        db,
        company_id=company_id,
        statement_type=payload.statement_type,
        main_category=main_category,
        sub_category=sub_category,
        sub_sub_category=sub_sub_category,
    ):
        raise HTTPException(status_code=400, detail="Library entry already exists.")

    if is_main_row:
        display_order = (
            int(payload.display_order)
            if payload.display_order is not None
            else _next_library_display_order(db, company_id, payload.statement_type)
        )
    else:
        parent_order = _main_category_display_order(db, company_id, payload.statement_type, main_category)
        display_order = int(parent_order if parent_order is not None else _next_library_display_order(db, company_id, payload.statement_type))

    row = RetailMisStructureLibraryItem(
        company_id=company_id,
        statement_type=payload.statement_type,
        main_category=main_category,
        sub_category=sub_category,
        sub_sub_category=sub_sub_category,
        display_order=max(0, int(display_order or 0)),
        is_active=bool(payload.is_active),
    )
    db.add(row)
    if is_main_row:
        _sync_library_children_display_order(db, company_id, payload.statement_type)
        _sync_structure_display_order_to_main_category_rank(db, company_id, payload.statement_type)
    db.commit()
    db.refresh(row)
    return RetailMisStructureLibraryOut.model_validate(row).model_dump()


@router.put("/structure-library/{library_id}")
def update_structure_library_item(
    library_id: int,
    payload: RetailMisStructureLibraryUpdateIn,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator")),
):
    _ensure_library_order_schema(db)
    row = (
        db.query(RetailMisStructureLibraryItem)
        .filter(RetailMisStructureLibraryItem.id == library_id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Structure library row not found.")

    main_category = payload.main_category.strip()
    sub_category = (payload.sub_category or "").strip() or None
    sub_sub_category = (payload.sub_sub_category or "").strip() or None
    is_main_row = _is_blank_text(sub_category) and _is_blank_text(sub_sub_category)
    if sub_sub_category and not sub_category:
        raise HTTPException(status_code=400, detail="Sub category is required when Sub Sub category is provided.")

    if _structure_library_exists(
        db,
        company_id=row.company_id,
        statement_type=row.statement_type,
        main_category=main_category,
        sub_category=sub_category,
        sub_sub_category=sub_sub_category,
        exclude_id=row.id,
    ):
        raise HTTPException(status_code=400, detail="Library entry already exists.")

    row.main_category = main_category
    row.sub_category = sub_category
    row.sub_sub_category = sub_sub_category
    if is_main_row:
        if payload.display_order is not None:
            row.display_order = max(0, int(payload.display_order or 0))
        elif int(row.display_order or 0) <= 0:
            row.display_order = _next_library_display_order(db, row.company_id, row.statement_type)
    else:
        parent_order = _main_category_display_order(db, row.company_id, row.statement_type, main_category)
        if parent_order is not None:
            row.display_order = int(parent_order)
        elif int(row.display_order or 0) <= 0:
            row.display_order = _next_library_display_order(db, row.company_id, row.statement_type)
    row.is_active = bool(payload.is_active)
    _sync_library_children_display_order(db, row.company_id, row.statement_type)
    _sync_structure_display_order_to_main_category_rank(db, row.company_id, row.statement_type)
    db.commit()
    db.refresh(row)
    return RetailMisStructureLibraryOut.model_validate(row).model_dump()


@router.put("/structure-library/{library_id}/status")
def update_structure_library_status(
    library_id: int,
    payload: RetailMisStructureLibraryStatusIn,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator")),
):
    _ensure_library_order_schema(db)
    row = (
        db.query(RetailMisStructureLibraryItem)
        .filter(RetailMisStructureLibraryItem.id == library_id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Structure library row not found.")
    row.is_active = bool(payload.is_active)
    db.commit()
    db.refresh(row)
    return RetailMisStructureLibraryOut.model_validate(row).model_dump()


@router.delete("/structure-library/{library_id}")
def delete_structure_library_item(
    library_id: int,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator")),
):
    _ensure_library_order_schema(db)
    row = (
        db.query(RetailMisStructureLibraryItem)
        .filter(RetailMisStructureLibraryItem.id == library_id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Structure library row not found.")
    db.delete(row)
    db.commit()
    return {"ok": True}


@router.put("/structure-library/reorder-main/order")
def reorder_main_categories(
    payload: RetailMisStructureLibraryReorderIn,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator")),
):
    _ensure_company_exists(db, payload.company_id)
    _ensure_library_order_schema(db)
    _ensure_library_order_audit_schema(db)
    _seed_structure_library_defaults(db, payload.company_id)

    main_rows = (
        db.query(RetailMisStructureLibraryItem)
        .filter(*_main_category_row_filter(payload.company_id, payload.statement_type))
        .order_by(
            RetailMisStructureLibraryItem.display_order.asc(),
            RetailMisStructureLibraryItem.id.asc(),
        )
        .all()
    )
    if not main_rows:
        return {"ok": True, "count": 0, "ordered_main_category_ids": []}

    by_id = {int(row.id): row for row in main_rows}
    existing_ids = [int(row.id) for row in main_rows]
    seen: set[int] = set()
    requested_ids: list[int] = []
    for raw in payload.ordered_main_category_ids:
        try:
            value = int(raw)
        except Exception:
            continue
        if value in seen:
            continue
        seen.add(value)
        if value in by_id:
            requested_ids.append(value)
    ordered_ids = requested_ids + [row_id for row_id in existing_ids if row_id not in seen]

    for idx, row_id in enumerate(ordered_ids, start=1):
        row = by_id[row_id]
        row.display_order = idx * 10

    _sync_library_children_display_order(db, payload.company_id, payload.statement_type)
    if payload.sync_structure_order:
        _sync_structure_display_order_to_main_category_rank(db, payload.company_id, payload.statement_type)

    _create_structure_order_audit(
        db=db,
        company_id=payload.company_id,
        statement_type=payload.statement_type,
        ordered_main_category_ids=ordered_ids,
        action=(payload.action or "manual_reorder"),
        note=payload.note,
        current_user=current_user,
    )
    db.commit()
    return {"ok": True, "count": len(ordered_ids), "ordered_main_category_ids": ordered_ids}


@router.get("/structure-library/reorder-main/audit")
def list_main_category_reorder_audit(
    company_id: int,
    statement_type: Optional[Literal["profit_loss", "balance_sheet"]] = None,
    page: int = 1,
    page_size: int = 20,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator", "viewer")),
):
    _ensure_company_exists(db, company_id)
    _ensure_library_order_audit_schema(db)
    page = max(1, int(page or 1))
    page_size = max(1, min(100, int(page_size or 20)))
    q = db.query(RetailMisStructureOrderAudit).filter(RetailMisStructureOrderAudit.company_id == company_id)
    if statement_type:
        q = q.filter(RetailMisStructureOrderAudit.statement_type == statement_type)
    total = q.count()
    rows = (
        q.order_by(RetailMisStructureOrderAudit.created_at.desc(), RetailMisStructureOrderAudit.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
        .all()
    )
    return {
        "total": total,
        "page": page,
        "page_size": page_size,
        "items": [RetailMisStructureOrderAuditOut.model_validate(row).model_dump() for row in rows],
    }


@router.get("/structure")
def list_structure(
    company_id: int,
    statement_type: Optional[Literal["profit_loss", "balance_sheet"]] = None,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator", "viewer")),
):
    _ensure_company_exists(db, company_id)
    _ensure_library_order_schema(db)
    q = db.query(RetailMisStructureItem).filter(
        RetailMisStructureItem.company_id == company_id,
        RetailMisStructureItem.is_active == True,
    )
    if statement_type:
        q = q.filter(RetailMisStructureItem.statement_type == statement_type)
    rows = (
        q.order_by(
            RetailMisStructureItem.statement_type.asc(),
            RetailMisStructureItem.display_order.asc(),
            sqlfunc.lower(RetailMisStructureItem.main_category).asc(),
            RetailMisStructureItem.id.asc(),
        )
        .all()
    )
    rank_cache: dict[str, dict[str, int]] = {}

    def _main_rank(statement: str, main_category: str) -> int:
        if statement not in rank_cache:
            rank_cache[statement] = _main_category_order_map(db, company_id, statement)
        return rank_cache[statement].get(_normalize_key(main_category), 10**9)

    sorted_rows = sorted(
        rows,
        key=lambda row: (
            row.statement_type,
            _main_rank(row.statement_type, row.main_category),
            int(row.display_order or 0),
            _normalize_key(row.main_category),
            int(row.id or 0),
        ),
    )
    return [RetailMisStructureOut.model_validate(row).model_dump() for row in sorted_rows]


def _resolve_structure_identifier(
    db: Session,
    company_id: int,
    statement_type: str,
    main_category: str,
    sub_category: str | None,
    sub_sub_category: str | None,
    preferred_identifier: str | None = None,
    exclude_id: int | None = None,
) -> str:
    preferred = (preferred_identifier or "").strip()
    base = preferred or _build_identifier(statement_type, main_category, sub_category, sub_sub_category)
    if not base:
        raise HTTPException(status_code=400, detail="Unable to generate identifier. Provide a valid category name.")

    def _exists(identifier: str) -> bool:
        q = db.query(RetailMisStructureItem.id).filter(
            RetailMisStructureItem.company_id == company_id,
            RetailMisStructureItem.is_active == True,
            sqlfunc.lower(RetailMisStructureItem.identifier) == identifier.lower(),
        )
        if exclude_id:
            q = q.filter(RetailMisStructureItem.id != exclude_id)
        return q.first() is not None

    if preferred:
        if _exists(base):
            raise HTTPException(status_code=400, detail=f'Identifier "{base}" already exists.')
        return base

    if not _exists(base):
        return base

    seq = 2
    while seq < 10000:
        candidate = f"{base}_{seq}"
        if len(candidate) > 160:
            candidate = candidate[:160]
        if not _exists(candidate):
            return candidate
        seq += 1
    raise HTTPException(status_code=400, detail="Unable to generate unique identifier.")


@router.post("/structure")
def create_structure_item(
    company_id: int,
    payload: RetailMisStructureIn,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator")),
):
    _ensure_company_exists(db, company_id)
    expression = (payload.expression or "").strip() or None
    if payload.is_calculated and not expression:
        raise HTTPException(status_code=400, detail="Expression is required for calculated rows.")
    if not payload.is_calculated:
        expression = None

    identifier = _resolve_structure_identifier(
        db,
        company_id=company_id,
        statement_type=payload.statement_type,
        main_category=payload.main_category,
        sub_category=payload.sub_category,
        sub_sub_category=payload.sub_sub_category,
        preferred_identifier=payload.identifier,
    )

    row = RetailMisStructureItem(
        company_id=company_id,
        statement_type=payload.statement_type,
        main_category=payload.main_category.strip(),
        sub_category=(payload.sub_category or "").strip() or None,
        sub_sub_category=(payload.sub_sub_category or "").strip() or None,
        identifier=identifier,
        is_calculated=payload.is_calculated,
        expression=expression,
        display_order=int(payload.display_order or 0),
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return RetailMisStructureOut.model_validate(row).model_dump()


@router.put("/structure/{structure_id}")
def update_structure_item(
    structure_id: int,
    payload: RetailMisStructureIn,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator")),
):
    row = (
        db.query(RetailMisStructureItem)
        .filter(RetailMisStructureItem.id == structure_id, RetailMisStructureItem.is_active == True)
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="MIS structure row not found.")

    expression = (payload.expression or "").strip() or None
    if payload.is_calculated and not expression:
        raise HTTPException(status_code=400, detail="Expression is required for calculated rows.")
    if not payload.is_calculated:
        expression = None

    identifier = _resolve_structure_identifier(
        db,
        company_id=row.company_id,
        statement_type=payload.statement_type,
        main_category=payload.main_category,
        sub_category=payload.sub_category,
        sub_sub_category=payload.sub_sub_category,
        preferred_identifier=payload.identifier,
        exclude_id=row.id,
    )

    row.statement_type = payload.statement_type
    row.main_category = payload.main_category.strip()
    row.sub_category = (payload.sub_category or "").strip() or None
    row.sub_sub_category = (payload.sub_sub_category or "").strip() or None
    row.identifier = identifier
    row.is_calculated = payload.is_calculated
    row.expression = expression
    row.display_order = int(payload.display_order or 0)
    db.commit()
    db.refresh(row)
    return RetailMisStructureOut.model_validate(row).model_dump()


@router.delete("/structure/{structure_id}")
def delete_structure_item(
    structure_id: int,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator")),
):
    row = (
        db.query(RetailMisStructureItem)
        .filter(RetailMisStructureItem.id == structure_id, RetailMisStructureItem.is_active == True)
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="MIS structure row not found.")
    row.is_active = False
    db.query(RetailMisLedgerMapping).filter(
        RetailMisLedgerMapping.company_id == row.company_id,
        sqlfunc.lower(RetailMisLedgerMapping.identifier) == row.identifier.lower(),
    ).delete(synchronize_session=False)
    db.commit()
    return {"ok": True}


@router.get("/ledgers")
def list_ledgers(
    company_id: int,
    search: Optional[str] = None,
    primary_groups: Optional[str] = Query(None, description="Comma-separated primary groups filter"),
    page: int = 1,
    page_size: int = 500,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator", "viewer")),
):
    _ensure_company_exists(db, company_id)
    page = max(1, int(page or 1))
    page_size = max(1, min(5000, int(page_size or 500)))
    q = db.query(RetailMisLedger).filter(RetailMisLedger.company_id == company_id)
    if search:
        q = q.filter(RetailMisLedger.name.ilike(f"%{search.strip()}%"))
    requested_groups = {_normalize_group_key(group) for group in _parse_csv_values(primary_groups)}
    requested_groups.discard("")
    parent_by_key, display_by_key = _build_group_parent_index(db, company_id)

    if requested_groups:
        all_rows = q.order_by(sqlfunc.lower(RetailMisLedger.name), RetailMisLedger.id.asc()).all()
        filtered_rows = [
            row
            for row in all_rows
            if _normalize_group_key(
                _resolve_primary_group(row.primary_group, row.parent, parent_by_key, display_by_key)
            )
            in requested_groups
        ]
        total = len(filtered_rows)
        start = (page - 1) * page_size
        end = start + page_size
        rows = filtered_rows[start:end]
    else:
        total = q.count()
        rows = (
            q.order_by(sqlfunc.lower(RetailMisLedger.name), RetailMisLedger.id.asc())
            .offset((page - 1) * page_size)
            .limit(page_size)
            .all()
        )
    return {
        "total": total,
        "page": page,
        "page_size": page_size,
        "items": [
            {
                "id": int(row.id),
                "name": row.name,
                "parent": row.parent,
                "primary_group": _resolve_primary_group(row.primary_group, row.parent, parent_by_key, display_by_key)
                or None,
                "is_revenue": bool(row.is_revenue),
                "opening_balance": _to_float(row.opening_balance),
                "closing_balance": _to_float(row.closing_balance),
                "source_kind": row.source_kind or "connector",
            }
            for row in rows
        ],
    }


@router.get("/ledgers/connectors")
def list_connector_ledgers(
    company_id: int,
    search: Optional[str] = None,
    primary_groups: Optional[str] = Query(None, description="Comma-separated primary groups filter"),
    page: int = 1,
    page_size: int = 500,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator", "viewer")),
):
    _ensure_company_exists(db, company_id)
    page = max(1, int(page or 1))
    page_size = max(1, min(5000, int(page_size or 500)))
    q = db.query(LedgerMaster).filter(LedgerMaster.company_id == company_id)
    if search:
        q = q.filter(LedgerMaster.name.ilike(f"%{search.strip()}%"))
    requested_groups = {_normalize_group_key(group) for group in _parse_csv_values(primary_groups)}
    requested_groups.discard("")

    parent_by_key, display_by_key = _build_group_parent_index(db, company_id)
    ordered_query = q.order_by(sqlfunc.lower(LedgerMaster.name), LedgerMaster.id.asc())

    if requested_groups:
        all_rows = ordered_query.all()
        filtered_rows = [
            row
            for row in all_rows
            if _normalize_group_key(
                _resolve_primary_group(row.primary_group, row.parent, parent_by_key, display_by_key)
            )
            in requested_groups
        ]
        total = len(filtered_rows)
        start = (page - 1) * page_size
        end = start + page_size
        rows = filtered_rows[start:end]
    else:
        total = q.count()
        rows = ordered_query.offset((page - 1) * page_size).limit(page_size).all()

    return {
        "total": total,
        "page": page,
        "page_size": page_size,
        "items": [
            {
                "id": int(row.id),
                "name": row.name,
                "parent": row.parent,
                "primary_group": _resolve_primary_group(row.primary_group, row.parent, parent_by_key, display_by_key)
                or None,
                "is_revenue": bool(row.is_revenue),
                "opening_balance": _to_float(row.opening_balance),
                "closing_balance": _to_float(row.closing_balance),
            }
            for row in rows
        ],
    }


@router.put("/ledgers/bulk")
def replace_ledgers_bulk(
    payload: RetailMisLedgerBulkIn,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator")),
):
    _ensure_company_exists(db, payload.company_id)

    normalized_rows: list[RetailMisLedgerIn] = []
    seen_names: set[str] = set()
    for row in payload.rows:
        name = row.name.strip()
        if not name:
            continue
        key = name.lower()
        if key in seen_names:
            continue
        seen_names.add(key)
        normalized_rows.append(
            RetailMisLedgerIn(
                name=name,
                parent=(row.parent or "").strip() or None,
                primary_group=(row.primary_group or "").strip() or None,
                is_revenue=bool(row.is_revenue),
                opening_balance=row.opening_balance,
                closing_balance=row.closing_balance,
                source_kind=row.source_kind,
            )
        )

    db.query(RetailMisLedger).filter(RetailMisLedger.company_id == payload.company_id).delete(
        synchronize_session=False
    )
    if normalized_rows:
        db.bulk_save_objects(
            [
                RetailMisLedger(
                    company_id=payload.company_id,
                    name=row.name,
                    parent=row.parent,
                    primary_group=row.primary_group,
                    is_revenue=row.is_revenue,
                    opening_balance=row.opening_balance,
                    closing_balance=row.closing_balance,
                    source_kind=row.source_kind,
                )
                for row in normalized_rows
            ]
        )

    valid_names = {row.name.lower() for row in normalized_rows}
    if valid_names:
        mapping_rows = (
            db.query(RetailMisLedgerMapping)
            .filter(RetailMisLedgerMapping.company_id == payload.company_id)
            .all()
        )
        for map_row in mapping_rows:
            if _normalize_key(map_row.ledger_name) not in valid_names:
                db.delete(map_row)
    else:
        db.query(RetailMisLedgerMapping).filter(
            RetailMisLedgerMapping.company_id == payload.company_id
        ).delete(synchronize_session=False)
    db.commit()
    return {"ok": True, "count": len(normalized_rows)}


@router.get("/ledger-connector-snapshot")
def list_ledger_connector_snapshot(
    company_id: int,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator", "viewer")),
):
    _ensure_company_exists(db, company_id)
    rows = (
        db.query(RetailMisLedgerConnectorSnapshot)
        .filter(RetailMisLedgerConnectorSnapshot.company_id == company_id)
        .order_by(sqlfunc.lower(RetailMisLedgerConnectorSnapshot.name), RetailMisLedgerConnectorSnapshot.id.asc())
        .all()
    )
    return [
        {
            **RetailMisLedgerSnapshotOut.model_validate(row).model_dump(),
            "opening_balance": _to_float(row.opening_balance),
            "closing_balance": _to_float(row.closing_balance),
        }
        for row in rows
    ]


@router.put("/ledger-connector-snapshot/bulk")
def replace_ledger_connector_snapshot_bulk(
    payload: RetailMisLedgerSnapshotBulkIn,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator")),
):
    _ensure_company_exists(db, payload.company_id)
    normalized_rows: list[RetailMisLedgerSnapshotIn] = []
    seen_names: set[str] = set()
    for row in payload.rows:
        name = row.name.strip()
        if not name:
            continue
        key = name.lower()
        if key in seen_names:
            continue
        seen_names.add(key)
        normalized_rows.append(
            RetailMisLedgerSnapshotIn(
                name=name,
                parent=(row.parent or "").strip() or None,
                primary_group=(row.primary_group or "").strip() or None,
                is_revenue=bool(row.is_revenue),
                opening_balance=row.opening_balance,
                closing_balance=row.closing_balance,
                fetched_at=row.fetched_at,
            )
        )

    db.query(RetailMisLedgerConnectorSnapshot).filter(
        RetailMisLedgerConnectorSnapshot.company_id == payload.company_id
    ).delete(synchronize_session=False)
    if normalized_rows:
        db.bulk_save_objects(
            [
                RetailMisLedgerConnectorSnapshot(
                    company_id=payload.company_id,
                    name=row.name,
                    parent=row.parent,
                    primary_group=row.primary_group,
                    is_revenue=row.is_revenue,
                    opening_balance=row.opening_balance,
                    closing_balance=row.closing_balance,
                    fetched_at=row.fetched_at,
                )
                for row in normalized_rows
            ]
        )
    db.commit()
    return {"ok": True, "count": len(normalized_rows)}


@router.get("/ledger-mappings")
def list_ledger_mappings(
    company_id: int,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator", "viewer")),
):
    _ensure_company_exists(db, company_id)
    rows = (
        db.query(RetailMisLedgerMapping)
        .filter(RetailMisLedgerMapping.company_id == company_id)
        .order_by(sqlfunc.lower(RetailMisLedgerMapping.ledger_name), RetailMisLedgerMapping.id.asc())
        .all()
    )
    return [RetailMisLedgerMappingOut.model_validate(row).model_dump() for row in rows]


def _valid_structure_identifiers(db: Session, company_id: int) -> set[str]:
    rows = (
        db.query(RetailMisStructureItem.identifier)
        .filter(
            RetailMisStructureItem.company_id == company_id,
            RetailMisStructureItem.is_active == True,
            RetailMisStructureItem.is_calculated == False,
        )
        .all()
    )
    return {_normalize_key(identifier) for (identifier,) in rows}


def _valid_retail_ledger_names(db: Session, company_id: int) -> set[str]:
    rows = (
        db.query(RetailMisLedger.name)
        .filter(RetailMisLedger.company_id == company_id)
        .all()
    )
    return {_normalize_key(name) for (name,) in rows}


@router.put("/ledger-mappings/bulk")
def replace_ledger_mappings_bulk(
    payload: RetailMisLedgerMappingBulkIn,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator")),
):
    _ensure_company_exists(db, payload.company_id)
    valid_identifiers = _valid_structure_identifiers(db, payload.company_id)
    if not valid_identifiers:
        raise HTTPException(status_code=400, detail="No MIS structure identifiers available for mapping.")
    valid_ledgers = _valid_retail_ledger_names(db, payload.company_id)
    if not valid_ledgers:
        raise HTTPException(status_code=400, detail="No Retail MIS ledgers available. Fetch ledgers first.")

    normalized_rows: list[RetailMisLedgerMappingIn] = []
    seen_ledgers: set[str] = set()
    invalid_identifiers: set[str] = set()
    invalid_ledgers: set[str] = set()
    for row in payload.rows:
        ledger_name = row.ledger_name.strip()
        identifier = row.identifier.strip()
        if not ledger_name or not identifier:
            continue
        ledger_key = ledger_name.lower()
        if ledger_key in seen_ledgers:
            continue
        seen_ledgers.add(ledger_key)
        if _normalize_key(ledger_name) not in valid_ledgers:
            invalid_ledgers.add(ledger_name)
            continue
        if _normalize_key(identifier) not in valid_identifiers:
            invalid_identifiers.add(identifier)
            continue
        normalized_rows.append(
            RetailMisLedgerMappingIn(
                ledger_name=ledger_name,
                identifier=identifier,
            )
        )

    if invalid_identifiers:
        raise HTTPException(
            status_code=400,
            detail=f"Invalid identifier(s): {sorted(invalid_identifiers)}. Use non-calculated MIS identifiers only.",
        )
    if invalid_ledgers:
        raise HTTPException(
            status_code=400,
            detail=f"Invalid ledger(s): {sorted(invalid_ledgers)}. Fetch ledgers into Retail MIS and retry.",
        )

    db.query(RetailMisLedgerMapping).filter(RetailMisLedgerMapping.company_id == payload.company_id).delete(
        synchronize_session=False
    )
    if normalized_rows:
        db.bulk_save_objects(
            [
                RetailMisLedgerMapping(
                    company_id=payload.company_id,
                    ledger_name=row.ledger_name,
                    identifier=row.identifier,
                )
                for row in normalized_rows
            ]
        )
    db.commit()
    return {"ok": True, "count": len(normalized_rows)}


@router.put("/ledger-mappings/{ledger_name}")
def upsert_ledger_mapping(
    ledger_name: str,
    company_id: int,
    identifier: str,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator")),
):
    _ensure_company_exists(db, company_id)
    clean_ledger = (ledger_name or "").strip()
    clean_identifier = (identifier or "").strip()
    if not clean_ledger:
        raise HTTPException(status_code=400, detail="ledger_name is required")
    if not clean_identifier:
        raise HTTPException(status_code=400, detail="identifier is required")

    valid_identifiers = _valid_structure_identifiers(db, company_id)
    if _normalize_key(clean_identifier) not in valid_identifiers:
        raise HTTPException(status_code=400, detail="Invalid identifier. Use non-calculated MIS identifiers only.")
    valid_ledgers = _valid_retail_ledger_names(db, company_id)
    if _normalize_key(clean_ledger) not in valid_ledgers:
        raise HTTPException(status_code=400, detail="Invalid ledger. Fetch ledgers into Retail MIS and retry.")

    row = (
        db.query(RetailMisLedgerMapping)
        .filter(
            RetailMisLedgerMapping.company_id == company_id,
            sqlfunc.lower(RetailMisLedgerMapping.ledger_name) == clean_ledger.lower(),
        )
        .first()
    )
    if not row:
        row = RetailMisLedgerMapping(
            company_id=company_id,
            ledger_name=clean_ledger,
            identifier=clean_identifier,
        )
        db.add(row)
    else:
        row.ledger_name = clean_ledger
        row.identifier = clean_identifier
    db.commit()
    db.refresh(row)
    return RetailMisLedgerMappingOut.model_validate(row).model_dump()


@router.delete("/ledger-mappings/{ledger_name}")
def delete_ledger_mapping(
    ledger_name: str,
    company_id: int,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator")),
):
    _ensure_company_exists(db, company_id)
    clean_ledger = (ledger_name or "").strip()
    if not clean_ledger:
        raise HTTPException(status_code=400, detail="ledger_name is required")
    db.query(RetailMisLedgerMapping).filter(
        RetailMisLedgerMapping.company_id == company_id,
        sqlfunc.lower(RetailMisLedgerMapping.ledger_name) == clean_ledger.lower(),
    ).delete(synchronize_session=False)
    db.commit()
    return {"ok": True}


@router.get("/dependency-check")
def dependency_check(
    company_id: int,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator", "viewer")),
):
    _ensure_company_exists(db, company_id)
    result = _compute_dependency_status(db, company_id)
    return {
        **result,
        "unmapped_names": result["unmapped_names"][:100],
        "invalid_mapping_names": result["invalid_mapping_names"][:100],
    }


@router.get("/reports/run")
def run_retail_mis_report(
    company_id: int,
    report_type: Literal["store", "consolidated", "branch", "category", "stock-ageing"] = Query("store"),
    include_allocable: bool = Query(True),
    max_rows: int = Query(5000),
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator", "viewer")),
):
    _ensure_company_exists(db, company_id)
    max_rows = max(100, min(50000, int(max_rows or 5000)))

    dependency = _compute_dependency_status(db, company_id)
    if dependency["has_blockers"]:
        dep_public = {
            **dependency,
            "unmapped_names": dependency["unmapped_names"][:100],
            "invalid_mapping_names": dependency["invalid_mapping_names"][:100],
        }
        raise HTTPException(
            status_code=400,
            detail={
                "message": "Resolve mapping dependencies before running Retail MIS reports.",
                "dependency": dep_public,
            },
        )

    cost_centres = (
        db.query(RetailMisCostCentre)
        .filter(RetailMisCostCentre.company_id == company_id)
        .all()
    )
    mappings = (
        db.query(RetailMisCostCentreMapping)
        .filter(RetailMisCostCentreMapping.company_id == company_id)
        .all()
    )
    masters = (
        db.query(RetailMisMaster)
        .filter(RetailMisMaster.company_id == company_id, RetailMisMaster.is_active == True)
        .all()
    )
    mapping_by_name = {_normalize_key(row.cost_centre_name): row for row in mappings}
    master_by_id = {row.id: row for row in masters}

    mapped_entries: list[dict[str, Any]] = []
    allocable_entries: list[dict[str, Any]] = []
    for row in cost_centres:
        base = {
            "cost_centre_name": row.name,
            "dr_amount": _to_float(row.dr_amount),
            "cr_amount": _to_float(row.cr_amount),
            "net_amount": _to_float(row.net_amount),
            "line_count": int(row.line_count or 0),
            "voucher_count": int(row.voucher_count or 0),
            "source_kind": row.source_kind or "connector",
        }
        mapping = mapping_by_name.get(_normalize_key(row.name))
        if not mapping:
            continue
        if mapping.mode == "allocable":
            allocable_entries.append(base)
            continue
        master = master_by_id.get(int(mapping.master_id or 0))
        if not master:
            continue
        mapped_entries.append(
            {
                **base,
                "master_id": int(master.id),
                "store_code": master.store_code,
                "store_name": master.store_name,
                "type": master.type,
                "category": master.category,
                "state": master.state,
                "city": master.city,
            }
        )

    def _finalize_rows(raw_rows: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], dict[str, Any]]:
        report_totals = _new_totals()
        for row in raw_rows:
            report_totals["cost_centre_count"] = int(report_totals["cost_centre_count"]) + int(
                row.get("cost_centre_count") or 0
            )
            _add_to_totals(report_totals, row)
        truncated = len(raw_rows) > max_rows
        rows_out = raw_rows[:max_rows]
        return rows_out, {
            "row_count": len(raw_rows),
            "truncated": truncated,
            "max_rows": max_rows,
            "totals": report_totals,
        }

    notes: list[str] = []
    columns: list[dict[str, str]]
    rows: list[dict[str, Any]] = []

    if report_type == "store":
        buckets: dict[int, dict[str, Any]] = {}
        for entry in mapped_entries:
            if _normalize_key(entry.get("type")) not in {"retail", "franchise"}:
                continue
            key = int(entry["master_id"])
            bucket = buckets.get(key)
            if not bucket:
                bucket = {
                    "store_code": entry.get("store_code"),
                    "store_name": entry.get("store_name"),
                    "type": entry.get("type"),
                    "category": entry.get("category"),
                    "state": entry.get("state"),
                    "city": entry.get("city"),
                    **_new_totals(),
                }
                buckets[key] = bucket
            bucket["cost_centre_count"] = int(bucket["cost_centre_count"]) + 1
            _add_to_totals(bucket, entry)

        rows = sorted(buckets.values(), key=lambda row: (_normalize_key(row.get("store_name")), _normalize_key(row.get("store_code"))))
        if include_allocable and allocable_entries:
            alloc_row = {
                "store_code": "-",
                "store_name": "Allocable (Unassigned)",
                "type": "Allocable",
                "category": "-",
                "state": "-",
                "city": "-",
                **_new_totals(),
            }
            for entry in allocable_entries:
                alloc_row["cost_centre_count"] = int(alloc_row["cost_centre_count"]) + 1
                _add_to_totals(alloc_row, entry)
            rows.append(alloc_row)
            notes.append("Allocable cost centres are grouped separately.")

        columns = [
            {"key": "store_code", "label": "Store Code"},
            {"key": "store_name", "label": "Store Name"},
            {"key": "type", "label": "Type"},
            {"key": "category", "label": "Category"},
            {"key": "state", "label": "State"},
            {"key": "city", "label": "City"},
            {"key": "cost_centre_count", "label": "Cost Centres"},
            {"key": "dr_amount", "label": "Dr Amount"},
            {"key": "cr_amount", "label": "Cr Amount"},
            {"key": "net_amount", "label": "Net Amount"},
            {"key": "line_count", "label": "Lines"},
            {"key": "voucher_count", "label": "Vouchers"},
        ]
    elif report_type == "consolidated":
        buckets: dict[str, dict[str, Any]] = {}
        for entry in mapped_entries:
            segment = str(entry.get("type") or "Unknown").strip() or "Unknown"
            key = _normalize_key(segment)
            bucket = buckets.get(key)
            if not bucket:
                bucket = {"segment": segment, **_new_totals()}
                buckets[key] = bucket
            bucket["cost_centre_count"] = int(bucket["cost_centre_count"]) + 1
            _add_to_totals(bucket, entry)

        rows = sorted(buckets.values(), key=lambda row: _normalize_key(row.get("segment")))
        if include_allocable and allocable_entries:
            alloc_row = {"segment": "Allocable", **_new_totals()}
            for entry in allocable_entries:
                alloc_row["cost_centre_count"] = int(alloc_row["cost_centre_count"]) + 1
                _add_to_totals(alloc_row, entry)
            rows.append(alloc_row)
            notes.append("Allocable cost centres are included as a separate segment.")

        columns = [
            {"key": "segment", "label": "Segment"},
            {"key": "cost_centre_count", "label": "Cost Centres"},
            {"key": "dr_amount", "label": "Dr Amount"},
            {"key": "cr_amount", "label": "Cr Amount"},
            {"key": "net_amount", "label": "Net Amount"},
            {"key": "line_count", "label": "Lines"},
            {"key": "voucher_count", "label": "Vouchers"},
        ]
    elif report_type == "branch":
        buckets: dict[str, dict[str, Any]] = {}
        for entry in mapped_entries:
            key = "|".join(
                [
                    str(entry.get("state") or "").strip(),
                    str(entry.get("city") or "").strip(),
                    str(entry.get("store_code") or "").strip(),
                    str(entry.get("store_name") or "").strip(),
                ]
            )
            bucket = buckets.get(key)
            if not bucket:
                bucket = {
                    "state": entry.get("state"),
                    "city": entry.get("city"),
                    "store_code": entry.get("store_code"),
                    "store_name": entry.get("store_name"),
                    "type": entry.get("type"),
                    "category": entry.get("category"),
                    **_new_totals(),
                }
                buckets[key] = bucket
            bucket["cost_centre_count"] = int(bucket["cost_centre_count"]) + 1
            _add_to_totals(bucket, entry)

        rows = sorted(
            buckets.values(),
            key=lambda row: (
                _normalize_key(row.get("state")),
                _normalize_key(row.get("city")),
                _normalize_key(row.get("store_name")),
            ),
        )
        columns = [
            {"key": "state", "label": "State"},
            {"key": "city", "label": "City"},
            {"key": "store_code", "label": "Branch/Store Code"},
            {"key": "store_name", "label": "Branch/Store Name"},
            {"key": "type", "label": "Type"},
            {"key": "category", "label": "Category"},
            {"key": "cost_centre_count", "label": "Cost Centres"},
            {"key": "dr_amount", "label": "Dr Amount"},
            {"key": "cr_amount", "label": "Cr Amount"},
            {"key": "net_amount", "label": "Net Amount"},
            {"key": "line_count", "label": "Lines"},
            {"key": "voucher_count", "label": "Vouchers"},
        ]
        notes.append("Branch level view is based on mapped master attributes (state/city/store).")
    elif report_type == "category":
        buckets: dict[str, dict[str, Any]] = {}
        for entry in mapped_entries:
            key = f"{_normalize_key(entry.get('type'))}|{_normalize_key(entry.get('category'))}"
            bucket = buckets.get(key)
            if not bucket:
                bucket = {
                    "type": entry.get("type"),
                    "category": entry.get("category"),
                    **_new_totals(),
                }
                buckets[key] = bucket
            bucket["cost_centre_count"] = int(bucket["cost_centre_count"]) + 1
            _add_to_totals(bucket, entry)

        rows = sorted(
            buckets.values(),
            key=lambda row: (_normalize_key(row.get("type")), _normalize_key(row.get("category"))),
        )
        if include_allocable and allocable_entries:
            alloc_row = {"type": "Allocable", "category": "Allocable", **_new_totals()}
            for entry in allocable_entries:
                alloc_row["cost_centre_count"] = int(alloc_row["cost_centre_count"]) + 1
                _add_to_totals(alloc_row, entry)
            rows.append(alloc_row)
            notes.append("Allocable cost centres are shown as a separate category bucket.")

        columns = [
            {"key": "type", "label": "Type"},
            {"key": "category", "label": "Category"},
            {"key": "cost_centre_count", "label": "Cost Centres"},
            {"key": "dr_amount", "label": "Dr Amount"},
            {"key": "cr_amount", "label": "Cr Amount"},
            {"key": "net_amount", "label": "Net Amount"},
            {"key": "line_count", "label": "Lines"},
            {"key": "voucher_count", "label": "Vouchers"},
        ]
    else:
        buckets: dict[str, dict[str, Any]] = {}
        for entry in mapped_entries:
            key = f"mapped::{_normalize_key(entry.get('source_kind'))}"
            bucket = buckets.get(key)
            if not bucket:
                bucket = {
                    "bucket": "Mapped Masters",
                    "source_kind": entry.get("source_kind") or "connector",
                    "age_bucket": "Not Available",
                    **_new_totals(),
                }
                buckets[key] = bucket
            bucket["cost_centre_count"] = int(bucket["cost_centre_count"]) + 1
            _add_to_totals(bucket, entry)
        if include_allocable:
            for entry in allocable_entries:
                key = f"allocable::{_normalize_key(entry.get('source_kind'))}"
                bucket = buckets.get(key)
                if not bucket:
                    bucket = {
                        "bucket": "Allocable",
                        "source_kind": entry.get("source_kind") or "connector",
                        "age_bucket": "Not Available",
                        **_new_totals(),
                    }
                    buckets[key] = bucket
                bucket["cost_centre_count"] = int(bucket["cost_centre_count"]) + 1
                _add_to_totals(bucket, entry)

        rows = sorted(
            buckets.values(),
            key=lambda row: (_normalize_key(row.get("bucket")), _normalize_key(row.get("source_kind"))),
        )
        columns = [
            {"key": "bucket", "label": "Bucket"},
            {"key": "source_kind", "label": "Source"},
            {"key": "age_bucket", "label": "Age Bucket"},
            {"key": "cost_centre_count", "label": "Cost Centres"},
            {"key": "dr_amount", "label": "Dr Amount"},
            {"key": "cr_amount", "label": "Cr Amount"},
            {"key": "net_amount", "label": "Net Amount"},
            {"key": "line_count", "label": "Lines"},
            {"key": "voucher_count", "label": "Vouchers"},
        ]
        notes.append(
            "Detailed stock ageing buckets require inventory ageing inputs; this is a mapped source summary."
        )

    rows_out, meta = _finalize_rows(rows)
    dependency_public = {
        "total_cost_centres": dependency["total_cost_centres"],
        "mapped_count": dependency["mapped_count"],
        "allocable_count": dependency["allocable_count"],
        "unmapped_count": dependency["unmapped_count"],
        "invalid_mapping_count": dependency["invalid_mapping_count"],
        "has_blockers": dependency["has_blockers"],
        "warnings": dependency["warnings"],
    }

    return {
        "company_id": company_id,
        "report_type": report_type,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "include_allocable": include_allocable,
        "columns": columns,
        "rows": rows_out,
        "row_count": meta["row_count"],
        "truncated": meta["truncated"],
        "max_rows": meta["max_rows"],
        "totals": meta["totals"],
        "dependency": dependency_public,
        "notes": notes,
    }

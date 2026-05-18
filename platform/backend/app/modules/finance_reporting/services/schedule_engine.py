"""Schedule / Annexure Automation Engine.

Auto-generates common schedules and annexures:
  - Fixed Asset Schedule
  - Depreciation Schedule
  - MSME Disclosures
  - Related Party Transactions
  - Ageing Reports (Debtors/Creditors)
  - Borrowings Schedule
  - Investment Schedule
  - Provision Workings
"""

from __future__ import annotations
from collections import defaultdict
from decimal import Decimal
from datetime import date, timedelta

from sqlalchemy import func as sa_func, case, and_
from sqlalchemy.orm import Session

from app.models.masters import LedgerMaster, GroupMaster
from app.models.voucher import VoucherHeader, VoucherLedgerLine
from app.models.financial import FinancialPeriod, FinancialAnnexure
from app.core.company_scope import get_company_scope_ids
from app.modules.finance_reporting.services.financial_basis import (
    DEFAULT_FINANCIAL_BASIS,
    normalize_financial_basis,
)


def generate_all_schedules(
    db: Session,
    company_id: int,
    period_id: int | None = None,
    financial_basis: str = DEFAULT_FINANCIAL_BASIS,
) -> dict:
    """Generate all automated schedules for a financial period."""
    basis_key = normalize_financial_basis(financial_basis)
    if period_id:
        period = (
            db.query(FinancialPeriod)
            .filter(
                FinancialPeriod.id == period_id,
                FinancialPeriod.company_id == company_id,
                FinancialPeriod.financial_basis == basis_key,
            )
            .first()
        )
    else:
        # Use the latest period for this company
        period = (
            db.query(FinancialPeriod)
            .filter(
                FinancialPeriod.company_id == company_id,
                FinancialPeriod.financial_basis == basis_key,
            )
            .order_by(FinancialPeriod.start_date.desc())
            .first()
        )
    if not period:
        return {"error": "No financial period found. Please create a period first."}

    results = {}
    results["fixed_assets"] = _generate_fixed_asset_schedule(db, company_id, period)
    results["depreciation"] = _generate_depreciation_schedule(db, company_id, period)
    results["debtors_ageing"] = _generate_ageing_report(db, company_id, period, "debtors")
    results["creditors_ageing"] = _generate_ageing_report(db, company_id, period, "creditors")
    results["borrowings"] = _generate_borrowings_schedule(db, company_id, period)
    results["investments"] = _generate_investment_schedule(db, company_id, period)

    return results


def _generate_fixed_asset_schedule(db: Session, company_id: int, period: FinancialPeriod) -> dict:
    """Generate Fixed Asset Schedule showing additions, disposals, depreciation."""
    asset_groups = {"Fixed Assets", "Property, Plant and Equipment", "Intangible Assets"}
    company_ids = get_company_scope_ids(db, int(company_id), active_only=False)

    asset_ledgers = (
        db.query(LedgerMaster)
        .filter(
            LedgerMaster.company_id.in_(company_ids),
            LedgerMaster.parent.in_(asset_groups),
        )
        .all()
    )

    # Get movements for each asset ledger
    movements = (
        db.query(
            VoucherLedgerLine.ledger_name,
            sa_func.coalesce(
                sa_func.sum(case((VoucherLedgerLine.is_debit == True, VoucherLedgerLine.amount), else_=Decimal(0))),
                Decimal(0),
            ).label("additions"),
            sa_func.coalesce(
                sa_func.sum(case((VoucherLedgerLine.is_debit == False, VoucherLedgerLine.amount), else_=Decimal(0))),
                Decimal(0),
            ).label("disposals"),
        )
        .join(VoucherHeader, VoucherLedgerLine.voucher_id == VoucherHeader.id)
        .filter(
            VoucherHeader.company_id.in_(company_ids),
            VoucherHeader.voucher_date >= period.start_date,
            VoucherHeader.voucher_date <= period.end_date,
            VoucherHeader.is_cancelled == False,
            VoucherLedgerLine.ledger_name.in_([l.name for l in asset_ledgers]),
        )
        .group_by(VoucherLedgerLine.ledger_name)
        .all()
    )

    mv_map = {name.strip(): {"additions": float(add), "disposals": float(disp)} for name, add, disp in movements}

    rows = []
    total_opening = 0
    total_additions = 0
    total_disposals = 0
    total_closing = 0

    for ledger in asset_ledgers:
        opening = abs(float(ledger.opening_balance or 0))
        mv = mv_map.get(ledger.name.strip(), {"additions": 0, "disposals": 0})
        closing = opening + mv["additions"] - mv["disposals"]

        rows.append({
            "asset_name": ledger.name,
            "group": ledger.parent,
            "opening_balance": opening,
            "additions": mv["additions"],
            "disposals": mv["disposals"],
            "closing_balance": closing,
        })

        total_opening += opening
        total_additions += mv["additions"]
        total_disposals += mv["disposals"]
        total_closing += closing

    columns = [
        {"key": "asset_name", "label": "Particulars", "type": "text"},
        {"key": "opening_balance", "label": "Opening Balance", "type": "number"},
        {"key": "additions", "label": "Additions", "type": "number"},
        {"key": "disposals", "label": "Disposals", "type": "number"},
        {"key": "closing_balance", "label": "Closing Balance", "type": "number"},
    ]

    return {
        "title": "Fixed Asset Schedule",
        "columns": columns,
        "rows": rows,
        "totals": {
            "opening_balance": total_opening,
            "additions": total_additions,
            "disposals": total_disposals,
            "closing_balance": total_closing,
        },
    }


def _generate_depreciation_schedule(db: Session, company_id: int, period: FinancialPeriod) -> dict:
    """Generate Depreciation Schedule."""
    dep_groups = {"Depreciation", "Amortisation"}
    company_ids = get_company_scope_ids(db, int(company_id), active_only=False)

    dep_ledgers = (
        db.query(LedgerMaster)
        .filter(
            LedgerMaster.company_id.in_(company_ids),
            LedgerMaster.parent.in_(dep_groups),
        )
        .all()
    )

    movements = (
        db.query(
            VoucherLedgerLine.ledger_name,
            sa_func.coalesce(
                sa_func.sum(case((VoucherLedgerLine.is_debit == True, VoucherLedgerLine.amount), else_=Decimal(0))),
                Decimal(0),
            ).label("debit"),
            sa_func.coalesce(
                sa_func.sum(case((VoucherLedgerLine.is_debit == False, VoucherLedgerLine.amount), else_=Decimal(0))),
                Decimal(0),
            ).label("credit"),
        )
        .join(VoucherHeader, VoucherLedgerLine.voucher_id == VoucherHeader.id)
        .filter(
            VoucherHeader.company_id.in_(company_ids),
            VoucherHeader.voucher_date >= period.start_date,
            VoucherHeader.voucher_date <= period.end_date,
            VoucherHeader.is_cancelled == False,
            VoucherLedgerLine.ledger_name.in_([l.name for l in dep_ledgers]),
        )
        .group_by(VoucherLedgerLine.ledger_name)
        .all()
    )

    rows = []
    for name, debit, credit in movements:
        rows.append({
            "account": name.strip(),
            "depreciation_for_period": float(debit),
            "reversals": float(credit),
            "net_depreciation": float(debit) - float(credit),
        })

    return {
        "title": "Depreciation Schedule",
        "columns": [
            {"key": "account", "label": "Account", "type": "text"},
            {"key": "depreciation_for_period", "label": "Depreciation", "type": "number"},
            {"key": "reversals", "label": "Reversals", "type": "number"},
            {"key": "net_depreciation", "label": "Net Depreciation", "type": "number"},
        ],
        "rows": rows,
    }


def _generate_ageing_report(db: Session, company_id: int, period: FinancialPeriod, report_type: str) -> dict:
    """Generate debtors or creditors ageing report."""
    if report_type == "debtors":
        groups = {"Sundry Debtors", "Trade Receivables"}
        title = "Trade Receivables Ageing Schedule"
    else:
        groups = {"Sundry Creditors", "Trade Payables", "Creditors for Expenses"}
        title = "Trade Payables Ageing Schedule"
    company_ids = get_company_scope_ids(db, int(company_id), active_only=False)

    party_ledgers = (
        db.query(LedgerMaster)
        .filter(
            LedgerMaster.company_id.in_(company_ids),
            LedgerMaster.parent.in_(groups),
        )
        .all()
    )

    # Get last transaction date per party
    last_txn = (
        db.query(
            VoucherLedgerLine.ledger_name,
            sa_func.max(VoucherHeader.voucher_date).label("last_date"),
        )
        .join(VoucherHeader, VoucherLedgerLine.voucher_id == VoucherHeader.id)
        .filter(
            VoucherHeader.company_id.in_(company_ids),
            VoucherHeader.is_cancelled == False,
            VoucherLedgerLine.ledger_name.in_([l.name for l in party_ledgers]),
        )
        .group_by(VoucherLedgerLine.ledger_name)
        .all()
    )
    txn_dates = {name.strip(): d for name, d in last_txn}

    ref_date = period.end_date
    rows = []

    for ledger in party_ledgers:
        balance = abs(float(ledger.closing_balance or ledger.opening_balance or 0))
        if balance < 0.01:
            continue

        last_date = txn_dates.get(ledger.name.strip())
        days = (ref_date - last_date).days if last_date else 999

        # Ageing buckets
        row = {
            "party_name": ledger.name,
            "total_outstanding": balance,
            "0_30_days": balance if days <= 30 else 0,
            "31_60_days": balance if 30 < days <= 60 else 0,
            "61_90_days": balance if 60 < days <= 90 else 0,
            "91_180_days": balance if 90 < days <= 180 else 0,
            "180_plus_days": balance if days > 180 else 0,
            "days_outstanding": days,
        }
        rows.append(row)

    rows.sort(key=lambda x: x["total_outstanding"], reverse=True)

    return {
        "title": title,
        "as_on_date": str(ref_date),
        "columns": [
            {"key": "party_name", "label": "Party Name", "type": "text"},
            {"key": "total_outstanding", "label": "Total", "type": "number"},
            {"key": "0_30_days", "label": "0-30 Days", "type": "number"},
            {"key": "31_60_days", "label": "31-60 Days", "type": "number"},
            {"key": "61_90_days", "label": "61-90 Days", "type": "number"},
            {"key": "91_180_days", "label": "91-180 Days", "type": "number"},
            {"key": "180_plus_days", "label": "> 180 Days", "type": "number"},
        ],
        "rows": rows,
    }


def _generate_borrowings_schedule(db: Session, company_id: int, period: FinancialPeriod) -> dict:
    """Generate Borrowings Schedule."""
    loan_groups = {"Secured Loans", "Unsecured Loans", "Loans (Liability)", "Long-Term Borrowings", "Bank OD A/c", "Bank OCC A/c"}
    company_ids = get_company_scope_ids(db, int(company_id), active_only=False)

    loan_ledgers = (
        db.query(LedgerMaster)
        .filter(
            LedgerMaster.company_id.in_(company_ids),
            LedgerMaster.parent.in_(loan_groups),
        )
        .all()
    )

    movements = (
        db.query(
            VoucherLedgerLine.ledger_name,
            sa_func.coalesce(
                sa_func.sum(case((VoucherLedgerLine.is_debit == True, VoucherLedgerLine.amount), else_=Decimal(0))),
                Decimal(0),
            ).label("repayments"),
            sa_func.coalesce(
                sa_func.sum(case((VoucherLedgerLine.is_debit == False, VoucherLedgerLine.amount), else_=Decimal(0))),
                Decimal(0),
            ).label("borrowings"),
        )
        .join(VoucherHeader, VoucherLedgerLine.voucher_id == VoucherHeader.id)
        .filter(
            VoucherHeader.company_id.in_(company_ids),
            VoucherHeader.voucher_date >= period.start_date,
            VoucherHeader.voucher_date <= period.end_date,
            VoucherHeader.is_cancelled == False,
            VoucherLedgerLine.ledger_name.in_([l.name for l in loan_ledgers]),
        )
        .group_by(VoucherLedgerLine.ledger_name)
        .all()
    )

    mv_map = {n.strip(): {"repayments": float(r), "borrowings": float(b)} for n, r, b in movements}

    rows = []
    for ledger in loan_ledgers:
        opening = abs(float(ledger.opening_balance or 0))
        mv = mv_map.get(ledger.name.strip(), {"repayments": 0, "borrowings": 0})
        closing = opening + mv["borrowings"] - mv["repayments"]

        if opening == 0 and closing == 0:
            continue

        rows.append({
            "lender": ledger.name,
            "type": ledger.parent,
            "opening_balance": opening,
            "borrowings": mv["borrowings"],
            "repayments": mv["repayments"],
            "closing_balance": closing,
        })

    return {
        "title": "Borrowings Schedule",
        "columns": [
            {"key": "lender", "label": "Lender", "type": "text"},
            {"key": "type", "label": "Type", "type": "text"},
            {"key": "opening_balance", "label": "Opening", "type": "number"},
            {"key": "borrowings", "label": "Borrowed", "type": "number"},
            {"key": "repayments", "label": "Repaid", "type": "number"},
            {"key": "closing_balance", "label": "Closing", "type": "number"},
        ],
        "rows": rows,
    }


def _generate_investment_schedule(db: Session, company_id: int, period: FinancialPeriod) -> dict:
    """Generate Investment Schedule."""
    inv_groups = {"Investments", "Mutual Fund", "Non-Current Investments", "Current Investments"}
    company_ids = get_company_scope_ids(db, int(company_id), active_only=False)

    inv_ledgers = (
        db.query(LedgerMaster)
        .filter(
            LedgerMaster.company_id.in_(company_ids),
            LedgerMaster.parent.in_(inv_groups),
        )
        .all()
    )

    movements = (
        db.query(
            VoucherLedgerLine.ledger_name,
            sa_func.coalesce(
                sa_func.sum(case((VoucherLedgerLine.is_debit == True, VoucherLedgerLine.amount), else_=Decimal(0))),
                Decimal(0),
            ).label("purchases"),
            sa_func.coalesce(
                sa_func.sum(case((VoucherLedgerLine.is_debit == False, VoucherLedgerLine.amount), else_=Decimal(0))),
                Decimal(0),
            ).label("redemptions"),
        )
        .join(VoucherHeader, VoucherLedgerLine.voucher_id == VoucherHeader.id)
        .filter(
            VoucherHeader.company_id.in_(company_ids),
            VoucherHeader.voucher_date >= period.start_date,
            VoucherHeader.voucher_date <= period.end_date,
            VoucherHeader.is_cancelled == False,
            VoucherLedgerLine.ledger_name.in_([l.name for l in inv_ledgers]),
        )
        .group_by(VoucherLedgerLine.ledger_name)
        .all()
    )

    mv_map = {n.strip(): {"purchases": float(p), "redemptions": float(r)} for n, p, r in movements}

    rows = []
    for ledger in inv_ledgers:
        opening = abs(float(ledger.opening_balance or 0))
        mv = mv_map.get(ledger.name.strip(), {"purchases": 0, "redemptions": 0})
        closing = opening + mv["purchases"] - mv["redemptions"]

        if opening == 0 and closing == 0:
            continue

        rows.append({
            "investment": ledger.name,
            "category": ledger.parent,
            "opening_balance": opening,
            "purchases": mv["purchases"],
            "redemptions": mv["redemptions"],
            "closing_balance": closing,
        })

    return {
        "title": "Investment Schedule",
        "columns": [
            {"key": "investment", "label": "Investment", "type": "text"},
            {"key": "category", "label": "Category", "type": "text"},
            {"key": "opening_balance", "label": "Opening", "type": "number"},
            {"key": "purchases", "label": "Purchases", "type": "number"},
            {"key": "redemptions", "label": "Redemptions", "type": "number"},
            {"key": "closing_balance", "label": "Closing", "type": "number"},
        ],
        "rows": rows,
    }


# ── Public wrappers for individual schedules (used by API) ──────────────────

def _resolve_period(
    db: Session,
    company_id: int,
    period_id: int | None,
    basis_key: str,
) -> FinancialPeriod | None:
    if period_id:
        return (
            db.query(FinancialPeriod)
            .filter(
                FinancialPeriod.id == period_id,
                FinancialPeriod.company_id == company_id,
                FinancialPeriod.financial_basis == basis_key,
            )
            .first()
        )
    return (
        db.query(FinancialPeriod)
        .filter(
            FinancialPeriod.company_id == company_id,
            FinancialPeriod.financial_basis == basis_key,
        )
        .order_by(FinancialPeriod.start_date.desc())
        .first()
    )


def generate_fixed_asset_schedule(
    db: Session,
    company_id: int,
    period_id: int | None,
    financial_basis: str = DEFAULT_FINANCIAL_BASIS,
) -> dict:
    basis_key = normalize_financial_basis(financial_basis)
    period = _resolve_period(db, company_id, period_id, basis_key)
    if not period:
        raise ValueError("Period not found")
    return _generate_fixed_asset_schedule(db, company_id, period)


def generate_depreciation_schedule(
    db: Session,
    company_id: int,
    period_id: int | None,
    financial_basis: str = DEFAULT_FINANCIAL_BASIS,
) -> dict:
    basis_key = normalize_financial_basis(financial_basis)
    period = _resolve_period(db, company_id, period_id, basis_key)
    if not period:
        raise ValueError("Period not found")
    return _generate_depreciation_schedule(db, company_id, period)


def generate_borrowing_schedule(
    db: Session,
    company_id: int,
    period_id: int | None,
    financial_basis: str = DEFAULT_FINANCIAL_BASIS,
) -> dict:
    basis_key = normalize_financial_basis(financial_basis)
    period = _resolve_period(db, company_id, period_id, basis_key)
    if not period:
        raise ValueError("Period not found")
    return _generate_borrowings_schedule(db, company_id, period)


def generate_investment_schedule(
    db: Session,
    company_id: int,
    period_id: int | None,
    financial_basis: str = DEFAULT_FINANCIAL_BASIS,
) -> dict:
    basis_key = normalize_financial_basis(financial_basis)
    period = _resolve_period(db, company_id, period_id, basis_key)
    if not period:
        raise ValueError("Period not found")
    return _generate_investment_schedule(db, company_id, period)


def generate_provision_schedule(db: Session, company_id: int, period_id: int) -> dict:
    """Provisions schedule — placeholder, returns empty if no specific logic."""
    return {"title": "Provisions Schedule", "columns": [], "rows": []}


def generate_ageing_report(
    db: Session,
    company_id: int,
    period_id: int | None,
    report_type: str = "debtors",
    financial_basis: str = DEFAULT_FINANCIAL_BASIS,
) -> dict:
    basis_key = normalize_financial_basis(financial_basis)
    period = _resolve_period(db, company_id, period_id, basis_key)
    if not period:
        raise ValueError("Period not found")
    return _generate_ageing_report(db, company_id, period, report_type)


def generate_msme_disclosure(db: Session, company_id: int, period_id: int) -> dict:
    """MSME disclosure — placeholder, requires MSME flags on ledgers."""
    return {"title": "MSME Disclosure", "columns": [], "rows": []}


def generate_related_party(db: Session, company_id: int, period_id: int) -> dict:
    """Related party transactions — placeholder, requires RP flags on ledgers."""
    return {"title": "Related Party Transactions", "columns": [], "rows": []}

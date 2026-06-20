"""Validation & Exception Engine.

Auto-detects issues and mismatches in financial data:
  - Unmapped ledgers
  - Negative balances where not expected
  - Notes mismatch with financials
  - Trial balance mismatch
  - Period inconsistencies
"""

from __future__ import annotations
from collections import defaultdict
from decimal import Decimal
from datetime import date

from sqlalchemy import func as sa_func, case, and_
from sqlalchemy.orm import Session

from app.models.masters import LedgerMaster, GroupMaster
from app.models.voucher import VoucherHeader, VoucherLedgerLine
from app.models.financial import FinancialPeriod, FinancialLineItem, FinancialNote
from app.core.company_scope import get_company_scope_ids
from app.modules.finance_reporting.services.financial_engine import _resolve_mapping, TALLY_GROUP_MAP, PRIMARY_GROUP_FALLBACK


def run_validations(db: Session, company_id: int, period_id: int | None = None) -> dict:
    """Run all validation checks and return categorized exceptions."""
    results = {
        "unmapped_ledgers": _check_unmapped_ledgers(db, company_id),
        "negative_balances": _check_negative_balances(db, company_id),
        "tb_mismatch": _check_tb_mismatch(db, company_id, period_id),
        "notes_mismatch": _check_notes_mismatch(db, period_id) if period_id else [],
        "period_inconsistencies": _check_period_inconsistencies(db, company_id, period_id) if period_id else [],
        "duplicate_vouchers": _check_duplicate_vouchers(db, company_id),
        "orphan_ledger_entries": _check_orphan_entries(db, company_id),
    }

    # Summary counts
    total_issues = sum(len(v) if isinstance(v, list) else (1 if v else 0) for v in results.values())
    critical = len(results["tb_mismatch"]) + len(results["notes_mismatch"])
    warnings = len(results["unmapped_ledgers"]) + len(results["negative_balances"])
    info = len(results["period_inconsistencies"]) + len(results["duplicate_vouchers"])

    return {
        "summary": {
            "total_issues": total_issues,
            "critical": critical,
            "warnings": warnings,
            "info": info,
        },
        "exceptions": results,
    }


def _check_unmapped_ledgers(db: Session, company_id: int) -> list[dict]:
    """Find ledgers with balances/movements that have no Schedule III mapping."""
    company_ids = get_company_scope_ids(db, int(company_id), active_only=False)
    ledgers = db.query(LedgerMaster).filter(LedgerMaster.company_id.in_(company_ids)).all()
    groups = db.query(GroupMaster).filter(GroupMaster.company_id.in_(company_ids)).all()
    group_parents = {g.name: (g.parent or "") for g in groups}

    unmapped = []
    for ledger in ledgers:
        ob = float(ledger.opening_balance or 0)
        cb = float(ledger.closing_balance or 0)
        if ob == 0 and cb == 0:
            continue

        mapping = _resolve_mapping(ledger, group_parents, TALLY_GROUP_MAP, PRIMARY_GROUP_FALLBACK)
        if not mapping:
            unmapped.append({
                "ledger_id": ledger.id,
                "ledger_name": ledger.name,
                "group": ledger.parent,
                "primary_group": ledger.primary_group,
                "opening_balance": ob,
                "closing_balance": cb,
                "severity": "warning",
                "message": f"Ledger '{ledger.name}' (group: {ledger.parent}) has no financial mapping",
            })

    return unmapped


def _check_negative_balances(db: Session, company_id: int) -> list[dict]:
    """Find ledgers with unexpected negative balances."""
    company_ids = get_company_scope_ids(db, int(company_id), active_only=False)
    ledgers = db.query(LedgerMaster).filter(LedgerMaster.company_id.in_(company_ids)).all()

    # Groups that should typically not have negative balances
    no_negative_groups = {
        "Cash-in-Hand", "Bank Accounts", "Stock-in-Hand",
        "Fixed Assets", "Investments",
    }

    issues = []
    for ledger in ledgers:
        ob = float(ledger.opening_balance or 0)
        parent = ledger.parent or ""

        # Cash/bank should not be negative (debit balance, OB stored credit-positive)
        if parent in no_negative_groups and ob > 0:
            # In Tally, credit-positive â†’ positive OB means credit balance = negative debit
            issues.append({
                "ledger_id": ledger.id,
                "ledger_name": ledger.name,
                "group": parent,
                "balance": ob,
                "severity": "warning",
                "message": f"'{ledger.name}' has a credit balance (â‚¹{abs(ob):,.2f}) â€” unusual for {parent}",
            })

    return issues


def _check_tb_mismatch(db: Session, company_id: int, period_id: int | None) -> list[dict]:
    """Check if trial balance (total debit = total credit)."""
    if not period_id:
        return []

    period = db.query(FinancialPeriod).filter(FinancialPeriod.id == period_id).first()
    if not period:
        return []
    company_ids = get_company_scope_ids(db, int(company_id), active_only=False)

    movements = (
        db.query(
            sa_func.coalesce(
                sa_func.sum(
                    case((VoucherLedgerLine.is_debit == True, VoucherLedgerLine.amount), else_=Decimal(0))
                ), Decimal(0)
            ).label("total_dr"),
            sa_func.coalesce(
                sa_func.sum(
                    case((VoucherLedgerLine.is_debit == False, VoucherLedgerLine.amount), else_=Decimal(0))
                ), Decimal(0)
            ).label("total_cr"),
        )
        .join(VoucherHeader, VoucherLedgerLine.voucher_id == VoucherHeader.id)
        .filter(
            VoucherHeader.company_id.in_(company_ids),
            VoucherHeader.voucher_date >= period.start_date,
            VoucherHeader.voucher_date <= period.end_date,
            VoucherHeader.is_cancelled == False,
        )
        .first()
    )

    issues = []
    if movements:
        diff = float(movements.total_dr) - float(movements.total_cr)
        if abs(diff) > 0.01:
            issues.append({
                "severity": "critical",
                "message": f"Trial balance mismatch: Total Debit (â‚¹{float(movements.total_dr):,.2f}) â‰  Total Credit (â‚¹{float(movements.total_cr):,.2f}), Difference: â‚¹{abs(diff):,.2f}",
                "total_debit": float(movements.total_dr),
                "total_credit": float(movements.total_cr),
                "difference": diff,
            })

    return issues


def _check_notes_mismatch(db: Session, period_id: int) -> list[dict]:
    """Check if note amounts match line item amounts."""
    line_items = (
        db.query(FinancialLineItem)
        .filter(
            FinancialLineItem.period_id == period_id,
            FinancialLineItem.note_ref.isnot(None),
            FinancialLineItem.is_heading == False,
            FinancialLineItem.is_total == False,
        )
        .all()
    )

    notes = (
        db.query(FinancialNote)
        .filter(FinancialNote.period_id == period_id)
        .all()
    )
    note_map = {n.note_number: n for n in notes}

    issues = []
    for item in line_items:
        note = note_map.get(item.note_ref)
        if not note:
            if float(item.current_amount or 0) != 0:
                issues.append({
                    "severity": "warning",
                    "message": f"Line item '{item.label}' references note '{item.note_ref}' which doesn't exist",
                    "line_item_id": item.id,
                    "note_ref": item.note_ref,
                })
            continue

        if note.content_type == "table" and note.table_data:
            note_total = sum(row.get("current", 0) for row in note.table_data if isinstance(row, dict))
            item_amount = float(item.current_amount or 0)
            if abs(note_total - item_amount) > 0.5:
                issues.append({
                    "severity": "critical",
                    "message": f"Note '{note.note_number}' total (â‚¹{note_total:,.2f}) doesn't match line item '{item.label}' (â‚¹{item_amount:,.2f})",
                    "note_id": note.id,
                    "note_ref": note.note_number,
                    "note_total": note_total,
                    "line_amount": item_amount,
                    "difference": note_total - item_amount,
                })

    return issues


def _check_period_inconsistencies(db: Session, company_id: int, period_id: int | None) -> list[dict]:
    """Check for vouchers outside the period date range or other time issues."""
    if not period_id:
        return []

    period = db.query(FinancialPeriod).filter(FinancialPeriod.id == period_id).first()
    if not period:
        return []
    company_ids = get_company_scope_ids(db, int(company_id), active_only=False)

    issues = []

    # Check for future-dated vouchers
    future_count = (
        db.query(sa_func.count(VoucherHeader.id))
        .filter(
            VoucherHeader.company_id.in_(company_ids),
            VoucherHeader.voucher_date > period.end_date,
            VoucherHeader.is_cancelled == False,
        )
        .scalar()
    )
    if future_count:
        issues.append({
            "severity": "info",
            "message": f"{future_count} voucher(s) dated after period end ({period.end_date})",
            "count": future_count,
        })

    # Check for backdated vouchers (before period start)
    backdated_count = (
        db.query(sa_func.count(VoucherHeader.id))
        .filter(
            VoucherHeader.company_id.in_(company_ids),
            VoucherHeader.voucher_date < period.start_date,
            VoucherHeader.is_cancelled == False,
        )
        .scalar()
    )
    if backdated_count:
        issues.append({
            "severity": "info",
            "message": f"{backdated_count} voucher(s) dated before period start ({period.start_date})",
            "count": backdated_count,
        })

    return issues


def _check_duplicate_vouchers(db: Session, company_id: int) -> list[dict]:
    """Check for potential duplicate voucher numbers."""
    company_ids = get_company_scope_ids(db, int(company_id), active_only=False)
    duplicates = (
        db.query(
            VoucherHeader.voucher_type,
            VoucherHeader.voucher_number,
            sa_func.count(VoucherHeader.id).label("cnt"),
        )
        .filter(
            VoucherHeader.company_id.in_(company_ids),
            VoucherHeader.is_cancelled == False,
            VoucherHeader.voucher_number.isnot(None),
        )
        .group_by(VoucherHeader.voucher_type, VoucherHeader.voucher_number)
        .having(sa_func.count(VoucherHeader.id) > 1)
        .limit(50)
        .all()
    )

    return [
        {
            "severity": "info",
            "message": f"Duplicate {vtype} number '{vnum}' found {cnt} times",
            "voucher_type": vtype,
            "voucher_number": vnum,
            "count": cnt,
        }
        for vtype, vnum, cnt in duplicates
    ]


def _check_orphan_entries(db: Session, company_id: int) -> list[dict]:
    """Check for voucher ledger entries referencing non-existent ledgers."""
    company_ids = get_company_scope_ids(db, int(company_id), active_only=False)
    # Get all ledger names from master
    master_names = set(
        name for (name,) in
        db.query(LedgerMaster.name).filter(LedgerMaster.company_id.in_(company_ids)).all()
    )

    # Get distinct ledger names from voucher lines
    voucher_ledger_names = (
        db.query(VoucherLedgerLine.ledger_name)
        .join(VoucherHeader, VoucherLedgerLine.voucher_id == VoucherHeader.id)
        .filter(VoucherHeader.company_id.in_(company_ids))
        .distinct()
        .limit(10000)
        .all()
    )

    orphans = []
    for (name,) in voucher_ledger_names:
        stripped = name.strip() if name else ""
        if stripped and stripped not in master_names:
            orphans.append({
                "severity": "info",
                "message": f"Voucher references ledger '{stripped}' not found in ledger master",
                "ledger_name": stripped,
            })

    return orphans[:50]


"""Trial Balance generation engine.

Generates trial balances from ledger masters and voucher data for any date range.
Supports opening balances, period movements, and closing balances.
"""

from __future__ import annotations
from collections import defaultdict
from decimal import Decimal
from datetime import date

from sqlalchemy import func as sa_func, case
from sqlalchemy.orm import Session

from app.models.masters import LedgerMaster, GroupMaster
from app.models.voucher import VoucherHeader, VoucherLedgerLine
from app.models.financial import FinancialPeriod
from app.models.trial_balance import TrialBalance, TrialBalanceLine, TBVersion
from app.models.adjustment import AdjustmentEntry, AdjustmentLine
from app.core.company_scope import get_company_scope_ids
from app.modules.finance_reporting.services.financial_basis import (
    DEFAULT_FINANCIAL_BASIS,
    normalize_financial_basis,
)


def generate_trial_balance(
    db: Session,
    company_id: int,
    from_date: date,
    to_date: date,
    name: str,
    generated_by: str | None = None,
    period_id: int | None = None,
    include_adjustments: bool = False,
    financial_basis: str = DEFAULT_FINANCIAL_BASIS,
) -> dict:
    """Generate a trial balance for the given company and date range.

    Returns the created TrialBalance ID and summary stats.
    """
    company_ids = get_company_scope_ids(db, int(company_id), active_only=False)
    basis_key = normalize_financial_basis(financial_basis)

    # Fetch all ledgers for the company
    ledgers = (
        db.query(LedgerMaster)
        .filter(LedgerMaster.company_id.in_(company_ids))
        .order_by(LedgerMaster.company_id, LedgerMaster.parent, LedgerMaster.name, LedgerMaster.id)
        .all()
    )

    # Fetch voucher movements for the period
    movements = (
        db.query(
            VoucherHeader.company_id,
            VoucherLedgerLine.ledger_name,
            sa_func.coalesce(
                sa_func.sum(
                    case(
                        (VoucherLedgerLine.is_debit == True, VoucherLedgerLine.amount),
                        else_=Decimal(0),
                    )
                ),
                Decimal(0),
            ).label("total_dr"),
            sa_func.coalesce(
                sa_func.sum(
                    case(
                        (VoucherLedgerLine.is_debit == False, VoucherLedgerLine.amount),
                        else_=Decimal(0),
                    )
                ),
                Decimal(0),
            ).label("total_cr"),
        )
        .join(VoucherHeader, VoucherLedgerLine.voucher_id == VoucherHeader.id)
        .filter(
            VoucherHeader.company_id.in_(company_ids),
            VoucherHeader.voucher_date >= from_date,
            VoucherHeader.voucher_date <= to_date,
            VoucherHeader.is_cancelled == False,
        )
        .group_by(VoucherHeader.company_id, VoucherLedgerLine.ledger_name)
        .all()
    )

    movement_map: dict[tuple[int, str], dict] = {}
    for row_company_id, ledger_name, total_dr, total_cr in movements:
        movement_map[(int(row_company_id), str(ledger_name or "").strip())] = {
            "dr": Decimal(str(total_dr)),
            "cr": Decimal(str(total_cr)),
        }

    # Include adjustment entries if requested
    adj_map: dict[str, dict] = defaultdict(lambda: {"dr": Decimal(0), "cr": Decimal(0)})
    if include_adjustments:
        adj_lines = (
            db.query(AdjustmentLine.ledger_name, AdjustmentLine.amount, AdjustmentLine.is_debit)
            .join(AdjustmentEntry, AdjustmentLine.adjustment_id == AdjustmentEntry.id)
            .filter(
                AdjustmentEntry.company_id.in_(company_ids),
                AdjustmentEntry.financial_basis == basis_key,
                AdjustmentEntry.entry_date >= from_date,
                AdjustmentEntry.entry_date <= to_date,
                AdjustmentEntry.status == "posted",
            )
            .all()
        )
        for ledger_name, amount, is_debit in adj_lines:
            key = "dr" if is_debit else "cr"
            adj_map[ledger_name.strip()][key] += Decimal(str(amount))

    # Create the trial balance record
    tb = TrialBalance(
        company_id=company_id,
        financial_basis=basis_key,
        period_id=period_id,
        name=name,
        as_on_date=to_date,
        from_date=from_date,
        to_date=to_date,
        generated_by=generated_by,
        status="draft",
    )
    db.add(tb)
    db.flush()  # Get the ID

    total_debit = Decimal(0)
    total_credit = Decimal(0)
    lines_created = 0
    order = 0

    for ledger in ledgers:
        mv = movement_map.get(
            (int(ledger.company_id), str(ledger.name or "").strip()),
            {"dr": Decimal(0), "cr": Decimal(0)},
        )
        adj = adj_map.get(ledger.name.strip(), {"dr": Decimal(0), "cr": Decimal(0)})

        # Opening balance: Tally stores credit-positive
        ob = Decimal(str(ledger.opening_balance or 0))
        opening_debit = max(-ob, Decimal(0))
        opening_credit = max(ob, Decimal(0))

        period_debit = mv["dr"] + adj["dr"]
        period_credit = mv["cr"] + adj["cr"]

        # Closing = Opening + Period movements
        net_opening = opening_debit - opening_credit
        net_period = period_debit - period_credit
        net_closing = net_opening + net_period

        closing_debit = max(net_closing, Decimal(0))
        closing_credit = max(-net_closing, Decimal(0))

        # Skip zero balances
        if opening_debit == 0 and opening_credit == 0 and period_debit == 0 and period_credit == 0:
            continue

        order += 10
        line = TrialBalanceLine(
            trial_balance_id=tb.id,
            ledger_name=ledger.name,
            ledger_id=ledger.id,
            group_name=ledger.parent,
            primary_group=ledger.primary_group,
            opening_debit=opening_debit,
            opening_credit=opening_credit,
            period_debit=period_debit,
            period_credit=period_credit,
            closing_debit=closing_debit,
            closing_credit=closing_credit,
            display_order=order,
        )
        db.add(line)
        lines_created += 1

        total_debit += closing_debit
        total_credit += closing_credit

    # Update totals
    tb.total_debit = total_debit
    tb.total_credit = total_credit
    tb.difference = total_debit - total_credit
    tb.is_balanced = abs(tb.difference) < Decimal("0.01")

    # Create initial version snapshot
    version = TBVersion(
        trial_balance_id=tb.id,
        version_number=1,
        status="draft",
        changed_by=generated_by,
        change_reason="Initial generation",
    )
    db.add(version)

    db.commit()
    db.refresh(tb)

    return {
        "trial_balance_id": tb.id,
        "financial_basis": basis_key,
        "name": tb.name,
        "lines_count": lines_created,
        "total_debit": float(total_debit),
        "total_credit": float(total_credit),
        "difference": float(tb.difference),
        "is_balanced": tb.is_balanced,
    }


def get_trial_balance_data(db: Session, tb_id: int) -> dict:
    """Fetch full trial balance with all lines grouped by parent group."""
    tb = db.query(TrialBalance).filter(TrialBalance.id == tb_id).first()
    if not tb:
        raise ValueError("Trial balance not found")

    lines = (
        db.query(TrialBalanceLine)
        .filter(TrialBalanceLine.trial_balance_id == tb_id)
        .order_by(TrialBalanceLine.display_order)
        .all()
    )

    grouped: dict[str, list] = defaultdict(list)
    for line in lines:
        group = line.group_name or "Ungrouped"
        grouped[group].append({
            "id": line.id,
            "ledger_name": line.ledger_name,
            "ledger_id": line.ledger_id,
            "group_name": line.group_name,
            "primary_group": line.primary_group,
            "opening_debit": float(line.opening_debit or 0),
            "opening_credit": float(line.opening_credit or 0),
            "period_debit": float(line.period_debit or 0),
            "period_credit": float(line.period_credit or 0),
            "closing_debit": float(line.closing_debit or 0),
            "closing_credit": float(line.closing_credit or 0),
        })

    return {
        "id": tb.id,
        "name": tb.name,
        "company_id": tb.company_id,
        "financial_basis": tb.financial_basis,
        "from_date": str(tb.from_date),
        "to_date": str(tb.to_date),
        "as_on_date": str(tb.as_on_date),
        "status": tb.status,
        "version": tb.version,
        "total_debit": float(tb.total_debit or 0),
        "total_credit": float(tb.total_credit or 0),
        "difference": float(tb.difference or 0),
        "is_balanced": tb.is_balanced,
        "generated_by": tb.generated_by,
        "lines_count": len(lines),
        "groups": dict(grouped),
        "lines": [
            {
                "id": l.id,
                "ledger_name": l.ledger_name,
                "group_name": l.group_name,
                "primary_group": l.primary_group,
                "opening_debit": float(l.opening_debit or 0),
                "opening_credit": float(l.opening_credit or 0),
                "period_debit": float(l.period_debit or 0),
                "period_credit": float(l.period_credit or 0),
                "closing_debit": float(l.closing_debit or 0),
                "closing_credit": float(l.closing_credit or 0),
            }
            for l in lines
        ],
    }


def update_tb_status(db: Session, tb_id: int, new_status: str, changed_by: str | None = None, reason: str | None = None) -> dict:
    """Update trial balance status (draft → reviewed → final) with version tracking."""
    tb = db.query(TrialBalance).filter(TrialBalance.id == tb_id).first()
    if not tb:
        raise ValueError("Trial balance not found")

    valid_transitions = {
        "draft": ["reviewed"],
        "reviewed": ["final", "draft"],
        "final": ["reviewed"],  # reopen
    }
    if new_status not in valid_transitions.get(tb.status, []):
        raise ValueError(f"Cannot transition from '{tb.status}' to '{new_status}'")

    old_status = tb.status
    tb.status = new_status
    tb.version += 1

    # Create version record
    version = TBVersion(
        trial_balance_id=tb.id,
        version_number=tb.version,
        status=new_status,
        changed_by=changed_by,
        change_reason=reason or f"Status changed from {old_status} to {new_status}",
    )
    db.add(version)
    db.commit()

    return {"id": tb.id, "status": tb.status, "version": tb.version}

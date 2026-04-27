"""Books Review analytics — all computations from existing Tally data.

Modules:
  exceptions    – Anomaly / red-flag detection
  audit         – Closing readiness checks
  ratios        – Financial ratio engine
  working_capital – Cash & liquidity analytics
  variance      – Period-over-period movements
  expense_control – Expense breakdown & flags
  ledger_intel  – Ledger activity & drill-down
  party_analytics – Customer/vendor analytics
  gst_tds       – Internal tax intelligence
  commentary    – AI-style insight summaries
"""

from fastapi import APIRouter, Depends, Query, HTTPException
from sqlalchemy.orm import Session
from sqlalchemy import func as F, case, and_, or_, extract, literal, text, cast, Numeric as SqlNumeric
from app.core.database import get_db
from app.core.company_scope import get_company_scope_ids
from app.core.security import get_current_user
from app.models.voucher import VoucherHeader, VoucherLedgerLine, VoucherInventoryLine, VoucherTaxLine
from app.models.masters import LedgerMaster, GroupMaster
from app.models.company import Company
from typing import Optional
from datetime import date, timedelta
import math

router = APIRouter(prefix="/api/books-review", tags=["Books Review"])

# ── helpers ──────────────────────────────────────────────────────────────

def _resolve_company_ids(
    db: Session,
    company_id: Optional[int],
    branch_company_id: Optional[int] = None,
) -> Optional[list[int]]:
    if branch_company_id:
        branch_id = int(branch_company_id)
        branch = db.query(Company.id).filter(Company.id == branch_id).first()
        if not branch:
            raise HTTPException(status_code=404, detail="Selected branch company not found")
        if company_id:
            scoped_ids = get_company_scope_ids(db, int(company_id), active_only=False)
            if scoped_ids and branch_id not in scoped_ids:
                raise HTTPException(status_code=400, detail="Selected branch does not belong to the chosen reporting entity")
        return [branch_id]
    if not company_id:
        return None
    ids = get_company_scope_ids(db, int(company_id), active_only=True)
    return ids or [int(company_id)]

def _filter_company_ids(q, company_col, company_ids: Optional[list[int]]):
    if not company_ids:
        return q
    return q.filter(company_col.in_(company_ids))

def _company_filter(q, company_ids: Optional[list[int]]):
    return _filter_company_ids(q, VoucherHeader.company_id, company_ids)

def _date_filter(q, date_from, date_to):
    if date_from: q = q.filter(VoucherHeader.voucher_date >= date_from)
    if date_to:   q = q.filter(VoucherHeader.voucher_date <= date_to)
    return q

def _safe_div(a, b, digits=2):
    if not b: return None
    return round(a / b, digits)

def _pct(a, b, digits=1):
    if not b: return None
    return round(a / b * 100, digits)

def _float(v):
    return float(v) if v else 0.0


# ═══════════════════════════════════════════════════════════════════
#  1. EXCEPTION & RED-FLAG ENGINE
# ═══════════════════════════════════════════════════════════════════

@router.get("/exceptions")
def exceptions_engine(
    company_id: Optional[int] = None,
    branch_company_id: Optional[int] = None,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    flags = []
    company_ids = _resolve_company_ids(db, company_id, branch_company_id)

    # 1. Negative cash / bank balances
    cash_bank = db.query(
        LedgerMaster.name,
        LedgerMaster.closing_balance,
        LedgerMaster.primary_group,
    ).filter(
        LedgerMaster.primary_group.in_(["Cash-in-Hand", "Bank Accounts", "Bank OD Accounts"]),
        LedgerMaster.closing_balance < 0,
    )
    cash_bank = _filter_company_ids(cash_bank, LedgerMaster.company_id, company_ids)
    for r in cash_bank.all():
        flags.append({
            "category": "negative_cash_bank",
            "severity": "high",
            "title": f"Negative {r.primary_group} balance",
            "description": f"Ledger \"{r.name}\" has closing balance ₹{_float(r.closing_balance):,.0f}",
            "ledger": r.name,
            "value": _float(r.closing_balance),
        })

    # 2. Suspense ledger usage
    suspense = db.query(
        LedgerMaster.name,
        LedgerMaster.closing_balance,
    ).filter(
        or_(
            LedgerMaster.name.ilike("%suspense%"),
            LedgerMaster.parent.ilike("%suspense%"),
        ),
        LedgerMaster.closing_balance != 0,
    )
    suspense = _filter_company_ids(suspense, LedgerMaster.company_id, company_ids)
    for r in suspense.all():
        flags.append({
            "category": "suspense_usage",
            "severity": "medium",
            "title": "Suspense ledger with balance",
            "description": f"\"{r.name}\" has balance ₹{_float(r.closing_balance):,.0f}",
            "ledger": r.name,
            "value": _float(r.closing_balance),
        })

    # 3. High journal entry dependency
    base_q = _company_filter(db.query(VoucherHeader), company_ids)
    base_q = _date_filter(base_q, date_from, date_to)

    total_vouchers = base_q.count() or 1
    journal_count = base_q.filter(VoucherHeader.voucher_type.ilike("Journal%")).count()
    journal_pct = round(journal_count / total_vouchers * 100, 1)
    if journal_pct > 20:
        flags.append({
            "category": "high_journal_dependency",
            "severity": "medium",
            "title": f"High journal entry dependency ({journal_pct}%)",
            "description": f"{journal_count} of {total_vouchers} vouchers are journals",
            "value": journal_pct,
        })

    # 4. Back-dated vouchers (voucher_date < effective_date or date > 30 days before max date)
    max_date_q = _company_filter(db.query(F.max(VoucherHeader.voucher_date)), company_ids)
    max_date = max_date_q.scalar()
    if max_date:
        cutoff = max_date - timedelta(days=90)
        backdated = db.query(F.count(VoucherHeader.id)).filter(
            VoucherHeader.voucher_date < cutoff,
        )
        backdated = _company_filter(backdated, company_ids)
        if date_from:
            backdated = backdated.filter(VoucherHeader.voucher_date >= date_from)
        cnt = backdated.scalar() or 0
        if cnt > 0:
            flags.append({
                "category": "backdated_vouchers",
                "severity": "medium",
                "title": f"{cnt} back-dated voucher(s)",
                "description": f"Vouchers dated before {cutoff.isoformat()} found in the dataset",
                "value": cnt,
            })

    # 5. Future-dated vouchers
    today = date.today()
    future = db.query(F.count(VoucherHeader.id)).filter(VoucherHeader.voucher_date > today)
    future = _company_filter(future, company_ids)
    future_cnt = future.scalar() or 0
    if future_cnt:
        flags.append({
            "category": "future_dated",
            "severity": "high",
            "title": f"{future_cnt} future-dated voucher(s)",
            "description": f"Vouchers dated after today ({today.isoformat()})",
            "value": future_cnt,
        })

    # 6. Sunday postings
    sunday_q = db.query(F.count(VoucherHeader.id)).filter(
        extract("dow", VoucherHeader.voucher_date) == 0
    )
    sunday_q = _company_filter(sunday_q, company_ids)
    sunday_q = _date_filter(sunday_q, date_from, date_to)
    sunday_cnt = sunday_q.scalar() or 0
    if sunday_cnt:
        flags.append({
            "category": "sunday_postings",
            "severity": "low",
            "title": f"{sunday_cnt} voucher(s) posted on Sundays",
            "description": "Transactions recorded on non-business days",
            "value": sunday_cnt,
        })

    # 7. Round-amount postings (exact multiples of 10000)
    round_q = db.query(F.count(VoucherHeader.id)).filter(
        VoucherHeader.amount > 0,
        cast(VoucherHeader.amount, SqlNumeric) % 10000 == 0,
        VoucherHeader.amount >= 100000,
    )
    round_q = _company_filter(round_q, company_ids)
    round_q = _date_filter(round_q, date_from, date_to)
    round_cnt = round_q.scalar() or 0
    if round_cnt:
        flags.append({
            "category": "round_amounts",
            "severity": "low",
            "title": f"{round_cnt} large round-amount posting(s)",
            "description": "Vouchers ≥₹1,00,000 that are exact multiples of ₹10,000",
            "value": round_cnt,
        })

    # 8. Duplicate-looking entries (same date, party, amount, type)
    dup_q = db.query(
        VoucherHeader.voucher_date,
        VoucherHeader.party_name,
        VoucherHeader.amount,
        VoucherHeader.voucher_type,
        F.count(VoucherHeader.id).label("cnt"),
    )
    dup_q = _company_filter(dup_q, company_ids)
    dup_q = _date_filter(dup_q, date_from, date_to)
    dups = dup_q.filter(
        VoucherHeader.party_name.isnot(None),
        VoucherHeader.amount.isnot(None),
    ).group_by(
        VoucherHeader.voucher_date,
        VoucherHeader.party_name,
        VoucherHeader.amount,
        VoucherHeader.voucher_type,
    ).having(F.count(VoucherHeader.id) > 1).limit(20).all()

    dup_total = sum(r.cnt for r in dups)
    if dup_total:
        flags.append({
            "category": "potential_duplicates",
            "severity": "high",
            "title": f"{dup_total} potential duplicate entries in {len(dups)} groups",
            "description": "Same date + party + amount + type combinations found",
            "value": dup_total,
            "details": [
                {
                    "date": r.voucher_date.isoformat() if r.voucher_date else None,
                    "party": r.party_name,
                    "amount": _float(r.amount),
                    "type": r.voucher_type,
                    "count": r.cnt,
                }
                for r in dups[:10]
            ],
        })

    # Sort by severity
    severity_order = {"high": 0, "medium": 1, "low": 2}
    flags.sort(key=lambda f: severity_order.get(f["severity"], 9))

    return {
        "total_flags": len(flags),
        "high": sum(1 for f in flags if f["severity"] == "high"),
        "medium": sum(1 for f in flags if f["severity"] == "medium"),
        "low": sum(1 for f in flags if f["severity"] == "low"),
        "flags": flags,
    }


# ═══════════════════════════════════════════════════════════════════
#  2. AUDIT & CLOSING READINESS
# ═══════════════════════════════════════════════════════════════════

@router.get("/audit")
def audit_readiness(
    company_id: Optional[int] = None,
    branch_company_id: Optional[int] = None,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    checks = []
    company_ids = _resolve_company_ids(db, company_id, branch_company_id)

    # Ledgers requiring scrutiny (high transaction count)
    scrutiny = db.query(
        VoucherLedgerLine.ledger_name,
        F.count(VoucherLedgerLine.id).label("txn_count"),
        F.sum(case((VoucherLedgerLine.is_debit == True, VoucherLedgerLine.amount), else_=0)).label("total_dr"),
        F.sum(case((VoucherLedgerLine.is_debit == False, VoucherLedgerLine.amount), else_=0)).label("total_cr"),
    ).join(VoucherHeader, VoucherHeader.id == VoucherLedgerLine.voucher_id)
    scrutiny = _company_filter(scrutiny, company_ids)
    scrutiny = _date_filter(scrutiny, date_from, date_to)
    scrutiny_rows = scrutiny.group_by(
        VoucherLedgerLine.ledger_name
    ).order_by(F.count(VoucherLedgerLine.id).desc()).limit(20).all()

    checks.append({
        "check": "ledgers_requiring_scrutiny",
        "title": "Ledgers Requiring Scrutiny",
        "description": "Top 20 ledgers by transaction count",
        "status": "info",
        "items": [
            {
                "ledger": r.ledger_name,
                "txn_count": r.txn_count,
                "total_dr": _float(r.total_dr),
                "total_cr": _float(r.total_cr),
                "net": _float(r.total_dr) - _float(r.total_cr),
            }
            for r in scrutiny_rows
        ],
    })

    # Suspense & misc balances
    susp = db.query(
        LedgerMaster.name,
        LedgerMaster.opening_balance,
        LedgerMaster.closing_balance,
        LedgerMaster.primary_group,
    ).filter(
        or_(
            LedgerMaster.name.ilike("%suspense%"),
            LedgerMaster.name.ilike("%misc%"),
            LedgerMaster.name.ilike("%miscellaneous%"),
        ),
    )
    susp = _filter_company_ids(susp, LedgerMaster.company_id, company_ids)
    susp_rows = susp.all()
    checks.append({
        "check": "suspense_misc_balances",
        "title": "Suspense & Miscellaneous Balances",
        "description": "Ledgers that should ideally have zero balance at closing",
        "status": "warning" if any(_float(r.closing_balance) != 0 for r in susp_rows) else "ok",
        "items": [
            {
                "ledger": r.name,
                "group": r.primary_group,
                "opening": _float(r.opening_balance),
                "closing": _float(r.closing_balance),
            }
            for r in susp_rows
        ],
    })

    # Old advances (Loans & Advances with outstanding balance)
    advances = db.query(
        LedgerMaster.name,
        LedgerMaster.closing_balance,
        LedgerMaster.primary_group,
    ).filter(
        or_(
            LedgerMaster.primary_group.ilike("%Loans%"),
            LedgerMaster.primary_group.ilike("%Advance%"),
            LedgerMaster.name.ilike("%advance%"),
        ),
        LedgerMaster.closing_balance != 0,
    )
    advances = _filter_company_ids(advances, LedgerMaster.company_id, company_ids)
    adv_rows = advances.order_by(LedgerMaster.closing_balance.desc()).limit(20).all()
    checks.append({
        "check": "old_advances",
        "title": "Loans & Advances Outstanding",
        "description": "Advance ledgers with non-zero closing balance",
        "status": "warning" if len(adv_rows) > 5 else "ok",
        "items": [
            {"ledger": r.name, "group": r.primary_group, "closing": _float(r.closing_balance)}
            for r in adv_rows
        ],
    })

    # Manual adjustment register (journal entries above threshold)
    journal_q = db.query(
        VoucherHeader.voucher_date,
        VoucherHeader.voucher_number,
        VoucherHeader.party_name,
        VoucherHeader.amount,
        VoucherHeader.narration,
    ).filter(
        VoucherHeader.voucher_type.ilike("Journal%"),
    )
    journal_q = _company_filter(journal_q, company_ids)
    journal_q = _date_filter(journal_q, date_from, date_to)
    journals = journal_q.order_by(VoucherHeader.amount.desc()).limit(30).all()
    checks.append({
        "check": "manual_adjustments",
        "title": "Manual Adjustment Register",
        "description": "Largest journal entries in the period",
        "status": "info",
        "items": [
            {
                "date": r.voucher_date.isoformat() if r.voucher_date else None,
                "number": r.voucher_number,
                "party": r.party_name,
                "amount": _float(r.amount),
                "narration": (r.narration or "")[:120],
            }
            for r in journals
        ],
    })

    # Outstanding expenses (provisions / expenses payable)
    provisions = db.query(
        LedgerMaster.name,
        LedgerMaster.closing_balance,
        LedgerMaster.primary_group,
    ).filter(
        or_(
            LedgerMaster.primary_group.ilike("%Provisions%"),
            LedgerMaster.name.ilike("%payable%"),
            LedgerMaster.name.ilike("%outstanding%"),
            LedgerMaster.name.ilike("%provision%"),
            LedgerMaster.name.ilike("%accrued%"),
        ),
        LedgerMaster.closing_balance != 0,
    )
    provisions = _filter_company_ids(provisions, LedgerMaster.company_id, company_ids)
    prov_rows = provisions.order_by(LedgerMaster.closing_balance.desc()).limit(20).all()
    checks.append({
        "check": "outstanding_expenses",
        "title": "Outstanding Expenses & Provisions",
        "description": "Provision and payable ledgers with balances",
        "status": "info",
        "items": [
            {"ledger": r.name, "group": r.primary_group, "closing": _float(r.closing_balance)}
            for r in prov_rows
        ],
    })

    return {"checks": checks}


# ═══════════════════════════════════════════════════════════════════
#  3. RATIO & PERFORMANCE ENGINE
# ═══════════════════════════════════════════════════════════════════

@router.get("/ratios")
def ratio_engine(
    company_id: Optional[int] = None,
    branch_company_id: Optional[int] = None,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Compute key financial ratios from ledger group balances."""
    company_ids = _resolve_company_ids(db, company_id, branch_company_id)

    def _group_total(groups, col="closing_balance"):
        q = db.query(F.sum(getattr(LedgerMaster, col))).filter(
            LedgerMaster.primary_group.in_(groups)
        )
        q = _filter_company_ids(q, LedgerMaster.company_id, company_ids)
        return _float(q.scalar())

    # Balance sheet groups
    current_assets = _group_total(["Sundry Debtors", "Cash-in-Hand", "Bank Accounts",
                                   "Stock-in-Hand", "Deposits (Asset)", "Loans & Advances (Asset)"])
    current_liabilities = _group_total(["Sundry Creditors", "Duties & Taxes",
                                        "Provisions", "Bank OD Accounts"])
    inventory = _group_total(["Stock-in-Hand"])
    total_debt = _group_total(["Secured Loans", "Unsecured Loans", "Bank OD Accounts"])
    equity = _group_total(["Capital Account", "Reserves & Surplus"])
    fixed_assets = _group_total(["Fixed Assets"])
    investments = _group_total(["Investments"])
    total_assets = current_assets + _float(fixed_assets) + _float(investments)

    debtors = _group_total(["Sundry Debtors"])
    creditors = _group_total(["Sundry Creditors"])

    # P&L groups
    sales = _group_total(["Sales Accounts"])
    purchases = _group_total(["Purchase Accounts"])
    direct_exp = _group_total(["Direct Expenses"])
    indirect_exp = _group_total(["Indirect Expenses"])
    direct_inc = _group_total(["Direct Incomes"])
    indirect_inc = _group_total(["Indirect Incomes"])

    revenue = abs(sales) + abs(direct_inc) + abs(indirect_inc)
    cogs = abs(purchases) + abs(direct_exp)
    gross_profit = revenue - cogs
    total_expenses = cogs + abs(indirect_exp)
    net_profit = revenue - total_expenses

    # Interest (heuristic: look for interest expense ledgers)
    interest_q = db.query(F.sum(LedgerMaster.closing_balance)).filter(
        or_(
            LedgerMaster.name.ilike("%interest%expense%"),
            LedgerMaster.name.ilike("%interest paid%"),
            LedgerMaster.name.ilike("%bank interest%"),
            LedgerMaster.name.ilike("%interest on%"),
        ),
    )
    interest_q = _filter_company_ids(interest_q, LedgerMaster.company_id, company_ids)
    interest = abs(_float(interest_q.scalar()))

    depreciation_q = db.query(F.sum(LedgerMaster.closing_balance)).filter(
        LedgerMaster.name.ilike("%depreciation%"),
    )
    depreciation_q = _filter_company_ids(depreciation_q, LedgerMaster.company_id, company_ids)
    depreciation = abs(_float(depreciation_q.scalar()))

    ebitda = net_profit + interest + depreciation

    ratios = [
        {"name": "Gross Profit Ratio", "value": _pct(gross_profit, revenue), "unit": "%",
         "formula": "Gross Profit / Revenue × 100", "category": "profitability"},
        {"name": "Net Profit Ratio", "value": _pct(net_profit, revenue), "unit": "%",
         "formula": "Net Profit / Revenue × 100", "category": "profitability"},
        {"name": "EBITDA Ratio", "value": _pct(ebitda, revenue), "unit": "%",
         "formula": "EBITDA / Revenue × 100", "category": "profitability"},
        {"name": "Current Ratio", "value": _safe_div(current_assets, abs(current_liabilities)),
         "unit": "x", "formula": "Current Assets / Current Liabilities", "category": "liquidity"},
        {"name": "Quick Ratio", "value": _safe_div(current_assets - abs(inventory), abs(current_liabilities)),
         "unit": "x", "formula": "(Current Assets − Inventory) / Current Liabilities", "category": "liquidity"},
        {"name": "Debt-Equity Ratio", "value": _safe_div(abs(total_debt), abs(equity)),
         "unit": "x", "formula": "Total Debt / Equity", "category": "leverage"},
        {"name": "Interest Coverage", "value": _safe_div(ebitda, interest),
         "unit": "x", "formula": "EBITDA / Interest", "category": "leverage"},
        {"name": "Inventory Turnover", "value": _safe_div(abs(cogs), abs(inventory)),
         "unit": "x", "formula": "COGS / Avg Inventory", "category": "efficiency"},
        {"name": "Receivable Turnover", "value": _safe_div(abs(revenue), abs(debtors)),
         "unit": "x", "formula": "Revenue / Avg Debtors", "category": "efficiency"},
        {"name": "Payable Turnover", "value": _safe_div(abs(cogs), abs(creditors)),
         "unit": "x", "formula": "COGS / Avg Creditors", "category": "efficiency"},
        {"name": "Asset Turnover", "value": _safe_div(abs(revenue), abs(total_assets)),
         "unit": "x", "formula": "Revenue / Total Assets", "category": "efficiency"},
        {"name": "ROCE", "value": _pct(ebitda, abs(equity) + abs(total_debt)),
         "unit": "%", "formula": "EBIT / Capital Employed × 100", "category": "returns"},
        {"name": "ROE", "value": _pct(net_profit, abs(equity)),
         "unit": "%", "formula": "Net Profit / Equity × 100", "category": "returns"},
    ]

    return {
        "ratios": ratios,
        "components": {
            "revenue": revenue,
            "cogs": cogs,
            "gross_profit": gross_profit,
            "net_profit": net_profit,
            "ebitda": ebitda,
            "current_assets": current_assets,
            "current_liabilities": current_liabilities,
            "inventory": inventory,
            "total_debt": total_debt,
            "equity": equity,
            "fixed_assets": fixed_assets,
            "debtors": debtors,
            "creditors": creditors,
            "interest": interest,
            "depreciation": depreciation,
        },
    }


# ═══════════════════════════════════════════════════════════════════
#  4. WORKING CAPITAL ANALYTICS
# ═══════════════════════════════════════════════════════════════════

@router.get("/working-capital")
def working_capital(
    company_id: Optional[int] = None,
    branch_company_id: Optional[int] = None,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    company_ids = _resolve_company_ids(db, company_id, branch_company_id)

    def _group_total(groups):
        q = db.query(F.sum(LedgerMaster.closing_balance)).filter(
            LedgerMaster.primary_group.in_(groups)
        )
        q = _filter_company_ids(q, LedgerMaster.company_id, company_ids)
        return _float(q.scalar())

    debtors = abs(_group_total(["Sundry Debtors"]))
    creditors = abs(_group_total(["Sundry Creditors"]))
    inventory = abs(_group_total(["Stock-in-Hand"]))
    cash_bank = _group_total(["Cash-in-Hand", "Bank Accounts"])
    advances_asset = abs(_group_total(["Loans & Advances (Asset)", "Deposits (Asset)"]))
    bank_od = abs(_group_total(["Bank OD Accounts"]))
    duties = abs(_group_total(["Duties & Taxes"]))
    provisions = abs(_group_total(["Provisions"]))

    sales = abs(_group_total(["Sales Accounts"]))
    purchases = abs(_group_total(["Purchase Accounts"]))

    current_assets = debtors + inventory + cash_bank + advances_asset
    current_liabilities = creditors + bank_od + duties + provisions
    net_wc = current_assets - current_liabilities

    debtor_days = _safe_div(debtors * 365, sales, 0) if sales else None
    creditor_days = _safe_div(creditors * 365, purchases, 0) if purchases else None
    inv_days = _safe_div(inventory * 365, purchases, 0) if purchases else None
    ccc = None
    if debtor_days is not None and creditor_days is not None and inv_days is not None:
        ccc = round(debtor_days + inv_days - creditor_days)

    # Top debtors
    top_drs = db.query(
        LedgerMaster.name, LedgerMaster.closing_balance
    ).filter(
        LedgerMaster.primary_group == "Sundry Debtors",
        LedgerMaster.closing_balance != 0,
    )
    top_drs = _filter_company_ids(top_drs, LedgerMaster.company_id, company_ids)
    top_debtors = top_drs.order_by(LedgerMaster.closing_balance.desc()).limit(15).all()

    top_crs = db.query(
        LedgerMaster.name, LedgerMaster.closing_balance
    ).filter(
        LedgerMaster.primary_group == "Sundry Creditors",
        LedgerMaster.closing_balance != 0,
    )
    top_crs = _filter_company_ids(top_crs, LedgerMaster.company_id, company_ids)
    top_creditors = top_crs.order_by(LedgerMaster.closing_balance).limit(15).all()

    return {
        "summary": {
            "current_assets": current_assets,
            "current_liabilities": current_liabilities,
            "net_working_capital": net_wc,
            "debtor_days": debtor_days,
            "creditor_days": creditor_days,
            "inventory_days": inv_days,
            "cash_conversion_cycle": ccc,
        },
        "components": {
            "debtors": debtors,
            "creditors": creditors,
            "inventory": inventory,
            "cash_bank": cash_bank,
            "advances": advances_asset,
            "bank_od": bank_od,
        },
        "top_debtors": [{"name": r.name, "balance": _float(r.closing_balance)} for r in top_debtors],
        "top_creditors": [{"name": r.name, "balance": _float(r.closing_balance)} for r in top_creditors],
    }


# ═══════════════════════════════════════════════════════════════════
#  5. VARIANCE & MOVEMENT ANALYSIS
# ═══════════════════════════════════════════════════════════════════

@router.get("/variance")
def variance_analysis(
    company_id: Optional[int] = None,
    branch_company_id: Optional[int] = None,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Month-wise revenue, expense, and net movement."""
    company_ids = _resolve_company_ids(db, company_id, branch_company_id)

    q = db.query(
        extract("year", VoucherHeader.voucher_date).label("yr"),
        extract("month", VoucherHeader.voucher_date).label("mo"),
        VoucherHeader.voucher_type,
        F.sum(VoucherHeader.amount).label("total"),
        F.count(VoucherHeader.id).label("cnt"),
    )
    q = _company_filter(q, company_ids)
    q = _date_filter(q, date_from, date_to)
    rows = q.group_by("yr", "mo", VoucherHeader.voucher_type).order_by("yr", "mo").all()

    # Aggregate by month
    months: dict = {}
    for r in rows:
        key = f"{int(r.yr)}-{int(r.mo):02d}"
        if key not in months:
            months[key] = {"month": key, "sales": 0, "purchases": 0, "payments": 0,
                           "receipts": 0, "journals": 0, "others": 0, "total_vouchers": 0}
        vt = (r.voucher_type or "").lower()
        amt = _float(r.total)
        cnt = r.cnt
        months[key]["total_vouchers"] += cnt
        if "sales" in vt:
            months[key]["sales"] += amt
        elif "purchase" in vt:
            months[key]["purchases"] += amt
        elif "payment" in vt:
            months[key]["payments"] += amt
        elif "receipt" in vt:
            months[key]["receipts"] += amt
        elif "journal" in vt:
            months[key]["journals"] += amt
        else:
            months[key]["others"] += amt

    monthly = sorted(months.values(), key=lambda m: m["month"])

    # Top movers by ledger
    movers = db.query(
        VoucherLedgerLine.ledger_name,
        F.sum(case((VoucherLedgerLine.is_debit == True, VoucherLedgerLine.amount), else_=0)).label("dr"),
        F.sum(case((VoucherLedgerLine.is_debit == False, VoucherLedgerLine.amount), else_=0)).label("cr"),
        F.count(VoucherLedgerLine.id).label("cnt"),
    ).join(VoucherHeader, VoucherHeader.id == VoucherLedgerLine.voucher_id)
    movers = _company_filter(movers, company_ids)
    movers = _date_filter(movers, date_from, date_to)
    mover_rows = movers.group_by(VoucherLedgerLine.ledger_name).order_by(
        (F.sum(case((VoucherLedgerLine.is_debit == True, VoucherLedgerLine.amount), else_=0)) +
         F.sum(case((VoucherLedgerLine.is_debit == False, VoucherLedgerLine.amount), else_=0))).desc()
    ).limit(20).all()

    return {
        "monthly": monthly,
        "top_movers": [
            {
                "ledger": r.ledger_name,
                "total_dr": _float(r.dr),
                "total_cr": _float(r.cr),
                "net": _float(r.dr) - _float(r.cr),
                "txn_count": r.cnt,
            }
            for r in mover_rows
        ],
    }


# ═══════════════════════════════════════════════════════════════════
#  6. EXPENSE CONTROL ANALYTICS
# ═══════════════════════════════════════════════════════════════════

@router.get("/expense-control")
def expense_control(
    company_id: Optional[int] = None,
    branch_company_id: Optional[int] = None,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    company_ids = _resolve_company_ids(db, company_id, branch_company_id)

    # Expense ledgers with their groups
    exp_q = db.query(
        VoucherLedgerLine.ledger_name,
        LedgerMaster.primary_group,
        F.sum(VoucherLedgerLine.amount).label("total"),
        F.count(VoucherLedgerLine.id).label("cnt"),
    ).join(
        VoucherHeader, VoucherHeader.id == VoucherLedgerLine.voucher_id
    ).outerjoin(
        LedgerMaster,
        and_(
            LedgerMaster.company_id == VoucherHeader.company_id,
            F.lower(F.trim(LedgerMaster.name)) == F.lower(F.trim(VoucherLedgerLine.ledger_name)),
        ),
    ).filter(
        VoucherLedgerLine.is_debit == True,
        or_(
            LedgerMaster.primary_group.in_(["Direct Expenses", "Indirect Expenses"]),
            LedgerMaster.primary_group.is_(None),
        ),
    )
    exp_q = _company_filter(exp_q, company_ids)
    exp_q = _date_filter(exp_q, date_from, date_to)
    exp_rows = exp_q.group_by(
        VoucherLedgerLine.ledger_name, LedgerMaster.primary_group
    ).order_by(F.sum(VoucherLedgerLine.amount).desc()).limit(50).all()

    grand_total = sum(_float(r.total) for r in exp_rows)
    direct = sum(_float(r.total) for r in exp_rows if r.primary_group == "Direct Expenses")
    indirect = sum(_float(r.total) for r in exp_rows if r.primary_group == "Indirect Expenses")

    # Monthly expense trend
    trend_q = db.query(
        extract("year", VoucherHeader.voucher_date).label("yr"),
        extract("month", VoucherHeader.voucher_date).label("mo"),
        F.sum(VoucherLedgerLine.amount).label("total"),
    ).join(
        VoucherHeader, VoucherHeader.id == VoucherLedgerLine.voucher_id
    ).outerjoin(
        LedgerMaster,
        and_(
            LedgerMaster.company_id == VoucherHeader.company_id,
            F.lower(F.trim(LedgerMaster.name)) == F.lower(F.trim(VoucherLedgerLine.ledger_name)),
        ),
    ).filter(
        VoucherLedgerLine.is_debit == True,
        LedgerMaster.primary_group.in_(["Direct Expenses", "Indirect Expenses"]),
    )
    trend_q = _company_filter(trend_q, company_ids)
    trend_q = _date_filter(trend_q, date_from, date_to)
    trend_rows = trend_q.group_by("yr", "mo").order_by("yr", "mo").all()

    return {
        "summary": {
            "total_expenses": grand_total,
            "direct_expenses": direct,
            "indirect_expenses": indirect,
            "direct_pct": _pct(direct, grand_total),
            "indirect_pct": _pct(indirect, grand_total),
        },
        "top_expenses": [
            {
                "ledger": r.ledger_name,
                "group": r.primary_group or "Unmapped",
                "amount": _float(r.total),
                "pct": _pct(_float(r.total), grand_total),
                "txn_count": r.cnt,
            }
            for r in exp_rows
        ],
        "monthly_trend": [
            {"month": f"{int(r.yr)}-{int(r.mo):02d}", "amount": _float(r.total)}
            for r in trend_rows
        ],
    }


# ═══════════════════════════════════════════════════════════════════
#  7. LEDGER INTELLIGENCE
# ═══════════════════════════════════════════════════════════════════

@router.get("/ledger-intel")
def ledger_intelligence(
    company_id: Optional[int] = None,
    branch_company_id: Optional[int] = None,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    company_ids = _resolve_company_ids(db, company_id, branch_company_id)

    # Ledger activity summary
    activity = db.query(
        VoucherLedgerLine.ledger_name,
        LedgerMaster.primary_group,
        LedgerMaster.opening_balance,
        LedgerMaster.closing_balance,
        F.count(VoucherLedgerLine.id).label("txn_count"),
        F.sum(case((VoucherLedgerLine.is_debit == True, VoucherLedgerLine.amount), else_=0)).label("dr"),
        F.sum(case((VoucherLedgerLine.is_debit == False, VoucherLedgerLine.amount), else_=0)).label("cr"),
    ).join(
        VoucherHeader, VoucherHeader.id == VoucherLedgerLine.voucher_id
    ).outerjoin(
        LedgerMaster,
        and_(
            LedgerMaster.company_id == VoucherHeader.company_id,
            F.lower(F.trim(LedgerMaster.name)) == F.lower(F.trim(VoucherLedgerLine.ledger_name)),
        ),
    )
    activity = _company_filter(activity, company_ids)
    activity = _date_filter(activity, date_from, date_to)
    act_rows = activity.group_by(
        VoucherLedgerLine.ledger_name,
        LedgerMaster.primary_group,
        LedgerMaster.opening_balance,
        LedgerMaster.closing_balance,
    ).order_by(F.count(VoucherLedgerLine.id).desc()).limit(50).all()

    # Dormant ledgers (have balance but no transactions)
    # Get all ledgers with balance
    active_ledger_names = db.query(
        F.distinct(VoucherLedgerLine.ledger_name)
    ).join(VoucherHeader, VoucherHeader.id == VoucherLedgerLine.voucher_id)
    active_ledger_names = _company_filter(active_ledger_names, company_ids)
    active_ledger_names = _date_filter(active_ledger_names, date_from, date_to)
    active_names = {r[0] for r in active_ledger_names.all()}

    dormant_q = db.query(LedgerMaster).filter(
        LedgerMaster.closing_balance != 0
    )
    dormant_q = _filter_company_ids(dormant_q, LedgerMaster.company_id, company_ids)
    dormant = [
        l for l in dormant_q.limit(500).all()
        if l.name not in active_names
    ][:20]

    # Journal-heavy ledgers
    journal_ledgers = db.query(
        VoucherLedgerLine.ledger_name,
        F.count(VoucherLedgerLine.id).label("journal_txns"),
    ).join(
        VoucherHeader, VoucherHeader.id == VoucherLedgerLine.voucher_id
    ).filter(
        VoucherHeader.voucher_type.ilike("Journal%"),
    )
    journal_ledgers = _company_filter(journal_ledgers, company_ids)
    journal_ledgers = _date_filter(journal_ledgers, date_from, date_to)
    jl_rows = journal_ledgers.group_by(VoucherLedgerLine.ledger_name).order_by(
        F.count(VoucherLedgerLine.id).desc()
    ).limit(15).all()

    # Group distribution
    group_dist = db.query(
        LedgerMaster.primary_group,
        F.count(LedgerMaster.id).label("cnt"),
        F.sum(LedgerMaster.closing_balance).label("total_bal"),
    )
    group_dist = _filter_company_ids(group_dist, LedgerMaster.company_id, company_ids)
    gd_rows = group_dist.group_by(LedgerMaster.primary_group).order_by(
        F.count(LedgerMaster.id).desc()
    ).all()

    return {
        "ledger_activity": [
            {
                "ledger": r.ledger_name,
                "group": r.primary_group,
                "opening": _float(r.opening_balance),
                "closing": _float(r.closing_balance),
                "txn_count": r.txn_count,
                "total_dr": _float(r.dr),
                "total_cr": _float(r.cr),
                "net_movement": _float(r.dr) - _float(r.cr),
            }
            for r in act_rows
        ],
        "dormant_ledgers": [
            {
                "ledger": l.name,
                "group": l.primary_group,
                "balance": _float(l.closing_balance),
            }
            for l in dormant
        ],
        "journal_heavy_ledgers": [
            {"ledger": r.ledger_name, "journal_txns": r.journal_txns}
            for r in jl_rows
        ],
        "group_distribution": [
            {"group": r.primary_group or "Unmapped", "count": r.cnt, "total_balance": _float(r.total_bal)}
            for r in gd_rows
        ],
    }


# ═══════════════════════════════════════════════════════════════════
#  8. PARTY & VENDOR ANALYTICS
# ═══════════════════════════════════════════════════════════════════

@router.get("/party-analytics")
def party_analytics(
    company_id: Optional[int] = None,
    branch_company_id: Optional[int] = None,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    company_ids = _resolve_company_ids(db, company_id, branch_company_id)

    # Top customers by sales
    sales_q = db.query(
        VoucherHeader.party_name,
        F.sum(VoucherHeader.amount).label("total"),
        F.count(VoucherHeader.id).label("cnt"),
    ).filter(
        VoucherHeader.voucher_type.ilike("Sales%"),
        VoucherHeader.party_name.isnot(None),
    )
    sales_q = _company_filter(sales_q, company_ids)
    sales_q = _date_filter(sales_q, date_from, date_to)
    top_customers = sales_q.group_by(VoucherHeader.party_name).order_by(
        F.sum(VoucherHeader.amount).desc()
    ).limit(20).all()

    total_sales = sum(_float(r.total) for r in top_customers)

    # Top suppliers by purchases
    purchase_q = db.query(
        VoucherHeader.party_name,
        F.sum(VoucherHeader.amount).label("total"),
        F.count(VoucherHeader.id).label("cnt"),
    ).filter(
        VoucherHeader.voucher_type.ilike("Purchase%"),
        VoucherHeader.party_name.isnot(None),
    )
    purchase_q = _company_filter(purchase_q, company_ids)
    purchase_q = _date_filter(purchase_q, date_from, date_to)
    top_suppliers = purchase_q.group_by(VoucherHeader.party_name).order_by(
        F.sum(VoucherHeader.amount).desc()
    ).limit(20).all()

    total_purchases = sum(_float(r.total) for r in top_suppliers)

    # Customer monthly trend (top 5 customers)
    top5_names = [r.party_name for r in top_customers[:5]]
    monthly_cust = []
    if top5_names:
        mc_q = db.query(
            extract("year", VoucherHeader.voucher_date).label("yr"),
            extract("month", VoucherHeader.voucher_date).label("mo"),
            VoucherHeader.party_name,
            F.sum(VoucherHeader.amount).label("total"),
        ).filter(
            VoucherHeader.voucher_type.ilike("Sales%"),
            VoucherHeader.party_name.in_(top5_names),
        )
        mc_q = _company_filter(mc_q, company_ids)
        mc_q = _date_filter(mc_q, date_from, date_to)
        mc_rows = mc_q.group_by("yr", "mo", VoucherHeader.party_name).order_by("yr", "mo").all()
        for r in mc_rows:
            monthly_cust.append({
                "month": f"{int(r.yr)}-{int(r.mo):02d}",
                "party": r.party_name,
                "amount": _float(r.total),
            })

    # Concentration risk: top customer % of total
    concentration = []
    running = 0
    for r in top_customers[:10]:
        running += _float(r.total)
        concentration.append({
            "party": r.party_name,
            "amount": _float(r.total),
            "pct": _pct(_float(r.total), total_sales),
            "cumulative_pct": _pct(running, total_sales),
        })

    return {
        "top_customers": [
            {"party": r.party_name, "amount": _float(r.total), "count": r.cnt,
             "pct": _pct(_float(r.total), total_sales)}
            for r in top_customers
        ],
        "top_suppliers": [
            {"party": r.party_name, "amount": _float(r.total), "count": r.cnt,
             "pct": _pct(_float(r.total), total_purchases)}
            for r in top_suppliers
        ],
        "concentration": concentration,
        "monthly_customer_trend": monthly_cust,
        "total_sales": total_sales,
        "total_purchases": total_purchases,
    }


# ═══════════════════════════════════════════════════════════════════
#  9. GST / TDS INTELLIGENCE
# ═══════════════════════════════════════════════════════════════════

@router.get("/gst-tds")
def gst_tds_intelligence(
    company_id: Optional[int] = None,
    branch_company_id: Optional[int] = None,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    company_ids = _resolve_company_ids(db, company_id, branch_company_id)

    # Monthly GST breakdown from tax lines
    gst_q = db.query(
        extract("year", VoucherHeader.voucher_date).label("yr"),
        extract("month", VoucherHeader.voucher_date).label("mo"),
        VoucherTaxLine.tax_type,
        F.sum(VoucherTaxLine.taxable_amount).label("taxable"),
        F.sum(VoucherTaxLine.tax_amount).label("tax"),
        F.count(VoucherTaxLine.id).label("cnt"),
    ).join(
        VoucherHeader, VoucherHeader.id == VoucherTaxLine.voucher_id
    )
    gst_q = _company_filter(gst_q, company_ids)
    gst_q = _date_filter(gst_q, date_from, date_to)
    gst_rows = gst_q.group_by("yr", "mo", VoucherTaxLine.tax_type).order_by("yr", "mo").all()

    monthly_gst: dict = {}
    for r in gst_rows:
        key = f"{int(r.yr)}-{int(r.mo):02d}"
        if key not in monthly_gst:
            monthly_gst[key] = {"month": key, "cgst": 0, "sgst": 0, "igst": 0, "cess": 0, "total_taxable": 0, "total_tax": 0}
        tax_type = (r.tax_type or "").upper()
        amt = _float(r.tax)
        taxable = _float(r.taxable)
        monthly_gst[key]["total_tax"] += amt
        monthly_gst[key]["total_taxable"] += taxable
        if "CGST" in tax_type:
            monthly_gst[key]["cgst"] += amt
        elif "SGST" in tax_type:
            monthly_gst[key]["sgst"] += amt
        elif "IGST" in tax_type:
            monthly_gst[key]["igst"] += amt
        elif "CESS" in tax_type:
            monthly_gst[key]["cess"] += amt

    # Tax-related ledger balances
    tax_ledgers = db.query(
        LedgerMaster.name,
        LedgerMaster.primary_group,
        LedgerMaster.opening_balance,
        LedgerMaster.closing_balance,
    ).filter(
        or_(
            LedgerMaster.primary_group == "Duties & Taxes",
            LedgerMaster.name.ilike("%GST%"),
            LedgerMaster.name.ilike("%TDS%"),
            LedgerMaster.name.ilike("%tax%"),
        ),
    )
    tax_ledgers = _filter_company_ids(tax_ledgers, LedgerMaster.company_id, company_ids)
    tl_rows = tax_ledgers.order_by(LedgerMaster.closing_balance.desc()).all()

    # Tax-related journal entries
    tax_journals = db.query(
        VoucherHeader.voucher_date,
        VoucherHeader.voucher_number,
        VoucherHeader.amount,
        VoucherHeader.narration,
    ).filter(
        VoucherHeader.voucher_type.ilike("Journal%"),
        or_(
            VoucherHeader.narration.ilike("%GST%"),
            VoucherHeader.narration.ilike("%TDS%"),
            VoucherHeader.narration.ilike("%tax%"),
        ),
    )
    tax_journals = _company_filter(tax_journals, company_ids)
    tax_journals = _date_filter(tax_journals, date_from, date_to)
    tj_rows = tax_journals.order_by(VoucherHeader.amount.desc()).limit(20).all()

    return {
        "monthly_gst": sorted(monthly_gst.values(), key=lambda m: m["month"]),
        "tax_ledgers": [
            {
                "ledger": r.name,
                "group": r.primary_group,
                "opening": _float(r.opening_balance),
                "closing": _float(r.closing_balance),
                "movement": _float(r.closing_balance) - _float(r.opening_balance),
            }
            for r in tl_rows
        ],
        "tax_journals": [
            {
                "date": r.voucher_date.isoformat() if r.voucher_date else None,
                "number": r.voucher_number,
                "amount": _float(r.amount),
                "narration": (r.narration or "")[:150],
            }
            for r in tj_rows
        ],
    }


# ═══════════════════════════════════════════════════════════════════
#  10. COMMENTARY & AI INSIGHTS
# ═══════════════════════════════════════════════════════════════════

@router.get("/commentary")
def commentary_insights(
    company_id: Optional[int] = None,
    branch_company_id: Optional[int] = None,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Auto-generated commentary from Tally data patterns."""
    insights = []
    company_ids = _resolve_company_ids(db, company_id, branch_company_id)

    # Get variance data for analysis
    def _group_total(groups):
        q = db.query(F.sum(LedgerMaster.closing_balance)).filter(
            LedgerMaster.primary_group.in_(groups)
        )
        q = _filter_company_ids(q, LedgerMaster.company_id, company_ids)
        return _float(q.scalar())

    sales_total = abs(_group_total(["Sales Accounts"]))
    purchase_total = abs(_group_total(["Purchase Accounts"]))
    direct_exp_total = abs(_group_total(["Direct Expenses"]))
    indirect_exp_total = abs(_group_total(["Indirect Expenses"]))
    debtors = abs(_group_total(["Sundry Debtors"]))
    creditors = abs(_group_total(["Sundry Creditors"]))
    cash_bank = _group_total(["Cash-in-Hand", "Bank Accounts"])
    inventory = abs(_group_total(["Stock-in-Hand"]))

    revenue = sales_total
    gp = revenue - purchase_total - direct_exp_total
    np = gp - indirect_exp_total

    # 1. Profitability insight
    gp_pct = _pct(gp, revenue) if revenue else None
    np_pct = _pct(np, revenue) if revenue else None
    if gp_pct is not None:
        sentiment = "healthy" if gp_pct > 30 else ("moderate" if gp_pct > 15 else "low")
        insights.append({
            "category": "profitability",
            "icon": "trending-up",
            "title": f"Gross margin is {gp_pct}%",
            "description": f"Revenue ₹{revenue:,.0f} with gross profit ₹{gp:,.0f}. Margin is {sentiment}.",
            "sentiment": sentiment,
        })
    if np_pct is not None:
        sentiment = "healthy" if np_pct > 10 else ("moderate" if np_pct > 0 else "concern")
        insights.append({
            "category": "profitability",
            "icon": "bar-chart",
            "title": f"Net profit margin is {np_pct}%",
            "description": f"Net profit ₹{np:,.0f} after indirect expenses of ₹{indirect_exp_total:,.0f}.",
            "sentiment": sentiment,
        })

    # 2. Working capital stress
    current_assets = debtors + cash_bank + inventory
    current_liabilities = creditors
    nwc = current_assets - current_liabilities
    if current_liabilities > 0:
        cr = round(current_assets / current_liabilities, 2)
        sentiment = "healthy" if cr > 1.5 else ("moderate" if cr > 1 else "concern")
        insights.append({
            "category": "working_capital",
            "icon": "wallet",
            "title": f"Current ratio is {cr}x",
            "description": f"Current assets ₹{current_assets:,.0f} vs liabilities ₹{current_liabilities:,.0f}." +
                           (" Working capital looks tight." if sentiment == "concern" else ""),
            "sentiment": sentiment,
        })

    # 3. Cash position
    if cash_bank < 0:
        insights.append({
            "category": "cash",
            "icon": "alert-triangle",
            "title": "Negative cash/bank position",
            "description": f"Net cash & bank balance is ₹{cash_bank:,.0f}. Check for OD reliance.",
            "sentiment": "concern",
        })
    elif cash_bank > 0 and revenue > 0:
        cash_days = round(cash_bank / (revenue / 365))
        insights.append({
            "category": "cash",
            "icon": "landmark",
            "title": f"Cash covers ~{cash_days} days of revenue",
            "description": f"Cash/bank position ₹{cash_bank:,.0f} against daily revenue of ~₹{revenue / 365:,.0f}.",
            "sentiment": "healthy" if cash_days > 30 else "moderate",
        })

    # 4. Debtor stress
    if revenue > 0 and debtors > 0:
        debtor_days = round(debtors / revenue * 365)
        sentiment = "healthy" if debtor_days < 45 else ("moderate" if debtor_days < 90 else "concern")
        insights.append({
            "category": "receivables",
            "icon": "users",
            "title": f"Average debtor days: {debtor_days}",
            "description": f"Outstanding receivables ₹{debtors:,.0f} against annual revenue ₹{revenue:,.0f}.",
            "sentiment": sentiment,
        })

    # 5. Expense pressure
    if revenue > 0:
        exp_ratio = _pct(indirect_exp_total, revenue)
        if exp_ratio and exp_ratio > 25:
            insights.append({
                "category": "expenses",
                "icon": "receipt",
                "title": f"Indirect expenses at {exp_ratio}% of revenue",
                "description": f"Overhead of ₹{indirect_exp_total:,.0f} may need attention.",
                "sentiment": "concern" if exp_ratio > 40 else "moderate",
            })

    # 6. Journal dependency
    total_q = db.query(F.count(VoucherHeader.id))
    total_q = _company_filter(total_q, company_ids)
    total_q = _date_filter(total_q, date_from, date_to)
    total_count = total_q.scalar() or 1

    journal_q = db.query(F.count(VoucherHeader.id)).filter(VoucherHeader.voucher_type.ilike("Journal%"))
    journal_q = _company_filter(journal_q, company_ids)
    journal_q = _date_filter(journal_q, date_from, date_to)
    journal_count = journal_q.scalar() or 0
    j_pct = round(journal_count / total_count * 100, 1)
    if j_pct > 15:
        insights.append({
            "category": "data_quality",
            "icon": "file-text",
            "title": f"High journal reliance ({j_pct}%)",
            "description": f"{journal_count} journals out of {total_count} total vouchers. "
                           "Review for manual adjustments.",
            "sentiment": "moderate" if j_pct < 30 else "concern",
        })

    # 7. Top expense call-out
    top_exp = db.query(
        VoucherLedgerLine.ledger_name,
        F.sum(VoucherLedgerLine.amount).label("total"),
    ).join(
        VoucherHeader, VoucherHeader.id == VoucherLedgerLine.voucher_id
    ).outerjoin(
        LedgerMaster,
        and_(
            LedgerMaster.company_id == VoucherHeader.company_id,
            F.lower(F.trim(LedgerMaster.name)) == F.lower(F.trim(VoucherLedgerLine.ledger_name)),
        ),
    ).filter(
        VoucherLedgerLine.is_debit == True,
        LedgerMaster.primary_group.in_(["Indirect Expenses"]),
    )
    top_exp = _company_filter(top_exp, company_ids)
    top_exp = _date_filter(top_exp, date_from, date_to)
    top3 = top_exp.group_by(VoucherLedgerLine.ledger_name).order_by(
        F.sum(VoucherLedgerLine.amount).desc()
    ).limit(3).all()

    if top3:
        names = ", ".join(r.ledger_name for r in top3)
        insights.append({
            "category": "expenses",
            "icon": "trending-up",
            "title": "Largest indirect expenses",
            "description": f"Top overhead accounts: {names}.",
            "sentiment": "info",
        })

    return {"insights": insights}

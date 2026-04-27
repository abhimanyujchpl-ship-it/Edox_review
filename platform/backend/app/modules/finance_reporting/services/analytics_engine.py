"""Analytics & Insights Engine.

Auto-generated insights including:
  - Variance explanations
  - Trend analysis
  - KPI dashboard (Gross margin, EBITDA, Working capital metrics)
  - Comparative insights
"""

from __future__ import annotations
from collections import defaultdict
from decimal import Decimal
from datetime import date, timedelta

from sqlalchemy import func as sa_func, case, and_, extract
from sqlalchemy.orm import Session

from app.models.masters import LedgerMaster
from app.models.voucher import VoucherHeader, VoucherLedgerLine
from app.models.financial import FinancialPeriod, FinancialLineItem
from app.core.company_scope import get_company_scope_ids


def compute_kpis(db: Session, company_id: int, period_id: int) -> dict:
    """Compute key financial KPIs for a period."""
    period = db.query(FinancialPeriod).filter(FinancialPeriod.id == period_id).first()
    if not period:
        raise ValueError("Period not found")

    items = (
        db.query(FinancialLineItem)
        .filter(FinancialLineItem.period_id == period_id)
        .all()
    )

    # Extract amounts from line items by matching labels
    def _find_amount(statement: str, label_contains: str, is_total: bool = True) -> float:
        for item in items:
            if item.statement != statement:
                continue
            if is_total and not item.is_total:
                continue
            if label_contains.upper() in (item.label or "").upper():
                return float(item.current_amount or 0)
        return 0.0

    def _find_note_amount(note_ref: str) -> float:
        for item in items:
            if item.note_ref == note_ref and not item.is_heading and not item.is_total:
                return float(item.current_amount or 0)
        return 0.0

    # P&L figures
    revenue = _find_amount("profit_loss", "TOTAL REVENUE")
    total_expenses = _find_amount("profit_loss", "TOTAL EXPENSES")
    pbt = _find_amount("profit_loss", "PROFIT BEFORE TAX")
    pat = _find_amount("profit_loss", "PROFIT FOR THE PERIOD") or _find_amount("profit_loss", "PROFIT FOR THE YEAR")
    cogs = _find_note_amount("26") + _find_note_amount("27") + _find_note_amount("28")
    employee_cost = _find_note_amount("29") or _find_note_amount("37")
    depreciation = _find_note_amount("31") or _find_note_amount("39")
    finance_cost = _find_note_amount("30") or _find_note_amount("38")
    other_expenses = _find_note_amount("32") or _find_note_amount("40")

    # BS figures
    total_assets = _find_amount("balance_sheet", "TOTAL ASSETS")
    total_equity_liabilities = _find_amount("balance_sheet", "TOTAL EQUITY")
    trade_receivables = _find_note_amount("20") or _find_note_amount("25")
    inventories = _find_note_amount("19") or _find_note_amount("23")
    cash = _find_note_amount("21") or _find_note_amount("26")
    trade_payables = _find_note_amount("9")
    current_investments = _find_note_amount("18") or _find_note_amount("24")
    short_term_loans = _find_note_amount("22") or _find_note_amount("28")
    other_current_assets = _find_note_amount("23") or _find_note_amount("31")

    # Compute current assets & liabilities from sections
    bs_items = [i for i in items if i.statement == "balance_sheet"]
    current_assets = sum(
        float(i.current_amount or 0)
        for i in bs_items
        if i.section == "current_assets" and not i.is_heading and not i.is_total and i.note_ref
    )
    current_liabilities = sum(
        float(i.current_amount or 0)
        for i in bs_items
        if i.section == "current_liabilities" and not i.is_heading and not i.is_total and i.note_ref
    )
    equity = sum(
        float(i.current_amount or 0)
        for i in bs_items
        if i.section == "equity" and not i.is_heading and not i.is_total and i.note_ref
    )

    # KPIs
    gross_profit = revenue - cogs
    ebitda = pbt + depreciation + finance_cost
    working_capital = current_assets - current_liabilities

    kpis = {
        "profitability": {
            "revenue": revenue,
            "gross_profit": gross_profit,
            "gross_margin": (gross_profit / revenue * 100) if revenue else 0,
            "ebitda": ebitda,
            "ebitda_margin": (ebitda / revenue * 100) if revenue else 0,
            "net_profit": pat,
            "net_margin": (pat / revenue * 100) if revenue else 0,
            "roe": (pat / equity * 100) if equity else 0,
            "roa": (pat / total_assets * 100) if total_assets else 0,
        },
        "liquidity": {
            "current_ratio": (current_assets / current_liabilities) if current_liabilities else 0,
            "quick_ratio": ((current_assets - inventories) / current_liabilities) if current_liabilities else 0,
            "cash_ratio": (cash / current_liabilities) if current_liabilities else 0,
            "working_capital": working_capital,
        },
        "efficiency": {
            "receivable_days": (trade_receivables / revenue * 365) if revenue else 0,
            "payable_days": (trade_payables / cogs * 365) if cogs else 0,
            "inventory_days": (inventories / cogs * 365) if cogs else 0,
            "cash_conversion_cycle": 0,  # computed below
            "asset_turnover": (revenue / total_assets) if total_assets else 0,
        },
        "solvency": {
            "debt_equity_ratio": ((total_assets - equity) / equity) if equity else 0,
            "interest_coverage": (ebitda / finance_cost) if finance_cost else 0,
        },
        "summary": {
            "total_assets": total_assets,
            "total_equity": equity,
            "current_assets": current_assets,
            "current_liabilities": current_liabilities,
            "total_expenses": total_expenses,
        },
    }

    # Cash conversion cycle
    recv_days = kpis["efficiency"]["receivable_days"]
    inv_days = kpis["efficiency"]["inventory_days"]
    pay_days = kpis["efficiency"]["payable_days"]
    kpis["efficiency"]["cash_conversion_cycle"] = recv_days + inv_days - pay_days

    return kpis


def compute_variance_analysis(db: Session, company_id: int, period_id: int) -> dict:
    """Compute period-over-period variance analysis."""
    period = db.query(FinancialPeriod).filter(FinancialPeriod.id == period_id).first()
    if not period:
        raise ValueError("Period not found")

    items = (
        db.query(FinancialLineItem)
        .filter(FinancialLineItem.period_id == period_id)
        .order_by(FinancialLineItem.statement, FinancialLineItem.display_order)
        .all()
    )

    variances = []
    for item in items:
        if item.is_heading or not item.note_ref:
            continue

        current = float(item.current_amount or 0)
        previous = float(item.previous_amount or 0)
        change = current - previous
        pct_change = (change / abs(previous) * 100) if previous != 0 else (100 if current != 0 else 0)

        # Auto-explanation
        explanation = ""
        if abs(pct_change) > 50:
            direction = "increased" if change > 0 else "decreased"
            explanation = f"{item.label} {direction} by {abs(pct_change):.1f}% (₹{abs(change):,.0f})"

        variances.append({
            "id": item.id,
            "statement": item.statement,
            "section": item.section,
            "label": item.label,
            "note_ref": item.note_ref,
            "current_amount": current,
            "previous_amount": previous,
            "change": change,
            "change_pct": round(pct_change, 2),
            "is_significant": abs(pct_change) > 10,
            "auto_explanation": explanation,
        })

    # Sort by absolute variance for significance
    variances.sort(key=lambda x: abs(x["change"]), reverse=True)

    return {
        "period": {"id": period.id, "name": period.name},
        "variances": variances,
        "significant_count": sum(1 for v in variances if v["is_significant"]),
        "total_items": len(variances),
    }


def compute_trend_analysis(db: Session, company_id: int, period_id: int) -> dict:
    """Compute monthly trend analysis for key metrics."""
    period = db.query(FinancialPeriod).filter(FinancialPeriod.id == period_id).first()
    if not period:
        raise ValueError("Period not found")
    company_ids = get_company_scope_ids(db, int(company_id), active_only=False)

    # Monthly revenue and expense trends
    monthly_data = (
        db.query(
            extract("year", VoucherHeader.voucher_date).label("yr"),
            extract("month", VoucherHeader.voucher_date).label("mo"),
            sa_func.coalesce(
                sa_func.sum(
                    case((VoucherLedgerLine.is_debit == False, VoucherLedgerLine.amount), else_=Decimal(0))
                ), Decimal(0),
            ).label("credit"),
            sa_func.coalesce(
                sa_func.sum(
                    case((VoucherLedgerLine.is_debit == True, VoucherLedgerLine.amount), else_=Decimal(0))
                ), Decimal(0),
            ).label("debit"),
        )
        .join(VoucherHeader, VoucherLedgerLine.voucher_id == VoucherHeader.id)
        .filter(
            VoucherHeader.company_id.in_(company_ids),
            VoucherHeader.voucher_date >= period.start_date,
            VoucherHeader.voucher_date <= period.end_date,
            VoucherHeader.is_cancelled == False,
        )
        .group_by("yr", "mo")
        .order_by("yr", "mo")
        .all()
    )

    # Revenue by month (from sales accounts)
    sales_groups = {"Sales Accounts", "B2b Sales"}
    sales_ledger_names = set(
        name for (name,) in
        db.query(LedgerMaster.name)
        .filter(LedgerMaster.company_id.in_(company_ids), LedgerMaster.parent.in_(sales_groups))
        .all()
    )

    monthly_revenue = (
        db.query(
            extract("year", VoucherHeader.voucher_date).label("yr"),
            extract("month", VoucherHeader.voucher_date).label("mo"),
            sa_func.coalesce(
                sa_func.sum(VoucherLedgerLine.amount), Decimal(0)
            ).label("amount"),
        )
        .join(VoucherHeader, VoucherLedgerLine.voucher_id == VoucherHeader.id)
        .filter(
            VoucherHeader.company_id.in_(company_ids),
            VoucherHeader.voucher_date >= period.start_date,
            VoucherHeader.voucher_date <= period.end_date,
            VoucherHeader.is_cancelled == False,
            VoucherLedgerLine.ledger_name.in_(sales_ledger_names),
            VoucherLedgerLine.is_debit == False,
        )
        .group_by("yr", "mo")
        .order_by("yr", "mo")
        .all()
    )

    months = []
    revenue_trend = []
    for yr, mo, amount in monthly_revenue:
        month_label = date(int(yr), int(mo), 1).strftime("%b %Y")
        months.append(month_label)
        revenue_trend.append(float(amount))

    return {
        "months": months,
        "revenue_trend": revenue_trend,
        "activity_summary": [
            {"month": date(int(yr), int(mo), 1).strftime("%b %Y"), "credit": float(cr), "debit": float(dr)}
            for yr, mo, cr, dr in monthly_data
        ],
    }


def generate_insights(db: Session, company_id: int, period_id: int) -> list[dict]:
    """Generate auto insights/commentary from financial data."""
    kpis = compute_kpis(db, company_id, period_id)
    insights = []

    prof = kpis["profitability"]
    liq = kpis["liquidity"]
    eff = kpis["efficiency"]

    # Profitability insights
    if prof["gross_margin"] > 40:
        insights.append({"type": "positive", "category": "Profitability", "message": f"Strong gross margin of {prof['gross_margin']:.1f}%"})
    elif prof["gross_margin"] < 20:
        insights.append({"type": "warning", "category": "Profitability", "message": f"Low gross margin of {prof['gross_margin']:.1f}% — review pricing strategy"})

    if prof["net_margin"] < 0:
        insights.append({"type": "critical", "category": "Profitability", "message": f"Net loss of ₹{abs(prof['net_profit']):,.0f} — company is not profitable"})
    elif prof["net_margin"] > 15:
        insights.append({"type": "positive", "category": "Profitability", "message": f"Healthy net margin of {prof['net_margin']:.1f}%"})

    if prof["ebitda"] > 0:
        insights.append({"type": "info", "category": "Profitability", "message": f"EBITDA of ₹{prof['ebitda']:,.0f} ({prof['ebitda_margin']:.1f}% margin)"})

    # Liquidity insights
    if liq["current_ratio"] < 1:
        insights.append({"type": "critical", "category": "Liquidity", "message": f"Current ratio below 1 ({liq['current_ratio']:.2f}) — potential liquidity risk"})
    elif liq["current_ratio"] > 3:
        insights.append({"type": "info", "category": "Liquidity", "message": f"High current ratio ({liq['current_ratio']:.2f}) — excess idle working capital"})
    else:
        insights.append({"type": "positive", "category": "Liquidity", "message": f"Healthy current ratio of {liq['current_ratio']:.2f}"})

    # Efficiency insights
    if eff["receivable_days"] > 90:
        insights.append({"type": "warning", "category": "Efficiency", "message": f"High receivable days ({eff['receivable_days']:.0f} days) — collection may be slow"})
    if eff["inventory_days"] > 120:
        insights.append({"type": "warning", "category": "Efficiency", "message": f"High inventory days ({eff['inventory_days']:.0f} days) — potential overstocking"})
    if eff["cash_conversion_cycle"] > 90:
        insights.append({"type": "warning", "category": "Efficiency", "message": f"Long cash conversion cycle ({eff['cash_conversion_cycle']:.0f} days)"})

    # Working capital insight
    wc = liq["working_capital"]
    if wc < 0:
        insights.append({"type": "critical", "category": "Working Capital", "message": f"Negative working capital of ₹{abs(wc):,.0f}"})

    return insights

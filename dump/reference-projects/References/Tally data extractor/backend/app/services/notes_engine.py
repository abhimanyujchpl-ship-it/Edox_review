"""Notes to Accounts engine — enriches FinancialNote rows with structured,
sectioned table_data grouped by Tally parent group, and validates note totals
against the corresponding Balance Sheet / P&L line item amounts.

Called by financial_engine.compute_financials() after the ledger aggregation
step, so that notes are always in sync with the statement computation.

table_data row format (backward-compatible with plain {label, current, previous}):
  {"type": "row",            "label": str, "current": float, "previous": float, "group"?: str}
  {"type": "section_header", "label": str}
  {"type": "subtotal",       "label": str, "current": float, "previous": float}
  {"type": "total",          "label": str, "current": float, "previous": float}
"""

from __future__ import annotations
from collections import defaultdict
from decimal import Decimal
from sqlalchemy.orm import Session

from app.models.financial import FinancialNote, FinancialLineItem


# ─────────────────────────────────────────────────────────────────────────────
# Note type identifiers (note_number → note_type)
# ─────────────────────────────────────────────────────────────────────────────

NOTE_TYPE_MAP: dict[str, str] = {
    # Balance Sheet — Equity & Liabilities
    "1":  "share_capital",
    "2":  "reserves_surplus",
    "3":  "share_warrants",
    "4":  "long_term_borrowings",
    "5":  "deferred_tax_liability",
    "6":  "other_long_term_liabilities",
    "7":  "long_term_provisions",
    "8":  "short_term_borrowings",
    "9":  "trade_payables",
    "10": "other_current_liabilities",
    "11": "short_term_provisions",
    # Balance Sheet — Assets
    "12": "ppe",
    "13": "intangible_assets",
    "14": "non_current_investments",
    "15": "deferred_tax_asset",
    "16": "long_term_loans_advances",
    "17": "other_non_current_assets",
    "18": "current_investments",
    "19": "inventories",
    "20": "trade_receivables",
    "21": "cash_equivalents",
    "22": "short_term_loans_advances",
    "23": "other_current_assets",
    # P&L — Revenue
    "24": "revenue_operations",
    "25": "other_income",
    # P&L — Expenses
    "26": "cost_materials",
    "27": "purchases",
    "28": "change_inventories",
    "29": "employee_benefits",
    "30": "finance_costs",
    "31": "depreciation",
    "32": "other_expenses",
    "33": "tax_expense",
}

# ─────────────────────────────────────────────────────────────────────────────
# Friendly display labels for Tally group names used as section headers
# ─────────────────────────────────────────────────────────────────────────────

SECTION_LABEL_OVERRIDES: dict[str, str] = {
    # Equity
    "Capital Account":              "Owner's Capital",
    "Share Capital":                "Share Capital",
    "Reserves & Surplus":           "Reserves",
    "Reserves and Surplus":         "Reserves",
    "Retained Earnings":            "Retained Earnings",
    "Profit & Loss A/c":            "Retained Earnings (Carried Forward)",
    "Profit and Loss Account":      "Retained Earnings (Carried Forward)",
    "Profit & Loss Account":        "Retained Earnings (Carried Forward)",
    "P&L A/c":                      "Retained Earnings (Carried Forward)",
    # Non-current liabilities
    "Secured Loans":                "Secured Borrowings",
    "Long-Term Borrowings":         "Long-Term Secured Borrowings",
    "Loans (Liability)":            "Other Borrowings",
    "Unsecured Loans":              "Unsecured Borrowings",
    "Long Term Provisions":         "Long-Term Provisions",
    # Current liabilities
    "Bank OD A/c":                  "Cash Credit / Bank Overdraft (Secured)",
    "Bank OCC A/c":                 "Cash Credit / Bank Overdraft (Secured)",
    "Sundry Creditors":             "Dues to Creditors",
    "Creditors for Expenses":       "Dues against Expenses",
    "Trade Payables":               "Trade Payables",
    "Duties & Taxes":               "Statutory Dues",
    "GST":                          "GST Payable",
    "GST Payable":                  "GST Payable",
    "CGST Payable":                 "CGST Payable",
    "SGST Payable":                 "SGST Payable",
    "IGST Payable":                 "IGST Payable",
    "TDS Payable":                  "TDS / TCS Payable",
    "TDS":                          "TDS Payable",
    "RCM":                          "RCM Payable",
    "PF Payable":                   "PF Payable",
    "ESI Payable":                  "ESI Payable",
    "Advance from Customer":        "Advances from Customers",
    "Income Received in Advance":   "Income Received in Advance",
    "Current Liabilities":          "Other Current Liabilities",
    "Other Current Liabilities":    "Other Current Liabilities",
    "Rent Payable":                 "Accrued Rent",
    "Salary Payable":               "Accrued Salaries",
    "Provisions":                   "Short-Term Provisions",
    "Expense Payable":              "Accrued Expenses",
    # Non-current assets
    "Fixed Assets":                 "Property, Plant & Equipment",
    "Property, Plant and Equipment": "Property, Plant & Equipment",
    "Intangible Assets":            "Intangible Assets",
    "Investments":                  "Investments at Cost",
    "Mutual Fund":                  "Mutual Fund Investments",
    "Mutual Fund - Choice Wealth":  "Mutual Fund Investments",
    "Misc. Expenses (ASSET)":       "Miscellaneous Expenditure (Deferred)",
    # Current assets
    "Stock-in-Hand":                "Stock-in-Trade",
    "Sundry Debtors":               "Trade Receivables",
    "Trade Receivables":            "Trade Receivables",
    "Online":                       "Online Receivables",
    "Bank Accounts":                "Balances with Banks",
    "Cash-in-Hand":                 "Cash on Hand",
    "Deposits (Asset)":             "Security Deposits",
    "Employee Advances":            "Advances to Employees",
    "Loans & Advances (Asset)":     "Loans & Advances",
    "Loans and Advances to Employees": "Advances to Employees",
    "Loans & Advances":             "Loans & Advances",
    "Staff Advances":               "Advances to Staff",
    "Advance Tax":                  "Advance Tax",
    "TDS Recoverable":              "TDS Receivable",
    "TDS Receivable":               "TDS Receivable",
    "TCS Receivable":               "TCS Receivable",
    "GST Receivable":               "GST Input Credit",
    "CGST Input Credit":            "CGST Input Credit",
    "SGST Input Credit":            "SGST Input Credit",
    "IGST Input Credit":            "IGST Input Credit",
    "GST Input Tax Credit":         "GST Input Tax Credit",
    "GST Suspense":                 "GST Suspense Account",
    "Prepaid Expenses":             "Prepaid Expenses",
    # P&L — Revenue
    "Sales Accounts":               "Revenue from Sale of Products",
    "B2b Sales":                    "Revenue from Operations (B2B)",
    "Interest Income":              "Interest Income",
    "Interest Received":            "Interest Received",
    "Dividend Income":              "Dividend Income",
    "Commission Income":            "Commission Income",
    "Rental Income":                "Rental Income",
    "Discount Received":            "Discount Received",
    # P&L — Expenses (sub-section labels when grouped)
    "Salary":                       "Salaries",
    "Salary Account":               "Salaries",
    "Wages":                        "Wages",
    "Staff Accounts":               "Staff Welfare",
    "Employee State Insurance":     "ESI Contribution",
    "Provident Fund":               "PF Contribution",
    "Professional Tax":             "Professional Tax",
    "Salary Account-Direct Expenses": "Direct Labour Cost",
    "Interest on Loan":             "Interest on Borrowings",
    "Finance Charges":              "Bank Charges & Finance Costs",
    "Depreciation":                 "Depreciation on PPE",
    "Amortisation":                 "Amortisation of Intangibles",
}

# ─────────────────────────────────────────────────────────────────────────────
# Standard accounting policy text per note type
# Displayed under tables as disclosure text (users can edit these)
# ─────────────────────────────────────────────────────────────────────────────

NOTE_POLICY_TEXT: dict[str, str] = {
    "share_capital": (
        "The company has only one class of shares referred to as equity shares having a par value of "
        "₹10/- per share. Each holder of equity shares is entitled to one vote per share. "
        "In the event of liquidation of the company, the holders of equity shares will be entitled "
        "to receive remaining assets of the company, after distribution of all preferential amounts."
    ),
    "reserves_surplus": (
        "General Reserve is created by transfer from profits each year as per the Companies Act, 2013. "
        "The surplus in the Statement of Profit and Loss represents the cumulative undistributed profit."
    ),
    "long_term_borrowings": (
        "Term loans from banks are secured by hypothecation of assets purchased thereunder and/or "
        "personal guarantee of directors. Rate of interest ranges from 8% to 14% per annum."
    ),
    "trade_payables": (
        "The company has not received information from suppliers regarding their status under the "
        "Micro, Small and Medium Enterprises Development Act, 2006. "
        "Hence disclosures relating to amounts unpaid at year end have not been furnished."
    ),
    "ppe": (
        "Property, Plant and Equipment are stated at cost less accumulated depreciation and impairment losses. "
        "Depreciation is provided on the Written Down Value (WDV) method at rates specified in Schedule II "
        "of the Companies Act, 2013."
    ),
    "trade_receivables": (
        "Trade receivables are non-interest bearing and are generally on 30–90 days credit terms. "
        "There are no trade receivables outstanding for more than 6 months that are credit impaired."
    ),
    "cash_equivalents": (
        "Cash and cash equivalents include cash on hand and balances with banks in current accounts "
        "and fixed deposits with original maturity of three months or less."
    ),
    "revenue_operations": (
        "Revenue from sale of goods is recognised when the control of goods has been transferred to the buyer, "
        "the amount of revenue can be reliably measured and it is probable that economic benefits will flow "
        "to the entity, i.e., on delivery of goods."
    ),
    "employee_benefits": (
        "Short-term employee benefits are expensed as the related service is provided. "
        "The company's contribution to Provident Fund and ESI is charged to the Statement of Profit and Loss "
        "in the period in which the liability accrues."
    ),
    "finance_costs": (
        "Borrowing costs directly attributable to the acquisition, construction or production of qualifying "
        "assets are capitalised. Other borrowing costs are expensed in the period incurred."
    ),
    "depreciation": (
        "Depreciation on tangible assets is provided on Written Down Value method at rates and in the manner "
        "prescribed under Schedule II of the Companies Act, 2013."
    ),
}


# ─────────────────────────────────────────────────────────────────────────────
# Note → Financial Statement line mapping
# Maps note_number → {statement, section, parent, label} so the UI can
# display "this note backs the following line in BS / P&L".
# ─────────────────────────────────────────────────────────────────────────────

NOTE_STATEMENT_LINE_MAP: dict[str, dict] = {
    # ── Balance Sheet — Equity & Liabilities ──────────────────────────────
    "1":  {"statement": "balance_sheet", "section": "equity",
           "parent": "Shareholders' Funds", "label": "Share Capital"},
    "2":  {"statement": "balance_sheet", "section": "equity",
           "parent": "Shareholders' Funds", "label": "Reserves and Surplus"},
    "3":  {"statement": "balance_sheet", "section": "equity",
           "parent": "Shareholders' Funds", "label": "Money Received against Share Warrants"},
    "4":  {"statement": "balance_sheet", "section": "non_current_liabilities",
           "parent": "Non-Current Liabilities", "label": "Long-Term Borrowings"},
    "5":  {"statement": "balance_sheet", "section": "non_current_liabilities",
           "parent": "Non-Current Liabilities", "label": "Deferred Tax Liabilities (Net)"},
    "6":  {"statement": "balance_sheet", "section": "non_current_liabilities",
           "parent": "Non-Current Liabilities", "label": "Other Long-Term Liabilities"},
    "7":  {"statement": "balance_sheet", "section": "non_current_liabilities",
           "parent": "Non-Current Liabilities", "label": "Long-Term Provisions"},
    "8":  {"statement": "balance_sheet", "section": "current_liabilities",
           "parent": "Current Liabilities", "label": "Short-Term Borrowings"},
    "9":  {"statement": "balance_sheet", "section": "current_liabilities",
           "parent": "Current Liabilities", "label": "Trade Payables"},
    "10": {"statement": "balance_sheet", "section": "current_liabilities",
           "parent": "Current Liabilities", "label": "Other Current Liabilities"},
    "11": {"statement": "balance_sheet", "section": "current_liabilities",
           "parent": "Current Liabilities", "label": "Short-Term Provisions"},
    # ── Balance Sheet — Non-Current Assets ───────────────────────────────
    "12": {"statement": "balance_sheet", "section": "non_current_assets",
           "parent": "Non-Current Assets", "label": "Property, Plant and Equipment"},
    "13": {"statement": "balance_sheet", "section": "non_current_assets",
           "parent": "Non-Current Assets", "label": "Intangible Assets"},
    "14": {"statement": "balance_sheet", "section": "non_current_assets",
           "parent": "Non-Current Assets", "label": "Non-Current Investments"},
    "15": {"statement": "balance_sheet", "section": "non_current_assets",
           "parent": "Non-Current Assets", "label": "Deferred Tax Assets (Net)"},
    "16": {"statement": "balance_sheet", "section": "non_current_assets",
           "parent": "Non-Current Assets", "label": "Long-Term Loans and Advances"},
    "17": {"statement": "balance_sheet", "section": "non_current_assets",
           "parent": "Non-Current Assets", "label": "Other Non-Current Assets"},
    # ── Balance Sheet — Current Assets ───────────────────────────────────
    "18": {"statement": "balance_sheet", "section": "current_assets",
           "parent": "Current Assets", "label": "Current Investments"},
    "19": {"statement": "balance_sheet", "section": "current_assets",
           "parent": "Current Assets", "label": "Inventories"},
    "20": {"statement": "balance_sheet", "section": "current_assets",
           "parent": "Current Assets", "label": "Trade Receivables"},
    "21": {"statement": "balance_sheet", "section": "current_assets",
           "parent": "Current Assets", "label": "Cash and Cash Equivalents"},
    "22": {"statement": "balance_sheet", "section": "current_assets",
           "parent": "Current Assets", "label": "Short-Term Loans and Advances"},
    "23": {"statement": "balance_sheet", "section": "current_assets",
           "parent": "Current Assets", "label": "Other Current Assets"},
    # ── Profit & Loss — Revenue ──────────────────────────────────────────
    "24": {"statement": "profit_loss", "section": "revenue",
           "parent": "Revenue", "label": "Revenue from Operations"},
    "25": {"statement": "profit_loss", "section": "revenue",
           "parent": "Revenue", "label": "Other Income"},
    # ── Profit & Loss — Expenses ─────────────────────────────────────────
    "26": {"statement": "profit_loss", "section": "expenses",
           "parent": "Expenses", "label": "Cost of Materials Consumed"},
    "27": {"statement": "profit_loss", "section": "expenses",
           "parent": "Expenses", "label": "Purchases of Stock-in-Trade"},
    "28": {"statement": "profit_loss", "section": "expenses",
           "parent": "Expenses", "label": "Changes in Inventories of FG, WIP and Stock-in-Trade"},
    "29": {"statement": "profit_loss", "section": "expenses",
           "parent": "Expenses", "label": "Employee Benefits Expense"},
    "30": {"statement": "profit_loss", "section": "expenses",
           "parent": "Expenses", "label": "Finance Costs"},
    "31": {"statement": "profit_loss", "section": "expenses",
           "parent": "Expenses", "label": "Depreciation and Amortisation Expense"},
    "32": {"statement": "profit_loss", "section": "expenses",
           "parent": "Expenses", "label": "Other Expenses"},
    "33": {"statement": "profit_loss", "section": "tax",
           "parent": "Tax Expense", "label": "Current Tax / Deferred Tax"},
    # ── Ind AS additional note refs ───────────────────────────────────────
    "3i": {"statement": "balance_sheet", "section": "non_current_liabilities",
            "parent": "Non-Current Liabilities", "label": "Long-Term Borrowings"},
    "4a": {"statement": "balance_sheet", "section": "non_current_liabilities",
            "parent": "Non-Current Liabilities", "label": "Non-Current Trade Payables"},
    "4b": {"statement": "balance_sheet", "section": "non_current_liabilities",
            "parent": "Non-Current Liabilities", "label": "Other Non-Current Financial Liabilities"},
    "5i": {"statement": "balance_sheet", "section": "non_current_liabilities",
            "parent": "Non-Current Liabilities", "label": "Non-Current Provisions"},
    "6i": {"statement": "balance_sheet", "section": "non_current_liabilities",
            "parent": "Non-Current Liabilities", "label": "Deferred Tax Liabilities (Net)"},
    "10": {"statement": "balance_sheet", "section": "current_liabilities",
            "parent": "Current Liabilities", "label": "Other Current Financial Liabilities"},
    "14": {"statement": "balance_sheet", "section": "non_current_assets",
            "parent": "Non-Current Assets", "label": "Property, Plant and Equipment"},
    "15": {"statement": "balance_sheet", "section": "non_current_assets",
            "parent": "Non-Current Assets", "label": "Capital Work-in-Progress"},
    "16": {"statement": "balance_sheet", "section": "non_current_assets",
            "parent": "Non-Current Assets", "label": "Investment Property"},
    "25": {"statement": "balance_sheet", "section": "current_assets",
            "parent": "Current Assets", "label": "Trade Receivables"},
    "26": {"statement": "balance_sheet", "section": "current_assets",
            "parent": "Current Assets", "label": "Cash and Cash Equivalents"},
    "32": {"statement": "profit_loss", "section": "revenue",
            "parent": "Revenue", "label": "Revenue from Operations"},
    "33": {"statement": "profit_loss", "section": "revenue",
            "parent": "Revenue", "label": "Other Income"},
    "38": {"statement": "profit_loss", "section": "expenses",
            "parent": "Expenses", "label": "Finance Costs"},
    "39": {"statement": "profit_loss", "section": "expenses",
            "parent": "Expenses", "label": "Depreciation and Amortisation Expense"},
    "40": {"statement": "profit_loss", "section": "expenses",
            "parent": "Expenses", "label": "Other Expenses"},
    "41": {"statement": "profit_loss", "section": "tax",
            "parent": "Tax Expense", "label": "Current Tax"},
}

# Short statement section labels for UI badges
SECTION_BADGE_LABELS: dict[str, str] = {
    "equity": "Equity",
    "non_current_liabilities": "NCL",
    "current_liabilities": "CL",
    "non_current_assets": "NCA",
    "current_assets": "CA",
    "revenue": "Revenue",
    "expenses": "Expense",
    "tax": "Tax",
}

STATEMENT_BADGE_LABELS: dict[str, str] = {
    "balance_sheet": "BS",
    "profit_loss": "P&L",
}


def get_statement_line(note_number: str) -> dict | None:
    """Return the BS/PL statement line info for a given note number."""
    return NOTE_STATEMENT_LINE_MAP.get(note_number)


# ─────────────────────────────────────────────────────────────────────────────
# Helper
# ─────────────────────────────────────────────────────────────────────────────

def _section_label(group_name: str) -> str:
    return SECTION_LABEL_OVERRIDES.get(group_name, group_name)


def _compute_note_total(table_data: list | None) -> float:
    """Compute note total from table_data.

    Preference order:
      1) Last explicit `type == "total"` row (grand total in auto-populated notes).
      2) Sum of regular `type == "row"` rows (legacy fallback).
    """
    if not table_data:
        return 0.0
    row_sum = 0.0
    explicit_totals: list[float] = []
    for row in table_data:
        if not isinstance(row, dict):
            continue
        row_type = row.get("type") or "row"
        current_value = float(row.get("current") or 0)
        if row_type == "total":
            explicit_totals.append(current_value)
        if row_type == "row":
            row_sum += current_value
    if explicit_totals:
        return explicit_totals[-1]
    return row_sum


def _extract_line_item_id(item: FinancialLineItem) -> str:
    extra = item.extra if isinstance(item.extra, dict) else {}
    return str(extra.get("item_id") or "").strip()


def _build_statement_balance_maps(line_items: list[FinancialLineItem]) -> tuple[dict[str, float], dict[str, float]]:
    """Build statement balance lookup maps.

    Returns:
      - by_note_ref: note_ref -> sum(current_amount)
      - by_line_id: item_id  -> sum(current_amount)
    """
    by_note_ref: dict[str, float] = defaultdict(float)
    by_line_id: dict[str, float] = defaultdict(float)
    for item in line_items:
        amount = float(item.current_amount or 0)
        line_id = _extract_line_item_id(item)
        if line_id:
            by_line_id[line_id] += amount
        if not bool(item.is_total) and not bool(item.is_heading) and item.note_ref:
            by_note_ref[str(item.note_ref)] += amount
    return by_note_ref, by_line_id


def _resolve_note_statement_balance(
    note: FinancialNote,
    stmt_balance_by_note_ref: dict[str, float],
    stmt_balance_by_line_id: dict[str, float],
) -> float:
    """Resolve statement balance for a note.

    Uses note.extra.statement_link.line_ids when available to avoid note_ref double-counting.
    Falls back to note_ref aggregation for backward compatibility.
    """
    extra = note.extra if isinstance(note.extra, dict) else {}
    statement_link = extra.get("statement_link") if isinstance(extra, dict) else None
    if isinstance(statement_link, dict):
        raw_line_ids = statement_link.get("line_ids")
        line_ids = [str(v).strip() for v in (raw_line_ids or []) if str(v).strip()]
        primary_line_id = str(statement_link.get("primary_line_id") or "").strip()
        if primary_line_id and primary_line_id not in line_ids:
            line_ids.insert(0, primary_line_id)

        if line_ids:
            total = 0.0
            matched = False
            for line_id in line_ids:
                if line_id in stmt_balance_by_line_id:
                    total += float(stmt_balance_by_line_id[line_id] or 0.0)
                    matched = True
            if matched:
                return total

    return float(stmt_balance_by_note_ref.get(note.note_number, 0.0) or 0.0)


def _clear_auto_note_table(note: FinancialNote) -> bool:
    """Reset stale auto-populated table rows when a note has no current ledger aggregation."""
    if not note.is_auto_populated or note.content_type != "table":
        return False
    note.table_data = [{
        "type": "total",
        "label": "Total",
        "current": 0.0,
        "previous": 0.0,
    }]
    return True


# ─────────────────────────────────────────────────────────────────────────────
# Public API
# ─────────────────────────────────────────────────────────────────────────────

def enrich_notes(
    db: Session,
    period_id: int,
    note_aggregates: dict,
) -> int:
    """Enrich FinancialNote rows with structured table_data after financial computation.

    For each note that has ledger data:
    - Groups ledgers by Tally parent group (becomes section headers when >1 group)
    - Builds table_data with section_header / row / subtotal / total rows
    - Sets statement_balance from FinancialLineItem for balance validation
    - Sets note_type and is_auto_populated

    Returns count of notes updated.
    """
    # statement_balance from current line items.
    # Prefer statement_link.line_ids (item_id based) to avoid note_ref double-counting.
    line_items = (
        db.query(FinancialLineItem)
        .filter(
            FinancialLineItem.period_id == period_id,
        )
        .all()
    )
    stmt_balance_map, stmt_balance_by_line_id = _build_statement_balance_maps(line_items)

    # Fetch all notes
    notes = (
        db.query(FinancialNote)
        .filter(FinancialNote.period_id == period_id)
        .all()
    )

    updated = 0
    for note in notes:
        # Always refresh metadata fields
        existing_extra = note.extra if isinstance(note.extra, dict) else {}
        note.note_type = (
            str(existing_extra.get("note_type"))
            if existing_extra.get("note_type")
            else NOTE_TYPE_MAP.get(note.note_number, "general")
        )
        note.statement_balance = round(
            _resolve_note_statement_balance(note, stmt_balance_map, stmt_balance_by_line_id),
            2,
        )

        agg = note_aggregates.get(note.note_number)
        if not agg:
            if _clear_auto_note_table(note):
                updated += 1
            continue

        ledgers = [ld for ld in agg.get("ledgers", []) if ld.get("display_amount", 0) != 0]
        if not ledgers:
            if _clear_auto_note_table(note):
                updated += 1
            continue

        # Optional precise row-level mapping from ledger.extra.financial_mapping:
        #   note_row_key / note_row_label / note_section.
        # If present, populate those note rows first, then append any unmapped
        # ledger-wise rows as fallback.
        mapped_rows: dict[tuple[str, str, str], dict] = {}
        unmapped_ledgers: list[dict] = []
        for ld in ledgers:
            row_key = str(ld.get("note_row_key") or "").strip()
            if not row_key:
                unmapped_ledgers.append(ld)
                continue
            section_key = str(ld.get("note_section") or "").strip()
            row_label = str(ld.get("note_row_label") or row_key).strip() or row_key
            map_key = (section_key, row_key, row_label)
            if map_key not in mapped_rows:
                mapped_rows[map_key] = {
                    "section_key": section_key,
                    "row_key": row_key,
                    "row_label": row_label,
                    "current": 0.0,
                    "previous": 0.0,
                    "ledger_count": 0,
                }
            mapped_rows[map_key]["current"] += float(ld.get("display_amount") or 0)
            mapped_rows[map_key]["ledger_count"] += 1

        # Build structured table rows.
        table_rows: list[dict] = []
        if mapped_rows:
            for _, row_data in sorted(
                mapped_rows.items(),
                key=lambda item: (
                    item[1]["section_key"].lower(),
                    item[1]["row_label"].lower(),
                    item[1]["row_key"].lower(),
                ),
            ):
                table_rows.append({
                    "type": "row",
                    "label": row_data["row_label"],
                    "row_key": row_data["row_key"],
                    "section_key": row_data["section_key"],
                    "group": row_data["section_key"],
                    "current": round(float(row_data["current"]), 2),
                    "previous": 0.0,
                    "ledger_count": row_data["ledger_count"],
                    "source": "note_row_mapping",
                })

        if unmapped_ledgers:
            # Group fallback rows by Tally parent group.
            groups: dict[str, list] = defaultdict(list)
            for ld in unmapped_ledgers:
                grp = (ld.get("group") or "Others").strip()
                groups[grp].append(ld)

            use_sections = len(groups) > 1 and not mapped_rows
            for group_name, group_ledgers in groups.items():
                if use_sections:
                    table_rows.append({
                        "type": "section_header",
                        "label": _section_label(group_name),
                    })

                for ld in sorted(group_ledgers, key=lambda x: x["name"]):
                    table_rows.append({
                        "type": "row",
                        "label": ld["name"],
                        "current": round(float(ld["display_amount"]), 2),
                        "previous": 0.0,
                        "group": ld.get("group", ""),
                    })

                if use_sections:
                    sub_total = round(sum(float(ld["display_amount"]) for ld in group_ledgers), 2)
                    table_rows.append({
                        "type": "subtotal",
                        "label": "Sub-total",
                        "current": sub_total,
                        "previous": 0.0,
                    })

        # Grand total
        grand_total = round(float(agg["amount"]), 2)
        table_rows.append({
            "type": "total",
            "label": "Total",
            "current": grand_total,
            "previous": 0.0,
        })

        note.content_type = "table"
        note.table_data = table_rows
        note.is_auto_populated = True
        updated += 1

    return updated


def validate_notes(db: Session, period_id: int) -> list[dict]:
    """Compare each note's computed total against the corresponding BS/PL line item.

    Returns a list of dicts, one per note, with match status and difference.
    """
    notes = (
        db.query(FinancialNote)
        .filter(FinancialNote.period_id == period_id)
        .order_by(FinancialNote.display_order, FinancialNote.note_number)
        .all()
    )

    # Rebuild statement_balance from current line items.
    line_items = (
        db.query(FinancialLineItem)
        .filter(
            FinancialLineItem.period_id == period_id,
        )
        .all()
    )
    stmt_balance_map, stmt_balance_by_line_id = _build_statement_balance_maps(line_items)

    results: list[dict] = []
    for note in notes:
        note_total = _compute_note_total(note.table_data)
        stmt_balance = _resolve_note_statement_balance(note, stmt_balance_map, stmt_balance_by_line_id)
        diff = abs(note_total - stmt_balance)
        matches = diff < 1.0  # ₹1 tolerance for rounding

        stmt_line = NOTE_STATEMENT_LINE_MAP.get(note.note_number)
        if not stmt_line and isinstance(note.extra, dict):
            statement_link = note.extra.get("statement_link")
            if isinstance(statement_link, dict):
                line_label = statement_link.get("primary_line_label")
                if not line_label:
                    labels = statement_link.get("line_labels")
                    if isinstance(labels, list) and labels:
                        line_label = labels[0]
                stmt_line = {
                    "statement": statement_link.get("statement"),
                    "section": statement_link.get("statement"),
                    "parent": statement_link.get("statement"),
                    "label": line_label,
                }
        results.append({
            "note_id": note.id,
            "note_number": note.note_number,
            "title": note.title,
            "note_type": note.note_type or NOTE_TYPE_MAP.get(note.note_number, "general"),
            "note_total": round(note_total, 2),
            "statement_balance": round(stmt_balance, 2),
            "difference": round(diff, 2),
            "matches": matches,
            "has_data": bool(note.table_data and any(
                (r.get("type") or "row") == "row" for r in note.table_data if isinstance(r, dict)
            )),
            "is_auto_populated": bool(note.is_auto_populated),
            # Statement line info for "which BS/PL line does this note back"
            "statement_label": stmt_line["statement"] if stmt_line else None,
            "section": stmt_line["section"] if stmt_line else None,
            "section_parent": stmt_line["parent"] if stmt_line else None,
            "bs_pl_line": stmt_line["label"] if stmt_line else None,
        })

    return results


def get_note_accounting_policy(note_type: str | None) -> str | None:
    """Return a standard accounting policy text suggestion for a given note type."""
    if not note_type:
        return None
    return NOTE_POLICY_TEXT.get(note_type)

"""Financial computation engine â€” auto-populates Schedule III statements
from Tally ledger masters and voucher transactions.

Flow:
  1. Fetch ledger masters + voucher ledger lines for the period date range.
  2. Compute per-ledger net movement = sum(debits) - sum(credits).
  3. Map each ledger (via its Tally group) to a Schedule III note_ref.
  4. Aggregate amounts per note_ref and update FinancialLineItem rows.
  5. Populate Notes â†’ table_data with ledger-wise breakdowns.
  6. Derive Cash Flow items from BS movements + P&L figures.
  7. Recompute totals.
"""

from __future__ import annotations
from collections import Counter, defaultdict
from datetime import date
from decimal import Decimal
from sqlalchemy import func as sa_func, and_, case
from sqlalchemy.orm import Session

from app.models.financial import (
    FinancialPeriod, FinancialLineItem, FinancialNote,
)
from app.models.trial_balance import TrialBalance, TrialBalanceLine
from app.models.company import Company
from app.models.masters import LedgerMaster, GroupMaster
from app.models.voucher import VoucherHeader, VoucherLedgerLine
from app.core.company_scope import get_company_scope_ids, in_scope
from app.modules.finance_reporting.services.indas_engine import (
    IND_AS_GROUP_MAP,
    IND_AS_PRIMARY_GROUP_FALLBACK,
)
from app.modules.finance_reporting.services.financial_basis import (
    DEFAULT_FINANCIAL_BASIS,
    normalize_financial_basis,
)
from app.modules.finance_reporting.services.mapping_storage import (
    get_custom_mapping_for_basis,
)
from app.modules.finance_reporting.services.notes_engine import enrich_notes

# â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”
# Tally Group â†’ Schedule III mapping
#
# Keys   = Tally group names (LedgerMaster.parent)
# Values = { note_ref, statement, sign }
#
# Opening balances are NEGATED from Tally convention on read, so internally:
#   debit balance = positive, credit balance = negative.
#   net_movement = total_dr - total_cr (also debit-positive).
#   closing = opening + net_movement.
#
#   sign =  1 â†’ debit-nature (assets, expenses)  â†’ closing already positive
#   sign = -1 â†’ credit-nature (liabilities, equity, income) â†’ negate to show positive
# â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”

TALLY_GROUP_MAP: dict[str, dict] = {
    # â”€â”€ EQUITY â”€â”€
    "Capital Account":          {"note_ref": "1",  "statement": "balance_sheet", "sign": -1},
    "Share Capital":            {"note_ref": "1",  "statement": "balance_sheet", "sign": -1},
    "Reserves & Surplus":       {"note_ref": "2",  "statement": "balance_sheet", "sign": -1},
    "Reserves and Surplus":     {"note_ref": "2",  "statement": "balance_sheet", "sign": -1},
    "Retained Earnings":        {"note_ref": "2",  "statement": "balance_sheet", "sign": -1},

    # â”€â”€ NON-CURRENT LIABILITIES â”€â”€
    "Secured Loans":            {"note_ref": "4",  "statement": "balance_sheet", "sign": -1},
    "Unsecured Loans":          {"note_ref": "4",  "statement": "balance_sheet", "sign": -1},
    "Loans (Liability)":        {"note_ref": "4",  "statement": "balance_sheet", "sign": -1},
    "Long-Term Borrowings":     {"note_ref": "4",  "statement": "balance_sheet", "sign": -1},
    "Long Term Provisions":     {"note_ref": "7",  "statement": "balance_sheet", "sign": -1},

    # â”€â”€ CURRENT LIABILITIES â”€â”€
    "Bank OD A/c":              {"note_ref": "8",  "statement": "balance_sheet", "sign": -1},
    "Bank OCC A/c":             {"note_ref": "8",  "statement": "balance_sheet", "sign": -1},
    "Sundry Creditors":         {"note_ref": "9",  "statement": "balance_sheet", "sign": -1},
    "Creditors for Expenses":   {"note_ref": "9",  "statement": "balance_sheet", "sign": -1},
    "Trade Payables":           {"note_ref": "9",  "statement": "balance_sheet", "sign": -1},
    "Duties & Taxes":           {"note_ref": "10", "statement": "balance_sheet", "sign": -1},
    "Current Liabilities":      {"note_ref": "10", "statement": "balance_sheet", "sign": -1},
    "Other Current Liabilities":{"note_ref": "10", "statement": "balance_sheet", "sign": -1},
    "Rent Payable":             {"note_ref": "10", "statement": "balance_sheet", "sign": -1},
    "Provisions":               {"note_ref": "11", "statement": "balance_sheet", "sign": -1},

    # â”€â”€ NON-CURRENT ASSETS â”€â”€
    "Fixed Assets":             {"note_ref": "12", "statement": "balance_sheet", "sign": 1},
    "Property, Plant and Equipment": {"note_ref": "12", "statement": "balance_sheet", "sign": 1},
    "Intangible Assets":        {"note_ref": "13", "statement": "balance_sheet", "sign": 1},
    "Investments":              {"note_ref": "14", "statement": "balance_sheet", "sign": 1},
    "Mutual Fund":              {"note_ref": "14", "statement": "balance_sheet", "sign": 1},
    "Mutual Fund - Choice Wealth": {"note_ref": "14", "statement": "balance_sheet", "sign": 1},
    "Misc. Expenses (ASSET)":   {"note_ref": "17", "statement": "balance_sheet", "sign": 1},

    # â”€â”€ CURRENT ASSETS â”€â”€
    "Sundry Debtors":             {"note_ref": "20", "statement": "balance_sheet", "sign": 1},
    "Trade Receivables":          {"note_ref": "20", "statement": "balance_sheet", "sign": 1},
    "Online":                     {"note_ref": "20", "statement": "balance_sheet", "sign": 1},
    "Stock-in-Hand":              {"note_ref": "19", "statement": "balance_sheet", "sign": 1},
    "Bank Accounts":              {"note_ref": "21", "statement": "balance_sheet", "sign": 1},
    "Cash-in-Hand":               {"note_ref": "21", "statement": "balance_sheet", "sign": 1},
    "Deposits (Asset)":           {"note_ref": "22", "statement": "balance_sheet", "sign": 1},
    "Employee Advances":          {"note_ref": "22", "statement": "balance_sheet", "sign": 1},
    "Loans & Advances (Asset)":   {"note_ref": "22", "statement": "balance_sheet", "sign": 1},
    "Loans and Advances to Employees": {"note_ref": "22", "statement": "balance_sheet", "sign": 1},
    "TCS Receivable":             {"note_ref": "22", "statement": "balance_sheet", "sign": 1},
    "Loans & Advances":           {"note_ref": "22", "statement": "balance_sheet", "sign": 1},
    "Advance Tax":                {"note_ref": "22", "statement": "balance_sheet", "sign": 1},
    "TDS Recoverable":            {"note_ref": "22", "statement": "balance_sheet", "sign": 1},
    "TDS Receivable":             {"note_ref": "22", "statement": "balance_sheet", "sign": 1},
    "Staff Advances":             {"note_ref": "22", "statement": "balance_sheet", "sign": 1},
    "Prepaid Expenses":           {"note_ref": "23", "statement": "balance_sheet", "sign": 1},
    "GST Receivable":             {"note_ref": "22", "statement": "balance_sheet", "sign": 1},
    "CGST Input Credit":          {"note_ref": "22", "statement": "balance_sheet", "sign": 1},
    "SGST Input Credit":          {"note_ref": "22", "statement": "balance_sheet", "sign": 1},
    "IGST Input Credit":          {"note_ref": "22", "statement": "balance_sheet", "sign": 1},
    "GST Input Tax Credit":       {"note_ref": "22", "statement": "balance_sheet", "sign": 1},
    "GST Suspense":               {"note_ref": "22", "statement": "balance_sheet", "sign": 1},

    # â”€â”€ CURRENT LIABILITIES (extras) â”€â”€
    "GST":                        {"note_ref": "10", "statement": "balance_sheet", "sign": -1},
    "GST Payable":                {"note_ref": "10", "statement": "balance_sheet", "sign": -1},
    "CGST Payable":               {"note_ref": "10", "statement": "balance_sheet", "sign": -1},
    "SGST Payable":               {"note_ref": "10", "statement": "balance_sheet", "sign": -1},
    "IGST Payable":               {"note_ref": "10", "statement": "balance_sheet", "sign": -1},
    "TDS Payable":                {"note_ref": "10", "statement": "balance_sheet", "sign": -1},
    "TDS":                        {"note_ref": "10", "statement": "balance_sheet", "sign": -1},
    "RCM":                        {"note_ref": "10", "statement": "balance_sheet", "sign": -1},
    "Cash Ledger":                {"note_ref": "10", "statement": "balance_sheet", "sign": -1},
    "CGST Credit Ledger":         {"note_ref": "10", "statement": "balance_sheet", "sign": -1},
    "SGST Credit Ledger":         {"note_ref": "10", "statement": "balance_sheet", "sign": -1},
    "IGST Credit Ledger":         {"note_ref": "10", "statement": "balance_sheet", "sign": -1},
    "Credit Ledger":              {"note_ref": "10", "statement": "balance_sheet", "sign": -1},
    "GST Retrun":                 {"note_ref": "10", "statement": "balance_sheet", "sign": -1},
    "Gst Adjustments":            {"note_ref": "10", "statement": "balance_sheet", "sign": -1},
    "Advance from Customer":      {"note_ref": "10", "statement": "balance_sheet", "sign": -1},
    "Income Received in Advance": {"note_ref": "10", "statement": "balance_sheet", "sign": -1},
    "Salary Payable":             {"note_ref": "11", "statement": "balance_sheet", "sign": -1},
    "PF Payable":                 {"note_ref": "11", "statement": "balance_sheet", "sign": -1},
    "ESI Payable":                {"note_ref": "11", "statement": "balance_sheet", "sign": -1},
    "Expense Payable":            {"note_ref": "11", "statement": "balance_sheet", "sign": -1},

    # â”€â”€ EQUITY (P&L Summary â€” retained earnings ledger) â”€â”€
    # In Tally, "Profit & Loss A/c" is a primary group whose ledger holds
    # accumulated retained earnings from prior periods.  Current-period P&L
    # is computed separately from revenue/expense ledgers and transferred below.
    "Profit & Loss A/c":          {"note_ref": "2",  "statement": "balance_sheet", "sign": -1},
    "Profit and Loss Account":    {"note_ref": "2",  "statement": "balance_sheet", "sign": -1},
    "Profit & Loss Account":      {"note_ref": "2",  "statement": "balance_sheet", "sign": -1},
    "P&L A/c":                   {"note_ref": "2",  "statement": "balance_sheet", "sign": -1},
    "Retained Earnings":          {"note_ref": "2",  "statement": "balance_sheet", "sign": -1},

    # â”€â”€ DIRECT EXPENSES (P&L) â”€â”€
    "Salary Account-Direct Expenses": {"note_ref": "26", "statement": "profit_loss",  "sign": 1},

    # â”€â”€ INDIRECT EXPENSES (P&L) â”€â”€
    "Salary":                     {"note_ref": "29", "statement": "profit_loss",  "sign": 1},
    "Salary Account":             {"note_ref": "29", "statement": "profit_loss",  "sign": 1},
    "Wages":                      {"note_ref": "29", "statement": "profit_loss",  "sign": 1},
    "Staff Accounts":             {"note_ref": "29", "statement": "profit_loss",  "sign": 1},
    "Employee State Insurance":   {"note_ref": "29", "statement": "profit_loss",  "sign": 1},
    "Provident Fund":             {"note_ref": "29", "statement": "profit_loss",  "sign": 1},
    "Professional Tax":           {"note_ref": "29", "statement": "profit_loss",  "sign": 1},
    "Rent":                       {"note_ref": "32", "statement": "profit_loss",  "sign": 1},
    "Commission":                 {"note_ref": "32", "statement": "profit_loss",  "sign": 1},
    "Marketing Expenses":         {"note_ref": "32", "statement": "profit_loss",  "sign": 1},
    "Myntra Expenses":            {"note_ref": "32", "statement": "profit_loss",  "sign": 1},
    "Freight & Forwarding":       {"note_ref": "32", "statement": "profit_loss",  "sign": 1},
    "Travel Expenses":            {"note_ref": "32", "statement": "profit_loss",  "sign": 1},
    "Repairs and Maintenance":    {"note_ref": "32", "statement": "profit_loss",  "sign": 1},
    "Printing & Stationery":      {"note_ref": "32", "statement": "profit_loss",  "sign": 1},
    "Bank Charges":               {"note_ref": "32", "statement": "profit_loss",  "sign": 1},
    "Interest Received":          {"note_ref": "25", "statement": "profit_loss",  "sign": -1},
    "Interest on Loan":           {"note_ref": "30", "statement": "profit_loss",  "sign": 1},
    "Interest Expenses":          {"note_ref": "30", "statement": "profit_loss",  "sign": 1},
    "Finance Charges":            {"note_ref": "30", "statement": "profit_loss",  "sign": 1},
    "Depreciation":               {"note_ref": "31", "statement": "profit_loss",  "sign": 1},
    "Amortisation":               {"note_ref": "31", "statement": "profit_loss",  "sign": 1},
    "Tax Paid":                   {"note_ref": "33", "statement": "profit_loss",  "sign": 1},
    "Income Tax":                 {"note_ref": "33", "statement": "profit_loss",  "sign": 1},

    # â”€â”€ REVENUE (P&L) â”€â”€
    "Sales Accounts":             {"note_ref": "24", "statement": "profit_loss",  "sign": -1},
    "B2b Sales":                  {"note_ref": "24", "statement": "profit_loss",  "sign": -1},
    "GST Purchases":              {"note_ref": "27", "statement": "profit_loss",  "sign": 1},
    "Interest Income":            {"note_ref": "25", "statement": "profit_loss",  "sign": -1},
    "Dividend Income":            {"note_ref": "25", "statement": "profit_loss",  "sign": -1},
    "Commission Income":          {"note_ref": "25", "statement": "profit_loss",  "sign": -1},
    "Rental Income":              {"note_ref": "25", "statement": "profit_loss",  "sign": -1},
    "Discount Received":          {"note_ref": "25", "statement": "profit_loss",  "sign": -1},

    # â”€â”€ INVENTORY CHANGES (P&L) â”€â”€
    "Closing Stock":              {"note_ref": "28", "statement": "profit_loss",  "sign": -1},
    "Opening Stock":              {"note_ref": "28", "statement": "profit_loss",  "sign": 1},
}

# Fallback: map GroupMaster.parent (primary_group) to note_ref
PRIMARY_GROUP_FALLBACK: dict[str, dict] = {
    "Current Assets":              {"note_ref": "23", "statement": "balance_sheet", "sign": 1},
    "Current Liabilities":         {"note_ref": "10", "statement": "balance_sheet", "sign": -1},
    "Fixed Assets":                {"note_ref": "12", "statement": "balance_sheet", "sign": 1},
    "Investments":                 {"note_ref": "14", "statement": "balance_sheet", "sign": 1},
    "Revenue":                     {"note_ref": "24", "statement": "profit_loss",  "sign": -1},
    "Expense":                     {"note_ref": "32", "statement": "profit_loss",  "sign": 1},
    "Capital":                     {"note_ref": "1",  "statement": "balance_sheet", "sign": -1},
    "Loans (Liability)":           {"note_ref": "4",  "statement": "balance_sheet", "sign": -1},
    "Non-Current Liabilities":     {"note_ref": "6",  "statement": "balance_sheet", "sign": -1},
    "Non-Current Assets":          {"note_ref": "17", "statement": "balance_sheet", "sign": 1},
    "Retained Earnings":           {"note_ref": "2",  "statement": "balance_sheet", "sign": -1},
    "Profit & Loss A/c":           {"note_ref": "2",  "statement": "balance_sheet", "sign": -1},
    "Misc. Expenses (ASSET)":      {"note_ref": "17", "statement": "balance_sheet", "sign": 1},
    "Suspense A/c":                {"note_ref": "23", "statement": "balance_sheet", "sign": 1},
    "Indirect Incomes":            {"note_ref": "25", "statement": "profit_loss",  "sign": -1},
    "Indirect Expenses":           {"note_ref": "32", "statement": "profit_loss",  "sign": 1},
    "Direct Incomes":              {"note_ref": "25", "statement": "profit_loss",  "sign": -1},
    "Direct Expenses":             {"note_ref": "26", "statement": "profit_loss",  "sign": 1},
    "Purchase Accounts":           {"note_ref": "27", "statement": "profit_loss",  "sign": 1},
    "Sales Accounts":              {"note_ref": "24", "statement": "profit_loss",  "sign": -1},
}

STANDARD_SCHEDULE_III = "schedule_iii"
STANDARD_IND_AS = "ind_as"
DEFAULT_STANDARD = STANDARD_SCHEDULE_III

STANDARD_NOTE_CONFIG: dict[str, dict[str, object]] = {
    STANDARD_SCHEDULE_III: {
        "reserves_note_ref": "2",
        "pl_credit_refs": ("24", "25"),
        "bs_credit_refs": tuple(str(i) for i in range(1, 12)),
        "finance_cost_refs": ("30",),
        "depreciation_refs": ("31",),
        "cash_refs": ("21",),
        "interest_income_refs": ("25",),
        "tax_refs": ("33",),
        "trade_receivable_refs": ("20",),
        "inventory_refs": ("19",),
        "other_financial_asset_refs": ("22",),
        "other_asset_refs": ("23",),
        "other_current_asset_refs": ("22", "23"),
        "trade_payable_refs": ("9",),
        "other_financial_liability_refs": ("10",),
        "other_liability_refs": ("11",),
        "other_current_liability_refs": ("10", "11"),
        "fixed_asset_refs": ("12", "13"),
        "lt_borrowing_refs": ("4",),
        "st_borrowing_refs": ("8",),
    },
    STANDARD_IND_AS: {
        # Ind AS V2 note refs (aligned to statement_config.NOTES_CONFIG)
        "reserves_note_ref": "13",
        "pl_credit_refs": ("18", "19"),
        "bs_credit_refs": ("10", "12", "13", "14", "15", "16", "17"),
        "finance_cost_refs": ("20",),
        "depreciation_refs": ("21",),
        "cash_refs": ("11",),
        "interest_income_refs": ("19",),
        "tax_refs": ("23",),
        "trade_receivable_refs": ("9",),
        "inventory_refs": tuple(),
        "other_financial_asset_refs": ("6",),
        "other_asset_refs": ("8",),
        "other_current_asset_refs": ("6", "8"),
        "trade_payable_refs": ("17",),
        "other_financial_liability_refs": ("15",),
        "other_liability_refs": ("16",),
        "other_current_liability_refs": ("15", "16"),
        "fixed_asset_refs": ("4",),
        "lt_borrowing_refs": ("14",),
        "st_borrowing_refs": tuple(),
    },
}


def normalize_financial_standard(standard: str | None) -> str:
    raw = (standard or DEFAULT_STANDARD).strip().lower().replace("-", "_")
    if raw in {"general", "scheduleiii", "schedule_iii"}:
        return STANDARD_SCHEDULE_III
    if raw in {"indas", "ind_as"}:
        return STANDARD_IND_AS
    raise ValueError(f"Unsupported financial standard: {standard}")


def _get_mapping_tables(standard: str) -> tuple[dict[str, dict], dict[str, dict]]:
    key = normalize_financial_standard(standard)
    if key == STANDARD_IND_AS:
        return IND_AS_GROUP_MAP, IND_AS_PRIMARY_GROUP_FALLBACK
    return TALLY_GROUP_MAP, PRIMARY_GROUP_FALLBACK


def _get_note_config(standard: str) -> dict[str, object]:
    key = normalize_financial_standard(standard)
    return STANDARD_NOTE_CONFIG.get(key, STANDARD_NOTE_CONFIG[DEFAULT_STANDARD])


def _effective_mapping_sign(
    *,
    statement: str | None,
    note_ref: str | None,
    configured_sign: int | None,
    note_config: dict[str, object] | None,
) -> int:
    """Return the sign to use in computations.

    For P&L income note refs and BS credit-nature note refs, force the
    configured sign by note nature so stale custom sign overrides do not flip
    statement presentation.
    """
    sign = int(configured_sign or 1)
    stmt = (statement or "").strip().lower()
    ref = str(note_ref or "").strip()
    if ref and isinstance(note_config, dict):
        if stmt == "profit_loss":
            pl_credit_refs = {str(v) for v in (note_config.get("pl_credit_refs") or tuple())}
            if ref in pl_credit_refs:
                return -1
        elif stmt == "balance_sheet":
            bs_credit_refs = {str(v) for v in (note_config.get("bs_credit_refs") or tuple())}
            if bs_credit_refs:
                return -1 if ref in bs_credit_refs else 1
    return sign


def _normalize_mapping_sign(
    mapping: dict | None,
    note_config: dict[str, object] | None,
) -> dict | None:
    if not mapping:
        return None
    normalized = dict(mapping)
    normalized["sign"] = _effective_mapping_sign(
        statement=str(normalized.get("statement") or ""),
        note_ref=str(normalized.get("note_ref") or ""),
        configured_sign=normalized.get("sign"),
        note_config=note_config,
    )
    return normalized

# â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”
# P&L Summary ledger detection
# In Tally, the "Profit & Loss A/c" group/ledger holds ACCUMULATED retained
# earnings from prior periods.  Current period P&L is derived from the revenue
# and expense ledgers.  When computing BS amounts for this ledger type, we use
# ONLY its opening balance (prior retained earnings) and add the current period
# PAT separately â€“ avoiding double-counting.
# â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”

_PL_SUMMARY_PRIMARY_GROUPS: frozenset[str] = frozenset({
    "Profit & Loss A/c",
})
_PL_SUMMARY_GROUP_NAMES: frozenset[str] = frozenset({
    "Profit & Loss A/c",
    "Profit & Loss Account",
    "Profit and Loss Account",
    "P&L A/c",
})


def _is_pl_summary_ledger(ledger: LedgerMaster) -> bool:
    """Return True if this ledger is Tally's accumulated P&L summary account."""
    if (ledger.primary_group or "") in _PL_SUMMARY_PRIMARY_GROUPS:
        return True
    if (ledger.parent or "") in _PL_SUMMARY_GROUP_NAMES:
        return True
    return False


def _resolve_mapping(
    ledger: LedgerMaster,
    group_parents: dict[str, str],
    group_map: dict[str, dict],
    primary_group_fallback: dict[str, dict],
    note_config: dict[str, object] | None = None,
    financial_basis: str | None = None,
) -> dict | None:
    """Resolve a ledger to its Schedule III mapping â€” checks custom override first,
    then parent, then walks up the group hierarchy, then falls back to primary_group."""
    # 0. Custom override stored in ledger.extra.financial_mapping
    custom = get_custom_mapping_for_basis(
        ledger.extra,
        financial_basis=financial_basis or DEFAULT_FINANCIAL_BASIS,
    )
    if custom:
        resolved = {
            "note_ref": custom["note_ref"],
            "statement": custom["statement"],
            "sign": int(custom["sign"]),
            "is_custom": True,
        }
        for field in ("note_identifier", "note_section", "note_row_key", "note_row_label"):
            value = custom.get(field)
            if isinstance(value, str) and value.strip():
                resolved[field] = value.strip()
        return _normalize_mapping_sign(resolved, note_config)

    # 1. Direct parent match
    parent = ledger.parent or ""
    if parent in group_map:
        return _normalize_mapping_sign(group_map[parent], note_config)
    if parent in primary_group_fallback:
        return _normalize_mapping_sign(primary_group_fallback[parent], note_config)

    # 2. Walk up group hierarchy (max 10 levels to prevent cycles)
    ancestor = group_parents.get(parent)
    for _ in range(10):
        if not ancestor:
            break
        if ancestor in group_map:
            return _normalize_mapping_sign(group_map[ancestor], note_config)
        if ancestor in primary_group_fallback:
            return _normalize_mapping_sign(primary_group_fallback[ancestor], note_config)
        ancestor = group_parents.get(ancestor)

    # 3. Fallback: primary_group on the ledger itself
    #    Tally XML sometimes stores "None" as a string â€” treat it as empty.
    pg = ledger.primary_group or ""
    if pg in ("None", "none", ""):
        pg = ""
    if pg and pg in group_map:
        return _normalize_mapping_sign(group_map[pg], note_config)
    if pg and pg in primary_group_fallback:
        return _normalize_mapping_sign(primary_group_fallback[pg], note_config)

    return None


def _norm_token(value: str | None) -> str:
    raw = (value or "").strip().lower()
    raw = raw.replace("_", " ").replace("-", " ")
    return " ".join(raw.split())


def _resolve_ind_as_split_line_id(
    note_ref: str,
    mapping: dict | None,
    ledger: LedgerMaster,
) -> str | None:
    """Resolve Ind AS split-note ledgers to specific statement line ids."""
    ref = str(note_ref or "").strip()
    if ref not in {"6", "8", "14", "15", "16", "17", "23"}:
        return None

    section_raw = str((mapping or {}).get("note_section") or "").strip()
    row_key_raw = str((mapping or {}).get("note_row_key") or "").strip()
    section = _norm_token(section_raw)
    row_key = _norm_token(row_key_raw)
    row_label = _norm_token(str((mapping or {}).get("note_row_label") or ""))
    parent = _norm_token(ledger.parent or "")
    primary_group = _norm_token(ledger.primary_group or "")
    name = _norm_token(ledger.name or "")
    hay = " | ".join([section, row_key, row_label, parent, primary_group, name])

    def _explicit_bucket() -> str | None:
        sec_norm = _norm_token(section_raw)
        rk_norm = _norm_token(row_key_raw)
        sec_raw_norm = section_raw.strip().lower().replace("-", "_")
        rk_raw_norm = row_key_raw.strip().lower().replace("-", "_")

        if sec_norm:
            if "non current" in sec_norm or sec_raw_norm.startswith("non_current"):
                return "non_current"
            if sec_norm == "current" or sec_raw_norm == "current" or sec_raw_norm.startswith("current_"):
                return "current"
        if rk_norm:
            if "non current" in rk_norm or rk_raw_norm.startswith("non_current__"):
                return "non_current"
            if rk_norm.startswith("current ") or rk_raw_norm.startswith("current__"):
                return "current"
        return None

    def _bucket_current_noncurrent(
        *,
        asset: bool,
        default_bucket: str,
    ) -> str:
        forced = _explicit_bucket()
        if forced:
            return forced

        non_current_markers = (
            "non current",
            "noncurrent",
            "long term",
            "longterm",
            "nca",
            "ncl",
        )
        current_markers = (
            "current maturit",
            "short term",
            "shortterm",
            "working capital",
            "current liabilities",
            "current assets",
        )

        has_non_current = any(m in hay for m in non_current_markers)
        has_current_explicit = any(m in hay for m in current_markers)
        has_current = has_current_explicit or ("current" in hay and not has_non_current)

        if has_current and not has_non_current:
            return "current"
        if has_non_current and not has_current:
            return "non_current"

        if asset:
            if any(m in hay for m in ("current assets", "receivable", "advance to", "unbilled")):
                return "current"
            if any(m in hay for m in ("non current assets", "security deposit", "margin money", "fixed deposit")):
                return "non_current"
        else:
            if any(m in hay for m in ("current liabilities", "creditor", "payable", "dues", "statutory")):
                return "current"
            if any(m in hay for m in ("non current liabilities", "deferred", "lease deposit")):
                return "non_current"

        return default_bucket

    if ref == "14":
        is_non_current = any(
            t in hay for t in (
                "non current",
                "noncurrent",
                "long term",
                "term loan",
            )
        )
        is_current = any(
            t in hay for t in (
                "current maturit",
                "short term",
                "overdraft",
                "bank od",
                "bank occ",
            )
        ) or ("current" in hay and not is_non_current)
        if is_current:
            return "bs_cl_fl_borrow"
        return "bs_ncl_fl_borrow"

    if ref == "6":
        bucket = _bucket_current_noncurrent(asset=True, default_bucket="non_current")
        return "bs_ca_fa_other" if bucket == "current" else "bs_nca_fa_other"

    if ref == "8":
        bucket = _bucket_current_noncurrent(asset=True, default_bucket="current")
        return "bs_ca_other" if bucket == "current" else "bs_nca_other"

    if ref == "15":
        bucket = _bucket_current_noncurrent(asset=False, default_bucket="current")
        return "bs_cl_fl_other" if bucket == "current" else "bs_ncl_fl_other"

    if ref == "16":
        bucket = _bucket_current_noncurrent(asset=False, default_bucket="current")
        return "bs_cl_other" if bucket == "current" else "bs_ncl_other"

    if ref == "17":
        if (
            "micro" in hay
            and "small" in hay
            and "other than" not in hay
            and "others" not in hay
        ):
            return "bs_cl_fl_tp_msme"
        return "bs_cl_fl_tp_other"

    # ref == "23"
    if "deferred" in hay or "temporary difference" in hay:
        return "pl_tax_deferred"
    return "pl_tax_current"


# â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”
# Core computation
# â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”

def _query_ledger_movement_map(
    db: Session,
    company_scope: int | list[int] | tuple[int, ...] | set[int],
    *,
    start_date=None,
    end_date=None,
    before_date=None,
    branch_id: int | None = None,
    entity_gstin_id: int | None = None,
    entity_book_id: int | None = None,
) -> dict[tuple[int, str], dict[str, Decimal]]:
    """Aggregate ledger debit/credit/net movement for one or many companies."""
    if isinstance(company_scope, int):
        company_ids = [int(company_scope)]
    else:
        company_ids = in_scope(company_scope)
    if not company_ids:
        return {}

    filters = [
        VoucherHeader.company_id.in_(company_ids),
        VoucherHeader.is_cancelled == False,
    ]
    if start_date is not None:
        filters.append(VoucherHeader.voucher_date >= start_date)
    if end_date is not None:
        filters.append(VoucherHeader.voucher_date <= end_date)
    if before_date is not None:
        filters.append(VoucherHeader.voucher_date < before_date)
    if branch_id is not None:
        filters.append(VoucherHeader.branch_id == branch_id)
    if entity_gstin_id is not None:
        filters.append(VoucherHeader.entity_gstin_id == entity_gstin_id)
    if entity_book_id is not None:
        filters.append(VoucherHeader.entity_book_id == entity_book_id)

    rows = (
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
        .filter(*filters)
        .group_by(VoucherHeader.company_id, VoucherLedgerLine.ledger_name)
        .all()
    )

    movement_map: dict[tuple[int, str], dict[str, Decimal]] = {}
    for row_company_id, ledger_name, total_dr, total_cr in rows:
        key = (int(row_company_id), str(ledger_name or "").strip())
        movement_map[key] = {
            "dr": Decimal(str(total_dr)),
            "cr": Decimal(str(total_cr)),
            "net": Decimal(str(total_dr)) - Decimal(str(total_cr)),
        }
    return movement_map


def _load_trial_balance_source(
    db: Session,
    *,
    trial_balance_id: int,
    company_ids: list[int],
    period: FinancialPeriod,
    period_basis: str,
) -> tuple[TrialBalance, dict[int, dict[str, Decimal]], dict[str, dict[str, Decimal]]]:
    """Load trial-balance snapshot lines and validate period/basis/company compatibility."""
    tb = db.query(TrialBalance).filter(TrialBalance.id == int(trial_balance_id)).first()
    if not tb:
        raise ValueError("Selected trial balance not found.")

    if int(tb.company_id) not in [int(cid) for cid in company_ids]:
        raise ValueError("Selected trial balance is outside the selected company scope.")

    tb_basis = normalize_financial_basis(getattr(tb, "financial_basis", None))
    if tb_basis != period_basis:
        raise ValueError("Selected trial balance basis does not match financial period basis.")

    if tb.from_date != period.start_date or tb.to_date != period.end_date:
        raise ValueError("Selected trial balance period does not match the selected financial period dates.")

    lines = (
        db.query(TrialBalanceLine)
        .filter(TrialBalanceLine.trial_balance_id == tb.id)
        .all()
    )
    if not lines:
        raise ValueError("Selected trial balance has no lines.")

    by_ledger_id: dict[int, dict[str, Decimal]] = {}
    by_ledger_name: dict[str, dict[str, Decimal]] = {}

    for line in lines:
        opening = Decimal(str(line.opening_debit or 0)) - Decimal(str(line.opening_credit or 0))
        dr = Decimal(str(line.period_debit or 0))
        cr = Decimal(str(line.period_credit or 0))
        payload = {
            "opening": opening,
            "dr": dr,
            "cr": cr,
            "net": dr - cr,
        }

        if line.ledger_id is not None:
            by_ledger_id[int(line.ledger_id)] = payload

        ledger_name = str(line.ledger_name or "").strip()
        if ledger_name and ledger_name not in by_ledger_name:
            by_ledger_name[ledger_name] = payload

    return tb, by_ledger_id, by_ledger_name


def _ledger_period_opening(
    ledger: LedgerMaster,
    pre_period_movement_map: dict[tuple[int, str], dict[str, Decimal]],
    *,
    scoped_view: bool = False,
) -> Decimal:
    """Opening at period start in debit-positive convention."""
    # For scoped views (branch/book/gstin), ledger master opening balances are
    # entity-level and cannot be split reliably. Use pre-period movements only.
    base_opening = Decimal(0) if scoped_view else -Decimal(str(ledger.opening_balance or 0))
    pre_period_net = pre_period_movement_map.get(
        (int(ledger.company_id), str(ledger.name or "").strip()),
        {},
    ).get("net", Decimal(0))
    return base_opening + pre_period_net


def compute_financials(
    db: Session,
    period_id: int,
    standard: str = DEFAULT_STANDARD,
    *,
    branch_id: int | None = None,
    entity_gstin_id: int | None = None,
    entity_book_id: int | None = None,
    trial_balance_id: int | None = None,
) -> dict:
    """Compute financial statements for a period from Tally data.

    Returns a summary dict with computation stats.
    """
    period = db.query(FinancialPeriod).filter(FinancialPeriod.id == period_id).first()
    if not period:
        raise ValueError("Period not found")
    period_basis = normalize_financial_basis(getattr(period, "financial_basis", None))

    standard_key = normalize_financial_standard(standard)
    group_map, primary_group_fallback = _get_mapping_tables(standard_key)
    note_config = _get_note_config(standard_key)
    scoped_view = any(v is not None for v in (branch_id, entity_gstin_id, entity_book_id))
    reserves_note_ref = str(note_config["reserves_note_ref"])
    company_id = int(period.company_id)
    company_ids = get_company_scope_ids(db, company_id, active_only=False)
    company_name_map = {
        int(c.id): (str(c.display_name or c.tally_company_name or f"Company {c.id}").strip())
        for c in db.query(Company).filter(Company.id.in_(company_ids)).all()
    }

    # â”€â”€ 1. Fetch ledger masters â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    ledgers = (
        db.query(LedgerMaster)
        .filter(LedgerMaster.company_id.in_(company_ids))
        .order_by(LedgerMaster.company_id.asc(), LedgerMaster.name.asc(), LedgerMaster.id.asc())
        .all()
    )

    # â”€â”€ 2. Build group hierarchy for ancestor walking â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    groups = (
        db.query(GroupMaster)
        .filter(GroupMaster.company_id.in_(company_ids))
        .all()
    )
    group_parents: dict[str, str] = {g.name: (g.parent or "") for g in groups}

    # â”€â”€ 3. Fetch movements from source (voucher stream OR TB snapshot) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    source_mode = "vouchers"
    source_trial_balance_id: int | None = None
    source_tb_by_ledger_id: dict[int, dict[str, Decimal]] = {}
    source_tb_by_ledger_name: dict[str, dict[str, Decimal]] = {}

    if trial_balance_id is not None:
        if scoped_view:
            raise ValueError("Trial balance source cannot be used with branch/GSTIN/book scope filters.")
        source_mode = "trial_balance"
        source_tb, source_tb_by_ledger_id, source_tb_by_ledger_name = _load_trial_balance_source(
            db,
            trial_balance_id=trial_balance_id,
            company_ids=company_ids,
            period=period,
            period_basis=period_basis,
        )
        source_trial_balance_id = int(source_tb.id)
        movement_map: dict[tuple[int, str], dict[str, Decimal]] = {}
        pre_period_movement_map: dict[tuple[int, str], dict[str, Decimal]] = {}
    else:
        movement_map = _query_ledger_movement_map(
            db,
            company_ids,
            start_date=period.start_date,
            end_date=period.end_date,
            branch_id=branch_id,
            entity_gstin_id=entity_gstin_id,
            entity_book_id=entity_book_id,
        )
        pre_period_movement_map = _query_ledger_movement_map(
            db,
            company_ids,
            before_date=period.start_date,
            branch_id=branch_id,
            entity_gstin_id=entity_gstin_id,
            entity_book_id=entity_book_id,
        )

    # â”€â”€ 4. Compute per-ledger closing balance & map to Schedule III â”€â”€â”€â”€â”€â”€
    # note_ref â†’ { amount (signed for display), ledger_details [] }
    note_aggregates: dict[str, dict] = defaultdict(lambda: {
        "amount": Decimal(0),
        "ledgers": [],
    })

    # Also collect P&L amounts separately for cash flow derivation
    pl_note_amounts: dict[str, Decimal] = defaultdict(Decimal)

    mapped_count = 0
    unmapped_ledgers: list[str] = []
    split_line_amounts: dict[str, Decimal] = defaultdict(Decimal)
    split_line_counts: dict[str, int] = defaultdict(int)

    for ledger in ledgers:
        if source_mode == "trial_balance":
            from_tb = source_tb_by_ledger_id.get(int(ledger.id))
            if from_tb is None:
                from_tb = source_tb_by_ledger_name.get(str(ledger.name or "").strip())
            mv = from_tb or {"dr": Decimal(0), "cr": Decimal(0), "net": Decimal(0), "opening": Decimal(0)}
            opening = mv.get("opening", Decimal(0))
            net_movement = mv["net"]
        else:
            mv = movement_map.get(
                (int(ledger.company_id), str(ledger.name or "").strip()),
                {"dr": Decimal(0), "cr": Decimal(0), "net": Decimal(0)},
            )
            # Tally stores OB as credit-positive (negative = debit balance).
            # Negate to convert to debit-positive convention so it aligns with
            # net_movement (= total_dr - total_cr, also debit-positive).
            opening = _ledger_period_opening(ledger, pre_period_movement_map, scoped_view=scoped_view)
            net_movement = mv["net"]

        mapping = _resolve_mapping(
            ledger,
            group_parents,
            group_map,
            primary_group_fallback,
            note_config,
            period_basis,
        )
        if not mapping:
            # Skip ledgers with no balance & no movement
            if opening == 0 and net_movement == 0:
                continue
            unmapped_ledgers.append(ledger.name)
            continue

        mapped_count += 1
        note_ref = mapping["note_ref"]
        sign = mapping["sign"]
        stmt = mapping["statement"]

        if stmt == "balance_sheet":
            # BS: amount = closing balance at period end.
            # Exception: P&L summary ledgers ("Profit & Loss A/c" group) hold
            # accumulated PRIOR-period retained earnings.  Current-period P&L is
            # computed from revenue/expense ledgers and added via
            # _transfer_pat_to_reserves(), so we use OPENING balance only here
            # to avoid double-counting.
            if _is_pl_summary_ledger(ledger):
                display_amount = opening * sign
            else:
                closing = opening + net_movement
                display_amount = closing * sign
        else:
            # P&L: amount = net movement during period only
            display_amount = net_movement * sign
            closing = opening + net_movement

        note_aggregates[note_ref]["amount"] += display_amount
        note_aggregates[note_ref]["ledgers"].append({
            "name": ledger.name,
            "company_id": int(ledger.company_id),
            "company_name": company_name_map.get(int(ledger.company_id), f"Company {ledger.company_id}"),
            "group": ledger.parent,
            "opening": float(opening),
            "dr": float(mv["dr"]),
            "cr": float(mv["cr"]),
            "closing": float(opening + net_movement),
            "display_amount": float(display_amount),
            "note_identifier": mapping.get("note_identifier"),
            "note_section": mapping.get("note_section"),
            "note_row_key": mapping.get("note_row_key"),
            "note_row_label": mapping.get("note_row_label"),
        })
        if standard_key == STANDARD_IND_AS:
            split_line_id = _resolve_ind_as_split_line_id(str(note_ref), mapping, ledger)
            if split_line_id:
                split_line_amounts[split_line_id] += display_amount
                split_line_counts[split_line_id] += 1

        if stmt == "profit_loss":
            pl_note_amounts[note_ref] += display_amount

    # â”€â”€ 5. Update FinancialLineItem amounts â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    line_items = (
        db.query(FinancialLineItem)
        .filter(FinancialLineItem.period_id == period_id)
        .order_by(FinancialLineItem.statement, FinancialLineItem.display_order)
        .all()
    )

    items_updated = 0
    split_line_ids = {
        "bs_nca_fa_other",
        "bs_ca_fa_other",
        "bs_nca_other",
        "bs_ca_other",
        "bs_ncl_fl_borrow",
        "bs_ncl_fl_other",
        "bs_ncl_other",
        "bs_cl_fl_borrow",
        "bs_cl_fl_tp",
        "bs_cl_fl_tp_msme",
        "bs_cl_fl_tp_other",
        "bs_cl_fl_other",
        "bs_cl_other",
        "pl_tax_hdr",
        "pl_tax_current",
        "pl_tax_deferred",
    }

    def _resolve_split_line_id_for_item(item: FinancialLineItem, raw_line_id: str) -> str:
        line_id_local = str(raw_line_id or "").strip()
        if line_id_local in split_line_ids:
            return line_id_local
        if item.is_heading or item.is_total:
            return ""

        ref = str(item.note_ref or "").strip()
        sec = _norm_token(item.section or "")
        lbl = _norm_token(item.label or "")

        if ref == "6":
            if "non current" in sec or "non current" in lbl:
                return "bs_nca_fa_other"
            if "current assets" in sec or ("current" in sec and "assets" in sec):
                return "bs_ca_fa_other"
        elif ref == "8":
            if "non current" in sec or "non current" in lbl:
                return "bs_nca_other"
            if "current assets" in sec or ("current" in sec and "assets" in sec):
                return "bs_ca_other"
        elif ref == "14":
            if "non current liabilities" in sec or ("non current" in sec and "liabilities" in sec):
                return "bs_ncl_fl_borrow"
            if "current liabilities" in sec or ("current" in sec and "liabilities" in sec):
                return "bs_cl_fl_borrow"
        elif ref == "15":
            if "non current liabilities" in sec or "non current" in lbl:
                return "bs_ncl_fl_other"
            if "current liabilities" in sec or ("current" in sec and "liabilities" in sec):
                return "bs_cl_fl_other"
        elif ref == "16":
            if "non current liabilities" in sec or "non current" in lbl:
                return "bs_ncl_other"
            if "current liabilities" in sec or ("current" in sec and "liabilities" in sec):
                return "bs_cl_other"
        elif ref == "23":
            if "deferred" in lbl:
                return "pl_tax_deferred"
            if "tax" in lbl:
                return "pl_tax_current"

        return ""

    for item in line_items:
        item_extra = item.extra if isinstance(item.extra, dict) else {}
        line_id = str(item_extra.get("item_id") or "").strip()
        resolved_split_line_id = ""
        if standard_key == STANDARD_IND_AS:
            resolved_split_line_id = _resolve_split_line_id_for_item(item, line_id)

        if standard_key == STANDARD_IND_AS and resolved_split_line_id:
            # Keep parent headings as zero; values sit on detailed rows.
            if resolved_split_line_id in {"bs_cl_fl_tp", "pl_tax_hdr"}:
                amount = 0.0
                ledger_count = 0
            else:
                amount = float(split_line_amounts.get(resolved_split_line_id, Decimal(0)))
                ledger_count = int(split_line_counts.get(resolved_split_line_id, 0))
            item.current_amount = amount
            item_extra.update({
                "computed": True,
                "ledger_count": ledger_count,
            })
            item.extra = item_extra
            items_updated += 1
            continue

        if item.note_ref and item.note_ref in note_aggregates:
            item.current_amount = float(note_aggregates[item.note_ref]["amount"])
            item_extra.update({
                "computed": True,
                "ledger_count": len(note_aggregates[item.note_ref]["ledgers"]),
            })
            item.extra = item_extra
            items_updated += 1

    # â”€â”€ 6. Compute totals â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    # ORDER MATTERS:
    #   a) P&L totals first â†’ derives PAT.
    #   b) Transfer PAT to Reserves & Surplus (note "2") so it appears in Equity.
    #   c) BS totals (picks up the PAT-adjusted note "2").
    #   d) Cash Flow from the resulting P&L / BS values.
    _compute_pl_totals(line_items)
    _transfer_pat_to_reserves(line_items, note_aggregates, reserves_note_ref=reserves_note_ref)
    _compute_bs_totals(line_items)
    _compute_cash_flow(
        line_items,
        note_aggregates,
        pl_note_amounts,
        finance_cost_refs=note_config["finance_cost_refs"],
        depreciation_refs=note_config["depreciation_refs"],
        cash_refs=note_config["cash_refs"],
        interest_income_refs=note_config.get("interest_income_refs", ("25",)),
        tax_refs=note_config.get("tax_refs", ("33",)),
        trade_receivable_refs=note_config.get("trade_receivable_refs", ("20",)),
        inventory_refs=note_config.get("inventory_refs", ("19",)),
        other_financial_asset_refs=note_config.get("other_financial_asset_refs", ("22",)),
        other_asset_refs=note_config.get("other_asset_refs", ("23",)),
        other_current_asset_refs=note_config.get("other_current_asset_refs", ("22", "23")),
        trade_payable_refs=note_config.get("trade_payable_refs", ("9",)),
        other_financial_liability_refs=note_config.get("other_financial_liability_refs", ("10",)),
        other_liability_refs=note_config.get("other_liability_refs", ("11",)),
        other_current_liability_refs=note_config.get("other_current_liability_refs", ("10", "11")),
        fixed_asset_refs=note_config.get("fixed_asset_refs", ("12", "13")),
        lt_borrowing_refs=note_config.get("lt_borrowing_refs", ("4",)),
        st_borrowing_refs=note_config.get("st_borrowing_refs", ("8",)),
    )

    # â”€â”€ 7. Populate Notes with structured ledger-wise detail â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    # Uses notes_engine to group ledgers by Tally parent group (section headers),
    # compute statement_balance, and set note_type / is_auto_populated.
    notes_updated = enrich_notes(db, period_id, note_aggregates)

    db.commit()

    return {
        "ledgers_total": len(ledgers),
        "ledgers_mapped": mapped_count,
        "unmapped_ledgers": unmapped_ledgers[:20],
        "items_updated": items_updated,
        "notes_updated": notes_updated,
        "source": source_mode,
        "trial_balance_id": source_trial_balance_id,
        "scope": {
            "branch_id": branch_id,
            "entity_gstin_id": entity_gstin_id,
            "entity_book_id": entity_book_id,
        },
        "note_amounts": {
            k: float(v["amount"]) for k, v in note_aggregates.items()
        },
    }


def get_computation_preview(
    db: Session,
    period_id: int,
    standard: str = DEFAULT_STANDARD,
    *,
    branch_id: int | None = None,
    entity_gstin_id: int | None = None,
    entity_book_id: int | None = None,
    trial_balance_id: int | None = None,
) -> dict:
    """Return a preview of what the computation would produce â€” without saving."""
    period = db.query(FinancialPeriod).filter(FinancialPeriod.id == period_id).first()
    if not period:
        raise ValueError("Period not found")

    period_basis = normalize_financial_basis(getattr(period, "financial_basis", None))
    standard_key = normalize_financial_standard(standard)
    group_map, primary_group_fallback = _get_mapping_tables(standard_key)
    note_config = _get_note_config(standard_key)
    scoped_view = any(v is not None for v in (branch_id, entity_gstin_id, entity_book_id))
    company_id = int(period.company_id)
    company_ids = get_company_scope_ids(db, company_id, active_only=False)
    company_name_map = {
        int(c.id): (str(c.display_name or c.tally_company_name or f"Company {c.id}").strip())
        for c in db.query(Company).filter(Company.id.in_(company_ids)).all()
    }
    ledgers = (
        db.query(LedgerMaster)
        .filter(LedgerMaster.company_id.in_(company_ids))
        .order_by(LedgerMaster.company_id.asc(), LedgerMaster.name.asc(), LedgerMaster.id.asc())
        .all()
    )
    groups = (
        db.query(GroupMaster)
        .filter(GroupMaster.company_id.in_(company_ids))
        .all()
    )
    group_parents = {g.name: (g.parent or "") for g in groups}

    source_mode = "vouchers"
    source_trial_balance_id: int | None = None
    source_tb_by_ledger_id: dict[int, dict[str, Decimal]] = {}
    source_tb_by_ledger_name: dict[str, dict[str, Decimal]] = {}

    if trial_balance_id is not None:
        if scoped_view:
            raise ValueError("Trial balance source cannot be used with branch/GSTIN/book scope filters.")
        source_mode = "trial_balance"
        source_tb, source_tb_by_ledger_id, source_tb_by_ledger_name = _load_trial_balance_source(
            db,
            trial_balance_id=trial_balance_id,
            company_ids=company_ids,
            period=period,
            period_basis=period_basis,
        )
        source_trial_balance_id = int(source_tb.id)
        movement_map: dict[tuple[int, str], dict[str, Decimal]] = {}
        pre_period_movement_map: dict[tuple[int, str], dict[str, Decimal]] = {}
    else:
        movement_map = _query_ledger_movement_map(
            db,
            company_ids,
            start_date=period.start_date,
            end_date=period.end_date,
            branch_id=branch_id,
            entity_gstin_id=entity_gstin_id,
            entity_book_id=entity_book_id,
        )
        pre_period_movement_map = _query_ledger_movement_map(
            db,
            company_ids,
            before_date=period.start_date,
            branch_id=branch_id,
            entity_gstin_id=entity_gstin_id,
            entity_book_id=entity_book_id,
        )

    mapped = []
    unmapped = []
    for ledger in ledgers:
        if source_mode == "trial_balance":
            from_tb = source_tb_by_ledger_id.get(int(ledger.id))
            if from_tb is None:
                from_tb = source_tb_by_ledger_name.get(str(ledger.name or "").strip())
            mv = from_tb or {"dr": Decimal(0), "cr": Decimal(0), "net": Decimal(0), "opening": Decimal(0)}
            opening = mv.get("opening", Decimal(0))
            net_movement = mv["net"]
        else:
            mv = movement_map.get(
                (int(ledger.company_id), str(ledger.name or "").strip()),
                {"dr": Decimal(0), "cr": Decimal(0), "net": Decimal(0)},
            )
            # Negate: Tally credit-positive â†’ debit-positive convention
            opening = _ledger_period_opening(ledger, pre_period_movement_map, scoped_view=scoped_view)
            net_movement = mv["net"]

        mapping = _resolve_mapping(
            ledger,
            group_parents,
            group_map,
            primary_group_fallback,
            note_config,
            period_basis,
        )
        entry = {
            "ledger": ledger.name,
            "company_id": int(ledger.company_id),
            "company_name": company_name_map.get(int(ledger.company_id), f"Company {ledger.company_id}"),
            "group": ledger.parent,
            "primary_group": ledger.primary_group,
            "opening": float(opening),
            "dr": float(mv["dr"]),
            "cr": float(mv["cr"]),
            "net_movement": float(net_movement),
            "closing": float(opening + net_movement),
        }

        if mapping:
            entry["note_ref"] = mapping["note_ref"]
            entry["statement"] = mapping["statement"]
            entry["sign"] = mapping["sign"]
            entry["note_identifier"] = mapping.get("note_identifier")
            entry["note_section"] = mapping.get("note_section")
            entry["note_row_key"] = mapping.get("note_row_key")
            entry["note_row_label"] = mapping.get("note_row_label")
            if mapping["statement"] == "balance_sheet":
                if _is_pl_summary_ledger(ledger):
                    entry["display_amount"] = float(opening * mapping["sign"])
                else:
                    entry["display_amount"] = float((opening + net_movement) * mapping["sign"])
            else:
                entry["display_amount"] = float(net_movement * mapping["sign"])
            mapped.append(entry)
        else:
            if opening != 0 or net_movement != 0:
                unmapped.append(entry)

    return {
        "period": {"id": period.id, "name": period.name, "start": str(period.start_date), "end": str(period.end_date)},
        "total_ledgers": len(ledgers),
        "total_voucher_lines": len(movement_map) if source_mode == "vouchers" else len(source_tb_by_ledger_id),
        "source": source_mode,
        "trial_balance_id": source_trial_balance_id,
        "standard": standard_key,
        "scope": {
            "branch_id": branch_id,
            "entity_gstin_id": entity_gstin_id,
            "entity_book_id": entity_book_id,
        },
        "mapped": mapped,
        "unmapped": unmapped,
    }


# â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”
# Total computation helpers
# â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”

def _normalize_label(label: str) -> str:
    up = (label or "").upper()
    cleaned = (
        up.replace("(LOSS)", "")
        .replace("LOSS", "")
        .replace("&", " AND ")
        .replace("/", " ")
        .replace("-", " ")
        .replace("â€“", " ")
        .replace("â€”", " ")
        .replace(":", " ")
        .replace("(", " ")
        .replace(")", " ")
    )
    return " ".join(cleaned.split())


def _is_revenue_total_label(label: str) -> bool:
    norm = _normalize_label(label)
    return ("TOTAL REVENUE" in norm) or ("TOTAL INCOME" in norm)


def _is_pat_total_label(label: str) -> bool:
    norm = _normalize_label(label)
    return (
        "PROFIT FOR THE PERIOD" in norm
        or "PROFIT FOR THE YEAR" in norm
        or "PROFIT AFTER TAX" in norm
    )


def _is_pbt_total_label(label: str) -> bool:
    norm = _normalize_label(label)
    return "BEFORE" in norm and "TAX" in norm


def _is_oci_total_label(label: str) -> bool:
    norm = _normalize_label(label)
    return (
        "OTHER COMPREHENSIVE INCOME" in norm
        and ("FOR THE PERIOD" in norm or "TOTAL" in norm or norm == "OTHER COMPREHENSIVE INCOME")
    )


def _is_total_comprehensive_income_label(label: str) -> bool:
    norm = _normalize_label(label)
    return "TOTAL COMPREHENSIVE INCOME" in norm


def _transfer_pat_to_reserves(
    items: list[FinancialLineItem],
    note_aggregates: dict,
    reserves_note_ref: str = "2",
) -> float:
    """Transfer current-period net profit (PAT) to reserves/other equity note.

    Called AFTER _compute_pl_totals() and BEFORE _compute_bs_totals() so that:
      - The equity section on the BS always reflects current-year earnings.
      - Total Equity & Liabilities = Total Assets.

    Returns the PAT amount added.
    """
    pl = [i for i in items if i.statement == "profit_loss"]
    bs = [i for i in items if i.statement == "balance_sheet"]

    # Get PAT from P&L items (already computed by _compute_pl_totals)
    # Prefer "Profit for the Period" over "continuing operations" subtotal.
    pat_total: float | None = None
    pat_continuing: float | None = None
    for item in pl:
        if item.is_total and _is_pat_total_label(item.label or ""):
            amount = float(item.current_amount or 0)
            norm = _normalize_label(item.label or "")
            if "CONTINUING OPERATIONS" in norm:
                pat_continuing = amount
            else:
                pat_total = amount
    pat = pat_total if pat_total is not None else (pat_continuing if pat_continuing is not None else 0.0)

    # Initialise reserves note aggregate if missing
    if reserves_note_ref not in note_aggregates:
        note_aggregates[reserves_note_ref] = {"amount": Decimal(0), "ledgers": []}

    # Remove any previously added synthetic PAT entry (idempotent)
    note_aggregates[reserves_note_ref]["ledgers"] = [
        ld for ld in note_aggregates[reserves_note_ref]["ledgers"]
        if ld.get("name") != "Profit/(Loss) for the Current Year"
    ]

    old_amt = float(note_aggregates[reserves_note_ref].get("amount", 0))
    new_amt = old_amt + pat
    note_aggregates[reserves_note_ref]["amount"] = Decimal(str(new_amt))

    # Add synthetic ledger entry so it shows in the Notes to Accounts
    if pat != 0:
        note_aggregates[reserves_note_ref]["ledgers"].append({
            "name": "Profit/(Loss) for the Current Year",
            "group": "Profit & Loss A/c",
            "opening": 0.0,
            "dr": 0.0,
            "cr": 0.0,
            "closing": pat,
            "display_amount": pat,
        })

    # Update the BS line item for the configured reserves note
    for item in bs:
        if item.note_ref == reserves_note_ref and not item.is_heading and not item.is_total:
            item.current_amount = new_amt
            break

    return pat


def _compute_bs_totals(items: list[FinancialLineItem]):
    """Compute Balance Sheet grand totals.

    Reads current_amount of all non-heading, non-total BS items (which by now
    includes the PAT transferred from P&L) and writes the grand totals for
    'TOTAL EQUITY AND LIABILITIES' and 'TOTAL ASSETS'.
    """
    bs = [i for i in items if i.statement == "balance_sheet"]
    if not bs:
        return

    def _section_sums(amount_attr: str) -> dict[str, float]:
        sums: dict[str, float] = defaultdict(float)
        for item in bs:
            if item.is_heading or item.is_total:
                continue
            sums[item.section] += float(getattr(item, amount_attr) or 0)
        return sums

    def _apply_totals(amount_attr: str):
        section_sums = _section_sums(amount_attr)
        equity_total = section_sums.get("equity", 0.0)
        non_current_liab_total = section_sums.get("non_current_liabilities", 0.0)
        current_liab_total = section_sums.get("current_liabilities", 0.0)
        non_current_assets_total = section_sums.get("non_current_assets", 0.0)
        current_assets_total = section_sums.get("current_assets", 0.0)
        liabilities_total = non_current_liab_total + current_liab_total

        eq_liab_total = (
            section_sums.get("equity", 0)
            + section_sums.get("share_application", 0)
            + section_sums.get("non_current_liabilities", 0)
            + section_sums.get("current_liabilities", 0)
        )
        assets_total = non_current_assets_total + current_assets_total

        for item in bs:
            if not item.is_total:
                continue

            norm = _normalize_label(item.label or "")
            amount: float | None = None

            # Default: section subtotal from same section data rows.
            if item.section in section_sums:
                amount = float(section_sums[item.section])

            # Explicit grand / cross-section totals.
            if "TOTAL" in norm and "EQUITY" in norm and ("LIABILITIES" in norm or "LIABILITY" in norm):
                amount = float(eq_liab_total)
            elif norm.startswith("TOTAL LIABILITIES"):
                amount = float(liabilities_total)
            elif norm == "TOTAL EQUITY":
                amount = float(equity_total)
            elif "TOTAL" in norm and ("NON CURRENT" in norm or "NONCURRENT" in norm) and "LIABILITIES" in norm:
                amount = float(non_current_liab_total)
            elif "TOTAL" in norm and "CURRENT" in norm and "LIABILITIES" in norm and "NON CURRENT" not in norm:
                amount = float(current_liab_total)
            elif "TOTAL" in norm and ("NON CURRENT" in norm or "NONCURRENT" in norm) and "ASSETS" in norm:
                amount = float(non_current_assets_total)
            elif "TOTAL" in norm and "CURRENT" in norm and "ASSETS" in norm and "NON CURRENT" not in norm:
                amount = float(current_assets_total)
            elif norm == "TOTAL ASSETS":
                amount = float(assets_total)

            if amount is not None:
                setattr(item, amount_attr, amount)

    _apply_totals("current_amount")
    _apply_totals("previous_amount")


def _compute_pl_totals(items: list[FinancialLineItem]):
    """Compute Profit & Loss statement totals and intermediate subtotals."""
    pl = [i for i in items if i.statement == "profit_loss"]
    if not pl:
        return

    def _totals_for(amount_attr: str) -> dict[str, float]:
        income_total = 0.0
        expense_total = 0.0
        for item in pl:
            if item.is_heading or item.is_total:
                continue
            amt = float(getattr(item, amount_attr) or 0)
            if item.section in {"revenue", "income"}:
                income_total += amt
            elif item.section == "expenses":
                expense_total += amt

        profit_before_tax = income_total - expense_total

        tax_total = 0.0
        discontinued_total = 0.0
        discontinued_tax_total = 0.0
        oci_total = 0.0
        for item in pl:
            if item.is_heading or item.is_total:
                continue
            amount = float(getattr(item, amount_attr) or 0)
            if item.section == "tax":
                tax_total += amount
            elif item.section == "discontinued":
                discontinued_total += amount
            elif item.section == "discontinued_tax":
                discontinued_tax_total += amount
            elif item.section == "oci":
                oci_total += amount

        pat_continuing = profit_before_tax - tax_total
        discontinued_after_tax = discontinued_total - discontinued_tax_total
        pat_total = pat_continuing + discontinued_after_tax
        total_comprehensive_income = pat_total + oci_total

        return {
            "income_total": income_total,
            "expense_total": expense_total,
            "profit_before_tax": profit_before_tax,
            "tax_total": tax_total,
            "discontinued_after_tax": discontinued_after_tax,
            "discontinued_tax_total": discontinued_tax_total,
            "pat_continuing": pat_continuing,
            "pat_total": pat_total,
            "oci_total": oci_total,
            "total_comprehensive_income": total_comprehensive_income,
        }

    def _apply_totals(amount_attr: str):
        totals = _totals_for(amount_attr)
        for item in pl:
            if item.is_total and _is_revenue_total_label(item.label or ""):
                setattr(item, amount_attr, totals["income_total"])
            elif item.is_total and "TOTAL EXPENSES" in _normalize_label(item.label or ""):
                setattr(item, amount_attr, totals["expense_total"])
            elif item.is_total and _is_pbt_total_label(item.label or ""):
                # Covers: "Profit Before Tax",
                #         "Profit Before Exceptional Items and Tax",
                #         "Net Profit Before Tax", etc.
                setattr(item, amount_attr, totals["profit_before_tax"])
            elif item.is_total and item.section == "tax":
                setattr(item, amount_attr, totals["tax_total"])
            elif item.is_total and item.section == "discontinued":
                setattr(item, amount_attr, totals["discontinued_after_tax"])
            elif item.is_total and item.section == "discontinued_tax":
                setattr(item, amount_attr, totals["discontinued_tax_total"])
            elif item.is_total and _is_pat_total_label(item.label or ""):
                norm = _normalize_label(item.label or "")
                if "CONTINUING OPERATIONS" in norm:
                    setattr(item, amount_attr, totals["pat_continuing"])
                else:
                    setattr(item, amount_attr, totals["pat_total"])
            elif item.is_total and _is_oci_total_label(item.label or ""):
                setattr(item, amount_attr, totals["oci_total"])
            elif item.is_total and _is_total_comprehensive_income_label(item.label or ""):
                setattr(item, amount_attr, totals["total_comprehensive_income"])

    _apply_totals("current_amount")
    _apply_totals("previous_amount")



def _compute_cash_flow(
    items: list[FinancialLineItem],
    note_aggregates: dict,
    pl_note_amounts: dict[str, Decimal],
    finance_cost_refs: tuple[str, ...] = ("30",),
    depreciation_refs: tuple[str, ...] = ("31",),
    cash_refs: tuple[str, ...] = ("21",),
    interest_income_refs: tuple[str, ...] = ("25",),
    tax_refs: tuple[str, ...] = ("33",),
    trade_receivable_refs: tuple[str, ...] = ("20",),
    inventory_refs: tuple[str, ...] = ("19",),
    other_financial_asset_refs: tuple[str, ...] = ("22",),
    other_asset_refs: tuple[str, ...] = ("23",),
    other_current_asset_refs: tuple[str, ...] = ("22", "23"),
    trade_payable_refs: tuple[str, ...] = ("9",),
    other_financial_liability_refs: tuple[str, ...] = ("10",),
    other_liability_refs: tuple[str, ...] = ("11",),
    other_current_liability_refs: tuple[str, ...] = ("10", "11"),
    fixed_asset_refs: tuple[str, ...] = ("12", "13"),
    lt_borrowing_refs: tuple[str, ...] = ("4",),
    st_borrowing_refs: tuple[str, ...] = ("8",),
):
    """Derive Cash Flow Statement items from ledger movements and P&L figures.

    Uses the indirect method:
      Operating = PBT + non-cash add-backs (depreciation, finance costs)
                  - interest income + WC changes - taxes paid
      Investing  = net change in fixed assets + interest received
      Financing  = net change in borrowings - finance costs paid

    Working capital change formula (works for both assets and liabilities):
      CF contribution = sum(cr - dr) for all ledgers in the note group.
      - For assets: cr - dr > 0 means the asset decreased â†’ positive CF.
      - For liabilities: cr - dr > 0 means the liability increased â†’ positive CF.
    """
    cf = [i for i in items if i.statement == "cash_flow"]
    pl = [i for i in items if i.statement == "profit_loss"]

    # â”€â”€ Build V2 item_id lookup for CF items â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    cf_by_id: dict[str, FinancialLineItem] = {}
    for item in cf:
        if item.extra and isinstance(item.extra, dict):
            item_id = item.extra.get("item_id")
            if item_id:
                cf_by_id[item_id] = item

    # â”€â”€ P&L helper: sum display amounts for given note refs â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    def pl_amt(*refs: str) -> float:
        return sum(float(pl_note_amounts.get(r, 0)) for r in refs)

    # â”€â”€ Note aggregate helper: closing display amount â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    def na(*refs: str) -> float:
        return sum(float(note_aggregates.get(r, {}).get("amount", 0)) for r in refs)

    # â”€â”€ WC change helper: cf = cr - dr for all ledgers in refs â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    def wc_cf(*refs: str) -> float:
        total = 0.0
        for ref in refs:
            for ld in note_aggregates.get(ref, {}).get("ledgers", []):
                total += ld.get("cr", 0.0) - ld.get("dr", 0.0)
        return total

    # â”€â”€ Get PBT from P&L totals â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    pbt = 0.0
    for item in pl:
        if item.is_total and _is_pbt_total_label(item.label or ""):
            pbt = float(item.current_amount or 0)
            break

    # â”€â”€ P&L non-cash / reclassification amounts â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    finance_costs    = pl_amt(*finance_cost_refs)
    depreciation     = pl_amt(*depreciation_refs)
    interest_income  = pl_amt(*interest_income_refs)
    tax_expense      = pl_amt(*tax_refs)

    # â”€â”€ Working capital changes (single-period; cr - dr per ledger) â”€â”€â”€â”€â”€â”€
    # Backward-compatibility: if callers only pass combined refs, split from those.
    if not other_financial_asset_refs and not other_asset_refs and other_current_asset_refs:
        other_financial_asset_refs = tuple(other_current_asset_refs)
    if not other_financial_liability_refs and not other_liability_refs and other_current_liability_refs:
        other_financial_liability_refs = tuple(other_current_liability_refs)

    delta_trade_recv = wc_cf(*trade_receivable_refs)
    delta_inventory = wc_cf(*inventory_refs)
    delta_ofa = wc_cf(*other_financial_asset_refs)
    delta_oa = wc_cf(*other_asset_refs)
    delta_trade_pay = wc_cf(*trade_payable_refs)
    delta_ofl = wc_cf(*other_financial_liability_refs)
    delta_ol = wc_cf(*other_liability_refs)

    # â”€â”€ Investing amounts â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    # Net fixed asset change: negative = net capex (dr > cr)
    delta_fa = wc_cf(*fixed_asset_refs)

    # â”€â”€ Financing amounts â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    lt_borrow_cf = wc_cf(*lt_borrowing_refs)   # positive = net proceeds
    st_borrow_cf = wc_cf(*st_borrowing_refs)

    # â”€â”€ Cash opening / closing â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    opening_cash = 0.0
    for ref in cash_refs:
        for ld in note_aggregates.get(ref, {}).get("ledgers", []):
            opening_cash += abs(ld.get("opening", 0.0))
    closing_cash = na(*cash_refs)

    # â”€â”€ Intermediate operating subtotals â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    op_before_wc = pbt + depreciation + finance_costs - interest_income
    wc_total = (
        delta_trade_recv
        + delta_inventory
        + delta_ofa
        + delta_oa
        + delta_trade_pay
        + delta_ofl
        + delta_ol
    )
    cash_from_ops = op_before_wc + wc_total
    net_operating = cash_from_ops - tax_expense

    # â”€â”€ V2 ID-based assignment (if V2 metadata is present) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    # This handles the new cash flow template with explicit line item IDs
    if cf_by_id:
        def _set_cf(item_id: str, value: float):
            item = cf_by_id.get(item_id)
            if item:
                item.current_amount = round(value, 2)

        # Operating â€” non-cash adjustments
        _set_cf("cf_op_pbt", pbt)
        _set_cf("cf_op_adj_dep", depreciation)
        _set_cf("cf_op_adj_fin", finance_costs)
        _set_cf("cf_op_adj_int", -interest_income)
        _set_cf("cf_op_adj_ecl", 0)  # Needs ECL from note 22

        # Operating â€” working capital changes
        _set_cf("cf_op_wc_tr", delta_trade_recv)
        _set_cf("cf_op_wc_ofa", delta_ofa)
        _set_cf("cf_op_wc_oa", delta_oa)
        _set_cf("cf_op_wc_tp", delta_trade_pay)
        _set_cf("cf_op_wc_ofl", delta_ofl)
        _set_cf("cf_op_wc_ol", delta_ol)
        _set_cf("cf_op_wc_prov", 0)

        # Operating subtotal and tax
        _set_cf("cf_op_subtotal", op_before_wc + wc_total)
        _set_cf("cf_op_tax", -tax_expense)
        _set_cf("cf_op_total", net_operating)

        # Investing
        _set_cf("cf_inv_ip", delta_fa)
        _set_cf("cf_inv_bank_dep", 0)
        _set_cf("cf_inv_int_recv", interest_income)

        # Financing
        _set_cf("cf_fin_borrow_in", max(lt_borrow_cf + st_borrow_cf, 0))
        _set_cf("cf_fin_borrow_out", min(lt_borrow_cf + st_borrow_cf, 0))
        _set_cf("cf_fin_cost_paid", -finance_costs)

        # Net
        net_investing = sum(
            float(cf_by_id[k].current_amount or 0)
            for k in ["cf_inv_ip", "cf_inv_bank_dep", "cf_inv_int_recv"]
            if k in cf_by_id
        )
        net_financing = sum(
            float(cf_by_id[k].current_amount or 0)
            for k in ["cf_fin_borrow_in", "cf_fin_borrow_out", "cf_fin_cost_paid"]
            if k in cf_by_id
        )
        _set_cf("cf_inv_total", net_investing)
        _set_cf("cf_fin_total", net_financing)

        net_change = net_operating + net_investing + net_financing
        _set_cf("cf_net_change", net_change)
        _set_cf("cf_scheme_adj", 0)
        _set_cf("cf_opening", opening_cash)
        _set_cf("cf_closing", closing_cash)

        # Components
        _set_cf("cf_comp_bank_ca", closing_cash)
        _set_cf("cf_comp_od", 0)
        _set_cf("cf_comp_total", closing_cash)
        return  # Skip legacy label-based assignment

    # â”€â”€ Pass 1: set individual (non-total) CF items by label â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    # (Legacy: used when V2 item_ids are not present)
    for item in cf:
        lbl = (item.label or "").upper()
        if item.is_heading:
            continue

        # Operating â€” adjustments
        if "PROFIT BEFORE TAX" in lbl and not item.is_total:
            item.current_amount = round(pbt, 2)
        elif "DEPRECIATION AND AMORTISATION" in lbl and item.section == "operating":
            item.current_amount = round(depreciation, 2)
        elif "FINANCE COSTS" in lbl and item.section == "operating" and "PAID" not in lbl and not item.is_total:
            item.current_amount = round(finance_costs, 2)
        elif "INTEREST INCOME" in lbl and item.section == "operating":
            item.current_amount = round(-interest_income, 2)   # deduct â†’ moves to investing
        elif "OPERATING PROFIT BEFORE WORKING CAPITAL" in lbl:
            item.current_amount = round(op_before_wc, 2)

        # Operating â€” WC changes
        elif "TRADE RECEIVABLES" in lbl and item.section == "operating":
            item.current_amount = round(delta_trade_recv, 2)
        elif "INVENTORIES" in lbl and item.section == "operating":
            item.current_amount = round(delta_inventory, 2)
        elif "OTHER FINANCIAL ASSETS" in lbl and item.section == "operating":
            item.current_amount = round(delta_ofa, 2)
        elif "OTHER ASSETS" in lbl and item.section == "operating":
            item.current_amount = round(delta_oa, 2)
        elif "OTHER CURRENT ASSETS" in lbl and item.section == "operating":
            item.current_amount = round(delta_ofa + delta_oa, 2)
        elif "TRADE PAYABLES" in lbl and item.section == "operating":
            item.current_amount = round(delta_trade_pay, 2)
        elif "OTHER FINANCIAL LIABILITIES" in lbl and item.section == "operating":
            item.current_amount = round(delta_ofl, 2)
        elif "OTHER LIABILITIES" in lbl and item.section == "operating":
            item.current_amount = round(delta_ol, 2)
        elif "OTHER CURRENT LIABILITIES" in lbl and item.section == "operating":
            item.current_amount = round(delta_ofl + delta_ol, 2)
        elif "CASH GENERATED FROM OPERATIONS" in lbl:
            item.current_amount = round(cash_from_ops, 2)
        elif ("INCOME TAXES PAID" in lbl or "TAX PAID" in lbl) and item.section == "operating":
            item.current_amount = round(-tax_expense, 2)

        # Investing
        elif ("PURCHASE OF PROPERTY" in lbl or "PURCHASE OF PP" in lbl) and item.section == "investing":
            item.current_amount = round(delta_fa, 2)           # negative = net capex
        elif "PROCEEDS FROM SALE OF PROPERTY" in lbl:
            item.current_amount = 0                            # can't split without disposal tracking
        elif "INTEREST RECEIVED" in lbl and item.section == "investing":
            item.current_amount = round(interest_income, 2)

        # Financing
        elif "PROCEEDS FROM LONG-TERM" in lbl or ("PROCEEDS FROM BORROWINGS" in lbl and "SHORT" not in lbl):
            item.current_amount = round(max(lt_borrow_cf, 0), 2)
        elif "REPAYMENT OF LONG-TERM" in lbl:
            item.current_amount = round(min(lt_borrow_cf, 0), 2)
        elif "SHORT-TERM BORROWINGS" in lbl and item.section == "financing":
            item.current_amount = round(st_borrow_cf, 2)
        elif "FINANCE COSTS PAID" in lbl:
            item.current_amount = round(-finance_costs, 2)

        # Net / closing lines
        elif "CASH AND CASH EQUIVALENTS AT BEGINNING" in lbl:
            item.current_amount = round(opening_cash, 2)
        elif "CASH AND CASH EQUIVALENTS AT END" in lbl and not item.is_total:
            item.current_amount = round(closing_cash, 2)

    # â”€â”€ Pass 2: compute section totals from individual items â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    def _section_sum(section: str) -> float:
        return sum(
            float(i.current_amount or 0)
            for i in cf
            if i.section == section and not i.is_heading and not i.is_total
        )

    net_investing  = _section_sum("investing")
    net_financing  = _section_sum("financing")
    net_change     = net_operating + net_investing + net_financing

    for item in cf:
        if not item.is_total:
            continue
        lbl = (item.label or "").upper()
        if "NET CASH" in lbl and "OPERATING" in lbl:
            item.current_amount = round(net_operating, 2)
        elif "NET CASH" in lbl and "INVESTING" in lbl:
            item.current_amount = round(net_investing, 2)
        elif "NET CASH" in lbl and "FINANCING" in lbl:
            item.current_amount = round(net_financing, 2)
        elif "NET INCREASE" in lbl or "NET DECREASE" in lbl:
            item.current_amount = round(net_change, 2)
        elif "CASH AND CASH EQUIVALENTS AT END" in lbl:
            item.current_amount = round(closing_cash, 2)


def get_mapping_table(
    db: Session,
    company_id: int,
    standard: str = DEFAULT_STANDARD,
) -> list[dict]:
    """Return the current group-to-Schedule III mapping for a company,
    showing which Tally groups map to which note references."""
    standard_key = normalize_financial_standard(standard)
    group_map, primary_group_fallback = _get_mapping_tables(standard_key)
    company_ids = get_company_scope_ids(db, int(company_id), active_only=False)
    company_name_map = {
        int(c.id): (str(c.display_name or c.tally_company_name or f"Company {c.id}").strip())
        for c in db.query(Company).filter(Company.id.in_(company_ids)).all()
    }
    groups = (
        db.query(GroupMaster)
        .filter(GroupMaster.company_id.in_(company_ids))
        .order_by(GroupMaster.company_id.asc(), GroupMaster.name.asc())
        .all()
    )

    result = []
    for g in groups:
        mapping = group_map.get(g.name)
        if not mapping:
            # Check parent
            mapping = group_map.get(g.parent or "")
        if not mapping:
            mapping = primary_group_fallback.get(g.parent or "")

        result.append({
            "company_id": int(g.company_id),
            "company_name": company_name_map.get(int(g.company_id), f"Company {g.company_id}"),
            "group_name": g.name,
            "parent": g.parent,
            "is_revenue": g.is_revenue,
            "mapped_note_ref": mapping["note_ref"] if mapping else None,
            "mapped_statement": mapping["statement"] if mapping else None,
            "sign": mapping["sign"] if mapping else None,
            "standard": standard_key,
        })

    return result


# â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”
# Ledger mapping with period movements (for UI display / editing)
# â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”

def get_ledger_mapping_with_movements(
    db: Session,
    company_id: int,
    period_id: int | None = None,
    standard: str = DEFAULT_STANDARD,
    financial_basis: str | None = None,
    include_movements: bool = True,
) -> list[dict]:
    """Return all ledgers for a company with their current Schedule III mapping
    and, optionally, period-specific debit/credit movements.

    Each row shows:
      - auto-mapped note_ref/statement (from TALLY_GROUP_MAP hierarchy)
      - custom override (from ledger.extra.financial_mapping)
      - which one is active (custom takes priority)
      - opening/closing balances + period dr/cr if period supplied
    """
    standard_key = normalize_financial_standard(standard)
    group_map, primary_group_fallback = _get_mapping_tables(standard_key)
    note_config = _get_note_config(standard_key)
    basis_key = normalize_financial_basis(financial_basis)
    company_ids = get_company_scope_ids(db, int(company_id), active_only=False)
    company_name_map = {
        int(c.id): (str(c.display_name or c.tally_company_name or f"Company {c.id}").strip())
        for c in db.query(Company).filter(Company.id.in_(company_ids)).all()
    }
    ledgers = (
        db.query(LedgerMaster)
        .filter(LedgerMaster.company_id.in_(company_ids))
        .order_by(LedgerMaster.company_id.asc(), LedgerMaster.name.asc(), LedgerMaster.id.asc())
        .all()
    )
    groups = (
        db.query(GroupMaster)
        .filter(GroupMaster.company_id.in_(company_ids))
        .all()
    )
    group_parents = {g.name: (g.parent or "") for g in groups}

    # Optional: fetch period movements.
    movement_map: dict[tuple[int, str], dict] = {}
    period = None
    if include_movements:
        if period_id:
            period = (
                db.query(FinancialPeriod)
                .filter(
                    FinancialPeriod.id == period_id,
                    FinancialPeriod.financial_basis == basis_key,
                )
                .first()
            )
        else:
            period = (
                db.query(FinancialPeriod)
                .filter(
                    FinancialPeriod.company_id == int(company_id),
                    FinancialPeriod.financial_basis == basis_key,
                )
                .order_by(FinancialPeriod.start_date.desc(), FinancialPeriod.id.desc())
                .first()
            )

    if include_movements and period:
        movements = (
            db.query(
                VoucherHeader.company_id,
                VoucherLedgerLine.ledger_name,
                sa_func.coalesce(
                    sa_func.sum(
                        case((VoucherLedgerLine.is_debit == True, VoucherLedgerLine.amount), else_=Decimal(0))
                    ), Decimal(0),
                ).label("total_dr"),
                sa_func.coalesce(
                    sa_func.sum(
                        case((VoucherLedgerLine.is_debit == False, VoucherLedgerLine.amount), else_=Decimal(0))
                    ), Decimal(0),
                ).label("total_cr"),
            )
            .join(VoucherHeader, VoucherLedgerLine.voucher_id == VoucherHeader.id)
            .filter(
                VoucherHeader.company_id.in_(company_ids),
                VoucherHeader.voucher_date >= period.start_date,
                VoucherHeader.voucher_date <= period.end_date,
                VoucherHeader.is_cancelled == False,
            )
            .group_by(VoucherHeader.company_id, VoucherLedgerLine.ledger_name)
            .all()
        )
        for row_company_id, ledger_name, dr, cr in movements:
            movement_map[(int(row_company_id), str(ledger_name or "").strip())] = {
                "dr": float(dr),
                "cr": float(cr),
                "net": float(dr) - float(cr),
            }

    result = []
    for ledger in ledgers:
        mv = movement_map.get((int(ledger.company_id), str(ledger.name or "").strip()), {"dr": 0.0, "cr": 0.0, "net": 0.0})
        opening = float(ledger.opening_balance or 0)
        closing = float(ledger.closing_balance or 0)

        # Determine custom override
        custom_mapping = get_custom_mapping_for_basis(
            ledger.extra,
            financial_basis=basis_key,
        )
        if custom_mapping:
            custom_mapping = _normalize_mapping_sign(custom_mapping, note_config)

        # Determine auto mapping (by group hierarchy, ignoring custom)
        auto_mapping = None
        parent = ledger.parent or ""
        if parent in group_map:
            auto_mapping = group_map[parent]
        else:
            ancestor = group_parents.get(parent)
            for _ in range(5):
                if not ancestor:
                    break
                if ancestor in group_map:
                    auto_mapping = group_map[ancestor]
                    break
                ancestor = group_parents.get(ancestor)
            if not auto_mapping:
                pg = ledger.primary_group or ""
                auto_mapping = group_map.get(pg) or primary_group_fallback.get(pg)
        auto_mapping = _normalize_mapping_sign(auto_mapping, note_config)

        # Active mapping (custom takes priority)
        active = custom_mapping if custom_mapping else auto_mapping

        result.append({
            "company_id": int(ledger.company_id),
            "company_name": company_name_map.get(int(ledger.company_id), f"Company {ledger.company_id}"),
            "ledger_id": ledger.id,
            "ledger": ledger.name,
            "group": ledger.parent or "",
            "primary_group": ledger.primary_group or "",
            "opening": opening,
            "closing": closing,
            "dr": mv["dr"],
            "cr": mv["cr"],
            "net": mv["net"],
            # Auto-mapping
            "auto_note_ref": auto_mapping["note_ref"] if auto_mapping else None,
            "auto_statement": auto_mapping["statement"] if auto_mapping else None,
            "auto_sign": auto_mapping["sign"] if auto_mapping else None,
            # Custom override
            "has_custom": custom_mapping is not None,
            "custom_note_ref": custom_mapping["note_ref"] if custom_mapping else None,
            "custom_statement": custom_mapping["statement"] if custom_mapping else None,
            "custom_sign": int(custom_mapping["sign"]) if custom_mapping else None,
            "custom_note_identifier": custom_mapping.get("note_identifier") if custom_mapping else None,
            "custom_note_section": custom_mapping.get("note_section") if custom_mapping else None,
            "custom_note_row_key": custom_mapping.get("note_row_key") if custom_mapping else None,
            "custom_note_row_label": custom_mapping.get("note_row_label") if custom_mapping else None,
            # Active (what engine actually uses)
            "note_ref": active["note_ref"] if active else None,
            "statement": active["statement"] if active else None,
            "sign": int(active["sign"]) if active else None,
            "note_identifier": active.get("note_identifier") if active else None,
            "note_section": active.get("note_section") if active else None,
            "note_row_key": active.get("note_row_key") if active else None,
            "note_row_label": active.get("note_row_label") if active else None,
            "is_mapped": active is not None,
        })

    return result


# â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”
# Monthly breakdown
# â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”

def compute_monthly(
    db: Session,
    period_id: int,
    standard: str = DEFAULT_STANDARD,
    *,
    range_start: date | None = None,
    range_end: date | None = None,
    period_name: str | None = None,
    branch_id: int | None = None,
    entity_gstin_id: int | None = None,
    entity_book_id: int | None = None,
) -> dict:
    """Compute month-by-month breakdown of P&L, BS movements, and Cash Flow
    for the given financial period.

    Returns:
      - months:       list of month labels ["Apr 2024", "May 2024", ...]
      - profit_loss:  list of rows with .monthly[] amounts per month + .total
      - balance_sheet: same structure
      - cash_flow:    same structure
      - changes_in_equity: same structure
      - period:       period metadata
    """
    period = db.query(FinancialPeriod).filter(FinancialPeriod.id == period_id).first()
    if not period:
        raise ValueError("Period not found")
    period_basis = normalize_financial_basis(getattr(period, "financial_basis", None))
    effective_start = range_start or period.start_date
    effective_end = range_end or period.end_date

    standard_key = normalize_financial_standard(standard)
    group_map, primary_group_fallback = _get_mapping_tables(standard_key)
    note_config = _get_note_config(standard_key)
    scoped_view = any(v is not None for v in (branch_id, entity_gstin_id, entity_book_id))
    reserves_note_ref = str(note_config["reserves_note_ref"])
    company_id = int(period.company_id)
    company_ids = get_company_scope_ids(db, company_id, active_only=False)
    company_name_map = {
        int(c.id): (str(c.display_name or c.tally_company_name or f"Company {c.id}").strip())
        for c in db.query(Company).filter(Company.id.in_(company_ids)).all()
    }

    ledgers = (
        db.query(LedgerMaster)
        .filter(LedgerMaster.company_id.in_(company_ids))
        .order_by(LedgerMaster.company_id.asc(), LedgerMaster.name.asc(), LedgerMaster.id.asc())
        .all()
    )
    groups = db.query(GroupMaster).filter(GroupMaster.company_id.in_(company_ids)).all()
    group_parents = {g.name: (g.parent or "") for g in groups}
    ledger_by_key = {(int(l.company_id), str(l.name or "").strip()): l for l in ledgers}
    ledger_name_counts = Counter(str(l.name or "").strip().lower() for l in ledgers if str(l.name or "").strip())

    def _ledger_display_label(ledger: LedgerMaster) -> str:
        raw_name = str(ledger.name or "").strip()
        if not raw_name:
            return f"Ledger {ledger.id}"
        if ledger_name_counts.get(raw_name.lower(), 0) <= 1:
            return raw_name
        company_label = company_name_map.get(int(ledger.company_id), f"Company {ledger.company_id}")
        return f"{raw_name} [{company_label}]"

    # â”€â”€ Query monthly voucher movements â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    month_trunc = sa_func.date_trunc("month", VoucherHeader.voucher_date).label("month")

    rows = (
        db.query(
            VoucherHeader.company_id,
            VoucherLedgerLine.ledger_name,
            month_trunc,
            sa_func.coalesce(
                sa_func.sum(case((VoucherLedgerLine.is_debit == True, VoucherLedgerLine.amount), else_=Decimal(0))), Decimal(0),
            ).label("total_dr"),
            sa_func.coalesce(
                sa_func.sum(case((VoucherLedgerLine.is_debit == False, VoucherLedgerLine.amount), else_=Decimal(0))), Decimal(0),
            ).label("total_cr"),
        )
        .join(VoucherHeader, VoucherLedgerLine.voucher_id == VoucherHeader.id)
        .filter(
            VoucherHeader.company_id.in_(company_ids),
            VoucherHeader.voucher_date >= effective_start,
            VoucherHeader.voucher_date <= effective_end,
            VoucherHeader.is_cancelled == False,
            VoucherHeader.branch_id == branch_id if branch_id is not None else True,
            VoucherHeader.entity_gstin_id == entity_gstin_id if entity_gstin_id is not None else True,
            VoucherHeader.entity_book_id == entity_book_id if entity_book_id is not None else True,
        )
        .group_by(VoucherHeader.company_id, VoucherLedgerLine.ledger_name, month_trunc)
        .order_by(month_trunc)
        .all()
    )
    pre_period_movement_map = _query_ledger_movement_map(
        db,
        company_ids,
        before_date=effective_start,
        branch_id=branch_id,
        entity_gstin_id=entity_gstin_id,
        entity_book_id=entity_book_id,
    )

    # Month axis: include every month in selected range (even if no vouchers).
    months_raw: list[date] = []
    cursor = effective_start.replace(day=1)
    last_month = effective_end.replace(day=1)
    while cursor <= last_month:
        months_raw.append(cursor)
        if cursor.month == 12:
            cursor = date(cursor.year + 1, 1, 1)
        else:
            cursor = date(cursor.year, cursor.month + 1, 1)
    month_labels = [m.strftime("%b %Y") for m in months_raw]
    month_index = {lbl: i for i, lbl in enumerate(month_labels)}

    # â”€â”€ Compute opening balances per note_ref for BS items â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    # These are needed to build cumulative running balances for the monthly BS.
    # P&L summary ledgers (Profit & Loss A/c) contribute only their OPENING
    # balance so current-period P&L isn't double-counted.
    note_opening: dict[str, Decimal] = defaultdict(Decimal)
    split_line_opening: dict[str, Decimal] = defaultdict(Decimal)
    for ledger in ledgers:
        l_map = _resolve_mapping(
            ledger,
            group_parents,
            group_map,
            primary_group_fallback,
            note_config,
            period_basis,
        )
        if not l_map or l_map["statement"] != "balance_sheet":
            continue
        # Negate: Tally credit-positive â†’ debit-positive convention
        opening = _ledger_period_opening(ledger, pre_period_movement_map, scoped_view=scoped_view)
        note_opening[l_map["note_ref"]] += opening * l_map["sign"]
        if standard_key == STANDARD_IND_AS:
            split_line_id = _resolve_ind_as_split_line_id(str(l_map["note_ref"]), l_map, ledger)
            if split_line_id:
                split_line_opening[split_line_id] += opening * l_map["sign"]

    # â”€â”€ Aggregate into {note_ref â†’ [monthly amounts]} â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    note_monthly: dict[str, list[Decimal]] = defaultdict(lambda: [Decimal(0)] * len(month_labels))
    note_stmt: dict[str, str] = {}
    note_sign: dict[str, int] = {}
    split_line_monthly: dict[str, list[Decimal]] = defaultdict(lambda: [Decimal(0)] * len(month_labels))

    # Per-ledger monthly breakdown for Notes view
    # note_ref â†’ { ledger_name â†’ { "monthly": [...], "opening": float, "stmt": str } }
    note_ledger_monthly: dict[str, dict[str, dict]] = defaultdict(dict)

    for row_company_id, ledger_name, month, total_dr, total_cr in rows:
        ledger = ledger_by_key.get((int(row_company_id), str(ledger_name or "").strip()))
        if not ledger:
            continue
        mapping = _resolve_mapping(
            ledger,
            group_parents,
            group_map,
            primary_group_fallback,
            note_config,
            period_basis,
        )
        if not mapping:
            continue

        note_ref = mapping["note_ref"]
        sign = mapping["sign"]
        stmt = mapping["statement"]
        note_stmt[note_ref] = stmt
        note_sign[note_ref] = sign

        # For BS: skip P&L summary ledger MOVEMENTS (opening already captured
        # in note_opening above; current-period P&L is added via ytd_pl below)
        if stmt == "balance_sheet" and _is_pl_summary_ledger(ledger):
            continue

        net = Decimal(str(total_dr)) - Decimal(str(total_cr))
        display = net * sign

        lbl = month.strftime("%b %Y") if hasattr(month, "strftime") else str(month)[:7]
        if lbl in month_index:
            note_monthly[note_ref][month_index[lbl]] += display

            # Track per-ledger breakdown for notes monthly view
            ledger_label = _ledger_display_label(ledger)
            if ledger_label not in note_ledger_monthly[note_ref]:
                opening_val = (
                    float(_ledger_period_opening(ledger, pre_period_movement_map, scoped_view=scoped_view) * sign)
                    if stmt == "balance_sheet"
                    else 0.0
                )
                note_ledger_monthly[note_ref][ledger_label] = {
                    "monthly": [Decimal(0)] * len(month_labels),
                    "opening": opening_val,
                    "stmt": stmt,
                }
            note_ledger_monthly[note_ref][ledger_label]["monthly"][month_index[lbl]] += display

            # Track split-line monthly values (Ind AS) for rows that do not carry
            # note_ref directly in financial_line_items (e.g., current/deferred tax).
            if standard_key == STANDARD_IND_AS:
                split_line_id = _resolve_ind_as_split_line_id(str(note_ref), mapping, ledger)
                if split_line_id:
                    split_line_monthly[split_line_id][month_index[lbl]] += display

    # â”€â”€ Load ordered line items â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    line_items = (
        db.query(FinancialLineItem)
        .filter(FinancialLineItem.period_id == period_id)
        .order_by(FinancialLineItem.statement, FinancialLineItem.display_order)
        .all()
    )

    # â”€â”€ Compute YTD P&L per month (for adding to Reserves in monthly BS) â”€â”€
    # Revenue display amounts are positive (income), expense display amounts are
    # positive (cost).  Monthly profit = revenue - expenses.
    split_line_ids = {
        "bs_nca_fa_other",
        "bs_ca_fa_other",
        "bs_nca_other",
        "bs_ca_other",
        "bs_ncl_fl_borrow",
        "bs_ncl_fl_other",
        "bs_ncl_other",
        "bs_cl_fl_borrow",
        "bs_cl_fl_tp",
        "bs_cl_fl_tp_msme",
        "bs_cl_fl_tp_other",
        "bs_cl_fl_other",
        "bs_cl_other",
        "pl_tax_hdr",
        "pl_tax_current",
        "pl_tax_deferred",
    }

    def _resolve_split_line_id_for_item(item: FinancialLineItem) -> str:
        item_extra = item.extra if isinstance(item.extra, dict) else {}
        line_id_local = str(item_extra.get("item_id") or "").strip()
        if line_id_local in split_line_ids:
            return line_id_local
        if item.is_heading or item.is_total:
            return ""

        ref = str(item.note_ref or "").strip()
        sec = _norm_token(item.section or "")
        lbl = _norm_token(item.label or "")

        if ref == "6":
            if "non current" in sec or "non current" in lbl:
                return "bs_nca_fa_other"
            if "current assets" in sec or ("current" in sec and "assets" in sec):
                return "bs_ca_fa_other"
        elif ref == "8":
            if "non current" in sec or "non current" in lbl:
                return "bs_nca_other"
            if "current assets" in sec or ("current" in sec and "assets" in sec):
                return "bs_ca_other"
        elif ref == "14":
            if "non current liabilities" in sec or ("non current" in sec and "liabilities" in sec):
                return "bs_ncl_fl_borrow"
            if "current liabilities" in sec or ("current" in sec and "liabilities" in sec):
                return "bs_cl_fl_borrow"
        elif ref == "15":
            if "non current liabilities" in sec or "non current" in lbl:
                return "bs_ncl_fl_other"
            if "current liabilities" in sec or ("current" in sec and "liabilities" in sec):
                return "bs_cl_fl_other"
        elif ref == "16":
            if "non current liabilities" in sec or "non current" in lbl:
                return "bs_ncl_other"
            if "current liabilities" in sec or ("current" in sec and "liabilities" in sec):
                return "bs_cl_other"
        elif ref == "23":
            if "deferred" in lbl:
                return "pl_tax_deferred"
            if "tax" in lbl:
                return "pl_tax_current"

        return ""

    pl_items = [
        item for item in line_items
        if item.statement == "profit_loss" and not item.is_total and not item.is_heading
    ]

    n_months = len(month_labels)
    ytd_pl_per_month: list[Decimal] = []
    running_pl = Decimal(0)
    for m_idx in range(n_months):
        seen_note_refs: set[str] = set()
        for item in pl_items:
            sec = item.section or ""
            monthly_val = Decimal(0)
            split_line_id = _resolve_split_line_id_for_item(item) if standard_key == STANDARD_IND_AS else ""

            if standard_key == STANDARD_IND_AS and split_line_id and split_line_id in split_line_monthly:
                mvts = split_line_monthly.get(split_line_id)
                if mvts is not None and m_idx < len(mvts):
                    monthly_val = mvts[m_idx]
            elif item.note_ref and item.note_ref not in seen_note_refs:
                mvts = note_monthly.get(item.note_ref)
                seen_note_refs.add(item.note_ref)
                if mvts is not None and m_idx < len(mvts):
                    monthly_val = mvts[m_idx]

            if sec in ("revenue", "income"):
                running_pl += monthly_val
            elif sec in ("expenses", "tax", "exceptional"):
                running_pl -= monthly_val
            elif sec == "discontinued_tax":
                running_pl -= monthly_val
            elif sec in ("discontinued", "oci"):
                running_pl += monthly_val
        ytd_pl_per_month.append(running_pl)

    def _build_rows(statement: str) -> list[dict]:
        stmt_items = [i for i in line_items if i.statement == statement]
        result_rows: list[dict] = []
        n = len(month_labels)

        def _sec(sec_name: str) -> list[float]:
            """Sum monthly amounts for all data rows (non-heading, non-total) in a section."""
            return [
                sum(r["monthly"][mi] for r in result_rows
                    if not r["is_heading"] and not r["is_total"] and r["section"] == sec_name)
                for mi in range(n)
            ]

        def _sec_multi(*sec_names: str) -> list[float]:
            return [sum(_sec(sec)[mi] for sec in sec_names) for mi in range(n)]

        for item in stmt_items:
            label_upper = (item.label or "").upper()

            if item.is_heading:
                result_rows.append({
                    "label": item.label, "section": item.section, "note_ref": None,
                    "is_total": False, "is_heading": True,
                    "monthly": [0.0] * n, "total": 0.0,
                })
                continue

            if item.is_total:
                # â”€â”€ P&L: cross-section derived totals â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
                if statement == "profit_loss":
                    if _is_revenue_total_label(item.label or ""):
                        monthly_sums = _sec_multi("revenue", "income")
                    elif "TOTAL EXPENSES" in _normalize_label(item.label or ""):
                        monthly_sums = _sec("expenses")
                    elif _is_pat_total_label(item.label or ""):
                        rev = _sec_multi("revenue", "income")
                        exp = _sec("expenses")
                        tax = _sec("tax")
                        discontinued = _sec("discontinued")
                        discontinued_tax = _sec("discontinued_tax")
                        norm = _normalize_label(item.label or "")
                        if "CONTINUING OPERATIONS" in norm:
                            monthly_sums = [rev[mi] - exp[mi] - tax[mi] for mi in range(n)]
                        else:
                            monthly_sums = [rev[mi] - exp[mi] - tax[mi] + discontinued[mi] - discontinued_tax[mi] for mi in range(n)]
                    elif _is_pbt_total_label(item.label or ""):
                        # "Profit Before Tax" and "Profit Before Exceptional Items and Tax"
                        rev = _sec_multi("revenue", "income")
                        exp = _sec("expenses")
                        monthly_sums = [rev[mi] - exp[mi] for mi in range(n)]
                    elif _is_oci_total_label(item.label or ""):
                        monthly_sums = _sec("oci")
                    elif item.section == "discontinued":
                        dis = _sec("discontinued")
                        dis_tax = _sec("discontinued_tax")
                        monthly_sums = [dis[mi] - dis_tax[mi] for mi in range(n)]
                    elif _is_total_comprehensive_income_label(item.label or ""):
                        rev = _sec_multi("revenue", "income")
                        exp = _sec("expenses")
                        tax = _sec("tax")
                        discontinued = _sec("discontinued")
                        discontinued_tax = _sec("discontinued_tax")
                        oci = _sec("oci")
                        monthly_sums = [
                            rev[mi] - exp[mi] - tax[mi] + discontinued[mi] - discontinued_tax[mi] + oci[mi]
                            for mi in range(n)
                        ]
                    else:
                        sec_rows = [r for r in result_rows
                                    if not r["is_heading"] and not r["is_total"]
                                    and r["section"] == item.section]
                        monthly_sums = [sum(r["monthly"][mi] for r in sec_rows) for mi in range(n)]

                # â”€â”€ BS: cross-section derived totals â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
                elif statement == "balance_sheet":
                    norm = _normalize_label(item.label or "")
                    if "TOTAL EQUITY AND LIABILITIES" in norm:
                        eq_liab = ["equity", "share_application",
                                   "non_current_liabilities", "current_liabilities"]
                        monthly_sums = [sum(_sec(s)[mi] for s in eq_liab) for mi in range(n)]
                    elif norm.startswith("TOTAL LIABILITIES"):
                        monthly_sums = [sum(_sec(s)[mi] for s in ("non_current_liabilities", "current_liabilities")) for mi in range(n)]
                    elif norm == "TOTAL ASSETS":
                        asset_secs = ["non_current_assets", "current_assets"]
                        monthly_sums = [sum(_sec(s)[mi] for s in asset_secs) for mi in range(n)]
                    else:
                        monthly_sums = _sec(item.section)

                # â”€â”€ Cash Flow and others: same-section sum â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
                else:
                    sec_rows = [r for r in result_rows
                                if not r["is_heading"] and not r["is_total"]
                                and r["section"] == item.section]
                    monthly_sums = [sum(r["monthly"][mi] for r in sec_rows) for mi in range(n)]

                result_rows.append({
                    "label": item.label, "section": item.section, "note_ref": item.note_ref,
                    "is_total": True, "is_heading": False,
                    "monthly": [float(v) for v in monthly_sums],
                    "total": float(sum(monthly_sums)),
                })
                continue

            if not item.note_ref:
                split_line_id = _resolve_split_line_id_for_item(item) if standard_key == STANDARD_IND_AS else ""
                if standard_key == STANDARD_IND_AS and split_line_id:
                    if statement == "balance_sheet":
                        movements = split_line_monthly.get(split_line_id, [Decimal(0)] * n)
                        opening_amt = float(split_line_opening.get(split_line_id, Decimal(0)))
                        cumulative = opening_amt
                        monthly_amounts = []
                        for m_idx in range(n):
                            cumulative += float(movements[m_idx]) if m_idx < len(movements) else 0.0
                            monthly_amounts.append(cumulative)
                        period_total = monthly_amounts[-1] if monthly_amounts else 0.0
                    else:
                        monthly_amounts = [float(v) for v in split_line_monthly.get(split_line_id, [Decimal(0)] * n)]
                        period_total = sum(monthly_amounts)
                    result_rows.append({
                        "label": item.label, "section": item.section, "note_ref": None,
                        "is_total": False, "is_heading": False,
                        "monthly": monthly_amounts, "total": period_total,
                    })
                    continue
                result_rows.append({
                    "label": item.label, "section": item.section, "note_ref": None,
                    "is_total": False, "is_heading": False,
                    "monthly": [0.0] * n, "total": 0.0,
                })
                continue

            # â”€â”€ Regular data row â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
            split_line_id = _resolve_split_line_id_for_item(item) if standard_key == STANDARD_IND_AS else ""
            if statement in ("balance_sheet", "changes_in_equity"):
                # BS items show CUMULATIVE RUNNING BALANCE (as-at-month-end),
                # not just the movement for that month.
                # Formula: balance[m] = opening + sum(movements[0..m])
                if standard_key == STANDARD_IND_AS and split_line_id:
                    movements = split_line_monthly.get(split_line_id, [Decimal(0)] * n)
                    opening_amt = float(split_line_opening.get(split_line_id, Decimal(0)))
                else:
                    movements = note_monthly.get(item.note_ref, [Decimal(0)] * n)
                    opening_amt = float(note_opening.get(item.note_ref, Decimal(0)))
                cumulative = opening_amt
                monthly_amounts: list[float] = []
                for m_idx in range(n):
                    cumulative += float(movements[m_idx]) if m_idx < len(movements) else 0.0
                    if statement == "balance_sheet" and item.note_ref == reserves_note_ref:
                        # Reserves & Surplus: include YTD P&L for correct equity balance
                        val = cumulative + float(ytd_pl_per_month[m_idx]) if m_idx < len(ytd_pl_per_month) else cumulative
                    else:
                        val = cumulative
                    monthly_amounts.append(val)
                # Total column for BS = end-of-period balance (last month's value)
                period_total = monthly_amounts[-1] if monthly_amounts else 0.0
            else:
                # P&L / Cash Flow: show period movement (not cumulative)
                if standard_key == STANDARD_IND_AS and split_line_id and split_line_id in split_line_monthly:
                    monthly_amounts = [float(v) for v in split_line_monthly.get(split_line_id, [Decimal(0)] * n)]
                else:
                    monthly_amounts = [float(v) for v in note_monthly.get(item.note_ref, [Decimal(0)] * n)]
                period_total = sum(monthly_amounts)

            result_rows.append({
                "label": item.label, "section": item.section, "note_ref": item.note_ref,
                "is_total": False, "is_heading": False,
                "monthly": monthly_amounts, "total": period_total,
            })

        return result_rows

    def _build_notes_monthly() -> list[dict]:
        """Build per-note monthly ledger breakdown for the Notes monthly view."""
        db_notes = (
            db.query(FinancialNote)
            .filter(FinancialNote.period_id == period_id)
            .order_by(FinancialNote.display_order)
            .all()
        )
        result = []
        for db_note in db_notes:
            nr = db_note.note_number
            ledger_data = note_ledger_monthly.get(nr)
            if not ledger_data:
                continue

            is_bs = note_stmt.get(nr, "profit_loss") == "balance_sheet"
            ledger_rows = []
            note_total_monthly = [0.0] * n_months

            for lname in sorted(ledger_data.keys()):
                ld = ledger_data[lname]
                movements = ld["monthly"]

                if is_bs:
                    cumulative = ld["opening"]
                    monthly_amounts: list[float] = []
                    for m_idx in range(n_months):
                        cumulative += float(movements[m_idx]) if m_idx < len(movements) else 0.0
                        monthly_amounts.append(cumulative)
                    period_total = monthly_amounts[-1] if monthly_amounts else 0.0
                else:
                    monthly_amounts = [float(v) for v in movements]
                    period_total = sum(monthly_amounts)

                # Skip ledgers with all-zero monthly values
                if all(v == 0.0 for v in monthly_amounts):
                    continue

                for i, v in enumerate(monthly_amounts):
                    note_total_monthly[i] += v

                ledger_rows.append({
                    "label": lname,
                    "monthly": monthly_amounts,
                    "total": period_total,
                    "is_total": False,
                    "is_heading": False,
                })

            if not ledger_rows:
                continue

            total_val = note_total_monthly[-1] if (is_bs and note_total_monthly) else sum(note_total_monthly)
            ledger_rows.append({
                "label": "Total",
                "monthly": note_total_monthly,
                "total": total_val,
                "is_total": True,
                "is_heading": False,
            })

            result.append({
                "note_ref": nr,
                "title": db_note.title,
                "is_bs": is_bs,
                "rows": ledger_rows,
            })
        return result

    return {
        "months": month_labels,
        "standard": standard_key,
        "profit_loss": _build_rows("profit_loss"),
        "balance_sheet": _build_rows("balance_sheet"),
        "cash_flow": _build_rows("cash_flow"),
        "changes_in_equity": _build_rows("changes_in_equity"),
        "notes": _build_notes_monthly(),
        "period": {
            "id": period.id,
            "name": period_name or period.name,
            "start": str(effective_start),
            "end": str(effective_end),
        },
        "scope": {
            "branch_id": branch_id,
            "entity_gstin_id": entity_gstin_id,
            "entity_book_id": entity_book_id,
        },
    }



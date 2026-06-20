"""Comprehensive Financial Statement Configuration.

Defines the exact structure (headings, sub-headings, note references, table
formats) for:
  - Balance Sheet (Ind AS / Schedule III Division II)
  - Statement of Profit and Loss
  - Statement of Cash Flows (Indirect Method)
  - Statement of Changes in Equity
  - Notes to Accounts (with table format definitions per note)

Each line item carries:
  - id        : unique identifier (e.g. "bs_nca_ip" for BS > Non-current Assets > Investment Property)
  - section   : grouping key for totals (e.g. "non_current_assets")
  - label     : display label exactly as shown in formatted statements
  - note_ref  : note number linking to Notes to Accounts (None for headings/totals)
  - is_heading: True for section headers
  - is_total  : True for subtotal / grand total rows
  - indent    : visual nesting level (0=top, 1=subsection, 2=sub-sub, 3=detail)
  - parent_id : parent line item id for tree structure (None for top-level)
  - statement : which statement this belongs to (balance_sheet/profit_loss/cash_flow/changes_in_equity)

Notes configuration carries:
  - note_number  : e.g. "4", "5", "6"
  - title        : display title
  - statement    : which statement references this note (balance_sheet/profit_loss/both)
  - note_type    : semantic type for auto-population logic
  - table_format : defines columns and sub-sections for detailed note tables
  - has_movement : whether note shows movement schedule (opening + additions - deletions = closing)
"""

from __future__ import annotations

# ═══════════════════════════════════════════════════════════════════════════════
# BALANCE SHEET — Ind AS Format (matching attached PDF exactly)
# ═══════════════════════════════════════════════════════════════════════════════
# Tuple: (id, section, label, note_ref, is_heading, is_total, indent, parent_id)

IND_AS_BALANCE_SHEET_V2 = [
    # ── ASSETS ──
    ("bs_assets",              "assets",              "ASSETS",                                    None, True,  False, 0, None),

    # Non-current assets
    ("bs_nca",                 "non_current_assets",  "Non-current assets",                        None, True,  False, 0, "bs_assets"),
    ("bs_nca_ip",              "non_current_assets",  "Investment properties",                     "4",  False, False, 1, "bs_nca"),
    ("bs_nca_fa_hdr",          "non_current_assets",  "Financial assets",                          None, True,  False, 1, "bs_nca"),
    ("bs_nca_fa_inv",          "non_current_assets",  "Investments",                               "5",  False, False, 2, "bs_nca_fa_hdr"),
    ("bs_nca_fa_other",        "non_current_assets",  "Other financial assets",                    "6",  False, False, 2, "bs_nca_fa_hdr"),
    ("bs_nca_tax",             "non_current_assets",  "Income tax assets (net)",                   "7",  False, False, 1, "bs_nca"),
    ("bs_nca_other",           "non_current_assets",  "Other non-current assets",                  "8",  False, False, 1, "bs_nca"),
    ("bs_nca_total",           "non_current_assets",  "Total Non-current assets",                  None, False, True,  0, "bs_nca"),

    # Current assets
    ("bs_ca",                  "current_assets",      "Current assets",                            None, True,  False, 0, "bs_assets"),
    ("bs_ca_fa_hdr",           "current_assets",      "Financial assets",                          None, True,  False, 1, "bs_ca"),
    ("bs_ca_fa_tr",            "current_assets",      "Trade receivables",                         "9",  False, False, 2, "bs_ca_fa_hdr"),
    ("bs_ca_fa_cash",          "current_assets",      "Cash and cash equivalents",                 "11", False, False, 2, "bs_ca_fa_hdr"),
    ("bs_ca_fa_other",         "current_assets",      "Other financial assets",                    "6",  False, False, 2, "bs_ca_fa_hdr"),
    ("bs_ca_other",            "current_assets",      "Other current assets",                      "8",  False, False, 1, "bs_ca"),
    ("bs_ca_total",            "current_assets",      "Total Current assets",                      None, False, True,  0, "bs_ca"),

    ("bs_total_assets",        "assets",              "Total Assets",                              None, False, True,  0, "bs_assets"),

    # ── EQUITY AND LIABILITIES ──
    ("bs_eq_liab",             "equity_and_liabilities", "EQUITY AND LIABILITIES",                 None, True,  False, 0, None),

    # Equity
    ("bs_equity",              "equity",              "Equity",                                    None, True,  False, 0, "bs_eq_liab"),
    ("bs_eq_sc",               "equity",              "Equity share capital",                      "12", False, False, 1, "bs_equity"),
    ("bs_eq_oe",               "equity",              "Other equity",                              "13", False, False, 1, "bs_equity"),
    ("bs_eq_total",            "equity",              "Total Equity",                              None, False, True,  0, "bs_equity"),

    # Non-current liabilities
    ("bs_ncl",                 "non_current_liabilities", "Non-current liabilities",               None, True,  False, 0, "bs_eq_liab"),
    ("bs_ncl_fl_hdr",          "non_current_liabilities", "Financial liabilities",                 None, True,  False, 1, "bs_ncl"),
    ("bs_ncl_fl_borrow",       "non_current_liabilities", "Borrowings",                            "14", False, False, 2, "bs_ncl_fl_hdr"),
    ("bs_ncl_fl_other",        "non_current_liabilities", "Other financial liabilities",            "15", False, False, 2, "bs_ncl_fl_hdr"),
    ("bs_ncl_dtl",             "non_current_liabilities", "Deferred tax liabilities (net)",         "10", False, False, 1, "bs_ncl"),
    ("bs_ncl_other",           "non_current_liabilities", "Other non-current liabilities",          "16", False, False, 1, "bs_ncl"),
    ("bs_ncl_total",           "non_current_liabilities", "Total Non-current liabilities",          None, False, True,  0, "bs_ncl"),

    # Current liabilities
    ("bs_cl",                  "current_liabilities", "Current liabilities",                       None, True,  False, 0, "bs_eq_liab"),
    ("bs_cl_fl_hdr",           "current_liabilities", "Financial liabilities",                     None, True,  False, 1, "bs_cl"),
    ("bs_cl_fl_borrow",        "current_liabilities", "Borrowings",                                "14", False, False, 2, "bs_cl_fl_hdr"),
    ("bs_cl_fl_tp",            "current_liabilities", "Trade payables",                            "17", True,  False, 2, "bs_cl_fl_hdr"),
    ("bs_cl_fl_tp_msme",       "current_liabilities", "Total outstanding dues of micro and small enterprises", "17", False, False, 3, "bs_cl_fl_tp"),
    ("bs_cl_fl_tp_other",      "current_liabilities", "Total outstanding dues of creditors other than micro and small enterprises", "17", False, False, 3, "bs_cl_fl_tp"),
    ("bs_cl_fl_other",         "current_liabilities", "Other financial liabilities",               "15", False, False, 2, "bs_cl_fl_hdr"),
    ("bs_cl_other",            "current_liabilities", "Other current liabilities",                 "16", False, False, 1, "bs_cl"),
    ("bs_cl_total",            "current_liabilities", "Total Current liabilities",                 None, False, True,  0, "bs_cl"),

    ("bs_total_liab",          "equity_and_liabilities", "Total liabilities",                      None, False, True,  0, "bs_eq_liab"),
    ("bs_total_eq_liab",       "equity_and_liabilities", "Total Equity And Liabilities",           None, False, True,  0, "bs_eq_liab"),
]


# ═══════════════════════════════════════════════════════════════════════════════
# STATEMENT OF PROFIT AND LOSS — Ind AS Format
# ═══════════════════════════════════════════════════════════════════════════════

IND_AS_PROFIT_LOSS_V2 = [
    # ── INCOME ──
    ("pl_income_hdr",         "income",    "INCOME",                                              None, True,  False, 0, None),
    ("pl_revenue",            "income",    "Revenue from operations",                             "18", False, False, 1, "pl_income_hdr"),
    ("pl_other_income",       "income",    "Other income",                                        "19", False, False, 1, "pl_income_hdr"),
    ("pl_total_income",       "income",    "Total Income",                                        None, False, True,  0, None),

    # ── EXPENSES ──
    ("pl_exp_hdr",            "expenses",  "EXPENSES",                                            None, True,  False, 0, None),
    ("pl_subcontractor",      "expenses",  "Sub-contractor cost",                                 "20A", False, False, 1, "pl_exp_hdr"),
    ("pl_finance_cost",       "expenses",  "Finance costs",                                       "20", False, False, 1, "pl_exp_hdr"),
    ("pl_depreciation",       "expenses",  "Depreciation expense",                                "21", False, False, 1, "pl_exp_hdr"),
    ("pl_other_exp",          "expenses",  "Other expenses",                                      "22", False, False, 1, "pl_exp_hdr"),
    ("pl_total_exp",          "expenses",  "Total Expenses",                                      None, False, True,  0, None),

    # ── PROFIT BEFORE TAX ──
    ("pl_pbt",                "pbt",       "Profit before tax",                                   None, False, True,  0, None),

    # ── TAX EXPENSE ──
    ("pl_tax_hdr",            "tax",       "Tax expense:",                                        "23", True,  False, 0, None),
    ("pl_tax_current",        "tax",       "Current tax",                                         None, False, False, 1, "pl_tax_hdr"),
    ("pl_tax_deferred",       "tax",       "Deferred tax",                                        None, False, False, 1, "pl_tax_hdr"),
    ("pl_tax_total",          "tax",       "Total tax expenses",                                  None, False, True,  0, None),

    # ── PROFIT FOR THE PERIOD ──
    ("pl_pat",                "pat",       "Profit for the period",                               None, False, True,  0, None),

    # ── OCI ──
    ("pl_oci",                "oci",       "Other comprehensive income for the period ('OCI')",   None, False, False, 0, None),

    # ── TOTAL COMPREHENSIVE INCOME ──
    ("pl_tci",                "total_ci",  "Total comprehensive income for the period",           None, False, True,  0, None),
    ("pl_tci_note",           "total_ci",  "(comprising profit for the period and OCI)",          None, False, False, 1, "pl_tci"),

    # ── EPS ──
    ("pl_eps_hdr",            "eps",       "Earnings per equity share [nominal value of INR 10 each]", "24", True, False, 0, None),
    ("pl_eps_basic",          "eps",       "Basic and diluted",                                   None, False, False, 1, "pl_eps_hdr"),
]


# ═══════════════════════════════════════════════════════════════════════════════
# STATEMENT OF CASH FLOWS — Indirect Method (Ind AS 7)
# ═══════════════════════════════════════════════════════════════════════════════

IND_AS_CASH_FLOW_V2 = [
    # ── A. OPERATING ACTIVITIES ──
    ("cf_op_hdr",             "operating", "Cash flow from operating activities",                 None, True,  True,  0, None),
    ("cf_op_pbt",             "operating", "Profit before tax",                                   None, False, False, 1, "cf_op_hdr"),
    ("cf_op_adj_hdr",         "operating", "Adjustments to reconcile profit before tax to net cashflows", None, True, False, 1, "cf_op_hdr"),
    ("cf_op_adj_dep",         "operating", "Depreciation expense",                                None, False, False, 2, "cf_op_adj_hdr"),
    ("cf_op_adj_fin",         "operating", "Finance costs",                                       None, False, False, 2, "cf_op_adj_hdr"),
    ("cf_op_adj_int",         "operating", "Interest income",                                     None, False, False, 2, "cf_op_adj_hdr"),
    ("cf_op_adj_ecl",         "operating", "Allowance for credit loss",                           None, False, False, 2, "cf_op_adj_hdr"),

    # Working capital changes
    ("cf_op_wc_hdr",          "operating", "Working capital changes:",                            None, True,  False, 1, "cf_op_hdr"),
    ("cf_op_wc_tr",           "operating", "Changes in trade receivables",                        None, False, False, 2, "cf_op_wc_hdr"),
    ("cf_op_wc_ofa",          "operating", "Changes in other financial assets",                   None, False, False, 2, "cf_op_wc_hdr"),
    ("cf_op_wc_oa",           "operating", "Changes in other assets",                             None, False, False, 2, "cf_op_wc_hdr"),
    ("cf_op_wc_tp",           "operating", "Changes in trade payables",                           None, False, False, 2, "cf_op_wc_hdr"),
    ("cf_op_wc_ofl",          "operating", "Changes in other financial liabilities",              None, False, False, 2, "cf_op_wc_hdr"),
    ("cf_op_wc_ol",           "operating", "Changes in other liabilities",                        None, False, False, 2, "cf_op_wc_hdr"),
    ("cf_op_wc_prov",         "operating", "Changes in provisions",                               None, False, False, 2, "cf_op_wc_hdr"),

    ("cf_op_subtotal",        "operating", "",                                                    None, False, True,  1, "cf_op_hdr"),
    ("cf_op_tax",             "operating", "Income taxes (paid)/refund, net",                     None, False, False, 1, "cf_op_hdr"),
    ("cf_op_total",           "operating", "Net cash flows from/(used in) operating activities (A)", None, False, True, 0, None),

    # ── B. INVESTING ACTIVITIES ──
    ("cf_inv_hdr",            "investing", "Cash flows from investing activities",                None, True,  True,  0, None),
    ("cf_inv_ip",             "investing", "Purchase of investment property (including Investment property under development and capital advances)", None, False, False, 1, "cf_inv_hdr"),
    ("cf_inv_bank_dep",       "investing", "Investment in bank deposits (original maturity of more than three months)", None, False, False, 1, "cf_inv_hdr"),
    ("cf_inv_int_recv",       "investing", "Interest received",                                   None, False, False, 1, "cf_inv_hdr"),
    ("cf_inv_total",          "investing", "Net cash flows from /(used in) investing activities (B)", None, False, True, 0, None),

    # ── C. FINANCING ACTIVITIES ──
    ("cf_fin_hdr",            "financing", "Cash flows from financing activities",                None, True,  True,  0, None),
    ("cf_fin_borrow_in",      "financing", "Proceeds from borrowings",                            None, False, False, 1, "cf_fin_hdr"),
    ("cf_fin_borrow_out",     "financing", "Repayment of borrowings",                             None, False, False, 1, "cf_fin_hdr"),
    ("cf_fin_cost_paid",      "financing", "Finance cost paid",                                   None, False, False, 1, "cf_fin_hdr"),
    ("cf_fin_total",          "financing", "Net cash flows from /(used in) financing activities (C)", None, False, True, 0, None),

    # ── NET CHANGE ──
    ("cf_net_change",         "net",       "Net increase/ (decrease) in cash and cash equivalents (A+B+C)", None, False, True, 0, None),
    ("cf_scheme_adj",         "net",       "Effect of change in net assets pursuant to scheme of arrangement", "35", False, False, 0, None),
    ("cf_opening",            "net",       "Cash and cash equivalents at the beginning of the period", None, False, False, 0, None),
    ("cf_closing",            "net",       "Cash and cash equivalents at the end of the period",  None, False, True,  0, None),

    # ── COMPONENTS OF CASH ──
    ("cf_comp_hdr",           "components", "Components of cash and cash equivalents",            "11", True,  False, 0, None),
    ("cf_comp_bank_hdr",      "components", "Balances with banks",                                None, True,  False, 1, "cf_comp_hdr"),
    ("cf_comp_bank_ca",       "components", "- Current accounts",                                 None, False, False, 2, "cf_comp_bank_hdr"),
    ("cf_comp_od",            "components", "Less: Overdraft facilities from banks",              None, False, False, 1, "cf_comp_hdr"),
    ("cf_comp_total",         "components", "",                                                   None, False, True,  0, None),

    # ── SUPPLEMENTARY INFO ──
    ("cf_noncash_fin",        "supplementary", "Non-cash financing activities",                   "25", False, False, 0, None),
    ("cf_noncash_inv",        "supplementary", "Non-cash investing activities",                   "4",  False, False, 0, None),
    ("cf_liab_changes",       "supplementary", "Changes in liabilities arising from financing activities", "14", False, False, 0, None),
]


# ═══════════════════════════════════════════════════════════════════════════════
# STATEMENT OF CHANGES IN EQUITY
# ═══════════════════════════════════════════════════════════════════════════════

IND_AS_CHANGES_IN_EQUITY_V2 = [
    # a. Equity share capital
    ("ce_sc_hdr",             "share_capital",    "a. Equity share capital",                       None, True,  False, 0, None),

    # (i) Share Capital account
    ("ce_sc_account",         "share_capital",    "(i) Share Capital account",                     "12", True,  False, 1, "ce_sc_hdr"),
    ("ce_sc_open_py",         "share_capital",    "Balance as at beginning of prior year",         None, False, False, 2, "ce_sc_account"),
    ("ce_sc_issue_py",        "share_capital",    "Issue of Share Capital pursuant to scheme of arrangement", None, False, False, 2, "ce_sc_account"),
    ("ce_sc_close_py",        "share_capital",    "Balance as at end of prior year (Audited)",     None, False, True,  2, "ce_sc_account"),
    ("ce_sc_open_cy",         "share_capital",    "Balance as at beginning of current year",       None, False, False, 2, "ce_sc_account"),
    ("ce_sc_change_cy",       "share_capital",    "Change during the period",                     None, False, False, 2, "ce_sc_account"),
    ("ce_sc_close_cy",        "share_capital",    "Balance as at end of current period (Audited)", None, False, True, 2, "ce_sc_account"),

    # (ii) Share Capital Suspense
    ("ce_sc_suspense",        "share_capital",    "(ii) Share Capital Suspense Account",           "12", True,  False, 1, "ce_sc_hdr"),
    ("ce_ss_open_py",         "share_capital",    "Balance as at beginning of prior year",         None, False, False, 2, "ce_sc_suspense"),
    ("ce_ss_change_py",       "share_capital",    "Change upon issuance of shares pursuant to scheme of arrangement", None, False, False, 2, "ce_sc_suspense"),
    ("ce_ss_close_py",        "share_capital",    "Balance as at end of prior year (Audited)",     None, False, True,  2, "ce_sc_suspense"),
    ("ce_ss_open_cy",         "share_capital",    "Balance as at beginning of current year",       None, False, False, 2, "ce_sc_suspense"),
    ("ce_ss_change_cy",       "share_capital",    "Change during the period",                     None, False, False, 2, "ce_sc_suspense"),
    ("ce_ss_close_cy",        "share_capital",    "Balance as at end of current period (Audited)", None, False, True, 2, "ce_sc_suspense"),

    ("ce_sc_total_cy",        "share_capital",    "Total equity share capital as at end of current period (Audited)", None, False, True, 0, None),
    ("ce_sc_total_py",        "share_capital",    "Total equity share capital as at end of prior year (Audited)",     None, False, True, 0, None),

    # b. Other equity
    ("ce_oe_hdr",             "other_equity",     "b. Other equity",                              None, True,  False, 0, None),
    # Columns: Note, Capital reserve, Retained earnings, Total
    ("ce_oe_open_py",         "other_equity",     "As at beginning of prior year",                "13", False, False, 1, "ce_oe_hdr"),
    ("ce_oe_profit_py",       "other_equity",     "Profit for the year",                          None, False, False, 1, "ce_oe_hdr"),
    ("ce_oe_oci_py",          "other_equity",     "Other comprehensive income",                   None, False, False, 1, "ce_oe_hdr"),
    ("ce_oe_tci_py",          "other_equity",     "Total comprehensive income",                   None, False, False, 1, "ce_oe_hdr"),
    ("ce_oe_scheme_py",       "other_equity",     "Transfer (from)/to Capital reserve on account of change in net assets pursuant to scheme of arrangement", None, False, False, 1, "ce_oe_hdr"),
    ("ce_oe_close_py",        "other_equity",     "As at end of prior year (Audited)",            None, False, True,  1, "ce_oe_hdr"),

    ("ce_oe_open_cy",         "other_equity",     "Balance as at beginning of current year",      "13", False, False, 1, "ce_oe_hdr"),
    ("ce_oe_profit_cy",       "other_equity",     "Profit for the period",                        None, False, False, 1, "ce_oe_hdr"),
    ("ce_oe_oci_cy",          "other_equity",     "Other comprehensive income",                   None, False, False, 1, "ce_oe_hdr"),
    ("ce_oe_tci_cy",          "other_equity",     "Total comprehensive income",                   None, False, False, 1, "ce_oe_hdr"),
    ("ce_oe_close_cy",        "other_equity",     "As at end of current period (Audited)",        None, False, True,  1, "ce_oe_hdr"),
]


# ═══════════════════════════════════════════════════════════════════════════════
# NOTES TO ACCOUNTS — Configuration with Table Formats
# ═══════════════════════════════════════════════════════════════════════════════
#
# Each note definition:
#   note_number  : identifier matching note_ref in BS/PL line items
#   title        : display title
#   statement    : "balance_sheet" | "profit_loss" | "cash_flow" | "both"
#   note_type    : semantic type for auto-population
#   table_format : dict defining columns, sub-sections, movement schedules
#   has_movement : True if note shows opening → additions → deletions → closing
#   sub_notes    : list of sub-note configs (for complex notes like Investment Property)

NOTES_CONFIG = [
    # ═══════════════════════════════════════════════════════════════════════
    # Note 4 — Investment Property (Movement Schedule)
    # ═══════════════════════════════════════════════════════════════════════
    {
        "note_number": "4",
        "title": "Investment property",
        "statement": "balance_sheet",
        "note_type": "investment_property",
        "has_movement": True,
        "table_format": {
            "type": "movement_schedule",
            "asset_categories": [
                "Leasehold land", "Freehold Land", "Building",
                "Furniture and fixtures", "Plant and equipment",
            ],
            "sections": [
                {
                    "id": "gross_block",
                    "label": "Gross block",
                    "rows": [
                        {"id": "open", "label": "At beginning of year", "type": "balance"},
                        {"id": "additions", "label": "Additions during the period", "type": "movement"},
                        {"id": "deletions", "label": "Deletions during the period", "type": "movement"},
                        {"id": "transfers", "label": "Transfer during the year", "type": "movement"},
                        {"id": "close", "label": "As at end of period (Audited)", "type": "total"},
                    ],
                },
                {
                    "id": "accumulated_depreciation",
                    "label": "Accumulated depreciation",
                    "rows": [
                        {"id": "open", "label": "At beginning of year", "type": "balance"},
                        {"id": "charge", "label": "Charge for the period", "type": "movement"},
                        {"id": "deletions", "label": "Deletions during the period", "type": "movement"},
                        {"id": "close", "label": "As at end of period (Audited)", "type": "total"},
                    ],
                },
                {
                    "id": "net_carrying",
                    "label": "Net carrying amount",
                    "rows": [
                        {"id": "current", "label": "As at end of current period (Audited)", "type": "total"},
                        {"id": "previous", "label": "As at end of prior year (Audited)", "type": "total"},
                    ],
                },
            ],
            "supplementary": [
                {
                    "id": "income_expenditure",
                    "label": "Income and expenditure related to investment property",
                    "columns": ["Particulars", "Current Period", "Previous Period"],
                    "rows": [
                        "Rental income derived from investment properties (including maintenance income)",
                        "Less: Direct operating expenses (including repairs and maintenance) generating rental income",
                        "Profit arising from investment properties before depreciation and indirect expenses",
                        "Depreciation on investment properties",
                        "Profit arising from investment properties before indirect expenses",
                    ],
                },
                {
                    "id": "fair_value",
                    "label": "Fair valuation and other information",
                    "rows": ["Fair value of investment property"],
                },
                {
                    "id": "valuation_inputs",
                    "label": "Description of valuation techniques used and key inputs to valuation on investment properties",
                    "columns": ["Property", "Valuation technique", "Significant unobservable Inputs", "Current Period", "Previous Period"],
                    "rows": [
                        "Estimated rental value per sq.ft. per month",
                        "Rent growth p.a.",
                        "Long-term vacancy rate",
                        "Discount rate",
                    ],
                },
            ],
        },
    },

    # ═══════════════════════════════════════════════════════════════════════
    # Note 5 — Non-current Investments
    # ═══════════════════════════════════════════════════════════════════════
    {
        "note_number": "5",
        "title": "Non-current investments",
        "statement": "balance_sheet",
        "note_type": "non_current_investments",
        "has_movement": False,
        "table_format": {
            "type": "simple",
            "columns": ["Particulars", "Current Period", "Previous Period"],
            "sections": [
                {"label": "Non-current investments:", "rows": [
                    "Investments carried at cost",
                    "Investment in limited liability partnership (valued at cost)",
                ]},
            ],
        },
    },

    # ═══════════════════════════════════════════════════════════════════════
    # Note 6 — Other Financial Assets
    # ═══════════════════════════════════════════════════════════════════════
    {
        "note_number": "6",
        "title": "Other financial assets",
        "statement": "balance_sheet",
        "note_type": "other_financial_assets",
        "has_movement": False,
        "table_format": {
            "type": "split_current_noncurrent",
            "columns": ["Particulars", "Current Period", "Previous Period"],
            "sections": [
                {"label": "Non-current", "rows": [
                    "Security deposits",
                    "Non-current bank balances",
                    "- Margin money deposits",
                ]},
                {"label": "Current", "rows": [
                    "Unbilled lease Income",
                    "Receivable from related parties",
                ]},
            ],
        },
    },

    # ═══════════════════════════════════════════════════════════════════════
    # Note 7 — Income Tax Assets (Net)
    # ═══════════════════════════════════════════════════════════════════════
    {
        "note_number": "7",
        "title": "Income tax assets (net)",
        "statement": "balance_sheet",
        "note_type": "income_tax_assets",
        "has_movement": False,
        "table_format": {
            "type": "simple",
            "columns": ["Particulars", "Current Period", "Previous Period"],
            "rows": ["Advance income tax (net of provision for income tax)"],
        },
    },

    # ═══════════════════════════════════════════════════════════════════════
    # Note 8 — Other Assets
    # ═══════════════════════════════════════════════════════════════════════
    {
        "note_number": "8",
        "title": "Other assets",
        "statement": "balance_sheet",
        "note_type": "other_assets",
        "has_movement": False,
        "table_format": {
            "type": "split_current_noncurrent",
            "columns": ["Particulars", "Current Period", "Previous Period"],
            "sections": [
                {"label": "Non-current", "sub_label": "Unsecured, considered good", "rows": [
                    "Capital advances",
                    "Deposits with statutory / government authorities",
                    "Prepaid expenses",
                ]},
                {"label": "Current", "rows": [
                    "Advance to suppliers",
                    "Prepaid expenses",
                    "Balances with statutory / government authorities",
                ]},
            ],
        },
    },

    # ═══════════════════════════════════════════════════════════════════════
    # Note 9 — Trade Receivables
    # ═══════════════════════════════════════════════════════════════════════
    {
        "note_number": "9",
        "title": "Trade receivables",
        "statement": "balance_sheet",
        "note_type": "trade_receivables",
        "has_movement": False,
        "table_format": {
            "type": "with_ageing",
            "columns": ["Particulars", "Current Period", "Previous Period"],
            "main_rows": [
                {"label": "Trade receivables", "sub_label": "Unsecured, considered good"},
                {"label": "Less: Allowances for credit loss (under simplified approach)", "is_deduction": True},
            ],
            "movement_schedule": {
                "label": "Movement in Expected credit loss allowance under simplified approach",
                "rows": [
                    "Opening Balance",
                    "Add/(Less): Provided/(reversed) during the period / year",
                    "Closing balance",
                ],
            },
            "ageing_schedule": {
                "label": "Trade receivables ageing schedule",
                "periods": ["<6 months", "6 months-1 year", "1-2 years", "2-3 years", ">3 years"],
                "categories": [
                    "Undisputed - considered good",
                    "Undisputed - which have significant increase in credit risk",
                    "Undisputed - credit impaired",
                    "Disputed - considered good",
                    "Disputed - which have significant increase in credit risk",
                    "Disputed - credit impaired",
                ],
            },
        },
    },

    # ═══════════════════════════════════════════════════════════════════════
    # Note 10 — Deferred Tax Assets / (Liability) (Net)
    # ═══════════════════════════════════════════════════════════════════════
    {
        "note_number": "10",
        "title": "Deferred tax assets/ (liability) (net)",
        "statement": "balance_sheet",
        "note_type": "deferred_tax",
        "has_movement": True,
        "table_format": {
            "type": "deferred_tax",
            "columns": ["Particulars", "Current Period", "Previous Period"],
            "sections": [
                {"label": "Deferred tax assets", "rows": [
                    "Impact of expense charged to statement of profit and loss in the year but allowed for tax purposes in subsequent years",
                ]},
                {"label": "Deferred tax liabilities", "rows": [
                    "Impact of income recognised in the statement of profit and loss in the year but recognised tax purposes in subsequent years",
                    "Impact of financial instruments carried at amortised cost",
                    "Impact of difference between written down value of fixed assets as per tax laws and as per books of accounts",
                ]},
            ],
            "reconciliation": {
                "label": "Reconciliation of deferred tax liabilities (net)",
                "rows": [
                    "Opening balance",
                    "(Tax charge) / credit recognised in Statement of Profit and Loss",
                    "(Tax charge) / credit recognised in Other Comprehensive Income",
                    "Closing balance - asset / (liability) (net)",
                ],
            },
            "movement_table": {
                "label": "Movement in deferred tax liabilities (net)",
                "columns": ["Particulars", "Balance as at beginning", "Recognised in statement of profit or loss", "Recognised in OCI", "Balance as at end"],
            },
        },
    },

    # ═══════════════════════════════════════════════════════════════════════
    # Note 11 — Cash and Cash Equivalents
    # ═══════════════════════════════════════════════════════════════════════
    {
        "note_number": "11",
        "title": "Cash and cash equivalents",
        "statement": "balance_sheet",
        "note_type": "cash_equivalents",
        "has_movement": False,
        "table_format": {
            "type": "simple",
            "columns": ["Particulars", "Current Period", "Previous Period"],
            "sections": [
                {"label": "Balances with banks", "rows": [
                    "- Current accounts",
                ]},
            ],
        },
    },

    # ═══════════════════════════════════════════════════════════════════════
    # Note 12 — Equity Share Capital
    # ═══════════════════════════════════════════════════════════════════════
    {
        "note_number": "12",
        "title": "Equity share capital",
        "statement": "balance_sheet",
        "note_type": "share_capital",
        "has_movement": False,
        "table_format": {
            "type": "share_capital",
            "columns": ["Particulars", "Current Period", "Previous Period"],
            "main_rows": [
                "Authorised",
                "Issued, subscribed and fully paid-up shares",
                "Issue of equity shares pursuant to scheme of arrangement",
                "Total issued, subscribed and fully paid up share capital",
                "Total Share Capital",
            ],
            "reconciliation": {
                "label": "Reconciliation of the number of shares and amount outstanding",
                "columns": ["", "No. of shares (Current)", "Amount (Current)", "No. of shares (Previous)", "Amount (Previous)"],
                "rows": [
                    "At the beginning of the period / year",
                    "Issued during the period / year",
                    "At the end of the period / year",
                ],
            },
            "sub_sections": [
                {"id": "terms", "label": "Terms / rights attached to equity shares", "type": "text"},
                {"id": "holding", "label": "Shares held by holding/ ultimate holding company", "type": "table"},
                {"id": "major_holders", "label": "List of persons holding more than 5% equity shares", "type": "table",
                 "columns": ["Name", "No. of shares", "% of holding"]},
                {"id": "promoter_shares", "label": "Shares held by Promoters at the end of the period/year", "type": "table",
                 "columns": ["Name", "No. of shares at beginning", "Change during period", "No. of shares at end", "% of total shares", "% change during period"]},
            ],
        },
    },

    # ═══════════════════════════════════════════════════════════════════════
    # Note 13 — Other Equity
    # ═══════════════════════════════════════════════════════════════════════
    {
        "note_number": "13",
        "title": "Other equity",
        "statement": "balance_sheet",
        "note_type": "other_equity",
        "has_movement": True,
        "table_format": {
            "type": "other_equity",
            "sections": [
                {
                    "id": "retained_earnings",
                    "label": "Retained earnings",
                    "description": "Retained earnings represents accumulated profits, net of transfer, to be utilised in accordance with the requirements of the Companies Act 2013.",
                    "rows": [
                        "Opening balance",
                        "Profit for the period / year",
                        "Other Comprehensive Income",
                        "Closing balance",
                    ],
                },
                {
                    "id": "capital_reserve",
                    "label": "Capital reserve",
                    "description": "The Capital Reserve represents difference between consideration and net assets acquired under common control business combination transaction.",
                    "rows": [
                        "Opening balance",
                        "Additions pursuant to scheme of arrangement",
                        "Closing balance",
                    ],
                },
            ],
        },
    },

    # ═══════════════════════════════════════════════════════════════════════
    # Note 14 — Borrowings
    # ═══════════════════════════════════════════════════════════════════════
    {
        "note_number": "14",
        "title": "Borrowings",
        "statement": "balance_sheet",
        "note_type": "borrowings",
        "has_movement": False,
        "table_format": {
            "type": "borrowings",
            "columns": ["Particulars", "Current Period", "Previous Period"],
            "sections": [
                {"label": "Non-current borrowings", "sub_label": "Secured loans", "rows": [
                    "Term loans from banks",
                    "Current maturities disclosed under 'Current Borrowings'",
                    "Total Non-current borrowings",
                ]},
                {"label": "Current Borrowings", "rows": [
                    {"sub_label": "Secured loans", "items": [
                        "Overdraft facilities from banks",
                        "Current maturities of non-current borrowings",
                    ]},
                    {"sub_label": "Unsecured loans", "items": [
                        "Loan from related parties",
                    ]},
                    "Total current borrowings",
                ]},
            ],
            "detail_tables": [
                {
                    "id": "term_loans",
                    "label": "a) Term loans from banks",
                    "columns": ["Nature of borrowing", "Amount (Current)", "Amount (Previous)",
                                "Effective Interest rate", "Maturity", "Security details", "Repayment terms"],
                },
                {
                    "id": "related_party_loans",
                    "label": "b) Loan from related Party",
                    "columns": ["Nature of borrowing", "Amount (Current)", "Amount (Previous)",
                                "Effective Interest rate", "Maturity", "Security details", "Repayment terms"],
                },
                {
                    "id": "financing_changes",
                    "label": "c) Changes in liabilities arising from financing activities",
                    "rows": [
                        "Opening balance",
                        "Add: Cash inflows",
                        "Less: Cash outflows",
                        "Add: Interest expense on borrowings",
                        "Less: Interest paid",
                        "Other Adjustments",
                        "Add: Movement in bank overdraft facility",
                        "At the end of the period/year",
                    ],
                },
            ],
            "pledged_assets": {
                "label": "Assets pledged as security",
                "rows": [
                    "Trade Receivables",
                    "Investment property",
                    "Margin money deposit",
                    "Total assets pledged as security",
                ],
            },
        },
    },

    # ═══════════════════════════════════════════════════════════════════════
    # Note 15 — Other Financial Liabilities
    # ═══════════════════════════════════════════════════════════════════════
    {
        "note_number": "15",
        "title": "Other financial liabilities",
        "statement": "balance_sheet",
        "note_type": "other_financial_liabilities",
        "has_movement": False,
        "table_format": {
            "type": "split_current_noncurrent",
            "columns": ["Particulars", "Current Period", "Previous Period"],
            "sections": [
                {"label": "Non-current", "rows": ["Lease rent deposits"]},
                {"label": "Current", "rows": [
                    "Lease rent deposits",
                    "Liability under joint development arrangement",
                    "Capital creditors",
                ]},
            ],
        },
    },

    # ═══════════════════════════════════════════════════════════════════════
    # Note 16 — Other Liabilities
    # ═══════════════════════════════════════════════════════════════════════
    {
        "note_number": "16",
        "title": "Other liabilities",
        "statement": "balance_sheet",
        "note_type": "other_liabilities",
        "has_movement": False,
        "table_format": {
            "type": "split_current_noncurrent",
            "columns": ["Particulars", "Current Period", "Previous Period"],
            "sections": [
                {"label": "Non-current", "rows": ["Deferred lease income"]},
                {"label": "Current", "rows": [
                    "Deferred lease income",
                    "Statutory dues payable",
                ]},
            ],
        },
    },

    # ═══════════════════════════════════════════════════════════════════════
    # Note 17 — Trade Payables
    # ═══════════════════════════════════════════════════════════════════════
    {
        "note_number": "17",
        "title": "Trade payables",
        "statement": "balance_sheet",
        "note_type": "trade_payables",
        "has_movement": False,
        "table_format": {
            "type": "with_ageing",
            "columns": ["Particulars", "Current Period", "Previous Period"],
            "main_rows": [
                "Total outstanding dues of micro and small enterprises",
                {"label": "Total outstanding dues of creditors other than micro and small enterprises",
                 "sub_rows": ["- Others", "- Related parties"]},
            ],
            "msme_disclosure": {
                "label": "Disclosure required under Micro, Small and Medium Enterprises Development Act, 2006",
                "rows": [
                    "i. Principal amount remaining unpaid to any supplier as at the end of the accounting period / year",
                    "ii. Interest due thereon remaining unpaid to any supplier as at the end of the accounting period / year",
                    "iii. The amount of interest paid by the buyer in terms of section 16 of the MSMED Act",
                    "iv. The amount of interest due and payable for the period of delay in making payment",
                    "v. The amount of interest accrued and remaining unpaid at the end of each accounting period / year",
                    "vi. The amount of further interest remaining due and payable even in the succeeding years",
                ],
            },
            "ageing_schedule": {
                "label": "Trade payables ageing schedule",
                "periods": ["Unbilled", "Less than 1 year", "1-2 years", "2-3 years"],
                "categories": [
                    "Undisputed dues - MSME",
                    "Undisputed dues - Others",
                    "Disputed dues - MSME",
                    "Disputed dues - Others",
                ],
            },
        },
    },

    # ═══════════════════════════════════════════════════════════════════════
    # Note 18 — Revenue from Operations
    # ═══════════════════════════════════════════════════════════════════════
    {
        "note_number": "18",
        "title": "Revenue from operations",
        "statement": "profit_loss",
        "note_type": "revenue_operations",
        "has_movement": False,
        "table_format": {
            "type": "revenue",
            "columns": ["Particulars", "Current Period", "Previous Period"],
            "main_rows": [
                "Income from leasing",
                {"label": "Revenue from contract with customers:", "sub_rows": [
                    "Property maintenance services",
                    "Other operating revenues",
                ]},
            ],
            "sub_tables": [
                {
                    "id": "other_operating",
                    "label": "A. Other operating revenues",
                    "rows": ["Power charges income", "Water charges income"],
                },
                {
                    "id": "reconciliation",
                    "label": "Reconciliation of the amount of revenue recognised with the contracted price",
                    "rows": ["Revenue as per contracted price", "Adjustments", "Revenue from contract with customers"],
                },
                {
                    "id": "timing",
                    "label": "Timing of transfer of goods or services",
                    "rows": ["Revenue recognised over a period of time", "Revenue recognised at a point of time", "Total revenue from contracts with customers"],
                },
                {
                    "id": "contract_balances",
                    "label": "Contract Balances",
                    "rows": ["Trade receivables"],
                },
            ],
        },
    },

    # ═══════════════════════════════════════════════════════════════════════
    # Note 19 — Other Income
    # ═══════════════════════════════════════════════════════════════════════
    {
        "note_number": "19",
        "title": "Other Income",
        "statement": "profit_loss",
        "note_type": "other_income",
        "has_movement": False,
        "table_format": {
            "type": "simple",
            "columns": ["Particulars", "Current Period", "Previous Period"],
            "sections": [
                {"label": "Interest income from:", "rows": [
                    "- Bank deposits",
                    "- Security deposits",
                ]},
                {"label": None, "rows": ["Miscellaneous income"]},
            ],
        },
    },

    # ═══════════════════════════════════════════════════════════════════════
    # Note 20 — Finance Costs
    # ═══════════════════════════════════════════════════════════════════════
    {
        "note_number": "20A",
        "title": "Sub-contractor cost",
        "statement": "profit_loss",
        "note_type": "subcontractor_cost",
        "has_movement": False,
        "table_format": {
            "type": "simple",
            "columns": ["Particulars", "Current Period", "Previous Period"],
            "sections": [
                {"label": "Construction cost", "rows": [
                    "Construction cost",
                ]},
            ],
        },
    },

    {
        "note_number": "20",
        "title": "Finance costs",
        "statement": "profit_loss",
        "note_type": "finance_costs",
        "has_movement": False,
        "table_format": {
            "type": "simple",
            "columns": ["Particulars", "Current Period", "Previous Period"],
            "sections": [
                {"label": "Interest expense on:", "rows": [
                    "Borrowings",
                    "Security deposits (unwinding of discount)",
                ]},
            ],
        },
    },

    # ═══════════════════════════════════════════════════════════════════════
    # Note 21 — Depreciation Expense
    # ═══════════════════════════════════════════════════════════════════════
    {
        "note_number": "21",
        "title": "Depreciation expense",
        "statement": "profit_loss",
        "note_type": "depreciation",
        "has_movement": False,
        "table_format": {
            "type": "simple",
            "columns": ["Particulars", "Current Period", "Previous Period"],
            "rows": [
                "Depreciation of investment property",
                "*Includes initial direct costs recognised over lease term",
            ],
        },
    },

    # ═══════════════════════════════════════════════════════════════════════
    # Note 22 — Other Expenses
    # ═══════════════════════════════════════════════════════════════════════
    {
        "note_number": "22",
        "title": "Other expenses",
        "statement": "profit_loss",
        "note_type": "other_expenses",
        "has_movement": False,
        "table_format": {
            "type": "simple",
            "columns": ["Particulars", "Current Period", "Previous Period"],
            "rows": [
                "Rates and taxes",
                "Property management fees",
                "Rent",
                "Property tax",
                {"label": "Repair and maintenance", "sub_rows": ["- buildings", "- Others"]},
                "Power and fuel",
                "Travel and conveyance",
                "Communication costs",
                "CSR expense",
                "Allowance for credit loss",
                "Advertisement and business promotion",
                "Legal and professional charges",
                "Audit fees",
                "Insurance",
                "Miscellaneous expenses",
            ],
        },
        "sub_notes": [
            {
                "id": "22a",
                "label": "Auditors' Remuneration",
                "rows": ["Audit fees", "Out of pocket expenses"],
            },
        ],
    },

    # ═══════════════════════════════════════════════════════════════════════
    # Note 23 — Tax Expense
    # ═══════════════════════════════════════════════════════════════════════
    {
        "note_number": "23",
        "title": "Tax expense",
        "statement": "profit_loss",
        "note_type": "tax_expense",
        "has_movement": False,
        "table_format": {
            "type": "tax",
            "sections": [
                {
                    "id": "recognised",
                    "label": "(a) Income tax recognised in Statement of Profit and Loss",
                    "rows": [
                        {"label": "Current tax:", "sub_rows": ["Current income tax charge"]},
                        {"label": "Deferred tax:", "sub_rows": [
                            "Relating to origination and reversal of temporary differences",
                        ]},
                        {"label": "Tax expense reported in the statement of profit or loss", "is_total": True},
                    ],
                },
                {
                    "id": "reconciliation",
                    "label": "(b) Reconciliation of tax expense and accounting profit",
                    "rows": [
                        "Profit before tax",
                        "Applicable tax rate",
                        "Income tax expense calculated at applicable tax rate",
                        {"label": "Adjustments on account of:", "sub_rows": [
                            "Tax impact on account of change in income tax rate",
                            "Others",
                        ]},
                    ],
                },
            ],
        },
    },

    # ═══════════════════════════════════════════════════════════════════════
    # Note 24 — Earnings Per Share
    # ═══════════════════════════════════════════════════════════════════════
    {
        "note_number": "24",
        "title": "Earning per share",
        "statement": "profit_loss",
        "note_type": "eps",
        "has_movement": False,
        "table_format": {
            "type": "simple",
            "columns": ["Particulars", "Current Period", "Previous Period"],
            "rows": [
                "Profit for the period attributable to equity share holders of the Company",
                "Weighted average number of equity shares in calculating basic and diluted (in Numbers)",
                {"label": "Earning per equity share (nominal value of INR 10 each)", "is_heading": True},
                "Basic and diluted",
            ],
        },
    },

    # ═══════════════════════════════════════════════════════════════════════
    # Note 25 — Leases (Lessor)
    # ═══════════════════════════════════════════════════════════════════════
    {
        "note_number": "25",
        "title": "Leases",
        "statement": "both",
        "note_type": "leases",
        "has_movement": False,
        "table_format": {
            "type": "leases",
            "sections": [
                {
                    "id": "lease_income",
                    "label": "Amounts recognised in the statement of profit and loss",
                    "rows": ["Lease rent income"],
                },
                {
                    "id": "future_rentals",
                    "label": "Non-cancellable operating lease commitments",
                    "rows": [
                        "Less than 1 year",
                        "1-2 years",
                        "2-3 years",
                        "3-4 years",
                        "4-5 years",
                        "More than 5 years",
                    ],
                },
            ],
        },
    },

    # ═══════════════════════════════════════════════════════════════════════
    # Note 26 — Commitments and Contingencies
    # ═══════════════════════════════════════════════════════════════════════
    {
        "note_number": "26",
        "title": "Commitments and contingencies",
        "statement": "both",
        "note_type": "commitments_contingencies",
        "has_movement": False,
        "table_format": {
            "type": "commitments",
            "sections": [
                {
                    "id": "commitments",
                    "label": "a. Commitments",
                    "rows": [
                        "Estimated amount of contracts remaining to be executed on capital account and not provided for, net of advance",
                    ],
                },
                {
                    "id": "contingent",
                    "label": "b. Contingent liabilities",
                    "type": "text",
                },
            ],
        },
    },

    # ═══════════════════════════════════════════════════════════════════════
    # Note 28 — Related Party Disclosures
    # ═══════════════════════════════════════════════════════════════════════
    # ???????????????????????????????????????????????????????????????????????
    # Note 27 ? Unhedged Foreign Currency Exposure
    # ???????????????????????????????????????????????????????????????????????
    {
        "note_number": "27",
        "title": "Unhedged foreign currency exposure",
        "statement": "both",
        "note_type": "unhedged_forex",
        "has_movement": False,
        "default_text": (
            "There are no unhedged foreign currency exposures as at 31 December 2025 "
            "(31 March 2025 - Nil)."
        ),
        "table_format": {
            "type": "narrative",
            "sections": [
                {
                    "id": "fx_exposure",
                    "label": "Unhedged foreign currency exposure",
                    "rows": [
                        "There are no unhedged foreign currency exposures as at 31 December 2025 (31 March 2025 - Nil).",
                    ],
                },
            ],
        },
    },

    {
        "note_number": "28",
        "title": "Related party disclosures",
        "statement": "both",
        "note_type": "related_party",
        "has_movement": False,
        "table_format": {
            "type": "related_party",
            "sections": [
                {"id": "parties", "label": "Related party identification", "type": "key_value",
                 "keys": ["Holding Entity", "Entities under common control", "Key Managerial Personnel", "Relatives of KMP"]},
                {"id": "transactions", "label": "Transactions during the period",
                 "columns": ["Particulars", "Current Period", "Previous Period"]},
                {"id": "balances", "label": "Details of balances receivable from and payable to related parties",
                 "columns": ["Particulars", "Current Period", "Previous Period"]},
            ],
        },
    },

    # ═══════════════════════════════════════════════════════════════════════
    # Note 29 — Financial Instruments
    # ═══════════════════════════════════════════════════════════════════════
    {
        "note_number": "29",
        "title": "Financial instruments",
        "statement": "both",
        "note_type": "financial_instruments",
        "has_movement": False,
        "table_format": {
            "type": "financial_instruments",
            "columns": ["Particulars", "Carrying value", "Level 1", "Level 2", "Level 3"],
            "sections": [
                {"label": "Financial assets, at amortised cost", "rows": [
                    "Trade receivables", "Cash and cash equivalents", "Other financial assets",
                ]},
                {"label": "Assets for which fair value disclosed", "sub_label": "Measured at cost", "rows": [
                    "Investment properties",
                ]},
                {"label": "Financial liabilities, at amortised cost", "rows": [
                    "Borrowings", "Trade payables", "Other financial liabilities",
                ]},
            ],
        },
    },

    # ═══════════════════════════════════════════════════════════════════════
    # Note 30 — Financial Risk Management
    # ═══════════════════════════════════════════════════════════════════════
    {
        "note_number": "30",
        "title": "Financial risk management objectives and policies",
        "statement": "both",
        "note_type": "risk_management",
        "has_movement": False,
        "table_format": {
            "type": "risk_management",
            "sections": [
                {"id": "interest_rate", "label": "A. Market risk - i. Interest rate risk",
                 "rows": ["Increase in interest rate by 100 basis points", "Decrease in interest rate by 100 basis points"]},
                {"id": "credit_risk", "label": "B. Credit risk", "type": "text"},
                {"id": "liquidity", "label": "C. Liquidity risk",
                 "columns": ["Particulars", "On demand", "< 1 year", "1 to 5 years", "> 5 years", "Total"],
                 "rows": ["Borrowings", "Trade payables", "Other financial liabilities - Lease deposits", "Other financial liabilities - Others"]},
            ],
        },
    },

    # ═══════════════════════════════════════════════════════════════════════
    # Note 31 — Capital Management
    # ═══════════════════════════════════════════════════════════════════════
    {
        "note_number": "31",
        "title": "Capital management",
        "statement": "both",
        "note_type": "capital_management",
        "has_movement": False,
        "table_format": {
            "type": "simple",
            "columns": ["Particulars", "Current Period", "Previous Period"],
            "rows": [
                "Borrowings",
                "Less: Cash and bank balances",
                {"label": "Total Debt less cash and bank balances (Net Debt)", "is_total": True},
                "Trade payables",
                "Other payables",
                {"label": "Net debt", "is_total": True},
                "Total equity",
                {"label": "Total Capital", "is_total": True},
                {"label": "Total Capital plus net debt", "is_total": True},
                {"label": "Gearing ratio", "is_ratio": True},
            ],
        },
    },

    # ═══════════════════════════════════════════════════════════════════════
    # Note 33 — Financial Ratios
    # ═══════════════════════════════════════════════════════════════════════
    # ???????????????????????????????????????????????????????????????????????
    # Note 32 ? Segment Information
    # ???????????????????????????????????????????????????????????????????????
    {
        "note_number": "32",
        "title": "Segment information",
        "statement": "both",
        "note_type": "segment_information",
        "has_movement": False,
        "table_format": {
            "type": "simple",
            "sections": [
                {
                    "id": "nature_of_service",
                    "label": "(i) Revenues by nature of service",
                    "rows": [
                        "Income from leasing",
                        "Property maintenance services",
                        "Other operating revenues",
                        {"label": "Total", "is_total": True},
                    ],
                },
                {
                    "id": "geography",
                    "label": "(ii) Revenues by geographical area",
                    "rows": [
                        "India",
                        {"label": "Total", "is_total": True},
                    ],
                },
                {
                    "id": "non_current_assets",
                    "label": "(iii) Non-current assets",
                    "rows": [
                        "All the non-current assets of the Company are located in India.",
                    ],
                },
                {
                    "id": "major_customers",
                    "label": "(iv) Revenue from major customers",
                    "rows": [
                        "Major Customer - Revenue from operations",
                        "Percentage to the total revenue",
                    ],
                },
            ],
        },
    },

    {
        "note_number": "33",
        "title": "Financial ratios",
        "statement": "both",
        "note_type": "financial_ratios",
        "has_movement": False,
        "table_format": {
            "type": "ratios",
            "ratios": [
                {"id": "current_ratio", "label": "(a) Current ratio", "formula": "Current assets / Current liabilities",
                 "components": ["Current assets (A)", "Current liabilities (B)", "Current ratio (A/B)"]},
                {"id": "debt_equity", "label": "(b) Debt equity ratio", "formula": "Total debt / Shareholder's equity",
                 "components": ["Total debt (A)", "Shareholder's equity (B)", "Debt equity ratio (A)/(B)"]},
                {"id": "dscr", "label": "(c) Debt service coverage ratio",
                 "components": ["Profit after tax (A)", "Depreciation and Amortisation expense (B)",
                                "Finance costs (C)", "Earnings available for debt services (D)=(A)+(B)+(C)",
                                "Finance cost paid (E)", "Repayment of borrowings (F)",
                                "Debt service (G)=(E)+(F)", "Debt service coverage ratio (H)=(D)/(G)"]},
                {"id": "tr_turnover", "label": "(d) Trade receivables turnover ratio",
                 "components": ["Revenue from operations (A)", "Average Trade Receivables (B)",
                                "Trade receivables turnover ratio (C)=(A)/(B)"]},
                {"id": "tp_turnover", "label": "(e) Trade payables turnover ratio",
                 "components": ["Total expenses (A)", "Average Trade Payables (B)",
                                "Trade payables turnover ratio (C)=(A)/(B)"]},
                {"id": "net_capital", "label": "(f) Net capital turnover ratio",
                 "components": ["Revenue from operations (A)", "Average working Capital (B)",
                                "Net capital turnover ratio (C)=(A)/(B)"]},
                {"id": "net_profit", "label": "(g) Net profit ratio",
                 "components": ["Profit after tax (A)", "Revenue from operations (B)",
                                "Net profit [%] (C)=(A)/(B)*100"]},
                {"id": "roce", "label": "(h) Return on capital employed",
                 "components": ["Profit after tax (A)", "Add: Total tax expense (B)",
                                "Add: Finance costs (C)", "EBIT (D)=(A)+(B)+(C)",
                                "Total equity (E)", "Current and Non-current borrowings (F)",
                                "Capital Employed (G)=(E)+(F)", "ROCE [%] (H)=(D)/(G)*100"]},
                {"id": "roe", "label": "(i) Return on equity ratio",
                 "components": ["Net Profit after tax (A)", "Average shareholder's equity (B)",
                                "Return on equity [%] (C)=(A)/(B)*100"]},
            ],
        },
    },

    # ???????????????????????????????????????????????????????????????????????
    # Note 34 ? Other Statutory Information
    # ???????????????????????????????????????????????????????????????????????
    {
        "note_number": "34",
        "title": "Other statutory information",
        "statement": "both",
        "note_type": "statutory_information",
        "has_movement": False,
        "default_text": (
            "Statutory representations under the Companies Act and related laws are provided "
            "for benami proceedings, struck-off entities, charge registration, crypto/virtual "
            "currency transactions, layered funding arrangements, surrender/disclosure under "
            "the Income Tax Act, and wilful defaulter status."
        ),
        "table_format": {
            "type": "narrative",
            "sections": [
                {
                    "id": "statutory_points",
                    "label": "Other statutory information",
                    "rows": [
                        "No proceedings are initiated or pending against the Company for holding benami property.",
                        "The Company does not have any transactions with struck-off companies.",
                        "The Company does not have any charges or satisfaction pending registration with ROC beyond statutory period.",
                        "The Company has not traded or invested in crypto currency or virtual currency during the period.",
                        "No funds have been advanced or invested through intermediaries for ultimate beneficiaries.",
                        "No funds have been received from funding parties for ultimate beneficiaries.",
                        "No unrecorded transactions were surrendered or disclosed as income in tax assessments during the period.",
                        "The Company has not been declared a wilful defaulter by any lender.",
                    ],
                },
            ],
        },
    },

    # ???????????????????????????????????????????????????????????????????????
    # Note 35 ? Scheme of Arrangement
    # ???????????????????????????????????????????????????????????????????????
    {
        "note_number": "35",
        "title": "Scheme of arrangement",
        "statement": "both",
        "note_type": "scheme_of_arrangement",
        "has_movement": False,
        "default_text": (
            "Effect of change in net assets pursuant to the scheme of arrangement, including "
            "transfer (from)/to Capital reserve, as disclosed in cash flow and equity notes."
        ),
        "table_format": {
            "type": "narrative",
            "sections": [
                {
                    "id": "scheme_effect",
                    "label": "Scheme of arrangement",
                    "rows": [
                        "Effect of change in net assets pursuant to scheme of arrangement.",
                        "Transfer (from)/to Capital reserve on account of change in net assets pursuant to scheme of arrangement.",
                    ],
                },
            ],
        },
    },

    # ???????????????????????????????????????????????????????????????????????
    # Note 36 ? Standards Not Yet Effective
    # ???????????????????????????????????????????????????????????????????????
    {
        "note_number": "36",
        "title": "Standards notified but not yet effective",
        "statement": "both",
        "note_type": "standards_not_effective",
        "has_movement": False,
        "default_text": (
            "The new and amended standards issued but not yet effective are disclosed, "
            "including amendments to Ind AS 1 on classification of non-current liabilities "
            "with covenants effective from annual periods beginning on or after 1 April 2026."
        ),
        "table_format": {
            "type": "narrative",
            "sections": [
                {
                    "id": "new_standards",
                    "label": "Standards notified but not yet effective",
                    "rows": [
                        "Amendments to Ind AS 1 - Classification of Non-current Liabilities with Covenants.",
                        "Applicable for annual reporting periods beginning on or after 1 April 2026.",
                        "The amendment is not expected to have a material impact on the interim financial statements.",
                    ],
                },
            ],
        },
    },

]


# ═══════════════════════════════════════════════════════════════════════════════
# NOTE-TO-STATEMENT MAPPING — Which note appears where
# ═══════════════════════════════════════════════════════════════════════════════
# This mapping allows the system to know:
#   1. Which line item in BS/PL references which note
#   2. Which note should be auto-populated from which Tally groups
#   3. Cross-references between notes (e.g. Note 14 referenced in both
#      non-current and current borrowings)

NOTE_STATEMENT_MAP = {
    # Balance Sheet notes
    "4":  {"statement": "balance_sheet", "line_ids": ["bs_nca_ip"], "auto_populate": True},
    "5":  {"statement": "balance_sheet", "line_ids": ["bs_nca_fa_inv"], "auto_populate": True},
    "6":  {"statement": "balance_sheet", "line_ids": ["bs_nca_fa_other", "bs_ca_fa_other"], "auto_populate": True},
    "7":  {"statement": "balance_sheet", "line_ids": ["bs_nca_tax"], "auto_populate": True},
    "8":  {"statement": "balance_sheet", "line_ids": ["bs_nca_other", "bs_ca_other"], "auto_populate": True},
    "9":  {"statement": "balance_sheet", "line_ids": ["bs_ca_fa_tr"], "auto_populate": True},
    "10": {"statement": "balance_sheet", "line_ids": ["bs_ncl_dtl"], "auto_populate": True},
    "11": {"statement": "balance_sheet", "line_ids": ["bs_ca_fa_cash"], "auto_populate": True},
    "12": {"statement": "balance_sheet", "line_ids": ["bs_eq_sc"], "auto_populate": True},
    "13": {"statement": "balance_sheet", "line_ids": ["bs_eq_oe"], "auto_populate": True},
    "14": {"statement": "balance_sheet", "line_ids": ["bs_ncl_fl_borrow", "bs_cl_fl_borrow"], "auto_populate": True},
    "15": {"statement": "balance_sheet", "line_ids": ["bs_ncl_fl_other", "bs_cl_fl_other"], "auto_populate": True},
    "16": {"statement": "balance_sheet", "line_ids": ["bs_ncl_other", "bs_cl_other"], "auto_populate": True},
    "17": {"statement": "balance_sheet", "line_ids": ["bs_cl_fl_tp"], "auto_populate": True},

    # Profit & Loss notes
    "18": {"statement": "profit_loss", "line_ids": ["pl_revenue"], "auto_populate": True},
    "19": {"statement": "profit_loss", "line_ids": ["pl_other_income"], "auto_populate": True},
    "20A": {"statement": "profit_loss", "line_ids": ["pl_subcontractor"], "auto_populate": True},
    "20": {"statement": "profit_loss", "line_ids": ["pl_finance_cost"], "auto_populate": True},
    "21": {"statement": "profit_loss", "line_ids": ["pl_depreciation"], "auto_populate": True},
    "22": {"statement": "profit_loss", "line_ids": ["pl_other_exp"], "auto_populate": True},
    "23": {"statement": "profit_loss", "line_ids": ["pl_tax_hdr"], "auto_populate": True},
    "24": {"statement": "profit_loss", "line_ids": ["pl_eps_hdr"], "auto_populate": False},

    # Cross-reference / disclosure notes (not directly computed)
    "25": {"statement": "cash_flow", "line_ids": ["cf_noncash_fin"], "auto_populate": False},
    "26": {"statement": "both", "line_ids": [], "auto_populate": False},
    "27": {"statement": "both", "line_ids": [], "auto_populate": False},
    "28": {"statement": "both", "line_ids": [], "auto_populate": False},
    "29": {"statement": "both", "line_ids": [], "auto_populate": False},
    "30": {"statement": "both", "line_ids": [], "auto_populate": False},
    "31": {"statement": "both", "line_ids": [], "auto_populate": False},
    "32": {"statement": "both", "line_ids": [], "auto_populate": False},
    "33": {"statement": "both", "line_ids": [], "auto_populate": False},
    "34": {"statement": "both", "line_ids": [], "auto_populate": False},
    "35": {"statement": "cash_flow", "line_ids": ["cf_scheme_adj"], "auto_populate": False},
    "36": {"statement": "both", "line_ids": [], "auto_populate": False},
}


# ═══════════════════════════════════════════════════════════════════════════════
# CASH FLOW — Tally group to Cash Flow item mapping
# ═══════════════════════════════════════════════════════════════════════════════
# These mappings tell the cash flow engine which Tally groups contribute
# to which cash flow line items (by their id from IND_AS_CASH_FLOW_V2).

CASH_FLOW_LINE_MAPPING = {
    # Operating — Adjustments (non-cash add-backs from P&L)
    "cf_op_pbt": {"source": "computed", "description": "From P&L Profit Before Tax"},
    "cf_op_adj_dep": {"source": "pl_note", "note_refs": ["21"], "sign": 1},
    "cf_op_adj_fin": {"source": "pl_note", "note_refs": ["20"], "sign": 1},
    "cf_op_adj_int": {"source": "pl_note", "note_refs": ["19"], "sign": -1, "filter": "interest_income"},
    "cf_op_adj_ecl": {"source": "pl_note", "note_refs": ["22"], "sign": 1, "filter": "credit_loss"},

    # Operating — Working capital changes (BS movements: cr - dr)
    "cf_op_wc_tr": {"source": "bs_movement", "note_refs": ["9"], "description": "Trade receivables change"},
    "cf_op_wc_ofa": {"source": "bs_movement", "note_refs": ["6"], "filter": "current", "description": "Other financial assets change"},
    "cf_op_wc_oa": {"source": "bs_movement", "note_refs": ["8"], "filter": "current", "description": "Other assets change"},
    "cf_op_wc_tp": {"source": "bs_movement", "note_refs": ["17"], "description": "Trade payables change"},
    "cf_op_wc_ofl": {"source": "bs_movement", "note_refs": ["15"], "filter": "current", "description": "Other financial liabilities change"},
    "cf_op_wc_ol": {"source": "bs_movement", "note_refs": ["16"], "filter": "current", "description": "Other liabilities change"},

    # Operating — Tax
    "cf_op_tax": {"source": "computed", "description": "Income taxes paid net of refunds"},

    # Investing
    "cf_inv_ip": {"source": "bs_movement", "note_refs": ["4"], "filter": "gross_block", "sign": -1},
    "cf_inv_bank_dep": {"source": "bs_movement", "note_refs": ["6"], "filter": "margin_money"},
    "cf_inv_int_recv": {"source": "pl_note", "note_refs": ["19"], "filter": "interest_income", "sign": 1},

    # Financing
    "cf_fin_borrow_in": {"source": "computed", "description": "Proceeds from new borrowings"},
    "cf_fin_borrow_out": {"source": "computed", "description": "Repayment of existing borrowings"},
    "cf_fin_cost_paid": {"source": "computed", "description": "Finance costs actually paid (may differ from P&L)"},
}


# ═══════════════════════════════════════════════════════════════════════════════
# HELPER: Get all templates for a standard
# ═══════════════════════════════════════════════════════════════════════════════

def get_statement_templates(standard: str = "ind_as") -> dict:
    """Return all statement templates and notes config for the given standard.

    Returns dict with keys:
        balance_sheet, profit_loss, cash_flow, changes_in_equity, notes, note_map
    """
    return {
        "balance_sheet": IND_AS_BALANCE_SHEET_V2,
        "profit_loss": IND_AS_PROFIT_LOSS_V2,
        "cash_flow": IND_AS_CASH_FLOW_V2,
        "changes_in_equity": IND_AS_CHANGES_IN_EQUITY_V2,
        "notes": NOTES_CONFIG,
        "note_statement_map": NOTE_STATEMENT_MAP,
        "cash_flow_line_mapping": CASH_FLOW_LINE_MAPPING,
    }


def get_note_config_by_number(note_number: str) -> dict | None:
    """Look up note config by note_number."""
    for note in NOTES_CONFIG:
        if note["note_number"] == note_number:
            return note
    return None


def get_line_item_by_id(statement_type: str, item_id: str) -> tuple | None:
    """Look up a line item tuple by its id from the statement templates."""
    templates = get_statement_templates()
    items = templates.get(statement_type, [])
    for item in items:
        if item[0] == item_id:
            return item
    return None


def get_notes_for_statement(statement: str) -> list[dict]:
    """Return all notes that belong to a given statement type."""
    result = []
    for note in NOTES_CONFIG:
        if note["statement"] == statement or note["statement"] == "both":
            result.append(note)
    return result

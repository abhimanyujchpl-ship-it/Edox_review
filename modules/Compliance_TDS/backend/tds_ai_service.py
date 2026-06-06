from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any


MODEL_NAME = "tds-local-ledger-ai"
MODEL_VERSION = "1.1.0"

TDS_PAYABLE_LEDGER_CATEGORIES = {"tds_payable", "salary_payable"}
DEFAULT_TDS_KEYWORD_NATURES = ("Work Contract", "Commission", "Profession fees")

LEDGER_MAPPING_CATEGORY_LABELS: dict[str, str] = {
    "unmapped": "Unmapped",
    "other": "Other",
    "tds_payable": "TDS Payable",
    "tds_receivable": "TDS Receivable",
    "advance_tax": "Advance Tax",
    "gst_input": "GST Input",
    "gst_output": "GST Output",
    "gst_input_rcm": "GST Input-RCM",
    "gst_output_rcm": "GST Output-RCM",
    "cash_bank": "Cash & Bank",
    "debtors_goods": "Debtors-Goods",
    "debtors_services": "Debtors-Services",
    "debtors_fixed_asset": "Debtors-Fixed Asset",
    "creditors_goods": "Creditors-Goods",
    "creditors_expense": "Creditors-Expense",
    "creditors_fixed_asset": "Creditors-Fixed Asset",
    "salary_payable": "Salary Payable",
    "branch_control": "Branch Control",
    "purchase_goods": "Purchase-Goods",
    "plant_machinery": "Plant & Machinery",
    "equipment": "Equipment",
    "building": "Building",
    "furniture": "Furniture",
    "land": "Land",
    "motor_vehicle": "Motor Vehicle",
    "purchase_other_fixed_asset": "Other Fixed Asset",
    "sale_goods": "Sale-Goods",
    "scrap_sale": "Scrap Sale",
    "sale_other_fixed_asset": "Sale-Other Fixed Asset",
    "salary": "Salary",
    "expenses": "Expenses",
    "dividend": "Dividend",
    "investment": "Investment",
    "shareholders": "Shareholders",
    "salary_advance": "Salary Advance",
    "secured_loan": "Secured Loan",
    "unsecured_loan": "Unsecured Loan",
}

_CATEGORY_ALIASES: dict[str, str] = {
    "salary_expense": "salary",
    "salary_expense_ledger": "salary",
    "salary_payable_ledger": "salary_payable",
    "fixed_assets_ledger": "purchase_other_fixed_asset",
    "fixed_asset_ledger": "purchase_other_fixed_asset",
    "other_fixed_asset": "purchase_other_fixed_asset",
    "other_fixed_assets": "purchase_other_fixed_asset",
    "depreciation_ledger": "creditors_expense",
    "goods_purchase_ledger": "purchase_goods",
    "goods_purchase_ledgers": "purchase_goods",
    "goods_sales_ledger": "sale_goods",
    "goods_sales_ledgers": "sale_goods",
    "branch_control_ledger": "branch_control",
    "branch_control_ledgers": "branch_control",
    "investment_ledger": "investment",
    "investments_ledger": "investment",
    "investment_ledgers": "investment",
    "investments_ledgers": "investment",
    "shareholder_ledger": "shareholders",
    "shareholders_ledgers": "shareholders",
    "shareholders_ledger": "shareholders",
    "loan_ledger": "unsecured_loan",
    "loan_ledgers": "unsecured_loan",
    "tds_recievable": "tds_receivable",
    "cash_and_bank": "cash_bank",
    "debtor_goods": "debtors_goods",
    "debtors_good": "debtors_goods",
    "debtor_services": "debtors_services",
    "debtor_fixed_asset": "debtors_fixed_asset",
    "creditor_goods": "creditors_goods",
    "creditor_expense": "creditors_expense",
    "creditor_fixed_asset": "creditors_fixed_asset",
    "plant_and_machinery": "plant_machinery",
    "furninture": "furniture",
    "other_gst": "gst_output",
    "others": "other",
    "other_ledger": "other",
    "other_ledgers": "other",
    "expense": "expenses",
    "expenses_ledger": "expenses",
}

_TEXT_STOP_WORDS = {
    "a",
    "ac",
    "acc",
    "account",
    "accounts",
    "and",
    "co",
    "company",
    "for",
    "in",
    "ledger",
    "ledgers",
    "limited",
    "ltd",
    "of",
    "on",
    "pvt",
    "the",
    "to",
}


@dataclass(frozen=True)
class _LearnedLedgerMapping:
    ledger_name: str
    hierarchy: str
    primary_group: str
    secondary_group: str
    immediate_group: str
    branch: str
    main_keyword: str
    ledger_mapping_category: str
    mapping_update: str
    ledger_tokens: frozenset[str]
    context_tokens: frozenset[str]


@dataclass(frozen=True)
class _LearnedKeywordMapping:
    ledger_name: str
    hierarchy: str
    primary_group: str
    secondary_group: str
    immediate_group: str
    branch: str
    category: str
    ledger_mapping_category: str
    main_keyword: str
    mapping_update: str
    ledger_tokens: frozenset[str]
    context_tokens: frozenset[str]


def normalize_ledger_mapping_category(value: Any) -> str:
    normalized = re.sub(r"[\s\-]+", "_", str(value or "").strip().lower())
    canonical = _CATEGORY_ALIASES.get(normalized, normalized)
    return canonical if canonical in LEDGER_MAPPING_CATEGORY_LABELS else ""


def _clean_text(value: Any) -> str:
    text = str(value or "").strip().lower()
    text = re.sub(r"&", " and ", text)
    text = re.sub(r"[^a-z0-9]+", " ", text)
    return re.sub(r"\s+", " ", text).strip()


def _tokens(*values: Any) -> frozenset[str]:
    out: set[str] = set()
    for value in values:
        for token in _clean_text(value).split():
            if len(token) > 1 and token not in _TEXT_STOP_WORDS:
                out.add(token)
    return frozenset(out)


def _jaccard(left: frozenset[str], right: frozenset[str]) -> float:
    if not left or not right:
        return 0.0
    return len(left & right) / len(left | right)


def _contains_any(text: str, phrases: tuple[str, ...]) -> bool:
    return any(_clean_text(phrase) in text for phrase in phrases)


def _label(category: str) -> str:
    return LEDGER_MAPPING_CATEGORY_LABELS.get(category, category or "Unmapped")


def _learned_example_from_row(row: dict[str, Any]) -> _LearnedLedgerMapping | None:
    category = normalize_ledger_mapping_category(row.get("ledger_mapping_category"))
    update_mode = str(row.get("mapping_update") or "auto").strip().lower()
    if update_mode not in {"auto", "manual"}:
        update_mode = "auto"
    if not category or (category == "unmapped" and update_mode != "manual"):
        return None
    ledger_name = str(row.get("ledger_name") or "").strip()
    if not ledger_name:
        return None
    hierarchy = str(row.get("hierarchy") or "").strip()
    primary_group = str(row.get("primary_group") or "").strip()
    secondary_group = str(row.get("secondary_group") or "").strip()
    immediate_group = str(row.get("immediate_group") or "").strip()
    branch = str(row.get("branch") or "").strip()
    main_keyword = str(row.get("main_keyword") or "").strip()
    return _LearnedLedgerMapping(
        ledger_name=ledger_name,
        hierarchy=hierarchy,
        primary_group=primary_group,
        secondary_group=secondary_group,
        immediate_group=immediate_group,
        branch=branch,
        main_keyword=main_keyword,
        ledger_mapping_category=category,
        mapping_update=update_mode,
        ledger_tokens=_tokens(ledger_name),
        context_tokens=_tokens(ledger_name, hierarchy, primary_group, secondary_group, immediate_group, main_keyword),
    )


def _build_learned_examples(rows: list[dict[str, Any]]) -> list[_LearnedLedgerMapping]:
    return [example for row in rows if (example := _learned_example_from_row(row))]


def _score_learned(row: dict[str, Any], examples: list[_LearnedLedgerMapping]) -> dict[str, Any] | None:
    ledger_name = str(row.get("ledger_name") or "").strip()
    hierarchy = str(row.get("hierarchy") or "").strip()
    primary_group = str(row.get("primary_group") or "").strip()
    secondary_group = str(row.get("secondary_group") or "").strip()
    immediate_group = str(row.get("immediate_group") or "").strip()
    branch = str(row.get("branch") or "").strip()
    main_keyword = str(row.get("main_keyword") or "").strip()
    ledger_key = _clean_text(ledger_name)
    hierarchy_key = _clean_text(hierarchy)
    branch_key = _clean_text(branch)
    ledger_tokens = _tokens(ledger_name)
    context_tokens = _tokens(ledger_name, hierarchy, primary_group, secondary_group, immediate_group, main_keyword)

    best: dict[str, Any] | None = None
    for example in examples:
        example_ledger_key = _clean_text(example.ledger_name)
        example_hierarchy_key = _clean_text(example.hierarchy)
        example_branch_key = _clean_text(example.branch)
        manual_bonus = 0.06 if example.mapping_update == "manual" else 0.0
        confidence = 0.0

        if ledger_key and ledger_key == example_ledger_key:
            same_branch = not branch_key or not example_branch_key or branch_key == example_branch_key
            same_hierarchy = not hierarchy_key or not example_hierarchy_key or hierarchy_key == example_hierarchy_key
            if same_branch and same_hierarchy:
                confidence = 0.96 + manual_bonus
            else:
                confidence = 0.88 + manual_bonus
        else:
            name_similarity = _jaccard(ledger_tokens, example.ledger_tokens)
            context_similarity = _jaccard(context_tokens, example.context_tokens)
            confidence = (name_similarity * 0.62) + (context_similarity * 0.26)
            if _clean_text(primary_group) and _clean_text(primary_group) == _clean_text(example.primary_group):
                confidence += 0.05
            if _clean_text(secondary_group) and _clean_text(secondary_group) == _clean_text(example.secondary_group):
                confidence += 0.04
            if _clean_text(immediate_group) and _clean_text(immediate_group) == _clean_text(example.immediate_group):
                confidence += 0.04
            confidence += manual_bonus
            if confidence < 0.58:
                continue

        confidence = min(confidence, 0.99)
        candidate = {
            "ledger_mapping_category": example.ledger_mapping_category,
            "confidence": round(confidence, 4),
            "source": "learned_manual" if example.mapping_update == "manual" else "learned_auto",
            "reason": (
                f"Matched saved {example.mapping_update} mapping for ledger "
                f"'{example.ledger_name}' to {_label(example.ledger_mapping_category)}."
            ),
            "matched_ledger_name": example.ledger_name,
        }
        if best is None or candidate["confidence"] > best["confidence"]:
            best = candidate
    return best


def _rule_candidate(category: str, confidence: float, reason: str) -> dict[str, Any]:
    return {
        "ledger_mapping_category": category,
        "confidence": round(confidence, 4),
        "source": "rules",
        "reason": reason,
        "matched_ledger_name": "",
    }


def _score_rules(row: dict[str, Any]) -> dict[str, Any] | None:
    ledger_name = str(row.get("ledger_name") or "")
    hierarchy = str(row.get("hierarchy") or "")
    primary_group = str(row.get("primary_group") or "")
    secondary_group = str(row.get("secondary_group") or "")
    immediate_group = str(row.get("immediate_group") or "")
    category = str(row.get("category") or "")
    main_keyword = str(row.get("main_keyword") or "")
    text = _clean_text(" ".join([ledger_name, hierarchy, primary_group, secondary_group, immediate_group, category, main_keyword]))
    ledger_text = _clean_text(ledger_name)

    if "tds" in text and _contains_any(text, ("receivable", "recoverable", "refund", "deducted by customer")):
        return _rule_candidate("tds_receivable", 0.93, "Ledger text indicates TDS receivable or recoverable.")
    if _contains_any(text, ("advance tax", "self assessment tax", "income tax paid")):
        return _rule_candidate("advance_tax", 0.9, "Ledger text indicates advance/self-assessment income tax.")
    if "tds" in text and not _contains_any(text, ("receivable", "recoverable", "refund")):
        if _contains_any(text, ("payable", "deducted", "deduction", "duties", "taxes", "tax payable")):
            return _rule_candidate("tds_payable", 0.92, "Ledger text indicates TDS payable or deducted TDS.")
        return _rule_candidate("tds_payable", 0.84, "Ledger contains TDS and no receivable/recoverable signal.")

    if "gst" in text:
        if _contains_any(text, ("input rcm", "rcm input", "reverse charge input")):
            return _rule_candidate("gst_input_rcm", 0.9, "Ledger text indicates GST input under RCM.")
        if _contains_any(text, ("output rcm", "rcm output", "reverse charge output")):
            return _rule_candidate("gst_output_rcm", 0.9, "Ledger text indicates GST output under RCM.")
        if _contains_any(text, ("input", "itc", "receivable")):
            return _rule_candidate("gst_input", 0.88, "Ledger text indicates GST input credit.")
        if _contains_any(text, ("output", "payable", "sales tax")):
            return _rule_candidate("gst_output", 0.88, "Ledger text indicates GST output/payable.")

    if _contains_any(text, ("salary payable", "wages payable", "payroll payable")):
        return _rule_candidate("salary_payable", 0.88, "Ledger text indicates salary or wages payable.")
    if _contains_any(text, ("cash in hand", "cash-in-hand", "petty cash", "bank account", "bank accounts", "current account", "savings account")):
        return _rule_candidate("cash_bank", 0.88, "Ledger text indicates cash or bank account.")
    if "bank" in ledger_text and not _contains_any(ledger_text, ("bank charges", "bank interest", "bank commission")):
        return _rule_candidate("cash_bank", 0.8, "Ledger name indicates a bank ledger.")

    if _contains_any(text, ("goods debtor", "goods debtors", "debtor goods", "debtors goods", "goods customer", "goods receivable")):
        return _rule_candidate("debtors_goods", 0.84, "Ledger text indicates goods debtor.")
    if _contains_any(text, ("sundry debtor", "sundry debtors", "trade receivable", "customer receivable", "debtor", "debtors")):
        if _contains_any(text, ("asset", "fixed asset", "capital")):
            return _rule_candidate("debtors_fixed_asset", 0.76, "Ledger text indicates debtor for fixed asset sale.")
        if _contains_any(text, ("goods", "stock", "material")):
            return _rule_candidate("debtors_goods", 0.76, "Ledger text indicates goods debtor.")
        return _rule_candidate("debtors_services", 0.72, "Ledger text indicates debtor/customer receivable.")

    if _contains_any(text, ("goods creditor", "goods creditors", "creditor goods", "creditors goods", "goods supplier", "goods payable")):
        return _rule_candidate("creditors_goods", 0.84, "Ledger text indicates goods creditor.")
    if _contains_any(text, ("sundry creditor", "sundry creditors", "trade payable", "vendor payable", "creditor", "creditors", "supplier")):
        if _contains_any(text, ("asset", "fixed asset", "capital")):
            return _rule_candidate("creditors_fixed_asset", 0.76, "Ledger text indicates creditor for fixed asset purchase.")
        if _contains_any(text, ("goods", "stock", "material", "purchase")):
            return _rule_candidate("creditors_goods", 0.76, "Ledger text indicates goods creditor.")
        return _rule_candidate("creditors_expense", 0.72, "Ledger text indicates creditor/vendor payable.")

    if _contains_any(text, ("branch control", "inter branch", "interbranch", "division", "divisions")):
        return _rule_candidate("branch_control", 0.82, "Ledger text indicates branch control.")
    if _contains_any(text, ("purchase", "purchases")) and _contains_any(text, ("goods", "material", "stock")):
        return _rule_candidate("purchase_goods", 0.78, "Ledger text indicates goods purchase.")
    if _contains_any(text, ("sales", "sale")) and _contains_any(text, ("goods", "material", "stock")):
        return _rule_candidate("sale_goods", 0.78, "Ledger text indicates goods sale.")
    if _contains_any(text, ("scrap sale", "sale of scrap")):
        return _rule_candidate("scrap_sale", 0.8, "Ledger text indicates scrap sale.")

    if _contains_any(text, ("plant machinery", "plant and machinery")):
        return _rule_candidate("plant_machinery", 0.82, "Ledger text indicates plant and machinery.")
    if _contains_any(text, ("motor vehicle", "vehicle", "car")):
        return _rule_candidate("motor_vehicle", 0.8, "Ledger text indicates motor vehicle.")
    if _contains_any(text, ("building", "factory building", "office building")):
        return _rule_candidate("building", 0.78, "Ledger text indicates building.")
    if _contains_any(text, ("furniture", "fixture")):
        return _rule_candidate("furniture", 0.78, "Ledger text indicates furniture/fixtures.")
    if _contains_any(text, ("land", "freehold land", "leasehold land")):
        return _rule_candidate("land", 0.78, "Ledger text indicates land.")
    if _contains_any(text, ("computer", "equipment", "laptop", "printer")):
        return _rule_candidate("equipment", 0.74, "Ledger text indicates equipment.")
    if _contains_any(text, ("fixed asset", "capital asset")):
        return _rule_candidate("purchase_other_fixed_asset", 0.7, "Ledger text indicates fixed asset.")

    if _contains_any(text, ("salary advance", "employee advance")):
        return _rule_candidate("salary_advance", 0.8, "Ledger text indicates salary/employee advance.")
    if _contains_any(text, ("salary", "wages", "payroll")):
        return _rule_candidate("salary", 0.74, "Ledger text indicates salary/wages.")
    if _contains_any(text, ("dividend",)):
        return _rule_candidate("dividend", 0.75, "Ledger text indicates dividend.")
    if _contains_any(text, ("investment", "mutual fund", "shares investment")):
        return _rule_candidate("investment", 0.75, "Ledger text indicates investment.")
    if _contains_any(text, ("shareholder", "share capital", "equity share")):
        return _rule_candidate("shareholders", 0.73, "Ledger text indicates shareholder/share capital.")
    if _contains_any(text, ("secured loan", "bank loan", "term loan")):
        return _rule_candidate("secured_loan", 0.76, "Ledger text indicates secured loan.")
    if _contains_any(text, ("unsecured loan", "loan from director", "loan payable")):
        return _rule_candidate("unsecured_loan", 0.74, "Ledger text indicates unsecured loan.")
    if _contains_any(text, ("expense", "expenses", "charges", "professional fees", "rent", "commission")):
        return _rule_candidate("expenses", 0.66, "Ledger text indicates expense.")
    return None


def suggest_tds_ledger_mapping(row: dict[str, Any], learned_rows: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    examples = _build_learned_examples(learned_rows or [])
    learned = _score_learned(row, examples) if examples else None
    rules = _score_rules(row)
    if learned and learned.get("source") == "learned_manual" and float(learned.get("confidence") or 0) >= 0.8:
        suggestion = learned
        category = normalize_ledger_mapping_category(suggestion.get("ledger_mapping_category")) or "unmapped"
        confidence = float(suggestion.get("confidence") or 0)
    elif rules:
        suggestion = rules
        category = normalize_ledger_mapping_category(suggestion.get("ledger_mapping_category")) or "unmapped"
        confidence = float(suggestion.get("confidence") or 0)
    elif learned:
        suggestion = learned
        category = normalize_ledger_mapping_category(suggestion.get("ledger_mapping_category")) or "unmapped"
        confidence = float(suggestion.get("confidence") or 0)
    else:
        category = "other"
        confidence = 0.35
        suggestion = {
            "ledger_mapping_category": category,
            "confidence": confidence,
            "source": "fallback",
            "reason": "No saved mapping or domain rule matched confidently; defaulted to Other.",
            "matched_ledger_name": "",
        }
    suggestion["ledger_mapping_category"] = category
    suggestion["suggested_category"] = category
    suggestion["category_label"] = _label(category)
    suggestion["treat_as_tds_payable"] = category in TDS_PAYABLE_LEDGER_CATEGORIES
    suggestion["confidence"] = round(max(0.0, min(float(confidence), 1.0)), 4)
    suggestion["model"] = MODEL_NAME
    suggestion["model_version"] = MODEL_VERSION
    return suggestion


def suggest_tds_ledger_mappings(rows: list[dict[str, Any]], learned_rows: list[dict[str, Any]] | None = None) -> list[dict[str, Any]]:
    examples = learned_rows or []
    return [suggest_tds_ledger_mapping(row, examples) for row in rows]


def _normalize_keyword_value(value: Any) -> str:
    return str(value or "").strip()


def _keyword_key(value: Any) -> str:
    return _clean_text(value)


def _unique_keywords(values: list[Any] | tuple[Any, ...] | None, *, include_defaults: bool = True) -> list[str]:
    out: dict[str, str] = {}
    source_values = [*DEFAULT_TDS_KEYWORD_NATURES, *(values or [])] if include_defaults else list(values or [])
    for value in source_values:
        keyword = _normalize_keyword_value(value)
        key = _keyword_key(keyword)
        if key and key not in out:
            out[key] = keyword
    return list(out.values())


def _match_keyword_option(value: Any, options: list[str]) -> str:
    key = _keyword_key(value)
    if not key:
        return ""
    for option in options:
        if _keyword_key(option) == key:
            return option
    return ""


def _expanded_keyword_tokens(value: Any) -> frozenset[str]:
    tokens = set(_tokens(value))
    for token in list(tokens):
        if len(token) > 3 and token.endswith("s"):
            tokens.add(token[:-1])
        if len(token) > 5 and token.endswith("al"):
            tokens.add(token[:-2])
        if len(token) > 6 and token.endswith("or"):
            tokens.add(token[:-2])
    return frozenset(tokens)


def _preferred_keyword_option(options: list[str], aliases: tuple[str, ...]) -> str:
    alias_keys = {_keyword_key(alias) for alias in aliases if _keyword_key(alias)}
    for option in options:
        option_key = _keyword_key(option)
        if option_key in alias_keys:
            return option
    for option in options:
        option_tokens = _tokens(option)
        if any(_tokens(alias) and _tokens(alias).issubset(option_tokens) for alias in aliases):
            return option
    return ""


def _keyword_candidate(keyword: str, confidence: float, source: str, reason: str, matched_keyword: str = "") -> dict[str, Any]:
    return {
        "main_keyword": keyword,
        "suggested_keyword": keyword,
        "keyword_label": keyword,
        "confidence": round(confidence, 4),
        "source": source,
        "reason": reason,
        "matched_keyword": matched_keyword,
        "matched_ledger_name": "",
    }


def _learned_keyword_example_from_row(row: dict[str, Any], options: list[str]) -> _LearnedKeywordMapping | None:
    raw_keyword = _normalize_keyword_value(row.get("main_keyword") or row.get("nature_of_transaction") or row.get("nature"))
    matched_keyword = _match_keyword_option(raw_keyword, options)
    keyword = matched_keyword or ("" if options else raw_keyword)
    if not keyword:
        return None
    ledger_name = _normalize_keyword_value(row.get("ledger_name"))
    if not ledger_name:
        return None
    update_mode = str(row.get("mapping_update") or "auto").strip().lower()
    if update_mode not in {"auto", "manual"}:
        update_mode = "auto"
    hierarchy = _normalize_keyword_value(row.get("hierarchy"))
    primary_group = _normalize_keyword_value(row.get("primary_group"))
    secondary_group = _normalize_keyword_value(row.get("secondary_group"))
    immediate_group = _normalize_keyword_value(row.get("immediate_group"))
    branch = _normalize_keyword_value(row.get("branch"))
    category = _normalize_keyword_value(row.get("category"))
    ledger_mapping_category = normalize_ledger_mapping_category(row.get("ledger_mapping_category"))
    return _LearnedKeywordMapping(
        ledger_name=ledger_name,
        hierarchy=hierarchy,
        primary_group=primary_group,
        secondary_group=secondary_group,
        immediate_group=immediate_group,
        branch=branch,
        category=category,
        ledger_mapping_category=ledger_mapping_category,
        main_keyword=keyword,
        mapping_update=update_mode,
        ledger_tokens=_tokens(ledger_name),
        context_tokens=_tokens(
            ledger_name,
            hierarchy,
            primary_group,
            secondary_group,
            immediate_group,
            category,
            _label(ledger_mapping_category),
        ),
    )


def _build_learned_keyword_examples(rows: list[dict[str, Any]], options: list[str]) -> list[_LearnedKeywordMapping]:
    return [example for row in rows if (example := _learned_keyword_example_from_row(row, options))]


def _score_learned_keyword(row: dict[str, Any], examples: list[_LearnedKeywordMapping]) -> dict[str, Any] | None:
    ledger_name = _normalize_keyword_value(row.get("ledger_name"))
    hierarchy = _normalize_keyword_value(row.get("hierarchy"))
    primary_group = _normalize_keyword_value(row.get("primary_group"))
    secondary_group = _normalize_keyword_value(row.get("secondary_group"))
    immediate_group = _normalize_keyword_value(row.get("immediate_group"))
    branch = _normalize_keyword_value(row.get("branch"))
    category = _normalize_keyword_value(row.get("category"))
    ledger_mapping_category = normalize_ledger_mapping_category(row.get("ledger_mapping_category"))
    ledger_key = _clean_text(ledger_name)
    hierarchy_key = _clean_text(hierarchy)
    branch_key = _clean_text(branch)
    ledger_tokens = _tokens(ledger_name)
    context_tokens = _tokens(
        ledger_name,
        hierarchy,
        primary_group,
        secondary_group,
        immediate_group,
        category,
        _label(ledger_mapping_category),
    )

    best: dict[str, Any] | None = None
    for example in examples:
        example_ledger_key = _clean_text(example.ledger_name)
        example_hierarchy_key = _clean_text(example.hierarchy)
        example_branch_key = _clean_text(example.branch)
        manual_bonus = 0.06 if example.mapping_update == "manual" else 0.0
        confidence = 0.0

        if ledger_key and ledger_key == example_ledger_key:
            same_branch = not branch_key or not example_branch_key or branch_key == example_branch_key
            same_hierarchy = not hierarchy_key or not example_hierarchy_key or hierarchy_key == example_hierarchy_key
            confidence = (0.95 if same_branch and same_hierarchy else 0.87) + manual_bonus
        else:
            name_similarity = _jaccard(ledger_tokens, example.ledger_tokens)
            context_similarity = _jaccard(context_tokens, example.context_tokens)
            confidence = (name_similarity * 0.58) + (context_similarity * 0.30)
            if _clean_text(primary_group) and _clean_text(primary_group) == _clean_text(example.primary_group):
                confidence += 0.05
            if _clean_text(secondary_group) and _clean_text(secondary_group) == _clean_text(example.secondary_group):
                confidence += 0.04
            if _clean_text(immediate_group) and _clean_text(immediate_group) == _clean_text(example.immediate_group):
                confidence += 0.04
            confidence += manual_bonus
            if confidence < 0.60:
                continue

        confidence = min(confidence, 0.99)
        candidate = _keyword_candidate(
            example.main_keyword,
            confidence,
            "learned_manual" if example.mapping_update == "manual" else "learned_auto",
            f"Matched saved {example.mapping_update} keyword mapping for ledger '{example.ledger_name}'.",
        )
        candidate["matched_ledger_name"] = example.ledger_name
        if best is None or candidate["confidence"] > best["confidence"]:
            best = candidate
    return best


def _keyword_list_from_master_row(row: dict[str, Any]) -> list[str]:
    raw = row.get("keywords") or row.get("keyword") or row.get("ledger_keywords") or row.get("ledger_keyword") or []
    values: list[Any]
    if isinstance(raw, str):
        values = re.split(r"[,;\n]+", raw)
    elif isinstance(raw, (list, tuple, set)):
        values = list(raw)
    else:
        values = []
    return [_normalize_keyword_value(value) for value in values if _normalize_keyword_value(value)]


def _nature_from_keyword_row(row: dict[str, Any]) -> str:
    return _normalize_keyword_value(
        row.get("nature_of_transaction")
        or row.get("natureOfTransaction")
        or row.get("transaction_nature")
        or row.get("nature")
        or row.get("main_keyword")
    )


def _keyword_context_text(row: dict[str, Any]) -> str:
    ledger_mapping_category = normalize_ledger_mapping_category(row.get("ledger_mapping_category"))
    parts = [
        row.get("ledger_name"),
        row.get("hierarchy"),
        row.get("primary_group"),
        row.get("secondary_group"),
        row.get("immediate_group"),
        row.get("category"),
        row.get("branch"),
        _label(ledger_mapping_category) if ledger_mapping_category else "",
    ]
    return _clean_text(" ".join(str(part or "") for part in parts))


def _score_keyword_master(row: dict[str, Any], keyword_rows: list[dict[str, Any]], options: list[str]) -> dict[str, Any] | None:
    text = _keyword_context_text(row)
    if not text:
        return None
    best: dict[str, Any] | None = None
    for keyword_row in keyword_rows:
        raw_nature = _nature_from_keyword_row(keyword_row)
        matched_nature = _match_keyword_option(raw_nature, options)
        nature = matched_nature or ("" if options else raw_nature)
        if not nature:
            continue
        nature_key = _keyword_key(nature)
        phrases = _keyword_list_from_master_row(keyword_row)
        for phrase in phrases:
            phrase_key = _keyword_key(phrase)
            if not phrase_key:
                continue
            if phrase_key in text:
                confidence = min(0.94, 0.78 + min(len(phrase_key), 30) / 180)
                candidate = _keyword_candidate(
                    nature,
                    confidence,
                    "keyword_master",
                    f"Matched keyword '{phrase}' from Keyword Mapping master.",
                    phrase,
                )
                if best is None or candidate["confidence"] > best["confidence"]:
                    best = candidate
        if nature_key and nature_key in text:
            candidate = _keyword_candidate(
                nature,
                0.76,
                "applicability_nature",
                f"Ledger text directly matched configured nature '{nature}'.",
                nature,
            )
            if best is None or candidate["confidence"] > best["confidence"]:
                best = candidate
    return best


def _score_keyword_options(row: dict[str, Any], options: list[str]) -> dict[str, Any] | None:
    text = _keyword_context_text(row)
    if not text:
        return None
    best: dict[str, Any] | None = None
    text_tokens = _expanded_keyword_tokens(text)
    for option in options:
        option_key = _keyword_key(option)
        if not option_key:
            continue
        if option_key in text:
            candidate = _keyword_candidate(
                option,
                0.74,
                "applicability_nature",
                f"Ledger text directly matched configured nature '{option}'.",
                option,
            )
            if best is None or candidate["confidence"] > best["confidence"]:
                best = candidate
            continue
        option_tokens = _expanded_keyword_tokens(option)
        if not option_tokens:
            continue
        matched_tokens = option_tokens & text_tokens
        token_match = option_tokens.issubset(text_tokens)
        if len(option_tokens) == 1:
            token_match = bool(matched_tokens)
        if token_match:
            confidence = 0.70 if len(option_tokens) == 1 else 0.72
            candidate = _keyword_candidate(
                option,
                confidence,
                "applicability_nature",
                f"Ledger text matched configured dropdown keyword '{option}'.",
                option,
            )
            if best is None or candidate["confidence"] > best["confidence"]:
                best = candidate
    return best


def _score_keyword_rules(row: dict[str, Any], options: list[str]) -> dict[str, Any] | None:
    return _score_keyword_options(row, options)


def suggest_tds_keyword_mapping(
    row: dict[str, Any],
    learned_rows: list[dict[str, Any]] | None = None,
    keyword_rows: list[dict[str, Any]] | None = None,
    allowed_keywords: list[str] | tuple[str, ...] | None = None,
    include_default_keywords: bool = True,
) -> dict[str, Any]:
    options = _unique_keywords(list(allowed_keywords or []), include_defaults=include_default_keywords)
    examples = _build_learned_keyword_examples(learned_rows or [], options)
    keyword_master = _score_keyword_master(row, keyword_rows or [], options)
    rules = _score_keyword_rules(row, options)

    if keyword_master:
        suggestion = keyword_master
    elif rules:
        suggestion = rules
    else:
        suggestion = _keyword_candidate(
            "",
            0.0,
            "fallback",
            "No saved keyword mapping, keyword master rule, or applicability nature matched confidently.",
        )

    keyword = _normalize_keyword_value(suggestion.get("main_keyword"))
    suggestion["main_keyword"] = keyword
    suggestion["suggested_keyword"] = keyword
    suggestion["keyword_label"] = keyword
    suggestion["confidence"] = round(max(0.0, min(float(suggestion.get("confidence") or 0), 1.0)), 4)
    suggestion["model"] = MODEL_NAME
    suggestion["model_version"] = MODEL_VERSION
    return suggestion


def suggest_tds_keyword_mappings(
    rows: list[dict[str, Any]],
    learned_rows: list[dict[str, Any]] | None = None,
    keyword_rows: list[dict[str, Any]] | None = None,
    allowed_keywords: list[str] | tuple[str, ...] | None = None,
    include_default_keywords: bool = True,
) -> list[dict[str, Any]]:
    examples = learned_rows or []
    masters = keyword_rows or []
    options = list(allowed_keywords or [])
    return [suggest_tds_keyword_mapping(row, examples, masters, options, include_default_keywords) for row in rows]

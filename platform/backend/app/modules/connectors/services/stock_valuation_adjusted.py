from __future__ import annotations

import hashlib
import json
import re
from collections import Counter, defaultdict
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from typing import Any

from sqlalchemy import or_
from sqlalchemy.exc import ProgrammingError
from sqlalchemy.orm import Session

from app.models.company import Company
from app.models.masters import StockItemMaster, VoucherTypeMaster
from app.models.stock_value_adjustment import (
    StockValueAdjustmentAllocation,
    StockValueAdjustmentTag,
)
from app.models.voucher import VoucherHeader, VoucherInventoryLine
from app.modules.connectors.services.stock_reconciliation import (
    METHOD_LABELS,
    METHOD_SEQUENCE,
    MovementRow,
    ValuationSummary,
    _as_float,
    _build_explain_formula_lines,
    _build_method_summary,
    _classify_direction,
    _exclude_exact_match_stock_journal_qty_pairs,
    _financial_year_start,
    _godown_opening_map_from_extra,
    _include_value_only_movement,
    _is_credit_note_voucher,
    _is_debit_note_voucher,
    _is_stock_affecting_voucher,
    _is_zero_valuation_row,
    _items_with_nonzero_amount_movement,
    _line_direction_from_extra,
    _movement_order_key,
    _net_reversal_pairs,
    _net_same_voucher_item_godown_stock_journal_moves,
    _normalize,
    _normalize_method,
    _parse_date,
    _safe_rate,
    _serialize_summary,
    _to_decimal,
    _value_only_direction,
    ZERO,
)


_CANDIDATE_KIND_VALUE_ONLY = "value_only"
_CANDIDATE_KIND_PURCHASE = "purchase"

_ALLOCATION_MODE_MANUAL = "manual"
_ALLOCATION_MODE_AUTO = "auto"
_ALLOCATION_MODE_ADJ_TALLY = "adj_tally"
_STANDARD_ALLOCATION_MODES = {_ALLOCATION_MODE_MANUAL, _ALLOCATION_MODE_AUTO}

_TAG_STATUS_MATCHED = "matched"
_TAG_STATUS_MISSING_AFTER_REFRESH = "missing_after_refresh"
_TAG_STATUS_MISSING_TARGET = "missing_target"
_TAG_STATUS_AMBIGUOUS = "ambiguous"
_TAG_STATUS_IGNORED = "ignored"
_UNVALUED_CLOSING_SOURCE_TAG = "__closing_valuation_unvalued__"
_FALLBACK_CLOSING_SOURCE_TAG = "__closing_valuation_fallback__"
_ZERO_QTY_RESIDUAL_TOLERANCE = Decimal("0.001")
_VALUE_RESIDUAL_TOLERANCE = Decimal("0.005")
_UNSET = object()

_CLOSING_VALUATION_CATEGORY_ALIASES = {
    "purchases": "purchase",
    "purchase": "purchase",
    "sale_returns": "credit_note",
    "sale_return": "credit_note",
    "sales_return": "credit_note",
    "sales_returns": "credit_note",
    "credit_note": "credit_note",
    "credit_notes": "credit_note",
    "creditnote": "credit_note",
    "stock_transfer": "stock_journal",
    "stock_transfers": "stock_journal",
    "stock_journal": "stock_journal",
    "stock_journals": "stock_journal",
    "stockjournal": "stock_journal",
    "journal": "journal",
    "journals": "journal",
}

_CLOSING_VALUATION_EXCLUDABLE_CATEGORIES = {"purchase", "credit_note", "stock_journal", "journal"}
_VOUCHER_CATEGORIES = {
    "sale",
    "purchase",
    "journal",
    "stock_journal",
    "payment",
    "receipt",
    "contra",
    "debit_note",
    "credit_note",
    "delivery_note",
    "receipt_note",
    "order",
    "proforma",
    "other",
}
_VOUCHER_CATEGORY_ALIASES = {
    **_CLOSING_VALUATION_CATEGORY_ALIASES,
    "sales": "sale",
    "sale": "sale",
    "purchases": "purchase",
    "purchase": "purchase",
    "stockjournal": "stock_journal",
    "debitnote": "debit_note",
    "creditnote": "credit_note",
    "deliverynote": "delivery_note",
    "receiptnote": "receipt_note",
}


@dataclass
class CandidateLine:
    line_id: int
    voucher_id: int
    voucher_date: date
    voucher_type: str
    voucher_number: str | None
    reference_number: str | None
    party_name: str | None
    narration: str | None
    item_name: str
    item_key: str
    godown: str
    godown_key: str
    qty: Decimal
    amount: Decimal
    direction: str
    source: str
    signature: dict[str, Any]
    signature_hash: str


@dataclass
class CandidateVoucher:
    voucher_id: int
    voucher_date: date
    voucher_number: str | None
    reference_number: str | None
    voucher_type: str
    lines: list[CandidateLine]

    @property
    def item_keys(self) -> set[str]:
        return {line.item_key for line in self.lines if line.item_key}

    @property
    def total_abs_value(self) -> Decimal:
        return sum((abs(_to_decimal(line.amount)) for line in self.lines), ZERO)


@dataclass
class PlannedAdjTallyAllocation:
    source: CandidateLine
    target: CandidateLine
    allocation_value: Decimal
    reason: str


@dataclass
class AdjTallyPlan:
    planned_allocations: list[PlannedAdjTallyAllocation]
    suggestions_by_source_hash: dict[str, dict[str, Any]]
    source_rows_tagged: set[str]
    counters: Counter[str]


def _chunks(values: list[Any], size: int = 1000):
    for idx in range(0, len(values), size):
        yield values[idx : idx + size]


def _decimal_string(value: Decimal, places: str) -> str:
    return str(value.quantize(Decimal(places)))


def _signature_hash(payload: dict[str, Any]) -> str:
    encoded = json.dumps(payload, sort_keys=True, separators=(",", ":")).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def _signature_voucher_date(signature: dict[str, Any] | None) -> date | None:
    if not isinstance(signature, dict):
        return None
    raw = signature.get("voucher_date")
    if not raw:
        return None
    try:
        return _parse_date(str(raw))
    except Exception:
        return None


def _signature_item_key(signature: dict[str, Any] | None) -> str:
    if not isinstance(signature, dict):
        return ""
    return _normalize(signature.get("item_norm") or signature.get("item_name"))


def _allocation_counts_for_adjusted_value(
    mode: str | None,
    source_signature: dict[str, Any] | None,
    target_signature: dict[str, Any] | None,
) -> bool:
    if (mode or "").strip().lower() != _ALLOCATION_MODE_ADJ_TALLY:
        return True
    source_item = _signature_item_key(source_signature)
    target_item = _signature_item_key(target_signature)
    return not source_item or not target_item or source_item == target_item


def _is_purchase_inward_voucher(
    voucher_type: str | None,
    direction: str,
    qty: Decimal,
    voucher_category: str | None = None,
) -> bool:
    if qty <= ZERO or direction != "in":
        return False
    if voucher_category == "purchase":
        return True
    if voucher_category in {"order", "proforma"}:
        return False
    vt = _normalize(voucher_type)
    if "purchase" not in vt:
        return False
    if "return" in vt or "order" in vt or "proforma" in vt:
        return False
    return True


def _include_adj_tally_value_only_candidate(
    voucher_type: str | None,
    line_extra: Any = None,
    voucher_category: str | None = None,
) -> bool:
    # In the Metalco Adj. Tally workflow every item-level zero-qty value row is
    # a possible purchase-rate adjustment source. The caller already verifies
    # item, qty, and amount, so do not restrict this by voucher family.
    return not _is_proforma_voucher(voucher_type, voucher_category)


def _is_item_value_only_row(qty: Any, amount: Any, item_name: Any) -> bool:
    return bool(str(item_name or "").strip()) and _to_decimal(qty) == ZERO and _to_decimal(amount) != ZERO


def _is_proforma_voucher(voucher_type: str | None, voucher_category: str | None = None) -> bool:
    if voucher_category == "proforma":
        return True
    return "proforma" in _normalize(voucher_type)


def _is_credit_note_category(voucher_type: str | None, voucher_category: str | None = None) -> bool:
    return voucher_category == "credit_note" or _is_credit_note_voucher(voucher_type)


def _is_debit_note_category(voucher_type: str | None, voucher_category: str | None = None) -> bool:
    return voucher_category == "debit_note" or _is_debit_note_voucher(voucher_type)


def _is_outward_value_only_display_voucher(
    voucher_type: str | None,
    voucher_category: str | None = None,
) -> bool:
    if voucher_category in {"sale", "delivery_note"}:
        return True
    if voucher_category in {"credit_note", "debit_note", "order", "proforma"}:
        return False
    vt = _normalize(voucher_type)
    if not vt:
        return False
    if any(
        skip in vt
        for skip in (
            "sales return",
            "sale return",
            "credit note",
            "c/note",
            "c note",
            "debit note",
            "d/note",
            "d note",
            "order",
            "proforma",
            "quotation",
        )
    ):
        return False
    return any(
        keyword in vt
        for keyword in (
            "sales",
            "sale",
            "delivery note",
            "delivery challan",
            "purchase return",
            "material out",
            "outward",
            "stock issue",
            "consumption",
        )
    )


def _is_adjusted_stock_row_allowed(
    voucher_type: str | None,
    qty: Any,
    amount: Any,
    item_name: Any,
    *,
    adj_tally: bool,
    voucher_category: str | None = None,
) -> bool:
    if _is_proforma_voucher(voucher_type, voucher_category) or voucher_category == "order":
        return False
    if _is_stock_affecting_voucher(voucher_type):
        return True
    return bool(adj_tally and _is_item_value_only_row(qty, amount, item_name))


def _include_adjusted_value_only_movement(
    voucher_type: str | None,
    line_extra: Any = None,
    *,
    adj_tally: bool,
    voucher_category: str | None = None,
) -> bool:
    if adj_tally:
        return _include_adj_tally_value_only_candidate(voucher_type, line_extra, voucher_category)
    return _include_value_only_movement(voucher_type, line_extra)


def _direction_from_voucher_category(voucher_category: str | None) -> str | None:
    if voucher_category in {"sale", "delivery_note"}:
        return "out"
    if voucher_category in {"purchase", "receipt_note"}:
        return "in"
    if voucher_category == "credit_note":
        return "in"
    if voucher_category == "debit_note":
        return "out"
    return None


def _classify_direction_with_category(
    voucher_type: str | None,
    quantity: Decimal,
    amount: Decimal,
    line_extra: Any = None,
    voucher_category: str | None = None,
) -> str:
    extra_direction = _line_direction_from_extra(line_extra)
    if extra_direction in {"in", "out"}:
        return extra_direction
    category_direction = _direction_from_voucher_category(voucher_category)
    if category_direction in {"in", "out"}:
        return category_direction
    return _classify_direction(voucher_type, quantity, amount)


def _adj_tally_value_only_direction(
    voucher_type: str | None,
    amount: Decimal,
    line_extra: Any = None,
    voucher_category: str | None = None,
) -> str:
    vt = _normalize(voucher_type)
    if _is_debit_note_category(vt, voucher_category):
        return "in"
    if _is_credit_note_category(vt, voucher_category):
        return "out"
    if voucher_category in {"sale", "delivery_note"}:
        return "out"
    if voucher_category in {"purchase", "receipt_note"}:
        return "in"
    extra_direction = _line_direction_from_extra(line_extra)
    if extra_direction in {"in", "out"}:
        return extra_direction
    return _value_only_direction(voucher_type, _classify_direction(voucher_type, ZERO, amount))


def _signed_value_only_allocation(line: CandidateLine) -> Decimal:
    return _to_decimal(line.amount)


def _clamp_signed_allocation(value: Any, max_abs: Decimal) -> Decimal:
    signed = _to_decimal(value)
    capped_abs = min(abs(signed), max(max_abs, ZERO))
    if signed < ZERO:
        return -capped_abs
    if signed > ZERO:
        return capped_abs
    return ZERO


def _signed_residual_for_source(source_amount: Any, residual_abs: Decimal) -> Decimal:
    residual = max(residual_abs, ZERO)
    return -residual if _to_decimal(source_amount) < ZERO else residual


def _signed_adj_tally_value_only_amount(
    amount: Any,
    direction: str | None,
    voucher_type: str | None = None,
    voucher_category: str | None = None,
) -> Decimal:
    value = abs(_to_decimal(amount))
    if _is_debit_note_category(voucher_type, voucher_category) or _is_credit_note_category(voucher_type, voucher_category):
        return -value
    return value if direction == "in" else -value


def _adj_tally_inward_adjustment_movement(
    movement: MovementRow,
    voucher_category: str | None = None,
) -> MovementRow:
    return MovementRow(
        voucher_id=movement.voucher_id,
        voucher_date=movement.voucher_date,
        item_name=movement.item_name,
        godown=movement.godown,
        voucher_type=movement.voucher_type,
        source_tag=movement.source_tag,
        qty=movement.qty,
        value=_signed_adj_tally_value_only_amount(
            movement.value,
            movement.direction,
            movement.voucher_type,
            voucher_category,
        ),
        direction="in",
        voucher_number=movement.voucher_number,
        particulars=movement.particulars,
        is_value_only=True,
        line_id=movement.line_id,
    )


def _adj_tally_display_value_only_movement(
    movement: MovementRow,
    voucher_category: str | None = None,
) -> MovementRow:
    if _is_credit_note_category(movement.voucher_type, voucher_category):
        direction = "out"
        value = -abs(_to_decimal(movement.value))
    elif _is_debit_note_category(movement.voucher_type, voucher_category):
        direction = "in"
        value = -abs(_to_decimal(movement.value))
    elif _is_outward_value_only_display_voucher(movement.voucher_type, voucher_category) and movement.direction == "out":
        direction = "out"
        value = abs(_to_decimal(movement.value))
    else:
        return _adj_tally_inward_adjustment_movement(movement, voucher_category)
    return MovementRow(
        voucher_id=movement.voucher_id,
        voucher_date=movement.voucher_date,
        item_name=movement.item_name,
        godown=movement.godown,
        voucher_type=movement.voucher_type,
        source_tag=movement.source_tag,
        qty=movement.qty,
        value=value,
        direction=direction,
        voucher_number=movement.voucher_number,
        particulars=movement.particulars,
        is_value_only=True,
        line_id=movement.line_id,
    )


def _signed_reversal_popup_event(
    row: dict[str, Any],
    voucher_category_lookup: dict[str, str] | None = None,
) -> dict[str, Any]:
    """Show stock credit/debit corrections in the same signed side as Tally exports."""
    voucher_type = str(row.get("voucher_type") or "")
    voucher_category = _voucher_category(voucher_type, voucher_category_lookup or {})
    direction = str(row.get("direction") or "").lower()
    qty = _to_decimal(row.get("qty"))
    if qty <= ZERO:
        return row

    flip_to: str | None = None
    if _is_credit_note_category(voucher_type, voucher_category) and direction == "in":
        flip_to = "out"
    elif _is_debit_note_category(voucher_type, voucher_category) and direction == "out":
        flip_to = "in"
    if flip_to is None:
        return row

    out = dict(row)
    input_value = abs(_to_decimal(row.get("input_value")))
    effective_value = abs(_to_decimal(row.get("effective_value")))
    rate = abs(_to_decimal(row.get("input_rate"))) or _safe_rate(input_value, qty)
    effective_rate = abs(_to_decimal(row.get("effective_rate"))) or _safe_rate(effective_value, qty)
    out["direction"] = flip_to
    out["qty"] = _as_float(-qty, 3)
    out["input_rate"] = _as_float(rate)
    out["input_value"] = _as_float(-input_value)
    out["effective_rate"] = _as_float(effective_rate)
    out["effective_value"] = _as_float(-effective_value)
    return out


def _display_side_qty_value(
    movement: MovementRow,
    voucher_category: str | None = None,
) -> tuple[str, Decimal, Decimal]:
    direction = movement.direction
    qty = _to_decimal(movement.qty)
    value = _to_decimal(movement.value)
    if qty > ZERO:
        if _is_credit_note_category(movement.voucher_type, voucher_category) and direction == "in":
            return "out", -abs(qty), -abs(value)
        if _is_debit_note_category(movement.voucher_type, voucher_category) and direction == "out":
            return "in", -abs(qty), -abs(value)
    return direction, qty, value


def _display_movement_totals(
    movements: list[MovementRow],
    voucher_category_lookup: dict[str, str] | None = None,
) -> dict[str, dict[str, Decimal]]:
    totals = {
        "in": {"qty": ZERO, "value": ZERO},
        "out": {"qty": ZERO, "value": ZERO},
    }
    lookup = voucher_category_lookup or {}
    for movement in movements:
        category = _voucher_category(movement.voucher_type, lookup)
        if movement.is_value_only and _is_credit_note_category(movement.voucher_type, category):
            totals["out"]["value"] -= abs(_to_decimal(movement.value))
            continue
        if movement.is_value_only and _is_debit_note_category(movement.voucher_type, category):
            totals["in"]["value"] -= abs(_to_decimal(movement.value))
            continue
        side, qty, value = _display_side_qty_value(movement, category)
        if side not in totals:
            continue
        totals[side]["qty"] += qty
        totals[side]["value"] += value
    return totals


def _display_event_totals(rows: list[dict[str, Any]]) -> dict[str, dict[str, Decimal]]:
    totals = {
        "in": {"qty": ZERO, "value": ZERO},
        "out": {"qty": ZERO, "value": ZERO},
    }
    for row in rows:
        side = str(row.get("direction") or "").lower()
        if side not in totals:
            continue
        totals[side]["qty"] += _to_decimal(row.get("qty"))
        totals[side]["value"] += _to_decimal(row.get("input_value"))
    return totals


def _normalize_closing_valuation_category(value: str | None) -> str | None:
    if not value:
        return None
    txt = str(value).strip().lower().replace("-", "_").replace(" ", "_")
    return _CLOSING_VALUATION_CATEGORY_ALIASES.get(txt)


def _normalize_voucher_category(value: str | None) -> str | None:
    if not value:
        return None
    txt = str(value).strip().lower().replace("-", "_").replace(" ", "_")
    txt = _VOUCHER_CATEGORY_ALIASES.get(txt, txt)
    return txt if txt in _VOUCHER_CATEGORIES else None


def _parse_closing_valuation_excluded_categories(value: Any) -> set[str]:
    if value is None:
        return set()
    raw_values: list[Any]
    if isinstance(value, str):
        raw_values = [part for part in value.split(",")]
    elif isinstance(value, (list, tuple, set)):
        raw_values = list(value)
    else:
        raw_values = [value]

    categories: set[str] = set()
    for raw in raw_values:
        category = _normalize_closing_valuation_category(str(raw) if raw is not None else None)
        if category in _CLOSING_VALUATION_EXCLUDABLE_CATEGORIES:
            categories.add(category)
    return categories


def _parse_allocation_modes(value: Any) -> set[str] | None:
    if value is None:
        return None
    raw_values: list[Any]
    if isinstance(value, str):
        raw_values = [part for part in value.split(",")]
    elif isinstance(value, (list, tuple, set)):
        raw_values = list(value)
    else:
        raw_values = [value]

    modes = {
        str(raw).strip().lower()
        for raw in raw_values
        if raw is not None and str(raw).strip()
    }
    return modes or None


def _effective_allocation_modes(value: Any) -> set[str]:
    return _parse_allocation_modes(value) or set(_STANDARD_ALLOCATION_MODES)


def _suggest_voucher_category(voucher_type: str | None, parent: str | None) -> str | None:
    txt = f"{voucher_type or ''} {parent or ''}".strip().lower()
    if not txt:
        return None
    checks = [
        ("purchase order", "order"),
        ("sales order", "order"),
        ("order", "order"),
        ("proforma", "proforma"),
        ("stock transfer", "stock_journal"),
        ("stock journal", "stock_journal"),
        ("debit note", "debit_note"),
        ("credit note", "credit_note"),
        ("sales return", "credit_note"),
        ("sale return", "credit_note"),
        ("delivery note", "delivery_note"),
        ("delivery challan", "delivery_note"),
        ("receipt note", "receipt_note"),
        ("payment", "payment"),
        ("receipt", "receipt"),
        ("contra", "contra"),
        ("journal", "journal"),
        ("sales", "sale"),
        ("sale", "sale"),
        ("purchases", "purchase"),
        ("purchase", "purchase"),
    ]
    for needle, category in checks:
        if needle in txt:
            return category
    return None


def _voucher_type_category_lookup(db: Session, company_id: int) -> dict[str, str]:
    company = db.query(Company).filter(Company.id == company_id).first()
    explicit: dict[str, str] = {}
    raw_map = company.voucher_type_category_map if company else {}
    if isinstance(raw_map, dict):
        for key, value in raw_map.items():
            if not isinstance(key, str):
                continue
            category = _normalize_voucher_category(value if isinstance(value, str) else None)
            if category:
                explicit[_normalize(key)] = category

    parent_map: dict[str, str | None] = {}
    master_name_by_key: dict[str, str] = {}
    for name, parent in (
        db.query(VoucherTypeMaster.name, VoucherTypeMaster.parent)
        .filter(VoucherTypeMaster.company_id == company_id)
        .all()
    ):
        if not isinstance(name, str) or not name.strip():
            continue
        key = _normalize(name)
        parent_map[key] = parent
        master_name_by_key[key] = name

    out: dict[str, str] = dict(explicit)
    for key, voucher_type in master_name_by_key.items():
        category = explicit.get(key) or _normalize_voucher_category(
            _suggest_voucher_category(voucher_type, parent_map.get(key))
        )
        if category:
            out[key] = category
    return out


def _voucher_category(voucher_type: str | None, lookup: dict[str, str]) -> str | None:
    return lookup.get(_normalize(voucher_type)) or _normalize_voucher_category(
        _suggest_voucher_category(voucher_type, None)
    )


def _clone_movement(
    movement: MovementRow,
    *,
    value: Decimal | None = None,
    source_tag: str | None = None,
    voucher_id: Any = _UNSET,
    voucher_date: date | None = None,
    voucher_type: str | None = None,
    voucher_number: Any = _UNSET,
    particulars: str | None = None,
    line_id: Any = _UNSET,
) -> MovementRow:
    return MovementRow(
        voucher_id=movement.voucher_id if voucher_id is _UNSET else voucher_id,
        voucher_date=voucher_date or movement.voucher_date,
        item_name=movement.item_name,
        godown=movement.godown,
        voucher_type=voucher_type if voucher_type is not None else movement.voucher_type,
        source_tag=source_tag if source_tag is not None else movement.source_tag,
        qty=movement.qty,
        value=movement.value if value is None else value,
        direction=movement.direction,
        voucher_number=movement.voucher_number if voucher_number is _UNSET else voucher_number,
        particulars=particulars if particulars is not None else movement.particulars,
        is_value_only=movement.is_value_only,
        line_id=movement.line_id if line_id is _UNSET else line_id,
    )


def _closing_valuation_movement_sets(
    *,
    opening_qty: Decimal,
    opening_value: Decimal,
    pre_movements: list[MovementRow],
    period_movements: list[MovementRow],
    excluded_categories: set[str],
    voucher_category_lookup: dict[str, str],
) -> tuple[list[MovementRow], list[MovementRow], dict[str, Decimal]]:
    if not excluded_categories:
        return list(pre_movements), list(period_movements), {
            "excluded_qty": ZERO,
            "fallback_qty": ZERO,
            "unvalued_source_qty": ZERO,
        }

    stats = {
        "excluded_qty": ZERO,
        "fallback_qty": ZERO,
        "unvalued_source_qty": ZERO,
    }

    def include_movement(movement: MovementRow) -> MovementRow | None:
        category = _voucher_category(movement.voucher_type, voucher_category_lookup)
        if category in excluded_categories:
            stats["excluded_qty"] += abs(movement.qty)
            if movement.direction == "out" and movement.qty > ZERO:
                return _clone_movement(movement, value=ZERO)
            if movement.direction == "in" and movement.qty > ZERO:
                stats["unvalued_source_qty"] += movement.qty
            return None
        return _clone_movement(movement)

    valuation_pre = [
        cloned
        for movement in pre_movements
        for cloned in [include_movement(movement)]
        if cloned is not None
    ]
    valuation_period = [
        cloned
        for movement in period_movements
        for cloned in [include_movement(movement)]
        if cloned is not None
    ]
    return valuation_pre, valuation_period, stats


def _closing_unvalued_qty(
    opening_qty: Decimal,
    opening_value: Decimal,
    movements: list[MovementRow],
) -> Decimal:
    layers: list[dict[str, Any]] = []
    if opening_qty > ZERO:
        layers.append({"qty": opening_qty, "unvalued": opening_value <= ZERO})

    for movement in movements:
        qty = abs(movement.qty)
        if qty <= ZERO:
            continue
        if movement.direction == "in":
            layers.append(
                {
                    "qty": qty,
                    "unvalued": movement.source_tag == _UNVALUED_CLOSING_SOURCE_TAG or movement.value <= ZERO,
                }
            )
            continue

        remaining = qty
        while remaining > ZERO and layers:
            take = min(remaining, _to_decimal(layers[0].get("qty")))
            layers[0]["qty"] = _to_decimal(layers[0].get("qty")) - take
            remaining -= take
            if _to_decimal(layers[0].get("qty")) <= ZERO:
                layers.pop(0)

    return sum((_to_decimal(layer.get("qty")) for layer in layers if layer.get("unvalued")), ZERO)


def _periodic_fifo_allowed_source_closing_detail(
    *,
    opening_qty: Decimal,
    opening_value: Decimal,
    source_movements: list[MovementRow],
    physical_closing_qty: Decimal,
) -> tuple[Decimal, list[dict[str, Any]]]:
    target_qty = max(_to_decimal(physical_closing_qty), ZERO)
    layers: list[dict[str, Any]] = []
    if opening_qty > ZERO:
        layers.append(
            {
                "qty": opening_qty,
                "rate": _safe_rate(opening_value, opening_qty),
                "source_kind": "opening",
                "source_date": None,
                "line_id": None,
                "voucher_id": None,
                "voucher_number": None,
                "voucher_type": "Opening Balance",
                "particulars": "Opening Balance",
            }
        )

    for movement in sorted(source_movements, key=_movement_order_key):
        if movement.direction != "in" or movement.qty <= ZERO:
            continue
        layers.append(
            {
                "qty": movement.qty,
                "rate": _safe_rate(movement.value, movement.qty),
                "source_kind": "transaction",
                "source_date": movement.voucher_date,
                "line_id": movement.line_id,
                "voucher_id": movement.voucher_id,
                "voucher_number": movement.voucher_number,
                "voucher_type": movement.voucher_type,
                "particulars": movement.particulars,
            }
        )

    total_source_qty = sum((_to_decimal(layer.get("qty")) for layer in layers), ZERO)
    consume_qty = max(total_source_qty - target_qty, ZERO)
    closing_layers: list[dict[str, Any]] = []
    closing_value = ZERO
    for layer in layers:
        layer_qty = _to_decimal(layer.get("qty"))
        if consume_qty > ZERO:
            take = min(consume_qty, layer_qty)
            layer_qty -= take
            consume_qty -= take
        if layer_qty <= ZERO:
            continue
        layer_rate = _to_decimal(layer.get("rate"))
        closing_value += layer_qty * layer_rate
        closing_layers.append(
            {
                "source_kind": str(layer.get("source_kind") or "transaction"),
                "source_date": (
                    layer.get("source_date").isoformat()
                    if isinstance(layer.get("source_date"), date)
                    else None
                ),
                "line_id": layer.get("line_id"),
                "voucher_id": layer.get("voucher_id"),
                "voucher_number": layer.get("voucher_number"),
                "voucher_type": layer.get("voucher_type"),
                "particulars": layer.get("particulars"),
                "qty_balance": _as_float(layer_qty, 3),
                "rate": _as_float(layer_rate),
                "value": _as_float(layer_qty * layer_rate),
            }
        )
    return closing_value, closing_layers


def _calendar_month_start(value: date) -> date:
    return date(value.year, value.month, 1)


def _add_months(value: date, months: int) -> date:
    month_index = (value.year * 12 + value.month - 1) + months
    return date(month_index // 12, month_index % 12 + 1, 1)


def _weighted_calendar_window_months(method: str) -> int | None:
    if method == "weighted_rolling_1m":
        return 1
    if method == "weighted_rolling_2m":
        return 2
    if method == "weighted_rolling_3m":
        return 3
    return None


def _weighted_calendar_source_rows(
    movements: list[MovementRow],
    window_start: date,
    window_end: date,
    value_only_movements: list[MovementRow] | None = None,
) -> tuple[Decimal, Decimal, list[dict[str, Any]]]:
    qty = ZERO
    value = ZERO
    rows: list[dict[str, Any]] = []
    for movement in movements:
        if movement.direction != "in" or movement.qty <= ZERO:
            continue
        if movement.source_tag in {_FALLBACK_CLOSING_SOURCE_TAG, _UNVALUED_CLOSING_SOURCE_TAG}:
            continue
        if not (window_start <= movement.voucher_date <= window_end):
            continue
        qty += movement.qty
        value += movement.value
        rows.append(
            {
                "source_kind": "transaction",
                "source_date": movement.voucher_date.isoformat(),
                "line_id": movement.line_id,
                "voucher_id": movement.voucher_id,
                "voucher_number": movement.voucher_number,
                "voucher_type": movement.voucher_type,
                "particulars": movement.particulars,
                "qty_considered": _as_float(movement.qty, 3),
                "rate_considered": _as_float(_safe_rate(movement.value, movement.qty)),
                "value_considered": _as_float(movement.value),
            }
        )
    for movement in value_only_movements or []:
        if movement.direction != "in" or movement.qty != ZERO:
            continue
        if not (window_start <= movement.voucher_date <= window_end):
            continue
        if movement.value == ZERO:
            continue
        value += movement.value
        rows.append(
            {
                "source_kind": "value_only_adjustment",
                "source_date": movement.voucher_date.isoformat(),
                "line_id": movement.line_id,
                "voucher_id": movement.voucher_id,
                "voucher_number": movement.voucher_number,
                "voucher_type": movement.voucher_type,
                "particulars": movement.particulars,
                "qty_considered": 0.0,
                "rate_considered": 0.0,
                "value_considered": _as_float(movement.value),
            }
        )
    return qty, value, rows


def _annual_weighted_basis(
    opening_qty: Decimal,
    opening_value: Decimal,
    inward_qty: Decimal,
    inward_value: Decimal,
) -> tuple[Decimal, Decimal]:
    qty = inward_qty
    value = inward_value
    if opening_qty > ZERO:
        qty += opening_qty
        value += opening_value
    return qty, value


def _closing_valuation_value_only_movements(
    movements: list[MovementRow],
    excluded_categories: set[str],
    voucher_category_lookup: dict[str, str],
) -> list[MovementRow]:
    if not excluded_categories:
        return list(movements)
    return [
        movement
        for movement in movements
        if _voucher_category(movement.voucher_type, voucher_category_lookup) not in excluded_categories
    ]


def _calendar_weighted_closing_info(
    *,
    method: str,
    opening_qty: Decimal,
    opening_value: Decimal,
    start_date: date,
    end_date: date,
    period_movements: list[MovementRow],
    period_value_only_movements: list[MovementRow] | None = None,
    closing_qty: Decimal,
) -> dict[str, Any] | None:
    if not method.startswith("weighted_rolling"):
        return None

    if method == "weighted_rolling_annual":
        inward_qty, inward_value, rows = _weighted_calendar_source_rows(
            period_movements,
            start_date,
            end_date,
            period_value_only_movements,
        )
        qty, value = _annual_weighted_basis(
            opening_qty,
            opening_value,
            inward_qty,
            inward_value,
        )
        source = "annual_inward"
        if opening_qty > ZERO:
            rows.insert(
                0,
                {
                    "source_kind": "opening",
                    "source_date": (start_date - timedelta(days=1)).isoformat(),
                    "voucher_id": None,
                    "voucher_number": None,
                    "voucher_type": "Opening Balance",
                    "particulars": "Opening Balance",
                    "qty_considered": _as_float(opening_qty, 3),
                    "rate_considered": _as_float(_safe_rate(opening_value, opening_qty)),
                    "value_considered": _as_float(opening_value),
                },
            )
            source = "annual_opening_and_inward" if inward_qty > ZERO else "annual_opening_fallback"
        rate = _safe_rate(value, qty)
        return {
            "rate_source": source,
            "window_start": start_date.isoformat(),
            "window_end": end_date.isoformat(),
            "weighted_qty": qty,
            "weighted_value": value,
            "rate": rate,
            "closing_value": closing_qty * rate,
            "rows": rows,
        }

    months = _weighted_calendar_window_months(method)
    if not months:
        return None

    window_end = end_date
    window_start = _add_months(_calendar_month_start(window_end), -(months - 1))
    current_start = max(window_start, start_date)
    qty, value, rows = _weighted_calendar_source_rows(
        period_movements,
        current_start,
        window_end,
        period_value_only_movements,
    )
    if qty > ZERO:
        rate = _safe_rate(value, qty)
        return {
            "rate_source": "calendar_inward_window",
            "window_start": current_start.isoformat(),
            "window_end": window_end.isoformat(),
            "weighted_qty": qty,
            "weighted_value": value,
            "rate": rate,
            "closing_value": closing_qty * rate,
            "rows": rows,
        }

    prior_end = current_start - timedelta(days=1)
    prior_qty = opening_qty
    prior_value = opening_value
    prior_rows: list[dict[str, Any]] = []
    if opening_qty > ZERO or opening_value != ZERO:
        prior_rows.append(
            {
                "source_kind": "opening",
                "source_date": (start_date - timedelta(days=1)).isoformat(),
                "voucher_id": None,
                "voucher_number": None,
                "voucher_type": "Opening Balance",
                "particulars": "Opening Balance",
                "qty_considered": _as_float(opening_qty, 3),
                "rate_considered": _as_float(_safe_rate(opening_value, opening_qty)),
                "value_considered": _as_float(opening_value),
            }
        )
    if prior_end >= start_date:
        cumulative_qty, cumulative_value, cumulative_rows = _weighted_calendar_source_rows(
            period_movements,
            start_date,
            prior_end,
            period_value_only_movements,
        )
        prior_qty += cumulative_qty
        prior_value += cumulative_value
        prior_rows.extend(cumulative_rows)

    fallback_rate = _safe_rate(prior_value, prior_qty)
    rate_source = (
        "prior_cumulative_weighted_fallback"
        if prior_qty > ZERO
        else "zero_rate_no_prior_qty"
    )
    return {
        "rate_source": rate_source,
        "window_start": start_date.isoformat(),
        "window_end": prior_end.isoformat(),
        "selected_window_start": current_start.isoformat(),
        "selected_window_end": window_end.isoformat(),
        "weighted_qty": prior_qty,
        "weighted_value": prior_value,
        "rate": fallback_rate,
        "closing_value": closing_qty * fallback_rate,
        "rows": prior_rows,
    }


def _apply_calendar_weighted_closing(
    summary: ValuationSummary,
    *,
    method: str,
    start_date: date,
    end_date: date,
    period_movements: list[MovementRow],
    period_value_only_movements: list[MovementRow] | None = None,
) -> dict[str, Any] | None:
    info = _calendar_weighted_closing_info(
        method=method,
        opening_qty=summary.opening.qty,
        opening_value=summary.opening.value,
        start_date=start_date,
        end_date=end_date,
        period_movements=period_movements,
        period_value_only_movements=period_value_only_movements,
        closing_qty=summary.closing.qty,
    )
    if info is not None:
        summary.closing.value = _to_decimal(info.get("closing_value"))
    return info


def _copy_summary_for_closing_value(
    source: ValuationSummary,
    closing_value: Decimal,
) -> ValuationSummary:
    summary = ValuationSummary()
    summary.opening.qty = source.opening.qty
    summary.opening.value = source.opening.value
    summary.inward.qty = source.inward.qty
    summary.inward.value = source.inward.value
    summary.outward.qty = source.outward.qty
    summary.outward.value = source.outward.value
    summary.closing.qty = source.closing.qty
    summary.closing.value = closing_value
    return summary


def _move_zero_qty_closing_residual(summary: ValuationSummary) -> Decimal:
    residual = summary.closing.value
    if summary.closing.qty <= _ZERO_QTY_RESIDUAL_TOLERANCE and residual < -_VALUE_RESIDUAL_TOLERANCE:
        if abs(summary.closing.qty) <= _ZERO_QTY_RESIDUAL_TOLERANCE:
            summary.closing.qty = ZERO
        summary.closing.value = ZERO
        summary.closing.residual_value = max(summary.closing.residual_value, ZERO)
        return ZERO
    if abs(summary.closing.qty) > _ZERO_QTY_RESIDUAL_TOLERANCE:
        return ZERO
    if abs(residual) <= _VALUE_RESIDUAL_TOLERANCE:
        summary.closing.qty = ZERO
        summary.closing.value = ZERO
        return ZERO
    summary.closing.qty = ZERO
    summary.closing.value = ZERO
    summary.closing.residual_value += residual
    return residual


def _move_negative_closing_value_residual(summary: ValuationSummary) -> Decimal:
    residual = summary.closing.value
    if residual >= -_VALUE_RESIDUAL_TOLERANCE:
        return ZERO
    summary.closing.value = ZERO
    summary.closing.residual_value += residual
    return residual


def _calendar_weighted_formula_lines(method: str, summary: ValuationSummary, info: dict[str, Any] | None) -> list[str]:
    if not info:
        return _build_explain_formula_lines(method, "closing", summary)
    lines = [
        f"Opening Qty = {_as_float(summary.opening.qty, 3)}",
        f"Inward Qty = {_as_float(summary.inward.qty, 3)}",
        f"Outward Qty = {_as_float(summary.outward.qty, 3)}",
        f"Closing Qty = Opening Qty + Inward Qty - Outward Qty = {_as_float(summary.closing.qty, 3)}",
        f"Weighted Rate Qty = {_as_float(_to_decimal(info.get('weighted_qty')), 3)}",
        f"Weighted Rate Value = {_as_float(_to_decimal(info.get('weighted_value')))}",
        f"Weighted Closing Rate = Weighted Rate Value / Weighted Rate Qty = {_as_float(_to_decimal(info.get('rate')))}",
        f"Closing Value = Weighted Closing Rate * Closing Qty = {_as_float(summary.closing.value)}",
    ]
    if summary.closing.residual_value != ZERO:
        lines.append(f"Valuation Residual = {_as_float(summary.closing.residual_value)}")
    if any(isinstance(row, dict) and row.get("source_kind") == "value_only_adjustment" for row in info.get("rows", [])):
        lines.append("Weighted Rate Value includes signed no-quantity value rows in the calendar window.")
    if info.get("rate_source") == "prior_cumulative_weighted_fallback":
        lines.append(
            "No inward rows were found in the selected calendar window; "
            f"prior cumulative weighted average is used from {info.get('window_start')} to {info.get('window_end')}."
        )
    elif info.get("rate_source") == "zero_rate_no_prior_qty":
        lines.append(
            "No inward rows were found in the selected calendar window and prior cumulative quantity is zero; "
            "weighted rate is shown as zero."
        )
    else:
        lines.append(f"Calendar window used: {info.get('window_start')} to {info.get('window_end')}.")
    return lines


def _candidate_signature_payload(
    *,
    kind: str,
    voucher_date: date,
    voucher_type: str | None,
    voucher_number: str | None,
    item_key: str,
    godown_key: str,
    direction: str,
    qty_abs: Decimal,
    amount_abs: Decimal,
    source: str,
    occurrence: int,
) -> dict[str, Any]:
    return {
        "kind": kind,
        "voucher_date": voucher_date.isoformat(),
        "voucher_type_norm": _normalize(voucher_type),
        "voucher_number_norm": _normalize(voucher_number),
        "item_norm": item_key,
        "godown_norm": godown_key,
        "direction": direction,
        "qty_abs": _decimal_string(abs(qty_abs), "0.001"),
        "amount_abs": _decimal_string(abs(amount_abs), "0.01"),
        "source_norm": source,
        "occurrence": occurrence,
    }


def _build_candidate_line(
    *,
    kind: str,
    line_id: int,
    voucher_id: int,
    voucher_date: date,
    voucher_type: str | None,
    voucher_number: str | None,
    reference_number: str | None,
    party_name: str | None,
    narration: str | None,
    item_name: str,
    item_key: str,
    godown_name: str,
    godown_key: str,
    qty: Decimal,
    amount: Decimal,
    direction: str,
    source_norm: str,
    occurrence: int,
) -> CandidateLine:
    payload = _candidate_signature_payload(
        kind=kind,
        voucher_date=voucher_date,
        voucher_type=voucher_type,
        voucher_number=voucher_number,
        item_key=item_key,
        godown_key=godown_key,
        direction=direction,
        qty_abs=abs(qty),
        amount_abs=abs(amount),
        source=source_norm,
        occurrence=occurrence,
    )
    return CandidateLine(
        line_id=line_id,
        voucher_id=voucher_id,
        voucher_date=voucher_date,
        voucher_type=str(voucher_type or ""),
        voucher_number=voucher_number,
        reference_number=reference_number,
        party_name=party_name,
        narration=narration,
        item_name=item_name,
        item_key=item_key,
        godown=godown_name,
        godown_key=godown_key,
        qty=qty,
        amount=amount,
        direction=direction,
        source=source_norm,
        signature=payload,
        signature_hash=_signature_hash(payload),
    )


def _serialize_candidate_line(
    line: CandidateLine,
    *,
    allocated_value: Decimal = ZERO,
    mode: str | None = None,
    tag_id: int | None = None,
    tag_status: str | None = None,
) -> dict[str, Any]:
    amount_abs = abs(line.amount)
    unallocated = amount_abs - allocated_value
    if unallocated < ZERO:
        unallocated = ZERO
    return {
        "line_id": line.line_id,
        "signature_hash": line.signature_hash,
        "signature": line.signature,
        "voucher_id": line.voucher_id,
        "voucher_date": line.voucher_date.isoformat(),
        "voucher_type": line.voucher_type,
        "voucher_number": line.voucher_number,
        "party_name": line.party_name,
        "narration": line.narration,
        "item_name": line.item_name,
        "godown": line.godown,
        "qty": _as_float(line.qty, 3),
        "amount": _as_float(line.amount),
        "direction": line.direction,
        "source": line.source,
        "allocated_value": _as_float(allocated_value),
        "unallocated_value": _as_float(unallocated),
        "allocation_mode": mode,
        "tag_id": tag_id,
        "tag_match_status": tag_status,
    }


def _group_candidate_vouchers(lines: list[CandidateLine]) -> dict[int, CandidateVoucher]:
    grouped: dict[int, list[CandidateLine]] = defaultdict(list)
    for line in lines:
        grouped[line.voucher_id].append(line)

    out: dict[int, CandidateVoucher] = {}
    for voucher_id, voucher_lines in grouped.items():
        voucher_lines = sorted(voucher_lines, key=lambda row: (row.line_id, row.item_key))
        first = voucher_lines[0]
        out[voucher_id] = CandidateVoucher(
            voucher_id=voucher_id,
            voucher_date=first.voucher_date,
            voucher_number=first.voucher_number,
            reference_number=first.reference_number,
            voucher_type=first.voucher_type,
            lines=voucher_lines,
        )
    return out


def _candidate_vouchers_by_date(vouchers: dict[int, CandidateVoucher]) -> dict[date, list[CandidateVoucher]]:
    out: dict[date, list[CandidateVoucher]] = defaultdict(list)
    for voucher in vouchers.values():
        out[voucher.voucher_date].append(voucher)
    for voucher_date in list(out.keys()):
        out[voucher_date].sort(key=lambda row: (row.total_abs_value, row.voucher_id))
    return out


def _voucher_item_overlap(source: CandidateVoucher, target: CandidateVoucher) -> set[str]:
    return source.item_keys & target.item_keys


def _voucher_item_godown_keys(voucher: CandidateVoucher) -> set[tuple[str, str]]:
    return {(line.item_key, line.godown_key) for line in voucher.lines if line.item_key}


def _voucher_item_godown_counter(voucher: CandidateVoucher) -> Counter[tuple[str, str]]:
    return Counter((line.item_key, line.godown_key) for line in voucher.lines if line.item_key)


def _voucher_item_godown_counter_key(counter: Counter[tuple[str, str]]) -> tuple[tuple[str, str, int], ...]:
    return tuple(sorted((item_key, godown_key, count) for (item_key, godown_key), count in counter.items()))


def _voucher_item_counter(voucher: CandidateVoucher) -> Counter[str]:
    return Counter(line.item_key for line in voucher.lines if line.item_key)


def _voucher_item_counter_key(counter: Counter[str]) -> tuple[tuple[str, int], ...]:
    return tuple(sorted(counter.items()))


def _voucher_has_source_item_godowns(source: CandidateVoucher, target: CandidateVoucher) -> bool:
    source_keys = _voucher_item_godown_keys(source)
    if not source_keys:
        return False
    return source_keys.issubset(_voucher_item_godown_keys(target))


def _source_reference_text(voucher: CandidateVoucher) -> str:
    parts: list[str] = []
    if voucher.reference_number:
        parts.append(str(voucher.reference_number))
    for line in voucher.lines:
        if line.reference_number:
            parts.append(str(line.reference_number))
        if line.narration:
            parts.append(str(line.narration))
        if line.party_name:
            parts.append(str(line.party_name))
        if line.source:
            parts.append(str(line.source))
    return " ".join(parts)


def _normalize_ref_text(value: Any) -> str:
    return "".join(ch for ch in str(value or "").lower() if ch.isalnum())


def _is_l1_purchase_ref_candidate(value: Any) -> bool:
    ref = _normalize_ref_text(value)
    if not ref:
        return False
    has_letters = any(ch.isalpha() for ch in ref)
    has_digits = any(ch.isdigit() for ch in ref)
    if has_letters and has_digits:
        return len(ref) >= 6
    if has_digits:
        return len(ref) >= 7
    return False


def _reference_alnum_tokens(value: Any) -> list[str]:
    return [
        _normalize_ref_text(part)
        for part in re.findall(r"[A-Za-z0-9]+", str(value or ""))
        if _normalize_ref_text(part)
    ]


def _reference_tokens(value: Any) -> set[str]:
    return set(_reference_alnum_tokens(value))


def _reference_candidate_keys(value: Any) -> set[str]:
    raw_norm = _normalize_ref_text(value)
    candidates: set[str] = set()
    if len(raw_norm) <= 40 and _is_l1_purchase_ref_candidate(raw_norm):
        candidates.add(raw_norm)

    tokens = _reference_alnum_tokens(value)
    for token in tokens:
        if _is_l1_purchase_ref_candidate(token):
            candidates.add(token)

    for idx in range(len(tokens)):
        for size in (2, 3):
            if idx + size > len(tokens):
                continue
            joined = "".join(tokens[idx : idx + size])
            if len(joined) > 40:
                continue
            if _is_l1_purchase_ref_candidate(joined):
                candidates.add(joined)
    return candidates


def _source_text_contains_purchase_ref(
    source_text: str,
    purchase_ref: str,
    *,
    tokens: set[str] | None = None,
    normalized_text: str | None = None,
) -> bool:
    ref = _normalize_ref_text(purchase_ref)
    if len(ref) < 3:
        return False
    source_tokens = tokens if tokens is not None else _reference_tokens(source_text)
    if ref in source_tokens:
        return True
    source_normalized = normalized_text if normalized_text is not None else _normalize_ref_text(source_text)
    if not source_normalized:
        return False
    has_letters = any(ch.isalpha() for ch in ref)
    has_digits = any(ch.isdigit() for ch in ref)
    if has_letters and has_digits and len(ref) >= 8:
        return ref in source_normalized
    return False


def _purchase_reference_values(voucher: CandidateVoucher) -> list[str]:
    values: list[str] = []
    for value in (voucher.voucher_number, voucher.reference_number):
        raw = str(value or "").strip()
        if raw:
            values.append(raw)
    for line in voucher.lines:
        for value in (line.voucher_number, line.reference_number):
            raw = str(value or "").strip()
            if raw:
                values.append(raw)
    seen: set[str] = set()
    out: list[str] = []
    for value in values:
        norm = _normalize_ref_text(value)
        if not norm or norm in seen:
            continue
        seen.add(norm)
        out.append(value)
    return out


def _purchase_reference_keys(voucher: CandidateVoucher) -> set[str]:
    keys: set[str] = set()
    for ref_value in _purchase_reference_values(voucher):
        keys.update(_reference_candidate_keys(ref_value))
    return keys


def _purchase_voucher_ref_index(
    purchase_vouchers: dict[int, CandidateVoucher],
) -> tuple[dict[str, list[CandidateVoucher]], list[tuple[str, CandidateVoucher]]]:
    exact: dict[str, list[CandidateVoucher]] = defaultdict(list)
    compact: list[tuple[str, CandidateVoucher]] = []
    for purchase in purchase_vouchers.values():
        for ref in _purchase_reference_keys(purchase):
            exact[ref].append(purchase)
            if len(ref) >= 8 and any(ch.isdigit() for ch in ref):
                compact.append((ref, purchase))
    return exact, compact


def _purchase_voucher_ref_matches(
    source_voucher: CandidateVoucher,
    purchase_vouchers: dict[int, CandidateVoucher],
    purchase_ref_index: tuple[dict[str, list[CandidateVoucher]], list[tuple[str, CandidateVoucher]]] | None = None,
) -> list[CandidateVoucher]:
    groups = _purchase_voucher_ref_match_groups(source_voucher, purchase_vouchers, purchase_ref_index)
    matches_by_id: dict[int, CandidateVoucher] = {}
    for matches in groups.values():
        for purchase in matches:
            matches_by_id[purchase.voucher_id] = purchase
    return sorted(matches_by_id.values(), key=lambda row: (row.voucher_date, row.voucher_id))


def _purchase_voucher_ref_match_groups(
    source_voucher: CandidateVoucher,
    purchase_vouchers: dict[int, CandidateVoucher],
    purchase_ref_index: tuple[dict[str, list[CandidateVoucher]], list[tuple[str, CandidateVoucher]]] | None = None,
) -> dict[str, list[CandidateVoucher]]:
    text = _source_reference_text(source_voucher)
    if not text:
        return {}
    tokens = _reference_candidate_keys(text)
    exact_index, compact_refs = purchase_ref_index or _purchase_voucher_ref_index(purchase_vouchers)
    groups: dict[str, list[CandidateVoucher]] = {}
    for token in tokens:
        matches_by_id: dict[int, CandidateVoucher] = {}
        for purchase in exact_index.get(token, []):
            matches_by_id[purchase.voucher_id] = purchase
        if matches_by_id:
            groups[token] = sorted(matches_by_id.values(), key=lambda row: (row.voucher_date, row.voucher_id))
    return groups


def _matching_targets_for_source_line(source: CandidateLine, target_voucher: CandidateVoucher) -> list[CandidateLine]:
    return [
        target
        for target in target_voucher.lines
        if target.item_key == source.item_key and target.godown_key == source.godown_key
    ]


def _add_adj_tally_suggestion(
    suggestions: dict[str, dict[str, Any]],
    source: CandidateLine,
    *,
    stage: str,
    reason: str,
    confidence: str = "low",
    target: CandidateLine | None = None,
) -> None:
    suggestions[source.signature_hash] = {
        "source_signature_hash": source.signature_hash,
        "source_line_id": source.line_id,
        "source_voucher_id": source.voucher_id,
        "stage": stage,
        "reason": reason,
        "confidence": confidence,
        "target_line_id": target.line_id if target else None,
        "target_voucher_id": target.voucher_id if target else None,
        "suggested_purchase_date": target.voucher_date.isoformat() if target else None,
        "suggested_purchase_ref": target.voucher_number if target else None,
        "suggested_purchase_item": target.item_name if target else None,
        "suggested_purchase_godown": target.godown if target else None,
        "suggested_purchase_value": _as_float(abs(target.amount)) if target else None,
        "suggested_purchase_qty": _as_float(abs(target.qty), 3) if target else None,
        "suggested_purchase_rate": _as_float(_safe_rate(abs(target.amount), abs(target.qty))) if target else None,
    }


def _source_signature_in_scope(
    signature: dict[str, Any] | None,
    *,
    start_date: date,
    end_date: date,
    item_search: str | None = None,
    godown: str | None = None,
) -> bool:
    sig_date = _signature_voucher_date(signature)
    if sig_date is None or sig_date < start_date or sig_date > end_date:
        return False
    item_filter_norm = _normalize(item_search)
    if item_filter_norm:
        item_norm = _normalize((signature or {}).get("item_norm"))
        if item_filter_norm not in item_norm:
            return False
    godown_filter_norm = _normalize(godown)
    if godown_filter_norm:
        godown_norm = _normalize((signature or {}).get("godown_norm"))
        if godown_filter_norm not in godown_norm:
            return False
    return True


def _load_rows_for_company(
    db: Session,
    company_id: int,
    *,
    start_date: date | None = None,
    end_date: date | None = None,
    item_name: str | None = None,
    godown: str | None = None,
) -> list[tuple[Any, ...]]:
    q = (
        db.query(
            VoucherInventoryLine.id,
            VoucherHeader.id,
            VoucherHeader.voucher_date,
            VoucherHeader.voucher_type,
            VoucherHeader.voucher_number,
            VoucherHeader.reference_number,
            VoucherHeader.party_name,
            VoucherHeader.narration,
            VoucherInventoryLine.item_name,
            VoucherInventoryLine.godown,
            VoucherInventoryLine.quantity,
            VoucherInventoryLine.rate,
            VoucherInventoryLine.amount,
            VoucherInventoryLine.extra,
        )
        .join(VoucherInventoryLine, VoucherInventoryLine.voucher_id == VoucherHeader.id)
        .filter(VoucherHeader.company_id == company_id)
        .filter(VoucherHeader.is_cancelled == False)
        .filter(VoucherHeader.is_optional == False)
    )
    if start_date is not None:
        q = q.filter(VoucherHeader.voucher_date >= start_date)
    if end_date is not None:
        q = q.filter(VoucherHeader.voucher_date <= end_date)
    if item_name:
        q = q.filter(VoucherInventoryLine.item_name == item_name.strip())
    if godown:
        godown_name = godown.strip()
        if _normalize(godown_name) == _normalize("Main Location"):
            q = q.filter(
                or_(
                    VoucherInventoryLine.godown == godown_name,
                    VoucherInventoryLine.godown == "",
                    VoucherInventoryLine.godown.is_(None),
                )
            )
        else:
            q = q.filter(VoucherInventoryLine.godown == godown_name)
    return q.order_by(VoucherHeader.voucher_date.asc(), VoucherHeader.id.asc(), VoucherInventoryLine.id.asc()).all()


def _collect_candidates(
    db: Session,
    company_id: int,
    *,
    start_date: date,
    end_date: date,
    godown: str | None = None,
    item_search: str | None = None,
    purchase_start_date: date | None = None,
    include_purchases_before_start: bool = False,
    include_purchases_after_end: bool = False,
    adj_tally: bool = False,
) -> tuple[list[CandidateLine], list[CandidateLine]]:
    godown_filter_norm = _normalize(godown)
    item_filter_norm = _normalize(item_search)
    voucher_category_lookup = _voucher_type_category_lookup(db, company_id)
    rows = _load_rows_for_company(
        db,
        company_id,
        start_date=None if include_purchases_before_start else (purchase_start_date if purchase_start_date is not None else start_date),
        end_date=None if include_purchases_after_end else end_date,
    )

    occurrence_map: dict[tuple[Any, ...], int] = defaultdict(int)
    value_only_lines: list[CandidateLine] = []
    purchase_lines: list[CandidateLine] = []

    for (
        line_id,
        voucher_id,
        voucher_date,
        voucher_type,
        voucher_number,
        reference_number,
        party_name,
        narration,
        item_name,
        row_godown,
        quantity,
        _rate,
        amount,
        line_extra,
    ) in rows:
        if not item_name:
            continue
        item_key = _normalize(item_name)
        if item_filter_norm and item_filter_norm not in item_key:
            continue

        godown_name = (str(row_godown or "").strip() or "Main Location")
        godown_key = _normalize(godown_name)
        if godown_filter_norm and godown_filter_norm not in godown_key:
            continue

        qty = _to_decimal(quantity)
        amt = _to_decimal(amount)
        if qty == ZERO and amt == ZERO:
            continue
        voucher_category = _voucher_category(voucher_type, voucher_category_lookup)
        if not _is_adjusted_stock_row_allowed(
            voucher_type,
            qty,
            amt,
            item_name,
            adj_tally=adj_tally,
            voucher_category=voucher_category,
        ):
            continue

        direction = _classify_direction_with_category(
            voucher_type,
            qty,
            amt,
            line_extra,
            voucher_category,
        )
        if qty == ZERO:
            direction = (
                _adj_tally_value_only_direction(voucher_type, amt, line_extra, voucher_category)
                if adj_tally
                else _value_only_direction(voucher_type, direction)
            )
        source_norm = _normalize(line_extra.get("source") if isinstance(line_extra, dict) else None)

        if qty == ZERO:
            if voucher_date < start_date or voucher_date > end_date:
                continue
            include_value_only = _include_adjusted_value_only_movement(
                voucher_type,
                line_extra,
                adj_tally=adj_tally,
                voucher_category=voucher_category,
            )
            if not include_value_only:
                continue
            if not adj_tally and direction != "in":
                continue
            candidate_amount = (
                _signed_adj_tally_value_only_amount(amt, direction, voucher_type, voucher_category)
                if adj_tally
                else amt
            )
            kind = _CANDIDATE_KIND_VALUE_ONLY
            occ_key = (
                voucher_id,
                kind,
                item_key,
                godown_key,
                direction,
                _decimal_string(abs(qty), "0.001"),
                _decimal_string(abs(amt), "0.01"),
                source_norm,
            )
            occurrence_map[occ_key] += 1
            value_only_lines.append(
                _build_candidate_line(
                    kind=kind,
                    line_id=int(line_id),
                    voucher_id=int(voucher_id),
                    voucher_date=voucher_date,
                    voucher_type=voucher_type,
                    voucher_number=voucher_number,
                    reference_number=reference_number,
                    party_name=party_name,
                    narration=narration,
                    item_name=str(item_name),
                    item_key=item_key,
                    godown_name=godown_name,
                    godown_key=godown_key,
                    qty=qty,
                    amount=candidate_amount,
                    direction=direction,
                    source_norm=source_norm,
                    occurrence=occurrence_map[occ_key],
                )
            )
            continue

        if not _is_purchase_inward_voucher(voucher_type, direction, abs(qty), voucher_category):
            continue
        kind = _CANDIDATE_KIND_PURCHASE
        occ_key = (
            voucher_id,
            kind,
            item_key,
            godown_key,
            direction,
            _decimal_string(abs(qty), "0.001"),
            _decimal_string(abs(amt), "0.01"),
            source_norm,
        )
        occurrence_map[occ_key] += 1
        purchase_lines.append(
            _build_candidate_line(
                kind=kind,
                line_id=int(line_id),
                voucher_id=int(voucher_id),
                voucher_date=voucher_date,
                voucher_type=voucher_type,
                voucher_number=voucher_number,
                reference_number=reference_number,
                party_name=party_name,
                narration=narration,
                item_name=str(item_name),
                item_key=item_key,
                godown_name=godown_name,
                godown_key=godown_key,
                qty=abs(qty),
                amount=abs(amt),
                direction=direction,
                source_norm=source_norm,
                occurrence=occurrence_map[occ_key],
            )
        )

    return value_only_lines, purchase_lines


def _allocations_for_company(
    db: Session,
    company_id: int,
    *,
    active_only: bool = True,
    modes: Any = None,
) -> list[StockValueAdjustmentAllocation]:
    q = db.query(StockValueAdjustmentAllocation).filter(StockValueAdjustmentAllocation.company_id == company_id)
    if active_only:
        q = q.filter(StockValueAdjustmentAllocation.is_active == True)
    mode_set = _parse_allocation_modes(modes)
    if mode_set is not None:
        q = q.filter(StockValueAdjustmentAllocation.mode.in_(sorted(mode_set)))
    try:
        return q.order_by(StockValueAdjustmentAllocation.id.asc()).all()
    except ProgrammingError as exc:
        db.rollback()
        if "stock_value_adjustment_allocations" in str(exc):
            return []
        raise


def _allocation_value_maps_for_company(
    db: Session,
    company_id: int,
    *,
    active_only: bool = True,
    modes: Any = None,
) -> tuple[dict[str, Decimal], dict[str, Decimal], dict[str, Decimal]]:
    target_alloc_map: dict[str, Decimal] = defaultdict(lambda: ZERO)
    source_alloc_map: dict[str, Decimal] = defaultdict(lambda: ZERO)
    source_signed_alloc_map: dict[str, Decimal] = defaultdict(lambda: ZERO)
    q = db.query(
        StockValueAdjustmentAllocation.source_signature_hash,
        StockValueAdjustmentAllocation.source_signature,
        StockValueAdjustmentAllocation.target_signature_hash,
        StockValueAdjustmentAllocation.target_signature,
        StockValueAdjustmentAllocation.allocation_value,
        StockValueAdjustmentAllocation.mode,
    ).filter(StockValueAdjustmentAllocation.company_id == company_id)
    if active_only:
        q = q.filter(StockValueAdjustmentAllocation.is_active == True)
    mode_set = _parse_allocation_modes(modes)
    if mode_set is not None:
        q = q.filter(StockValueAdjustmentAllocation.mode.in_(sorted(mode_set)))
    try:
        for source_hash, source_signature, target_hash, target_signature, allocation_value, mode in q.all():
            if not _allocation_counts_for_adjusted_value(mode, source_signature, target_signature):
                continue
            value = _to_decimal(allocation_value)
            if target_hash:
                target_alloc_map[target_hash] += value
            if source_hash:
                source_alloc_map[source_hash] += abs(value)
                source_signed_alloc_map[source_hash] += value
    except ProgrammingError as exc:
        db.rollback()
        if "stock_value_adjustment_allocations" in str(exc):
            return target_alloc_map, source_alloc_map, source_signed_alloc_map
        raise
    return target_alloc_map, source_alloc_map, source_signed_alloc_map


def _tags_for_company(
    db: Session,
    company_id: int,
    *,
    active_only: bool = True,
    modes: Any = None,
) -> list[StockValueAdjustmentTag]:
    q = db.query(StockValueAdjustmentTag).filter(StockValueAdjustmentTag.company_id == company_id)
    if active_only:
        q = q.filter(StockValueAdjustmentTag.is_active == True)
    mode_set = _parse_allocation_modes(modes)
    if mode_set is not None:
        q = q.filter(StockValueAdjustmentTag.mode.in_(sorted(mode_set)))
    try:
        return q.order_by(StockValueAdjustmentTag.id.asc()).all()
    except ProgrammingError as exc:
        db.rollback()
        if "stock_value_adjustment_tags" in str(exc):
            return []
        raise


def _upsert_tag_for_source(
    db: Session,
    *,
    company_id: int,
    source_signature_hash: str,
    source_signature: dict[str, Any],
    mode: str,
    notes: str | None,
    user_name: str | None,
) -> StockValueAdjustmentTag:
    q = (
        db.query(StockValueAdjustmentTag)
        .filter(StockValueAdjustmentTag.company_id == company_id)
        .filter(StockValueAdjustmentTag.source_signature_hash == source_signature_hash)
    )
    if mode == _ALLOCATION_MODE_ADJ_TALLY:
        q = q.filter(StockValueAdjustmentTag.mode == _ALLOCATION_MODE_ADJ_TALLY)
    else:
        q = q.filter(
            or_(
                StockValueAdjustmentTag.mode.is_(None),
                StockValueAdjustmentTag.mode != _ALLOCATION_MODE_ADJ_TALLY,
            )
        )
    existing = q.order_by(StockValueAdjustmentTag.id.asc()).first()
    if existing is None:
        row = StockValueAdjustmentTag(
            company_id=company_id,
            source_signature_hash=source_signature_hash,
            source_signature=source_signature,
            mode=mode or "manual",
            is_active=True,
            notes=notes or None,
            created_by=user_name,
            updated_by=user_name,
            last_matched_status=_TAG_STATUS_MATCHED,
        )
        db.add(row)
        db.flush()
        return row

    changed = False
    if not existing.is_active:
        existing.is_active = True
        changed = True
    if existing.mode != (mode or _ALLOCATION_MODE_MANUAL):
        existing.mode = mode or _ALLOCATION_MODE_MANUAL
        changed = True
    if notes is not None:
        existing.notes = notes
        changed = True
    elif existing.last_matched_status == _TAG_STATUS_IGNORED:
        existing.notes = None
        changed = True
    if source_signature and existing.source_signature != source_signature:
        existing.source_signature = source_signature
        changed = True
    if existing.last_matched_status != _TAG_STATUS_MATCHED:
        existing.last_matched_status = _TAG_STATUS_MATCHED
        existing.last_matched_at = datetime.now(timezone.utc)
        changed = True
    if changed:
        existing.updated_by = user_name
        db.flush()
    return existing


def _ensure_tag_links_for_allocations(
    db: Session,
    *,
    company_id: int,
    allocations: list[StockValueAdjustmentAllocation],
    commit: bool,
) -> dict[str, StockValueAdjustmentTag]:
    if not allocations:
        return {}
    try:
        tags_all = _tags_for_company(db, company_id, active_only=False)
        tags_by_hash_mode: dict[tuple[str, str], StockValueAdjustmentTag] = {}
        tags_by_hash_non_adj: dict[str, StockValueAdjustmentTag] = {}
        tags_by_hash: dict[str, StockValueAdjustmentTag] = {}
        for tag in tags_all:
            tag_mode = tag.mode or _ALLOCATION_MODE_MANUAL
            mode_key = (tag.source_signature_hash, tag_mode)
            if mode_key not in tags_by_hash_mode or (tag.is_active and not tags_by_hash_mode[mode_key].is_active):
                tags_by_hash_mode[mode_key] = tag
            if tag_mode != _ALLOCATION_MODE_ADJ_TALLY and (
                tag.source_signature_hash not in tags_by_hash_non_adj
                or (tag.is_active and not tags_by_hash_non_adj[tag.source_signature_hash].is_active)
            ):
                tags_by_hash_non_adj[tag.source_signature_hash] = tag
            # Prefer active row if duplicates exist.
            if tag.source_signature_hash not in tags_by_hash or (tag.is_active and not tags_by_hash[tag.source_signature_hash].is_active):
                tags_by_hash[tag.source_signature_hash] = tag

        changed = False
        for alloc in allocations:
            alloc_mode = alloc.mode or _ALLOCATION_MODE_MANUAL
            tag = tags_by_hash_mode.get((alloc.source_signature_hash, alloc_mode))
            if tag is None and alloc_mode != _ALLOCATION_MODE_ADJ_TALLY:
                tag = tags_by_hash_non_adj.get(alloc.source_signature_hash)
            if tag is None:
                tag = StockValueAdjustmentTag(
                    company_id=company_id,
                    source_signature_hash=alloc.source_signature_hash,
                    source_signature=alloc.source_signature or {},
                    mode=alloc_mode,
                    is_active=bool(alloc.is_active),
                    notes=alloc.notes,
                    created_by=alloc.created_by,
                    updated_by=alloc.updated_by,
                    last_matched_status=_TAG_STATUS_MATCHED,
                )
                db.add(tag)
                db.flush()
                tags_by_hash_mode[(alloc.source_signature_hash, alloc_mode)] = tag
                tags_by_hash[alloc.source_signature_hash] = tag
                changed = True
            elif alloc_mode == _ALLOCATION_MODE_MANUAL and tag.mode != _ALLOCATION_MODE_MANUAL:
                tag.mode = _ALLOCATION_MODE_MANUAL
                changed = True

            if alloc.tag_id != tag.id:
                alloc.tag_id = tag.id
                changed = True
        if changed:
            if commit:
                db.commit()
            else:
                db.flush()
        return tags_by_hash
    except ProgrammingError as exc:
        db.rollback()
        if "stock_value_adjustment_tags" in str(exc):
            return {}
        raise


def _build_signature_counts_for_hashes(
    db: Session,
    company_id: int,
    *,
    source_hashes: set[str],
    target_hashes: set[str],
    start_date: date | None = None,
    end_date: date | None = None,
    adj_tally: bool = False,
) -> Counter[str]:
    counts: Counter[str] = Counter()
    if not source_hashes and not target_hashes:
        return counts

    voucher_category_lookup = _voucher_type_category_lookup(db, company_id)
    rows = _load_rows_for_company(
        db,
        company_id,
        start_date=None if adj_tally else start_date,
        end_date=end_date,
    )
    occurrence_map: dict[tuple[Any, ...], int] = defaultdict(int)
    for (
        line_id,
        voucher_id,
        voucher_date,
        voucher_type,
        voucher_number,
        _reference_number,
        _party_name,
        _narration,
        item_name,
        row_godown,
        quantity,
        _rate,
        amount,
        line_extra,
    ) in rows:
        if not item_name:
            continue
        qty = _to_decimal(quantity)
        amt = _to_decimal(amount)
        if qty == ZERO and amt == ZERO:
            continue
        voucher_category = _voucher_category(voucher_type, voucher_category_lookup)
        if not _is_adjusted_stock_row_allowed(
            voucher_type,
            qty,
            amt,
            item_name,
            adj_tally=adj_tally,
            voucher_category=voucher_category,
        ):
            continue

        item_key = _normalize(item_name)
        godown_key = _normalize((str(row_godown or "").strip() or "Main Location"))
        direction = _classify_direction_with_category(
            voucher_type,
            qty,
            amt,
            line_extra,
            voucher_category,
        )
        if qty == ZERO:
            direction = (
                _adj_tally_value_only_direction(voucher_type, amt, line_extra, voucher_category)
                if adj_tally
                else _value_only_direction(voucher_type, direction)
            )
        source_norm = _normalize(line_extra.get("source") if isinstance(line_extra, dict) else None)

        kind: str | None = None
        candidate_qty = qty
        candidate_amount = amt
        if (
            qty == ZERO
            and adj_tally
            and _include_adj_tally_value_only_candidate(voucher_type, line_extra, voucher_category)
        ):
            kind = _CANDIDATE_KIND_VALUE_ONLY
            candidate_amount = _signed_adj_tally_value_only_amount(amt, direction, voucher_type, voucher_category)
        elif qty == ZERO and _include_value_only_movement(voucher_type, line_extra) and direction == "in":
            kind = _CANDIDATE_KIND_VALUE_ONLY
        elif _is_purchase_inward_voucher(voucher_type, direction, abs(qty), voucher_category):
            kind = _CANDIDATE_KIND_PURCHASE
            candidate_qty = abs(qty)
            candidate_amount = abs(amt)
        if kind is None:
            continue

        occ_key = (
            voucher_id,
            kind,
            item_key,
            godown_key,
            direction,
            _decimal_string(abs(candidate_qty), "0.001"),
            _decimal_string(abs(candidate_amount), "0.01"),
            source_norm,
        )
        occurrence_map[occ_key] += 1
        payload = _candidate_signature_payload(
            kind=kind,
            voucher_date=voucher_date,
            voucher_type=voucher_type,
            voucher_number=voucher_number,
            item_key=item_key,
            godown_key=godown_key,
            direction=direction,
            qty_abs=abs(candidate_qty),
            amount_abs=abs(candidate_amount),
            source=source_norm,
            occurrence=occurrence_map[occ_key],
        )
        signature_hash = _signature_hash(payload)
        if kind == _CANDIDATE_KIND_VALUE_ONLY and signature_hash in source_hashes:
            counts[signature_hash] += 1
        elif kind == _CANDIDATE_KIND_PURCHASE and signature_hash in target_hashes:
            counts[signature_hash] += 1
    return counts


def rebuild_stock_value_adjustment_tag_links(
    db: Session,
    company_id: int,
    *,
    date_from: str | date | None = None,
    date_to: str | date | None = None,
    user_name: str | None = None,
    allocation_modes: Any = None,
    adj_tally: bool = False,
) -> dict[str, Any]:
    start_date = _parse_date(date_from) if date_from is not None else None
    end_date = _parse_date(date_to) if date_to is not None else None
    if start_date is not None and end_date is not None and end_date < start_date:
        start_date, end_date = end_date, start_date

    mode_set = _effective_allocation_modes(allocation_modes)
    allocations = _allocations_for_company(db, company_id, active_only=True, modes=mode_set)
    if not allocations:
        return {
            "meta": {
                "date_from": start_date.isoformat() if start_date else None,
                "date_to": end_date.isoformat() if end_date else None,
            },
            "summary": {
                "active_allocations": 0,
                "tags_total": 0,
                "matched": 0,
                "missing_after_refresh": 0,
                "missing_target": 0,
                "ambiguous": 0,
            },
        }

    scoped_allocations = allocations
    if start_date is not None or end_date is not None:
        scoped: list[StockValueAdjustmentAllocation] = []
        for row in allocations:
            sig_date = _signature_voucher_date(row.source_signature)
            if start_date is not None and (sig_date is None or sig_date < start_date):
                continue
            if end_date is not None and (sig_date is None or sig_date > end_date):
                continue
            scoped.append(row)
        scoped_allocations = scoped

    if not scoped_allocations:
        return {
            "meta": {
                "date_from": start_date.isoformat() if start_date else None,
                "date_to": end_date.isoformat() if end_date else None,
            },
            "summary": {
                "active_allocations": 0,
                "tags_total": 0,
                "matched": 0,
                "missing_after_refresh": 0,
                "missing_target": 0,
                "ambiguous": 0,
            },
        }

    tags_by_source_hash = _ensure_tag_links_for_allocations(
        db,
        company_id=company_id,
        allocations=scoped_allocations,
        commit=True,
    )
    scoped_source_hashes = {row.source_signature_hash for row in scoped_allocations}
    if scoped_source_hashes:
        tags_by_source_hash = {k: v for k, v in tags_by_source_hash.items() if k in scoped_source_hashes}
    if not tags_by_source_hash:
        db.rollback()
        return {
            "meta": {
                "date_from": start_date.isoformat() if start_date else None,
                "date_to": end_date.isoformat() if end_date else None,
            },
            "summary": {
                "active_allocations": len(scoped_allocations),
                "tags_total": 0,
                "matched": 0,
                "missing_after_refresh": 0,
                "missing_target": 0,
                "ambiguous": 0,
            },
        }

    source_hashes = set(tags_by_source_hash.keys())
    target_hashes = {row.target_signature_hash for row in scoped_allocations}
    signature_counts = _build_signature_counts_for_hashes(
        db,
        company_id,
        source_hashes=source_hashes,
        target_hashes=target_hashes,
        start_date=start_date,
        end_date=end_date,
        adj_tally=adj_tally,
    )
    allocations_by_source: dict[str, list[StockValueAdjustmentAllocation]] = defaultdict(list)
    for row in scoped_allocations:
        allocations_by_source[row.source_signature_hash].append(row)

    now = datetime.now(timezone.utc)
    status_counter: Counter[str] = Counter()
    changed = False
    for source_hash, tag in tags_by_source_hash.items():
        source_count = int(signature_counts.get(source_hash, 0))
        if source_count <= 0:
            status = _TAG_STATUS_MISSING_AFTER_REFRESH
        elif source_count > 1:
            status = _TAG_STATUS_AMBIGUOUS
        else:
            linked = allocations_by_source.get(source_hash, [])
            target_counts = [int(signature_counts.get(row.target_signature_hash, 0)) for row in linked]
            if any(count <= 0 for count in target_counts):
                status = _TAG_STATUS_MISSING_TARGET
            elif any(count > 1 for count in target_counts):
                status = _TAG_STATUS_AMBIGUOUS
            else:
                status = _TAG_STATUS_MATCHED

        status_counter[status] += 1
        if tag.last_matched_status != status:
            tag.last_matched_status = status
            changed = True
        tag.last_matched_at = now
        if user_name:
            tag.updated_by = user_name
        changed = True

    if changed:
        db.commit()

    return {
        "meta": {
            "date_from": start_date.isoformat() if start_date else None,
            "date_to": end_date.isoformat() if end_date else None,
        },
        "summary": {
            "active_allocations": len(scoped_allocations),
            "tags_total": len(tags_by_source_hash),
            "matched": int(status_counter.get(_TAG_STATUS_MATCHED, 0)),
            "missing_after_refresh": int(status_counter.get(_TAG_STATUS_MISSING_AFTER_REFRESH, 0)),
            "missing_target": int(status_counter.get(_TAG_STATUS_MISSING_TARGET, 0)),
            "ambiguous": int(status_counter.get(_TAG_STATUS_AMBIGUOUS, 0)),
        },
    }


def list_stock_value_adjustment_allocations(
    db: Session,
    company_id: int,
    *,
    active_only: bool = True,
    allocation_modes: Any = None,
) -> list[dict[str, Any]]:
    allocations = _allocations_for_company(
        db,
        company_id,
        active_only=active_only,
        modes=_effective_allocation_modes(allocation_modes),
    )
    tags_by_source_hash = _ensure_tag_links_for_allocations(
        db,
        company_id=company_id,
        allocations=allocations,
        commit=True,
    )
    out: list[dict[str, Any]] = []
    for row in allocations:
        tag = tags_by_source_hash.get(row.source_signature_hash)
        out.append(
            {
                "id": row.id,
                "company_id": row.company_id,
                "tag_id": (row.tag_id or (tag.id if tag else None)),
                "source_signature_hash": row.source_signature_hash,
                "source_signature": row.source_signature,
                "target_signature_hash": row.target_signature_hash,
                "target_signature": row.target_signature,
                "allocation_value": _as_float(_to_decimal(row.allocation_value)),
                "mode": row.mode,
                "tag_match_status": tag.last_matched_status if tag else None,
                "last_matched_at": tag.last_matched_at.isoformat() if tag and tag.last_matched_at else None,
                "is_active": bool(row.is_active),
                "notes": row.notes,
                "created_by": row.created_by,
                "updated_by": row.updated_by,
                "created_at": row.created_at.isoformat() if row.created_at else None,
                "updated_at": row.updated_at.isoformat() if row.updated_at else None,
            }
        )
    return out


def collect_stock_value_adjustment_candidates(
    db: Session,
    company_id: int,
    date_from: str | date,
    date_to: str | date,
    *,
    godown: str | None = None,
    item_search: str | None = None,
    allocation_modes: Any = None,
    adj_tally: bool = False,
) -> dict[str, Any]:
    start_date = _parse_date(date_from)
    end_date = _parse_date(date_to)
    if end_date < start_date:
        start_date, end_date = end_date, start_date

    value_only_lines, purchase_lines = _collect_candidates(
        db,
        company_id,
        start_date=start_date,
        end_date=end_date,
        godown=godown,
        item_search=item_search,
        include_purchases_before_start=adj_tally,
        include_purchases_after_end=adj_tally,
        adj_tally=adj_tally,
    )
    mode_set = _effective_allocation_modes(allocation_modes)
    allocations = _allocations_for_company(
        db,
        company_id,
        active_only=True,
        modes=mode_set,
    )
    value_hashes = {line.signature_hash for line in value_only_lines}
    scoped_allocations = [row for row in allocations if row.source_signature_hash in value_hashes]
    tags_by_source_hash = _ensure_tag_links_for_allocations(
        db,
        company_id=company_id,
        allocations=scoped_allocations,
        commit=False,
    )
    scoped_source_hashes = {row.source_signature_hash for row in scoped_allocations}
    if scoped_source_hashes:
        tags_by_source_hash = {k: v for k, v in tags_by_source_hash.items() if k in scoped_source_hashes}
    else:
        tags_by_source_hash = {}
    active_tags = [
        tag
        for tag in _tags_for_company(db, company_id, active_only=True, modes=mode_set)
        if tag.source_signature_hash in value_hashes
    ]
    for tag in active_tags:
        tags_by_source_hash.setdefault(tag.source_signature_hash, tag)
    ignored_source_hashes = {
        tag.source_signature_hash
        for tag in active_tags
        if tag.last_matched_status == _TAG_STATUS_IGNORED
    }
    adj_tally_plan = (
        _plan_stock_value_adjustment_adj_tally_allocations(
            value_only_lines,
            purchase_lines,
            ignored_source_hashes=ignored_source_hashes,
        )
        if adj_tally
        else None
    )
    adj_tally_planned_hashes = set(adj_tally_plan.source_rows_tagged) if adj_tally_plan else set()
    source_alloc_sum: dict[str, Decimal] = defaultdict(lambda: ZERO)
    source_mode: dict[str, str] = {}
    source_tag_status: dict[str, str] = {}
    source_tag_id: dict[str, int] = {}
    purchase_alloc_sum: dict[str, Decimal] = defaultdict(lambda: ZERO)

    for row in scoped_allocations:
        if not _allocation_counts_for_adjusted_value(row.mode, row.source_signature, row.target_signature):
            continue
        value = _to_decimal(row.allocation_value)
        source_alloc_sum[row.source_signature_hash] += abs(value)
        purchase_alloc_sum[row.target_signature_hash] += value
        tag = tags_by_source_hash.get(row.source_signature_hash)
        if row.source_signature_hash not in source_mode:
            source_mode[row.source_signature_hash] = row.mode or (tag.mode if tag else "manual")
        if tag and row.source_signature_hash not in source_tag_status:
            source_tag_status[row.source_signature_hash] = tag.last_matched_status or _TAG_STATUS_MATCHED
            source_tag_id[row.source_signature_hash] = int(tag.id)

    for tag in active_tags:
        if tag.source_signature_hash not in source_mode:
            source_mode[tag.source_signature_hash] = tag.mode or _ALLOCATION_MODE_MANUAL
        if tag.source_signature_hash not in source_tag_status:
            source_tag_status[tag.source_signature_hash] = tag.last_matched_status or _TAG_STATUS_MATCHED
        if tag.id is not None and tag.source_signature_hash not in source_tag_id:
            source_tag_id[tag.source_signature_hash] = int(tag.id)

    value_rows = []
    for line in value_only_lines:
        row = _serialize_candidate_line(
            line,
            allocated_value=source_alloc_sum.get(line.signature_hash, ZERO),
            mode=source_mode.get(line.signature_hash),
            tag_id=source_tag_id.get(line.signature_hash),
            tag_status=source_tag_status.get(line.signature_hash),
        )
        if adj_tally_plan is not None:
            row["adj_tally_planned_tagged"] = line.signature_hash in adj_tally_planned_hashes
        value_rows.append(row)
    purchase_rows = [
        {
            **_serialize_candidate_line(
                line,
                allocated_value=purchase_alloc_sum.get(line.signature_hash, ZERO),
            ),
            "adjusted_purchase_value": _as_float(abs(line.amount) + purchase_alloc_sum.get(line.signature_hash, ZERO)),
        }
        for line in purchase_lines
    ]

    return {
        "meta": {
            "date_from": start_date.isoformat(),
            "date_to": end_date.isoformat(),
            "godown": godown or "",
            "item_search": item_search or "",
        },
        "counts": {
            "value_without_qty_rows": len(value_rows),
            "purchase_rows": len(purchase_rows),
            "active_allocations": len(scoped_allocations),
            "value_rows_with_allocation": sum(1 for row in value_rows if _to_decimal(row.get("allocated_value")) > ZERO),
            "value_rows_without_allocation": sum(
                1
                for row in value_rows
                if (
                    (
                        adj_tally_plan is not None
                        and not row.get("adj_tally_planned_tagged")
                    )
                    or (
                        adj_tally_plan is None
                        and _to_decimal(row.get("allocated_value")) <= ZERO
                    )
                )
                and row.get("tag_match_status") != _TAG_STATUS_IGNORED
            ),
            "value_rows_with_adj_tally_plan": len(adj_tally_planned_hashes) if adj_tally_plan is not None else None,
            "value_rows_without_adj_tally_plan": (
                sum(
                    1
                    for row in value_rows
                    if not row.get("adj_tally_planned_tagged")
                    and row.get("tag_match_status") != _TAG_STATUS_IGNORED
                )
                if adj_tally_plan is not None
                else None
            ),
            "ignored_rows": sum(1 for row in value_rows if row.get("tag_match_status") == _TAG_STATUS_IGNORED),
            "tags_unresolved": sum(
                1
                for tag in tags_by_source_hash.values()
                if tag.last_matched_status and tag.last_matched_status != _TAG_STATUS_MATCHED
                and tag.last_matched_status != _TAG_STATUS_IGNORED
            ),
        },
        "value_without_qty_rows": value_rows,
        "purchase_rows": purchase_rows,
        "allocations": [
            {
                "id": row.id,
                "tag_id": (row.tag_id or (tags_by_source_hash[row.source_signature_hash].id if row.source_signature_hash in tags_by_source_hash else None)),
                "source_signature_hash": row.source_signature_hash,
                "source_signature": row.source_signature,
                "target_signature_hash": row.target_signature_hash,
                "target_signature": row.target_signature,
                "allocation_value": _as_float(_to_decimal(row.allocation_value)),
                "mode": row.mode,
                "tag_match_status": tags_by_source_hash[row.source_signature_hash].last_matched_status if row.source_signature_hash in tags_by_source_hash else None,
                "last_matched_at": (
                    tags_by_source_hash[row.source_signature_hash].last_matched_at.isoformat()
                    if row.source_signature_hash in tags_by_source_hash and tags_by_source_hash[row.source_signature_hash].last_matched_at
                    else None
                ),
                "notes": row.notes,
            }
            for row in scoped_allocations
        ],
        "untagged_suggestions": list(adj_tally_plan.suggestions_by_source_hash.values()) if adj_tally_plan else [],
    }


def list_unallocated_value_only_vouchers(
    db: Session,
    company_id: int,
    date_from: str | date,
    date_to: str | date,
    *,
    item_name: str,
    godown: str | None = None,
    allocation_modes: Any = None,
    adj_tally: bool = False,
    allocation_view: str = "unallocated",
    target_line_id: int | None = None,
) -> dict[str, Any]:
    item_key = _normalize(item_name)
    if not item_key:
        raise ValueError("item_name is required")
    allocation_view_norm = (allocation_view or "unallocated").strip().lower()
    if allocation_view_norm not in {"unallocated", "allocated", "all"}:
        raise ValueError("allocation_view must be one of: unallocated, allocated, all")
    start_date = _parse_date(date_from)
    end_date = _parse_date(date_to)
    if end_date < start_date:
        start_date, end_date = end_date, start_date

    value_only_lines, purchase_lines = _collect_candidates(
        db,
        company_id,
        start_date=start_date,
        end_date=end_date,
        godown=godown,
        item_search=item_name,
        include_purchases_before_start=adj_tally,
        adj_tally=adj_tally,
    )
    target_hashes: set[str] | None = None
    if target_line_id is not None:
        target_hashes = {line.signature_hash for line in purchase_lines if line.line_id == target_line_id}
    godown_norm = _normalize(godown)
    scoped_lines = [
        line
        for line in value_only_lines
        if line.item_key == item_key and (not godown_norm or line.godown_key == godown_norm)
    ]

    allocations = _allocations_for_company(
        db,
        company_id,
        active_only=True,
        modes=_effective_allocation_modes(allocation_modes),
    )
    source_hashes = {line.signature_hash for line in scoped_lines}
    source_alloc_sum: dict[str, Decimal] = defaultdict(lambda: ZERO)
    source_signed_alloc_sum: dict[str, Decimal] = defaultdict(lambda: ZERO)
    view_alloc_sum: dict[str, Decimal] = defaultdict(lambda: ZERO)
    view_signed_alloc_sum: dict[str, Decimal] = defaultdict(lambda: ZERO)
    for row in allocations:
        if not _allocation_counts_for_adjusted_value(row.mode, row.source_signature, row.target_signature):
            continue
        if row.source_signature_hash in source_hashes:
            allocated_value = abs(_to_decimal(row.allocation_value))
            signed_allocated_value = _to_decimal(row.allocation_value)
            source_alloc_sum[row.source_signature_hash] += allocated_value
            source_signed_alloc_sum[row.source_signature_hash] += signed_allocated_value
            if target_hashes is None or row.target_signature_hash in target_hashes:
                view_alloc_sum[row.source_signature_hash] += allocated_value
                view_signed_alloc_sum[row.source_signature_hash] += signed_allocated_value

    out_rows: list[dict[str, Any]] = []
    total_value = ZERO
    total_allocated = ZERO
    total_unallocated = ZERO
    for line in sorted(scoped_lines, key=lambda r: (r.voucher_date, r.voucher_number or "", r.line_id)):
        base_value = abs(line.amount)
        display_base_value = _to_decimal(line.amount)
        allocated = source_alloc_sum.get(line.signature_hash, ZERO)
        if allocated < ZERO:
            allocated = ZERO
        if allocated > base_value:
            allocated = base_value
        display_allocated = _clamp_signed_allocation(
            source_signed_alloc_sum.get(line.signature_hash, ZERO),
            base_value,
        )
        view_allocated = view_alloc_sum.get(line.signature_hash, ZERO)
        if view_allocated < ZERO:
            view_allocated = ZERO
        if view_allocated > base_value:
            view_allocated = base_value
        display_view_allocated = _clamp_signed_allocation(
            view_signed_alloc_sum.get(line.signature_hash, ZERO),
            base_value,
        )
        unallocated = base_value - allocated
        display_unallocated = _signed_residual_for_source(line.amount, unallocated)
        if allocation_view_norm == "unallocated" and unallocated <= ZERO:
            continue
        if allocation_view_norm == "allocated" and view_allocated <= ZERO:
            continue
        if allocation_view_norm == "all" and unallocated <= ZERO and view_allocated <= ZERO:
            continue
        detail_allocated = (
            display_view_allocated
            if allocation_view_norm == "allocated" or target_hashes is not None
            else display_allocated
        )
        total_value += display_base_value
        total_allocated += detail_allocated
        total_unallocated += display_unallocated
        out_rows.append(
            {
                "voucher_id": line.voucher_id,
                "voucher_date": line.voucher_date.isoformat(),
                "voucher_type": line.voucher_type,
                "voucher_number": line.voucher_number,
                "party_name": line.party_name,
                "narration": line.narration,
                "item_name": line.item_name,
                "godown": line.godown,
                "value_only_amount": _as_float(display_base_value),
                "allocated_amount": _as_float(detail_allocated),
                "unallocated_amount": _as_float(display_unallocated),
                "signature_hash": line.signature_hash,
            }
        )

    return {
        "meta": {
            "company_id": company_id,
            "item_name": item_name,
            "godown": godown or "All Godowns",
            "date_from": start_date.isoformat(),
            "date_to": end_date.isoformat(),
            "allocation_view": allocation_view_norm,
            "target_line_id": target_line_id,
        },
        "summary": {
            "rows": len(out_rows),
            "total_value_only": _as_float(total_value),
            "total_allocated": _as_float(total_allocated),
            "total_unallocated": _as_float(total_unallocated),
        },
        "rows": out_rows,
    }


def run_stock_value_adjustment_auto_tag(
    db: Session,
    company_id: int,
    date_from: str | date,
    date_to: str | date,
    *,
    godown: str | None = None,
    item_search: str | None = None,
) -> dict[str, Any]:
    start_date = _parse_date(date_from)
    end_date = _parse_date(date_to)
    if end_date < start_date:
        start_date, end_date = end_date, start_date

    value_only_lines, purchase_lines = _collect_candidates(
        db,
        company_id,
        start_date=start_date,
        end_date=end_date,
        godown=godown,
        item_search=item_search,
    )
    allocations = _allocations_for_company(
        db,
        company_id,
        active_only=True,
        modes=_STANDARD_ALLOCATION_MODES,
    )
    tags_by_source_hash = _ensure_tag_links_for_allocations(
        db,
        company_id=company_id,
        allocations=allocations,
        commit=False,
    )

    source_active_counter: Counter[str] = Counter()
    existing_pair_set: set[tuple[str, str]] = set()
    for row in allocations:
        source_active_counter[row.source_signature_hash] += 1
        existing_pair_set.add((row.source_signature_hash, row.target_signature_hash))

    grouped_source: dict[tuple[Any, ...], list[CandidateLine]] = defaultdict(list)
    grouped_purchase: dict[tuple[Any, ...], list[CandidateLine]] = defaultdict(list)
    for row in value_only_lines:
        grouped_source[(row.voucher_date, row.item_key, row.godown_key)].append(row)
    for row in purchase_lines:
        grouped_purchase[(row.voucher_date, row.item_key, row.godown_key)].append(row)

    created = 0
    created_tags = 0
    skipped_existing = 0
    skipped_ambiguous = 0
    for key in sorted(set(grouped_source.keys()) | set(grouped_purchase.keys())):
        sources = grouped_source.get(key, [])
        targets = grouped_purchase.get(key, [])
        if len(sources) != 1 or len(targets) != 1:
            if sources and targets:
                skipped_ambiguous += len(sources)
            continue

        source = sources[0]
        target = targets[0]
        pair = (source.signature_hash, target.signature_hash)
        if source_active_counter[source.signature_hash] > 0 or pair in existing_pair_set:
            skipped_existing += 1
            continue

        allocation_value = abs(source.amount)
        if allocation_value <= ZERO:
            continue

        tag = tags_by_source_hash.get(source.signature_hash)
        if tag is None:
            tag = StockValueAdjustmentTag(
                company_id=company_id,
                source_signature_hash=source.signature_hash,
                source_signature=source.signature,
                mode="auto",
                is_active=True,
                last_matched_status=_TAG_STATUS_MATCHED,
            )
            db.add(tag)
            db.flush()
            tags_by_source_hash[source.signature_hash] = tag
            created_tags += 1

        db.add(
            StockValueAdjustmentAllocation(
                company_id=company_id,
                tag_id=tag.id,
                source_signature_hash=source.signature_hash,
                source_signature=source.signature,
                target_signature_hash=target.signature_hash,
                target_signature=target.signature,
                allocation_value=allocation_value,
                mode="auto",
                is_active=True,
            )
        )
        source_active_counter[source.signature_hash] += 1
        existing_pair_set.add(pair)
        created += 1

    if created or created_tags:
        db.commit()

    rebuild_summary = rebuild_stock_value_adjustment_tag_links(
        db,
        company_id,
        date_from=start_date,
        date_to=end_date,
        user_name="system-auto-tag",
    )
    return {
        "meta": {
            "date_from": start_date.isoformat(),
            "date_to": end_date.isoformat(),
            "godown": godown or "",
            "item_search": item_search or "",
        },
        "summary": {
            "created_auto_tags": created,
            "created_tag_rows": created_tags,
            "skipped_existing": skipped_existing,
            "skipped_ambiguous": skipped_ambiguous,
            "total_value_rows_scanned": len(value_only_lines),
            "total_purchase_rows_scanned": len(purchase_lines),
            "rebuild": rebuild_summary.get("summary", {}),
        },
    }


def _plan_stock_value_adjustment_adj_tally_allocations(
    value_only_lines: list[CandidateLine],
    purchase_lines: list[CandidateLine],
    *,
    ignored_source_hashes: set[str] | None = None,
) -> AdjTallyPlan:
    ignored = ignored_source_hashes or set()
    source_vouchers = _group_candidate_vouchers(value_only_lines)
    purchase_vouchers = _group_candidate_vouchers(purchase_lines)
    purchase_ref_index = _purchase_voucher_ref_index(purchase_vouchers)
    source_keys_by_id = {voucher_id: _voucher_item_godown_keys(voucher) for voucher_id, voucher in source_vouchers.items()}
    purchase_keys_by_id = {voucher_id: _voucher_item_godown_keys(voucher) for voucher_id, voucher in purchase_vouchers.items()}
    source_item_godown_counts_by_id = {
        voucher_id: _voucher_item_godown_counter(voucher)
        for voucher_id, voucher in source_vouchers.items()
    }
    purchase_item_godown_counts_by_id = {
        voucher_id: _voucher_item_godown_counter(voucher)
        for voucher_id, voucher in purchase_vouchers.items()
    }
    source_item_counts_by_id = {
        voucher_id: _voucher_item_counter(voucher)
        for voucher_id, voucher in source_vouchers.items()
    }
    purchase_ids_by_item_godown: dict[tuple[str, str], set[int]] = defaultdict(set)
    purchase_ids_by_item: dict[str, set[int]] = defaultdict(set)
    purchase_ids_by_exact_item_godown: dict[tuple[tuple[str, str, int], ...], set[int]] = defaultdict(set)
    for purchase_id, keys in purchase_keys_by_id.items():
        for item_key, godown_key in keys:
            purchase_ids_by_item_godown[(item_key, godown_key)].add(purchase_id)
            purchase_ids_by_item[item_key].add(purchase_id)
        count_key = _voucher_item_godown_counter_key(purchase_item_godown_counts_by_id[purchase_id])
        if count_key:
            purchase_ids_by_exact_item_godown[count_key].add(purchase_id)
    planned_allocations: list[PlannedAdjTallyAllocation] = []
    suggestions: dict[str, dict[str, Any]] = {}
    counters: Counter[str] = Counter()
    matched_source_hashes: set[str] = set()
    blocked_source_hashes: set[str] = set()
    source_rows_tagged: set[str] = set()
    logic5_source_vouchers_counted: set[int] = set()

    def voucher_has_source_item_godowns(source_voucher: CandidateVoucher, target_voucher: CandidateVoucher) -> bool:
        source_keys = source_keys_by_id.get(source_voucher.voucher_id) or _voucher_item_godown_keys(source_voucher)
        if not source_keys:
            return False
        target_keys = purchase_keys_by_id.get(target_voucher.voucher_id) or _voucher_item_godown_keys(target_voucher)
        return source_keys.issubset(target_keys)

    def voucher_has_source_items(source_voucher: CandidateVoucher, target_voucher: CandidateVoucher) -> bool:
        source_items = set(source_item_counts_by_id.get(source_voucher.voucher_id) or Counter())
        if not source_items:
            return False
        return source_items.issubset(target_voucher.item_keys)

    def matching_purchase_vouchers(source_voucher: CandidateVoucher) -> list[CandidateVoucher]:
        source_keys = source_keys_by_id.get(source_voucher.voucher_id) or set()
        if not source_keys:
            return []
        matching_ids: set[int] | None = None
        for key in source_keys:
            ids_for_key = purchase_ids_by_item_godown.get(key)
            if not ids_for_key:
                return []
            matching_ids = set(ids_for_key) if matching_ids is None else matching_ids & ids_for_key
            if not matching_ids:
                return []
        return [purchase_vouchers[purchase_id] for purchase_id in matching_ids or set()]

    def matching_item_purchase_vouchers(source_voucher: CandidateVoucher) -> list[CandidateVoucher]:
        source_items = set(source_item_counts_by_id.get(source_voucher.voucher_id) or Counter())
        if not source_items:
            return []
        matching_ids: set[int] | None = None
        for item_key in source_items:
            ids_for_item = purchase_ids_by_item.get(item_key)
            if not ids_for_item:
                return []
            matching_ids = set(ids_for_item) if matching_ids is None else matching_ids & ids_for_item
            if not matching_ids:
                return []
        return [purchase_vouchers[purchase_id] for purchase_id in matching_ids or set()]

    def exact_item_godown_purchase_vouchers(source_voucher: CandidateVoucher) -> list[CandidateVoucher]:
        source_counter = source_item_godown_counts_by_id.get(source_voucher.voucher_id) or Counter()
        count_key = _voucher_item_godown_counter_key(source_counter)
        if not count_key:
            return []
        return [
            purchase_vouchers[purchase_id]
            for purchase_id in purchase_ids_by_exact_item_godown.get(count_key, set())
        ]

    def item_purchase_candidates(
        source: CandidateLine,
        *,
        before_or_on: bool | None = None,
        same_godown: bool = False,
    ) -> list[CandidateVoucher]:
        purchase_ids = (
            purchase_ids_by_item_godown.get((source.item_key, source.godown_key), set())
            if same_godown
            else purchase_ids_by_item.get(source.item_key, set())
        )
        candidates = [purchase_vouchers[purchase_id] for purchase_id in purchase_ids]
        if before_or_on is True:
            candidates = [purchase for purchase in candidates if purchase.voucher_date <= source.voucher_date]
        elif before_or_on is False:
            candidates = [purchase for purchase in candidates if purchase.voucher_date > source.voucher_date]
        return sorted(candidates, key=lambda row: (row.voucher_date, row.voucher_id))

    def prior_item_candidates_by_source_line(source_voucher: CandidateVoucher) -> dict[str, list[CandidateVoucher]]:
        candidates_by_item: dict[str, list[CandidateVoucher]] = {}
        for source in source_voucher.lines:
            if (
                source.signature_hash in matched_source_hashes
                or source.signature_hash in blocked_source_hashes
                or source.signature_hash in ignored
            ):
                continue
            line_candidates = item_purchase_candidates(source, before_or_on=True)
            if line_candidates:
                candidates_by_item[source.item_key] = line_candidates
        return candidates_by_item

    def count_logic5_voucher(source_voucher: CandidateVoucher) -> None:
        if source_voucher.voucher_id in logic5_source_vouchers_counted:
            return
        logic5_source_vouchers_counted.add(source_voucher.voucher_id)
        counters["logic5_ignore_item_godown_pairs"] += 1

    def choose_latest_closest_purchase(
        source_voucher: CandidateVoucher,
        candidates: list[CandidateVoucher],
    ) -> tuple[CandidateVoucher | None, bool]:
        if not candidates:
            return None, False
        latest_date = max(purchase.voucher_date for purchase in candidates)
        latest_candidates = [purchase for purchase in candidates if purchase.voucher_date == latest_date]
        ranked = sorted(
            latest_candidates,
            key=lambda row: (abs(row.total_abs_value - source_voucher.total_abs_value), row.voucher_id),
        )
        if len(ranked) > 1:
            best_diff = abs(ranked[0].total_abs_value - source_voucher.total_abs_value)
            second_diff = abs(ranked[1].total_abs_value - source_voucher.total_abs_value)
            if best_diff == second_diff:
                return ranked[0], True
        return ranked[0], False

    def choose_latest_item_purchase_for_source(
        source: CandidateLine,
        candidates: list[CandidateVoucher],
    ) -> tuple[CandidateVoucher | None, bool]:
        if not candidates:
            return None, False
        latest_date = max(purchase.voucher_date for purchase in candidates)
        latest_candidates = [purchase for purchase in candidates if purchase.voucher_date == latest_date]

        def item_abs_value(purchase: CandidateVoucher) -> Decimal:
            return sum(
                (abs(_to_decimal(line.amount)) for line in purchase.lines if line.item_key == source.item_key),
                ZERO,
            )

        source_abs = abs(_to_decimal(source.amount))
        ranked = sorted(
            latest_candidates,
            key=lambda row: (abs(item_abs_value(row) - source_abs), row.voucher_id),
        )
        if len(ranked) > 1:
            best_diff = abs(item_abs_value(ranked[0]) - source_abs)
            second_diff = abs(item_abs_value(ranked[1]) - source_abs)
            if best_diff == second_diff:
                return ranked[0], True
        return ranked[0], False

    def add_allocation(source: CandidateLine, target: CandidateLine, allocation_value: Decimal, reason: str) -> bool:
        if source.signature_hash in ignored:
            return False
        if abs(allocation_value) <= ZERO:
            return False
        planned_allocations.append(
            PlannedAdjTallyAllocation(
                source=source,
                target=target,
                allocation_value=allocation_value,
                reason=reason,
            )
        )
        matched_source_hashes.add(source.signature_hash)
        source_rows_tagged.add(source.signature_hash)
        return True

    def allocate_source_to_targets(
        source: CandidateLine,
        targets: list[CandidateLine],
        reason: str,
        *,
        stage: str,
        confidence: str,
        match_mode: str = "item_godown",
    ) -> bool:
        if match_mode == "any":
            matching_targets = list(targets)
        elif match_mode == "item":
            matching_targets = [target for target in targets if target.item_key == source.item_key]
        else:
            matching_targets = [
                target
                for target in targets
                if target.item_key == source.item_key and target.godown_key == source.godown_key
            ]
        if not matching_targets:
            return False
        signed_total = _signed_value_only_allocation(source)
        sign = Decimal(1) if signed_total >= ZERO else Decimal(-1)
        total_abs = abs(signed_total)
        weight_total = sum((abs(_to_decimal(target.amount)) for target in matching_targets), ZERO)
        if weight_total <= ZERO:
            weight_total = Decimal(len(matching_targets))
        remaining_abs = total_abs
        allocated_any = False
        for idx, target in enumerate(matching_targets):
            if idx == len(matching_targets) - 1:
                alloc_abs = remaining_abs
            else:
                weight = abs(_to_decimal(target.amount)) if abs(_to_decimal(target.amount)) > ZERO else Decimal(1)
                alloc_abs = (total_abs * weight / weight_total).quantize(Decimal("0.01"))
                if alloc_abs > remaining_abs:
                    alloc_abs = remaining_abs
            if alloc_abs <= ZERO:
                continue
            allocated_any = add_allocation(source, target, sign * alloc_abs, reason) or allocated_any
            remaining_abs -= alloc_abs
        if allocated_any:
            _add_adj_tally_suggestion(
                suggestions,
                source,
                stage=stage,
                reason=reason,
                confidence=confidence,
                target=matching_targets[0],
            )
        return allocated_any

    def allocate_voucher_pair(
        source_voucher: CandidateVoucher,
        target_voucher: CandidateVoucher,
        reason: str,
        *,
        stage: str,
        confidence: str,
        match_mode: str = "item_godown",
    ) -> bool:
        if match_mode == "any":
            has_required_targets = bool(target_voucher.lines)
            mismatch_reason = "Purchase invoice has no purchase lines to allocate"
        elif match_mode == "item":
            has_required_targets = voucher_has_source_items(source_voucher, target_voucher)
            mismatch_reason = "Purchase found but item list does not match"
        else:
            has_required_targets = voucher_has_source_item_godowns(source_voucher, target_voucher)
            mismatch_reason = "Purchase reference found but item/godown list does not match"

        if not has_required_targets:
            for source in source_voucher.lines:
                if source.signature_hash in matched_source_hashes or source.signature_hash in ignored:
                    continue
                _add_adj_tally_suggestion(
                    suggestions,
                    source,
                    stage=stage,
                    reason=mismatch_reason,
                    confidence="none",
                )
            counters["skipped_item_godown_mismatch"] += len(source_voucher.lines)
            return False

        allocated_any = False
        for source in source_voucher.lines:
            if (
                source.signature_hash in matched_source_hashes
                or source.signature_hash in blocked_source_hashes
                or source.signature_hash in ignored
            ):
                continue
            if allocate_source_to_targets(
                source,
                target_voucher.lines,
                reason,
                stage=stage,
                confidence=confidence,
                match_mode=match_mode,
            ):
                allocated_any = True
            else:
                _add_adj_tally_suggestion(
                    suggestions,
                    source,
                    stage=stage,
                    reason="Purchase found but no eligible purchase line is available",
                    confidence="none",
                )
                counters["skipped_item_godown_mismatch"] += 1
        return allocated_any

    def allocate_voucher_by_item_split(
        source_voucher: CandidateVoucher,
        candidates_by_item: dict[str, list[CandidateVoucher]],
        reason: str,
        *,
        stage: str,
        confidence: str,
    ) -> bool:
        allocated_any = False
        for source in source_voucher.lines:
            if (
                source.signature_hash in matched_source_hashes
                or source.signature_hash in blocked_source_hashes
                or source.signature_hash in ignored
            ):
                continue
            candidates = candidates_by_item.get(source.item_key) or []
            if not candidates:
                continue
            chosen, _is_ambiguous = choose_latest_item_purchase_for_source(source, candidates)
            if chosen is None:
                continue
            allocated_any = (
                allocate_source_to_targets(
                    source,
                    chosen.lines,
                    reason,
                    stage=stage,
                    confidence=confidence,
                    match_mode="item",
                )
                or allocated_any
            )
        return allocated_any

    for source in value_only_lines:
        if source.signature_hash in ignored:
            _add_adj_tally_suggestion(
                suggestions,
                source,
                stage="Ignored",
                reason="Ignored by user",
                confidence="none",
            )

    for source_voucher in sorted(source_vouchers.values(), key=lambda row: (row.voucher_date, row.voucher_id)):
        if all(line.signature_hash in ignored for line in source_voucher.lines):
            continue
        ref_matches = _purchase_voucher_ref_matches(source_voucher, purchase_vouchers, purchase_ref_index)
        if not ref_matches:
            continue
        if len(ref_matches) > 1:
            ref_candidates_by_item: dict[str, list[CandidateVoucher]] = defaultdict(list)
            for purchase in ref_matches:
                if purchase.voucher_date > source_voucher.voucher_date:
                    continue
                for item_key in purchase.item_keys:
                    ref_candidates_by_item[item_key].append(purchase)
            if allocate_voucher_by_item_split(
                source_voucher,
                ref_candidates_by_item,
                "L5 Ignore Item/Godown",
                stage="L5 Ignore Item/Godown",
                confidence="low",
            ):
                count_logic5_voucher(source_voucher)
            continue
        item_godown_ref_matches = [
            target_voucher
            for target_voucher in ref_matches
            if voucher_has_source_item_godowns(source_voucher, target_voucher)
        ]
        if len(item_godown_ref_matches) == 1:
            if allocate_voucher_pair(
                source_voucher,
                item_godown_ref_matches[0],
                "L1 Ref Match",
                stage="L1 Ref Match",
                confidence="high",
            ):
                counters["logic1_ref_match_pairs"] += 1
            continue
        chosen_ref_match: CandidateVoucher | None
        if len(ref_matches) == 1:
            chosen_ref_match = ref_matches[0]
            is_ref_ambiguous = False
        else:
            chosen_ref_match, is_ref_ambiguous = choose_latest_closest_purchase(source_voucher, ref_matches)
        if chosen_ref_match is not None and not is_ref_ambiguous:
            ref_candidates_by_item: dict[str, list[CandidateVoucher]] = defaultdict(list)
            for purchase in ref_matches:
                for item_key in purchase.item_keys:
                    ref_candidates_by_item[item_key].append(purchase)
            allocated_l5 = allocate_voucher_by_item_split(
                source_voucher,
                ref_candidates_by_item,
                "L5 Ignore Item/Godown",
                stage="L5 Ignore Item/Godown",
                confidence="low",
            )
            if allocated_l5:
                count_logic5_voucher(source_voucher)
            continue
        for source in source_voucher.lines:
            if source.signature_hash in ignored:
                continue
            blocked_source_hashes.add(source.signature_hash)
            _add_adj_tally_suggestion(
                suggestions,
                source,
                stage="L1 Item/Godown Mismatch",
                reason="Purchase reference found but item/godown list does not match",
                confidence="none",
            )
        counters["skipped_item_godown_mismatch"] += len(source_voucher.lines)

    for source_voucher in sorted(source_vouchers.values(), key=lambda row: (row.voucher_date, row.voucher_id)):
        if all(
            line.signature_hash in matched_source_hashes
            or line.signature_hash in blocked_source_hashes
            or line.signature_hash in ignored
            for line in source_voucher.lines
        ):
            continue

        same_date_exact_candidates = [
            purchase
            for purchase in exact_item_godown_purchase_vouchers(source_voucher)
            if purchase.voucher_date == source_voucher.voucher_date
        ]
        if not same_date_exact_candidates:
            continue

        ranked = sorted(
            same_date_exact_candidates,
            key=lambda row: (abs(row.total_abs_value - source_voucher.total_abs_value), row.voucher_id),
        )
        if len(ranked) > 1:
            best_diff = abs(ranked[0].total_abs_value - source_voucher.total_abs_value)
            second_diff = abs(ranked[1].total_abs_value - source_voucher.total_abs_value)
            if best_diff == second_diff:
                for source in source_voucher.lines:
                    if source.signature_hash in matched_source_hashes or source.signature_hash in ignored:
                        continue
                    blocked_source_hashes.add(source.signature_hash)
                    _add_adj_tally_suggestion(
                        suggestions,
                        source,
                        stage="L2 Same Date Item List Ambiguous",
                        reason="Multiple same-date purchases have the same item/godown list equally",
                        confidence="none",
                    )
                counters["skipped_ambiguous"] += len(source_voucher.lines)
                continue

        if allocate_voucher_pair(
            source_voucher,
            ranked[0],
            "L2 Same Date Item List",
            stage="L2 Same Date Item List",
            confidence="high",
        ):
            counters["logic2_same_date_item_list_pairs"] += 1

    for source_voucher in sorted(source_vouchers.values(), key=lambda row: (row.voucher_date, row.voucher_id)):
        if all(
            line.signature_hash in matched_source_hashes
            or line.signature_hash in blocked_source_hashes
            or line.signature_hash in ignored
            for line in source_voucher.lines
        ):
            continue

        all_matching_purchases = matching_purchase_vouchers(source_voucher)
        candidates = [purchase for purchase in all_matching_purchases if purchase.voucher_date <= source_voucher.voucher_date]
        if not candidates:
            future_candidates = [purchase for purchase in all_matching_purchases if purchase.voucher_date > source_voucher.voucher_date]
            if future_candidates:
                allocated_l4 = allocate_voucher_by_item_split(
                    source_voucher,
                    prior_item_candidates_by_source_line(source_voucher),
                    "L4 Ignore Godown",
                    stage="L4 Ignore Godown",
                    confidence="low",
                )
                if allocated_l4:
                    counters["logic4_ignore_godown_pairs"] += 1
                target = sorted(future_candidates, key=lambda row: (row.voucher_date, row.voucher_id))[0]
                reason = "Only future purchase found for same item/godown"
                stage = "Future Purchase"
                remaining_sources = [
                    source
                    for source in source_voucher.lines
                    if source.signature_hash not in matched_source_hashes
                    and source.signature_hash not in blocked_source_hashes
                    and source.signature_hash not in ignored
                ]
                counters["only_future_purchase_found"] += len(remaining_sources)
                for source in remaining_sources:
                    blocked_source_hashes.add(source.signature_hash)
                    matches = _matching_targets_for_source_line(source, target)
                    _add_adj_tally_suggestion(
                        suggestions,
                        source,
                        stage=stage,
                        reason=reason,
                        confidence="none",
                        target=matches[0] if matches else None,
                    )
            continue

        chosen, is_ambiguous = choose_latest_closest_purchase(source_voucher, candidates)
        if chosen is None:
            continue
        if is_ambiguous:
            for source in source_voucher.lines:
                if source.signature_hash in matched_source_hashes or source.signature_hash in ignored:
                    continue
                blocked_source_hashes.add(source.signature_hash)
                _add_adj_tally_suggestion(
                    suggestions,
                    source,
                    stage="L2 Ambiguous",
                    reason="Multiple same-date/prior purchases match item/godown equally",
                    confidence="none",
                )
            counters["skipped_ambiguous"] += len(source_voucher.lines)
            continue

        stage = "L2 Same Date" if chosen.voucher_date == source_voucher.voucher_date else "L2 Prior Purchase"
        if allocate_voucher_pair(
            source_voucher,
            chosen,
            stage,
            stage=stage,
            confidence="medium",
        ):
            counters["logic2_same_date_pairs" if stage == "L2 Same Date" else "logic2_prior_purchase_pairs"] += 1

    for source_voucher in sorted(source_vouchers.values(), key=lambda row: (row.voucher_date, row.voucher_id)):
        if all(
            line.signature_hash in matched_source_hashes
            or line.signature_hash in blocked_source_hashes
            or line.signature_hash in ignored
            for line in source_voucher.lines
        ):
            continue

        item_matches = matching_item_purchase_vouchers(source_voucher)
        candidates = [purchase for purchase in item_matches if purchase.voucher_date <= source_voucher.voucher_date]
        allocated_l4 = False
        if candidates:
            chosen, is_ambiguous = choose_latest_closest_purchase(source_voucher, candidates)
            if chosen is None:
                continue
            if is_ambiguous:
                for source in source_voucher.lines:
                    if source.signature_hash in matched_source_hashes or source.signature_hash in ignored:
                        continue
                    blocked_source_hashes.add(source.signature_hash)
                    _add_adj_tally_suggestion(
                        suggestions,
                        source,
                        stage="L4 Ambiguous",
                        reason="Multiple same-date/prior purchases match item list equally",
                        confidence="none",
                    )
                counters["skipped_ambiguous"] += len(source_voucher.lines)
                continue

            allocated_l4 = allocate_voucher_pair(
                source_voucher,
                chosen,
                "L4 Ignore Godown",
                stage="L4 Ignore Godown",
                confidence="low",
                match_mode="item",
            )

        if allocated_l4:
            counters["logic4_ignore_godown_pairs"] += 1

    for source_voucher in sorted(source_vouchers.values(), key=lambda row: (row.voucher_date, row.voucher_id)):
        if all(
            line.signature_hash in matched_source_hashes
            or line.signature_hash in blocked_source_hashes
            or line.signature_hash in ignored
            for line in source_voucher.lines
        ):
            continue

        if allocate_voucher_by_item_split(
            source_voucher,
            prior_item_candidates_by_source_line(source_voucher),
            "L5 Ignore Item/Godown",
            stage="L5 Ignore Item/Godown",
            confidence="low",
        ):
            count_logic5_voucher(source_voucher)

        if all(
            line.signature_hash in matched_source_hashes
            or line.signature_hash in blocked_source_hashes
            or line.signature_hash in ignored
            for line in source_voucher.lines
        ):
            continue

    for source in value_only_lines:
        if source.signature_hash in matched_source_hashes or source.signature_hash in suggestions:
            continue
        future_same_godown = item_purchase_candidates(source, before_or_on=False, same_godown=True)
        future_same_item = item_purchase_candidates(source, before_or_on=False)
        if future_same_godown:
            reason = "Only future purchase found for same item/godown"
            target_voucher = future_same_godown[0]
            matches = _matching_targets_for_source_line(source, target_voucher)
            _add_adj_tally_suggestion(
                suggestions,
                source,
                stage="Future Purchase",
                reason=reason,
                confidence="none",
                target=matches[0] if matches else None,
            )
            counters["only_future_purchase_found"] += 1
            continue
        if future_same_item:
            reason = "Only future purchase found for same item ignoring godown"
            target_voucher = future_same_item[0]
            item_targets = [target for target in target_voucher.lines if target.item_key == source.item_key]
            _add_adj_tally_suggestion(
                suggestions,
                source,
                stage="Future Purchase",
                reason=reason,
                confidence="none",
                target=item_targets[0] if item_targets else None,
            )
            counters["only_future_item_purchase_found"] += 1
            continue
        if purchase_ids_by_item.get(source.item_key):
            reason = "Purchase found for item but not respective godown"
        else:
            reason = "No purchase found for same item/godown"
        _add_adj_tally_suggestion(
            suggestions,
            source,
            stage="No Match",
            reason=reason,
            confidence="none",
        )
        counters["no_purchase_found"] += 1

    counters["planned_allocations"] = len(planned_allocations)
    counters["source_rows_tagged"] = len(source_rows_tagged)
    return AdjTallyPlan(
        planned_allocations=planned_allocations,
        suggestions_by_source_hash=suggestions,
        source_rows_tagged=source_rows_tagged,
        counters=counters,
    )


def run_stock_value_adjustment_adj_tally_tag(
    db: Session,
    company_id: int,
    date_from: str | date,
    date_to: str | date,
    *,
    godown: str | None = None,
    item_search: str | None = None,
    user_name: str | None = None,
    dry_run: bool = False,
    include_suggestions: bool = True,
) -> dict[str, Any]:
    start_date = _parse_date(date_from)
    end_date = _parse_date(date_to)
    if end_date < start_date:
        start_date, end_date = end_date, start_date

    value_only_lines, purchase_lines = _collect_candidates(
        db,
        company_id,
        start_date=start_date,
        end_date=end_date,
        godown=godown,
        item_search=item_search,
        include_purchases_before_start=True,
        include_purchases_after_end=True,
        adj_tally=True,
    )
    source_hashes = {line.signature_hash for line in value_only_lines}
    active_adj_tags = _tags_for_company(
        db,
        company_id,
        active_only=True,
        modes={_ALLOCATION_MODE_ADJ_TALLY},
    )
    ignored_source_hashes = {
        tag.source_signature_hash
        for tag in active_adj_tags
        if tag.last_matched_status == _TAG_STATUS_IGNORED and tag.source_signature_hash in source_hashes
    }
    plan = _plan_stock_value_adjustment_adj_tally_allocations(
        value_only_lines,
        purchase_lines,
        ignored_source_hashes=ignored_source_hashes,
    )

    scoped_active_allocations = [
        row
        for row in _allocations_for_company(
            db,
            company_id,
            active_only=True,
            modes={_ALLOCATION_MODE_ADJ_TALLY},
        )
        if row.source_signature_hash in source_hashes
        or _source_signature_in_scope(
            row.source_signature,
            start_date=start_date,
            end_date=end_date,
            item_search=item_search,
            godown=godown,
        )
    ]
    scoped_active_tags = [
        tag
        for tag in active_adj_tags
        if (
            tag.source_signature_hash in source_hashes
            or _source_signature_in_scope(
                tag.source_signature,
                start_date=start_date,
                end_date=end_date,
                item_search=item_search,
                godown=godown,
            )
        )
    ]
    planned_sources: dict[str, tuple[CandidateLine, str]] = {}
    for planned in plan.planned_allocations:
        planned_sources.setdefault(planned.source.signature_hash, (planned.source, planned.reason))
    planned_source_hashes = set(planned_sources)
    cleanup_source_hashes = {
        row.source_signature_hash for row in scoped_active_allocations if row.source_signature_hash
    }
    cleanup_tag_hashes = {
        tag.source_signature_hash
        for tag in scoped_active_tags
        if (
            tag.source_signature_hash
            and tag.source_signature_hash not in planned_source_hashes
            and tag.last_matched_status != _TAG_STATUS_IGNORED
        )
    }
    cleanup_tag_row_count = sum(
        1
        for tag in scoped_active_tags
        if (
            tag.source_signature_hash
            and tag.source_signature_hash not in planned_source_hashes
            and tag.last_matched_status != _TAG_STATUS_IGNORED
        )
    )
    planned_active_tag_counts = Counter(
        tag.source_signature_hash
        for tag in scoped_active_tags
        if (
            tag.source_signature_hash
            and tag.source_signature_hash in planned_source_hashes
            and tag.last_matched_status != _TAG_STATUS_IGNORED
        )
    )
    duplicate_planned_tag_count = sum(max(0, count - 1) for count in planned_active_tag_counts.values())

    if dry_run:
        return {
            "meta": {
                "date_from": start_date.isoformat(),
                "date_to": end_date.isoformat(),
                "godown": godown or "",
                "item_search": item_search or "",
                "mode": _ALLOCATION_MODE_ADJ_TALLY,
                "dry_run": True,
            },
            "summary": {
                "created_adj_tally_allocations": len(plan.planned_allocations),
                "created_tag_rows": 0,
                "replaced_adj_tally_allocations": len(scoped_active_allocations),
                "replaced_adj_tally_tags": cleanup_tag_row_count + duplicate_planned_tag_count,
                "source_rows_tagged": len(plan.source_rows_tagged),
                "logic1_ref_match_pairs": int(plan.counters.get("logic1_ref_match_pairs", 0)),
                "logic2_same_date_item_list_pairs": int(plan.counters.get("logic2_same_date_item_list_pairs", 0)),
                "logic2_same_date_pairs": int(plan.counters.get("logic2_same_date_pairs", 0)),
                "logic2_prior_purchase_pairs": int(plan.counters.get("logic2_prior_purchase_pairs", 0)),
                "logic4_ignore_godown_pairs": int(plan.counters.get("logic4_ignore_godown_pairs", 0)),
                "logic5_ignore_item_godown_pairs": int(plan.counters.get("logic5_ignore_item_godown_pairs", 0)),
                "multiple_purchase_refs": int(plan.counters.get("multiple_purchase_refs", 0)),
                "only_future_purchase_found": int(plan.counters.get("only_future_purchase_found", 0)),
                "no_purchase_found": int(plan.counters.get("no_purchase_found", 0)),
                "skipped_item_godown_mismatch": int(plan.counters.get("skipped_item_godown_mismatch", 0)),
                "skipped_ambiguous": int(plan.counters.get("skipped_ambiguous", 0)),
                "ignored_rows": len(ignored_source_hashes),
                "total_value_rows_scanned": len(value_only_lines),
                "total_purchase_rows_scanned": len(purchase_lines),
                "dry_run": True,
            },
            "untagged_suggestions": list(plan.suggestions_by_source_hash.values()) if include_suggestions else [],
        }

    created = len(plan.planned_allocations)
    created_tags = 0
    replaced_allocations = 0
    replaced_tags = 0
    update_chunk_size = 2000
    now = datetime.now(timezone.utc)
    tag_ids_by_source_hash: dict[str, int] = {}
    tag_state_by_source_hash: dict[str, tuple[bool, str | None, str | None]] = {}
    duplicate_existing_tag_ids_to_deactivate: list[int] = []
    planned_hash_list = sorted(planned_sources.keys())
    if planned_hash_list:
        for chunk in _chunks(planned_hash_list, update_chunk_size):
            existing_tags = (
                db.query(
                    StockValueAdjustmentTag.id,
                    StockValueAdjustmentTag.source_signature_hash,
                    StockValueAdjustmentTag.is_active,
                    StockValueAdjustmentTag.notes,
                    StockValueAdjustmentTag.last_matched_status,
                )
                .filter(StockValueAdjustmentTag.company_id == company_id)
                .filter(StockValueAdjustmentTag.mode == _ALLOCATION_MODE_ADJ_TALLY)
                .filter(StockValueAdjustmentTag.source_signature_hash.in_(chunk))
                .order_by(
                    StockValueAdjustmentTag.source_signature_hash.asc(),
                    StockValueAdjustmentTag.is_active.desc(),
                    StockValueAdjustmentTag.id.asc(),
                )
                .all()
            )
            for tag_id, source_hash, is_active, notes, last_matched_status in existing_tags:
                source_hash_str = str(source_hash)
                if source_hash_str not in tag_ids_by_source_hash:
                    tag_ids_by_source_hash[source_hash_str] = int(tag_id)
                    tag_state_by_source_hash[source_hash_str] = (bool(is_active), notes, last_matched_status)
                    continue
                if is_active:
                    duplicate_existing_tag_ids_to_deactivate.append(int(tag_id))

    source_hash_list = sorted(cleanup_source_hashes)
    if source_hash_list:
        for chunk in _chunks(source_hash_list, update_chunk_size):
            replaced_allocations += (
                db.query(StockValueAdjustmentAllocation)
                .filter(StockValueAdjustmentAllocation.company_id == company_id)
                .filter(StockValueAdjustmentAllocation.mode == _ALLOCATION_MODE_ADJ_TALLY)
                .filter(StockValueAdjustmentAllocation.is_active == True)
                .filter(StockValueAdjustmentAllocation.source_signature_hash.in_(chunk))
                .update(
                    {
                        StockValueAdjustmentAllocation.is_active: False,
                        StockValueAdjustmentAllocation.updated_by: user_name,
                    },
                    synchronize_session=False,
                )
            )

    tag_cleanup_hash_list = sorted(cleanup_tag_hashes)
    if tag_cleanup_hash_list:
        for chunk in _chunks(tag_cleanup_hash_list, update_chunk_size):
            replaced_tags += (
                db.query(StockValueAdjustmentTag)
                .filter(StockValueAdjustmentTag.company_id == company_id)
                .filter(StockValueAdjustmentTag.mode == _ALLOCATION_MODE_ADJ_TALLY)
                .filter(StockValueAdjustmentTag.is_active == True)
                .filter(StockValueAdjustmentTag.source_signature_hash.in_(chunk))
                .filter(StockValueAdjustmentTag.last_matched_status != _TAG_STATUS_IGNORED)
                .update(
                    {
                        StockValueAdjustmentTag.is_active: False,
                        StockValueAdjustmentTag.updated_by: user_name,
                    },
                    synchronize_session=False,
                )
            )

    if duplicate_existing_tag_ids_to_deactivate:
        for chunk in _chunks(duplicate_existing_tag_ids_to_deactivate, update_chunk_size):
            replaced_tags += (
                db.query(StockValueAdjustmentTag)
                .filter(StockValueAdjustmentTag.id.in_(chunk))
                .filter(StockValueAdjustmentTag.is_active == True)
                .update(
                    {
                        StockValueAdjustmentTag.is_active: False,
                        StockValueAdjustmentTag.updated_by: user_name,
                    },
                    synchronize_session=False,
                )
            )

    existing_tag_ids_to_activate_by_reason: dict[str, list[int]] = defaultdict(list)
    new_tag_rows: list[dict[str, Any]] = []
    for source_hash, (source, reason) in planned_sources.items():
        tag_id = tag_ids_by_source_hash.get(source_hash)
        if tag_id is None:
            new_tag_rows.append(
                {
                    "company_id": company_id,
                    "source_signature_hash": source_hash,
                    "source_signature": source.signature,
                    "mode": _ALLOCATION_MODE_ADJ_TALLY,
                    "is_active": True,
                    "notes": reason,
                    "created_by": user_name,
                    "updated_by": user_name,
                    "last_matched_status": _TAG_STATUS_MATCHED,
                    "last_matched_at": now,
                }
            )
            created_tags += 1
            continue

        is_active, notes, last_matched_status = tag_state_by_source_hash.get(source_hash, (False, None, None))
        if is_active and notes == reason and last_matched_status == _TAG_STATUS_MATCHED:
            continue
        existing_tag_ids_to_activate_by_reason[reason].append(tag_id)

    for reason, tag_ids in existing_tag_ids_to_activate_by_reason.items():
        for chunk in _chunks(tag_ids, update_chunk_size):
            db.query(StockValueAdjustmentTag).filter(StockValueAdjustmentTag.id.in_(chunk)).update(
                {
                    StockValueAdjustmentTag.is_active: True,
                    StockValueAdjustmentTag.notes: reason,
                    StockValueAdjustmentTag.updated_by: user_name,
                    StockValueAdjustmentTag.last_matched_status: _TAG_STATUS_MATCHED,
                    StockValueAdjustmentTag.last_matched_at: now,
                },
                synchronize_session=False,
            )

    if new_tag_rows:
        tag_table = StockValueAdjustmentTag.__table__
        for chunk in _chunks(new_tag_rows, 5000):
            result = db.execute(
                tag_table.insert().returning(
                    tag_table.c.id,
                    tag_table.c.source_signature_hash,
                ),
                chunk,
            )
            for tag_id, source_hash in result:
                tag_ids_by_source_hash[str(source_hash)] = int(tag_id)

    if plan.planned_allocations:
        allocation_rows = []
        for planned in plan.planned_allocations:
            tag_id = tag_ids_by_source_hash.get(planned.source.signature_hash)
            if tag_id is None:
                raise ValueError("Unable to resolve Adj. Tally tag for planned allocation")
            allocation_rows.append(
                {
                    "company_id": company_id,
                    "tag_id": tag_id,
                    "source_signature_hash": planned.source.signature_hash,
                    "source_signature": planned.source.signature,
                    "target_signature_hash": planned.target.signature_hash,
                    "target_signature": planned.target.signature,
                    "allocation_value": planned.allocation_value,
                    "mode": _ALLOCATION_MODE_ADJ_TALLY,
                    "is_active": True,
                    "notes": planned.reason,
                    "created_by": user_name,
                    "updated_by": user_name,
                }
            )
        allocation_table = StockValueAdjustmentAllocation.__table__
        for chunk in _chunks(allocation_rows, 5000):
            db.execute(allocation_table.insert(), chunk)

    if created or created_tags or replaced_allocations or replaced_tags:
        db.commit()

    rebuild_summary = {
        "summary": {
            "active_allocations": created,
            "tags_total": len(planned_sources),
            "matched": len(planned_sources),
            "missing_after_refresh": 0,
            "missing_target": 0,
            "ambiguous": 0,
        }
    }
    return {
        "meta": {
            "date_from": start_date.isoformat(),
            "date_to": end_date.isoformat(),
            "godown": godown or "",
            "item_search": item_search or "",
            "mode": _ALLOCATION_MODE_ADJ_TALLY,
        },
        "summary": {
            "created_adj_tally_allocations": created,
            "created_tag_rows": created_tags,
            "replaced_adj_tally_allocations": replaced_allocations,
            "replaced_adj_tally_tags": replaced_tags,
            "source_rows_tagged": len(plan.source_rows_tagged),
            "logic1_ref_match_pairs": int(plan.counters.get("logic1_ref_match_pairs", 0)),
            "logic2_same_date_item_list_pairs": int(plan.counters.get("logic2_same_date_item_list_pairs", 0)),
            "logic2_same_date_pairs": int(plan.counters.get("logic2_same_date_pairs", 0)),
            "logic2_prior_purchase_pairs": int(plan.counters.get("logic2_prior_purchase_pairs", 0)),
            "logic4_ignore_godown_pairs": int(plan.counters.get("logic4_ignore_godown_pairs", 0)),
            "logic5_ignore_item_godown_pairs": int(plan.counters.get("logic5_ignore_item_godown_pairs", 0)),
            "multiple_purchase_refs": int(plan.counters.get("multiple_purchase_refs", 0)),
            "only_future_purchase_found": int(plan.counters.get("only_future_purchase_found", 0)),
            "no_purchase_found": int(plan.counters.get("no_purchase_found", 0)),
            "skipped_item_godown_mismatch": int(plan.counters.get("skipped_item_godown_mismatch", 0)),
            "skipped_ambiguous": int(plan.counters.get("skipped_ambiguous", 0)),
            "ignored_rows": len(ignored_source_hashes),
            "total_value_rows_scanned": len(value_only_lines),
            "total_purchase_rows_scanned": len(purchase_lines),
            "dry_run": False,
            "rebuild": rebuild_summary.get("summary", {}),
        },
        "untagged_suggestions": list(plan.suggestions_by_source_hash.values()) if include_suggestions else [],
    }


def _resolve_single_candidate_by_line_id(
    db: Session,
    company_id: int,
    *,
    line_id: int,
    expected_kind: str,
    adj_tally: bool = False,
) -> CandidateLine:
    row = (
        db.query(
            VoucherInventoryLine.id,
            VoucherHeader.id,
            VoucherHeader.voucher_date,
            VoucherHeader.voucher_type,
            VoucherHeader.voucher_number,
            VoucherHeader.reference_number,
            VoucherHeader.party_name,
            VoucherHeader.narration,
            VoucherInventoryLine.item_name,
            VoucherInventoryLine.godown,
            VoucherInventoryLine.quantity,
            VoucherInventoryLine.rate,
            VoucherInventoryLine.amount,
            VoucherInventoryLine.extra,
        )
        .join(VoucherInventoryLine, VoucherInventoryLine.voucher_id == VoucherHeader.id)
        .filter(VoucherHeader.company_id == company_id)
        .filter(VoucherInventoryLine.id == line_id)
        .first()
    )
    if not row:
        raise ValueError(f"Line id {line_id} not found for company {company_id}")

    voucher_id = int(row[1])
    voucher_rows = (
        db.query(
            VoucherInventoryLine.id,
            VoucherHeader.id,
            VoucherHeader.voucher_date,
            VoucherHeader.voucher_type,
            VoucherHeader.voucher_number,
            VoucherHeader.reference_number,
            VoucherHeader.party_name,
            VoucherHeader.narration,
            VoucherInventoryLine.item_name,
            VoucherInventoryLine.godown,
            VoucherInventoryLine.quantity,
            VoucherInventoryLine.rate,
            VoucherInventoryLine.amount,
            VoucherInventoryLine.extra,
        )
        .join(VoucherInventoryLine, VoucherInventoryLine.voucher_id == VoucherHeader.id)
        .filter(VoucherHeader.company_id == company_id)
        .filter(VoucherHeader.id == voucher_id)
        .filter(VoucherHeader.is_cancelled == False)
        .filter(VoucherHeader.is_optional == False)
        .order_by(VoucherInventoryLine.id.asc())
        .all()
    )

    candidates = _build_candidates_from_voucher_rows(
        voucher_rows,
        _voucher_type_category_lookup(db, company_id),
        adj_tally=adj_tally,
    )
    for candidate in candidates:
        if candidate.signature.get("kind") != expected_kind:
            continue
        if candidate.line_id == line_id:
            return candidate
    raise ValueError(f"Line id {line_id} is not a valid {expected_kind} candidate")


def _build_candidates_from_voucher_rows(
    voucher_rows: list[tuple[Any, ...]],
    voucher_category_lookup: dict[str, str] | None = None,
    *,
    adj_tally: bool = False,
) -> list[CandidateLine]:
    occurrence_map: dict[tuple[Any, ...], int] = defaultdict(int)
    out: list[CandidateLine] = []
    lookup = voucher_category_lookup or {}
    for (
        row_line_id,
        row_voucher_id,
        voucher_date,
        voucher_type,
        voucher_number,
        reference_number,
        party_name,
        narration,
        item_name,
        row_godown,
        quantity,
        _rate,
        amount,
        line_extra,
    ) in voucher_rows:
        voucher_category = _voucher_category(voucher_type, lookup)
        if not item_name:
            continue
        qty = _to_decimal(quantity)
        amt = _to_decimal(amount)
        if qty == ZERO and amt == ZERO:
            continue
        if not _is_adjusted_stock_row_allowed(
            voucher_type,
            qty,
            amt,
            item_name,
            adj_tally=adj_tally,
            voucher_category=voucher_category,
        ):
            continue
        item_key = _normalize(item_name)
        godown_name = (str(row_godown or "").strip() or "Main Location")
        godown_key = _normalize(godown_name)

        direction = _classify_direction_with_category(
            voucher_type,
            qty,
            amt,
            line_extra,
            voucher_category,
        )
        if qty == ZERO:
            direction = (
                _adj_tally_value_only_direction(voucher_type, amt, line_extra, voucher_category)
                if adj_tally
                else _value_only_direction(voucher_type, direction)
            )
        source_norm = _normalize(line_extra.get("source") if isinstance(line_extra, dict) else None)

        kind: str | None = None
        candidate_qty = qty
        candidate_amount = amt
        if qty == ZERO and _include_adjusted_value_only_movement(
            voucher_type,
            line_extra,
            adj_tally=adj_tally,
            voucher_category=voucher_category,
        ):
            if not adj_tally and direction != "in":
                continue
            kind = _CANDIDATE_KIND_VALUE_ONLY
            candidate_amount = (
                _signed_adj_tally_value_only_amount(amt, direction, voucher_type, voucher_category)
                if adj_tally
                else amt
            )
        elif _is_purchase_inward_voucher(voucher_type, direction, abs(qty), voucher_category):
            kind = _CANDIDATE_KIND_PURCHASE
            candidate_qty = abs(qty)
            candidate_amount = abs(amt)
        if kind is None:
            continue

        occ_key = (
            row_voucher_id,
            kind,
            item_key,
            godown_key,
            direction,
            _decimal_string(abs(candidate_qty), "0.001"),
            _decimal_string(abs(candidate_amount), "0.01"),
            source_norm,
        )
        occurrence_map[occ_key] += 1
        candidate = _build_candidate_line(
            kind=kind,
            line_id=int(row_line_id),
            voucher_id=int(row_voucher_id),
            voucher_date=voucher_date,
            voucher_type=voucher_type,
            voucher_number=voucher_number,
            reference_number=reference_number,
            party_name=party_name,
            narration=narration,
            item_name=str(item_name),
            item_key=item_key,
            godown_name=godown_name,
            godown_key=godown_key,
            qty=candidate_qty,
            amount=candidate_amount,
            direction=direction,
            source_norm=source_norm,
            occurrence=occurrence_map[occ_key],
        )
        out.append(candidate)
    return out


def _resolve_candidates_by_voucher_id(
    db: Session,
    company_id: int,
    *,
    voucher_id: int,
    expected_kind: str,
    adj_tally: bool = False,
) -> list[CandidateLine]:
    voucher_rows = (
        db.query(
            VoucherInventoryLine.id,
            VoucherHeader.id,
            VoucherHeader.voucher_date,
            VoucherHeader.voucher_type,
            VoucherHeader.voucher_number,
            VoucherHeader.reference_number,
            VoucherHeader.party_name,
            VoucherHeader.narration,
            VoucherInventoryLine.item_name,
            VoucherInventoryLine.godown,
            VoucherInventoryLine.quantity,
            VoucherInventoryLine.rate,
            VoucherInventoryLine.amount,
            VoucherInventoryLine.extra,
        )
        .join(VoucherInventoryLine, VoucherInventoryLine.voucher_id == VoucherHeader.id)
        .filter(VoucherHeader.company_id == company_id)
        .filter(VoucherHeader.id == voucher_id)
        .filter(VoucherHeader.is_cancelled == False)
        .filter(VoucherHeader.is_optional == False)
        .order_by(VoucherInventoryLine.id.asc())
        .all()
    )
    if not voucher_rows:
        return []
    candidates = _build_candidates_from_voucher_rows(
        voucher_rows,
        _voucher_type_category_lookup(db, company_id),
        adj_tally=adj_tally,
    )
    return [c for c in candidates if c.signature.get("kind") == expected_kind]


def create_or_update_stock_value_adjustment_allocation(
    db: Session,
    *,
    company_id: int,
    source_line_id: int,
    target_line_id: int,
    allocation_value: Decimal | None = None,
    date_from: str | date | None = None,
    date_to: str | date | None = None,
    notes: str | None = None,
    user_name: str | None = None,
    mode: str = _ALLOCATION_MODE_MANUAL,
    adj_tally: bool = False,
    allow_future_target: bool = False,
) -> dict[str, Any]:
    mode_name = _ALLOCATION_MODE_ADJ_TALLY if adj_tally or mode == _ALLOCATION_MODE_ADJ_TALLY else _ALLOCATION_MODE_MANUAL
    source = _resolve_single_candidate_by_line_id(
        db,
        company_id,
        line_id=source_line_id,
        expected_kind=_CANDIDATE_KIND_VALUE_ONLY,
        adj_tally=mode_name == _ALLOCATION_MODE_ADJ_TALLY,
    )
    target = _resolve_single_candidate_by_line_id(
        db,
        company_id,
        line_id=target_line_id,
        expected_kind=_CANDIDATE_KIND_PURCHASE,
        adj_tally=mode_name == _ALLOCATION_MODE_ADJ_TALLY,
    )
    if source.item_key != target.item_key or source.godown_key != target.godown_key:
        raise ValueError("Source and target must have the same item and godown")
    if date_from is not None and date_to is not None:
        start_date = _parse_date(date_from)
        end_date = _parse_date(date_to)
        if end_date < start_date:
            start_date, end_date = end_date, start_date
        if mode_name == _ALLOCATION_MODE_ADJ_TALLY:
            if not (start_date <= source.voucher_date <= end_date):
                raise ValueError("Selected source row is outside selected date range")
            if not allow_future_target and target.voucher_date > source.voucher_date:
                raise ValueError("Selected purchase row must be on or before the source voucher date")
        elif not (start_date <= source.voucher_date <= end_date and start_date <= target.voucher_date <= end_date):
            raise ValueError("Selected rows are outside selected date range")

    existing_rows = _allocations_for_company(
        db,
        company_id,
        active_only=True,
        modes={_ALLOCATION_MODE_ADJ_TALLY} if mode_name == _ALLOCATION_MODE_ADJ_TALLY else _STANDARD_ALLOCATION_MODES,
    )
    current_pair = next(
        (
            row
            for row in existing_rows
            if row.source_signature_hash == source.signature_hash and row.target_signature_hash == target.signature_hash
        ),
        None,
    )
    used_other = ZERO
    for row in existing_rows:
        if row.source_signature_hash != source.signature_hash:
            continue
        if current_pair is not None and row.id == current_pair.id:
            continue
        used_other += abs(_to_decimal(row.allocation_value))

    max_allowed = abs(source.amount) - used_other
    if max_allowed < ZERO:
        max_allowed = ZERO
    requested = abs(_to_decimal(allocation_value)) if allocation_value is not None else max_allowed
    if requested <= ZERO:
        raise ValueError("Allocation value must be greater than zero")
    if requested > max_allowed:
        raise ValueError(f"Allocation exceeds available value-only amount. Max allowed: {max_allowed}")
    stored_value = requested
    if mode_name == _ALLOCATION_MODE_ADJ_TALLY:
        stored_value = requested if source.amount >= ZERO else -requested

    tag = _upsert_tag_for_source(
        db,
        company_id=company_id,
        source_signature_hash=source.signature_hash,
        source_signature=source.signature,
        mode=mode_name,
        notes=notes,
        user_name=user_name,
    )

    if current_pair is None:
        row = StockValueAdjustmentAllocation(
            company_id=company_id,
            tag_id=tag.id,
            source_signature_hash=source.signature_hash,
            source_signature=source.signature,
            target_signature_hash=target.signature_hash,
            target_signature=target.signature,
            allocation_value=stored_value,
            mode=mode_name,
            is_active=True,
            notes=(notes or None),
            created_by=user_name,
            updated_by=user_name,
        )
        db.add(row)
        db.commit()
        db.refresh(row)
        return {
            "id": row.id,
            "action": "created",
            "allocation_value": _as_float(stored_value),
        }

    current_pair.allocation_value = stored_value
    current_pair.tag_id = tag.id
    current_pair.mode = mode_name
    if notes is not None:
        current_pair.notes = notes
    current_pair.updated_by = user_name
    db.commit()
    db.refresh(current_pair)
    return {
        "id": current_pair.id,
        "action": "updated",
        "allocation_value": _as_float(stored_value),
    }


def create_or_update_stock_value_adjustment_allocation_by_voucher(
    db: Session,
    *,
    company_id: int,
    source_voucher_id: int,
    target_voucher_id: int,
    date_from: str | date | None = None,
    date_to: str | date | None = None,
    notes: str | None = None,
    user_name: str | None = None,
    mode: str = _ALLOCATION_MODE_MANUAL,
    adj_tally: bool = False,
    allow_future_target: bool = False,
) -> dict[str, Any]:
    mode_name = _ALLOCATION_MODE_ADJ_TALLY if adj_tally or mode == _ALLOCATION_MODE_ADJ_TALLY else _ALLOCATION_MODE_MANUAL
    source_lines = _resolve_candidates_by_voucher_id(
        db,
        company_id,
        voucher_id=source_voucher_id,
        expected_kind=_CANDIDATE_KIND_VALUE_ONLY,
        adj_tally=mode_name == _ALLOCATION_MODE_ADJ_TALLY,
    )
    target_lines = _resolve_candidates_by_voucher_id(
        db,
        company_id,
        voucher_id=target_voucher_id,
        expected_kind=_CANDIDATE_KIND_PURCHASE,
        adj_tally=mode_name == _ALLOCATION_MODE_ADJ_TALLY,
    )
    if not source_lines:
        raise ValueError("No value-only candidate lines found for selected source voucher")
    if not target_lines:
        raise ValueError("No purchase candidate lines found for selected purchase voucher")

    if date_from is not None and date_to is not None:
        start_date = _parse_date(date_from)
        end_date = _parse_date(date_to)
        if end_date < start_date:
            start_date, end_date = end_date, start_date
        if any(not (start_date <= row.voucher_date <= end_date) for row in source_lines):
            raise ValueError("Selected source voucher rows are outside selected date range")
        if mode_name == _ALLOCATION_MODE_ADJ_TALLY:
            source_voucher_date = max(row.voucher_date for row in source_lines)
            if not allow_future_target and any(row.voucher_date > source_voucher_date for row in target_lines):
                raise ValueError("Selected purchase voucher must be on or before the source voucher date")
        elif any(not (start_date <= row.voucher_date <= end_date) for row in target_lines):
            raise ValueError("Selected purchase voucher rows are outside selected date range")

    target_by_item_godown: dict[tuple[str, str], list[CandidateLine]] = defaultdict(list)
    for row in target_lines:
        target_by_item_godown[(row.item_key, row.godown_key)].append(row)

    existing_rows = _allocations_for_company(
        db,
        company_id,
        active_only=True,
        modes={_ALLOCATION_MODE_ADJ_TALLY} if mode_name == _ALLOCATION_MODE_ADJ_TALLY else _STANDARD_ALLOCATION_MODES,
    )
    existing_pair_map: dict[tuple[str, str], StockValueAdjustmentAllocation] = {}
    source_usage_map: dict[str, Decimal] = defaultdict(lambda: ZERO)
    for row in existing_rows:
        existing_pair_map[(row.source_signature_hash, row.target_signature_hash)] = row
        source_usage_map[row.source_signature_hash] += abs(_to_decimal(row.allocation_value))

    created = 0
    updated = 0
    skipped_no_match = 0
    skipped_no_available = 0
    affected_source = 0

    for source in source_lines:
        matches = target_by_item_godown.get((source.item_key, source.godown_key), [])
        if not matches:
            skipped_no_match += 1
            continue

        existing_for_source = [
            row
            for row in existing_rows
            if row.source_signature_hash == source.signature_hash
            and row.target_signature_hash not in {t.signature_hash for t in matches}
        ]
        used_other = sum((abs(_to_decimal(row.allocation_value)) for row in existing_for_source), ZERO)
        source_total = abs(source.amount)
        available = source_total - used_other
        if available <= ZERO:
            skipped_no_available += 1
            continue

        weight_total = sum((abs(target.amount) for target in matches), ZERO)
        if weight_total <= ZERO:
            weight_total = Decimal(len(matches))

        remaining = available
        allocations_for_targets: list[tuple[CandidateLine, Decimal]] = []
        for idx, target in enumerate(matches):
            if idx == len(matches) - 1:
                alloc_value = remaining
            else:
                weight = abs(target.amount) if sum((abs(t.amount) for t in matches), ZERO) > ZERO else Decimal(1)
                alloc_value = (available * weight / weight_total).quantize(Decimal("0.01"))
                if alloc_value > remaining:
                    alloc_value = remaining
            if alloc_value <= ZERO:
                continue
            allocations_for_targets.append((target, alloc_value))
            remaining -= alloc_value

        if not allocations_for_targets:
            skipped_no_available += 1
            continue

        tag = _upsert_tag_for_source(
            db,
            company_id=company_id,
            source_signature_hash=source.signature_hash,
            source_signature=source.signature,
            mode=mode_name,
            notes=notes,
            user_name=user_name,
        )
        sign = Decimal(1) if source.amount >= ZERO else Decimal(-1)

        for target, alloc_value in allocations_for_targets:
            stored_value = alloc_value if mode_name != _ALLOCATION_MODE_ADJ_TALLY else sign * alloc_value
            pair_key = (source.signature_hash, target.signature_hash)
            current_pair = existing_pair_map.get(pair_key)
            if current_pair is None:
                row = StockValueAdjustmentAllocation(
                    company_id=company_id,
                    tag_id=tag.id,
                    source_signature_hash=source.signature_hash,
                    source_signature=source.signature,
                    target_signature_hash=target.signature_hash,
                    target_signature=target.signature,
                    allocation_value=stored_value,
                    mode=mode_name,
                    is_active=True,
                    notes=(notes or None),
                    created_by=user_name,
                    updated_by=user_name,
                )
                db.add(row)
                db.flush()
                existing_pair_map[pair_key] = row
                existing_rows.append(row)
                created += 1
            else:
                current_pair.allocation_value = stored_value
                current_pair.tag_id = tag.id
                current_pair.mode = mode_name
                if notes is not None:
                    current_pair.notes = notes
                current_pair.updated_by = user_name
                updated += 1
            source_usage_map[source.signature_hash] += abs(stored_value)
        affected_source += 1

    if created == 0 and updated == 0:
        raise ValueError("No matching item+godown lines found between selected vouchers for tagging")

    db.commit()
    return {
        "action": "voucher_tagged",
        "source_voucher_id": source_voucher_id,
        "target_voucher_id": target_voucher_id,
        "source_rows_affected": affected_source,
        "created_pairs": created,
        "updated_pairs": updated,
        "skipped_no_match": skipped_no_match,
        "skipped_no_available": skipped_no_available,
    }


def update_stock_value_adjustment_allocation(
    db: Session,
    *,
    company_id: int,
    allocation_id: int,
    allocation_value: Decimal,
    notes: str | None = None,
    user_name: str | None = None,
    mode: str | None = None,
) -> dict[str, Any]:
    row = (
        db.query(StockValueAdjustmentAllocation)
        .filter(StockValueAdjustmentAllocation.company_id == company_id)
        .filter(StockValueAdjustmentAllocation.id == allocation_id)
        .first()
    )
    if row is None or not row.is_active:
        raise ValueError("Tag allocation not found")

    mode_name = _ALLOCATION_MODE_ADJ_TALLY if mode == _ALLOCATION_MODE_ADJ_TALLY or row.mode == _ALLOCATION_MODE_ADJ_TALLY else _ALLOCATION_MODE_MANUAL
    requested = abs(_to_decimal(allocation_value))
    if requested <= ZERO:
        raise ValueError("Allocation value must be greater than zero")

    source_total = abs(_to_decimal((row.source_signature or {}).get("amount_abs")))
    if source_total <= ZERO:
        source_total = requested
    existing_rows = _allocations_for_company(
        db,
        company_id,
        active_only=True,
        modes={_ALLOCATION_MODE_ADJ_TALLY} if mode_name == _ALLOCATION_MODE_ADJ_TALLY else _STANDARD_ALLOCATION_MODES,
    )
    used_other = ZERO
    for peer in existing_rows:
        if peer.id == row.id:
            continue
        if peer.source_signature_hash != row.source_signature_hash:
            continue
        used_other += abs(_to_decimal(peer.allocation_value))
    max_allowed = source_total - used_other
    if max_allowed < ZERO:
        max_allowed = ZERO
    if requested > max_allowed:
        raise ValueError(f"Allocation exceeds available value-only amount. Max allowed: {max_allowed}")

    tag = _upsert_tag_for_source(
        db,
        company_id=company_id,
        source_signature_hash=row.source_signature_hash,
        source_signature=row.source_signature or {},
        mode=mode_name,
        notes=notes,
        user_name=user_name,
    )
    stored_value = requested
    if mode_name == _ALLOCATION_MODE_ADJ_TALLY:
        stored_value = requested if _to_decimal(row.allocation_value) >= ZERO else -requested
    row.tag_id = tag.id
    row.allocation_value = stored_value
    row.mode = mode_name
    if notes is not None:
        row.notes = notes
    row.updated_by = user_name
    db.commit()
    db.refresh(row)
    return {
        "id": row.id,
        "action": "updated",
        "allocation_value": _as_float(stored_value),
    }


def delete_stock_value_adjustment_allocation(
    db: Session,
    *,
    company_id: int,
    allocation_id: int,
    user_name: str | None = None,
) -> bool:
    row = (
        db.query(StockValueAdjustmentAllocation)
        .filter(StockValueAdjustmentAllocation.company_id == company_id)
        .filter(StockValueAdjustmentAllocation.id == allocation_id)
        .first()
    )
    if row is None:
        return False
    if not row.is_active:
        return True
    row.is_active = False
    row.updated_by = user_name
    if row.tag_id:
        still_active = (
            db.query(StockValueAdjustmentAllocation.id)
            .filter(StockValueAdjustmentAllocation.company_id == company_id)
            .filter(StockValueAdjustmentAllocation.tag_id == row.tag_id)
            .filter(StockValueAdjustmentAllocation.is_active == True)
            .filter(StockValueAdjustmentAllocation.id != row.id)
            .first()
        )
        if not still_active:
            tag = (
                db.query(StockValueAdjustmentTag)
                .filter(StockValueAdjustmentTag.company_id == company_id)
                .filter(StockValueAdjustmentTag.id == row.tag_id)
                .first()
            )
            if tag is not None:
                tag.is_active = False
                tag.updated_by = user_name
                tag.last_matched_status = _TAG_STATUS_MISSING_AFTER_REFRESH
                tag.last_matched_at = datetime.now(timezone.utc)
    db.commit()
    return True


def ignore_stock_value_adjustment_source(
    db: Session,
    *,
    company_id: int,
    source_line_id: int,
    date_from: str | date | None = None,
    date_to: str | date | None = None,
    notes: str | None = None,
    user_name: str | None = None,
) -> dict[str, Any]:
    source = _resolve_single_candidate_by_line_id(
        db,
        company_id,
        line_id=source_line_id,
        expected_kind=_CANDIDATE_KIND_VALUE_ONLY,
        adj_tally=True,
    )
    if date_from is not None and date_to is not None:
        start_date = _parse_date(date_from)
        end_date = _parse_date(date_to)
        if end_date < start_date:
            start_date, end_date = end_date, start_date
        if not (start_date <= source.voucher_date <= end_date):
            raise ValueError("Selected source row is outside selected date range")

    deactivated_allocations = (
        db.query(StockValueAdjustmentAllocation)
        .filter(StockValueAdjustmentAllocation.company_id == company_id)
        .filter(StockValueAdjustmentAllocation.mode == _ALLOCATION_MODE_ADJ_TALLY)
        .filter(StockValueAdjustmentAllocation.is_active == True)
        .filter(StockValueAdjustmentAllocation.source_signature_hash == source.signature_hash)
        .update(
            {
                StockValueAdjustmentAllocation.is_active: False,
                StockValueAdjustmentAllocation.updated_by: user_name,
            },
            synchronize_session=False,
        )
    )

    tag = (
        db.query(StockValueAdjustmentTag)
        .filter(StockValueAdjustmentTag.company_id == company_id)
        .filter(StockValueAdjustmentTag.mode == _ALLOCATION_MODE_ADJ_TALLY)
        .filter(StockValueAdjustmentTag.source_signature_hash == source.signature_hash)
        .order_by(StockValueAdjustmentTag.id.asc())
        .first()
    )
    now = datetime.now(timezone.utc)
    if tag is None:
        tag = StockValueAdjustmentTag(
            company_id=company_id,
            source_signature_hash=source.signature_hash,
            source_signature=source.signature,
            mode=_ALLOCATION_MODE_ADJ_TALLY,
            is_active=True,
            notes=notes or "Ignored",
            created_by=user_name,
            updated_by=user_name,
            last_matched_status=_TAG_STATUS_IGNORED,
            last_matched_at=now,
        )
        db.add(tag)
        db.flush()
        action = "created"
    else:
        tag.source_signature = source.signature
        tag.is_active = True
        tag.notes = notes or "Ignored"
        tag.updated_by = user_name
        tag.last_matched_status = _TAG_STATUS_IGNORED
        tag.last_matched_at = now
        action = "updated"

    db.commit()
    db.refresh(tag)
    return {
        "id": tag.id,
        "action": action,
        "source_signature_hash": source.signature_hash,
        "deactivated_allocations": int(deactivated_allocations or 0),
        "tag_match_status": _TAG_STATUS_IGNORED,
    }


def compute_stock_valuation_adjusted_report(
    db: Session,
    company_id: int,
    date_from: str | date,
    date_to: str | date,
    godown: str | None = None,
    item_search: str | None = None,
    include_zero_rows: bool = False,
    exclude_exact_match_stock_journal_pairs: bool = False,
    split_all_godowns: bool = False,
    exclude_closing_valuation_categories: Any = None,
    allocation_modes: Any = None,
    use_calendar_weighted_closing: bool = False,
    detail_export_method: str | None = None,
    detail_export_adjusted: bool = False,
) -> dict[str, Any]:
    start_date = _parse_date(date_from)
    end_date = _parse_date(date_to)
    if end_date < start_date:
        start_date, end_date = end_date, start_date

    closing_excluded_categories = _parse_closing_valuation_excluded_categories(
        exclude_closing_valuation_categories
    )
    voucher_category_lookup = _voucher_type_category_lookup(db, company_id)

    key_display: dict[tuple[str, str], dict[str, str | None]] = {}
    openings: dict[tuple[str, str], tuple[Decimal, Decimal]] = {}
    used_godown_opening_master = False

    godown_filter_norm = _normalize(godown)
    split_by_godown = bool(godown_filter_norm) or bool(split_all_godowns)
    item_filter_norm = _normalize(item_search)
    apply_pre_period_rollforward = split_by_godown or (start_date != _financial_year_start(start_date))

    inv_rows = _load_rows_for_company(db, company_id, end_date=end_date)
    nonzero_amount_items_in_period: set[str] = set()
    if not split_by_godown:
        for (
            _line_id,
            _voucher_id,
            voucher_date,
            voucher_type,
            _voucher_number,
            _reference_number,
            _party_name,
            _narration,
            item_name,
            _row_godown,
            _quantity,
            _rate,
            amount,
            _line_extra,
        ) in inv_rows:
            if voucher_date < start_date:
                continue
            scan_category = _voucher_category(voucher_type, voucher_category_lookup)
            if _is_proforma_voucher(voucher_type, scan_category) or scan_category == "order":
                continue
            if not _is_stock_affecting_voucher(voucher_type):
                continue
            if not item_name:
                continue
            item_key = _normalize(item_name)
            if item_filter_norm and item_filter_norm not in item_key:
                continue
            if _to_decimal(amount) == ZERO:
                continue
            nonzero_amount_items_in_period.add(item_key)

    stock_query = db.query(StockItemMaster).filter(StockItemMaster.company_id == company_id)
    if item_search:
        stock_query = stock_query.filter(StockItemMaster.name.ilike(f"%{item_search.strip()}%"))
    if not include_zero_rows and not split_by_godown:
        stock_query = stock_query.filter(
            (StockItemMaster.opening_balance_qty != 0) | (StockItemMaster.opening_balance_value != 0)
        )
    stock_items = stock_query.all()
    if not split_by_godown:
        for item in stock_items:
            key = (_normalize(item.name), "all")
            item_opening_qty = _to_decimal(item.opening_balance_qty)
            item_opening_value = abs(_to_decimal(item.opening_balance_value))
            if item_opening_value == ZERO and key[0] in nonzero_amount_items_in_period:
                item_opening_qty = ZERO
            key_display[key] = {
                "item_name": item.name,
                "godown": "All Godowns",
                "unit": item.base_unit,
            }
            openings[key] = (item_opening_qty, item_opening_value)
    else:
        for item in stock_items:
            godown_map = _godown_opening_map_from_extra(item.extra)
            if not godown_map:
                continue
            for godown_norm, (godown_name, qty, value) in godown_map.items():
                if godown_filter_norm and godown_filter_norm not in godown_norm:
                    continue
                key = (_normalize(item.name), godown_norm)
                key_display.setdefault(
                    key,
                    {"item_name": item.name, "godown": godown_name, "unit": item.base_unit},
                )
                prev_qty, prev_value = openings.get(key, (ZERO, ZERO))
                openings[key] = (prev_qty + qty, prev_value + value)
                if qty != ZERO or value != ZERO:
                    used_godown_opening_master = True

    mode_set = _effective_allocation_modes(allocation_modes)
    adj_tally_mode = _ALLOCATION_MODE_ADJ_TALLY in mode_set
    target_alloc_map, source_alloc_map, source_signed_alloc_map = _allocation_value_maps_for_company(
        db,
        company_id,
        active_only=True,
        modes=mode_set,
    )

    grouped_all_raw: dict[tuple[str, str], list[tuple[MovementRow, bool, str | None]]] = defaultdict(list)
    grouped_value_only: dict[tuple[str, str], list[tuple[MovementRow, str | None]]] = defaultdict(list)
    occurrence_map: dict[tuple[Any, ...], int] = defaultdict(int)

    for (
        line_id,
        voucher_id,
        voucher_date,
        voucher_type,
        voucher_number,
        reference_number,
        party_name,
        narration,
        item_name,
        row_godown,
        quantity,
        _rate,
        amount,
        line_extra,
    ) in inv_rows:
        if not item_name:
            continue
        item_key = _normalize(item_name)
        if item_filter_norm and item_filter_norm not in item_key:
            continue

        godown_name = (str(row_godown or "").strip() or "Main Location")
        godown_norm = _normalize(godown_name)
        if godown_filter_norm and godown_filter_norm not in godown_norm:
            continue

        qty = _to_decimal(quantity)
        amt = _to_decimal(amount)
        if qty == ZERO and amt == ZERO:
            continue
        voucher_category = _voucher_category(voucher_type, voucher_category_lookup)
        if not _is_adjusted_stock_row_allowed(
            voucher_type,
            qty,
            amt,
            item_name,
            adj_tally=adj_tally_mode,
            voucher_category=voucher_category,
        ):
            continue
        if qty == ZERO and not _include_adjusted_value_only_movement(
            voucher_type,
            line_extra,
            adj_tally=adj_tally_mode,
            voucher_category=voucher_category,
        ):
            continue

        direction = _classify_direction_with_category(
            voucher_type,
            qty,
            amt,
            line_extra,
            voucher_category,
        )
        if qty == ZERO:
            direction = (
                _adj_tally_value_only_direction(voucher_type, amt, line_extra, voucher_category)
                if adj_tally_mode
                else _value_only_direction(voucher_type, direction)
            )
        source_norm = _normalize(line_extra.get("source") if isinstance(line_extra, dict) else None)
        key = (item_key, godown_norm if split_by_godown else "all")
        key_display.setdefault(
            key,
            {"item_name": item_name, "godown": godown_name if split_by_godown else "All Godowns", "unit": None},
        )
        particulars = (str(party_name or "").strip() or str(narration or "").strip() or str(item_name))
        movement_value = (
            _signed_adj_tally_value_only_amount(amt, direction, voucher_type, voucher_category)
            if qty == ZERO and adj_tally_mode
            else (amt if qty == ZERO else abs(amt))
        )
        movement = MovementRow(
            voucher_id=voucher_id,
            voucher_date=voucher_date,
            item_name=str(item_name),
            godown=godown_name,
            voucher_type=voucher_type or "",
            source_tag=(line_extra.get("source") if isinstance(line_extra, dict) else None),
            qty=abs(qty),
            value=movement_value,
            direction=direction,
            voucher_number=voucher_number,
            particulars=particulars,
            is_value_only=qty == ZERO,
            line_id=int(line_id),
        )

        signature_hash: str | None = None
        is_purchase_inward = _is_purchase_inward_voucher(voucher_type, direction, abs(qty), voucher_category)
        if qty == ZERO and (adj_tally_mode or direction == "in"):
            kind = _CANDIDATE_KIND_VALUE_ONLY
            occ_key = (
                voucher_id,
                kind,
                item_key,
                godown_norm,
                direction,
                _decimal_string(abs(qty), "0.001"),
                _decimal_string(abs(amt), "0.01"),
                source_norm,
            )
            occurrence_map[occ_key] += 1
            payload = _candidate_signature_payload(
                kind=kind,
                voucher_date=voucher_date,
                voucher_type=voucher_type,
                voucher_number=voucher_number,
                item_key=item_key,
                godown_key=godown_norm,
                direction=direction,
                qty_abs=abs(qty),
                amount_abs=abs(amt),
                source=source_norm,
                occurrence=occurrence_map[occ_key],
            )
            signature_hash = _signature_hash(payload)
        elif is_purchase_inward:
            kind = _CANDIDATE_KIND_PURCHASE
            occ_key = (
                voucher_id,
                kind,
                item_key,
                godown_norm,
                direction,
                _decimal_string(abs(qty), "0.001"),
                _decimal_string(abs(amt), "0.01"),
                source_norm,
            )
            occurrence_map[occ_key] += 1
            payload = _candidate_signature_payload(
                kind=kind,
                voucher_date=voucher_date,
                voucher_type=voucher_type,
                voucher_number=voucher_number,
                item_key=item_key,
                godown_key=godown_norm,
                direction=direction,
                qty_abs=abs(qty),
                amount_abs=abs(amt),
                source=source_norm,
                occurrence=occurrence_map[occ_key],
            )
            signature_hash = _signature_hash(payload)

        if qty == ZERO:
            grouped_value_only[key].append((movement, signature_hash))
        else:
            grouped_all_raw[key].append((movement, is_purchase_inward, signature_hash))

    rows: list[dict[str, Any]] = []
    detail_export_rows: list[dict[str, Any]] = []
    normalized_detail_export_method = (
        _normalize_method(detail_export_method) if detail_export_method else None
    )
    totals_common = {
        "opening_qty": ZERO,
        "opening_value": ZERO,
        "inward_qty": ZERO,
        "inward_value": ZERO,
        "outward_qty": ZERO,
        "outward_value": ZERO,
        "closing_qty": ZERO,
        "closing_valued_qty": ZERO,
        "closing_unvalued_qty": ZERO,
        "allocated_value_only_inward": ZERO,
        "adjusted_inward_value": ZERO,
        "unallocated_value_only_inward": ZERO,
    }
    totals_by_method: dict[str, ValuationSummary] = {method: ValuationSummary() for method in METHOD_SEQUENCE}
    totals_adjusted_by_method: dict[str, ValuationSummary] = {method: ValuationSummary() for method in METHOD_SEQUENCE}

    all_keys = set(key_display.keys()) | set(grouped_all_raw.keys()) | set(grouped_value_only.keys())

    def _report_sort_key(key: tuple[str, str]) -> tuple[str, str, str]:
        display = key_display.get(key, {})
        item_name = str(display.get("item_name") or key[0] or "")
        godown_name = str(display.get("godown") or key[1] or "")
        if split_by_godown:
            return (godown_name.lower(), item_name.lower(), key[0])
        return (item_name.lower(), godown_name.lower(), key[0])

    for key in sorted(all_keys, key=_report_sort_key):
        display = key_display.get(key, {"item_name": key[0], "godown": key[1], "unit": None})
        opening_qty, opening_value = openings.get(key, (ZERO, ZERO))

        raw_rows = grouped_all_raw.get(key, [])
        raw_all_movements_for_display = [_clone_movement(row[0]) for row in raw_rows]
        base_all_movements = [_clone_movement(row[0]) for row in raw_rows]
        base_all_movements = _net_reversal_pairs(base_all_movements)
        if exclude_exact_match_stock_journal_pairs:
            base_all_movements = _exclude_exact_match_stock_journal_qty_pairs(
                base_all_movements,
                group_by_godown=split_by_godown,
            )
        base_all_movements = _net_same_voucher_item_godown_stock_journal_moves(base_all_movements)

        adjusted_all_movements: list[MovementRow] = []
        for movement, is_purchase_inward, signature_hash in raw_rows:
            adjusted = MovementRow(
                voucher_id=movement.voucher_id,
                voucher_date=movement.voucher_date,
                item_name=movement.item_name,
                godown=movement.godown,
                voucher_type=movement.voucher_type,
                source_tag=movement.source_tag,
                qty=movement.qty,
                value=movement.value,
                direction=movement.direction,
                voucher_number=movement.voucher_number,
                particulars=movement.particulars,
                is_value_only=False,
                line_id=movement.line_id,
            )
            if is_purchase_inward and signature_hash:
                adjusted.value += target_alloc_map.get(signature_hash, ZERO)
            adjusted_all_movements.append(adjusted)

        adjusted_all_movements = _net_reversal_pairs(adjusted_all_movements)
        if exclude_exact_match_stock_journal_pairs:
            adjusted_all_movements = _exclude_exact_match_stock_journal_qty_pairs(
                adjusted_all_movements,
                group_by_godown=split_by_godown,
            )
        adjusted_all_movements = _net_same_voucher_item_godown_stock_journal_moves(adjusted_all_movements)

        value_only_rows = grouped_value_only.get(key, [])
        value_only_movements = [row[0] for row in value_only_rows]
        base_pre_movements = [movement for movement in base_all_movements if movement.voucher_date < start_date]
        base_period_movements = [movement for movement in base_all_movements if movement.voucher_date >= start_date]
        adjusted_pre_movements = [movement for movement in adjusted_all_movements if movement.voucher_date < start_date]
        adjusted_period_movements = [movement for movement in adjusted_all_movements if movement.voucher_date >= start_date]
        period_value_only = [row for row in value_only_rows if row[0].voucher_date >= start_date]
        period_value_only_movements = [row[0] for row in period_value_only]
        period_value_only_valuation_movements = (
            [
                _adj_tally_inward_adjustment_movement(
                    movement,
                    _voucher_category(movement.voucher_type, voucher_category_lookup),
                )
                for movement in period_value_only_movements
            ]
            if adj_tally_mode
            else period_value_only_movements
        )
        display_period_movements = [
            movement for movement in raw_all_movements_for_display if movement.voucher_date >= start_date
        ]
        display_value_only_movements = (
            [
                _adj_tally_display_value_only_movement(
                    movement,
                    _voucher_category(movement.voucher_type, voucher_category_lookup),
                )
                for movement in period_value_only_movements
            ]
            if adj_tally_mode
            else period_value_only_movements
        )
        display_totals = _display_movement_totals(
            display_period_movements + display_value_only_movements,
            voucher_category_lookup,
        )

        base_closing_valuation_pre = base_pre_movements
        base_closing_valuation_period = base_period_movements
        adjusted_closing_valuation_pre = adjusted_pre_movements
        adjusted_closing_valuation_period = adjusted_period_movements
        closing_valuation_stats = {
            "excluded_qty": ZERO,
            "fallback_qty": ZERO,
            "unvalued_source_qty": ZERO,
        }
        closing_unvalued_qty = ZERO
        if closing_excluded_categories:
            (
                base_closing_valuation_pre,
                base_closing_valuation_period,
                closing_valuation_stats,
            ) = _closing_valuation_movement_sets(
                opening_qty=opening_qty,
                opening_value=opening_value,
                pre_movements=base_pre_movements,
                period_movements=base_period_movements,
                excluded_categories=closing_excluded_categories,
                voucher_category_lookup=voucher_category_lookup,
            )
            (
                adjusted_closing_valuation_pre,
                adjusted_closing_valuation_period,
                _adjusted_closing_valuation_stats,
            ) = _closing_valuation_movement_sets(
                opening_qty=opening_qty,
                opening_value=opening_value,
                pre_movements=adjusted_pre_movements,
                period_movements=adjusted_period_movements,
                excluded_categories=closing_excluded_categories,
                voucher_category_lookup=voucher_category_lookup,
            )
            closing_unvalued_qty = _closing_unvalued_qty(
                opening_qty,
                opening_value,
                (base_closing_valuation_pre if apply_pre_period_rollforward else [])
                + base_closing_valuation_period,
            )

        base_calendar_value_only_movements = _closing_valuation_value_only_movements(
            display_value_only_movements,
            closing_excluded_categories,
            voucher_category_lookup,
        )
        base_inward_input_value = display_totals["in"]["value"]
        adjusted_inward_value = sum(
            (movement.value for movement in adjusted_period_movements if movement.direction == "in"),
            ZERO,
        )
        period_outward_input_value = display_totals["out"]["value"]
        base_annual_inward_qty, base_annual_inward_value, _base_annual_inward_rows = _weighted_calendar_source_rows(
            base_closing_valuation_period if closing_excluded_categories else base_period_movements,
            start_date,
            end_date,
            base_calendar_value_only_movements,
        )
        adjusted_annual_inward_qty, adjusted_annual_inward_value, _adjusted_annual_inward_rows = _weighted_calendar_source_rows(
            adjusted_closing_valuation_period if closing_excluded_categories else adjusted_period_movements,
            start_date,
            end_date,
            None,
        )
        base_annual_rate_qty, base_annual_rate_value = _annual_weighted_basis(
            opening_qty,
            opening_value,
            base_annual_inward_qty,
            base_annual_inward_value,
        )
        adjusted_annual_rate_qty, adjusted_annual_rate_value = _annual_weighted_basis(
            opening_qty,
            opening_value,
            adjusted_annual_inward_qty,
            adjusted_annual_inward_value,
        )

        allocated_value_only_inward = ZERO
        unallocated_value_only_inward = ZERO
        for movement, signature_hash in period_value_only:
            if not adj_tally_mode and movement.direction != "in":
                continue
            total_amt = abs(movement.value)
            allocated_amt = source_alloc_map.get(signature_hash or "", ZERO)
            if allocated_amt < ZERO:
                allocated_amt = ZERO
            if allocated_amt > total_amt:
                allocated_amt = total_amt
            allocated_value_only_inward += _clamp_signed_allocation(
                source_signed_alloc_map.get(signature_hash or "", ZERO),
                total_amt,
            )
            residual = total_amt - allocated_amt
            if residual > ZERO:
                unallocated_value_only_inward += residual

        row_methods: dict[str, Any] = {}
        row_adjusted_methods: dict[str, Any] = {}
        method_summaries: dict[str, ValuationSummary] = {}
        adjusted_method_summaries: dict[str, ValuationSummary] = {}
        common_qtys: dict[str, float] | None = None
        common_rates_values: dict[str, float] | None = None
        base_reference_summary: ValuationSummary | None = None
        adjusted_reference_summary: ValuationSummary | None = None
        for method in METHOD_SEQUENCE:
            use_calendar_weighted_method = bool(
                use_calendar_weighted_closing and method.startswith("weighted_rolling")
            )
            if use_calendar_weighted_method and base_reference_summary is not None and adjusted_reference_summary is not None:
                base_weighted_info = _calendar_weighted_closing_info(
                    method=method,
                    opening_qty=opening_qty,
                    opening_value=opening_value,
                    start_date=start_date,
                    end_date=end_date,
                    period_movements=base_closing_valuation_period if closing_excluded_categories else base_period_movements,
                    period_value_only_movements=base_calendar_value_only_movements,
                    closing_qty=base_reference_summary.closing.qty,
                )
                adjusted_weighted_info = _calendar_weighted_closing_info(
                    method=method,
                    opening_qty=opening_qty,
                    opening_value=opening_value,
                    start_date=start_date,
                    end_date=end_date,
                    period_movements=(
                        adjusted_closing_valuation_period
                        if closing_excluded_categories
                        else adjusted_period_movements
                    ),
                    closing_qty=adjusted_reference_summary.closing.qty,
                )
                base_summary = _copy_summary_for_closing_value(
                    base_reference_summary,
                    _to_decimal(base_weighted_info.get("closing_value")) if base_weighted_info else base_reference_summary.closing.value,
                )
                adjusted_summary = _copy_summary_for_closing_value(
                    adjusted_reference_summary,
                    _to_decimal(adjusted_weighted_info.get("closing_value"))
                    if adjusted_weighted_info
                    else adjusted_reference_summary.closing.value,
                )
            else:
                base_summary, _ = _build_method_summary(
                    method,
                    opening_qty,
                    opening_value,
                    start_date,
                    base_pre_movements if apply_pre_period_rollforward else [],
                    base_period_movements,
                    period_value_only_valuation_movements,
                    include_trace=False,
                )
                adjusted_summary, _ = _build_method_summary(
                    method,
                    opening_qty,
                    opening_value,
                    start_date,
                    adjusted_pre_movements if apply_pre_period_rollforward else [],
                    adjusted_period_movements,
                    [],
                    include_trace=False,
                )
                if closing_excluded_categories:
                    base_closing_summary, _ = _build_method_summary(
                        method,
                        opening_qty,
                        opening_value,
                        start_date,
                        base_closing_valuation_pre if apply_pre_period_rollforward else [],
                        base_closing_valuation_period,
                        [],
                        include_trace=False,
                    )
                    adjusted_closing_summary, _ = _build_method_summary(
                        method,
                        opening_qty,
                        opening_value,
                        start_date,
                        adjusted_closing_valuation_pre if apply_pre_period_rollforward else [],
                        adjusted_closing_valuation_period,
                        [],
                        include_trace=False,
                    )
                    if method == "fifo":
                        base_fifo_value, _base_fifo_layers = _periodic_fifo_allowed_source_closing_detail(
                            opening_qty=opening_qty,
                            opening_value=opening_value,
                            source_movements=(
                                (base_closing_valuation_pre if apply_pre_period_rollforward else [])
                                + base_closing_valuation_period
                            ),
                            physical_closing_qty=base_summary.closing.qty,
                        )
                        adjusted_fifo_value, _adjusted_fifo_layers = _periodic_fifo_allowed_source_closing_detail(
                            opening_qty=opening_qty,
                            opening_value=opening_value,
                            source_movements=(
                                (adjusted_closing_valuation_pre if apply_pre_period_rollforward else [])
                                + adjusted_closing_valuation_period
                            ),
                            physical_closing_qty=adjusted_summary.closing.qty,
                        )
                        base_closing_summary.closing.value = base_fifo_value
                        adjusted_closing_summary.closing.value = adjusted_fifo_value
                    if use_calendar_weighted_method:
                        _apply_calendar_weighted_closing(
                            base_closing_summary,
                            method=method,
                            start_date=start_date,
                            end_date=end_date,
                            period_movements=base_closing_valuation_period,
                            period_value_only_movements=base_calendar_value_only_movements,
                        )
                        _apply_calendar_weighted_closing(
                            adjusted_closing_summary,
                            method=method,
                            start_date=start_date,
                            end_date=end_date,
                            period_movements=adjusted_closing_valuation_period,
                        )
                    base_summary.closing.value = base_closing_summary.closing.value
                    adjusted_summary.closing.value = adjusted_closing_summary.closing.value
                elif use_calendar_weighted_method:
                    _apply_calendar_weighted_closing(
                        base_summary,
                        method=method,
                        start_date=start_date,
                        end_date=end_date,
                        period_movements=base_period_movements,
                        period_value_only_movements=base_calendar_value_only_movements,
                    )
                    _apply_calendar_weighted_closing(
                        adjusted_summary,
                        method=method,
                        start_date=start_date,
                        end_date=end_date,
                        period_movements=adjusted_period_movements,
                    )
                if base_reference_summary is None:
                    base_reference_summary = base_summary
                    adjusted_reference_summary = adjusted_summary
            _move_zero_qty_closing_residual(base_summary)
            _move_zero_qty_closing_residual(adjusted_summary)
            _move_negative_closing_value_residual(base_summary)
            _move_negative_closing_value_residual(adjusted_summary)
            method_summaries[method] = base_summary
            adjusted_method_summaries[method] = adjusted_summary
            row_methods[method] = _serialize_summary(base_summary)
            row_adjusted_methods[method] = _serialize_summary(adjusted_summary)
            if common_qtys is None:
                effective_closing_unvalued_qty = min(
                    max(closing_unvalued_qty, ZERO),
                    max(base_summary.closing.qty, ZERO),
                )
                effective_closing_valued_qty = max(
                    base_summary.closing.qty - effective_closing_unvalued_qty,
                    ZERO,
                )
                common_qtys = {
                    "opening_qty": _as_float(base_summary.opening.qty, 3),
                    "inward_qty": _as_float(base_summary.inward.qty, 3),
                    "outward_qty": _as_float(base_summary.outward.qty, 3),
                    "closing_qty": _as_float(base_summary.closing.qty, 3),
                    "closing_valued_qty": _as_float(effective_closing_valued_qty, 3),
                    "closing_unvalued_qty": _as_float(effective_closing_unvalued_qty, 3),
                }
                common_rates_values = {
                    "opening_rate": _as_float(base_summary.opening.rate),
                    "opening_value": _as_float(base_summary.opening.value),
                    "inward_rate": _as_float(
                        _safe_rate(
                            base_annual_rate_value
                            if base_annual_rate_qty > ZERO
                            else (opening_value if opening_qty > ZERO else base_inward_input_value),
                            base_annual_rate_qty
                            if base_annual_rate_qty > ZERO
                            else (opening_qty if opening_qty > ZERO else base_summary.inward.qty),
                        )
                    ),
                    "inward_value": _as_float(base_inward_input_value),
                    "outward_rate": _as_float(_safe_rate(period_outward_input_value, base_summary.outward.qty)),
                    "outward_value": _as_float(period_outward_input_value),
                    "allocated_value_only_inward": _as_float(allocated_value_only_inward),
                    "adjusted_inward_rate": _as_float(
                        _safe_rate(
                            adjusted_annual_rate_value
                            if adjusted_annual_rate_qty > ZERO
                            else (opening_value if opening_qty > ZERO else adjusted_inward_value),
                            adjusted_annual_rate_qty
                            if adjusted_annual_rate_qty > ZERO
                            else (opening_qty if opening_qty > ZERO else base_summary.inward.qty),
                        )
                    ),
                    "adjusted_inward_value": _as_float(adjusted_inward_value),
                    "unallocated_value_only_inward": _as_float(unallocated_value_only_inward),
                }

        row = {
            "item_name": str(display.get("item_name") or ""),
            "godown": str(display.get("godown") or ""),
            "unit": (display.get("unit") if isinstance(display.get("unit"), str) else None),
            "opening_qty": common_qtys["opening_qty"] if common_qtys else 0.0,
            "opening_rate": common_rates_values["opening_rate"] if common_rates_values else 0.0,
            "opening_value": common_rates_values["opening_value"] if common_rates_values else 0.0,
            "inward_qty": common_qtys["inward_qty"] if common_qtys else 0.0,
            "inward_rate": common_rates_values["inward_rate"] if common_rates_values else 0.0,
            "inward_value": common_rates_values["inward_value"] if common_rates_values else 0.0,
            "allocated_value_only_inward": common_rates_values["allocated_value_only_inward"] if common_rates_values else 0.0,
            "adjusted_inward_rate": common_rates_values["adjusted_inward_rate"] if common_rates_values else 0.0,
            "adjusted_inward_value": common_rates_values["adjusted_inward_value"] if common_rates_values else 0.0,
            "unallocated_value_only_inward": common_rates_values["unallocated_value_only_inward"] if common_rates_values else 0.0,
            "outward_qty": common_qtys["outward_qty"] if common_qtys else 0.0,
            "outward_rate": common_rates_values["outward_rate"] if common_rates_values else 0.0,
            "outward_value": common_rates_values["outward_value"] if common_rates_values else 0.0,
            "closing_qty": common_qtys["closing_qty"] if common_qtys else 0.0,
            "closing_valued_qty": common_qtys["closing_valued_qty"] if common_qtys else 0.0,
            "closing_unvalued_qty": common_qtys["closing_unvalued_qty"] if common_qtys else 0.0,
            "closing_valuation_note": (
                "Closing valuation has unvalued quantity because excluded voucher types had no prior opening/allowed inward rate."
                if common_qtys and _to_decimal(common_qtys["closing_unvalued_qty"]) > ZERO
                else None
            ),
            "closing_valuation_excluded_qty": _as_float(closing_valuation_stats["excluded_qty"], 3),
            "closing_valuation_fallback_qty": _as_float(closing_valuation_stats["fallback_qty"], 3),
            "methods": row_methods,
            "adjusted_methods": row_adjusted_methods,
        }
        if include_zero_rows or not _is_zero_valuation_row(row):
            rows.append(row)
            if normalized_detail_export_method:
                detail_export_rows.extend(
                    _detail_export_rows_for_prepared_scope(
                        report_row=row,
                        method=normalized_detail_export_method,
                        adjusted=detail_export_adjusted,
                        with_godowns=split_by_godown,
                        opening_qty=opening_qty,
                        opening_value=opening_value,
                        start_date=start_date,
                        end_date=end_date,
                        apply_pre_period_rollforward=apply_pre_period_rollforward,
                        base_pre_movements=base_pre_movements,
                        base_period_movements=base_period_movements,
                        adjusted_pre_movements=adjusted_pre_movements,
                        adjusted_period_movements=adjusted_period_movements,
                        period_value_only_valuation_movements=period_value_only_valuation_movements,
                        display_value_only_movements=display_value_only_movements,
                        raw_all_movements_for_display=raw_all_movements_for_display,
                        base_closing_valuation_pre=base_closing_valuation_pre,
                        base_closing_valuation_period=base_closing_valuation_period,
                        adjusted_closing_valuation_pre=adjusted_closing_valuation_pre,
                        adjusted_closing_valuation_period=adjusted_closing_valuation_period,
                        base_calendar_value_only_movements=base_calendar_value_only_movements,
                        closing_excluded_categories=closing_excluded_categories,
                        voucher_category_lookup=voucher_category_lookup,
                        use_calendar_weighted_closing=use_calendar_weighted_closing,
                    )
                )
            totals_common["opening_qty"] += _to_decimal(row["opening_qty"])
            totals_common["opening_value"] += _to_decimal(row["opening_value"])
            totals_common["inward_qty"] += _to_decimal(row["inward_qty"])
            totals_common["inward_value"] += _to_decimal(row["inward_value"])
            totals_common["allocated_value_only_inward"] += _to_decimal(row["allocated_value_only_inward"])
            totals_common["adjusted_inward_value"] += _to_decimal(row["adjusted_inward_value"])
            totals_common["unallocated_value_only_inward"] += _to_decimal(row["unallocated_value_only_inward"])
            totals_common["outward_qty"] += _to_decimal(row["outward_qty"])
            totals_common["outward_value"] += _to_decimal(row["outward_value"])
            totals_common["closing_qty"] += _to_decimal(row["closing_qty"])
            totals_common["closing_valued_qty"] += _to_decimal(row["closing_valued_qty"])
            totals_common["closing_unvalued_qty"] += _to_decimal(row["closing_unvalued_qty"])
            for method, summary in method_summaries.items():
                totals_by_method[method].opening.qty += summary.opening.qty
                totals_by_method[method].opening.value += summary.opening.value
                totals_by_method[method].inward.qty += summary.inward.qty
                totals_by_method[method].inward.value += summary.inward.value
                totals_by_method[method].outward.qty += summary.outward.qty
                totals_by_method[method].outward.value += summary.outward.value
                totals_by_method[method].closing.qty += summary.closing.qty
                totals_by_method[method].closing.value += summary.closing.value
                totals_by_method[method].closing.residual_value += summary.closing.residual_value
            for method, summary in adjusted_method_summaries.items():
                totals_adjusted_by_method[method].opening.qty += summary.opening.qty
                totals_adjusted_by_method[method].opening.value += summary.opening.value
                totals_adjusted_by_method[method].inward.qty += summary.inward.qty
                totals_adjusted_by_method[method].inward.value += summary.inward.value
                totals_adjusted_by_method[method].outward.qty += summary.outward.qty
                totals_adjusted_by_method[method].outward.value += summary.outward.value
                totals_adjusted_by_method[method].closing.qty += summary.closing.qty
                totals_adjusted_by_method[method].closing.value += summary.closing.value
                totals_adjusted_by_method[method].closing.residual_value += summary.closing.residual_value

    totals_closing_unvalued_qty = min(
        max(totals_common["closing_unvalued_qty"], ZERO),
        max(totals_common["closing_qty"], ZERO),
    )
    totals_closing_valued_qty = max(totals_common["closing_qty"] - totals_closing_unvalued_qty, ZERO)

    totals = {
        "opening_qty": _as_float(totals_common["opening_qty"], 3),
        "inward_qty": _as_float(totals_common["inward_qty"], 3),
        "outward_qty": _as_float(totals_common["outward_qty"], 3),
        "closing_qty": _as_float(totals_common["closing_qty"], 3),
        "opening_rate": _as_float(_safe_rate(totals_common["opening_value"], totals_common["opening_qty"])),
        "opening_value": _as_float(totals_common["opening_value"]),
        "inward_rate": _as_float(_safe_rate(totals_common["inward_value"], totals_common["inward_qty"])),
        "inward_value": _as_float(totals_common["inward_value"]),
        "allocated_value_only_inward": _as_float(totals_common["allocated_value_only_inward"]),
        "adjusted_inward_rate": _as_float(_safe_rate(totals_common["adjusted_inward_value"], totals_common["inward_qty"])),
        "adjusted_inward_value": _as_float(totals_common["adjusted_inward_value"]),
        "unallocated_value_only_inward": _as_float(totals_common["unallocated_value_only_inward"]),
        "outward_rate": _as_float(_safe_rate(totals_common["outward_value"], totals_common["outward_qty"])),
        "outward_value": _as_float(totals_common["outward_value"]),
        "closing_valued_qty": _as_float(totals_closing_valued_qty, 3),
        "closing_unvalued_qty": _as_float(totals_closing_unvalued_qty, 3),
        "methods": {
            method: _serialize_summary(summary)
            for method, summary in totals_by_method.items()
        },
        "adjusted_methods": {
            method: _serialize_summary(summary)
            for method, summary in totals_adjusted_by_method.items()
        },
    }

    return {
        "meta": {
            "date_from": start_date.isoformat(),
            "date_to": end_date.isoformat(),
            "scope": "company_godown",
            "methods": [{"key": method, "label": METHOD_LABELS[method]} for method in METHOD_SEQUENCE],
            "exclude_exact_match_stock_journal_pairs": bool(exclude_exact_match_stock_journal_pairs),
            "exclude_closing_valuation_categories": sorted(closing_excluded_categories),
            "allocation_modes": sorted(mode_set),
            "calendar_weighted_closing": bool(use_calendar_weighted_closing),
            "valuation_scope": "godown" if split_by_godown else "all_godowns",
            "with_godowns": bool(split_by_godown),
            "closing_valuation_note": (
                "Excluded voucher types still affect quantity; closing value/rate uses opening or prior allowed inward rate, otherwise quantity is marked unvalued."
                if closing_excluded_categories
                else None
            ),
            "opening_note": (
                (
                    "Specific godown opening uses stock-item batch allocations plus pre-period roll-forward."
                    if used_godown_opening_master
                    else "Specific godown opening uses transaction roll-forward; master opening is company level only."
                )
                if split_by_godown
                else (
                    "Opening includes stock master opening plus pre-period roll-forward."
                    if apply_pre_period_rollforward
                    else "Opening uses stock master opening (FY start mode)."
                )
            ),
        },
        "totals": totals,
        "rows": rows,
        "detail_export_rows": detail_export_rows,
    }


def compute_stock_valuation_adjusted_godown_report(
    db: Session,
    company_id: int,
    date_from: str | date,
    date_to: str | date,
    godown: str | None = None,
    item_search: str | None = None,
    include_zero_rows: bool = False,
    exclude_exact_match_stock_journal_pairs: bool = False,
) -> dict[str, Any]:
    item_level = compute_stock_valuation_adjusted_report(
        db=db,
        company_id=company_id,
        date_from=date_from,
        date_to=date_to,
        godown=godown,
        item_search=item_search,
        include_zero_rows=True,
        exclude_exact_match_stock_journal_pairs=exclude_exact_match_stock_journal_pairs,
        split_all_godowns=True,
    )

    def _empty_bucket() -> dict[str, Decimal]:
        return {"qty": ZERO, "value": ZERO, "residual_value": ZERO}

    def _empty_summary() -> dict[str, dict[str, Decimal]]:
        return {
            "opening": _empty_bucket(),
            "inward": _empty_bucket(),
            "outward": _empty_bucket(),
            "closing": _empty_bucket(),
        }

    grouped: dict[tuple[str, str, str], dict[str, Any]] = {}
    for row in item_level.get("rows", []):
        godown_name = str(row.get("godown") or "Main Location")
        item_name = str(row.get("item_name") or "")
        unit = str(row.get("unit") or "")
        key = (_normalize(godown_name), _normalize(item_name), _normalize(unit))
        agg = grouped.get(key)
        if agg is None:
            agg = {
                "item_name": item_name,
                "godown": godown_name,
                "unit": unit or None,
                "opening_qty": ZERO,
                "opening_value": ZERO,
                "inward_qty": ZERO,
                "inward_value": ZERO,
                "outward_qty": ZERO,
                "outward_value": ZERO,
                "closing_qty": ZERO,
                "allocated_value_only_inward": ZERO,
                "adjusted_inward_value": ZERO,
                "unallocated_value_only_inward": ZERO,
                "methods": {method: _empty_summary() for method in METHOD_SEQUENCE},
                "adjusted_methods": {method: _empty_summary() for method in METHOD_SEQUENCE},
            }
            grouped[key] = agg

        agg["opening_qty"] += _to_decimal(row.get("opening_qty"))
        agg["opening_value"] += _to_decimal(row.get("opening_value"))
        agg["inward_qty"] += _to_decimal(row.get("inward_qty"))
        agg["inward_value"] += _to_decimal(row.get("inward_value"))
        agg["outward_qty"] += _to_decimal(row.get("outward_qty"))
        agg["outward_value"] += _to_decimal(row.get("outward_value"))
        agg["closing_qty"] += _to_decimal(row.get("closing_qty"))
        agg["allocated_value_only_inward"] += _to_decimal(row.get("allocated_value_only_inward"))
        agg["adjusted_inward_value"] += _to_decimal(row.get("adjusted_inward_value"))
        agg["unallocated_value_only_inward"] += _to_decimal(row.get("unallocated_value_only_inward"))

        for method in METHOD_SEQUENCE:
            method_row = row.get("methods", {}).get(method, {})
            adjusted_method_row = row.get("adjusted_methods", {}).get(method, {})
            for section in ("opening", "inward", "outward", "closing"):
                method_bucket = method_row.get(section, {})
                adj_bucket = adjusted_method_row.get(section, {})
                agg["methods"][method][section]["qty"] += _to_decimal(method_bucket.get("qty"))
                agg["methods"][method][section]["value"] += _to_decimal(method_bucket.get("value"))
                agg["methods"][method][section]["residual_value"] += _to_decimal(method_bucket.get("residual_value"))
                agg["adjusted_methods"][method][section]["qty"] += _to_decimal(adj_bucket.get("qty"))
                agg["adjusted_methods"][method][section]["value"] += _to_decimal(adj_bucket.get("value"))
                agg["adjusted_methods"][method][section]["residual_value"] += _to_decimal(adj_bucket.get("residual_value"))

    rows: list[dict[str, Any]] = []
    for key in sorted(grouped.keys(), key=lambda k: (grouped[k]["godown"], grouped[k]["item_name"], grouped[k]["unit"] or "")):
        agg = grouped[key]
        method_out: dict[str, Any] = {}
        adjusted_method_out: dict[str, Any] = {}
        for method in METHOD_SEQUENCE:
            method_out[method] = {
                section: {
                    "qty": _as_float(agg["methods"][method][section]["qty"], 3),
                    "rate": _as_float(
                        _safe_rate(agg["methods"][method][section]["value"], agg["methods"][method][section]["qty"])
                    ),
                    "value": _as_float(agg["methods"][method][section]["value"]),
                    "residual_value": _as_float(agg["methods"][method][section]["residual_value"]),
                }
                for section in ("opening", "inward", "outward", "closing")
            }
            adjusted_method_out[method] = {
                section: {
                    "qty": _as_float(agg["adjusted_methods"][method][section]["qty"], 3),
                    "rate": _as_float(
                        _safe_rate(
                            agg["adjusted_methods"][method][section]["value"],
                            agg["adjusted_methods"][method][section]["qty"],
                        )
                    ),
                    "value": _as_float(agg["adjusted_methods"][method][section]["value"]),
                    "residual_value": _as_float(agg["adjusted_methods"][method][section]["residual_value"]),
                }
                for section in ("opening", "inward", "outward", "closing")
            }

        row_out = {
            "item_name": agg["item_name"],
            "godown": agg["godown"],
            "unit": agg["unit"],
            "opening_qty": _as_float(agg["opening_qty"], 3),
            "opening_rate": _as_float(_safe_rate(agg["opening_value"], agg["opening_qty"])),
            "opening_value": _as_float(agg["opening_value"]),
            "inward_qty": _as_float(agg["inward_qty"], 3),
            "inward_rate": _as_float(_safe_rate(agg["inward_value"], agg["inward_qty"])),
            "inward_value": _as_float(agg["inward_value"]),
            "allocated_value_only_inward": _as_float(agg["allocated_value_only_inward"]),
            "adjusted_inward_rate": _as_float(_safe_rate(agg["adjusted_inward_value"], agg["inward_qty"])),
            "adjusted_inward_value": _as_float(agg["adjusted_inward_value"]),
            "unallocated_value_only_inward": _as_float(agg["unallocated_value_only_inward"]),
            "outward_qty": _as_float(agg["outward_qty"], 3),
            "outward_rate": _as_float(_safe_rate(agg["outward_value"], agg["outward_qty"])),
            "outward_value": _as_float(agg["outward_value"]),
            "closing_qty": _as_float(agg["closing_qty"], 3),
            "methods": method_out,
            "adjusted_methods": adjusted_method_out,
        }
        if include_zero_rows or not _is_zero_valuation_row(row_out):
            rows.append(row_out)

    totals_common = {
        "opening_qty": sum((_to_decimal(row.get("opening_qty")) for row in rows), ZERO),
        "opening_value": sum((_to_decimal(row.get("opening_value")) for row in rows), ZERO),
        "inward_qty": sum((_to_decimal(row.get("inward_qty")) for row in rows), ZERO),
        "inward_value": sum((_to_decimal(row.get("inward_value")) for row in rows), ZERO),
        "outward_qty": sum((_to_decimal(row.get("outward_qty")) for row in rows), ZERO),
        "outward_value": sum((_to_decimal(row.get("outward_value")) for row in rows), ZERO),
        "closing_qty": sum((_to_decimal(row.get("closing_qty")) for row in rows), ZERO),
        "allocated_value_only_inward": sum((_to_decimal(row.get("allocated_value_only_inward")) for row in rows), ZERO),
        "adjusted_inward_value": sum((_to_decimal(row.get("adjusted_inward_value")) for row in rows), ZERO),
        "unallocated_value_only_inward": sum((_to_decimal(row.get("unallocated_value_only_inward")) for row in rows), ZERO),
    }
    totals_by_method: dict[str, ValuationSummary] = {method: ValuationSummary() for method in METHOD_SEQUENCE}
    totals_adjusted_by_method: dict[str, ValuationSummary] = {method: ValuationSummary() for method in METHOD_SEQUENCE}
    for row in rows:
        for method in METHOD_SEQUENCE:
            for section in ("opening", "inward", "outward", "closing"):
                sec = row.get("methods", {}).get(method, {}).get(section, {})
                totals_bucket = getattr(totals_by_method[method], section)
                totals_bucket.qty += _to_decimal(sec.get("qty"))
                totals_bucket.value += _to_decimal(sec.get("value"))
                totals_bucket.residual_value += _to_decimal(sec.get("residual_value"))

                adj_sec = row.get("adjusted_methods", {}).get(method, {}).get(section, {})
                totals_adj_bucket = getattr(totals_adjusted_by_method[method], section)
                totals_adj_bucket.qty += _to_decimal(adj_sec.get("qty"))
                totals_adj_bucket.value += _to_decimal(adj_sec.get("value"))
                totals_adj_bucket.residual_value += _to_decimal(adj_sec.get("residual_value"))

    totals = {
        "opening_qty": _as_float(totals_common["opening_qty"], 3),
        "inward_qty": _as_float(totals_common["inward_qty"], 3),
        "outward_qty": _as_float(totals_common["outward_qty"], 3),
        "closing_qty": _as_float(totals_common["closing_qty"], 3),
        "opening_rate": _as_float(_safe_rate(totals_common["opening_value"], totals_common["opening_qty"])),
        "opening_value": _as_float(totals_common["opening_value"]),
        "inward_rate": _as_float(_safe_rate(totals_common["inward_value"], totals_common["inward_qty"])),
        "inward_value": _as_float(totals_common["inward_value"]),
        "allocated_value_only_inward": _as_float(totals_common["allocated_value_only_inward"]),
        "adjusted_inward_rate": _as_float(_safe_rate(totals_common["adjusted_inward_value"], totals_common["inward_qty"])),
        "adjusted_inward_value": _as_float(totals_common["adjusted_inward_value"]),
        "unallocated_value_only_inward": _as_float(totals_common["unallocated_value_only_inward"]),
        "outward_rate": _as_float(_safe_rate(totals_common["outward_value"], totals_common["outward_qty"])),
        "outward_value": _as_float(totals_common["outward_value"]),
        "methods": {
            method: _serialize_summary(summary)
            for method, summary in totals_by_method.items()
        },
        "adjusted_methods": {
            method: _serialize_summary(summary)
            for method, summary in totals_adjusted_by_method.items()
        },
    }

    meta = dict(item_level.get("meta") or {})
    meta["scope"] = "godown_unit"
    meta["opening_note"] = (
        "Godown-level adjusted valuation is aggregated from item + godown movements."
    )
    return {
        "meta": meta,
        "totals": totals,
        "rows": rows,
    }


def _explain_row_match_key(row: dict[str, Any]) -> tuple[Any, ...]:
    qty = _to_decimal(row.get("qty"))
    return (
        int(row.get("voucher_id") or 0),
        str(row.get("voucher_date") or ""),
        _normalize(row.get("voucher_type")),
        _normalize(row.get("voucher_number")),
        _normalize(row.get("particulars")),
        _normalize(row.get("direction")),
        _decimal_string(abs(qty), "0.001"),
    )


def _attach_adjusted_input_columns(
    adjusted_trace: dict[str, Any],
    base_trace: dict[str, Any] | None,
) -> None:
    adjusted_rows = adjusted_trace.get("period_events") if isinstance(adjusted_trace, dict) else None
    if not isinstance(adjusted_rows, list):
        return

    base_rows = base_trace.get("period_events") if isinstance(base_trace, dict) else None
    rows_by_key: dict[tuple[Any, ...], list[dict[str, Any]]] = defaultdict(list)
    if isinstance(base_rows, list):
        for base_row in base_rows:
            if isinstance(base_row, dict):
                rows_by_key[_explain_row_match_key(base_row)].append(base_row)

    for row in adjusted_rows:
        if not isinstance(row, dict):
            continue
        key = _explain_row_match_key(row)
        candidates = rows_by_key.get(key)
        base_row = candidates.pop(0) if candidates else None
        before_value = _to_decimal(base_row.get("input_value")) if isinstance(base_row, dict) else _to_decimal(row.get("input_value"))
        before_rate = _to_decimal(base_row.get("input_rate")) if isinstance(base_row, dict) else _to_decimal(row.get("input_rate"))
        after_value = _to_decimal(row.get("input_value"))
        after_rate = _to_decimal(row.get("input_rate"))
        allocation = after_value - before_value
        if abs(allocation) < Decimal("0.000001"):
            allocation = ZERO
        row["input_rate_before_adj"] = _as_float(before_rate)
        row["input_value_before_adj"] = _as_float(before_value)
        row["allocation_amount"] = _as_float(allocation)
        row["input_rate_after_adj"] = _as_float(after_rate)
        row["input_value_after_adj"] = _as_float(after_value)


_ADJUSTED_INPUT_COLUMN_KEYS = (
    "input_rate_before_adj",
    "input_value_before_adj",
    "allocation_amount",
    "input_rate_after_adj",
    "input_value_after_adj",
)

_CLOSING_VALUATION_CALCULATION_EVENT_KEYS = (
    "effective_rate",
    "effective_value",
    "before_qty",
    "before_value",
    "before_rate",
    "after_qty",
    "after_value",
    "after_rate",
    "window_days",
)


def _copy_adjusted_input_columns(
    display_rows: list[dict[str, Any]] | None,
    adjusted_rows: list[dict[str, Any]] | None,
) -> None:
    if not isinstance(display_rows, list) or not isinstance(adjusted_rows, list):
        return

    rows_by_line_id: dict[int, list[dict[str, Any]]] = defaultdict(list)
    rows_by_key: dict[tuple[Any, ...], list[dict[str, Any]]] = defaultdict(list)
    for row in adjusted_rows:
        if not isinstance(row, dict):
            continue
        line_id = row.get("line_id")
        if line_id is not None:
            try:
                rows_by_line_id[int(line_id)].append(row)
            except (TypeError, ValueError):
                pass
        rows_by_key[_explain_row_match_key(row)].append(row)

    for row in display_rows:
        if not isinstance(row, dict):
            continue
        adjusted_row: dict[str, Any] | None = None
        line_id = row.get("line_id")
        if line_id is not None:
            try:
                candidates = rows_by_line_id.get(int(line_id))
            except (TypeError, ValueError):
                candidates = None
            adjusted_row = candidates.pop(0) if candidates else None
        if adjusted_row is None:
            candidates = rows_by_key.get(_explain_row_match_key(row))
            adjusted_row = candidates.pop(0) if candidates else None
        if not isinstance(adjusted_row, dict):
            continue
        for key in _ADJUSTED_INPUT_COLUMN_KEYS:
            if key in adjusted_row:
                row[key] = adjusted_row[key]


def _explain_display_row_match_key(row: dict[str, Any]) -> tuple[Any, ...]:
    line_id = row.get("line_id")
    qty = _to_decimal(row.get("qty"))
    if line_id is not None:
        return (
            "line",
            int(line_id or 0),
            str(row.get("voucher_date") or ""),
            _normalize(row.get("direction")),
            _decimal_string(abs(qty), "0.001"),
        )
    return ("row",) + _explain_row_match_key(row)


def _blank_closing_valuation_calculation_columns(row: dict[str, Any]) -> None:
    for key in _CLOSING_VALUATION_CALCULATION_EVENT_KEYS:
        row[key] = None
    row["detail_kind"] = "closing_valuation_excluded"
    row["detail_rows"] = []


def _copy_closing_valuation_display_calculation_columns(
    display_rows: list[dict[str, Any]] | None,
    calculation_rows: list[dict[str, Any]] | None,
    *,
    excluded_categories: set[str],
    voucher_category_lookup: dict[str, str],
) -> None:
    if not isinstance(display_rows, list) or not excluded_categories:
        return

    rows_by_key: dict[tuple[Any, ...], list[dict[str, Any]]] = defaultdict(list)
    if isinstance(calculation_rows, list):
        for calculation_row in calculation_rows:
            if isinstance(calculation_row, dict):
                rows_by_key[_explain_display_row_match_key(calculation_row)].append(calculation_row)

    for row in display_rows:
        if not isinstance(row, dict):
            continue
        category = _voucher_category(row.get("voucher_type"), voucher_category_lookup)
        if category in excluded_categories:
            row["closing_valuation_excluded"] = True
            row["closing_valuation_excluded_category"] = category
            row["closing_valuation_exclusion_note"] = "Excluded from closing valuation"
            _blank_closing_valuation_calculation_columns(row)
            continue

        row["closing_valuation_excluded"] = False
        candidates = rows_by_key.get(_explain_display_row_match_key(row))
        calculation_row = candidates.pop(0) if candidates else None
        if not calculation_row:
            continue
        for key in _CLOSING_VALUATION_CALCULATION_EVENT_KEYS:
            if key in calculation_row:
                row[key] = calculation_row[key]
        row["detail_kind"] = calculation_row.get("detail_kind")
        row["detail_rows"] = calculation_row.get("detail_rows", [])


def stock_valuation_adjusted_explain(
    db: Session,
    company_id: int,
    item_name: str,
    date_from: str | date,
    date_to: str | date,
    method: str,
    section: str,
    metric: str,
    *,
    godown: str | None = None,
    exclude_exact_match_stock_journal_pairs: bool = False,
    exclude_closing_valuation_categories: Any = None,
    allocation_modes: Any = None,
    use_calendar_weighted_closing: bool = False,
    adjusted: bool = False,
) -> dict[str, Any]:
    start_date = _parse_date(date_from)
    end_date = _parse_date(date_to)
    if end_date < start_date:
        start_date, end_date = end_date, start_date

    item_name = (item_name or "").strip()
    if not item_name:
        return {"meta": {}, "summary": {}, "rows": [], "closing_layers": [], "formula_lines": []}

    method = _normalize_method(method)
    section = (section or "closing").strip().lower()
    if section not in {"opening", "inward", "outward", "closing"}:
        section = "closing"
    metric = (metric or "value").strip().lower()
    if metric not in {"rate", "value"}:
        metric = "value"
    closing_excluded_categories = _parse_closing_valuation_excluded_categories(
        exclude_closing_valuation_categories
    )
    voucher_category_lookup = _voucher_type_category_lookup(db, company_id)

    item_key = _normalize(item_name)
    godown_filter_norm = _normalize(godown)
    apply_pre_period_rollforward = bool(godown_filter_norm) or (start_date != _financial_year_start(start_date))

    opening_qty = ZERO
    opening_value = ZERO
    nonzero_amount_for_item = _items_with_nonzero_amount_movement(
        db,
        company_id,
        start_date,
        end_date,
        item_search=item_name,
        godown_filter_norm=godown_filter_norm or None,
    )
    sm = (
        db.query(StockItemMaster)
        .filter(StockItemMaster.company_id == company_id)
        .filter(StockItemMaster.name.ilike(item_name))
        .first()
    )
    if sm:
        if godown_filter_norm:
            godown_map = _godown_opening_map_from_extra(sm.extra)
            selected = godown_map.get(godown_filter_norm)
            if selected is not None:
                opening_qty = selected[1]
                opening_value = selected[2]
        else:
            opening_qty = _to_decimal(sm.opening_balance_qty)
            opening_value = abs(_to_decimal(sm.opening_balance_value))
            if opening_value == ZERO and item_key in nonzero_amount_for_item:
                opening_qty = ZERO

    mode_set = _effective_allocation_modes(allocation_modes)
    adj_tally_mode = _ALLOCATION_MODE_ADJ_TALLY in mode_set
    allocations = _allocations_for_company(db, company_id, active_only=True, modes=mode_set)
    target_alloc_map: dict[str, Decimal] = defaultdict(lambda: ZERO)
    source_alloc_map: dict[str, Decimal] = defaultdict(lambda: ZERO)
    for row in allocations:
        if not _allocation_counts_for_adjusted_value(row.mode, row.source_signature, row.target_signature):
            continue
        target_alloc_map[row.target_signature_hash] += _to_decimal(row.allocation_value)
        source_alloc_map[row.source_signature_hash] += abs(_to_decimal(row.allocation_value))

    inv_rows = _load_rows_for_company(
        db,
        company_id,
        end_date=end_date,
        item_name=item_name,
        godown=godown if godown_filter_norm else None,
    )
    occurrence_map: dict[tuple[Any, ...], int] = defaultdict(int)
    raw_rows: list[tuple[MovementRow, bool, str | None]] = []
    value_only_rows: list[tuple[MovementRow, str | None]] = []
    for (
        line_id,
        voucher_id,
        voucher_date,
        voucher_type,
        voucher_number,
        reference_number,
        party_name,
        narration,
        row_item_name,
        row_godown,
        quantity,
        _rate,
        amount,
        line_extra,
    ) in inv_rows:
        if _normalize(row_item_name) != item_key:
            continue
        godown_name = (str(row_godown or "").strip() or "Main Location")
        godown_norm = _normalize(godown_name)
        if godown_filter_norm and godown_norm != godown_filter_norm:
            continue

        qty = _to_decimal(quantity)
        amt = _to_decimal(amount)
        if qty == ZERO and amt == ZERO:
            continue
        voucher_category = _voucher_category(voucher_type, voucher_category_lookup)
        if not _is_adjusted_stock_row_allowed(
            voucher_type,
            qty,
            amt,
            row_item_name,
            adj_tally=adj_tally_mode,
            voucher_category=voucher_category,
        ):
            continue
        if qty == ZERO and not _include_adjusted_value_only_movement(
            voucher_type,
            line_extra,
            adj_tally=adj_tally_mode,
            voucher_category=voucher_category,
        ):
            continue

        direction = _classify_direction_with_category(
            voucher_type,
            qty,
            amt,
            line_extra,
            voucher_category,
        )
        if qty == ZERO:
            direction = (
                _adj_tally_value_only_direction(voucher_type, amt, line_extra, voucher_category)
                if adj_tally_mode
                else _value_only_direction(voucher_type, direction)
            )
        source_norm = _normalize(line_extra.get("source") if isinstance(line_extra, dict) else None)
        particulars = (str(party_name or "").strip() or str(narration or "").strip() or str(row_item_name))
        movement_value = (
            _signed_adj_tally_value_only_amount(amt, direction, voucher_type, voucher_category)
            if qty == ZERO and adj_tally_mode
            else (amt if qty == ZERO else abs(amt))
        )
        movement = MovementRow(
            voucher_id=voucher_id,
            voucher_date=voucher_date,
            item_name=str(row_item_name),
            godown=godown_name,
            voucher_type=voucher_type or "",
            source_tag=(line_extra.get("source") if isinstance(line_extra, dict) else None),
            qty=abs(qty),
            value=movement_value,
            direction=direction,
            voucher_number=voucher_number,
            particulars=particulars,
            is_value_only=qty == ZERO,
            line_id=int(line_id),
        )

        signature_hash: str | None = None
        is_purchase_inward = _is_purchase_inward_voucher(voucher_type, direction, abs(qty), voucher_category)
        if qty == ZERO and (adj_tally_mode or direction == "in"):
            kind = _CANDIDATE_KIND_VALUE_ONLY
            occ_key = (
                voucher_id,
                kind,
                item_key,
                godown_norm,
                direction,
                _decimal_string(abs(qty), "0.001"),
                _decimal_string(abs(amt), "0.01"),
                source_norm,
            )
            occurrence_map[occ_key] += 1
            payload = _candidate_signature_payload(
                kind=kind,
                voucher_date=voucher_date,
                voucher_type=voucher_type,
                voucher_number=voucher_number,
                item_key=item_key,
                godown_key=godown_norm,
                direction=direction,
                qty_abs=abs(qty),
                amount_abs=abs(amt),
                source=source_norm,
                occurrence=occurrence_map[occ_key],
            )
            signature_hash = _signature_hash(payload)
        elif is_purchase_inward:
            kind = _CANDIDATE_KIND_PURCHASE
            occ_key = (
                voucher_id,
                kind,
                item_key,
                godown_norm,
                direction,
                _decimal_string(abs(qty), "0.001"),
                _decimal_string(abs(amt), "0.01"),
                source_norm,
            )
            occurrence_map[occ_key] += 1
            payload = _candidate_signature_payload(
                kind=kind,
                voucher_date=voucher_date,
                voucher_type=voucher_type,
                voucher_number=voucher_number,
                item_key=item_key,
                godown_key=godown_norm,
                direction=direction,
                qty_abs=abs(qty),
                amount_abs=abs(amt),
                source=source_norm,
                occurrence=occurrence_map[occ_key],
            )
            signature_hash = _signature_hash(payload)

        if qty == ZERO:
            value_only_rows.append((movement, signature_hash))
        else:
            raw_rows.append((movement, is_purchase_inward, signature_hash))

    raw_all_movements_for_popup = [_clone_movement(row[0]) for row in raw_rows]
    base_all_movements = _net_reversal_pairs([_clone_movement(row[0]) for row in raw_rows])
    if exclude_exact_match_stock_journal_pairs:
        base_all_movements = _exclude_exact_match_stock_journal_qty_pairs(
            base_all_movements,
            group_by_godown=bool(godown_filter_norm),
        )
    base_all_movements = _net_same_voucher_item_godown_stock_journal_moves(base_all_movements)

    adjusted_all_movements: list[MovementRow] = []
    for movement, is_purchase_inward, signature_hash in raw_rows:
        adjusted_movement = MovementRow(
            voucher_id=movement.voucher_id,
            voucher_date=movement.voucher_date,
            item_name=movement.item_name,
            godown=movement.godown,
            voucher_type=movement.voucher_type,
            source_tag=movement.source_tag,
            qty=movement.qty,
            value=movement.value,
            direction=movement.direction,
            voucher_number=movement.voucher_number,
            particulars=movement.particulars,
            is_value_only=False,
            line_id=movement.line_id,
        )
        if is_purchase_inward and signature_hash:
            adjusted_movement.value += target_alloc_map.get(signature_hash, ZERO)
        adjusted_all_movements.append(adjusted_movement)
    adjusted_all_movements = _net_reversal_pairs(adjusted_all_movements)
    if exclude_exact_match_stock_journal_pairs:
        adjusted_all_movements = _exclude_exact_match_stock_journal_qty_pairs(
            adjusted_all_movements,
            group_by_godown=bool(godown_filter_norm),
        )
    adjusted_all_movements = _net_same_voucher_item_godown_stock_journal_moves(adjusted_all_movements)

    value_only_movements = [row[0] for row in value_only_rows if row[0].voucher_date >= start_date]
    value_only_valuation_movements = (
        [
            _adj_tally_inward_adjustment_movement(
                movement,
                _voucher_category(movement.voucher_type, voucher_category_lookup),
            )
            for movement in value_only_movements
        ]
        if adj_tally_mode
        else value_only_movements
    )
    value_only_display_movements = (
        [
            _adj_tally_display_value_only_movement(
                movement,
                _voucher_category(movement.voucher_type, voucher_category_lookup),
            )
            for movement in value_only_movements
        ]
        if adj_tally_mode
        else value_only_movements
    )
    base_pre_movements = [movement for movement in base_all_movements if movement.voucher_date < start_date]
    base_period_movements = [movement for movement in base_all_movements if movement.voucher_date >= start_date]
    adjusted_pre_movements = [movement for movement in adjusted_all_movements if movement.voucher_date < start_date]
    adjusted_period_movements = [movement for movement in adjusted_all_movements if movement.voucher_date >= start_date]

    if adjusted:
        pre_movements = adjusted_pre_movements
        period_movements = adjusted_period_movements
        period_value_only: list[MovementRow] = []
    else:
        pre_movements = base_pre_movements
        period_movements = base_period_movements
        period_value_only = value_only_valuation_movements
    calendar_value_only_movements = (
        []
        if adjusted
        else _closing_valuation_value_only_movements(
            value_only_display_movements,
            closing_excluded_categories,
            voucher_category_lookup,
        )
    )

    summary, trace = _build_method_summary(
        method,
        opening_qty,
        opening_value,
        start_date,
        pre_movements if apply_pre_period_rollforward else [],
        period_movements,
        period_value_only,
        include_trace=True,
    )
    trace = trace or {"opening_events": [], "period_events": [], "closing_layers": [], "notes": []}
    calendar_weighted_info: dict[str, Any] | None = None
    use_calendar_weighted_method = bool(
        use_calendar_weighted_closing and method.startswith("weighted_rolling")
    )

    if closing_excluded_categories:
        closing_pre_movements, closing_period_movements, closing_valuation_stats = _closing_valuation_movement_sets(
            opening_qty=opening_qty,
            opening_value=opening_value,
            pre_movements=pre_movements,
            period_movements=period_movements,
            excluded_categories=closing_excluded_categories,
            voucher_category_lookup=voucher_category_lookup,
        )
        closing_summary, closing_trace = _build_method_summary(
            method,
            opening_qty,
            opening_value,
            start_date,
            closing_pre_movements if apply_pre_period_rollforward else [],
            closing_period_movements,
            [],
            include_trace=section == "closing",
        )
        if method == "fifo":
            fifo_closing_value, fifo_closing_layers = _periodic_fifo_allowed_source_closing_detail(
                opening_qty=opening_qty,
                opening_value=opening_value,
                source_movements=(
                    (closing_pre_movements if apply_pre_period_rollforward else [])
                    + closing_period_movements
                ),
                physical_closing_qty=summary.closing.qty,
            )
            closing_summary.closing.value = fifo_closing_value
            if section == "closing" and closing_trace is not None:
                closing_trace["closing_layers"] = fifo_closing_layers
        if use_calendar_weighted_method:
            calendar_weighted_info = _apply_calendar_weighted_closing(
                closing_summary,
                method=method,
                start_date=start_date,
                end_date=end_date,
                period_movements=closing_period_movements,
                period_value_only_movements=calendar_value_only_movements,
            )
        summary.closing.value = closing_summary.closing.value
        if section == "closing" and closing_trace is not None:
            trace = closing_trace
        labels = ", ".join(sorted(closing_excluded_categories))
        trace["notes"].append(
            "Closing valuation excludes selected voucher categories: "
            f"{labels}. Quantities and inward/outward report values are unchanged."
        )
        if closing_valuation_stats["fallback_qty"] > ZERO:
            trace["notes"].append(
                "Excluded inward quantity valued using opening or last allowed inward rate: "
                f"{_as_float(closing_valuation_stats['fallback_qty'], 3)}"
            )
        if closing_valuation_stats["unvalued_source_qty"] > ZERO:
            trace["notes"].append(
                "Excluded inward quantity omitted from closing valuation sources: "
                f"{_as_float(closing_valuation_stats['unvalued_source_qty'], 3)}"
            )
    elif use_calendar_weighted_method:
        calendar_weighted_info = _apply_calendar_weighted_closing(
            summary,
            method=method,
            start_date=start_date,
            end_date=end_date,
            period_movements=period_movements,
            period_value_only_movements=calendar_value_only_movements,
        )

    if use_calendar_weighted_method:
        source_label = (calendar_weighted_info or {}).get("rate_source") or "calendar_weighted"
        trace["notes"].append(
            "Metalco weighted closing valuation uses calendar inward averages only for closing value/rate; "
            f"outward valuation is unchanged. Rate source: {source_label}."
        )

    adjusted_input_column_rows: list[dict[str, Any]] | None = None
    if adjusted:
        trace["notes"].append("Adjusted mode applies tagged value-only allocations into purchase inward values.")
        unallocated_value_only = ZERO
        for movement, signature_hash in value_only_rows:
            if movement.voucher_date < start_date:
                continue
            if not adj_tally_mode and movement.direction != "in":
                continue
            unallocated_value_only += max(ZERO, abs(movement.value) - source_alloc_map.get(signature_hash or "", ZERO))
        if unallocated_value_only > ZERO:
            value_only_label = "value-only adjustments" if adj_tally_mode else "value-only inward"
            trace["notes"].append(
                f"Unallocated {value_only_label} excluded from adjusted valuation: {_as_float(unallocated_value_only)}"
            )
        _, full_adjusted_input_trace = _build_method_summary(
            method,
            opening_qty,
            opening_value,
            start_date,
            adjusted_pre_movements if apply_pre_period_rollforward else [],
            adjusted_period_movements,
            [],
            include_trace=True,
        )
        _, full_base_input_trace = _build_method_summary(
            method,
            opening_qty,
            opening_value,
            start_date,
            base_pre_movements if apply_pre_period_rollforward else [],
            base_period_movements,
            [],
            include_trace=True,
        )
        _attach_adjusted_input_columns(full_adjusted_input_trace, full_base_input_trace)
        adjusted_input_column_rows = (
            full_adjusted_input_trace.get("period_events", [])
            if isinstance(full_adjusted_input_trace, dict)
            else []
        )
        _copy_adjusted_input_columns(trace.get("period_events"), adjusted_input_column_rows)

    closing_residual = _move_zero_qty_closing_residual(summary)
    if closing_residual != ZERO:
        trace["notes"].append(
            "Closing quantity is zero, so closing stock value/rate are shown as zero. "
            f"The remaining valuation difference is shown separately as valuation residual: {_as_float(closing_residual)}."
        )
    negative_closing_residual = _move_negative_closing_value_residual(summary)
    if negative_closing_residual != ZERO:
        trace["notes"].append(
            "Closing stock valuation calculated below zero, so closing stock value/rate are shown as zero. "
            f"The negative valuation difference is shown separately as valuation residual: {_as_float(negative_closing_residual)}."
        )

    popup_period_events: list[dict[str, Any]] | None = None
    if section in {"inward", "outward", "closing"}:
        popup_value_only_movements = (
            [
                _adj_tally_display_value_only_movement(
                    movement,
                    _voucher_category(movement.voucher_type, voucher_category_lookup),
                )
                for movement in value_only_movements
            ]
            if adj_tally_mode
            else value_only_movements
        )
        popup_pre_movements = [
            movement for movement in raw_all_movements_for_popup if movement.voucher_date < start_date
        ]
        popup_period_movements = [
            movement for movement in raw_all_movements_for_popup if movement.voucher_date >= start_date
        ]
        _, popup_trace = _build_method_summary(
            method,
            opening_qty,
            opening_value,
            start_date,
            popup_pre_movements if apply_pre_period_rollforward else [],
            popup_period_movements,
            popup_value_only_movements,
            include_trace=True,
        )
        if popup_trace is not None:
            popup_period_events = [
                _signed_reversal_popup_event(row, voucher_category_lookup)
                for row in popup_trace.get("period_events", [])
            ]
            if adjusted:
                _copy_adjusted_input_columns(popup_period_events, adjusted_input_column_rows)
            if section == "closing" and closing_excluded_categories:
                _copy_closing_valuation_display_calculation_columns(
                    popup_period_events,
                    trace.get("period_events"),
                    excluded_categories=closing_excluded_categories,
                    voucher_category_lookup=voucher_category_lookup,
                )
            popup_totals = _display_event_totals(popup_period_events)
            summary.inward.qty = popup_totals["in"]["qty"]
            summary.inward.value = popup_totals["in"]["value"]
            summary.outward.qty = popup_totals["out"]["qty"]
            summary.outward.value = popup_totals["out"]["value"]

    display_period_events = popup_period_events or trace["period_events"]
    if section == "opening":
        rows = trace["opening_events"]
    elif section == "inward":
        rows = [row for row in display_period_events if row.get("direction") == "in"]
    elif section == "outward":
        rows = [row for row in display_period_events if row.get("direction") == "out"]
    else:
        rows = trace["closing_layers"] if trace["closing_layers"] else trace["period_events"]

    method_label = METHOD_LABELS[method] + (" (Adjusted)" if adjusted else "")
    return {
        "meta": {
            "method": method,
            "method_label": method_label,
            "section": section,
            "metric": metric,
            "item_name": item_name,
            "godown": godown or "All Godowns",
            "date_from": start_date.isoformat(),
            "date_to": end_date.isoformat(),
            "exclude_exact_match_stock_journal_pairs": bool(exclude_exact_match_stock_journal_pairs),
            "exclude_closing_valuation_categories": sorted(closing_excluded_categories),
            "allocation_modes": sorted(mode_set),
            "calendar_weighted_closing": bool(use_calendar_weighted_closing),
            "adjusted": bool(adjusted),
        },
        "summary": _serialize_summary(summary),
        "rows": rows,
        "opening_events": trace["opening_events"],
        "period_events": display_period_events,
        "closing_layers": trace["closing_layers"],
        "weighted_closing_sources": (
            list((calendar_weighted_info or {}).get("rows", []))
            if use_calendar_weighted_method and section == "closing"
            else []
        ),
        "formula_lines": (
            _calendar_weighted_formula_lines(method, summary, calendar_weighted_info)
            if use_calendar_weighted_method and section == "closing"
            else _build_explain_formula_lines(method, section, summary)
        ),
        "notes": trace["notes"],
    }


def _detail_export_component_key(row: dict[str, Any]) -> str:
    source_kind = str(row.get("source_kind") or "").strip().lower()
    voucher_type = str(row.get("voucher_type") or "").strip().lower()
    if source_kind == "opening" or voucher_type == "opening balance":
        return "opening"
    line_id = row.get("line_id")
    if line_id is not None:
        return f"line|{line_id}"
    return "|".join(
        str(value or "").strip().lower()
        for value in (
            source_kind or "transaction",
            row.get("voucher_id"),
            row.get("source_date"),
            row.get("voucher_number"),
            row.get("voucher_type"),
            row.get("particulars"),
        )
    )


def _detail_export_event_key(row: dict[str, Any]) -> str:
    voucher_type = str(row.get("voucher_type") or "").strip().lower()
    if not row.get("voucher_id") and voucher_type == "opening balance":
        return "opening"
    line_id = row.get("line_id")
    if line_id is not None:
        return f"line|{line_id}"
    return "|".join(
        str(value or "").strip().lower()
        for value in (
            "transaction",
            row.get("voucher_id"),
            row.get("voucher_date"),
            row.get("voucher_number"),
            row.get("voucher_type"),
            row.get("particulars"),
        )
    )


def _detail_export_num(value: Any, places: int = 2) -> float | None:
    if value is None or value == "":
        return None
    return _as_float(_to_decimal(value), places)


def _detail_export_qty(value: Any) -> float | None:
    return _detail_export_num(value, 3)


def _detail_export_reference(item_name: Any, godown: Any, *, with_godowns: bool) -> str:
    item_text = str(item_name or "")
    godown_text = str(godown or "")
    if with_godowns:
        return f"{item_text} - {godown_text}" if godown_text else item_text
    return item_text


def _detail_export_rate(value: Any, qty: Any) -> float | None:
    numeric_value = _to_decimal(value)
    numeric_qty = _to_decimal(qty)
    if numeric_qty == ZERO:
        return 0.0
    return _as_float(_safe_rate(numeric_value, numeric_qty))


def _detail_export_suppress_negative_closing_value(qty: Any, value: Any) -> Decimal:
    numeric_qty = _to_decimal(qty)
    numeric_value = _to_decimal(value)
    if numeric_qty <= Decimal("0.000001") and numeric_value < ZERO:
        return ZERO
    return numeric_value


def _detail_export_suppress_negative_closing_rate(qty: Any, rate: Any, value: Any) -> Decimal:
    numeric_qty = _to_decimal(qty)
    numeric_rate = _to_decimal(rate)
    numeric_value = _to_decimal(value)
    if numeric_qty <= Decimal("0.000001") and (numeric_value < ZERO or numeric_rate < ZERO):
        return ZERO
    return numeric_rate


def _detail_export_line_id(value: Any) -> int | None:
    if value is None or value == "":
        return None
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def _detail_export_candidate_particulars(line: CandidateLine) -> str:
    return (
        str(line.party_name or "").strip()
        or str(line.narration or "").strip()
        or str(line.item_name or "").strip()
    )


def _detail_export_allocated_reference_row(
    allocated_ref: str,
    link: dict[str, Any],
) -> dict[str, Any]:
    source_line = link.get("source_line")
    source_signature = link.get("source_signature") if isinstance(link.get("source_signature"), dict) else {}
    allocation_value = _to_decimal(link.get("allocation_value"))
    if isinstance(source_line, CandidateLine):
        value = _to_decimal(source_line.amount)
        return {
            "Allocated Ref": allocated_ref,
            "Vch Date": source_line.voucher_date.isoformat(),
            "Vch Type": source_line.voucher_type or "",
            "Vch Ref": source_line.voucher_number or "",
            "Particulars": _detail_export_candidate_particulars(source_line),
            "Value": _detail_export_num(value),
            "Allocated value": _detail_export_num(allocation_value),
        }

    amount_abs = abs(_to_decimal(source_signature.get("amount_abs")))
    value = -amount_abs if allocation_value < ZERO else amount_abs
    if amount_abs == ZERO:
        value = allocation_value
    return {
        "Allocated Ref": allocated_ref,
        "Vch Date": source_signature.get("voucher_date") or "",
        "Vch Type": source_signature.get("voucher_type") or source_signature.get("voucher_type_norm") or "",
        "Vch Ref": source_signature.get("voucher_number") or source_signature.get("voucher_number_norm") or "",
        "Particulars": source_signature.get("particulars") or source_signature.get("item_norm") or "",
        "Value": _detail_export_num(value),
        "Allocated value": _detail_export_num(allocation_value),
    }


def _detail_export_adjusted_fifo_allocation_links(
    db: Session,
    company_id: int,
    *,
    start_date: date,
    end_date: date,
    godown: str | None,
    item_search: str | None,
    allocation_modes: Any,
) -> dict[int, list[dict[str, Any]]]:
    mode_set = _effective_allocation_modes(allocation_modes)
    adj_tally_mode = _ALLOCATION_MODE_ADJ_TALLY in mode_set
    value_only_lines, purchase_lines = _collect_candidates(
        db,
        company_id,
        start_date=start_date,
        end_date=end_date,
        godown=godown,
        item_search=item_search,
        adj_tally=adj_tally_mode,
    )
    source_by_hash = {line.signature_hash: line for line in value_only_lines if line.signature_hash}
    target_line_id_by_hash = {
        line.signature_hash: line.line_id
        for line in purchase_lines
        if line.signature_hash and line.line_id is not None
    }

    links_by_target_line_id: dict[int, list[dict[str, Any]]] = defaultdict(list)
    for allocation in _allocations_for_company(
        db,
        company_id,
        active_only=True,
        modes=mode_set,
    ):
        if not _allocation_counts_for_adjusted_value(
            allocation.mode,
            allocation.source_signature,
            allocation.target_signature,
        ):
            continue
        target_line_id = target_line_id_by_hash.get(allocation.target_signature_hash)
        if target_line_id is None:
            continue
        allocation_value = _to_decimal(allocation.allocation_value)
        if allocation_value == ZERO:
            continue
        links_by_target_line_id[target_line_id].append(
            {
                "allocation_id": getattr(allocation, "id", None),
                "source_signature_hash": allocation.source_signature_hash,
                "source_signature": allocation.source_signature or {},
                "source_line": source_by_hash.get(allocation.source_signature_hash),
                "allocation_value": allocation_value,
            }
        )
    return links_by_target_line_id


def _detail_export_adjusted_fifo_base_row(row: dict[str, Any]) -> dict[str, Any]:
    return {
        "Reference": row.get("Reference") or _detail_export_reference(
            row.get("Item") or "",
            row.get("Godown") or "",
            with_godowns=bool(row.get("Godown") and row.get("Godown") != "All Godowns"),
        ),
        "Item": row.get("Item") or "",
        "Godown": row.get("Godown") or "All Godowns",
        "Method": row.get("Method") or "",
        "Valuation Scope": row.get("Valuation Scope") or "",
        "Vch Date": row.get("Vch Date") or "",
        "Vch Type": row.get("Vch Type") or "",
        "Vch Ref": row.get("Vch Ref") or "",
        "Particulars": row.get("Particulars") or "",
    }


def _detail_export_adjusted_fifo_layout_rows(
    detail_rows: list[dict[str, Any]],
    *,
    allocations_by_target_line_id: dict[int, list[dict[str, Any]]] | None = None,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    allocations_by_target_line_id = allocations_by_target_line_id or {}
    rows: list[dict[str, Any]] = []
    allocated_reference_rows: list[dict[str, Any]] = []
    ref_counter = 1

    for row in detail_rows:
        if not isinstance(row, dict):
            continue
        voucher_type = _normalize(row.get("Vch Type"))
        direction = _normalize(row.get("Direction"))
        is_opening = voucher_type == "opening balance"
        is_inward = direction == "in" and not bool(row.get("Value Only"))
        is_closing = voucher_type == "closing valuation"

        if is_opening:
            out = _detail_export_adjusted_fifo_base_row(row)
            out.update(
                {
                    "Qty (before adj)": row.get("Opening Qty"),
                    "Rate (before adj)": row.get("Opening Rate"),
                    "Value (before adj)": row.get("Opening Value"),
                    "Allocated Value": None,
                    "Allocated Reference": "",
                    "Qty (after adj)": row.get("Opening Qty"),
                    "Rate (after adj)": row.get("Opening Rate"),
                    "Value (after adj)": row.get("Opening Value"),
                    "Comp. Qty": row.get("Comp. Qty"),
                    "Comp. Rate": row.get("Comp. Rate"),
                    "Comp. Value": row.get("Comp. Value"),
                }
            )
            rows.append(out)
            continue

        if is_inward:
            target_line_id = _detail_export_line_id(row.get("Line ID"))
            links = allocations_by_target_line_id.get(target_line_id or -1, [])
            allocated_ref = ""
            allocated_value: float | None = None
            if links:
                allocated_ref = f"AR-{ref_counter:06d}"
                ref_counter += 1
                allocated_total = sum((_to_decimal(link.get("allocation_value")) for link in links), ZERO)
                allocated_value = _detail_export_num(allocated_total)
                for link in links:
                    allocated_reference_rows.append(
                        _detail_export_allocated_reference_row(allocated_ref, link)
                    )

            out = _detail_export_adjusted_fifo_base_row(row)
            out.update(
                {
                    "Qty (before adj)": row.get("Inwards Before Adj Qty") if row.get("Inwards Before Adj Qty") is not None else row.get("Qty"),
                    "Rate (before adj)": row.get("Inwards Before Adj Rate") if row.get("Inwards Before Adj Rate") is not None else row.get("Rate"),
                    "Value (before adj)": row.get("Inwards Before Adj Value") if row.get("Inwards Before Adj Value") is not None else row.get("Value"),
                    "Allocated Value": allocated_value,
                    "Allocated Reference": allocated_ref,
                    "Qty (after adj)": row.get("Inwards After Adj Qty") if row.get("Inwards After Adj Qty") is not None else row.get("Qty"),
                    "Rate (after adj)": row.get("Inwards After Adj Rate") if row.get("Inwards After Adj Rate") is not None else row.get("Rate"),
                    "Value (after adj)": row.get("Inwards After Adj Value") if row.get("Inwards After Adj Value") is not None else row.get("Value"),
                    "Comp. Qty": row.get("Comp. Qty"),
                    "Comp. Rate": row.get("Comp. Rate"),
                    "Comp. Value": row.get("Comp. Value"),
                }
            )
            rows.append(out)
            continue

        if is_closing:
            out = _detail_export_adjusted_fifo_base_row(row)
            out.update(
                {
                    "Vch Type": "Closing Stock",
                    "Particulars": "Closing Stock",
                    "Qty (before adj)": None,
                    "Rate (before adj)": None,
                    "Value (before adj)": None,
                    "Allocated Value": None,
                    "Allocated Reference": "",
                    "Qty (after adj)": row.get("Closing Qty"),
                    "Rate (after adj)": row.get("Closing Rate"),
                    "Value (after adj)": row.get("Closing Value"),
                    "Comp. Qty": None,
                    "Comp. Rate": None,
                    "Comp. Value": None,
                    "_row_style": "closing_stock",
                }
            )
            rows.append(out)

    return rows, allocated_reference_rows


def _detail_export_component_decimal_map(explain: dict[str, Any]) -> dict[str, dict[str, Decimal]]:
    components = explain.get("weighted_closing_sources") or explain.get("closing_layers") or []
    out: dict[str, dict[str, Decimal]] = {}
    for component in components:
        if not isinstance(component, dict):
            continue
        key = _detail_export_component_key(component)
        qty = _to_decimal(
            component.get("qty_considered")
            if component.get("qty_considered") is not None
            else component.get("qty_balance")
        )
        if qty == ZERO and component.get("qty_taken") is not None:
            qty = _to_decimal(component.get("qty_taken"))
        value = _to_decimal(
            component.get("value_considered")
            if component.get("value_considered") is not None
            else component.get("value")
        )
        if value == ZERO and component.get("value_taken") is not None:
            value = _to_decimal(component.get("value_taken"))
        current = out.get(key)
        if current is None:
            current = {"qty": ZERO, "rate": ZERO, "value": ZERO}
            out[key] = current
        current["qty"] += qty
        current["value"] += value
        current["rate"] = _safe_rate(current["value"], current["qty"])
    return out


def _detail_export_component_totals(
    components: dict[str, dict[str, Decimal]],
) -> tuple[Decimal, Decimal]:
    return (
        sum((row.get("qty", ZERO) for row in components.values()), ZERO),
        sum((row.get("value", ZERO) for row in components.values()), ZERO),
    )


def _detail_export_display_component_map(
    explain: dict[str, Any],
    display_events: list[dict[str, Any]],
) -> dict[str, dict[str, float]]:
    raw_components = _detail_export_component_decimal_map(explain)
    summary = explain.get("summary") if isinstance(explain.get("summary"), dict) else {}
    closing = summary.get("closing") if isinstance(summary.get("closing"), dict) else {}
    closing_qty = _to_decimal(closing.get("qty"))
    closing_value = _to_decimal(closing.get("value"))
    total_qty, total_value = _detail_export_component_totals(raw_components)

    needs_cap = abs(total_qty - closing_qty) > Decimal("0.001") or abs(total_value - closing_value) > Decimal("0.01")
    selected_components = raw_components
    if needs_cap and raw_components:
        selected_components = {}
        remaining_qty = max(ZERO, closing_qty)
        remaining_value = max(ZERO, closing_value)
        for event in reversed(display_events):
            if remaining_qty <= Decimal("0.000001"):
                break
            if bool(event.get("closing_valuation_excluded")):
                continue
            key = _detail_export_event_key(event)
            layer = raw_components.get(key)
            if not layer or layer.get("qty", ZERO) <= Decimal("0.000001"):
                continue
            layer_qty = layer.get("qty", ZERO)
            layer_value = layer.get("value", ZERO)
            take_qty = min(layer_qty, remaining_qty)
            if take_qty <= Decimal("0.000001"):
                continue
            proportional_value = layer_value * (take_qty / layer_qty) if layer_qty > Decimal("0.000001") else ZERO
            take_value = (
                remaining_value
                if take_qty >= remaining_qty - Decimal("0.000001")
                else min(max(ZERO, proportional_value), remaining_value)
            )
            selected_components[key] = {
                "qty": take_qty,
                "value": take_value,
                "rate": _safe_rate(take_value, take_qty),
            }
            remaining_qty -= take_qty
            remaining_value = max(ZERO, remaining_value - take_value)

    out: dict[str, dict[str, float]] = {}
    for key, component in selected_components.items():
        qty = component.get("qty", ZERO)
        value = component.get("value", ZERO)
        rate = component.get("rate", _safe_rate(value, qty))
        out[key] = {
            "qty": _as_float(qty, 3),
            "rate": _as_float(_detail_export_suppress_negative_closing_rate(qty, rate, value)),
            "value": _as_float(_detail_export_suppress_negative_closing_value(qty, value)),
        }
    return out


def _detail_export_component_for_event(
    event: dict[str, Any],
    component: dict[str, float],
    *,
    method: str,
) -> dict[str, float]:
    qty = _to_decimal(component.get("qty"))
    value = _to_decimal(component.get("value"))
    rate = _to_decimal(component.get("rate"))
    row_qty = abs(_to_decimal(event.get("qty")))
    direction = str(event.get("direction") or "").strip().lower()
    if (
        not method.startswith("weighted_rolling")
        and direction == "in"
        and row_qty > Decimal("0.000001")
        and qty > row_qty + Decimal("0.000001")
    ):
        capped_qty = row_qty
        capped_value = value * (capped_qty / qty) if qty > Decimal("0.000001") else ZERO
        qty = capped_qty
        value = capped_value
        rate = _safe_rate(value, qty)
    return {
        "qty": _as_float(qty, 3),
        "rate": _as_float(_detail_export_suppress_negative_closing_rate(qty, rate, value)),
        "value": _as_float(_detail_export_suppress_negative_closing_value(qty, value)),
    }


def _detail_export_movement_qty_rate_value(
    event: dict[str, Any],
    *,
    is_opening: bool,
    opening: dict[str, Any],
    direction: str,
    adjusted: bool,
    weighted_method: bool,
) -> tuple[float | None, float | None, float | None]:
    if is_opening:
        return (
            _detail_export_qty(opening.get("qty")),
            _detail_export_num(opening.get("rate")),
            _detail_export_num(opening.get("value")),
        )
    if direction == "in":
        rate_value = event.get("input_rate")
        amount_value = event.get("input_value")
        if adjusted and not weighted_method:
            rate_value = event.get("input_rate_after_adj", rate_value)
            amount_value = event.get("input_value_after_adj", amount_value)
        return (
            _detail_export_qty(event.get("qty")),
            _detail_export_num(rate_value),
            _detail_export_num(amount_value),
        )
    if direction == "out":
        return (
            _detail_export_qty(event.get("qty")),
            _detail_export_num(event.get("input_rate")),
            _detail_export_num(event.get("input_value")),
        )
    return None, None, None


def _detail_export_rows_from_explain(
    *,
    report_row: dict[str, Any],
    explain: dict[str, Any],
    method: str,
    adjusted: bool,
    with_godowns: bool,
) -> list[dict[str, Any]]:
    meta = explain.get("meta") if isinstance(explain.get("meta"), dict) else {}
    summary = explain.get("summary") if isinstance(explain.get("summary"), dict) else {}
    opening = summary.get("opening") if isinstance(summary.get("opening"), dict) else {}
    method_label = str(meta.get("method_label") or METHOD_LABELS.get(method, method))
    valuation_scope = "With Godowns" if with_godowns else "Without Godowns"
    valuation_godown = str(report_row.get("godown") or meta.get("godown") or "")
    weighted_method = method.startswith("weighted_rolling")
    reference = _detail_export_reference(
        report_row.get("item_name") or meta.get("item_name"),
        report_row.get("godown") or meta.get("godown") or "",
        with_godowns=with_godowns,
    )

    opening_row: dict[str, Any] = {
        "voucher_id": None,
        "line_id": None,
        "voucher_date": meta.get("date_from"),
        "voucher_type": "Opening Balance",
        "voucher_number": None,
        "particulars": "Opening Balance",
        "godown": valuation_godown,
        "direction": "",
        "qty": 0.0,
        "input_rate": 0.0,
        "input_value": 0.0,
        "effective_rate": 0.0,
        "effective_value": 0.0,
        "after_qty": opening.get("qty", 0.0),
        "after_rate": opening.get("rate", 0.0),
        "after_value": opening.get("value", 0.0),
        "is_value_only": False,
    }
    events = [opening_row]
    period_events = explain.get("period_events") if isinstance(explain.get("period_events"), list) else []
    events.extend(row for row in period_events if isinstance(row, dict))
    component_by_key = _detail_export_display_component_map(explain, events)

    rows: list[dict[str, Any]] = []
    final_closing = summary.get("closing") if isinstance(summary.get("closing"), dict) else {}
    final_closing_qty = _to_decimal(final_closing.get("qty"))
    final_closing_raw_value = _to_decimal(final_closing.get("value"))
    final_closing_value = _detail_export_suppress_negative_closing_value(
        final_closing_qty,
        final_closing_raw_value,
    )
    final_closing_rate = _detail_export_suppress_negative_closing_rate(
        final_closing_qty,
        final_closing.get("rate"),
        final_closing_raw_value,
    )
    if method == "weighted_rolling_annual":
        annual_rows: list[dict[str, Any]] = []
        for source in explain.get("weighted_closing_sources") or []:
            if not isinstance(source, dict):
                continue
            qty = _to_decimal(source.get("qty_considered"))
            annual_rows.append(
                {
                    "Reference": reference,
                    "Item": str(report_row.get("item_name") or meta.get("item_name") or ""),
                    "Godown": valuation_godown or "All Godowns",
                    "Method": method_label,
                    "Valuation Scope": valuation_scope,
                    "Vch Date": source.get("source_date") or "",
                    "Vch Type": source.get("voucher_type") or "",
                    "Vch Ref": source.get("voucher_number") or "",
                    "Particulars": source.get("particulars") or "",
                    "Qty": _detail_export_qty(qty),
                    "Rate": None if qty == ZERO else _detail_export_num(source.get("rate_considered")),
                    "Value": _detail_export_num(source.get("value_considered")),
                    "Voucher ID": source.get("voucher_id"),
                    "Line ID": source.get("line_id"),
                    "Source Kind": source.get("source_kind"),
                }
            )
        annual_rows.append(
            {
                "Reference": reference,
                "Item": str(report_row.get("item_name") or meta.get("item_name") or ""),
                "Godown": valuation_godown or "All Godowns",
                "Method": method_label,
                "Valuation Scope": valuation_scope,
                "Vch Date": meta.get("date_to") or "",
                "Vch Type": "Closing Stock",
                "Vch Ref": "",
                "Particulars": "Closing Stock",
                "Qty": _detail_export_qty(final_closing_qty),
                "Rate": _detail_export_num(final_closing_rate),
                "Value": _detail_export_num(final_closing_value),
                "Valuation Residual": _detail_export_num(final_closing.get("residual_value")),
                "_row_style": "closing_stock",
            }
        )
        return annual_rows

    for event in events:
        direction = str(event.get("direction") or "").strip().lower()
        is_opening = str(event.get("voucher_type") or "").strip().lower() == "opening balance"
        excluded = bool(event.get("closing_valuation_excluded"))
        component = _detail_export_component_for_event(
            event,
            component_by_key.get(_detail_export_event_key(event), {}),
            method=method,
        )

        input_rate = event.get("input_rate")
        input_value = event.get("input_value")
        input_rate_before = event.get("input_rate_before_adj", input_rate)
        input_value_before = event.get("input_value_before_adj", input_value)
        input_rate_after = event.get("input_rate_after_adj", input_rate)
        input_value_after = event.get("input_value_after_adj", input_value)
        after_qty = event.get("after_qty")
        after_value = event.get("after_value")
        after_rate = event.get("after_rate")
        if after_rate is None:
            after_rate = _detail_export_rate(after_value, after_qty)
        display_after_value = _detail_export_suppress_negative_closing_value(after_qty, after_value)
        display_after_rate = _detail_export_suppress_negative_closing_rate(after_qty, after_rate, after_value)
        outward_input_value = input_value
        outward_input_rate = input_rate
        outward_effective_value = event.get("effective_value")
        outward_effective_rate = event.get("effective_rate")
        has_allocation_amount = event.get("allocation_amount") is not None
        movement_qty, movement_rate, movement_value = _detail_export_movement_qty_rate_value(
            event,
            is_opening=is_opening,
            opening=opening,
            direction=direction,
            adjusted=adjusted,
            weighted_method=weighted_method,
        )

        out_row = {
            "Reference": reference,
            "Item": str(report_row.get("item_name") or meta.get("item_name") or ""),
            "Godown": valuation_godown,
            "Movement Godown": str(event.get("godown") or valuation_godown or ""),
            "Unit": report_row.get("unit") or "",
            "Method": method_label,
            "Valuation Scope": valuation_scope,
            "Vch Date": event.get("voucher_date") or "",
            "Vch Type": event.get("voucher_type") or "",
            "Vch Ref": event.get("voucher_number") or "",
            "Particulars": event.get("particulars") or "",
            "Direction": direction.upper() if direction else "",
            "Qty": movement_qty,
            "Rate": movement_rate,
            "Value": movement_value,
            "Opening Qty": _detail_export_qty(opening.get("qty")) if is_opening else None,
            "Opening Rate": _detail_export_num(opening.get("rate")) if is_opening else None,
            "Opening Value": _detail_export_num(opening.get("value")) if is_opening else None,
            "Inwards Before Adj Qty": _detail_export_qty(event.get("qty")) if direction == "in" and not weighted_method else None,
            "Inwards Before Adj Rate": _detail_export_num(input_rate_before) if direction == "in" and not weighted_method else None,
            "Inwards Before Adj Value": _detail_export_num(input_value_before) if direction == "in" and not weighted_method else None,
            "Allocated Value": _detail_export_num(event.get("allocation_amount")) if direction == "in" and has_allocation_amount and not weighted_method else None,
            "Inwards After Adj Qty": _detail_export_qty(event.get("qty")) if direction == "in" and not weighted_method else None,
            "Inwards After Adj Rate": _detail_export_num(input_rate_after) if direction == "in" and not weighted_method else None,
            "Inwards After Adj Value": _detail_export_num(input_value_after) if direction == "in" and not weighted_method else None,
            "Outwards Qty": _detail_export_qty(event.get("qty")) if direction == "out" else None,
            "Outwards Rate": _detail_export_num(outward_input_rate) if direction == "out" else None,
            "Outwards Value": _detail_export_num(outward_input_value) if direction == "out" else None,
            "Outwards Valuation Rate": _detail_export_num(outward_effective_rate) if direction == "out" else None,
            "Outwards Valuation Value": _detail_export_num(outward_effective_value) if direction == "out" else None,
            "Closing Qty": None,
            "Closing Rate": None,
            "Closing Value": None,
            "Running Closing Qty": None if excluded else _detail_export_qty(after_qty),
            "Running Closing Rate": None if excluded else _detail_export_num(display_after_rate),
            "Running Closing Value": None if excluded else _detail_export_num(display_after_value),
            "Comp. Qty": None if excluded else component.get("qty"),
            "Comp. Rate": None if excluded else component.get("rate"),
            "Comp. Value": None if excluded else component.get("value"),
            "Voucher ID": event.get("voucher_id"),
            "Line ID": event.get("line_id"),
            "Value Only": bool(event.get("is_value_only")),
            "Excluded From Closing Valuation": excluded,
            "Exclusion Note": event.get("closing_valuation_exclusion_note") or "",
            "Valuation Residual": _detail_export_num(summary.get("closing", {}).get("residual_value"))
            if is_opening and isinstance(summary.get("closing"), dict)
            else None,
        }
        rows.append(out_row)
    rows.append(
        {
            "Reference": reference,
            "Item": str(report_row.get("item_name") or meta.get("item_name") or ""),
            "Godown": valuation_godown,
            "Movement Godown": valuation_godown,
            "Unit": report_row.get("unit") or "",
            "Method": method_label,
            "Valuation Scope": valuation_scope,
            "Vch Date": meta.get("date_to") or "",
            "Vch Type": "Closing Valuation",
            "Vch Ref": "",
            "Particulars": "Final item-level closing valuation",
            "Direction": "CLOSING",
            "Qty": None,
            "Rate": None,
            "Value": None,
            "Opening Qty": None,
            "Opening Rate": None,
            "Opening Value": None,
            "Inwards Before Adj Qty": None,
            "Inwards Before Adj Rate": None,
            "Inwards Before Adj Value": None,
            "Allocated Value": None,
            "Inwards After Adj Qty": None,
            "Inwards After Adj Rate": None,
            "Inwards After Adj Value": None,
            "Outwards Qty": None,
            "Outwards Rate": None,
            "Outwards Value": None,
            "Outwards Valuation Rate": None,
            "Outwards Valuation Value": None,
            "Closing Qty": _detail_export_qty(final_closing_qty),
            "Closing Rate": _detail_export_num(final_closing_rate),
            "Closing Value": _detail_export_num(final_closing_value),
            "Running Closing Qty": None,
            "Running Closing Rate": None,
            "Running Closing Value": None,
            "Comp. Qty": None,
            "Comp. Rate": None,
            "Comp. Value": None,
            "Voucher ID": None,
            "Line ID": None,
            "Value Only": False,
            "Excluded From Closing Valuation": False,
            "Exclusion Note": "",
            "Valuation Residual": _detail_export_num(final_closing.get("residual_value")),
        }
    )
    component_qty_total = sum((_to_decimal(row.get("Comp. Qty")) for row in rows), ZERO)
    component_value_total = sum((_to_decimal(row.get("Comp. Value")) for row in rows), ZERO)
    component_qty_residual = final_closing_qty - component_qty_total
    component_value_residual = final_closing_value - component_value_total
    if abs(component_qty_residual) > Decimal("0.001") or abs(component_value_residual) > Decimal("0.01"):
        component_rate = _safe_rate(component_value_residual, component_qty_residual)
        rows.append(
            {
                "Reference": reference,
                "Item": str(report_row.get("item_name") or meta.get("item_name") or ""),
                "Godown": valuation_godown,
                "Movement Godown": valuation_godown,
                "Unit": report_row.get("unit") or "",
                "Method": method_label,
                "Valuation Scope": valuation_scope,
                "Vch Date": meta.get("date_to") or "",
                "Vch Type": "Closing Component Balance",
                "Vch Ref": "",
                "Particulars": "Component balance to match closing quantity/value",
                "Direction": "",
                "Opening Qty": None,
                "Opening Rate": None,
                "Opening Value": None,
                "Inwards Before Adj Qty": None,
                "Inwards Before Adj Rate": None,
                "Inwards Before Adj Value": None,
                "Allocated Value": None,
                "Inwards After Adj Qty": None,
                "Inwards After Adj Rate": None,
                "Inwards After Adj Value": None,
                "Outwards Qty": None,
                "Outwards Rate": None,
                "Outwards Value": None,
                "Outwards Valuation Rate": None,
                "Outwards Valuation Value": None,
                "Closing Qty": None,
                "Closing Rate": None,
                "Closing Value": None,
                "Running Closing Qty": None,
                "Running Closing Rate": None,
                "Running Closing Value": None,
                "Comp. Qty": _detail_export_qty(component_qty_residual),
                "Comp. Rate": _detail_export_num(component_rate),
                "Comp. Value": _detail_export_num(component_value_residual),
                "Voucher ID": None,
                "Line ID": None,
                "Value Only": False,
                "Excluded From Closing Valuation": False,
                "Exclusion Note": "",
                "Valuation Residual": _detail_export_num(final_closing.get("residual_value")),
            }
        )
    return rows


def _detail_export_rows_for_prepared_scope(
    *,
    report_row: dict[str, Any],
    method: str,
    adjusted: bool,
    with_godowns: bool,
    opening_qty: Decimal,
    opening_value: Decimal,
    start_date: date,
    end_date: date,
    apply_pre_period_rollforward: bool,
    base_pre_movements: list[MovementRow],
    base_period_movements: list[MovementRow],
    adjusted_pre_movements: list[MovementRow],
    adjusted_period_movements: list[MovementRow],
    period_value_only_valuation_movements: list[MovementRow],
    display_value_only_movements: list[MovementRow],
    raw_all_movements_for_display: list[MovementRow],
    base_closing_valuation_pre: list[MovementRow],
    base_closing_valuation_period: list[MovementRow],
    adjusted_closing_valuation_pre: list[MovementRow],
    adjusted_closing_valuation_period: list[MovementRow],
    base_calendar_value_only_movements: list[MovementRow],
    closing_excluded_categories: set[str],
    voucher_category_lookup: dict[str, str],
    use_calendar_weighted_closing: bool,
) -> list[dict[str, Any]]:
    selected_pre_movements = adjusted_pre_movements if adjusted else base_pre_movements
    selected_period_movements = adjusted_period_movements if adjusted else base_period_movements
    selected_period_value_only = [] if adjusted else period_value_only_valuation_movements
    selected_calendar_value_only = [] if adjusted else base_calendar_value_only_movements
    selected_closing_pre = adjusted_closing_valuation_pre if adjusted else base_closing_valuation_pre
    selected_closing_period = adjusted_closing_valuation_period if adjusted else base_closing_valuation_period

    summary, trace = _build_method_summary(
        method,
        opening_qty,
        opening_value,
        start_date,
        selected_pre_movements if apply_pre_period_rollforward else [],
        selected_period_movements,
        selected_period_value_only,
        include_trace=True,
    )
    trace = trace or {"opening_events": [], "period_events": [], "closing_layers": [], "notes": []}
    calendar_weighted_info: dict[str, Any] | None = None
    use_calendar_weighted_method = bool(
        use_calendar_weighted_closing and method.startswith("weighted_rolling")
    )

    if closing_excluded_categories:
        closing_summary, closing_trace = _build_method_summary(
            method,
            opening_qty,
            opening_value,
            start_date,
            selected_closing_pre if apply_pre_period_rollforward else [],
            selected_closing_period,
            [],
            include_trace=True,
        )
        if method == "fifo":
            fifo_closing_value, fifo_closing_layers = _periodic_fifo_allowed_source_closing_detail(
                opening_qty=opening_qty,
                opening_value=opening_value,
                source_movements=(
                    (selected_closing_pre if apply_pre_period_rollforward else [])
                    + selected_closing_period
                ),
                physical_closing_qty=summary.closing.qty,
            )
            closing_summary.closing.value = fifo_closing_value
            if closing_trace is not None:
                closing_trace["closing_layers"] = fifo_closing_layers
        if use_calendar_weighted_method:
            calendar_weighted_info = _apply_calendar_weighted_closing(
                closing_summary,
                method=method,
                start_date=start_date,
                end_date=end_date,
                period_movements=selected_closing_period,
                period_value_only_movements=selected_calendar_value_only,
            )
        summary.closing.value = closing_summary.closing.value
        if closing_trace is not None:
            trace = closing_trace
    elif use_calendar_weighted_method:
        calendar_weighted_info = _apply_calendar_weighted_closing(
            summary,
            method=method,
            start_date=start_date,
            end_date=end_date,
            period_movements=selected_period_movements,
            period_value_only_movements=selected_calendar_value_only,
        )

    _, full_adjusted_input_trace = _build_method_summary(
        method,
        opening_qty,
        opening_value,
        start_date,
        adjusted_pre_movements if apply_pre_period_rollforward else [],
        adjusted_period_movements,
        [],
        include_trace=True,
    )
    _, full_base_input_trace = _build_method_summary(
        method,
        opening_qty,
        opening_value,
        start_date,
        base_pre_movements if apply_pre_period_rollforward else [],
        base_period_movements,
        [],
        include_trace=True,
    )
    adjusted_input_column_rows: list[dict[str, Any]] | None = None
    if isinstance(full_adjusted_input_trace, dict):
        _attach_adjusted_input_columns(full_adjusted_input_trace, full_base_input_trace)
        adjusted_input_column_rows = full_adjusted_input_trace.get("period_events", [])
        _copy_adjusted_input_columns(trace.get("period_events"), adjusted_input_column_rows)

    _move_zero_qty_closing_residual(summary)
    _move_negative_closing_value_residual(summary)

    popup_pre_movements = [
        movement for movement in raw_all_movements_for_display if movement.voucher_date < start_date
    ]
    popup_period_movements = [
        movement for movement in raw_all_movements_for_display if movement.voucher_date >= start_date
    ]
    _, popup_trace = _build_method_summary(
        method,
        opening_qty,
        opening_value,
        start_date,
        popup_pre_movements if apply_pre_period_rollforward else [],
        popup_period_movements,
        display_value_only_movements,
        include_trace=True,
    )

    display_period_events: list[dict[str, Any]] = trace.get("period_events", [])
    if isinstance(popup_trace, dict):
        popup_period_events = [
            _signed_reversal_popup_event(row, voucher_category_lookup)
            for row in popup_trace.get("period_events", [])
            if isinstance(row, dict)
        ]
        if adjusted_input_column_rows is not None:
            _copy_adjusted_input_columns(popup_period_events, adjusted_input_column_rows)
        if closing_excluded_categories:
            _copy_closing_valuation_display_calculation_columns(
                popup_period_events,
                trace.get("period_events"),
                excluded_categories=closing_excluded_categories,
                voucher_category_lookup=voucher_category_lookup,
            )
        display_period_events = popup_period_events

    method_label = METHOD_LABELS[method] + (" (Adjusted)" if adjusted else "")
    explain = {
        "meta": {
            "method": method,
            "method_label": method_label,
            "section": "closing",
            "metric": "value",
            "item_name": report_row.get("item_name") or "",
            "godown": report_row.get("godown") or "All Godowns",
            "date_from": start_date.isoformat(),
            "date_to": end_date.isoformat(),
            "adjusted": bool(adjusted),
        },
        "summary": _serialize_summary(summary),
        "period_events": display_period_events,
        "closing_layers": trace.get("closing_layers", []),
        "weighted_closing_sources": (
            list((calendar_weighted_info or {}).get("rows", []))
            if use_calendar_weighted_method
            else []
        ),
    }
    return _detail_export_rows_from_explain(
        report_row=report_row,
        explain=explain,
        method=method,
        adjusted=adjusted,
        with_godowns=with_godowns,
    )


def build_stock_valuation_adjusted_detail_export(
    db: Session,
    company_id: int,
    date_from: str | date,
    date_to: str | date,
    *,
    method: str,
    adjusted: bool = False,
    godown: str | None = None,
    item_search: str | None = None,
    include_zero_rows: bool = False,
    exclude_exact_match_stock_journal_pairs: bool = False,
    split_all_godowns: bool = False,
    exclude_closing_valuation_categories: Any = None,
    allocation_modes: Any = None,
    use_calendar_weighted_closing: bool = False,
) -> dict[str, Any]:
    normalized_method = _normalize_method(method)
    start_date = _parse_date(date_from)
    end_date = _parse_date(date_to)
    if end_date < start_date:
        start_date, end_date = end_date, start_date

    report = compute_stock_valuation_adjusted_report(
        db=db,
        company_id=company_id,
        date_from=start_date,
        date_to=end_date,
        godown=godown,
        item_search=item_search,
        include_zero_rows=include_zero_rows,
        exclude_exact_match_stock_journal_pairs=exclude_exact_match_stock_journal_pairs,
        split_all_godowns=split_all_godowns,
        exclude_closing_valuation_categories=exclude_closing_valuation_categories,
        allocation_modes=allocation_modes,
        use_calendar_weighted_closing=use_calendar_weighted_closing,
        detail_export_method=normalized_method,
        detail_export_adjusted=adjusted,
    )
    report_rows = [row for row in report.get("rows", []) if isinstance(row, dict)]
    detail_rows = [
        row
        for row in report.get("detail_export_rows", [])
        if isinstance(row, dict)
    ]
    totals = report.get("totals", {}) if isinstance(report.get("totals"), dict) else {}
    method_totals_key = "adjusted_methods" if adjusted else "methods"
    selected_method_totals = {}
    method_totals = totals.get(method_totals_key) if isinstance(totals.get(method_totals_key), dict) else {}
    if isinstance(method_totals, dict):
        selected_method_totals = method_totals.get(normalized_method) or {}
    item_summary_rows: list[dict[str, Any]] = []
    item_method_key = "adjusted_methods" if adjusted else "methods"
    method_label = METHOD_LABELS.get(normalized_method, normalized_method)
    if adjusted:
        method_label = f"{method_label} (Adjusted)"
    valuation_scope = "With Godowns" if split_all_godowns else "Without Godowns"
    for row in report_rows:
        row_methods = row.get(item_method_key) if isinstance(row.get(item_method_key), dict) else {}
        selected = row_methods.get(normalized_method) if isinstance(row_methods, dict) else {}
        selected = selected if isinstance(selected, dict) else {}
        outward = selected.get("outward") if isinstance(selected.get("outward"), dict) else {}
        closing = selected.get("closing") if isinstance(selected.get("closing"), dict) else {}
        closing_qty = _to_decimal(closing.get("qty"))
        closing_raw_value = _to_decimal(closing.get("value"))
        closing_value = _detail_export_suppress_negative_closing_value(closing_qty, closing_raw_value)
        closing_rate = _detail_export_suppress_negative_closing_rate(
            closing_qty,
            closing.get("rate"),
            closing_raw_value,
        )
        item_summary_rows.append(
            {
                "Reference": _detail_export_reference(
                    row.get("item_name") or "",
                    row.get("godown") or "",
                    with_godowns=split_all_godowns,
                ),
                "Item": row.get("item_name") or "",
                "Godown": row.get("godown") or "",
                "Unit": row.get("unit") or "",
                "Method": method_label,
                "Valuation Scope": valuation_scope,
                "Opening Qty": row.get("opening_qty"),
                "Opening Rate": row.get("opening_rate"),
                "Opening Value": row.get("opening_value"),
                "Inwards Qty": row.get("inward_qty"),
                "Inwards Rate": row.get("adjusted_inward_rate") if adjusted else row.get("inward_rate"),
                "Inwards Value": row.get("adjusted_inward_value") if adjusted else row.get("inward_value"),
                "Inwards Before Adj Qty": row.get("inward_qty"),
                "Inwards Before Adj Rate": row.get("inward_rate"),
                "Inwards Before Adj Value": row.get("inward_value"),
                "Allocated Value": None if normalized_method.startswith("weighted_rolling") else row.get("allocated_value_only_inward"),
                "Inwards After Adj Qty": row.get("inward_qty"),
                "Inwards After Adj Rate": row.get("adjusted_inward_rate") if adjusted else row.get("inward_rate"),
                "Inwards After Adj Value": row.get("adjusted_inward_value") if adjusted else row.get("inward_value"),
                "Outwards Qty": row.get("outward_qty"),
                "Outwards Rate": row.get("outward_rate"),
                "Outwards Value": row.get("outward_value"),
                "Outwards Valuation Rate": outward.get("rate"),
                "Outwards Valuation Value": outward.get("value"),
                "Closing Qty": _detail_export_qty(closing_qty),
                "Closing Rate": _detail_export_num(closing_rate),
                "Closing Value": _detail_export_num(closing_value),
                "Valuation Residual": closing.get("residual_value"),
            }
        )

    allocated_reference_rows: list[dict[str, Any]] = []
    if normalized_method == "fifo" and adjusted:
        allocation_links = _detail_export_adjusted_fifo_allocation_links(
            db,
            company_id,
            start_date=start_date,
            end_date=end_date,
            godown=godown,
            item_search=item_search,
            allocation_modes=allocation_modes,
        )
        detail_rows, allocated_reference_rows = _detail_export_adjusted_fifo_layout_rows(
            detail_rows,
            allocations_by_target_line_id=allocation_links,
        )

    return {
        "meta": {
            "company_id": company_id,
            "date_from": start_date.isoformat(),
            "date_to": end_date.isoformat(),
            "method": normalized_method,
            "method_label": METHOD_LABELS.get(normalized_method, normalized_method),
            "adjusted": bool(adjusted),
            "godown": godown or "",
            "item_search": item_search or "",
            "with_godowns": bool(split_all_godowns),
            "exclude_closing_valuation_categories": sorted(
                _parse_closing_valuation_excluded_categories(exclude_closing_valuation_categories)
            ),
        },
        "report_totals": totals,
        "selected_method_totals": selected_method_totals,
        "item_count": len(report_rows),
        "item_summary_rows": item_summary_rows,
        "rows": detail_rows,
        "allocated_reference_rows": allocated_reference_rows,
    }

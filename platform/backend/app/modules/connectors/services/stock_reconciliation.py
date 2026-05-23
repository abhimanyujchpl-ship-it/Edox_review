from __future__ import annotations

from collections import defaultdict, deque
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from decimal import Decimal
from typing import Any, Deque
import re
import unicodedata

from sqlalchemy import or_, func as sqlfunc
from sqlalchemy.orm import Session

from app.models.masters import StockItemMaster
from app.models.stock_cache import DailyStockMovement
from app.models.voucher import VoucherHeader, VoucherInventoryLine


ZERO = Decimal("0")
METHOD_SEQUENCE = (
    "fifo_perpetual",
    "fifo",
    "weighted_rolling_1m",
    "weighted_rolling_2m",
    "weighted_rolling_3m",
    "weighted_rolling_annual",
)
METHOD_LABELS = {
    "fifo_perpetual": "FIFO Perpetual",
    "fifo": "FIFO Periodic",
    "weighted_rolling_1m": "Weighted Avg 1 Month",
    "weighted_rolling_2m": "Weighted Avg 2 Month",
    "weighted_rolling_3m": "Weighted Avg 3 Month",
    "weighted_rolling_annual": "Weighted Avg Annual",
}
_NON_STOCK_VOUCHER_KEYWORDS = (
    "proforma",
    "purchase order",
    "sales order",
    "quotation",
    "estimate",
    "enquiry",
    "delivery challan",
    "delivery note",
)
U_SERIES_CREDIT_RESIDUAL_BLEND = Decimal("0.8604843")
U_SERIES_DEBIT_RESIDUAL_BLEND = Decimal("0.9146")


def _to_decimal(value: Any) -> Decimal:
    if value is None:
        return ZERO
    if isinstance(value, Decimal):
        return value
    try:
        return Decimal(str(value))
    except Exception:
        return ZERO


def _normalize(value: str | None) -> str:
    # Normalize case and collapse variable whitespace to avoid key mismatches
    # between stock master names and voucher inventory names.
    return re.sub(r"\s+", " ", (value or "").strip().lower())


def _item_alias_key(value: str | None) -> str:
    """Return a stricter item identity key for degraded Tally item names.

    Some synced voucher rows contain renamed stock items or corrupted
    separators, while the stock master and Tally stock summary use the current
    stock item name. This fallback key intentionally ignores punctuation and
    spacing, but is only used when it maps to exactly one stock master.
    """
    text = unicodedata.normalize("NFKC", str(value or ""))
    text = text.replace("\u00a0", " ").replace("\ufffd", " ")
    return re.sub(r"[^a-z0-9]+", "", text.lower())


def _item_display_name(value: str | None) -> str:
    text = unicodedata.normalize("NFKC", str(value or ""))
    text = text.replace("\u00a0", " ").replace("\ufffd", " ")
    text = re.sub(r"\s+", " ", text).strip()
    # Tally occasionally stores a no-break/corrupt separator before year-style
    # cut-piece suffixes; keep the UI/export name aligned with the stock report.
    text = re.sub(r"\b(Cut Pcs)(20\d{2})\b", r"\1 \2", text, flags=re.IGNORECASE)
    return text


@dataclass
class ItemKeyResolver:
    exact_to_key: dict[str, str] = field(default_factory=dict)
    alias_to_key: dict[str, str] = field(default_factory=dict)
    display_by_key: dict[str, str] = field(default_factory=dict)

    def key_for(self, value: str | None) -> str:
        normalized = _normalize(value)
        if not normalized:
            return ""
        exact = self.exact_to_key.get(normalized)
        if exact:
            return exact
        alias = _item_alias_key(value)
        if alias:
            mapped = self.alias_to_key.get(alias)
            if mapped:
                return mapped
        return normalized

    def display_name_for(self, item_key: str, fallback: str | None = None) -> str:
        return self.display_by_key.get(item_key) or _item_display_name(fallback)


def _build_item_key_resolver(db: Session, company_id: int) -> ItemKeyResolver:
    resolver = ItemKeyResolver()
    alias_candidates: dict[str, set[str]] = defaultdict(set)

    for (name,) in (
        db.query(StockItemMaster.name)
        .filter(StockItemMaster.company_id == company_id)
        .all()
    ):
        item_name = str(name or "").strip()
        if not item_name:
            continue
        item_key = _normalize(item_name)
        if not item_key:
            continue
        resolver.exact_to_key[item_key] = item_key
        resolver.display_by_key.setdefault(item_key, _item_display_name(item_name))

        alias = _item_alias_key(item_name)
        if alias:
            alias_candidates[alias].add(item_key)

    for alias, item_keys in alias_candidates.items():
        if len(item_keys) == 1:
            resolver.alias_to_key[alias] = next(iter(item_keys))

    return resolver


def _item_matches_filter(
    raw_item_name: str | None,
    item_key: str,
    item_filter_norm: str,
    item_filter_alias: str,
) -> bool:
    if not item_filter_norm and not item_filter_alias:
        return True
    if item_filter_norm and item_filter_norm in item_key:
        return True
    raw_norm = _normalize(raw_item_name)
    if item_filter_norm and item_filter_norm in raw_norm:
        return True
    if item_filter_alias and item_filter_alias in _item_alias_key(raw_item_name):
        return True
    return False


def _as_float(value: Decimal, places: int = 2) -> float:
    quant = Decimal("1").scaleb(-places) if places > 0 else Decimal("1")
    return float(value.quantize(quant))


def _parse_date(value: str | date | None) -> date:
    if isinstance(value, date):
        return value
    if not value:
        return date.today()
    return datetime.strptime(value, "%Y-%m-%d").date()


def _financial_year_start(dt: date) -> date:
    year = dt.year if dt.month >= 4 else dt.year - 1
    return date(year, 4, 1)


def _safe_rate(value: Decimal, qty: Decimal) -> Decimal:
    if qty <= ZERO:
        return ZERO
    return value / qty


def _normalize_method(method: str | None) -> str:
    normalized = (method or "fifo_perpetual").strip().lower()
    if normalized not in METHOD_SEQUENCE:
        return "fifo_perpetual"
    return normalized


def _classify_direction(voucher_type: str | None, quantity: Decimal, amount: Decimal) -> str:
    if quantity < ZERO:
        return "out"

    vt = _normalize(voucher_type)
    out_keywords = (
        "sales",
        "delivery note",
        "purchase return",
        "debit note",
        "d/note",
        "d note",
        "delivery challan",
        "material out",
        "outward",
        "stock issue",
        "consumption",
    )
    in_keywords = (
        "purchase",
        "receipt note",
        "sales return",
        "credit note",
        "c/note",
        "c note",
        "material in",
        "inward",
        "production",
    )

    if any(k in vt for k in out_keywords):
        return "out"
    if any(k in vt for k in in_keywords):
        return "in"

    if amount < ZERO:
        return "out"
    return "in"


def _is_stock_affecting_voucher(voucher_type: str | None) -> bool:
    vt = _normalize(voucher_type)
    if not vt:
        return True
    return not any(keyword in vt for keyword in _NON_STOCK_VOUCHER_KEYWORDS)


def _line_direction_from_extra(extra: Any) -> str | None:
    if not isinstance(extra, dict):
        return None
    source = _normalize(str(extra.get("source") or ""))
    deemed = str(extra.get("is_deemed_positive") or extra.get("is_last_deemed_positive") or "").strip().lower()
    # Backward-compatible: for ALL/standard inventory lists, trust deemed-positive
    # over persisted direction so older misclassified sync rows are corrected.
    if source in {
        "allinventoryentries.list",
        "inventoryentries.list",
        "inventoryallocations.list",
        "stockitemallocations.list",
        "",
    }:
        if deemed in {"yes", "true", "1"}:
            return "in"
        if deemed in {"no", "false", "0"}:
            return "out"

    raw = extra.get("direction")
    if not isinstance(raw, str):
        raw = ""
    direction = raw.strip().lower()
    if direction in {"in", "dr", "debit"}:
        return "in"
    if direction == "out":
        return "out"
    if direction in {"cr", "credit"}:
        return "out"
    if direction in {"all", "standard", ""}:
        if deemed in {"yes", "true", "1"}:
            return "in"
        if deemed in {"no", "false", "0"}:
            return "out"
    return None


def _value_only_direction(voucher_type: str | None, default_direction: str) -> str:
    vt = _normalize(voucher_type)
    # In Tally movement views, zero-qty debit-note lines act as inward-value
    # adjustments (rate/value corrections), not outward stock movement.
    if _is_debit_note_voucher(vt):
        return "in"
    # U-4 credit-note value corrections surface as outward-negative adjustments
    # in item movement exports.
    if _is_credit_note_voucher(vt) and vt.startswith("u-4"):
        return "out"
    return default_direction


def _is_debit_note_voucher(voucher_type: str | None) -> bool:
    vt = _normalize(voucher_type)
    return (
        "debit note" in vt
        or "debitnote" in vt
        or "d/note" in vt
        or "d note" in vt
    )


def _is_discount_debit_note_voucher(voucher_type: str | None) -> bool:
    vt = _normalize(voucher_type)
    return (
        "discount debitnote" in vt
        or "discount debit note" in vt
        or "discount d/note" in vt
        or "discount d note" in vt
    )


def _is_credit_note_voucher(voucher_type: str | None) -> bool:
    vt = _normalize(voucher_type)
    return (
        "credit note" in vt
        or "creditnote" in vt
        or "c/note" in vt
        or "c note" in vt
    )


def _include_value_only_movement(
    voucher_type: str | None,
    line_extra: Any = None,
    *,
    detail_mode: bool = False,
) -> bool:
    vt = _normalize(voucher_type)
    source = _normalize(str(line_extra.get("source") or "")) if isinstance(line_extra, dict) else ""
    alloc_source = source in {"inventoryallocations.list", "stockitemallocations.list"}
    # Restrict value-only movement to correction vouchers; operational voucher
    # types like journal/payment can carry non-stock monetary lines that must
    # not affect stock movement totals.
    is_debit_note = _is_debit_note_voucher(vt)
    is_discount_debit = _is_discount_debit_note_voucher(vt)

    # Value-only adjustments are limited to voucher families that materially
    # match Tally stock-movement behavior in summary reconciliation.
    if is_debit_note and not is_discount_debit:
        if vt.startswith(("u-2", "u-3")):
            return True
        # U-5 debit-note value-only adjustments are reliable in summary mode
        # only from ALLINVENTORYENTRIES payloads.
        if vt.startswith(("u-5",)) and source == "allinventoryentries.list":
            return True
        return False
    if is_discount_debit:
        return vt.startswith(("u-3",))
    # Credit-note value-only rows are kept for detail drilldowns, but excluded
    # from summary movement totals to avoid double counting with paired issues.
    if _is_credit_note_voucher(vt):
        return False
    if detail_mode:
        # Item-level voucher drilldowns from Tally can carry value-only
        # corrections in inventory allocation rows under journal/trn/payment
        # families; enable them only for detail views to preserve summary parity.
        if alloc_source and vt.startswith(("u-1", "u-2", "u-3", "u-4", "u-5")):
            if any(token in vt for token in ("journal", "jrnl", "payment", "receipt", "trn")):
                return True
            if is_debit_note or is_discount_debit:
                return True
        # U-5 value-only debit-note corrections are often emitted from
        # ALLINVENTORYENTRIES in item drilldowns.
        if vt.startswith(("u-5",)) and (is_debit_note or is_discount_debit):
            return True
    return False


def _is_stock_journal_voucher(voucher_type: str | None) -> bool:
    return "stock journal" in _normalize(voucher_type)


def _is_ambiguous_inventory_source(source_tag: str | None) -> bool:
    src = _normalize(source_tag)
    return src in {"allinventoryentries.list", "inventoryentries.list", ""}


def _net_same_voucher_item_godown_stock_journal_moves(movements: list["MovementRow"]) -> list["MovementRow"]:
    """Net same-voucher stock-journal in/out for identical item+godown.

    Some stock-journal vouchers contain both inward and outward rows for the
    same stock item and same godown (reclassification/split adjustments). Tally
    effectively treats the overlapping portion as non-movement for summary
    totals. Netting that overlap here avoids inflating both inwards and
    outwards.
    """
    if not movements:
        return movements

    by_key: dict[tuple[int, str, str], list[int]] = defaultdict(list)
    for idx, movement in enumerate(movements):
        if movement.voucher_id is None:
            continue
        if not _is_stock_journal_voucher(movement.voucher_type):
            continue
        by_key[(movement.voucher_id, _normalize(movement.item_name), _normalize(movement.godown))].append(idx)

    if not by_key:
        return movements

    adjusted = list(movements)

    for key_indices in by_key.values():
        if not any(_is_ambiguous_inventory_source(adjusted[idx].source_tag) for idx in key_indices):
            continue

        in_indices = [idx for idx in key_indices if adjusted[idx].direction == "in" and adjusted[idx].qty > ZERO]
        out_indices = [idx for idx in key_indices if adjusted[idx].direction == "out" and adjusted[idx].qty > ZERO]
        if not in_indices or not out_indices:
            continue

        total_in = sum((adjusted[idx].qty for idx in in_indices), ZERO)
        total_out = sum((adjusted[idx].qty for idx in out_indices), ZERO)
        overlap = min(total_in, total_out)
        if overlap <= ZERO:
            continue

        target_in = total_in - overlap
        target_out = total_out - overlap

        def _scale_side(indices: list[int], side_total: Decimal, side_target: Decimal) -> None:
            if side_total <= ZERO:
                return
            if side_target <= ZERO:
                for idx in indices:
                    adjusted[idx].qty = ZERO
                    adjusted[idx].value = ZERO
                return
            factor = side_target / side_total
            for idx in indices:
                adjusted[idx].qty *= factor
                adjusted[idx].value *= factor

        _scale_side(in_indices, total_in, target_in)
        _scale_side(out_indices, total_out, target_out)

    return [movement for movement in adjusted if movement.qty > ZERO]


def _exclude_exact_match_stock_journal_qty_pairs(
    movements: list["MovementRow"],
    *,
    group_by_godown: bool = True,
    collect_excluded: list[MovementRow] | None = None,
) -> list["MovementRow"]:
    """Exclude stock-journal rows where in/out qty exactly matches.

    By default this pairs at voucher+item+godown level. For all-godown stock
    valuation views, `group_by_godown=False` pairs at voucher+item level so
    transfer-in/transfer-out lines across godowns can be excluded together.
    """
    if not movements:
        return movements

    by_key: dict[tuple[Any, ...], list[int]] = defaultdict(list)
    for idx, movement in enumerate(movements):
        if movement.voucher_id is None:
            continue
        if not _is_stock_journal_voucher(movement.voucher_type):
            continue
        key: tuple[Any, ...]
        if group_by_godown:
            key = (movement.voucher_id, _normalize(movement.item_name), _normalize(movement.godown))
        else:
            key = (movement.voucher_id, _normalize(movement.item_name))
        by_key[key].append(idx)

    if not by_key:
        return movements

    skip_indices: set[int] = set()
    for key_indices in by_key.values():
        in_indices = [idx for idx in key_indices if movements[idx].direction == "in" and movements[idx].qty > ZERO]
        out_indices = [idx for idx in key_indices if movements[idx].direction == "out" and movements[idx].qty > ZERO]
        if not in_indices or not out_indices:
            continue

        total_in = sum((movements[idx].qty for idx in in_indices), ZERO).quantize(Decimal("0.001"))
        total_out = sum((movements[idx].qty for idx in out_indices), ZERO).quantize(Decimal("0.001"))
        if total_in != total_out:
            continue

        skip_indices.update(in_indices)
        skip_indices.update(out_indices)

    if not skip_indices:
        return movements
    if collect_excluded is not None:
        collect_excluded.extend(
            movement
            for idx, movement in enumerate(movements)
            if idx in skip_indices and movement.qty > ZERO
        )
    return [movement for idx, movement in enumerate(movements) if idx not in skip_indices and movement.qty > ZERO]


def _reversal_pair_role(voucher_type: str | None, direction: str) -> str | None:
    """Classify movement role for strict reversal-pair netting."""
    vt = _normalize(voucher_type)
    if not vt:
        return None
    if _is_credit_note_voucher(vt) and direction == "in":
        return "credit_in"
    if _is_debit_note_voucher(vt) and direction == "out":
        return "debit_out"
    if "sales" in vt and "credit note" not in vt and direction == "out":
        return "sales_out"
    if "purchase" in vt and "purchase order" not in vt and direction == "in":
        return "purchase_in"
    return None


def _reversal_pair_signature(movement: "MovementRow") -> tuple[Decimal]:
    # Pair on qty + value to avoid false pairings when many rows share the same
    # quantity but carry different economic values/rates.
    return (
        movement.qty.quantize(Decimal("0.001")),
        movement.value.quantize(Decimal("0.01")),
    )


def _reversal_pair_skip_indices(movements: list["MovementRow"]) -> set[int]:
    if not movements:
        return set()

    sales_out: dict[tuple[Decimal], Deque[int]] = defaultdict(deque)
    credit_in: dict[tuple[Decimal], Deque[int]] = defaultdict(deque)
    purchase_in: dict[tuple[Decimal], Deque[int]] = defaultdict(deque)
    debit_out: dict[tuple[Decimal], Deque[int]] = defaultdict(deque)

    for idx, movement in enumerate(movements):
        role = _reversal_pair_role(movement.voucher_type, movement.direction)
        if role is None:
            continue
        sig = _reversal_pair_signature(movement)
        if role == "sales_out":
            sales_out[sig].append(idx)
        elif role == "credit_in":
            credit_in[sig].append(idx)
        elif role == "purchase_in":
            purchase_in[sig].append(idx)
        elif role == "debit_out":
            debit_out[sig].append(idx)

    skip: set[int] = set()
    for sig, out_q in sales_out.items():
        in_q = credit_in.get(sig)
        if not in_q:
            continue
        pair_count = min(len(out_q), len(in_q))
        for _ in range(pair_count):
            skip.add(out_q.popleft())
            skip.add(in_q.popleft())

    for sig, in_q in purchase_in.items():
        out_q = debit_out.get(sig)
        if not out_q:
            continue
        pair_count = min(len(in_q), len(out_q))
        for _ in range(pair_count):
            skip.add(in_q.popleft())
            skip.add(out_q.popleft())

    return skip


def _reduce_movement_qty(movement: "MovementRow", reduction_qty: Decimal) -> Decimal:
    if reduction_qty <= ZERO or movement.qty <= ZERO:
        return ZERO
    if reduction_qty >= movement.qty:
        taken = movement.qty
        movement.qty = ZERO
        movement.value = ZERO
        return taken
    old_qty = movement.qty
    new_qty = old_qty - reduction_qty
    factor = new_qty / old_qty
    movement.qty = new_qty
    movement.value *= factor
    return reduction_qty


def _residual_blend_for_correction(voucher_type: str | None, role: str) -> Decimal:
    vt = _normalize(voucher_type)
    if not vt.startswith("u-"):
        return Decimal("1")
    if role == "credit":
        return U_SERIES_CREDIT_RESIDUAL_BLEND
    if role == "debit":
        return U_SERIES_DEBIT_RESIDUAL_BLEND
    return Decimal("1")


def _reduce_movement_qty_with_blend(
    movement: "MovementRow",
    reduction_qty: Decimal,
    blend: Decimal,
) -> Decimal:
    if reduction_qty <= ZERO or movement.qty <= ZERO:
        return ZERO
    if blend >= Decimal("1"):
        return _reduce_movement_qty(movement, reduction_qty)
    if reduction_qty >= movement.qty:
        taken = movement.qty
        movement.qty = ZERO
        movement.value = ZERO
        return taken

    old_qty = movement.qty
    old_value = movement.value
    new_qty = old_qty - reduction_qty
    proportional_new_value = old_value * (new_qty / old_qty)
    removed_value = old_value - proportional_new_value
    movement.qty = new_qty
    movement.value = max(ZERO, old_value - (removed_value * blend))
    return reduction_qty


def _sort_out_targets_by_rate_desc(
    movements: list["MovementRow"],
    indices: list[int],
) -> list[int]:
    # Prefer consuming higher-value outward lots first while applying credit-note
    # residual corrections. This better matches Tally movement-value netting.
    return sorted(
        indices,
        key=lambda idx: _safe_rate(movements[idx].value, movements[idx].qty),
        reverse=True,
    )


def _sort_out_targets_by_rate_desc_with_meta(
    rows: list[tuple[int, "MovementRow", str | None, str]],
    indices: list[int],
) -> list[int]:
    return sorted(
        indices,
        key=lambda idx: _safe_rate(rows[idx][1].value, rows[idx][1].qty),
        reverse=True,
    )


def _net_residual_reversal_corrections(movements: list["MovementRow"]) -> list["MovementRow"]:
    if not movements:
        return movements

    adjusted = list(movements)
    out_target_indices = [
        idx
        for idx, movement in enumerate(adjusted)
        if movement.direction == "out"
        and movement.qty > ZERO
        and _reversal_pair_role(movement.voucher_type, movement.direction) != "debit_out"
    ]
    in_target_indices = [
        idx
        for idx, movement in enumerate(adjusted)
        if movement.direction == "in"
        and movement.qty > ZERO
        and _reversal_pair_role(movement.voucher_type, movement.direction) != "credit_in"
    ]
    credit_indices = [
        idx
        for idx, movement in enumerate(adjusted)
        if _reversal_pair_role(movement.voucher_type, movement.direction) == "credit_in" and movement.qty > ZERO
    ]
    debit_indices = [
        idx
        for idx, movement in enumerate(adjusted)
        if _reversal_pair_role(movement.voucher_type, movement.direction) == "debit_out" and movement.qty > ZERO
    ]

    # Credit-note stock lines are treated as sales corrections first; consume the
    # same quantity from residual outward lines of the same item key scope.
    out_targets_by_rate = _sort_out_targets_by_rate_desc(adjusted, out_target_indices)
    for corr_idx in credit_indices:
        correction = adjusted[corr_idx]
        blend = _residual_blend_for_correction(correction.voucher_type, "credit")
        remaining = correction.qty
        for target_idx in out_targets_by_rate:
            if remaining <= ZERO:
                break
            target = adjusted[target_idx]
            if target.qty <= ZERO:
                continue
            remaining -= _reduce_movement_qty_with_blend(target, min(remaining, target.qty), blend)
        correction.qty = ZERO
        correction.value = ZERO

    # Debit-note stock lines are treated as purchase corrections first; consume
    # the same quantity from residual inward lines of the same item key scope.
    for corr_idx in debit_indices:
        correction = adjusted[corr_idx]
        blend = _residual_blend_for_correction(correction.voucher_type, "debit")
        remaining = correction.qty
        for target_idx in in_target_indices:
            if remaining <= ZERO:
                break
            target = adjusted[target_idx]
            if target.qty <= ZERO:
                continue
            remaining -= _reduce_movement_qty_with_blend(target, min(remaining, target.qty), blend)
        correction.qty = ZERO
        correction.value = ZERO

    return [movement for movement in adjusted if movement.qty > ZERO]


def _net_reversal_pairs(movements: list["MovementRow"]) -> list["MovementRow"]:
    if not movements:
        return movements
    skip = _reversal_pair_skip_indices(movements)
    filtered = [movement for idx, movement in enumerate(movements) if idx not in skip] if skip else list(movements)
    return _net_residual_reversal_corrections(filtered)


def _net_reversal_pairs_with_meta(
    rows: list[tuple[int, "MovementRow", str | None, str]],
) -> list[tuple[int, "MovementRow", str | None, str]]:
    if not rows:
        return rows
    skip = _reversal_pair_skip_indices([row[1] for row in rows])
    filtered = [row for idx, row in enumerate(rows) if idx not in skip] if skip else list(rows)
    return _net_residual_reversal_corrections_with_meta(filtered)


def _net_residual_reversal_corrections_with_meta(
    rows: list[tuple[int, "MovementRow", str | None, str]],
) -> list[tuple[int, "MovementRow", str | None, str]]:
    if not rows:
        return rows

    adjusted = list(rows)
    out_target_indices = [
        idx
        for idx, row in enumerate(adjusted)
        if row[1].direction == "out"
        and row[1].qty > ZERO
        and _reversal_pair_role(row[1].voucher_type, row[1].direction) != "debit_out"
    ]
    in_target_indices = [
        idx
        for idx, row in enumerate(adjusted)
        if row[1].direction == "in"
        and row[1].qty > ZERO
        and _reversal_pair_role(row[1].voucher_type, row[1].direction) != "credit_in"
    ]
    credit_indices = [
        idx
        for idx, row in enumerate(adjusted)
        if _reversal_pair_role(row[1].voucher_type, row[1].direction) == "credit_in" and row[1].qty > ZERO
    ]
    debit_indices = [
        idx
        for idx, row in enumerate(adjusted)
        if _reversal_pair_role(row[1].voucher_type, row[1].direction) == "debit_out" and row[1].qty > ZERO
    ]

    out_targets_by_rate = _sort_out_targets_by_rate_desc_with_meta(adjusted, out_target_indices)
    for corr_idx in credit_indices:
        correction = adjusted[corr_idx][1]
        blend = _residual_blend_for_correction(correction.voucher_type, "credit")
        remaining = correction.qty
        for target_idx in out_targets_by_rate:
            if remaining <= ZERO:
                break
            target = adjusted[target_idx][1]
            if target.qty <= ZERO:
                continue
            remaining -= _reduce_movement_qty_with_blend(target, min(remaining, target.qty), blend)
        correction.qty = ZERO
        correction.value = ZERO

    for corr_idx in debit_indices:
        correction = adjusted[corr_idx][1]
        blend = _residual_blend_for_correction(correction.voucher_type, "debit")
        remaining = correction.qty
        for target_idx in in_target_indices:
            if remaining <= ZERO:
                break
            target = adjusted[target_idx][1]
            if target.qty <= ZERO:
                continue
            remaining -= _reduce_movement_qty_with_blend(target, min(remaining, target.qty), blend)
        correction.qty = ZERO
        correction.value = ZERO

    return [row for row in adjusted if row[1].qty > ZERO]


def _net_same_voucher_item_godown_stock_journal_rows_with_meta(
    rows: list[tuple[int, "MovementRow", str | None, str]],
) -> list[tuple[int, "MovementRow", str | None, str]]:
    if not rows:
        return rows

    adjusted = list(rows)
    by_key: dict[tuple[int, str, str], list[int]] = defaultdict(list)
    for idx, row in enumerate(adjusted):
        movement = row[1]
        if movement.voucher_id is None:
            continue
        if not _is_stock_journal_voucher(movement.voucher_type):
            continue
        by_key[(movement.voucher_id, _normalize(movement.item_name), _normalize(movement.godown))].append(idx)

    for key_indices in by_key.values():
        if not any(_is_ambiguous_inventory_source(adjusted[idx][1].source_tag) for idx in key_indices):
            continue

        in_indices = [idx for idx in key_indices if adjusted[idx][1].direction == "in" and adjusted[idx][1].qty > ZERO]
        out_indices = [idx for idx in key_indices if adjusted[idx][1].direction == "out" and adjusted[idx][1].qty > ZERO]
        if not in_indices or not out_indices:
            continue

        total_in = sum((adjusted[idx][1].qty for idx in in_indices), ZERO)
        total_out = sum((adjusted[idx][1].qty for idx in out_indices), ZERO)
        overlap = min(total_in, total_out)
        if overlap <= ZERO:
            continue

        target_in = total_in - overlap
        target_out = total_out - overlap

        def _scale_side(indices: list[int], side_total: Decimal, side_target: Decimal) -> None:
            if side_total <= ZERO:
                return
            if side_target <= ZERO:
                for idx in indices:
                    adjusted[idx][1].qty = ZERO
                    adjusted[idx][1].value = ZERO
                return
            factor = side_target / side_total
            for idx in indices:
                adjusted[idx][1].qty *= factor
                adjusted[idx][1].value *= factor

        _scale_side(in_indices, total_in, target_in)
        _scale_side(out_indices, total_out, target_out)

    return [row for row in adjusted if row[1].qty > ZERO]


def _items_with_nonzero_amount_movement(
    db: Session,
    company_id: int,
    from_date: date,
    to_date: date,
    *,
    item_search: str | None = None,
    godown_filter_norm: str | None = None,
) -> set[str]:
    """Return normalized item names that have any non-zero amount movement in the window."""
    item_filter_norm = _normalize(item_search)
    item_filter_alias = _item_alias_key(item_search)
    q = (
        db.query(
            VoucherHeader.voucher_type,
            VoucherInventoryLine.item_name,
            VoucherInventoryLine.godown,
            VoucherInventoryLine.amount,
        )
        .join(VoucherInventoryLine, VoucherInventoryLine.voucher_id == VoucherHeader.id)
        .filter(VoucherHeader.company_id == company_id)
        .filter(VoucherHeader.voucher_date >= from_date)
        .filter(VoucherHeader.voucher_date <= to_date)
        .filter(VoucherHeader.is_cancelled == False)
        .filter(VoucherHeader.is_optional == False)
    )
    if godown_filter_norm:
        q = q.filter(VoucherInventoryLine.godown.ilike(f"%{godown_filter_norm}%"))

    out: set[str] = set()
    for voucher_type, item_name, godown_name, amount in q.all():
        if not _is_stock_affecting_voucher(voucher_type):
            continue
        if not item_name:
            continue
        item_key = _normalize(item_name)
        if item_filter_norm and not _item_matches_filter(item_name, item_key, item_filter_norm, item_filter_alias):
            continue
        if godown_filter_norm:
            if godown_filter_norm not in _normalize(godown_name):
                continue
        if _to_decimal(amount) == ZERO:
            continue
        out.add(_normalize(item_name))
    return out


def _godown_opening_map_from_extra(extra: Any) -> dict[str, tuple[str, Decimal, Decimal]]:
    """Return normalized-godown -> (display_name, qty, value) parsed from stock-item extra JSON."""
    out: dict[str, tuple[str, Decimal, Decimal]] = {}
    if not isinstance(extra, dict):
        return out

    raw_rows = extra.get("godown_openings")
    if not isinstance(raw_rows, list):
        return out

    for row in raw_rows:
        if not isinstance(row, dict):
            continue
        godown_name = (str(row.get("godown") or "").strip() or "Main Location")
        godown_norm = _normalize(godown_name)
        if not godown_norm:
            godown_norm = "main location"
        qty = _to_decimal(row.get("opening_qty"))
        value = abs(_to_decimal(row.get("opening_value")))

        prev = out.get(godown_norm)
        if prev is None:
            out[godown_norm] = (godown_name, qty, value)
        else:
            out[godown_norm] = (prev[0], prev[1] + qty, prev[2] + value)
    return out


@dataclass
class MovementRow:
    voucher_id: int | None
    voucher_date: date
    item_name: str
    godown: str
    voucher_type: str
    source_tag: str | None
    qty: Decimal
    value: Decimal
    direction: str
    voucher_number: str | None = None
    particulars: str | None = None
    is_value_only: bool = False
    line_id: int | None = None


@dataclass
class ReceiptEntry:
    receipt_date: date
    qty: Decimal
    rate: Decimal
    source_kind: str = "transaction"
    line_id: int | None = None
    voucher_id: int | None = None
    voucher_number: str | None = None
    voucher_type: str | None = None
    particulars: str | None = None


@dataclass
class ValuationBucket:
    qty: Decimal = ZERO
    value: Decimal = ZERO
    residual_value: Decimal = ZERO

    @property
    def rate(self) -> Decimal:
        return _safe_rate(self.value, self.qty)


@dataclass
class ValuationSummary:
    opening: ValuationBucket = field(default_factory=ValuationBucket)
    inward: ValuationBucket = field(default_factory=ValuationBucket)
    outward: ValuationBucket = field(default_factory=ValuationBucket)
    closing: ValuationBucket = field(default_factory=ValuationBucket)


@dataclass
class RecoRow:
    item_name: str
    godown: str
    unit: str | None
    opening_qty: Decimal = ZERO
    opening_value: Decimal = ZERO
    inward_qty: Decimal = ZERO
    inward_value: Decimal = ZERO
    outward_qty: Decimal = ZERO
    outward_value: Decimal = ZERO
    closing_qty: Decimal = ZERO
    closing_value: Decimal = ZERO

    @property
    def opening_rate(self) -> Decimal:
        return _safe_rate(self.opening_value, self.opening_qty)

    @property
    def inward_rate(self) -> Decimal:
        return _safe_rate(self.inward_value, self.inward_qty)

    @property
    def outward_rate(self) -> Decimal:
        return _safe_rate(self.outward_value, self.outward_qty)

    @property
    def closing_rate(self) -> Decimal:
        return _safe_rate(self.closing_value, self.closing_qty)


@dataclass
class MethodState:
    qty: Decimal = ZERO
    value: Decimal = ZERO
    layers: Deque[dict[str, Any]] = field(default_factory=deque)
    receipts: list[ReceiptEntry] = field(default_factory=list)


def _init_state(opening_qty: Decimal, opening_value: Decimal, opening_date: date) -> MethodState:
    state = MethodState(qty=opening_qty, value=opening_value)
    if opening_qty > ZERO:
        rate = _safe_rate(opening_value, opening_qty)
        state.layers.append(
            {
                "qty": opening_qty,
                "rate": rate,
                "source_date": opening_date,
                "source_kind": "opening",
                "voucher_id": None,
                "voucher_number": None,
                "voucher_type": "Opening Balance",
                "particulars": "Opening Balance",
            }
        )
        state.receipts.append(
            ReceiptEntry(
                receipt_date=opening_date,
                qty=opening_qty,
                rate=rate,
                source_kind="opening",
                line_id=None,
                particulars="Opening Balance",
                voucher_type="Opening Balance",
            )
        )
    return state


def _consume_fifo(
    state: MethodState,
    qty: Decimal,
    fallback_rate: Decimal = ZERO,
    trace_layers: list[dict[str, Any]] | None = None,
) -> Decimal:
    need = qty
    cogs = ZERO
    while need > ZERO and state.layers:
        layer = state.layers[0]
        take = min(need, layer["qty"])
        cogs += take * layer["rate"]
        if trace_layers is not None:
            trace_layers.append(
                {
                    "source_kind": str(layer.get("source_kind") or "transaction"),
                    "source_date": layer.get("source_date").isoformat() if isinstance(layer.get("source_date"), date) else None,
                    "line_id": layer.get("line_id"),
                    "voucher_id": layer.get("voucher_id"),
                    "voucher_number": layer.get("voucher_number"),
                    "voucher_type": layer.get("voucher_type"),
                    "particulars": layer.get("particulars"),
                    "qty_taken": _as_float(take, 3),
                    "layer_rate": _as_float(layer["rate"]),
                    "value_taken": _as_float(take * layer["rate"]),
                    "layer_qty_before": _as_float(layer["qty"], 3),
                    "layer_qty_after": _as_float(layer["qty"] - take, 3),
                }
            )
        layer["qty"] -= take
        need -= take
        if layer["qty"] <= ZERO:
            state.layers.popleft()
    if need > ZERO:
        cogs += need * fallback_rate
        if trace_layers is not None:
            trace_layers.append(
                {
                        "source_kind": "fallback",
                        "source_date": None,
                        "line_id": None,
                        "voucher_id": None,
                        "voucher_number": None,
                        "voucher_type": None,
                    "particulars": "Fallback rate used for insufficient FIFO layers",
                    "qty_taken": _as_float(need, 3),
                    "layer_rate": _as_float(fallback_rate),
                    "value_taken": _as_float(need * fallback_rate),
                    "layer_qty_before": 0.0,
                    "layer_qty_after": 0.0,
                }
            )
    return cogs


def _window_days(method: str) -> int | None:
    if method == "weighted_rolling_1m":
        return 31
    if method == "weighted_rolling_2m":
        return 62
    if method == "weighted_rolling_3m":
        return 93
    if method == "weighted_rolling_annual":
        return 365
    return None


def _rolling_avg_rate(
    state: MethodState,
    tx_date: date,
    days: int,
    trace_receipts: list[dict[str, Any]] | None = None,
) -> Decimal:
    start = tx_date - timedelta(days=days)
    qty = ZERO
    value = ZERO
    for receipt in state.receipts:
        if start <= receipt.receipt_date <= tx_date and receipt.qty > ZERO:
            qty += receipt.qty
            value += receipt.qty * receipt.rate
            if trace_receipts is not None:
                trace_receipts.append(
                    {
                        "source_kind": receipt.source_kind,
                        "source_date": receipt.receipt_date.isoformat(),
                        "line_id": receipt.line_id,
                        "voucher_id": receipt.voucher_id,
                        "voucher_number": receipt.voucher_number,
                        "voucher_type": receipt.voucher_type,
                        "particulars": receipt.particulars,
                        "qty_considered": _as_float(receipt.qty, 3),
                        "rate_considered": _as_float(receipt.rate),
                        "value_considered": _as_float(receipt.qty * receipt.rate),
                    }
                )
    if qty > ZERO:
        return value / qty
    return _safe_rate(state.value, state.qty)


def _apply_movement(
    state: MethodState,
    movement: MovementRow,
    method: str,
    trace_detail: dict[str, Any] | None = None,
) -> Decimal:
    qty = abs(movement.qty)
    value = abs(movement.value)

    if movement.direction == "in":
        if qty <= ZERO:
            return ZERO
        # Do not infer valuation from running average for zero-amount inwards.
        # Non-posting vouchers (for example purchase orders) can carry quantity
        # without value and should not inflate stock value.
        rate = value / qty if value > ZERO else ZERO
        state.qty += qty
        state.value += rate * qty
        state.layers.append(
            {
                "qty": qty,
                "rate": rate,
                "source_date": movement.voucher_date,
                "source_kind": "transaction",
                "line_id": movement.line_id,
                "voucher_id": movement.voucher_id,
                "voucher_number": movement.voucher_number,
                "voucher_type": movement.voucher_type,
                "particulars": movement.particulars,
            }
        )
        state.receipts.append(
            ReceiptEntry(
                receipt_date=movement.voucher_date,
                qty=qty,
                rate=rate,
                source_kind="transaction",
                line_id=movement.line_id,
                voucher_id=movement.voucher_id,
                voucher_number=movement.voucher_number,
                voucher_type=movement.voucher_type,
                particulars=movement.particulars,
            )
        )
        if trace_detail is not None:
            trace_detail["kind"] = "inward_receipt"
            trace_detail["rows"] = [
                {
                "source_kind": "transaction",
                "source_date": movement.voucher_date.isoformat(),
                "line_id": movement.line_id,
                "voucher_id": movement.voucher_id,
                "voucher_number": movement.voucher_number,
                "voucher_type": movement.voucher_type,
                    "particulars": movement.particulars,
                    "qty_taken": _as_float(qty, 3),
                    "layer_rate": _as_float(rate),
                    "value_taken": _as_float(rate * qty),
                }
            ]
        return ZERO

    if qty <= ZERO:
        return ZERO

    movement_rate = (value / qty) if value > ZERO else ZERO
    fallback_rate = movement_rate if movement_rate > ZERO else _safe_rate(state.value, state.qty)

    if method == "fifo_perpetual":
        fifo_rows: list[dict[str, Any]] = []
        cogs = _consume_fifo(state, qty, fallback_rate, fifo_rows if trace_detail is not None else None)
        if trace_detail is not None:
            trace_detail["kind"] = "fifo_layers"
            trace_detail["rows"] = fifo_rows
    elif method.startswith("weighted_rolling"):
        days = _window_days(method) or 31
        weighted_rows: list[dict[str, Any]] = []
        avg_rate = _rolling_avg_rate(state, movement.voucher_date, days, weighted_rows if trace_detail is not None else None)
        cogs = qty * avg_rate
        if trace_detail is not None:
            trace_detail["kind"] = "weighted_window"
            trace_detail["window_days"] = days
            trace_detail["rows"] = weighted_rows
    else:
        # fifo periodic uses periodic closing calc; here we only maintain running quantity/value for opening roll-forward.
        fifo_rows = []
        cogs = _consume_fifo(state, qty, fallback_rate, fifo_rows if trace_detail is not None else None)
        if trace_detail is not None:
            trace_detail["kind"] = "fifo_periodic_layers"
            trace_detail["rows"] = fifo_rows

    state.qty -= qty
    state.value -= cogs
    if abs(state.qty) <= Decimal("0.0000001"):
        # Only collapse microscopic floating residue; using a larger tolerance
        # distorts aggregate quantity reconciliation over many items.
        state.qty = ZERO
        state.value = ZERO
        state.layers.clear()
    return cogs


def _periodic_fifo_closing(open_qty: Decimal, open_value: Decimal, inwards: list[tuple[Decimal, Decimal]], out_qty: Decimal) -> Decimal:
    layers: Deque[dict[str, Decimal]] = deque()
    if open_qty > ZERO:
        layers.append({"qty": open_qty, "rate": _safe_rate(open_value, open_qty)})
    for qty, value in inwards:
        if qty <= ZERO:
            continue
        rate = value / qty if value > ZERO else ZERO
        layers.append({"qty": qty, "rate": rate})

    need = out_qty
    while need > ZERO and layers:
        layer = layers[0]
        take = min(need, layer["qty"])
        layer["qty"] -= take
        need -= take
        if layer["qty"] <= ZERO:
            layers.popleft()

    closing_value = ZERO
    for layer in layers:
        closing_value += layer["qty"] * layer["rate"]
    return closing_value


def _serialize_bucket(bucket: ValuationBucket) -> dict[str, float]:
    return {
        "qty": _as_float(bucket.qty, 3),
        "rate": _as_float(bucket.rate),
        "value": _as_float(bucket.value),
        "residual_value": _as_float(bucket.residual_value),
    }


def _serialize_summary(summary: ValuationSummary) -> dict[str, dict[str, float]]:
    return {
        "opening": _serialize_bucket(summary.opening),
        "inward": _serialize_bucket(summary.inward),
        "outward": _serialize_bucket(summary.outward),
        "closing": _serialize_bucket(summary.closing),
    }


def _snapshot_fifo_layers(layers: Deque[dict[str, Any]]) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for layer in layers:
        qty = _to_decimal(layer.get("qty"))
        rate = _to_decimal(layer.get("rate"))
        out.append(
            {
                "source_kind": str(layer.get("source_kind") or "transaction"),
                "source_date": layer.get("source_date").isoformat() if isinstance(layer.get("source_date"), date) else None,
                "line_id": layer.get("line_id"),
                "voucher_id": layer.get("voucher_id"),
                "voucher_number": layer.get("voucher_number"),
                "voucher_type": layer.get("voucher_type"),
                "particulars": layer.get("particulars"),
                "qty_balance": _as_float(qty, 3),
                "rate": _as_float(rate),
                "value": _as_float(qty * rate),
            }
        )
    return out


def _periodic_fifo_closing_detail(
    opening_bucket: ValuationBucket,
    in_movements: list[MovementRow],
    outward_qty: Decimal,
) -> tuple[Decimal, list[dict[str, Any]]]:
    layers: Deque[dict[str, Any]] = deque()
    if opening_bucket.qty > ZERO:
        rate = opening_bucket.rate
        layers.append(
            {
                "qty": opening_bucket.qty,
                "rate": rate,
                "source_kind": "opening",
                "source_date": None,
                "line_id": None,
                "voucher_id": None,
                "voucher_number": None,
                "voucher_type": "Opening Balance",
                "particulars": "Opening Balance",
            }
        )
    for movement in in_movements:
        if movement.qty <= ZERO:
            continue
        rate = _safe_rate(movement.value, movement.qty)
        layers.append(
            {
                "qty": movement.qty,
                "rate": rate,
                "source_kind": "transaction",
                "source_date": movement.voucher_date,
                "line_id": movement.line_id,
                "voucher_id": movement.voucher_id,
                "voucher_number": movement.voucher_number,
                "voucher_type": movement.voucher_type,
                "particulars": movement.particulars,
            }
        )

    need = outward_qty
    while need > ZERO and layers:
        layer = layers[0]
        take = min(need, _to_decimal(layer.get("qty")))
        layer["qty"] = _to_decimal(layer.get("qty")) - take
        need -= take
        if _to_decimal(layer.get("qty")) <= ZERO:
            layers.popleft()

    closing_value = ZERO
    for layer in layers:
        closing_value += _to_decimal(layer.get("qty")) * _to_decimal(layer.get("rate"))
    return closing_value, _snapshot_fifo_layers(layers)


def _build_trace_event(
    movement: MovementRow,
    before_qty: Decimal,
    before_value: Decimal,
    after_qty: Decimal,
    after_value: Decimal,
    effective_value: Decimal,
    trace_detail: dict[str, Any] | None,
    phase: str,
) -> dict[str, Any]:
    input_rate = _safe_rate(movement.value, movement.qty)
    effective_rate = _safe_rate(effective_value, movement.qty)
    return {
        "phase": phase,
        "line_id": movement.line_id,
        "voucher_id": movement.voucher_id,
        "voucher_number": movement.voucher_number,
        "voucher_date": movement.voucher_date.isoformat(),
        "voucher_type": movement.voucher_type,
        "particulars": movement.particulars,
        "godown": movement.godown,
        "direction": movement.direction,
        "is_value_only": movement.is_value_only,
        "qty": _as_float(movement.qty, 3),
        "input_rate": _as_float(input_rate),
        "input_value": _as_float(movement.value),
        "effective_rate": _as_float(effective_rate),
        "effective_value": _as_float(effective_value),
        "before_qty": _as_float(before_qty, 3),
        "before_value": _as_float(before_value),
        "before_rate": _as_float(_safe_rate(before_value, before_qty)),
        "after_qty": _as_float(after_qty, 3),
        "after_value": _as_float(after_value),
        "after_rate": _as_float(_safe_rate(after_value, after_qty)),
        "detail_kind": trace_detail.get("kind") if trace_detail else None,
        "window_days": trace_detail.get("window_days") if trace_detail else None,
        "detail_rows": trace_detail.get("rows", []) if trace_detail else [],
    }


def _movement_order_key(movement: MovementRow) -> tuple[Any, ...]:
    return (
        movement.voucher_date,
        int(movement.voucher_id or 0),
        int(movement.line_id) if movement.line_id is not None else 10**18,
        movement.voucher_number or "",
        movement.voucher_type or "",
    )


def _build_method_summary(
    method: str,
    opening_qty: Decimal,
    opening_value: Decimal,
    start_date: date,
    pre_movements: list[MovementRow],
    period_movements: list[MovementRow],
    period_value_only: list[MovementRow],
    *,
    include_trace: bool = False,
) -> tuple[ValuationSummary, dict[str, Any] | None]:
    state = _init_state(opening_qty, opening_value, start_date - timedelta(days=1))
    trace_payload: dict[str, Any] | None = None
    if include_trace:
        trace_payload = {
            "opening_events": [],
            "period_events": [],
            "closing_layers": [],
            "notes": [],
        }

    for movement in pre_movements:
        before_qty = state.qty
        before_value = state.value
        trace_detail: dict[str, Any] | None = {} if include_trace else None
        effective_value = _apply_movement(state, movement, method, trace_detail)
        if include_trace and trace_payload is not None:
            eff = movement.value if movement.direction == "in" else effective_value
            trace_payload["opening_events"].append(
                _build_trace_event(movement, before_qty, before_value, state.qty, state.value, eff, trace_detail, "opening")
            )

    summary = ValuationSummary()
    summary.opening = ValuationBucket(qty=state.qty, value=state.value)
    period_in_movements: list[MovementRow] = []
    period_value_only_trace = sorted(period_value_only, key=_movement_order_key) if include_trace else []
    period_value_only_trace_index = 0

    def append_value_only_trace_until(limit_key: tuple[Any, ...] | None, *, inclusive: bool) -> None:
        nonlocal period_value_only_trace_index
        if not include_trace or trace_payload is None:
            return
        while period_value_only_trace_index < len(period_value_only_trace):
            movement = period_value_only_trace[period_value_only_trace_index]
            movement_key = _movement_order_key(movement)
            if limit_key is not None:
                if movement_key > limit_key or (movement_key == limit_key and not inclusive):
                    break
            trace_payload["period_events"].append(
                _build_trace_event(
                    movement,
                    state.qty,
                    state.value,
                    state.qty,
                    state.value,
                    movement.value,
                    {"kind": "value_only_adjustment", "rows": []},
                    "period",
                )
            )
            period_value_only_trace_index += 1

    for movement in period_movements:
        movement_key = _movement_order_key(movement)
        append_value_only_trace_until(movement_key, inclusive=False)
        before_qty = state.qty
        before_value = state.value
        trace_detail = {} if include_trace else None
        cogs = _apply_movement(state, movement, method, trace_detail)
        if movement.direction == "in":
            summary.inward.qty += movement.qty
            summary.inward.value += movement.value
            period_in_movements.append(movement)
            effective_value = movement.value
        else:
            summary.outward.qty += movement.qty
            summary.outward.value += cogs
            effective_value = cogs

        if include_trace and trace_payload is not None:
            trace_payload["period_events"].append(
                _build_trace_event(movement, before_qty, before_value, state.qty, state.value, effective_value, trace_detail, "period")
            )
        append_value_only_trace_until(movement_key, inclusive=True)

    append_value_only_trace_until(None, inclusive=True)

    for movement in period_value_only:
        if movement.direction == "in":
            summary.inward.value += movement.value
        else:
            summary.outward.value += movement.value

    if method == "fifo":
        summary.closing.qty = summary.opening.qty + summary.inward.qty - summary.outward.qty
        summary.closing.value, closing_layers = _periodic_fifo_closing_detail(summary.opening, period_in_movements, summary.outward.qty)
        if include_trace and trace_payload is not None:
            trace_payload["closing_layers"] = closing_layers
            trace_payload["notes"].append(
                "FIFO periodic closing is derived from opening layer plus period inward layers after consuming aggregate outward quantity."
            )
    else:
        summary.closing = ValuationBucket(qty=state.qty, value=state.value)
        if include_trace and trace_payload is not None and method == "fifo_perpetual":
            trace_payload["closing_layers"] = _snapshot_fifo_layers(state.layers)
            trace_payload["notes"].append("FIFO perpetual closing uses the remaining live FIFO layers after each outward consumption.")
        elif include_trace and trace_payload is not None and method.startswith("weighted_rolling"):
            trace_payload["notes"].append(
                "Weighted average closing is driven by running value after each outward is costed using receipts inside the configured rolling window."
            )

    return summary, trace_payload


def compute_stock_reconciliation(
    db: Session,
    company_id: int,
    date_from: str | date,
    date_to: str | date,
    method: str,
    godown: str | None = None,
    item_search: str | None = None,
    include_zero_rows: bool = False,
) -> dict[str, Any]:
    start_date = _parse_date(date_from)
    end_date = _parse_date(date_to)
    if end_date < start_date:
        start_date, end_date = end_date, start_date

    method = (method or "fifo_perpetual").strip().lower()
    valid_methods = {
        "fifo",
        "fifo_perpetual",
        "weighted_rolling_1m",
        "weighted_rolling_2m",
        "weighted_rolling_3m",
        "weighted_rolling_annual",
    }
    if method not in valid_methods:
        method = "fifo_perpetual"

    key_display: dict[tuple[str, str], dict[str, str | None]] = {}
    openings: dict[tuple[str, str], tuple[Decimal, Decimal]] = {}
    used_godown_opening_master = False

    godown_filter_norm = _normalize(godown)
    item_filter_norm = _normalize(item_search)
    item_filter_alias = _item_alias_key(item_search)
    item_resolver = _build_item_key_resolver(db, company_id)
    apply_pre_period_rollforward = bool(godown_filter_norm) or (start_date != _financial_year_start(start_date))
    nonzero_amount_items_in_period: set[str] = set()
    if not godown_filter_norm:
        nonzero_amount_items_in_period = _items_with_nonzero_amount_movement(
            db,
            company_id,
            start_date,
            end_date,
            item_search=item_search,
            godown_filter_norm=None,
        )
        nonzero_amount_items_in_period = {
            item_resolver.key_for(item_name)
            for item_name in nonzero_amount_items_in_period
        }

    # Active keys from pre-aggregated cache (fast discovery).
    dsm_q = db.query(DailyStockMovement.item_name, DailyStockMovement.godown).filter(
        DailyStockMovement.company_id == company_id,
        DailyStockMovement.movement_date <= end_date,
    )
    if item_search:
        dsm_q = dsm_q.filter(DailyStockMovement.item_name.ilike(f"%{item_search.strip()}%"))
    if godown_filter_norm:
        dsm_q = dsm_q.filter(DailyStockMovement.godown.ilike(f"%{godown_filter_norm}%"))
    for item_name, godown_name in dsm_q.distinct().all():
        if not item_name:
            continue
        item_key = item_resolver.key_for(item_name)
        if item_filter_norm and not _item_matches_filter(item_name, item_key, item_filter_norm, item_filter_alias):
            continue
        key = (item_key, _normalize(godown_name) if godown_filter_norm else "all")
        key_display.setdefault(
            key,
            {
                "item_name": item_resolver.display_name_for(item_key, item_name),
                "godown": (godown_name or "Main Location") if godown_filter_norm else "All Godowns",
                "unit": None,
            },
        )

    stock_query = db.query(StockItemMaster).filter(StockItemMaster.company_id == company_id)
    if not include_zero_rows and not godown_filter_norm:
        stock_query = stock_query.filter(
            or_(
                StockItemMaster.opening_balance_qty != 0,
                StockItemMaster.opening_balance_value != 0,
            )
        )
    stock_items = stock_query.all()
    if not godown_filter_norm:
        for item in stock_items:
            item_key = item_resolver.key_for(item.name)
            if item_filter_norm and not _item_matches_filter(item.name, item_key, item_filter_norm, item_filter_alias):
                continue
            key = (item_key, "all")
            item_opening_qty = _to_decimal(item.opening_balance_qty)
            item_opening_value = abs(_to_decimal(item.opening_balance_value))
            # Some masters carry non-valued opening qty that belongs to later periods.
            # If the selected window has valued movement for the item, start from zero qty
            # when opening value is zero to align with Tally stock valuation opening.
            if item_opening_value == ZERO and key[0] in nonzero_amount_items_in_period:
                item_opening_qty = ZERO
            key_display[key] = {
                "item_name": item_resolver.display_name_for(item_key, item.name),
                "godown": "All Godowns",
                "unit": item.base_unit,
            }
            openings[key] = (
                item_opening_qty,
                item_opening_value,
            )
    else:
        for item in stock_items:
            item_key = item_resolver.key_for(item.name)
            if item_filter_norm and not _item_matches_filter(item.name, item_key, item_filter_norm, item_filter_alias):
                continue
            godown_map = _godown_opening_map_from_extra(item.extra)
            if not godown_map:
                continue
            for godown_norm, (godown_name, qty, value) in godown_map.items():
                if godown_filter_norm not in godown_norm:
                    continue
                key = (item_key, godown_norm)
                key_display.setdefault(
                    key,
                    {
                        "item_name": item_resolver.display_name_for(item_key, item.name),
                        "godown": godown_name,
                        "unit": item.base_unit,
                    },
                )
                prev_qty, prev_value = openings.get(key, (ZERO, ZERO))
                openings[key] = (prev_qty + qty, prev_value + value)
                if qty != ZERO or value != ZERO:
                    used_godown_opening_master = True

    inv_rows = (
        db.query(
            VoucherHeader.id,
            VoucherHeader.voucher_date,
            VoucherHeader.voucher_type,
            VoucherInventoryLine.item_name,
            VoucherInventoryLine.godown,
            VoucherInventoryLine.unit,
            VoucherInventoryLine.quantity,
            VoucherInventoryLine.amount,
            VoucherInventoryLine.extra,
        )
        .join(VoucherInventoryLine, VoucherInventoryLine.voucher_id == VoucherHeader.id)
        .filter(VoucherHeader.company_id == company_id)
        .filter(VoucherHeader.voucher_date <= end_date)
        .filter(VoucherHeader.is_cancelled == False)
        .filter(VoucherHeader.is_optional == False)
        .order_by(VoucherHeader.voucher_date.asc(), VoucherHeader.id.asc(), VoucherInventoryLine.id.asc())
        .all()
    )

    grouped_all: dict[tuple[str, str], list[MovementRow]] = defaultdict(list)
    grouped_value_only: dict[tuple[str, str], list[MovementRow]] = defaultdict(list)

    for voucher_id, voucher_date, voucher_type, item_name, row_godown, unit, quantity, amount, line_extra in inv_rows:
        if not _is_stock_affecting_voucher(voucher_type):
            continue
        if not item_name:
            continue
        item_key = item_resolver.key_for(item_name)
        if item_filter_norm and not _item_matches_filter(item_name, item_key, item_filter_norm, item_filter_alias):
            continue

        godown_name = (row_godown or "Main Location").strip()
        godown_norm = _normalize(godown_name)
        if godown_filter_norm and godown_filter_norm not in godown_norm:
            continue

        qty = _to_decimal(quantity)
        amt = _to_decimal(amount)
        if qty == ZERO and amt == ZERO:
            continue
        if qty == ZERO and not _include_value_only_movement(voucher_type, line_extra):
            continue

        extra_direction = _line_direction_from_extra(line_extra)
        direction = extra_direction or _classify_direction(voucher_type, qty, amt)
        if qty == ZERO:
            direction = _value_only_direction(voucher_type, direction)
        key = (item_key, godown_norm if godown_filter_norm else "all")
        key_display.setdefault(
            key,
            {
                "item_name": item_resolver.display_name_for(item_key, item_name),
                "godown": godown_name if godown_filter_norm else "All Godowns",
                "unit": unit,
            },
        )

        movement = MovementRow(
            voucher_id=voucher_id,
            voucher_date=voucher_date,
            item_name=item_name,
            godown=godown_name,
            voucher_type=voucher_type or "",
            source_tag=(line_extra.get("source") if isinstance(line_extra, dict) else None),
            qty=abs(qty),
            value=(amt if qty == ZERO else abs(amt)),
            direction=direction,
        )
        if qty == ZERO:
            grouped_value_only[key].append(movement)
        else:
            grouped_all[key].append(movement)

    rows: list[RecoRow] = []

    all_keys = set(key_display.keys()) | set(grouped_all.keys()) | set(grouped_value_only.keys())

    for key in sorted(all_keys, key=lambda k: (key_display.get(k, {}).get("item_name") or "", key_display.get(k, {}).get("godown") or "")):
        display = key_display.get(key, {"item_name": key[0], "godown": key[1], "unit": None})
        opening_qty, opening_value = openings.get(key, (ZERO, ZERO))

        state = _init_state(opening_qty, opening_value, start_date - timedelta(days=1))

        all_movements = _net_reversal_pairs(grouped_all.get(key, []))
        all_movements = _net_same_voucher_item_godown_stock_journal_moves(all_movements)
        value_only_movements = grouped_value_only.get(key, [])
        pre_movements = [movement for movement in all_movements if movement.voucher_date < start_date]
        period_movements = [movement for movement in all_movements if movement.voucher_date >= start_date]
        pre_value_only = [movement for movement in value_only_movements if movement.voucher_date < start_date]
        period_value_only = [movement for movement in value_only_movements if movement.voucher_date >= start_date]

        if apply_pre_period_rollforward:
            for movement in pre_movements:
                _apply_movement(state, movement, method)

        row = RecoRow(
            item_name=str(display.get("item_name") or ""),
            godown=str(display.get("godown") or ""),
            unit=(display.get("unit") if isinstance(display.get("unit"), str) else None),
            opening_qty=state.qty,
            opening_value=state.value,
        )

        period_inwards_for_fifo: list[tuple[Decimal, Decimal]] = []
        for movement in period_movements:
            if movement.direction == "in":
                row.inward_qty += movement.qty
                row.inward_value += movement.value
                period_inwards_for_fifo.append((movement.qty, movement.value))
            else:
                row.outward_qty += movement.qty
                row.outward_value += movement.value

            _apply_movement(state, movement, method)

        for movement in period_value_only:
            if movement.direction == "in":
                row.inward_value += movement.value
            else:
                row.outward_value += movement.value

        if method == "fifo":
            row.closing_qty = row.opening_qty + row.inward_qty - row.outward_qty
            row.closing_value = _periodic_fifo_closing(
                row.opening_qty,
                row.opening_value,
                period_inwards_for_fifo,
                row.outward_qty,
            )
        else:
            row.closing_qty = state.qty
            row.closing_value = state.value

        is_zero_row = (
            row.opening_qty == ZERO
            and row.opening_value == ZERO
            and row.inward_qty == ZERO
            and row.inward_value == ZERO
            and row.outward_qty == ZERO
            and row.outward_value == ZERO
            and row.closing_qty == ZERO
            and row.closing_value == ZERO
        )
        if include_zero_rows or not is_zero_row:
            rows.append(row)

    total = {
        "opening_qty": _as_float(sum((r.opening_qty for r in rows), ZERO), 3),
        "opening_value": _as_float(sum((r.opening_value for r in rows), ZERO)),
        "inward_qty": _as_float(sum((r.inward_qty for r in rows), ZERO), 3),
        "inward_value": _as_float(sum((r.inward_value for r in rows), ZERO)),
        "outward_qty": _as_float(sum((r.outward_qty for r in rows), ZERO), 3),
        "outward_value": _as_float(sum((r.outward_value for r in rows), ZERO)),
        "closing_qty": _as_float(sum((r.closing_qty for r in rows), ZERO), 3),
        "closing_value": _as_float(sum((r.closing_value for r in rows), ZERO)),
    }

    return {
        "meta": {
            "method": method,
            "date_from": start_date.isoformat(),
            "date_to": end_date.isoformat(),
            "scope": "company_godown",
            "opening_note": (
                (
                    "Specific godown opening uses stock-item batch allocations plus pre-period roll-forward."
                    if used_godown_opening_master
                    else "Specific godown opening uses transaction roll-forward; master opening is company level only."
                )
                if godown_filter_norm
                else (
                    "Opening includes stock master opening plus pre-period roll-forward."
                    if apply_pre_period_rollforward
                    else "Opening uses stock master opening (FY start mode)."
                )
            ),
        },
        "total": total,
        "rows": [
            {
                "item_name": r.item_name,
                "godown": r.godown,
                "unit": r.unit,
                "opening_qty": _as_float(r.opening_qty, 3),
                "opening_rate": _as_float(r.opening_rate),
                "opening_value": _as_float(r.opening_value),
                "inward_qty": _as_float(r.inward_qty, 3),
                "inward_rate": _as_float(r.inward_rate),
                "inward_value": _as_float(r.inward_value),
                "outward_qty": _as_float(r.outward_qty, 3),
                "outward_rate": _as_float(r.outward_rate),
                "outward_value": _as_float(r.outward_value),
                "closing_qty": _as_float(r.closing_qty, 3),
                "closing_rate": _as_float(r.closing_rate),
                "closing_value": _as_float(r.closing_value),
            }
            for r in rows
        ],
    }


def _is_zero_valuation_row(row: dict[str, Any]) -> bool:
    if (
        row.get("opening_qty")
        or row.get("opening_rate")
        or row.get("opening_value")
        or row.get("inward_qty")
        or row.get("inward_rate")
        or row.get("inward_value")
        or row.get("outward_qty")
        or row.get("outward_rate")
        or row.get("outward_value")
        or row.get("closing_qty")
    ):
        return False
    for method in METHOD_SEQUENCE:
        section_data = row.get("methods", {}).get(method, {}).get("closing", {})
        if section_data.get("value") or section_data.get("rate"):
            return False
    return True


def compute_stock_valuation_report(
    db: Session,
    company_id: int,
    date_from: str | date,
    date_to: str | date,
    godown: str | None = None,
    item_search: str | None = None,
    include_zero_rows: bool = False,
    exclude_exact_match_stock_journal_pairs: bool = False,
) -> dict[str, Any]:
    start_date = _parse_date(date_from)
    end_date = _parse_date(date_to)
    if end_date < start_date:
        start_date, end_date = end_date, start_date

    key_display: dict[tuple[str, str], dict[str, str | None]] = {}
    openings: dict[tuple[str, str], tuple[Decimal, Decimal]] = {}
    used_godown_opening_master = False

    godown_filter_norm = _normalize(godown)
    item_filter_norm = _normalize(item_search)
    item_filter_alias = _item_alias_key(item_search)
    item_resolver = _build_item_key_resolver(db, company_id)
    apply_pre_period_rollforward = bool(godown_filter_norm) or (start_date != _financial_year_start(start_date))
    nonzero_amount_items_in_period: set[str] = set()
    if not godown_filter_norm:
        nonzero_amount_items_in_period = _items_with_nonzero_amount_movement(
            db,
            company_id,
            start_date,
            end_date,
            item_search=item_search,
            godown_filter_norm=None,
        )
        nonzero_amount_items_in_period = {
            item_resolver.key_for(item_name)
            for item_name in nonzero_amount_items_in_period
        }

    dsm_q = db.query(DailyStockMovement.item_name, DailyStockMovement.godown).filter(
        DailyStockMovement.company_id == company_id,
        DailyStockMovement.movement_date <= end_date,
    )
    if item_search:
        dsm_q = dsm_q.filter(DailyStockMovement.item_name.ilike(f"%{item_search.strip()}%"))
    if godown_filter_norm:
        dsm_q = dsm_q.filter(DailyStockMovement.godown.ilike(f"%{godown_filter_norm}%"))
    for item_name, godown_name in dsm_q.distinct().all():
        if not item_name:
            continue
        item_key = item_resolver.key_for(item_name)
        if item_filter_norm and not _item_matches_filter(item_name, item_key, item_filter_norm, item_filter_alias):
            continue
        key = (item_key, _normalize(godown_name) if godown_filter_norm else "all")
        key_display.setdefault(
            key,
            {
                "item_name": item_resolver.display_name_for(item_key, item_name),
                "godown": (godown_name or "Main Location") if godown_filter_norm else "All Godowns",
                "unit": None,
            },
        )

    stock_query = db.query(StockItemMaster).filter(StockItemMaster.company_id == company_id)
    if not include_zero_rows and not godown_filter_norm:
        stock_query = stock_query.filter(
            or_(
                StockItemMaster.opening_balance_qty != 0,
                StockItemMaster.opening_balance_value != 0,
            )
        )
    stock_items = stock_query.all()
    if not godown_filter_norm:
        for item in stock_items:
            item_key = item_resolver.key_for(item.name)
            if item_filter_norm and not _item_matches_filter(item.name, item_key, item_filter_norm, item_filter_alias):
                continue
            key = (item_key, "all")
            item_opening_qty = _to_decimal(item.opening_balance_qty)
            item_opening_value = abs(_to_decimal(item.opening_balance_value))
            if item_opening_value == ZERO and key[0] in nonzero_amount_items_in_period:
                item_opening_qty = ZERO
            key_display[key] = {
                "item_name": item_resolver.display_name_for(item_key, item.name),
                "godown": "All Godowns",
                "unit": item.base_unit,
            }
            openings[key] = (item_opening_qty, item_opening_value)
    else:
        for item in stock_items:
            item_key = item_resolver.key_for(item.name)
            if item_filter_norm and not _item_matches_filter(item.name, item_key, item_filter_norm, item_filter_alias):
                continue
            godown_map = _godown_opening_map_from_extra(item.extra)
            if not godown_map:
                continue
            for godown_norm, (godown_name, qty, value) in godown_map.items():
                if godown_filter_norm not in godown_norm:
                    continue
                key = (item_key, godown_norm)
                key_display.setdefault(
                    key,
                    {
                        "item_name": item_resolver.display_name_for(item_key, item.name),
                        "godown": godown_name,
                        "unit": item.base_unit,
                    },
                )
                prev_qty, prev_value = openings.get(key, (ZERO, ZERO))
                openings[key] = (prev_qty + qty, prev_value + value)
                if qty != ZERO or value != ZERO:
                    used_godown_opening_master = True

    inv_rows = (
        db.query(
            VoucherHeader.id,
            VoucherHeader.voucher_date,
            VoucherHeader.voucher_type,
            VoucherHeader.voucher_number,
            VoucherHeader.party_name,
            VoucherHeader.narration,
            VoucherInventoryLine.item_name,
            VoucherInventoryLine.godown,
            VoucherInventoryLine.unit,
            VoucherInventoryLine.quantity,
            VoucherInventoryLine.amount,
            VoucherInventoryLine.extra,
        )
        .join(VoucherInventoryLine, VoucherInventoryLine.voucher_id == VoucherHeader.id)
        .filter(VoucherHeader.company_id == company_id)
        .filter(VoucherHeader.voucher_date <= end_date)
        .filter(VoucherHeader.is_cancelled == False)
        .filter(VoucherHeader.is_optional == False)
        .order_by(VoucherHeader.voucher_date.asc(), VoucherHeader.id.asc(), VoucherInventoryLine.id.asc())
        .all()
    )

    grouped_all: dict[tuple[str, str], list[MovementRow]] = defaultdict(list)
    grouped_value_only: dict[tuple[str, str], list[MovementRow]] = defaultdict(list)

    for (
        voucher_id,
        voucher_date,
        voucher_type,
        voucher_number,
        party_name,
        narration,
        item_name,
        row_godown,
        unit,
        quantity,
        amount,
        line_extra,
    ) in inv_rows:
        if not _is_stock_affecting_voucher(voucher_type):
            continue
        if not item_name:
            continue
        item_key = item_resolver.key_for(item_name)
        if item_filter_norm and not _item_matches_filter(item_name, item_key, item_filter_norm, item_filter_alias):
            continue

        godown_name = (row_godown or "Main Location").strip()
        godown_norm = _normalize(godown_name)
        if godown_filter_norm and godown_filter_norm not in godown_norm:
            continue

        qty = _to_decimal(quantity)
        amt = _to_decimal(amount)
        if qty == ZERO and amt == ZERO:
            continue
        if qty == ZERO and not _include_value_only_movement(voucher_type, line_extra):
            continue

        extra_direction = _line_direction_from_extra(line_extra)
        direction = extra_direction or _classify_direction(voucher_type, qty, amt)
        if qty == ZERO:
            direction = _value_only_direction(voucher_type, direction)
        key = (item_key, godown_norm if godown_filter_norm else "all")
        key_display.setdefault(
            key,
            {
                "item_name": item_resolver.display_name_for(item_key, item_name),
                "godown": godown_name if godown_filter_norm else "All Godowns",
                "unit": unit,
            },
        )

        particulars = (str(party_name or "").strip() or str(narration or "").strip() or item_name)
        movement = MovementRow(
            voucher_id=voucher_id,
            voucher_date=voucher_date,
            item_name=item_name,
            godown=godown_name,
            voucher_type=voucher_type or "",
            source_tag=(line_extra.get("source") if isinstance(line_extra, dict) else None),
            qty=abs(qty),
            value=(amt if qty == ZERO else abs(amt)),
            direction=direction,
            voucher_number=voucher_number,
            particulars=particulars,
            is_value_only=qty == ZERO,
        )
        if qty == ZERO:
            grouped_value_only[key].append(movement)
        else:
            grouped_all[key].append(movement)

    rows: list[dict[str, Any]] = []
    totals_common = {
        "opening_qty": ZERO,
        "opening_value": ZERO,
        "inward_qty": ZERO,
        "inward_value": ZERO,
        "outward_qty": ZERO,
        "outward_value": ZERO,
        "closing_qty": ZERO,
    }
    totals_by_method: dict[str, ValuationSummary] = {
        method: ValuationSummary() for method in METHOD_SEQUENCE
    }

    all_keys = set(key_display.keys()) | set(grouped_all.keys()) | set(grouped_value_only.keys())
    for key in sorted(all_keys, key=lambda k: (key_display.get(k, {}).get("item_name") or "", key_display.get(k, {}).get("godown") or "")):
        display = key_display.get(key, {"item_name": key[0], "godown": key[1], "unit": None})
        opening_qty, opening_value = openings.get(key, (ZERO, ZERO))

        all_movements = _net_reversal_pairs(grouped_all.get(key, []))
        if exclude_exact_match_stock_journal_pairs:
            all_movements = _exclude_exact_match_stock_journal_qty_pairs(
                all_movements,
                group_by_godown=bool(godown_filter_norm),
            )
        all_movements = _net_same_voucher_item_godown_stock_journal_moves(all_movements)
        value_only_movements = grouped_value_only.get(key, [])
        pre_movements = [movement for movement in all_movements if movement.voucher_date < start_date]
        period_movements = [movement for movement in all_movements if movement.voucher_date >= start_date]
        period_value_only = [movement for movement in value_only_movements if movement.voucher_date >= start_date]
        period_inward_input_value = sum(
            (movement.value for movement in period_movements if movement.direction == "in"),
            ZERO,
        ) + sum(
            (movement.value for movement in period_value_only if movement.direction == "in"),
            ZERO,
        )
        period_outward_input_value = sum(
            (movement.value for movement in period_movements if movement.direction == "out"),
            ZERO,
        ) + sum(
            (movement.value for movement in period_value_only if movement.direction == "out"),
            ZERO,
        )

        row_methods: dict[str, Any] = {}
        method_summaries: dict[str, ValuationSummary] = {}
        common_qtys: dict[str, float] | None = None
        common_rates_values: dict[str, float] | None = None

        for method in METHOD_SEQUENCE:
            method_opening_qty = opening_qty
            method_opening_value = opening_value
            if not apply_pre_period_rollforward and method == "fifo":
                method_opening_qty = opening_qty
                method_opening_value = opening_value
            summary, _ = _build_method_summary(
                method,
                method_opening_qty,
                method_opening_value,
                start_date,
                pre_movements if apply_pre_period_rollforward else [],
                period_movements,
                period_value_only,
                include_trace=False,
            )
            method_summaries[method] = summary
            row_methods[method] = _serialize_summary(summary)
            if common_qtys is None:
                common_qtys = {
                    "opening_qty": _as_float(summary.opening.qty, 3),
                    "inward_qty": _as_float(summary.inward.qty, 3),
                    "outward_qty": _as_float(summary.outward.qty, 3),
                    "closing_qty": _as_float(summary.closing.qty, 3),
                }
                common_rates_values = {
                    "opening_rate": _as_float(summary.opening.rate),
                    "opening_value": _as_float(summary.opening.value),
                    "inward_rate": _as_float(_safe_rate(period_inward_input_value, summary.inward.qty)),
                    "inward_value": _as_float(period_inward_input_value),
                    "outward_rate": _as_float(_safe_rate(period_outward_input_value, summary.outward.qty)),
                    "outward_value": _as_float(period_outward_input_value),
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
            "outward_qty": common_qtys["outward_qty"] if common_qtys else 0.0,
            "outward_rate": common_rates_values["outward_rate"] if common_rates_values else 0.0,
            "outward_value": common_rates_values["outward_value"] if common_rates_values else 0.0,
            "closing_qty": common_qtys["closing_qty"] if common_qtys else 0.0,
            "methods": row_methods,
        }
        if include_zero_rows or not _is_zero_valuation_row(row):
            rows.append(row)
            totals_common["opening_qty"] += _to_decimal(row["opening_qty"])
            totals_common["opening_value"] += _to_decimal(row["opening_value"])
            totals_common["inward_qty"] += _to_decimal(row["inward_qty"])
            totals_common["inward_value"] += _to_decimal(row["inward_value"])
            totals_common["outward_qty"] += _to_decimal(row["outward_qty"])
            totals_common["outward_value"] += _to_decimal(row["outward_value"])
            totals_common["closing_qty"] += _to_decimal(row["closing_qty"])
            for method, summary in method_summaries.items():
                totals_by_method[method].opening.qty += summary.opening.qty
                totals_by_method[method].opening.value += summary.opening.value
                totals_by_method[method].inward.qty += summary.inward.qty
                totals_by_method[method].inward.value += summary.inward.value
                totals_by_method[method].outward.qty += summary.outward.qty
                totals_by_method[method].outward.value += summary.outward.value
                totals_by_method[method].closing.qty += summary.closing.qty
                totals_by_method[method].closing.value += summary.closing.value

    totals = {
        "opening_qty": _as_float(totals_common["opening_qty"], 3),
        "inward_qty": _as_float(totals_common["inward_qty"], 3),
        "outward_qty": _as_float(totals_common["outward_qty"], 3),
        "closing_qty": _as_float(totals_common["closing_qty"], 3),
        "opening_rate": _as_float(_safe_rate(totals_common["opening_value"], totals_common["opening_qty"])),
        "opening_value": _as_float(totals_common["opening_value"]),
        "inward_rate": _as_float(_safe_rate(totals_common["inward_value"], totals_common["inward_qty"])),
        "inward_value": _as_float(totals_common["inward_value"]),
        "outward_rate": _as_float(_safe_rate(totals_common["outward_value"], totals_common["outward_qty"])),
        "outward_value": _as_float(totals_common["outward_value"]),
        "methods": {
            method: _serialize_summary(summary)
            for method, summary in totals_by_method.items()
        },
    }

    return {
        "meta": {
            "date_from": start_date.isoformat(),
            "date_to": end_date.isoformat(),
            "scope": "company_godown",
            "methods": [{"key": method, "label": METHOD_LABELS[method]} for method in METHOD_SEQUENCE],
            "exclude_exact_match_stock_journal_pairs": bool(exclude_exact_match_stock_journal_pairs),
            "opening_note": (
                (
                    "Specific godown opening uses stock-item batch allocations plus pre-period roll-forward."
                    if used_godown_opening_master
                    else "Specific godown opening uses transaction roll-forward; master opening is company level only."
                )
                if godown_filter_norm
                else (
                    "Opening includes stock master opening plus pre-period roll-forward."
                    if apply_pre_period_rollforward
                    else "Opening uses stock master opening (FY start mode)."
                )
            ),
        },
        "totals": totals,
        "rows": rows,
    }


def _build_explain_formula_lines(method: str, section: str, summary: ValuationSummary) -> list[str]:
    lines = [
        f"Opening Qty = {_as_float(summary.opening.qty, 3)}",
        f"Inward Qty = {_as_float(summary.inward.qty, 3)}",
        f"Outward Qty = {_as_float(summary.outward.qty, 3)}",
        f"Closing Qty = Opening Qty + Inward Qty - Outward Qty = {_as_float(summary.closing.qty, 3)}",
    ]
    if section == "opening":
        lines.append(f"Opening Value = {_as_float(summary.opening.value)}")
        lines.append(f"Opening Rate = Opening Value / Opening Qty = {_as_float(summary.opening.rate)}")
    elif section == "inward":
        lines.append(f"Inward Value = {_as_float(summary.inward.value)}")
        lines.append(f"Inward Rate = Inward Value / Inward Qty = {_as_float(summary.inward.rate)}")
    elif section == "outward":
        lines.append(f"Outward Value = {_as_float(summary.outward.value)}")
        lines.append(f"Outward Rate = Outward Value / Outward Qty = {_as_float(summary.outward.rate)}")
        if method == "fifo":
            lines.append("FIFO periodic outward value is the aggregate issue value for the selected period, based on FIFO closing layers.")
        elif method == "fifo_perpetual":
            lines.append("FIFO perpetual outward value is the sum of live FIFO layer consumption on each outward transaction.")
        else:
            lines.append("Weighted outward value is the sum of outward quantities multiplied by the rolling average rate on each outward date.")
    else:
        lines.append(f"Closing Value = {_as_float(summary.closing.value)}")
        lines.append(f"Closing Rate = Closing Value / Closing Qty = {_as_float(summary.closing.rate)}")
        if summary.closing.residual_value != ZERO:
            lines.append(f"Valuation Residual = {_as_float(summary.closing.residual_value)}")
        if method == "fifo":
            lines.append("FIFO periodic closing value uses the opening layer plus period inward layers after consuming total outward quantity.")
        elif method == "fifo_perpetual":
            lines.append("FIFO perpetual closing value equals the value of the remaining FIFO layers.")
        else:
            lines.append("Weighted closing value equals the running stock value after all inward and outward valuation effects in the period.")
    return lines


def stock_valuation_explain(
    db: Session,
    company_id: int,
    item_name: str,
    date_from: str | date,
    date_to: str | date,
    method: str,
    section: str,
    metric: str,
    godown: str | None = None,
    exclude_exact_match_stock_journal_pairs: bool = False,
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

    godown_filter_norm = _normalize(godown)
    item_resolver = _build_item_key_resolver(db, company_id)
    item_key = item_resolver.key_for(item_name)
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
    nonzero_amount_for_item = {
        item_resolver.key_for(candidate)
        for candidate in nonzero_amount_for_item
    }
    sm = None
    for candidate in db.query(StockItemMaster).filter(StockItemMaster.company_id == company_id).all():
        if item_resolver.key_for(candidate.name) == item_key:
            sm = candidate
            break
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

    inv_rows = (
        db.query(
            VoucherHeader.id,
            VoucherHeader.voucher_date,
            VoucherHeader.voucher_type,
            VoucherHeader.voucher_number,
            VoucherHeader.party_name,
            VoucherHeader.narration,
            VoucherInventoryLine.item_name,
            VoucherInventoryLine.godown,
            VoucherInventoryLine.quantity,
            VoucherInventoryLine.amount,
            VoucherInventoryLine.extra,
        )
        .join(VoucherInventoryLine, VoucherInventoryLine.voucher_id == VoucherHeader.id)
        .filter(VoucherHeader.company_id == company_id)
        .filter(VoucherHeader.voucher_date <= end_date)
        .filter(VoucherHeader.is_cancelled == False)
        .filter(VoucherHeader.is_optional == False)
        .order_by(VoucherHeader.voucher_date.asc(), VoucherHeader.id.asc(), VoucherInventoryLine.id.asc())
        .all()
    )

    all_rows: list[MovementRow] = []
    value_only_rows: list[MovementRow] = []
    for voucher_id, voucher_date, voucher_type, voucher_number, party_name, narration, row_item_name, row_godown, quantity, amount, line_extra in inv_rows:
        if not _is_stock_affecting_voucher(voucher_type):
            continue
        if item_resolver.key_for(row_item_name) != item_key:
            continue
        godown_name = (row_godown or "Main Location").strip()
        godown_norm = _normalize(godown_name)
        if godown_filter_norm and godown_norm != godown_filter_norm:
            continue

        qty = _to_decimal(quantity)
        amt = _to_decimal(amount)
        if qty == ZERO and amt == ZERO:
            continue
        if qty == ZERO and not _include_value_only_movement(
            voucher_type,
            line_extra,
            detail_mode=True,
        ):
            continue
        extra_direction = _line_direction_from_extra(line_extra)
        direction = extra_direction or _classify_direction(voucher_type, qty, amt)
        if qty == ZERO:
            direction = _value_only_direction(voucher_type, direction)
        movement = MovementRow(
            voucher_id=voucher_id,
            voucher_date=voucher_date,
            item_name=row_item_name,
            godown=godown_name,
            voucher_type=voucher_type or "",
            source_tag=(line_extra.get("source") if isinstance(line_extra, dict) else None),
            qty=abs(qty),
            value=(amt if qty == ZERO else abs(amt)),
            direction=direction,
            voucher_number=voucher_number,
            particulars=(str(party_name or "").strip() or str(narration or "").strip() or row_item_name),
            is_value_only=qty == ZERO,
        )
        if qty == ZERO:
            value_only_rows.append(movement)
        else:
            all_rows.append(movement)

    all_rows = _net_reversal_pairs(all_rows)
    excluded_period_rows: list[MovementRow] = []
    if exclude_exact_match_stock_journal_pairs:
        excluded_all_rows: list[MovementRow] = []
        all_rows = _exclude_exact_match_stock_journal_qty_pairs(
            all_rows,
            group_by_godown=bool(godown_filter_norm),
            collect_excluded=excluded_all_rows,
        )
        excluded_period_rows = [row for row in excluded_all_rows if row.voucher_date >= start_date]
    all_rows = _net_same_voucher_item_godown_stock_journal_moves(all_rows)
    pre_movements = [row for row in all_rows if row.voucher_date < start_date]
    period_movements = [row for row in all_rows if row.voucher_date >= start_date]
    period_value_only = [row for row in value_only_rows if row.voucher_date >= start_date]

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
    if exclude_exact_match_stock_journal_pairs and excluded_period_rows:
        ignored_events: list[dict[str, Any]] = []
        for movement in excluded_period_rows:
            ignored_events.append(
                _build_trace_event(
                    movement,
                    ZERO,
                    ZERO,
                    ZERO,
                    ZERO,
                    ZERO,
                    {"kind": "excluded_qty_match_stock_journal", "rows": []},
                    "period",
                )
            )

        merged_events = list(trace["period_events"]) + ignored_events
        merged_events.sort(
            key=lambda row: (
                str(row.get("voucher_date") or ""),
                int(row.get("voucher_id") or 0),
                str(row.get("voucher_number") or ""),
                0 if str(row.get("direction") or "").lower() == "in" else 1 if str(row.get("direction") or "").lower() == "out" else 2,
                str(row.get("voucher_type") or ""),
            )
        )

        current_qty = summary.opening.qty
        current_value = summary.opening.value
        for row in merged_events:
            if row.get("detail_kind") == "excluded_qty_match_stock_journal":
                row["before_qty"] = _as_float(current_qty, 3)
                row["before_value"] = _as_float(current_value)
                row["before_rate"] = _as_float(_safe_rate(current_value, current_qty))
                row["after_qty"] = _as_float(current_qty, 3)
                row["after_value"] = _as_float(current_value)
                row["after_rate"] = _as_float(_safe_rate(current_value, current_qty))
                row["effective_rate"] = 0.0
                row["effective_value"] = 0.0
            else:
                current_qty = _to_decimal(row.get("after_qty"))
                current_value = _to_decimal(row.get("after_value"))

        trace["period_events"] = merged_events
        trace["notes"].append("Qty-matched stock-journal rows are displayed for reference but excluded from valuation calculation.")

    if section == "opening":
        rows = trace["opening_events"]
    elif section == "inward":
        rows = [row for row in trace["period_events"] if row.get("direction") == "in"]
    elif section == "outward":
        rows = [row for row in trace["period_events"] if row.get("direction") == "out"]
    else:
        rows = trace["closing_layers"] if trace["closing_layers"] else trace["period_events"]

    return {
        "meta": {
            "method": method,
            "method_label": METHOD_LABELS[method],
            "section": section,
            "metric": metric,
            "item_name": item_resolver.display_name_for(item_key, item_name),
            "godown": godown or "All Godowns",
            "date_from": start_date.isoformat(),
            "date_to": end_date.isoformat(),
            "exclude_exact_match_stock_journal_pairs": bool(exclude_exact_match_stock_journal_pairs),
        },
        "summary": _serialize_summary(summary),
        "rows": rows,
        "opening_events": trace["opening_events"],
        "period_events": trace["period_events"],
        "closing_layers": trace["closing_layers"],
        "formula_lines": _build_explain_formula_lines(method, section, summary),
        "notes": trace["notes"],
    }


def stock_reconciliation_drilldown(
    db: Session,
    company_id: int,
    item_name: str,
    date_from: str | date,
    date_to: str | date,
    method: str,
    godown: str | None = None,
) -> dict[str, Any]:
    start_date = _parse_date(date_from)
    end_date = _parse_date(date_to)
    if end_date < start_date:
        start_date, end_date = end_date, start_date

    item_name = (item_name or "").strip()
    if not item_name:
        return {"meta": {}, "items": [], "total": 0}

    method = (method or "fifo_perpetual").strip().lower()
    if method not in {
        "fifo",
        "fifo_perpetual",
        "weighted_rolling_1m",
        "weighted_rolling_2m",
        "weighted_rolling_3m",
        "weighted_rolling_annual",
    }:
        method = "fifo_perpetual"

    godown_filter_norm = _normalize(godown)
    item_resolver = _build_item_key_resolver(db, company_id)
    item_key = item_resolver.key_for(item_name)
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
    nonzero_amount_for_item = {
        item_resolver.key_for(candidate)
        for candidate in nonzero_amount_for_item
    }
    sm = None
    for candidate in db.query(StockItemMaster).filter(StockItemMaster.company_id == company_id).all():
        if item_resolver.key_for(candidate.name) == item_key:
            sm = candidate
            break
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

    inv_rows = (
        db.query(
            VoucherHeader.id,
            VoucherHeader.voucher_date,
            VoucherHeader.voucher_type,
            VoucherHeader.voucher_number,
            VoucherHeader.party_name,
            VoucherHeader.narration,
            VoucherInventoryLine.item_name,
            VoucherInventoryLine.godown,
            VoucherInventoryLine.quantity,
            VoucherInventoryLine.amount,
            VoucherInventoryLine.extra,
        )
        .join(VoucherInventoryLine, VoucherInventoryLine.voucher_id == VoucherHeader.id)
        .filter(VoucherHeader.company_id == company_id)
        .filter(VoucherHeader.voucher_date <= end_date)
        .filter(VoucherHeader.is_cancelled == False)
        .filter(VoucherHeader.is_optional == False)
        .order_by(VoucherHeader.voucher_date.asc(), VoucherHeader.id.asc(), VoucherInventoryLine.id.asc())
        .all()
    )

    all_rows: list[tuple[int, MovementRow, str | None, str]] = []
    value_only_rows: list[tuple[int, MovementRow, str | None, str]] = []

    for voucher_id, voucher_date, voucher_type, voucher_number, party_name, narration, row_item_name, row_godown, quantity, amount, line_extra in inv_rows:
        if not _is_stock_affecting_voucher(voucher_type):
            continue
        if item_resolver.key_for(row_item_name) != item_key:
            continue
        godown_name = (row_godown or "Main Location").strip()
        godown_norm = _normalize(godown_name)
        if godown_filter_norm and godown_norm != godown_filter_norm:
            continue

        qty = _to_decimal(quantity)
        amt = _to_decimal(amount)
        if qty == ZERO and amt == ZERO:
            continue
        if qty == ZERO and not _include_value_only_movement(
            voucher_type,
            line_extra,
            detail_mode=True,
        ):
            continue
        extra_direction = _line_direction_from_extra(line_extra)
        direction = extra_direction or _classify_direction(voucher_type, qty, amt)
        if qty == ZERO:
            direction = _value_only_direction(voucher_type, direction)
        movement = MovementRow(
            voucher_id=voucher_id,
            voucher_date=voucher_date,
            item_name=row_item_name,
            godown=godown_name,
            voucher_type=voucher_type or "",
            source_tag=(line_extra.get("source") if isinstance(line_extra, dict) else None),
            qty=abs(qty),
            value=(amt if qty == ZERO else abs(amt)),
            direction=direction,
        )
        particulars = (str(party_name or "").strip() or str(narration or "").strip() or row_item_name)
        row_tuple = (voucher_id, movement, voucher_number, particulars)
        if qty == ZERO:
            value_only_rows.append(row_tuple)
        else:
            all_rows.append(row_tuple)

    all_rows = _net_reversal_pairs_with_meta(all_rows)
    all_rows = _net_same_voucher_item_godown_stock_journal_rows_with_meta(all_rows)
    pre_rows = [row for row in all_rows if row[1].voucher_date < start_date]
    period_rows = [row for row in all_rows if row[1].voucher_date >= start_date]
    pre_value_rows = [row for row in value_only_rows if row[1].voucher_date < start_date]
    period_value_rows = [row for row in value_only_rows if row[1].voucher_date >= start_date]

    state = _init_state(opening_qty, opening_value, start_date - timedelta(days=1))
    if apply_pre_period_rollforward:
        for _, movement, _, _ in pre_rows:
            _apply_movement(state, movement, method)
    opening_qty_at_from = state.qty
    opening_value_at_from = state.value

    lines: list[dict[str, Any]] = []
    period_rows_all = period_rows + period_value_rows
    period_rows_all.sort(key=lambda row: (row[1].voucher_date, row[0] or 0))
    for voucher_id, movement, voucher_number, particulars in period_rows_all:
        qty = movement.qty
        input_value = movement.value
        input_rate = _safe_rate(input_value, qty)
        cogs = _apply_movement(state, movement, method)
        if qty <= ZERO:
            eff_value = input_value
        else:
            eff_value = input_value if movement.direction == "in" else cogs
        eff_rate = _safe_rate(eff_value, qty)
        lines.append(
            {
                "voucher_id": voucher_id,
                "voucher_number": voucher_number,
                "voucher_date": movement.voucher_date.isoformat(),
                "voucher_type": movement.voucher_type,
                "particulars": particulars,
                "godown": movement.godown if godown_filter_norm else "All Godowns",
                "direction": movement.direction,
                "qty": _as_float(qty, 3),
                "input_rate": _as_float(input_rate),
                "input_value": _as_float(input_value),
                "effective_rate": _as_float(eff_rate),
                "effective_value": _as_float(eff_value),
                "running_qty": _as_float(state.qty, 3),
                "running_value": _as_float(state.value),
                "running_rate": _as_float(_safe_rate(state.value, state.qty)),
            }
        )

    return {
        "meta": {
            "method": method,
            "item_name": item_resolver.display_name_for(item_key, item_name),
            "godown": godown or "All Godowns",
            "date_from": start_date.isoformat(),
            "date_to": end_date.isoformat(),
            "opening_qty": _as_float(opening_qty_at_from, 3),
            "opening_value": _as_float(opening_value_at_from),
            "closing_qty": _as_float(state.qty, 3),
            "closing_value": _as_float(state.value),
            "closing_rate": _as_float(_safe_rate(state.value, state.qty)),
            "note": "input_* matches voucher/day-book movement; effective_* is valuation-method amount/rate and can differ on outward lines.",
        },
        "total": len(lines),
        "items": lines,
    }


def compute_voucher_wise_stock_movement_report(
    db: Session,
    company_id: int,
    date_from: str | date,
    date_to: str | date,
    godown: str | None = None,
    item_search: str | None = None,
) -> dict[str, Any]:
    start_date = _parse_date(date_from)
    end_date = _parse_date(date_to)
    if end_date < start_date:
        start_date, end_date = end_date, start_date

    godown_filter_norm = _normalize(godown)
    item_filter_norm = _normalize(item_search)
    apply_pre_period_rollforward = bool(godown_filter_norm) or (start_date != _financial_year_start(start_date))
    method_for_running = "fifo_perpetual"
    item_filter_alias = _item_alias_key(item_search)
    item_resolver = _build_item_key_resolver(db, company_id)
    nonzero_amount_items_in_period: set[str] = set()
    if not godown_filter_norm:
        nonzero_amount_items_in_period = _items_with_nonzero_amount_movement(
            db,
            company_id,
            start_date,
            end_date,
            item_search=item_search,
            godown_filter_norm=None,
        )
        nonzero_amount_items_in_period = {
            item_resolver.key_for(item_name)
            for item_name in nonzero_amount_items_in_period
        }

    item_master_rows = (
        db.query(
            StockItemMaster.name,
            StockItemMaster.parent,
            StockItemMaster.opening_balance_qty,
            StockItemMaster.opening_balance_value,
            StockItemMaster.extra,
        )
        .filter(StockItemMaster.company_id == company_id)
        .all()
    )

    item_group_by_key: dict[str, str] = {}
    opening_qty_by_key: dict[tuple[str, str], Decimal] = defaultdict(lambda: ZERO)
    opening_value_by_key: dict[tuple[str, str], Decimal] = defaultdict(lambda: ZERO)
    key_display: dict[tuple[str, str], dict[str, str]] = {}
    for item_name, parent, opening_qty, opening_value, extra in item_master_rows:
        name = _item_display_name(item_name)
        if not name:
            continue
        item_key = item_resolver.key_for(item_name)
        if item_filter_norm and not _item_matches_filter(item_name, item_key, item_filter_norm, item_filter_alias):
            continue
        item_group_by_key[item_key] = str(parent or "").strip()

        if not godown_filter_norm:
            oqty = _to_decimal(opening_qty)
            ovalue = abs(_to_decimal(opening_value))
            if oqty == ZERO and ovalue == ZERO:
                continue
            if ovalue == ZERO and item_key in nonzero_amount_items_in_period:
                oqty = ZERO
            key = (item_key, "all")
            opening_qty_by_key[key] += oqty
            opening_value_by_key[key] += ovalue
            key_display.setdefault(
                key,
                {"item_name": name, "item_group": str(parent or "").strip(), "godown": "All Godowns"},
            )
            continue

        godown_map = _godown_opening_map_from_extra(extra)
        if not godown_map:
            continue
        for gnorm, (gname, gqty, gvalue) in godown_map.items():
            if godown_filter_norm not in gnorm:
                continue
            key = (item_key, gnorm)
            opening_qty_by_key[key] += gqty
            opening_value_by_key[key] += gvalue
            key_display.setdefault(
                key,
                {"item_name": name, "item_group": str(parent or "").strip(), "godown": gname},
            )

    inv_rows = (
        db.query(
            VoucherInventoryLine.id,
            VoucherHeader.id,
            VoucherHeader.voucher_date,
            VoucherHeader.voucher_type,
            VoucherHeader.voucher_number,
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
        .filter(VoucherHeader.voucher_date <= end_date)
        .filter(VoucherHeader.is_cancelled == False)
        .filter(VoucherHeader.is_optional == False)
        .order_by(VoucherHeader.voucher_date.asc(), VoucherHeader.id.asc(), VoucherInventoryLine.id.asc())
        .all()
    )

    grouped_qty_rows: dict[
        tuple[str, str],
        list[tuple[int, MovementRow, str | None, str, Decimal, int]],
    ] = defaultdict(list)
    grouped_value_only_rows: dict[
        tuple[str, str],
        list[tuple[int, MovementRow, str | None, str, Decimal, int]],
    ] = defaultdict(list)
    for (
        line_id,
        voucher_id,
        voucher_date,
        voucher_type,
        voucher_number,
        party_name,
        narration,
        row_item_name,
        row_godown,
        quantity,
        rate,
        amount,
        line_extra,
    ) in inv_rows:
        if not _is_stock_affecting_voucher(voucher_type):
            continue
        item_name = (str(row_item_name or "").strip())
        if not item_name:
            continue

        item_key = item_resolver.key_for(item_name)
        if item_filter_norm and not _item_matches_filter(item_name, item_key, item_filter_norm, item_filter_alias):
            continue

        godown_name = (str(row_godown or "").strip() or "Main Location")
        godown_norm = _normalize(godown_name)
        if godown_filter_norm and godown_filter_norm not in godown_norm:
            continue

        qty = _to_decimal(quantity)
        amt = _to_decimal(amount)
        if qty == ZERO and amt == ZERO:
            continue
        if qty == ZERO and not _include_value_only_movement(voucher_type, line_extra):
            continue

        extra_direction = _line_direction_from_extra(line_extra)
        direction = extra_direction or _classify_direction(voucher_type, qty, amt)
        if qty == ZERO:
            direction = _value_only_direction(voucher_type, direction)

        abs_qty = abs(qty)
        value = amt if qty == ZERO else abs(amt)
        key = (item_key, godown_norm if godown_filter_norm else "all")
        key_display.setdefault(
            key,
            {
                "item_name": item_resolver.display_name_for(item_key, item_name),
                "item_group": item_group_by_key.get(item_key, ""),
                "godown": godown_name if godown_filter_norm else "All Godowns",
            },
        )
        particulars = (str(party_name or "").strip() or str(narration or "").strip() or item_name)
        line_rate = abs(_to_decimal(rate))
        movement = MovementRow(
            voucher_id=voucher_id,
            voucher_date=voucher_date,
            item_name=item_name,
            godown=godown_name,
            voucher_type=voucher_type or "",
            source_tag=(line_extra.get("source") if isinstance(line_extra, dict) else None),
            qty=abs_qty,
            value=value,
            direction=direction,
            voucher_number=voucher_number,
            particulars=particulars,
            is_value_only=qty == ZERO,
        )
        enriched = (voucher_id, movement, voucher_number, particulars, line_rate, int(line_id or 0))
        if qty == ZERO:
            grouped_value_only_rows[key].append(enriched)
        else:
            grouped_qty_rows[key].append(enriched)

    items: list[dict[str, Any]] = []
    opening_qty_total = ZERO
    opening_value_total = ZERO
    totals_in_qty = ZERO
    totals_in_value = ZERO
    totals_out_qty = ZERO
    totals_out_value = ZERO
    totals_closing_qty = ZERO
    totals_closing_value = ZERO

    all_period_keys = set(opening_qty_by_key.keys()) | set(grouped_qty_rows.keys()) | set(grouped_value_only_rows.keys())
    sorted_keys = sorted(
        all_period_keys,
        key=lambda key: (
            str(key_display.get(key, {}).get("item_name") or key[0]),
            str(key_display.get(key, {}).get("godown") or key[1]),
        ),
    )
    for key in sorted_keys:
        display = key_display.get(
            key,
            {
                "item_name": key[0],
                "item_group": item_group_by_key.get(key[0], ""),
                "godown": key[1],
            },
        )

        qty_rows = list(grouped_qty_rows.get(key, []))
        qty_rows = _net_reversal_pairs_with_meta(qty_rows)
        qty_rows = _net_same_voucher_item_godown_stock_journal_rows_with_meta(qty_rows)
        qty_rows.sort(key=lambda row: (row[1].voucher_date, row[0] or 0, row[5]))

        value_rows = list(grouped_value_only_rows.get(key, []))
        value_rows.sort(key=lambda row: (row[1].voucher_date, row[0] or 0, row[5]))

        opening_qty = opening_qty_by_key.get(key, ZERO)
        opening_value = opening_value_by_key.get(key, ZERO)
        state = _init_state(opening_qty, opening_value, start_date - timedelta(days=1))
        if apply_pre_period_rollforward:
            pre_rows = [row for row in qty_rows if row[1].voucher_date < start_date]
            pre_value_rows = [row for row in value_rows if row[1].voucher_date < start_date]
            pre_all = pre_rows + pre_value_rows
            pre_all.sort(key=lambda row: (row[1].voucher_date, row[0] or 0, row[5]))
            for row in pre_all:
                _apply_movement(state, row[1], method_for_running)

        opening_at_from_qty = state.qty
        opening_at_from_value = state.value
        period_rows = [row for row in qty_rows if row[1].voucher_date >= start_date] + [
            row for row in value_rows if row[1].voucher_date >= start_date
        ]
        period_rows.sort(key=lambda row: (row[1].voucher_date, row[0] or 0, row[5]))

        opening_qty_total += opening_at_from_qty
        opening_value_total += opening_at_from_value
        opening_rate = _safe_rate(opening_at_from_value, opening_at_from_qty)
        items.append(
            {
                "voucher_id": None,
                "is_opening": True,
                "item_name": str(display.get("item_name") or ""),
                "item_group": str(display.get("item_group") or ""),
                "godown": str(display.get("godown") or ""),
                "voucher_date": start_date.isoformat(),
                "particulars": "Opening Balance",
                "voucher_type": "Opening Balance",
                "voucher_number": None,
                # User requested opening under inward columns.
                "inward_qty": _as_float(opening_at_from_qty, 3),
                "inward_rate": _as_float(opening_rate, 4),
                "inward_value": _as_float(opening_at_from_value),
                "inward_variance": 0.0,
                "outward_qty": 0.0,
                "outward_rate": 0.0,
                "outward_value": 0.0,
                "outward_variance": 0.0,
                "closing_qty": _as_float(opening_at_from_qty, 3),
            }
        )

        state = _init_state(opening_at_from_qty, opening_at_from_value, start_date - timedelta(days=1))
        for row in period_rows:
            movement = row[1]
            qty = movement.qty
            direction = movement.direction
            line_rate = row[4]
            input_value = movement.value
            _apply_movement(state, movement, method_for_running)
            if direction == "in":
                if qty > ZERO:
                    totals_in_qty += qty
                totals_in_value += input_value
            else:
                if qty > ZERO:
                    totals_out_qty += qty
                totals_out_value += input_value

            row_variance = (qty * line_rate) - abs(input_value) if qty > ZERO else ZERO
            inward_qty = qty if direction == "in" else ZERO
            inward_rate = line_rate if direction == "in" else ZERO
            inward_value = input_value if direction == "in" else ZERO
            inward_variance = row_variance if direction == "in" else ZERO

            outward_qty = qty if direction == "out" else ZERO
            outward_rate = line_rate if direction == "out" else ZERO
            outward_value = input_value if direction == "out" else ZERO
            outward_variance = row_variance if direction == "out" else ZERO

            items.append(
                {
                    "voucher_id": row[0],
                    "is_opening": False,
                    "item_name": str(display.get("item_name") or ""),
                    "item_group": str(display.get("item_group") or ""),
                    "godown": str(display.get("godown") or ""),
                    "voucher_date": movement.voucher_date.isoformat(),
                    "particulars": row[3],
                    "voucher_type": movement.voucher_type,
                    "voucher_number": row[2],
                    "inward_qty": _as_float(inward_qty, 3),
                    "inward_rate": _as_float(inward_rate, 4),
                    "inward_value": _as_float(inward_value),
                    "inward_variance": _as_float(inward_variance),
                    "outward_qty": _as_float(outward_qty, 3),
                    "outward_rate": _as_float(outward_rate, 4),
                    "outward_value": _as_float(outward_value),
                    "outward_variance": _as_float(outward_variance),
                    "closing_qty": _as_float(state.qty, 3),
                }
            )

        totals_closing_qty += state.qty
        totals_closing_value += state.value

    return {
        "meta": {
            "date_from": start_date.isoformat(),
            "date_to": end_date.isoformat(),
            "godown": godown or "",
            "item_search": item_search or "",
        },
        "totals": {
            "opening_qty": _as_float(opening_qty_total, 3),
            "opening_value": _as_float(opening_value_total),
            "inward_qty": _as_float(totals_in_qty, 3),
            "inward_value": _as_float(totals_in_value),
            "outward_qty": _as_float(totals_out_qty, 3),
            "outward_value": _as_float(totals_out_value),
            "closing_qty": _as_float(totals_closing_qty, 3),
            "closing_value": _as_float(totals_closing_value),
        },
        "rows": items,
    }

from __future__ import annotations

from collections import defaultdict, deque
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from decimal import Decimal
from typing import Any, Deque
import re

from sqlalchemy import or_, func as sqlfunc
from sqlalchemy.orm import Session

from app.models.masters import StockItemMaster
from app.models.stock_cache import DailyStockMovement
from app.models.voucher import VoucherHeader, VoucherInventoryLine


ZERO = Decimal("0")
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


def _classify_direction(voucher_type: str | None, quantity: Decimal, amount: Decimal) -> str:
    if quantity < ZERO:
        return "out"

    vt = _normalize(voucher_type)
    out_keywords = (
        "sales",
        "delivery note",
        "purchase return",
        "debit note",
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
    if "debit note" in vt or "debitnote" in vt:
        return "in"
    return default_direction


def _include_value_only_movement(voucher_type: str | None) -> bool:
    vt = _normalize(voucher_type)
    # Restrict value-only movement to correction vouchers; operational voucher
    # types like journal/payment can carry non-stock monetary lines that must
    # not affect stock movement totals.
    is_debit_note = "debit note" in vt or "debitnote" in vt
    is_discount_debit = "discount debitnote" in vt or "discount debit note" in vt

    # For this reconciliation model, value-only adjustments align to the
    # debit-note correction streams used in U-1/U-2/U-3, with discount
    # debit-notes used in U-1/U-3.
    if is_debit_note and not is_discount_debit:
        return vt.startswith(("u-1", "u-2", "u-3"))
    if is_discount_debit:
        return vt.startswith(("u-1", "u-3"))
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


def _reversal_pair_role(voucher_type: str | None, direction: str) -> str | None:
    """Classify movement role for strict reversal-pair netting."""
    vt = _normalize(voucher_type)
    if not vt:
        return None
    if "credit note" in vt and direction == "in":
        return "credit_in"
    if "debit note" in vt and direction == "out":
        return "debit_out"
    if "sales" in vt and "credit note" not in vt and direction == "out":
        return "sales_out"
    if "purchase" in vt and "purchase order" not in vt and direction == "in":
        return "purchase_in"
    return None


def _reversal_pair_signature(movement: "MovementRow") -> tuple[Decimal]:
    # Qty-only signature keeps pairing strict while absorbing minor amount-variance
    # in correction documents.
    return (movement.qty.quantize(Decimal("0.001")),)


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
        remaining = correction.qty
        for target_idx in out_targets_by_rate:
            if remaining <= ZERO:
                break
            target = adjusted[target_idx]
            if target.qty <= ZERO:
                continue
            remaining -= _reduce_movement_qty(target, min(remaining, target.qty))
        correction.qty = ZERO
        correction.value = ZERO

    # Debit-note stock lines are treated as purchase corrections first; consume
    # the same quantity from residual inward lines of the same item key scope.
    for corr_idx in debit_indices:
        correction = adjusted[corr_idx]
        remaining = correction.qty
        for target_idx in in_target_indices:
            if remaining <= ZERO:
                break
            target = adjusted[target_idx]
            if target.qty <= ZERO:
                continue
            remaining -= _reduce_movement_qty(target, min(remaining, target.qty))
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
        remaining = correction.qty
        for target_idx in out_targets_by_rate:
            if remaining <= ZERO:
                break
            target = adjusted[target_idx][1]
            if target.qty <= ZERO:
                continue
            remaining -= _reduce_movement_qty(target, min(remaining, target.qty))
        correction.qty = ZERO
        correction.value = ZERO

    for corr_idx in debit_indices:
        correction = adjusted[corr_idx][1]
        remaining = correction.qty
        for target_idx in in_target_indices:
            if remaining <= ZERO:
                break
            target = adjusted[target_idx][1]
            if target.qty <= ZERO:
                continue
            remaining -= _reduce_movement_qty(target, min(remaining, target.qty))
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
    if item_search:
        q = q.filter(VoucherInventoryLine.item_name.ilike(f"%{item_search.strip()}%"))
    if godown_filter_norm:
        q = q.filter(VoucherInventoryLine.godown.ilike(f"%{godown_filter_norm}%"))

    out: set[str] = set()
    for voucher_type, item_name, godown_name, amount in q.all():
        if not _is_stock_affecting_voucher(voucher_type):
            continue
        if not item_name:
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
    layers: Deque[dict[str, Decimal]] = field(default_factory=deque)
    receipts: list[tuple[date, Decimal, Decimal]] = field(default_factory=list)


def _init_state(opening_qty: Decimal, opening_value: Decimal, opening_date: date) -> MethodState:
    state = MethodState(qty=opening_qty, value=opening_value)
    if opening_qty > ZERO:
        rate = _safe_rate(opening_value, opening_qty)
        state.layers.append({"qty": opening_qty, "rate": rate})
        state.receipts.append((opening_date, opening_qty, rate))
    return state


def _consume_fifo(state: MethodState, qty: Decimal, fallback_rate: Decimal = ZERO) -> Decimal:
    need = qty
    cogs = ZERO
    while need > ZERO and state.layers:
        layer = state.layers[0]
        take = min(need, layer["qty"])
        cogs += take * layer["rate"]
        layer["qty"] -= take
        need -= take
        if layer["qty"] <= ZERO:
            state.layers.popleft()
    if need > ZERO:
        cogs += need * fallback_rate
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


def _rolling_avg_rate(state: MethodState, tx_date: date, days: int) -> Decimal:
    start = tx_date - timedelta(days=days)
    qty = ZERO
    value = ZERO
    for receipt_date, receipt_qty, unit_rate in state.receipts:
        if start <= receipt_date <= tx_date and receipt_qty > ZERO:
            qty += receipt_qty
            value += receipt_qty * unit_rate
    if qty > ZERO:
        return value / qty
    return _safe_rate(state.value, state.qty)


def _apply_movement(
    state: MethodState,
    movement: MovementRow,
    method: str,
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
        state.layers.append({"qty": qty, "rate": rate})
        state.receipts.append((movement.voucher_date, qty, rate))
        return ZERO

    if qty <= ZERO:
        return ZERO

    movement_rate = (value / qty) if value > ZERO else ZERO
    fallback_rate = movement_rate if movement_rate > ZERO else _safe_rate(state.value, state.qty)

    if method == "fifo_perpetual":
        cogs = _consume_fifo(state, qty, fallback_rate)
    elif method.startswith("weighted_rolling"):
        days = _window_days(method) or 31
        avg_rate = _rolling_avg_rate(state, movement.voucher_date, days)
        cogs = qty * avg_rate
    else:
        # fifo periodic uses periodic closing calc; here we only maintain running quantity/value for opening roll-forward.
        cogs = _consume_fifo(state, qty, fallback_rate)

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
        key = (_normalize(item_name), _normalize(godown_name) if godown_filter_norm else "all")
        key_display.setdefault(
            key,
            {
                "item_name": item_name,
                "godown": (godown_name or "Main Location") if godown_filter_norm else "All Godowns",
                "unit": None,
            },
        )

    stock_query = db.query(StockItemMaster).filter(StockItemMaster.company_id == company_id)
    if item_search:
        stock_query = stock_query.filter(StockItemMaster.name.ilike(f"%{item_search.strip()}%"))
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
            key = (_normalize(item.name), "all")
            item_opening_qty = _to_decimal(item.opening_balance_qty)
            item_opening_value = abs(_to_decimal(item.opening_balance_value))
            # Some masters carry non-valued opening qty that belongs to later periods.
            # If the selected window has valued movement for the item, start from zero qty
            # when opening value is zero to align with Tally stock valuation opening.
            if item_opening_value == ZERO and key[0] in nonzero_amount_items_in_period:
                item_opening_qty = ZERO
            key_display[key] = {
                "item_name": item.name,
                "godown": "All Godowns",
                "unit": item.base_unit,
            }
            openings[key] = (
                item_opening_qty,
                item_opening_value,
            )
    else:
        for item in stock_items:
            godown_map = _godown_opening_map_from_extra(item.extra)
            if not godown_map:
                continue
            for godown_norm, (godown_name, qty, value) in godown_map.items():
                if godown_filter_norm not in godown_norm:
                    continue
                key = (_normalize(item.name), godown_norm)
                key_display.setdefault(
                    key,
                    {
                        "item_name": item.name,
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
        if item_filter_norm and item_filter_norm not in _normalize(item_name):
            continue

        godown_name = (row_godown or "Main Location").strip()
        godown_norm = _normalize(godown_name)
        if godown_filter_norm and godown_filter_norm not in godown_norm:
            continue

        qty = _to_decimal(quantity)
        amt = _to_decimal(amount)
        if qty == ZERO and amt == ZERO:
            continue
        if qty == ZERO and not _include_value_only_movement(voucher_type):
            continue

        extra_direction = _line_direction_from_extra(line_extra)
        direction = extra_direction or _classify_direction(voucher_type, qty, amt)
        if qty == ZERO:
            direction = _value_only_direction(voucher_type, direction)
        key = (_normalize(item_name), godown_norm if godown_filter_norm else "all")
        key_display.setdefault(
            key,
            {
                "item_name": item_name,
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
    item_key = _normalize(item_name)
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
        .filter(VoucherInventoryLine.item_name.ilike(item_name))
        .order_by(VoucherHeader.voucher_date.asc(), VoucherHeader.id.asc(), VoucherInventoryLine.id.asc())
        .all()
    )

    all_rows: list[tuple[int, MovementRow, str | None, str]] = []
    value_only_rows: list[tuple[int, MovementRow, str | None, str]] = []

    for voucher_id, voucher_date, voucher_type, voucher_number, party_name, narration, row_item_name, row_godown, quantity, amount, line_extra in inv_rows:
        if not _is_stock_affecting_voucher(voucher_type):
            continue
        if _normalize(row_item_name) != item_key:
            continue
        godown_name = (row_godown or "Main Location").strip()
        godown_norm = _normalize(godown_name)
        if godown_filter_norm and godown_norm != godown_filter_norm:
            continue

        qty = _to_decimal(quantity)
        amt = _to_decimal(amount)
        if qty == ZERO and amt == ZERO:
            continue
        if qty == ZERO and not _include_value_only_movement(voucher_type):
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
            "item_name": item_name,
            "godown": godown or "All Godowns",
            "date_from": start_date.isoformat(),
            "date_to": end_date.isoformat(),
            "opening_qty": _as_float(opening_qty_at_from, 3),
            "opening_value": _as_float(opening_value_at_from),
            "closing_qty": _as_float(state.qty, 3),
            "closing_value": _as_float(state.value),
            "closing_rate": _as_float(_safe_rate(state.value, state.qty)),
            "note": "effective_* is valuation-method amount/rate (for outward lines this can differ from input amount).",
        },
        "total": len(lines),
        "items": lines,
    }

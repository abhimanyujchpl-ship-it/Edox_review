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


def _as_float(value: Decimal) -> float:
    return float(value.quantize(Decimal("0.01")))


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
    raw = extra.get("direction")
    if not isinstance(raw, str):
        return None
    direction = raw.strip().lower()
    if direction in {"in", "out"}:
        return direction
    return None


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

    # Remaining credit/debit note quantities are typically value/rate corrections
    # that should not alter stock movement totals once strict reversals are netted.
    for q in credit_in.values():
        while q:
            skip.add(q.popleft())
    for q in debit_out.values():
        while q:
            skip.add(q.popleft())

    return skip


def _net_reversal_pairs(movements: list["MovementRow"]) -> list["MovementRow"]:
    skip = _reversal_pair_skip_indices(movements)
    if not skip:
        return movements
    return [movement for idx, movement in enumerate(movements) if idx not in skip]


def _net_reversal_pairs_with_meta(
    rows: list[tuple[int, "MovementRow", str | None, str]],
) -> list[tuple[int, "MovementRow", str | None, str]]:
    if not rows:
        return rows
    skip = _reversal_pair_skip_indices([row[1] for row in rows])
    if not skip:
        return rows
    return [row for idx, row in enumerate(rows) if idx not in skip]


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
    voucher_date: date
    item_name: str
    godown: str
    voucher_type: str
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
    if abs(state.qty) <= Decimal("0.0010"):
        # When quantity is fully exhausted, avoid carrying tiny valuation residue
        # from cumulative rounding; Tally presents nil stock as zero value.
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

    for voucher_date, voucher_type, item_name, row_godown, unit, quantity, amount, line_extra in inv_rows:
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
        if qty == ZERO:
            continue

        amt = _to_decimal(amount)
        direction = _line_direction_from_extra(line_extra) or _classify_direction(voucher_type, qty, amt)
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
            voucher_date=voucher_date,
            item_name=item_name,
            godown=godown_name,
            voucher_type=voucher_type or "",
            qty=abs(qty),
            value=abs(amt),
            direction=direction,
        )
        grouped_all[key].append(movement)

    rows: list[RecoRow] = []

    all_keys = set(key_display.keys()) | set(grouped_all.keys())

    for key in sorted(all_keys, key=lambda k: (key_display.get(k, {}).get("item_name") or "", key_display.get(k, {}).get("godown") or "")):
        display = key_display.get(key, {"item_name": key[0], "godown": key[1], "unit": None})
        opening_qty, opening_value = openings.get(key, (ZERO, ZERO))

        state = _init_state(opening_qty, opening_value, start_date - timedelta(days=1))

        all_movements = _net_reversal_pairs(grouped_all.get(key, []))
        pre_movements = [movement for movement in all_movements if movement.voucher_date < start_date]
        period_movements = [movement for movement in all_movements if movement.voucher_date >= start_date]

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

            cogs = _apply_movement(state, movement, method)
            if movement.direction == "out" and method != "fifo":
                row.outward_value += cogs

        if method == "fifo":
            row.closing_qty = row.opening_qty + row.inward_qty - row.outward_qty
            row.closing_value = _periodic_fifo_closing(
                row.opening_qty,
                row.opening_value,
                period_inwards_for_fifo,
                row.outward_qty,
            )
            row.outward_value = row.opening_value + row.inward_value - row.closing_value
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
        "opening_qty": _as_float(sum((r.opening_qty for r in rows), ZERO)),
        "opening_value": _as_float(sum((r.opening_value for r in rows), ZERO)),
        "inward_qty": _as_float(sum((r.inward_qty for r in rows), ZERO)),
        "inward_value": _as_float(sum((r.inward_value for r in rows), ZERO)),
        "outward_qty": _as_float(sum((r.outward_qty for r in rows), ZERO)),
        "outward_value": _as_float(sum((r.outward_value for r in rows), ZERO)),
        "closing_qty": _as_float(sum((r.closing_qty for r in rows), ZERO)),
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
                "opening_qty": _as_float(r.opening_qty),
                "opening_rate": _as_float(r.opening_rate),
                "opening_value": _as_float(r.opening_value),
                "inward_qty": _as_float(r.inward_qty),
                "inward_rate": _as_float(r.inward_rate),
                "inward_value": _as_float(r.inward_value),
                "outward_qty": _as_float(r.outward_qty),
                "outward_rate": _as_float(r.outward_rate),
                "outward_value": _as_float(r.outward_value),
                "closing_qty": _as_float(r.closing_qty),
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
        if qty == ZERO:
            continue
        amt = _to_decimal(amount)
        direction = _line_direction_from_extra(line_extra) or _classify_direction(voucher_type, qty, amt)
        movement = MovementRow(
            voucher_date=voucher_date,
            item_name=row_item_name,
            godown=godown_name,
            voucher_type=voucher_type or "",
            qty=abs(qty),
            value=abs(amt),
            direction=direction,
        )
        particulars = (str(party_name or "").strip() or str(narration or "").strip() or row_item_name)
        all_rows.append((voucher_id, movement, voucher_number, particulars))

    all_rows = _net_reversal_pairs_with_meta(all_rows)
    pre_rows = [row for row in all_rows if row[1].voucher_date < start_date]
    period_rows = [row for row in all_rows if row[1].voucher_date >= start_date]

    state = _init_state(opening_qty, opening_value, start_date - timedelta(days=1))
    if apply_pre_period_rollforward:
        for _, movement, _, _ in pre_rows:
            _apply_movement(state, movement, method)
    opening_qty_at_from = state.qty
    opening_value_at_from = state.value

    lines: list[dict[str, Any]] = []
    for voucher_id, movement, voucher_number, particulars in period_rows:
        qty = movement.qty
        input_value = movement.value
        input_rate = _safe_rate(input_value, qty)
        cogs = _apply_movement(state, movement, method)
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
                "qty": _as_float(qty),
                "input_rate": _as_float(input_rate),
                "input_value": _as_float(input_value),
                "effective_rate": _as_float(eff_rate),
                "effective_value": _as_float(eff_value),
                "running_qty": _as_float(state.qty),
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
            "opening_qty": _as_float(opening_qty_at_from),
            "opening_value": _as_float(opening_value_at_from),
            "closing_qty": _as_float(state.qty),
            "closing_value": _as_float(state.value),
            "closing_rate": _as_float(_safe_rate(state.value, state.qty)),
            "note": "effective_* is valuation-method amount/rate (for outward lines this can differ from input amount).",
        },
        "total": len(lines),
        "items": lines,
    }

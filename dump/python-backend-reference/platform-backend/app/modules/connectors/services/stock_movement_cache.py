from __future__ import annotations

from collections import defaultdict
from datetime import date
from decimal import Decimal
from typing import Iterable

from sqlalchemy.orm import Session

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


_OUT_KEYWORDS = (
    "sales",
    "delivery note",
    "delivery challan",
    "purchase return",
    "debit note",
    "material out",
    "outward",
    "stock issue",
    "consumption",
)
_IN_KEYWORDS = (
    "purchase",
    "receipt note",
    "sales return",
    "credit note",
    "material in",
    "inward",
    "production",
)


def _to_decimal(value) -> Decimal:
    if value is None:
        return ZERO
    if isinstance(value, Decimal):
        return value
    try:
        return Decimal(str(value))
    except Exception:
        return ZERO


def _normalize(value: str | None) -> str:
    return (value or "").strip().lower()


def _classify_direction(voucher_type: str | None, quantity: Decimal, amount: Decimal) -> str:
    if quantity < ZERO:
        return "out"

    vt = _normalize(voucher_type)
    if any(k in vt for k in _OUT_KEYWORDS):
        return "out"
    if any(k in vt for k in _IN_KEYWORDS):
        return "in"
    if amount < ZERO:
        return "out"
    return "in"


def _is_stock_affecting_voucher(voucher_type: str | None) -> bool:
    vt = _normalize(voucher_type)
    if not vt:
        return True
    return not any(keyword in vt for keyword in _NON_STOCK_VOUCHER_KEYWORDS)


def _line_direction_from_extra(extra) -> str | None:
    if not isinstance(extra, dict):
        return None
    raw = extra.get("direction")
    if not isinstance(raw, str):
        return None
    direction = raw.strip().lower()
    if direction in {"in", "out"}:
        return direction
    return None


def _iter_dates(from_date: date, to_date: date) -> Iterable[date]:
    cur = from_date
    from datetime import timedelta

    while cur <= to_date:
        yield cur
        cur += timedelta(days=1)


def rebuild_daily_stock_movements_for_range(
    db: Session,
    company_id: int,
    from_date: date,
    to_date: date,
) -> int:
    if to_date < from_date:
        from_date, to_date = to_date, from_date

    db.query(DailyStockMovement).filter(
        DailyStockMovement.company_id == company_id,
        DailyStockMovement.movement_date >= from_date,
        DailyStockMovement.movement_date <= to_date,
    ).delete(synchronize_session=False)

    rows = (
        db.query(
            VoucherHeader.voucher_date,
            VoucherHeader.voucher_type,
            VoucherInventoryLine.item_name,
            VoucherInventoryLine.godown,
            VoucherInventoryLine.quantity,
            VoucherInventoryLine.amount,
            VoucherInventoryLine.extra,
        )
        .join(VoucherInventoryLine, VoucherInventoryLine.voucher_id == VoucherHeader.id)
        .filter(VoucherHeader.company_id == company_id)
        .filter(VoucherHeader.voucher_date >= from_date)
        .filter(VoucherHeader.voucher_date <= to_date)
        .filter(VoucherHeader.is_cancelled == False)
        .filter(VoucherHeader.is_optional == False)
        .all()
    )

    agg: dict[tuple[date, str, str], dict[str, Decimal | str]] = defaultdict(
        lambda: {
            "inward_qty": ZERO,
            "inward_value": ZERO,
            "outward_qty": ZERO,
            "outward_value": ZERO,
            "item_name": "",
            "godown": "",
        }
    )

    for voucher_date, voucher_type, item_name, godown, quantity, amount, line_extra in rows:
        if not _is_stock_affecting_voucher(voucher_type):
            continue
        if not item_name:
            continue
        qty = _to_decimal(quantity)
        if qty == ZERO:
            continue
        amt = _to_decimal(amount)
        direction = _line_direction_from_extra(line_extra) or _classify_direction(voucher_type, qty, amt)

        item_clean = item_name.strip()
        godown_clean = (godown or "Main Location").strip()
        key = (voucher_date, item_clean, godown_clean)
        slot = agg[key]
        slot["item_name"] = item_clean
        slot["godown"] = godown_clean
        if direction == "in":
            slot["inward_qty"] = _to_decimal(slot["inward_qty"]) + abs(qty)
            slot["inward_value"] = _to_decimal(slot["inward_value"]) + abs(amt)
        else:
            slot["outward_qty"] = _to_decimal(slot["outward_qty"]) + abs(qty)
            slot["outward_value"] = _to_decimal(slot["outward_value"]) + abs(amt)

    inserts = []
    for (movement_date, _, _), slot in agg.items():
        in_q = _to_decimal(slot["inward_qty"])
        in_v = _to_decimal(slot["inward_value"])
        out_q = _to_decimal(slot["outward_qty"])
        out_v = _to_decimal(slot["outward_value"])
        inserts.append(
            DailyStockMovement(
                company_id=company_id,
                movement_date=movement_date,
                item_name=str(slot["item_name"]),
                godown=str(slot["godown"]),
                inward_qty=in_q,
                inward_value=in_v,
                outward_qty=out_q,
                outward_value=out_v,
                net_qty=in_q - out_q,
                net_value=in_v - out_v,
            )
        )

    if inserts:
        db.bulk_save_objects(inserts)
    db.commit()
    return len(inserts)


def rebuild_daily_stock_movements_for_dates(db: Session, company_id: int, dates: Iterable[date]) -> int:
    date_list = sorted(set(dates))
    if not date_list:
        return 0
    return rebuild_daily_stock_movements_for_range(db, company_id, date_list[0], date_list[-1])

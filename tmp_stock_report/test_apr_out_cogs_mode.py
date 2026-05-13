import os
import sys
from collections import defaultdict
from datetime import date, timedelta
from decimal import Decimal

sys.path.insert(0, r"c:\Projects\Edox 2.0\platform\backend")
os.chdir(r"c:\Projects\Edox 2.0\platform\backend")

from app.core.database import SessionLocal
from app.models.masters import StockItemMaster
from app.models.voucher import VoucherHeader, VoucherInventoryLine
import app.modules.connectors.services.stock_reconciliation as sr


REPORT = {
    "opening_qty": Decimal("1345122.866"),
    "opening_value": Decimal("428022671.76"),
    "inward_qty": Decimal("1278980.37"),
    "inward_value": Decimal("434465061.05"),
    "outward_qty": Decimal("1426892.112"),
    "outward_value": Decimal("500649009.05"),
}


def main():
    start = date(2025, 4, 1)
    end = date(2025, 4, 30)
    db = SessionLocal()
    try:
        openings = {}
        key_display = {}
        for item in db.query(StockItemMaster).filter(StockItemMaster.company_id == 4).all():
            key = (sr._normalize(item.name), "all")
            openings[key] = (sr._to_decimal(item.opening_balance_qty), abs(sr._to_decimal(item.opening_balance_value)))
            key_display[key] = item.name

        inv_rows = (
            db.query(
                VoucherHeader.id,
                VoucherHeader.voucher_date,
                VoucherHeader.voucher_type,
                VoucherInventoryLine.item_name,
                VoucherInventoryLine.godown,
                VoucherInventoryLine.quantity,
                VoucherInventoryLine.amount,
                VoucherInventoryLine.extra,
            )
            .join(VoucherInventoryLine, VoucherInventoryLine.voucher_id == VoucherHeader.id)
            .filter(VoucherHeader.company_id == 4)
            .filter(VoucherHeader.voucher_date <= end)
            .filter(VoucherHeader.is_cancelled == False)
            .filter(VoucherHeader.is_optional == False)
            .order_by(VoucherHeader.voucher_date.asc(), VoucherHeader.id.asc(), VoucherInventoryLine.id.asc())
            .all()
        )
    finally:
        db.close()

    grouped_all = defaultdict(list)
    grouped_value_only = defaultdict(list)
    for voucher_id, voucher_date, voucher_type, item_name, row_godown, quantity, amount, line_extra in inv_rows:
        if not sr._is_stock_affecting_voucher(voucher_type):
            continue
        if not item_name:
            continue
        qty = sr._to_decimal(quantity)
        amt = sr._to_decimal(amount)
        if qty == 0 and amt == 0:
            continue
        if qty == 0 and not sr._include_value_only_movement(voucher_type):
            continue

        direction = sr._line_direction_from_extra(line_extra) or sr._classify_direction(voucher_type, qty, amt)
        if qty == 0:
            direction = sr._value_only_direction(voucher_type, direction)
        key = (sr._normalize(item_name), "all")
        movement = sr.MovementRow(
            voucher_id=voucher_id,
            voucher_date=voucher_date,
            item_name=item_name,
            godown=(row_godown or "Main Location"),
            voucher_type=voucher_type or "",
            source_tag=(line_extra.get("source") if isinstance(line_extra, dict) else None),
            qty=abs(qty),
            value=(amt if qty == 0 else abs(amt)),
            direction=direction,
        )
        if qty == 0:
            grouped_value_only[key].append(movement)
        else:
            grouped_all[key].append(movement)

    t_open_q = Decimal("0")
    t_open_v = Decimal("0")
    t_in_q = Decimal("0")
    t_in_v = Decimal("0")
    t_out_q = Decimal("0")
    t_out_v = Decimal("0")

    all_keys = set(openings) | set(grouped_all) | set(grouped_value_only)
    for key in all_keys:
        opening_qty, opening_value = openings.get(key, (Decimal("0"), Decimal("0")))
        state = sr._init_state(opening_qty, opening_value, start - timedelta(days=1))
        row_in_q = Decimal("0")
        row_in_v = Decimal("0")
        row_out_q = Decimal("0")
        row_out_v = Decimal("0")

        movements = sr._net_reversal_pairs(grouped_all.get(key, []))
        movements = sr._net_same_voucher_item_godown_stock_journal_moves(movements)
        period = [m for m in movements if m.voucher_date >= start]
        val_only = [m for m in grouped_value_only.get(key, []) if m.voucher_date >= start]

        for m in period:
            if m.direction == "in":
                row_in_q += m.qty
                row_in_v += m.value
                sr._apply_movement(state, m, "fifo_perpetual")
            else:
                cogs = sr._apply_movement(state, m, "fifo_perpetual")
                row_out_q += m.qty
                row_out_v += cogs

        for m in val_only:
            if m.direction == "in":
                row_in_v += m.value
            else:
                row_out_v += m.value

        t_open_q += opening_qty
        t_open_v += opening_value
        t_in_q += row_in_q
        t_in_v += row_in_v
        t_out_q += row_out_q
        t_out_v += row_out_v

    vals = {
        "opening_qty": t_open_q,
        "opening_value": t_open_v,
        "inward_qty": t_in_q,
        "inward_value": t_in_v,
        "outward_qty": t_out_q,
        "outward_value": t_out_v,
    }
    for k, v in vals.items():
        print(k, v, "delta", v - REPORT[k])


if __name__ == "__main__":
    main()

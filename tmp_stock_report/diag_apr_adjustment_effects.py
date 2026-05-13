import os
import sys
from collections import defaultdict
from datetime import date
from decimal import Decimal

sys.path.insert(0, r"c:\Projects\Edox 2.0\platform\backend")
os.chdir(r"c:\Projects\Edox 2.0\platform\backend")

from app.core.database import SessionLocal
from app.models.voucher import VoucherHeader, VoucherInventoryLine
from app.modules.connectors.services.stock_reconciliation import (
    MovementRow,
    _classify_direction,
    _include_value_only_movement,
    _is_stock_affecting_voucher,
    _line_direction_from_extra,
    _net_reversal_pairs,
    _net_same_voucher_item_godown_stock_journal_moves,
    _normalize,
    _to_decimal,
    _value_only_direction,
)


START = date(2025, 4, 1)
END = date(2025, 4, 30)
COMPANY_ID = 4

REPORT = {
    "in_qty": Decimal("1278980.37"),
    "in_val": Decimal("434465061.05"),
    "out_qty": Decimal("1426892.112"),
    "out_val": Decimal("500649009.05"),
}


def summarize(grouped):
    in_q = Decimal("0")
    in_v = Decimal("0")
    out_q = Decimal("0")
    out_v = Decimal("0")
    for rows in grouped.values():
        for m in rows:
            if m.direction == "in":
                in_q += m.qty
                in_v += m.value
            else:
                out_q += m.qty
                out_v += m.value
    return {"in_qty": in_q, "in_val": in_v, "out_qty": out_q, "out_val": out_v}


def print_totals(label, totals):
    print(
        label,
        "in_qty",
        totals["in_qty"],
        "out_qty",
        totals["out_qty"],
        "in_val",
        totals["in_val"],
        "out_val",
        totals["out_val"],
        "d_in_qty",
        totals["in_qty"] - REPORT["in_qty"],
        "d_out_qty",
        totals["out_qty"] - REPORT["out_qty"],
        "d_in_val",
        totals["in_val"] - REPORT["in_val"],
        "d_out_val",
        totals["out_val"] - REPORT["out_val"],
    )


def main():
    db = SessionLocal()
    try:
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
            .filter(VoucherHeader.company_id == COMPANY_ID)
            .filter(VoucherHeader.voucher_date >= START)
            .filter(VoucherHeader.voucher_date <= END)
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
        if not _is_stock_affecting_voucher(voucher_type):
            continue
        if not item_name:
            continue
        qty = _to_decimal(quantity)
        amt = _to_decimal(amount)
        if qty == 0 and amt == 0:
            continue

        godown_name = (row_godown or "Main Location").strip()
        key = (_normalize(item_name), "all")
        direction = _line_direction_from_extra(line_extra) or _classify_direction(voucher_type, qty, amt)

        if qty == 0:
            if not _include_value_only_movement(voucher_type):
                continue
            direction = _value_only_direction(voucher_type, direction)

        movement = MovementRow(
            voucher_id=voucher_id,
            voucher_date=voucher_date,
            item_name=item_name,
            godown=godown_name,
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

    raw_nonzero = summarize(grouped_all)
    print_totals("raw_nonzero", raw_nonzero)

    rp = {k: _net_reversal_pairs(v) for k, v in grouped_all.items()}
    after_rp = summarize(rp)
    print_totals("after_reversal_pairs", after_rp)

    sj = {k: _net_same_voucher_item_godown_stock_journal_moves(v) for k, v in rp.items()}
    after_sj = summarize(sj)
    print_totals("after_stock_journal_net", after_sj)

    value_only = summarize(grouped_value_only)
    print_totals("value_only_only", value_only)

    combined = {
        "in_qty": after_sj["in_qty"],
        "out_qty": after_sj["out_qty"],
        "in_val": after_sj["in_val"] + value_only["in_val"],
        "out_val": after_sj["out_val"] + value_only["out_val"],
    }
    print_totals("combined(final logic)", combined)


if __name__ == "__main__":
    main()

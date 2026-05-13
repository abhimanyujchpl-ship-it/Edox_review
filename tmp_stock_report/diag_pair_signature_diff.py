import os
import sys
from collections import defaultdict
from datetime import date
from decimal import Decimal

sys.path.insert(0, r"c:\Projects\Edox 2.0\platform\backend")
os.chdir(r"c:\Projects\Edox 2.0\platform\backend")

import app.modules.connectors.services.stock_reconciliation as sr
from app.core.database import SessionLocal
from app.models.voucher import VoucherHeader, VoucherInventoryLine


def build_grouped():
    db = SessionLocal()
    try:
        inv_rows = (
            db.query(
                VoucherHeader.id,
                VoucherHeader.voucher_date,
                VoucherHeader.voucher_type,
                VoucherHeader.voucher_number,
                VoucherInventoryLine.item_name,
                VoucherInventoryLine.godown,
                VoucherInventoryLine.quantity,
                VoucherInventoryLine.amount,
                VoucherInventoryLine.extra,
            )
            .join(VoucherInventoryLine, VoucherInventoryLine.voucher_id == VoucherHeader.id)
            .filter(VoucherHeader.company_id == 4)
            .filter(VoucherHeader.voucher_date >= date(2025, 4, 1))
            .filter(VoucherHeader.voucher_date <= date(2025, 4, 30))
            .filter(VoucherHeader.is_cancelled == False)
            .filter(VoucherHeader.is_optional == False)
            .order_by(VoucherHeader.voucher_date.asc(), VoucherHeader.id.asc(), VoucherInventoryLine.id.asc())
            .all()
        )
    finally:
        db.close()

    grouped = defaultdict(list)
    meta = defaultdict(list)
    for voucher_id, voucher_date, voucher_type, voucher_number, item_name, godown, quantity, amount, extra in inv_rows:
        if not sr._is_stock_affecting_voucher(voucher_type):
            continue
        if not item_name:
            continue
        qty = sr._to_decimal(quantity)
        amt = sr._to_decimal(amount)
        if qty == 0:
            continue
        direction = sr._line_direction_from_extra(extra) or sr._classify_direction(voucher_type, qty, amt)
        movement = sr.MovementRow(
            voucher_id=voucher_id,
            voucher_date=voucher_date,
            item_name=item_name,
            godown=(godown or "Main Location"),
            voucher_type=voucher_type or "",
            source_tag=(extra.get("source") if isinstance(extra, dict) else None),
            qty=abs(qty),
            value=abs(amt),
            direction=direction,
        )
        key = (sr._normalize(item_name), "all")
        grouped[key].append(movement)
        meta[key].append(
            {
                "voucher_id": voucher_id,
                "voucher_date": voucher_date.isoformat(),
                "voucher_number": voucher_number,
                "voucher_type": voucher_type or "",
                "direction": direction,
                "qty": abs(qty),
                "value": abs(amt),
            }
        )
    return grouped, meta


def skip_set(movements, sig_mode: str):
    orig = sr._reversal_pair_signature
    try:
        if sig_mode == "q_only":
            sr._reversal_pair_signature = lambda m: (m.qty.quantize(Decimal("0.001")),)
        else:
            sr._reversal_pair_signature = lambda m: (
                m.qty.quantize(Decimal("0.001")),
                m.value.quantize(Decimal("0.01")),
            )
        return sr._reversal_pair_skip_indices(movements)
    finally:
        sr._reversal_pair_signature = orig


def main():
    grouped, meta = build_grouped()
    extra_q_only = []
    extra_q_and_value = []

    for key, movements in grouped.items():
        s_q = skip_set(movements, "q_only")
        s_qv = skip_set(movements, "q_and_value")
        only_q = sorted(s_q - s_qv)
        only_qv = sorted(s_qv - s_q)
        if only_q:
            for idx in only_q:
                m = meta[key][idx]
                extra_q_only.append((key[0], m))
        if only_qv:
            for idx in only_qv:
                m = meta[key][idx]
                extra_q_and_value.append((key[0], m))

    def summarize(rows, label):
        in_v = Decimal("0")
        out_v = Decimal("0")
        print(label, "count", len(rows))
        for _, m in rows:
            if m["direction"] == "in":
                in_v += m["value"]
            else:
                out_v += m["value"]
        print(label, "sum_in_value", in_v, "sum_out_value", out_v)
        for item, m in rows[:120]:
            print(
                item,
                m["voucher_date"],
                m["voucher_type"],
                m["voucher_number"],
                m["direction"],
                m["qty"],
                m["value"],
            )

    summarize(extra_q_only, "only_q_pairs")
    summarize(extra_q_and_value, "only_qv_pairs")


if __name__ == "__main__":
    main()

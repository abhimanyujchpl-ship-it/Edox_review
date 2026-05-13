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
    _classify_direction,
    _include_value_only_movement,
    _is_stock_affecting_voucher,
    _line_direction_from_extra,
    _normalize,
    _to_decimal,
    _value_only_direction,
)


COMPANY_ID = 4
START = date(2025, 4, 1)
END = date(2025, 4, 30)


def bucket(voucher_type: str) -> str:
    vt = _normalize(voucher_type)
    if vt.startswith("u-1"):
        return "u-1"
    if vt.startswith("u-2"):
        return "u-2"
    if vt.startswith("u-3"):
        return "u-3"
    return vt.split(" - ")[0] if vt else "(blank)"


def main():
    db = SessionLocal()
    try:
        rows = (
            db.query(
                VoucherHeader.id,
                VoucherHeader.voucher_date,
                VoucherHeader.voucher_type,
                VoucherHeader.voucher_number,
                VoucherInventoryLine.item_name,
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

    by_vtype = defaultdict(lambda: {"rows": 0, "in": Decimal("0"), "out": Decimal("0")})
    by_bucket = defaultdict(lambda: {"rows": 0, "in": Decimal("0"), "out": Decimal("0")})
    examples = []

    considered = 0
    included = 0
    for vid, vdate, vtype, vno, item, qty, amt, extra in rows:
        if not _is_stock_affecting_voucher(vtype):
            continue
        if not item:
            continue
        q = _to_decimal(qty)
        a = _to_decimal(amt)
        if q != 0 or a == 0:
            continue
        considered += 1
        if not _include_value_only_movement(vtype):
            continue
        included += 1

        direction = _line_direction_from_extra(extra) or _classify_direction(vtype, q, a)
        direction = _value_only_direction(vtype, direction)

        rec_vt = by_vtype[_normalize(vtype)]
        rec_vt["rows"] += 1
        rec_vt[direction] += a

        b = bucket(vtype or "")
        rec_b = by_bucket[b]
        rec_b["rows"] += 1
        rec_b[direction] += a

        if len(examples) < 25:
            src = ""
            if isinstance(extra, dict):
                src = str(extra.get("source") or "")
            examples.append((vdate.isoformat(), vtype, vno, item, a, direction, src))

    print("considered zero-qty rows", considered)
    print("included zero-qty rows", included)
    print("--- by bucket ---")
    for k, v in sorted(by_bucket.items(), key=lambda kv: (abs(kv[1]["in"]) + abs(kv[1]["out"])), reverse=True):
        print(k, "rows", v["rows"], "in", v["in"], "out", v["out"])
    print("--- by voucher type ---")
    for k, v in sorted(by_vtype.items(), key=lambda kv: (abs(kv[1]["in"]) + abs(kv[1]["out"])), reverse=True)[:80]:
        print(k, "rows", v["rows"], "in", v["in"], "out", v["out"])
    print("--- first examples ---")
    for row in examples:
        print(row)


if __name__ == "__main__":
    main()

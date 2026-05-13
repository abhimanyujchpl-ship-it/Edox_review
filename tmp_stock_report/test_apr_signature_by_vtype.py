import os
import sys
from datetime import date
from decimal import Decimal
from itertools import combinations

sys.path.insert(0, r"c:\Projects\Edox 2.0\platform\backend")
os.chdir(r"c:\Projects\Edox 2.0\platform\backend")

import app.modules.connectors.services.stock_reconciliation as sr
from app.core.database import SessionLocal

REPORT = {
    "inward_qty": Decimal("1278980.37"),
    "outward_qty": Decimal("1426892.112"),
    "inward_value": Decimal("434465061.05"),
    "outward_value": Decimal("500649009.05"),
}

orig_sig = sr._reversal_pair_signature


def prefix(voucher_type: str) -> str:
    n = sr._normalize(voucher_type)
    for p in ("u-1", "u-2", "u-3", "u-4", "u-5"):
        if n.startswith(p):
            return p
    return "other"


def calc():
    db = SessionLocal()
    try:
        res = sr.compute_stock_reconciliation(
            db, 4, date(2025, 4, 1), date(2025, 4, 30), "fifo_perpetual", None, None, False
        )
    finally:
        db.close()
    t = res["total"]
    in_q = Decimal(str(t["inward_qty"]))
    out_q = Decimal(str(t["outward_qty"]))
    in_v = Decimal(str(t["inward_value"]))
    out_v = Decimal(str(t["outward_value"]))
    return {
        "d_in_q": in_q - REPORT["inward_qty"],
        "d_out_q": out_q - REPORT["outward_qty"],
        "d_in_v": in_v - REPORT["inward_value"],
        "d_out_v": out_v - REPORT["outward_value"],
    }


def main():
    families = ["u-1", "u-2", "u-3", "u-4", "u-5"]
    subsets = [set()]
    for r in range(1, len(families) + 1):
        for comb in combinations(families, r):
            subsets.append(set(comb))

    rows = []
    try:
        for subset in subsets:
            def sig(m, subset=subset):
                p = prefix(m.voucher_type)
                if p in subset:
                    return (m.qty.quantize(Decimal("0.001")), m.value.quantize(Decimal("0.01")))
                return (m.qty.quantize(Decimal("0.001")), Decimal("0"))

            sr._reversal_pair_signature = sig
            vals = calc()
            score = abs(vals["d_in_q"]) + abs(vals["d_out_q"]) + abs(vals["d_in_v"]) + abs(vals["d_out_v"])
            rows.append((score, subset, vals))
    finally:
        sr._reversal_pair_signature = orig_sig

    rows.sort(key=lambda x: x[0])
    for _, subset, vals in rows:
        print(sorted(subset), vals)


if __name__ == "__main__":
    main()

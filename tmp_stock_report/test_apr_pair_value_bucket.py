import os
import sys
from datetime import date
from decimal import Decimal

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
    try:
        print("baseline", calc())
        buckets = ["0.01", "0.1", "1", "10", "100", "1000"]
        for b in buckets:
            qv = Decimal(b)
            sr._reversal_pair_signature = lambda m, qv=qv: (
                m.qty.quantize(Decimal("0.001")),
                m.value.quantize(qv),
            )
            print("value bucket", b, calc())
    finally:
        sr._reversal_pair_signature = orig_sig


if __name__ == "__main__":
    main()

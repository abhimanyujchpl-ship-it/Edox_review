import os
import sys
import time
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


def calc(label):
    db = SessionLocal()
    t = time.time()
    try:
        res = sr.compute_stock_reconciliation(
            db, 4, date(2025, 4, 1), date(2025, 4, 30), "fifo_perpetual", None, None, False
        )
        tot = res["total"]
        vals = {k: Decimal(str(tot[k])) for k in ("inward_qty", "outward_qty", "inward_value", "outward_value")}
        print(
            label,
            "elapsed",
            round(time.time() - t, 3),
            "d_in_q",
            vals["inward_qty"] - REPORT["inward_qty"],
            "d_out_q",
            vals["outward_qty"] - REPORT["outward_qty"],
            "d_in_v",
            vals["inward_value"] - REPORT["inward_value"],
            "d_out_v",
            vals["outward_value"] - REPORT["outward_value"],
        )
    finally:
        db.close()


def set_sig(mode: str):
    if mode == "q_0.001":
        sr._reversal_pair_signature = lambda m: (m.qty.quantize(Decimal("0.001")),)
    elif mode == "q_0.01":
        sr._reversal_pair_signature = lambda m: (m.qty.quantize(Decimal("0.01")),)
    elif mode == "q_0.1":
        sr._reversal_pair_signature = lambda m: (m.qty.quantize(Decimal("0.1")),)
    elif mode == "q_1":
        sr._reversal_pair_signature = lambda m: (m.qty.quantize(Decimal("1")),)
    elif mode == "q+v_0.001":
        sr._reversal_pair_signature = lambda m: (
            m.qty.quantize(Decimal("0.001")),
            m.value.quantize(Decimal("0.01")),
        )
    elif mode == "q+v_0.01":
        sr._reversal_pair_signature = lambda m: (
            m.qty.quantize(Decimal("0.01")),
            m.value.quantize(Decimal("0.01")),
        )
    else:
        sr._reversal_pair_signature = orig_sig


def main():
    try:
        for mode in ("baseline", "q_0.001", "q_0.01", "q_0.1", "q_1", "q+v_0.001", "q+v_0.01"):
            if mode == "baseline":
                sr._reversal_pair_signature = orig_sig
            else:
                set_sig(mode)
            calc(mode)
    finally:
        sr._reversal_pair_signature = orig_sig


if __name__ == "__main__":
    main()

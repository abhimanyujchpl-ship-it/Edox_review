import os
import sys
import time
from datetime import date
from decimal import Decimal

sys.path.insert(0, r"c:\Projects\Edox 2.0\platform\backend")
os.chdir(r"c:\Projects\Edox 2.0\platform\backend")

import app.modules.connectors.services.stock_reconciliation as sr
from app.core.database import SessionLocal


REPORT_IN_VAL = Decimal("434465061.05")
REPORT_OUT_VAL = Decimal("500649009.05")

orig_include = sr._include_value_only_movement


def calc(label: str):
    db = SessionLocal()
    t = time.time()
    try:
        res = sr.compute_stock_reconciliation(
            db, 4, date(2025, 4, 1), date(2025, 4, 30), "fifo_perpetual", None, None, False
        )
        tot = res["total"]
        inv = Decimal(str(tot["inward_value"]))
        outv = Decimal(str(tot["outward_value"]))
        print(
            label,
            "elapsed",
            round(time.time() - t, 3),
            "in_v",
            inv,
            "out_v",
            outv,
            "d_in_v",
            inv - REPORT_IN_VAL,
            "d_out_v",
            outv - REPORT_OUT_VAL,
        )
    finally:
        db.close()


def include_filter_factory(allow: set[str], include_discount: bool):
    def impl(vt: str | None) -> bool:
        n = sr._normalize(vt)
        if not n:
            return False
        is_debit = "debit note" in n or "debitnote" in n
        is_disc = "discount debitnote" in n or "discount debit note" in n
        if not is_debit:
            return False
        if is_disc and not include_discount:
            return False
        if n.startswith("u-1"):
            return "u-1" in allow
        if n.startswith("u-2"):
            return "u-2" in allow
        if n.startswith("u-3"):
            return "u-3" in allow
        return False

    return impl


def main():
    try:
        calc("baseline")
        for include_discount in (True, False):
            for allow in (
                {"u-1", "u-2", "u-3"},
                {"u-1", "u-2"},
                {"u-1", "u-3"},
                {"u-2", "u-3"},
                {"u-1"},
                {"u-2"},
                {"u-3"},
            ):
                sr._include_value_only_movement = include_filter_factory(allow, include_discount)
                calc(f"allow={sorted(allow)} include_discount={include_discount}")
    finally:
        sr._include_value_only_movement = orig_include


if __name__ == "__main__":
    main()

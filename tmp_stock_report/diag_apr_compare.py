import os
import sys
from datetime import date
from decimal import Decimal

import openpyxl

sys.path.insert(0, r"c:\Projects\Edox 2.0\platform\backend")
os.chdir(r"c:\Projects\Edox 2.0\platform\backend")

from app.core.database import SessionLocal
from app.modules.connectors.services.stock_reconciliation import compute_stock_reconciliation


REPORT_PATH = r"c:\Projects\Edox 2.0\tmp_stock_report\stock_apr25.xlsx"


def _d(v):
    if v is None:
        return Decimal("0")
    try:
        return Decimal(str(v))
    except Exception:
        return Decimal("0")


def read_report_totals():
    wb = openpyxl.load_workbook(REPORT_PATH, data_only=True, read_only=True)
    ws = wb[wb.sheetnames[0]]
    for row in ws.iter_rows(values_only=True):
        if row and str(row[0] or "").strip().lower() == "grand total":
            return {
                "opening_qty": _d(row[1]),
                "opening_value": _d(row[3]),
                "inward_qty": _d(row[4]),
                "inward_value": _d(row[6]),
                "outward_qty": _d(row[7]),
                "outward_value": _d(row[9]),
                "closing_qty": _d(row[10]),
                "closing_value": _d(row[12]),
            }
    raise RuntimeError("Grand Total row not found in April report")


def read_app_totals():
    db = SessionLocal()
    try:
        res = compute_stock_reconciliation(
            db,
            4,
            date(2025, 4, 1),
            date(2025, 4, 30),
            "fifo_perpetual",
            None,
            None,
            False,
        )
        out = {}
        for k, v in res["total"].items():
            out[k] = _d(v)
        return out
    finally:
        db.close()


def main():
    report = read_report_totals()
    app = read_app_totals()

    keys = [
        "opening_qty",
        "opening_value",
        "inward_qty",
        "inward_value",
        "outward_qty",
        "outward_value",
        "closing_qty",
        "closing_value",
    ]
    for k in keys:
        delta = app[k] - report[k]
        print(f"{k:>13} app={app[k]} report={report[k]} delta={delta}")


if __name__ == "__main__":
    main()

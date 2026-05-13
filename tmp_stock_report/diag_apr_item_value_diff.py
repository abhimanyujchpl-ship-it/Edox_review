import os
import sys
from datetime import date
from decimal import Decimal

import openpyxl

sys.path.insert(0, r"c:\Projects\Edox 2.0\platform\backend")
os.chdir(r"c:\Projects\Edox 2.0\platform\backend")

from app.core.database import SessionLocal
from app.modules.connectors.services.stock_reconciliation import compute_stock_reconciliation, _normalize


REPORT_PATH = r"c:\Projects\Edox 2.0\tmp_stock_report\stock_apr25.xlsx"


def _d(v):
    if v is None:
        return Decimal("0")
    try:
        return Decimal(str(v))
    except Exception:
        return Decimal("0")


def load_report_rows():
    wb = openpyxl.load_workbook(REPORT_PATH, data_only=True, read_only=True)
    ws = wb[wb.sheetnames[0]]
    out = {}
    for row in ws.iter_rows(min_row=7, values_only=True):
        raw_name = row[0]
        if raw_name is None:
            continue
        name = str(raw_name).strip()
        if not name:
            continue
        if _normalize(name) == "grand total":
            break
        op_qty = _d(row[1])
        op_val = _d(row[3])
        in_qty = _d(row[4])
        in_val = _d(row[6])
        out_qty = _d(row[7])
        out_val = _d(row[9])
        cl_qty = _d(row[10])
        cl_val = _d(row[12])
        if op_qty == 0 and op_val == 0 and in_qty == 0 and in_val == 0 and out_qty == 0 and out_val == 0 and cl_qty == 0 and cl_val == 0:
            continue
        n = _normalize(name)
        rec = out.setdefault(
            n,
            {
                "name": name,
                "opening_qty": Decimal("0"),
                "opening_value": Decimal("0"),
                "inward_qty": Decimal("0"),
                "inward_value": Decimal("0"),
                "outward_qty": Decimal("0"),
                "outward_value": Decimal("0"),
                "closing_qty": Decimal("0"),
                "closing_value": Decimal("0"),
            },
        )
        rec["opening_qty"] += op_qty
        rec["opening_value"] += op_val
        rec["inward_qty"] += in_qty
        rec["inward_value"] += in_val
        rec["outward_qty"] += out_qty
        rec["outward_value"] += out_val
        rec["closing_qty"] += cl_qty
        rec["closing_value"] += cl_val
    return out


def load_app_rows():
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
    finally:
        db.close()

    out = {}
    for row in res["rows"]:
        n = _normalize(row["item_name"])
        rec = out.setdefault(
            n,
            {
                "name": row["item_name"],
                "opening_qty": Decimal("0"),
                "opening_value": Decimal("0"),
                "inward_qty": Decimal("0"),
                "inward_value": Decimal("0"),
                "outward_qty": Decimal("0"),
                "outward_value": Decimal("0"),
                "closing_qty": Decimal("0"),
                "closing_value": Decimal("0"),
            },
        )
        rec["opening_qty"] += _d(row["opening_qty"])
        rec["opening_value"] += _d(row["opening_value"])
        rec["inward_qty"] += _d(row["inward_qty"])
        rec["inward_value"] += _d(row["inward_value"])
        rec["outward_qty"] += _d(row["outward_qty"])
        rec["outward_value"] += _d(row["outward_value"])
        rec["closing_qty"] += _d(row["closing_qty"])
        rec["closing_value"] += _d(row["closing_value"])
    return out


def main():
    rep = load_report_rows()
    app = load_app_rows()
    keys = sorted(set(rep) | set(app))
    diffs = []
    for k in keys:
        r = rep.get(k, {"name": k})
        a = app.get(k, {"name": k})
        dinv = _d(a.get("inward_value")) - _d(r.get("inward_value"))
        doutv = _d(a.get("outward_value")) - _d(r.get("outward_value"))
        dnetv = (_d(a.get("inward_value")) - _d(a.get("outward_value"))) - (
            _d(r.get("inward_value")) - _d(r.get("outward_value"))
        )
        if dinv == 0 and doutv == 0 and dnetv == 0:
            continue
        diffs.append((abs(dinv) + abs(doutv), dnetv, dinv, doutv, a.get("name") or r.get("name"), k))

    diffs.sort(reverse=True)
    print("Top item value diffs (April):")
    for _, dnetv, dinv, doutv, name, _ in diffs[:80]:
        print(f"{name} | d_in_val={dinv} d_out_val={doutv} d_net_val={dnetv}")

    t_dinv = sum((x[2] for x in diffs), Decimal("0"))
    t_dout = sum((x[3] for x in diffs), Decimal("0"))
    t_dnet = sum((x[1] for x in diffs), Decimal("0"))
    print("---")
    print("total d_in_val", t_dinv)
    print("total d_out_val", t_dout)
    print("total d_net_val", t_dnet)


if __name__ == "__main__":
    main()

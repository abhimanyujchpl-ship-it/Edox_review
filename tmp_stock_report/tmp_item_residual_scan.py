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


def D(v):
    if v is None:
        return Decimal("0")
    try:
        return Decimal(str(v))
    except Exception:
        return Decimal("0")


def load_report():
    wb = openpyxl.load_workbook(REPORT_PATH, data_only=True, read_only=True)
    ws = wb[wb.sheetnames[0]]
    out = {}
    for row in ws.iter_rows(min_row=7, values_only=True):
        nm = row[0]
        if nm is None:
            continue
        name = str(nm).strip()
        if not name:
            continue
        if _normalize(name) == "grand total":
            break
        n = _normalize(name)
        rec = out.setdefault(n, {"name": name, "in": Decimal("0"), "out": Decimal("0")})
        rec["in"] += D(row[6])
        rec["out"] += D(row[9])
    return out


def load_app():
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
        rec = out.setdefault(n, {"name": row["item_name"], "in": Decimal("0"), "out": Decimal("0")})
        rec["in"] += D(row["inward_value"])
        rec["out"] += D(row["outward_value"])
    return out


def main():
    rep = load_report()
    app = load_app()
    keys = sorted(set(rep) | set(app))
    diffs = []
    for k in keys:
        a = app.get(k, {"name": k, "in": Decimal("0"), "out": Decimal("0")})
        r = rep.get(k, {"name": k, "in": Decimal("0"), "out": Decimal("0")})
        din = a["in"] - r["in"]
        dout = a["out"] - r["out"]
        if din == 0 and dout == 0:
            continue
        diffs.append((abs(din) + abs(dout), din, dout, a["name"], r["name"]))

    print('count_diffs', len(diffs))
    print('sum_din', sum((x[1] for x in diffs), Decimal('0')))
    print('sum_dout', sum((x[2] for x in diffs), Decimal('0')))

    print('\nSMALL diffs (<=5000 total):')
    small = [x for x in diffs if x[0] <= Decimal('5000')]
    small.sort(key=lambda x: (x[0], x[3]))
    for s in small[:300]:
        print('din', s[1], 'dout', s[2], '| app', s[3], '| report', s[4])

    print('\nNEAR residual inward 1759.24 (+/-2):')
    near = [x for x in diffs if abs(x[1] - Decimal('1759.24')) <= Decimal('2') or abs(x[1] + Decimal('1759.24')) <= Decimal('2')]
    for n in near:
        print('din', n[1], 'dout', n[2], '| app', n[3], '| report', n[4])

    print('\nNEAR residual outward 28.43 (+/-2):')
    near_o = [x for x in diffs if abs(x[2] - Decimal('28.43')) <= Decimal('2') or abs(x[2] + Decimal('28.43')) <= Decimal('2')]
    for n in near_o:
        print('din', n[1], 'dout', n[2], '| app', n[3], '| report', n[4])


if __name__ == '__main__':
    main()

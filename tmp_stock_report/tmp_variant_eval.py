import os
import sys
from datetime import date
from decimal import Decimal
import openpyxl

sys.path.insert(0, r"c:\Projects\Edox 2.0\platform\backend")
os.chdir(r"c:\Projects\Edox 2.0\platform\backend")

import app.modules.connectors.services.stock_reconciliation as sr
from app.core.database import SessionLocal

REPORT_PATH = r"c:\Projects\Edox 2.0\tmp_stock_report\stock_apr25.xlsx"
ITEMS = [
    "0.38 X 610 - 8011 H14 (J) Alu",
    "10 X 80 X 3660 - 121796 - 6101 T6 (H) Alu Ec",
    "101.60 DIA X 3355 - 11052 - 6082 T6 (J) Alu",
]


def D(v):
    if v is None:
        return Decimal("0")
    try:
        return Decimal(str(v))
    except Exception:
        return Decimal("0")


def load_report_totals_and_items():
    wb = openpyxl.load_workbook(REPORT_PATH, data_only=True, read_only=True)
    ws = wb[wb.sheetnames[0]]
    totals = {
        "inward_value": Decimal("0"),
        "outward_value": Decimal("0"),
    }
    item_map = {_normalize(i): {"name": i, "in": Decimal("0"), "out": Decimal("0")} for i in ITEMS}
    for row in ws.iter_rows(min_row=7, values_only=True):
        nm = row[0]
        if nm is None:
            continue
        name = str(nm).strip()
        if not name:
            continue
        if _normalize(name) == "grand total":
            totals["inward_value"] = D(row[6])
            totals["outward_value"] = D(row[9])
            break
        k = _normalize(name)
        if k in item_map:
            item_map[k]["in"] += D(row[6])
            item_map[k]["out"] += D(row[9])
    return totals, item_map


def _normalize(v):
    return sr._normalize(v)


def run_app():
    db = SessionLocal()
    try:
        res = sr.compute_stock_reconciliation(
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

    total = {"inward_value": D(res["total"]["inward_value"]), "outward_value": D(res["total"]["outward_value"])}
    item_map = {_normalize(i): {"name": i, "in": Decimal("0"), "out": Decimal("0")} for i in ITEMS}
    for row in res["rows"]:
        k = _normalize(row["item_name"])
        if k in item_map:
            item_map[k]["in"] += D(row["inward_value"])
            item_map[k]["out"] += D(row["outward_value"])
    return total, item_map


def print_eval(label, rep_total, rep_items):
    app_total, app_items = run_app()
    print(f"\n== {label} ==")
    print("total d_in", app_total["inward_value"] - rep_total["inward_value"], "d_out", app_total["outward_value"] - rep_total["outward_value"])
    for k, rv in rep_items.items():
        av = app_items[k]
        print(rv["name"], "| d_in", av["in"] - rv["in"], "d_out", av["out"] - rv["out"])


orig_include = sr._include_value_only_movement

def base(vt):
    return orig_include(vt)

def plus_u5_debit(vt):
    n = sr._normalize(vt)
    if base(vt):
        return True
    if n.startswith("u-5") and ("debit note" in n or "debitnote" in n or "d/note" in n or "d note" in n):
        return True
    return False

def plus_jrnl(vt):
    n = sr._normalize(vt)
    if base(vt):
        return True
    if n.startswith(("u-1", "u-2", "u-3", "u-4", "u-5")) and ("jrnl" in n or "journal" in n):
        return True
    return False

def plus_u5_and_jrnl(vt):
    n = sr._normalize(vt)
    if plus_u5_debit(vt):
        return True
    if n.startswith(("u-1", "u-2", "u-3", "u-4", "u-5")) and ("jrnl" in n or "journal" in n):
        return True
    return False

def plus_u1_to_u5_debit(vt):
    n = sr._normalize(vt)
    if n.startswith(("u-1", "u-2", "u-3", "u-4", "u-5")) and ("debit note" in n or "debitnote" in n or "d/note" in n or "d note" in n):
        return True
    if n.startswith(("u-1", "u-2", "u-3", "u-4", "u-5")) and ("discount debit" in n):
        return True
    if n.startswith("u-4") and ("credit note" in n or "creditnote" in n or "c/note" in n or "c note" in n):
        return True
    return False


if __name__ == "__main__":
    rep_total, rep_items = load_report_totals_and_items()
    try:
        sr._include_value_only_movement = base
        print_eval("baseline", rep_total, rep_items)

        sr._include_value_only_movement = plus_u5_debit
        print_eval("+u5_debit", rep_total, rep_items)

        sr._include_value_only_movement = plus_jrnl
        print_eval("+jrnl", rep_total, rep_items)

        sr._include_value_only_movement = plus_u5_and_jrnl
        print_eval("+u5_debit+jrnl", rep_total, rep_items)

        sr._include_value_only_movement = plus_u1_to_u5_debit
        print_eval("u1..u5_debit_family", rep_total, rep_items)
    finally:
        sr._include_value_only_movement = orig_include

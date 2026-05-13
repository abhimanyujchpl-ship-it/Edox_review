import os
import re
import sys
from datetime import datetime
from decimal import Decimal
from pathlib import Path

sys.path.insert(0, r"c:\Projects\Edox 2.0\platform\backend")
os.chdir(r"c:\Projects\Edox 2.0\platform\backend")

from app.core.database import SessionLocal
from app.models.voucher import VoucherHeader, VoucherInventoryLine
import app.modules.connectors.services.stock_reconciliation as sr

BASE = Path(r"c:\Projects\Validation\Tally connector\Tally data 7 - Metalco\New folder (2)")
FILES = ("1.xml", "2.xml", "3.xml")
NUM_RE = re.compile(r"-?\d+(?:\.\d+)?")


def d(text: str | None) -> Decimal:
    if text is None:
        return Decimal("0")
    m = NUM_RE.search(str(text).replace(",", ""))
    if not m:
        return Decimal("0")
    return Decimal(m.group(0))


def parse_date(text: str) -> datetime.date:
    return datetime.strptime(text.strip(), "%d-%b-%y").date()


def parse_rows(path: Path) -> list[dict]:
    text = path.read_text(encoding="utf-16")
    vals = re.findall(
        r"<(DSPVCHDATE|DSPVCHITEMACCOUNT|DSPVCHTYPE|DSPVCHINQTY|DSPVCHINAMT|DSPVCHOUTQTY|DSPVCHNETTOUTAMT|DSPEXPLVCHNUMBER)>(.*?)</\1>",
        text,
        flags=re.S,
    )
    rows = []
    cur: dict[str, str] = {}
    for tag, val in vals:
        cur[tag] = val.strip()
        if tag == "DSPEXPLVCHNUMBER":
            m = re.search(r"No\.\s*:\s*(.*?)\)$", cur.get("DSPEXPLVCHNUMBER", ""))
            voucher_no = m.group(1).strip() if m else cur.get("DSPEXPLVCHNUMBER", "").strip()
            rows.append(
                {
                    "file": path.name,
                    "voucher_date": parse_date(cur.get("DSPVCHDATE", "")),
                    "voucher_type": cur.get("DSPVCHTYPE", ""),
                    "voucher_no": voucher_no,
                    "party_or_item": cur.get("DSPVCHITEMACCOUNT", ""),
                    "in_qty": d(cur.get("DSPVCHINQTY")),
                    "in_amt": d(cur.get("DSPVCHINAMT")),
                    "out_qty": d(cur.get("DSPVCHOUTQTY")),
                    "out_amt": d(cur.get("DSPVCHNETTOUTAMT")),
                }
            )
            cur = {}
    return rows


def canonical_type(voucher_type: str) -> str:
    vt = sr._normalize(voucher_type)
    if "dis/note" in vt or "discount debit" in vt or "discount d/note" in vt:
        return "discount_debit"
    if "debit note" in vt or "d/note" in vt:
        return "debit"
    if "credit note" in vt or "c/note" in vt:
        return "credit"
    if "journal" in vt or "jrnl" in vt:
        return "journal"
    return vt


def candidate_headers(db, row: dict) -> list[VoucherHeader]:
    # Date + voucher number gives high precision for this item-level export.
    cands = (
        db.query(VoucherHeader)
        .filter(VoucherHeader.company_id == 4)
        .filter(VoucherHeader.voucher_date == row["voucher_date"])
        .filter(VoucherHeader.voucher_number == row["voucher_no"])
        .all()
    )
    if cands:
        return cands
    # Fallback for cases like leading/trailing spaces or prefixed numbers.
    return (
        db.query(VoucherHeader)
        .filter(VoucherHeader.company_id == 4)
        .filter(VoucherHeader.voucher_date == row["voucher_date"])
        .filter(VoucherHeader.voucher_number.ilike(f"%{row['voucher_no']}%"))
        .all()
    )


def match_item_name_for_file(db, rows: list[dict]) -> str | None:
    for row in rows:
        qty = row["in_qty"] if row["in_qty"] > 0 else row["out_qty"]
        amt = row["in_amt"] if row["in_qty"] > 0 else row["out_amt"]
        if qty <= 0:
            continue
        cands = candidate_headers(db, row)
        for h in cands:
            lines = db.query(VoucherInventoryLine).filter(VoucherInventoryLine.voucher_id == h.id).all()
            for ln in lines:
                lq = abs(sr._to_decimal(ln.quantity))
                la = abs(sr._to_decimal(ln.amount))
                if lq == qty and la == abs(amt):
                    return ln.item_name
    return None


def classify_zero_value(voucher_type: str, amount: Decimal, extra: dict | None) -> tuple[bool, str]:
    qty = Decimal("0")
    direction = sr._line_direction_from_extra(extra) or sr._classify_direction(voucher_type, qty, amount)
    include = sr._include_value_only_movement(voucher_type)
    direction = sr._value_only_direction(voucher_type, direction)
    return include, direction


def main():
    parsed = {}
    for fn in FILES:
        rows = parse_rows(BASE / fn)
        parsed[fn] = rows

    db = SessionLocal()
    try:
        for fn in FILES:
            rows = parsed[fn]
            item_name = match_item_name_for_file(db, rows)
            print(f"\n=== {fn} ===")
            print("matched_item", item_name)
            if not item_name:
                print("Could not infer item name from qty+amount rows.")
                continue

            value_only_rows = [r for r in rows if r["in_qty"] == 0 and r["out_qty"] == 0]
            for row in value_only_rows:
                xml_dir = "in" if row["in_amt"] != 0 else "out"
                xml_val = row["in_amt"] if xml_dir == "in" else row["out_amt"]
                headers = candidate_headers(db, row)
                if not headers:
                    print(
                        f"MISS {row['voucher_date']} {row['voucher_type']} {row['voucher_no']} xml_{xml_dir}={xml_val}"
                    )
                    continue

                chosen = headers[0]
                lines = (
                    db.query(VoucherInventoryLine)
                    .filter(VoucherInventoryLine.voucher_id == chosen.id)
                    .filter(VoucherInventoryLine.item_name == item_name)
                    .all()
                )

                app_in = Decimal("0")
                app_out = Decimal("0")
                for ln in lines:
                    amt = sr._to_decimal(ln.amount)
                    qty = sr._to_decimal(ln.quantity)
                    if qty != 0 or amt == 0:
                        continue
                    include, direction = classify_zero_value(chosen.voucher_type or "", amt, ln.extra if isinstance(ln.extra, dict) else None)
                    if not include:
                        continue
                    if direction == "in":
                        app_in += amt
                    else:
                        app_out += amt

                print(
                    f"{row['voucher_date']} xml_type={row['voucher_type']:<12} db_type={chosen.voucher_type:<24} "
                    f"vno={row['voucher_no']:<18} xml_{xml_dir}={xml_val:>10} app_in={app_in:>10} app_out={app_out:>10}"
                )
    finally:
        db.close()


if __name__ == "__main__":
    main()

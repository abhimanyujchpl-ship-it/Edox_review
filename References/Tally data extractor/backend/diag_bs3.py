"""Quick check: note 24 ledgers and all note amounts for BS/PL."""
import os, sys
os.environ.setdefault("DATABASE_URL", "postgresql://tally_admin:TallyExtract%402024@127.0.0.1:5432/tally_extractor")
sys.path.insert(0, ".")

from decimal import Decimal
from collections import defaultdict
from sqlalchemy import create_engine, func as sa_func, case
from sqlalchemy.orm import sessionmaker

from app.models.financial import FinancialPeriod, FinancialLineItem
from app.models.masters import LedgerMaster, GroupMaster
from app.models.voucher import VoucherHeader, VoucherLedgerLine
from app.services.financial_engine import (
    _resolve_mapping, _is_pl_summary_ledger, TALLY_GROUP_MAP, PRIMARY_GROUP_FALLBACK
)

engine = create_engine(os.environ["DATABASE_URL"])
Session = sessionmaker(bind=engine)
db = Session()

period = db.query(FinancialPeriod).first()
company_id = period.company_id
ledgers = db.query(LedgerMaster).filter(LedgerMaster.company_id == company_id).all()
groups = db.query(GroupMaster).filter(GroupMaster.company_id == company_id).all()
group_parents = {g.name: (g.parent or "") for g in groups}

movements = (
    db.query(
        VoucherLedgerLine.ledger_name,
        sa_func.coalesce(sa_func.sum(case((VoucherLedgerLine.is_debit == True, VoucherLedgerLine.amount), else_=Decimal(0))), Decimal(0)).label("total_dr"),
        sa_func.coalesce(sa_func.sum(case((VoucherLedgerLine.is_debit == False, VoucherLedgerLine.amount), else_=Decimal(0))), Decimal(0)).label("total_cr"),
    )
    .join(VoucherHeader, VoucherLedgerLine.voucher_id == VoucherHeader.id)
    .filter(VoucherHeader.company_id == company_id, VoucherHeader.voucher_date >= period.start_date, VoucherHeader.voucher_date <= period.end_date, VoucherHeader.is_cancelled == False)
    .group_by(VoucherLedgerLine.ledger_name)
    .all()
)
movement_map = {}
for lname, dr, cr in movements:
    movement_map[lname] = {"dr": Decimal(str(dr)), "cr": Decimal(str(cr)), "net": Decimal(str(dr)) - Decimal(str(cr))}

# Collect per note_ref amounts
bs_notes = defaultdict(lambda: {"amount": Decimal(0), "ledgers": []})
pl_notes = defaultdict(lambda: {"amount": Decimal(0), "ledgers": []})

for l in ledgers:
    mapping = _resolve_mapping(l, group_parents)
    if not mapping:
        continue
    mv = movement_map.get(l.name, {"dr": Decimal(0), "cr": Decimal(0), "net": Decimal(0)})
    opening = Decimal(str(l.opening_balance or 0))
    net = mv["net"]
    closing = opening + net
    sign = mapping["sign"]
    stmt = mapping["statement"]
    note_ref = mapping["note_ref"]
    
    if stmt == "balance_sheet":
        if _is_pl_summary_ledger(l):
            display = opening * sign
        else:
            display = closing * sign
        bs_notes[note_ref]["amount"] += display
        bs_notes[note_ref]["ledgers"].append({"name": l.name, "parent": l.parent, "opening": opening, "net": net, "closing": closing, "sign": sign, "display": display})
    else:
        display = net * sign
        pl_notes[note_ref]["amount"] += display
        pl_notes[note_ref]["ledgers"].append({"name": l.name, "parent": l.parent, "opening": opening, "net": net, "sign": sign, "display": display})

# Check which line items have which sections
line_items = db.query(FinancialLineItem).filter(FinancialLineItem.period_id == period.id).all()
note_section = {}
for item in line_items:
    if item.note_ref and not item.is_heading and not item.is_total:
        note_section[item.note_ref] = {"section": item.section, "statement": item.statement, "label": item.label}

# Print P&L note 24 details
print("=== P&L NOTE 24 (Sales / Revenue from Operations) ===")
n24 = pl_notes.get("24", {"amount": Decimal(0), "ledgers": []})
print(f"  Total: {n24['amount']}")
for ld in n24["ledgers"]:
    print(f"  {ld['name']:<50s} parent={ld['parent']:<25s} net={ld['net']:>15} sign={ld['sign']} display={ld['display']:>15}")

# Print ALL BS note amounts
print("\n=== ALL BS NOTE AMOUNTS ===")
equity_total = Decimal(0)
liab_total = Decimal(0)
asset_total = Decimal(0)
for nr in sorted(bs_notes, key=lambda x: int(x) if x.isdigit() else 999):
    info = note_section.get(nr, {"section": "???", "statement": "???", "label": "?"})
    amt = bs_notes[nr]["amount"]
    sec = info["section"]
    print(f"  note {nr:>3s} ({sec:>30s} / {info['label']:<45s}): {float(amt):>15.2f}  ({len(bs_notes[nr]['ledgers'])} ledgers)")
    if sec in ("equity", "share_application"):
        equity_total += amt
    elif sec in ("non_current_liabilities", "current_liabilities"):
        liab_total += amt
    elif sec in ("non_current_assets", "current_assets"):
        asset_total += amt
    else:
        print(f"    *** UNKNOWN SECTION: {sec}")

print(f"\n  Equity Total:      {equity_total:>15}")
print(f"  Liabilities Total: {liab_total:>15}")
print(f"  E+L Total:         {equity_total + liab_total:>15}")
print(f"  Assets Total:      {asset_total:>15}")
print(f"  DIFFERENCE (E+L - A): {equity_total + liab_total - asset_total:>15}")

# Print P&L totals
print("\n=== ALL P&L NOTE AMOUNTS ===")
rev_total = Decimal(0)
exp_total = Decimal(0)
for nr in sorted(pl_notes, key=lambda x: int(x) if x.isdigit() else 999):
    info = note_section.get(nr, {"section": "???", "statement": "???", "label": "?"})
    amt = pl_notes[nr]["amount"]
    sec = info["section"]
    print(f"  note {nr:>3s} ({sec:>10s}): {float(amt):>15.2f}  ({len(pl_notes[nr]['ledgers'])} ledgers)")
    if sec == "revenue":
        rev_total += amt
    elif sec in ("expenses", "tax", "exceptional"):
        exp_total += amt

pat = rev_total - exp_total
print(f"\n  Revenue:  {rev_total:>15}")
print(f"  Expenses: {exp_total:>15}")
print(f"  PAT:      {pat:>15}")

# The BS + PAT should balance
print(f"\n=== SHOULD-BALANCE CHECK ===")
print(f"  E+L + PAT = {equity_total + liab_total + pat:>15}")
print(f"  Assets    = {asset_total:>15}")
print(f"  Gap = {equity_total + liab_total + pat - asset_total:>15}")

# Check trial balance
print("\n=== TRIAL BALANCE: Sum of all raw closings ===")
raw_total = Decimal(0)
for l in ledgers:
    mv = movement_map.get(l.name, {"net": Decimal(0)})
    opening = Decimal(str(l.opening_balance or 0))
    raw_total += opening + mv["net"]
print(f"  Sum of all closings: {raw_total}")
print(f"  (Should be 0 in balanced books)")

# If non-zero, find the biggest contributors
if raw_total != 0:
    print(f"\n  Top imbalance contributors:")
    closing_data = []
    for l in ledgers:
        mv = movement_map.get(l.name, {"net": Decimal(0)})
        opening = Decimal(str(l.opening_balance or 0))
        closing = opening + mv["net"]
        if closing != 0:
            closing_data.append((l.name, l.parent, closing))
    closing_data.sort(key=lambda x: abs(x[2]), reverse=True)
    for name, parent, cl in closing_data[:20]:
        mapping = _resolve_mapping(next(l for l in ledgers if l.name == name), group_parents)
        mapped_to = f"note={mapping['note_ref']} stmt={mapping['statement']} sign={mapping['sign']}" if mapping else "UNMAPPED"
        print(f"    {name:<50s} parent={parent:<25s} close={cl:>15}  {mapped_to}")

db.close()

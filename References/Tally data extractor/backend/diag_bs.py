"""Diagnostic: check why BS doesn't balance.
Run from: cd backend && python diag_bs.py
"""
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

# Find the period
periods = db.query(FinancialPeriod).all()
print("=== PERIODS ===")
for p in periods:
    print(f"  id={p.id} name={p.name} company={p.company_id} {p.start_date} - {p.end_date}")

if not periods:
    print("No periods found!")
    sys.exit(1)

period = periods[0]  # Use first period
print(f"\n=== Using period: {period.name} (id={period.id}) ===\n")

company_id = period.company_id
ledgers = db.query(LedgerMaster).filter(LedgerMaster.company_id == company_id).all()
groups = db.query(GroupMaster).filter(GroupMaster.company_id == company_id).all()
group_parents = {g.name: (g.parent or "") for g in groups}

# Voucher movements
movements = (
    db.query(
        VoucherLedgerLine.ledger_name,
        sa_func.coalesce(sa_func.sum(case((VoucherLedgerLine.is_debit == True, VoucherLedgerLine.amount), else_=Decimal(0))), Decimal(0)).label("total_dr"),
        sa_func.coalesce(sa_func.sum(case((VoucherLedgerLine.is_debit == False, VoucherLedgerLine.amount), else_=Decimal(0))), Decimal(0)).label("total_cr"),
    )
    .join(VoucherHeader, VoucherLedgerLine.voucher_id == VoucherHeader.id)
    .filter(
        VoucherHeader.company_id == company_id,
        VoucherHeader.voucher_date >= period.start_date,
        VoucherHeader.voucher_date <= period.end_date,
        VoucherHeader.is_cancelled == False,
    )
    .group_by(VoucherLedgerLine.ledger_name)
    .all()
)
movement_map = {}
for lname, dr, cr in movements:
    movement_map[lname] = {"dr": Decimal(str(dr)), "cr": Decimal(str(cr)), "net": Decimal(str(dr)) - Decimal(str(cr))}

# ── Check 1: Trial balance (all ledgers) ──
print("=== TRIAL BALANCE CHECK ===")
sum_opening = Decimal(0)
sum_closing = Decimal(0)
sum_movement = Decimal(0)
for l in ledgers:
    mv = movement_map.get(l.name, {"dr": Decimal(0), "cr": Decimal(0), "net": Decimal(0)})
    opening = Decimal(str(l.opening_balance or 0))
    sum_opening += opening
    sum_movement += mv["net"]
    sum_closing += opening + mv["net"]
print(f"  Sum of all openings:   {sum_opening:>15}")
print(f"  Sum of all movements:  {sum_movement:>15}")
print(f"  Sum of all closings:   {sum_closing:>15}")

# ── Check 2: Mapped vs unmapped ──
print("\n=== MAPPING ANALYSIS ===")
bs_mapped = []
pl_mapped = []
unmapped_with_balance = []
unmapped_zero = []

for l in ledgers:
    mv = movement_map.get(l.name, {"dr": Decimal(0), "cr": Decimal(0), "net": Decimal(0)})
    opening = Decimal(str(l.opening_balance or 0))
    closing = opening + mv["net"]
    mapping = _resolve_mapping(l, group_parents)
    
    if mapping:
        if mapping["statement"] == "balance_sheet":
            bs_mapped.append((l, mapping, opening, mv["net"], closing))
        else:
            pl_mapped.append((l, mapping, opening, mv["net"], closing))
    else:
        if opening != 0 or mv["net"] != 0:
            unmapped_with_balance.append((l, opening, mv["net"], closing))
        else:
            unmapped_zero.append(l)

print(f"  BS mapped:    {len(bs_mapped)}")
print(f"  P&L mapped:   {len(pl_mapped)}")
print(f"  Unmapped (with balance): {len(unmapped_with_balance)}")
print(f"  Unmapped (zero):  {len(unmapped_zero)}")

if unmapped_with_balance:
    print("\n  UNMAPPED LEDGERS WITH BALANCES:")
    for l, op, mv, cl in unmapped_with_balance:
        print(f"    '{l.name}' parent='{l.parent}' primary='{l.primary_group}' open={op} mvmt={mv} close={cl}")

# ── Check 3: BS amounts by note_ref ──
print("\n=== BS NOTE_REF AMOUNTS (engine logic) ===")
note_agg = defaultdict(lambda: {"amount": Decimal(0), "ledgers": []})
total_bs_display = Decimal(0)

for l, mapping, opening, net_mvmt, closing in bs_mapped:
    sign = mapping["sign"]
    note_ref = mapping["note_ref"]
    
    if _is_pl_summary_ledger(l):
        display = opening * sign
        kind = "PL_SUMMARY(opening_only)"
    else:
        display = closing * sign
        kind = "normal(closing)"
    
    note_agg[note_ref]["amount"] += display
    note_agg[note_ref]["ledgers"].append({
        "name": l.name, "kind": kind, "opening": opening, "net": net_mvmt, "closing": closing, "sign": sign, "display": display
    })
    total_bs_display += display

print(f"\n  Total BS display (all note_refs): {total_bs_display}")

# ── Check 4: P&L amounts ──
print("\n=== P&L NOTE_REF AMOUNTS ===")
total_revenue_display = Decimal(0)
total_expense_display = Decimal(0)
pl_note_agg = defaultdict(lambda: {"amount": Decimal(0), "section": "", "ledgers": []})

# Need to know which note_ref is revenue vs expense — use the line items
line_items = (
    db.query(FinancialLineItem)
    .filter(FinancialLineItem.period_id == period.id, FinancialLineItem.statement == "profit_loss")
    .all()
)
note_to_section = {}
for item in line_items:
    if item.note_ref and not item.is_heading and not item.is_total:
        note_to_section[item.note_ref] = item.section

for l, mapping, opening, net_mvmt, closing in pl_mapped:
    sign = mapping["sign"]
    note_ref = mapping["note_ref"]
    display = net_mvmt * sign
    section = note_to_section.get(note_ref, "unknown")
    
    pl_note_agg[note_ref]["amount"] += display
    pl_note_agg[note_ref]["section"] = section
    pl_note_agg[note_ref]["ledgers"].append({"name": l.name, "display": display, "sign": sign})

for nr in sorted(pl_note_agg, key=lambda x: x):
    a = pl_note_agg[nr]
    sec = a["section"]
    print(f"  note {nr:>3s} ({sec:>10s}): {float(a['amount']):>15.2f}  ({len(a['ledgers'])} ledgers)")
    if sec == "revenue":
        total_revenue_display += a["amount"]
    elif sec in ("expenses", "tax", "exceptional"):
        total_expense_display += a["amount"]

pat = total_revenue_display - total_expense_display
print(f"\n  Total Revenue:  {total_revenue_display:>15}")
print(f"  Total Expenses: {total_expense_display:>15}")
print(f"  PAT (Revenue - Expenses): {pat:>15}")

# ── Check P&L items with non-zero opening ──
print("\n=== P&L LEDGERS WITH NON-ZERO OPENING ===")
pl_opening_sum = Decimal(0)
for l, mapping, opening, net_mvmt, closing in pl_mapped:
    if opening != 0:
        print(f"  '{l.name}' parent='{l.parent}' opening={opening} mvmt={net_mvmt}")
        pl_opening_sum += opening
print(f"  Sum of P&L openings: {pl_opening_sum}")

# ── Check 5: BS section sums ──
print("\n=== BS SECTION SUMS (from line items) ===")
bs_items = (
    db.query(FinancialLineItem)
    .filter(FinancialLineItem.period_id == period.id, FinancialLineItem.statement == "balance_sheet")
    .order_by(FinancialLineItem.display_order)
    .all()
)

section_sums = defaultdict(float)
for item in bs_items:
    if item.is_heading or item.is_total:
        lbl = (item.label or "").upper()
        print(f"  [{item.section:>30s}] {'HEADING' if item.is_heading else 'TOTAL':>7s}  {item.label:<45s}  amount={float(item.current_amount or 0):>15.2f}")
    else:
        amt = float(item.current_amount or 0)
        print(f"  [{item.section:>30s}]         {item.label:<45s}  note={item.note_ref or '-':>3s}  amount={amt:>15.2f}")
        if item.note_ref:
            section_sums[item.section] += amt

print(f"\n  Section sums:")
for sec, total in sorted(section_sums.items()):
    print(f"    {sec:>30s}: {total:>15.2f}")

eq_liab = (section_sums.get("equity", 0) + section_sums.get("share_application", 0) 
           + section_sums.get("non_current_liabilities", 0) + section_sums.get("current_liabilities", 0))
assets = section_sums.get("non_current_assets", 0) + section_sums.get("current_assets", 0)
print(f"\n  Equity + Liabilities = {eq_liab:>15.2f}")
print(f"  Assets               = {assets:>15.2f}")
print(f"  DIFFERENCE           = {eq_liab - assets:>15.2f}")

# ── Check 6: What note_agg says vs what's in note_ref ──
print("\n=== NOTE_REF → AMOUNT (computed from ledgers) ===")
bs_note_refs_from_items = {}
for item in bs_items:
    if item.note_ref and not item.is_heading and not item.is_total:
        bs_note_refs_from_items[item.note_ref] = item.section

for nr in sorted(note_agg, key=lambda x: int(x) if x.isdigit() else 999):
    section = bs_note_refs_from_items.get(nr, "???")
    amt = note_agg[nr]["amount"]
    ldrs = note_agg[nr]["ledgers"]
    print(f"  note {nr:>3s} ({section:>30s}): {float(amt):>15.2f}  ({len(ldrs)} ledgers)")
    for ld in ldrs:
        print(f"         {ld['name']:<40s} {ld['kind']:<25s} open={ld['opening']:>12} net={ld['net']:>12} close={ld['closing']:>12} sign={ld['sign']} display={ld['display']:>12}")

# ── Check 7: Accounting equation ──
print("\n=== ACCOUNTING EQUATION CHECK ===")
# In balanced books: Sum(all closing) = 0
# BS display uses closing*sign, PL display uses movement*sign
# If pl_opening != 0, then BS_display + PL_display ≠ 0
# The gap = sum of P&L opening balances * sign
bs_total = sum(float(v["amount"]) for v in note_agg.values())
pl_total = sum(float(v["amount"]) for v in pl_note_agg.values())
print(f"  Sum BS display:  {bs_total:>15.2f}")
print(f"  Sum P&L display: {pl_total:>15.2f}")
print(f"  Sum BS + P&L:    {bs_total + pl_total:>15.2f}")

# In Tally: all closings sum to 0
# BS items: display = closing * sign → for sign=-1 items (liabilities), display = -closing
# So sum(BS display) = sum(closing * sign for BS items)  
# P&L items: display = movement * sign → movement = closing - opening
# So sum(PL display) = sum((closing - opening) * sign for PL items)
# sum(BS display) + sum(PL display) = sum(closing * sign for ALL) - sum(opening * sign for PL)
# If all closings balance: sum(closing * sign) = ... hmm not necessarily 0 because sign flips credit items
# Actually: for credit items (sign=-1), closing is negative, so closing*sign = positive
# For debit items (sign=1), closing is positive, so closing*sign = positive
# So sum(closing*sign) = sum(abs(closing)) which is not 0!

# Let me reconsider: 
# sum(all raw closings) = 0 in balanced books
# BS raw closing total + PL raw closing total = 0
# BS display = sum(closing * sign) for BS
# This != sum(raw closing) because sign inverts the sign!
# For liability with closing=-50000, sign=-1: display = 50000
# For asset with closing=50000, sign=1: display = 50000
# So liability_display = -liability_raw, asset_display = asset_raw
# Therefore: asset_display = asset_raw = -liability_raw - equity_raw - pl_raw = liability_display + equity_display + pl_raw*(-1)
# Hmm this gets complex. Let me just compute what the imbalance is from raw data.

print("\n=== RAW CLOSING BALANCE CHECK ===")
# BS items: sum of raw closings
bs_raw_total = Decimal(0)
for l, mapping, opening, net_mvmt, closing in bs_mapped:
    if _is_pl_summary_ledger(l):
        bs_raw_total += opening  # We only use opening for PL summary ledgers
    else:
        bs_raw_total += closing
print(f"  Sum of raw BS closings (with PL summary as opening): {bs_raw_total}")

# Full raw closings for BS
bs_full_raw = Decimal(0)
for l, mapping, opening, net_mvmt, closing in bs_mapped:
    bs_full_raw += closing
print(f"  Sum of raw BS closings (full closing):               {bs_full_raw}")

pl_raw_total = Decimal(0)
for l, mapping, opening, net_mvmt, closing in pl_mapped:
    pl_raw_total += net_mvmt
print(f"  Sum of raw P&L movements:                            {pl_raw_total}")

print(f"\n  BS(full closing) + PL(movement) = {bs_full_raw + pl_raw_total}")
print(f"  BS(full closing) + PL(closing)  = {bs_full_raw + sum(o+m for _,_,o,m,_ in pl_mapped)}")

db.close()
print("\n=== DONE ===")

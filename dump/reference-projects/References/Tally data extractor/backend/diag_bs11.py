"""Detailed BS/PL check after compute."""
import sys, os
sys.path.insert(0, os.path.dirname(__file__))
os.environ.setdefault("DATABASE_URL", "postgresql://tally_admin:TallyExtract%402024@127.0.0.1:5432/tally_extractor")

from app.core.database import SessionLocal
from app.services.financial_engine import compute_financials, _resolve_mapping, TALLY_GROUP_MAP, PRIMARY_GROUP_FALLBACK
from sqlalchemy import text
from decimal import Decimal

db = SessionLocal()

# 1. Check what the compute said about unmapped
print("=" * 60)
print("1. RE-COMPUTE AND CHECK RESULT:")
result = compute_financials(db, period_id=1)
print(f"  Mapped: {result['ledgers_mapped']}/{result['ledgers_total']}")
print(f"  Unmapped: {result['unmapped_ledgers']}")

# 2. P&L Summary
print("\n" + "=" * 60)
print("2. P&L SUMMARY:")
rows = db.execute(text("""
    SELECT section, label, current_amount, note_ref
    FROM financial_line_items
    WHERE period_id = 1 AND statement = 'profit_loss'
    ORDER BY display_order
""")).fetchall()
pat = 0
for r in rows:
    amt = float(r[2]) if r[2] else 0
    if amt != 0 or 'total' in r[1].lower() or 'profit' in r[1].lower() or 'loss' in r[1].lower():
        print(f"  {r[1]:<55} {amt:>15,.2f}")
    if 'profit/(loss) for the period' in r[1].lower() or 'profit after tax' in r[1].lower():
        pat = amt

print(f"\n  PAT = {pat:,.2f}")

# 3. BS by note
print("\n" + "=" * 60)
print("3. BS NOTES:")
notes = db.execute(text("""
    SELECT fn.note_number, fn.current_amount, fn.label
    FROM financial_notes fn
    WHERE fn.period_id = 1
    ORDER BY CAST(REGEXP_REPLACE(fn.note_number, '[^0-9]', '0', 'g') AS INTEGER)
""")).fetchall()
for n in notes:
    amt = float(n[1]) if n[1] else 0
    if amt != 0:
        print(f"  Note {n[0]:>3}: {n[2]:<45} = {amt:>15,.2f}")

# 4. Trial balance
print("\n" + "=" * 60)
print("4. TRIAL BALANCE (from LedgerMaster):")
tb = db.execute(text("""
    SELECT 
        SUM(COALESCE(opening_balance, 0)) as sum_open,
        SUM(COALESCE(closing_balance, 0)) as sum_close
    FROM ledger_master WHERE company_id = 1
""")).fetchone()
print(f"  Sum of openings: {float(tb[0]):,.2f}")
print(f"  Sum of closings: {float(tb[1]):,.2f}")

# 5. Check ledgers by their resolved mapping
print("\n" + "=" * 60)
print("5. LEDGER CLOSINGS BY MAPPED STATEMENT/SECTION:")

# Get all ledgers with closing balance
ledgers = db.execute(text("""
    SELECT lm.id, lm.name, lm.parent, lm.primary_group, lm.opening_balance, lm.closing_balance
    FROM ledger_master lm
    WHERE lm.company_id = 1
    ORDER BY lm.name
""")).fetchall()

# Get group hierarchy
groups = db.execute(text("""
    SELECT name, parent FROM groups WHERE company_id = 1
""")).fetchall()
group_map = {g[0]: g[1] for g in groups}

from collections import defaultdict
section_totals = defaultdict(Decimal)
unmapped_total = Decimal(0)
unmapped_list = []

for led in ledgers:
    lid, name, parent, pgroup, opening, closing = led
    closing = closing or Decimal(0)
    
    mapping = _resolve_mapping(name, parent, pgroup or "", group_map)
    if mapping:
        stmt, section, note, sign = mapping
        # For BS: amount = closing * sign
        # For P&L: amount = (closing - opening) * sign? no, amount = movement * sign
        key = f"{stmt}/{section}"
        section_totals[key] += closing
    else:
        if closing != 0:
            unmapped_total += closing
            unmapped_list.append((name, parent, float(closing)))

# Print section totals
for key in sorted(section_totals.keys()):
    print(f"  {key:<50} raw_closing={float(section_totals[key]):>15,.2f}")

if unmapped_list:
    print(f"\n  UNMAPPED with balance (total={float(unmapped_total):,.2f}):")
    for u in unmapped_list:
        print(f"    {u[0]:<40} parent={u[1]:<25} closing={u[2]:,.2f}")

# 6. Check BS computed amounts vs what they should be
print("\n" + "=" * 60)
print("6. BS EQUITY + LIAB CHECK:")
# Get note amounts from compute result
e_l_notes = {}
asset_notes = {}
for note, amt in result['note_amounts'].items():
    # Determine if BS equity/liab or BS asset
    # Notes 1-10 are E+L, 11-23 are assets roughly
    pass

# Direct check: sum all BS items
bs_rows = db.execute(text("""
    SELECT section, label, current_amount, is_total
    FROM financial_line_items
    WHERE period_id = 1 AND statement = 'balance_sheet'
    ORDER BY display_order
""")).fetchall()

e_l_total = 0
asset_total = 0
for r in bs_rows:
    label = r[1]
    amt = float(r[2]) if r[2] else 0
    is_total = r[3]
    
    if 'total equity and liabilities' in label.lower():
        e_l_total = amt
    elif 'total assets' in label.lower():
        asset_total = amt

print(f"  E+L = {e_l_total:,.2f}")
print(f"  Assets = {asset_total:,.2f}")
print(f"  Diff = {e_l_total - asset_total:,.2f}")

# Accounting identity: 
# E+L should = PAT + Openings(E+L) + Net credit movements(E+L accounts)
# Assets should = Openings(Assets) + Net debit movements(Asset accounts)

db.close()

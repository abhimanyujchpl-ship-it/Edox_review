"""Deep BS analysis for HELIX PRIVATE LIMITED"""
import sys, os
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "backend"))

from decimal import Decimal
from sqlalchemy import func as sa_func, case, text
from app.core.database import SessionLocal
from app.models.company import Company
from app.models.masters import LedgerMaster, GroupMaster
from app.models.voucher import VoucherHeader, VoucherLedgerLine
from app.services.financial_engine import TALLY_GROUP_MAP, PRIMARY_GROUP_FALLBACK, _resolve_mapping

db = SessionLocal()

# 1. Find the company
companies = db.query(Company).all()
helix = None
for c in companies:
    print(f"  ID={c.id} tally_name='{c.tally_company_name}' display='{c.display_name}'")
    if "HELIX" in (c.tally_company_name or "").upper() or "HELIX" in (c.display_name or "").upper():
        helix = c

if not helix:
    print("\n*** HELIX company not found! ***")
    db.close()
    exit()

CID = helix.id
print(f"\n=== HELIX Company ID: {CID} ===")
print(f"  sync_from_date: {helix.sync_from_date}")

# 2. Counts
ledger_count = db.query(LedgerMaster).filter(LedgerMaster.company_id == CID).count()
group_count = db.query(GroupMaster).filter(GroupMaster.company_id == CID).count()
voucher_count = db.query(VoucherHeader).filter(VoucherHeader.company_id == CID).count()
ledger_line_count = db.query(VoucherLedgerLine).join(VoucherHeader).filter(VoucherHeader.company_id == CID).count()
print(f"\n  Ledgers: {ledger_count}")
print(f"  Groups: {group_count}")
print(f"  Voucher Headers: {voucher_count}")
print(f"  Voucher Ledger Lines: {ledger_line_count}")

# 3. List all groups with their parents
print(f"\n=== GROUPS ===")
groups = db.query(GroupMaster).filter(GroupMaster.company_id == CID).order_by(GroupMaster.name).all()
group_map = {}
for g in groups:
    group_map[g.name] = g
    mapped = TALLY_GROUP_MAP.get(g.name)
    fallback = PRIMARY_GROUP_FALLBACK.get(g.name)
    status = "MAPPED" if mapped else ("FALLBACK" if fallback else "UNMAPPED")
    print(f"  {g.name:45s} parent={str(g.parent or 'None'):30s} primary={str(getattr(g, 'primary_group', 'N/A') or 'N/A'):20s} [{status}]")

# 4. Ledger opening balances — sum by parent group
print(f"\n=== OPENING BALANCES BY GROUP ===")
ledgers = db.query(LedgerMaster).filter(LedgerMaster.company_id == CID).all()
group_ob = {}  # group -> sum of opening balances
unmapped_ledgers = []
for l in ledgers:
    ob = Decimal(str(l.opening_balance or 0))
    parent = l.parent or "Unknown"
    if parent not in group_ob:
        group_ob[parent] = Decimal(0)
    group_ob[parent] += ob
    
    # Check mapping
    mapping = _resolve_mapping(l, {g.name: g for g in groups})
    if not mapping and ob != 0:
        unmapped_ledgers.append((l.name, parent, ob))

total_ob = Decimal(0)
for grp in sorted(group_ob.keys()):
    ob = group_ob[grp]
    if ob != 0:
        total_ob += ob
        mapped = TALLY_GROUP_MAP.get(grp)
        sign_info = f"sign={mapped['sign']}" if mapped else "NO MAP"
        print(f"  {grp:45s} OB={ob:>15,.2f}  [{sign_info}]")
print(f"  {'TOTAL':45s} OB={total_ob:>15,.2f}")

# 5. Unmapped ledgers with non-zero OB
if unmapped_ledgers:
    print(f"\n=== UNMAPPED LEDGERS WITH NON-ZERO OB ({len(unmapped_ledgers)}) ===")
    for name, parent, ob in sorted(unmapped_ledgers, key=lambda x: abs(x[2]), reverse=True)[:20]:
        print(f"  {name:45s} parent={parent:30s} OB={ob:>15,.2f}")

# 6. Voucher movements — sum debits and credits by group
print(f"\n=== PERIOD MOVEMENTS BY GROUP ===")
movements = db.query(
    VoucherLedgerLine.ledger_name,
    sa_func.sum(case((VoucherLedgerLine.is_debit == True, VoucherLedgerLine.amount), else_=Decimal(0))).label("total_dr"),
    sa_func.sum(case((VoucherLedgerLine.is_debit == False, VoucherLedgerLine.amount), else_=Decimal(0))).label("total_cr"),
).join(VoucherHeader).filter(
    VoucherHeader.company_id == CID,
    VoucherHeader.is_cancelled == False,
).group_by(VoucherLedgerLine.ledger_name).all()

# Build ledger name -> parent lookup
ledger_parent = {l.name: l.parent for l in ledgers}
group_movements = {}
for m in movements:
    parent = ledger_parent.get(m.ledger_name, "Unknown")
    if parent not in group_movements:
        group_movements[parent] = {"dr": Decimal(0), "cr": Decimal(0)}
    group_movements[parent]["dr"] += m.total_dr or Decimal(0)
    group_movements[parent]["cr"] += m.total_cr or Decimal(0)

total_dr = Decimal(0)
total_cr = Decimal(0)
for grp in sorted(group_movements.keys()):
    mv = group_movements[grp]
    net = mv["dr"] - mv["cr"]
    total_dr += mv["dr"]
    total_cr += mv["cr"]
    if mv["dr"] != 0 or mv["cr"] != 0:
        print(f"  {grp:45s} DR={mv['dr']:>12,.2f}  CR={mv['cr']:>12,.2f}  Net={net:>12,.2f}")
print(f"  {'TOTAL':45s} DR={total_dr:>12,.2f}  CR={total_cr:>12,.2f}  Net={total_dr-total_cr:>12,.2f}")

# 7. Check: do debits == credits?  (They MUST for double-entry)
print(f"\n=== DOUBLE-ENTRY CHECK ===")
print(f"  Total Debits:  {total_dr:>15,.2f}")
print(f"  Total Credits: {total_cr:>15,.2f}")
print(f"  Difference:    {total_dr - total_cr:>15,.2f}")
if total_dr != total_cr:
    print("  *** WARNING: Debits != Credits! This will cause BS imbalance! ***")

# 8. Trial Balance: Opening + Movements = Closing, by parent group
print(f"\n=== TRIAL BALANCE BY GROUP (Top 30 by absolute closing) ===")
trial = {}
for l in ledgers:
    parent = l.parent or "Unknown"
    ob = Decimal(str(l.opening_balance or 0))
    if parent not in trial:
        trial[parent] = {"ob": Decimal(0), "dr": Decimal(0), "cr": Decimal(0)}
    trial[parent]["ob"] += ob

for m in movements:
    parent = ledger_parent.get(m.ledger_name, "Unknown")
    if parent not in trial:
        trial[parent] = {"ob": Decimal(0), "dr": Decimal(0), "cr": Decimal(0)}
    trial[parent]["dr"] += m.total_dr or Decimal(0)
    trial[parent]["cr"] += m.total_cr or Decimal(0)

sorted_trial = sorted(trial.items(), key=lambda x: abs(x[1]["ob"] + x[1]["dr"] - x[1]["cr"]), reverse=True)
total_closing = Decimal(0)
for grp, tb in sorted_trial[:30]:
    closing = tb["ob"] + tb["dr"] - tb["cr"]
    total_closing += closing
    mapped = TALLY_GROUP_MAP.get(grp)
    sign = mapped['sign'] if mapped else '?'
    stmt = mapped['statement'][:2] if mapped else '??'
    display = closing * (mapped['sign'] if mapped else 1)
    print(f"  {grp:40s} OB={tb['ob']:>12,.2f} DR={tb['dr']:>12,.2f} CR={tb['cr']:>12,.2f} Cls={closing:>12,.2f} sign={sign} [{stmt}] disp={display:>12,.2f}")

print(f"\n  TOTAL CLOSING: {total_closing:>15,.2f} (should be ~0 for balanced books)")

# 9. Check for ledgers in voucher lines that don't exist in masters
print(f"\n=== ORPHAN LEDGER LINES (in vouchers but not in masters) ===")
voucher_ledger_names = set(m.ledger_name for m in movements)
master_ledger_names = set(l.name for l in ledgers)
orphans = voucher_ledger_names - master_ledger_names
if orphans:
    for o in sorted(orphans)[:20]:
        # Find total amounts
        for m in movements:
            if m.ledger_name == o:
                print(f"  {o:45s} DR={m.total_dr:>12,.2f} CR={m.total_cr:>12,.2f}")
                break
    print(f"  Total orphan ledgers: {len(orphans)}")
else:
    print("  None — all voucher ledger names match master ledgers")

db.close()

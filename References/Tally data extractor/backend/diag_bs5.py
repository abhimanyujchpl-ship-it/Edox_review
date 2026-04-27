"""Check orphan name mismatches and voucher structure."""
import os, sys
os.environ.setdefault("DATABASE_URL", "postgresql://tally_admin:TallyExtract%402024@127.0.0.1:5432/tally_extractor")
sys.path.insert(0, ".")

from decimal import Decimal
from sqlalchemy import create_engine, func as sa_func, case
from sqlalchemy.orm import sessionmaker
from app.models.masters import LedgerMaster
from app.models.voucher import VoucherHeader, VoucherLedgerLine
from app.models.financial import FinancialPeriod

engine = create_engine(os.environ["DATABASE_URL"])
Session = sessionmaker(bind=engine)
db = Session()

period = db.query(FinancialPeriod).first()
company_id = period.company_id

ledgers = db.query(LedgerMaster).filter(LedgerMaster.company_id == company_id).all()
ledger_names = {l.name for l in ledgers}

# 1. Check if orphan names have & counterparts in LedgerMaster
orphan_names = ['Furniture  Fixtures', 'Islam Salary', 'Mahadev Plastic  Stationery', 
                'Printing  Stationery', 'Shyamalal Radhakrishna  Co']
print("=== ORPHAN NAME MATCHING ===")
for orphan in orphan_names:
    # Try replacing double space with ' & '
    with_amp = orphan.replace('  ', ' & ')
    found_amp = with_amp in ledger_names
    # Also check partial matches
    partial = [n for n in ledger_names if orphan.replace('  ', '').lower() in n.replace(' ', '').replace('&', '').lower()]
    print(f"  '{orphan}'")
    print(f"    -> '{with_amp}' in LedgerMaster? {found_amp}")
    if partial:
        print(f"    -> Partial matches: {partial}")

# 2. Check some sample vouchers to understand the data format
print("\n=== SAMPLE VOUCHER STRUCTURE ===")
sample_vouchers = (
    db.query(VoucherHeader)
    .filter(VoucherHeader.company_id == company_id,
            VoucherHeader.voucher_date >= period.start_date,
            VoucherHeader.voucher_date <= period.end_date,
            VoucherHeader.is_cancelled == False)
    .limit(5)
    .all()
)

for vh in sample_vouchers:
    lines = db.query(VoucherLedgerLine).filter(VoucherLedgerLine.voucher_id == vh.id).all()
    total_dr = sum(float(l.amount) for l in lines if l.is_debit)
    total_cr = sum(float(l.amount) for l in lines if not l.is_debit)
    print(f"\n  Voucher #{vh.id} type={vh.voucher_type} date={vh.voucher_date} DR={total_dr:.2f} CR={total_cr:.2f} bal={total_dr-total_cr:.2f}")
    for l in lines:
        print(f"    {'DR' if l.is_debit else 'CR'} {float(l.amount):>12.2f}  {l.ledger_name}")

# 3. Check: how many vouchers DON'T balance?
print("\n=== VOUCHER BALANCE CHECK ===")
all_vouchers = (
    db.query(VoucherHeader.id, VoucherHeader.voucher_type)
    .filter(VoucherHeader.company_id == company_id,
            VoucherHeader.voucher_date >= period.start_date,
            VoucherHeader.voucher_date <= period.end_date,
            VoucherHeader.is_cancelled == False)
    .all()
)

unbalanced = []
for vid, vtype in all_vouchers:
    lines = db.query(VoucherLedgerLine).filter(VoucherLedgerLine.voucher_id == vid).all()
    dr = sum(float(l.amount) for l in lines if l.is_debit)
    cr = sum(float(l.amount) for l in lines if not l.is_debit)
    if abs(dr - cr) > 0.01:
        unbalanced.append((vid, vtype, dr, cr, dr-cr, len(lines)))

print(f"  Total vouchers: {len(all_vouchers)}")
print(f"  Unbalanced vouchers: {len(unbalanced)}")
if unbalanced:
    total_imbalance = sum(u[4] for u in unbalanced)
    print(f"  Total imbalance: {total_imbalance:.2f}")
    
    # Group by voucher type
    from collections import Counter
    type_counts = Counter(u[1] for u in unbalanced)
    print(f"\n  Unbalanced by type:")
    for vtype, count in type_counts.most_common():
        type_imbalance = sum(u[4] for u in unbalanced if u[1] == vtype)
        print(f"    {vtype}: {count} vouchers, imbalance={type_imbalance:.2f}")
    
    # Show first 5 unbalanced
    print(f"\n  First 5 unbalanced vouchers:")
    for vid, vtype, dr, cr, diff, nlines in unbalanced[:5]:
        print(f"    #{vid} type={vtype} DR={dr:.2f} CR={cr:.2f} DIFF={diff:.2f} lines={nlines}")
        lines = db.query(VoucherLedgerLine).filter(VoucherLedgerLine.voucher_id == vid).all()
        for l in lines:
            print(f"      {'DR' if l.is_debit else 'CR'} {float(l.amount):>12.2f}  {l.ledger_name}")

# 4. Check how VoucherLedgerLine stores amounts — are there negative amounts?
print("\n=== NEGATIVE AMOUNTS CHECK ===")
neg_count = (
    db.query(sa_func.count(VoucherLedgerLine.id))
    .join(VoucherHeader, VoucherLedgerLine.voucher_id == VoucherHeader.id)
    .filter(VoucherHeader.company_id == company_id, VoucherLedgerLine.amount < 0)
    .scalar()
)
total_count = (
    db.query(sa_func.count(VoucherLedgerLine.id))
    .join(VoucherHeader, VoucherLedgerLine.voucher_id == VoucherHeader.id)
    .filter(VoucherHeader.company_id == company_id)
    .scalar()
)
print(f"  Total lines: {total_count}, Negative amounts: {neg_count}")

db.close()

"""Check data integrity: orphan voucher lines, voucher balance, period comparison."""
import os, sys
os.environ.setdefault("DATABASE_URL", "postgresql://tally_admin:TallyExtract%402024@127.0.0.1:5432/tally_extractor")
sys.path.insert(0, ".")

from decimal import Decimal
from sqlalchemy import create_engine, func as sa_func, case, text
from sqlalchemy.orm import sessionmaker
from app.models.financial import FinancialPeriod
from app.models.masters import LedgerMaster
from app.models.voucher import VoucherHeader, VoucherLedgerLine

engine = create_engine(os.environ["DATABASE_URL"])
Session = sessionmaker(bind=engine)
db = Session()

periods = db.query(FinancialPeriod).all()
for p in periods:
    print(f"Period {p.id}: {p.name} company={p.company_id} ({p.start_date} to {p.end_date})")

for period in periods:
    print(f"\n{'='*80}")
    print(f"CHECKING PERIOD: {period.name} (id={period.id}, company={period.company_id})")
    print(f"{'='*80}")
    
    company_id = period.company_id
    
    ledgers = db.query(LedgerMaster).filter(LedgerMaster.company_id == company_id).all()
    ledger_names = {l.name for l in ledgers}
    
    # All voucher ledger names in period
    voucher_ledger_names = (
        db.query(VoucherLedgerLine.ledger_name)
        .join(VoucherHeader, VoucherLedgerLine.voucher_id == VoucherHeader.id)
        .filter(
            VoucherHeader.company_id == company_id,
            VoucherHeader.voucher_date >= period.start_date,
            VoucherHeader.voucher_date <= period.end_date,
            VoucherHeader.is_cancelled == False,
        )
        .distinct()
        .all()
    )
    vl_names = {r[0] for r in voucher_ledger_names}
    
    orphan_names = vl_names - ledger_names
    missing_names = ledger_names - vl_names  # ledgers with no voucher activity
    
    print(f"  LedgerMaster count:        {len(ledger_names)}")
    print(f"  Voucher ledger names:      {len(vl_names)}")
    print(f"  Orphan (in vouchers but not in masters): {len(orphan_names)}")
    if orphan_names:
        for n in sorted(orphan_names):
            # Get the movement for this orphan
            mv = (
                db.query(
                    sa_func.sum(case((VoucherLedgerLine.is_debit == True, VoucherLedgerLine.amount), else_=Decimal(0))).label("dr"),
                    sa_func.sum(case((VoucherLedgerLine.is_debit == False, VoucherLedgerLine.amount), else_=Decimal(0))).label("cr"),
                )
                .join(VoucherHeader, VoucherLedgerLine.voucher_id == VoucherHeader.id)
                .filter(
                    VoucherHeader.company_id == company_id,
                    VoucherLedgerLine.ledger_name == n,
                    VoucherHeader.voucher_date >= period.start_date,
                    VoucherHeader.voucher_date <= period.end_date,
                    VoucherHeader.is_cancelled == False,
                )
                .first()
            )
            dr = float(mv[0] or 0)
            cr = float(mv[1] or 0)
            print(f"    '{n}' DR={dr:>12.2f} CR={cr:>12.2f} NET={dr-cr:>12.2f}")
    
    # Check voucher totals
    totals = (
        db.query(
            sa_func.sum(case((VoucherLedgerLine.is_debit == True, VoucherLedgerLine.amount), else_=Decimal(0))).label("total_dr"),
            sa_func.sum(case((VoucherLedgerLine.is_debit == False, VoucherLedgerLine.amount), else_=Decimal(0))).label("total_cr"),
        )
        .join(VoucherHeader, VoucherLedgerLine.voucher_id == VoucherHeader.id)
        .filter(
            VoucherHeader.company_id == company_id,
            VoucherHeader.voucher_date >= period.start_date,
            VoucherHeader.voucher_date <= period.end_date,
            VoucherHeader.is_cancelled == False,
        )
        .first()
    )
    total_dr = float(totals[0] or 0)
    total_cr = float(totals[1] or 0)
    print(f"\n  Voucher totals: DR={total_dr:>15.2f}  CR={total_cr:>15.2f}  DIFF={total_dr-total_cr:>15.2f}")
    
    # Count vouchers
    v_count = (
        db.query(sa_func.count(VoucherHeader.id))
        .filter(
            VoucherHeader.company_id == company_id,
            VoucherHeader.voucher_date >= period.start_date,
            VoucherHeader.voucher_date <= period.end_date,
            VoucherHeader.is_cancelled == False,
        )
        .scalar()
    )
    print(f"  Voucher count: {v_count}")
    
    # Check if any sales-related ledger names exist
    print(f"\n  Sales-related ledgers in LedgerMaster:")
    for l in sorted(ledgers, key=lambda x: x.name):
        if 'sale' in l.name.lower() or 'revenue' in l.name.lower() or 'income' in l.name.lower():
            mv = (
                db.query(
                    sa_func.sum(case((VoucherLedgerLine.is_debit == True, VoucherLedgerLine.amount), else_=Decimal(0))).label("dr"),
                    sa_func.sum(case((VoucherLedgerLine.is_debit == False, VoucherLedgerLine.amount), else_=Decimal(0))).label("cr"),
                )
                .join(VoucherHeader, VoucherLedgerLine.voucher_id == VoucherHeader.id)
                .filter(
                    VoucherHeader.company_id == company_id,
                    VoucherLedgerLine.ledger_name == l.name,
                    VoucherHeader.voucher_date >= period.start_date,
                    VoucherHeader.voucher_date <= period.end_date,
                    VoucherHeader.is_cancelled == False,
                )
                .first()
            )
            dr = float(mv[0] or 0) if mv and mv[0] else 0
            cr = float(mv[1] or 0) if mv and mv[1] else 0
            print(f"    '{l.name}' parent='{l.parent}' DR={dr:>12.2f} CR={cr:>12.2f}")

db.close()

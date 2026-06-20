"""Re-sync just vouchers for HELIX (company_id=5)"""
import sys, os
sys.path.insert(0, os.path.dirname(__file__))
from datetime import datetime, timezone
from app.core.database import SessionLocal
from app.models.company import Company
from app.models.sync import SyncRun
from app.models.voucher import VoucherHeader, VoucherLedgerLine

db = SessionLocal()
try:
    company = db.query(Company).filter(Company.id == 5).first()
    print(f"Company: {company.display_name}")
    
    run = SyncRun(
        company_id=5,
        sync_type="manual",
        module="vouchers",
        status="queued",
        triggered_by="resync_vouchers_script",
    )
    db.add(run)
    db.commit()
    db.refresh(run)
    print(f"SyncRun #{run.id} created (vouchers only)")

    from app.services.sync_engine import execute_sync
    execute_sync(run.id)

    db.refresh(run)
    print(f"\nSync finished: status={run.status}")
    print(f"  Records processed: {run.records_processed}")
    print(f"  Records failed:    {run.records_failed}")
    if run.error_summary:
        print(f"  Errors: {run.error_summary}")

    n_v = db.query(VoucherHeader).filter(VoucherHeader.company_id == 5).count()
    n_l = db.query(VoucherLedgerLine).join(VoucherHeader).filter(VoucherHeader.company_id == 5).count()
    print(f"\nVouchers: {n_v}, Ledger lines: {n_l}")
finally:
    db.close()

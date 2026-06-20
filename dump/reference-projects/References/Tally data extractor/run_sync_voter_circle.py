"""Run actual sync for Voter Circle India Pvt Ltd (company ID=4)
Bypasses uvicorn to avoid --reload cleanup issues.
"""
import sys, os, logging
sys.path.insert(0, os.path.dirname(__file__) + "/backend")

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(levelname)s %(message)s")

from datetime import datetime, timezone
from app.core.database import SessionLocal
from app.models.sync import SyncRun
from app.services.sync_engine import execute_sync

COMPANY_ID = 4

db = SessionLocal()
try:
    # Create a new SyncRun
    run = SyncRun(
        company_id=COMPANY_ID,
        sync_type="manual",
        module="all",
        status="queued",
        date_from="2025-04-01",
        date_to="2025-08-31",
        triggered_by="manual_test",
    )
    db.add(run)
    db.commit()
    db.refresh(run)
    run_id = run.id
    print(f"Created SyncRun #{run_id} for company {COMPANY_ID}")
    print(f"Date range: 2025-04-01 to 2025-08-31")
    print("=" * 60)
finally:
    db.close()

# Execute sync (blocking)
import time
t0 = time.time()
print("Starting sync...")
execute_sync(run_id)
elapsed = time.time() - t0
print(f"\nSync completed in {elapsed:.1f}s")

# Check results
db = SessionLocal()
try:
    run = db.query(SyncRun).filter(SyncRun.id == run_id).first()
    print(f"\n{'=' * 60}")
    print(f"SyncRun #{run.id} Result:")
    print(f"  Status: {run.status}")
    print(f"  Processed: {run.records_processed}")
    print(f"  Failed: {run.records_failed}")
    print(f"  Error: {run.error_summary or 'None'}")
    
    # Check voucher count in DB
    from app.models.voucher import VoucherHeader
    vcount = db.query(VoucherHeader).filter(VoucherHeader.company_id == COMPANY_ID).count()
    print(f"\n  Vouchers in DB for company {COMPANY_ID}: {vcount}")
    
    # Show first few
    vouchers = db.query(VoucherHeader).filter(
        VoucherHeader.company_id == COMPANY_ID
    ).order_by(VoucherHeader.voucher_date).limit(10).all()
    print(f"\n  First 10 vouchers:")
    for v in vouchers:
        print(f"    {v.voucher_date} | {v.voucher_type:15s} | {v.voucher_number:10s} | {v.party_name or 'N/A':30s} | {v.amount or 0}")
finally:
    db.close()

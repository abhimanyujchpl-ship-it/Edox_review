"""
Direct sync test — Bypasses uvicorn, runs sync_engine.execute_sync() directly.
This avoids any issues with uvicorn --reload killing the background task.

Usage: python test_sync_final.py
"""
import sys
import os
import time
import logging

# Setup logging to see all sync activity
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    stream=sys.stdout,
)

# Import app modules
from app.core.database import SessionLocal
from app.models.sync import SyncRun
from app.models.company import Company
from app.models.voucher import VoucherHeader
from app.services.sync_engine import execute_sync
from datetime import datetime, timezone
from sqlalchemy import func as sqlfunc

db = SessionLocal()

# Get company
company = db.query(Company).filter(Company.id == 3).first()
if not company:
    print("ERROR: Company ID 3 not found!")
    sys.exit(1)

print(f"Company: {company.tally_company_name}")
print(f"Tally: {company.tally_host}:{company.tally_port}")
print(f"Sync from: {company.sync_from_date}")

# Count existing vouchers
existing_count = db.query(sqlfunc.count(VoucherHeader.id)).filter(
    VoucherHeader.company_id == 3
).scalar() or 0
print(f"Existing vouchers in DB: {existing_count}")

# Create sync run
run = SyncRun(
    company_id=3,
    sync_type="incremental",
    module="vouchers",  # Only vouchers — masters already synced
    status="queued",
    triggered_by="test_script",
    date_from=company.sync_from_date or "2025-04-01",
    date_to="2025-04-30",  # Just April 2025 for testing
)
db.add(run)
db.commit()
db.refresh(run)
print(f"\nCreated SyncRun #{run.id}")
print(f"Date range: {run.date_from} to {run.date_to}")

# Run sync
print("\n" + "="*60)
print("Starting sync...")
print("="*60 + "\n")

t0 = time.time()
try:
    execute_sync(run.id)
except Exception as e:
    print(f"\nSYNC EXCEPTION: {e}")
    import traceback
    traceback.print_exc()
elapsed = time.time() - t0

# Check result
db2 = SessionLocal()
run2 = db2.query(SyncRun).filter(SyncRun.id == run.id).first()
new_count = db2.query(sqlfunc.count(VoucherHeader.id)).filter(
    VoucherHeader.company_id == 3
).scalar() or 0

print("\n" + "="*60)
print("SYNC RESULT")
print("="*60)
print(f"Status: {run2.status}")
print(f"Duration: {elapsed:.1f}s")
print(f"Records processed: {run2.records_processed}")
print(f"Records failed: {run2.records_failed}")
print(f"Error: {run2.error_summary or 'None'}")
print(f"Vouchers in DB before: {existing_count}")
print(f"Vouchers in DB after: {new_count}")
print(f"New vouchers added: {new_count - existing_count}")
print("="*60)

db.close()
db2.close()

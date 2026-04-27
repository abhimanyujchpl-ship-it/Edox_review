"""Direct sync trigger bypassing the API auth — for testing."""
from app.core.database import SessionLocal
from app.models.sync import SyncRun
from app.models.company import Company
from app.services.sync_engine import execute_sync
from datetime import datetime, timezone
import time

db = SessionLocal()

# Create a sync run for company 3 (Allozen Pharma)
company = db.query(Company).filter(Company.id == 3).first()
if not company:
    print("Company 3 not found!")
    exit(1)

print(f"Company: {company.tally_company_name}")
print(f"Sync from: {company.sync_from_date}")
print(f"Tally: {company.tally_host}:{company.tally_port}")

run = SyncRun(
    company_id=3,
    sync_type="incremental",
    module="vouchers",
    status="queued",
    triggered_by="test_script",
    date_from=company.sync_from_date,
    date_to=datetime.now().strftime("%Y-%m-%d"),
)
db.add(run)
db.commit()
print(f"\nCreated SyncRun #{run.id}")

# Execute synchronously (not in background)
t0 = time.time()
print("Starting sync...")
execute_sync(run.id)
elapsed = time.time() - t0

# Check result
db.refresh(run)
print(f"\n{'='*60}")
print(f"SyncRun #{run.id}")
print(f"  Status: {run.status}")
print(f"  Processed: {run.records_processed}")
print(f"  Failed: {run.records_failed}")
print(f"  Total chunks: {run.total_records}")
print(f"  Time: {elapsed:.1f}s")
if run.error_summary:
    print(f"  Errors: {run.error_summary[:500]}")
print(f"{'='*60}")

db.close()

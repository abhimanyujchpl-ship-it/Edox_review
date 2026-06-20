"""Diagnose voucher sync failures for Allozen Pharma."""
import sys, os
sys.path.insert(0, os.path.dirname(__file__))
from dotenv import load_dotenv
load_dotenv()

from app.core.database import SessionLocal
from app.models.sync import SyncRun
from app.models.company import Company
from app.models.raw_xml import RawXmlStore
from sqlalchemy.orm import Session

db: Session = SessionLocal()

# Find companies
companies = db.query(Company).all()
print("=== Companies ===")
for c in companies:
    print(f"  ID={c.id} | Name={c.tally_company_name} | Host={c.tally_host}:{c.tally_port} | sync_from_date={getattr(c,'sync_from_date',None)}")

# Find Allozen or recent companies
allozen = next((c for c in companies if 'allozen' in (c.tally_company_name or '').lower() or 'allozen' in (getattr(c,'display_name','') or '').lower()), None)
if allozen:
    print(f"\n=== Allozen Company ID: {allozen.id} ===")
    
    # Get sync runs
    runs = db.query(SyncRun).filter(SyncRun.company_id == allozen.id).order_by(SyncRun.id.desc()).limit(10).all()
    print(f"\n=== Last {len(runs)} sync runs ===")
    for r in runs:
        print(f"  Run #{r.id} | module={r.module} | status={r.status} | processed={r.records_processed} | failed={r.records_failed}")
        if r.error_summary:
            print(f"    ERROR: {r.error_summary[:500]}")
        if r.date_from or r.date_to:
            print(f"    Date range: {r.date_from} → {r.date_to}")

    # Check raw XML for vouchers
    latest_voucher_run = next((r for r in runs if r.module in ('vouchers', 'all')), None)
    if latest_voucher_run:
        raw = db.query(RawXmlStore).filter(
            RawXmlStore.sync_run_id == latest_voucher_run.id,
            RawXmlStore.request_type == 'vouchers'
        ).first()
        if raw:
            print(f"\n=== Raw XML for run #{latest_voucher_run.id} ===")
            print(f"  status={raw.status}")
            if raw.error_message:
                print(f"  error={raw.error_message}")
            xml_snippet = (raw.response_xml or '')[:2000]
            print(f"  XML snippet (first 2000 chars):\n{xml_snippet}")
        else:
            print(f"\n  No raw XML stored for run #{latest_voucher_run.id}")
else:
    print("\nAllozen company NOT FOUND. Showing all recent sync runs:")
    runs = db.query(SyncRun).order_by(SyncRun.id.desc()).limit(20).all()
    for r in runs:
        c = next((co for co in companies if co.id == r.company_id), None)
        print(f"  Run #{r.id} | company={c.tally_company_name if c else r.company_id} | module={r.module} | status={r.status} | failed={r.records_failed}")
        if r.error_summary:
            print(f"    ERROR: {r.error_summary[:300]}")

db.close()

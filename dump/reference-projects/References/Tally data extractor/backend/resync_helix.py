"""
Re-sync HELIX PRIVATE LIMITED (company_id=5) after XML ampersand fix.
Clears all existing masters + vouchers then runs a fresh sync.
"""
import sys, os
sys.path.insert(0, os.path.dirname(__file__))

from app.core.database import SessionLocal
from app.models.company import Company
from app.models.masters import (
    LedgerMaster, StockItemMaster, GroupMaster,
    VoucherTypeMaster, GodownMaster, CostCentreMaster, UnitMaster,
)
from app.models.voucher import VoucherHeader, VoucherLedgerLine, VoucherInventoryLine, VoucherTaxLine
from app.models.raw_xml import RawXmlStore
from app.models.sync import SyncRun
from datetime import datetime, timezone

COMPANY_ID = 5

db = SessionLocal()
try:
    company = db.query(Company).filter(Company.id == COMPANY_ID).first()
    if not company:
        print(f"Company {COMPANY_ID} not found"); sys.exit(1)
    print(f"Company: {company.display_name} (ID={company.id})")
    print(f"Tally company name: {company.tally_company_name}")

    # ── 1. Delete voucher child rows first (FK constraints) ──
    vh_ids = [r[0] for r in db.query(VoucherHeader.id).filter(VoucherHeader.company_id == COMPANY_ID).all()]
    if vh_ids:
        # Delete in batches to avoid huge IN clauses
        batch = 500
        for i in range(0, len(vh_ids), batch):
            chunk = vh_ids[i:i+batch]
            db.query(VoucherTaxLine).filter(VoucherTaxLine.voucher_id.in_(chunk)).delete(synchronize_session=False)
            db.query(VoucherInventoryLine).filter(VoucherInventoryLine.voucher_id.in_(chunk)).delete(synchronize_session=False)
            db.query(VoucherLedgerLine).filter(VoucherLedgerLine.voucher_id.in_(chunk)).delete(synchronize_session=False)
        n_vh = db.query(VoucherHeader).filter(VoucherHeader.company_id == COMPANY_ID).delete(synchronize_session=False)
        print(f"Deleted {len(vh_ids)} voucher headers + child rows")
    else:
        print("No vouchers to delete")

    # ── 2. Delete masters ──
    for Model, label in [
        (LedgerMaster, "ledgers"),
        (GroupMaster, "groups"),
        (StockItemMaster, "stock items"),
        (VoucherTypeMaster, "voucher types"),
        (GodownMaster, "godowns"),
        (CostCentreMaster, "cost centres"),
        (UnitMaster, "units"),
    ]:
        n = db.query(Model).filter(Model.company_id == COMPANY_ID).delete(synchronize_session=False)
        print(f"  Deleted {n} {label}")

    db.commit()
    print("\n✓ Old data cleared. Starting fresh sync...\n")

    # ── 3. Create a new SyncRun and execute ──
    run = SyncRun(
        company_id=COMPANY_ID,
        sync_type="manual",
        module="all",
        status="queued",
        triggered_by="resync_script",
    )
    db.add(run)
    db.commit()
    db.refresh(run)
    print(f"SyncRun #{run.id} created")

    from app.services.sync_engine import execute_sync
    execute_sync(run.id)

    db.refresh(run)
    print(f"\nSync finished: status={run.status}")
    print(f"  Records processed: {run.records_processed}")
    print(f"  Records failed:    {run.records_failed}")
    if run.error_summary:
        print(f"  Errors: {run.error_summary}")

    # ── 4. Quick verification ──
    n_ledgers = db.query(LedgerMaster).filter(LedgerMaster.company_id == COMPANY_ID).count()
    n_groups  = db.query(GroupMaster).filter(GroupMaster.company_id == COMPANY_ID).count()
    n_vouchers = db.query(VoucherHeader).filter(VoucherHeader.company_id == COMPANY_ID).count()
    n_lines   = db.query(VoucherLedgerLine).join(VoucherHeader).filter(VoucherHeader.company_id == COMPANY_ID).count()

    print(f"\nPost-sync counts:")
    print(f"  Ledgers:       {n_ledgers}")
    print(f"  Groups:        {n_groups}")
    print(f"  Vouchers:      {n_vouchers}")
    print(f"  Ledger lines:  {n_lines}")

    # Check for double-space names (symptoms of old & bug)
    bad_groups = db.query(GroupMaster.name).filter(
        GroupMaster.company_id == COMPANY_ID,
        GroupMaster.name.like("%  %")
    ).all()
    bad_ledgers = db.query(LedgerMaster.name).filter(
        LedgerMaster.company_id == COMPANY_ID,
        LedgerMaster.name.like("%  %")
    ).all()
    if bad_groups or bad_ledgers:
        print(f"\n⚠ Still found double-space names!")
        for (n,) in bad_groups: print(f"  GROUP: {n}")
        for (n,) in bad_ledgers[:10]: print(f"  LEDGER: {n}")
    else:
        print(f"\n✓ No double-space names found — ampersand fix working!")

finally:
    db.close()

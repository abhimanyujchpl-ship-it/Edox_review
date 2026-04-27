import sys, os
sys.path.insert(0, os.path.dirname(__file__))
from app.core.database import SessionLocal
from app.models.sync import SyncRun
from app.models.masters import LedgerMaster, GroupMaster
from app.models.voucher import VoucherHeader

db = SessionLocal()
CID = 5
run = db.query(SyncRun).filter(SyncRun.company_id == CID).order_by(SyncRun.id.desc()).first()
print(f"Run #{run.id} status={run.status} processed={run.records_processed} failed={run.records_failed}")
if run.error_summary:
    print(f"Error: {run.error_summary}")
n_l = db.query(LedgerMaster).filter(LedgerMaster.company_id == CID).count()
n_g = db.query(GroupMaster).filter(GroupMaster.company_id == CID).count()
n_v = db.query(VoucherHeader).filter(VoucherHeader.company_id == CID).count()
print(f"Counts: {n_l} ledgers, {n_g} groups, {n_v} vouchers")

# Check double-space names
from sqlalchemy import text
bad = db.execute(text("SELECT 'GROUP' as t, name FROM group_master WHERE company_id = :c AND name LIKE '%  %' UNION ALL SELECT 'LEDGER', name FROM ledger_master WHERE company_id = :c AND name LIKE '%  %' LIMIT 10"), {"c": CID}).fetchall()
if bad:
    print(f"WARNING: {len(bad)} double-space names:")
    for t, n in bad:
        print(f"  {t}: {n}")
else:
    print("OK: No double-space names")

amp_g = db.execute(text("SELECT count(*) FROM group_master WHERE company_id = :c AND name LIKE '%&%'"), {"c": CID}).scalar()
amp_l = db.execute(text("SELECT count(*) FROM ledger_master WHERE company_id = :c AND name LIKE '%&%'"), {"c": CID}).scalar()
print(f"Groups with &: {amp_g}, Ledgers with &: {amp_l}")
db.close()

"""Debug Islam Salary name matching."""
import sys, os
sys.path.insert(0, os.path.dirname(__file__))
os.environ.setdefault("DATABASE_URL", "postgresql://tally_admin:TallyExtract%402024@127.0.0.1:5432/tally_extractor")
from app.core.database import SessionLocal
from sqlalchemy import text
db = SessionLocal()

# Check exact name in voucher_ledger_lines
vll_names = db.execute(text("""
    SELECT DISTINCT vll.ledger_name, LENGTH(vll.ledger_name), ENCODE(vll.ledger_name::bytea, 'hex')
    FROM voucher_ledger_lines vll
    JOIN voucher_header vh ON vll.voucher_id = vh.id
    WHERE vh.company_id = 1 AND vll.ledger_name ILIKE :n
"""), {"n": "%islam%salary%"}).fetchall()
print("In voucher_ledger_lines:")
for r in vll_names:
    print(f"  name='{r[0]}' len={r[1]} hex={r[2]}")

# Check exact name in ledger_master
lm_names = db.execute(text("""
    SELECT name, LENGTH(name), ENCODE(name::bytea, 'hex')
    FROM ledger_master WHERE company_id = 1 AND LOWER(name) LIKE :n
"""), {"n": "%islam%salary%"}).fetchall()
print("\nIn ledger_master:")
for r in lm_names:
    print(f"  name='{r[0]}' len={r[1]} hex={r[2]}")

# Direct comparison
if vll_names and lm_names:
    print(f"\nExact match: {vll_names[0][0] == lm_names[0][0]}")
    print(f"VLL hex: {vll_names[0][2]}")
    print(f"LM  hex: {lm_names[0][2]}")

# Also check: the movement_map in compute
print("\n\nChecking movement map matching:")
mvs = db.execute(text("""
    SELECT vll.ledger_name,
           SUM(CASE WHEN vll.is_debit THEN vll.amount ELSE -vll.amount END) as net
    FROM voucher_ledger_lines vll
    JOIN voucher_header vh ON vll.voucher_id = vh.id
    WHERE vh.company_id = 1 AND vll.ledger_name ILIKE :n
    GROUP BY vll.ledger_name
"""), {"n": "%islam%salary%"}).fetchall()
for r in mvs:
    print(f"  Voucher movement: '{r[0]}' net={float(r[1]):,.2f}")

# Check if Islam Salary in LedgerMaster is actually mapped
from app.services.financial_engine import _resolve_mapping, TALLY_GROUP_MAP
from app.models.ledger import LedgerMaster
from app.models.group import GroupMaster

groups = db.query(GroupMaster).filter(GroupMaster.company_id == 1).all()
group_parents = {g.name: (g.parent or "") for g in groups}

ledger = db.query(LedgerMaster).filter(LedgerMaster.company_id == 1, LedgerMaster.name.ilike("%islam%salary%")).first()
if ledger:
    print(f"\n  LedgerMaster: name='{ledger.name}' parent='{ledger.parent}' primary_group='{ledger.primary_group}'")
    mapping = _resolve_mapping(ledger, group_parents)
    print(f"  Mapping: {mapping}")

db.close()

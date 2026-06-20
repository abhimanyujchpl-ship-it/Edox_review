"""Check voucher ledger names vs master names for & issue"""
import sys, os
sys.path.insert(0, os.path.dirname(__file__))
from sqlalchemy import text
from app.core.database import SessionLocal

db = SessionLocal()
CID = 5

# Voucher lines with double-space
bad = db.execute(text(
    "SELECT DISTINCT vll.ledger_name FROM voucher_ledger_lines vll "
    "JOIN voucher_header vh ON vll.voucher_id = vh.id "
    "WHERE vh.company_id = :cid AND vll.ledger_name LIKE '%  %' "
    "ORDER BY vll.ledger_name LIMIT 15"
), {"cid": CID}).fetchall()
print(f"Voucher ledger lines with double-space: {len(bad)}+")
for (n,) in bad:
    print(f"  VOUCHER: [{n}]")

# Masters with &
amp = db.execute(text(
    "SELECT name FROM ledger_master "
    "WHERE company_id = :cid AND name LIKE '%&%' "
    "ORDER BY name LIMIT 15"
), {"cid": CID}).fetchall()
print(f"\nMaster ledgers with &: {len(amp)}+")
for (n,) in amp:
    print(f"  MASTER:  [{n}]")

# Check: do any GROUP names still have double-space?
bad_g = db.execute(text(
    "SELECT name, parent FROM group_master "
    "WHERE company_id = :cid AND (name LIKE '%  %' OR parent LIKE '%  %') "
    "ORDER BY name"
), {"cid": CID}).fetchall()
print(f"\nGroups with double-space in name or parent: {len(bad_g)}")
for n, p in bad_g:
    print(f"  [{n}] parent=[{p}]")

db.close()

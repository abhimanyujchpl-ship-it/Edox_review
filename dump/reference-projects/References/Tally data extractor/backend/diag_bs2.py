"""Diagnostic 2: check group hierarchy and why ancestor walking fails."""
import os, sys
os.environ.setdefault("DATABASE_URL", "postgresql://tally_admin:TallyExtract%402024@127.0.0.1:5432/tally_extractor")
sys.path.insert(0, ".")

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from app.models.financial import FinancialPeriod
from app.models.masters import LedgerMaster, GroupMaster
from app.services.financial_engine import TALLY_GROUP_MAP, PRIMARY_GROUP_FALLBACK

engine = create_engine(os.environ["DATABASE_URL"])
Session = sessionmaker(bind=engine)
db = Session()

period = db.query(FinancialPeriod).first()
company_id = period.company_id

groups = db.query(GroupMaster).filter(GroupMaster.company_id == company_id).all()
group_parents = {g.name: (g.parent or "") for g in groups}

print("=== ALL GROUPS AND THEIR PARENTS ===")
for g in sorted(groups, key=lambda x: x.name):
    in_map = "YES" if g.name in TALLY_GROUP_MAP else "no"
    in_fb = "YES" if g.name in PRIMARY_GROUP_FALLBACK else "no"
    print(f"  '{g.name}' -> parent='{g.parent}' primary='{g.primary_group}' is_rev={g.is_revenue}  map={in_map} fb={in_fb}")

# Now trace the unmapped groups
unmapped_parent_groups = set()
ledgers = db.query(LedgerMaster).filter(LedgerMaster.company_id == company_id).all()
for l in ledgers:
    parent = l.parent or ""
    if parent in TALLY_GROUP_MAP:
        continue
    # Walk up
    found = False
    ancestor = group_parents.get(parent)
    chain = [parent]
    for _ in range(5):
        if not ancestor:
            break
        chain.append(ancestor)
        if ancestor in TALLY_GROUP_MAP:
            found = True
            break
        ancestor = group_parents.get(ancestor)
    if not found:
        pg = l.primary_group or ""
        if pg in TALLY_GROUP_MAP or pg in PRIMARY_GROUP_FALLBACK:
            found = True
        if not found and (l.opening_balance or 0) != 0 or any(True for _ in []):
            unmapped_parent_groups.add(parent)

print(f"\n=== UNMAPPED PARENT GROUPS (on ledgers with balances/movements) ===")
for pg in sorted(unmapped_parent_groups):
    chain = [pg]
    curr = pg
    for _ in range(10):
        p = group_parents.get(curr)
        if not p:
            break
        chain.append(p)
        curr = p
    print(f"  '{pg}' -> chain: {' -> '.join(chain)}")

# Also check: what does the primary_group look like in the DB?
print(f"\n=== SAMPLE LEDGER primary_group VALUES ===")
pg_vals = set()
for l in ledgers:
    pg_vals.add(repr(l.primary_group))
print(f"  Distinct primary_group values: {pg_vals}")

# Check group primary_group values too
print(f"\n=== SAMPLE GROUP primary_group VALUES ===")
gpg_vals = set()
for g in groups:
    gpg_vals.add(repr(g.primary_group))
print(f"  Distinct group.primary_group values: {gpg_vals}")

db.close()

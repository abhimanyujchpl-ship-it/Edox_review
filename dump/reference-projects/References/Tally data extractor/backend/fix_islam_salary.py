import sys, os
sys.path.insert(0, os.path.dirname(__file__))
os.environ.setdefault("DATABASE_URL", "postgresql://tally_admin:TallyExtract%402024@127.0.0.1:5432/tally_extractor")
from app.core.database import SessionLocal
from sqlalchemy import text
db = SessionLocal()

# Find salary ledgers
rows = db.execute(text("SELECT name, parent FROM ledger_master WHERE company_id = 1 AND LOWER(name) LIKE :p"), {"p": "%salary%"}).fetchall()
print("Salary ledgers:")
for r in rows:
    print(f"  {r[0]:<45} parent={r[1]}")

# Create Islam Salary ledger
from app.models.ledger import LedgerMaster
existing = db.execute(text("SELECT id FROM ledger_master WHERE name = 'Islam Salary' AND company_id = 1")).fetchone()
if existing:
    print("\nIslam Salary already exists!")
else:
    # Use the same parent as other salary accounts
    parent = rows[0][1] if rows else "Salary Account"
    print(f"\nCreating Islam Salary with parent={parent}")
    db.execute(text("""
        INSERT INTO ledger_master (company_id, name, parent, opening_balance, closing_balance, primary_group)
        VALUES (1, 'Islam Salary', :parent, 0, 0, 'None')
    """), {"parent": parent})
    db.commit()
    print("Created!")

db.close()

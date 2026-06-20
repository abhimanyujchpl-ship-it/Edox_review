"""Fix trailing spaces in ledger_master names."""
import os, sys
sys.path.insert(0, os.path.dirname(__file__))
from dotenv import load_dotenv
load_dotenv()

from app.core.database import SessionLocal
from sqlalchemy import text

db = SessionLocal()
r = db.execute(text("UPDATE ledger_master SET name = TRIM(name) WHERE name != TRIM(name) AND company_id = 1"))
print(f"Fixed {r.rowcount} ledger names with trailing/leading spaces")
db.commit()
db.close()

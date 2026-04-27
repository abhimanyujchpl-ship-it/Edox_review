"""Test notes monthly output."""
import sys; sys.path.insert(0, '.')
from dotenv import load_dotenv; load_dotenv()
from app.core.database import SessionLocal
from app.services.financial_engine import compute_monthly

db = SessionLocal()
result = compute_monthly(db, period_id=1)
db.close()

print('months:', result['months'][:3])
print('notes count:', len(result['notes']))
for n in result['notes'][:5]:
    nr = n['note_ref']
    title = n['title']
    is_bs = n['is_bs']
    ledger_count = len(n['rows']) - 1
    print(f"  Note {nr}: {title} | is_bs={is_bs} | {ledger_count} ledgers")
    if n['rows']:
        sample = n['rows'][0]['monthly'][:3]
        print(f"    first row monthly[:3]: {sample}")

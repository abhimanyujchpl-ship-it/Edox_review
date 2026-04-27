"""Directly call compute_financials and verify BS balance."""
import sys, os
sys.path.insert(0, os.path.dirname(__file__))
os.environ.setdefault("DATABASE_URL", "postgresql://tally_admin:TallyExtract%402024@127.0.0.1:5432/tally_extractor")

from app.core.database import SessionLocal
from app.services.financial_engine import compute_financials
from sqlalchemy import text

db = SessionLocal()

print("Computing financials for period 1...")
result = compute_financials(db, period_id=1)
print(f"Result: {result}")

# Now check BS balance
print("\n" + "=" * 60)
print("Checking Balance Sheet balance...")

rows = db.execute(text("""
    SELECT section, note_ref, label, current_amount
    FROM financial_line_items
    WHERE period_id = 1 AND statement = 'balance_sheet'
    ORDER BY display_order
""")).fetchall()

equity_liabilities = 0
assets = 0
current_section = None

for r in rows:
    section, note, label, amount = r
    amt = float(amount) if amount else 0
    
    if section != current_section:
        current_section = section
        print(f"\n--- {section} ---")
    
    if amt != 0 or 'total' in label.lower():
        print(f"  {label:<50} Note {note or '-':>4}  {amt:>15,.2f}")
    
    # Identify totals
    label_lower = label.lower()
    if 'total equity and liabilities' in label_lower:
        equity_liabilities = amt
    elif 'total assets' in label_lower:
        assets = amt

print(f"\n{'=' * 60}")
print(f"TOTAL EQUITY AND LIABILITIES: {equity_liabilities:>15,.2f}")
print(f"TOTAL ASSETS:                 {assets:>15,.2f}")
print(f"DIFFERENCE:                   {equity_liabilities - assets:>15,.2f}")

if abs(equity_liabilities - assets) < 0.01:
    print("\n*** BALANCE SHEET BALANCES! ***")
else:
    print(f"\n*** IMBALANCE OF {equity_liabilities - assets:,.2f} ***")

db.close()

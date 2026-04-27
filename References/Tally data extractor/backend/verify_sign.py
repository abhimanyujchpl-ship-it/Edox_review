"""Verify the OB sign negation is correct using HELIX's existing data"""
import sys, os
sys.path.insert(0, os.path.dirname(__file__))
from decimal import Decimal
from sqlalchemy import text
from app.core.database import SessionLocal

db = SessionLocal()
CID = 5

# Sample ledgers with known types
samples = db.execute(text("""
    SELECT lm.name, lm.parent, lm.opening_balance, lm.closing_balance, lm.primary_group
    FROM ledger_master lm
    WHERE lm.company_id = :cid
    AND lm.name IN (
        'Cash-in-Hand', 'Capital Account', 'Reserves & Surplus',
        'Sundry Debtors', 'Sundry Creditors', 'Bank Accounts',
        'Fixed Assets', 'Sales Accounts', 'Purchase Accounts',
        'Stock-in-Hand'
    )
    ORDER BY lm.name
"""), {"cid": CID}).fetchall()

print("=== Tally Opening Balance Convention Check ===")
print("Tally stores: credit-positive (liabilities/equity/income = positive)")
print("              debit-positive would mean (assets/expenses = positive)")
print()
print(f"{'Ledger':25s} {'Parent':25s} {'Tally OB':>15s} {'Type':>12s} {'Expected sign':>15s}")

for name, parent, ob, close, pg in samples:
    ob_val = float(ob or 0)
    # Determine expected type
    asset_groups = {"Cash-in-Hand", "Sundry Debtors", "Bank Accounts", "Fixed Assets", "Stock-in-Hand"}
    if name in asset_groups:
        typ = "ASSET"
        expected = "positive" if ob_val < 0 else "neg/zero"
    elif name in {"Capital Account", "Reserves & Surplus", "Sundry Creditors"}:
        typ = "LIABILITY"
        expected = "positive" if ob_val > 0 else "neg/zero"
    elif name == "Sales Accounts":
        typ = "INCOME"
        expected = "positive" if ob_val > 0 else "neg/zero"
    else:
        typ = "EXPENSE"
        expected = "positive" if ob_val < 0 else "neg/zero"
    
    print(f"  {name:25s} {(parent or ''):25s} {ob_val:>15,.2f} {typ:>12s} {expected:>15s}")

print()
print("If Tally OB is credit-positive:")
print("  - Assets should have NEGATIVE OB (debit balance stored as negative)")
print("  - Liabilities/Equity should have POSITIVE OB (credit balance)")
print()
print("Our fix: opening = -Decimal(OB)")
print("  - Asset OB: -(-100) = +100 (positive = correct for debit convention)")
print("  - Liability OB: -(+200) = -200 (negative = correct for debit convention)")
print("  - Then sign=1 for assets: display = +100 * 1 = +100 (correct)")
print("  - Then sign=-1 for liabs: display = -200 * (-1) = +200 (correct)")

db.close()

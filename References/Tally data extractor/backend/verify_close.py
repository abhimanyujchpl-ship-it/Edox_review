"""Verify OB sign fix using Tally's own closing_balance as ground truth"""
import sys, os
sys.path.insert(0, os.path.dirname(__file__))
from decimal import Decimal
from sqlalchemy import text
from app.core.database import SessionLocal

db = SessionLocal()
CID = 5

# Get ledgers that have both OB and movements to test formula
# Tally closing_balance is ground truth
results = db.execute(text("""
    SELECT lm.name, lm.parent, lm.opening_balance, lm.closing_balance,
           COALESCE(m.total_dr, 0) as total_dr, COALESCE(m.total_cr, 0) as total_cr
    FROM ledger_master lm
    LEFT JOIN (
        SELECT vll.ledger_name, 
               SUM(CASE WHEN vll.is_debit THEN vll.amount ELSE 0 END) as total_dr,
               SUM(CASE WHEN NOT vll.is_debit THEN vll.amount ELSE 0 END) as total_cr
        FROM voucher_ledger_lines vll
        JOIN voucher_header vh ON vll.voucher_id = vh.id
        WHERE vh.company_id = :cid AND vh.is_cancelled = false
        GROUP BY vll.ledger_name
    ) m ON m.ledger_name = lm.name
    WHERE lm.company_id = :cid
    AND (lm.opening_balance != 0 OR COALESCE(m.total_dr, 0) != 0)
    AND lm.closing_balance IS NOT NULL AND lm.closing_balance != 0
    ORDER BY ABS(lm.opening_balance) DESC
    LIMIT 20
"""), {"cid": CID}).fetchall()

print("Verifying closing = OB + (CR - DR) [Tally convention: credit-positive]")
print("vs       closing = -OB + (DR - CR) [our debit-positive convention, then apply sign]")
print()
print(f"{'Ledger':35s} {'OB':>12s} {'DR':>12s} {'CR':>12s} {'Tally Close':>12s} {'OB+(CR-DR)':>12s} {'Match?':>7s}")

matches = 0
for name, parent, ob, tally_close, dr, cr in results:
    ob_val = Decimal(str(ob or 0))
    dr_val = Decimal(str(dr or 0))
    cr_val = Decimal(str(cr or 0))
    tally_c = Decimal(str(tally_close or 0))
    
    # Tally convention: closing = OB + (CR - DR)
    # Because Tally stores credit-positive, credits increase the balance, debits decrease
    our_close = ob_val + (cr_val - dr_val)
    
    match = "YES" if abs(our_close - tally_c) < Decimal("1") else "NO"
    if match == "YES":
        matches += 1
    print(f"  {name[:35]:35s} {float(ob_val):>12,.2f} {float(dr_val):>12,.2f} {float(cr_val):>12,.2f} {float(tally_c):>12,.2f} {float(our_close):>12,.2f} {match:>7s}")

print(f"\n{matches}/{len(results)} match with formula: closing = OB + (CR - DR)")

# Now test the debit-positive convention
print(f"\n--- Testing: closing_debit = -OB + (DR - CR) ---")
for name, parent, ob, tally_close, dr, cr in results[:5]:
    ob_val = Decimal(str(ob or 0))
    dr_val = Decimal(str(dr or 0))
    cr_val = Decimal(str(cr or 0))
    tally_c = Decimal(str(tally_close or 0))
    
    closing_debit = -ob_val + (dr_val - cr_val)
    # Should equal -tally_close (since tally is credit-positive)
    expected_debit = -tally_c
    match = "YES" if abs(closing_debit - expected_debit) < Decimal("1") else "NO"
    print(f"  {name[:35]:35s} debit_close={float(closing_debit):>14,.2f} expected={float(expected_debit):>14,.2f} {match:>7s}")

db.close()

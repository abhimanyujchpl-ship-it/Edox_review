"""Post-resync verification for HELIX (company_id=5)"""
import sys, os
sys.path.insert(0, os.path.dirname(__file__))
from decimal import Decimal
from sqlalchemy import text
from app.core.database import SessionLocal

db = SessionLocal()
CID = 5

# 1. Orphan ledger lines (in vouchers but not masters)
print("=== ORPHAN LEDGER LINES ===")
orphans = db.execute(text("""
    SELECT vll.ledger_name, 
           SUM(CASE WHEN vll.is_debit THEN vll.amount ELSE 0 END) as dr,
           SUM(CASE WHEN NOT vll.is_debit THEN vll.amount ELSE 0 END) as cr
    FROM voucher_ledger_lines vll
    JOIN voucher_header vh ON vll.voucher_id = vh.id
    WHERE vh.company_id = :cid
      AND vll.ledger_name NOT IN (SELECT name FROM ledger_master WHERE company_id = :cid)
    GROUP BY vll.ledger_name
    ORDER BY vll.ledger_name
"""), {"cid": CID}).fetchall()
total_orphan_dr = Decimal(0)
total_orphan_cr = Decimal(0)
for name, dr, cr in orphans:
    total_orphan_dr += dr or 0
    total_orphan_cr += cr or 0
    print(f"  {name:60s} DR={dr or 0:>15,.2f} CR={cr or 0:>15,.2f}")
print(f"  Total orphans: {len(orphans)} (DR={total_orphan_dr:,.2f} CR={total_orphan_cr:,.2f})")

# 2. Double-entry check
print("\n=== DOUBLE-ENTRY CHECK ===")
de = db.execute(text("""
    SELECT SUM(CASE WHEN vll.is_debit THEN vll.amount ELSE 0 END) as total_dr,
           SUM(CASE WHEN NOT vll.is_debit THEN vll.amount ELSE 0 END) as total_cr
    FROM voucher_ledger_lines vll
    JOIN voucher_header vh ON vll.voucher_id = vh.id
    WHERE vh.company_id = :cid AND vh.is_cancelled = false
"""), {"cid": CID}).fetchone()
total_dr, total_cr = de[0] or 0, de[1] or 0
print(f"  Total DR: {total_dr:>20,.2f}")
print(f"  Total CR: {total_cr:>20,.2f}")
print(f"  Diff:     {total_dr - total_cr:>20,.2f} (should be 0)")

# 3. Trial balance check (OB)
print("\n=== OPENING BALANCE CHECK ===")
ob = db.execute(text("""
    SELECT SUM(opening_balance) FROM ledger_master WHERE company_id = :cid
"""), {"cid": CID}).scalar()
print(f"  Sum of all opening balances: {ob:>20,.2f} (should be ~0)")

# 4. Groups mapped to TALLY_GROUP_MAP
print("\n=== GROUP MAPPING CHECK ===")
groups = db.execute(text("SELECT name, parent FROM group_master WHERE company_id = :cid ORDER BY name"), {"cid": CID}).fetchall()
# Check critical groups
critical = ["Reserves & Surplus", "Duties & Taxes", "Loans & Advances (Asset)", 
            "Current Assets", "Current Liabilities", "Fixed Assets", "Capital Account"]
for c in critical:
    found = any(g[0] == c for g in groups)
    print(f"  {c:35s} {'FOUND' if found else 'MISSING'}")

# 5. Sample closing balance vs Tally closing_balance
print("\n=== SAMPLE CLOSING BALANCE COMPARISON ===")
print("(Tally stores closing_balance column; we compute closing = -OB + (DR-CR))")
samples = db.execute(text("""
    SELECT lm.name, lm.opening_balance, lm.closing_balance,
           COALESCE(SUM(CASE WHEN vll.is_debit THEN vll.amount ELSE 0 END), 0) as dr,
           COALESCE(SUM(CASE WHEN NOT vll.is_debit THEN vll.amount ELSE 0 END), 0) as cr
    FROM ledger_master lm
    LEFT JOIN voucher_ledger_lines vll ON vll.ledger_name = lm.name
    LEFT JOIN voucher_header vh ON vll.voucher_id = vh.id AND vh.company_id = :cid AND vh.is_cancelled = false
    WHERE lm.company_id = :cid
      AND lm.name IN ('Cash-in-Hand', 'Capital Account', 'Reserves & Surplus',
                       'Stock-in-Hand', 'Sundry Debtors', 'Sundry Creditors')
    GROUP BY lm.name, lm.opening_balance, lm.closing_balance
"""), {"cid": CID}).fetchall()
print(f"  {'Ledger':30s} {'Tally OB':>15s} {'Tally Close':>15s} {'Our Close':>15s} {'Match?':>8s}")
for name, ob, tally_close, dr, cr in samples:
    ob_val = Decimal(str(ob or 0))
    # Our formula: closing_tally_convention = ob + (cr - dr) = ob - (dr - cr)
    # But we negate OB in the engine; the raw tally closing = ob + (cr - dr)
    our_close_tally = ob_val + (Decimal(str(cr)) - Decimal(str(dr)))
    tally_c = Decimal(str(tally_close or 0))
    match = "YES" if abs(our_close_tally - tally_c) < 1 else "NO"
    print(f"  {name:30s} {ob_val:>15,.2f} {tally_c:>15,.2f} {our_close_tally:>15,.2f} {match:>8s}")

db.close()

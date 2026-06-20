"""Detailed BS/PL check after compute."""
import sys, os
sys.path.insert(0, os.path.dirname(__file__))
os.environ.setdefault("DATABASE_URL", "postgresql://tally_admin:TallyExtract%402024@127.0.0.1:5432/tally_extractor")

from app.core.database import SessionLocal
from sqlalchemy import text

db = SessionLocal()

# 1. Check unmapped ledgers
print("=" * 60)
print("1. UNMAPPED LEDGERS WITH BALANCE:")
rows = db.execute(text("""
    SELECT lm.name, lm.parent, lm.opening_balance, lm.closing_balance
    FROM ledger_master lm
    WHERE lm.company_id = 1
    AND NOT EXISTS (
        SELECT 1 FROM financial_mapping fm WHERE fm.ledger_id = lm.id
    )
    AND (lm.opening_balance != 0 OR lm.closing_balance != 0)
""")).fetchall()
for r in rows:
    print(f"  {r[0]:<40} parent={r[1]:<25} open={r[2]} close={r[3]}")

# Also check ALL unmapped regardless of balance
print("\n  All unmapped ledgers:")
rows2 = db.execute(text("""
    SELECT lm.name, lm.parent
    FROM ledger_master lm
    WHERE lm.company_id = 1
    AND NOT EXISTS (
        SELECT 1 FROM financial_mapping fm WHERE fm.ledger_id = lm.id
    )
""")).fetchall()
for r in rows2:
    print(f"  {r[0]:<40} parent={r[1]}")

# 2. P&L Summary
print("\n" + "=" * 60)
print("2. P&L SUMMARY:")
rows = db.execute(text("""
    SELECT section, label, current_amount, note_ref
    FROM financial_line_items
    WHERE period_id = 1 AND statement = 'profit_loss'
    ORDER BY display_order
""")).fetchall()
for r in rows:
    amt = float(r[2]) if r[2] else 0
    if amt != 0 or 'total' in r[1].lower() or 'profit' in r[1].lower():
        print(f"  {r[1]:<55} Note {r[3] or '-':>4}  {amt:>15,.2f}")

# 3. BS by section with note details
print("\n" + "=" * 60)
print("3. BS SECTION TOTALS + NOTE DETAILS:")
notes = db.execute(text("""
    SELECT fn.note_number, fn.current_amount, fn.label
    FROM financial_notes fn
    WHERE fn.period_id = 1
    ORDER BY CAST(fn.note_number AS INTEGER)
""")).fetchall()
for n in notes:
    amt = float(n[1]) if n[1] else 0
    if amt != 0:
        print(f"  Note {n[0]:>3}: {n[2]:<40} = {amt:>15,.2f}")

# 4. Check trial balance after voucher fix
print("\n" + "=" * 60)
print("4. TRIAL BALANCE CHECK:")
tb = db.execute(text("""
    SELECT 
        SUM(COALESCE(opening_balance, 0)) as sum_open,
        SUM(COALESCE(closing_balance, 0)) as sum_close
    FROM ledger_master WHERE company_id = 1
""")).fetchone()
print(f"  Sum of openings: {float(tb[0]):,.2f}")
print(f"  Sum of closings: {float(tb[1]):,.2f}")

# 5. Check total movements from vouchers
print("\n  Voucher movements vs Ledger movements:")
vmov = db.execute(text("""
    SELECT 
        SUM(CASE WHEN vll.is_debit THEN vll.amount ELSE 0 END) as total_dr,
        SUM(CASE WHEN NOT vll.is_debit THEN vll.amount ELSE 0 END) as total_cr
    FROM voucher_ledger_lines vll
    JOIN voucher_header vh ON vll.voucher_id = vh.id
    WHERE vh.company_id = 1
""")).fetchone()
print(f"  Total DR: {float(vmov[0]):,.2f}")
print(f"  Total CR: {float(vmov[1]):,.2f}")
print(f"  Difference: {float(vmov[0]) - float(vmov[1]):,.2f}")

# 6. Accounting equation check
print("\n" + "=" * 60)
print("5. ACCOUNTING EQUATION CHECK (from LedgerMaster closings):")
# Assets (sign=1) + Expenses (sign=1) = Liabilities (sign=-1) + Equity (sign=-1) + Income (sign=-1)
from app.models.financial import FinancialMapping
from app.models.ledger import LedgerMaster
bs_mapped = db.execute(text("""
    SELECT fm.statement, fm.section, fm.sign,
           SUM(COALESCE(lm.closing_balance, 0)) as total_closing
    FROM financial_mapping fm
    JOIN ledger_master lm ON fm.ledger_id = lm.id
    WHERE lm.company_id = 1
    GROUP BY fm.statement, fm.section, fm.sign
    ORDER BY fm.statement, fm.section
""")).fetchall()

for r in bs_mapped:
    print(f"  {r[0]:<15} {r[1]:<30} sign={r[2]:>2}  closing={float(r[3]):>15,.2f}")

db.close()

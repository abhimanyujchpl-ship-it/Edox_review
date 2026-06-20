"""Check Islam Salary orphan and opening balance sums."""
import sys, os
sys.path.insert(0, os.path.dirname(__file__))
os.environ.setdefault("DATABASE_URL", "postgresql://tally_admin:TallyExtract%402024@127.0.0.1:5432/tally_extractor")

from app.core.database import SessionLocal
from sqlalchemy import text

db = SessionLocal()

# 1. Check Islam Salary in voucher lines
print("1. ISLAM SALARY IN VOUCHER LINES:")
rows = db.execute(text("""
    SELECT vll.ledger_name, vll.amount, vll.is_debit, vh.voucher_number, vh.voucher_type, vh.voucher_date
    FROM voucher_ledger_lines vll
    JOIN voucher_header vh ON vll.voucher_id = vh.id
    WHERE vll.ledger_name = 'Islam Salary' AND vh.company_id = 1
""")).fetchall()
total = 0
for r in rows:
    side = "DR" if r[2] else "CR"
    amt = float(r[1])
    net = amt if r[2] else -amt
    total += net
    print(f"  {side} {amt:>12,.2f}  voucher={r[3]} type={r[4]} date={r[5]}")
print(f"  Net movement: {total:,.2f}")

# 2. Check ALL orphan voucher ledger names (names in voucher_ledger_lines but NOT in ledger_master)
print("\n2. ALL ORPHAN VOUCHER LEDGER NAMES:")
orphans = db.execute(text("""
    SELECT vll.ledger_name, 
           SUM(CASE WHEN vll.is_debit THEN vll.amount ELSE 0 END) as dr,
           SUM(CASE WHEN NOT vll.is_debit THEN vll.amount ELSE 0 END) as cr,
           COUNT(*) as cnt
    FROM voucher_ledger_lines vll
    JOIN voucher_header vh ON vll.voucher_id = vh.id
    WHERE vh.company_id = 1
    AND NOT EXISTS (
        SELECT 1 FROM ledger_master lm WHERE lm.name = vll.ledger_name AND lm.company_id = vh.company_id
    )
    GROUP BY vll.ledger_name
""")).fetchall()
total_orphan_net = 0
for r in orphans:
    net = float(r[1]) - float(r[2])
    total_orphan_net += net
    print(f"  {r[0]:<40} DR={float(r[1]):>12,.2f} CR={float(r[2]):>12,.2f} net={net:>12,.2f} count={r[3]}")
print(f"  Total orphan net movement: {total_orphan_net:,.2f}")

# 3. Sum of openings
print("\n3. SUM OF OPENINGS (all ledgers):")
tb = db.execute(text("""
    SELECT SUM(COALESCE(opening_balance, 0)) FROM ledger_master WHERE company_id = 1
""")).fetchone()
print(f"  Sum of openings: {float(tb[0]):,.2f}")

# 4. Check if movements match between vouchers and LedgerMaster implied movements
# LedgerMaster: closing - opening = implied movement
# Vouchers: actual DR - CR per ledger
print("\n4. MOVEMENT DISCREPANCY (Voucher vs LedgerMaster implied):")
discrepancies = db.execute(text("""
    WITH voucher_movements AS (
        SELECT vll.ledger_name,
               SUM(CASE WHEN vll.is_debit THEN vll.amount ELSE -vll.amount END) as vch_net
        FROM voucher_ledger_lines vll
        JOIN voucher_header vh ON vll.voucher_id = vh.id
        WHERE vh.company_id = 1
        GROUP BY vll.ledger_name
    ),
    ledger_movements AS (
        SELECT name as ledger_name,
               COALESCE(closing_balance, 0) - COALESCE(opening_balance, 0) as lm_net
        FROM ledger_master WHERE company_id = 1
    )
    SELECT lm.ledger_name, lm.lm_net, COALESCE(vm.vch_net, 0) as vch_net,
           lm.lm_net - COALESCE(vm.vch_net, 0) as diff
    FROM ledger_movements lm
    LEFT JOIN voucher_movements vm ON vm.ledger_name = lm.ledger_name
    WHERE ABS(lm.lm_net - COALESCE(vm.vch_net, 0)) > 0.01
    ORDER BY ABS(lm.lm_net - COALESCE(vm.vch_net, 0)) DESC
    LIMIT 20
""")).fetchall()
total_movement_discrepancy = 0
for r in discrepancies:
    diff = float(r[3])
    total_movement_discrepancy += diff
    print(f"  {r[0]:<40} LM_net={float(r[1]):>12,.2f} VCH_net={float(r[2]):>12,.2f} diff={diff:>12,.2f}")

# Get total discrepancy
total_disc = db.execute(text("""
    WITH voucher_movements AS (
        SELECT vll.ledger_name,
               SUM(CASE WHEN vll.is_debit THEN vll.amount ELSE -vll.amount END) as vch_net
        FROM voucher_ledger_lines vll
        JOIN voucher_header vh ON vll.voucher_id = vh.id
        WHERE vh.company_id = 1
        GROUP BY vll.ledger_name
    ),
    ledger_movements AS (
        SELECT name as ledger_name,
               COALESCE(closing_balance, 0) - COALESCE(opening_balance, 0) as lm_net
        FROM ledger_master WHERE company_id = 1
    )
    SELECT SUM(lm.lm_net - COALESCE(vm.vch_net, 0))
    FROM ledger_movements lm
    LEFT JOIN voucher_movements vm ON vm.ledger_name = lm.ledger_name
""")).fetchone()
print(f"\n  Total movement discrepancy: {float(total_disc[0]):,.2f}")

# 5. Cross-check: does engine's computed closing match Tally's closing?
print("\n5. ENGINE vs TALLY CLOSING COMPARISON (biggest differences):")
comp = db.execute(text("""
    WITH voucher_movements AS (
        SELECT vll.ledger_name,
               SUM(CASE WHEN vll.is_debit THEN vll.amount ELSE -vll.amount END) as vch_net
        FROM voucher_ledger_lines vll
        JOIN voucher_header vh ON vll.voucher_id = vh.id
        WHERE vh.company_id = 1
        GROUP BY vll.ledger_name
    )
    SELECT lm.name, lm.parent,
           COALESCE(lm.opening_balance, 0) as opening,
           COALESCE(lm.closing_balance, 0) as tally_closing,
           COALESCE(lm.opening_balance, 0) + COALESCE(vm.vch_net, 0) as engine_closing,
           COALESCE(lm.closing_balance, 0) - (COALESCE(lm.opening_balance, 0) + COALESCE(vm.vch_net, 0)) as diff
    FROM ledger_master lm
    LEFT JOIN voucher_movements vm ON vm.ledger_name = lm.name
    WHERE ABS(COALESCE(lm.closing_balance, 0) - (COALESCE(lm.opening_balance, 0) + COALESCE(vm.vch_net, 0))) > 0.01
    ORDER BY ABS(diff) DESC
    LIMIT 20
""")).fetchall()
for r in comp:
    print(f"  {r[0]:<40} parent={r[1]:<20} open={float(r[2]):>12,.2f} tally_close={float(r[3]):>12,.2f} engine_close={float(r[4]):>12,.2f} diff={float(r[5]):>12,.2f}")

db.close()

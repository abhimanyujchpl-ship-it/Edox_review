"""Investigate remaining 20 unbalanced vouchers."""
import sys, os
sys.path.insert(0, os.path.dirname(__file__))
os.environ.setdefault("DATABASE_URL", "postgresql://tally_admin:TallyExtract%402024@127.0.0.1:5432/tally_extractor")

from app.core.database import SessionLocal
from sqlalchemy import text

db = SessionLocal()

# Find unbalanced vouchers
rows = db.execute(text("""
    SELECT vh.id, vh.voucher_number, vh.voucher_type, vh.voucher_date,
           COALESCE(SUM(CASE WHEN vll.is_debit THEN vll.amount ELSE 0 END), 0) as dr,
           COALESCE(SUM(CASE WHEN NOT vll.is_debit THEN vll.amount ELSE 0 END), 0) as cr,
           COUNT(vll.id) as line_count
    FROM voucher_header vh
    JOIN voucher_ledger_lines vll ON vll.voucher_id = vh.id
    WHERE vh.company_id = 1
    GROUP BY vh.id
    HAVING ABS(SUM(CASE WHEN vll.is_debit THEN vll.amount ELSE 0 END) - 
               SUM(CASE WHEN NOT vll.is_debit THEN vll.amount ELSE 0 END)) > 0.01
    ORDER BY vh.voucher_type, vh.id
""")).fetchall()

print(f"Found {len(rows)} unbalanced vouchers:\n")

# Group by type
from collections import defaultdict
by_type = defaultdict(list)
for r in rows:
    by_type[r[3]].append(r)

total_imbalance = 0
for r in rows:
    vid, vnum, vtype, vdate, dr, cr, line_count = r
    diff = float(dr) - float(cr)
    total_imbalance += diff
    print(f"  #{vid} num={vnum} type={vtype} date={vdate} DR={float(dr):,.2f} CR={float(cr):,.2f} DIFF={diff:,.2f} lines={line_count}")
    
    # Show ledger lines
    lines = db.execute(text("""
        SELECT ledger_name, amount, is_debit FROM voucher_ledger_lines WHERE voucher_id = :vid ORDER BY is_debit DESC, amount DESC
    """), {"vid": vid}).fetchall()
    for l in lines:
        side = "DR" if l[2] else "CR"
        print(f"    {side} {float(l[1]):>12,.2f}  {l[0]}")
    print()

print(f"\nTotal imbalance across all: {total_imbalance:,.2f}")

# Also check: how many vouchers have MULTIPLE inventory items (multiple ACCOUNTINGALLOCATIONS)?
print("\n\nChecking for vouchers with multiple inventory entries...")
# Check parsed data to see if any voucher has multiple ACCOUNTINGALLOCATIONS
import re
raw = db.execute(text("SELECT response_xml FROM raw_xml_store WHERE id = 18")).fetchone()
xml_str = raw[0]

# Find a specific unbalanced voucher's raw XML
for r in rows[:5]:
    vid = r[0]
    vh = db.execute(text("SELECT tally_guid FROM voucher_header WHERE id = :id"), {"id": vid}).fetchone()
    if not vh or not vh[0]:
        continue
    guid = vh[0]
    
    # Find this GUID in raw XML
    pos = xml_str.find(f'REMOTEID="{guid}"')
    if pos < 0:
        pos = xml_str.find(guid)
    if pos < 0:
        print(f"  Could not find GUID {guid} in raw XML")
        continue
    
    voucher_start = xml_str.rfind("<VOUCHER", max(0, pos - 500), pos + 50)
    voucher_end = xml_str.find("</VOUCHER>", pos)
    if voucher_end > 0:
        voucher_end += len("</VOUCHER>")
        full_voucher = xml_str[voucher_start:voucher_end]
        
        # Count ACCOUNTINGALLOCATIONS.LIST
        aa_count = full_voucher.count("<ACCOUNTINGALLOCATIONS.LIST>")
        inv_count = full_voucher.count("<ALLINVENTORYENTRIES.LIST>")
        le_count = full_voucher.count("<LEDGERENTRIES.LIST>")
        ale_count = full_voucher.count("<ALLLEDGERENTRIES.LIST>")
        
        print(f"\n  Voucher #{vid} (GUID={guid[:20]}...):")
        print(f"    ALLLEDGERENTRIES: {ale_count}, LEDGERENTRIES: {le_count}")
        print(f"    ALLINVENTORYENTRIES: {inv_count}, ACCOUNTINGALLOCATIONS: {aa_count}")
        
        # Show all ACCOUNTINGALLOCATIONS
        for aa_m in re.finditer(r'<ACCOUNTINGALLOCATIONS\.LIST>(.*?)</ACCOUNTINGALLOCATIONS\.LIST>', full_voucher, re.DOTALL):
            aa_block = aa_m.group(1)
            ln = re.search(r'<LEDGERNAME>([^<]+)</LEDGERNAME>', aa_block)
            amt = re.search(r'<AMOUNT>([^<]+)</AMOUNT>', aa_block)
            print(f"    ACCTALLOC: {ln.group(1) if ln else '?'} = {amt.group(1) if amt else '?'}")

db.close()

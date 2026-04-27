"""
Migration script: Re-parse raw XML for vouchers to add missing ACCOUNTINGALLOCATIONS
(sales revenue lines in inventory-based vouchers like Sales GST).
Also fixes orphan ledger names (double-space vs &).
"""
import sys, os
sys.path.insert(0, os.path.dirname(__file__))
os.environ.setdefault("DATABASE_URL", "postgresql://tally_admin:TallyExtract%402024@127.0.0.1:5432/tally_extractor")

from app.core.database import SessionLocal
from app.services.xml_parser import parse_vouchers
from app.models.voucher import VoucherHeader, VoucherLedgerLine
from sqlalchemy import text
from decimal import Decimal

db = SessionLocal()

# Step 1: Find all raw XML entries that contain voucher data
print("=" * 60)
print("Step 1: Finding raw XML entries with voucher data...")
raw_entries = db.execute(text("""
    SELECT id, company_id, request_type 
    FROM raw_xml_store 
    WHERE request_type ILIKE '%voucher%'
    ORDER BY id
""")).fetchall()
print(f"  Found {len(raw_entries)} raw XML entries with 'voucher' in request_type")

if not raw_entries:
    # Try all raw XML entries
    raw_entries = db.execute(text("""
        SELECT id, company_id, request_type 
        FROM raw_xml_store 
        ORDER BY id
    """)).fetchall()
    print(f"  Trying all {len(raw_entries)} raw XML entries")

# Step 2: For each raw XML, re-parse and find missing ledger lines
total_added = 0
total_fixed_orphans = 0

for raw_id, company_id, req_type in raw_entries:
    print(f"\n  Processing raw_xml_store id={raw_id} company={company_id} type='{req_type}'")
    
    raw_row = db.execute(text("SELECT response_xml FROM raw_xml_store WHERE id = :id"), {"id": raw_id}).fetchone()
    if not raw_row or not raw_row[0]:
        print("    No response XML, skipping")
        continue
    
    xml_text = raw_row[0]
    print(f"    XML length: {len(xml_text)}")
    
    # Re-parse with updated parser
    parsed = parse_vouchers(xml_text)
    print(f"    Parsed {len(parsed)} vouchers")
    
    if not parsed:
        continue
    
    # Build a map of tally_guid -> parsed voucher data
    guid_map = {}
    for v in parsed:
        guid = v["header"].get("tally_guid")
        if guid:
            guid_map[guid] = v
    
    print(f"    {len(guid_map)} vouchers with GUIDs")
    
    # Find existing vouchers from this raw_xml_id
    existing_vouchers = db.execute(text("""
        SELECT id, tally_guid, voucher_number, voucher_type
        FROM voucher_header 
        WHERE raw_xml_id = :raw_id
    """), {"raw_id": raw_id}).fetchall()
    
    print(f"    {len(existing_vouchers)} existing vouchers linked to this raw XML")
    
    for vh_id, vh_guid, vh_num, vh_type in existing_vouchers:
        if not vh_guid or vh_guid not in guid_map:
            continue
        
        parsed_v = guid_map[vh_guid]
        parsed_lines = parsed_v.get("ledger_lines", [])
        
        # Get existing lines
        existing_lines = db.execute(text("""
            SELECT ledger_name, amount, is_debit FROM voucher_ledger_lines WHERE voucher_id = :vid
        """), {"vid": vh_id}).fetchall()
        
        existing_set = {(r[0], float(r[1]), r[2]) for r in existing_lines}
        
        # Find new lines from parsed data not in existing
        new_lines_added = 0
        for pl in parsed_lines:
            key = (pl["ledger_name"], float(pl["amount"]), pl["is_debit"])
            if key not in existing_set:
                db.add(VoucherLedgerLine(
                    voucher_id=vh_id,
                    ledger_name=pl["ledger_name"],
                    amount=pl["amount"],
                    is_debit=pl["is_debit"],
                ))
                new_lines_added += 1
                existing_set.add(key)
        
        if new_lines_added > 0:
            total_added += new_lines_added
    
    db.flush()

print(f"\n{'=' * 60}")
print(f"Step 2 complete: Added {total_added} missing ledger lines")

# Step 3: Fix orphan ledger names (double-space → &)
print(f"\n{'=' * 60}")
print("Step 3: Fixing orphan ledger names (double-space vs &)...")

# Find VoucherLedgerLine entries with double-space that don't match any LedgerMaster
orphans = db.execute(text("""
    SELECT DISTINCT vll.ledger_name
    FROM voucher_ledger_lines vll
    JOIN voucher_header vh ON vll.voucher_id = vh.id
    WHERE NOT EXISTS (
        SELECT 1 FROM ledger_master lm 
        WHERE lm.name = vll.ledger_name AND lm.company_id = vh.company_id
    )
""")).fetchall()

print(f"  Found {len(orphans)} orphan ledger names")

for (orphan_name,) in orphans:
    # Try replacing double-space with &
    potential_name = orphan_name.replace("  ", " & ")
    match = db.execute(text("""
        SELECT name FROM ledger_master WHERE name = :name LIMIT 1
    """), {"name": potential_name}).fetchone()
    
    if match:
        # Fix the orphan by updating its ledger name
        updated = db.execute(text("""
            UPDATE voucher_ledger_lines SET ledger_name = :new_name 
            WHERE ledger_name = :old_name
        """), {"new_name": potential_name, "old_name": orphan_name})
        total_fixed_orphans += updated.rowcount
        print(f"  Fixed: '{orphan_name}' → '{potential_name}' ({updated.rowcount} lines)")
    else:
        print(f"  No match for orphan: '{orphan_name}'")

db.commit()

print(f"\n{'=' * 60}")
print(f"SUMMARY:")
print(f"  Missing ledger lines added: {total_added}")
print(f"  Orphan names fixed: {total_fixed_orphans}")

# Step 4: Verify balance
print(f"\n{'=' * 60}")
print("Step 4: Verification...")
result = db.execute(text("""
    SELECT 
        COALESCE(SUM(CASE WHEN vll.is_debit THEN vll.amount ELSE 0 END), 0) as total_dr,
        COALESCE(SUM(CASE WHEN NOT vll.is_debit THEN vll.amount ELSE 0 END), 0) as total_cr
    FROM voucher_ledger_lines vll
    JOIN voucher_header vh ON vll.voucher_id = vh.id
    WHERE vh.company_id = 1
""")).fetchone()

total_dr = float(result[0])
total_cr = float(result[1])
print(f"  Total DR: {total_dr:,.2f}")
print(f"  Total CR: {total_cr:,.2f}")
print(f"  Difference: {total_dr - total_cr:,.2f}")

# Check unbalanced vouchers
unbalanced = db.execute(text("""
    SELECT COUNT(*) FROM (
        SELECT vh.id
        FROM voucher_header vh
        JOIN voucher_ledger_lines vll ON vll.voucher_id = vh.id
        WHERE vh.company_id = 1
        GROUP BY vh.id
        HAVING ABS(SUM(CASE WHEN vll.is_debit THEN vll.amount ELSE 0 END) - 
                   SUM(CASE WHEN NOT vll.is_debit THEN vll.amount ELSE 0 END)) > 0.01
    ) sub
""")).fetchone()
print(f"  Unbalanced vouchers: {unbalanced[0]}")

db.close()
print("\nDone!")

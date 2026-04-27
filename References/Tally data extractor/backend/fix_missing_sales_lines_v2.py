"""
Migration script v2: Fully re-parse voucher ledger lines from raw XML.
Handles multi-item vouchers where the same sales account appears multiple times.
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

# Find all raw XML entries with voucher data
raw_entries = db.execute(text("""
    SELECT id, company_id, request_type 
    FROM raw_xml_store 
    WHERE request_type = 'vouchers'
    ORDER BY id
""")).fetchall()
print(f"Found {len(raw_entries)} voucher raw XML entries")

total_replaced = 0

for raw_id, company_id, req_type in raw_entries:
    print(f"\nProcessing raw_xml_store id={raw_id} company={company_id}")
    
    raw_row = db.execute(text("SELECT response_xml FROM raw_xml_store WHERE id = :id"), {"id": raw_id}).fetchone()
    if not raw_row or not raw_row[0]:
        continue
    
    # Re-parse with updated parser
    parsed = parse_vouchers(raw_row[0])
    print(f"  Parsed {len(parsed)} vouchers")
    
    # Build GUID -> parsed data
    guid_map = {}
    for v in parsed:
        guid = v["header"].get("tally_guid")
        if guid:
            guid_map[guid] = v
    
    # Find existing vouchers linked to this raw XML
    existing_vouchers = db.execute(text("""
        SELECT id, tally_guid FROM voucher_header WHERE raw_xml_id = :raw_id
    """), {"raw_id": raw_id}).fetchall()
    
    for vh_id, vh_guid in existing_vouchers:
        if not vh_guid or vh_guid not in guid_map:
            continue
        
        parsed_v = guid_map[vh_guid]
        new_lines = parsed_v.get("ledger_lines", [])
        
        # Delete existing lines and re-insert ALL parsed lines
        db.execute(text("DELETE FROM voucher_ledger_lines WHERE voucher_id = :vid"), {"vid": vh_id})
        
        for ll in new_lines:
            # Fix orphan names: double-space → &
            name = ll["ledger_name"]
            if "  " in name:
                potential = name.replace("  ", " & ")
                match = db.execute(text("SELECT 1 FROM ledger_master WHERE name = :n AND company_id = :c LIMIT 1"),
                                   {"n": potential, "c": company_id}).fetchone()
                if match:
                    name = potential
            
            db.add(VoucherLedgerLine(
                voucher_id=vh_id,
                ledger_name=name,
                amount=ll["amount"],
                is_debit=ll["is_debit"],
            ))
        
        total_replaced += 1
    
    db.flush()

db.commit()
print(f"\nRe-inserted ledger lines for {total_replaced} vouchers")

# Verify
print("\nVerification:")
result = db.execute(text("""
    SELECT 
        COALESCE(SUM(CASE WHEN vll.is_debit THEN vll.amount ELSE 0 END), 0) as total_dr,
        COALESCE(SUM(CASE WHEN NOT vll.is_debit THEN vll.amount ELSE 0 END), 0) as total_cr
    FROM voucher_ledger_lines vll
    JOIN voucher_header vh ON vll.voucher_id = vh.id
    WHERE vh.company_id = 1
""")).fetchone()
total_dr, total_cr = float(result[0]), float(result[1])
print(f"  Total DR: {total_dr:,.2f}")
print(f"  Total CR: {total_cr:,.2f}")
print(f"  Difference: {total_dr - total_cr:,.2f}")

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
print("Done!")

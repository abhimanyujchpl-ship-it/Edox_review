"""Check raw XML of a Sales GST voucher to confirm missing ACCOUNTINGALLOCATIONS."""
import sys, os
sys.path.insert(0, os.path.dirname(__file__))
os.environ.setdefault("DATABASE_URL", "postgresql://tally_admin:TallyExtract%402024@127.0.0.1:5432/tally_extractor")

from app.core.database import SessionLocal
from sqlalchemy import text
import xml.etree.ElementTree as ET

db = SessionLocal()

# Find a Sales GST voucher that is unbalanced
rows = db.execute(text("""
    SELECT vh.id, vh.voucher_number, vh.voucher_type, vh.raw_xml_id,
           COALESCE(SUM(CASE WHEN vll.is_debit THEN vll.amount ELSE 0 END), 0) as dr,
           COALESCE(SUM(CASE WHEN NOT vll.is_debit THEN vll.amount ELSE 0 END), 0) as cr
    FROM voucher_header vh
    LEFT JOIN voucher_ledger_lines vll ON vll.voucher_id = vh.id
    WHERE vh.voucher_type = 'Sales GST'
    GROUP BY vh.id
    HAVING ABS(COALESCE(SUM(CASE WHEN vll.is_debit THEN vll.amount ELSE 0 END), 0) -
               COALESCE(SUM(CASE WHEN NOT vll.is_debit THEN vll.amount ELSE 0 END), 0)) > 1
    LIMIT 3
""")).fetchall()

for r in rows:
    vid, vnum, vtype, raw_id = r[0], r[1], r[2], r[3]
    dr, cr = float(r[4]), float(r[5])
    print(f"\n{'='*80}")
    print(f"Voucher #{vid}  num={vnum}  type={vtype}  DR={dr:.2f}  CR={cr:.2f}  DIFF={dr-cr:.2f}")
    print(f"raw_xml_id = {raw_id}")
    
    # Show existing ledger lines
    lines = db.execute(text("""
        SELECT ledger_name, amount, is_debit FROM voucher_ledger_lines WHERE voucher_id = :vid
    """), {"vid": vid}).fetchall()
    print(f"\nExisting ledger lines ({len(lines)}):")
    for l in lines:
        side = "DR" if l[2] else "CR"
        print(f"  {side} {float(l[1]):>12.2f}  {l[0]}")
    
    # Get raw XML
    if raw_id:
        raw = db.execute(text("SELECT response_xml FROM raw_xml_store WHERE id = :id"), {"id": raw_id}).fetchone()
        if raw and raw[0]:
            xml_str = raw[0]
            print(f"\nRaw XML length: {len(xml_str)}")
            # Try to parse and find relevant elements
            try:
                root = ET.fromstring(xml_str)
                # Find the voucher element
                vouchers = list(root.iter("VOUCHER"))
                if not vouchers:
                    vouchers = [root] if root.tag == "VOUCHER" else []
                
                for v in vouchers:
                    vnum2 = v.findtext("VOUCHERNUMBER") or v.findtext(".//VOUCHERNUMBER")
                    if vnum2:
                        print(f"\n  Found VOUCHER with number: {vnum2}")
                    
                    # Check for ALLLEDGERENTRIES.LIST
                    ale = list(v.iter("ALLLEDGERENTRIES.LIST"))
                    print(f"  ALLLEDGERENTRIES.LIST count: {len(ale)}")
                    for e in ale:
                        ln = e.findtext("LEDGERNAME")
                        amt = e.findtext("AMOUNT")
                        print(f"    ALLLEDGERENTRIES: {ln} = {amt}")
                    
                    # Check for LEDGERENTRIES.LIST
                    le = list(v.iter("LEDGERENTRIES.LIST"))
                    print(f"  LEDGERENTRIES.LIST count: {len(le)}")
                    for e in le:
                        ln = e.findtext("LEDGERNAME")
                        amt = e.findtext("AMOUNT")
                        print(f"    LEDGERENTRIES: {ln} = {amt}")
                    
                    # Check for ALLINVENTORYENTRIES.LIST
                    aie = list(v.iter("ALLINVENTORYENTRIES.LIST"))
                    print(f"  ALLINVENTORYENTRIES.LIST count: {len(aie)}")
                    for e in aie:
                        sn = e.findtext("STOCKITEMNAME")
                        amt = e.findtext("AMOUNT")
                        print(f"    INVENTORY: {sn} = {amt}")
                        
                        # Check ACCOUNTINGALLOCATIONS.LIST
                        accs = list(e.iter("ACCOUNTINGALLOCATIONS.LIST"))
                        for acc in accs:
                            aln = acc.findtext("LEDGERNAME")
                            aamt = acc.findtext("AMOUNT")
                            print(f"      ACCOUNTINGALLOCATIONS: {aln} = {aamt}")
                    
                    # Check for INVENTORYENTRIES.LIST
                    ie = list(v.iter("INVENTORYENTRIES.LIST"))
                    print(f"  INVENTORYENTRIES.LIST count: {len(ie)}")
                    for e in ie:
                        sn = e.findtext("STOCKITEMNAME")
                        amt = e.findtext("AMOUNT")
                        print(f"    INVENTORYENTRIES: {sn} = {amt}")
                        accs = list(e.iter("ACCOUNTINGALLOCATIONS.LIST"))
                        for acc in accs:
                            aln = acc.findtext("LEDGERNAME")
                            aamt = acc.findtext("AMOUNT")
                            print(f"      ACCOUNTINGALLOCATIONS: {aln} = {aamt}")
                    
                    # Also dump ALL unique tags at depth 1 and 2
                    print(f"\n  All direct child tags of VOUCHER:")
                    for child in v:
                        print(f"    {child.tag}")
                        
            except ET.ParseError as e:
                print(f"  XML parse error: {e}")
                # Show first 500 chars
                print(xml_str[:500])
    else:
        print("  No raw_xml_id!")

db.close()

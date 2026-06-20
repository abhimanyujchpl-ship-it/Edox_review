"""Extract a Sales GST voucher from raw XML using text search."""
import sys, os
sys.path.insert(0, os.path.dirname(__file__))
os.environ.setdefault("DATABASE_URL", "postgresql://tally_admin:TallyExtract%402024@127.0.0.1:5432/tally_extractor")

from app.core.database import SessionLocal
from sqlalchemy import text
import re

db = SessionLocal()

# Get raw XML
raw = db.execute(text("SELECT response_xml FROM raw_xml_store WHERE id = 18")).fetchone()
xml_str = raw[0]
print(f"Total XML length: {len(xml_str)}")

# Find Sales GST vouchers by searching for VCHTYPE="Sales GST"
# Let's find the first few occurrences
pattern = r'VCHTYPE="Sales GST"'
matches = list(re.finditer(pattern, xml_str))
print(f"Found {len(matches)} 'Sales GST' voucher occurrences")

if matches:
    # Extract the first match's surrounding XML (1000 chars before, 5000 chars after)
    pos = matches[0].start()
    # Find the VOUCHER opening tag before this position
    voucher_start = xml_str.rfind("<VOUCHER", max(0, pos - 500), pos + 50)
    # Find the closing </VOUCHER> after this position
    voucher_end = xml_str.find("</VOUCHER>", pos)
    if voucher_end > 0:
        voucher_end += len("</VOUCHER>")
    
    snippet = xml_str[voucher_start:min(voucher_start + 8000, voucher_end if voucher_end > 0 else voucher_start + 8000)]
    print(f"\n=== First Sales GST voucher (chars {voucher_start}-{voucher_start+len(snippet)}) ===")
    print(snippet[:8000])

    # Let's specifically look for ACCOUNTINGALLOCATIONS or INVENTORYENTRIES near Sales GST
    if voucher_end > 0:
        full_voucher = xml_str[voucher_start:voucher_end]
        print(f"\n=== Full voucher length: {len(full_voucher)} ===")
        
        # Check what tags are present
        tags_found = set()
        for m in re.finditer(r'<([A-Z_.]+)', full_voucher):
            tags_found.add(m.group(1))
        
        relevant_tags = [t for t in sorted(tags_found) if any(k in t for k in 
            ['LEDGER', 'INVENTORY', 'ACCOUNTING', 'ALLOC', 'AMOUNT', 'STOCK', 'ENTRY'])]
        print(f"\nRelevant tags found: {relevant_tags}")
        print(f"All tags: {sorted(tags_found)}")
        
        # Show INVENTORYENTRIES and ACCOUNTINGALLOCATIONS sections
        for search_tag in ['ALLINVENTORYENTRIES.LIST', 'INVENTORYENTRIES.LIST', 
                          'ACCOUNTINGALLOCATIONS.LIST', 'LEDGERENTRIES.LIST',
                          'ALLLEDGERENTRIES.LIST']:
            count = full_voucher.count(f'<{search_tag}>')
            if count:
                print(f"\n  <{search_tag}> appears {count} times")
                # Show first occurrence
                idx = full_voucher.find(f'<{search_tag}>')
                end_tag = f'</{search_tag}>'
                end_idx = full_voucher.find(end_tag, idx)
                if end_idx > 0:
                    section = full_voucher[idx:end_idx + len(end_tag)]
                    print(f"  First occurrence:\n{section[:2000]}")

db.close()

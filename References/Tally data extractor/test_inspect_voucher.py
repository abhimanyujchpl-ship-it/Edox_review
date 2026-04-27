"""
Inspect what fields Tally returns when using minimal FETCH (GUID, DATE).
Tally often includes many native fields beyond the FETCH list.
This script saves the first 5 voucher XML elements for analysis.
"""
import httpx
import time
from lxml import etree

TALLY_URL = "http://localhost:9000"
COMPANY = "Allozen Pharma Pvt Ltd BLR"

# Minimal FETCH — proven to work in ~17s for 28K vouchers
xml_request = f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>VouchersExport</ID></HEADER>
<BODY><DESC>
<STATICVARIABLES>
  <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
  <SVCURRENTCOMPANY>{COMPANY}</SVCURRENTCOMPANY>
</STATICVARIABLES>
<TDL><TDLMESSAGE>
  <COLLECTION NAME="VouchersExport" ISMODIFY="No">
    <TYPE>Voucher</TYPE>
    <FETCH>GUID, DATE</FETCH>
  </COLLECTION>
</TDLMESSAGE></TDL>
</DESC></BODY></ENVELOPE>"""

print("Fetching with minimal FETCH (GUID, DATE)...")
t0 = time.time()
try:
    with httpx.Client(timeout=120) as client:
        resp = client.post(TALLY_URL, content=xml_request.encode("utf-8"),
                           headers={"Content-Type": "application/xml"})
        resp.raise_for_status()
        raw = resp.text
        elapsed = time.time() - t0
        print(f"Response: {len(raw)} bytes in {elapsed:.1f}s")

        # Parse and inspect
        parser = etree.XMLParser(recover=True, huge_tree=True)
        root = etree.fromstring(raw.encode("utf-8", errors="ignore"), parser=parser)
        
        vouchers = list(root.iter("VOUCHER"))
        print(f"Total VOUCHER elements: {len(vouchers)}")
        
        if vouchers:
            # Collect all unique child tag names across first 20 vouchers
            all_tags = set()
            for v in vouchers[:20]:
                for child in v:
                    all_tags.add(child.tag)
            
            print(f"\nChild tags found in first 20 vouchers ({len(all_tags)} unique):")
            for tag in sorted(all_tags):
                print(f"  {tag}")
            
            # Save first 3 vouchers XML for detailed inspection
            with open("test_voucher_sample.xml", "w", encoding="utf-8") as f:
                for i, v in enumerate(vouchers[:3]):
                    f.write(f"<!-- ===== VOUCHER {i+1} ===== -->\n")
                    f.write(etree.tostring(v, pretty_print=True, encoding="unicode"))
                    f.write("\n\n")
            print("\nFirst 3 voucher XMLs saved to test_voucher_sample.xml")
            
            # Check specific fields of interest
            v = vouchers[0]
            print(f"\n--- First voucher field values ---")
            fields_to_check = [
                "GUID", "DATE", "VOUCHERTYPENAME", "VOUCHERNUMBER",
                "PARTYLEDGERNAME", "NARRATION", "AMOUNT",
                "EFFECTIVEDATE", "PARTYGSTIN", "PLACEOFSUPPLY",
                "REFERENCE", "ISCANCELLED", "ISOPTIONAL",
            ]
            for field in fields_to_check:
                el = v.find(field)
                val = el.text.strip() if el is not None and el.text else "(NOT PRESENT)"
                print(f"  {field}: {val}")
            
            # Check for sub-collections
            has_ledger_entries = len(list(v.iter("ALLLEDGERENTRIES.LIST"))) > 0
            has_inventory = len(list(v.iter("ALLINVENTORYENTRIES.LIST"))) > 0
            has_ledger2 = len(list(v.iter("LEDGERENTRIES.LIST"))) > 0
            print(f"\n  ALLLEDGERENTRIES.LIST present: {has_ledger_entries}")
            print(f"  ALLINVENTORYENTRIES.LIST present: {has_inventory}")
            print(f"  LEDGERENTRIES.LIST present: {has_ledger2}")
            
            # Check attributes on VOUCHER element
            print(f"\n  Attributes: {dict(v.attrib)}")
            
            # Count April 2025 vouchers
            april_count = 0
            for v in vouchers:
                date_el = v.find("DATE")
                if date_el is not None and date_el.text:
                    d = date_el.text.strip()
                    if d.startswith("2025") and len(d) >= 8:
                        month = d[4:6]
                        if month == "04":
                            april_count += 1
            print(f"\nVouchers with DATE in April 2025: {april_count}")

except httpx.TimeoutException:
    elapsed = time.time() - t0
    print(f"TIMED OUT after {elapsed:.1f}s")
except Exception as e:
    elapsed = time.time() - t0
    print(f"ERROR after {elapsed:.1f}s: {e}")

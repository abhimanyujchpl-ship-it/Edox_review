"""
Test: Can we fetch full voucher details if we limit the date range via SVFROMDATE/SVTODATE?
28K vouchers with full FETCH → timeout at 300s.
~1,799 vouchers (April 2025 only) with full FETCH → should be much faster.
"""
import httpx
import time
from lxml import etree

TALLY_URL = "http://localhost:9000"
COMPANY = "Allozen Pharma Pvt Ltd BLR"

def test_fetch(label, fetch_list, from_date, to_date, use_filter=False, timeout=120):
    """Test a TDL Collection fetch with optional date range."""
    filter_xml = ""
    if use_filter:
        filter_xml = """<FILTER>DateFilter</FILTER>"""
    system_xml = ""
    if use_filter:
        system_xml = f"""<SYSTEM TYPE="Formulae" NAME="DateFilter">$$ISBETWEEN:$DATE:{from_date}:{to_date}</SYSTEM>"""
    
    xml = f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>VouchersExport</ID></HEADER>
<BODY><DESC>
<STATICVARIABLES>
  <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
  <SVCURRENTCOMPANY>{COMPANY}</SVCURRENTCOMPANY>
  <SVFROMDATE>{from_date}</SVFROMDATE>
  <SVTODATE>{to_date}</SVTODATE>
</STATICVARIABLES>
<TDL><TDLMESSAGE>
  <COLLECTION NAME="VouchersExport" ISMODIFY="No">
    <TYPE>Voucher</TYPE>
    {filter_xml}
    <FETCH>{fetch_list}</FETCH>
  </COLLECTION>
  {system_xml}
</TDLMESSAGE></TDL>
</DESC></BODY></ENVELOPE>"""

    print(f"\n{'='*60}")
    print(f"TEST: {label}")
    print(f"Date range: {from_date} - {to_date}")
    print(f"FETCH: {fetch_list[:80]}{'...' if len(fetch_list)>80 else ''}")
    print(f"Filter: {'$$ISBETWEEN' if use_filter else 'SVFROMDATE/SVTODATE only'}")
    print(f"Timeout: {timeout}s")
    
    t0 = time.time()
    try:
        with httpx.Client(timeout=timeout) as client:
            resp = client.post(TALLY_URL, content=xml.encode("utf-8"),
                               headers={"Content-Type": "application/xml"})
            resp.raise_for_status()
            raw = resp.text
            elapsed = time.time() - t0
            
            parser = etree.XMLParser(recover=True, huge_tree=True)
            root = etree.fromstring(raw.encode("utf-8", errors="ignore"), parser=parser)
            vouchers = [v for v in root.iter("VOUCHER") if v.get("REMOTEID") or v.find("GUID") is not None]
            # Filter out counter elements (just text content, no children)
            real_vouchers = [v for v in vouchers if len(v) > 0]
            
            print(f"  OK: {len(raw):,} bytes, {elapsed:.1f}s, {len(real_vouchers)} vouchers")
            
            if real_vouchers:
                v = real_vouchers[0]
                # Show what fields are available
                tags = sorted(set(child.tag for child in v))
                print(f"  Fields ({len(tags)}): {', '.join(tags[:15])}{'...' if len(tags)>15 else ''}")
                
                # Check key fields
                has_ledger = len(list(v.iter("ALLLEDGERENTRIES.LIST"))) > 0
                has_inv = len(list(v.iter("ALLINVENTORYENTRIES.LIST"))) > 0
                party = v.find("PARTYLEDGERNAME")
                narr = v.find("NARRATION")
                print(f"  PARTYLEDGERNAME: {'YES' if party is not None and party.text else 'NO'}")
                print(f"  NARRATION: {'YES' if narr is not None and narr.text else 'NO'}")
                print(f"  ALLLEDGERENTRIES: {'YES' if has_ledger else 'NO'}")
                print(f"  ALLINVENTORYENTRIES: {'YES' if has_inv else 'NO'}")
                
                # Save sample
                with open(f"test_sample_{label.replace(' ','_')[:30]}.xml", "w", encoding="utf-8") as f:
                    for i, vch in enumerate(real_vouchers[:2]):
                        f.write(f"<!-- VOUCHER {i+1} -->\n")
                        f.write(etree.tostring(vch, pretty_print=True, encoding="unicode"))
                        f.write("\n")
                print(f"  Sample saved")
            
            return len(real_vouchers), elapsed
            
    except httpx.TimeoutException:
        elapsed = time.time() - t0
        print(f"  TIMEOUT after {elapsed:.1f}s")
        return 0, elapsed
    except Exception as e:
        elapsed = time.time() - t0
        print(f"  ERROR after {elapsed:.1f}s: {e}")
        return 0, elapsed


# =====================================================================
# Test 1: GUID+DATE only, April 2025 (baseline - should be very fast)
# =====================================================================
test_fetch("guid_date_april", "GUID, DATE", "20250401", "20250430")

# =====================================================================
# Test 2: Full FETCH with SVFROMDATE/SVTODATE (April only, ~1799 vouchers)
# No $$ISBETWEEN filter, just the static date variables
# =====================================================================
FULL_FETCH = """GUID, DATE, EFFECTIVEDATE, VOUCHERTYPENAME, VOUCHERNUMBER, PARTYLEDGERNAME,
      PARTYGSTIN, PLACEOFSUPPLY, REFERENCE, NARRATION, ISCANCELLED, ISOPTIONAL,
      IRN, IRNACKNO, EWAYBILLNUMBER, EWAYBILLNO, VEHICLENUMBER, TRANSPORTMODE,
      TRANSPORTERNAME, BUYERNAME, CONSIGNEENAME,
      ALLLEDGERENTRIES.LEDGERNAME, ALLLEDGERENTRIES.AMOUNT,
      ALLINVENTORYENTRIES.STOCKITEMNAME, ALLINVENTORYENTRIES.ACTUALQTY,
      ALLINVENTORYENTRIES.BILLEDQTY, ALLINVENTORYENTRIES.RATE,
      ALLINVENTORYENTRIES.AMOUNT, ALLINVENTORYENTRIES.HSNCODE,
      ALLINVENTORYENTRIES.DISCOUNT, ALLINVENTORYENTRIES.GODOWNNAME,
      ALLINVENTORYENTRIES.ACCOUNTINGALLOCATIONS.LEDGERNAME,
      ALLINVENTORYENTRIES.ACCOUNTINGALLOCATIONS.AMOUNT"""

test_fetch("full_fetch_april_svdate", FULL_FETCH, "20250401", "20250430", use_filter=False, timeout=180)

# =====================================================================
# Test 3: Full FETCH with $$ISBETWEEN filter (April only)
# This was broken before (returned 0) - recheck with fresh Tally
# =====================================================================
test_fetch("full_fetch_april_filter", FULL_FETCH, "20250401", "20250430", use_filter=True, timeout=180)

# =====================================================================
# Test 4: If tests 2 & 3 fail, try just 1 week with full FETCH
# =====================================================================
test_fetch("full_fetch_1week", FULL_FETCH, "20250401", "20250407", use_filter=False, timeout=120)

print("\n\nDone!")

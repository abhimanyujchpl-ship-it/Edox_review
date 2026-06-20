"""
TEST: Two-phase fetch approach with voucher-type batching.

Phase 1: GUID+DATE only (proven: 10.6s, 33MB, 28K vouchers)
  → Get all vouchers with basic info (DATE, GUID, VOUCHERTYPENAME)
  → Filter to April 2025 in Python → ~1,799 vouchers
  → Group by VOUCHERTYPENAME

Phase 2: For each voucher type, fetch full details with type filter
  → TDL Collection with FILTER on VOUCHERTYPENAME
  → Full FETCH (ledger entries, inventory, etc.)
  → Should be manageable subset (few hundred to few thousand per type)

Also tests: direct date filter alternatives (not $$ISBETWEEN)
"""
import httpx
import time
from lxml import etree
from collections import Counter

TALLY_URL = "http://localhost:9000"
COMPANY = "Allozen Pharma Pvt Ltd BLR"

def _fetch(xml, timeout=120):
    with httpx.Client(timeout=timeout) as client:
        resp = client.post(TALLY_URL, content=xml.encode("utf-8"),
                           headers={"Content-Type": "application/xml"})
        resp.raise_for_status()
        return resp.text

def _parse(raw):
    parser = etree.XMLParser(recover=True, huge_tree=True)
    return etree.fromstring(raw.encode("utf-8", errors="ignore"), parser=parser)


# ======================================================================
# PHASE 1: Quick scan  (GUID+DATE only)
# ======================================================================
print("=" * 60)
print("PHASE 1 — Quick scan with GUID+DATE only")
phase1_xml = f"""<ENVELOPE>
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

t0 = time.time()
raw = _fetch(phase1_xml, timeout=120)
print(f"  Response: {len(raw):,} bytes in {time.time()-t0:.1f}s")

root = _parse(raw)
april_vouchers = []
type_counts = Counter()

for v in root.iter("VOUCHER"):
    if len(v) == 0:  # skip counter elements
        continue
    guid_el = v.find("GUID")
    date_el = v.find("DATE")
    type_el = v.find("VOUCHERTYPENAME")
    guid = guid_el.text.strip() if guid_el is not None and guid_el.text else v.get("REMOTEID", "")
    date_val = date_el.text.strip() if date_el is not None and date_el.text else ""
    vtype = type_el.text.strip() if type_el is not None and type_el.text else ""
    masterid_el = v.find("MASTERID")
    masterid = masterid_el.text.strip() if masterid_el is not None and masterid_el.text else ""
    
    if date_val.startswith("202504"):
        april_vouchers.append({"guid": guid, "date": date_val, "type": vtype, "masterid": masterid})
        type_counts[vtype] += 1

print(f"  April 2025 vouchers: {len(april_vouchers)}")
print(f"  By type:")
for vtype, count in type_counts.most_common():
    print(f"    {vtype}: {count}")


# ======================================================================
# PHASE 2 TESTS — Try different filter approaches
# ======================================================================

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

# Pick the smallest voucher type to test with
if type_counts:
    smallest_type = type_counts.most_common()[-1][0]  # least common type
    smallest_count = type_counts[smallest_type]
    print(f"\n{'='*60}")
    print(f"PHASE 2A — Filter by VOUCHERTYPENAME = '{smallest_type}' ({smallest_count} in April, all dates)")

    # Fetch ALL vouchers of this type (across all dates) with full details
    phase2a_xml = f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>VouchersExport</ID></HEADER>
<BODY><DESC>
<STATICVARIABLES>
  <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
  <SVCURRENTCOMPANY>{COMPANY}</SVCURRENTCOMPANY>
</STATICVARIABLES>
<TDL><TDLMESSAGE>
  <COLLECTION NAME="VouchersExport" ISMODIFY="No">
    <TYPE>Voucher</TYPE>
    <FILTER>TypeFilter</FILTER>
    <FETCH>{FULL_FETCH}</FETCH>
  </COLLECTION>
  <SYSTEM TYPE="Formulae" NAME="TypeFilter">$VOUCHERTYPENAME = "{smallest_type}"</SYSTEM>
</TDLMESSAGE></TDL>
</DESC></BODY></ENVELOPE>"""

    t0 = time.time()
    try:
        raw2a = _fetch(phase2a_xml, timeout=180)
        elapsed = time.time() - t0
        root2a = _parse(raw2a)
        count = sum(1 for v in root2a.iter("VOUCHER") if len(v) > 0)
        print(f"  OK: {len(raw2a):,} bytes, {elapsed:.1f}s, {count} vouchers")
        
        # Check if full details are present
        for v in root2a.iter("VOUCHER"):
            if len(v) == 0:
                continue
            party = v.find("PARTYLEDGERNAME")
            has_ledger = len(list(v.iter("ALLLEDGERENTRIES.LIST"))) > 0
            print(f"  PARTYLEDGERNAME: {'YES' if party is not None and party.text else 'NO'}")
            print(f"  ALLLEDGERENTRIES: {'YES' if has_ledger else 'NO'}")
            # Save sample
            with open("test_phase2a_sample.xml", "w", encoding="utf-8") as f:
                f.write(etree.tostring(v, pretty_print=True, encoding="unicode"))
            print(f"  Sample saved to test_phase2a_sample.xml")
            break
    except httpx.TimeoutException:
        print(f"  TIMEOUT after {time.time()-t0:.1f}s")
    except Exception as e:
        print(f"  ERROR: {e}")

    # Also test with the LARGEST type to see scaling
    largest_type = type_counts.most_common()[0][0]
    largest_count = type_counts[largest_type]
    print(f"\n{'='*60}")
    print(f"PHASE 2B — Filter by VOUCHERTYPENAME = '{largest_type}' ({largest_count} in April, all dates)")
    
    phase2b_xml = f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>VouchersExport</ID></HEADER>
<BODY><DESC>
<STATICVARIABLES>
  <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
  <SVCURRENTCOMPANY>{COMPANY}</SVCURRENTCOMPANY>
</STATICVARIABLES>
<TDL><TDLMESSAGE>
  <COLLECTION NAME="VouchersExport" ISMODIFY="No">
    <TYPE>Voucher</TYPE>
    <FILTER>TypeFilter</FILTER>
    <FETCH>{FULL_FETCH}</FETCH>
  </COLLECTION>
  <SYSTEM TYPE="Formulae" NAME="TypeFilter">$VOUCHERTYPENAME = "{largest_type}"</SYSTEM>
</TDLMESSAGE></TDL>
</DESC></BODY></ENVELOPE>"""

    t0 = time.time()
    try:
        raw2b = _fetch(phase2b_xml, timeout=180)
        elapsed = time.time() - t0
        root2b = _parse(raw2b)
        count = sum(1 for v in root2b.iter("VOUCHER") if len(v) > 0)
        print(f"  OK: {len(raw2b):,} bytes, {elapsed:.1f}s, {count} vouchers")
    except httpx.TimeoutException:
        print(f"  TIMEOUT after {time.time()-t0:.1f}s")
    except Exception as e:
        print(f"  ERROR: {e}")


# ======================================================================
# PHASE 2C — Alternative date filter (direct comparison, not $$ISBETWEEN)
# ======================================================================
print(f"\n{'='*60}")
print("PHASE 2C — Date filter with direct comparison (not $$ISBETWEEN)")
print("  Using: $DATE >= 20250401 AND $DATE <= 20250430")

phase2c_xml = f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>VouchersExport</ID></HEADER>
<BODY><DESC>
<STATICVARIABLES>
  <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
  <SVCURRENTCOMPANY>{COMPANY}</SVCURRENTCOMPANY>
</STATICVARIABLES>
<TDL><TDLMESSAGE>
  <COLLECTION NAME="VouchersExport" ISMODIFY="No">
    <TYPE>Voucher</TYPE>
    <FILTER>DateRangeFilter</FILTER>
    <FETCH>GUID, DATE</FETCH>
  </COLLECTION>
  <SYSTEM TYPE="Formulae" NAME="DateRangeFilter">$$InDateRange:$DATE:20250401:20250430</SYSTEM>
</TDLMESSAGE></TDL>
</DESC></BODY></ENVELOPE>"""

t0 = time.time()
try:
    raw2c = _fetch(phase2c_xml, timeout=30)
    elapsed = time.time() - t0
    root2c = _parse(raw2c)
    count = sum(1 for v in root2c.iter("VOUCHER") if len(v) > 0)
    print(f"  OK: {len(raw2c):,} bytes, {elapsed:.1f}s, {count} vouchers")
except httpx.TimeoutException:
    print(f"  TIMEOUT after {time.time()-t0:.1f}s")
except Exception as e:
    print(f"  ERROR: {e}")

# ======================================================================
# PHASE 2D — Try with $DATE comparison operators  
# ======================================================================
print(f"\n{'='*60}")
print("PHASE 2D — Date filter: $DATE >= 20250401 AND $DATE <= 20250430")

phase2d_xml = f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>VouchersExport</ID></HEADER>
<BODY><DESC>
<STATICVARIABLES>
  <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
  <SVCURRENTCOMPANY>{COMPANY}</SVCURRENTCOMPANY>
</STATICVARIABLES>
<TDL><TDLMESSAGE>
  <COLLECTION NAME="VouchersExport" ISMODIFY="No">
    <TYPE>Voucher</TYPE>
    <FILTER>DateRangeFilter</FILTER>
    <FETCH>GUID, DATE</FETCH>
  </COLLECTION>
  <SYSTEM TYPE="Formulae" NAME="DateRangeFilter">$DATE &gt;= $$Date:"20250401" AND $DATE &lt;= $$Date:"20250430"</SYSTEM>
</TDLMESSAGE></TDL>
</DESC></BODY></ENVELOPE>"""

t0 = time.time()
try:
    raw2d = _fetch(phase2d_xml, timeout=30)
    elapsed = time.time() - t0
    root2d = _parse(raw2d)
    count = sum(1 for v in root2d.iter("VOUCHER") if len(v) > 0)
    print(f"  OK: {len(raw2d):,} bytes, {elapsed:.1f}s, {count} vouchers")
except httpx.TimeoutException:
    print(f"  TIMEOUT after {time.time()-t0:.1f}s")
except Exception as e:
    print(f"  ERROR: {e}")

# ======================================================================
# PHASE 2E — Try $$ISBETWEEN with explicit date vars
# ======================================================================
print(f"\n{'='*60}")
print("PHASE 2E — $$ISBETWEEN with explicit date values (no SVFROMDATE/SVTODATE)")

phase2e_xml = f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>VouchersExport</ID></HEADER>
<BODY><DESC>
<STATICVARIABLES>
  <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
  <SVCURRENTCOMPANY>{COMPANY}</SVCURRENTCOMPANY>
</STATICVARIABLES>
<TDL><TDLMESSAGE>
  <COLLECTION NAME="VouchersExport" ISMODIFY="No">
    <TYPE>Voucher</TYPE>
    <FILTER>DateRangeFilter</FILTER>
    <FETCH>GUID, DATE</FETCH>
  </COLLECTION>
  <SYSTEM TYPE="Formulae" NAME="DateRangeFilter">$$IsBetWeen:$Date:$$Date:"20250401":$$Date:"20250430"</SYSTEM>
</TDLMESSAGE></TDL>
</DESC></BODY></ENVELOPE>"""

t0 = time.time()
try:
    raw2e = _fetch(phase2e_xml, timeout=30)
    elapsed = time.time() - t0
    root2e = _parse(raw2e)
    count = sum(1 for v in root2e.iter("VOUCHER") if len(v) > 0)
    print(f"  OK: {len(raw2e):,} bytes, {elapsed:.1f}s, {count} vouchers")
except httpx.TimeoutException:
    print(f"  TIMEOUT after {time.time()-t0:.1f}s")
except Exception as e:
    print(f"  ERROR: {e}")


print(f"\n{'='*60}")
print("ALL TESTS DONE")

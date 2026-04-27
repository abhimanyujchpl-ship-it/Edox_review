"""
Test: Tally Object-level fetch (not Collection).
TYPE=Object uses Tally's direct object lookup by REMOTEID/GUID,
which should be an indexed operation — NOT a full table scan.

Also tests: Day Book report export with SVFROMDATE/SVTODATE.
"""
import httpx
import time
from lxml import etree

TALLY_URL = "http://localhost:9000"
COMPANY = "Allozen Pharma Pvt Ltd BLR"

SAMPLE_GUID = "289f5595-b218-48b1-a9d8-69eb377c0abd-00023c4a"
SAMPLE_MASTERID = "146506"

def _fetch(xml, timeout=30):
    with httpx.Client(timeout=timeout) as client:
        resp = client.post(TALLY_URL, content=xml.encode("utf-8"),
                           headers={"Content-Type": "application/xml"})
        resp.raise_for_status()
        return resp.text

def _parse(raw):
    parser = etree.XMLParser(recover=True, huge_tree=True)
    return etree.fromstring(raw.encode("utf-8", errors="ignore"), parser=parser)


# ======================================================================
# Test 1: Object Export by REMOTEID
# ======================================================================
print("Test 1: TYPE=Object fetch by REMOTEID")
xml1 = f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Object</TYPE><SUBTYPE>Voucher</SUBTYPE></HEADER>
<BODY><DESC>
<STATICVARIABLES>
  <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
  <SVCURRENTCOMPANY>{COMPANY}</SVCURRENTCOMPANY>
</STATICVARIABLES>
</DESC>
<DATA><TALLYMESSAGE xmlns:UDF="TallyUDF">
  <VOUCHER REMOTEID="{SAMPLE_GUID}" ACTION="Get"/>
</TALLYMESSAGE></DATA>
</BODY></ENVELOPE>"""

t0 = time.time()
try:
    raw = _fetch(xml1, timeout=15)
    elapsed = time.time() - t0
    print(f"  Response: {len(raw):,} bytes in {elapsed:.1f}s")
    root = _parse(raw)
    vouchers = list(root.iter("VOUCHER"))
    print(f"  VOUCHER elements: {len(vouchers)}")
    if vouchers:
        v = vouchers[0]
        tags = sorted(set(c.tag for c in v))
        print(f"  Tags ({len(tags)}): {', '.join(tags[:20])}")
        party = v.find("PARTYLEDGERNAME")
        narr = v.find("NARRATION")
        has_le = len(list(v.iter("ALLLEDGERENTRIES.LIST"))) > 0 or len(list(v.iter("LEDGERENTRIES.LIST"))) > 0
        has_inv = len(list(v.iter("ALLINVENTORYENTRIES.LIST"))) > 0 or len(list(v.iter("INVENTORYENTRIES.LIST"))) > 0
        print(f"  PARTYLEDGERNAME: {party.text.strip() if party is not None and party.text else 'N/A'}")
        print(f"  NARRATION: {(narr.text.strip()[:80] + '...') if narr is not None and narr.text else 'N/A'}")
        print(f"  Ledger entries: {'YES' if has_le else 'NO'}")
        print(f"  Inventory entries: {'YES' if has_inv else 'NO'}")
        with open("test_object_voucher.xml", "w", encoding="utf-8") as f:
            f.write(etree.tostring(v, pretty_print=True, encoding="unicode"))
        print(f"  Saved to test_object_voucher.xml")
except httpx.TimeoutException:
    print(f"  TIMEOUT after {time.time()-t0:.1f}s")
except Exception as e:
    print(f"  ERROR after {time.time()-t0:.1f}s: {e}")


# ======================================================================
# Test 2: Object Export with MASTERID instead of REMOTEID
# ======================================================================
print("\nTest 2: TYPE=Object fetch by MASTERID")
xml2 = f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Object</TYPE><SUBTYPE>Voucher</SUBTYPE></HEADER>
<BODY><DESC>
<STATICVARIABLES>
  <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
  <SVCURRENTCOMPANY>{COMPANY}</SVCURRENTCOMPANY>
</STATICVARIABLES>
</DESC>
<DATA><TALLYMESSAGE xmlns:UDF="TallyUDF">
  <VOUCHER MASTERID="{SAMPLE_MASTERID}" ACTION="Get"/>
</TALLYMESSAGE></DATA>
</BODY></ENVELOPE>"""

t0 = time.time()
try:
    raw = _fetch(xml2, timeout=15)
    elapsed = time.time() - t0
    print(f"  Response: {len(raw):,} bytes in {elapsed:.1f}s")
    root = _parse(raw)
    vouchers = list(root.iter("VOUCHER"))
    print(f"  VOUCHER elements: {len(vouchers)}")
    if vouchers:
        v = vouchers[0]
        tags = sorted(set(c.tag for c in v))
        print(f"  Tags ({len(tags)}): {', '.join(tags[:20])}")
except httpx.TimeoutException:
    print(f"  TIMEOUT after {time.time()-t0:.1f}s")
except Exception as e:
    print(f"  ERROR after {time.time()-t0:.1f}s: {e}")


# ======================================================================
# Test 3: Object Export with VCHKEY
# ======================================================================
print("\nTest 3: TYPE=Object fetch by VCHKEY")
xml3 = f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Object</TYPE><SUBTYPE>Voucher</SUBTYPE></HEADER>
<BODY><DESC>
<STATICVARIABLES>
  <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
  <SVCURRENTCOMPANY>{COMPANY}</SVCURRENTCOMPANY>
</STATICVARIABLES>
</DESC>
<DATA><TALLYMESSAGE xmlns:UDF="TallyUDF">
  <VOUCHER VCHKEY="289f5595-b218-48b1-a9d8-69eb377c0abd-0000b2b3:00000008" ACTION="Get"/>
</TALLYMESSAGE></DATA>
</BODY></ENVELOPE>"""

t0 = time.time()
try:
    raw = _fetch(xml3, timeout=15)
    elapsed = time.time() - t0
    print(f"  Response: {len(raw):,} bytes in {elapsed:.1f}s")
    root = _parse(raw)
    vouchers = list(root.iter("VOUCHER"))
    print(f"  VOUCHER elements: {len(vouchers)}")
except httpx.TimeoutException:
    print(f"  TIMEOUT after {time.time()-t0:.1f}s")
except Exception as e:
    print(f"  ERROR after {time.time()-t0:.1f}s: {e}")


# ======================================================================
# Test 4: Day Book export (built-in Tally report, date-filtered)
# ======================================================================
print("\nTest 4: Day Book export (1 week: 1-7 April 2025)")
xml4 = f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Data</TYPE><ID>Day Book</ID></HEADER>
<BODY><DESC>
<STATICVARIABLES>
  <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
  <SVCURRENTCOMPANY>{COMPANY}</SVCURRENTCOMPANY>
  <SVFROMDATE>20250401</SVFROMDATE>
  <SVTODATE>20250407</SVTODATE>
  <EXPLODEFLAG>Yes</EXPLODEFLAG>
</STATICVARIABLES>
</DESC></BODY></ENVELOPE>"""

t0 = time.time()
try:
    raw = _fetch(xml4, timeout=60)
    elapsed = time.time() - t0
    print(f"  Response: {len(raw):,} bytes in {elapsed:.1f}s")
    root = _parse(raw)
    vouchers = list(root.iter("VOUCHER"))
    print(f"  VOUCHER elements: {len(vouchers)}")
    if vouchers:
        v = vouchers[0]
        tags = sorted(set(c.tag for c in v))
        print(f"  Tags ({len(tags)}): {', '.join(tags[:20])}")
        party = v.find("PARTYLEDGERNAME")
        has_le = len(list(v.iter("ALLLEDGERENTRIES.LIST"))) > 0 or len(list(v.iter("LEDGERENTRIES.LIST"))) > 0
        print(f"  PARTYLEDGERNAME: {party.text.strip() if party is not None and party.text else 'N/A'}")
        print(f"  Ledger entries: {'YES' if has_le else 'NO'}")
except httpx.TimeoutException:
    print(f"  TIMEOUT after {time.time()-t0:.1f}s")
except Exception as e:
    print(f"  ERROR after {time.time()-t0:.1f}s: {e}")

# ======================================================================
# Test 5: Quick connectivity check (after all tests)
# ======================================================================
print("\nTest 5: Quick ping")
xml5 = f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Data</TYPE><ID>List of Companies</ID></HEADER>
<BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT></STATICVARIABLES></DESC></BODY></ENVELOPE>"""

t0 = time.time()
try:
    raw = _fetch(xml5, timeout=10)
    print(f"  OK: {len(raw)} bytes in {time.time()-t0:.1f}s")
except Exception as e:
    print(f"  FAIL: {e}")

print("\nAll tests done!")

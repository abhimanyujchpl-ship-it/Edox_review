"""Direct Tally speed benchmark — tests multiple approaches."""
import time
import httpx

BASE = "http://localhost:9000"
COMPANY = "Allozen Pharma Pvt Ltd BLR"
TIMEOUT = 300

def send(label, xml):
    print(f"\n{'='*60}")
    print(f"TEST: {label}")
    print(f"{'='*60}")
    t0 = time.time()
    try:
        with httpx.Client(timeout=TIMEOUT) as client:
            resp = client.post(BASE, content=xml.encode("utf-8"),
                               headers={"Content-Type": "application/xml"})
        elapsed = time.time() - t0
        size = len(resp.text)
        tag = "<VOUCHER "
        count = resp.text.count(tag)
        print(f"  OK: {size:,} bytes, {count} vouchers, {elapsed:.1f}s")
        if count == 0:
            print(f"  First 300 chars: {resp.text[:300]}")
        return count, elapsed
    except Exception as e:
        elapsed = time.time() - t0
        print(f"  FAILED after {elapsed:.1f}s: {type(e).__name__}: {e}")
        return -1, elapsed


# Test 1: Day Book - 1 week
send("Day Book (Apr 1-7, 2025)", f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Data</TYPE><ID>Day Book</ID></HEADER>
<BODY><DESC><STATICVARIABLES>
<SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
<SVCURRENTCOMPANY>{COMPANY}</SVCURRENTCOMPANY>
<SVFROMDATE>20250401</SVFROMDATE>
<SVTODATE>20250407</SVTODATE>
</STATICVARIABLES></DESC></BODY></ENVELOPE>""")

# Test 2: Minimal TDL Collection - 1 week, only essential fields
send("TDL Collection MINIMAL (Apr 1-7, 2025)", f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>VchMin</ID></HEADER>
<BODY><DESC>
<STATICVARIABLES>
  <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
  <SVCURRENTCOMPANY>{COMPANY}</SVCURRENTCOMPANY>
  <SVFROMDATE>20250401</SVFROMDATE>
  <SVTODATE>20250407</SVTODATE>
</STATICVARIABLES>
<TDL><TDLMESSAGE>
  <COLLECTION NAME="VchMin" ISMODIFY="No">
    <TYPE>Voucher</TYPE>
    <FETCH>GUID, DATE, VOUCHERTYPENAME, VOUCHERNUMBER, PARTYLEDGERNAME, NARRATION, ISCANCELLED,
      ALLLEDGERENTRIES.LEDGERNAME, ALLLEDGERENTRIES.AMOUNT</FETCH>
  </COLLECTION>
</TDLMESSAGE></TDL>
</DESC></BODY></ENVELOPE>""")

# Test 3: Voucher Register - 1 week (the old way)
send("Voucher Register (Apr 1-7, 2025)", f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Data</TYPE><ID>Voucher Register</ID></HEADER>
<BODY><DESC><STATICVARIABLES>
<SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
<SVCURRENTCOMPANY>{COMPANY}</SVCURRENTCOMPANY>
<SVFROMDATE>20250401</SVFROMDATE>
<SVTODATE>20250407</SVTODATE>
</STATICVARIABLES></DESC></BODY></ENVELOPE>""")

print("\n\nAll tests complete!")

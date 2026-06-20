"""Test both approaches to find the working + fast one.
Results written to test_approach_results.txt"""
import time, re
import httpx

TALLY = "http://localhost:9000"
COMPANY = "Allozen Pharma Pvt Ltd BLR"
OUT = "test_approach_results.txt"

def log(msg):
    print(msg)
    with open(OUT, "a") as f:
        f.write(msg + "\n")

with open(OUT, "w") as f:
    f.write(f"Test started at {time.strftime('%H:%M:%S')}\n\n")

# ============================================================
# Test 1: Voucher Register (legacy report) for 1 week
# This uses Tally's NATIVE date scoping, NOT TDL filter
# ============================================================
log("=== TEST 1: Voucher Register for Apr 1-7, 2025 ===")
t0 = time.time()
try:
    xml = f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export Data</TALLYREQUEST></HEADER>
<BODY><EXPORTDATA><REQUESTDESC>
<REPORTNAME>Voucher Register</REPORTNAME>
<STATICVARIABLES>
<SVCURRENTCOMPANY>{COMPANY}</SVCURRENTCOMPANY>
<SVFROMDATE>20250401</SVFROMDATE>
<SVTODATE>20250407</SVTODATE>
<SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
</STATICVARIABLES>
</REQUESTDESC></EXPORTDATA></BODY></ENVELOPE>"""
    r = httpx.post(TALLY, content=xml.encode(), headers={"Content-Type": "application/xml"}, timeout=300)
    t = time.time() - t0
    vc = r.text.count("<VOUCHER ")
    log(f"  {t:.1f}s | {len(r.text):,} bytes | {vc} vouchers")
    if vc > 0:
        dates = re.findall(r'<DATE[^>]*>(\d{8})</DATE>', r.text[:500000])
        unique = sorted(set(dates))
        log(f"  Dates found: {unique[:20]}")
        # Show first voucher snippet
        idx = r.text.find("<VOUCHER ")
        if idx > 0:
            log(f"  First voucher snippet: {r.text[idx:idx+500]}")
    elif len(r.text) < 5000:
        log(f"  Response: {r.text[:3000]}")
except Exception as e:
    log(f"  FAIL {time.time()-t0:.1f}s: {e}")

# ============================================================
# Test 2: Voucher Register for full April 2025
# ============================================================
log("\n=== TEST 2: Voucher Register for Apr 1-30, 2025 ===")
t0 = time.time()
try:
    xml = f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export Data</TALLYREQUEST></HEADER>
<BODY><EXPORTDATA><REQUESTDESC>
<REPORTNAME>Voucher Register</REPORTNAME>
<STATICVARIABLES>
<SVCURRENTCOMPANY>{COMPANY}</SVCURRENTCOMPANY>
<SVFROMDATE>20250401</SVFROMDATE>
<SVTODATE>20250430</SVTODATE>
<SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
</STATICVARIABLES>
</REQUESTDESC></EXPORTDATA></BODY></ENVELOPE>"""
    r = httpx.post(TALLY, content=xml.encode(), headers={"Content-Type": "application/xml"}, timeout=300)
    t = time.time() - t0
    vc = r.text.count("<VOUCHER ")
    log(f"  {t:.1f}s | {len(r.text):,} bytes | {vc} vouchers")
    if vc > 0:
        dates = re.findall(r'<DATE[^>]*>(\d{8})</DATE>', r.text[:500000])
        unique = sorted(set(dates))
        log(f"  Dates found: {unique[:20]}")
except Exception as e:
    log(f"  FAIL {time.time()-t0:.1f}s: {e}")

# ============================================================
# Test 3: TDL Collection GUID+DATE only (minimal, no sub-objects)
# This should be fast since no ledger/inventory entries
# ============================================================
log("\n=== TEST 3: TDL unfiltered, GUID+DATE only ===")
t0 = time.time()
try:
    xml = f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>VC</ID></HEADER>
<BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
<SVCURRENTCOMPANY>{COMPANY}</SVCURRENTCOMPANY></STATICVARIABLES>
<TDL><TDLMESSAGE>
<COLLECTION NAME="VC"><TYPE>Voucher</TYPE>
<FETCH>GUID,DATE,VOUCHERTYPENAME,VOUCHERNUMBER</FETCH></COLLECTION>
</TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>"""
    r = httpx.post(TALLY, content=xml.encode(), headers={"Content-Type": "application/xml"}, timeout=120)
    t = time.time() - t0
    vc = r.text.count("<VOUCHER ")
    log(f"  {t:.1f}s | {len(r.text):,} bytes | {vc} vouchers")
    if vc > 0:
        dates = re.findall(r'<DATE[^>]*>(\d{8})</DATE>', r.text[:2000000])
        unique = sorted(set(dates))
        log(f"  Unique dates: {len(unique)}")
        log(f"  Date range: {unique[0]} to {unique[-1]}")
        # Count vouchers per month for April 2025
        apr_count = sum(1 for d in dates if d.startswith("202504"))
        log(f"  Vouchers in Apr 2025: {apr_count}")
except Exception as e:
    log(f"  FAIL {time.time()-t0:.1f}s: {e}")

log(f"\nDone at {time.strftime('%H:%M:%S')}")

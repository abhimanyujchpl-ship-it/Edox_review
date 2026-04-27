"""Quick focused tests for TDL date filter.
Each test fetches minimal data to check if the filter works."""
import time, re
import httpx

TALLY = "http://localhost:9000"
COMPANY = "Allozen Pharma Pvt Ltd BLR"

def send(label, xml, timeout=60):
    print(f"\n--- {label} ---")
    t0 = time.time()
    try:
        r = httpx.post(TALLY, content=xml.encode(), headers={"Content-Type": "application/xml"}, timeout=timeout)
        t = time.time() - t0
        vc = r.text.count("<VOUCHER ") + r.text.count("<VOUCHER>")
        print(f"  {t:.1f}s | {len(r.text):,} bytes | {vc} vouchers")
        if vc > 0:
            dates = re.findall(r'<DATE[^>]*>(\d{8})</DATE>', r.text[:500000])
            unique = sorted(set(dates))
            print(f"  Dates: {unique[:10]}")
        if len(r.text) < 3000:
            print(f"  XML: {r.text[:2500]}")
        return vc
    except Exception as e:
        print(f"  FAIL {time.time()-t0:.1f}s: {e}")
        return -1

# -------- Test 1: VoucherTypeName filter (non-date) --------
# If this returns 0 too, the issue is NOT specifically with date filtering
send("Filter: VoucherTypeName = Payment", f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>VC</ID></HEADER>
<BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
<SVCURRENTCOMPANY>{COMPANY}</SVCURRENTCOMPANY></STATICVARIABLES>
<TDL><TDLMESSAGE>
<COLLECTION NAME="VC"><TYPE>Voucher</TYPE>
<FILTER>TypeFilter</FILTER>
<FETCH>GUID,DATE,VOUCHERTYPENAME</FETCH></COLLECTION>
<SYSTEM TYPE="Formulae" NAME="TypeFilter">$VoucherTypeName = "Payment"</SYSTEM>
</TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>""")

# -------- Test 2: Try $VoucherDate instead of $DATE --------
send("Filter: $$IsBetween:$VoucherDate:20250401:20250430", f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>VC</ID></HEADER>
<BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
<SVCURRENTCOMPANY>{COMPANY}</SVCURRENTCOMPANY></STATICVARIABLES>
<TDL><TDLMESSAGE>
<COLLECTION NAME="VC"><TYPE>Voucher</TYPE>
<FILTER>DateRange</FILTER>
<FETCH>GUID,DATE,VOUCHERTYPENAME</FETCH></COLLECTION>
<SYSTEM TYPE="Formulae" NAME="DateRange">$$IsBetween:$VoucherDate:20250401:20250430</SYSTEM>
</TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>""")

# -------- Test 3: ChildOf with date scope --------
send("ChildOf Payment + SVFROMDATE/SVTODATE", f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>VC</ID></HEADER>
<BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
<SVCURRENTCOMPANY>{COMPANY}</SVCURRENTCOMPANY>
<SVFROMDATE>20250401</SVFROMDATE>
<SVTODATE>20250430</SVTODATE></STATICVARIABLES>
<TDL><TDLMESSAGE>
<COLLECTION NAME="VC"><TYPE>Voucher : VoucherType</TYPE>
<CHILDOF>Payment</CHILDOF>
<FETCH>GUID,DATE,VOUCHERTYPENAME</FETCH></COLLECTION>
</TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>""")

# -------- Test 4: Period-scoped only (no filter, no childof) --------
# If SVFROMDATE/SVTODATE alone can limit the result...
send("Period-scoped SVFROMDATE/SVTODATE only (no filter)", f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>VC</ID></HEADER>
<BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
<SVCURRENTCOMPANY>{COMPANY}</SVCURRENTCOMPANY>
<SVFROMDATE>20250401</SVFROMDATE>
<SVTODATE>20250430</SVTODATE></STATICVARIABLES>
<TDL><TDLMESSAGE>
<COLLECTION NAME="VC"><TYPE>Voucher</TYPE>
<FETCH>GUID,DATE,VOUCHERTYPENAME</FETCH></COLLECTION>
</TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>""", timeout=120)

# -------- Test 5: Native Voucher Register (legacy) for 1 week --------
send("Voucher Register (legacy) Apr 1-7", f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export Data</TALLYREQUEST></HEADER>
<BODY><EXPORTDATA><REQUESTDESC>
<REPORTNAME>Voucher Register</REPORTNAME>
<STATICVARIABLES>
<SVCURRENTCOMPANY>{COMPANY}</SVCURRENTCOMPANY>
<SVFROMDATE>20250401</SVFROMDATE>
<SVTODATE>20250407</SVTODATE>
<SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
</STATICVARIABLES>
</REQUESTDESC></EXPORTDATA></BODY></ENVELOPE>""", timeout=120)

# -------- Test 6: Unfiltered with FETCH only GUID (minimal), count --------
send("Unfiltered (count check, GUID+DATE only)", f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>VC</ID></HEADER>
<BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
<SVCURRENTCOMPANY>{COMPANY}</SVCURRENTCOMPANY></STATICVARIABLES>
<TDL><TDLMESSAGE>
<COLLECTION NAME="VC"><TYPE>Voucher</TYPE>
<FETCH>GUID,DATE</FETCH></COLLECTION>
</TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>""", timeout=120)

print("\n\nDONE!")

"""Test the date filter ONLY — we already know unfiltered returns 28K vouchers.
Instead of fetching all vouchers again, test specific filter approaches with a SMALL result."""
import time, re
import httpx

TALLY = "http://localhost:9000"
COMPANY = "Allozen Pharma Pvt Ltd BLR"

def send(label, xml, timeout=120):
    print(f"\n--- {label} ---")
    t0 = time.time()
    try:
        r = httpx.post(TALLY, content=xml.encode(), headers={"Content-Type": "application/xml"}, timeout=timeout)
        t = time.time() - t0
        vc = r.text.count("<VOUCHER ")
        if vc == 0:
            vc = r.text.count("<VOUCHER>")
        print(f"  {t:.1f}s | {len(r.text):,} bytes | {vc} vouchers")
        if vc > 0:
            dates = re.findall(r'<DATE[^>]*>(\d{8})</DATE>', r.text[:500000])
            unique = sorted(set(dates))
            print(f"  Dates: {unique[:5]}...{unique[-5:]}")
        elif len(r.text) < 2000:
            # Show trimmed response for debugging
            print(f"  (empty response)")
        return vc
    except Exception as e:
        print(f"  FAIL {time.time()-t0:.1f}s: {e}")
        return -1

# We know the data spans 2019-2026 (company range)
# We know 28,778 vouchers exist when unfiltered

# Test A: $$ISBETWEEN with hardcoded date strings (entire range)
send("ISBETWEEN hardcoded 20190401:20260331", f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>VC</ID></HEADER>
<BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
<SVCURRENTCOMPANY>{COMPANY}</SVCURRENTCOMPANY></STATICVARIABLES>
<TDL><TDLMESSAGE>
<COLLECTION NAME="VC"><TYPE>Voucher</TYPE>
<FILTER>DateRange</FILTER>
<FETCH>GUID,DATE,VOUCHERTYPENAME</FETCH></COLLECTION>
<SYSTEM TYPE="Formulae" NAME="DateRange">$$ISBETWEEN:$DATE:20190401:20260331</SYSTEM>
</TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>""")

# Test B: $$INBETWEEN with $$Date function
send("ISBETWEEN with $$Date func", f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>VC</ID></HEADER>
<BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
<SVCURRENTCOMPANY>{COMPANY}</SVCURRENTCOMPANY></STATICVARIABLES>
<TDL><TDLMESSAGE>
<COLLECTION NAME="VC"><TYPE>Voucher</TYPE>
<FILTER>DateRange</FILTER>
<FETCH>GUID,DATE,VOUCHERTYPENAME</FETCH></COLLECTION>
<SYSTEM TYPE="Formulae" NAME="DateRange">$$ISBETWEEN:$DATE:$$Date:"01-Apr-2025":$$Date:"30-Apr-2025"</SYSTEM>
</TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>""")

# Test C: Using ##SV refs
send("ISBETWEEN with ##SVFROMDATE", f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>VC</ID></HEADER>
<BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
<SVCURRENTCOMPANY>{COMPANY}</SVCURRENTCOMPANY>
<SVFROMDATE>20250401</SVFROMDATE>
<SVTODATE>20250430</SVTODATE></STATICVARIABLES>
<TDL><TDLMESSAGE>
<COLLECTION NAME="VC"><TYPE>Voucher</TYPE>
<FILTER>DateRange</FILTER>
<FETCH>GUID,DATE,VOUCHERTYPENAME</FETCH></COLLECTION>
<SYSTEM TYPE="Formulae" NAME="DateRange">$$ISBETWEEN:$DATE:##SVFROMDATE:##SVTODATE</SYSTEM>
</TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>""")

# Test D: FILTER vs FILTERS attribute name
send("Using FILTERS (plural)", f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>VC</ID></HEADER>
<BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
<SVCURRENTCOMPANY>{COMPANY}</SVCURRENTCOMPANY>
<SVFROMDATE>20250401</SVFROMDATE>
<SVTODATE>20250430</SVTODATE></STATICVARIABLES>
<TDL><TDLMESSAGE>
<COLLECTION NAME="VC"><TYPE>Voucher</TYPE>
<FILTERS>DateRange</FILTERS>
<FETCH>GUID,DATE,VOUCHERTYPENAME</FETCH></COLLECTION>
<SYSTEM TYPE="Formulae" NAME="DateRange">$$ISBETWEEN:$DATE:##SVFROMDATE:##SVTODATE</SYSTEM>
</TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>""")

# Test E: No explicit filter, just rely on SVFROMDATE/SVTODATE period scoping
# TallyPrime should limit the "current period" view
send("Period-scoped only (no FILTER)", f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>VC</ID></HEADER>
<BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
<SVCURRENTCOMPANY>{COMPANY}</SVCURRENTCOMPANY>
<SVFROMDATE>20250401</SVFROMDATE>
<SVTODATE>20260331</SVTODATE></STATICVARIABLES>
<TDL><TDLMESSAGE>
<COLLECTION NAME="VC"><TYPE>Voucher</TYPE>
<FETCH>GUID,DATE,VOUCHERTYPENAME</FETCH></COLLECTION>
</TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>""", timeout=300)

print("\n\nDONE!")

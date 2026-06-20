"""Test different date field names and filter syntaxes for TDL Collection vouchers."""
import time, re, sys
import httpx

TALLY = "http://localhost:9000"
COMPANY = "Allozen Pharma Pvt Ltd BLR"

def send(label, xml, timeout=60):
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
        elif len(r.text) < 3000:
            print(f"  Response: {r.text[:2000]}")
        return vc
    except Exception as e:
        print(f"  FAIL {time.time()-t0:.1f}s: {e}")
        return -1

# Test 1: Fetch 1 voucher to see actual field names
print("=== Step 1: Check actual voucher XML structure ===")
send("Fetch first voucher (no filter, NATIVEMETHOD)", f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>VC</ID></HEADER>
<BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
<SVCURRENTCOMPANY>{COMPANY}</SVCURRENTCOMPANY></STATICVARIABLES>
<TDL><TDLMESSAGE>
<COLLECTION NAME="VC"><TYPE>Voucher</TYPE>
<NATIVEMETHOD>*</NATIVEMETHOD></COLLECTION>
</TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>""", timeout=300)

# Test 2: Check if $VoucherDate works
print("\n=== Step 2: Try different date field references ===")

send("$VoucherDate", f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>VC</ID></HEADER>
<BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
<SVCURRENTCOMPANY>{COMPANY}</SVCURRENTCOMPANY></STATICVARIABLES>
<TDL><TDLMESSAGE>
<COLLECTION NAME="VC"><TYPE>Voucher</TYPE>
<FILTER>DateRange</FILTER>
<FETCH>GUID,DATE,VOUCHERTYPENAME</FETCH></COLLECTION>
<SYSTEM TYPE="Formulae" NAME="DateRange">$$ISBETWEEN:$VoucherDate:20250401:20250430</SYSTEM>
</TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>""")

send("$Date (lowercase)", f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>VC</ID></HEADER>
<BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
<SVCURRENTCOMPANY>{COMPANY}</SVCURRENTCOMPANY></STATICVARIABLES>
<TDL><TDLMESSAGE>
<COLLECTION NAME="VC"><TYPE>Voucher</TYPE>
<FILTER>DateRange</FILTER>
<FETCH>GUID,DATE,VOUCHERTYPENAME</FETCH></COLLECTION>
<SYSTEM TYPE="Formulae" NAME="DateRange">$$InBetween:$Date:20250401:20250430</SYSTEM>
</TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>""")

# Test 3: Use BELONGS-TO approach (different Tally filter syntax)
print("\n=== Step 3: Alternative filter approaches ===")

send("AND check: VoucherTypeName under Sales", f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>VC</ID></HEADER>
<BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
<SVCURRENTCOMPANY>{COMPANY}</SVCURRENTCOMPANY></STATICVARIABLES>
<TDL><TDLMESSAGE>
<COLLECTION NAME="VC"><TYPE>Voucher</TYPE>
<FILTER>TypeFilter</FILTER>
<FETCH>GUID,DATE,VOUCHERTYPENAME,AMOUNT</FETCH></COLLECTION>
<SYSTEM TYPE="Formulae" NAME="TypeFilter">$VOUCHERTYPENAME = "Payment"</SYSTEM>
</TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>""")

send("Date comparison: $DATE >= 20250401", f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>VC</ID></HEADER>
<BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
<SVCURRENTCOMPANY>{COMPANY}</SVCURRENTCOMPANY></STATICVARIABLES>
<TDL><TDLMESSAGE>
<COLLECTION NAME="VC"><TYPE>Voucher</TYPE>
<FILTER>DateRange</FILTER>
<FETCH>GUID,DATE,VOUCHERTYPENAME</FETCH></COLLECTION>
<SYSTEM TYPE="Formulae" NAME="DateRange">$DATE &gt;= 20250401 AND $DATE &lt;= 20250430</SYSTEM>
</TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>""")

# Test 4: Use CHILDOF approach on Voucher Type
send("CHILDOF Payment (built-in filter)", f"""<ENVELOPE>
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

# Test 5: Try the native Tally report-style export (not custom TDL Collection)
print("\n=== Step 4: Native voucher export (Day Book) ===")

send("Export Vouchers (native)", f"""<ENVELOPE>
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

print("\n\nDONE!")

"""Test ONE approach at a time — pass test number as arg."""
import sys, time, httpx

TALLY = "http://localhost:9000"
COMPANY = "Allozen Pharma Pvt Ltd BLR"

def send(label, xml, timeout=120):
    print(f"\n--- {label} ---")
    t0 = time.time()
    try:
        r = httpx.post(TALLY, content=xml.encode(), headers={"Content-Type": "application/xml"}, timeout=timeout)
        t = time.time() - t0
        vc = r.text.count("<VOUCHER ")
        print(f"  {t:.1f}s | {len(r.text):,} bytes | {vc} vouchers")
        if vc == 0 and len(r.text) < 2000:
            print(f"  {r.text[:1500]}")
        elif vc > 0:
            # Show first voucher date
            import re
            dates = re.findall(r'<DATE[^>]*>(\d{8})</DATE>', r.text[:50000])
            unique = sorted(set(dates))
            print(f"  Date range in response: {unique[:3]}...{unique[-3:]} ({len(unique)} unique dates)")
        return vc
    except Exception as e:
        print(f"  FAIL {time.time()-t0:.1f}s: {e}")
        return -1

test = int(sys.argv[1]) if len(sys.argv) > 1 else 0

if test == 1:
    # SVFROMDATE/SVTODATE WITHOUT explicit filter
    send("SVFROMDATE only (no FILTER)", f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>VC</ID></HEADER>
<BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
<SVCURRENTCOMPANY>{COMPANY}</SVCURRENTCOMPANY>
<SVFROMDATE>20250401</SVFROMDATE>
<SVTODATE>20250430</SVTODATE></STATICVARIABLES>
<TDL><TDLMESSAGE>
<COLLECTION NAME="VC"><TYPE>Voucher</TYPE>
<FETCH>GUID,DATE,VOUCHERTYPENAME</FETCH></COLLECTION>
</TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>""")

elif test == 2:
    # Different filter syntax: use FILTERS (plural) vs FILTER
    send("FILTERS plural + ##SV vars", f"""<ENVELOPE>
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

elif test == 3:
    # Use NATIVEMETHOD  
    send("NATIVEMETHOD approach", f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>VC</ID></HEADER>
<BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
<SVCURRENTCOMPANY>{COMPANY}</SVCURRENTCOMPANY>
<SVFROMDATE>20250401</SVFROMDATE>
<SVTODATE>20250430</SVTODATE></STATICVARIABLES>
<TDL><TDLMESSAGE>
<COLLECTION NAME="VC"><TYPE>Voucher</TYPE>
<NATIVEMETHOD>Simple Vouchers</NATIVEMETHOD>
<FETCH>GUID,DATE,VOUCHERTYPENAME</FETCH></COLLECTION>
</TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>""")

elif test == 4:
    # Use FILTER with $VoucherDate 
    send("$$ISBETWEEN with $VoucherDate", f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>VC</ID></HEADER>
<BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
<SVCURRENTCOMPANY>{COMPANY}</SVCURRENTCOMPANY>
<SVFROMDATE>20250401</SVFROMDATE>
<SVTODATE>20250430</SVTODATE></STATICVARIABLES>
<TDL><TDLMESSAGE>
<COLLECTION NAME="VC"><TYPE>Voucher</TYPE>
<FILTER>DateRange</FILTER>
<FETCH>GUID,DATE,VOUCHERTYPENAME</FETCH></COLLECTION>
<SYSTEM TYPE="Formulae" NAME="DateRange">$$ISBETWEEN:$VoucherDate:##SVFROMDATE:##SVTODATE</SYSTEM>
</TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>""")

elif test == 5:
    # Day Book report (legacy, respects period)
    send("Day Book report (Apr 1-7)", f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Data</TYPE><ID>Day Book</ID></HEADER>
<BODY><DESC><STATICVARIABLES>
<SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
<SVCURRENTCOMPANY>{COMPANY}</SVCURRENTCOMPANY>
<SVFROMDATE>20250401</SVFROMDATE>
<SVTODATE>20250407</SVTODATE>
</STATICVARIABLES></DESC></BODY></ENVELOPE>""")

elif test == 6:
    # CHILDOF approach - fetch by voucher type
    send("Payment type only (no date filter)", f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>VC</ID></HEADER>
<BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
<SVCURRENTCOMPANY>{COMPANY}</SVCURRENTCOMPANY></STATICVARIABLES>
<TDL><TDLMESSAGE>
<COLLECTION NAME="VC"><TYPE>Voucher : VoucherType</TYPE>
<CHILDOF>Payment</CHILDOF>
<FETCH>GUID,DATE,VOUCHERTYPENAME</FETCH></COLLECTION>
</TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>""")

elif test == 7:
    # CHILDOF with date filter
    send("Payment type + $$ISBETWEEN", f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>VC</ID></HEADER>
<BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
<SVCURRENTCOMPANY>{COMPANY}</SVCURRENTCOMPANY>
<SVFROMDATE>20250401</SVFROMDATE>
<SVTODATE>20250430</SVTODATE></STATICVARIABLES>
<TDL><TDLMESSAGE>
<COLLECTION NAME="VC"><TYPE>Voucher : VoucherType</TYPE>
<CHILDOF>Payment</CHILDOF>
<FILTER>DateRange</FILTER>
<FETCH>GUID,DATE,VOUCHERTYPENAME</FETCH></COLLECTION>
<SYSTEM TYPE="Formulae" NAME="DateRange">$$ISBETWEEN:$DATE:##SVFROMDATE:##SVTODATE</SYSTEM>
</TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>""")

else:
    print("Usage: python test_single_filter.py <1-7>")
    print("  1 = SVFROMDATE only (no filter)")
    print("  2 = FILTERS + ##SV vars")
    print("  3 = NATIVEMETHOD")
    print("  4 = $VoucherDate")
    print("  5 = Day Book report 1 week")
    print("  6 = Payment type only (no date)")
    print("  7 = Payment type + date filter")

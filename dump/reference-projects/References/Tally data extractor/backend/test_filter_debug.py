"""Test: explore why no-filter returns 28K vouchers but filters return 0."""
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
            vc2 = r.text.count("<VOUCHER>")
            vc = vc2
        print(f"  {t:.1f}s | {len(r.text):,} bytes | {vc} vouchers")
        if vc > 0:
            dates = re.findall(r'<DATE[^>]*>(\d{8})</DATE>', r.text[:200000])
            unique = sorted(set(dates))
            print(f"  Dates: {unique[:5]} ... {unique[-5:]} ({len(unique)} unique)")
            vtypes = re.findall(r'<VOUCHERTYPENAME>([^<]+)</VOUCHERTYPENAME>', r.text[:200000])
            from collections import Counter
            ctr = Counter(vtypes)
            print(f"  Types: {dict(ctr.most_common(10))}")
        elif len(r.text) < 2000:
            print(f"  Response: {r.text[:1500]}")
        return vc, r.text
    except Exception as e:
        print(f"  FAIL {time.time()-t0:.1f}s: {e}")
        return -1, ""

# 1. No filter at all - this should return 28K vouchers
print("="*60)
print("Test 1: No filter, no dates (should return all vouchers)")
vc1, xml1 = send("All vouchers unfiltered", f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>VC</ID></HEADER>
<BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
<SVCURRENTCOMPANY>{COMPANY}</SVCURRENTCOMPANY></STATICVARIABLES>
<TDL><TDLMESSAGE>
<COLLECTION NAME="VC"><TYPE>Voucher</TYPE>
<FETCH>GUID,DATE,VOUCHERTYPENAME</FETCH></COLLECTION>
</TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>""", timeout=300)

if vc1 > 0:
    # 2. With $$ISBETWEEN covering the ENTIRE date range
    print("\n" + "="*60)
    print("Test 2: $$ISBETWEEN covering ALL dates found above")
    
    # Parse all dates to find actual range
    dates = re.findall(r'<DATE[^>]*>(\d{8})</DATE>', xml1[:5000000])
    if dates:
        min_date = min(dates)
        max_date = max(dates)
        print(f"  Actual date range: {min_date} - {max_date}")
        
        send(f"$$ISBETWEEN {min_date} to {max_date}", f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>VC</ID></HEADER>
<BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
<SVCURRENTCOMPANY>{COMPANY}</SVCURRENTCOMPANY>
<SVFROMDATE>{min_date}</SVFROMDATE>
<SVTODATE>{max_date}</SVTODATE></STATICVARIABLES>
<TDL><TDLMESSAGE>
<COLLECTION NAME="VC"><TYPE>Voucher</TYPE>
<FILTER>DateRange</FILTER>
<FETCH>GUID,DATE,VOUCHERTYPENAME</FETCH></COLLECTION>
<SYSTEM TYPE="Formulae" NAME="DateRange">$$ISBETWEEN:$DATE:##SVFROMDATE:##SVTODATE</SYSTEM>
</TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>""")

    # 3. Try with hardcoded dates in filter
    print("\n" + "="*60)
    print("Test 3: Hardcoded dates in $$ISBETWEEN")
    send(f"$$ISBETWEEN hardcoded {min_date}:{max_date}", f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>VC</ID></HEADER>
<BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
<SVCURRENTCOMPANY>{COMPANY}</SVCURRENTCOMPANY></STATICVARIABLES>
<TDL><TDLMESSAGE>
<COLLECTION NAME="VC"><TYPE>Voucher</TYPE>
<FILTER>DateRange</FILTER>
<FETCH>GUID,DATE,VOUCHERTYPENAME</FETCH></COLLECTION>
<SYSTEM TYPE="Formulae" NAME="DateRange">$$ISBETWEEN:$DATE:{min_date}:{max_date}</SYSTEM>
</TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>""")

    # 4. Check if using VoucherDate works
    print("\n" + "="*60)
    print("Test 4: $VoucherDate with $$ISBETWEEN")
    send(f"$VoucherDate $$ISBETWEEN", f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>VC</ID></HEADER>
<BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
<SVCURRENTCOMPANY>{COMPANY}</SVCURRENTCOMPANY>
<SVFROMDATE>{min_date}</SVFROMDATE>
<SVTODATE>{max_date}</SVTODATE></STATICVARIABLES>
<TDL><TDLMESSAGE>
<COLLECTION NAME="VC"><TYPE>Voucher</TYPE>
<FILTER>DateRange</FILTER>
<FETCH>GUID,DATE,VOUCHERTYPENAME</FETCH></COLLECTION>
<SYSTEM TYPE="Formulae" NAME="DateRange">$$ISBETWEEN:$VoucherDate:##SVFROMDATE:##SVTODATE</SYSTEM>
</TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>""")

else:
    print("\nNo vouchers found at all! Tally may not have data loaded.")

print("\n\nDONE!")

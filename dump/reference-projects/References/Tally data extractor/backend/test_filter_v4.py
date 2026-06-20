"""Simple sequential filter tests - output to file for clean reading."""
import time, re
import httpx

TALLY = "http://localhost:9000"
COMPANY = "Allozen Pharma Pvt Ltd BLR"
OUTFILE = "test_filter_results.txt"

def send(label, xml, timeout=60):
    line = f"\n--- {label} ---\n"
    print(line.strip())
    t0 = time.time()
    try:
        r = httpx.post(TALLY, content=xml.encode(), headers={"Content-Type": "application/xml"}, timeout=timeout)
        t = time.time() - t0
        vc = r.text.count("<VOUCHER ") + r.text.count("<VOUCHER>")
        result = f"  {t:.1f}s | {len(r.text):,} bytes | {vc} vouchers\n"
        if vc > 0:
            dates = re.findall(r'<DATE[^>]*>(\d{8})</DATE>', r.text[:500000])
            unique = sorted(set(dates))
            result += f"  Dates: {unique[:10]}\n"
        if len(r.text) < 3000:
            result += f"  XML: {r.text[:2500]}\n"
        print(result.strip())
        with open(OUTFILE, "a") as f:
            f.write(line + result)
        return vc
    except Exception as e:
        result = f"  FAIL {time.time()-t0:.1f}s: {e}\n"
        print(result.strip())
        with open(OUTFILE, "a") as f:
            f.write(line + result)
        return -1

# Clear output file
with open(OUTFILE, "w") as f:
    f.write(f"Filter test results - {time.strftime('%Y-%m-%d %H:%M:%S')}\n")

# First, quick Tally health check
print("Checking Tally health...")
xml = f'<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>X</ID></HEADER><BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT><SVCURRENTCOMPANY>{COMPANY}</SVCURRENTCOMPANY></STATICVARIABLES><TDL><TDLMESSAGE><COLLECTION NAME="X"><TYPE>Ledger</TYPE><FETCH>NAME</FETCH></COLLECTION></TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>'
try:
    r = httpx.post(TALLY, content=xml.encode(), headers={"Content-Type": "application/xml"}, timeout=30)
    ledgers = r.text.count("<LEDGER ")
    print(f"Tally OK - {ledgers} ledgers")
    with open(OUTFILE, "a") as f:
        f.write(f"Tally health: OK - {ledgers} ledgers\n")
except Exception as e:
    print(f"Tally DEAD: {e}")
    with open(OUTFILE, "a") as f:
        f.write(f"Tally health: DEAD - {e}\n")
    exit(1)

# Test 1: VoucherTypeName filter (non-date, checks if ANY filter works)
send("T1: VoucherTypeName = Payment", f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>VC</ID></HEADER>
<BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
<SVCURRENTCOMPANY>{COMPANY}</SVCURRENTCOMPANY></STATICVARIABLES>
<TDL><TDLMESSAGE>
<COLLECTION NAME="VC"><TYPE>Voucher</TYPE>
<FILTER>TypeFilter</FILTER>
<FETCH>GUID,DATE,VOUCHERTYPENAME</FETCH></COLLECTION>
<SYSTEM TYPE="Formulae" NAME="TypeFilter">$VoucherTypeName = "Payment"</SYSTEM>
</TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>""", timeout=120)

# Test 2: ChildOf Payment + period scoping 
send("T2: ChildOf Payment + SVFROMDATE", f"""<ENVELOPE>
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

# Test 3: Period-scoped only (no filter)
send("T3: Period scoped no filter", f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>VC</ID></HEADER>
<BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
<SVCURRENTCOMPANY>{COMPANY}</SVCURRENTCOMPANY>
<SVFROMDATE>20250401</SVFROMDATE>
<SVTODATE>20250430</SVTODATE></STATICVARIABLES>
<TDL><TDLMESSAGE>
<COLLECTION NAME="VC"><TYPE>Voucher</TYPE>
<FETCH>GUID,DATE,VOUCHERTYPENAME</FETCH></COLLECTION>
</TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>""", timeout=120)

# Test 4: VoucherRegister native export (1 week)
send("T4: Voucher Register native Apr 1-7", f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export Data</TALLYREQUEST></HEADER>
<BODY><EXPORTDATA><REQUESTDESC>
<REPORTNAME>Voucher Register</REPORTNAME>
<STATICVARIABLES>
<SVCURRENTCOMPANY>{COMPANY}</SVCURRENTCOMPANY>
<SVFROMDATE>20250401</SVFROMDATE>
<SVTODATE>20250407</SVTODATE>
<SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
</STATICVARIABLES>
</REQUESTDESC></EXPORTDATA></BODY></ENVELOPE>""", timeout=300)

# Test 5: Unfiltered GUID+DATE only (count)
send("T5: Unfiltered GUID+DATE", f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>VC</ID></HEADER>
<BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
<SVCURRENTCOMPANY>{COMPANY}</SVCURRENTCOMPANY></STATICVARIABLES>
<TDL><TDLMESSAGE>
<COLLECTION NAME="VC"><TYPE>Voucher</TYPE>
<FETCH>GUID,DATE</FETCH></COLLECTION>
</TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>""", timeout=120)

with open(OUTFILE, "a") as f:
    f.write("\nDONE!\n")
print("\nDONE! Results in", OUTFILE)

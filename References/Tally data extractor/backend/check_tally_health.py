"""Quick Tally health check — run after restarting Tally."""
import httpx, time

TALLY = "http://localhost:9000"

# Step 1: Basic connectivity
print("1. Checking Tally connectivity...")
t0 = time.time()
try:
    r = httpx.post(TALLY,
        content=b'<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Data</TYPE><ID>List of Companies</ID></HEADER><BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT></STATICVARIABLES></DESC></BODY></ENVELOPE>',
        headers={'Content-Type': 'application/xml'}, timeout=15)
    print(f"   OK ({time.time()-t0:.1f}s, {len(r.text)} bytes)")

    # Check company names
    import re
    companies = re.findall(r'<SVCURRENTCOMPANY>(.*?)</SVCURRENTCOMPANY>', r.text)
    if not companies:
        companies = re.findall(r'<COMPANYNAME>(.*?)</COMPANYNAME>', r.text)
    print(f"   Companies: {companies}")
except Exception as e:
    print(f"   FAILED: {e}")
    print("   >>> Tally is not responding. Please restart TallyPrime.")
    exit(1)

# Step 2: Check company is loaded
print("\n2. Checking Allozen Pharma company data...")
COMPANY = "Allozen Pharma Pvt Ltd BLR"
t0 = time.time()
try:
    xml = f'''<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>LC</ID></HEADER>
<BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
<SVCURRENTCOMPANY>{COMPANY}</SVCURRENTCOMPANY></STATICVARIABLES>
<TDL><TDLMESSAGE><COLLECTION NAME="LC"><TYPE>Ledger</TYPE><FETCH>NAME</FETCH></COLLECTION></TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>'''
    r = httpx.post(TALLY, content=xml.encode(), headers={'Content-Type': 'application/xml'}, timeout=30)
    ledger_count = r.text.count("<LEDGER ")
    print(f"   Ledgers found: {ledger_count} ({time.time()-t0:.1f}s)")
    if ledger_count == 0:
        print("   >>> Company may not be loaded. Open it in TallyPrime.")
except Exception as e:
    print(f"   FAILED: {e}")
    exit(1)

# Step 3: Quick unfiltered voucher count (just GUID+DATE, not full data)
print("\n3. Quick voucher count (minimal fetch)...")
t0 = time.time()
try:
    xml = f'''<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>VC</ID></HEADER>
<BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
<SVCURRENTCOMPANY>{COMPANY}</SVCURRENTCOMPANY></STATICVARIABLES>
<TDL><TDLMESSAGE><COLLECTION NAME="VC"><TYPE>Voucher</TYPE><FETCH>GUID,DATE</FETCH></COLLECTION></TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>'''
    r = httpx.post(TALLY, content=xml.encode(), headers={'Content-Type': 'application/xml'}, timeout=120)
    vc = r.text.count("<VOUCHER ")
    print(f"   Total vouchers: {vc} ({time.time()-t0:.1f}s, {len(r.text):,} bytes)")
except Exception as e:
    print(f"   FAILED: {e}")
    exit(1)

print("\n=== ALL CHECKS PASSED — Ready to sync ===")

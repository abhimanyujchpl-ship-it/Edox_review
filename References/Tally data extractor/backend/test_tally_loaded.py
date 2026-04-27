import httpx
TALLY = "http://localhost:9000"

# Check current company context - what's actively loaded
xml = """<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>LoadedCompanies</ID></HEADER>
<BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT></STATICVARIABLES>
<TDL><TDLMESSAGE>
<COLLECTION NAME="LoadedCompanies"><TYPE>Company</TYPE>
<FILTER>IsLoaded</FILTER>
<FETCH>NAME,STARTINGFROM,ENDINGAT,GUID</FETCH></COLLECTION>
<SYSTEM TYPE="Formulae" NAME="IsLoaded">$$IsLoaded:##SVCURRENTCOMPANY</SYSTEM>
</TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>"""

print("=== Loaded Companies ($$IsLoaded filter) ===")
r = httpx.post(TALLY, content=xml.encode(), headers={"Content-Type": "application/xml"}, timeout=30)
print(r.text[:3000])

# Try to get the SVCURRENTCOMPANY value
xml2 = """<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>CurComp</ID></HEADER>
<BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT></STATICVARIABLES>
<TDL><TDLMESSAGE>
<COLLECTION NAME="CurComp"><TYPE>Company</TYPE>
<FETCH>NAME</FETCH></COLLECTION>
</TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>"""

print("\n=== All Companies (unfiltered) ===")
r2 = httpx.post(TALLY, content=xml2.encode(), headers={"Content-Type": "application/xml"}, timeout=30)
print(r2.text[:3000])

# Try SVCURRENTCOMPANY and check CMPINFO (master counts reveal if loaded)
xml3 = """<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>TestLoaded</ID></HEADER>
<BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
<SVCURRENTCOMPANY>Allozen Pharma Pvt Ltd BLR</SVCURRENTCOMPANY></STATICVARIABLES>
<TDL><TDLMESSAGE>
<COLLECTION NAME="TestLoaded"><TYPE>Ledger</TYPE>
<FETCH>NAME</FETCH></COLLECTION>
</TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>"""

print("\n=== Ledgers for Allozen (to check if company is loaded) ===")
import time
t0 = time.time()
r3 = httpx.post(TALLY, content=xml3.encode(), headers={"Content-Type": "application/xml"}, timeout=60)
t = time.time() - t0
ledger_count = r3.text.count("<LEDGER ")
print(f"Time: {t:.1f}s, Size: {len(r3.text)} bytes, Ledgers: {ledger_count}")
if len(r3.text) < 3000:
    print(r3.text)
else:
    print(r3.text[:1500])
    print("... (truncated)")

import httpx
TALLY = "http://localhost:9000"

# Check what companies are available
xml = """<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>CL</ID></HEADER>
<BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT></STATICVARIABLES>
<TDL><TDLMESSAGE>
<COLLECTION NAME="CL"><TYPE>Company</TYPE>
<FETCH>NAME,STARTINGFROM,ENDINGAT,ISLOADEDATLOGINTIME,GUID</FETCH></COLLECTION>
</TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>"""

r = httpx.post(TALLY, content=xml.encode(), headers={"Content-Type": "application/xml"}, timeout=30)
print("=== Companies in Tally ===")
print(r.text[:5000])

# Also check with a different approach
xml2 = """<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Data</TYPE><ID>List of Companies</ID></HEADER>
<BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT></STATICVARIABLES></DESC></BODY></ENVELOPE>"""

print("\n=== List of Companies (built-in) ===")
try:
    r2 = httpx.post(TALLY, content=xml2.encode(), headers={"Content-Type": "application/xml"}, timeout=30)
    print(r2.text[:3000])
except Exception as e:
    print(f"Error: {e}")

# Try with the Jaeshaa company to see if THAT works
xml3 = f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>VC</ID></HEADER>
<BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
<SVCURRENTCOMPANY>Jaeshaa Clasyic Vogue Private Limited</SVCURRENTCOMPANY></STATICVARIABLES>
<TDL><TDLMESSAGE>
<COLLECTION NAME="VC"><TYPE>Voucher</TYPE><FILTER>DF</FILTER>
<FETCH>GUID,DATE,VOUCHERTYPENAME</FETCH></COLLECTION>
<SYSTEM TYPE="Formulae" NAME="DF">$$ISBETWEEN:$DATE:20250401:20250407</SYSTEM>
</TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>"""

print("\n=== Jaeshaa vouchers (1 week) ===")
try:
    r3 = httpx.post(TALLY, content=xml3.encode(), headers={"Content-Type": "application/xml"}, timeout=30)
    vc = r3.text.count("<VOUCHER ")
    print(f"Vouchers: {vc}, Size: {len(r3.text)} bytes")
    print(r3.text[:2000])
except Exception as e:
    print(f"Error: {e}")

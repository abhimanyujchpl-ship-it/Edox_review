"""Test Voter Circle India Pvt Ltd - with encoding fix"""
import httpx
import time
from lxml import etree
from collections import Counter

TALLY_URL = "http://localhost:9000"
COMPANY = "Voter Circle India Pvt Ltd"

def fetch(xml_str, timeout=60):
    r = httpx.post(TALLY_URL, content=xml_str.encode("utf-8"),
                   headers={"Content-Type": "application/xml"}, timeout=timeout)
    raw = r.content.decode("utf-8", errors="ignore")
    parser = etree.XMLParser(recover=True, huge_tree=True)
    root = etree.fromstring(raw.encode("utf-8"), parser=parser)
    return root, len(r.content)

# --- STEP 1: Ledger count ---
print("=" * 60)
print(f"STEP 1: Ledger count for '{COMPANY}'")
print("=" * 60)
xml1 = f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>LedgerCount</ID></HEADER>
<BODY><DESC>
<STATICVARIABLES>
  <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
  <SVCURRENTCOMPANY>{COMPANY}</SVCURRENTCOMPANY>
</STATICVARIABLES>
<TDL><TDLMESSAGE>
  <COLLECTION NAME="LedgerCount" ISMODIFY="No">
    <TYPE>Ledger</TYPE>
    <FETCH>NAME</FETCH>
  </COLLECTION>
</TDLMESSAGE></TDL>
</DESC></BODY></ENVELOPE>"""
t0 = time.time()
root1, size1 = fetch(xml1)
ledgers = [l for l in root1.iter("LEDGER") if l.find("NAME") is not None and l.find("NAME").text]
print(f"  Ledgers: {len(ledgers)} ({size1} bytes, {time.time()-t0:.1f}s)")

# --- STEP 2: Voucher count (GUID+DATE) ---
print(f"\n{'=' * 60}")
print(f"STEP 2: Voucher count (GUID+DATE only)")
print("=" * 60)
xml2 = f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>VchExport</ID></HEADER>
<BODY><DESC>
<STATICVARIABLES>
  <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
  <SVCURRENTCOMPANY>{COMPANY}</SVCURRENTCOMPANY>
</STATICVARIABLES>
<TDL><TDLMESSAGE>
  <COLLECTION NAME="VchExport" ISMODIFY="No">
    <TYPE>Voucher</TYPE>
    <FETCH>GUID, DATE</FETCH>
  </COLLECTION>
</TDLMESSAGE></TDL>
</DESC></BODY></ENVELOPE>"""
t0 = time.time()
root2, size2 = fetch(xml2, timeout=120)
elapsed2 = time.time() - t0
vouchers = [v for v in root2.iter("VOUCHER") if v.find("GUID") is not None or v.get("REMOTEID")]
print(f"  Vouchers: {len(vouchers)} ({size2} bytes, {elapsed2:.1f}s)")

mc = Counter()
for v in vouchers:
    d = v.find("DATE")
    if d is not None and d.text and len(d.text.strip()) >= 6:
        mc[d.text.strip()[:6]] += 1
print(f"\n  By month:")
for ym in sorted(mc.keys()):
    print(f"    {ym[:4]}-{ym[4:]}: {mc[ym]}")
print(f"  Total: {sum(mc.values())}")

# --- STEP 3: Full fetch with ALL fields ---
print(f"\n{'=' * 60}")
print(f"STEP 3: FULL fetch with ledger entries & inventory")
print("=" * 60)
xml3 = f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>VchFullExport</ID></HEADER>
<BODY><DESC>
<STATICVARIABLES>
  <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
  <SVCURRENTCOMPANY>{COMPANY}</SVCURRENTCOMPANY>
</STATICVARIABLES>
<TDL><TDLMESSAGE>
  <COLLECTION NAME="VchFullExport" ISMODIFY="No">
    <TYPE>Voucher</TYPE>
    <FETCH>GUID, DATE, EFFECTIVEDATE, VOUCHERTYPENAME, VOUCHERNUMBER, PARTYLEDGERNAME,
      PARTYGSTIN, PLACEOFSUPPLY, REFERENCE, NARRATION, ISCANCELLED, ISOPTIONAL,
      IRN, IRNACKNO, EWAYBILLNUMBER, EWAYBILLNO, VEHICLENUMBER, TRANSPORTMODE,
      TRANSPORTERNAME, BUYERNAME, CONSIGNEENAME,
      ALLLEDGERENTRIES.LEDGERNAME, ALLLEDGERENTRIES.AMOUNT,
      ALLINVENTORYENTRIES.STOCKITEMNAME, ALLINVENTORYENTRIES.ACTUALQTY,
      ALLINVENTORYENTRIES.BILLEDQTY, ALLINVENTORYENTRIES.RATE,
      ALLINVENTORYENTRIES.AMOUNT, ALLINVENTORYENTRIES.HSNCODE,
      ALLINVENTORYENTRIES.DISCOUNT, ALLINVENTORYENTRIES.GODOWNNAME,
      ALLINVENTORYENTRIES.ACCOUNTINGALLOCATIONS.LEDGERNAME,
      ALLINVENTORYENTRIES.ACCOUNTINGALLOCATIONS.AMOUNT</FETCH>
  </COLLECTION>
</TDLMESSAGE></TDL>
</DESC></BODY></ENVELOPE>"""
t0 = time.time()
try:
    root3, size3 = fetch(xml3, timeout=180)
    elapsed3 = time.time() - t0
    full_vouchers = [v for v in root3.iter("VOUCHER") if v.find("GUID") is not None or v.get("REMOTEID")]
    print(f"  SUCCESS: {len(full_vouchers)} vouchers ({size3} bytes, {elapsed3:.1f}s)")
    
    if full_vouchers:
        v = full_vouchers[0]
        vtype = v.find("VOUCHERTYPENAME")
        party = v.find("PARTYLEDGERNAME")
        le_count = len(list(v.iter("ALLLEDGERENTRIES.LIST")))
        inv_count = len(list(v.iter("ALLINVENTORYENTRIES.LIST")))
        print(f"  First: type={vtype.text if vtype is not None else 'N/A'}, party={party.text if party is not None else 'N/A'}")
        print(f"    Ledger entries: {le_count}, Inventory entries: {inv_count}")
        
        # Save sample
        with open("test_voter_circle_sample.xml", "w", encoding="utf-8") as f:
            for i, vv in enumerate(full_vouchers[:3]):
                f.write(f"<!-- ===== VOUCHER {i+1} ===== -->\n")
                f.write(etree.tostring(vv, pretty_print=True, encoding="unicode"))
                f.write("\n\n")
        print("  Sample saved to test_voter_circle_sample.xml")
    
    print("\n*** FULL FETCH WORKS! Ready to run actual sync. ***")

except httpx.TimeoutException:
    elapsed3 = time.time() - t0
    print(f"  TIMED OUT after {elapsed3:.1f}s")
except Exception as e:
    elapsed3 = time.time() - t0
    print(f"  ERROR after {elapsed3:.1f}s: {e}")

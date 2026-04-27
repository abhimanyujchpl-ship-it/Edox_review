"""
Quick test: Fetch a single voucher by MASTERID or GUID.
If individual fetch is fast (~0.5s), we can use this 
for fetching 1,799 April vouchers (~15 min total).
"""
import httpx
import time
from lxml import etree

TALLY_URL = "http://localhost:9000"
COMPANY = "Allozen Pharma Pvt Ltd BLR"

# Known values from Phase 1 sample:
# GUID: 289f5595-b218-48b1-a9d8-69eb377c0abd-00023c4a
# MASTERID: 146506
# VOUCHERKEY: 196481868890120
SAMPLE_GUID = "289f5595-b218-48b1-a9d8-69eb377c0abd-00023c4a"
SAMPLE_MASTERID = "146506"

def _fetch(xml, timeout=30):
    with httpx.Client(timeout=timeout) as client:
        resp = client.post(TALLY_URL, content=xml.encode("utf-8"),
                           headers={"Content-Type": "application/xml"})
        resp.raise_for_status()
        return resp.text

# Test 1: TDL Collection filtered by MASTERID
print("Test 1: TDL Collection filtered by MASTERID")
xml1 = f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>VouchersExport</ID></HEADER>
<BODY><DESC>
<STATICVARIABLES>
  <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
  <SVCURRENTCOMPANY>{COMPANY}</SVCURRENTCOMPANY>
</STATICVARIABLES>
<TDL><TDLMESSAGE>
  <COLLECTION NAME="VouchersExport" ISMODIFY="No">
    <TYPE>Voucher</TYPE>
    <FILTER>MasterFilter</FILTER>
    <FETCH>GUID, DATE, VOUCHERTYPENAME, VOUCHERNUMBER, PARTYLEDGERNAME,
      NARRATION, ISCANCELLED, ISOPTIONAL, PARTYGSTIN, PLACEOFSUPPLY, REFERENCE,
      IRN, IRNACKNO, EWAYBILLNUMBER, VEHICLENUMBER, TRANSPORTMODE,
      TRANSPORTERNAME, BUYERNAME, CONSIGNEENAME,
      ALLLEDGERENTRIES.LEDGERNAME, ALLLEDGERENTRIES.AMOUNT,
      ALLINVENTORYENTRIES.STOCKITEMNAME, ALLINVENTORYENTRIES.ACTUALQTY,
      ALLINVENTORYENTRIES.BILLEDQTY, ALLINVENTORYENTRIES.RATE,
      ALLINVENTORYENTRIES.AMOUNT, ALLINVENTORYENTRIES.HSNCODE,
      ALLINVENTORYENTRIES.ACCOUNTINGALLOCATIONS.LEDGERNAME,
      ALLINVENTORYENTRIES.ACCOUNTINGALLOCATIONS.AMOUNT</FETCH>
  </COLLECTION>
  <SYSTEM TYPE="Formulae" NAME="MasterFilter">$MASTERID = {SAMPLE_MASTERID}</SYSTEM>
</TDLMESSAGE></TDL>
</DESC></BODY></ENVELOPE>"""

t0 = time.time()
try:
    raw = _fetch(xml1, timeout=30)
    elapsed = time.time() - t0
    parser = etree.XMLParser(recover=True, huge_tree=True)
    root = etree.fromstring(raw.encode("utf-8", errors="ignore"), parser=parser)
    vouchers = [v for v in root.iter("VOUCHER") if len(v) > 0]
    print(f"  OK: {len(raw):,} bytes, {elapsed:.1f}s, {len(vouchers)} vouchers")
    if vouchers:
        v = vouchers[0]
        print(f"  Tags: {sorted(set(c.tag for c in v))[:15]}")
        guid_el = v.find("GUID")
        party = v.find("PARTYLEDGERNAME")
        has_ledger = len(list(v.iter("ALLLEDGERENTRIES.LIST"))) > 0
        print(f"  GUID: {guid_el.text.strip() if guid_el is not None and guid_el.text else 'N/A'}")
        print(f"  PARTYLEDGERNAME: {party.text.strip() if party is not None and party.text else 'N/A'}")
        print(f"  ALLLEDGERENTRIES: {'YES' if has_ledger else 'NO'}")
        with open("test_single_voucher.xml", "w", encoding="utf-8") as f:
            f.write(etree.tostring(v, pretty_print=True, encoding="unicode"))
        print(f"  Saved to test_single_voucher.xml")
except httpx.TimeoutException:
    print(f"  TIMEOUT after {time.time()-t0:.1f}s")
except Exception as e:
    print(f"  ERROR after {time.time()-t0:.1f}s: {e}")

# Test 2: TDL Collection filtered by GUID
print("\nTest 2: TDL Collection filtered by GUID")
xml2 = f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>VouchersExport</ID></HEADER>
<BODY><DESC>
<STATICVARIABLES>
  <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
  <SVCURRENTCOMPANY>{COMPANY}</SVCURRENTCOMPANY>
</STATICVARIABLES>
<TDL><TDLMESSAGE>
  <COLLECTION NAME="VouchersExport" ISMODIFY="No">
    <TYPE>Voucher</TYPE>
    <FILTER>GuidFilter</FILTER>
    <FETCH>GUID, DATE, VOUCHERTYPENAME, VOUCHERNUMBER, PARTYLEDGERNAME,
      NARRATION, ISCANCELLED, ISOPTIONAL,
      ALLLEDGERENTRIES.LEDGERNAME, ALLLEDGERENTRIES.AMOUNT,
      ALLINVENTORYENTRIES.STOCKITEMNAME, ALLINVENTORYENTRIES.ACTUALQTY,
      ALLINVENTORYENTRIES.BILLEDQTY, ALLINVENTORYENTRIES.RATE,
      ALLINVENTORYENTRIES.AMOUNT</FETCH>
  </COLLECTION>
  <SYSTEM TYPE="Formulae" NAME="GuidFilter">$GUID = "{SAMPLE_GUID}"</SYSTEM>
</TDLMESSAGE></TDL>
</DESC></BODY></ENVELOPE>"""

t0 = time.time()
try:
    raw = _fetch(xml2, timeout=30)
    elapsed = time.time() - t0
    parser = etree.XMLParser(recover=True, huge_tree=True)
    root = etree.fromstring(raw.encode("utf-8", errors="ignore"), parser=parser)
    vouchers = [v for v in root.iter("VOUCHER") if len(v) > 0]
    print(f"  OK: {len(raw):,} bytes, {elapsed:.1f}s, {len(vouchers)} vouchers")
except httpx.TimeoutException:
    print(f"  TIMEOUT after {time.time()-t0:.1f}s")
except Exception as e:
    print(f"  ERROR after {time.time()-t0:.1f}s: {e}")

# Test 3: Batch of 50 MASTERIDs
print("\nTest 3: Batch of 50 MASTERIDs")
# Generate 50 sequential IDs starting from the known one
batch_ids = [str(146506 + i) for i in range(50)]
id_list = " OR ".join([f"$MASTERID = {mid}" for mid in batch_ids])

xml3 = f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>VouchersExport</ID></HEADER>
<BODY><DESC>
<STATICVARIABLES>
  <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
  <SVCURRENTCOMPANY>{COMPANY}</SVCURRENTCOMPANY>
</STATICVARIABLES>
<TDL><TDLMESSAGE>
  <COLLECTION NAME="VouchersExport" ISMODIFY="No">
    <TYPE>Voucher</TYPE>
    <FILTER>BatchFilter</FILTER>
    <FETCH>GUID, DATE, VOUCHERTYPENAME, VOUCHERNUMBER, PARTYLEDGERNAME,
      NARRATION, ISCANCELLED, ISOPTIONAL, PARTYGSTIN, PLACEOFSUPPLY,
      ALLLEDGERENTRIES.LEDGERNAME, ALLLEDGERENTRIES.AMOUNT,
      ALLINVENTORYENTRIES.STOCKITEMNAME, ALLINVENTORYENTRIES.ACTUALQTY,
      ALLINVENTORYENTRIES.BILLEDQTY, ALLINVENTORYENTRIES.RATE,
      ALLINVENTORYENTRIES.AMOUNT, ALLINVENTORYENTRIES.HSNCODE,
      ALLINVENTORYENTRIES.ACCOUNTINGALLOCATIONS.LEDGERNAME,
      ALLINVENTORYENTRIES.ACCOUNTINGALLOCATIONS.AMOUNT</FETCH>
  </COLLECTION>
  <SYSTEM TYPE="Formulae" NAME="BatchFilter">{id_list}</SYSTEM>
</TDLMESSAGE></TDL>
</DESC></BODY></ENVELOPE>"""

t0 = time.time()
try:
    raw = _fetch(xml3, timeout=60)
    elapsed = time.time() - t0
    parser = etree.XMLParser(recover=True, huge_tree=True)
    root = etree.fromstring(raw.encode("utf-8", errors="ignore"), parser=parser)
    vouchers = [v for v in root.iter("VOUCHER") if len(v) > 0]
    print(f"  OK: {len(raw):,} bytes, {elapsed:.1f}s, {len(vouchers)} vouchers")
    if vouchers:
        v = vouchers[0]
        party = v.find("PARTYLEDGERNAME")
        has_ledger = len(list(v.iter("ALLLEDGERENTRIES.LIST"))) > 0
        print(f"  PARTYLEDGERNAME: {party.text.strip() if party is not None and party.text else 'N/A'}")
        print(f"  ALLLEDGERENTRIES: {'YES' if has_ledger else 'NO'}")
except httpx.TimeoutException:
    print(f"  TIMEOUT after {time.time()-t0:.1f}s")
except Exception as e:
    print(f"  ERROR after {time.time()-t0:.1f}s: {e}")

print("\nDone!")

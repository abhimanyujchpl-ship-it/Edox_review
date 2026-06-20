"""Quick test: how fast is a minimal TDL fetch (no sub-objects)?
This is the critical test to decide the approach."""
import time, re
import httpx

TALLY = "http://localhost:9000"
COMPANY = "Allozen Pharma Pvt Ltd BLR"

# Test: TDL Collection with core fields only - NO ALLLEDGERENTRIES, NO ALLINVENTORYENTRIES
# These sub-objects are what make the response huge (100MB+)
print("Fetching ALL vouchers with core fields only (no ledger/inventory sub-objects)...")
print("Fields: GUID, DATE, VOUCHERTYPENAME, VOUCHERNUMBER, PARTYLEDGERNAME, AMOUNT, NARRATION")
t0 = time.time()
xml = f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>VC</ID></HEADER>
<BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
<SVCURRENTCOMPANY>{COMPANY}</SVCURRENTCOMPANY></STATICVARIABLES>
<TDL><TDLMESSAGE>
<COLLECTION NAME="VC"><TYPE>Voucher</TYPE>
<FETCH>GUID, DATE, EFFECTIVEDATE, VOUCHERTYPENAME, VOUCHERNUMBER,
  PARTYLEDGERNAME, PARTYGSTIN, PLACEOFSUPPLY, REFERENCE, NARRATION,
  ISCANCELLED, ISOPTIONAL, AMOUNT,
  IRN, IRNACKNO, EWAYBILLNUMBER, EWAYBILLNO, VEHICLENUMBER, TRANSPORTMODE,
  TRANSPORTERNAME, BUYERNAME, CONSIGNEENAME</FETCH>
</COLLECTION>
</TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>"""

try:
    r = httpx.post(TALLY, content=xml.encode(), headers={"Content-Type": "application/xml"}, timeout=300)
    t = time.time() - t0
    vc = r.text.count("<VOUCHER ")
    print(f"  {t:.1f}s | {len(r.text):,} bytes | {vc} vouchers")

    if vc > 0:
        # Analyze dates
        dates = re.findall(r'<DATE[^>]*>(\d{8})</DATE>', r.text)
        unique_dates = sorted(set(dates))
        print(f"  Total date entries: {len(dates)}")
        print(f"  Unique dates: {len(unique_dates)}")
        print(f"  Date range: {unique_dates[0]} to {unique_dates[-1]}")

        # Count per month (Apr 2025 specifically)
        from collections import Counter
        month_counts = Counter(d[:6] for d in dates)
        print(f"\n  Vouchers per month (top 15):")
        for m, c in sorted(month_counts.items()):
            if c > 10:
                print(f"    {m}: {c}")

        apr25 = sum(1 for d in dates if d.startswith("202504"))
        print(f"\n  >>> April 2025 vouchers: {apr25}")

        # Check AMOUNT field
        amounts = re.findall(r'<AMOUNT[^>]*>(.*?)</AMOUNT>', r.text[:100000])
        print(f"\n  Sample AMOUNT values: {amounts[:5]}")

        # Show first voucher
        idx = r.text.find("<VOUCHER ")
        if idx >= 0:
            end = r.text.find("</VOUCHER>", idx)
            snippet = r.text[idx:end+10] if end > 0 else r.text[idx:idx+800]
            print(f"\n  First voucher XML:\n{snippet[:1000]}")

    with open("test_minimal_results.txt", "w") as f:
        f.write(f"Time: {t:.1f}s\nSize: {len(r.text):,} bytes\nVouchers: {vc}\n")
        if vc > 0:
            f.write(f"Date range: {unique_dates[0]} to {unique_dates[-1]}\n")
            f.write(f"April 2025: {apr25}\n")

except Exception as e:
    t = time.time() - t0
    print(f"  FAILED after {t:.1f}s: {e}")
    with open("test_minimal_results.txt", "w") as f:
        f.write(f"FAILED after {t:.1f}s: {e}\n")

print("\nDone!")

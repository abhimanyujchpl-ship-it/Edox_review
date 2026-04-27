"""Quick incremental test to find the sweet spot for Tally voucher fetching."""
import time
import httpx

TALLY_URL = "http://localhost:9000"
COMPANY = "Allozen Pharma Pvt Ltd BLR"
TIMEOUT = 120  # 2 minutes max per test

def make_daybook_xml(from_date: str, to_date: str) -> str:
    return f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Data</TYPE><ID>Day Book</ID></HEADER>
<BODY><DESC><STATICVARIABLES>
<SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
<SVCURRENTCOMPANY>{COMPANY}</SVCURRENTCOMPANY>
<SVFROMDATE>{from_date}</SVFROMDATE>
<SVTODATE>{to_date}</SVTODATE>
</STATICVARIABLES></DESC></BODY></ENVELOPE>"""

def make_tdl_minimal_xml(from_date: str, to_date: str) -> str:
    return f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>VoucherColl</ID></HEADER>
<BODY><DESC><STATICVARIABLES>
<SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
<SVCURRENTCOMPANY>{COMPANY}</SVCURRENTCOMPANY>
</STATICVARIABLES>
<TDL><TDLMESSAGE>
<COLLECTION NAME="VoucherColl">
<TYPE>Voucher</TYPE>
<FILTER>DateFilter</FILTER>
<FETCH>GUID,DATE,VOUCHERTYPENAME,VOUCHERNUMBER</FETCH>
</COLLECTION>
<SYSTEM TYPE="Formulae" NAME="DateFilter">$$ISBETWEEN:$DATE:{from_date}:{to_date}</SYSTEM>
</TDLMESSAGE></TDL>
</DESC></BODY></ENVELOPE>"""

def make_voucher_type_xml(from_date: str, to_date: str, vtype: str) -> str:
    """Fetch only a specific voucher type."""
    return f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>VoucherColl</ID></HEADER>
<BODY><DESC><STATICVARIABLES>
<SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
<SVCURRENTCOMPANY>{COMPANY}</SVCURRENTCOMPANY>
</STATICVARIABLES>
<TDL><TDLMESSAGE>
<COLLECTION NAME="VoucherColl">
<TYPE>Voucher : VoucherType</TYPE>
<CHILDOF>{vtype}</CHILDOF>
<FILTER>DateFilter</FILTER>
<FETCH>GUID,DATE,VOUCHERTYPENAME,VOUCHERNUMBER,PARTYLEDGERNAME</FETCH>
</COLLECTION>
<SYSTEM TYPE="Formulae" NAME="DateFilter">$$ISBETWEEN:$DATE:{from_date}:{to_date}</SYSTEM>
</TDLMESSAGE></TDL>
</DESC></BODY></ENVELOPE>"""


def test_request(label: str, xml: str) -> tuple:
    """Returns (success, elapsed, size, voucher_count)"""
    print(f"\n{'='*60}")
    print(f"TEST: {label}")
    print(f"{'='*60}")
    t0 = time.time()
    try:
        with httpx.Client(timeout=TIMEOUT) as client:
            resp = client.post(TALLY_URL, content=xml.encode('utf-8'),
                             headers={'Content-Type': 'application/xml'})
            elapsed = time.time() - t0
            size = len(resp.text)
            count = resp.text.count('<VOUCHER ')
            if count == 0:
                count = resp.text.count('<VOUCHER>')
            print(f"  Status: {resp.status_code}")
            print(f"  Size: {size:,} bytes")
            print(f"  Vouchers: {count}")
            print(f"  Time: {elapsed:.1f}s")
            if size < 500:
                print(f"  Response: {resp.text[:500]}")
            return (True, elapsed, size, count)
    except Exception as e:
        elapsed = time.time() - t0
        print(f"  FAILED after {elapsed:.1f}s: {type(e).__name__}: {e}")
        return (False, elapsed, 0, 0)


def main():
    # Step 0: Connectivity check
    print("Step 0: Testing Tally connectivity...")
    xml = """<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST>
<TYPE>Collection</TYPE><ID>CompList</ID></HEADER>
<BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT></STATICVARIABLES>
<TDL><TDLMESSAGE><COLLECTION NAME="CompList"><TYPE>Company</TYPE>
<FETCH>NAME</FETCH></COLLECTION></TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>"""
    ok, t, sz, _ = test_request("Company List", xml)
    if not ok:
        print("\n*** Tally is not responding. Is it running? ***")
        return

    # Step 1: Try 1-day TDL minimal
    test_request("TDL Minimal - 1 Day (Apr 1)",
                 make_tdl_minimal_xml("20250401", "20250401"))

    # Step 2: Try 1-day Day Book
    test_request("Day Book - 1 Day (Apr 1)",
                 make_daybook_xml("20250401", "20250401"))

    # Step 3: Try voucher type specific for full month
    for vtype in ["Sales", "Purchase", "Payment", "Receipt", "Journal", "Contra"]:
        ok, t, sz, cnt = test_request(
            f"VoucherType '{vtype}' - Apr 2025",
            make_voucher_type_xml("20250401", "20250430", vtype))
        if not ok:
            print(f"  Skipping remaining voucher types...")
            break

    # Step 4: 1-week TDL minimal
    test_request("TDL Minimal - 1 Week (Apr 1-7)",
                 make_tdl_minimal_xml("20250401", "20250407"))

    print("\n\nDONE!")


if __name__ == "__main__":
    main()

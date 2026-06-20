"""Extract ACCOUNTINGALLOCATIONS amounts from Sales GST vouchers."""
import sys, os, re
sys.path.insert(0, os.path.dirname(__file__))
os.environ.setdefault("DATABASE_URL", "postgresql://tally_admin:TallyExtract%402024@127.0.0.1:5432/tally_extractor")

from app.core.database import SessionLocal
from sqlalchemy import text

db = SessionLocal()

# Get raw XML
raw = db.execute(text("SELECT response_xml FROM raw_xml_store WHERE id = 18")).fetchone()
xml_str = raw[0]

# Find first 3 Sales GST vouchers and extract accounting allocations
pattern = r'VCHTYPE="Sales GST"'
matches = list(re.finditer(pattern, xml_str))
print(f"Found {len(matches)} Sales GST vouchers")

for i, m in enumerate(matches[:3]):
    pos = m.start()
    voucher_start = xml_str.rfind("<VOUCHER", max(0, pos - 500), pos + 50)
    voucher_end = xml_str.find("</VOUCHER>", pos)
    if voucher_end < 0:
        continue
    voucher_end += len("</VOUCHER>")
    full_voucher = xml_str[voucher_start:voucher_end]
    
    # Extract voucher number
    vnum_m = re.search(r'<VOUCHERNUMBER>([^<]+)</VOUCHERNUMBER>', full_voucher)
    vnum = vnum_m.group(1) if vnum_m else "?"
    
    print(f"\n{'='*60}")
    print(f"Sales GST voucher #{i+1}, number={vnum}")
    
    # Extract ALL LEDGERENTRIES.LIST amounts
    for le_m in re.finditer(r'<LEDGERENTRIES\.LIST>(.*?)</LEDGERENTRIES\.LIST>', full_voucher, re.DOTALL):
        le_block = le_m.group(1)
        ln = re.search(r'<LEDGERNAME>([^<]+)</LEDGERNAME>', le_block)
        amt = re.search(r'<AMOUNT>([^<]+)</AMOUNT>', le_block)
        isdp = re.search(r'<ISDEEMEDPOSITIVE>([^<]+)</ISDEEMEDPOSITIVE>', le_block)
        print(f"  LEDGERENTRIES: {ln.group(1) if ln else '?'} = {amt.group(1) if amt else '?'} isDeemedPositive={isdp.group(1) if isdp else '?'}")
    
    # Extract ALLLEDGERENTRIES.LIST amounts
    for ale_m in re.finditer(r'<ALLLEDGERENTRIES\.LIST>(.*?)</ALLLEDGERENTRIES\.LIST>', full_voucher, re.DOTALL):
        ale_block = ale_m.group(1)
        ln = re.search(r'<LEDGERNAME>([^<]+)</LEDGERNAME>', ale_block)
        amt = re.search(r'<AMOUNT>([^<]+)</AMOUNT>', ale_block)
        print(f"  ALLLEDGERENTRIES: {ln.group(1) if ln else '?'} = {amt.group(1) if amt else '?'}")
    
    # Extract ACCOUNTINGALLOCATIONS.LIST
    for aa_m in re.finditer(r'<ACCOUNTINGALLOCATIONS\.LIST>(.*?)</ACCOUNTINGALLOCATIONS\.LIST>', full_voucher, re.DOTALL):
        aa_block = aa_m.group(1)
        ln = re.search(r'<LEDGERNAME>([^<]+)</LEDGERNAME>', aa_block)
        amt = re.search(r'<AMOUNT>([^<]+)</AMOUNT>', aa_block)
        isdp = re.search(r'<ISDEEMEDPOSITIVE>([^<]+)</ISDEEMEDPOSITIVE>', aa_block)
        print(f"  ACCOUNTINGALLOCATIONS: {ln.group(1) if ln else '?'} = {amt.group(1) if amt else '?'} isDeemedPositive={isdp.group(1) if isdp else '?'}")
    
    # Extract ALLINVENTORYENTRIES.LIST summary
    for inv_m in re.finditer(r'<ALLINVENTORYENTRIES\.LIST>(.*?)</ALLINVENTORYENTRIES\.LIST>', full_voucher, re.DOTALL):
        inv_block = inv_m.group(1)
        sn = re.search(r'<STOCKITEMNAME>([^<]+)</STOCKITEMNAME>', inv_block)
        amt = re.search(r'<AMOUNT>([^<]+)</AMOUNT>', inv_block)
        print(f"  ALLINVENTORYENTRIES: {sn.group(1) if sn else '?'} amount={amt.group(1) if amt else '?'}")

db.close()

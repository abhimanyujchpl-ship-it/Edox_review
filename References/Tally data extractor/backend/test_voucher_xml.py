"""Check actual encoding of & in voucher XML from Tally"""
import sys, os, re
sys.path.insert(0, os.path.dirname(__file__))
from app.services.tally_connector import TallyConnector

connector = TallyConnector("localhost", 9000)

print("Fetching voucher XML from Tally (this may take a while)...")
raw = connector.fetch_all_vouchers("HELIX PRIVATE LIMITED")
print(f"Voucher XML: {len(raw):,} chars")

# Search for known & names
search_names = [
    "BGS Medical College",
    "Computer",
    "Furniture", 
    "Duties",
    "Reserves",
    "Printing",
    "L & T",
    "L &amp; T",
    "L  T",
]
print("\n=== Searching for names in raw XML ===")
for name in search_names:
    # Find all occurrences
    positions = [m.start() for m in re.finditer(re.escape(name), raw)]
    if positions:
        print(f"\n'{name}' found {len(positions)} times. First 3:")
        for pos in positions[:3]:
            snippet = raw[max(0,pos-30):pos+60].replace('\n', '\\n')
            print(f"  ...{snippet!r}...")
    else:
        print(f"\n'{name}' NOT FOUND")

# Also check: are there ANY bare & in the XML?
bare_amp = re.findall(r'&(?!(?:amp|lt|gt|apos|quot|#\d+|#x[\da-fA-F]+);)', raw)
print(f"\nBare & count (not followed by entity): {len(bare_amp)}")
if bare_amp and len(bare_amp) < 20:
    for i, m in enumerate(bare_amp):
        idx = raw.find(m)
        if idx >= 0:
            ctx = raw[max(0,idx-20):idx+30]
            print(f"  #{i}: ...{ctx!r}...")

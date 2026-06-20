"""Fetch a tiny slice of Tally XML and inspect the raw bytes for & encoding"""
import sys, os
sys.path.insert(0, os.path.dirname(__file__))
import re
from app.services.tally_connector import TallyConnector

connector = TallyConnector("localhost", 9000)

# Fetch groups XML
print("=== Fetching groups XML ===")
raw = connector.fetch_groups("HELIX PRIVATE LIMITED")
print(f"Raw XML length: {len(raw)} chars")

# Search for "Duties" in the raw XML
for i, line in enumerate(raw.split("\n")):
    if "Duties" in line:
        print(f"  Line {i}: {line.strip()!r}")

# Search for "Reserves" (also has &)
for i, line in enumerate(raw.split("\n")):
    if "Reserves" in line and "Surplus" in line:
        print(f"  Line {i}: {line.strip()!r}")

# Apply our fix and check
def fix_bare_amp(text):
    return re.sub(r'&(?!(?:amp|lt|gt|apos|quot|#\d+|#x[\da-fA-F]+);)', '&amp;', text)

fixed = fix_bare_amp(raw)
# Search in fixed version
print("\n=== After fix ===")
for i, line in enumerate(fixed.split("\n")):
    if "Duties" in line:
        print(f"  Line {i}: {line.strip()!r}")

# Now fetch a small sample of voucher XML
print("\n=== Fetching small voucher XML (first 5000 chars) ===")
raw_v = connector.fetch_all_vouchers("HELIX PRIVATE LIMITED")
print(f"Voucher XML length: {len(raw_v)} chars")

# Search for known & names in voucher XML
for name in ["BGS Medical College", "Computer", "Furniture"]:
    idx = raw_v.find(name)
    if idx >= 0:
        snippet = raw_v[max(0,idx-20):idx+80]
        print(f"  Found '{name}' at {idx}: ...{snippet!r}...")
        # Also check the fixed version
        fixed_v = fix_bare_amp(raw_v)
        snippet2 = fixed_v[max(0,idx-20):idx+80]  
        print(f"  Fixed:                  ...{snippet2!r}...")
        break

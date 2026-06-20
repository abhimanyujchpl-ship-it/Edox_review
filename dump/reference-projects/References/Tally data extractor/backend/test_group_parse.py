"""Test: parse group XML through our actual parser and check parent field"""
import sys, os
sys.path.insert(0, os.path.dirname(__file__))
from app.services.tally_connector import TallyConnector
from app.services import xml_parser

connector = TallyConnector("localhost", 9000)
print("Fetching groups XML...")
raw = connector.fetch_groups("HELIX PRIVATE LIMITED")
print(f"Groups XML: {len(raw):,} chars")

# Parse using our actual parser
groups = xml_parser.parse_groups(raw)
print(f"Parsed {len(groups)} groups")

# Check groups whose parent should contain &
for g in groups:
    if "Duties" in (g.get("parent") or "") or "Reserves" in (g.get("parent") or "") or "Loans" in (g.get("parent") or ""):
        print(f"  name=[{g['name']}] parent=[{g['parent']}]")
    if "&" in (g.get("name") or ""):
        print(f"  *name with &: [{g['name']}] parent=[{g.get('parent')}]")

# Also check for double space in parents
print("\nGroups with double-space in parent:")
for g in groups:
    if "  " in (g.get("parent") or ""):
        print(f"  name=[{g['name']}] parent=[{g['parent']}]")

"""Extract the actual XML bytes around Cash Adjustments and test parsing"""  
import sys, os
sys.path.insert(0, os.path.dirname(__file__))
from sqlalchemy import text as sa_text
from app.core.database import SessionLocal
from lxml import etree
from app.services.xml_parser import _fix_bare_ampersands

db = SessionLocal()
row = db.execute(sa_text(
    "SELECT response_xml FROM raw_xml_store "
    "WHERE company_id = 5 AND request_type = 'groups' "
    "ORDER BY id DESC LIMIT 1"
)).fetchone()
db.close()

raw_xml = row[0]

# Show first 100 chars of raw XML (encoding declaration)
print(f"First 200 chars: {raw_xml[:200]!r}")
print()

# Find Cash Adjustments in raw XML
idx = raw_xml.find("Cash Adjustments")
if idx > 0:
    snippet = raw_xml[idx-300:idx+300]
    print(f"Context around Cash Adjustments ({idx-300} to {idx+300}):")
    print(snippet)
    print()

# Also search for bare bytes of & near Duties
for search in ["Duties &amp; Taxes", "Duties & Taxes", "Duties  Taxes"]:
    positions = []
    start = 0
    while True:
        pos = raw_xml.find(search, start)
        if pos < 0:
            break
        positions.append(pos)
        start = pos + 1
    count = len(positions)
    if count:
        print(f"'{search}' found {count} times in raw XML")
        for p in positions[:3]:
            ctx = raw_xml[p:p+50]
            print(f"  pos {p}: {ctx!r}")
    else:
        print(f"'{search}' NOT found in raw XML")

# Now test: apply fix and parse just the snippet
print("\n=== Test parsing snippet ===")
test_xml = f'<ROOT>{snippet}</ROOT>'
fixed = _fix_bare_ampersands(test_xml)

# Check if fix changes anything
if fixed != test_xml:
    print("Fix DID change the XML!")
    # Find differences
    for i, (a, b) in enumerate(zip(test_xml, fixed)):
        if a != b:
            print(f"  Diff at pos {i}: '{test_xml[max(0,i-20):i+20]}' -> '{fixed[max(0,i-20):i+20]}'")
            break
else:
    print("Fix did NOT change the XML (already valid)")

parser = etree.XMLParser(recover=True, huge_tree=True, resolve_entities=False, no_network=True)
root = etree.fromstring(fixed.encode("utf-8", errors="ignore"), parser)
for grp in root.iter("GROUP"):
    name_attr = grp.get("NAME", "")
    if "Cash" in name_attr:
        parent_el = grp.find("PARENT")
        if parent_el is not None:
            print(f"  Parsed parent.text = {repr(parent_el.text)}")
            print(f"  raw: {etree.tostring(parent_el, encoding='unicode')}")

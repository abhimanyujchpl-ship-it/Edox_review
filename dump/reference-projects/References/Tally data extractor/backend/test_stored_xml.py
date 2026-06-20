"""Check raw XML from DB for group parsing"""
import sys, os
sys.path.insert(0, os.path.dirname(__file__))
from sqlalchemy import text
from app.core.database import SessionLocal
from app.services import xml_parser

db = SessionLocal()

# Get group raw XML from the latest sync
row = db.execute(text(
    "SELECT id, response_xml FROM raw_xml_store "
    "WHERE company_id = 5 AND request_type = 'groups' "
    "ORDER BY id DESC LIMIT 1"
)).fetchone()

if not row:
    print("No group raw XML found!")
    sys.exit(1)

raw_id, raw_xml = row
print(f"Raw XML store id={raw_id}, length={len(raw_xml)} chars")

# Check for & patterns in the raw XML
import re
# Find raw "Duties" mentions
for i, line in enumerate(raw_xml.split("\n")):
    if "Duties" in line:
        print(f"  Line {i}: {line.strip()[:120]}")
        if i > 5:
            break

# Parse using our parser
groups = xml_parser.parse_groups(raw_xml)
print(f"\nParsed {len(groups)} groups")

# Look for double-space in parent
ds_in_parent = [g for g in groups if "  " in (g.get("parent") or "")]
amp_in_parent = [g for g in groups if "&" in (g.get("parent") or "")]
amp_in_name = [g for g in groups if "&" in (g.get("name") or "")]

print(f"Groups with & in name: {len(amp_in_name)}")
print(f"Groups with & in parent: {len(amp_in_parent)}")
print(f"Groups with double-space in parent: {len(ds_in_parent)}")

for g in ds_in_parent:
    print(f"  name=[{g['name']}] parent=[{g['parent']}]")

print(f"\nSample groups with & in name:")
for g in amp_in_name[:5]:
    print(f"  name=[{g['name']}] parent=[{g.get('parent')}]")

db.close()

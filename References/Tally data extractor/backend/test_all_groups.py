"""Deep dive: list ALL groups from XML parse and check for Cash Adjustments"""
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
fixed = _fix_bare_ampersands(raw_xml)
parser = etree.XMLParser(recover=True, huge_tree=True, resolve_entities=False, no_network=True)
root = etree.fromstring(fixed.encode("utf-8", errors="ignore"), parser)

print(f"Root tag: {root.tag}")
print(f"Direct children tags: {set(c.tag for c in root)}")

# Count all GROUP elements
all_groups = list(root.iter("GROUP"))
print(f"Total GROUP elements found: {len(all_groups)}")

# For each GROUP, show name + parent + how name/parent are obtained
found_cash = False
for grp in all_groups:
    name_el = grp.find("NAME")
    parent_el = grp.find("PARENT")
    
    name_text = name_el.text.strip() if name_el is not None and name_el.text else ""
    name_attr = grp.get("NAME", "")
    name = name_text or name_attr
    
    parent_text = parent_el.text.strip() if parent_el is not None and parent_el.text else ""
    parent_itertext = "".join(parent_el.itertext()).strip() if parent_el is not None else ""
    
    # Show if parent has & or double-space issue
    if "  " in parent_text or (parent_itertext != parent_text and "&" in parent_itertext):
        print(f"\nISSUE: name=[{name}]")
        print(f"  parent .text      = {repr(parent_text)}")
        print(f"  parent itertext() = {repr(parent_itertext)}")
        if parent_el is not None:
            print(f"  parent raw XML    = {etree.tostring(parent_el, encoding='unicode')[:200]}")
    
    if "Cash Adjustments" in name or "Cash Adjustments" in name_attr:
        found_cash = True
        print(f"\n*** FOUND Cash Adjustments ***")
        print(f"  name_el.text = {repr(name_text)}")
        print(f"  name attr = {repr(name_attr)}")
        print(f"  parent_el.text = {repr(parent_text)}")
        print(f"  parent itertext = {repr(parent_itertext)}")
        if parent_el is not None:
            print(f"  parent raw = {etree.tostring(parent_el, encoding='unicode')[:200]}")

if not found_cash:
    print("\nCash Adjustments NOT found among GROUP elements!")
    # Check if it might be TEXT content somewhere
    xml_lower = raw_xml.lower()
    idx = xml_lower.find("cash adjustments")
    if idx >= 0:
        print(f"But found in raw XML at pos {idx}: ...{raw_xml[idx:idx+100]}...")

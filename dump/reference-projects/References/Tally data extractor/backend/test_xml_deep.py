"""Deep dive: look at actual XML structure for a group with & parent issue"""
import sys, os
sys.path.insert(0, os.path.dirname(__file__))
from sqlalchemy import text
from app.core.database import SessionLocal
from lxml import etree
from app.services.xml_parser import _fix_bare_ampersands
import re

db = SessionLocal()

# Get group raw XML
row = db.execute(text(
    "SELECT response_xml FROM raw_xml_store "
    "WHERE company_id = 5 AND request_type = 'groups' "
    "ORDER BY id DESC LIMIT 1"
)).fetchone()
db.close()

raw_xml = row[0]

# Apply fix and parse
fixed = _fix_bare_ampersands(raw_xml)
parser = etree.XMLParser(recover=True, huge_tree=True, resolve_entities=False, no_network=True)
root = etree.fromstring(fixed.encode("utf-8", errors="ignore"), parser)

# Find "Cash Adjustments" group and check its PARENT
for grp in root.iter("GROUP"):
    name_el = grp.find("NAME")
    parent_el = grp.find("PARENT")
    if name_el is not None and name_el.text and "Cash Adjustments" in name_el.text:
        print(f"=== Found: Cash Adjustments ===")
        print(f"  name_el.text = {name_el.text!r}")
        print(f"  name_el tag = {name_el.tag}, attrib = {name_el.attrib}")
        if parent_el is not None:
            print(f"  parent_el.text = {parent_el.text!r}")
            print(f"  parent_el tag = {parent_el.tag}, attrib = {parent_el.attrib}")
            print(f"  parent_el children = {[c.tag for c in parent_el]}")
            print(f"  parent itertext = {''.join(parent_el.itertext())!r}")
            # Print the raw XML of the parent element
            print(f"  parent raw = {etree.tostring(parent_el, encoding='unicode')!r}")
        else:
            print(f"  NO PARENT element found!")
        # Print raw XML of the group  
        grp_xml = etree.tostring(grp, encoding='unicode')
        print(f"\n  Group XML (first 500 chars):")
        print(f"  {grp_xml[:500]}")
        break

# Also check: does the GROUP tag have a NAME attribute with &?
print("\n=== GROUP elements with & in NAME attribute ===")
for grp in root.iter("GROUP"):
    name_attr = grp.get("NAME", "")
    if "Duties" in name_attr:
        print(f"  NAME attr = {name_attr!r}")
        name_el = grp.find("NAME")
        parent_el = grp.find("PARENT") 
        nt = repr(name_el.text) if name_el is not None else 'None'
        pt = repr(parent_el.text) if parent_el is not None else 'None'
        pit = repr(''.join(parent_el.itertext())) if parent_el is not None else 'None'
        print(f"  name.text = {nt}")
        print(f"  parent.text = {pt}")
        print(f"  parent itertext = {pit}")

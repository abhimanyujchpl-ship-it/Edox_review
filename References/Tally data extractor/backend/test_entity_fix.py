"""Test: does removing resolve_entities=False fix the & parsing?"""
import sys, os
sys.path.insert(0, os.path.dirname(__file__))
from sqlalchemy import text as sa_text
from app.core.database import SessionLocal
from lxml import etree
from app.services.xml_parser import _fix_bare_ampersands
import re

db = SessionLocal()
row = db.execute(sa_text(
    "SELECT response_xml FROM raw_xml_store "
    "WHERE company_id = 5 AND request_type = 'groups' "
    "ORDER BY id DESC LIMIT 1"
)).fetchone()
db.close()

raw_xml = row[0]
fixed = _fix_bare_ampersands(raw_xml)

# Count invalid char refs
invalid_refs = re.findall(r'&#(\d+);', fixed)
invalid_chars = [c for c in invalid_refs if int(c) < 32 and int(c) not in (9, 10, 13)]
print(f"Invalid char refs (control chars): {len(invalid_chars)}")
if invalid_chars:
    for c in set(invalid_chars):
        count = invalid_chars.count(c)
        print(f"  &#;{c}; appears {count} times")

# Test 1: With resolve_entities=False (current — broken)
parser1 = etree.XMLParser(recover=True, huge_tree=True, resolve_entities=False, no_network=True)
root1 = etree.fromstring(fixed.encode("utf-8", errors="ignore"), parser1)
groups1 = []
for grp in root1.iter("GROUP"):
    parent_el = grp.find("PARENT")
    parent = parent_el.text.strip() if parent_el is not None and parent_el.text else ""
    name = grp.get("NAME", "")
    groups1.append((name, parent))

ds1 = [(n, p) for n, p in groups1 if "  " in p]
amp1 = [(n, p) for n, p in groups1 if "&" in p]
print(f"\nTest 1 (resolve_entities=False): {len(ds1)} double-space parents, {len(amp1)} & parents")

# Test 2: With resolve_entities=True (default)
parser2 = etree.XMLParser(recover=True, huge_tree=True, no_network=True)
root2 = etree.fromstring(fixed.encode("utf-8", errors="ignore"), parser2)
groups2 = []
for grp in root2.iter("GROUP"):
    parent_el = grp.find("PARENT")
    parent = parent_el.text.strip() if parent_el is not None and parent_el.text else ""
    name = grp.get("NAME", "")
    groups2.append((name, parent))

ds2 = [(n, p) for n, p in groups2 if "  " in p]
amp2 = [(n, p) for n, p in groups2 if "&" in p]
print(f"Test 2 (resolve_entities=True):  {len(ds2)} double-space parents, {len(amp2)} & parents")

# Test 3: Strip invalid char refs first, then parse with resolve_entities=False
cleaned = re.sub(r'&#([0-8]|1[1-2]|1[4-9]|2\d|3[01]);', '', fixed)
parser3 = etree.XMLParser(recover=True, huge_tree=True, resolve_entities=False, no_network=True)
root3 = etree.fromstring(cleaned.encode("utf-8", errors="ignore"), parser3)
groups3 = []
for grp in root3.iter("GROUP"):
    parent_el = grp.find("PARENT")
    parent = parent_el.text.strip() if parent_el is not None and parent_el.text else ""
    name = grp.get("NAME", "")
    groups3.append((name, parent))

ds3 = [(n, p) for n, p in groups3 if "  " in p]
amp3 = [(n, p) for n, p in groups3 if "&" in p]
print(f"Test 3 (strip invalid refs + resolve_entities=False): {len(ds3)} double-space, {len(amp3)} &")

# Show sample for each
if amp2:
    print(f"\nSample correct parents (Test 2):")
    for n, p in amp2[:5]:
        print(f"  [{n}] parent=[{p}]")
if amp3:
    print(f"\nSample correct parents (Test 3):")
    for n, p in amp3[:5]:
        print(f"  [{n}] parent=[{p}]")

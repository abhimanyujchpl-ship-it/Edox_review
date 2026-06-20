"""Test: does resolve_entities=False cause & to be dropped from element.text?"""
from lxml import etree

xml = b'<ROOT><PARENT TYPE="String">Duties &amp; Taxes</PARENT><NAME>Reserves &amp; Surplus</NAME></ROOT>'

# With resolve_entities=False (current setting)
parser1 = etree.XMLParser(recover=True, huge_tree=True, resolve_entities=False, no_network=True)
root1 = etree.fromstring(xml, parser1)
parent1 = root1.find("PARENT")
name1 = root1.find("NAME")
print("=== resolve_entities=False ===")
print(f"  parent.text = {parent1.text!r}")
print(f"  name.text   = {name1.text!r}")
print(f"  parent itertext = {''.join(parent1.itertext())!r}")
print(f"  name itertext   = {''.join(name1.itertext())!r}")

# With resolve_entities=True (default)
parser2 = etree.XMLParser(recover=True, huge_tree=True, no_network=True)
root2 = etree.fromstring(xml, parser2)
parent2 = root2.find("PARENT")
name2 = root2.find("NAME")
print("\n=== resolve_entities=True (default) ===")
print(f"  parent.text = {parent2.text!r}")
print(f"  name.text   = {name2.text!r}")

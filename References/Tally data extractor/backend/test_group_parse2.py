"""Test: parse group XML through our actual parser and check parent field"""
import sys, os, traceback
sys.path.insert(0, os.path.dirname(__file__))
try:
    from app.services.tally_connector import TallyConnector
    from app.services import xml_parser
    
    connector = TallyConnector("localhost", 9000)
    sys.stdout.write("Fetching groups XML...\n")
    sys.stdout.flush()
    raw = connector.fetch_groups("HELIX PRIVATE LIMITED")
    sys.stdout.write(f"Groups XML: {len(raw)} chars\n")
    sys.stdout.flush()
    
    # Parse using our actual parser
    groups = xml_parser.parse_groups(raw)
    sys.stdout.write(f"Parsed {len(groups)} groups\n\n")
    
    for g in groups:
        parent = g.get("parent") or ""
        name = g.get("name") or ""
        if "&" in parent or "  " in parent:
            sys.stdout.write(f"  name=[{name}] parent=[{parent}]\n")
        if "&" in name:
            sys.stdout.write(f"  *HAS_AMP name=[{name}]\n")
    
    amp_count = sum(1 for g in groups if "&" in (g.get("parent") or ""))
    ds_count = sum(1 for g in groups if "  " in (g.get("parent") or ""))
    sys.stdout.write(f"\nGroups with & in parent: {amp_count}\n")
    sys.stdout.write(f"Groups with double-space in parent: {ds_count}\n")
    sys.stdout.flush()
except Exception as e:
    traceback.print_exc()
    sys.exit(1)

"""
XML Parser — Parses raw Tally XML responses into Python dicts
ready for database insertion.
"""
from lxml import etree
from typing import List, Dict, Any, Optional
from decimal import Decimal, InvalidOperation
import re
import logging

logger = logging.getLogger(__name__)


def _text(el, tag: str, default: str = "") -> str:
    child = el.find(tag)
    if child is not None and child.text:
        return child.text.strip()
    return default


def _decimal(el, tag: str) -> Optional[Decimal]:
    val = _text(el, tag)
    if not val:
        return None
    val = val.replace(",", "")
    # Tally sometimes puts negative sign or Dr/Cr
    val = re.sub(r"[^\d.\-]", "", val)
    try:
        return Decimal(val)
    except (InvalidOperation, ValueError):
        return None


def _bool(el, tag: str) -> bool:
    val = _text(el, tag).lower()
    return val in ("yes", "true", "1")


def _fix_bare_ampersands(text: str) -> str:
    """Fix bare '&' characters in Tally XML that are not valid XML entities.

    Tally often emits raw '&' in text content (e.g., "Reserves & Surplus")
    instead of the correct '&amp;'.  The lxml recover-mode parser silently
    drops bare '&', turning "Reserves & Surplus" into "Reserves  Surplus".
    This breaks group/ledger name matching throughout the application.

    This function replaces bare '&' with '&amp;', leaving valid XML entities
    (&amp; &lt; &gt; &apos; &quot; &#NNN; &#xHHH;) untouched.
    """
    return re.sub(r'&(?!(?:amp|lt|gt|apos|quot|#\d+|#x[\da-fA-F]+);)', '&amp;', text)


def _parse_root(xml_text: str, label: str):
    """Parse XML robustly; recover from invalid char refs/control chars."""
    try:
        fixed = _fix_bare_ampersands(xml_text or "")
        # Strip invalid XML 1.0 character references (e.g. &#4;) that Tally
        # sometimes emits.  These corrupt lxml's entity handling in recover
        # mode, causing valid &amp; entities to be silently dropped.
        # Valid chars: &#9; (tab), &#10; (LF), &#13; (CR), &#32;+
        fixed = re.sub(r'&#([0-8]|1[12]|1[4-9]|2\d|3[01]);', '', fixed)
        parser = etree.XMLParser(recover=True, huge_tree=True, resolve_entities=False, no_network=True)
        return etree.fromstring(fixed.encode("utf-8", errors="ignore"), parser=parser)
    except Exception as e:
        logger.error(f"{label} XML parse error: {e}")
        return None


def _has_real_name(el) -> bool:
    """Ignore CMPINFO summary counters like <LEDGER>0</LEDGER>."""
    name = _text(el, "NAME") or el.get("NAME", "")
    return bool(name.strip())


def parse_ledgers(xml_text: str) -> List[Dict[str, Any]]:
    results = []
    root = _parse_root(xml_text, "Ledger")
    if root is None:
        return results

    for ledger in root.iter("LEDGER"):
        if not _has_real_name(ledger):
            continue
        results.append({
            "name": (_text(ledger, "NAME") or ledger.get("NAME", "")).strip(),
            "parent": _text(ledger, "PARENT"),
            "opening_balance": _decimal(ledger, "OPENINGBALANCE"),
            "closing_balance": _decimal(ledger, "CLOSINGBALANCE"),
            "gstin": _text(ledger, "LEDGERGSTIN"),
            "address": _text(ledger, "ADDRESS"),
            "state": _text(ledger, "LEDSTATENAME"),
            "pincode": _text(ledger, "PINCODE"),
            "pan": _text(ledger, "INCOMETAXNUMBER"),
            "contact": _text(ledger, "LEDGERMOBILE"),
            "email": _text(ledger, "EMAIL"),
        })
    return results


def parse_stock_items(xml_text: str) -> List[Dict[str, Any]]:
    results = []
    root = _parse_root(xml_text, "StockItem")
    if root is None:
        return results

    for item in root.iter("STOCKITEM"):
        if not _has_real_name(item):
            continue
        results.append({
            "name": (_text(item, "NAME") or item.get("NAME", "")).strip(),
            "parent": _text(item, "PARENT"),
            "category": _text(item, "CATEGORY"),
            "base_unit": _text(item, "BASEUNITS"),
            "hsn_code": _text(item, ".//HSN") or _text(item, "HSNCODE"),
        })
    return results


def parse_groups(xml_text: str) -> List[Dict[str, Any]]:
    results = []
    root = _parse_root(xml_text, "Group")
    if root is None:
        return results
    for grp in root.iter("GROUP"):
        if not _has_real_name(grp):
            continue
        results.append({
            "name": (_text(grp, "NAME") or grp.get("NAME", "")).strip(),
            "parent": _text(grp, "PARENT"),
            "is_revenue": _bool(grp, "ISREVENUE"),
        })
    return results


def parse_voucher_types(xml_text: str) -> List[Dict[str, Any]]:
    results = []
    root = _parse_root(xml_text, "VoucherType")
    if root is None:
        return results
    for vt in root.iter("VOUCHERTYPE"):
        if not _has_real_name(vt):
            continue
        results.append({
            "name": _text(vt, "NAME") or vt.get("NAME", ""),
            "parent": _text(vt, "PARENT"),
            "numbering_method": _text(vt, "NUMBERINGMETHOD"),
        })
    return results


def parse_godowns(xml_text: str) -> List[Dict[str, Any]]:
    results = []
    root = _parse_root(xml_text, "Godown")
    if root is None:
        return results
    for g in root.iter("GODOWN"):
        if not _has_real_name(g):
            continue
        results.append({
            "name": _text(g, "NAME") or g.get("NAME", ""),
            "parent": _text(g, "PARENT"),
            "address": _text(g, "ADDRESS"),
        })
    return results


def parse_cost_centres(xml_text: str) -> List[Dict[str, Any]]:
    results = []
    root = _parse_root(xml_text, "CostCentre")
    if root is None:
        return results
    for cc in root.iter("COSTCENTRE"):
        if not _has_real_name(cc):
            continue
        results.append({
            "name": _text(cc, "NAME") or cc.get("NAME", ""),
            "parent": _text(cc, "PARENT"),
            "category": _text(cc, "CATEGORY"),
        })
    return results


def parse_units(xml_text: str) -> List[Dict[str, Any]]:
    results = []
    root = _parse_root(xml_text, "Unit")
    if root is None:
        return results
    for u in root.iter("UNIT"):
        symbol = _text(u, "SYMBOL") or u.get("NAME", "")
        if not symbol.strip():
            continue
        results.append({
            "symbol": symbol,
            "formal_name": _text(u, "FORMALNAME"),
            "is_simple_unit": _bool(u, "ISSIMPLEUNIT"),
        })
    return results


def _extract_cost_centre_allocations(entry_el, source_path: str, source_line_index: int) -> List[Dict[str, Any]]:
    """Extract cost-centre allocations from a ledger/allocation XML node."""
    if entry_el is None:
        return []

    nodes = list(entry_el.findall("COSTCENTREALLOCATIONS.LIST"))
    nodes.extend(entry_el.findall("CATEGORYALLOCATIONS.LIST/COSTCENTREALLOCATIONS.LIST"))
    nodes.extend(entry_el.findall(".//CATEGORYALLOCATIONS.LIST/COSTCENTREALLOCATIONS.LIST"))

    allocations: List[Dict[str, Any]] = []
    seen = set()
    for cc in nodes:
        cc_name = (_text(cc, "NAME") or _text(cc, "COSTCENTRENAME")).strip()
        if not cc_name:
            continue

        cc_amount = _decimal(cc, "AMOUNT") or Decimal("0")
        category_name = None
        parent = cc.getparent()
        if parent is not None and getattr(parent, "tag", "") == "CATEGORYALLOCATIONS.LIST":
            category_name = (_text(parent, "CATEGORY") or _text(parent, "NAME") or "").strip() or None

        dedupe_key = (cc_name.lower(), str(cc_amount), category_name or "")
        if dedupe_key in seen:
            continue
        seen.add(dedupe_key)

        allocations.append({
            "cost_centre_name": cc_name,
            "category_name": category_name,
            "amount": abs(cc_amount),
            "is_debit": cc_amount < 0,
            "source_path": source_path,
            "source_line_index": source_line_index,
        })
    return allocations


def parse_vouchers(xml_text: str) -> List[Dict[str, Any]]:
    """Parse voucher XML into structured dicts with header, ledger lines, inventory lines, tax lines."""
    results = []
    root = _parse_root(xml_text, "Voucher")
    if root is None:
        return results

    for v in root.iter("VOUCHER"):
        # Ignore summary counters like <VOUCHER>0</VOUCHER>
        if not any([
            _text(v, "VOUCHERNUMBER"),
            _text(v, "VOUCHERTYPENAME"),
            _text(v, "DATE"),
            _text(v, "GUID"),
            v.get("REMOTEID"),
            v.get("GUID"),
        ]):
            continue

        header = {
            "tally_guid": v.get("REMOTEID") or v.get("GUID") or _text(v, "GUID"),
            "voucher_number": _text(v, "VOUCHERNUMBER"),
            "voucher_type": _text(v, "VOUCHERTYPENAME"),
            "voucher_date": _text(v, "DATE"),
            "effective_date": _text(v, "EFFECTIVEDATE") or None,
            "party_name": _text(v, "PARTYLEDGERNAME"),
            "party_gstin": _text(v, "PARTYGSTIN"),
            "place_of_supply": _text(v, "PLACEOFSUPPLY"),
            "reference_number": _text(v, "REFERENCE"),
            "narration": _text(v, "NARRATION"),
            "is_cancelled": _bool(v, "ISCANCELLED"),
            "is_optional": _bool(v, "ISOPTIONAL"),
            # e-Invoice
            "irn": _text(v, "IRN") or None,
            "irn_ack_number": _text(v, "IRNACKNO") or None,
            # e-Way Bill
            "eway_bill_number": _text(v, "EWAYBILLNUMBER") or _text(v, "EWAYBILLNO") or None,
            # Transport
            "vehicle_number": _text(v, "VEHICLENUMBER") or None,
            "transport_mode": _text(v, "TRANSPORTMODE") or None,
            "transporter_name": _text(v, "TRANSPORTERNAME") or None,
            # Bill-to / Ship-to
            "bill_to_name": _text(v, "BUYERNAME") or None,
            "ship_to_name": _text(v, "CONSIGNEENAME") or None,
        }

        # Compute amount from ledger entries
        total_amount = Decimal("0")
        ledger_lines = []
        for le in v.iter("ALLLEDGERENTRIES.LIST"):
            amt = _decimal(le, "AMOUNT") or Decimal("0")
            line_index = len(ledger_lines)
            cost_allocations = _extract_cost_centre_allocations(le, "ALLLEDGERENTRIES.LIST", line_index)
            ledger_lines.append({
                "ledger_name": _text(le, "LEDGERNAME"),
                "amount": abs(amt),
                "is_debit": amt < 0,  # Tally convention: negative = debit
                "cost_centre": (
                    cost_allocations[0]["cost_centre_name"]
                    if cost_allocations
                    else (_text(le, "COSTCENTRENAME") or None)
                ),
                "cost_allocations": cost_allocations,
            })
            if amt < 0:
                total_amount += abs(amt)

        # Also check LEDGERENTRIES.LIST
        for le in v.iter("LEDGERENTRIES.LIST"):
            amt = _decimal(le, "AMOUNT") or Decimal("0")
            line_index = len(ledger_lines)
            cost_allocations = _extract_cost_centre_allocations(le, "LEDGERENTRIES.LIST", line_index)
            ledger_lines.append({
                "ledger_name": _text(le, "LEDGERNAME"),
                "amount": abs(amt),
                "is_debit": amt < 0,
                "cost_centre": (
                    cost_allocations[0]["cost_centre_name"]
                    if cost_allocations
                    else (_text(le, "COSTCENTRENAME") or None)
                ),
                "cost_allocations": cost_allocations,
            })

        header["amount"] = total_amount if total_amount else None

        inventory_lines = []
        for inv in v.iter("ALLINVENTORYENTRIES.LIST"):
            inventory_lines.append({
                "item_name": _text(inv, "STOCKITEMNAME"),
                "quantity": _decimal(inv, "ACTUALQTY") or _decimal(inv, "BILLEDQTY"),
                "rate": _decimal(inv, "RATE"),
                "amount": _decimal(inv, "AMOUNT"),
                "unit": None,
                "hsn_code": _text(inv, "HSNCODE") or None,
                "discount": _decimal(inv, "DISCOUNT"),
                "godown": _text(inv, "GODOWNNAME") or None,
            })
            # Extract ACCOUNTINGALLOCATIONS.LIST inside inventory entries
            # These contain the sales/purchase account allocations
            # Each inventory item has its own allocation — do NOT deduplicate
            for aa in inv.findall("ACCOUNTINGALLOCATIONS.LIST"):
                aa_name = _text(aa, "LEDGERNAME")
                aa_amt = _decimal(aa, "AMOUNT") or Decimal("0")
                line_index = len(ledger_lines)
                cost_allocations = _extract_cost_centre_allocations(
                    aa, "ALLINVENTORYENTRIES.LIST/ACCOUNTINGALLOCATIONS.LIST", line_index
                )
                if aa_name:
                    ledger_lines.append({
                        "ledger_name": aa_name,
                        "amount": abs(aa_amt),
                        "is_debit": aa_amt < 0,
                        "cost_centre": (
                            cost_allocations[0]["cost_centre_name"]
                            if cost_allocations
                            else (_text(aa, "COSTCENTRENAME") or None)
                        ),
                        "cost_allocations": cost_allocations,
                    })

        # Also check INVENTORYENTRIES.LIST
        for inv in v.iter("INVENTORYENTRIES.LIST"):
            inventory_lines.append({
                "item_name": _text(inv, "STOCKITEMNAME"),
                "quantity": _decimal(inv, "ACTUALQTY") or _decimal(inv, "BILLEDQTY"),
                "rate": _decimal(inv, "RATE"),
                "amount": _decimal(inv, "AMOUNT"),
                "unit": None,
                "hsn_code": _text(inv, "HSNCODE") or None,
                "discount": _decimal(inv, "DISCOUNT"),
                "godown": _text(inv, "GODOWNNAME") or None,
            })
            # Extract ACCOUNTINGALLOCATIONS.LIST inside inventory entries
            for aa in inv.findall("ACCOUNTINGALLOCATIONS.LIST"):
                aa_name = _text(aa, "LEDGERNAME")
                aa_amt = _decimal(aa, "AMOUNT") or Decimal("0")
                line_index = len(ledger_lines)
                cost_allocations = _extract_cost_centre_allocations(
                    aa, "INVENTORYENTRIES.LIST/ACCOUNTINGALLOCATIONS.LIST", line_index
                )
                if aa_name:
                    ledger_lines.append({
                        "ledger_name": aa_name,
                        "amount": abs(aa_amt),
                        "is_debit": aa_amt < 0,
                        "cost_centre": (
                            cost_allocations[0]["cost_centre_name"]
                            if cost_allocations
                            else (_text(aa, "COSTCENTRENAME") or None)
                        ),
                        "cost_allocations": cost_allocations,
                    })

        tax_lines = []
        # Basic tax extraction from ledger entries with tax-related names
        for le in ledger_lines:
            name_upper = (le.get("ledger_name") or "").upper()
            if not name_upper:
                continue
            tax_type = None
            if "CGST" in name_upper:
                tax_type = "CGST"
            elif "SGST" in name_upper or "UTGST" in name_upper:
                tax_type = "SGST"
            elif "IGST" in name_upper:
                tax_type = "IGST"
            elif "CESS" in name_upper:
                tax_type = "CESS"
            if tax_type:
                tax_lines.append({
                    "tax_type": tax_type,
                    "tax_amount": le["amount"],
                    "ledger_name": le["ledger_name"],
                })

        results.append({
            "header": header,
            "ledger_lines": ledger_lines,
            "inventory_lines": inventory_lines,
            "tax_lines": tax_lines,
        })

    return results

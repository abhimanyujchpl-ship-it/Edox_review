"""
XML Parser — Parses raw Tally XML responses into Python dicts
ready for database insertion.
"""
from io import BytesIO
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
    # Parse only the first numeric token to avoid accidental concatenation when
    # a field contains multiple unit expressions (for example "10 Nos = 9.875 Kg").
    m = re.search(r"[-+]?(?:\d+(?:\.\d+)?|\.\d+)", val)
    if not m:
        return None
    try:
        return Decimal(m.group(0))
    except (InvalidOperation, ValueError):
        return None


def _decimal_any(el, tags: list[str]) -> Optional[Decimal]:
    for tag in tags:
        val = _text(el, tag)
        if not val and tag.startswith(".//"):
            child = el.find(tag)
            if child is not None and child.text:
                val = child.text.strip()
        if not val:
            continue
        val = val.replace(",", "")
        m = re.search(r"[-+]?(?:\d+(?:\.\d+)?|\.\d+)", val)
        if not m:
            continue
        try:
            return Decimal(m.group(0))
        except (InvalidOperation, ValueError):
            continue
    return None


def _bool(el, tag: str) -> bool:
    val = _text(el, tag).lower()
    return val in ("yes", "true", "1")


def _text_any(el, tags: list[str], default: str = "") -> str:
    for t in tags:
        v = _text(el, t)
        if v:
            return v
    return default


def _text_list(el, list_tag: str) -> str:
    node = el.find(list_tag)
    if node is None:
        return ""
    parts: list[str] = []
    for c in node:
        if c.text and c.text.strip():
            parts.append(c.text.strip())
    return ", ".join(parts)


def _collect_inventory_entry_nodes(v) -> tuple[list[tuple[Any, str]], str]:
    # Prefer explicit direction-bearing lists when available.
    # Some Tally exports can expose multiple list flavors for the same voucher;
    # selecting one source family prevents accidental mirror double counting.
    in_nodes = list(v.iter("INVENTORYENTRIESIN.LIST"))
    out_nodes = list(v.iter("INVENTORYENTRIESOUT.LIST"))
    all_in_nodes = list(v.iter("ALLINVENTORYENTRIESIN.LIST"))
    all_out_nodes = list(v.iter("ALLINVENTORYENTRIESOUT.LIST"))
    all_nodes = list(v.iter("ALLINVENTORYENTRIES.LIST"))
    standard_nodes = list(v.iter("INVENTORYENTRIES.LIST"))
    inventory_alloc_nodes = list(v.iter("INVENTORYALLOCATIONS.LIST"))
    stock_item_alloc_nodes = list(v.iter("STOCKITEMALLOCATIONS.LIST"))

    tagged_nodes: list[tuple[Any, str]] = []
    labels: list[str] = []

    if in_nodes or out_nodes or all_in_nodes or all_out_nodes:
        if in_nodes:
            labels.append("INVENTORYENTRIESIN.LIST")
            tagged_nodes.extend((node, "in") for node in in_nodes)
        if out_nodes:
            labels.append("INVENTORYENTRIESOUT.LIST")
            tagged_nodes.extend((node, "out") for node in out_nodes)
        if all_in_nodes:
            labels.append("ALLINVENTORYENTRIESIN.LIST")
            tagged_nodes.extend((node, "in") for node in all_in_nodes)
        if all_out_nodes:
            labels.append("ALLINVENTORYENTRIESOUT.LIST")
            tagged_nodes.extend((node, "out") for node in all_out_nodes)
        return tagged_nodes, ", ".join(labels)

    if all_nodes:
        return [(node, "all") for node in all_nodes], "ALLINVENTORYENTRIES.LIST"

    if standard_nodes:
        return [(node, "standard") for node in standard_nodes], "INVENTORYENTRIES.LIST"

    # Voucher Register (legacy) exports can emit stock rows under
    # INVENTORYALLOCATIONS.LIST / STOCKITEMALLOCATIONS.LIST instead of
    # INVENTORYENTRIES*. Capture them as generic entries so downstream
    # direction classification can still apply.
    if inventory_alloc_nodes or stock_item_alloc_nodes:
        tagged: list[tuple[Any, str]] = []
        labels: list[str] = []
        if inventory_alloc_nodes:
            labels.append("INVENTORYALLOCATIONS.LIST")
            tagged.extend((node, "all") for node in inventory_alloc_nodes)
        if stock_item_alloc_nodes:
            labels.append("STOCKITEMALLOCATIONS.LIST")
            tagged.extend((node, "all") for node in stock_item_alloc_nodes)
        return tagged, ", ".join(labels)

    return [], ""


def _direction_from_deemed_positive(inv) -> str | None:
    # Tally emits directional hint even when entries are under ALL*/standard lists.
    # For inventory rows: Yes => inward, No => outward.
    raw = (_text(inv, "ISDEEMEDPOSITIVE") or _text(inv, "ISLASTDEEMEDPOSITIVE") or "").strip().lower()
    if not raw:
        return None
    if raw in {"yes", "true", "1"}:
        return "in"
    if raw in {"no", "false", "0"}:
        return "out"
    return None


def _inventory_allocation_parent_ledger(inv) -> Dict[str, Any]:
    """Return ledger context for stock allocations nested under ledger rows."""
    try:
        parent = inv.getparent()
    except Exception:
        parent = None

    while parent is not None:
        tag = getattr(parent, "tag", "") or ""
        if tag in {"ALLLEDGERENTRIES.LIST", "LEDGERENTRIES.LIST", "ACCOUNTINGALLOCATIONS.LIST"}:
            amount = _decimal(parent, "AMOUNT") or Decimal("0")
            return {
                "allocation_ledger_name": _text(parent, "LEDGERNAME") or None,
                "allocation_ledger_amount": float(abs(amount)),
                "allocation_ledger_is_debit": amount < 0,
                "allocation_parent_source": tag,
            }
        if tag == "VOUCHER":
            break
        try:
            parent = parent.getparent()
        except Exception:
            parent = None
    return {}


def _extract_unit_from_qty_text(raw: str) -> str | None:
    txt = (raw or "").strip()
    if not txt:
        return None
    m = re.match(r"^\s*[-+]?\d+(?:\.\d+)?\s*(.*)$", txt)
    if not m:
        return None
    unit = (m.group(1) or "").strip()
    return unit or None


def _safe_int(raw: str) -> int | None:
    txt = (raw or "").strip().replace(",", "")
    if not txt:
        return None
    try:
        return int(float(re.sub(r"[^\d.\-]", "", txt)))
    except Exception:
        return None


def _normalize_tally_date_text(raw: str) -> str | None:
    txt = (raw or "").strip()
    if not txt:
        return None
    if len(txt) >= 8 and txt[:8].isdigit():
        return f"{txt[0:4]}-{txt[4:6]}-{txt[6:8]}"
    return txt


def _tax_context_from_text(raw: str) -> Dict[str, bool]:
    normalized = re.sub(r"[^A-Z0-9]+", " ", (raw or "").upper()).strip()
    padded = f" {normalized} "
    is_rcm = (
        " RCM " in padded
        or " REVERSE CHARGE " in padded
        or " REVERSECHARGE " in padded
        or " REV CHARGE " in padded
    )
    is_import = (
        " IMPORT " in padded
        or " CUSTOMS " in padded
        or " BILL OF ENTRY " in padded
        or " BOE " in padded
        or " OVERSEAS " in padded
    )
    return {"is_rcm": is_rcm, "is_import": is_import}


def _extract_bill_allocations(entry_el) -> List[Dict[str, Any]]:
    """Extract bill-wise allocation rows from ledger entry nodes."""
    if entry_el is None:
        return []
    nodes = list(entry_el.findall("BILLALLOCATIONS.LIST"))
    if not nodes:
        nodes = list(entry_el.findall(".//BILLALLOCATIONS.LIST"))

    rows: List[Dict[str, Any]] = []
    seen = set()
    for b in nodes:
        name = (_text(b, "NAME") or _text(b, "BILLNAME") or "").strip()
        ref_type = (_text(b, "BILLTYPE") or _text(b, "TYPE") or "").strip()
        credit_period = (_text_any(b, ["BILLCREDITPERIOD", "CREDITPERIOD"]) or "").strip()
        due_date = (_text_any(b, ["BILLDUEDATE", "DUEDATE", "DUEDATEOFBILL"]) or "").strip()
        amt = _decimal(b, "AMOUNT") or Decimal("0")
        key = (name.lower(), ref_type.lower(), credit_period.lower(), due_date, str(amt))
        if key in seen:
            continue
        seen.add(key)
        rows.append({
            "type_of_ref": ref_type or None,
            "name": name or None,
            "credit_period": credit_period or None,
            "due_date": _normalize_tally_date_text(due_date) or None,
            "amount": float(abs(amt)),
            "is_debit": amt < 0,
        })
    clean_rows = []
    for row in rows:
        has_meta = any(
            [
                bool(row.get("type_of_ref")),
                bool(row.get("name")),
                bool(row.get("credit_period")),
                bool(row.get("due_date")),
            ]
        )
        amt = float(row.get("amount") or 0)
        if has_meta or abs(amt) > 0.0001:
            clean_rows.append(row)
    return clean_rows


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


def _fit_text(value: str, max_len: int) -> str:
    if not value:
        return ""
    text = value.strip()
    if len(text) <= max_len:
        return text
    return text[:max_len]


def _normalize_pan(value: str) -> str:
    """Extract a valid PAN token when possible; otherwise hard-limit to DB size."""
    raw = (value or "").strip().upper()
    if not raw:
        return ""
    compact = re.sub(r"[^A-Z0-9]", "", raw)
    match = re.search(r"[A-Z]{5}[0-9]{4}[A-Z]", compact)
    if match:
        return match.group(0)
    return _fit_text(raw, 15)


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
            "name": _fit_text((_text(ledger, "NAME") or ledger.get("NAME", "")).strip(), 500),
            "parent": _fit_text(_text(ledger, "PARENT"), 500),
            "primary_group": _fit_text(_text(ledger, "PRIMARYGROUP"), 255),
            "opening_balance": _decimal(ledger, "OPENINGBALANCE"),
            "closing_balance": _decimal(ledger, "CLOSINGBALANCE"),
            "gstin": _fit_text(_text(ledger, "LEDGERGSTIN"), 20),
            "address": _text(ledger, "ADDRESS"),
            "state": _fit_text(_text(ledger, "LEDSTATENAME"), 100),
            "pincode": _fit_text(_text(ledger, "PINCODE"), 32),
            "pan": _normalize_pan(_text(ledger, "INCOMETAXNUMBER")),
            "contact": _fit_text(_text(ledger, "LEDGERMOBILE"), 255),
            "email": _fit_text(_text(ledger, "EMAIL"), 255),
        })
    return results


def parse_stock_items(xml_text: str) -> List[Dict[str, Any]]:
    def _qty_num(raw: str) -> Optional[Decimal]:
        txt = (raw or "").strip()
        if not txt:
            return None
        m = re.match(r"^\s*([\-+]?\d[\d,]*(?:\.\d+)?)", txt)
        if not m:
            return None
        try:
            return Decimal(m.group(1).replace(",", ""))
        except Exception:
            return None

    def _rate_parts(raw: str) -> tuple[Optional[Decimal], Optional[str]]:
        txt = (raw or "").strip()
        if not txt:
            return None, None
        if "/" in txt:
            amount_part, unit_part = txt.split("/", 1)
        else:
            amount_part, unit_part = txt, ""
        amount_part = re.sub(r"[^\d.\-]", "", amount_part.strip())
        unit_part = (unit_part or "").strip() or None
        if not amount_part:
            return None, unit_part
        try:
            return Decimal(amount_part), unit_part
        except Exception:
            return None, unit_part

    def _opening_qty_parts(raw: str) -> Dict[str, Any]:
        txt = (raw or "").strip()
        if not txt:
            return {}
        m = re.match(
            r"^\s*([\-+]?\d+(?:\.\d+)?)\s*([A-Za-z]+)\s*=\s*([\-+]?\d+(?:\.\d+)?)\s*([A-Za-z]+)\s*$",
            txt,
        )
        if not m:
            return {}
        try:
            return {
                "opening_qty_primary": float(Decimal(m.group(1))),
                "opening_qty_primary_unit": m.group(2),
                "opening_qty_alt": float(Decimal(m.group(3))),
                "opening_qty_alt_unit": m.group(4),
            }
        except Exception:
            return {}

    def _norm_key(raw: str) -> str:
        return re.sub(r"\s+", " ", (raw or "").strip().lower())

    def _extract_godown_openings(el) -> tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
        by_godown: Dict[str, Dict[str, Any]] = {}
        by_batch: List[Dict[str, Any]] = []
        zero = Decimal("0")

        for batch in el.findall(".//BATCHALLOCATIONS.LIST"):
            godown_name = (_text(batch, "GODOWNNAME") or "Main Location").strip() or "Main Location"
            batch_name = (_text(batch, "BATCHNAME") or _text(batch, "NAME") or "").strip() or None
            opening_qty_raw = _text(batch, "OPENINGBALANCE")
            opening_value_raw = _decimal(batch, "OPENINGVALUE")
            opening_rate_raw = _text(batch, "OPENINGRATE")

            opening_qty = _qty_num(opening_qty_raw) or zero
            opening_value = abs(opening_value_raw or zero)
            opening_rate_value, opening_rate_unit = _rate_parts(opening_rate_raw)

            if opening_qty == zero and opening_value == zero:
                continue

            by_batch.append(
                {
                    "godown": godown_name,
                    "batch_name": batch_name,
                    "opening_qty": float(opening_qty),
                    "opening_value": float(opening_value),
                    "opening_rate_value": (float(opening_rate_value) if opening_rate_value is not None else None),
                    "opening_rate_unit": opening_rate_unit,
                    "opening_qty_text": opening_qty_raw or None,
                    "opening_rate_text": opening_rate_raw or None,
                }
            )

            key = _norm_key(godown_name)
            slot = by_godown.get(key)
            if slot is None:
                slot = {
                    "godown": godown_name,
                    "opening_qty": zero,
                    "opening_value": zero,
                }
                by_godown[key] = slot
            slot["opening_qty"] += opening_qty
            slot["opening_value"] += opening_value

        godown_rows: List[Dict[str, Any]] = []
        for slot in by_godown.values():
            qty = slot["opening_qty"]
            value = slot["opening_value"]
            rate = (value / qty) if qty != zero else None
            godown_rows.append(
                {
                    "godown": slot["godown"],
                    "opening_qty": float(qty),
                    "opening_value": float(value),
                    "opening_rate_value": (float(rate) if rate is not None else None),
                }
            )

        godown_rows.sort(key=lambda x: (x.get("godown") or "").lower())
        by_batch.sort(key=lambda x: ((x.get("godown") or "").lower(), (x.get("batch_name") or "").lower()))
        return godown_rows, by_batch

    def _extract_gst_rate(el) -> Optional[Decimal]:
        cgst = Decimal("0")
        sgst = Decimal("0")
        igst = Decimal("0")
        for rl in el.findall(".//GSTDETAILS.LIST/STATEWISEDETAILS.LIST/RATEDETAILS.LIST"):
            duty = (_text(rl, "GSTRATEDUTYHEAD") or "").strip().upper()
            rate = _decimal(rl, "GSTRATE") or Decimal("0")
            if "IGST" in duty:
                igst = max(igst, rate)
            elif "CGST" in duty:
                cgst = max(cgst, rate)
            elif "SGST" in duty or "UTGST" in duty:
                sgst = max(sgst, rate)
        if igst > 0:
            return igst
        if cgst > 0 or sgst > 0:
            return cgst + sgst
        return None

    results = []
    root = _parse_root(xml_text, "StockItem")
    if root is None:
        return results

    for item in root.iter("STOCKITEM"):
        if not _has_real_name(item):
            continue
        opening_qty_raw = _text(item, "OPENINGBALANCE")
        opening_rate_raw = _text(item, "OPENINGRATE")
        opening_qty_meta = _opening_qty_parts(opening_qty_raw)
        opening_rate_value, opening_rate_unit = _rate_parts(opening_rate_raw)
        godown_openings, godown_opening_batches = _extract_godown_openings(item)
        gst_rate = _extract_gst_rate(item)
        hsn = _text(item, ".//HSNDETAILS.LIST/HSNCODE") or _text(item, ".//HSN") or _text(item, "HSNCODE")
        base_unit = _text(item, "BASEUNITS")
        alt_unit = _text(item, "ADDITIONALUNITS") or None
        conversion_raw = _text(item, "CONVERSION") or None
        gst_conv_unit = _text(item, "GSTCONVUNIT") or None
        conversion_text = None
        rhs = gst_conv_unit or conversion_raw
        if rhs and alt_unit and base_unit:
            conversion_text = f"1 {alt_unit} = {rhs} {base_unit}"
        extra = {
            "stock_group": _text(item, "PARENT") or None,
            "gst_applicability": _text(item, "GSTAPPLICABLE") or None,
            "gst_type_of_supply": _text(item, "GSTTYPEOFSUPPLY") or None,
            "gst_taxability": _text(item, ".//GSTDETAILS.LIST/TAXABILITY") or None,
            "gst_details_source": _text(item, ".//GSTDETAILS.LIST/SRCOFGSTDETAILS") or None,
            "hsn_details_source": _text(item, ".//HSNDETAILS.LIST/SRCOFHSNDETAILS") or None,
            "reporting_uom": _text(item, ".//REPORTINGUOMDETAILS.LIST/REPORTINGUOMNAME") or _text(item, "GSTREPUOM") or None,
            "alt_unit": alt_unit,
            "conversion": conversion_raw,
            "gst_conv_unit": gst_conv_unit,
            "conversion_text": conversion_text,
            "opening_qty_text": opening_qty_raw or None,
            "opening_rate_text": opening_rate_raw or None,
            "opening_rate_value": (float(opening_rate_value) if opening_rate_value is not None else None),
            "opening_rate_unit": opening_rate_unit,
            "godown_openings": godown_openings or None,
            "godown_opening_batches": godown_opening_batches or None,
            **opening_qty_meta,
        }
        results.append({
            "name": (_text(item, "NAME") or item.get("NAME", "")).strip(),
            "parent": _text(item, "PARENT"),
            "category": _text(item, "CATEGORY"),
            "base_unit": base_unit,
            "hsn_code": hsn or None,
            "gst_rate": gst_rate,
            "opening_balance_qty": _qty_num(opening_qty_raw),
            "opening_balance_value": abs(_decimal(item, "OPENINGVALUE") or Decimal("0")),
            "extra": {k: v for k, v in extra.items() if v not in (None, "")},
        })
    return results


def parse_stock_groups(xml_text: str) -> Dict[str, Dict[str, Any]]:
    """Parse stock-group statutory details for inheritance fallback."""
    root = _parse_root(xml_text, "StockGroup")
    if root is None:
        return {}
    out: Dict[str, Dict[str, Any]] = {}
    for grp in root.iter("STOCKGROUP"):
        name = (_text(grp, "NAME") or grp.get("NAME", "")).strip()
        if not name:
            continue
        hsn = _text(grp, ".//HSNDETAILS.LIST/HSNCODE") or _text(grp, "HSNCODE")
        taxability = _text(grp, ".//GSTDETAILS.LIST/TAXABILITY") or None
        report_uom = _text(grp, ".//REPORTINGUOMDETAILS.LIST/REPORTINGUOMNAME") or _text(grp, "GSTREPUOM") or None
        cgst = sgst = igst = Decimal("0")
        for rl in grp.findall(".//GSTDETAILS.LIST/STATEWISEDETAILS.LIST/RATEDETAILS.LIST"):
            duty = (_text(rl, "GSTRATEDUTYHEAD") or "").strip().upper()
            rate = _decimal(rl, "GSTRATE") or Decimal("0")
            if "IGST" in duty:
                igst = max(igst, rate)
            elif "CGST" in duty:
                cgst = max(cgst, rate)
            elif "SGST" in duty or "UTGST" in duty:
                sgst = max(sgst, rate)
        gst_rate = igst if igst > 0 else (cgst + sgst if (cgst > 0 or sgst > 0) else None)
        out[name] = {
            "hsn_code": hsn or None,
            "gst_rate": gst_rate,
            "gst_taxability": taxability,
            "reporting_uom": report_uom,
            "gst_details_source": _text(grp, ".//GSTDETAILS.LIST/SRCOFGSTDETAILS") or None,
            "hsn_details_source": _text(grp, ".//HSNDETAILS.LIST/SRCOFHSNDETAILS") or None,
        }
    return out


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
            "primary_group": _fit_text(_text(grp, "PRIMARYGROUP"), 255),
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
            "party_name": _text_any(v, ["PARTYLEDGERNAME", "PARTYNAME", "BASICBASEPARTYNAME"]),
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
            "eway_bill_number": _text_any(v, ["EWAYBILLNUMBER", "EWAYBILLNO", "VATWAYBILLNO", "VATWAYBILLNUMBER"]) or None,
            # Transport
            "vehicle_number": _text_any(v, ["VEHICLENUMBER", "GOODSVEHICLENUMBER", "VATVEHICLENUMBER", "VATVEHICLENO"]) or None,
            "transport_mode": _text_any(v, ["TRANSPORTMODE", "TRANSPORT"]),  # dispatch/transport info
            "transporter_name": _text_any(v, ["TRANSPORTERNAME", "TRANSPORTER", "CARRIERNAME"]) or None,
            "transporter_id": _text_any(v, ["TRANSPORTERID", "TRANSPORTERGSTIN"]) or None,
            "distance_km": _safe_int(_text_any(v, ["DISTANCE", "DISTANCEKM"])),
            # Bill-to / Ship-to
            "bill_to_name": _text_any(v, ["BUYERNAME", "BASICBUYERNAME", "PARTYNAME"]) or None,
            "ship_to_name": _text(v, "CONSIGNEENAME") or None,
            "bill_to_address": _text_list(v, "BASICBUYERADDRESS.LIST") or _text_list(v, "BUYERADDRESS.LIST") or None,
            "ship_to_address": _text_list(v, "BASICSHIPTOADDRESS.LIST") or _text_list(v, "CONSIGNEEADDRESS.LIST") or None,
            "entered_by": _text(v, "ENTEREDBY") or None,
            "altered_by": _text(v, "ALTEREDBY") or None,
        }
        header_extra: Dict[str, Any] = {}

        # Additional transport/e-way/dispatch fields often available only in
        # specific voucher layouts; store in header.extra for reporting UI.
        header_extra["eway_bill_status"] = _text_any(v, ["EWAYBILLSTATUS", "EWAYBILLSTATUSTEXT"]) or None
        header_extra["eway_bill_date"] = _text_any(v, ["EWAYBILLDATE", "EWAYBILLGENDATE", "EWAYDATE"]) or None
        header_extra["dispatch_from"] = _text_any(v, ["DISPATCHFROM", "DISPATCHFROMPLACE", "DISPATCHFROMLOCATION"]) or None
        header_extra["dispatch_from_name"] = _text(v, "DISPATCHFROMNAME") or None
        header_extra["dispatch_from_state"] = _text(v, "DISPATCHFROMSTATENAME") or None
        header_extra["dispatch_from_pincode"] = _text(v, "DISPATCHFROMPINCODE") or None
        header_extra["dispatched_through"] = _text_any(v, ["DISPATCHEDTHROUGH", "DISPATCHTHROUGH", "TRANSPORTMODE"]) or None
        header_extra["dispatch_date"] = _text_any(v, ["DISPATCHDATE"]) or None
        header_extra["dispatch_destination"] = _text_any(v, ["DESTINATION", "DISPATCHDESTINATION"]) or None
        header_extra["dispatch_doc_no"] = _text_any(v, ["DISPATCHDOCNO", "DISPATCHDOCUMENTNO", "BASICORDERREFNO"]) or None
        header_extra["carrier_name_agent"] = _text_any(v, ["CARRIERNAME", "CARRIERNAMEAGENT", "AGENTNAME"]) or None
        header_extra["lr_rr_no"] = _text_any(v, ["BILLOFLADINGNO", "BILLOFLADINGLRRRNO", "LRRRNO", "LORRYRECEIPTNO"]) or None
        header_extra["lr_rr_date"] = _text_any(v, ["BILLOFLADINGDATE", "LRRRDATE", "LORRYRECPTDATE", "AIRWAYBILLDATE"]) or None
        header_extra["vehicle_type"] = _text_any(v, ["VEHICLETYPE", "TRANSPORTVEHICLETYPE", "PARTBVEHICLETYPE"]) or None
        header_extra["part_b_mode"] = _text_any(v, ["PARTBMODE", "TRANSPORTMODEPARTB"]) or None
        header_extra["part_b_doc_no"] = _text_any(v, ["PARTBDOCNO", "PARTBDOCUMENTNO"]) or None
        header_extra["part_b_doc_date"] = _text_any(v, ["PARTBDOCDATE", "PARTBDOCUMENTDATE"]) or None
        header_extra["place_of_party"] = _text_any(v, ["PLACEOFPARTY", "PLACEOFSUPPLY"]) or None
        header_extra["country"] = _text_any(v, ["COUNTRYOFRESIDENCE", "COUNTRY"]) or None
        header_extra["gst_registration_type"] = _text_any(v, ["GSTREGISTRATIONTYPE", "PARTYGSTREGISTRATIONTYPE"]) or None
        header_extra["mailing_name"] = _text_any(v, ["MAILINGNAME", "PARTYMAILINGNAME"]) or None
        header_extra["address_type"] = _text_any(v, ["ADDRESSTYPE", "PARTYADDRESSTYPE"]) or None
        header_extra["party_pincode"] = _text(v, "PARTYPINCODE") or None
        header_extra["bill_to_place"] = _text(v, "BILLTOPLACE") or None
        header_extra["ship_to_place"] = _text(v, "SHIPTOPLACE") or None
        header_extra["eway_applicable"] = _text(v, "ISEWAYBILLAPPLICABLE") or None

        # Compute amount from ledger entries. Prefer ALL* nodes when available
        # because many Tally responses mirror the same data in both ALL* and
        # non-ALL lists, which otherwise causes duplicate ledger lines.
        total_amount = Decimal("0")
        ledger_lines = []
        all_ledger_entries = list(v.iter("ALLLEDGERENTRIES.LIST"))
        ledger_entry_nodes = all_ledger_entries or list(v.iter("LEDGERENTRIES.LIST"))
        ledger_source_label = "ALLLEDGERENTRIES.LIST" if all_ledger_entries else "LEDGERENTRIES.LIST"

        for le in ledger_entry_nodes:
            amt = _decimal(le, "AMOUNT") or Decimal("0")
            line_index = len(ledger_lines)
            cost_allocations = _extract_cost_centre_allocations(le, ledger_source_label, line_index)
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
                "bill_allocations": _extract_bill_allocations(le),
                "extra": {"source": "voucher_ledger_entries"},
            })
            if amt < 0:
                total_amount += abs(amt)

        header["amount"] = total_amount if total_amount else None

        inventory_lines = []
        inventory_entry_nodes, inv_source_label = _collect_inventory_entry_nodes(v)

        for inv, inventory_direction in inventory_entry_nodes:
            derived_direction = inventory_direction
            if derived_direction not in {"in", "out"}:
                derived_direction = _direction_from_deemed_positive(inv) or inventory_direction
            qty_text = (
                _text(inv, "ACTUALQTY")
                or _text(inv, "BILLEDQTY")
                or _text_any(inv, [
                    ".//BATCHALLOCATIONS.LIST/ACTUALQTY",
                    ".//BATCHALLOCATIONS.LIST/BILLEDQTY",
                    ".//ACCOUNTINGALLOCATIONS.LIST/ACTUALQTY",
                    ".//ACCOUNTINGALLOCATIONS.LIST/BILLEDQTY",
                ])
            )
            godown_name = _text(inv, "GODOWNNAME") or _text(inv, "DESTINATIONGODOWNNAME")
            batch_name = _text(inv, "BATCHNAME") or _text(inv, "BASICBATCHNAME")
            tracking_no = _text_any(inv, ["TRACKINGNUMBER", "ORDERNO", "BATCHORDERNO"])
            if not batch_name:
                batch_name = _text_any(inv, [".//BATCHALLOCATIONS.LIST/BATCHNAME", ".//BATCHALLOCATIONS.LIST/NAME"])
            if not godown_name:
                godown_name = _text_any(inv, [".//BATCHALLOCATIONS.LIST/GODOWNNAME", ".//BATCHALLOCATIONS.LIST/DESTINATIONGODOWNNAME"])
            quantity_value = _decimal_any(inv, [
                "ACTUALQTY",
                "BILLEDQTY",
                ".//BATCHALLOCATIONS.LIST/ACTUALQTY",
                ".//BATCHALLOCATIONS.LIST/BILLEDQTY",
                ".//ACCOUNTINGALLOCATIONS.LIST/ACTUALQTY",
                ".//ACCOUNTINGALLOCATIONS.LIST/BILLEDQTY",
            ])
            rate_value = _decimal_any(inv, [
                "RATE",
                ".//BATCHALLOCATIONS.LIST/RATE",
                ".//ACCOUNTINGALLOCATIONS.LIST/RATE",
            ])
            amount_value = _decimal_any(inv, [
                "AMOUNT",
                ".//BATCHALLOCATIONS.LIST/AMOUNT",
                ".//ACCOUNTINGALLOCATIONS.LIST/AMOUNT",
            ])
            item_name = _text_any(inv, ["STOCKITEMNAME", "ITEMNAME"])
            if item_name:
                parent_ledger_context = _inventory_allocation_parent_ledger(inv)
                inventory_lines.append({
                    "item_name": item_name,
                    "quantity": quantity_value,
                    "rate": rate_value,
                    "amount": amount_value,
                    "unit": _extract_unit_from_qty_text(qty_text),
                    "hsn_code": _text(inv, "HSNCODE") or None,
                    "discount": _decimal(inv, "DISCOUNT"),
                    "godown": godown_name or None,
                    "batch_name": batch_name or None,
                    "tracking_number": tracking_no or None,
                    "extra": {
                        "direction": derived_direction or None,
                        "source": inv.tag or None,
                        "is_deemed_positive": (_text(inv, "ISDEEMEDPOSITIVE") or None),
                        "is_last_deemed_positive": (_text(inv, "ISLASTDEEMEDPOSITIVE") or None),
                        **{k: v for k, v in parent_ledger_context.items() if v not in (None, "")},
                    },
                })
            # Extract ACCOUNTINGALLOCATIONS.LIST inside inventory entries
            # These contain the sales/purchase account allocations
            # Each inventory item has its own allocation — do NOT deduplicate
            for aa in inv.findall("ACCOUNTINGALLOCATIONS.LIST"):
                aa_name = _text(aa, "LEDGERNAME")
                aa_amt = _decimal(aa, "AMOUNT") or Decimal("0")
                line_index = len(ledger_lines)
                cost_allocations = _extract_cost_centre_allocations(
                    aa, f"{inv_source_label}/ACCOUNTINGALLOCATIONS.LIST", line_index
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
                        "bill_allocations": _extract_bill_allocations(aa),
                        "extra": {"source": "item_accounting_allocation"},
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
                tax_context = _tax_context_from_text(le.get("ledger_name") or "")
                tax_lines.append({
                    "tax_type": tax_type,
                    "tax_amount": le["amount"],
                    "ledger_name": le["ledger_name"],
                    "extra": tax_context,
                })

        results.append({
            "header": {**header, "extra": {k: v for k, v in header_extra.items() if v not in (None, "")}},
            "ledger_lines": ledger_lines,
            "inventory_lines": inventory_lines,
            "tax_lines": tax_lines,
        })

    return results


def to_core_voucher(voucher: Dict[str, Any]) -> Dict[str, Any]:
    """Reduce voucher payload to core fields for fast phase-1 ingestion."""
    h = dict(voucher.get("header", {}))
    for k in (
        "irn",
        "irn_ack_number",
        "eway_bill_number",
        "vehicle_number",
        "transport_mode",
        "transporter_name",
        "bill_to_name",
        "ship_to_name",
    ):
        h[k] = None

    ledger_lines = []
    for line in voucher.get("ledger_lines", []):
        item = dict(line)
        item["cost_allocations"] = []
        ledger_lines.append(item)

    return {
        "header": h,
        "ledger_lines": ledger_lines,
        "inventory_lines": voucher.get("inventory_lines", []),
        "tax_lines": [],
    }


def parse_vouchers_mode(xml_text: str, mode: str = "full") -> List[Dict[str, Any]]:
    parsed = parse_vouchers(xml_text)
    if mode == "core":
        return [to_core_voucher(v) for v in parsed]
    return parsed


def iter_vouchers_stream(xml_text: str, mode: str = "full"):
    """Stream vouchers using iterparse; returns one parsed voucher at a time."""
    fixed = _fix_bare_ampersands(xml_text or "")
    fixed = re.sub(r'&#([0-8]|1[12]|1[4-9]|2\d|3[01]);', '', fixed)
    parser = etree.XMLParser(recover=True, huge_tree=True, resolve_entities=False, no_network=True)
    try:
        for _, elem in etree.iterparse(
            BytesIO(fixed.encode("utf-8", errors="ignore")),
            events=("end",),
            tag="VOUCHER",
            remove_comments=True,
            remove_pis=True,
            huge_tree=True,
        ):
            snippet = (
                "<ENVELOPE><BODY><DATA><COLLECTION>"
                + etree.tostring(elem, encoding="unicode")
                + "</COLLECTION></DATA></BODY></ENVELOPE>"
            )
            rows = parse_vouchers_mode(snippet, mode=mode)
            if rows:
                yield rows[0]
            elem.clear()
    except Exception as e:
        logger.error("Stream voucher parse error: %s", e)

"""
Map Zoho Books API payloads into the existing connector persistence shapes.

The downstream sync engine stores Tally-shaped dictionaries. This module keeps
Zoho-specific field handling isolated and emits that same neutral shape.
"""
from __future__ import annotations

from datetime import date
from decimal import Decimal, InvalidOperation
from typing import Any
import re

from app.modules.connectors.services.zoho_books_connector import (
    ZOHO_BOOKS_TRANSACTION_ENDPOINTS,
)


def _text(value: Any) -> str:
    if value is None:
        return ""
    return str(value).strip()


def _first(obj: dict[str, Any], names: list[str], default: str = "") -> str:
    for name in names:
        value = _text(obj.get(name))
        if value:
            return value
    return default


def _decimal(value: Any) -> Decimal:
    if value in (None, ""):
        return Decimal("0")
    if isinstance(value, Decimal):
        return value
    try:
        text = str(value).replace(",", "").strip()
        if not text:
            return Decimal("0")
        return Decimal(text)
    except (InvalidOperation, ValueError):
        return Decimal("0")


def _float(value: Any) -> float | None:
    number = _decimal(value)
    return float(number) if number != 0 else None


def _fit(value: Any, max_len: int) -> str:
    text = _text(value)
    return text[:max_len] if len(text) > max_len else text


def _clean_extra(data: dict[str, Any]) -> dict[str, Any]:
    clean: dict[str, Any] = {}
    for key, value in data.items():
        if value in (None, ""):
            continue
        if isinstance(value, Decimal):
            clean[key] = float(value)
        elif isinstance(value, (str, int, float, bool)):
            clean[key] = value
        else:
            clean[key] = value
    return clean


def _iso_to_tally_date(value: Any) -> str:
    text = _text(value)
    if not text:
        return ""
    if len(text) >= 10 and text[4] == "-" and text[7] == "-":
        return f"{text[0:4]}{text[5:7]}{text[8:10]}"
    if len(text) >= 8 and text[:8].isdigit():
        return text[:8]
    return ""


def _parse_iso_date(value: Any) -> date | None:
    text = _text(value)
    if not text:
        return None
    try:
        return date.fromisoformat(text[:10])
    except Exception:
        return None


def _in_range(value: Any, from_date: str | None, to_date: str | None) -> bool:
    current = _parse_iso_date(value)
    if current is None:
        return True
    start = _parse_iso_date(from_date)
    end = _parse_iso_date(to_date)
    if start and current < start:
        return False
    if end and current > end:
        return False
    return True


def _address_text(address: dict[str, Any] | None) -> str:
    if not isinstance(address, dict):
        return ""
    parts = [
        address.get("attention"),
        address.get("address"),
        address.get("street2"),
        address.get("city"),
        address.get("state"),
        address.get("zip"),
        address.get("country"),
    ]
    return ", ".join(_text(part) for part in parts if _text(part))


def _pan_from_contact(contact: dict[str, Any]) -> str:
    raw = _first(contact, ["pan_no", "pan", "tax_reg_no"])
    compact = re.sub(r"[^A-Z0-9]", "", raw.upper())
    match = re.search(r"[A-Z]{5}[0-9]{4}[A-Z]", compact)
    return match.group(0) if match else raw[:15]


def _primary_group_for_account(account: dict[str, Any]) -> str:
    account_type = _text(account.get("account_type")).lower()
    account_name = _text(account.get("account_name") or account.get("name")).lower()
    if "receivable" in account_type:
        return "Sundry Debtors"
    if "payable" in account_type:
        return "Sundry Creditors"
    if "bank" in account_type or "cash" in account_type or "bank" in account_name:
        return "Bank Accounts"
    if "income" in account_type or "sales" in account_type:
        return "Sales Accounts"
    if "expense" in account_type or "cost" in account_type:
        return "Indirect Expenses"
    if "asset" in account_type:
        return "Current Assets"
    if "liability" in account_type:
        return "Current Liabilities"
    if "equity" in account_type:
        return "Capital Account"
    return _first(account, ["account_type_formatted", "account_type"], "Zoho Books")


def _parent_for_contact(contact: dict[str, Any]) -> str:
    contact_type = _text(contact.get("contact_type")).lower()
    if "vendor" in contact_type:
        return "Sundry Creditors"
    if "customer" in contact_type:
        return "Sundry Debtors"
    return "Sundry Debtors"


def parse_masters(raw: dict[str, list[dict[str, Any]]]) -> dict[str, list[dict[str, Any]]]:
    ledgers: list[dict[str, Any]] = []
    stock_items: list[dict[str, Any]] = []
    voucher_types: list[dict[str, Any]] = []
    cost_centres: list[dict[str, Any]] = []
    units_by_symbol: dict[str, dict[str, Any]] = {}
    category_names: set[str] = set()

    for account in raw.get("chartofaccounts") or []:
        name = _first(account, ["account_name", "name"])
        if not name:
            continue
        parent = _first(account, ["parent_account_name", "account_type_formatted", "account_type"], "Zoho Books")
        ledgers.append({
            "tally_guid": f"zoho_books:account:{_text(account.get('account_id'))}" if account.get("account_id") else None,
            "name": _fit(name, 500),
            "parent": _fit(parent, 500),
            "primary_group": _fit(_primary_group_for_account(account), 255),
            "opening_balance": _decimal(account.get("opening_balance")),
            "closing_balance": _decimal(account.get("balance")),
            "gstin": None,
            "address": None,
            "state": None,
            "pincode": None,
            "pan": None,
            "contact": None,
            "email": None,
            "extra": _clean_extra({
                "source": "zoho_books",
                "source_type": "account",
                "account_id": account.get("account_id"),
                "account_code": account.get("account_code"),
                "account_type": account.get("account_type"),
                "is_active": account.get("is_active"),
            }),
        })

    for contact in raw.get("contacts") or []:
        name = _first(contact, ["contact_name", "company_name", "customer_name", "vendor_name"])
        if not name:
            continue
        billing_address = contact.get("billing_address") if isinstance(contact.get("billing_address"), dict) else {}
        parent = _parent_for_contact(contact)
        ledgers.append({
            "tally_guid": f"zoho_books:contact:{_text(contact.get('contact_id'))}" if contact.get("contact_id") else None,
            "name": _fit(name, 500),
            "parent": parent,
            "primary_group": parent,
            "opening_balance": Decimal("0"),
            "closing_balance": _decimal(contact.get("outstanding_receivable_amount")) - _decimal(contact.get("outstanding_payable_amount")),
            "gstin": _fit(_first(contact, ["gst_no", "gstin", "tax_reg_no"]), 20) or None,
            "address": _address_text(billing_address) or None,
            "state": _fit(billing_address.get("state"), 100) or None,
            "pincode": _fit(billing_address.get("zip"), 32) or None,
            "pan": _pan_from_contact(contact) or None,
            "contact": _fit(_first(contact, ["phone", "mobile", "mobile_phone"]), 255) or None,
            "email": _fit(_first(contact, ["email", "email_id"]), 255) or None,
            "extra": _clean_extra({
                "source": "zoho_books",
                "source_type": "contact",
                "contact_id": contact.get("contact_id"),
                "contact_type": contact.get("contact_type"),
                "status": contact.get("status"),
            }),
        })

    for item in raw.get("items") or []:
        name = _first(item, ["name", "item_name"])
        if not name:
            continue
        unit = _first(item, ["unit", "unit_name"])
        if unit and unit not in units_by_symbol:
            units_by_symbol[unit] = {
                "symbol": _fit(unit, 50),
                "formal_name": _fit(unit, 255),
                "is_simple_unit": True,
                "extra": {"source": "zoho_books"},
            }
        stock_items.append({
            "tally_guid": f"zoho_books:item:{_text(item.get('item_id'))}" if item.get("item_id") else None,
            "name": _fit(name, 500),
            "parent": _fit(_first(item, ["group_name", "category_name", "product_type", "item_type"], "Zoho Books Items"), 500),
            "category": _fit(_first(item, ["category_name", "product_type", "item_type"]), 255) or None,
            "base_unit": _fit(unit, 50) or None,
            "hsn_code": _fit(_first(item, ["hsn_or_sac", "hsn_or_sac_code", "hsn_code"]), 20) or None,
            "sac_code": None,
            "gst_rate": _decimal(_first(item, ["tax_percentage", "gst_rate"])) or None,
            "opening_balance_qty": _decimal(item.get("stock_on_hand")),
            "opening_balance_value": _decimal(item.get("stock_value")),
            "extra": _clean_extra({
                "source": "zoho_books",
                "item_id": item.get("item_id"),
                "sku": item.get("sku"),
                "description": item.get("description"),
                "rate": item.get("rate"),
                "purchase_rate": item.get("purchase_rate"),
                "status": item.get("status"),
                "item_type": item.get("item_type"),
                "product_type": item.get("product_type"),
            }),
        })

    for project in raw.get("projects") or []:
        name = _first(project, ["project_name", "name"])
        if not name:
            continue
        category_names.add("Zoho Projects")
        cost_centres.append({
            "name": _fit(name, 500),
            "parent": None,
            "category": "Zoho Projects",
            "extra": _clean_extra({
                "source": "zoho_books",
                "source_type": "project",
                "project_id": project.get("project_id"),
                "status": project.get("status"),
                "customer_name": project.get("customer_name"),
            }),
        })

    for tag in raw.get("reporting_tags") or raw.get("tags") or []:
        tag_name = _first(tag, ["tag_name", "name"])
        if not tag_name:
            continue
        category_names.add(tag_name)
        options = tag.get("tag_options") or tag.get("options") or []
        if isinstance(options, list) and options:
            for option in options:
                if not isinstance(option, dict):
                    continue
                option_name = _first(option, ["tag_option_name", "option_name", "name"])
                if not option_name:
                    continue
                cost_centres.append({
                    "name": _fit(option_name, 500),
                    "parent": None,
                    "category": _fit(tag_name, 255),
                    "extra": _clean_extra({
                        "source": "zoho_books",
                        "source_type": "reporting_tag_option",
                        "tag_id": tag.get("tag_id"),
                        "tag_name": tag_name,
                        "tag_option_id": option.get("tag_option_id") or option.get("option_id"),
                    }),
                })
        else:
            cost_centres.append({
                "name": _fit(tag_name, 500),
                "parent": None,
                "category": "Zoho Reporting Tags",
                "extra": _clean_extra({
                    "source": "zoho_books",
                    "source_type": "reporting_tag",
                    "tag_id": tag.get("tag_id"),
                }),
            })

    for endpoint in ZOHO_BOOKS_TRANSACTION_ENDPOINTS.values():
        voucher_types.append({
            "name": f"Zoho {endpoint.label}",
            "parent": endpoint.label,
            "numbering_method": "Zoho Books",
            "is_active": True,
            "extra": {"source": "zoho_books", "endpoint": endpoint.key},
        })

    return {
        "ledgers": _dedupe_by(ledgers, "name"),
        "stock_items": _dedupe_by(stock_items, "name"),
        "voucher_types": voucher_types,
        "cost_centres": _dedupe_by(cost_centres, "name"),
        "cost_categories": [
            {"name": name, "parent": None, "extra": {"source": "zoho_books"}}
            for name in sorted(category_names)
        ],
        "units": list(units_by_symbol.values()),
    }


def _dedupe_by(rows: list[dict[str, Any]], key: str) -> list[dict[str, Any]]:
    seen: set[str] = set()
    out: list[dict[str, Any]] = []
    for row in rows:
        value = _text(row.get(key)).lower()
        if not value or value in seen:
            continue
        seen.add(value)
        out.append(row)
    return out


def _amount(doc: dict[str, Any], fields: list[str]) -> Decimal:
    for field in fields:
        value = _decimal(doc.get(field))
        if value != 0:
            return abs(value)
    return Decimal("0")


def _doc_number(doc: dict[str, Any], resource: str) -> str:
    fields = {
        "invoices": ["invoice_number", "number"],
        "creditnotes": ["creditnote_number", "number"],
        "customerpayments": ["payment_number", "reference_number"],
        "salesorders": ["salesorder_number", "number"],
        "bills": ["bill_number", "reference_number", "number"],
        "vendorpayments": ["payment_number", "reference_number"],
        "purchaseorders": ["purchaseorder_number", "number"],
        "expenses": ["expense_number", "reference_number"],
        "journals": ["entry_number", "journal_number", "reference_number"],
    }
    return _first(doc, fields.get(resource, ["number", "reference_number"]))


def _doc_id(doc: dict[str, Any], resource: str) -> str:
    fields = {
        "invoices": ["invoice_id"],
        "creditnotes": ["creditnote_id"],
        "customerpayments": ["payment_id"],
        "salesorders": ["salesorder_id"],
        "bills": ["bill_id"],
        "vendorpayments": ["payment_id"],
        "purchaseorders": ["purchaseorder_id"],
        "expenses": ["expense_id"],
        "journals": ["journal_id"],
    }
    return _first(doc, fields.get(resource, ["id"]))


def _doc_date(doc: dict[str, Any], resource: str) -> str:
    fields = {
        "journals": ["journal_date", "date"],
        "bills": ["date", "bill_date"],
        "customerpayments": ["date", "payment_date"],
        "vendorpayments": ["date", "payment_date"],
    }
    return _first(doc, fields.get(resource, ["date"]))


def _party_name(doc: dict[str, Any], resource: str) -> str:
    if resource in {"bills", "vendorpayments", "purchaseorders"}:
        return _first(doc, ["vendor_name", "contact_name", "payee_name"])
    if resource == "expenses":
        return _first(doc, ["vendor_name", "customer_name", "paid_through_account_name", "account_name"])
    return _first(doc, ["customer_name", "contact_name", "vendor_name"])


def _line_items(doc: dict[str, Any]) -> list[dict[str, Any]]:
    for key in ("line_items", "lineitems", "items"):
        value = doc.get(key)
        if isinstance(value, list):
            return [row for row in value if isinstance(row, dict)]
    return []


def _line_amount(line: dict[str, Any]) -> Decimal:
    return abs(_decimal(_first(line, ["item_total", "line_item_total", "amount", "total", "bcy_rate"])))


def _line_account_name(line: dict[str, Any], resource: str) -> str:
    if resource in {"invoices", "salesorders", "creditnotes"}:
        return _first(line, ["account_name", "sales_account_name"], "Sales")
    if resource in {"bills", "purchaseorders", "expenses"}:
        return _first(line, ["account_name", "purchase_account_name", "expense_account_name"], "Purchases")
    return _first(line, ["account_name"], "Zoho Books")


def _tax_type(name: str) -> str | None:
    upper = name.upper()
    if "IGST" in upper:
        return "IGST"
    if "CGST" in upper:
        return "CGST"
    if "SGST" in upper or "UTGST" in upper:
        return "SGST"
    if "CESS" in upper:
        return "CESS"
    if "GST" in upper:
        return "GST"
    return None


def _tax_lines(line: dict[str, Any], fallback_ledger: str) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    taxes = line.get("line_item_taxes")
    if isinstance(taxes, list) and taxes:
        for tax in taxes:
            if not isinstance(tax, dict):
                continue
            name = _first(tax, ["tax_name", "name"], fallback_ledger)
            tax_type = _tax_type(name)
            if not tax_type:
                continue
            amount = _decimal(_first(tax, ["tax_amount", "amount"]))
            if amount == 0:
                continue
            rows.append({
                "tax_type": tax_type,
                "tax_rate": _float(_first(tax, ["tax_percentage", "rate"])),
                "taxable_amount": _line_amount(line),
                "tax_amount": abs(amount),
                "ledger_name": name,
                "extra": {"source": "zoho_books"},
            })
        return rows

    tax_name = _first(line, ["tax_name"], fallback_ledger)
    tax_type = _tax_type(tax_name)
    amount = _decimal(_first(line, ["tax_amount"]))
    if tax_type and amount != 0:
        rows.append({
            "tax_type": tax_type,
            "tax_rate": _float(_first(line, ["tax_percentage"])),
            "taxable_amount": _line_amount(line),
            "tax_amount": abs(amount),
            "ledger_name": tax_name,
            "extra": {"source": "zoho_books"},
        })
    return rows


def _cost_allocations(line: dict[str, Any], line_index: int) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    amount = _line_amount(line)
    project = _first(line, ["project_name"])
    if project:
        rows.append({
            "cost_centre_name": project,
            "category_name": "Zoho Projects",
            "amount": amount,
            "is_debit": True,
            "source_path": "zoho_books.line_items",
            "source_line_index": line_index,
            "extra": {"source": "project"},
        })
    tags = line.get("tags") or line.get("reporting_tags")
    if isinstance(tags, list):
        for tag in tags:
            if not isinstance(tag, dict):
                continue
            tag_name = _first(tag, ["tag_name", "name"])
            option_name = _first(tag, ["tag_option_name", "option_name", "value"])
            if not option_name:
                continue
            rows.append({
                "cost_centre_name": option_name,
                "category_name": tag_name or None,
                "amount": amount,
                "is_debit": True,
                "source_path": "zoho_books.line_items.tags",
                "source_line_index": line_index,
                "extra": {"source": "reporting_tag"},
            })
    return rows


def _inventory_line(line: dict[str, Any], resource: str, direction: str) -> dict[str, Any] | None:
    name = _first(line, ["name", "item_name", "description"])
    if not name:
        return None
    quantity = _decimal(_first(line, ["quantity", "qty"]))
    amount = _line_amount(line)
    return {
        "item_name": _fit(name, 500),
        "quantity": quantity if quantity != 0 else None,
        "rate": _decimal(_first(line, ["rate", "item_price"])) or None,
        "amount": amount if amount != 0 else None,
        "unit": _fit(_first(line, ["unit", "unit_name"]), 50) or None,
        "hsn_code": _fit(_first(line, ["hsn_or_sac", "hsn_or_sac_code", "hsn_code"]), 20) or None,
        "sac_code": None,
        "discount": _decimal(_first(line, ["discount_amount", "discount"])) or None,
        "godown": _fit(_first(line, ["warehouse_name"]), 255) or None,
        "batch_name": None,
        "tracking_number": None,
        "extra": _clean_extra({
            "source": "zoho_books",
            "resource": resource,
            "direction": direction,
            "item_id": line.get("item_id"),
            "line_item_id": line.get("line_item_id"),
        }),
    }


def _append_party_total_lines(
    ledger_lines: list[dict[str, Any]],
    *,
    resource: str,
    party_name: str,
    total: Decimal,
    debit_party: bool,
    counterparty_ledger: str,
) -> None:
    if total == 0:
        return
    if party_name:
        ledger_lines.append({
            "ledger_name": party_name,
            "amount": total,
            "is_debit": debit_party,
            "extra": {"source": "zoho_books", "resource": resource, "role": "party"},
        })
    ledger_lines.append({
        "ledger_name": counterparty_ledger,
        "amount": total,
        "is_debit": not debit_party,
        "extra": {"source": "zoho_books", "resource": resource, "role": "settlement"},
    })


def _parse_payment(doc: dict[str, Any], resource: str) -> dict[str, Any]:
    total = _amount(doc, ["amount", "payment_made", "amount_applied", "bcy_amount"])
    party = _party_name(doc, resource)
    bank = _first(doc, ["paid_through_account_name", "account_name", "bank_name"], "Bank")
    ledger_lines: list[dict[str, Any]] = []
    if resource == "customerpayments":
        _append_party_total_lines(
            ledger_lines,
            resource=resource,
            party_name=party,
            total=total,
            debit_party=False,
            counterparty_ledger=bank,
        )
    else:
        _append_party_total_lines(
            ledger_lines,
            resource=resource,
            party_name=party,
            total=total,
            debit_party=True,
            counterparty_ledger=bank,
        )
    return _voucher_payload(doc, resource, ledger_lines, [], [], total)


def _parse_journal(doc: dict[str, Any], resource: str) -> dict[str, Any]:
    ledger_lines: list[dict[str, Any]] = []
    debit_total = Decimal("0")
    credit_total = Decimal("0")
    for line in _line_items(doc):
        amount = _decimal(_first(line, ["amount", "debit_or_credit_amount"]))
        debit_or_credit = _text(line.get("debit_or_credit")).lower()
        is_debit = debit_or_credit != "credit"
        abs_amount = abs(amount)
        if is_debit:
            debit_total += abs_amount
        else:
            credit_total += abs_amount
        ledger_lines.append({
            "ledger_name": _line_account_name(line, resource),
            "amount": abs_amount,
            "is_debit": is_debit,
            "cost_allocations": _cost_allocations(line, len(ledger_lines)),
            "extra": _clean_extra({
                "source": "zoho_books",
                "resource": resource,
                "line_item_id": line.get("line_item_id"),
                "description": line.get("description"),
            }),
        })
    total = debit_total or credit_total or _amount(doc, ["total", "amount"])
    return _voucher_payload(doc, resource, ledger_lines, [], [], total)


def _parse_document(doc: dict[str, Any], resource: str) -> dict[str, Any]:
    party = _party_name(doc, resource)
    total = _amount(doc, ["total", "amount", "payment_made", "balance"])
    ledger_lines: list[dict[str, Any]] = []
    inventory_lines: list[dict[str, Any]] = []
    tax_lines: list[dict[str, Any]] = []

    if resource in {"invoices", "salesorders"}:
        party_is_debit = True
        line_is_debit = False
        inv_direction = "out"
        fallback_ledger = "Sales"
    elif resource == "creditnotes":
        party_is_debit = False
        line_is_debit = True
        inv_direction = "in"
        fallback_ledger = "Sales Returns"
    elif resource in {"bills", "purchaseorders", "expenses"}:
        party_is_debit = False
        line_is_debit = True
        inv_direction = "in"
        fallback_ledger = "Purchases"
    else:
        party_is_debit = True
        line_is_debit = False
        inv_direction = "all"
        fallback_ledger = "Zoho Books"

    if party and total != 0:
        ledger_lines.append({
            "ledger_name": party,
            "amount": total,
            "is_debit": party_is_debit,
            "extra": {"source": "zoho_books", "resource": resource, "role": "party"},
        })

    for index, line in enumerate(_line_items(doc)):
        line_amount = _line_amount(line)
        if line_amount != 0:
            ledger_lines.append({
                "ledger_name": _line_account_name(line, resource) or fallback_ledger,
                "amount": line_amount,
                "is_debit": line_is_debit,
                "cost_centre": _first(line, ["project_name"]) or None,
                "cost_allocations": _cost_allocations(line, index),
                "extra": _clean_extra({
                    "source": "zoho_books",
                    "resource": resource,
                    "role": "line_item",
                    "item_id": line.get("item_id"),
                    "line_item_id": line.get("line_item_id"),
                    "description": line.get("description"),
                }),
            })
        inv_line = _inventory_line(line, resource, inv_direction)
        if inv_line:
            inventory_lines.append(inv_line)
        tax_lines.extend(_tax_lines(line, _first(line, ["tax_name"], "GST")))

    if resource == "expenses" and not _line_items(doc):
        account = _first(doc, ["account_name", "expense_account_name"], "Expenses")
        paid_through = _first(doc, ["paid_through_account_name"], "Bank")
        ledger_lines.append({
            "ledger_name": account,
            "amount": total,
            "is_debit": True,
            "extra": {"source": "zoho_books", "resource": resource, "role": "expense"},
        })
        ledger_lines.append({
            "ledger_name": paid_through,
            "amount": total,
            "is_debit": False,
            "extra": {"source": "zoho_books", "resource": resource, "role": "paid_through"},
        })

    return _voucher_payload(doc, resource, ledger_lines, inventory_lines, tax_lines, total)


def _voucher_payload(
    doc: dict[str, Any],
    resource: str,
    ledger_lines: list[dict[str, Any]],
    inventory_lines: list[dict[str, Any]],
    tax_lines: list[dict[str, Any]],
    total: Decimal,
) -> dict[str, Any]:
    endpoint = ZOHO_BOOKS_TRANSACTION_ENDPOINTS[resource]
    doc_id = _doc_id(doc, resource)
    doc_date = _doc_date(doc, resource)
    party = _party_name(doc, resource)
    status = _text(doc.get("status")).lower()
    billing_address = doc.get("billing_address") if isinstance(doc.get("billing_address"), dict) else {}
    shipping_address = doc.get("shipping_address") if isinstance(doc.get("shipping_address"), dict) else {}

    return {
        "header": {
            "tally_guid": f"zoho_books:{resource}:{doc_id}" if doc_id else None,
            "voucher_number": _doc_number(doc, resource) or doc_id,
            "voucher_type": f"Zoho {endpoint.label}",
            "voucher_date": _iso_to_tally_date(doc_date),
            "effective_date": _iso_to_tally_date(_first(doc, ["due_date"])) or None,
            "party_name": party or None,
            "party_gstin": _fit(_first(doc, ["gst_no", "gstin", "place_of_supply_gst_no"]), 20) or None,
            "place_of_supply": _first(doc, ["place_of_supply", "destination_of_supply"]) or None,
            "reference_number": _first(doc, ["reference_number", "reference_id"]) or None,
            "narration": _first(doc, ["notes", "description", "reason"]) or None,
            "amount": total if total != 0 else None,
            "is_cancelled": status in {"void", "cancelled", "canceled", "deleted"},
            "is_optional": status in {"draft"},
            "bill_to_name": _first(doc, ["customer_name", "vendor_name", "contact_name"]) or None,
            "bill_to_address": _address_text(billing_address) or None,
            "ship_to_name": _first(doc, ["ship_to_contact_name", "customer_name"]) or None,
            "ship_to_address": _address_text(shipping_address) or None,
            "extra": _clean_extra({
                "source": "zoho_books",
                "resource": resource,
                "zoho_id": doc_id,
                "zoho_modified_time": _first(doc, ["last_modified_time", "updated_time"]),
                "zoho_created_time": _first(doc, ["created_time", "created_date"]),
                "status": doc.get("status"),
                "currency_code": doc.get("currency_code"),
                "exchange_rate": doc.get("exchange_rate"),
                "balance": doc.get("balance"),
                "tax_total": doc.get("tax_total"),
                "discount_total": doc.get("discount_total"),
                "due_date": doc.get("due_date"),
            }),
        },
        "ledger_lines": ledger_lines,
        "inventory_lines": inventory_lines,
        "tax_lines": tax_lines,
    }


def parse_transactions(
    raw: dict[str, list[dict[str, Any]]],
    *,
    from_date: str | None = None,
    to_date: str | None = None,
) -> list[dict[str, Any]]:
    vouchers: list[dict[str, Any]] = []
    for resource, rows in raw.items():
        if resource not in ZOHO_BOOKS_TRANSACTION_ENDPOINTS:
            continue
        for doc in rows or []:
            if not isinstance(doc, dict):
                continue
            doc_date = _doc_date(doc, resource)
            if not _in_range(doc_date, from_date, to_date):
                continue
            if resource in {"customerpayments", "vendorpayments"}:
                vouchers.append(_parse_payment(doc, resource))
            elif resource == "journals":
                vouchers.append(_parse_journal(doc, resource))
            else:
                vouchers.append(_parse_document(doc, resource))
    return vouchers

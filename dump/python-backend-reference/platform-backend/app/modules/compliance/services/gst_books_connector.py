from __future__ import annotations

import re
from typing import Any, Optional

from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.models.company import Company
from app.models.sync import SyncRun
from app.models.voucher import VoucherHeader
from app.services.kyc_party import seed_kyc_party
from app.modules.connectors.api.reports import (
    _GST_CASH_LEDGER_TAGS,
    _GST_CREDIT_LEDGER_TAGS,
    _GST_IMPORT_TAGS,
    _GST_NORMAL_TAGS,
    _GST_RCM_TAGS,
    _base_report_query,
    _build_gst_report_rows,
    _build_report_context,
    _effective_tag_for_ledger,
    _ledger_meta_for,
    _mapped_tag_for,
    _money,
    _normalize_ledger_key,
    _normalize_tax_report_tag,
    _to_float,
    _voucher_types_for_category,
)


def _text(value: Any) -> str:
    if value is None:
        return ""
    return str(value).strip()


def _lookup_key(value: Any) -> str:
    return re.sub(r"[^a-z0-9]+", " ", _text(value).lower()).strip()


GST_PLACE_OF_SUPPLY_OPTIONS = [
    "01 - Jammu & Kashmir",
    "02 - Himachal Pradesh",
    "03 - Punjab",
    "04 - Chandigarh",
    "05 - Uttarakhand",
    "06 - Haryana",
    "07 - Delhi",
    "08 - Rajasthan",
    "09 - Uttar Pradesh",
    "10 - Bihar",
    "11 - Sikkim",
    "12 - Arunachal Pradesh",
    "13 - Nagaland",
    "14 - Manipur",
    "15 - Mizoram",
    "16 - Tripura",
    "17 - Meghalaya",
    "18 - Assam",
    "19 - West Bengal",
    "20 - Jharkhand",
    "21 - Odisha",
    "22 - Chhattisgarh",
    "23 - Madhya Pradesh",
    "24 - Gujarat",
    "26 - Dadra & Nagar Haveli and Daman & Diu",
    "27 - Maharashtra",
    "28 - Andhra Pradesh",
    "29 - Karnataka",
    "30 - Goa",
    "31 - Lakshadweep",
    "32 - Kerala",
    "33 - Tamil Nadu",
    "34 - Puducherry",
    "35 - Andaman & Nicobar Islands",
    "36 - Telangana",
    "37 - Andhra Pradesh (New)",
    "38 - Ladakh",
    "97 - Other Territory",
    "96 - Other Country",
]
GST_PLACE_OF_SUPPLY_BY_CODE = {
    option.split(" - ", 1)[0]: option
    for option in GST_PLACE_OF_SUPPLY_OPTIONS
}
GST_PLACE_OF_SUPPLY_BY_NAME = {
    _lookup_key(option.split(" - ", 1)[1]): option
    for option in GST_PLACE_OF_SUPPLY_OPTIONS
}
GST_PLACE_OF_SUPPLY_BY_NAME.update(
    {
        "andhra pradesh": GST_PLACE_OF_SUPPLY_BY_CODE["37"],
        "andhra pradesh new": GST_PLACE_OF_SUPPLY_BY_CODE["37"],
        "andhra pradesh old": GST_PLACE_OF_SUPPLY_BY_CODE["28"],
        "dadra nagar haveli daman diu": GST_PLACE_OF_SUPPLY_BY_CODE["26"],
        "dadra and nagar haveli daman and diu": GST_PLACE_OF_SUPPLY_BY_CODE["26"],
        "jammu and kashmir": GST_PLACE_OF_SUPPLY_BY_CODE["01"],
        "andaman and nicobar islands": GST_PLACE_OF_SUPPLY_BY_CODE["35"],
    }
)

GST_TRANSFER_TAGS = (
    _GST_NORMAL_TAGS
    | _GST_RCM_TAGS
    | _GST_IMPORT_TAGS
    | _GST_CASH_LEDGER_TAGS
    | _GST_CREDIT_LEDGER_TAGS
)
GST_TRANSFER_EXCLUDED_GROUPS = {
    "bank accounts",
    "bank od a/c",
    "cash-in-hand",
    "cash in hand",
    "sundry debtors",
    "sundry creditors",
    "sales accounts",
    "sale accounts",
    "purchases accounts",
    "purchase accounts",
    "direct expenses",
    "indirect expenses",
    "direct incomes",
    "indirect incomes",
    "fixed assets",
    "stock-in-hand",
    "stock in hand",
}
GST_TRANSFER_GST_NAME_RE = re.compile(
    r"\b(gst|cgst|sgst|igst|utgst|cess|duties|tax|taxes|output|input|itc|payable|receivable|adjustment)\b",
    flags=re.IGNORECASE,
)


def _limit(value: Any, size: int) -> str:
    return _text(value)[:size]


def _yes_no(value: Any) -> str:
    text = _text(value).lower()
    if text in {"yes", "y", "true", "1"}:
        return "Yes"
    if text in {"no", "n", "false", "0"}:
        return "No"
    return "Yes" if bool(value) else "No"


def _voucher_iso_date(value: Any) -> Optional[str]:
    if value is None:
        return None
    if hasattr(value, "isoformat"):
        return value.isoformat()
    return _text(value) or None


def _clean_json_value(value: Any) -> Any:
    if value is None:
        return None
    if isinstance(value, (str, int, float, bool)):
        return value
    if hasattr(value, "isoformat"):
        return value.isoformat()
    if isinstance(value, dict):
        return {
            str(key): _clean_json_value(item)
            for key, item in value.items()
            if item is not None and (not isinstance(item, str) or item.strip())
        }
    if isinstance(value, list):
        return [_clean_json_value(item) for item in value]
    return str(value)


def _clean_json_dict(value: Any) -> dict[str, Any]:
    cleaned = _clean_json_value(value)
    return cleaned if isinstance(cleaned, dict) else {}


def _non_empty_dict(value: dict[str, Any]) -> dict[str, Any]:
    return {
        key: item
        for key, item in value.items()
        if item is not None
        and (not isinstance(item, str) or item.strip())
        and (not isinstance(item, (list, dict)) or len(item) > 0)
    }


def _money_or_none(value: Any) -> Optional[float]:
    if value is None or _text(value) == "":
        return None
    return _money(value)


def _parse_rate(value: Any) -> float:
    text = _text(value)
    if "," in text:
        rates = [_to_float(part) for part in text.split(",")]
        rates = [rate for rate in rates if rate]
        return max(rates) if rates else 0.0
    return _to_float(text)


def _safe_gst_rate(value: Any) -> float:
    rate = _parse_rate(value)
    return rate if 0 <= rate <= 99.99 else 0.0


def _normalize_place_of_supply(value: Any) -> str:
    text = _text(value)
    if not text:
        return ""
    code_match = re.match(r"^\s*(\d{1,2}|96|97)(?:\s*[-:]\s*|\s+|$)", text)
    if code_match:
        code = code_match.group(1).zfill(2)
        if code in GST_PLACE_OF_SUPPLY_BY_CODE:
            return GST_PLACE_OF_SUPPLY_BY_CODE[code]
    return GST_PLACE_OF_SUPPLY_BY_NAME.get(_lookup_key(text), text)


def _note_type_from_voucher(voucher: VoucherHeader) -> str:
    voucher_type = _lookup_key(getattr(voucher, "voucher_type", ""))
    tokens = set(voucher_type.split())
    if "credit" in tokens or "cn" in tokens:
        return "Credit Note"
    if "debit" in tokens or "dn" in tokens:
        return "Debit Note"
    return "Invoice"


def _sales_invoice_type(
    row: dict[str, Any],
    voucher: VoucherHeader,
    party_gstin: str,
    invoice_total: float,
) -> str:
    signal = _lookup_key(
        " ".join(
            [
                _text(getattr(voucher, "voucher_type", "")),
                _text(getattr(voucher, "narration", "")),
                _text(row.get("gst_category")),
                _text(row.get("export_sez_flag")),
            ]
        )
    )
    has_igst = abs(_to_float(row.get("igst_amount"))) > 0.005
    if "deemed" in signal:
        return "Deemed Exports"
    if "sez" in signal:
        return "SEZ with payment" if has_igst else "SEZ without payment"
    if "export" in signal or (_yes_no(row.get("export_sez_flag")) == "Yes" and not _text(party_gstin)):
        return "Exports with payment" if has_igst else "Exports without payment"
    if _yes_no(row.get("reverse_charge_flag")) == "Yes" and _text(party_gstin):
        return "Reverse Charge B2B"
    if _text(party_gstin):
        return "Regular B2B"
    return "B2C (Large)" if abs(invoice_total) > 250000 else "B2C (Small)"


def _sales_stage_amount(value: Any) -> float:
    return _money(-_to_float(value))


def _latest_successful_sync(
    db: Session,
    *,
    company_id: int,
    entity_book_id: Optional[int],
) -> Optional[SyncRun]:
    base_query = db.query(SyncRun).filter(
        SyncRun.company_id == company_id,
        SyncRun.status == "success",
    )
    if entity_book_id:
        scoped_sync = (
            base_query.filter(SyncRun.entity_book_id == entity_book_id)
            .order_by(SyncRun.finished_at.desc().nullslast(), SyncRun.id.desc())
            .first()
        )
        if scoped_sync:
            return scoped_sync
    return base_query.order_by(SyncRun.finished_at.desc().nullslast(), SyncRun.id.desc()).first()


def _missing_tax_ledger_mappings(
    company: Company,
    ctx: dict[str, Any],
    vouchers: list[VoucherHeader],
) -> list[str]:
    missing: set[str] = set()
    company_id = int(company.id)
    for voucher in vouchers:
        for tax_line in ctx["tax_lines_by_voucher"].get(int(voucher.id), []):
            ledger_name = _text(tax_line.ledger_name)
            if not ledger_name:
                continue
            if not _normalize_tax_report_tag(_effective_tag_for_ledger(ctx, company_id, ledger_name)):
                missing.add(ledger_name)
    return sorted(missing)


def _source_details(ctx: dict[str, Any], voucher: VoucherHeader, exceptions: list[dict[str, Any]]) -> dict[str, Any]:
    ledger_lines = ctx["ledger_lines_by_voucher"].get(int(voucher.id), [])
    inventory_lines = ctx["inventory_lines_by_voucher"].get(int(voucher.id), [])
    tax_lines = ctx["tax_lines_by_voucher"].get(int(voucher.id), [])
    header_extra = _clean_json_dict(getattr(voucher, "extra", None))
    return {
        "source": "tally_connector",
        "voucher_id": voucher.id,
        "tally_guid": voucher.tally_guid,
        "sync_run_id": voucher.sync_run_id,
        "voucher_number": voucher.voucher_number,
        "voucher_type": voucher.voucher_type,
        "voucher_date": _voucher_iso_date(voucher.voucher_date),
        "effective_date": _voucher_iso_date(getattr(voucher, "effective_date", None)),
        "reference_number": voucher.reference_number,
        "reference_date": _voucher_iso_date(voucher.reference_date),
        "party_name": voucher.party_name,
        "party_gstin": voucher.party_gstin,
        "place_of_supply": voucher.place_of_supply,
        "narration": getattr(voucher, "narration", None),
        "amount": _money_or_none(getattr(voucher, "amount", None)),
        "is_cancelled": bool(getattr(voucher, "is_cancelled", False)),
        "is_optional": bool(getattr(voucher, "is_optional", False)),
        "irn": getattr(voucher, "irn", None),
        "irn_ack_number": getattr(voucher, "irn_ack_number", None),
        "irn_ack_date": _voucher_iso_date(getattr(voucher, "irn_ack_date", None)),
        "eway_bill_number": getattr(voucher, "eway_bill_number", None),
        "eway_bill_date": _voucher_iso_date(getattr(voucher, "eway_bill_date", None)),
        "eway_bill_valid_upto": _voucher_iso_date(getattr(voucher, "eway_bill_valid_upto", None)),
        "vehicle_number": getattr(voucher, "vehicle_number", None),
        "transport_mode": getattr(voucher, "transport_mode", None),
        "transporter_name": getattr(voucher, "transporter_name", None),
        "transporter_id": getattr(voucher, "transporter_id", None),
        "distance_km": getattr(voucher, "distance_km", None),
        "bill_to_name": getattr(voucher, "bill_to_name", None),
        "bill_to_address": getattr(voucher, "bill_to_address", None),
        "ship_to_name": getattr(voucher, "ship_to_name", None),
        "ship_to_address": getattr(voucher, "ship_to_address", None),
        "entered_by": getattr(voucher, "entered_by", None),
        "altered_by": getattr(voucher, "altered_by", None),
        "header_extra": header_extra,
        "ledger_lines": [
            _non_empty_dict({
                "ledger_name": line.ledger_name,
                "amount": _money(line.amount),
                "dr_cr": "Dr" if bool(line.is_debit) else "Cr",
                "cost_centre": getattr(line, "cost_centre", None),
                "bill_allocations": _clean_json_value(getattr(line, "bill_allocations", None) or []),
                "cost_allocations": _clean_json_value(getattr(line, "cost_allocations", None) or []),
                "extra": _clean_json_value(getattr(line, "extra", None) or {}),
            })
            for line in ledger_lines
        ],
        "tax_lines": [
            _non_empty_dict({
                "tax_type": line.tax_type,
                "tax_rate": _money(line.tax_rate),
                "taxable_amount": _money(line.taxable_amount),
                "tax_amount": _money(line.tax_amount),
                "ledger_name": line.ledger_name,
                "extra": _clean_json_value(getattr(line, "extra", None) or {}),
            })
            for line in tax_lines
        ],
        "inventory_lines": [
            _non_empty_dict({
                "item_name": line.item_name,
                "quantity": _to_float(line.quantity),
                "rate": _to_float(line.rate),
                "amount": _money(line.amount),
                "unit": getattr(line, "unit", None),
                "hsn_code": line.hsn_code or line.sac_code,
                "discount": _money_or_none(getattr(line, "discount", None)),
                "godown": getattr(line, "godown", None),
                "batch_name": getattr(line, "batch_name", None),
                "tracking_number": getattr(line, "tracking_number", None),
                "extra": _clean_json_value(getattr(line, "extra", None) or {}),
            })
            for line in inventory_lines
        ],
        "exceptions": exceptions,
    }


def _transfer_group_key(value: Any) -> str:
    return re.sub(r"\s+", " ", _text(value).replace("-", " ").lower()).strip()


def _looks_like_gst_transfer_ledger(ledger_name: Any, meta: dict[str, Any]) -> bool:
    group_key = _transfer_group_key(meta.get("primary_group") or meta.get("parent"))
    if group_key in {"duties & taxes", "duties taxes"}:
        return True
    return bool(GST_TRANSFER_GST_NAME_RE.search(_text(ledger_name)))


def _transfer_ledger_classification(
    ctx: dict[str, Any],
    voucher: VoucherHeader,
    ledger_name: Any,
) -> dict[str, Any]:
    company_id = int(voucher.company_id)
    meta = _ledger_meta_for(ctx, company_id, _text(ledger_name))
    group_key = _transfer_group_key(meta.get("primary_group") or meta.get("parent"))
    mapped_tag = _normalize_tax_report_tag(_mapped_tag_for(ctx, company_id, _text(ledger_name)))
    effective_tag = _effective_tag_for_ledger(ctx, company_id, _text(ledger_name))
    looks_like_gst = _looks_like_gst_transfer_ledger(ledger_name, meta)

    if group_key in GST_TRANSFER_EXCLUDED_GROUPS:
        return {
            "status": "non_gst",
            "mapped_tag": mapped_tag,
            "effective_tag": effective_tag,
            "group": group_key,
            "reason": f"Ledger group '{group_key}' is not a GST transfer ledger.",
        }
    if mapped_tag in GST_TRANSFER_TAGS or (not mapped_tag and effective_tag in GST_TRANSFER_TAGS):
        return {
            "status": "gst",
            "mapped_tag": mapped_tag,
            "effective_tag": effective_tag,
            "group": group_key,
            "reason": "Mapped as GST ledger." if mapped_tag else "Effectively mapped as GST ledger.",
        }
    if mapped_tag:
        return {
            "status": "non_gst",
            "mapped_tag": mapped_tag,
            "effective_tag": effective_tag,
            "group": group_key,
            "reason": f"Ledger Tax Map tag '{mapped_tag}' is not GST transfer eligible.",
        }
    if effective_tag in GST_TRANSFER_TAGS or looks_like_gst:
        return {
            "status": "unknown_gst",
            "mapped_tag": mapped_tag,
            "effective_tag": effective_tag,
            "group": group_key,
            "reason": "GST-looking ledger is not mapped in Ledger Tax Map.",
        }
    return {
        "status": "non_gst",
        "mapped_tag": mapped_tag,
        "effective_tag": effective_tag,
        "group": group_key,
        "reason": "Ledger does not look like a GST transfer ledger.",
    }


def _transfer_line_payload(line: Any, classification: dict[str, Any]) -> dict[str, Any]:
    amount = abs(_to_float(getattr(line, "amount", None)))
    is_debit = bool(getattr(line, "is_debit", False))
    return _non_empty_dict({
        "ledger_name": getattr(line, "ledger_name", None),
        "amount": _money(amount),
        "dr_cr": "Dr" if is_debit else "Cr",
        "mapped_tag": classification.get("mapped_tag"),
        "effective_tag": classification.get("effective_tag"),
        "ledger_group": classification.get("group"),
        "status": classification.get("status"),
        "reason": classification.get("reason"),
    })


def _transfer_row_from_voucher(
    ctx: dict[str, Any],
    voucher: VoucherHeader,
    exceptions: list[dict[str, Any]],
    tolerance: float,
) -> Optional[dict[str, Any]]:
    ledger_lines = [
        line
        for line in ctx["ledger_lines_by_voucher"].get(int(voucher.id), [])
        if abs(_to_float(getattr(line, "amount", None))) > 0.004
    ]
    if len(ledger_lines) < 2:
        return None
    if ctx["inventory_lines_by_voucher"].get(int(voucher.id), []):
        return None

    debit_lines: list[dict[str, Any]] = []
    credit_lines: list[dict[str, Any]] = []
    unknown_ledgers: list[str] = []
    non_gst_reasons: list[str] = []
    debit_total = 0.0
    credit_total = 0.0

    for line in ledger_lines:
        classification = _transfer_ledger_classification(ctx, voucher, getattr(line, "ledger_name", None))
        status = classification.get("status")
        if status == "non_gst":
            non_gst_reasons.append(f"{getattr(line, 'ledger_name', '')}: {classification.get('reason')}")
            continue
        if status == "unknown_gst":
            unknown_ledgers.append(_text(getattr(line, "ledger_name", None)))
        payload = _transfer_line_payload(line, classification)
        if bool(getattr(line, "is_debit", False)):
            debit_total += abs(_to_float(getattr(line, "amount", None)))
            debit_lines.append(payload)
        else:
            credit_total += abs(_to_float(getattr(line, "amount", None)))
            credit_lines.append(payload)

    if non_gst_reasons:
        return None
    if not debit_lines or not credit_lines:
        return None

    difference = round(abs(debit_total - credit_total), 2)
    normalized_tolerance = max(0.0, float(tolerance or 0))
    reasons: list[str] = []
    classification_status = "balanced"
    if unknown_ledgers:
        classification_status = "needs_review"
        reasons.append("Ledger Tax Map is incomplete for GST-looking ledger(s).")
    if difference > normalized_tolerance:
        classification_status = "needs_review"
        reasons.append(
            f"Debit and credit totals differ by {_money(difference)}, above tolerance {_money(normalized_tolerance)}."
        )
    if classification_status == "balanced":
        reasons.append("All non-zero ledgers are GST mapped and debit/credit totals are balanced.")

    return {
        "voucher_id": voucher.id,
        "voucher_number": voucher.voucher_number,
        "voucher_date": _voucher_iso_date(voucher.voucher_date),
        "effective_date": _voucher_iso_date(getattr(voucher, "effective_date", None)),
        "voucher_type": voucher.voucher_type,
        "reference_number": voucher.reference_number,
        "party_name": voucher.party_name,
        "debit_total": _money(debit_total),
        "credit_total": _money(credit_total),
        "difference": _money(difference),
        "tolerance": _money(normalized_tolerance),
        "classification_status": classification_status,
        "transfer_reason": " ".join(reasons),
        "needs_ledger_mapping": bool(unknown_ledgers),
        "unknown_ledgers": sorted({name for name in unknown_ledgers if name}),
        "debit_ledgers": debit_lines,
        "credit_ledgers": credit_lines,
        "ledger_lines": debit_lines + credit_lines,
        "sourceDetails": _source_details(ctx, voucher, exceptions),
    }


def _warning_for_source(ctx: dict[str, Any], voucher: VoucherHeader, exceptions_by_voucher: dict[int, list[dict[str, Any]]]) -> dict[str, Any]:
    details = _source_details(ctx, voucher, exceptions_by_voucher.get(int(voucher.id), []))
    return {
        "field": "connector_source",
        "message": f"Tally voucher {voucher.voucher_number or voucher.id} staged from connector data.",
        "details": details,
    }


def _non_gst_party_warning(party_name: str | None) -> dict[str, Any]:
    name = _text(party_name) or "party"
    return {
        "field": "party_non_gst",
        "message": f"{name} is marked Non GST in KYC; default decision is Ignore.",
    }


def _sales_row_from_report(
    row: dict[str, Any],
    voucher: VoucherHeader,
    source_warning: dict[str, Any],
    party_is_non_gst: bool = False,
) -> dict[str, Any]:
    party_gstin = _text(row.get("gstin") or row.get("party_gstin"))
    invoice_number = _text(row.get("voucher_reference") or voucher.reference_number or voucher.voucher_number)
    taxable_value = _to_float(row.get("taxable_value"))
    igst = _to_float(row.get("igst_amount"))
    cgst = _to_float(row.get("cgst_amount"))
    sgst = _to_float(row.get("sgst_amount"))
    cess = _to_float(row.get("cess_amount"))
    invoice_total = _to_float(row.get("invoice_total"))
    if not invoice_total:
        invoice_total = taxable_value + igst + cgst + sgst + cess
    source_warnings = [source_warning]
    if party_is_non_gst:
        source_warnings.append(_non_gst_party_warning(row.get("party_name")))
    result = {
        "invoice_number": _limit(invoice_number, 100),
        "invoice_date": _voucher_iso_date(voucher.reference_date or voucher.voucher_date),
        "book_date": _voucher_iso_date(voucher.voucher_date),
        "customer_name": _limit(row.get("party_name"), 255),
        "customer_gstin": _limit(party_gstin, 15),
        "place_of_supply": _limit(_normalize_place_of_supply(row.get("place_of_supply")), 100),
        "reverse_charge": _yes_no(row.get("reverse_charge_flag")),
        "applicable_tax_rate_pct": _safe_gst_rate(row.get("gst_rate")),
        "invoice_type": _sales_invoice_type(row, voucher, party_gstin, invoice_total),
        "note_type": _note_type_from_voucher(voucher),
        "ecommerce_gstin": "",
        "other_amount": 0,
        "sales_ledger_name": _limit(row.get("base_ledger_names") or row.get("ledger_category"), 255),
        "vch_type": _limit(voucher.voucher_type, 50),
        "voucher_reference": _limit(voucher.voucher_number, 100),
        "invoice_value": _sales_stage_amount(invoice_total),
        "taxable_value": _sales_stage_amount(taxable_value),
        "igst": _sales_stage_amount(igst),
        "cgst": _sales_stage_amount(cgst),
        "sgst": _sales_stage_amount(sgst),
        "cess": _sales_stage_amount(cess),
        "rate": _safe_gst_rate(row.get("gst_rate")),
        "hsn_code": _limit(row.get("hsn_sac"), 10),
        "description": _text(row.get("tax_ledgers") or row.get("base_ledger_names")),
        "sourceWarnings": source_warnings,
    }
    if party_is_non_gst:
        result.update({
            "is_non_gst": True,
            "party_is_non_gst": True,
            "defaultDecision": "skip",
            "decisionReason": "Party marked Non GST in KYC.",
        })
    return result


def _purchase_row_from_report(
    row: dict[str, Any],
    voucher: VoucherHeader,
    source_warning: dict[str, Any],
    party_is_non_gst: bool = False,
) -> dict[str, Any]:
    supplier_gstin = _text(row.get("supplier_gstin") or row.get("party_gstin") or row.get("gstin"))
    invoice_number = _text(voucher.reference_number or row.get("voucher_reference") or voucher.voucher_number)
    invoice_total = _to_float(row.get("invoice_total"))
    tax_values = {
        "igst": _to_float(row.get("igst_itc") if row.get("igst_itc") is not None else row.get("igst_rcm")),
        "cgst": _to_float(row.get("cgst_itc") if row.get("cgst_itc") is not None else row.get("cgst_rcm")),
        "sgst": _to_float(row.get("sgst_itc") if row.get("sgst_itc") is not None else row.get("sgst_rcm")),
        "cess": _to_float(row.get("cess_itc") if row.get("cess_itc") is not None else row.get("cess_rcm")),
    }
    if not invoice_total:
        invoice_total = _to_float(row.get("taxable_value")) + sum(tax_values.values())
    rcm_applicable = _yes_no(row.get("rcm_applicable") or row.get("reverse_charge_flag"))
    source_warnings = [source_warning]
    if party_is_non_gst:
        source_warnings.append(_non_gst_party_warning(row.get("party_name")))
    result = {
        "invoice_number": _limit(invoice_number, 100),
        "invoice_date": _voucher_iso_date(voucher.reference_date or voucher.voucher_date),
        "supplier_name": _limit(row.get("party_name"), 255),
        "supplier_gstin": _limit(supplier_gstin, 15),
        "book_voucher_number": _limit(voucher.voucher_number, 100),
        "book_voucher_date": _voucher_iso_date(voucher.voucher_date),
        "voucher_type": _limit(voucher.voucher_type, 50),
        "ledger_name": _limit(row.get("base_ledger_names") or row.get("expense_ledger"), 255),
        "expense_category": _limit(row.get("ledger_category") or row.get("expense_ledger"), 255),
        "place_of_supply": _limit(_normalize_place_of_supply(row.get("place_of_supply")), 100),
        "reverse_charge": rcm_applicable,
        "applicable_tax_rate_pct": _safe_gst_rate(row.get("gst_rate")),
        "note_type": _note_type_from_voucher(voucher),
        "other_amount": 0,
        "boe_date": None,
        "boe_number": "",
        "invoice_value": _money(invoice_total),
        "taxable_value": _money(row.get("taxable_value")),
        "igst": _money(tax_values["igst"]),
        "cgst": _money(tax_values["cgst"]),
        "sgst": _money(tax_values["sgst"]),
        "cess": _money(tax_values["cess"]),
        "rate": _safe_gst_rate(row.get("gst_rate")),
        "hsn_code": _limit(row.get("hsn_sac"), 10),
        "description": _text(row.get("tax_ledgers") or row.get("base_ledger_names")),
        "itc_eligible": _text(row.get("itc_eligibility")).lower() != "ineligible",
        "sourceWarnings": source_warnings,
    }
    if party_is_non_gst:
        result.update({
            "is_non_gst": True,
            "party_is_non_gst": True,
            "defaultDecision": "skip",
            "decisionReason": "Party marked Non GST in KYC.",
        })
    return result


def _purchase_report_rows(inward_rows: list[dict[str, Any]], rcm_rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    by_voucher: dict[int, dict[str, Any]] = {}
    for row in inward_rows:
        voucher_id = int(row.get("voucher_id") or 0)
        if voucher_id:
            by_voucher[voucher_id] = dict(row)
    for row in rcm_rows:
        voucher_id = int(row.get("voucher_id") or 0)
        if not voucher_id:
            continue
        current = by_voucher.get(voucher_id)
        if current is None:
            by_voucher[voucher_id] = dict(row)
            continue
        current["rcm_applicable"] = "Yes"
        for target, source in (
            ("igst_itc", "igst_rcm"),
            ("cgst_itc", "cgst_rcm"),
            ("sgst_itc", "sgst_rcm"),
            ("cess_itc", "cess_rcm"),
        ):
            if abs(_to_float(current.get(target))) < 0.005 and abs(_to_float(row.get(source))) > 0.005:
                current[target] = row.get(source)
    return list(by_voucher.values())


def _seed_kyc_parties(
    db: Session,
    *,
    company: Company,
    module: str,
    report_rows: list[dict[str, Any]],
    voucher_by_id: dict[int, VoucherHeader],
) -> dict[int, bool]:
    if not getattr(company, "workspace_id", None):
        return {}
    party_type = "customer" if module == "sales" else "vendor"
    source = "sales_import" if module == "sales" else "purchase_import"
    seeded = []
    non_gst_by_voucher_id: dict[int, bool] = {}
    for row in report_rows:
        voucher_id = int(row.get("voucher_id") or 0)
        voucher = voucher_by_id.get(voucher_id)
        if not voucher:
            continue
        party_name = _text(row.get("party_name") or voucher.party_name)
        party_gstin = _text(
            row.get("supplier_gstin")
            or row.get("customer_gstin")
            or row.get("party_gstin")
            or row.get("gstin")
            or voucher.party_gstin
        )
        if not party_name and not party_gstin:
            continue
        seeded_row = seed_kyc_party(
            db,
            workspace_id=int(company.workspace_id),
            entity_id=int(company.id),
            party_type=party_type,
            legal_name=party_name or party_gstin,
            gstin=party_gstin,
            state=row.get("place_of_supply") or voucher.place_of_supply,
            address=voucher.bill_to_address if module == "sales" else None,
            source=source,
            source_reference=f"voucher:{voucher.voucher_number or voucher.id}"[:255],
            last_transaction_date=voucher.voucher_date,
            extra_details={
                "voucher_id": voucher.id,
                "voucher_type": voucher.voucher_type,
                "source_module": f"books_{module}",
            },
        )
        if seeded_row is not None:
            seeded.append(seeded_row)
            if bool(getattr(seeded_row, "is_non_gst", False)):
                non_gst_by_voucher_id[voucher_id] = True
    db.commit()
    return non_gst_by_voucher_id


def build_tally_connector_books_stage(
    db: Session,
    *,
    company_id: int,
    module: str,
    entity_gstin_id: Optional[int],
    entity_book_id: Optional[int],
    date_from: str,
    date_to: str,
    transfer_tolerance: float = 0.01,
) -> dict[str, Any]:
    if module not in {"sales", "purchases"}:
        raise HTTPException(status_code=400, detail="Module must be sales or purchases.")
    if not entity_book_id:
        raise HTTPException(status_code=400, detail="Select a Tally connector book before fetching connector data.")

    company = db.query(Company).filter(Company.id == company_id).first()
    if not company:
        raise HTTPException(status_code=404, detail="Selected entity was not found.")

    latest_sync = _latest_successful_sync(db, company_id=company_id, entity_book_id=entity_book_id)
    if not latest_sync:
        raise HTTPException(
            status_code=409,
            detail="No synced Tally connector data found. Open Connectors > Sync and run a sync first.",
        )

    required_category = "sale" if module == "sales" else "purchase"
    if not _voucher_types_for_category(db, company_id, required_category):
        raise HTTPException(
            status_code=409,
            detail="Voucher Type Mapping is incomplete. Complete it in Connectors before fetching Books data.",
        )

    query = _base_report_query(
        db,
        company_id=company_id,
        branch_id=None,
        entity_gstin_id=entity_gstin_id,
        entity_book_id=entity_book_id,
        date_from=date_from,
        date_to=date_to,
        voucher_type=None,
        search=None,
        include_cancelled=False,
    )
    vouchers = query.order_by(VoucherHeader.voucher_date.asc(), VoucherHeader.id.asc()).all()
    if not vouchers:
        raise HTTPException(
            status_code=409,
            detail="No synced Tally connector vouchers found for the selected GSTIN/book and period. Open Connectors > Sync if the data is not synced.",
        )

    ctx = _build_report_context(db, vouchers)
    missing_ledgers = _missing_tax_ledger_mappings(company, ctx, vouchers)
    if missing_ledgers:
        sample = ", ".join(missing_ledgers[:8])
        suffix = "..." if len(missing_ledgers) > 8 else ""
        raise HTTPException(
            status_code=409,
            detail=f"Ledger Tax Map is incomplete for GST ledgers: {sample}{suffix}. Complete it in Connectors first.",
        )

    outward_rows, inward_rows, rcm_rows, summary, exceptions = _build_gst_report_rows(vouchers, ctx)
    voucher_by_id = {int(voucher.id): voucher for voucher in vouchers}
    exceptions_by_voucher: dict[int, list[dict[str, Any]]] = {}
    for exception in exceptions:
        voucher_id = int(exception.get("voucher_id") or 0)
        if voucher_id:
            exceptions_by_voucher.setdefault(voucher_id, []).append(exception)

    transfer_rows = [
        row
        for row in (
            _transfer_row_from_voucher(
                ctx,
                voucher,
                exceptions_by_voucher.get(int(voucher.id), []),
                transfer_tolerance,
            )
            for voucher in vouchers
        )
        if row is not None
    ]
    transfer_voucher_ids = {int(row["voucher_id"]) for row in transfer_rows if row.get("voucher_id")}

    if module == "sales":
        report_rows = [
            row
            for row in outward_rows
            if int(row.get("voucher_id") or 0) not in transfer_voucher_ids
        ]
        non_gst_by_voucher_id = _seed_kyc_parties(db, company=company, module=module, report_rows=report_rows, voucher_by_id=voucher_by_id)
        rows = [
            _sales_row_from_report(
                row,
                voucher_by_id[int(row["voucher_id"])],
                _warning_for_source(ctx, voucher_by_id[int(row["voucher_id"])], exceptions_by_voucher),
                bool(non_gst_by_voucher_id.get(int(row["voucher_id"]))),
            )
            for row in report_rows
            if int(row.get("voucher_id") or 0) in voucher_by_id
        ]
    else:
        report_rows = [
            row
            for row in _purchase_report_rows(inward_rows, rcm_rows)
            if int(row.get("voucher_id") or 0) not in transfer_voucher_ids
        ]
        non_gst_by_voucher_id = _seed_kyc_parties(db, company=company, module=module, report_rows=report_rows, voucher_by_id=voucher_by_id)
        rows = [
            _purchase_row_from_report(
                row,
                voucher_by_id[int(row["voucher_id"])],
                _warning_for_source(ctx, voucher_by_id[int(row["voucher_id"])], exceptions_by_voucher),
                bool(non_gst_by_voucher_id.get(int(row["voucher_id"]))),
            )
            for row in report_rows
            if int(row.get("voucher_id") or 0) in voucher_by_id
        ]

    if not rows and not transfer_rows:
        label = "outward" if module == "sales" else "inward"
        raise HTTPException(
            status_code=409,
            detail=f"No GST {label} connector rows were available for the selected period after ledger mapping.",
        )

    return {
        "rows": rows,
        "meta": {
            "companyId": company_id,
            "module": module,
            "entityGstinId": entity_gstin_id,
            "entityBookId": entity_book_id,
            "dateFrom": date_from,
            "dateTo": date_to,
            "lastSyncId": latest_sync.id,
            "lastSyncFinishedAt": latest_sync.finished_at.isoformat() if latest_sync.finished_at else None,
            "voucherCount": len(vouchers),
            "connectorRowCount": len(rows),
            "transferCount": len(transfer_rows),
            "transferNeedsReviewCount": sum(1 for row in transfer_rows if row.get("classification_status") == "needs_review"),
            "transferTolerance": transfer_tolerance,
            "summary": summary,
        },
        "transferRows": transfer_rows,
    }

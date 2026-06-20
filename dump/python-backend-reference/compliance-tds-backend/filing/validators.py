from __future__ import annotations

from datetime import datetime
import re
from typing import Any

from .constants import (
    ENTITY_DEFINITIONS,
    SECTION_DEFAULT_RATES,
    SECTION_THRESHOLDS,
)

PAN_PATTERN = re.compile(r"^[A-Z]{5}[0-9]{4}[A-Z]$")
TAN_PATTERN = re.compile(r"^[A-Z]{4}[0-9]{5}[A-Z]$")
PINCODE_PATTERN = re.compile(r"^[1-9][0-9]{5}$")


def normalize_text(value: Any) -> str:
    return str(value or "").strip()


def normalize_pan(value: Any) -> str:
    return normalize_text(value).upper()


def normalize_tan(value: Any) -> str:
    return normalize_text(value).upper()


def is_valid_pan(value: Any) -> bool:
    pan = normalize_pan(value)
    return bool(PAN_PATTERN.fullmatch(pan))


def is_valid_tan(value: Any) -> bool:
    tan = normalize_tan(value)
    return bool(TAN_PATTERN.fullmatch(tan))


def parse_date(value: Any) -> datetime | None:
    txt = normalize_text(value)
    if not txt:
        return None
    for fmt in ("%Y-%m-%d", "%d/%m/%Y", "%d-%m-%Y", "%Y/%m/%d"):
        try:
            return datetime.strptime(txt, fmt)
        except ValueError:
            continue
    return None


def to_number(value: Any) -> float:
    if value is None:
        return 0.0
    if isinstance(value, (int, float)):
        return float(value)
    txt = normalize_text(value)
    if not txt:
        return 0.0
    try:
        return float(txt.replace(",", ""))
    except ValueError:
        return 0.0


def normalize_bool(value: Any) -> bool:
    txt = normalize_text(value).lower()
    return txt in {"1", "true", "yes", "y", "applicable"}


def normalize_row(entity_name: str, row: dict[str, Any]) -> dict[str, Any]:
    definition = ENTITY_DEFINITIONS[entity_name]
    normalized: dict[str, Any] = {}
    for field in definition.fields:
        value = row.get(field)
        if field in (definition.pan_fields or set()):
            normalized[field] = normalize_pan(value)
        elif field in (definition.tan_fields or set()):
            normalized[field] = normalize_tan(value)
        elif field in (definition.amount_fields or set()):
            normalized[field] = round(to_number(value), 2)
        elif field in (definition.date_fields or set()):
            dt = parse_date(value)
            normalized[field] = dt.date().isoformat() if dt else normalize_text(value)
        else:
            normalized[field] = normalize_text(value)
    return normalized


def get_entity_unique_key(entity_name: str, row: dict[str, Any]) -> str:
    definition = ENTITY_DEFINITIONS[entity_name]
    values = [normalize_text(row.get(field)).upper() for field in definition.unique]
    return "|".join(values)


def validate_entity_row(entity_name: str, row: dict[str, Any]) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    definition = ENTITY_DEFINITIONS[entity_name]
    normalized = normalize_row(entity_name, row)
    errors: list[dict[str, Any]] = []

    for field in definition.required:
        value = normalized.get(field)
        if value is None or (isinstance(value, str) and not value.strip()):
            errors.append(
                {
                    "field": field,
                    "error_code": "MANDATORY",
                    "message": f"{field} is mandatory",
                }
            )

    for pan_field in definition.pan_fields or set():
        value = normalized.get(pan_field)
        if value and not is_valid_pan(value):
            errors.append(
                {
                    "field": pan_field,
                    "error_code": "PAN_FORMAT",
                    "message": f"Invalid PAN format for {pan_field}",
                }
            )

    for tan_field in definition.tan_fields or set():
        value = normalized.get(tan_field)
        if value and not is_valid_tan(value):
            errors.append(
                {
                    "field": tan_field,
                    "error_code": "TAN_FORMAT",
                    "message": f"Invalid TAN format for {tan_field}",
                }
            )

    for date_field in definition.date_fields or set():
        txt = normalize_text(normalized.get(date_field))
        if txt and parse_date(txt) is None:
            errors.append(
                {
                    "field": date_field,
                    "error_code": "DATE_FORMAT",
                    "message": f"Invalid date format in {date_field}",
                }
            )

    if entity_name == "deductors":
        pincode = normalize_text(normalized.get("pincode"))
        if pincode and not PINCODE_PATTERN.fullmatch(pincode):
            errors.append(
                {
                    "field": "pincode",
                    "error_code": "PINCODE_FORMAT",
                    "message": "Pincode must be a valid 6-digit Indian code",
                }
            )

    if entity_name == "employees":
        joining = parse_date(normalized.get("date_of_joining"))
        leaving = parse_date(normalized.get("date_of_leaving"))
        dob = parse_date(normalized.get("date_of_birth"))
        if dob and joining and joining < dob:
            errors.append(
                {
                    "field": "date_of_joining",
                    "error_code": "DATE_SEQUENCE",
                    "message": "Date of joining cannot be before date of birth",
                }
            )
        if joining and leaving and leaving < joining:
            errors.append(
                {
                    "field": "date_of_leaving",
                    "error_code": "DATE_SEQUENCE",
                    "message": "Date of leaving cannot be before date of joining",
                }
            )

    if entity_name == "challans":
        tax = to_number(normalized.get("tax_amount"))
        interest = to_number(normalized.get("interest"))
        late_fee = to_number(normalized.get("late_fee"))
        other = to_number(normalized.get("other_amount"))
        total = to_number(normalized.get("total_amount"))
        computed = round(tax + interest + late_fee + other, 2)
        if total and abs(total - computed) > 1.0:
            errors.append(
                {
                    "field": "total_amount",
                    "error_code": "CHALLAN_TOTAL_MISMATCH",
                    "message": "Total amount does not match tax + interest + late fee + other",
                }
            )
        if any(to_number(normalized.get(field)) < 0 for field in ["tax_amount", "interest", "late_fee", "other_amount", "total_amount"]):
            errors.append(
                {
                    "field": "tax_amount",
                    "error_code": "NEGATIVE_AMOUNT",
                    "message": "Challan amounts cannot be negative",
                }
            )

    if entity_name == "challan_allocations":
        if to_number(normalized.get("allocated_amount")) <= 0:
            errors.append(
                {
                    "field": "allocated_amount",
                    "error_code": "AMOUNT_INVALID",
                    "message": "Allocated amount must be greater than zero",
                }
            )

    if entity_name == "lower_deduction_certificates":
        valid_to = parse_date(normalized.get("valid_to"))
        if valid_to and valid_to.date() < datetime.utcnow().date():
            errors.append(
                {
                    "field": "valid_to",
                    "error_code": "CERTIFICATE_EXPIRED",
                    "message": "Lower deduction certificate is expired",
                }
            )

    if entity_name == "deductee_transactions":
        amount = to_number(normalized.get("amount_paid_or_credited"))
        if amount < 0:
            errors.append(
                {
                    "field": "amount_paid_or_credited",
                    "error_code": "NEGATIVE_AMOUNT",
                    "message": "Transaction amount cannot be negative",
                }
            )

    return normalized, errors


def compute_26q_tds(row: dict[str, Any], vendor_pan: str = "") -> dict[str, Any]:
    section = normalize_text(row.get("section_code")).upper()
    amount = to_number(row.get("amount_paid_or_credited"))
    explicit_rate = to_number(row.get("tds_rate"))
    default_rate = SECTION_DEFAULT_RATES.get(section, 1.0)
    rate = explicit_rate if explicit_rate > 0 else default_rate

    threshold = SECTION_THRESHOLDS.get(section, 0.0)
    threshold_exceeded = amount > threshold if threshold > 0 else True

    lower_rate = to_number(row.get("lower_deduction_certificate_rate") or row.get("certificate_rate"))
    if lower_rate > 0:
        rate = min(rate, lower_rate)

    pan_missing_or_invalid = not is_valid_pan(vendor_pan)
    is_206aa = normalize_bool(row.get("is_206aa_applicable")) or pan_missing_or_invalid
    is_206ab = normalize_bool(row.get("is_206ab_applicable"))

    if is_206aa:
        rate = max(rate, 20.0)
    if is_206ab:
        rate = max(rate, 5.0)

    tds_amount = round((amount * rate) / 100.0, 2) if threshold_exceeded else 0.0

    return {
        **row,
        "tds_rate": round(rate, 4),
        "tds_amount": tds_amount,
        "threshold_limit": threshold,
        "threshold_exceeded": threshold_exceeded,
        "is_206aa_applicable": is_206aa,
        "is_206ab_applicable": is_206ab,
        "pan_based_higher_deduction": pan_missing_or_invalid,
    }


def compute_24q_tax_summary(rows: list[dict[str, Any]], tax_regime: str = "new") -> dict[str, Any]:
    gross_salary = 0.0
    exemptions = 0.0
    deductions = 0.0

    for row in rows:
        gross_salary += (
            to_number(row.get("basic_salary"))
            + to_number(row.get("hra"))
            + to_number(row.get("allowances"))
            + to_number(row.get("bonus"))
            + to_number(row.get("incentives"))
            + to_number(row.get("perquisites"))
            + to_number(row.get("previous_employer_income"))
            + to_number(row.get("other_income"))
        )
        exemptions += to_number(row.get("hra_exemption")) + to_number(row.get("lta_exemption"))
        deductions += (
            to_number(row.get("professional_tax"))
            + to_number(row.get("pf"))
            + to_number(row.get("standard_deduction"))
            + to_number(row.get("chapter_vi_a_deductions"))
        )

    net_salary = max(gross_salary - exemptions, 0.0)
    taxable_income = max(net_salary - deductions, 0.0)

    if normalize_text(tax_regime).lower() == "old":
        tax = max((taxable_income - 250000) * 0.2, 0.0)
        rebate = 12500.0 if taxable_income <= 500000 else 0.0
    else:
        tax = max((taxable_income - 300000) * 0.15, 0.0)
        rebate = 25000.0 if taxable_income <= 700000 else 0.0

    tax_after_rebate = max(tax - rebate, 0.0)
    surcharge = 0.0 if taxable_income <= 5000000 else tax_after_rebate * 0.1
    cess = (tax_after_rebate + surcharge) * 0.04
    annual_tds = round(tax_after_rebate + surcharge + cess, 2)
    monthly_tds = round(annual_tds / 12.0, 2)

    return {
        "tax_regime": normalize_text(tax_regime).lower() or "new",
        "gross_salary": round(gross_salary, 2),
        "exemptions": round(exemptions, 2),
        "net_salary": round(net_salary, 2),
        "deductions": round(deductions, 2),
        "taxable_income": round(taxable_income, 2),
        "tax": round(tax_after_rebate, 2),
        "rebate": round(rebate, 2),
        "surcharge": round(surcharge, 2),
        "cess": round(cess, 2),
        "monthly_tds": monthly_tds,
    }


def check_challan_utilization(
    challans: list[dict[str, Any]],
    allocations: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    challan_available: dict[str, float] = {}
    challan_used: dict[str, float] = {}

    for challan in challans:
        key = normalize_text(challan.get("challan_serial_number"))
        if not key:
            continue
        available = to_number(challan.get("available_balance") or challan.get("total_amount") or challan.get("tax_amount"))
        challan_available[key] = available

    for allocation in allocations:
        key = normalize_text(allocation.get("challan_serial_number"))
        if not key:
            continue
        challan_used[key] = challan_used.get(key, 0.0) + to_number(allocation.get("allocated_amount"))

    issues: list[dict[str, Any]] = []
    for challan_key, used in challan_used.items():
        available = challan_available.get(challan_key, 0.0)
        if used > available + 0.01:
            issues.append(
                {
                    "entity_name": "challan_allocations",
                    "row_key": challan_key,
                    "field_name": "allocated_amount",
                    "error_code": "CHALLAN_OVER_UTILIZATION",
                    "severity": "error",
                    "message": f"Challan {challan_key} over-utilized by {round(used - available, 2)}",
                    "details": {"used": round(used, 2), "available": round(available, 2)},
                }
            )
    return issues


def build_cross_entity_validation(
    form_type: str,
    quarter: str,
    entities: dict[str, list[dict[str, Any]]],
) -> list[dict[str, Any]]:
    issues: list[dict[str, Any]] = []

    challan_issues = check_challan_utilization(
        entities.get("challans", []),
        entities.get("challan_allocations", []),
    )
    issues.extend(challan_issues)

    if form_type == "24Q":
        employees = entities.get("employees", [])
        salary_rows = entities.get("salary_details", [])
        salary_codes = {normalize_text(x.get("employee_code")) for x in salary_rows}

        for employee in employees:
            code = normalize_text(employee.get("employee_code"))
            if code and code not in salary_codes:
                issues.append(
                    {
                        "entity_name": "salary_details",
                        "row_key": code,
                        "field_name": "employee_code",
                        "error_code": "MISSING_SALARY_DETAILS",
                        "severity": "error",
                        "message": f"Employee {code} does not have salary details",
                        "details": {"employee_code": code},
                    }
                )

        if quarter == "Q4":
            annexure_rows = entities.get("tax_computations", [])
            if not annexure_rows or not any(bool(x.get("annexure_ii_generated")) for x in annexure_rows):
                issues.append(
                    {
                        "entity_name": "tax_computations",
                        "row_key": "ANNEXURE_II",
                        "field_name": "annexure_ii_generated",
                        "error_code": "MISSING_ANNEXURE_II",
                        "severity": "error",
                        "message": "Form 24Q Q4 requires Annexure II",
                        "details": {"quarter": quarter, "form_type": form_type},
                    }
                )

    if form_type == "26Q":
        vendors = entities.get("vendors", [])
        vendor_codes = {normalize_text(v.get("vendor_code")) for v in vendors}
        transactions = entities.get("deductee_transactions", [])
        if not transactions:
            issues.append(
                {
                    "entity_name": "deductee_transactions",
                    "row_key": "ALL",
                    "field_name": "voucher_number",
                    "error_code": "MISSING_TRANSACTIONS",
                    "severity": "error",
                    "message": "Missing deductee transaction details",
                    "details": {},
                }
            )
        for tx in transactions:
            vendor_code = normalize_text(tx.get("vendor_code"))
            if vendor_code and vendor_code not in vendor_codes:
                issues.append(
                    {
                        "entity_name": "deductee_transactions",
                        "row_key": normalize_text(tx.get("voucher_number")) or vendor_code,
                        "field_name": "vendor_code",
                        "error_code": "INVALID_VENDOR",
                        "severity": "error",
                        "message": f"Vendor {vendor_code} not found in vendor master",
                        "details": {"vendor_code": vendor_code},
                    }
                )

    return issues

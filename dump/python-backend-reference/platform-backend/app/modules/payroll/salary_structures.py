from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
import json
import math
import re
from typing import Any

from fastapi import HTTPException, status
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.core.security import LocalAuthUser
from app.modules.payroll.access import require_payroll_access_context


SALARY_STRUCTURE_FIELDS = [
    "structure_name",
    "structure_code",
    "description",
    "employee_category",
    "salary_frequency",
    "salary_input_basis",
    "fixed_monthly_salary",
    "annual_ctc_reference",
    "payable_days_basis",
    "default_monthly_days",
    "round_off_rule",
    "decimal_precision",
    "effective_from_month",
    "effective_to_month",
    "is_default",
    "is_active",
    "show_ctc_in_payslip",
    "show_employer_contributions_in_payslip",
    "show_ytd_values_in_payslip",
    "show_leave_balance_in_payslip",
    "show_attendance_days_in_payslip",
    "payslip_component_grouping",
]

SALARY_COMPONENT_FIELDS = [
    "component_name",
    "component_code",
    "component_type",
    "calculation_method",
    "calculation_value",
    "statutory_mapping",
    "taxable",
    "included_in_gross",
    "included_in_ctc",
    "affect_pf_wages",
    "affect_esi_wages",
    "deduct_from_net_pay",
    "show_in_payslip",
    "display_order",
    "is_active",
]

SALARY_STATUTORY_RULE_FIELDS = [
    "pf_applicable",
    "existing_pf_member",
    "pf_wage_limit",
    "pf_deduct_on",
    "pf_employee_rate",
    "pf_employer_rate",
    "esi_applicable",
    "esi_wage_limit",
    "esi_disabled_wage_limit",
    "esi_employee_rate",
    "esi_employer_rate",
    "esi_continue_until_period_end",
    "pt_applicable",
    "pt_work_state",
    "pt_salary_slab",
    "pt_deduction_amount",
    "tds_applicable",
    "tds_pan_available",
    "tds_tax_regime",
    "tds_annual_salary_estimate",
    "tds_previous_employer_income",
    "tds_previous_tax_paid",
    "tds_monthly_override",
]

SALARY_OPTIONS = {
    "employee_category": {"permanent_employee", "contract_employee", "consultant", "intern", "trainee", "worker", "other"},
    "salary_frequency": {"monthly", "daily", "hourly"},
    "salary_input_basis": {
        "fixed_monthly_salary",
        "ctc_based",
        "gross_salary_based",
        "net_salary_based",
        "manual_component_entry",
    },
    "payable_days_basis": {"calendar_days", "working_days", "fixed_30_days", "attendance_pay_days"},
    "round_off_rule": {"no_round_off", "nearest_rupee", "round_up", "round_down"},
    "decimal_precision": {0, 2},
    "payslip_component_grouping": {
        "earnings_deductions",
        "earnings_deductions_employer_contributions",
        "custom_grouping",
    },
    "component_type": {"earning", "deduction", "employer_contribution"},
    "calculation_method": {
        "fixed_amount",
        "percentage_of_fixed_monthly_salary",
        "percentage_of_ctc",
        "percentage_of_basic",
        "percentage_of_gross",
        "manual_entry",
        "attendance_based",
        "overtime_based",
        "formula_based",
        "statutory_rule",
    },
    "statutory_mapping": {
        "pf_employee",
        "esi_employee",
        "professional_tax",
        "tds",
        "lwf_employee",
        "pf_employer",
        "esi_employer",
        "gratuity",
        "lwf_employer",
        "other",
    },
}

SALARY_REQUIRED_FOR_COMPLETED = [
    "structure_name",
    "structure_code",
    "employee_category",
    "salary_frequency",
    "salary_input_basis",
    "payable_days_basis",
    "round_off_rule",
    "decimal_precision",
    "effective_from_month",
]

PF_DEDUCT_ON_OPTIONS = {"actual_basic_da", "wage_ceiling"}
TDS_TAX_REGIME_OPTIONS = {"old", "new"}
YYYY_MM_RE = re.compile(r"^\d{4}-(0[1-9]|1[0-2])$")


def _rows(result: Any) -> list[dict[str, Any]]:
    return [dict(row) for row in result.mappings().all()]


def _get_one(db: Session, sql: str, params: dict[str, Any]) -> dict[str, Any] | None:
    rows = _rows(db.execute(text(sql), params))
    return rows[0] if rows else None


def _parse_positive_int(raw: Any) -> int | None:
    if raw is None:
        return None
    try:
        value = int(str(raw).strip())
    except (TypeError, ValueError):
        return None
    return value if value > 0 else None


def _normalize_save_mode(raw: Any) -> str:
    value = str(raw or "draft").strip().lower()
    return value if value in {"draft", "completed"} else "draft"


def _nullable_string(raw: Any, *, upper: bool = False) -> str | None:
    if raw is None:
        return None
    value = str(raw).strip()
    if not value:
        return None
    return value.upper() if upper else value


def _normalize_bool(raw: Any, fallback: bool = False) -> bool:
    if raw is None:
        return fallback
    if isinstance(raw, bool):
        return raw
    if isinstance(raw, (int, float)):
        return raw != 0
    value = str(raw).strip().lower()
    if value in {"true", "1", "yes", "y", "on"}:
        return True
    if value in {"false", "0", "no", "n", "off"}:
        return False
    return fallback


def _normalize_int(raw: Any) -> int | None:
    if raw is None or raw == "" or isinstance(raw, bool):
        return None
    try:
        value = float(str(raw).strip())
    except (TypeError, ValueError):
        return None
    if not math.isfinite(value):
        return None
    return int(value)


def _normalize_decimal(raw: Any) -> float | None:
    if raw is None or raw == "" or isinstance(raw, bool):
        return None
    try:
        value = float(str(raw).strip())
    except (TypeError, ValueError):
        return None
    return value if math.isfinite(value) else None


def _with_default(value: Any, fallback: Any) -> Any:
    return fallback if value is None else value


def _to_number(raw: Any) -> float | None:
    if raw is None or raw == "":
        return None
    try:
        value = float(raw)
    except (TypeError, ValueError):
        return None
    return value if math.isfinite(value) else None


def _has_value(value: Any) -> bool:
    if value is None:
        return False
    if isinstance(value, list):
        return bool(value)
    if isinstance(value, str):
        return bool(value.strip())
    return True


def _field_label(field: str) -> str:
    return " ".join(word[:1].upper() + word[1:] for word in field.split("_"))


def _iso_datetime(value: Any) -> str | None:
    if value is None or value == "":
        return None
    if isinstance(value, datetime):
        return value.isoformat()
    if isinstance(value, date):
        return datetime.combine(value, datetime.min.time()).isoformat()
    raw = str(value).strip()
    if not raw:
        return None
    try:
        return datetime.fromisoformat(raw.replace("Z", "+00:00")).isoformat()
    except ValueError:
        return raw


def _raise_validation(errors: dict[str, str]) -> None:
    if errors:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail={"message": "Please fix the validation errors.", "errors": errors},
        )


def _require_payroll_admin(db: Session, user: LocalAuthUser, entity_id: int | None) -> int:
    normalized_entity_id, context = require_payroll_access_context(db, user, entity_id)
    if context.get("role_category") != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have permission to access this payroll resource.",
        )
    return normalized_entity_id


def _assert_entity_exists(db: Session, entity_id: int) -> None:
    rows = _rows(
        db.execute(
            text("SELECT 1 FROM companies WHERE id = :entity_id LIMIT 1"),
            {"entity_id": entity_id},
        )
    )
    if not rows:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Selected entity does not exist.")


def _current_payroll_month() -> str:
    india_tz = timezone(timedelta(hours=5, minutes=30))
    return datetime.now(india_tz).strftime("%Y-%m")


def _normalize_salary_component_payload(input_payload: dict[str, Any], index: int) -> dict[str, Any]:
    component_type = _nullable_string(input_payload.get("component_type"))
    display_order = _normalize_int(input_payload.get("display_order"))
    return {
        "component_name": _nullable_string(input_payload.get("component_name")),
        "component_code": _nullable_string(input_payload.get("component_code"), upper=True),
        "component_type": component_type,
        "calculation_method": _nullable_string(input_payload.get("calculation_method")),
        "calculation_value": _normalize_decimal(input_payload.get("calculation_value")),
        "statutory_mapping": _nullable_string(input_payload.get("statutory_mapping")),
        "taxable": _normalize_bool(input_payload.get("taxable"), component_type == "earning"),
        "included_in_gross": _normalize_bool(input_payload.get("included_in_gross"), component_type == "earning"),
        "included_in_ctc": _normalize_bool(input_payload.get("included_in_ctc"), component_type != "deduction"),
        "affect_pf_wages": _normalize_bool(input_payload.get("affect_pf_wages"), False),
        "affect_esi_wages": _normalize_bool(input_payload.get("affect_esi_wages"), False),
        "deduct_from_net_pay": _normalize_bool(input_payload.get("deduct_from_net_pay"), component_type == "deduction"),
        "show_in_payslip": _normalize_bool(input_payload.get("show_in_payslip"), True),
        "display_order": display_order if display_order is not None else index + 1,
        "is_active": _normalize_bool(input_payload.get("is_active"), True),
    }


def _normalize_salary_statutory_rules(input_payload: dict[str, Any] | None = None) -> dict[str, Any]:
    rules = dict(input_payload or {})
    return {
        "pf_applicable": _normalize_bool(rules.get("pf_applicable"), False),
        "existing_pf_member": _normalize_bool(rules.get("existing_pf_member"), False),
        "pf_wage_limit": _with_default(_normalize_decimal(rules.get("pf_wage_limit")), 15000),
        "pf_deduct_on": _nullable_string(rules.get("pf_deduct_on")) or "wage_ceiling",
        "pf_employee_rate": _with_default(_normalize_decimal(rules.get("pf_employee_rate")), 12),
        "pf_employer_rate": _with_default(_normalize_decimal(rules.get("pf_employer_rate")), 12),
        "esi_applicable": _normalize_bool(rules.get("esi_applicable"), False),
        "esi_wage_limit": _with_default(_normalize_decimal(rules.get("esi_wage_limit")), 21000),
        "esi_disabled_wage_limit": _with_default(_normalize_decimal(rules.get("esi_disabled_wage_limit")), 25000),
        "esi_employee_rate": _with_default(_normalize_decimal(rules.get("esi_employee_rate")), 0.75),
        "esi_employer_rate": _with_default(_normalize_decimal(rules.get("esi_employer_rate")), 3.25),
        "esi_continue_until_period_end": _normalize_bool(rules.get("esi_continue_until_period_end"), True),
        "pt_applicable": _normalize_bool(rules.get("pt_applicable"), False),
        "pt_work_state": _nullable_string(rules.get("pt_work_state")) or "Karnataka",
        "pt_salary_slab": _nullable_string(rules.get("pt_salary_slab")),
        "pt_deduction_amount": _with_default(_normalize_decimal(rules.get("pt_deduction_amount")), 200),
        "tds_applicable": _normalize_bool(rules.get("tds_applicable"), False),
        "tds_pan_available": _normalize_bool(rules.get("tds_pan_available"), True),
        "tds_tax_regime": _nullable_string(rules.get("tds_tax_regime")) or "new",
        "tds_annual_salary_estimate": _normalize_decimal(rules.get("tds_annual_salary_estimate")),
        "tds_previous_employer_income": _with_default(_normalize_decimal(rules.get("tds_previous_employer_income")), 0),
        "tds_previous_tax_paid": _with_default(_normalize_decimal(rules.get("tds_previous_tax_paid")), 0),
        "tds_monthly_override": _normalize_decimal(rules.get("tds_monthly_override")),
    }


def _normalize_salary_structure_payload(raw: dict[str, Any]) -> dict[str, Any]:
    payload = dict(raw or {})
    for field in [
        "structure_name",
        "description",
        "employee_category",
        "salary_frequency",
        "salary_input_basis",
        "payable_days_basis",
        "round_off_rule",
        "effective_from_month",
        "effective_to_month",
        "payslip_component_grouping",
    ]:
        payload[field] = _nullable_string(payload.get(field))

    payload["structure_code"] = _nullable_string(payload.get("structure_code"), upper=True)
    payload["fixed_monthly_salary"] = _normalize_decimal(payload.get("fixed_monthly_salary"))
    payload["annual_ctc_reference"] = _normalize_decimal(payload.get("annual_ctc_reference"))
    payload["default_monthly_days"] = _normalize_int(payload.get("default_monthly_days"))
    payload["decimal_precision"] = _normalize_int(payload.get("decimal_precision"))
    payload["is_default"] = _normalize_bool(payload.get("is_default"), False)
    payload["is_active"] = _normalize_bool(payload.get("is_active"), True)
    payload["show_ctc_in_payslip"] = _normalize_bool(payload.get("show_ctc_in_payslip"), False)
    payload["show_employer_contributions_in_payslip"] = _normalize_bool(
        payload.get("show_employer_contributions_in_payslip"),
        False,
    )
    payload["show_ytd_values_in_payslip"] = _normalize_bool(payload.get("show_ytd_values_in_payslip"), True)
    payload["show_leave_balance_in_payslip"] = _normalize_bool(payload.get("show_leave_balance_in_payslip"), True)
    payload["show_attendance_days_in_payslip"] = _normalize_bool(payload.get("show_attendance_days_in_payslip"), True)
    payload["payslip_component_grouping"] = payload.get("payslip_component_grouping") or "earnings_deductions"

    components = payload.get("components")
    payload["components"] = [
        _normalize_salary_component_payload(component or {}, index)
        for index, component in enumerate(components if isinstance(components, list) else [])
    ]
    payload["statutory_rules"] = _normalize_salary_statutory_rules(payload.get("statutory_rules") or {})
    return payload


def _validate_enum(errors: dict[str, str], payload: dict[str, Any], field: str, label: str) -> None:
    if payload.get(field) and payload[field] not in SALARY_OPTIONS[field]:
        errors[field] = f"Select a valid {label}."


def _validate_salary_structure_payload(payload: dict[str, Any], save_mode: str) -> str:
    errors: dict[str, str] = {}
    completed_mode = save_mode == "completed"

    if not _has_value(payload.get("structure_name")):
        errors["structure_name"] = "Structure Name is required."
    if not _has_value(payload.get("structure_code")):
        errors["structure_code"] = "Structure Code is required."
    if not _has_value(payload.get("effective_from_month")):
        errors["effective_from_month"] = "Effective From Month is required."

    _validate_enum(errors, payload, "employee_category", "employee category")
    _validate_enum(errors, payload, "salary_frequency", "salary frequency")
    _validate_enum(errors, payload, "salary_input_basis", "salary input basis")
    _validate_enum(errors, payload, "payable_days_basis", "payable days basis")
    _validate_enum(errors, payload, "round_off_rule", "round off rule")
    _validate_enum(errors, payload, "payslip_component_grouping", "payslip component grouping")

    for field in ["effective_from_month", "effective_to_month"]:
        if payload.get(field) and not YYYY_MM_RE.match(payload[field]):
            errors[field] = "Month must be in YYYY-MM format."
    if payload.get("effective_from_month") and payload.get("effective_to_month"):
        if payload["effective_to_month"] < payload["effective_from_month"]:
            errors["effective_to_month"] = "Effective To Month cannot be before Effective From Month."

    for field in ["fixed_monthly_salary", "annual_ctc_reference"]:
        if payload.get(field) is not None and payload[field] < 0:
            label = "Fixed Monthly Salary" if field == "fixed_monthly_salary" else "Annual CTC Reference"
            errors[field] = f"{label} cannot be negative."

    if payload.get("decimal_precision") is not None and payload["decimal_precision"] not in SALARY_OPTIONS["decimal_precision"]:
        errors["decimal_precision"] = "Decimal precision must be 0 or 2."

    if payload.get("payable_days_basis") == "fixed_30_days":
        if payload.get("default_monthly_days") is None:
            if completed_mode:
                errors["default_monthly_days"] = "Default Monthly Days is required for fixed days basis."
        elif payload["default_monthly_days"] < 1 or payload["default_monthly_days"] > 31:
            errors["default_monthly_days"] = "Default Monthly Days must be between 1 and 31."
    elif payload.get("default_monthly_days") is not None:
        if payload["default_monthly_days"] < 1 or payload["default_monthly_days"] > 31:
            errors["default_monthly_days"] = "Default Monthly Days must be between 1 and 31."

    if payload.get("is_default") and not payload.get("employee_category"):
        errors["employee_category"] = "Employee Category is required when marking a structure as default."

    statutory_rules = payload.get("statutory_rules") or {}
    if statutory_rules.get("pf_deduct_on") and statutory_rules["pf_deduct_on"] not in PF_DEDUCT_ON_OPTIONS:
        errors["statutory_rules.pf_deduct_on"] = "Select a valid PF deduction basis."
    if statutory_rules.get("tds_tax_regime") and statutory_rules["tds_tax_regime"] not in TDS_TAX_REGIME_OPTIONS:
        errors["statutory_rules.tds_tax_regime"] = "Select a valid TDS tax regime."
    for field, label in [
        ("pf_wage_limit", "PF Wage Limit"),
        ("pf_employee_rate", "PF Employee Rate"),
        ("pf_employer_rate", "PF Employer Rate"),
        ("esi_wage_limit", "ESI Wage Limit"),
        ("esi_disabled_wage_limit", "ESI Disabled Employee Wage Limit"),
        ("esi_employee_rate", "ESI Employee Rate"),
        ("esi_employer_rate", "ESI Employer Rate"),
        ("pt_deduction_amount", "PT Deduction Amount"),
        ("tds_annual_salary_estimate", "Annual Salary Estimate"),
        ("tds_previous_employer_income", "Previous Employer Income"),
        ("tds_previous_tax_paid", "Previous Tax Paid"),
        ("tds_monthly_override", "Monthly TDS Override"),
    ]:
        value = statutory_rules.get(field)
        if value is not None and value < 0:
            errors[f"statutory_rules.{field}"] = f"{label} cannot be negative."

    active_components: list[tuple[int, dict[str, Any]]] = [
        (index, component)
        for index, component in enumerate(payload.get("components") or [])
        if component.get("is_active") is not False
    ]
    seen_codes: dict[str, int] = {}
    for index, component in active_components:
        prefix = f"components.{index}"
        code = component.get("component_code")
        if code:
            if code in seen_codes:
                errors[f"{prefix}.component_code"] = "Component code must be unique within the salary structure."
                errors[f"components.{seen_codes[code]}.component_code"] = "Component code must be unique within the salary structure."
            else:
                seen_codes[code] = index

        if component.get("component_type") and component["component_type"] not in SALARY_OPTIONS["component_type"]:
            errors[f"{prefix}.component_type"] = "Select a valid component type."
        if component.get("calculation_method") and component["calculation_method"] not in SALARY_OPTIONS["calculation_method"]:
            errors[f"{prefix}.calculation_method"] = "Select a valid calculation method."
        if component.get("statutory_mapping") and component["statutory_mapping"] not in SALARY_OPTIONS["statutory_mapping"]:
            errors[f"{prefix}.statutory_mapping"] = "Select a valid statutory mapping."
        if component.get("calculation_value") is not None and component["calculation_value"] < 0:
            errors[f"{prefix}.calculation_value"] = "Calculation value cannot be negative."

        if component.get("display_order") is None:
            if completed_mode:
                errors[f"{prefix}.display_order"] = "Display order is required."
        elif component["display_order"] < 1:
            errors[f"{prefix}.display_order"] = "Display order must be 1 or greater."

        if completed_mode:
            if not component.get("component_name"):
                errors[f"{prefix}.component_name"] = "Component Name is required."
            if not component.get("component_code"):
                errors[f"{prefix}.component_code"] = "Component Code is required."
            if not component.get("component_type"):
                errors[f"{prefix}.component_type"] = "Component Type is required."
            if not component.get("calculation_method"):
                errors[f"{prefix}.calculation_method"] = "Calculation Method is required."

        if component.get("calculation_method") == "statutory_rule" and not component.get("statutory_mapping") and completed_mode:
            errors[f"{prefix}.statutory_mapping"] = "Statutory Mapping is required for statutory rule components."

    missing_required = [field for field in SALARY_REQUIRED_FOR_COMPLETED if not _has_value(payload.get(field))]
    if completed_mode:
        for field in missing_required:
            errors.setdefault(field, f"{_field_label(field)} is required to mark setup completed.")

    has_active_earning = any(component.get("component_type") == "earning" for _index, component in active_components)
    if completed_mode and not has_active_earning:
        errors["components"] = "At least one earning component is required to mark setup completed."

    components_complete = bool(active_components) and all(
        component.get("component_name")
        and component.get("component_code")
        and component.get("component_type")
        and component.get("calculation_method")
        and component.get("display_order")
        and (component.get("calculation_method") != "statutory_rule" or component.get("statutory_mapping"))
        for _index, component in active_components
    )
    setup_status = (
        "completed"
        if not missing_required and has_active_earning and components_complete and not errors
        else "draft"
    )

    _raise_validation(errors)
    return setup_status


def _round_salary_amount(value: Any, rule: str = "nearest_rupee", precision: int = 0) -> float:
    amount = _with_default(_normalize_decimal(value), 0)
    digits = precision if isinstance(precision, int) else 0
    factor = 10**digits
    if rule == "no_round_off":
        return round(amount, digits if isinstance(precision, int) else 2)
    if rule == "round_up":
        return math.ceil(amount * factor) / factor
    if rule == "round_down":
        return math.floor(amount * factor) / factor
    return round(amount * factor) / factor


def _calculate_annual_tax_estimate(taxable_income: Any, tax_regime: str | None) -> float:
    income = max(0, _with_default(_normalize_decimal(taxable_income), 0))
    if tax_regime == "old":
        slabs = [(250000, 0), (500000, 0.05), (1000000, 0.2), (math.inf, 0.3)]
    else:
        if income <= 1200000:
            return 0
        slabs = [(400000, 0), (800000, 0.05), (1200000, 0.1), (1600000, 0.15), (2000000, 0.2), (2400000, 0.25), (math.inf, 0.3)]

    previous_limit = 0
    tax = 0.0
    for limit, rate in slabs:
        if income > previous_limit:
            tax += (min(income, limit) - previous_limit) * rate
        previous_limit = limit
        if income <= limit:
            break
    return tax * 1.04


def _salary_component_preview_amount(component: dict[str, Any], context: dict[str, float]) -> float:
    value = _with_default(_normalize_decimal(component.get("calculation_value")), 0)
    method = component.get("calculation_method")
    if method in {"fixed_amount", "manual_entry", "attendance_based", "overtime_based"}:
        return value
    if method == "percentage_of_fixed_monthly_salary":
        return context["fixed_monthly_salary"] * value / 100
    if method == "percentage_of_ctc":
        return (context["annual_ctc_reference"] / 12) * value / 100
    if method == "percentage_of_basic":
        return context["basic_amount"] * value / 100
    if method == "percentage_of_gross":
        return (context.get("gross_so_far") or context["fixed_monthly_salary"]) * value / 100
    return 0


def _calculate_salary_preview(payload: dict[str, Any]) -> dict[str, Any]:
    fixed_monthly_salary = _with_default(_normalize_decimal(payload.get("fixed_monthly_salary")), 0)
    annual_ctc_reference = _with_default(_normalize_decimal(payload.get("annual_ctc_reference")), fixed_monthly_salary * 12)
    precision = payload.get("decimal_precision") if isinstance(payload.get("decimal_precision"), int) else 0
    round_rule = payload.get("round_off_rule") or "nearest_rupee"
    components = sorted(
        [component for component in (payload.get("components") or []) if component.get("is_active") is not False],
        key=lambda component: int(component.get("display_order") or 0),
    )
    statutory_rules = payload.get("statutory_rules") or {}

    basic_amount = 0
    basic_component = next(
        (
            component
            for component in components
            if component.get("component_type") == "earning"
            and (
                str(component.get("component_code") or "").upper() in {"BASIC", "BASIC_DA"}
                or str(component.get("component_name") or "").strip().lower().startswith("basic")
            )
        ),
        None,
    )
    if basic_component:
        basic_amount = _round_salary_amount(
            _salary_component_preview_amount(
                basic_component,
                {
                    "fixed_monthly_salary": fixed_monthly_salary,
                    "annual_ctc_reference": annual_ctc_reference,
                    "basic_amount": 0,
                    "gross_so_far": 0,
                },
            ),
            round_rule,
            precision,
        )

    earning_lines: list[dict[str, Any]] = []
    gross_so_far = 0.0
    for component in [item for item in components if item.get("component_type") == "earning"]:
        amount = _round_salary_amount(
            _salary_component_preview_amount(
                component,
                {
                    "fixed_monthly_salary": fixed_monthly_salary,
                    "annual_ctc_reference": annual_ctc_reference,
                    "basic_amount": basic_amount,
                    "gross_so_far": gross_so_far,
                },
            ),
            round_rule,
            precision,
        )
        gross_so_far += 0 if component.get("included_in_gross") is False else amount
        earning_lines.append(
            {
                "component_code": component.get("component_code"),
                "component_name": component.get("component_name"),
                "amount": amount,
            }
        )

    if not basic_amount:
        basic_amount = next(
            (
                line["amount"]
                for line in earning_lines
                if str(line.get("component_code") or "").upper() in {"BASIC", "BASIC_DA"}
            ),
            0,
        )
    earnings_total = _round_salary_amount(sum(line["amount"] for line in earning_lines), round_rule, precision)
    gross_salary = _round_salary_amount(gross_so_far or earnings_total, round_rule, precision)
    pf_wages = sum(
        next((line["amount"] for line in earning_lines if line.get("component_code") == component.get("component_code")), 0)
        for component in components
        if component.get("component_type") == "earning" and component.get("affect_pf_wages")
    ) or basic_amount
    esi_wages = sum(
        next((line["amount"] for line in earning_lines if line.get("component_code") == component.get("component_code")), 0)
        for component in components
        if component.get("component_type") == "earning" and component.get("affect_esi_wages")
    ) or gross_salary

    pf_base = pf_wages if statutory_rules.get("pf_deduct_on") == "actual_basic_da" else min(pf_wages, _with_default(_normalize_decimal(statutory_rules.get("pf_wage_limit")), 15000))
    pf_employee = (
        _round_salary_amount(pf_base * _with_default(_normalize_decimal(statutory_rules.get("pf_employee_rate")), 12) / 100, round_rule, precision)
        if statutory_rules.get("pf_applicable")
        else 0
    )
    pf_employer = (
        _round_salary_amount(pf_base * _with_default(_normalize_decimal(statutory_rules.get("pf_employer_rate")), 12) / 100, round_rule, precision)
        if statutory_rules.get("pf_applicable")
        else 0
    )
    esi_allowed = bool(statutory_rules.get("esi_applicable")) and esi_wages <= _with_default(_normalize_decimal(statutory_rules.get("esi_wage_limit")), 21000)
    esi_employee = (
        _round_salary_amount(esi_wages * _with_default(_normalize_decimal(statutory_rules.get("esi_employee_rate")), 0.75) / 100, round_rule, precision)
        if esi_allowed
        else 0
    )
    esi_employer = (
        _round_salary_amount(esi_wages * _with_default(_normalize_decimal(statutory_rules.get("esi_employer_rate")), 3.25) / 100, round_rule, precision)
        if esi_allowed
        else 0
    )
    is_karnataka_pt = str(statutory_rules.get("pt_work_state") or "").strip().lower() == "karnataka"
    if statutory_rules.get("pt_applicable") and is_karnataka_pt and fixed_monthly_salary >= 25000:
        professional_tax = _round_salary_amount(_with_default(_normalize_decimal(statutory_rules.get("pt_deduction_amount")), 200), round_rule, precision)
    elif statutory_rules.get("pt_applicable") and not is_karnataka_pt:
        professional_tax = _round_salary_amount(_with_default(_normalize_decimal(statutory_rules.get("pt_deduction_amount")), 0), round_rule, precision)
    else:
        professional_tax = 0

    tds_annual_salary = _with_default(_normalize_decimal(statutory_rules.get("tds_annual_salary_estimate")), annual_ctc_reference)
    annual_tax = (
        _calculate_annual_tax_estimate(
            tds_annual_salary + _with_default(_normalize_decimal(statutory_rules.get("tds_previous_employer_income")), 0),
            statutory_rules.get("tds_tax_regime") or "new",
        )
        if statutory_rules.get("tds_applicable")
        else 0
    )
    if statutory_rules.get("tds_applicable") and statutory_rules.get("tds_monthly_override") is not None:
        tds = _round_salary_amount(_with_default(_normalize_decimal(statutory_rules.get("tds_monthly_override")), 0), round_rule, precision)
    elif statutory_rules.get("tds_applicable"):
        tds = _round_salary_amount(
            max(0, annual_tax - _with_default(_normalize_decimal(statutory_rules.get("tds_previous_tax_paid")), 0)) / 12,
            round_rule,
            precision,
        )
    else:
        tds = 0

    statutory_deduction_by_mapping = {
        "pf_employee": pf_employee,
        "esi_employee": esi_employee,
        "professional_tax": professional_tax,
        "tds": tds,
    }
    statutory_employer_by_mapping = {
        "pf_employer": pf_employer,
        "esi_employer": esi_employer,
        "gratuity": 0,
    }

    deduction_lines: list[dict[str, Any]] = []
    for component in [item for item in components if item.get("component_type") == "deduction"]:
        statutory_amount = (
            statutory_deduction_by_mapping.get(component.get("statutory_mapping"), 0)
            if component.get("calculation_method") == "statutory_rule"
            else _salary_component_preview_amount(
                component,
                {
                    "fixed_monthly_salary": fixed_monthly_salary,
                    "annual_ctc_reference": annual_ctc_reference,
                    "basic_amount": basic_amount,
                    "gross_so_far": gross_salary,
                },
            )
        )
        deduction_lines.append(
            {
                "component_code": component.get("component_code"),
                "component_name": component.get("component_name"),
                "amount": 0 if component.get("deduct_from_net_pay") is False else _round_salary_amount(statutory_amount, round_rule, precision),
            }
        )

    employer_contribution_lines: list[dict[str, Any]] = []
    for component in [item for item in components if item.get("component_type") == "employer_contribution"]:
        statutory_amount = (
            statutory_employer_by_mapping.get(component.get("statutory_mapping"), 0)
            if component.get("calculation_method") == "statutory_rule"
            else _salary_component_preview_amount(
                component,
                {
                    "fixed_monthly_salary": fixed_monthly_salary,
                    "annual_ctc_reference": annual_ctc_reference,
                    "basic_amount": basic_amount,
                    "gross_so_far": gross_salary,
                },
            )
        )
        employer_contribution_lines.append(
            {
                "component_code": component.get("component_code"),
                "component_name": component.get("component_name"),
                "amount": _round_salary_amount(statutory_amount, round_rule, precision),
            }
        )

    employee_deductions = _round_salary_amount(sum(line["amount"] for line in deduction_lines), round_rule, precision)
    employer_contributions = _round_salary_amount(sum(line["amount"] for line in employer_contribution_lines), round_rule, precision)
    net_pay_estimate = _round_salary_amount(gross_salary - employee_deductions, round_rule, precision)
    return {
        "fixed_monthly_salary": fixed_monthly_salary,
        "earnings_total": earnings_total,
        "gross_salary": gross_salary,
        "employee_deductions": employee_deductions,
        "employer_contributions": employer_contributions,
        "annual_ctc_reference": annual_ctc_reference,
        "net_pay_estimate": net_pay_estimate,
        "lines": {
            "earnings": earning_lines,
            "deductions": deduction_lines,
            "employer_contributions": employer_contribution_lines,
        },
        "statutory_preview": {
            "pf_employee": pf_employee,
            "pf_employer": pf_employer,
            "esi_employee": esi_employee,
            "esi_employer": esi_employer,
            "professional_tax": professional_tax,
            "tds": tds,
        },
    }


def _normalize_import_header(value: Any) -> str:
    normalized = re.sub(r"[^a-z0-9]+", "_", str(value or "").strip().lower())
    return normalized.strip("_")


def _read_import_value(row: dict[str, Any], *keys: str) -> Any:
    normalized = {_normalize_import_header(key): value for key, value in (row or {}).items()}
    for key in keys:
        value = normalized.get(_normalize_import_header(key))
        if value is not None and str(value).strip() != "":
            return value
    return ""


def _normalize_import_component_type(value: Any) -> str:
    token = re.sub(r"[^a-z0-9]+", "_", str(value or "").strip().lower()).strip("_")
    if token in {"earning", "earnings"}:
        return "earning"
    if token in {"deduction", "deductions"}:
        return "deduction"
    if token in {"employer_contribution", "employer_contributions", "employer"}:
        return "employer_contribution"
    return ""


def _normalize_import_calculation_method(value: Any) -> str:
    token = re.sub(r"[^a-z0-9]+", "_", str(value or "").strip().lower()).strip("_")
    aliases = {
        "fixed_amount": "fixed_amount",
        "percentage_of_fixed_monthly_salary": "percentage_of_fixed_monthly_salary",
        "percentage_of_monthly_salary": "percentage_of_fixed_monthly_salary",
        "percentage_of_basic": "percentage_of_basic",
        "percentage_of_ctc": "percentage_of_ctc",
        "percentage_of_gross": "percentage_of_gross",
        "percentage_of_gross_salary": "percentage_of_gross",
        "manual_input": "manual_entry",
        "manual_entry": "manual_entry",
        "attendance_based": "attendance_based",
        "overtime_based": "overtime_based",
        "statutory_rule": "statutory_rule",
    }
    return aliases.get(token, token)


def _is_integerish(value: Any) -> bool:
    try:
        return float(str(value).strip()).is_integer()
    except (TypeError, ValueError):
        return False


def _build_import_payloads(rows: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    grouped: dict[str, dict[str, Any]] = {}
    row_errors: list[dict[str, Any]] = []

    for index, row in enumerate(rows or []):
        row_number = index + 2
        structure_name = str(_read_import_value(row, "Structure Name")).strip()
        structure_code = str(_read_import_value(row, "Structure Code")).strip().upper()
        component_type = _normalize_import_component_type(_read_import_value(row, "Component Type"))
        component_name = str(_read_import_value(row, "Component Name")).strip()
        component_code = str(_read_import_value(row, "Component Code")).strip().upper()
        calculation_method = _normalize_import_calculation_method(_read_import_value(row, "Calculation Method"))
        calculation_value_raw = _read_import_value(row, "Value")
        display_order_raw = _read_import_value(row, "Display Order")
        errors: list[str] = []

        if not structure_name:
            errors.append("Structure Name is required.")
        if not structure_code:
            errors.append("Structure Code is required.")
        if not component_type:
            errors.append("Component Type must be Earning, Deduction, or Employer Contribution.")
        if not component_name:
            errors.append("Component Name is required.")
        if not component_code:
            errors.append("Component Code is required.")
        if not calculation_method:
            errors.append("Calculation Method is required.")
        if calculation_value_raw != "" and _normalize_decimal(calculation_value_raw) is None:
            errors.append("Value must be numeric.")
        if display_order_raw != "" and not _is_integerish(display_order_raw):
            errors.append("Display Order must be numeric.")

        if errors:
            row_errors.append({"row_number": row_number, "errors": errors})
            continue

        if structure_code not in grouped:
            grouped[structure_code] = {
                "structure_name": structure_name,
                "structure_code": structure_code,
                "employee_category": "permanent_employee",
                "salary_frequency": "monthly",
                "salary_input_basis": "fixed_monthly_salary",
                "payable_days_basis": "calendar_days",
                "round_off_rule": "nearest_rupee",
                "decimal_precision": 0,
                "effective_from_month": _current_payroll_month(),
                "is_default": False,
                "is_active": True,
                "show_ctc_in_payslip": False,
                "show_employer_contributions_in_payslip": False,
                "show_ytd_values_in_payslip": True,
                "show_leave_balance_in_payslip": True,
                "show_attendance_days_in_payslip": True,
                "payslip_component_grouping": "earnings_deductions",
                "statutory_rules": {},
                "components": [],
            }

        grouped[structure_code]["components"].append(
            {
                "component_name": component_name,
                "component_code": component_code,
                "component_type": component_type,
                "calculation_method": calculation_method,
                "calculation_value": None if calculation_value_raw == "" else _normalize_decimal(calculation_value_raw),
                "taxable": _normalize_bool(_read_import_value(row, "Taxable"), component_type == "earning"),
                "included_in_gross": _normalize_bool(_read_import_value(row, "Included in Gross"), component_type == "earning"),
                "included_in_ctc": _normalize_bool(_read_import_value(row, "Included in CTC"), component_type != "deduction"),
                "show_in_payslip": _normalize_bool(_read_import_value(row, "Show in Payslip"), True),
                "is_active": _normalize_bool(_read_import_value(row, "Active"), True),
                "display_order": len(grouped[structure_code]["components"]) + 1 if display_order_raw == "" else _normalize_int(display_order_raw),
                "deduct_from_net_pay": component_type == "deduction",
                "statutory_mapping": "",
            }
        )

    return list(grouped.values()), row_errors


def _serialize_salary_component(row: dict[str, Any] | None) -> dict[str, Any] | None:
    if not row:
        return None
    data = dict(row)
    data["calculation_value"] = _to_number(data.get("calculation_value"))
    for field in [
        "taxable",
        "included_in_gross",
        "included_in_ctc",
        "affect_pf_wages",
        "affect_esi_wages",
        "deduct_from_net_pay",
        "show_in_payslip",
        "is_active",
    ]:
        data[field] = bool(data.get(field))
    data["created_at"] = _iso_datetime(data.get("created_at"))
    data["updated_at"] = _iso_datetime(data.get("updated_at"))
    return data


def _serialize_salary_statutory_rules(row: dict[str, Any] | None) -> dict[str, Any]:
    if not row:
        return {
            "pf_applicable": False,
            "existing_pf_member": False,
            "pf_wage_limit": 15000,
            "pf_deduct_on": "wage_ceiling",
            "pf_employee_rate": 12,
            "pf_employer_rate": 12,
            "esi_applicable": False,
            "esi_wage_limit": 21000,
            "esi_disabled_wage_limit": 25000,
            "esi_employee_rate": 0.75,
            "esi_employer_rate": 3.25,
            "esi_continue_until_period_end": True,
            "pt_applicable": False,
            "pt_work_state": "Karnataka",
            "pt_salary_slab": "",
            "pt_deduction_amount": 200,
            "tds_applicable": False,
            "tds_pan_available": True,
            "tds_tax_regime": "new",
            "tds_annual_salary_estimate": None,
            "tds_previous_employer_income": 0,
            "tds_previous_tax_paid": 0,
            "tds_monthly_override": None,
        }

    data = dict(row)
    for field in [
        "pf_applicable",
        "existing_pf_member",
        "esi_applicable",
        "esi_continue_until_period_end",
        "pt_applicable",
        "tds_applicable",
        "tds_pan_available",
    ]:
        data[field] = bool(data.get(field))
    for field in [
        "pf_wage_limit",
        "pf_employee_rate",
        "pf_employer_rate",
        "esi_wage_limit",
        "esi_disabled_wage_limit",
        "esi_employee_rate",
        "esi_employer_rate",
        "pt_deduction_amount",
        "tds_annual_salary_estimate",
        "tds_previous_employer_income",
        "tds_previous_tax_paid",
        "tds_monthly_override",
    ]:
        data[field] = _to_number(data.get(field))
    data["created_at"] = _iso_datetime(data.get("created_at"))
    data["updated_at"] = _iso_datetime(data.get("updated_at"))
    return data


def _serialize_salary_structure(
    row: dict[str, Any] | None,
    components: list[dict[str, Any]] | None = None,
    statutory_rules: dict[str, Any] | None = None,
) -> dict[str, Any] | None:
    if not row:
        return None
    data = dict(row)
    data["fixed_monthly_salary"] = _to_number(data.get("fixed_monthly_salary"))
    data["annual_ctc_reference"] = _to_number(data.get("annual_ctc_reference"))
    for field in [
        "is_default",
        "is_active",
        "show_ctc_in_payslip",
        "show_employer_contributions_in_payslip",
        "show_ytd_values_in_payslip",
        "show_leave_balance_in_payslip",
        "show_attendance_days_in_payslip",
    ]:
        data[field] = bool(data.get(field))
    data["created_at"] = _iso_datetime(data.get("created_at"))
    data["updated_at"] = _iso_datetime(data.get("updated_at"))
    data["deleted_at"] = _iso_datetime(data.get("deleted_at"))
    data["components"] = [
        component
        for component in (_serialize_salary_component(component_row) for component_row in (components or []))
        if component is not None
    ]
    data["statutory_rules"] = _serialize_salary_statutory_rules(statutory_rules)
    return data


def _salary_export_columns(scope: str) -> list[str]:
    if scope == "components":
        return [
            "Structure Code",
            "Structure Name",
            "Component Type",
            "Component Name",
            "Component Code",
            "Calculation Method",
            "Value",
            "Display Order",
            "Taxable",
            "Included in Gross",
            "Included in CTC",
            "Show in Payslip",
            "Active",
        ]
    if scope == "details":
        return [
            "Structure Name",
            "Structure Code",
            "Employee Category",
            "Salary Frequency",
            "Salary Input Basis",
            "Fixed Monthly Salary",
            "Annual CTC Reference",
            "Effective From",
            "Effective To",
            "Status",
            "Active",
            "Default",
        ]
    return [
        "Structure Name",
        "Structure Code",
        "Employee Category",
        "Salary Frequency",
        "Salary Input Basis",
        "Effective From",
        "Status",
        "Active",
        "Default",
    ]


def _to_export_row(scope: str, structure: dict[str, Any], component: dict[str, Any] | None = None) -> dict[str, Any]:
    if scope == "components":
        return {
            "Structure Code": structure.get("structure_code") or "",
            "Structure Name": structure.get("structure_name") or "",
            "Component Type": (component or {}).get("component_type") or "",
            "Component Name": (component or {}).get("component_name") or "",
            "Component Code": (component or {}).get("component_code") or "",
            "Calculation Method": (component or {}).get("calculation_method") or "",
            "Value": (component or {}).get("calculation_value") if (component or {}).get("calculation_value") is not None else "",
            "Display Order": (component or {}).get("display_order") if (component or {}).get("display_order") is not None else "",
            "Taxable": (component or {}).get("taxable") if (component or {}).get("taxable") is not None else "",
            "Included in Gross": (component or {}).get("included_in_gross") if (component or {}).get("included_in_gross") is not None else "",
            "Included in CTC": (component or {}).get("included_in_ctc") if (component or {}).get("included_in_ctc") is not None else "",
            "Show in Payslip": (component or {}).get("show_in_payslip") if (component or {}).get("show_in_payslip") is not None else "",
            "Active": (component or {}).get("is_active") if (component or {}).get("is_active") is not None else "",
        }
    return {
        "Structure Name": structure.get("structure_name") or "",
        "Structure Code": structure.get("structure_code") or "",
        "Employee Category": structure.get("employee_category") or "",
        "Salary Frequency": structure.get("salary_frequency") or "",
        "Salary Input Basis": structure.get("salary_input_basis") or "",
        "Fixed Monthly Salary": structure.get("fixed_monthly_salary") if structure.get("fixed_monthly_salary") is not None else "",
        "Annual CTC Reference": structure.get("annual_ctc_reference") if structure.get("annual_ctc_reference") is not None else "",
        "Effective From": structure.get("effective_from_month") or "",
        "Effective To": structure.get("effective_to_month") or "",
        "Status": structure.get("setup_status") or "",
        "Active": structure.get("is_active"),
        "Default": structure.get("is_default"),
    }


def _build_insert_sql(table_name: str, fields: list[str]) -> str:
    columns = ["entity_id", *fields, "setup_status", "created_by", "updated_by"]
    return f"""
        INSERT INTO {table_name} ({", ".join(columns)})
        VALUES ({", ".join(f":{column}" for column in columns)})
        RETURNING *
    """


def _build_update_sql(table_name: str, fields: list[str]) -> str:
    assignments = [*(f"{field} = :{field}" for field in fields), "setup_status = :setup_status", "updated_by = :updated_by", "updated_at = NOW()"]
    return f"""
        UPDATE {table_name}
        SET {", ".join(assignments)}
        WHERE id = :record_id AND entity_id = :entity_id AND deleted_at IS NULL
        RETURNING *
    """


SALARY_STRUCTURE_INSERT_SQL = _build_insert_sql("payroll_salary_structures", SALARY_STRUCTURE_FIELDS)
SALARY_STRUCTURE_UPDATE_SQL = _build_update_sql("payroll_salary_structures", SALARY_STRUCTURE_FIELDS)

SALARY_COMPONENT_INSERT_SQL = f"""
    INSERT INTO payroll_salary_components (
        salary_structure_id,
        entity_id,
        {", ".join(SALARY_COMPONENT_FIELDS)}
    )
    VALUES (
        :salary_structure_id,
        :entity_id,
        {", ".join(f":{field}" for field in SALARY_COMPONENT_FIELDS)}
    )
    RETURNING *
"""

SALARY_STATUTORY_RULE_UPSERT_SQL = f"""
    INSERT INTO payroll_salary_statutory_rules (
        salary_structure_id,
        entity_id,
        {", ".join(SALARY_STATUTORY_RULE_FIELDS)},
        created_by,
        updated_by
    )
    VALUES (
        :salary_structure_id,
        :entity_id,
        {", ".join(f":{field}" for field in SALARY_STATUTORY_RULE_FIELDS)},
        :created_by,
        :updated_by
    )
    ON CONFLICT (salary_structure_id)
    DO UPDATE SET
        {", ".join(f"{field} = EXCLUDED.{field}" for field in SALARY_STATUTORY_RULE_FIELDS)},
        updated_by = EXCLUDED.updated_by,
        updated_at = NOW()
    RETURNING *
"""

SALARY_IMPORT_LOG_INSERT_SQL = """
    INSERT INTO payroll_salary_import_logs (
        entity_id,
        file_name,
        total_rows,
        valid_rows,
        error_rows,
        status,
        errors,
        payload,
        created_by,
        updated_by
    )
    VALUES (
        :entity_id,
        :file_name,
        :total_rows,
        :valid_rows,
        :error_rows,
        :status,
        CAST(:errors AS JSONB),
        CAST(:payload AS JSONB),
        :created_by,
        :updated_by
    )
    RETURNING *
"""


def _load_salary_structure_with_components(
    db: Session,
    *,
    entity_id: int,
    record_id: int,
) -> dict[str, Any] | None:
    structure = _get_one(
        db,
        """
        SELECT *
        FROM payroll_salary_structures
        WHERE id = :record_id AND entity_id = :entity_id AND deleted_at IS NULL
        LIMIT 1
        """,
        {"record_id": record_id, "entity_id": entity_id},
    )
    if not structure:
        return None

    components = _rows(
        db.execute(
            text(
                """
                SELECT *
                FROM payroll_salary_components
                WHERE salary_structure_id = :record_id AND entity_id = :entity_id
                ORDER BY display_order ASC, id ASC
                """
            ),
            {"record_id": record_id, "entity_id": entity_id},
        )
    )
    statutory_rules = _get_one(
        db,
        """
        SELECT *
        FROM payroll_salary_statutory_rules
        WHERE salary_structure_id = :record_id AND entity_id = :entity_id
        LIMIT 1
        """,
        {"record_id": record_id, "entity_id": entity_id},
    )
    return {"structure": structure, "components": components, "statutory_rules": statutory_rules}


def _has_duplicate_structure_code(db: Session, *, entity_id: int, structure_code: str | None, record_id: int | None) -> bool:
    if not structure_code:
        return False
    row = _get_one(
        db,
        """
        SELECT 1
        FROM payroll_salary_structures
        WHERE entity_id = :entity_id
          AND lower(structure_code) = lower(:structure_code)
          AND deleted_at IS NULL
          AND (:record_id IS NULL OR id <> :record_id)
        LIMIT 1
        """,
        {"entity_id": entity_id, "structure_code": structure_code, "record_id": record_id},
    )
    return row is not None


def _find_salary_structure_by_code(db: Session, *, entity_id: int, structure_code: str | None) -> dict[str, Any] | None:
    if not structure_code:
        return None
    return _get_one(
        db,
        """
        SELECT *
        FROM payroll_salary_structures
        WHERE entity_id = :entity_id AND lower(structure_code) = lower(:structure_code) AND deleted_at IS NULL
        LIMIT 1
        """,
        {"entity_id": entity_id, "structure_code": structure_code},
    )


def _generate_duplicate_structure_code(db: Session, *, entity_id: int, base_code: str | None) -> str:
    clean_base = re.sub(r"_COPY(_\d+)?$", "", str(base_code or "SALARY_STRUCTURE"), flags=re.IGNORECASE)
    for index in range(1, 101):
        suffix = "_COPY" if index == 1 else f"_COPY_{index}"
        candidate = f"{clean_base}{suffix}"
        if not _has_duplicate_structure_code(db, entity_id=entity_id, structure_code=candidate, record_id=None):
            return candidate
    return f"{clean_base}_COPY_{int(datetime.now().timestamp())}"


def _create_salary_import_log(
    db: Session,
    *,
    entity_id: int,
    file_name: str | None,
    total_rows: int,
    valid_rows: int,
    error_rows: int,
    import_status: str,
    errors: list[dict[str, Any]],
    payload: dict[str, Any],
    user_id: int,
) -> dict[str, Any] | None:
    return _get_one(
        db,
        SALARY_IMPORT_LOG_INSERT_SQL,
        {
            "entity_id": entity_id,
            "file_name": file_name,
            "total_rows": total_rows,
            "valid_rows": valid_rows,
            "error_rows": error_rows,
            "status": import_status,
            "errors": json.dumps(errors or []),
            "payload": json.dumps(payload or {}),
            "created_by": user_id,
            "updated_by": user_id,
        },
    )


def _get_persistable_salary_components(components: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [
        component
        for component in components
        if component.get("component_name")
        or component.get("component_code")
        or component.get("component_type")
        or component.get("calculation_method")
        or component.get("statutory_mapping")
        or component.get("calculation_value") is not None
    ]


def _replace_salary_components(
    db: Session,
    *,
    structure_id: int,
    entity_id: int,
    components: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    db.execute(
        text("DELETE FROM payroll_salary_components WHERE salary_structure_id = :structure_id AND entity_id = :entity_id"),
        {"structure_id": structure_id, "entity_id": entity_id},
    )

    rows: list[dict[str, Any]] = []
    for component in _get_persistable_salary_components(components):
        row = _get_one(
            db,
            SALARY_COMPONENT_INSERT_SQL,
            {
                "salary_structure_id": structure_id,
                "entity_id": entity_id,
                **{field: component.get(field) for field in SALARY_COMPONENT_FIELDS},
            },
        )
        if row:
            rows.append(row)
    return rows


def _upsert_salary_statutory_rules(
    db: Session,
    *,
    structure_id: int,
    entity_id: int,
    rules: dict[str, Any],
    user_id: int,
) -> dict[str, Any] | None:
    return _get_one(
        db,
        SALARY_STATUTORY_RULE_UPSERT_SQL,
        {
            "salary_structure_id": structure_id,
            "entity_id": entity_id,
            **{field: rules.get(field) for field in SALARY_STATUTORY_RULE_FIELDS},
            "created_by": user_id,
            "updated_by": user_id,
        },
    )


def _is_unique_violation(exc: Exception) -> bool:
    code = getattr(exc, "code", None)
    orig = getattr(exc, "orig", None)
    return code == "23505" or getattr(orig, "pgcode", None) == "23505" or getattr(orig, "sqlstate", None) == "23505"


def _list_salary_structure_rows(db: Session, entity_id: int) -> list[dict[str, Any]]:
    return _rows(
        db.execute(
            text(
                """
                SELECT *
                FROM payroll_salary_structures
                WHERE entity_id = :entity_id AND deleted_at IS NULL
                ORDER BY is_default DESC, is_active DESC, updated_at DESC, id DESC
                """
            ),
            {"entity_id": entity_id},
        )
    )


def preview_salary_structure(db: Session, user: LocalAuthUser, *, payload: dict[str, Any]) -> dict[str, Any]:
    normalized_payload = _normalize_salary_structure_payload(payload)
    entity_id = _parse_positive_int(normalized_payload.get("entity_id"))
    normalized_entity_id = _require_payroll_admin(db, user, entity_id)
    _assert_entity_exists(db, normalized_entity_id)
    return {"success": True, "data": _calculate_salary_preview(normalized_payload)}


def export_salary_structures(
    db: Session,
    user: LocalAuthUser,
    *,
    entity_id: int | None,
    scope: str | None,
    structure_id: int | None = None,
) -> dict[str, Any]:
    normalized_entity_id = _require_payroll_admin(db, user, entity_id)
    _assert_entity_exists(db, normalized_entity_id)
    normalized_scope = scope if scope in {"list", "details", "components"} else "list"
    if structure_id:
        loaded_structures = [
            item
            for item in [_load_salary_structure_with_components(db, entity_id=normalized_entity_id, record_id=structure_id)]
            if item
        ]
    else:
        loaded_structures = [
            item
            for item in (
                _load_salary_structure_with_components(db, entity_id=normalized_entity_id, record_id=int(row["id"]))
                for row in _list_salary_structure_rows(db, normalized_entity_id)
            )
            if item
        ]

    rows: list[dict[str, Any]] = []
    for item in loaded_structures:
        structure = _serialize_salary_structure(item["structure"], item["components"], item["statutory_rules"]) or {}
        if normalized_scope == "components":
            for component in structure.get("components") or []:
                rows.append(_to_export_row(normalized_scope, structure, component))
        else:
            rows.append(_to_export_row(normalized_scope, structure))

    return {
        "success": True,
        "data": {
            "scope": normalized_scope,
            "columns": _salary_export_columns(normalized_scope),
            "rows": rows,
        },
    }


def _validation_error_list(exc: HTTPException) -> list[str]:
    detail = exc.detail
    if isinstance(detail, dict) and isinstance(detail.get("errors"), dict):
        return [str(value) for value in detail["errors"].values()]
    if isinstance(detail, dict) and detail.get("detail"):
        return [str(detail["detail"])]
    return [str(detail)]


def import_salary_structures(db: Session, user: LocalAuthUser, *, payload: dict[str, Any]) -> dict[str, Any]:
    entity_id = _parse_positive_int((payload or {}).get("entity_id"))
    normalized_entity_id = _require_payroll_admin(db, user, entity_id)
    _assert_entity_exists(db, normalized_entity_id)

    rows = (payload or {}).get("rows")
    import_rows = rows if isinstance(rows, list) else []
    commit = _normalize_bool((payload or {}).get("commit"), False)
    file_name = _nullable_string((payload or {}).get("file_name"))
    import_payloads, row_errors = _build_import_payloads(import_rows)
    validation_errors = list(row_errors)
    valid_payloads: list[dict[str, Any]] = []

    for import_payload in import_payloads:
        normalized_payload = _normalize_salary_structure_payload(
            {
                **import_payload,
                "entity_id": normalized_entity_id,
                "save_mode": "draft",
            }
        )
        try:
            _validate_salary_structure_payload(normalized_payload, "draft")
        except HTTPException as exc:
            validation_errors.append(
                {
                    "structure_code": normalized_payload.get("structure_code"),
                    "row_number": None,
                    "errors": _validation_error_list(exc),
                }
            )
            continue
        valid_payloads.append(normalized_payload)

    imported: list[dict[str, Any]] = []
    if commit:
        for valid_payload in valid_payloads:
            existing = _find_salary_structure_by_code(
                db,
                entity_id=normalized_entity_id,
                structure_code=valid_payload.get("structure_code"),
            )
            try:
                result = save_salary_structure(
                    db,
                    user,
                    payload=valid_payload,
                    record_id=int(existing["id"]) if existing else None,
                    forced_save_mode="draft",
                )
            except HTTPException as exc:
                validation_errors.append(
                    {
                        "structure_code": valid_payload.get("structure_code"),
                        "row_number": None,
                        "errors": _validation_error_list(exc),
                    }
                )
                break
            if result.get("data"):
                imported.append(result["data"])

    import_log = _create_salary_import_log(
        db,
        entity_id=normalized_entity_id,
        file_name=file_name,
        total_rows=len(import_rows),
        valid_rows=len(valid_payloads),
        error_rows=len(validation_errors),
        import_status="imported_with_errors" if commit and validation_errors else "imported" if commit else "preview",
        errors=validation_errors,
        payload={"structures": [item.get("structure_code") for item in valid_payloads], "commit": commit},
        user_id=user.id,
    )
    db.commit()

    return {
        "success": True,
        "data": {
            "import_log": import_log,
            "total_rows": len(import_rows),
            "valid_rows": len(valid_payloads),
            "error_rows": len(validation_errors),
            "row_errors": validation_errors,
            "imported": imported,
        },
        "message": (
            "Valid salary structure rows imported. Invalid rows were rejected."
            if commit and validation_errors
            else "Salary structure import completed successfully."
            if commit
            else "Salary structure import preview completed."
        ),
    }


def list_salary_structures(db: Session, user: LocalAuthUser, *, entity_id: int | None) -> dict[str, Any]:
    normalized_entity_id = _require_payroll_admin(db, user, entity_id)
    _assert_entity_exists(db, normalized_entity_id)
    rows = _list_salary_structure_rows(db, normalized_entity_id)
    return {"success": True, "data": [_serialize_salary_structure(row, []) for row in rows]}


def get_salary_structure(
    db: Session,
    user: LocalAuthUser,
    *,
    entity_id: int | None,
    record_id: int,
) -> dict[str, Any]:
    normalized_entity_id = _require_payroll_admin(db, user, entity_id)
    _assert_entity_exists(db, normalized_entity_id)
    result = _load_salary_structure_with_components(db, entity_id=normalized_entity_id, record_id=record_id)
    if not result:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Salary structure not found for this entity.")
    return {
        "success": True,
        "data": _serialize_salary_structure(result["structure"], result["components"], result["statutory_rules"]),
    }


def save_salary_structure(
    db: Session,
    user: LocalAuthUser,
    *,
    payload: dict[str, Any],
    record_id: int | None = None,
    forced_save_mode: str | None = None,
    success_message: str | None = None,
) -> dict[str, Any]:
    normalized_payload = _normalize_salary_structure_payload(payload)
    entity_id = _parse_positive_int(normalized_payload.get("entity_id"))
    normalized_entity_id = _require_payroll_admin(db, user, entity_id)
    _assert_entity_exists(db, normalized_entity_id)

    save_mode = forced_save_mode or _normalize_save_mode(normalized_payload.get("save_mode"))
    setup_status = _validate_salary_structure_payload(normalized_payload, save_mode)

    if _has_duplicate_structure_code(
        db,
        entity_id=normalized_entity_id,
        structure_code=normalized_payload.get("structure_code"),
        record_id=record_id,
    ):
        _raise_validation({"structure_code": "Structure code already exists for this entity."})

    try:
        if normalized_payload.get("is_default") and normalized_payload.get("is_active") and normalized_payload.get("employee_category"):
            db.execute(
                text(
                    """
                    UPDATE payroll_salary_structures
                    SET is_default = FALSE, updated_by = :updated_by, updated_at = NOW()
                    WHERE entity_id = :entity_id
                      AND employee_category = :employee_category
                      AND is_default = TRUE
                      AND deleted_at IS NULL
                      AND (:record_id IS NULL OR id <> :record_id)
                    """
                ),
                {
                    "entity_id": normalized_entity_id,
                    "employee_category": normalized_payload["employee_category"],
                    "record_id": record_id,
                    "updated_by": user.id,
                },
            )

        params = {
            "entity_id": normalized_entity_id,
            **{field: normalized_payload.get(field) for field in SALARY_STRUCTURE_FIELDS},
            "setup_status": setup_status,
            "created_by": user.id,
            "updated_by": user.id,
        }
        if record_id:
            current = _get_one(
                db,
                "SELECT id, entity_id FROM payroll_salary_structures WHERE id = :record_id AND deleted_at IS NULL LIMIT 1",
                {"record_id": record_id},
            )
            if not current:
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Salary structure record not found.")
            if int(current.get("entity_id") or 0) != normalized_entity_id:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="entity_id does not match the selected salary structure record.",
                )
            params["record_id"] = record_id
            structure_row = _get_one(db, SALARY_STRUCTURE_UPDATE_SQL, params)
        else:
            structure_row = _get_one(db, SALARY_STRUCTURE_INSERT_SQL, params)

        if not structure_row:
            raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Unable to save salary structure.")

        components = _replace_salary_components(
            db,
            structure_id=int(structure_row["id"]),
            entity_id=normalized_entity_id,
            components=normalized_payload.get("components") or [],
        )
        statutory_rules = _upsert_salary_statutory_rules(
            db,
            structure_id=int(structure_row["id"]),
            entity_id=normalized_entity_id,
            rules=normalized_payload.get("statutory_rules") or {},
            user_id=user.id,
        )
        db.commit()
    except Exception as exc:
        if _is_unique_violation(exc):
            _raise_validation({"structure_code": "Structure code already exists for this entity."})
        raise

    serialized = _serialize_salary_structure(structure_row, components, statutory_rules)
    return {
        "success": True,
        "data": serialized,
        "message": success_message
        or (
            "Salary structure setup completed successfully."
            if serialized and serialized.get("setup_status") == "completed"
            else "Salary structure saved successfully."
        ),
    }


def _load_current_salary_structure_for_mutation(
    db: Session,
    user: LocalAuthUser,
    *,
    entity_id: int | None,
    record_id: int,
) -> tuple[int, dict[str, Any]]:
    normalized_entity_id = _require_payroll_admin(db, user, entity_id)
    _assert_entity_exists(db, normalized_entity_id)
    current = _load_salary_structure_with_components(db, entity_id=normalized_entity_id, record_id=record_id)
    if not current:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Salary structure not found for this entity.")
    return normalized_entity_id, current


def _save_salary_structure_components(
    db: Session,
    user: LocalAuthUser,
    *,
    entity_id: int,
    record_id: int,
    current: dict[str, Any],
    components: list[dict[str, Any]],
    message: str,
) -> dict[str, Any]:
    save_mode = "completed" if current["structure"].get("setup_status") == "completed" else "draft"
    return save_salary_structure(
        db,
        user,
        payload={
            **current["structure"],
            "entity_id": entity_id,
            "components": components,
            "statutory_rules": current.get("statutory_rules") or {},
        },
        record_id=record_id,
        forced_save_mode=save_mode,
        success_message=message,
    )


def add_salary_component(
    db: Session,
    user: LocalAuthUser,
    *,
    entity_id: int | None,
    record_id: int,
    payload: dict[str, Any],
) -> dict[str, Any]:
    normalized_entity_id, current = _load_current_salary_structure_for_mutation(
        db,
        user,
        entity_id=entity_id,
        record_id=record_id,
    )
    return _save_salary_structure_components(
        db,
        user,
        entity_id=normalized_entity_id,
        record_id=record_id,
        current=current,
        components=[*current["components"], payload or {}],
        message="Salary component added successfully.",
    )


def update_salary_component(
    db: Session,
    user: LocalAuthUser,
    *,
    entity_id: int | None,
    record_id: int,
    component_id: int,
    payload: dict[str, Any],
) -> dict[str, Any]:
    normalized_entity_id, current = _load_current_salary_structure_for_mutation(
        db,
        user,
        entity_id=entity_id,
        record_id=record_id,
    )
    if not any(int(component.get("id") or 0) == component_id for component in current["components"]):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Salary component not found for this structure.")
    components = [
        {**component, **(payload or {})} if int(component.get("id") or 0) == component_id else component
        for component in current["components"]
    ]
    return _save_salary_structure_components(
        db,
        user,
        entity_id=normalized_entity_id,
        record_id=record_id,
        current=current,
        components=components,
        message="Salary component updated successfully.",
    )


def delete_salary_component(
    db: Session,
    user: LocalAuthUser,
    *,
    entity_id: int | None,
    record_id: int,
    component_id: int,
) -> dict[str, Any]:
    normalized_entity_id, current = _load_current_salary_structure_for_mutation(
        db,
        user,
        entity_id=entity_id,
        record_id=record_id,
    )
    if not any(int(component.get("id") or 0) == component_id for component in current["components"]):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Salary component not found for this structure.")
    components = [component for component in current["components"] if int(component.get("id") or 0) != component_id]
    return _save_salary_structure_components(
        db,
        user,
        entity_id=normalized_entity_id,
        record_id=record_id,
        current=current,
        components=components,
        message="Salary component removed successfully.",
    )


def duplicate_salary_component(
    db: Session,
    user: LocalAuthUser,
    *,
    entity_id: int | None,
    record_id: int,
    component_id: int,
) -> dict[str, Any]:
    normalized_entity_id, current = _load_current_salary_structure_for_mutation(
        db,
        user,
        entity_id=entity_id,
        record_id=record_id,
    )
    source = next((component for component in current["components"] if int(component.get("id") or 0) == component_id), None)
    if not source:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Salary component not found for this structure.")
    existing_codes = {str(component.get("component_code") or "").upper() for component in current["components"]}
    base_code = re.sub(r"_COPY(_\d+)?$", "", str(source.get("component_code") or "COMPONENT"), flags=re.IGNORECASE)
    duplicate_code = f"{base_code}_COPY"
    index = 2
    while duplicate_code in existing_codes:
        duplicate_code = f"{base_code}_COPY_{index}"
        index += 1
    display_order = max([int(component.get("display_order") or 0) for component in current["components"]] or [0]) + 1
    duplicate = {
        **source,
        "component_name": f"Copy of {source.get('component_name') or 'Component'}",
        "component_code": duplicate_code,
        "display_order": display_order,
    }
    return _save_salary_structure_components(
        db,
        user,
        entity_id=normalized_entity_id,
        record_id=record_id,
        current=current,
        components=[*current["components"], duplicate],
        message="Salary component duplicated successfully.",
    )


def duplicate_salary_structure(
    db: Session,
    user: LocalAuthUser,
    *,
    entity_id: int | None,
    record_id: int,
) -> dict[str, Any]:
    normalized_entity_id, current = _load_current_salary_structure_for_mutation(
        db,
        user,
        entity_id=entity_id,
        record_id=record_id,
    )
    duplicate_code = _generate_duplicate_structure_code(
        db,
        entity_id=normalized_entity_id,
        base_code=current["structure"].get("structure_code"),
    )
    payload = {
        **current["structure"],
        "entity_id": normalized_entity_id,
        "structure_name": f"Copy of {current['structure'].get('structure_name') or 'Salary Structure'}",
        "structure_code": duplicate_code,
        "is_default": False,
        "components": current["components"],
        "statutory_rules": current.get("statutory_rules") or {},
    }
    return save_salary_structure(
        db,
        user,
        payload=payload,
        record_id=None,
        forced_save_mode="draft",
        success_message="Salary structure duplicated successfully.",
    )


def set_default_salary_structure(
    db: Session,
    user: LocalAuthUser,
    *,
    entity_id: int | None,
    record_id: int,
) -> dict[str, Any]:
    normalized_entity_id = _require_payroll_admin(db, user, entity_id)
    _assert_entity_exists(db, normalized_entity_id)
    current = _load_salary_structure_with_components(db, entity_id=normalized_entity_id, record_id=record_id)
    if not current:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Salary structure not found for this entity.")
    if not current["structure"].get("employee_category"):
        _raise_validation({"employee_category": "Employee Category is required before setting default."})

    db.execute(
        text(
            """
            UPDATE payroll_salary_structures
            SET is_default = FALSE, updated_by = :updated_by, updated_at = NOW()
            WHERE entity_id = :entity_id
              AND employee_category = :employee_category
              AND is_default = TRUE
              AND deleted_at IS NULL
              AND id <> :record_id
            """
        ),
        {
            "entity_id": normalized_entity_id,
            "employee_category": current["structure"]["employee_category"],
            "record_id": record_id,
            "updated_by": user.id,
        },
    )
    updated = _get_one(
        db,
        """
        UPDATE payroll_salary_structures
        SET is_default = TRUE, is_active = TRUE, updated_by = :updated_by, updated_at = NOW()
        WHERE id = :record_id AND entity_id = :entity_id AND deleted_at IS NULL
        RETURNING *
        """,
        {"record_id": record_id, "entity_id": normalized_entity_id, "updated_by": user.id},
    )
    if not updated:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Salary structure not found for this entity.")
    db.commit()

    return {
        "success": True,
        "data": _serialize_salary_structure(updated, current["components"], current["statutory_rules"]),
        "message": "Default salary structure updated successfully.",
    }


def update_salary_structure_status(
    db: Session,
    user: LocalAuthUser,
    *,
    entity_id: int | None,
    record_id: int,
    is_active: Any,
) -> dict[str, Any]:
    normalized_entity_id = _require_payroll_admin(db, user, entity_id)
    _assert_entity_exists(db, normalized_entity_id)
    current = _load_salary_structure_with_components(db, entity_id=normalized_entity_id, record_id=record_id)
    if not current:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Salary structure not found for this entity.")

    active = _normalize_bool(is_active, True)
    updated = _get_one(
        db,
        """
        UPDATE payroll_salary_structures
        SET is_active = :is_active,
            is_default = CASE WHEN :is_active = FALSE THEN FALSE ELSE is_default END,
            updated_by = :updated_by,
            updated_at = NOW()
        WHERE id = :record_id AND entity_id = :entity_id AND deleted_at IS NULL
        RETURNING *
        """,
        {
            "is_active": active,
            "record_id": record_id,
            "entity_id": normalized_entity_id,
            "updated_by": user.id,
        },
    )
    if not updated:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Salary structure not found for this entity.")
    db.commit()
    return {
        "success": True,
        "data": _serialize_salary_structure(updated, current["components"], current["statutory_rules"]),
        "message": "Salary structure activated successfully." if active else "Salary structure deactivated successfully.",
    }


def delete_salary_structure(
    db: Session,
    user: LocalAuthUser,
    *,
    entity_id: int | None,
    record_id: int,
) -> dict[str, Any]:
    normalized_entity_id = _require_payroll_admin(db, user, entity_id)
    _assert_entity_exists(db, normalized_entity_id)
    deleted = _get_one(
        db,
        """
        UPDATE payroll_salary_structures
        SET deleted_at = NOW(),
            is_active = FALSE,
            is_default = FALSE,
            updated_by = :updated_by,
            updated_at = NOW()
        WHERE id = :record_id AND entity_id = :entity_id AND deleted_at IS NULL
        RETURNING *
        """,
        {"record_id": record_id, "entity_id": normalized_entity_id, "updated_by": user.id},
    )
    if not deleted:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Salary structure not found for this entity.")
    components = _rows(
        db.execute(
            text(
                """
                SELECT *
                FROM payroll_salary_components
                WHERE salary_structure_id = :record_id AND entity_id = :entity_id
                ORDER BY display_order ASC, id ASC
                """
            ),
            {"record_id": record_id, "entity_id": normalized_entity_id},
        )
    )
    db.commit()
    return {
        "success": True,
        "data": _serialize_salary_structure(deleted, components),
        "message": "Salary structure deleted successfully.",
    }

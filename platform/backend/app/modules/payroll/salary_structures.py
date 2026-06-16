from __future__ import annotations

from datetime import date, datetime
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


def list_salary_structures(db: Session, user: LocalAuthUser, *, entity_id: int | None) -> dict[str, Any]:
    normalized_entity_id = _require_payroll_admin(db, user, entity_id)
    _assert_entity_exists(db, normalized_entity_id)
    rows = _rows(
        db.execute(
            text(
                """
                SELECT *
                FROM payroll_salary_structures
                WHERE entity_id = :entity_id AND deleted_at IS NULL
                ORDER BY is_default DESC, is_active DESC, updated_at DESC, id DESC
                """
            ),
            {"entity_id": normalized_entity_id},
        )
    )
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

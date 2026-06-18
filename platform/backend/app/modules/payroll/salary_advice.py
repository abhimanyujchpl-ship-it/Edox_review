from __future__ import annotations

import calendar
from datetime import date, datetime
import json
import re
from typing import Any

from fastapi import HTTPException, status
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.core.security import LocalAuthUser
from app.modules.payroll.access import require_payroll_access_context


SALARY_ADVICE_FORBIDDEN_MESSAGE = "You do not have permission to access this payroll resource."
YYYY_MM_RE = re.compile(r"^\d{4}-(0[1-9]|1[0-2])$")
PROCESSING_SETTING_CODE = "DEFAULT"
LOP_BASIS_VALUES = {"calendar_days", "working_days"}
MISSED_PUNCH_TREATMENT_VALUES = {"treat_as_lop", "hold", "present_until_approval"}
PAYMENT_STATUS_VALUES = {"pending", "processed", "failed", "hold"}
MONTHLY_PROCESSING_WRITE_FIELDS = (
    "entity_id",
    "payroll_month",
    "employee_id",
    "employee_code",
    "employee_name",
    "department_id",
    "department_name",
    "designation_id",
    "designation_name",
    "salary_structure_id",
    "salary_structure_name",
    "employee_category",
    "calendar_days",
    "working_days",
    "present_days",
    "half_day_count",
    "leave_days",
    "paid_leave_days",
    "unpaid_leave_days",
    "lop_days",
    "holiday_days",
    "week_off_days",
    "absent_days",
    "missed_punch_days",
    "not_recorded_days",
    "payable_days",
    "ot_hours",
    "fixed_monthly_salary",
    "gross_salary",
    "basic",
    "basic_da",
    "hra",
    "medical_allowance",
    "travel_allowance",
    "conveyance",
    "special_allowance",
    "bonus_incentive",
    "ot_amount",
    "gross_earnings",
    "worked_days",
    "basic_da_earned",
    "basic_da_for_pf",
    "per_day_salary",
    "gross_earned",
    "lop_deduction",
    "pf_employee",
    "pf_employer",
    "employee_pf",
    "employer_pf",
    "esi_employee",
    "esi_employer",
    "professional_tax",
    "tds",
    "food_other_deduction",
    "advance_deduction",
    "loan_recovery",
    "other_deduction",
    "total_deductions",
    "payable_after_deduction",
    "total_earnings",
    "net_payable",
    "payment_status",
    "processing_status",
    "lop_calculation_basis",
    "remarks",
    "payload",
)
MONTHLY_PROCESSING_NUMERIC_FIELDS = (
    "calendar_days",
    "working_days",
    "present_days",
    "half_day_count",
    "leave_days",
    "paid_leave_days",
    "unpaid_leave_days",
    "lop_days",
    "holiday_days",
    "week_off_days",
    "absent_days",
    "missed_punch_days",
    "not_recorded_days",
    "payable_days",
    "ot_hours",
    "fixed_monthly_salary",
    "gross_salary",
    "basic",
    "basic_da",
    "hra",
    "medical_allowance",
    "travel_allowance",
    "conveyance",
    "special_allowance",
    "bonus_incentive",
    "ot_amount",
    "gross_earnings",
    "worked_days",
    "basic_da_earned",
    "basic_da_for_pf",
    "per_day_salary",
    "gross_earned",
    "lop_deduction",
    "pf_employee",
    "pf_employer",
    "employee_pf",
    "employer_pf",
    "esi_employee",
    "esi_employer",
    "professional_tax",
    "tds",
    "food_other_deduction",
    "advance_deduction",
    "loan_recovery",
    "other_deduction",
    "total_deductions",
    "payable_after_deduction",
    "total_earnings",
    "net_payable",
)
MONTHLY_PROCESSING_EXPORT_COLUMNS = [
    "SL No",
    "Emp. Code",
    "Emp. Name",
    "Department",
    "Designation",
    "Salary Structure",
    "Payroll Month",
    "Gross Salary",
    "Basic + DA",
    "HRA",
    "Medical Allowance",
    "Travel Allowance",
    "Special Allowance",
    "Conveyance",
    "Calendar Days",
    "Payable Days",
    "Basic + DA Earned",
    "Basic + DA for PF",
    "Per Day Salary",
    "Gross Earned",
    "Employee PF",
    "Employer PF",
    "ESI",
    "PT",
    "TDS",
    "Food & Other Deduction",
    "Advance",
    "Total Deductions",
    "Payable After Deduction",
    "Total Earnings",
    "Bonus / Incentive",
    "OT Amount",
    "Other Deductions",
    "Net Payable",
    "Payment Status",
    "Remarks",
]


def _rows(result: Any) -> list[dict[str, Any]]:
    return [dict(row) for row in result.mappings().all()]


def _parse_positive_int(raw: Any) -> int | None:
    if raw is None:
        return None
    try:
        value = int(str(raw).strip())
    except (TypeError, ValueError):
        return None
    return value if value > 0 else None


def _nullable_string(raw: Any) -> str | None:
    if raw is None:
        return None
    value = str(raw).strip()
    return value or None


def _normalize_token(raw: Any) -> str:
    return re.sub(r"(^_+|_+$)", "", re.sub(r"[^a-z0-9]+", "_", str(raw or "").strip().lower()))


def _to_bool(raw: Any, fallback: bool = False) -> bool:
    if raw is None:
        return fallback
    if isinstance(raw, bool):
        return raw
    if isinstance(raw, (int, float)):
        return raw != 0
    token = str(raw).strip().lower()
    if token in {"true", "1", "yes", "y", "on"}:
        return True
    if token in {"false", "0", "no", "n", "off"}:
        return False
    return fallback


def _json_dict(raw: Any) -> dict[str, Any]:
    if isinstance(raw, dict):
        return raw
    if isinstance(raw, str):
        try:
            parsed = json.loads(raw)
        except Exception:
            return {}
        return parsed if isinstance(parsed, dict) else {}
    return {}


def _json_dumps(raw: Any) -> str:
    return json.dumps(raw, default=str)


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


def _number(raw: Any) -> float:
    if raw is None or raw == "":
        return 0.0
    try:
        value = float(str(raw).strip())
    except (TypeError, ValueError):
        return 0.0
    return value if value == value and value not in {float("inf"), float("-inf")} else 0.0


def _number_or_default(raw: Any, fallback: float = 0.0) -> float:
    if raw is None or raw == "":
        return fallback
    try:
        value = float(str(raw).strip())
    except (TypeError, ValueError):
        return fallback
    return value if value == value and value not in {float("inf"), float("-inf")} else fallback


def _round_money(raw: Any, precision: int = 2) -> float:
    return round(_number(raw), precision)


def _raise_month_validation(error: str) -> None:
    raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail={"message": error, "errors": {"payroll_month": error}})


def _validate_month(raw: Any) -> str:
    payroll_month = _nullable_string(raw)
    if not payroll_month:
        _raise_month_validation("Payroll month is required.")
    if not YYYY_MM_RE.match(payroll_month):
        _raise_month_validation("Payroll month must be in YYYY-MM format.")
    return payroll_month


def _assert_entity_exists(db: Session, entity_id: int) -> None:
    exists = _rows(db.execute(text("SELECT 1 FROM companies WHERE id = :entity_id LIMIT 1"), {"entity_id": entity_id}))
    if not exists:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Selected entity does not exist.")


def _validate_payment_status(raw: Any) -> str | None:
    payment_status = _nullable_string(raw)
    if payment_status and payment_status not in PAYMENT_STATUS_VALUES:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail={"message": "Select a valid payment status.", "errors": {"payment_status": "Invalid payment status."}},
        )
    return payment_status


def _require_salary_advice_admin(db: Session, user: LocalAuthUser, entity_id: int | None) -> int:
    normalized_entity_id, context = require_payroll_access_context(db, user, entity_id)
    if context.get("role_category") != "admin":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=SALARY_ADVICE_FORBIDDEN_MESSAGE)
    return normalized_entity_id


def _salary_register_payable_days(row: dict[str, Any], lop_basis: str | None) -> float:
    basis = "working_days" if lop_basis == "working_days" else "calendar_days"
    calendar_days = _number(row.get("calendar_days"))
    worked_days = max(0.0, _number(row.get("working_days")) - _number(row.get("lop_days")))
    week_off_days = _number(row.get("week_off_days"))
    payable_days = worked_days + week_off_days if basis == "calendar_days" else worked_days
    value = min(payable_days, calendar_days) if calendar_days > 0 else payable_days
    return _round_money(value)


def _processing_status_label(value: Any) -> str:
    token = str(value or "pending")
    if token == "hold":
        return "Hold (Manually Paused)"
    return " ".join(item.capitalize() for item in token.split("_") if item) or "Pending"


def _month_range(payroll_month: str) -> dict[str, Any]:
    year, month = [int(part) for part in payroll_month.split("-")]
    total_days = calendar.monthrange(year, month)[1]
    return {
        "year": year,
        "month": month,
        "start": f"{payroll_month}-01",
        "end": f"{payroll_month}-{total_days:02d}",
        "total_days": total_days,
    }


def _default_working_days(payroll_month: str) -> int:
    month = _month_range(payroll_month)
    return sum(
        1
        for day in range(1, int(month["total_days"]) + 1)
        if date(int(month["year"]), int(month["month"]), day).weekday() != 6
    )


def _parse_date_text(raw: Any) -> str | None:
    if raw is None or raw == "":
        return None
    if isinstance(raw, datetime):
        return raw.date().isoformat()
    if isinstance(raw, date):
        return raw.isoformat()
    text_value = str(raw).strip()
    if not text_value:
        return None
    try:
        return datetime.fromisoformat(text_value.replace("Z", "+00:00")).date().isoformat()
    except ValueError:
        return text_value[:10]


def _normalize_attendance_status(raw: Any) -> str:
    status_value = _normalize_token(raw)
    if status_value in {"checked_in", "checked_out", "late", "wfh"}:
        return "present"
    if status_value in {"halfday", "half_day_present"}:
        return "half_day"
    if status_value in {"unpaid_leave"}:
        return "lop"
    if status_value == "week_off":
        return "weekly_off"
    return status_value


def _parse_hours(raw: Any) -> float:
    if raw is None or raw == "":
        return 0.0
    text_value = str(raw).strip()
    if not text_value:
        return 0.0
    match = re.match(r"^(\d{1,3}):(\d{1,2})(?::\d{1,2})?$", text_value)
    if match:
        return float(match.group(1)) + float(match.group(2)) / 60
    return _number(text_value)


def _component_token(component: dict[str, Any]) -> str:
    return _normalize_token(f"{component.get('component_code') or ''} {component.get('component_name') or ''}")


def _component_amount(component: dict[str, Any], context: dict[str, float]) -> float:
    value = _number(component.get("calculation_value"))
    method = component.get("calculation_method")
    if method == "fixed_amount":
        return value
    if method == "percentage_of_fixed_monthly_salary":
        return context["fixed_monthly_salary"] * value / 100
    if method == "percentage_of_basic":
        return context["basic"] * value / 100
    if method == "percentage_of_ctc":
        return (context["annual_ctc"] / 12) * value / 100
    if method == "percentage_of_gross":
        return (context["gross_so_far"] or context["fixed_monthly_salary"]) * value / 100
    return 0.0


def _find_earning_component(components: list[dict[str, Any]], *needles: str) -> dict[str, Any] | None:
    for component in components:
        token = _component_token(component)
        token_parts = set(token.split("_"))
        if any(needle in token or needle in token_parts for needle in needles):
            return component
    return None


def _calculate_earnings_from_components(
    *,
    assignment: dict[str, Any],
    components: list[dict[str, Any]],
    ot_hours: float,
    working_days: float,
) -> dict[str, float]:
    fixed_monthly_salary = _number(assignment.get("fixed_monthly_salary"))
    annual_ctc = _number_or_default(assignment.get("annual_ctc"), fixed_monthly_salary * 12)
    earning_components = [component for component in components if component.get("component_type") == "earning"]
    context = {"fixed_monthly_salary": fixed_monthly_salary, "annual_ctc": annual_ctc, "basic": 0.0, "gross_so_far": 0.0}
    basic_component = _find_earning_component(earning_components, "basic")
    da_component = _find_earning_component(earning_components, "da", "dearness", "dearness_allowance")
    basic = _component_amount(basic_component, context) if basic_component else fixed_monthly_salary * 0.4
    context["basic"] = basic
    context["gross_so_far"] += basic
    da = _component_amount(da_component, context) if da_component else 0.0
    context["gross_so_far"] += da
    hra_component = _find_earning_component(earning_components, "hra")
    medical_component = _find_earning_component(earning_components, "medical")
    travel_component = _find_earning_component(earning_components, "travel", "travelling")
    conveyance_component = _find_earning_component(earning_components, "conveyance")
    special_component = _find_earning_component(earning_components, "special")
    bonus_component = _find_earning_component(earning_components, "bonus", "incentive")
    ot_component = _find_earning_component(earning_components, "overtime", "ot")
    hra = _component_amount(hra_component, context) if hra_component else basic * 0.4
    context["gross_so_far"] += hra
    medical_allowance = _component_amount(medical_component, context) if medical_component else 0.0
    context["gross_so_far"] += medical_allowance
    travel_allowance = _component_amount(travel_component, context) if travel_component else 0.0
    context["gross_so_far"] += travel_allowance
    conveyance = _component_amount(conveyance_component, context) if conveyance_component else 0.0
    context["gross_so_far"] += conveyance
    special_allowance = _component_amount(special_component, context) if special_component else 0.0
    context["gross_so_far"] += special_allowance
    bonus_incentive = _component_amount(bonus_component, context) if bonus_component else 0.0
    context["gross_so_far"] += bonus_incentive
    base_without_special = basic + da + hra + medical_allowance + travel_allowance + conveyance
    if base_without_special + special_allowance < fixed_monthly_salary:
        special_allowance += fixed_monthly_salary - base_without_special - special_allowance
    configured_ot_rate = _number((ot_component or {}).get("calculation_value"))
    fallback_ot_rate = fixed_monthly_salary / (working_days * 8) if working_days > 0 else 0.0
    ot_rate = configured_ot_rate if configured_ot_rate > 0 else fallback_ot_rate
    ot_amount = ot_hours * ot_rate if _to_bool(assignment.get("ot_applicable")) else 0.0
    return {
        "basic": _round_money(basic),
        "basic_da": _round_money(basic + da),
        "hra": _round_money(hra),
        "medical_allowance": _round_money(medical_allowance),
        "travel_allowance": _round_money(travel_allowance),
        "conveyance": _round_money(conveyance),
        "special_allowance": _round_money(special_allowance),
        "bonus_incentive": _round_money(bonus_incentive),
        "ot_amount": _round_money(ot_amount),
        "ot_rate": _round_money(ot_rate),
    }


def _calculate_statutory(assignment: dict[str, Any], gross_earned: float, fixed_monthly_salary: float) -> dict[str, float]:
    gross_for_esi = gross_earned or fixed_monthly_salary
    esi_allowed = _to_bool(assignment.get("esi_applicable")) and gross_for_esi <= 21000
    work_state = str(assignment.get("work_state") or "").strip().lower()
    annual_estimate = _number_or_default(assignment.get("annual_ctc"), fixed_monthly_salary * 12)
    tds = _round_money(annual_estimate * 0.0 if not _to_bool(assignment.get("tds_applicable")) else 0.0)
    return {
        "esi_employee": _round_money(gross_for_esi * 0.0075) if esi_allowed else 0.0,
        "esi_employer": _round_money(gross_for_esi * 0.0325) if esi_allowed else 0.0,
        "professional_tax": 200.0 if _to_bool(assignment.get("pt_applicable")) and work_state == "karnataka" and fixed_monthly_salary >= 25000 else 0.0,
        "tds": tds,
    }


def _recalculate_processing_row(row: dict[str, Any]) -> dict[str, Any]:
    payload = _json_dict(row.get("payload"))
    gross_salary = _round_money(_number_or_default(row.get("gross_salary"), _number(row.get("fixed_monthly_salary"))))
    calendar_days = _number(row.get("calendar_days"))
    working_days = _number(row.get("working_days"))
    lop_days = _number(row.get("lop_days"))
    lop_basis = "working_days" if row.get("lop_calculation_basis") == "working_days" else "calendar_days"
    salary_divisor = working_days if lop_basis == "working_days" else calendar_days
    salary_worked_days = _round_money(max(0.0, salary_divisor - lop_days))
    payable_days = _salary_register_payable_days(row, lop_basis)
    basic_da = _round_money(_number_or_default(row.get("basic_da"), _number(row.get("basic"))))
    per_day_salary = _round_money(gross_salary / salary_divisor) if salary_divisor > 0 else _round_money(row.get("per_day_salary"))
    basic_da_earned = _round_money(basic_da * salary_worked_days / salary_divisor) if salary_divisor > 0 else 0.0
    pf_employee_rate = _number_or_default(payload.get("pf_employee_rate"), 12.0) / 100
    pf_employer_rate = _number_or_default(payload.get("pf_employer_rate"), 12.0) / 100
    pf_wage_limit = _number_or_default(payload.get("pf_wage_limit"), 15000.0)
    pf_deduct_on = _normalize_token(payload.get("pf_deduct_on") or row.get("pf_deduct_on") or "wage_ceiling")
    explicit_pf_applicable = payload.get("pf_applicable", row.get("pf_applicable"))
    pf_applicable = (
        _number_or_default(row.get("pf_employee"), _number(row.get("employee_pf"))) > 0
        if explicit_pf_applicable is None
        else bool(explicit_pf_applicable)
    )
    wage_ceiling_base = _round_money(pf_wage_limit * salary_worked_days / salary_divisor) if salary_divisor > 0 else 0.0
    actual_salary_pf = pf_deduct_on in {"actual_salary", "actual_basic_da"}
    basic_da_for_pf = _round_money(basic_da_earned if actual_salary_pf else wage_ceiling_base) if pf_applicable else 0.0
    employee_pf = _round_money(basic_da_for_pf * pf_employee_rate) if pf_applicable else 0.0
    employer_pf = _round_money(basic_da_for_pf * pf_employer_rate) if pf_applicable else 0.0
    gross_earned = _round_money(per_day_salary * salary_worked_days)
    bonus_incentive = _round_money(row.get("bonus_incentive"))
    ot_amount = _round_money(row.get("ot_amount"))
    food_other_deduction = _round_money(row.get("food_other_deduction"))
    other_deduction = _round_money(row.get("other_deduction"))
    total_deductions = _round_money(
        employee_pf
        + _number(row.get("esi_employee"))
        + _number(row.get("professional_tax"))
        + _number(row.get("tds"))
        + food_other_deduction
        + _number(row.get("advance_deduction"))
        + _number(row.get("loan_recovery"))
    )
    payable_after_deduction = _round_money(gross_earned - total_deductions)
    net_payable = _round_money(payable_after_deduction + bonus_incentive + ot_amount - other_deduction)
    data = dict(row)
    data.update(
        {
            "gross_salary": gross_salary,
            "basic_da": basic_da,
            "worked_days": payable_days,
            "basic_da_earned": basic_da_earned,
            "basic_da_for_pf": basic_da_for_pf,
            "per_day_salary": per_day_salary,
            "gross_earned": gross_earned,
            "gross_earnings": _round_money(gross_earned + bonus_incentive + ot_amount),
            "pf_employee": employee_pf,
            "pf_employer": employer_pf,
            "employee_pf": employee_pf,
            "employer_pf": employer_pf,
            "food_other_deduction": food_other_deduction,
            "other_deduction": other_deduction,
            "total_deductions": total_deductions,
            "payable_after_deduction": payable_after_deduction,
            "total_earnings": gross_earned,
            "net_payable": net_payable,
        }
    )
    return data


def _serialize_processing_row(row: dict[str, Any] | None) -> dict[str, Any] | None:
    if not row:
        return None
    data = dict(row)
    data["payload"] = _json_dict(data.get("payload"))
    for field in MONTHLY_PROCESSING_NUMERIC_FIELDS:
        data[field] = _number(data.get(field))
    data["created_at"] = _iso_datetime(data.get("created_at"))
    data["updated_at"] = _iso_datetime(data.get("updated_at"))
    return _recalculate_processing_row(data)


def _processing_settings_from_row(row: dict[str, Any] | None) -> dict[str, Any]:
    payload = _json_dict((row or {}).get("payload"))
    basis = payload.get("lop_calculation_basis")
    treatment = payload.get("missed_punch_payroll_treatment")
    return {
        "id": _parse_positive_int((row or {}).get("id")),
        "lop_calculation_basis": basis if basis in LOP_BASIS_VALUES else "calendar_days",
        "missed_punch_payroll_treatment": treatment if treatment in MISSED_PUNCH_TREATMENT_VALUES else "treat_as_lop",
    }


def _load_processing_settings(db: Session, entity_id: int) -> dict[str, Any]:
    rows = _rows(
        db.execute(
            text(
                """
                SELECT id, payload
                FROM payroll_master_records
                WHERE entity_id = :entity_id
                  AND master_type = 'payroll_processing_settings'
                  AND lower(record_code) = lower(:record_code)
                  AND deleted_at IS NULL
                ORDER BY id DESC
                LIMIT 1
                """
            ),
            {"entity_id": entity_id, "record_code": PROCESSING_SETTING_CODE},
        )
    )
    return _processing_settings_from_row(rows[0] if rows else None)


def _save_processing_settings(
    db: Session,
    *,
    entity_id: int,
    lop_calculation_basis: str,
    missed_punch_treatment: str,
    user_id: int | None,
) -> dict[str, Any]:
    existing = _load_processing_settings(db, entity_id)
    basis = lop_calculation_basis if lop_calculation_basis in LOP_BASIS_VALUES else "calendar_days"
    treatment = (
        missed_punch_treatment
        if missed_punch_treatment in MISSED_PUNCH_TREATMENT_VALUES
        else existing.get("missed_punch_payroll_treatment") or "treat_as_lop"
    )
    payload = _json_dumps({"lop_calculation_basis": basis, "missed_punch_payroll_treatment": treatment})
    if existing.get("id"):
        rows = _rows(
            db.execute(
                text(
                    """
                    UPDATE payroll_master_records
                    SET display_name = 'Payroll Processing Settings',
                        payload = CAST(:payload AS jsonb),
                        setup_status = 'completed',
                        is_active = TRUE,
                        updated_by = :user_id,
                        updated_at = NOW()
                    WHERE id = :settings_id
                      AND entity_id = :entity_id
                    RETURNING id, payload
                    """
                ),
                {"payload": payload, "user_id": user_id, "settings_id": existing["id"], "entity_id": entity_id},
            )
        )
    else:
        rows = _rows(
            db.execute(
                text(
                    """
                    INSERT INTO payroll_master_records (
                      entity_id, master_type, record_code, display_name, payload, setup_status, is_active, created_by, updated_by
                    )
                    VALUES (
                      :entity_id, 'payroll_processing_settings', :record_code, 'Payroll Processing Settings',
                      CAST(:payload AS jsonb), 'completed', TRUE, :user_id, :user_id
                    )
                    RETURNING id, payload
                    """
                ),
                {
                    "entity_id": entity_id,
                    "record_code": PROCESSING_SETTING_CODE,
                    "payload": payload,
                    "user_id": user_id,
                },
            )
        )
    if not rows:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Payroll processing settings could not be saved.")
    return _processing_settings_from_row(rows[0])


def _serialize_line(row: dict[str, Any] | None) -> dict[str, Any] | None:
    if not row:
        return None
    data = dict(row)
    for field in (
        "pay_days",
        "lop_days",
        "earnings_placeholder",
        "deductions_placeholder",
        "reimbursements",
        "loan_advance_recovery_placeholder",
        "draft_net_payable_placeholder",
    ):
        data[field] = _number(data.get(field))
    data["payload"] = _json_dict(data.get("payload"))
    data["created_at"] = _iso_datetime(data.get("created_at"))
    data["updated_at"] = _iso_datetime(data.get("updated_at"))
    return data


def _serialize_batch(row: dict[str, Any] | None, lines: list[dict[str, Any]] | None = None) -> dict[str, Any] | None:
    if not row:
        return None
    data = dict(row)
    data["payload"] = _json_dict(data.get("payload"))
    data["lines"] = lines or []
    data["created_at"] = _iso_datetime(data.get("created_at"))
    data["updated_at"] = _iso_datetime(data.get("updated_at"))
    data["deleted_at"] = _iso_datetime(data.get("deleted_at"))
    return data


def _load_batch_with_lines(db: Session, entity_id: int, batch_id: int) -> dict[str, Any] | None:
    batch_rows = _rows(
        db.execute(
            text(
                """
                SELECT *
                FROM payroll_salary_advice_batches
                WHERE id = :batch_id
                  AND entity_id = :entity_id
                  AND deleted_at IS NULL
                LIMIT 1
                """
            ),
            {"batch_id": batch_id, "entity_id": entity_id},
        )
    )
    if not batch_rows:
        return None
    line_rows = _rows(
        db.execute(
            text(
                """
                SELECT *
                FROM payroll_salary_advice_lines
                WHERE batch_id = :batch_id
                  AND entity_id = :entity_id
                ORDER BY employee_name ASC, id ASC
                """
            ),
            {"batch_id": batch_id, "entity_id": entity_id},
        )
    )
    return _serialize_batch(batch_rows[0], [_serialize_line(row) for row in line_rows])


def _load_monthly_processing_rows(
    db: Session,
    *,
    entity_id: int,
    payroll_month: str,
    department: str | None = None,
    employee_category: str | None = None,
    payment_status: str | None = None,
) -> list[dict[str, Any]]:
    params: dict[str, Any] = {"entity_id": entity_id, "payroll_month": payroll_month}
    where = ["entity_id = :entity_id", "payroll_month = :payroll_month"]
    if department:
        params["department"] = f"%{department.lower()}%"
        where.append("lower(COALESCE(department_name, '')) LIKE :department")
    if employee_category:
        params["employee_category"] = employee_category.lower()
        where.append("lower(COALESCE(employee_category, '')) = :employee_category")
    if payment_status:
        params["payment_status"] = payment_status
        where.append("payment_status = :payment_status")
    rows = _rows(
        db.execute(
            text(
                f"""
                SELECT *
                FROM payroll_monthly_processing
                WHERE {" AND ".join(where)}
                ORDER BY employee_name ASC, employee_code ASC, id ASC
                """
            ),
            params,
        )
    )
    return [_serialize_processing_row(row) for row in rows]


def _load_monthly_processing_row(db: Session, *, entity_id: int, row_id: int) -> dict[str, Any] | None:
    rows = _rows(
        db.execute(
            text(
                """
                SELECT *
                FROM payroll_monthly_processing
                WHERE id = :row_id
                  AND entity_id = :entity_id
                LIMIT 1
                """
            ),
            {"row_id": row_id, "entity_id": entity_id},
        )
    )
    return _serialize_processing_row(rows[0]) if rows else None


def _load_monthly_processing_row_for_employee(
    db: Session,
    *,
    entity_id: int,
    employee_id: int,
    payroll_month: str,
) -> dict[str, Any] | None:
    rows = _rows(
        db.execute(
            text(
                """
                SELECT *
                FROM payroll_monthly_processing
                WHERE entity_id = :entity_id
                  AND employee_id = :employee_id
                  AND payroll_month = :payroll_month
                LIMIT 1
                """
            ),
            {"entity_id": entity_id, "employee_id": employee_id, "payroll_month": payroll_month},
        )
    )
    return _serialize_processing_row(rows[0]) if rows else None


def _load_employee_id_by_code(db: Session, *, entity_id: int, employee_code: str) -> int | None:
    rows = _rows(
        db.execute(
            text(
                """
                SELECT id
                FROM payroll_master_records
                WHERE entity_id = :entity_id
                  AND master_type = 'employee'
                  AND deleted_at IS NULL
                  AND (lower(record_code) = lower(:employee_code) OR lower(payload->>'employee_code') = lower(:employee_code))
                LIMIT 1
                """
            ),
            {"entity_id": entity_id, "employee_code": employee_code},
        )
    )
    return _parse_positive_int(rows[0].get("id")) if rows else None


def _load_active_assignment_for_employee(
    db: Session,
    *,
    entity_id: int,
    payroll_month: str,
    employee_id: int,
) -> dict[str, Any] | None:
    for assignment in _load_active_assignments(db, entity_id=entity_id, payroll_month=payroll_month):
        if _parse_positive_int(assignment.get("employee_id")) == employee_id:
            return assignment
    return None


def _insert_processing_audit(
    db: Session,
    *,
    entity_id: int,
    payroll_month: str | None,
    row_id: int | None,
    employee_id: int | None,
    action: str,
    previous_value: Any = None,
    new_value: Any = None,
    remarks: str | None = None,
    user_id: int | None = None,
) -> None:
    db.execute(
        text(
            """
            INSERT INTO payroll_processing_audit_logs (
              entity_id, payroll_month, monthly_processing_id, employee_id, action, previous_value, new_value, remarks, created_by
            )
            VALUES (
              :entity_id, :payroll_month, :row_id, :employee_id, :action,
              CAST(:previous_value AS jsonb), CAST(:new_value AS jsonb), :remarks, :user_id
            )
            """
        ),
        {
            "entity_id": entity_id,
            "payroll_month": payroll_month,
            "row_id": row_id,
            "employee_id": employee_id,
            "action": action,
            "previous_value": _json_dumps(previous_value or {}),
            "new_value": _json_dumps(new_value or {}),
            "remarks": remarks,
            "user_id": user_id,
        },
    )


def _load_active_assignments(db: Session, *, entity_id: int, payroll_month: str) -> list[dict[str, Any]]:
    rows = _rows(
        db.execute(
            text(
                """
                SELECT a.*,
                       s.employee_category AS structure_employee_category,
                       s.round_off_rule,
                       s.decimal_precision,
                       e.payload AS employee_payload
                FROM payroll_employee_salary_assignments a
                JOIN payroll_master_records e
                  ON e.id = a.employee_id
                 AND e.entity_id = a.entity_id
                 AND e.master_type = 'employee'
                 AND e.deleted_at IS NULL
                 AND e.is_active = TRUE
                LEFT JOIN payroll_salary_structures s
                  ON s.id = a.salary_structure_id
                 AND s.entity_id = a.entity_id
                 AND s.deleted_at IS NULL
                WHERE a.entity_id = :entity_id
                  AND a.status = 'active'
                  AND a.deleted_at IS NULL
                  AND a.payroll_start_month <= :payroll_month
                  AND a.effective_from <= :payroll_month
                  AND COALESCE(a.effective_to, '9999-12') >= :payroll_month
                ORDER BY a.employee_name ASC, a.id ASC
                """
            ),
            {"entity_id": entity_id, "payroll_month": payroll_month},
        )
    )
    for row in rows:
        row["employee_payload"] = _json_dict(row.get("employee_payload"))
    return rows


def _load_components_by_structure(db: Session, *, entity_id: int, structure_ids: list[int]) -> dict[int, list[dict[str, Any]]]:
    clean_ids = sorted({_parse_positive_int(value) for value in structure_ids if _parse_positive_int(value)})
    if not clean_ids:
        return {}
    params: dict[str, Any] = {"entity_id": entity_id}
    placeholders = []
    for index, structure_id in enumerate(clean_ids):
        key = f"structure_id_{index}"
        params[key] = structure_id
        placeholders.append(f":{key}")
    rows = _rows(
        db.execute(
            text(
                f"""
                SELECT *
                FROM payroll_salary_components
                WHERE entity_id = :entity_id
                  AND salary_structure_id IN ({", ".join(placeholders)})
                  AND is_active = TRUE
                ORDER BY salary_structure_id ASC, display_order ASC, id ASC
                """
            ),
            params,
        )
    )
    grouped: dict[int, list[dict[str, Any]]] = {}
    for row in rows:
        structure_id = _parse_positive_int(row.get("salary_structure_id"))
        if not structure_id:
            continue
        grouped.setdefault(structure_id, []).append(row)
    return grouped


def _load_recovery_summary(db: Session, *, entity_id: int, payroll_month: str) -> dict[int, dict[str, float]]:
    rows = _rows(
        db.execute(
            text(
                """
                SELECT *
                FROM payroll_employee_loans_advances
                WHERE entity_id = :entity_id
                  AND deleted_at IS NULL
                  AND lower(status) IN ('approved', 'disbursed', 'recovery_in_progress', 'pending_recovery')
                """
            ),
            {"entity_id": entity_id},
        )
    )
    result: dict[int, dict[str, float]] = {}
    for row in rows:
        employee_id = _parse_positive_int(row.get("employee_id"))
        if not employee_id:
            continue
        payload = _json_dict(row.get("payload"))
        start_month = _nullable_string(payload.get("repayment_start_month") or payload.get("recovery_start_month") or payload.get("start_month") or row.get("payroll_month"))
        end_month = _nullable_string(payload.get("end_month") or payload.get("repayment_end_month"))
        if start_month and start_month > payroll_month:
            continue
        if end_month and end_month < payroll_month:
            continue
        request_type = _normalize_token(payload.get("request_type") or payload.get("type") or row.get("operation_key"))
        amount = _number_or_default(payload.get("monthly_recovery_amount") or payload.get("emi_amount") or payload.get("monthly_emi") or row.get("amount"), 0.0)
        current = result.setdefault(employee_id, {"advance": 0.0, "loan": 0.0})
        if "loan" in request_type:
            current["loan"] += amount
        else:
            current["advance"] += amount
    return result


def _load_generation_attendance_rows(db: Session, *, entity_id: int, payroll_month: str) -> list[dict[str, Any]]:
    month = _month_range(payroll_month)
    rows = _rows(
        db.execute(
            text(
                """
                SELECT *
                FROM payroll_attendance_records
                WHERE entity_id = :entity_id
                  AND deleted_at IS NULL
                  AND (
                    payroll_month = :payroll_month
                    OR (attendance_date IS NOT NULL AND attendance_date BETWEEN CAST(:start_date AS date) AND CAST(:end_date AS date))
                  )
                """
            ),
            {"entity_id": entity_id, "payroll_month": payroll_month, "start_date": month["start"], "end_date": month["end"]},
        )
    )
    return rows


def _attendance_rows_by_employee(rows: list[dict[str, Any]], payroll_month: str) -> dict[int, list[dict[str, Any]]]:
    month = _month_range(payroll_month)
    grouped: dict[int, list[dict[str, Any]]] = {}
    for row in rows:
        employee_id = _parse_positive_int(row.get("employee_id"))
        if not employee_id:
            continue
        payload = _json_dict(row.get("payload"))
        date_text = _parse_date_text(row.get("attendance_date") or row.get("operation_date") or payload.get("attendance_date") or payload.get("date"))
        if date_text and (date_text < month["start"] or date_text > month["end"]):
            continue
        row = dict(row)
        row["payload"] = payload
        grouped.setdefault(employee_id, []).append(row)
    return grouped


def _attendance_summary(
    *,
    assignment: dict[str, Any],
    payroll_month: str,
    lop_basis: str,
    missed_punch_treatment: str,
    attendance_rows: list[dict[str, Any]],
) -> dict[str, Any]:
    month = _month_range(payroll_month)
    calendar_days = float(month["total_days"])
    working_days = float(_default_working_days(payroll_month))
    week_off_days = calendar_days - working_days
    if not attendance_rows:
        present_days = working_days
        half_day_count = leave_days = paid_leave_days = unpaid_leave_days = lop_days = absent_days = missed_punch_days = not_recorded_days = ot_hours = 0.0
    else:
        seen_dates: set[str] = set()
        present_days = half_day_count = leave_days = paid_leave_days = unpaid_leave_days = lop_days = absent_days = missed_punch_days = ot_hours = 0.0
        for row in attendance_rows:
            payload = _json_dict(row.get("payload"))
            date_text = _parse_date_text(row.get("attendance_date") or row.get("operation_date") or payload.get("attendance_date") or payload.get("date"))
            if date_text:
                seen_dates.add(date_text)
            status_value = _normalize_attendance_status(
                row.get("final_attendance_status")
                or row.get("attendance_status")
                or payload.get("final_attendance_status")
                or payload.get("attendance_status")
                or payload.get("status")
                or row.get("status")
            )
            ot_hours += max(_parse_hours(row.get("ot_hours")), _parse_hours(payload.get("ot_hours")), _parse_hours(payload.get("ot_minutes")) / 60)
            if status_value == "half_day":
                half_day_count += 1
                present_days += 0.5
                lop_days += 0.5
            elif status_value in {"leave", "paid_leave"}:
                leave_days += 1
                paid_leave_days += 1
            elif status_value in {"lop", "unpaid_leave"}:
                lop_days += max(1.0, _number(payload.get("lop_days")))
                unpaid_leave_days += 1
            elif status_value in {"absent"}:
                absent_days += 1
                lop_days += _number(payload.get("lop_days"))
            elif status_value == "missed_punch":
                missed_punch_days += 1
                if missed_punch_treatment == "treat_as_lop":
                    lop_days += 1
                elif missed_punch_treatment == "present_until_approval":
                    present_days += 1
            elif status_value in {"holiday", "weekly_off"}:
                continue
            else:
                present_days += 1
        not_recorded_days = max(0.0, working_days - len(seen_dates))
    salary_divisor = working_days if lop_basis == "working_days" else calendar_days
    fixed_monthly_salary = _number(assignment.get("fixed_monthly_salary"))
    per_day_salary = _round_money(fixed_monthly_salary / salary_divisor) if salary_divisor > 0 else 0.0
    payable_days = max(0.0, working_days - lop_days) + (week_off_days if lop_basis == "calendar_days" else 0.0)
    requires_attention = missed_punch_days > 0 and missed_punch_treatment == "hold"
    return {
        "calendar_days": calendar_days,
        "working_days": working_days,
        "present_days": _round_money(present_days),
        "half_day_count": _round_money(half_day_count),
        "leave_days": _round_money(leave_days),
        "paid_leave_days": _round_money(paid_leave_days),
        "unpaid_leave_days": _round_money(unpaid_leave_days),
        "lop_days": _round_money(lop_days),
        "holiday_days": 0.0,
        "week_off_days": _round_money(week_off_days),
        "absent_days": _round_money(absent_days),
        "missed_punch_days": _round_money(missed_punch_days),
        "not_recorded_days": _round_money(not_recorded_days),
        "payable_days": _round_money(min(payable_days, calendar_days)),
        "ot_hours": _round_money(ot_hours),
        "per_day_salary": per_day_salary,
        "lop_deduction": _round_money(per_day_salary * lop_days),
        "payment_status": "hold" if requires_attention else "pending",
        "processing_status": "attention_required" if requires_attention else "generated",
        "requires_attention": requires_attention,
    }


def _build_generated_processing_row(
    *,
    assignment: dict[str, Any],
    components: list[dict[str, Any]],
    recovery: dict[str, float],
    payroll_month: str,
    lop_basis: str,
    missed_punch_treatment: str,
    attendance_rows: list[dict[str, Any]],
) -> dict[str, Any]:
    fixed_monthly_salary = _number(assignment.get("fixed_monthly_salary"))
    summary = _attendance_summary(
        assignment=assignment,
        payroll_month=payroll_month,
        lop_basis=lop_basis,
        missed_punch_treatment=missed_punch_treatment,
        attendance_rows=attendance_rows,
    )
    earnings = _calculate_earnings_from_components(
        assignment=assignment,
        components=components,
        ot_hours=summary["ot_hours"],
        working_days=summary["working_days"],
    )
    divisor = summary["working_days"] if lop_basis == "working_days" else summary["calendar_days"]
    worked_days = _round_money(max(0.0, divisor - summary["lop_days"]))
    gross_earned = _round_money(summary["per_day_salary"] * worked_days) if divisor > 0 else 0.0
    statutory = _calculate_statutory(assignment, gross_earned, fixed_monthly_salary)
    employee_payload = _json_dict(assignment.get("employee_payload"))
    return _recalculate_processing_row(
        {
            "entity_id": assignment.get("entity_id"),
            "payroll_month": payroll_month,
            "employee_id": assignment.get("employee_id"),
            "employee_code": assignment.get("employee_code"),
            "employee_name": assignment.get("employee_name"),
            "department_id": assignment.get("department_id"),
            "department_name": assignment.get("department_name"),
            "designation_id": assignment.get("designation_id"),
            "designation_name": assignment.get("designation_name"),
            "salary_structure_id": assignment.get("salary_structure_id"),
            "salary_structure_name": assignment.get("salary_structure_name"),
            "employee_category": assignment.get("structure_employee_category") or employee_payload.get("employee_category"),
            "calendar_days": summary["calendar_days"],
            "working_days": summary["working_days"],
            "present_days": summary["present_days"],
            "half_day_count": summary["half_day_count"],
            "leave_days": summary["leave_days"],
            "paid_leave_days": summary["paid_leave_days"],
            "unpaid_leave_days": summary["unpaid_leave_days"],
            "lop_days": summary["lop_days"],
            "holiday_days": summary["holiday_days"],
            "week_off_days": summary["week_off_days"],
            "absent_days": summary["absent_days"],
            "missed_punch_days": summary["missed_punch_days"],
            "not_recorded_days": summary["not_recorded_days"],
            "payable_days": summary["payable_days"],
            "ot_hours": summary["ot_hours"],
            "fixed_monthly_salary": fixed_monthly_salary,
            "gross_salary": fixed_monthly_salary,
            **earnings,
            "gross_earnings": 0,
            "worked_days": worked_days,
            "gross_earned": gross_earned,
            "per_day_salary": summary["per_day_salary"],
            "lop_deduction": summary["lop_deduction"],
            **statutory,
            "advance_deduction": _round_money(recovery.get("advance")),
            "loan_recovery": _round_money(recovery.get("loan")),
            "food_other_deduction": 0,
            "other_deduction": 0,
            "total_deductions": 0,
            "net_payable": 0,
            "payment_status": summary["payment_status"],
            "processing_status": summary["processing_status"],
            "lop_calculation_basis": lop_basis,
            "remarks": "Missed punch attendance requires payroll review." if summary["requires_attention"] else None,
            "payload": {
                "calculation_method": "platform_native",
                "lop_basis": lop_basis,
                "missed_punch_payroll_treatment": missed_punch_treatment,
                "per_day_salary": summary["per_day_salary"],
                "ot_rate": earnings["ot_rate"],
                "pf_applicable": _to_bool(assignment.get("pf_applicable")),
                "pf_deduct_on": assignment.get("pf_deduct_on") or "wage_ceiling",
                "pf_wage_limit": 15000,
                "pf_employee_rate": 12,
                "pf_employer_rate": 12,
                "attendance_summary": summary,
                "recovery_summary": recovery,
            },
        }
    )


def _upsert_generated_processing_row(db: Session, row: dict[str, Any], user_id: int | None) -> dict[str, Any] | None:
    columns = [*MONTHLY_PROCESSING_WRITE_FIELDS, "created_by", "updated_by"]
    params = {
        field: (_json_dumps(row.get(field) or {}) if field == "payload" else row.get(field))
        for field in MONTHLY_PROCESSING_WRITE_FIELDS
    }
    params["created_by"] = user_id
    params["updated_by"] = user_id
    update_fields = [field for field in MONTHLY_PROCESSING_WRITE_FIELDS if field not in {"entity_id", "employee_id", "payroll_month"}]
    values_sql = [f"CAST(:{field} AS jsonb)" if field == "payload" else f":{field}" for field in columns]
    rows = _rows(
        db.execute(
            text(
                f"""
                INSERT INTO payroll_monthly_processing ({", ".join(columns)})
                VALUES ({", ".join(values_sql)})
                ON CONFLICT (entity_id, employee_id, payroll_month)
                DO UPDATE SET
                  {", ".join(f"{field} = EXCLUDED.{field}" for field in update_fields)},
                  updated_by = EXCLUDED.updated_by,
                  updated_at = NOW()
                WHERE payroll_monthly_processing.payment_status <> 'processed'
                RETURNING *
                """
            ),
            params,
        )
    )
    return _serialize_processing_row(rows[0]) if rows else None


def _generate_payroll(
    db: Session,
    *,
    entity_id: int,
    payroll_month: str,
    department: str | None,
    employee_category: str | None,
    lop_basis: str,
    missed_punch_treatment: str,
    user_id: int | None,
) -> dict[str, Any]:
    assignments = _load_active_assignments(db, entity_id=entity_id, payroll_month=payroll_month)
    filtered = []
    for assignment in assignments:
        if department and department.lower() not in str(assignment.get("department_name") or "").lower():
            continue
        category = str(assignment.get("structure_employee_category") or _json_dict(assignment.get("employee_payload")).get("employee_category") or "").lower()
        if employee_category and category != employee_category.lower():
            continue
        filtered.append(assignment)
    components_by_structure = _load_components_by_structure(
        db,
        entity_id=entity_id,
        structure_ids=[_parse_positive_int(row.get("salary_structure_id")) for row in filtered],
    )
    recovery_by_employee = _load_recovery_summary(db, entity_id=entity_id, payroll_month=payroll_month)
    attendance_by_employee = _attendance_rows_by_employee(
        _load_generation_attendance_rows(db, entity_id=entity_id, payroll_month=payroll_month),
        payroll_month,
    )
    generated: list[dict[str, Any]] = []
    skipped_processed = 0
    for assignment in filtered:
        employee_id = _parse_positive_int(assignment.get("employee_id"))
        structure_id = _parse_positive_int(assignment.get("salary_structure_id"))
        row = _build_generated_processing_row(
            assignment=assignment,
            components=components_by_structure.get(structure_id or 0, []),
            recovery=recovery_by_employee.get(employee_id or 0, {"advance": 0.0, "loan": 0.0}),
            payroll_month=payroll_month,
            lop_basis=lop_basis,
            missed_punch_treatment=missed_punch_treatment,
            attendance_rows=attendance_by_employee.get(employee_id or 0, []),
        )
        saved = _upsert_generated_processing_row(db, row, user_id)
        if saved:
            generated.append(saved)
            _insert_processing_audit(
                db,
                entity_id=entity_id,
                payroll_month=payroll_month,
                row_id=_parse_positive_int(saved.get("id")),
                employee_id=_parse_positive_int(saved.get("employee_id")),
                action="generate_payroll",
                new_value=saved,
                remarks="Payroll row generated or regenerated.",
                user_id=user_id,
            )
        else:
            skipped_processed += 1
    return {"generated": generated, "skipped_processed": skipped_processed, "total_assignments": len(filtered)}


def _export_processing_rows(rows: list[dict[str, Any]], lop_basis: str = "calendar_days") -> dict[str, Any]:
    export_rows = []
    for index, row in enumerate(rows, start=1):
        export_rows.append(
            {
                "SL No": index,
                "Emp. Code": row.get("employee_code") or "",
                "Emp. Name": row.get("employee_name") or "",
                "Department": row.get("department_name") or "",
                "Designation": row.get("designation_name") or "",
                "Salary Structure": row.get("salary_structure_name") or "",
                "Payroll Month": row.get("payroll_month") or "",
                "Gross Salary": row.get("gross_salary"),
                "Basic + DA": row.get("basic_da"),
                "HRA": row.get("hra"),
                "Medical Allowance": row.get("medical_allowance"),
                "Travel Allowance": row.get("travel_allowance"),
                "Special Allowance": row.get("special_allowance"),
                "Conveyance": row.get("conveyance"),
                "Calendar Days": row.get("calendar_days"),
                "Payable Days": _salary_register_payable_days(row, lop_basis or row.get("lop_calculation_basis")),
                "Basic + DA Earned": row.get("basic_da_earned"),
                "Basic + DA for PF": row.get("basic_da_for_pf"),
                "Per Day Salary": row.get("per_day_salary"),
                "Gross Earned": row.get("gross_earned"),
                "Employee PF": row.get("employee_pf") or row.get("pf_employee"),
                "Employer PF": row.get("employer_pf") or row.get("pf_employer"),
                "ESI": row.get("esi_employee"),
                "PT": row.get("professional_tax"),
                "TDS": row.get("tds"),
                "Food & Other Deduction": row.get("food_other_deduction"),
                "Advance": row.get("advance_deduction"),
                "Total Deductions": row.get("total_deductions"),
                "Payable After Deduction": row.get("payable_after_deduction"),
                "Total Earnings": row.get("total_earnings"),
                "Bonus / Incentive": row.get("bonus_incentive"),
                "OT Amount": row.get("ot_amount"),
                "Other Deductions": row.get("other_deduction"),
                "Net Payable": row.get("net_payable"),
                "Payment Status": _processing_status_label(row.get("payment_status")),
                "Remarks": row.get("remarks") or "",
            }
        )
    return {"columns": MONTHLY_PROCESSING_EXPORT_COLUMNS, "rows": export_rows}


def get_payroll_processing_settings(
    db: Session,
    user: LocalAuthUser,
    *,
    entity_id: int | None,
) -> dict[str, Any]:
    normalized_entity_id = _require_salary_advice_admin(db, user, entity_id)
    _assert_entity_exists(db, normalized_entity_id)
    return {"success": True, "data": _load_processing_settings(db, normalized_entity_id)}


def save_payroll_processing_settings(db: Session, user: LocalAuthUser, *, payload: dict[str, Any]) -> dict[str, Any]:
    entity_id = _require_salary_advice_admin(db, user, _parse_positive_int(payload.get("entity_id")))
    _assert_entity_exists(db, entity_id)
    basis = _normalize_token(payload.get("lop_calculation_basis") or "calendar_days")
    if basis not in LOP_BASIS_VALUES:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail={
                "message": "Select a valid LOP Calculation Basis.",
                "errors": {"lop_calculation_basis": "Select Calendar Days or Working Days."},
            },
        )
    existing_settings = _load_processing_settings(db, entity_id)
    treatment = _normalize_token(payload.get("missed_punch_payroll_treatment"))
    if treatment not in MISSED_PUNCH_TREATMENT_VALUES:
        treatment = existing_settings.get("missed_punch_payroll_treatment") or "treat_as_lop"
    saved = _save_processing_settings(
        db,
        entity_id=entity_id,
        lop_calculation_basis=basis,
        missed_punch_treatment=treatment,
        user_id=_parse_positive_int(getattr(user, "id", None)),
    )
    db.commit()
    return {"success": True, "data": saved, "message": "Payroll processing settings saved successfully."}


def generate_monthly_payroll(db: Session, user: LocalAuthUser, *, payload: dict[str, Any], regenerate: bool = False) -> dict[str, Any]:
    entity_id = _require_salary_advice_admin(db, user, _parse_positive_int(payload.get("entity_id")))
    _assert_entity_exists(db, entity_id)
    payroll_month = _validate_month(payload.get("payroll_month"))
    settings = _load_processing_settings(db, entity_id)
    basis = _normalize_token(payload.get("lop_calculation_basis"))
    if basis not in LOP_BASIS_VALUES:
        basis = settings.get("lop_calculation_basis") or "calendar_days"
    missed_punch_treatment = _normalize_token(payload.get("missed_punch_payroll_treatment"))
    if missed_punch_treatment not in MISSED_PUNCH_TREATMENT_VALUES:
        missed_punch_treatment = settings.get("missed_punch_payroll_treatment") or "treat_as_lop"
    user_id = _parse_positive_int(getattr(user, "id", None))
    _save_processing_settings(
        db,
        entity_id=entity_id,
        lop_calculation_basis=basis,
        missed_punch_treatment=missed_punch_treatment,
        user_id=user_id,
    )
    result = _generate_payroll(
        db,
        entity_id=entity_id,
        payroll_month=payroll_month,
        department=_nullable_string(payload.get("department")),
        employee_category=_nullable_string(payload.get("employee_category")),
        lop_basis=basis,
        missed_punch_treatment=missed_punch_treatment,
        user_id=user_id,
    )
    db.commit()
    action = "regenerated" if regenerate else "generated"
    message = (
        f"Payroll {action}. {result['skipped_processed']} processed row(s) were not overwritten."
        if result["skipped_processed"]
        else f"Payroll {action} successfully."
    )
    return {"success": True, "data": result, "message": message}


def list_monthly_processing_rows(
    db: Session,
    user: LocalAuthUser,
    *,
    entity_id: int | None,
    payroll_month: Any,
    department: Any = None,
    employee_category: Any = None,
    payment_status: Any = None,
) -> dict[str, Any]:
    normalized_entity_id = _require_salary_advice_admin(db, user, entity_id)
    _assert_entity_exists(db, normalized_entity_id)
    month = _validate_month(payroll_month)
    status_filter = _validate_payment_status(payment_status)
    settings = _load_processing_settings(db, normalized_entity_id)
    rows = _load_monthly_processing_rows(
        db,
        entity_id=normalized_entity_id,
        payroll_month=month,
        department=_nullable_string(department),
        employee_category=_nullable_string(employee_category),
        payment_status=status_filter,
    )
    return {"success": True, "data": rows, "settings": settings}


def get_monthly_processing_row(
    db: Session,
    user: LocalAuthUser,
    *,
    entity_id: int | None,
    row_id: int,
) -> dict[str, Any]:
    normalized_entity_id = _require_salary_advice_admin(db, user, entity_id)
    _assert_entity_exists(db, normalized_entity_id)
    row = _load_monthly_processing_row(db, entity_id=normalized_entity_id, row_id=row_id)
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Payroll row not found.")
    return {"success": True, "data": row}


def update_monthly_processing_row(
    db: Session,
    user: LocalAuthUser,
    *,
    entity_id: int | None,
    row_id: int,
    payload: dict[str, Any],
) -> dict[str, Any]:
    normalized_entity_id = _require_salary_advice_admin(db, user, entity_id)
    _assert_entity_exists(db, normalized_entity_id)
    current = _load_monthly_processing_row(db, entity_id=normalized_entity_id, row_id=row_id)
    if not current:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Payroll row not found.")
    if current.get("payment_status") == "processed":
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Processed payroll row cannot be edited.")

    next_row = _recalculate_processing_row(
        {
            **current,
            "bonus_incentive": _number_or_default(payload.get("bonus_incentive"), _number(current.get("bonus_incentive"))),
            "ot_amount": _number_or_default(payload.get("ot_amount"), _number(current.get("ot_amount"))),
            "food_other_deduction": _number_or_default(payload.get("food_other_deduction"), _number(current.get("food_other_deduction"))),
            "other_deduction": _number_or_default(payload.get("other_deduction"), _number(current.get("other_deduction"))),
            "remarks": _nullable_string(payload.get("remarks")),
        }
    )
    user_id = _parse_positive_int(getattr(user, "id", None))
    updated_rows = _rows(
        db.execute(
            text(
                """
                UPDATE payroll_monthly_processing
                SET bonus_incentive = :bonus_incentive,
                    ot_amount = :ot_amount,
                    gross_earnings = :gross_earnings,
                    food_other_deduction = :food_other_deduction,
                    other_deduction = :other_deduction,
                    gross_salary = :gross_salary,
                    basic_da = :basic_da,
                    worked_days = :worked_days,
                    basic_da_earned = :basic_da_earned,
                    basic_da_for_pf = :basic_da_for_pf,
                    per_day_salary = :per_day_salary,
                    gross_earned = :gross_earned,
                    employee_pf = :employee_pf,
                    employer_pf = :employer_pf,
                    pf_employee = :pf_employee,
                    pf_employer = :pf_employer,
                    total_deductions = :total_deductions,
                    payable_after_deduction = :payable_after_deduction,
                    total_earnings = :total_earnings,
                    net_payable = :net_payable,
                    remarks = :remarks,
                    processing_status = 'manual_adjusted',
                    updated_by = :user_id,
                    updated_at = NOW()
                WHERE id = :row_id
                  AND entity_id = :entity_id
                RETURNING *
                """
            ),
            {
                "bonus_incentive": next_row.get("bonus_incentive"),
                "ot_amount": next_row.get("ot_amount"),
                "gross_earnings": next_row.get("gross_earnings"),
                "food_other_deduction": next_row.get("food_other_deduction"),
                "other_deduction": next_row.get("other_deduction"),
                "gross_salary": next_row.get("gross_salary"),
                "basic_da": next_row.get("basic_da"),
                "worked_days": next_row.get("worked_days"),
                "basic_da_earned": next_row.get("basic_da_earned"),
                "basic_da_for_pf": next_row.get("basic_da_for_pf"),
                "per_day_salary": next_row.get("per_day_salary"),
                "gross_earned": next_row.get("gross_earned"),
                "employee_pf": next_row.get("employee_pf"),
                "employer_pf": next_row.get("employer_pf"),
                "pf_employee": next_row.get("pf_employee"),
                "pf_employer": next_row.get("pf_employer"),
                "total_deductions": next_row.get("total_deductions"),
                "payable_after_deduction": next_row.get("payable_after_deduction"),
                "total_earnings": next_row.get("total_earnings"),
                "net_payable": next_row.get("net_payable"),
                "remarks": next_row.get("remarks"),
                "user_id": user_id,
                "row_id": row_id,
                "entity_id": normalized_entity_id,
            },
        )
    )
    if not updated_rows:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Payroll row not found.")
    updated = _serialize_processing_row(updated_rows[0])
    _insert_processing_audit(
        db,
        entity_id=normalized_entity_id,
        payroll_month=updated.get("payroll_month"),
        row_id=_parse_positive_int(updated.get("id")),
        employee_id=_parse_positive_int(updated.get("employee_id")),
        action="edit_payroll_row",
        previous_value=current,
        new_value=updated,
        remarks=updated.get("remarks"),
        user_id=user_id,
    )
    db.commit()
    return {"success": True, "data": updated, "message": "Payroll row updated successfully."}


def update_monthly_processing_payment_status(
    db: Session,
    user: LocalAuthUser,
    *,
    entity_id: int | None,
    row_id: int,
    payment_status: Any,
    remarks: Any = None,
) -> dict[str, Any]:
    normalized_entity_id = _require_salary_advice_admin(db, user, entity_id)
    _assert_entity_exists(db, normalized_entity_id)
    normalized_status = _normalize_token(payment_status)
    if normalized_status not in PAYMENT_STATUS_VALUES:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail={"message": "Select a valid payment status.", "errors": {"payment_status": "Invalid payment status."}},
        )
    current = _load_monthly_processing_row(db, entity_id=normalized_entity_id, row_id=row_id)
    if not current:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Payroll row not found.")
    user_id = _parse_positive_int(getattr(user, "id", None))
    updated_rows = _rows(
        db.execute(
            text(
                """
                UPDATE payroll_monthly_processing
                SET payment_status = :payment_status,
                    updated_by = :user_id,
                    updated_at = NOW()
                WHERE id = :row_id
                  AND entity_id = :entity_id
                RETURNING *
                """
            ),
            {"payment_status": normalized_status, "user_id": user_id, "row_id": row_id, "entity_id": normalized_entity_id},
        )
    )
    if not updated_rows:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Payroll row not found.")
    updated = _serialize_processing_row(updated_rows[0])
    _insert_processing_audit(
        db,
        entity_id=normalized_entity_id,
        payroll_month=updated.get("payroll_month"),
        row_id=_parse_positive_int(updated.get("id")),
        employee_id=_parse_positive_int(updated.get("employee_id")),
        action="update_payment_status",
        previous_value={"payment_status": current.get("payment_status")},
        new_value={"payment_status": updated.get("payment_status")},
        remarks=_nullable_string(remarks),
        user_id=user_id,
    )
    db.commit()
    return {"success": True, "data": updated, "message": "Payment status updated successfully."}


def delete_monthly_processing_row(
    db: Session,
    user: LocalAuthUser,
    *,
    entity_id: int | None,
    row_id: int,
) -> dict[str, Any]:
    normalized_entity_id = _require_salary_advice_admin(db, user, entity_id)
    _assert_entity_exists(db, normalized_entity_id)
    current = _load_monthly_processing_row(db, entity_id=normalized_entity_id, row_id=row_id)
    if not current:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Payroll row not found.")
    if current.get("payment_status") != "pending":
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Payroll already processed and cannot be deleted.")
    user_id = _parse_positive_int(getattr(user, "id", None))
    db.execute(
        text(
            """
            DELETE FROM payroll_monthly_processing
            WHERE id = :row_id
              AND entity_id = :entity_id
            """
        ),
        {"row_id": row_id, "entity_id": normalized_entity_id},
    )
    _insert_processing_audit(
        db,
        entity_id=normalized_entity_id,
        payroll_month=current.get("payroll_month"),
        row_id=None,
        employee_id=_parse_positive_int(current.get("employee_id")),
        action="delete_payroll_row",
        previous_value=current,
        remarks="Pending payroll row deleted.",
        user_id=user_id,
    )
    db.commit()
    return {"success": True, "data": current, "message": "Payroll row deleted successfully."}


def export_monthly_processing_rows(
    db: Session,
    user: LocalAuthUser,
    *,
    entity_id: int | None,
    payroll_month: Any,
    department: Any = None,
    employee_category: Any = None,
    payment_status: Any = None,
) -> dict[str, Any]:
    normalized_entity_id = _require_salary_advice_admin(db, user, entity_id)
    _assert_entity_exists(db, normalized_entity_id)
    month = _validate_month(payroll_month)
    status_filter = _validate_payment_status(payment_status)
    settings = _load_processing_settings(db, normalized_entity_id)
    rows = _load_monthly_processing_rows(
        db,
        entity_id=normalized_entity_id,
        payroll_month=month,
        department=_nullable_string(department),
        employee_category=_nullable_string(employee_category),
        payment_status=status_filter,
    )
    return {"success": True, "data": _export_processing_rows(rows, settings.get("lop_calculation_basis") or "calendar_days")}


def _read_import_value(row: dict[str, Any], *labels: str) -> Any:
    normalized = {_normalize_token(key): value for key, value in row.items()}
    for label in labels:
        if label in row:
            return row.get(label)
        token = _normalize_token(label)
        if token in normalized:
            return normalized[token]
    return None


def _parse_import_amount(label: str, value: Any, errors: list[str]) -> float:
    token = str(value or "").strip()
    if not token:
        return 0.0
    try:
        parsed = float(token)
    except (TypeError, ValueError):
        errors.append(f"{label} must be a valid non-negative number.")
        return 0.0
    if parsed < 0 or parsed != parsed or parsed in {float("inf"), float("-inf")}:
        errors.append(f"{label} must be a valid non-negative number.")
        return 0.0
    return _round_money(parsed)


def _create_processing_row_for_import(
    db: Session,
    *,
    entity_id: int,
    payroll_month: str,
    assignment: dict[str, Any],
    settings: dict[str, Any],
    user_id: int | None,
) -> dict[str, Any] | None:
    employee_id = _parse_positive_int(assignment.get("employee_id"))
    structure_id = _parse_positive_int(assignment.get("salary_structure_id"))
    components = _load_components_by_structure(db, entity_id=entity_id, structure_ids=[structure_id or 0]).get(structure_id or 0, [])
    recovery = _load_recovery_summary(db, entity_id=entity_id, payroll_month=payroll_month).get(employee_id or 0, {"advance": 0.0, "loan": 0.0})
    attendance = _attendance_rows_by_employee(
        _load_generation_attendance_rows(db, entity_id=entity_id, payroll_month=payroll_month),
        payroll_month,
    ).get(employee_id or 0, [])
    base_row = _build_generated_processing_row(
        assignment=assignment,
        components=components,
        recovery=recovery,
        payroll_month=payroll_month,
        lop_basis=settings.get("lop_calculation_basis") or "calendar_days",
        missed_punch_treatment=settings.get("missed_punch_payroll_treatment") or "treat_as_lop",
        attendance_rows=attendance,
    )
    return _upsert_generated_processing_row(db, base_row, user_id)


def _update_processing_row_from_import(
    db: Session,
    *,
    entity_id: int,
    source_row: dict[str, Any],
    values: dict[str, float],
    user_id: int | None,
) -> dict[str, Any] | None:
    next_row = _recalculate_processing_row({**source_row, **values})
    updated_rows = _rows(
        db.execute(
            text(
                """
                UPDATE payroll_monthly_processing
                SET bonus_incentive = :bonus_incentive,
                    ot_amount = :ot_amount,
                    advance_deduction = :advance_deduction,
                    loan_recovery = :loan_recovery,
                    food_other_deduction = :food_other_deduction,
                    other_deduction = :other_deduction,
                    gross_earnings = :gross_earnings,
                    gross_salary = :gross_salary,
                    basic_da = :basic_da,
                    worked_days = :worked_days,
                    basic_da_earned = :basic_da_earned,
                    basic_da_for_pf = :basic_da_for_pf,
                    per_day_salary = :per_day_salary,
                    gross_earned = :gross_earned,
                    employee_pf = :employee_pf,
                    employer_pf = :employer_pf,
                    pf_employee = :pf_employee,
                    pf_employer = :pf_employer,
                    total_deductions = :total_deductions,
                    payable_after_deduction = :payable_after_deduction,
                    total_earnings = :total_earnings,
                    net_payable = :net_payable,
                    processing_status = 'import_adjusted',
                    updated_by = :user_id,
                    updated_at = NOW()
                WHERE id = :row_id
                  AND entity_id = :entity_id
                  AND payment_status <> 'processed'
                RETURNING *
                """
            ),
            {
                "bonus_incentive": next_row.get("bonus_incentive"),
                "ot_amount": next_row.get("ot_amount"),
                "advance_deduction": next_row.get("advance_deduction"),
                "loan_recovery": next_row.get("loan_recovery"),
                "food_other_deduction": next_row.get("food_other_deduction"),
                "other_deduction": next_row.get("other_deduction"),
                "gross_earnings": next_row.get("gross_earnings"),
                "gross_salary": next_row.get("gross_salary"),
                "basic_da": next_row.get("basic_da"),
                "worked_days": next_row.get("worked_days"),
                "basic_da_earned": next_row.get("basic_da_earned"),
                "basic_da_for_pf": next_row.get("basic_da_for_pf"),
                "per_day_salary": next_row.get("per_day_salary"),
                "gross_earned": next_row.get("gross_earned"),
                "employee_pf": next_row.get("employee_pf"),
                "employer_pf": next_row.get("employer_pf"),
                "pf_employee": next_row.get("pf_employee"),
                "pf_employer": next_row.get("pf_employer"),
                "total_deductions": next_row.get("total_deductions"),
                "payable_after_deduction": next_row.get("payable_after_deduction"),
                "total_earnings": next_row.get("total_earnings"),
                "net_payable": next_row.get("net_payable"),
                "user_id": user_id,
                "row_id": _parse_positive_int(source_row.get("id")),
                "entity_id": entity_id,
            },
        )
    )
    return _serialize_processing_row(updated_rows[0]) if updated_rows else None


def import_monthly_processing_rows(db: Session, user: LocalAuthUser, *, payload: dict[str, Any]) -> dict[str, Any]:
    entity_id = _require_salary_advice_admin(db, user, _parse_positive_int(payload.get("entity_id")))
    _assert_entity_exists(db, entity_id)
    input_rows = payload.get("rows") if isinstance(payload.get("rows"), list) else []
    commit = _to_bool(payload.get("commit"))
    row_errors: list[dict[str, Any]] = []
    valid_rows: list[dict[str, Any]] = []

    for index, raw_row in enumerate(input_rows):
        row = raw_row if isinstance(raw_row, dict) else {}
        row_number = index + 2
        employee_code = _nullable_string(_read_import_value(row, "Employee Code"))
        payroll_month = _nullable_string(_read_import_value(row, "Payroll Month"))
        errors: list[str] = []
        if not employee_code:
            errors.append("Employee Code is required.")
        try:
            valid_month = _validate_month(payroll_month)
        except HTTPException as exc:
            detail = exc.detail if isinstance(exc.detail, dict) else {}
            message = detail.get("message") if isinstance(detail, dict) else None
            errors.append(str(message or "Payroll month must be in YYYY-MM format."))
            valid_month = payroll_month or ""

        combined_bonus = _read_import_value(row, "Bonus / Incentive", "Bonus Incentive")
        if combined_bonus is not None and str(combined_bonus).strip():
            bonus_incentive = _parse_import_amount("Bonus / Incentive", combined_bonus, errors)
        else:
            bonus_incentive = _parse_import_amount("Bonus", _read_import_value(row, "Bonus"), errors) + _parse_import_amount(
                "Incentive", _read_import_value(row, "Incentive"), errors
            )
        values = {
            "bonus_incentive": _round_money(bonus_incentive),
            "ot_amount": _parse_import_amount("OT Amount", _read_import_value(row, "OT Amount"), errors),
            "food_other_deduction": _parse_import_amount(
                "Food & Other Deduction",
                _read_import_value(row, "Food & Other Deduction", "Food Other Deduction", "Food Deduction"),
                errors,
            ),
            "advance_deduction": _parse_import_amount("Advance", _read_import_value(row, "Advance"), errors),
            "loan_recovery": _parse_import_amount("Loan Recovery", _read_import_value(row, "Loan Recovery"), errors),
            "other_deduction": _parse_import_amount(
                "Other Deductions",
                _read_import_value(row, "Other Deductions", "Other Deduction"),
                errors,
            ),
        }

        processing_row = None
        assignment = None
        if not errors and employee_code:
            employee_id = _load_employee_id_by_code(db, entity_id=entity_id, employee_code=employee_code)
            if not employee_id:
                errors.append("Employee Code does not exist.")
            else:
                processing_row = _load_monthly_processing_row_for_employee(
                    db,
                    entity_id=entity_id,
                    employee_id=employee_id,
                    payroll_month=valid_month,
                )
                if processing_row and processing_row.get("payment_status") == "processed":
                    errors.append("Processed payroll row cannot be imported.")
                if not processing_row:
                    assignment = _load_active_assignment_for_employee(
                        db,
                        entity_id=entity_id,
                        payroll_month=valid_month,
                        employee_id=employee_id,
                    )
                    if not assignment:
                        errors.append("Active salary assignment does not exist for employee and month.")

        if errors:
            row_errors.append({"row_number": row_number, "employee_code": employee_code or "", "errors": errors})
        else:
            valid_rows.append(
                {
                    "row_number": row_number,
                    "payroll_month": valid_month,
                    "row": processing_row,
                    "assignment": assignment,
                    "values": values,
                }
            )

    imported: list[dict[str, Any]] = []
    if commit and valid_rows:
        user_id = _parse_positive_int(getattr(user, "id", None))
        settings = _load_processing_settings(db, entity_id)
        for item in valid_rows:
            source_row = item["row"]
            if not source_row and item["assignment"]:
                source_row = _create_processing_row_for_import(
                    db,
                    entity_id=entity_id,
                    payroll_month=item["payroll_month"],
                    assignment=item["assignment"],
                    settings=settings,
                    user_id=user_id,
                )
            if not source_row:
                continue
            updated = _update_processing_row_from_import(
                db,
                entity_id=entity_id,
                source_row=source_row,
                values=item["values"],
                user_id=user_id,
            )
            if not updated:
                continue
            imported.append(updated)
            _insert_processing_audit(
                db,
                entity_id=entity_id,
                payroll_month=updated.get("payroll_month"),
                row_id=_parse_positive_int(updated.get("id")),
                employee_id=_parse_positive_int(updated.get("employee_id")),
                action="import_adjustment",
                previous_value=source_row,
                new_value=updated,
                user_id=user_id,
            )
        db.commit()

    return {
        "success": True,
        "data": {
            "total_rows": len(input_rows),
            "valid_rows": len(valid_rows),
            "error_rows": len(row_errors),
            "row_errors": row_errors,
            "imported": imported,
        },
        "message": "Payroll import completed." if commit else "Payroll import preview completed.",
    }


def list_salary_advice_batches(
    db: Session,
    user: LocalAuthUser,
    *,
    entity_id: int | None,
    month: str | None = None,
) -> dict[str, Any]:
    normalized_entity_id = _require_salary_advice_admin(db, user, entity_id)
    _assert_entity_exists(db, normalized_entity_id)
    params: dict[str, Any] = {"entity_id": normalized_entity_id}
    where = ["entity_id = :entity_id", "deleted_at IS NULL"]
    if month:
        params["month"] = str(month)
        where.append("payroll_month = :month")
    batch_rows = _rows(
        db.execute(
            text(
                f"""
                SELECT *
                FROM payroll_salary_advice_batches
                WHERE {" AND ".join(where)}
                ORDER BY updated_at DESC, id DESC
                """
            ),
            params,
        )
    )
    batches = [_serialize_batch(row) for row in batch_rows]
    active_batch = _load_batch_with_lines(db, normalized_entity_id, int(batch_rows[0]["id"])) if batch_rows else None
    return {"success": True, "data": {"batches": batches, "active_batch": active_batch}}


def generate_draft_salary_advice(db: Session, user: LocalAuthUser, *, payload: dict[str, Any]) -> dict[str, Any]:
    entity_id = _require_salary_advice_admin(db, user, _parse_positive_int(payload.get("entity_id")))
    _assert_entity_exists(db, entity_id)
    payroll_month = _validate_month(payload.get("payroll_month"))
    department = _nullable_string(payload.get("department"))
    employee_group = _nullable_string(payload.get("employee_group"))
    params: dict[str, Any] = {"entity_id": entity_id}
    where = ["entity_id = :entity_id", "master_type = 'employee'", "deleted_at IS NULL", "is_active = TRUE"]
    if department:
        params["department"] = department
        where.append("payload->>'department' = :department")
    employee_rows = _rows(
        db.execute(
            text(
                f"""
                SELECT id, record_code, display_name, payload
                FROM payroll_master_records
                WHERE {" AND ".join(where)}
                ORDER BY display_name ASC, id ASC
                """
            ),
            params,
        )
    )

    user_id = _parse_positive_int(getattr(user, "id", None))
    batch_rows = _rows(
        db.execute(
            text(
                """
                INSERT INTO payroll_salary_advice_batches (
                  entity_id, payroll_month, department, employee_group, status, payload, created_by, updated_by
                )
                VALUES (
                  :entity_id, :payroll_month, :department, :employee_group, 'draft', CAST(:payload AS jsonb), :user_id, :user_id
                )
                RETURNING *
                """
            ),
            {
                "entity_id": entity_id,
                "payroll_month": payroll_month,
                "department": department,
                "employee_group": employee_group,
                "payload": _json_dumps(
                    {
                        "note": "Draft salary advice only. Final payout, payslip, and statutory filing are not triggered.",
                        "generated_from": ["employee_master", "salary_structure", "attendance_summary", "approved_inputs"],
                    }
                ),
                "user_id": user_id,
            },
        )
    )
    batch_id = _parse_positive_int(batch_rows[0].get("id") if batch_rows else None)
    if not batch_id:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Salary advice batch could not be created.")

    for employee in employee_rows:
        employee_payload = _json_dict(employee.get("payload"))
        db.execute(
            text(
                """
                INSERT INTO payroll_salary_advice_lines (
                  batch_id, entity_id, employee_id, employee_code, employee_name, department, designation,
                  pay_days, lop_days, earnings_placeholder, deductions_placeholder, reimbursements,
                  loan_advance_recovery_placeholder, draft_net_payable_placeholder, status, payload
                )
                VALUES (
                  :batch_id, :entity_id, :employee_id, :employee_code, :employee_name, :department, :designation,
                  :pay_days, :lop_days, 0, 0, 0, 0, 0, 'draft_advice', CAST(:payload AS jsonb)
                )
                """
            ),
            {
                "batch_id": batch_id,
                "entity_id": entity_id,
                "employee_id": _parse_positive_int(employee.get("id")),
                "employee_code": _nullable_string(employee.get("record_code")),
                "employee_name": _nullable_string(employee.get("display_name") or employee_payload.get("display_name") or employee_payload.get("employee_name")),
                "department": _nullable_string(employee_payload.get("department")),
                "designation": _nullable_string(employee_payload.get("designation")),
                "pay_days": _number(employee_payload.get("pay_days")),
                "lop_days": _number(employee_payload.get("lop_days")),
                "payload": _json_dumps(
                    {
                        "source_employee_payload": employee_payload,
                        "draft_note": "Values are editable placeholders. Salary calculation is intentionally not finalized in Phase 2.",
                    }
                ),
            },
        )

    db.commit()
    return {"success": True, "data": _load_batch_with_lines(db, entity_id, batch_id), "message": "Draft salary advice generated successfully."}


def save_draft_salary_advice(
    db: Session,
    user: LocalAuthUser,
    *,
    entity_id: int | None,
    batch_id: int,
    lines: Any,
) -> dict[str, Any]:
    normalized_entity_id = _require_salary_advice_admin(db, user, entity_id)
    batch = _load_batch_with_lines(db, normalized_entity_id, batch_id)
    if not batch:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Salary advice batch not found.")

    user_id = _parse_positive_int(getattr(user, "id", None))
    db.execute(
        text(
            """
            UPDATE payroll_salary_advice_batches
            SET status = 'draft',
                payload = COALESCE(payload, '{}'::jsonb) || CAST(:payload AS jsonb),
                updated_by = :user_id,
                updated_at = NOW()
            WHERE id = :batch_id
              AND entity_id = :entity_id
              AND deleted_at IS NULL
            """
        ),
        {"payload": _json_dumps({"last_action": "save_draft"}), "user_id": user_id, "batch_id": batch_id, "entity_id": normalized_entity_id},
    )

    for line in lines if isinstance(lines, list) else []:
        line_id = _parse_positive_int((line or {}).get("id"))
        if not line_id:
            continue
        db.execute(
            text(
                """
                UPDATE payroll_salary_advice_lines
                SET pay_days = :pay_days,
                    lop_days = :lop_days,
                    earnings_placeholder = :earnings_placeholder,
                    deductions_placeholder = :deductions_placeholder,
                    reimbursements = :reimbursements,
                    loan_advance_recovery_placeholder = :loan_advance_recovery_placeholder,
                    draft_net_payable_placeholder = :draft_net_payable_placeholder,
                    status = 'draft_advice',
                    payload = COALESCE(payload, '{}'::jsonb) || CAST(:payload AS jsonb),
                    updated_at = NOW()
                WHERE id = :line_id
                  AND batch_id = :batch_id
                  AND entity_id = :entity_id
                """
            ),
            {
                "pay_days": _number(line.get("pay_days")),
                "lop_days": _number(line.get("lop_days")),
                "earnings_placeholder": _number(line.get("earnings_placeholder")),
                "deductions_placeholder": _number(line.get("deductions_placeholder")),
                "reimbursements": _number(line.get("reimbursements")),
                "loan_advance_recovery_placeholder": _number(line.get("loan_advance_recovery_placeholder")),
                "draft_net_payable_placeholder": _number(line.get("draft_net_payable_placeholder")),
                "payload": _json_dumps({"manual_adjustment_remarks": line.get("manual_adjustment_remarks") or None}),
                "line_id": line_id,
                "batch_id": batch_id,
                "entity_id": normalized_entity_id,
            },
        )

    db.commit()
    return {"success": True, "data": _load_batch_with_lines(db, normalized_entity_id, batch_id), "message": "Draft salary advice saved successfully."}


def lock_draft_salary_advice(
    db: Session,
    user: LocalAuthUser,
    *,
    entity_id: int | None,
    batch_id: int,
) -> dict[str, Any]:
    normalized_entity_id = _require_salary_advice_admin(db, user, entity_id)
    user_id = _parse_positive_int(getattr(user, "id", None))
    updated_rows = _rows(
        db.execute(
            text(
                """
                UPDATE payroll_salary_advice_batches
                SET status = 'locked_for_review',
                    payload = COALESCE(payload, '{}'::jsonb) || CAST(:payload AS jsonb),
                    updated_by = :user_id,
                    updated_at = NOW()
                WHERE id = :batch_id
                  AND entity_id = :entity_id
                  AND deleted_at IS NULL
                RETURNING *
                """
            ),
            {
                "payload": _json_dumps(
                    {
                        "last_action": "lock_draft_for_review",
                        "note": "Draft locked for review only. Final payout is still not triggered.",
                    }
                ),
                "user_id": user_id,
                "batch_id": batch_id,
                "entity_id": normalized_entity_id,
            },
        )
    )
    if not updated_rows:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Salary advice batch not found.")
    db.execute(
        text(
            """
            UPDATE payroll_salary_advice_lines
            SET status = 'locked_for_review',
                updated_at = NOW()
            WHERE batch_id = :batch_id
              AND entity_id = :entity_id
            """
        ),
        {"batch_id": batch_id, "entity_id": normalized_entity_id},
    )
    db.commit()
    return {"success": True, "data": _load_batch_with_lines(db, normalized_entity_id, batch_id), "message": "Draft salary advice locked for review successfully."}

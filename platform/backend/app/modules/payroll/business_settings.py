from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
import math
import re
from typing import Any
from urllib.parse import urlparse

from fastapi import HTTPException, status
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.core.security import LocalAuthUser
from app.modules.payroll.access import require_payroll_access_context


COMPANY_FIELDS = [
    "company_name",
    "payroll_display_name",
    "legal_name",
    "company_code",
    "company_type",
    "date_of_incorporation",
    "payroll_start_month",
    "address_line_1",
    "address_line_2",
    "city",
    "state",
    "country",
    "pin_code",
    "contact_person",
    "contact_email",
    "contact_mobile",
    "alternate_email",
    "website",
    "pan",
    "tan",
    "gstin",
    "cin_or_llpin",
    "pf_establishment_code",
    "esic_employer_code",
    "professional_tax_registration_number",
    "labour_welfare_fund_registration_number",
    "logo_url",
    "payslip_footer_text",
    "authorized_signatory_name",
    "authorized_signatory_designation",
    "is_active",
]

PAYOUT_FIELDS = [
    "configuration_name",
    "payroll_frequency",
    "effective_from_month",
    "effective_to_month",
    "is_default",
    "is_active",
    "payroll_cycle_type",
    "cycle_start_day",
    "cycle_end_day",
    "payout_month",
    "payout_date_type",
    "fixed_payout_day",
    "missing_day_handling",
    "weekend_holiday_adjustment",
    "holiday_calendar_source",
    "attendance_cutoff_type",
    "attendance_cutoff_day",
    "leave_approval_cutoff_type",
    "leave_approval_cutoff_day",
    "reimbursement_cutoff_type",
    "reimbursement_cutoff_day",
    "variable_pay_cutoff_type",
    "variable_pay_cutoff_day",
    "payroll_approval_deadline_type",
    "payroll_approval_deadline_day",
    "auto_release_payslip",
    "payslip_release_timing",
    "release_days_after_payout",
    "send_payslip_email_notification",
    "send_employee_app_notification",
    "allow_salary_hold",
    "allow_payroll_reopen_after_lock",
    "auto_lock_payroll_after_payout",
    "lock_after_days",
    "require_approval_before_payout",
    "approval_levels",
    "enable_payroll_reminders",
    "reminder_days_before_payout",
    "reminder_recipients",
    "reminder_message",
]

COMPANY_TYPES = {"Private Limited", "Public Limited", "LLP", "Partnership", "Proprietorship", "Trust", "Society", "Other"}
PAYOUT_OPTIONS = {
    "payroll_frequency": {"monthly", "weekly", "bi_weekly", "semi_monthly"},
    "payroll_cycle_type": {"calendar_month", "custom_cycle"},
    "payout_month": {"same_month", "next_month"},
    "payout_date_type": {"fixed_day", "last_calendar_day", "last_working_day", "custom_date_per_month"},
    "missing_day_handling": {"use_last_available_day", "move_to_next_month"},
    "weekend_holiday_adjustment": {"none", "previous_working_day", "next_working_day"},
    "holiday_calendar_source": {"entity_holiday_calendar", "default_india_calendar", "not_configured"},
    "cutoff_type": {"fixed_day_of_payroll_month", "days_before_payout_date"},
    "payroll_approval_deadline_type": {"fixed_day_of_payout_month", "days_before_payout_date"},
    "payslip_release_timing": {"on_payout_date", "after_payment_recorded", "fixed_days_after_payout", "manual_release_only"},
    "reminder_recipients": {"payroll_admin", "hr_manager", "finance_approver", "entity_admin"},
}

COMPANY_REQUIRED_FOR_COMPLETED = [
    "payroll_display_name",
    "legal_name",
    "payroll_start_month",
    "address_line_1",
    "city",
    "state",
    "country",
    "pin_code",
    "contact_person",
    "contact_email",
    "contact_mobile",
]

PAYOUT_REQUIRED_FOR_COMPLETED = [
    "configuration_name",
    "payroll_frequency",
    "effective_from_month",
    "payroll_cycle_type",
    "payout_month",
    "payout_date_type",
    "attendance_cutoff_type",
    "attendance_cutoff_day",
    "leave_approval_cutoff_type",
    "leave_approval_cutoff_day",
    "reimbursement_cutoff_type",
    "reimbursement_cutoff_day",
    "variable_pay_cutoff_type",
    "variable_pay_cutoff_day",
    "payroll_approval_deadline_type",
    "payroll_approval_deadline_day",
]

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
PIN_RE = re.compile(r"^\d{6}$")
MOBILE_RE = re.compile(r"^\d{10}$")
PAN_RE = re.compile(r"^[A-Z]{5}[0-9]{4}[A-Z]$")
TAN_RE = re.compile(r"^[A-Z]{4}[0-9]{5}[A-Z]$")
GSTIN_RE = re.compile(r"^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][A-Z0-9]Z[A-Z0-9]$")
YYYY_MM_DD_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
YYYY_MM_RE = re.compile(r"^\d{4}-(0[1-9]|1[0-2])$")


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
    if raw is None or raw == "":
        return None
    if isinstance(raw, bool):
        return None
    try:
        value = float(str(raw).strip())
    except (TypeError, ValueError):
        return None
    if not math.isfinite(value):
        return None
    return int(value)


def _normalize_int_list(raw: Any) -> list[int]:
    if raw is None or raw == "":
        return []
    source = raw if isinstance(raw, list) else str(raw).split(",")
    result = []
    for item in source:
        value = _normalize_int(item)
        if value is not None:
            result.append(value)
    return result


def _normalize_string_list(raw: Any) -> list[str]:
    if raw is None or raw == "":
        return []
    source = raw if isinstance(raw, list) else str(raw).split(",")
    return [str(item).strip() for item in source if str(item).strip()]


def _to_csv_int_list(raw: Any) -> str | None:
    values = [str(item) for item in _normalize_int_list(raw)]
    return ",".join(values) if values else None


def _to_csv_string_list(raw: Any) -> str | None:
    values = _normalize_string_list(raw)
    return ",".join(values) if values else None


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


def _current_india_date() -> str:
    india_tz = timezone(timedelta(hours=5, minutes=30))
    return datetime.now(india_tz).date().isoformat()


def _is_future_date(value: str) -> bool:
    return bool(YYYY_MM_DD_RE.match(value)) and value > _current_india_date()


def _is_valid_url(value: str | None) -> bool:
    if not value:
        return True
    parsed = urlparse(value)
    return parsed.scheme in {"http", "https"} and bool(parsed.netloc)


def _iso_date(value: Any) -> str | None:
    if value is None or value == "":
        return None
    if isinstance(value, datetime):
        return value.date().isoformat()
    if isinstance(value, date):
        return value.isoformat()
    raw = str(value).strip()
    if not raw:
        return None
    try:
        return datetime.fromisoformat(raw.replace("Z", "+00:00")).date().isoformat()
    except ValueError:
        return raw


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


def _normalize_company_payload(raw: dict[str, Any]) -> dict[str, Any]:
    payload = dict(raw or {})
    nullable_fields = [
        "company_name",
        "payroll_display_name",
        "legal_name",
        "company_code",
        "company_type",
        "date_of_incorporation",
        "payroll_start_month",
        "address_line_1",
        "address_line_2",
        "city",
        "state",
        "country",
        "pin_code",
        "contact_person",
        "contact_email",
        "contact_mobile",
        "alternate_email",
        "website",
        "cin_or_llpin",
        "pf_establishment_code",
        "esic_employer_code",
        "professional_tax_registration_number",
        "labour_welfare_fund_registration_number",
        "logo_url",
        "payslip_footer_text",
        "authorized_signatory_name",
        "authorized_signatory_designation",
    ]
    for field in nullable_fields:
        payload[field] = _nullable_string(payload.get(field))
    payload["pan"] = _nullable_string(payload.get("pan"), upper=True)
    payload["tan"] = _nullable_string(payload.get("tan"), upper=True)
    payload["gstin"] = _nullable_string(payload.get("gstin"), upper=True)
    payload["country"] = payload.get("country") or "India"
    payload["is_active"] = _normalize_bool(payload.get("is_active"), True)
    return payload


def _validate_company_payload(payload: dict[str, Any], save_mode: str) -> str:
    errors: dict[str, str] = {}
    completed_mode = save_mode == "completed"

    if payload.get("company_type") and payload["company_type"] not in COMPANY_TYPES:
        errors["company_type"] = "Select a valid company type."
    if payload.get("payroll_start_month") and not YYYY_MM_RE.match(payload["payroll_start_month"]):
        errors["payroll_start_month"] = "Payroll Start Month must be in YYYY-MM format."
    if payload.get("date_of_incorporation"):
        if not YYYY_MM_DD_RE.match(payload["date_of_incorporation"]):
            errors["date_of_incorporation"] = "Enter a valid date."
        elif _is_future_date(payload["date_of_incorporation"]):
            errors["date_of_incorporation"] = "Future dates are not allowed."
    if payload.get("contact_email") and not EMAIL_RE.match(payload["contact_email"]):
        errors["contact_email"] = "Enter a valid contact email."
    if payload.get("alternate_email") and not EMAIL_RE.match(payload["alternate_email"]):
        errors["alternate_email"] = "Enter a valid alternate email."
    if payload.get("contact_mobile") and not MOBILE_RE.match(payload["contact_mobile"]):
        errors["contact_mobile"] = "Contact mobile must be 10 digits."
    if payload.get("pin_code") and not PIN_RE.match(payload["pin_code"]):
        errors["pin_code"] = "PIN Code must be 6 digits."
    if payload.get("pan") and not PAN_RE.match(payload["pan"]):
        errors["pan"] = "PAN format must be AAAAA9999A."
    if payload.get("tan") and not TAN_RE.match(payload["tan"]):
        errors["tan"] = "TAN format is invalid."
    if payload.get("gstin") and not GSTIN_RE.match(payload["gstin"]):
        errors["gstin"] = "GSTIN format is invalid."
    if payload.get("website") and not _is_valid_url(payload["website"]):
        errors["website"] = "Website must be a valid URL (http/https)."

    missing = [field for field in COMPANY_REQUIRED_FOR_COMPLETED if not _has_value(payload.get(field))]
    if completed_mode:
        for field in missing:
            errors.setdefault(field, f"{_field_label(field)} is required to mark setup completed.")

    _raise_validation(errors)
    return "completed" if not missing else "draft"


def _normalize_payout_payload(raw: dict[str, Any]) -> dict[str, Any]:
    payload = dict(raw or {})
    nullable_fields = [
        "configuration_name",
        "payroll_frequency",
        "effective_from_month",
        "effective_to_month",
        "payroll_cycle_type",
        "payout_month",
        "payout_date_type",
        "missing_day_handling",
        "weekend_holiday_adjustment",
        "holiday_calendar_source",
        "attendance_cutoff_type",
        "leave_approval_cutoff_type",
        "reimbursement_cutoff_type",
        "variable_pay_cutoff_type",
        "payroll_approval_deadline_type",
        "payslip_release_timing",
        "reminder_message",
    ]
    for field in nullable_fields:
        payload[field] = _nullable_string(payload.get(field))
    for field in [
        "cycle_start_day",
        "cycle_end_day",
        "fixed_payout_day",
        "attendance_cutoff_day",
        "leave_approval_cutoff_day",
        "reimbursement_cutoff_day",
        "variable_pay_cutoff_day",
        "payroll_approval_deadline_day",
        "release_days_after_payout",
        "lock_after_days",
        "approval_levels",
    ]:
        payload[field] = _normalize_int(payload.get(field))

    payload["reminder_days_before_payout"] = _normalize_int_list(payload.get("reminder_days_before_payout"))
    payload["reminder_recipients"] = _normalize_string_list(payload.get("reminder_recipients"))
    payload["is_default"] = _normalize_bool(payload.get("is_default"), True)
    payload["is_active"] = _normalize_bool(payload.get("is_active"), True)
    payload["auto_release_payslip"] = _normalize_bool(payload.get("auto_release_payslip"), False)
    payload["send_payslip_email_notification"] = _normalize_bool(payload.get("send_payslip_email_notification"), False)
    payload["send_employee_app_notification"] = _normalize_bool(payload.get("send_employee_app_notification"), False)
    payload["allow_salary_hold"] = _normalize_bool(payload.get("allow_salary_hold"), True)
    payload["allow_payroll_reopen_after_lock"] = _normalize_bool(payload.get("allow_payroll_reopen_after_lock"), False)
    payload["auto_lock_payroll_after_payout"] = _normalize_bool(payload.get("auto_lock_payroll_after_payout"), True)
    payload["require_approval_before_payout"] = _normalize_bool(payload.get("require_approval_before_payout"), True)
    payload["enable_payroll_reminders"] = _normalize_bool(payload.get("enable_payroll_reminders"), True)
    payload["configuration_name"] = payload.get("configuration_name") or "Default Monthly Payroll Cycle"
    return payload


def _validate_day_by_type(
    errors: dict[str, str],
    payload: dict[str, Any],
    type_field: str,
    day_field: str,
    completed_mode: bool,
    label: str,
) -> None:
    type_value = payload.get(type_field)
    day = payload.get(day_field)
    if completed_mode and not type_value:
        errors[type_field] = f"{label} Type is required to mark setup completed."
        return
    if not type_value:
        return
    if type_value not in PAYOUT_OPTIONS["cutoff_type"]:
        errors[type_field] = f"Select a valid {label} Type."
        return
    if day is None:
        errors[day_field] = f"{label} Day is required."
        return
    if type_value == "fixed_day_of_payroll_month" and (day < 1 or day > 31):
        errors[day_field] = f"{label} Day must be between 1 and 31."
    if type_value == "days_before_payout_date" and (day < 0 or day > 30):
        errors[day_field] = f"{label} Day must be between 0 and 30."


def _validate_payout_payload(payload: dict[str, Any], save_mode: str) -> str:
    errors: dict[str, str] = {}
    completed_mode = save_mode == "completed"

    if payload.get("payroll_frequency") and payload["payroll_frequency"] not in PAYOUT_OPTIONS["payroll_frequency"]:
        errors["payroll_frequency"] = "Select a valid payroll frequency."
    if payload.get("payroll_frequency") and payload["payroll_frequency"] != "monthly":
        errors["payroll_frequency"] = "Only monthly payroll frequency is supported in this phase."
    for field in ["effective_from_month", "effective_to_month"]:
        if payload.get(field) and not YYYY_MM_RE.match(payload[field]):
            errors[field] = "Month must be in YYYY-MM format."
    if payload.get("payroll_cycle_type") and payload["payroll_cycle_type"] not in PAYOUT_OPTIONS["payroll_cycle_type"]:
        errors["payroll_cycle_type"] = "Select a valid payroll cycle type."
    if completed_mode and not payload.get("payroll_cycle_type"):
        errors["payroll_cycle_type"] = "Payroll cycle type is required to mark setup completed."
    if payload.get("payroll_cycle_type") == "custom_cycle":
        if payload.get("cycle_start_day") is None:
            errors["cycle_start_day"] = "Cycle Start Day is required for custom cycle."
        elif payload["cycle_start_day"] < 1 or payload["cycle_start_day"] > 31:
            errors["cycle_start_day"] = "Cycle Start Day must be between 1 and 31."
        if payload.get("cycle_end_day") is None:
            errors["cycle_end_day"] = "Cycle End Day is required for custom cycle."
        elif payload["cycle_end_day"] < 1 or payload["cycle_end_day"] > 31:
            errors["cycle_end_day"] = "Cycle End Day must be between 1 and 31."

    if payload.get("payout_month") and payload["payout_month"] not in PAYOUT_OPTIONS["payout_month"]:
        errors["payout_month"] = "Select a valid payout month option."
    if completed_mode and not payload.get("payout_month"):
        errors["payout_month"] = "Payout month is required to mark setup completed."
    if payload.get("payout_date_type") and payload["payout_date_type"] not in PAYOUT_OPTIONS["payout_date_type"]:
        errors["payout_date_type"] = "Select a valid payout date type."
    if completed_mode and not payload.get("payout_date_type"):
        errors["payout_date_type"] = "Payout date type is required to mark setup completed."

    if payload.get("payout_date_type") == "fixed_day":
        if payload.get("fixed_payout_day") is None:
            errors["fixed_payout_day"] = "Fixed Payout Day is required."
        elif payload["fixed_payout_day"] < 1 or payload["fixed_payout_day"] > 31:
            errors["fixed_payout_day"] = "Fixed Payout Day must be between 1 and 31."
        if payload.get("missing_day_handling") and payload["missing_day_handling"] not in PAYOUT_OPTIONS["missing_day_handling"]:
            errors["missing_day_handling"] = "Select a valid missing day handling option."
        if completed_mode and not payload.get("missing_day_handling"):
            errors["missing_day_handling"] = "Missing Day Handling is required for fixed day payout."
    elif payload.get("fixed_payout_day") is not None and (payload["fixed_payout_day"] < 1 or payload["fixed_payout_day"] > 31):
        errors["fixed_payout_day"] = "Fixed Payout Day must be between 1 and 31."

    if payload.get("weekend_holiday_adjustment") and payload["weekend_holiday_adjustment"] not in PAYOUT_OPTIONS["weekend_holiday_adjustment"]:
        errors["weekend_holiday_adjustment"] = "Select a valid weekend/holiday adjustment option."
    if completed_mode and not payload.get("weekend_holiday_adjustment"):
        errors["weekend_holiday_adjustment"] = "Weekend / Holiday Adjustment is required."
    if payload.get("holiday_calendar_source") and payload["holiday_calendar_source"] not in PAYOUT_OPTIONS["holiday_calendar_source"]:
        errors["holiday_calendar_source"] = "Select a valid holiday calendar source."

    _validate_day_by_type(errors, payload, "attendance_cutoff_type", "attendance_cutoff_day", completed_mode, "Attendance Cutoff")
    _validate_day_by_type(errors, payload, "leave_approval_cutoff_type", "leave_approval_cutoff_day", completed_mode, "Leave Approval Cutoff")
    _validate_day_by_type(errors, payload, "reimbursement_cutoff_type", "reimbursement_cutoff_day", completed_mode, "Reimbursement Cutoff")
    _validate_day_by_type(errors, payload, "variable_pay_cutoff_type", "variable_pay_cutoff_day", completed_mode, "Variable Pay Input Cutoff")

    deadline_type = payload.get("payroll_approval_deadline_type")
    deadline_day = payload.get("payroll_approval_deadline_day")
    if deadline_type and deadline_type not in PAYOUT_OPTIONS["payroll_approval_deadline_type"]:
        errors["payroll_approval_deadline_type"] = "Select a valid payroll approval deadline type."
    if completed_mode and not deadline_type:
        errors["payroll_approval_deadline_type"] = "Payroll Approval Deadline Type is required."
    if deadline_type:
        if deadline_day is None:
            errors["payroll_approval_deadline_day"] = "Payroll Approval Deadline Day is required."
        elif deadline_type == "fixed_day_of_payout_month" and (deadline_day < 1 or deadline_day > 31):
            errors["payroll_approval_deadline_day"] = "Payroll Approval Deadline Day must be between 1 and 31."
        elif deadline_type == "days_before_payout_date" and (deadline_day < 0 or deadline_day > 30):
            errors["payroll_approval_deadline_day"] = "Payroll Approval Deadline Day must be between 0 and 30."

    if payload.get("auto_release_payslip"):
        timing = payload.get("payslip_release_timing")
        if timing and timing not in PAYOUT_OPTIONS["payslip_release_timing"]:
            errors["payslip_release_timing"] = "Select a valid payslip release timing."
        if not timing:
            errors["payslip_release_timing"] = "Payslip Release Timing is required when auto release is enabled."
        if timing == "fixed_days_after_payout":
            release_days = payload.get("release_days_after_payout")
            if release_days is None:
                errors["release_days_after_payout"] = "Release Days After Payout is required."
            elif release_days < 0 or release_days > 30:
                errors["release_days_after_payout"] = "Release Days After Payout must be between 0 and 30."
    elif payload.get("release_days_after_payout") is not None and (
        payload["release_days_after_payout"] < 0 or payload["release_days_after_payout"] > 30
    ):
        errors["release_days_after_payout"] = "Release Days After Payout must be between 0 and 30."

    if payload.get("auto_lock_payroll_after_payout"):
        lock_after_days = payload.get("lock_after_days")
        if lock_after_days is None:
            if completed_mode:
                errors["lock_after_days"] = "Lock After Days is required when auto lock is enabled."
        elif lock_after_days < 0 or lock_after_days > 30:
            errors["lock_after_days"] = "Lock After Days must be between 0 and 30."
    elif payload.get("lock_after_days") is not None and (payload["lock_after_days"] < 0 or payload["lock_after_days"] > 30):
        errors["lock_after_days"] = "Lock After Days must be between 0 and 30."

    if payload.get("require_approval_before_payout"):
        approval_levels = payload.get("approval_levels")
        if approval_levels is None:
            if completed_mode:
                errors["approval_levels"] = "Approval Levels is required when approval before payout is enabled."
        elif approval_levels not in {1, 2, 3}:
            errors["approval_levels"] = "Approval Levels must be 1, 2, or 3."
    elif payload.get("approval_levels") is not None and payload["approval_levels"] not in {1, 2, 3}:
        errors["approval_levels"] = "Approval Levels must be 1, 2, or 3."

    for day in payload.get("reminder_days_before_payout") or []:
        if day < 1 or day > 30:
            errors["reminder_days_before_payout"] = "Reminder days must be between 1 and 30."
            break
    for recipient in payload.get("reminder_recipients") or []:
        if recipient not in PAYOUT_OPTIONS["reminder_recipients"]:
            errors["reminder_recipients"] = "Invalid reminder recipient selected."
            break

    missing = [field for field in PAYOUT_REQUIRED_FOR_COMPLETED if not _has_value(payload.get(field))]
    if completed_mode:
        for field in missing:
            errors.setdefault(field, f"{_field_label(field)} is required to mark setup completed.")

    _raise_validation(errors)
    return "completed" if not missing else "draft"


def _serialize_company(row: dict[str, Any] | None) -> dict[str, Any] | None:
    if not row:
        return None
    data = dict(row)
    data["date_of_incorporation"] = _iso_date(data.get("date_of_incorporation"))
    data["is_active"] = bool(data.get("is_active"))
    data["created_at"] = _iso_datetime(data.get("created_at"))
    data["updated_at"] = _iso_datetime(data.get("updated_at"))
    return data


def _serialize_payout(row: dict[str, Any] | None) -> dict[str, Any] | None:
    if not row:
        return None
    data = dict(row)
    for field in [
        "is_default",
        "is_active",
        "auto_release_payslip",
        "send_payslip_email_notification",
        "send_employee_app_notification",
        "allow_salary_hold",
        "allow_payroll_reopen_after_lock",
        "auto_lock_payroll_after_payout",
        "require_approval_before_payout",
        "enable_payroll_reminders",
    ]:
        data[field] = bool(data.get(field))
    data["reminder_days_before_payout"] = _normalize_int_list(data.get("reminder_days_before_payout"))
    data["reminder_recipients"] = _normalize_string_list(data.get("reminder_recipients"))
    data["created_at"] = _iso_datetime(data.get("created_at"))
    data["updated_at"] = _iso_datetime(data.get("updated_at"))
    return data


def _get_one(db: Session, sql: str, params: dict[str, Any]) -> dict[str, Any] | None:
    rows = _rows(db.execute(text(sql), params))
    return rows[0] if rows else None


def _commit(db: Session) -> None:
    db.commit()


def _build_upsert_sql(table_name: str, fields: list[str]) -> str:
    columns = ["entity_id", *fields, "setup_status", "created_by", "updated_by"]
    update_assignments = [*(f"{field} = EXCLUDED.{field}" for field in fields), "setup_status = EXCLUDED.setup_status", "updated_by = EXCLUDED.updated_by", "updated_at = NOW()"]
    return f"""
        INSERT INTO {table_name} ({", ".join(columns)})
        VALUES ({", ".join(f":{column}" for column in columns)})
        ON CONFLICT (entity_id)
        DO UPDATE SET {", ".join(update_assignments)}
        RETURNING *
    """


def _build_update_sql(table_name: str, fields: list[str]) -> str:
    assignments = [*(f"{field} = :{field}" for field in fields), "setup_status = :setup_status", "updated_by = :updated_by", "updated_at = NOW()"]
    return f"""
        UPDATE {table_name}
        SET {", ".join(assignments)}
        WHERE id = :record_id AND entity_id = :entity_id
        RETURNING *
    """


COMPANY_UPSERT_SQL = _build_upsert_sql("payroll_company_details", COMPANY_FIELDS)
COMPANY_UPDATE_SQL = _build_update_sql("payroll_company_details", COMPANY_FIELDS)
PAYOUT_UPSERT_SQL = _build_upsert_sql("payroll_payout_settings", PAYOUT_FIELDS)
PAYOUT_UPDATE_SQL = _build_update_sql("payroll_payout_settings", PAYOUT_FIELDS)


def get_company_details(db: Session, user: LocalAuthUser, *, entity_id: int | None) -> dict[str, Any]:
    normalized_entity_id = _require_payroll_admin(db, user, entity_id)
    _assert_entity_exists(db, normalized_entity_id)
    row = _get_one(
        db,
        "SELECT * FROM payroll_company_details WHERE entity_id = :entity_id LIMIT 1",
        {"entity_id": normalized_entity_id},
    )
    if not row:
        return {"success": True, "data": None, "message": "Company details not configured for this entity."}
    return {"success": True, "data": _serialize_company(row)}


def save_company_details(
    db: Session,
    user: LocalAuthUser,
    *,
    payload: dict[str, Any],
    record_id: int | None = None,
) -> dict[str, Any]:
    normalized_payload = _normalize_company_payload(payload)
    entity_id = _parse_positive_int(normalized_payload.get("entity_id"))
    normalized_entity_id = _require_payroll_admin(db, user, entity_id)
    _assert_entity_exists(db, normalized_entity_id)

    save_mode = _normalize_save_mode(normalized_payload.get("save_mode"))
    setup_status = _validate_company_payload(normalized_payload, save_mode)
    params = {
        "entity_id": normalized_entity_id,
        **{field: normalized_payload.get(field) for field in COMPANY_FIELDS},
        "setup_status": setup_status,
        "created_by": user.id,
        "updated_by": user.id,
    }

    if record_id:
        current = _get_one(
            db,
            "SELECT id, entity_id FROM payroll_company_details WHERE id = :record_id LIMIT 1",
            {"record_id": record_id},
        )
        if not current:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Company details record not found.")
        if int(current.get("entity_id") or 0) != normalized_entity_id:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="entity_id does not match the selected company details record.",
            )
        params["record_id"] = record_id
        row = _get_one(db, COMPANY_UPDATE_SQL, params)
    else:
        row = _get_one(db, COMPANY_UPSERT_SQL, params)
    if not row:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Unable to save company details.")
    _commit(db)

    serialized = _serialize_company(row)
    return {
        "success": True,
        "data": serialized,
        "message": "Company details completed successfully." if serialized and serialized.get("setup_status") == "completed" else "Company details saved successfully.",
    }


def get_payout_settings(db: Session, user: LocalAuthUser, *, entity_id: int | None) -> dict[str, Any]:
    normalized_entity_id = _require_payroll_admin(db, user, entity_id)
    _assert_entity_exists(db, normalized_entity_id)
    row = _get_one(
        db,
        "SELECT * FROM payroll_payout_settings WHERE entity_id = :entity_id LIMIT 1",
        {"entity_id": normalized_entity_id},
    )
    if not row:
        return {"success": True, "data": None, "message": "Payout date settings are not configured for this entity."}
    return {"success": True, "data": _serialize_payout(row)}


def save_payout_settings(
    db: Session,
    user: LocalAuthUser,
    *,
    payload: dict[str, Any],
    record_id: int | None = None,
) -> dict[str, Any]:
    normalized_payload = _normalize_payout_payload(payload)
    entity_id = _parse_positive_int(normalized_payload.get("entity_id"))
    normalized_entity_id = _require_payroll_admin(db, user, entity_id)
    _assert_entity_exists(db, normalized_entity_id)

    save_mode = _normalize_save_mode(normalized_payload.get("save_mode"))
    setup_status = _validate_payout_payload(normalized_payload, save_mode)
    normalized_payload["reminder_days_before_payout"] = _to_csv_int_list(normalized_payload.get("reminder_days_before_payout"))
    normalized_payload["reminder_recipients"] = _to_csv_string_list(normalized_payload.get("reminder_recipients"))
    params = {
        "entity_id": normalized_entity_id,
        **{field: normalized_payload.get(field) for field in PAYOUT_FIELDS},
        "setup_status": setup_status,
        "created_by": user.id,
        "updated_by": user.id,
    }

    if record_id:
        current = _get_one(
            db,
            "SELECT id, entity_id FROM payroll_payout_settings WHERE id = :record_id LIMIT 1",
            {"record_id": record_id},
        )
        if not current:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Payout date settings record not found.")
        if int(current.get("entity_id") or 0) != normalized_entity_id:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="entity_id does not match the selected payout settings record.",
            )
        params["record_id"] = record_id
        row = _get_one(db, PAYOUT_UPDATE_SQL, params)
    else:
        row = _get_one(db, PAYOUT_UPSERT_SQL, params)
    if not row:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Unable to save payout date settings.")
    _commit(db)

    serialized = _serialize_payout(row)
    return {
        "success": True,
        "data": serialized,
        "message": "Payout date setup completed successfully." if serialized and serialized.get("setup_status") == "completed" else "Payout date settings saved successfully.",
    }

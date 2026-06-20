from __future__ import annotations

from dataclasses import dataclass, field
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


EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
MOBILE_RE = re.compile(r"^\d{10}$")
PIN_RE = re.compile(r"^\d{6}$")
PAN_RE = re.compile(r"^[A-Z]{5}[0-9]{4}[A-Z]$")
TWELVE_DIGIT_RE = re.compile(r"^\d{12}$")
ESIC_IP_RE = re.compile(r"^\d+$")
YYYY_MM_DD_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
YYYY_MM_RE = re.compile(r"^\d{4}-(0[1-9]|1[0-2])$")
HH_MM_RE = re.compile(r"^([01]\d|2[0-3]):([0-5]\d)$")
TIME_12_RE = re.compile(r"^(0?[1-9]|1[0-2]):([0-5]\d)\s*(AM|PM)$", re.IGNORECASE)


@dataclass(frozen=True)
class MasterDefinition:
    route: str
    master_type: str
    label: str
    name_field: str
    code_field: str | None
    required_fields: tuple[str, ...]
    singleton: bool = False
    default_records: tuple[dict[str, Any], ...] = field(default_factory=tuple)


BUSINESS_SETTINGS_MASTER_DEFINITIONS: dict[str, MasterDefinition] = {
    "compliance-details": MasterDefinition(
        route="compliance-details",
        master_type="compliance_details",
        label="Compliance Details",
        singleton=True,
        name_field="state_applicability",
        code_field=None,
        required_fields=("state_applicability",),
    ),
    "organization-units": MasterDefinition(
        route="organization-units",
        master_type="organization_unit",
        label="Organization Unit",
        name_field="unit_name",
        code_field="unit_code",
        required_fields=("unit_type", "unit_name", "unit_code"),
    ),
    "users": MasterDefinition(
        route="users",
        master_type="payroll_user",
        label="Payroll User",
        name_field="user_name",
        code_field="email",
        required_fields=(
            "linked_employee_id",
            "user_name",
            "email",
            "payroll_role",
            "entity_access",
            "department_access",
            "status",
        ),
    ),
    "roles": MasterDefinition(
        route="roles",
        master_type="payroll_role",
        label="Payroll Role",
        name_field="role_name",
        code_field="role_code",
        required_fields=("role_name", "role_code"),
        default_records=(
            {
                "role_name": "Payroll Admin",
                "role_code": "PAY_ADMIN",
                "view_payroll": True,
                "edit_masters": True,
                "approve_requests": True,
                "process_payroll": True,
                "view_reports": True,
                "manage_settings": True,
            },
            {
                "role_name": "Payroll User",
                "role_code": "PAY_USER",
                "view_payroll": True,
                "edit_masters": False,
                "approve_requests": False,
                "process_payroll": False,
                "view_reports": False,
                "manage_settings": False,
            },
            {
                "role_name": "Payroll Approver",
                "role_code": "PAY_APPROVER",
                "view_payroll": True,
                "edit_masters": False,
                "approve_requests": True,
                "process_payroll": False,
                "view_reports": False,
                "manage_settings": False,
            },
            {
                "role_name": "Payroll Manager",
                "role_code": "PAY_MANAGER",
                "view_payroll": True,
                "edit_masters": False,
                "approve_requests": True,
                "process_payroll": False,
                "view_reports": True,
                "manage_settings": False,
            },
        ),
    ),
    "departments": MasterDefinition(
        route="departments",
        master_type="payroll_department",
        label="Payroll Department",
        name_field="department_name",
        code_field="department_code",
        required_fields=("department_name", "department_code"),
    ),
    "designations": MasterDefinition(
        route="designations",
        master_type="payroll_designation",
        label="Payroll Designation",
        name_field="designation_name",
        code_field="designation_code",
        required_fields=("designation_name", "designation_code", "department_mapping", "grade_level"),
    ),
    "function-roles": MasterDefinition(
        route="function-roles",
        master_type="payroll_function_role",
        label="Payroll Function Role",
        name_field="function_role_name",
        code_field="function_role_code",
        required_fields=("function_role_name", "function_role_code"),
    ),
}

BUSINESS_SETTINGS_MASTER_ROUTES = tuple(BUSINESS_SETTINGS_MASTER_DEFINITIONS)

EMPLOYEE_MANAGEMENT_MASTER_DEFINITIONS: dict[str, MasterDefinition] = {
    "employees": MasterDefinition(
        route="employees",
        master_type="employee",
        label="Employee",
        name_field="display_name",
        code_field="employee_code",
        required_fields=(
            "employee_code",
            "first_name",
            "last_name",
            "display_name",
            "date_of_joining",
            "employment_type",
            "employee_category",
            "employee_status",
        ),
    ),
    "tds": MasterDefinition(
        route="tds",
        master_type="employee_tds",
        label="Employee TDS Profile",
        name_field="employee_name",
        code_field="tds_profile_code",
        required_fields=("tds_profile_code", "employee_name", "tax_regime", "declaration_year"),
    ),
    "asset-master": MasterDefinition(
        route="asset-master",
        master_type="employee_asset_master",
        label="Asset Master",
        name_field="asset_name",
        code_field="asset_code",
        required_fields=("asset_name", "asset_code", "asset_category"),
    ),
    "document-master": MasterDefinition(
        route="document-master",
        master_type="employee_document_master",
        label="Document Master",
        name_field="document_name",
        code_field="document_code",
        required_fields=("document_name", "document_code"),
    ),
    "policies": MasterDefinition(
        route="policies",
        master_type="employee_policy",
        label="Policy",
        name_field="policy_name",
        code_field="policy_code",
        required_fields=("policy_name", "policy_code", "policy_type", "effective_from"),
    ),
}

EMPLOYEE_MANAGEMENT_MASTER_ROUTES = tuple(EMPLOYEE_MANAGEMENT_MASTER_DEFINITIONS)

LEAVE_MANAGEMENT_MASTER_DEFINITIONS: dict[str, MasterDefinition] = {
    "leave-templates": MasterDefinition(
        route="leave-templates",
        master_type="leave_template",
        label="Leave Template",
        name_field="template_name",
        code_field="template_code",
        required_fields=("template_name", "template_code", "leave_year_type"),
    ),
    "general-settings": MasterDefinition(
        route="general-settings",
        master_type="leave_general_settings",
        label="Leave General Settings",
        singleton=True,
        name_field="settings_name",
        code_field=None,
        required_fields=("settings_name",),
    ),
    "holiday-settings": MasterDefinition(
        route="holiday-settings",
        master_type="holiday",
        label="Holiday",
        name_field="holiday_name",
        code_field="holiday_code",
        required_fields=("holiday_name", "holiday_code", "holiday_date", "holiday_type"),
    ),
    "leave-types": MasterDefinition(
        route="leave-types",
        master_type="leave_type",
        label="Leave Type",
        name_field="leave_type_name",
        code_field="leave_type_code",
        required_fields=("leave_type_name", "leave_type_code", "paid_unpaid"),
    ),
    "weekly-off-rules": MasterDefinition(
        route="weekly-off-rules",
        master_type="weekly_off_rule",
        label="Weekly Off Rule",
        name_field="rule_name",
        code_field="rule_code",
        required_fields=("rule_name", "rule_code"),
        default_records=(
            {
                "rule_name": "Saturday & Sunday",
                "rule_code": "SAT_SUN",
                "description": "Weekly off on Saturday and Sunday.",
            },
            {"rule_name": "Sunday Only", "rule_code": "SUN_ONLY", "description": "Weekly off on Sunday only."},
            {
                "rule_name": "Friday & Saturday",
                "rule_code": "FRI_SAT",
                "description": "Weekly off on Friday and Saturday.",
            },
            {
                "rule_name": "Rotational Shift",
                "rule_code": "ROTATIONAL",
                "description": "Weekly off changes based on roster or shift rotation.",
            },
            {
                "rule_name": "Alternate Saturdays",
                "rule_code": "ALT_SAT",
                "description": "Weekly off on Sunday and alternate Saturdays.",
            },
            {
                "rule_name": "No Fixed Weekly Off",
                "rule_code": "NO_FIXED",
                "description": "No fixed weekly off rule.",
            },
        ),
    ),
    "employee-categories": MasterDefinition(
        route="employee-categories",
        master_type="employee_category",
        label="Employee Category",
        name_field="category_name",
        code_field="category_code",
        required_fields=("category_name", "category_code"),
        default_records=(
            {
                "category_name": "Permanent Employee",
                "category_code": "PERMANENT_EMPLOYEE",
                "description": "Permanent employees.",
            },
            {
                "category_name": "Contract Employee",
                "category_code": "CONTRACT_EMPLOYEE",
                "description": "Contract employees.",
            },
            {"category_name": "Consultant", "category_code": "CONSULTANT", "description": "Consultants."},
            {"category_name": "Intern", "category_code": "INTERN", "description": "Interns."},
            {"category_name": "Trainee", "category_code": "TRAINEE", "description": "Trainees."},
            {"category_name": "Worker", "category_code": "WORKER", "description": "Workers."},
        ),
    ),
    "states": MasterDefinition(
        route="states",
        master_type="state_master",
        label="State",
        name_field="state_name",
        code_field="state_code",
        required_fields=("state_name", "state_code"),
        default_records=(
            {"state_name": "Karnataka", "state_code": "KA", "description": "Karnataka"},
            {"state_name": "Tamil Nadu", "state_code": "TN", "description": "Tamil Nadu"},
            {"state_name": "Maharashtra", "state_code": "MH", "description": "Maharashtra"},
            {"state_name": "Telangana", "state_code": "TS", "description": "Telangana"},
            {"state_name": "Kerala", "state_code": "KL", "description": "Kerala"},
            {"state_name": "Andhra Pradesh", "state_code": "AP", "description": "Andhra Pradesh"},
        ),
    ),
}

LEAVE_MANAGEMENT_MASTER_ROUTES = tuple(LEAVE_MANAGEMENT_MASTER_DEFINITIONS)

ATTENDANCE_MANAGEMENT_MASTER_DEFINITIONS: dict[str, MasterDefinition] = {
    "devices": MasterDefinition(
        route="devices",
        master_type="attendance_device",
        label="Attendance Device",
        name_field="device_name",
        code_field="device_code",
        required_fields=("device_name", "device_code", "device_type", "status"),
    ),
    "general-settings": MasterDefinition(
        route="general-settings",
        master_type="attendance_general_settings",
        label="Attendance General Settings",
        singleton=True,
        name_field="settings_name",
        code_field=None,
        required_fields=("settings_name",),
    ),
    "shifts": MasterDefinition(
        route="shifts",
        master_type="attendance_shift",
        label="Shift",
        name_field="shift_name",
        code_field="shift_code",
        required_fields=("shift_name", "shift_code", "start_time", "end_time"),
    ),
    "employee-shift-mappings": MasterDefinition(
        route="employee-shift-mappings",
        master_type="employee_shift_mapping",
        label="Employee Shift Mapping",
        name_field="employee_name",
        code_field="mapping_code",
        required_fields=("mapping_code", "employee_name", "shift", "effective_from"),
    ),
    "user-shift-specific-settings": MasterDefinition(
        route="user-shift-specific-settings",
        master_type="user_shift_specific_settings",
        label="User Shift Specific Settings",
        name_field="employee_name",
        code_field="settings_code",
        required_fields=("settings_code", "employee_name", "effective_from"),
    ),
    "geofence-settings": MasterDefinition(
        route="geofence-settings",
        master_type="geofence_setting",
        label="Geofence Setting",
        name_field="location_name",
        code_field="location_code",
        required_fields=("location_name", "location_code", "latitude", "longitude", "radius_meters"),
    ),
    "ot-rules": MasterDefinition(
        route="ot-rules",
        master_type="ot_rule",
        label="OT Rule",
        name_field="ot_rule_name",
        code_field="ot_rule_code",
        required_fields=("ot_rule_name", "ot_rule_code", "ot_applicable_after_hours", "ot_multiplier"),
    ),
    "rosters": MasterDefinition(
        route="rosters",
        master_type="roster",
        label="Roster",
        name_field="roster_name",
        code_field="roster_code",
        required_fields=("roster_name", "roster_code", "employee_group", "shift", "from_date", "to_date"),
    ),
    "attendance-color-settings": MasterDefinition(
        route="attendance-color-settings",
        master_type="attendance_color_setting",
        label="Attendance Color Setting",
        name_field="status_name",
        code_field="status_code",
        required_fields=("status_name", "status_code", "color_value"),
    ),
}

ATTENDANCE_MANAGEMENT_MASTER_ROUTES = tuple(ATTENDANCE_MANAGEMENT_MASTER_DEFINITIONS)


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
    return "completed" if str(raw or "draft").strip().lower() == "completed" else "draft"


def _normalize_bool(raw: Any, fallback: bool = True) -> bool:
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


def _normalize_nullable_string(raw: Any, *, upper: bool = False) -> str | None:
    if raw is None:
        return None
    value = str(raw).strip()
    if not value:
        return None
    return value.upper() if upper else value


def _has_value(value: Any) -> bool:
    if value is None:
        return False
    if isinstance(value, list):
        return bool(value)
    if isinstance(value, str):
        return bool(value.strip())
    return True


def _field_label(field_name: str) -> str:
    return " ".join(word[:1].upper() + word[1:] for word in field_name.split("_"))


def _current_india_date() -> str:
    india_tz = timezone(timedelta(hours=5, minutes=30))
    return datetime.now(india_tz).date().isoformat()


def _is_future_full_date(value: str) -> bool:
    return bool(YYYY_MM_DD_RE.match(value)) and value > _current_india_date()


def _is_date_field_name(field_name: str) -> bool:
    lower_field = str(field_name or "").lower()
    return (
        lower_field == "date"
        or lower_field.endswith("_date")
        or lower_field.startswith("date_of_")
        or lower_field in {"effective_from", "effective_to", "from_date", "to_date"}
    )


def _parse_time_to_24_hour(raw: Any) -> str:
    value = str(raw or "").strip()
    if not value:
        return ""
    if HH_MM_RE.match(value):
        return value
    match = TIME_12_RE.match(value)
    if not match:
        return ""
    hour = int(match.group(1))
    minute = match.group(2)
    period = match.group(3).upper()
    hour_24 = 0 if period == "AM" and hour == 12 else hour
    if period == "PM" and hour != 12:
        hour_24 += 12
    return f"{hour_24:02d}:{minute}"


def _time_to_minutes(raw: Any) -> int | None:
    value = _parse_time_to_24_hour(raw)
    if not value:
        return None
    hour, minute = value.split(":", 1)
    return int(hour) * 60 + int(minute)


def _json_dumps(payload: dict[str, Any]) -> str:
    return json.dumps(payload, ensure_ascii=True, default=str)


def _json_value_dumps(value: Any) -> str:
    return json.dumps(value, ensure_ascii=True, default=str)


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


def _json_list(raw: Any) -> list[Any]:
    if isinstance(raw, list):
        return raw
    if isinstance(raw, str):
        try:
            parsed = json.loads(raw)
        except Exception:
            return []
        return parsed if isinstance(parsed, list) else []
    return []


def _parse_jsonish(raw: Any) -> Any:
    if not isinstance(raw, str):
        return raw
    value = raw.strip()
    if not value or (not value.startswith("[") and not value.startswith("{")):
        return raw
    try:
        return json.loads(value)
    except Exception:
        return raw


def _normalize_int_list(raw: Any) -> list[int]:
    parsed = _parse_jsonish(raw)
    source = parsed if isinstance(parsed, list) else str(parsed or "").split(",")
    values: list[int] = []
    for item in source:
        value = _parse_positive_int(item)
        if value and value not in values:
            values.append(value)
    return values


def _normalize_string_list(raw: Any) -> list[str]:
    parsed = _parse_jsonish(raw)
    source = parsed if isinstance(parsed, list) else str(parsed or "").split(",")
    values: list[str] = []
    for item in source:
        value = str(item or "").strip()
        if value and value not in values:
            values.append(value)
    return values


def _normalize_email(raw: Any) -> str | None:
    value = _normalize_nullable_string(raw)
    return value.lower() if value else None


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


def _raise_validation(errors: dict[str, str], message: str = "Please fix the validation errors.") -> None:
    if errors:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail={"message": message, "errors": errors},
        )


def _duplicate_code_validation(definition: MasterDefinition) -> None:
    field_name = definition.code_field or "record_code"
    _raise_validation(
        {field_name: "Code already exists for this entity."},
        "Code already exists for this entity.",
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


def _definition(
    master_route: str,
    *,
    definitions: dict[str, MasterDefinition] | None = None,
    route_group_label: str = "Payroll business setting",
) -> MasterDefinition:
    definition = (definitions or BUSINESS_SETTINGS_MASTER_DEFINITIONS).get(master_route)
    if not definition:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"{route_group_label} route not found.")
    return definition


def _sanitize_payload(payload: dict[str, Any] | None) -> dict[str, Any]:
    sanitized = dict(payload or {})
    sanitized.pop("entity_id", None)
    sanitized.pop("save_mode", None)
    sanitized.pop("is_active", None)
    return sanitized


def _display_value(payload: dict[str, Any], field_name: str) -> str | None:
    value = payload.get(field_name)
    if value is None:
        return None
    text_value = str(value).strip()
    return text_value or None


def _record_code(definition: MasterDefinition, payload: dict[str, Any]) -> str | None:
    if definition.singleton:
        return "DEFAULT"
    if not definition.code_field:
        return None
    return _normalize_nullable_string(payload.get(definition.code_field), upper=True)


def _display_name(definition: MasterDefinition, payload: dict[str, Any], record_code: str | None) -> str:
    return _display_value(payload, definition.name_field) or record_code or definition.label


def _validate_general_payload(definition: MasterDefinition, payload: dict[str, Any], save_mode: str) -> dict[str, str]:
    errors: dict[str, str] = {}
    if save_mode == "completed":
        for field_name in definition.required_fields:
            if not _has_value(payload.get(field_name)):
                errors[field_name] = f"{_field_label(field_name)} is required to mark setup completed."

    for field_name, raw_value in payload.items():
        if not _has_value(raw_value):
            continue
        value = str(raw_value).strip()
        lower_field = field_name.lower()

        if "email" in lower_field and not EMAIL_RE.match(value):
            errors[field_name] = "Enter a valid email address."
        if ("mobile" in lower_field or "phone" in lower_field) and not MOBILE_RE.match(re.sub(r"\D", "", value)):
            errors[field_name] = "Mobile number must be 10 digits."
        if lower_field == "pan" and not PAN_RE.match(value.upper()):
            errors[field_name] = "PAN format must be AAAAA9999A."
        if lower_field == "aadhaar" and not TWELVE_DIGIT_RE.match(re.sub(r"\D", "", value)):
            errors[field_name] = "Aadhaar must be exactly 12 digits."
        if lower_field == "uan" and not TWELVE_DIGIT_RE.match(re.sub(r"\D", "", value)):
            errors[field_name] = "UAN must be exactly 12 digits."
        if lower_field == "esic_ip_number" and not ESIC_IP_RE.match(re.sub(r"\s", "", value)):
            errors[field_name] = "ESIC IP number must contain digits only."
        if (("pin_code" in lower_field) or lower_field == "pin") and not PIN_RE.match(value):
            errors[field_name] = "PIN code must be 6 digits."

        if _is_date_field_name(lower_field):
            if not YYYY_MM_DD_RE.match(value) and not YYYY_MM_RE.match(value):
                errors[field_name] = "Enter a valid date."
            elif _is_future_full_date(value):
                errors[field_name] = "Future dates are not allowed."

        if any(token in lower_field for token in ["amount", "hours", "days", "radius", "multiplier", "quota", "accrual", "grace"]):
            try:
                numeric = float(value)
            except ValueError:
                numeric = math.nan
            if not math.isfinite(numeric) or numeric < 0:
                errors[field_name] = "Enter a valid non-negative number."

    from_value = payload.get("effective_from") or payload.get("from_date")
    to_value = payload.get("effective_to") or payload.get("to_date")
    if from_value and to_value and str(to_value) < str(from_value):
        errors["effective_to" if payload.get("effective_to") else "to_date"] = "End date cannot be before start date."

    return errors


def _active_department_exists(db: Session, entity_id: int, department_id: int) -> bool:
    rows = _rows(
        db.execute(
            text(
                """
                SELECT 1
                FROM payroll_master_records
                WHERE id = :department_id
                  AND entity_id = :entity_id
                  AND master_type = 'payroll_department'
                  AND is_active = TRUE
                  AND deleted_at IS NULL
                LIMIT 1
                """
            ),
            {"department_id": department_id, "entity_id": entity_id},
        )
    )
    return bool(rows)


def _is_unchanged_legacy_designation_department(
    db: Session,
    *,
    entity_id: int,
    record_id: int | None,
    department_mapping: str,
) -> bool:
    if not record_id or not department_mapping:
        return False
    rows = _rows(
        db.execute(
            text(
                """
                SELECT payload->>'department_mapping' AS department_mapping
                FROM payroll_master_records
                WHERE id = :record_id
                  AND entity_id = :entity_id
                  AND master_type = 'payroll_designation'
                  AND deleted_at IS NULL
                LIMIT 1
                """
            ),
            {"record_id": record_id, "entity_id": entity_id},
        )
    )
    return str((rows[0] if rows else {}).get("department_mapping") or "").strip() == department_mapping


def _validate_designation_payload(
    db: Session,
    payload: dict[str, Any],
    *,
    entity_id: int,
    record_id: int | None = None,
) -> dict[str, str]:
    errors: dict[str, str] = {}
    department_mapping = _normalize_nullable_string(payload.get("department_mapping"))
    grade_level = _normalize_nullable_string(payload.get("grade_level"))

    if not department_mapping:
        errors["department_mapping"] = "Department Mapping is required."
    else:
        department_id = _parse_positive_int(department_mapping)
        is_exact_integer = department_id is not None and str(department_id) == department_mapping
        is_valid_department = bool(is_exact_integer and _active_department_exists(db, entity_id, department_id))
        is_legacy_unchanged = not is_valid_department and _is_unchanged_legacy_designation_department(
            db,
            entity_id=entity_id,
            record_id=record_id,
            department_mapping=department_mapping,
        )
        if is_valid_department:
            payload["department_mapping"] = str(department_id)
        elif not is_legacy_unchanged:
            errors["department_mapping"] = "Select a valid active department from Department Master."

    if not grade_level:
        errors["grade_level"] = "Grade Level is required."
    elif grade_level.lower() == "others":
        errors["grade_level"] = "Enter a custom grade level."
    else:
        payload["grade_level"] = grade_level

    return errors


def _validate_employee_payload(
    db: Session,
    payload: dict[str, Any],
    *,
    record_id: int | None = None,
) -> dict[str, str]:
    errors: dict[str, str] = {}
    employee_code = _normalize_nullable_string(payload.get("employee_code"), upper=True)
    work_email = _normalize_email(payload.get("work_email") or payload.get("email"))
    linked_user_email = _normalize_email(payload.get("linked_user_email"))
    display_name = _normalize_nullable_string(payload.get("display_name"))

    if employee_code:
        payload["employee_code"] = employee_code
    if work_email:
        payload["work_email"] = work_email

    if str(payload.get("user_account_linked") or "").strip().lower() == "linked" and not linked_user_email and work_email:
        payload["linked_user_email"] = work_email
    elif linked_user_email:
        payload["linked_user_email"] = linked_user_email
        payload["user_account_linked"] = "Linked"
    elif not payload.get("user_account_linked"):
        payload["user_account_linked"] = "Not Linked"

    if payload.get("is_login_enabled") is not None:
        payload["is_login_enabled"] = _normalize_bool(payload.get("is_login_enabled"), False)

    reporting_manager = _normalize_nullable_string(payload.get("reporting_manager"))
    if reporting_manager:
        manager_token = reporting_manager.lower()
        own_tokens = [str(value or "").strip().lower() for value in (employee_code, display_name)]
        own_tokens = [value for value in own_tokens if value]
        if any(manager_token == token or manager_token.startswith(f"{token} - ") for token in own_tokens):
            errors["reporting_manager"] = "Employee cannot be their own reporting manager."

    email_to_check = _normalize_email(payload.get("work_email") or payload.get("linked_user_email"))
    if email_to_check:
        duplicate_email = _get_one(
            db,
            """
            SELECT id
            FROM payroll_master_records
            WHERE master_type = 'employee'
              AND deleted_at IS NULL
              AND (:record_id IS NULL OR id <> :record_id)
              AND (
                lower(payload->>'work_email') = lower(:email)
                OR lower(payload->>'email') = lower(:email)
                OR lower(payload->>'linked_user_email') = lower(:email)
              )
            LIMIT 1
            """,
            {"record_id": record_id, "email": email_to_check},
        )
        if duplicate_email:
            errors["work_email"] = "Employee email already exists."

    linked_email_to_check = _normalize_email(payload.get("linked_user_email"))
    if linked_email_to_check:
        duplicate_link = _get_one(
            db,
            """
            SELECT id
            FROM payroll_master_records
            WHERE master_type = 'employee'
              AND deleted_at IS NULL
              AND (:record_id IS NULL OR id <> :record_id)
              AND lower(payload->>'linked_user_email') = lower(:linked_user_email)
            LIMIT 1
            """,
            {"record_id": record_id, "linked_user_email": linked_email_to_check},
        )
        if duplicate_link:
            errors["linked_user_email"] = "This user is already linked to another employee."

    return errors


def _validate_attendance_shift_payload(payload: dict[str, Any]) -> dict[str, str]:
    errors: dict[str, str] = {}
    start_time = _parse_time_to_24_hour(payload.get("start_time"))
    end_time = _parse_time_to_24_hour(payload.get("end_time"))
    night_shift = _normalize_bool(payload.get("night_shift"), False) or str(payload.get("shift_type") or "").strip().lower() == "night"

    if _has_value(payload.get("start_time")) and not start_time:
        errors["start_time"] = "Enter a valid start time."
    elif start_time:
        payload["start_time"] = start_time

    if _has_value(payload.get("end_time")) and not end_time:
        errors["end_time"] = "Enter a valid end time."
    elif end_time:
        payload["end_time"] = end_time

    if str(payload.get("shift_type") or "").strip().lower() == "night":
        payload["night_shift"] = True

    start_minutes = _time_to_minutes(payload.get("start_time"))
    end_minutes = _time_to_minutes(payload.get("end_time"))
    if start_minutes is not None and end_minutes is not None:
        if start_minutes == end_minutes:
            errors["end_time"] = "End time cannot be same as start time."
        elif not night_shift and end_minutes <= start_minutes:
            errors["end_time"] = "End time must be after start time unless Night Shift is enabled."

    for field_name in ("break_duration", "grace_period", "minimum_working_hours", "half_day_hours"):
        if not _has_value(payload.get(field_name)):
            continue
        try:
            numeric = float(str(payload.get(field_name)).strip())
        except (TypeError, ValueError):
            numeric = math.nan
        if not math.isfinite(numeric) or numeric < 0:
            errors[field_name] = f"{_field_label(field_name)} must be a non-negative number."

    if _has_value(payload.get("minimum_working_hours")) and _has_value(payload.get("half_day_hours")):
        try:
            minimum_working_hours = float(str(payload.get("minimum_working_hours")).strip())
            half_day_hours = float(str(payload.get("half_day_hours")).strip())
        except (TypeError, ValueError):
            minimum_working_hours = math.nan
            half_day_hours = math.nan
        if math.isfinite(minimum_working_hours) and math.isfinite(half_day_hours) and half_day_hours > minimum_working_hours:
            errors["half_day_hours"] = "Half-Day Hours cannot be greater than Minimum Working Hours."

    return errors


def _validate_employee_shift_mapping_payload(
    db: Session,
    payload: dict[str, Any],
    *,
    entity_id: int,
    record_id: int | None = None,
    is_active: bool = True,
) -> dict[str, str]:
    errors: dict[str, str] = {}
    employee_name = _normalize_nullable_string(payload.get("employee_name"))
    shift = _normalize_nullable_string(payload.get("shift"))
    effective_from = _normalize_nullable_string(payload.get("effective_from"))
    effective_to = _normalize_nullable_string(payload.get("effective_to"))

    if employee_name:
        payload["employee_name"] = employee_name
    if shift:
        payload["shift"] = shift

    if effective_from and effective_to and effective_to < effective_from:
        errors["effective_to"] = "End date cannot be before start date."

    if not is_active or not employee_name or not effective_from:
        return errors

    requested_to = effective_to or "9999-12-31"
    rows = _rows(
        db.execute(
            text(
                """
                SELECT id, payload
                FROM payroll_master_records
                WHERE entity_id = :entity_id
                  AND master_type = 'employee_shift_mapping'
                  AND is_active = TRUE
                  AND deleted_at IS NULL
                  AND (:record_id IS NULL OR id <> :record_id)
                """
            ),
            {"entity_id": entity_id, "record_id": record_id},
        )
    )

    for row in rows:
        existing = _json_dict(row.get("payload"))
        if str(existing.get("employee_name") or "").strip() != employee_name:
            continue
        existing_from = str(existing.get("effective_from") or "").strip()
        if not existing_from:
            continue
        existing_to = str(existing.get("effective_to") or "").strip() or "9999-12-31"
        if effective_from <= existing_to and existing_from <= requested_to:
            errors["effective_from"] = "An active shift mapping already exists for this employee in the selected date range."
            break

    return errors


def _validate_payload(
    db: Session,
    definition: MasterDefinition,
    payload: dict[str, Any],
    *,
    entity_id: int,
    save_mode: str,
    record_id: int | None = None,
    workspace_id: int | None = None,
    is_active: bool = True,
) -> None:
    errors = _validate_general_payload(definition, payload, save_mode)
    if definition.master_type == "employee":
        errors.update(_validate_employee_payload(db, payload, record_id=record_id))
    if definition.master_type == "attendance_shift":
        errors.update(_validate_attendance_shift_payload(payload))
    if definition.master_type == "employee_shift_mapping":
        errors.update(
            _validate_employee_shift_mapping_payload(
                db,
                payload,
                entity_id=entity_id,
                record_id=record_id,
                is_active=is_active,
            )
        )
    if definition.master_type == "payroll_designation":
        errors.update(_validate_designation_payload(db, payload, entity_id=entity_id, record_id=record_id))
    if definition.master_type == "payroll_user":
        errors.update(_validate_payroll_user_mapping_payload(db, payload, entity_id=entity_id, record_id=record_id))
        if payload.get("email"):
            errors.pop("email", None)
        errors.update(
            _validate_payroll_user_access_payload(
                db,
                payload,
                entity_id=entity_id,
                workspace_id=workspace_id,
            )
        )
    _raise_validation(errors)


def _serialize_row(row: dict[str, Any] | None) -> dict[str, Any] | None:
    if not row:
        return None
    data = dict(row)
    data["payload"] = _json_dict(data.get("payload"))
    data["is_active"] = bool(data.get("is_active"))
    data["created_at"] = _iso_datetime(data.get("created_at"))
    data["updated_at"] = _iso_datetime(data.get("updated_at"))
    data["deleted_at"] = _iso_datetime(data.get("deleted_at"))
    return data


def _has_duplicate_code(
    db: Session,
    *,
    entity_id: int,
    master_type: str,
    record_code: str | None,
    record_id: int | None = None,
) -> bool:
    if not record_code:
        return False
    rows = _rows(
        db.execute(
            text(
                """
                SELECT 1
                FROM payroll_master_records
                WHERE entity_id = :entity_id
                  AND master_type = :master_type
                  AND lower(record_code) = lower(:record_code)
                  AND deleted_at IS NULL
                  AND (:record_id IS NULL OR id <> :record_id)
                LIMIT 1
                """
            ),
            {"entity_id": entity_id, "master_type": master_type, "record_code": record_code, "record_id": record_id},
        )
    )
    return bool(rows)


def _get_one(db: Session, sql: str, params: dict[str, Any]) -> dict[str, Any] | None:
    rows = _rows(db.execute(text(sql), params))
    return rows[0] if rows else None


def _get_singleton_record(db: Session, definition: MasterDefinition, entity_id: int) -> dict[str, Any] | None:
    if not definition.singleton:
        return None
    return _get_one(
        db,
        """
        SELECT *
        FROM payroll_master_records
        WHERE entity_id = :entity_id
          AND master_type = :master_type
          AND deleted_at IS NULL
        ORDER BY id DESC
        LIMIT 1
        """,
        {"entity_id": entity_id, "master_type": definition.master_type},
    )


def _setup_status(definition: MasterDefinition, payload: dict[str, Any]) -> str:
    missing = [field_name for field_name in definition.required_fields if not _has_value(payload.get(field_name))]
    return "draft" if missing else "completed"


def _employee_summary(row: dict[str, Any] | None) -> dict[str, Any] | None:
    if not row:
        return None
    payload = _json_dict(row.get("payload"))
    return {
        "id": row.get("id"),
        "employeeCode": _normalize_nullable_string(payload.get("employee_code") or row.get("record_code"), upper=True),
        "employeeName": _normalize_nullable_string(payload.get("display_name") or payload.get("employee_name") or row.get("display_name")),
        "workEmail": _normalize_email(payload.get("work_email") or payload.get("email") or payload.get("linked_user_email")),
        "mobile": _normalize_nullable_string(payload.get("mobile_number") or payload.get("mobile")),
        "department": _normalize_nullable_string(payload.get("department") or payload.get("department_name")),
        "designation": _normalize_nullable_string(payload.get("designation") or payload.get("designation_name")),
        "reportingManager": _normalize_nullable_string(payload.get("reporting_manager") or payload.get("reporting_manager_name")),
        "linkedUserEmail": _normalize_email(payload.get("linked_user_email") or payload.get("user_email") or payload.get("login_email")),
        "payrollRole": _normalize_nullable_string(payload.get("payroll_role")),
        "isActive": row.get("is_active") is not False,
    }


def _load_employee_record(db: Session, entity_id: int, employee_id: int | None) -> dict[str, Any] | None:
    if not entity_id or not employee_id:
        return None
    return _get_one(
        db,
        """
        SELECT id, record_code, display_name, payload, is_active
        FROM payroll_master_records
        WHERE id = :employee_id
          AND entity_id = :entity_id
          AND master_type = 'employee'
          AND deleted_at IS NULL
        LIMIT 1
        """,
        {"employee_id": employee_id, "entity_id": entity_id},
    )


def _validate_payroll_user_mapping_payload(
    db: Session,
    payload: dict[str, Any],
    *,
    entity_id: int,
    record_id: int | None = None,
) -> dict[str, str]:
    errors: dict[str, str] = {}
    employee_id = _parse_positive_int(payload.get("linked_employee_id") or payload.get("employee_id"))
    if not employee_id:
        errors["linked_employee_id"] = "Employee selection is required."
        return errors

    employee = _employee_summary(_load_employee_record(db, entity_id, employee_id))
    if not employee or not employee.get("isActive"):
        errors["linked_employee_id"] = "Select a valid active employee."
        return errors

    email = _normalize_email(payload.get("email") or employee.get("workEmail"))
    payload["linked_employee_id"] = str(employee["id"])
    payload["employee_id"] = str(employee["id"])
    payload["employee_code"] = employee.get("employeeCode")
    payload["employee_name"] = employee.get("employeeName")
    payload["linked_employee"] = employee.get("employeeName")
    payload["email"] = email
    payload["linked_user_email"] = email
    payload["user_name"] = _normalize_nullable_string(payload.get("user_name")) or employee.get("employeeName")
    payload["mobile"] = _normalize_nullable_string(payload.get("mobile")) or employee.get("mobile")
    payload["department"] = _normalize_nullable_string(payload.get("department")) or employee.get("department")
    payload["designation"] = _normalize_nullable_string(payload.get("designation")) or employee.get("designation")
    payload["reporting_manager"] = _normalize_nullable_string(payload.get("reporting_manager")) or employee.get("reportingManager")
    payload["user_account_linked"] = "Linked"
    payload["is_login_enabled"] = _normalize_bool(payload.get("is_login_enabled"), True)

    if not email:
        errors["email"] = "Email is required."
    if not _normalize_nullable_string(payload.get("payroll_role")):
        errors["payroll_role"] = "Role is required."
    if not _normalize_nullable_string(payload.get("user_name")):
        errors["user_name"] = "User Name is required."
    if not _normalize_nullable_string(payload.get("status")):
        errors["status"] = "Status is required."

    if employee.get("linkedUserEmail") and email and employee.get("linkedUserEmail") != email:
        errors["linked_employee_id"] = "This employee is already linked to a user."

    duplicate_user = _get_one(
        db,
        """
        SELECT id
        FROM payroll_master_records
        WHERE master_type = 'payroll_user'
          AND deleted_at IS NULL
          AND (:record_id IS NULL OR id <> :record_id)
          AND lower(payload->>'email') = lower(:email)
        LIMIT 1
        """,
        {"record_id": record_id, "email": email or ""},
    )
    if duplicate_user:
        errors["email"] = "This user is already linked to another employee."

    duplicate_employee = _get_one(
        db,
        """
        SELECT id
        FROM payroll_master_records
        WHERE master_type = 'payroll_user'
          AND deleted_at IS NULL
          AND (:record_id IS NULL OR id <> :record_id)
          AND (
            payload->>'linked_employee_id' = :employee_id
            OR payload->>'employee_id' = :employee_id
            OR lower(payload->>'employee_code') = lower(:employee_code)
          )
        LIMIT 1
        """,
        {"record_id": record_id, "employee_id": str(employee["id"]), "employee_code": employee.get("employeeCode") or ""},
    )
    if duplicate_employee:
        errors["linked_employee_id"] = "This employee is already linked to a user."

    return errors


def _resolve_workspace_id_for_entities(db: Session, entity_ids: list[int], fallback_workspace_id: int | None = None) -> int | None:
    if fallback_workspace_id:
        return fallback_workspace_id
    if not entity_ids:
        return None
    row = _get_one(
        db,
        "SELECT workspace_id FROM companies WHERE id = :entity_id LIMIT 1",
        {"entity_id": entity_ids[0]},
    )
    return _parse_positive_int((row or {}).get("workspace_id"))


def _resolve_business_license_id(db: Session, workspace_id: int | None) -> int | None:
    if not workspace_id:
        return None
    row = _get_one(
        db,
        """
        SELECT id
        FROM licenses
        WHERE workspace_id = :workspace_id
        ORDER BY CASE WHEN status = 'active' THEN 0 ELSE 1 END, id DESC
        LIMIT 1
        """,
        {"workspace_id": workspace_id},
    )
    return _parse_positive_int((row or {}).get("id"))


def _validate_payroll_user_access_payload(
    db: Session,
    payload: dict[str, Any],
    *,
    entity_id: int,
    workspace_id: int | None,
) -> dict[str, str]:
    errors: dict[str, str] = {}
    entity_ids = _normalize_int_list(payload.get("entity_access"))
    department_values = _normalize_string_list(payload.get("department_access"))
    department_ids = [_parse_positive_int(value) for value in department_values]
    department_ids = [value for value in department_ids if value]
    payload["entity_access"] = [str(value) for value in entity_ids]
    payload["department_access"] = department_values

    if not entity_ids:
        errors["entity_access"] = "Select at least one entity."
    if not department_values:
        errors["department_access"] = "Select at least one department."

    if entity_ids:
        resolved_workspace_id = _resolve_workspace_id_for_entities(db, entity_ids, workspace_id)
        if not resolved_workspace_id:
            errors["entity_access"] = "Selected entity license could not be resolved."
        else:
            rows = _rows(
                db.execute(
                    text(
                        """
                        SELECT id
                        FROM companies
                        WHERE workspace_id = :workspace_id
                          AND id = ANY(:entity_ids)
                        """
                    ),
                    {"workspace_id": resolved_workspace_id, "entity_ids": entity_ids},
                )
            )
            if len(rows) != len(entity_ids):
                errors["entity_access"] = "One or more selected entities are invalid for this license."

    if department_ids:
        rows = _rows(
            db.execute(
                text(
                    """
                    SELECT id
                    FROM payroll_master_records
                    WHERE master_type = 'payroll_department'
                      AND id = ANY(:department_ids)
                      AND entity_id = ANY(:entity_ids)
                      AND deleted_at IS NULL
                    """
                ),
                {"department_ids": department_ids, "entity_ids": entity_ids or [int(entity_id or 0)]},
            )
        )
        if len(rows) != len(department_ids):
            errors["department_access"] = "One or more selected departments are invalid for the selected entity access."

    return errors


def _workspace_id_hint(user: LocalAuthUser, payload: dict[str, Any] | None = None) -> int | None:
    return _parse_positive_int((payload or {}).get("workspace_id")) or _parse_positive_int(getattr(user, "workspace_id", None))


def _normalize_payroll_role_to_workspace_role(raw: Any) -> str:
    role = str(raw or "").strip().lower()
    if "owner" in role:
        return "owner"
    if "admin" in role:
        return "admin"
    if "approver" in role or "reviewer" in role:
        return "reviewer"
    if "editor" in role or "hr" in role or "manager" in role:
        return "editor"
    return "viewer"


def _permissions_for_workspace_role(role: str) -> dict[str, bool]:
    if role in {"owner", "admin"}:
        return {
            "view": True,
            "open": True,
            "create": True,
            "edit": True,
            "delete": True,
            "export": True,
            "import": True,
            "approve": True,
            "reject": True,
            "configure": True,
        }
    if role == "editor":
        return {"view": True, "open": True, "create": True, "edit": True, "export": True, "import": True}
    if role == "reviewer":
        return {"view": True, "open": True, "export": True, "approve": True, "reject": True}
    return {"view": True, "open": True, "export": True}


def _sync_employee_payload(db: Session, employee_id: int | None, entity_id: int, updater) -> None:
    row = _load_employee_record(db, entity_id, employee_id)
    if not row:
        return
    payload = _json_dict(row.get("payload"))
    updater(payload)
    db.execute(
        text(
            """
            UPDATE payroll_master_records
            SET payload = CAST(:payload AS JSONB),
                updated_at = NOW()
            WHERE id = :employee_id
              AND entity_id = :entity_id
              AND master_type = 'employee'
              AND deleted_at IS NULL
            """
        ),
        {"payload": _json_dumps(payload), "employee_id": employee_id, "entity_id": entity_id},
    )


def _sync_payroll_user_employee_link(
    db: Session,
    *,
    payload: dict[str, Any],
    entity_id: int,
    previous_payload: dict[str, Any] | None = None,
) -> None:
    employee_id = _parse_positive_int(payload.get("linked_employee_id") or payload.get("employee_id"))
    previous_employee_id = _parse_positive_int((previous_payload or {}).get("linked_employee_id") or (previous_payload or {}).get("employee_id"))
    email = _normalize_email(payload.get("email"))
    status_text = str(payload.get("status") or "active").strip().lower()
    login_enabled = status_text == "active" and _normalize_bool(payload.get("is_login_enabled"), True)

    if previous_employee_id and previous_employee_id != employee_id:
        def clear_previous(employee_payload: dict[str, Any]) -> None:
            if not email or _normalize_email(employee_payload.get("linked_user_email")) == email:
                employee_payload.pop("linked_user_email", None)
                employee_payload.pop("login_user_name", None)
                employee_payload["user_account_linked"] = "Not Linked"
                employee_payload["is_login_enabled"] = False

        _sync_employee_payload(db, previous_employee_id, entity_id, clear_previous)

    if not employee_id:
        return

    def link_current(employee_payload: dict[str, Any]) -> None:
        employee_payload["linked_user_email"] = email
        employee_payload["login_user_name"] = _normalize_nullable_string(payload.get("user_name"))
        employee_payload["user_account_linked"] = "Linked"
        employee_payload["payroll_role"] = _normalize_nullable_string(payload.get("payroll_role"))
        employee_payload["is_login_enabled"] = login_enabled

    _sync_employee_payload(db, employee_id, entity_id, link_current)


def _sync_payroll_user_license_assignment(
    db: Session,
    user: LocalAuthUser,
    *,
    payload: dict[str, Any],
    entity_id: int,
) -> None:
    admin_user_id = _parse_positive_int(user.id)
    email = _normalize_nullable_string(payload.get("email"))
    entity_ids = _normalize_int_list(payload.get("entity_access"))
    if not admin_user_id or not email or not entity_ids:
        return

    workspace_id = _resolve_workspace_id_for_entities(db, entity_ids, _workspace_id_hint(user, payload))
    license_id = _resolve_business_license_id(db, workspace_id)
    if not workspace_id or not license_id:
        return

    role = _normalize_payroll_role_to_workspace_role(payload.get("payroll_role"))
    permissions = _permissions_for_workspace_role(role)
    assignment_status = "active" if str(payload.get("status") or "active").strip().lower() == "active" else "disabled"

    linked_user = _get_one(
        db,
        "SELECT id FROM global_users WHERE lower(email) = lower(:email) LIMIT 1",
        {"email": email},
    )
    assigned_user_id = _parse_positive_int((linked_user or {}).get("id"))

    existing = _get_one(
        db,
        """
        SELECT id, module_keys, module_entities, group_ids, permissions
        FROM business_user_assignments
        WHERE lower(trim(assigned_email)) = lower(trim(:email))
          AND workspace_id = :workspace_id
          AND status IN ('pending', 'invited', 'active', 'disabled')
        ORDER BY CASE WHEN status = 'active' THEN 0 WHEN status = 'pending' THEN 1 ELSE 2 END, updated_at DESC, id DESC
        LIMIT 1
        """,
        {"email": email, "workspace_id": workspace_id},
    )

    module_keys = _json_list((existing or {}).get("module_keys"))
    if "payroll" not in module_keys:
        module_keys.append("payroll")
    existing_permissions = _json_dict((existing or {}).get("permissions"))
    sync_params = {
        "admin_user_id": admin_user_id,
        "license_id": license_id,
        "workspace_id": workspace_id,
        "email": email.lower(),
        "name": _normalize_nullable_string(payload.get("user_name")),
        "assigned_user_id": assigned_user_id,
        "assignment_status": assignment_status,
        "role": role,
        "module_keys": _json_value_dumps(module_keys),
        "module_entities": _json_dumps(_json_dict((existing or {}).get("module_entities"))),
        "group_ids": _json_value_dumps(_json_list((existing or {}).get("group_ids"))),
        "entity_ids": _json_value_dumps(entity_ids),
        "permissions": _json_dumps({**existing_permissions, **permissions}),
        "assignment_id": (existing or {}).get("id"),
        "is_active_assignment": assignment_status == "active",
        "is_disabled_assignment": assignment_status == "disabled",
    }

    if existing:
        db.execute(
            text(
                """
                UPDATE business_user_assignments
                SET admin_user_id = :admin_user_id,
                    license_id = :license_id,
                    workspace_id = :workspace_id,
                    assigned_email = :email,
                    assigned_name = :name,
                    assigned_user_id = COALESCE(:assigned_user_id, assigned_user_id),
                    status = :assignment_status,
                    workspace_role = :role,
                    module_keys = CAST(:module_keys AS JSONB),
                    module_entities = CAST(:module_entities AS JSONB),
                    group_ids = CAST(:group_ids AS JSONB),
                    entity_ids = CAST(:entity_ids AS JSONB),
                    permissions = CAST(:permissions AS JSONB),
                    activated_at = CASE WHEN :is_active_assignment THEN COALESCE(activated_at, NOW()) ELSE activated_at END,
                    disabled_at = CASE WHEN :is_disabled_assignment THEN NOW() ELSE disabled_at END,
                    updated_at = NOW()
                WHERE id = :assignment_id
                """
            ),
            sync_params,
        )
    else:
        db.execute(
            text(
                """
                INSERT INTO business_user_assignments (
                    admin_user_id,
                    license_id,
                    workspace_id,
                    assigned_email,
                    assigned_name,
                    assigned_user_id,
                    status,
                    workspace_role,
                    module_keys,
                    module_entities,
                    group_ids,
                    entity_ids,
                    permissions,
                    created_by,
                    activated_at,
                    created_at,
                    updated_at
                )
                VALUES (
                    :admin_user_id,
                    :license_id,
                    :workspace_id,
                    :email,
                    :name,
                    :assigned_user_id,
                    :assignment_status,
                    :role,
                    CAST(:module_keys AS JSONB),
                    CAST(:module_entities AS JSONB),
                    CAST(:group_ids AS JSONB),
                    CAST(:entity_ids AS JSONB),
                    CAST(:permissions AS JSONB),
                    :admin_user_id,
                    CASE WHEN :is_active_assignment THEN NOW() ELSE NULL END,
                    NOW(),
                    NOW()
                )
                """
            ),
            sync_params,
        )

    if assigned_user_id:
        db.execute(
            text(
                """
                INSERT INTO workspace_user_access (user_id, workspace_id, is_active, created_at, updated_at)
                VALUES (:assigned_user_id, :workspace_id, :is_active_assignment, NOW(), NOW())
                ON CONFLICT (user_id, workspace_id)
                DO UPDATE SET is_active = EXCLUDED.is_active, updated_at = NOW()
                """
            ),
            sync_params,
        )
        db.execute(
            text(
                """
                INSERT INTO workspace_user_links (workspace_id, user_id, role, created_at)
                VALUES (:workspace_id, :assigned_user_id, :role, NOW())
                ON CONFLICT (workspace_id, user_id)
                DO UPDATE SET role = EXCLUDED.role
                """
            ),
            sync_params,
        )


def _ensure_default_master_records(db: Session, definition: MasterDefinition, entity_id: int) -> None:
    if not definition.default_records:
        return

    inserted = False
    for default_payload in definition.default_records:
        payload = dict(default_payload)
        record_code = _record_code(definition, payload)
        if not record_code:
            continue
        if _has_duplicate_code(db, entity_id=entity_id, master_type=definition.master_type, record_code=record_code):
            continue
        display_name = _display_name(definition, payload, record_code)
        db.execute(
            text(
                """
                INSERT INTO payroll_master_records (
                    entity_id, master_type, record_code, display_name, payload, setup_status, is_active, created_by, updated_by
                )
                VALUES (
                    :entity_id, :master_type, :record_code, :display_name, CAST(:payload AS JSONB), :setup_status, TRUE, NULL, NULL
                )
                """
            ),
            {
                "entity_id": entity_id,
                "master_type": definition.master_type,
                "record_code": record_code,
                "display_name": display_name,
                "payload": _json_dumps(payload),
                "setup_status": _setup_status(definition, payload),
            },
        )
        inserted = True

    if inserted:
        db.commit()


def _payload_params(
    definition: MasterDefinition,
    *,
    entity_id: int,
    payload: dict[str, Any],
    is_active: bool,
    user_id: int,
    record_id: int | None = None,
) -> dict[str, Any]:
    record_code = _record_code(definition, payload)
    return {
        "entity_id": entity_id,
        "master_type": definition.master_type,
        "record_code": record_code,
        "display_name": _display_name(definition, payload, record_code),
        "payload": _json_dumps(payload),
        "setup_status": _setup_status(definition, payload),
        "is_active": is_active,
        "user_id": user_id,
        "record_id": record_id,
    }


def list_master_records(
    db: Session,
    user: LocalAuthUser,
    *,
    master_route: str,
    entity_id: int | None,
    definitions: dict[str, MasterDefinition] | None = None,
    route_group_label: str = "Payroll business setting",
) -> dict[str, Any]:
    definition = _definition(master_route, definitions=definitions, route_group_label=route_group_label)
    normalized_entity_id = _require_payroll_admin(db, user, entity_id)
    _assert_entity_exists(db, normalized_entity_id)
    _ensure_default_master_records(db, definition, normalized_entity_id)
    rows = _rows(
        db.execute(
            text(
                """
                SELECT *
                FROM payroll_master_records
                WHERE entity_id = :entity_id
                  AND master_type = :master_type
                  AND deleted_at IS NULL
                ORDER BY is_active DESC, updated_at DESC, id DESC
                """
            ),
            {"entity_id": normalized_entity_id, "master_type": definition.master_type},
        )
    )
    return {"success": True, "data": [_serialize_row(row) for row in rows]}


def get_master_record(
    db: Session,
    user: LocalAuthUser,
    *,
    master_route: str,
    entity_id: int | None,
    record_id: int,
    definitions: dict[str, MasterDefinition] | None = None,
    route_group_label: str = "Payroll business setting",
) -> dict[str, Any]:
    definition = _definition(master_route, definitions=definitions, route_group_label=route_group_label)
    normalized_entity_id = _require_payroll_admin(db, user, entity_id)
    row = _get_one(
        db,
        """
        SELECT *
        FROM payroll_master_records
        WHERE id = :record_id
          AND entity_id = :entity_id
          AND master_type = :master_type
          AND deleted_at IS NULL
        LIMIT 1
        """,
        {"record_id": record_id, "entity_id": normalized_entity_id, "master_type": definition.master_type},
    )
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"{definition.label} record not found.")
    return {"success": True, "data": _serialize_row(row)}


def save_master_record(
    db: Session,
    user: LocalAuthUser,
    *,
    master_route: str,
    payload: dict[str, Any] | None,
    record_id: int | None = None,
    definitions: dict[str, MasterDefinition] | None = None,
    route_group_label: str = "Payroll business setting",
) -> dict[str, Any]:
    definition = _definition(master_route, definitions=definitions, route_group_label=route_group_label)
    body = dict(payload or {})
    entity_id = _parse_positive_int(body.get("entity_id"))
    normalized_entity_id = _require_payroll_admin(db, user, entity_id)
    _assert_entity_exists(db, normalized_entity_id)

    sanitized_payload = _sanitize_payload(body)
    save_mode = _normalize_save_mode(body.get("save_mode"))
    _validate_payload(
        db,
        definition,
        sanitized_payload,
        entity_id=normalized_entity_id,
        save_mode=save_mode,
        record_id=record_id,
        workspace_id=_workspace_id_hint(user, body),
        is_active=_normalize_bool(body.get("is_active"), True),
    )

    singleton_row = None if record_id else _get_singleton_record(db, definition, normalized_entity_id)
    current_record_id = record_id or (int(singleton_row["id"]) if singleton_row else None)
    record_code = _record_code(definition, sanitized_payload)
    if not singleton_row and _has_duplicate_code(
        db,
        entity_id=normalized_entity_id,
        master_type=definition.master_type,
        record_code=record_code,
        record_id=current_record_id,
    ):
        _duplicate_code_validation(definition)

    previous_payload: dict[str, Any] | None = None
    if record_id:
        current = _get_one(
            db,
            """
            SELECT *
            FROM payroll_master_records
            WHERE id = :record_id
              AND entity_id = :entity_id
              AND master_type = :master_type
              AND deleted_at IS NULL
            LIMIT 1
            """,
            {"record_id": record_id, "entity_id": normalized_entity_id, "master_type": definition.master_type},
        )
        if not current:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"{definition.label} record not found.")
        previous_payload = _json_dict(current.get("payload"))

    params = _payload_params(
        definition,
        entity_id=normalized_entity_id,
        payload=sanitized_payload,
        is_active=_normalize_bool(body.get("is_active"), True),
        user_id=user.id,
        record_id=current_record_id,
    )
    if current_record_id:
        row = _get_one(
            db,
            """
            UPDATE payroll_master_records
            SET record_code = :record_code,
                display_name = :display_name,
                payload = CAST(:payload AS JSONB),
                setup_status = :setup_status,
                is_active = :is_active,
                updated_by = :user_id,
                updated_at = NOW()
            WHERE id = :record_id
              AND entity_id = :entity_id
              AND master_type = :master_type
            RETURNING *
            """,
            params,
        )
        message = f"{definition.label} {'updated' if record_id else 'saved'} successfully."
    else:
        row = _get_one(
            db,
            """
            INSERT INTO payroll_master_records (
                entity_id, master_type, record_code, display_name, payload, setup_status, is_active, created_by, updated_by
            )
            VALUES (
                :entity_id, :master_type, :record_code, :display_name, CAST(:payload AS JSONB), :setup_status, :is_active, :user_id, :user_id
            )
            RETURNING *
            """,
            params,
        )
        message = f"{definition.label} saved successfully."
    if not row:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=f"Unable to save {definition.label.lower()}.")
    if definition.master_type == "payroll_user":
        _sync_payroll_user_license_assignment(db, user, payload=sanitized_payload, entity_id=normalized_entity_id)
        _sync_payroll_user_employee_link(
            db,
            payload=sanitized_payload,
            entity_id=normalized_entity_id,
            previous_payload=previous_payload,
        )
    db.commit()
    return {"success": True, "data": _serialize_row(row), "message": message}


def update_master_record_status(
    db: Session,
    user: LocalAuthUser,
    *,
    master_route: str,
    entity_id: int | None,
    record_id: int,
    is_active: Any,
    definitions: dict[str, MasterDefinition] | None = None,
    route_group_label: str = "Payroll business setting",
) -> dict[str, Any]:
    definition = _definition(master_route, definitions=definitions, route_group_label=route_group_label)
    normalized_entity_id = _require_payroll_admin(db, user, entity_id)
    current = _get_one(
        db,
        """
        SELECT *
        FROM payroll_master_records
        WHERE id = :record_id
          AND entity_id = :entity_id
          AND master_type = :master_type
          AND deleted_at IS NULL
        LIMIT 1
        """,
        {"record_id": record_id, "entity_id": normalized_entity_id, "master_type": definition.master_type},
    )
    if not current:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"{definition.label} record not found.")

    active = _normalize_bool(is_active, True)
    row = _get_one(
        db,
        """
        UPDATE payroll_master_records
        SET is_active = :is_active,
            updated_by = :user_id,
            updated_at = NOW()
        WHERE id = :record_id
          AND entity_id = :entity_id
          AND master_type = :master_type
          AND deleted_at IS NULL
        RETURNING *
        """,
        {
            "is_active": active,
            "user_id": user.id,
            "record_id": record_id,
            "entity_id": normalized_entity_id,
            "master_type": definition.master_type,
        },
    )
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"{definition.label} record not found.")
    if definition.master_type == "payroll_user":
        sync_payload = {
            **_json_dict(row.get("payload")),
            "status": (_json_dict(row.get("payload")).get("status") or "active") if active else "inactive",
            "is_login_enabled": _json_dict(row.get("payload")).get("is_login_enabled") if active else False,
        }
        _sync_payroll_user_license_assignment(db, user, payload=sync_payload, entity_id=normalized_entity_id)
        _sync_payroll_user_employee_link(db, payload=sync_payload, entity_id=normalized_entity_id)
    db.commit()
    return {
        "success": True,
        "data": _serialize_row(row),
        "message": f"{definition.label} {'activated' if active else 'deactivated'} successfully.",
    }


def delete_master_record(
    db: Session,
    user: LocalAuthUser,
    *,
    master_route: str,
    entity_id: int | None,
    record_id: int,
    definitions: dict[str, MasterDefinition] | None = None,
    route_group_label: str = "Payroll business setting",
) -> dict[str, Any]:
    definition = _definition(master_route, definitions=definitions, route_group_label=route_group_label)
    normalized_entity_id = _require_payroll_admin(db, user, entity_id)
    current = _get_one(
        db,
        """
        SELECT *
        FROM payroll_master_records
        WHERE id = :record_id
          AND entity_id = :entity_id
          AND master_type = :master_type
          AND deleted_at IS NULL
        LIMIT 1
        """,
        {"record_id": record_id, "entity_id": normalized_entity_id, "master_type": definition.master_type},
    )
    if not current:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"{definition.label} record not found.")

    if definition.master_type == "payroll_user":
        sync_payload = {**_json_dict(current.get("payload")), "status": "inactive", "is_login_enabled": False}
        _sync_payroll_user_license_assignment(db, user, payload=sync_payload, entity_id=normalized_entity_id)
        _sync_payroll_user_employee_link(db, payload=sync_payload, entity_id=normalized_entity_id)

    row = _get_one(
        db,
        """
        UPDATE payroll_master_records
        SET deleted_at = NOW(),
            is_active = FALSE,
            updated_by = :user_id,
            updated_at = NOW()
        WHERE id = :record_id
          AND entity_id = :entity_id
          AND master_type = :master_type
          AND deleted_at IS NULL
        RETURNING *
        """,
        {"user_id": user.id, "record_id": record_id, "entity_id": normalized_entity_id, "master_type": definition.master_type},
    )
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"{definition.label} record not found.")
    db.commit()
    return {"success": True, "data": _serialize_row(row), "message": f"{definition.label} deleted successfully."}

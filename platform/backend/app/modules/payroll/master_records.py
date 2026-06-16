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


def _json_dumps(payload: dict[str, Any]) -> str:
    return json.dumps(payload, ensure_ascii=True, default=str)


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


def _definition(master_route: str) -> MasterDefinition:
    definition = BUSINESS_SETTINGS_MASTER_DEFINITIONS.get(master_route)
    if not definition:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Payroll business setting route not found.")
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


def _validate_payload(
    db: Session,
    definition: MasterDefinition,
    payload: dict[str, Any],
    *,
    entity_id: int,
    save_mode: str,
    record_id: int | None = None,
) -> None:
    errors = _validate_general_payload(definition, payload, save_mode)
    if definition.master_type == "payroll_designation":
        errors.update(_validate_designation_payload(db, payload, entity_id=entity_id, record_id=record_id))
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
) -> dict[str, Any]:
    definition = _definition(master_route)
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
) -> dict[str, Any]:
    definition = _definition(master_route)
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
) -> dict[str, Any]:
    definition = _definition(master_route)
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
) -> dict[str, Any]:
    definition = _definition(master_route)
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
) -> dict[str, Any]:
    definition = _definition(master_route)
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

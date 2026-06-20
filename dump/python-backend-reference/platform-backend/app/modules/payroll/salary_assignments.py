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


EMPLOYEE_SALARY_ASSIGNMENT_FIELDS = [
    "employee_id",
    "employee_code",
    "employee_name",
    "department_id",
    "department_name",
    "designation_id",
    "designation_name",
    "salary_structure_id",
    "salary_structure_name",
    "fixed_monthly_salary",
    "annual_ctc",
    "pf_applicable",
    "existing_pf_member",
    "pf_deduct_on",
    "esi_applicable",
    "disabled_employee",
    "pt_applicable",
    "work_state",
    "tds_applicable",
    "tax_regime",
    "pan_available",
    "ot_applicable",
    "payroll_start_month",
    "effective_from",
    "effective_to",
    "status",
]

ASSIGNMENT_STATUS_VALUES = {"active", "inactive"}
ASSIGNMENT_TAX_REGIME_VALUES = {"old", "new"}
ASSIGNMENT_PF_DEDUCT_ON_VALUES = {"actual_salary", "wage_ceiling"}
YYYY_MM_RE = re.compile(r"^\d{4}-(0[1-9]|1[0-2])$")


def _rows(result: Any) -> list[dict[str, Any]]:
    return [dict(row) for row in result.mappings().all()]


def _get_one(db: Session, sql: str, params: dict[str, Any] | None = None) -> dict[str, Any] | None:
    rows = _rows(db.execute(text(sql), params or {}))
    return rows[0] if rows else None


def _parse_positive_int(raw: Any) -> int | None:
    if raw is None:
        return None
    try:
        value = int(str(raw).strip())
    except (TypeError, ValueError):
        return None
    return value if value > 0 else None


def _nullable_string(raw: Any, *, upper: bool = False, lower: bool = False) -> str | None:
    if raw is None:
        return None
    value = str(raw).strip()
    if not value:
        return None
    if upper:
        return value.upper()
    if lower:
        return value.lower()
    return value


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


def _normalize_decimal(raw: Any, fallback: float | None = None) -> float | None:
    if raw is None or raw == "" or isinstance(raw, bool):
        return fallback
    try:
        value = float(str(raw).strip())
    except (TypeError, ValueError):
        return fallback
    return value if math.isfinite(value) else fallback


def _to_number(raw: Any, fallback: float = 0) -> float:
    value = _normalize_decimal(raw)
    return fallback if value is None else value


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


def _serialize_assignment(row: dict[str, Any] | None) -> dict[str, Any] | None:
    if not row:
        return None
    data = dict(row)
    data["fixed_monthly_salary"] = _to_number(data.get("fixed_monthly_salary"))
    data["annual_ctc"] = _to_number(data.get("annual_ctc"))
    for field in [
        "pf_applicable",
        "existing_pf_member",
        "esi_applicable",
        "disabled_employee",
        "pt_applicable",
        "tds_applicable",
        "pan_available",
        "ot_applicable",
    ]:
        data[field] = bool(data.get(field))
    data["created_at"] = _iso_datetime(data.get("created_at"))
    data["updated_at"] = _iso_datetime(data.get("updated_at"))
    data["deleted_at"] = _iso_datetime(data.get("deleted_at"))
    return data


def _employee_option_from_row(row: dict[str, Any]) -> dict[str, Any]:
    payload = row.get("payload") or {}
    return {
        "id": row.get("id"),
        "employee_id": row.get("id"),
        "employee_code": str(payload.get("employee_code") or row.get("record_code") or "").strip().upper(),
        "employee_name": str(payload.get("display_name") or payload.get("employee_name") or row.get("display_name") or "").strip(),
        "department_id": _parse_positive_int(payload.get("department_id")),
        "department_name": _nullable_string(payload.get("department_name") or payload.get("department")),
        "designation_id": _parse_positive_int(payload.get("designation_id")),
        "designation_name": _nullable_string(payload.get("designation_name") or payload.get("designation")),
        "employee_category": payload.get("employee_category") or None,
    }


def _load_active_employees_for_assignment(db: Session, entity_id: int) -> list[dict[str, Any]]:
    rows = _rows(
        db.execute(
            text(
                """
                SELECT id, record_code, display_name, payload, is_active
                FROM payroll_master_records
                WHERE entity_id = :entity_id
                  AND master_type = 'employee'
                  AND deleted_at IS NULL
                  AND is_active = TRUE
                ORDER BY display_name ASC, id ASC
                """
            ),
            {"entity_id": entity_id},
        )
    )
    return [_employee_option_from_row(row) for row in rows]


def _load_employee_for_assignment(db: Session, entity_id: int, employee_id_or_code: Any) -> dict[str, Any] | None:
    employee_id = _parse_positive_int(employee_id_or_code)
    employee_code = None if employee_id else _nullable_string(employee_id_or_code)
    row = _get_one(
        db,
        """
        SELECT id, record_code, display_name, payload, is_active
        FROM payroll_master_records
        WHERE entity_id = :entity_id
          AND master_type = 'employee'
          AND deleted_at IS NULL
          AND is_active = TRUE
          AND (
            (:employee_id IS NOT NULL AND id = :employee_id)
            OR (:employee_code IS NOT NULL AND (
              lower(record_code) = lower(:employee_code)
              OR lower(payload->>'employee_code') = lower(:employee_code)
            ))
          )
        LIMIT 1
        """,
        {"entity_id": entity_id, "employee_id": employee_id, "employee_code": employee_code},
    )
    return _employee_option_from_row(row) if row else None


def _load_completed_salary_structure(db: Session, entity_id: int, salary_structure_id_or_name: Any) -> dict[str, Any] | None:
    salary_structure_id = _parse_positive_int(salary_structure_id_or_name)
    salary_structure_name = None if salary_structure_id else _nullable_string(salary_structure_id_or_name)
    return _get_one(
        db,
        """
        SELECT id, structure_name, structure_code
        FROM payroll_salary_structures
        WHERE entity_id = :entity_id
          AND deleted_at IS NULL
          AND is_active = TRUE
          AND setup_status = 'completed'
          AND (
            (:salary_structure_id IS NOT NULL AND id = :salary_structure_id)
            OR (:salary_structure_name IS NOT NULL AND (
              lower(structure_code) = lower(:salary_structure_name)
              OR lower(structure_name) = lower(:salary_structure_name)
            ))
          )
        LIMIT 1
        """,
        {
            "entity_id": entity_id,
            "salary_structure_id": salary_structure_id,
            "salary_structure_name": salary_structure_name,
        },
    )


def _normalize_assignment_payload(raw: dict[str, Any]) -> dict[str, Any]:
    payload = dict(raw or {})
    payload["entity_id"] = _parse_positive_int(payload.get("entity_id"))
    payload["employee_id"] = _parse_positive_int(payload.get("employee_id"))
    payload["employee_code"] = _nullable_string(payload.get("employee_code"), upper=True)
    payload["employee_name"] = _nullable_string(payload.get("employee_name"))
    payload["department_id"] = _parse_positive_int(payload.get("department_id"))
    payload["department_name"] = _nullable_string(payload.get("department_name") or payload.get("department"))
    payload["designation_id"] = _parse_positive_int(payload.get("designation_id"))
    payload["designation_name"] = _nullable_string(payload.get("designation_name") or payload.get("designation"))
    payload["salary_structure_id"] = _parse_positive_int(payload.get("salary_structure_id"))
    payload["salary_structure_name"] = _nullable_string(payload.get("salary_structure_name") or payload.get("salary_structure"))
    payload["fixed_monthly_salary"] = _normalize_decimal(
        payload.get("fixed_monthly_salary") if payload.get("fixed_monthly_salary") is not None else payload.get("monthly_salary"),
        None,
    )
    payload["annual_ctc"] = _normalize_decimal(
        payload.get("annual_ctc"),
        payload["fixed_monthly_salary"] * 12 if payload.get("fixed_monthly_salary") else 0,
    )
    payload["pf_applicable"] = _normalize_bool(payload.get("pf_applicable"), False)
    payload["existing_pf_member"] = _normalize_bool(payload.get("existing_pf_member"), False)
    payload["pf_deduct_on"] = _nullable_string(payload.get("pf_deduct_on")) or (
        "actual_salary" if _normalize_bool(payload.get("deduct_on_actual_salary"), False) else "wage_ceiling"
    )
    payload["esi_applicable"] = _normalize_bool(payload.get("esi_applicable"), False)
    payload["disabled_employee"] = _normalize_bool(payload.get("disabled_employee"), False)
    payload["pt_applicable"] = _normalize_bool(payload.get("pt_applicable"), False)
    payload["work_state"] = _nullable_string(payload.get("work_state")) or "Karnataka"
    payload["tds_applicable"] = _normalize_bool(payload.get("tds_applicable"), False)
    payload["tax_regime"] = _nullable_string(payload.get("tax_regime")) or "new"
    payload["pan_available"] = _normalize_bool(payload.get("pan_available"), True)
    payload["ot_applicable"] = _normalize_bool(payload.get("ot_applicable"), False)
    payload["payroll_start_month"] = _nullable_string(payload.get("payroll_start_month"))
    payload["effective_from"] = _nullable_string(payload.get("effective_from"))
    payload["effective_to"] = _nullable_string(payload.get("effective_to"))
    payload["status"] = _nullable_string(payload.get("status"), lower=True) or "active"
    return payload


def _validate_assignment_payload(
    db: Session,
    payload: dict[str, Any],
    *,
    entity_id: int,
    record_id: int | None = None,
) -> dict[str, str]:
    errors: dict[str, str] = {}
    if not payload.get("employee_id") and not payload.get("employee_code"):
        errors["employee_code"] = "Employee Code is required."
    if not payload.get("salary_structure_id") and not payload.get("salary_structure_name"):
        errors["salary_structure_id"] = "Salary Structure is required."
    if payload.get("fixed_monthly_salary") is None or payload.get("fixed_monthly_salary") <= 0:
        errors["fixed_monthly_salary"] = "Fixed Monthly Salary is required."
    if not payload.get("payroll_start_month"):
        errors["payroll_start_month"] = "Payroll Start Month is required."
    if not payload.get("effective_from"):
        errors["effective_from"] = "Effective From Month is required."
    for field in ["payroll_start_month", "effective_from", "effective_to"]:
        if payload.get(field) and not YYYY_MM_RE.match(payload[field]):
            errors[field] = "Month must be in YYYY-MM format."
    if payload.get("effective_from") and payload.get("effective_to") and payload["effective_to"] < payload["effective_from"]:
        errors["effective_to"] = "Effective To cannot be before Effective From."
    if payload.get("status") not in ASSIGNMENT_STATUS_VALUES:
        errors["status"] = "Select a valid status."
    if payload.get("tax_regime") not in ASSIGNMENT_TAX_REGIME_VALUES:
        errors["tax_regime"] = "Select a valid tax regime."
    if payload.get("pf_deduct_on") not in ASSIGNMENT_PF_DEDUCT_ON_VALUES:
        errors["pf_deduct_on"] = "Select a valid PF deduction basis."

    employee = _load_employee_for_assignment(db, entity_id, payload.get("employee_id") or payload.get("employee_code"))
    if not employee:
        errors["employee_code"] = "Select a valid active employee."
    else:
        payload["employee_id"] = employee["employee_id"]
        payload["employee_code"] = employee["employee_code"]
        payload["employee_name"] = employee["employee_name"]
        payload["department_id"] = employee["department_id"]
        payload["department_name"] = employee["department_name"]
        payload["designation_id"] = employee["designation_id"]
        payload["designation_name"] = employee["designation_name"]

    salary_structure = _load_completed_salary_structure(
        db,
        entity_id,
        payload.get("salary_structure_id") or payload.get("salary_structure_name"),
    )
    if not salary_structure:
        errors["salary_structure_id"] = "Select a valid completed salary structure."
    else:
        payload["salary_structure_id"] = salary_structure["id"]
        payload["salary_structure_name"] = salary_structure.get("structure_name") or salary_structure.get("structure_code")

    if payload.get("annual_ctc") is None or payload.get("annual_ctc") < 0:
        errors["annual_ctc"] = "Annual CTC must be zero or greater."

    if not errors and payload.get("status") == "active":
        duplicate = _get_one(
            db,
            """
            SELECT 1
            FROM payroll_employee_salary_assignments
            WHERE entity_id = :entity_id
              AND employee_id = :employee_id
              AND status = 'active'
              AND deleted_at IS NULL
              AND (:record_id IS NULL OR id <> :record_id)
              AND (
                payroll_start_month = :payroll_start_month
                OR (
                  effective_from <= COALESCE(:effective_to, '9999-12')
                  AND COALESCE(effective_to, '9999-12') >= :effective_from
                )
              )
            LIMIT 1
            """,
            {
                "entity_id": entity_id,
                "employee_id": payload["employee_id"],
                "record_id": record_id,
                "payroll_start_month": payload["payroll_start_month"],
                "effective_from": payload["effective_from"],
                "effective_to": payload.get("effective_to"),
            },
        )
        if duplicate:
            errors["employee_code"] = "One active salary assignment already exists for this employee and payroll month/effective period."

    return errors


def _is_unique_violation(exc: Exception) -> bool:
    code = getattr(exc, "code", None)
    orig = getattr(exc, "orig", None)
    return code == "23505" or getattr(orig, "pgcode", None) == "23505" or getattr(orig, "sqlstate", None) == "23505"


def _http_exception_messages(exc: HTTPException) -> list[str]:
    detail = exc.detail
    if isinstance(detail, dict) and isinstance(detail.get("errors"), dict):
        return [str(value) for value in detail["errors"].values()]
    if isinstance(detail, dict) and detail.get("detail"):
        return [str(detail["detail"])]
    return [str(detail)]


def _build_insert_sql() -> str:
    columns = ["entity_id", *EMPLOYEE_SALARY_ASSIGNMENT_FIELDS, "created_by", "updated_by"]
    return f"""
        INSERT INTO payroll_employee_salary_assignments ({", ".join(columns)})
        VALUES ({", ".join(f":{column}" for column in columns)})
        RETURNING *
    """


def _build_update_sql() -> str:
    assignments = [*(f"{field} = :{field}" for field in EMPLOYEE_SALARY_ASSIGNMENT_FIELDS), "updated_by = :updated_by", "updated_at = NOW()"]
    return f"""
        UPDATE payroll_employee_salary_assignments
        SET {", ".join(assignments)}
        WHERE id = :record_id AND entity_id = :entity_id AND deleted_at IS NULL
        RETURNING *
    """


ASSIGNMENT_INSERT_SQL = _build_insert_sql()
ASSIGNMENT_UPDATE_SQL = _build_update_sql()


def _save_assignment_row(
    db: Session,
    *,
    payload: dict[str, Any],
    entity_id: int,
    user_id: int,
    record_id: int | None = None,
) -> dict[str, Any]:
    params = {
        "entity_id": entity_id,
        **{field: payload.get(field) for field in EMPLOYEE_SALARY_ASSIGNMENT_FIELDS},
        "created_by": user_id,
        "updated_by": user_id,
    }
    try:
        if record_id:
            current = _get_one(
                db,
                """
                SELECT id
                FROM payroll_employee_salary_assignments
                WHERE id = :record_id AND entity_id = :entity_id AND deleted_at IS NULL
                LIMIT 1
                """,
                {"record_id": record_id, "entity_id": entity_id},
            )
            if not current:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Employee salary assignment not found.")
            params["record_id"] = record_id
            row = _get_one(db, ASSIGNMENT_UPDATE_SQL, params)
        else:
            row = _get_one(db, ASSIGNMENT_INSERT_SQL, params)
    except Exception as exc:
        if _is_unique_violation(exc):
            _raise_validation({"employee_code": "One active salary assignment already exists for this employee and payroll month."})
        raise
    if not row:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Unable to save employee salary assignment.")
    return _serialize_assignment(row) or {}


def _list_assignment_rows(db: Session, entity_id: int) -> list[dict[str, Any]]:
    return [
        _serialize_assignment(row) or {}
        for row in _rows(
            db.execute(
                text(
                    """
                    SELECT *
                    FROM payroll_employee_salary_assignments
                    WHERE entity_id = :entity_id AND deleted_at IS NULL
                    ORDER BY status ASC, employee_name ASC, effective_from DESC, id DESC
                    """
                ),
                {"entity_id": entity_id},
            )
        )
    ]


def salary_assignment_options(db: Session, user: LocalAuthUser, *, entity_id: int | None) -> dict[str, Any]:
    normalized_entity_id = _require_payroll_admin(db, user, entity_id)
    _assert_entity_exists(db, normalized_entity_id)
    structures = _rows(
        db.execute(
            text(
                """
                SELECT id, structure_name, structure_code
                FROM payroll_salary_structures
                WHERE entity_id = :entity_id
                  AND deleted_at IS NULL
                  AND is_active = TRUE
                  AND setup_status = 'completed'
                ORDER BY structure_name ASC, id ASC
                """
            ),
            {"entity_id": normalized_entity_id},
        )
    )
    return {
        "success": True,
        "data": {
            "employees": _load_active_employees_for_assignment(db, normalized_entity_id),
            "salary_structures": structures,
        },
    }


def list_salary_assignments(db: Session, user: LocalAuthUser, *, entity_id: int | None) -> dict[str, Any]:
    normalized_entity_id = _require_payroll_admin(db, user, entity_id)
    _assert_entity_exists(db, normalized_entity_id)
    return {"success": True, "data": _list_assignment_rows(db, normalized_entity_id)}


def export_salary_assignments(db: Session, user: LocalAuthUser, *, entity_id: int | None) -> dict[str, Any]:
    normalized_entity_id = _require_payroll_admin(db, user, entity_id)
    _assert_entity_exists(db, normalized_entity_id)
    rows = [
        {
            "Employee Code": assignment.get("employee_code") or "",
            "Employee Name": assignment.get("employee_name") or "",
            "Department": assignment.get("department_name") or "",
            "Designation": assignment.get("designation_name") or "",
            "Salary Structure": assignment.get("salary_structure_name") or "",
            "Monthly Salary": assignment.get("fixed_monthly_salary"),
            "Annual CTC": assignment.get("annual_ctc"),
            "PF": assignment.get("pf_applicable"),
            "ESI": assignment.get("esi_applicable"),
            "PT": assignment.get("pt_applicable"),
            "TDS": assignment.get("tds_applicable"),
            "OT": assignment.get("ot_applicable"),
            "Effective From": assignment.get("effective_from") or "",
            "Effective To": assignment.get("effective_to") or "",
            "Status": assignment.get("status") or "",
        }
        for assignment in _list_assignment_rows(db, normalized_entity_id)
    ]
    return {
        "success": True,
        "data": {
            "columns": [
                "Employee Code",
                "Employee Name",
                "Department",
                "Designation",
                "Salary Structure",
                "Monthly Salary",
                "Annual CTC",
                "PF",
                "ESI",
                "PT",
                "TDS",
                "OT",
                "Effective From",
                "Effective To",
                "Status",
            ],
            "rows": rows,
        },
    }


def import_salary_assignments(db: Session, user: LocalAuthUser, *, payload: dict[str, Any]) -> dict[str, Any]:
    entity_id = _parse_positive_int((payload or {}).get("entity_id"))
    normalized_entity_id = _require_payroll_admin(db, user, entity_id)
    _assert_entity_exists(db, normalized_entity_id)
    rows = (payload or {}).get("rows")
    import_rows = rows if isinstance(rows, list) else []
    commit = _normalize_bool((payload or {}).get("commit"), False)
    row_errors: list[dict[str, Any]] = []
    valid_payloads: list[dict[str, Any]] = []
    seen_import_keys: dict[str, int] = {}

    for index, row in enumerate(import_rows):
        row_number = index + 2
        assignment_payload = _normalize_assignment_payload(
            {
                "entity_id": normalized_entity_id,
                "employee_code": _read_import_value(row, "Employee Code"),
                "employee_name": _read_import_value(row, "Employee Name"),
                "salary_structure_name": _read_import_value(row, "Salary Structure"),
                "fixed_monthly_salary": _read_import_value(row, "Monthly Salary", "Fixed Monthly Salary"),
                "annual_ctc": _read_import_value(row, "Annual CTC"),
                "pf_applicable": _read_import_value(row, "PF Applicable", "PF"),
                "esi_applicable": _read_import_value(row, "ESI Applicable", "ESI"),
                "pt_applicable": _read_import_value(row, "PT Applicable", "PT"),
                "tds_applicable": _read_import_value(row, "TDS Applicable", "TDS"),
                "ot_applicable": _read_import_value(row, "OT Applicable", "OT"),
                "payroll_start_month": _read_import_value(row, "Payroll Start Month"),
                "effective_from": _read_import_value(row, "Effective From"),
                "effective_to": _read_import_value(row, "Effective To"),
                "status": "active",
            }
        )
        errors = _validate_assignment_payload(db, assignment_payload, entity_id=normalized_entity_id)
        import_key = f"{assignment_payload.get('employee_code') or ''}|{assignment_payload.get('payroll_start_month') or ''}|{assignment_payload.get('effective_from') or ''}".lower()
        if import_key != "||" and import_key in seen_import_keys:
            errors["employee_code"] = f"Duplicate row in import file. First duplicate appears on row {seen_import_keys[import_key]}."
        else:
            seen_import_keys[import_key] = row_number
        if errors:
            row_errors.append(
                {
                    "row_number": row_number,
                    "employee_code": assignment_payload.get("employee_code") or "",
                    "errors": list(errors.values()),
                }
            )
        else:
            valid_payloads.append(assignment_payload)

    imported: list[dict[str, Any]] = []
    if commit:
        for assignment_payload in valid_payloads:
            try:
                imported.append(
                    _save_assignment_row(
                        db,
                        payload=assignment_payload,
                        entity_id=normalized_entity_id,
                        user_id=user.id,
                    )
                )
            except HTTPException as exc:
                row_errors.append(
                    {
                        "row_number": None,
                        "employee_code": assignment_payload.get("employee_code") or "",
                        "errors": _http_exception_messages(exc),
                    }
                )
                continue
    db.commit()

    return {
        "success": True,
        "data": {
            "total_rows": len(import_rows),
            "valid_rows": len(valid_payloads),
            "error_rows": len(row_errors),
            "row_errors": row_errors,
            "imported": imported,
        },
        "message": (
            "Valid salary assignments imported. Invalid rows were rejected."
            if commit and row_errors
            else "Employee salary assignment import completed successfully."
            if commit
            else "Employee salary assignment import preview completed."
        ),
    }


def _load_assignment_row(db: Session, *, entity_id: int, record_id: int) -> dict[str, Any] | None:
    return _get_one(
        db,
        """
        SELECT *
        FROM payroll_employee_salary_assignments
        WHERE id = :record_id AND entity_id = :entity_id AND deleted_at IS NULL
        LIMIT 1
        """,
        {"record_id": record_id, "entity_id": entity_id},
    )


def get_salary_assignment(
    db: Session,
    user: LocalAuthUser,
    *,
    entity_id: int | None,
    record_id: int,
) -> dict[str, Any]:
    normalized_entity_id = _require_payroll_admin(db, user, entity_id)
    row = _load_assignment_row(db, entity_id=normalized_entity_id, record_id=record_id)
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Employee salary assignment not found.")
    return {"success": True, "data": _serialize_assignment(row)}


def save_salary_assignment(
    db: Session,
    user: LocalAuthUser,
    *,
    payload: dict[str, Any],
    record_id: int | None = None,
) -> dict[str, Any]:
    normalized_payload = _normalize_assignment_payload(payload)
    entity_id = _parse_positive_int(normalized_payload.get("entity_id"))
    normalized_entity_id = _require_payroll_admin(db, user, entity_id)
    _assert_entity_exists(db, normalized_entity_id)
    errors = _validate_assignment_payload(db, normalized_payload, entity_id=normalized_entity_id, record_id=record_id)
    _raise_validation(errors)
    row = _save_assignment_row(
        db,
        payload=normalized_payload,
        entity_id=normalized_entity_id,
        user_id=user.id,
        record_id=record_id,
    )
    db.commit()
    return {
        "success": True,
        "data": row,
        "message": "Employee salary assignment updated successfully." if record_id else "Employee salary assignment saved successfully.",
    }


def _assignment_used_in_payroll_processing(db: Session, entity_id: int, assignment: dict[str, Any]) -> bool:
    table = _get_one(db, "SELECT to_regclass('public.payroll_monthly_processing') AS table_name")
    if not table or not table.get("table_name"):
        return False
    row = _get_one(
        db,
        """
        SELECT 1
        FROM payroll_monthly_processing
        WHERE entity_id = :entity_id
          AND employee_id = :employee_id
          AND payroll_month >= :effective_from
          AND payroll_month <= COALESCE(:effective_to, '9999-12')
        LIMIT 1
        """,
        {
            "entity_id": entity_id,
            "employee_id": assignment.get("employee_id"),
            "effective_from": assignment.get("effective_from"),
            "effective_to": assignment.get("effective_to"),
        },
    )
    return row is not None


def delete_salary_assignment(
    db: Session,
    user: LocalAuthUser,
    *,
    entity_id: int | None,
    record_id: int,
) -> dict[str, Any]:
    normalized_entity_id = _require_payroll_admin(db, user, entity_id)
    assignment_row = _load_assignment_row(db, entity_id=normalized_entity_id, record_id=record_id)
    if not assignment_row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Employee salary assignment not found.")
    assignment = _serialize_assignment(assignment_row) or {}
    if _assignment_used_in_payroll_processing(db, normalized_entity_id, assignment):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Assignment already used in payroll processing and cannot be deleted.",
        )
    row = _get_one(
        db,
        """
        UPDATE payroll_employee_salary_assignments
        SET deleted_at = NOW(),
            status = 'inactive',
            updated_by = :updated_by,
            updated_at = NOW()
        WHERE id = :record_id AND entity_id = :entity_id AND deleted_at IS NULL
        RETURNING *
        """,
        {"record_id": record_id, "entity_id": normalized_entity_id, "updated_by": user.id},
    )
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Employee salary assignment not found.")
    db.commit()
    return {
        "success": True,
        "data": _serialize_assignment(row),
        "message": "Employee salary assignment deleted successfully.",
    }

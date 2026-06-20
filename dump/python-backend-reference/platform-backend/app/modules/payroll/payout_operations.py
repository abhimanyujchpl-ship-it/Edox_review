from __future__ import annotations

from typing import Any
import json

from fastapi import HTTPException, status
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.core.security import LocalAuthUser
from app.modules.payroll.access import require_payroll_access_context
from app.modules.payroll.approval_operations import (
    APPROVAL_STATUSES,
    ApprovalDefinition,
    _assert_entity_exists,
    _has_value,
    _insert_operation,
    _json_dict,
    _load_operation_row,
    _normalize_status,
    _parse_number,
    _parse_positive_int,
    _raise_validation,
    _rows,
    _sanitize_payload,
    _serialize_row,
    _update_operation,
    _validate_payload,
)


PAYOUT_OPERATION_FORBIDDEN_MESSAGE = "You do not have permission to access this payroll resource."

PAYOUT_OPERATION_DEFINITIONS: dict[str, ApprovalDefinition] = {
    "advances-loans": ApprovalDefinition(
        route="advances-loans",
        table_name="payroll_employee_loans_advances",
        label="Advances and Loans",
        default_status="pending_disbursement",
        allowed_statuses=(
            "pending_disbursement",
            "disbursed",
            "recovery_in_progress",
            "closed",
            "cancelled",
            *APPROVAL_STATUSES,
        ),
        amount_field="amount",
        operation_date_field="requested_date",
        operation_key_field="request_code",
        required_fields=("employee_name", "request_type", "amount", "requested_date", "repayment_start_month", "installments", "status"),
    ),
    "payouts/reimbursements": ApprovalDefinition(
        route="payouts/reimbursements",
        table_name="payroll_reimbursements",
        label="Payout Reimbursement",
        default_status="pending_payment",
        allowed_statuses=(*APPROVAL_STATUSES, "ready_for_payout", "pending_payment", "paid", "held"),
        amount_field="approved_amount",
        operation_date_field="claim_date",
        operation_key_field="claim_code",
        required_fields=("employee_name", "expense_type", "claim_date", "approved_amount", "status"),
    ),
}
NATIVE_PAYOUT_OPERATION_ROUTES = tuple(PAYOUT_OPERATION_DEFINITIONS)


def _definition(operation_route: str) -> ApprovalDefinition:
    definition = PAYOUT_OPERATION_DEFINITIONS.get(operation_route)
    if not definition:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Payout operation route not found.")
    return definition


def _require_payout_operation_admin(db: Session, user: LocalAuthUser, entity_id: int | None) -> int:
    normalized_entity_id, context = require_payroll_access_context(db, user, entity_id)
    if context.get("role_category") != "admin":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=PAYOUT_OPERATION_FORBIDDEN_MESSAGE)
    return normalized_entity_id


def _validate_payout_payload(definition: ApprovalDefinition, payload: dict[str, Any], status_value: str) -> dict[str, str]:
    errors = _validate_payload(definition, payload, status_value)
    installments_raw = payload.get("installments") if "installments" in payload else payload.get("number_of_installments")
    if _has_value(installments_raw):
        installments = _parse_number(installments_raw)
        if installments is None or int(installments) <= 0:
            errors["installments"] = "Installment count must be greater than zero."
    emi_raw = payload.get("emi_amount")
    if _has_value(emi_raw):
        emi_amount = _parse_number(emi_raw)
        if emi_amount is None or emi_amount < 0:
            errors["emi_amount"] = "EMI amount must be valid."
    return errors


def list_payout_operations(
    db: Session,
    user: LocalAuthUser,
    *,
    operation_route: str,
    entity_id: int | None,
    month: str | None = None,
    date_value: str | None = None,
    status_value: str | None = None,
) -> dict[str, Any]:
    definition = _definition(operation_route)
    normalized_entity_id = _require_payout_operation_admin(db, user, entity_id)
    _assert_entity_exists(db, normalized_entity_id)
    params: dict[str, Any] = {"entity_id": normalized_entity_id}
    where = ["entity_id = :entity_id", "deleted_at IS NULL"]
    if month:
        params["month"] = str(month)
        where.append("payroll_month = :month")
    if date_value:
        params["date_value"] = str(date_value)
        where.append("operation_date = :date_value")
    if status_value:
        params["status_value"] = str(status_value).strip().lower()
        where.append("status = :status_value")
    rows = _rows(
        db.execute(
            text(
                f"""
                SELECT *
                FROM {definition.table_name}
                WHERE {" AND ".join(where)}
                ORDER BY updated_at DESC, id DESC
                """
            ),
            params,
        )
    )
    return {"success": True, "data": [_serialize_row(row) for row in rows]}


def get_payout_operation(
    db: Session,
    user: LocalAuthUser,
    *,
    operation_route: str,
    entity_id: int | None,
    record_id: int,
) -> dict[str, Any]:
    definition = _definition(operation_route)
    normalized_entity_id = _require_payout_operation_admin(db, user, entity_id)
    row = _load_operation_row(db, definition, normalized_entity_id, record_id)
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"{definition.label} record not found.")
    return {"success": True, "data": _serialize_row(row)}


def save_payout_operation(
    db: Session,
    user: LocalAuthUser,
    *,
    operation_route: str,
    payload: dict[str, Any],
    record_id: int | None = None,
) -> dict[str, Any]:
    definition = _definition(operation_route)
    entity_id = _require_payout_operation_admin(db, user, _parse_positive_int(payload.get("entity_id")))
    _assert_entity_exists(db, entity_id)
    current = _load_operation_row(db, definition, entity_id, record_id) if record_id else None
    if record_id and not current:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"{definition.label} record not found.")

    operation_payload = _sanitize_payload(payload)
    status_value = _normalize_status(definition, operation_payload.get("status") or (current or {}).get("status"))
    operation_payload["status"] = status_value
    _raise_validation(_validate_payout_payload(definition, operation_payload, status_value))
    user_id = _parse_positive_int(getattr(user, "id", None))
    if record_id:
        row = _update_operation(db, definition, entity_id, record_id, operation_payload, status_value, user_id)
        message = f"{definition.label} updated successfully."
    else:
        row = _insert_operation(db, definition, entity_id, operation_payload, status_value, user_id)
        message = f"{definition.label} saved successfully."
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"{definition.label} record not found.")
    db.commit()
    return {"success": True, "data": _serialize_row(row), "message": message}


def update_payout_operation_status(
    db: Session,
    user: LocalAuthUser,
    *,
    operation_route: str,
    entity_id: int | None,
    record_id: int,
    status_value: str | None,
    remarks: str | None = None,
) -> dict[str, Any]:
    definition = _definition(operation_route)
    normalized_entity_id = _require_payout_operation_admin(db, user, entity_id)
    current = _load_operation_row(db, definition, normalized_entity_id, record_id)
    if not current:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"{definition.label} record not found.")
    normalized_status = _normalize_status(definition, status_value)
    if normalized_status not in definition.allowed_statuses:
        _raise_validation({"status": "Select a valid status."})

    payload = {**_json_dict(current.get("payload")), **({"approver_remarks": str(remarks)} if _has_value(remarks) else {}), "status": normalized_status}
    rows = _rows(
        db.execute(
            text(
                f"""
                UPDATE {definition.table_name}
                SET status = :status,
                    payload = CAST(:payload AS jsonb),
                    updated_by = :user_id,
                    updated_at = NOW()
                WHERE id = :record_id
                  AND entity_id = :entity_id
                  AND deleted_at IS NULL
                RETURNING *
                """
            ),
            {
                "status": normalized_status,
                "payload": json.dumps(payload),
                "user_id": _parse_positive_int(getattr(user, "id", None)),
                "record_id": record_id,
                "entity_id": normalized_entity_id,
            },
        )
    )
    if not rows:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"{definition.label} record not found.")
    db.commit()
    return {"success": True, "data": _serialize_row(rows[0]), "message": f"{definition.label} status updated successfully."}


def delete_payout_operation(
    db: Session,
    user: LocalAuthUser,
    *,
    operation_route: str,
    entity_id: int | None,
    record_id: int,
) -> dict[str, Any]:
    definition = _definition(operation_route)
    normalized_entity_id = _require_payout_operation_admin(db, user, entity_id)
    rows = _rows(
        db.execute(
            text(
                f"""
                UPDATE {definition.table_name}
                SET deleted_at = NOW(),
                    updated_by = :user_id,
                    updated_at = NOW()
                WHERE id = :record_id
                  AND entity_id = :entity_id
                  AND deleted_at IS NULL
                RETURNING *
                """
            ),
            {
                "record_id": record_id,
                "entity_id": normalized_entity_id,
                "user_id": _parse_positive_int(getattr(user, "id", None)),
            },
        )
    )
    if not rows:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"{definition.label} record not found.")
    db.commit()
    return {"success": True, "data": _serialize_row(rows[0]), "message": f"{definition.label} deleted successfully."}

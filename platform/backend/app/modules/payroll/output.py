from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
import json
import re
from typing import Any

from fastapi import HTTPException, status
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.core.security import LocalAuthUser
from app.modules.payroll.access import require_payroll_access_context


PAYROLL_OUTPUT_FORBIDDEN_MESSAGE = "You do not have permission to access this payroll resource."
YYYY_MM_DD_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
INDIA_TIMEZONE = timezone(timedelta(hours=5, minutes=30))

STATUTORY_REPORTS = {
    "esic-flag-report",
    "epf-summary",
    "uan-flag-report",
    "epf-ecr-report",
    "esi-summary",
    "esic-return-report",
    "investment-declaration-report",
    "proof-of-investment-report",
    "tds-report",
}

ATTENDANCE_REPORTS = {
    "live-tracking-report",
    "live-tracking-attendance-report",
    "gps-internet-compliance-report",
    "check-in-check-out-report",
    "biometric-punch-logs",
    "attendance-muster-roll",
    "attendance-muster",
    "employee-present-absent-status",
    "daily-in-out-report",
    "deviation-report",
    "monthly-check-in-check-out",
}

LEAVE_REPORTS = {
    "applied-leaves-report",
    "employee-leave-balance",
    "leave-taken-and-balance",
    "leave-balance",
    "leave-register",
    "lop-report",
    "pending-leave-report",
    "monthly-leave-summary",
    "department-wise-leave-report",
}

REPORT_TITLES = {
    "payment-advice": "Payment Advice",
    "employee-pay-summary": "Employee Pay Summary",
    "payroll-liability-summary": "Payroll Liability Summary",
    "disbursement-report": "Disbursement Report",
    "disbursement": "Disbursement Report",
    "ctc-report": "CTC Report",
    "voucher-report": "Voucher Report",
    "missed-punch-report": "Missed Punch Report",
    "billing-report": "Billing Report",
    "applied-leaves-report": "Applied Leaves Report",
    "employee-leave-balance": "Employee Leave Balance",
    "leave-taken-and-balance": "Leave Taken and Balance",
    "leave-balance": "Leave Balance",
    "leave-register": "Leave Register",
    "lop-report": "LOP Report",
    "pending-leave-report": "Pending Leave Report",
    "monthly-leave-summary": "Monthly Leave Summary",
    "department-wise-leave-report": "Department-wise Leave Report",
}

NOTIFICATION_STATUSES = {"draft", "scheduled", "sent", "cancelled"}
TICKET_STATUSES = {"open", "in_progress", "resolved", "closed"}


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


def _date_text(value: Any) -> str | None:
    if value is None or value == "":
        return None
    if isinstance(value, datetime):
        return value.date().isoformat()
    if isinstance(value, date):
        return value.isoformat()
    raw = str(value).strip()
    if not raw:
        return None
    return raw[:10]


def _number(raw: Any) -> float:
    if raw is None or raw == "":
        return 0.0
    try:
        value = float(str(raw).strip())
    except (TypeError, ValueError):
        return 0.0
    return value if value == value and value not in {float("inf"), float("-inf")} else 0.0


def _assert_entity_exists(db: Session, entity_id: int) -> None:
    rows = _rows(db.execute(text("SELECT 1 FROM companies WHERE id = :entity_id LIMIT 1"), {"entity_id": entity_id}))
    if not rows:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Selected entity does not exist.")


def _require_payroll_admin(db: Session, user: LocalAuthUser, entity_id: int | None) -> int:
    normalized_entity_id, context = require_payroll_access_context(db, user, entity_id)
    if context.get("role_category") != "admin":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=PAYROLL_OUTPUT_FORBIDDEN_MESSAGE)
    return normalized_entity_id


def _require_payroll_context(db: Session, user: LocalAuthUser, entity_id: int | None) -> tuple[int, dict[str, Any]]:
    normalized_entity_id, context = require_payroll_access_context(db, user, entity_id)
    return normalized_entity_id, context


def _scalar(db: Session, sql: str, params: dict[str, Any], fallback: float = 0) -> float:
    rows = _rows(db.execute(text(sql), params))
    return _number((rows[0] if rows else {}).get("value", fallback))


def _normalize_rows(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    normalized = []
    for row in rows:
        next_row = {}
        for key, value in row.items():
            if isinstance(value, datetime):
                next_row[key] = value.isoformat()
            elif isinstance(value, date):
                next_row[key] = value.isoformat()
            else:
                next_row[key] = value
        normalized.append(next_row)
    return normalized


def _matches_text(row: dict[str, Any], fields: list[str], token: str | None) -> bool:
    if not token:
        return True
    lowered = token.lower()
    return any(lowered in str(row.get(field) or "").lower() for field in fields)


def _title_for_report(report_key: str) -> str:
    if report_key in REPORT_TITLES:
        return REPORT_TITLES[report_key]
    return " ".join(part.capitalize() for part in str(report_key or "").replace("-", " ").split())


def _employee_scope_params(employee: dict[str, Any] | None) -> dict[str, Any]:
    return {
        "employee_id": _parse_positive_int((employee or {}).get("id")) or 0,
        "employee_code": (employee or {}).get("employeeCode") or "",
        "employee_name": (employee or {}).get("employeeName") or "",
    }


def _employee_scope_clause(prefix: str = "") -> str:
    table_prefix = f"{prefix}." if prefix else ""
    payload_ref = f"{table_prefix}payload" if prefix else "payload"
    return f"""
    (
      {table_prefix}employee_id = :employee_id
      OR upper(COALESCE({table_prefix}employee_code, {payload_ref}->>'employee_code', '')) = upper(:employee_code)
      OR lower(COALESCE({table_prefix}employee_name, {payload_ref}->>'employee_name', {payload_ref}->>'display_name', '')) = lower(:employee_name)
    )
    """


def get_payroll_dashboard(
    db: Session,
    user: LocalAuthUser,
    *,
    entity_id: int | None,
    month: str | None,
) -> dict[str, Any]:
    normalized_entity_id, context = _require_payroll_context(db, user, entity_id)
    _assert_entity_exists(db, normalized_entity_id)
    payroll_month = month or datetime.now(timezone.utc).date().isoformat()[:7]

    if context.get("tracked") and context.get("role_category") != "admin":
        return {"success": True, "data": _user_dashboard_data(db, normalized_entity_id, payroll_month, context.get("employee"))}

    cards = {
        "total_employees": _scalar(
            db,
            "SELECT COUNT(*) AS value FROM payroll_master_records WHERE entity_id = :entity_id AND master_type = 'employee' AND deleted_at IS NULL",
            {"entity_id": normalized_entity_id},
        ),
        "active_employees": _scalar(
            db,
            "SELECT COUNT(*) AS value FROM payroll_master_records WHERE entity_id = :entity_id AND master_type = 'employee' AND is_active = TRUE AND deleted_at IS NULL",
            {"entity_id": normalized_entity_id},
        ),
        "attendance_pending": _scalar(
            db,
            "SELECT COUNT(*) AS value FROM payroll_attendance_records WHERE entity_id = :entity_id AND payroll_month = :month AND status IN ('missed_punch', 'absent') AND deleted_at IS NULL",
            {"entity_id": normalized_entity_id, "month": payroll_month},
        ),
        "leave_approvals_pending": _scalar(
            db,
            "SELECT COUNT(*) AS value FROM payroll_leave_applications WHERE entity_id = :entity_id AND status = 'pending' AND deleted_at IS NULL",
            {"entity_id": normalized_entity_id},
        ),
        "reimbursement_approvals_pending": _scalar(
            db,
            "SELECT COUNT(*) AS value FROM payroll_reimbursements WHERE entity_id = :entity_id AND status = 'pending' AND deleted_at IS NULL",
            {"entity_id": normalized_entity_id},
        ),
        "payout_approved": _scalar(
            db,
            """
            SELECT COUNT(*) AS value
            FROM payroll_payout_lines l
            JOIN payroll_payout_batches b ON b.id = l.payout_batch_id
            WHERE l.entity_id = :entity_id AND b.payroll_month = :month AND l.status = 'approved' AND b.deleted_at IS NULL
            """,
            {"entity_id": normalized_entity_id, "month": payroll_month},
        ),
        "payout_paid": _scalar(
            db,
            """
            SELECT COUNT(*) AS value
            FROM payroll_payout_lines l
            JOIN payroll_payout_batches b ON b.id = l.payout_batch_id
            WHERE l.entity_id = :entity_id AND b.payroll_month = :month AND l.status = 'paid' AND b.deleted_at IS NULL
            """,
            {"entity_id": normalized_entity_id, "month": payroll_month},
        ),
        "payout_held": _scalar(
            db,
            """
            SELECT COUNT(*) AS value
            FROM payroll_payout_lines l
            JOIN payroll_payout_batches b ON b.id = l.payout_batch_id
            WHERE l.entity_id = :entity_id AND b.payroll_month = :month AND l.status = 'held' AND b.deleted_at IS NULL
            """,
            {"entity_id": normalized_entity_id, "month": payroll_month},
        ),
        "net_payable_amount": _scalar(
            db,
            "SELECT COALESCE(SUM(total_net_payable), 0) AS value FROM payroll_payout_batches WHERE entity_id = :entity_id AND payroll_month = :month AND deleted_at IS NULL",
            {"entity_id": normalized_entity_id, "month": payroll_month},
        ),
        "pending_tickets": _scalar(
            db,
            "SELECT COUNT(*) AS value FROM payroll_tickets WHERE entity_id = :entity_id AND status IN ('open', 'in_progress') AND deleted_at IS NULL",
            {"entity_id": normalized_entity_id},
        ),
    }

    salary_status = _rows(
        db.execute(
            text(
                """
                SELECT status
                FROM payroll_salary_advice_batches
                WHERE entity_id = :entity_id AND payroll_month = :month AND deleted_at IS NULL
                ORDER BY updated_at DESC
                LIMIT 1
                """
            ),
            {"entity_id": normalized_entity_id, "month": payroll_month},
        )
    )
    cards["salary_advice_status"] = (salary_status[0] if salary_status else {}).get("status") or "not_generated"

    department_counts = _rows(
        db.execute(
            text(
                """
                SELECT COALESCE(payload->>'department', 'Unmapped') AS label, COUNT(*)::integer AS value
                FROM payroll_master_records
                WHERE entity_id = :entity_id AND master_type = 'employee' AND deleted_at IS NULL
                GROUP BY 1
                ORDER BY 2 DESC
                """
            ),
            {"entity_id": normalized_entity_id},
        )
    )
    attendance_summary = _rows(
        db.execute(
            text(
                """
                SELECT status AS label, COUNT(*)::integer AS value
                FROM payroll_attendance_records
                WHERE entity_id = :entity_id AND payroll_month = :month AND deleted_at IS NULL
                GROUP BY status
                ORDER BY 2 DESC
                """
            ),
            {"entity_id": normalized_entity_id, "month": payroll_month},
        )
    )
    approval_summary = _rows(
        db.execute(
            text(
                """
                SELECT status AS label, COUNT(*)::integer AS value FROM (
                  SELECT status FROM payroll_leave_applications WHERE entity_id = :entity_id AND deleted_at IS NULL
                  UNION ALL SELECT status FROM payroll_reimbursements WHERE entity_id = :entity_id AND deleted_at IS NULL
                  UNION ALL SELECT status FROM payroll_vouchers WHERE entity_id = :entity_id AND deleted_at IS NULL
                  UNION ALL SELECT status FROM payroll_missed_punch_requests WHERE entity_id = :entity_id AND deleted_at IS NULL
                ) x
                GROUP BY status
                ORDER BY 2 DESC
                """
            ),
            {"entity_id": normalized_entity_id},
        )
    )
    payout_summary = _rows(
        db.execute(
            text(
                """
                SELECT l.status AS label, COUNT(*)::integer AS value
                FROM payroll_payout_lines l
                JOIN payroll_payout_batches b ON b.id = l.payout_batch_id
                WHERE l.entity_id = :entity_id AND b.payroll_month = :month AND b.deleted_at IS NULL
                GROUP BY l.status
                ORDER BY 2 DESC
                """
            ),
            {"entity_id": normalized_entity_id, "month": payroll_month},
        )
    )

    return {
        "success": True,
        "data": {
            "payroll_month": payroll_month,
            "cards": cards,
            "charts": {
                "department_employee_count": department_counts,
                "attendance_summary": attendance_summary,
                "approval_pending_summary": approval_summary,
                "payout_status_summary": payout_summary,
            },
        },
    }


def _user_dashboard_data(db: Session, entity_id: int, payroll_month: str, employee: dict[str, Any] | None) -> dict[str, Any]:
    if not employee:
        return {
            "payroll_month": payroll_month,
            "cards": {
                "total_employees": 0,
                "active_employees": 0,
                "attendance_pending": 0,
                "leave_approvals_pending": 0,
                "reimbursement_approvals_pending": 0,
                "salary_advice_status": "employee_mapping_required",
                "payout_approved": 0,
                "payout_paid": 0,
                "payout_held": 0,
                "net_payable_amount": 0,
                "pending_tickets": 0,
            },
            "charts": {
                "department_employee_count": [],
                "attendance_summary": [],
                "approval_pending_summary": [],
                "payout_status_summary": [],
            },
        }

    params = {"entity_id": entity_id, "month": payroll_month, **_employee_scope_params(employee)}
    attendance_pending = _scalar(
        db,
        f"""
        SELECT COUNT(*) AS value
        FROM payroll_attendance_records
        WHERE entity_id = :entity_id AND payroll_month = :month AND status IN ('missed_punch', 'absent')
          AND deleted_at IS NULL AND {_employee_scope_clause()}
        """,
        params,
    )
    leave_pending = _scalar(
        db,
        f"""
        SELECT COUNT(*) AS value
        FROM payroll_leave_applications
        WHERE entity_id = :entity_id AND status = 'pending' AND deleted_at IS NULL AND {_employee_scope_clause()}
        """,
        params,
    )
    attendance_summary = _rows(
        db.execute(
            text(
                f"""
                SELECT status AS label, COUNT(*)::integer AS value
                FROM payroll_attendance_records
                WHERE entity_id = :entity_id AND payroll_month = :month AND deleted_at IS NULL AND {_employee_scope_clause()}
                GROUP BY status
                ORDER BY 2 DESC
                """
            ),
            params,
        )
    )
    leave_summary = _rows(
        db.execute(
            text(
                f"""
                SELECT status AS label, COUNT(*)::integer AS value
                FROM payroll_leave_applications
                WHERE entity_id = :entity_id AND deleted_at IS NULL AND {_employee_scope_clause()}
                GROUP BY status
                ORDER BY 2 DESC
                """
            ),
            params,
        )
    )
    return {
        "payroll_month": payroll_month,
        "cards": {
            "total_employees": 1,
            "active_employees": 1,
            "attendance_pending": attendance_pending,
            "leave_approvals_pending": leave_pending,
            "reimbursement_approvals_pending": 0,
            "salary_advice_status": "self_service",
            "payout_approved": 0,
            "payout_paid": 0,
            "payout_held": 0,
            "net_payable_amount": 0,
            "pending_tickets": 0,
        },
        "charts": {
            "department_employee_count": [{"label": employee.get("department") or "My Department", "value": 1}],
            "attendance_summary": attendance_summary,
            "approval_pending_summary": leave_summary,
            "payout_status_summary": [],
        },
    }


def get_payroll_onboarding_status(
    db: Session,
    user: LocalAuthUser,
    *,
    entity_id: int | None,
) -> dict[str, Any]:
    normalized_entity_id = _require_payroll_admin(db, user, entity_id)
    _assert_entity_exists(db, normalized_entity_id)
    checks = [
        {
            "key": "company_details",
            "label": "Company Details completed",
            "path": "/module/payroll/business-settings/company-details",
            "query": "SELECT 1 FROM payroll_company_details WHERE entity_id = :entity_id AND setup_status = 'completed' LIMIT 1",
        },
        {
            "key": "payout_date",
            "label": "Payout Date completed",
            "path": "/module/payroll/business-settings/payout-date",
            "query": "SELECT 1 FROM payroll_payout_settings WHERE entity_id = :entity_id AND setup_status = 'completed' LIMIT 1",
        },
        {
            "key": "salary_structure",
            "label": "Salary Structure completed",
            "path": "/module/payroll/business-settings/salary-structure",
            "query": "SELECT 1 FROM payroll_salary_structures WHERE entity_id = :entity_id AND setup_status = 'completed' AND deleted_at IS NULL LIMIT 1",
        },
        {
            "key": "compliance_details",
            "label": "Compliance Details completed",
            "path": "/module/payroll/business-settings/compliance-details",
            "query": "SELECT 1 FROM payroll_master_records WHERE entity_id = :entity_id AND master_type = 'compliance_details' AND setup_status = 'completed' AND deleted_at IS NULL LIMIT 1",
        },
        {
            "key": "organization_unit",
            "label": "Organization Unit completed",
            "path": "/module/payroll/business-settings/organization-unit",
            "query": "SELECT 1 FROM payroll_master_records WHERE entity_id = :entity_id AND master_type = 'organization_unit' AND deleted_at IS NULL LIMIT 1",
        },
        {
            "key": "employee_master",
            "label": "Employee master added",
            "path": "/module/payroll/employee-management/employees",
            "query": "SELECT 1 FROM payroll_master_records WHERE entity_id = :entity_id AND master_type = 'employee' AND deleted_at IS NULL LIMIT 1",
        },
        {
            "key": "leave_settings",
            "label": "Leave settings configured",
            "path": "/module/payroll/leave-management/general-settings",
            "query": "SELECT 1 FROM payroll_master_records WHERE entity_id = :entity_id AND master_type IN ('leave_general_settings', 'leave_type', 'leave_template') AND deleted_at IS NULL LIMIT 1",
        },
        {
            "key": "attendance_settings",
            "label": "Attendance settings configured",
            "path": "/module/payroll/attendance-management/settings/general-settings",
            "query": "SELECT 1 FROM payroll_master_records WHERE entity_id = :entity_id AND master_type IN ('attendance_general_settings', 'attendance_shift') AND deleted_at IS NULL LIMIT 1",
        },
        {
            "key": "approval_flow",
            "label": "Approval flow configured",
            "path": "/module/payroll/business-settings/user-management/roles",
            "query": "SELECT 1 FROM payroll_master_records WHERE entity_id = :entity_id AND master_type = 'payroll_role' AND deleted_at IS NULL LIMIT 1",
        },
        {
            "key": "operations_ready",
            "label": "Payroll ready for operations",
            "path": "/module/payroll/attendance-management/generate-salary-advice",
            "query": "SELECT 1 FROM payroll_salary_advice_batches WHERE entity_id = :entity_id AND deleted_at IS NULL LIMIT 1",
        },
    ]
    items = []
    for check in checks:
        exists = _rows(db.execute(text(check["query"]), {"entity_id": normalized_entity_id}))
        items.append(
            {
                "key": check["key"],
                "label": check["label"],
                "path": check["path"],
                "completed": bool(exists),
            }
        )
    completed = sum(1 for item in items if item["completed"])
    return {
        "success": True,
        "data": {
            "items": items,
            "completed": completed,
            "total": len(items),
            "percentage": round((completed / len(items)) * 100) if items else 0,
        },
    }


def _payment_advice(db: Session, entity_id: int, month: str | None) -> list[dict[str, Any]]:
    params: dict[str, Any] = {"entity_id": entity_id}
    month_where = ""
    if month:
        params["month"] = month
        month_where = "AND b.payroll_month = :month"
    return _normalize_rows(
        _rows(
            db.execute(
                text(
                    f"""
                    SELECT l.employee_code, l.employee_name, l.department, l.designation, b.payroll_month,
                           l.pay_days, l.lop_days, l.earnings_placeholder, l.deductions_placeholder,
                           l.reimbursements, l.loan_advance_recovery_placeholder, l.draft_net_payable_placeholder,
                           l.status
                    FROM payroll_salary_advice_lines l
                    JOIN payroll_salary_advice_batches b ON b.id = l.batch_id
                    WHERE l.entity_id = :entity_id AND b.deleted_at IS NULL {month_where}
                    ORDER BY b.payroll_month DESC, l.employee_name ASC
                    """
                ),
                params,
            )
        )
    )


def _disbursement(db: Session, entity_id: int, month: str | None) -> list[dict[str, Any]]:
    params: dict[str, Any] = {"entity_id": entity_id}
    month_where = ""
    if month:
        params["month"] = month
        month_where = "AND b.payroll_month = :month"
    return _normalize_rows(
        _rows(
            db.execute(
                text(
                    f"""
                    SELECT b.payroll_month, l.employee_code, l.employee_name, l.department, l.designation,
                           l.net_payable, l.payment_mode, l.payment_date, l.payment_reference,
                           l.payment_remarks, l.status
                    FROM payroll_payout_lines l
                    JOIN payroll_payout_batches b ON b.id = l.payout_batch_id
                    WHERE l.entity_id = :entity_id AND b.deleted_at IS NULL {month_where}
                    ORDER BY b.payroll_month DESC, l.employee_name ASC
                    """
                ),
                params,
            )
        )
    )


def _attendance_report(
    db: Session,
    entity_id: int,
    month: str | None,
    date_from: str | None,
    date_to: str | None,
    status_filter: str | None,
) -> list[dict[str, Any]]:
    params: dict[str, Any] = {"entity_id": entity_id}
    where = ["entity_id = :entity_id", "deleted_at IS NULL"]
    if month:
        params["month"] = month
        where.append("payroll_month = :month")
    if date_from:
        params["date_from"] = date_from
        where.append("operation_date >= CAST(:date_from AS date)")
    if date_to:
        params["date_to"] = date_to
        where.append("operation_date <= CAST(:date_to AS date)")
    if status_filter:
        params["status_filter"] = status_filter
        where.append("status = :status_filter")
    return _normalize_rows(
        _rows(
            db.execute(
                text(
                    f"""
                    SELECT employee_code, employee_name, payroll_month, operation_date AS attendance_date,
                           payload->>'in_time' AS in_time,
                           payload->>'out_time' AS out_time,
                           payload->>'total_hours' AS total_hours,
                           status,
                           payload->>'remarks' AS remarks
                    FROM payroll_attendance_records
                    WHERE {" AND ".join(where)}
                    ORDER BY operation_date DESC NULLS LAST, employee_name ASC
                    """
                ),
                params,
            )
        )
    )


def _leave_rows(db: Session, entity_id: int, status_filter: str | None) -> list[dict[str, Any]]:
    params: dict[str, Any] = {"entity_id": entity_id}
    where = ["entity_id = :entity_id", "deleted_at IS NULL"]
    if status_filter:
        params["status_filter"] = status_filter
        where.append("status = :status_filter")
    return _normalize_rows(
        _rows(
            db.execute(
                text(
                    f"""
                    SELECT employee_code, employee_name, payload->>'leave_type' AS leave_type,
                           payload->>'from_date' AS from_date, payload->>'to_date' AS to_date,
                           payload->>'half_day' AS half_day, payload->>'leave_balance' AS leave_balance,
                           payload->>'reason' AS reason, status
                    FROM payroll_leave_applications
                    WHERE {" AND ".join(where)}
                    ORDER BY updated_at DESC, employee_name ASC
                    """
                ),
                params,
            )
        )
    )


def _leave_balance_rows(db: Session, entity_id: int) -> list[dict[str, Any]]:
    return _normalize_rows(
        _rows(
            db.execute(
                text(
                    """
                    SELECT b.employee_code,
                           b.employee_name,
                           e.payload->>'department' AS department,
                           e.payload->>'designation' AS designation,
                           b.leave_type_name,
                           b.leave_type_code,
                           b.balance_year,
                           b.opening_balance,
                           b.accrued_leave,
                           b.used_leave,
                           b.pending_leave,
                           b.available_balance,
                           b.lop_days,
                           b.updated_at
                    FROM payroll_leave_balances b
                    LEFT JOIN payroll_master_records e
                      ON e.entity_id = b.entity_id
                     AND e.master_type = 'employee'
                     AND e.record_code = b.employee_code
                     AND e.deleted_at IS NULL
                    WHERE b.entity_id = :entity_id
                    ORDER BY b.employee_name ASC, b.leave_type_name ASC
                    """
                ),
                {"entity_id": entity_id},
            )
        )
    )


def _leave_register_rows(db: Session, entity_id: int, status_filter: str | None) -> list[dict[str, Any]]:
    params: dict[str, Any] = {"entity_id": entity_id}
    where = ["a.entity_id = :entity_id", "a.deleted_at IS NULL"]
    if status_filter:
        params["status_filter"] = status_filter
        where.append("a.status = :status_filter")
    return _normalize_rows(
        _rows(
            db.execute(
                text(
                    f"""
                    SELECT a.operation_key AS application_code,
                           a.employee_code,
                           a.employee_name,
                           e.payload->>'department' AS department,
                           e.payload->>'designation' AS designation,
                           a.payload->>'leave_type' AS leave_type,
                           a.payload->>'from_date' AS from_date,
                           a.payload->>'to_date' AS to_date,
                           COALESCE(NULLIF(a.payload->>'leave_days', '')::numeric, 0) AS leave_days,
                           a.payload->>'half_day' AS half_day,
                           COALESCE(NULLIF(a.payload->>'lop_days', '')::numeric, 0) AS lop_days,
                           a.payload->>'reason' AS reason,
                           a.payload->>'reporting_to' AS reporting_to,
                           a.payload->>'approver_remarks' AS approver_remarks,
                           a.status,
                           a.created_at AS applied_at,
                           a.updated_at
                    FROM payroll_leave_applications a
                    LEFT JOIN payroll_master_records e
                      ON e.entity_id = a.entity_id
                     AND e.master_type = 'employee'
                     AND e.record_code = a.employee_code
                     AND e.deleted_at IS NULL
                    WHERE {" AND ".join(where)}
                    ORDER BY a.updated_at DESC, a.employee_name ASC
                    """
                ),
                params,
            )
        )
    )


def _leave_taken_balance_rows(db: Session, entity_id: int, status_filter: str | None) -> list[dict[str, Any]]:
    balances = _leave_balance_rows(db, entity_id)
    applications = _leave_register_rows(db, entity_id, status_filter)
    application_map: dict[str, dict[str, float]] = {}
    for row in applications:
        key = f"{row.get('employee_code') or ''}::{str(row.get('leave_type') or '').lower()}"
        current = application_map.setdefault(
            key,
            {"applied_leave_days": 0.0, "approved_leave_days": 0.0, "rejected_leave_days": 0.0, "pending_leave_days": 0.0},
        )
        days = _number(row.get("leave_days"))
        current["applied_leave_days"] += days
        if row.get("status") == "approved":
            current["approved_leave_days"] += days
        elif row.get("status") == "rejected":
            current["rejected_leave_days"] += days
        elif row.get("status") == "pending":
            current["pending_leave_days"] += days
    result = []
    for row in balances:
        key = f"{row.get('employee_code') or ''}::{str(row.get('leave_type_name') or '').lower()}"
        result.append({**row, **application_map.get(key, {})})
    return result


def _lop_rows(db: Session, entity_id: int, month: str | None) -> list[dict[str, Any]]:
    params: dict[str, Any] = {"entity_id": entity_id}
    where = ["a.entity_id = :entity_id", "a.deleted_at IS NULL"]
    if month:
        params["month_like"] = f"{month}%"
        where.append("a.payload->>'from_date' LIKE :month_like")
    return _normalize_rows(
        _rows(
            db.execute(
                text(
                    f"""
                    SELECT a.employee_code,
                           a.employee_name,
                           e.payload->>'department' AS department,
                           e.payload->>'designation' AS designation,
                           a.payload->>'leave_type' AS leave_type,
                           a.payload->>'from_date' AS from_date,
                           a.payload->>'to_date' AS to_date,
                           COALESCE(NULLIF(a.payload->>'lop_days', '')::numeric, 0) AS lop_days,
                           a.status,
                           a.updated_at
                    FROM payroll_leave_applications a
                    LEFT JOIN payroll_master_records e
                      ON e.entity_id = a.entity_id
                     AND e.master_type = 'employee'
                     AND e.record_code = a.employee_code
                     AND e.deleted_at IS NULL
                    WHERE {" AND ".join(where)}
                      AND (COALESCE(NULLIF(a.payload->>'lop_days', '')::numeric, 0) > 0 OR LOWER(COALESCE(a.payload->>'leave_type', '')) LIKE '%lop%')
                    ORDER BY a.updated_at DESC, a.employee_name ASC
                    """
                ),
                params,
            )
        )
    )


def _monthly_leave_summary(db: Session, entity_id: int, month: str | None) -> list[dict[str, Any]]:
    params: dict[str, Any] = {"entity_id": entity_id}
    where = ["entity_id = :entity_id", "deleted_at IS NULL"]
    if month:
        params["month_like"] = f"{month}%"
        where.append("payload->>'from_date' LIKE :month_like")
    return _normalize_rows(
        _rows(
            db.execute(
                text(
                    f"""
                    SELECT COALESCE(payload->>'leave_type', 'Not specified') AS leave_type,
                           status,
                           COUNT(*) AS request_count,
                           SUM(COALESCE(NULLIF(payload->>'leave_days', '')::numeric, 0)) AS leave_days,
                           SUM(COALESCE(NULLIF(payload->>'lop_days', '')::numeric, 0)) AS lop_days
                    FROM payroll_leave_applications
                    WHERE {" AND ".join(where)}
                    GROUP BY COALESCE(payload->>'leave_type', 'Not specified'), status
                    ORDER BY leave_type ASC, status ASC
                    """
                ),
                params,
            )
        )
    )


def _department_wise_leave_rows(db: Session, entity_id: int, month: str | None) -> list[dict[str, Any]]:
    params: dict[str, Any] = {"entity_id": entity_id}
    where = ["a.entity_id = :entity_id", "a.deleted_at IS NULL"]
    if month:
        params["month_like"] = f"{month}%"
        where.append("a.payload->>'from_date' LIKE :month_like")
    return _normalize_rows(
        _rows(
            db.execute(
                text(
                    f"""
                    SELECT COALESCE(e.payload->>'department', a.payload->>'department', 'Unassigned') AS department,
                           COUNT(*) AS request_count,
                           SUM(CASE WHEN a.status = 'pending' THEN 1 ELSE 0 END) AS pending_requests,
                           SUM(CASE WHEN a.status = 'approved' THEN 1 ELSE 0 END) AS approved_requests,
                           SUM(CASE WHEN a.status = 'rejected' THEN 1 ELSE 0 END) AS rejected_requests,
                           SUM(COALESCE(NULLIF(a.payload->>'leave_days', '')::numeric, 0)) AS leave_days,
                           SUM(COALESCE(NULLIF(a.payload->>'lop_days', '')::numeric, 0)) AS lop_days
                    FROM payroll_leave_applications a
                    LEFT JOIN payroll_master_records e
                      ON e.entity_id = a.entity_id
                     AND e.master_type = 'employee'
                     AND e.record_code = a.employee_code
                     AND e.deleted_at IS NULL
                    WHERE {" AND ".join(where)}
                    GROUP BY COALESCE(e.payload->>'department', a.payload->>'department', 'Unassigned')
                    ORDER BY department ASC
                    """
                ),
                params,
            )
        )
    )


def _operation_rows(db: Session, table_name: str, entity_id: int, month: str | None, status_filter: str | None) -> list[dict[str, Any]]:
    if table_name not in {"payroll_vouchers", "payroll_missed_punch_requests", "payroll_reimbursements", "payroll_employee_loans_advances"}:
        return []
    params: dict[str, Any] = {"entity_id": entity_id}
    where = ["entity_id = :entity_id", "deleted_at IS NULL"]
    if month:
        params["month"] = month
        where.append("payroll_month = :month")
    if status_filter:
        params["status_filter"] = status_filter
        where.append("status = :status_filter")
    rows = _rows(
        db.execute(
            text(
                f"""
                SELECT employee_code, employee_name, payroll_month, operation_date, amount, status, payload, updated_at
                FROM {table_name}
                WHERE {" AND ".join(where)}
                ORDER BY updated_at DESC, employee_name ASC
                """
            ),
            params,
        )
    )
    normalized = _normalize_rows(rows)
    for row in normalized:
        row["payload"] = _json_dict(row.get("payload"))
        row["updated_at"] = _iso_datetime(row.get("updated_at"))
    return normalized


def _statutory_rows(db: Session, entity_id: int) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    company = _rows(db.execute(text("SELECT * FROM payroll_company_details WHERE entity_id = :entity_id LIMIT 1"), {"entity_id": entity_id}))
    compliance = _rows(
        db.execute(
            text(
                """
                SELECT *
                FROM payroll_master_records
                WHERE entity_id = :entity_id AND master_type = 'compliance_details' AND deleted_at IS NULL
                LIMIT 1
                """
            ),
            {"entity_id": entity_id},
        )
    )
    salary_structures = _rows(
        db.execute(
            text(
                """
                SELECT structure_name, structure_code, employee_category, setup_status, is_active
                FROM payroll_salary_structures
                WHERE entity_id = :entity_id AND deleted_at IS NULL
                ORDER BY updated_at DESC
                """
            ),
            {"entity_id": entity_id},
        )
    )
    if company:
        row = company[0]
        rows.append(
            {
                "source": "Company Details",
                "pan": row.get("pan"),
                "tan": row.get("tan"),
                "gstin": row.get("gstin"),
                "pf_establishment_code": row.get("pf_establishment_code"),
                "esic_employer_code": row.get("esic_employer_code"),
                "status": row.get("setup_status"),
            }
        )
    if compliance:
        rows.append({"source": "Compliance Details", **_json_dict(compliance[0].get("payload")), "status": compliance[0].get("setup_status")})
    rows.extend({"source": "Salary Structure", **row} for row in salary_structures)
    return _normalize_rows(rows)


def _payroll_liability(db: Session, entity_id: int, month: str | None) -> list[dict[str, Any]]:
    advice_rows = _payment_advice(db, entity_id, month)
    reimbursement_rows = _operation_rows(db, "payroll_reimbursements", entity_id, month, "approved")
    loan_rows = _operation_rows(db, "payroll_employee_loans_advances", entity_id, month, "approved")
    net_salary_payable = sum(_number(row.get("draft_net_payable_placeholder")) for row in advice_rows)
    reimbursement_payable = sum(_number(row.get("amount") or _json_dict(row.get("payload")).get("approved_amount")) for row in reimbursement_rows)
    loan_advance_payable = sum(_number(row.get("amount")) for row in loan_rows)
    return [
        {"liability": "Net Salary Payable", "amount": net_salary_payable, "note": "From draft salary advice."},
        {"liability": "Reimbursement Payable", "amount": reimbursement_payable, "note": "Approved reimbursement claims."},
        {"liability": "Loan/Advance Payable", "amount": loan_advance_payable, "note": "Approved advance/loan requests."},
        {"liability": "PF/ESI/TDS/PT", "amount": 0, "note": "Placeholder until statutory calculations are finalized."},
    ]


def _ctc_rows(db: Session, entity_id: int) -> list[dict[str, Any]]:
    return _normalize_rows(
        _rows(
            db.execute(
                text(
                    """
                    SELECT e.record_code AS employee_code,
                           e.display_name AS employee_name,
                           e.payload->>'department' AS department,
                           e.payload->>'designation' AS designation,
                           e.payload->>'salary_structure_mapping' AS salary_structure_mapping,
                           s.structure_name,
                           s.structure_code,
                           s.employee_category,
                           s.setup_status
                    FROM payroll_master_records e
                    LEFT JOIN payroll_salary_structures s
                      ON s.entity_id = e.entity_id
                     AND (s.structure_code = e.payload->>'salary_structure_mapping' OR s.structure_name = e.payload->>'salary_structure_mapping')
                     AND s.deleted_at IS NULL
                    WHERE e.entity_id = :entity_id AND e.master_type = 'employee' AND e.deleted_at IS NULL
                    ORDER BY e.display_name ASC
                    """
                ),
                {"entity_id": entity_id},
            )
        )
    )


def get_payroll_report(
    db: Session,
    user: LocalAuthUser,
    *,
    entity_id: int | None,
    report_key: str,
    month: str | None = None,
    status_filter: str | None = None,
    date_from: str | None = None,
    date_to: str | None = None,
    department: str | None = None,
    designation: str | None = None,
    employee: str | None = None,
) -> dict[str, Any]:
    normalized_entity_id = _require_payroll_admin(db, user, entity_id)
    _assert_entity_exists(db, normalized_entity_id)
    clean_key = str(report_key or "").strip()

    if clean_key in {"payment-advice", "employee-pay-summary"}:
        rows = _payment_advice(db, normalized_entity_id, month)
    elif clean_key in {"disbursement-report", "disbursement"}:
        rows = _disbursement(db, normalized_entity_id, month)
    elif clean_key == "payroll-liability-summary":
        rows = _payroll_liability(db, normalized_entity_id, month)
    elif clean_key == "ctc-report":
        rows = _ctc_rows(db, normalized_entity_id)
    elif clean_key in ATTENDANCE_REPORTS:
        rows = _attendance_report(db, normalized_entity_id, month, date_from, date_to, status_filter)
    elif clean_key in {"employee-leave-balance", "leave-balance"}:
        rows = _leave_balance_rows(db, normalized_entity_id)
    elif clean_key == "leave-taken-and-balance":
        rows = _leave_taken_balance_rows(db, normalized_entity_id, status_filter)
    elif clean_key == "leave-register":
        rows = _leave_register_rows(db, normalized_entity_id, status_filter)
    elif clean_key == "lop-report":
        rows = _lop_rows(db, normalized_entity_id, month)
    elif clean_key == "pending-leave-report":
        rows = _leave_register_rows(db, normalized_entity_id, "pending")
    elif clean_key == "monthly-leave-summary":
        rows = _monthly_leave_summary(db, normalized_entity_id, month)
    elif clean_key == "department-wise-leave-report":
        rows = _department_wise_leave_rows(db, normalized_entity_id, month)
    elif clean_key in LEAVE_REPORTS:
        rows = _leave_rows(db, normalized_entity_id, status_filter)
    elif clean_key == "voucher-report":
        rows = _operation_rows(db, "payroll_vouchers", normalized_entity_id, month, status_filter)
    elif clean_key == "missed-punch-report":
        rows = _operation_rows(db, "payroll_missed_punch_requests", normalized_entity_id, month, status_filter)
    elif clean_key == "billing-report":
        rows = _operation_rows(db, "payroll_reimbursements", normalized_entity_id, month, status_filter)
    elif clean_key in STATUTORY_REPORTS:
        rows = _statutory_rows(db, normalized_entity_id)
    else:
        rows = _payment_advice(db, normalized_entity_id, month)

    rows = [
        row
        for row in rows
        if _matches_text(row, ["department"], department)
        and _matches_text(row, ["designation"], designation)
        and _matches_text(row, ["employee_name", "employee_code"], employee)
    ]
    columns = list(rows[0]) if rows else []
    numeric_keys = [
        column
        for column in columns
        if any(isinstance(row.get(column), (int, float)) or str(row.get(column, "")).replace(".", "", 1).isdigit() for row in rows)
    ]
    totals = {
        column: sum(_number(row.get(column)) for row in rows)
        for column in numeric_keys
    }
    return {
        "success": True,
        "data": {
            "report_key": clean_key,
            "title": _title_for_report(clean_key),
            "filters": {
                "entity_id": normalized_entity_id,
                "month": month,
                "status": status_filter,
                "date_from": date_from,
                "date_to": date_to,
                "department": department,
                "designation": designation,
                "employee": employee,
            },
            "columns": columns,
            "rows": rows,
            "totals": totals,
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "disclaimer": "Statutory reports show available configuration and payroll data. Final filing accuracy depends on finalized statutory calculations."
            if clean_key in STATUTORY_REPORTS
            else None,
        },
    }


def _is_future_india_date(value: Any) -> bool:
    text_value = str(value or "").strip()
    date_part = text_value[:10]
    return bool(YYYY_MM_DD_RE.match(date_part)) and date_part > datetime.now(INDIA_TIMEZONE).date().isoformat()


def _serialize_notification(row: dict[str, Any] | None) -> dict[str, Any] | None:
    if not row:
        return None
    data = dict(row)
    data["payload"] = _json_dict(data.get("payload"))
    data["created_at"] = _iso_datetime(data.get("created_at"))
    data["updated_at"] = _iso_datetime(data.get("updated_at"))
    data["deleted_at"] = _iso_datetime(data.get("deleted_at"))
    return data


def _validate_notification(payload: dict[str, Any]) -> dict[str, str]:
    errors: dict[str, str] = {}
    if not _nullable_string(payload.get("title")):
        errors["title"] = "Message title is required."
    if not _nullable_string(payload.get("message")):
        errors["message"] = "Message body is required."
    status_value = _nullable_string(payload.get("status")) or "draft"
    if status_value not in NOTIFICATION_STATUSES:
        errors["status"] = "Select a valid status."
    scheduled_at = _nullable_string(payload.get("scheduled_at"))
    if scheduled_at:
        try:
            datetime.fromisoformat(scheduled_at.replace("Z", "+00:00"))
        except ValueError:
            errors["scheduled_at"] = "Enter a valid date/time."
        else:
            if _is_future_india_date(scheduled_at):
                errors["scheduled_at"] = "Future dates are not allowed."
    return errors


def list_payroll_notifications(db: Session, user: LocalAuthUser, *, entity_id: int | None) -> dict[str, Any]:
    normalized_entity_id = _require_payroll_admin(db, user, entity_id)
    _assert_entity_exists(db, normalized_entity_id)
    rows = _rows(
        db.execute(
            text("SELECT * FROM payroll_notifications WHERE entity_id = :entity_id AND deleted_at IS NULL ORDER BY updated_at DESC, id DESC"),
            {"entity_id": normalized_entity_id},
        )
    )
    return {"success": True, "data": [_serialize_notification(row) for row in rows]}


def save_payroll_notification(db: Session, user: LocalAuthUser, *, payload: dict[str, Any]) -> dict[str, Any]:
    entity_id = _require_payroll_admin(db, user, _parse_positive_int(payload.get("entity_id")))
    errors = _validate_notification(payload)
    if errors:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail={"message": "Please fix notification validation errors.", "errors": errors},
        )
    user_id = _parse_positive_int(getattr(user, "id", None))
    row_payload = {
        "audience_detail": _nullable_string(payload.get("audience_detail")),
        "integration_note": "Email/SMS/push integration is not connected in Phase 3. Record is saved only.",
    }
    inserted = _rows(
        db.execute(
            text(
                """
                INSERT INTO payroll_notifications (
                  entity_id, audience, notification_type, title, message, scheduled_at, status, payload, created_by, updated_by
                )
                VALUES (
                  :entity_id, :audience, :notification_type, :title, :message, :scheduled_at, :status, CAST(:payload AS jsonb), :user_id, :user_id
                )
                RETURNING *
                """
            ),
            {
                "entity_id": entity_id,
                "audience": _nullable_string(payload.get("audience")),
                "notification_type": _nullable_string(payload.get("notification_type")),
                "title": _nullable_string(payload.get("title")),
                "message": _nullable_string(payload.get("message")),
                "scheduled_at": _nullable_string(payload.get("scheduled_at")),
                "status": _nullable_string(payload.get("status")) or "draft",
                "payload": _json_dumps(row_payload),
                "user_id": user_id,
            },
        )
    )
    db.commit()
    return {"success": True, "data": _serialize_notification(inserted[0] if inserted else None), "message": "Notification saved successfully."}


def update_payroll_notification_status(
    db: Session,
    user: LocalAuthUser,
    *,
    entity_id: int | None,
    record_id: int,
    status_value: Any,
) -> dict[str, Any]:
    normalized_entity_id = _require_payroll_admin(db, user, entity_id)
    next_status = _nullable_string(status_value)
    if not next_status or next_status not in NOTIFICATION_STATUSES:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail={"message": "Select a valid status.", "errors": {"status": "Select a valid status."}},
        )
    user_id = _parse_positive_int(getattr(user, "id", None))
    rows = _rows(
        db.execute(
            text(
                """
                UPDATE payroll_notifications
                SET status = :status,
                    updated_by = :user_id,
                    updated_at = NOW()
                WHERE id = :record_id AND entity_id = :entity_id AND deleted_at IS NULL
                RETURNING *
                """
            ),
            {"status": next_status, "user_id": user_id, "record_id": record_id, "entity_id": normalized_entity_id},
        )
    )
    if not rows:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Notification not found.")
    db.commit()
    return {"success": True, "data": _serialize_notification(rows[0]), "message": "Notification status updated successfully."}


def _serialize_ticket_comment(row: dict[str, Any] | None) -> dict[str, Any] | None:
    if not row:
        return None
    data = dict(row)
    data["payload"] = _json_dict(data.get("payload"))
    data["created_at"] = _iso_datetime(data.get("created_at"))
    data["updated_at"] = _iso_datetime(data.get("updated_at"))
    return data


def _serialize_ticket(row: dict[str, Any] | None, comments: list[dict[str, Any]] | None = None) -> dict[str, Any] | None:
    if not row:
        return None
    data = dict(row)
    data["payload"] = _json_dict(data.get("payload"))
    data["comments"] = comments if comments is not None else data.get("comments") if isinstance(data.get("comments"), list) else []
    data["created_at"] = _iso_datetime(data.get("created_at"))
    data["updated_at"] = _iso_datetime(data.get("updated_at"))
    data["deleted_at"] = _iso_datetime(data.get("deleted_at"))
    return data


def _validate_ticket(payload: dict[str, Any]) -> dict[str, str]:
    errors: dict[str, str] = {}
    if not _nullable_string(payload.get("category")):
        errors["category"] = "Ticket category is required."
    if not _nullable_string(payload.get("description")):
        errors["description"] = "Description is required."
    status_value = _nullable_string(payload.get("status")) or "open"
    if status_value not in TICKET_STATUSES:
        errors["status"] = "Select a valid status."
    return errors


def _load_ticket_comments(db: Session, entity_id: int, ticket_id: int) -> list[dict[str, Any]]:
    rows = _rows(
        db.execute(
            text("SELECT * FROM payroll_ticket_comments WHERE entity_id = :entity_id AND ticket_id = :ticket_id ORDER BY created_at ASC, id ASC"),
            {"entity_id": entity_id, "ticket_id": ticket_id},
        )
    )
    return [_serialize_ticket_comment(row) for row in rows]


def list_payroll_tickets(db: Session, user: LocalAuthUser, *, entity_id: int | None) -> dict[str, Any]:
    normalized_entity_id = _require_payroll_admin(db, user, entity_id)
    _assert_entity_exists(db, normalized_entity_id)
    rows = _rows(
        db.execute(
            text("SELECT * FROM payroll_tickets WHERE entity_id = :entity_id AND deleted_at IS NULL ORDER BY updated_at DESC, id DESC"),
            {"entity_id": normalized_entity_id},
        )
    )
    data = [
        _serialize_ticket(row, _load_ticket_comments(db, normalized_entity_id, _parse_positive_int(row.get("id")) or 0))
        for row in rows
    ]
    return {"success": True, "data": data}


def save_payroll_ticket(
    db: Session,
    user: LocalAuthUser,
    *,
    payload: dict[str, Any],
    record_id: int | None = None,
) -> dict[str, Any]:
    entity_id = _require_payroll_admin(db, user, _parse_positive_int(payload.get("entity_id")))
    errors = _validate_ticket(payload)
    if errors:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail={"message": "Please fix ticket validation errors.", "errors": errors})
    user_id = _parse_positive_int(getattr(user, "id", None))
    row_payload = {"attachment_placeholder": _nullable_string(payload.get("attachment_placeholder"))}
    params = {
        "entity_id": entity_id,
        "employee_id": _parse_positive_int(payload.get("employee_id")),
        "employee_code": _nullable_string(payload.get("employee_code")),
        "employee_name": _nullable_string(payload.get("employee_name")),
        "category": _nullable_string(payload.get("category")),
        "priority": _nullable_string(payload.get("priority")) or "medium",
        "description": _nullable_string(payload.get("description")),
        "assigned_to": _nullable_string(payload.get("assigned_to")),
        "status": _nullable_string(payload.get("status")) or "open",
        "payload": _json_dumps(row_payload),
        "user_id": user_id,
    }
    if record_id:
        params["record_id"] = record_id
        rows = _rows(
            db.execute(
                text(
                    """
                    UPDATE payroll_tickets
                    SET employee_id = :employee_id,
                        employee_code = :employee_code,
                        employee_name = :employee_name,
                        category = :category,
                        priority = :priority,
                        description = :description,
                        assigned_to = :assigned_to,
                        status = :status,
                        payload = CAST(:payload AS jsonb),
                        updated_by = :user_id,
                        updated_at = NOW()
                    WHERE id = :record_id AND entity_id = :entity_id AND deleted_at IS NULL
                    RETURNING *
                    """
                ),
                params,
            )
        )
        if not rows:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Ticket not found.")
        db.commit()
        return {
            "success": True,
            "data": _serialize_ticket(rows[0], _load_ticket_comments(db, entity_id, record_id)),
            "message": "Ticket updated successfully.",
        }

    rows = _rows(
        db.execute(
            text(
                """
                INSERT INTO payroll_tickets (
                  entity_id, employee_id, employee_code, employee_name, category, priority, description,
                  assigned_to, status, payload, created_by, updated_by
                )
                VALUES (
                  :entity_id, :employee_id, :employee_code, :employee_name, :category, :priority, :description,
                  :assigned_to, :status, CAST(:payload AS jsonb), :user_id, :user_id
                )
                RETURNING *
                """
            ),
            params,
        )
    )
    db.commit()
    return {"success": True, "data": _serialize_ticket(rows[0] if rows else None, []), "message": "Ticket created successfully."}


def add_payroll_ticket_comment(
    db: Session,
    user: LocalAuthUser,
    *,
    entity_id: int | None,
    ticket_id: int,
    comment_text: Any,
) -> dict[str, Any]:
    normalized_entity_id = _require_payroll_admin(db, user, entity_id)
    comment = _nullable_string(comment_text)
    if not comment:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail={"message": "Comment is required.", "errors": {"comment_text": "Comment is required."}},
        )
    user_id = _parse_positive_int(getattr(user, "id", None))
    rows = _rows(
        db.execute(
            text(
                """
                INSERT INTO payroll_ticket_comments (entity_id, ticket_id, comment_text, payload, created_by, updated_by)
                VALUES (:entity_id, :ticket_id, :comment_text, '{}'::jsonb, :user_id, :user_id)
                RETURNING *
                """
            ),
            {"entity_id": normalized_entity_id, "ticket_id": ticket_id, "comment_text": comment, "user_id": user_id},
        )
    )
    db.execute(
        text("UPDATE payroll_tickets SET updated_at = NOW(), updated_by = :user_id WHERE id = :ticket_id AND entity_id = :entity_id"),
        {"user_id": user_id, "ticket_id": ticket_id, "entity_id": normalized_entity_id},
    )
    db.commit()
    return {"success": True, "data": _serialize_ticket_comment(rows[0] if rows else None), "message": "Ticket comment added successfully."}

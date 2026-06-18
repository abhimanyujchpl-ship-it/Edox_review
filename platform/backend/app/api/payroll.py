from __future__ import annotations

import json
import os
import subprocess
import time
from pathlib import Path
from typing import Any

import httpx
from fastapi import APIRouter, Body, Depends, HTTPException, Request, Response, status
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.database import get_db
from app.core.permissions import can_access_entity_id
from app.core.security import LocalAuthUser, get_current_user
from app.models.company import Company
from app.modules.payroll.access import (
    list_payroll_leave_approvers,
    require_payroll_access_context,
    serialize_payroll_access_context,
)
from app.modules.payroll.approval_operations import (
    NATIVE_APPROVAL_ROUTES,
    delete_approval_operation,
    get_approval_operation,
    list_approval_operations,
    save_approval_operation,
    update_approval_operation_status,
)
from app.modules.payroll.business_settings import (
    get_company_details,
    get_payout_settings,
    save_company_details,
    save_payout_settings,
)
from app.modules.payroll.leave_balances import (
    get_leave_dashboard,
    list_leave_balances,
    list_leave_ledger,
)
from app.modules.payroll.leave_applications import (
    delete_leave_application,
    get_leave_application,
    list_leave_applications,
    save_leave_application,
    update_leave_application_status,
)
from app.modules.payroll.master_records import (
    ATTENDANCE_MANAGEMENT_MASTER_DEFINITIONS,
    ATTENDANCE_MANAGEMENT_MASTER_ROUTES,
    BUSINESS_SETTINGS_MASTER_ROUTES,
    EMPLOYEE_MANAGEMENT_MASTER_DEFINITIONS,
    EMPLOYEE_MANAGEMENT_MASTER_ROUTES,
    LEAVE_MANAGEMENT_MASTER_DEFINITIONS,
    LEAVE_MANAGEMENT_MASTER_ROUTES,
    delete_master_record,
    get_master_record,
    list_master_records,
    save_master_record,
    update_master_record_status,
)
from app.modules.payroll.operation_records import (
    delete_attendance_approval_operation,
    delete_attendance_record_operation,
    get_attendance_operation_record,
    list_attendance_import_batches,
    list_attendance_operation_records,
    save_attendance_import_batch,
    save_attendance_approval_operation,
    save_attendance_record_operation,
    save_self_check_in,
    save_self_check_out,
    update_attendance_approval_operation_status,
    update_attendance_import_batch_status,
    update_attendance_record_operation_status,
)
from app.modules.payroll.payout_control import (
    approve_payout_batch,
    create_payout_from_salary_advice,
    list_payout_batches,
    record_payout_payment,
    update_payout_hold_status,
)
from app.modules.payroll.payout_operations import (
    NATIVE_PAYOUT_OPERATION_ROUTES,
    delete_payout_operation,
    get_payout_operation,
    list_payout_operations,
    save_payout_operation,
    update_payout_operation_status,
)
from app.modules.payroll.salary_assignments import (
    delete_salary_assignment,
    export_salary_assignments,
    get_salary_assignment,
    import_salary_assignments,
    list_salary_assignments,
    salary_assignment_options,
    save_salary_assignment,
)
from app.modules.payroll.salary_advice import (
    delete_monthly_processing_row,
    export_monthly_processing_rows,
    generate_draft_salary_advice,
    generate_monthly_payroll,
    get_monthly_processing_row,
    get_payroll_processing_settings,
    list_salary_advice_batches,
    list_monthly_processing_rows,
    lock_draft_salary_advice,
    save_payroll_processing_settings,
    save_draft_salary_advice,
    update_monthly_processing_payment_status,
    update_monthly_processing_row,
)
from app.modules.payroll.salary_structures import (
    add_salary_component,
    delete_salary_structure,
    delete_salary_component,
    duplicate_salary_component,
    duplicate_salary_structure,
    export_salary_structures,
    get_salary_structure,
    import_salary_structures,
    list_salary_structures,
    preview_salary_structure,
    save_salary_structure,
    set_default_salary_structure,
    update_salary_component,
    update_salary_structure_status,
)

router = APIRouter(prefix="/api/payroll", tags=["Payroll"])

HOP_BY_HOP_HEADERS = {
    "connection",
    "keep-alive",
    "proxy-authenticate",
    "proxy-authorization",
    "te",
    "trailer",
    "transfer-encoding",
    "upgrade",
    "host",
    "content-length",
}

FORWARDED_RESPONSE_HEADERS = {
    "content-type",
    "content-disposition",
    "cache-control",
    "etag",
    "last-modified",
}

BASE_DIR = Path(__file__).resolve().parents[4]
PAYROLL_BACKEND_DIR = BASE_DIR / "modules" / "PayRoll" / "backend"
PAYROLL_NODE_ENTRY = PAYROLL_BACKEND_DIR / "src" / "server.js"

_LAST_NODE_START_TS = 0.0


PAYROLL_MENU_ITEMS = [
    "Onboarding Assistant",
    "Dashboard",
    "Employee Management",
    "Attendance Management",
    "Approvals",
    "Payouts",
    "Leave Management",
    "Broadcast",
    "Business Settings",
    "Reports",
    "Help & Support",
]


def _parse_positive_int(raw: str | int | None) -> int | None:
    if raw is None:
        return None
    try:
        value = int(str(raw).strip())
    except (TypeError, ValueError):
        return None
    return value if value > 0 else None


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


def _parse_int_list(raw: Any) -> list[int]:
    parsed = _parse_jsonish(raw)
    values = parsed if isinstance(parsed, list) else str(parsed or "").split(",")
    result: list[int] = []
    for item in values:
        value = _parse_positive_int(item)
        if value and value not in result:
            result.append(value)
    return result


def _is_inactive_payroll_status(raw: Any) -> bool:
    return str(raw or "").strip().lower() in {"inactive", "disabled", "deleted", "terminated", "resigned", "relieved"}


def _load_payroll_entity_scope(db: Session, user: LocalAuthUser) -> tuple[bool, bool, set[int]]:
    """Return Payroll User Management entity scope for the logged-in user."""
    email = str(user.email or "").strip().lower()
    if not email:
        return False, False, set()

    rows = db.execute(
        text(
            """
            SELECT payload, is_active
            FROM payroll_master_records
            WHERE master_type = 'payroll_user'
              AND deleted_at IS NULL
              AND lower(payload->>'email') = :email
            """
        ),
        {"email": email},
    ).mappings().all()

    active_rows = []
    for row in rows:
        payload = row.payload or {}
        if bool(row.is_active) and not _is_inactive_payroll_status(payload.get("status")):
            active_rows.append(payload)

    if not active_rows:
        return False, False, set()

    scoped_ids: set[int] = set()
    allow_all = False
    for payload in active_rows:
        entity_ids = _parse_int_list(payload.get("entity_access"))
        if entity_ids:
            scoped_ids.update(entity_ids)
        else:
            allow_all = True

    return True, allow_all, scoped_ids


def _extract_entity_id(request: Request, body_bytes: bytes) -> int | None:
    query_id = _parse_positive_int(request.query_params.get("entity_id"))
    if query_id is not None:
        return query_id

    if not body_bytes:
        return None

    content_type = (request.headers.get("content-type") or "").lower()
    if "application/json" not in content_type:
        return None

    try:
        payload = json.loads(body_bytes.decode("utf-8"))
    except Exception:
        return None

    if isinstance(payload, dict):
        return _parse_positive_int(payload.get("entity_id"))

    return None


def _build_forward_headers(request: Request, user: LocalAuthUser, gateway_token: str) -> dict[str, str]:
    blocked = HOP_BY_HOP_HEADERS.union(
        {
            "authorization",
            "x-platform-gateway-token",
            "x-payroll-user-id",
            "x-payroll-username",
            "x-payroll-user-email",
        }
    )
    headers: dict[str, str] = {}

    for key, value in request.headers.items():
        if key.lower() in blocked:
            continue
        headers[key] = value

    headers["x-platform-gateway-token"] = gateway_token
    headers["x-payroll-user-id"] = str(user.id)
    headers["x-payroll-username"] = user.username
    headers["x-payroll-user-email"] = user.email
    return headers


async def _is_payroll_node_alive(base_url: str, timeout_seconds: float = 2.0) -> bool:
    health_url = f"{base_url.rstrip('/')}/api/health"
    try:
        timeout = httpx.Timeout(timeout_seconds)
        async with httpx.AsyncClient(timeout=timeout, follow_redirects=True) as client:
            response = await client.get(health_url)
        return response.status_code == 200
    except Exception:
        return False


def _start_payroll_node_server(settings) -> None:
    global _LAST_NODE_START_TS

    now = time.time()
    if now - _LAST_NODE_START_TS < 3.0:
        return
    _LAST_NODE_START_TS = now

    if not PAYROLL_NODE_ENTRY.exists():
        raise FileNotFoundError(f"Payroll node server entry missing at {PAYROLL_NODE_ENTRY}")

    env = {
        **os.environ,
        "DATABASE_URL": settings.DATABASE_URL,
        "PORT": str(settings.PAYROLL_PORT),
        "PAYROLL_HOST": "127.0.0.1",
        "PAYROLL_GATEWAY_TOKEN": settings.PAYROLL_GATEWAY_TOKEN,
    }

    creation_flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    subprocess.Popen(
        ["node", str(PAYROLL_NODE_ENTRY)],
        cwd=str(PAYROLL_BACKEND_DIR),
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        creationflags=creation_flags,
        env=env,
    )


async def _ensure_payroll_node_server(settings) -> None:
    base_url = settings.PAYROLL_BASE_URL
    if await _is_payroll_node_alive(base_url):
        return

    if not settings.PAYROLL_AUTO_START:
        raise RuntimeError("Payroll node backend is not reachable.")

    _start_payroll_node_server(settings)

    deadline = time.time() + 25
    while time.time() < deadline:
        if await _is_payroll_node_alive(base_url):
            return
        time.sleep(0.5)

    raise RuntimeError("Payroll node backend failed to start.")


async def _forward_request(request: Request, target_path: str, user: LocalAuthUser, _db: Session) -> Response:
    settings = get_settings()
    await _ensure_payroll_node_server(settings)

    raw_body = await request.body()
    entity_id = _extract_entity_id(request, raw_body)
    if entity_id is not None and not can_access_entity_id(user, entity_id):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Access denied for selected entity.")

    upstream_base = settings.PAYROLL_BASE_URL.rstrip("/")
    trimmed_target = target_path.strip("/")
    if trimmed_target:
        upstream_url = f"{upstream_base}/api/payroll/{trimmed_target}"
    else:
        upstream_url = f"{upstream_base}/api/payroll"

    timeout = httpx.Timeout(settings.PAYROLL_TIMEOUT_SECONDS)
    headers = _build_forward_headers(request, user=user, gateway_token=settings.PAYROLL_GATEWAY_TOKEN)
    params = list(request.query_params.multi_items())

    try:
        async with httpx.AsyncClient(timeout=timeout, follow_redirects=True) as client:
            upstream_response = await client.request(
                method=request.method,
                url=upstream_url,
                headers=headers,
                params=params,
                content=raw_body if raw_body else None,
            )
    except httpx.TimeoutException as exc:
        raise HTTPException(
            status_code=status.HTTP_504_GATEWAY_TIMEOUT,
            detail=f"Payroll sidecar timeout: {exc}",
        ) from exc
    except httpx.HTTPError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Payroll sidecar request failed: {exc}",
        ) from exc

    response_headers = {
        key: value
        for key, value in upstream_response.headers.items()
        if key.lower() in FORWARDED_RESPONSE_HEADERS
    }

    return Response(
        content=upstream_response.content,
        status_code=upstream_response.status_code,
        headers=response_headers,
    )


@router.get("/health")
def payroll_health() -> dict[str, str]:
    return {"module": "Payroll", "status": "ready", "backend": "platform"}


@router.get("/menu")
def payroll_menu() -> dict[str, Any]:
    return {"module": "Payroll", "primary": PAYROLL_MENU_ITEMS}


@router.get("/overview")
def payroll_overview(
    request: Request,
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    entity_id = _parse_positive_int(request.query_params.get("entity_id"))
    if entity_id is not None and not can_access_entity_id(user, entity_id):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Access denied for selected entity.")
    return {
        "entity_id": entity_id,
        "module": "Payroll",
        "status": "shell_ready",
        "message": "Payroll module shell is ready. Business logic will be added phase by phase.",
    }


@router.get("/entities")
def list_payroll_entities(
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> list[dict[str, Any]]:
    """Return entity options for Payroll without requiring Connectors module access."""
    workspace_id = _parse_positive_int(request.headers.get("x-license-id")) or _parse_positive_int(
        request.query_params.get("workspace_id")
    ) or _parse_positive_int(getattr(user, "workspace_id", None))

    if not workspace_id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="No selected Payroll license found.")

    if getattr(user, "workspace_id", None) and int(user.workspace_id) != int(workspace_id):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="You do not have access to the selected license.")

    query = db.query(Company).filter(Company.workspace_id == workspace_id).order_by(Company.id.asc())
    companies = query.all()

    has_payroll_mapping, payroll_all_entities, payroll_entity_ids = _load_payroll_entity_scope(db, user)
    if not has_payroll_mapping:
        allowed_entities = []
    else:
        allowed_entities = [
            company
            for company in companies
            if can_access_entity_id(user, company.id)
            and (payroll_all_entities or int(company.id) in payroll_entity_ids)
        ]
    return [
        {
            "id": company.id,
            "display_name": company.display_name,
            "tally_company_name": company.tally_company_name,
            "is_active": company.is_active,
            "workspace_id": company.workspace_id,
            "group_id": company.group_id,
            "entity_code": company.entity_code,
        }
        for company in allowed_entities
    ]


@router.get("/access-context")
def payroll_access_context(
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    _entity_id, context = require_payroll_access_context(
        db,
        user,
        _parse_positive_int(request.query_params.get("entity_id")),
    )
    return {"success": True, "data": serialize_payroll_access_context(context)}


@router.get("/leave-approvers")
def payroll_leave_approvers(
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    entity_id, _context = require_payroll_access_context(
        db,
        user,
        _parse_positive_int(request.query_params.get("entity_id")),
    )
    return {"success": True, "data": list_payroll_leave_approvers(db, entity_id)}


@router.get("/leave-balances")
def payroll_leave_balances(
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return list_leave_balances(
        db,
        user,
        entity_id=_parse_positive_int(request.query_params.get("entity_id")),
        employee_id=_parse_positive_int(request.query_params.get("employee_id")),
    )


@router.get("/leave-ledger")
def payroll_leave_ledger(
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return list_leave_ledger(
        db,
        user,
        entity_id=_parse_positive_int(request.query_params.get("entity_id")),
        employee_id=_parse_positive_int(request.query_params.get("employee_id")),
    )


@router.get("/leave-dashboard")
def payroll_leave_dashboard(
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return get_leave_dashboard(
        db,
        user,
        entity_id=_parse_positive_int(request.query_params.get("entity_id")),
        employee_id=_parse_positive_int(request.query_params.get("employee_id")),
    )


@router.get("/leave-applications")
def payroll_leave_application_records(
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return list_leave_applications(
        db,
        user,
        entity_id=_parse_positive_int(request.query_params.get("entity_id")),
        month=request.query_params.get("month"),
        date_value=request.query_params.get("date"),
        status_value=request.query_params.get("status"),
    )


@router.post("/leave-applications")
def payroll_leave_application_save(
    payload: dict[str, Any] = Body(default_factory=dict),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return save_leave_application(db, user, payload=payload)


@router.get("/leave-applications/{record_id}")
def payroll_leave_application_record(
    record_id: str,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    parsed_record_id = _parse_positive_int(record_id)
    if not parsed_record_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid record id is required.")
    return get_leave_application(
        db,
        user,
        entity_id=_parse_positive_int(request.query_params.get("entity_id")),
        record_id=parsed_record_id,
    )


@router.put("/leave-applications/{record_id}")
def payroll_leave_application_update(
    record_id: str,
    payload: dict[str, Any] = Body(default_factory=dict),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    parsed_record_id = _parse_positive_int(record_id)
    if not parsed_record_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid record id is required.")
    return save_leave_application(db, user, payload=payload, record_id=parsed_record_id)


@router.patch("/leave-applications/{record_id}/status")
def payroll_leave_application_status(
    record_id: str,
    request: Request,
    payload: dict[str, Any] = Body(default_factory=dict),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    parsed_record_id = _parse_positive_int(record_id)
    if not parsed_record_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid record id is required.")
    return update_leave_application_status(
        db,
        user,
        entity_id=_parse_positive_int(payload.get("entity_id")) or _parse_positive_int(request.query_params.get("entity_id")),
        record_id=parsed_record_id,
        status_value=payload.get("status"),
        remarks=payload.get("remarks"),
    )


@router.delete("/leave-applications/{record_id}")
def payroll_leave_application_delete(
    record_id: str,
    request: Request,
    payload: dict[str, Any] = Body(default_factory=dict),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    parsed_record_id = _parse_positive_int(record_id)
    if not parsed_record_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid record id is required.")
    return delete_leave_application(
        db,
        user,
        entity_id=_parse_positive_int(payload.get("entity_id")) or _parse_positive_int(request.query_params.get("entity_id")),
        record_id=parsed_record_id,
    )


def _approval_operation_list_handler(operation_route: str):
    def handler(
        request: Request,
        db: Session = Depends(get_db),
        user: LocalAuthUser = Depends(get_current_user),
    ) -> dict[str, Any]:
        return list_approval_operations(
            db,
            user,
            operation_route=operation_route,
            entity_id=_parse_positive_int(request.query_params.get("entity_id")),
            month=request.query_params.get("month"),
            date_value=request.query_params.get("date"),
            status_value=request.query_params.get("status"),
        )

    handler.__name__ = f"payroll_approval_{operation_route.replace('-', '_')}_list"
    return handler


def _approval_operation_post_handler(operation_route: str):
    def handler(
        payload: dict[str, Any] = Body(default_factory=dict),
        db: Session = Depends(get_db),
        user: LocalAuthUser = Depends(get_current_user),
    ) -> dict[str, Any]:
        return save_approval_operation(db, user, operation_route=operation_route, payload=payload)

    handler.__name__ = f"payroll_approval_{operation_route.replace('-', '_')}_post"
    return handler


def _approval_operation_get_handler(operation_route: str):
    def handler(
        record_id: str,
        request: Request,
        db: Session = Depends(get_db),
        user: LocalAuthUser = Depends(get_current_user),
    ) -> dict[str, Any]:
        parsed_record_id = _parse_positive_int(record_id)
        if not parsed_record_id:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid record id is required.")
        return get_approval_operation(
            db,
            user,
            operation_route=operation_route,
            entity_id=_parse_positive_int(request.query_params.get("entity_id")),
            record_id=parsed_record_id,
        )

    handler.__name__ = f"payroll_approval_{operation_route.replace('-', '_')}_get"
    return handler


def _approval_operation_put_handler(operation_route: str):
    def handler(
        record_id: str,
        payload: dict[str, Any] = Body(default_factory=dict),
        db: Session = Depends(get_db),
        user: LocalAuthUser = Depends(get_current_user),
    ) -> dict[str, Any]:
        parsed_record_id = _parse_positive_int(record_id)
        if not parsed_record_id:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid record id is required.")
        return save_approval_operation(db, user, operation_route=operation_route, payload=payload, record_id=parsed_record_id)

    handler.__name__ = f"payroll_approval_{operation_route.replace('-', '_')}_put"
    return handler


def _approval_operation_status_handler(operation_route: str):
    def handler(
        record_id: str,
        request: Request,
        payload: dict[str, Any] = Body(default_factory=dict),
        db: Session = Depends(get_db),
        user: LocalAuthUser = Depends(get_current_user),
    ) -> dict[str, Any]:
        parsed_record_id = _parse_positive_int(record_id)
        if not parsed_record_id:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid record id is required.")
        return update_approval_operation_status(
            db,
            user,
            operation_route=operation_route,
            entity_id=_parse_positive_int(payload.get("entity_id")) or _parse_positive_int(request.query_params.get("entity_id")),
            record_id=parsed_record_id,
            status_value=payload.get("status"),
            remarks=payload.get("remarks"),
        )

    handler.__name__ = f"payroll_approval_{operation_route.replace('-', '_')}_status"
    return handler


def _approval_operation_delete_handler(operation_route: str):
    def handler(
        record_id: str,
        request: Request,
        payload: dict[str, Any] = Body(default_factory=dict),
        db: Session = Depends(get_db),
        user: LocalAuthUser = Depends(get_current_user),
    ) -> dict[str, Any]:
        parsed_record_id = _parse_positive_int(record_id)
        if not parsed_record_id:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid record id is required.")
        return delete_approval_operation(
            db,
            user,
            operation_route=operation_route,
            entity_id=_parse_positive_int(payload.get("entity_id")) or _parse_positive_int(request.query_params.get("entity_id")),
            record_id=parsed_record_id,
        )

    handler.__name__ = f"payroll_approval_{operation_route.replace('-', '_')}_delete"
    return handler


def _operation_name_fragment(operation_route: str) -> str:
    return operation_route.replace("/", "_").replace("-", "_")


def _payout_operation_list_handler(operation_route: str):
    def handler(
        request: Request,
        db: Session = Depends(get_db),
        user: LocalAuthUser = Depends(get_current_user),
    ) -> dict[str, Any]:
        return list_payout_operations(
            db,
            user,
            operation_route=operation_route,
            entity_id=_parse_positive_int(request.query_params.get("entity_id")),
            month=request.query_params.get("month"),
            date_value=request.query_params.get("date"),
            status_value=request.query_params.get("status"),
        )

    handler.__name__ = f"payroll_payout_{_operation_name_fragment(operation_route)}_list"
    return handler


def _payout_operation_post_handler(operation_route: str):
    def handler(
        payload: dict[str, Any] = Body(default_factory=dict),
        db: Session = Depends(get_db),
        user: LocalAuthUser = Depends(get_current_user),
    ) -> dict[str, Any]:
        return save_payout_operation(db, user, operation_route=operation_route, payload=payload)

    handler.__name__ = f"payroll_payout_{_operation_name_fragment(operation_route)}_post"
    return handler


def _payout_operation_get_handler(operation_route: str):
    def handler(
        record_id: str,
        request: Request,
        db: Session = Depends(get_db),
        user: LocalAuthUser = Depends(get_current_user),
    ) -> dict[str, Any]:
        parsed_record_id = _parse_positive_int(record_id)
        if not parsed_record_id:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid record id is required.")
        return get_payout_operation(
            db,
            user,
            operation_route=operation_route,
            entity_id=_parse_positive_int(request.query_params.get("entity_id")),
            record_id=parsed_record_id,
        )

    handler.__name__ = f"payroll_payout_{_operation_name_fragment(operation_route)}_get"
    return handler


def _payout_operation_put_handler(operation_route: str):
    def handler(
        record_id: str,
        payload: dict[str, Any] = Body(default_factory=dict),
        db: Session = Depends(get_db),
        user: LocalAuthUser = Depends(get_current_user),
    ) -> dict[str, Any]:
        parsed_record_id = _parse_positive_int(record_id)
        if not parsed_record_id:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid record id is required.")
        return save_payout_operation(db, user, operation_route=operation_route, payload=payload, record_id=parsed_record_id)

    handler.__name__ = f"payroll_payout_{_operation_name_fragment(operation_route)}_put"
    return handler


def _payout_operation_status_handler(operation_route: str):
    def handler(
        record_id: str,
        request: Request,
        payload: dict[str, Any] = Body(default_factory=dict),
        db: Session = Depends(get_db),
        user: LocalAuthUser = Depends(get_current_user),
    ) -> dict[str, Any]:
        parsed_record_id = _parse_positive_int(record_id)
        if not parsed_record_id:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid record id is required.")
        return update_payout_operation_status(
            db,
            user,
            operation_route=operation_route,
            entity_id=_parse_positive_int(payload.get("entity_id")) or _parse_positive_int(request.query_params.get("entity_id")),
            record_id=parsed_record_id,
            status_value=payload.get("status"),
            remarks=payload.get("remarks"),
        )

    handler.__name__ = f"payroll_payout_{_operation_name_fragment(operation_route)}_status"
    return handler


def _payout_operation_delete_handler(operation_route: str):
    def handler(
        record_id: str,
        request: Request,
        payload: dict[str, Any] = Body(default_factory=dict),
        db: Session = Depends(get_db),
        user: LocalAuthUser = Depends(get_current_user),
    ) -> dict[str, Any]:
        parsed_record_id = _parse_positive_int(record_id)
        if not parsed_record_id:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid record id is required.")
        return delete_payout_operation(
            db,
            user,
            operation_route=operation_route,
            entity_id=_parse_positive_int(payload.get("entity_id")) or _parse_positive_int(request.query_params.get("entity_id")),
            record_id=parsed_record_id,
        )

    handler.__name__ = f"payroll_payout_{_operation_name_fragment(operation_route)}_delete"
    return handler


@router.get("/business-settings/company-details")
def payroll_company_details(
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return get_company_details(
        db,
        user,
        entity_id=_parse_positive_int(request.query_params.get("entity_id")),
    )


@router.post("/business-settings/company-details")
def payroll_save_company_details(
    payload: dict[str, Any] = Body(default_factory=dict),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return save_company_details(db, user, payload=payload)


@router.put("/business-settings/company-details/{record_id}")
def payroll_update_company_details(
    record_id: str,
    payload: dict[str, Any] = Body(default_factory=dict),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    parsed_record_id = _parse_positive_int(record_id)
    if not parsed_record_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid record id is required.")
    return save_company_details(db, user, payload=payload, record_id=parsed_record_id)


@router.post("/business-settings/company-details/logo")
def payroll_company_details_logo() -> dict[str, str]:
    raise HTTPException(status_code=status.HTTP_501_NOT_IMPLEMENTED, detail="Logo upload will be enabled in next phase.")


@router.get("/business-settings/payout-date")
def payroll_payout_date(
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return get_payout_settings(
        db,
        user,
        entity_id=_parse_positive_int(request.query_params.get("entity_id")),
    )


@router.post("/business-settings/payout-date")
def payroll_save_payout_date(
    payload: dict[str, Any] = Body(default_factory=dict),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return save_payout_settings(db, user, payload=payload)


@router.put("/business-settings/payout-date/{record_id}")
def payroll_update_payout_date(
    record_id: str,
    payload: dict[str, Any] = Body(default_factory=dict),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    parsed_record_id = _parse_positive_int(record_id)
    if not parsed_record_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid record id is required.")
    return save_payout_settings(db, user, payload=payload, record_id=parsed_record_id)


@router.get("/business-settings/salary-structures")
def payroll_salary_structures(
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return list_salary_structures(
        db,
        user,
        entity_id=_parse_positive_int(request.query_params.get("entity_id")),
    )


@router.post("/business-settings/salary-structures")
def payroll_save_salary_structure(
    payload: dict[str, Any] = Body(default_factory=dict),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return save_salary_structure(db, user, payload=payload)


@router.get("/business-settings/salary-structures/export")
def payroll_salary_structure_export(
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return export_salary_structures(
        db,
        user,
        entity_id=_parse_positive_int(request.query_params.get("entity_id")),
        scope=request.query_params.get("scope"),
        structure_id=_parse_positive_int(request.query_params.get("structure_id")),
    )


@router.post("/business-settings/salary-structures/preview")
def payroll_salary_structure_preview(
    payload: dict[str, Any] = Body(default_factory=dict),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return preview_salary_structure(db, user, payload=payload)


@router.post("/business-settings/salary-structures/import")
def payroll_salary_structure_import(
    payload: dict[str, Any] = Body(default_factory=dict),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return import_salary_structures(db, user, payload=payload)


@router.get("/business-settings/salary-structures/{record_id}")
def payroll_salary_structure(
    record_id: str,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    parsed_record_id = _parse_positive_int(record_id)
    if not parsed_record_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid record id is required.")
    return get_salary_structure(
        db,
        user,
        entity_id=_parse_positive_int(request.query_params.get("entity_id")),
        record_id=parsed_record_id,
    )


@router.put("/business-settings/salary-structures/{record_id}")
def payroll_update_salary_structure(
    record_id: str,
    payload: dict[str, Any] = Body(default_factory=dict),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    parsed_record_id = _parse_positive_int(record_id)
    if not parsed_record_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid record id is required.")
    return save_salary_structure(db, user, payload=payload, record_id=parsed_record_id)


@router.post("/business-settings/salary-structures/{record_id}/components")
def payroll_add_salary_component(
    record_id: str,
    request: Request,
    payload: dict[str, Any] = Body(default_factory=dict),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    parsed_record_id = _parse_positive_int(record_id)
    if not parsed_record_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid record id is required.")
    return add_salary_component(
        db,
        user,
        entity_id=_parse_positive_int(payload.get("entity_id")) or _parse_positive_int(request.query_params.get("entity_id")),
        record_id=parsed_record_id,
        payload=payload,
    )


@router.put("/business-settings/salary-structures/{record_id}/components/{component_id}")
def payroll_update_salary_component(
    record_id: str,
    component_id: str,
    request: Request,
    payload: dict[str, Any] = Body(default_factory=dict),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    parsed_record_id = _parse_positive_int(record_id)
    parsed_component_id = _parse_positive_int(component_id)
    if not parsed_record_id or not parsed_component_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid salary structure and component ids are required.")
    return update_salary_component(
        db,
        user,
        entity_id=_parse_positive_int(payload.get("entity_id")) or _parse_positive_int(request.query_params.get("entity_id")),
        record_id=parsed_record_id,
        component_id=parsed_component_id,
        payload=payload,
    )


@router.delete("/business-settings/salary-structures/{record_id}/components/{component_id}")
def payroll_delete_salary_component(
    record_id: str,
    component_id: str,
    request: Request,
    payload: dict[str, Any] = Body(default_factory=dict),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    parsed_record_id = _parse_positive_int(record_id)
    parsed_component_id = _parse_positive_int(component_id)
    if not parsed_record_id or not parsed_component_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid salary structure and component ids are required.")
    return delete_salary_component(
        db,
        user,
        entity_id=_parse_positive_int(request.query_params.get("entity_id")) or _parse_positive_int(payload.get("entity_id")),
        record_id=parsed_record_id,
        component_id=parsed_component_id,
    )


@router.post("/business-settings/salary-structures/{record_id}/components/{component_id}/duplicate")
def payroll_duplicate_salary_component(
    record_id: str,
    component_id: str,
    request: Request,
    payload: dict[str, Any] = Body(default_factory=dict),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    parsed_record_id = _parse_positive_int(record_id)
    parsed_component_id = _parse_positive_int(component_id)
    if not parsed_record_id or not parsed_component_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid salary structure and component ids are required.")
    return duplicate_salary_component(
        db,
        user,
        entity_id=_parse_positive_int(payload.get("entity_id")) or _parse_positive_int(request.query_params.get("entity_id")),
        record_id=parsed_record_id,
        component_id=parsed_component_id,
    )


@router.post("/business-settings/salary-structures/{record_id}/save-draft")
def payroll_salary_structure_save_draft(
    record_id: str,
    payload: dict[str, Any] = Body(default_factory=dict),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    parsed_record_id = _parse_positive_int(record_id)
    if not parsed_record_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid record id is required.")
    return save_salary_structure(
        db,
        user,
        payload={**payload, "save_mode": "draft"},
        record_id=parsed_record_id,
        forced_save_mode="draft",
        success_message="Salary structure draft saved successfully.",
    )


@router.post("/business-settings/salary-structures/{record_id}/mark-completed")
def payroll_salary_structure_mark_completed(
    record_id: str,
    payload: dict[str, Any] = Body(default_factory=dict),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    parsed_record_id = _parse_positive_int(record_id)
    if not parsed_record_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid record id is required.")
    return save_salary_structure(
        db,
        user,
        payload={**payload, "save_mode": "completed"},
        record_id=parsed_record_id,
        forced_save_mode="completed",
        success_message="Salary structure setup completed successfully.",
    )


@router.post("/business-settings/salary-structures/{record_id}/duplicate")
def payroll_duplicate_salary_structure(
    record_id: str,
    request: Request,
    payload: dict[str, Any] = Body(default_factory=dict),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    parsed_record_id = _parse_positive_int(record_id)
    if not parsed_record_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid record id is required.")
    return duplicate_salary_structure(
        db,
        user,
        entity_id=_parse_positive_int(payload.get("entity_id")) or _parse_positive_int(request.query_params.get("entity_id")),
        record_id=parsed_record_id,
    )


@router.post("/business-settings/salary-structures/{record_id}/set-default")
def payroll_salary_structure_set_default(
    record_id: str,
    request: Request,
    payload: dict[str, Any] = Body(default_factory=dict),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    parsed_record_id = _parse_positive_int(record_id)
    if not parsed_record_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid record id is required.")
    return set_default_salary_structure(
        db,
        user,
        entity_id=_parse_positive_int(payload.get("entity_id")) or _parse_positive_int(request.query_params.get("entity_id")),
        record_id=parsed_record_id,
    )


@router.patch("/business-settings/salary-structures/{record_id}/status")
def payroll_salary_structure_status(
    record_id: str,
    request: Request,
    payload: dict[str, Any] = Body(default_factory=dict),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    parsed_record_id = _parse_positive_int(record_id)
    if not parsed_record_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid record id is required.")
    return update_salary_structure_status(
        db,
        user,
        entity_id=_parse_positive_int(payload.get("entity_id")) or _parse_positive_int(request.query_params.get("entity_id")),
        record_id=parsed_record_id,
        is_active=payload.get("is_active"),
    )


@router.delete("/business-settings/salary-structures/{record_id}")
def payroll_delete_salary_structure(
    record_id: str,
    request: Request,
    payload: dict[str, Any] = Body(default_factory=dict),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    parsed_record_id = _parse_positive_int(record_id)
    if not parsed_record_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid record id is required.")
    return delete_salary_structure(
        db,
        user,
        entity_id=_parse_positive_int(request.query_params.get("entity_id")) or _parse_positive_int(payload.get("entity_id")),
        record_id=parsed_record_id,
    )


@router.get("/business-settings/salary-assignments/options")
def payroll_salary_assignment_options(
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return salary_assignment_options(
        db,
        user,
        entity_id=_parse_positive_int(request.query_params.get("entity_id")),
    )


@router.get("/business-settings/salary-assignments")
def payroll_salary_assignments(
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return list_salary_assignments(
        db,
        user,
        entity_id=_parse_positive_int(request.query_params.get("entity_id")),
    )


@router.post("/business-settings/salary-assignments")
def payroll_save_salary_assignment(
    payload: dict[str, Any] = Body(default_factory=dict),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return save_salary_assignment(db, user, payload=payload)


@router.get("/business-settings/salary-assignments/export")
def payroll_salary_assignment_export(
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return export_salary_assignments(
        db,
        user,
        entity_id=_parse_positive_int(request.query_params.get("entity_id")),
    )


@router.post("/business-settings/salary-assignments/import")
def payroll_salary_assignment_import(
    payload: dict[str, Any] = Body(default_factory=dict),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return import_salary_assignments(db, user, payload=payload)


@router.get("/business-settings/salary-assignments/{record_id}")
def payroll_salary_assignment(
    record_id: str,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    parsed_record_id = _parse_positive_int(record_id)
    if not parsed_record_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid assignment id is required.")
    return get_salary_assignment(
        db,
        user,
        entity_id=_parse_positive_int(request.query_params.get("entity_id")),
        record_id=parsed_record_id,
    )


@router.put("/business-settings/salary-assignments/{record_id}")
def payroll_update_salary_assignment(
    record_id: str,
    payload: dict[str, Any] = Body(default_factory=dict),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    parsed_record_id = _parse_positive_int(record_id)
    if not parsed_record_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid assignment id is required.")
    return save_salary_assignment(db, user, payload=payload, record_id=parsed_record_id)


@router.delete("/business-settings/salary-assignments/{record_id}")
def payroll_delete_salary_assignment(
    record_id: str,
    request: Request,
    payload: dict[str, Any] = Body(default_factory=dict),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    parsed_record_id = _parse_positive_int(record_id)
    if not parsed_record_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid assignment id is required.")
    return delete_salary_assignment(
        db,
        user,
        entity_id=_parse_positive_int(request.query_params.get("entity_id")) or _parse_positive_int(payload.get("entity_id")),
        record_id=parsed_record_id,
    )


def _business_master_list_handler(master_route: str):
    def handler(
        request: Request,
        db: Session = Depends(get_db),
        user: LocalAuthUser = Depends(get_current_user),
    ) -> dict[str, Any]:
        return list_master_records(
            db,
            user,
            master_route=master_route,
            entity_id=_parse_positive_int(request.query_params.get("entity_id")),
        )

    handler.__name__ = f"payroll_business_settings_{master_route.replace('-', '_')}_list"
    return handler


def _business_master_get_handler(master_route: str):
    def handler(
        record_id: str,
        request: Request,
        db: Session = Depends(get_db),
        user: LocalAuthUser = Depends(get_current_user),
    ) -> dict[str, Any]:
        parsed_record_id = _parse_positive_int(record_id)
        if not parsed_record_id:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid record id is required.")
        return get_master_record(
            db,
            user,
            master_route=master_route,
            entity_id=_parse_positive_int(request.query_params.get("entity_id")),
            record_id=parsed_record_id,
        )

    handler.__name__ = f"payroll_business_settings_{master_route.replace('-', '_')}_get"
    return handler


def _business_master_post_handler(master_route: str):
    def handler(
        payload: dict[str, Any] = Body(default_factory=dict),
        db: Session = Depends(get_db),
        user: LocalAuthUser = Depends(get_current_user),
    ) -> dict[str, Any]:
        return save_master_record(db, user, master_route=master_route, payload=payload)

    handler.__name__ = f"payroll_business_settings_{master_route.replace('-', '_')}_post"
    return handler


def _business_master_put_handler(master_route: str):
    def handler(
        record_id: str,
        payload: dict[str, Any] = Body(default_factory=dict),
        db: Session = Depends(get_db),
        user: LocalAuthUser = Depends(get_current_user),
    ) -> dict[str, Any]:
        parsed_record_id = _parse_positive_int(record_id)
        if not parsed_record_id:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid record id is required.")
        return save_master_record(db, user, master_route=master_route, payload=payload, record_id=parsed_record_id)

    handler.__name__ = f"payroll_business_settings_{master_route.replace('-', '_')}_put"
    return handler


def _business_master_status_handler(master_route: str):
    def handler(
        record_id: str,
        request: Request,
        payload: dict[str, Any] = Body(default_factory=dict),
        db: Session = Depends(get_db),
        user: LocalAuthUser = Depends(get_current_user),
    ) -> dict[str, Any]:
        parsed_record_id = _parse_positive_int(record_id)
        if not parsed_record_id:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid record id is required.")
        return update_master_record_status(
            db,
            user,
            master_route=master_route,
            entity_id=_parse_positive_int(payload.get("entity_id")) or _parse_positive_int(request.query_params.get("entity_id")),
            record_id=parsed_record_id,
            is_active=payload.get("is_active"),
        )

    handler.__name__ = f"payroll_business_settings_{master_route.replace('-', '_')}_status"
    return handler


def _business_master_delete_handler(master_route: str):
    def handler(
        record_id: str,
        request: Request,
        payload: dict[str, Any] = Body(default_factory=dict),
        db: Session = Depends(get_db),
        user: LocalAuthUser = Depends(get_current_user),
    ) -> dict[str, Any]:
        parsed_record_id = _parse_positive_int(record_id)
        if not parsed_record_id:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid record id is required.")
        return delete_master_record(
            db,
            user,
            master_route=master_route,
            entity_id=_parse_positive_int(request.query_params.get("entity_id")) or _parse_positive_int(payload.get("entity_id")),
            record_id=parsed_record_id,
        )

    handler.__name__ = f"payroll_business_settings_{master_route.replace('-', '_')}_delete"
    return handler


def _employee_management_master_list_handler(master_route: str):
    def handler(
        request: Request,
        db: Session = Depends(get_db),
        user: LocalAuthUser = Depends(get_current_user),
    ) -> dict[str, Any]:
        return list_master_records(
            db,
            user,
            master_route=master_route,
            entity_id=_parse_positive_int(request.query_params.get("entity_id")),
            definitions=EMPLOYEE_MANAGEMENT_MASTER_DEFINITIONS,
            route_group_label="Payroll employee management",
        )

    handler.__name__ = f"payroll_employee_management_{master_route.replace('-', '_')}_list"
    return handler


def _employee_management_master_get_handler(master_route: str):
    def handler(
        record_id: str,
        request: Request,
        db: Session = Depends(get_db),
        user: LocalAuthUser = Depends(get_current_user),
    ) -> dict[str, Any]:
        parsed_record_id = _parse_positive_int(record_id)
        if not parsed_record_id:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid record id is required.")
        return get_master_record(
            db,
            user,
            master_route=master_route,
            entity_id=_parse_positive_int(request.query_params.get("entity_id")),
            record_id=parsed_record_id,
            definitions=EMPLOYEE_MANAGEMENT_MASTER_DEFINITIONS,
            route_group_label="Payroll employee management",
        )

    handler.__name__ = f"payroll_employee_management_{master_route.replace('-', '_')}_get"
    return handler


def _employee_management_master_post_handler(master_route: str):
    def handler(
        payload: dict[str, Any] = Body(default_factory=dict),
        db: Session = Depends(get_db),
        user: LocalAuthUser = Depends(get_current_user),
    ) -> dict[str, Any]:
        return save_master_record(
            db,
            user,
            master_route=master_route,
            payload=payload,
            definitions=EMPLOYEE_MANAGEMENT_MASTER_DEFINITIONS,
            route_group_label="Payroll employee management",
        )

    handler.__name__ = f"payroll_employee_management_{master_route.replace('-', '_')}_post"
    return handler


def _employee_management_master_put_handler(master_route: str):
    def handler(
        record_id: str,
        payload: dict[str, Any] = Body(default_factory=dict),
        db: Session = Depends(get_db),
        user: LocalAuthUser = Depends(get_current_user),
    ) -> dict[str, Any]:
        parsed_record_id = _parse_positive_int(record_id)
        if not parsed_record_id:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid record id is required.")
        return save_master_record(
            db,
            user,
            master_route=master_route,
            payload=payload,
            record_id=parsed_record_id,
            definitions=EMPLOYEE_MANAGEMENT_MASTER_DEFINITIONS,
            route_group_label="Payroll employee management",
        )

    handler.__name__ = f"payroll_employee_management_{master_route.replace('-', '_')}_put"
    return handler


def _employee_management_master_status_handler(master_route: str):
    def handler(
        record_id: str,
        request: Request,
        payload: dict[str, Any] = Body(default_factory=dict),
        db: Session = Depends(get_db),
        user: LocalAuthUser = Depends(get_current_user),
    ) -> dict[str, Any]:
        parsed_record_id = _parse_positive_int(record_id)
        if not parsed_record_id:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid record id is required.")
        return update_master_record_status(
            db,
            user,
            master_route=master_route,
            entity_id=_parse_positive_int(payload.get("entity_id")) or _parse_positive_int(request.query_params.get("entity_id")),
            record_id=parsed_record_id,
            is_active=payload.get("is_active"),
            definitions=EMPLOYEE_MANAGEMENT_MASTER_DEFINITIONS,
            route_group_label="Payroll employee management",
        )

    handler.__name__ = f"payroll_employee_management_{master_route.replace('-', '_')}_status"
    return handler


def _employee_management_master_delete_handler(master_route: str):
    def handler(
        record_id: str,
        request: Request,
        payload: dict[str, Any] = Body(default_factory=dict),
        db: Session = Depends(get_db),
        user: LocalAuthUser = Depends(get_current_user),
    ) -> dict[str, Any]:
        parsed_record_id = _parse_positive_int(record_id)
        if not parsed_record_id:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid record id is required.")
        return delete_master_record(
            db,
            user,
            master_route=master_route,
            entity_id=_parse_positive_int(request.query_params.get("entity_id")) or _parse_positive_int(payload.get("entity_id")),
            record_id=parsed_record_id,
            definitions=EMPLOYEE_MANAGEMENT_MASTER_DEFINITIONS,
            route_group_label="Payroll employee management",
        )

    handler.__name__ = f"payroll_employee_management_{master_route.replace('-', '_')}_delete"
    return handler


def _leave_management_master_list_handler(master_route: str):
    def handler(
        request: Request,
        db: Session = Depends(get_db),
        user: LocalAuthUser = Depends(get_current_user),
    ) -> dict[str, Any]:
        return list_master_records(
            db,
            user,
            master_route=master_route,
            entity_id=_parse_positive_int(request.query_params.get("entity_id")),
            definitions=LEAVE_MANAGEMENT_MASTER_DEFINITIONS,
            route_group_label="Payroll leave management",
        )

    handler.__name__ = f"payroll_leave_management_{master_route.replace('-', '_')}_list"
    return handler


def _leave_management_master_get_handler(master_route: str):
    def handler(
        record_id: str,
        request: Request,
        db: Session = Depends(get_db),
        user: LocalAuthUser = Depends(get_current_user),
    ) -> dict[str, Any]:
        parsed_record_id = _parse_positive_int(record_id)
        if not parsed_record_id:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid record id is required.")
        return get_master_record(
            db,
            user,
            master_route=master_route,
            entity_id=_parse_positive_int(request.query_params.get("entity_id")),
            record_id=parsed_record_id,
            definitions=LEAVE_MANAGEMENT_MASTER_DEFINITIONS,
            route_group_label="Payroll leave management",
        )

    handler.__name__ = f"payroll_leave_management_{master_route.replace('-', '_')}_get"
    return handler


def _leave_management_master_post_handler(master_route: str):
    def handler(
        payload: dict[str, Any] = Body(default_factory=dict),
        db: Session = Depends(get_db),
        user: LocalAuthUser = Depends(get_current_user),
    ) -> dict[str, Any]:
        return save_master_record(
            db,
            user,
            master_route=master_route,
            payload=payload,
            definitions=LEAVE_MANAGEMENT_MASTER_DEFINITIONS,
            route_group_label="Payroll leave management",
        )

    handler.__name__ = f"payroll_leave_management_{master_route.replace('-', '_')}_post"
    return handler


def _leave_management_master_put_handler(master_route: str):
    def handler(
        record_id: str,
        payload: dict[str, Any] = Body(default_factory=dict),
        db: Session = Depends(get_db),
        user: LocalAuthUser = Depends(get_current_user),
    ) -> dict[str, Any]:
        parsed_record_id = _parse_positive_int(record_id)
        if not parsed_record_id:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid record id is required.")
        return save_master_record(
            db,
            user,
            master_route=master_route,
            payload=payload,
            record_id=parsed_record_id,
            definitions=LEAVE_MANAGEMENT_MASTER_DEFINITIONS,
            route_group_label="Payroll leave management",
        )

    handler.__name__ = f"payroll_leave_management_{master_route.replace('-', '_')}_put"
    return handler


def _leave_management_master_status_handler(master_route: str):
    def handler(
        record_id: str,
        request: Request,
        payload: dict[str, Any] = Body(default_factory=dict),
        db: Session = Depends(get_db),
        user: LocalAuthUser = Depends(get_current_user),
    ) -> dict[str, Any]:
        parsed_record_id = _parse_positive_int(record_id)
        if not parsed_record_id:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid record id is required.")
        return update_master_record_status(
            db,
            user,
            master_route=master_route,
            entity_id=_parse_positive_int(payload.get("entity_id")) or _parse_positive_int(request.query_params.get("entity_id")),
            record_id=parsed_record_id,
            is_active=payload.get("is_active"),
            definitions=LEAVE_MANAGEMENT_MASTER_DEFINITIONS,
            route_group_label="Payroll leave management",
        )

    handler.__name__ = f"payroll_leave_management_{master_route.replace('-', '_')}_status"
    return handler


def _leave_management_master_delete_handler(master_route: str):
    def handler(
        record_id: str,
        request: Request,
        payload: dict[str, Any] = Body(default_factory=dict),
        db: Session = Depends(get_db),
        user: LocalAuthUser = Depends(get_current_user),
    ) -> dict[str, Any]:
        parsed_record_id = _parse_positive_int(record_id)
        if not parsed_record_id:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid record id is required.")
        return delete_master_record(
            db,
            user,
            master_route=master_route,
            entity_id=_parse_positive_int(request.query_params.get("entity_id")) or _parse_positive_int(payload.get("entity_id")),
            record_id=parsed_record_id,
            definitions=LEAVE_MANAGEMENT_MASTER_DEFINITIONS,
            route_group_label="Payroll leave management",
        )

    handler.__name__ = f"payroll_leave_management_{master_route.replace('-', '_')}_delete"
    return handler


def _attendance_management_master_list_handler(master_route: str):
    def handler(
        request: Request,
        db: Session = Depends(get_db),
        user: LocalAuthUser = Depends(get_current_user),
    ) -> dict[str, Any]:
        return list_master_records(
            db,
            user,
            master_route=master_route,
            entity_id=_parse_positive_int(request.query_params.get("entity_id")),
            definitions=ATTENDANCE_MANAGEMENT_MASTER_DEFINITIONS,
            route_group_label="Payroll attendance management",
        )

    handler.__name__ = f"payroll_attendance_management_{master_route.replace('-', '_')}_list"
    return handler


def _attendance_management_master_get_handler(master_route: str):
    def handler(
        record_id: str,
        request: Request,
        db: Session = Depends(get_db),
        user: LocalAuthUser = Depends(get_current_user),
    ) -> dict[str, Any]:
        parsed_record_id = _parse_positive_int(record_id)
        if not parsed_record_id:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid record id is required.")
        return get_master_record(
            db,
            user,
            master_route=master_route,
            entity_id=_parse_positive_int(request.query_params.get("entity_id")),
            record_id=parsed_record_id,
            definitions=ATTENDANCE_MANAGEMENT_MASTER_DEFINITIONS,
            route_group_label="Payroll attendance management",
        )

    handler.__name__ = f"payroll_attendance_management_{master_route.replace('-', '_')}_get"
    return handler


def _attendance_management_master_post_handler(master_route: str):
    def handler(
        payload: dict[str, Any] = Body(default_factory=dict),
        db: Session = Depends(get_db),
        user: LocalAuthUser = Depends(get_current_user),
    ) -> dict[str, Any]:
        return save_master_record(
            db,
            user,
            master_route=master_route,
            payload=payload,
            definitions=ATTENDANCE_MANAGEMENT_MASTER_DEFINITIONS,
            route_group_label="Payroll attendance management",
        )

    handler.__name__ = f"payroll_attendance_management_{master_route.replace('-', '_')}_post"
    return handler


def _attendance_management_master_put_handler(master_route: str):
    def handler(
        record_id: str,
        payload: dict[str, Any] = Body(default_factory=dict),
        db: Session = Depends(get_db),
        user: LocalAuthUser = Depends(get_current_user),
    ) -> dict[str, Any]:
        parsed_record_id = _parse_positive_int(record_id)
        if not parsed_record_id:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid record id is required.")
        return save_master_record(
            db,
            user,
            master_route=master_route,
            payload=payload,
            record_id=parsed_record_id,
            definitions=ATTENDANCE_MANAGEMENT_MASTER_DEFINITIONS,
            route_group_label="Payroll attendance management",
        )

    handler.__name__ = f"payroll_attendance_management_{master_route.replace('-', '_')}_put"
    return handler


def _attendance_management_master_status_handler(master_route: str):
    def handler(
        record_id: str,
        request: Request,
        payload: dict[str, Any] = Body(default_factory=dict),
        db: Session = Depends(get_db),
        user: LocalAuthUser = Depends(get_current_user),
    ) -> dict[str, Any]:
        parsed_record_id = _parse_positive_int(record_id)
        if not parsed_record_id:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid record id is required.")
        return update_master_record_status(
            db,
            user,
            master_route=master_route,
            entity_id=_parse_positive_int(payload.get("entity_id")) or _parse_positive_int(request.query_params.get("entity_id")),
            record_id=parsed_record_id,
            is_active=payload.get("is_active"),
            definitions=ATTENDANCE_MANAGEMENT_MASTER_DEFINITIONS,
            route_group_label="Payroll attendance management",
        )

    handler.__name__ = f"payroll_attendance_management_{master_route.replace('-', '_')}_status"
    return handler


def _attendance_management_master_delete_handler(master_route: str):
    def handler(
        record_id: str,
        request: Request,
        payload: dict[str, Any] = Body(default_factory=dict),
        db: Session = Depends(get_db),
        user: LocalAuthUser = Depends(get_current_user),
    ) -> dict[str, Any]:
        parsed_record_id = _parse_positive_int(record_id)
        if not parsed_record_id:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid record id is required.")
        return delete_master_record(
            db,
            user,
            master_route=master_route,
            entity_id=_parse_positive_int(request.query_params.get("entity_id")) or _parse_positive_int(payload.get("entity_id")),
            record_id=parsed_record_id,
            definitions=ATTENDANCE_MANAGEMENT_MASTER_DEFINITIONS,
            route_group_label="Payroll attendance management",
        )

    handler.__name__ = f"payroll_attendance_management_{master_route.replace('-', '_')}_delete"
    return handler


for _business_master_route in BUSINESS_SETTINGS_MASTER_ROUTES:
    _business_master_path = f"/business-settings/{_business_master_route}"
    router.add_api_route(_business_master_path, _business_master_list_handler(_business_master_route), methods=["GET"])
    router.add_api_route(_business_master_path, _business_master_post_handler(_business_master_route), methods=["POST"])
    router.add_api_route(f"{_business_master_path}/{{record_id}}", _business_master_get_handler(_business_master_route), methods=["GET"])
    router.add_api_route(f"{_business_master_path}/{{record_id}}", _business_master_put_handler(_business_master_route), methods=["PUT"])
    router.add_api_route(f"{_business_master_path}/{{record_id}}/status", _business_master_status_handler(_business_master_route), methods=["PATCH"])
    router.add_api_route(f"{_business_master_path}/{{record_id}}", _business_master_delete_handler(_business_master_route), methods=["DELETE"])


for _employee_management_master_route in EMPLOYEE_MANAGEMENT_MASTER_ROUTES:
    _employee_management_master_path = f"/employee-management/{_employee_management_master_route}"
    router.add_api_route(
        _employee_management_master_path,
        _employee_management_master_list_handler(_employee_management_master_route),
        methods=["GET"],
    )
    router.add_api_route(
        _employee_management_master_path,
        _employee_management_master_post_handler(_employee_management_master_route),
        methods=["POST"],
    )
    router.add_api_route(
        f"{_employee_management_master_path}/{{record_id}}",
        _employee_management_master_get_handler(_employee_management_master_route),
        methods=["GET"],
    )
    router.add_api_route(
        f"{_employee_management_master_path}/{{record_id}}",
        _employee_management_master_put_handler(_employee_management_master_route),
        methods=["PUT"],
    )
    router.add_api_route(
        f"{_employee_management_master_path}/{{record_id}}/status",
        _employee_management_master_status_handler(_employee_management_master_route),
        methods=["PATCH"],
    )
    router.add_api_route(
        f"{_employee_management_master_path}/{{record_id}}",
        _employee_management_master_delete_handler(_employee_management_master_route),
        methods=["DELETE"],
    )


for _leave_management_master_route in LEAVE_MANAGEMENT_MASTER_ROUTES:
    _leave_management_master_path = f"/leave-management/{_leave_management_master_route}"
    router.add_api_route(
        _leave_management_master_path,
        _leave_management_master_list_handler(_leave_management_master_route),
        methods=["GET"],
    )
    router.add_api_route(
        _leave_management_master_path,
        _leave_management_master_post_handler(_leave_management_master_route),
        methods=["POST"],
    )
    router.add_api_route(
        f"{_leave_management_master_path}/{{record_id}}",
        _leave_management_master_get_handler(_leave_management_master_route),
        methods=["GET"],
    )
    router.add_api_route(
        f"{_leave_management_master_path}/{{record_id}}",
        _leave_management_master_put_handler(_leave_management_master_route),
        methods=["PUT"],
    )
    router.add_api_route(
        f"{_leave_management_master_path}/{{record_id}}/status",
        _leave_management_master_status_handler(_leave_management_master_route),
        methods=["PATCH"],
    )
    router.add_api_route(
        f"{_leave_management_master_path}/{{record_id}}",
        _leave_management_master_delete_handler(_leave_management_master_route),
        methods=["DELETE"],
    )


for _attendance_management_master_route in ATTENDANCE_MANAGEMENT_MASTER_ROUTES:
    _attendance_management_master_path = f"/attendance-management/{_attendance_management_master_route}"
    router.add_api_route(
        _attendance_management_master_path,
        _attendance_management_master_list_handler(_attendance_management_master_route),
        methods=["GET"],
    )
    router.add_api_route(
        _attendance_management_master_path,
        _attendance_management_master_post_handler(_attendance_management_master_route),
        methods=["POST"],
    )
    router.add_api_route(
        f"{_attendance_management_master_path}/{{record_id}}",
        _attendance_management_master_get_handler(_attendance_management_master_route),
        methods=["GET"],
    )
    router.add_api_route(
        f"{_attendance_management_master_path}/{{record_id}}",
        _attendance_management_master_put_handler(_attendance_management_master_route),
        methods=["PUT"],
    )
    router.add_api_route(
        f"{_attendance_management_master_path}/{{record_id}}/status",
        _attendance_management_master_status_handler(_attendance_management_master_route),
        methods=["PATCH"],
    )
    router.add_api_route(
        f"{_attendance_management_master_path}/{{record_id}}",
        _attendance_management_master_delete_handler(_attendance_management_master_route),
        methods=["DELETE"],
    )


@router.post("/checkin/self")
def payroll_self_check_in(
    payload: dict[str, Any] = Body(default_factory=dict),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return save_self_check_in(db, user, payload=payload)


@router.post("/checkout/self")
def payroll_self_check_out(
    payload: dict[str, Any] = Body(default_factory=dict),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return save_self_check_out(db, user, payload=payload)


@router.get("/attendance/bulk-import")
def payroll_attendance_import_batches(
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return list_attendance_import_batches(
        db,
        user,
        entity_id=_parse_positive_int(request.query_params.get("entity_id")),
        month=request.query_params.get("month"),
        status_value=request.query_params.get("status"),
    )


@router.post("/attendance/bulk-import")
def payroll_attendance_import_batch_save(
    payload: dict[str, Any] = Body(default_factory=dict),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return save_attendance_import_batch(db, user, payload=payload)


@router.put("/attendance/bulk-import/{record_id}")
def payroll_attendance_import_batch_update(
    record_id: str,
    payload: dict[str, Any] = Body(default_factory=dict),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    parsed_record_id = _parse_positive_int(record_id)
    if not parsed_record_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid batch id is required.")
    return save_attendance_import_batch(db, user, payload=payload, record_id=parsed_record_id)


@router.patch("/attendance/bulk-import/{record_id}/status")
def payroll_attendance_import_batch_status(
    record_id: str,
    request: Request,
    payload: dict[str, Any] = Body(default_factory=dict),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    parsed_record_id = _parse_positive_int(record_id)
    if not parsed_record_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid batch id is required.")
    return update_attendance_import_batch_status(
        db,
        user,
        entity_id=_parse_positive_int(payload.get("entity_id")) or _parse_positive_int(request.query_params.get("entity_id")),
        record_id=parsed_record_id,
        status_value=payload.get("status"),
    )


@router.get("/attendance/daily")
def payroll_daily_attendance_records(
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return list_attendance_operation_records(
        db,
        user,
        operation_route="daily",
        entity_id=_parse_positive_int(request.query_params.get("entity_id")),
        month=request.query_params.get("month"),
        date_value=request.query_params.get("date"),
        status_value=request.query_params.get("status"),
    )


@router.post("/attendance/daily")
def payroll_daily_attendance_save(
    payload: dict[str, Any] = Body(default_factory=dict),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return save_attendance_record_operation(db, user, operation_route="daily", payload=payload)


@router.get("/attendance/checkins")
def payroll_checkin_records(
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return list_attendance_operation_records(
        db,
        user,
        operation_route="checkins",
        entity_id=_parse_positive_int(request.query_params.get("entity_id")),
        month=request.query_params.get("month"),
        date_value=request.query_params.get("date"),
        status_value=request.query_params.get("status"),
    )


@router.post("/attendance/checkins")
def payroll_checkin_save(
    payload: dict[str, Any] = Body(default_factory=dict),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return save_attendance_record_operation(db, user, operation_route="checkins", payload=payload)


@router.get("/attendance/reprocess")
def payroll_attendance_reprocess_records(
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return list_attendance_operation_records(
        db,
        user,
        operation_route="reprocess",
        entity_id=_parse_positive_int(request.query_params.get("entity_id")),
        month=request.query_params.get("month"),
        date_value=request.query_params.get("date"),
        status_value=request.query_params.get("status"),
    )


@router.post("/attendance/reprocess")
def payroll_attendance_reprocess_save(
    payload: dict[str, Any] = Body(default_factory=dict),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return save_attendance_approval_operation(db, user, operation_route="reprocess", payload=payload)


@router.get("/attendance/advanced-shifts")
def payroll_advanced_shift_records(
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return list_attendance_operation_records(
        db,
        user,
        operation_route="advanced-shifts",
        entity_id=_parse_positive_int(request.query_params.get("entity_id")),
        month=request.query_params.get("month"),
        date_value=request.query_params.get("date"),
        status_value=request.query_params.get("status"),
    )


@router.post("/attendance/advanced-shifts")
def payroll_advanced_shift_save(
    payload: dict[str, Any] = Body(default_factory=dict),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return save_attendance_approval_operation(db, user, operation_route="advanced-shifts", payload=payload)


@router.get("/attendance")
def payroll_attendance_records(
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return list_attendance_operation_records(
        db,
        user,
        operation_route="attendance",
        entity_id=_parse_positive_int(request.query_params.get("entity_id")),
        month=request.query_params.get("month"),
        date_value=request.query_params.get("date"),
        status_value=request.query_params.get("status"),
    )


@router.post("/attendance")
def payroll_attendance_save(
    payload: dict[str, Any] = Body(default_factory=dict),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return save_attendance_record_operation(db, user, operation_route="attendance", payload=payload)


@router.get("/attendance/daily/{record_id}")
def payroll_daily_attendance_record(
    record_id: str,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    parsed_record_id = _parse_positive_int(record_id)
    if not parsed_record_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid record id is required.")
    return get_attendance_operation_record(
        db,
        user,
        operation_route="daily",
        entity_id=_parse_positive_int(request.query_params.get("entity_id")),
        record_id=parsed_record_id,
    )


@router.put("/attendance/daily/{record_id}")
def payroll_daily_attendance_update(
    record_id: str,
    payload: dict[str, Any] = Body(default_factory=dict),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    parsed_record_id = _parse_positive_int(record_id)
    if not parsed_record_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid record id is required.")
    return save_attendance_record_operation(db, user, operation_route="daily", payload=payload, record_id=parsed_record_id)


@router.patch("/attendance/daily/{record_id}/status")
def payroll_daily_attendance_status(
    record_id: str,
    request: Request,
    payload: dict[str, Any] = Body(default_factory=dict),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    parsed_record_id = _parse_positive_int(record_id)
    if not parsed_record_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid record id is required.")
    return update_attendance_record_operation_status(
        db,
        user,
        operation_route="daily",
        entity_id=_parse_positive_int(payload.get("entity_id")) or _parse_positive_int(request.query_params.get("entity_id")),
        record_id=parsed_record_id,
        status_value=payload.get("status"),
        remarks=payload.get("remarks"),
    )


@router.delete("/attendance/daily/{record_id}")
def payroll_daily_attendance_delete(
    record_id: str,
    request: Request,
    payload: dict[str, Any] = Body(default_factory=dict),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    parsed_record_id = _parse_positive_int(record_id)
    if not parsed_record_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid record id is required.")
    return delete_attendance_record_operation(
        db,
        user,
        operation_route="daily",
        entity_id=_parse_positive_int(payload.get("entity_id")) or _parse_positive_int(request.query_params.get("entity_id")),
        record_id=parsed_record_id,
    )


@router.get("/attendance/checkins/{record_id}")
def payroll_checkin_record(
    record_id: str,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    parsed_record_id = _parse_positive_int(record_id)
    if not parsed_record_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid record id is required.")
    return get_attendance_operation_record(
        db,
        user,
        operation_route="checkins",
        entity_id=_parse_positive_int(request.query_params.get("entity_id")),
        record_id=parsed_record_id,
    )


@router.put("/attendance/checkins/{record_id}")
def payroll_checkin_update(
    record_id: str,
    payload: dict[str, Any] = Body(default_factory=dict),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    parsed_record_id = _parse_positive_int(record_id)
    if not parsed_record_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid record id is required.")
    return save_attendance_record_operation(db, user, operation_route="checkins", payload=payload, record_id=parsed_record_id)


@router.patch("/attendance/checkins/{record_id}/status")
def payroll_checkin_status(
    record_id: str,
    request: Request,
    payload: dict[str, Any] = Body(default_factory=dict),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    parsed_record_id = _parse_positive_int(record_id)
    if not parsed_record_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid record id is required.")
    return update_attendance_record_operation_status(
        db,
        user,
        operation_route="checkins",
        entity_id=_parse_positive_int(payload.get("entity_id")) or _parse_positive_int(request.query_params.get("entity_id")),
        record_id=parsed_record_id,
        status_value=payload.get("status"),
        remarks=payload.get("remarks"),
    )


@router.delete("/attendance/checkins/{record_id}")
def payroll_checkin_delete(
    record_id: str,
    request: Request,
    payload: dict[str, Any] = Body(default_factory=dict),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    parsed_record_id = _parse_positive_int(record_id)
    if not parsed_record_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid record id is required.")
    return delete_attendance_record_operation(
        db,
        user,
        operation_route="checkins",
        entity_id=_parse_positive_int(payload.get("entity_id")) or _parse_positive_int(request.query_params.get("entity_id")),
        record_id=parsed_record_id,
    )


@router.get("/attendance/reprocess/{record_id}")
def payroll_attendance_reprocess_record(
    record_id: str,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    parsed_record_id = _parse_positive_int(record_id)
    if not parsed_record_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid record id is required.")
    return get_attendance_operation_record(
        db,
        user,
        operation_route="reprocess",
        entity_id=_parse_positive_int(request.query_params.get("entity_id")),
        record_id=parsed_record_id,
    )


@router.put("/attendance/reprocess/{record_id}")
def payroll_attendance_reprocess_update(
    record_id: str,
    payload: dict[str, Any] = Body(default_factory=dict),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    parsed_record_id = _parse_positive_int(record_id)
    if not parsed_record_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid record id is required.")
    return save_attendance_approval_operation(
        db,
        user,
        operation_route="reprocess",
        payload=payload,
        record_id=parsed_record_id,
    )


@router.patch("/attendance/reprocess/{record_id}/status")
def payroll_attendance_reprocess_status(
    record_id: str,
    request: Request,
    payload: dict[str, Any] = Body(default_factory=dict),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    parsed_record_id = _parse_positive_int(record_id)
    if not parsed_record_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid record id is required.")
    return update_attendance_approval_operation_status(
        db,
        user,
        operation_route="reprocess",
        entity_id=_parse_positive_int(payload.get("entity_id")) or _parse_positive_int(request.query_params.get("entity_id")),
        record_id=parsed_record_id,
        status_value=payload.get("status"),
        remarks=payload.get("remarks"),
    )


@router.delete("/attendance/reprocess/{record_id}")
def payroll_attendance_reprocess_delete(
    record_id: str,
    request: Request,
    payload: dict[str, Any] = Body(default_factory=dict),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    parsed_record_id = _parse_positive_int(record_id)
    if not parsed_record_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid record id is required.")
    return delete_attendance_approval_operation(
        db,
        user,
        operation_route="reprocess",
        entity_id=_parse_positive_int(payload.get("entity_id")) or _parse_positive_int(request.query_params.get("entity_id")),
        record_id=parsed_record_id,
    )


@router.get("/attendance/advanced-shifts/{record_id}")
def payroll_advanced_shift_record(
    record_id: str,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    parsed_record_id = _parse_positive_int(record_id)
    if not parsed_record_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid record id is required.")
    return get_attendance_operation_record(
        db,
        user,
        operation_route="advanced-shifts",
        entity_id=_parse_positive_int(request.query_params.get("entity_id")),
        record_id=parsed_record_id,
    )


@router.put("/attendance/advanced-shifts/{record_id}")
def payroll_advanced_shift_update(
    record_id: str,
    payload: dict[str, Any] = Body(default_factory=dict),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    parsed_record_id = _parse_positive_int(record_id)
    if not parsed_record_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid record id is required.")
    return save_attendance_approval_operation(
        db,
        user,
        operation_route="advanced-shifts",
        payload=payload,
        record_id=parsed_record_id,
    )


@router.patch("/attendance/advanced-shifts/{record_id}/status")
def payroll_advanced_shift_status(
    record_id: str,
    request: Request,
    payload: dict[str, Any] = Body(default_factory=dict),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    parsed_record_id = _parse_positive_int(record_id)
    if not parsed_record_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid record id is required.")
    return update_attendance_approval_operation_status(
        db,
        user,
        operation_route="advanced-shifts",
        entity_id=_parse_positive_int(payload.get("entity_id")) or _parse_positive_int(request.query_params.get("entity_id")),
        record_id=parsed_record_id,
        status_value=payload.get("status"),
        remarks=payload.get("remarks"),
    )


@router.delete("/attendance/advanced-shifts/{record_id}")
def payroll_advanced_shift_delete(
    record_id: str,
    request: Request,
    payload: dict[str, Any] = Body(default_factory=dict),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    parsed_record_id = _parse_positive_int(record_id)
    if not parsed_record_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid record id is required.")
    return delete_attendance_approval_operation(
        db,
        user,
        operation_route="advanced-shifts",
        entity_id=_parse_positive_int(payload.get("entity_id")) or _parse_positive_int(request.query_params.get("entity_id")),
        record_id=parsed_record_id,
    )


@router.get("/attendance/{record_id}")
def payroll_attendance_record(
    record_id: str,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    parsed_record_id = _parse_positive_int(record_id)
    if not parsed_record_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid record id is required.")
    return get_attendance_operation_record(
        db,
        user,
        operation_route="attendance",
        entity_id=_parse_positive_int(request.query_params.get("entity_id")),
        record_id=parsed_record_id,
    )


@router.put("/attendance/{record_id}")
def payroll_attendance_update(
    record_id: str,
    payload: dict[str, Any] = Body(default_factory=dict),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    parsed_record_id = _parse_positive_int(record_id)
    if not parsed_record_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid record id is required.")
    return save_attendance_record_operation(db, user, operation_route="attendance", payload=payload, record_id=parsed_record_id)


@router.patch("/attendance/{record_id}/status")
def payroll_attendance_status(
    record_id: str,
    request: Request,
    payload: dict[str, Any] = Body(default_factory=dict),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    parsed_record_id = _parse_positive_int(record_id)
    if not parsed_record_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid record id is required.")
    return update_attendance_record_operation_status(
        db,
        user,
        operation_route="attendance",
        entity_id=_parse_positive_int(payload.get("entity_id")) or _parse_positive_int(request.query_params.get("entity_id")),
        record_id=parsed_record_id,
        status_value=payload.get("status"),
        remarks=payload.get("remarks"),
    )


@router.delete("/attendance/{record_id}")
def payroll_attendance_delete(
    record_id: str,
    request: Request,
    payload: dict[str, Any] = Body(default_factory=dict),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    parsed_record_id = _parse_positive_int(record_id)
    if not parsed_record_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid record id is required.")
    return delete_attendance_record_operation(
        db,
        user,
        operation_route="attendance",
        entity_id=_parse_positive_int(payload.get("entity_id")) or _parse_positive_int(request.query_params.get("entity_id")),
        record_id=parsed_record_id,
    )


@router.get("/payouts")
def payroll_payout_batches(
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return list_payout_batches(
        db,
        user,
        entity_id=_parse_positive_int(request.query_params.get("entity_id")),
        month=request.query_params.get("month"),
    )


@router.post("/payouts/create-from-salary-advice")
def payroll_payout_batch_create_from_salary_advice(
    payload: dict[str, Any] = Body(default_factory=dict),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return create_payout_from_salary_advice(
        db,
        user,
        entity_id=_parse_positive_int(payload.get("entity_id")),
        payroll_month=payload.get("payroll_month"),
    )


@router.post("/payouts/{batch_id}/approve")
def payroll_payout_batch_approve(
    batch_id: str,
    payload: dict[str, Any] = Body(default_factory=dict),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    parsed_batch_id = _parse_positive_int(batch_id)
    if not parsed_batch_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="entity_id and payout batch id are required.")
    return approve_payout_batch(
        db,
        user,
        entity_id=_parse_positive_int(payload.get("entity_id")),
        batch_id=parsed_batch_id,
    )


@router.post("/payouts/{batch_id}/hold")
def payroll_payout_batch_hold(
    batch_id: str,
    payload: dict[str, Any] = Body(default_factory=dict),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    parsed_batch_id = _parse_positive_int(batch_id)
    if not parsed_batch_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="entity_id and payout batch id are required.")
    return update_payout_hold_status(
        db,
        user,
        entity_id=_parse_positive_int(payload.get("entity_id")),
        batch_id=parsed_batch_id,
        line_id=_parse_positive_int(payload.get("line_id")),
        remarks=payload.get("payment_remarks") or payload.get("remarks"),
    )


@router.post("/payouts/{batch_id}/release-hold")
def payroll_payout_batch_release_hold(
    batch_id: str,
    payload: dict[str, Any] = Body(default_factory=dict),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    parsed_batch_id = _parse_positive_int(batch_id)
    if not parsed_batch_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="entity_id and payout batch id are required.")
    return update_payout_hold_status(
        db,
        user,
        entity_id=_parse_positive_int(payload.get("entity_id")),
        batch_id=parsed_batch_id,
        line_id=_parse_positive_int(payload.get("line_id")),
        release=True,
    )


@router.post("/payouts/{batch_id}/record-payment")
def payroll_payout_batch_record_payment(
    batch_id: str,
    payload: dict[str, Any] = Body(default_factory=dict),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    parsed_batch_id = _parse_positive_int(batch_id)
    if not parsed_batch_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="entity_id and payout batch id are required.")
    return record_payout_payment(
        db,
        user,
        entity_id=_parse_positive_int(payload.get("entity_id")),
        batch_id=parsed_batch_id,
        payment_mode=payload.get("payment_mode"),
        payment_date=payload.get("payment_date"),
        payment_reference=payload.get("payment_reference"),
        payment_remarks=payload.get("payment_remarks"),
        line_ids=payload.get("line_ids"),
    )


@router.get("/salary-advice")
def payroll_salary_advice_batches(
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return list_salary_advice_batches(
        db,
        user,
        entity_id=_parse_positive_int(request.query_params.get("entity_id")),
        month=request.query_params.get("month"),
    )


@router.get("/salary-advice/processing-settings")
def payroll_salary_advice_processing_settings(
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return get_payroll_processing_settings(
        db,
        user,
        entity_id=_parse_positive_int(request.query_params.get("entity_id")),
    )


@router.put("/salary-advice/processing-settings")
def payroll_salary_advice_processing_settings_save(
    payload: dict[str, Any] = Body(default_factory=dict),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return save_payroll_processing_settings(db, user, payload=payload)


@router.get("/salary-advice/monthly-processing")
def payroll_salary_advice_monthly_processing_rows(
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return list_monthly_processing_rows(
        db,
        user,
        entity_id=_parse_positive_int(request.query_params.get("entity_id")),
        payroll_month=request.query_params.get("month") or request.query_params.get("payroll_month"),
        department=request.query_params.get("department"),
        employee_category=request.query_params.get("employee_category"),
        payment_status=request.query_params.get("payment_status"),
    )


@router.get("/salary-advice/monthly-processing/export")
def payroll_salary_advice_monthly_processing_export(
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return export_monthly_processing_rows(
        db,
        user,
        entity_id=_parse_positive_int(request.query_params.get("entity_id")),
        payroll_month=request.query_params.get("month") or request.query_params.get("payroll_month"),
        department=request.query_params.get("department"),
        employee_category=request.query_params.get("employee_category"),
        payment_status=request.query_params.get("payment_status"),
    )


@router.get("/salary-advice/monthly-processing/{row_id}")
def payroll_salary_advice_monthly_processing_row(
    row_id: str,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    parsed_row_id = _parse_positive_int(row_id)
    if not parsed_row_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="entity_id and valid payroll row id are required.")
    return get_monthly_processing_row(
        db,
        user,
        entity_id=_parse_positive_int(request.query_params.get("entity_id")),
        row_id=parsed_row_id,
    )


@router.put("/salary-advice/monthly-processing/{row_id}")
def payroll_salary_advice_monthly_processing_row_update(
    row_id: str,
    payload: dict[str, Any] = Body(default_factory=dict),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    parsed_row_id = _parse_positive_int(row_id)
    if not parsed_row_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="entity_id and valid payroll row id are required.")
    return update_monthly_processing_row(
        db,
        user,
        entity_id=_parse_positive_int(payload.get("entity_id")),
        row_id=parsed_row_id,
        payload=payload,
    )


@router.patch("/salary-advice/monthly-processing/{row_id}/payment-status")
def payroll_salary_advice_monthly_processing_payment_status(
    row_id: str,
    payload: dict[str, Any] = Body(default_factory=dict),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    parsed_row_id = _parse_positive_int(row_id)
    if not parsed_row_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="entity_id and valid payroll row id are required.")
    return update_monthly_processing_payment_status(
        db,
        user,
        entity_id=_parse_positive_int(payload.get("entity_id")),
        row_id=parsed_row_id,
        payment_status=payload.get("payment_status"),
        remarks=payload.get("remarks"),
    )


@router.delete("/salary-advice/monthly-processing/{row_id}")
def payroll_salary_advice_monthly_processing_row_delete(
    row_id: str,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    parsed_row_id = _parse_positive_int(row_id)
    if not parsed_row_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="entity_id and valid payroll row id are required.")
    return delete_monthly_processing_row(
        db,
        user,
        entity_id=_parse_positive_int(request.query_params.get("entity_id")),
        row_id=parsed_row_id,
    )


@router.post("/salary-advice/generate-payroll")
def payroll_salary_advice_generate_payroll(
    payload: dict[str, Any] = Body(default_factory=dict),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return generate_monthly_payroll(db, user, payload=payload, regenerate=False)


@router.post("/salary-advice/regenerate-payroll")
def payroll_salary_advice_regenerate_payroll(
    payload: dict[str, Any] = Body(default_factory=dict),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return generate_monthly_payroll(db, user, payload=payload, regenerate=True)


@router.post("/salary-advice/generate-draft")
def payroll_salary_advice_generate_draft(
    payload: dict[str, Any] = Body(default_factory=dict),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return generate_draft_salary_advice(db, user, payload=payload)


@router.post("/salary-advice/{batch_id}/save-draft")
def payroll_salary_advice_save_draft(
    batch_id: str,
    payload: dict[str, Any] = Body(default_factory=dict),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    parsed_batch_id = _parse_positive_int(batch_id)
    if not parsed_batch_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid salary advice batch id is required.")
    return save_draft_salary_advice(
        db,
        user,
        entity_id=_parse_positive_int(payload.get("entity_id")),
        batch_id=parsed_batch_id,
        lines=payload.get("lines"),
    )


@router.post("/salary-advice/{batch_id}/lock-draft")
def payroll_salary_advice_lock_draft(
    batch_id: str,
    payload: dict[str, Any] = Body(default_factory=dict),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    parsed_batch_id = _parse_positive_int(batch_id)
    if not parsed_batch_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid salary advice batch id is required.")
    return lock_draft_salary_advice(
        db,
        user,
        entity_id=_parse_positive_int(payload.get("entity_id")),
        batch_id=parsed_batch_id,
    )


for _approval_operation_route in NATIVE_APPROVAL_ROUTES:
    _approval_operation_path = f"/approvals/{_approval_operation_route}"
    router.add_api_route(
        _approval_operation_path,
        _approval_operation_list_handler(_approval_operation_route),
        methods=["GET"],
    )
    router.add_api_route(
        _approval_operation_path,
        _approval_operation_post_handler(_approval_operation_route),
        methods=["POST"],
    )
    router.add_api_route(
        f"{_approval_operation_path}/{{record_id}}",
        _approval_operation_get_handler(_approval_operation_route),
        methods=["GET"],
    )
    router.add_api_route(
        f"{_approval_operation_path}/{{record_id}}",
        _approval_operation_put_handler(_approval_operation_route),
        methods=["PUT"],
    )
    router.add_api_route(
        f"{_approval_operation_path}/{{record_id}}/status",
        _approval_operation_status_handler(_approval_operation_route),
        methods=["PATCH"],
    )
    router.add_api_route(
        f"{_approval_operation_path}/{{record_id}}",
        _approval_operation_delete_handler(_approval_operation_route),
        methods=["DELETE"],
    )


for _payout_operation_route in NATIVE_PAYOUT_OPERATION_ROUTES:
    _payout_operation_path = f"/{_payout_operation_route}"
    router.add_api_route(
        _payout_operation_path,
        _payout_operation_list_handler(_payout_operation_route),
        methods=["GET"],
    )
    router.add_api_route(
        _payout_operation_path,
        _payout_operation_post_handler(_payout_operation_route),
        methods=["POST"],
    )
    router.add_api_route(
        f"{_payout_operation_path}/{{record_id}}",
        _payout_operation_get_handler(_payout_operation_route),
        methods=["GET"],
    )
    router.add_api_route(
        f"{_payout_operation_path}/{{record_id}}",
        _payout_operation_put_handler(_payout_operation_route),
        methods=["PUT"],
    )
    router.add_api_route(
        f"{_payout_operation_path}/{{record_id}}/status",
        _payout_operation_status_handler(_payout_operation_route),
        methods=["PATCH"],
    )
    router.add_api_route(
        f"{_payout_operation_path}/{{record_id}}",
        _payout_operation_delete_handler(_payout_operation_route),
        methods=["DELETE"],
    )


@router.api_route(
    "",
    methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
)
async def proxy_payroll_root(
    request: Request,
    user: LocalAuthUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Response:
    return await _forward_request(request, "", user=user, _db=db)


@router.api_route(
    "/{target_path:path}",
    methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
)
async def proxy_payroll(
    target_path: str,
    request: Request,
    user: LocalAuthUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Response:
    return await _forward_request(request, target_path, user=user, _db=db)

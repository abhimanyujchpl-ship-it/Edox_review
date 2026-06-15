from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import date, datetime, timezone
import json

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.license_access import resolve_user_workspace
from app.core.security import LocalAuthUser, get_current_user
from app.models.company import Company
from app.models.sync import SyncRun
from app.models.tenancy import EntityBook
from app.schemas.sync import SyncRunOut, SyncTrigger
from app.modules.connectors.services.zoho_books_connector import (
    ZOHO_BOOKS_MASTER_ENDPOINTS,
    ZOHO_BOOKS_TRANSACTION_ENDPOINTS,
    ZohoBooksApiError,
    ZohoBooksConnector,
    ZohoBooksConfigError,
)
from app.modules.connectors.services.zoho_books_sync import execute_zoho_books_sync

router = APIRouter(prefix="/api/sync/zoho-books", tags=["Sync"])


def _normalize_master_resources(value: str | list[str] | None, *, default_all: bool = True) -> list[str]:
    if value is None:
        return list(ZOHO_BOOKS_MASTER_ENDPOINTS.keys()) if default_all else []
    raw_values: list[str] = []
    if isinstance(value, str):
        raw_values = value.split(",")
    else:
        for item in value:
            raw_values.extend(str(item or "").split(","))

    selected: list[str] = []
    invalid: list[str] = []
    for item in raw_values:
        key = str(item or "").strip()
        if not key:
            continue
        if key not in ZOHO_BOOKS_MASTER_ENDPOINTS:
            invalid.append(key)
            continue
        if key not in selected:
            selected.append(key)
    if invalid:
        raise HTTPException(
            status_code=400,
            detail=f"Invalid Zoho master resource(s): {', '.join(invalid)}",
        )
    return selected


def _parse_iso(value: str | None) -> date | None:
    if not value:
        return None
    try:
        return date.fromisoformat(value[:10])
    except Exception:
        return None


def _assert_company_scope(db: Session, request: Request, current_user: LocalAuthUser, company_id: int) -> Company:
    workspace = resolve_user_workspace(db=db, user_id=current_user.id, request=request)
    company = (
        db.query(Company)
        .filter(Company.id == company_id)
        .filter(Company.workspace_id == workspace.id)
        .first()
    )
    if not company:
        raise HTTPException(status_code=404, detail="Company not found in selected license")
    return company


def _book_for_company(db: Session, company_id: int, entity_book_id: int | None) -> EntityBook | None:
    if not entity_book_id:
        return None
    book = (
        db.query(EntityBook)
        .filter(EntityBook.id == int(entity_book_id), EntityBook.entity_id == int(company_id))
        .first()
    )
    if not book:
        raise HTTPException(status_code=404, detail="Book not found for selected entity")
    return book


def _zoho_connector_for_book(book: EntityBook | None) -> ZohoBooksConnector:
    return ZohoBooksConnector.from_book(book) if book is not None else ZohoBooksConnector.from_settings()


@router.get("/test-connection")
def test_zoho_books_connection(
    request: Request,
    company_id: int | None = None,
    entity_book_id: int | None = None,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    connector = None
    try:
        book = None
        if company_id is not None:
            _assert_company_scope(db, request, current_user, company_id)
            book = _book_for_company(db, company_id, entity_book_id)
        connector = _zoho_connector_for_book(book)
        return connector.test_connection()
    except ZohoBooksConfigError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    finally:
        if connector is not None:
            connector.close()


@router.get("/resource-counts")
def zoho_books_resource_counts(
    request: Request,
    date_from: str | None = None,
    date_to: str | None = None,
    master_resources: str | None = None,
    company_id: int | None = None,
    entity_book_id: int | None = None,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    connector = None
    try:
        book = None
        if company_id is not None:
            _assert_company_scope(db, request, current_user, company_id)
            book = _book_for_company(db, company_id, entity_book_id)
        connector = _zoho_connector_for_book(book)
    except ZohoBooksConfigError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    try:
        master_keys = _normalize_master_resources(master_resources, default_all=True)
        masters: dict[str, int | str | None] = {key: None for key in master_keys}
        transactions: dict[str, int | str | None] = {key: None for key in ZOHO_BOOKS_TRANSACTION_ENDPOINTS}
        errors: dict[str, str] = {}
        jobs = []

        for key in master_keys:
            jobs.append(("masters", key, ZOHO_BOOKS_MASTER_ENDPOINTS[key], {}))

        for key, endpoint in ZOHO_BOOKS_TRANSACTION_ENDPOINTS.items():
            params = {}
            if date_from:
                params[endpoint.date_start_param] = date_from
            if date_to:
                params[endpoint.date_end_param] = date_to
            jobs.append(("transactions", key, endpoint, params))

        max_workers = min(2, max(1, len(jobs)))
        with ThreadPoolExecutor(max_workers=max_workers) as executor:
            future_map = {
                executor.submit(connector.count_endpoint, endpoint, params=params, max_pages=None): (bucket, key)
                for bucket, key, endpoint, params in jobs
            }
            for future in as_completed(future_map):
                bucket, key = future_map[future]
                try:
                    count = future.result()
                except ZohoBooksApiError as exc:
                    count = None
                    errors[key] = str(exc)
                except Exception as exc:
                    count = None
                    errors[key] = str(exc)

                if bucket == "masters":
                    masters[key] = count
                else:
                    transactions[key] = count

        return {
            "masters_first_page": masters,
            "transactions_first_page": transactions,
            "masters_total": masters,
            "transactions_total": transactions,
            "errors": errors,
            "date_from": date_from,
            "date_to": date_to,
            "master_resources": master_keys,
            "counts_exact": True,
        }
    finally:
        connector.close()


@router.post("/trigger", response_model=SyncRunOut)
def trigger_zoho_books_sync(
    req: SyncTrigger,
    background_tasks: BackgroundTasks,
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    company = _assert_company_scope(db, request, current_user, req.company_id)

    module = (req.module or "all").strip().lower()
    if module not in {"all", "masters", "vouchers"}:
        raise HTTPException(status_code=400, detail="Zoho Books module must be all, masters, or vouchers")

    selected_master_resources = _normalize_master_resources(
        req.zoho_master_resources,
        default_all=True,
    )
    if module in {"all", "masters"} and not selected_master_resources:
        raise HTTPException(status_code=400, detail="Select at least one Zoho master resource")

    from_dt = _parse_iso(req.date_from)
    to_dt = _parse_iso(req.date_to)
    if req.date_from and not from_dt:
        raise HTTPException(status_code=400, detail="date_from must be YYYY-MM-DD")
    if req.date_to and not to_dt:
        raise HTTPException(status_code=400, detail="date_to must be YYYY-MM-DD")
    if from_dt and to_dt and to_dt < from_dt:
        raise HTTPException(status_code=400, detail="date_to cannot be before date_from")

    # Validate credentials before queuing a run.
    try:
        selected_book = _book_for_company(db, company.id, req.entity_book_id)
        if selected_book is not None:
            ZohoBooksConnector.from_book(selected_book)
        else:
            ZohoBooksConnector.from_settings()
    except ZohoBooksConfigError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    run = SyncRun(
        company_id=company.id,
        entity_book_id=req.entity_book_id,
        sync_type=req.sync_type or "manual",
        module=module,
        status="queued",
        triggered_by="zoho_books_api",
        date_from=from_dt.isoformat() if from_dt else req.date_from,
        date_to=to_dt.isoformat() if to_dt else req.date_to,
        strategy="zoho_books_api",
        load_mode="full",
        offline_source_id=None,
        stage="queued",
        stage_status="queued",
        progress_note="Zoho Books sync queued",
        last_activity_at=datetime.now(timezone.utc),
        checkpoint_token=json.dumps(
            {"source": "zoho_books", "master_resources": selected_master_resources},
            ensure_ascii=True,
        ),
    )
    db.add(run)
    db.commit()
    db.refresh(run)

    background_tasks.add_task(execute_zoho_books_sync, run.id)
    return SyncRunOut.model_validate(run)

"""
Zoho Books sync service.

This is intentionally separate from the Tally sync engine because Zoho is a
cloud API, not a local collector/offline XML source. Persistence reuses the
same master and voucher tables.
"""
from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import date, datetime, timezone
from typing import Any
import json
import logging
import traceback

from sqlalchemy.orm import Session

from app.core.database import SessionLocal
from app.models.company import Company
from app.models.tenancy import EntityBook
from app.models.masters import (
    CostCategoryMaster,
    CostCentreMaster,
    GodownMaster,
    GroupMaster,
    LedgerMaster,
    StockItemMaster,
    UnitMaster,
    VoucherTypeMaster,
)
from app.models.raw_xml import RawXmlStore
from app.models.sync import SyncRun
from app.models import user as _user_models  # noqa: F401  # ensure global_users metadata is registered
from app.models.voucher import VoucherHeader
from app.modules.connectors.services import zoho_books_parser
from app.modules.connectors.services.sync_engine import (
    _backfill_ledger_primary_groups,
    _is_cost_centre_txn_enabled,
    _normalize_date_range,
    _upsert_master_items,
    _upsert_vouchers_from_parsed,
)
from app.modules.connectors.services.zoho_books_connector import (
    ZOHO_BOOKS_MASTER_ENDPOINTS,
    ZOHO_BOOKS_TRANSACTION_ENDPOINTS,
    ZohoBooksEndpoint,
    ZohoBooksConnector,
)

logger = logging.getLogger(__name__)

ZOHO_DETAIL_FETCH_WORKERS = 2


class ZohoBooksSyncCancelled(RuntimeError):
    """Raised when a running Zoho sync has been cancelled by the user."""


def _current_fy_start() -> str:
    today = date.today()
    year = today.year if today.month >= 4 else today.year - 1
    return date(year, 4, 1).isoformat()


def _set_stage(db: Session, run: SyncRun, stage: str, stage_status: str, note: str | None = None) -> None:
    run.stage = stage
    run.stage_status = stage_status
    run.last_activity_at = datetime.now(timezone.utc)
    if note is not None:
        run.progress_note = note
    db.commit()


def _save_raw_json(
    db: Session,
    *,
    company_id: int,
    sync_run_id: int,
    request_type: str,
    request_payload: dict[str, Any] | None,
    response_payload: Any,
    status: str = "stored",
    error: str | None = None,
) -> int:
    raw = RawXmlStore(
        sync_run_id=sync_run_id,
        company_id=company_id,
        request_type=request_type,
        request_xml=json.dumps(request_payload or {}, ensure_ascii=True, default=str)[:500],
        response_xml=json.dumps(response_payload, ensure_ascii=True, default=str),
        status=status,
        error_message=error,
    )
    db.add(raw)
    db.flush()
    return int(raw.id)


def _checkpoint_dict(run: SyncRun) -> dict[str, Any]:
    try:
        value = json.loads(run.checkpoint_token or "{}")
        return value if isinstance(value, dict) else {}
    except Exception:
        return {}


def _selected_master_resources(run: SyncRun) -> list[str] | None:
    raw = _checkpoint_dict(run).get("master_resources")
    if not isinstance(raw, list):
        return None
    selected: list[str] = []
    for value in raw:
        key = str(value or "").strip()
        if key in ZOHO_BOOKS_MASTER_ENDPOINTS and key not in selected:
            selected.append(key)
    return selected or None


def _upsert_zoho_masters(
    db: Session,
    company: Company,
    run: SyncRun,
    raw: dict[str, list[dict[str, Any]]],
    *,
    master_resources: list[str] | None = None,
) -> int:
    now = datetime.now(timezone.utc)
    parsed = zoho_books_parser.parse_masters(raw)
    processed = 0

    _save_raw_json(
        db,
        company_id=company.id,
        sync_run_id=run.id,
        request_type="zoho_books_masters",
        request_payload={"source": "zoho_books", "master_resources": master_resources or "all"},
        response_payload=raw,
    )

    processed += _upsert_master_items(db, LedgerMaster, company.id, parsed["ledgers"], "name", now)
    processed += _upsert_master_items(db, StockItemMaster, company.id, parsed["stock_items"], "name", now)
    processed += _upsert_master_items(db, VoucherTypeMaster, company.id, parsed["voucher_types"], "name", now)
    processed += _upsert_master_items(db, CostCentreMaster, company.id, parsed["cost_centres"], "name", now)
    processed += _upsert_master_items(db, CostCategoryMaster, company.id, parsed["cost_categories"], "name", now)
    processed += _upsert_master_items(db, UnitMaster, company.id, parsed["units"], "symbol", now)

    # Zoho Books does not expose a Tally-like group tree. Seed only a small
    # source group so existing screens that expect group rows have a marker.
    group_items = [
        {
            "name": "Zoho Books",
            "parent": None,
            "primary_group": "Primary",
            "is_revenue": False,
            "extra": {"source": "zoho_books"},
        }
    ]
    processed += _upsert_master_items(db, GroupMaster, company.id, group_items, "name", now)
    _backfill_ledger_primary_groups(db, company.id, now)

    # Zoho Books-only flow does not have Tally godowns. Keep godown table intact;
    # warehouses are part of Zoho Inventory, not Books.
    _ = GodownMaster
    db.commit()
    return processed


def _count_vouchers_for_run(db: Session, run: SyncRun) -> int:
    q = db.query(VoucherHeader).filter(
        VoucherHeader.company_id == run.company_id,
        VoucherHeader.sync_run_id == run.id,
        VoucherHeader.is_cancelled == False,  # noqa: E712
        VoucherHeader.is_optional == False,  # noqa: E712
    )
    try:
        d_from, d_to = _normalize_date_range(run.date_from, run.date_to)
        q = q.filter(VoucherHeader.voucher_date >= d_from, VoucherHeader.voucher_date <= d_to)
    except Exception:
        pass
    return int(q.count())


def _raise_if_cancelled(db: Session, run: SyncRun) -> None:
    db.refresh(run)
    if run.status == "cancelled":
        raise ZohoBooksSyncCancelled("Zoho Books sync cancelled")


def _set_voucher_checkpoint(
    db: Session,
    run: SyncRun,
    *,
    endpoint_key: str,
    page: int,
    phase: str,
    from_date: str,
    to_date: str,
    fetched: int = 0,
    processed: int | None = None,
    skipped: int = 0,
) -> None:
    checkpoint = {
        "source": "zoho_books",
        "phase": phase,
        "endpoint": endpoint_key,
        "page": page,
        "fetched": fetched,
        "processed": run.records_processed if processed is None else processed,
        "failed": run.records_failed or 0,
        "skipped_unchanged": skipped,
        "date_from": from_date,
        "date_to": to_date,
    }
    run.checkpoint_token = json.dumps(checkpoint, ensure_ascii=True)
    run.last_activity_at = datetime.now(timezone.utc)
    db.commit()


def _zoho_modified_time(row: dict[str, Any]) -> str:
    return str(row.get("last_modified_time") or row.get("updated_time") or "").strip()


def _unchanged_zoho_voucher_ids(
    db: Session,
    company: Company,
    run: SyncRun,
    endpoint: ZohoBooksEndpoint,
    rows: list[dict[str, Any]],
) -> set[str]:
    candidates: dict[str, str] = {}
    for row in rows:
        item_id = str(row.get(endpoint.id_field) or "").strip()
        modified_time = _zoho_modified_time(row)
        if item_id and modified_time:
            candidates[item_id] = modified_time
    if not candidates:
        return set()

    guids = [f"zoho_books:{endpoint.key}:{item_id}" for item_id in candidates]
    query = db.query(VoucherHeader.tally_guid, VoucherHeader.extra).filter(
        VoucherHeader.company_id == company.id,
        VoucherHeader.tally_guid.in_(guids),
    )
    if run.entity_book_id:
        query = query.filter(VoucherHeader.entity_book_id == run.entity_book_id)
    else:
        query = query.filter(VoucherHeader.entity_book_id.is_(None))

    unchanged: set[str] = set()
    prefix = f"zoho_books:{endpoint.key}:"
    for tally_guid, extra in query.all():
        if not tally_guid or not str(tally_guid).startswith(prefix):
            continue
        item_id = str(tally_guid)[len(prefix):]
        existing_extra = extra if isinstance(extra, dict) else {}
        if str(existing_extra.get("zoho_modified_time") or "").strip() == candidates.get(item_id):
            unchanged.add(item_id)
    return unchanged


def _fetch_transaction_page_with_details(
    db: Session,
    run: SyncRun,
    company: Company,
    connector: ZohoBooksConnector,
    endpoint: ZohoBooksEndpoint,
    *,
    params: dict[str, Any],
    page: int,
    from_date: str,
    to_date: str,
) -> tuple[list[dict[str, Any]], dict[str, Any], int]:
    rows, page_context = connector.list_endpoint_page(endpoint, params=params, page=page)
    if not endpoint.detail_key:
        return rows, page_context, 0

    total_rows = len(rows)
    if total_rows == 0:
        return rows, page_context, 0

    unchanged_ids = _unchanged_zoho_voucher_ids(db, company, run, endpoint, rows)
    fetch_rows: list[dict[str, Any]] = []
    for row in rows:
        item_id = str(row.get(endpoint.id_field) or "").strip()
        if item_id and item_id in unchanged_ids:
            continue
        fetch_rows.append(row)
    skipped = total_rows - len(fetch_rows)
    if not fetch_rows:
        run.progress_note = f"Zoho Books {endpoint.label} page {page} - skipped {skipped} unchanged"
        _set_voucher_checkpoint(
            db,
            run,
            endpoint_key=endpoint.key,
            page=page,
            phase="skipped_unchanged",
            from_date=from_date,
            to_date=to_date,
            fetched=0,
            skipped=skipped,
        )
        return [], page_context, skipped

    total_fetch_rows = len(fetch_rows)

    def fetch_one(index: int, row: dict[str, Any]) -> tuple[int, dict[str, Any]]:
        item_id = str(row.get(endpoint.id_field) or "").strip()
        if not item_id:
            return index, row
        try:
            detail = connector.get_detail(endpoint, item_id)
            return index, {**row, **detail}
        except Exception as exc:
            logger.warning("Zoho detail fetch skipped endpoint=%s id=%s error=%s", endpoint.key, item_id, exc)
            return index, row

    detailed: list[dict[str, Any] | None] = [None] * total_fetch_rows
    completed = 0
    run.progress_note = (
        f"Zoho Books {endpoint.label} page {page} - fetching details "
        f"(0/{total_fetch_rows}, skipped {skipped})"
    )
    _set_voucher_checkpoint(
        db,
        run,
        endpoint_key=endpoint.key,
        page=page,
        phase="fetching_details",
        from_date=from_date,
        to_date=to_date,
        fetched=0,
        skipped=skipped,
    )

    with ThreadPoolExecutor(max_workers=min(ZOHO_DETAIL_FETCH_WORKERS, total_fetch_rows)) as executor:
        futures = [executor.submit(fetch_one, index, row) for index, row in enumerate(fetch_rows)]
        for future in as_completed(futures):
            index, detail_row = future.result()
            detailed[index] = detail_row
            completed += 1
            if completed == total_fetch_rows or completed % 25 == 0:
                _raise_if_cancelled(db, run)
                run.progress_note = (
                    f"Zoho Books {endpoint.label} page {page} - fetching details "
                    f"({completed}/{total_fetch_rows}, skipped {skipped})"
                )
                _set_voucher_checkpoint(
                    db,
                    run,
                    endpoint_key=endpoint.key,
                    page=page,
                    phase="fetching_details",
                    from_date=from_date,
                    to_date=to_date,
                    fetched=completed,
                    skipped=skipped,
                )

    final_rows = [row for row in detailed if isinstance(row, dict)]
    run.progress_note = f"Zoho Books {endpoint.label} page {page} - details fetched ({len(final_rows)})"
    _set_voucher_checkpoint(
        db,
        run,
        endpoint_key=endpoint.key,
        page=page,
        phase="details_fetched",
        from_date=from_date,
        to_date=to_date,
        fetched=len(final_rows),
        skipped=skipped,
    )
    return final_rows, page_context, skipped


def _sync_zoho_vouchers(
    db: Session,
    company: Company,
    run: SyncRun,
    connector: ZohoBooksConnector,
    *,
    from_date: str,
    to_date: str,
) -> tuple[int, int, list[str]]:
    processed = 0
    failed = 0
    skipped_unchanged = 0
    errors: list[str] = []
    batch_size = 250
    cost_centres_enabled = _is_cost_centre_txn_enabled(company)
    include_stock = bool(getattr(company, "enable_stock", True))

    for key, endpoint in ZOHO_BOOKS_TRANSACTION_ENDPOINTS.items():
        page = 1
        while True:
            _raise_if_cancelled(db, run)
            params: dict[str, Any] = {}
            if from_date:
                params[endpoint.date_start_param] = from_date
            if to_date:
                params[endpoint.date_end_param] = to_date

            run.progress_note = f"Zoho Books {endpoint.label} page {page} - fetching"
            _set_voucher_checkpoint(
                db,
                run,
                endpoint_key=key,
                page=page,
                phase="fetching_page",
                from_date=from_date,
                to_date=to_date,
            )

            rows, page_context, skipped = _fetch_transaction_page_with_details(
                db,
                run,
                company,
                connector,
                endpoint,
                params=params,
                page=page,
                from_date=from_date,
                to_date=to_date,
            )
            skipped_unchanged += skipped
            run.total_records = (run.total_records or 0) + skipped
            run.windows_done = (run.windows_done or 0) + skipped
            if skipped:
                run.progress_note = (
                    f"Zoho Books {endpoint.label} page {page} - skipped {skipped:,} unchanged "
                    f"({skipped_unchanged:,} total skipped)"
                )
                _set_voucher_checkpoint(
                    db,
                    run,
                    endpoint_key=key,
                    page=page,
                    phase="skipped_unchanged",
                    from_date=from_date,
                    to_date=to_date,
                    skipped=skipped_unchanged,
                )
            if not rows:
                if not bool(page_context.get("has_more_page")):
                    break
                page += 1
                continue

            raw = {key: rows}
            raw_id = _save_raw_json(
                db,
                company_id=company.id,
                sync_run_id=run.id,
                request_type=f"zoho_books_transactions_{key}",
                request_payload={"date_from": from_date, "date_to": to_date, "endpoint": key, "page": page},
                response_payload=raw,
            )
            vouchers = zoho_books_parser.parse_transactions(raw, from_date=from_date, to_date=to_date)
            run.total_records = (run.total_records or 0) + len(vouchers)
            run.progress_note = f"Zoho Books {endpoint.label} page {page} - importing {len(vouchers):,}"
            _set_voucher_checkpoint(
                db,
                run,
                endpoint_key=key,
                page=page,
                phase="importing",
                from_date=from_date,
                to_date=to_date,
                fetched=len(rows),
            )

            for start in range(0, len(vouchers), batch_size):
                _raise_if_cancelled(db, run)
                batch = vouchers[start:start + batch_size]
                p, f, errs = _upsert_vouchers_from_parsed(
                    db,
                    batch,
                    company,
                    run,
                    raw_id,
                    enable_cost_centre_txn=cost_centres_enabled,
                    include_stock=include_stock,
                )
                processed += p
                failed += f
                errors.extend(errs)
                run.records_processed = (run.records_processed or 0) + p
                run.records_failed = (run.records_failed or 0) + f
                run.windows_done = min(run.total_records or 0, (run.windows_done or 0) + len(batch))
                run.progress_note = (
                    f"Zoho Books {endpoint.label} page {page} imported "
                    f"({run.records_processed:,} changed, {skipped_unchanged:,} unchanged skipped)"
                )
                _set_voucher_checkpoint(
                    db,
                    run,
                    endpoint_key=key,
                    page=page,
                    phase="imported_batch",
                    from_date=from_date,
                    to_date=to_date,
                    fetched=len(rows),
                    processed=run.records_processed,
                    skipped=skipped_unchanged,
                )

            if not bool(page_context.get("has_more_page")):
                break
            page += 1

    return processed, failed, errors


def execute_zoho_books_sync(sync_run_id: int) -> None:
    db = SessionLocal()
    connector: ZohoBooksConnector | None = None
    try:
        run = db.query(SyncRun).filter(SyncRun.id == sync_run_id).first()
        if not run or run.status == "cancelled":
            return

        company = db.query(Company).filter(Company.id == run.company_id).first()
        if not company:
            run.status = "failed"
            run.error_summary = "Company not found"
            run.finished_at = datetime.now(timezone.utc)
            db.commit()
            return

        run.status = "running"
        run.started_at = datetime.now(timezone.utc)
        run.finished_at = None
        run.records_processed = 0
        run.records_failed = 0
        run.strategy = "zoho_books_api"
        run.load_mode = "full"
        run.stage = "init"
        run.stage_status = "running"
        run.progress_note = "Zoho Books sync started"
        run.last_activity_at = datetime.now(timezone.utc)
        db.commit()

        module = (run.module or "all").strip().lower()
        if module not in {"all", "masters", "vouchers"}:
            raise ValueError("Zoho Books sync module must be all, masters, or vouchers")

        from_date = run.date_from or company.sync_from_date or _current_fy_start()
        to_date = run.date_to or datetime.now().date().isoformat()
        d_from, d_to = _normalize_date_range(from_date, to_date)
        from_date = d_from.isoformat()
        to_date = d_to.isoformat()
        run.date_from = from_date
        run.date_to = to_date
        db.commit()

        selected_book = None
        if run.entity_book_id:
            selected_book = (
                db.query(EntityBook)
                .filter(EntityBook.id == run.entity_book_id, EntityBook.entity_id == company.id)
                .first()
            )
            if not selected_book:
                raise ValueError("Selected book was not found for this Zoho Books sync")
        connector = ZohoBooksConnector.from_book(selected_book)
        connection = connector.test_connection()
        _save_raw_json(
            db,
            company_id=company.id,
            sync_run_id=run.id,
            request_type="zoho_books_connection",
            request_payload={"organization_id": connector.organization_id},
            response_payload=connection,
        )
        db.commit()

        errors: list[str] = []

        if module in {"all", "masters"}:
            master_resources = _selected_master_resources(run)
            resource_labels = (
                ", ".join(ZOHO_BOOKS_MASTER_ENDPOINTS[key].label for key in master_resources)
                if master_resources
                else "all"
            )
            _set_stage(db, run, "masters", "running", f"Zoho Books masters - fetching ({resource_labels})")
            raw_masters = connector.fetch_masters(include_details=False, endpoint_keys=master_resources)
            master_count = _upsert_zoho_masters(db, company, run, raw_masters, master_resources=master_resources)
            run.records_processed = (run.records_processed or 0) + master_count
            _set_stage(db, run, "masters", "success", f"Zoho Books masters imported ({master_count:,})")

        if module in {"all", "vouchers"}:
            _set_stage(db, run, "vouchers", "running", "Zoho Books vouchers - fetching")
            processed, failed, voucher_errors = _sync_zoho_vouchers(
                db,
                company,
                run,
                connector,
                from_date=from_date,
                to_date=to_date,
            )
            errors.extend(voucher_errors)
            if failed:
                _set_stage(db, run, "vouchers", "partial", f"Zoho Books vouchers imported with errors ({processed:,})")
            else:
                _set_stage(db, run, "vouchers", "success", f"Zoho Books vouchers imported ({processed:,})")

        db.refresh(run)
        if run.status != "cancelled":
            if module in {"all", "vouchers"}:
                run.records_processed = _count_vouchers_for_run(db, run) if module == "vouchers" else run.records_processed
            run.status = "success" if (run.records_failed or 0) == 0 and not errors else "partial"
            run.stage_status = "success" if run.status == "success" else "partial"
            run.error_summary = "; ".join(errors[:10]) if errors else None
            run.finished_at = datetime.now(timezone.utc)
            run.last_activity_at = datetime.now(timezone.utc)
            db.commit()

    except ZohoBooksSyncCancelled:
        logger.info("Zoho Books sync run %s cancelled", sync_run_id)
        try:
            db.rollback()
            run = db.query(SyncRun).filter(SyncRun.id == sync_run_id).first()
            if run:
                run.status = "cancelled"
                run.stage_status = "cancelled"
                run.progress_note = run.progress_note or "Zoho Books sync cancelled"
                run.finished_at = datetime.now(timezone.utc)
                run.last_activity_at = datetime.now(timezone.utc)
                db.commit()
        except Exception:
            db.rollback()
    except Exception as exc:
        logger.error("Zoho Books sync run %s failed: %s", sync_run_id, traceback.format_exc())
        try:
            db.rollback()
            run = db.query(SyncRun).filter(SyncRun.id == sync_run_id).first()
            if run:
                run.status = "failed"
                run.stage_status = "failed"
                run.error_summary = str(exc)[:1000] or "Zoho Books sync failed"
                run.finished_at = datetime.now(timezone.utc)
                run.last_activity_at = datetime.now(timezone.utc)
                db.commit()
        except Exception:
            db.rollback()
    finally:
        if connector is not None:
            connector.close()
        db.close()

"""
Sync Engine — Orchestrates the sync process: fetches from Tally,
parses XML, stores raw responses, and upserts into PostgreSQL.
"""
from datetime import datetime, timezone, date, timedelta
from decimal import Decimal
import hashlib
import json
import time
from sqlalchemy import func as sqlfunc, or_
from sqlalchemy.orm import Session
from sqlalchemy.exc import OperationalError
from app.core.database import SessionLocal
from app.models.sync import SyncOfflineSource, SyncRun
from app.models.raw_xml import RawXmlStore
from app.models.company import Company
from app.models.tenancy import BranchBookMapping, BranchGstinMapping, EntityBook, EntityBranch, EntityGstin
from app.models.masters import (
    LedgerMaster, StockItemMaster, GroupMaster,
    VoucherTypeMaster, GodownMaster, CostCentreMaster, CostCategoryMaster, UnitMaster
)
from app.models.voucher import (
    VoucherHeader,
    VoucherLedgerLine,
    VoucherInventoryLine,
    VoucherTaxLine,
    VoucherCostAllocation,
)
from app.modules.connectors.services.tally_connector import TallyConnector
from app.modules.connectors.services import xml_parser
from app.modules.connectors.services.stock_movement_cache import rebuild_daily_stock_movements_for_range
from app.services.kyc_party import seed_kyc_party
import logging
import traceback

logger = logging.getLogger(__name__)

_COST_CENTRE_TXN_ENTITY_NAMES = {"bcivpl - tg"}
_COST_CENTRE_EXTRACTION_VERSION = "v1.0"
_COST_CENTRE_TOLERANCE = Decimal("1.00")
_INTERRUPTED_ERROR_TOKENS = (
    "server restarted while sync was in progress",
    "stalled or interrupted while worker was inactive",
    "stalled after partial import while worker was inactive",
)
_REQUIRED_AGENT_MASTER_TYPES = {"ledgers", "groups", "voucher_types"}


def _is_cost_centre_txn_enabled(company: Company) -> bool:
    if bool(getattr(company, "enable_cost_centre_extraction", False)):
        return True
    names = [
        (company.display_name or "").strip().lower(),
        (company.tally_company_name or "").strip().lower(),
    ]
    return any(name in _COST_CENTRE_TXN_ENTITY_NAMES for name in names if name)


def _to_decimal(value) -> Decimal:
    try:
        if value is None:
            return Decimal("0")
        if isinstance(value, Decimal):
            return value
        return Decimal(str(value))
    except Exception:
        return Decimal("0")


def _normalize_group_key(value: str | None) -> str:
    return " ".join((value or "").strip().lower().split())


def _is_root_primary_group(value: str | None) -> bool:
    return _normalize_group_key(value) in {"primary", "primary group"}


def _party_type_from_group(value: str | None) -> str | None:
    group_key = _normalize_group_key(value)
    if group_key in {"sundry creditors", "creditors", "trade creditors", "supplier", "suppliers"}:
        return "vendor"
    if group_key in {"sundry debtors", "debtors", "trade debtors", "customer", "customers"}:
        return "customer"
    return None


def _voucher_category_for_company(company: Company, voucher_type: str | None) -> str | None:
    voucher_type_text = (voucher_type or "").strip()
    if not voucher_type_text:
        return None
    raw_map = company.voucher_type_category_map or {}
    if isinstance(raw_map, dict):
        for key in (voucher_type_text, voucher_type_text.lower(), _normalize_group_key(voucher_type_text)):
            value = raw_map.get(key)
            if isinstance(value, str) and value.strip():
                return value.strip().lower().replace("-", "_").replace(" ", "_")
    text = voucher_type_text.lower()
    if "sale" in text:
        return "sale"
    if "purchase" in text:
        return "purchase"
    return None


def _party_type_from_voucher(company: Company, voucher_type: str | None) -> str | None:
    category = _voucher_category_for_company(company, voucher_type)
    if category == "sale":
        return "customer"
    if category == "purchase":
        return "vendor"
    return None


def _resolve_primary_group_from_parent(
    parent_name: str | None,
    parent_by_key: dict[str, str],
    display_by_key: dict[str, str],
    explicit_primary_by_key: dict[str, str],
) -> str:
    current = (parent_name or "").strip()
    if not current:
        return ""

    seen: set[str] = set()
    fallback = current
    while current:
        key = _normalize_group_key(current)
        if not key or key in seen:
            break
        seen.add(key)
        fallback = display_by_key.get(key) or current

        explicit = (explicit_primary_by_key.get(key) or "").strip()
        if explicit and not _is_root_primary_group(explicit):
            return explicit

        next_parent = (parent_by_key.get(key) or "").strip()
        if not next_parent:
            return fallback

        next_key = _normalize_group_key(next_parent)
        if not next_key or next_key == key:
            return fallback
        if _is_root_primary_group(next_parent):
            return fallback

        current = display_by_key.get(next_key) or next_parent

    return fallback


def _backfill_ledger_primary_groups(db: Session, company_id: int, now: datetime) -> int:
    groups = db.query(GroupMaster).filter(GroupMaster.company_id == company_id).all()
    if not groups:
        return 0

    parent_by_key: dict[str, str] = {}
    display_by_key: dict[str, str] = {}
    explicit_primary_by_key: dict[str, str] = {}
    for grp in groups:
        name = (grp.name or "").strip()
        if not name:
            continue
        key = _normalize_group_key(name)
        if not key:
            continue
        display_by_key[key] = name
        if (grp.parent or "").strip():
            parent_by_key[key] = grp.parent.strip()
        if (grp.primary_group or "").strip():
            explicit_primary_by_key[key] = grp.primary_group.strip()

    if not display_by_key:
        return 0

    updated = 0
    ledgers = (
        db.query(LedgerMaster)
        .filter(LedgerMaster.company_id == company_id)
        .filter(or_(LedgerMaster.primary_group.is_(None), LedgerMaster.primary_group == ""))
        .filter(LedgerMaster.parent.isnot(None))
        .all()
    )
    updates: list[dict] = []
    for ledger in ledgers:
        resolved = _resolve_primary_group_from_parent(
            ledger.parent,
            parent_by_key,
            display_by_key,
            explicit_primary_by_key,
        )
        if not resolved:
            continue
        updates.append({
            "id": ledger.id,
            "primary_group": resolved[:255],
            "last_synced_at": now,
        })
        updated += 1
    if updates:
        db.bulk_update_mappings(LedgerMaster, updates)
    return updated


def _update_existing_master(existing, item: dict, now: datetime) -> None:
    for key, value in item.items():
        if value is not None:
            setattr(existing, key, value)
    existing.last_synced_at = now


def _upsert_master_items(
    db: Session,
    model,
    company_id: int,
    items: list[dict],
    lookup_field: str,
    now: datetime,
    *,
    update_existing=None,
) -> int:
    if not items:
        return 0

    existing_rows = db.query(model).filter(model.company_id == company_id).all()
    existing_by_key = {}
    for row in existing_rows:
        key = getattr(row, lookup_field, None)
        if key is not None and key not in existing_by_key:
            existing_by_key[key] = row

    for item in items:
        lookup_value = item[lookup_field]
        existing = existing_by_key.get(lookup_value)
        if existing:
            if update_existing:
                update_existing(existing, item, now)
            else:
                _update_existing_master(existing, item, now)
            continue

        created = model(company_id=company_id, last_synced_at=now, **item)
        db.add(created)
        existing_by_key[lookup_value] = created

    return len(items)


def _log_agent_master_timing(
    *,
    kind: str,
    company_id: int,
    run_id: int,
    xml_chars: int,
    processed: int,
    raw_seconds: float,
    parse_seconds: float,
    upsert_seconds: float,
    total_seconds: float,
    backfill_seconds: float = 0.0,
) -> None:
    logger.info(
        "Agent masters import timing kind=%s company_id=%s run_id=%s xml_chars=%s processed=%s "
        "raw_store=%.3fs parse=%.3fs upsert=%.3fs backfill=%.3fs total=%.3fs",
        kind,
        company_id,
        run_id,
        xml_chars,
        processed,
        raw_seconds,
        parse_seconds,
        upsert_seconds,
        backfill_seconds,
        total_seconds,
    )


def _looks_like_interrupted_error(message: str | None) -> bool:
    txt = (message or "").strip().lower()
    if not txt:
        return False
    return any(token in txt for token in _INTERRUPTED_ERROR_TOKENS)


def _summarize_sync_exception(exc: Exception) -> str:
    """Return a short user-facing error summary for sync failures."""
    text = str(exc or "").strip()
    lowered = text.lower()
    if isinstance(exc, OperationalError) and "deadlock detected" in lowered:
        return (
            "Database lock conflict detected during sync (deadlock). "
            "Please retry; if partial data exists, use Resume from checkpoint."
        )
    return text[:1000] if text else "Sync failed"


def _count_vouchers_for_run(db: Session, run: SyncRun) -> int:
    q = db.query(sqlfunc.count(VoucherHeader.id)).filter(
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
    return int(q.scalar() or 0)


def _build_cost_centre_source_hash(
    voucher_id: int,
    line_index: int,
    ledger_name: str,
    line_amount: Decimal,
    allocs: list[dict],
) -> str:
    payload = f"{voucher_id}|{line_index}|{ledger_name}|{line_amount}|"
    alloc_part = "|".join(
        f"{(a.get('cost_centre_name') or '').strip()}:{_to_decimal(a.get('amount'))}:{a.get('is_debit')}:{(a.get('category_name') or '').strip()}"
        for a in allocs
    )
    return hashlib.sha1(f"{payload}{alloc_part}".encode("utf-8", errors="ignore")).hexdigest()


def _classify_cost_centre_status(line_amount: Decimal, allocated_amount: Decimal, alloc_count: int) -> str:
    if alloc_count <= 0:
        return "not_maintained"
    if line_amount <= _COST_CENTRE_TOLERANCE:
        return "maintained" if allocated_amount <= _COST_CENTRE_TOLERANCE else "partial_allocation"
    gap = abs(line_amount - allocated_amount)
    if gap <= _COST_CENTRE_TOLERANCE:
        return "maintained"
    return "partial_allocation"


def _save_raw_xml(db: Session, company_id: int, sync_run_id: int, req_type: str, request_xml: str, response_xml: str, status: str = "stored", error: str = None) -> int:
    raw = RawXmlStore(
        sync_run_id=sync_run_id,
        company_id=company_id,
        request_type=req_type,
        request_xml=request_xml[:500] if request_xml else None,
        response_xml=response_xml,
        status=status,
        error_message=error,
    )
    db.add(raw)
    db.flush()
    return raw.id


def _parse_tally_date(date_str: str):
    """Parse Tally date format YYYYMMDD to Python date."""
    if not date_str or len(date_str) < 8:
        return None
    try:
        return date(int(date_str[:4]), int(date_str[4:6]), int(date_str[6:8]))
    except (ValueError, IndexError):
        return None


def _to_tally_date(iso_date: str) -> str:
    """Convert YYYY-MM-DD to YYYYMMDD for Tally XML requests."""
    if not iso_date:
        return ""
    parts = iso_date.split("-")
    if len(parts) == 3:
        return f"{parts[0]}{parts[1]}{parts[2]}"
    return iso_date


def execute_sync(sync_run_id: int):
    """Main sync execution — runs in background."""
    db = SessionLocal()
    try:
        run = db.query(SyncRun).filter(SyncRun.id == sync_run_id).first()
        if not run:
            return

        # Bail out if cancelled while still queued (user pressed cancel before execution began)
        if run.status == "cancelled":
            return

        resume_inplace = (run.triggered_by or "").strip().lower().startswith("resume-inplace:")
        base_processed = _count_vouchers_for_run(db, run) if resume_inplace else 0
        base_failed = int(run.records_failed or 0) if resume_inplace else 0

        run.status = "running"
        run.started_at = datetime.now(timezone.utc)
        run.last_activity_at = datetime.now(timezone.utc)
        if not run.strategy:
            run.strategy = "offline_only"
        if not run.load_mode:
            run.load_mode = "full"
        run.stage = "init"
        run.stage_status = "running"
        if not resume_inplace:
            run.records_processed = 0
            run.records_failed = 0
        db.commit()

        company = db.query(Company).filter(Company.id == run.company_id).first()
        if not company:
            run.status = "failed"
            run.error_summary = "Company not found"
            run.finished_at = datetime.now(timezone.utc)
            db.commit()
            return

        selected_book = None
        if getattr(run, "entity_book_id", None):
            selected_book = (
                db.query(EntityBook)
                .filter(EntityBook.id == run.entity_book_id, EntityBook.entity_id == company.id)
                .first()
            )

        tally_company_name = (
            (selected_book.tally_company_name if selected_book and selected_book.tally_company_name else None)
            or company.tally_company_name
        )
        tally_host = (
            (selected_book.tally_host if selected_book and selected_book.tally_host else None)
            or company.tally_host
        )
        tally_port = (
            (selected_book.tally_port if selected_book and selected_book.tally_port else None)
            or company.tally_port
        )

        connector = TallyConnector(tally_host, tally_port, timeout=300)
        total_processed = base_processed
        total_failed = base_failed
        errors = []

        module = run.module or "all"

        # Pre-flight: verify company is loaded in TallyPrime
        load_check = connector.check_company_loaded(tally_company_name)
        if not load_check["loaded"]:
            err_msg = load_check["error"] or "Company not loaded in Tally"
            # Load-check API is only advisory. On heavy books, Tally may timeout/reset
            # this probe while voucher exports still succeed. Continue regardless.
            logger.warning(
                "Company load check not confirmed for %s; proceeding with sync: %s",
                tally_company_name,
                err_msg,
            )
        logger.info(f"Company loaded OK — {load_check['ledger_count']} ledgers found")

        # --- Masters ---
        if module in ("all", "masters"):
            total_processed, total_failed, errors = _sync_masters(
                db, connector, company, tally_company_name, run, total_processed, total_failed, errors
            )

        # --- Vouchers ---
        if module in ("all", "vouchers"):
            total_processed, total_failed, errors = _sync_vouchers(
                db, connector, company, tally_company_name, run, total_processed, total_failed, errors
            )

        # Re-read status — user may have cancelled while sync was running
        db.refresh(run)
        if run.status != "cancelled":
            if (run.module or "all").strip().lower() == "vouchers":
                total_processed = _count_vouchers_for_run(db, run)
            run.records_processed = total_processed
            run.records_failed = total_failed
            run.error_summary = "; ".join(errors[:10]) if errors else None
            run.status = "success" if total_failed == 0 else "partial"
            run.finished_at = datetime.now(timezone.utc)
            db.commit()

    except Exception as e:
        logger.error(f"Sync run {sync_run_id} failed: {traceback.format_exc()}")
        try:
            try:
                db.rollback()
            except Exception:
                pass
            run = db.query(SyncRun).filter(SyncRun.id == sync_run_id).first()
            if run:
                run.status = "failed"
                run.stage_status = "failed"
                run.error_summary = _summarize_sync_exception(e)
                run.finished_at = datetime.now(timezone.utc)
                run.last_activity_at = datetime.now(timezone.utc)
                db.commit()
        except Exception:
            try:
                db.rollback()
            except Exception:
                pass
            pass
    finally:
        db.close()


def _update_progress(db, run, note: str, windows_done: int = None) -> None:
    """Write a short progress note (and optional window counter) to the DB."""
    run.progress_note = note
    run.last_activity_at = datetime.now(timezone.utc)
    if windows_done is not None:
        run.windows_done = windows_done
    db.commit()


def _set_stage(db, run, stage: str, stage_status: str, note: str = None, fallback_reason: str = None) -> None:
    run.stage = stage
    run.stage_status = stage_status
    if note:
        run.progress_note = note
    if fallback_reason:
        run.fallback_reason = fallback_reason
    run.last_activity_at = datetime.now(timezone.utc)
    db.commit()


def _set_checkpoint(db, run, token: dict) -> None:
    run.checkpoint_token = json.dumps(token, ensure_ascii=True)
    run.last_activity_at = datetime.now(timezone.utc)
    db.commit()


_STOCK_OPENING_EXTRA_KEYS = {
    "opening_qty_text",
    "opening_rate_text",
    "opening_rate_value",
    "opening_rate_unit",
    "opening_qty_primary",
    "opening_qty_primary_unit",
    "opening_qty_alt",
    "opening_qty_alt_unit",
    "godown_openings",
    "godown_opening_batches",
}


def _update_existing_stock_item_master(existing: StockItemMaster, item: dict, now: datetime) -> None:
    """Refresh stock-item metadata without drifting the opening-stock baseline."""
    existing_extra = dict(existing.extra or {})
    incoming_extra = dict(item.get("extra") or {})
    for key in _STOCK_OPENING_EXTRA_KEYS:
        if key in existing_extra:
            incoming_extra[key] = existing_extra[key]
        else:
            incoming_extra.pop(key, None)

    payload = dict(item)
    payload.pop("opening_balance_qty", None)
    payload.pop("opening_balance_value", None)
    payload["extra"] = {k: v for k, v in incoming_extra.items() if v not in (None, "")}
    for key, value in payload.items():
        if value is not None:
            setattr(existing, key, value)
    existing.last_synced_at = now


def _is_stalled(run, threshold_minutes: int = 8) -> bool:
    last = run.last_activity_at or run.started_at
    if not last:
        return False
    if last.tzinfo is None:
        return False
    return datetime.now(timezone.utc) - last > timedelta(minutes=threshold_minutes)


def _normalize_date_range(from_date: str, to_date: str) -> tuple[date, date]:
    try:
        d_from = date.fromisoformat(from_date)
    except Exception:
        d_from = date(2000, 1, 1)
    try:
        d_to = date.fromisoformat(to_date)
    except Exception:
        d_to = date.today()
    if d_to < d_from:
        d_from, d_to = d_to, d_from
    return d_from, d_to


def _max_voucher_date_iso(vouchers: list[dict]) -> str | None:
    latest: date | None = None
    for voucher in vouchers or []:
        if not isinstance(voucher, dict):
            continue
        header = voucher.get("header") or {}
        if not isinstance(header, dict):
            continue
        candidate = _parse_tally_date(header.get("voucher_date", "")) or _parse_tally_date(header.get("effective_date", ""))
        if candidate is None:
            continue
        if latest is None or candidate > latest:
            latest = candidate
    return latest.isoformat() if latest else None


def _sync_masters(db, connector, company, tally_company_name, run, total_processed, total_failed, errors):
    """Sync all master data types."""
    now = datetime.now(timezone.utc)
    initial_failed = total_failed
    master_counts = {
        "ledgers": 0,
        "stock_items": 0,
        "groups": 0,
        "voucher_types": 0,
        "godowns": 0,
        "cost_centres": 0,
        "units": 0,
    }
    _set_stage(db, run, "masters", "running", note="Masters - sync started")

    def _seed_kyc_from_ledger_items(items):
        if not getattr(company, "workspace_id", None):
            return
        for item in items:
            party_type = _party_type_from_group(item.get("primary_group") or item.get("parent"))
            if not party_type:
                continue
            try:
                seed_kyc_party(
                    db,
                    workspace_id=int(company.workspace_id),
                    entity_id=int(company.id),
                    party_type=party_type,
                    legal_name=item.get("name"),
                    gstin=item.get("gstin"),
                    pan=item.get("pan"),
                    state=item.get("state"),
                    address=item.get("address"),
                    email=item.get("email"),
                    mobile=item.get("contact"),
                    source="tally_connector",
                    source_reference=f"ledger:{item.get('name') or ''}"[:255],
                    extra_details={
                        "ledger_parent": item.get("parent"),
                        "ledger_primary_group": item.get("primary_group"),
                    },
                )
            except Exception as exc:
                logger.warning("KYC ledger seed skipped company_id=%s ledger=%s error=%s", company.id, item.get("name"), exc)

    # Ledgers
    _update_progress(db, run, "Masters · Fetching Ledgers…")
    try:
        raw_xml = connector.fetch_ledgers(tally_company_name)
        _save_raw_xml(db, company.id, run.id, "ledgers", "", raw_xml)
        items = xml_parser.parse_ledgers(raw_xml)
        master_counts["ledgers"] = len(items)
        for item in items:
            existing = db.query(LedgerMaster).filter(
                LedgerMaster.company_id == company.id,
                LedgerMaster.name == item["name"]
            ).first()
            if existing:
                for k, v in item.items():
                    if v is not None:
                        setattr(existing, k, v)
                existing.last_synced_at = now
            else:
                db.add(LedgerMaster(company_id=company.id, last_synced_at=now, **item))
        _seed_kyc_from_ledger_items(items)
        db.commit()
        total_processed += len(items)
    except Exception as e:
        errors.append(f"Ledgers: {str(e)[:200]}")
        total_failed += 1
        db.rollback()

    # Stock Items
    _update_progress(db, run, "Masters · Fetching Stock Items…")
    try:
        stock_group_map = {}
        try:
            raw_sg = connector.fetch_stock_groups(tally_company_name)
            _save_raw_xml(db, company.id, run.id, "stock_groups_lookup", "", raw_sg)
            stock_group_map = xml_parser.parse_stock_groups(raw_sg)
        except Exception:
            stock_group_map = {}

        raw_xml = connector.fetch_stock_items(tally_company_name)
        _save_raw_xml(db, company.id, run.id, "stock_items", "", raw_xml)
        items = xml_parser.parse_stock_items(raw_xml)
        master_counts["stock_items"] = len(items)
        for item in items:
            parent = (item.get("parent") or "").strip()
            sg = stock_group_map.get(parent) if parent else None
            extra = dict(item.get("extra") or {})
            if sg:
                if not item.get("hsn_code"):
                    item["hsn_code"] = sg.get("hsn_code")
                if item.get("gst_rate") in (None, 0):
                    item["gst_rate"] = sg.get("gst_rate")
                extra.setdefault("gst_taxability", sg.get("gst_taxability"))
                extra.setdefault("reporting_uom", sg.get("reporting_uom"))
                extra.setdefault("gst_details_source", sg.get("gst_details_source"))
                extra.setdefault("hsn_details_source", sg.get("hsn_details_source"))
            item["extra"] = {k: v for k, v in extra.items() if v not in (None, "")}
        for item in items:
            existing = db.query(StockItemMaster).filter(
                StockItemMaster.company_id == company.id,
                StockItemMaster.name == item["name"]
            ).first()
            if existing:
                _update_existing_stock_item_master(existing, item, now)
            else:
                db.add(StockItemMaster(company_id=company.id, last_synced_at=now, **item))
        db.commit()
        total_processed += len(items)
    except Exception as e:
        errors.append(f"StockItems: {str(e)[:200]}")
        total_failed += 1
        db.rollback()

    # Groups
    _update_progress(db, run, "Masters · Fetching Groups…")
    try:
        raw_xml = connector.fetch_groups(tally_company_name)
        _save_raw_xml(db, company.id, run.id, "groups", "", raw_xml)
        items = xml_parser.parse_groups(raw_xml)
        master_counts["groups"] = len(items)
        for item in items:
            existing = db.query(GroupMaster).filter(
                GroupMaster.company_id == company.id,
                GroupMaster.name == item["name"]
            ).first()
            if existing:
                for k, v in item.items():
                    if v is not None:
                        setattr(existing, k, v)
                existing.last_synced_at = now
            else:
                db.add(GroupMaster(company_id=company.id, last_synced_at=now, **item))
        db.commit()
        total_processed += len(items)

        # Backfill ledgers where Tally does not emit PRIMARYGROUP in ledger export.
        refreshed = _backfill_ledger_primary_groups(db, company.id, now)
        if refreshed:
            db.commit()
    except Exception as e:
        errors.append(f"Groups: {str(e)[:200]}")
        total_failed += 1
        db.rollback()

    # Voucher Types
    _update_progress(db, run, "Masters · Fetching Voucher Types…")
    try:
        raw_xml = connector.fetch_voucher_types(tally_company_name)
        _save_raw_xml(db, company.id, run.id, "voucher_types", "", raw_xml)
        items = xml_parser.parse_voucher_types(raw_xml)
        master_counts["voucher_types"] = len(items)
        for item in items:
            existing = db.query(VoucherTypeMaster).filter(
                VoucherTypeMaster.company_id == company.id,
                VoucherTypeMaster.name == item["name"]
            ).first()
            if existing:
                for k, v in item.items():
                    if v is not None:
                        setattr(existing, k, v)
                existing.last_synced_at = now
            else:
                db.add(VoucherTypeMaster(company_id=company.id, last_synced_at=now, **item))
        db.commit()
        total_processed += len(items)
    except Exception as e:
        errors.append(f"VoucherTypes: {str(e)[:200]}")
        total_failed += 1
        db.rollback()

    # Godowns
    _update_progress(db, run, "Masters · Fetching Godowns…")
    try:
        raw_xml = connector.fetch_godowns(tally_company_name)
        _save_raw_xml(db, company.id, run.id, "godowns", "", raw_xml)
        items = xml_parser.parse_godowns(raw_xml)
        master_counts["godowns"] = len(items)
        for item in items:
            existing = db.query(GodownMaster).filter(
                GodownMaster.company_id == company.id,
                GodownMaster.name == item["name"]
            ).first()
            if existing:
                for k, v in item.items():
                    if v is not None:
                        setattr(existing, k, v)
                existing.last_synced_at = now
            else:
                db.add(GodownMaster(company_id=company.id, last_synced_at=now, **item))
        db.commit()
        total_processed += len(items)
    except Exception as e:
        errors.append(f"Godowns: {str(e)[:200]}")
        total_failed += 1
        db.rollback()

    # Cost Centres
    _update_progress(db, run, "Masters · Fetching Cost Centres…")
    try:
        raw_xml = connector.fetch_cost_centres(tally_company_name)
        _save_raw_xml(db, company.id, run.id, "cost_centres", "", raw_xml)
        items = xml_parser.parse_cost_centres(raw_xml)
        category_names = set()
        master_counts["cost_centres"] = len(items)
        for item in items:
            existing = db.query(CostCentreMaster).filter(
                CostCentreMaster.company_id == company.id,
                CostCentreMaster.name == item["name"]
            ).first()
            if existing:
                for k, v in item.items():
                    if v is not None:
                        setattr(existing, k, v)
                existing.last_synced_at = now
            else:
                db.add(CostCentreMaster(company_id=company.id, last_synced_at=now, **item))

            category = (item.get("category") or "").strip()
            if category:
                category_names.add(category)

        for category_name in category_names:
            existing_category = db.query(CostCategoryMaster).filter(
                CostCategoryMaster.company_id == company.id,
                CostCategoryMaster.name == category_name
            ).first()
            if existing_category:
                existing_category.last_synced_at = now
            else:
                db.add(CostCategoryMaster(
                    company_id=company.id,
                    name=category_name,
                    parent=None,
                    last_synced_at=now,
                ))

        db.commit()
        master_counts["cost_centres"] = len(items) + len(category_names)
        total_processed += len(items) + len(category_names)
    except Exception as e:
        errors.append(f"CostCentres: {str(e)[:200]}")
        total_failed += 1
        db.rollback()

    # Units
    _update_progress(db, run, "Masters · Fetching Units…")
    try:
        raw_xml = connector.fetch_units(tally_company_name)
        _save_raw_xml(db, company.id, run.id, "units", "", raw_xml)
        items = xml_parser.parse_units(raw_xml)
        master_counts["units"] = len(items)
        for item in items:
            existing = db.query(UnitMaster).filter(
                UnitMaster.company_id == company.id,
                UnitMaster.symbol == item["symbol"]
            ).first()
            if existing:
                for k, v in item.items():
                    if v is not None:
                        setattr(existing, k, v)
                existing.last_synced_at = now
            else:
                db.add(UnitMaster(company_id=company.id, last_synced_at=now, **item))
        db.commit()
        total_processed += len(items)
    except Exception as e:
        errors.append(f"Units: {str(e)[:200]}")
        total_failed += 1
        db.rollback()

    masters_total = sum(master_counts.values())
    if masters_total == 0:
        msg = (
            "Masters sync returned 0 records from Tally for selected company/book. "
            "Verify Tally company context and mapping (company name, host, port, and selected book)."
        )
        errors.append(msg)
        total_failed += 1
        _set_stage(db, run, "masters", "failed", note="Masters - 0 records returned", fallback_reason=msg)
    elif total_failed > initial_failed:
        _set_stage(db, run, "masters", "failed", note="Masters - completed with errors")
    else:
        _set_stage(db, run, "masters", "success", note=f"Masters - completed ({masters_total:,} records)")

    return total_processed, total_failed, errors


def import_master_xml_payload(
    db: Session,
    company: Company,
    run: SyncRun,
    master_type: str,
    xml_text: str,
    *,
    include_stock: bool = True,
    include_cost_centres: bool = False,
    lookup_xml: str | None = None,
) -> tuple[int, int, list[str]]:
    """Import one master XML payload pushed by a local Collector agent."""
    now = datetime.now(timezone.utc)
    kind = (master_type or "").strip().lower().replace("-", "_")
    xml_text = xml_text or ""
    processed = 0
    errors: list[str] = []
    started = time.perf_counter()
    raw_seconds = 0.0
    parse_seconds = 0.0
    upsert_seconds = 0.0
    backfill_seconds = 0.0

    if kind in {"stock_items", "stock_groups", "godowns", "units"} and not include_stock:
        return 0, 0, []
    if kind == "cost_centres" and not include_cost_centres:
        return 0, 0, []

    try:
        if kind == "ledgers":
            raw_started = time.perf_counter()
            _save_raw_xml(db, company.id, run.id, "agent_ledgers", "agent:masters", xml_text)
            raw_seconds = time.perf_counter() - raw_started
            parse_started = time.perf_counter()
            items = xml_parser.parse_ledgers(xml_text)
            parse_seconds = time.perf_counter() - parse_started
            upsert_started = time.perf_counter()
            processed = _upsert_master_items(db, LedgerMaster, company.id, items, "name", now)
            upsert_seconds = time.perf_counter() - upsert_started

        elif kind == "stock_items":
            if lookup_xml:
                raw_started = time.perf_counter()
                _save_raw_xml(db, company.id, run.id, "agent_stock_groups_lookup", "agent:masters", lookup_xml)
                raw_seconds += time.perf_counter() - raw_started
            parse_started = time.perf_counter()
            stock_group_map = xml_parser.parse_stock_groups(lookup_xml or "")
            parse_seconds += time.perf_counter() - parse_started
            raw_started = time.perf_counter()
            _save_raw_xml(db, company.id, run.id, "agent_stock_items", "agent:masters", xml_text)
            raw_seconds += time.perf_counter() - raw_started
            parse_started = time.perf_counter()
            items = xml_parser.parse_stock_items(xml_text)
            parse_seconds += time.perf_counter() - parse_started
            for item in items:
                parent = (item.get("parent") or "").strip()
                sg = stock_group_map.get(parent) if parent else None
                extra = dict(item.get("extra") or {})
                if sg:
                    if not item.get("hsn_code"):
                        item["hsn_code"] = sg.get("hsn_code")
                    if item.get("gst_rate") in (None, 0):
                        item["gst_rate"] = sg.get("gst_rate")
                    extra.setdefault("gst_taxability", sg.get("gst_taxability"))
                    extra.setdefault("reporting_uom", sg.get("reporting_uom"))
                    extra.setdefault("gst_details_source", sg.get("gst_details_source"))
                    extra.setdefault("hsn_details_source", sg.get("hsn_details_source"))
                item["extra"] = {k: v for k, v in extra.items() if v not in (None, "")}

            upsert_started = time.perf_counter()
            processed = _upsert_master_items(
                db,
                StockItemMaster,
                company.id,
                items,
                "name",
                now,
                update_existing=_update_existing_stock_item_master,
            )
            upsert_seconds = time.perf_counter() - upsert_started

        elif kind == "groups":
            raw_started = time.perf_counter()
            _save_raw_xml(db, company.id, run.id, "agent_groups", "agent:masters", xml_text)
            raw_seconds = time.perf_counter() - raw_started
            parse_started = time.perf_counter()
            items = xml_parser.parse_groups(xml_text)
            parse_seconds = time.perf_counter() - parse_started
            upsert_started = time.perf_counter()
            processed = _upsert_master_items(db, GroupMaster, company.id, items, "name", now)
            upsert_seconds = time.perf_counter() - upsert_started
            db.flush()
            backfill_started = time.perf_counter()
            _backfill_ledger_primary_groups(db, company.id, now)
            backfill_seconds = time.perf_counter() - backfill_started

        elif kind == "voucher_types":
            raw_started = time.perf_counter()
            _save_raw_xml(db, company.id, run.id, "agent_voucher_types", "agent:masters", xml_text)
            raw_seconds = time.perf_counter() - raw_started
            parse_started = time.perf_counter()
            items = xml_parser.parse_voucher_types(xml_text)
            parse_seconds = time.perf_counter() - parse_started
            upsert_started = time.perf_counter()
            processed = _upsert_master_items(db, VoucherTypeMaster, company.id, items, "name", now)
            upsert_seconds = time.perf_counter() - upsert_started

        elif kind == "godowns":
            raw_started = time.perf_counter()
            _save_raw_xml(db, company.id, run.id, "agent_godowns", "agent:masters", xml_text)
            raw_seconds = time.perf_counter() - raw_started
            parse_started = time.perf_counter()
            items = xml_parser.parse_godowns(xml_text)
            parse_seconds = time.perf_counter() - parse_started
            upsert_started = time.perf_counter()
            processed = _upsert_master_items(db, GodownMaster, company.id, items, "name", now)
            upsert_seconds = time.perf_counter() - upsert_started

        elif kind == "cost_centres":
            raw_started = time.perf_counter()
            _save_raw_xml(db, company.id, run.id, "agent_cost_centres", "agent:masters", xml_text)
            raw_seconds = time.perf_counter() - raw_started
            parse_started = time.perf_counter()
            items = xml_parser.parse_cost_centres(xml_text)
            parse_seconds = time.perf_counter() - parse_started
            upsert_started = time.perf_counter()
            category_names = set()
            for item in items:
                category = (item.get("category") or "").strip()
                if category:
                    category_names.add(category)

            _upsert_master_items(db, CostCentreMaster, company.id, items, "name", now)
            category_items = [{"name": category_name, "parent": None} for category_name in category_names]
            _upsert_master_items(db, CostCategoryMaster, company.id, category_items, "name", now)
            processed = len(items) + len(category_items)
            upsert_seconds = time.perf_counter() - upsert_started

        elif kind == "units":
            raw_started = time.perf_counter()
            _save_raw_xml(db, company.id, run.id, "agent_units", "agent:masters", xml_text)
            raw_seconds = time.perf_counter() - raw_started
            parse_started = time.perf_counter()
            items = xml_parser.parse_units(xml_text)
            parse_seconds = time.perf_counter() - parse_started
            upsert_started = time.perf_counter()
            processed = _upsert_master_items(db, UnitMaster, company.id, items, "symbol", now)
            upsert_seconds = time.perf_counter() - upsert_started

        else:
            return 0, 1, [f"Unsupported master_type '{master_type}'"]

        if kind in _REQUIRED_AGENT_MASTER_TYPES and processed <= 0:
            db.commit()
            msg = (
                f"{kind}: Tally returned 0 real master records. "
                "The XML payload appears to contain only summary counters; open the exact book in Tally and retry."
            )
            _log_agent_master_timing(
                kind=kind,
                company_id=company.id,
                run_id=run.id,
                xml_chars=len(xml_text),
                processed=processed,
                raw_seconds=raw_seconds,
                parse_seconds=parse_seconds,
                upsert_seconds=upsert_seconds,
                backfill_seconds=backfill_seconds,
                total_seconds=time.perf_counter() - started,
            )
            return 0, 1, [msg]

        db.commit()
        _log_agent_master_timing(
            kind=kind,
            company_id=company.id,
            run_id=run.id,
            xml_chars=len(xml_text),
            processed=processed,
            raw_seconds=raw_seconds,
            parse_seconds=parse_seconds,
            upsert_seconds=upsert_seconds,
            backfill_seconds=backfill_seconds,
            total_seconds=time.perf_counter() - started,
        )
        return processed, 0, []
    except Exception as exc:
        db.rollback()
        errors.append(f"{kind or 'masters'}: {str(exc)[:200]}")
        return 0, 1, errors


def _month_chunks(from_date: str, to_date: str):
    """Yield (YYYYMMDD_start, YYYYMMDD_end, label) for each calendar month."""
    import calendar

    try:
        start = date.fromisoformat(from_date)
    except ValueError:
        start = date(2000, 1, 1)
    try:
        end = date.fromisoformat(to_date)
    except ValueError:
        end = date.today()

    if end < start:
        start, end = end, start

    cur = date(start.year, start.month, 1)
    while cur <= end:
        last_day = calendar.monthrange(cur.year, cur.month)[1]
        chunk_start = max(cur, start)
        chunk_end = min(date(cur.year, cur.month, last_day), end)
        yield (chunk_start.strftime("%Y%m%d"), chunk_end.strftime("%Y%m%d"), cur.strftime("%b %Y"))
        if cur.month == 12:
            cur = date(cur.year + 1, 1, 1)
        else:
            cur = date(cur.year, cur.month + 1, 1)


def _week_chunks(from_date: str, to_date: str):
    """Yield (YYYYMMDD_start, YYYYMMDD_end, label) for 7-day windows."""
    from datetime import timedelta

    try:
        start = date.fromisoformat(from_date)
    except ValueError:
        start = date(2000, 1, 1)
    try:
        end = date.fromisoformat(to_date)
    except ValueError:
        end = date.today()

    if end < start:
        start, end = end, start

    cur = start
    while cur <= end:
        chunk_end = min(cur + timedelta(days=6), end)
        yield (cur.strftime("%Y%m%d"), chunk_end.strftime("%Y%m%d"), f"{cur.isoformat()} to {chunk_end.isoformat()}")
        cur = chunk_end + timedelta(days=1)


def _day_chunks(from_date: str, to_date: str):
    """Yield (YYYYMMDD_start, YYYYMMDD_end, label) for single-day windows."""
    from datetime import timedelta

    try:
        start = date.fromisoformat(from_date)
    except ValueError:
        start = date(2000, 1, 1)
    try:
        end = date.fromisoformat(to_date)
    except ValueError:
        end = date.today()

    if end < start:
        start, end = end, start

    cur = start
    while cur <= end:
        day = cur.strftime("%Y%m%d")
        yield (day, day, cur.isoformat())
        cur += timedelta(days=1)


def _from_tally_date(compact_date: str) -> str:
    """Convert YYYYMMDD to YYYY-MM-DD."""
    if not compact_date or len(compact_date) < 8:
        return "2000-01-01"
    return f"{compact_date[0:4]}-{compact_date[4:6]}-{compact_date[6:8]}"


def _current_fy_start() -> str:
    """Return the current Indian financial year start date (YYYY-MM-DD).

    India FY runs Apr 1 – Mar 31, so:
      Apr–Dec of year N  → Apr 1, year N
      Jan–Mar of year N  → Apr 1, year N-1
    """
    today = date.today()
    fy_start_year = today.year if today.month >= 4 else today.year - 1
    return date(fy_start_year, 4, 1).isoformat()


def _resolve_default_txn_assignment(
    db: Session,
    company: Company,
    *,
    selected_book_id: int | None = None,
) -> dict:
    branch_id = None
    book_id = None
    method = "unassigned"
    confidence = 0
    selected_book_requested = selected_book_id is not None

    selected_book_branch_ids: list[int] = []
    if selected_book_requested:
        selected_book = (
            db.query(EntityBook)
            .filter(
                EntityBook.id == selected_book_id,
                EntityBook.entity_id == company.id,
                EntityBook.is_active == True,  # noqa: E712
            )
            .first()
        )
        if selected_book:
            book_id = int(selected_book.id)
            mapped_rows = (
                db.query(EntityBranch.id, EntityBranch.is_primary)
                .join(BranchBookMapping, BranchBookMapping.branch_id == EntityBranch.id)
                .filter(BranchBookMapping.entity_id == company.id)
                .filter(BranchBookMapping.book_id == book_id)
                .filter(BranchBookMapping.is_active == True)  # noqa: E712
                .filter(BranchBookMapping.effective_to.is_(None))
                .order_by(EntityBranch.is_primary.desc(), BranchBookMapping.id.desc())
                .all()
            )
            seen: set[int] = set()
            for row_branch_id, _is_primary in mapped_rows:
                bid = int(row_branch_id)
                if bid not in seen:
                    seen.add(bid)
                    selected_book_branch_ids.append(bid)

            if len(selected_book_branch_ids) == 1:
                branch_id = selected_book_branch_ids[0]
                method = "selected_book_single_branch_mapping"
                confidence = 92
            elif len(selected_book_branch_ids) > 1:
                method = "selected_book_multi_branch_unresolved"
                confidence = 35
            else:
                method = "selected_book_unmapped_branch"
                confidence = 40

    if branch_id is None and not selected_book_requested:
        branch = (
            db.query(EntityBranch)
            .filter(EntityBranch.entity_id == company.id)
            .order_by(EntityBranch.is_primary.desc(), EntityBranch.id.asc())
            .first()
        )
        if branch:
            branch_id = int(branch.id)
            if method == "unassigned":
                method = "primary_branch_default"
                confidence = 65
            elif method == "selected_book_unmapped_branch":
                method = "selected_book_unmapped_primary_branch_fallback"
                confidence = 55

    if book_id is None and branch_id is not None:
        mapped_book = (
            db.query(BranchBookMapping)
            .filter(BranchBookMapping.entity_id == company.id)
            .filter(BranchBookMapping.branch_id == branch_id)
            .filter(BranchBookMapping.is_active == True)  # noqa: E712
            .filter(BranchBookMapping.effective_to.is_(None))
            .order_by(BranchBookMapping.id.desc())
            .first()
        )
        if mapped_book:
            book_id = int(mapped_book.book_id)
            if method in {"primary_branch_default", "unassigned"}:
                method = "branch_book_mapping_default"
                confidence = 80
    if book_id is None and not selected_book_requested:
        primary_book = (
            db.query(EntityBook)
            .filter(EntityBook.entity_id == company.id)
            .filter(EntityBook.is_active == True)  # noqa: E712
            .order_by(EntityBook.is_primary.desc(), EntityBook.id.asc())
            .first()
        )
        if primary_book:
            book_id = int(primary_book.id)

    gstin_id = None
    if branch_id is not None:
        mapped_gstin = (
            db.query(BranchGstinMapping)
            .filter(BranchGstinMapping.entity_id == company.id)
            .filter(BranchGstinMapping.branch_id == branch_id)
            .filter(BranchGstinMapping.is_active == True)  # noqa: E712
            .filter(BranchGstinMapping.effective_to.is_(None))
            .order_by(BranchGstinMapping.id.desc())
            .first()
        )
        if mapped_gstin:
            gstin_id = int(mapped_gstin.gstin_id)
            if method in {"primary_branch_default", "selected_book_unmapped_primary_branch_fallback"}:
                method = "branch_gstin_mapping_default"
                confidence = max(confidence, 78)

    if gstin_id is None and selected_book_branch_ids:
        shared_rows = (
            db.query(BranchGstinMapping.gstin_id)
            .filter(BranchGstinMapping.entity_id == company.id)
            .filter(BranchGstinMapping.branch_id.in_(selected_book_branch_ids))
            .filter(BranchGstinMapping.is_active == True)  # noqa: E712
            .filter(BranchGstinMapping.effective_to.is_(None))
            .distinct()
            .all()
        )
        shared_ids = [int(r.gstin_id) for r in shared_rows if r.gstin_id is not None]
        if len(shared_ids) == 1:
            gstin_id = shared_ids[0]
            if method.startswith("selected_book_"):
                method = "selected_book_shared_gstin_default"
                confidence = max(confidence, 58)

    if gstin_id is None and book_id is not None:
        book_gstin_rows = (
            db.query(EntityGstin.id)
            .filter(EntityGstin.entity_id == company.id)
            .filter(EntityGstin.book_id == book_id)
            .filter(EntityGstin.is_active == True)  # noqa: E712
            .order_by(EntityGstin.id.asc())
            .all()
        )
        book_gstin_ids = [int(row.id) for row in book_gstin_rows if row.id is not None]
        if len(book_gstin_ids) == 1:
            gstin_id = book_gstin_ids[0]
            if method.startswith("selected_book_"):
                method = "selected_book_book_gstin_default"
                confidence = max(confidence, 50)

    if gstin_id is None and not selected_book_requested:
        active_gstin = (
            db.query(EntityGstin)
            .filter(EntityGstin.entity_id == company.id)
            .filter(EntityGstin.is_active == True)  # noqa: E712
            .order_by(EntityGstin.id.asc())
            .first()
        )
        if active_gstin:
            gstin_id = int(active_gstin.id)

    return {
        "group_id": company.group_id,
        "entity_id": company.id,
        "branch_id": branch_id,
        "entity_gstin_id": gstin_id,
        "entity_book_id": book_id,
        "branch_assignment_method": method,
        "branch_assignment_confidence": confidence,
    }


def _upsert_vouchers_from_parsed(
    db,
    vouchers,
    company,
    run,
    raw_id,
    enable_cost_centre_txn: bool = False,
    include_stock: bool = True,
):
    """Insert/update parsed vouchers into the DB. Returns (processed, failed, errors)."""
    processed = 0
    failed = 0
    errors = []
    default_assignment = _resolve_default_txn_assignment(
        db,
        company,
        selected_book_id=getattr(run, "entity_book_id", None),
    )
    party_meta_cache: dict[str, dict] = {}

    def _ledger_party_meta(party_name: str | None) -> dict:
        key = _normalize_group_key(party_name)
        lookup_key = str(party_name or "").strip().lower()
        if not key:
            return {}
        if key in party_meta_cache:
            return party_meta_cache[key]
        ledger = (
            db.query(LedgerMaster)
            .filter(LedgerMaster.company_id == company.id)
            .filter(sqlfunc.lower(sqlfunc.trim(LedgerMaster.name)) == lookup_key)
            .first()
        )
        meta = {}
        if ledger:
            meta = {
                "gstin": ledger.gstin,
                "pan": ledger.pan,
                "state": ledger.state,
                "address": ledger.address,
                "email": ledger.email,
                "contact": ledger.contact,
                "party_type": _party_type_from_group(ledger.primary_group or ledger.parent),
                "parent": ledger.parent,
                "primary_group": ledger.primary_group,
            }
        party_meta_cache[key] = meta
        return meta

    def _seed_kyc_from_voucher_header(header: dict, voucher_id: int | None) -> None:
        if not getattr(company, "workspace_id", None):
            return
        party_name = (header.get("party_name") or "").strip()
        party_gstin = header.get("party_gstin")
        if not party_name and not party_gstin:
            return
        meta = _ledger_party_meta(party_name)
        party_type = meta.get("party_type") or _party_type_from_voucher(company, header.get("voucher_type"))
        if not party_type:
            return
        voucher_ref = header.get("voucher_number") or header.get("tally_guid") or voucher_id
        try:
            seed_kyc_party(
                db,
                workspace_id=int(company.workspace_id),
                entity_id=int(company.id),
                party_type=party_type,
                legal_name=party_name or party_gstin,
                gstin=party_gstin or meta.get("gstin"),
                pan=meta.get("pan"),
                state=header.get("place_of_supply") or meta.get("state"),
                address=header.get("bill_to_address") or meta.get("address"),
                email=meta.get("email"),
                mobile=meta.get("contact"),
                source="tally_connector",
                source_reference=f"voucher:{voucher_ref}"[:255],
                last_transaction_date=_parse_tally_date(header.get("voucher_date", "")),
                extra_details={
                    "voucher_id": voucher_id,
                    "voucher_type": header.get("voucher_type"),
                    "ledger_parent": meta.get("parent"),
                    "ledger_primary_group": meta.get("primary_group"),
                },
            )
        except Exception as exc:
            logger.warning("KYC voucher seed skipped company_id=%s voucher=%s error=%s", company.id, voucher_ref, exc)

    for v_data in vouchers:
        try:
            h = v_data["header"]
            excluded_from_txn_count = bool(h.get("is_cancelled") or h.get("is_optional"))
            voucher_date = _parse_tally_date(h.get("voucher_date", ""))
            effective_date = _parse_tally_date(h.get("effective_date", "")) if h.get("effective_date") else None

            # Check for existing voucher by GUID
            existing = None
            if h.get("tally_guid"):
                existing_q = db.query(VoucherHeader).filter(
                    VoucherHeader.company_id == company.id,
                    VoucherHeader.tally_guid == h["tally_guid"]
                )
                if default_assignment.get("entity_book_id") is None:
                    existing_q = existing_q.filter(VoucherHeader.entity_book_id.is_(None))
                else:
                    existing_q = existing_q.filter(VoucherHeader.entity_book_id == default_assignment.get("entity_book_id"))
                existing = existing_q.first()
            already_counted_for_run = bool(existing and existing.sync_run_id == run.id)

            if existing:
                for k, v in h.items():
                    if k in ("voucher_date", "effective_date"):
                        continue
                    if v is not None:
                        setattr(existing, k, v)
                existing.voucher_date = voucher_date or existing.voucher_date
                if effective_date:
                    existing.effective_date = effective_date
                existing.sync_run_id = run.id
                existing.raw_xml_id = raw_id
                existing.group_id = default_assignment.get("group_id")
                existing.entity_id = default_assignment.get("entity_id")
                existing.branch_id = default_assignment.get("branch_id")
                existing.entity_gstin_id = default_assignment.get("entity_gstin_id")
                existing.entity_book_id = default_assignment.get("entity_book_id")
                existing.branch_assignment_method = default_assignment.get("branch_assignment_method")
                existing.branch_assignment_confidence = default_assignment.get("branch_assignment_confidence")
                db.flush()
                voucher_id = existing.id

                db.query(VoucherLedgerLine).filter(VoucherLedgerLine.voucher_id == voucher_id).delete()
                db.query(VoucherInventoryLine).filter(VoucherInventoryLine.voucher_id == voucher_id).delete()
                db.query(VoucherTaxLine).filter(VoucherTaxLine.voucher_id == voucher_id).delete()
                db.query(VoucherCostAllocation).filter(VoucherCostAllocation.voucher_id == voucher_id).delete()
            else:
                vh = VoucherHeader(
                    company_id=company.id,
                    voucher_date=voucher_date or date(2000, 1, 1),
                    effective_date=effective_date,
                    sync_run_id=run.id,
                    raw_xml_id=raw_id,
                    group_id=default_assignment.get("group_id"),
                    entity_id=default_assignment.get("entity_id"),
                    branch_id=default_assignment.get("branch_id"),
                    entity_gstin_id=default_assignment.get("entity_gstin_id"),
                    entity_book_id=default_assignment.get("entity_book_id"),
                    branch_assignment_method=default_assignment.get("branch_assignment_method"),
                    branch_assignment_confidence=default_assignment.get("branch_assignment_confidence"),
                    **{k: v for k, v in h.items() if k not in ("voucher_date", "effective_date")}
                )
                db.add(vh)
                db.flush()
                voucher_id = vh.id

            for line_index, ll in enumerate(v_data.get("ledger_lines", [])):
                ledger_name = (ll.get("ledger_name") or "").strip()
                if not ledger_name:
                    continue
                line_amount = _to_decimal(ll.get("amount"))
                allocs = ll.get("cost_allocations", []) or []
                allocated_amount = sum((_to_decimal(a.get("amount")) for a in allocs), Decimal("0"))
                allocation_gap = line_amount - allocated_amount
                source_hash = _build_cost_centre_source_hash(
                    voucher_id=voucher_id,
                    line_index=line_index,
                    ledger_name=ledger_name,
                    line_amount=line_amount,
                    allocs=allocs,
                ) if enable_cost_centre_txn else None
                status = (
                    _classify_cost_centre_status(line_amount, allocated_amount, len(allocs))
                    if enable_cost_centre_txn
                    else None
                )
                ll_payload = {
                    "ledger_name": ledger_name,
                    "amount": ll.get("amount"),
                    "is_debit": ll.get("is_debit", True),
                    "cost_centre": ll.get("cost_centre"),
                    "cost_centre_status": status,
                    "cost_centre_allocated_amount": (allocated_amount if enable_cost_centre_txn else None),
                    "cost_centre_allocation_gap": (allocation_gap if enable_cost_centre_txn else None),
                    "cost_centre_extraction_version": (_COST_CENTRE_EXTRACTION_VERSION if enable_cost_centre_txn else None),
                    "cost_centre_source_hash": source_hash,
                    "bill_allocations": ll.get("bill_allocations"),
                    "bank_allocation": ll.get("bank_allocation"),
                    "extra": ll.get("extra"),
                }
                line_obj = VoucherLedgerLine(voucher_id=voucher_id, **ll_payload)
                db.add(line_obj)
                db.flush()

                if enable_cost_centre_txn:
                    for alloc in allocs:
                        cost_centre_name = (alloc.get("cost_centre_name") or "").strip()
                        if not cost_centre_name:
                            continue
                        db.add(VoucherCostAllocation(
                            company_id=company.id,
                            voucher_id=voucher_id,
                            voucher_ledger_line_id=line_obj.id,
                            ledger_name=ledger_name,
                            cost_centre_name=cost_centre_name,
                            category_name=alloc.get("category_name"),
                            amount=alloc.get("amount") or 0,
                            is_debit=alloc.get("is_debit", ll_payload["is_debit"]),
                            source_path=alloc.get("source_path"),
                            source_line_index=alloc.get("source_line_index", line_index),
                            extraction_version=_COST_CENTRE_EXTRACTION_VERSION,
                            source_hash=source_hash,
                            extra=alloc.get("extra"),
                        ))
            if include_stock:
                for il in v_data.get("inventory_lines", []):
                    db.add(VoucherInventoryLine(voucher_id=voucher_id, **il))
            for tl in v_data.get("tax_lines", []):
                db.add(VoucherTaxLine(voucher_id=voucher_id, **tl))

            _seed_kyc_from_voucher_header(h, voucher_id)

            if not already_counted_for_run and not excluded_from_txn_count:
                processed += 1

        except Exception as e:
            failed += 1
            errors.append(f"Voucher: {str(e)[:150]}")
            db.rollback()

    db.commit()
    return processed, failed, errors


def _sync_vouchers(db, connector, company, tally_company_name, run, total_processed, total_failed, errors):
    """Hybrid voucher sync with stage machine, checkpointing, and offline fallback."""
    starting_processed = int(total_processed or 0)
    from_date = run.date_from or company.sync_from_date or _current_fy_start()
    to_date = run.date_to or datetime.now().strftime("%Y-%m-%d")
    d_from, d_to = _normalize_date_range(from_date, to_date)

    strategy = (run.strategy or "offline_only").strip().lower()
    load_mode = "full"
    if strategy != "offline_only":
        strategy = "offline_only"
    run.strategy = strategy
    run.load_mode = load_mode

    cost_centre_txn_enabled = _is_cost_centre_txn_enabled(company)
    stock_enabled = bool(getattr(company, "enable_stock", True))
    month_windows = list(_month_chunks(d_from.isoformat(), d_to.isoformat()))
    run.total_records = len(month_windows)
    run.windows_done = 0
    db.commit()

    def _upsert_batches(vouchers, raw_id: int, stage_label: str, cp_prefix: dict):
        nonlocal total_processed, total_failed, errors
        batch_size = 250
        for i in range(0, len(vouchers), batch_size):
            current = (
                db.query(SyncRun.status, SyncRun.error_summary)
                .filter(SyncRun.id == run.id)
                .first()
            )
            if current:
                current_status, current_error = current
                if current_status == "cancelled":
                    return
                if current_status in ("failed", "partial") and _looks_like_interrupted_error(current_error):
                    run.status = "running"
                    run.stage_status = "running"
                    run.finished_at = None
                    run.error_summary = None

            batch = vouchers[i:i + batch_size]
            p, f, errs = _upsert_vouchers_from_parsed(
                db,
                batch,
                company,
                run,
                raw_id,
                enable_cost_centre_txn=(cost_centre_txn_enabled and load_mode == "full"),
                include_stock=stock_enabled,
            )
            total_processed += p
            total_failed += f
            errors.extend(errs)
            run.records_processed = total_processed
            run.records_failed = total_failed
            cp = {**cp_prefix, "processed": total_processed, "failed": total_failed, "batch_index": i}
            last_date = _max_voucher_date_iso(batch)
            if last_date:
                cp["last_voucher_date"] = last_date
            _set_checkpoint(db, run, cp)
            _update_progress(db, run, f"{stage_label} ({total_processed:,} txns)")

    def _run_live_stage(stage_name: str) -> bool:
        nonlocal total_failed, errors
        _set_stage(db, run, stage_name, "running", note=f"Vouchers - {stage_name} started")
        windows_done = 0
        parse_mode = "full"
        for idx, (m_start, m_end, m_label) in enumerate(month_windows):
            fresh_status = db.query(SyncRun.status).filter(SyncRun.id == run.id).scalar()
            if fresh_status == "cancelled":
                return False
            _update_progress(db, run, f"Vouchers - Fetching month {m_label} ({windows_done}/{len(month_windows)} done)")
            try:
                raw_xml = connector.fetch_vouchers(
                    tally_company_name,
                    m_start,
                    m_end,
                    force_compact=(not stock_enabled),
                    force_legacy=False,
                    include_stock=stock_enabled,
                )
                parsed_vouchers = xml_parser.parse_vouchers_mode(raw_xml, mode=parse_mode)
                window_start = _parse_tally_date(m_start) or d_from
                window_end = _parse_tally_date(m_end) or d_to
                vouchers = []
                for voucher in parsed_vouchers:
                    h = voucher.get("header", {})
                    vdt = _parse_tally_date(h.get("voucher_date", ""))
                    if vdt is None or (window_start <= vdt <= window_end):
                        vouchers.append(voucher)
                raw = RawXmlStore(
                    sync_run_id=run.id,
                    company_id=company.id,
                    request_type=f"vouchers_{m_start}_to_{m_end}",
                    request_xml=f"{stage_name}:{m_label}",
                    response_xml=f"[{len(raw_xml or ''):,} bytes, {len(vouchers)} vouchers]",
                    status="stored",
                )
                db.add(raw)
                db.flush()
                db.commit()
                if vouchers:
                    _upsert_batches(vouchers, raw.id, f"Vouchers - Saving {m_label}", {"stage": stage_name, "window_index": idx, "window": m_label})
                windows_done += 1
                run.windows_done = windows_done
                db.commit()
                if _is_stalled(run):
                    _set_stage(db, run, stage_name, "stalled", fallback_reason=f"Stalled at {m_label}")
                    return False
            except Exception as e:
                msg = f"{stage_name} {m_label}: {str(e)[:200]}"
                errors.append(msg)
                total_failed += 1
                db.rollback()
                _set_stage(db, run, stage_name, "failed", fallback_reason=msg)
                return False
        _set_stage(db, run, stage_name, "success", note=f"Vouchers - {stage_name} completed")
        return True

    def _iter_offline_vouchers(xml_text: str, mode: str):
        for voucher in xml_parser.iter_vouchers_stream(xml_text, mode=mode):
            h = voucher.get("header", {})
            vdt = _parse_tally_date(h.get("voucher_date", ""))
            if vdt and d_from <= vdt <= d_to:
                yield voucher

    def _run_offline_stage() -> bool:
        nonlocal total_failed, errors
        _set_stage(db, run, "offline_import", "running", note="Vouchers - Offline import started")
        source = None
        if run.offline_source_id:
            source = db.query(SyncOfflineSource).filter(
                SyncOfflineSource.id == run.offline_source_id,
                SyncOfflineSource.company_id == company.id,
            ).first()

        xml_text = None
        req_type = "offline_uploaded_xml"
        if source:
            xml_text = source.xml_content or ""
            req_type = f"offline_source_{source.id}"
        else:
            if strategy == "offline_only":
                msg = "offline_only strategy requires offline_source_id"
                errors.append(msg)
                total_failed += 1
                _set_stage(db, run, "offline_import", "failed", fallback_reason=msg)
                return False
            # Non-stock entities do not need inventory-heavy payloads.
            xml_text = connector.fetch_all_vouchers(
                tally_company_name,
                compact=(not stock_enabled),
                timeout=1200,
                include_stock=stock_enabled,
            )
            req_type = "offline_auto_dump_full"

        parse_mode = "full"
        raw = RawXmlStore(
            sync_run_id=run.id,
            company_id=company.id,
            request_type=req_type,
            request_xml=f"{d_from.isoformat()}..{d_to.isoformat()}",
            response_xml=f"[{len(xml_text or ''):,} bytes]",
            status="stored",
        )
        db.add(raw)
        db.flush()
        db.commit()

        window = []
        processed_local = 0
        for voucher in _iter_offline_vouchers(xml_text, parse_mode):
            window.append(voucher)
            if len(window) >= 250:
                _upsert_batches(window, raw.id, "Vouchers - Offline save", {"stage": "offline_import", "chunk": processed_local // 250})
                processed_local += len(window)
                window = []
        if window:
            _upsert_batches(window, raw.id, "Vouchers - Offline save", {"stage": "offline_import", "chunk": processed_local // 250})
            processed_local += len(window)
        run.total_records = max(run.total_records, processed_local)
        run.windows_done = processed_local
        db.commit()
        _set_stage(db, run, "offline_import", "success", note=f"Vouchers - Offline import complete ({processed_local:,})")
        return True

    def _run_enrich_stage() -> bool:
        if load_mode != "core_then_enrich" or total_processed <= 0:
            _set_stage(db, run, "enrich", "skipped", note="Vouchers - Enrichment not required in full mode")
            return True
        _set_stage(db, run, "enrich", "running", note="Vouchers - Enrichment started")
        try:
            xml_text = None
            if run.offline_source_id:
                source = db.query(SyncOfflineSource).filter(SyncOfflineSource.id == run.offline_source_id).first()
                if source:
                    xml_text = source.xml_content or ""
            if not xml_text:
                xml_text = connector.fetch_all_vouchers(
                    tally_company_name,
                    compact=False,
                    timeout=1200,
                    include_stock=stock_enabled,
                )

            raw = RawXmlStore(
                sync_run_id=run.id,
                company_id=company.id,
                request_type="enrich_all_dump_full",
                request_xml=f"{d_from.isoformat()}..{d_to.isoformat()}",
                response_xml=f"[{len(xml_text or ''):,} bytes]",
                status="stored",
            )
            db.add(raw)
            db.flush()
            db.commit()

            buf = []
            enriched = 0
            for voucher in _iter_offline_vouchers(xml_text, "full"):
                buf.append(voucher)
                if len(buf) >= 250:
                    _upsert_batches(buf, raw.id, "Vouchers - Enrich save", {"stage": "enrich", "chunk": enriched // 250})
                    enriched += len(buf)
                    buf = []
            if buf:
                _upsert_batches(buf, raw.id, "Vouchers - Enrich save", {"stage": "enrich", "chunk": enriched // 250})
                enriched += len(buf)
            _set_stage(db, run, "enrich", "success", note=f"Vouchers - Enrichment complete ({enriched:,})")
            return True
        except Exception as e:
            msg = f"enrich stage: {str(e)[:200]}"
            errors.append(msg)
            _set_stage(db, run, "enrich", "failed", fallback_reason=msg)
            return False

    run.fallback_reason = None
    db.commit()
    _run_offline_stage()

    _run_enrich_stage()
    if stock_enabled:
        try:
            _update_progress(db, run, "Vouchers - Rebuilding daily stock cache...")
            cache_rows = rebuild_daily_stock_movements_for_range(db, company.id, d_from, d_to)
            _update_progress(db, run, f"Vouchers - Daily stock cache ready ({cache_rows:,} rows)")
        except Exception as e:
            errors.append(f"StockCache: {str(e)[:200]}")
    else:
        _update_progress(db, run, "Vouchers - Stock cache skipped (stock disabled)")
    return total_processed, total_failed, errors


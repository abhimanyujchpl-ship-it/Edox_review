"""
Sync Engine — Orchestrates the sync process: fetches from Tally,
parses XML, stores raw responses, and upserts into PostgreSQL.
"""
from datetime import datetime, timezone, date
from decimal import Decimal
import hashlib
from sqlalchemy.orm import Session
from app.core.database import SessionLocal
from app.models.sync import SyncRun
from app.models.raw_xml import RawXmlStore
from app.models.company import Company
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
from app.services.tally_connector import TallyConnector
from app.services import xml_parser
import logging
import traceback

logger = logging.getLogger(__name__)

_COST_CENTRE_TXN_ENTITY_NAMES = {"bcivpl - tg"}
_COST_CENTRE_EXTRACTION_VERSION = "v1.0"
_COST_CENTRE_TOLERANCE = Decimal("1.00")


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

        run.status = "running"
        run.started_at = datetime.now(timezone.utc)
        db.commit()

        company = db.query(Company).filter(Company.id == run.company_id).first()
        if not company:
            run.status = "failed"
            run.error_summary = "Company not found"
            run.finished_at = datetime.now(timezone.utc)
            db.commit()
            return

        connector = TallyConnector(company.tally_host, company.tally_port)
        total_processed = 0
        total_failed = 0
        errors = []

        module = run.module or "all"

        # Pre-flight: verify company is loaded in TallyPrime
        load_check = connector.check_company_loaded(company.tally_company_name)
        if not load_check["loaded"]:
            err_msg = load_check["error"] or "Company not loaded in Tally"
            logger.warning(f"Company load check failed for {company.tally_company_name}: {err_msg}")
            run.status = "failed"
            run.error_summary = err_msg
            run.finished_at = datetime.now(timezone.utc)
            db.commit()
            return
        logger.info(f"Company loaded OK — {load_check['ledger_count']} ledgers found")

        # --- Masters ---
        if module in ("all", "masters"):
            total_processed, total_failed, errors = _sync_masters(
                db, connector, company, run, total_processed, total_failed, errors
            )

        # --- Vouchers ---
        if module in ("all", "vouchers"):
            total_processed, total_failed, errors = _sync_vouchers(
                db, connector, company, run, total_processed, total_failed, errors
            )

        run.records_processed = total_processed
        run.records_failed = total_failed
        run.error_summary = "; ".join(errors[:10]) if errors else None
        run.status = "success" if total_failed == 0 else "partial"
        run.finished_at = datetime.now(timezone.utc)
        db.commit()

    except Exception as e:
        logger.error(f"Sync run {sync_run_id} failed: {traceback.format_exc()}")
        try:
            run = db.query(SyncRun).filter(SyncRun.id == sync_run_id).first()
            if run:
                run.status = "failed"
                run.error_summary = str(e)[:1000]
                run.finished_at = datetime.now(timezone.utc)
                db.commit()
        except Exception:
            pass
    finally:
        db.close()


def _sync_masters(db, connector, company, run, total_processed, total_failed, errors):
    """Sync all master data types."""
    now = datetime.now(timezone.utc)

    # Ledgers
    try:
        raw_xml = connector.fetch_ledgers(company.tally_company_name)
        _save_raw_xml(db, company.id, run.id, "ledgers", "", raw_xml)
        items = xml_parser.parse_ledgers(raw_xml)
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
        db.commit()
        total_processed += len(items)
    except Exception as e:
        errors.append(f"Ledgers: {str(e)[:200]}")
        total_failed += 1
        db.rollback()

    # Stock Items
    try:
        raw_xml = connector.fetch_stock_items(company.tally_company_name)
        _save_raw_xml(db, company.id, run.id, "stock_items", "", raw_xml)
        items = xml_parser.parse_stock_items(raw_xml)
        for item in items:
            existing = db.query(StockItemMaster).filter(
                StockItemMaster.company_id == company.id,
                StockItemMaster.name == item["name"]
            ).first()
            if existing:
                for k, v in item.items():
                    if v is not None:
                        setattr(existing, k, v)
                existing.last_synced_at = now
            else:
                db.add(StockItemMaster(company_id=company.id, last_synced_at=now, **item))
        db.commit()
        total_processed += len(items)
    except Exception as e:
        errors.append(f"StockItems: {str(e)[:200]}")
        total_failed += 1
        db.rollback()

    # Groups
    try:
        raw_xml = connector.fetch_groups(company.tally_company_name)
        _save_raw_xml(db, company.id, run.id, "groups", "", raw_xml)
        items = xml_parser.parse_groups(raw_xml)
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
    except Exception as e:
        errors.append(f"Groups: {str(e)[:200]}")
        total_failed += 1
        db.rollback()

    # Voucher Types
    try:
        raw_xml = connector.fetch_voucher_types(company.tally_company_name)
        _save_raw_xml(db, company.id, run.id, "voucher_types", "", raw_xml)
        items = xml_parser.parse_voucher_types(raw_xml)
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
    try:
        raw_xml = connector.fetch_godowns(company.tally_company_name)
        _save_raw_xml(db, company.id, run.id, "godowns", "", raw_xml)
        items = xml_parser.parse_godowns(raw_xml)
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
    try:
        raw_xml = connector.fetch_cost_centres(company.tally_company_name)
        _save_raw_xml(db, company.id, run.id, "cost_centres", "", raw_xml)
        items = xml_parser.parse_cost_centres(raw_xml)
        category_names = set()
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
        total_processed += len(items) + len(category_names)
    except Exception as e:
        errors.append(f"CostCentres: {str(e)[:200]}")
        total_failed += 1
        db.rollback()

    # Units
    try:
        raw_xml = connector.fetch_units(company.tally_company_name)
        _save_raw_xml(db, company.id, run.id, "units", "", raw_xml)
        items = xml_parser.parse_units(raw_xml)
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

    return total_processed, total_failed, errors


def _month_chunks(from_date: str, to_date: str):
    """Yield (YYYYMMDD_start, YYYYMMDD_end, label) pairs for each calendar month in the range."""
    from datetime import date, timedelta
    import calendar

    try:
        start = date.fromisoformat(from_date)
    except ValueError:
        start = date(2000, 1, 1)
    try:
        end = date.fromisoformat(to_date)
    except ValueError:
        end = date.today()

    cur = date(start.year, start.month, 1)
    while cur <= end:
        last_day = calendar.monthrange(cur.year, cur.month)[1]
        chunk_start = max(cur, start)
        chunk_end = min(date(cur.year, cur.month, last_day), end)
        yield (
            chunk_start.strftime("%Y%m%d"),
            chunk_end.strftime("%Y%m%d"),
            f"{cur.strftime('%b %Y')}",
        )
        # Advance to next month
        if cur.month == 12:
            cur = date(cur.year + 1, 1, 1)
        else:
            cur = date(cur.year, cur.month + 1, 1)


def _week_chunks(from_date: str, to_date: str):
    """Yield (YYYYMMDD_start, YYYYMMDD_end, label) pairs for ~7-day windows."""
    from datetime import date, timedelta

    try:
        start = date.fromisoformat(from_date)
    except ValueError:
        start = date(2000, 1, 1)
    try:
        end = date.fromisoformat(to_date)
    except ValueError:
        end = date.today()

    cur = start
    while cur <= end:
        chunk_end = min(cur + timedelta(days=6), end)
        yield (
            cur.strftime("%Y%m%d"),
            chunk_end.strftime("%Y%m%d"),
            f"{cur.strftime('%d %b')}–{chunk_end.strftime('%d %b %Y')}",
        )
        cur = chunk_end + timedelta(days=1)


def _upsert_vouchers_from_parsed(
    db,
    vouchers,
    company,
    run,
    raw_id,
    enable_cost_centre_txn: bool = False,
):
    """Insert/update parsed vouchers into the DB. Returns (processed, failed, errors)."""
    processed = 0
    failed = 0
    errors = []

    for v_data in vouchers:
        try:
            h = v_data["header"]
            voucher_date = _parse_tally_date(h.get("voucher_date", ""))
            effective_date = _parse_tally_date(h.get("effective_date", "")) if h.get("effective_date") else None

            # Check for existing voucher by GUID
            existing = None
            if h.get("tally_guid"):
                existing = db.query(VoucherHeader).filter(
                    VoucherHeader.company_id == company.id,
                    VoucherHeader.tally_guid == h["tally_guid"]
                ).first()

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
            for il in v_data.get("inventory_lines", []):
                db.add(VoucherInventoryLine(voucher_id=voucher_id, **il))
            for tl in v_data.get("tax_lines", []):
                db.add(VoucherTaxLine(voucher_id=voucher_id, **tl))

            processed += 1

        except Exception as e:
            failed += 1
            errors.append(f"Voucher: {str(e)[:150]}")
            db.rollback()

    db.commit()
    return processed, failed, errors


def _sync_vouchers(db, connector, company, run, total_processed, total_failed, errors):
    """Sync voucher data by fetching ALL vouchers at once and filtering by date in Python.

    TDL Collection date filters ($$ISBETWEEN) are broken on some Tally
    installations — they return 0 vouchers despite data existing.  To work
    reliably across all environments we fetch every voucher without filters,
    then apply the date range in Python.

    This is fast (~30-60s for 28K vouchers / 33 MB) because TDL Collection
    skips report computation.
    """
    from_date = run.date_from or company.sync_from_date or "2000-01-01"
    to_date = run.date_to or datetime.now().strftime("%Y-%m-%d")

    # Convert to date objects for comparison
    try:
        filter_start = date.fromisoformat(from_date)
    except ValueError:
        filter_start = date(2000, 1, 1)
    try:
        filter_end = date.fromisoformat(to_date)
    except ValueError:
        filter_end = date.today()

    cost_centre_txn_enabled = _is_cost_centre_txn_enabled(company)
    logger.info(
        "Fetching ALL vouchers for company %s, will filter %s to %s in Python (cost-centre txn extraction: %s)",
        company.id,
        from_date,
        to_date,
        "enabled" if cost_centre_txn_enabled else "disabled",
    )

    run.total_records = 1  # single fetch
    db.commit()

    try:
        raw_xml = connector.fetch_all_vouchers(company.tally_company_name)
        xml_size = len(raw_xml)
        all_vouchers = xml_parser.parse_vouchers(raw_xml)
        total_count = len(all_vouchers)
        logger.info(f"  Fetched {total_count} total vouchers ({xml_size:,} bytes)")

        # Filter by date in Python
        filtered = []
        for v in all_vouchers:
            v_date = _parse_tally_date(v["header"].get("voucher_date", ""))
            if v_date and filter_start <= v_date <= filter_end:
                filtered.append(v)

        logger.info(f"  Filtered to {len(filtered)} vouchers in date range {from_date} to {to_date}")

        # Compact audit record
        raw = RawXmlStore(
            sync_run_id=run.id,
            company_id=company.id,
            request_type=f"vouchers_{from_date}_to_{to_date}",
            request_xml=f"All vouchers, filtered {from_date} to {to_date}",
            response_xml=f"[{xml_size:,} bytes, {total_count} total, {len(filtered)} in range]",
            status="stored",
        )
        db.add(raw)
        db.flush()
        raw_id = raw.id
        db.commit()

        # Upsert in batches of 500 to avoid huge transactions
        BATCH = 500
        for i in range(0, len(filtered), BATCH):
            batch = filtered[i:i + BATCH]
            p, f, errs = _upsert_vouchers_from_parsed(
                db,
                batch,
                company,
                run,
                raw_id,
                enable_cost_centre_txn=cost_centre_txn_enabled,
            )
            total_processed += p
            total_failed += f
            errors.extend(errs)

            # Update progress after each batch
            run.records_processed = total_processed
            run.records_failed = total_failed
            db.commit()
            logger.info(f"  Batch {i // BATCH + 1}: {p} upserted, {f} failed (total: {total_processed})")

    except (ConnectionError, TimeoutError) as e:
        msg = f"Vouchers fetch all: {str(e)[:200]}"
        errors.append(msg)
        total_failed += 1
        logger.warning(msg)
        db.rollback()

    except Exception as e:
        msg = f"Vouchers: {str(e)[:200]}"
        errors.append(msg)
        total_failed += 1
        logger.warning(msg)
        db.rollback()

    return total_processed, total_failed, errors


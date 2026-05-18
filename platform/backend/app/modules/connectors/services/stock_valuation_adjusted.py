from __future__ import annotations

import hashlib
import json
from collections import Counter, defaultdict
from dataclasses import dataclass
from datetime import date, datetime, timezone
from decimal import Decimal
from typing import Any

from sqlalchemy.exc import ProgrammingError
from sqlalchemy.orm import Session

from app.models.masters import StockItemMaster
from app.models.stock_value_adjustment import (
    StockValueAdjustmentAllocation,
    StockValueAdjustmentTag,
)
from app.models.voucher import VoucherHeader, VoucherInventoryLine
from app.modules.connectors.services.stock_reconciliation import (
    METHOD_LABELS,
    METHOD_SEQUENCE,
    MovementRow,
    ValuationSummary,
    _as_float,
    _build_explain_formula_lines,
    _build_method_summary,
    _classify_direction,
    _exclude_exact_match_stock_journal_qty_pairs,
    _financial_year_start,
    _godown_opening_map_from_extra,
    _include_value_only_movement,
    _is_stock_affecting_voucher,
    _is_zero_valuation_row,
    _items_with_nonzero_amount_movement,
    _line_direction_from_extra,
    _net_reversal_pairs,
    _net_same_voucher_item_godown_stock_journal_moves,
    _normalize,
    _normalize_method,
    _parse_date,
    _safe_rate,
    _serialize_summary,
    _to_decimal,
    _value_only_direction,
    ZERO,
)


_CANDIDATE_KIND_VALUE_ONLY = "value_only"
_CANDIDATE_KIND_PURCHASE = "purchase"

_TAG_STATUS_MATCHED = "matched"
_TAG_STATUS_MISSING_AFTER_REFRESH = "missing_after_refresh"
_TAG_STATUS_MISSING_TARGET = "missing_target"
_TAG_STATUS_AMBIGUOUS = "ambiguous"


@dataclass
class CandidateLine:
    line_id: int
    voucher_id: int
    voucher_date: date
    voucher_type: str
    voucher_number: str | None
    party_name: str | None
    narration: str | None
    item_name: str
    item_key: str
    godown: str
    godown_key: str
    qty: Decimal
    amount: Decimal
    direction: str
    source: str
    signature: dict[str, Any]
    signature_hash: str


def _decimal_string(value: Decimal, places: str) -> str:
    return str(value.quantize(Decimal(places)))


def _signature_hash(payload: dict[str, Any]) -> str:
    encoded = json.dumps(payload, sort_keys=True, separators=(",", ":")).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def _signature_voucher_date(signature: dict[str, Any] | None) -> date | None:
    if not isinstance(signature, dict):
        return None
    raw = signature.get("voucher_date")
    if not raw:
        return None
    try:
        return _parse_date(str(raw))
    except Exception:
        return None


def _is_purchase_inward_voucher(voucher_type: str | None, direction: str, qty: Decimal) -> bool:
    if qty <= ZERO or direction != "in":
        return False
    vt = _normalize(voucher_type)
    if "purchase" not in vt:
        return False
    if "return" in vt or "order" in vt or "proforma" in vt:
        return False
    return True


def _candidate_signature_payload(
    *,
    kind: str,
    voucher_date: date,
    voucher_type: str | None,
    voucher_number: str | None,
    item_key: str,
    godown_key: str,
    direction: str,
    qty_abs: Decimal,
    amount_abs: Decimal,
    source: str,
    occurrence: int,
) -> dict[str, Any]:
    return {
        "kind": kind,
        "voucher_date": voucher_date.isoformat(),
        "voucher_type_norm": _normalize(voucher_type),
        "voucher_number_norm": _normalize(voucher_number),
        "item_norm": item_key,
        "godown_norm": godown_key,
        "direction": direction,
        "qty_abs": _decimal_string(abs(qty_abs), "0.001"),
        "amount_abs": _decimal_string(abs(amount_abs), "0.01"),
        "source_norm": source,
        "occurrence": occurrence,
    }


def _build_candidate_line(
    *,
    kind: str,
    line_id: int,
    voucher_id: int,
    voucher_date: date,
    voucher_type: str | None,
    voucher_number: str | None,
    party_name: str | None,
    narration: str | None,
    item_name: str,
    item_key: str,
    godown_name: str,
    godown_key: str,
    qty: Decimal,
    amount: Decimal,
    direction: str,
    source_norm: str,
    occurrence: int,
) -> CandidateLine:
    payload = _candidate_signature_payload(
        kind=kind,
        voucher_date=voucher_date,
        voucher_type=voucher_type,
        voucher_number=voucher_number,
        item_key=item_key,
        godown_key=godown_key,
        direction=direction,
        qty_abs=abs(qty),
        amount_abs=abs(amount),
        source=source_norm,
        occurrence=occurrence,
    )
    return CandidateLine(
        line_id=line_id,
        voucher_id=voucher_id,
        voucher_date=voucher_date,
        voucher_type=str(voucher_type or ""),
        voucher_number=voucher_number,
        party_name=party_name,
        narration=narration,
        item_name=item_name,
        item_key=item_key,
        godown=godown_name,
        godown_key=godown_key,
        qty=qty,
        amount=amount,
        direction=direction,
        source=source_norm,
        signature=payload,
        signature_hash=_signature_hash(payload),
    )


def _serialize_candidate_line(
    line: CandidateLine,
    *,
    allocated_value: Decimal = ZERO,
    mode: str | None = None,
    tag_id: int | None = None,
    tag_status: str | None = None,
) -> dict[str, Any]:
    amount_abs = abs(line.amount)
    unallocated = amount_abs - allocated_value
    if unallocated < ZERO:
        unallocated = ZERO
    return {
        "line_id": line.line_id,
        "signature_hash": line.signature_hash,
        "signature": line.signature,
        "voucher_id": line.voucher_id,
        "voucher_date": line.voucher_date.isoformat(),
        "voucher_type": line.voucher_type,
        "voucher_number": line.voucher_number,
        "party_name": line.party_name,
        "narration": line.narration,
        "item_name": line.item_name,
        "godown": line.godown,
        "qty": _as_float(line.qty, 3),
        "amount": _as_float(line.amount),
        "direction": line.direction,
        "source": line.source,
        "allocated_value": _as_float(allocated_value),
        "unallocated_value": _as_float(unallocated),
        "allocation_mode": mode,
        "tag_id": tag_id,
        "tag_match_status": tag_status,
    }


def _load_rows_for_company(
    db: Session,
    company_id: int,
    *,
    start_date: date | None = None,
    end_date: date | None = None,
) -> list[tuple[Any, ...]]:
    q = (
        db.query(
            VoucherInventoryLine.id,
            VoucherHeader.id,
            VoucherHeader.voucher_date,
            VoucherHeader.voucher_type,
            VoucherHeader.voucher_number,
            VoucherHeader.party_name,
            VoucherHeader.narration,
            VoucherInventoryLine.item_name,
            VoucherInventoryLine.godown,
            VoucherInventoryLine.quantity,
            VoucherInventoryLine.rate,
            VoucherInventoryLine.amount,
            VoucherInventoryLine.extra,
        )
        .join(VoucherInventoryLine, VoucherInventoryLine.voucher_id == VoucherHeader.id)
        .filter(VoucherHeader.company_id == company_id)
        .filter(VoucherHeader.is_cancelled == False)
        .filter(VoucherHeader.is_optional == False)
    )
    if start_date is not None:
        q = q.filter(VoucherHeader.voucher_date >= start_date)
    if end_date is not None:
        q = q.filter(VoucherHeader.voucher_date <= end_date)
    return q.order_by(VoucherHeader.voucher_date.asc(), VoucherHeader.id.asc(), VoucherInventoryLine.id.asc()).all()


def _collect_candidates(
    db: Session,
    company_id: int,
    *,
    start_date: date,
    end_date: date,
    godown: str | None = None,
    item_search: str | None = None,
) -> tuple[list[CandidateLine], list[CandidateLine]]:
    godown_filter_norm = _normalize(godown)
    item_filter_norm = _normalize(item_search)
    rows = _load_rows_for_company(db, company_id, start_date=start_date, end_date=end_date)

    occurrence_map: dict[tuple[Any, ...], int] = defaultdict(int)
    value_only_lines: list[CandidateLine] = []
    purchase_lines: list[CandidateLine] = []

    for (
        line_id,
        voucher_id,
        voucher_date,
        voucher_type,
        voucher_number,
        party_name,
        narration,
        item_name,
        row_godown,
        quantity,
        _rate,
        amount,
        line_extra,
    ) in rows:
        if not _is_stock_affecting_voucher(voucher_type):
            continue
        if not item_name:
            continue
        item_key = _normalize(item_name)
        if item_filter_norm and item_filter_norm not in item_key:
            continue

        godown_name = (str(row_godown or "").strip() or "Main Location")
        godown_key = _normalize(godown_name)
        if godown_filter_norm and godown_filter_norm not in godown_key:
            continue

        qty = _to_decimal(quantity)
        amt = _to_decimal(amount)
        if qty == ZERO and amt == ZERO:
            continue

        extra_direction = _line_direction_from_extra(line_extra)
        direction = extra_direction or _classify_direction(voucher_type, qty, amt)
        if qty == ZERO:
            direction = _value_only_direction(voucher_type, direction)
        source_norm = _normalize(line_extra.get("source") if isinstance(line_extra, dict) else None)

        if qty == ZERO:
            if not _include_value_only_movement(voucher_type, line_extra):
                continue
            if direction != "in":
                continue
            kind = _CANDIDATE_KIND_VALUE_ONLY
            occ_key = (
                voucher_id,
                kind,
                item_key,
                godown_key,
                direction,
                _decimal_string(abs(qty), "0.001"),
                _decimal_string(abs(amt), "0.01"),
                source_norm,
            )
            occurrence_map[occ_key] += 1
            value_only_lines.append(
                _build_candidate_line(
                    kind=kind,
                    line_id=int(line_id),
                    voucher_id=int(voucher_id),
                    voucher_date=voucher_date,
                    voucher_type=voucher_type,
                    voucher_number=voucher_number,
                    party_name=party_name,
                    narration=narration,
                    item_name=str(item_name),
                    item_key=item_key,
                    godown_name=godown_name,
                    godown_key=godown_key,
                    qty=qty,
                    amount=amt,
                    direction=direction,
                    source_norm=source_norm,
                    occurrence=occurrence_map[occ_key],
                )
            )
            continue

        if not _is_purchase_inward_voucher(voucher_type, direction, abs(qty)):
            continue
        kind = _CANDIDATE_KIND_PURCHASE
        occ_key = (
            voucher_id,
            kind,
            item_key,
            godown_key,
            direction,
            _decimal_string(abs(qty), "0.001"),
            _decimal_string(abs(amt), "0.01"),
            source_norm,
        )
        occurrence_map[occ_key] += 1
        purchase_lines.append(
            _build_candidate_line(
                kind=kind,
                line_id=int(line_id),
                voucher_id=int(voucher_id),
                voucher_date=voucher_date,
                voucher_type=voucher_type,
                voucher_number=voucher_number,
                party_name=party_name,
                narration=narration,
                item_name=str(item_name),
                item_key=item_key,
                godown_name=godown_name,
                godown_key=godown_key,
                qty=abs(qty),
                amount=abs(amt),
                direction=direction,
                source_norm=source_norm,
                occurrence=occurrence_map[occ_key],
            )
        )

    return value_only_lines, purchase_lines


def _allocations_for_company(db: Session, company_id: int, *, active_only: bool = True) -> list[StockValueAdjustmentAllocation]:
    q = db.query(StockValueAdjustmentAllocation).filter(StockValueAdjustmentAllocation.company_id == company_id)
    if active_only:
        q = q.filter(StockValueAdjustmentAllocation.is_active == True)
    try:
        return q.order_by(StockValueAdjustmentAllocation.id.asc()).all()
    except ProgrammingError as exc:
        db.rollback()
        if "stock_value_adjustment_allocations" in str(exc):
            return []
        raise


def _tags_for_company(db: Session, company_id: int, *, active_only: bool = True) -> list[StockValueAdjustmentTag]:
    q = db.query(StockValueAdjustmentTag).filter(StockValueAdjustmentTag.company_id == company_id)
    if active_only:
        q = q.filter(StockValueAdjustmentTag.is_active == True)
    try:
        return q.order_by(StockValueAdjustmentTag.id.asc()).all()
    except ProgrammingError as exc:
        db.rollback()
        if "stock_value_adjustment_tags" in str(exc):
            return []
        raise


def _upsert_tag_for_source(
    db: Session,
    *,
    company_id: int,
    source_signature_hash: str,
    source_signature: dict[str, Any],
    mode: str,
    notes: str | None,
    user_name: str | None,
) -> StockValueAdjustmentTag:
    existing = (
        db.query(StockValueAdjustmentTag)
        .filter(StockValueAdjustmentTag.company_id == company_id)
        .filter(StockValueAdjustmentTag.source_signature_hash == source_signature_hash)
        .order_by(StockValueAdjustmentTag.id.asc())
        .first()
    )
    if existing is None:
        row = StockValueAdjustmentTag(
            company_id=company_id,
            source_signature_hash=source_signature_hash,
            source_signature=source_signature,
            mode=mode or "manual",
            is_active=True,
            notes=notes or None,
            created_by=user_name,
            updated_by=user_name,
            last_matched_status=_TAG_STATUS_MATCHED,
        )
        db.add(row)
        db.flush()
        return row

    changed = False
    if not existing.is_active:
        existing.is_active = True
        changed = True
    if mode == "manual" and existing.mode != "manual":
        existing.mode = "manual"
        changed = True
    elif not existing.mode:
        existing.mode = mode or "manual"
        changed = True
    if notes:
        existing.notes = notes
        changed = True
    if source_signature and existing.source_signature != source_signature:
        existing.source_signature = source_signature
        changed = True
    if changed:
        existing.updated_by = user_name
        db.flush()
    return existing


def _ensure_tag_links_for_allocations(
    db: Session,
    *,
    company_id: int,
    allocations: list[StockValueAdjustmentAllocation],
    commit: bool,
) -> dict[str, StockValueAdjustmentTag]:
    if not allocations:
        return {}
    try:
        tags_all = _tags_for_company(db, company_id, active_only=False)
        tags_by_hash: dict[str, StockValueAdjustmentTag] = {}
        for tag in tags_all:
            # Prefer active row if duplicates exist.
            if tag.source_signature_hash not in tags_by_hash or (tag.is_active and not tags_by_hash[tag.source_signature_hash].is_active):
                tags_by_hash[tag.source_signature_hash] = tag

        changed = False
        for alloc in allocations:
            tag = tags_by_hash.get(alloc.source_signature_hash)
            if tag is None:
                tag = StockValueAdjustmentTag(
                    company_id=company_id,
                    source_signature_hash=alloc.source_signature_hash,
                    source_signature=alloc.source_signature or {},
                    mode=(alloc.mode or "manual"),
                    is_active=bool(alloc.is_active),
                    notes=alloc.notes,
                    created_by=alloc.created_by,
                    updated_by=alloc.updated_by,
                    last_matched_status=_TAG_STATUS_MATCHED,
                )
                db.add(tag)
                db.flush()
                tags_by_hash[alloc.source_signature_hash] = tag
                changed = True
            elif alloc.mode == "manual" and tag.mode != "manual":
                tag.mode = "manual"
                changed = True

            if alloc.tag_id != tag.id:
                alloc.tag_id = tag.id
                changed = True
        if changed:
            if commit:
                db.commit()
            else:
                db.flush()
        return tags_by_hash
    except ProgrammingError as exc:
        db.rollback()
        if "stock_value_adjustment_tags" in str(exc):
            return {}
        raise


def _build_signature_counts_for_hashes(
    db: Session,
    company_id: int,
    *,
    source_hashes: set[str],
    target_hashes: set[str],
    start_date: date | None = None,
    end_date: date | None = None,
) -> Counter[str]:
    counts: Counter[str] = Counter()
    if not source_hashes and not target_hashes:
        return counts

    rows = _load_rows_for_company(db, company_id, start_date=start_date, end_date=end_date)
    occurrence_map: dict[tuple[Any, ...], int] = defaultdict(int)
    for (
        _line_id,
        voucher_id,
        voucher_date,
        voucher_type,
        voucher_number,
        _party_name,
        _narration,
        item_name,
        row_godown,
        quantity,
        _rate,
        amount,
        line_extra,
    ) in rows:
        if not _is_stock_affecting_voucher(voucher_type):
            continue
        if not item_name:
            continue
        qty = _to_decimal(quantity)
        amt = _to_decimal(amount)
        if qty == ZERO and amt == ZERO:
            continue

        item_key = _normalize(item_name)
        godown_key = _normalize((str(row_godown or "").strip() or "Main Location"))
        extra_direction = _line_direction_from_extra(line_extra)
        direction = extra_direction or _classify_direction(voucher_type, qty, amt)
        if qty == ZERO:
            direction = _value_only_direction(voucher_type, direction)
        source_norm = _normalize(line_extra.get("source") if isinstance(line_extra, dict) else None)

        kind: str | None = None
        candidate_qty = qty
        candidate_amount = amt
        if qty == ZERO and _include_value_only_movement(voucher_type, line_extra) and direction == "in":
            kind = _CANDIDATE_KIND_VALUE_ONLY
        elif _is_purchase_inward_voucher(voucher_type, direction, abs(qty)):
            kind = _CANDIDATE_KIND_PURCHASE
            candidate_qty = abs(qty)
            candidate_amount = abs(amt)
        if kind is None:
            continue

        occ_key = (
            voucher_id,
            kind,
            item_key,
            godown_key,
            direction,
            _decimal_string(abs(candidate_qty), "0.001"),
            _decimal_string(abs(candidate_amount), "0.01"),
            source_norm,
        )
        occurrence_map[occ_key] += 1
        payload = _candidate_signature_payload(
            kind=kind,
            voucher_date=voucher_date,
            voucher_type=voucher_type,
            voucher_number=voucher_number,
            item_key=item_key,
            godown_key=godown_key,
            direction=direction,
            qty_abs=abs(candidate_qty),
            amount_abs=abs(candidate_amount),
            source=source_norm,
            occurrence=occurrence_map[occ_key],
        )
        signature_hash = _signature_hash(payload)
        if kind == _CANDIDATE_KIND_VALUE_ONLY and signature_hash in source_hashes:
            counts[signature_hash] += 1
        elif kind == _CANDIDATE_KIND_PURCHASE and signature_hash in target_hashes:
            counts[signature_hash] += 1
    return counts


def rebuild_stock_value_adjustment_tag_links(
    db: Session,
    company_id: int,
    *,
    date_from: str | date | None = None,
    date_to: str | date | None = None,
    user_name: str | None = None,
) -> dict[str, Any]:
    start_date = _parse_date(date_from) if date_from is not None else None
    end_date = _parse_date(date_to) if date_to is not None else None
    if start_date is not None and end_date is not None and end_date < start_date:
        start_date, end_date = end_date, start_date

    allocations = _allocations_for_company(db, company_id, active_only=True)
    if not allocations:
        return {
            "meta": {
                "date_from": start_date.isoformat() if start_date else None,
                "date_to": end_date.isoformat() if end_date else None,
            },
            "summary": {
                "active_allocations": 0,
                "tags_total": 0,
                "matched": 0,
                "missing_after_refresh": 0,
                "missing_target": 0,
                "ambiguous": 0,
            },
        }

    scoped_allocations = allocations
    if start_date is not None or end_date is not None:
        scoped: list[StockValueAdjustmentAllocation] = []
        for row in allocations:
            sig_date = _signature_voucher_date(row.source_signature)
            if start_date is not None and (sig_date is None or sig_date < start_date):
                continue
            if end_date is not None and (sig_date is None or sig_date > end_date):
                continue
            scoped.append(row)
        scoped_allocations = scoped

    if not scoped_allocations:
        return {
            "meta": {
                "date_from": start_date.isoformat() if start_date else None,
                "date_to": end_date.isoformat() if end_date else None,
            },
            "summary": {
                "active_allocations": 0,
                "tags_total": 0,
                "matched": 0,
                "missing_after_refresh": 0,
                "missing_target": 0,
                "ambiguous": 0,
            },
        }

    tags_by_source_hash = _ensure_tag_links_for_allocations(
        db,
        company_id=company_id,
        allocations=scoped_allocations,
        commit=True,
    )
    scoped_source_hashes = {row.source_signature_hash for row in scoped_allocations}
    if scoped_source_hashes:
        tags_by_source_hash = {k: v for k, v in tags_by_source_hash.items() if k in scoped_source_hashes}
    if not tags_by_source_hash:
        db.rollback()
        return {
            "meta": {
                "date_from": start_date.isoformat() if start_date else None,
                "date_to": end_date.isoformat() if end_date else None,
            },
            "summary": {
                "active_allocations": len(scoped_allocations),
                "tags_total": 0,
                "matched": 0,
                "missing_after_refresh": 0,
                "missing_target": 0,
                "ambiguous": 0,
            },
        }

    source_hashes = set(tags_by_source_hash.keys())
    target_hashes = {row.target_signature_hash for row in scoped_allocations}
    signature_counts = _build_signature_counts_for_hashes(
        db,
        company_id,
        source_hashes=source_hashes,
        target_hashes=target_hashes,
        start_date=start_date,
        end_date=end_date,
    )
    allocations_by_source: dict[str, list[StockValueAdjustmentAllocation]] = defaultdict(list)
    for row in scoped_allocations:
        allocations_by_source[row.source_signature_hash].append(row)

    now = datetime.now(timezone.utc)
    status_counter: Counter[str] = Counter()
    changed = False
    for source_hash, tag in tags_by_source_hash.items():
        source_count = int(signature_counts.get(source_hash, 0))
        if source_count <= 0:
            status = _TAG_STATUS_MISSING_AFTER_REFRESH
        elif source_count > 1:
            status = _TAG_STATUS_AMBIGUOUS
        else:
            linked = allocations_by_source.get(source_hash, [])
            target_counts = [int(signature_counts.get(row.target_signature_hash, 0)) for row in linked]
            if any(count <= 0 for count in target_counts):
                status = _TAG_STATUS_MISSING_TARGET
            elif any(count > 1 for count in target_counts):
                status = _TAG_STATUS_AMBIGUOUS
            else:
                status = _TAG_STATUS_MATCHED

        status_counter[status] += 1
        if tag.last_matched_status != status:
            tag.last_matched_status = status
            changed = True
        tag.last_matched_at = now
        if user_name:
            tag.updated_by = user_name
        changed = True

    if changed:
        db.commit()

    return {
        "meta": {
            "date_from": start_date.isoformat() if start_date else None,
            "date_to": end_date.isoformat() if end_date else None,
        },
        "summary": {
            "active_allocations": len(scoped_allocations),
            "tags_total": len(tags_by_source_hash),
            "matched": int(status_counter.get(_TAG_STATUS_MATCHED, 0)),
            "missing_after_refresh": int(status_counter.get(_TAG_STATUS_MISSING_AFTER_REFRESH, 0)),
            "missing_target": int(status_counter.get(_TAG_STATUS_MISSING_TARGET, 0)),
            "ambiguous": int(status_counter.get(_TAG_STATUS_AMBIGUOUS, 0)),
        },
    }


def list_stock_value_adjustment_allocations(
    db: Session,
    company_id: int,
    *,
    active_only: bool = True,
) -> list[dict[str, Any]]:
    allocations = _allocations_for_company(db, company_id, active_only=active_only)
    tags_by_source_hash = _ensure_tag_links_for_allocations(
        db,
        company_id=company_id,
        allocations=allocations,
        commit=True,
    )
    out: list[dict[str, Any]] = []
    for row in allocations:
        tag = tags_by_source_hash.get(row.source_signature_hash)
        out.append(
            {
                "id": row.id,
                "company_id": row.company_id,
                "tag_id": (row.tag_id or (tag.id if tag else None)),
                "source_signature_hash": row.source_signature_hash,
                "source_signature": row.source_signature,
                "target_signature_hash": row.target_signature_hash,
                "target_signature": row.target_signature,
                "allocation_value": _as_float(_to_decimal(row.allocation_value)),
                "mode": row.mode,
                "tag_match_status": tag.last_matched_status if tag else None,
                "last_matched_at": tag.last_matched_at.isoformat() if tag and tag.last_matched_at else None,
                "is_active": bool(row.is_active),
                "notes": row.notes,
                "created_by": row.created_by,
                "updated_by": row.updated_by,
                "created_at": row.created_at.isoformat() if row.created_at else None,
                "updated_at": row.updated_at.isoformat() if row.updated_at else None,
            }
        )
    return out


def collect_stock_value_adjustment_candidates(
    db: Session,
    company_id: int,
    date_from: str | date,
    date_to: str | date,
    *,
    godown: str | None = None,
    item_search: str | None = None,
) -> dict[str, Any]:
    start_date = _parse_date(date_from)
    end_date = _parse_date(date_to)
    if end_date < start_date:
        start_date, end_date = end_date, start_date

    value_only_lines, purchase_lines = _collect_candidates(
        db,
        company_id,
        start_date=start_date,
        end_date=end_date,
        godown=godown,
        item_search=item_search,
    )
    allocations = _allocations_for_company(db, company_id, active_only=True)
    value_hashes = {line.signature_hash for line in value_only_lines}
    scoped_allocations = [row for row in allocations if row.source_signature_hash in value_hashes]
    tags_by_source_hash = _ensure_tag_links_for_allocations(
        db,
        company_id=company_id,
        allocations=scoped_allocations,
        commit=False,
    )
    scoped_source_hashes = {row.source_signature_hash for row in scoped_allocations}
    if scoped_source_hashes:
        tags_by_source_hash = {k: v for k, v in tags_by_source_hash.items() if k in scoped_source_hashes}
    else:
        tags_by_source_hash = {}
    source_alloc_sum: dict[str, Decimal] = defaultdict(lambda: ZERO)
    source_mode: dict[str, str] = {}
    source_tag_status: dict[str, str] = {}
    source_tag_id: dict[str, int] = {}
    purchase_alloc_sum: dict[str, Decimal] = defaultdict(lambda: ZERO)

    for row in scoped_allocations:
        value = _to_decimal(row.allocation_value)
        source_alloc_sum[row.source_signature_hash] += value
        purchase_alloc_sum[row.target_signature_hash] += value
        tag = tags_by_source_hash.get(row.source_signature_hash)
        if row.source_signature_hash not in source_mode:
            source_mode[row.source_signature_hash] = row.mode or (tag.mode if tag else "manual")
        if tag and row.source_signature_hash not in source_tag_status:
            source_tag_status[row.source_signature_hash] = tag.last_matched_status or _TAG_STATUS_MATCHED
            source_tag_id[row.source_signature_hash] = int(tag.id)

    value_rows = [
        _serialize_candidate_line(
            line,
            allocated_value=source_alloc_sum.get(line.signature_hash, ZERO),
            mode=source_mode.get(line.signature_hash),
            tag_id=source_tag_id.get(line.signature_hash),
            tag_status=source_tag_status.get(line.signature_hash),
        )
        for line in value_only_lines
    ]
    purchase_rows = [
        {
            **_serialize_candidate_line(
                line,
                allocated_value=purchase_alloc_sum.get(line.signature_hash, ZERO),
            ),
            "adjusted_purchase_value": _as_float(abs(line.amount) + purchase_alloc_sum.get(line.signature_hash, ZERO)),
        }
        for line in purchase_lines
    ]

    return {
        "meta": {
            "date_from": start_date.isoformat(),
            "date_to": end_date.isoformat(),
            "godown": godown or "",
            "item_search": item_search or "",
        },
        "counts": {
            "value_without_qty_rows": len(value_rows),
            "purchase_rows": len(purchase_rows),
            "active_allocations": len(scoped_allocations),
            "value_rows_with_allocation": sum(1 for row in value_rows if _to_decimal(row.get("allocated_value")) > ZERO),
            "value_rows_without_allocation": sum(1 for row in value_rows if _to_decimal(row.get("allocated_value")) <= ZERO),
            "tags_unresolved": sum(
                1
                for tag in tags_by_source_hash.values()
                if tag.last_matched_status and tag.last_matched_status != _TAG_STATUS_MATCHED
            ),
        },
        "value_without_qty_rows": value_rows,
        "purchase_rows": purchase_rows,
        "allocations": [
            {
                "id": row.id,
                "tag_id": (row.tag_id or (tags_by_source_hash[row.source_signature_hash].id if row.source_signature_hash in tags_by_source_hash else None)),
                "source_signature_hash": row.source_signature_hash,
                "source_signature": row.source_signature,
                "target_signature_hash": row.target_signature_hash,
                "target_signature": row.target_signature,
                "allocation_value": _as_float(_to_decimal(row.allocation_value)),
                "mode": row.mode,
                "tag_match_status": tags_by_source_hash[row.source_signature_hash].last_matched_status if row.source_signature_hash in tags_by_source_hash else None,
                "last_matched_at": (
                    tags_by_source_hash[row.source_signature_hash].last_matched_at.isoformat()
                    if row.source_signature_hash in tags_by_source_hash and tags_by_source_hash[row.source_signature_hash].last_matched_at
                    else None
                ),
                "notes": row.notes,
            }
            for row in scoped_allocations
        ],
    }


def list_unallocated_value_only_vouchers(
    db: Session,
    company_id: int,
    date_from: str | date,
    date_to: str | date,
    *,
    item_name: str,
    godown: str | None = None,
) -> dict[str, Any]:
    item_key = _normalize(item_name)
    if not item_key:
        raise ValueError("item_name is required")
    start_date = _parse_date(date_from)
    end_date = _parse_date(date_to)
    if end_date < start_date:
        start_date, end_date = end_date, start_date

    value_only_lines, _purchase_lines = _collect_candidates(
        db,
        company_id,
        start_date=start_date,
        end_date=end_date,
        godown=godown,
        item_search=item_name,
    )
    godown_norm = _normalize(godown)
    scoped_lines = [
        line
        for line in value_only_lines
        if line.item_key == item_key and (not godown_norm or line.godown_key == godown_norm)
    ]

    allocations = _allocations_for_company(db, company_id, active_only=True)
    source_hashes = {line.signature_hash for line in scoped_lines}
    source_alloc_sum: dict[str, Decimal] = defaultdict(lambda: ZERO)
    for row in allocations:
        if row.source_signature_hash in source_hashes:
            source_alloc_sum[row.source_signature_hash] += _to_decimal(row.allocation_value)

    out_rows: list[dict[str, Any]] = []
    total_value = ZERO
    total_allocated = ZERO
    total_unallocated = ZERO
    for line in sorted(scoped_lines, key=lambda r: (r.voucher_date, r.voucher_number or "", r.line_id)):
        base_value = abs(line.amount)
        allocated = source_alloc_sum.get(line.signature_hash, ZERO)
        if allocated < ZERO:
            allocated = ZERO
        if allocated > base_value:
            allocated = base_value
        unallocated = base_value - allocated
        if unallocated <= ZERO:
            continue
        total_value += base_value
        total_allocated += allocated
        total_unallocated += unallocated
        out_rows.append(
            {
                "voucher_id": line.voucher_id,
                "voucher_date": line.voucher_date.isoformat(),
                "voucher_type": line.voucher_type,
                "voucher_number": line.voucher_number,
                "party_name": line.party_name,
                "narration": line.narration,
                "item_name": line.item_name,
                "godown": line.godown,
                "value_only_amount": _as_float(base_value),
                "allocated_amount": _as_float(allocated),
                "unallocated_amount": _as_float(unallocated),
                "signature_hash": line.signature_hash,
            }
        )

    return {
        "meta": {
            "company_id": company_id,
            "item_name": item_name,
            "godown": godown or "All Godowns",
            "date_from": start_date.isoformat(),
            "date_to": end_date.isoformat(),
        },
        "summary": {
            "rows": len(out_rows),
            "total_value_only": _as_float(total_value),
            "total_allocated": _as_float(total_allocated),
            "total_unallocated": _as_float(total_unallocated),
        },
        "rows": out_rows,
    }


def run_stock_value_adjustment_auto_tag(
    db: Session,
    company_id: int,
    date_from: str | date,
    date_to: str | date,
    *,
    godown: str | None = None,
    item_search: str | None = None,
) -> dict[str, Any]:
    start_date = _parse_date(date_from)
    end_date = _parse_date(date_to)
    if end_date < start_date:
        start_date, end_date = end_date, start_date

    value_only_lines, purchase_lines = _collect_candidates(
        db,
        company_id,
        start_date=start_date,
        end_date=end_date,
        godown=godown,
        item_search=item_search,
    )
    allocations = _allocations_for_company(db, company_id, active_only=True)
    tags_by_source_hash = _ensure_tag_links_for_allocations(
        db,
        company_id=company_id,
        allocations=allocations,
        commit=False,
    )

    source_active_counter: Counter[str] = Counter()
    existing_pair_set: set[tuple[str, str]] = set()
    for row in allocations:
        source_active_counter[row.source_signature_hash] += 1
        existing_pair_set.add((row.source_signature_hash, row.target_signature_hash))

    grouped_source: dict[tuple[Any, ...], list[CandidateLine]] = defaultdict(list)
    grouped_purchase: dict[tuple[Any, ...], list[CandidateLine]] = defaultdict(list)
    for row in value_only_lines:
        grouped_source[(row.voucher_date, row.item_key, row.godown_key)].append(row)
    for row in purchase_lines:
        grouped_purchase[(row.voucher_date, row.item_key, row.godown_key)].append(row)

    created = 0
    created_tags = 0
    skipped_existing = 0
    skipped_ambiguous = 0
    for key in sorted(set(grouped_source.keys()) | set(grouped_purchase.keys())):
        sources = grouped_source.get(key, [])
        targets = grouped_purchase.get(key, [])
        if len(sources) != 1 or len(targets) != 1:
            if sources and targets:
                skipped_ambiguous += len(sources)
            continue

        source = sources[0]
        target = targets[0]
        pair = (source.signature_hash, target.signature_hash)
        if source_active_counter[source.signature_hash] > 0 or pair in existing_pair_set:
            skipped_existing += 1
            continue

        allocation_value = abs(source.amount)
        if allocation_value <= ZERO:
            continue

        tag = tags_by_source_hash.get(source.signature_hash)
        if tag is None:
            tag = StockValueAdjustmentTag(
                company_id=company_id,
                source_signature_hash=source.signature_hash,
                source_signature=source.signature,
                mode="auto",
                is_active=True,
                last_matched_status=_TAG_STATUS_MATCHED,
            )
            db.add(tag)
            db.flush()
            tags_by_source_hash[source.signature_hash] = tag
            created_tags += 1

        db.add(
            StockValueAdjustmentAllocation(
                company_id=company_id,
                tag_id=tag.id,
                source_signature_hash=source.signature_hash,
                source_signature=source.signature,
                target_signature_hash=target.signature_hash,
                target_signature=target.signature,
                allocation_value=allocation_value,
                mode="auto",
                is_active=True,
            )
        )
        source_active_counter[source.signature_hash] += 1
        existing_pair_set.add(pair)
        created += 1

    if created or created_tags:
        db.commit()

    rebuild_summary = rebuild_stock_value_adjustment_tag_links(
        db,
        company_id,
        date_from=start_date,
        date_to=end_date,
        user_name="system-auto-tag",
    )
    return {
        "meta": {
            "date_from": start_date.isoformat(),
            "date_to": end_date.isoformat(),
            "godown": godown or "",
            "item_search": item_search or "",
        },
        "summary": {
            "created_auto_tags": created,
            "created_tag_rows": created_tags,
            "skipped_existing": skipped_existing,
            "skipped_ambiguous": skipped_ambiguous,
            "total_value_rows_scanned": len(value_only_lines),
            "total_purchase_rows_scanned": len(purchase_lines),
            "rebuild": rebuild_summary.get("summary", {}),
        },
    }


def _resolve_single_candidate_by_line_id(
    db: Session,
    company_id: int,
    *,
    line_id: int,
    expected_kind: str,
) -> CandidateLine:
    row = (
        db.query(
            VoucherInventoryLine.id,
            VoucherHeader.id,
            VoucherHeader.voucher_date,
            VoucherHeader.voucher_type,
            VoucherHeader.voucher_number,
            VoucherHeader.party_name,
            VoucherHeader.narration,
            VoucherInventoryLine.item_name,
            VoucherInventoryLine.godown,
            VoucherInventoryLine.quantity,
            VoucherInventoryLine.rate,
            VoucherInventoryLine.amount,
            VoucherInventoryLine.extra,
        )
        .join(VoucherInventoryLine, VoucherInventoryLine.voucher_id == VoucherHeader.id)
        .filter(VoucherHeader.company_id == company_id)
        .filter(VoucherInventoryLine.id == line_id)
        .first()
    )
    if not row:
        raise ValueError(f"Line id {line_id} not found for company {company_id}")

    voucher_id = int(row[1])
    voucher_rows = (
        db.query(
            VoucherInventoryLine.id,
            VoucherHeader.id,
            VoucherHeader.voucher_date,
            VoucherHeader.voucher_type,
            VoucherHeader.voucher_number,
            VoucherHeader.party_name,
            VoucherHeader.narration,
            VoucherInventoryLine.item_name,
            VoucherInventoryLine.godown,
            VoucherInventoryLine.quantity,
            VoucherInventoryLine.rate,
            VoucherInventoryLine.amount,
            VoucherInventoryLine.extra,
        )
        .join(VoucherInventoryLine, VoucherInventoryLine.voucher_id == VoucherHeader.id)
        .filter(VoucherHeader.company_id == company_id)
        .filter(VoucherHeader.id == voucher_id)
        .filter(VoucherHeader.is_cancelled == False)
        .filter(VoucherHeader.is_optional == False)
        .order_by(VoucherInventoryLine.id.asc())
        .all()
    )

    candidates = _build_candidates_from_voucher_rows(voucher_rows)
    for candidate in candidates:
        if candidate.signature.get("kind") != expected_kind:
            continue
        if candidate.line_id == line_id:
            return candidate
    raise ValueError(f"Line id {line_id} is not a valid {expected_kind} candidate")


def _build_candidates_from_voucher_rows(voucher_rows: list[tuple[Any, ...]]) -> list[CandidateLine]:
    occurrence_map: dict[tuple[Any, ...], int] = defaultdict(int)
    out: list[CandidateLine] = []
    for (
        row_line_id,
        row_voucher_id,
        voucher_date,
        voucher_type,
        voucher_number,
        party_name,
        narration,
        item_name,
        row_godown,
        quantity,
        _rate,
        amount,
        line_extra,
    ) in voucher_rows:
        if not _is_stock_affecting_voucher(voucher_type):
            continue
        if not item_name:
            continue
        qty = _to_decimal(quantity)
        amt = _to_decimal(amount)
        if qty == ZERO and amt == ZERO:
            continue
        item_key = _normalize(item_name)
        godown_name = (str(row_godown or "").strip() or "Main Location")
        godown_key = _normalize(godown_name)

        extra_direction = _line_direction_from_extra(line_extra)
        direction = extra_direction or _classify_direction(voucher_type, qty, amt)
        if qty == ZERO:
            direction = _value_only_direction(voucher_type, direction)
        source_norm = _normalize(line_extra.get("source") if isinstance(line_extra, dict) else None)

        kind: str | None = None
        candidate_qty = qty
        candidate_amount = amt
        if qty == ZERO and _include_value_only_movement(voucher_type, line_extra) and direction == "in":
            kind = _CANDIDATE_KIND_VALUE_ONLY
        elif _is_purchase_inward_voucher(voucher_type, direction, abs(qty)):
            kind = _CANDIDATE_KIND_PURCHASE
            candidate_qty = abs(qty)
            candidate_amount = abs(amt)
        if kind is None:
            continue

        occ_key = (
            row_voucher_id,
            kind,
            item_key,
            godown_key,
            direction,
            _decimal_string(abs(candidate_qty), "0.001"),
            _decimal_string(abs(candidate_amount), "0.01"),
            source_norm,
        )
        occurrence_map[occ_key] += 1
        candidate = _build_candidate_line(
            kind=kind,
            line_id=int(row_line_id),
            voucher_id=int(row_voucher_id),
            voucher_date=voucher_date,
            voucher_type=voucher_type,
            voucher_number=voucher_number,
            party_name=party_name,
            narration=narration,
            item_name=str(item_name),
            item_key=item_key,
            godown_name=godown_name,
            godown_key=godown_key,
            qty=candidate_qty,
            amount=candidate_amount,
            direction=direction,
            source_norm=source_norm,
            occurrence=occurrence_map[occ_key],
        )
        out.append(candidate)
    return out


def _resolve_candidates_by_voucher_id(
    db: Session,
    company_id: int,
    *,
    voucher_id: int,
    expected_kind: str,
) -> list[CandidateLine]:
    voucher_rows = (
        db.query(
            VoucherInventoryLine.id,
            VoucherHeader.id,
            VoucherHeader.voucher_date,
            VoucherHeader.voucher_type,
            VoucherHeader.voucher_number,
            VoucherHeader.party_name,
            VoucherHeader.narration,
            VoucherInventoryLine.item_name,
            VoucherInventoryLine.godown,
            VoucherInventoryLine.quantity,
            VoucherInventoryLine.rate,
            VoucherInventoryLine.amount,
            VoucherInventoryLine.extra,
        )
        .join(VoucherInventoryLine, VoucherInventoryLine.voucher_id == VoucherHeader.id)
        .filter(VoucherHeader.company_id == company_id)
        .filter(VoucherHeader.id == voucher_id)
        .filter(VoucherHeader.is_cancelled == False)
        .filter(VoucherHeader.is_optional == False)
        .order_by(VoucherInventoryLine.id.asc())
        .all()
    )
    if not voucher_rows:
        return []
    candidates = _build_candidates_from_voucher_rows(voucher_rows)
    return [c for c in candidates if c.signature.get("kind") == expected_kind]


def create_or_update_stock_value_adjustment_allocation(
    db: Session,
    *,
    company_id: int,
    source_line_id: int,
    target_line_id: int,
    allocation_value: Decimal | None = None,
    date_from: str | date | None = None,
    date_to: str | date | None = None,
    notes: str | None = None,
    user_name: str | None = None,
) -> dict[str, Any]:
    source = _resolve_single_candidate_by_line_id(
        db,
        company_id,
        line_id=source_line_id,
        expected_kind=_CANDIDATE_KIND_VALUE_ONLY,
    )
    target = _resolve_single_candidate_by_line_id(
        db,
        company_id,
        line_id=target_line_id,
        expected_kind=_CANDIDATE_KIND_PURCHASE,
    )
    if source.item_key != target.item_key or source.godown_key != target.godown_key:
        raise ValueError("Source and target must have the same item and godown")
    if date_from is not None and date_to is not None:
        start_date = _parse_date(date_from)
        end_date = _parse_date(date_to)
        if end_date < start_date:
            start_date, end_date = end_date, start_date
        if not (start_date <= source.voucher_date <= end_date and start_date <= target.voucher_date <= end_date):
            raise ValueError("Selected rows are outside selected date range")

    existing_rows = _allocations_for_company(db, company_id, active_only=True)
    current_pair = next(
        (
            row
            for row in existing_rows
            if row.source_signature_hash == source.signature_hash and row.target_signature_hash == target.signature_hash
        ),
        None,
    )
    used_other = ZERO
    for row in existing_rows:
        if row.source_signature_hash != source.signature_hash:
            continue
        if current_pair is not None and row.id == current_pair.id:
            continue
        used_other += _to_decimal(row.allocation_value)

    max_allowed = abs(source.amount) - used_other
    if max_allowed < ZERO:
        max_allowed = ZERO
    requested = _to_decimal(allocation_value) if allocation_value is not None else max_allowed
    if requested <= ZERO:
        raise ValueError("Allocation value must be greater than zero")
    if requested > max_allowed:
        raise ValueError(f"Allocation exceeds available value-only amount. Max allowed: {max_allowed}")

    tag = _upsert_tag_for_source(
        db,
        company_id=company_id,
        source_signature_hash=source.signature_hash,
        source_signature=source.signature,
        mode="manual",
        notes=notes,
        user_name=user_name,
    )

    if current_pair is None:
        row = StockValueAdjustmentAllocation(
            company_id=company_id,
            tag_id=tag.id,
            source_signature_hash=source.signature_hash,
            source_signature=source.signature,
            target_signature_hash=target.signature_hash,
            target_signature=target.signature,
            allocation_value=requested,
            mode="manual",
            is_active=True,
            notes=(notes or None),
            created_by=user_name,
            updated_by=user_name,
        )
        db.add(row)
        db.commit()
        db.refresh(row)
        return {
            "id": row.id,
            "action": "created",
            "allocation_value": _as_float(requested),
        }

    current_pair.allocation_value = requested
    current_pair.tag_id = tag.id
    current_pair.mode = "manual"
    if notes is not None:
        current_pair.notes = notes
    current_pair.updated_by = user_name
    db.commit()
    db.refresh(current_pair)
    return {
        "id": current_pair.id,
        "action": "updated",
        "allocation_value": _as_float(requested),
    }


def create_or_update_stock_value_adjustment_allocation_by_voucher(
    db: Session,
    *,
    company_id: int,
    source_voucher_id: int,
    target_voucher_id: int,
    date_from: str | date | None = None,
    date_to: str | date | None = None,
    notes: str | None = None,
    user_name: str | None = None,
) -> dict[str, Any]:
    source_lines = _resolve_candidates_by_voucher_id(
        db,
        company_id,
        voucher_id=source_voucher_id,
        expected_kind=_CANDIDATE_KIND_VALUE_ONLY,
    )
    target_lines = _resolve_candidates_by_voucher_id(
        db,
        company_id,
        voucher_id=target_voucher_id,
        expected_kind=_CANDIDATE_KIND_PURCHASE,
    )
    if not source_lines:
        raise ValueError("No value-only candidate lines found for selected source voucher")
    if not target_lines:
        raise ValueError("No purchase candidate lines found for selected purchase voucher")

    if date_from is not None and date_to is not None:
        start_date = _parse_date(date_from)
        end_date = _parse_date(date_to)
        if end_date < start_date:
            start_date, end_date = end_date, start_date
        if any(not (start_date <= row.voucher_date <= end_date) for row in source_lines):
            raise ValueError("Selected source voucher rows are outside selected date range")
        if any(not (start_date <= row.voucher_date <= end_date) for row in target_lines):
            raise ValueError("Selected purchase voucher rows are outside selected date range")

    target_by_item_godown: dict[tuple[str, str], list[CandidateLine]] = defaultdict(list)
    for row in target_lines:
        target_by_item_godown[(row.item_key, row.godown_key)].append(row)

    existing_rows = _allocations_for_company(db, company_id, active_only=True)
    existing_pair_map: dict[tuple[str, str], StockValueAdjustmentAllocation] = {}
    source_usage_map: dict[str, Decimal] = defaultdict(lambda: ZERO)
    for row in existing_rows:
        existing_pair_map[(row.source_signature_hash, row.target_signature_hash)] = row
        source_usage_map[row.source_signature_hash] += _to_decimal(row.allocation_value)

    created = 0
    updated = 0
    skipped_no_match = 0
    skipped_no_available = 0
    affected_source = 0

    for source in source_lines:
        matches = target_by_item_godown.get((source.item_key, source.godown_key), [])
        if not matches:
            skipped_no_match += 1
            continue

        existing_for_source = [
            row
            for row in existing_rows
            if row.source_signature_hash == source.signature_hash
            and row.target_signature_hash not in {t.signature_hash for t in matches}
        ]
        used_other = sum((_to_decimal(row.allocation_value) for row in existing_for_source), ZERO)
        source_total = abs(source.amount)
        available = source_total - used_other
        if available <= ZERO:
            skipped_no_available += 1
            continue

        weight_total = sum((abs(target.amount) for target in matches), ZERO)
        if weight_total <= ZERO:
            weight_total = Decimal(len(matches))

        remaining = available
        allocations_for_targets: list[tuple[CandidateLine, Decimal]] = []
        for idx, target in enumerate(matches):
            if idx == len(matches) - 1:
                alloc_value = remaining
            else:
                weight = abs(target.amount) if sum((abs(t.amount) for t in matches), ZERO) > ZERO else Decimal(1)
                alloc_value = (available * weight / weight_total).quantize(Decimal("0.01"))
                if alloc_value > remaining:
                    alloc_value = remaining
            if alloc_value <= ZERO:
                continue
            allocations_for_targets.append((target, alloc_value))
            remaining -= alloc_value

        if not allocations_for_targets:
            skipped_no_available += 1
            continue

        tag = _upsert_tag_for_source(
            db,
            company_id=company_id,
            source_signature_hash=source.signature_hash,
            source_signature=source.signature,
            mode="manual",
            notes=notes,
            user_name=user_name,
        )

        for target, alloc_value in allocations_for_targets:
            pair_key = (source.signature_hash, target.signature_hash)
            current_pair = existing_pair_map.get(pair_key)
            if current_pair is None:
                row = StockValueAdjustmentAllocation(
                    company_id=company_id,
                    tag_id=tag.id,
                    source_signature_hash=source.signature_hash,
                    source_signature=source.signature,
                    target_signature_hash=target.signature_hash,
                    target_signature=target.signature,
                    allocation_value=alloc_value,
                    mode="manual",
                    is_active=True,
                    notes=(notes or None),
                    created_by=user_name,
                    updated_by=user_name,
                )
                db.add(row)
                db.flush()
                existing_pair_map[pair_key] = row
                existing_rows.append(row)
                created += 1
            else:
                current_pair.allocation_value = alloc_value
                current_pair.tag_id = tag.id
                current_pair.mode = "manual"
                if notes is not None:
                    current_pair.notes = notes
                current_pair.updated_by = user_name
                updated += 1
            source_usage_map[source.signature_hash] += alloc_value
        affected_source += 1

    if created == 0 and updated == 0:
        raise ValueError("No matching item+godown lines found between selected vouchers for tagging")

    db.commit()
    return {
        "action": "voucher_tagged",
        "source_voucher_id": source_voucher_id,
        "target_voucher_id": target_voucher_id,
        "source_rows_affected": affected_source,
        "created_pairs": created,
        "updated_pairs": updated,
        "skipped_no_match": skipped_no_match,
        "skipped_no_available": skipped_no_available,
    }


def update_stock_value_adjustment_allocation(
    db: Session,
    *,
    company_id: int,
    allocation_id: int,
    allocation_value: Decimal,
    notes: str | None = None,
    user_name: str | None = None,
) -> dict[str, Any]:
    row = (
        db.query(StockValueAdjustmentAllocation)
        .filter(StockValueAdjustmentAllocation.company_id == company_id)
        .filter(StockValueAdjustmentAllocation.id == allocation_id)
        .first()
    )
    if row is None or not row.is_active:
        raise ValueError("Tag allocation not found")

    requested = _to_decimal(allocation_value)
    if requested <= ZERO:
        raise ValueError("Allocation value must be greater than zero")

    source_total = abs(_to_decimal((row.source_signature or {}).get("amount_abs")))
    if source_total <= ZERO:
        source_total = requested
    existing_rows = _allocations_for_company(db, company_id, active_only=True)
    used_other = ZERO
    for peer in existing_rows:
        if peer.id == row.id:
            continue
        if peer.source_signature_hash != row.source_signature_hash:
            continue
        used_other += _to_decimal(peer.allocation_value)
    max_allowed = source_total - used_other
    if max_allowed < ZERO:
        max_allowed = ZERO
    if requested > max_allowed:
        raise ValueError(f"Allocation exceeds available value-only amount. Max allowed: {max_allowed}")

    tag = _upsert_tag_for_source(
        db,
        company_id=company_id,
        source_signature_hash=row.source_signature_hash,
        source_signature=row.source_signature or {},
        mode="manual",
        notes=notes,
        user_name=user_name,
    )
    row.tag_id = tag.id
    row.allocation_value = requested
    row.mode = "manual"
    if notes is not None:
        row.notes = notes
    row.updated_by = user_name
    db.commit()
    db.refresh(row)
    return {
        "id": row.id,
        "action": "updated",
        "allocation_value": _as_float(requested),
    }


def delete_stock_value_adjustment_allocation(
    db: Session,
    *,
    company_id: int,
    allocation_id: int,
    user_name: str | None = None,
) -> bool:
    row = (
        db.query(StockValueAdjustmentAllocation)
        .filter(StockValueAdjustmentAllocation.company_id == company_id)
        .filter(StockValueAdjustmentAllocation.id == allocation_id)
        .first()
    )
    if row is None:
        return False
    if not row.is_active:
        return True
    row.is_active = False
    row.updated_by = user_name
    if row.tag_id:
        still_active = (
            db.query(StockValueAdjustmentAllocation.id)
            .filter(StockValueAdjustmentAllocation.company_id == company_id)
            .filter(StockValueAdjustmentAllocation.tag_id == row.tag_id)
            .filter(StockValueAdjustmentAllocation.is_active == True)
            .filter(StockValueAdjustmentAllocation.id != row.id)
            .first()
        )
        if not still_active:
            tag = (
                db.query(StockValueAdjustmentTag)
                .filter(StockValueAdjustmentTag.company_id == company_id)
                .filter(StockValueAdjustmentTag.id == row.tag_id)
                .first()
            )
            if tag is not None:
                tag.is_active = False
                tag.updated_by = user_name
                tag.last_matched_status = _TAG_STATUS_MISSING_AFTER_REFRESH
                tag.last_matched_at = datetime.now(timezone.utc)
    db.commit()
    return True


def compute_stock_valuation_adjusted_report(
    db: Session,
    company_id: int,
    date_from: str | date,
    date_to: str | date,
    godown: str | None = None,
    item_search: str | None = None,
    include_zero_rows: bool = False,
    exclude_exact_match_stock_journal_pairs: bool = False,
    split_all_godowns: bool = False,
) -> dict[str, Any]:
    start_date = _parse_date(date_from)
    end_date = _parse_date(date_to)
    if end_date < start_date:
        start_date, end_date = end_date, start_date

    key_display: dict[tuple[str, str], dict[str, str | None]] = {}
    openings: dict[tuple[str, str], tuple[Decimal, Decimal]] = {}
    used_godown_opening_master = False

    godown_filter_norm = _normalize(godown)
    split_by_godown = bool(godown_filter_norm) or bool(split_all_godowns)
    item_filter_norm = _normalize(item_search)
    apply_pre_period_rollforward = split_by_godown or (start_date != _financial_year_start(start_date))
    nonzero_amount_items_in_period: set[str] = set()
    if not split_by_godown:
        nonzero_amount_items_in_period = _items_with_nonzero_amount_movement(
            db,
            company_id,
            start_date,
            end_date,
            item_search=item_search,
            godown_filter_norm=None,
        )

    stock_query = db.query(StockItemMaster).filter(StockItemMaster.company_id == company_id)
    if item_search:
        stock_query = stock_query.filter(StockItemMaster.name.ilike(f"%{item_search.strip()}%"))
    if not include_zero_rows and not split_by_godown:
        stock_query = stock_query.filter(
            (StockItemMaster.opening_balance_qty != 0) | (StockItemMaster.opening_balance_value != 0)
        )
    stock_items = stock_query.all()
    if not split_by_godown:
        for item in stock_items:
            key = (_normalize(item.name), "all")
            item_opening_qty = _to_decimal(item.opening_balance_qty)
            item_opening_value = abs(_to_decimal(item.opening_balance_value))
            if item_opening_value == ZERO and key[0] in nonzero_amount_items_in_period:
                item_opening_qty = ZERO
            key_display[key] = {
                "item_name": item.name,
                "godown": "All Godowns",
                "unit": item.base_unit,
            }
            openings[key] = (item_opening_qty, item_opening_value)
    else:
        for item in stock_items:
            godown_map = _godown_opening_map_from_extra(item.extra)
            if not godown_map:
                continue
            for godown_norm, (godown_name, qty, value) in godown_map.items():
                if godown_filter_norm and godown_filter_norm not in godown_norm:
                    continue
                key = (_normalize(item.name), godown_norm)
                key_display.setdefault(
                    key,
                    {"item_name": item.name, "godown": godown_name, "unit": item.base_unit},
                )
                prev_qty, prev_value = openings.get(key, (ZERO, ZERO))
                openings[key] = (prev_qty + qty, prev_value + value)
                if qty != ZERO or value != ZERO:
                    used_godown_opening_master = True

    inv_rows = _load_rows_for_company(db, company_id, end_date=end_date)
    allocations = _allocations_for_company(db, company_id, active_only=True)
    _ensure_tag_links_for_allocations(
        db,
        company_id=company_id,
        allocations=allocations,
        commit=True,
    )
    target_alloc_map: dict[str, Decimal] = defaultdict(lambda: ZERO)
    source_alloc_map: dict[str, Decimal] = defaultdict(lambda: ZERO)
    for row in allocations:
        target_alloc_map[row.target_signature_hash] += _to_decimal(row.allocation_value)
        source_alloc_map[row.source_signature_hash] += _to_decimal(row.allocation_value)

    grouped_all_raw: dict[tuple[str, str], list[tuple[MovementRow, bool, str | None]]] = defaultdict(list)
    grouped_value_only: dict[tuple[str, str], list[tuple[MovementRow, str | None]]] = defaultdict(list)
    occurrence_map: dict[tuple[Any, ...], int] = defaultdict(int)

    for (
        line_id,
        voucher_id,
        voucher_date,
        voucher_type,
        voucher_number,
        party_name,
        narration,
        item_name,
        row_godown,
        quantity,
        _rate,
        amount,
        line_extra,
    ) in inv_rows:
        if not _is_stock_affecting_voucher(voucher_type):
            continue
        if not item_name:
            continue
        item_key = _normalize(item_name)
        if item_filter_norm and item_filter_norm not in item_key:
            continue

        godown_name = (str(row_godown or "").strip() or "Main Location")
        godown_norm = _normalize(godown_name)
        if godown_filter_norm and godown_filter_norm not in godown_norm:
            continue

        qty = _to_decimal(quantity)
        amt = _to_decimal(amount)
        if qty == ZERO and amt == ZERO:
            continue
        if qty == ZERO and not _include_value_only_movement(voucher_type, line_extra):
            continue

        extra_direction = _line_direction_from_extra(line_extra)
        direction = extra_direction or _classify_direction(voucher_type, qty, amt)
        if qty == ZERO:
            direction = _value_only_direction(voucher_type, direction)
        source_norm = _normalize(line_extra.get("source") if isinstance(line_extra, dict) else None)
        key = (item_key, godown_norm if split_by_godown else "all")
        key_display.setdefault(
            key,
            {"item_name": item_name, "godown": godown_name if split_by_godown else "All Godowns", "unit": None},
        )
        particulars = (str(party_name or "").strip() or str(narration or "").strip() or str(item_name))
        movement = MovementRow(
            voucher_id=voucher_id,
            voucher_date=voucher_date,
            item_name=str(item_name),
            godown=godown_name,
            voucher_type=voucher_type or "",
            source_tag=(line_extra.get("source") if isinstance(line_extra, dict) else None),
            qty=abs(qty),
            value=(amt if qty == ZERO else abs(amt)),
            direction=direction,
            voucher_number=voucher_number,
            particulars=particulars,
            is_value_only=qty == ZERO,
        )

        signature_hash: str | None = None
        is_purchase_inward = _is_purchase_inward_voucher(voucher_type, direction, abs(qty))
        if qty == ZERO and direction == "in":
            kind = _CANDIDATE_KIND_VALUE_ONLY
            occ_key = (
                voucher_id,
                kind,
                item_key,
                godown_norm,
                direction,
                _decimal_string(abs(qty), "0.001"),
                _decimal_string(abs(amt), "0.01"),
                source_norm,
            )
            occurrence_map[occ_key] += 1
            payload = _candidate_signature_payload(
                kind=kind,
                voucher_date=voucher_date,
                voucher_type=voucher_type,
                voucher_number=voucher_number,
                item_key=item_key,
                godown_key=godown_norm,
                direction=direction,
                qty_abs=abs(qty),
                amount_abs=abs(amt),
                source=source_norm,
                occurrence=occurrence_map[occ_key],
            )
            signature_hash = _signature_hash(payload)
        elif is_purchase_inward:
            kind = _CANDIDATE_KIND_PURCHASE
            occ_key = (
                voucher_id,
                kind,
                item_key,
                godown_norm,
                direction,
                _decimal_string(abs(qty), "0.001"),
                _decimal_string(abs(amt), "0.01"),
                source_norm,
            )
            occurrence_map[occ_key] += 1
            payload = _candidate_signature_payload(
                kind=kind,
                voucher_date=voucher_date,
                voucher_type=voucher_type,
                voucher_number=voucher_number,
                item_key=item_key,
                godown_key=godown_norm,
                direction=direction,
                qty_abs=abs(qty),
                amount_abs=abs(amt),
                source=source_norm,
                occurrence=occurrence_map[occ_key],
            )
            signature_hash = _signature_hash(payload)

        if qty == ZERO:
            grouped_value_only[key].append((movement, signature_hash))
        else:
            grouped_all_raw[key].append((movement, is_purchase_inward, signature_hash))

    rows: list[dict[str, Any]] = []
    totals_common = {
        "opening_qty": ZERO,
        "opening_value": ZERO,
        "inward_qty": ZERO,
        "inward_value": ZERO,
        "outward_qty": ZERO,
        "outward_value": ZERO,
        "closing_qty": ZERO,
        "adjusted_inward_value": ZERO,
        "unallocated_value_only_inward": ZERO,
    }
    totals_by_method: dict[str, ValuationSummary] = {method: ValuationSummary() for method in METHOD_SEQUENCE}
    totals_adjusted_by_method: dict[str, ValuationSummary] = {method: ValuationSummary() for method in METHOD_SEQUENCE}

    all_keys = set(key_display.keys()) | set(grouped_all_raw.keys()) | set(grouped_value_only.keys())
    for key in sorted(
        all_keys,
        key=lambda k: (key_display.get(k, {}).get("item_name") or "", key_display.get(k, {}).get("godown") or ""),
    ):
        display = key_display.get(key, {"item_name": key[0], "godown": key[1], "unit": None})
        opening_qty, opening_value = openings.get(key, (ZERO, ZERO))

        raw_rows = grouped_all_raw.get(key, [])
        base_all_movements = [row[0] for row in raw_rows]
        base_all_movements = _net_reversal_pairs(base_all_movements)
        if exclude_exact_match_stock_journal_pairs:
            base_all_movements = _exclude_exact_match_stock_journal_qty_pairs(
                base_all_movements,
                group_by_godown=split_by_godown,
            )
        base_all_movements = _net_same_voucher_item_godown_stock_journal_moves(base_all_movements)

        adjusted_all_movements: list[MovementRow] = []
        for movement, is_purchase_inward, signature_hash in raw_rows:
            adjusted = MovementRow(
                voucher_id=movement.voucher_id,
                voucher_date=movement.voucher_date,
                item_name=movement.item_name,
                godown=movement.godown,
                voucher_type=movement.voucher_type,
                source_tag=movement.source_tag,
                qty=movement.qty,
                value=movement.value,
                direction=movement.direction,
                voucher_number=movement.voucher_number,
                particulars=movement.particulars,
                is_value_only=False,
            )
            if is_purchase_inward and signature_hash:
                adjusted.value += target_alloc_map.get(signature_hash, ZERO)
            adjusted_all_movements.append(adjusted)

        adjusted_all_movements = _net_reversal_pairs(adjusted_all_movements)
        if exclude_exact_match_stock_journal_pairs:
            adjusted_all_movements = _exclude_exact_match_stock_journal_qty_pairs(
                adjusted_all_movements,
                group_by_godown=split_by_godown,
            )
        adjusted_all_movements = _net_same_voucher_item_godown_stock_journal_moves(adjusted_all_movements)

        value_only_rows = grouped_value_only.get(key, [])
        value_only_movements = [row[0] for row in value_only_rows]
        base_pre_movements = [movement for movement in base_all_movements if movement.voucher_date < start_date]
        base_period_movements = [movement for movement in base_all_movements if movement.voucher_date >= start_date]
        adjusted_pre_movements = [movement for movement in adjusted_all_movements if movement.voucher_date < start_date]
        adjusted_period_movements = [movement for movement in adjusted_all_movements if movement.voucher_date >= start_date]
        period_value_only = [row for row in value_only_rows if row[0].voucher_date >= start_date]
        period_value_only_movements = [row[0] for row in period_value_only]

        base_inward_input_value = sum(
            (movement.value for movement in base_period_movements if movement.direction == "in"),
            ZERO,
        ) + sum(
            (movement.value for movement in value_only_movements if movement.voucher_date >= start_date and movement.direction == "in"),
            ZERO,
        )
        adjusted_inward_value = sum(
            (movement.value for movement in adjusted_period_movements if movement.direction == "in"),
            ZERO,
        )
        period_outward_input_value = sum(
            (movement.value for movement in base_period_movements if movement.direction == "out"),
            ZERO,
        ) + sum(
            (movement.value for movement in value_only_movements if movement.voucher_date >= start_date and movement.direction == "out"),
            ZERO,
        )

        unallocated_value_only_inward = ZERO
        for movement, signature_hash in period_value_only:
            if movement.direction != "in":
                continue
            total_amt = abs(movement.value)
            allocated_amt = source_alloc_map.get(signature_hash or "", ZERO)
            residual = total_amt - allocated_amt
            if residual > ZERO:
                unallocated_value_only_inward += residual

        row_methods: dict[str, Any] = {}
        row_adjusted_methods: dict[str, Any] = {}
        method_summaries: dict[str, ValuationSummary] = {}
        adjusted_method_summaries: dict[str, ValuationSummary] = {}
        common_qtys: dict[str, float] | None = None
        common_rates_values: dict[str, float] | None = None
        for method in METHOD_SEQUENCE:
            base_summary, _ = _build_method_summary(
                method,
                opening_qty,
                opening_value,
                start_date,
                base_pre_movements if apply_pre_period_rollforward else [],
                base_period_movements,
                period_value_only_movements,
                include_trace=False,
            )
            adjusted_summary, _ = _build_method_summary(
                method,
                opening_qty,
                opening_value,
                start_date,
                adjusted_pre_movements if apply_pre_period_rollforward else [],
                adjusted_period_movements,
                [],
                include_trace=False,
            )
            method_summaries[method] = base_summary
            adjusted_method_summaries[method] = adjusted_summary
            row_methods[method] = _serialize_summary(base_summary)
            row_adjusted_methods[method] = _serialize_summary(adjusted_summary)
            if common_qtys is None:
                common_qtys = {
                    "opening_qty": _as_float(base_summary.opening.qty, 3),
                    "inward_qty": _as_float(base_summary.inward.qty, 3),
                    "outward_qty": _as_float(base_summary.outward.qty, 3),
                    "closing_qty": _as_float(base_summary.closing.qty, 3),
                }
                common_rates_values = {
                    "opening_rate": _as_float(base_summary.opening.rate),
                    "opening_value": _as_float(base_summary.opening.value),
                    "inward_rate": _as_float(_safe_rate(base_inward_input_value, base_summary.inward.qty)),
                    "inward_value": _as_float(base_inward_input_value),
                    "outward_rate": _as_float(_safe_rate(period_outward_input_value, base_summary.outward.qty)),
                    "outward_value": _as_float(period_outward_input_value),
                    "adjusted_inward_rate": _as_float(_safe_rate(adjusted_inward_value, base_summary.inward.qty)),
                    "adjusted_inward_value": _as_float(adjusted_inward_value),
                    "unallocated_value_only_inward": _as_float(unallocated_value_only_inward),
                }

        row = {
            "item_name": str(display.get("item_name") or ""),
            "godown": str(display.get("godown") or ""),
            "unit": (display.get("unit") if isinstance(display.get("unit"), str) else None),
            "opening_qty": common_qtys["opening_qty"] if common_qtys else 0.0,
            "opening_rate": common_rates_values["opening_rate"] if common_rates_values else 0.0,
            "opening_value": common_rates_values["opening_value"] if common_rates_values else 0.0,
            "inward_qty": common_qtys["inward_qty"] if common_qtys else 0.0,
            "inward_rate": common_rates_values["inward_rate"] if common_rates_values else 0.0,
            "inward_value": common_rates_values["inward_value"] if common_rates_values else 0.0,
            "adjusted_inward_rate": common_rates_values["adjusted_inward_rate"] if common_rates_values else 0.0,
            "adjusted_inward_value": common_rates_values["adjusted_inward_value"] if common_rates_values else 0.0,
            "unallocated_value_only_inward": common_rates_values["unallocated_value_only_inward"] if common_rates_values else 0.0,
            "outward_qty": common_qtys["outward_qty"] if common_qtys else 0.0,
            "outward_rate": common_rates_values["outward_rate"] if common_rates_values else 0.0,
            "outward_value": common_rates_values["outward_value"] if common_rates_values else 0.0,
            "closing_qty": common_qtys["closing_qty"] if common_qtys else 0.0,
            "methods": row_methods,
            "adjusted_methods": row_adjusted_methods,
        }
        if include_zero_rows or not _is_zero_valuation_row(row):
            rows.append(row)
            totals_common["opening_qty"] += _to_decimal(row["opening_qty"])
            totals_common["opening_value"] += _to_decimal(row["opening_value"])
            totals_common["inward_qty"] += _to_decimal(row["inward_qty"])
            totals_common["inward_value"] += _to_decimal(row["inward_value"])
            totals_common["adjusted_inward_value"] += _to_decimal(row["adjusted_inward_value"])
            totals_common["unallocated_value_only_inward"] += _to_decimal(row["unallocated_value_only_inward"])
            totals_common["outward_qty"] += _to_decimal(row["outward_qty"])
            totals_common["outward_value"] += _to_decimal(row["outward_value"])
            totals_common["closing_qty"] += _to_decimal(row["closing_qty"])
            for method, summary in method_summaries.items():
                totals_by_method[method].opening.qty += summary.opening.qty
                totals_by_method[method].opening.value += summary.opening.value
                totals_by_method[method].inward.qty += summary.inward.qty
                totals_by_method[method].inward.value += summary.inward.value
                totals_by_method[method].outward.qty += summary.outward.qty
                totals_by_method[method].outward.value += summary.outward.value
                totals_by_method[method].closing.qty += summary.closing.qty
                totals_by_method[method].closing.value += summary.closing.value
            for method, summary in adjusted_method_summaries.items():
                totals_adjusted_by_method[method].opening.qty += summary.opening.qty
                totals_adjusted_by_method[method].opening.value += summary.opening.value
                totals_adjusted_by_method[method].inward.qty += summary.inward.qty
                totals_adjusted_by_method[method].inward.value += summary.inward.value
                totals_adjusted_by_method[method].outward.qty += summary.outward.qty
                totals_adjusted_by_method[method].outward.value += summary.outward.value
                totals_adjusted_by_method[method].closing.qty += summary.closing.qty
                totals_adjusted_by_method[method].closing.value += summary.closing.value

    totals = {
        "opening_qty": _as_float(totals_common["opening_qty"], 3),
        "inward_qty": _as_float(totals_common["inward_qty"], 3),
        "outward_qty": _as_float(totals_common["outward_qty"], 3),
        "closing_qty": _as_float(totals_common["closing_qty"], 3),
        "opening_rate": _as_float(_safe_rate(totals_common["opening_value"], totals_common["opening_qty"])),
        "opening_value": _as_float(totals_common["opening_value"]),
        "inward_rate": _as_float(_safe_rate(totals_common["inward_value"], totals_common["inward_qty"])),
        "inward_value": _as_float(totals_common["inward_value"]),
        "adjusted_inward_rate": _as_float(_safe_rate(totals_common["adjusted_inward_value"], totals_common["inward_qty"])),
        "adjusted_inward_value": _as_float(totals_common["adjusted_inward_value"]),
        "unallocated_value_only_inward": _as_float(totals_common["unallocated_value_only_inward"]),
        "outward_rate": _as_float(_safe_rate(totals_common["outward_value"], totals_common["outward_qty"])),
        "outward_value": _as_float(totals_common["outward_value"]),
        "methods": {
            method: _serialize_summary(summary)
            for method, summary in totals_by_method.items()
        },
        "adjusted_methods": {
            method: _serialize_summary(summary)
            for method, summary in totals_adjusted_by_method.items()
        },
    }

    return {
        "meta": {
            "date_from": start_date.isoformat(),
            "date_to": end_date.isoformat(),
            "scope": "company_godown",
            "methods": [{"key": method, "label": METHOD_LABELS[method]} for method in METHOD_SEQUENCE],
            "exclude_exact_match_stock_journal_pairs": bool(exclude_exact_match_stock_journal_pairs),
            "opening_note": (
                (
                    "Specific godown opening uses stock-item batch allocations plus pre-period roll-forward."
                    if used_godown_opening_master
                    else "Specific godown opening uses transaction roll-forward; master opening is company level only."
                )
                if split_by_godown
                else (
                    "Opening includes stock master opening plus pre-period roll-forward."
                    if apply_pre_period_rollforward
                    else "Opening uses stock master opening (FY start mode)."
                )
            ),
        },
        "totals": totals,
        "rows": rows,
    }


def compute_stock_valuation_adjusted_godown_report(
    db: Session,
    company_id: int,
    date_from: str | date,
    date_to: str | date,
    godown: str | None = None,
    item_search: str | None = None,
    include_zero_rows: bool = False,
    exclude_exact_match_stock_journal_pairs: bool = False,
) -> dict[str, Any]:
    item_level = compute_stock_valuation_adjusted_report(
        db=db,
        company_id=company_id,
        date_from=date_from,
        date_to=date_to,
        godown=godown,
        item_search=item_search,
        include_zero_rows=True,
        exclude_exact_match_stock_journal_pairs=exclude_exact_match_stock_journal_pairs,
        split_all_godowns=True,
    )

    def _empty_bucket() -> dict[str, Decimal]:
        return {"qty": ZERO, "value": ZERO}

    def _empty_summary() -> dict[str, dict[str, Decimal]]:
        return {
            "opening": _empty_bucket(),
            "inward": _empty_bucket(),
            "outward": _empty_bucket(),
            "closing": _empty_bucket(),
        }

    grouped: dict[tuple[str, str, str], dict[str, Any]] = {}
    for row in item_level.get("rows", []):
        godown_name = str(row.get("godown") or "Main Location")
        item_name = str(row.get("item_name") or "")
        unit = str(row.get("unit") or "")
        key = (_normalize(godown_name), _normalize(item_name), _normalize(unit))
        agg = grouped.get(key)
        if agg is None:
            agg = {
                "item_name": item_name,
                "godown": godown_name,
                "unit": unit or None,
                "opening_qty": ZERO,
                "opening_value": ZERO,
                "inward_qty": ZERO,
                "inward_value": ZERO,
                "outward_qty": ZERO,
                "outward_value": ZERO,
                "closing_qty": ZERO,
                "adjusted_inward_value": ZERO,
                "unallocated_value_only_inward": ZERO,
                "methods": {method: _empty_summary() for method in METHOD_SEQUENCE},
                "adjusted_methods": {method: _empty_summary() for method in METHOD_SEQUENCE},
            }
            grouped[key] = agg

        agg["opening_qty"] += _to_decimal(row.get("opening_qty"))
        agg["opening_value"] += _to_decimal(row.get("opening_value"))
        agg["inward_qty"] += _to_decimal(row.get("inward_qty"))
        agg["inward_value"] += _to_decimal(row.get("inward_value"))
        agg["outward_qty"] += _to_decimal(row.get("outward_qty"))
        agg["outward_value"] += _to_decimal(row.get("outward_value"))
        agg["closing_qty"] += _to_decimal(row.get("closing_qty"))
        agg["adjusted_inward_value"] += _to_decimal(row.get("adjusted_inward_value"))
        agg["unallocated_value_only_inward"] += _to_decimal(row.get("unallocated_value_only_inward"))

        for method in METHOD_SEQUENCE:
            method_row = row.get("methods", {}).get(method, {})
            adjusted_method_row = row.get("adjusted_methods", {}).get(method, {})
            for section in ("opening", "inward", "outward", "closing"):
                method_bucket = method_row.get(section, {})
                adj_bucket = adjusted_method_row.get(section, {})
                agg["methods"][method][section]["qty"] += _to_decimal(method_bucket.get("qty"))
                agg["methods"][method][section]["value"] += _to_decimal(method_bucket.get("value"))
                agg["adjusted_methods"][method][section]["qty"] += _to_decimal(adj_bucket.get("qty"))
                agg["adjusted_methods"][method][section]["value"] += _to_decimal(adj_bucket.get("value"))

    rows: list[dict[str, Any]] = []
    for key in sorted(grouped.keys(), key=lambda k: (grouped[k]["godown"], grouped[k]["item_name"], grouped[k]["unit"] or "")):
        agg = grouped[key]
        method_out: dict[str, Any] = {}
        adjusted_method_out: dict[str, Any] = {}
        for method in METHOD_SEQUENCE:
            method_out[method] = {
                section: {
                    "qty": _as_float(agg["methods"][method][section]["qty"], 3),
                    "rate": _as_float(
                        _safe_rate(agg["methods"][method][section]["value"], agg["methods"][method][section]["qty"])
                    ),
                    "value": _as_float(agg["methods"][method][section]["value"]),
                }
                for section in ("opening", "inward", "outward", "closing")
            }
            adjusted_method_out[method] = {
                section: {
                    "qty": _as_float(agg["adjusted_methods"][method][section]["qty"], 3),
                    "rate": _as_float(
                        _safe_rate(
                            agg["adjusted_methods"][method][section]["value"],
                            agg["adjusted_methods"][method][section]["qty"],
                        )
                    ),
                    "value": _as_float(agg["adjusted_methods"][method][section]["value"]),
                }
                for section in ("opening", "inward", "outward", "closing")
            }

        row_out = {
            "item_name": agg["item_name"],
            "godown": agg["godown"],
            "unit": agg["unit"],
            "opening_qty": _as_float(agg["opening_qty"], 3),
            "opening_rate": _as_float(_safe_rate(agg["opening_value"], agg["opening_qty"])),
            "opening_value": _as_float(agg["opening_value"]),
            "inward_qty": _as_float(agg["inward_qty"], 3),
            "inward_rate": _as_float(_safe_rate(agg["inward_value"], agg["inward_qty"])),
            "inward_value": _as_float(agg["inward_value"]),
            "adjusted_inward_rate": _as_float(_safe_rate(agg["adjusted_inward_value"], agg["inward_qty"])),
            "adjusted_inward_value": _as_float(agg["adjusted_inward_value"]),
            "unallocated_value_only_inward": _as_float(agg["unallocated_value_only_inward"]),
            "outward_qty": _as_float(agg["outward_qty"], 3),
            "outward_rate": _as_float(_safe_rate(agg["outward_value"], agg["outward_qty"])),
            "outward_value": _as_float(agg["outward_value"]),
            "closing_qty": _as_float(agg["closing_qty"], 3),
            "methods": method_out,
            "adjusted_methods": adjusted_method_out,
        }
        if include_zero_rows or not _is_zero_valuation_row(row_out):
            rows.append(row_out)

    totals_common = {
        "opening_qty": sum((_to_decimal(row.get("opening_qty")) for row in rows), ZERO),
        "opening_value": sum((_to_decimal(row.get("opening_value")) for row in rows), ZERO),
        "inward_qty": sum((_to_decimal(row.get("inward_qty")) for row in rows), ZERO),
        "inward_value": sum((_to_decimal(row.get("inward_value")) for row in rows), ZERO),
        "outward_qty": sum((_to_decimal(row.get("outward_qty")) for row in rows), ZERO),
        "outward_value": sum((_to_decimal(row.get("outward_value")) for row in rows), ZERO),
        "closing_qty": sum((_to_decimal(row.get("closing_qty")) for row in rows), ZERO),
        "adjusted_inward_value": sum((_to_decimal(row.get("adjusted_inward_value")) for row in rows), ZERO),
        "unallocated_value_only_inward": sum((_to_decimal(row.get("unallocated_value_only_inward")) for row in rows), ZERO),
    }
    totals_by_method: dict[str, ValuationSummary] = {method: ValuationSummary() for method in METHOD_SEQUENCE}
    totals_adjusted_by_method: dict[str, ValuationSummary] = {method: ValuationSummary() for method in METHOD_SEQUENCE}
    for row in rows:
        for method in METHOD_SEQUENCE:
            for section in ("opening", "inward", "outward", "closing"):
                sec = row.get("methods", {}).get(method, {}).get(section, {})
                totals_bucket = getattr(totals_by_method[method], section)
                totals_bucket.qty += _to_decimal(sec.get("qty"))
                totals_bucket.value += _to_decimal(sec.get("value"))

                adj_sec = row.get("adjusted_methods", {}).get(method, {}).get(section, {})
                totals_adj_bucket = getattr(totals_adjusted_by_method[method], section)
                totals_adj_bucket.qty += _to_decimal(adj_sec.get("qty"))
                totals_adj_bucket.value += _to_decimal(adj_sec.get("value"))

    totals = {
        "opening_qty": _as_float(totals_common["opening_qty"], 3),
        "inward_qty": _as_float(totals_common["inward_qty"], 3),
        "outward_qty": _as_float(totals_common["outward_qty"], 3),
        "closing_qty": _as_float(totals_common["closing_qty"], 3),
        "opening_rate": _as_float(_safe_rate(totals_common["opening_value"], totals_common["opening_qty"])),
        "opening_value": _as_float(totals_common["opening_value"]),
        "inward_rate": _as_float(_safe_rate(totals_common["inward_value"], totals_common["inward_qty"])),
        "inward_value": _as_float(totals_common["inward_value"]),
        "adjusted_inward_rate": _as_float(_safe_rate(totals_common["adjusted_inward_value"], totals_common["inward_qty"])),
        "adjusted_inward_value": _as_float(totals_common["adjusted_inward_value"]),
        "unallocated_value_only_inward": _as_float(totals_common["unallocated_value_only_inward"]),
        "outward_rate": _as_float(_safe_rate(totals_common["outward_value"], totals_common["outward_qty"])),
        "outward_value": _as_float(totals_common["outward_value"]),
        "methods": {
            method: _serialize_summary(summary)
            for method, summary in totals_by_method.items()
        },
        "adjusted_methods": {
            method: _serialize_summary(summary)
            for method, summary in totals_adjusted_by_method.items()
        },
    }

    meta = dict(item_level.get("meta") or {})
    meta["scope"] = "godown_unit"
    meta["opening_note"] = (
        "Godown-level adjusted valuation is aggregated from item + godown movements."
    )
    return {
        "meta": meta,
        "totals": totals,
        "rows": rows,
    }


def _explain_row_match_key(row: dict[str, Any]) -> tuple[Any, ...]:
    qty = _to_decimal(row.get("qty"))
    return (
        int(row.get("voucher_id") or 0),
        str(row.get("voucher_date") or ""),
        _normalize(row.get("voucher_type")),
        _normalize(row.get("voucher_number")),
        _normalize(row.get("particulars")),
        _normalize(row.get("direction")),
        _decimal_string(abs(qty), "0.001"),
    )


def _attach_adjusted_input_columns(
    adjusted_trace: dict[str, Any],
    base_trace: dict[str, Any] | None,
) -> None:
    adjusted_rows = adjusted_trace.get("period_events") if isinstance(adjusted_trace, dict) else None
    if not isinstance(adjusted_rows, list):
        return

    base_rows = base_trace.get("period_events") if isinstance(base_trace, dict) else None
    rows_by_key: dict[tuple[Any, ...], list[dict[str, Any]]] = defaultdict(list)
    if isinstance(base_rows, list):
        for base_row in base_rows:
            if isinstance(base_row, dict):
                rows_by_key[_explain_row_match_key(base_row)].append(base_row)

    for row in adjusted_rows:
        if not isinstance(row, dict):
            continue
        key = _explain_row_match_key(row)
        candidates = rows_by_key.get(key)
        base_row = candidates.pop(0) if candidates else None
        before_value = _to_decimal(base_row.get("input_value")) if isinstance(base_row, dict) else _to_decimal(row.get("input_value"))
        before_rate = _to_decimal(base_row.get("input_rate")) if isinstance(base_row, dict) else _to_decimal(row.get("input_rate"))
        after_value = _to_decimal(row.get("input_value"))
        after_rate = _to_decimal(row.get("input_rate"))
        allocation = after_value - before_value
        if abs(allocation) < Decimal("0.000001"):
            allocation = ZERO
        row["input_rate_before_adj"] = _as_float(before_rate)
        row["input_value_before_adj"] = _as_float(before_value)
        row["allocation_amount"] = _as_float(allocation)
        row["input_rate_after_adj"] = _as_float(after_rate)
        row["input_value_after_adj"] = _as_float(after_value)


def stock_valuation_adjusted_explain(
    db: Session,
    company_id: int,
    item_name: str,
    date_from: str | date,
    date_to: str | date,
    method: str,
    section: str,
    metric: str,
    *,
    godown: str | None = None,
    exclude_exact_match_stock_journal_pairs: bool = False,
    adjusted: bool = False,
) -> dict[str, Any]:
    start_date = _parse_date(date_from)
    end_date = _parse_date(date_to)
    if end_date < start_date:
        start_date, end_date = end_date, start_date

    item_name = (item_name or "").strip()
    if not item_name:
        return {"meta": {}, "summary": {}, "rows": [], "closing_layers": [], "formula_lines": []}

    method = _normalize_method(method)
    section = (section or "closing").strip().lower()
    if section not in {"opening", "inward", "outward", "closing"}:
        section = "closing"
    metric = (metric or "value").strip().lower()
    if metric not in {"rate", "value"}:
        metric = "value"

    item_key = _normalize(item_name)
    godown_filter_norm = _normalize(godown)
    apply_pre_period_rollforward = bool(godown_filter_norm) or (start_date != _financial_year_start(start_date))

    opening_qty = ZERO
    opening_value = ZERO
    nonzero_amount_for_item = _items_with_nonzero_amount_movement(
        db,
        company_id,
        start_date,
        end_date,
        item_search=item_name,
        godown_filter_norm=godown_filter_norm or None,
    )
    sm = (
        db.query(StockItemMaster)
        .filter(StockItemMaster.company_id == company_id)
        .filter(StockItemMaster.name.ilike(item_name))
        .first()
    )
    if sm:
        if godown_filter_norm:
            godown_map = _godown_opening_map_from_extra(sm.extra)
            selected = godown_map.get(godown_filter_norm)
            if selected is not None:
                opening_qty = selected[1]
                opening_value = selected[2]
        else:
            opening_qty = _to_decimal(sm.opening_balance_qty)
            opening_value = abs(_to_decimal(sm.opening_balance_value))
            if opening_value == ZERO and item_key in nonzero_amount_for_item:
                opening_qty = ZERO

    allocations = _allocations_for_company(db, company_id, active_only=True)
    target_alloc_map: dict[str, Decimal] = defaultdict(lambda: ZERO)
    source_alloc_map: dict[str, Decimal] = defaultdict(lambda: ZERO)
    for row in allocations:
        target_alloc_map[row.target_signature_hash] += _to_decimal(row.allocation_value)
        source_alloc_map[row.source_signature_hash] += _to_decimal(row.allocation_value)

    inv_rows = _load_rows_for_company(db, company_id, end_date=end_date)
    occurrence_map: dict[tuple[Any, ...], int] = defaultdict(int)
    raw_rows: list[tuple[MovementRow, bool, str | None]] = []
    value_only_rows: list[tuple[MovementRow, str | None]] = []
    for (
        _line_id,
        voucher_id,
        voucher_date,
        voucher_type,
        voucher_number,
        party_name,
        narration,
        row_item_name,
        row_godown,
        quantity,
        _rate,
        amount,
        line_extra,
    ) in inv_rows:
        if not _is_stock_affecting_voucher(voucher_type):
            continue
        if _normalize(row_item_name) != item_key:
            continue
        godown_name = (str(row_godown or "").strip() or "Main Location")
        godown_norm = _normalize(godown_name)
        if godown_filter_norm and godown_norm != godown_filter_norm:
            continue

        qty = _to_decimal(quantity)
        amt = _to_decimal(amount)
        if qty == ZERO and amt == ZERO:
            continue
        if qty == ZERO and not _include_value_only_movement(voucher_type, line_extra):
            continue

        extra_direction = _line_direction_from_extra(line_extra)
        direction = extra_direction or _classify_direction(voucher_type, qty, amt)
        if qty == ZERO:
            direction = _value_only_direction(voucher_type, direction)
        source_norm = _normalize(line_extra.get("source") if isinstance(line_extra, dict) else None)
        particulars = (str(party_name or "").strip() or str(narration or "").strip() or str(row_item_name))
        movement = MovementRow(
            voucher_id=voucher_id,
            voucher_date=voucher_date,
            item_name=str(row_item_name),
            godown=godown_name,
            voucher_type=voucher_type or "",
            source_tag=(line_extra.get("source") if isinstance(line_extra, dict) else None),
            qty=abs(qty),
            value=(amt if qty == ZERO else abs(amt)),
            direction=direction,
            voucher_number=voucher_number,
            particulars=particulars,
            is_value_only=qty == ZERO,
        )

        signature_hash: str | None = None
        is_purchase_inward = _is_purchase_inward_voucher(voucher_type, direction, abs(qty))
        if qty == ZERO and direction == "in":
            kind = _CANDIDATE_KIND_VALUE_ONLY
            occ_key = (
                voucher_id,
                kind,
                item_key,
                godown_norm,
                direction,
                _decimal_string(abs(qty), "0.001"),
                _decimal_string(abs(amt), "0.01"),
                source_norm,
            )
            occurrence_map[occ_key] += 1
            payload = _candidate_signature_payload(
                kind=kind,
                voucher_date=voucher_date,
                voucher_type=voucher_type,
                voucher_number=voucher_number,
                item_key=item_key,
                godown_key=godown_norm,
                direction=direction,
                qty_abs=abs(qty),
                amount_abs=abs(amt),
                source=source_norm,
                occurrence=occurrence_map[occ_key],
            )
            signature_hash = _signature_hash(payload)
        elif is_purchase_inward:
            kind = _CANDIDATE_KIND_PURCHASE
            occ_key = (
                voucher_id,
                kind,
                item_key,
                godown_norm,
                direction,
                _decimal_string(abs(qty), "0.001"),
                _decimal_string(abs(amt), "0.01"),
                source_norm,
            )
            occurrence_map[occ_key] += 1
            payload = _candidate_signature_payload(
                kind=kind,
                voucher_date=voucher_date,
                voucher_type=voucher_type,
                voucher_number=voucher_number,
                item_key=item_key,
                godown_key=godown_norm,
                direction=direction,
                qty_abs=abs(qty),
                amount_abs=abs(amt),
                source=source_norm,
                occurrence=occurrence_map[occ_key],
            )
            signature_hash = _signature_hash(payload)

        if qty == ZERO:
            value_only_rows.append((movement, signature_hash))
        else:
            raw_rows.append((movement, is_purchase_inward, signature_hash))

    base_all_movements = _net_reversal_pairs([row[0] for row in raw_rows])
    if exclude_exact_match_stock_journal_pairs:
        base_all_movements = _exclude_exact_match_stock_journal_qty_pairs(
            base_all_movements,
            group_by_godown=bool(godown_filter_norm),
        )
    base_all_movements = _net_same_voucher_item_godown_stock_journal_moves(base_all_movements)

    adjusted_all_movements: list[MovementRow] = []
    for movement, is_purchase_inward, signature_hash in raw_rows:
        adjusted_movement = MovementRow(
            voucher_id=movement.voucher_id,
            voucher_date=movement.voucher_date,
            item_name=movement.item_name,
            godown=movement.godown,
            voucher_type=movement.voucher_type,
            source_tag=movement.source_tag,
            qty=movement.qty,
            value=movement.value,
            direction=movement.direction,
            voucher_number=movement.voucher_number,
            particulars=movement.particulars,
            is_value_only=False,
        )
        if is_purchase_inward and signature_hash:
            adjusted_movement.value += target_alloc_map.get(signature_hash, ZERO)
        adjusted_all_movements.append(adjusted_movement)
    adjusted_all_movements = _net_reversal_pairs(adjusted_all_movements)
    if exclude_exact_match_stock_journal_pairs:
        adjusted_all_movements = _exclude_exact_match_stock_journal_qty_pairs(
            adjusted_all_movements,
            group_by_godown=bool(godown_filter_norm),
        )
    adjusted_all_movements = _net_same_voucher_item_godown_stock_journal_moves(adjusted_all_movements)

    value_only_movements = [row[0] for row in value_only_rows if row[0].voucher_date >= start_date]
    base_pre_movements = [movement for movement in base_all_movements if movement.voucher_date < start_date]
    base_period_movements = [movement for movement in base_all_movements if movement.voucher_date >= start_date]
    adjusted_pre_movements = [movement for movement in adjusted_all_movements if movement.voucher_date < start_date]
    adjusted_period_movements = [movement for movement in adjusted_all_movements if movement.voucher_date >= start_date]

    if adjusted:
        pre_movements = adjusted_pre_movements
        period_movements = adjusted_period_movements
        period_value_only: list[MovementRow] = []
    else:
        pre_movements = base_pre_movements
        period_movements = base_period_movements
        period_value_only = value_only_movements

    summary, trace = _build_method_summary(
        method,
        opening_qty,
        opening_value,
        start_date,
        pre_movements if apply_pre_period_rollforward else [],
        period_movements,
        period_value_only,
        include_trace=True,
    )
    trace = trace or {"opening_events": [], "period_events": [], "closing_layers": [], "notes": []}

    if adjusted:
        trace["notes"].append("Adjusted mode applies tagged value-only allocations into purchase inward values.")
        unallocated_value_only = ZERO
        for movement, signature_hash in value_only_rows:
            if movement.voucher_date < start_date or movement.direction != "in":
                continue
            unallocated_value_only += max(ZERO, abs(movement.value) - source_alloc_map.get(signature_hash or "", ZERO))
        if unallocated_value_only > ZERO:
            trace["notes"].append(
                f"Unallocated value-only inward excluded from adjusted valuation: {_as_float(unallocated_value_only)}"
            )
        _, base_compare_trace = _build_method_summary(
            method,
            opening_qty,
            opening_value,
            start_date,
            base_pre_movements if apply_pre_period_rollforward else [],
            base_period_movements,
            [],
            include_trace=True,
        )
        _attach_adjusted_input_columns(trace, base_compare_trace)

    if section == "opening":
        rows = trace["opening_events"]
    elif section == "inward":
        rows = [row for row in trace["period_events"] if row.get("direction") == "in"]
    elif section == "outward":
        rows = [row for row in trace["period_events"] if row.get("direction") == "out"]
    else:
        rows = trace["closing_layers"] if trace["closing_layers"] else trace["period_events"]

    method_label = METHOD_LABELS[method] + (" (Adjusted)" if adjusted else "")
    return {
        "meta": {
            "method": method,
            "method_label": method_label,
            "section": section,
            "metric": metric,
            "item_name": item_name,
            "godown": godown or "All Godowns",
            "date_from": start_date.isoformat(),
            "date_to": end_date.isoformat(),
            "exclude_exact_match_stock_journal_pairs": bool(exclude_exact_match_stock_journal_pairs),
            "adjusted": bool(adjusted),
        },
        "summary": _serialize_summary(summary),
        "rows": rows,
        "opening_events": trace["opening_events"],
        "period_events": trace["period_events"],
        "closing_layers": trace["closing_layers"],
        "formula_lines": _build_explain_formula_lines(method, section, summary),
        "notes": trace["notes"],
    }

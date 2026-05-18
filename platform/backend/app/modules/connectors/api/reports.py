from typing import Optional, Any
import re

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import and_, case, func as sqlfunc, or_
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.models.company import Company
from app.models.masters import GroupMaster, LedgerMaster, StockItemMaster, VoucherTypeMaster
from app.models.raw_xml import RawXmlStore
from app.models.sync import SyncRun
from app.models.tenancy import EntityBook, EntityBranch, EntityGstin
from app.models.voucher import (
    VoucherCostAllocation,
    VoucherHeader,
    VoucherInventoryLine,
    VoucherLedgerLine,
    VoucherTaxLine,
)
from app.modules.connectors.services.stock_reconciliation import (
    compute_stock_valuation_report,
    compute_stock_reconciliation,
    compute_voucher_wise_stock_movement_report,
    stock_valuation_explain,
    stock_reconciliation_drilldown,
)
from app.modules.connectors.services.stock_valuation_adjusted import (
    collect_stock_value_adjustment_candidates,
    compute_stock_valuation_adjusted_godown_report,
    compute_stock_valuation_adjusted_report,
    create_or_update_stock_value_adjustment_allocation,
    create_or_update_stock_value_adjustment_allocation_by_voucher,
    delete_stock_value_adjustment_allocation,
    list_stock_value_adjustment_allocations,
    list_unallocated_value_only_vouchers,
    rebuild_stock_value_adjustment_tag_links,
    run_stock_value_adjustment_auto_tag,
    stock_valuation_adjusted_explain,
    update_stock_value_adjustment_allocation,
)
from app.modules.connectors.services.stock_movement_cache import rebuild_daily_stock_movements_for_range
from datetime import date
from decimal import Decimal, InvalidOperation
from app.schemas.sync import (
    DashboardStats,
    SyncRunOut,
    VoucherCostAllocationOut,
    VoucherDetailOut,
    VoucherHeaderOut,
    VoucherInventoryLineOut,
    VoucherLedgerLineOut,
    VoucherTaxLineOut,
)

router = APIRouter(prefix="/api/reports", tags=["Extracted Data"])


_VOUCHER_CATEGORIES = {
    "sale",
    "purchase",
    "journal",
    "stock_journal",
    "payment",
    "receipt",
    "contra",
    "debit_note",
    "credit_note",
    "delivery_note",
    "receipt_note",
    "order",
    "proforma",
    "other",
}

_REGISTER_CATEGORIES = {
    "sale",
    "purchase",
    "debit_note",
    "credit_note",
    "payment",
    "receipt",
    "contra",
    "journal",
    "stock_journal",
}

_REGISTER_LABELS = {
    "sale": "Sales Register",
    "purchase": "Purchase Register",
    "debit_note": "Debit Note Register",
    "credit_note": "Credit Note Register",
    "payment": "Payment Register",
    "receipt": "Receipt Register",
    "contra": "Contra Register",
    "journal": "Journal Register",
    "stock_journal": "Stock Journal Register",
}

_LEDGER_TAX_TAGS = {"normal", "rcm", "import", "ignore"}


def _normalize_voucher_category(value: Optional[str]) -> Optional[str]:
    if not value:
        return None
    txt = value.strip().lower().replace("-", "_").replace(" ", "_")
    aliases = {
        "sales": "sale",
        "purchases": "purchase",
        "stockjournal": "stock_journal",
        "debitnote": "debit_note",
        "creditnote": "credit_note",
        "deliverynote": "delivery_note",
        "receiptnote": "receipt_note",
    }
    txt = aliases.get(txt, txt)
    return txt if txt in _VOUCHER_CATEGORIES else None


def _normalize_group_key(value: Optional[str]) -> str:
    return " ".join((value or "").strip().lower().split())


def _is_root_primary_group(value: Optional[str]) -> bool:
    return _normalize_group_key(value) in {"primary", "primary group"}


def _resolve_primary_group(
    parent_name: Optional[str],
    parent_by_key: dict[str, str],
    display_by_key: dict[str, str],
    explicit_primary_by_key: dict[str, str],
) -> Optional[str]:
    current = (parent_name or "").strip()
    if not current:
        return None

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


def _suggest_voucher_category(voucher_type: Optional[str], parent: Optional[str]) -> Optional[str]:
    txt = f"{voucher_type or ''} {parent or ''}".strip().lower()
    if not txt:
        return None
    checks = [
        ("purchase order", "order"),
        ("sales order", "order"),
        ("order", "order"),
        ("proforma", "proforma"),
        ("stock journal", "stock_journal"),
        ("debit note", "debit_note"),
        ("credit note", "credit_note"),
        ("delivery note", "delivery_note"),
        ("delivery challan", "delivery_note"),
        ("receipt note", "receipt_note"),
        ("payment", "payment"),
        ("receipt", "receipt"),
        ("contra", "contra"),
        ("journal", "journal"),
        ("sales", "sale"),
        ("sale", "sale"),
        ("purchases", "purchase"),
        ("purchase", "purchase"),
    ]
    for needle, category in checks:
        if needle in txt:
            return category
    return None


def _voucher_types_for_category(db: Session, company_id: int, category: str) -> set[str]:
    company = db.query(Company).filter(Company.id == company_id).first()
    raw_map = company.voucher_type_category_map if company else {}
    explicit_map: dict[str, str] = {}
    if isinstance(raw_map, dict):
        for k, v in raw_map.items():
            if not isinstance(k, str):
                continue
            cat = _normalize_voucher_category(v if isinstance(v, str) else None)
            if cat:
                explicit_map[k.strip()] = cat

    parent_map = dict(
        db.query(VoucherTypeMaster.name, VoucherTypeMaster.parent)
        .filter(VoucherTypeMaster.company_id == company_id)
        .all()
    )
    known_types = {
        vt
        for (vt,) in (
            db.query(VoucherHeader.voucher_type)
            .filter(VoucherHeader.company_id == company_id)
            .filter(VoucherHeader.voucher_type.isnot(None))
            .distinct()
            .all()
        )
        if isinstance(vt, str) and vt.strip()
    }
    known_types.update(name for name in parent_map.keys() if isinstance(name, str) and name.strip())

    out: set[str] = set()
    for vt in known_types:
        effective = explicit_map.get(vt) or _suggest_voucher_category(vt, parent_map.get(vt))
        if effective == category:
            out.add(vt)
    return out


def _apply_voucher_type_filter(query, voucher_type: Optional[str], db: Session, company_id: Optional[int]):
    if not voucher_type:
        return query
    vt = voucher_type.strip()
    if not vt:
        return query

    category = _normalize_voucher_category(vt)
    if category:
        if company_id:
            typed = _voucher_types_for_category(db, company_id, category)
            if typed:
                return query.filter(VoucherHeader.voucher_type.in_(typed))
            return query.filter(VoucherHeader.voucher_type.ilike(f"%{vt}%"))

        if category == "sale":
            return query.filter(VoucherHeader.voucher_type.ilike("Sales%"))
        if category == "purchase":
            return query.filter(VoucherHeader.voucher_type.ilike("Purchase%"))
        if category == "journal":
            return query.filter(VoucherHeader.voucher_type.ilike("%Journal%"))
        if category == "stock_journal":
            return query.filter(VoucherHeader.voucher_type.ilike("%Stock Journal%"))
        return query.filter(VoucherHeader.voucher_type.ilike(f"%{vt}%"))

    return query.filter(VoucherHeader.voucher_type == vt)


def _to_float(value: Any) -> float:
    try:
        if value is None:
            return 0.0
        return float(value)
    except Exception:
        return 0.0


def _to_bool(value: Any) -> bool:
    if isinstance(value, bool):
        return value
    if isinstance(value, (int, float)):
        return value != 0
    if isinstance(value, str):
        return value.strip().lower() in {"1", "true", "yes", "y"}
    return False


def _voucher_tax_side(voucher_type: Optional[str]) -> Optional[str]:
    category = _suggest_voucher_category(voucher_type, None)
    if category in {"sale", "credit_note"}:
        return "output"
    if category in {"purchase", "debit_note"}:
        return "input"

    txt = (voucher_type or "").strip().lower()
    if not txt:
        return None
    if any(token in txt for token in ("sale", "sales", "credit note", "credit_note")):
        return "output"
    if any(token in txt for token in ("purchase", "purchases", "debit note", "debit_note")):
        return "input"
    return None


def _tax_component(tax_type: Optional[str]) -> Optional[str]:
    txt = (tax_type or "").upper()
    if "IGST" in txt:
        return "igst"
    if "CGST" in txt:
        return "cgst"
    if "SGST" in txt or "UTGST" in txt:
        return "sgst"
    if "CESS" in txt:
        return "cess"
    return None


def _classify_tax_flags(tax_type: Optional[str], ledger_name: Optional[str], extra: Any) -> tuple[bool, bool]:
    merged_text = f"{tax_type or ''} {ledger_name or ''}".upper()
    normalized = re.sub(r"[^A-Z0-9]+", " ", merged_text).strip()
    padded = f" {normalized} "
    text_is_rcm = (
        " RCM " in padded
        or " REVERSE CHARGE " in padded
        or " REVERSECHARGE " in padded
        or " REV CHARGE " in padded
    )
    text_is_import = (
        " IMPORT " in padded
        or " CUSTOMS " in padded
        or " BILL OF ENTRY " in padded
        or " BOE " in padded
        or " OVERSEAS " in padded
    )
    if isinstance(extra, dict):
        extra_is_rcm = _to_bool(extra.get("is_rcm"))
        extra_is_import = _to_bool(extra.get("is_import"))
    else:
        extra_is_rcm = False
        extra_is_import = False
    return (text_is_rcm or extra_is_rcm, text_is_import or extra_is_import)


def _normalize_ledger_key(name: Optional[str]) -> str:
    return re.sub(r"\s+", " ", (name or "").strip().lower())


def _normalize_ledger_tax_tag(value: Optional[str]) -> Optional[str]:
    if not value:
        return None
    txt = value.strip().lower().replace("-", "_").replace(" ", "_")
    aliases = {
        "gst": "normal",
        "tax": "normal",
        "default": "normal",
        "auto": "normal",
    }
    txt = aliases.get(txt, txt)
    return txt if txt in _LEDGER_TAX_TAGS else None


def _load_company_ledger_tax_tag_maps(db: Session, company_ids: set[int]) -> dict[int, dict[str, str]]:
    if not company_ids:
        return {}
    rows = (
        db.query(Company.id, Company.ledger_tax_tag_map)
        .filter(Company.id.in_(company_ids))
        .all()
    )
    out: dict[int, dict[str, str]] = {}
    for cid, raw_map in rows:
        normalized: dict[str, str] = {}
        if isinstance(raw_map, dict):
            for key, value in raw_map.items():
                if not isinstance(key, str):
                    continue
                tag = _normalize_ledger_tax_tag(value if isinstance(value, str) else None)
                if not tag:
                    continue
                normalized[_normalize_ledger_key(key)] = tag
        out[int(cid)] = normalized
    return out


def _parse_iso_date(value: str, field_name: str) -> date:
    try:
        return date.fromisoformat(value)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Invalid {field_name}. Use YYYY-MM-DD.") from exc


def _ensure_dimension_belongs_to_entity(
    db: Session,
    *,
    company_id: Optional[int],
    branch_id: Optional[int],
    entity_gstin_id: Optional[int],
    entity_book_id: Optional[int],
) -> None:
    if not company_id:
        return

    if branch_id is not None:
        branch_exists = (
            db.query(EntityBranch.id)
            .filter(EntityBranch.id == branch_id, EntityBranch.entity_id == company_id)
            .first()
        )
        if not branch_exists:
            raise HTTPException(status_code=400, detail="branch_id does not belong to selected entity")

    if entity_gstin_id is not None:
        gstin_exists = (
            db.query(EntityGstin.id)
            .filter(EntityGstin.id == entity_gstin_id, EntityGstin.entity_id == company_id)
            .first()
        )
        if not gstin_exists:
            raise HTTPException(status_code=400, detail="entity_gstin_id does not belong to selected entity")

    if entity_book_id is not None:
        book_exists = (
            db.query(EntityBook.id)
            .filter(EntityBook.id == entity_book_id, EntityBook.entity_id == company_id)
            .first()
        )
        if not book_exists:
            raise HTTPException(status_code=400, detail="entity_book_id does not belong to selected entity")


def _apply_voucher_scope_filters(
    query,
    *,
    company_id: Optional[int] = None,
    entity_id: Optional[int] = None,
    branch_id: Optional[int] = None,
    entity_gstin_id: Optional[int] = None,
    entity_book_id: Optional[int] = None,
):
    if company_id:
        query = query.filter(VoucherHeader.company_id == company_id)
    if entity_id:
        query = query.filter(VoucherHeader.entity_id == entity_id)
    if branch_id:
        query = query.filter(VoucherHeader.branch_id == branch_id)
    if entity_gstin_id:
        query = query.filter(VoucherHeader.entity_gstin_id == entity_gstin_id)
    if entity_book_id:
        query = query.filter(VoucherHeader.entity_book_id == entity_book_id)
    return query


@router.get("/dashboard", response_model=DashboardStats)
def dashboard_stats(company_id: Optional[int] = None, db: Session = Depends(get_db)):
    if company_id:
        total_companies = db.query(sqlfunc.count(Company.id)).filter(Company.id == company_id).scalar() or 0
        active_companies = (
            db.query(sqlfunc.count(Company.id))
            .filter(Company.id == company_id, Company.is_active == True)
            .scalar()
            or 0
        )
        total_vouchers = (
            db.query(sqlfunc.count(VoucherHeader.id)).filter(VoucherHeader.company_id == company_id).scalar()
            or 0
        )
        total_ledgers = db.query(sqlfunc.count(LedgerMaster.id)).filter(LedgerMaster.company_id == company_id).scalar() or 0
        total_stock = (
            db.query(sqlfunc.count(StockItemMaster.id)).filter(StockItemMaster.company_id == company_id).scalar()
            or 0
        )
        last_sync_row = (
            db.query(SyncRun)
            .filter(SyncRun.status == "success", SyncRun.company_id == company_id)
            .order_by(SyncRun.finished_at.desc())
            .first()
        )
        recent = db.query(SyncRun).filter(SyncRun.company_id == company_id).order_by(SyncRun.id.desc()).limit(10).all()
        type_counts = dict(
            db.query(VoucherHeader.voucher_type, sqlfunc.count(VoucherHeader.id))
            .filter(VoucherHeader.company_id == company_id)
            .group_by(VoucherHeader.voucher_type)
            .all()
        )
    else:
        total_companies = db.query(sqlfunc.count(Company.id)).scalar() or 0
        active_companies = db.query(sqlfunc.count(Company.id)).filter(Company.is_active == True).scalar() or 0
        total_vouchers = db.query(sqlfunc.count(VoucherHeader.id)).scalar() or 0
        total_ledgers = db.query(sqlfunc.count(LedgerMaster.id)).scalar() or 0
        total_stock = db.query(sqlfunc.count(StockItemMaster.id)).scalar() or 0
        last_sync_row = db.query(SyncRun).filter(SyncRun.status == "success").order_by(SyncRun.finished_at.desc()).first()
        recent = db.query(SyncRun).order_by(SyncRun.id.desc()).limit(10).all()
        type_counts = dict(
            db.query(VoucherHeader.voucher_type, sqlfunc.count(VoucherHeader.id))
            .group_by(VoucherHeader.voucher_type)
            .all()
        )

    return DashboardStats(
        total_companies=total_companies,
        active_companies=active_companies,
        total_vouchers=total_vouchers,
        total_ledgers=total_ledgers,
        total_stock_items=total_stock,
        last_sync=last_sync_row.finished_at if last_sync_row else None,
        recent_syncs=[SyncRunOut.model_validate(s) for s in recent],
        voucher_type_counts=type_counts,
    )


@router.get("/vouchers", response_model=dict)
def list_vouchers(
    company_id: Optional[int] = None,
    entity_id: Optional[int] = None,
    branch_id: Optional[int] = None,
    entity_gstin_id: Optional[int] = None,
    entity_book_id: Optional[int] = None,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    voucher_type: Optional[str] = None,
    search: Optional[str] = None,
    page: int = 1,
    page_size: int = 50,
    db: Session = Depends(get_db),
):
    q = db.query(VoucherHeader)
    _ensure_dimension_belongs_to_entity(
        db,
        company_id=company_id,
        branch_id=branch_id,
        entity_gstin_id=entity_gstin_id,
        entity_book_id=entity_book_id,
    )
    q = _apply_voucher_scope_filters(
        q,
        company_id=company_id,
        entity_id=entity_id,
        branch_id=branch_id,
        entity_gstin_id=entity_gstin_id,
        entity_book_id=entity_book_id,
    )
    if date_from:
        q = q.filter(VoucherHeader.voucher_date >= date_from)
    if date_to:
        q = q.filter(VoucherHeader.voucher_date <= date_to)
    q = _apply_voucher_type_filter(q, voucher_type, db=db, company_id=company_id or entity_id)
    if search:
        q = q.filter(
            (VoucherHeader.party_name.ilike(f"%{search}%"))
            | (VoucherHeader.voucher_number.ilike(f"%{search}%"))
            | (VoucherHeader.narration.ilike(f"%{search}%"))
        )

    total = q.count()
    items = (
        q.order_by(VoucherHeader.voucher_date.desc(), VoucherHeader.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
        .all()
    )

    return {
        "total": total,
        "page": page,
        "page_size": page_size,
        "items": [VoucherHeaderOut.model_validate(v) for v in items],
    }


@router.get("/registers", response_model=dict)
def list_registers(
    company_id: int,
    register_type: str = "sale",
    branch_id: Optional[int] = None,
    entity_gstin_id: Optional[int] = None,
    entity_book_id: Optional[int] = None,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    search: Optional[str] = None,
    page: int = 1,
    page_size: int = 100,
    db: Session = Depends(get_db),
):
    category = _normalize_voucher_category(register_type)
    if not category:
        category = _normalize_voucher_category((register_type or "").replace("register", "").strip())
    if category not in _REGISTER_CATEGORIES:
        raise HTTPException(status_code=400, detail=f"Unsupported register_type '{register_type}'")

    company = db.query(Company).filter(Company.id == company_id).first()
    if not company:
        raise HTTPException(status_code=404, detail="Company not found")
    _ensure_dimension_belongs_to_entity(
        db,
        company_id=company_id or entity_id,
        branch_id=branch_id,
        entity_gstin_id=entity_gstin_id,
        entity_book_id=entity_book_id,
    )

    if page < 1:
        page = 1
    if page_size not in (50, 100, 250, 500, 1000):
        page_size = 100

    voucher_types = _voucher_types_for_category(db, company_id, category)
    if not voucher_types:
        return {
            "meta": {
                "company_id": company_id,
                "register_type": category,
                "register_label": _REGISTER_LABELS.get(category, category),
                "mapped_voucher_types": [],
                "branch_id": branch_id,
                "entity_gstin_id": entity_gstin_id,
                "entity_book_id": entity_book_id,
                "date_from": date_from,
                "date_to": date_to,
            },
            "total": 0,
            "page": page,
            "page_size": page_size,
            "totals": {
                "taxable_amount": 0.0,
                "cgst_amount": 0.0,
                "sgst_amount": 0.0,
                "igst_amount": 0.0,
                "cess_amount": 0.0,
                "total_tax_amount": 0.0,
                "debit_amount": 0.0,
                "credit_amount": 0.0,
                "total_amount": 0.0,
            },
            "items": [],
        }

    base = (
        db.query(VoucherHeader)
        .filter(VoucherHeader.company_id == company_id)
        .filter(VoucherHeader.voucher_type.in_(voucher_types))
    )
    base = _apply_voucher_scope_filters(
        base,
        branch_id=branch_id,
        entity_gstin_id=entity_gstin_id,
        entity_book_id=entity_book_id,
    )
    if date_from:
        base = base.filter(VoucherHeader.voucher_date >= date_from)
    if date_to:
        base = base.filter(VoucherHeader.voucher_date <= date_to)
    if search:
        base = base.filter(
            or_(
                VoucherHeader.party_name.ilike(f"%{search}%"),
                VoucherHeader.voucher_number.ilike(f"%{search}%"),
                VoucherHeader.narration.ilike(f"%{search}%"),
                VoucherHeader.reference_number.ilike(f"%{search}%"),
            )
        )

    total = base.count()
    vouchers = (
        base.order_by(VoucherHeader.voucher_date.desc(), VoucherHeader.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
        .all()
    )
    voucher_ids = [v.id for v in vouchers]
    if not voucher_ids:
        return {
            "meta": {
                "company_id": company_id,
                "register_type": category,
                "register_label": _REGISTER_LABELS.get(category, category),
                "mapped_voucher_types": sorted(voucher_types),
                "branch_id": branch_id,
                "entity_gstin_id": entity_gstin_id,
                "entity_book_id": entity_book_id,
                "date_from": date_from,
                "date_to": date_to,
            },
            "total": total,
            "page": page,
            "page_size": page_size,
            "totals": {
                "taxable_amount": 0.0,
                "cgst_amount": 0.0,
                "sgst_amount": 0.0,
                "igst_amount": 0.0,
                "cess_amount": 0.0,
                "total_tax_amount": 0.0,
                "debit_amount": 0.0,
                "credit_amount": 0.0,
                "total_amount": 0.0,
            },
            "items": [],
        }

    tax_rows = (
        db.query(
            VoucherTaxLine.voucher_id,
            sqlfunc.upper(sqlfunc.coalesce(VoucherTaxLine.tax_type, "")),
            sqlfunc.sum(sqlfunc.coalesce(VoucherTaxLine.tax_amount, 0)),
            sqlfunc.max(sqlfunc.coalesce(VoucherTaxLine.taxable_amount, 0)),
        )
        .filter(VoucherTaxLine.voucher_id.in_(voucher_ids))
        .group_by(VoucherTaxLine.voucher_id, sqlfunc.upper(sqlfunc.coalesce(VoucherTaxLine.tax_type, "")))
        .all()
    )
    inv_rows = (
        db.query(
            VoucherInventoryLine.voucher_id,
            sqlfunc.sum(sqlfunc.coalesce(VoucherInventoryLine.amount, 0)),
        )
        .filter(VoucherInventoryLine.voucher_id.in_(voucher_ids))
        .group_by(VoucherInventoryLine.voucher_id)
        .all()
    )
    ledger_rows = (
        db.query(
            VoucherLedgerLine.voucher_id,
            sqlfunc.sum(case((VoucherLedgerLine.is_debit == True, VoucherLedgerLine.amount), else_=0)),
            sqlfunc.sum(case((VoucherLedgerLine.is_debit == False, VoucherLedgerLine.amount), else_=0)),
        )
        .filter(VoucherLedgerLine.voucher_id.in_(voucher_ids))
        .group_by(VoucherLedgerLine.voucher_id)
        .all()
    )
    ledger_name_rows = (
        db.query(VoucherLedgerLine.voucher_id, VoucherLedgerLine.ledger_name)
        .filter(VoucherLedgerLine.voucher_id.in_(voucher_ids))
        .order_by(VoucherLedgerLine.voucher_id.asc(), VoucherLedgerLine.id.asc())
        .all()
    )

    tax_map: dict[int, dict[str, float]] = {}
    for voucher_id, tax_type, tax_amount, taxable_amount in tax_rows:
        slot = tax_map.setdefault(
            int(voucher_id),
            {
                "cgst_amount": 0.0,
                "sgst_amount": 0.0,
                "igst_amount": 0.0,
                "cess_amount": 0.0,
                "taxable_amount": 0.0,
            },
        )
        tax_type_u = (tax_type or "").upper()
        amt = abs(_to_float(tax_amount))
        taxable = abs(_to_float(taxable_amount))
        if "CGST" in tax_type_u:
            slot["cgst_amount"] += amt
        elif "SGST" in tax_type_u or "UTGST" in tax_type_u:
            slot["sgst_amount"] += amt
        elif "IGST" in tax_type_u:
            slot["igst_amount"] += amt
        elif "CESS" in tax_type_u:
            slot["cess_amount"] += amt
        slot["taxable_amount"] = max(slot["taxable_amount"], taxable)

    inventory_map = {int(voucher_id): abs(_to_float(amount)) for voucher_id, amount in inv_rows}
    ledger_totals = {
        int(voucher_id): {
            "debit_amount": abs(_to_float(dr)),
            "credit_amount": abs(_to_float(cr)),
        }
        for voucher_id, dr, cr in ledger_rows
    }

    ledger_accounts_map: dict[int, list[str]] = {}
    for voucher_id, ledger_name in ledger_name_rows:
        if not ledger_name:
            continue
        slot = ledger_accounts_map.setdefault(int(voucher_id), [])
        if ledger_name in slot:
            continue
        if len(slot) >= 6:
            continue
        slot.append(ledger_name)

    items = []
    totals = {
        "taxable_amount": 0.0,
        "cgst_amount": 0.0,
        "sgst_amount": 0.0,
        "igst_amount": 0.0,
        "cess_amount": 0.0,
        "total_tax_amount": 0.0,
        "debit_amount": 0.0,
        "credit_amount": 0.0,
        "total_amount": 0.0,
    }

    for voucher in vouchers:
        tax = tax_map.get(voucher.id, {})
        debit_credit = ledger_totals.get(voucher.id, {"debit_amount": 0.0, "credit_amount": 0.0})
        taxable_amount = _to_float(tax.get("taxable_amount"))
        if taxable_amount <= 0:
            taxable_amount = inventory_map.get(voucher.id, 0.0)
        cgst_amount = _to_float(tax.get("cgst_amount"))
        sgst_amount = _to_float(tax.get("sgst_amount"))
        igst_amount = _to_float(tax.get("igst_amount"))
        cess_amount = _to_float(tax.get("cess_amount"))
        total_tax_amount = cgst_amount + sgst_amount + igst_amount + cess_amount
        total_amount = abs(_to_float(voucher.amount))
        if total_amount <= 0:
            total_amount = max(
                taxable_amount + total_tax_amount,
                _to_float(debit_credit.get("debit_amount")),
                _to_float(debit_credit.get("credit_amount")),
            )

        row = {
            "voucher_id": voucher.id,
            "voucher_date": voucher.voucher_date.isoformat() if voucher.voucher_date else None,
            "voucher_number": voucher.voucher_number,
            "voucher_type": voucher.voucher_type,
            "party_name": voucher.party_name,
            "party_gstin": voucher.party_gstin,
            "place_of_supply": voucher.place_of_supply,
            "reference_number": voucher.reference_number,
            "narration": voucher.narration,
            "taxable_amount": taxable_amount,
            "cgst_amount": cgst_amount,
            "sgst_amount": sgst_amount,
            "igst_amount": igst_amount,
            "cess_amount": cess_amount,
            "total_tax_amount": total_tax_amount,
            "debit_amount": _to_float(debit_credit.get("debit_amount")),
            "credit_amount": _to_float(debit_credit.get("credit_amount")),
            "total_amount": total_amount,
            "ledger_accounts": ", ".join(ledger_accounts_map.get(voucher.id, [])),
            "irn": voucher.irn,
            "eway_bill_number": voucher.eway_bill_number,
        }
        items.append(row)
        for key in totals:
            totals[key] += _to_float(row.get(key))

    return {
        "meta": {
            "company_id": company_id,
            "register_type": category,
            "register_label": _REGISTER_LABELS.get(category, category),
            "mapped_voucher_types": sorted(voucher_types),
            "branch_id": branch_id,
            "entity_gstin_id": entity_gstin_id,
            "entity_book_id": entity_book_id,
            "date_from": date_from,
            "date_to": date_to,
        },
        "total": total,
        "page": page,
        "page_size": page_size,
        "totals": totals,
        "items": items,
    }


@router.get("/vouchers/{voucher_id}", response_model=VoucherDetailOut)
def voucher_detail(
    voucher_id: int,
    company_id: Optional[int] = None,
    entity_id: Optional[int] = None,
    branch_id: Optional[int] = None,
    entity_gstin_id: Optional[int] = None,
    entity_book_id: Optional[int] = None,
    db: Session = Depends(get_db),
):
    q = db.query(VoucherHeader).filter(VoucherHeader.id == voucher_id)
    _ensure_dimension_belongs_to_entity(
        db,
        company_id=company_id or entity_id,
        branch_id=branch_id,
        entity_gstin_id=entity_gstin_id,
        entity_book_id=entity_book_id,
    )
    q = _apply_voucher_scope_filters(
        q,
        company_id=company_id,
        entity_id=entity_id,
        branch_id=branch_id,
        entity_gstin_id=entity_gstin_id,
        entity_book_id=entity_book_id,
    )
    header = q.first()
    if not header:
        raise HTTPException(status_code=404, detail="Voucher not found")

    ledger_lines = db.query(VoucherLedgerLine).filter(VoucherLedgerLine.voucher_id == voucher_id).all()
    inventory_lines = db.query(VoucherInventoryLine).filter(VoucherInventoryLine.voucher_id == voucher_id).all()
    tax_lines = db.query(VoucherTaxLine).filter(VoucherTaxLine.voucher_id == voucher_id).all()
    cost_allocations = (
        db.query(VoucherCostAllocation)
        .filter(VoucherCostAllocation.voucher_id == voucher_id)
        .order_by(VoucherCostAllocation.id.asc())
        .all()
    )

    header_out = VoucherHeaderOut.model_validate(header)
    try:
        hx = dict(header_out.extra or {})
        def _first_non_empty(*vals):
            for v in vals:
                if v is None:
                    continue
                if isinstance(v, str) and not v.strip():
                    continue
                return v
            return None

        def _pick_extra(*keys):
            for k in keys:
                v = hx.get(k)
                if isinstance(v, str):
                    if v.strip():
                        return v
                elif v is not None:
                    return v
            return None

        # Normalize alternate/legacy keys into stable UI keys.
        hx["dispatch_from"] = _first_non_empty(
            _pick_extra("dispatch_from", "dispatch_from_place", "dispatch_from_location"),
            header.bill_to_address,
        )
        hx["dispatched_through"] = _first_non_empty(
            _pick_extra("dispatched_through", "dispatch_through"),
            header.transport_mode,
        )
        if not header_out.transporter_name:
            header_out.transporter_name = _pick_extra("carrier_name_agent")
        hx["dispatch_destination"] = _first_non_empty(
            _pick_extra("dispatch_destination", "destination"),
            header.place_of_supply,
        )
        hx["dispatch_doc_no"] = _first_non_empty(
            _pick_extra("dispatch_doc_no", "dispatch_document_no", "basic_order_ref_no"),
            header.reference_number,
            header.voucher_number,
        )
        hx["eway_bill_status"] = _first_non_empty(
            _pick_extra("eway_bill_status", "ewaybill_status", "eway_bill_status_text"),
            _pick_extra("eway_applicable"),
        )
        hx["eway_bill_date"] = _first_non_empty(
            _pick_extra("eway_bill_date", "ewaybill_date", "eway_bill_gen_date"),
        )
        hx["place_of_party"] = _first_non_empty(
            _pick_extra("place_of_party"),
            header.place_of_supply,
        )

        if header.party_name:
            lm = (
                db.query(LedgerMaster)
                .filter(
                    LedgerMaster.company_id == header.company_id,
                    sqlfunc.lower(sqlfunc.trim(LedgerMaster.name))
                    == sqlfunc.lower(sqlfunc.trim(header.party_name)),
                )
                .first()
            )
            if lm:
                hx.setdefault("mailing_name", lm.name)
                hx.setdefault("country", None)
                hx.setdefault("gst_registration_type", None)
                hx.setdefault("party_state", lm.state)
                hx.setdefault("party_pincode", lm.pincode)
                hx.setdefault("party_pan", lm.pan)
                hx.setdefault("party_contact", lm.contact)
                hx.setdefault("party_email", lm.email)
                if not header_out.bill_to_address and lm.address:
                    header_out.bill_to_address = lm.address
                if not header_out.place_of_supply and lm.state:
                    header_out.place_of_supply = lm.state
                if not header_out.party_gstin and getattr(lm, "gstin", None):
                    header_out.party_gstin = lm.gstin
        header_out.extra = {k: v for k, v in hx.items() if v is not None and (not isinstance(v, str) or v.strip())}
    except Exception:
        pass

    return VoucherDetailOut(
        header=header_out,
        ledger_lines=[VoucherLedgerLineOut.model_validate(l) for l in ledger_lines],
        inventory_lines=[VoucherInventoryLineOut.model_validate(i) for i in inventory_lines],
        tax_lines=[VoucherTaxLineOut.model_validate(t) for t in tax_lines],
        cost_allocations=[VoucherCostAllocationOut.model_validate(c) for c in cost_allocations],
    )


@router.get("/book-data")
def book_data(
    company_id: Optional[int] = None,
    entity_id: Optional[int] = None,
    branch_id: Optional[int] = None,
    entity_gstin_id: Optional[int] = None,
    entity_book_id: Optional[int] = None,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    voucher_type: Optional[str] = None,
    account_search: Optional[str] = None,
    search: Optional[str] = None,
    page: int = 1,
    page_size: int = 50,
    db: Session = Depends(get_db),
):
    if page < 1:
        page = 1
    if page_size not in (50, 100, 250, 500):
        page_size = 50

    base = (
        db.query(
            VoucherLedgerLine.id.label("line_id"),
            VoucherHeader.id.label("voucher_id"),
            VoucherHeader.voucher_date,
            VoucherHeader.voucher_number,
            VoucherHeader.voucher_type,
            VoucherHeader.party_name,
            VoucherHeader.party_gstin,
            VoucherHeader.narration,
            VoucherHeader.reference_number,
            Company.id.label("company_id"),
            Company.display_name.label("company_name"),
            VoucherLedgerLine.ledger_name.label("account_name"),
            VoucherLedgerLine.amount.label("line_amount"),
            VoucherLedgerLine.is_debit,
            LedgerMaster.primary_group.label("account_group"),
        )
        .join(VoucherHeader, VoucherHeader.id == VoucherLedgerLine.voucher_id)
        .join(Company, Company.id == VoucherHeader.company_id)
        .outerjoin(
            LedgerMaster,
            and_(
                LedgerMaster.company_id == VoucherHeader.company_id,
                sqlfunc.lower(sqlfunc.trim(LedgerMaster.name))
                == sqlfunc.lower(sqlfunc.trim(VoucherLedgerLine.ledger_name)),
            ),
        )
    )

    _ensure_dimension_belongs_to_entity(
        db,
        company_id=company_id,
        branch_id=branch_id,
        entity_gstin_id=entity_gstin_id,
        entity_book_id=entity_book_id,
    )
    base = _apply_voucher_scope_filters(
        base,
        company_id=company_id,
        entity_id=entity_id,
        branch_id=branch_id,
        entity_gstin_id=entity_gstin_id,
        entity_book_id=entity_book_id,
    )
    if date_from:
        base = base.filter(VoucherHeader.voucher_date >= date_from)
    if date_to:
        base = base.filter(VoucherHeader.voucher_date <= date_to)
    base = _apply_voucher_type_filter(base, voucher_type, db=db, company_id=company_id or entity_id)
    if account_search:
        base = base.filter(VoucherLedgerLine.ledger_name.ilike(f"%{account_search}%"))
    if search:
        base = base.filter(
            or_(
                VoucherHeader.party_name.ilike(f"%{search}%"),
                VoucherHeader.voucher_number.ilike(f"%{search}%"),
                VoucherHeader.narration.ilike(f"%{search}%"),
                VoucherHeader.reference_number.ilike(f"%{search}%"),
                VoucherLedgerLine.ledger_name.ilike(f"%{search}%"),
            )
        )

    total = base.count()

    rows = (
        base.order_by(
            VoucherHeader.voucher_date.desc(),
            VoucherHeader.id.desc(),
            VoucherLedgerLine.id.asc(),
        )
        .offset((page - 1) * page_size)
        .limit(page_size)
        .all()
    )

    totals_row = (
        base.with_entities(
            sqlfunc.sum(case((VoucherLedgerLine.is_debit == True, VoucherLedgerLine.amount), else_=0)),
            sqlfunc.sum(case((VoucherLedgerLine.is_debit == False, VoucherLedgerLine.amount), else_=0)),
        ).first()
    )
    total_dr = float((totals_row[0] if totals_row else 0) or 0)
    total_cr = float((totals_row[1] if totals_row else 0) or 0)

    voucher_ids = [int(row.voucher_id) for row in rows]
    voucher_side_map = {int(row.voucher_id): _voucher_tax_side(row.voucher_type) for row in rows}
    voucher_company_map = {int(row.voucher_id): int(row.company_id) for row in rows}
    company_ledger_tag_maps = _load_company_ledger_tax_tag_maps(
        db,
        {cid for cid in voucher_company_map.values()},
    )

    tax_map: dict[int, dict[str, float]] = {}
    if voucher_ids:
        tax_rows = (
            db.query(
                VoucherTaxLine.voucher_id,
                VoucherTaxLine.tax_type,
                VoucherTaxLine.tax_amount,
                VoucherTaxLine.ledger_name,
                VoucherTaxLine.extra,
            )
            .filter(VoucherTaxLine.voucher_id.in_(voucher_ids))
            .all()
        )
        for voucher_id, tax_type, tax_amount, ledger_name, tax_extra in tax_rows:
            slot = tax_map.setdefault(
                int(voucher_id),
                {
                    "igst_amount": 0.0,
                    "cgst_amount": 0.0,
                    "sgst_amount": 0.0,
                    "cess_amount": 0.0,
                    "igst_output_amount": 0.0,
                    "cgst_output_amount": 0.0,
                    "sgst_output_amount": 0.0,
                    "igst_input_amount": 0.0,
                    "cgst_input_amount": 0.0,
                    "sgst_input_amount": 0.0,
                    "igst_output_rcm_amount": 0.0,
                    "cgst_output_rcm_amount": 0.0,
                    "sgst_output_rcm_amount": 0.0,
                    "igst_input_rcm_amount": 0.0,
                    "cgst_input_rcm_amount": 0.0,
                    "sgst_input_rcm_amount": 0.0,
                    "igst_import_amount": 0.0,
                },
            )

            component = _tax_component(tax_type)
            if not component:
                continue

            company_id_for_voucher = voucher_company_map.get(int(voucher_id))
            mapped_tag = None
            if company_id_for_voucher:
                ledger_tag_map = company_ledger_tag_maps.get(company_id_for_voucher, {})
                mapped_tag = ledger_tag_map.get(_normalize_ledger_key(ledger_name))

            if mapped_tag == "ignore":
                continue

            amount = abs(_to_float(tax_amount))
            slot[f"{component}_amount"] += amount

            if component not in {"igst", "cgst", "sgst"}:
                continue

            if mapped_tag == "rcm":
                is_rcm, is_import = True, False
            elif mapped_tag == "import":
                is_rcm, is_import = False, True
            elif mapped_tag == "normal":
                is_rcm, is_import = False, False
            else:
                is_rcm, is_import = _classify_tax_flags(tax_type, ledger_name, tax_extra)
            side = voucher_side_map.get(int(voucher_id))

            if component == "igst" and is_import:
                slot["igst_import_amount"] += amount

            if is_rcm:
                if side == "output":
                    slot[f"{component}_output_rcm_amount"] += amount
                elif side == "input":
                    slot[f"{component}_input_rcm_amount"] += amount
                continue

            if is_import:
                continue

            if side == "output":
                slot[f"{component}_output_amount"] += amount
            elif side == "input":
                slot[f"{component}_input_amount"] += amount

    items = []
    for row in rows:
        amount = float(row.line_amount or 0)
        tax = tax_map.get(
            int(row.voucher_id),
            {
                "igst_amount": 0.0,
                "cgst_amount": 0.0,
                "sgst_amount": 0.0,
                "cess_amount": 0.0,
                "igst_output_amount": 0.0,
                "cgst_output_amount": 0.0,
                "sgst_output_amount": 0.0,
                "igst_input_amount": 0.0,
                "cgst_input_amount": 0.0,
                "sgst_input_amount": 0.0,
                "igst_output_rcm_amount": 0.0,
                "cgst_output_rcm_amount": 0.0,
                "sgst_output_rcm_amount": 0.0,
                "igst_input_rcm_amount": 0.0,
                "cgst_input_rcm_amount": 0.0,
                "sgst_input_rcm_amount": 0.0,
                "igst_import_amount": 0.0,
            },
        )
        items.append(
            {
                "line_id": row.line_id,
                "voucher_id": row.voucher_id,
                "voucher_date": row.voucher_date.isoformat() if row.voucher_date else None,
                "voucher_number": row.voucher_number,
                "voucher_type": row.voucher_type,
                "party_name": row.party_name,
                "party_gstin": row.party_gstin,
                "narration": row.narration,
                "reference_number": row.reference_number,
                "company_id": row.company_id,
                "company_name": row.company_name,
                "account_name": row.account_name,
                "account_group": row.account_group,
                "dr_amount": amount if row.is_debit else 0.0,
                "cr_amount": amount if not row.is_debit else 0.0,
                "igst_amount": _to_float(tax.get("igst_amount")),
                "cgst_amount": _to_float(tax.get("cgst_amount")),
                "sgst_amount": _to_float(tax.get("sgst_amount")),
                "cess_amount": _to_float(tax.get("cess_amount")),
                "igst_output_amount": _to_float(tax.get("igst_output_amount")),
                "cgst_output_amount": _to_float(tax.get("cgst_output_amount")),
                "sgst_output_amount": _to_float(tax.get("sgst_output_amount")),
                "igst_input_amount": _to_float(tax.get("igst_input_amount")),
                "cgst_input_amount": _to_float(tax.get("cgst_input_amount")),
                "sgst_input_amount": _to_float(tax.get("sgst_input_amount")),
                "igst_output_rcm_amount": _to_float(tax.get("igst_output_rcm_amount")),
                "cgst_output_rcm_amount": _to_float(tax.get("cgst_output_rcm_amount")),
                "sgst_output_rcm_amount": _to_float(tax.get("sgst_output_rcm_amount")),
                "igst_input_rcm_amount": _to_float(tax.get("igst_input_rcm_amount")),
                "cgst_input_rcm_amount": _to_float(tax.get("cgst_input_rcm_amount")),
                "sgst_input_rcm_amount": _to_float(tax.get("sgst_input_rcm_amount")),
                "igst_import_amount": _to_float(tax.get("igst_import_amount")),
            }
        )

    return {
        "total": total,
        "page": page,
        "page_size": page_size,
        "totals": {"dr_amount": total_dr, "cr_amount": total_cr},
        "items": items,
    }


@router.get("/ledgers")
def list_ledgers(
    company_id: Optional[int] = None,
    search: Optional[str] = None,
    page: int = 1,
    page_size: int = 100,
    db: Session = Depends(get_db),
):
    q = db.query(LedgerMaster)
    if company_id:
        q = q.filter(LedgerMaster.company_id == company_id)
    if search:
        q = q.filter(LedgerMaster.name.ilike(f"%{search}%"))
    total = q.count()
    items = q.order_by(LedgerMaster.name).offset((page - 1) * page_size).limit(page_size).all()

    parent_by_key: dict[str, str] = {}
    display_by_key: dict[str, str] = {}
    explicit_primary_by_key: dict[str, str] = {}
    if company_id and any(not (l.primary_group or "").strip() for l in items):
        group_rows = db.query(GroupMaster).filter(GroupMaster.company_id == company_id).all()
        for grp in group_rows:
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

    return {
        "total": total,
        "page": page,
        "page_size": page_size,
        "items": [
            {
                "id": l.id,
                "name": l.name,
                "parent": l.parent,
                "primary_group": (
                    (l.primary_group or "").strip()
                    or _resolve_primary_group(
                        l.parent,
                        parent_by_key,
                        display_by_key,
                        explicit_primary_by_key,
                    )
                ),
                "gstin": l.gstin,
                "opening_balance": float(l.opening_balance or 0),
                "closing_balance": float(l.closing_balance or 0),
            }
            for l in items
        ],
    }


@router.get("/stock-items")
def list_stock_items(
    company_id: Optional[int] = None,
    search: Optional[str] = None,
    page: int = 1,
    page_size: int = 100,
    db: Session = Depends(get_db),
):
    q = db.query(StockItemMaster)
    if company_id:
        q = q.filter(StockItemMaster.company_id == company_id)
    if search:
        q = q.filter(StockItemMaster.name.ilike(f"%{search}%"))
    total = q.count()
    items = q.order_by(StockItemMaster.name).offset((page - 1) * page_size).limit(page_size).all()
    return {
        "total": total,
        "page": page,
        "page_size": page_size,
        "items": [
            {
                "id": s.id,
                "name": s.name,
                "parent": s.parent,
                "category": s.category,
                "hsn_code": s.hsn_code,
                "base_unit": s.base_unit,
                "gst_rate": (float(s.gst_rate) if s.gst_rate is not None else None),
                "opening_balance_qty": (float(s.opening_balance_qty) if s.opening_balance_qty is not None else None),
                "opening_balance_value": (float(s.opening_balance_value) if s.opening_balance_value is not None else None),
                "extra": s.extra,
            }
            for s in items
        ],
    }


@router.get("/ledger-movement")
def ledger_movement(
    company_id: int,
    ledger_name: str,
    date_from: str,
    date_to: str,
    branch_id: Optional[int] = None,
    entity_gstin_id: Optional[int] = None,
    entity_book_id: Optional[int] = None,
    page: int = 1,
    page_size: int = 200,
    db: Session = Depends(get_db),
):
    ledger_name = (ledger_name or "").strip()
    if not ledger_name:
        raise HTTPException(status_code=400, detail="ledger_name is required")

    if page < 1:
        page = 1
    if page_size < 1:
        page_size = 200
    page_size = min(page_size, 5000)

    start_date = _parse_iso_date(date_from, "date_from")
    end_date = _parse_iso_date(date_to, "date_to")
    if end_date < start_date:
        start_date, end_date = end_date, start_date
    _ensure_dimension_belongs_to_entity(
        db,
        company_id=company_id,
        branch_id=branch_id,
        entity_gstin_id=entity_gstin_id,
        entity_book_id=entity_book_id,
    )

    normalized_name = ledger_name.lower()
    name_match = sqlfunc.lower(sqlfunc.trim(VoucherLedgerLine.ledger_name)) == normalized_name

    ledger = (
        db.query(LedgerMaster)
        .filter(LedgerMaster.company_id == company_id)
        .filter(sqlfunc.lower(sqlfunc.trim(LedgerMaster.name)) == normalized_name)
        .first()
    )
    opening_balance_master = _to_float(ledger.opening_balance if ledger else 0)

    signed_amount_expr = case(
        (VoucherLedgerLine.is_debit == True, VoucherLedgerLine.amount),
        else_=-VoucherLedgerLine.amount,
    )
    scope_filters = []
    if branch_id:
        scope_filters.append(VoucherHeader.branch_id == branch_id)
    if entity_gstin_id:
        scope_filters.append(VoucherHeader.entity_gstin_id == entity_gstin_id)
    if entity_book_id:
        scope_filters.append(VoucherHeader.entity_book_id == entity_book_id)

    pre_period_delta = _to_float(
        db.query(sqlfunc.coalesce(sqlfunc.sum(signed_amount_expr), 0))
        .select_from(VoucherLedgerLine)
        .join(VoucherHeader, VoucherHeader.id == VoucherLedgerLine.voucher_id)
        .filter(VoucherHeader.company_id == company_id)
        .filter(VoucherHeader.voucher_date < start_date)
        .filter(VoucherHeader.is_cancelled == False)
        .filter(VoucherHeader.is_optional == False)
        .filter(*scope_filters)
        .filter(name_match)
        .scalar()
    )
    opening_balance = opening_balance_master + pre_period_delta

    ordered_rows = (
        db.query(
            VoucherLedgerLine.id.label("line_id"),
            VoucherHeader.id.label("voucher_id"),
            VoucherHeader.voucher_date,
            VoucherHeader.voucher_number,
            VoucherHeader.voucher_type,
            VoucherHeader.party_name,
            VoucherHeader.reference_number,
            VoucherHeader.narration,
            VoucherLedgerLine.amount,
            VoucherLedgerLine.is_debit,
        )
        .select_from(VoucherLedgerLine)
        .join(VoucherHeader, VoucherHeader.id == VoucherLedgerLine.voucher_id)
        .filter(VoucherHeader.company_id == company_id)
        .filter(VoucherHeader.voucher_date >= start_date)
        .filter(VoucherHeader.voucher_date <= end_date)
        .filter(VoucherHeader.is_cancelled == False)
        .filter(VoucherHeader.is_optional == False)
        .filter(*scope_filters)
        .filter(name_match)
        .order_by(VoucherHeader.voucher_date.asc(), VoucherHeader.id.asc(), VoucherLedgerLine.id.asc())
        .all()
    )

    running_balance = opening_balance
    period_debit = 0.0
    period_credit = 0.0
    lines: list[dict[str, Any]] = []
    for row in ordered_rows:
        amount = abs(_to_float(row.amount))
        debit_amount = amount if row.is_debit else 0.0
        credit_amount = amount if not row.is_debit else 0.0
        signed_amount = debit_amount - credit_amount
        running_balance += signed_amount
        period_debit += debit_amount
        period_credit += credit_amount
        lines.append(
            {
                "line_id": row.line_id,
                "voucher_id": row.voucher_id,
                "voucher_date": row.voucher_date.isoformat() if row.voucher_date else None,
                "voucher_number": row.voucher_number,
                "voucher_type": row.voucher_type,
                "party_name": row.party_name,
                "reference_number": row.reference_number,
                "narration": row.narration,
                "debit_amount": debit_amount,
                "credit_amount": credit_amount,
                "signed_amount": signed_amount,
                "running_balance": running_balance,
            }
        )

    total = len(lines)
    start = (page - 1) * page_size
    end = start + page_size
    net_movement = period_debit - period_credit

    return {
        "meta": {
            "company_id": company_id,
            "ledger_name": ledger_name,
            "branch_id": branch_id,
            "entity_gstin_id": entity_gstin_id,
            "entity_book_id": entity_book_id,
            "date_from": start_date.isoformat(),
            "date_to": end_date.isoformat(),
            "opening_balance_master": opening_balance_master,
            "opening_balance": opening_balance,
            "closing_balance": opening_balance + net_movement,
            "ledger_found_in_master": bool(ledger),
        },
        "total": total,
        "page": page,
        "page_size": page_size,
        "totals": {
            "debit_amount": period_debit,
            "credit_amount": period_credit,
            "net_movement": net_movement,
        },
        "items": lines[start:end],
    }


@router.get("/stock-reconciliation")
def stock_reconciliation(
    company_id: int,
    date_from: str,
    date_to: str,
    method: str = "fifo_perpetual",
    godown: Optional[str] = None,
    item_search: Optional[str] = None,
    include_zero_rows: bool = False,
    page: int = 1,
    page_size: int = 100,
    db: Session = Depends(get_db),
):
    if page < 1:
        page = 1
    if page_size < 1:
        page_size = 100
    page_size = min(page_size, 2000)

    result = compute_stock_reconciliation(
        db=db,
        company_id=company_id,
        date_from=date_from,
        date_to=date_to,
        method=method,
        godown=godown,
        item_search=item_search,
        include_zero_rows=include_zero_rows,
    )
    all_rows = result.get("rows", [])
    total = len(all_rows)
    start = (page - 1) * page_size
    end = start + page_size

    return {
        "meta": result.get("meta", {}),
        "totals": result.get("total", {}),
        "total": total,
        "page": page,
        "page_size": page_size,
        "items": all_rows[start:end],
    }


@router.get("/stock-reconciliation/drilldown")
def stock_reconciliation_item_drilldown(
    company_id: int,
    item_name: str,
    date_from: str,
    date_to: str,
    method: str = "fifo_perpetual",
    godown: Optional[str] = None,
    page: int = 1,
    page_size: int = 200,
    db: Session = Depends(get_db),
):
    if page < 1:
        page = 1
    if page_size < 1:
        page_size = 200
    page_size = min(page_size, 2000)

    result = stock_reconciliation_drilldown(
        db=db,
        company_id=company_id,
        item_name=item_name,
        date_from=date_from,
        date_to=date_to,
        method=method,
        godown=godown,
    )
    all_rows = result.get("items", [])
    total = len(all_rows)
    start = (page - 1) * page_size
    end = start + page_size
    return {
        "meta": result.get("meta", {}),
        "total": total,
        "page": page,
        "page_size": page_size,
        "items": all_rows[start:end],
    }


@router.get("/stock-valuation")
def stock_valuation(
    company_id: int,
    date_from: str,
    date_to: str,
    godown: Optional[str] = None,
    item_search: Optional[str] = None,
    include_zero_rows: bool = False,
    exclude_exact_match_stock_journal_pairs: bool = False,
    page: int = 1,
    page_size: int = 100,
    db: Session = Depends(get_db),
):
    if page < 1:
        page = 1
    if page_size < 1:
        page_size = 100
    page_size = min(page_size, 2000)

    result = compute_stock_valuation_report(
        db=db,
        company_id=company_id,
        date_from=date_from,
        date_to=date_to,
        godown=godown,
        item_search=item_search,
        include_zero_rows=include_zero_rows,
        exclude_exact_match_stock_journal_pairs=exclude_exact_match_stock_journal_pairs,
    )
    all_rows = result.get("rows", [])
    total = len(all_rows)
    start = (page - 1) * page_size
    end = start + page_size
    return {
        "meta": result.get("meta", {}),
        "totals": result.get("totals", {}),
        "total": total,
        "page": page,
        "page_size": page_size,
        "items": all_rows[start:end],
    }


@router.get("/stock-valuation/explain")
def stock_valuation_explanation(
    company_id: int,
    item_name: str,
    date_from: str,
    date_to: str,
    method: str,
    section: str = "closing",
    metric: str = "value",
    godown: Optional[str] = None,
    exclude_exact_match_stock_journal_pairs: bool = False,
    db: Session = Depends(get_db),
):
    return stock_valuation_explain(
        db=db,
        company_id=company_id,
        item_name=item_name,
        date_from=date_from,
        date_to=date_to,
        method=method,
        section=section,
        metric=metric,
        godown=godown,
        exclude_exact_match_stock_journal_pairs=exclude_exact_match_stock_journal_pairs,
    )


@router.get("/stock-valuation-adjusted")
def stock_valuation_adjusted(
    company_id: int,
    date_from: str,
    date_to: str,
    godown: Optional[str] = None,
    item_search: Optional[str] = None,
    include_zero_rows: bool = False,
    exclude_exact_match_stock_journal_pairs: bool = False,
    page: int = 1,
    page_size: int = 100,
    db: Session = Depends(get_db),
):
    if page < 1:
        page = 1
    if page_size < 1:
        page_size = 100
    page_size = min(page_size, 2000)

    result = compute_stock_valuation_adjusted_report(
        db=db,
        company_id=company_id,
        date_from=date_from,
        date_to=date_to,
        godown=godown,
        item_search=item_search,
        include_zero_rows=include_zero_rows,
        exclude_exact_match_stock_journal_pairs=exclude_exact_match_stock_journal_pairs,
    )
    all_rows = result.get("rows", [])
    total = len(all_rows)
    start = (page - 1) * page_size
    end = start + page_size
    return {
        "meta": result.get("meta", {}),
        "totals": result.get("totals", {}),
        "total": total,
        "page": page,
        "page_size": page_size,
        "items": all_rows[start:end],
    }


@router.get("/stock-valuation-adjusted-godown")
def stock_valuation_adjusted_godown(
    company_id: int,
    date_from: str,
    date_to: str,
    godown: Optional[str] = None,
    item_search: Optional[str] = None,
    include_zero_rows: bool = False,
    exclude_exact_match_stock_journal_pairs: bool = False,
    page: int = 1,
    page_size: int = 100,
    db: Session = Depends(get_db),
):
    if page < 1:
        page = 1
    if page_size < 1:
        page_size = 100
    page_size = min(page_size, 2000)

    result = compute_stock_valuation_adjusted_godown_report(
        db=db,
        company_id=company_id,
        date_from=date_from,
        date_to=date_to,
        godown=godown,
        item_search=item_search,
        include_zero_rows=include_zero_rows,
        exclude_exact_match_stock_journal_pairs=exclude_exact_match_stock_journal_pairs,
    )
    all_rows = result.get("rows", [])
    total = len(all_rows)
    start = (page - 1) * page_size
    end = start + page_size
    return {
        "meta": result.get("meta", {}),
        "totals": result.get("totals", {}),
        "total": total,
        "page": page,
        "page_size": page_size,
        "items": all_rows[start:end],
    }


@router.get("/stock-valuation-adjusted/explain")
def stock_valuation_adjusted_explanation(
    company_id: int,
    item_name: str,
    date_from: str,
    date_to: str,
    method: str,
    section: str = "closing",
    metric: str = "value",
    godown: Optional[str] = None,
    exclude_exact_match_stock_journal_pairs: bool = False,
    adjusted: bool = False,
    db: Session = Depends(get_db),
):
    return stock_valuation_adjusted_explain(
        db=db,
        company_id=company_id,
        item_name=item_name,
        date_from=date_from,
        date_to=date_to,
        method=method,
        section=section,
        metric=metric,
        godown=godown,
        exclude_exact_match_stock_journal_pairs=exclude_exact_match_stock_journal_pairs,
        adjusted=adjusted,
    )


@router.get("/stock-valuation-adjusted/unallocated-value-only")
def stock_valuation_adjusted_unallocated_value_only(
    company_id: int,
    item_name: str,
    date_from: str,
    date_to: str,
    godown: Optional[str] = None,
    db: Session = Depends(get_db),
):
    try:
        return list_unallocated_value_only_vouchers(
            db=db,
            company_id=company_id,
            item_name=item_name,
            date_from=date_from,
            date_to=date_to,
            godown=godown,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/stock-valuation-adjusted/candidates")
def stock_valuation_adjusted_candidates(
    company_id: int,
    date_from: str,
    date_to: str,
    godown: Optional[str] = None,
    item_search: Optional[str] = None,
    db: Session = Depends(get_db),
):
    return collect_stock_value_adjustment_candidates(
        db=db,
        company_id=company_id,
        date_from=date_from,
        date_to=date_to,
        godown=godown,
        item_search=item_search,
    )


@router.post("/stock-valuation-adjusted/auto-tag")
def stock_valuation_adjusted_auto_tag(
    company_id: int,
    date_from: str,
    date_to: str,
    godown: Optional[str] = None,
    item_search: Optional[str] = None,
    db: Session = Depends(get_db),
):
    return run_stock_value_adjustment_auto_tag(
        db=db,
        company_id=company_id,
        date_from=date_from,
        date_to=date_to,
        godown=godown,
        item_search=item_search,
    )


@router.post("/stock-valuation-adjusted/rebuild-tag-links")
def stock_valuation_adjusted_rebuild_tag_links(
    company_id: int,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    user_name: Optional[str] = None,
    db: Session = Depends(get_db),
):
    return rebuild_stock_value_adjustment_tag_links(
        db=db,
        company_id=company_id,
        date_from=date_from,
        date_to=date_to,
        user_name=(user_name.strip() if isinstance(user_name, str) and user_name.strip() else None),
    )


@router.get("/stock-valuation-adjusted/tags")
def stock_valuation_adjusted_tags(
    company_id: int,
    active_only: bool = True,
    db: Session = Depends(get_db),
):
    return {
        "items": list_stock_value_adjustment_allocations(
            db=db,
            company_id=company_id,
            active_only=active_only,
        )
    }


@router.post("/stock-valuation-adjusted/tags")
def stock_valuation_adjusted_create_tag(
    payload: dict[str, Any],
    db: Session = Depends(get_db),
):
    company_id = int(payload.get("company_id") or 0)
    source_line_id = int(payload.get("source_line_id") or 0)
    target_line_id = int(payload.get("target_line_id") or 0)
    source_voucher_id = int(payload.get("source_voucher_id") or 0)
    target_voucher_id = int(payload.get("target_voucher_id") or 0)
    if company_id <= 0:
        raise HTTPException(status_code=400, detail="company_id is required")
    by_voucher = source_voucher_id > 0 and target_voucher_id > 0
    if not by_voucher and (source_line_id <= 0 or target_line_id <= 0):
        raise HTTPException(
            status_code=400,
            detail="Either source_line_id+target_line_id or source_voucher_id+target_voucher_id are required",
        )

    allocation_raw = payload.get("allocation_value")
    allocation_value: Decimal | None = None
    if allocation_raw not in (None, ""):
        try:
            allocation_value = Decimal(str(allocation_raw))
        except (InvalidOperation, ValueError) as exc:
            raise HTTPException(status_code=400, detail="Invalid allocation_value") from exc

    try:
        if by_voucher:
            result = create_or_update_stock_value_adjustment_allocation_by_voucher(
                db=db,
                company_id=company_id,
                source_voucher_id=source_voucher_id,
                target_voucher_id=target_voucher_id,
                date_from=(str(payload.get("date_from") or "").strip() or None),
                date_to=(str(payload.get("date_to") or "").strip() or None),
                notes=(str(payload.get("notes") or "").strip() or None),
                user_name=(str(payload.get("user_name") or "").strip() or None),
            )
        else:
            result = create_or_update_stock_value_adjustment_allocation(
                db=db,
                company_id=company_id,
                source_line_id=source_line_id,
                target_line_id=target_line_id,
                allocation_value=allocation_value,
                date_from=(str(payload.get("date_from") or "").strip() or None),
                date_to=(str(payload.get("date_to") or "").strip() or None),
                notes=(str(payload.get("notes") or "").strip() or None),
                user_name=(str(payload.get("user_name") or "").strip() or None),
            )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return result


@router.put("/stock-valuation-adjusted/tags/{allocation_id}")
def stock_valuation_adjusted_update_tag(
    allocation_id: int,
    payload: dict[str, Any],
    db: Session = Depends(get_db),
):
    company_id = int(payload.get("company_id") or 0)
    if company_id <= 0:
        raise HTTPException(status_code=400, detail="company_id is required")
    allocation_raw = payload.get("allocation_value")
    if allocation_raw in (None, ""):
        raise HTTPException(status_code=400, detail="allocation_value is required")
    try:
        allocation_value = Decimal(str(allocation_raw))
    except (InvalidOperation, ValueError) as exc:
        raise HTTPException(status_code=400, detail="Invalid allocation_value") from exc
    try:
        return update_stock_value_adjustment_allocation(
            db=db,
            company_id=company_id,
            allocation_id=allocation_id,
            allocation_value=allocation_value,
            notes=(str(payload.get("notes") or "").strip() or None),
            user_name=(str(payload.get("user_name") or "").strip() or None),
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.delete("/stock-valuation-adjusted/tags/{allocation_id}")
def stock_valuation_adjusted_delete_tag(
    allocation_id: int,
    company_id: int,
    user_name: Optional[str] = None,
    db: Session = Depends(get_db),
):
    deleted = delete_stock_value_adjustment_allocation(
        db=db,
        company_id=company_id,
        allocation_id=allocation_id,
        user_name=user_name,
    )
    if not deleted:
        raise HTTPException(status_code=404, detail="Tag allocation not found")
    return {"ok": True}


@router.get("/voucher-wise-stock-movement")
def voucher_wise_stock_movement(
    company_id: int,
    date_from: str,
    date_to: str,
    godown: Optional[str] = None,
    item_search: Optional[str] = None,
    page: int = 1,
    page_size: int = 100,
    db: Session = Depends(get_db),
):
    if page < 1:
        page = 1
    if page_size < 1:
        page_size = 100
    page_size = min(page_size, 5000)

    result = compute_voucher_wise_stock_movement_report(
        db=db,
        company_id=company_id,
        date_from=date_from,
        date_to=date_to,
        godown=godown,
        item_search=item_search,
    )
    all_rows = result.get("rows", [])
    total = len(all_rows)
    start = (page - 1) * page_size
    end = start + page_size
    return {
        "meta": result.get("meta", {}),
        "totals": result.get("totals", {}),
        "total": total,
        "page": page,
        "page_size": page_size,
        "items": all_rows[start:end],
    }


@router.post("/stock-cache/rebuild")
def rebuild_stock_cache(
    company_id: int,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    db: Session = Depends(get_db),
):
    if date_from:
        from_d = date.fromisoformat(date_from)
    else:
        from_d = date(2000, 1, 1)
    if date_to:
        to_d = date.fromisoformat(date_to)
    else:
        to_d = date.today()
    rows = rebuild_daily_stock_movements_for_range(db, company_id, from_d, to_d)
    return {
        "company_id": company_id,
        "date_from": from_d.isoformat(),
        "date_to": to_d.isoformat(),
        "rows_rebuilt": rows,
    }


@router.get("/raw-xml")
def list_raw_xml(
    company_id: Optional[int] = None,
    sync_run_id: Optional[int] = None,
    request_type: Optional[str] = None,
    page: int = 1,
    page_size: int = 20,
    db: Session = Depends(get_db),
):
    q = db.query(RawXmlStore)
    if company_id:
        q = q.filter(RawXmlStore.company_id == company_id)
    if sync_run_id:
        q = q.filter(RawXmlStore.sync_run_id == sync_run_id)
    if request_type:
        q = q.filter(RawXmlStore.request_type.ilike(f"%{request_type}%"))

    total = q.count()
    rows = (
        q.order_by(RawXmlStore.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
        .all()
    )

    return {
        "total": total,
        "page": page,
        "page_size": page_size,
        "items": [
            {
                "id": row.id,
                "company_id": row.company_id,
                "sync_run_id": row.sync_run_id,
                "request_type": row.request_type,
                "status": row.status,
                "error_message": row.error_message,
                "created_at": row.created_at,
            }
            for row in rows
        ],
    }


@router.get("/raw-xml/{raw_id}")
def raw_xml_detail(raw_id: int, db: Session = Depends(get_db)):
    row = db.query(RawXmlStore).filter(RawXmlStore.id == raw_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Raw XML row not found")
    return {
        "id": row.id,
        "company_id": row.company_id,
        "sync_run_id": row.sync_run_id,
        "request_type": row.request_type,
        "request_xml": row.request_xml,
        "response_xml": row.response_xml,
        "status": row.status,
        "error_message": row.error_message,
        "created_at": row.created_at,
    }


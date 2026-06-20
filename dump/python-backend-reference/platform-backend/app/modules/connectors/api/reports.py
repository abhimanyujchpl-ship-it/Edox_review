from typing import Optional, Any
import io
import re

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import Response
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
    build_stock_valuation_adjusted_detail_export,
    compute_stock_valuation_adjusted_godown_report,
    compute_stock_valuation_adjusted_report,
    create_or_update_stock_value_adjustment_allocation,
    create_or_update_stock_value_adjustment_allocation_by_voucher,
    delete_stock_value_adjustment_allocation,
    ignore_stock_value_adjustment_source,
    list_stock_value_adjustment_allocations,
    list_unallocated_value_only_vouchers,
    rebuild_stock_value_adjustment_tag_links,
    run_stock_value_adjustment_adj_tally_tag,
    run_stock_value_adjustment_auto_tag,
    stock_valuation_adjusted_explain,
    update_stock_value_adjustment_allocation,
)
from app.modules.connectors.services.stock_movement_cache import rebuild_daily_stock_movements_for_range
from app.services.kyc_party import assert_kyc_parties_usable, seed_kyc_party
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

_LEDGER_TAX_TAGS = {
    "normal",
    "outward_gst",
    "inward_gst",
    "rcm",
    "import",
    "cash_ledger",
    "credit_ledger",
    "duties_taxes",
    "adjustments",
    "tds_payable",
    "tds_receivable",
    "expense_base",
    "asset_base",
    "party_ledgers",
    "ignore",
}

_GST_NORMAL_TAGS = {"normal", "outward_gst", "inward_gst", "duties_taxes", "adjustments"}
_GST_RCM_TAGS = {"rcm"}
_GST_IMPORT_TAGS = {"import"}
_GST_CASH_LEDGER_TAGS = {"cash_ledger"}
_GST_CREDIT_LEDGER_TAGS = {"credit_ledger"}
_TDS_LEDGER_TAGS = {"tds_payable", "tds_receivable"}
_TDS_BASE_TAGS = {"expense_base", "asset_base"}
_PARTY_LEDGER_TAGS = {"party_ledgers"}
_TDS_GROSS_GROUPS = {"purchases accounts", "purchase accounts", "direct expenses", "indirect expenses", "fixed assets", "fixed asset"}
_GSTIN_RE = re.compile(r"^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][A-Z0-9]Z[A-Z0-9]$")
_TDS_SECTION_RE = re.compile(r"\b(194[A-Z]?|195|196[A-Z]?|197|206[A-Z]{1,2})\b", re.IGNORECASE)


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
        "outward": "outward_gst",
        "output": "outward_gst",
        "output_gst": "outward_gst",
        "inward": "inward_gst",
        "input": "inward_gst",
        "input_gst": "inward_gst",
        "reverse_charge": "rcm",
        "gst_rcm": "rcm",
        "gst_cash": "cash_ledger",
        "cash": "cash_ledger",
        "gst_credit": "credit_ledger",
        "credit": "credit_ledger",
        "duties": "duties_taxes",
        "duties_and_taxes": "duties_taxes",
        "tds": "tds_payable",
        "tds_payable_ledger": "tds_payable",
        "tds_receivable_ledger": "tds_receivable",
        "expense": "expense_base",
        "expenses": "expense_base",
        "purchase_base": "expense_base",
        "fixed_asset": "asset_base",
        "fixed_assets": "asset_base",
        "asset": "asset_base",
        "party": "party_ledgers",
        "party_ledger": "party_ledgers",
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

            if mapped_tag in _GST_RCM_TAGS:
                is_rcm, is_import = True, False
            elif mapped_tag in _GST_IMPORT_TAGS:
                is_rcm, is_import = False, True
            elif mapped_tag in _GST_NORMAL_TAGS:
                is_rcm, is_import = False, False
            else:
                is_rcm, is_import = _classify_tax_flags(tax_type, ledger_name, tax_extra)
            if mapped_tag == "outward_gst":
                side = "output"
            elif mapped_tag == "inward_gst":
                side = "input"
            else:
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


def _is_credit_note(voucher_type: Optional[str]) -> bool:
    category = _suggest_voucher_category(voucher_type, None)
    if category == "credit_note":
        return True
    return "credit note" in (voucher_type or "").strip().lower()


def _voucher_report_sign(voucher_type: Optional[str]) -> float:
    return -1.0 if _is_credit_note(voucher_type) else 1.0


def _looks_like_tds_tax_ledger(
    ledger_name: Optional[str],
    tax_type: Optional[str] = None,
    primary_group: Optional[str] = None,
) -> bool:
    text = re.sub(
        r"[^A-Z0-9]+",
        " ",
        f"{ledger_name or ''} {tax_type or ''}".upper(),
    ).strip()
    padded = f" {text} "
    if " TDS " in padded or padded.startswith("TDS ") or " TAX DEDUCTED " in padded or " DEDUCTED AT SOURCE " in padded:
        return True
    if _TDS_SECTION_RE.search(text):
        group_key = _normalize_group_key(primary_group)
        return group_key in {"duties & taxes", "duties taxes"} or any(
            token in padded for token in (" PAYABLE ", " RECEIVABLE ", " DEDUCT ", " DEDUCTION ")
        )
    return False


def _normalize_tax_report_tag(
    tag: Optional[str],
    ledger_name: Optional[str] = None,
    tax_type: Optional[str] = None,
    primary_group: Optional[str] = None,
) -> Optional[str]:
    normalized = _normalize_ledger_tax_tag(tag)
    if normalized:
        return normalized

    text = re.sub(
        r"[^A-Z0-9]+",
        " ",
        f"{ledger_name or ''} {tax_type or ''} {primary_group or ''}".upper(),
    ).strip()
    padded = f" {text} "
    group_key = _normalize_group_key(primary_group)

    if _looks_like_tds_tax_ledger(ledger_name, tax_type, primary_group):
        if any(token in padded for token in (" RECEIVABLE ", " RECOVERABLE ", " REFUND ")):
            return "tds_receivable"
        return "tds_payable"
    if group_key in {"purchases accounts", "purchase accounts", "direct expenses", "indirect expenses"}:
        return "expense_base"
    if group_key in {"fixed assets", "fixed asset"}:
        return "asset_base"
    if group_key in {"sundry debtors", "sundry creditors"}:
        return "party_ledgers"
    if (
        " RCM " in padded
        or " REVERSE CHARGE " in padded
        or " REVERSECHARGE " in padded
        or " REV CHARGE " in padded
    ):
        return "rcm"
    if any(token in padded for token in (" IMPORT ", " CUSTOMS ", " BILL OF ENTRY ", " BOE ", " OVERSEAS ")):
        return "import"
    if any(token in padded for token in (" GST ", " CGST ", " SGST ", " IGST ", " CESS ")):
        if any(token in padded for token in (" CASH LEDGER ", " ELECTRONIC CASH ", " CHALLAN ")):
            return "cash_ledger"
        if any(token in padded for token in (" CREDIT LEDGER ", " ELECTRONIC CREDIT ", " ITC ")):
            return "credit_ledger"
        if any(token in padded for token in (" OUTPUT ", " PAYABLE ", " SALES ")):
            return "outward_gst"
        if any(token in padded for token in (" INPUT ", " RECEIVABLE ", " PURCHASE ")):
            return "inward_gst"
        return "duties_taxes"
    return None


def _ledger_signed_amount(line: VoucherLedgerLine) -> float:
    amount = abs(_to_float(line.amount))
    return amount if bool(line.is_debit) else -amount


def _ledger_debit_amount(line: VoucherLedgerLine) -> float:
    return abs(_to_float(line.amount)) if bool(line.is_debit) else 0.0


def _ledger_credit_amount(line: VoucherLedgerLine) -> float:
    return abs(_to_float(line.amount)) if not bool(line.is_debit) else 0.0


def _tds_line_signed_amount(line: VoucherLedgerLine) -> float:
    return _ledger_credit_amount(line) - _ledger_debit_amount(line)


def _ledger_dr_cr_label(line: VoucherLedgerLine) -> str:
    if abs(_to_float(line.amount)) < 0.005:
        return ""
    return "Dr" if bool(line.is_debit) else "Cr"


def _amount_dr_cr_label(debit_amount: float, credit_amount: float) -> str:
    debit = abs(_to_float(debit_amount))
    credit = abs(_to_float(credit_amount))
    if debit < 0.005 and credit < 0.005:
        return ""
    if debit > 0.005 and credit > 0.005:
        return "Dr/Cr"
    return "Dr" if debit > 0.005 else "Cr"


def _signed_values_dr_cr_label(values: list[float]) -> str:
    has_dr = any(_to_float(value) > 0.005 for value in values)
    has_cr = any(_to_float(value) < -0.005 for value in values)
    if has_dr and has_cr:
        return "Dr/Cr"
    if has_dr:
        return "Dr"
    if has_cr:
        return "Cr"
    return ""


def _money(value: Any) -> float:
    return round(_to_float(value), 2)


def _percentage(numerator: float, denominator: float) -> Optional[float]:
    if abs(denominator) < 0.005:
        return None
    return round((abs(numerator) / abs(denominator)) * 100, 2)


def _signed_percentage(numerator: float, denominator: float) -> Optional[float]:
    if abs(denominator) < 0.005:
        return None
    return round((_to_float(numerator) / _to_float(denominator)) * 100, 2)


def _extract_extra_text(extra: Any, *keys: str) -> Optional[str]:
    if not isinstance(extra, dict):
        return None
    for key in keys:
        value = extra.get(key)
        if isinstance(value, str) and value.strip():
            return value.strip()
        if value is not None and not isinstance(value, str):
            return str(value)
    return None


def _build_report_context(db: Session, vouchers: list[VoucherHeader]):
    voucher_ids = [int(v.id) for v in vouchers]
    company_ids = {int(v.company_id) for v in vouchers if v.company_id}
    company_tag_maps = _load_company_ledger_tax_tag_maps(db, company_ids)

    ledger_meta: dict[tuple[int, str], dict[str, Any]] = {}
    if company_ids:
        parent_by_company: dict[int, dict[str, str]] = {}
        display_by_company: dict[int, dict[str, str]] = {}
        explicit_primary_by_company: dict[int, dict[str, str]] = {}
        group_rows = (
            db.query(GroupMaster)
            .filter(GroupMaster.company_id.in_(company_ids))
            .all()
        )
        for group in group_rows:
            name = (group.name or "").strip()
            if not name:
                continue
            company_id = int(group.company_id)
            key = _normalize_group_key(name)
            if not key:
                continue
            display_by_company.setdefault(company_id, {})[key] = name
            if (group.parent or "").strip():
                parent_by_company.setdefault(company_id, {})[key] = group.parent.strip()
            if (group.primary_group or "").strip():
                explicit_primary_by_company.setdefault(company_id, {})[key] = group.primary_group.strip()

        ledger_rows = (
            db.query(LedgerMaster)
            .filter(LedgerMaster.company_id.in_(company_ids))
            .all()
        )
        for ledger in ledger_rows:
            company_id = int(ledger.company_id)
            primary_group = (ledger.primary_group or "").strip()
            if not primary_group or _is_root_primary_group(primary_group):
                primary_group = (
                    _resolve_primary_group(
                        ledger.parent,
                        parent_by_company.get(company_id, {}),
                        display_by_company.get(company_id, {}),
                        explicit_primary_by_company.get(company_id, {}),
                    )
                    or primary_group
                )
            key = (company_id, _normalize_ledger_key(ledger.name))
            ledger_meta[key] = {
                "name": ledger.name,
                "parent": ledger.parent,
                "primary_group": primary_group,
                "gstin": ledger.gstin,
                "pan": ledger.pan,
                "state": ledger.state,
                "address": ledger.address,
            }

    ledger_lines_by_voucher: dict[int, list[VoucherLedgerLine]] = {int(v.id): [] for v in vouchers}
    tax_lines_by_voucher: dict[int, list[VoucherTaxLine]] = {int(v.id): [] for v in vouchers}
    inventory_lines_by_voucher: dict[int, list[VoucherInventoryLine]] = {int(v.id): [] for v in vouchers}

    if voucher_ids:
        for line in (
            db.query(VoucherLedgerLine)
            .filter(VoucherLedgerLine.voucher_id.in_(voucher_ids))
            .order_by(VoucherLedgerLine.voucher_id.asc(), VoucherLedgerLine.id.asc())
            .all()
        ):
            ledger_lines_by_voucher.setdefault(int(line.voucher_id), []).append(line)
        for tax_line in db.query(VoucherTaxLine).filter(VoucherTaxLine.voucher_id.in_(voucher_ids)).all():
            tax_lines_by_voucher.setdefault(int(tax_line.voucher_id), []).append(tax_line)
        for inv_line in db.query(VoucherInventoryLine).filter(VoucherInventoryLine.voucher_id.in_(voucher_ids)).all():
            inventory_lines_by_voucher.setdefault(int(inv_line.voucher_id), []).append(inv_line)

    gstin_ids = {int(v.entity_gstin_id) for v in vouchers if v.entity_gstin_id}
    entity_gstin_map = {}
    if gstin_ids:
        entity_gstin_map = {
            int(row.id): row
            for row in db.query(EntityGstin).filter(EntityGstin.id.in_(gstin_ids)).all()
        }

    company_map = {}
    if company_ids:
        company_map = {
            int(row.id): row
            for row in db.query(Company).filter(Company.id.in_(company_ids)).all()
        }

    return {
        "company_tag_maps": company_tag_maps,
        "ledger_meta": ledger_meta,
        "ledger_lines_by_voucher": ledger_lines_by_voucher,
        "tax_lines_by_voucher": tax_lines_by_voucher,
        "inventory_lines_by_voucher": inventory_lines_by_voucher,
        "entity_gstin_map": entity_gstin_map,
        "company_map": company_map,
    }


def _ledger_meta_for(ctx: dict[str, Any], company_id: int, ledger_name: Optional[str]) -> dict[str, Any]:
    return ctx["ledger_meta"].get((int(company_id), _normalize_ledger_key(ledger_name)), {})


def _mapped_tag_for(ctx: dict[str, Any], company_id: int, ledger_name: Optional[str]) -> Optional[str]:
    return (ctx["company_tag_maps"].get(int(company_id), {}) or {}).get(_normalize_ledger_key(ledger_name))


def _effective_tag_for_ledger(ctx: dict[str, Any], company_id: int, ledger_name: Optional[str]) -> Optional[str]:
    meta = _ledger_meta_for(ctx, company_id, ledger_name)
    mapped = _mapped_tag_for(ctx, company_id, ledger_name)
    return _normalize_tax_report_tag(mapped, ledger_name, None, meta.get("primary_group"))


def _tds_base_fallback_amount(
    ctx: dict[str, Any],
    voucher: VoucherHeader,
    ledger_lines: list[VoucherLedgerLine],
    tds_lines: list[VoucherLedgerLine],
) -> float:
    tds_line_ids = {int(line.id) for line in tds_lines if getattr(line, "id", None) is not None}
    excluded_groups = {
        "duties & taxes",
        "sundry debtors",
        "sundry creditors",
        "bank accounts",
        "cash-in-hand",
        "cash in hand",
        "bank od a/c",
        "secured loans",
        "unsecured loans",
    }
    excluded_tags = (
        _GST_NORMAL_TAGS
        | _GST_RCM_TAGS
        | _GST_IMPORT_TAGS
        | _GST_CASH_LEDGER_TAGS
        | _GST_CREDIT_LEDGER_TAGS
        | _TDS_LEDGER_TAGS
        | _PARTY_LEDGER_TAGS
        | {"ignore"}
    )
    party_key = _normalize_ledger_key(voucher.party_name)

    fallback_lines: list[VoucherLedgerLine] = []
    for line in ledger_lines:
        if getattr(line, "id", None) is not None and int(line.id) in tds_line_ids:
            continue
        ledger_key = _normalize_ledger_key(line.ledger_name)
        if party_key and ledger_key == party_key:
            continue
        meta = _ledger_meta_for(ctx, int(voucher.company_id), line.ledger_name)
        group_key = _normalize_group_key(meta.get("primary_group") or meta.get("parent"))
        tag = _effective_tag_for_ledger(ctx, int(voucher.company_id), line.ledger_name)
        if tag in excluded_tags or group_key in excluded_groups:
            continue
        if re.search(r"\b(tds|gst|cgst|sgst|igst|utgst|cess|cash|bank)\b", ledger_key, flags=re.IGNORECASE):
            continue
        fallback_lines.append(line)

    debit_total = sum(_ledger_debit_amount(line) for line in fallback_lines)
    credit_total = sum(_ledger_credit_amount(line) for line in fallback_lines)
    tds_tags = {
        _effective_tag_for_ledger(ctx, int(voucher.company_id), line.ledger_name)
        for line in tds_lines
    }
    if "tds_receivable" in tds_tags and credit_total > 0:
        return credit_total
    if debit_total > 0:
        return debit_total
    if credit_total > 0:
        return credit_total

    tds_total = sum(abs(_tds_line_signed_amount(line)) for line in tds_lines)
    voucher_total = abs(_to_float(voucher.amount))
    if voucher_total > 0 and tds_total > 0:
        return voucher_total + tds_total
    return voucher_total


def _base_report_query(
    db: Session,
    *,
    company_id: int,
    branch_id: Optional[int],
    entity_gstin_id: Optional[int],
    entity_book_id: Optional[int],
    date_from: Optional[str],
    date_to: Optional[str],
    voucher_type: Optional[str],
    search: Optional[str],
    include_cancelled: bool,
):
    company = db.query(Company).filter(Company.id == company_id).first()
    if not company:
        raise HTTPException(status_code=404, detail="Company not found")
    _ensure_dimension_belongs_to_entity(
        db,
        company_id=company_id,
        branch_id=branch_id,
        entity_gstin_id=entity_gstin_id,
        entity_book_id=entity_book_id,
    )
    query = db.query(VoucherHeader).filter(VoucherHeader.company_id == company_id)
    query = _apply_voucher_scope_filters(
        query,
        branch_id=branch_id,
        entity_gstin_id=entity_gstin_id,
        entity_book_id=entity_book_id,
    )
    if date_from:
        query = query.filter(VoucherHeader.voucher_date >= date_from)
    if date_to:
        query = query.filter(VoucherHeader.voucher_date <= date_to)
    query = _apply_voucher_type_filter(query, voucher_type, db=db, company_id=company_id)
    if not include_cancelled:
        query = query.filter(or_(VoucherHeader.is_cancelled == False, VoucherHeader.is_cancelled.is_(None)))
    if search:
        query = query.filter(
            or_(
                VoucherHeader.party_name.ilike(f"%{search}%"),
                VoucherHeader.party_gstin.ilike(f"%{search}%"),
                VoucherHeader.voucher_number.ilike(f"%{search}%"),
                VoucherHeader.reference_number.ilike(f"%{search}%"),
                VoucherHeader.narration.ilike(f"%{search}%"),
            )
        )
    return query


def _financial_year_range_for_date(value: date) -> tuple[str, str]:
    year = value.year if value.month >= 4 else value.year - 1
    return f"{year}-04-01", f"{year + 1}-03-31"


def _is_current_fy_to_date_default(date_from: Optional[str], date_to: Optional[str]) -> bool:
    if not date_from or not date_to:
        return False
    today = date.today()
    current_fy_from, _ = _financial_year_range_for_date(today)
    return date_from == current_fy_from and date_to == today.isoformat()


def _voucher_total_amount(voucher: VoucherHeader, ledger_lines: list[VoucherLedgerLine]) -> float:
    total = abs(_to_float(voucher.amount))
    if total > 0:
        return total
    debit = sum(abs(_to_float(line.amount)) for line in ledger_lines if bool(line.is_debit))
    credit = sum(abs(_to_float(line.amount)) for line in ledger_lines if not bool(line.is_debit))
    return max(debit, credit)


def _inventory_base_amount(inventory_lines: list[VoucherInventoryLine]) -> float:
    return sum(abs(_to_float(line.amount)) for line in inventory_lines if _to_float(line.amount) != 0)


def _voucher_base_sign(voucher_type: Optional[str]) -> float:
    sign = -1.0 if _voucher_tax_side(voucher_type) == "output" else 1.0
    return sign * _voucher_report_sign(voucher_type)


def _taxable_base_amount_from_tax_lines(tax_lines: list[VoucherTaxLine]) -> float:
    taxable_by_component: dict[str, float] = {}
    for line in tax_lines:
        component = _tax_component(getattr(line, "tax_type", None))
        taxable_amount = abs(_to_float(getattr(line, "taxable_amount", None)))
        if not component or taxable_amount < 0.005:
            continue
        taxable_by_component[component] = taxable_by_component.get(component, 0.0) + taxable_amount
    if not taxable_by_component:
        return 0.0
    if taxable_by_component.get("igst", 0.0) > 0:
        return taxable_by_component["igst"]
    cgst_base = taxable_by_component.get("cgst", 0.0)
    sgst_base = taxable_by_component.get("sgst", 0.0)
    if cgst_base > 0 or sgst_base > 0:
        return max(cgst_base, sgst_base)
    return max(taxable_by_component.values())


def _inventory_base_names(inventory_lines: list[VoucherInventoryLine]) -> str:
    names: list[str] = []
    seen: set[str] = set()
    for line in inventory_lines:
        name = str(getattr(line, "item_name", "") or "").strip()
        if not name:
            continue
        key = name.lower()
        if key in seen:
            continue
        seen.add(key)
        names.append(name)
        if len(names) >= 5:
            break
    return ", ".join(names) or "Inventory Items"


def _ledger_base_amount(ctx: dict[str, Any], voucher: VoucherHeader, ledger_lines: list[VoucherLedgerLine]) -> tuple[float, str]:
    base_total = 0.0
    categories: set[str] = set()
    excluded_groups = {
        "duties & taxes",
        "sundry debtors",
        "sundry creditors",
        "bank accounts",
        "cash-in-hand",
        "cash in hand",
        "bank od a/c",
        "secured loans",
        "unsecured loans",
    }
    base_groups = {
        "sales accounts": "Sales",
        "sale accounts": "Sales",
        "purchases accounts": "Purchase",
        "purchase accounts": "Purchase",
        "direct expenses": "Expense",
        "indirect expenses": "Expense",
        "fixed assets": "Asset",
        "fixed asset": "Asset",
    }
    for line in ledger_lines:
        meta = _ledger_meta_for(ctx, int(voucher.company_id), line.ledger_name)
        group_key = _normalize_group_key(meta.get("primary_group") or meta.get("parent"))
        tag = _effective_tag_for_ledger(ctx, int(voucher.company_id), line.ledger_name)
        if tag == "ignore":
            continue
        if tag in _TDS_BASE_TAGS:
            category = "Asset" if tag == "asset_base" else "Expense"
        else:
            category = base_groups.get(group_key)
        if not category:
            if group_key in excluded_groups or tag in (_GST_NORMAL_TAGS | _GST_RCM_TAGS | _GST_IMPORT_TAGS | _GST_CASH_LEDGER_TAGS | _GST_CREDIT_LEDGER_TAGS | _TDS_LEDGER_TAGS | _PARTY_LEDGER_TAGS):
                continue
            continue
        categories.add(category)
        base_total += abs(_to_float(line.amount))
    return base_total, ", ".join(sorted(categories))


def _gst_base_amount(ctx: dict[str, Any], voucher: VoucherHeader, ledger_lines: list[VoucherLedgerLine]) -> tuple[float, str, str, str]:
    base_total = 0.0
    debit_total = 0.0
    credit_total = 0.0
    categories: set[str] = set()
    base_lines: list[VoucherLedgerLine] = []
    inventory_lines = ctx.get("inventory_lines_by_voucher", {}).get(int(voucher.id), [])
    tax_lines = ctx.get("tax_lines_by_voucher", {}).get(int(voucher.id), [])
    excluded_groups = {
        "duties & taxes",
        "sundry debtors",
        "sundry creditors",
        "bank accounts",
        "cash-in-hand",
        "cash in hand",
        "bank od a/c",
        "secured loans",
        "unsecured loans",
    }
    base_groups = {
        "sales accounts": "Sales",
        "sale accounts": "Sales",
        "purchases accounts": "Purchase",
        "purchase accounts": "Purchase",
        "direct expenses": "Expense",
        "indirect expenses": "Expense",
        "direct incomes": "Income",
        "indirect incomes": "Income",
        "fixed assets": "Asset",
        "fixed asset": "Asset",
    }
    excluded_tags = (
        _GST_NORMAL_TAGS
        | _GST_RCM_TAGS
        | _GST_IMPORT_TAGS
        | _GST_CASH_LEDGER_TAGS
        | _GST_CREDIT_LEDGER_TAGS
        | _TDS_LEDGER_TAGS
        | _PARTY_LEDGER_TAGS
        | {"ignore"}
    )
    for line in ledger_lines:
        meta = _ledger_meta_for(ctx, int(voucher.company_id), line.ledger_name)
        group_key = _normalize_group_key(meta.get("primary_group") or meta.get("parent"))
        tag = _effective_tag_for_ledger(ctx, int(voucher.company_id), line.ledger_name)
        if tag in excluded_tags or group_key in excluded_groups:
            continue
        if tag in _TDS_BASE_TAGS:
            category = "Asset" if tag == "asset_base" else "Expense"
        else:
            category = base_groups.get(group_key)
        if not category:
            continue
        categories.add(category)
        base_lines.append(line)
        base_total += _ledger_signed_amount(line)
        debit_total += _ledger_debit_amount(line)
        credit_total += _ledger_credit_amount(line)

    if abs(base_total) < 0.005 and not base_lines:
        fallback_total = _inventory_base_amount(inventory_lines)
        fallback_names = ""
        if fallback_total > 0.005:
            categories.add("Inventory")
            fallback_names = _inventory_base_names(inventory_lines)
        else:
            fallback_total = _taxable_base_amount_from_tax_lines(tax_lines)
            if fallback_total > 0.005:
                categories.add("Taxable")
                fallback_names = "GST Taxable Amount"
        if fallback_total > 0.005:
            base_total = _money(_voucher_base_sign(voucher.voucher_type) * fallback_total)
            return (
                base_total,
                ", ".join(sorted(categories)),
                fallback_names,
                _signed_values_dr_cr_label([base_total]),
            )

    return (
        _money(base_total),
        ", ".join(sorted(categories)),
        _join_unique_ledger_names(base_lines),
        _amount_dr_cr_label(debit_total, credit_total),
    )


def _voucher_entity_gstin(ctx: dict[str, Any], voucher: VoucherHeader) -> tuple[Optional[str], Optional[str]]:
    entity_gstin = ctx["entity_gstin_map"].get(int(voucher.entity_gstin_id)) if voucher.entity_gstin_id else None
    if entity_gstin:
        return entity_gstin.gstin, entity_gstin.state_name or entity_gstin.state_code
    company = ctx["company_map"].get(int(voucher.company_id))
    if company:
        return company.gstin, None
    return None, None


def _party_details(ctx: dict[str, Any], voucher: VoucherHeader) -> dict[str, Optional[str]]:
    meta = _ledger_meta_for(ctx, int(voucher.company_id), voucher.party_name)
    return {
        "gstin": voucher.party_gstin or meta.get("gstin"),
        "pan": meta.get("pan"),
        "state": meta.get("state"),
        "address": meta.get("address"),
    }


def _gst_row_exception(
    voucher: VoucherHeader,
    issue: str,
    why: str,
    severity: str = "warning",
    amount: float = 0.0,
    details: Optional[str] = None,
) -> dict[str, Any]:
    return {
        "issue": issue,
        "severity": severity,
        "why": why,
        "voucher_id": voucher.id,
        "voucher_date": voucher.voucher_date.isoformat() if voucher.voucher_date else None,
        "voucher_reference": voucher.reference_number or voucher.voucher_number,
        "voucher_number": voucher.voucher_number,
        "voucher_type": voucher.voucher_type,
        "party_name": voucher.party_name,
        "gstin": voucher.party_gstin,
        "amount": _money(amount),
        "details": details or "",
    }


def _signed_gst_tax_amount(
    voucher: VoucherHeader,
    tax_line: VoucherTaxLine,
    signed_ledger_amounts: dict[str, float],
) -> float:
    tax_amount = abs(_to_float(tax_line.tax_amount))
    ledger_key = _normalize_ledger_key(tax_line.ledger_name)
    signed_ledger_amount = signed_ledger_amounts.get(ledger_key, 0.0)
    if tax_amount < 0.005 and abs(signed_ledger_amount) > 0.005:
        return _money(signed_ledger_amount)
    if abs(signed_ledger_amount) > 0.005:
        return _money(tax_amount if signed_ledger_amount > 0 else -tax_amount)
    return _money(_voucher_report_sign(voucher.voucher_type) * tax_amount)


def _build_gst_report_rows(vouchers: list[VoucherHeader], ctx: dict[str, Any]):
    outward_rows: list[dict[str, Any]] = []
    inward_rows: list[dict[str, Any]] = []
    rcm_rows: list[dict[str, Any]] = []
    exceptions: list[dict[str, Any]] = []
    summary = {
        "total_outward_taxable_value": 0.0,
        "output_cgst": 0.0,
        "output_sgst": 0.0,
        "output_igst": 0.0,
        "output_cess": 0.0,
        "total_output_tax": 0.0,
        "total_inward_taxable_value": 0.0,
        "eligible_itc_cgst": 0.0,
        "eligible_itc_sgst": 0.0,
        "eligible_itc_igst": 0.0,
        "eligible_itc_cess": 0.0,
        "total_eligible_itc": 0.0,
        "ineligible_itc": 0.0,
        "rcm_liability": 0.0,
        "gst_paid_through_cash": 0.0,
        "gst_paid_through_credit": 0.0,
        "net_gst_payable": 0.0,
    }

    for voucher in vouchers:
        ledger_lines = ctx["ledger_lines_by_voucher"].get(int(voucher.id), [])
        tax_lines = ctx["tax_lines_by_voucher"].get(int(voucher.id), [])
        inventory_lines = ctx["inventory_lines_by_voucher"].get(int(voucher.id), [])
        side = _voucher_tax_side(voucher.voucher_type)
        entity_gstin, entity_state = _voucher_entity_gstin(ctx, voucher)
        party = _party_details(ctx, voucher)

        taxable_value, ledger_category, base_ledger_names, base_dr_cr = _gst_base_amount(ctx, voucher, ledger_lines)
        signed_ledger_amounts: dict[str, float] = {}
        for line in ledger_lines:
            key = _normalize_ledger_key(line.ledger_name)
            if not key:
                continue
            signed_ledger_amounts[key] = signed_ledger_amounts.get(key, 0.0) + _ledger_signed_amount(line)
        rates: set[str] = set()
        normal_tax = {"cgst": 0.0, "sgst": 0.0, "igst": 0.0, "cess": 0.0}
        output_tax = {"cgst": 0.0, "sgst": 0.0, "igst": 0.0, "cess": 0.0}
        input_tax = {"cgst": 0.0, "sgst": 0.0, "igst": 0.0, "cess": 0.0}
        rcm_tax = {"cgst": 0.0, "sgst": 0.0, "igst": 0.0, "cess": 0.0}
        import_tax = {"cgst": 0.0, "sgst": 0.0, "igst": 0.0, "cess": 0.0}
        tax_ledgers: set[str] = set()
        unmapped_tax_ledgers: set[str] = set()
        has_rcm = False

        for tax_line in tax_lines:
            component = _tax_component(tax_line.tax_type)
            if not component:
                continue
            mapped_tag = _mapped_tag_for(ctx, int(voucher.company_id), tax_line.ledger_name)
            if not mapped_tag:
                if _normalize_tax_report_tag(
                    None,
                    tax_line.ledger_name,
                    tax_line.tax_type,
                    _ledger_meta_for(ctx, int(voucher.company_id), tax_line.ledger_name).get("primary_group"),
                ):
                    unmapped_tax_ledgers.add(tax_line.ledger_name or tax_line.tax_type or "GST ledger")
                continue
            tag = _normalize_tax_report_tag(
                mapped_tag,
                tax_line.ledger_name,
                tax_line.tax_type,
                _ledger_meta_for(ctx, int(voucher.company_id), tax_line.ledger_name).get("primary_group"),
            )
            if tag == "ignore":
                continue
            if tag not in (_GST_NORMAL_TAGS | _GST_RCM_TAGS | _GST_IMPORT_TAGS):
                continue
            amount = _signed_gst_tax_amount(voucher, tax_line, signed_ledger_amounts)
            if tax_line.ledger_name:
                tax_ledgers.add(tax_line.ledger_name)
            if _to_float(tax_line.tax_rate) != 0:
                rates.add(str(_money(tax_line.tax_rate)).rstrip("0").rstrip("."))

            line_side = side
            if tag == "outward_gst":
                line_side = "output"
            elif tag == "inward_gst":
                line_side = "input"
            elif tag in _GST_NORMAL_TAGS and not line_side:
                if amount < -0.005:
                    line_side = "output"
                elif amount > 0.005:
                    line_side = "input"
            if tag in _GST_RCM_TAGS:
                has_rcm = True
                rcm_tax[component] += amount
                continue
            if tag in _GST_IMPORT_TAGS:
                import_tax[component] += amount
                continue

            normal_tax[component] += amount
            if line_side == "output":
                output_tax[component] += amount
            elif line_side == "input":
                input_tax[component] += amount

        for line in ledger_lines:
            tag = _effective_tag_for_ledger(ctx, int(voucher.company_id), line.ledger_name)
            if tag in _GST_CASH_LEDGER_TAGS:
                summary["gst_paid_through_cash"] += abs(_ledger_signed_amount(line))
            elif tag in _GST_CREDIT_LEDGER_TAGS:
                summary["gst_paid_through_credit"] += abs(_ledger_signed_amount(line))

        total_output_tax = sum(output_tax.values())
        total_input_tax = sum(input_tax.values())
        total_rcm_tax = sum(rcm_tax.values())
        total_import_tax = sum(import_tax.values())
        invoice_total = taxable_value + total_output_tax + total_input_tax + total_rcm_tax + total_import_tax
        hsn_sac = ", ".join(
            sorted(
                {
                    str(value).strip()
                    for line in inventory_lines
                    for value in (line.hsn_code, line.sac_code)
                    if value and str(value).strip()
                }
            )
        )
        effective_rate = ", ".join(sorted(rates, key=lambda item: float(item) if item.replace(".", "", 1).isdigit() else 0))
        if not effective_rate:
            rate_value = _percentage(total_output_tax or total_input_tax or total_rcm_tax or sum(normal_tax.values()), taxable_value)
            effective_rate = "" if rate_value is None else str(rate_value).rstrip("0").rstrip(".")

        base_row = {
            "voucher_id": voucher.id,
            "voucher_date": voucher.voucher_date.isoformat() if voucher.voucher_date else None,
            "voucher_number": voucher.voucher_number,
            "voucher_reference": voucher.reference_number or voucher.voucher_number,
            "voucher_type": voucher.voucher_type,
            "party_name": voucher.party_name,
            "party_gstin": party.get("gstin"),
            "entity_gstin": entity_gstin,
            "bill_to": voucher.bill_to_name or _extract_extra_text(voucher.extra, "bill_to_place") or voucher.bill_to_address,
            "ship_to": voucher.ship_to_name or _extract_extra_text(voucher.extra, "ship_to_place") or voucher.ship_to_address,
            "place_of_supply": voucher.place_of_supply or _extract_extra_text(voucher.extra, "place_of_party"),
            "base_dr_cr": base_dr_cr,
            "base_ledger_names": base_ledger_names,
            "taxable_value": _money(taxable_value),
            "invoice_total": _money(invoice_total),
            "gst_rate": effective_rate,
            "hsn_sac": hsn_sac,
            "reverse_charge_flag": "Yes" if has_rcm else "No",
            "export_sez_flag": "Yes" if any(token in (voucher.narration or "").upper() for token in ("EXPORT", "SEZ")) else "No",
            "ledger_category": ledger_category,
            "tax_ledgers": ", ".join(sorted(tax_ledgers)),
            "is_cancelled": bool(voucher.is_cancelled),
        }

        if side == "output" or total_output_tax:
            row = {
                **base_row,
                "gst_category": "Outward",
                "gstin": party.get("gstin"),
                "gst_dr_cr": _signed_values_dr_cr_label(list(output_tax.values())),
                "cgst_amount": _money(output_tax["cgst"]),
                "sgst_amount": _money(output_tax["sgst"]),
                "igst_amount": _money(output_tax["igst"]),
                "cess_amount": _money(output_tax["cess"]),
                "total_tax": _money(total_output_tax),
            }
            if taxable_value or total_output_tax:
                outward_rows.append(row)
                summary["total_outward_taxable_value"] += taxable_value
                summary["output_cgst"] += output_tax["cgst"]
                summary["output_sgst"] += output_tax["sgst"]
                summary["output_igst"] += output_tax["igst"]
                summary["output_cess"] += output_tax["cess"]

        if side == "input" or total_input_tax:
            itc_eligible = bool(party.get("gstin")) and not has_rcm
            row = {
                **base_row,
                "gst_category": "Inward",
                "supplier_gstin": party.get("gstin"),
                "gst_dr_cr": _signed_values_dr_cr_label(list(input_tax.values())),
                "cgst_itc": _money(input_tax["cgst"]),
                "sgst_itc": _money(input_tax["sgst"]),
                "igst_itc": _money(input_tax["igst"]),
                "cess_itc": _money(input_tax["cess"]),
                "total_itc": _money(total_input_tax),
                "rcm_applicable": "Yes" if has_rcm else "No",
                "itc_eligibility": "Eligible" if itc_eligible else "Ineligible" if total_input_tax else "",
            }
            if taxable_value or total_input_tax:
                inward_rows.append(row)
                summary["total_inward_taxable_value"] += taxable_value
                if itc_eligible:
                    summary["eligible_itc_cgst"] += input_tax["cgst"]
                    summary["eligible_itc_sgst"] += input_tax["sgst"]
                    summary["eligible_itc_igst"] += input_tax["igst"]
                    summary["eligible_itc_cess"] += input_tax["cess"]
                else:
                    summary["ineligible_itc"] += abs(total_input_tax)

        if has_rcm or total_rcm_tax:
            rcm_rows.append(
                {
                    **base_row,
                    "gst_category": "RCM",
                    "expense_ledger": ledger_category,
                    "gst_dr_cr": _signed_values_dr_cr_label(list(rcm_tax.values())),
                    "cgst_rcm": _money(rcm_tax["cgst"]),
                    "sgst_rcm": _money(rcm_tax["sgst"]),
                    "igst_rcm": _money(rcm_tax["igst"]),
                    "cess_rcm": _money(rcm_tax["cess"]),
                    "total_rcm_tax": _money(total_rcm_tax),
                    "payment_status": "Unverified",
                    "itc_claimed_status": "Unverified",
                }
            )
            summary["rcm_liability"] += abs(total_rcm_tax)

        if (side in {"output", "input"} or total_output_tax or total_input_tax or total_rcm_tax) and not party.get("gstin"):
            exceptions.append(
                _gst_row_exception(
                    voucher,
                    "Missing GSTIN",
                    "Party GSTIN is required for GST reconciliation and filing checks.",
                    amount=invoice_total,
                )
            )
        elif party.get("gstin") and not _GSTIN_RE.match(str(party.get("gstin")).upper()):
            exceptions.append(
                _gst_row_exception(
                    voucher,
                    "GSTIN invalid format",
                    "GSTIN does not match the expected 15-character format.",
                    amount=invoice_total,
                    details=str(party.get("gstin")),
                )
            )
        if unmapped_tax_ledgers:
            exceptions.append(
                _gst_row_exception(
                    voucher,
                    "Tax ledger not mapped",
                    "Ledger Tax Map has no manual category for one or more GST ledgers.",
                    amount=sum(abs(value) for value in normal_tax.values()) + abs(total_rcm_tax),
                    details=", ".join(sorted(unmapped_tax_ledgers)),
                )
            )
        party_gstin = str(party.get("gstin") or "").upper()
        entity_gstin_text = str(entity_gstin or "").upper()
        if len(party_gstin) >= 2 and len(entity_gstin_text) >= 2:
            same_state = party_gstin[:2] == entity_gstin_text[:2]
            if same_state and abs(output_tax["igst"] + input_tax["igst"]) > 0.005:
                exceptions.append(
                    _gst_row_exception(
                        voucher,
                        "IGST used for same-state party",
                        "Same-state GSTINs normally require CGST and SGST.",
                        amount=output_tax["igst"] + input_tax["igst"],
                    )
                )
            if not same_state and abs(output_tax["cgst"] + output_tax["sgst"] + input_tax["cgst"] + input_tax["sgst"]) > 0.005:
                exceptions.append(
                    _gst_row_exception(
                        voucher,
                        "CGST/SGST used for interstate party",
                        "Different-state GSTINs normally require IGST.",
                        amount=output_tax["cgst"] + output_tax["sgst"] + input_tax["cgst"] + input_tax["sgst"],
                    )
                )
        reported_total = taxable_value + total_output_tax + total_input_tax + total_rcm_tax + total_import_tax
        voucher_total = _voucher_total_amount(voucher, ledger_lines)
        if abs(reported_total) > 0.005 and voucher_total > 0.005 and abs(abs(reported_total) - voucher_total) > max(2.0, voucher_total * 0.03):
            exceptions.append(
                _gst_row_exception(
                    voucher,
                    "Taxable value mismatch",
                    "Taxable plus tax does not reconcile closely with voucher total.",
                    amount=invoice_total,
                    details=f"Taxable {taxable_value:.2f}, tax {(total_output_tax + total_input_tax + total_rcm_tax + total_import_tax):.2f}",
                )
            )

    summary["total_output_tax"] = summary["output_cgst"] + summary["output_sgst"] + summary["output_igst"] + summary["output_cess"]
    summary["total_eligible_itc"] = (
        summary["eligible_itc_cgst"]
        + summary["eligible_itc_sgst"]
        + summary["eligible_itc_igst"]
        + summary["eligible_itc_cess"]
    )
    summary["net_gst_payable"] = summary["total_output_tax"] + summary["rcm_liability"] - summary["total_eligible_itc"]
    summary = {key: _money(value) for key, value in summary.items()}

    return outward_rows, inward_rows, rcm_rows, summary, exceptions


def _paginate_rows(rows: list[dict[str, Any]], page: int, page_size: int) -> tuple[list[dict[str, Any]], int, int, int]:
    if page < 1:
        page = 1
    if page_size not in (50, 100, 250, 500, 1000):
        page_size = 100
    total = len(rows)
    return rows[(page - 1) * page_size : page * page_size], total, page, page_size


def _combined_gst_report_rows(
    outward_rows: list[dict[str, Any]],
    inward_rows: list[dict[str, Any]],
    rcm_rows: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    rows = [*outward_rows, *inward_rows, *rcm_rows]
    return sorted(
        rows,
        key=lambda row: (
            str(row.get("voucher_date") or ""),
            int(row.get("voucher_id") or 0),
            {"Outward": 0, "Inward": 1, "RCM": 2}.get(str(row.get("gst_category") or ""), 9),
        ),
        reverse=True,
    )


@router.get("/gst-compliance")
def gst_compliance_report(
    company_id: int,
    report_type: str = "outward",
    branch_id: Optional[int] = None,
    entity_gstin_id: Optional[int] = None,
    entity_book_id: Optional[int] = None,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    voucher_type: Optional[str] = None,
    search: Optional[str] = None,
    exception_only: bool = False,
    include_cancelled: bool = False,
    page: int = 1,
    page_size: int = 100,
    db: Session = Depends(get_db),
):
    normalized_report_type = (report_type or "outward").strip().lower().replace("-", "_")
    if normalized_report_type in {"all", "combined_report"}:
        normalized_report_type = "combined"
    if normalized_report_type not in {"combined", "outward", "inward", "rcm", "summary", "exceptions"}:
        raise HTTPException(status_code=400, detail="Unsupported GST report_type")
    effective_date_from = date_from
    effective_date_to = date_to
    query = _base_report_query(
        db,
        company_id=company_id,
        branch_id=branch_id,
        entity_gstin_id=entity_gstin_id,
        entity_book_id=entity_book_id,
        date_from=date_from,
        date_to=date_to,
        voucher_type=voucher_type,
        search=search,
        include_cancelled=include_cancelled,
    )
    vouchers = query.order_by(VoucherHeader.voucher_date.desc(), VoucherHeader.id.desc()).all()
    if not vouchers and _is_current_fy_to_date_default(date_from, date_to):
        latest_voucher = (
            _base_report_query(
                db,
                company_id=company_id,
                branch_id=branch_id,
                entity_gstin_id=entity_gstin_id,
                entity_book_id=entity_book_id,
                date_from=None,
                date_to=None,
                voucher_type=voucher_type,
                search=search,
                include_cancelled=include_cancelled,
            )
            .order_by(VoucherHeader.voucher_date.desc(), VoucherHeader.id.desc())
            .first()
        )
        if latest_voucher:
            effective_date_from, effective_date_to = _financial_year_range_for_date(latest_voucher.voucher_date)
            if (effective_date_from, effective_date_to) != (date_from, date_to):
                vouchers = (
                    _base_report_query(
                        db,
                        company_id=company_id,
                        branch_id=branch_id,
                        entity_gstin_id=entity_gstin_id,
                        entity_book_id=entity_book_id,
                        date_from=effective_date_from,
                        date_to=effective_date_to,
                        voucher_type=voucher_type,
                        search=search,
                        include_cancelled=include_cancelled,
                    )
                    .order_by(VoucherHeader.voucher_date.desc(), VoucherHeader.id.desc())
                    .all()
                )
    ctx = _build_report_context(db, vouchers)
    outward_rows, inward_rows, rcm_rows, summary, exceptions = _build_gst_report_rows(vouchers, ctx)

    if normalized_report_type == "summary":
        rows = [{"section": _gst_summary_section(key), "metric": _gst_summary_label(key), "amount": value} for key, value in summary.items()]
    elif normalized_report_type == "exceptions" or exception_only:
        rows = exceptions
    elif normalized_report_type == "combined":
        rows = _combined_gst_report_rows(outward_rows, inward_rows, rcm_rows)
    elif normalized_report_type == "inward":
        rows = inward_rows
    elif normalized_report_type == "rcm":
        rows = rcm_rows
    else:
        rows = outward_rows

    items, total, page, page_size = _paginate_rows(rows, page, page_size)
    return {
        "meta": {
            "company_id": company_id,
            "report_type": normalized_report_type,
            "date_from": effective_date_from,
            "date_to": effective_date_to,
            "branch_id": branch_id,
            "entity_gstin_id": entity_gstin_id,
            "entity_book_id": entity_book_id,
        },
        "total": total,
        "page": page,
        "page_size": page_size,
        "summary": summary,
        "items": items,
    }


def _gst_summary_section(key: str) -> str:
    if key.startswith("output") or key.startswith("total_output"):
        return "Output"
    if key.startswith("eligible") or key.startswith("total_eligible") or key.startswith("ineligible") or key.startswith("total_inward"):
        return "ITC"
    if key.startswith("rcm"):
        return "RCM"
    if key.startswith("gst_paid"):
        return "Payment"
    return "Net"


def _gst_summary_label(key: str) -> str:
    labels = {
        "total_outward_taxable_value": "Total Outward Taxable Value",
        "output_cgst": "Output CGST",
        "output_sgst": "Output SGST",
        "output_igst": "Output IGST",
        "output_cess": "Output CESS",
        "total_output_tax": "Total Output Tax",
        "total_inward_taxable_value": "Total Inward Taxable Value",
        "eligible_itc_cgst": "Eligible ITC CGST",
        "eligible_itc_sgst": "Eligible ITC SGST",
        "eligible_itc_igst": "Eligible ITC IGST",
        "eligible_itc_cess": "Eligible ITC CESS",
        "total_eligible_itc": "Total Eligible ITC",
        "ineligible_itc": "Ineligible ITC",
        "rcm_liability": "RCM Liability",
        "gst_paid_through_cash": "GST Paid Through Cash",
        "gst_paid_through_credit": "GST Paid Through Credit",
        "net_gst_payable": "Net GST Payable",
    }
    return labels.get(key, key.replace("_", " ").title())


def _tds_section_from_name(name: Optional[str]) -> str:
    text = (name or "").upper()
    match = re.search(r"\b(194[A-Z]?|195|196[A-Z]?|197|206[A-Z]{1,2})\b", text)
    if match:
        return match.group(1)
    match = re.search(r"SECTION\s*([0-9]{3}[A-Z]?)", text)
    return match.group(1) if match else ""


def _tds_exception(
    voucher: VoucherHeader,
    issue: str,
    why: str,
    severity: str = "warning",
    amount: float = 0.0,
    details: Optional[str] = None,
) -> dict[str, Any]:
    return {
        "issue": issue,
        "severity": severity,
        "why": why,
        "voucher_id": voucher.id,
        "voucher_date": voucher.voucher_date.isoformat() if voucher.voucher_date else None,
        "voucher_reference": voucher.reference_number or voucher.voucher_number,
        "voucher_number": voucher.voucher_number,
        "voucher_type": voucher.voucher_type,
        "party_name": voucher.party_name,
        "amount": _money(amount),
        "details": details or "",
    }


def _find_party_meta(ctx: dict[str, Any], voucher: VoucherHeader, ledger_lines: list[VoucherLedgerLine]) -> tuple[str, dict[str, Any]]:
    if voucher.party_name:
        meta = _ledger_meta_for(ctx, int(voucher.company_id), voucher.party_name)
        if meta:
            return voucher.party_name, meta
    for line in ledger_lines:
        meta = _ledger_meta_for(ctx, int(voucher.company_id), line.ledger_name)
        group_key = _normalize_group_key(meta.get("primary_group") or meta.get("parent"))
        tag = _effective_tag_for_ledger(ctx, int(voucher.company_id), line.ledger_name)
        if tag in _PARTY_LEDGER_TAGS or group_key in {"sundry creditors", "sundry debtors"}:
            return line.ledger_name, meta
    return voucher.party_name or "", {}


def _tds_base_group_label(group_key: str) -> Optional[str]:
    if group_key not in _TDS_GROSS_GROUPS:
        return None
    if group_key in {"fixed assets", "fixed asset"}:
        return "Fixed Assets"
    if group_key in {"purchases accounts", "purchase accounts"}:
        return "Purchases"
    if group_key == "direct expenses":
        return "Direct Expenses"
    if group_key == "indirect expenses":
        return "Indirect Expenses"
    return None


def _join_unique_ledger_names(lines: list[VoucherLedgerLine]) -> str:
    names: list[str] = []
    seen: set[str] = set()
    for line in lines:
        name = (line.ledger_name or "").strip()
        key = _normalize_ledger_key(name)
        if not name or not key or key in seen:
            continue
        names.append(name)
        seen.add(key)
    return ", ".join(names)


def _looks_like_tds_receivable_name(name: Optional[str]) -> bool:
    text = re.sub(r"[^A-Z0-9]+", " ", (name or "").upper()).strip()
    padded = f" {text} "
    return any(token in padded for token in (" RECEIVABLE ", " RECOVERABLE ", " REFUND "))


def _build_tds_report_rows(vouchers: list[VoucherHeader], ctx: dict[str, Any]):
    voucher_rows: list[dict[str, Any]] = []
    exceptions: list[dict[str, Any]] = []

    for voucher in vouchers:
        ledger_lines = ctx["ledger_lines_by_voucher"].get(int(voucher.id), [])
        tds_lines: list[VoucherLedgerLine] = []
        base_lines: list[VoucherLedgerLine] = []
        base_group_by_line_id: dict[int, str] = {}
        fixed_asset_base = False

        for line in ledger_lines:
            meta = _ledger_meta_for(ctx, int(voucher.company_id), line.ledger_name)
            mapped_tag = _mapped_tag_for(ctx, int(voucher.company_id), line.ledger_name)
            group_key = _normalize_group_key(meta.get("primary_group") or meta.get("parent"))
            if mapped_tag == "tds_payable" and not _looks_like_tds_receivable_name(line.ledger_name):
                tds_lines.append(line)
                continue

            group_label = _tds_base_group_label(group_key)
            if group_label:
                base_lines.append(line)
                if getattr(line, "id", None) is not None:
                    base_group_by_line_id[int(line.id)] = group_label
                if group_label == "Fixed Assets":
                    fixed_asset_base = True

        party_name, party_meta = _find_party_meta(ctx, voucher, ledger_lines)
        pan = party_meta.get("pan")
        gstn = getattr(voucher, "party_gstin", None) or party_meta.get("gstin")
        narration = getattr(voucher, "narration", None) or ""
        base_total = sum(abs(_to_float(line.amount)) for line in base_lines)
        tds_ledger_name = _join_unique_ledger_names(tds_lines)
        signed_tds = sum(_tds_line_signed_amount(line) for line in tds_lines)
        dr_amount = sum(_ledger_debit_amount(line) for line in tds_lines)
        cr_amount = sum(_ledger_credit_amount(line) for line in tds_lines)
        section_values = sorted(
            {
                section
                for section in (_tds_section_from_name(line.ledger_name) for line in tds_lines)
                if section
            }
        )
        tds_section = ", ".join(section_values)

        tds_target_base_index: Optional[int] = None
        if tds_lines and base_lines:
            tds_target_base_index = max(
                range(len(base_lines)),
                key=lambda idx: abs(_to_float(base_lines[idx].amount)),
            )

        for index, line in enumerate(base_lines):
            gross_amount = _ledger_signed_amount(line)
            row_has_tds = tds_target_base_index == index
            if row_has_tds:
                row_tds = signed_tds
                row_dr = dr_amount
                row_cr = cr_amount
            else:
                row_tds = 0.0
                row_dr = 0.0
                row_cr = 0.0

            rate = _signed_percentage(row_tds, gross_amount) if row_has_tds else None
            expense_dr_amount = _ledger_debit_amount(line)
            expense_cr_amount = _ledger_credit_amount(line)
            display_tds_amount: float | str = _money(row_tds)
            if tds_lines and not row_has_tds:
                display_tds_amount = ""
            voucher_rows.append(
                {
                    "voucher_id": voucher.id,
                    "voucher_date": voucher.voucher_date.isoformat() if voucher.voucher_date else None,
                    "voucher_reference": voucher.reference_number or voucher.voucher_number,
                    "voucher_number": voucher.voucher_number,
                    "voucher_type": voucher.voucher_type,
                    "party_name": party_name,
                    "gstn": gstn or "",
                    "expense_ledger_name": line.ledger_name,
                    "tds_ledger_name": tds_ledger_name if row_has_tds else "",
                    "group": base_group_by_line_id.get(int(line.id), "") if getattr(line, "id", None) is not None else "",
                    "pan": pan or "",
                    "expense_dr_cr": _ledger_dr_cr_label(line),
                    "expense_dr_amount": _money(expense_dr_amount),
                    "expense_cr_amount": _money(expense_cr_amount),
                    "gross_amount": _money(gross_amount),
                    "tds_dr_cr": _amount_dr_cr_label(row_dr, row_cr),
                    "tds_dr_amount": _money(row_dr),
                    "tds_cr_amount": _money(row_cr),
                    "tds_amount": display_tds_amount,
                    "dr_amount": _money(row_dr),
                    "cr_amount": _money(row_cr),
                    "net_payable": _money(gross_amount - row_tds),
                    "tds_section": tds_section if row_has_tds else "",
                    "tds_rate": "" if rate is None else rate,
                    "deduction_date": voucher.voucher_date.isoformat() if voucher.voucher_date else None,
                    "payment_date": "",
                    "challan_reference": "",
                    "narration": narration,
                    "remarks": "",
                }
            )

        if not base_lines and tds_lines:
            for line in tds_lines:
                line_signed_tds = _tds_line_signed_amount(line)
                rate = _percentage(line_signed_tds, 0)
                voucher_rows.append(
                    {
                        "voucher_id": voucher.id,
                        "voucher_date": voucher.voucher_date.isoformat() if voucher.voucher_date else None,
                        "voucher_reference": voucher.reference_number or voucher.voucher_number,
                        "voucher_number": voucher.voucher_number,
                        "voucher_type": voucher.voucher_type,
                    "party_name": party_name,
                    "gstn": gstn or "",
                    "expense_ledger_name": "",
                    "tds_ledger_name": line.ledger_name,
                    "group": "",
                    "pan": pan or "",
                    "expense_dr_cr": "",
                    "expense_dr_amount": 0.0,
                    "expense_cr_amount": 0.0,
                    "gross_amount": 0.0,
                    "tds_dr_cr": _amount_dr_cr_label(_ledger_debit_amount(line), _ledger_credit_amount(line)),
                    "tds_dr_amount": _money(_ledger_debit_amount(line)),
                    "tds_cr_amount": _money(_ledger_credit_amount(line)),
                    "tds_amount": _money(line_signed_tds),
                        "dr_amount": _money(_ledger_debit_amount(line)),
                        "cr_amount": _money(_ledger_credit_amount(line)),
                        "net_payable": _money(0 - line_signed_tds),
                        "tds_section": _tds_section_from_name(line.ledger_name),
                        "tds_rate": "" if rate is None else rate,
                        "deduction_date": voucher.voucher_date.isoformat() if voucher.voucher_date else None,
                        "payment_date": "",
                        "challan_reference": "",
                        "narration": narration,
                        "remarks": "",
                    }
                )

        if tds_lines:
            for line in tds_lines:
                line_signed_tds = _tds_line_signed_amount(line)
                if not pan:
                    exceptions.append(
                        _tds_exception(
                            voucher,
                            "TDS deducted but no party PAN",
                            "PAN is required for TDS return filing and rate validation.",
                            amount=line_signed_tds,
                            details=line.ledger_name,
                        )
                    )
                if line_signed_tds < 0:
                    exceptions.append(
                        _tds_exception(
                            voucher,
                            "Negative / reversal entry",
                            "Debit movement in TDS ledger may indicate reversal or adjustment.",
                            amount=line_signed_tds,
                            details=line.ledger_name,
                        )
                    )
        elif base_lines and party_name:
            exceptions.append(
                _tds_exception(
                    voucher,
                    "Expense booked but TDS not deducted",
                    "Voucher has purchase/expense/asset base ledgers and party ledger but no TDS ledger.",
                    amount=base_total,
                    details=", ".join(sorted(set(base_group_by_line_id.values()))),
                )
            )
            if fixed_asset_base:
                exceptions.append(
                    _tds_exception(
                        voucher,
                        "Fixed asset with TDS not captured",
                        "Fixed asset base voucher has no TDS ledger mapped or detected.",
                        amount=gross_amount,
                    )
                )

    return voucher_rows, exceptions


def _aggregate_tds(rows: list[dict[str, Any]], key_fields: list[str]) -> list[dict[str, Any]]:
    grouped: dict[tuple[Any, ...], dict[str, Any]] = {}
    for row in rows:
        key = tuple(row.get(field) or "" for field in key_fields)
        slot = grouped.setdefault(
            key,
            {field: row.get(field) or "" for field in key_fields} | {
                "voucher_count": 0,
                "expense_dr_amount": 0.0,
                "expense_cr_amount": 0.0,
                "gross_amount": 0.0,
                "tds_dr_amount": 0.0,
                "tds_cr_amount": 0.0,
                "tds_amount": 0.0,
                "dr_amount": 0.0,
                "cr_amount": 0.0,
                "net_payable": 0.0,
            },
        )
        slot["voucher_count"] += 1
        for field in (
            "expense_dr_amount",
            "expense_cr_amount",
            "gross_amount",
            "tds_dr_amount",
            "tds_cr_amount",
            "tds_amount",
            "dr_amount",
            "cr_amount",
            "net_payable",
        ):
            slot[field] += _to_float(row.get(field))
    return [
        {
            **slot,
            "expense_dr_amount": _money(slot["expense_dr_amount"]),
            "expense_cr_amount": _money(slot["expense_cr_amount"]),
            "gross_amount": _money(slot["gross_amount"]),
            "tds_dr_amount": _money(slot["tds_dr_amount"]),
            "tds_cr_amount": _money(slot["tds_cr_amount"]),
            "tds_amount": _money(slot["tds_amount"]),
            "dr_amount": _money(slot["dr_amount"]),
            "cr_amount": _money(slot["cr_amount"]),
            "net_payable": _money(slot["net_payable"]),
        }
        for slot in sorted(grouped.values(), key=lambda item: tuple(str(item.get(field) or "") for field in key_fields))
    ]


def _seed_and_assert_tds_kyc_parties(
    db: Session,
    *,
    company_id: int,
    rows: list[dict[str, Any]],
) -> None:
    company = db.query(Company).filter(Company.id == company_id).first()
    if not company or not getattr(company, "workspace_id", None):
        return
    seeded = []
    seen: set[tuple[str, str, str]] = set()
    for row in rows:
        name = str(row.get("party_name") or "").strip()
        pan = str(row.get("pan") or "").strip()
        gstin = str(row.get("gstn") or "").strip()
        if not any((name, pan, gstin)):
            continue
        key = (name.lower(), pan.upper(), gstin.upper())
        if key in seen:
            continue
        seen.add(key)
        seeded_row = seed_kyc_party(
            db,
            workspace_id=int(company.workspace_id),
            entity_id=int(company.id),
            party_type="vendor",
            legal_name=name or pan or gstin,
            gstin=gstin,
            pan=pan,
            source="tally_connector",
            source_reference=f"tds:{row.get('voucher_reference') or row.get('voucher_number') or row.get('voucher_id') or ''}"[:255],
            extra_details={
                "source_module": "tds_compliance",
                "tds_section": row.get("tds_section"),
            },
        )
        if seeded_row is not None:
            seeded.append(seeded_row)
    db.commit()
    assert_kyc_parties_usable(db, usage_label="TDS compliance usage", parties=seeded)


@router.get("/tds-compliance")
def tds_compliance_report(
    company_id: int,
    report_type: str = "vouchers",
    branch_id: Optional[int] = None,
    entity_gstin_id: Optional[int] = None,
    entity_book_id: Optional[int] = None,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    voucher_type: Optional[str] = None,
    search: Optional[str] = None,
    tds_section: Optional[str] = None,
    exception_only: bool = False,
    include_cancelled: bool = False,
    page: int = 1,
    page_size: int = 100,
    db: Session = Depends(get_db),
):
    normalized_report_type = (report_type or "vouchers").strip().lower().replace("-", "_")
    if normalized_report_type not in {"vouchers", "party_summary", "ledger_summary", "section_summary", "exceptions"}:
        raise HTTPException(status_code=400, detail="Unsupported TDS report_type")
    query = _base_report_query(
        db,
        company_id=company_id,
        branch_id=branch_id,
        entity_gstin_id=entity_gstin_id,
        entity_book_id=entity_book_id,
        date_from=date_from,
        date_to=date_to,
        voucher_type=voucher_type,
        search=search,
        include_cancelled=include_cancelled,
    )
    vouchers = query.order_by(VoucherHeader.voucher_date.desc(), VoucherHeader.id.desc()).all()
    ctx = _build_report_context(db, vouchers)
    voucher_rows, exceptions = _build_tds_report_rows(vouchers, ctx)
    if tds_section:
        needle = tds_section.strip().upper()
        voucher_rows = [row for row in voucher_rows if str(row.get("tds_section") or "").upper() == needle]
    _seed_and_assert_tds_kyc_parties(db, company_id=company_id, rows=voucher_rows)

    summary = {
        "voucher_count": len(voucher_rows),
        "expense_dr_amount": _money(sum(_to_float(row.get("expense_dr_amount")) for row in voucher_rows)),
        "expense_cr_amount": _money(sum(_to_float(row.get("expense_cr_amount")) for row in voucher_rows)),
        "gross_amount": _money(sum(_to_float(row.get("gross_amount")) for row in voucher_rows)),
        "tds_dr_amount": _money(sum(_to_float(row.get("tds_dr_amount")) for row in voucher_rows)),
        "tds_cr_amount": _money(sum(_to_float(row.get("tds_cr_amount")) for row in voucher_rows)),
        "tds_amount": _money(sum(_to_float(row.get("tds_amount")) for row in voucher_rows)),
        "dr_amount": _money(sum(_to_float(row.get("dr_amount")) for row in voucher_rows)),
        "cr_amount": _money(sum(_to_float(row.get("cr_amount")) for row in voucher_rows)),
        "net_payable": _money(sum(_to_float(row.get("net_payable")) for row in voucher_rows)),
        "exception_count": len(exceptions),
    }

    if normalized_report_type == "exceptions" or exception_only:
        rows = exceptions
    elif normalized_report_type == "party_summary":
        rows = _aggregate_tds(voucher_rows, ["party_name", "pan"])
    elif normalized_report_type == "ledger_summary":
        rows = _aggregate_tds(voucher_rows, ["tds_ledger_name"])
    elif normalized_report_type == "section_summary":
        rows = _aggregate_tds(voucher_rows, ["tds_section"])
    else:
        rows = voucher_rows

    items, total, page, page_size = _paginate_rows(rows, page, page_size)
    return {
        "meta": {
            "company_id": company_id,
            "report_type": normalized_report_type,
            "date_from": date_from,
            "date_to": date_to,
            "branch_id": branch_id,
            "entity_gstin_id": entity_gstin_id,
            "entity_book_id": entity_book_id,
            "tds_section": tds_section,
        },
        "total": total,
        "page": page,
        "page_size": page_size,
        "summary": summary,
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
    exclude_closing_valuation_categories: Optional[str] = None,
    allocation_modes: Optional[str] = None,
    use_calendar_weighted_closing: bool = False,
    with_godowns: bool = False,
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
        exclude_closing_valuation_categories=exclude_closing_valuation_categories,
        allocation_modes=allocation_modes,
        use_calendar_weighted_closing=use_calendar_weighted_closing,
        split_all_godowns=with_godowns,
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
    exclude_closing_valuation_categories: Optional[str] = None,
    allocation_modes: Optional[str] = None,
    use_calendar_weighted_closing: bool = False,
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
        exclude_closing_valuation_categories=exclude_closing_valuation_categories,
        allocation_modes=allocation_modes,
        use_calendar_weighted_closing=use_calendar_weighted_closing,
        adjusted=adjusted,
    )


@router.get("/stock-valuation-adjusted/unallocated-value-only")
def stock_valuation_adjusted_unallocated_value_only(
    company_id: int,
    item_name: str,
    date_from: str,
    date_to: str,
    godown: Optional[str] = None,
    allocation_modes: Optional[str] = None,
    adj_tally: bool = False,
    allocation_view: str = "unallocated",
    target_line_id: Optional[int] = None,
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
            allocation_modes=allocation_modes,
            adj_tally=adj_tally,
            allocation_view=allocation_view,
            target_line_id=target_line_id,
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
    allocation_modes: Optional[str] = None,
    adj_tally: bool = False,
    db: Session = Depends(get_db),
):
    return collect_stock_value_adjustment_candidates(
        db=db,
        company_id=company_id,
        date_from=date_from,
        date_to=date_to,
        godown=godown,
        item_search=item_search,
        allocation_modes=allocation_modes,
        adj_tally=adj_tally,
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


@router.post("/stock-valuation-adjusted/adj-tally-tag")
def stock_valuation_adjusted_adj_tally_tag(
    company_id: int,
    date_from: str,
    date_to: str,
    godown: Optional[str] = None,
    item_search: Optional[str] = None,
    user_name: Optional[str] = None,
    dry_run: bool = False,
    include_suggestions: bool = True,
    db: Session = Depends(get_db),
):
    return run_stock_value_adjustment_adj_tally_tag(
        db=db,
        company_id=company_id,
        date_from=date_from,
        date_to=date_to,
        godown=godown,
        item_search=item_search,
        user_name=(user_name.strip() if isinstance(user_name, str) and user_name.strip() else None),
        dry_run=dry_run,
        include_suggestions=include_suggestions,
    )


@router.post("/stock-valuation-adjusted/rebuild-tag-links")
def stock_valuation_adjusted_rebuild_tag_links(
    company_id: int,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    user_name: Optional[str] = None,
    allocation_modes: Optional[str] = None,
    adj_tally: bool = False,
    db: Session = Depends(get_db),
):
    return rebuild_stock_value_adjustment_tag_links(
        db=db,
        company_id=company_id,
        date_from=date_from,
        date_to=date_to,
        user_name=(user_name.strip() if isinstance(user_name, str) and user_name.strip() else None),
        allocation_modes=allocation_modes,
        adj_tally=adj_tally,
    )


@router.get("/stock-valuation-adjusted/tags")
def stock_valuation_adjusted_tags(
    company_id: int,
    active_only: bool = True,
    allocation_modes: Optional[str] = None,
    db: Session = Depends(get_db),
):
    return {
        "items": list_stock_value_adjustment_allocations(
            db=db,
            company_id=company_id,
            active_only=active_only,
            allocation_modes=allocation_modes,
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
    requested_mode = str(payload.get("allocation_mode") or payload.get("mode") or "").strip().lower()
    adj_tally = bool(payload.get("adj_tally")) or requested_mode == "adj_tally"
    allocation_mode = "adj_tally" if adj_tally else "manual"
    allow_future_target = bool(payload.get("allow_future_target"))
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
                mode=allocation_mode,
                adj_tally=adj_tally,
                allow_future_target=allow_future_target,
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
                mode=allocation_mode,
                adj_tally=adj_tally,
                allow_future_target=allow_future_target,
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
        requested_mode = str(payload.get("allocation_mode") or payload.get("mode") or "").strip().lower()
        return update_stock_value_adjustment_allocation(
            db=db,
            company_id=company_id,
            allocation_id=allocation_id,
            allocation_value=allocation_value,
            notes=(str(payload.get("notes") or "").strip() or None),
            user_name=(str(payload.get("user_name") or "").strip() or None),
            mode=("adj_tally" if requested_mode == "adj_tally" or bool(payload.get("adj_tally")) else None),
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/stock-valuation-adjusted/ignore-source")
def stock_valuation_adjusted_ignore_source(
    payload: dict[str, Any],
    db: Session = Depends(get_db),
):
    company_id = int(payload.get("company_id") or 0)
    source_line_id = int(payload.get("source_line_id") or 0)
    if company_id <= 0:
        raise HTTPException(status_code=400, detail="company_id is required")
    if source_line_id <= 0:
        raise HTTPException(status_code=400, detail="source_line_id is required")
    try:
        return ignore_stock_value_adjustment_source(
            db=db,
            company_id=company_id,
            source_line_id=source_line_id,
            date_from=(str(payload.get("date_from") or "").strip() or None),
            date_to=(str(payload.get("date_to") or "").strip() or None),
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


def _stock_valuation_detail_xlsx_response(
    *,
    export: dict[str, Any],
    company_name: str,
    filename_prefix: str,
) -> Response:
    import openpyxl
    from openpyxl.styles import Alignment, Font, PatternFill
    from openpyxl.utils import get_column_letter
    from openpyxl.cell import WriteOnlyCell

    rows = export.get("rows") if isinstance(export.get("rows"), list) else []
    item_summary_rows = (
        export.get("item_summary_rows")
        if isinstance(export.get("item_summary_rows"), list)
        else []
    )
    allocated_reference_rows = (
        export.get("allocated_reference_rows")
        if isinstance(export.get("allocated_reference_rows"), list)
        else []
    )
    meta = export.get("meta") if isinstance(export.get("meta"), dict) else {}
    totals = export.get("report_totals") if isinstance(export.get("report_totals"), dict) else {}
    selected_method_totals = (
        export.get("selected_method_totals")
        if isinstance(export.get("selected_method_totals"), dict)
        else {}
    )
    method = str(meta.get("method") or "valuation")
    method_label = str(meta.get("method_label") or method)
    adjusted = bool(meta.get("adjusted"))
    with_godowns = bool(meta.get("with_godowns"))
    weighted_method = method.startswith("weighted_rolling")
    weighted_annual_method = method == "weighted_rolling_annual"
    adjusted_fifo_method = method == "fifo" and adjusted
    method_outward = (
        selected_method_totals.get("outward")
        if isinstance(selected_method_totals.get("outward"), dict)
        else {}
    )
    method_closing = (
        selected_method_totals.get("closing")
        if isinstance(selected_method_totals.get("closing"), dict)
        else {}
    )

    common_detail_columns = [
        "Item",
        "Godown",
        "Movement Godown",
        "Unit",
        "Method",
        "Valuation Scope",
        "Vch Date",
        "Vch Type",
        "Vch Ref",
        "Particulars",
        "Direction",
    ]
    if weighted_annual_method:
        detail_columns = [
            "Reference",
            "Item",
            "Godown",
            "Method",
            "Valuation Scope",
            "Vch Date",
            "Vch Type",
            "Vch Ref",
            "Particulars",
            "Qty",
            "Rate",
            "Value",
        ]
    elif adjusted_fifo_method:
        detail_columns = [
            "Reference",
            "Item",
            "Godown",
            "Method",
            "Valuation Scope",
            "Vch Date",
            "Vch Type",
            "Vch Ref",
            "Particulars",
            "Qty (before adj)",
            "Rate (before adj)",
            "Value (before adj)",
            "Allocated Value",
            "Allocated Reference",
            "Qty (after adj)",
            "Rate (after adj)",
            "Value (after adj)",
            "Comp. Qty",
            "Comp. Rate",
            "Comp. Value",
        ]
    elif weighted_method:
        detail_columns = [
            *common_detail_columns,
            "Qty",
            "Rate",
            "Value",
            "Outwards Valuation Rate",
            "Outwards Valuation Value",
            "Closing Qty",
            "Closing Rate",
            "Closing Value",
            "Comp. Qty",
            "Comp. Rate",
            "Comp. Value",
            "Voucher ID",
            "Line ID",
            "Value Only",
            "Excluded From Closing Valuation",
            "Exclusion Note",
            "Valuation Residual",
        ]
    else:
        detail_columns = [
            *common_detail_columns,
            "Qty",
            "Rate",
            "Value",
            "Opening Qty",
            "Opening Rate",
            "Opening Value",
            "Inwards Before Adj Qty",
            "Inwards Before Adj Rate",
            "Inwards Before Adj Value",
            "Allocated Value",
            "Inwards After Adj Qty",
            "Inwards After Adj Rate",
            "Inwards After Adj Value",
            "Outwards Qty",
            "Outwards Rate",
            "Outwards Value",
            "Outwards Valuation Rate",
            "Outwards Valuation Value",
            "Closing Qty",
            "Closing Rate",
            "Closing Value",
            "Running Closing Qty",
            "Running Closing Rate",
            "Running Closing Value",
            "Comp. Qty",
            "Comp. Rate",
            "Comp. Value",
            "Voucher ID",
            "Line ID",
            "Value Only",
            "Excluded From Closing Valuation",
            "Exclusion Note",
            "Valuation Residual",
        ]
    if weighted_annual_method or adjusted_fifo_method:
        item_summary_columns = [
            "Reference",
            "Item",
            "Godown",
            "Method",
            "Valuation Scope",
            "Closing Qty",
            "Closing Rate",
            "Closing Value",
        ]
    elif weighted_method:
        item_summary_columns = [
            "Item",
            "Godown",
            "Unit",
            "Method",
            "Valuation Scope",
            "Opening Qty",
            "Opening Rate",
            "Opening Value",
            "Inwards Qty",
            "Inwards Rate",
            "Inwards Value",
            "Outwards Qty",
            "Outwards Rate",
            "Outwards Value",
            "Outwards Valuation Rate",
            "Outwards Valuation Value",
            "Closing Qty",
            "Closing Rate",
            "Closing Value",
            "Valuation Residual",
        ]
    else:
        item_summary_columns = [
            "Item",
            "Godown",
            "Unit",
            "Method",
            "Valuation Scope",
            "Opening Qty",
            "Opening Rate",
            "Opening Value",
            "Inwards Before Adj Qty",
            "Inwards Before Adj Rate",
            "Inwards Before Adj Value",
            "Allocated Value",
            "Inwards After Adj Qty",
            "Inwards After Adj Rate",
            "Inwards After Adj Value",
            "Outwards Qty",
            "Outwards Rate",
            "Outwards Value",
            "Outwards Valuation Rate",
            "Outwards Valuation Value",
            "Closing Qty",
            "Closing Rate",
            "Closing Value",
            "Valuation Residual",
        ]

    allocated_reference_columns = [
        "Allocated Ref",
        "Vch Date",
        "Vch Type",
        "Vch Ref",
        "Particulars",
        "Value",
        "Allocated value",
    ]

    wb = openpyxl.Workbook(write_only=True)
    summary_ws = wb.create_sheet("Summary")
    details_ws = wb.create_sheet("Details")
    allocated_ws = wb.create_sheet("Allocated reference") if adjusted_fifo_method else None

    header_fill = PatternFill(start_color="E2E8F0", end_color="E2E8F0", fill_type="solid")
    closing_fill = PatternFill(start_color="FEF3C7", end_color="FEF3C7", fill_type="solid")
    header_font = Font(bold=True, color="0F172A")
    closing_font = Font(bold=True, color="78350F")
    title_font = Font(bold=True, size=13)

    header_cells = []
    for header in detail_columns:
        cell = WriteOnlyCell(details_ws, value=header)
        cell.font = header_font
        cell.fill = header_fill
        cell.alignment = Alignment(horizontal="center", vertical="center")
        header_cells.append(cell)
    details_ws.append(header_cells)

    for row in rows:
        data = row if isinstance(row, dict) else {}
        if data.get("_row_style") == "closing_stock":
            cells = []
            for header in detail_columns:
                cell = WriteOnlyCell(details_ws, value=data.get(header))
                cell.font = closing_font
                cell.fill = closing_fill
                if header in {
                    "Qty",
                    "Rate",
                    "Value",
                    "Qty (after adj)",
                    "Rate (after adj)",
                    "Value (after adj)",
                }:
                    cell.alignment = Alignment(horizontal="right", vertical="center")
                cells.append(cell)
            details_ws.append(cells)
        else:
            details_ws.append([data.get(header) for header in detail_columns])

    details_ws.freeze_panes = "A2"
    if rows:
        details_ws.auto_filter.ref = f"A1:{get_column_letter(len(detail_columns))}{len(rows) + 1}"
    for col_idx, header in enumerate(detail_columns, start=1):
        width = min(max(len(header) + 2, 12), 42)
        if header in {"Reference", "Item", "Particulars", "Exclusion Note"}:
            width = 34
        elif header in {"Method", "Valuation Scope", "Vch Type"}:
            width = 22
        details_ws.column_dimensions[get_column_letter(col_idx)].width = width

    if allocated_ws is not None:
        allocated_header_cells = []
        for header in allocated_reference_columns:
            cell = WriteOnlyCell(allocated_ws, value=header)
            cell.font = header_font
            cell.fill = header_fill
            cell.alignment = Alignment(horizontal="center", vertical="center")
            allocated_header_cells.append(cell)
        allocated_ws.append(allocated_header_cells)
        for row in allocated_reference_rows:
            data = row if isinstance(row, dict) else {}
            allocated_ws.append([data.get(header) for header in allocated_reference_columns])
        allocated_ws.freeze_panes = "A2"
        if allocated_reference_rows:
            allocated_ws.auto_filter.ref = (
                f"A1:{get_column_letter(len(allocated_reference_columns))}{len(allocated_reference_rows) + 1}"
            )
        for col_idx, header in enumerate(allocated_reference_columns, start=1):
            width = min(max(len(header) + 2, 12), 34)
            if header == "Particulars":
                width = 34
            elif header in {"Allocated Ref", "Vch Type"}:
                width = 22
            allocated_ws.column_dimensions[get_column_letter(col_idx)].width = width

    item_header_cells = []
    for header in item_summary_columns:
        cell = WriteOnlyCell(summary_ws, value=header)
        cell.font = header_font
        cell.fill = header_fill
        cell.alignment = Alignment(horizontal="center", vertical="center")
        item_header_cells.append(cell)
    summary_ws.append(item_header_cells)
    for row in item_summary_rows:
        data = row if isinstance(row, dict) else {}
        summary_ws.append([data.get(header) for header in item_summary_columns])
    summary_ws.freeze_panes = "A2"
    if item_summary_rows:
        summary_ws.auto_filter.ref = (
            f"A1:{get_column_letter(len(item_summary_columns))}{len(item_summary_rows) + 1}"
        )
    for col_idx, header in enumerate(item_summary_columns, start=1):
        width = min(max(len(header) + 2, 12), 36)
        if header in {"Reference", "Item"}:
            width = 34
        elif header in {"Method", "Valuation Scope"}:
            width = 22
        summary_ws.column_dimensions[get_column_letter(col_idx)].width = width

    buffer = io.BytesIO()
    wb.save(buffer)
    scope_suffix = "with_godowns" if with_godowns else "without_godowns"
    adjusted_suffix = "adjusted" if adjusted else "base"
    filename = (
        f"{filename_prefix}_{adjusted_suffix}_{method}_{scope_suffix}_"
        f"{meta.get('date_from')}_to_{meta.get('date_to')}.xlsx"
    )
    return Response(
        content=buffer.getvalue(),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={
            "Content-Disposition": f"attachment; filename={filename}",
            "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
            "Pragma": "no-cache",
            "Expires": "0",
            "X-EDOX-Workbook-Layout": "item-summary-v2",
        },
    )


@router.get("/metalco-adj-stock-valuation")
def metalco_adj_stock_valuation(
    company_id: int,
    date_from: str,
    date_to: str,
    godown: Optional[str] = None,
    item_search: Optional[str] = None,
    include_zero_rows: bool = False,
    exclude_exact_match_stock_journal_pairs: bool = False,
    exclude_closing_valuation_categories: Optional[str] = None,
    with_godowns: bool = False,
    page: int = 1,
    page_size: int = 100,
    db: Session = Depends(get_db),
):
    return stock_valuation_adjusted(
        company_id=company_id,
        date_from=date_from,
        date_to=date_to,
        godown=godown,
        item_search=item_search,
        include_zero_rows=include_zero_rows,
        exclude_exact_match_stock_journal_pairs=exclude_exact_match_stock_journal_pairs,
        exclude_closing_valuation_categories=exclude_closing_valuation_categories,
        allocation_modes="adj_tally",
        use_calendar_weighted_closing=True,
        with_godowns=with_godowns,
        page=page,
        page_size=page_size,
        db=db,
    )


@router.get("/metalco-adj-stock-valuation/details-download")
def metalco_adj_stock_valuation_details_download(
    company_id: int,
    date_from: str,
    date_to: str,
    method: str = "fifo",
    adjusted: bool = False,
    with_godowns: bool = False,
    godown: Optional[str] = None,
    item_search: Optional[str] = None,
    include_zero_rows: bool = False,
    exclude_exact_match_stock_journal_pairs: bool = False,
    exclude_closing_valuation_categories: Optional[str] = None,
    db: Session = Depends(get_db),
):
    company = db.query(Company).filter(Company.id == company_id).first()
    company_name = f"Company {company_id}"
    if company:
        company_name = company.display_name or company.tally_company_name or company_name
    export = build_stock_valuation_adjusted_detail_export(
        db=db,
        company_id=company_id,
        date_from=date_from,
        date_to=date_to,
        method=method,
        adjusted=adjusted,
        godown=godown,
        item_search=item_search,
        include_zero_rows=include_zero_rows,
        exclude_exact_match_stock_journal_pairs=exclude_exact_match_stock_journal_pairs,
        split_all_godowns=with_godowns,
        exclude_closing_valuation_categories=exclude_closing_valuation_categories,
        allocation_modes="adj_tally",
        use_calendar_weighted_closing=True,
    )
    return _stock_valuation_detail_xlsx_response(
        export=export,
        company_name=company_name,
        filename_prefix="metalco_adj_stock_valuation_details",
    )


@router.get("/metalco-adj-stock-valuation/explain")
def metalco_adj_stock_valuation_explanation(
    company_id: int,
    item_name: str,
    date_from: str,
    date_to: str,
    method: str,
    section: str = "closing",
    metric: str = "value",
    godown: Optional[str] = None,
    exclude_exact_match_stock_journal_pairs: bool = False,
    exclude_closing_valuation_categories: Optional[str] = None,
    adjusted: bool = False,
    db: Session = Depends(get_db),
):
    return stock_valuation_adjusted_explanation(
        company_id=company_id,
        item_name=item_name,
        date_from=date_from,
        date_to=date_to,
        method=method,
        section=section,
        metric=metric,
        godown=godown,
        exclude_exact_match_stock_journal_pairs=exclude_exact_match_stock_journal_pairs,
        exclude_closing_valuation_categories=exclude_closing_valuation_categories,
        allocation_modes="adj_tally",
        use_calendar_weighted_closing=True,
        adjusted=adjusted,
        db=db,
    )


@router.get("/metalco-adj-stock-valuation/unallocated-value-only")
def metalco_adj_stock_valuation_unallocated_value_only(
    company_id: int,
    item_name: str,
    date_from: str,
    date_to: str,
    godown: Optional[str] = None,
    allocation_view: str = "unallocated",
    target_line_id: Optional[int] = None,
    db: Session = Depends(get_db),
):
    return stock_valuation_adjusted_unallocated_value_only(
        company_id=company_id,
        item_name=item_name,
        date_from=date_from,
        date_to=date_to,
        godown=godown,
        allocation_modes="adj_tally",
        adj_tally=True,
        allocation_view=allocation_view,
        target_line_id=target_line_id,
        db=db,
    )


@router.get("/metalco-adj-stock-valuation/candidates")
def metalco_adj_stock_valuation_candidates(
    company_id: int,
    date_from: str,
    date_to: str,
    godown: Optional[str] = None,
    item_search: Optional[str] = None,
    allocation_modes: Optional[str] = None,
    adj_tally: bool = False,
    db: Session = Depends(get_db),
):
    return stock_valuation_adjusted_candidates(
        company_id=company_id,
        date_from=date_from,
        date_to=date_to,
        godown=godown,
        item_search=item_search,
        allocation_modes="adj_tally",
        adj_tally=True,
        db=db,
    )


@router.post("/metalco-adj-stock-valuation/auto-tag")
def metalco_adj_stock_valuation_auto_tag(
    company_id: int,
    date_from: str,
    date_to: str,
    godown: Optional[str] = None,
    item_search: Optional[str] = None,
    db: Session = Depends(get_db),
):
    return stock_valuation_adjusted_auto_tag(
        company_id=company_id,
        date_from=date_from,
        date_to=date_to,
        godown=godown,
        item_search=item_search,
        db=db,
    )


@router.post("/metalco-adj-stock-valuation/adj-tally-tag")
def metalco_adj_stock_valuation_adj_tally_tag(
    company_id: int,
    date_from: str,
    date_to: str,
    godown: Optional[str] = None,
    item_search: Optional[str] = None,
    user_name: Optional[str] = None,
    dry_run: bool = False,
    include_suggestions: bool = True,
    db: Session = Depends(get_db),
):
    return stock_valuation_adjusted_adj_tally_tag(
        company_id=company_id,
        date_from=date_from,
        date_to=date_to,
        godown=godown,
        item_search=item_search,
        user_name=user_name,
        dry_run=dry_run,
        include_suggestions=include_suggestions,
        db=db,
    )


@router.post("/metalco-adj-stock-valuation/rebuild-tag-links")
def metalco_adj_stock_valuation_rebuild_tag_links(
    company_id: int,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    user_name: Optional[str] = None,
    db: Session = Depends(get_db),
):
    return stock_valuation_adjusted_rebuild_tag_links(
        company_id=company_id,
        date_from=date_from,
        date_to=date_to,
        user_name=user_name,
        allocation_modes="adj_tally",
        adj_tally=True,
        db=db,
    )


@router.get("/metalco-adj-stock-valuation/tags")
def metalco_adj_stock_valuation_tags(
    company_id: int,
    active_only: bool = True,
    db: Session = Depends(get_db),
):
    return stock_valuation_adjusted_tags(
        company_id=company_id,
        active_only=active_only,
        allocation_modes="adj_tally",
        db=db,
    )


@router.post("/metalco-adj-stock-valuation/tags")
def metalco_adj_stock_valuation_create_tag(
    payload: dict[str, Any],
    db: Session = Depends(get_db),
):
    payload = dict(payload)
    payload["allocation_mode"] = "adj_tally"
    payload["adj_tally"] = True
    return stock_valuation_adjusted_create_tag(payload=payload, db=db)


@router.put("/metalco-adj-stock-valuation/tags/{allocation_id}")
def metalco_adj_stock_valuation_update_tag(
    allocation_id: int,
    payload: dict[str, Any],
    db: Session = Depends(get_db),
):
    payload = dict(payload)
    payload["allocation_mode"] = "adj_tally"
    payload["adj_tally"] = True
    return stock_valuation_adjusted_update_tag(
        allocation_id=allocation_id,
        payload=payload,
        db=db,
    )


@router.post("/metalco-adj-stock-valuation/ignore-source")
def metalco_adj_stock_valuation_ignore_source(
    payload: dict[str, Any],
    db: Session = Depends(get_db),
):
    payload = dict(payload)
    payload["allocation_mode"] = "adj_tally"
    payload["adj_tally"] = True
    return stock_valuation_adjusted_ignore_source(payload=payload, db=db)


@router.delete("/metalco-adj-stock-valuation/tags/{allocation_id}")
def metalco_adj_stock_valuation_delete_tag(
    allocation_id: int,
    company_id: int,
    user_name: Optional[str] = None,
    db: Session = Depends(get_db),
):
    return stock_valuation_adjusted_delete_tag(
        allocation_id=allocation_id,
        company_id=company_id,
        user_name=user_name,
        db=db,
    )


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


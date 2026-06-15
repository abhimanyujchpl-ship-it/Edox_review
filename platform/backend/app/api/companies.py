from datetime import date, datetime, timedelta, timezone
from typing import Dict, List, Optional
import re

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import func as sqlfunc
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.gstn_credentials import encrypt_gstn_password
from app.core.license_access import resolve_requested_workspace_id, resolve_user_workspace
from app.core.security import LocalAuthUser, get_current_user
from app.connectors.security import ConnectorEncryptionConfigError, encrypt_value
from app.models.company import Company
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
from app.models.sync import SyncAgentJob, SyncRun
from app.models.system_setting import SystemSetting
from app.models.tenancy import (
    BranchBookMapping,
    BranchGstinMapping,
    EntityBook,
    EntityBranch,
    EntityGstin,
    TenantGroup,
    WorkspaceLicense,
)
from app.models.voucher import VoucherHeader, VoucherLedgerLine, VoucherTaxLine
from app.schemas.company import (
    BranchCreate,
    BranchBookAssignIn,
    BranchMappingsAssignIn,
    BranchBookViewOut,
    BranchOut,
    BranchGstinAssignIn,
    BranchGstinViewOut,
    BranchUpdate,
    BookCreate,
    BookOut,
    BookUpdate,
    CompanyCreate,
    CompanyOut,
    CompanyUpdate,
    EntityWithBranchesOut,
    GstinCreate,
    GstinOut,
    GstinUpdate,
    GroupCreate,
    GroupHierarchyOut,
    GroupOut,
    GroupUpdate,
    LedgerTaxMappingItem,
    LedgerTaxMappingOut,
    LedgerTaxMappingUpdate,
    LicenseOut,
    TenancyHierarchyOut,
    VoucherTypeMappingOut,
    VoucherTypeMappingItem,
    VoucherTypeMappingUpdate,
    ZohoBookTokenGenerateIn,
)
from app.modules.connectors.services.zoho_books_connector import (
    ZohoBooksApiError,
    ZohoBooksConfigError,
    ZohoBooksConnector,
)

router = APIRouter(prefix="/api/companies", tags=["Companies"])

VOUCHER_CATEGORIES = [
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
]

LEDGER_TAX_TAGS = [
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
]
TDS_SECTION_RE = re.compile(r"\b(194[A-Z]?|195|196[A-Z]?|197|206[A-Z]{1,2})\b", re.IGNORECASE)

DEFAULT_GROUP_NAME = "Default Group"
DEFAULT_GROUP_CODE = "DEF"
PAN_RE = re.compile(r"^[A-Z]{5}[0-9]{4}[A-Z]$")
GSTIN_RE = re.compile(r"^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][A-Z0-9]Z[A-Z0-9]$")
GST_PORTAL_AUTOMATION_STORE_KEY = "gst_portal:automation_runs:v2"
GST_PORTAL_DB_SETTINGS_WORKSPACE_ID = 0

DEPENDENCY_LABELS = {
    "entities": ("entity", "entities"),
    "branches": ("branch", "branches"),
    "gstins": ("GSTIN", "GSTINs"),
    "books": ("book", "books"),
    "branch_gstin_mappings": ("GSTIN branch mapping", "GSTIN branch mappings"),
    "branch_book_mappings": ("book branch mapping", "book branch mappings"),
    "vouchers": ("voucher", "vouchers"),
    "sync_runs": ("sync run", "sync runs"),
    "sync_jobs": ("sync job", "sync jobs"),
    "ledger_masters": ("ledger master", "ledger masters"),
    "stock_item_masters": ("stock item master", "stock item masters"),
    "group_masters": ("Tally group master", "Tally group masters"),
    "voucher_type_masters": ("voucher type master", "voucher type masters"),
    "godown_masters": ("godown master", "godown masters"),
    "cost_centre_masters": ("cost centre master", "cost centre masters"),
    "cost_category_masters": ("cost category master", "cost category masters"),
    "unit_masters": ("unit master", "unit masters"),
    "gst_portal_runs": ("GST portal fetch", "GST portal fetches"),
}


def _row_count(query) -> int:
    return int(query.count() or 0)


def _positive_counts(counts: Dict[str, int]) -> Dict[str, int]:
    return {key: int(value or 0) for key, value in counts.items() if int(value or 0) > 0}


def _format_dependency_reason(counts: Dict[str, int]) -> str | None:
    positives = _positive_counts(counts)
    if not positives:
        return None
    parts: List[str] = []
    for key, count in positives.items():
        singular, plural = DEPENDENCY_LABELS.get(key, (key.replace("_", " "), key.replace("_", " ")))
        label = singular if count == 1 else plural
        parts.append(f"{count} {label}")
    return f"Cannot delete while {', '.join(parts)} exist."


def _delete_metadata(counts: Dict[str, int], forced_reason: str | None = None) -> Dict[str, object]:
    normalized = {key: int(value or 0) for key, value in counts.items()}
    reason = forced_reason or _format_dependency_reason(normalized)
    return {
        "can_delete": reason is None,
        "delete_blocked_reason": reason,
        "dependent_counts": normalized,
    }


def _with_delete_metadata(model, metadata: Dict[str, object]):
    return model.model_copy(update=metadata)


def _parse_positive_int(value) -> int | None:
    try:
        parsed = int(str(value or "").strip())
    except (TypeError, ValueError):
        return None
    return parsed if parsed > 0 else None


def _normalize_gstin_text(value) -> str:
    text = re.sub(r"[^0-9A-Za-z]+", "", str(value or "").strip()).upper()
    match = re.search(r"[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]", text)
    return match.group(0) if match else ""


def _automation_run_has_data(run: dict) -> bool:
    if run.get("download_records"):
        return True
    if run.get("downloaded_files"):
        return True
    tracker = run.get("tracker") if isinstance(run.get("tracker"), dict) else {}
    if _parse_positive_int(tracker.get("downloaded_files_count")):
        return True
    status = str(run.get("status") or "").strip().lower()
    return status in {"completed", "success"}


def _gst_portal_fetch_counts_by_gstin(
    db: Session,
    company_id: int,
    gstin_by_id: Dict[int, str],
) -> Dict[int, int]:
    if not gstin_by_id:
        return {}
    row = (
        db.query(SystemSetting.value_json)
        .filter(SystemSetting.workspace_id == GST_PORTAL_DB_SETTINGS_WORKSPACE_ID)
        .filter(SystemSetting.key == GST_PORTAL_AUTOMATION_STORE_KEY)
        .first()
    )
    payload = row[0] if row else None
    runs = payload.get("runs") if isinstance(payload, dict) else None
    if not isinstance(runs, dict):
        return {}

    id_by_gstin = {_normalize_gstin_text(gstin): row_id for row_id, gstin in gstin_by_id.items() if gstin}
    counts: Dict[int, int] = {}
    for run in runs.values():
        if not isinstance(run, dict):
            continue
        run_company_id = _parse_positive_int(run.get("company_id"))
        if run_company_id != int(company_id):
            continue
        if not _automation_run_has_data(run):
            continue

        run_gstin_id = _parse_positive_int(run.get("entity_gstin_id"))
        if run_gstin_id in gstin_by_id:
            counts[run_gstin_id] = counts.get(run_gstin_id, 0) + 1
            continue

        candidates = [
            run.get("entity_gstin"),
            run.get("selected_gstin"),
            run.get("gstin"),
            run.get("company_gstin"),
        ]
        candidates.extend(run.get("downloaded_files") or [])
        for record in run.get("download_records") or []:
            if not isinstance(record, dict):
                continue
            candidates.extend(
                [
                    record.get("gstin"),
                    record.get("selected_gstin"),
                    record.get("file_path"),
                    record.get("local_file_path"),
                    record.get("cloud_file_path"),
                    record.get("file_name"),
                ]
            )
        for candidate in candidates:
            run_gstin = _normalize_gstin_text(candidate)
            matched_id = id_by_gstin.get(run_gstin)
            if matched_id:
                counts[matched_id] = counts.get(matched_id, 0) + 1
                break
    return counts


def _count_by_field(db: Session, field, values: List[int]) -> Dict[int, int]:
    if not values:
        return {}
    rows = db.query(field, sqlfunc.count()).filter(field.in_(values)).group_by(field).all()
    return {int(value): int(count or 0) for value, count in rows if value is not None}


def _group_delete_metadata(db: Session, group_id: int) -> Dict[str, object]:
    counts = {
        "entities": _row_count(db.query(Company.id).filter(Company.group_id == group_id)),
    }
    return _delete_metadata(counts)


def _group_delete_metadata_map(db: Session, group_ids: List[int]) -> Dict[int, Dict[str, object]]:
    entity_counts = _count_by_field(db, Company.group_id, group_ids)
    return {
        group_id: _delete_metadata({"entities": entity_counts.get(group_id, 0)})
        for group_id in group_ids
    }


def _company_dependency_counts(db: Session, company_id: int) -> Dict[str, int]:
    return {
        "branches": _row_count(db.query(EntityBranch.id).filter(EntityBranch.entity_id == company_id)),
        "gstins": _row_count(db.query(EntityGstin.id).filter(EntityGstin.entity_id == company_id)),
        "books": _row_count(db.query(EntityBook.id).filter(EntityBook.entity_id == company_id)),
        "vouchers": _row_count(db.query(VoucherHeader.id).filter(VoucherHeader.company_id == company_id)),
        "sync_runs": _row_count(db.query(SyncRun.id).filter(SyncRun.company_id == company_id)),
        "sync_jobs": _row_count(db.query(SyncAgentJob.id).filter(SyncAgentJob.company_id == company_id)),
        "ledger_masters": _row_count(db.query(LedgerMaster.id).filter(LedgerMaster.company_id == company_id)),
        "stock_item_masters": _row_count(db.query(StockItemMaster.id).filter(StockItemMaster.company_id == company_id)),
        "group_masters": _row_count(db.query(GroupMaster.id).filter(GroupMaster.company_id == company_id)),
        "voucher_type_masters": _row_count(db.query(VoucherTypeMaster.id).filter(VoucherTypeMaster.company_id == company_id)),
        "godown_masters": _row_count(db.query(GodownMaster.id).filter(GodownMaster.company_id == company_id)),
        "cost_centre_masters": _row_count(db.query(CostCentreMaster.id).filter(CostCentreMaster.company_id == company_id)),
        "cost_category_masters": _row_count(db.query(CostCategoryMaster.id).filter(CostCategoryMaster.company_id == company_id)),
        "unit_masters": _row_count(db.query(UnitMaster.id).filter(UnitMaster.company_id == company_id)),
    }


def _company_dependency_counts_map(db: Session, company_ids: List[int]) -> Dict[int, Dict[str, int]]:
    result: Dict[int, Dict[str, int]] = {company_id: {} for company_id in company_ids}
    specs = [
        ("branches", EntityBranch.entity_id),
        ("gstins", EntityGstin.entity_id),
        ("books", EntityBook.entity_id),
        ("vouchers", VoucherHeader.company_id),
        ("sync_runs", SyncRun.company_id),
        ("sync_jobs", SyncAgentJob.company_id),
        ("ledger_masters", LedgerMaster.company_id),
        ("stock_item_masters", StockItemMaster.company_id),
        ("group_masters", GroupMaster.company_id),
        ("voucher_type_masters", VoucherTypeMaster.company_id),
        ("godown_masters", GodownMaster.company_id),
        ("cost_centre_masters", CostCentreMaster.company_id),
        ("cost_category_masters", CostCategoryMaster.company_id),
        ("unit_masters", UnitMaster.company_id),
    ]
    for key, field in specs:
        for company_id, count in _count_by_field(db, field, company_ids).items():
            result.setdefault(company_id, {})[key] = count
    return result


def _company_delete_metadata(db: Session, company_id: int) -> Dict[str, object]:
    return _delete_metadata(_company_dependency_counts(db, company_id))


def _branch_delete_metadata(
    db: Session,
    company_id: int,
    branch_id: int,
    total_branch_count: int | None = None,
) -> Dict[str, object]:
    if total_branch_count is None:
        total_branch_count = _row_count(db.query(EntityBranch.id).filter(EntityBranch.entity_id == company_id))
    counts = {
        "branch_gstin_mappings": _row_count(
            db.query(BranchGstinMapping.id)
            .filter(BranchGstinMapping.entity_id == company_id)
            .filter(BranchGstinMapping.branch_id == branch_id)
        ),
        "branch_book_mappings": _row_count(
            db.query(BranchBookMapping.id)
            .filter(BranchBookMapping.entity_id == company_id)
            .filter(BranchBookMapping.branch_id == branch_id)
        ),
        "vouchers": _row_count(
            db.query(VoucherHeader.id)
            .filter(VoucherHeader.company_id == company_id)
            .filter(VoucherHeader.branch_id == branch_id)
        ),
    }
    forced_reason = "At least one branch must remain for an entity." if total_branch_count <= 1 else None
    return _delete_metadata(counts, forced_reason)


def _gstin_delete_metadata(
    db: Session,
    company_id: int,
    gstin_id: int,
    portal_fetch_count: int = 0,
) -> Dict[str, object]:
    counts = {
        "branch_gstin_mappings": _row_count(
            db.query(BranchGstinMapping.id)
            .filter(BranchGstinMapping.entity_id == company_id)
            .filter(BranchGstinMapping.gstin_id == gstin_id)
        ),
        "vouchers": _row_count(
            db.query(VoucherHeader.id)
            .filter(VoucherHeader.company_id == company_id)
            .filter(VoucherHeader.entity_gstin_id == gstin_id)
        ),
        "gst_portal_runs": portal_fetch_count,
    }
    return _delete_metadata(counts)


def _book_delete_metadata(
    db: Session,
    company_id: int,
    book_id: int,
    total_book_count: int | None = None,
) -> Dict[str, object]:
    if total_book_count is None:
        total_book_count = _row_count(db.query(EntityBook.id).filter(EntityBook.entity_id == company_id))
    counts = {
        "branch_book_mappings": _row_count(
            db.query(BranchBookMapping.id)
            .filter(BranchBookMapping.entity_id == company_id)
            .filter(BranchBookMapping.book_id == book_id)
        ),
        "gstins": _row_count(
            db.query(EntityGstin.id)
            .filter(EntityGstin.entity_id == company_id)
            .filter(EntityGstin.book_id == book_id)
        ),
        "vouchers": _row_count(
            db.query(VoucherHeader.id)
            .filter(VoucherHeader.company_id == company_id)
            .filter(VoucherHeader.entity_book_id == book_id)
        ),
        "sync_runs": _row_count(
            db.query(SyncRun.id)
            .filter(SyncRun.company_id == company_id)
            .filter(SyncRun.entity_book_id == book_id)
        ),
        "sync_jobs": _row_count(
            db.query(SyncAgentJob.id)
            .filter(SyncAgentJob.company_id == company_id)
            .filter(SyncAgentJob.entity_book_id == book_id)
        ),
    }
    forced_reason = "At least one book must remain for an entity." if total_book_count <= 1 else None
    return _delete_metadata(counts, forced_reason)


def _normalize_voucher_category(value: str | None) -> str | None:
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
    return txt if txt in VOUCHER_CATEGORIES else None


def _suggest_voucher_category(voucher_type: str | None, parent: str | None) -> str | None:
    txt = f"{voucher_type or ''} {parent or ''}".strip().lower()
    if not txt:
        return None

    priority_checks = [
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
    for needle, category in priority_checks:
        if needle in txt:
            return category
    return None


def _load_company_mapping(company: Company) -> Dict[str, str]:
    raw = company.voucher_type_category_map or {}
    if not isinstance(raw, dict):
        return {}
    cleaned: Dict[str, str] = {}
    for key, value in raw.items():
        if not isinstance(key, str):
            continue
        category = _normalize_voucher_category(value if isinstance(value, str) else None)
        if not category:
            continue
        clean_key = key.strip()
        if not clean_key:
            continue
        cleaned[clean_key] = category
    return cleaned


def _normalize_ledger_key(name: str | None) -> str:
    return re.sub(r"\s+", " ", (name or "").strip().lower())


def _normalize_group_key(value: str | None) -> str:
    return " ".join((value or "").strip().lower().split())


def _is_root_primary_group(value: str | None) -> bool:
    return _normalize_group_key(value) in {"primary", "primary group"}


def _resolve_primary_group(
    parent_name: str | None,
    parent_by_key: Dict[str, str],
    display_by_key: Dict[str, str],
    explicit_primary_by_key: Dict[str, str],
) -> str | None:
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


def _normalize_ledger_tax_tag(value: str | None) -> str | None:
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
    return txt if txt in LEDGER_TAX_TAGS else None


def _load_company_ledger_tax_tag_map(company: Company) -> Dict[str, str]:
    raw = company.ledger_tax_tag_map or {}
    if not isinstance(raw, dict):
        return {}
    cleaned: Dict[str, str] = {}
    for key, value in raw.items():
        if not isinstance(key, str):
            continue
        ledger_name = key.strip()
        if not ledger_name:
            continue
        tag = _normalize_ledger_tax_tag(value if isinstance(value, str) else None)
        if not tag:
            continue
        cleaned[ledger_name] = tag
    return cleaned


def _looks_like_tds_tax_ledger(
    ledger_name: str | None,
    tax_type: str | None = None,
    primary_group: str | None = None,
    parent: str | None = None,
) -> bool:
    text = re.sub(
        r"[^A-Z0-9]+",
        " ",
        f"{ledger_name or ''} {tax_type or ''}".upper(),
    ).strip()
    padded = f" {text} "
    if " TDS " in padded or padded.startswith("TDS ") or " TAX DEDUCTED " in padded or " DEDUCTED AT SOURCE " in padded:
        return True
    if TDS_SECTION_RE.search(text):
        group_key = _normalize_group_key(primary_group or parent)
        return group_key in {"duties & taxes", "duties taxes"} or any(
            token in padded for token in (" PAYABLE ", " RECEIVABLE ", " DEDUCT ", " DEDUCTION ")
        )
    return False


def _suggest_ledger_tax_tag(
    ledger_name: str | None,
    tax_type: str | None,
    primary_group: str | None = None,
    parent: str | None = None,
) -> str | None:
    txt = re.sub(
        r"[^A-Z0-9]+",
        " ",
        f"{ledger_name or ''} {tax_type or ''} {primary_group or ''} {parent or ''}".upper(),
    ).strip()
    padded = f" {txt} "
    group_key = _normalize_group_key(primary_group or parent)

    if _looks_like_tds_tax_ledger(ledger_name, tax_type, primary_group, parent):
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
    if (
        " IMPORT " in padded
        or " CUSTOMS " in padded
        or " BILL OF ENTRY " in padded
        or " BOE " in padded
        or " OVERSEAS " in padded
    ):
        return "import"
    if " GST " in padded or " CGST " in padded or " SGST " in padded or " IGST " in padded or " CESS " in padded:
        if any(token in padded for token in (" CASH LEDGER ", " ELECTRONIC CASH ", " CHALLAN ")):
            return "cash_ledger"
        if any(token in padded for token in (" CREDIT LEDGER ", " ELECTRONIC CREDIT ", " ITC ")):
            return "credit_ledger"
        if any(token in padded for token in (" OUTPUT ", " PAYABLE ", " SALES ")):
            return "outward_gst"
        if any(token in padded for token in (" INPUT ", " RECEIVABLE ", " PURCHASE ")):
            return "inward_gst"
        return "duties_taxes"
    if group_key in {"duties & taxes", "duties taxes"}:
        return "duties_taxes"
    return "normal"


def _clean_optional_text(value: Optional[str], uppercase: bool = False) -> Optional[str]:
    if value is None:
        return None
    txt = value.strip()
    if not txt:
        return None
    return txt.upper() if uppercase else txt


def _normalize_book_source_type(value: Optional[str]) -> str:
    source = str(value or "tally").strip().lower().replace("-", "_")
    if source in {"zoho", "zoho_books", "zohobooks"}:
        return "zoho_books"
    if source == "tally":
        return "tally"
    raise HTTPException(status_code=400, detail="Book source type must be Tally or Zoho Books")


def _clear_book_zoho_token(row: EntityBook) -> None:
    row.zoho_client_secret_encrypted = None
    row.zoho_refresh_token_encrypted = None
    row.zoho_api_domain = None
    row.zoho_organization_id = None
    row.zoho_organization_name = None
    row.zoho_token_status = None
    row.zoho_last_token_verified_at = None


def _clean_pan(value: Optional[str]) -> Optional[str]:
    pan = _clean_optional_text(value, uppercase=True)
    if not pan:
        return None
    if not PAN_RE.match(pan):
        raise HTTPException(status_code=400, detail="PAN must be in valid format (e.g. AABCA1234F)")
    return pan


def _clean_gstin(value: Optional[str]) -> Optional[str]:
    gstin = _clean_optional_text(value, uppercase=True)
    if not gstin:
        return None
    if not GSTIN_RE.match(gstin):
        raise HTTPException(status_code=400, detail="GSTIN must be in valid 15-character format")
    return gstin


def _gstin_pan(gstin: str) -> str:
    return gstin[2:12]


def _workspace_gstin_exists(
    db: Session,
    *,
    workspace_id: int,
    gstin: str,
    exclude_company_id: Optional[int] = None,
    exclude_gstin_id: Optional[int] = None,
    exclude_entity_id_for_gstins: Optional[int] = None,
) -> bool:
    normalized = gstin.lower()

    gstin_query = (
        db.query(EntityGstin.id)
        .join(Company, Company.id == EntityGstin.entity_id)
        .filter(Company.workspace_id == workspace_id)
        .filter(sqlfunc.lower(EntityGstin.gstin) == normalized)
    )
    if exclude_gstin_id is not None:
        gstin_query = gstin_query.filter(EntityGstin.id != exclude_gstin_id)
    if exclude_entity_id_for_gstins is not None:
        gstin_query = gstin_query.filter(EntityGstin.entity_id != exclude_entity_id_for_gstins)
    if gstin_query.first():
        return True

    company_query = (
        db.query(Company.id)
        .filter(Company.workspace_id == workspace_id)
        .filter(Company.gstin.isnot(None))
        .filter(sqlfunc.lower(Company.gstin) == normalized)
    )
    if exclude_company_id is not None:
        company_query = company_query.filter(Company.id != exclude_company_id)
    return company_query.first() is not None


def _parse_effective_date(value: Optional[str]) -> date:
    raw = _clean_optional_text(value)
    if not raw:
        return date.today()
    try:
        return date.fromisoformat(raw)
    except ValueError:
        raise HTTPException(status_code=400, detail="effective_from must be YYYY-MM-DD")


def _resolve_user_workspace(
    db: Session,
    request: Request,
    current_user: LocalAuthUser,
    workspace_id: Optional[int] = None,
) -> WorkspaceLicense:
    try:
        return resolve_user_workspace(
            db=db,
            user_id=current_user.id,
            request=request,
            explicit_workspace_id=workspace_id,
        )
    except HTTPException as exc:
        if exc.status_code != 403:
            raise

        # Newer license access is resolved on LocalAuthUser from the license
        # assignment tables. Older company APIs still look only at
        # workspace_user_access, so use the already-authenticated workspace as
        # a fallback for global entity context reads and writes.
        user_workspace_id = getattr(current_user, "workspace_id", None)
        requested_workspace_id = resolve_requested_workspace_id(request, workspace_id)
        fallback_workspace_id = requested_workspace_id or user_workspace_id

        if not fallback_workspace_id:
            raise

        if user_workspace_id and requested_workspace_id and int(requested_workspace_id) != int(user_workspace_id):
            raise

        workspace = db.query(WorkspaceLicense).filter(WorkspaceLicense.id == int(fallback_workspace_id)).first()
        if not workspace:
            raise
        return workspace


def _assert_company_in_workspace(company: Company, workspace_id: int) -> None:
    if company.workspace_id != workspace_id:
        raise HTTPException(status_code=404, detail="Entity not found in selected license")


def _get_default_group(db: Session, workspace_id: int) -> TenantGroup:
    group = (
        db.query(TenantGroup)
        .filter(TenantGroup.workspace_id == workspace_id)
        .order_by(TenantGroup.id)
        .first()
    )
    if group:
        return group
    group = TenantGroup(
        workspace_id=workspace_id,
        name=DEFAULT_GROUP_NAME,
        series_code=DEFAULT_GROUP_CODE,
        is_active=True,
    )
    db.add(group)
    db.flush()
    return group


def _resolve_group(db: Session, workspace_id: int, group_id: Optional[int]) -> TenantGroup:
    if group_id:
        group = db.query(TenantGroup).filter(TenantGroup.id == group_id).first()
        if not group:
            raise HTTPException(status_code=404, detail="Group not found")
        if group.workspace_id != workspace_id:
            raise HTTPException(status_code=400, detail="Group does not belong to selected license")
        return group
    return _get_default_group(db, workspace_id)


def _ensure_branch_consistency(db: Session, entity: Company) -> List[EntityBranch]:
    branches = (
        db.query(EntityBranch)
        .filter(EntityBranch.entity_id == entity.id)
        .order_by(EntityBranch.id)
        .all()
    )
    if not branches:
        seed_name = _clean_optional_text(entity.branch_name) or "Main Branch"
        branch = EntityBranch(
            entity_id=entity.id,
            branch_name=seed_name,
            branch_code=None,
            is_primary=True,
            is_active=True,
        )
        db.add(branch)
        db.flush()
        branches = [branch]

    primary = next((branch for branch in branches if branch.is_primary), None)
    if primary is None:
        primary = branches[0]
        primary.is_primary = True
    for branch in branches:
        if branch.id != primary.id and branch.is_primary:
            branch.is_primary = False

    entity.branch_name = primary.branch_name
    if len(branches) > 1:
        entity.has_multiple_branches = True
    elif entity.has_multiple_branches is None:
        entity.has_multiple_branches = False
    return branches


def _ensure_books_consistency(db: Session, entity: Company) -> List[EntityBook]:
    books = (
        db.query(EntityBook)
        .filter(EntityBook.entity_id == entity.id)
        .order_by(EntityBook.id.asc())
        .all()
    )
    if not books:
        seed = EntityBook(
            entity_id=entity.id,
            book_name=(entity.tally_company_name or entity.display_name or "Main Books").strip(),
            tally_company_name=(entity.tally_company_name or entity.display_name or "Main Books").strip(),
            tally_host=entity.tally_host or "localhost",
            tally_port=entity.tally_port or 9000,
            is_primary=True,
            is_active=True,
        )
        db.add(seed)
        db.flush()
        books = [seed]

    primary = next((book for book in books if book.is_primary), None)
    if primary is None:
        primary = books[0]
        primary.is_primary = True
    for book in books:
        if book.id != primary.id and book.is_primary:
            book.is_primary = False
    return books


def _active_entity_books(db: Session, entity_id: int) -> List[EntityBook]:
    return (
        db.query(EntityBook)
        .filter(EntityBook.entity_id == entity_id)
        .filter(EntityBook.is_active == True)  # noqa: E712
        .order_by(EntityBook.is_primary.desc(), EntityBook.id.asc())
        .all()
    )


def _resolve_gstin_book_id(
    db: Session,
    entity_id: int,
    book_id: Optional[int],
    *,
    auto_single: bool,
    require_when_multiple: bool = False,
) -> Optional[int]:
    if book_id:
        book = (
            db.query(EntityBook)
            .filter(EntityBook.id == int(book_id), EntityBook.entity_id == entity_id)
            .first()
        )
        if not book:
            raise HTTPException(status_code=404, detail="Book not found for this entity")
        if not book.is_active:
            raise HTTPException(status_code=400, detail="Cannot link inactive Book to GSTIN")
        return int(book.id)
    if not auto_single:
        return None
    active_books = _active_entity_books(db, entity_id)
    if len(active_books) == 1:
        return int(active_books[0].id)
    if require_when_multiple and len(active_books) > 1:
        raise HTTPException(status_code=400, detail="Select a Book for this GSTIN because this entity has multiple active Books")
    return None


def _active_branch_gstin_map_by_branch(db: Session, entity_id: int) -> Dict[int, BranchGstinMapping]:
    rows = (
        db.query(BranchGstinMapping)
        .filter(BranchGstinMapping.entity_id == entity_id)
        .filter(BranchGstinMapping.is_active == True)  # noqa: E712
        .filter(BranchGstinMapping.effective_to.is_(None))
        .order_by(BranchGstinMapping.id.desc())
        .all()
    )
    out: Dict[int, BranchGstinMapping] = {}
    for row in rows:
        out.setdefault(row.branch_id, row)
    return out


def _active_branch_book_map_by_branch(db: Session, entity_id: int) -> Dict[int, BranchBookMapping]:
    rows = (
        db.query(BranchBookMapping)
        .filter(BranchBookMapping.entity_id == entity_id)
        .filter(BranchBookMapping.is_active == True)  # noqa: E712
        .filter(BranchBookMapping.effective_to.is_(None))
        .order_by(BranchBookMapping.id.desc())
        .all()
    )
    out: Dict[int, BranchBookMapping] = {}
    for row in rows:
        out.setdefault(row.branch_id, row)
    return out


def _company_to_out(
    company: Company,
    workspace_by_id: Dict[int, WorkspaceLicense],
    group_by_id: Dict[int, TenantGroup],
    delete_metadata: Dict[str, object] | None = None,
) -> CompanyOut:
    base = CompanyOut.model_validate(company)
    workspace = workspace_by_id.get(company.workspace_id or -1)
    group = group_by_id.get(company.group_id or -1)
    update = {
        "workspace_name": workspace.license_name if workspace else None,
        "group_name": group.name if group else None,
        "group_series_code": group.series_code if group else None,
    }
    if delete_metadata:
        update.update(delete_metadata)
    return base.model_copy(
        update=update
    )


def _workspace_group_maps(db: Session) -> tuple[Dict[int, WorkspaceLicense], Dict[int, TenantGroup]]:
    workspace_rows = db.query(WorkspaceLicense).all()
    group_rows = db.query(TenantGroup).all()
    return (
        {row.id: row for row in workspace_rows},
        {row.id: row for row in group_rows},
    )


@router.get("/license", response_model=LicenseOut)
def get_license(
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    workspace = _resolve_user_workspace(db, request, current_user)
    return LicenseOut.model_validate(workspace)


@router.get("/groups", response_model=List[GroupOut])
def list_groups(
    request: Request,
    workspace_id: Optional[int] = None,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    workspace = _resolve_user_workspace(db, request, current_user, workspace_id)
    groups = (
        db.query(TenantGroup)
        .filter(TenantGroup.workspace_id == workspace.id)
        .order_by(TenantGroup.name.asc(), TenantGroup.id.asc())
        .all()
    )
    metadata_by_id = _group_delete_metadata_map(db, [int(group.id) for group in groups])
    return [
        _with_delete_metadata(GroupOut.model_validate(group), metadata_by_id.get(int(group.id), _delete_metadata({})))
        for group in groups
    ]


@router.post("/groups", response_model=GroupOut)
def create_group(
    req: GroupCreate,
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    workspace = _resolve_user_workspace(db, request, current_user, req.workspace_id)
    name = _clean_optional_text(req.name)
    series_code = _clean_optional_text(req.series_code, uppercase=True)
    if not name or not series_code:
        raise HTTPException(status_code=400, detail="Group name and series code are required")

    exists = (
        db.query(TenantGroup.id)
        .filter(TenantGroup.workspace_id == workspace.id)
        .filter(sqlfunc.lower(TenantGroup.name) == name.lower())
        .first()
    )
    if exists:
        raise HTTPException(status_code=400, detail="Group name already exists for this license")

    exists_code = (
        db.query(TenantGroup.id)
        .filter(TenantGroup.workspace_id == workspace.id)
        .filter(sqlfunc.lower(TenantGroup.series_code) == series_code.lower())
        .first()
    )
    if exists_code:
        raise HTTPException(status_code=400, detail="Series code already exists for this license")

    group = TenantGroup(
        workspace_id=workspace.id,
        name=name,
        series_code=series_code,
        is_active=bool(req.is_active),
    )
    db.add(group)
    db.commit()
    db.refresh(group)
    return _with_delete_metadata(GroupOut.model_validate(group), _group_delete_metadata(db, group.id))


@router.put("/groups/{group_id}", response_model=GroupOut)
def update_group(
    group_id: int,
    req: GroupUpdate,
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    group = db.query(TenantGroup).filter(TenantGroup.id == group_id).first()
    if not group:
        raise HTTPException(status_code=404, detail="Group not found")
    workspace = _resolve_user_workspace(db, request, current_user)
    if group.workspace_id != workspace.id:
        raise HTTPException(status_code=404, detail="Group not found in selected license")

    payload = req.model_dump(exclude_unset=True)
    if "name" in payload:
        name = _clean_optional_text(payload["name"])
        if not name:
            raise HTTPException(status_code=400, detail="Group name cannot be empty")
        exists = (
            db.query(TenantGroup.id)
            .filter(TenantGroup.workspace_id == group.workspace_id)
            .filter(sqlfunc.lower(TenantGroup.name) == name.lower())
            .filter(TenantGroup.id != group.id)
            .first()
        )
        if exists:
            raise HTTPException(status_code=400, detail="Group name already exists for this license")
        group.name = name

    if "series_code" in payload:
        code = _clean_optional_text(payload["series_code"], uppercase=True)
        if not code:
            raise HTTPException(status_code=400, detail="Series code cannot be empty")
        exists = (
            db.query(TenantGroup.id)
            .filter(TenantGroup.workspace_id == group.workspace_id)
            .filter(sqlfunc.lower(TenantGroup.series_code) == code.lower())
            .filter(TenantGroup.id != group.id)
            .first()
        )
        if exists:
            raise HTTPException(status_code=400, detail="Series code already exists for this license")
        group.series_code = code

    if "is_active" in payload:
        group.is_active = bool(payload["is_active"])

    db.commit()
    db.refresh(group)
    return _with_delete_metadata(GroupOut.model_validate(group), _group_delete_metadata(db, group.id))


@router.delete("/groups/{group_id}")
def delete_group(
    group_id: int,
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    group = db.query(TenantGroup).filter(TenantGroup.id == group_id).first()
    if not group:
        raise HTTPException(status_code=404, detail="Group not found")
    workspace = _resolve_user_workspace(db, request, current_user)
    if group.workspace_id != workspace.id:
        raise HTTPException(status_code=404, detail="Group not found in selected license")

    metadata = _group_delete_metadata(db, group_id)
    if not metadata["can_delete"]:
        raise HTTPException(status_code=400, detail=metadata["delete_blocked_reason"])

    db.delete(group)
    db.commit()
    return {"detail": "Group deleted"}


@router.get("/hierarchy", response_model=TenancyHierarchyOut)
def hierarchy(
    request: Request,
    workspace_id: Optional[int] = None,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    workspace = _resolve_user_workspace(db, request, current_user, workspace_id)
    groups = (
        db.query(TenantGroup)
        .filter(TenantGroup.workspace_id == workspace.id)
        .order_by(TenantGroup.name.asc(), TenantGroup.id.asc())
        .all()
    )

    entities = (
        db.query(Company)
        .filter(Company.workspace_id == workspace.id)
        .order_by(Company.group_id.asc().nullslast(), Company.display_name.asc(), Company.id.asc())
        .all()
    )
    entity_ids = [entity.id for entity in entities]
    branches = (
        db.query(EntityBranch)
        .filter(EntityBranch.entity_id.in_(entity_ids))
        .order_by(EntityBranch.entity_id.asc(), EntityBranch.is_primary.desc(), EntityBranch.id.asc())
        .all()
        if entity_ids
        else []
    )

    branch_map: Dict[int, List[EntityBranch]] = {}
    for branch in branches:
        branch_map.setdefault(branch.entity_id, []).append(branch)

    workspace_by_id, group_by_id = _workspace_group_maps(db)
    entities_by_group: Dict[int, List[Company]] = {}
    for entity in entities:
        if entity.group_id is None:
            continue
        entities_by_group.setdefault(entity.group_id, []).append(entity)

    groups_out: List[GroupHierarchyOut] = []
    for group in groups:
        group_entities: List[EntityWithBranchesOut] = []
        for entity in entities_by_group.get(group.id, []):
            entity_out = _company_to_out(entity, workspace_by_id, group_by_id)
            entity_branches = [BranchOut.model_validate(branch) for branch in branch_map.get(entity.id, [])]
            group_entities.append(EntityWithBranchesOut(entity=entity_out, branches=entity_branches))
        groups_out.append(
            GroupHierarchyOut(
                group=GroupOut.model_validate(group),
                entities=group_entities,
            )
        )

    return TenancyHierarchyOut(
        license=LicenseOut.model_validate(workspace),
        groups=groups_out,
    )


@router.get("", response_model=List[CompanyOut])
def list_companies(
    request: Request,
    workspace_id: Optional[int] = None,
    group_id: Optional[int] = None,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    workspace = _resolve_user_workspace(db, request, current_user, workspace_id)
    query = db.query(Company).filter(Company.workspace_id == workspace.id)
    if group_id:
        query = query.filter(Company.group_id == group_id)
    companies = query.order_by(Company.id).all()
    workspace_by_id, group_by_id = _workspace_group_maps(db)
    dependency_counts_by_id = _company_dependency_counts_map(db, [int(company.id) for company in companies])
    return [
        _company_to_out(
            company,
            workspace_by_id,
            group_by_id,
            _delete_metadata(dependency_counts_by_id.get(int(company.id), {})),
        )
        for company in companies
    ]


@router.post("", response_model=CompanyOut)
def create_company(
    req: CompanyCreate,
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    payload = req.model_dump()
    workspace = _resolve_user_workspace(db, request, current_user, payload.get("workspace_id"))
    group = _resolve_group(db, workspace.id, payload.get("group_id"))

    payload["workspace_id"] = workspace.id
    payload["group_id"] = group.id
    payload["entity_code"] = _clean_optional_text(payload.get("entity_code"), uppercase=True)
    payload["branch_name"] = _clean_optional_text(payload.get("branch_name")) or "Main Branch"
    payload["notes"] = _clean_optional_text(payload.get("notes"))
    payload["pan"] = _clean_pan(payload.get("pan"))
    payload["gstin"] = _clean_gstin(payload.get("gstin"))
    if payload["gstin"] and payload["pan"] is None:
        payload["pan"] = _gstin_pan(payload["gstin"])
    if payload["gstin"] and payload["pan"] and _gstin_pan(payload["gstin"]) != payload["pan"]:
        raise HTTPException(status_code=400, detail="GSTIN PAN does not match entity PAN")
    if payload["gstin"] and _workspace_gstin_exists(db, workspace_id=workspace.id, gstin=payload["gstin"]):
        raise HTTPException(status_code=400, detail="GSTIN already exists for this license")

    company = Company(**payload)
    db.add(company)
    db.flush()

    # Keep branch bootstrap in one place. With autoflush disabled, inserting
    # here and again inside _ensure_branch_consistency can create duplicates.
    _ensure_branch_consistency(db, company)
    _ensure_books_consistency(db, company)
    if payload["gstin"]:
        db.add(
            EntityGstin(
                workspace_id=workspace.id,
                entity_id=company.id,
                gstin=payload["gstin"],
                pan=payload["pan"] or _gstin_pan(payload["gstin"]),
                state_code=payload["gstin"][:2],
                state_name=None,
                registration_type=None,
                is_active=True,
            )
        )

    db.commit()
    db.refresh(company)
    workspace_by_id, group_by_id = _workspace_group_maps(db)
    return _company_to_out(company, workspace_by_id, group_by_id, _company_delete_metadata(db, company.id))


@router.get("/{company_id}", response_model=CompanyOut)
def get_company(
    company_id: int,
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    company = db.query(Company).filter(Company.id == company_id).first()
    if not company:
        raise HTTPException(status_code=404, detail="Company not found")
    workspace = _resolve_user_workspace(db, request, current_user)
    _assert_company_in_workspace(company, workspace.id)
    workspace_by_id, group_by_id = _workspace_group_maps(db)
    return _company_to_out(company, workspace_by_id, group_by_id, _company_delete_metadata(db, company.id))


@router.put("/{company_id}", response_model=CompanyOut)
def update_company(
    company_id: int,
    req: CompanyUpdate,
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    workspace = _resolve_user_workspace(db, request, current_user)
    company = db.query(Company).filter(Company.id == company_id).first()
    if not company:
        raise HTTPException(status_code=404, detail="Company not found")
    _assert_company_in_workspace(company, workspace.id)

    payload = req.model_dump(exclude_unset=True)
    group_specified = "group_id" in payload
    payload.pop("workspace_id", None)
    group_value = payload.pop("group_id", None)

    if group_specified:
        target_group = _resolve_group(db, workspace.id, group_value if group_specified else company.group_id)
        company.workspace_id = workspace.id
        company.group_id = target_group.id

    if payload.get("entity_code", None) is not None:
        payload["entity_code"] = _clean_optional_text(payload.get("entity_code"), uppercase=True)
    if payload.get("notes", None) is not None:
        payload["notes"] = _clean_optional_text(payload.get("notes"))
    if payload.get("pan", None) is not None:
        payload["pan"] = _clean_pan(payload.get("pan"))
    if payload.get("gstin", None) is not None:
        payload["gstin"] = _clean_gstin(payload.get("gstin"))
    next_pan = payload["pan"] if "pan" in payload else company.pan
    next_gstin = payload["gstin"] if "gstin" in payload else company.gstin
    if next_pan and next_gstin and _gstin_pan(next_gstin) != next_pan:
        raise HTTPException(status_code=400, detail="GSTIN PAN does not match entity PAN")
    if "gstin" in payload and payload["gstin"] and _workspace_gstin_exists(
        db,
        workspace_id=workspace.id,
        gstin=payload["gstin"],
        exclude_company_id=company.id,
        exclude_entity_id_for_gstins=company.id,
    ):
        raise HTTPException(status_code=400, detail="GSTIN already exists for this license")
    if payload.get("branch_name", None) is not None:
        payload["branch_name"] = _clean_optional_text(payload.get("branch_name"))

    if payload.get("has_multiple_branches") is False:
        branch_count = db.query(EntityBranch).filter(EntityBranch.entity_id == company.id).count()
        if branch_count > 1:
            raise HTTPException(
                status_code=400,
                detail="Cannot mark entity as single-branch while multiple branches exist. Remove extra branches first.",
            )

    for field, value in payload.items():
        setattr(company, field, value)

    if "branch_name" in payload and payload["branch_name"]:
        primary = (
            db.query(EntityBranch)
            .filter(EntityBranch.entity_id == company.id, EntityBranch.is_primary == True)  # noqa: E712
            .order_by(EntityBranch.id.asc())
            .first()
        )
        if primary:
            primary.branch_name = payload["branch_name"]

    _ensure_branch_consistency(db, company)
    _ensure_books_consistency(db, company)
    db.commit()
    db.refresh(company)
    workspace_by_id, group_by_id = _workspace_group_maps(db)
    return _company_to_out(company, workspace_by_id, group_by_id, _company_delete_metadata(db, company.id))


@router.delete("/{company_id}")
def delete_company(
    company_id: int,
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    workspace = _resolve_user_workspace(db, request, current_user)
    company = db.query(Company).filter(Company.id == company_id).first()
    if not company:
        raise HTTPException(status_code=404, detail="Company not found")
    _assert_company_in_workspace(company, workspace.id)
    metadata = _company_delete_metadata(db, company_id)
    if not metadata["can_delete"]:
        raise HTTPException(status_code=400, detail=metadata["delete_blocked_reason"])
    db.delete(company)
    db.commit()
    return {"detail": "Company deleted"}


@router.get("/{company_id}/branches", response_model=List[BranchOut])
def list_entity_branches(
    company_id: int,
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    workspace = _resolve_user_workspace(db, request, current_user)
    company = db.query(Company).filter(Company.id == company_id).first()
    if not company:
        raise HTTPException(status_code=404, detail="Company not found")
    _assert_company_in_workspace(company, workspace.id)
    branches = _ensure_branch_consistency(db, company)
    db.commit()
    for branch in branches:
        db.refresh(branch)
    total_branch_count = len(branches)
    return [
        _with_delete_metadata(
            BranchOut.model_validate(branch),
            _branch_delete_metadata(db, company_id, branch.id, total_branch_count),
        )
        for branch in branches
    ]


@router.post("/{company_id}/branches", response_model=BranchOut)
def create_entity_branch(
    company_id: int,
    req: BranchCreate,
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    workspace = _resolve_user_workspace(db, request, current_user)
    company = db.query(Company).filter(Company.id == company_id).first()
    if not company:
        raise HTTPException(status_code=404, detail="Company not found")
    _assert_company_in_workspace(company, workspace.id)

    branch_name = _clean_optional_text(req.branch_name)
    if not branch_name:
        raise HTTPException(status_code=400, detail="Branch name is required")
    branch_code = _clean_optional_text(req.branch_code, uppercase=True)

    duplicate_name = (
        db.query(EntityBranch.id)
        .filter(EntityBranch.entity_id == company_id)
        .filter(sqlfunc.lower(EntityBranch.branch_name) == branch_name.lower())
        .first()
    )
    if duplicate_name:
        raise HTTPException(status_code=400, detail="Branch name already exists for this entity")

    if branch_code:
        duplicate_code = (
            db.query(EntityBranch.id)
            .filter(EntityBranch.entity_id == company_id)
            .filter(EntityBranch.branch_code.isnot(None))
            .filter(sqlfunc.lower(EntityBranch.branch_code) == branch_code.lower())
            .first()
        )
        if duplicate_code:
            raise HTTPException(status_code=400, detail="Branch code already exists for this entity")

    existing_branches = (
        db.query(EntityBranch)
        .filter(EntityBranch.entity_id == company_id)
        .order_by(EntityBranch.id.asc())
        .all()
    )
    if req.is_primary:
        for existing in existing_branches:
            existing.is_primary = False

    branch = EntityBranch(
        entity_id=company_id,
        branch_name=branch_name,
        branch_code=branch_code,
        is_primary=req.is_primary or len(existing_branches) == 0,
        is_active=req.is_active,
    )
    db.add(branch)
    db.flush()

    company.has_multiple_branches = True if len(existing_branches) >= 1 else bool(company.has_multiple_branches)
    _ensure_branch_consistency(db, company)

    active_gstins = (
        db.query(EntityGstin)
        .filter(EntityGstin.entity_id == company_id, EntityGstin.is_active == True)  # noqa: E712
        .order_by(EntityGstin.id.asc())
        .all()
    )
    active_books = (
        db.query(EntityBook)
        .filter(EntityBook.entity_id == company_id, EntityBook.is_active == True)  # noqa: E712
        .order_by(EntityBook.is_primary.desc(), EntityBook.id.asc())
        .all()
    )
    if len(active_gstins) == 1:
        db.add(
            BranchGstinMapping(
                entity_id=company_id,
                branch_id=branch.id,
                gstin_id=active_gstins[0].id,
                effective_from=date.today(),
                is_active=True,
                notes="Auto-mapped on branch creation",
            )
        )
    if len(active_books) == 1:
        db.add(
            BranchBookMapping(
                entity_id=company_id,
                branch_id=branch.id,
                book_id=active_books[0].id,
                effective_from=date.today(),
                is_active=True,
                notes="Auto-mapped on branch creation",
            )
        )

    db.commit()
    db.refresh(branch)
    total_branch_count = _row_count(db.query(EntityBranch.id).filter(EntityBranch.entity_id == company_id))
    return _with_delete_metadata(
        BranchOut.model_validate(branch),
        _branch_delete_metadata(db, company_id, branch.id, total_branch_count),
    )


@router.put("/{company_id}/branches/{branch_id}", response_model=BranchOut)
def update_entity_branch(
    company_id: int,
    branch_id: int,
    req: BranchUpdate,
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    workspace = _resolve_user_workspace(db, request, current_user)
    company = db.query(Company).filter(Company.id == company_id).first()
    if not company:
        raise HTTPException(status_code=404, detail="Company not found")
    _assert_company_in_workspace(company, workspace.id)
    branch = (
        db.query(EntityBranch)
        .filter(EntityBranch.id == branch_id, EntityBranch.entity_id == company_id)
        .first()
    )
    if not branch:
        raise HTTPException(status_code=404, detail="Branch not found")

    payload = req.model_dump(exclude_unset=True)
    if "branch_name" in payload:
        branch_name = _clean_optional_text(payload["branch_name"])
        if not branch_name:
            raise HTTPException(status_code=400, detail="Branch name cannot be empty")
        duplicate = (
            db.query(EntityBranch.id)
            .filter(EntityBranch.entity_id == company_id)
            .filter(sqlfunc.lower(EntityBranch.branch_name) == branch_name.lower())
            .filter(EntityBranch.id != branch_id)
            .first()
        )
        if duplicate:
            raise HTTPException(status_code=400, detail="Branch name already exists for this entity")
        branch.branch_name = branch_name

    if "branch_code" in payload:
        branch_code = _clean_optional_text(payload["branch_code"], uppercase=True)
        if branch_code:
            duplicate = (
                db.query(EntityBranch.id)
                .filter(EntityBranch.entity_id == company_id)
                .filter(EntityBranch.branch_code.isnot(None))
                .filter(sqlfunc.lower(EntityBranch.branch_code) == branch_code.lower())
                .filter(EntityBranch.id != branch_id)
                .first()
            )
            if duplicate:
                raise HTTPException(status_code=400, detail="Branch code already exists for this entity")
        branch.branch_code = branch_code

    if payload.get("is_primary") is True:
        db.query(EntityBranch).filter(
            EntityBranch.entity_id == company_id,
            EntityBranch.id != branch_id,
            EntityBranch.is_primary == True,  # noqa: E712
        ).update({"is_primary": False}, synchronize_session=False)
        branch.is_primary = True

    if "is_active" in payload:
        branch.is_active = bool(payload["is_active"])

    _ensure_branch_consistency(db, company)
    db.commit()
    db.refresh(branch)
    total_branch_count = _row_count(db.query(EntityBranch.id).filter(EntityBranch.entity_id == company_id))
    return _with_delete_metadata(
        BranchOut.model_validate(branch),
        _branch_delete_metadata(db, company_id, branch.id, total_branch_count),
    )


@router.delete("/{company_id}/branches/{branch_id}")
def delete_entity_branch(
    company_id: int,
    branch_id: int,
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    workspace = _resolve_user_workspace(db, request, current_user)
    company = db.query(Company).filter(Company.id == company_id).first()
    if not company:
        raise HTTPException(status_code=404, detail="Company not found")
    _assert_company_in_workspace(company, workspace.id)
    branch = (
        db.query(EntityBranch)
        .filter(EntityBranch.id == branch_id, EntityBranch.entity_id == company_id)
        .first()
    )
    if not branch:
        raise HTTPException(status_code=404, detail="Branch not found")

    total_count = db.query(EntityBranch).filter(EntityBranch.entity_id == company_id).count()
    metadata = _branch_delete_metadata(db, company_id, branch_id, total_count)
    if not metadata["can_delete"]:
        raise HTTPException(status_code=400, detail=metadata["delete_blocked_reason"])

    was_primary = branch.is_primary
    db.delete(branch)
    db.flush()

    if was_primary:
        next_branch = (
            db.query(EntityBranch)
            .filter(EntityBranch.entity_id == company_id)
            .order_by(EntityBranch.id.asc())
            .first()
        )
        if next_branch:
            next_branch.is_primary = True
            company.branch_name = next_branch.branch_name

    remaining_count = db.query(EntityBranch).filter(EntityBranch.entity_id == company_id).count()
    if remaining_count <= 1:
        company.has_multiple_branches = False

    _ensure_branch_consistency(db, company)
    db.commit()
    return {"detail": "Branch deleted"}


@router.get("/{company_id}/gstins", response_model=List[GstinOut])
def list_entity_gstins(
    company_id: int,
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    workspace = _resolve_user_workspace(db, request, current_user)
    company = db.query(Company).filter(Company.id == company_id).first()
    if not company:
        raise HTTPException(status_code=404, detail="Company not found")
    _assert_company_in_workspace(company, workspace.id)
    _ensure_books_consistency(db, company)
    rows = (
        db.query(EntityGstin)
        .filter(EntityGstin.entity_id == company_id)
        .order_by(EntityGstin.is_active.desc(), EntityGstin.gstin.asc())
        .all()
    )
    active_books = _active_entity_books(db, company_id)
    if len(active_books) == 1:
        auto_book_id = int(active_books[0].id)
        for row in rows:
            if row.book_id is None:
                row.book_id = auto_book_id
        db.commit()
    gstin_by_id = {int(row.id): str(row.gstin or "") for row in rows}
    portal_counts = _gst_portal_fetch_counts_by_gstin(db, company_id, gstin_by_id)
    return [
        _with_delete_metadata(
            GstinOut.model_validate(row),
            _gstin_delete_metadata(db, company_id, row.id, portal_counts.get(int(row.id), 0)),
        )
        for row in rows
    ]


@router.post("/{company_id}/gstins", response_model=GstinOut)
def create_entity_gstin(
    company_id: int,
    req: GstinCreate,
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    workspace = _resolve_user_workspace(db, request, current_user)
    company = db.query(Company).filter(Company.id == company_id).first()
    if not company:
        raise HTTPException(status_code=404, detail="Company not found")
    _assert_company_in_workspace(company, workspace.id)

    gstin = _clean_gstin(req.gstin)
    if not gstin:
        raise HTTPException(status_code=400, detail="GSTIN is required")
    pan_from_gstin = _gstin_pan(gstin)
    if company.pan and company.pan != pan_from_gstin:
        raise HTTPException(status_code=400, detail="GSTIN PAN does not match entity PAN")
    _ensure_books_consistency(db, company)
    resolved_book_id = _resolve_gstin_book_id(
        db,
        company_id,
        req.book_id,
        auto_single=True,
        require_when_multiple=bool(req.is_active),
    )

    duplicate = (
        db.query(EntityGstin.id, EntityGstin.entity_id, Company.display_name)
        .join(Company, Company.id == EntityGstin.entity_id)
        .filter(Company.workspace_id == workspace.id)
        .filter(sqlfunc.lower(EntityGstin.gstin) == gstin.lower())
        .first()
    )
    if duplicate:
        duplicate_entity_id = int(duplicate.entity_id or 0)
        if duplicate_entity_id == company_id:
            existing_row = (
                db.query(EntityGstin)
                .filter(EntityGstin.id == int(duplicate.id), EntityGstin.entity_id == company_id)
                .first()
            )
            if not existing_row:
                raise HTTPException(status_code=400, detail="GSTIN already exists for this entity")
            existing_row.state_name = _clean_optional_text(req.state_name)
            existing_row.registration_type = _clean_optional_text(req.registration_type)
            existing_row.gstn_username = _clean_optional_text(req.gstn_username)
            existing_row.e_invoice_applicable = bool(req.e_invoice_applicable)
            existing_row.book_id = resolved_book_id
            if req.gstn_password:
                existing_row.gstn_password_encrypted = encrypt_gstn_password(req.gstn_password)
            existing_row.is_active = bool(req.is_active)
            if company.pan is None:
                company.pan = pan_from_gstin
            db.commit()
            db.refresh(existing_row)
            portal_counts = _gst_portal_fetch_counts_by_gstin(
                db,
                company_id,
                {int(existing_row.id): str(existing_row.gstin or "")},
            )
            return _with_delete_metadata(
                GstinOut.model_validate(existing_row),
                _gstin_delete_metadata(db, company_id, existing_row.id, portal_counts.get(int(existing_row.id), 0)),
            )
        duplicate_entity_name = str(duplicate.display_name or f"Entity {duplicate_entity_id}").strip()
        raise HTTPException(
            status_code=400,
            detail=f"GSTIN already exists under entity '{duplicate_entity_name}' in this workspace",
        )

    row = EntityGstin(
        workspace_id=workspace.id,
        entity_id=company_id,
        gstin=gstin,
        pan=company.pan or pan_from_gstin,
        state_code=gstin[:2],
        state_name=_clean_optional_text(req.state_name),
        registration_type=_clean_optional_text(req.registration_type),
        gstn_username=_clean_optional_text(req.gstn_username),
        gstn_password_encrypted=encrypt_gstn_password(req.gstn_password),
        book_id=resolved_book_id,
        e_invoice_applicable=bool(req.e_invoice_applicable),
        is_active=bool(req.is_active),
    )
    db.add(row)
    if company.pan is None:
        company.pan = pan_from_gstin
    db.commit()
    db.refresh(row)
    portal_counts = _gst_portal_fetch_counts_by_gstin(db, company_id, {int(row.id): str(row.gstin or "")})
    return _with_delete_metadata(
        GstinOut.model_validate(row),
        _gstin_delete_metadata(db, company_id, row.id, portal_counts.get(int(row.id), 0)),
    )


@router.put("/{company_id}/gstins/{gstin_id}", response_model=GstinOut)
def update_entity_gstin(
    company_id: int,
    gstin_id: int,
    req: GstinUpdate,
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    workspace = _resolve_user_workspace(db, request, current_user)
    company = db.query(Company).filter(Company.id == company_id).first()
    if not company:
        raise HTTPException(status_code=404, detail="Company not found")
    _assert_company_in_workspace(company, workspace.id)

    row = (
        db.query(EntityGstin)
        .filter(EntityGstin.id == gstin_id, EntityGstin.entity_id == company_id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="GSTIN not found")

    payload = req.model_dump(exclude_unset=True)
    if "book_id" in payload:
        next_active_for_book = bool(payload.get("is_active", row.is_active))
        row.book_id = _resolve_gstin_book_id(
            db,
            company_id,
            payload["book_id"],
            auto_single=False,
            require_when_multiple=next_active_for_book,
        )
    if "state_name" in payload:
        row.state_name = _clean_optional_text(payload["state_name"])
    if "registration_type" in payload:
        row.registration_type = _clean_optional_text(payload["registration_type"])
    if "gstn_username" in payload:
        row.gstn_username = _clean_optional_text(payload["gstn_username"])
    if "e_invoice_applicable" in payload:
        row.e_invoice_applicable = bool(payload["e_invoice_applicable"])
    if bool(payload.get("clear_gstn_password")):
        row.gstn_password_encrypted = None
    if "gstn_password" in payload:
        next_password = _clean_optional_text(payload["gstn_password"])
        if next_password:
            row.gstn_password_encrypted = encrypt_gstn_password(next_password)
    if "is_active" in payload:
        next_active = bool(payload["is_active"])
        if not next_active:
            mapped = (
                db.query(BranchGstinMapping.id)
                .filter(BranchGstinMapping.entity_id == company_id)
                .filter(BranchGstinMapping.gstin_id == row.id)
                .filter(BranchGstinMapping.is_active == True)  # noqa: E712
                .filter(BranchGstinMapping.effective_to.is_(None))
                .first()
            )
            if mapped:
                raise HTTPException(status_code=400, detail="Cannot deactivate GSTIN while active branch mappings exist")
        row.is_active = next_active
    if row.is_active and row.book_id is None and len(_active_entity_books(db, company_id)) > 1:
        raise HTTPException(status_code=400, detail="Select a Book for this GSTIN because this entity has multiple active Books")

    db.commit()
    db.refresh(row)
    portal_counts = _gst_portal_fetch_counts_by_gstin(db, company_id, {int(row.id): str(row.gstin or "")})
    return _with_delete_metadata(
        GstinOut.model_validate(row),
        _gstin_delete_metadata(db, company_id, row.id, portal_counts.get(int(row.id), 0)),
    )


@router.delete("/{company_id}/gstins/{gstin_id}")
def delete_entity_gstin(
    company_id: int,
    gstin_id: int,
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    workspace = _resolve_user_workspace(db, request, current_user)
    company = db.query(Company).filter(Company.id == company_id).first()
    if not company:
        raise HTTPException(status_code=404, detail="Company not found")
    _assert_company_in_workspace(company, workspace.id)

    row = (
        db.query(EntityGstin)
        .filter(EntityGstin.id == gstin_id, EntityGstin.entity_id == company_id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="GSTIN not found")

    portal_counts = _gst_portal_fetch_counts_by_gstin(db, company_id, {int(row.id): str(row.gstin or "")})
    metadata = _gstin_delete_metadata(db, company_id, gstin_id, portal_counts.get(int(row.id), 0))
    if not metadata["can_delete"]:
        raise HTTPException(status_code=400, detail=metadata["delete_blocked_reason"])

    db.delete(row)
    db.commit()
    return {"detail": "GSTIN deleted"}


@router.get("/{company_id}/books", response_model=List[BookOut])
def list_entity_books(
    company_id: int,
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    workspace = _resolve_user_workspace(db, request, current_user)
    company = db.query(Company).filter(Company.id == company_id).first()
    if not company:
        raise HTTPException(status_code=404, detail="Company not found")
    _assert_company_in_workspace(company, workspace.id)

    _ensure_books_consistency(db, company)
    db.commit()

    rows = (
        db.query(EntityBook)
        .filter(EntityBook.entity_id == company_id)
        .order_by(EntityBook.is_primary.desc(), EntityBook.book_name.asc())
        .all()
    )
    total_book_count = len(rows)
    return [
        _with_delete_metadata(
            BookOut.model_validate(row),
            _book_delete_metadata(db, company_id, row.id, total_book_count),
        )
        for row in rows
    ]


@router.post("/{company_id}/books", response_model=BookOut)
def create_entity_book(
    company_id: int,
    req: BookCreate,
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    workspace = _resolve_user_workspace(db, request, current_user)
    company = db.query(Company).filter(Company.id == company_id).first()
    if not company:
        raise HTTPException(status_code=404, detail="Company not found")
    _assert_company_in_workspace(company, workspace.id)

    book_name = _clean_optional_text(req.book_name)
    if not book_name:
        raise HTTPException(status_code=400, detail="Book name is required")
    duplicate = (
        db.query(EntityBook.id)
        .filter(EntityBook.entity_id == company_id)
        .filter(sqlfunc.lower(EntityBook.book_name) == book_name.lower())
        .first()
    )
    if duplicate:
        raise HTTPException(status_code=400, detail="Book name already exists for this entity")

    if req.is_primary:
        db.query(EntityBook).filter(
            EntityBook.entity_id == company_id,
            EntityBook.is_primary == True,  # noqa: E712
        ).update({"is_primary": False}, synchronize_session=False)

    source_type = _normalize_book_source_type(req.source_type)
    row = EntityBook(
        entity_id=company_id,
        book_name=book_name,
        source_type=source_type,
        tally_company_name=_clean_optional_text(req.tally_company_name),
        tally_host=_clean_optional_text(req.tally_host) or "localhost",
        tally_port=int(req.tally_port or 9000),
        zoho_client_id=_clean_optional_text(req.zoho_client_id) if source_type == "zoho_books" else None,
        zoho_accounts_domain=(
            _clean_optional_text(req.zoho_accounts_domain) or "https://accounts.zoho.in"
            if source_type == "zoho_books"
            else None
        ),
        zoho_api_domain=_clean_optional_text(req.zoho_api_domain) if source_type == "zoho_books" else None,
        zoho_organization_id=_clean_optional_text(req.zoho_organization_id) if source_type == "zoho_books" else None,
        zoho_organization_name=_clean_optional_text(req.zoho_organization_name) if source_type == "zoho_books" else None,
        is_primary=bool(req.is_primary),
        is_active=bool(req.is_active),
        notes=_clean_optional_text(req.notes),
    )
    db.add(row)
    db.flush()
    _ensure_books_consistency(db, company)
    db.commit()
    db.refresh(row)
    total_book_count = _row_count(db.query(EntityBook.id).filter(EntityBook.entity_id == company_id))
    return _with_delete_metadata(
        BookOut.model_validate(row),
        _book_delete_metadata(db, company_id, row.id, total_book_count),
    )


@router.put("/{company_id}/books/{book_id}", response_model=BookOut)
def update_entity_book(
    company_id: int,
    book_id: int,
    req: BookUpdate,
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    workspace = _resolve_user_workspace(db, request, current_user)
    company = db.query(Company).filter(Company.id == company_id).first()
    if not company:
        raise HTTPException(status_code=404, detail="Company not found")
    _assert_company_in_workspace(company, workspace.id)

    row = (
        db.query(EntityBook)
        .filter(EntityBook.id == book_id, EntityBook.entity_id == company_id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Book not found")

    payload = req.model_dump(exclude_unset=True)
    if "book_name" in payload:
        book_name = _clean_optional_text(payload["book_name"])
        if not book_name:
            raise HTTPException(status_code=400, detail="Book name cannot be empty")
        duplicate = (
            db.query(EntityBook.id)
            .filter(EntityBook.entity_id == company_id)
            .filter(sqlfunc.lower(EntityBook.book_name) == book_name.lower())
            .filter(EntityBook.id != book_id)
            .first()
        )
        if duplicate:
            raise HTTPException(status_code=400, detail="Book name already exists for this entity")
        row.book_name = book_name
    if "source_type" in payload:
        next_source_type = _normalize_book_source_type(payload["source_type"])
        if next_source_type != row.source_type and next_source_type == "tally":
            _clear_book_zoho_token(row)
            row.zoho_client_id = None
            row.zoho_accounts_domain = None
        row.source_type = next_source_type
    if "tally_company_name" in payload:
        row.tally_company_name = _clean_optional_text(payload["tally_company_name"])
    if "tally_host" in payload:
        row.tally_host = _clean_optional_text(payload["tally_host"]) or "localhost"
    if "tally_port" in payload and payload["tally_port"] is not None:
        row.tally_port = int(payload["tally_port"])
    if "zoho_client_id" in payload:
        row.zoho_client_id = _clean_optional_text(payload["zoho_client_id"])
    if "zoho_accounts_domain" in payload:
        row.zoho_accounts_domain = _clean_optional_text(payload["zoho_accounts_domain"]) or "https://accounts.zoho.in"
    if "zoho_api_domain" in payload:
        row.zoho_api_domain = _clean_optional_text(payload["zoho_api_domain"])
    if "zoho_organization_id" in payload:
        row.zoho_organization_id = _clean_optional_text(payload["zoho_organization_id"])
    if "zoho_organization_name" in payload:
        row.zoho_organization_name = _clean_optional_text(payload["zoho_organization_name"])
    if bool(payload.get("clear_zoho_token")):
        _clear_book_zoho_token(row)
    if "notes" in payload:
        row.notes = _clean_optional_text(payload["notes"])
    if "is_active" in payload:
        next_active = bool(payload["is_active"])
        if not next_active:
            mapped = (
                db.query(BranchBookMapping.id)
                .filter(BranchBookMapping.entity_id == company_id)
                .filter(BranchBookMapping.book_id == row.id)
                .filter(BranchBookMapping.is_active == True)  # noqa: E712
                .filter(BranchBookMapping.effective_to.is_(None))
                .first()
            )
            if mapped:
                raise HTTPException(status_code=400, detail="Cannot deactivate Book while active branch mappings exist")
            linked_gstin = (
                db.query(EntityGstin.id)
                .filter(EntityGstin.entity_id == company_id)
                .filter(EntityGstin.book_id == row.id)
                .filter(EntityGstin.is_active == True)  # noqa: E712
                .first()
            )
            if linked_gstin:
                raise HTTPException(status_code=400, detail="Cannot deactivate Book while active GSTINs are linked to it")
        row.is_active = next_active
    if payload.get("is_primary") is True:
        db.query(EntityBook).filter(
            EntityBook.entity_id == company_id,
            EntityBook.id != book_id,
            EntityBook.is_primary == True,  # noqa: E712
        ).update({"is_primary": False}, synchronize_session=False)
        row.is_primary = True

    _ensure_books_consistency(db, company)
    db.commit()
    db.refresh(row)
    total_book_count = _row_count(db.query(EntityBook.id).filter(EntityBook.entity_id == company_id))
    return _with_delete_metadata(
        BookOut.model_validate(row),
        _book_delete_metadata(db, company_id, row.id, total_book_count),
    )


@router.post("/{company_id}/books/{book_id}/zoho-token", response_model=BookOut)
def generate_entity_book_zoho_token(
    company_id: int,
    book_id: int,
    req: ZohoBookTokenGenerateIn,
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    workspace = _resolve_user_workspace(db, request, current_user)
    company = db.query(Company).filter(Company.id == company_id).first()
    if not company:
        raise HTTPException(status_code=404, detail="Company not found")
    _assert_company_in_workspace(company, workspace.id)

    row = (
        db.query(EntityBook)
        .filter(EntityBook.id == book_id, EntityBook.entity_id == company_id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Book not found")

    try:
        token_info = ZohoBooksConnector.exchange_generated_code(
            client_id=req.client_id,
            client_secret=req.client_secret,
            generated_code=req.generated_code,
            accounts_domain=req.accounts_domain,
        )
        row.source_type = "zoho_books"
        row.zoho_client_id = _clean_optional_text(req.client_id)
        row.zoho_client_secret_encrypted = encrypt_value(req.client_secret)
        row.zoho_refresh_token_encrypted = encrypt_value(str(token_info["refresh_token"]))
        row.zoho_accounts_domain = str(token_info.get("accounts_domain") or req.accounts_domain).rstrip("/")
        row.zoho_api_domain = str(token_info.get("api_domain") or "").rstrip("/") or None
        row.zoho_organization_id = _clean_optional_text(str(token_info.get("organization_id") or ""))
        row.zoho_organization_name = _clean_optional_text(str(token_info.get("organization_name") or ""))
        row.zoho_token_status = "active"
        row.zoho_last_token_verified_at = datetime.now(timezone.utc)
        db.commit()
        db.refresh(row)
    except (ConnectorEncryptionConfigError, ZohoBooksConfigError, ZohoBooksApiError) as exc:
        db.rollback()
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        db.rollback()
        raise HTTPException(status_code=400, detail=f"Zoho token generation failed: {exc}") from exc

    total_book_count = _row_count(db.query(EntityBook.id).filter(EntityBook.entity_id == company_id))
    return _with_delete_metadata(
        BookOut.model_validate(row),
        _book_delete_metadata(db, company_id, row.id, total_book_count),
    )


@router.delete("/{company_id}/books/{book_id}")
def delete_entity_book(
    company_id: int,
    book_id: int,
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    workspace = _resolve_user_workspace(db, request, current_user)
    company = db.query(Company).filter(Company.id == company_id).first()
    if not company:
        raise HTTPException(status_code=404, detail="Company not found")
    _assert_company_in_workspace(company, workspace.id)

    row = (
        db.query(EntityBook)
        .filter(EntityBook.id == book_id, EntityBook.entity_id == company_id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Book not found")

    total = db.query(EntityBook.id).filter(EntityBook.entity_id == company_id).count()
    metadata = _book_delete_metadata(db, company_id, book_id, total)
    if not metadata["can_delete"]:
        raise HTTPException(status_code=400, detail=metadata["delete_blocked_reason"])

    db.delete(row)
    _ensure_books_consistency(db, company)
    db.commit()
    return {"detail": "Book deleted"}


@router.get("/{company_id}/branch-gstin-maps", response_model=List[BranchGstinViewOut])
def list_branch_gstin_maps(
    company_id: int,
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    workspace = _resolve_user_workspace(db, request, current_user)
    company = db.query(Company).filter(Company.id == company_id).first()
    if not company:
        raise HTTPException(status_code=404, detail="Company not found")
    _assert_company_in_workspace(company, workspace.id)

    branches = _ensure_branch_consistency(db, company)
    active_by_branch = _active_branch_gstin_map_by_branch(db, company_id)
    gstin_by_id = {
        row.id: row
        for row in db.query(EntityGstin).filter(EntityGstin.entity_id == company_id).all()
    }

    result: List[BranchGstinViewOut] = []
    for branch in branches:
        active = active_by_branch.get(branch.id)
        gstin = gstin_by_id.get(active.gstin_id) if active else None
        result.append(
            BranchGstinViewOut(
                branch_id=branch.id,
                branch_name=branch.branch_name,
                gstin_id=gstin.id if gstin else None,
                gstin=gstin.gstin if gstin else None,
                state_name=gstin.state_name if gstin else None,
                effective_from=active.effective_from.isoformat() if active and active.effective_from else None,
                effective_to=active.effective_to.isoformat() if active and active.effective_to else None,
                is_active=bool(active and active.is_active),
            )
        )
    db.commit()
    return result


@router.get("/{company_id}/branch-book-maps", response_model=List[BranchBookViewOut])
def list_branch_book_maps(
    company_id: int,
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    workspace = _resolve_user_workspace(db, request, current_user)
    company = db.query(Company).filter(Company.id == company_id).first()
    if not company:
        raise HTTPException(status_code=404, detail="Company not found")
    _assert_company_in_workspace(company, workspace.id)

    branches = _ensure_branch_consistency(db, company)
    _ensure_books_consistency(db, company)
    active_by_branch = _active_branch_book_map_by_branch(db, company_id)
    book_by_id = {
        row.id: row
        for row in db.query(EntityBook).filter(EntityBook.entity_id == company_id).all()
    }

    result: List[BranchBookViewOut] = []
    for branch in branches:
        active = active_by_branch.get(branch.id)
        book = book_by_id.get(active.book_id) if active else None
        result.append(
            BranchBookViewOut(
                branch_id=branch.id,
                branch_name=branch.branch_name,
                book_id=book.id if book else None,
                book_name=book.book_name if book else None,
                tally_company_name=book.tally_company_name if book else None,
                effective_from=active.effective_from.isoformat() if active and active.effective_from else None,
                effective_to=active.effective_to.isoformat() if active and active.effective_to else None,
                is_active=bool(active and active.is_active),
            )
        )
    db.commit()
    return result


@router.post("/{company_id}/branch-gstin-maps/assign", response_model=BranchGstinViewOut)
def assign_branch_gstin(
    company_id: int,
    req: BranchGstinAssignIn,
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    workspace = _resolve_user_workspace(db, request, current_user)
    company = db.query(Company).filter(Company.id == company_id).first()
    if not company:
        raise HTTPException(status_code=404, detail="Company not found")
    _assert_company_in_workspace(company, workspace.id)

    branch = (
        db.query(EntityBranch)
        .filter(EntityBranch.id == req.branch_id, EntityBranch.entity_id == company_id)
        .first()
    )
    if not branch:
        raise HTTPException(status_code=404, detail="Branch not found for this entity")

    gstin = (
        db.query(EntityGstin)
        .filter(EntityGstin.id == req.gstin_id, EntityGstin.entity_id == company_id)
        .first()
    )
    if not gstin:
        raise HTTPException(status_code=404, detail="GSTIN not found for this entity")
    if not gstin.is_active:
        raise HTTPException(status_code=400, detail="Cannot map inactive GSTIN")

    effective_from = _parse_effective_date(req.effective_from)
    active = _active_branch_gstin_map_by_branch(db, company_id).get(branch.id)
    if active:
        if effective_from <= active.effective_from:
            raise HTTPException(
                status_code=400,
                detail="effective_from must be after current active mapping start date. Backdated overlap is not allowed.",
            )
        active.effective_to = effective_from - timedelta(days=1)
        active.is_active = False

    new_row = BranchGstinMapping(
        entity_id=company_id,
        branch_id=branch.id,
        gstin_id=gstin.id,
        effective_from=effective_from,
        effective_to=None,
        is_active=True,
        notes=_clean_optional_text(req.notes),
    )
    db.add(new_row)
    db.commit()

    return BranchGstinViewOut(
        branch_id=branch.id,
        branch_name=branch.branch_name,
        gstin_id=gstin.id,
        gstin=gstin.gstin,
        state_name=gstin.state_name,
        effective_from=effective_from.isoformat(),
        effective_to=None,
        is_active=True,
    )


@router.post("/{company_id}/branch-book-maps/assign", response_model=BranchBookViewOut)
def assign_branch_book(
    company_id: int,
    req: BranchBookAssignIn,
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    workspace = _resolve_user_workspace(db, request, current_user)
    company = db.query(Company).filter(Company.id == company_id).first()
    if not company:
        raise HTTPException(status_code=404, detail="Company not found")
    _assert_company_in_workspace(company, workspace.id)

    branch = (
        db.query(EntityBranch)
        .filter(EntityBranch.id == req.branch_id, EntityBranch.entity_id == company_id)
        .first()
    )
    if not branch:
        raise HTTPException(status_code=404, detail="Branch not found for this entity")

    book = (
        db.query(EntityBook)
        .filter(EntityBook.id == req.book_id, EntityBook.entity_id == company_id)
        .first()
    )
    if not book:
        raise HTTPException(status_code=404, detail="Book not found for this entity")
    if not book.is_active:
        raise HTTPException(status_code=400, detail="Cannot map inactive Book")

    effective_from = _parse_effective_date(req.effective_from)
    active = _active_branch_book_map_by_branch(db, company_id).get(branch.id)
    if active:
        if effective_from <= active.effective_from:
            raise HTTPException(
                status_code=400,
                detail="effective_from must be after current active mapping start date. Backdated overlap is not allowed.",
            )
        active.effective_to = effective_from - timedelta(days=1)
        active.is_active = False

    new_row = BranchBookMapping(
        entity_id=company_id,
        branch_id=branch.id,
        book_id=book.id,
        effective_from=effective_from,
        effective_to=None,
        is_active=True,
        notes=_clean_optional_text(req.notes),
    )
    db.add(new_row)
    db.commit()

    return BranchBookViewOut(
        branch_id=branch.id,
        branch_name=branch.branch_name,
        book_id=book.id,
        book_name=book.book_name,
        tally_company_name=book.tally_company_name,
        effective_from=effective_from.isoformat(),
        effective_to=None,
        is_active=True,
    )


@router.post("/{company_id}/branch-maps/assign")
def assign_branch_maps(
    company_id: int,
    req: BranchMappingsAssignIn,
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    workspace = _resolve_user_workspace(db, request, current_user)
    company = db.query(Company).filter(Company.id == company_id).first()
    if not company:
        raise HTTPException(status_code=404, detail="Company not found")
    _assert_company_in_workspace(company, workspace.id)

    branch = (
        db.query(EntityBranch)
        .filter(EntityBranch.id == req.branch_id, EntityBranch.entity_id == company_id)
        .first()
    )
    if not branch:
        raise HTTPException(status_code=404, detail="Branch not found for this entity")

    gstin = (
        db.query(EntityGstin)
        .filter(EntityGstin.id == req.gstin_id, EntityGstin.entity_id == company_id)
        .first()
    )
    if not gstin:
        raise HTTPException(status_code=404, detail="GSTIN not found for this entity")
    if not gstin.is_active:
        raise HTTPException(status_code=400, detail="Cannot map inactive GSTIN")

    book = (
        db.query(EntityBook)
        .filter(EntityBook.id == req.book_id, EntityBook.entity_id == company_id)
        .first()
    )
    if not book:
        raise HTTPException(status_code=404, detail="Book not found for this entity")
    if not book.is_active:
        raise HTTPException(status_code=400, detail="Cannot map inactive Book")

    effective_from = _parse_effective_date(req.effective_from)
    note = _clean_optional_text(req.notes)

    active_gstin = _active_branch_gstin_map_by_branch(db, company_id).get(branch.id)
    if active_gstin:
        if effective_from <= active_gstin.effective_from:
            raise HTTPException(
                status_code=400,
                detail="effective_from must be after current active mapping start date. Backdated overlap is not allowed.",
            )
        active_gstin.effective_to = effective_from - timedelta(days=1)
        active_gstin.is_active = False

    active_book = _active_branch_book_map_by_branch(db, company_id).get(branch.id)
    if active_book:
        if effective_from <= active_book.effective_from:
            raise HTTPException(
                status_code=400,
                detail="effective_from must be after current active mapping start date. Backdated overlap is not allowed.",
            )
        active_book.effective_to = effective_from - timedelta(days=1)
        active_book.is_active = False

    db.add(
        BranchGstinMapping(
            entity_id=company_id,
            branch_id=branch.id,
            gstin_id=gstin.id,
            effective_from=effective_from,
            effective_to=None,
            is_active=True,
            notes=note,
        )
    )
    db.add(
        BranchBookMapping(
            entity_id=company_id,
            branch_id=branch.id,
            book_id=book.id,
            effective_from=effective_from,
            effective_to=None,
            is_active=True,
            notes=note,
        )
    )
    db.commit()

    return {
        "branch_id": branch.id,
        "branch_name": branch.branch_name,
        "gstin_id": gstin.id,
        "gstin": gstin.gstin,
        "book_id": book.id,
        "book_name": book.book_name,
        "effective_from": effective_from.isoformat(),
        "is_active": True,
    }


@router.get("/{company_id}/voucher-type-mapping", response_model=VoucherTypeMappingOut)
def voucher_type_mapping(
    company_id: int,
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    workspace = _resolve_user_workspace(db, request, current_user)
    company = db.query(Company).filter(Company.id == company_id).first()
    if not company:
        raise HTTPException(status_code=404, detail="Company not found")
    _assert_company_in_workspace(company, workspace.id)

    mapping = _load_company_mapping(company)
    parent_map = dict(
        db.query(VoucherTypeMaster.name, VoucherTypeMaster.parent)
        .filter(VoucherTypeMaster.company_id == company_id)
        .all()
    )
    type_names = {name for name in parent_map.keys() if isinstance(name, str) and name.strip()}
    type_names.update(
        vt
        for (vt,) in (
            db.query(VoucherHeader.voucher_type)
            .filter(VoucherHeader.company_id == company_id)
            .filter(VoucherHeader.voucher_type.isnot(None))
            .distinct()
            .all()
        )
        if isinstance(vt, str) and vt.strip()
    )

    items: list[VoucherTypeMappingItem] = []
    for voucher_type in sorted(type_names, key=lambda s: s.lower()):
        parent = parent_map.get(voucher_type)
        mapped = mapping.get(voucher_type)
        suggested = _suggest_voucher_category(voucher_type, parent)
        effective = mapped or suggested
        source = "mapped" if mapped else ("suggested" if suggested else "unmapped")
        items.append(
            VoucherTypeMappingItem(
                voucher_type=voucher_type,
                parent=parent,
                mapped_category=mapped,
                suggested_category=suggested,
                effective_category=effective,
                source=source,
            )
        )

    return VoucherTypeMappingOut(
        company_id=company_id,
        categories=VOUCHER_CATEGORIES,
        items=items,
        updated_at=company.updated_at,
    )


@router.put("/{company_id}/voucher-type-mapping", response_model=VoucherTypeMappingOut)
def update_voucher_type_mapping(
    company_id: int,
    req: VoucherTypeMappingUpdate,
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    workspace = _resolve_user_workspace(db, request, current_user)
    company = db.query(Company).filter(Company.id == company_id).first()
    if not company:
        raise HTTPException(status_code=404, detail="Company not found")
    _assert_company_in_workspace(company, workspace.id)

    cleaned: Dict[str, str] = {}
    for key, value in (req.mapping or {}).items():
        if not isinstance(key, str):
            continue
        voucher_type = key.strip()
        if not voucher_type:
            continue
        category = _normalize_voucher_category(value if isinstance(value, str) else None)
        if not category:
            continue
        cleaned[voucher_type] = category

    company.voucher_type_category_map = cleaned or None
    db.commit()
    db.refresh(company)
    return voucher_type_mapping(
        company_id=company_id,
        request=request,
        db=db,
        current_user=current_user,
    )


@router.get("/{company_id}/ledger-tax-mapping", response_model=LedgerTaxMappingOut)
def ledger_tax_mapping(
    company_id: int,
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    workspace = _resolve_user_workspace(db, request, current_user)
    company = db.query(Company).filter(Company.id == company_id).first()
    if not company:
        raise HTTPException(status_code=404, detail="Company not found")
    _assert_company_in_workspace(company, workspace.id)

    mapping = _load_company_ledger_tax_tag_map(company)
    normalized_mapping = {_normalize_ledger_key(k): v for k, v in mapping.items()}

    tax_rows = (
        db.query(
            VoucherTaxLine.ledger_name,
            VoucherTaxLine.tax_type,
            sqlfunc.count(VoucherTaxLine.id),
        )
        .join(VoucherHeader, VoucherHeader.id == VoucherTaxLine.voucher_id)
        .filter(VoucherHeader.company_id == company_id)
        .filter(VoucherTaxLine.ledger_name.isnot(None))
        .group_by(VoucherTaxLine.ledger_name, VoucherTaxLine.tax_type)
        .all()
    )

    usage_rows = (
        db.query(
            VoucherLedgerLine.ledger_name,
            sqlfunc.count(VoucherLedgerLine.id),
        )
        .join(VoucherHeader, VoucherHeader.id == VoucherLedgerLine.voucher_id)
        .filter(VoucherHeader.company_id == company_id)
        .filter(VoucherLedgerLine.ledger_name.isnot(None))
        .group_by(VoucherLedgerLine.ledger_name)
        .all()
    )
    usage_count_by_key = {
        _normalize_ledger_key(ledger_name): int(count_rows or 0)
        for ledger_name, count_rows in usage_rows
        if isinstance(ledger_name, str) and ledger_name.strip()
    }
    usage_name_by_key = {
        _normalize_ledger_key(ledger_name): ledger_name.strip()
        for ledger_name, _count_rows in usage_rows
        if isinstance(ledger_name, str) and ledger_name.strip()
    }

    parent_by_key: Dict[str, str] = {}
    display_by_key: Dict[str, str] = {}
    explicit_primary_by_key: Dict[str, str] = {}
    group_rows = db.query(GroupMaster).filter(GroupMaster.company_id == company_id).all()
    for group in group_rows:
        name = (group.name or "").strip()
        if not name:
            continue
        key = _normalize_group_key(name)
        if not key:
            continue
        display_by_key[key] = name
        if (group.parent or "").strip():
            parent_by_key[key] = group.parent.strip()
        if (group.primary_group or "").strip():
            explicit_primary_by_key[key] = group.primary_group.strip()

    ledger_master_rows = (
        db.query(LedgerMaster.name, LedgerMaster.parent, LedgerMaster.primary_group)
        .filter(LedgerMaster.company_id == company_id)
        .all()
    )
    ledger_meta_by_key: Dict[str, Dict[str, Optional[str]]] = {}
    for ledger_name, parent, primary_group in ledger_master_rows:
        if not isinstance(ledger_name, str) or not ledger_name.strip():
            continue
        resolved_primary_group = (primary_group or "").strip()
        if not resolved_primary_group or _is_root_primary_group(resolved_primary_group):
            resolved_primary_group = (
                _resolve_primary_group(parent, parent_by_key, display_by_key, explicit_primary_by_key)
                or resolved_primary_group
            )
        ledger_meta_by_key[_normalize_ledger_key(ledger_name)] = {
            "parent": parent,
            "primary_group": resolved_primary_group,
        }

    grouped: Dict[str, Dict[str, object]] = {}
    for ledger_name, tax_type, count_rows in tax_rows:
        name = (ledger_name or "").strip()
        if not name:
            continue
        meta = ledger_meta_by_key.get(_normalize_ledger_key(name), {})
        slot = grouped.setdefault(
            name,
            {
                "tax_types": set(),
                "voucher_count": 0,
                "parent": meta.get("parent"),
                "primary_group": meta.get("primary_group"),
                "suggested_tag": None,
            },
        )
        if isinstance(tax_type, str) and tax_type.strip():
            cast_set: set[str] = slot["tax_types"]  # type: ignore[assignment]
            cast_set.add(tax_type.strip().upper())
        slot["voucher_count"] = int(slot["voucher_count"]) + int(count_rows or 0)
        suggested = _suggest_ledger_tax_tag(
            name,
            tax_type if isinstance(tax_type, str) else None,
            meta.get("primary_group"),
            meta.get("parent"),
        )
        if slot["suggested_tag"] != "rcm":
            if suggested == "rcm" or (suggested == "import" and slot["suggested_tag"] not in ("rcm", "import")):
                slot["suggested_tag"] = suggested
            elif not slot["suggested_tag"]:
                slot["suggested_tag"] = suggested

    for ledger_name, parent, primary_group in ledger_master_rows:
        name = (ledger_name or "").strip() if isinstance(ledger_name, str) else ""
        if not name:
            continue
        key = _normalize_ledger_key(name)
        meta = ledger_meta_by_key.get(key, {})
        suggested = _suggest_ledger_tax_tag(name, None, meta.get("primary_group"), meta.get("parent"))
        mapped_tag = normalized_mapping.get(key)
        if not mapped_tag and suggested == "normal":
            continue
        slot = grouped.setdefault(
            name,
            {
                "tax_types": set(),
                "voucher_count": usage_count_by_key.get(key, 0),
                "parent": meta.get("parent") or parent,
                "primary_group": meta.get("primary_group") or primary_group,
                "suggested_tag": suggested,
            },
        )
        slot["parent"] = slot.get("parent") or meta.get("parent") or parent
        slot["primary_group"] = slot.get("primary_group") or meta.get("primary_group") or primary_group
        if not slot.get("suggested_tag"):
            slot["suggested_tag"] = suggested
        if usage_count_by_key.get(key) and int(slot.get("voucher_count") or 0) == 0:
            slot["voucher_count"] = usage_count_by_key[key]

    for key, usage_count in usage_count_by_key.items():
        name = usage_name_by_key.get(key, "").strip()
        if not name:
            continue
        meta = ledger_meta_by_key.get(key, {})
        mapped_tag = normalized_mapping.get(key)
        suggested = _suggest_ledger_tax_tag(name, None, meta.get("primary_group"), meta.get("parent"))
        if not mapped_tag and suggested == "normal":
            continue
        slot = grouped.setdefault(
            name,
            {
                "tax_types": set(),
                "voucher_count": usage_count,
                "parent": meta.get("parent"),
                "primary_group": meta.get("primary_group"),
                "suggested_tag": suggested,
            },
        )
        slot["parent"] = slot.get("parent") or meta.get("parent")
        slot["primary_group"] = slot.get("primary_group") or meta.get("primary_group")
        if not slot.get("suggested_tag"):
            slot["suggested_tag"] = suggested
        if usage_count and int(slot.get("voucher_count") or 0) == 0:
            slot["voucher_count"] = usage_count

    for mapped_ledger in mapping.keys():
        meta = ledger_meta_by_key.get(_normalize_ledger_key(mapped_ledger), {})
        grouped.setdefault(
            mapped_ledger,
            {
                "tax_types": set(),
                "voucher_count": 0,
                "parent": meta.get("parent"),
                "primary_group": meta.get("primary_group"),
                "suggested_tag": _suggest_ledger_tax_tag(
                    mapped_ledger,
                    None,
                    meta.get("primary_group"),
                    meta.get("parent"),
                ),
            },
        )

    items: list[LedgerTaxMappingItem] = []
    for ledger_name in sorted(grouped.keys(), key=lambda s: s.lower()):
        row = grouped[ledger_name]
        mapped_tag = normalized_mapping.get(_normalize_ledger_key(ledger_name))
        suggested_tag = row.get("suggested_tag")
        effective_tag = mapped_tag or suggested_tag
        source = "mapped" if mapped_tag else ("suggested" if suggested_tag else "unmapped")
        tax_types = sorted(list(row.get("tax_types") or []))
        voucher_count = int(row.get("voucher_count") or 0)
        items.append(
            LedgerTaxMappingItem(
                ledger_name=ledger_name,
                tax_types=tax_types,
                voucher_count=voucher_count,
                parent=row.get("parent") if isinstance(row.get("parent"), str) else None,
                primary_group=row.get("primary_group") if isinstance(row.get("primary_group"), str) else None,
                mapped_tag=mapped_tag,
                suggested_tag=suggested_tag if isinstance(suggested_tag, str) else None,
                effective_tag=effective_tag if isinstance(effective_tag, str) else None,
                source=source,
            )
        )

    return LedgerTaxMappingOut(
        company_id=company_id,
        tags=LEDGER_TAX_TAGS,
        items=items,
        updated_at=company.updated_at,
    )


@router.put("/{company_id}/ledger-tax-mapping", response_model=LedgerTaxMappingOut)
def update_ledger_tax_mapping(
    company_id: int,
    req: LedgerTaxMappingUpdate,
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    workspace = _resolve_user_workspace(db, request, current_user)
    company = db.query(Company).filter(Company.id == company_id).first()
    if not company:
        raise HTTPException(status_code=404, detail="Company not found")
    _assert_company_in_workspace(company, workspace.id)

    cleaned: Dict[str, str] = {}
    for key, value in (req.mapping or {}).items():
        if not isinstance(key, str):
            continue
        ledger_name = key.strip()
        if not ledger_name:
            continue
        tag = _normalize_ledger_tax_tag(value if isinstance(value, str) else None)
        if not tag:
            continue
        cleaned[ledger_name] = tag

    company.ledger_tax_tag_map = cleaned or None
    db.commit()
    db.refresh(company)
    return ledger_tax_mapping(
        company_id=company_id,
        request=request,
        db=db,
        current_user=current_user,
    )

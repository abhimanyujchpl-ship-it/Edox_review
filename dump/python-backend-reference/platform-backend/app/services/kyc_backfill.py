from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from sqlalchemy import func
from sqlalchemy.orm import Session

from app.models.company import Company
from app.models.kyc import KycParty
from app.models.masters import LedgerMaster
from app.models.voucher import VoucherHeader
from app.services.kyc_party import party_is_blocked, party_review_links, seed_kyc_party


@dataclass
class KycBackfillResult:
    entity_id: int
    sources: list[str]
    ledgers_scanned: int = 0
    vouchers_scanned: int = 0
    seeded_count: int = 0
    created_count: int = 0
    blocked_count: int = 0
    review_links: list[dict[str, str]] = field(default_factory=list)


def _normalize_key(value: Any) -> str:
    return " ".join(str(value or "").strip().lower().split())


def _party_type_from_group(value: Any) -> str | None:
    group_key = _normalize_key(value)
    if group_key in {"sundry creditors", "creditors", "trade creditors", "supplier", "suppliers"}:
        return "vendor"
    if group_key in {"sundry debtors", "debtors", "trade debtors", "customer", "customers"}:
        return "customer"
    return None


def _voucher_category(company: Company, voucher_type: Any) -> str:
    voucher_type_text = str(voucher_type or "").strip()
    if not voucher_type_text:
        return ""
    raw_map = company.voucher_type_category_map or {}
    if isinstance(raw_map, dict):
        direct = raw_map.get(voucher_type_text) or raw_map.get(voucher_type_text.lower())
        if direct:
            return str(direct).strip().lower()
        normalized = _normalize_key(voucher_type_text)
        for key, value in raw_map.items():
            if _normalize_key(key) == normalized:
                return str(value or "").strip().lower()
    text = _normalize_key(voucher_type_text)
    if "purchase" in text or "debit note" in text:
        return "purchase"
    if "sale" in text or "sales" in text or "credit note" in text:
        return "sales"
    return ""


def _party_type_from_voucher(company: Company, voucher_type: Any) -> str | None:
    category = _voucher_category(company, voucher_type)
    if category in {"purchase", "purchases", "expense", "expenses"}:
        return "vendor"
    if category in {"sales", "sale", "income", "revenue"}:
        return "customer"
    return None


def _ledger_meta_by_name(db: Session, company_id: int) -> dict[str, dict[str, Any]]:
    rows = db.query(LedgerMaster).filter(LedgerMaster.company_id == int(company_id)).all()
    output: dict[str, dict[str, Any]] = {}
    for row in rows:
        key = _normalize_key(row.name)
        if not key:
            continue
        output[key] = {
            "gstin": row.gstin,
            "pan": row.pan,
            "state": row.state,
            "address": row.address,
            "email": row.email,
            "contact": row.contact,
            "party_type": _party_type_from_group(row.primary_group or row.parent),
            "parent": row.parent,
            "primary_group": row.primary_group,
        }
    return output


def backfill_kyc_parties(
    db: Session,
    *,
    company: Company,
    sources: list[str] | None = None,
    max_vouchers: int = 10000,
) -> KycBackfillResult:
    workspace_id = int(company.workspace_id or 0)
    if not workspace_id:
        return KycBackfillResult(entity_id=int(company.id), sources=[])

    requested_sources = [str(source or "").strip().lower() for source in (sources or ["ledgers", "vouchers"])]
    requested_sources = [source for source in requested_sources if source in {"ledgers", "vouchers"}]
    if not requested_sources:
        requested_sources = ["ledgers", "vouchers"]

    before_count = db.query(func.count(KycParty.id)).filter(KycParty.entity_id == int(company.id)).scalar() or 0
    seeded_rows: list[KycParty] = []
    seen: set[tuple[str, str, str, str]] = set()
    result = KycBackfillResult(entity_id=int(company.id), sources=requested_sources)
    ledger_meta = _ledger_meta_by_name(db, int(company.id))

    def seed_once(
        *,
        party_type: str | None,
        name: Any,
        gstin: Any = None,
        pan: Any = None,
        state: Any = None,
        address: Any = None,
        email: Any = None,
        mobile: Any = None,
        source_reference: Any = None,
        last_transaction_date=None,
        extra_details: dict[str, Any] | None = None,
    ) -> None:
        if not party_type:
            return
        key = (
            party_type,
            _normalize_key(name),
            str(gstin or "").strip().upper(),
            str(pan or "").strip().upper(),
        )
        if not any(key[1:]) or key in seen:
            return
        seen.add(key)
        row = seed_kyc_party(
            db,
            workspace_id=workspace_id,
            entity_id=int(company.id),
            party_type=party_type,
            legal_name=name or gstin or pan,
            gstin=gstin,
            pan=pan,
            state=state,
            address=address,
            email=email,
            mobile=mobile,
            source="tally_connector",
            source_reference=source_reference,
            last_transaction_date=last_transaction_date,
            extra_details=extra_details,
        )
        if row is not None:
            seeded_rows.append(row)

    if "ledgers" in requested_sources:
        ledgers = db.query(LedgerMaster).filter(LedgerMaster.company_id == int(company.id)).all()
        result.ledgers_scanned = len(ledgers)
        for ledger in ledgers:
            party_type = _party_type_from_group(ledger.primary_group or ledger.parent)
            seed_once(
                party_type=party_type,
                name=ledger.name,
                gstin=ledger.gstin,
                pan=ledger.pan,
                state=ledger.state,
                address=ledger.address,
                email=ledger.email,
                mobile=ledger.contact,
                source_reference=f"ledger:{ledger.name or ''}"[:255],
                extra_details={
                    "source_module": "kyc_backfill",
                    "backfill_source": "ledger_master",
                    "ledger_parent": ledger.parent,
                    "ledger_primary_group": ledger.primary_group,
                },
            )

    if "vouchers" in requested_sources:
        voucher_query = (
            db.query(VoucherHeader)
            .filter(VoucherHeader.company_id == int(company.id))
            .filter(VoucherHeader.party_name.isnot(None) | VoucherHeader.party_gstin.isnot(None))
            .filter(VoucherHeader.is_cancelled.is_(False))
            .filter(VoucherHeader.is_optional.is_(False))
            .order_by(VoucherHeader.voucher_date.desc(), VoucherHeader.id.desc())
        )
        if max_vouchers > 0:
            voucher_query = voucher_query.limit(max_vouchers)
        vouchers = voucher_query.all()
        result.vouchers_scanned = len(vouchers)
        for voucher in vouchers:
            meta = ledger_meta.get(_normalize_key(voucher.party_name), {})
            party_type = meta.get("party_type") or _party_type_from_voucher(company, voucher.voucher_type)
            seed_once(
                party_type=party_type,
                name=voucher.party_name or voucher.party_gstin,
                gstin=voucher.party_gstin or meta.get("gstin"),
                pan=meta.get("pan"),
                state=voucher.place_of_supply or meta.get("state"),
                address=voucher.bill_to_address or meta.get("address"),
                email=meta.get("email"),
                mobile=meta.get("contact"),
                source_reference=f"voucher:{voucher.voucher_number or voucher.tally_guid or voucher.id}"[:255],
                last_transaction_date=voucher.voucher_date,
                extra_details={
                    "source_module": "kyc_backfill",
                    "backfill_source": "voucher_header",
                    "voucher_id": voucher.id,
                    "voucher_type": voucher.voucher_type,
                    "ledger_parent": meta.get("parent"),
                    "ledger_primary_group": meta.get("primary_group"),
                },
            )

    db.commit()
    for row in seeded_rows:
        db.refresh(row)

    after_count = db.query(func.count(KycParty.id)).filter(KycParty.entity_id == int(company.id)).scalar() or 0
    blocked_rows = [row for row in seeded_rows if party_is_blocked(row)]
    result.seeded_count = len(seeded_rows)
    result.created_count = max(0, int(after_count) - int(before_count))
    result.blocked_count = len(blocked_rows)
    result.review_links = party_review_links(blocked_rows)
    return result

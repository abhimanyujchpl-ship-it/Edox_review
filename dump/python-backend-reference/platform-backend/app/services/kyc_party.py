from __future__ import annotations

import re
from datetime import date, datetime, timezone
from typing import Any, Iterable, Literal
from urllib.parse import urlencode

from fastapi import HTTPException
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.models.kyc import KycParty

PartyType = Literal["vendor", "customer"]

IMPORT_SOURCES = {
    "imported",
    "tally_connector",
    "gstr1",
    "gstr2b",
    "tds_consol",
    "tds_traces",
    "purchase_import",
    "sales_import",
    "tds_master",
}

GSTIN_RE = re.compile(r"^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][A-Z0-9]Z[A-Z0-9]$")
PAN_RE = re.compile(r"^[A-Z]{5}[0-9]{4}[A-Z]$")
TAN_RE = re.compile(r"^[A-Z]{4}[0-9]{5}[A-Z]$")

GST_STATE_BY_CODE = {
    "01": "Jammu & Kashmir",
    "02": "Himachal Pradesh",
    "03": "Punjab",
    "04": "Chandigarh",
    "05": "Uttarakhand",
    "06": "Haryana",
    "07": "Delhi",
    "08": "Rajasthan",
    "09": "Uttar Pradesh",
    "10": "Bihar",
    "11": "Sikkim",
    "12": "Arunachal Pradesh",
    "13": "Nagaland",
    "14": "Manipur",
    "15": "Mizoram",
    "16": "Tripura",
    "17": "Meghalaya",
    "18": "Assam",
    "19": "West Bengal",
    "20": "Jharkhand",
    "21": "Odisha",
    "22": "Chhattisgarh",
    "23": "Madhya Pradesh",
    "24": "Gujarat",
    "26": "Dadra & Nagar Haveli and Daman & Diu",
    "27": "Maharashtra",
    "28": "Andhra Pradesh",
    "29": "Karnataka",
    "30": "Goa",
    "31": "Lakshadweep",
    "32": "Kerala",
    "33": "Tamil Nadu",
    "34": "Puducherry",
    "35": "Andaman & Nicobar Islands",
    "36": "Telangana",
    "37": "Andhra Pradesh",
    "38": "Ladakh",
    "96": "Other Country",
    "97": "Other Territory",
}


def clean_text(value: Any, max_len: int | None = None) -> str | None:
    if value is None:
        return None
    text = str(value).strip()
    if not text:
        return None
    return text[:max_len] if max_len else text


def normalize_party_type(value: str | None) -> PartyType:
    normalized = (value or "").strip().lower()
    if normalized in {"vendor", "supplier", "deductee"}:
        return "vendor"
    if normalized in {"customer", "client"}:
        return "customer"
    raise HTTPException(status_code=422, detail="Party type must be vendor or customer.")


def normalize_gstin(value: Any) -> str | None:
    text = clean_text(value, 20)
    if not text:
        return None
    normalized = re.sub(r"\s+", "", text).upper()
    if not GSTIN_RE.match(normalized):
        return None
    return normalized


def normalize_pan(value: Any) -> str | None:
    text = clean_text(value, 15)
    if not text:
        return None
    normalized = re.sub(r"\s+", "", text).upper()
    if not PAN_RE.match(normalized):
        return None
    return normalized


def normalize_tan(value: Any) -> str | None:
    text = clean_text(value, 15)
    if not text:
        return None
    normalized = re.sub(r"\s+", "", text).upper()
    if not TAN_RE.match(normalized):
        return None
    return normalized


def state_from_gstin(gstin: str | None) -> str | None:
    if not gstin or len(gstin) < 2:
        return None
    return GST_STATE_BY_CODE.get(gstin[:2])


def party_is_non_party(row: KycParty) -> bool:
    return bool(getattr(row, "is_non_party", False))


def party_is_non_gst(row: KycParty) -> bool:
    return bool(getattr(row, "is_non_gst", False))


def party_missing_fields(row: KycParty) -> list[str]:
    missing: list[str] = []
    if not clean_text(row.legal_name):
        missing.append("name")
    special_party = party_is_non_party(row) or party_is_non_gst(row)
    if not special_party and not clean_text(row.gstin) and not clean_text(row.pan):
        missing.append("GSTIN or PAN")
    if not special_party and not clean_text(row.state):
        missing.append("state")
    return missing


def is_import_source(source: str | None) -> bool:
    normalized = (source or "").strip().lower().replace("-", "_")
    return normalized in IMPORT_SOURCES and normalized != "manual"


def party_status(row: KycParty) -> str:
    if not row.is_active:
        return "inactive"
    missing = party_missing_fields(row)
    if missing:
        return "incomplete"
    if is_import_source(row.source) and row.reviewed_at is None:
        return "needs_review"
    return "complete"


def party_is_blocked(row: KycParty) -> bool:
    return party_status(row) == "incomplete"


def party_block_payload(row: KycParty, *, reference: str | None = None) -> dict[str, Any]:
    status = party_status(row)
    return {
        "id": row.id,
        "entity_id": row.entity_id,
        "party_type": row.party_type,
        "legal_name": row.legal_name,
        "gstin": row.gstin,
        "pan": row.pan,
        "is_non_party": party_is_non_party(row),
        "is_non_gst": party_is_non_gst(row),
        "status": status,
        "missing_fields": party_missing_fields(row),
        "source": row.source,
        "source_reference": reference or row.source_reference,
        "review_url": party_review_url(row, search=True),
    }


def party_review_url(row: KycParty, *, search: bool = False) -> str:
    route = "customers" if row.party_type == "customer" else "vendors"
    params: dict[str, str] = {
        "entity_id": str(row.entity_id),
        "status": "blocked",
    }
    if search:
        search_value = clean_text(row.legal_name) or clean_text(row.gstin) or clean_text(row.pan)
        if search_value:
            params["search"] = search_value
    return f"/module/kyc/{route}?{urlencode(params)}"


def party_review_links(parties: Iterable[KycParty]) -> list[dict[str, str]]:
    links: list[dict[str, str]] = []
    seen: set[tuple[int, str]] = set()
    for row in parties:
        key = (int(row.entity_id), str(row.party_type or "vendor"))
        if key in seen:
            continue
        seen.add(key)
        route = "customers" if row.party_type == "customer" else "vendors"
        label = "Review customer KYC" if row.party_type == "customer" else "Review vendor KYC"
        url = f"/module/kyc/{route}?{urlencode({'entity_id': str(row.entity_id), 'status': 'blocked'})}"
        links.append({"label": label, "url": url})
    return links


def _find_existing_party(
    db: Session,
    *,
    entity_id: int,
    party_type: PartyType,
    legal_name: str | None,
    gstin: str | None,
    pan: str | None,
) -> KycParty | None:
    base = db.query(KycParty).filter(KycParty.entity_id == entity_id, KycParty.party_type == party_type)
    if gstin:
        row = base.filter(func.upper(KycParty.gstin) == gstin).order_by(KycParty.id.desc()).first()
        if row:
            return row
    if pan:
        row = base.filter(func.upper(KycParty.pan) == pan, KycParty.gstin.is_(None)).order_by(KycParty.id.desc()).first()
        if row:
            return row
    if legal_name:
        row = (
            base.filter(func.lower(func.trim(KycParty.legal_name)) == legal_name.strip().lower())
            .order_by(KycParty.id.desc())
            .first()
        )
        if row:
            return row
    return None


def seed_kyc_party(
    db: Session,
    *,
    workspace_id: int,
    entity_id: int,
    party_type: str,
    legal_name: Any,
    gstin: Any = None,
    pan: Any = None,
    tan: Any = None,
    state: Any = None,
    address: Any = None,
    email: Any = None,
    mobile: Any = None,
    contact_person: Any = None,
    source: str = "imported",
    source_reference: Any = None,
    last_transaction_date: date | None = None,
    extra_details: dict[str, Any] | None = None,
    reviewed: bool = False,
    is_non_party: bool = False,
    is_non_gst: bool = False,
) -> KycParty | None:
    normalized_type = normalize_party_type(party_type)
    name = clean_text(legal_name, 255)
    normalized_gstin = normalize_gstin(gstin)
    normalized_pan = normalize_pan(pan)
    if normalized_gstin and not normalized_pan:
        normalized_pan = normalized_gstin[2:12]
    normalized_tan = normalize_tan(tan)
    normalized_state = clean_text(state, 100) or state_from_gstin(normalized_gstin)
    if not any((name, normalized_gstin, normalized_pan)):
        return None

    row = _find_existing_party(
        db,
        entity_id=entity_id,
        party_type=normalized_type,
        legal_name=name,
        gstin=normalized_gstin,
        pan=normalized_pan,
    )
    now = datetime.now(timezone.utc)
    normalized_source = (source or "imported").strip().lower().replace("-", "_")
    if row is None:
        row = KycParty(
            workspace_id=workspace_id,
            entity_id=entity_id,
            party_type=normalized_type,
            legal_name=name or normalized_gstin or normalized_pan or "Unknown party",
            trade_name=None,
            gstin=normalized_gstin,
            pan=normalized_pan,
            tan=normalized_tan,
            state=normalized_state,
            address=clean_text(address),
            email=clean_text(email, 255),
            mobile=clean_text(mobile, 40),
            contact_person=clean_text(contact_person, 255),
            is_non_party=bool(is_non_party),
            is_non_gst=bool(is_non_gst),
            source=normalized_source,
            source_reference=clean_text(source_reference, 255),
            last_transaction_date=last_transaction_date,
            reviewed_at=(now if reviewed and not is_import_source(normalized_source) else None),
            is_active=True,
            extra_details=extra_details or {},
        )
        db.add(row)
        db.flush()
        return row

    changed = False
    for field, value in (
        ("legal_name", name),
        ("gstin", normalized_gstin),
        ("pan", normalized_pan),
        ("tan", normalized_tan),
        ("state", normalized_state),
        ("address", clean_text(address)),
        ("email", clean_text(email, 255)),
        ("mobile", clean_text(mobile, 40)),
        ("contact_person", clean_text(contact_person, 255)),
    ):
        if value and not clean_text(getattr(row, field, None)):
            setattr(row, field, value)
            changed = True
    if normalized_source and not clean_text(row.source):
        row.source = normalized_source
        changed = True
    if bool(is_non_party) and not bool(getattr(row, "is_non_party", False)):
        row.is_non_party = True
        changed = True
    if bool(is_non_gst) and not bool(getattr(row, "is_non_gst", False)):
        row.is_non_gst = True
        changed = True
    if source_reference and not clean_text(row.source_reference):
        row.source_reference = clean_text(source_reference, 255)
        changed = True
    if last_transaction_date and (not row.last_transaction_date or last_transaction_date > row.last_transaction_date):
        row.last_transaction_date = last_transaction_date
        changed = True
    if extra_details:
        merged = dict(row.extra_details or {})
        for key, value in extra_details.items():
            if value not in (None, "") and key not in merged:
                merged[key] = value
        if merged != (row.extra_details or {}):
            row.extra_details = merged
            changed = True
    if changed:
        db.add(row)
        db.flush()
    return row


def seed_kyc_parties(
    db: Session,
    *,
    workspace_id: int,
    entity_id: int,
    parties: Iterable[dict[str, Any]],
) -> list[KycParty]:
    rows: list[KycParty] = []
    for item in parties:
        row = seed_kyc_party(db, workspace_id=workspace_id, entity_id=entity_id, **item)
        if row is not None:
            rows.append(row)
    db.commit()
    return rows


def assert_kyc_parties_usable(
    db: Session,
    *,
    usage_label: str,
    parties: Iterable[KycParty],
    max_examples: int = 10,
) -> None:
    party_rows = []
    seen_keys: set[tuple[Any, ...]] = set()
    for row in parties:
        key = (
            "id",
            int(row.id),
        ) if getattr(row, "id", None) else (
            int(row.entity_id),
            str(row.party_type or ""),
            str(row.legal_name or "").strip().lower(),
            str(row.gstin or "").strip().upper(),
            str(row.pan or "").strip().upper(),
        )
        if key in seen_keys:
            continue
        seen_keys.add(key)
        party_rows.append(row)
    blocked_rows = [row for row in party_rows if party_is_blocked(row)]
    blocked = [party_block_payload(row) for row in blocked_rows]
    if not blocked:
        return
    raise HTTPException(
        status_code=409,
        detail={
            "code": "kyc_party_blocked",
            "message": f"{usage_label} is blocked until KYC is completed for {len(blocked)} party record(s).",
            "blocked_count": len(blocked),
            "blocked_parties": blocked[:max_examples],
            "review_links": party_review_links(blocked_rows),
        },
    )

from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
import json
import re
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from sqlalchemy import func, text
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.license_access import resolve_requested_workspace_id, resolve_user_workspace
from app.core.permissions import can_access_entity_id
from app.core.security import LocalAuthUser, get_current_user
from app.models.company import Company
from app.models.kyc import KycContact, KycParty, KycRegistration
from app.models.tenancy import EntityGstin, TenantGroup, WorkspaceLicense
from app.schemas.kyc import (
    KycBackfillOut,
    KycContactCreate,
    KycContactOut,
    KycContactUpdate,
    KycEntityOut,
    KycOverviewOut,
    KycPartyCreate,
    KycPartyOut,
    KycPartyUpdate,
    KycRegistrationCreate,
    KycRegistrationOut,
    KycRegistrationUpdate,
    KycTeamMemberOut,
)
from app.services.kyc_backfill import backfill_kyc_parties
from app.services.kyc_party import (
    is_import_source as _shared_is_import_source,
    party_is_blocked as _shared_party_is_blocked,
    party_missing_fields as _shared_party_missing_fields,
    party_status as _shared_party_status,
)

router = APIRouter(prefix="/api/kyc", tags=["KYC"])

PAN_RE = re.compile(r"^[A-Z]{5}[0-9]{4}[A-Z]$")
GSTIN_RE = re.compile(r"^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][A-Z0-9]Z[A-Z0-9]$")
TAN_RE = re.compile(r"^[A-Z]{4}[0-9]{5}[A-Z]$")
IFSC_RE = re.compile(r"^[A-Z]{4}0[A-Z0-9]{6}$")

REGISTRATION_TYPE_LABELS = {
    "gst": "GST",
    "mca": "MCA / Company Law",
    "dsc": "Registered DSC",
    "key_person": "Key Person",
    "pan": "PAN",
    "tan": "TAN",
    "esi": "ESI",
    "pf": "PF",
    "pt": "Professional Tax",
    "income_tax": "Income Tax",
    "shops_establishment": "Shops & Establishments",
    "business_place": "Business Place",
}
SINGLE_REGISTRATION_TYPES = {"mca", "pan", "tan", "income_tax"}
MASTER_SYNC_TYPES = {"gst", "pan"}
PARTY_TYPES = {"vendor", "customer"}
CONTACT_TYPES = {"vendor", "customer", "internal", "other"}
IMPORT_SOURCES = {
    "import",
    "sales",
    "purchases",
    "itc",
    "gstr1",
    "gstr2b",
    "tds_consol",
    "books",
    "gst",
}


def _clean_text(value: Any, *, uppercase: bool = False, max_len: int | None = None) -> str | None:
    if value is None:
        return None
    text_value = str(value).strip()
    if not text_value:
        return None
    if uppercase:
        text_value = text_value.upper()
    if max_len is not None:
        text_value = text_value[:max_len]
    return text_value


def _clean_registration_type(value: str) -> str:
    normalized = (value or "").strip().lower().replace("-", "_").replace(" ", "_")
    if normalized not in REGISTRATION_TYPE_LABELS:
        raise HTTPException(status_code=422, detail="Invalid registration type.")
    return normalized


def _clean_party_type(value: str) -> str:
    normalized = (value or "").strip().lower()
    if normalized not in PARTY_TYPES:
        raise HTTPException(status_code=422, detail="party_type must be vendor or customer.")
    return normalized


def _clean_contact_type(value: str) -> str:
    normalized = (value or "").strip().lower()
    if normalized not in CONTACT_TYPES:
        raise HTTPException(status_code=422, detail="Invalid contact type.")
    return normalized


def _validate_pan(value: str | None) -> str | None:
    pan = _clean_text(value, uppercase=True, max_len=15)
    if pan and not PAN_RE.match(pan):
        raise HTTPException(status_code=422, detail="PAN format is invalid.")
    return pan


def _validate_gstin(value: str | None) -> str | None:
    gstin = _clean_text(value, uppercase=True, max_len=20)
    if gstin and not GSTIN_RE.match(gstin):
        raise HTTPException(status_code=422, detail="GSTIN format is invalid.")
    return gstin


def _validate_tan(value: str | None) -> str | None:
    tan = _clean_text(value, uppercase=True, max_len=15)
    if tan and not TAN_RE.match(tan):
        raise HTTPException(status_code=422, detail="TAN format is invalid.")
    return tan


def _validate_ifsc(value: str | None) -> str | None:
    ifsc = _clean_text(value, uppercase=True, max_len=20)
    if ifsc and not IFSC_RE.match(ifsc):
        raise HTTPException(status_code=422, detail="IFSC format is invalid.")
    return ifsc


def _json_list(value: Any) -> list[dict[str, Any]]:
    if value is None:
        return []
    if not isinstance(value, list):
        raise HTTPException(status_code=422, detail="attachments must be a list.")
    return [item for item in value if isinstance(item, dict)]


def _json_dict(value: Any) -> dict[str, Any]:
    if value is None:
        return {}
    if not isinstance(value, dict):
        raise HTTPException(status_code=422, detail="extra_details must be an object.")
    return value


def _parse_json(value: Any) -> Any:
    if not isinstance(value, str):
        return value
    raw = value.strip()
    if not raw:
        return None
    if not (raw.startswith("{") or raw.startswith("[")):
        return value
    try:
        return json.loads(raw)
    except json.JSONDecodeError:
        return None


def _parse_int_list(value: Any) -> list[int]:
    parsed = _parse_json(value)
    if parsed is None:
        return []
    items = parsed if isinstance(parsed, list) else [parsed]
    output: list[int] = []
    for item in items:
        try:
            numeric = int(item)
        except (TypeError, ValueError):
            continue
        if numeric > 0 and numeric not in output:
            output.append(numeric)
    return output


def _parse_str_list(value: Any) -> list[str]:
    parsed = _parse_json(value)
    if parsed is None:
        return []
    if isinstance(parsed, dict):
        items = [key for key, enabled in parsed.items() if enabled]
    elif isinstance(parsed, list):
        items = parsed
    else:
        items = [part.strip() for part in str(parsed).split(",")]
    output: list[str] = []
    for item in items:
        key = str(item or "").strip().lower().replace("-", "_")
        if key and key not in output:
            output.append(key)
    return output


def _resolve_workspace(
    db: Session,
    request: Request,
    current_user: LocalAuthUser,
    explicit_workspace_id: int | None = None,
) -> WorkspaceLicense:
    try:
        return resolve_user_workspace(
            db=db,
            user_id=current_user.id,
            request=request,
            explicit_workspace_id=explicit_workspace_id,
        )
    except HTTPException as exc:
        if exc.status_code != status.HTTP_403_FORBIDDEN:
            raise
        requested_workspace_id = resolve_requested_workspace_id(request, explicit_workspace_id)
        fallback_workspace_id = requested_workspace_id or current_user.workspace_id or current_user.license_id
        if not fallback_workspace_id:
            raise
        if current_user.workspace_id and requested_workspace_id and int(requested_workspace_id) != int(current_user.workspace_id):
            raise
        workspace = db.query(WorkspaceLicense).filter(WorkspaceLicense.id == int(fallback_workspace_id)).first()
        if not workspace:
            raise
        return workspace


def _resolve_entity(
    db: Session,
    request: Request,
    current_user: LocalAuthUser,
    entity_id: int,
) -> tuple[WorkspaceLicense, Company]:
    workspace = _resolve_workspace(db, request, current_user)
    entity = db.query(Company).filter(Company.id == int(entity_id)).first()
    if not entity or entity.workspace_id != workspace.id:
        raise HTTPException(status_code=404, detail="Entity not found in selected license.")
    if not can_access_entity_id(current_user, entity.id):
        raise HTTPException(status_code=403, detail="You do not have access to this entity.")
    return workspace, entity


def _entity_out(entity: Company, group_name: str | None = None) -> KycEntityOut:
    return KycEntityOut(
        id=entity.id,
        workspace_id=entity.workspace_id,
        display_name=entity.display_name,
        entity_code=entity.entity_code,
        group_name=group_name,
        pan=entity.pan,
        gstin=entity.gstin,
        is_active=bool(entity.is_active),
    )


def _registration_missing_fields(row: KycRegistration) -> list[str]:
    reg_type = _clean_registration_type(row.registration_type)
    missing: list[str] = []
    if reg_type in {"key_person", "dsc"}:
        if not _clean_text(row.display_name):
            missing.append("name")
    elif reg_type == "income_tax":
        if not _clean_text(row.registration_number) and not _clean_text(row.login_id):
            missing.append("registration number or login ID")
    else:
        if not _clean_text(row.registration_number):
            missing.append("registration number")
    return missing


def _registration_status(row: KycRegistration) -> str:
    if not row.is_active:
        return "inactive"
    today = date.today()
    if row.expiry_date and row.expiry_date < today:
        return "expired"
    if _registration_missing_fields(row):
        return "incomplete"
    return "active"


def _party_missing_fields(row: KycParty) -> list[str]:
    return _shared_party_missing_fields(row)


def _is_import_source(source: str | None) -> bool:
    return _shared_is_import_source(source)


def _party_status(row: KycParty) -> str:
    return _shared_party_status(row)


def _party_is_blocked(row: KycParty) -> bool:
    return _shared_party_is_blocked(row)


def _registration_out(row: KycRegistration) -> KycRegistrationOut:
    return KycRegistrationOut.model_validate(row).model_copy(
        update={
            "status": _registration_status(row),
            "missing_fields": _registration_missing_fields(row),
        }
    )


def _party_out(row: KycParty) -> KycPartyOut:
    status_value = _party_status(row)
    return KycPartyOut.model_validate(row).model_copy(
        update={
            "kyc_status": status_value,
            "is_blocked": _party_is_blocked(row),
            "missing_fields": _party_missing_fields(row),
        }
    )


def _contact_out(row: KycContact, party_name: str | None = None) -> KycContactOut:
    return KycContactOut.model_validate(row).model_copy(update={"linked_party_name": party_name})


def _sync_master_registrations(db: Session, workspace: WorkspaceLicense, entity: Company, user_id: int | None = None) -> None:
    changed = False
    existing_keys = {
        (str(row.registration_type or "").lower(), str(row.registration_number or "").upper())
        for row in db.query(KycRegistration.registration_type, KycRegistration.registration_number)
        .filter(KycRegistration.entity_id == entity.id)
        .all()
    }

    gstin_rows = (
        db.query(EntityGstin)
        .filter(EntityGstin.entity_id == entity.id)
        .filter(EntityGstin.is_active.is_(True))
        .order_by(EntityGstin.id.asc())
        .all()
    )
    gstin_payloads: list[dict[str, Any]] = []
    if entity.gstin:
        gstin_payloads.append(
            {
                "gstin": entity.gstin,
                "pan": entity.pan or entity.gstin[2:12],
                "state_name": None,
                "registration_type": None,
            }
        )
    for gstin_row in gstin_rows:
        gstin_payloads.append(
            {
                "gstin": gstin_row.gstin,
                "pan": gstin_row.pan,
                "state_name": gstin_row.state_name,
                "registration_type": gstin_row.registration_type,
            }
        )

    seen_gstins: set[str] = set()
    for payload in gstin_payloads:
        gstin = _validate_gstin(payload.get("gstin"))
        if not gstin or gstin in seen_gstins:
            continue
        seen_gstins.add(gstin)
        key = ("gst", gstin)
        if key in existing_keys:
            continue
        db.add(
            KycRegistration(
                workspace_id=workspace.id,
                entity_id=entity.id,
                registration_type="gst",
                display_name=f"GSTIN {gstin}",
                registration_number=gstin,
                issuing_authority="GSTN",
                is_active=True,
                source="master",
                extra_details={
                    "pan": payload.get("pan"),
                    "state_name": payload.get("state_name"),
                    "registration_type": payload.get("registration_type"),
                },
                created_by=user_id,
                updated_by=user_id,
            )
        )
        changed = True

    pan = _validate_pan(entity.pan)
    if pan and ("pan", pan) not in existing_keys:
        already_has_pan = (
            db.query(KycRegistration.id)
            .filter(KycRegistration.entity_id == entity.id)
            .filter(KycRegistration.registration_type == "pan")
            .first()
        )
        if not already_has_pan:
            db.add(
                KycRegistration(
                    workspace_id=workspace.id,
                    entity_id=entity.id,
                    registration_type="pan",
                    display_name="Entity PAN",
                    registration_number=pan,
                    issuing_authority="Income Tax Department",
                    is_active=True,
                    source="master",
                    created_by=user_id,
                    updated_by=user_id,
                )
            )
            changed = True

    if changed:
        db.commit()


def _assert_registration_allowed(db: Session, entity_id: int, reg_type: str, registration_id: int | None = None) -> None:
    if reg_type not in SINGLE_REGISTRATION_TYPES:
        return
    query = db.query(KycRegistration.id).filter(
        KycRegistration.entity_id == entity_id,
        KycRegistration.registration_type == reg_type,
    )
    if registration_id:
        query = query.filter(KycRegistration.id != registration_id)
    if query.first():
        raise HTTPException(
            status_code=409,
            detail=f"{REGISTRATION_TYPE_LABELS[reg_type]} allows one active KYC record per entity.",
        )


def _assert_party_duplicate(
    db: Session,
    *,
    entity_id: int,
    party_type: str,
    gstin: str | None,
    pan: str | None,
    party_id: int | None = None,
) -> None:
    if gstin:
        query = db.query(KycParty.id).filter(
            KycParty.entity_id == entity_id,
            KycParty.party_type == party_type,
            func.upper(KycParty.gstin) == gstin,
        )
        if party_id:
            query = query.filter(KycParty.id != party_id)
        if query.first():
            raise HTTPException(status_code=409, detail=f"{party_type.title()} already exists with this GSTIN.")
    if pan and not gstin:
        query = db.query(KycParty.id).filter(
            KycParty.entity_id == entity_id,
            KycParty.party_type == party_type,
            func.upper(KycParty.pan) == pan,
            KycParty.gstin.is_(None),
        )
        if party_id:
            query = query.filter(KycParty.id != party_id)
        if query.first():
            raise HTTPException(status_code=409, detail=f"{party_type.title()} already exists with this PAN.")


def _assert_linked_party(db: Session, entity_id: int, party_id: int | None, contact_type: str | None = None) -> None:
    if party_id is None:
        return
    party = db.query(KycParty).filter(KycParty.id == int(party_id), KycParty.entity_id == entity_id).first()
    if not party:
        raise HTTPException(status_code=404, detail="Linked party not found for this entity.")
    if contact_type in {"vendor", "customer"} and party.party_type != contact_type:
        raise HTTPException(status_code=422, detail="Linked party type does not match contact type.")


@router.get("/entities", response_model=list[KycEntityOut])
def list_kyc_entities(
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> list[KycEntityOut]:
    workspace = _resolve_workspace(db, request, current_user)
    rows = (
        db.query(Company, TenantGroup.name)
        .outerjoin(TenantGroup, TenantGroup.id == Company.group_id)
        .filter(Company.workspace_id == workspace.id)
        .order_by(func.lower(Company.display_name).asc(), Company.id.asc())
        .all()
    )
    return [_entity_out(entity, group_name) for entity, group_name in rows if can_access_entity_id(current_user, entity.id)]


@router.get("/entities/{entity_id}/overview", response_model=KycOverviewOut)
def get_kyc_overview(
    entity_id: int,
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> KycOverviewOut:
    workspace, entity = _resolve_entity(db, request, current_user, entity_id)
    _sync_master_registrations(db, workspace, entity, current_user.id)

    registrations = db.query(KycRegistration).filter(KycRegistration.entity_id == entity.id).all()
    vendors = db.query(KycParty).filter(KycParty.entity_id == entity.id, KycParty.party_type == "vendor").all()
    customers = db.query(KycParty).filter(KycParty.entity_id == entity.id, KycParty.party_type == "customer").all()
    contacts = db.query(KycContact).filter(KycContact.entity_id == entity.id).all()
    team = _load_team_members(db, workspace.id, entity.id)

    today = date.today()
    expiry_cutoff = today + timedelta(days=30)
    registration_statuses = [_registration_status(row) for row in registrations]
    vendor_statuses = [_party_status(row) for row in vendors]
    customer_statuses = [_party_status(row) for row in customers]

    return KycOverviewOut(
        entity=_entity_out(entity),
        registrations={
            "total": len(registrations),
            "active": registration_statuses.count("active"),
            "incomplete": registration_statuses.count("incomplete"),
            "expired": registration_statuses.count("expired"),
            "upcoming_expiry": len([row for row in registrations if row.expiry_date and today <= row.expiry_date <= expiry_cutoff]),
        },
        vendors={
            "total": len(vendors),
            "complete": vendor_statuses.count("complete"),
            "pending": len([status_value for status_value in vendor_statuses if status_value in {"needs_review", "incomplete"}]),
            "blocked": len([row for row in vendors if _party_is_blocked(row)]),
        },
        customers={
            "total": len(customers),
            "complete": customer_statuses.count("complete"),
            "pending": len([status_value for status_value in customer_statuses if status_value in {"needs_review", "incomplete"}]),
            "blocked": len([row for row in customers if _party_is_blocked(row)]),
        },
        contacts={
            "total": len(contacts),
            "active": len([row for row in contacts if row.is_active]),
        },
        team={
            "total": len(team),
            "active": len([row for row in team if row.status == "active"]),
        },
    )


@router.post("/entities/{entity_id}/backfill", response_model=KycBackfillOut)
def backfill_entity_kyc(
    entity_id: int,
    sources: list[str] | None = Query(default=None),
    max_vouchers: int = Query(default=10000, ge=0, le=50000),
    request: Request = None,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> KycBackfillOut:
    _workspace, entity = _resolve_entity(db, request, current_user, entity_id)
    result = backfill_kyc_parties(
        db,
        company=entity,
        sources=sources,
        max_vouchers=max_vouchers,
    )
    return KycBackfillOut(**result.__dict__)


@router.get("/registrations", response_model=list[KycRegistrationOut])
def list_registrations(
    entity_id: int = Query(..., gt=0),
    registration_type: str | None = None,
    request: Request = None,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> list[KycRegistrationOut]:
    workspace, entity = _resolve_entity(db, request, current_user, entity_id)
    _sync_master_registrations(db, workspace, entity, current_user.id)
    query = db.query(KycRegistration).filter(KycRegistration.entity_id == entity.id)
    if registration_type:
        query = query.filter(KycRegistration.registration_type == _clean_registration_type(registration_type))
    rows = query.order_by(KycRegistration.registration_type.asc(), KycRegistration.id.asc()).all()
    return [_registration_out(row) for row in rows]


@router.post("/registrations", response_model=KycRegistrationOut, status_code=status.HTTP_201_CREATED)
def create_registration(
    payload: KycRegistrationCreate,
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> KycRegistrationOut:
    workspace, entity = _resolve_entity(db, request, current_user, payload.entity_id)
    reg_type = _clean_registration_type(payload.registration_type)
    _assert_registration_allowed(db, entity.id, reg_type)
    registration_number = _clean_text(payload.registration_number, uppercase=reg_type in {"gst", "pan", "tan"}, max_len=120)
    if reg_type == "gst":
        registration_number = _validate_gstin(registration_number)
    elif reg_type == "pan":
        registration_number = _validate_pan(registration_number)
    elif reg_type == "tan":
        registration_number = _validate_tan(registration_number)

    row = KycRegistration(
        workspace_id=workspace.id,
        entity_id=entity.id,
        registration_type=reg_type,
        display_name=_clean_text(payload.display_name, max_len=255),
        registration_number=registration_number,
        issuing_authority=_clean_text(payload.issuing_authority, max_len=255),
        login_id=_clean_text(payload.login_id, max_len=255),
        effective_date=payload.effective_date,
        expiry_date=payload.expiry_date,
        is_active=bool(payload.is_active),
        remarks=_clean_text(payload.remarks),
        attachments=_json_list(payload.attachments),
        extra_details=_json_dict(payload.extra_details),
        source="manual",
        created_by=current_user.id,
        updated_by=current_user.id,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return _registration_out(row)


@router.put("/registrations/{registration_id}", response_model=KycRegistrationOut)
def update_registration(
    registration_id: int,
    payload: KycRegistrationUpdate,
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> KycRegistrationOut:
    row = db.query(KycRegistration).filter(KycRegistration.id == int(registration_id)).first()
    if not row:
        raise HTTPException(status_code=404, detail="Registration not found.")
    _resolve_entity(db, request, current_user, row.entity_id)
    reg_type = _clean_registration_type(row.registration_type)
    _assert_registration_allowed(db, row.entity_id, reg_type, row.id)
    data = payload.model_dump(exclude_unset=True)
    if "registration_number" in data:
        value = _clean_text(data["registration_number"], uppercase=reg_type in {"gst", "pan", "tan"}, max_len=120)
        if reg_type == "gst":
            value = _validate_gstin(value)
        elif reg_type == "pan":
            value = _validate_pan(value)
        elif reg_type == "tan":
            value = _validate_tan(value)
        row.registration_number = value
    for field in ("display_name", "issuing_authority", "login_id", "remarks"):
        if field in data:
            setattr(row, field, _clean_text(data[field], max_len=255 if field != "remarks" else None))
    for field in ("effective_date", "expiry_date", "is_active"):
        if field in data:
            setattr(row, field, data[field])
    if "attachments" in data:
        row.attachments = _json_list(data["attachments"])
    if "extra_details" in data:
        row.extra_details = _json_dict(data["extra_details"])
    row.updated_by = current_user.id
    db.add(row)
    db.commit()
    db.refresh(row)
    return _registration_out(row)


@router.delete(
    "/registrations/{registration_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    response_class=Response,
    response_model=None,
)
def delete_registration(
    registration_id: int,
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> None:
    row = db.query(KycRegistration).filter(KycRegistration.id == int(registration_id)).first()
    if not row:
        raise HTTPException(status_code=404, detail="Registration not found.")
    _resolve_entity(db, request, current_user, row.entity_id)
    if row.source in MASTER_SYNC_TYPES or row.source == "master":
        row.is_active = False
        row.updated_by = current_user.id
        db.add(row)
    else:
        db.delete(row)
    db.commit()


@router.get("/parties", response_model=list[KycPartyOut])
def list_parties(
    entity_id: int = Query(..., gt=0),
    party_type: str = Query(...),
    status_filter: str | None = Query(default=None, alias="status"),
    source: str | None = None,
    search: str | None = None,
    request: Request = None,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> list[KycPartyOut]:
    _workspace, entity = _resolve_entity(db, request, current_user, entity_id)
    normalized_party_type = _clean_party_type(party_type)
    query = db.query(KycParty).filter(KycParty.entity_id == entity.id, KycParty.party_type == normalized_party_type)
    if source:
        query = query.filter(func.lower(KycParty.source) == source.strip().lower())
    if search:
        like = f"%{search.strip().lower()}%"
        query = query.filter(
            func.lower(KycParty.legal_name).like(like)
            | func.lower(KycParty.trade_name).like(like)
            | func.lower(KycParty.gstin).like(like)
            | func.lower(KycParty.pan).like(like)
            | func.lower(KycParty.email).like(like)
        )
    rows = query.order_by(KycParty.is_active.desc(), func.lower(KycParty.legal_name).asc(), KycParty.id.asc()).all()
    if status_filter:
        wanted = status_filter.strip().lower().replace("-", "_")
        rows = [row for row in rows if _party_status(row) == wanted or ("blocked" == wanted and _party_is_blocked(row))]
    return [_party_out(row) for row in rows]


@router.post("/parties", response_model=KycPartyOut, status_code=status.HTTP_201_CREATED)
def create_party(
    payload: KycPartyCreate,
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> KycPartyOut:
    workspace, entity = _resolve_entity(db, request, current_user, payload.entity_id)
    party_type = _clean_party_type(payload.party_type)
    gstin = _validate_gstin(payload.gstin)
    pan = _validate_pan(payload.pan)
    tan = _validate_tan(payload.tan)
    if gstin and not pan:
        pan = gstin[2:12]
    _assert_party_duplicate(db, entity_id=entity.id, party_type=party_type, gstin=gstin, pan=pan)
    source = _clean_text(payload.source, max_len=60) or "manual"
    source = source.lower().replace("-", "_")
    row = KycParty(
        workspace_id=workspace.id,
        entity_id=entity.id,
        party_type=party_type,
        legal_name=_clean_text(payload.legal_name, max_len=255) or "",
        trade_name=_clean_text(payload.trade_name, max_len=255),
        gstin=gstin,
        pan=pan,
        tan=tan,
        state=_clean_text(payload.state, max_len=100),
        address=_clean_text(payload.address),
        email=_clean_text(payload.email, max_len=255),
        mobile=_clean_text(payload.mobile, max_len=40),
        contact_person=_clean_text(payload.contact_person, max_len=255),
        is_non_party=bool(payload.is_non_party),
        is_non_gst=bool(payload.is_non_gst),
        msme_status=_clean_text(payload.msme_status, max_len=80),
        tds_applicable=bool(payload.tds_applicable),
        gst_status=_clean_text(payload.gst_status, max_len=80),
        bank_name=_clean_text(payload.bank_name, max_len=255),
        bank_account_number=_clean_text(payload.bank_account_number, max_len=80),
        bank_ifsc=_validate_ifsc(payload.bank_ifsc),
        payment_terms=_clean_text(payload.payment_terms, max_len=120),
        credit_terms=_clean_text(payload.credit_terms, max_len=120),
        source=source,
        source_reference=_clean_text(payload.source_reference, max_len=255),
        last_transaction_date=payload.last_transaction_date,
        reviewed_at=datetime.now(timezone.utc) if not _is_import_source(source) else None,
        is_active=bool(payload.is_active),
        remarks=_clean_text(payload.remarks),
        attachments=_json_list(payload.attachments),
        extra_details=_json_dict(payload.extra_details),
        created_by=current_user.id,
        updated_by=current_user.id,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return _party_out(row)


@router.put("/parties/{party_id}", response_model=KycPartyOut)
def update_party(
    party_id: int,
    payload: KycPartyUpdate,
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> KycPartyOut:
    row = db.query(KycParty).filter(KycParty.id == int(party_id)).first()
    if not row:
        raise HTTPException(status_code=404, detail="Party not found.")
    _resolve_entity(db, request, current_user, row.entity_id)
    data = payload.model_dump(exclude_unset=True)
    gstin = _validate_gstin(data["gstin"]) if "gstin" in data else row.gstin
    pan = _validate_pan(data["pan"]) if "pan" in data else row.pan
    if gstin and not pan:
        pan = gstin[2:12]
    _assert_party_duplicate(
        db,
        entity_id=row.entity_id,
        party_type=row.party_type,
        gstin=gstin,
        pan=pan,
        party_id=row.id,
    )

    if "legal_name" in data:
        legal_name = _clean_text(data["legal_name"], max_len=255)
        if not legal_name:
            raise HTTPException(status_code=422, detail="legal_name is required.")
        row.legal_name = legal_name
    for field, max_len in (
        ("trade_name", 255),
        ("state", 100),
        ("email", 255),
        ("mobile", 40),
        ("contact_person", 255),
        ("msme_status", 80),
        ("gst_status", 80),
        ("bank_name", 255),
        ("bank_account_number", 80),
        ("payment_terms", 120),
        ("credit_terms", 120),
        ("source_reference", 255),
    ):
        if field in data:
            setattr(row, field, _clean_text(data[field], max_len=max_len))
    if "gstin" in data:
        row.gstin = gstin
    if "pan" in data or ("gstin" in data and gstin):
        row.pan = pan
    if "tan" in data:
        row.tan = _validate_tan(data["tan"])
    if "is_non_party" in data:
        row.is_non_party = bool(data["is_non_party"])
    if "is_non_gst" in data:
        row.is_non_gst = bool(data["is_non_gst"])
    if "bank_ifsc" in data:
        row.bank_ifsc = _validate_ifsc(data["bank_ifsc"])
    for field in ("address", "remarks"):
        if field in data:
            setattr(row, field, _clean_text(data[field]))
    for field in ("tds_applicable", "last_transaction_date", "is_active"):
        if field in data:
            setattr(row, field, data[field])
    if "attachments" in data:
        row.attachments = _json_list(data["attachments"])
    if "extra_details" in data:
        row.extra_details = _json_dict(data["extra_details"])
    row.reviewed_at = datetime.now(timezone.utc)
    row.updated_by = current_user.id
    db.add(row)
    db.commit()
    db.refresh(row)
    return _party_out(row)


@router.delete(
    "/parties/{party_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    response_class=Response,
    response_model=None,
)
def deactivate_party(
    party_id: int,
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> None:
    row = db.query(KycParty).filter(KycParty.id == int(party_id)).first()
    if not row:
        raise HTTPException(status_code=404, detail="Party not found.")
    _resolve_entity(db, request, current_user, row.entity_id)
    row.is_active = False
    row.updated_by = current_user.id
    db.add(row)
    db.commit()


@router.get("/parties/usage-check")
def check_party_usage(
    entity_id: int = Query(..., gt=0),
    party_type: str = Query(...),
    party_id: int | None = None,
    gstin: str | None = None,
    pan: str | None = None,
    request: Request = None,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    _workspace, entity = _resolve_entity(db, request, current_user, entity_id)
    normalized_party_type = _clean_party_type(party_type)
    query = db.query(KycParty).filter(KycParty.entity_id == entity.id, KycParty.party_type == normalized_party_type)
    if party_id:
        query = query.filter(KycParty.id == int(party_id))
    else:
        normalized_gstin = _validate_gstin(gstin)
        normalized_pan = _validate_pan(pan)
        if normalized_gstin:
            query = query.filter(func.upper(KycParty.gstin) == normalized_gstin)
        elif normalized_pan:
            query = query.filter(func.upper(KycParty.pan) == normalized_pan)
        else:
            raise HTTPException(status_code=422, detail="Provide party_id, GSTIN, or PAN for usage check.")
    row = query.order_by(KycParty.id.desc()).first()
    if not row:
        return {
            "can_use": False,
            "reason": "kyc_not_found",
            "detail": "Party KYC is not available for this entity.",
            "missing_fields": ["party KYC"],
        }
    party_payload = _party_out(row)
    return {
        "can_use": not party_payload.is_blocked and party_payload.is_active,
        "reason": "ok" if not party_payload.is_blocked and party_payload.is_active else party_payload.kyc_status,
        "detail": "Party can be used." if not party_payload.is_blocked and party_payload.is_active else "Party is blocked until KYC is completed.",
        "party": party_payload.model_dump(),
        "missing_fields": party_payload.missing_fields,
    }


@router.get("/contacts", response_model=list[KycContactOut])
def list_contacts(
    entity_id: int = Query(..., gt=0),
    contact_type: str | None = None,
    search: str | None = None,
    request: Request = None,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> list[KycContactOut]:
    _workspace, entity = _resolve_entity(db, request, current_user, entity_id)
    query = db.query(KycContact).filter(KycContact.entity_id == entity.id)
    if contact_type:
        query = query.filter(KycContact.contact_type == _clean_contact_type(contact_type))
    if search:
        like = f"%{search.strip().lower()}%"
        query = query.filter(
            func.lower(KycContact.name).like(like)
            | func.lower(KycContact.email).like(like)
            | func.lower(KycContact.mobile).like(like)
            | func.lower(KycContact.department).like(like)
        )
    rows = query.order_by(KycContact.is_active.desc(), func.lower(KycContact.name).asc(), KycContact.id.asc()).all()
    party_ids = [row.linked_party_id for row in rows if row.linked_party_id]
    party_names = {}
    if party_ids:
        party_names = {
            row.id: row.legal_name
            for row in db.query(KycParty.id, KycParty.legal_name).filter(KycParty.id.in_(party_ids)).all()
        }
    return [_contact_out(row, party_names.get(row.linked_party_id)) for row in rows]


@router.post("/contacts", response_model=KycContactOut, status_code=status.HTTP_201_CREATED)
def create_contact(
    payload: KycContactCreate,
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> KycContactOut:
    workspace, entity = _resolve_entity(db, request, current_user, payload.entity_id)
    contact_type = _clean_contact_type(payload.contact_type)
    _assert_linked_party(db, entity.id, payload.linked_party_id, contact_type)
    row = KycContact(
        workspace_id=workspace.id,
        entity_id=entity.id,
        contact_type=contact_type,
        linked_party_id=payload.linked_party_id,
        linked_user_id=payload.linked_user_id,
        name=_clean_text(payload.name, max_len=255) or "",
        designation=_clean_text(payload.designation, max_len=255),
        department=_clean_text(payload.department, max_len=255),
        mobile=_clean_text(payload.mobile, max_len=40),
        email=_clean_text(payload.email, max_len=255),
        is_active=bool(payload.is_active),
        remarks=_clean_text(payload.remarks),
        extra_details=_json_dict(payload.extra_details),
        created_by=current_user.id,
        updated_by=current_user.id,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return _contact_out(row)


@router.put("/contacts/{contact_id}", response_model=KycContactOut)
def update_contact(
    contact_id: int,
    payload: KycContactUpdate,
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> KycContactOut:
    row = db.query(KycContact).filter(KycContact.id == int(contact_id)).first()
    if not row:
        raise HTTPException(status_code=404, detail="Contact not found.")
    _resolve_entity(db, request, current_user, row.entity_id)
    data = payload.model_dump(exclude_unset=True)
    contact_type = _clean_contact_type(data["contact_type"]) if "contact_type" in data and data["contact_type"] else row.contact_type
    linked_party_id = data["linked_party_id"] if "linked_party_id" in data else row.linked_party_id
    _assert_linked_party(db, row.entity_id, linked_party_id, contact_type)
    if "contact_type" in data and data["contact_type"]:
        row.contact_type = contact_type
    if "name" in data:
        name = _clean_text(data["name"], max_len=255)
        if not name:
            raise HTTPException(status_code=422, detail="name is required.")
        row.name = name
    for field, max_len in (
        ("designation", 255),
        ("department", 255),
        ("mobile", 40),
        ("email", 255),
    ):
        if field in data:
            setattr(row, field, _clean_text(data[field], max_len=max_len))
    for field in ("linked_party_id", "linked_user_id", "is_active"):
        if field in data:
            setattr(row, field, data[field])
    if "remarks" in data:
        row.remarks = _clean_text(data["remarks"])
    if "extra_details" in data:
        row.extra_details = _json_dict(data["extra_details"])
    row.updated_by = current_user.id
    db.add(row)
    db.commit()
    db.refresh(row)
    party_name = None
    if row.linked_party_id:
        party = db.query(KycParty.legal_name).filter(KycParty.id == row.linked_party_id).first()
        party_name = party[0] if party else None
    return _contact_out(row, party_name)


@router.delete(
    "/contacts/{contact_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    response_class=Response,
    response_model=None,
)
def deactivate_contact(
    contact_id: int,
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> None:
    row = db.query(KycContact).filter(KycContact.id == int(contact_id)).first()
    if not row:
        raise HTTPException(status_code=404, detail="Contact not found.")
    _resolve_entity(db, request, current_user, row.entity_id)
    row.is_active = False
    row.updated_by = current_user.id
    db.add(row)
    db.commit()


def _load_team_members(db: Session, workspace_id: int, entity_id: int) -> list[KycTeamMemberOut]:
    direct_rows = db.execute(
        text(
            """
            SELECT
                gu.id AS user_id,
                gu.full_name,
                gu.email,
                gu.last_login_at,
                COALESCE(wul.role, 'viewer') AS workspace_role
            FROM workspace_user_access wua
            JOIN global_users gu ON gu.id = wua.user_id
            LEFT JOIN workspace_user_links wul
              ON wul.workspace_id = wua.workspace_id
             AND wul.user_id = wua.user_id
            WHERE wua.workspace_id = :workspace_id
              AND wua.is_active = TRUE
              AND gu.is_active = TRUE
            ORDER BY lower(gu.full_name), lower(gu.email)
            """
        ),
        {"workspace_id": int(workspace_id)},
    ).fetchall()

    by_email: dict[str, KycTeamMemberOut] = {}
    for row in direct_rows:
        email = str(row.email or "").strip().lower()
        if not email:
            continue
        by_email[email] = KycTeamMemberOut(
            user_id=int(row.user_id),
            assignment_id=None,
            name=str(row.full_name or row.email or "User"),
            email=str(row.email or ""),
            role=str(row.workspace_role or "viewer"),
            status="active",
            access_level="workspace",
            modules=[],
            entity_scoped=False,
            last_login_at=row.last_login_at,
        )

    assignment_rows = db.execute(
        text(
            """
            SELECT
                bua.id,
                bua.assigned_user_id,
                bua.assigned_email,
                bua.assigned_name,
                bua.status,
                bua.workspace_role,
                bua.module_keys,
                bua.entity_ids,
                gu.full_name AS user_full_name,
                gu.email AS user_email,
                gu.last_login_at
            FROM business_user_assignments bua
            LEFT JOIN global_users gu ON gu.id = bua.assigned_user_id
            WHERE bua.workspace_id = :workspace_id
              AND bua.status IN ('pending', 'invited', 'active')
            ORDER BY bua.updated_at DESC, bua.id DESC
            """
        ),
        {"workspace_id": int(workspace_id)},
    ).fetchall()

    for row in assignment_rows:
        entity_ids = _parse_int_list(row.entity_ids)
        entity_scoped = bool(entity_ids)
        if entity_scoped and int(entity_id) not in entity_ids:
            continue
        email = str(row.user_email or row.assigned_email or "").strip().lower()
        if not email:
            continue
        modules = _parse_str_list(row.module_keys)
        member = KycTeamMemberOut(
            user_id=int(row.assigned_user_id) if row.assigned_user_id else None,
            assignment_id=int(row.id),
            name=str(row.user_full_name or row.assigned_name or row.assigned_email or "Invited User"),
            email=str(row.user_email or row.assigned_email or ""),
            role=str(row.workspace_role or "viewer"),
            status="active" if str(row.status or "").lower() in {"active"} else "pending",
            access_level="entity" if entity_scoped else "workspace",
            modules=modules,
            entity_scoped=entity_scoped,
            last_login_at=row.last_login_at,
        )
        existing = by_email.get(email)
        if not existing or existing.access_level != "workspace":
            by_email[email] = member
        elif entity_scoped:
            by_email[email] = existing.model_copy(update={"entity_scoped": True, "access_level": "entity"})

    return sorted(by_email.values(), key=lambda item: (item.status != "active", item.name.lower(), item.email.lower()))


@router.get("/team", response_model=list[KycTeamMemberOut])
def list_team(
    entity_id: int = Query(..., gt=0),
    request: Request = None,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
) -> list[KycTeamMemberOut]:
    workspace, entity = _resolve_entity(db, request, current_user, entity_id)
    return _load_team_members(db, workspace.id, entity.id)

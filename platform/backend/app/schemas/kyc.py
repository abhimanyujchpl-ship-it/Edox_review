from datetime import date, datetime
from typing import Any, Literal

from pydantic import BaseModel, Field


RegistrationType = Literal[
    "gst",
    "mca",
    "dsc",
    "key_person",
    "pan",
    "tan",
    "esi",
    "pf",
    "pt",
    "income_tax",
    "shops_establishment",
    "business_place",
]
PartyType = Literal["vendor", "customer"]
ContactType = Literal["vendor", "customer", "internal", "other"]


class KycEntityOut(BaseModel):
    id: int
    workspace_id: int | None = None
    display_name: str
    entity_code: str | None = None
    group_name: str | None = None
    pan: str | None = None
    gstin: str | None = None
    is_active: bool

    class Config:
        from_attributes = True


class KycRegistrationBase(BaseModel):
    registration_type: RegistrationType
    display_name: str | None = Field(default=None, max_length=255)
    registration_number: str | None = Field(default=None, max_length=120)
    issuing_authority: str | None = Field(default=None, max_length=255)
    login_id: str | None = Field(default=None, max_length=255)
    effective_date: date | None = None
    expiry_date: date | None = None
    is_active: bool = True
    remarks: str | None = None
    attachments: list[dict[str, Any]] = Field(default_factory=list)
    extra_details: dict[str, Any] = Field(default_factory=dict)


class KycRegistrationCreate(KycRegistrationBase):
    entity_id: int


class KycRegistrationUpdate(BaseModel):
    display_name: str | None = Field(default=None, max_length=255)
    registration_number: str | None = Field(default=None, max_length=120)
    issuing_authority: str | None = Field(default=None, max_length=255)
    login_id: str | None = Field(default=None, max_length=255)
    effective_date: date | None = None
    expiry_date: date | None = None
    is_active: bool | None = None
    remarks: str | None = None
    attachments: list[dict[str, Any]] | None = None
    extra_details: dict[str, Any] | None = None


class KycRegistrationOut(KycRegistrationBase):
    id: int
    workspace_id: int
    entity_id: int
    source: str
    status: str = ""
    missing_fields: list[str] = Field(default_factory=list)
    created_at: datetime | None = None
    updated_at: datetime | None = None

    class Config:
        from_attributes = True


class KycPartyBase(BaseModel):
    legal_name: str = Field(min_length=1, max_length=255)
    trade_name: str | None = Field(default=None, max_length=255)
    gstin: str | None = Field(default=None, max_length=20)
    pan: str | None = Field(default=None, max_length=15)
    tan: str | None = Field(default=None, max_length=15)
    state: str | None = Field(default=None, max_length=100)
    address: str | None = None
    email: str | None = Field(default=None, max_length=255)
    mobile: str | None = Field(default=None, max_length=40)
    contact_person: str | None = Field(default=None, max_length=255)
    is_non_party: bool = False
    is_non_gst: bool = False
    msme_status: str | None = Field(default=None, max_length=80)
    tds_applicable: bool = False
    gst_status: str | None = Field(default=None, max_length=80)
    bank_name: str | None = Field(default=None, max_length=255)
    bank_account_number: str | None = Field(default=None, max_length=80)
    bank_ifsc: str | None = Field(default=None, max_length=20)
    payment_terms: str | None = Field(default=None, max_length=120)
    credit_terms: str | None = Field(default=None, max_length=120)
    source: str = Field(default="manual", max_length=60)
    source_reference: str | None = Field(default=None, max_length=255)
    last_transaction_date: date | None = None
    is_active: bool = True
    remarks: str | None = None
    attachments: list[dict[str, Any]] = Field(default_factory=list)
    extra_details: dict[str, Any] = Field(default_factory=dict)


class KycPartyCreate(KycPartyBase):
    entity_id: int
    party_type: PartyType


class KycPartyUpdate(BaseModel):
    legal_name: str | None = Field(default=None, max_length=255)
    trade_name: str | None = Field(default=None, max_length=255)
    gstin: str | None = Field(default=None, max_length=20)
    pan: str | None = Field(default=None, max_length=15)
    tan: str | None = Field(default=None, max_length=15)
    state: str | None = Field(default=None, max_length=100)
    address: str | None = None
    email: str | None = Field(default=None, max_length=255)
    mobile: str | None = Field(default=None, max_length=40)
    contact_person: str | None = Field(default=None, max_length=255)
    is_non_party: bool | None = None
    is_non_gst: bool | None = None
    msme_status: str | None = Field(default=None, max_length=80)
    tds_applicable: bool | None = None
    gst_status: str | None = Field(default=None, max_length=80)
    bank_name: str | None = Field(default=None, max_length=255)
    bank_account_number: str | None = Field(default=None, max_length=80)
    bank_ifsc: str | None = Field(default=None, max_length=20)
    payment_terms: str | None = Field(default=None, max_length=120)
    credit_terms: str | None = Field(default=None, max_length=120)
    source_reference: str | None = Field(default=None, max_length=255)
    last_transaction_date: date | None = None
    is_active: bool | None = None
    remarks: str | None = None
    attachments: list[dict[str, Any]] | None = None
    extra_details: dict[str, Any] | None = None


class KycPartyOut(KycPartyBase):
    id: int
    workspace_id: int
    entity_id: int
    party_type: PartyType
    kyc_status: str = ""
    is_blocked: bool = False
    missing_fields: list[str] = Field(default_factory=list)
    reviewed_at: datetime | None = None
    created_at: datetime | None = None
    updated_at: datetime | None = None

    class Config:
        from_attributes = True


class KycContactBase(BaseModel):
    contact_type: ContactType
    linked_party_id: int | None = None
    linked_user_id: int | None = None
    name: str = Field(min_length=1, max_length=255)
    designation: str | None = Field(default=None, max_length=255)
    department: str | None = Field(default=None, max_length=255)
    mobile: str | None = Field(default=None, max_length=40)
    email: str | None = Field(default=None, max_length=255)
    is_active: bool = True
    remarks: str | None = None
    extra_details: dict[str, Any] = Field(default_factory=dict)


class KycContactCreate(KycContactBase):
    entity_id: int


class KycContactUpdate(BaseModel):
    contact_type: ContactType | None = None
    linked_party_id: int | None = None
    linked_user_id: int | None = None
    name: str | None = Field(default=None, max_length=255)
    designation: str | None = Field(default=None, max_length=255)
    department: str | None = Field(default=None, max_length=255)
    mobile: str | None = Field(default=None, max_length=40)
    email: str | None = Field(default=None, max_length=255)
    is_active: bool | None = None
    remarks: str | None = None
    extra_details: dict[str, Any] | None = None


class KycContactOut(KycContactBase):
    id: int
    workspace_id: int
    entity_id: int
    linked_party_name: str | None = None
    created_at: datetime | None = None
    updated_at: datetime | None = None

    class Config:
        from_attributes = True


class KycTeamMemberOut(BaseModel):
    user_id: int | None = None
    assignment_id: int | None = None
    name: str
    email: str
    role: str
    status: str
    access_level: str
    modules: list[str] = Field(default_factory=list)
    entity_scoped: bool = False
    last_login_at: datetime | None = None


class KycOverviewOut(BaseModel):
    entity: KycEntityOut
    registrations: dict[str, int]
    vendors: dict[str, int]
    customers: dict[str, int]
    contacts: dict[str, int]
    team: dict[str, int]


class KycBackfillOut(BaseModel):
    entity_id: int
    sources: list[str]
    ledgers_scanned: int = 0
    vouchers_scanned: int = 0
    seeded_count: int = 0
    created_count: int = 0
    blocked_count: int = 0
    review_links: list[dict[str, str]] = Field(default_factory=list)

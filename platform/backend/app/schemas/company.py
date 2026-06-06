from datetime import date, datetime
from typing import Dict, List, Optional

from pydantic import BaseModel


class LicenseOut(BaseModel):
    id: int
    license_name: str
    owner_username: Optional[str] = None
    is_active: bool
    created_at: Optional[datetime] = None
    updated_at: Optional[datetime] = None

    class Config:
        from_attributes = True


class GroupCreate(BaseModel):
    name: str
    series_code: str
    workspace_id: Optional[int] = None


class GroupUpdate(BaseModel):
    name: Optional[str] = None
    series_code: Optional[str] = None
    is_active: Optional[bool] = None


class GroupOut(BaseModel):
    id: int
    workspace_id: int
    name: str
    series_code: str
    is_active: bool
    created_at: Optional[datetime] = None
    updated_at: Optional[datetime] = None

    class Config:
        from_attributes = True


class BranchCreate(BaseModel):
    branch_name: str
    branch_code: Optional[str] = None
    is_primary: bool = False
    is_active: bool = True


class BranchUpdate(BaseModel):
    branch_name: Optional[str] = None
    branch_code: Optional[str] = None
    is_primary: Optional[bool] = None
    is_active: Optional[bool] = None


class BranchOut(BaseModel):
    id: int
    entity_id: int
    branch_name: str
    branch_code: Optional[str] = None
    is_primary: bool
    is_active: bool
    created_at: Optional[datetime] = None
    updated_at: Optional[datetime] = None

    class Config:
        from_attributes = True


class CompanyCreate(BaseModel):
    workspace_id: Optional[int] = None
    group_id: Optional[int] = None
    entity_code: Optional[str] = None
    has_multiple_branches: bool = False
    display_name: str
    tally_company_name: str
    tally_host: str = "localhost"
    tally_port: int = 9000
    sync_frequency_minutes: int = 30
    sync_from_date: Optional[str] = None
    default_timezone: str = "Asia/Kolkata"
    voucher_types_include: Optional[List[str]] = None
    voucher_types_exclude: Optional[List[str]] = None
    voucher_type_category_map: Optional[Dict[str, str]] = None
    ledger_tax_tag_map: Optional[Dict[str, str]] = None
    raw_xml_retention_days: int = 90
    enable_einvoice: bool = True
    enable_ewaybill: bool = True
    enable_stock: bool = True
    enable_cost_centre_extraction: bool = False
    pan: Optional[str] = None
    gstin: Optional[str] = None
    branch_name: Optional[str] = None
    notes: Optional[str] = None


class CompanyUpdate(BaseModel):
    workspace_id: Optional[int] = None
    group_id: Optional[int] = None
    entity_code: Optional[str] = None
    has_multiple_branches: Optional[bool] = None
    display_name: Optional[str] = None
    tally_company_name: Optional[str] = None
    tally_host: Optional[str] = None
    tally_port: Optional[int] = None
    is_active: Optional[bool] = None
    sync_frequency_minutes: Optional[int] = None
    sync_from_date: Optional[str] = None
    voucher_types_include: Optional[List[str]] = None
    voucher_types_exclude: Optional[List[str]] = None
    voucher_type_category_map: Optional[Dict[str, str]] = None
    ledger_tax_tag_map: Optional[Dict[str, str]] = None
    raw_xml_retention_days: Optional[int] = None
    enable_einvoice: Optional[bool] = None
    enable_ewaybill: Optional[bool] = None
    enable_stock: Optional[bool] = None
    enable_cost_centre_extraction: Optional[bool] = None
    pan: Optional[str] = None
    gstin: Optional[str] = None
    branch_name: Optional[str] = None
    notes: Optional[str] = None


class CompanyOut(BaseModel):
    id: int
    workspace_id: Optional[int] = None
    workspace_name: Optional[str] = None
    group_id: Optional[int] = None
    group_name: Optional[str] = None
    group_series_code: Optional[str] = None
    entity_code: Optional[str] = None
    has_multiple_branches: bool
    display_name: str
    tally_company_name: str
    tally_host: str
    tally_port: int
    is_active: bool
    sync_frequency_minutes: int
    sync_from_date: Optional[str] = None
    default_timezone: str
    voucher_types_include: Optional[List[str]] = None
    voucher_types_exclude: Optional[List[str]] = None
    voucher_type_category_map: Optional[Dict[str, str]] = None
    ledger_tax_tag_map: Optional[Dict[str, str]] = None
    raw_xml_retention_days: int
    enable_einvoice: bool
    enable_ewaybill: bool
    enable_stock: bool
    enable_cost_centre_extraction: bool
    pan: Optional[str] = None
    gstin: Optional[str] = None
    branch_name: Optional[str] = None
    notes: Optional[str] = None
    created_at: Optional[datetime] = None
    updated_at: Optional[datetime] = None

    class Config:
        from_attributes = True


class EntityWithBranchesOut(BaseModel):
    entity: CompanyOut
    branches: List[BranchOut]


class GroupHierarchyOut(BaseModel):
    group: GroupOut
    entities: List[EntityWithBranchesOut]


class TenancyHierarchyOut(BaseModel):
    license: LicenseOut
    groups: List[GroupHierarchyOut]


class VoucherTypeMappingItem(BaseModel):
    voucher_type: str
    parent: Optional[str] = None
    mapped_category: Optional[str] = None
    suggested_category: Optional[str] = None
    effective_category: Optional[str] = None
    source: str


class VoucherTypeMappingOut(BaseModel):
    company_id: int
    categories: List[str]
    items: List[VoucherTypeMappingItem]
    updated_at: Optional[datetime] = None


class VoucherTypeMappingUpdate(BaseModel):
    mapping: Dict[str, str]


class LedgerTaxMappingItem(BaseModel):
    ledger_name: str
    tax_types: List[str]
    voucher_count: int
    parent: Optional[str] = None
    primary_group: Optional[str] = None
    mapped_tag: Optional[str] = None
    suggested_tag: Optional[str] = None
    effective_tag: Optional[str] = None
    source: str


class LedgerTaxMappingOut(BaseModel):
    company_id: int
    tags: List[str]
    items: List[LedgerTaxMappingItem]
    updated_at: Optional[datetime] = None


class LedgerTaxMappingUpdate(BaseModel):
    mapping: Dict[str, str]


class GstinCreate(BaseModel):
    gstin: str
    book_id: Optional[int] = None
    state_name: Optional[str] = None
    registration_type: Optional[str] = None
    gstn_username: Optional[str] = None
    gstn_password: Optional[str] = None
    is_active: bool = True


class GstinUpdate(BaseModel):
    book_id: Optional[int] = None
    state_name: Optional[str] = None
    registration_type: Optional[str] = None
    gstn_username: Optional[str] = None
    gstn_password: Optional[str] = None
    clear_gstn_password: Optional[bool] = None
    is_active: Optional[bool] = None


class GstinOut(BaseModel):
    id: int
    entity_id: int
    book_id: Optional[int] = None
    gstin: str
    pan: str
    state_code: Optional[str] = None
    state_name: Optional[str] = None
    registration_type: Optional[str] = None
    gstn_username: Optional[str] = None
    has_gstn_password: bool = False
    is_active: bool
    created_at: Optional[datetime] = None
    updated_at: Optional[datetime] = None

    class Config:
        from_attributes = True


class BookCreate(BaseModel):
    book_name: str
    tally_company_name: Optional[str] = None
    tally_host: str = "localhost"
    tally_port: int = 9000
    is_primary: bool = False
    is_active: bool = True
    notes: Optional[str] = None


class BookUpdate(BaseModel):
    book_name: Optional[str] = None
    tally_company_name: Optional[str] = None
    tally_host: Optional[str] = None
    tally_port: Optional[int] = None
    is_primary: Optional[bool] = None
    is_active: Optional[bool] = None
    notes: Optional[str] = None


class BookOut(BaseModel):
    id: int
    entity_id: int
    book_name: str
    tally_company_name: Optional[str] = None
    tally_host: str
    tally_port: int
    is_primary: bool
    is_active: bool
    notes: Optional[str] = None
    created_at: Optional[datetime] = None
    updated_at: Optional[datetime] = None

    class Config:
        from_attributes = True


class BranchGstinAssignIn(BaseModel):
    branch_id: int
    gstin_id: int
    effective_from: Optional[str] = None
    notes: Optional[str] = None


class BranchBookAssignIn(BaseModel):
    branch_id: int
    book_id: int
    effective_from: Optional[str] = None
    notes: Optional[str] = None


class BranchMappingsAssignIn(BaseModel):
    branch_id: int
    gstin_id: int
    book_id: int
    effective_from: Optional[str] = None
    notes: Optional[str] = None


class BranchMappingOut(BaseModel):
    id: int
    entity_id: int
    branch_id: int
    branch_name: str
    mapping_id: int
    mapping_name: str
    mapping_code: Optional[str] = None
    effective_from: Optional[date] = None
    effective_to: Optional[date] = None
    is_active: bool
    notes: Optional[str] = None


class BranchGstinViewOut(BaseModel):
    branch_id: int
    branch_name: str
    gstin_id: Optional[int] = None
    gstin: Optional[str] = None
    state_name: Optional[str] = None
    effective_from: Optional[str] = None
    effective_to: Optional[str] = None
    is_active: bool = False


class BranchBookViewOut(BaseModel):
    branch_id: int
    branch_name: str
    book_id: Optional[int] = None
    book_name: Optional[str] = None
    tally_company_name: Optional[str] = None
    effective_from: Optional[str] = None
    effective_to: Optional[str] = None
    is_active: bool = False

from pydantic import BaseModel
from typing import Optional, List
from datetime import datetime


class CompanyCreate(BaseModel):
    workspace_id: Optional[int] = None
    display_name: str
    tally_company_name: str
    tally_host: str = "localhost"
    tally_port: int = 9000
    sync_frequency_minutes: int = 30
    sync_from_date: Optional[str] = None
    default_timezone: str = "Asia/Kolkata"
    voucher_types_include: Optional[List[str]] = None
    voucher_types_exclude: Optional[List[str]] = None
    raw_xml_retention_days: int = 90
    enable_einvoice: bool = True
    enable_ewaybill: bool = True
    enable_stock: bool = True
    enable_cost_centre_extraction: bool = False
    gstin: Optional[str] = None
    branch_name: Optional[str] = None
    reporting_entity_name: Optional[str] = None
    branch_code: Optional[str] = None
    is_primary_reporting_source: bool = False
    notes: Optional[str] = None


class CompanyUpdate(BaseModel):
    workspace_id: Optional[int] = None
    display_name: Optional[str] = None
    tally_company_name: Optional[str] = None
    tally_host: Optional[str] = None
    tally_port: Optional[int] = None
    is_active: Optional[bool] = None
    sync_frequency_minutes: Optional[int] = None
    sync_from_date: Optional[str] = None
    voucher_types_include: Optional[List[str]] = None
    voucher_types_exclude: Optional[List[str]] = None
    raw_xml_retention_days: Optional[int] = None
    enable_einvoice: Optional[bool] = None
    enable_ewaybill: Optional[bool] = None
    enable_stock: Optional[bool] = None
    enable_cost_centre_extraction: Optional[bool] = None
    gstin: Optional[str] = None
    branch_name: Optional[str] = None
    reporting_entity_name: Optional[str] = None
    branch_code: Optional[str] = None
    is_primary_reporting_source: Optional[bool] = None
    notes: Optional[str] = None


class CompanyOut(BaseModel):
    id: int
    workspace_id: Optional[int] = None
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
    raw_xml_retention_days: int
    enable_einvoice: bool
    enable_ewaybill: bool
    enable_stock: bool
    enable_cost_centre_extraction: bool
    gstin: Optional[str] = None
    branch_name: Optional[str] = None
    reporting_entity_name: Optional[str] = None
    branch_code: Optional[str] = None
    is_primary_reporting_source: bool
    notes: Optional[str] = None
    created_at: Optional[datetime] = None
    updated_at: Optional[datetime] = None

    class Config:
        from_attributes = True


class EntityBranchCreate(BaseModel):
    branch_name: str
    branch_code: Optional[str] = None
    branch_tally_company_name: str
    display_name: Optional[str] = None
    tally_host: Optional[str] = None
    tally_port: Optional[int] = None
    sync_from_date: Optional[str] = None
    sync_frequency_minutes: Optional[int] = None
    gstin: Optional[str] = None
    notes: Optional[str] = None


class ReportingEntityCreate(BaseModel):
    workspace_id: Optional[int] = None
    reporting_entity_name: str
    default_tally_host: str = "localhost"
    default_tally_port: int = 9000
    default_sync_frequency_minutes: int = 30
    default_sync_from_date: Optional[str] = None
    default_timezone: str = "Asia/Kolkata"
    voucher_types_include: Optional[List[str]] = None
    voucher_types_exclude: Optional[List[str]] = None
    raw_xml_retention_days: int = 90
    enable_einvoice: bool = True
    enable_ewaybill: bool = True
    enable_stock: bool = True
    enable_cost_centre_extraction: bool = False
    gstin: Optional[str] = None
    notes: Optional[str] = None
    branches: List[EntityBranchCreate]
    primary_branch_index: int = 0

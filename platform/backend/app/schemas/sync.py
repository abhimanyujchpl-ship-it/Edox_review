from pydantic import BaseModel
from typing import Optional, List, Any
from datetime import datetime, date


class SyncRunOut(BaseModel):
    id: int
    company_id: int
    entity_book_id: Optional[int] = None
    sync_type: str
    module: Optional[str] = None
    status: str
    started_at: Optional[datetime] = None
    finished_at: Optional[datetime] = None
    records_processed: int = 0
    records_failed: int = 0
    total_records: int = 0
    error_summary: Optional[str] = None
    triggered_by: Optional[str] = None
    date_from: Optional[str] = None
    date_to: Optional[str] = None
    progress_note: Optional[str] = None
    windows_done: int = 0
    strategy: str = "offline_only"
    load_mode: str = "full"
    offline_source_id: Optional[int] = None
    stage: Optional[str] = None
    stage_status: Optional[str] = None
    last_activity_at: Optional[datetime] = None
    fallback_reason: Optional[str] = None
    checkpoint_token: Optional[str] = None

    class Config:
        from_attributes = True


class SyncTrigger(BaseModel):
    company_id: int
    entity_book_id: Optional[int] = None
    sync_type: str = "manual"
    module: Optional[str] = None
    date_from: Optional[str] = None
    date_to: Optional[str] = None
    strategy: str = "offline_only"
    load_mode: str = "full"
    offline_source_id: Optional[int] = None
    zoho_master_resources: Optional[List[str]] = None


class OfflineSourceOut(BaseModel):
    id: int
    company_id: int
    filename: str
    file_size: int
    uploaded_by: Optional[str] = None
    created_at: Optional[datetime] = None

    class Config:
        from_attributes = True


class AgentJobOut(BaseModel):
    id: int
    sync_run_id: int
    company_id: int
    workspace_id: Optional[int] = None
    module: Optional[str] = None
    status: str
    agent_id: Optional[str] = None
    target_agent_id: Optional[str] = None
    requested_by_user_id: Optional[int] = None
    date_from: Optional[str] = None
    date_to: Optional[str] = None
    tally_company_name: Optional[str] = None
    display_name: Optional[str] = None
    include_stock: bool = True
    include_cost_centres: bool = False


class AgentBatchIn(BaseModel):
    vouchers: List[dict]


class AgentXmlBatchIn(BaseModel):
    xml_text: str
    chunk_from: Optional[str] = None
    chunk_to: Optional[str] = None


class AgentMastersBatchIn(BaseModel):
    master_type: str
    xml_text: str
    lookup_xml: Optional[str] = None


class AgentTallyDatesIn(BaseModel):
    date_from: str
    date_to: str
    current_date: Optional[str] = None
    period_start: Optional[str] = None
    period_end: Optional[str] = None
    raw_xml: Optional[str] = None


class CollectorBootstrapOut(BaseModel):
    api_base_url: str
    pairing_required: bool
    has_agent_token: bool
    pair_start_path: str = "/api/sync/collector/pair/start"
    pair_poll_path: str = "/api/sync/collector/pair/poll"
    verify_hint: str = "Use the pair code in Connectors > Sync > Pair Collector."
    poll_interval_seconds: int = 8


class CollectorPairStartIn(BaseModel):
    agent_id: str
    collector_version: Optional[str] = None
    machine_name: Optional[str] = None
    requested_api_base_url: Optional[str] = None


class CollectorPairStartOut(BaseModel):
    pair_code: str
    status: str
    expires_at: datetime
    poll_interval_seconds: int = 5
    verify_hint: str = "Enter this code in Connectors > Sync > Pair Collector."


class CollectorPairPollIn(BaseModel):
    pair_code: str
    agent_id: str


class CollectorPairPollOut(BaseModel):
    status: str
    expires_at: datetime
    api_base_url: Optional[str] = None
    agent_token: Optional[str] = None
    poll_interval_seconds: int = 5
    detail: Optional[str] = None


class CollectorPairCompleteIn(BaseModel):
    pair_code: str
    company_id: Optional[int] = None


class CollectorPairCompleteOut(BaseModel):
    pair_code: str
    status: str
    agent_id: str
    workspace_id: Optional[int] = None
    company_id: Optional[int] = None
    completed_at: datetime


class CollectorPairResetIn(BaseModel):
    company_id: Optional[int] = None


class CollectorPairResetOut(BaseModel):
    revoked_registration_count: int = 0
    expired_pairing_count: int = 0
    company_scope_count: int = 0


class AgentPollStatusOut(BaseModel):
    paired_workspace_id: Optional[int] = None
    queued_job_count: int = 0
    compatible_job_count: int = 0
    skipped_workspace_count: int = 0
    skipped_target_count: int = 0
    skipped_capability_count: int = 0
    skipped_cancelled_count: int = 0
    detail: str


class SyncResumeIn(BaseModel):
    date_from: Optional[str] = None
    date_to: Optional[str] = None
    reuse_current_run: bool = True


class VoucherHeaderOut(BaseModel):
    id: int
    company_id: int
    group_id: Optional[int] = None
    entity_id: Optional[int] = None
    branch_id: Optional[int] = None
    entity_gstin_id: Optional[int] = None
    entity_book_id: Optional[int] = None
    branch_assignment_method: Optional[str] = None
    branch_assignment_confidence: Optional[int] = None
    voucher_number: Optional[str] = None
    voucher_type: str
    voucher_date: date
    effective_date: Optional[date] = None
    party_name: Optional[str] = None
    party_gstin: Optional[str] = None
    place_of_supply: Optional[str] = None
    reference_number: Optional[str] = None
    reference_date: Optional[date] = None
    narration: Optional[str] = None
    amount: Optional[float] = None
    is_cancelled: bool = False
    is_optional: bool = False
    irn: Optional[str] = None
    irn_ack_number: Optional[str] = None
    eway_bill_number: Optional[str] = None
    vehicle_number: Optional[str] = None
    transport_mode: Optional[str] = None
    transporter_name: Optional[str] = None
    transporter_id: Optional[str] = None
    distance_km: Optional[int] = None
    bill_to_name: Optional[str] = None
    bill_to_address: Optional[str] = None
    ship_to_name: Optional[str] = None
    ship_to_address: Optional[str] = None
    entered_by: Optional[str] = None
    altered_by: Optional[str] = None
    extra: Optional[Any] = None
    created_at: Optional[datetime] = None

    class Config:
        from_attributes = True


class VoucherLedgerLineOut(BaseModel):
    id: int
    voucher_id: int
    ledger_name: str
    amount: float
    is_debit: bool
    cost_centre: Optional[str] = None
    cost_centre_status: Optional[str] = None
    cost_centre_allocated_amount: Optional[float] = None
    cost_centre_allocation_gap: Optional[float] = None
    bill_allocations: Optional[Any] = None
    extra: Optional[Any] = None

    class Config:
        from_attributes = True


class VoucherInventoryLineOut(BaseModel):
    id: int
    voucher_id: int
    item_name: str
    quantity: Optional[float] = None
    rate: Optional[float] = None
    amount: Optional[float] = None
    unit: Optional[str] = None
    hsn_code: Optional[str] = None
    discount: Optional[float] = None
    godown: Optional[str] = None
    batch_name: Optional[str] = None
    tracking_number: Optional[str] = None

    class Config:
        from_attributes = True


class VoucherTaxLineOut(BaseModel):
    id: int
    voucher_id: int
    tax_type: str
    tax_rate: Optional[float] = None
    taxable_amount: Optional[float] = None
    tax_amount: Optional[float] = None
    ledger_name: Optional[str] = None

    class Config:
        from_attributes = True


class VoucherCostAllocationOut(BaseModel):
    id: int
    company_id: int
    voucher_id: int
    voucher_ledger_line_id: Optional[int] = None
    ledger_name: Optional[str] = None
    cost_centre_name: str
    category_name: Optional[str] = None
    amount: float
    is_debit: bool
    source_path: Optional[str] = None
    source_line_index: Optional[int] = None

    class Config:
        from_attributes = True


class VoucherDetailOut(BaseModel):
    header: VoucherHeaderOut
    ledger_lines: List[VoucherLedgerLineOut] = []
    inventory_lines: List[VoucherInventoryLineOut] = []
    tax_lines: List[VoucherTaxLineOut] = []
    cost_allocations: List[VoucherCostAllocationOut] = []


class DashboardStats(BaseModel):
    total_companies: int = 0
    active_companies: int = 0
    total_vouchers: int = 0
    total_ledgers: int = 0
    total_stock_items: int = 0
    last_sync: Optional[datetime] = None
    recent_syncs: List[SyncRunOut] = []
    voucher_type_counts: dict = {}


class ReportFilters(BaseModel):
    company_id: Optional[int] = None
    date_from: Optional[str] = None
    date_to: Optional[str] = None
    voucher_type: Optional[str] = None
    party_name: Optional[str] = None
    item_name: Optional[str] = None
    voucher_number: Optional[str] = None
    amount_min: Optional[float] = None
    amount_max: Optional[float] = None
    einvoice_status: Optional[str] = None
    ewaybill_status: Optional[str] = None
    page: int = 1
    page_size: int = 50

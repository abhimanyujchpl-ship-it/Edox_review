from sqlalchemy import (
    JSON,
    Boolean,
    Column,
    Date,
    DateTime,
    ForeignKey,
    Integer,
    Numeric,
    String,
    Text,
    UniqueConstraint,
    func,
)

from app.core.database import Base


class DebtorSalesRep(Base):
    __tablename__ = "debtor_sales_reps"
    __table_args__ = (
        UniqueConstraint("workspace_id", "email", name="uq_debtor_sales_reps_workspace_email"),
    )

    id = Column(Integer, primary_key=True, index=True)
    workspace_id = Column(Integer, ForeignKey("workspace_licenses.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String(255), nullable=False)
    email = Column(String(255), nullable=True)
    mobile = Column(String(40), nullable=True)
    employee_code = Column(String(120), nullable=True)
    location = Column(String(255), nullable=True)
    designation = Column(String(255), nullable=True)
    notes = Column(Text, nullable=True)
    status = Column(String(20), nullable=False, default="active", index=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class DebtorCustomer(Base):
    __tablename__ = "debtor_customers"
    __table_args__ = (
        UniqueConstraint("workspace_id", "customer_code", name="uq_debtor_customers_workspace_code"),
    )

    id = Column(Integer, primary_key=True, index=True)
    workspace_id = Column(Integer, ForeignKey("workspace_licenses.id", ondelete="CASCADE"), nullable=False, index=True)
    customer_name = Column(String(255), nullable=False, index=True)
    customer_code = Column(String(120), nullable=True)
    legal_name = Column(String(255), nullable=True)
    gstin = Column(String(20), nullable=True)
    pan = Column(String(20), nullable=True)
    location = Column(String(255), nullable=True)
    customer_type = Column(String(120), nullable=True)
    custom_tag_1 = Column(String(120), nullable=True)
    custom_tag_2 = Column(String(120), nullable=True)
    primary_contact_name = Column(String(255), nullable=True)
    primary_mobile = Column(String(40), nullable=True)
    primary_email = Column(String(255), nullable=True)
    alternate_phone = Column(String(40), nullable=True)
    alternate_contact_details = Column(Text, nullable=True)
    address = Column(Text, nullable=True)
    city = Column(String(120), nullable=True)
    state = Column(String(120), nullable=True)
    pincode = Column(String(20), nullable=True)
    tags = Column(JSON, nullable=True)
    assigned_sales_rep_id = Column(Integer, ForeignKey("debtor_sales_reps.id", ondelete="SET NULL"), nullable=True, index=True)
    credit_limit = Column(Numeric(18, 2), nullable=True)
    payment_terms = Column(String(120), nullable=True)
    opening_outstanding = Column(Numeric(18, 2), nullable=True)
    notes = Column(Text, nullable=True)
    status = Column(String(20), nullable=False, default="active", index=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class DebtorFollowupCategory(Base):
    __tablename__ = "debtor_followup_categories"
    __table_args__ = (
        UniqueConstraint("workspace_id", "category_key", name="uq_debtor_followup_categories_workspace_key"),
    )

    id = Column(Integer, primary_key=True, index=True)
    workspace_id = Column(Integer, ForeignKey("workspace_licenses.id", ondelete="CASCADE"), nullable=False, index=True)
    category_key = Column(String(120), nullable=False, index=True)
    category_name = Column(String(255), nullable=False)
    description = Column(Text, nullable=True)
    default_next_followup_days = Column(Integer, nullable=True)
    escalation_flag = Column(Boolean, nullable=False, default=False)
    color_code = Column(String(20), nullable=True)
    status = Column(String(20), nullable=False, default="active", index=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class DebtorAgingBucket(Base):
    __tablename__ = "debtor_aging_buckets"
    __table_args__ = (
        UniqueConstraint("workspace_id", "bucket_name", name="uq_debtor_aging_buckets_workspace_name"),
        UniqueConstraint("workspace_id", "display_order", name="uq_debtor_aging_buckets_workspace_display_order"),
    )

    id = Column(Integer, primary_key=True, index=True)
    workspace_id = Column(Integer, ForeignKey("workspace_licenses.id", ondelete="CASCADE"), nullable=False, index=True)
    bucket_name = Column(String(120), nullable=False)
    min_days = Column(Integer, nullable=False)
    max_days = Column(Integer, nullable=True)
    display_order = Column(Integer, nullable=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class DebtorHoliday(Base):
    __tablename__ = "debtor_holidays"
    __table_args__ = (
        UniqueConstraint("workspace_id", "holiday_date", name="uq_debtor_holidays_workspace_date"),
    )

    id = Column(Integer, primary_key=True, index=True)
    workspace_id = Column(Integer, ForeignKey("workspace_licenses.id", ondelete="CASCADE"), nullable=False, index=True)
    holiday_date = Column(Date, nullable=False, index=True)
    holiday_name = Column(String(255), nullable=False)
    description = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class DebtorExclusionRule(Base):
    __tablename__ = "debtor_exclusion_rules"

    id = Column(Integer, primary_key=True, index=True)
    workspace_id = Column(Integer, ForeignKey("workspace_licenses.id", ondelete="CASCADE"), nullable=False, index=True)
    rule_name = Column(String(255), nullable=False)
    customer_id = Column(Integer, ForeignKey("debtor_customers.id", ondelete="SET NULL"), nullable=True, index=True)
    min_amount = Column(Numeric(18, 2), nullable=True)
    max_amount = Column(Numeric(18, 2), nullable=True)
    from_invoice_date = Column(Date, nullable=True)
    to_invoice_date = Column(Date, nullable=True)
    reason = Column(Text, nullable=True)
    is_active = Column(Boolean, nullable=False, default=True, index=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class DebtorUploadBatch(Base):
    __tablename__ = "debtor_upload_batches"

    id = Column(Integer, primary_key=True, index=True)
    workspace_id = Column(Integer, ForeignKey("workspace_licenses.id", ondelete="CASCADE"), nullable=False, index=True)
    upload_date = Column(DateTime(timezone=True), nullable=False, server_default=func.now(), index=True)
    uploaded_by = Column(Integer, ForeignKey("global_users.id", ondelete="SET NULL"), nullable=True, index=True)
    file_name = Column(String(255), nullable=False)
    upload_type = Column(String(20), nullable=False, index=True)
    status = Column(String(30), nullable=False, default="pending_review", index=True)
    total_records = Column(Integer, nullable=False, default=0)
    new_entries_count = Column(Integer, nullable=False, default=0)
    closed_entries_count = Column(Integer, nullable=False, default=0)
    value_changed_count = Column(Integer, nullable=False, default=0)
    preview_payload = Column(JSON, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class DebtorTransaction(Base):
    __tablename__ = "debtor_transactions"

    id = Column(Integer, primary_key=True, index=True)
    workspace_id = Column(Integer, ForeignKey("workspace_licenses.id", ondelete="CASCADE"), nullable=False, index=True)
    customer_id = Column(Integer, ForeignKey("debtor_customers.id", ondelete="CASCADE"), nullable=False, index=True)
    invoice_no = Column(String(120), nullable=True, index=True)
    invoice_date = Column(Date, nullable=True)
    due_date = Column(Date, nullable=True)
    balance_as_on_date = Column(Date, nullable=True)
    pending_from = Column(Date, nullable=True)
    original_amount = Column(Numeric(18, 2), nullable=False, default=0)
    outstanding_amount = Column(Numeric(18, 2), nullable=False, default=0)
    previous_outstanding_amount = Column(Numeric(18, 2), nullable=True)
    aging_days = Column(Integer, nullable=False, default=0)
    aging_bucket_id = Column(Integer, ForeignKey("debtor_aging_buckets.id", ondelete="SET NULL"), nullable=True, index=True)
    source_upload_id = Column(Integer, ForeignKey("debtor_upload_batches.id", ondelete="CASCADE"), nullable=False, index=True)
    status = Column(String(30), nullable=False, default="open", index=True)
    change_status = Column(String(30), nullable=False, default="existing", index=True)
    assigned_sales_rep_id = Column(Integer, ForeignKey("debtor_sales_reps.id", ondelete="SET NULL"), nullable=True, index=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class DebtorSalesRepMapping(Base):
    __tablename__ = "debtor_sales_rep_mappings"
    __table_args__ = (
        UniqueConstraint("workspace_id", "customer_id", "sales_rep_id", "effective_from", name="uq_debtor_sales_rep_map_unique"),
    )

    id = Column(Integer, primary_key=True, index=True)
    workspace_id = Column(Integer, ForeignKey("workspace_licenses.id", ondelete="CASCADE"), nullable=False, index=True)
    customer_id = Column(Integer, ForeignKey("debtor_customers.id", ondelete="CASCADE"), nullable=False, index=True)
    sales_rep_id = Column(Integer, ForeignKey("debtor_sales_reps.id", ondelete="CASCADE"), nullable=False, index=True)
    priority_flag = Column(Boolean, nullable=False, default=False)
    effective_from = Column(Date, nullable=False)
    effective_to = Column(Date, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class DebtorFollowupHistory(Base):
    __tablename__ = "debtor_followup_history"

    id = Column(Integer, primary_key=True, index=True)
    workspace_id = Column(Integer, ForeignKey("workspace_licenses.id", ondelete="CASCADE"), nullable=False, index=True)
    customer_id = Column(Integer, ForeignKey("debtor_customers.id", ondelete="CASCADE"), nullable=False, index=True)
    invoice_list = Column(JSON, nullable=True)
    followup_date_time = Column(DateTime(timezone=True), nullable=False, server_default=func.now(), index=True)
    followup_category_id = Column(Integer, ForeignKey("debtor_followup_categories.id", ondelete="SET NULL"), nullable=True, index=True)
    remark = Column(Text, nullable=False)
    call_start_time = Column(DateTime(timezone=True), nullable=True)
    call_end_time = Column(DateTime(timezone=True), nullable=True)
    call_duration_seconds = Column(Integer, nullable=True)
    created_by = Column(Integer, ForeignKey("global_users.id", ondelete="SET NULL"), nullable=True)
    next_followup_date = Column(Date, nullable=True, index=True)
    source = Column(String(30), nullable=False, default="auto_list", index=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class DebtorCustomerFollowupState(Base):
    __tablename__ = "debtor_customer_followup_state"
    __table_args__ = (
        UniqueConstraint("workspace_id", "customer_id", name="uq_debtor_followup_state_workspace_customer"),
    )

    id = Column(Integer, primary_key=True, index=True)
    workspace_id = Column(Integer, ForeignKey("workspace_licenses.id", ondelete="CASCADE"), nullable=False, index=True)
    customer_id = Column(Integer, ForeignKey("debtor_customers.id", ondelete="CASCADE"), nullable=False, index=True)
    last_followup_id = Column(Integer, ForeignKey("debtor_followup_history.id", ondelete="SET NULL"), nullable=True)
    last_followup_date = Column(Date, nullable=True)
    last_followup_category_id = Column(Integer, ForeignKey("debtor_followup_categories.id", ondelete="SET NULL"), nullable=True)
    next_followup_date = Column(Date, nullable=True)
    escalation_flag = Column(Boolean, nullable=False, default=False)
    pinned_flag = Column(Boolean, nullable=False, default=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

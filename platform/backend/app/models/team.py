from sqlalchemy import (
    BigInteger,
    Boolean,
    Column,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    JSON,
    String,
    Text,
    func,
)

from app.core.database import Base


class TeamClient(Base):
    __tablename__ = "team_clients"

    id = Column(Integer, primary_key=True, index=True)
    workspace_id = Column(Integer, ForeignKey("workspace_licenses.id", ondelete="CASCADE"), nullable=False, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="SET NULL"), nullable=True, index=True)
    client_code = Column(String(80), nullable=True, index=True)
    client_name = Column(String(255), nullable=False)
    legal_name = Column(String(255), nullable=True)
    gstin = Column(String(20), nullable=True)
    pan = Column(String(15), nullable=True)
    email = Column(String(255), nullable=True)
    phone = Column(String(40), nullable=True)
    billing_address = Column(Text, nullable=True)
    shipping_address = Column(Text, nullable=True)
    payment_terms = Column(String(255), nullable=True)
    client_group = Column(String(120), nullable=True)
    series_no = Column(Integer, nullable=True)
    tags = Column(JSON, nullable=False, default=list)
    owner_user_id = Column(Integer, ForeignKey("global_users.id", ondelete="SET NULL"), nullable=True, index=True)
    status = Column(String(40), nullable=False, default="active", index=True)
    notes = Column(Text, nullable=True)
    created_by = Column(Integer, ForeignKey("global_users.id", ondelete="SET NULL"), nullable=True)
    updated_by = Column(Integer, ForeignKey("global_users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())
    deleted_at = Column(DateTime(timezone=True), nullable=True, index=True)


class TeamProject(Base):
    __tablename__ = "team_projects"

    id = Column(Integer, primary_key=True, index=True)
    workspace_id = Column(Integer, ForeignKey("workspace_licenses.id", ondelete="CASCADE"), nullable=False, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="SET NULL"), nullable=True, index=True)
    client_id = Column(Integer, ForeignKey("companies.id", ondelete="SET NULL"), nullable=True, index=True)
    primary_client_id = Column(Integer, ForeignKey("team_clients.id", ondelete="SET NULL"), nullable=True, index=True)
    code = Column(String(80), nullable=True)
    project_code = Column(String(80), nullable=True, index=True)
    name = Column(String(255), nullable=False)
    project_name = Column(String(255), nullable=True)
    description = Column(Text, nullable=True)
    icon = Column(String(80), nullable=True)
    color = Column(String(40), nullable=True)
    status = Column(String(40), nullable=False, default="planned", index=True)
    priority = Column(String(40), nullable=False, default="medium")
    owner_user_id = Column(Integer, ForeignKey("global_users.id", ondelete="SET NULL"), nullable=True, index=True)
    start_date = Column(Date, nullable=True)
    due_date = Column(Date, nullable=True, index=True)
    target_date = Column(Date, nullable=True, index=True)
    settings_json = Column(JSON, nullable=False, default=dict)
    attachments_json = Column(JSON, nullable=False, default=list)
    created_by = Column(Integer, ForeignKey("global_users.id", ondelete="SET NULL"), nullable=True)
    updated_by = Column(Integer, ForeignKey("global_users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())
    archived_at = Column(DateTime(timezone=True), nullable=True)
    deleted_at = Column(DateTime(timezone=True), nullable=True, index=True)


class TeamProjectClient(Base):
    __tablename__ = "team_project_clients"

    id = Column(Integer, primary_key=True, index=True)
    project_id = Column(Integer, ForeignKey("team_projects.id", ondelete="CASCADE"), nullable=False, index=True)
    client_id = Column(Integer, ForeignKey("team_clients.id", ondelete="CASCADE"), nullable=False, index=True)
    is_primary = Column(Boolean, nullable=False, default=False)
    role = Column(String(80), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class TeamProjectMember(Base):
    __tablename__ = "team_project_members"

    id = Column(Integer, primary_key=True, index=True)
    project_id = Column(Integer, ForeignKey("team_projects.id", ondelete="CASCADE"), nullable=False, index=True)
    user_id = Column(Integer, ForeignKey("global_users.id", ondelete="CASCADE"), nullable=False, index=True)
    role = Column(String(40), nullable=False, default="member", index=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class TeamTask(Base):
    __tablename__ = "team_tasks"

    id = Column(Integer, primary_key=True, index=True)
    workspace_id = Column(Integer, ForeignKey("workspace_licenses.id", ondelete="CASCADE"), nullable=False, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="SET NULL"), nullable=True, index=True)
    client_id = Column(Integer, ForeignKey("companies.id", ondelete="SET NULL"), nullable=True, index=True)
    project_id = Column(Integer, ForeignKey("team_projects.id", ondelete="SET NULL"), nullable=True, index=True)
    task_code = Column(String(80), nullable=True, index=True)
    title = Column(String(255), nullable=False)
    name = Column(String(255), nullable=True)
    description = Column(Text, nullable=True)
    assignee_id = Column(Integer, ForeignKey("global_users.id", ondelete="SET NULL"), nullable=True, index=True)
    stage = Column(String(40), nullable=True, index=True)
    status = Column(String(40), nullable=False, default="todo", index=True)
    priority = Column(String(40), nullable=False, default="medium", index=True)
    due_date = Column(Date, nullable=True, index=True)
    target_date = Column(Date, nullable=True, index=True)
    start_date = Column(Date, nullable=True)
    completed_at = Column(DateTime(timezone=True), nullable=True)
    approved_at = Column(DateTime(timezone=True), nullable=True)
    category = Column(String(120), nullable=True)
    section = Column(String(120), nullable=True)
    estimated_hours = Column(Float, nullable=True)
    actual_hours = Column(Float, nullable=True)
    completion_percentage = Column(Integer, nullable=False, default=0)
    tags = Column(JSON, nullable=False, default=list)
    external_id = Column(String(120), nullable=True)
    notes = Column(Text, nullable=True)
    task_type = Column(String(40), nullable=False, default="task")
    approval_status = Column(String(40), nullable=False, default="not_required")
    recurrence_rule = Column(String(120), nullable=True)
    assignee_name = Column(String(255), nullable=True)
    attachments_json = Column(JSON, nullable=False, default=list)
    created_by = Column(Integer, ForeignKey("global_users.id", ondelete="SET NULL"), nullable=True)
    updated_by = Column(Integer, ForeignKey("global_users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())
    archived_at = Column(DateTime(timezone=True), nullable=True)
    deleted_at = Column(DateTime(timezone=True), nullable=True, index=True)


class TeamTaskProjectLink(Base):
    __tablename__ = "team_task_project_links"

    id = Column(Integer, primary_key=True, index=True)
    task_id = Column(Integer, ForeignKey("team_tasks.id", ondelete="CASCADE"), nullable=False, index=True)
    project_id = Column(Integer, ForeignKey("team_projects.id", ondelete="CASCADE"), nullable=False, index=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class TeamTaskCollaborator(Base):
    __tablename__ = "team_task_collaborators"

    id = Column(Integer, primary_key=True, index=True)
    task_id = Column(Integer, ForeignKey("team_tasks.id", ondelete="CASCADE"), nullable=False, index=True)
    user_id = Column(Integer, ForeignKey("global_users.id", ondelete="CASCADE"), nullable=False, index=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class TeamApproval(Base):
    __tablename__ = "team_approvals"

    id = Column(Integer, primary_key=True, index=True)
    workspace_id = Column(Integer, ForeignKey("workspace_licenses.id", ondelete="CASCADE"), nullable=False, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="SET NULL"), nullable=True, index=True)
    task_id = Column(Integer, ForeignKey("team_tasks.id", ondelete="SET NULL"), nullable=True, index=True)
    project_id = Column(Integer, ForeignKey("team_projects.id", ondelete="SET NULL"), nullable=True, index=True)
    client_id = Column(Integer, ForeignKey("team_clients.id", ondelete="SET NULL"), nullable=True, index=True)
    requester_id = Column(Integer, ForeignKey("global_users.id", ondelete="SET NULL"), nullable=True, index=True)
    approver_id = Column(Integer, ForeignKey("global_users.id", ondelete="SET NULL"), nullable=True, index=True)
    approval_type = Column(String(80), nullable=True)
    status = Column(String(40), nullable=False, default="pending", index=True)
    reason = Column(Text, nullable=True)
    rejection_reason = Column(Text, nullable=True)
    review_notes = Column(Text, nullable=True)
    reviewed_by = Column(Integer, ForeignKey("global_users.id", ondelete="SET NULL"), nullable=True)
    reviewed_at = Column(DateTime(timezone=True), nullable=True)
    escalation_deadline = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class TeamApprovalAuditLog(Base):
    __tablename__ = "team_approval_audit_logs"

    id = Column(Integer, primary_key=True, index=True)
    approval_id = Column(Integer, ForeignKey("team_approvals.id", ondelete="CASCADE"), nullable=False, index=True)
    action = Column(String(80), nullable=False, index=True)
    old_status = Column(String(40), nullable=True)
    new_status = Column(String(40), nullable=True)
    performed_by = Column(Integer, ForeignKey("global_users.id", ondelete="SET NULL"), nullable=True, index=True)
    comments = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class TeamActivityLog(Base):
    __tablename__ = "team_activity_logs"

    id = Column(Integer, primary_key=True, index=True)
    workspace_id = Column(Integer, ForeignKey("workspace_licenses.id", ondelete="CASCADE"), nullable=False, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="SET NULL"), nullable=True, index=True)
    project_id = Column(Integer, ForeignKey("team_projects.id", ondelete="SET NULL"), nullable=True, index=True)
    task_id = Column(Integer, ForeignKey("team_tasks.id", ondelete="SET NULL"), nullable=True, index=True)
    client_id = Column(Integer, ForeignKey("companies.id", ondelete="SET NULL"), nullable=True, index=True)
    user_id = Column(Integer, ForeignKey("global_users.id", ondelete="SET NULL"), nullable=True, index=True)
    feature_key = Column(String(80), nullable=True, index=True)
    action = Column(String(80), nullable=False, index=True)
    module = Column(String(80), nullable=True, index=True)
    detail = Column(Text, nullable=True)
    description = Column(Text, nullable=True)
    metadata_json = Column(JSON, nullable=False, default=dict)
    actor_name = Column(String(255), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class TeamNotification(Base):
    __tablename__ = "team_notifications"

    id = Column(Integer, primary_key=True, index=True)
    workspace_id = Column(Integer, ForeignKey("workspace_licenses.id", ondelete="CASCADE"), nullable=False, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="SET NULL"), nullable=True, index=True)
    client_id = Column(Integer, ForeignKey("companies.id", ondelete="SET NULL"), nullable=True, index=True)
    user_id = Column(Integer, ForeignKey("global_users.id", ondelete="SET NULL"), nullable=True, index=True)
    title = Column(String(255), nullable=False)
    message = Column(Text, nullable=False)
    category = Column(String(80), nullable=False, default="info")
    type = Column(String(80), nullable=True, index=True)
    action_url = Column(String(255), nullable=True)
    is_read = Column(Boolean, nullable=False, default=False, index=True)
    metadata_json = Column(JSON, nullable=False, default=dict)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    read_at = Column(DateTime(timezone=True), nullable=True)


class TeamRecurringSeries(Base):
    __tablename__ = "team_recurring_series"

    id = Column(Integer, primary_key=True, index=True)
    workspace_id = Column(Integer, ForeignKey("workspace_licenses.id", ondelete="CASCADE"), nullable=False, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="SET NULL"), nullable=True, index=True)
    project_id = Column(Integer, ForeignKey("team_projects.id", ondelete="SET NULL"), nullable=True, index=True)
    client_id = Column(Integer, ForeignKey("team_clients.id", ondelete="SET NULL"), nullable=True, index=True)
    title = Column(String(255), nullable=False)
    description = Column(Text, nullable=True)
    recurrence_rule = Column(JSON, nullable=False, default=dict)
    start_date = Column(Date, nullable=True)
    end_date = Column(Date, nullable=True)
    timezone = Column(String(80), nullable=True)
    assignment_strategy = Column(String(40), nullable=False, default="fixed")
    default_assignee_id = Column(Integer, ForeignKey("global_users.id", ondelete="SET NULL"), nullable=True, index=True)
    rotation_members = Column(JSON, nullable=False, default=list)
    task_template = Column(JSON, nullable=False, default=dict)
    status = Column(String(40), nullable=False, default="active", index=True)
    created_by = Column(Integer, ForeignKey("global_users.id", ondelete="SET NULL"), nullable=True)
    updated_by = Column(Integer, ForeignKey("global_users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())
    deleted_at = Column(DateTime(timezone=True), nullable=True, index=True)


class TeamRecurringException(Base):
    __tablename__ = "team_recurring_exceptions"

    id = Column(Integer, primary_key=True, index=True)
    series_id = Column(Integer, ForeignKey("team_recurring_series.id", ondelete="CASCADE"), nullable=False, index=True)
    original_date = Column(Date, nullable=False, index=True)
    exception_type = Column(String(40), nullable=False, index=True)
    new_date = Column(Date, nullable=True, index=True)
    reason = Column(Text, nullable=True)
    created_by = Column(Integer, ForeignKey("global_users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class TeamChecklistItem(Base):
    __tablename__ = "team_checklist_items"

    id = Column(Integer, primary_key=True, index=True)
    workspace_id = Column(Integer, ForeignKey("workspace_licenses.id", ondelete="CASCADE"), nullable=False, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="SET NULL"), nullable=True, index=True)
    client_id = Column(Integer, ForeignKey("team_clients.id", ondelete="SET NULL"), nullable=True, index=True)
    title = Column(String(255), nullable=False)
    description = Column(Text, nullable=True)
    category = Column(String(120), nullable=True)
    frequency = Column(String(40), nullable=False, default="monthly", index=True)
    effective_from = Column(Date, nullable=True)
    effective_to = Column(Date, nullable=True)
    completion_rule = Column(String(40), nullable=False, default="all")
    remarks_required = Column(Boolean, nullable=False, default=False)
    schedule_options = Column(JSON, nullable=False, default=dict)
    custom_fields = Column(JSON, nullable=False, default=dict)
    status = Column(String(40), nullable=False, default="active", index=True)
    created_by = Column(Integer, ForeignKey("global_users.id", ondelete="SET NULL"), nullable=True)
    updated_by = Column(Integer, ForeignKey("global_users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())
    deleted_at = Column(DateTime(timezone=True), nullable=True, index=True)


class TeamChecklistAssignment(Base):
    __tablename__ = "team_checklist_assignments"

    id = Column(Integer, primary_key=True, index=True)
    checklist_item_id = Column(Integer, ForeignKey("team_checklist_items.id", ondelete="CASCADE"), nullable=False, index=True)
    user_id = Column(Integer, ForeignKey("global_users.id", ondelete="CASCADE"), nullable=False, index=True)
    assignment_role = Column(String(40), nullable=False, default="primary")
    assigned_from = Column(Date, nullable=True)
    assigned_to = Column(Date, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class TeamChecklistOccurrence(Base):
    __tablename__ = "team_checklist_occurrences"

    id = Column(Integer, primary_key=True, index=True)
    checklist_item_id = Column(Integer, ForeignKey("team_checklist_items.id", ondelete="CASCADE"), nullable=False, index=True)
    client_id = Column(Integer, ForeignKey("team_clients.id", ondelete="SET NULL"), nullable=True, index=True)
    occurrence_date = Column(Date, nullable=False, index=True)
    period_start_date = Column(Date, nullable=True)
    period_end_date = Column(Date, nullable=True)
    status = Column(String(40), nullable=False, default="pending", index=True)
    confirmed_by = Column(Integer, ForeignKey("global_users.id", ondelete="SET NULL"), nullable=True)
    confirmed_at = Column(DateTime(timezone=True), nullable=True)
    remarks = Column(Text, nullable=True)
    custom_field_values = Column(JSON, nullable=False, default=dict)
    is_late_confirm = Column(Boolean, nullable=False, default=False)
    late_confirm_reason = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class TeamChecklistHoliday(Base):
    __tablename__ = "team_checklist_holidays"

    id = Column(Integer, primary_key=True, index=True)
    workspace_id = Column(Integer, ForeignKey("workspace_licenses.id", ondelete="CASCADE"), nullable=False, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="SET NULL"), nullable=True, index=True)
    client_id = Column(Integer, ForeignKey("team_clients.id", ondelete="SET NULL"), nullable=True, index=True)
    holiday_date = Column(Date, nullable=False, index=True)
    holiday_name = Column(String(255), nullable=False)
    description = Column(Text, nullable=True)
    is_weekend_exemption = Column(Boolean, nullable=False, default=False)
    created_by = Column(Integer, ForeignKey("global_users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class TeamChatThread(Base):
    __tablename__ = "team_chat_threads"

    id = Column(Integer, primary_key=True, index=True)
    workspace_id = Column(Integer, ForeignKey("workspace_licenses.id", ondelete="CASCADE"), nullable=False, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="SET NULL"), nullable=True, index=True)
    thread_type = Column(String(40), nullable=False, default="group", index=True)
    name = Column(String(255), nullable=True)
    created_by = Column(Integer, ForeignKey("global_users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class TeamChatMessage(Base):
    __tablename__ = "team_chat_messages"

    id = Column(Integer, primary_key=True, index=True)
    workspace_id = Column(Integer, ForeignKey("workspace_licenses.id", ondelete="CASCADE"), nullable=False, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="SET NULL"), nullable=True, index=True)
    client_id = Column(Integer, ForeignKey("companies.id", ondelete="SET NULL"), nullable=True, index=True)
    thread_id = Column(Integer, ForeignKey("team_chat_threads.id", ondelete="SET NULL"), nullable=True, index=True)
    sender_id = Column(Integer, ForeignKey("global_users.id", ondelete="SET NULL"), nullable=True, index=True)
    author_name = Column(String(255), nullable=False)
    message = Column(Text, nullable=False)
    content = Column(Text, nullable=True)
    mentions = Column(JSON, nullable=False, default=list)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())
    deleted_at = Column(DateTime(timezone=True), nullable=True, index=True)


class TeamChatThreadMember(Base):
    __tablename__ = "team_chat_thread_members"

    id = Column(Integer, primary_key=True, index=True)
    thread_id = Column(Integer, ForeignKey("team_chat_threads.id", ondelete="CASCADE"), nullable=False, index=True)
    user_id = Column(Integer, ForeignKey("global_users.id", ondelete="CASCADE"), nullable=False, index=True)
    role = Column(String(40), nullable=False, default="member")
    last_read_message_id = Column(Integer, ForeignKey("team_chat_messages.id", ondelete="SET NULL"), nullable=True)
    joined_at = Column(DateTime(timezone=True), server_default=func.now())


class TeamAttachment(Base):
    __tablename__ = "team_attachments"

    id = Column(Integer, primary_key=True, index=True)
    workspace_id = Column(Integer, ForeignKey("workspace_licenses.id", ondelete="CASCADE"), nullable=False, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="SET NULL"), nullable=True, index=True)
    entity_type = Column(String(80), nullable=False, index=True)
    entity_id = Column(Integer, nullable=False, index=True)
    original_file_name = Column(String(255), nullable=False)
    stored_file_name = Column(String(255), nullable=False)
    file_path = Column(Text, nullable=False)
    mime_type = Column(String(120), nullable=True)
    file_size = Column(BigInteger, nullable=True)
    uploaded_by = Column(Integer, ForeignKey("global_users.id", ondelete="SET NULL"), nullable=True, index=True)
    description = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    deleted_at = Column(DateTime(timezone=True), nullable=True, index=True)


class TeamShareLink(Base):
    __tablename__ = "team_share_links"

    id = Column(Integer, primary_key=True, index=True)
    workspace_id = Column(Integer, ForeignKey("workspace_licenses.id", ondelete="CASCADE"), nullable=False, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="SET NULL"), nullable=True, index=True)
    client_id = Column(Integer, ForeignKey("companies.id", ondelete="SET NULL"), nullable=True, index=True)
    feature_key = Column(String(80), nullable=True, index=True)
    label = Column(String(255), nullable=True)
    target_path = Column(String(255), nullable=True)
    token = Column(String(120), nullable=False, unique=True, index=True)
    status = Column(String(40), nullable=False, default="active", index=True)
    slug = Column(String(120), nullable=True, index=True)
    name = Column(String(255), nullable=True)
    task_ids = Column(JSON, nullable=False, default=list)
    allowed_columns = Column(JSON, nullable=False, default=list)
    protection = Column(String(40), nullable=False, default="open")
    password_hash = Column(String(255), nullable=True)
    expires_at = Column(DateTime(timezone=True), nullable=True)
    revoked_at = Column(DateTime(timezone=True), nullable=True)
    created_by = Column(String(255), nullable=True)
    view_count = Column(Integer, nullable=False, default=0)
    last_accessed_at = Column(DateTime(timezone=True), nullable=True)
    unlock_attempts = Column(Integer, nullable=False, default=0)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class TeamSavedView(Base):
    __tablename__ = "team_saved_views"

    id = Column(Integer, primary_key=True, index=True)
    workspace_id = Column(Integer, ForeignKey("workspace_licenses.id", ondelete="CASCADE"), nullable=False, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="SET NULL"), nullable=True, index=True)
    client_id = Column(Integer, ForeignKey("companies.id", ondelete="SET NULL"), nullable=True, index=True)
    feature_key = Column(String(80), nullable=True, index=True)
    name = Column(String(255), nullable=True)
    filters_json = Column(JSON, nullable=False, default=dict)
    created_by = Column(String(255), nullable=True)
    user_id = Column(Integer, ForeignKey("global_users.id", ondelete="SET NULL"), nullable=True, index=True)
    view_name = Column(String(255), nullable=True)
    module = Column(String(80), nullable=True, index=True)
    filters = Column(JSON, nullable=False, default=dict)
    sorting = Column(JSON, nullable=False, default=dict)
    grouping = Column(JSON, nullable=False, default=dict)
    columns_json = Column("columns", JSON, nullable=False, default=list)
    is_default = Column(Boolean, nullable=False, default=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class TeamProjectSetting(Base):
    __tablename__ = "team_project_settings"

    id = Column(Integer, primary_key=True, index=True)
    project_id = Column(Integer, ForeignKey("team_projects.id", ondelete="CASCADE"), nullable=False, index=True)
    admins_can_approve = Column(Boolean, nullable=False, default=True)
    only_owner_approves = Column(Boolean, nullable=False, default=False)
    members_can_create_tasks = Column(Boolean, nullable=False, default=True)
    require_rejection_reason = Column(Boolean, nullable=False, default=False)
    allow_multi_project_links = Column(Boolean, nullable=False, default=False)
    auto_approve_owner_tasks = Column(Boolean, nullable=False, default=False)
    auto_approve_admin_tasks = Column(Boolean, nullable=False, default=False)
    approval_tagged_member_id = Column(Integer, ForeignKey("global_users.id", ondelete="SET NULL"), nullable=True)
    escalation_enabled = Column(Boolean, nullable=False, default=False)
    escalation_hours = Column(Integer, nullable=True)
    reminder_interval_hours = Column(Integer, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

from sqlalchemy import Column, Integer, String, DateTime, Text, func, ForeignKey
from app.core.database import Base


class SyncRun(Base):
    __tablename__ = "sync_runs"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    entity_book_id = Column(Integer, ForeignKey("entity_books.id", ondelete="SET NULL"), nullable=True, index=True)
    sync_type = Column(String(50), nullable=False)  # initial, incremental, manual, repair
    module = Column(String(100), nullable=True)  # masters, vouchers, etc.
    status = Column(String(30), nullable=False, default="running")  # running, success, partial, failed
    started_at = Column(DateTime(timezone=True), server_default=func.now())
    finished_at = Column(DateTime(timezone=True), nullable=True)
    records_processed = Column(Integer, default=0)
    records_failed = Column(Integer, default=0)
    total_records = Column(Integer, default=0)
    error_summary = Column(Text, nullable=True)
    triggered_by = Column(String(100), nullable=True)
    date_from = Column(String(10), nullable=True)
    date_to = Column(String(10), nullable=True)
    progress_note = Column(Text, nullable=True)
    windows_done = Column(Integer, default=0)

    strategy = Column(String(30), nullable=False, default="offline_only")
    load_mode = Column(String(30), nullable=False, default="full")
    offline_source_id = Column(Integer, ForeignKey("sync_offline_sources.id", ondelete="SET NULL"), nullable=True, index=True)
    stage = Column(String(50), nullable=True)
    stage_status = Column(String(30), nullable=True)
    last_activity_at = Column(DateTime(timezone=True), nullable=True)
    fallback_reason = Column(Text, nullable=True)
    checkpoint_token = Column(Text, nullable=True)


class SyncOfflineSource(Base):
    __tablename__ = "sync_offline_sources"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    filename = Column(String(255), nullable=False)
    file_size = Column(Integer, nullable=False, default=0)
    uploaded_by = Column(String(100), nullable=True)
    xml_content = Column(Text, nullable=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class SyncAgentJob(Base):
    __tablename__ = "sync_agent_jobs"

    id = Column(Integer, primary_key=True, index=True)
    sync_run_id = Column(Integer, ForeignKey("sync_runs.id", ondelete="CASCADE"), nullable=False, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    entity_book_id = Column(Integer, ForeignKey("entity_books.id", ondelete="SET NULL"), nullable=True, index=True)
    status = Column(String(30), nullable=False, default="queued")  # queued,running,success,failed,cancelled
    agent_id = Column(String(120), nullable=True, index=True)
    target_agent_id = Column(String(120), nullable=True, index=True)
    requested_by_user_id = Column(Integer, ForeignKey("global_users.id", ondelete="SET NULL"), nullable=True, index=True)
    date_from = Column(String(10), nullable=True)
    date_to = Column(String(10), nullable=True)
    payload = Column(Text, nullable=True)
    error_summary = Column(Text, nullable=True)
    assigned_at = Column(DateTime(timezone=True), nullable=True)
    heartbeat_at = Column(DateTime(timezone=True), nullable=True)
    completed_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class SyncCollectorPairing(Base):
    __tablename__ = "sync_collector_pairings"

    id = Column(Integer, primary_key=True, index=True)
    pair_code = Column(String(16), nullable=False, unique=True, index=True)
    agent_id = Column(String(120), nullable=False, index=True)
    collector_version = Column(String(40), nullable=True)
    machine_name = Column(String(255), nullable=True)
    requested_api_base_url = Column(String(500), nullable=True)
    status = Column(String(30), nullable=False, default="pending", index=True)  # pending,completed,claimed,expired
    issued_agent_token = Column(String(255), nullable=True)
    workspace_id = Column(Integer, ForeignKey("workspace_licenses.id", ondelete="SET NULL"), nullable=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="SET NULL"), nullable=True, index=True)
    completed_by_user_id = Column(Integer, ForeignKey("global_users.id", ondelete="SET NULL"), nullable=True, index=True)
    issued_at = Column(DateTime(timezone=True), server_default=func.now())
    expires_at = Column(DateTime(timezone=True), nullable=False, index=True)
    completed_at = Column(DateTime(timezone=True), nullable=True)
    claimed_at = Column(DateTime(timezone=True), nullable=True)


class SyncAgentRegistration(Base):
    __tablename__ = "sync_agent_registrations"

    id = Column(Integer, primary_key=True, index=True)
    agent_id = Column(String(120), nullable=False, unique=True, index=True)
    token_hash = Column(String(128), nullable=False, unique=True, index=True)
    status = Column(String(30), nullable=False, default="active", index=True)  # active,revoked
    collector_version = Column(String(40), nullable=True)
    machine_name = Column(String(255), nullable=True)
    workspace_id = Column(Integer, ForeignKey("workspace_licenses.id", ondelete="SET NULL"), nullable=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="SET NULL"), nullable=True, index=True)
    paired_by_user_id = Column(Integer, ForeignKey("global_users.id", ondelete="SET NULL"), nullable=True, index=True)
    paired_at = Column(DateTime(timezone=True), nullable=True)
    last_seen_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

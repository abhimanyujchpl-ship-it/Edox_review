from sqlalchemy import Boolean, Column, DateTime, ForeignKey, Integer, String, Text, func

from app.core.database import Base


class BrowserAutomationAgent(Base):
    __tablename__ = "browser_automation_agents"

    id = Column(Integer, primary_key=True, index=True)
    agent_id = Column(String(120), nullable=False, unique=True, index=True)
    token_hash = Column(String(128), nullable=False, index=True)
    status = Column(String(30), nullable=False, default="active", index=True)
    version = Column(String(40), nullable=True)
    machine_json = Column(Text, nullable=True)
    capabilities_json = Column(Text, nullable=True)
    workspace_id = Column(Integer, ForeignKey("workspace_licenses.id", ondelete="SET NULL"), nullable=True, index=True)
    paired_by_user_id = Column(Integer, ForeignKey("global_users.id", ondelete="SET NULL"), nullable=True, index=True)
    last_seen_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class BrowserAutomationAgentPairing(Base):
    __tablename__ = "browser_automation_agent_pairings"

    id = Column(Integer, primary_key=True, index=True)
    pair_code = Column(String(16), nullable=False, unique=True, index=True)
    agent_id = Column(String(120), nullable=False, index=True)
    version = Column(String(40), nullable=True)
    machine_json = Column(Text, nullable=True)
    capabilities_json = Column(Text, nullable=True)
    status = Column(String(30), nullable=False, default="pending", index=True)  # pending,completed,claimed,expired
    issued_agent_token = Column(String(255), nullable=True)
    workspace_id = Column(Integer, ForeignKey("workspace_licenses.id", ondelete="SET NULL"), nullable=True, index=True)
    completed_by_user_id = Column(Integer, ForeignKey("global_users.id", ondelete="SET NULL"), nullable=True, index=True)
    issued_at = Column(DateTime(timezone=True), server_default=func.now())
    expires_at = Column(DateTime(timezone=True), nullable=False, index=True)
    completed_at = Column(DateTime(timezone=True), nullable=True)
    claimed_at = Column(DateTime(timezone=True), nullable=True)


class BrowserAutomationJob(Base):
    __tablename__ = "browser_automation_jobs"

    id = Column(Integer, primary_key=True, index=True)
    module = Column(String(60), nullable=False, index=True)
    action = Column(String(120), nullable=False, index=True)
    status = Column(String(30), nullable=False, default="queued", index=True)
    requires_user = Column(Boolean, nullable=False, default=True)
    headless = Column(Boolean, nullable=False, default=False)
    payload_json = Column(Text, nullable=True)
    result_json = Column(Text, nullable=True)
    error_json = Column(Text, nullable=True)
    status_message = Column(Text, nullable=True)
    assigned_agent_id = Column(String(120), nullable=True, index=True)
    workspace_id = Column(Integer, ForeignKey("workspace_licenses.id", ondelete="SET NULL"), nullable=True, index=True)
    entity_id = Column(Integer, ForeignKey("companies.id", ondelete="SET NULL"), nullable=True, index=True)
    created_by_user_id = Column(Integer, ForeignKey("global_users.id", ondelete="SET NULL"), nullable=True, index=True)
    assigned_at = Column(DateTime(timezone=True), nullable=True)
    last_heartbeat_at = Column(DateTime(timezone=True), nullable=True)
    completed_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now(), index=True)
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class BrowserAutomationJobEvent(Base):
    __tablename__ = "browser_automation_job_events"

    id = Column(Integer, primary_key=True, index=True)
    job_id = Column(Integer, ForeignKey("browser_automation_jobs.id", ondelete="CASCADE"), nullable=False, index=True)
    agent_id = Column(String(120), nullable=True, index=True)
    state = Column(String(80), nullable=False, index=True)
    message = Column(Text, nullable=True)
    details_json = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now(), index=True)

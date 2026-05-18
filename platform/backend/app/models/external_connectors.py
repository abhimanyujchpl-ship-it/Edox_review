from sqlalchemy import Boolean, Column, DateTime, ForeignKey, Integer, String, Text, UniqueConstraint, func

from app.core.database import Base


class ExternalConnector(Base):
    __tablename__ = "external_connectors"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(120), nullable=False)
    slug = Column(String(60), nullable=False, unique=True, index=True)
    status = Column(String(40), nullable=False, default="ACTIVE")
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class ClientConnectorCredential(Base):
    __tablename__ = "client_connector_credentials"
    __table_args__ = (
        UniqueConstraint("client_id", "connector_id", name="ux_client_connector_credential"),
    )

    id = Column(Integer, primary_key=True, index=True)
    client_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    connector_id = Column(Integer, ForeignKey("external_connectors.id", ondelete="CASCADE"), nullable=False, index=True)
    login_type = Column(String(10), nullable=False, default="PAN")
    pan = Column(String(20), nullable=True)
    username = Column(String(255), nullable=True)
    encrypted_password = Column(Text, nullable=False)
    tan = Column(String(40), nullable=True)
    status = Column(String(50), nullable=False, default="NOT_AUTHENTICATED")
    last_authenticated_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class ExternalConnectorClientAccess(Base):
    __tablename__ = "external_connector_client_access"
    __table_args__ = (
        UniqueConstraint("user_id", "client_id", name="ux_external_connector_client_access"),
    )

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("global_users.id", ondelete="CASCADE"), nullable=False, index=True)
    client_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    is_active = Column(Boolean, nullable=False, default=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class ConnectorFetchLog(Base):
    __tablename__ = "connector_fetch_logs"

    id = Column(Integer, primary_key=True, index=True)
    client_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    connector_id = Column(Integer, ForeignKey("external_connectors.id", ondelete="CASCADE"), nullable=False, index=True)
    status = Column(String(60), nullable=False)
    message = Column(Text, nullable=True)
    raw_response_path = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class TracesFetchedData(Base):
    __tablename__ = "traces_fetched_data"

    id = Column(Integer, primary_key=True, index=True)
    client_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    connector_credential_id = Column(
        Integer, ForeignKey("client_connector_credentials.id", ondelete="CASCADE"), nullable=False, index=True
    )
    login_type = Column(String(10), nullable=False, default="PAN")
    data_type = Column(String(120), nullable=False)
    financial_year = Column(String(20), nullable=True)
    quarter = Column(String(20), nullable=True)
    payload_json = Column(Text, nullable=False)
    fetched_by_user_id = Column(Integer, ForeignKey("global_users.id", ondelete="SET NULL"), nullable=True, index=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

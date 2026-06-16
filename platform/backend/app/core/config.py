from functools import lru_cache
from pathlib import Path
from typing import List, Optional

from pydantic import field_validator
from pydantic_settings import BaseSettings

BASE_DIR = Path(__file__).resolve().parents[2]
ENV_FILE = BASE_DIR / ".env"


class Settings(BaseSettings):
    DATABASE_URL: str = "postgresql://tally_stock_app:Sai2.0@127.0.0.1:55432/tally_stock_valuation_20260425"
    DATABASE_CONNECT_TIMEOUT_SECONDS: int = 5
    DATABASE_STATEMENT_TIMEOUT_MS: int = 30000
    DATABASE_LOCK_TIMEOUT_MS: int = 5000
    DATABASE_POOL_SIZE: int = 8
    DATABASE_MAX_OVERFLOW: int = 8
    DATABASE_POOL_TIMEOUT_SECONDS: int = 60
    DATABASE_POOL_RECYCLE_SECONDS: int = 1800
    SECRET_KEY: str = "dev-only-change-me"
    ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 480
    TALLY_DEFAULT_HOST: str = "localhost"
    TALLY_DEFAULT_PORT: int = 9000
    RAW_XML_STORAGE: str = "db"
    ALLOWED_ORIGINS: str = "http://localhost:5513,http://127.0.0.1:5513"
    ALLOWED_ORIGIN_REGEX: str = r"^https?://(localhost|127\.0\.0\.1|10(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2}|172\.(?:1[6-9]|2\d|3[0-1])(?:\.\d{1,3}){2})(:\d+)?$"
    ENVIRONMENT: str = "development"
    BACKEND_AUTO_RELOAD: bool = False
    LOG_LEVEL: str = "INFO"
    AGENT_SHARED_TOKEN: str = "change-me-agent-token"
    AGENT_HEARTBEAT_TIMEOUT_MINUTES: int = 20
    COLLECTOR_PUBLIC_API_BASE_URL: str = ""
    BROWSER_AGENT_PUBLIC_API_BASE_URL: str = ""
    MASTER_ADMIN_EMAIL: str = ""
    MASTER_ADMIN_PASSWORD: str = ""
    CONNECTOR_SECRET_KEY: str = ""
    COMPLIANCE_GST_BASE_URL: str = "http://127.0.0.1:5102/api"
    COMPLIANCE_GST_TIMEOUT_SECONDS: float = 120.0
    COMPLIANCE_GST_GATEWAY_TOKEN: str = "change-me-gst-gateway-token"
    COMPLIANCE_26AS_BASE_URL: str = "http://127.0.0.1:3310/api/compliance_26as"
    COMPLIANCE_26AS_TIMEOUT_SECONDS: float = 180.0
    COMPLIANCE_26AS_GATEWAY_TOKEN: str = "change-me-26as-gateway-token"
    TRACKER_BASE_URL: str = "http://127.0.0.1:5201/api"
    TRACKER_TIMEOUT_SECONDS: float = 90.0
    TRACKER_GATEWAY_TOKEN: str = "change-me-tracker-gateway-token"
    PAYROLL_BASE_URL: str = "http://127.0.0.1:5106"
    PAYROLL_TIMEOUT_SECONDS: float = 90.0
    PAYROLL_GATEWAY_TOKEN: str = "change-me-payroll-gateway-token"
    PAYROLL_AUTO_START: bool = True
    PAYROLL_PORT: int = 5106
    STARTUP_SCHEMA_MIGRATIONS_ENABLED: bool = True
    STARTUP_SCHEMA_MIGRATIONS_MAX_SECONDS: int = 25
    STARTUP_SCHEMA_MIGRATIONS_LOCK_TIMEOUT_MS: int = 2000
    STARTUP_SCHEMA_MIGRATIONS_STATEMENT_TIMEOUT_MS: int = 8000
    SMTP_HOST: str = ""
    SMTP_PORT: int = 587
    SMTP_USERNAME: str = ""
    SMTP_PASSWORD: str = ""
    SMTP_USER: str = ""
    SMTP_PASS: str = ""
    SMTP_FROM_EMAIL: str = ""
    SMTP_FROM_NAME: str = "EDOX"
    SMTP_REQUIRE_AUTH: bool = True
    SMTP_USE_TLS: bool = True
    SMTP_USE_SSL: bool = False
    SMTP_TIMEOUT_SECONDS: float = 15.0
    EDOX_APP_URL: str = ""
    MASTER_ADMIN_URL: str = ""
    ZOHO_BOOKS_CLIENT_ID: str = ""
    ZOHO_BOOKS_CLIENT_SECRET: str = ""
    ZOHO_BOOKS_REFRESH_TOKEN: str = ""
    ZOHO_BOOKS_API_DOMAIN: str = "https://www.zohoapis.in"
    ZOHO_BOOKS_ACCOUNTS_DOMAIN: str = "https://accounts.zoho.in"
    ZOHO_BOOKS_ORGANIZATION_ID: str = ""
    TEAM_UPLOAD_DIR: str = "uploads/team"
    TEAM_MAX_ATTACHMENT_FILES: int = 5
    TEAM_MAX_ATTACHMENT_SIZE_BYTES: int = 10 * 1024 * 1024
    TEAM_AUTOMATION_ENABLED: bool = True
    TEAM_AUTOMATION_INTERVAL_SECONDS: int = 900
    TEAM_PUBLIC_SHARE_SECRET: str = ""

    @field_validator("SMTP_PORT", mode="before")
    @classmethod
    def _normalize_smtp_port(cls, value):
        if value is None:
            return 587
        if isinstance(value, str):
            text = value.strip()
            if not text:
                return 587
            return int(text)
        return int(value)

    @field_validator("SMTP_TIMEOUT_SECONDS", mode="before")
    @classmethod
    def _normalize_smtp_timeout(cls, value):
        if value is None:
            return 15.0
        if isinstance(value, str):
            text = value.strip()
            if not text:
                return 15.0
            return float(text)
        return float(value)

    @field_validator("TEAM_MAX_ATTACHMENT_FILES", "TEAM_MAX_ATTACHMENT_SIZE_BYTES", "TEAM_AUTOMATION_INTERVAL_SECONDS", mode="before")
    @classmethod
    def _normalize_team_positive_int(cls, value, info):
        defaults = {
            "TEAM_MAX_ATTACHMENT_FILES": 5,
            "TEAM_MAX_ATTACHMENT_SIZE_BYTES": 10 * 1024 * 1024,
            "TEAM_AUTOMATION_INTERVAL_SECONDS": 900,
        }
        default = defaults.get(info.field_name, 1)
        if value is None:
            return default
        if isinstance(value, str):
            text = value.strip()
            if not text:
                return default
            value = int(text)
        return max(1, int(value))

    @property
    def allowed_origins_list(self) -> List[str]:
        return [o.strip() for o in self.ALLOWED_ORIGINS.split(",") if o.strip()]

    @property
    def allowed_origin_regex(self) -> Optional[str]:
        value = self.ALLOWED_ORIGIN_REGEX.strip()
        return value or None

    class Config:
        env_file = ".env"
        extra = "ignore"


@lru_cache()
def get_settings() -> Settings:
    return Settings()

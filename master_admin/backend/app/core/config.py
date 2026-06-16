from functools import lru_cache
from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    DATABASE_URL: str = "sqlite:///./master_admin.db"
    MASTER_ADMIN_EMAIL: str = ""
    MASTER_ADMIN_USERNAME: str = ""
    MASTER_ADMIN_PASSWORD: str = ""
    MASTER_ADMIN_PASSWORD_HASH: str = ""
    MASTER_ADMIN_JWT_SECRET: str = "change-me-master-admin-secret"
    MASTER_ADMIN_BACKEND_PORT: int = 8117
    MASTER_ADMIN_FRONTEND_PORT: int = 5514
    MASTER_ADMIN_FRONTEND_URL: str = ""
    MASTER_ADMIN_BACKEND_URL: str = ""
    MASTER_ADMIN_ALLOWED_ORIGINS: str = ""
    MASTER_ADMIN_ALLOWED_ORIGIN_REGEX: str = r"^https?://(localhost|127\.0\.0\.1|10(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2}|172\.(?:1[6-9]|2\d|3[0-1])(?:\.\d{1,3}){2})(:\d+)?$"
    MASTER_ADMIN_OTP_EXPIRY_MINUTES: int = 10
    MASTER_ADMIN_EMAIL_HOST: str = ""
    MASTER_ADMIN_EMAIL_PORT: int = 587
    MASTER_ADMIN_EMAIL_USER: str = ""
    MASTER_ADMIN_EMAIL_PASS: str = ""
    MASTER_ADMIN_EMAIL_FROM: str = ""
    SMTP_HOST: str = ""
    SMTP_PORT: int = 587
    SMTP_USERNAME: str = ""
    SMTP_PASSWORD: str = ""
    SMTP_USER: str = ""
    SMTP_PASS: str = ""
    SMTP_FROM_EMAIL: str = ""
    SMTP_FROM_NAME: str = "EDOX"
    SMTP_USE_TLS: bool = True
    SMTP_USE_SSL: bool = False
    SMTP_TIMEOUT_SECONDS: float = 15
    EDOX_APP_URL: str = ""
    MASTER_ADMIN_URL: str = ""
    MASTER_ADMIN_TOKEN_EXPIRE_MINUTES: int = 480
    EDOX_FRONTEND_URL: str = ""
    EDOX_BACKEND_URL: str = ""

    class Config:
        env_file = ("../../platform/backend/.env", ".env")
        extra = "ignore"


@lru_cache()
def get_settings() -> Settings:
    return Settings()

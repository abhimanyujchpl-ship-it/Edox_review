from functools import lru_cache
from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    DATABASE_URL: str
    MASTER_ADMIN_EMAIL: str = ""
    MASTER_ADMIN_USERNAME: str = ""
    MASTER_ADMIN_PASSWORD: str = ""
    MASTER_ADMIN_PASSWORD_HASH: str = ""
    MASTER_ADMIN_JWT_SECRET: str = "change-me-master-admin-secret"
    MASTER_ADMIN_BACKEND_PORT: int = 8017
    MASTER_ADMIN_FRONTEND_PORT: int = 5014
    MASTER_ADMIN_OTP_EXPIRY_MINUTES: int = 10
    MASTER_ADMIN_EMAIL_HOST: str = ""
    MASTER_ADMIN_EMAIL_PORT: int = 587
    MASTER_ADMIN_EMAIL_USER: str = ""
    MASTER_ADMIN_EMAIL_PASS: str = ""
    MASTER_ADMIN_EMAIL_FROM: str = ""
    MASTER_ADMIN_TOKEN_EXPIRE_MINUTES: int = 480
    EDOX_FRONTEND_URL: str = ""
    EDOX_BACKEND_URL: str = ""

    class Config:
        env_file = ".env"


@lru_cache()
def get_settings() -> Settings:
    return Settings()

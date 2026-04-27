from pydantic_settings import BaseSettings
from functools import lru_cache
from typing import List


class Settings(BaseSettings):
    DATABASE_URL: str
    SECRET_KEY: str
    ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 480
    TALLY_DEFAULT_HOST: str = "localhost"
    TALLY_DEFAULT_PORT: int = 9000
    RAW_XML_STORAGE: str = "db"
    ALLOWED_ORIGINS: str = "http://localhost:5173,http://localhost:5175,http://localhost:5177"
    ENVIRONMENT: str = "development"
    LOG_LEVEL: str = "INFO"
    GOOGLE_CLIENT_ID: str = ""
    GOOGLE_CLIENT_SECRET: str = ""
    GOOGLE_REDIRECT_URI: str = "http://localhost:8007/api/auth/google/callback"

    @property
    def allowed_origins_list(self) -> List[str]:
        return [o.strip() for o in self.ALLOWED_ORIGINS.split(",") if o.strip()]

    class Config:
        env_file = ".env"


@lru_cache()
def get_settings() -> Settings:
    return Settings()

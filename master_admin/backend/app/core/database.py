from sqlalchemy import create_engine
from sqlalchemy.orm import declarative_base, sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import get_settings

settings = get_settings()

database_url = settings.DATABASE_URL.strip()

if database_url.startswith("sqlite"):
    # Support SQLite fallback for local/dev startup without external DB.
    sqlite_connect_args = {"check_same_thread": False}
    if database_url in ("sqlite://", "sqlite:///:memory:"):
        engine = create_engine(
            database_url,
            connect_args=sqlite_connect_args,
            poolclass=StaticPool,
            pool_pre_ping=True,
        )
    else:
        engine = create_engine(database_url, connect_args=sqlite_connect_args, pool_pre_ping=True)
else:
    engine = create_engine(database_url, pool_pre_ping=True)

SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()

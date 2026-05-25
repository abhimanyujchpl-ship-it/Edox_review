import logging
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker, declarative_base
from app.core.config import get_settings

settings = get_settings()

def _is_local_database(url: str) -> bool:
    txt = (url or "").lower()
    return "localhost" in txt or "127.0.0.1" in txt


def _is_supabase_database(url: str) -> bool:
    txt = (url or "").lower()
    return "supabase.com" in txt


pool_size = settings.DATABASE_POOL_SIZE
max_overflow = settings.DATABASE_MAX_OVERFLOW
pool_timeout = settings.DATABASE_POOL_TIMEOUT_SECONDS
pool_recycle = settings.DATABASE_POOL_RECYCLE_SECONDS

if _is_supabase_database(settings.DATABASE_URL):
    # The app refresh path fans out across auth, entity, and module APIs. A
    # tiny client-side pool causes unrelated pages to stall behind long pollers.
    pool_size = max(8, settings.DATABASE_POOL_SIZE)
    max_overflow = max(8, settings.DATABASE_MAX_OVERFLOW)
    pool_timeout = max(5, min(settings.DATABASE_POOL_TIMEOUT_SECONDS, 15))
elif _is_local_database(settings.DATABASE_URL):
    # Local dev should avoid large idle pools.
    pool_size = max(2, min(settings.DATABASE_POOL_SIZE, 4))
    max_overflow = max(2, min(settings.DATABASE_MAX_OVERFLOW, 4))
    pool_timeout = max(5, min(settings.DATABASE_POOL_TIMEOUT_SECONDS, 15))

engine = create_engine(
    settings.DATABASE_URL,
    pool_pre_ping=True,
    pool_size=pool_size,
    max_overflow=max_overflow,
    pool_timeout=pool_timeout,
    pool_recycle=pool_recycle,
    pool_use_lifo=True,
)
pool_desc = f"QueuePool(pool_size={pool_size}, max_overflow={max_overflow})"
SessionLocal = sessionmaker(
    autocommit=False,
    autoflush=False,
    bind=engine,
    expire_on_commit=False,
)
Base = declarative_base()

logging.getLogger(__name__).info(
    "SQLAlchemy engine configured (%s, pool_timeout=%s, pool_recycle=%s).",
    pool_desc,
    pool_timeout,
    pool_recycle,
)


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()

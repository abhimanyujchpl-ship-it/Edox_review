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


if _is_supabase_database(settings.DATABASE_URL):
    # Supabase session mode: keep pool extremely small to avoid max-client exhaustion.
    pool_size = 1
    max_overflow = 1
    engine = create_engine(
        settings.DATABASE_URL,
        pool_pre_ping=True,
        pool_size=pool_size,
        max_overflow=max_overflow,
        pool_timeout=settings.DATABASE_POOL_TIMEOUT_SECONDS,
        pool_recycle=300,
        pool_use_lifo=True,
    )
    pool_desc = f"QueuePool(pool_size={pool_size}, max_overflow={max_overflow})"
elif _is_local_database(settings.DATABASE_URL):
    # Local dev should keep a tiny pool to avoid idle client buildup.
    pool_size = 1
    max_overflow = 1
    engine = create_engine(
        settings.DATABASE_URL,
        pool_pre_ping=True,
        pool_size=pool_size,
        max_overflow=max_overflow,
        pool_timeout=settings.DATABASE_POOL_TIMEOUT_SECONDS,
        pool_recycle=300,
        pool_use_lifo=True,
    )
    pool_desc = f"QueuePool(pool_size={pool_size}, max_overflow={max_overflow})"
else:
    # Supabase session pooling is sensitive to many concurrent clients.
    pool_size = 3
    max_overflow = 2
    engine = create_engine(
        settings.DATABASE_URL,
        pool_pre_ping=True,
        pool_size=pool_size,
        max_overflow=max_overflow,
        pool_timeout=settings.DATABASE_POOL_TIMEOUT_SECONDS,
        pool_recycle=300,
        pool_use_lifo=True,
    )
    pool_desc = f"QueuePool(pool_size={pool_size}, max_overflow={max_overflow})"
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()

logging.getLogger(__name__).info(
    "SQLAlchemy engine configured (%s, pool_recycle=300).",
    pool_desc,
)


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker, declarative_base
from app.core.config import get_settings

settings = get_settings()

database_url_l = (settings.DATABASE_URL or "").lower()
is_supabase_pooler = "supabase.com" in database_url_l and "pooler" in database_url_l

# Supabase session-pooler environments can hit max-client errors quickly when
# multiple dev backend instances are running, but a pool of 1/0 causes frequent
# QueuePool timeouts under normal UI polling. Keep it conservative, not tiny.
pool_size = settings.DATABASE_POOL_SIZE
max_overflow = settings.DATABASE_MAX_OVERFLOW
if is_supabase_pooler:
    pool_size = max(2, settings.DATABASE_POOL_SIZE)
    max_overflow = max(1, settings.DATABASE_MAX_OVERFLOW)

engine = create_engine(
    settings.DATABASE_URL,
    pool_pre_ping=True,
    pool_size=pool_size,
    max_overflow=max_overflow,
    pool_timeout=settings.DATABASE_POOL_TIMEOUT_SECONDS,
    pool_recycle=settings.DATABASE_POOL_RECYCLE_SECONDS,
    pool_use_lifo=True,
)
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()

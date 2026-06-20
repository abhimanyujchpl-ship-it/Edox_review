import logging
from time import perf_counter

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from slowapi.errors import RateLimitExceeded
from slowapi.middleware import SlowAPIMiddleware
from slowapi import _rate_limit_exceeded_handler
from sqlalchemy import func, text

from app.api import auth, dashboard, features, licenses, settings as settings_api, users, workspaces
from app.core.config import get_settings
from app.core.database import Base, SessionLocal, engine
from app.core.limiter import limiter
from app.core.security import hash_password, verify_password
from app.models import master_admin, tenancy, user  # noqa: F401
from app.models.user import GlobalUser

settings = get_settings()
logging.basicConfig(level=logging.INFO)

Base.metadata.create_all(bind=engine)


def _split_csv(value: str) -> list[str]:
    return [item.strip().rstrip("/") for item in (value or "").split(",") if item.strip()]


def _cors_origins() -> list[str]:
    origins = [
        f"http://127.0.0.1:{settings.MASTER_ADMIN_FRONTEND_PORT}",
        f"http://localhost:{settings.MASTER_ADMIN_FRONTEND_PORT}",
        *(_split_csv(settings.MASTER_ADMIN_ALLOWED_ORIGINS)),
    ]
    if settings.MASTER_ADMIN_FRONTEND_URL.strip():
        origins.append(settings.MASTER_ADMIN_FRONTEND_URL.strip().rstrip("/"))
    if settings.EDOX_FRONTEND_URL.strip():
        origins.append(settings.EDOX_FRONTEND_URL.strip().rstrip("/"))
    return list(dict.fromkeys(origin for origin in origins if origin))


def _column_exists(columns: list[dict], name: str) -> bool:
    normalized = name.strip().lower()
    return any(str(row.get("name", "")).strip().lower() == normalized for row in columns)


def _ensure_license_columns() -> None:
    with engine.connect() as conn:
        dialect = conn.dialect.name.lower()
        if dialect == "sqlite":
            rows = conn.execute(text("PRAGMA table_info(licenses)")).mappings().all()
            statements = []
            if not _column_exists(rows, "license_name"):
                statements.append("ALTER TABLE licenses ADD COLUMN license_name VARCHAR(255)")
            if not _column_exists(rows, "plan_name"):
                statements.append("ALTER TABLE licenses ADD COLUMN plan_name VARCHAR(255)")
            if not _column_exists(rows, "plan_type"):
                statements.append("ALTER TABLE licenses ADD COLUMN plan_type VARCHAR(120)")
            if not _column_exists(rows, "owner_role"):
                statements.append("ALTER TABLE licenses ADD COLUMN owner_role VARCHAR(40) DEFAULT 'business_owner'")
            if not _column_exists(rows, "start_date"):
                statements.append("ALTER TABLE licenses ADD COLUMN start_date DATETIME")
            if not _column_exists(rows, "renewal_date"):
                statements.append("ALTER TABLE licenses ADD COLUMN renewal_date DATETIME")
            if not _column_exists(rows, "permission_version"):
                statements.append("ALTER TABLE licenses ADD COLUMN permission_version INTEGER DEFAULT 1")
            for stmt in statements:
                conn.execute(text(stmt))
            if statements:
                conn.commit()
            conn.execute(text("UPDATE licenses SET owner_role = COALESCE(owner_role, 'business_owner')"))
            conn.execute(text("UPDATE licenses SET permission_version = COALESCE(permission_version, 1)"))
            conn.execute(text("UPDATE licenses SET start_date = COALESCE(start_date, issued_at)"))
            conn.commit()
            return

        try:
            conn.execute(text("ALTER TABLE licenses ADD COLUMN IF NOT EXISTS license_name VARCHAR(255)"))
            conn.execute(text("ALTER TABLE licenses ADD COLUMN IF NOT EXISTS plan_name VARCHAR(255)"))
            conn.execute(text("ALTER TABLE licenses ADD COLUMN IF NOT EXISTS plan_type VARCHAR(120)"))
            conn.execute(text("ALTER TABLE licenses ADD COLUMN IF NOT EXISTS owner_role VARCHAR(40) DEFAULT 'business_owner'"))
            conn.execute(text("ALTER TABLE licenses ADD COLUMN IF NOT EXISTS start_date TIMESTAMPTZ"))
            conn.execute(text("ALTER TABLE licenses ADD COLUMN IF NOT EXISTS renewal_date TIMESTAMPTZ"))
            conn.execute(text("ALTER TABLE licenses ADD COLUMN IF NOT EXISTS permission_version INTEGER DEFAULT 1"))
            conn.execute(text("UPDATE licenses SET owner_role = COALESCE(owner_role, 'business_owner')"))
            conn.execute(text("UPDATE licenses SET permission_version = COALESCE(permission_version, 1)"))
            conn.execute(text("UPDATE licenses SET start_date = COALESCE(start_date, issued_at)"))
            conn.commit()
        except Exception as exc:  # noqa: BLE001
            logging.warning("Master admin schema ensure skipped due to DB error: %s", exc)
            conn.rollback()


_ensure_license_columns()
logging.info("MASTER_ADMIN_USERNAME loaded: %s", "yes" if settings.MASTER_ADMIN_USERNAME.strip() else "no")
logging.info("MASTER_ADMIN_EMAIL loaded: %s", "yes" if settings.MASTER_ADMIN_EMAIL.strip() else "no")
logging.info("MASTER_ADMIN_PASSWORD loaded: %s", "yes" if settings.MASTER_ADMIN_PASSWORD.strip() else "no")
logging.info("MASTER_ADMIN_PASSWORD_HASH loaded: %s", "yes" if settings.MASTER_ADMIN_PASSWORD_HASH.strip() else "no")
logging.info("MASTER_ADMIN_JWT_SECRET loaded: %s", "yes" if settings.MASTER_ADMIN_JWT_SECRET.strip() else "no")

app = FastAPI(title="Edox Master Admin Backend", version="1.0.0")
app.state.limiter = limiter
app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)
app.add_middleware(SlowAPIMiddleware)

app.add_middleware(
    CORSMiddleware,
    allow_origins=_cors_origins(),
    allow_origin_regex=settings.MASTER_ADMIN_ALLOWED_ORIGIN_REGEX.strip() or None,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)


@app.middleware("http")
async def log_request_timing(request: Request, call_next):
    started = perf_counter()
    try:
        response = await call_next(request)
    except Exception:
        duration_ms = int((perf_counter() - started) * 1000)
        logging.exception(
            "Master Admin request failed: %s %s 500 %dms",
            request.method,
            request.url.path,
            duration_ms,
        )
        if duration_ms > 2000:
            logging.warning(
                "Slow Master Admin request: %s %s took %dms",
                request.method,
                request.url.path,
                duration_ms,
            )
        raise

    duration_ms = int((perf_counter() - started) * 1000)
    logging.info("%s %s %d %dms", request.method, request.url.path, response.status_code, duration_ms)
    if duration_ms > 2000:
        logging.warning("Slow Master Admin request: %s %s took %dms", request.method, request.url.path, duration_ms)
    return response


app.include_router(auth.router)
app.include_router(dashboard.router)
app.include_router(features.router)
app.include_router(settings_api.router)
app.include_router(licenses.router)
app.include_router(users.router)
app.include_router(workspaces.router)


@app.on_event("startup")
def seed_master_admin_user() -> None:
    email = settings.MASTER_ADMIN_EMAIL.strip().lower()
    username = settings.MASTER_ADMIN_USERNAME.strip() or (email.split("@", 1)[0] if email else "")
    if not email and not username:
        logging.warning("Master admin seed skipped: MASTER_ADMIN_EMAIL/USERNAME missing")
        return

    db = SessionLocal()
    try:
        existing = None
        if email:
            existing = db.query(GlobalUser).filter(func.lower(GlobalUser.email) == email).first()
        if not existing and username:
            existing = db.query(GlobalUser).filter(func.lower(GlobalUser.username) == username.lower()).first()

        password_hash = settings.MASTER_ADMIN_PASSWORD_HASH.strip()
        if not password_hash:
            if not settings.MASTER_ADMIN_PASSWORD:
                logging.warning("Master admin seed skipped: password not provided")
                return
            password_hash = hash_password(settings.MASTER_ADMIN_PASSWORD)

        if existing:
            existing.role = "MASTER_ADMIN"
            existing.is_active = True
            if settings.MASTER_ADMIN_PASSWORD and not verify_password(settings.MASTER_ADMIN_PASSWORD, existing.password_hash):
                existing.password_hash = hash_password(settings.MASTER_ADMIN_PASSWORD)
            db.add(existing)
            db.commit()
            return

        db.add(
            GlobalUser(
                username=username or "masteradmin",
                full_name="Master Admin",
                email=email or f"{username}@local.app",
                role="MASTER_ADMIN",
                is_active=True,
                password_hash=password_hash,
            )
        )
        db.commit()
    finally:
        db.close()


@app.get("/health")
def health() -> dict:
    return {"status": "ok", "service": "master-admin"}

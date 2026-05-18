import logging

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from slowapi.errors import RateLimitExceeded
from slowapi.middleware import SlowAPIMiddleware
from slowapi import _rate_limit_exceeded_handler
from sqlalchemy import func

from app.api import auth, dashboard, features, licenses, users, workspaces
from app.core.config import get_settings
from app.core.database import Base, SessionLocal, engine
from app.core.limiter import limiter
from app.core.security import hash_password, verify_password
from app.models import master_admin, tenancy, user  # noqa: F401
from app.models.user import GlobalUser

settings = get_settings()
logging.basicConfig(level=logging.INFO)

Base.metadata.create_all(bind=engine)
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
    allow_origins=[
        f"http://127.0.0.1:{settings.MASTER_ADMIN_FRONTEND_PORT}",
        f"http://localhost:{settings.MASTER_ADMIN_FRONTEND_PORT}",
    ],
    allow_origin_regex=r"^https?://(localhost|127\.0\.0\.1)(:\d+)?$",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth.router)
app.include_router(dashboard.router)
app.include_router(features.router)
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

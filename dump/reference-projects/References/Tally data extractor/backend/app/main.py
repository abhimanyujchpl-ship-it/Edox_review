import logging
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import text
from slowapi import _rate_limit_exceeded_handler
from slowapi.errors import RateLimitExceeded
from app.core.config import get_settings
from app.core.limiter import limiter
from app.core.database import engine, Base, SessionLocal
from app.core.schema_patch import ensure_workspace_schema
from app.api import (
    auth, companies, sync_api, reports, workspaces, financials, books_review,
    trial_balance, adjustments, mapping_api, disclosures, documents,
    validation_api, schedules, analytics_api, search_api, export_api,
    cost_centres, reporting_entities, settings as settings_api,
)
from app.models import audit, financial, system_setting  # noqa: F401 — ensure table creation
from app.models import trial_balance as tb_models, adjustment, mapping, disclosure, document  # noqa: F401

settings = get_settings()

# Configure logging
logging.basicConfig(
    level=getattr(logging, settings.LOG_LEVEL.upper(), logging.INFO),
    format="%(asctime)s %(levelname)s %(name)s: %(message)s",
)

# Rate limiter
# (limiter imported from app.core.limiter)

# Create all tables
Base.metadata.create_all(bind=engine)
ensure_workspace_schema(engine)

app = FastAPI(
    title="Tally Data Extractor",
    version="1.0.0",
    description="Extract, store, and report on TallyPrime data",
)

app.state.limiter = limiter
app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.allowed_origins_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth.router)
app.include_router(workspaces.router)
app.include_router(companies.router)
app.include_router(reporting_entities.router)
app.include_router(sync_api.router)
app.include_router(reports.router)
app.include_router(financials.router)
app.include_router(books_review.router)
app.include_router(trial_balance.router)
app.include_router(adjustments.router)
app.include_router(mapping_api.router)
app.include_router(disclosures.router)
app.include_router(documents.router)
app.include_router(validation_api.router)
app.include_router(schedules.router)
app.include_router(analytics_api.router)
app.include_router(search_api.router)
app.include_router(export_api.router)
app.include_router(cost_centres.router)
app.include_router(settings_api.router)


@app.on_event("startup")
def cleanup_orphaned_sync_runs():
    """On startup, mark any still-running sync runs as failed.

    Background tasks are killed instantly when uvicorn reloads (file-watch or
    CTRL+C), leaving sync_runs stuck in 'running'/'queued' forever.  This hook
    cleans them up so the UI never shows a permanently-spinning row.
    """
    db = SessionLocal()
    try:
        result = db.execute(
            text("""
                UPDATE sync_runs
                SET status       = :status,
                    finished_at  = NOW(),
                    error_summary = :msg
                WHERE status IN ('running', 'queued')
            """),
            {
                "status": "failed",
                "msg": "Sync interrupted: server restarted while sync was in progress. Please re-trigger.",
            },
        )
        if result.rowcount:
            db.commit()
            logging.getLogger(__name__).warning(
                f"Cleaned up {result.rowcount} orphaned sync run(s) on startup."
            )
        else:
            db.commit()
    except Exception as e:
        logging.getLogger(__name__).error(f"Startup sync cleanup failed: {e}")
        db.rollback()
    finally:
        db.close()


@app.get("/api/health")
def health():
    try:
        db = SessionLocal()
        db.execute(text("SELECT 1"))
        db.close()
        db_status = "connected"
    except Exception:
        db_status = "disconnected"
    return {"status": "ok", "version": "1.0.0", "database": db_status, "environment": settings.ENVIRONMENT}


if __name__ == "__main__":
    import uvicorn

    is_dev = settings.ENVIRONMENT == "development"
    uvicorn.run("app.main:app", host="127.0.0.1", port=8007, reload=is_dev)

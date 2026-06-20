from datetime import date, datetime, timedelta, timezone
from pathlib import Path
import json
import logging
import secrets
import time
import zipfile

from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, Header, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse
from sqlalchemy import func as sqlfunc, or_
from sqlalchemy.exc import OperationalError, TimeoutError as SATimeoutError
from sqlalchemy.orm import Session

from app.core.auth_utils import generate_session_token, hash_session_token
from app.core.database import get_db
from app.core.config import get_settings
from app.core.license_access import resolve_user_workspace
from app.core.security import LocalAuthUser, get_current_user
from app.models.company import Company
from app.models.raw_xml import RawXmlStore
from app.models.sync import SyncAgentJob, SyncAgentRegistration, SyncCollectorPairing, SyncOfflineSource, SyncRun
from app.models.tenancy import EntityBook
from app.models.voucher import VoucherCostAllocation, VoucherHeader, VoucherInventoryLine, VoucherLedgerLine, VoucherTaxLine
from app.schemas.sync import (
    AgentBatchIn,
    AgentJobOut,
    AgentMastersBatchIn,
    AgentPollStatusOut,
    AgentTallyDatesIn,
    AgentXmlBatchIn,
    CollectorBootstrapOut,
    CollectorPairCompleteIn,
    CollectorPairCompleteOut,
    CollectorPairPollIn,
    CollectorPairPollOut,
    CollectorPairResetIn,
    CollectorPairResetOut,
    CollectorPairStartIn,
    CollectorPairStartOut,
    OfflineSourceOut,
    SyncResumeIn,
    SyncRunOut,
    SyncTrigger,
)
from app.modules.connectors.services import xml_parser
from app.modules.connectors.services.sync_engine import _upsert_vouchers_from_parsed, import_master_xml_payload

router = APIRouter(prefix="/api/sync", tags=["Sync"])
legacy_router = APIRouter(prefix="/sync", tags=["Sync Legacy"])
settings = get_settings()
logger = logging.getLogger(__name__)
STARTUP_INTERRUPTED_MSG = "Sync interrupted: server restarted while sync was in progress. Resume from checkpoint or re-trigger."
STARTUP_INTERRUPTED_MSG_LEGACY = "Sync interrupted: server restarted while sync was in progress. Please re-trigger."
STALE_INTERRUPTED_MSG = "Sync stalled or interrupted while worker was inactive. Resume from checkpoint or re-trigger."
STALE_INTERRUPTED_PARTIAL_MSG = "Sync stalled after partial import while worker was inactive. Use Resume from checkpoint to continue."
_LAST_STALE_SCAN_AT: datetime | None = None
_STALE_SCAN_MIN_INTERVAL_SECONDS = 15


def _is_startup_interrupted_error(message: str | None) -> bool:
    txt = (message or "").strip()
    return txt in {STARTUP_INTERRUPTED_MSG, STARTUP_INTERRUPTED_MSG_LEGACY}


def _normalize_interrupted_error_text(run: SyncRun) -> bool:
    """Convert legacy startup-interrupted wording into current stale wording."""
    if not _is_startup_interrupted_error(run.error_summary):
        return False

    processed = int(run.records_processed or 0)
    if processed > 0:
        run.status = "partial"
        run.stage_status = "partial"
        run.error_summary = STALE_INTERRUPTED_PARTIAL_MSG
        if not run.progress_note:
            run.progress_note = (
                f"Recovered as partial ({processed:,} processed); use Resume from checkpoint to continue."
            )
    else:
        run.error_summary = STALE_INTERRUPTED_MSG
        if run.status not in ("failed", "cancelled"):
            run.status = "failed"
        if run.stage_status not in ("failed", "cancelled"):
            run.stage_status = "failed"
    return True


def _stale_timeout_seconds_for_run(run: SyncRun, default_minutes: int) -> int:
    timeout_seconds = max(1, int(default_minutes)) * 60
    module = (run.module or "").strip().lower()
    strategy = (run.strategy or "").strip().lower()
    stage = (run.stage or "").strip().lower()
    if module == "vouchers" and strategy == "offline_only":
        # Voucher sync can spend long uninterrupted time in fetch/parse/upsert stages
        # for high-volume books; avoid false "worker inactive" failures.
        if stage in {"init", "live_primary", "live_retry", "offline_import", "enrich", "queued"}:
            timeout_seconds = max(timeout_seconds, 6 * 60 * 60)
    return timeout_seconds


def _resolve_api_base_url(request: Request) -> str:
    configured = (getattr(settings, "COLLECTOR_PUBLIC_API_BASE_URL", "") or "").strip().rstrip("/")
    if configured:
        return configured
    return f"{str(request.base_url).rstrip('/')}/api"


def _generate_pair_code() -> str:
    # Human-friendly (no 0/O/1/I confusion) 8-char code.
    alphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"
    return "".join(secrets.choice(alphabet) for _ in range(8))


def _verify_agent_token(db: Session, x_agent_token: str | None, *, agent_id: str | None = None) -> SyncAgentRegistration | None:
    if not x_agent_token:
        raise HTTPException(status_code=401, detail="Missing agent token")

    if secrets.compare_digest(x_agent_token, settings.AGENT_SHARED_TOKEN):
        return None

    token_hash = hash_session_token(x_agent_token)
    registration = (
        db.query(SyncAgentRegistration)
        .filter(SyncAgentRegistration.token_hash == token_hash)
        .filter(SyncAgentRegistration.status == "active")
        .first()
    )
    if not registration:
        raise HTTPException(status_code=401, detail="Invalid agent token")

    if agent_id and registration.agent_id and registration.agent_id != agent_id:
        raise HTTPException(status_code=401, detail="Token is not valid for this agent_id")

    now_utc = datetime.now(timezone.utc)
    if not registration.last_seen_at or (now_utc - registration.last_seen_at).total_seconds() > 60:
        registration.last_seen_at = now_utc
    return registration


def _agent_registration_workspace_id(db: Session, registration: SyncAgentRegistration | None) -> int | None:
    if not registration:
        return None
    workspace_id = getattr(registration, "workspace_id", None)
    if workspace_id:
        return int(workspace_id)
    if registration.company_id:
        workspace_id = (
            db.query(Company.workspace_id)
            .filter(Company.id == registration.company_id)
            .scalar()
        )
        if workspace_id:
            registration.workspace_id = int(workspace_id)
            return int(workspace_id)
    return None


def _company_workspace_id(db: Session, company_id: int | None) -> int | None:
    if not company_id:
        return None
    workspace_id = db.query(Company.workspace_id).filter(Company.id == company_id).scalar()
    return int(workspace_id) if workspace_id else None


def _requested_agent_capabilities(capabilities: str | None) -> set[str]:
    requested_caps = {
        item.strip().lower()
        for item in (capabilities or "vouchers").split(",")
        if item.strip()
    }
    return requested_caps or {"vouchers"}


def _required_agent_capabilities(module_name: str | None) -> set[str]:
    module_norm = (module_name or "all").strip().lower()
    if module_norm == "dates":
        return {"dates"}
    if module_norm == "vouchers":
        return {"vouchers"}
    if module_norm == "masters":
        return {"masters"}
    return {"masters", "vouchers"}


def _parse_version_tuple(raw: str | None) -> tuple[int, ...]:
    parts: list[int] = []
    for item in (raw or "").strip().split("."):
        if not item.isdigit():
            break
        parts.append(int(item))
    return tuple(parts)


def _collector_version_at_least(registration: SyncAgentRegistration | None, minimum: tuple[int, ...]) -> bool:
    if registration is None:
        return False
    current = _parse_version_tuple(registration.collector_version)
    if not current:
        return False
    width = max(len(current), len(minimum))
    return current + (0,) * (width - len(current)) >= minimum + (0,) * (width - len(minimum))


def _find_user_collector_registration(
    db: Session,
    *,
    workspace_id: int,
    user_id: int,
    company_id: int | None,
) -> SyncAgentRegistration | None:
    q = (
        db.query(SyncAgentRegistration)
        .filter(SyncAgentRegistration.workspace_id == workspace_id)
        .filter(SyncAgentRegistration.paired_by_user_id == user_id)
        .filter(SyncAgentRegistration.status == "active")
    )
    if company_id is not None:
        q = q.filter(or_(SyncAgentRegistration.company_id == company_id, SyncAgentRegistration.company_id.is_(None)))
        q = q.order_by((SyncAgentRegistration.company_id == company_id).desc())
    else:
        q = q.filter(SyncAgentRegistration.company_id.is_(None))

    return (
        q.order_by(
            SyncAgentRegistration.last_seen_at.desc(),
            SyncAgentRegistration.paired_at.desc(),
            SyncAgentRegistration.id.desc(),
        )
        .first()
    )


def _ensure_user_collector_registration(
    db: Session,
    *,
    workspace_id: int,
    user_id: int,
    company_id: int | None,
) -> SyncAgentRegistration:
    registration = _find_user_collector_registration(
        db,
        workspace_id=workspace_id,
        user_id=user_id,
        company_id=company_id,
    )
    if registration:
        if not _collector_version_at_least(registration, (4, 3)):
            raise HTTPException(
                status_code=409,
                detail=(
                    "Your paired Collector V2 is outdated. Download Collector V2 again, "
                    "run version 4.3 or newer, pair it if needed, then retry."
                ),
            )
        return registration

    scoped_registration = (
        db.query(SyncAgentRegistration)
        .filter(SyncAgentRegistration.workspace_id == workspace_id)
        .filter(SyncAgentRegistration.paired_by_user_id == user_id)
        .filter(SyncAgentRegistration.status == "active")
        .order_by(SyncAgentRegistration.last_seen_at.desc(), SyncAgentRegistration.id.desc())
        .first()
    )
    if scoped_registration and scoped_registration.company_id:
        raise HTTPException(
            status_code=409,
            detail=(
                "Your Collector V2 is paired to a different company scope. "
                "Reset and pair the collector again for this license, then retry."
            ),
        )

    raise HTTPException(
        status_code=409,
        detail=(
            "No paired Collector V2 found for your user in this license. "
            "Open Collector V2 on the Tally computer, pair it from Sync, then retry."
        ),
    )


def _select_queued_agent_job(
    db: Session,
    registration: SyncAgentRegistration | None,
    requested_caps: set[str],
    agent_id: str | None = None,
) -> tuple[SyncAgentJob | None, SyncRun | None, AgentPollStatusOut]:
    paired_workspace_id = _agent_registration_workspace_id(db, registration)
    normalized_agent_id = (agent_id or "").strip()
    queued_query = db.query(SyncAgentJob).filter(SyncAgentJob.status == "queued")
    if normalized_agent_id:
        queued_query = queued_query.filter(
            or_(
                SyncAgentJob.target_agent_id.is_(None),
                SyncAgentJob.target_agent_id == normalized_agent_id,
            )
        )
    else:
        queued_query = queued_query.filter(SyncAgentJob.target_agent_id.is_(None))
    queued_rows = queued_query.order_by(SyncAgentJob.id.asc()).all()
    queued_count = len(queued_rows)
    skipped_workspace = 0
    skipped_target = 0
    skipped_capability = 0
    skipped_cancelled = 0
    compatible_count = 0
    selected_job: SyncAgentJob | None = None
    selected_run: SyncRun | None = None

    for candidate in queued_rows:
        candidate_run = db.query(SyncRun).filter(SyncRun.id == candidate.sync_run_id).first()
        if not candidate_run or candidate_run.status == "cancelled":
            candidate.status = "cancelled"
            skipped_cancelled += 1
            continue

        if paired_workspace_id:
            candidate_workspace_id = _company_workspace_id(db, candidate.company_id)
            if candidate_workspace_id != paired_workspace_id:
                skipped_workspace += 1
                continue

        target_agent_id = (getattr(candidate, "target_agent_id", None) or "").strip()
        if target_agent_id and normalized_agent_id != target_agent_id:
            skipped_target += 1
            continue

        required_caps = _required_agent_capabilities(candidate_run.module)
        if not required_caps.issubset(requested_caps):
            skipped_capability += 1
            continue
        if (candidate_run.module or "").strip().lower() in {"dates", "masters", "vouchers"}:
            if not _collector_version_at_least(registration, (4, 3)):
                skipped_capability += 1
                continue

        compatible_count += 1
        if selected_job is None:
            selected_job = candidate
            selected_run = candidate_run

    if compatible_count > 0:
        detail = "Queued compatible job is available."
    elif queued_count == 0:
        detail = "No queued sync jobs."
    elif skipped_workspace > 0:
        detail = "Queued jobs exist, but none are in this collector's paired license."
    elif skipped_target > 0:
        detail = "Queued jobs exist, but they are assigned to another collector/user."
    elif skipped_capability > 0:
        detail = "Queued jobs exist, but this collector does not support the required job type."
    elif skipped_cancelled > 0:
        detail = "Queued jobs were cancelled before the collector could pick them."
    else:
        detail = "No compatible queued job for this collector."

    return selected_job, selected_run, AgentPollStatusOut(
        paired_workspace_id=paired_workspace_id,
        queued_job_count=queued_count,
        compatible_job_count=compatible_count,
        skipped_workspace_count=skipped_workspace,
        skipped_target_count=skipped_target,
        skipped_capability_count=skipped_capability,
        skipped_cancelled_count=skipped_cancelled,
        detail=detail,
    )


def _assert_agent_can_access_company(
    db: Session,
    registration: SyncAgentRegistration | None,
    company_id: int | None,
) -> None:
    paired_workspace_id = _agent_registration_workspace_id(db, registration)
    if not paired_workspace_id:
        return
    company_workspace_id = _company_workspace_id(db, company_id)
    if company_workspace_id != paired_workspace_id:
        raise HTTPException(status_code=403, detail="Agent is not paired for this license")


def _assert_agent_can_access_job(
    db: Session,
    registration: SyncAgentRegistration | None,
    job: SyncAgentJob,
) -> None:
    target_agent_id = (getattr(job, "target_agent_id", None) or "").strip()
    registration_agent_id = (registration.agent_id if registration else "").strip()
    if target_agent_id:
        if not registration_agent_id or registration_agent_id != target_agent_id:
            raise HTTPException(status_code=403, detail="Job is assigned to another collector")
    assigned_agent_id = (job.agent_id or "").strip()
    if assigned_agent_id and registration_agent_id and assigned_agent_id != registration_agent_id:
        raise HTTPException(status_code=403, detail="Job is already running on another collector")
    _assert_agent_can_access_company(db, registration, job.company_id)


def _expire_stale_jobs(db: Session) -> None:
    global _LAST_STALE_SCAN_AT
    now = datetime.now(timezone.utc)
    if _LAST_STALE_SCAN_AT and (now - _LAST_STALE_SCAN_AT).total_seconds() < _STALE_SCAN_MIN_INTERVAL_SECONDS:
        return
    _LAST_STALE_SCAN_AT = now

    try:
        _recover_runs_from_active_agent_jobs(db)
        timeout_minutes = max(1, int(settings.AGENT_HEARTBEAT_TIMEOUT_MINUTES or 10))
        stale_rows = (
            db.query(SyncAgentJob)
            .filter(SyncAgentJob.status == "running")
            .all()
        )
        touched = False
        for job in stale_rows:
            if not job.heartbeat_at:
                continue
            if (now - job.heartbeat_at).total_seconds() <= timeout_minutes * 60:
                continue
            job.status = "failed"
            job.error_summary = f"Agent heartbeat timeout (> {timeout_minutes} min)"
            job.completed_at = now
            run = db.query(SyncRun).filter(SyncRun.id == job.sync_run_id).first()
            if run and run.status in ("running", "queued"):
                run.status = "failed"
                run.stage = "dates" if (run.module or "").strip().lower() == "dates" else "offline_import"
                run.stage_status = "failed"
                run.error_summary = job.error_summary
                run.finished_at = now
                run.last_activity_at = now
            touched = True

        # Repair older startup-interrupted runs into clearer stale wording.
        legacy_rows = (
            db.query(SyncRun)
            .filter(SyncRun.error_summary.in_([STARTUP_INTERRUPTED_MSG, STARTUP_INTERRUPTED_MSG_LEGACY]))
            .all()
        )
        for run in legacy_rows:
            if _normalize_interrupted_error_text(run):
                run.finished_at = run.finished_at or now
                run.last_activity_at = now
                touched = True

        # NOTE: Non-agent stale conversion is intentionally disabled here to
        # avoid false positives during long voucher sync operations. Users can
        # still cancel manually from the UI when needed.

        if touched:
            db.commit()
    except (OperationalError, SATimeoutError) as exc:
        db.rollback()
        logger.warning("Skipping stale sync cleanup due DB lock conflict: %s", exc)
    except Exception as exc:
        db.rollback()
        logger.warning("Skipping stale sync cleanup due unexpected error: %s", exc)


def _recover_runs_from_active_agent_jobs(db: Session) -> None:
    active_rows = (
        db.query(SyncAgentJob, SyncRun)
        .join(SyncRun, SyncRun.id == SyncAgentJob.sync_run_id)
        .filter(SyncAgentJob.status.in_(["queued", "running"]))
        .all()
    )
    touched = False
    for job, run in active_rows:
        if run.status == "running" and run.stage_status in ("queued", "running"):
            continue
        run.status = "running"
        run.finished_at = None
        run.stage = "dates" if (run.module or "").strip().lower() == "dates" else "offline_import"
        run.stage_status = "running" if job.status == "running" else "queued"
        if _is_startup_interrupted_error(run.error_summary):
            run.error_summary = None
        touched = True
    if touched:
        db.commit()


def _collector_download_artifact() -> tuple[Path, str]:
    current = Path(__file__).resolve()
    connectors_root: Path | None = None
    for parent in current.parents:
        candidate = parent / "modules" / "connectors"
        if (candidate / "collector_agent").exists():
            connectors_root = candidate
            break
    if connectors_root is None:
        # Backward-compatible fallback during migration.
        connectors_root = current.parents[4]

    agent_dir = connectors_root / "collector_agent"
    exe_path = agent_dir / "dist" / "TallyCollector.exe"
    if exe_path.exists():
        return exe_path, "application/octet-stream"

    dist_dir = connectors_root / "collector_dist"
    dist_dir.mkdir(parents=True, exist_ok=True)
    zip_path = dist_dir / "tally_collector_agent.zip"

    files = [
        agent_dir / "README.md",
        agent_dir / "collector_agent.py",
        agent_dir / "run_collector.bat",
        agent_dir / "requirements.txt",
        agent_dir / "build_installer.ps1",
        agent_dir / "build_installer.bat",
    ]
    if not all(p.exists() for p in files):
        raise HTTPException(status_code=500, detail="Collector package files missing on server")

    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as zf:
        for f in files:
            zf.write(f, arcname=f.name)
    return zip_path, "application/zip"


def _collector_v2_download_artifact() -> tuple[Path, str]:
    current = Path(__file__).resolve()
    connectors_root: Path | None = None
    for parent in current.parents:
        candidate = parent / "modules" / "connectors"
        if (candidate / "collector_agent_v2").exists():
            connectors_root = candidate
            break
    if connectors_root is None:
        connectors_root = current.parents[4]

    agent_dir = connectors_root / "collector_agent_v2"
    dist_dir = agent_dir / "dist"
    exe_candidates = sorted(
        (p for p in dist_dir.glob("TallyCollectorV2*.exe") if p.is_file()),
        key=lambda p: p.stat().st_mtime,
        reverse=True,
    )
    if exe_candidates:
        return exe_candidates[0], "application/octet-stream"

    zip_dist_dir = connectors_root / "collector_dist"
    zip_dist_dir.mkdir(parents=True, exist_ok=True)
    zip_path = zip_dist_dir / "tally_collector_agent_v2.zip"
    files = [
        agent_dir / "README.md",
        agent_dir / "run_collector.bat",
        agent_dir / "build_installer.ps1",
        agent_dir / "build_installer.bat",
        agent_dir / "dotnet" / "CollectorConfig.cs",
        agent_dir / "dotnet" / "CollectorService.cs",
        agent_dir / "dotnet" / "CollectorState.cs",
        agent_dir / "dotnet" / "MainForm.cs",
        agent_dir / "dotnet" / "Program.cs",
        agent_dir / "dotnet" / "TallyCollector.csproj",
    ]
    if not all(p.exists() for p in files):
        raise HTTPException(status_code=500, detail="Collector V2 package files missing on server")

    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as zf:
        for f in files:
            zf.write(f, arcname=str(f.relative_to(agent_dir)))
    return zip_path, "application/zip"


def _iso_to_compact(iso_date: str | None) -> str | None:
    if not iso_date:
        return None
    v = iso_date.strip()
    if len(v) == 10 and v[4] == "-" and v[7] == "-":
        return f"{v[0:4]}{v[5:7]}{v[8:10]}"
    return None


def _parse_any_date(raw: str | None) -> date | None:
    if not raw:
        return None
    txt = raw.strip()
    if not txt:
        return None

    if len(txt) >= 8 and txt[:8].isdigit():
        try:
            return date(int(txt[:4]), int(txt[4:6]), int(txt[6:8]))
        except Exception:
            return None

    for fmt in ("%Y-%m-%d", "%d-%m-%Y", "%d-%b-%Y", "%d-%b-%y", "%d/%m/%Y", "%d/%m/%y"):
        try:
            return datetime.strptime(txt, fmt).date()
        except ValueError:
            continue
    return None


def _to_iso_date(value: date | None) -> str | None:
    if value is None:
        return None
    return value.isoformat()


def _next_day_iso(raw: str | None) -> str | None:
    d = _parse_any_date(raw)
    if d is None:
        return None
    return (d + timedelta(days=1)).isoformat()


def _parse_agent_job_payload(payload_raw: str | None) -> dict:
    if not payload_raw:
        return {}
    try:
        parsed = json.loads(payload_raw)
        if isinstance(parsed, dict):
            return parsed
    except Exception:
        return {}
    return {}


def _company_extraction_flags(company: Company) -> tuple[bool, bool]:
    include_stock = bool(getattr(company, "enable_stock", True))
    include_cost_centres = bool(getattr(company, "enable_cost_centre_extraction", False))
    return include_stock, include_cost_centres


def _build_agent_job_payload(run: SyncRun, company: Company) -> str:
    include_stock, include_cost_centres = _company_extraction_flags(company)
    payload = {
        "module": run.module,
        "load_mode": run.load_mode,
        "strategy": run.strategy,
        "include_stock": include_stock,
        "include_cost_centres": include_cost_centres,
    }
    return json.dumps(payload, ensure_ascii=True)


def _resolve_job_extraction_flags(job: SyncAgentJob, company: Company) -> tuple[bool, bool]:
    include_stock_default, include_cost_default = _company_extraction_flags(company)
    payload = _parse_agent_job_payload(job.payload)
    include_stock = payload.get("include_stock")
    include_cost_centres = payload.get("include_cost_centres")
    if not isinstance(include_stock, bool):
        include_stock = include_stock_default
    if not isinstance(include_cost_centres, bool):
        include_cost_centres = include_cost_default
    return include_stock, include_cost_centres


def _extract_resume_from_checkpoint(run: SyncRun) -> str | None:
    payload = _parse_agent_job_payload(run.checkpoint_token)
    for key in ("last_chunk_to", "last_processed_to", "last_voucher_date", "last_success_date"):
        candidate = payload.get(key)
        if isinstance(candidate, str):
            next_day = _next_day_iso(candidate)
            if next_day:
                return next_day
    return None


def _enqueue_offline_agent_job(
    db: Session,
    run: SyncRun,
    company: Company,
    *,
    target_registration: SyncAgentRegistration | None = None,
    requested_by_user_id: int | None = None,
) -> None:
    target_agent_id = target_registration.agent_id if target_registration else None
    job = SyncAgentJob(
        sync_run_id=run.id,
        company_id=run.company_id,
        entity_book_id=run.entity_book_id,
        status="queued",
        target_agent_id=target_agent_id,
        requested_by_user_id=requested_by_user_id,
        date_from=run.date_from,
        date_to=run.date_to,
        payload=_build_agent_job_payload(run, company),
    )
    run.status = "running"
    run.stage = "dates" if (run.module or "").strip().lower() == "dates" else "offline_import"
    run.stage_status = "queued"
    module_label = (run.module or "all").replace("_", " ")
    if target_agent_id:
        run.progress_note = f"Waiting for your Collector V2 ({target_agent_id}) to pick {module_label} job"
    else:
        run.progress_note = f"Waiting for local collector agent to pick {module_label} job"
    run.last_activity_at = datetime.now(timezone.utc)
    db.add(job)


def _latest_user_success_run(
    db: Session,
    *,
    company_id: int,
    entity_book_id: int | None,
    user_id: int,
    module: str,
    min_run_id: int | None = None,
) -> SyncRun | None:
    user_run_ids = (
        db.query(SyncAgentJob.sync_run_id)
        .filter(SyncAgentJob.requested_by_user_id == user_id)
    )
    q = (
        db.query(SyncRun)
        .filter(SyncRun.company_id == company_id)
        .filter(SyncRun.module == module)
        .filter(SyncRun.status == "success")
        .filter(SyncRun.id.in_(user_run_ids))
    )
    if entity_book_id is None:
        q = q.filter(SyncRun.entity_book_id.is_(None))
    else:
        q = q.filter(SyncRun.entity_book_id == entity_book_id)
    if min_run_id is not None:
        q = q.filter(SyncRun.id > min_run_id)
    return q.order_by(SyncRun.finished_at.desc(), SyncRun.id.desc()).first()


def _build_sync_workflow_state(
    db: Session,
    *,
    company_id: int,
    entity_book_id: int | None,
    user_id: int,
) -> dict:
    latest_dates = _latest_user_success_run(
        db,
        company_id=company_id,
        entity_book_id=entity_book_id,
        user_id=user_id,
        module="dates",
    )
    latest_masters = _latest_user_success_run(
        db,
        company_id=company_id,
        entity_book_id=entity_book_id,
        user_id=user_id,
        module="masters",
    )
    latest_vouchers = _latest_user_success_run(
        db,
        company_id=company_id,
        entity_book_id=entity_book_id,
        user_id=user_id,
        module="vouchers",
    )
    date_from = latest_dates.date_from if latest_dates else None
    date_to = latest_dates.date_to if latest_dates else None
    dates_valid = bool(_parse_any_date(date_from) and _parse_any_date(date_to))
    dates_are_fresh_for_vouchers = bool(
        latest_dates and dates_valid and (latest_vouchers is None or latest_dates.id > latest_vouchers.id)
    )

    return {
        "company_id": company_id,
        "entity_book_id": entity_book_id,
        "date_from": date_from,
        "date_to": date_to,
        "dates_fresh_for_vouchers": dates_are_fresh_for_vouchers,
        "can_sync_masters": bool(latest_dates and dates_valid),
        "can_sync_vouchers": bool(dates_are_fresh_for_vouchers and latest_masters),
        "dates_run": SyncRunOut.model_validate(latest_dates) if latest_dates else None,
        "masters_run": SyncRunOut.model_validate(latest_masters) if latest_masters else None,
        "vouchers_run": SyncRunOut.model_validate(latest_vouchers) if latest_vouchers else None,
    }


def _apply_extraction_filters(vouchers: list[dict], *, include_stock: bool, include_cost_centres: bool) -> list[dict]:
    if include_stock and include_cost_centres:
        return vouchers

    filtered: list[dict] = []
    for voucher in vouchers:
        if not isinstance(voucher, dict):
            continue
        next_voucher = dict(voucher)
        if not include_stock:
            next_voucher["inventory_lines"] = []
        if not include_cost_centres:
            ledger_lines = []
            for line in next_voucher.get("ledger_lines") or []:
                if not isinstance(line, dict):
                    continue
                next_line = dict(line)
                next_line["cost_centre"] = None
                next_line["cost_allocations"] = []
                ledger_lines.append(next_line)
            next_voucher["ledger_lines"] = ledger_lines
        filtered.append(next_voucher)
    return filtered


def _checkpoint_dict(run: SyncRun) -> dict:
    try:
        value = json.loads(run.checkpoint_token or "{}")
        return value if isinstance(value, dict) else {}
    except Exception:
        return {}


def _clear_existing_vouchers_for_full_range(db: Session, run: SyncRun) -> int:
    if (run.module or "").strip().lower() != "vouchers":
        return 0
    if (run.load_mode or "full").strip().lower() != "full":
        return 0

    checkpoint = _checkpoint_dict(run)
    if checkpoint.get("range_cleared"):
        return 0
    if int(run.records_processed or 0) > 0:
        checkpoint["range_cleared"] = True
        checkpoint["range_clear_skipped"] = "records_already_processed"
        run.checkpoint_token = json.dumps(checkpoint, ensure_ascii=True)
        return 0

    from_dt = _parse_any_date(run.date_from)
    to_dt = _parse_any_date(run.date_to)
    if not from_dt or not to_dt:
        return 0
    low, high = (from_dt, to_dt) if from_dt <= to_dt else (to_dt, from_dt)

    q = (
        db.query(VoucherHeader.id)
        .filter(VoucherHeader.company_id == run.company_id)
        .filter(VoucherHeader.voucher_date >= low)
        .filter(VoucherHeader.voucher_date <= high)
    )
    if run.entity_book_id is None:
        q = q.filter(VoucherHeader.entity_book_id.is_(None))
    else:
        q = q.filter(VoucherHeader.entity_book_id == run.entity_book_id)

    voucher_ids = [row[0] for row in q.all()]
    if voucher_ids:
        for start in range(0, len(voucher_ids), 500):
            chunk = voucher_ids[start:start + 500]
            db.query(VoucherCostAllocation).filter(VoucherCostAllocation.voucher_id.in_(chunk)).delete(synchronize_session=False)
            db.query(VoucherTaxLine).filter(VoucherTaxLine.voucher_id.in_(chunk)).delete(synchronize_session=False)
            db.query(VoucherInventoryLine).filter(VoucherInventoryLine.voucher_id.in_(chunk)).delete(synchronize_session=False)
            db.query(VoucherLedgerLine).filter(VoucherLedgerLine.voucher_id.in_(chunk)).delete(synchronize_session=False)
            db.query(VoucherHeader).filter(VoucherHeader.id.in_(chunk)).delete(synchronize_session=False)

    checkpoint["range_cleared"] = True
    checkpoint["range_cleared_count"] = len(voucher_ids)
    checkpoint["range_cleared_from"] = low.isoformat()
    checkpoint["range_cleared_to"] = high.isoformat()
    run.checkpoint_token = json.dumps(checkpoint, ensure_ascii=True)
    return len(voucher_ids)


def _extract_last_voucher_date(vouchers: list[dict]) -> str | None:
    max_date: date | None = None
    for voucher in vouchers:
        if not isinstance(voucher, dict):
            continue
        header = voucher.get("header") or {}
        if not isinstance(header, dict):
            continue
        candidate = _parse_any_date(header.get("voucher_date")) or _parse_any_date(header.get("effective_date"))
        if candidate is None:
            continue
        if max_date is None or candidate > max_date:
            max_date = candidate
    return _to_iso_date(max_date)


def _normalize_pair_code(value: str) -> str:
    return (value or "").strip().upper().replace("-", "").replace(" ", "")


def _expire_stale_pairings(db: Session) -> None:
    now_utc = datetime.now(timezone.utc)
    touched = (
        db.query(SyncCollectorPairing)
        .filter(SyncCollectorPairing.status == "pending")
        .filter(SyncCollectorPairing.expires_at < now_utc)
        .update({"status": "expired"}, synchronize_session=False)
    )
    if touched:
        db.commit()


@router.get("/history", response_model=list[SyncRunOut])
def sync_history(
    company_id: int | None = None,
    entity_book_id: int | None = None,
    status: str | None = None,
    module: str | None = None,
    agent_id: str | None = None,
    date_from: str | None = None,
    date_to: str | None = None,
    page: int = 1,
    limit: int = 50,
    db: Session = Depends(get_db),
):
    page = max(1, int(page or 1))
    limit = max(1, min(int(limit or 50), 200))

    q = db.query(SyncRun)
    if company_id:
        q = q.filter(SyncRun.company_id == company_id)
    if entity_book_id:
        q = q.filter(SyncRun.entity_book_id == entity_book_id)

    status_norm = (status or "").strip().lower()
    if status_norm:
        q = q.filter(sqlfunc.lower(SyncRun.status) == status_norm)

    module_norm = (module or "").strip().lower()
    if module_norm:
        q = q.filter(sqlfunc.lower(sqlfunc.coalesce(SyncRun.module, "all")) == module_norm)

    agent_norm = (agent_id or "").strip()
    if agent_norm:
        job_run_ids = (
            db.query(SyncAgentJob.sync_run_id)
            .filter(SyncAgentJob.agent_id.ilike(f"%{agent_norm}%"))
            .subquery()
        )
        q = q.filter(SyncRun.id.in_(db.query(job_run_ids.c.sync_run_id)))

    from_dt = _parse_any_date(date_from)
    if from_dt:
        q = q.filter(sqlfunc.date(SyncRun.started_at) >= from_dt)
    to_dt = _parse_any_date(date_to)
    if to_dt:
        q = q.filter(sqlfunc.date(SyncRun.started_at) <= to_dt)

    offset = (page - 1) * limit
    rows = q.order_by(SyncRun.id.desc()).offset(offset).limit(limit).all()
    return [SyncRunOut.model_validate(s) for s in rows]


@router.get("/history/{run_id}", response_model=SyncRunOut)
def sync_run_detail(run_id: int, db: Session = Depends(get_db)):
    run = db.query(SyncRun).filter(SyncRun.id == run_id).first()
    if not run:
        raise HTTPException(status_code=404, detail="Sync run not found")
    return SyncRunOut.model_validate(run)


@router.get("/collector/download")
def download_collector():
    artifact, media_type = _collector_download_artifact()
    download_name = artifact.name
    if artifact.suffix.lower() == ".exe":
        mtime = datetime.fromtimestamp(artifact.stat().st_mtime, tz=timezone.utc)
        download_name = f"{artifact.stem}_{mtime:%Y%m%d_%H%M%S}{artifact.suffix}"

    response = FileResponse(path=str(artifact), filename=download_name, media_type=media_type)
    response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
    response.headers["Pragma"] = "no-cache"
    response.headers["Expires"] = "0"
    return response


@router.get("/collector/v2/download")
def download_collector_v2():
    artifact, media_type = _collector_v2_download_artifact()
    download_name = artifact.name
    if artifact.suffix.lower() == ".exe":
        mtime = datetime.fromtimestamp(artifact.stat().st_mtime, tz=timezone.utc)
        download_name = f"{artifact.stem}_{mtime:%Y%m%d_%H%M%S}{artifact.suffix}"

    response = FileResponse(path=str(artifact), filename=download_name, media_type=media_type)
    response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
    response.headers["Pragma"] = "no-cache"
    response.headers["Expires"] = "0"
    return response


@router.get("/collector/bootstrap", response_model=CollectorBootstrapOut)
def collector_bootstrap(
    request: Request,
    agent_id: str | None = None,
    db: Session = Depends(get_db),
    x_agent_token: str | None = Header(default=None),
):
    has_agent_token = False
    if x_agent_token:
        try:
            registration = _verify_agent_token(db, x_agent_token, agent_id=agent_id)
            # Shared token is accepted for backward compatibility in agent APIs,
            # but bootstrap should only treat device-specific registration tokens
            # as "already paired".
            has_agent_token = registration is not None
            if registration:
                db.commit()
        except HTTPException:
            has_agent_token = False

    return CollectorBootstrapOut(
        api_base_url=_resolve_api_base_url(request),
        pairing_required=not has_agent_token,
        has_agent_token=has_agent_token,
    )


@router.post("/collector/pair/start", response_model=CollectorPairStartOut)
def collector_pair_start(
    payload: CollectorPairStartIn,
    db: Session = Depends(get_db),
):
    agent_id = (payload.agent_id or "").strip()
    if len(agent_id) < 3 or len(agent_id) > 120:
        raise HTTPException(status_code=400, detail="Invalid agent_id")

    _expire_stale_pairings(db)
    now_utc = datetime.now(timezone.utc)

    existing = (
        db.query(SyncCollectorPairing)
        .filter(SyncCollectorPairing.agent_id == agent_id)
        .filter(SyncCollectorPairing.status == "pending")
        .filter(SyncCollectorPairing.expires_at > now_utc)
        .order_by(SyncCollectorPairing.id.desc())
        .first()
    )
    if existing:
        return CollectorPairStartOut(
            pair_code=existing.pair_code,
            status=existing.status,
            expires_at=existing.expires_at,
        )

    pair_code = ""
    for _ in range(12):
        candidate = _generate_pair_code()
        conflict = db.query(SyncCollectorPairing).filter(SyncCollectorPairing.pair_code == candidate).first()
        if not conflict:
            pair_code = candidate
            break
    if not pair_code:
        raise HTTPException(status_code=500, detail="Failed to allocate pair code")

    pairing = SyncCollectorPairing(
        pair_code=pair_code,
        agent_id=agent_id,
        collector_version=(payload.collector_version or "").strip() or None,
        machine_name=(payload.machine_name or "").strip() or None,
        requested_api_base_url=(payload.requested_api_base_url or "").strip() or None,
        status="pending",
        expires_at=now_utc + timedelta(minutes=15),
    )
    db.add(pairing)
    db.commit()
    db.refresh(pairing)
    return CollectorPairStartOut(
        pair_code=pairing.pair_code,
        status=pairing.status,
        expires_at=pairing.expires_at,
    )


@router.post("/collector/pair/poll", response_model=CollectorPairPollOut)
def collector_pair_poll(
    payload: CollectorPairPollIn,
    request: Request,
    db: Session = Depends(get_db),
):
    _expire_stale_pairings(db)
    pair_code = _normalize_pair_code(payload.pair_code)
    agent_id = (payload.agent_id or "").strip()
    now_utc = datetime.now(timezone.utc)

    pairing = db.query(SyncCollectorPairing).filter(SyncCollectorPairing.pair_code == pair_code).first()
    if not pairing or pairing.agent_id != agent_id:
        raise HTTPException(status_code=404, detail="Pairing code not found")

    if pairing.status == "pending":
        if pairing.expires_at <= now_utc:
            pairing.status = "expired"
            db.commit()
        return CollectorPairPollOut(
            status=pairing.status,
            expires_at=pairing.expires_at,
            detail="Waiting for approval in web app",
        )

    if pairing.status == "completed":
        token = pairing.issued_agent_token
        if not token:
            raise HTTPException(status_code=409, detail="Pairing completed without token")
        pairing.status = "claimed"
        pairing.claimed_at = now_utc
        pairing.issued_agent_token = None
        db.commit()
        return CollectorPairPollOut(
            status="paired",
            expires_at=pairing.expires_at,
            api_base_url=_resolve_api_base_url(request),
            agent_token=token,
            detail="Pairing complete",
        )

    return CollectorPairPollOut(
        status=pairing.status,
        expires_at=pairing.expires_at,
        detail="Pairing is no longer active",
    )


@router.post("/collector/pair/complete", response_model=CollectorPairCompleteOut)
def collector_pair_complete(
    payload: CollectorPairCompleteIn,
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    _expire_stale_pairings(db)
    pair_code = _normalize_pair_code(payload.pair_code)
    pairing = db.query(SyncCollectorPairing).filter(SyncCollectorPairing.pair_code == pair_code).first()
    if not pairing:
        raise HTTPException(status_code=404, detail="Pairing code not found")
    if pairing.status != "pending":
        raise HTTPException(status_code=400, detail=f"Pairing code is {pairing.status}")
    if pairing.expires_at <= datetime.now(timezone.utc):
        pairing.status = "expired"
        db.commit()
        raise HTTPException(status_code=400, detail="Pairing code expired")

    workspace = resolve_user_workspace(db=db, user_id=current_user.id, request=request)
    company_id = payload.company_id
    if company_id:
        company = (
            db.query(Company)
            .filter(Company.id == company_id)
            .filter(Company.workspace_id == workspace.id)
            .first()
        )
        if not company:
            raise HTTPException(status_code=404, detail="Company not found in selected license")

    plain_token = generate_session_token()
    token_hash = hash_session_token(plain_token)
    now_utc = datetime.now(timezone.utc)

    existing = db.query(SyncAgentRegistration).filter(SyncAgentRegistration.agent_id == pairing.agent_id).first()
    if existing:
        existing.token_hash = token_hash
        existing.status = "active"
        existing.collector_version = pairing.collector_version
        existing.machine_name = pairing.machine_name
        existing.workspace_id = workspace.id
        existing.company_id = company_id
        existing.paired_by_user_id = current_user.id
        existing.paired_at = now_utc
        existing.last_seen_at = now_utc
    else:
        db.add(
            SyncAgentRegistration(
                agent_id=pairing.agent_id,
                token_hash=token_hash,
                status="active",
                collector_version=pairing.collector_version,
                machine_name=pairing.machine_name,
                workspace_id=workspace.id,
                company_id=company_id,
                paired_by_user_id=current_user.id,
                paired_at=now_utc,
                last_seen_at=now_utc,
            )
        )

    pairing.status = "completed"
    pairing.completed_by_user_id = current_user.id
    pairing.workspace_id = workspace.id
    pairing.company_id = company_id
    pairing.completed_at = now_utc
    pairing.issued_agent_token = plain_token
    db.commit()
    db.refresh(pairing)

    return CollectorPairCompleteOut(
        pair_code=pairing.pair_code,
        status=pairing.status,
        agent_id=pairing.agent_id,
        workspace_id=pairing.workspace_id,
        company_id=pairing.company_id,
        completed_at=pairing.completed_at or now_utc,
    )


@router.post("/collector/pair/reset", response_model=CollectorPairResetOut)
def collector_pair_reset(
    payload: CollectorPairResetIn,
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    workspace = resolve_user_workspace(db=db, user_id=current_user.id, request=request)

    company_ids_query = db.query(Company.id).filter(Company.workspace_id == workspace.id)
    if payload.company_id:
        company = (
            db.query(Company)
            .filter(Company.id == payload.company_id)
            .filter(Company.workspace_id == workspace.id)
            .first()
        )
        if not company:
            raise HTTPException(status_code=404, detail="Company not found in selected license")
        company_ids_query = company_ids_query.filter(Company.id == payload.company_id)
    company_ids = [row[0] for row in company_ids_query.all()]

    now_utc = datetime.now(timezone.utc)
    registrations_query = (
        db.query(SyncAgentRegistration)
        .filter(SyncAgentRegistration.workspace_id == workspace.id)
        .filter(SyncAgentRegistration.paired_by_user_id == current_user.id)
        .filter(SyncAgentRegistration.status == "active")
    )
    if payload.company_id:
        registrations_query = registrations_query.filter(
            or_(
                SyncAgentRegistration.company_id == payload.company_id,
                SyncAgentRegistration.company_id.is_(None),
            )
        )
    registrations = registrations_query.all()
    revoked_registration_count = 0
    revoked_agent_ids: list[str] = []
    for reg in registrations:
        reg.status = "revoked"
        reg.last_seen_at = now_utc
        revoked_registration_count += 1
        if reg.agent_id:
            revoked_agent_ids.append(reg.agent_id)

    pairings_query = db.query(SyncCollectorPairing).filter(
        SyncCollectorPairing.status.in_(["pending", "completed", "claimed"]),
    )
    pairing_scope = SyncCollectorPairing.completed_by_user_id == current_user.id
    if revoked_agent_ids:
        pairing_scope = or_(pairing_scope, SyncCollectorPairing.agent_id.in_(revoked_agent_ids))
    pairings_query = pairings_query.filter(pairing_scope)
    pairings_query = pairings_query.filter(
        or_(SyncCollectorPairing.workspace_id == workspace.id, SyncCollectorPairing.agent_id.in_(revoked_agent_ids))
    )
    pairings = pairings_query.all()
    expired_pairing_count = 0
    for pairing in pairings:
        pairing.status = "expired"
        pairing.expires_at = now_utc
        pairing.issued_agent_token = None
        expired_pairing_count += 1

    db.commit()
    return CollectorPairResetOut(
        revoked_registration_count=revoked_registration_count,
        expired_pairing_count=expired_pairing_count,
        company_scope_count=len(company_ids),
    )


@router.get("/workflow-state")
def sync_workflow_state(
    company_id: int,
    request: Request,
    entity_book_id: int | None = None,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    workspace = resolve_user_workspace(db=db, user_id=current_user.id, request=request)
    company = (
        db.query(Company)
        .filter(Company.id == company_id)
        .filter(Company.workspace_id == workspace.id)
        .first()
    )
    if not company:
        raise HTTPException(status_code=404, detail="Company not found in selected license")

    selected_book_id: int | None = None
    if entity_book_id is not None:
        selected_book = (
            db.query(EntityBook)
            .filter(EntityBook.id == entity_book_id, EntityBook.entity_id == company_id)
            .first()
        )
        if not selected_book:
            raise HTTPException(status_code=404, detail="Book not found for selected entity")
        if not selected_book.is_active:
            raise HTTPException(status_code=400, detail="Selected book is inactive")
        selected_book_id = selected_book.id

    return _build_sync_workflow_state(
        db,
        company_id=company_id,
        entity_book_id=selected_book_id,
        user_id=current_user.id,
    )


@router.post("/trigger", response_model=SyncRunOut)
def trigger_sync(
    req: SyncTrigger,
    background_tasks: BackgroundTasks,
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    workspace = resolve_user_workspace(db=db, user_id=current_user.id, request=request)
    company = (
        db.query(Company)
        .filter(Company.id == req.company_id)
        .filter(Company.workspace_id == workspace.id)
        .first()
    )
    if not company:
        raise HTTPException(status_code=404, detail="Company not found in selected license")
    selected_book_id: int | None = None
    selected_book: EntityBook | None = None
    if req.entity_book_id is not None:
        selected_book = (
            db.query(EntityBook)
            .filter(EntityBook.id == req.entity_book_id, EntityBook.entity_id == req.company_id)
            .first()
        )
        if not selected_book:
            raise HTTPException(status_code=404, detail="Book not found for selected entity")
        if not selected_book.is_active:
            raise HTTPException(status_code=400, detail="Selected book is inactive")
        selected_book_id = selected_book.id

    module = (req.module or "dates").strip().lower()
    if module not in ("dates", "masters", "vouchers"):
        raise HTTPException(status_code=400, detail="Unsupported sync module")

    # Deployed connector sync must run through Collector/offline paths. The
    # backend cannot read another user's local Tally listener.
    strategy = "offline_only"

    workflow_state = _build_sync_workflow_state(
        db,
        company_id=req.company_id,
        entity_book_id=selected_book_id,
        user_id=current_user.id,
    )
    run_date_from: str | None = None
    run_date_to: str | None = None
    workflow_date_from = workflow_state.get("date_from")
    workflow_date_to = workflow_state.get("date_to")
    if module in ("dates", "masters", "vouchers") and _parse_any_date(workflow_date_from) and _parse_any_date(workflow_date_to):
        run_date_from = workflow_date_from
        run_date_to = workflow_date_to

    if module in ("masters", "vouchers"):
        if module == "masters" and not workflow_state.get("can_sync_masters"):
            raise HTTPException(status_code=400, detail="Fetch Tally dates before syncing masters.")
        if module == "vouchers" and not workflow_state.get("can_sync_vouchers"):
            raise HTTPException(
                status_code=400,
                detail="Fetch Tally dates before each voucher sync. Sync masters once before syncing vouchers.",
            )

    if module == "dates" and req.date_from and req.date_to:
        from_dt = _parse_any_date(req.date_from)
        to_dt = _parse_any_date(req.date_to)
        if not from_dt or not to_dt:
            raise HTTPException(status_code=400, detail="date_from/date_to must be valid dates.")
        if to_dt < from_dt:
            raise HTTPException(status_code=400, detail="date_to cannot be before date_from.")

        now = datetime.now(timezone.utc)
        run = SyncRun(
            company_id=req.company_id,
            entity_book_id=selected_book_id,
            sync_type=req.sync_type,
            module=module,
            status="success",
            started_at=now,
            finished_at=now,
            records_processed=1,
            records_failed=0,
            total_records=1,
            triggered_by=current_user.username or "manual",
            date_from=from_dt.isoformat(),
            date_to=to_dt.isoformat(),
            strategy="offline_only",
            load_mode="full",
            stage="dates",
            stage_status="success",
            progress_note=f"Dates set ({from_dt.isoformat()} to {to_dt.isoformat()})",
            last_activity_at=now,
            checkpoint_token=json.dumps(
                {
                    "module": "dates",
                    "source": "manual",
                    "date_from": from_dt.isoformat(),
                    "date_to": to_dt.isoformat(),
                },
                ensure_ascii=True,
            ),
        )
        db.add(run)
        db.commit()
        db.refresh(run)
        return SyncRunOut.model_validate(run)

    # Backend-enforced mode: always run in full extraction mode.
    load_mode = "full"
    offline_source_id = req.offline_source_id if module == "vouchers" else None
    target_registration: SyncAgentRegistration | None = None
    if module in ("dates", "vouchers", "masters") and strategy == "offline_only" and not offline_source_id:
        target_registration = _ensure_user_collector_registration(
            db,
            workspace_id=workspace.id,
            user_id=current_user.id,
            company_id=req.company_id,
        )

    # Idempotency guard for rapid re-clicks: if an equivalent queued/running run
    # already exists, reuse it instead of creating a duplicate run id.
    duplicate_q = (
        db.query(SyncRun)
        .filter(SyncRun.company_id == req.company_id)
        .filter(SyncRun.module == module)
        .filter(SyncRun.strategy == strategy)
        .filter(SyncRun.status.in_(["queued", "running"]))
    )
    if selected_book_id is None:
        duplicate_q = duplicate_q.filter(SyncRun.entity_book_id.is_(None))
    else:
        duplicate_q = duplicate_q.filter(SyncRun.entity_book_id == selected_book_id)
    if run_date_from:
        duplicate_q = duplicate_q.filter(SyncRun.date_from == run_date_from)
    else:
        duplicate_q = duplicate_q.filter(SyncRun.date_from.is_(None))
    if run_date_to:
        duplicate_q = duplicate_q.filter(SyncRun.date_to == run_date_to)
    else:
        duplicate_q = duplicate_q.filter(SyncRun.date_to.is_(None))
    if offline_source_id is not None:
        duplicate_q = duplicate_q.filter(SyncRun.offline_source_id == offline_source_id)
    else:
        duplicate_q = duplicate_q.filter(SyncRun.offline_source_id.is_(None))
    if target_registration:
        duplicate_job_q = (
            db.query(SyncAgentJob.sync_run_id)
            .filter(SyncAgentJob.requested_by_user_id == current_user.id)
            .filter(SyncAgentJob.target_agent_id == target_registration.agent_id)
        )
        duplicate_q = duplicate_q.filter(SyncRun.id.in_(duplicate_job_q))

    duplicate_run = duplicate_q.order_by(SyncRun.id.desc()).first()
    if duplicate_run:
        return SyncRunOut.model_validate(duplicate_run)

    run = SyncRun(
        company_id=req.company_id,
        entity_book_id=selected_book_id,
        sync_type=req.sync_type,
        module=module,
        status="queued",
        triggered_by=current_user.username or "manual",
        date_from=run_date_from,
        date_to=run_date_to,
        strategy=strategy,
        load_mode=load_mode,
        offline_source_id=offline_source_id,
        stage="queued",
        stage_status="queued",
    )
    db.add(run)
    db.commit()
    db.refresh(run)

    if module in ("dates", "vouchers", "masters") and strategy == "offline_only" and not offline_source_id:
        _enqueue_offline_agent_job(
            db,
            run,
            company,
            target_registration=target_registration,
            requested_by_user_id=current_user.id,
        )
        db.commit()
        db.refresh(run)
        return SyncRunOut.model_validate(run)

    from app.modules.connectors.services.sync_engine import execute_sync

    background_tasks.add_task(execute_sync, run.id)
    return SyncRunOut.model_validate(run)


@router.post("/offline-source", response_model=OfflineSourceOut)
async def upload_offline_source(
    company_id: int = Form(...),
    xml_file: UploadFile = File(...),
    db: Session = Depends(get_db),
):
    company = db.query(Company).filter(Company.id == company_id).first()
    if not company:
        raise HTTPException(status_code=404, detail="Company not found")

    content = await xml_file.read()
    if not content:
        raise HTTPException(status_code=400, detail="Uploaded file is empty")
    if len(content) > 512 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="Uploaded file exceeds 512MB limit")

    xml_text = content.decode("utf-8", errors="ignore")

    source = SyncOfflineSource(
        company_id=company_id,
        filename=xml_file.filename or "offline_vouchers.xml",
        file_size=len(content),
        uploaded_by="manual",
        xml_content=xml_text,
    )
    db.add(source)
    db.commit()
    db.refresh(source)
    return OfflineSourceOut.model_validate(source)


@router.get("/enrichment-status/{run_id}")
def enrichment_status(run_id: int, db: Session = Depends(get_db)):
    run = db.query(SyncRun).filter(SyncRun.id == run_id).first()
    if not run:
        raise HTTPException(status_code=404, detail="Sync run not found")
    return {
        "run_id": run.id,
        "status": run.status,
        "stage": run.stage,
        "stage_status": run.stage_status,
        "load_mode": run.load_mode,
        "records_processed": run.records_processed,
        "records_failed": run.records_failed,
        "last_activity_at": run.last_activity_at,
        "fallback_reason": run.fallback_reason,
    }


@router.post("/agent/register")
def register_agent(
    agent_id: str = Form(...),
    version: str = Form("1.0"),
    db: Session = Depends(get_db),
    x_agent_token: str | None = Header(default=None),
):
    registration = _verify_agent_token(db, x_agent_token, agent_id=agent_id)
    if registration:
        registration.collector_version = (version or "").strip() or registration.collector_version
        db.commit()
    return {"agent_id": agent_id, "version": version, "registered": True}


@router.get("/agent/job", response_model=AgentJobOut | None)
def pull_agent_job(
    agent_id: str,
    capabilities: str | None = None,
    db: Session = Depends(get_db),
    x_agent_token: str | None = Header(default=None),
):
    registration = _verify_agent_token(db, x_agent_token, agent_id=agent_id)
    _expire_stale_jobs(db)
    requested_caps = _requested_agent_capabilities(capabilities)
    job, run, _poll_status = _select_queued_agent_job(db, registration, requested_caps, agent_id=agent_id)

    if not job:
        db.commit()
        return None
    if not run or run.status == "cancelled":
        job.status = "cancelled"
        db.commit()
        return None

    _assert_agent_can_access_job(db, registration, job)
    job.status = "running"
    job.agent_id = agent_id
    job.assigned_at = datetime.now(timezone.utc)
    job.heartbeat_at = datetime.now(timezone.utc)
    run.status = "running"
    run.finished_at = None
    run.stage = "dates" if (run.module or "").strip().lower() == "dates" else "offline_import"
    run.stage_status = "running"
    if _is_startup_interrupted_error(run.error_summary):
        run.error_summary = None
    run.progress_note = f"Agent {agent_id} picked job #{job.id}"
    run.last_activity_at = datetime.now(timezone.utc)
    db.commit()
    company = db.query(Company).filter(Company.id == job.company_id).first()
    if not company:
        raise HTTPException(status_code=404, detail="Company not found")
    selected_book = None
    if getattr(job, "entity_book_id", None):
        selected_book = (
            db.query(EntityBook)
            .filter(EntityBook.id == job.entity_book_id, EntityBook.entity_id == job.company_id)
            .first()
        )
    resolved_tally_company_name = (
        (selected_book.tally_company_name if selected_book and selected_book.tally_company_name else None)
        or company.tally_company_name
    )
    include_stock, include_cost_centres = _resolve_job_extraction_flags(job, company)
    return AgentJobOut(
        id=job.id,
        sync_run_id=job.sync_run_id,
        company_id=job.company_id,
        workspace_id=company.workspace_id,
        module=run.module or "all",
        status=job.status,
        agent_id=job.agent_id,
        target_agent_id=getattr(job, "target_agent_id", None),
        requested_by_user_id=getattr(job, "requested_by_user_id", None),
        date_from=job.date_from,
        date_to=job.date_to,
        tally_company_name=resolved_tally_company_name,
        display_name=company.display_name,
        include_stock=include_stock,
        include_cost_centres=include_cost_centres,
    )


@router.get("/agent/job/status", response_model=AgentPollStatusOut)
def agent_job_poll_status(
    agent_id: str,
    capabilities: str | None = None,
    db: Session = Depends(get_db),
    x_agent_token: str | None = Header(default=None),
):
    registration = _verify_agent_token(db, x_agent_token, agent_id=agent_id)
    _expire_stale_jobs(db)
    requested_caps = _requested_agent_capabilities(capabilities)
    _job, _run, poll_status = _select_queued_agent_job(db, registration, requested_caps, agent_id=agent_id)
    db.commit()
    return poll_status


@router.get("/agent/company/{company_id}/name")
def agent_company_name(
    company_id: int,
    db: Session = Depends(get_db),
    x_agent_token: str | None = Header(default=None),
):
    registration = _verify_agent_token(db, x_agent_token)
    company = db.query(Company).filter(Company.id == company_id).first()
    if not company:
        raise HTTPException(status_code=404, detail="Company not found")
    _assert_agent_can_access_company(db, registration, company_id)
    return {
        "company_id": company.id,
        "workspace_id": company.workspace_id,
        "tally_company_name": company.tally_company_name,
        "display_name": company.display_name,
    }


@router.post("/agent/job/{job_id}/heartbeat")
def agent_heartbeat(
    job_id: int,
    db: Session = Depends(get_db),
    x_agent_token: str | None = Header(default=None),
):
    registration = _verify_agent_token(db, x_agent_token)
    job = db.query(SyncAgentJob).filter(SyncAgentJob.id == job_id).first()
    if not job:
        raise HTTPException(status_code=404, detail="Agent job not found")
    _assert_agent_can_access_job(db, registration, job)
    job.heartbeat_at = datetime.now(timezone.utc)
    run = db.query(SyncRun).filter(SyncRun.id == job.sync_run_id).first()
    if run:
        run.status = "running"
        run.finished_at = None
        run.last_activity_at = datetime.now(timezone.utc)
        run.stage = "dates" if (run.module or "").strip().lower() == "dates" else "offline_import"
        run.stage_status = "running"
        if _is_startup_interrupted_error(run.error_summary):
            run.error_summary = None
    db.commit()
    return {"ok": True}


@router.post("/agent/job/{job_id}/batch")
def agent_push_batch(
    job_id: int,
    body: AgentBatchIn,
    db: Session = Depends(get_db),
    x_agent_token: str | None = Header(default=None),
):
    registration = _verify_agent_token(db, x_agent_token)
    job = db.query(SyncAgentJob).filter(SyncAgentJob.id == job_id).first()
    if not job:
        raise HTTPException(status_code=404, detail="Agent job not found")
    _assert_agent_can_access_job(db, registration, job)
    if job.status != "running":
        raise HTTPException(status_code=400, detail=f"Job is not running ({job.status})")

    run = db.query(SyncRun).filter(SyncRun.id == job.sync_run_id).first()
    if not run:
        raise HTTPException(status_code=404, detail="Sync run not found")
    company = db.query(Company).filter(Company.id == run.company_id).first()
    if not company:
        raise HTTPException(status_code=404, detail="Company not found")

    include_stock, include_cost_centres = _resolve_job_extraction_flags(job, company)
    run.load_mode = "full"
    cleared_count = _clear_existing_vouchers_for_full_range(db, run)
    if cleared_count:
        run.progress_note = f"Cleared {cleared_count:,} existing vouchers before full import"
    db.commit()

    vouchers = _apply_extraction_filters(body.vouchers or [], include_stock=include_stock, include_cost_centres=include_cost_centres)

    raw = RawXmlStore(
        sync_run_id=run.id,
        company_id=company.id,
        request_type=f"agent_batch_{job.id}",
        request_xml=f"agent:{job.agent_id or ''}",
        response_xml=f"[batch {len(vouchers)} vouchers]",
        status="stored",
    )
    db.add(raw)
    db.flush()
    raw_id = raw.id
    db.commit()

    p, f, errs = _upsert_vouchers_from_parsed(
        db,
        vouchers,
        company,
        run,
        raw_id,
        enable_cost_centre_txn=include_cost_centres and run.load_mode == "full",
    )

    run.records_processed = (run.records_processed or 0) + p
    run.records_failed = (run.records_failed or 0) + f
    run.status = "running"
    run.finished_at = None
    run.stage = "offline_import"
    run.stage_status = "running"
    run.progress_note = f"Agent import running ({run.records_processed:,} done)"
    run.last_activity_at = datetime.now(timezone.utc)
    if _is_startup_interrupted_error(run.error_summary):
        run.error_summary = None
    run.error_summary = "; ".join(errs[:5]) if errs else run.error_summary
    checkpoint = _checkpoint_dict(run)
    checkpoint.update(
        {
            "job_id": job.id,
            "processed": run.records_processed,
            "include_stock": include_stock,
            "include_cost_centres": include_cost_centres,
            "last_success_date": _extract_last_voucher_date(vouchers),
        }
    )
    run.checkpoint_token = json.dumps(
        checkpoint,
        ensure_ascii=True,
    )
    job.heartbeat_at = datetime.now(timezone.utc)
    db.commit()

    return {"processed": p, "failed": f, "total_processed": run.records_processed, "total_failed": run.records_failed}


@router.post("/agent/job/{job_id}/xml-batch")
def agent_push_xml_batch(
    job_id: int,
    body: AgentXmlBatchIn,
    db: Session = Depends(get_db),
    x_agent_token: str | None = Header(default=None),
):
    registration = _verify_agent_token(db, x_agent_token)
    job = db.query(SyncAgentJob).filter(SyncAgentJob.id == job_id).first()
    if not job:
        raise HTTPException(status_code=404, detail="Agent job not found")
    _assert_agent_can_access_job(db, registration, job)
    if job.status != "running":
        raise HTTPException(status_code=400, detail=f"Job is not running ({job.status})")

    run = db.query(SyncRun).filter(SyncRun.id == job.sync_run_id).first()
    if not run:
        raise HTTPException(status_code=404, detail="Sync run not found")
    company = db.query(Company).filter(Company.id == run.company_id).first()
    if not company:
        raise HTTPException(status_code=404, detail="Company not found")

    include_stock, include_cost_centres = _resolve_job_extraction_flags(job, company)
    xml_text = (body.xml_text or "").strip()
    run.load_mode = "full"
    cleared_count = _clear_existing_vouchers_for_full_range(db, run)
    if cleared_count:
        run.progress_note = f"Cleared {cleared_count:,} existing vouchers before full import"
    db.commit()

    if not xml_text:
        return {"processed": 0, "failed": 0, "total_processed": run.records_processed or 0, "total_failed": run.records_failed or 0}

    vouchers = xml_parser.parse_vouchers_mode(xml_text, mode="full")

    from_dt = _parse_any_date(run.date_from)
    to_dt = _parse_any_date(run.date_to)
    if from_dt and to_dt:
        low, high = (from_dt, to_dt) if from_dt <= to_dt else (to_dt, from_dt)
        filtered = []
        for v in vouchers:
            h = v.get("header") or {}
            v_dt = _parse_any_date(h.get("voucher_date")) or _parse_any_date(h.get("effective_date"))
            # Collector already fetches a bounded range; if date cannot be parsed,
            # keep the row instead of dropping likely-valid vouchers.
            if v_dt is None or (low <= v_dt <= high):
                filtered.append(v)
        vouchers = filtered

    vouchers = _apply_extraction_filters(vouchers, include_stock=include_stock, include_cost_centres=include_cost_centres)

    raw = RawXmlStore(
        sync_run_id=run.id,
        company_id=company.id,
        request_type=f"agent_xml_batch_{job.id}",
        request_xml=f"agent:{job.agent_id or ''}",
        response_xml=f"[xml {len(xml_text):,} chars, {len(vouchers)} vouchers]",
        status="stored",
    )
    db.add(raw)
    db.flush()
    raw_id = raw.id
    db.commit()

    p, f, errs = _upsert_vouchers_from_parsed(
        db,
        vouchers,
        company,
        run,
        raw_id,
        enable_cost_centre_txn=include_cost_centres and run.load_mode == "full",
    )

    run.records_processed = (run.records_processed or 0) + p
    run.records_failed = (run.records_failed or 0) + f
    run.status = "running"
    run.finished_at = None
    run.stage = "offline_import"
    run.stage_status = "running"
    run.progress_note = f"Agent import running ({run.records_processed:,} done)"
    run.last_activity_at = datetime.now(timezone.utc)
    if _is_startup_interrupted_error(run.error_summary):
        run.error_summary = None
    run.error_summary = "; ".join(errs[:5]) if errs else run.error_summary
    last_voucher_date = _extract_last_voucher_date(vouchers)
    checkpoint = _checkpoint_dict(run)
    checkpoint.update(
        {
            "job_id": job.id,
            "processed": run.records_processed,
            "include_stock": include_stock,
            "include_cost_centres": include_cost_centres,
            "last_voucher_date": last_voucher_date,
            "last_chunk_from": _to_iso_date(_parse_any_date(body.chunk_from)),
            "last_chunk_to": _to_iso_date(_parse_any_date(body.chunk_to)),
        }
    )
    run.checkpoint_token = json.dumps(
        checkpoint,
        ensure_ascii=True,
    )
    job.heartbeat_at = datetime.now(timezone.utc)
    db.commit()

    return {"processed": p, "failed": f, "total_processed": run.records_processed, "total_failed": run.records_failed}


@router.post("/agent/job/{job_id}/masters-batch")
def agent_push_masters_batch(
    job_id: int,
    body: AgentMastersBatchIn,
    db: Session = Depends(get_db),
    x_agent_token: str | None = Header(default=None),
):
    registration = _verify_agent_token(db, x_agent_token)
    job = db.query(SyncAgentJob).filter(SyncAgentJob.id == job_id).first()
    if not job:
        raise HTTPException(status_code=404, detail="Agent job not found")
    _assert_agent_can_access_job(db, registration, job)
    if job.status != "running":
        raise HTTPException(status_code=400, detail=f"Job is not running ({job.status})")

    run = db.query(SyncRun).filter(SyncRun.id == job.sync_run_id).first()
    if not run:
        raise HTTPException(status_code=404, detail="Sync run not found")
    if (run.module or "all").strip().lower() not in {"masters", "all"}:
        raise HTTPException(status_code=400, detail="This job is not a masters sync job")
    company = db.query(Company).filter(Company.id == run.company_id).first()
    if not company:
        raise HTTPException(status_code=404, detail="Company not found")

    include_stock, include_cost_centres = _resolve_job_extraction_flags(job, company)
    master_type = (body.master_type or "").strip().lower().replace("-", "_")
    xml_text = body.xml_text or ""
    if not xml_text:
        return {"processed": 0, "failed": 0, "total_processed": run.records_processed or 0, "total_failed": run.records_failed or 0}

    run.status = "running"
    run.finished_at = None
    run.stage = "masters"
    run.stage_status = "running"
    run.progress_note = f"Agent masters import running ({master_type})"
    run.last_activity_at = datetime.now(timezone.utc)
    if _is_startup_interrupted_error(run.error_summary):
        run.error_summary = None
    db.commit()

    import_started = time.perf_counter()
    p, f, errs = import_master_xml_payload(
        db,
        company,
        run,
        master_type,
        xml_text,
        include_stock=include_stock,
        include_cost_centres=include_cost_centres,
        lookup_xml=body.lookup_xml,
    )
    import_seconds = time.perf_counter() - import_started
    logger.info(
        "Agent masters batch finished job_id=%s run_id=%s company_id=%s master_type=%s "
        "xml_chars=%s processed=%s failed=%s elapsed=%.3fs",
        job_id,
        run.id,
        company.id,
        master_type,
        len(xml_text),
        p,
        f,
        import_seconds,
    )

    run = db.query(SyncRun).filter(SyncRun.id == job.sync_run_id).first()
    if not run:
        raise HTTPException(status_code=404, detail="Sync run not found")
    run.records_processed = (run.records_processed or 0) + p
    run.records_failed = (run.records_failed or 0) + f
    run.status = "running"
    run.finished_at = None
    run.stage = "masters"
    run.stage_status = "running" if f == 0 else "partial"
    run.progress_note = f"Agent masters imported {master_type} ({run.records_processed:,} total, {import_seconds:.1f}s)"
    run.last_activity_at = datetime.now(timezone.utc)
    run.error_summary = "; ".join(errs[:5]) if errs else run.error_summary
    run.checkpoint_token = json.dumps(
        {
            "job_id": job.id,
            "module": run.module,
            "master_type": master_type,
            "processed": run.records_processed,
            "include_stock": include_stock,
            "include_cost_centres": include_cost_centres,
        },
        ensure_ascii=True,
    )
    job.heartbeat_at = datetime.now(timezone.utc)
    db.commit()

    return {"processed": p, "failed": f, "total_processed": run.records_processed, "total_failed": run.records_failed}


@router.post("/agent/job/{job_id}/tally-dates")
def agent_push_tally_dates(
    job_id: int,
    body: AgentTallyDatesIn,
    db: Session = Depends(get_db),
    x_agent_token: str | None = Header(default=None),
):
    registration = _verify_agent_token(db, x_agent_token)
    job = db.query(SyncAgentJob).filter(SyncAgentJob.id == job_id).first()
    if not job:
        raise HTTPException(status_code=404, detail="Agent job not found")
    _assert_agent_can_access_job(db, registration, job)
    if job.status != "running":
        raise HTTPException(status_code=400, detail=f"Job is not running ({job.status})")

    run = db.query(SyncRun).filter(SyncRun.id == job.sync_run_id).first()
    if not run:
        raise HTTPException(status_code=404, detail="Sync run not found")
    if (run.module or "").strip().lower() != "dates":
        raise HTTPException(status_code=400, detail="This job is not a Tally dates job")
    company = db.query(Company).filter(Company.id == run.company_id).first()
    if not company:
        raise HTTPException(status_code=404, detail="Company not found")

    from_dt = _parse_any_date(body.date_from)
    to_dt = _parse_any_date(body.date_to)
    current_dt = _parse_any_date(body.current_date)
    period_start_dt = _parse_any_date(body.period_start)
    period_end_dt = _parse_any_date(body.period_end)
    if not from_dt or not to_dt:
        raise HTTPException(status_code=400, detail="Tally date_from/date_to must be valid dates")
    if to_dt < from_dt:
        raise HTTPException(status_code=400, detail="Tally date_to cannot be before date_from")

    run.date_from = from_dt.isoformat()
    run.date_to = to_dt.isoformat()
    run.records_processed = 1
    run.records_failed = 0
    run.status = "running"
    run.finished_at = None
    run.stage = "dates"
    run.stage_status = "running"
    run.progress_note = f"Tally dates fetched ({run.date_from} to {run.date_to})"
    run.last_activity_at = datetime.now(timezone.utc)
    run.checkpoint_token = json.dumps(
        {
            "job_id": job.id,
            "module": "dates",
            "date_from": run.date_from,
            "date_to": run.date_to,
            "period_start": _to_iso_date(period_start_dt) or run.date_from,
            "period_end": _to_iso_date(period_end_dt),
            "current_date": _to_iso_date(current_dt) or run.date_to,
        },
        ensure_ascii=True,
    )

    raw = RawXmlStore(
        sync_run_id=run.id,
        company_id=company.id,
        request_type=f"agent_tally_dates_{job.id}",
        request_xml=f"agent:{job.agent_id or ''}",
        response_xml=body.raw_xml or run.checkpoint_token,
        status="stored",
    )
    db.add(raw)
    job.heartbeat_at = datetime.now(timezone.utc)
    db.commit()

    return {"processed": 1, "failed": 0, "total_processed": run.records_processed, "total_failed": run.records_failed}


legacy_router.add_api_route(
    "/agent/job/{job_id}/tally-dates",
    agent_push_tally_dates,
    methods=["POST"],
    name="legacy_agent_push_tally_dates",
)


@router.post("/agent/job/{job_id}/complete")
def agent_complete(
    job_id: int,
    db: Session = Depends(get_db),
    x_agent_token: str | None = Header(default=None),
):
    registration = _verify_agent_token(db, x_agent_token)
    job = db.query(SyncAgentJob).filter(SyncAgentJob.id == job_id).first()
    if not job:
        raise HTTPException(status_code=404, detail="Agent job not found")
    _assert_agent_can_access_job(db, registration, job)
    run = db.query(SyncRun).filter(SyncRun.id == job.sync_run_id).first()
    if not run:
        raise HTTPException(status_code=404, detail="Sync run not found")

    module_name = (run.module or "all").strip().lower()
    final_stage = (
        "dates"
        if module_name == "dates"
        else "masters"
        if module_name == "masters"
        else "offline_import"
        if module_name == "vouchers"
        else "all"
    )

    job.status = "success"
    job.completed_at = datetime.now(timezone.utc)
    run.status = "success" if (run.records_failed or 0) == 0 else "partial"
    run.stage = final_stage
    run.stage_status = "success"
    run.finished_at = datetime.now(timezone.utc)
    run.last_activity_at = datetime.now(timezone.utc)
    if module_name == "dates":
        run.progress_note = f"Tally dates ready ({run.date_from or '-'} to {run.date_to or '-'})"
    else:
        run.progress_note = f"Agent import completed ({run.records_processed:,} processed)"
    db.commit()
    return {"ok": True}


@router.post("/agent/job/{job_id}/fail")
def agent_fail(
    job_id: int,
    error_summary: str = Form("Agent failed"),
    db: Session = Depends(get_db),
    x_agent_token: str | None = Header(default=None),
):
    registration = _verify_agent_token(db, x_agent_token)
    job = db.query(SyncAgentJob).filter(SyncAgentJob.id == job_id).first()
    if not job:
        raise HTTPException(status_code=404, detail="Agent job not found")
    _assert_agent_can_access_job(db, registration, job)
    run = db.query(SyncRun).filter(SyncRun.id == job.sync_run_id).first()
    if not run:
        raise HTTPException(status_code=404, detail="Sync run not found")

    module_name = (run.module or "all").strip().lower()
    final_stage = (
        "dates"
        if module_name == "dates"
        else "masters"
        if module_name == "masters"
        else "offline_import"
        if module_name == "vouchers"
        else "all"
    )

    job.status = "failed"
    job.error_summary = error_summary[:1000]
    job.completed_at = datetime.now(timezone.utc)
    run.status = "failed"
    run.stage = final_stage
    run.stage_status = "failed"
    run.error_summary = error_summary[:1000]
    run.finished_at = datetime.now(timezone.utc)
    run.last_activity_at = datetime.now(timezone.utc)
    db.commit()
    return {"ok": True}


@router.post("/cancel/{run_id}", response_model=SyncRunOut)
def cancel_sync(run_id: int, db: Session = Depends(get_db)):
    run = db.query(SyncRun).filter(SyncRun.id == run_id).first()
    if not run:
        raise HTTPException(status_code=404, detail="Sync run not found")
    if run.status not in ("running", "queued"):
        raise HTTPException(status_code=400, detail=f"Cannot cancel a sync with status '{run.status}'")
    run.status = "cancelled"
    run.stage_status = "cancelled"
    run.finished_at = datetime.now(timezone.utc)
    run.last_activity_at = datetime.now(timezone.utc)
    db.query(SyncAgentJob).filter(SyncAgentJob.sync_run_id == run.id, SyncAgentJob.status.in_(["queued", "running"])).update({"status": "cancelled"}, synchronize_session=False)
    db.commit()
    db.refresh(run)
    return SyncRunOut.model_validate(run)


@router.post("/history/{run_id}/accept-partial", response_model=SyncRunOut)
def accept_partial_sync_run(run_id: int, db: Session = Depends(get_db)):
    run = db.query(SyncRun).filter(SyncRun.id == run_id).first()
    if not run:
        raise HTTPException(status_code=404, detail="Sync run not found")
    if run.status not in ("failed", "partial"):
        raise HTTPException(status_code=400, detail=f"Run status '{run.status}' is not eligible for partial acceptance")
    if (run.records_processed or 0) <= 0:
        raise HTTPException(status_code=400, detail="No processed records available to accept")

    now_utc = datetime.now(timezone.utc)
    run.status = "partial"
    run.stage = run.stage or "offline_import"
    run.stage_status = "partial"
    run.finished_at = run.finished_at or now_utc
    run.last_activity_at = now_utc
    if _is_startup_interrupted_error(run.error_summary):
        run.error_summary = STALE_INTERRUPTED_PARTIAL_MSG
    run.progress_note = f"User accepted partial import ({run.records_processed:,} processed)"

    db.query(SyncAgentJob).filter(
        SyncAgentJob.sync_run_id == run.id,
        SyncAgentJob.status.in_(["queued", "running"]),
    ).update({"status": "cancelled", "completed_at": now_utc}, synchronize_session=False)

    db.commit()
    db.refresh(run)
    return SyncRunOut.model_validate(run)


@router.post("/history/{run_id}/resume", response_model=SyncRunOut)
def resume_sync_run(
    run_id: int,
    req: SyncResumeIn,
    background_tasks: BackgroundTasks,
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    source_run = db.query(SyncRun).filter(SyncRun.id == run_id).with_for_update().first()
    if not source_run:
        raise HTTPException(status_code=404, detail="Sync run not found")
    if source_run.status not in ("failed", "partial", "cancelled"):
        raise HTTPException(status_code=400, detail=f"Run status '{source_run.status}' is not eligible for resume")
    if (source_run.module or "all").strip().lower() != "vouchers":
        raise HTTPException(status_code=400, detail="Resume is currently supported only for voucher runs")
    reuse_current_run = bool(getattr(req, "reuse_current_run", True))
    workspace = resolve_user_workspace(db=db, user_id=current_user.id, request=request)
    company = (
        db.query(Company)
        .filter(Company.id == source_run.company_id)
        .filter(Company.workspace_id == workspace.id)
        .first()
    )
    if not company:
        raise HTTPException(status_code=404, detail="Company not found in selected license")

    target_registration: SyncAgentRegistration | None = None
    if not source_run.offline_source_id:
        target_registration = _ensure_user_collector_registration(
            db,
            workspace_id=workspace.id,
            user_id=current_user.id,
            company_id=source_run.company_id,
        )

    # Idempotency guard: do not create parallel resume runs from the same source run.
    if not reuse_current_run:
        existing_resume_q = (
            db.query(SyncRun)
            .filter(SyncRun.company_id == source_run.company_id)
            .filter(SyncRun.module == "vouchers")
            .filter(SyncRun.triggered_by == f"resume:{source_run.id}")
            .filter(SyncRun.status.in_(["queued", "running"]))
        )
        if target_registration:
            existing_job_q = (
                db.query(SyncAgentJob.sync_run_id)
                .filter(SyncAgentJob.requested_by_user_id == current_user.id)
                .filter(SyncAgentJob.target_agent_id == target_registration.agent_id)
            )
            existing_resume_q = existing_resume_q.filter(SyncRun.id.in_(existing_job_q))
        existing_resume = existing_resume_q.order_by(SyncRun.id.desc()).first()
        if existing_resume:
            return SyncRunOut.model_validate(existing_resume)

    suggested_from = _extract_resume_from_checkpoint(source_run)
    date_from_raw = (req.date_from or suggested_from or source_run.date_from or "").strip()
    date_to_raw = (req.date_to or source_run.date_to or "").strip()

    from_dt = _parse_any_date(date_from_raw)
    to_dt = _parse_any_date(date_to_raw)
    if not from_dt or not to_dt:
        raise HTTPException(status_code=400, detail="Resume date_from/date_to must be valid dates")
    if to_dt < from_dt:
        raise HTTPException(status_code=400, detail="Resume date_to cannot be before date_from")

    original_from = _parse_any_date(source_run.date_from)
    original_to = _parse_any_date(source_run.date_to)
    if original_from and from_dt < original_from:
        raise HTTPException(status_code=400, detail=f"Resume start must be on/after {original_from.isoformat()}")
    if original_to and to_dt > original_to:
        raise HTTPException(status_code=400, detail=f"Resume end must be on/before {original_to.isoformat()}")

    strategy = "offline_only"

    if reuse_current_run:
        now_utc = datetime.now(timezone.utc)
        source_run.status = "queued"
        source_run.finished_at = None
        source_run.error_summary = None
        source_run.stage = "queued"
        source_run.stage_status = "queued"
        source_run.progress_note = f"In-place resume requested ({strategy})"
        source_run.last_activity_at = now_utc
        source_run.triggered_by = f"resume-inplace:{source_run.id}"
        source_run.date_from = from_dt.isoformat()
        source_run.date_to = to_dt.isoformat()
        source_run.strategy = strategy
        source_run.load_mode = source_run.load_mode or "full"

        db.query(SyncAgentJob).filter(
            SyncAgentJob.sync_run_id == source_run.id,
            SyncAgentJob.status.in_(["queued", "running"]),
        ).update({"status": "cancelled", "completed_at": now_utc}, synchronize_session=False)

        db.commit()
        db.refresh(source_run)

        if strategy == "offline_only" and not source_run.offline_source_id:
            _enqueue_offline_agent_job(
                db,
                source_run,
                company,
                target_registration=target_registration,
                requested_by_user_id=current_user.id,
            )
            db.commit()
            db.refresh(source_run)
        else:
            from app.modules.connectors.services.sync_engine import execute_sync

            background_tasks.add_task(execute_sync, source_run.id)
        return SyncRunOut.model_validate(source_run)

    resumed_run = SyncRun(
        company_id=source_run.company_id,
        entity_book_id=source_run.entity_book_id,
        sync_type=source_run.sync_type or "manual",
        module="vouchers",
        status="queued",
        triggered_by=f"resume:{source_run.id}",
        date_from=from_dt.isoformat(),
        date_to=to_dt.isoformat(),
        strategy=strategy,
        load_mode=source_run.load_mode or "full",
        offline_source_id=source_run.offline_source_id,
        stage="queued",
        stage_status="queued",
        progress_note=f"Resume requested from run #{source_run.id} ({strategy})",
    )
    db.add(resumed_run)
    db.commit()
    db.refresh(resumed_run)

    if strategy == "offline_only" and not resumed_run.offline_source_id:
        _enqueue_offline_agent_job(
            db,
            resumed_run,
            company,
            target_registration=target_registration,
            requested_by_user_id=current_user.id,
        )
        db.commit()
        db.refresh(resumed_run)
    else:
        from app.modules.connectors.services.sync_engine import execute_sync

        background_tasks.add_task(execute_sync, resumed_run.id)
    return SyncRunOut.model_validate(resumed_run)


@router.post("/test-connection")
def test_tally_connection(company_id: int, entity_book_id: int | None = None, db: Session = Depends(get_db)):
    company = db.query(Company).filter(Company.id == company_id).first()
    if not company:
        raise HTTPException(status_code=404, detail="Company not found")

    selected_book = None
    if entity_book_id is not None:
        selected_book = (
            db.query(EntityBook)
            .filter(EntityBook.id == entity_book_id, EntityBook.entity_id == company_id)
            .first()
        )
        if not selected_book:
            raise HTTPException(status_code=404, detail="Book not found for selected entity")
        if not selected_book.is_active:
            raise HTTPException(status_code=400, detail="Selected book is inactive")

    tally_company_name = (
        (selected_book.tally_company_name if selected_book and selected_book.tally_company_name else None)
        or company.tally_company_name
    )
    tally_host = (
        (selected_book.tally_host if selected_book and selected_book.tally_host else None)
        or company.tally_host
    )
    tally_port = (
        (selected_book.tally_port if selected_book and selected_book.tally_port else None)
        or company.tally_port
    )

    from app.modules.connectors.services.tally_connector import TallyConnector

    connector = TallyConnector(tally_host, tally_port)
    result = connector.test_connection(tally_company_name)
    result["resolved_tally_company_name"] = tally_company_name
    result["resolved_tally_host"] = tally_host
    result["resolved_tally_port"] = tally_port
    result["resolved_entity_book_id"] = selected_book.id if selected_book else None
    return result


@router.get("/company-stats/{company_id}")
def company_sync_stats(company_id: int, db: Session = Depends(get_db)):
    total_vouchers = (
        db.query(sqlfunc.count(VoucherHeader.id))
        .filter(VoucherHeader.company_id == company_id)
        .scalar()
        or 0
    )

    running = (
        db.query(SyncRun)
        .filter(
            SyncRun.company_id == company_id,
            SyncRun.status.in_(["running", "queued"]),
        )
        .order_by(SyncRun.id.desc())
        .first()
    )

    return {
        "total_vouchers": total_vouchers,
        "running_sync": SyncRunOut.model_validate(running) if running else None,
    }


def _agent_status_job_payload(job: SyncAgentJob | None) -> dict | None:
    if not job:
        return None
    return {
        "id": job.id,
        "sync_run_id": job.sync_run_id,
        "status": job.status,
        "agent_id": job.agent_id,
        "target_agent_id": getattr(job, "target_agent_id", None),
        "requested_by_user_id": getattr(job, "requested_by_user_id", None),
        "date_from": job.date_from,
        "date_to": job.date_to,
        "assigned_at": job.assigned_at,
        "heartbeat_at": job.heartbeat_at,
        "completed_at": job.completed_at,
        "error_summary": job.error_summary,
    }


@router.get("/agent/status/{company_id}")
def agent_status(
    company_id: int,
    request: Request,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    workspace = resolve_user_workspace(db=db, user_id=current_user.id, request=request)
    company = (
        db.query(Company)
        .filter(Company.id == company_id)
        .filter(Company.workspace_id == workspace.id)
        .first()
    )
    if not company:
        raise HTTPException(status_code=404, detail="Company not found in selected license")

    user_job_scope = or_(
        SyncAgentJob.requested_by_user_id == current_user.id,
        SyncAgentJob.requested_by_user_id.is_(None),
    )
    job = (
        db.query(SyncAgentJob)
        .filter(
            SyncAgentJob.company_id == company_id,
            SyncAgentJob.status.in_(["queued", "running"]),
        )
        .filter(user_job_scope)
        .order_by(SyncAgentJob.id.desc())
        .first()
    )
    latest_job = (
        db.query(SyncAgentJob)
        .filter(SyncAgentJob.company_id == company_id)
        .filter(user_job_scope)
        .order_by(SyncAgentJob.id.desc())
        .first()
    )
    timeout_minutes = max(1, int(settings.AGENT_HEARTBEAT_TIMEOUT_MINUTES or 10))
    if not job:
        return {
            "has_agent_job": False,
            "job": None,
            "is_stale": False,
            "heartbeat_timeout_minutes": timeout_minutes,
            "latest_job": _agent_status_job_payload(latest_job),
        }
    now = datetime.now(timezone.utc)
    is_stale = False
    if job.status == "running" and job.heartbeat_at:
        is_stale = (now - job.heartbeat_at).total_seconds() > timeout_minutes * 60
    return {
        "has_agent_job": True,
        "job": _agent_status_job_payload(job),
        "is_stale": is_stale,
        "heartbeat_timeout_minutes": timeout_minutes,
        "latest_job": _agent_status_job_payload(latest_job),
    }


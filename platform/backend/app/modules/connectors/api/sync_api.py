from datetime import date, datetime, timezone
from pathlib import Path
import json
import zipfile

from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, Header, HTTPException, UploadFile
from fastapi.responses import FileResponse
from sqlalchemy import func as sqlfunc
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.config import get_settings
from app.models.company import Company
from app.models.raw_xml import RawXmlStore
from app.models.sync import SyncAgentJob, SyncOfflineSource, SyncRun
from app.models.voucher import VoucherHeader
from app.schemas.sync import AgentBatchIn, AgentJobOut, AgentXmlBatchIn, OfflineSourceOut, SyncRunOut, SyncTrigger
from app.modules.connectors.services import xml_parser
from app.modules.connectors.services.sync_engine import _is_cost_centre_txn_enabled, _upsert_vouchers_from_parsed

router = APIRouter(prefix="/api/sync", tags=["Sync"])
settings = get_settings()


def _verify_agent_token(x_agent_token: str | None) -> None:
    if not x_agent_token or x_agent_token != settings.AGENT_SHARED_TOKEN:
        raise HTTPException(status_code=401, detail="Invalid agent token")


def _expire_stale_jobs(db: Session) -> None:
    timeout_minutes = max(1, int(settings.AGENT_HEARTBEAT_TIMEOUT_MINUTES or 10))
    stale_rows = (
        db.query(SyncAgentJob)
        .filter(SyncAgentJob.status == "running")
        .all()
    )
    now = datetime.now(timezone.utc)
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
            run.stage = "offline_import"
            run.stage_status = "failed"
            run.error_summary = job.error_summary
            run.finished_at = now
            run.last_activity_at = now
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


@router.get("/history", response_model=list[SyncRunOut])
def sync_history(company_id: int | None = None, limit: int = 50, db: Session = Depends(get_db)):
    _expire_stale_jobs(db)
    q = db.query(SyncRun).order_by(SyncRun.id.desc())
    if company_id:
        q = q.filter(SyncRun.company_id == company_id)
    return [SyncRunOut.model_validate(s) for s in q.limit(limit).all()]


@router.get("/history/{run_id}", response_model=SyncRunOut)
def sync_run_detail(run_id: int, db: Session = Depends(get_db)):
    _expire_stale_jobs(db)
    run = db.query(SyncRun).filter(SyncRun.id == run_id).first()
    if not run:
        raise HTTPException(status_code=404, detail="Sync run not found")
    return SyncRunOut.model_validate(run)


@router.get("/collector/download")
def download_collector():
    artifact, media_type = _collector_download_artifact()
    return FileResponse(path=str(artifact), filename=artifact.name, media_type=media_type)


@router.post("/trigger", response_model=SyncRunOut)
def trigger_sync(req: SyncTrigger, background_tasks: BackgroundTasks, db: Session = Depends(get_db)):
    company = db.query(Company).filter(Company.id == req.company_id).first()
    if not company:
        raise HTTPException(status_code=404, detail="Company not found")

    module = (req.module or "all").strip().lower()
    if module not in ("all", "masters", "vouchers"):
        module = "all"

    strategy = (req.strategy or "hybrid").strip().lower()
    if strategy == "online_only":
        strategy = "live_only"
    if strategy not in ("hybrid", "live_only", "offline_only"):
        strategy = "hybrid"

    # Masters sync never needs voucher/offline strategy routing.
    if module == "masters":
        strategy = "hybrid"

    if strategy == "offline_only" and (not req.date_from or not req.date_to):
        raise HTTPException(
            status_code=400,
            detail="For offline_only strategy, date_from and date_to are required.",
        )

    # Backend-enforced mode: always run in full extraction mode.
    load_mode = "full"

    run = SyncRun(
        company_id=req.company_id,
        sync_type=req.sync_type,
        module=module,
        status="queued",
        triggered_by="manual",
        date_from=req.date_from,
        date_to=req.date_to,
        strategy=strategy,
        load_mode=load_mode,
        offline_source_id=req.offline_source_id,
        stage="queued",
        stage_status="queued",
    )
    db.add(run)
    db.commit()
    db.refresh(run)

    if module == "vouchers" and strategy == "offline_only" and not req.offline_source_id:
        job = SyncAgentJob(
            sync_run_id=run.id,
            company_id=run.company_id,
            status="queued",
            date_from=run.date_from,
            date_to=run.date_to,
            payload=json.dumps({"load_mode": run.load_mode, "strategy": run.strategy}),
        )
        run.status = "running"
        run.stage = "offline_import"
        run.stage_status = "queued"
        run.progress_note = "Waiting for local collector agent to pick this job"
        run.last_activity_at = datetime.now(timezone.utc)
        db.add(job)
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
    x_agent_token: str | None = Header(default=None),
):
    _verify_agent_token(x_agent_token)
    return {"agent_id": agent_id, "version": version, "registered": True}


@router.get("/agent/job", response_model=AgentJobOut | None)
def pull_agent_job(
    agent_id: str,
    db: Session = Depends(get_db),
    x_agent_token: str | None = Header(default=None),
):
    _verify_agent_token(x_agent_token)
    _expire_stale_jobs(db)
    job = db.query(SyncAgentJob).filter(SyncAgentJob.status == "queued").order_by(SyncAgentJob.id.asc()).first()
    if not job:
        return None
    run = db.query(SyncRun).filter(SyncRun.id == job.sync_run_id).first()
    if not run or run.status == "cancelled":
        job.status = "cancelled"
        db.commit()
        return None

    job.status = "running"
    job.agent_id = agent_id
    job.assigned_at = datetime.now(timezone.utc)
    job.heartbeat_at = datetime.now(timezone.utc)
    run.stage = "offline_import"
    run.stage_status = "running"
    run.progress_note = f"Agent {agent_id} picked job #{job.id}"
    run.last_activity_at = datetime.now(timezone.utc)
    db.commit()
    return AgentJobOut(
        id=job.id,
        sync_run_id=job.sync_run_id,
        company_id=job.company_id,
        status=job.status,
        date_from=job.date_from,
        date_to=job.date_to,
    )


@router.post("/agent/job/{job_id}/heartbeat")
def agent_heartbeat(
    job_id: int,
    db: Session = Depends(get_db),
    x_agent_token: str | None = Header(default=None),
):
    _verify_agent_token(x_agent_token)
    job = db.query(SyncAgentJob).filter(SyncAgentJob.id == job_id).first()
    if not job:
        raise HTTPException(status_code=404, detail="Agent job not found")
    job.heartbeat_at = datetime.now(timezone.utc)
    run = db.query(SyncRun).filter(SyncRun.id == job.sync_run_id).first()
    if run:
        run.last_activity_at = datetime.now(timezone.utc)
    db.commit()
    return {"ok": True}


@router.post("/agent/job/{job_id}/batch")
def agent_push_batch(
    job_id: int,
    body: AgentBatchIn,
    db: Session = Depends(get_db),
    x_agent_token: str | None = Header(default=None),
):
    _verify_agent_token(x_agent_token)
    job = db.query(SyncAgentJob).filter(SyncAgentJob.id == job_id).first()
    if not job:
        raise HTTPException(status_code=404, detail="Agent job not found")
    if job.status != "running":
        raise HTTPException(status_code=400, detail=f"Job is not running ({job.status})")

    run = db.query(SyncRun).filter(SyncRun.id == job.sync_run_id).first()
    if not run:
        raise HTTPException(status_code=404, detail="Sync run not found")
    company = db.query(Company).filter(Company.id == run.company_id).first()
    if not company:
        raise HTTPException(status_code=404, detail="Company not found")

    run.load_mode = "full"
    vouchers = body.vouchers or []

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
        enable_cost_centre_txn=_is_cost_centre_txn_enabled(company) and run.load_mode == "full",
    )

    run.records_processed = (run.records_processed or 0) + p
    run.records_failed = (run.records_failed or 0) + f
    run.stage = "offline_import"
    run.stage_status = "running"
    run.progress_note = f"Agent import running ({run.records_processed:,} done)"
    run.last_activity_at = datetime.now(timezone.utc)
    run.error_summary = "; ".join(errs[:5]) if errs else run.error_summary
    run.checkpoint_token = json.dumps({"job_id": job.id, "processed": run.records_processed}, ensure_ascii=True)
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
    _verify_agent_token(x_agent_token)
    job = db.query(SyncAgentJob).filter(SyncAgentJob.id == job_id).first()
    if not job:
        raise HTTPException(status_code=404, detail="Agent job not found")
    if job.status != "running":
        raise HTTPException(status_code=400, detail=f"Job is not running ({job.status})")

    run = db.query(SyncRun).filter(SyncRun.id == job.sync_run_id).first()
    if not run:
        raise HTTPException(status_code=404, detail="Sync run not found")
    company = db.query(Company).filter(Company.id == run.company_id).first()
    if not company:
        raise HTTPException(status_code=404, detail="Company not found")

    xml_text = (body.xml_text or "").strip()
    if not xml_text:
        return {"processed": 0, "failed": 0, "total_processed": run.records_processed or 0, "total_failed": run.records_failed or 0}

    run.load_mode = "full"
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
        enable_cost_centre_txn=_is_cost_centre_txn_enabled(company) and run.load_mode == "full",
    )

    run.records_processed = (run.records_processed or 0) + p
    run.records_failed = (run.records_failed or 0) + f
    run.stage = "offline_import"
    run.stage_status = "running"
    run.progress_note = f"Agent import running ({run.records_processed:,} done)"
    run.last_activity_at = datetime.now(timezone.utc)
    run.error_summary = "; ".join(errs[:5]) if errs else run.error_summary
    run.checkpoint_token = json.dumps({"job_id": job.id, "processed": run.records_processed}, ensure_ascii=True)
    job.heartbeat_at = datetime.now(timezone.utc)
    db.commit()

    return {"processed": p, "failed": f, "total_processed": run.records_processed, "total_failed": run.records_failed}


@router.post("/agent/job/{job_id}/complete")
def agent_complete(
    job_id: int,
    db: Session = Depends(get_db),
    x_agent_token: str | None = Header(default=None),
):
    _verify_agent_token(x_agent_token)
    job = db.query(SyncAgentJob).filter(SyncAgentJob.id == job_id).first()
    if not job:
        raise HTTPException(status_code=404, detail="Agent job not found")
    run = db.query(SyncRun).filter(SyncRun.id == job.sync_run_id).first()
    if not run:
        raise HTTPException(status_code=404, detail="Sync run not found")

    job.status = "success"
    job.completed_at = datetime.now(timezone.utc)
    run.status = "success" if (run.records_failed or 0) == 0 else "partial"
    run.stage = "offline_import"
    run.stage_status = "success"
    run.finished_at = datetime.now(timezone.utc)
    run.last_activity_at = datetime.now(timezone.utc)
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
    _verify_agent_token(x_agent_token)
    job = db.query(SyncAgentJob).filter(SyncAgentJob.id == job_id).first()
    if not job:
        raise HTTPException(status_code=404, detail="Agent job not found")
    run = db.query(SyncRun).filter(SyncRun.id == job.sync_run_id).first()
    if not run:
        raise HTTPException(status_code=404, detail="Sync run not found")

    job.status = "failed"
    job.error_summary = error_summary[:1000]
    job.completed_at = datetime.now(timezone.utc)
    run.status = "failed"
    run.stage = "offline_import"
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


@router.post("/test-connection")
def test_tally_connection(company_id: int, db: Session = Depends(get_db)):
    company = db.query(Company).filter(Company.id == company_id).first()
    if not company:
        raise HTTPException(status_code=404, detail="Company not found")

    from app.modules.connectors.services.tally_connector import TallyConnector

    connector = TallyConnector(company.tally_host, company.tally_port)
    return connector.test_connection(company.tally_company_name)


@router.get("/company-stats/{company_id}")
def company_sync_stats(company_id: int, db: Session = Depends(get_db)):
    _expire_stale_jobs(db)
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


@router.get("/agent/status/{company_id}")
def agent_status(company_id: int, db: Session = Depends(get_db)):
    _expire_stale_jobs(db)
    job = (
        db.query(SyncAgentJob)
        .filter(SyncAgentJob.company_id == company_id)
        .order_by(SyncAgentJob.id.desc())
        .first()
    )
    if not job:
        return {
            "has_agent_job": False,
            "job": None,
            "is_stale": False,
            "heartbeat_timeout_minutes": int(settings.AGENT_HEARTBEAT_TIMEOUT_MINUTES or 10),
        }
    now = datetime.now(timezone.utc)
    timeout_minutes = max(1, int(settings.AGENT_HEARTBEAT_TIMEOUT_MINUTES or 10))
    is_stale = False
    if job.status == "running" and job.heartbeat_at:
        is_stale = (now - job.heartbeat_at).total_seconds() > timeout_minutes * 60
    return {
        "has_agent_job": True,
        "job": {
            "id": job.id,
            "sync_run_id": job.sync_run_id,
            "status": job.status,
            "agent_id": job.agent_id,
            "date_from": job.date_from,
            "date_to": job.date_to,
            "assigned_at": job.assigned_at,
            "heartbeat_at": job.heartbeat_at,
            "completed_at": job.completed_at,
            "error_summary": job.error_summary,
        },
        "is_stale": is_stale,
        "heartbeat_timeout_minutes": timeout_minutes,
    }


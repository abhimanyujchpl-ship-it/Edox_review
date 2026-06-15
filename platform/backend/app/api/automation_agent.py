from __future__ import annotations

from datetime import datetime, timedelta, timezone
import hashlib
from io import BytesIO
import json
from pathlib import Path
import secrets
from typing import Any
import zipfile

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import FileResponse, Response
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.core.auth_utils import generate_session_token, hash_session_token
from app.core.config import get_settings
from app.core.database import get_db
from app.core.security import LocalAuthUser, get_current_user
from app.models.automation_agent import (
    BrowserAutomationAgent,
    BrowserAutomationAgentPairing,
    BrowserAutomationJob,
    BrowserAutomationJobEvent,
)

router = APIRouter(prefix="/api/automation-agent", tags=["Browser Automation Agent"])
settings = get_settings()

SUPPORTED_MODULES = {"gst", "traces", "income_tax"}
SUPPORTED_ACTIONS = {"smoke_open_portal", "open_login"}
DEFAULT_POLL_INTERVAL_MS = 5000
WORKFLOW_SOURCE_ACTIONS = {"smoke_open_portal": "open_login", "open_login": "open_login"}


class RegisterRequest(BaseModel):
    agent_id: str
    version: str | None = None
    machine: dict[str, Any] | None = None
    pairing_code: str | None = None
    capabilities: dict[str, Any] | None = None


class HeartbeatRequest(BaseModel):
    agent_id: str
    version: str | None = None
    machine: dict[str, Any] | None = None
    capabilities: dict[str, Any] | None = None
    running_jobs: list[Any] = Field(default_factory=list)
    capacity: dict[str, Any] | None = None


class NextJobRequest(BaseModel):
    agent_id: str
    capacity: dict[str, Any] | None = None
    modules: list[str] = Field(default_factory=list)


class PairStartRequest(BaseModel):
    agent_id: str
    version: str | None = None
    machine: dict[str, Any] | None = None
    capabilities: dict[str, Any] | None = None


class PairPollRequest(BaseModel):
    agent_id: str
    pair_code: str


class PairCompleteRequest(BaseModel):
    pair_code: str


class JobCreateRequest(BaseModel):
    module: str
    action: str = "open_login"
    requires_user: bool = True
    headless: bool = False
    payload: dict[str, Any] = Field(default_factory=dict)
    workspace_id: int | None = None
    entity_id: int | None = None


class JobStatusRequest(BaseModel):
    state: str = "running"
    message: str | None = None
    module: str | None = None
    action: str | None = None
    details: dict[str, Any] | None = None


class JobCompleteRequest(BaseModel):
    state: str = "completed"
    result: dict[str, Any] | None = None


class JobFailRequest(BaseModel):
    code: str = "AGENT_JOB_FAILED"
    message: str = "Browser automation job failed."
    details: dict[str, Any] | None = None


def _json_dumps(value: Any) -> str:
    return json.dumps(value if value is not None else {}, separators=(",", ":"), default=str)


def _json_loads(value: str | None, fallback: Any) -> Any:
    if not value:
        return fallback
    try:
        return json.loads(value)
    except Exception:
        return fallback


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _clean_token(value: str | None) -> str:
    return str(value or "").strip()


def _normalize_pair_code(value: str | None) -> str:
    return str(value or "").strip().upper().replace("-", "").replace(" ", "")


def _generate_pair_code() -> str:
    alphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"
    return "".join(secrets.choice(alphabet) for _ in range(8))


def _resolve_api_base_url(request: Request) -> str:
    configured = _clean_token(getattr(settings, "BROWSER_AGENT_PUBLIC_API_BASE_URL", ""))
    if not configured:
        configured = _clean_token(getattr(settings, "COLLECTOR_PUBLIC_API_BASE_URL", ""))
    if configured:
        return configured.rstrip("/")
    return f"{str(request.base_url).rstrip('/')}/api"


def _expire_stale_pairings(db: Session) -> None:
    now_utc = _now()
    touched = (
        db.query(BrowserAutomationAgentPairing)
        .filter(BrowserAutomationAgentPairing.status == "pending")
        .filter(BrowserAutomationAgentPairing.expires_at < now_utc)
        .update({"status": "expired"}, synchronize_session=False)
    )
    if touched:
        db.commit()


def _request_agent_id(request: Request, fallback: str | None = None) -> str:
    agent_id = _clean_token(request.headers.get("x-agent-id") or fallback)
    if not agent_id:
        raise HTTPException(status_code=401, detail="Missing x-agent-id")
    return agent_id


def _request_agent_token(request: Request) -> str:
    token = _clean_token(request.headers.get("x-agent-token"))
    if not token:
        raise HTTPException(status_code=401, detail="Missing x-agent-token")
    return token


def _is_shared_agent_token(token: str) -> bool:
    expected = _clean_token(settings.AGENT_SHARED_TOKEN)
    return bool(expected and token and secrets.compare_digest(token, expected))


def _verify_agent(db: Session, request: Request, *, fallback_agent_id: str | None = None) -> BrowserAutomationAgent | None:
    agent_id = _request_agent_id(request, fallback_agent_id)
    token = _request_agent_token(request)
    agent = db.query(BrowserAutomationAgent).filter(BrowserAutomationAgent.agent_id == agent_id).first()
    if _is_shared_agent_token(token):
        if agent:
            agent.last_seen_at = _now()
        return agent
    token_hash = hash_session_token(token)
    if not agent or agent.status != "active" or not secrets.compare_digest(agent.token_hash or "", token_hash):
        raise HTTPException(status_code=401, detail="Invalid browser automation agent token")
    agent.last_seen_at = _now()
    return agent


def _job_visible(job: BrowserAutomationJob) -> bool:
    return bool(job.requires_user) or not bool(job.headless)


def _job_out(job: BrowserAutomationJob) -> dict[str, Any]:
    return {
        "id": str(job.id),
        "module": job.module,
        "action": job.action,
        "workspace_id": str(job.workspace_id) if job.workspace_id else None,
        "entity_id": str(job.entity_id) if job.entity_id else None,
        "requires_user": bool(job.requires_user),
        "headless": bool(job.headless),
        "payload": _json_loads(job.payload_json, {}),
        "created_at": job.created_at,
        "assigned_agent_id": job.assigned_agent_id,
        "status": job.status,
    }


def _agent_out(agent: BrowserAutomationAgent) -> dict[str, Any]:
    return {
        "agent_id": agent.agent_id,
        "status": agent.status,
        "version": agent.version,
        "machine": _json_loads(agent.machine_json, {}),
        "capabilities": _json_loads(agent.capabilities_json, {}),
        "workspace_id": agent.workspace_id,
        "paired_by_user_id": agent.paired_by_user_id,
        "last_seen_at": agent.last_seen_at,
        "created_at": agent.created_at,
        "updated_at": agent.updated_at,
    }


def _pairing_out(pairing: BrowserAutomationAgentPairing) -> dict[str, Any]:
    return {
        "pair_code": pairing.pair_code,
        "agent_id": pairing.agent_id,
        "status": pairing.status,
        "version": pairing.version,
        "machine": _json_loads(pairing.machine_json, {}),
        "capabilities": _json_loads(pairing.capabilities_json, {}),
        "expires_at": pairing.expires_at,
        "completed_at": pairing.completed_at,
        "claimed_at": pairing.claimed_at,
    }


def _record_event(
    db: Session,
    *,
    job: BrowserAutomationJob,
    agent_id: str | None,
    state: str,
    message: str | None = None,
    details: dict[str, Any] | None = None,
) -> None:
    db.add(
        BrowserAutomationJobEvent(
            job_id=job.id,
            agent_id=agent_id,
            state=state,
            message=message,
            details_json=_json_dumps(details or {}),
        )
    )


def _load_job_for_agent(db: Session, request: Request, job_id: int) -> tuple[BrowserAutomationJob, str]:
    agent_id = _request_agent_id(request)
    _verify_agent(db, request, fallback_agent_id=agent_id)
    job = db.query(BrowserAutomationJob).filter(BrowserAutomationJob.id == job_id).first()
    if not job:
        raise HTTPException(status_code=404, detail="Browser automation job not found")
    if job.assigned_agent_id and job.assigned_agent_id != agent_id and not _is_shared_agent_token(_request_agent_token(request)):
        raise HTTPException(status_code=403, detail="Job is assigned to another agent")
    return job, agent_id


def _browser_agent_root() -> Path:
    current = Path(__file__).resolve()
    for parent in current.parents:
        candidate = parent / "modules" / "browser_automation_agent"
        if (candidate / "src").exists() and (candidate / "package.json").exists():
            return candidate
    raise HTTPException(status_code=500, detail="Browser automation agent package missing on server")


def _workflow_source_path(module_key: str, action: str) -> Path | None:
    module_name = module_key.strip().lower().replace("-", "_")
    action_name = action.strip().lower()
    if module_name not in SUPPORTED_MODULES or action_name not in SUPPORTED_ACTIONS:
        return None
    source_action = WORKFLOW_SOURCE_ACTIONS.get(action_name)
    if not source_action:
        return None
    candidate = _browser_agent_root() / "workflows" / module_name / f"{source_action}.mjs"
    return candidate if candidate.exists() else None


def _workflow_payload(module_key: str, action: str) -> tuple[Path, bytes, str, str]:
    source_path = _workflow_source_path(module_key, action)
    if not source_path:
        raise HTTPException(status_code=404, detail="Browser automation workflow not found")
    content = source_path.read_bytes()
    sha256 = hashlib.sha256(content).hexdigest()
    version = f"sha256-{sha256[:16]}"
    return source_path, content, sha256, version


def _browser_agent_zip(agent_dir: Path) -> bytes:
    files = [
        agent_dir / "README.md",
        agent_dir / "package.json",
        agent_dir / ".env.example",
        agent_dir / "docs" / "API_CONTRACT.md",
        *sorted((agent_dir / "src").rglob("*.js")),
    ]
    optional_files = [agent_dir / "package-lock.json", agent_dir / "run_agent.bat"]
    files.extend(path for path in optional_files if path.exists())
    if not all(path.exists() for path in files):
        raise HTTPException(status_code=500, detail="Browser automation agent package files missing on server")

    buffer = BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        for path in files:
            archive.write(path, arcname=str(path.relative_to(agent_dir)))
    return buffer.getvalue()


@router.get("/download")
def download_browser_automation_agent():
    agent_dir = _browser_agent_root()
    artifact = agent_dir / "dist" / "EdoxBrowserAutomationAgent.exe"
    if artifact.exists():
        mtime = datetime.fromtimestamp(artifact.stat().st_mtime, tz=timezone.utc)
        download_name = f"{artifact.stem}_{mtime:%Y%m%d_%H%M%S}{artifact.suffix}"
        response = FileResponse(path=str(artifact), filename=download_name, media_type="application/octet-stream")
    else:
        response = Response(content=_browser_agent_zip(agent_dir), media_type="application/zip")
        response.headers["Content-Disposition"] = 'attachment; filename="edox_browser_automation_agent.zip"'

    response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
    response.headers["Pragma"] = "no-cache"
    response.headers["Expires"] = "0"
    return response


@router.post("/pair/start")
def start_browser_automation_agent_pairing(payload: PairStartRequest, db: Session = Depends(get_db)):
    agent_id = _clean_token(payload.agent_id)
    if len(agent_id) < 3 or len(agent_id) > 120:
        raise HTTPException(status_code=400, detail="Invalid agent_id")

    _expire_stale_pairings(db)
    now_utc = _now()
    existing = (
        db.query(BrowserAutomationAgentPairing)
        .filter(BrowserAutomationAgentPairing.agent_id == agent_id)
        .filter(BrowserAutomationAgentPairing.status == "pending")
        .filter(BrowserAutomationAgentPairing.expires_at > now_utc)
        .order_by(BrowserAutomationAgentPairing.id.desc())
        .first()
    )
    if existing:
        return {
            "success": True,
            "pair_code": existing.pair_code,
            "status": existing.status,
            "expires_at": existing.expires_at,
            "poll_interval_ms": DEFAULT_POLL_INTERVAL_MS,
            "verify_hint": "Enter this code in Edox > External Connectors > Browser Agent.",
        }

    pair_code = ""
    for _ in range(12):
        candidate = _generate_pair_code()
        conflict = db.query(BrowserAutomationAgentPairing.id).filter(BrowserAutomationAgentPairing.pair_code == candidate).first()
        if not conflict:
            pair_code = candidate
            break
    if not pair_code:
        raise HTTPException(status_code=500, detail="Failed to allocate browser agent pair code")

    pairing = BrowserAutomationAgentPairing(
        pair_code=pair_code,
        agent_id=agent_id,
        version=_clean_token(payload.version) or None,
        machine_json=_json_dumps(payload.machine or {}),
        capabilities_json=_json_dumps(payload.capabilities or {}),
        status="pending",
        expires_at=now_utc + timedelta(minutes=15),
    )
    db.add(pairing)
    db.commit()
    db.refresh(pairing)
    return {
        "success": True,
        "pair_code": pairing.pair_code,
        "status": pairing.status,
        "expires_at": pairing.expires_at,
        "poll_interval_ms": DEFAULT_POLL_INTERVAL_MS,
        "verify_hint": "Enter this code in Edox > External Connectors > Browser Agent.",
    }


@router.post("/pair/poll")
def poll_browser_automation_agent_pairing(payload: PairPollRequest, request: Request, db: Session = Depends(get_db)):
    _expire_stale_pairings(db)
    pair_code = _normalize_pair_code(payload.pair_code)
    agent_id = _clean_token(payload.agent_id)
    pairing = db.query(BrowserAutomationAgentPairing).filter(BrowserAutomationAgentPairing.pair_code == pair_code).first()
    if not pairing or pairing.agent_id != agent_id:
        raise HTTPException(status_code=404, detail="Pairing code not found")

    now_utc = _now()
    if pairing.status == "pending":
        if pairing.expires_at <= now_utc:
            pairing.status = "expired"
            db.commit()
        return {
            "success": True,
            "status": pairing.status,
            "expires_at": pairing.expires_at,
            "poll_interval_ms": DEFAULT_POLL_INTERVAL_MS,
            "detail": "Waiting for approval in web app",
        }

    if pairing.status == "completed":
        token = _clean_token(pairing.issued_agent_token)
        if not token:
            raise HTTPException(status_code=409, detail="Pairing completed without token")
        pairing.status = "claimed"
        pairing.claimed_at = now_utc
        pairing.issued_agent_token = None
        db.commit()
        return {
            "success": True,
            "status": "paired",
            "expires_at": pairing.expires_at,
            "api_base_url": _resolve_api_base_url(request),
            "agent_token": token,
            "poll_interval_ms": DEFAULT_POLL_INTERVAL_MS,
            "detail": "Pairing complete",
        }

    return {
        "success": True,
        "status": pairing.status,
        "expires_at": pairing.expires_at,
        "poll_interval_ms": DEFAULT_POLL_INTERVAL_MS,
        "detail": "Pairing is no longer active",
    }


@router.post("/pair/complete")
def complete_browser_automation_agent_pairing(
    payload: PairCompleteRequest,
    db: Session = Depends(get_db),
    current_user: LocalAuthUser = Depends(get_current_user),
):
    _expire_stale_pairings(db)
    pair_code = _normalize_pair_code(payload.pair_code)
    pairing = db.query(BrowserAutomationAgentPairing).filter(BrowserAutomationAgentPairing.pair_code == pair_code).first()
    if not pairing:
        raise HTTPException(status_code=404, detail="Pairing code not found")
    if pairing.status != "pending":
        raise HTTPException(status_code=400, detail=f"Pairing code is {pairing.status}")
    if pairing.expires_at <= _now():
        pairing.status = "expired"
        db.commit()
        raise HTTPException(status_code=400, detail="Pairing code expired")

    plain_token = generate_session_token()
    token_hash = hash_session_token(plain_token)
    agent = db.query(BrowserAutomationAgent).filter(BrowserAutomationAgent.agent_id == pairing.agent_id).first()
    if not agent:
        agent = BrowserAutomationAgent(agent_id=pairing.agent_id, token_hash=token_hash, status="active")
        db.add(agent)
    agent.token_hash = token_hash
    agent.status = "active"
    agent.version = pairing.version
    agent.machine_json = pairing.machine_json
    agent.capabilities_json = pairing.capabilities_json
    agent.workspace_id = getattr(current_user, "workspace_id", None)
    agent.paired_by_user_id = current_user.id
    agent.last_seen_at = _now()

    pairing.status = "completed"
    pairing.issued_agent_token = plain_token
    pairing.workspace_id = getattr(current_user, "workspace_id", None)
    pairing.completed_by_user_id = current_user.id
    pairing.completed_at = _now()
    db.commit()
    db.refresh(pairing)
    return {
        "success": True,
        "pairing": _pairing_out(pairing),
    }


@router.get("/workflows/{module_key}/{action}/manifest")
def browser_automation_workflow_manifest(
    module_key: str,
    action: str,
    request: Request,
    current_version: str | None = None,
    db: Session = Depends(get_db),
):
    _verify_agent(db, request)
    module_name = module_key.strip().lower().replace("-", "_")
    action_name = action.strip().lower()
    source_path = _workflow_source_path(module_name, action_name)
    if not source_path:
        return {
            "available": False,
            "module": module_name,
            "action": action_name,
            "reason": "No server workflow package is published for this module/action.",
        }

    _, _, sha256, version = _workflow_payload(module_name, action_name)
    return {
        "available": True,
        "module": module_name,
        "action": action_name,
        "version": version,
        "current_version": current_version,
        "up_to_date": bool(current_version and current_version == version),
        "entrypoint": "workflow.mjs",
        "source_sha256": sha256,
        "source_url": f"/automation-agent/workflows/{module_name}/{action_name}/source?version={version}",
        "required": True,
    }


@router.get("/workflows/{module_key}/{action}/source")
def browser_automation_workflow_source(
    module_key: str,
    action: str,
    request: Request,
    version: str | None = None,
    db: Session = Depends(get_db),
):
    _verify_agent(db, request)
    module_name = module_key.strip().lower().replace("-", "_")
    action_name = action.strip().lower()
    _, content, _, expected_version = _workflow_payload(module_name, action_name)
    if version and version != expected_version:
        raise HTTPException(status_code=409, detail="Requested workflow version is no longer current")
    response = Response(content=content, media_type="application/javascript")
    response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
    return response


@router.post("/register")
def register_browser_automation_agent(payload: RegisterRequest, request: Request, db: Session = Depends(get_db)):
    agent_id = _request_agent_id(request, payload.agent_id)
    header_token = _clean_token(request.headers.get("x-agent-token"))
    pairing_code = _clean_token(payload.pairing_code)
    issued_token = header_token

    if header_token:
        if not _is_shared_agent_token(header_token):
            existing = db.query(BrowserAutomationAgent).filter(BrowserAutomationAgent.agent_id == agent_id).first()
            if existing and existing.status == "active" and secrets.compare_digest(existing.token_hash or "", hash_session_token(header_token)):
                issued_token = header_token
            else:
                raise HTTPException(status_code=401, detail="Invalid browser automation agent token")
    elif pairing_code and _is_shared_agent_token(pairing_code):
        issued_token = generate_session_token()
    else:
        raise HTTPException(status_code=401, detail="Pairing code or x-agent-token is required")

    agent = db.query(BrowserAutomationAgent).filter(BrowserAutomationAgent.agent_id == agent_id).first()
    if not agent:
        agent = BrowserAutomationAgent(agent_id=agent_id, token_hash=hash_session_token(issued_token), status="active")
        db.add(agent)
    agent.token_hash = hash_session_token(issued_token)
    agent.status = "active"
    agent.version = payload.version
    agent.machine_json = _json_dumps(payload.machine or {})
    agent.capabilities_json = _json_dumps(payload.capabilities or {})
    agent.last_seen_at = _now()
    db.commit()

    return {
        "success": True,
        "agent_token": issued_token,
        "poll_interval_ms": DEFAULT_POLL_INTERVAL_MS,
    }


@router.post("/heartbeat")
def browser_automation_agent_heartbeat(payload: HeartbeatRequest, request: Request, db: Session = Depends(get_db)):
    agent = _verify_agent(db, request, fallback_agent_id=payload.agent_id)
    if agent:
        agent.version = payload.version or agent.version
        agent.machine_json = _json_dumps(payload.machine or _json_loads(agent.machine_json, {}))
        agent.capabilities_json = _json_dumps(payload.capabilities or _json_loads(agent.capabilities_json, {}))
        agent.last_seen_at = _now()
    running_ids = [int(value) for value in payload.running_jobs if str(value).isdigit()]
    if running_ids:
        (
            db.query(BrowserAutomationJob)
            .filter(BrowserAutomationJob.id.in_(running_ids))
            .filter(BrowserAutomationJob.status == "running")
            .update({BrowserAutomationJob.last_heartbeat_at: _now()}, synchronize_session=False)
        )
    db.commit()
    return {"success": True, "poll_interval_ms": DEFAULT_POLL_INTERVAL_MS}


@router.post("/jobs/next")
def next_browser_automation_job(payload: NextJobRequest, request: Request, db: Session = Depends(get_db)):
    agent_id = _request_agent_id(request, payload.agent_id)
    agent = _verify_agent(db, request, fallback_agent_id=agent_id)
    modules = {str(item).strip() for item in payload.modules if str(item).strip()}
    if not modules:
        modules = SUPPORTED_MODULES
    capacity = payload.capacity or {}
    visible_capacity = int(capacity.get("visible") or 0)
    headless_capacity = int(capacity.get("headless") or 0)
    if visible_capacity <= 0 and headless_capacity <= 0:
        return {"job": None}

    query = (
        db.query(BrowserAutomationJob)
        .filter(BrowserAutomationJob.status == "queued")
        .filter(BrowserAutomationJob.module.in_(sorted(modules)))
    )
    if not _is_shared_agent_token(_request_agent_token(request)):
        if not agent or not agent.workspace_id or not agent.paired_by_user_id:
            return {"job": None, "detail": "Browser agent is not paired to a workspace user."}
        query = query.filter(BrowserAutomationJob.workspace_id == agent.workspace_id)
        query = query.filter(BrowserAutomationJob.created_by_user_id == agent.paired_by_user_id)
    candidates = query.order_by(BrowserAutomationJob.id.asc()).limit(20).all()
    selected: BrowserAutomationJob | None = None
    for job in candidates:
        visible = _job_visible(job)
        if visible and visible_capacity > 0:
            selected = job
            break
        if not visible and headless_capacity > 0:
            selected = job
            break
    if not selected:
        return {"job": None}

    selected.status = "running"
    selected.assigned_agent_id = agent_id
    selected.assigned_at = _now()
    selected.last_heartbeat_at = _now()
    selected.status_message = "Assigned to browser automation agent."
    _record_event(db, job=selected, agent_id=agent_id, state="assigned", message=selected.status_message)
    db.commit()
    db.refresh(selected)
    return {"job": _job_out(selected)}


@router.post("/jobs/{job_id}/status")
def update_browser_automation_job_status(job_id: int, payload: JobStatusRequest, request: Request, db: Session = Depends(get_db)):
    job, agent_id = _load_job_for_agent(db, request, job_id)
    job.status = "running" if job.status in {"queued", "running"} else job.status
    job.last_heartbeat_at = _now()
    job.status_message = payload.message or payload.state
    _record_event(
        db,
        job=job,
        agent_id=agent_id,
        state=payload.state or "running",
        message=payload.message,
        details=payload.details or {"module": payload.module, "action": payload.action},
    )
    db.commit()
    return {"success": True}


@router.post("/jobs/{job_id}/complete")
def complete_browser_automation_job(job_id: int, payload: JobCompleteRequest, request: Request, db: Session = Depends(get_db)):
    job, agent_id = _load_job_for_agent(db, request, job_id)
    job.status = "completed"
    job.result_json = _json_dumps(payload.result or {})
    job.status_message = payload.state or "completed"
    job.completed_at = _now()
    job.last_heartbeat_at = _now()
    _record_event(db, job=job, agent_id=agent_id, state="completed", message="Browser automation job completed.")
    db.commit()
    return {"success": True}


@router.post("/jobs/{job_id}/fail")
def fail_browser_automation_job(job_id: int, payload: JobFailRequest, request: Request, db: Session = Depends(get_db)):
    job, agent_id = _load_job_for_agent(db, request, job_id)
    error_payload = {"code": payload.code, "message": payload.message, "details": payload.details or {}}
    job.status = "failed"
    job.error_json = _json_dumps(error_payload)
    job.status_message = payload.message
    job.completed_at = _now()
    job.last_heartbeat_at = _now()
    _record_event(db, job=job, agent_id=agent_id, state="failed", message=payload.message, details=error_payload)
    db.commit()
    return {"success": True}


@router.post("/jobs")
def create_browser_automation_job(
    payload: JobCreateRequest,
    current_user: LocalAuthUser = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    module = payload.module.strip().lower().replace("-", "_")
    action = payload.action.strip()
    if module not in SUPPORTED_MODULES:
        raise HTTPException(status_code=400, detail=f"Unsupported browser automation module: {module}")
    if action not in SUPPORTED_ACTIONS:
        raise HTTPException(status_code=400, detail=f"Unsupported browser automation action: {action}")

    job = BrowserAutomationJob(
        module=module,
        action=action,
        status="queued",
        requires_user=payload.requires_user,
        headless=payload.headless,
        payload_json=_json_dumps(payload.payload),
        workspace_id=current_user.workspace_id or payload.workspace_id,
        entity_id=payload.entity_id,
        created_by_user_id=current_user.id,
        status_message="Queued for local browser automation agent.",
    )
    db.add(job)
    db.commit()
    db.refresh(job)
    _record_event(db, job=job, agent_id=None, state="queued", message=job.status_message)
    db.commit()
    return {"job": _job_out(job)}


@router.get("/jobs")
def list_browser_automation_jobs(
    limit: int = 20,
    current_user: LocalAuthUser = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    query = db.query(BrowserAutomationJob)
    if current_user.workspace_id:
        query = query.filter(BrowserAutomationJob.workspace_id == current_user.workspace_id)
    jobs = query.order_by(BrowserAutomationJob.id.desc()).limit(max(1, min(int(limit or 20), 100))).all()
    return {"items": [_job_out(job) for job in jobs]}


@router.get("/jobs/{job_id}")
def get_browser_automation_job(
    job_id: int,
    current_user: LocalAuthUser = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    query = db.query(BrowserAutomationJob).filter(BrowserAutomationJob.id == job_id)
    if current_user.workspace_id:
        query = query.filter(BrowserAutomationJob.workspace_id == current_user.workspace_id)
    job = query.first()
    if not job:
        raise HTTPException(status_code=404, detail="Browser automation job not found")
    events = (
        db.query(BrowserAutomationJobEvent)
        .filter(BrowserAutomationJobEvent.job_id == job.id)
        .order_by(BrowserAutomationJobEvent.id.asc())
        .all()
    )
    data = _job_out(job)
    data["result"] = _json_loads(job.result_json, {})
    data["error"] = _json_loads(job.error_json, {})
    data["status_message"] = job.status_message
    data["events"] = [
        {
            "state": event.state,
            "message": event.message,
            "agent_id": event.agent_id,
            "details": _json_loads(event.details_json, {}),
            "created_at": event.created_at,
        }
        for event in events
    ]
    return {"job": data}


@router.get("/agents")
def list_browser_automation_agents(
    current_user: LocalAuthUser = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    query = db.query(BrowserAutomationAgent)
    if current_user.workspace_id:
        query = query.filter(BrowserAutomationAgent.workspace_id == current_user.workspace_id)
    agents = query.order_by(BrowserAutomationAgent.last_seen_at.desc().nullslast()).all()
    return {"items": [_agent_out(agent) for agent in agents]}

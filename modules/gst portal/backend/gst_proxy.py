from __future__ import annotations

import asyncio
from dataclasses import dataclass
from datetime import datetime
import gzip
import json
import re
import threading
import time
from pathlib import Path
from typing import Dict, Literal
from uuid import uuid4
import zlib

import httpx
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, Request, Response, status
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.database import get_db
from app.core.license_access import resolve_user_workspace
from app.core.security import LocalAuthUser, get_current_user
from app.models.company import Company
from app.models.tenancy import EntityGstin

router = APIRouter(prefix="/api/compliance/gst", tags=["Compliance - GST"])

HOP_BY_HOP_HEADERS = {
    "connection",
    "keep-alive",
    "proxy-authenticate",
    "proxy-authorization",
    "te",
    "trailer",
    "transfer-encoding",
    "upgrade",
    "host",
    "content-length",
}

FORWARDED_RESPONSE_HEADERS = {
    "content-type",
    "content-disposition",
    "cache-control",
    "etag",
    "last-modified",
}

SCOPE_CACHE_TTL_SECONDS = 15.0
SCOPE_CACHE_MAX_ITEMS = 1024
RESPONSE_CACHE_TTL_SECONDS = 5.0
RESPONSE_CACHE_MAX_ITEMS = 2048
GST_PORTAL_URL = "https://www.gst.gov.in/"
GST_PORTAL_LOGIN_URL = "https://services.gst.gov.in/services/login"
GST_RETURNS_DASHBOARD_URL = "https://return.gst.gov.in/returns/auth/dashboard"
AUTOMATION_HISTORY_MAX_ITEMS = 50
DOWNLOAD_FORMATS: dict[str, tuple[str, ...]] = {
    "GSTR1": ("Excel", "JSON", "PDF"),
    "GSTR2B": ("Excel", "PDF"),
    "GSTR3B": ("PDF",),
}
QUARTER_MONTHS: tuple[tuple[str, tuple[str, ...], tuple[str, ...]], ...] = (
    ("Q1", ("Quarter 1", "Q1", "Apr - Jun"), ("April", "May", "June")),
    ("Q2", ("Quarter 2", "Q2", "Jul - Sep"), ("July", "August", "September")),
    ("Q3", ("Quarter 3", "Q3", "Oct - Dec"), ("October", "November", "December")),
    ("Q4", ("Quarter 4", "Q4", "Jan - Mar"), ("January", "February", "March")),
)


@dataclass(frozen=True)
class ScopeSnapshot:
    workspace_id: int
    workspace_name: str
    company_id: int
    company_name: str
    entity_gstin_id: int | None = None
    entity_gstin: str | None = None


_scope_cache_lock = threading.Lock()
_scope_cache: dict[str, tuple[float, ScopeSnapshot]] = {}

_response_cache_lock = threading.Lock()
_response_cache: dict[str, tuple[float, Response]] = {}

_automation_lock = threading.Lock()
_automation_runs: dict[str, dict] = {}
_automation_history: list[str] = []
_automation_store_loaded = False


class GstAutomationFetchRequest(BaseModel):
    username: str = Field(min_length=1)
    password: str = Field(min_length=1)
    gstin: str = Field(min_length=15, max_length=15)
    company_name: str = Field(min_length=1)
    financial_year: str = Field(min_length=1)
    return_type: Literal["ALL", "GSTR1", "GSTR2B", "GSTR3B"] = "ALL"


def _parse_positive_int(raw: str | None) -> int | None:
    if raw is None:
        return None
    try:
        value = int(raw)
    except (TypeError, ValueError):
        return None
    return value if value > 0 else None


def _cache_get_scope(key: str) -> ScopeSnapshot | None:
    now = time.monotonic()
    with _scope_cache_lock:
        cached = _scope_cache.get(key)
        if not cached:
            return None
        expires_at, snapshot = cached
        if expires_at <= now:
            _scope_cache.pop(key, None)
            return None
        return snapshot


def _cache_set_scope(key: str, snapshot: ScopeSnapshot) -> None:
    now = time.monotonic()
    with _scope_cache_lock:
        if len(_scope_cache) >= SCOPE_CACHE_MAX_ITEMS:
            expired = [cache_key for cache_key, (expires_at, _) in _scope_cache.items() if expires_at <= now]
            for cache_key in expired:
                _scope_cache.pop(cache_key, None)
            if len(_scope_cache) >= SCOPE_CACHE_MAX_ITEMS:
                _scope_cache.clear()
        _scope_cache[key] = (now + SCOPE_CACHE_TTL_SECONDS, snapshot)


def _should_cache_response(method: str, target_path: str) -> bool:
    if method.upper() != "GET":
        return False
    cleaned = target_path.strip("/").lower()
    return cleaned.startswith("reports/dashboard/") or cleaned.startswith("reports/dashboard-overall/")


def _cache_get_response(key: str) -> Response | None:
    now = time.monotonic()
    with _response_cache_lock:
        cached = _response_cache.get(key)
        if not cached:
            return None
        expires_at, response = cached
        if expires_at <= now:
            _response_cache.pop(key, None)
            return None
        return Response(
            content=response.body,
            status_code=response.status_code,
            headers=dict(response.headers),
            media_type=response.media_type,
        )


def _cache_set_response(key: str, response: Response) -> None:
    if response.status_code >= 500:
        return
    now = time.monotonic()
    with _response_cache_lock:
        if len(_response_cache) >= RESPONSE_CACHE_MAX_ITEMS:
            expired = [cache_key for cache_key, (expires_at, _) in _response_cache.items() if expires_at <= now]
            for cache_key in expired:
                _response_cache.pop(cache_key, None)
            if len(_response_cache) >= RESPONSE_CACHE_MAX_ITEMS:
                _response_cache.clear()
        _response_cache[key] = (
            now + RESPONSE_CACHE_TTL_SECONDS,
            Response(
                content=response.body,
                status_code=response.status_code,
                headers=dict(response.headers),
                media_type=response.media_type,
            ),
        )


def _resolve_scope(db: Session, request: Request, user: LocalAuthUser) -> ScopeSnapshot:
    company_id = (
        _parse_positive_int(request.query_params.get("company_id"))
        or _parse_positive_int(request.headers.get("x-company-id"))
        or _parse_positive_int(request.headers.get("x-selected-company-id"))
    )
    entity_gstin_id = (
        _parse_positive_int(request.query_params.get("entity_gstin_id"))
        or _parse_positive_int(request.headers.get("x-entity-gstin-id"))
        or _parse_positive_int(request.headers.get("x-selected-entity-gstin-id"))
    )
    if not company_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Select an entity first. Missing company_id.",
        )

    license_id = request.headers.get("x-license-id", "").strip()
    cache_key = f"{user.id}:{license_id}:{company_id}:{entity_gstin_id or 0}"
    cached = _cache_get_scope(cache_key)
    if cached:
        return cached

    workspace = resolve_user_workspace(db=db, user_id=user.id, request=request)

    company = (
        db.query(Company)
        .filter(Company.id == company_id)
        .filter(Company.workspace_id == workspace.id)
        .first()
    )

    company_name = (
        company.display_name
        if company
        else (request.headers.get("x-company-name") or f"Entity {company_id}")
    )

    selected_gstin_id: int | None = None
    selected_gstin: str | None = None
    if entity_gstin_id:
        if not company:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Selected entity scope not found for GSTIN selection.",
            )
        gstin_row = (
            db.query(EntityGstin)
            .filter(
                EntityGstin.id == entity_gstin_id,
                EntityGstin.entity_id == company_id,
            )
            .first()
        )
        if not gstin_row:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Selected GSTIN does not belong to selected entity.",
            )
        selected_gstin_id = int(gstin_row.id)
        selected_gstin = (gstin_row.gstin or "").strip() or None

    snapshot = ScopeSnapshot(
        workspace_id=workspace.id,
        workspace_name=workspace.license_name,
        company_id=company.id if company else company_id,
        company_name=company_name,
        entity_gstin_id=selected_gstin_id,
        entity_gstin=selected_gstin,
    )
    _cache_set_scope(cache_key, snapshot)
    return snapshot


def _normalize_company_role(role: str | None) -> str:
    txt = (role or "").strip().lower()
    if txt in {"super_admin", "admin"}:
        return "admin"
    if txt in {"accountant", "finance", "manager"}:
        return "editor"
    return "viewer"


def _build_forward_headers(
    request: Request,
    user: LocalAuthUser,
    scope: ScopeSnapshot,
) -> Dict[str, str]:
    blocked = HOP_BY_HOP_HEADERS.union(
        {
            "accept-encoding",
            "authorization",
            "x-platform-gateway-token",
            "x-workspace-id",
            "x-workspace-name",
            "x-company-id",
            "x-company-name",
            "x-company-role",
            "x-entity-gstin-id",
            "x-selected-entity-gstin-id",
            "x-selected-gstin",
            "x-user-id",
            "x-user-name",
            "x-user-email",
            "x-user-role",
        }
    )
    forwarded: Dict[str, str] = {}
    for key, value in request.headers.items():
        lk = key.lower()
        if lk in blocked:
            continue
        forwarded[key] = value

    settings = get_settings()
    forwarded["x-platform-gateway-token"] = settings.COMPLIANCE_GST_GATEWAY_TOKEN
    forwarded["accept-encoding"] = "identity"
    forwarded["x-workspace-id"] = str(scope.workspace_id)
    forwarded["x-workspace-name"] = scope.workspace_name
    forwarded["x-company-id"] = str(scope.company_id)
    forwarded["x-company-name"] = scope.company_name
    forwarded["x-company-role"] = _normalize_company_role(user.role)
    if scope.entity_gstin_id:
        forwarded["x-entity-gstin-id"] = str(scope.entity_gstin_id)
    if scope.entity_gstin:
        forwarded["x-selected-gstin"] = scope.entity_gstin
    forwarded["x-user-id"] = f"platform-user-{user.username}"
    forwarded["x-user-name"] = user.full_name or user.username
    forwarded["x-user-email"] = user.email
    forwarded["x-user-role"] = _normalize_company_role(user.role)
    return forwarded


def _build_workspace_forward_headers(
    request: Request,
    user: LocalAuthUser,
    workspace_id: int,
    workspace_name: str,
) -> Dict[str, str]:
    blocked = HOP_BY_HOP_HEADERS.union(
        {
            "accept-encoding",
            "authorization",
            "x-platform-gateway-token",
            "x-workspace-id",
            "x-workspace-name",
            "x-company-id",
            "x-company-name",
            "x-company-role",
            "x-entity-gstin-id",
            "x-selected-entity-gstin-id",
            "x-selected-gstin",
            "x-user-id",
            "x-user-name",
            "x-user-email",
            "x-user-role",
        }
    )
    forwarded: Dict[str, str] = {}
    for key, value in request.headers.items():
        lk = key.lower()
        if lk in blocked:
            continue
        forwarded[key] = value

    settings = get_settings()
    forwarded["x-platform-gateway-token"] = settings.COMPLIANCE_GST_GATEWAY_TOKEN
    forwarded["accept-encoding"] = "identity"
    forwarded["x-workspace-id"] = str(workspace_id)
    forwarded["x-workspace-name"] = workspace_name
    forwarded["x-company-role"] = _normalize_company_role(user.role)
    forwarded["x-user-id"] = f"platform-user-{user.username}"
    forwarded["x-user-name"] = user.full_name or user.username
    forwarded["x-user-email"] = user.email
    forwarded["x-user-role"] = _normalize_company_role(user.role)
    return forwarded


def _filter_query_params(request: Request) -> list[tuple[str, str]]:
    return [(key, value) for key, value in request.query_params.multi_items() if key.lower() != "company_id"]


def _decode_upstream_content(content: bytes, encoding: str | None) -> bytes:
    enc = (encoding or "").strip().lower()
    if not enc:
        return content
    if enc in {"gzip", "x-gzip"}:
        try:
            return gzip.decompress(content)
        except Exception:
            return content
    if enc == "deflate":
        try:
            return zlib.decompress(content)
        except Exception:
            try:
                return zlib.decompress(content, -zlib.MAX_WBITS)
            except Exception:
                return content
    return content


def _repo_root() -> Path:
    return Path(__file__).resolve().parents[3]


def _safe_path_segment(value: str) -> str:
    cleaned = re.sub(r'[<>:"/\\|?*\x00-\x1f]+', "-", value.strip())
    cleaned = re.sub(r"\s+", " ", cleaned).strip(" .")
    return cleaned or "Unknown"


def _format_financial_year(value: str) -> str:
    raw = value.strip()
    match = re.search(r"(\d{4})\D+(\d{2,4})", raw)
    if not match:
        return raw
    start = match.group(1)
    end = match.group(2)
    if len(end) == 2:
        end = f"{start[:2]}{end}"
    return f"FY{start}-{end}"


def _normalize_financial_year_token(value: str) -> str:
    text = (value or "").strip().lower()
    if not text:
        return ""
    text = re.sub(r"\bfy\b", "", text)
    text = re.sub(r"\s+", "", text)
    match = re.search(r"(\d{4})-(\d{2,4})", text)
    if not match:
        return text
    start = match.group(1)
    end = match.group(2)
    if len(end) == 4:
        end = end[-2:]
    return f"{start}-{end}"


def _financial_year_label_candidates(value: str) -> list[str]:
    raw = (value or "").strip()
    if not raw:
        return []
    labels: list[str] = []

    def push(item: str) -> None:
        candidate = item.strip()
        if candidate and candidate not in labels:
            labels.append(candidate)

    push(raw)
    formatted = _format_financial_year(raw)
    push(formatted)
    push(formatted.replace("FY", "FY "))

    match = re.search(r"(\d{4})\D+(\d{2,4})", raw) or re.search(r"(\d{4})\D+(\d{2,4})", formatted)
    if not match:
        return labels
    start = match.group(1)
    end_raw = match.group(2)
    if len(end_raw) == 2:
        end_short = end_raw
        end_full = f"{start[:2]}{end_raw}"
    else:
        end_full = end_raw
        end_short = end_raw[-2:]

    variants = [
        f"{start}-{end_short}",
        f"{start}-{end_full}",
        f"{start} - {end_short}",
        f"{start} - {end_full}",
        f"FY {start}-{end_short}",
        f"FY {start}-{end_full}",
        f"FY{start}-{end_short}",
        f"FY{start}-{end_full}",
    ]
    for variant in variants:
        push(variant)
    return labels


def _automation_store_path() -> Path:
    return _repo_root() / "GSTDownloads" / "_automation_runs.json"


def _load_automation_store() -> None:
    global _automation_store_loaded
    with _automation_lock:
        if _automation_store_loaded:
            return
        _automation_store_loaded = True
        path = _automation_store_path()
        if not path.exists():
            return
        try:
            payload = json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            return
        runs = payload.get("runs") if isinstance(payload, dict) else None
        history = payload.get("history") if isinstance(payload, dict) else None
        if isinstance(runs, dict):
            for run_id, raw_run in runs.items():
                if not isinstance(raw_run, dict):
                    continue
                run = dict(raw_run)
                if run.get("status") not in {"completed", "failed"}:
                    run["status"] = "failed"
                    run["progress"] = 100
                    run["error"] = "Automation run interrupted. Please start again."
                    run.setdefault("messages", []).append("Automation run interrupted. Please start again.")
                    run["updated_at"] = datetime.utcnow().isoformat()
                _automation_runs[str(run_id)] = run
        if isinstance(history, list):
            _automation_history[:] = [str(item) for item in history if str(item) in _automation_runs][
                :AUTOMATION_HISTORY_MAX_ITEMS
            ]


def _persist_automation_store_locked() -> None:
    path = _automation_store_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "history": _automation_history[:AUTOMATION_HISTORY_MAX_ITEMS],
        "runs": {run_id: _automation_runs[run_id] for run_id in _automation_history if run_id in _automation_runs},
    }
    path.write_text(json.dumps(payload, indent=2), encoding="utf-8")


def _run_snapshot(run_id: str) -> dict:
    _load_automation_store()
    with _automation_lock:
        run = dict(_automation_runs[run_id])
        run["messages"] = list(run.get("messages", []))
        run["downloaded_files"] = list(run.get("downloaded_files", []))
        run["download_records"] = [dict(item) for item in run.get("download_records", [])]
        run["tracker"] = dict(run.get("tracker", {}))
        return run


def _create_automation_run(payload: GstAutomationFetchRequest, user: LocalAuthUser) -> dict:
    _load_automation_store()
    now = datetime.utcnow().isoformat()
    run_id = uuid4().hex
    run = {
        "id": run_id,
        "status": "queued",
        "progress": 0,
        "messages": ["Opening GST Portal..."],
        "downloaded_files": [],
        "download_records": [],
        "tracker": {
            "current_quarter": "",
            "current_month": "",
            "current_return_type": "",
            "downloaded_files_count": 0,
            "failed_downloads_count": 0,
        },
        "error": "",
        "company_name": payload.company_name,
        "financial_year": payload.financial_year,
        "return_type": payload.return_type,
        "created_by": user.username,
        "created_at": now,
        "updated_at": now,
    }
    with _automation_lock:
        _automation_runs[run_id] = run
        _automation_history.insert(0, run_id)
        del _automation_history[AUTOMATION_HISTORY_MAX_ITEMS:]
        _persist_automation_store_locked()
    return _run_snapshot(run_id)


def _update_automation_run(
    run_id: str,
    *,
    status: str | None = None,
    progress: int | None = None,
    message: str | None = None,
    error: str | None = None,
    downloaded_file: str | None = None,
) -> None:
    with _automation_lock:
        run = _automation_runs.get(run_id)
        if not run:
            return
        if status is not None:
            run["status"] = status
            if status != "failed":
                run["error"] = ""
        if progress is not None:
            run["progress"] = max(0, min(100, int(progress)))
        if message:
            run.setdefault("messages", []).append(message)
        if error is not None:
            run["error"] = error
        if downloaded_file:
            run.setdefault("downloaded_files", []).append(downloaded_file)
        run["updated_at"] = datetime.utcnow().isoformat()
        _persist_automation_store_locked()


def _set_automation_tracker(
    run_id: str,
    *,
    current_quarter: str | None = None,
    current_month: str | None = None,
    current_return_type: str | None = None,
) -> None:
    with _automation_lock:
        run = _automation_runs.get(run_id)
        if not run:
            return
        tracker = run.setdefault("tracker", {})
        if current_quarter is not None:
            tracker["current_quarter"] = current_quarter
        if current_month is not None:
            tracker["current_month"] = current_month
        if current_return_type is not None:
            tracker["current_return_type"] = current_return_type
        run["updated_at"] = datetime.utcnow().isoformat()
        _persist_automation_store_locked()


def _append_download_record(
    run_id: str,
    *,
    quarter: str,
    month: str,
    return_type: str,
    file_format: str,
    status: str,
    file_path: str = "",
    file_name: str = "",
    message: str = "",
) -> None:
    now = datetime.utcnow().isoformat()
    with _automation_lock:
        run = _automation_runs.get(run_id)
        if not run:
            return
        record = {
            "quarter": quarter,
            "month": month,
            "return_type": return_type,
            "format": file_format,
            "status": status,
            "file_path": file_path,
            "file_name": file_name or (Path(file_path).name if file_path else ""),
            "download_date": now,
            "message": message,
        }
        run.setdefault("download_records", []).append(record)
        tracker = run.setdefault("tracker", {})
        if status == "downloaded":
            tracker["downloaded_files_count"] = int(tracker.get("downloaded_files_count", 0) or 0) + 1
            if file_path:
                run.setdefault("downloaded_files", []).append(file_path)
        elif status in {"failed", "missing", "error"}:
            tracker["failed_downloads_count"] = int(tracker.get("failed_downloads_count", 0) or 0) + 1
        run["updated_at"] = now
        _persist_automation_store_locked()


def _download_dir(payload: GstAutomationFetchRequest, quarter: str, month: str, return_type: str) -> Path:
    return (
        _repo_root()
        / "GSTDownloads"
        / _safe_path_segment(payload.company_name)
        / _safe_path_segment(_format_financial_year(payload.financial_year))
        / _safe_path_segment(quarter)
        / _safe_path_segment(month)
        / _safe_path_segment(return_type)
    )


def _resolve_download_file(file_path: str) -> Path:
    downloads_root = (_repo_root() / "GSTDownloads").resolve()
    target = Path(file_path).resolve()
    try:
        target.relative_to(downloads_root)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid download file path.") from exc
    if not target.exists() or not target.is_file():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Downloaded file not found.")
    return target


def _return_types_to_fetch(return_type: str) -> list[str]:
    if return_type == "ALL":
        return ["GSTR1", "GSTR2B", "GSTR3B"]
    return [return_type]


def _return_type_labels(return_type: str) -> list[str]:
    labels = {
        "GSTR1": ["GSTR1", "GSTR-1", "FORM GSTR-1", "Details of outward supplies"],
        "GSTR2B": ["GSTR2B", "GSTR-2B", "FORM GSTR-2B", "Auto-drafted ITC Statement"],
        "GSTR3B": ["GSTR3B", "GSTR-3B", "FORM GSTR-3B", "Monthly Return"],
    }
    return labels.get(return_type, [return_type])


async def _click_first(page, selectors: list[str], timeout: int = 3000) -> bool:
    for selector in selectors:
        try:
            locator = page.locator(selector).first
            await locator.wait_for(state="visible", timeout=timeout)
            await locator.click(timeout=timeout)
            return True
        except Exception:
            continue
    return False


async def _hover_first(page, selectors: list[str], timeout: int = 3000) -> bool:
    for selector in selectors:
        try:
            locator = page.locator(selector).first
            await locator.wait_for(state="visible", timeout=timeout)
            await locator.hover(timeout=timeout)
            return True
        except Exception:
            continue
    return False


async def _click_link_by_text_or_href_dom(page, text_patterns: list[str], href_patterns: list[str]) -> bool:
    try:
        return bool(
            await page.evaluate(
                """([textPatterns, hrefPatterns]) => {
                    const normalize = (value) => (value || '').toString().replace(/\\s+/g, ' ').trim().toLowerCase();
                    const textNeedles = textPatterns.map(normalize);
                    const hrefNeedles = hrefPatterns.map(normalize);
                    const nodes = Array.from(document.querySelectorAll('a, button, input[type=button], input[type=submit]'));
                    const target = nodes.find((node) => {
                        const text = normalize(node.innerText || node.textContent || node.value);
                        const href = normalize(node.href || node.getAttribute('href') || '');
                        return textNeedles.some((needle) => needle && text.includes(needle)) ||
                            hrefNeedles.some((needle) => needle && href.includes(needle));
                    });
                    if (!target) return false;
                    target.scrollIntoView({ block: 'center', inline: 'center' });
                    target.click();
                    return true;
                }""",
                [text_patterns, href_patterns],
            )
        )
    except Exception:
        return False


async def _click_login_button_dom(page) -> bool:
    try:
        return bool(
            await page.evaluate(
                """() => {
                    const normalize = (value) => (value || '').toString().replace(/\\s+/g, ' ').trim().toLowerCase();
                    const isVisible = (item) => !!(item.offsetWidth || item.offsetHeight || item.getClientRects().length);
                    const controls = Array.from(document.querySelectorAll('button, input[type=submit], input[type=button], a'));
                    const target = controls.find((item) => {
                        if (!isVisible(item) || item.disabled) return false;
                        const text = normalize(item.innerText || item.textContent || item.value || item.getAttribute('title'));
                        return text === 'login' || text === 'sign in' || text.includes('login');
                    });
                    if (target) {
                        target.scrollIntoView({ block: 'center', inline: 'center' });
                        target.focus();
                        target.click();
                        return true;
                    }
                    const forms = Array.from(document.querySelectorAll('form')).filter(isVisible);
                    const form = forms[0] || document.querySelector('form');
                    if (form) {
                        if (typeof form.requestSubmit === 'function') {
                            form.requestSubmit();
                        } else {
                            form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
                            form.submit();
                        }
                        return true;
                    }
                    return false;
                }""",
            )
        )
    except Exception:
        return False


async def _fill_first(page, selectors: list[str], value: str, timeout: int = 3000) -> bool:
    for selector in selectors:
        try:
            locator = page.locator(selector).first
            await locator.wait_for(state="visible", timeout=timeout)
            await locator.fill(value, timeout=timeout)
            return True
        except Exception:
            continue
    return False


async def _fill_login_input_from_dom(page, field: Literal["username", "password"], value: str) -> bool:
    try:
        result = await page.evaluate(
            """([field, value]) => {
                const normalize = (item) => (item || '').toString().toLowerCase();
                const isVisible = (item) => !!(item.offsetWidth || item.offsetHeight || item.getClientRects().length);
                const inputs = Array.from(document.querySelectorAll('input'));
                const candidates = inputs.filter((item) => {
                    if (item.disabled || item.readOnly) return false;
                    const type = normalize(item.getAttribute('type') || item.type);
                    const name = normalize(item.getAttribute('name'));
                    const id = normalize(item.getAttribute('id'));
                    const placeholder = normalize(item.getAttribute('placeholder'));
                    const model = normalize(item.getAttribute('ng-model') || item.getAttribute('data-ng-model'));
                    const haystack = `${type} ${name} ${id} ${placeholder} ${model}`;
                    if (field === 'password') {
                        return type === 'password' || haystack.includes('user_pass') || haystack.includes('password');
                    }
                    return type !== 'password' && (
                        haystack.includes('user_name') ||
                        haystack.includes('username') ||
                        haystack.includes('user id') ||
                        haystack.includes('login')
                    );
                });
                const target = candidates.find(isVisible) || candidates[0];
                if (!target) return false;
                target.focus();
                const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
                setter.call(target, value);
                target.dispatchEvent(new Event('input', { bubbles: true }));
                target.dispatchEvent(new Event('change', { bubbles: true }));
                target.dispatchEvent(new Event('blur', { bubbles: true }));
                return true;
            }""",
            [field, value],
        )
        return bool(result)
    except Exception:
        return False


async def _login_input_has_value(page, field: Literal["username", "password"]) -> bool:
    try:
        return bool(
            await page.evaluate(
                """(field) => {
                    const normalize = (item) => (item || '').toString().toLowerCase();
                    const isVisible = (item) => !!(item.offsetWidth || item.offsetHeight || item.getClientRects().length);
                    const inputs = Array.from(document.querySelectorAll('input'));
                    const candidates = inputs.filter((item) => {
                        const type = normalize(item.getAttribute('type') || item.type);
                        const name = normalize(item.getAttribute('name'));
                        const id = normalize(item.getAttribute('id'));
                        const placeholder = normalize(item.getAttribute('placeholder'));
                        const model = normalize(item.getAttribute('ng-model') || item.getAttribute('data-ng-model'));
                        const haystack = `${type} ${name} ${id} ${placeholder} ${model}`;
                        if (field === 'password') {
                            return type === 'password' || haystack.includes('user_pass') || haystack.includes('password');
                        }
                        return type !== 'password' && (
                            haystack.includes('user_name') ||
                            haystack.includes('username') ||
                            haystack.includes('user id') ||
                            haystack.includes('login')
                        );
                    });
                    const target = candidates.find(isVisible) || candidates[0];
                    return !!(target && target.value && target.value.trim());
                }""",
                field,
            )
        )
    except Exception:
        return False


async def _captcha_input_has_value_dom(page) -> bool:
    try:
        return bool(
            await page.evaluate(
                """() => {
                    const normalize = (item) => (item || '').toString().toLowerCase();
                    const isVisible = (item) => !!(item.offsetWidth || item.offsetHeight || item.getClientRects().length);
                    const inputs = Array.from(document.querySelectorAll('input')).filter((item) => {
                        if (!isVisible(item) || item.disabled || item.readOnly) return false;
                        const type = normalize(item.getAttribute('type') || item.type);
                        if (['hidden', 'password', 'submit', 'button', 'checkbox', 'radio'].includes(type)) return false;
                        const name = normalize(item.getAttribute('name'));
                        const id = normalize(item.getAttribute('id'));
                        const placeholder = normalize(item.getAttribute('placeholder'));
                        const label = normalize(item.getAttribute('aria-label'));
                        const model = normalize(item.getAttribute('ng-model') || item.getAttribute('data-ng-model') || item.getAttribute('formcontrolname'));
                        const haystack = `${type} ${name} ${id} ${placeholder} ${label} ${model}`;
                        if (haystack.includes('user') || haystack.includes('login') || haystack.includes('email') || haystack.includes('mobile')) return false;
                        return haystack.includes('captcha') || item.maxLength === 6 || item.maxLength === 7 || item.value.trim().length > 0;
                    });
                    const captcha = inputs.find((item) => {
                        const attrs = `${normalize(item.name)} ${normalize(item.id)} ${normalize(item.placeholder)} ${normalize(item.getAttribute('aria-label'))}`;
                        return attrs.includes('captcha') && item.value.trim().length > 0;
                    }) || inputs.find((item) => item.value.trim().length > 0);
                    return !!captcha;
                }""",
            )
        )
    except Exception:
        return False


async def _wait_for_any_visible(page, selectors: list[str], timeout: int = 3000) -> bool:
    for selector in selectors:
        try:
            await page.locator(selector).first.wait_for(state="visible", timeout=timeout)
            return True
        except Exception:
            continue
    return False


async def _wait_for_login_dom(page, timeout: int = 60000) -> bool:
    try:
        await page.wait_for_function(
            """() => {
                const inputs = Array.from(document.querySelectorAll('input'));
                return inputs.some((item) => {
                    const type = (item.getAttribute('type') || item.type || '').toLowerCase();
                    const name = (item.getAttribute('name') || '').toLowerCase();
                    const id = (item.getAttribute('id') || '').toLowerCase();
                    const placeholder = (item.getAttribute('placeholder') || '').toLowerCase();
                    const text = `${type} ${name} ${id} ${placeholder}`;
                    return type !== 'password' && (
                        text.includes('user_name') ||
                        text.includes('username') ||
                        text.includes('enter username')
                    );
                });
            }""",
            timeout=timeout,
        )
        return True
    except Exception:
        return False


async def _capture_page_debug(run_id: str, page, label: str) -> str:
    debug_dir = _repo_root() / "GSTDownloads" / "_debug"
    debug_dir.mkdir(parents=True, exist_ok=True)
    safe_label = _safe_path_segment(label)
    screenshot_path = debug_dir / f"{run_id}_{safe_label}.png"
    details_path = debug_dir / f"{run_id}_{safe_label}.json"
    try:
        await page.screenshot(path=str(screenshot_path), full_page=True)
    except Exception:
        pass
    details: dict[str, object] = {"label": label}
    try:
        details["url"] = page.url
        details["title"] = await page.title()
        details["body_text"] = (await page.locator("body").inner_text(timeout=5000))[:2000]
        details["inputs"] = await page.locator("input").evaluate_all(
            """els => els.map((item) => ({
                type: item.getAttribute('type') || item.type || '',
                name: item.getAttribute('name') || '',
                id: item.getAttribute('id') || '',
                placeholder: item.getAttribute('placeholder') || '',
                visible: !!(item.offsetWidth || item.offsetHeight || item.getClientRects().length)
            }))"""
        )
    except Exception as exc:
        details["debug_error"] = str(exc)
    details_path.write_text(json.dumps(details, indent=2), encoding="utf-8")
    return str(screenshot_path)


async def _has_visible_text(page, patterns: list[str], timeout: int = 1500) -> bool:
    for pattern in patterns:
        try:
            locator = page.locator(f"text=/{pattern}/i").first
            await locator.wait_for(state="visible", timeout=timeout)
            return True
        except Exception:
            continue
    return False


async def _select_option_by_label(page, selectors: list[str], labels: list[str], timeout: int = 3000) -> bool:
    for selector in selectors:
        locator = page.locator(selector).first
        try:
            await locator.wait_for(state="visible", timeout=timeout)
        except Exception:
            continue
        for label in labels:
            try:
                await locator.select_option(label=label, timeout=timeout)
                return True
            except Exception:
                try:
                    await locator.select_option(value=label, timeout=timeout)
                    return True
                except Exception:
                    continue
    return False


async def _select_option_with_preferences(
    page,
    selectors: list[str],
    preferred_labels: list[str],
    timeout: int = 3000,
) -> str | None:
    placeholder_tokens = {
        "select",
        "select one",
        "select month",
        "select period",
        "select quarter",
        "--select--",
        "-",
        "--",
    }
    for selector in selectors:
        locator = page.locator(selector).first
        try:
            await locator.wait_for(state="visible", timeout=timeout)
        except Exception:
            continue
        try:
            options = await locator.evaluate(
                """(el) => Array.from(el.options || []).map((option) => ({
                    value: (option.value || '').trim(),
                    label: ((option.textContent || option.label || '').replace(/\\s+/g, ' ').trim())
                }))"""
            )
        except Exception:
            continue
        if not isinstance(options, list) or not options:
            continue

        usable: list[dict[str, str]] = []
        for option in options:
            if not isinstance(option, dict):
                continue
            raw_label = str(option.get("label") or "").strip()
            raw_value = str(option.get("value") or "").strip()
            if not raw_label:
                continue
            normalized_label = raw_label.lower()
            if normalized_label in placeholder_tokens:
                continue
            if "select" in normalized_label and not raw_value:
                continue
            usable.append({"label": raw_label, "value": raw_value})
        if not usable:
            continue

        target = None
        for preferred in preferred_labels:
            needle = preferred.strip().lower()
            if not needle:
                continue
            for option in usable:
                label = option["label"].lower()
                value = option["value"].lower()
                if needle == label or needle == value or needle in label or needle in value:
                    target = option
                    break
            if target:
                break
        if target is None:
            target = usable[0]

        try:
            if target["value"]:
                await locator.select_option(value=target["value"], timeout=timeout)
            else:
                await locator.select_option(label=target["label"], timeout=timeout)
            return target["label"]
        except Exception:
            try:
                await locator.select_option(label=target["label"], timeout=timeout)
                return target["label"]
            except Exception:
                continue
    return None


async def _select_option_strict(
    page,
    selectors: list[str],
    expected_labels: list[str],
    timeout: int = 4000,
) -> str | None:
    expected = [item.strip().lower() for item in expected_labels if item and item.strip()]
    for selector in selectors:
        locator = page.locator(selector).first
        try:
            await locator.wait_for(state="visible", timeout=timeout)
        except Exception:
            continue
        try:
            options = await locator.evaluate(
                """(el) => Array.from(el.options || []).map((option) => ({
                    value: (option.value || '').trim(),
                    label: ((option.textContent || option.label || '').replace(/\\s+/g, ' ').trim())
                }))"""
            )
        except Exception:
            continue
        if not isinstance(options, list):
            continue
        for item in options:
            if not isinstance(item, dict):
                continue
            label = str(item.get("label") or "").strip()
            value = str(item.get("value") or "").strip()
            label_l = label.lower()
            value_l = value.lower()
            match = any(
                token == label_l
                or token == value_l
                or token in label_l
                or token in value_l
                for token in expected
            )
            if not match:
                continue
            try:
                if value:
                    await locator.select_option(value=value, timeout=timeout)
                else:
                    await locator.select_option(label=label, timeout=timeout)
                return label
            except Exception:
                try:
                    await locator.select_option(label=label, timeout=timeout)
                    return label
                except Exception:
                    continue
    return None


async def _click_search_button(page, timeout: int = 5000) -> bool:
    clicked = await _click_first(
        page,
        [
            "button:visible:has-text('Search')",
            "button:visible:has-text('SEARCH')",
            "input[type='submit'][value*='Search' i]",
            "input[type='button'][value*='Search' i]",
            "a:visible:has-text('Search')",
        ],
        timeout=timeout,
    )
    if clicked:
        return True
    return await _click_link_by_text_or_href_dom(page, ["Search"], ["search"])


async def _click_card_action_dom(page, return_labels: list[str], action_labels: list[str]) -> bool:
    try:
        return bool(
            await page.evaluate(
                """([returnsList, actionsList]) => {
                    const normalize = (value) => (value || '').toString().replace(/\\s+/g, ' ').trim().toLowerCase();
                    const isVisible = (el) => !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
                    const returnNeedles = returnsList.map(normalize).filter(Boolean);
                    const actionNeedles = actionsList.map(normalize).filter(Boolean);
                    const cards = Array.from(document.querySelectorAll('div, section, article')).filter((node) => {
                        if (!isVisible(node)) return false;
                        const text = normalize(node.innerText || node.textContent);
                        return returnNeedles.some((needle) => text.includes(needle));
                    });
                    const controlsSelector = 'button, a, input[type=button], input[type=submit]';
                    for (const card of cards) {
                        const controls = Array.from(card.querySelectorAll(controlsSelector));
                        const target = controls.find((control) => {
                            if (!isVisible(control) || control.disabled) return false;
                            const text = normalize(control.innerText || control.textContent || control.value);
                            return actionNeedles.some((needle) => text === needle || text.includes(needle));
                        });
                        if (target) {
                            target.scrollIntoView({ block: 'center', inline: 'center' });
                            target.click();
                            return true;
                        }
                    }
                    return false;
                }""",
                [return_labels, action_labels],
            )
        )
    except Exception:
        return False


async def _select_financial_year_from_dashboard(
    page,
    desired_labels: list[str],
    timeout: int = 8000,
) -> str | None:
    desired_labels_clean = [item.strip() for item in desired_labels if item and item.strip()]
    desired_tokens = {
        _normalize_financial_year_token(item)
        for item in desired_labels_clean
        if _normalize_financial_year_token(item)
    }
    selectors = [
        "select[name*='fin' i]",
        "select[id*='fin' i]",
        "select[aria-label*='financial' i]",
        "select[formcontrolname*='financial' i]",
        "select[formcontrolname*='year' i]",
        "select",
    ]
    for selector in selectors:
        group = page.locator(selector)
        try:
            count = await group.count()
        except Exception:
            continue
        for index in range(count):
            locator = group.nth(index)
            try:
                await locator.wait_for(state="visible", timeout=1200)
            except Exception:
                continue
            try:
                options = await locator.evaluate(
                    """(el) => Array.from(el.options || []).map((option) => ({
                        value: (option.value || '').trim(),
                        label: ((option.textContent || option.label || '').replace(/\\s+/g, ' ').trim())
                    }))"""
                )
            except Exception:
                continue
            if not isinstance(options, list) or not options:
                continue

            candidates: list[dict[str, str]] = []
            for option in options:
                if not isinstance(option, dict):
                    continue
                label = str(option.get("label") or "").strip()
                value = str(option.get("value") or "").strip()
                if not label:
                    continue
                if label.lower() in {"select", "select one", "--select--", "-"}:
                    continue
                token_label = _normalize_financial_year_token(label)
                token_value = _normalize_financial_year_token(value)
                if token_label or token_value:
                    candidates.append({"label": label, "value": value})

            # Generic select fallback should only run against FY-like dropdowns.
            if selector == "select" and len(candidates) < 2:
                continue
            if not candidates:
                continue

            target: dict[str, str] | None = None
            for desired in desired_labels_clean:
                needle = desired.lower()
                for option in candidates:
                    label = option["label"].lower()
                    value = option["value"].lower()
                    if needle == label or needle == value or needle in label or needle in value:
                        target = option
                        break
                if target:
                    break
            if target is None and desired_tokens:
                for option in candidates:
                    label_token = _normalize_financial_year_token(option["label"])
                    value_token = _normalize_financial_year_token(option["value"])
                    if label_token in desired_tokens or value_token in desired_tokens:
                        target = option
                        break
            if target is None:
                continue

            try:
                if target["value"]:
                    await locator.select_option(value=target["value"], timeout=timeout)
                else:
                    await locator.select_option(label=target["label"], timeout=timeout)
                return target["label"]
            except Exception:
                try:
                    await locator.select_option(label=target["label"], timeout=timeout)
                    return target["label"]
                except Exception:
                    continue
    return None


async def _login_transition_detected(page) -> bool:
    current_url = page.url.lower()
    if "/auth/" in current_url or "dashboard" in current_url:
        return True
    return await _has_visible_text(page, ["logout", "dashboard", "return dashboard"], timeout=300)


async def _wait_for_manual_captcha_and_submit(run_id: str, page) -> None:
    _update_automation_run(
        run_id,
        status="waiting_captcha",
        progress=35,
        message="Waiting For CAPTCHA...",
    )
    captcha_selectors = [
        "input[name='captcha']",
        "input[id='captcha']",
        "input[id*='cap' i]",
        "input[name*='cap' i]",
        "input[name*='captcha' i]",
        "input[id*='captcha' i]",
        "input[placeholder*='captcha' i]",
        "input[aria-label*='captcha' i]",
        "input[ng-model*='captcha' i]",
        "input[data-ng-model*='captcha' i]",
        "input[formcontrolname*='captcha' i]",
        "input[maxlength='6']",
        "input[maxlength='7']",
    ]
    captcha = None
    for _ in range(240):
        if await _login_transition_detected(page):
            _update_automation_run(run_id, status="waiting_manual_login", progress=42, message="Login detected. Continuing automation...")
            return
        for selector in captcha_selectors:
            try:
                locator = page.locator(selector).first
                await locator.wait_for(state="visible", timeout=1000)
                locator_name = (await locator.get_attribute("name", timeout=1000) or "").lower()
                locator_id = (await locator.get_attribute("id", timeout=1000) or "").lower()
                locator_type = (await locator.get_attribute("type", timeout=1000) or "").lower()
                if locator_type == "password" or "user" in locator_name or "user" in locator_id:
                    continue
                captcha = locator
                break
            except Exception:
                continue
        if captcha:
            break
        if await _captcha_input_has_value_dom(page):
            break
        await asyncio.sleep(1)

    if not captcha:
        for _ in range(240):
            if await _login_transition_detected(page):
                _update_automation_run(run_id, status="waiting_manual_login", progress=42, message="Login detected. Continuing automation...")
                return
            if await _captcha_input_has_value_dom(page):
                break
            await asyncio.sleep(1)
        else:
            _update_automation_run(
                run_id,
                status="waiting_manual_login",
                progress=42,
                message="CAPTCHA was not detected as entered. If GST does not continue, click Login manually; automation will continue after login.",
            )
            return

    if captcha:
        for _ in range(240):
            if await _login_transition_detected(page):
                _update_automation_run(run_id, status="waiting_manual_login", progress=42, message="Login detected. Continuing automation...")
                return
            try:
                value = await captcha.input_value(timeout=1000)
                if value.strip():
                    break
            except Exception:
                if await _captcha_input_has_value_dom(page):
                    break
            await asyncio.sleep(1)
        else:
            _update_automation_run(
                run_id,
                status="waiting_manual_login",
                progress=42,
                message="CAPTCHA was not detected as entered. If GST does not continue, click Login manually; automation will continue after login.",
            )
            return

    _update_automation_run(
        run_id,
        status="waiting_manual_login",
        progress=42,
        message="CAPTCHA entered. Click Login manually; automation continues automatically.",
    )
    for _ in range(45):
        if await _login_transition_detected(page):
            _update_automation_run(run_id, status="waiting_manual_login", progress=44, message="Login detected. Continuing automation...")
            return
        await asyncio.sleep(1)

    _update_automation_run(run_id, status="submitting_login", progress=44, message="Manual login click not detected. Clicking Login automatically...")
    clicked = await _click_first(
        page,
        [
            "button[type='submit']:visible:has-text('LOGIN')",
            "button[type='submit']:visible:has-text('Login')",
            "button:visible:has-text('LOGIN')",
            "button:visible:has-text('Login')",
            "input[type='submit'][value*='Login' i]",
            "input[type='button'][value*='Login' i]",
        ],
        timeout=8000,
    )
    if not clicked:
        clicked = await _click_login_button_dom(page)
    if not clicked:
        await page.keyboard.press("Enter")
        await asyncio.sleep(1)
        await _click_login_button_dom(page)


async def _wait_for_login_result(run_id: str, page) -> None:
    _update_automation_run(run_id, status="logging_in", progress=45, message="Waiting for GST Portal login...")
    for _ in range(180):
        current_url = page.url.lower()
        if "services/auth/fowelcome" in current_url:
            _update_automation_run(run_id, message="GST welcome page detected.")
            return
        if "return.gst.gov.in/returns/auth/dashboard" in current_url:
            _update_automation_run(run_id, message="Returns Dashboard detected.")
            return
        if await _has_visible_text(page, ["invalid username", "invalid password", "incorrect username", "incorrect password"], timeout=300):
            raise RuntimeError("Invalid GST Credentials")
        if await _has_visible_text(page, ["invalid captcha", "captcha.*incorrect", "captcha.*invalid"], timeout=300):
            raise RuntimeError("CAPTCHA Verification Failed")
        if await _has_visible_text(
            page,
            [
                "return dashboard",
                "continue to dashboard",
                "create challan",
                "view notice",
                "logout",
                "my profile",
                "file returns",
                "financial year",
                "indicates mandatory fields",
            ],
            timeout=500,
        ):
            try:
                await page.wait_for_load_state("networkidle", timeout=10000)
            except Exception:
                pass
            return
        await asyncio.sleep(1)
    debug_path = await _capture_page_debug(run_id, page, "login_result_timeout")
    raise RuntimeError(f"GST Portal Temporarily Unavailable. Debug saved: {debug_path}")


async def _open_returns_dashboard(run_id: str, page) -> None:
    _update_automation_run(run_id, status="navigating", progress=55, message="Opening Returns Dashboard...")
    try:
        await page.wait_for_load_state("networkidle", timeout=10000)
    except Exception:
        pass

    if "return.gst.gov.in/returns/auth/dashboard" in page.url.lower() or await _has_visible_text(
        page,
        ["file returns", "financial year", "indicates mandatory fields"],
        timeout=1000,
    ):
        _update_automation_run(run_id, message="Returns Dashboard already open.")
        return

    _update_automation_run(run_id, message="Clicking authenticated Returns Dashboard link...")
    clicked = await _click_first(
        page,
        [
            "a:visible:has-text('RETURN DASHBOARD')",
            "button:visible:has-text('RETURN DASHBOARD')",
            "a:visible:has-text('Return Dashboard')",
            "button:visible:has-text('Return Dashboard')",
            "input[type='button'][value*='RETURN DASHBOARD' i]",
            "input[type='submit'][value*='RETURN DASHBOARD' i]",
        ],
        timeout=10000,
    )
    if not clicked:
        clicked = await _click_link_by_text_or_href_dom(
            page,
            ["RETURN DASHBOARD", "Returns Dashboard"],
            ["returns/auth/dashboard"],
        )
    if clicked:
        try:
            await page.wait_for_load_state("networkidle", timeout=30000)
        except Exception:
            pass
        if "accessdenied" not in page.url.lower() and (
            "return.gst.gov.in/returns/auth/dashboard" in page.url.lower()
            or await _has_visible_text(page, ["file returns", "financial year", "indicates mandatory fields"], timeout=3000)
        ):
            _update_automation_run(run_id, message="Returns Dashboard opened.")
            return

    _update_automation_run(run_id, message="Authenticated link not available. Opening Returns Dashboard directly...")
    await page.goto(GST_RETURNS_DASHBOARD_URL, wait_until="domcontentloaded", timeout=120000)
    try:
        await page.wait_for_load_state("networkidle", timeout=30000)
    except Exception:
        pass
    if "accessdenied" in page.url.lower() or await _has_visible_text(page, ["access denied"], timeout=1000):
        debug_path = await _capture_page_debug(run_id, page, "returns_dashboard_access_denied")
        raise RuntimeError(f"GST Portal Access Denied after login. Debug saved: {debug_path}")
    if not ("return.gst.gov.in" in page.url.lower() or await _has_visible_text(page, ["returns dashboard", "file returns"], timeout=2000)):
        debug_path = await _capture_page_debug(run_id, page, "returns_dashboard_not_found")
        raise RuntimeError(f"Return Data Not Available. Debug saved: {debug_path}")
    _update_automation_run(run_id, message="Returns Dashboard opened.")


async def _apply_returns_dashboard_filters(run_id: str, page, payload: GstAutomationFetchRequest) -> None:
    _update_automation_run(run_id, status="selecting", progress=66, message="Selecting Financial Year...")
    fy_labels = _financial_year_label_candidates(payload.financial_year)
    selected_fy = await _select_financial_year_from_dashboard(page, fy_labels, timeout=8000)
    if selected_fy:
        _update_automation_run(run_id, message=f"Financial Year selected: {selected_fy}")
    else:
        _update_automation_run(
            run_id,
            message=f"Financial Year not matched for {payload.financial_year}. Continuing with current portal selection.",
        )

    await _select_option_by_label(
        page,
        [
            "select[name*='gstin' i]",
            "select[id*='gstin' i]",
            "select[aria-label*='gstin' i]",
        ],
        [payload.gstin],
        timeout=3000,
    )

    _update_automation_run(run_id, status="selecting", progress=68, message="Financial Year setup completed.")


async def _download_format_with_retry(
    run_id: str,
    page,
    payload: GstAutomationFetchRequest,
    *,
    quarter: str,
    month: str,
    return_type: str,
    file_format: str,
    max_retries: int = 3,
) -> None:
    download_dir = _download_dir(payload, quarter, month, return_type)
    download_dir.mkdir(parents=True, exist_ok=True)
    pattern = f"{return_type}_{_format_financial_year(payload.financial_year)}_{file_format}*"
    existing_files = sorted(download_dir.glob(pattern))
    if existing_files:
        existing = existing_files[0]
        _append_download_record(
            run_id,
            quarter=quarter,
            month=month,
            return_type=return_type,
            file_format=file_format,
            status="skipped",
            file_path=str(existing),
            file_name=existing.name,
            message="Skipped duplicate file.",
        )
        _update_automation_run(run_id, message=f"Skipped duplicate: {existing.name}")
        return

    selectors = [
        f"a[download]:has-text('{file_format}')",
        f"button[download]:has-text('{file_format}')",
        f"a:has-text('{file_format}')",
        f"button:has-text('{file_format}')",
        f"text=Download {file_format}",
        f"text=DOWNLOAD {file_format}",
        f"text=Generate {file_format}",
        f"text=GENERATE {file_format}",
        f"text={file_format}",
        "button:has-text('DOWNLOAD')",
        "a:has-text('DOWNLOAD')",
        "text=DOWNLOAD",
    ]
    for attempt in range(1, max_retries + 1):
        _update_automation_run(
            run_id,
            status="downloading",
            progress=85,
            message=f"Downloading {return_type} {file_format} ({quarter}/{month}) attempt {attempt}/{max_retries}...",
        )
        for selector in selectors:
            try:
                async with page.expect_download(timeout=25000) as download_info:
                    await page.locator(selector).first.click(timeout=5000)
                download = await download_info.value
                suggested = download.suggested_filename or f"{return_type}_{file_format}.download"
                suffix = Path(suggested).suffix or f".{file_format.lower()}"
                target = download_dir / f"{return_type}_{_format_financial_year(payload.financial_year)}_{file_format}{suffix}"
                counter = 1
                while target.exists():
                    target = download_dir / f"{return_type}_{_format_financial_year(payload.financial_year)}_{file_format}_{counter}{suffix}"
                    counter += 1
                await download.save_as(str(target))
                _append_download_record(
                    run_id,
                    quarter=quarter,
                    month=month,
                    return_type=return_type,
                    file_format=file_format,
                    status="downloaded",
                    file_path=str(target),
                    file_name=target.name,
                    message="Download completed.",
                )
                return
            except Exception:
                continue
        await asyncio.sleep(1)

    _append_download_record(
        run_id,
        quarter=quarter,
        month=month,
        return_type=return_type,
        file_format=file_format,
        status="failed",
        message="File Download Failed",
    )
    _update_automation_run(run_id, message=f"File Download Failed: {return_type} {file_format} ({quarter}/{month})")


async def _download_matching_files(
    run_id: str,
    page,
    payload: GstAutomationFetchRequest,
    *,
    quarter: str,
    month: str,
    return_type: str,
) -> None:
    formats = DOWNLOAD_FORMATS[return_type]
    _set_automation_tracker(run_id, current_return_type=return_type)
    _update_automation_run(run_id, status="fetching", progress=80, message=f"Downloading {return_type} Files...")

    return_labels = _return_type_labels(return_type)
    return_clicked = False
    for label in return_labels:
        return_clicked = await _click_first(
            page,
            [
                f"text={label}",
                f"a:has-text('{label}')",
                f"button:has-text('{label}')",
                f"div:has-text('{label}')",
            ],
            timeout=3500,
        )
        if return_clicked:
            break
    if not return_clicked:
        return_clicked = await _click_link_by_text_or_href_dom(
            page,
            return_labels,
            [return_type.lower(), return_type.replace("GSTR", "gstr").lower()],
        )
    if not return_clicked:
        view_clicked = await _click_card_action_dom(page, return_labels, ["view"])
        return_clicked = view_clicked
    if not return_clicked:
        _update_automation_run(run_id, message=f"No Return Filed / tile unavailable for {return_type} ({quarter}/{month}).")
        for file_format in formats:
            _append_download_record(
                run_id,
                quarter=quarter,
                month=month,
                return_type=return_type,
                file_format=file_format,
                status="missing",
                message="No Return Filed",
            )
        return

    await _click_card_action_dom(page, return_labels, ["view"])
    await _click_card_action_dom(page, return_labels, ["download"])
    for file_format in formats:
        await _download_format_with_retry(
            run_id,
            page,
            payload,
            quarter=quarter,
            month=month,
            return_type=return_type,
            file_format=file_format,
            max_retries=3,
        )


async def _process_quarter_month_downloads(run_id: str, page, payload: GstAutomationFetchRequest) -> None:
    selected_return_types = _return_types_to_fetch(payload.return_type)
    total_months = sum(len(months) for _, _, months in QUARTER_MONTHS)
    processed_months = 0

    for quarter_key, quarter_labels, months in QUARTER_MONTHS:
        _set_automation_tracker(run_id, current_quarter=quarter_key, current_month="", current_return_type="")
        _update_automation_run(run_id, status="selecting", progress=70, message=f"Processing {quarter_labels[0]}...")
        selected_quarter = await _select_option_strict(
            page,
            [
                "select[name*='quarter' i]",
                "select[id*='quarter' i]",
                "select[aria-label*='quarter' i]",
                "select[formcontrolname*='quarter' i]",
            ],
            list(quarter_labels),
            timeout=7000,
        )
        if not selected_quarter:
            _update_automation_run(run_id, message=f"Quarter Not Available: {quarter_labels[0]}")
            continue

        for month_label in months:
            processed_months += 1
            _set_automation_tracker(run_id, current_month=month_label)
            phase_progress = 70 + int((processed_months / max(total_months, 1)) * 20)
            _update_automation_run(run_id, status="selecting", progress=phase_progress, message=f"Processing {month_label}...")
            selected_month = await _select_option_strict(
                page,
                [
                    "select[name*='period' i]",
                    "select[id*='period' i]",
                    "select[name*='month' i]",
                    "select[id*='month' i]",
                    "select[aria-label*='period' i]",
                    "select[aria-label*='month' i]",
                    "select[formcontrolname*='period' i]",
                    "select[formcontrolname*='month' i]",
                ],
                [month_label],
                timeout=7000,
            )
            if not selected_month:
                _update_automation_run(run_id, message=f"Period Not Available: {month_label} in {quarter_key}")
                continue

            if not await _click_search_button(page, timeout=6000):
                _update_automation_run(run_id, message=f"Search button missing for {quarter_key}/{month_label}")
                continue
            try:
                await page.wait_for_load_state("networkidle", timeout=20000)
            except Exception:
                pass

            for item in selected_return_types:
                await _download_matching_files(
                    run_id,
                    page,
                    payload,
                    quarter=quarter_key,
                    month=month_label,
                    return_type=item,
                )

    _set_automation_tracker(run_id, current_month="", current_return_type="")


async def _run_gst_portal_automation_async(run_id: str, payload: GstAutomationFetchRequest) -> None:
    browser = None
    try:
        try:
            from playwright.async_api import async_playwright
        except Exception as exc:
            raise RuntimeError("Playwright not installed. Install Python package 'playwright' and browser binaries.") from exc

        _update_automation_run(run_id, status="opening", progress=10, message="Opening GST Portal...")
        async with async_playwright() as playwright:
            browser = await playwright.chromium.launch(
                headless=False,
                slow_mo=150,
                args=["--start-maximized", "--disable-blink-features=AutomationControlled"],
            )
            context = await browser.new_context(
                accept_downloads=True,
                viewport=None,
                locale="en-IN",
                timezone_id="Asia/Kolkata",
            )
            page = await context.new_page()
            await page.bring_to_front()
            _update_automation_run(run_id, message="GST Portal browser opened.")
            await page.goto(GST_PORTAL_LOGIN_URL, wait_until="domcontentloaded", timeout=120000)
            try:
                await page.wait_for_load_state("networkidle", timeout=30000)
            except Exception:
                pass

            login_form_visible = await _wait_for_login_dom(page, timeout=60000) or await _wait_for_any_visible(
                page,
                [
                    "input[name='user_name']",
                    "input[id='username']",
                    "input[placeholder*='username' i]",
                    "input[name='username']",
                ],
                timeout=30000,
            )
            if not login_form_visible:
                await page.goto(GST_PORTAL_URL, wait_until="domcontentloaded", timeout=120000)
                await _click_first(page, ["a:has-text('LOGIN')", "a:has-text('Login')", "button:has-text('Login')", "text=Login"], timeout=15000)
                login_form_visible = await _wait_for_login_dom(page, timeout=60000) or await _wait_for_any_visible(
                    page,
                    [
                        "input[name='user_name']",
                        "input[id='username']",
                        "input[placeholder*='username' i]",
                        "input[name='username']",
                    ],
                    timeout=30000,
                )
            if not login_form_visible:
                debug_path = await _capture_page_debug(run_id, page, "login_form_not_found")
                raise RuntimeError(f"GST Portal username field not found. Debug saved: {debug_path}")
            _update_automation_run(run_id, status="login", progress=25, message="Entering Credentials...")
            username_ok = await _fill_first(
                page,
                [
                    "input[name='username']",
                    "input[id='username']",
                    "input[name='user_name']",
                    "input[id*='user' i]",
                    "input[placeholder*='username' i]",
                    "input[autocomplete='username']",
                ],
                payload.username,
                timeout=10000,
            )
            if not username_ok:
                username_ok = await _fill_login_input_from_dom(page, "username", payload.username)
            else:
                await _fill_login_input_from_dom(page, "username", payload.username)
            password_ok = await _fill_first(
                page,
                [
                    "input[name='user_pass']",
                    "input[id='user_pass']",
                    "input[type='password']",
                    "input[name='password']",
                    "input[id*='password' i]",
                    "input[placeholder*='password' i]",
                    "input[autocomplete='current-password']",
                ],
                payload.password,
                timeout=10000,
            )
            if not password_ok:
                password_ok = await _fill_login_input_from_dom(page, "password", payload.password)
            else:
                await _fill_login_input_from_dom(page, "password", payload.password)
            username_ok = username_ok and await _login_input_has_value(page, "username")
            password_ok = password_ok and await _login_input_has_value(page, "password")
            if not username_ok:
                debug_path = await _capture_page_debug(run_id, page, "username_fill_failed")
                raise RuntimeError(f"GST Portal username field not found. Debug saved: {debug_path}")
            if not password_ok:
                debug_path = await _capture_page_debug(run_id, page, "password_fill_failed")
                raise RuntimeError(f"GST Portal password field not found. Debug saved: {debug_path}")
            _update_automation_run(run_id, message="Login details auto-filled. Enter CAPTCHA and click Login.")

            await _wait_for_manual_captcha_and_submit(run_id, page)
            await _wait_for_login_result(run_id, page)

            _update_automation_run(run_id, status="logged_in", progress=50, message="Login Successful...")
            await _open_returns_dashboard(run_id, page)
            _update_automation_run(run_id, status="fetching", progress=65, message="Fetching GSTR Data...")
            await _apply_returns_dashboard_filters(run_id, page, payload)
            await _process_quarter_month_downloads(run_id, page, payload)
            _update_automation_run(run_id, status="fetching", progress=98, message="All Downloads Completed...")
            _update_automation_run(run_id, status="completed", progress=100, message="Download Completed...")
            await context.close()
            await browser.close()
    except Exception as exc:
        message = (str(exc) or exc.__class__.__name__).strip() or "Download Failed"
        normalized = message
        lowered = message.lower()
        if "access denied" in lowered:
            normalized = message
        elif "notimplementederror" in lowered:
            normalized = "GST automation runtime issue. Please start fetch again."
        elif "timeout" in lowered:
            normalized = "GST Portal Temporarily Unavailable"
        elif "session" in lowered:
            normalized = "Session Expired"
        elif "download" in lowered and "debug saved" not in lowered:
            normalized = "Download Failed"
        _update_automation_run(run_id, status="failed", progress=100, message=normalized, error=normalized)
        try:
            if browser:
                await browser.close()
        except Exception:
            pass


def _run_gst_portal_automation(run_id: str, payload: GstAutomationFetchRequest) -> None:
    # On Windows + reload mode, FastAPI background tasks can run on an event loop
    # that does not support subprocess APIs used by Playwright. Run automation on
    # a dedicated Proactor loop to guarantee browser launch.
    if hasattr(asyncio, "ProactorEventLoop"):
        loop = asyncio.ProactorEventLoop()
        try:
            asyncio.set_event_loop(loop)
            loop.run_until_complete(_run_gst_portal_automation_async(run_id, payload))
        finally:
            try:
                loop.run_until_complete(loop.shutdown_asyncgens())
            except Exception:
                pass
            asyncio.set_event_loop(None)
            loop.close()
        return
    asyncio.run(_run_gst_portal_automation_async(run_id, payload))


async def _forward_request(
    request: Request,
    target_path: str,
    db: Session,
    user: LocalAuthUser,
) -> Response:
    settings = get_settings()
    scope = _resolve_scope(db, request, user)
    headers = _build_forward_headers(request, user, scope)
    params = _filter_query_params(request)
    body = await request.body()

    response_cache_key = ""
    if _should_cache_response(request.method, target_path):
        params_key = "&".join(f"{key}={value}" for key, value in params)
        response_cache_key = (
            f"{user.id}:{scope.workspace_id}:{scope.company_id}:{scope.entity_gstin_id or 0}:{target_path}:{params_key}"
        )
        cached_response = _cache_get_response(response_cache_key)
        if cached_response is not None:
            return cached_response

    base_url = settings.COMPLIANCE_GST_BASE_URL.rstrip("/")
    relative = target_path.strip("/")
    upstream_url = f"{base_url}/{relative}" if relative else base_url

    timeout = httpx.Timeout(settings.COMPLIANCE_GST_TIMEOUT_SECONDS)
    try:
        async with httpx.AsyncClient(timeout=timeout, follow_redirects=True) as client:
            upstream = await client.request(
                method=request.method,
                url=upstream_url,
                headers=headers,
                params=params,
                content=body if body else None,
            )
    except httpx.TimeoutException as exc:
        raise HTTPException(
            status_code=status.HTTP_504_GATEWAY_TIMEOUT,
            detail=f"GST sidecar timeout: {exc}",
        ) from exc
    except httpx.HTTPError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"GST sidecar request failed: {exc}",
        ) from exc

    response_headers = {
        key: value
        for key, value in upstream.headers.items()
        if key.lower() in FORWARDED_RESPONSE_HEADERS
    }
    response_headers["cache-control"] = "no-store"
    response_headers.pop("etag", None)
    response_headers.pop("last-modified", None)
    decoded_content = _decode_upstream_content(
        upstream.content,
        upstream.headers.get("content-encoding"),
    )
    response_headers["content-encoding"] = "identity"
    response = Response(
        content=decoded_content,
        status_code=upstream.status_code,
        headers=response_headers,
    )
    if response_cache_key:
        _cache_set_response(response_cache_key, response)
    return response


@router.get("/platform/entities")
async def gst_platform_entities(
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> Response:
    settings = get_settings()
    workspace = resolve_user_workspace(db=db, user_id=user.id, request=request)
    headers = _build_workspace_forward_headers(request, user, workspace.id, workspace.license_name)

    base_url = settings.COMPLIANCE_GST_BASE_URL.rstrip("/")
    upstream_url = f"{base_url}/platform/entities"

    timeout = httpx.Timeout(settings.COMPLIANCE_GST_TIMEOUT_SECONDS)
    try:
        async with httpx.AsyncClient(timeout=timeout, follow_redirects=True) as client:
            upstream = await client.get(
                url=upstream_url,
                headers=headers,
            )
    except httpx.TimeoutException as exc:
        raise HTTPException(
            status_code=status.HTTP_504_GATEWAY_TIMEOUT,
            detail=f"GST sidecar timeout: {exc}",
        ) from exc
    except httpx.HTTPError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"GST sidecar request failed: {exc}",
        ) from exc

    response_headers = {
        key: value
        for key, value in upstream.headers.items()
        if key.lower() in FORWARDED_RESPONSE_HEADERS
    }
    return Response(
        content=upstream.content,
        status_code=upstream.status_code,
        headers=response_headers,
    )


@router.post("/automation/fetch")
async def start_gst_portal_fetch(
    payload: GstAutomationFetchRequest,
    background_tasks: BackgroundTasks,
    user: LocalAuthUser = Depends(get_current_user),
) -> dict:
    run = _create_automation_run(payload, user)
    background_tasks.add_task(_run_gst_portal_automation, run["id"], payload)
    return run


@router.get("/automation/runs/{run_id}")
async def get_gst_portal_fetch_run(
    run_id: str,
    user: LocalAuthUser = Depends(get_current_user),
) -> dict:
    _load_automation_store()
    with _automation_lock:
        run = _automation_runs.get(run_id)
        if not run:
            now = datetime.utcnow().isoformat()
            return {
                "id": run_id,
                "status": "failed",
                "progress": 100,
                "messages": ["Automation run was not found. Please start again."],
                "downloaded_files": [],
                "error": "Automation run was not found. Please start again.",
                "company_name": "",
                "financial_year": "",
                "return_type": "",
                "created_by": user.username,
                "created_at": now,
                "updated_at": now,
            }
        if run.get("created_by") != user.username:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Automation run access denied.")
    return _run_snapshot(run_id)


@router.get("/automation/history")
async def list_gst_portal_fetch_history(
    user: LocalAuthUser = Depends(get_current_user),
) -> list[dict]:
    _load_automation_store()
    with _automation_lock:
        run_ids = list(_automation_history)
    runs = []
    for run_id in run_ids:
        run = _run_snapshot(run_id)
        if run.get("created_by") == user.username:
            runs.append(run)
    return runs


@router.get("/automation/files")
async def get_gst_portal_download_file(
    file_path: str = Query(..., min_length=1),
    user: LocalAuthUser = Depends(get_current_user),
) -> FileResponse:
    target = _resolve_download_file(file_path)
    return FileResponse(path=str(target), filename=target.name)


@router.api_route(
    "",
    methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
)
async def proxy_gst_root(
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> Response:
    return await _forward_request(request, "", db, user)


@router.api_route(
    "/{target_path:path}",
    methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
)
async def proxy_gst(
    target_path: str,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> Response:
    return await _forward_request(request, target_path, db, user)

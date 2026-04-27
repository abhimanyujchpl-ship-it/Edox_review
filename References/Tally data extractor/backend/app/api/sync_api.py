from fastapi import APIRouter, Depends, HTTPException, BackgroundTasks
from sqlalchemy.orm import Session
from sqlalchemy import func as sqlfunc, or_
from app.core.database import get_db
from app.core.company_scope import get_company_scope_ids
from app.core.security import get_current_user, require_roles
from app.models.sync import SyncRun
from app.models.company import Company
from app.models.voucher import VoucherHeader
from app.models.masters import LedgerMaster
from app.models.system_setting import SystemSetting
from app.schemas.sync import SyncRunOut, SyncTrigger, SyncEntityTrigger
from typing import List, Optional

router = APIRouter(prefix="/api/sync", tags=["Sync"])

INTER_BRANCH_PATTERNS_KEY = "inter_branch_patterns"
DEFAULT_INTER_BRANCH_PATTERNS = [
    "%inter branch%",
    "%inter-branch%",
    "%due from branch%",
    "%due to branch%",
    "%head office%",
    "%ho a/c%",
    "%branch a/c%",
]


def _resolve_scope_company_ids(db: Session, company_id: Optional[int], scope: str) -> list[int]:
    scope_key = str(scope or "company").strip().lower()
    if scope_key not in {"company", "entity"}:
        raise HTTPException(status_code=400, detail="scope must be one of: company, entity")
    if not company_id:
        return []
    if scope_key == "entity":
        return get_company_scope_ids(db, int(company_id), active_only=False) or [int(company_id)]
    return [int(company_id)]


def _sync_run_with_company(run: SyncRun, company: Optional[Company]) -> SyncRunOut:
    payload = SyncRunOut.model_validate(run).model_dump()
    payload["company_display_name"] = (
        company.display_name or company.tally_company_name
        if company is not None
        else None
    )
    payload["branch_name"] = company.branch_name if company is not None else None
    payload["branch_code"] = company.branch_code if company is not None else None
    return SyncRunOut.model_validate(payload)


def _execute_sync_runs_sequentially(run_ids: list[int]) -> None:
    from app.services.sync_engine import execute_sync

    for run_id in run_ids:
        execute_sync(int(run_id))


def _entity_name(company: Company) -> str:
    return (
        str(company.reporting_entity_name or "").strip()
        or str(company.display_name or "").strip()
        or str(company.tally_company_name or "").strip()
        or f"Entity-{int(company.id)}"
    )


def _normalize_patterns(raw_patterns) -> list[str]:
    if not isinstance(raw_patterns, list):
        return []
    out: list[str] = []
    seen: set[str] = set()
    for raw in raw_patterns:
        value = str(raw or "").strip()
        if not value:
            continue
        if "%" not in value:
            value = f"%{value}%"
        key = value.lower()
        if key in seen:
            continue
        seen.add(key)
        out.append(value)
    return out


def _load_inter_branch_patterns(db: Session, workspace_id: Optional[int]) -> list[str]:
    q = db.query(SystemSetting).filter(SystemSetting.key == INTER_BRANCH_PATTERNS_KEY)
    if workspace_id is None:
        q = q.filter(SystemSetting.workspace_id.is_(None))
    else:
        q = q.filter(SystemSetting.workspace_id == workspace_id)
    row = q.first()
    payload = row.value_json if row else None
    patterns: list[str] = []
    if isinstance(payload, dict):
        patterns = _normalize_patterns(payload.get("patterns") or [])
    elif isinstance(payload, list):
        patterns = _normalize_patterns(payload)
    if not patterns:
        patterns = list(DEFAULT_INTER_BRANCH_PATTERNS)
    return patterns


@router.get("/history", response_model=List[SyncRunOut])
def sync_history(
    company_id: int = None,
    scope: str = "company",
    limit: int = 50,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator"))
):
    q = db.query(SyncRun).order_by(SyncRun.id.desc())
    scope_ids = _resolve_scope_company_ids(db, company_id, scope)
    if scope_ids:
        q = q.filter(SyncRun.company_id.in_(scope_ids))
    runs = q.limit(limit).all()
    company_map = {
        int(c.id): c
        for c in db.query(Company).filter(Company.id.in_([int(r.company_id) for r in runs])).all()
    }
    return [_sync_run_with_company(run, company_map.get(int(run.company_id))) for run in runs]


@router.get("/history/{run_id}", response_model=SyncRunOut)
def sync_run_detail(
    run_id: int,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator"))
):
    run = db.query(SyncRun).filter(SyncRun.id == run_id).first()
    if not run:
        raise HTTPException(status_code=404, detail="Sync run not found")
    return SyncRunOut.model_validate(run)


@router.post("/trigger", response_model=SyncRunOut)
def trigger_sync(
    req: SyncTrigger,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator"))
):
    company = db.query(Company).filter(Company.id == req.company_id).first()
    if not company:
        raise HTTPException(status_code=404, detail="Company not found")

    run = SyncRun(
        company_id=req.company_id,
        sync_type=req.sync_type,
        module=req.module,
        status="queued",
        triggered_by=current_user.username,
        date_from=req.date_from,
        date_to=req.date_to,
    )
    db.add(run)
    db.commit()
    db.refresh(run)

    from app.services.sync_engine import execute_sync
    background_tasks.add_task(execute_sync, run.id)

    return _sync_run_with_company(run, company)


@router.post("/trigger-entity")
def trigger_entity_sync(
    req: SyncEntityTrigger,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator")),
):
    anchor = db.query(Company).filter(Company.id == req.anchor_company_id).first()
    if not anchor:
        raise HTTPException(status_code=404, detail="Anchor company not found")

    company_ids = get_company_scope_ids(db, int(req.anchor_company_id), active_only=True) or [int(req.anchor_company_id)]
    companies = db.query(Company).filter(Company.id.in_(company_ids)).order_by(Company.id.asc()).all()
    if not companies:
        raise HTTPException(status_code=404, detail="No active branches found for this reporting entity")

    runs: list[SyncRun] = []
    for company in companies:
        run = SyncRun(
            company_id=int(company.id),
            sync_type=req.sync_type,
            module=req.module,
            status="queued",
            triggered_by=current_user.username,
            date_from=req.date_from,
            date_to=req.date_to,
        )
        db.add(run)
        runs.append(run)

    db.commit()
    for run in runs:
        db.refresh(run)

    run_ids = [int(run.id) for run in runs]
    background_tasks.add_task(_execute_sync_runs_sequentially, run_ids)

    return {
        "queued_runs": [_sync_run_with_company(run, next((c for c in companies if int(c.id) == int(run.company_id)), None)).model_dump() for run in runs],
        "total_runs": len(runs),
        "anchor_company_id": int(req.anchor_company_id),
        "company_ids": [int(c.id) for c in companies],
    }


@router.post("/test-connection")
def test_tally_connection(
    company_id: int,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator"))
):
    company = db.query(Company).filter(Company.id == company_id).first()
    if not company:
        raise HTTPException(status_code=404, detail="Company not found")

    from app.services.tally_connector import TallyConnector
    connector = TallyConnector(company.tally_host, company.tally_port)
    result = connector.test_connection(company.tally_company_name)
    return result


@router.get("/company-stats/{company_id}")
def company_sync_stats(
    company_id: int,
    scope: str = "company",
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator"))
):
    """Return quick stats for a company: total vouchers in DB, last sync info."""
    scope_ids = _resolve_scope_company_ids(db, company_id, scope)
    if not scope_ids:
        scope_ids = [int(company_id)]

    total_vouchers = db.query(sqlfunc.count(VoucherHeader.id)).filter(
        VoucherHeader.company_id.in_(scope_ids)
    ).scalar() or 0

    running_runs = db.query(SyncRun).filter(
        SyncRun.company_id.in_(scope_ids),
        SyncRun.status.in_(["running", "queued"]),
    ).order_by(SyncRun.id.desc()).all()

    company_map = {
        int(c.id): c
        for c in db.query(Company).filter(Company.id.in_(scope_ids)).all()
    }
    running_syncs = [_sync_run_with_company(run, company_map.get(int(run.company_id))) for run in running_runs]

    return {
        "scope": scope,
        "company_count": len(scope_ids),
        "total_vouchers": total_vouchers,
        "running_sync": running_syncs[0].model_dump() if running_syncs else None,
        "running_syncs": [s.model_dump() for s in running_syncs],
    }


@router.get("/entity-health/{anchor_company_id}")
def entity_health(
    anchor_company_id: int,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator")),
):
    anchor = db.query(Company).filter(Company.id == anchor_company_id).first()
    if not anchor:
        raise HTTPException(status_code=404, detail="Anchor company not found")

    scope_ids = get_company_scope_ids(db, int(anchor_company_id), active_only=False) or [int(anchor_company_id)]
    companies = (
        db.query(Company)
        .filter(Company.id.in_(scope_ids))
        .order_by(Company.id.asc())
        .all()
    )
    company_map = {int(c.id): c for c in companies}
    ids = [int(c.id) for c in companies]

    voucher_rows = (
        db.query(
            VoucherHeader.company_id,
            sqlfunc.count(VoucherHeader.id).label("count"),
        )
        .filter(VoucherHeader.company_id.in_(ids))
        .group_by(VoucherHeader.company_id)
        .all()
    )
    voucher_count_map = {int(r.company_id): int(r.count or 0) for r in voucher_rows}

    all_runs = (
        db.query(SyncRun)
        .filter(SyncRun.company_id.in_(ids))
        .order_by(SyncRun.id.desc())
        .all()
    )
    latest_run_by_company: dict[int, SyncRun] = {}
    running_run_by_company: dict[int, SyncRun] = {}
    for run in all_runs:
        cid = int(run.company_id)
        if cid not in latest_run_by_company:
            latest_run_by_company[cid] = run
        if run.status in {"running", "queued"} and cid not in running_run_by_company:
            running_run_by_company[cid] = run

    inter_patterns = _load_inter_branch_patterns(db, anchor.workspace_id)
    inter_filter = or_(
        *[LedgerMaster.name.ilike(p) for p in inter_patterns],
        *[LedgerMaster.parent.ilike(p) for p in inter_patterns],
    )
    inter_rows = (
        db.query(
            LedgerMaster.company_id,
            sqlfunc.count(LedgerMaster.id).label("ledger_count"),
            sqlfunc.sum(LedgerMaster.closing_balance).label("total_balance"),
        )
        .filter(LedgerMaster.company_id.in_(ids))
        .filter(inter_filter)
        .group_by(LedgerMaster.company_id)
        .all()
    )
    inter_map = {
        int(r.company_id): {
            "ledger_count": int(r.ledger_count or 0),
            "balance": float(r.total_balance or 0.0),
        }
        for r in inter_rows
    }

    branches = []
    failed_last_sync_branches = 0
    running_branches = 0
    total_vouchers = 0
    inter_branch_net = 0.0
    inter_branch_abs_sum = 0.0
    total_inter_ledgers = 0

    for cid in ids:
        company = company_map[cid]
        voucher_count = int(voucher_count_map.get(cid, 0))
        total_vouchers += voucher_count
        last_run = latest_run_by_company.get(cid)
        running_run = running_run_by_company.get(cid)
        inter = inter_map.get(cid, {"ledger_count": 0, "balance": 0.0})
        inter_branch_net += float(inter["balance"])
        inter_branch_abs_sum += abs(float(inter["balance"]))
        total_inter_ledgers += int(inter["ledger_count"])

        if running_run:
            running_branches += 1
        if last_run and last_run.status in {"failed", "partial"}:
            failed_last_sync_branches += 1

        branches.append(
            {
                "company_id": cid,
                "branch_name": company.branch_name,
                "branch_code": company.branch_code,
                "company_display_name": company.display_name or company.tally_company_name,
                "is_primary_reporting_source": bool(company.is_primary_reporting_source),
                "total_vouchers": voucher_count,
                "has_running_sync": bool(running_run),
                "last_sync": _sync_run_with_company(last_run, company).model_dump() if last_run else None,
                "running_sync": _sync_run_with_company(running_run, company).model_dump() if running_run else None,
                "inter_branch_balance": float(inter["balance"]),
                "inter_branch_ledgers": int(inter["ledger_count"]),
            }
        )

    tolerance = 1.0
    if total_inter_ledgers == 0:
        inter_status = "not_configured"
        message = "No inter-branch ledgers detected using configured patterns."
    elif abs(inter_branch_net) <= tolerance:
        inter_status = "ok"
        message = "Inter-branch net is within tolerance."
    else:
        inter_status = "warning"
        message = "Inter-branch net is not zero; review inter-branch balances."

    return {
        "anchor_company_id": int(anchor_company_id),
        "reporting_entity_name": _entity_name(anchor),
        "company_count": len(ids),
        "branches": branches,
        "summary": {
            "total_vouchers": total_vouchers,
            "running_branches": running_branches,
            "failed_last_sync_branches": failed_last_sync_branches,
            "inter_branch_net": inter_branch_net,
            "inter_branch_abs_sum": inter_branch_abs_sum,
            "inter_branch_ledgers": total_inter_ledgers,
        },
        "inter_branch_check": {
            "status": inter_status,
            "tolerance": tolerance,
            "net_balance": inter_branch_net,
            "message": message,
        },
        "inter_branch_patterns": inter_patterns,
    }

from __future__ import annotations

import logging
import threading
import time
from calendar import monthrange
from datetime import date, datetime, time as dt_time, timedelta, timezone
from typing import Any

from sqlalchemy import or_
from sqlalchemy.orm import Session

from app.core.database import SessionLocal
from app.models.system_setting import SystemSetting
from app.models.team import (
    TeamActivityLog,
    TeamApproval,
    TeamChecklistAssignment,
    TeamChecklistHoliday,
    TeamChecklistItem,
    TeamChecklistOccurrence,
    TeamNotification,
    TeamProject,
    TeamProjectMember,
    TeamProjectSetting,
    TeamRecurringException,
    TeamRecurringSeries,
    TeamTask,
)
from app.models.tenancy import WorkspaceLicense
from app.services.team_codes import generate_team_task_code

logger = logging.getLogger(__name__)

CHECKLIST_SETTINGS_KEY = "team.checklist.settings"
DEFAULT_CHECKLIST_SETTINGS = {
    "daily_reminder_time": "09:00",
    "weekly_reminder_day": "monday",
    "monthly_reminder_day": 1,
    "auto_mark_missed": True,
    "allow_late_confirmation": True,
    "default_completion_rule": "all",
    "include_secondary_assignments": True,
}
WEEKDAY_NAME_TO_INDEX = {
    "monday": 0,
    "tuesday": 1,
    "wednesday": 2,
    "thursday": 3,
    "friday": 4,
    "saturday": 5,
    "sunday": 6,
}
_scheduler_stop = threading.Event()
_scheduler_thread: threading.Thread | None = None


def _now_utc() -> datetime:
    return datetime.now(timezone.utc)


def _today() -> date:
    return date.today()


def _clean(value: Any) -> str:
    return str(value or "").strip()


def _feature_key(value: Any) -> str:
    return _clean(value).lower().replace(" ", "_").replace("-", "_")


def _safe_dict(value: Any) -> dict[str, Any]:
    return value if isinstance(value, dict) else {}


def _safe_list(value: Any) -> list[Any]:
    return value if isinstance(value, list) else []


def _job_summary(name: str) -> dict[str, Any]:
    return {"job": name, "status": "success", "started_at": _now_utc().isoformat(), "counts": {}, "errors": []}


def _bump(summary: dict[str, Any], key: str, amount: int = 1) -> None:
    counts = summary.setdefault("counts", {})
    counts[key] = int(counts.get(key) or 0) + amount


def _activity(
    db: Session,
    *,
    workspace_id: int,
    company_id: int | None,
    user_id: int | None,
    feature_key: str,
    action: str,
    detail: str,
    project_id: int | None = None,
    task_id: int | None = None,
    metadata: dict[str, Any] | None = None,
) -> None:
    db.add(
        TeamActivityLog(
            workspace_id=workspace_id,
            company_id=company_id,
            client_id=company_id,
            project_id=project_id,
            task_id=task_id,
            user_id=user_id,
            feature_key=_feature_key(feature_key),
            module=_feature_key(feature_key),
            action=_feature_key(action),
            detail=detail,
            description=detail,
            metadata_json=metadata or {},
            actor_name="TEAM Automation",
        )
    )


def _notification_exists(db: Session, workspace_id: int, job_key: str) -> bool:
    rows = (
        db.query(TeamNotification)
        .filter(TeamNotification.workspace_id == workspace_id)
        .filter(TeamNotification.created_at >= _now_utc() - timedelta(days=180))
        .order_by(TeamNotification.id.desc())
        .limit(500)
        .all()
    )
    return any(isinstance(row.metadata_json, dict) and row.metadata_json.get("job_key") == job_key for row in rows)


def _notify_once(
    db: Session,
    *,
    workspace_id: int,
    company_id: int | None,
    user_id: int | None,
    title: str,
    message: str,
    category: str,
    action_url: str | None,
    job_key: str,
    metadata: dict[str, Any] | None = None,
) -> bool:
    if _notification_exists(db, workspace_id, job_key):
        return False
    payload = dict(metadata or {})
    payload["job_key"] = job_key
    db.add(
        TeamNotification(
            workspace_id=workspace_id,
            company_id=company_id,
            client_id=company_id,
            user_id=user_id,
            title=title,
            message=message,
            category=_feature_key(category) or "automation",
            type=_feature_key(category) or "automation",
            action_url=action_url,
            is_read=False,
            metadata_json=payload,
        )
    )
    return True


def _settings(db: Session, workspace_id: int, key: str, defaults: dict[str, Any]) -> dict[str, Any]:
    row = db.query(SystemSetting).filter(SystemSetting.workspace_id == workspace_id, SystemSetting.key == key).first()
    value = row.value_json if row and isinstance(row.value_json, dict) else {}
    merged = dict(defaults)
    merged.update(value or {})
    return merged


def _month_bounds(year: int, month: int) -> tuple[date, date]:
    return date(year, month, 1), date(year, month, monthrange(year, month)[1])


def _weekday_tokens(value: Any) -> set[int]:
    tokens = value if isinstance(value, list) else str(value or "").split(",")
    result: set[int] = set()
    for token in tokens:
        normalized = _feature_key(token)
        if normalized.isdigit():
            result.add(max(0, min(6, int(normalized))))
        elif normalized in WEEKDAY_NAME_TO_INDEX:
            result.add(WEEKDAY_NAME_TO_INDEX[normalized])
    return result


def _month_days(value: Any) -> set[int]:
    tokens = value if isinstance(value, list) else str(value or "").split(",")
    days: set[int] = set()
    for token in tokens:
        try:
            days.add(max(1, min(31, int(token))))
        except (TypeError, ValueError):
            continue
    return days


def _next_month_date(current: date, interval: int) -> date:
    month_index = (current.year * 12 + current.month - 1) + interval
    year = month_index // 12
    month = month_index % 12 + 1
    _, end = _month_bounds(year, month)
    return date(year, month, min(current.day, end.day))


def _normalize_recurrence_rule(rule: dict[str, Any]) -> dict[str, Any]:
    normalized = dict(rule or {})
    frequency = _feature_key(normalized.get("frequency") or normalized.get("freq") or "weekly")
    normalized["frequency"] = frequency if frequency in {"daily", "weekly", "monthly", "yearly"} else "weekly"
    try:
        interval = int(normalized.get("interval") or normalized.get("custom_interval") or 1)
    except (TypeError, ValueError):
        interval = 1
    normalized["interval"] = max(1, interval)
    return normalized


def _iter_recurring_base_dates(series: TeamRecurringSeries, *, count: int, until_date: date) -> list[date]:
    rule = _normalize_recurrence_rule(_safe_dict(series.recurrence_rule))
    start = series.start_date or _today()
    end_limit = min([item for item in [series.end_date, until_date] if item] or [date(2100, 12, 31)])
    if start > end_limit:
        return []
    count_limit = min(int(rule.get("end_after_count") or count), count)
    frequency = rule["frequency"]
    interval = int(rule["interval"])
    dates: list[date] = []
    if frequency == "daily":
        cursor = start
        while cursor <= end_limit and len(dates) < count_limit:
            dates.append(cursor)
            cursor += timedelta(days=interval)
    elif frequency == "weekly":
        weekdays = _weekday_tokens(rule.get("weekdays") or rule.get("days_of_week")) or {start.weekday()}
        cursor = start
        while cursor <= end_limit and len(dates) < count_limit:
            if ((cursor - start).days // 7) % interval == 0 and cursor.weekday() in weekdays:
                dates.append(cursor)
            cursor += timedelta(days=1)
    elif frequency == "monthly":
        days = _month_days(rule.get("day_of_month") or rule.get("days") or rule.get("days_of_month")) or {start.day}
        cursor = date(start.year, start.month, 1)
        while cursor <= end_limit and len(dates) < count_limit:
            month_offset = (cursor.year - start.year) * 12 + (cursor.month - start.month)
            if month_offset >= 0 and month_offset % interval == 0:
                _, month_end = _month_bounds(cursor.year, cursor.month)
                for day_number in sorted(days):
                    candidate = date(cursor.year, cursor.month, min(day_number, month_end.day))
                    if start <= candidate <= end_limit:
                        dates.append(candidate)
            cursor = _next_month_date(cursor, 1).replace(day=1)
    else:
        cursor = start
        while cursor <= end_limit and len(dates) < count_limit:
            dates.append(cursor)
            cursor = date(cursor.year + interval, cursor.month, min(cursor.day, _month_bounds(cursor.year + interval, cursor.month)[1].day))
    return sorted(set(dates))[:count]


def _recurring_task_external_id(series_id: int, occurrence_date: date) -> str:
    return f"recurring:{series_id}:{occurrence_date.isoformat()}"


def _recurring_dates_with_originals(db: Session, series: TeamRecurringSeries, *, until_date: date, count: int = 120) -> list[tuple[date, date]]:
    base_dates = _iter_recurring_base_dates(series, count=count, until_date=until_date)
    exceptions = {
        row.original_date: row
        for row in db.query(TeamRecurringException).filter(TeamRecurringException.series_id == series.id).all()
    }
    resolved: list[tuple[date, date]] = []
    for original_date in base_dates:
        exception = exceptions.get(original_date)
        if exception and exception.exception_type == "skip":
            continue
        if exception and exception.exception_type == "move" and exception.new_date:
            resolved.append((exception.new_date, original_date))
        else:
            resolved.append((original_date, original_date))
    return sorted(set(resolved))


def _assignment_for_series(db: Session, series: TeamRecurringSeries, occurrence_index: int) -> int | None:
    strategy = _feature_key(series.assignment_strategy) or "fixed"
    if strategy == "fixed":
        return series.default_assignee_id
    if strategy != "round_robin":
        return None
    rotation = [int(item) for item in _safe_list(series.rotation_members) if str(item).isdigit()]
    if not rotation:
        return None
    generated_count = (
        db.query(TeamTask)
        .filter(TeamTask.workspace_id == series.workspace_id)
        .filter(TeamTask.recurrence_rule == f"series:{series.id}")
        .filter(TeamTask.deleted_at.is_(None))
        .count()
    )
    return rotation[(generated_count + occurrence_index) % len(rotation)]


def run_approval_escalation_job(db: Session) -> dict[str, Any]:
    summary = _job_summary("approval_escalation")
    now = _now_utc()
    rows = (
        db.query(TeamApproval)
        .join(TeamProjectSetting, TeamProjectSetting.project_id == TeamApproval.project_id)
        .filter(TeamApproval.status == "pending")
        .filter(TeamApproval.escalation_deadline.isnot(None))
        .filter(TeamApproval.escalation_deadline <= now)
        .filter(TeamProjectSetting.escalation_enabled.is_(True))
        .limit(200)
        .all()
    )
    for approval in rows:
        settings = db.query(TeamProjectSetting).filter(TeamProjectSetting.project_id == approval.project_id).first()
        interval = max(1, int(settings.reminder_interval_hours or 24)) if settings else 24
        bucket = int(now.timestamp() // (interval * 3600))
        job_key = f"approval-escalation:{approval.id}:{bucket}"
        approval.status = "escalated"
        db.add(approval)
        project = db.query(TeamProject).filter(TeamProject.id == approval.project_id).first()
        recipients = {approval.approver_id, project.owner_user_id if project else None}
        admin_ids = [
            row.user_id
            for row in db.query(TeamProjectMember)
            .filter(TeamProjectMember.project_id == approval.project_id)
            .filter(TeamProjectMember.role.in_(["owner", "admin"]))
            .all()
        ]
        recipients.update(admin_ids)
        notified = 0
        for user_id in [item for item in recipients if item]:
            if _notify_once(
                db,
                workspace_id=approval.workspace_id,
                company_id=approval.company_id,
                user_id=user_id,
                title="Approval escalated",
                message=f"Approval #{approval.id} has passed its escalation deadline.",
                category="approvals",
                action_url=f"/team/approvals?approval_id={approval.id}",
                job_key=f"{job_key}:u:{user_id}",
                metadata={"approval_id": approval.id},
            ):
                notified += 1
        _activity(
            db,
            workspace_id=approval.workspace_id,
            company_id=approval.company_id,
            user_id=approval.approver_id,
            feature_key="approvals",
            action="escalated",
            detail=f"Approval #{approval.id} escalated by automation.",
            project_id=approval.project_id,
            task_id=approval.task_id,
            metadata={"approval_id": approval.id, "notified": notified},
        )
        _bump(summary, "escalated")
        _bump(summary, "notifications", notified)
    db.commit()
    return summary


def run_recurring_task_generation_job(db: Session, *, lookahead_days: int = 14) -> dict[str, Any]:
    summary = _job_summary("recurring_task_generation")
    until_date = _today() + timedelta(days=max(1, lookahead_days))
    rows = (
        db.query(TeamRecurringSeries)
        .filter(TeamRecurringSeries.status == "active")
        .filter(TeamRecurringSeries.deleted_at.is_(None))
        .filter(or_(TeamRecurringSeries.end_date.is_(None), TeamRecurringSeries.end_date >= _today()))
        .limit(300)
        .all()
    )
    for series in rows:
        project = db.query(TeamProject).filter(TeamProject.id == series.project_id, TeamProject.deleted_at.is_(None)).first() if series.project_id else None
        if series.project_id and not project:
            _bump(summary, "skipped_missing_project")
            continue
        template = _safe_dict(series.task_template)
        created = 0
        duplicates = 0
        for index, (occurrence_date, original_date) in enumerate(_recurring_dates_with_originals(db, series, until_date=until_date)):
            if occurrence_date < _today():
                continue
            external_id = _recurring_task_external_id(series.id, original_date)
            duplicate = (
                db.query(TeamTask)
                .filter(TeamTask.workspace_id == series.workspace_id)
                .filter(TeamTask.external_id == external_id)
                .filter(TeamTask.deleted_at.is_(None))
                .first()
            )
            if duplicate:
                duplicates += 1
                continue
            due_offset = int(template.get("due_offset_days") or template.get("lead_days") or 0)
            due_date = occurrence_date + timedelta(days=due_offset)
            task = TeamTask(
                workspace_id=series.workspace_id,
                company_id=series.company_id or (project.client_id if project else None),
                client_id=series.company_id or (project.client_id if project else None),
                project_id=project.id if project else None,
                task_code=generate_team_task_code(db, workspace_id=series.workspace_id, company_id=series.company_id or (project.client_id if project else None)),
                title=_clean(template.get("task_name") or template.get("title") or series.title),
                name=_clean(template.get("task_name") or template.get("title") or series.title),
                description=_clean(template.get("description")) or series.description,
                assignee_id=_assignment_for_series(db, series, index),
                stage=_feature_key(template.get("stage") or "planned"),
                status=_feature_key(template.get("status") or "open"),
                priority=_feature_key(template.get("priority") or "medium"),
                start_date=occurrence_date,
                due_date=due_date,
                target_date=due_date,
                category=_clean(template.get("category")) or None,
                section=_clean(template.get("section")) or None,
                estimated_hours=float(template.get("estimated_hours")) if template.get("estimated_hours") not in (None, "") else None,
                tags=[_clean(item) for item in _safe_list(template.get("tags")) if _clean(item)],
                task_type="task",
                approval_status="pending" if template.get("requires_approval") else "not_required",
                recurrence_rule=f"series:{series.id}",
                external_id=external_id,
                notes=f"Generated by TEAM automation from recurring series #{series.id} for {original_date.isoformat()}",
                created_by=series.created_by,
                updated_by=series.updated_by or series.created_by,
            )
            db.add(task)
            db.flush()
            _activity(
                db,
                workspace_id=series.workspace_id,
                company_id=task.client_id,
                user_id=series.created_by,
                feature_key="recurring_tasks",
                action="generated",
                detail=f"Recurring task generated: {task.title} ({original_date.isoformat()})",
                project_id=task.project_id,
                task_id=task.id,
                metadata={"series_id": series.id, "occurrence_date": original_date.isoformat()},
            )
            if task.assignee_id:
                _notify_once(
                    db,
                    workspace_id=series.workspace_id,
                    company_id=task.client_id,
                    user_id=task.assignee_id,
                    title="Recurring task assigned",
                    message=f"{task.task_code or 'Task'} was generated from {series.title}.",
                    category="recurring_tasks",
                    action_url=f"/team/tasks/{task.id}",
                    job_key=f"recurring-generated:{series.id}:{original_date.isoformat()}:u:{task.assignee_id}",
                    metadata={"series_id": series.id, "task_id": task.id},
                )
            created += 1
        _bump(summary, "created_tasks", created)
        _bump(summary, "skipped_duplicates", duplicates)
    db.commit()
    return summary


def _reminder_offsets(template: dict[str, Any]) -> list[int]:
    raw = template.get("reminder_offsets") or template.get("reminder_offsets_days") or []
    if not isinstance(raw, list):
        raw = str(raw or "").split(",")
    offsets: list[int] = []
    for item in raw:
        try:
            offsets.append(max(0, int(item)))
        except (TypeError, ValueError):
            continue
    return sorted(set(offsets))


def run_recurring_reminder_job(db: Session) -> dict[str, Any]:
    summary = _job_summary("recurring_reminder")
    today = _today()
    series_rows = db.query(TeamRecurringSeries).filter(TeamRecurringSeries.deleted_at.is_(None)).all()
    series_map = {row.id: row for row in series_rows}
    tasks = (
        db.query(TeamTask)
        .filter(TeamTask.recurrence_rule.like("series:%"))
        .filter(TeamTask.due_date.isnot(None))
        .filter(TeamTask.deleted_at.is_(None))
        .filter(TeamTask.status.notin_(["closed", "done", "approved"]))
        .limit(500)
        .all()
    )
    for task in tasks:
        try:
            series_id = int(str(task.recurrence_rule or "").split(":", 1)[1])
        except (IndexError, ValueError):
            continue
        series = series_map.get(series_id)
        if not series:
            continue
        for offset in _reminder_offsets(_safe_dict(series.task_template)):
            if task.due_date - timedelta(days=offset) != today:
                continue
            if task.assignee_id and _notify_once(
                db,
                workspace_id=task.workspace_id,
                company_id=task.client_id,
                user_id=task.assignee_id,
                title="Recurring task reminder",
                message=f"{task.task_code or 'Task'} is due on {task.due_date.isoformat()}.",
                category="recurring_tasks",
                action_url=f"/team/tasks/{task.id}",
                job_key=f"recurring-reminder:{task.id}:{offset}:{today.isoformat()}",
                metadata={"task_id": task.id, "series_id": series.id, "offset_days": offset},
            ):
                _bump(summary, "notifications")
    db.commit()
    return summary


def run_recurring_auto_close_job(db: Session) -> dict[str, Any]:
    summary = _job_summary("recurring_auto_close")
    today = _today()
    series_rows = db.query(TeamRecurringSeries).filter(TeamRecurringSeries.deleted_at.is_(None)).all()
    for series in series_rows:
        template = _safe_dict(series.task_template)
        raw_days = template.get("auto_close_after_days")
        if raw_days in (None, "", False):
            continue
        try:
            days = max(0, int(raw_days))
        except (TypeError, ValueError):
            continue
        cutoff = today - timedelta(days=days)
        tasks = (
            db.query(TeamTask)
            .filter(TeamTask.workspace_id == series.workspace_id)
            .filter(TeamTask.recurrence_rule == f"series:{series.id}")
            .filter(TeamTask.due_date.isnot(None))
            .filter(TeamTask.due_date <= cutoff)
            .filter(TeamTask.deleted_at.is_(None))
            .filter(TeamTask.status.notin_(["closed", "done", "approved"]))
            .limit(200)
            .all()
        )
        for task in tasks:
            task.status = "closed"
            task.completed_at = _now_utc()
            db.add(task)
            _activity(
                db,
                workspace_id=task.workspace_id,
                company_id=task.client_id,
                user_id=task.assignee_id,
                feature_key="recurring_tasks",
                action="auto_closed",
                detail=f"Recurring task auto-closed after {days} day(s): {task.title}",
                project_id=task.project_id,
                task_id=task.id,
                metadata={"series_id": series.id, "auto_close_after_days": days},
            )
            _bump(summary, "closed_tasks")
    db.commit()
    return summary


def _checklist_due_dates(item: TeamChecklistItem, start: date, end: date) -> list[date]:
    effective_from = item.effective_from or start
    effective_to = item.effective_to or end
    window_start = max(start, effective_from)
    window_end = min(end, effective_to)
    if window_start > window_end:
        return []
    options = _safe_dict(item.schedule_options)
    frequency = _feature_key(item.frequency)
    dates: list[date] = []
    if frequency == "daily":
        cursor = window_start
        while cursor <= window_end:
            dates.append(cursor)
            cursor += timedelta(days=1)
    elif frequency == "weekly":
        weekdays = _weekday_tokens(options.get("weekdays") or options.get("days_of_week")) or {window_start.weekday()}
        cursor = window_start
        while cursor <= window_end:
            if cursor.weekday() in weekdays:
                dates.append(cursor)
            cursor += timedelta(days=1)
    else:
        days = _month_days(options.get("days") or options.get("day_of_month") or options.get("days_of_month")) or {min(28, effective_from.day)}
        cursor = date(window_start.year, window_start.month, 1)
        while cursor <= window_end:
            _, month_end = _month_bounds(cursor.year, cursor.month)
            for day_number in sorted(days):
                candidate = date(cursor.year, cursor.month, min(day_number, month_end.day))
                if window_start <= candidate <= window_end:
                    dates.append(candidate)
            cursor = _next_month_date(cursor, 1).replace(day=1)
    return sorted(set(dates))


def _is_checklist_exempt(db: Session, item: TeamChecklistItem, occurrence_date: date) -> bool:
    holiday = (
        db.query(TeamChecklistHoliday)
        .filter(TeamChecklistHoliday.workspace_id == item.workspace_id)
        .filter(TeamChecklistHoliday.client_id == item.client_id)
        .filter(TeamChecklistHoliday.holiday_date == occurrence_date)
        .first()
    )
    if holiday:
        return True
    if occurrence_date.weekday() >= 5:
        return (
            db.query(TeamChecklistHoliday)
            .filter(TeamChecklistHoliday.workspace_id == item.workspace_id)
            .filter(TeamChecklistHoliday.client_id == item.client_id)
            .filter(TeamChecklistHoliday.is_weekend_exemption.is_(True))
            .first()
            is not None
        )
    return False


def run_checklist_occurrence_generation_job(db: Session, *, lookahead_days: int = 14) -> dict[str, Any]:
    summary = _job_summary("checklist_occurrence_generation")
    start = _today()
    end = start + timedelta(days=max(1, lookahead_days))
    items = (
        db.query(TeamChecklistItem)
        .filter(TeamChecklistItem.status == "active")
        .filter(TeamChecklistItem.deleted_at.is_(None))
        .filter(or_(TeamChecklistItem.effective_to.is_(None), TeamChecklistItem.effective_to >= start))
        .limit(500)
        .all()
    )
    for item in items:
        dates = _checklist_due_dates(item, start, end)
        existing = {
            row.occurrence_date
            for row in db.query(TeamChecklistOccurrence)
            .filter(TeamChecklistOccurrence.checklist_item_id == item.id)
            .filter(TeamChecklistOccurrence.occurrence_date.in_(dates or [date(1900, 1, 1)]))
            .all()
        }
        for due_date in dates:
            if due_date in existing:
                _bump(summary, "skipped_duplicates")
                continue
            status = "exempt" if _is_checklist_exempt(db, item, due_date) else "pending"
            row = TeamChecklistOccurrence(
                checklist_item_id=item.id,
                client_id=item.client_id,
                occurrence_date=due_date,
                period_start_date=due_date,
                period_end_date=due_date,
                status=status,
                custom_field_values={},
            )
            db.add(row)
            _bump(summary, "created_occurrences")
            if status == "exempt":
                _bump(summary, "exempt_occurrences")
    db.commit()
    return summary


def run_checklist_missed_status_job(db: Session) -> dict[str, Any]:
    summary = _job_summary("checklist_missed_status")
    workspace_ids = [row.id for row in db.query(WorkspaceLicense.id).all()]
    enabled = {
        workspace_id
        for workspace_id in workspace_ids
        if bool(_settings(db, workspace_id, CHECKLIST_SETTINGS_KEY, DEFAULT_CHECKLIST_SETTINGS).get("auto_mark_missed"))
    }
    if not enabled:
        return summary
    rows = (
        db.query(TeamChecklistOccurrence)
        .join(TeamChecklistItem, TeamChecklistItem.id == TeamChecklistOccurrence.checklist_item_id)
        .filter(TeamChecklistItem.workspace_id.in_(enabled))
        .filter(TeamChecklistOccurrence.status == "pending")
        .filter(TeamChecklistOccurrence.occurrence_date < _today())
        .limit(500)
        .all()
    )
    for row in rows:
        row.status = "missed"
        db.add(row)
        _bump(summary, "missed")
    db.commit()
    return summary


def run_checklist_reminder_job(db: Session) -> dict[str, Any]:
    summary = _job_summary("checklist_reminder")
    today = _today()
    workspace_ids = [row.id for row in db.query(WorkspaceLicense.id).all()]
    for workspace_id in workspace_ids:
        settings = _settings(db, workspace_id, CHECKLIST_SETTINGS_KEY, DEFAULT_CHECKLIST_SETTINGS)
        send_daily = True
        send_weekly = WEEKDAY_NAME_TO_INDEX.get(_feature_key(settings.get("weekly_reminder_day")), 0) == today.weekday()
        send_monthly = int(settings.get("monthly_reminder_day") or 1) == today.day
        if not (send_daily or send_weekly or send_monthly):
            continue
        include_secondary = bool(settings.get("include_secondary_assignments"))
        occurrences = (
            db.query(TeamChecklistOccurrence)
            .join(TeamChecklistItem, TeamChecklistItem.id == TeamChecklistOccurrence.checklist_item_id)
            .filter(TeamChecklistItem.workspace_id == workspace_id)
            .filter(TeamChecklistOccurrence.status == "pending")
            .filter(TeamChecklistOccurrence.occurrence_date <= today)
            .limit(500)
            .all()
        )
        item_map = {row.id: row for row in db.query(TeamChecklistItem).filter(TeamChecklistItem.id.in_([item.checklist_item_id for item in occurrences] or [-1])).all()}
        for occurrence in occurrences:
            item = item_map.get(occurrence.checklist_item_id)
            if not item:
                continue
            assignment_query = (
                db.query(TeamChecklistAssignment)
                .filter(TeamChecklistAssignment.checklist_item_id == item.id)
                .filter(or_(TeamChecklistAssignment.assigned_from.is_(None), TeamChecklistAssignment.assigned_from <= occurrence.occurrence_date))
                .filter(or_(TeamChecklistAssignment.assigned_to.is_(None), TeamChecklistAssignment.assigned_to >= occurrence.occurrence_date))
            )
            if not include_secondary:
                assignment_query = assignment_query.filter(TeamChecklistAssignment.assignment_role == "primary")
            for assignment in assignment_query.all():
                if _notify_once(
                    db,
                    workspace_id=workspace_id,
                    company_id=item.company_id,
                    user_id=assignment.user_id,
                    title="Checklist reminder",
                    message=f"{item.title} is pending for {occurrence.occurrence_date.isoformat()}.",
                    category="client_checklist",
                    action_url="/team/checklist",
                    job_key=f"checklist-reminder:{occurrence.id}:{assignment.user_id}:{today.isoformat()}",
                    metadata={"occurrence_id": occurrence.id, "checklist_item_id": item.id},
                ):
                    _bump(summary, "notifications")
    db.commit()
    return summary


def run_notification_cleanup_job(db: Session, *, retention_days: int = 90) -> dict[str, Any]:
    summary = _job_summary("notification_cleanup")
    cutoff = _now_utc() - timedelta(days=max(1, retention_days))
    deleted = (
        db.query(TeamNotification)
        .filter(TeamNotification.is_read.is_(True))
        .filter(TeamNotification.read_at.isnot(None))
        .filter(TeamNotification.read_at < cutoff)
        .delete(synchronize_session=False)
    )
    db.commit()
    _bump(summary, "deleted_notifications", int(deleted or 0))
    return summary


TEAM_AUTOMATION_JOBS = {
    "approval_escalation": run_approval_escalation_job,
    "recurring_task_generation": run_recurring_task_generation_job,
    "recurring_reminder": run_recurring_reminder_job,
    "recurring_auto_close": run_recurring_auto_close_job,
    "checklist_occurrence_generation": run_checklist_occurrence_generation_job,
    "checklist_missed_status": run_checklist_missed_status_job,
    "checklist_reminder": run_checklist_reminder_job,
    "notification_cleanup": run_notification_cleanup_job,
}


def run_team_automation_job(job_name: str) -> dict[str, Any]:
    normalized = _feature_key(job_name)
    if normalized not in TEAM_AUTOMATION_JOBS:
        raise ValueError(f"Unknown TEAM automation job: {job_name}")
    db = SessionLocal()
    try:
        logger.info("TEAM automation job started: %s", normalized)
        summary = TEAM_AUTOMATION_JOBS[normalized](db)
        summary["finished_at"] = _now_utc().isoformat()
        logger.info("TEAM automation job finished: %s counts=%s", normalized, summary.get("counts"))
        return summary
    except Exception as exc:
        db.rollback()
        logger.exception("TEAM automation job failed: %s", normalized)
        return {"job": normalized, "status": "failed", "error": str(exc), "finished_at": _now_utc().isoformat()}
    finally:
        db.close()


def run_all_team_automation_jobs() -> dict[str, Any]:
    results = [run_team_automation_job(name) for name in TEAM_AUTOMATION_JOBS]
    status = "success" if all(item.get("status") == "success" for item in results) else "partial_failed"
    return {"status": status, "results": results}


def _scheduler_loop(interval_seconds: int) -> None:
    logger.info("TEAM automation scheduler loop started interval=%ss", interval_seconds)
    while not _scheduler_stop.wait(interval_seconds):
        try:
            run_all_team_automation_jobs()
        except Exception:
            logger.exception("TEAM automation scheduler cycle failed")
    logger.info("TEAM automation scheduler loop stopped")


def start_team_automation_scheduler(interval_seconds: int = 900) -> None:
    global _scheduler_thread
    if _scheduler_thread and _scheduler_thread.is_alive():
        return
    _scheduler_stop.clear()
    _scheduler_thread = threading.Thread(target=_scheduler_loop, args=(interval_seconds,), name="team-automation-scheduler", daemon=True)
    _scheduler_thread.start()


def stop_team_automation_scheduler() -> None:
    _scheduler_stop.set()

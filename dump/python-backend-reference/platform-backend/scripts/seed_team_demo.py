from __future__ import annotations

import argparse
import os
import secrets
import sys
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app.core.auth_utils import hash_password
from app.core.database import SessionLocal
from app.models.company import Company
from app.models.team import (
    TeamActivityLog,
    TeamApproval,
    TeamApprovalAuditLog,
    TeamAttachment,
    TeamChatMessage,
    TeamChatThread,
    TeamChatThreadMember,
    TeamChecklistAssignment,
    TeamChecklistHoliday,
    TeamChecklistItem,
    TeamChecklistOccurrence,
    TeamClient,
    TeamNotification,
    TeamProject,
    TeamProjectClient,
    TeamProjectMember,
    TeamProjectSetting,
    TeamRecurringException,
    TeamRecurringSeries,
    TeamSavedView,
    TeamShareLink,
    TeamTask,
    TeamTaskCollaborator,
    TeamTaskProjectLink,
)
from app.models.tenancy import WorkspaceLicense, WorkspaceUserAccess
from app.models.user import ROLE_USER, GlobalUser

DEMO_MARKER = "TEAM_DEMO_SEED"
DEFAULT_PASSWORD = "Demo@12345"
TEAM_FEATURES = [
    "dashboard",
    "projects",
    "tasks",
    "task_calendar",
    "approvals",
    "clients",
    "client_checklist",
    "recurring_tasks",
    "chat",
    "attachments",
    "notifications",
    "activity_log",
    "admin_analytics",
    "share_links",
    "team_settings",
    "saved_views",
    "global_search",
]


def now_utc() -> datetime:
    return datetime.now(timezone.utc)


def assert_safe_environment(force: bool) -> None:
    env = (os.getenv("EDOX_ENV") or os.getenv("APP_ENV") or os.getenv("ENVIRONMENT") or "local").strip().lower()
    database_url = (os.getenv("DATABASE_URL") or "").lower()
    confirmed = os.getenv("TEAM_DEMO_SEED_CONFIRM") == "YES"
    safe_env = env in {"local", "dev", "development", "test", "testing"}
    safe_db = any(token in database_url for token in ["localhost", "127.0.0.1", "sqlite", "dev", "test"])
    if force:
        return
    if not confirmed and not (safe_env and safe_db):
        raise SystemExit(
            "Refusing to seed TEAM demo data. Set EDOX_ENV=local/dev/test and use a local/test DATABASE_URL, "
            "or set TEAM_DEMO_SEED_CONFIRM=YES for an intentional non-production run."
        )


def clean(value: str) -> str:
    return value.strip().lower().replace(" ", "_").replace("-", "_")


def get_workspace(db, workspace_id: int | None, workspace_name: str | None) -> WorkspaceLicense:
    query = db.query(WorkspaceLicense)
    if workspace_id:
        workspace = query.filter(WorkspaceLicense.id == workspace_id).first()
    elif workspace_name:
        workspace = query.filter(WorkspaceLicense.license_name == workspace_name).first()
    else:
        workspace = query.order_by(WorkspaceLicense.id.asc()).first()
    if not workspace:
        raise SystemExit("No workspace/license found. Create a local test workspace before running this seeder.")
    return workspace


def upsert_user(db, email: str, full_name: str) -> GlobalUser:
    username = email.split("@", 1)[0].replace(".", "_")
    row = db.query(GlobalUser).filter(GlobalUser.email == email).first()
    if row:
        row.full_name = full_name
        row.is_active = True
        return row
    row = GlobalUser(
        username=username,
        email=email,
        full_name=full_name,
        role=ROLE_USER,
        is_active=True,
        password_hash=hash_password(DEFAULT_PASSWORD),
    )
    db.add(row)
    db.flush()
    return row


def ensure_workspace_access(db, workspace: WorkspaceLicense, users: list[GlobalUser]) -> None:
    for user in users:
        existing = (
            db.query(WorkspaceUserAccess)
            .filter(WorkspaceUserAccess.workspace_id == workspace.id, WorkspaceUserAccess.user_id == user.id)
            .first()
        )
        if existing:
            existing.is_active = True
        else:
            db.add(WorkspaceUserAccess(workspace_id=workspace.id, user_id=user.id, is_active=True))


def upsert_company(db, workspace: WorkspaceLicense, name: str, index: int) -> Company:
    row = (
        db.query(Company)
        .filter(Company.workspace_id == workspace.id, Company.display_name == name)
        .first()
    )
    pan = f"ABCDE{index:04d}A"[:10]
    if row is None:
        row = Company(
            workspace_id=workspace.id,
            display_name=name,
            tally_company_name=name,
            entity_code=f"TEAM-DEMO-{index:02d}",
            is_active=True,
            pan=pan,
            gstin=f"27{pan}1Z{index % 9}",
            notes=DEMO_MARKER,
        )
    row.is_active = True
    row.notes = DEMO_MARKER
    db.add(row)
    db.flush()
    return row


def upsert_team_client(db, workspace: WorkspaceLicense, company: Company, owner: GlobalUser, index: int) -> TeamClient:
    row = (
        db.query(TeamClient)
        .filter(TeamClient.workspace_id == workspace.id, TeamClient.client_name == company.display_name)
        .first()
    )
    if row is None:
        row = TeamClient(workspace_id=workspace.id, company_id=company.id, client_name=company.display_name)
    row.client_code = f"CL-DEMO-{index:03d}"
    row.legal_name = company.display_name
    row.email = f"accounts+{clean(company.display_name)}@example.com"
    row.phone = f"+91-90000-10{index:02d}"
    row.billing_address = f"{company.display_name}, Demo Business Park, Mumbai"
    row.payment_terms = "Net 30"
    row.client_group = "TEAM Demo"
    row.series_no = index
    row.tags = ["demo", "team"]
    row.owner_user_id = owner.id
    row.status = "active"
    row.notes = DEMO_MARKER
    row.deleted_at = None
    row.created_by = owner.id
    row.updated_by = owner.id
    db.add(row)
    db.flush()
    return row


def upsert_by_name(db, model, workspace_id: int, name_field: str, name: str, defaults: dict[str, Any]):
    row = db.query(model).filter(getattr(model, "workspace_id") == workspace_id, getattr(model, name_field) == name).first()
    if row is None:
        row = model(workspace_id=workspace_id, **{name_field: name})
    for key, value in defaults.items():
        setattr(row, key, value)
    db.add(row)
    db.flush()
    return row


def add_activity(db, workspace_id: int, user: GlobalUser, action: str, detail: str, *, feature: str, company_id=None, client_id=None, project_id=None, task_id=None) -> None:
    exists = (
        db.query(TeamActivityLog)
        .filter(TeamActivityLog.workspace_id == workspace_id, TeamActivityLog.detail == detail, TeamActivityLog.action == action)
        .first()
    )
    if exists:
        return
    db.add(
        TeamActivityLog(
            workspace_id=workspace_id,
            company_id=company_id,
            client_id=client_id,
            project_id=project_id,
            task_id=task_id,
            user_id=user.id,
            feature_key=feature,
            module=feature,
            action=action,
            detail=detail,
            description=detail,
            metadata_json={"seed": DEMO_MARKER},
            actor_name=user.full_name,
        )
    )


def main() -> None:
    parser = argparse.ArgumentParser(description="Seed local/dev/test TEAM demo data.")
    parser.add_argument("--workspace-id", type=int, default=None)
    parser.add_argument("--workspace-name", default=None)
    parser.add_argument("--force", action="store_true", help="Bypass environment safety check. Do not use for production.")
    args = parser.parse_args()

    assert_safe_environment(args.force)

    db = SessionLocal()
    try:
        workspace = get_workspace(db, args.workspace_id, args.workspace_name)
        today = date.today()

        owner = upsert_user(db, "team.owner@example.com", "TEAM Demo Owner")
        admin = upsert_user(db, "team.admin@example.com", "TEAM Demo Admin")
        member = upsert_user(db, "team.member@example.com", "TEAM Demo Member")
        reviewer = upsert_user(db, "team.reviewer@example.com", "TEAM Demo Reviewer")
        viewer = upsert_user(db, "team.viewer@example.com", "TEAM Demo Viewer")
        users = [owner, admin, member, reviewer, viewer]
        ensure_workspace_access(db, workspace, users)

        client_names = [
            "ABC Pharma Pvt Ltd",
            "Micro Animal Healthcare",
            "Sterling Labs",
            "Avantika Enterprises",
            "Internal Operations",
        ]
        companies = [upsert_company(db, workspace, name, index + 1) for index, name in enumerate(client_names)]
        clients = [upsert_team_client(db, workspace, company, owner, index + 1) for index, company in enumerate(companies)]

        project_specs = [
            ("GST Monthly Compliance", clients[0], "active", "high"),
            ("Payroll Processing", clients[1], "active", "medium"),
            ("Books Closure", clients[2], "active", "urgent"),
            ("Audit Support", clients[3], "on_hold", "high"),
            ("Client Follow-up", clients[0], "active", "medium"),
            ("Internal Automation", clients[4], "planned", "low"),
        ]
        projects: list[TeamProject] = []
        for index, (name, client, status, priority) in enumerate(project_specs, start=1):
            project = upsert_by_name(
                db,
                TeamProject,
                workspace.id,
                "name",
                name,
                {
                    "company_id": client.company_id,
                    "client_id": client.company_id,
                    "primary_client_id": client.id,
                    "code": f"PRJ-DEMO-{index:03d}",
                    "project_code": f"PRJ-DEMO-{index:03d}",
                    "project_name": name,
                    "description": f"{DEMO_MARKER}: {name} project seeded for TEAM QA.",
                    "status": status,
                    "priority": priority,
                    "owner_user_id": owner.id if index % 2 else admin.id,
                    "start_date": today - timedelta(days=10 + index),
                    "due_date": today + timedelta(days=index * 4),
                    "target_date": today + timedelta(days=index * 5),
                    "settings_json": {"seed": DEMO_MARKER},
                    "attachments_json": [],
                    "created_by": owner.id,
                    "updated_by": owner.id,
                    "archived_at": None,
                    "deleted_at": None,
                },
            )
            projects.append(project)
            if not db.query(TeamProjectClient).filter(TeamProjectClient.project_id == project.id, TeamProjectClient.client_id == client.id).first():
                db.add(TeamProjectClient(project_id=project.id, client_id=client.id, is_primary=True, role="primary"))
            for user, role in [(owner, "owner"), (admin, "admin"), (member, "member"), (reviewer, "viewer")]:
                if not db.query(TeamProjectMember).filter(TeamProjectMember.project_id == project.id, TeamProjectMember.user_id == user.id).first():
                    db.add(TeamProjectMember(project_id=project.id, user_id=user.id, role=role))
            setting = db.query(TeamProjectSetting).filter(TeamProjectSetting.project_id == project.id).first()
            if setting is None:
                setting = TeamProjectSetting(project_id=project.id)
            setting.require_rejection_reason = index % 2 == 0
            setting.escalation_enabled = True
            setting.escalation_hours = 24
            setting.reminder_interval_hours = 8
            setting.members_can_create_tasks = True
            db.add(setting)

        stage_statuses = [
            ("Planned GST data request", "planned", "open", "low", today - timedelta(days=3), today + timedelta(days=2)),
            ("Prepare GSTR-3B workings", "in_process", "in_progress", "medium", today, today + timedelta(days=3)),
            ("Review payroll inputs", "completed", "pending_approval", "high", today + timedelta(days=1), today + timedelta(days=4)),
            ("Resolve audit query pack", "on_hold", "blocked", "urgent", today + timedelta(days=2), today + timedelta(days=5)),
            ("Books closure signoff", "completed", "approved", "high", today - timedelta(days=8), today - timedelta(days=1)),
            ("Client follow-up calls", "planned", "rejected", "medium", today + timedelta(days=5), today + timedelta(days=9)),
            ("Automation script review", "in_process", "closed", "low", today + timedelta(days=12), today + timedelta(days=30)),
            ("Dropped legacy import cleanup", "dropped", "closed", "low", today + timedelta(days=30), today + timedelta(days=40)),
        ]
        tasks: list[TeamTask] = []
        for index, (title, stage, status, priority, due, target) in enumerate(stage_statuses, start=1):
            project = projects[(index - 1) % len(projects)]
            client = clients[(index - 1) % len(clients)]
            task = (
                db.query(TeamTask)
                .filter(TeamTask.workspace_id == workspace.id, TeamTask.task_code == f"TSK-DEMO-{index:03d}")
                .first()
            )
            if task is None:
                task = TeamTask(workspace_id=workspace.id, task_code=f"TSK-DEMO-{index:03d}")
            task.company_id = client.company_id
            task.client_id = client.company_id
            task.project_id = project.id
            task.title = title
            task.name = title
            task.description = f"{DEMO_MARKER}: {title}"
            task.assignee_id = users[index % len(users)].id
            task.assignee_name = users[index % len(users)].full_name
            task.stage = stage
            task.status = status
            task.priority = priority
            task.due_date = due
            task.target_date = target
            task.start_date = today - timedelta(days=index)
            task.category = ["Compliance", "Payroll", "Closure", "Audit"][index % 4]
            task.section = ["Preparation", "Review", "Filing", "Follow-up"][index % 4]
            task.estimated_hours = 2 + index
            task.actual_hours = index if status in {"approved", "closed"} else None
            task.completion_percentage = 100 if status in {"approved", "closed"} else min(90, index * 12)
            task.tags = ["demo", stage, priority]
            task.external_id = f"TEAM-DEMO-TASK-{index:03d}"
            task.notes = DEMO_MARKER
            task.task_type = "task"
            task.approval_status = "pending" if status == "pending_approval" else ("approved" if status == "approved" else "not_required")
            task.created_by = owner.id
            task.updated_by = admin.id
            task.deleted_at = None
            db.add(task)
            db.flush()
            tasks.append(task)
            if not db.query(TeamTaskCollaborator).filter(TeamTaskCollaborator.task_id == task.id, TeamTaskCollaborator.user_id == reviewer.id).first():
                db.add(TeamTaskCollaborator(task_id=task.id, user_id=reviewer.id))
            if not db.query(TeamTaskProjectLink).filter(TeamTaskProjectLink.task_id == task.id, TeamTaskProjectLink.project_id == project.id).first():
                db.add(TeamTaskProjectLink(task_id=task.id, project_id=project.id))

        approval_specs = [
            ("pending", tasks[2], "Pending approval for completed payroll review", None, None, today + timedelta(hours=12)),
            ("approved", tasks[4], "Approved books closure signoff", owner.id, now_utc() - timedelta(days=1), None),
            ("rejected", tasks[5], "Rejected follow-up due to missing support", admin.id, now_utc() - timedelta(hours=8), None),
            ("escalated", tasks[0], "Escalated overdue GST data request", None, None, now_utc() - timedelta(hours=4)),
        ]
        for index, (status, task, reason, reviewed_by, reviewed_at, deadline) in enumerate(approval_specs, start=1):
            approval = db.query(TeamApproval).filter(TeamApproval.workspace_id == workspace.id, TeamApproval.reason == reason).first()
            if approval is None:
                approval = TeamApproval(workspace_id=workspace.id, reason=reason)
            approval.company_id = task.client_id
            approval.task_id = task.id
            approval.project_id = task.project_id
            approval.client_id = clients[(index - 1) % len(clients)].id
            approval.requester_id = member.id
            approval.approver_id = reviewer.id
            approval.approval_type = "task_completion"
            approval.status = status
            approval.reviewed_by = reviewed_by
            approval.reviewed_at = reviewed_at
            approval.rejection_reason = "Insufficient support attached" if status == "rejected" else None
            approval.review_notes = f"{DEMO_MARKER} approval {status}"
            approval.escalation_deadline = deadline
            db.add(approval)
            db.flush()
            if not db.query(TeamApprovalAuditLog).filter(TeamApprovalAuditLog.approval_id == approval.id, TeamApprovalAuditLog.action == status).first():
                db.add(TeamApprovalAuditLog(approval_id=approval.id, action=status, old_status="pending", new_status=status, performed_by=reviewed_by or reviewer.id, comments=reason))

        checklist_items = [
            ("Daily bank balance confirmation", "daily", True, {"fields": [{"name": "Balance", "type": "number", "required": True}]}),
            ("Weekly payroll input checklist", "weekly", False, {"weekdays": ["friday"]}),
            ("Monthly GST filing checklist", "monthly", True, {"day_of_month": 20}),
        ]
        for index, (title, frequency, remarks_required, custom_fields) in enumerate(checklist_items, start=1):
            item = db.query(TeamChecklistItem).filter(TeamChecklistItem.workspace_id == workspace.id, TeamChecklistItem.title == title).first()
            if item is None:
                item = TeamChecklistItem(workspace_id=workspace.id, title=title)
            item.company_id = clients[index - 1].company_id
            item.client_id = clients[index - 1].id
            item.description = f"{DEMO_MARKER}: {title}"
            item.category = ["Daily Controls", "Payroll", "GST"][index - 1]
            item.frequency = frequency
            item.effective_from = today - timedelta(days=45)
            item.effective_to = None
            item.completion_rule = "all" if index != 2 else "any"
            item.remarks_required = remarks_required
            item.schedule_options = custom_fields
            item.custom_fields = custom_fields
            item.status = "active"
            item.created_by = owner.id
            item.updated_by = admin.id
            item.deleted_at = None
            db.add(item)
            db.flush()
            for assigned_user, role in [(member, "primary"), (reviewer, "secondary")]:
                if not db.query(TeamChecklistAssignment).filter(TeamChecklistAssignment.checklist_item_id == item.id, TeamChecklistAssignment.user_id == assigned_user.id).first():
                    db.add(TeamChecklistAssignment(checklist_item_id=item.id, user_id=assigned_user.id, assignment_role=role, assigned_from=today - timedelta(days=30)))
            occurrence_statuses = ["pending", "confirmed", "missed", "late_confirmed", "exempt"]
            for offset, occ_status in enumerate(occurrence_statuses):
                occurrence_date = today - timedelta(days=offset)
                occurrence = (
                    db.query(TeamChecklistOccurrence)
                    .filter(TeamChecklistOccurrence.checklist_item_id == item.id, TeamChecklistOccurrence.occurrence_date == occurrence_date)
                    .first()
                )
                if occurrence is None:
                    occurrence = TeamChecklistOccurrence(checklist_item_id=item.id, occurrence_date=occurrence_date)
                occurrence.client_id = item.client_id
                occurrence.period_start_date = occurrence_date
                occurrence.period_end_date = occurrence_date
                occurrence.status = occ_status
                occurrence.confirmed_by = member.id if occ_status in {"confirmed", "late_confirmed"} else None
                occurrence.confirmed_at = now_utc() - timedelta(hours=offset) if occurrence.confirmed_by else None
                occurrence.remarks = f"{DEMO_MARKER} {occ_status}" if occ_status != "pending" else None
                occurrence.custom_field_values = {"Balance": 125000 + offset} if index == 1 else {"seed": DEMO_MARKER}
                occurrence.is_late_confirm = occ_status == "late_confirmed"
                occurrence.late_confirm_reason = "Demo late confirmation reason" if occ_status == "late_confirmed" else None
                db.add(occurrence)
            holiday = db.query(TeamChecklistHoliday).filter(TeamChecklistHoliday.workspace_id == workspace.id, TeamChecklistHoliday.client_id == item.client_id, TeamChecklistHoliday.holiday_date == today + timedelta(days=7)).first()
            if holiday is None:
                db.add(TeamChecklistHoliday(workspace_id=workspace.id, company_id=item.company_id, client_id=item.client_id, holiday_date=today + timedelta(days=7), holiday_name="Demo Client Holiday", description=DEMO_MARKER, is_weekend_exemption=True, created_by=owner.id))

        recurring_specs = [
            ("Daily recurring task", "daily", "active"),
            ("Weekly recurring task", "weekly", "active"),
            ("Monthly recurring task", "monthly", "active"),
            ("Paused recurring task", "weekly", "paused"),
        ]
        for index, (title, frequency, status) in enumerate(recurring_specs, start=1):
            series = db.query(TeamRecurringSeries).filter(TeamRecurringSeries.workspace_id == workspace.id, TeamRecurringSeries.title == title).first()
            if series is None:
                series = TeamRecurringSeries(workspace_id=workspace.id, title=title)
            project = projects[index % len(projects)]
            client = clients[index % len(clients)]
            series.company_id = client.company_id
            series.project_id = project.id
            series.client_id = client.id
            series.description = f"{DEMO_MARKER}: {title}"
            series.recurrence_rule = {"frequency": frequency, "interval": 1, "weekdays": ["monday", "friday"], "day_of_month": 15}
            series.start_date = today - timedelta(days=10)
            series.end_date = today + timedelta(days=90)
            series.timezone = "Asia/Kolkata"
            series.assignment_strategy = "round_robin" if index == 2 else "fixed"
            series.default_assignee_id = member.id
            series.rotation_members = [member.id, reviewer.id, admin.id]
            series.task_template = {"title": f"Generated {title}", "priority": "medium", "stage": "planned", "status": "open", "due_offset_days": 2}
            series.status = status
            series.created_by = owner.id
            series.updated_by = admin.id
            series.deleted_at = None
            db.add(series)
            db.flush()
            if index == 2 and not db.query(TeamRecurringException).filter(TeamRecurringException.series_id == series.id, TeamRecurringException.exception_type == "skip").first():
                db.add(TeamRecurringException(series_id=series.id, original_date=today + timedelta(days=7), exception_type="skip", reason="Demo skipped occurrence", created_by=owner.id))
            if index == 3 and not db.query(TeamRecurringException).filter(TeamRecurringException.series_id == series.id, TeamRecurringException.exception_type == "move").first():
                db.add(TeamRecurringException(series_id=series.id, original_date=today + timedelta(days=15), new_date=today + timedelta(days=18), exception_type="move", reason="Demo moved occurrence", created_by=owner.id))

        dm = db.query(TeamChatThread).filter(TeamChatThread.workspace_id == workspace.id, TeamChatThread.thread_type == "dm", TeamChatThread.name == "Demo DM").first()
        if dm is None:
            dm = TeamChatThread(workspace_id=workspace.id, company_id=clients[0].company_id, thread_type="dm", name="Demo DM", created_by=owner.id)
            db.add(dm)
            db.flush()
        group = db.query(TeamChatThread).filter(TeamChatThread.workspace_id == workspace.id, TeamChatThread.thread_type == "group", TeamChatThread.name == "TEAM Demo Group").first()
        if group is None:
            group = TeamChatThread(workspace_id=workspace.id, company_id=clients[1].company_id, thread_type="group", name="TEAM Demo Group", created_by=admin.id)
            db.add(group)
            db.flush()
        for thread, members in [(dm, [(owner, "admin"), (member, "member")]), (group, [(owner, "admin"), (admin, "admin"), (member, "member"), (reviewer, "member")])]:
            for member_user, role in members:
                if not db.query(TeamChatThreadMember).filter(TeamChatThreadMember.thread_id == thread.id, TeamChatThreadMember.user_id == member_user.id).first():
                    db.add(TeamChatThreadMember(thread_id=thread.id, user_id=member_user.id, role=role))
            if not db.query(TeamChatMessage).filter(TeamChatMessage.thread_id == thread.id, TeamChatMessage.message.like(f"%{DEMO_MARKER}%")).first():
                db.add(TeamChatMessage(workspace_id=workspace.id, company_id=thread.company_id, client_id=thread.company_id, thread_id=thread.id, sender_id=owner.id, author_name=owner.full_name, message=f"{DEMO_MARKER}: Please review @{reviewer.full_name} task status for this week.", content=f"{DEMO_MARKER}: Please review task status.", mentions=[reviewer.id]))
                db.add(TeamChatMessage(workspace_id=workspace.id, company_id=thread.company_id, client_id=thread.company_id, thread_id=thread.id, sender_id=member.id, author_name=member.full_name, message=f"{DEMO_MARKER}: Acknowledged, updating the checklist and approvals.", content=f"{DEMO_MARKER}: Acknowledged.", mentions=[owner.id]))

        attachment_entities = [("task", tasks[0].id, tasks[0].client_id), ("project", projects[0].id, projects[0].client_id), ("client", clients[0].id, clients[0].company_id)]
        for entity_type, entity_id, company_id in attachment_entities:
            if not db.query(TeamAttachment).filter(TeamAttachment.workspace_id == workspace.id, TeamAttachment.entity_type == entity_type, TeamAttachment.entity_id == entity_id, TeamAttachment.original_file_name == f"{entity_type}_demo_attachment.txt").first():
                db.add(TeamAttachment(workspace_id=workspace.id, company_id=company_id, entity_type=entity_type, entity_id=entity_id, original_file_name=f"{entity_type}_demo_attachment.txt", stored_file_name=f"{entity_type}_demo_attachment.txt", file_path=f"demo://{entity_type}/{entity_id}", mime_type="text/plain", file_size=128, uploaded_by=owner.id, description=DEMO_MARKER))

        share_specs = [
            ("Open task snapshot", "open", None, "active", None),
            ("Password protected task snapshot", "password", "demo-password-hash", "active", None),
            ("Expired task snapshot", "open", None, "expired", now_utc() - timedelta(days=1)),
            ("Revoked task snapshot", "open", None, "revoked", now_utc() + timedelta(days=7)),
        ]
        for index, (label, protection, password_hash, status, expiry) in enumerate(share_specs, start=1):
            link = db.query(TeamShareLink).filter(TeamShareLink.workspace_id == workspace.id, TeamShareLink.slug == f"team-demo-{index}").first()
            if link is None:
                link = TeamShareLink(workspace_id=workspace.id, token=secrets.token_urlsafe(24), slug=f"team-demo-{index}")
            link.company_id = clients[0].company_id
            link.client_id = clients[0].company_id
            link.feature_key = "tasks"
            link.label = label
            link.name = label
            link.target_path = "/team/share"
            link.status = status
            link.task_ids = [task.id for task in tasks[:4]]
            link.allowed_columns = ["task_code", "title", "project", "client", "status", "priority", "due_date"]
            link.protection = protection
            link.password_hash = password_hash
            link.expires_at = expiry
            link.revoked_at = now_utc() if status == "revoked" else None
            link.created_by = str(owner.id)
            link.view_count = index
            link.last_accessed_at = now_utc() - timedelta(hours=index)
            db.add(link)

        notifications = [
            (member, "Task assigned", "You have been assigned demo TEAM tasks.", "task", "/team/tasks"),
            (reviewer, "Approval pending", "A demo approval is waiting for review.", "approval", "/team/approvals"),
            (member, "Checklist reminder", "Daily bank balance confirmation is due.", "checklist", "/team/checklist"),
            (reviewer, "Chat mention", "You were mentioned in TEAM Demo Group.", "chat", "/team/chat"),
        ]
        for recipient, title, message, category, url in notifications:
            if not db.query(TeamNotification).filter(TeamNotification.workspace_id == workspace.id, TeamNotification.user_id == recipient.id, TeamNotification.title == title).first():
                db.add(TeamNotification(workspace_id=workspace.id, company_id=clients[0].company_id, client_id=clients[0].company_id, user_id=recipient.id, title=title, message=f"{DEMO_MARKER}: {message}", category=category, type=category, action_url=url, is_read=False, metadata_json={"seed": DEMO_MARKER}))

        for project in projects:
            add_activity(db, workspace.id, owner, "project_seeded", f"{DEMO_MARKER}: Project {project.name} seeded.", feature="projects", company_id=project.client_id, client_id=project.client_id, project_id=project.id)
        for task in tasks[:5]:
            add_activity(db, workspace.id, member, "task_updated", f"{DEMO_MARKER}: Task {task.task_code} moved to {task.status}.", feature="tasks", company_id=task.client_id, client_id=task.client_id, project_id=task.project_id, task_id=task.id)
        add_activity(db, workspace.id, reviewer, "approval_reviewed", f"{DEMO_MARKER}: Approval workflow exercised.", feature="approvals", company_id=clients[0].company_id, client_id=clients[0].company_id, project_id=projects[0].id, task_id=tasks[0].id)
        add_activity(db, workspace.id, member, "checklist_confirmed", f"{DEMO_MARKER}: Checklist occurrence confirmed.", feature="client_checklist", company_id=clients[0].company_id, client_id=clients[0].company_id)

        default_view = db.query(TeamSavedView).filter(TeamSavedView.workspace_id == workspace.id, TeamSavedView.name == "Demo Open Tasks").first()
        if default_view is None:
            default_view = TeamSavedView(workspace_id=workspace.id, name="Demo Open Tasks")
        default_view.company_id = clients[0].company_id
        default_view.client_id = clients[0].company_id
        default_view.feature_key = "tasks"
        default_view.view_name = "Demo Open Tasks"
        default_view.module = "tasks"
        default_view.filters_json = {"status": "open", "seed": DEMO_MARKER}
        default_view.filters = {"status": "open", "seed": DEMO_MARKER}
        default_view.sorting = {"sort_by": "due_date", "direction": "asc"}
        default_view.grouping = {"group_by": "project"}
        default_view.columns_json = ["task_code", "title", "status", "priority", "due_date"]
        default_view.is_default = True
        default_view.user_id = owner.id
        default_view.created_by = str(owner.id)
        db.add(default_view)

        db.commit()
        print("TEAM demo seed complete.")
        print(f"Workspace: {workspace.license_name} (id={workspace.id})")
        print("Demo logins:")
        for demo_user in users:
            print(f"  {demo_user.email} / {DEFAULT_PASSWORD}")
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


if __name__ == "__main__":
    main()

# EDOX TEAM Module Final Handover

## 1. What Was Implemented

The TEAM module was implemented as a licensed top-level EDOX module for workspace/entity-scoped collaboration and work management. It follows the existing EDOX navigation, cards, tables, buttons, modals, chips, toast/error handling, access-denied screens, and frontend routing style.

Implemented capabilities include:

- TEAM dashboard with metrics, workload summaries, recent activity, and drilldowns.
- Client-wise TEAM client management.
- Project management with client linking, members, project settings, approvers, archive/unarchive, and ownership transfer.
- Task management with table/list/board-style handling, filters, grouping, bulk updates, task detail, collaborators, project links, attachments, approvals, and client inheritance from project primary client.
- Calendar month/week/day views with due/target mode, date dialog, task click-through, and drag/drop rescheduling.
- Approvals list/detail/actions with approve, reject, comments, audit trail, project approvers, escalation fields, activity, and notifications.
- Client checklist with setup, assignments, monthly grid, focus/today views, confirmation, late confirmation, holidays, categories, settings, reports, and exports.
- Recurring tasks with series CRUD, recurrence builder data, preview, generate now, pause/resume/delete, exceptions, audit, reminders, and auto-close job support.
- Chat with DM/group threads, members, messages, unread counts, mentions, search, and optional attachment integration.
- Notifications with unread count, mark read, mark all read, delete, clear read, and preferences.
- Activity log with filters and related-item navigation.
- Reusable TEAM attachments component and attachments management page.
- Share links with selected columns, password protection, expiry, revoke, public snapshot view, and restricted-column protection.
- Saved views for TEAM lists/reports.
- TEAM global search and recent items.
- Admin analytics with overview, projects, team members, tasks, approvals, clients, checklist, drilldowns, and exports.
- TEAM documentation, permission matrix, demo seed documentation, security/performance hardening, and UI consistency pass.

## 2. Screens Added

Frontend TEAM screens live under `platform/frontend/src/modules/team/pages`.

- `/team/dashboard`
- `/team/clients`
- `/team/projects`
- `/team/projects/:projectId`
- `/team/tasks`
- `/team/tasks/:taskId`
- `/team/calendar`
- `/team/approvals`
- `/team/checklist`
- `/team/recurring`
- `/team/chat`
- `/team/attachments`
- `/team/share-links`
- `/team/share/:slug`
- `/team/notifications`
- `/team/activity`
- `/team/admin`
- `/team/settings`
- `/team/dashboard/saved-views`
- `/team/dashboard/search`

The legacy `/module/team/*` route redirects into the new `/team/*` route pattern.

## 3. Backend APIs Added

Private APIs are mounted under `/api/team` and protected by the existing EDOX route permission dependency. Public share APIs are mounted separately under `/public/team`.

Primary API groups:

- Health and options: `/api/team/health`, `/api/team/client-options`, `/api/team/clients/dropdown`
- Dashboard: `/api/team/dashboard`
- Clients: `/api/team/clients`, `/api/team/clients/{client_record_id}`, status/delete/detail routes
- Projects: `/api/team/projects`, `/api/team/projects/{project_id}`, members, clients, primary client, settings, ownership transfer, approvers
- Tasks: `/api/team/tasks`, `/api/team/tasks/{task_id}`, bulk update, archive, collaborators, project links, calendar, reschedule
- Calendar: `/api/team/calendar`, `/api/team/tasks/calendar`
- Approvals: `/api/team/approvals`, detail, approve, reject, comments, audit logs, counts
- Checklist: `/api/team/checklist/*`, items, assignments, monthly grid, focus/today, confirm, late confirm, holidays, categories, settings, reports, CSV/PDF export
- Recurring: `/api/team/recurring/*`, series, preview, generate, pause/resume, exceptions, audit
- Chat: `/api/team/chat/*`, threads, DM/group, members, messages, unread, search, mentionables
- Attachments: `/api/team/attachments/*`, upload, list, entity list, download, delete
- Share links: `/api/team/share-links`, detail, revoke, expiry
- Saved views: `/api/team/saved-views`, update, delete, default
- Notifications: `/api/team/notifications/*`, unread count, mark all read, preferences
- Activity: `/api/team/activity`
- Admin analytics: `/api/team/analytics`, `/api/team/analytics/export/csv`
- Search: `/api/team/search`, `/api/team/search/recent-items`
- Settings: `/api/team/settings`
- Automation manual trigger: `/api/team/automation/run`
- Public share: `/public/team/share/{slug}/meta`, `/unlock`, `/tasks`

Implementation file: `platform/backend/app/api/team.py`.

## 4. Database Tables Added

TEAM schema is defined in `platform/backend/app/models/team.py` and startup-safe SQL in `platform/backend/app/main.py`.

Tables:

- `team_clients`
- `team_projects`
- `team_project_clients`
- `team_project_members`
- `team_project_settings`
- `team_tasks`
- `team_task_project_links`
- `team_task_collaborators`
- `team_approvals`
- `team_approval_audit_logs`
- `team_activity_logs`
- `team_notifications`
- `team_checklist_items`
- `team_checklist_assignments`
- `team_checklist_occurrences`
- `team_checklist_holidays`
- `team_recurring_series`
- `team_recurring_exceptions`
- `team_chat_threads`
- `team_chat_messages`
- `team_chat_thread_members`
- `team_attachments`
- `team_share_links`
- `team_saved_views`

Schema startup SQL uses `CREATE TABLE IF NOT EXISTS`, `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`, guarded constraints where needed, and `CREATE INDEX IF NOT EXISTS`.

## 5. Master Admin License Changes

TEAM is registered as a top-level licensed module using the existing Master Admin license and user assignment pattern.

Behavior:

- TEAM appears only when the selected workspace/license includes the TEAM module.
- TEAM internal features appear only when assigned to the user through the existing EDOX feature access mechanism.
- Manual restricted URLs render the EDOX-style TEAM access-denied screen and backend APIs return clean `403` errors.
- Admin assignment is feature-aware and does not override existing EDOX module permissions.

Relevant frontend access files:

- `platform/frontend/src/modules/team/permissions.ts`
- `platform/frontend/src/modules/team/components/TeamPermissionGate.tsx`
- `platform/frontend/src/modules/team/components/TeamAccessDenied.tsx`

Relevant backend access file:

- `platform/backend/app/core/team_permissions.py`

## 6. Permission Model

TEAM permissions layer checks all three gates:

- Master Admin license must allow the TEAM module.
- Admin/user assignment must include the TEAM feature.
- Role/context permission must allow the requested action.

Supported TEAM role contexts:

- Workspace/Entity Owner
- Workspace/Entity Admin
- Project Owner
- Project Admin
- Project Member
- Project Viewer
- Checklist Admin
- Checklist Assignee
- Chat Thread Admin
- Chat Member
- Normal User
- Public Share Viewer

Backend enforcement is mandatory and implemented through TEAM permission helpers and API-level checks. Frontend hiding is treated only as UX.

Permission documentation:

- `dump/docs/04-team-history/team-permission-matrix.md`
- `dump/docs/04-team-history/TEAM_MODULE_DOCUMENTATION.md`

Permission tests:

- `platform/backend/tests/test_team_permissions.py`

## 7. Client Dropdown Behavior

TEAM has a dedicated client selector that does not replace or interfere with the existing EDOX entity/workspace selector.

Behavior:

- Shows `All Clients` plus active TEAM clients.
- Persists the selected TEAM client in TEAM selection state.
- Applies `client_id` filters on relevant TEAM pages.
- Hidden on Chat unless client linkage is needed.
- Deleted/inactive clients are excluded from the dropdown.
- Client filter is sent to backend APIs where supported; backend also scopes records to the selected workspace/entity.

Implementation:

- `platform/frontend/src/modules/team/components/TeamClientSelector.tsx`
- `platform/frontend/src/modules/team/teamSelection.ts`
- Backend endpoints: `/api/team/client-options`, `/api/team/clients/dropdown`

## 8. Background Jobs

TEAM automation jobs live in `platform/backend/app/services/team_automation.py`.

Registered jobs:

- Approval escalation
- Recurring task generation
- Recurring reminders
- Recurring auto-close
- Checklist occurrence generation
- Checklist missed status marking
- Checklist reminders
- Notification cleanup

Scheduler behavior:

- Registered on backend startup in `platform/backend/app/main.py`.
- Controlled by `TEAM_AUTOMATION_ENABLED`.
- Runs at `TEAM_AUTOMATION_INTERVAL_SECONDS`.
- Jobs are designed to be idempotent and avoid duplicate checklist/recurring generation and duplicate reminders.
- Manual trigger is available for development/testing through `/api/team/automation/run`.

## 9. Reports And Exports

Reports implemented:

- Checklist monthly summary
- Checklist detailed log
- Checklist item performance
- Checklist user performance
- Admin analytics overview
- Project analytics
- Team member analytics
- Task analytics
- Approval analytics
- Client analytics
- Checklist analytics

Exports implemented using the existing EDOX export style:

- Clients CSV/Excel
- Projects CSV/Excel
- Tasks CSV/Excel
- Approvals CSV/Excel
- Checklist Reports CSV/Excel
- Checklist PDF endpoint retained where supported
- Admin Analytics CSV/Excel

Import support was intentionally not added because existing import patterns are feature-specific and do not provide a safe reusable TEAM transaction plus downloadable row-error-report workflow.

## 10. Security Checks Completed

Security hardening completed for TEAM-related APIs, public share, uploads, permissions, and frontend exposure.

Checks/fixes covered:

- Private TEAM APIs require authentication through the existing protected API router dependency.
- TEAM APIs validate workspace/entity scope.
- TEAM APIs enforce license, feature assignment, and action permissions.
- ID-based routes check record ownership/scope for clients, projects, tasks, approvals, checklist rows, recurring series, chat threads, attachments, share links, notifications, and saved views.
- Public share APIs expose only selected columns and block expired/revoked links.
- Password-protected public share links use hashed password verification and do not return password hashes.
- Restricted share columns are admin-only internally and never leaked publicly unless explicitly allowed by rules.
- Attachment upload validates file count, file size, extension/MIME, access, and safe storage paths.
- Attachment download/delete checks access; deletion is soft delete.
- SQL queries use SQLAlchemy/parameterized patterns.
- User-facing frontend error handling sanitizes backend errors and avoids raw stack traces.
- Permission-sensitive actions create activity/audit records where useful.

## 11. Performance Checks Completed

Performance pass covered:

- TEAM indexes added/verified for workspace/entity, client, project, task, assignee, status, stage, priority, due/target dates, created timestamps, checklist occurrence dates, notification user/read status, activity module/date, and chat thread/message access.
- List-style APIs support pagination/filtering patterns where practical.
- Dashboard and analytics use grouped/aggregate backend data instead of frontend-only large-data processing.
- Checklist monthly grid fetches selected month/date range rather than all historical data.
- Chat messages are loaded by thread and support paged/limited retrieval patterns.
- Frontend TEAM pages include loading states, empty states, debounced search patterns where used, and lazy-loaded route components.

## 12. Existing EDOX Modules Regression Status

TEAM was integrated without changing the existing EDOX visual theme or replacing shared access patterns.

Regression scope reviewed:

- Admin
- External Connectors
- Compliance
- GST Portal
- Finance Reporting
- Books Closure
- Tracker
- Books
- Income Tax
- Payroll

Status:

- TEAM routes are namespaced under `/team` and `/api/team`.
- Public share routes are namespaced under `/team/share/:slug` and `/public/team`.
- TEAM client selector is separate from the EDOX entity selector.
- TEAM permissions are isolated in TEAM helpers and do not override existing module permissions.
- TEAM schema is additive and does not drop/rename existing EDOX tables.
- TEAM styles reuse existing EDOX/Tailwind component classes and do not add a new design system.

Frontend build was run successfully after TEAM integration and final export additions.

## 13. Known Limitations

- TEAM bulk imports are deferred. Existing import patterns are not reusable enough to safely support transactional TEAM imports with downloadable row-level error reports.
- Public share is snapshot-style and intentionally does not expose full internal app behavior.
- PDF export is only available where backend support exists; CSV/Excel are the reliable export formats.
- Chat attachment support depends on the TEAM attachments feature being enabled.
- Background jobs run in the backend process scheduler; for horizontally scaled production, use a single scheduler instance or external job runner to avoid duplicated scheduler workers.
- Recurrence behavior supports the implemented daily/weekly/monthly/yearly rule fields, but very advanced RRULE edge cases should be validated before enterprise rollout.

## 14. Pending Improvements

- Add a reusable import framework for TEAM with transaction handling, duplicate policies, preview, and downloadable row-error reports.
- Add deeper automated end-to-end coverage for all TEAM workflows.
- Add production-grade external scheduler/worker support if the deployment uses multiple backend replicas.
- Add richer PDF exports if a shared EDOX PDF export framework is standardized.
- Add attachment virus scanning if required by deployment policy.
- Add more granular notification delivery integrations if email/SMS/push channels are expanded.

## 15. How To Test Locally

Backend:

```powershell
cd platform/backend
.\run_backend.ps1
```

Backend on fixed port 8016:

```powershell
cd platform/backend
.\run_backend_8016.ps1
```

Frontend:

```powershell
cd platform/frontend
npm run dev
```

Frontend build check:

```powershell
cd platform/frontend
npm run build
```

Backend permission tests:

```powershell
cd platform/backend
python -m unittest tests.test_team_permissions
```

Recommended manual QA flow:

- Enable TEAM in Master Admin license.
- Assign TEAM features to a test admin/user.
- Open `/team/dashboard`.
- Create TEAM client.
- Create TEAM project linked to client.
- Add project members and project settings.
- Create task.
- Move task to approval-required status/stage.
- Approve/reject approval.
- Create checklist item, assignment, occurrence, and confirmation.
- Create recurring series, preview, generate now, pause/resume, add exception.
- Send chat message and verify unread count.
- Upload/download/delete attachment.
- Create share link and test public link, password, expiry, and revoke.
- View notifications and activity.
- Open `/team/admin` as owner/admin and verify filters, drilldowns, and exports.

## 16. How To Deploy

Deployment notes:

- Deploy backend and frontend together because TEAM frontend expects the TEAM API surface.
- Ensure `.env` includes TEAM variables listed below.
- Start backend once to apply additive startup schema changes.
- Confirm TEAM module and features are licensed/assigned in Master Admin.
- Confirm `TEAM_UPLOAD_DIR` exists or is writable by the backend process.
- If running multiple backend replicas, set `TEAM_AUTOMATION_ENABLED=true` on only one scheduler instance unless an external scheduler is introduced.
- Run frontend build before release.
- Run smoke tests for existing EDOX modules plus TEAM routes.

Suggested production sequence:

```powershell
cd platform/frontend
npm run build
```

```powershell
cd platform/backend
python -m uvicorn app.main:app --host 0.0.0.0 --port 8016
```

Use the deployment process manager already used by EDOX for long-running backend/frontend services.

## 17. Environment Variables

TEAM-specific variables in `platform/backend/.env.example`:

```env
TEAM_UPLOAD_DIR=uploads/team
TEAM_MAX_ATTACHMENT_FILES=5
TEAM_MAX_ATTACHMENT_SIZE_BYTES=10485760
TEAM_AUTOMATION_ENABLED=true
TEAM_AUTOMATION_INTERVAL_SECONDS=900
TEAM_PUBLIC_SHARE_SECRET=replace-with-long-random-secret
```

Existing EDOX variables reused by TEAM:

```env
DATABASE_URL=...
ALLOWED_ORIGINS=http://localhost:5013,http://127.0.0.1:5013
ALLOWED_ORIGIN_REGEX=^https?://(localhost|127\.0\.0\.1)(:\d+)?$
ENVIRONMENT=development
LOG_LEVEL=INFO
EDOX_APP_URL=http://127.0.0.1:5013
SMTP_HOST=...
SMTP_PORT=587
SMTP_USERNAME=...
SMTP_PASSWORD=...
SMTP_FROM_EMAIL=no-reply@example.com
SMTP_FROM_NAME=EDOX
```

Notes:

- `TEAM_PUBLIC_SHARE_SECRET` should be a long random secret in production.
- `TEAM_UPLOAD_DIR` can be relative to the backend app root or an absolute path.
- `TEAM_MAX_ATTACHMENT_SIZE_BYTES` defaults to 10 MB.
- SMTP/email variables are only needed if notification delivery uses email channels.

## 18. Migration Command

This repo does not currently use a separate Alembic migration command for TEAM. TEAM schema is applied by backend startup through `platform/backend/app/main.py`.

To apply TEAM schema changes locally:

```powershell
cd platform/backend
.\run_backend.ps1
```

Or:

```powershell
cd platform/backend
python -m uvicorn app.main:app --host 0.0.0.0 --port 8016
```

The startup schema path is additive and idempotent:

- `CREATE TABLE IF NOT EXISTS`
- `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`
- `CREATE INDEX IF NOT EXISTS`
- Guarded constraints/checks where needed

No destructive TEAM migration is required.

## 19. Seeder Command

The TEAM demo seed is optional and is safe-gated for local/dev/test use only.

Documentation:

- `dump/docs/04-team-history/team-demo-seed.md`

Seed script:

- `platform/backend/scripts/seed_team_demo.py`

Run from `platform/backend`:

```powershell
$env:EDOX_ENV="local"
python .\scripts\seed_team_demo.py
```

Run for a specific workspace:

```powershell
$env:EDOX_ENV="local"
python .\scripts\seed_team_demo.py --workspace-id 1
```

Or:

```powershell
$env:EDOX_ENV="local"
python .\scripts\seed_team_demo.py --workspace-name "Default License"
```

Demo password:

```text
Demo@12345
```

Demo users:

```text
team.owner@example.com
team.admin@example.com
team.member@example.com
team.reviewer@example.com
team.viewer@example.com
```

The seed does not run automatically in production.

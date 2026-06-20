# EDOX TEAM Module Documentation

## 1. Overview

TEAM is the EDOX collaboration and execution module for client-wise project delivery. It adds client management, projects, tasks, approvals, checklist operations, recurring work, chat, notifications, activity logs, share links, saved views, global search, and admin analytics inside the existing EDOX workspace/license model.

TEAM is not a separate application. It is mounted inside the platform shell at `/team` and uses the same EDOX authentication, selected workspace/license, entity access, permissions, UI shell, chips, tables, cards, modals, and toast patterns.

Access depends on three layers:

1. Master Admin license must include the top-level `team` module and the required TEAM internal feature.
2. Admin user assignment must include the same TEAM feature for the user.
3. Workspace role and object-level rules must allow the action.

If any layer denies access, the frontend should hide/disable the action and the backend must reject the API request.

The TEAM client dropdown is a module-level filter. It appears on relevant TEAM pages and does not replace the existing EDOX workspace/entity selector. It supports `All Clients` and active TEAM clients, and applies `client_id` to TEAM APIs that support client-scoped filtering.

## 2. Module Structure

| Area | Route | Purpose |
| --- | --- | --- |
| Dashboard | `/team/dashboard` | TEAM metrics, recent tasks, approvals, workload, and quick drilldowns. |
| Clients | `/team/clients` | TEAM client master, details, tabs, and client-scoped context. |
| Projects | `/team/projects` | Projects, members, client links, project settings, archive/unarchive. |
| Tasks | `/team/tasks` | Task table/list/board/detail, filters, bulk actions, collaborators, attachments. |
| Calendar | `/team/calendar` | Month/week/day task calendar with due/target mode and rescheduling. |
| Approvals | `/team/approvals` | Approval queue, detail, approve/reject, comments, audit, approver setup. |
| Checklist | `/team/checklist` | Client-wise checklist setup, monthly grid, focus view, assignments, reports. |
| Recurring | `/team/recurring` | Recurring series, rule builder, preview, generation, exceptions, audit. |
| Chat | `/team/chat` | DM/group threads, messages, mentions, search, unread counts. |
| Attachments | `/team/attachments` | Attachment register plus reusable attachment component for TEAM entities. |
| Share Links | `/team/share-links` | Public task snapshots, selected columns, password, expiry, revoke. |
| Public Share | `/team/share/:slug` | Public snapshot page, outside authenticated TEAM shell. |
| Notifications | `/team/notifications` | Notification center and preferences. |
| Activity | `/team/activity` | Filterable TEAM activity timeline. |
| Admin Analytics | `/team/admin` | Owner/admin analytics and CSV exports. |
| Saved Views | `/team/dashboard/saved-views` | Reusable filters/sorting/grouping/columns. |
| Search | `/team/dashboard/search` | Search across TEAM records. |
| Settings | `/team/settings` | TEAM-level settings. |

Frontend code lives under `platform/frontend/src/modules/team`.

Backend code lives mainly in:

- `platform/backend/app/api/team.py`
- `platform/backend/app/models/team.py`
- `platform/backend/app/core/team_permissions.py`
- `platform/backend/app/services/team_automation.py`
- `platform/backend/app/services/team_codes.py`

## 3. Database Tables

### Core Client/Project/Task Tables

| Table | Purpose |
| --- | --- |
| `team_clients` | TEAM client records linked to EDOX `companies` through `company_id`. Stores client code, legal name, GST/PAN, owner, status, tags, and soft delete. |
| `team_projects` | Project header records scoped to workspace/client. Stores project code, owner, status, priority, dates, settings JSON, archive/delete markers. |
| `team_project_clients` | Many-to-many project-to-TEAM-client links with primary flag and role. |
| `team_project_members` | Project membership and role rows: owner/admin/member/viewer/approver style roles. |
| `team_project_settings` | Approval and task behavior settings per project: approval rules, rejection reason, escalation, reminders, multi-project links. |
| `team_tasks` | Task records with client/project, assignee, stage, status, priority, due/target dates, category, section, estimates, progress, recurrence marker, approval status. |
| `team_task_project_links` | Additional task-project links when multi-project linking is enabled. |
| `team_task_collaborators` | Extra users attached to a task. |

### Approvals

| Table | Purpose |
| --- | --- |
| `team_approvals` | Approval requests linked to task/project/client. Stores requester, approver, status, reason, rejection reason, review details, escalation deadline. |
| `team_approval_audit_logs` | Approval audit history and comments. |

### Checklist

| Table | Purpose |
| --- | --- |
| `team_checklist_items` | Client-wise checklist definitions, frequency, effective dates, completion rule, remarks rule, schedules, custom fields. |
| `team_checklist_assignments` | Primary/secondary user assignments for checklist items. |
| `team_checklist_occurrences` | Generated checklist occurrences with status, confirmation, remarks, custom values, late reason. |
| `team_checklist_holidays` | Client holidays and weekend exemptions used by occurrence generation. |

Checklist categories and settings are stored in `system_settings` using TEAM setting keys.

### Recurring

| Table | Purpose |
| --- | --- |
| `team_recurring_series` | Recurring task series, recurrence rule, task template, assignment strategy, rotation members, status. |
| `team_recurring_exceptions` | Skip/move exceptions for recurring series. |

Generated tasks are stored in `team_tasks`. Duplicate generation is prevented with stable `external_id` values.

### Chat

| Table | Purpose |
| --- | --- |
| `team_chat_threads` | DM/group thread headers. |
| `team_chat_thread_members` | Thread membership, admin/member role, last read message. |
| `team_chat_messages` | Thread messages, content, sender, mentions, soft delete. |

### Attachments, Sharing, Views, Notifications, Activity

| Table | Purpose |
| --- | --- |
| `team_attachments` | Attachment metadata and storage path for task/project/client/chat-message entities. |
| `team_share_links` | Public task snapshot links with slug/token, task IDs, allowed columns, password hash, expiry, revoke status, view counts. |
| `team_saved_views` | User saved filters/sorting/grouping/columns by TEAM feature/module. |
| `team_notifications` | User notifications with type/category/action URL/read state/metadata. |
| `team_activity_logs` | Auditable activity timeline with user, action, module, related project/task/client, metadata. |

## 4. API Documentation

All authenticated TEAM APIs are under `/api/team` and are protected by:

- Auth session.
- Workspace/license resolution.
- `team` module access.
- TEAM feature access.
- Action-level role permission.
- Object-level checks where needed.

Public share APIs are under `/public/team` and intentionally bypass normal auth, but only expose validated public snapshots.

Common response formats:

- List endpoints usually return `{ "rows": [...] }`.
- Detail endpoints usually return `{ "<resource>": {...} }`.
- Mutation endpoints return the created/updated resource or `{ "detail": "..." }`.

Common error cases:

- `401 Not authenticated`: missing/invalid session.
- `403 Access denied`: missing license, feature, role, object, or entity/client access.
- `404 Not found`: missing resource or inaccessible object.
- `410 Gone`: expired public share link.
- `422 Validation error`: invalid payload, missing required fields, invalid date/password/file.

### General, Dashboard, Settings, Automation

| Method | URL | Permission | Query Params | Body | Response | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| GET | `/api/team/health` | `team.view` | none | none | Health payload | Smoke check. |
| GET | `/api/team/client-options` | `team.view` | none | none | `{ rows }` | Legacy client option helper. |
| GET | `/api/team/dashboard` | `dashboard.view` | `client_id`, `project_id`, date filters | none | Dashboard metrics, recent tasks/activity | Client filter applies. |
| GET | `/api/team/settings` | `team_settings.view` | none | none | `{ settings }` | TEAM settings. |
| PATCH | `/api/team/settings` | `team_settings.configure` | none | Partial settings | `{ detail, settings }` | Workspace TEAM settings. |
| POST | `/api/team/automation/run` | `team_settings.configure` | none | `{ job }` | Job summary | Dev/manual trigger; safe jobs are idempotent. |

### Clients

| Method | URL | Permission | Query Params | Body | Response | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| GET | `/api/team/clients` | `clients.view` | `status_filter`, search | none | `{ rows }` | Active/deleted filtering. |
| GET | `/api/team/clients/dropdown` | `clients.view` | none | none | `{ rows }` | Used by TEAM client dropdown. |
| GET | `/api/team/clients/{client_record_id}` | `clients.view` | none | none | `{ client }` | Includes detail context. |
| POST | `/api/team/clients` | `clients.create` | none | Client payload | Created client | Requires client name/company access. |
| PUT | `/api/team/clients/{client_record_id}` | `clients.edit` | none | Client patch | Updated client | Validates client scope. |
| DELETE | `/api/team/clients/{client_record_id}` | `clients.delete` | none | none | `{ detail }` | Soft delete. |
| PATCH | `/api/team/clients/{client_record_id}/status` | `clients.edit` | none | `{ status }` | `{ detail }` | Activate/deactivate. |

### Projects

| Method | URL | Permission | Query Params | Body | Response | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| GET | `/api/team/projects` | `projects.view` | `client_id`, `status_filter` | none | `{ rows }` | Client-scoped list. |
| GET | `/api/team/projects/{project_id}` | `projects.view` | none | none | `{ project }` | Includes members, clients, settings. |
| POST | `/api/team/projects` | `projects.create` | none | Project payload | Created project | Requires client access. |
| PUT | `/api/team/projects/{project_id}` | `projects.edit` | none | Project patch | Updated project | Requires project/client access. |
| DELETE | `/api/team/projects/{project_id}` | `projects.delete` | none | none | `{ detail }` | Soft delete. |
| PATCH | `/api/team/projects/{project_id}/archive` | `projects.edit` | none | none | `{ detail }` | Archive project. |
| PATCH | `/api/team/projects/{project_id}/unarchive` | `projects.edit` | none | none | `{ detail }` | Unarchive project. |
| POST | `/api/team/projects/{project_id}/members` | `projects.edit` | none | `{ user_id, role }` | Member row | Project owner/admin/workspace admin. |
| PUT | `/api/team/projects/{project_id}/members/{member_id}` | `projects.edit` | none | `{ user_id, role }` | Member row | Change member role. |
| DELETE | `/api/team/projects/{project_id}/members/{member_id}` | `projects.edit` | none | none | `{ detail }` | Remove member. |
| POST | `/api/team/projects/{project_id}/clients` | `projects.edit` | none | `{ client_id, role, is_primary }` | Link row | Link client. |
| DELETE | `/api/team/projects/{project_id}/clients/{link_id}` | `projects.edit` | none | none | `{ detail }` | Unlink client. |
| PATCH | `/api/team/projects/{project_id}/primary-client` | `projects.edit` | none | `{ client_id }` | `{ detail }` | Change primary client. |
| GET | `/api/team/projects/{project_id}/settings` | `team_settings.view` | none | none | `{ settings }` | Project settings. |
| PUT | `/api/team/projects/{project_id}/settings` | `team_settings.configure` | none | Settings payload | `{ settings }` | Project owner/admin/workspace admin. |
| POST | `/api/team/projects/{project_id}/transfer-ownership` | `projects.edit` | none | `{ user_id }` | `{ detail }` | Transfer project owner. |

### Tasks and Calendar

| Method | URL | Permission | Query Params | Body | Response | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| GET | `/api/team/tasks` | `tasks.view` | `client_id`, `project_id`, `status_filter`, `stage`, `priority`, search, sort/group filters | none | `{ rows }` | Main task list. |
| GET | `/api/team/tasks/{task_id}` | `tasks.view` | none | none | `{ task }` | Task detail. |
| POST | `/api/team/tasks` | `tasks.create` | none | Task payload | Created task | Inherits project primary client if client missing. |
| PUT | `/api/team/tasks/{task_id}` | `tasks.edit` | none | Task patch | Updated task | Completed stage may create approval. |
| DELETE | `/api/team/tasks/{task_id}` | `tasks.delete` | none | none | `{ detail }` | Soft delete. |
| PATCH | `/api/team/tasks/{task_id}/archive` | `tasks.edit` | none | none | `{ detail }` | Archive task. |
| PUT | `/api/team/tasks/bulk-update` | `tasks.edit` | none | Bulk task payload | `{ detail }` | Bulk status/stage/priority/date/assignee updates. |
| POST | `/api/team/tasks/{task_id}/collaborators` | `tasks.edit` | none | `{ user_id }` | Collaborator row | Add collaborator. |
| DELETE | `/api/team/tasks/{task_id}/collaborators/{collaborator_id}` | `tasks.edit` | none | none | `{ detail }` | Remove collaborator. |
| POST | `/api/team/tasks/{task_id}/projects` | `tasks.edit` | none | `{ project_id }` | Link row | Requires project setting allowing multi-link. |
| DELETE | `/api/team/tasks/{task_id}/projects/{link_id}` | `tasks.edit` | none | none | `{ detail }` | Unlink project. |
| GET | `/api/team/calendar` | `task_calendar.view` | client/project/assignee/stage/status/priority/date/search/mode filters | none | `{ rows }` | General calendar endpoint. |
| GET | `/api/team/tasks/calendar` | `task_calendar.view` | same calendar filters | none | `{ rows }` | Calendar page API. |
| PATCH | `/api/team/tasks/{task_id}/reschedule` | `tasks.edit` | none | `{ mode, date }` | `{ task }` | Updates due or target date. |

Calendar date handling uses local date keys (`YYYY-MM-DD`) to avoid timezone one-day shifts.

### Approvals

| Method | URL | Permission | Query Params | Body | Response | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| GET | `/api/team/approvals` | `approvals.view` | `client_id`, `project_id`, requested/approver/date/status filters | none | `{ rows }` | Approval list/tabs. |
| GET | `/api/team/approvals/count` | `approvals.view` | none | none | `{ count }` | Pending count helper. |
| POST | `/api/team/approvals` | `approvals.create` | none | Approval request payload | Approval row | Create approval request. |
| GET | `/api/team/approvals/{approval_id}/detail` | `approvals.view` | none | none | `{ approval }` | Includes task/project/client/comments/audit. |
| PATCH | `/api/team/approvals/{approval_id}/approve` | `approvals.approve` | none | Optional notes | `{ approval }` | Validates approver/project rule/own-task rule. |
| PATCH | `/api/team/approvals/{approval_id}/reject` | `approvals.reject` | none | `{ reason }` | `{ approval }` | Enforces rejection reason when project setting requires it. |
| GET | `/api/team/approvals/{approval_id}/audit-logs` | `approvals.view` | none | none | `{ rows }` | Audit log. |
| POST | `/api/team/approvals/{approval_id}/comments` | `approvals.edit` | none | `{ comments }` | Comment row | Adds audit/comment row. |
| GET | `/api/team/projects/{project_id}/approvers` | `approvals.view` | none | none | `{ rows }` | Project approvers. |
| POST | `/api/team/projects/{project_id}/approvers` | `approvals.edit` | none | Approver payload | Approver row | Manage project approver. |
| PUT | `/api/team/projects/{project_id}/approvers/{member_id}` | `approvals.edit` | none | Approver patch | Approver row | Update approver. |
| DELETE | `/api/team/projects/{project_id}/approvers/{member_id}` | `approvals.edit` | none | none | `{ detail }` | Remove approver. |
| GET/POST/PUT/DELETE | `/api/team/approvals/project-approvers...` | `approvals.view/edit` | varies | varies | varies | Compatibility endpoints for project approver management. |

### Checklist

| Method | URL | Permission | Query Params | Body | Response | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| GET | `/api/team/checklist/items` | `client_checklist.view` | `client_id`, frequency/status/category filters | none | `{ rows }` | Checklist item register. |
| POST | `/api/team/checklist/items` | `client_checklist.create` | none | Item payload | Item row | Requires client/title/frequency/effective_from. |
| PUT | `/api/team/checklist/items/{item_id}` | `client_checklist.edit` | none | Item patch | Item row | Update setup. |
| DELETE | `/api/team/checklist/items/{item_id}` | `client_checklist.delete` | none | none | `{ detail }` | Soft delete. |
| POST | `/api/team/checklist/items/{item_id}/assignments` | `client_checklist.edit` | none | Assignment payload | Assignment row | Primary/secondary users. |
| DELETE | `/api/team/checklist/assignments/{assignment_id}` | `client_checklist.edit` | none | none | `{ detail }` | Remove assignment. |
| GET | `/api/team/checklist/monthly-grid` | `client_checklist.view` | `client_id`, month/year/date filters | none | `{ rows }` | Monthly grid data. |
| GET | `/api/team/checklist/focus` | `client_checklist.view` | `client_id`, date/status filters | none | `{ rows }` | Focus/today-style view. |
| GET | `/api/team/checklist/today` | `client_checklist.view` | `client_id` | none | `{ rows }` | Today assigned items. |
| POST | `/api/team/checklist/occurrences/{occurrence_id}/confirm` | `client_checklist.edit` | none | Confirmation payload | Occurrence row | Assigned user/admin only; remarks/custom validation. |
| POST | `/api/team/checklist/occurrences/{occurrence_id}/late-confirm` | `client_checklist.edit` | none | Late confirm payload | Occurrence row | Admin/checklist admin; reason required. |
| GET | `/api/team/checklist/holidays` | `client_checklist.view` | `client_id` | none | `{ rows }` | Holiday list. |
| POST | `/api/team/checklist/holidays` | `client_checklist.create` | none | Holiday payload | Holiday row | Add holiday/weekend exemption. |
| DELETE | `/api/team/checklist/holidays/{holiday_id}` | `client_checklist.delete` | none | none | `{ detail }` | Delete holiday. |
| GET | `/api/team/checklist/categories` | `client_checklist.view` | none | none | `{ rows }` | Categories from settings. |
| POST | `/api/team/checklist/categories` | `client_checklist.configure` | none | Category payload | `{ rows }` | Add/update category. |
| GET | `/api/team/checklist/settings` | `client_checklist.view` | none | none | `{ settings }` | Checklist settings. |
| PUT | `/api/team/checklist/settings` | `client_checklist.configure` | none | Settings payload | `{ settings }` | Reminder/missed/default settings. |
| GET | `/api/team/checklist/reports/summary` | `client_checklist.view` | report filters | none | `{ summary }` | Monthly/report summary. |
| GET | `/api/team/checklist/reports/detail` | `client_checklist.view` | report filters | none | `{ rows }` | Detailed log. |
| GET | `/api/team/checklist/reports/item-performance` | `client_checklist.view` | report filters | none | `{ rows }` | Item performance. |
| GET | `/api/team/checklist/reports/user-performance` | `client_checklist.view` | report filters | none | `{ rows }` | User performance. |
| GET | `/api/team/checklist/export/csv` | `client_checklist.export` | report filters | none | CSV | CSV export. |
| GET | `/api/team/checklist/export/pdf` | `client_checklist.export` | report filters | none | PDF/placeholder | Uses available PDF path or fallback. |

### Recurring

| Method | URL | Permission | Query Params | Body | Response | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| GET | `/api/team/recurring/series` | `recurring_tasks.view` | `client_id`, `project_id`, `status_filter` | none | `{ rows }` | Series list. |
| GET | `/api/team/recurring/series/{series_id}` | `recurring_tasks.view` | none | none | `{ series }` | Series detail with exceptions. |
| POST | `/api/team/recurring/series` | `recurring_tasks.create` | none | Series payload | Series row | Create series. |
| PUT | `/api/team/recurring/series/{series_id}` | `recurring_tasks.edit` | none | Series patch | Series row | Edit series. |
| DELETE | `/api/team/recurring/series/{series_id}` | `recurring_tasks.delete` | none | none | `{ detail }` | Soft delete. |
| PATCH | `/api/team/recurring/series/{series_id}/pause` | `recurring_tasks.edit` | none | none | `{ detail }` | Pause generation. |
| PATCH | `/api/team/recurring/series/{series_id}/resume` | `recurring_tasks.edit` | none | none | `{ detail }` | Resume generation. |
| POST | `/api/team/recurring/series/{series_id}/preview` | `recurring_tasks.view` | none | `{ occurrence_count, until_date }` | `{ rows }` | Preview dates. |
| POST | `/api/team/recurring/series/{series_id}/generate` | `recurring_tasks.create` | none | `{ occurrence_count, until_date }` | `{ created_task_ids, skipped_duplicates }` | Generate now; prevents duplicates. |
| POST | `/api/team/recurring/series/{series_id}/exceptions` | `recurring_tasks.edit` | none | Exception payload | Exception row | Skip/move exception. |
| DELETE | `/api/team/recurring/exceptions/{exception_id}` | `recurring_tasks.delete` | none | none | `{ detail }` | Remove exception. |
| GET | `/api/team/recurring/audit` | `recurring_tasks.view` | none | none | `{ rows }` | Activity audit. |

### Chat

| Method | URL | Permission | Query Params | Body | Response | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| GET | `/api/team/chat/threads` | `chat.view` | `search` | none | `{ rows }` | Current user's threads. |
| POST | `/api/team/chat/dm-thread` | `chat.create` | none | `{ user_ids, client_id }` | `{ thread }` | Create/reuse DM. |
| POST | `/api/team/chat/group-thread` | `chat.create` | none | `{ user_ids, client_id, name }` | `{ thread }` | Create group. |
| PUT | `/api/team/chat/group-thread/{thread_id}` | `chat.edit` | none | `{ name }` | `{ thread }` | Thread admin/workspace admin. |
| POST | `/api/team/chat/threads/{thread_id}/members` | `chat.edit` | none | `{ user_id, role }` | Member row | Add member. |
| DELETE | `/api/team/chat/threads/{thread_id}/members/{member_id}` | `chat.edit` | none | none | `{ detail }` | Remove member. |
| GET | `/api/team/chat/messages` | `chat.view` | `thread_id` | none | `{ rows }` | Requires thread membership. |
| POST | `/api/team/chat/messages` | `chat.create` | none | `{ thread_id, message, mentions }` | Message row | Sends notifications. |
| PATCH | `/api/team/chat/mark-read` | `chat.edit` | none | `{ thread_id, last_read_message_id }` | `{ detail }` | Updates unread state. |
| GET | `/api/team/chat/unread-count` | `chat.view` | none | none | `{ count }` | Unread badge. |
| GET | `/api/team/chat/search-messages` | `chat.view` | `q` | none | `{ rows }` | Message search. |
| GET | `/api/team/chat/mentionables` | `chat.view` | none | none | `{ rows }` | Users. |
| GET | `/api/team/chat/mentionables/all` | `chat.view` | none | none | `{ rows }` | Users/projects/tasks mentionables. |

Legacy chat endpoints also exist: `GET /api/team/chat` and `POST /api/team/chat`.

### Attachments

| Method | URL | Permission | Query Params | Body | Response | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| GET | `/api/team/attachments` | `attachments.view` | `client_id`, `project_id` | none | `{ rows }` | Attachment register. |
| POST | `/api/team/attachments/upload` | `attachments.create` | none | Multipart `entity_type`, `entity_id`, files, description | `{ rows }` | Max 5 files, 10MB each, safe types, entity access. |
| GET | `/api/team/attachments/by-entity` | `attachments.view` | `entity_type`, `entity_id` | none | `{ rows }` | Reusable component data. |
| GET | `/api/team/attachments/{attachment_id}/download` | `attachments.view` | none | none | File response | Requires entity access. |
| DELETE | `/api/team/attachments/{attachment_id}` | `attachments.delete` | none | none | `{ detail }` | Uploader or owner/admin. |

### Notifications, Activity, Analytics

| Method | URL | Permission | Query Params | Body | Response | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| GET | `/api/team/notifications` | `notifications.view` | `client_id` | none | `{ rows }` | Notification center. |
| GET | `/api/team/notifications/unread-count` | `notifications.view` | none | none | `{ count }` | Badge count. |
| PATCH | `/api/team/notifications/{notification_id}` | `notifications.edit` | none | `{ is_read }` | `{ detail }` | Mark one read/unread. |
| PATCH | `/api/team/notifications/mark-all-read` | `notifications.edit` | none | none | `{ updated_count }` | Mark all read. |
| DELETE | `/api/team/notifications/{notification_id}` | `notifications.delete` | none | none | `{ detail }` | Delete notification. |
| DELETE | `/api/team/notifications/clear-read` | `notifications.delete` | none | none | `{ deleted_count }` | Clear read notifications. |
| GET | `/api/team/notifications/preferences` | `notifications.view` | none | none | `{ preferences }` | Preferences. |
| PUT | `/api/team/notifications/preferences` | `notifications.configure` | none | Preferences payload | `{ preferences }` | Update preferences. |
| GET | `/api/team/activity` | `activity_log.view` | client/project/task/user/module/action/date/search filters | none | `{ rows }` | Activity timeline. |
| GET | `/api/team/analytics` | `admin_analytics.view` | client/project/user/date/status/priority filters | none | Analytics payload | Owner/admin only. |
| GET | `/api/team/analytics/export/csv` | `admin_analytics.export` | `table` plus analytics filters | none | CSV | Owner/admin only. |

### Saved Views, Share Links, Search

| Method | URL | Permission | Query Params | Body | Response | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| GET | `/api/team/saved-views` | `saved_views.view` | `client_id` | none | `{ rows }` | Current user's views. |
| POST | `/api/team/saved-views` | `saved_views.create` | none | Saved view payload | View row | Create own view. |
| PUT | `/api/team/saved-views/{view_id}` | `saved_views.edit` | none | Saved view patch | `{ view }` | Owner/admin. |
| DELETE | `/api/team/saved-views/{view_id}` | `saved_views.delete` | none | none | `{ detail }` | Owner/admin. |
| PATCH | `/api/team/saved-views/{view_id}/default` | `saved_views.edit` | none | `{ is_default }` | `{ detail }` | Owner/admin. |
| GET | `/api/team/share-links` | `share_links.view` | `client_id` | none | `{ rows }` | Share link register. |
| POST | `/api/team/share-links` | `share_links.create` | none | Share link payload | Link row | Validates tasks, columns, password, future expiry. |
| GET | `/api/team/share-links/{share_link_id}` | `share_links.view` | none | none | `{ share_link }` | Detail. |
| PATCH | `/api/team/share-links/{share_link_id}/revoke` | `share_links.edit` | none | none | `{ detail }` | Creator or owner/admin. |
| PATCH | `/api/team/share-links/{share_link_id}/expiry` | `share_links.edit` | none | `{ expires_at }` | `{ detail }` | Creator or owner/admin; future date. |
| GET | `/api/team/search` | `global_search.view` | `q`, `client_id` | none | `{ rows }` | Projects/tasks/clients/approvals/checklist/chat when licensed. |
| GET | `/api/team/search/recent-items` | `global_search.view` | none | none | `{ rows }` | Recent items. |
| GET | `/public/team/share/{slug}/meta` | public | none | none | Public metadata | 404/410 for revoked/expired. |
| POST | `/public/team/share/{slug}/unlock` | public | none | `{ password }` | `{ unlocked }` | Password-protected links. |
| GET | `/public/team/share/{slug}/tasks` | public | optional password | none | `{ rows }` | Snapshot only; allowed columns only. |

## 5. Permission Matrix Summary

Detailed matrix: `dump/docs/04-team-history/team-permission-matrix.md`.

Summary:

- Workspace/entity owner and admin can administer TEAM, including clients, projects, checklist setup, recurring, share links, and admin analytics.
- Project owner/admin can manage project settings, members, client links, project tasks, and approval decisions based on project settings.
- Project member can view assigned/scoped work and can create tasks only when workspace role/project settings allow it.
- Project viewer is read-only.
- Checklist assignee can confirm assigned occurrences, but cannot late-confirm unless admin/checklist admin.
- Chat member can view/send in their thread. Chat thread admin can rename and manage members.
- Share-link creator can manage own links. Workspace owner/admin can manage all links and use restricted columns.
- Public share viewer can only see active, unexpired, unrecalled snapshot columns selected by the creator.
- Admin analytics is owner/admin only.

Backend authoritative checks:

- `app.core.permissions.evaluate_access`
- `app.core.team_permissions`
- object checks inside `app.api.team`

Frontend UX checks:

- `App.tsx` route gates
- `TeamContext`
- `src/modules/team/permissions.ts`
- `TeamPermissionGate`

## 6. Workflow Documentation

### Client Creation

1. User opens `/team/clients`.
2. Frontend requires `clients` feature and create action.
3. `POST /api/team/clients` validates workspace, company/entity access, client name, PAN/GSTIN where provided.
4. Backend creates `team_clients`, logs activity, and client appears in the TEAM client dropdown if active.

### Project Creation

1. User opens `/team/projects`.
2. `POST /api/team/projects` requires `projects.create`.
3. Client is resolved and checked against entity access.
4. Project is stored in `team_projects`, primary client link in `team_project_clients`, owner/member defaults and settings are initialized.

### Task Creation

1. User opens `/team/tasks` or create-from-calendar dialog.
2. `POST /api/team/tasks` requires `tasks.create`.
3. If `client_id` is missing and project has a primary client, backend inherits that client.
4. Project settings are checked, including whether members can create tasks.
5. Task is created, collaborators/notifications/activity are added where applicable.

### Task Closure Approval

1. User changes task status/stage to completed/closed.
2. Backend checks project approval settings.
3. If approval is required and not auto-approved, `team_approvals` row is created with pending status.
4. Approver receives notification.
5. Approver opens `/team/approvals`, approves or rejects.
6. Backend validates approver permission, own-task rule, rejection reason rule, updates task/approval, writes audit/activity/notification.

### Checklist Setup

1. Admin/checklist admin opens `/team/checklist`.
2. Creates item with client/title/frequency/effective date.
3. Optional remarks/custom fields/schedule/category settings are saved.
4. Assignments are created for primary and secondary users.
5. Occurrence generation job or report endpoints generate/check occurrences.

### Checklist Confirmation

1. Assignee opens focus/today/monthly grid.
2. `POST /checklist/occurrences/{id}/confirm` validates assignment/admin access.
3. Remarks and required custom fields are enforced.
4. Occurrence becomes `confirmed`.
5. Late confirm is separate and requires admin/checklist admin plus reason.

### Recurring Task Generation

1. User creates recurring series with rule, project, task template, assignment strategy.
2. Preview endpoint displays future dates.
3. Scheduler or Generate Now expands occurrence dates.
4. Skip exceptions suppress original dates; move exceptions generate on new dates.
5. Duplicate tasks are prevented by stable `external_id`.
6. Generated tasks create activity and notifications.

### Share Link Creation

1. User selects tasks and allowed columns.
2. `POST /api/team/share-links` validates at least one task/column, password length, future expiry, restricted columns permission.
3. Public page `/team/share/:slug` shows snapshot only.
4. Revoked/expired links are hidden from public viewer.

### Chat Message

1. User creates DM/group or opens existing thread.
2. Membership is required to view/send messages.
3. Thread admin/workspace admin can rename and manage group members.
4. Messages can include mentions; mention notifications are created.

### Attachment Upload

1. Reusable `TeamAttachments` component sends multipart upload.
2. Backend validates max 5 files, max 10MB each, safe file types, and related entity access.
3. Attachments are listed/downloaded/deleted through attachment APIs.
4. Delete is limited to uploader or owner/admin.

### Admin Analytics

1. Owner/admin opens `/team/admin`.
2. Analytics API applies client/project/user/date/status/priority filters.
3. Drilldowns route to filtered tasks/projects/approvals/checklist.
4. CSV export is available for visible analytics tables.

## 7. Background Jobs

Jobs are implemented in `platform/backend/app/services/team_automation.py`.

Scheduler registration is in `platform/backend/app/main.py`. Startup starts the TEAM automation loop when `TEAM_AUTOMATION_ENABLED=true`; shutdown stops it. The default scheduler interval is 900 seconds and can be changed with `TEAM_AUTOMATION_INTERVAL_SECONDS`.

Manual development trigger:

```http
POST /api/team/automation/run
{ "job": "all" }
```

or pass one job name.

| Job | Purpose | Idempotency |
| --- | --- | --- |
| `approval_escalation` | Finds pending approvals past escalation deadline and notifies owner/admin/approver. | Avoids duplicate reminders with metadata job keys. |
| `recurring_task_generation` | Generates tasks for active recurring series within lookahead. Applies skip/move exceptions and assignment strategy. | Uses stable external IDs to prevent duplicate occurrence generation. |
| `recurring_reminder` | Sends reminders based on series/task reminder offsets. | Uses notification metadata job keys. |
| `recurring_auto_close` | Auto-closes eligible recurring-generated tasks after configured days. | Only updates open eligible tasks once. |
| `checklist_occurrence_generation` | Generates daily/weekly/monthly occurrences and marks holiday/weekend exemptions. | Checks existing occurrence by item/date. |
| `checklist_missed_status` | Marks overdue pending occurrences as missed when auto-mark missed is enabled. | Skips confirmed/late/exempt rows. |
| `checklist_reminder` | Sends checklist reminders to primary/secondary assignees based on settings. | Uses notification metadata job keys. |
| `notification_cleanup` | Deletes/archives old read notifications after retention period. | Only affects read old notifications. |

## 8. Environment Variables

TEAM mostly reuses existing EDOX configuration. Production deployments should explicitly set the TEAM variables below rather than relying on development defaults.

| Variable | Required | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | Yes | Main EDOX database connection. |
| JWT/auth settings from existing EDOX config | Yes | Session/token verification; no TEAM-specific JWT variable is introduced. |
| `TEAM_UPLOAD_DIR` | Recommended | Filesystem directory for TEAM attachments. Relative paths resolve under `platform/backend`; default is `uploads/team`. |
| `TEAM_MAX_ATTACHMENT_FILES` | Recommended | Maximum files accepted in one TEAM upload request; default is `5`. |
| `TEAM_MAX_ATTACHMENT_SIZE_BYTES` | Recommended | Maximum size per TEAM attachment; default is `10485760` (10 MB). |
| `TEAM_AUTOMATION_ENABLED` | Recommended | Enables/disables TEAM background jobs on backend startup. Set `false` for one-off migrations, serverless, or secondary workers. |
| `TEAM_AUTOMATION_INTERVAL_SECONDS` | Recommended | TEAM scheduler interval in seconds; default is `900`. |
| `TEAM_PUBLIC_SHARE_SECRET` | Recommended | Deployment secret reserved for public share hardening and future signed public-share operations. Use a long random value. |
| SMTP settings from existing EDOX config | Optional | Used if notification email delivery is enabled by existing EDOX email infrastructure. In-app TEAM notifications do not require SMTP. |
| `EDOX_ENV`, `APP_ENV`, or `ENVIRONMENT` | Optional | Used by demo seeder safety checks. |
| `TEAM_DEMO_SEED_CONFIRM=YES` | Optional | Explicit override for demo seeder safety check. |

## 9. Testing Guide

### Setup

1. Run backend and frontend.
2. Ensure Master Admin license includes `team`.
3. Ensure license includes internal TEAM feature keys needed for the test.
4. Assign user access from Admin License Access page.
5. Optionally seed demo data:

```powershell
cd platform/backend
$env:EDOX_ENV="local"
python .\scripts\seed_team_demo.py --workspace-id 1
```

### Master Admin License

- Create/edit license and include TEAM.
- Add/remove specific TEAM internal features.
- Confirm user assignment only shows licensed TEAM features.
- Refresh platform user session and confirm TEAM appears/disappears.

### Sidebar Visibility

- TEAM module card appears only when licensed.
- TEAM sub-items appear only when assigned.
- Direct restricted URLs show TEAM access denied.
- Existing modules remain unchanged.

### Client Dropdown

- Appears on dashboard/projects/tasks/calendar/approvals/checklist/activity/attachments/share/saved views/search/admin.
- Does not appear on chat unless client-linked behavior is needed.
- `All Clients` shows all accessible rows.
- Deleted/inactive clients do not appear.
- Selecting a client filters relevant lists.

### CRUD Flows

- Clients: create/edit/status/delete/detail tabs.
- Projects: create/edit/archive/unarchive/member/client/settings/ownership.
- Tasks: create/edit/delete/archive/list/table/board/bulk/filter/sort/group.
- Attachments: upload/list/download/delete from task/project/client.

### Approval Flow

- Create or trigger a pending approval.
- Approver can approve.
- Non-approver cannot approve.
- Rejection reason is enforced when project setting requires it.
- Audit, activity, and notifications are created.

### Checklist Flow

- Create daily/weekly/monthly items.
- Add assignments and custom fields.
- Generate/view monthly grid and focus view.
- Confirm as assignee.
- Late confirm as admin with reason.
- Validate reports and CSV export.

### Recurring Flow

- Create daily/weekly/monthly series.
- Preview dates.
- Add skip/move exceptions.
- Generate now twice and confirm duplicates are not created.
- Pause/resume series.
- Check recurring audit/activity.

### Chat Flow

- Create DM and group.
- Send message and mention user.
- Verify unread count and mark read.
- Verify group admin can rename/add/remove members; normal member cannot.

### Share Link Public Flow

- Create open link with allowed columns.
- Create password-protected link and unlock.
- Verify expired/revoked links cannot be viewed publicly.
- Verify restricted columns require owner/admin.

### Role-Based Access

Test at least:

- Workspace owner/admin.
- Project owner/admin/member/viewer.
- Checklist assignee.
- Chat thread admin/member.
- Normal licensed user.
- Public share viewer.

Use `dump/docs/04-team-history/team-permission-matrix.md` as the expected behavior reference.

## 10. Known Limitations

- Some older inline TEAM buttons may not yet be wrapped with `TeamPermissionGate`; backend enforcement is authoritative.
- Chat attachment upload support exists through reusable attachment APIs/components, but the chat composer is not fully wired for inline upload.
- Public share links display task snapshots only, not the full internal TEAM app.
- PDF export is not universal. CSV is the supported export path for analytics and checklist reports unless existing PDF infrastructure is available.
- TEAM schema is currently registered through existing startup-safe SQL migration style in `platform/backend/app/main.py`, not separate Alembic migration files.
- Browser/manual QA against a live database is still recommended after seeding demo data.

## Related Documentation

- `dump/docs/04-team-history/team-permission-matrix.md`
- `dump/docs/04-team-history/team-demo-seed.md`

# EDOX TEAM Permission Matrix

TEAM access is evaluated in three layers. All three must allow the operation:

1. Master Admin license: the workspace license must include `team` and the relevant TEAM internal feature.
2. Admin user assignment: the user assignment must include the same TEAM feature/entity.
3. Role and object permission: the user's workspace role plus project/checklist/chat/share context must allow the action.

Frontend must hide or disable unavailable actions. Backend must enforce the same rule and return an EDOX access-denied response.

## TEAM Feature Keys

| Screen | Feature key |
| --- | --- |
| Dashboard | `dashboard` |
| Clients | `clients` |
| Projects | `projects` |
| Tasks | `tasks` |
| Calendar | `task_calendar` |
| Approvals | `approvals` |
| Checklist | `client_checklist` |
| Recurring | `recurring_tasks` |
| Chat | `chat` |
| Attachments | `attachments` |
| Share Links | `share_links` |
| Notifications | `notifications` |
| Activity | `activity_log` |
| Admin Analytics | `admin_analytics` |
| Saved Views | `saved_views` |
| Global Search | `global_search` |
| TEAM Settings | `team_settings` |

## Role Legend

| Role | Meaning |
| --- | --- |
| Workspace/Entity Owner | Workspace role `owner` or license owner |
| Workspace/Entity Admin | Workspace role `admin` |
| Project Owner | Project owner or project member role `owner` |
| Project Admin | Project member role `admin` |
| Project Member | Project member role `member` |
| Project Viewer | Project member role `viewer` |
| Checklist Admin | Workspace admin/owner or checklist configuration admin |
| Checklist Assignee | Primary/secondary checklist assignment for the occurrence |
| Chat Thread Admin | Thread creator/admin or workspace admin/owner |
| Chat Member | Member of the chat thread |
| Normal User | Licensed user without elevated object role |
| Public Share Viewer | Anonymous/public viewer of active, unexpired, unrecalled share snapshot |

## Matrix

| Area | Permission | Owner | Admin | Project Owner | Project Admin | Project Member | Project Viewer | Checklist Admin | Checklist Assignee | Chat Admin | Chat Member | Normal User | Public |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Dashboard | View dashboard | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes | No |
| Clients | View clients/detail | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes | No |
| Clients | Add/edit/delete/activate clients | Yes | Yes | No | No | No | No | No | No | No | No | Role-permission only | No |
| Clients | View client attachments | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes | If client-scoped | No |
| Projects | View projects | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes | If assigned | No |
| Projects | Create/edit/delete/archive projects | Yes | Yes | Own/admin project | Own/admin project | No | No | No | No | No | No | Role-permission only | No |
| Projects | Manage members/client links/settings/ownership | Yes | Yes | Yes | Yes | No | No | No | No | No | No | No | No |
| Tasks | View tasks | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes | If assigned/scoped | No |
| Tasks | Create/edit/archive/bulk/status/assign/link/collaborators | Yes | Yes | Yes | Yes | Project setting | No | No | No | No | No | Role-permission only | No |
| Tasks | Delete task | Yes | Yes | Yes | Yes | No | No | No | No | No | No | Role-permission only | No |
| Tasks | Upload/download attachments | Yes | Yes | Yes | Yes | Yes | View/download | No | No | No | No | If entity access | No |
| Approvals | View/audit/comment | Yes | Yes | Yes | Yes | Yes | Yes | No | No | No | No | If scoped | No |
| Approvals | Create request | Yes | Yes | Yes | Yes | Yes | No | No | No | No | No | Role-permission only | No |
| Approvals | Approve/reject | Yes | Setting-based | Setting-based | Setting-based | Tagged approver only | No | No | No | No | No | Assigned approver only | No |
| Approvals | Manage approvers | Yes | Yes | Yes | Yes | No | No | No | No | No | No | No | No |
| Checklist | View/reports | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Assigned only | No | No | If scoped | No |
| Checklist | Create/edit/delete/assign/manage holidays/categories/settings | Yes | Yes | No | No | No | No | Yes | No | No | No | No | No |
| Checklist | Confirm occurrence | Yes | Yes | No | No | No | No | Yes | Yes | No | No | No | No |
| Checklist | Late confirm | Yes | Yes | No | No | No | No | Yes | No | No | No | No | No |
| Checklist | Export reports | Yes | Yes | No | No | No | No | Yes | No | No | No | Role-permission only | No |
| Recurring | View series/audit | Yes | Yes | Yes | Yes | Yes | Yes | No | No | No | No | If scoped | No |
| Recurring | Create/edit/delete/pause/resume/generate/exceptions | Yes | Yes | Yes | Yes | No | No | No | No | No | No | Role-permission only | No |
| Chat | View/send DM/group message | Yes | Yes | No | No | No | No | No | No | Yes | Yes | Thread member only | No |
| Chat | Create DM/group | Yes | Yes | No | No | No | No | No | No | Yes | Yes | Role-permission only | No |
| Chat | Rename group/add/remove members | Yes | Yes | No | No | No | No | No | No | Yes | No | No | No |
| Share Links | Create link | Yes | Yes | No | No | No | No | No | No | No | No | Role-permission only | No |
| Share Links | View/revoke own links/update expiry | Yes | Yes | No | No | No | No | No | No | No | No | Own only | No |
| Share Links | View/revoke all links/restricted columns | Yes | Yes | No | No | No | No | No | No | No | No | No | No |
| Share Links | View public snapshot | No | No | No | No | No | No | No | No | No | No | No | Active link only |
| Notifications | View/mark/delete own | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Own only | No |
| Activity | View activity timeline | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes | If scoped | No |
| Admin Analytics | View/drilldown/export | Yes | Yes | No | No | No | No | No | No | No | No | No | No |
| Saved Views | Create/edit/delete/default own view | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Own only | No |

## Backend Enforcement

The backend uses:

- Generic EDOX guards in `app.core.permissions.evaluate_access`.
- TEAM action helpers in `app.core.team_permissions`.
- Object-level checks in `app.api.team` for project settings, approval decisions, checklist confirmation, chat thread management, attachment ownership, and restricted share-link columns.

## Frontend Enforcement

The frontend uses:

- Route gates in `App.tsx`.
- TEAM feature visibility in `TeamContext`.
- TEAM action helpers in `src/modules/team/permissions.ts`.

Frontend checks are for UX only. Backend checks are authoritative.

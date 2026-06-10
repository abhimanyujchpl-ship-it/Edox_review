# TEAM End-To-End Manual QA Script

## Purpose

This script validates the complete EDOX TEAM module across licensing, access assignment, client/project/task workflows, approvals, checklist, recurring tasks, chat, attachments, share links, analytics, exports, and regression coverage for existing EDOX modules.

Use this as the final manual QA runbook before production release. Record every actual run in the result table below.

## Test Environment

Fill these values before starting:

| Field | Value |
| --- | --- |
| QA date | |
| Tester | |
| Frontend URL | `http://127.0.0.1:5013` |
| Backend URL | `http://127.0.0.1:8016` |
| Browser | Chrome / Edge |
| Database | Local / Dev / Test |
| Workspace/license | |
| Master Admin login | |
| Admin login | |
| Limited user login | |
| Demo seed used | Yes / No |

## Preflight

Run these commands before browser QA:

```powershell
cd platform/backend
python -m unittest tests.test_team_permissions
```

```powershell
cd platform/frontend
npm run build
```

If using demo data:

```powershell
cd platform/backend
$env:EDOX_ENV="local"
python .\scripts\seed_team_demo.py --workspace-name "Default License"
```

Start services:

```powershell
cd platform/backend
.\run_backend_8016.ps1
```

```powershell
cd platform/frontend
npm run dev
```

## Test Data To Create

Use unique names per run to avoid collisions:

| Entity | Suggested Value |
| --- | --- |
| Client | `QA Client TEAM <YYYYMMDD-HHMM>` |
| Project | `QA TEAM Project <YYYYMMDD-HHMM>` |
| Task 1 | `QA Approval Task <YYYYMMDD-HHMM>` |
| Task 2 | `QA Reject Task <YYYYMMDD-HHMM>` |
| Checklist item | `QA Daily Checklist <YYYYMMDD-HHMM>` |
| Recurring series | `QA Weekly Series <YYYYMMDD-HHMM>` |
| Share link | `QA Share Link <YYYYMMDD-HHMM>` |

## Result Legend

- `PASS`: Actual result matched expected result.
- `FAIL`: Actual result did not match expected result.
- `BLOCKED`: Could not execute because of environment/data/credential issue.
- `N/A`: Not applicable for this environment or feature license.

## Master Result Table

| ID | Area | Test | Expected Result | Status | Issue / Evidence | Fix Applied | Retest Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1.1 | Master Admin | Create/edit license with TEAM module enabled | License saves and TEAM module is listed | | | | |
| 1.2 | Master Admin | Select only some TEAM internal features | Only selected TEAM features save on license | | | | |
| 1.3 | Master Admin | Assign license to admin | Admin receives license access immediately | | | | |
| 1.4 | Navigation | Login as assigned admin | TEAM appears as top-level module | | | | |
| 1.5 | Navigation | Open unlicensed TEAM feature URL manually | EDOX-style access denied appears | | | | |
| 2.1 | Admin Assignment | Admin creates/assigns limited TEAM user | User can log in and receives selected TEAM features | | | | |
| 2.2 | Admin Assignment | Login as limited user | Only assigned TEAM features appear | | | | |
| 2.3 | Admin Assignment | Open unassigned feature URL manually | Access denied, API blocked with clean 403 | | | | |
| 3.1 | Clients | Create client | Client is created and visible in clients list | | | | |
| 3.2 | Clients | Edit client | Updates save and activity is created where applicable | | | | |
| 3.3 | Client Dropdown | Select client in TEAM top dropdown | Selected client persists in TEAM pages | | | | |
| 3.4 | Client Filter | Open dashboard/projects/tasks with selected client | Data is filtered to selected client only | | | | |
| 4.1 | Projects | Create project linked to client | Project saves with client link and primary client | | | | |
| 4.2 | Projects | Add project members | Members appear with correct roles | | | | |
| 4.3 | Projects | Update project settings | Settings persist after refresh | | | | |
| 4.4 | Projects | Archive project | Project moves to archived state | | | | |
| 4.5 | Projects | Unarchive project | Project returns to active/list state | | | | |
| 5.1 | Tasks | Create task under project/client | Task saves with task code and inherited/selected client | | | | |
| 5.2 | Tasks | Assign user | Assignee saves and notification/activity is created | | | | |
| 5.3 | Tasks | Update stage/status | Task status/stage updates without validation errors | | | | |
| 5.4 | Tasks | Bulk update selected tasks | Bulk action applies only to selected tasks | | | | |
| 5.5 | Calendar | Drag task to another date | Due/target date updates and toast appears | | | | |
| 5.6 | Calendar | Refresh/reopen calendar | Date does not shift by one day | | | | |
| 5.7 | Tasks | Archive task | Task archives and can be filtered/hidden as designed | | | | |
| 5.8 | Tasks | Delete task | Confirmation appears and delete succeeds or soft-deletes | | | | |
| 6.1 | Approvals | Complete approval-required task | Approval request is created | | | | |
| 6.2 | Approvals | Approve task | Approval becomes Approved and task follows backend close rule | | | | |
| 6.3 | Approvals | Reject another task with reason | Approval becomes Rejected and reason is saved | | | | |
| 6.4 | Approvals | Reject without reason when required | Validation blocks submission | | | | |
| 6.5 | Approvals | Open audit log | Audit trail shows request, decision, comments | | | | |
| 7.1 | Checklist | Create checklist item | Item saves with client, title, frequency, effective date | | | | |
| 7.2 | Checklist | Assign user | Primary/secondary assignments save | | | | |
| 7.3 | Checklist | Open monthly grid | Occurrences show for selected month/client | | | | |
| 7.4 | Checklist | Confirm occurrence | Confirmation saves and status updates | | | | |
| 7.5 | Checklist | Late confirm missed occurrence | Admin-only modal requires reason and saves | | | | |
| 7.6 | Checklist | Open reports | Summary/detail/performance data loads | | | | |
| 7.7 | Checklist | Export report | CSV/Excel downloads successfully | | | | |
| 8.1 | Recurring | Create recurring series | Series saves with rule and template | | | | |
| 8.2 | Recurring | Preview occurrences | Next occurrences are shown before generation | | | | |
| 8.3 | Recurring | Generate task | Task instance is created once | | | | |
| 8.4 | Recurring | Generate same occurrence again | Duplicate generation is prevented | | | | |
| 8.5 | Recurring | Pause/resume series | Status changes and persists | | | | |
| 8.6 | Recurring | Add skip exception | Original occurrence is skipped | | | | |
| 8.7 | Recurring | Add move exception | Moved occurrence generates on new date | | | | |
| 9.1 | Chat | Create DM | DM thread appears | | | | |
| 9.2 | Chat | Create group | Group thread appears with members | | | | |
| 9.3 | Chat | Send message | Message appears in thread | | | | |
| 9.4 | Chat | Mention user | Mention renders and notification is created | | | | |
| 9.5 | Chat | Check unread count as other user | Unread count increments and mark-read works | | | | |
| 10.1 | Attachments | Upload safe file | File uploads with name/type/size/uploader/date | | | | |
| 10.2 | Attachments | Download file | Download succeeds for authorized user | | | | |
| 10.3 | Attachments | Delete file | Confirmation appears and soft delete succeeds | | | | |
| 10.4 | Attachments | Try unauthorized download/delete | Access denied or clean 403 | | | | |
| 11.1 | Share Links | Create public link | Link is created and copyable | | | | |
| 11.2 | Share Links | Create password-protected link | Password validation works and link is created | | | | |
| 11.3 | Share Links | Open public link | Public page shows only selected columns | | | | |
| 11.4 | Share Links | Open password link with wrong password | Unlock is blocked with clean error | | | | |
| 11.5 | Share Links | Open password link with correct password | Snapshot task data loads | | | | |
| 11.6 | Share Links | Revoke link | Link status becomes revoked | | | | |
| 11.7 | Share Links | Open revoked link | Public view is blocked/unavailable | | | | |
| 12.1 | Admin Analytics | Open as owner/admin | Metrics load | | | | |
| 12.2 | Admin Analytics | Apply filters | Cards/tables update to filtered scope | | | | |
| 12.3 | Admin Analytics | Open drilldowns | Drilldown navigates to filtered page/detail | | | | |
| 12.4 | Admin Analytics | Export | CSV/Excel downloads successfully | | | | |
| 12.5 | Admin Analytics | Open as non-admin | Access denied | | | | |
| 13.1 | Regression | Open Admin | Existing module loads normally | | | | |
| 13.2 | Regression | Open External Connectors | Existing module loads normally | | | | |
| 13.3 | Regression | Open Compliance | Existing module loads normally | | | | |
| 13.4 | Regression | Open GST Portal | Existing module loads normally | | | | |
| 13.5 | Regression | Open Finance Reporting | Existing module loads normally | | | | |
| 13.6 | Regression | Open Books Closure | Existing module loads normally | | | | |
| 13.7 | Regression | Open Tracker | Existing module loads normally | | | | |
| 13.8 | Regression | Open Books | Existing module loads normally | | | | |
| 13.9 | Regression | Open Builder To Portal | Existing module loads normally | | | | |
| 13.10 | Regression | Open Income Tax | Existing module loads normally | | | | |
| 13.11 | Regression | Open Payroll | Existing module loads normally | | | | |
| 13.12 | Regression | Verify EDOX entity selector | Entity selector still works and is separate from TEAM client selector | | | | |

## Detailed Steps

### 1. Master Admin

1. Login as Master Admin.
2. Create or edit a workspace/license.
3. Enable the `TEAM` module.
4. Select only a limited subset of TEAM internal features, for example Dashboard, Clients, Projects, Tasks.
5. Save the license.
6. Assign the license to an admin user.
7. Logout and login as that admin.
8. Confirm TEAM appears in the EDOX module list.
9. Confirm only selected TEAM features appear.
10. Manually open an unlicensed TEAM feature URL, for example `/team/chat`.
11. Confirm EDOX-style access denied is shown and the API is blocked.

### 2. Admin Access Assignment

1. Login as licensed admin.
2. Create or assign a normal user.
3. Grant limited TEAM feature access.
4. Login as the normal user.
5. Confirm only assigned TEAM sub-features appear.
6. Open unassigned feature URLs directly.
7. Confirm frontend access denied and backend `403`.

### 3. Client Flow

1. Go to `/team/clients`.
2. Create the QA client.
3. Edit client details.
4. Select the client from the TEAM client dropdown.
5. Go to dashboard, projects, and tasks.
6. Confirm data is scoped to the selected client.

### 4. Project Flow

1. Go to `/team/projects`.
2. Create the QA project linked to the QA client.
3. Open project detail.
4. Add members.
5. Update project settings.
6. Archive the project.
7. Unarchive the project.

### 5. Task Flow

1. Go to `/team/tasks`.
2. Create a task under the QA project.
3. Assign the limited user.
4. Change stage and status.
5. Select one or more tasks and run bulk update.
6. Go to `/team/calendar`.
7. Switch between due date and target date modes.
8. Drag the task to another date.
9. Refresh and confirm no one-day date shift.
10. Archive or delete the task after confirmation.

### 6. Approval Flow

1. Configure project/task settings so closure requires approval.
2. Complete an approval-required task.
3. Confirm an approval request appears in `/team/approvals`.
4. Approve one task.
5. Create/complete another task.
6. Reject it with a reason.
7. Attempt rejection without reason if rejection reason is required.
8. Open approval detail and audit log.

### 7. Checklist Flow

1. Go to `/team/checklist`.
2. Create a checklist item for the QA client.
3. Assign a user.
4. Open monthly grid.
5. Confirm an occurrence as an assigned user or admin.
6. Late confirm a missed occurrence as admin with reason.
7. Open reports.
8. Export CSV and Excel.

### 8. Recurring Flow

1. Go to `/team/recurring`.
2. Create a recurring series for the QA project.
3. Preview occurrences.
4. Generate now.
5. Confirm duplicate generate does not create duplicate task for same occurrence.
6. Pause and resume the series.
7. Add skip exception.
8. Add move exception.

### 9. Chat Flow

1. Go to `/team/chat`.
2. Create a DM.
3. Create a group thread.
4. Send a message.
5. Mention a user.
6. Login as mentioned user and confirm unread/mention notification.
7. Mark thread as read.

### 10. Attachments

1. Open a task/project/client detail page with attachments.
2. Upload a safe file under 10 MB.
3. Download the file.
4. Delete the file after confirmation.
5. Login as a user without access and confirm download/delete is blocked.

### 11. Share Link

1. Go to `/team/share-links`.
2. Create a public link with selected task columns.
3. Open the public link in a logged-out/incognito browser.
4. Confirm only selected columns are visible.
5. Create a password-protected link.
6. Try wrong password.
7. Try correct password.
8. Revoke the link.
9. Confirm the revoked link is blocked.

### 12. Admin Analytics

1. Login as owner/admin.
2. Open `/team/admin`.
3. Verify all tabs load.
4. Apply client/project/user/date/status/priority filters.
5. Click cards, project rows, user rows, and client rows.
6. Export CSV/Excel.
7. Login as non-admin and confirm access denied.

### 13. Regression

Open the existing top-level modules and confirm no white screen, sidebar issue, license issue, or entity selector regression:

- Admin
- External Connectors
- Compliance
- GST Portal
- Finance Reporting
- Books Closure
- Tracker
- Books
- Builder To Portal
- Income Tax
- Payroll

## Failure Handling

For every failed item:

1. Capture screenshot or console/network evidence.
2. Record the route, user, workspace, selected entity, selected TEAM client, and API response.
3. Fix only the defect caused by TEAM integration.
4. Re-run the failed item.
5. Re-run one adjacent regression check.
6. Update `Fix Applied` and `Retest Status`.

## Current Automated Preflight Run

This section should be updated after each QA run.

| Check | Command | Result | Notes |
| --- | --- | --- | --- |
| TEAM backend permission tests | `python -m unittest tests.test_team_permissions` | PASS | Ran 11 tests successfully from `platform/backend` |
| Frontend production build | `npm run build` | PASS | TypeScript and Vite production build completed from `platform/frontend` |
| Manual browser E2E | This document | BLOCKED | Requires running app, QA credentials, and test workspace/license state |

## Current Run Summary

| Category | Passed | Failed | Blocked | Notes |
| --- | ---: | ---: | ---: | --- |
| Automated preflight | 2 | 0 | 0 | TEAM permission tests and frontend build passed |
| Manual browser E2E | 0 | 0 | 13 | Browser workflow requires QA credentials and live workspace/license setup |

No failed automated items were found in this environment, so no code fixes or retests were required.

# Income Tax Documentation - Modules and Features

Last updated: 28-May-2026

## 3) Modules / Features

### 3.1 What this project consists of

1. Income Tax Session Manager page
- Starts/refreshes/logs out active portal sessions for both `deductor` and `tax_payer`.

2. Income Tax Operations page with tabs
- Filed Returns (ITR)
- E-Pay Tax
- Form 26AS
- AIS / TIS
- Filed Forms
- Saved Files
- Jobs / Logs

3. Backend route and service orchestration
- FastAPI endpoints under `/api/external-connectors/income-tax/*`
- Job queue + worker pattern for long automation tasks.

4. Automation engine
- Node + Playwright services run portal navigation and downloads.

5. Data persistence
- Filesystem for downloaded artifacts and diagnostics
- Postgres for metadata, tabular portal sync rows, and related records.

### 3.2 Completed till date (as present in repo on 28-May-2026)

Implemented and active through `platform/backend` + `platform/frontend`:

1. Session login/status/refresh/logout with workflow isolation.
2. ITR single and bulk download job flow.
3. Form 26AS prepare + download flow and export status flow.
4. AIS/TIS export job flow.
5. E-Pay Tax open/continue/sync/list/payment-history download flow.
6. Filed Forms sync/view-all/detail retrieval/detail document download flow.
7. Saved files list/view/download/delete flow.
8. Jobs listing and job detail polling flow.
9. Diagnostics capture for portal failures.

Partially implemented / limited:

1. `POST /income-tax/captcha/refresh` currently returns placeholder-style response.
2. `POST /income-tax/26as/view` intentionally disabled in production mode unless mock flag is enabled.

### 3.3 Submodule tab working process

1. Filed Returns tab (ITR)
- User selects year and document type.
- Backend verifies active session and queues job.
- Playwright opens filed returns, filters year, finds correct card, triggers download.
- File metadata is saved and visible in Saved Files + Filed Returns listing.

2. E-Pay Tax tab
- User loads applicable acts and selects one.
- Sync retrieves rows for Saved Drafts / Generated Challans / Payment History.
- Payment history document can be downloaded and linked with row metadata.
- Cached rows remain queryable even after session goes inactive.

3. Form 26AS tab
- Prepare step fetches or refreshes valid options (assessment years/view types).
- Download step submits selected year+view type and saves resulting file.
- Export path supports asynchronous job status tracking when used.
- Large on-demand cases return dedicated code and user message.

4. AIS / TIS tab
- User selects financial year and type (`AIS` or `TIS`).
- Backend queues export job and tracks progress.
- On completion, file metadata is added into scoped file list.

5. Filed Forms tab
- User selects applicable act and syncs available form rows.
- View All loads details for a selected form row.
- Detail-level documents (form/receipt/attachments as available) can be downloaded and attached to the detail row.

6. Saved Files tab
- Unified view of saved artifacts by scope (user + entity + workflow).
- Supports in-browser view (when MIME allows), download, and delete.
- Shows period/document/status metadata for quick audit.

7. Jobs / Logs tab
- Lists queued/running/completed/failed jobs for current scope.
- Used for progress visibility and troubleshooting when tasks are asynchronous.

### 3.4 Advantages of this tab-based design

1. Session-first control avoids repeated login prompts per action.
2. Separate tabs reduce operational confusion for users.
3. Scoped storage prevents cross-user/cross-company leakage.
4. Async jobs prevent UI freeze on long-running portal operations.
5. Cached DB-backed rows (ePay/Filed Forms) give continuity even when portal session is inactive.
6. Diagnostics snapshots improve support and RCA speed.

### 3.5 Playwright process (short explanation)

1. Open persistent Edge context with safe profile path.
2. Navigate portal login and submit credentials.
3. Detect CAPTCHA/OTP or portal blocking and move to `waiting_for_user` when needed.
4. Reuse active session for target flow (ITR/26AS/AIS/ePay/Filed Forms).
5. Capture download via direct event, popup event, or response fallback.
6. Save file + metadata, then return success/job status to API/UI.
7. On failure, capture diagnostics (HTML/screenshot) for debugging.

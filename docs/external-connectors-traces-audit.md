# External Connectors TRACES Audit

This audit is Go 2 of the Java Spring Boot readiness cleanup. It records the current TRACES runtime boundary before cleanup work starts.

## Current Boundary

| Layer | Current owner | Notes |
| --- | --- | --- |
| Public frontend | `platform/frontend` | TRACES screens call `/api/external-connectors/traces/*` through the platform API helper. The frontend single-surface guard now blocks direct browser calls to `4105`. |
| Public backend API | `platform/backend/app/modules/external-connectors/api/router.py` | Owns authenticated `/api/external-connectors/traces/*` routes and applies platform route protection. |
| Platform persistence wrapper | `platform/backend/app/modules/external-connectors/services/traces_service.py` | Owns entity access checks, trace tables, DB cache reads/writes, file archive paths, history downloads, and job logs. |
| Live browser automation | `modules/External_Connectors/Traces/backend` | Node/Express + Playwright process on local `4105`, started from the platform service when a live TRACES action needs it. |
| Separate Compliance TDS TRACES bridge | `platform/backend/app/modules/compliance/api/traces_session_proxy.py` | Mounts `modules/Compliance_TDS` TRACES routes through the platform backend. This is separate from External Connectors TRACES and should be included in the TDS/Flyway inventory. |

## Platform TRACES Route Groups

| Platform route group | Current behavior | Java migration classification |
| --- | --- | --- |
| `GET /traces/status/{entity_id}` | Fast status check; does not start Node. Reads live Node state only if `4105` is already alive, otherwise returns inactive. | Keep in backend. |
| `POST /traces/login`, `/traces/open-login` | Starts local Node service and opens TRACES login browser. Records account/session attempt in DB. | Public API stays in backend; live browser action should move to automation-agent boundary. |
| `POST /traces/refresh-captcha`, `/traces/captcha/refresh` | Calls Node Playwright captcha refresh. | Automation-agent boundary. |
| `POST /traces/submit-login` | Calls Node Playwright assisted login; updates platform session/account status. | Backend owns status persistence; browser action should move to automation-agent boundary. |
| `POST /traces/session-status` | Starts Node, reads live session state, syncs DB active/inactive status. | Split: backend status contract stays; live session check should become agent status. |
| `POST /traces/downloads/fetch`, `/traces/fetch-rows`, `/traces/request-number`, `/traces/date-range` | Uses platform DB cache when inactive; calls Node for live row fetch when session is active, then persists rows. | Backend owns cached rows and persistence; live portal fetch should move to automation-agent boundary. |
| `POST /traces/downloads/download`, `/traces/download` | Calls Node for live file download, then archives file and stores download history in platform storage tables. | Backend owns archive/history contract; live file acquisition should move to automation-agent boundary. |
| `POST /traces/downloads/redownload` | Serves archived file if present; otherwise falls back to live download. | Keep cached serving in backend; live fallback should move to automation-agent boundary. |
| `POST /traces/downloads/select-row`, `/traces/select-row` | Calls Node to select a requested-download row in the live TRACES browser. | Automation-agent boundary. |
| `DELETE /traces/downloads/{download_id}` | Platform DB/file cleanup only. | Keep in backend. |
| `POST /traces/statements/fetch`, `/traces/statement-status` | `viewAll` can merge DB rows; filtered/live modes call Node and persist statement rows. | Backend owns DB rows; live portal fetch should move to automation-agent boundary. |
| `POST /traces/logout`, `/traces/close-session` | Calls Node to close session and marks platform DB inactive. | Split: backend owns status update; live close should become agent command. |
| `GET/POST /traces/downloads/cache`, `/traces/cached-rows` | Platform DB cache only. | Keep in backend. |
| `GET /traces/downloads/history*`, `DELETE /traces/downloads/history/{document_id}` | Platform archive/history only. | Keep in backend. |
| `POST /traces/taxpayer/tax-credit/view-download` | Calls Node taxpayer browser flow, then archives returned Form 26AS/tax-credit document. | Backend owns history/archive; live browser action should move to automation-agent boundary. |
| `GET/DELETE /traces/taxpayer/tax-credit/history*` | Platform history/archive only. | Keep in backend. |
| `POST /traces/taxpayer/form26as/confirm-request`, `/cancel-request` | Calls Node taxpayer browser flow. | Automation-agent boundary. |

## Node `4105` Responsibilities

The legacy/local Node service currently owns:

- Playwright browser lifecycle and in-memory TRACES sessions.
- CAPTCHA capture/refresh and assisted login submission.
- Deductor requested-download rows and statement-status row extraction.
- Requested-download row selection and ZIP download.
- Taxpayer TRACES login, tax-credit/Form 26AS view/download, confirm-request, and cancel-request flows.
- Short-lived JSON row caches under `modules/External_Connectors/Traces/backend/src/storage/entities/*/temp`.

It should not become part of the Spring Boot backend. Rewriting portal browser automation in Java would increase risk and does not help the single public backend goal.

## Platform-Owned Persistence To Move To Flyway

`traces_service.py` still creates or alters these tables at runtime:

- `trace_accounts`
- `trace_sessions`
- `trace_download_requests`
- `trace_downloads`
- `trace_statement_status`
- `trace_job_logs`
- `downloaded_documents`
- `requested_download_rows_cache`
- `statement_status_rows_cache`
- `traces_requested_downloads`
- `traces_statement_status`
- statement filter tables
- `traces_download_history`
- `traces_taxpayer_tax_credit_history`
- `traces_taxpayer_form26as_requests`

`platform/backend/app/main.py` also owns older external-connector tables:

- `external_connectors`
- `client_connector_credentials`
- `external_connector_client_access`
- `connector_fetch_logs`
- `traces_fetched_data`

These tables should be part of the External Connectors/TDS schema ownership inventory in Go 5 and the runtime DDL cleanup plan in Go 6.

## Frontend Findings

Current active TRACES frontend calls in `platform/frontend/src/modules/external-connectors/services/tracesApi.ts` use platform-relative `/external-connectors/traces/*` URLs. Blob downloads also use the configured platform API base and do not call `4105` directly.

There is an older `platform/frontend/src/modules/external-connectors/pages/TracesPage.tsx` that references legacy-style endpoints such as `/external-connectors/traces/session`, `/check-connection`, `/authenticate`, `/fetch`, `/data`, `/logs`, and `/export`. It does not appear in the current platform route tree used by `App.tsx`, but it should be retired or remapped during Go 3/Go 8 so stale routes do not confuse the Java contract.

## Recommended Go 3 Decision

Use this split:

- Keep `/api/external-connectors/traces/*` as the public backend contract.
- Keep DB cache, history, file serving, status summaries, and entity authorization in the backend.
- Stop treating `4105` as a normal backend sidecar for Java planning.
- Convert live TRACES browser actions to an explicit workstation/browser automation boundary, preferably through the existing `/api/automation-agent/*` job model.
- Until that conversion is implemented, classify `4105` as a temporary local automation adapter that must never receive public browser traffic.

Go 3 implemented this classification in `platform/backend/app/modules/external-connectors/services/traces_service.py`:

- `TRACES_LOCAL_AUTOMATION_ENABLED=false` disables local live TRACES browser automation from the platform backend.
- `TRACES_LOCAL_AUTOMATION_AUTO_START=false` prevents FastAPI from launching the temporary Node adapter.
- `TRACES_LOCAL_AUTOMATION_URL` controls the temporary adapter URL, defaulting to `http://127.0.0.1:4105`.
- Node child processes launched by FastAPI receive `TRACES_AUTOMATION_BOUNDARY=temporary-local-adapter`.

Not recommended:

- Rewriting the Playwright TRACES portal automation directly in Spring Boot.
- Exposing `4105` as a public API.
- Keeping hidden auto-start sidecar behavior in the final Java backend.

## Contract Gaps

Before Java migration, add or document contract locks for:

- inactive session status shape;
- cached requested-download rows shape;
- live fetch fallback-to-cache behavior;
- file download response behavior;
- taxpayer tax-credit history shape;
- not-found/delete behavior for history documents;
- route registration for current active TRACES screens only.

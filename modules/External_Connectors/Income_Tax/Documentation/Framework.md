# Income Tax Documentation - Framework

Last updated: 28-May-2026

## 1) Framework

### 1.1 Overall Architecture

Income Tax connector in this repository uses a layered architecture:

1. Frontend (React + TypeScript)
- Path: `platform/frontend/src/modules/external-connectors/pages/income-tax`
- Main pages:
  - `IncomeTaxSessionManagerPage.tsx`
  - `IncomeTaxPage.tsx`
- UI tabs:
  - Filed Returns
  - E-Pay Tax
  - Form 26AS
  - AIS / TIS
  - Filed Forms
  - Saved Files
  - Jobs / Logs

2. API Layer (FastAPI, Python)
- Path: `platform/backend/app/modules/external-connectors/api/router.py`
- Base route: `/api/external-connectors/income-tax`
- Handles auth context, entity/company access checks, validation, and API responses.

3. Income Tax Service Layer (Python)
- Path: `platform/backend/app/modules/external-connectors/services/income_tax_service.py`
- Responsibilities:
  - Session management (deductor/tax_payer)
  - Queue and job worker orchestration
  - Calling Node.js automation CLI processes
  - Persisting files and metadata
  - Syncing ePay and Filed Forms structured data

4. Automation Layer (Node.js + Playwright)
- Path: `modules/External_Connectors/Income_Tax/backend/src`
- Uses Microsoft Edge channel (`msedge`) with visible browser (`headless: false`).
- Contains portal automation services:
  - login flow
  - ITR downloads
  - Form 26AS flow
  - AIS/TIS flow
  - ePay Tax and Filed Forms portal traversal

5. Storage Layer
- File storage: `modules/External_Connectors/Income_Tax/backend/data/...`
- Metadata: Postgres tables (created/maintained by backend service)
  - `income_tax_saved_files`
  - `income_tax_epay_tax_rows`
  - `income_tax_epay_applicable_acts`
  - `income_tax_form26as_options`
  - `income_tax_filed_forms`
  - `income_tax_filed_form_details`

### 1.2 Runtime Scope Model

- Scoped by:
  - `user_id` (authenticated EDOX user)
  - `entity_id/company_id` (selected company)
  - `workflowType` (`deductor` or `tax_payer`)
- This scope is enforced in API and storage operations.

### 1.3 Job and Session Model

- Long-running automation runs as jobs (`queued`, `running`, `waiting_for_user`, `completed`, `failed`).
- Session Manager creates/reuses a Playwright-backed active portal session.
- Feature tabs reuse the active session (no repeated credential prompt per action).

### 1.4 Important Note

- `modules/External_Connectors/Income_Tax/backend/src/controllers/*` includes older scaffold/stub controllers.
- Current live integration path used by app UI is the FastAPI implementation in:
  - `platform/backend/app/modules/external-connectors/api/router.py`
  - `platform/backend/app/modules/external-connectors/services/income_tax_service.py`

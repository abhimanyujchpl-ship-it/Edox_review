# Income Tax Documentation - Deployment

Last updated: 28-May-2026

## 5) Deployment

### 5.1 Pre-deployment checklist

1. Backend virtual environment exists:
- `platform/backend/.venv`

2. Backend dependencies installed:
- `platform/backend/requirements.txt`

3. Frontend dependencies installed:
- `platform/frontend/package.json`

4. Income Tax module dependencies installed:
- `modules/External_Connectors/Income_Tax/package.json`

5. Microsoft Edge is installed on deployment host.

6. Database is reachable and credentials are configured.

7. Host has read/write access to:
- `modules/External_Connectors/Income_Tax/backend/data/*`

### 5.2 Local deployment/run steps

1. Start backend
- Run: `platform/backend/run_backend.ps1`
- Default backend port from script: `8016`

2. Start frontend
- Run: `platform/frontend/run_frontend_5013.ps1`
- Default frontend port: `5013`

3. Open app route
- Session Manager:
  - `/module/external-connectors/income-tax/session-manager`
- Main tabs:
  - `/module/external-connectors/income-tax/deductor`
  - `/module/external-connectors/income-tax/tax-payers`

### 5.3 API verification after deploy

Run smoke checks:

1. Health
- `GET /api/external-connectors/income-tax/health`

2. Session status
- `GET /api/external-connectors/income-tax/session/status`

3. Years
- `GET /api/external-connectors/income-tax/years`

4. Tabs backend checks
- ITR: `/itr/download`, `/itr/bulk-download`
- Form26AS: `/26as/prepare`, `/26as/download`, `/26as/export-status/{jobId}`
- AIS: `/ais/export`
- ePay: `/epay/acts`, `/epay/rows`, `/epay/sync`
- Filed Forms: `/filed-forms/list`, `/filed-forms/sync`, `/filed-forms/view-all`
- Files/Jobs: `/files`, `/jobs`

### 5.4 Production cautions

1. `26as/view` should remain disabled unless intentionally running mock mode.
2. Ensure job worker thread and Node session daemon can start on host.
3. Monitor disk growth under `backend/data/diagnostics` and `backend/data/tmp`.
4. Keep entity access checks enabled (do not bypass permission checks).

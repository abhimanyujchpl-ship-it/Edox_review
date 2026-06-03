# Income Tax Documentation - Requirement

Last updated: 28-May-2026

## 2) Requirement

### 2.1 Environment Requirements

1. OS
- Windows environment recommended (current scripts and browser flow are Windows-oriented).

2. Browser
- Microsoft Edge must be installed.
- Playwright is configured to launch channel `msedge`.

3. Backend Runtime
- Python virtual environment in `platform/backend/.venv`.
- Required Python dependencies from:
  - `platform/backend/requirements.txt`

4. Frontend Runtime
- Node.js + npm available.
- Frontend dependencies from:
  - `platform/frontend/package.json`

5. Income Tax Automation Runtime
- Node dependencies in:
  - `modules/External_Connectors/Income_Tax/package.json`
- Playwright dependency must be installed for automation scripts.

6. Database
- PostgreSQL required for structured metadata/job-related records.
- `run_backend.ps1` can optionally start DB container from repo `docker-compose.yml`.

### 2.2 Access and Security Requirements

1. User must be authenticated in EDOX.
2. Selected company/entity must be available and permission-validated.
3. Portal credentials are required for session login:
- `portalUserId` (TAN/PAN as per workflow)
- `portalPassword`
4. Credentials are for active automation flow only (not for plaintext storage persistence).

### 2.3 Functional Requirements (Input)

1. workflowType
- `deductor` or `tax_payer`

2. Session Requirement
- Most tab actions require active session.
- If inactive/expired, API returns session-required type errors and user must login again.

3. Action-specific inputs
- ITR: assessment year + document kind
- Form 26AS: year + view type
- AIS/TIS: financial year + document type
- ePay / Filed Forms: applicable acts and row context

### 2.4 Filesystem Requirements

Automation writes under:
- `modules/External_Connectors/Income_Tax/backend/data/downloads`
- `modules/External_Connectors/Income_Tax/backend/data/diagnostics`
- `modules/External_Connectors/Income_Tax/backend/data/tmp`
- `modules/External_Connectors/Income_Tax/backend/data/metadata`

Ensure service account/user has read/write permission to these directories.

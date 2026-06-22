# TRACES Requirement

## Mandatory Prerequisites
- Windows machine with PowerShell
- Node.js + npm
- Python virtual environment for platform backend (`platform/backend/.venv`)
- PostgreSQL (local or Docker-backed)

## Project Access Requirements
- Valid EDOX user with entity access
- Valid TRACES credentials:
  - Deductor flow: TAN + password
  - Taxpayer flow: PAN + password
- Manual CAPTCHA entry by user during login

## Environment Requirements
Create/verify:
- `modules/External_Connectors/Traces/backend/.env`
  - `TRACES_LOGIN_URL=https://traces.tdscpc.gov.in/auth/login/loginScreen`
  - `PORT=4105`
  - `DOWNLOAD_TEMP_ROOT=./src/storage/entities`
- `platform/backend/.env`
  - `DATABASE_URL` must be valid
  - auth/license keys as required by platform backend
  - `TRACES_LOCAL_AUTOMATION_ENABLED=true` while the temporary local adapter is still used
  - `TRACES_LOCAL_AUTOMATION_AUTO_START=true` only when FastAPI may start the temporary adapter automatically
  - `TRACES_LOCAL_AUTOMATION_URL=http://127.0.0.1:4105`

## Installation Requirements
Run once:
```powershell
cd modules/External_Connectors/Traces/backend
npm install
```

```powershell
cd platform/frontend
npm install
```

## Runtime Requirement Checklist
- [ ] Platform backend running on `8116`
- [ ] Traces Node automation reachable on `4105` only as a temporary local automation adapter during the Java-readiness cleanup
- [ ] Selected entity is set in UI
- [ ] Login session opened before fetch/download actions

For the current consolidation plan, public browser and API traffic must continue to use `platform/frontend` and `platform/backend`; do not expose `4105` as a public backend. The Java-readiness audit is tracked in `dump/docs/01-consolidation-history/external-connectors-traces-audit.md`.

Set `TRACES_LOCAL_AUTOMATION_AUTO_START=false` to stop FastAPI from launching the Node adapter. Set `TRACES_LOCAL_AUTOMATION_ENABLED=false` when live TRACES browser actions are routed through a dedicated automation-agent boundary.

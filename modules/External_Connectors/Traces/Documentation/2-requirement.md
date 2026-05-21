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
- [ ] Platform backend running on `8016`
- [ ] Traces Node automation reachable on `4105` (started automatically via platform service when needed)
- [ ] Selected entity is set in UI
- [ ] Login session opened before fetch/download actions

# Deployement

## Local Deployment (Recommended For Development)
From repo root:
```powershell
.\start-backends.ps1
```
This starts platform backend (and other enabled backends) in background.

Frontend:
```powershell
cd platform/frontend
npm run dev
```

Stop services:
```powershell
.\stop-backends.ps1
```

## Standalone TRACES Backend (Optional)
```powershell
cd modules/External_Connectors/Traces/backend
npm install
node src/server.js
```

Health check:
```powershell
Invoke-RestMethod http://127.0.0.1:4105/api/health
```

## Pre-Deployment Checklist
- [ ] `platform/backend/.env` and DB connectivity verified
- [ ] Traces backend env values verified (`PORT`, `TRACES_LOGIN_URL`)
- [ ] Entity access rules validated
- [ ] Download/archive paths writable
- [ ] Basic login + fetch + download smoke test passed

# Code Commands (Developer Cheat Sheet)

## Daily Start/Stop
```powershell
.\start-backends.ps1
.\stop-backends.ps1
```

## Frontend
```powershell
cd platform/frontend
npm run dev
npm run build
```

## Platform Backend
```powershell
cd platform/backend
.\run_backend.ps1
```

Direct uvicorn run:
```powershell
cd platform/backend
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 0.0.0.0 --port 8016
```

## TRACES Node Automation Backend
```powershell
cd modules/External_Connectors/Traces/backend
npm install
npm start
```

## Quick Health / API Checks
```powershell
Invoke-RestMethod http://127.0.0.1:4105/api/health
```

```powershell
Invoke-RestMethod -Method Get http://127.0.0.1:8016/api/external-connectors/health
```

## Useful Debug Commands
```powershell
git status --short
git diff --stat -- modules/External_Connectors/Traces
```

```powershell
rg -n "TODO|FIXME|placeholder" platform/frontend/src/modules/external-connectors/pages/traces
```

```powershell
Get-Content .runtime/logs/platform_backend.err.log -Tail 200
```

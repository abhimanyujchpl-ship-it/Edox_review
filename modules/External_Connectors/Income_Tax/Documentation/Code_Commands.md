# Income Tax Documentation - Code Commands

Last updated: 28-May-2026

## 6) Code (Main developer commands)

### 6.1 Start application stack

```powershell
# Backend
Set-Location "C:\Ranju\EDOX_from Git\Edox_2.0_Version2\EDOX_2.0\platform\backend"
.\run_backend.ps1
```

```powershell
# Frontend
Set-Location "C:\Ranju\EDOX_from Git\Edox_2.0_Version2\EDOX_2.0\platform\frontend"
npm run dev
```

### 6.2 Install dependencies

```powershell
# Frontend deps
Set-Location "C:\Ranju\EDOX_from Git\Edox_2.0_Version2\EDOX_2.0\platform\frontend"
npm install
```

```powershell
# Income Tax automation deps
Set-Location "C:\Ranju\EDOX_from Git\Edox_2.0_Version2\EDOX_2.0\modules\External_Connectors\Income_Tax"
npm install
```

### 6.3 Income Tax Node automation CLI commands

```powershell
Set-Location "C:\Ranju\EDOX_from Git\Edox_2.0_Version2\EDOX_2.0\modules\External_Connectors\Income_Tax"
```

1. Login test

```powershell
'{"portalUserId":"ABCDE1234F","portalPassword":"******","entityId":"17","userId":"57"}' | npm run login-test
```

2. ITR single download

```powershell
'{"portalUserId":"ABCDE1234F","portalPassword":"******","entityId":"17","userId":"57","assessmentYear":"A.Y. 2024-25","documentKind":"receipt"}' | npm run itr-download
```

3. ITR bulk download

```powershell
'{"portalUserId":"ABCDE1234F","portalPassword":"******","entityId":"17","userId":"57","assessmentYears":["A.Y. 2024-25","A.Y. 2023-24"],"documentKind":"receipt","mode":"bulk"}' | npm run itr-download
```

4. Form 26AS export

```powershell
'{"portalUserId":"ABCDE1234F","portalPassword":"******","entityId":"17","userId":"57","assessmentYear":"A.Y. 2024-25","viewAs":"HTML"}' | npm run form26as-export
```

5. AIS export

```powershell
'{"portalUserId":"ABCDE1234F","portalPassword":"******","entityId":"17","userId":"57","financialYear":"FY 2024-25","documentType":"AIS"}' | npm run ais-export
```

### 6.4 Session manager daemon command (Node)

```powershell
Set-Location "C:\Ranju\EDOX_from Git\Edox_2.0_Version2\EDOX_2.0\modules\External_Connectors\Income_Tax"
node .\backend\src\cli\sessionManager.cli.js
```

Example input line (stdin JSON):

```json
{"requestId":"req-1","action":"get_session_status","payload":{"userId":"57","entityId":"17","workflowType":"deductor"}}
```

### 6.5 Useful quick checks

```powershell
# Current git changes
git status --short
```

```powershell
# Find income-tax routes in backend
rg -n "income-tax/" platform/backend/app/modules/external-connectors/api/router.py
```

```powershell
# Find diagnostics
Get-ChildItem "C:\Ranju\EDOX_from Git\Edox_2.0_Version2\EDOX_2.0\modules\External_Connectors\Income_Tax\backend\data\diagnostics"
```

# Income Tax Documentation - Testing and Debugging

Last updated: 28-May-2026

## 7) Testing and Debugging

### 7.1 Functional testing checklist

1. Session Manager
- Login with valid deductor credentials.
- Login with valid tax payer credentials.
- Verify session timer and active status.
- Logout selected workflow and verify status becomes inactive.

2. Filed Returns (ITR)
- Run single-year download.
- Run bulk download with 2+ years.
- Verify output in Saved Files and Filed Returns list.

3. Form 26AS
- Prepare options while session is active.
- Download with valid year + view type.
- Validate large on-demand scenario handling message.

4. AIS/TIS
- Export for one financial year.
- Verify job completion and file entry.

5. E-Pay Tax
- Sync rows for selected applicable act.
- Validate payment history document download behavior.

6. Filed Forms
- Sync rows by applicable act.
- Open View All on one row.
- Download one detail document and verify metadata link.

7. Saved Files and Jobs
- View/download/delete file.
- Validate job history list and detail response.

### 7.2 API-level sanity tests

Run at least these routes after deployment:

1. `/income-tax/health`
2. `/income-tax/session/status`
3. `/income-tax/years`
4. `/income-tax/itr/download`
5. `/income-tax/26as/prepare`
6. `/income-tax/ais/export`
7. `/income-tax/epay/rows`
8. `/income-tax/filed-forms/list`
9. `/income-tax/files`
10. `/income-tax/jobs`

### 7.3 Main debug locations

1. Diagnostics screenshots/html
- `modules/External_Connectors/Income_Tax/backend/data/diagnostics`

2. Downloads
- `modules/External_Connectors/Income_Tax/backend/data/downloads`

3. Temp profile and fallback artifacts
- `modules/External_Connectors/Income_Tax/backend/data/tmp`

4. Node automation sources
- `modules/External_Connectors/Income_Tax/backend/src/services/portal`

5. API routing and error mapping
- `platform/backend/app/modules/external-connectors/api/router.py`

### 7.4 Common errors and meaning

1. `SESSION_REQUIRED` / `SESSION_INACTIVE`
- Active Income Tax session missing. Login again from Session Manager.

2. `SESSION_BUSY`
- Another long action already running for same scope.

3. `WAITING_FOR_USER`
- CAPTCHA/OTP/manual portal action pending in visible Edge window.

4. `PORTAL_INVALID_USER_ID`
- Portal rejected user id/PAN/TAN input.

5. `PORTAL_INVALID_PASSWORD`
- Portal rejected password.

6. `FORM26AS_LARGE_ON_DEMAND_REQUIRED`
- Direct 26AS download not available; on-demand request path required.

7. `AUTOMATION_RUNNER_MISSING`
- Node/Playwright automation runtime not available on host.

### 7.5 Debug commands

```powershell
# List recent diagnostics
Get-ChildItem "C:\Ranju\EDOX_from Git\Edox_2.0_Version2\EDOX_2.0\modules\External_Connectors\Income_Tax\backend\data\diagnostics" |
  Sort-Object LastWriteTime -Descending |
  Select-Object -First 20
```

```powershell
# Find income-tax service route handlers
rg -n "def income_tax_" "C:\Ranju\EDOX_from Git\Edox_2.0_Version2\EDOX_2.0\platform\backend\app\modules\external-connectors\api\router.py"
```

```powershell
# Find Playwright flow points
rg -n "export async function" "C:\Ranju\EDOX_from Git\Edox_2.0_Version2\EDOX_2.0\modules\External_Connectors\Income_Tax\backend\src\services\portal"
```

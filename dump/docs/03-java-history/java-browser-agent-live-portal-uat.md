# Java Browser Agent Live Portal UAT

## Purpose

This checklist is for the final external validation go after the Java Browser Automation Agent foundation is complete.

The local fixture tests prove the Java agent selector/download plumbing. This live UAT proves the real GST, TRACES, and Income Tax portals still match the expected visible-browser behavior after login, CAPTCHA, OTP, and portal redirects.

## Current Readiness

- Java backend: `http://127.0.0.1:8126`
- Frontend: `http://127.0.0.1:5513`
- Java Browser Agent package:
  - `modules/browser_automation_agent_java/target/jpackage/EdoxBrowserAgent/EdoxBrowserAgent.exe`
  - `modules/browser_automation_agent_java/target/dist/EdoxBrowserAgent-0.1.0-win-x64.zip`
- Local packaged self-tests already passed:
  - GST IMS fixture: saved two JSON files.
  - TRACES requested-download fixture: saved one ZIP file.
  - Income Tax Form 26AS fixture: saved one PDF file.

## Rules

- Do not commit portal passwords, OTPs, CAPTCHA text, TAN/PAN passwords, or downloaded client files.
- Prefer frontend-created jobs during UAT so the normal user workflow is tested.
- Use API-created jobs only as a fallback when the frontend does not expose the exact workflow button yet.
- Keep browser execution in the local Java Browser Agent. Do not move visible browser work into Spring Boot.
- If a portal page differs from the fixture selectors, record the screenshot path and job result before changing selectors.

## Agent Startup

Use the packaged executable for live UAT:

```powershell
$env:EDOX_AGENT_API_BASE = "http://127.0.0.1:8126/api"
$env:EDOX_AGENT_DEFAULT_HEADLESS = "false"
$env:EDOX_AGENT_WORK_DIR = "C:\Projects\Edox_JV_Conv\Edox 2.0 JV_Conv\dump\tmp\browser-agent-live-uat"
.\modules\browser_automation_agent_java\target\jpackage\EdoxBrowserAgent\EdoxBrowserAgent.exe --bootstrap-only
```

Normal pairing path:

1. Run the packaged agent without `--bootstrap-only`.
2. Copy the displayed pair code.
3. Open the frontend on `http://127.0.0.1:5513`.
4. Complete Browser Agent pairing from the UI.
5. Re-run the packaged agent from the same `EDOX_AGENT_WORK_DIR`.

Fallback development token path, only for local validation:

```powershell
$env:EDOX_AGENT_TOKEN = "change-me-agent-token"
$env:EDOX_AGENT_MODULES = "gst,traces,income_tax"
.\modules\browser_automation_agent_java\target\jpackage\EdoxBrowserAgent\EdoxBrowserAgent.exe --loop
```

## UAT Order

Run one portal at a time. Start with login/session creation, then run the download/action job against the same `session_key`.

### 1. GST Portal IMS

Goal: prove GST login/session reuse and IMS download behavior.

Preferred action sequence:

1. Queue `gst:prepare_login` or `gst:login_wait`.
2. In the visible browser, complete GST login, CAPTCHA, OTP, and any required portal prompts.
3. Queue `gst:gst_returns_dashboard`.
4. Queue `gst:gst_ims_download_wait`.
5. Confirm the job result has:
   - `status = completed`
   - `gst_navigation`
   - `downloaded_files`
   - screenshot path

Suggested payload shape:

```json
{
  "module": "gst",
  "action": "gst_ims_download_wait",
  "requires_user": true,
  "headless": false,
  "payload": {
    "session_key": "gst-live-<gstin>",
    "gstin": "<gstin>",
    "manual_login_wait_ms": 120000,
    "manual_download_wait_ms": 120000,
    "gst_target": "ims_offline_download",
    "download_mode": "download_available",
    "ims_auto_click": true
  }
}
```

Pass criteria:

- GST authenticated page is reached or login-required status is correctly reported.
- IMS page navigation attempts are recorded.
- If a file is available, a JSON download is saved.
- If generation is accepted but file is not ready, result status clearly says generation happened and retry is required.

### 2. TRACES Requested Downloads

Goal: prove TRACES login/session reuse, request search, row selection, and ZIP download.

Preferred action sequence:

1. Queue `traces:prepare_login` or `traces:login_wait`.
2. In the visible browser, complete TRACES login, CAPTCHA, OTP, and landing-page prompts.
3. Queue `traces:traces_requested_downloads`.
4. Queue `traces:traces_download_wait` with a known available request number.
5. Confirm the job result has:
   - `status = completed`
   - `traces_navigation`
   - `downloaded_files`
   - screenshot path

Suggested payload shape:

```json
{
  "module": "traces",
  "action": "traces_download_wait",
  "requires_user": true,
  "headless": false,
  "payload": {
    "session_key": "traces-live-<tan-or-pan>",
    "tan": "<tan>",
    "request_number": "<available-request-number>",
    "manual_login_wait_ms": 120000,
    "manual_download_wait_ms": 120000,
    "traces_auto_click": true
  }
}
```

Pass criteria:

- TRACES requested-download page is reached or login-required status is correctly reported.
- Request number is filled and searched.
- Matching row is selected.
- ZIP download is saved when the portal emits a browser download event.

### 3. Income Tax Form 26AS

Goal: prove Income Tax login/session reuse, Form 26AS navigation, assessment-year selection, view type selection, and PDF download.

Preferred action sequence:

1. Queue `income_tax:prepare_login` or `income_tax:login_wait`.
2. In the visible browser, complete Income Tax login, CAPTCHA, OTP, and any redirect/consent prompt.
3. Queue `income_tax:income_tax_form26as`.
4. Queue `income_tax:income_tax_form26as_download_wait`.
5. Confirm the job result has:
   - `status = completed`
   - `income_tax_navigation`
   - `downloaded_files`
   - screenshot path

Suggested payload shape:

```json
{
  "module": "income_tax",
  "action": "income_tax_form26as_download_wait",
  "requires_user": true,
  "headless": false,
  "payload": {
    "session_key": "income-tax-live-<pan>",
    "pan": "<pan>",
    "assessment_year": "2025-26",
    "view_as": "PDF",
    "manual_login_wait_ms": 120000,
    "manual_download_wait_ms": 120000,
    "income_tax_auto_click": true
  }
}
```

Pass criteria:

- Income Tax Form 26AS or redirected TRACES Form 26AS page is reached, or login-required status is correctly reported.
- Assessment year is selected.
- View type is selected.
- PDF/download control is clicked.
- PDF download is saved when the portal emits a browser download event.

## API Fallback For Queueing Jobs

Use this only if the frontend does not expose the exact UAT action. Replace placeholders at runtime; do not save real secrets in files.

```powershell
$token = "<paste-edox-access-token>"
$headers = @{
  Authorization = "Bearer $token"
  "Content-Type" = "application/json"
}
$body = @{
  module = "income_tax"
  action = "income_tax_form26as_download_wait"
  requires_user = $true
  headless = $false
  payload = @{
    session_key = "income-tax-live-ABCDE1234F"
    pan = "ABCDE1234F"
    assessment_year = "2025-26"
    view_as = "PDF"
    manual_login_wait_ms = 120000
    manual_download_wait_ms = 120000
    income_tax_auto_click = $true
  }
} | ConvertTo-Json -Depth 8
Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:8126/api/automation-agent/jobs" -Headers $headers -Body $body
```

## Evidence Table

| Portal | Action | Session Key | Result | Download Count | Screenshot Path | Notes |
| --- | --- | --- | --- | ---: | --- | --- |
| GST | `gst_ims_download_wait` | Pending | Pending | Pending | Pending | Pending live login |
| TRACES | `traces_download_wait` | Pending | Pending | Pending | Pending | Pending live login |
| Income Tax | `income_tax_form26as_download_wait` | Pending | Pending | Pending | Pending | Pending live login |

## Stop Conditions

Stop and record evidence before changing code if:

- Portal login, CAPTCHA, or OTP cannot be completed.
- A portal blocks automation because of browser/session policy.
- The portal page structure has changed and selectors fail.
- The portal starts generation but does not provide a file in the wait window.
- The browser downloads a file but Playwright does not capture the download event.

## Completion Criteria

Live portal UAT is complete only when:

- All three portal flows have either passed or have documented portal-side blockers.
- Any selector changes needed by live portal pages are committed.
- Java backend tests still pass after selector changes.
- The go-wise plan is updated with final live UAT evidence.

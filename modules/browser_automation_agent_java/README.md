# Edox Java Browser Automation Agent

Local Java agent for Edox browser automation.

This module is intentionally separate from `platform/java-backend`. The Spring Boot backend owns pairing, job queue, status, workflow source, and results. This local agent runs on the user's machine so visible browser tasks can handle CAPTCHA, OTP, downloads, and manual portal interaction.

## Current Status

Go 15 baseline is in place:

- Maven Java project.
- Java entry point.
- Environment-based API base configuration.
- Local agent root path detection.
- Development run scripts.
- Persisted local config/state files.
- Stable generated agent id.
- Runtime logs/downloads directory creation.
- Config validation with nonzero launcher failure for invalid API URLs.
- Backend HTTP client for `/api/automation-agent/*`.
- Pair-code start and poll flow.
- Token persistence after frontend pair completion.
- Register call when a token exists.
- Heartbeat call after registration.
- Explicit job polling with `--once` or `--loop`.
- Job status update, complete API support, and fail API support.
- Playwright Java visible browser runtime.
- Local browser self-test command.
- Portal smoke navigation for GST, TRACES, and Income Tax login pages.
- Screenshot capture into the local agent work directory.
- Per-job persistent browser profile, downloads, and screenshot folders.
- `browser_opened` backend status event before portal navigation.
- Completed live backend queue smokes for GST, TRACES, and Income Tax with a visible Edge browser.
- Windows `jpackage` app-image build script.
- Packaged executable verification with visible browser runtime.
- Packaged executable queue smoke verification against Spring Boot.
- Spring Boot `/api/automation-agent/download` can serve the generated Java package.
- Retired Node/C# browser agent source is archived under `dump/browser-automation-agent-node-reference` for reference only.
- Credential-aware actions are wired:
  - `prepare_login`
  - `login_wait`
  - `download_wait`
- GST post-login actions are wired:
  - `gst_returns_dashboard`
  - `gst_ims_download_wait`
- TRACES post-login actions are wired:
  - `traces_requested_downloads`
  - `traces_download_wait`
- Income Tax post-login actions are wired:
  - `income_tax_form26as`
  - `income_tax_form26as_download_wait`
- Persistent portal profiles are stored by `session_key`.
- Login prefill supports GST, TRACES, and Income Tax selectors.
- Results include redacted prefill metadata, portal state, screenshot path, profile path, and downloaded-file inventory.
- GST post-login results include returns/IMS navigation attempts and GST auth status.
- GST IMS download automation can now detect existing `Download File` controls, click `Generate JSON`, and save captured browser downloads into the job download folder.
- TRACES requested-download automation can fill request number, click search, select a matching row, and save the captured ZIP download.
- Income Tax Form 26AS automation can open Form 26AS targets, select assessment year/view type, click view/download controls, and save captured PDF downloads.
- Rebuilt packaged executable and zip have been smoke-tested with bootstrap plus GST, TRACES, and Income Tax local selector/download fixtures.

Full GST/TRACES/Income Tax parser-level parity and direct portal API/download fallback come in later goes.

## Run

From this folder:

```powershell
powershell -ExecutionPolicy Bypass -File .\run_agent_java.ps1
```

Or from `cmd.exe`:

```bat
run_agent_java.bat
```

Default local backend API:

```text
http://127.0.0.1:8126/api
```

Override with:

```powershell
$env:EDOX_AGENT_API_BASE = "https://your-edox-domain.com/api"
powershell -ExecutionPolicy Bypass -File .\run_agent_java.ps1
```

Run local-only bootstrap without contacting the backend:

```powershell
powershell -ExecutionPolicy Bypass -File .\run_agent_java.ps1 --bootstrap-only
```

Wait in the terminal until the frontend completes pairing:

```powershell
powershell -ExecutionPolicy Bypass -File .\run_agent_java.ps1 --pair-wait
```

Poll one backend job:

```powershell
powershell -ExecutionPolicy Bypass -File .\run_agent_java.ps1 --once
```

Run the polling loop:

```powershell
powershell -ExecutionPolicy Bypass -File .\run_agent_java.ps1 --loop
```

Run the local browser runtime self-test:

```powershell
powershell -ExecutionPolicy Bypass -File .\run_agent_java.ps1 --browser-self-test
```

Run the local GST IMS selector/download self-test without portal credentials:

```powershell
$env:EDOX_AGENT_DEFAULT_HEADLESS = "true"
powershell -ExecutionPolicy Bypass -File .\run_agent_java.ps1 --gst-ims-self-test
```

Run the local TRACES requested-download selector/download self-test without portal credentials:

```powershell
$env:EDOX_AGENT_DEFAULT_HEADLESS = "true"
powershell -ExecutionPolicy Bypass -File .\run_agent_java.ps1 --traces-download-self-test
```

Run the local Income Tax Form 26AS selector/download self-test without portal credentials:

```powershell
$env:EDOX_AGENT_DEFAULT_HEADLESS = "true"
powershell -ExecutionPolicy Bypass -File .\run_agent_java.ps1 --income-tax-26as-self-test
```

Run one selected module queue without claiming unrelated jobs:

```powershell
$env:EDOX_AGENT_MODULES = "traces"
powershell -ExecutionPolicy Bypass -File .\run_agent_java.ps1 --once
```

The Go 14 runtime supports these actions for `gst`, `traces`, and `income_tax`:

- `smoke_open_portal`
- `open_login`
- `prepare_login`
- `login_wait`
- `download_wait`

GST additionally supports:

- `gst_returns_dashboard`
- `gst_ims_download_wait`

TRACES additionally supports:

- `traces_requested_downloads`
- `traces_download_wait`

Income Tax additionally supports:

- `income_tax_form26as`
- `income_tax_form26as_download_wait`

`prepare_login` and `login_wait` open the visible portal, optionally prefill username/password from the job payload, wait for the user to complete CAPTCHA/OTP/manual submit, then persist the browser profile. `download_wait` opens the same visible portal profile and records files created in the job download directory while the user performs the portal download.

`gst_returns_dashboard` and `gst_ims_download_wait` reuse the same persistent GST browser profile. They can prefill GST credentials, wait for manual CAPTCHA/OTP when the login page is visible, navigate through GST services/returns/IMS URLs, and record files created during the wait window.

`gst_ims_download_wait` also performs a cautious visible-browser IMS download attempt:

- probe for an existing `Download File` control,
- click it when `download_mode` is `download_available`,
- otherwise click `Generate JSON`,
- probe again for the generated `Download File` control,
- save any Playwright-captured download into the job downloads directory.

CAPTCHA/OTP remains a user action. If the GST portal accepts generation but does not immediately provide a file, the result status will show that the generate click happened and the user can retry after the portal prepares the file.

Use `--gst-ims-self-test` to verify this selector/download path locally. It uses fixture HTML, clicks an existing IMS-style download link, clicks a `Generate JSON` button, captures the generated download link, and confirms the two saved JSON files. It does not prove live GST portal selector parity; that still requires an authenticated GST browser session.

`traces_requested_downloads` and `traces_download_wait` reuse the same persistent TRACES browser profile. `traces_download_wait` can fill `request_number`, click the TRACES requested-download search control, select the matching row, click the download control, and save a captured ZIP file. CAPTCHA and login remain user actions.

Use `--traces-download-self-test` to verify the TRACES selector/download path locally. It uses fixture HTML and confirms one saved ZIP file. It does not prove live TRACES portal selector parity; that still requires an authenticated TRACES browser session.

`income_tax_form26as` and `income_tax_form26as_download_wait` reuse the same persistent Income Tax browser profile. `income_tax_form26as_download_wait` can select `assessment_year`, select `view_as`, click the Form 26AS view/download control, click the PDF/download control, and save a captured PDF file. CAPTCHA and login remain user actions.

Use `--income-tax-26as-self-test` to verify the Income Tax Form 26AS selector/download path locally. It uses fixture HTML and confirms one saved PDF file. It does not prove live Income Tax or TRACES redirected Form 26AS portal selector parity; that still requires an authenticated Income Tax browser session.

Useful job payload keys:

```json
{
  "session_key": "client-or-gstin-or-pan-key",
  "username": "portal user id",
  "password": "portal password",
  "manual_wait_ms": 60000
}
```

GST IMS payload example:

```json
{
  "session_key": "29ABCDE1234F1Z5",
  "gstin": "29ABCDE1234F1Z5",
  "gst_username": "gst portal user",
  "gst_password": "gst portal password",
  "manual_login_wait_ms": 45000,
  "manual_download_wait_ms": 60000,
  "gst_target": "ims_offline_download",
  "download_mode": "download_available",
  "ims_auto_click": true
}
```

TRACES requested download payload example:

```json
{
  "session_key": "traces-deductor-ABCDE1234F",
  "tan": "ABCDE1234F",
  "traces_password": "traces portal password",
  "request_number": "REQ123456",
  "manual_login_wait_ms": 45000,
  "manual_download_wait_ms": 60000,
  "traces_auto_click": true
}
```

Income Tax Form 26AS payload example:

```json
{
  "session_key": "income-tax-ABCDE1234F",
  "pan": "ABCDE1234F",
  "income_tax_password": "income tax portal password",
  "assessment_year": "2025-26",
  "view_as": "PDF",
  "manual_login_wait_ms": 45000,
  "manual_download_wait_ms": 60000,
  "income_tax_auto_click": true
}
```

Module-specific username aliases are also accepted:

- GST: `gst_username`, `gstUserName`, `portal_user_id`, `portalUserId`.
- TRACES: `traces_user_id`, `tracesUserId`, `tan`, `portal_user_id`, `portalUserId`.
- Income Tax: `pan`, `income_tax_user_id`, `incomeTaxUserId`, `portal_user_id`, `portalUserId`.

Password aliases include `portal_password`, `portalPassword`, `gst_password`, `gstPassword`, `traces_password`, `tracesPassword`, `income_tax_password`, and `incomeTaxPassword`.

Sensitive values are used only inside the local visible browser action and are redacted from result payloads.

## Package

Build a Windows app image and zip:

```powershell
powershell -ExecutionPolicy Bypass -File .\build_package.ps1
```

Or from `cmd.exe`:

```bat
build_package.bat
```

Generated local artifacts:

```text
target\jpackage\EdoxBrowserAgent\EdoxBrowserAgent.exe
target\dist\EdoxBrowserAgent-0.1.0-win-x64.zip
```

The packaged app uses its own Java runtime, so Node and a system Java install are not required to run it. Microsoft Edge is still expected because the default browser channel is `msedge`.

Run the packaged app:

```powershell
.\target\jpackage\EdoxBrowserAgent\EdoxBrowserAgent.exe --bootstrap-only
.\target\jpackage\EdoxBrowserAgent\EdoxBrowserAgent.exe --browser-self-test
.\target\jpackage\EdoxBrowserAgent\EdoxBrowserAgent.exe --once
```

## Spring Boot Download Handoff

The frontend download button uses:

```text
/api/automation-agent/download
```

Spring Boot serves the Java package from either:

```text
BROWSER_AGENT_PACKAGE_PATH
```

or, by default when present in the repository working tree:

```text
modules\browser_automation_agent_java\target\dist\EdoxBrowserAgent-0.1.0-win-x64.zip
```

If the package has not been built, the endpoint returns a small text file with the build command instead of failing silently.

The Spring Boot route supports `GET` for the actual package download and `HEAD` for lightweight readiness/proxy checks.

## Planned Runtime Boundary

Keep this agent local to the user's workstation. Do not move visible portal browser execution into the central Spring Boot backend process.

## Local Files

By default, Windows local files are under:

```text
%LOCALAPPDATA%\Edox\BrowserAutomationAgentJava
```

Important files:

- `agent_config.properties`: editable local settings.
- `agent_state.properties`: generated agent id and future pairing token state.
- `logs`: local runtime logs directory.
- `downloads`: browser download directory.
- `screenshots`: browser self-test and job screenshot directory.
- `runs/<jobId>`: per-job persistent profile, downloads, and screenshots.
- `portal-profiles/<module-session>`: reusable portal browser profiles for credential-aware jobs.

Supported environment overrides:

- `EDOX_AGENT_API_BASE`
- `EDOX_AGENT_VERSION`
- `EDOX_AGENT_ID`
- `EDOX_AGENT_TOKEN`
- `EDOX_AGENT_BROWSER_CHANNEL`
- `EDOX_AGENT_VISIBLE_BROWSER`
- `EDOX_AGENT_DEFAULT_HEADLESS`
- `EDOX_AGENT_POLL_INTERVAL_MS`
- `EDOX_AGENT_REQUEST_TIMEOUT_MS`
- `EDOX_AGENT_VISIBLE_CONCURRENCY`
- `EDOX_AGENT_HEADLESS_CONCURRENCY`
- `EDOX_AGENT_MODULES`
- `EDOX_AGENT_WORK_DIR`
- `EDOX_AGENT_DOWNLOAD_DIR`

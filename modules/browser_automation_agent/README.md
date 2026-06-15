# Edox Browser Automation Agent

Local Playwright agent for GST, TRACES, Income Tax, and future portal automation.

This project is intentionally separate from the current server-side Playwright workflows. It does not change existing GST/TRACES/Income Tax modules. Existing workflows can be moved behind agent adapters later, one module/action at a time.

## Why This Exists

Portal automation often needs a real user desktop for CAPTCHA, OTP, downloads, and visible browser interaction. The deployed backend should create jobs and receive results; this local agent should run the browser on the user's machine.

Tally collection remains separate. This agent is only for browser automation.

## Run Locally

On Windows, use:

```powershell
.\run_agent.bat
```

If `dist\EdoxBrowserAutomationAgent.exe` exists, `run_agent.bat` opens the Windows GUI. Otherwise it falls back to the developer terminal runner.

The GUI shows connection settings, Start/Stop controls, current status, and live logs. It starts the worker automatically when opened and keeps running from the system tray when closed.

On first launch, enter the API base URL, then click Save or Start. If no token is saved, the agent shows a pair code in the GUI. Enter that code in the Edox web app from the Browser Agent control in External Connectors. The issued token is saved under the local agent work directory.

For your current LAN setup, enter the API base as:

```text
http://192.168.10.85:8016/api
```

The token field is for manual recovery only. Normal users should leave it blank and use the pair-code flow.

To change saved configuration later:

Open the GUI, stop the agent if it is running, edit the fields, then click Save or Start.

Manual run:

```powershell
cd modules/browser_automation_agent
npm install
npm run dry-run
npm start
```

Install Playwright browsers once on the user machine:

```powershell
npx playwright install chromium
```

## Download Artifact

The platform download link expects the packaged Windows build at:

```text
modules/browser_automation_agent/dist/EdoxBrowserAutomationAgent.exe
```

Build it with:

```powershell
npm run build:exe
```

For a LAN deployment, embed the backend API URL in the EXE so old user-side
`agent_state.json` files that still contain localhost can be corrected on
startup:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\build_exe.ps1 -DefaultApiBaseUrl http://192.168.10.85:8016/api
```

The EXE is a Windows GUI bootstrapper. It extracts the current agent runtime to `%LOCALAPPDATA%\Edox\BrowserAutomationAgent\runtime`, uses the bundled Node.js runtime and packaged Node dependencies, uses installed Microsoft Edge by default, and starts/stops the worker from the GUI. A separate Node.js installation is not required for normal user machines.

Until that EXE exists, `/api/automation-agent/download` returns a ZIP of this scaffold for development review.

## Configuration

Copy `.env.example` to `.env` and set:

- `EDOX_AGENT_API_BASE`: deployed Edox API base, for example `https://app.example.com/api`.
- `EDOX_AGENT_TOKEN`: optional persisted agent token issued by the backend. Leave blank for pair-code setup.
- `EDOX_AGENT_PAIRING_CODE`: legacy/manual pairing code fallback.
- `EDOX_AGENT_WORK_DIR`: optional local runtime directory. Defaults to `%LOCALAPPDATA%\Edox\BrowserAutomationAgent` on Windows.
- `EDOX_AGENT_VISIBLE_CONCURRENCY`: keep this `1` for manual CAPTCHA/OTP browser jobs.
- `EDOX_AGENT_HEADLESS_CONCURRENCY`: safe initial value is `2`.
- `EDOX_AGENT_BROWSER_CHANNEL`: optional `msedge` or `chrome`.
- `EDOX_AGENT_WORKFLOW_SYNC_ENABLED`: defaults to `true`. When enabled, the agent checks the backend for newer workflow code before running each job.

Do not configure `http://127.0.0.1:8016/api` on a normal user workstation.
That address only works on the backend machine. Use the reachable backend API
address, such as `http://192.168.10.85:8016/api`, then start the agent and pair
the code shown in the EXE from the Edox web app.

## Backend Contract Status

The platform backend provides the initial job queue endpoints:

- `POST /api/automation-agent/register`
- `POST /api/automation-agent/pair/start`
- `POST /api/automation-agent/pair/poll`
- `POST /api/automation-agent/pair/complete`
- `POST /api/automation-agent/heartbeat`
- `POST /api/automation-agent/jobs/next`
- `POST /api/automation-agent/jobs/{job_id}/status`
- `POST /api/automation-agent/jobs/{job_id}/complete`
- `POST /api/automation-agent/jobs/{job_id}/fail`
- `GET /api/automation-agent/workflows/{module}/{action}/manifest`
- `GET /api/automation-agent/workflows/{module}/{action}/source`

Authenticated users can create/list smoke jobs through:

- `POST /api/automation-agent/jobs`
- `GET /api/automation-agent/jobs`
- `GET /api/automation-agent/jobs/{job_id}`
- `GET /api/automation-agent/agents`

## Workflow Updates

Portal workflow code can now be synced from the backend. The installed EXE asks the backend for the latest module/action workflow before it runs a job. If the backend has a published workflow file, the agent downloads it, verifies the SHA-256 hash, caches it under the local work directory, and imports it for that job.

Current published workflow files live under:

```text
modules/browser_automation_agent/workflows/{module}/open_login.mjs
```

For example:

```text
modules/browser_automation_agent/workflows/gst/open_login.mjs
```

When selector or portal-flow logic changes:

1. Update the workflow `.mjs` file in the backend repo.
2. Restart/redeploy the backend.
3. The already installed agent downloads the new workflow automatically on the next matching job.

The EXE still needs to be rebuilt and redistributed when core agent code changes, helper APIs change, new npm dependencies are added, or the Playwright/browser runtime needs to change.

The current sync format is a single verified JavaScript workflow file per module/action. It can be expanded later to multi-file signed packages if the workflow code becomes large.

## Current Status

The agent can register capabilities, heartbeat, poll backend job endpoints, sync workflow code, run isolated browser contexts, and route jobs to module adapters. The platform backend has the initial queue contract. The currently published synced workflows cover safe portal-open smoke actions. Real data-fetch actions are still intentionally not migrated.

See `docs/API_CONTRACT.md` for the backend contract expected by this agent.

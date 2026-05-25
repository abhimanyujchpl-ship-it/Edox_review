# Edox Browser Automation Agent

Local Playwright agent for GST, TRACES, Income Tax, and future portal automation.

This project is intentionally separate from the current server-side Playwright workflows. It does not change existing GST/TRACES/Income Tax modules. Existing workflows can be moved behind agent adapters later, one module/action at a time.

## Why This Exists

Portal automation often needs a real user desktop for CAPTCHA, OTP, downloads, and visible browser interaction. The deployed backend should create jobs and receive results; this local agent should run the browser on the user's machine.

Tally collection remains separate. This agent is only for browser automation.

## Run Locally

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

Until that EXE exists, `/api/automation-agent/download` returns a ZIP of this scaffold for development review.

## Configuration

Copy `.env.example` to `.env` and set:

- `EDOX_AGENT_API_BASE`: deployed Edox API base, for example `https://app.example.com/api`.
- `EDOX_AGENT_TOKEN`: pairing/agent token issued by the backend.
- `EDOX_AGENT_PAIRING_CODE`: optional first-run pairing code.
- `EDOX_AGENT_WORK_DIR`: optional local runtime directory. Defaults to `%LOCALAPPDATA%\Edox\BrowserAutomationAgent` on Windows.
- `EDOX_AGENT_VISIBLE_CONCURRENCY`: keep this `1` for manual CAPTCHA/OTP browser jobs.
- `EDOX_AGENT_HEADLESS_CONCURRENCY`: safe initial value is `2`.
- `EDOX_AGENT_BROWSER_CHANNEL`: optional `msedge` or `chrome`.

## Workflow Updates

If portal workflow code is bundled inside the installed agent, users need an agent update when selectors or logic change.

To avoid frequent reinstalls, the recommended production design is:

1. Backend stores signed workflow manifests/packages per module/action/version.
2. Agent reports supported modules and current workflow versions.
3. Backend sends jobs with required workflow version.
4. Agent downloads and verifies newer workflow packages into its local cache.
5. Agent only needs reinstall for core runtime changes, new native dependencies, or security fixes.

This scaffold already keeps a module adapter boundary so workflow package sync can be added without changing the deployment topology.

## Current Status

The agent can register capabilities, poll backend job endpoints, run isolated browser contexts, and route jobs to module adapters. The module adapters currently provide safe portal-open smoke actions and explicit "not wired" responses for real data-fetch actions. This keeps current workflows untouched until each action is intentionally migrated.

See `docs/API_CONTRACT.md` for the backend contract expected by this agent.

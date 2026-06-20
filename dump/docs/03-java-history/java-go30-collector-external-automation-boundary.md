# Java Go 30 - Collector And External Automation Boundary

Date: 2026-06-20

Goal: finalize the Java production boundary for Collector, browser automation, CAPTCHA, OTP, TRACES, Income Tax, GST Portal, and 26AS portal work.

## Result

Status: `completed`

Java owns backend-facing contracts, persistence, queueing, status, history, and file responses. Java does not own local browser execution, CAPTCHA solving, OTP entry, portal downloads, Tally access, or Collector exe startup.

## Java-Owned APIs

| Area | Java-owned routes | Java responsibility |
| --- | --- | --- |
| Collector bootstrap/download | `/api/sync/collector/bootstrap`, `/api/sync/collector/download`, `/api/sync/collector/v2/download` | Return pairing bootstrap metadata and placeholder download responses that keep the Collector executable external. |
| Collector pairing | `/api/sync/collector/pair/start`, `/poll`, `/complete`, `/reset` | Create pair codes, issue agent tokens, associate company/workspace context, and revoke pairings. |
| Collector jobs/history | `/api/sync/trigger`, `/api/sync/history`, `/api/sync/history/{id}`, `/api/sync/agent/job`, `/api/sync/agent/job/status`, `/api/sync/agent/status/{companyId}` | Queue sync runs, expose job polling, accept batches, complete/fail jobs, and report current agent status. |
| Browser automation agent | `/api/automation-agent/download`, `/pair/*`, `/register`, `/heartbeat`, `/jobs`, `/jobs/next`, `/jobs/{id}/status`, `/jobs/{id}/complete`, `/jobs/{id}/fail` | Pair local agents, queue jobs, assign jobs to polling agents, and persist job events/results. |
| GST Portal | `/api/gst-portal/automation/*`, session CAPTCHA routes, notice/challan automation state routes | Persist requested automation state and return `python_collector_agent` boundary responses. |
| 26AS portal | `/api/compliance_26as/portal/form26as/*` automation/status/OTP/CAPTCHA routes | Persist session/run state and keep manual upload/workstation-agent fallback clear. |
| External Connectors TRACES/Income Tax/TDS | `/api/external-connectors/traces/*`, `/api/external-connectors/income-tax/*`, `/api/compliance/tds/*` | Serve cached/stateful data and return `python_browser_automation_agent` boundary responses for live browser actions. |

## External By Design

| External component | Why it remains outside Java |
| --- | --- |
| Collector Agent exe | It runs on the user's machine/network and talks to local Tally or local data sources. |
| Browser automation agent | It needs a visible browser, local profile/session state, CAPTCHA/OTP handoff, downloads, and workstation permissions. |
| TRACES/Income Tax portal automation | Portal login, CAPTCHA, OTP, and file acquisition remain browser-agent work. Java keeps session/history/cache contracts. |
| GST Portal automation | Portal browser work remains with the Python collector/agent boundary. Java keeps requested run/status/file metadata. |

## Offline Behavior

When the Collector or browser agent is not running:

- Collector bootstrap still returns pairing instructions.
- Collector download routes return a text placeholder explaining the executable remains external.
- Sync trigger creates a queued run and queued job.
- `/api/sync/agent/status/{companyId}` reports queued jobs and no paired agents.
- Browser automation job creation returns a queued job with no assigned agent.
- `/api/automation-agent/agents` returns an empty list until an agent registers.
- TRACES, Income Tax, TDS, GST Portal, and 26AS portal live-browser actions return boundary/manual-fallback responses instead of launching local automation inside Java.

## Production Guard

`JavaFrontendParityReadinessTest` now blocks Java production source from using local process/browser launch APIs:

- `new ProcessBuilder`
- `Runtime.getRuntime()`
- `.exec(`
- `Playwright.create`
- `Desktop.getDesktop`
- `new Robot(`

This keeps Collector/browser execution out of the Spring Boot process.

## Verification

2026-06-20 verification:

- Focused Go30 tests passed: `10` tests in `WorkstationAgentServiceTest` and `JavaFrontendParityReadinessTest`.
- Full Java Maven suite passed: `82` tests.
- Existing module tests confirm TRACES, Income Tax, TDS, GST Portal, and 26AS portal browser work stays at explicit boundary/manual-fallback responses.

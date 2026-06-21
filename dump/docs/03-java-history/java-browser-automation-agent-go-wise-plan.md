# Java Browser Automation Agent Go-Wise Plan

## Objective

Move Browser Automation to the Java ecosystem without losing visible-browser support.

The final target is:

- Java Spring Boot backend owns `/api/automation-agent/*`.
- A separate Java local desktop agent runs on the user machine.
- The local agent uses a visible browser for CAPTCHA, OTP, downloads, and portal interaction.
- The retired Node/Playwright worker and C# launcher are archived only for reference after Java local-agent parity.

## Key Decision

Do not run visible portal automation inside the central Spring Boot server process.

Reason: GST, TRACES, Income Tax, and similar portals need user-machine browser access for OTP, CAPTCHA, downloads, sessions, and local interaction. The central backend should create jobs, store state, issue pair tokens, and receive results. The local Java agent should execute the browser work.

## Current Status

- Java Spring Boot backend already exposes the automation-agent API contract.
- Java local browser-agent lives under `modules/browser_automation_agent_java`.
- Java packaged app is the normal-use browser automation agent path.
- Retired Node/Playwright worker and C# launcher are archived under `dump/browser-automation-agent-node-reference`.
- Browser agent default local API URL has been moved to Java backend port `8126`.
- Legacy Tally Collector has been retired; only Tally Collector V2 remains active.
- Go 1 through Go 15 are complete.
- Live portal UAT runbook is available at `dump/docs/03-java-history/java-browser-agent-live-portal-uat.md`.

## Estimated Goes

Estimated cautious path: 8 goes for a working Java local browser agent with smoke workflow parity. This foundation is complete.

Full GST/TRACES/Income Tax live portal parity still needs external UAT because CAPTCHA/OTP and portal selector changes can only be verified against authenticated sessions.

## Progress Log

### 2026-06-21 - Go 1 Completed

Completed:
- Retired legacy Tally Collector in the previous cleanup checkpoint.
- Created `modules/browser_automation_agent_java`.
- Added Maven project structure.
- Added Java entry point.
- Added environment-based API base configuration.
- Added local workstation path detection.
- Added PowerShell and batch development launchers.

Verification:
- `..\..\.tmp\apache-maven-3.9.9\bin\mvn.cmd -q compile`
- `java -cp target\classes com.jnb.edox.browseragent.BrowserAutomationAgentApplication`
- `powershell -ExecutionPolicy Bypass -File .\run_agent_java.ps1`

Result:
- Java module compiles.
- Agent skeleton boots with default API base `http://127.0.0.1:8126/api`.
- Work directory resolves to `%LOCALAPPDATA%\Edox\BrowserAutomationAgentJava` on Windows.
- PowerShell launcher works when run with execution-policy bypass.

Next:
- Go 2: persisted local config/state, validation, and logs directory creation.

### 2026-06-21 - Go 2 Completed

Completed:
- Added persisted local config/state storage.
- Added `agent_config.properties` and `agent_state.properties` handling.
- Added stable generated agent id persistence.
- Added config, state, logs, and downloads path reporting.
- Added runtime logs/downloads directory creation.
- Added API URL validation with clear `status=config_error` output.
- Updated PowerShell launcher to propagate Maven/Java nonzero exit codes.
- Updated Java agent README with local file locations and env overrides.

Verification:
- `..\..\.tmp\apache-maven-3.9.9\bin\mvn.cmd -q compile`
- `powershell -ExecutionPolicy Bypass -File .\run_agent_java.ps1` with `EDOX_AGENT_WORK_DIR` under `dump\tmp\browser-agent-java-go2`
- Re-ran the launcher against the same work dir to confirm the generated `agent_id` remained stable.
- Ran launcher with `EDOX_AGENT_API_BASE=not-a-url` to confirm clear validation failure and nonzero script result.

Result:
- Agent can start with environment or persisted local settings.
- Agent creates config/state/logs/download directories.
- Agent id is stable across runs.
- Invalid API base URL is rejected before backend work begins.

Next:
- Go 3: backend pairing/register HTTP client and token persistence.

### 2026-06-21 - Go 3 Completed

Completed:
- Added dependency-free JSON request/response support for the Java agent.
- Added Java `HttpClient` wrapper for `/api/automation-agent/*`.
- Implemented pair start against Spring Boot.
- Implemented pair poll against Spring Boot.
- Implemented token persistence after pair completion.
- Implemented register call when a token exists.
- Added machine and capabilities payloads compatible with the existing browser-agent contract.
- Added `--bootstrap-only` and `--pair-wait` launcher modes.
- Fixed PowerShell and batch launchers to forward command-line arguments into the Java entry point.

Verification:
- `..\..\.tmp\apache-maven-3.9.9\bin\mvn.cmd -q compile`
- Ran Java agent against live Java backend on `http://127.0.0.1:8126/api`.
- Confirmed pair-code creation from `/api/automation-agent/pair/start`.
- Confirmed saved pair-code poll returns pending from `/api/automation-agent/pair/poll`.
- Completed the pair code through authenticated Spring Boot `/api/automation-agent/pair/complete`.
- Re-ran Java agent to claim the issued token, persist it locally, clear pair-code state, and call `/api/automation-agent/register`.
- Verified token-based register path with a configured development token.
- Verified `--bootstrap-only` mode returns local bootstrap output without starting backend pairing.

Result:
- Java local agent can show a browser-agent pair code.
- Frontend/backend pair completion path works with the Java local agent.
- Issued token is stored in local agent state.
- Agent can register with Spring Boot after pairing/token availability.

Next:
- Go 4: heartbeat loop, job polling loop, job status update, complete, and fail calls.

### 2026-06-21 - Go 4 Completed

Completed:
- Added heartbeat call after successful register.
- Added job polling through `/api/automation-agent/jobs/next`.
- Added job status update call.
- Added job complete API method for future browser runtime.
- Added job fail API method.
- Added explicit `--once` and `--loop` polling modes.
- Kept job polling opt-in while browser runtime is not ready.
- Added `EDOX_AGENT_MODULES` module filter to avoid claiming unrelated queued jobs.
- Added temporary `BROWSER_RUNTIME_PENDING` failure path for claimed jobs until Go 5 adds browser execution.

Verification:
- `..\..\.tmp\apache-maven-3.9.9\bin\mvn.cmd -q compile`
- Inspected current live automation queue and confirmed an existing GST job was queued.
- Created a new TRACES smoke job through Spring Boot.
- Ran Java agent with `EDOX_AGENT_MODULES=traces --once`.
- Confirmed Java agent registered, heartbeated, claimed the TRACES job, sent a `starting` status event, and failed it with `BROWSER_RUNTIME_PENDING`.
- Queried backend job detail and verified events: `queued`, `assigned`, `starting`, `failed`.
- Confirmed the pre-existing GST job remained queued and untouched.

Result:
- Backend shows Java agent heartbeat/last-seen path working.
- Java local agent can safely poll selected module queues.
- Job queue/status/fail plumbing works end to end.
- Completion API client support is implemented and ready for Go 5 runtime result handling.

Next:
- Go 5: visible browser runtime with Playwright Java or Selenium proof of concept.

### 2026-06-21 - Go 5 Completed

Completed:
- Added Playwright Java dependency to the Java browser-agent module.
- Updated PowerShell and batch launchers to run through Maven `exec:java` so dependency classpath is available.
- Added visible/headless browser runtime using the configured Edge/Chrome channel.
- Added download directory handling through Playwright launch options.
- Added screenshot directory creation under the local agent work directory.
- Added `--browser-self-test` to validate visible browser startup without backend pairing.
- Wired claimed jobs to run portal smoke navigation instead of the temporary `BROWSER_RUNTIME_PENDING` path.
- Added `smoke_open_portal` and `open_login` smoke support for `gst`, `traces`, and `income_tax`.
- Completed job results now include runtime, module, action, final URL, title, screenshot path, downloads directory, browser channel, headless flag, and duration.

Verification:
- `..\..\.tmp\apache-maven-3.9.9\bin\mvn.cmd -q compile`
- Ran `powershell -ExecutionPolicy Bypass -File .\run_agent_java.ps1 --browser-self-test`.
- Confirmed visible Edge/Playwright self-test completed with title `Edox Java Browser Agent`.
- Confirmed self-test screenshot at `dump\tmp\browser-agent-java-go5-selftest\screenshots`.
- Created backend automation job `5` for `traces:smoke_open_portal`.
- Ran Java agent with `EDOX_AGENT_MODULES=traces --once`.
- Confirmed backend job `5` moved through `queued`, `assigned`, `starting`, and `completed`.
- Confirmed backend result stored `runtime=java-playwright`, `headless=false`, title `TDS Reconciliation Analysis and Correction Enabling System`, final URL `https://traces.tdscpc.gov.in/auth/login/loginScreen`, and a screenshot path.
- Visually checked the TRACES login screenshot.

Observed:
- A separate `income_tax:smoke_open_portal` job opened the runtime path but failed with `BROWSER_RUNTIME_FAILED` because the target page/browser context closed during navigation. Treat this as a Go 6 portal-specific hardening item rather than a Go 5 runtime blocker, because the self-test and TRACES backend job both completed through the Java runtime.

Result:
- Java local agent can launch a visible browser.
- Java local agent can process a live backend queue job and complete it with a screenshot result.
- Temporary `BROWSER_RUNTIME_PENDING` behavior is removed from the normal job path.

Next:
- Go 6: smoke workflow parity and portal-specific hardening for GST, TRACES, and Income Tax.

### 2026-06-21 - Go 6 Completed

Completed:
- Mirrored the legacy Node open-login workflow contract in Java for `gst`, `traces`, and `income_tax`.
- Added per-job run folders under `runs/<jobId>`.
- Added per-job persistent browser profiles for future session and credential workflows.
- Added per-job download and screenshot folders.
- Added `browser_opened` backend status event before portal navigation.
- Added workflow version metadata compatible with the old workflow versions:
  - `gst-open-login-2026-05-26`
  - `traces-open-login-2026-05-26`
  - `income-tax-open-login-2026-05-26`
- Added Income Tax portal hardening with `COMMIT` navigation wait and public portal fallback URL.
- Added portal network error classification for `chrome-error://` and related browser network failures.
- Added failure diagnostics with attempted URLs, run/profile paths, final URL, error class, and failure screenshot path when available.

Verification:
- `..\..\.tmp\apache-maven-3.9.9\bin\mvn.cmd -q compile`
- Ran `powershell -ExecutionPolicy Bypass -File .\run_agent_java.ps1 --browser-self-test`.
- Processed backend GST job `2` with Java agent and confirmed status `completed`.
- Created and processed backend TRACES job `6` with Java agent and confirmed status `completed`.
- Created and processed backend Income Tax job `8` with Java agent and confirmed status `completed`.
- Confirmed all three jobs recorded event sequence `queued`, `assigned`, `starting`, `browser_opened`, `completed`.
- Confirmed all three result payloads include `runtime=java-playwright`, `workflow_version`, `final_url`, title, screenshot path, run directory, profile directory, and per-job downloads directory.
- Visually checked screenshots for GST, TRACES, and Income Tax login pages.

Result:
- Java local browser agent now has smoke/open-login parity with the legacy Node workflow contract for GST, TRACES, and Income Tax.
- The previous Income Tax close-on-navigation issue is resolved by the Go 6 navigation hardening.
- The backend queue/status/result contract is stable for frontend-triggered smoke jobs.

Next:
- Go 7: package the Java local browser agent as a Windows app/installer.

### 2026-06-21 - Go 7 Completed

Completed:
- Added Windows packaging script `modules/browser_automation_agent_java/build_package.ps1`.
- Added `cmd.exe` wrapper `modules/browser_automation_agent_java/build_package.bat`.
- Package build now:
  - runs Maven package,
  - copies runtime dependencies,
  - runs `jpackage --type app-image`,
  - creates `target\jpackage\EdoxBrowserAgent\EdoxBrowserAgent.exe`,
  - creates `target\dist\EdoxBrowserAgent-0.1.0-win-x64.zip`.
- Added retry handling around zip creation for transient Windows file locks.
- Added package usage and artifact paths to the Java browser-agent README.
- Kept generated binaries under ignored `target` output.

Verification:
- Ran `powershell -ExecutionPolicy Bypass -File .\build_package.ps1`.
- Confirmed packaged executable at `modules\browser_automation_agent_java\target\jpackage\EdoxBrowserAgent\EdoxBrowserAgent.exe`.
- Confirmed zip artifact at `modules\browser_automation_agent_java\target\dist\EdoxBrowserAgent-0.1.0-win-x64.zip`.
- Ran packaged executable with `--bootstrap-only`; it started and wrote local state under `dump\tmp\browser-agent-java-go7-packaged-bootstrap`.
- Ran packaged executable without a token; it emitted pair code `648N2G29`.
- Completed the pair code through Spring Boot.
- Re-ran the packaged executable from the same work directory; it claimed the token, registered, and sent heartbeat successfully.
- Ran packaged executable with `--browser-self-test`; visible Edge launched and produced a screenshot under `dump\tmp\browser-agent-java-go7-packaged-selftest`.
- Created backend TRACES smoke job `9`.
- Ran packaged executable with `EDOX_AGENT_MODULES=traces --once`.
- Confirmed backend job `9` moved through `queued`, `assigned`, `starting`, `browser_opened`, and `completed`.
- Confirmed job `9` result stored title `TDS Reconciliation Analysis and Correction Enabling System`, final URL `https://traces.tdscpc.gov.in/auth/login/loginScreen`, workflow version `traces-open-login-2026-05-26`, and screenshot path.

Result:
- Java local browser agent can now be built as a Windows app image and zip without requiring Node on the user machine.
- The packaged app starts, opens visible browser runtime, and completes a live backend smoke job.
- Production download handoff is completed in Go 8 so the backend/frontend can serve the generated package intentionally.

Next:
- Go 8: point frontend/backend Browser Agent download handoff to the Java package and retire the old Node/C# normal-use path after final confirmation.

### 2026-06-21 - Go 8 Completed

Completed:
- Updated Spring Boot `/api/automation-agent/download` to serve the Java browser-agent zip when available.
- Added explicit backend config key `edox.browser-agent.package-path`, backed by `BROWSER_AGENT_PACKAGE_PATH`.
- Kept a clear text fallback if the package has not been built yet, including the exact Java package build command.
- Updated the frontend Browser Agent download label to Java Agent while keeping the same `/api/automation-agent/download` route.
- Moved the retired Node/Playwright worker and C# launcher from `modules/browser_automation_agent` to `dump/browser-automation-agent-node-reference`.
- Updated Java agent docs to show the Spring Boot download handoff and the archived legacy reference path.

Verification:
- Java backend focused tests cover both missing-package fallback and configured-package zip download.
- Java backend focused workstation-agent test suite passed.
- Spring Boot package path is configurable and does not require checked-in generated binaries.

Result:
- Java local browser agent is now the default normal-use path.
- Node and C# browser automation sources are no longer in active module paths.
- The old implementation remains available only as a reference copy under `dump`.

Next:
- Future browser-agent work should start from credential/login/download workflow parity for GST, TRACES, and Income Tax, not from another agent foundation rewrite.

### 2026-06-21 - Go 9 Completed

Completed:
- Added Java backend action support for:
  - `prepare_login`
  - `login_wait`
  - `download_wait`
- Updated the Java local agent capabilities so it advertises those actions for GST, TRACES, and Income Tax.
- Added persistent portal profiles under `portal-profiles/<module-session>` for credential-aware jobs.
- Added `session_key` support so a manual login completed in one visible-browser job can be reused by the next job.
- Added module-specific login field selectors for GST, TRACES, and Income Tax.
- Added payload-driven username/password prefill without exposing secret values in result payloads.
- Added `manual_step_required`, `manual_step`, `manual_wait_ms`, and redacted prefill metadata to job results.
- Added portal-state diagnostics for visible username/password/challenge/submit controls.
- Added per-job downloaded-file inventory for `download_wait`.
- Kept CAPTCHA/OTP/manual submit as a visible user action boundary.

Verification:
- `..\..\.tmp\apache-maven-3.9.9\bin\mvn.cmd -q compile` in `modules/browser_automation_agent_java`.
- `..\..\.tmp\apache-maven-3.9.9\bin\mvn.cmd -q -Dtest=WorkstationAgentServiceTest test` in `platform/java-backend`.

Result:
- Java browser agent can now accept credential-aware portal jobs without moving secrets into logs/results.
- Java browser agent has the base contract needed for real GST/TRACES/Income Tax login and download workflows.
- Actual portal-specific download navigation remains future work; Go 9 gives the safe manual bridge and session profile foundation.

Next:
- Go 10: add portal-specific post-login navigation/download routines one portal at a time, starting with the highest-priority portal flow.

### 2026-06-21 - Go 10 Completed

Completed:
- Added Java backend action support for GST post-login browser routines:
  - `gst_returns_dashboard`
  - `gst_ims_download_wait`
- Updated Java local agent capabilities to advertise the new GST actions.
- Added GST services, returns dashboard, returns profile manager, IMS dashboard, and IMS offline download target URLs.
- Added GST post-login navigation attempts with result diagnostics.
- Added GST auth status reporting so results show whether login is still required or an authenticated portal page was reached.
- Added separate login and download wait controls:
  - `manual_login_wait_ms`
  - `manual_download_wait_ms`
- Kept GST CAPTCHA/OTP and portal-side generate/download clicks as visible user actions.
- Added backend contract test coverage for the new GST queued job action.
- Updated Java browser-agent README with GST IMS payload example and runtime boundary.

Verification:
- `..\..\.tmp\apache-maven-3.9.9\bin\mvn.cmd -q compile` in `modules/browser_automation_agent_java`.
- `..\..\.tmp\apache-maven-3.9.9\bin\mvn.cmd -q -Dtest=WorkstationAgentServiceTest test` in `platform/java-backend`.
- `..\..\.tmp\apache-maven-3.9.9\bin\mvn.cmd -q test` in `platform/java-backend`.
- `..\..\.tmp\apache-maven-3.9.9\bin\mvn.cmd -q exec:java "-Dexec.args=--bootstrap-only"` in `modules/browser_automation_agent_java`.

Result:
- Java browser agent has the first GST-specific post-login workflow foundation.
- The action can reuse the persistent GST browser profile, wait for login when required, navigate to returns/IMS pages, and inventory downloaded files.
- Full GST IMS button-click automation and parser-level parity remain future work because portal behavior must be verified against a live GST account.

Next:
- Go 11: either add GST IMS selector/button automation after live portal verification, or start the next portal-specific routine for TRACES/Income Tax using the same Java local-agent pattern.

### 2026-06-21 - Go 11 Completed

Completed:
- Added Java-side GST IMS selector automation inside `gst_ims_download_wait`.
- Added automatic probing for existing IMS `Download File` controls.
- Added automatic `Generate JSON` click attempt when no immediately downloadable file is available or when the requested mode is `generate_latest`.
- Added a second download-link probe after generation.
- Added Playwright Java download capture and explicit save into the job downloads directory.
- Added result diagnostics for:
  - `availability_before`
  - `available_download_click`
  - `generate_click`
  - `availability_after_generate`
  - `after_generate_download_click`
  - final automation status
- Added payload controls:
  - `download_mode` / `downloadMode` / `ims_download_mode` / `imsDownloadMode`
  - `ims_auto_click` / `imsAutoClick` / `auto_click` / `autoClick`
- Kept GST CAPTCHA/OTP as a user-visible browser boundary.

Verification:
- `..\..\.tmp\apache-maven-3.9.9\bin\mvn.cmd -q compile` in `modules/browser_automation_agent_java`.
- `..\..\.tmp\apache-maven-3.9.9\bin\mvn.cmd -q exec:java "-Dexec.args=--bootstrap-only"` in `modules/browser_automation_agent_java`.
- `..\..\.tmp\apache-maven-3.9.9\bin\mvn.cmd -q -Dtest=WorkstationAgentServiceTest test` in `platform/java-backend`.

Result:
- GST IMS now has a Java local-agent download click foundation instead of only manual wait.
- The agent can save browser-captured IMS downloads into the run downloads directory when the portal emits a normal download event.
- If the portal accepts generation but the file is not ready, the result reports `generate_clicked_download_not_ready` so the user can retry later.

Next:
- Go 12: live GST IMS verification with an authenticated GST session, then add direct download response fallback or move to TRACES/Income Tax portal-specific routines.

### 2026-06-21 - Go 12 Completed

Completed:
- Added `--gst-ims-self-test` CLI command for the Java local browser agent.
- Added a controlled GST IMS available-download fixture page.
- Added a controlled GST IMS generate-then-download fixture page.
- Wired both fixtures through the same `triggerGstImsOfflineDownload` helper used by real `gst_ims_download_wait`.
- Added explicit download temp-file cleanup after `Download.saveAs(...)` so result inventory reports the saved file names instead of Playwright UUID temp files.
- Updated Java browser-agent README with the new self-test command and live-portal limitation.

Verification:
- `..\..\.tmp\apache-maven-3.9.9\bin\mvn.cmd -q compile` in `modules/browser_automation_agent_java`.
- `..\..\.tmp\apache-maven-3.9.9\bin\mvn.cmd -q exec:java "-Dexec.args=--gst-ims-self-test"` in `modules/browser_automation_agent_java` with `EDOX_AGENT_DEFAULT_HEADLESS=true`.

Result:
- Local fixture self-test completed successfully.
- Available download path saved `ims-available.json`.
- Generate flow clicked `Generate JSON`, detected the generated `Download File` link, and saved `ims-generated.json`.
- Final `download_file_count` was `2` after temp-file cleanup.
- This proves Java selector/download plumbing, not live GST portal selector parity.

Next:
- Go 13: run live GST IMS UAT with a user-completed GST login/CAPTCHA, or add TRACES/Income Tax post-login routines if live GST credentials are not available.

### 2026-06-22 - Go 13 Completed

Completed:
- Added Java backend action support for:
  - `traces_requested_downloads`
  - `traces_download_wait`
- Updated Java local agent capabilities to advertise the new TRACES actions.
- Added Java TRACES requested-download navigation for deductor and taxpayer URL shapes.
- Added Java TRACES download automation that can:
  - fill `request_number`,
  - click the requested-download search control,
  - select a matching requested-download row,
  - click the download control,
  - save the captured ZIP file into the job downloads directory.
- Added `--traces-download-self-test` CLI command.
- Added a local TRACES requested-download fixture page for selector/download validation.
- Updated Java browser-agent README with TRACES action names, payload example, and self-test command.

Verification:
- `..\..\.tmp\apache-maven-3.9.9\bin\mvn.cmd -q compile` in `modules/browser_automation_agent_java`.
- `..\..\.tmp\apache-maven-3.9.9\bin\mvn.cmd -q exec:java "-Dexec.args=--traces-download-self-test"` in `modules/browser_automation_agent_java` with `EDOX_AGENT_DEFAULT_HEADLESS=true`.
- `..\..\.tmp\apache-maven-3.9.9\bin\mvn.cmd -q -Dtest=WorkstationAgentServiceTest test` in `platform/java-backend`.

Result:
- Local fixture self-test completed successfully.
- Request number `REQ123456` was filled and searched.
- Matching row was selected.
- `traces-requested-download.zip` was captured and saved.
- Final `download_file_count` was `1`.
- This proves Java TRACES selector/download plumbing, not live TRACES portal selector parity.

Next:
- Go 14: add Income Tax post-login/Form 26AS foundation unless the user is ready to run a live GST or TRACES browser UAT.

### 2026-06-22 - Go 14 Completed

Completed:
- Added Java backend action support for:
  - `income_tax_form26as`
  - `income_tax_form26as_download_wait`
- Updated Java local agent capabilities to advertise the new Income Tax actions.
- Added Java Form 26AS navigation targets for Income Tax and redirected TRACES Form 26AS pages.
- Added visible-browser Form 26AS automation that can:
  - select assessment year,
  - select view type,
  - click the Form 26AS view/download control,
  - click the PDF/download control,
  - save captured browser downloads into the job downloads directory.
- Added `--income-tax-26as-self-test` CLI command.
- Added a local Income Tax Form 26AS fixture page for selector/download validation.
- Updated Java browser-agent README with Income Tax action names, payload example, and self-test command.

Verification:
- `..\..\.tmp\apache-maven-3.9.9\bin\mvn.cmd -q compile` in `modules/browser_automation_agent_java`.
- `..\..\.tmp\apache-maven-3.9.9\bin\mvn.cmd -q exec:java "-Dexec.args=--income-tax-26as-self-test"` in `modules/browser_automation_agent_java` with `EDOX_AGENT_DEFAULT_HEADLESS=true`.
- `..\..\.tmp\apache-maven-3.9.9\bin\mvn.cmd -q -Dtest=WorkstationAgentServiceTest test` in `platform/java-backend`.

Result:
- Local fixture self-test completed successfully.
- Assessment year `2025-26` and view type `PDF` were selected.
- The Form 26AS view/download path was clicked.
- `form26as-2025-26.pdf` was captured and saved.
- Final `download_file_count` was `1`.
- This proves Java Income Tax Form 26AS selector/download plumbing, not live portal selector parity.

Next:
- Go 15: rebuild the Java browser-agent package, run final smoke checks against the Java backend contract, and close readiness documentation.

### 2026-06-22 - Go 15 Completed

Completed:
- Rebuilt the Java browser-agent jar, runtime dependencies, Windows app image, and zip package.
- Confirmed package artifacts:
  - `modules/browser_automation_agent_java/target/jpackage/EdoxBrowserAgent/EdoxBrowserAgent.exe`
  - `modules/browser_automation_agent_java/target/dist/EdoxBrowserAgent-0.1.0-win-x64.zip`
- Ran the packaged executable in bootstrap mode with its work directory under `dump/tmp`.
- Ran the packaged executable against all local selector/download fixture workflows:
  - GST IMS self-test,
  - TRACES requested-download self-test,
  - Income Tax Form 26AS self-test.
- Verified the live Java backend health endpoint on port `8126`.
- Re-ran the focused Java backend workstation-agent contract test.
- Hardened Spring Boot browser-agent package download handoff by permitting `HEAD /api/automation-agent/download` and adding service coverage for it.
- Updated Java browser-agent docs and this go-wise plan.

Verification:
- `powershell -ExecutionPolicy Bypass -File .\build_package.ps1` in `modules/browser_automation_agent_java`.
- `.\target\jpackage\EdoxBrowserAgent\EdoxBrowserAgent.exe --bootstrap-only` with `EDOX_AGENT_DEFAULT_HEADLESS=true`.
- `.\target\jpackage\EdoxBrowserAgent\EdoxBrowserAgent.exe --gst-ims-self-test` with `EDOX_AGENT_DEFAULT_HEADLESS=true`.
- `.\target\jpackage\EdoxBrowserAgent\EdoxBrowserAgent.exe --traces-download-self-test` with `EDOX_AGENT_DEFAULT_HEADLESS=true`.
- `.\target\jpackage\EdoxBrowserAgent\EdoxBrowserAgent.exe --income-tax-26as-self-test` with `EDOX_AGENT_DEFAULT_HEADLESS=true`.
- `curl.exe -s http://127.0.0.1:8126/api/health`.
- `..\..\.tmp\apache-maven-3.9.9\bin\mvn.cmd -q -Dtest=WorkstationAgentServiceTest test` in `platform/java-backend`.
- `..\..\.tmp\apache-maven-3.9.9\bin\mvn.cmd -q test` in `platform/java-backend`.

Result:
- Package build completed successfully.
- Packaged bootstrap returned `status=bootstrap_only`.
- Packaged GST IMS fixture self-test saved two JSON files.
- Packaged TRACES fixture self-test saved one ZIP file.
- Packaged Income Tax 26AS fixture self-test saved one PDF file.
- Java backend health returned `status=ok`.
- Full Java backend test suite passed after the `HEAD` route hardening.
- Backend package download handoff supports both normal browser `GET` downloads and `HEAD` probes.

Remaining Goes:
- Normal implementation goes: none for the Java browser-agent foundation.
- External validation go: live GST/TRACES/Income Tax UAT with user-completed CAPTCHA/OTP when credentials are available.

Next:
- Run live portal UAT from the frontend/agent with real authenticated sessions, then tune selectors only if a live portal page differs from the local fixture assumptions.

### 2026-06-22 - External Live UAT Prep Completed

Completed:
- Added `dump/docs/03-java-history/java-browser-agent-live-portal-uat.md`.
- Documented live GST IMS, TRACES requested-download, and Income Tax Form 26AS UAT order.
- Documented packaged-agent startup, normal pairing, local fallback token mode, payload examples, pass criteria, stop conditions, and evidence table.
- Kept portal credentials and client files out of git by design.

Verification:
- Confirmed Java backend port `8126` is listening.
- Confirmed frontend port `5513` is listening.

Result:
- External live UAT is ready to execute when the user is present to complete GST/TRACES/Income Tax CAPTCHA, OTP, and login prompts in the visible browser.
- No additional normal implementation go is required before live UAT.

## Go 1 - Cleanup Commit And Skeleton

Status: Completed on 2026-06-21

Scope:
- Commit legacy Tally Collector retirement and browser-agent Java-backend default updates.
- Create new module `modules/browser_automation_agent_java`.
- Add Java project structure.
- Decide build tool: Maven is preferred for consistency with `platform/java-backend`.
- Add baseline README and local run script.

Acceptance:
- New Java agent module compiles.
- No frontend link points to legacy Tally Collector.
- Existing Java backend tests still pass.

## Go 2 - Agent Configuration And Local State

Status: Completed on 2026-06-21

Scope:
- Add local config storage under `%LOCALAPPDATA%\Edox\BrowserAutomationAgentJava`.
- Add API base URL, agent id, token, browser channel, download directory, and headless/visible options.
- Add config validation.
- Add logs directory.

Acceptance:
- Agent can start with config from environment or saved state.
- Agent can generate a stable local agent id.
- Invalid API base URL is rejected clearly.

## Go 3 - Backend Pairing Contract

Status: Completed on 2026-06-21

Scope:
- Implement HTTP client for Java Spring Boot backend.
- Implement pair start, pair poll, and token persistence.
- Implement register endpoint call.
- Keep request/response contract compatible with existing `/api/automation-agent/*`.

Acceptance:
- Java local agent can show pair code.
- Pair code can be completed from frontend.
- Issued token is stored locally.

## Go 4 - Heartbeat And Job Polling

Status: Completed on 2026-06-21

Scope:
- Implement heartbeat loop.
- Implement job polling loop.
- Implement job status update, complete, and fail calls.
- Add graceful shutdown handling.
- Add retry and timeout rules.

Acceptance:
- Backend shows Java agent as online.
- Java agent can pick up a queued smoke job.
- Job status moves through queued/running/completed/failed correctly.

## Go 5 - Visible Browser Runtime

Status: Completed on 2026-06-21

Scope:
- Add Playwright Java or Selenium proof of concept.
- Prefer Playwright Java if it works cleanly on local Windows.
- Launch Edge/Chrome visibly.
- Add download directory handling.
- Add screenshot and trace capture for failures.

Acceptance:
- Java agent opens visible browser.
- Java agent can navigate to a test URL.
- Java agent can capture screenshot/log on failure.
- Java agent can complete at least one live backend smoke job with a visible browser.

## Go 6 - Smoke Workflow Parity

Status: Completed on 2026-06-21

Scope:
- Port current safe smoke/open-login workflows for:
  - GST
  - TRACES
  - Income Tax
- Keep job payload and result shape compatible with current frontend/backend expectations.

Acceptance:
- Java agent runs smoke jobs from the frontend.
- Result payload is accepted by Spring Boot backend.
- Retired Node browser agent remains reference-only in `dump` after transition.
- GST, TRACES, and Income Tax open-login smoke jobs complete through Java with screenshots.

## Go 7 - Packaging As Windows App

Status: Completed on 2026-06-21

Scope:
- Package Java agent with `jpackage`.
- Produce Windows executable or installer.
- Include run script for development.
- Add version metadata.
- Add frontend download handoff plan.

Acceptance:
- User can run Java browser agent without installing Node.
- Java agent can start, pair, and run smoke workflow from packaged build.

## Go 8 - Cutover And Retirement Plan

Status: Completed on 2026-06-21

Scope:
- Point frontend Browser Agent download to Java package.
- Update Spring Boot placeholder/download logic if package artifact is available.
- Archive old Node/C# browser agent after Java parity.
- Update docs and language ownership notes.

Acceptance:
- Java local browser agent is the default.
- Node/C# browser agent is no longer required for normal use.
- Old implementation is moved to `dump` only after successful Java parity.

## Go 9 - Credential-Aware Manual Login Foundation

Status: Completed on 2026-06-21

Scope:
- Add safe credential-aware action names to the Java backend and Java local agent.
- Add visible-browser login prefill for GST, TRACES, and Income Tax.
- Add persistent browser profiles keyed by `session_key`.
- Add redacted result metadata and manual CAPTCHA/OTP boundary.
- Add downloaded-file inventory for manual download wait jobs.

Acceptance:
- Backend can queue `prepare_login`, `login_wait`, and `download_wait`.
- Java agent advertises and compiles with the new actions.
- Java runtime does not leak password values in result payloads.
- Manual CAPTCHA/OTP remains a user action in the visible browser.

## Go 10 - GST Post-Login Download Foundation

Status: Completed on 2026-06-21

Scope:
- Add GST-specific post-login action names to the Java backend and Java local agent.
- Reuse credential-aware persistent browser profiles for GST.
- Navigate GST services, returns, IMS dashboard, and IMS offline download URLs after manual login.
- Add GST-specific navigation diagnostics and auth status to job results.
- Inventory files created during the GST IMS wait window.

Acceptance:
- Backend can queue `gst_returns_dashboard` and `gst_ims_download_wait`.
- Java agent advertises and compiles with the new GST actions.
- Java runtime keeps CAPTCHA/OTP and portal generate/download clicks as visible user actions.
- Results include GST navigation attempts, auth status, screenshot, and downloaded-file inventory.

## Go 11 - GST IMS Selector Download Automation

Status: Completed on 2026-06-21

Scope:
- Add visible-browser selector automation for GST IMS offline JSON download.
- Detect existing `Download File` controls on the IMS offline page.
- Click `Generate JSON` when a file is not immediately available or the requested mode is `generate_latest`.
- Probe again after generation and capture any browser download event.
- Save captured downloads into the per-job downloads directory.

Acceptance:
- Java agent compiles with IMS click/download helpers.
- `gst_ims_download_wait` result includes selector probe and click diagnostics.
- Portal CAPTCHA/OTP remains manual.
- No direct cookie/API fallback is used until live verification confirms the safe path.

## Go 12 - GST IMS Local Selector Self-Test

Status: Completed on 2026-06-21

Scope:
- Add a local fixture-based self-test for GST IMS selector automation.
- Exercise both available-download and generate-then-download paths without portal credentials.
- Verify Playwright Java download capture and final saved-file inventory.
- Clean up Playwright temporary download files after saving named files.

Acceptance:
- `--gst-ims-self-test` runs without backend pairing.
- Self-test saves exactly the expected named JSON files.
- Go-wise plan and README describe that this is not a replacement for live GST portal UAT.

## Go 13 - TRACES Requested Downloads Foundation

Status: Completed on 2026-06-22

Scope:
- Add TRACES-specific browser-agent actions.
- Open TRACES requested-download pages after manual login.
- Fill request number and search.
- Select matching requested-download row.
- Capture ZIP download from the TRACES download control.
- Add local fixture-based self-test.

Acceptance:
- Backend can queue `traces_requested_downloads` and `traces_download_wait`.
- Java agent advertises and compiles with the new TRACES actions.
- `--traces-download-self-test` runs without backend pairing.
- Self-test saves exactly one expected ZIP file.
- Portal CAPTCHA/OTP remains manual.

## Go 14 - Income Tax Form 26AS Foundation

Status: Completed on 2026-06-22

Scope:
- Add Income Tax Form 26AS-specific browser-agent actions.
- Open Income Tax Form 26AS target pages after manual login.
- Select assessment year and view type from visible Form 26AS controls.
- Click Form 26AS view/download controls.
- Capture PDF download from the visible browser download event.
- Add local fixture-based self-test.

Acceptance:
- Backend can queue `income_tax_form26as` and `income_tax_form26as_download_wait`.
- Java agent advertises and compiles with the new Income Tax actions.
- `--income-tax-26as-self-test` runs without backend pairing.
- Self-test saves exactly one expected PDF file.
- Portal CAPTCHA/OTP remains manual.

## Go 15 - Final Package Rebuild And Readiness Smoke

Status: Completed on 2026-06-22

Scope:
- Rebuild the Java browser-agent Windows package after the GST, TRACES, and Income Tax workflow additions.
- Smoke the packaged executable, not only the Maven development runner.
- Confirm the Java backend workstation-agent contract remains green.
- Close the go-wise readiness documentation.
- Harden the package download handoff for `HEAD` readiness probes.

Acceptance:
- `EdoxBrowserAgent.exe` and `EdoxBrowserAgent-0.1.0-win-x64.zip` are regenerated.
- Packaged executable bootstrap works.
- Packaged executable local GST IMS, TRACES requested-download, and Income Tax 26AS self-tests pass.
- Java backend workstation-agent contract test passes.
- Java backend health endpoint is reachable on `8126`.
- The browser-agent package download route supports `GET` and `HEAD`.

## Risks And Controls

- Portal selector behavior can change. Keep workflow code modular and test one portal at a time.
- CAPTCHA/OTP cannot be automated reliably. Keep visible-browser/manual-user path.
- Playwright Java browser installation and packaging must be tested on Windows.
- Keep the archived Node/C# browser agent reference under `dump` only for troubleshooting Java parity gaps.
- Keep backend API contract stable so frontend does not need major changes.

## Update Rule

After each go:

- Update this file's status section.
- Add completed work, tests run, and blockers.
- Update remaining go estimate if scope changes.

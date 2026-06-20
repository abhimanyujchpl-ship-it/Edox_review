# Java Go 31 - Module UAT Write-Flow Matrix

Date: 2026-06-20

Goal: provide the module-by-module user acceptance matrix required before final Java cutover.

Status: `post-migration-automated-pass-manual-approved`

This document does not claim business UAT has passed. It defines the exact write-flow and failure-path checks that must be executed through the single frontend while `/api` is proxied to Java.

## Runtime Under Test

| Area | Required value |
| --- | --- |
| Frontend | `http://127.0.0.1:5513` using `platform/frontend/run_frontend_5513_java.ps1` |
| Java backend | `http://127.0.0.1:8126` |
| Python rollback | `http://127.0.0.1:8116`, kept available until acceptance |
| Browser | Chrome or Edge |
| Database | Approved local/QA database; use a clone for destructive or migration-sensitive write tests |
| Flyway | Enabled only on an approved clone until production cutover is approved |

## Result Legend

| Status | Meaning |
| --- | --- |
| `PASS` | Actual behavior matched expected behavior. |
| `FAIL` | Actual behavior did not match expected behavior. A defect must be logged. |
| `BLOCKED` | Test could not be run because of environment, license, data, credential, or dependency issue. |
| `PARTIAL_AUTOMATED_PASS` | Automated browser-driven slice passed, but full manual business UAT is still pending. |
| `N/A` | Not applicable for this license/workspace. |
| `NOT_RUN` | Not yet executed. |

## Cutover Gate

Java can be treated as production-ready only after:

1. Every critical module below is `PASS` or has an approved written exception.
2. Open `Blocker` and `Critical` defects are `0`.
3. User acceptance is recorded with date, tester, workspace/license, and commit.
4. State-backed writes are verified after Flyway has created the Java-owned state tables on an approved clone, and the target/current DB migration is approved before production use.
5. Python rollback remains available until the final cutover decision is signed off.

## Execution Log

| Run date | Tester | Commit | Frontend mode | Backend | Database | Overall result | Sign-off |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 2026-06-20 | Codex automated UAT | `3a5b5f1` app under test; UAT spec/docs committed in `d31af7b` | Java proxy on `5513` | Java `8126` | Current local configured DB | `PARTIAL_AUTOMATED_PASS` | Manual sign-off still pending |
| 2026-06-20 | Codex automated UAT | Boundary/state UAT spec committed in `11c1dff` | Java proxy on `5513` | Java `8126` | Current configured DB, Flyway disabled | `BLOCKED` | Missing current-DB Java state tables |
| 2026-06-20 | Codex automated UAT | Full-data clone rehearsal update | Java proxy on `5513` | Java `8126` | Local full-data clone `edox_full_data_clone_20260620_uat_v2`, Flyway enabled | `PARTIAL_AUTOMATED_PASS` | Boundary/state automated slice passed; manual sign-off still pending |
| 2026-06-20 | Codex automated UAT | Full-data clone UAT refresh | Java proxy on `5513` | Java `8126` | Local full-data clone `edox_full_data_clone_20260620_uat_v2`, Flyway enabled | `PARTIAL_AUTOMATED_PASS` | Data-entry and boundary/state automated slices passed; manual sign-off still pending |
| 2026-06-20 | Codex automated UAT | Fresh local target rehearsal clone | Java proxy on `5513` | Java `8126` | Local clone `edox_local_target_rehearsal_clone_20260620_v1`, Flyway enabled | `PARTIAL_AUTOMATED_PASS` | Data-entry and boundary/state automated slices passed; manual sign-off still pending |
| 2026-06-20 | Codex automated UAT | Pre-Flyway backup clone gate | Java proxy on `5513` | Java `8126` | Local clone `edox_pre_flyway_backup_clone_20260620_v1`, Flyway enabled | `PARTIAL_AUTOMATED_PASS` | Data-entry and boundary/state automated slices passed; manual sign-off still pending |
| 2026-06-20 | Codex automated UAT | Frontend UAT runner added | Java proxy on `5513` | Java `8126` | Local clone `edox_pre_flyway_backup_clone_20260620_v1`, Flyway enabled | `PARTIAL_AUTOMATED_PASS` | Runner executed both automated Java UAT specs with `2 passed`; manual sign-off still pending |
| 2026-06-20 | Codex automated UAT + user sign-off | Current/target DB migrated | Java proxy on `5513` | Java `8126` | Current/target DB after guarded Flyway migration | `PASS` | Runner executed both automated Java UAT specs with `2 passed`; user approved manual UAT with no blocker or critical defects |

## Automated Data-Entry UAT Slice - 2026-06-20

Command:

```powershell
$env:PLAYWRIGHT_USERNAME='sai'; $env:PLAYWRIGHT_PASSWORD='<password>'; npx.cmd playwright test tests/edox-jw-java-uat-data-entry.smoke.spec.ts --project=chromium
```

Result: `1 passed`.

Full-data clone rerun result: `1 passed`.

Fresh local target rehearsal clone result: `1 passed`.

Pre-Flyway backup clone result: `1 passed`.

Combined runner result:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "platform/frontend/run_java_uat_5513.ps1" -BaseUrl "http://127.0.0.1:5513" -Username "sai" -Password "<password>" -RequireFlywayReady
```

Result: `2 passed` in `19.3s` on local clone `edox_pre_flyway_backup_clone_20260620_v1`.

Clone rerun command:

```powershell
$env:PLAYWRIGHT_BASE_URL='http://127.0.0.1:5513'
$env:PLAYWRIGHT_USERNAME='sai'
$env:PLAYWRIGHT_PASSWORD='<password>'
npx.cmd playwright test tests/edox-jw-java-uat-data-entry.smoke.spec.ts --project=chromium
```

Coverage completed by `platform/frontend/tests/edox-jw-java-uat-data-entry.smoke.spec.ts`:

- Master Admin UI login and license creation.
- Platform UI login with `sai` against the Java backend.
- Team client, project, and task creation through the browser-authenticated Java API, followed by frontend route readback on `/team/clients`, `/team/projects`, and `/team/tasks`.
- Tracker entity and insurance record creation through Java, followed by frontend selector readback on `/module/tracker/masters/dashboard`.
- Payroll company details, payout settings, and salary structure/component creation through Java, followed by frontend salary-structure readback.
- Books sales invoice creation through Java, followed by frontend Books Sales readback.
- 26AS client and financial-year creation through Java.
- Compliance GST client/GSTIN creation through Java.
- Runtime guard: no browser traffic to retired sidecar ports during the test, and no Java API `401`, `403`, or `5xx` responses after the final passing run.

Remaining deeper coverage after this automated slice and user sign-off:

- User approved Java backend manual UAT for production cutover with no blocker or critical defects remaining.
- GST Portal, Compliance TDS, External Connectors, Sync/Collector, Shared File upload/download, KYC, and deeper Payroll/Team workflows can still be rerun as regression evidence.
- Negative-path business validation can be expanded during the stabilization window.

## Automated Boundary/State UAT Slice - 2026-06-20

Command:

```powershell
$env:PLAYWRIGHT_USERNAME='sai'; $env:PLAYWRIGHT_PASSWORD='<password>'; npm.cmd run test:e2e:java-uat-boundary-state -- --project=chromium
```

Initial current-DB result: `1 failed` with an explicit environment/schema blocker before state writes could proceed.

Full-data clone rerun command:

```powershell
$env:PLAYWRIGHT_BASE_URL='http://127.0.0.1:5513'
$env:PLAYWRIGHT_USERNAME='sai'
$env:PLAYWRIGHT_PASSWORD='<password>'
npx.cmd playwright test tests/edox-jw-java-uat-boundary-state.smoke.spec.ts --project=chromium
```

Full-data clone result: `1 passed`.

Fresh local target rehearsal clone result: `1 passed`.

Pre-Flyway backup clone result: `1 passed`.

Spec added in `11c1dff`: `platform/frontend/tests/edox-jw-java-uat-boundary-state.smoke.spec.ts`.

Intended coverage:

- GST Portal credentials/session/automation boundary, payment vendor, and payment attachment upload/download.
- Compliance TDS record write, compute readback, template download, and PAN/TRACES boundary response.
- External Connectors list/log/TRACES cached file/Income Tax boundary response.
- Sync collector pairing, sync job queueing, browser automation-agent queued job, and agent download boundary.
- KYC registration, party, contact, API readback, and frontend KYC vendor readback.
- Negative auth check and frontend route readback for GST Portal, Compliance TDS, External Connectors, Sync, and KYC.

Initial current-DB blocker before Flyway approval:

- The current configured DB has `compliance_26as_state` and `workstation_agent_state`.
- It is missing `gst_portal_state`, `compliance_tds_state`, and `external_connector_state`.
- Java is correctly failing state-backed writes with `503` instead of silently swallowing missing Flyway-owned tables.
- No Flyway migration was applied to the current DB during this run.
- Resolution: guarded current/target DB Flyway migration was later executed after exact approval text; the post-migration frontend UAT runner passed both Java UAT specs with `2 passed`.

Clone retest completed:

- Created local full-data clone `edox_full_data_clone_20260620_uat_v2`.
- Ran Java Flyway migrations through version `10` against that clone only.
- Confirmed state tables exist on the clone:
  - `compliance_26as_state`,
  - `compliance_tds_state`,
  - `external_connector_state`,
  - `gst_portal_state`,
  - `workstation_agent_state`.
- Started Java `8126` against the clone and verified frontend `5513/api/java-backend/db-readiness` reported Flyway `SUCCESS`.
- Boundary/state UAT passed with `1 passed`.
- Created fresh local target rehearsal clone `edox_local_target_rehearsal_clone_20260620_v1`.
- Confirmed this fresh clone had the same pre-Flyway state-table gap as the current configured DB.
- Ran Java Flyway migrations through version `10` against that fresh local clone only.
- Started Java `8126` against the fresh local clone and verified frontend `5513/api/java-backend/db-readiness` reported Flyway `SUCCESS`.
- Data-entry UAT passed with `1 passed`.
- Boundary/state UAT passed with `1 passed`.
- Added combined runner `platform/frontend/run_java_uat_5513.ps1`.
- Combined runner passed both Java UAT specs with `2 passed` in `19.3s` against frontend `5513` and Java `8126` on local clone `edox_pre_flyway_backup_clone_20260620_v1`.

Current/target DB migration result:

- Java state-table migrations were applied to the current/target DB on 2026-06-20 after backup verification and exact approval text.
- Post-migration Java readiness and frontend proxy readiness returned `status=ready`, `database.connected=true`.
- Post-migration frontend UAT passed with `2 passed`.

## Module Matrix

| ID | Module | Java route prefixes | Happy-path write checks | Failure-path checks | Existing automated evidence | Manual UAT status |
| --- | --- | --- | --- | --- | --- | --- |
| UAT-01 | Auth and request context | `/api/auth/*`, `/api/context/*`, `/api/companies*` | Login, load current user, switch company/workspace context, verify module list. | Bad password rejected; expired/missing token rejected; unauthorized module hidden or denied. | Java auth parity, live Java workflow smoke, Java Maven tests. | `NOT_RUN` |
| UAT-02 | Master Admin | `/api/master-admin/*`, `/api/auth/master-admin/login` | Open Master Admin inside the single frontend, view dashboard, create/update license, assign Teams and Payroll access to a user, verify updated access after re-login. | Non-master admin denied from license management; invalid license/user payload rejected; stale license fallback behaves as documented. | Go26 auth/license/Master Admin parity, Java route guards, automated UAT license-create slice passed. | `NOT_RUN` |
| UAT-03 | Teams | `/api/team/*`, `/public/team/*` | Create client, project, task, checklist, approval, recurring task, chat/comment, attachment, and public share link. | User without Teams permission denied; invalid upload rejected; public link access follows configured sharing rules. | Team docs/tests from pre-Java consolidation; Java file hardening Go28 covers shared file response behavior; automated UAT client/project/task create and UI readback passed. | `NOT_RUN` |
| UAT-04 | Tracker | `/api/tracker/*` | Create/update tracker item, change status/owner/date, verify dashboard/list/detail reflects the update. | Missing required fields rejected; unauthorized entity denied; unknown route returns platform 404. | Java tracker route tests and Flyway ownership guard; automated UAT entity and insurance-record create/readback passed. | `NOT_RUN` |
| UAT-05 | Payroll | `/api/payroll/*` | Update company details and payout settings; create salary structure/components; assign employee salary; create leave/attendance/voucher/reimbursement request; generate salary advice/monthly processing; create/approve payout. | No Payroll permission denied; invalid entity rejected; invalid salary/attendance/month payload rejected; hard company FK remains deferred until cleanup. | Java Payroll route coverage, Go29 Payroll constraint audit, Maven tests; automated UAT company-details, payout, salary-structure/component create and UI readback passed. | `NOT_RUN` |
| UAT-06 | GST Portal | `/api/gst-portal/*` | Save credentials; start captcha/session workflow; queue return/e-invoice/ledger automation; verify run history/files; exercise notice, challan, payment, vendor/payment-request writes. | Missing session/captcha returns clear error; offline collector returns boundary state, not server failure; top GST Portal remains separate from Compliance GST. | `GstPortalServiceTest`, Go30 automation boundary guard; boundary/state frontend UAT passed on Flyway clone and after current/target DB migration. | `NOT_RUN` |
| UAT-07 | Compliance GST | `/api/compliance/gst/*` | Create/select client/GSTIN/year; upload/import file; preview/apply portal/books import; create sales/purchase rows; run reconciliation/tagging; save reports/settings; perform IMS local action. | Invalid file rejected; rollback works where supported; portal browser actions return boundary response; unknown sidecar path is not proxied. | Compliance GST Java service/route tests and migration guard; automated UAT client/GSTIN create passed. | `NOT_RUN` |
| UAT-08 | 26AS | `/api/compliance_26as/*` | Upload/preview/save/export 26AS data; run Data Dock, Recon Hub, Credit Link, reconciliation, gaps review, and TDS Receivables write paths; create portal sync/manual upload state. | Invalid file rejected; missing portal run returns 404; bad OTP/CAPTCHA sets retry/failure/manual fallback state. | `Form26asServiceDataDockTest`, Go23 live workflow smoke; automated UAT client/year create passed. | `NOT_RUN` |
| UAT-09 | Compliance TDS | `/api/compliance/tds/*` | Upsert transaction/master rows; run compute; generate/download template/export; save filing setup; verify Form 3CD compatibility routes. | Invalid/missing data rejected; PAN/TRACES browser actions return external boundary response. | `ConnectorTdsStateServiceTest`, Go30 automation boundary guard; boundary/state frontend UAT passed on Flyway clone and after current/target DB migration. | `NOT_RUN` |
| UAT-10 | External Connectors | `/api/external-connectors/*` | Create/list logs; verify TRACES cached rows/history/downloads; verify Income Tax jobs/session state; verify connector list/status. | Live TRACES/Income Tax browser actions return boundary response; missing cached file returns clear result; no direct sidecar port use. | `ConnectorTdsStateServiceTest`, Java sidecar-port guard; boundary/state frontend UAT passed on Flyway clone and after current/target DB migration. | `NOT_RUN` |
| UAT-11 | Finance Reporting | `/api/finance/*`, `/api/reports/*` | Open finance dashboard/report; change basis/filter/period; export report where available. | Missing company/invalid period rejected or returns empty state without server error. | Finance Playwright smoke from Java acceptance stabilization. | `NOT_RUN` |
| UAT-12 | Books and Books Closure | `/api/books/*`, `/api/accounting/*` | Open books navigation; load books closure/accounting views; save supported settings or workflow state; verify export/download where available. | Missing company/invalid state rejected or returns clear empty state. | Books Playwright smoke from Java acceptance stabilization; automated UAT sales-invoice create and UI readback passed. | `NOT_RUN` |
| UAT-13 | Sync, Collector, and Automation Agent | `/api/sync/*`, `/api/automation-agent/*` | Start collector pairing; complete pairing; trigger sync; poll job; submit batch/complete; create browser-agent job and verify queued/offline state. | Invalid pair code/token rejected; no agent running leaves jobs queued; Java does not launch exe/browser/CAPTCHA/OTP processes. | `WorkstationAgentServiceTest`, Go30 process-launch guard; frontend boundary/state UAT passed pairing/job queueing on the full-data Flyway clone. | `NOT_RUN` |
| UAT-14 | Shared File Upload/Download | Team, GST Portal, 26AS, TDS, reports, exports | Upload allowed file; download generated export; verify filename/content type; verify file opens. | Oversized/invalid file rejected; unsafe filename sanitized; missing file returns controlled error. | Go28 file response tests and storage-root probe; GST Portal payment attachment upload/download passed on the full-data Flyway clone. | `NOT_RUN` |
| UAT-15 | KYC and Supporting Reports | `/api/kyc/*`, `/api/reports/*` | Open lists/forms; save supported workflow state; export where available. | Unauthorized or invalid payload rejected; missing optional data degrades without server error. | Java route-prefix guard and Maven tests; KYC registration/party/contact create/readback and frontend vendor readback passed on the full-data Flyway clone. | `NOT_RUN` |

## Defect Register

Use severity values: `Blocker`, `Critical`, `Major`, `Minor`.

| Defect ID | Module | Severity | Status | Summary | Owner | Retest result |
| --- | --- | --- | --- | --- | --- | --- |
| UAT-ENV-001 | GST Portal, Compliance TDS, External Connectors | Blocker | Closed | Current configured DB was missing Java Flyway-owned state tables `gst_portal_state`, `compliance_tds_state`, and `external_connector_state` before approval. | DBA/Technical owner | Current/target DB Flyway migration completed after backup and exact approval; post-migration frontend UAT passed with `2 passed`. |

Current production-blocking defect count after user sign-off: `0 blocker/critical defects recorded by user approval`.

Current automated environment blocker count after current/target Flyway migration: `0`.

## Evidence To Capture

For each module:

- Browser URL and screenshot/video for the main write flow.
- API error message screenshot for the main negative flow.
- Created record identifier or export filename.
- Tester name and date.
- Commit hash under test.
- Whether Python rollback was used during the test.

## Sign-Off

| Role | Name | Date | Decision | Notes |
| --- | --- | --- | --- | --- |
| Business owner | User | 2026-06-20 | `APPROVED` | "I approve Java backend manual UAT for production cutover. No blocker or critical defects remain." |
| Technical owner | Codex evidence | 2026-06-20 | `EVIDENCE_RECORDED` | Automated UAT and stability evidence recorded; production env preflight still pending. |

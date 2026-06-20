# Java Go 31 - Module UAT Write-Flow Matrix

Date: 2026-06-20

Goal: provide the module-by-module user acceptance matrix required before final Java cutover.

Status: `matrix-ready-user-execution-pending`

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
| `N/A` | Not applicable for this license/workspace. |
| `NOT_RUN` | Not yet executed. |

## Cutover Gate

Java can be treated as production-ready only after:

1. Every critical module below is `PASS` or has an approved written exception.
2. Open `Blocker` and `Critical` defects are `0`.
3. User acceptance is recorded with date, tester, workspace/license, and commit.
4. State-backed writes are verified after Flyway has created the Java-owned state tables on an approved clone.
5. Python rollback remains available until the final cutover decision is signed off.

## Execution Log

| Run date | Tester | Commit | Frontend mode | Backend | Database | Overall result | Sign-off |
| --- | --- | --- | --- | --- | --- | --- | --- |
| | | | Java proxy | `8126` | | `NOT_RUN` | |

## Module Matrix

| ID | Module | Java route prefixes | Happy-path write checks | Failure-path checks | Existing automated evidence | Manual UAT status |
| --- | --- | --- | --- | --- | --- | --- |
| UAT-01 | Auth and request context | `/api/auth/*`, `/api/context/*`, `/api/companies*` | Login, load current user, switch company/workspace context, verify module list. | Bad password rejected; expired/missing token rejected; unauthorized module hidden or denied. | Java auth parity, live Java workflow smoke, Java Maven tests. | `NOT_RUN` |
| UAT-02 | Master Admin | `/api/master-admin/*`, `/api/auth/master-admin/login` | Open Master Admin inside the single frontend, view dashboard, create/update license, assign Teams and Payroll access to a user, verify updated access after re-login. | Non-master admin denied from license management; invalid license/user payload rejected; stale license fallback behaves as documented. | Go26 auth/license/Master Admin parity, Java route guards. | `NOT_RUN` |
| UAT-03 | Teams | `/api/team/*`, `/public/team/*` | Create client, project, task, checklist, approval, recurring task, chat/comment, attachment, and public share link. | User without Teams permission denied; invalid upload rejected; public link access follows configured sharing rules. | Team docs/tests from pre-Java consolidation; Java file hardening Go28 covers shared file response behavior. | `NOT_RUN` |
| UAT-04 | Tracker | `/api/tracker/*` | Create/update tracker item, change status/owner/date, verify dashboard/list/detail reflects the update. | Missing required fields rejected; unauthorized entity denied; unknown route returns platform 404. | Java tracker route tests and Flyway ownership guard. | `NOT_RUN` |
| UAT-05 | Payroll | `/api/payroll/*` | Update company details and payout settings; create salary structure/components; assign employee salary; create leave/attendance/voucher/reimbursement request; generate salary advice/monthly processing; create/approve payout. | No Payroll permission denied; invalid entity rejected; invalid salary/attendance/month payload rejected; hard company FK remains deferred until cleanup. | Java Payroll route coverage, Go29 Payroll constraint audit, Maven tests. | `NOT_RUN` |
| UAT-06 | GST Portal | `/api/gst-portal/*` | Save credentials; start captcha/session workflow; queue return/e-invoice/ledger automation; verify run history/files; exercise notice, challan, payment, vendor/payment-request writes. | Missing session/captcha returns clear error; offline collector returns boundary state, not server failure; top GST Portal remains separate from Compliance GST. | `GstPortalServiceTest`, Go30 automation boundary guard. | `NOT_RUN` |
| UAT-07 | Compliance GST | `/api/compliance/gst/*` | Create/select client/GSTIN/year; upload/import file; preview/apply portal/books import; create sales/purchase rows; run reconciliation/tagging; save reports/settings; perform IMS local action. | Invalid file rejected; rollback works where supported; portal browser actions return boundary response; unknown sidecar path is not proxied. | Compliance GST Java service/route tests and migration guard. | `NOT_RUN` |
| UAT-08 | 26AS | `/api/compliance_26as/*` | Upload/preview/save/export 26AS data; run Data Dock, Recon Hub, Credit Link, reconciliation, gaps review, and TDS Receivables write paths; create portal sync/manual upload state. | Invalid file rejected; missing portal run returns 404; bad OTP/CAPTCHA sets retry/failure/manual fallback state. | `Form26asServiceDataDockTest`, Go23 live workflow smoke. | `NOT_RUN` |
| UAT-09 | Compliance TDS | `/api/compliance/tds/*` | Upsert transaction/master rows; run compute; generate/download template/export; save filing setup; verify Form 3CD compatibility routes. | Invalid/missing data rejected; PAN/TRACES browser actions return external boundary response. | `ConnectorTdsStateServiceTest`, Go30 automation boundary guard. | `NOT_RUN` |
| UAT-10 | External Connectors | `/api/external-connectors/*` | Create/list logs; verify TRACES cached rows/history/downloads; verify Income Tax jobs/session state; verify connector list/status. | Live TRACES/Income Tax browser actions return boundary response; missing cached file returns clear result; no direct sidecar port use. | `ConnectorTdsStateServiceTest`, Java sidecar-port guard. | `NOT_RUN` |
| UAT-11 | Finance Reporting | `/api/finance/*`, `/api/reports/*` | Open finance dashboard/report; change basis/filter/period; export report where available. | Missing company/invalid period rejected or returns empty state without server error. | Finance Playwright smoke from Java acceptance stabilization. | `NOT_RUN` |
| UAT-12 | Books and Books Closure | `/api/books/*`, `/api/accounting/*` | Open books navigation; load books closure/accounting views; save supported settings or workflow state; verify export/download where available. | Missing company/invalid state rejected or returns clear empty state. | Books Playwright smoke from Java acceptance stabilization. | `NOT_RUN` |
| UAT-13 | Sync, Collector, and Automation Agent | `/api/sync/*`, `/api/automation-agent/*` | Start collector pairing; complete pairing; trigger sync; poll job; submit batch/complete; create browser-agent job and verify queued/offline state. | Invalid pair code/token rejected; no agent running leaves jobs queued; Java does not launch exe/browser/CAPTCHA/OTP processes. | `WorkstationAgentServiceTest`, Go30 process-launch guard. | `NOT_RUN` |
| UAT-14 | Shared File Upload/Download | Team, GST Portal, 26AS, TDS, reports, exports | Upload allowed file; download generated export; verify filename/content type; verify file opens. | Oversized/invalid file rejected; unsafe filename sanitized; missing file returns controlled error. | Go28 file response tests and storage-root probe. | `NOT_RUN` |
| UAT-15 | KYC and Supporting Reports | `/api/kyc/*`, `/api/reports/*` | Open lists/forms; save supported workflow state; export where available. | Unauthorized or invalid payload rejected; missing optional data degrades without server error. | Java route-prefix guard and Maven tests. | `NOT_RUN` |

## Defect Register

Use severity values: `Blocker`, `Critical`, `Major`, `Minor`.

| Defect ID | Module | Severity | Status | Summary | Owner | Retest result |
| --- | --- | --- | --- | --- | --- | --- |
| | | | | | | |

Current production-blocking defect count from manual UAT: `not established - UAT not run`.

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
| Business owner | | | `PENDING` | |
| Technical owner | | | `PENDING` | |

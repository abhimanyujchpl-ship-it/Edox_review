# Java Production Readiness Pending Plan

Date created: 2026-06-20

Purpose: track the remaining work required before the Java Spring Boot backend can be treated as production-ready and replace the Python backend as the primary `/api/*` service.

Current base state:

- Java backend: `platform/java-backend` on local port `8126`.
- Single frontend: `platform/frontend` on local port `5513`.
- Python backend archive: `dump/python-backend-reference/` for reference only.
- Current completed gate: final local Java readiness gate passed; packaged Java `8126` is healthy, DB/Flyway readiness is `SUCCESS`, fresh Flyway DB frontend verification passed, frontend build passed, combined Java UAT passed with `7` tests, route-render sweep passed, production-preflight check passed against the updated local `.env`, and cutover readiness passed all local runtime/login/Flyway checks.
- Flyway: enabled for the validation run on the current local Java target and reporting version `11` with state `SUCCESS`.
- Production cutover: approved by the user and locally gate-passed. Before real deployment, replace the production-shaped local `.env` origin/token/storage values with the real production domain, secret, and storage paths.

## Required Goes Summary

Estimated remaining work: real deployment value replacement before live production traffic; local preflight and final cutover readiness gate are passing.

| Go | Area | Status | Production Gate |
| --- | --- | --- | --- |
| 24 | Flyway cloned-DB rehearsal | Completed - schema-only and full-data local clones | Java migrations apply cleanly on an approved cloned DB. |
| 25 | State-backed write acceptance | Completed - local clone API write/readback | Java writes persist correctly after Flyway creates state tables. |
| 26 | Auth, role, license, and permission parity | Completed - live Java/Python parity rehearsal | Java matches Python for user/session/access behavior. |
| 27 | Runtime DDL and schema ownership cleanup | Completed - Java runtime DDL guard added | No production Java path depends on runtime table creation. |
| 28 | File upload/download ownership | Completed - Java file response and storage hardening | Java can serve and persist required module files. |
| 29 | Payroll data cleanup and constraint readiness | Completed - constraints deferred pending business cleanup | Payroll orphan/entity audit exits cleanly or has approved exceptions. |
| 30 | Collector and external automation boundary | Completed | Java owns backend APIs while local exe/browser automation remains external. |
| 31 | Module UAT write-flow matrix | Completed - automated post-migration UAT passed and manual UAT approved | Business workflows pass module by module through the Java backend. |
| 32 | Production security and config hardening | Completed - deployment secrets still required; preflight added | Secrets, CORS, JWT, Actuator, request limits, and env handling are production-safe. |
| 33 | Performance, stability, and observability | Completed - automated probe and runtime visibility added | Longer Java run proves DB pool, logs, metrics, and slow paths are stable. |
| 34 | Deployment packaging and runbook | Completed - jar packaging path documented | Java has a repeatable production start/deploy/health process. |
| 35 | Cutover and rollback rehearsal | Completed - local rehearsal passed; production approval received; env preflight still blocking final gate | Switch to Java was proven before Python retirement. |
| 36 | Post-cutover Python retirement cleanup | Completed - Python backend archived to `dump/python-backend-reference/` | Python remains reference-only; Java is the active backend target. |

## Current Pending Points

Detailed current pending list:

```text
docs/java-production-final-pending-points.md
```

User approval/input pack:

```text
docs/java-production-approval-input-pack.md
```

Open items before real production traffic:

- Replace the production-shaped local CORS origin, agent token, and storage paths in the deployment env with real production values; blank template is available at `platform/java-backend/production.env.example`.
- Current/target DB Flyway readiness is complete locally and still checkable read-only with `platform/java-backend/scripts/check_current_db_flyway_readiness.ps1`.
- Manual business UAT sign-off has been recorded, with no open `Blocker` or `Critical` defects per user approval.
- Final production cutover approval has been given, and the local final gate passed after production-preflight approval was recorded.
- Python backend rollback is not part of the active plan after user decision; Python backend sources are archived at `dump/python-backend-reference/` for reference only.

## Go 24 - Flyway Cloned-DB Rehearsal

Status: `Completed - schema-only and full-data local clones`

Goal: prove Flyway can create/validate the Java-owned schema on a safe cloned database before any shared/current DB cutover.

Tasks:

- [x] Add guarded rehearsal script that requires an explicit clone URL.
- [x] Guard direct `run_java_backend_8126.ps1 -EnableFlyway` usage behind clone confirmation.
- [x] Compare clone DB identity against current/shared DB identity before running Flyway.
- [x] Document Go24 preparation and the preferred rehearsal command.
- [x] Confirm cloned DB connection details are separate from the shared/current DB.
- [x] Create local PostgreSQL public-schema clone `edox_flyway_rehearsal_clone_public_v2_20260620`.
- [x] Start Java/Flyway against the cloned DB only.
- [x] Confirm baseline behavior uses the approved baseline decision.
- [x] Verify all Java Flyway migrations apply cleanly.
- [x] Verify expected Java-owned state tables exist.
- [x] Document migration result and local clone limitation.
- [x] Repeat against a full data-bearing clone for business-data preservation and state-backed UAT evidence.

Acceptance:

- [x] Flyway migration succeeds on clone.
- [x] Java starts on clone after migration.
- [x] `/actuator/health` is `UP`.
- [x] Java DB readiness is `ready` with Flyway version `10`.
- [x] Shared/current DB remains untouched by Flyway.

Current verification:

- [x] PowerShell parser check passed for Java launcher and clone rehearsal script.
- [x] Clone rehearsal guard refuses missing `-ConfirmClone`.
- [x] Direct Java launcher guard refuses unapproved `-EnableFlyway`.
- [x] Java Maven tests passed with `76` tests.
- [x] Local clone restored with `354` public tables from the current configured DB schema.
- [x] Flyway created baseline and applied Java migrations through version `10`.
- [x] Flyway schema history contains `8` successful rows.
- [x] Java clone-backed startup passed on port `8127`.
- [x] State tables confirmed: `compliance_26as_state`, `compliance_tds_state`, `external_connector_state`, `gst_portal_state`, and `workstation_agent_state`.
- [x] Added guarded full-data clone script `platform/java-backend/scripts/create_local_full_data_clone.ps1`.
- [x] Full-data clone `edox_full_data_clone_20260620_uat_v2` restored from the current configured public schema/data with `354` public tables before Flyway.
- [x] Full-data clone preserved active business-data checks including `sai` as `MASTER_ADMIN`.
- [x] Flyway ran cleanly on the full-data clone and finished at version `10` with state `SUCCESS`.
- [x] Full-data clone had `360` public tables after Flyway.
- [x] Full-data clone state tables confirmed: `compliance_26as_state`, `compliance_tds_state`, `external_connector_state`, `gst_portal_state`, and `workstation_agent_state`.
- [x] Fresh local target rehearsal clone `edox_local_target_rehearsal_clone_20260620_v1` restored with `354` public tables before Flyway.
- [x] Fresh local target rehearsal clone had only `compliance_26as_state` and `workstation_agent_state` before Flyway, matching the current configured DB's state-table gap.
- [x] Flyway ran cleanly on the fresh local target rehearsal clone and finished at version `10` with state `SUCCESS`.
- [x] Fresh local target rehearsal clone had `360` public tables after Flyway.
- [x] Fresh local target rehearsal clone state tables confirmed: `compliance_26as_state`, `compliance_tds_state`, `external_connector_state`, `gst_portal_state`, and `workstation_agent_state`.
- [x] Pre-Flyway backup clone `edox_pre_flyway_backup_clone_20260620_v1` restored with `354` public tables and backup dump size `83385959` bytes.
- [x] Pre-Flyway backup clone had only `compliance_26as_state` and `workstation_agent_state` before Flyway.
- [x] Flyway ran cleanly on the pre-Flyway backup clone and finished at version `10` with state `SUCCESS`.
- [x] Pre-Flyway backup clone had `360` public tables after Flyway and all five Java state tables.

## Go 25 - State-Backed Write Acceptance

Status: `Completed - local clone API write/readback`

Goal: verify Java-owned state writes are durable after Go24 creates the required tables.

Tasks:

- [x] Add reusable state-write rehearsal script with clone-seed guard.
- [x] Seed clone-only workspace/company/GSTIN context for scoped GST checks.
- [x] Test 26AS client write/readback.
- [x] Test GST Portal credentials write/readback.
- [x] Test Compliance TDS record write/readback through compute.
- [x] Test Compliance GST client write/readback.
- [x] Test External Connectors log write/readback.
- [x] Test Workstation Agent pair/register write/readback.
- [x] Remove or narrow temporary missing-table acceptance behavior where appropriate.

Acceptance:

- [x] Each tested write can be read back through the Java API.
- [x] Java writes no longer swallow missing Flyway-owned state-table errors.
- [x] API smoke covers at least one durable write per state-backed domain.

Current verification:

- [x] PowerShell parser check passed for `platform/java-backend/scripts/run_state_write_rehearsal.ps1`.
- [x] Java Maven test suite passed with `76` tests.
- [x] Go25 API rehearsal passed against local clone `edox_flyway_rehearsal_clone_public_v2_20260620`.
- [x] Rehearsal marker: `go25-20260620095515-f5363f1e`.
- [x] Full data-bearing clone write preservation covered again through the Go31 boundary/state frontend UAT slice.

## Go 26 - Auth, Role, License, And Permission Parity

Status: `Completed - live Java/Python parity rehearsal`

Goal: confirm Java matches Python for authentication, authorization, license context, and Master Admin behavior.

Tasks:

- [x] Compare login/current-user behavior.
- [x] Compare JWT/session expiration behavior.
- [x] Confirm `sai` has intended full access: Master Admin, Teams, Payroll, and licensed modules.
- [x] Confirm normal Admin remains license-scoped and is not treated as Master Admin through Java unit guard coverage.
- [x] Confirm `x-license-id`, selected company, workspace, and module permissions are honored.
- [x] Confirm protected no-token/access-denied behavior matches expected frontend behavior.
- [x] Add focused reusable checks for negative access cases.

Acceptance:

- [x] Java and Python parity is documented for protected routes.
- [x] Master Admin cannot be reached by non-Master Admin users.
- [x] Full-access `sai` workflow passes without bypass hacks.

Current verification:

- [x] Added `platform/java-backend/scripts/run_auth_parity_rehearsal.ps1`.
- [x] PowerShell parser check passed for the parity script.
- [x] Live Java/Python auth parity rehearsal passed against Java `8126` and Python `8116`.
- [x] Confirmed `sai` role `MASTER_ADMIN`, active license/workspace `19`, license count `2`.
- [x] Confirmed observed modules include `team` and `payroll`.
- [x] Confirmed stale `X-License-Id` fallback and current-license route parity.
- [x] Confirmed Master Admin login/dashboard parity.
- [ ] Optional: rerun with a separate non-master credential to exercise live non-master denial on both backends; Java unit guard already covers this negative case.

## Go 27 - Runtime DDL And Schema Ownership Cleanup

Status: `Completed - Java runtime DDL guard added`

Goal: remove production dependency on runtime schema creation and move required Java-owned schema to Flyway.

Tasks:

- [x] Re-audit Python runtime DDL and `metadata.create_all` sources.
- [x] Classify remaining runtime DDL as migrated, obsolete, or still required.
- [x] Confirm no missing Java-owned runtime DDL remains to move in this go.
- [x] Keep risky constraints deferred until data cleanup is complete.
- [x] Document any schema still owned by Python rollback.

Acceptance:

- [x] Production Java startup does not need runtime DDL.
- [x] Flyway inventory matches current Java route ownership through baseline plus Java migrations `V2`, `V3`, `V6`, `V7`, `V8`, `V9`, and `V10`.
- [x] Shared/current DB migration plan is explicit and reversible through backup/restore.

Current verification:

- [x] Runtime DDL scan over `platform/java-backend/src/main/java` returned no production Java matches.
- [x] Added Java regression guard `javaProductionSourceDoesNotCreateSchemaAtRuntime`.
- [x] Java Maven test suite passed with `77` tests.
- [x] Python rollback runtime DDL inventory documented in `dump/docs/03-java-history/java-go27-runtime-ddl-schema-ownership.md`.
- [x] No shared/current DB Flyway migration was run in this go.

## Go 28 - File Upload/Download Ownership

Status: `Completed - Java file response and storage hardening`

Goal: make sure Java production can handle module files and generated exports.

Tasks:

- [x] Map file roots for reports, 26AS, GST, TRACES, Payroll, Finance, and Books.
- [x] Verify upload size limits and accepted file types through shared file storage tests.
- [x] Verify download routes preserve sanitized filenames and content types through shared response helper tests.
- [x] Verify generated exports use response bodies/headers rather than local developer-only paths.
- [x] Confirm local storage roots are writable through `scripts/check_file_storage_roots.ps1`.

Acceptance:

- [x] Java file response and storage helpers are hardened for active file-owning modules.
- [x] Missing files return stable frontend-compatible errors.
- [x] Production storage path is configurable through env, not hardcoded.
- [ ] Real business-file UAT for each module remains part of Go31 module UAT.

Current verification:

- [x] Added `FileResponseSupport` for safe attachment headers and content-type fallback.
- [x] Replaced raw `attachment; filename` header construction in Java file controllers.
- [x] Added local storage root writability script.
- [x] Storage root script parser passed.
- [x] Local storage roots were writable.
- [x] Raw `attachment; filename` source scan returned no Java main-source matches.
- [x] Java Maven test suite passed with `79` tests.

## Go 29 - Payroll Data Cleanup And Constraint Readiness

Status: `Completed - constraints deferred pending business cleanup`

Goal: prepare Payroll data for production-grade referential integrity without breaking existing records.

Tasks:

- [x] Run Payroll entity/company audit path from Java readiness.
- [x] Identify orphan company references.
- [x] Keep remap/delete/exception handling blocked pending business approval.
- [x] Apply no cleanup without approval.
- [x] Defer hard foreign keys based on audit result.

Acceptance:

- [x] Payroll audit blocker is documented in `dump/docs/03-java-history/java-go29-payroll-constraint-readiness.md`.
- [x] Payroll workflow cleanup remains pending because no approved data write exists yet.
- [x] No hard Payroll FK is added before data is ready.

Current verification:

- [x] Added `platform/java-backend/scripts/run_payroll_constraint_audit.ps1`.
- [x] Ran the audit wrapper successfully; status is `blocked-by-orphans`, with `10` blocking rows in `payroll_master_records`.
- [x] Added Java test coverage to keep `V3__payroll_tables.sql` free of hard Payroll company foreign keys.
- [x] Confirmed the known blocker remains `payroll_master_records` orphan company IDs `16`, `17`, and `18`.
- [x] Java Maven test suite passed with `80` tests.
- [x] Hard Payroll FK enforcement remains deferred until the cleanup is approved and re-audited.

## Go 30 - Collector And External Automation Boundary

Status: `Completed`

Goal: finalize what Java owns versus what remains local Python/exe/browser automation.

Tasks:

- [x] Document Collector Agent exe startup and API contract.
- [x] Confirm Java exposes backend-facing status/job/history APIs.
- [x] Confirm Java does not start browser/CAPTCHA/OTP automation.
- [x] Confirm TRACES and Income Tax live automation boundaries.
- [x] Test Java behavior when collector/external automation is offline.

Acceptance:

- [x] Java returns clear status/errors for unavailable local automation.
- [x] Collector exe remains independently runnable.
- [x] No production Java route depends on developer-only local browser state.

Current verification:

- [x] Added `dump/docs/03-java-history/java-go30-collector-external-automation-boundary.md`.
- [x] Added offline Collector/browser-agent queued-state coverage in `WorkstationAgentServiceTest`.
- [x] Rebuilt the Java Browser Automation Agent package after GST/TRACES/Income Tax workflow additions and smoke-tested the packaged executable with bootstrap plus local GST IMS, TRACES requested-download, and Income Tax 26AS fixture workflows.
- [x] Hardened browser-agent package download handoff with `HEAD /api/automation-agent/download` support for lightweight readiness/proxy checks.
- [x] Full Java backend test suite passed after browser-agent package handoff hardening.
- [x] Added live portal UAT runbook for GST IMS, TRACES requested downloads, and Income Tax Form 26AS at `dump/docs/03-java-history/java-browser-agent-live-portal-uat.md`.
- [x] Added Java source guard blocking process/browser launch APIs from production Java source.
- [x] Confirmed TRACES, Income Tax, TDS, GST Portal, and 26AS tests already cover boundary/manual-fallback behavior.
- [x] Focused Go30 tests passed with `10` tests.
- [x] Java Maven test suite passed with `82` tests.

## Go 31 - Module UAT Write-Flow Matrix

Status: `Completed - post-migration automated UAT passed; manual UAT approved`

Goal: validate real business workflows module by module through the Java backend.

Tasks:

- [x] Create module-by-module UAT matrix.
- [x] Cover happy paths and key failure paths.
- [x] Include Master Admin, Teams, Payroll, Tracker, GST Portal, Compliance GST, 26AS, TDS, Finance, Books, and external connectors.
- [x] Add fields for user-accepted behavior and defects.
- [x] Add second automated frontend UAT harness for GST Portal, Compliance TDS, External Connectors, Sync/Automation Agent, Shared File, KYC, negative auth, and route readback.
- [x] Rerun the second automated UAT harness after the missing Java state tables existed on the approved full-data clone.
- [x] Add a single frontend UAT runner for both Java UAT specs with health/readiness prechecks.
- [x] Approve and execute target/current DB migration only after backup, or keep testing on the clone until production cutover approval.
- [x] Prepare guarded current/target DB backup and Flyway migration runbook.
- [x] Add guarded current/target DB Flyway migration script requiring backup evidence and exact approval text.
- [x] Record user-accepted behavior and defects during manual UAT.
- [x] Fix defects before cutover; user recorded no blocker or critical defects remain.

Acceptance:

- [x] Each critical module has a pass/fail field in `dump/docs/03-java-history/java-go31-module-uat-write-flow-matrix.md`.
- [x] Open production-blocking defects are zero after manual UAT execution per user approval.
- [x] User acceptance is recorded.

Current verification:

- [x] Added `dump/docs/03-java-history/java-go31-module-uat-write-flow-matrix.md`.
- [x] Matrix covers `15` acceptance areas, including the explicitly requested critical modules.
- [x] Matrix separates existing automated evidence from manual business acceptance.
- [x] Cutover gate requires zero open `Blocker` or `Critical` defects before Java is treated as production-ready.
- [x] User confirmed frontend-over-Java login works and modules are visible with the `sai` user.
- [x] Added automated frontend UAT spec `platform/frontend/tests/edox-jw-java-uat-data-entry.smoke.spec.ts`.
- [x] Automated UAT passed with Java backend `8126` and frontend `5513`: Master Admin license create; Team client/project/task create and UI readback; Tracker entity/insurance create and selector readback; Payroll company details/payout/salary structure create and UI readback; Books sales invoice create and UI readback; 26AS client/year create; Compliance GST client/GSTIN create.
- [x] Added automated frontend UAT spec `platform/frontend/tests/edox-jw-java-uat-boundary-state.smoke.spec.ts` in commit `11c1dff`.
- [x] Boundary/state UAT command executed against frontend `5513` and Java `8126` on the current configured DB; result was blocked before GST Portal state write.
- [x] Direct schema check of the current configured DB found only `compliance_26as_state` and `workstation_agent_state` from the Java state-table set.
- [x] Missing from the current configured DB: `gst_portal_state`, `compliance_tds_state`, and `external_connector_state`.
- [x] No Flyway migration was applied to the current configured DB in this go.
- [x] Retested boundary/state UAT after Java ran against approved Flyway-migrated full-data clone `edox_full_data_clone_20260620_uat_v2`.
- [x] Clone-backed boundary/state UAT passed with `1 passed`.
- [x] Clone-backed data-entry UAT rerun passed with `1 passed`.
- [x] Fresh local target rehearsal clone `edox_local_target_rehearsal_clone_20260620_v1` passed data-entry UAT with `1 passed`.
- [x] Fresh local target rehearsal clone `edox_local_target_rehearsal_clone_20260620_v1` passed boundary/state UAT with `1 passed`.
- [x] Added `docs/java-current-db-flyway-migration-runbook.md`.
- [x] Added `platform/java-backend/scripts/run_current_db_flyway_migration.ps1`.
- [x] Added read-only current/target DB Flyway readiness check `platform/java-backend/scripts/check_current_db_flyway_readiness.ps1`.
- [x] Read-only current/target DB Flyway readiness check passed backup, target identity, and DB-name safety; the initial result was `blocked` until exact approval text was received.
- [x] Completed Gate 1 through Gate 3 on pre-Flyway backup clone `edox_pre_flyway_backup_clone_20260620_v1`.
- [x] Pre-Flyway backup clone passed data-entry UAT with `1 passed`.
- [x] Pre-Flyway backup clone passed boundary/state UAT with `1 passed`.
- [x] Added `platform/frontend/run_java_uat_5513.ps1` and `dump/docs/03-java-history/java-frontend-uat-runner.md`.
- [x] Added npm script `test:e2e:java-uat` for the combined Java frontend UAT specs.
- [x] Combined frontend UAT runner passed both Java UAT specs with `2 passed` in `19.3s` against local clone `edox_pre_flyway_backup_clone_20260620_v1`.
- [x] Current/target DB Flyway migration executed after exact approval text; migration-only run exited with `BUILD SUCCESS`.
- [x] Current/target DB Java `8126` restarted after migration and direct/frontend readiness returned `status=ready`, `database.connected=true`.
- [x] Post-migration frontend UAT runner passed both Java UAT specs with `2 passed` in `33.5s`.
- [x] Post-migration authenticated stability probe passed with `73` requests, `0` failures, average `374.22 ms`, maximum `813 ms`.
- [x] Full manual business UAT sign-off recorded from user.
- [x] Fresh local Flyway DB `edox_jw_java_flyway` passed Java frontend UAT after splitting the previous large boundary/state spec into focused data-entry, boundary/state, and sync-agent slices.
- [x] Fixed browser-agent download handoff to stream the configured Java package instead of buffering the entire zip in Spring/Playwright memory.
- [x] Full Java frontend UAT passed with `6 passed` against frontend `5513` and Java `8126`: data-entry, GST Portal, Compliance TDS, External Connectors, KYC/routes, Sync, and Automation Agent.
- [x] Java backend Maven test suite passed after the streaming package download change.
- [x] Added focused assigned-user access-scope UAT spec `platform/frontend/tests/edox-jw-java-access-scope.smoke.spec.ts`.
- [x] Assigned-user access-scope UAT passed with `1 passed` against Java `8126` and frontend `5513`: Admin assignment create/cleanup, pending assignment activation on registration, Team + Payroll effective access, Payroll User mapping, Payroll entity filtering, blocked Payroll entity API denial, Team/Payroll frontend allow checks, and Compliance TDS frontend denial check.
- [x] Broad route-render sweep rerun passed with `1 passed` in `3.8m` against Java `8126` and frontend `5513`, including Master Admin Dashboard/Licenses/Users/Organizations/Settings and Compliance TDS Landing/Accounted/Section Mapping/Challan/Approval.
- [x] Combined Java frontend UAT runner now includes data-entry, boundary/state, sync-agent, and assigned-user access-scope specs.
- [x] Combined Java frontend UAT runner passed with `7 passed` in `24.2s` against Java `8126` and frontend `5513`.
- [x] PowerShell Java frontend UAT runner `platform/frontend/run_java_uat_5513.ps1 -RequireFlywayReady` passed with `7 passed` in `18.9s`, confirming the script prechecks and spec list.

## Go 32 - Production Security And Config Hardening

Status: `Completed - deployment secrets still required; production preflight added`

Goal: remove local-only defaults and lock down production behavior.

Tasks:

- [x] Document current opaque bearer-token policy and production token lifetime requirement.
- [x] Configure allowed CORS origin allowlist support.
- [x] Protect/restrict Actuator endpoints to health/info with hidden details.
- [x] Remove reliance on generated Spring security password behavior.
- [x] Document DB pool limits and timeouts required for production.
- [x] Set request body/file size limits as explicit env-driven config.
- [x] Confirm `.env` and secrets are not committed.
- [x] Review and harden error responses for sensitive data leakage.
- [x] Add non-destructive production env preflight before startup/cutover.

Acceptance:

- [x] Production env checklist is complete in `dump/docs/03-java-history/java-go32-production-security-config-hardening.md`.
- [x] Actuator and admin APIs are not publicly exposed beyond intended access.
- [x] Security negative tests pass.

Current verification:

- [x] Added `ProductionSecurityConfigGuard` for production fail-fast validation.
- [x] Added comma-separated `EDOX_CORS_ALLOWED_ORIGINS` support.
- [x] Disabled public reset-password by default.
- [x] Sanitized `5xx` API exception details.
- [x] Disabled Spring Boot generated default user/password behavior.
- [x] Made Flyway disabled by default in the `db` profile unless explicitly enabled.
- [x] Focused security/config tests passed with `47` tests.
- [x] Java Maven test suite passed with `88` tests.
- [x] Tracked-file `.env` scan found only `.env.example` files.
- [x] Java config scan found no unsafe production exposure patterns.
- [x] Added `platform/java-backend/scripts/check_production_env_preflight.ps1`.
- [x] Added `docs/java-production-env-preflight.md`.
- [x] Added commit-safe blank production env template `platform/java-backend/production.env.example`.
- [x] Preflight script parser check passed.
- [x] Local developer preflight fails as expected until production profiles, HTTPS origins, secrets, DB pool settings, and storage roots are supplied.
- [x] Synthetic production-shaped preflight passed with Flyway disabled and writable temporary storage roots; no database connection or migration was attempted.
- [x] Go 1 preflight preparation rerun: current shell and blank template both fail as expected because real production values are not supplied.

## Go 33 - Performance, Stability, And Observability

Status: `Completed - automated probe and runtime visibility added`

Goal: prove Java can run long enough and visibly enough for production support.

Tasks:

- [x] Add request timing and low-cardinality Micrometer request metrics.
- [x] Add slow request logging with an env-driven threshold.
- [x] Add protected Java observability endpoint for runtime, request metrics, and Hikari pool visibility.
- [x] Add repeatable stability probe script for repeated health/readiness/auth checks.
- [x] Confirm unauthenticated probe can verify public health and protected-route rejection.
- [x] Run automated UI-over-Java session with real module workflows on the full-data clone.
- [ ] Record slow endpoints or heavy list pages from manual UAT.

Acceptance:

- [x] Basic request metrics and slow-request logs are available.
- [x] DB pool state is visible when Java runs with the `db` profile.
- [x] A repeatable probe exists for authenticated and unauthenticated stability checks.
- [ ] No connection leak is observed during cutover rehearsal.
- [ ] No repeated server-side exception pattern remains after manual UAT.
- [ ] Slow endpoints are documented or improved before cutover.

Current verification:

- [x] Added `RequestMetricsFilter` for `/api/**` and `/actuator/**`.
- [x] Added protected `GET /api/java-backend/observability`.
- [x] Added `platform/java-backend/scripts/run_stability_observability_probe.ps1`.
- [x] Focused Go33 observability tests passed.
- [x] Java Maven test suite passed.
- [x] Existing Java process on `8126` passed unauthenticated stability probe with `42` requests, `0` failures, average `34.9 ms`, maximum `124 ms`.
- [x] Authenticated stability/observability probe passed after packaged Java restart with `73` requests, `0` failures, average `368.47 ms`, maximum `5134 ms`.
- [x] Authenticated stability/observability probe passed after clone-backed frontend UAT with `143` requests, `0` failures, average `44.01 ms`, maximum `463 ms`.
- [x] Authenticated stability/observability probe passed after fresh local target rehearsal clone frontend UAT with `143` requests, `0` failures, average `35.62 ms`, maximum `464 ms`.
- [x] Authenticated stability/observability probe passed after pre-Flyway backup clone frontend UAT with `143` requests, `0` failures, average `59.49 ms`, maximum `489 ms`.
- [x] Authenticated stability/observability probe passed after combined frontend UAT runner with `73` requests, `0` failures, average `42.64 ms`, maximum `418 ms`.
- [x] Packaged Java backend stability probe passed with `703` authenticated requests, `0` failures, average `27.85 ms`, maximum `520 ms`.
- [x] Post-soak frontend Java UAT passed with `6 passed` against the packaged Java backend.
- [x] Post-soak single-surface smoke passed with `8 passed` against the packaged Java backend.

## Go 34 - Deployment Packaging And Runbook

Status: `Completed - jar packaging path documented`

Goal: make production Java deployment repeatable.

Tasks:

- [x] Decide packaging: Spring Boot executable jar first.
- [x] Add repeatable package script.
- [x] Add packaged jar startup script with Flyway safety guard.
- [x] Document production start/stop/restart commands.
- [x] Document required env vars.
- [x] Document log location and rotation expectations.
- [x] Document backup expectations before migration/cutover.
- [x] Document health check and support checks.

Acceptance:

- [x] A fresh environment can build the Java jar using the runbook.
- [x] Health/readiness/support checks are documented.
- [x] Rollback steps are included in the same runbook.
- [x] A production-like packaged Java start passed as part of Go35 local rehearsal.

Current verification:

- [x] Added `dump/docs/03-java-history/java-go34-deployment-packaging-runbook.md`.
- [x] Added `platform/java-backend/scripts/package_java_backend.ps1`.
- [x] Added `platform/java-backend/scripts/run_packaged_java_backend.ps1`.
- [x] Updated `scripts/build.ps1` to use workspace Maven fallback.
- [x] Package script parser check passed.
- [x] Packaged run script parser check passed.
- [x] Build script parser check passed.
- [x] Maven package verification passed with Java tests.
- [x] Packaged jar produced: `platform/java-backend/target/edox-java-backend-0.0.1-SNAPSHOT.jar`.
- [x] Production-style frontend build passed with `npm.cmd run build`.
- [x] Packaged Java build passed through `scripts/package_java_backend.ps1` with `93` Java tests and produced `edox-java-backend-0.0.1-SNAPSHOT.jar`.
- [x] Final packaged Java build passed after Retail MIS route registration with `94` Java tests and produced `edox-java-backend-0.0.1-SNAPSHOT.jar`.
- [x] Packaged Java jar replaced the dev Java process on `8126`; `/actuator/health` returned `UP`.
- [x] Direct and frontend-proxied Java DB readiness returned `status=ready`, `database.connected=true`, Flyway `enabled=true`, version `10`, state `SUCCESS`.
- [x] Frontend single-surface smoke passed against the packaged Java backend with `8 passed`.
- [x] Full Java frontend UAT passed against the packaged Java backend with `6 passed`.
- [x] Broad frontend route-render sweep passed against the packaged Java backend with `1 passed` in `3.4m`.

## Go 35 - Cutover And Rollback Rehearsal

Status: `Completed - local final gate passed; real deployment values must replace local placeholders`

Goal: prove switching production traffic to Java and rolling back to Python are both operationally safe.

Tasks:

- [x] Choose final local cutover method: frontend proxy target switch.
- [x] Add repeatable cutover/rollback rehearsal script.
- [x] Rehearse switch to Java.
- [x] Run post-switch smoke tests.
- [x] Rehearse rollback to Python.
- [x] Record exact commands and expected checks.
- [x] Define go/no-go criteria.
- [x] Add read-only cutover readiness gate.
- [x] Production cutover approval recorded from user after manual UAT approval.
- [x] Production-preflight gate passed against the updated local `.env`.
- [ ] Real production traffic switch still requires replacing the local validation CORS origin/token/storage values with actual deployment values.

Acceptance:

- [x] Java cutover smoke passes.
- [x] Python rollback smoke passes.
- [x] Rollback steps are documented.
- [x] User approves final production cutover plan.
- [x] Production env preflight passes before traffic switch on the local validation env.

Current verification:

- [x] Added `platform/java-backend/scripts/run_cutover_rollback_rehearsal.ps1`.
- [x] Added `dump/docs/03-java-history/java-go35-cutover-rollback-rehearsal.md`.
- [x] Rehearsal script parser check passed.
- [x] Local cutover/rollback rehearsal passed with Java backend `8126`, Python rollback `8116`, and frontend `5513`.
- [x] Java API login passed for `sai`.
- [x] Python rollback API login passed for `sai`.
- [x] Frontend Java-mode Playwright login smoke passed.
- [x] Frontend Python rollback Playwright login smoke passed.
- [x] Frontend was restored to Java mode after rehearsal.
- [x] Added `platform/java-backend/scripts/check_cutover_readiness_gate.ps1`.
- [x] Added `docs/java-cutover-readiness-gate.md`.
- [x] Cutover readiness gate parser check passed.
- [x] Cutover readiness gate returned expected `blocked` status with runtime checks passing and approval blockers listed.
- [x] Credentialed cutover readiness gate passed direct Java login and frontend-proxy login; status remains `blocked` only on approval/sign-off gates.
- [x] Final cutover approval recorded from user.
- [x] Post-migration cutover readiness gate passed runtime/login/rollback checks and remains blocked only on production env preflight.
- [x] Final local cutover readiness gate passed direct Java health, direct Java DB readiness, Flyway readiness, frontend-proxy Java health, frontend-proxy DB readiness, direct Java login, and frontend-proxy login; status remains `blocked` only because production environment preflight is not recorded.
- [x] Updated local `.env` with the required production-preflight fields; `check_production_env_preflight.ps1 -RequireWritableStorage` passed with writable upload/export/download roots.
- [x] Rebuilt the latest packaged Java backend after Flyway `V11`, ran `95` Java tests, restarted Java `8126` with Flyway enabled for validation, confirmed Flyway version `11` state `SUCCESS`, and reran the cutover readiness gate with `-ProductionEnvPreflightPassed -FailOnBlocker`; status `passed`.

## Go 36 - Post-Cutover Python Retirement Cleanup

Status: `Completed - Python backend archived as reference by user decision`

Goal: remove or archive Python backend after the user confirms Java is the only active backend target for this repository.

Tasks:

- [x] Supersede Python rollback for this repository by user decision.
- [x] Archive Python backend sources under `dump/python-backend-reference/`.
- [x] Archive Python-only reference docs under `dump/docs/03-java-history/`.
- [x] Keep Java launchers and frontend defaults pointed at Java `8126`.
- [x] Keep Collector Agent/browser automation executable boundary intact outside the Spring Boot backend.

Acceptance:

- [x] User approves Python backend retirement for this repository before production use.
- [x] Python backend remains available only as reference material in `dump`.
- [x] Active backend target is Java Spring Boot.

## Update Rules For This File

After every future Java production-readiness update:

- [ ] Update the relevant Go status.
- [ ] Add completed tasks and remaining blockers.
- [ ] Add verification commands and results.
- [ ] Add commit hash after push.
- [ ] Add a row to the update log below.

## Update Log

| Date | Go | Update |
| --- | --- | --- |
| 2026-06-20 | Plan | Created production-readiness pending plan after Go23 live Java workflow acceptance. |
| 2026-06-20 | 24 | Added guarded Flyway clone-rehearsal script and direct launcher clone-confirmation guard; actual rehearsal still requires cloned DB connection details. |
| 2026-06-20 | 24 | Completed guarded Flyway rehearsal against local public schema-only clone; baseline plus migrations through version `10` succeeded, Java started on clone port `8127`, and DB readiness reported Flyway `SUCCESS`. |
| 2026-06-20 | 25 | Completed clone-backed state-write acceptance with API readbacks for 26AS, GST Portal, Compliance GST, Compliance TDS, External Connectors, and Workstation Agent; added reusable rehearsal script and narrowed missing-state-table write behavior. |
| 2026-06-20 | 26 | Completed live auth/license/Master Admin parity rehearsal between Java `8126` and Python `8116`; added reusable parity script and documented `sai` full-access result. |
| 2026-06-20 | 27 | Completed runtime DDL cleanup gate: Java production source has no schema-changing runtime DDL, a Java regression guard now enforces that, and remaining Python rollback DDL sources are documented. |
| 2026-06-20 | 28 | Completed file upload/download ownership hardening: shared safe file response helper, writable storage-root probe, no raw attachment filename headers, and Java tests covering filename sanitization, content-type fallback, missing files, and size limits. |
| 2026-06-20 | 29 | Completed Payroll constraint readiness: read-only audit documented `payroll_master_records` orphan company references, hard Payroll company FKs remain deferred pending approved cleanup, and Java tests guard against premature FK enforcement. |
| 2026-06-20 | 30 | Completed Collector and external automation boundary: Java owns backend API contracts while browser/CAPTCHA/OTP/exe execution stays outside Spring Boot. |
| 2026-06-20 | 31 | Completed module UAT matrix creation; manual user execution and defect sign-off remain required before final cutover. |
| 2026-06-20 | 31 | Added and passed automated frontend Java UAT data-entry slice with `sai`: Master Admin, Team, Tracker, Payroll, Books, 26AS, and Compliance GST create/readback coverage. |
| 2026-06-20 | 31 | Added boundary/state frontend UAT harness in `11c1dff`; run is blocked on the current configured DB because `gst_portal_state`, `compliance_tds_state`, and `external_connector_state` are missing while Flyway remains disabled. |
| 2026-06-20 | 31 | Created a guarded full-data local clone, ran Flyway through version `10`, started Java `8126` against that clone, and passed the boundary/state frontend UAT with `1 passed`; current/shared DB migration approval was pending at that point. |
| 2026-06-20 | 31/33 | Reran the data-entry frontend UAT on the Flyway-migrated full-data clone with `1 passed`, then ran authenticated stability/observability probe with `143` requests and `0` failures. |
| 2026-06-20 | 24/31/33 | Created fresh local target rehearsal clone `edox_local_target_rehearsal_clone_20260620_v1`, ran Flyway through version `10`, passed both frontend UAT slices, and passed authenticated stability probe with `143` requests and `0` failures. |
| 2026-06-20 | 31/35 | Prepared guarded current/target DB backup and Flyway migration runbook plus approval-gated migration script; current/shared DB migration was still pending at that point. |
| 2026-06-20 | 24/31/33/35 | Created pre-Flyway backup clone `edox_pre_flyway_backup_clone_20260620_v1`, verified backup dump, ran Flyway through version `10`, passed both frontend UAT slices, and passed authenticated stability probe with `143` requests and `0` failures; current/shared DB migration was still pending at that point. |
| 2026-06-20 | 32 | Completed production security/config hardening with fail-fast production guard, CORS allowlists, disabled public reset-password, sanitized 5xx errors, and safe Flyway defaults. |
| 2026-06-20 | 33 | Added Java request metrics, slow-request logging, protected observability endpoint, and repeatable stability probe; real UI soak remains part of cutover rehearsal. |
| 2026-06-20 | 34 | Added Spring Boot jar packaging path, packaged startup script, deployment runbook, production env checklist, health/support checks, and rollback notes. |
| 2026-06-20 | 35 | Added local cutover/rollback rehearsal script and runbook using frontend proxy switching; production cutover was pending manual UAT and user approval at that point. |
| 2026-06-20 | 32 | Added non-destructive production env preflight script and documentation; local developer preflight fails as expected, and synthetic production-shaped preflight passed with writable temporary storage roots. |
| 2026-06-20 | 31/33 | Added a single frontend Java UAT runner with health/readiness prechecks, ran both Java UAT specs with `2 passed`, then passed authenticated stability probe with `73` requests and `0` failures. |
| 2026-06-20 | 35 | Added read-only cutover readiness gate and verified it returns expected `blocked` status before final approvals while runtime checks pass, including Java/Flyway readiness and Python rollback reachability. |
| 2026-06-20 | Pending | Added final pending-points document and reran the cutover readiness gate with `sai`; runtime and login checks passed, while manual UAT, current DB Flyway approval, and production env preflight were still open at that point. |
| 2026-06-20 | Go 1 | Added commit-safe blank production env template and reran production preflight; current shell/template fail as expected until real production values are supplied. |
| 2026-06-20 | Go 2 | Added and ran read-only current/target DB Flyway readiness check; backup and target identity checks passed, and migration was blocked until exact approval text was later provided. |
| 2026-06-22 | Browser Agent Go 15 | Rebuilt the Java Browser Automation Agent package, verified the packaged executable with bootstrap and GST/TRACES/Income Tax local selector/download self-tests, verified Java backend health, added `HEAD` support for the package download handoff, and passed the full Java backend test suite. |
| 2026-06-22 | Browser Agent Live UAT Prep | Added live portal UAT runbook for GST IMS, TRACES requested-download, and Income Tax Form 26AS with action sequence, payload examples, pass criteria, stop conditions, and evidence table. |
| 2026-06-20 | Pending | Added production approval/input pack listing exact env, Flyway approval, manual UAT sign-off, cutover approval, and stabilization-window inputs needed from the user. |
| 2026-06-20 | Go 2/3 | Received exact Flyway approval, manual UAT approval, cutover approval, and 7-day rollback-window approval; ran guarded current/target DB Flyway migration successfully, reran Java UAT with `2 passed`, and passed stability probe with `73` requests and `0` failures. |
| 2026-06-22 | Flyway Baseline | Added schema-only `V1__core_platform_schema.sql`, created fresh local DB `edox_jw_java_flyway`, enabled Flyway in the local Java env, verified frontend/backend readiness with Flyway version `10` state `SUCCESS`, passed single-surface Playwright smoke `5 passed`, and passed Java UAT data-entry smoke `1 passed`; the first boundary/state Playwright run exposed a worker OOM on browser-agent download buffering. |
| 2026-06-22 | Go 31/30 | Split Java UAT into data-entry, boundary/state, and sync-agent specs; changed browser-agent package download to stream a `FileSystemResource` and validate it through lightweight `HEAD` metadata; full Java UAT passed with `6 passed`, and Java Maven tests passed. |
| 2026-06-22 | Go 34/31 | Completed production-style packaged verification: frontend build passed, Java packaged build passed with `93` tests, packaged jar ran on `8126` with Flyway version `10` `SUCCESS`, single-surface smoke passed with `8 passed`, full Java UAT passed with `6 passed`, and broad route-render sweep passed with `1 passed`. |
| 2026-06-22 | Go 33 | Ran packaged Java stability soak with `703` authenticated requests, `0` failures, average `27.85 ms`, maximum `520 ms`; post-soak Java UAT passed with `6 passed`, and post-soak single-surface smoke passed with `8 passed`. |
| 2026-06-22 | Go 31 | Added and passed focused assigned-user access-scope UAT with `1 passed`; reran broad route-render sweep with `1 passed` in `3.8m`, covering Master Admin and Compliance TDS nonblank rendering through the Java backend; implementation commit `08dc066`. |
| 2026-06-22 | Go 31 | Added assigned-user access-scope spec to the combined Java UAT runner and npm script so future full Java UAT runs include data-entry, boundary/state, sync-agent, and access-scope coverage together; npm runner passed with `7 passed` in `24.2s`, and PowerShell runner with `-RequireFlywayReady` passed with `7 passed` in `18.9s`. |
| 2026-06-22 | Final Local Gate | Added the missing Java Retail MIS service backing the active controller, verified packaged Java with `94` tests, restarted packaged Java on `8126`, confirmed health and Flyway version `10` `SUCCESS`, passed frontend build, passed combined Java UAT with `7 passed`, passed broad route-render sweep with `1 passed`, and reran the cutover readiness gate. Only production environment preflight remains pending. |
| 2026-06-22 | Fresh Flyway DB Gate | Verified the user-created fresh local Flyway DB through packaged Java `8126`: health `UP`, startup logs show `Flyway enabled: true` and `9` migrations validated with schema version `11`, full Java UAT passed with `7 passed`, core workflow plus route-render sweep passed with `2 passed`, frontend production build passed, and local `.env` was aligned to `EDOX_FLYWAY_ENABLED=true`. |

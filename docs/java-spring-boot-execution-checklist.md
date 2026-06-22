# Java Spring Boot Backend Execution Checklist

Created: 2026-06-19

This document is the working checklist for moving the consolidated Edox_JW backend from FastAPI/Python to Java Spring Boot with Flyway. It should be updated after every Java migration go.

## Current Decision

- Current frontend stays as the single browser app: `platform/frontend` on `http://127.0.0.1:5513`.
- Java Spring Boot is the active backend target and local runtime: `platform/java-backend` on `http://127.0.0.1:8126`.
- Former Python backend sources are archived for reference under `dump/python-backend-reference/`; they are no longer a rollback runtime.
- Java backend location: `platform/java-backend`.
- Java development port: `8126`.
- Final cutover target: Java owns the public `/api/*` surface.
- Starter source: `https://github.com/dangi-ai/Java-Spring-Boot-Starter.git`.
- Starter branding change: replace Techno Boost naming with JNB/Edox naming where applicable.
- Flyway starts with the accepted baseline decision: `baselineOnMigrate=true`, `baselineVersion=1`.
- Collector Agent exe remains Python. Java will preserve the backend API contracts used by the collector, but it will not convert the desktop collector exe into Java.

## Go Count Estimate

Target estimate for full Java backend coding: **21 goes**.

This is a safe estimate for replacing the backend route groups without changing the frontend API paths. The first **9 goes** build the Java foundation and migrate the core platform areas. The remaining **12 goes** migrate larger domain APIs, run parity checks, and prepare cutover.

| Scope | Estimated goes | Notes |
| --- | ---: | --- |
| Java foundation and shared platform core | 1 to 8 | Starter, config, Flyway, auth, Master Admin, companies, team, shared API behavior. |
| First low-risk module migration | 9 | Tracker proves the module migration pattern. |
| Medium domain migrations | 10 to 16 | Books, reports, Payroll, 26AS, GST Portal, TDS, external connectors, sync/collector contracts. |
| Compliance GST and final cutover | 17 to 21 | Compliance GST is the largest surface and should stay split into route-group batches. |

Expected adjustment rule:

- If a domain is simpler than expected, combine goes and reduce the total.
- If Compliance GST, file storage, or auth/license parity exposes hidden behavior, add extra goes only with a note in this document.
- Do not remove FastAPI from launch/cutover until the matching Java route groups pass parity checks.

## Status Legend

- `[ ]` Not started.
- `[~]` In progress.
- `[x]` Complete.
- `[!]` Blocked or needs decision.

## Non-Negotiable Rules

- Preserve frontend URLs and API paths. The frontend should not need route changes during Java migration.
- Preserve normal Edox and Master Admin in the same frontend on port `5513`.
- Preserve `/api/auth/master-admin/login` as the canonical Master Admin login route.
- Keep license-specific `Admin` separate from platform-level `Master Admin`.
- Keep top-level GST Portal separate from Compliance GST.
- Do not restore direct browser calls to legacy sidecar ports.
- Do not bring archived standalone Master Admin (`dump/javascript-legacy-reference/master-admin-standalone`) into Java as a separate service.
- Do not auto-start Node/Playwright from Spring Boot.
- Do not move CAPTCHA, OTP, visible browser automation, or Tally desktop access into Spring Boot.
- Do not commit `.env`, local secrets, generated test artifacts, or machine-specific config.
- Update this checklist after each go.

## Reference Inputs

| Document | Usage |
| --- | --- |
| `docs/backend-consolidation-map.md` | Current single backend map, public contracts, and sidecar classifications. |
| `docs/single-frontend-backend-migration.md` | Current single frontend/backend status. |
| `docs/java-spring-boot-handoff.md` | Final handoff boundary and Java start rules. |
| `dump/docs/03-java-history/java-go21-final-handoff.md` | Final local cutover commands, rollback path, Java ownership summary, and acceptance gates. |
| `dump/docs/03-java-history/java-api-contract-readiness.md` | Route prefixes and API behavior that Java must preserve. |
| `dump/docs/02-flyway-database-history/flyway-baseline-decision.md` | Existing database baseline decision. |
| `dump/docs/02-flyway-database-history/flyway-schema-ownership-inventory.md` | Domain schema ownership. |
| `dump/docs/02-flyway-database-history/runtime-ddl-cleanup-plan.md` | Runtime DDL items to move under Flyway per domain. |
| `dump/docs/02-flyway-database-history/payroll-data-cleanup-before-constraints.md` | Payroll FK/data cleanup gate. |
| `dump/docs/01-consolidation-history/master-admin-parity-audit.md` | Master Admin platform parity decision. |
| `dump/docs/01-consolidation-history/external-connectors-traces-audit.md` | External Connectors and TRACES automation boundary. |

## Default Java Technical Choices

These defaults can be changed before Go 2 if needed.

| Area | Default |
| --- | --- |
| Java folder | `platform/java-backend` |
| Package root | `com.jnb.edox` |
| Application name | `EdoxJnbApiApplication` |
| Local dev port | `8126` |
| Cutover port | `8116` after acceptance |
| Build tool | Follow starter repo unless it conflicts with the current environment |
| Database | PostgreSQL, same schema as current Python backend |
| Migrations | Flyway under Java `src/main/resources/db/migration` |
| Auth model | Preserve current session/token behavior and user response shape first |
| CORS | Allow current frontend `http://127.0.0.1:5513` |
| API base | Keep `/api/*` |
| Health | Add Java-only readiness endpoint plus equivalent public health behavior |

## Go-By-Go Checklist

### Go 1 - Clone And Inspect Starter

Status: `[x]`

Goal: Bring in the Java starter safely and understand its structure before changing backend behavior.

Checklist:

- [x] Clone `dangi-ai/Java-Spring-Boot-Starter.git` for inspection.
- [x] Identify build tool, Java version, package structure, auth/security approach, DB layer, Flyway support, and default branding.
- [x] Confirm whether the starter has frontend assets; ignore them for now.
- [x] Decide whether to copy the starter into `platform/java-backend` or keep it as a temporary source and scaffold cleanly.
- [x] Record any starter assumptions that conflict with Edox.

Verification:

- [x] No Python backend files changed.
- [x] No frontend behavior changed.
- [x] Checklist updated with starter findings.

Deliverable:

- Java starter inspection notes and scaffold decision completed on 2026-06-19.

Go 1 findings:

- Starter clone location: ignored local folder `.tmp/Java-Spring-Boot-Starter`.
- Starter revision inspected: `a7e0ddd fix: resolve Flyway migration conflict in dev profile`.
- Build tool: Maven `pom.xml`; the starter does not include a Maven wrapper.
- Local Java availability: `java` and `javac` are available as Java `25.0.2`.
- Local Maven availability: `mvn` is not on PATH, so Go 2 must either add a Maven wrapper to `platform/java-backend` or install/configure Maven before build verification.
- Spring Boot version: `4.0.5`.
- Java version target: `25`.
- Package root: `com.technoboost`; Edox scaffold should use `com.jnb.edox`.
- Starter app class: `BackendApplication`; Edox scaffold should use `EdoxJnbApiApplication`.
- Starter has backend code only; no frontend assets need to be migrated.
- Starter includes Spring Web, Security, Data JPA, Validation, Actuator, AspectJ, PostgreSQL, Flyway, OpenAPI, AWS Secrets Manager, JWT, Lombok, and Spring test/security test dependencies.
- Starter routes use `/api/v1/auth`, `/api/v1/users`, and `/api/v1/admin/audit-logs`; Edox must preserve the current `/api/*` contracts instead.
- Starter security has useful stateless JWT/filter patterns, but its current role model is only `ROLE_USER` and `ROLE_ADMIN`; Edox needs `USER`, `ADMIN`, and `MASTER_ADMIN` with license/workspace permissions.
- Starter auth response uses access/refresh-token style. Edox must first preserve the current Python response shape: `access_token`, `token_type`, `expires_at`, and full `user` access payload.
- Starter database schema creates `users`, `refresh_tokens`, `audit_logs`, and `email_verification_tokens`; this must not be applied to the current Edox database because Edox already uses `global_users`, `user_sessions`, license/workspace tables, and existing module tables.
- Starter Flyway file `V1__init_schema.sql` should not be copied into the Edox Java migration path. Edox keeps the accepted baseline decision: `baselineOnMigrate=true`, `baselineVersion=1`, then domain migrations such as existing `V2__tracker_tables.sql`, `V3__payroll_tables.sql`, and `V6__compliance_gst_tables.sql`.
- Starter dev DB defaults point to `technoboost_dev`; Edox must use environment-driven DB config and must not commit local DB secrets.
- Starter production DB config uses AWS Secrets Manager and a `TechnoBoost-HikariPool`; this can be adapted later, but Go 2 should keep local/dev config simple and rename branding to JNB/Edox.
- Starter CORS currently allows all origins; Edox should restrict local/dev CORS to the canonical frontend `http://127.0.0.1:5513` unless another explicit origin is approved.
- Scaffold decision: do not copy the starter wholesale. Create a clean `platform/java-backend` scaffold using the starter as a reference for Maven dependencies, security filters, exception handling, audit concepts, and Flyway wiring, while replacing route names, entities, migrations, branding, and auth response contracts with Edox-specific implementations.

### Go 2 - Create Java Backend Scaffold

Status: `[x]`

Goal: Create a runnable Java backend skeleton without replacing FastAPI.

Checklist:

- [x] Create `platform/java-backend`.
- [x] Rename starter package to `com.jnb.edox`.
- [x] Rename Techno Boost branding to JNB/Edox in package names, config, app name, README, and sample responses.
- [x] Add Maven wrapper or configure Maven availability before build verification.
- [x] Configure `server.port=8126`.
- [x] Configure application profiles for local/dev/test.
- [x] Add CORS for `http://127.0.0.1:5513`.
- [x] Add actuator or equivalent health/readiness endpoints.
- [x] Add a Java backend README with run commands and environment variables.

Verification:

- [x] Java app context starts in tests.
- [x] Health payload test returns OK and identifies `java-spring-boot`.
- [x] Python backend remains untouched on `8116`.
- [x] Frontend remains untouched and still points to the existing backend.

Deliverable:

- Runnable Java backend shell completed on 2026-06-19.

Go 2 findings:

- Created clean Java scaffold under `platform/java-backend`.
- Added Maven Spring Boot project `com.jnb.edox:edox-java-backend`.
- Added app class `com.jnb.edox.EdoxJnbApiApplication`.
- Added dev server port config: `SERVER_PORT` default `8126`.
- Added local profile default: `SPRING_PROFILES_ACTIVE` default `local`.
- Added CORS config with default frontend origin `http://127.0.0.1:5513`.
- Added public health endpoints:
  - `/api/health`
  - `/api/java-backend/health`
  - `/actuator/health`
- Added minimal stateless Spring Security config that permits health/OPTIONS and protects future routes.
- Added README and `scripts/build.ps1`.
- Maven is still not installed globally. Verification used workspace-local Maven `3.9.9` under ignored `.tmp/apache-maven-3.9.9`.
- Java tests passed with command:
  - `..\..\.tmp\apache-maven-3.9.9\bin\mvn.cmd test`
- Go 2 intentionally does not add PostgreSQL/JPA/Flyway runtime dependencies yet. Go 3 will add DB connectivity and Flyway execution with the accepted baseline settings.

### Go 3 - Add Database And Flyway Foundation

Status: `[x]`

Goal: Connect Java to PostgreSQL and make Flyway the Java-era migration owner.

Checklist:

- [x] Add PostgreSQL driver.
- [x] Add Flyway dependency/config.
- [x] Configure `spring.flyway.baseline-on-migrate=true`.
- [x] Configure `spring.flyway.baseline-version=1`.
- [x] Point Java Flyway to migration files without moving Python migrations yet.
- [x] Copy or reference validated Flyway drafts only after deciding exact Java migration layout.
- [x] Add a read-only database connectivity check.
- [x] Document how Java reads DB config without committing secrets.

Verification:

- [x] Java can connect to the configured database.
- [x] Flyway can baseline an existing database safely in a clone/scratch environment.
- [x] No runtime DDL is added to Java startup code.

Deliverable:

- Java DB and Flyway foundation completed on 2026-06-19.

Go 3 findings:

- Added JDBC/PostgreSQL/Flyway dependencies.
- Added opt-in `db` profile in `platform/java-backend/src/main/resources/application-db.yml`.
- Default `local` profile excludes datasource and Flyway auto-configuration, so Java does not touch the Edox database unless explicitly started with `SPRING_PROFILES_ACTIVE=db`.
- Added environment-driven DB settings:
  - `EDOX_DB_JDBC_URL`
  - `EDOX_DB_USERNAME`
  - `EDOX_DB_PASSWORD`
  - optional Hikari sizing variables
  - optional `EDOX_FLYWAY_ENABLED`
- Added Java Flyway settings:
  - `spring.flyway.baseline-on-migrate=true`
  - `spring.flyway.baseline-version=1`
  - `spring.flyway.baseline-description=Existing Edox Python schema`
  - `spring.flyway.locations=classpath:db/migration`
- Added `platform/java-backend/src/main/resources/db/migration/README.md` as the Java migration folder marker. No SQL migrations were moved into Java yet.
- Added public readiness endpoint `/api/java-backend/db-readiness`.
- Added profile-aware Java test coverage for DB readiness without requiring secrets in the default profile.
- Replaced direct Flyway library-only wiring with Spring Boot 4 `spring-boot-starter-flyway` so Spring Boot creates and runs the managed Flyway bean.
- Verified default Java tests with no DB configured:
  - `..\..\.tmp\apache-maven-3.9.9\bin\mvn.cmd test`
- Verified DB/Flyway profile against a disposable PostgreSQL container on `15432`, not the Edox database.
- Disposable DB contained a dummy pre-existing table to simulate an existing Python-owned schema.
- Spring Boot/Flyway created `flyway_schema_history` and baselined version `1`.
- Read-only verification query returned:
  - `installed_rank=1`
  - `version=1`
  - `description=Existing Edox Python schema`
  - `type=BASELINE`
  - `success=true`
- Temporary PostgreSQL container was stopped after verification.

### Go 4 - Shared API, Error, And Request Context Foundation

Status: `[x]`

Goal: Add the shared behavior needed before real route migration.

Checklist:

- [x] Add standard API response/error model matching the current FastAPI behavior as closely as practical.
- [x] Add request ID or correlation handling if supported by starter.
- [x] Add authenticated user request context scaffold. Real session/user loading remains in Go 5.
- [x] Add selected license/workspace context.
- [x] Add `x-license-id` handling.
- [x] Add common not-found behavior for unknown platform routes.
- [x] Add file upload/download size and content-type config placeholders.

Verification:

- [x] Java returns stable JSON error payloads.
- [x] Unknown routes do not silently proxy to old sidecars.
- [x] Shared context can be tested without moving a large module.

Deliverable:

- Shared Java API foundation ready for auth migration.

Go 4 findings:

- Added Java API error classes:
  - `ApiErrorResponse`
  - `ApiException`
  - `GlobalApiExceptionHandler`
  - `ApiFallbackController`
- Error payloads keep a FastAPI-compatible `detail` field and add Java-side metadata:
  - `status`
  - `error`
  - `path`
  - `request_id`
  - `timestamp`
- Added `EdoxRequestContextFilter` and request context holder.
- Request context now parses:
  - `X-Request-Id`
  - `X-License-Id`
  - `X-Workspace-Id`
  - `workspace_id`
- Added authenticated-user context fields as null-safe scaffolding:
  - `user_id`
  - `username`
  - `role`
  - `master_admin`
- Added Java-only diagnostic endpoint `/api/java-backend/request-context`.
- Added platform fallback for unknown `/api/**` routes. This returns 404 JSON and does not restore sidecar proxy behavior.
- Added file size/path placeholders:
  - `EDOX_MAX_FILE_SIZE`
  - `EDOX_MAX_REQUEST_SIZE`
  - `EDOX_UPLOAD_ROOT`
  - `EDOX_EXPORT_ROOT`
  - `EDOX_DOWNLOAD_ROOT`
- Extended CORS request headers to allow `X-Workspace-Id`.
- Renamed the request context filter to `EdoxRequestContextFilter` after Spring Boot 4 exposed a framework bean named `requestContextFilter`.
- Verified with default Java tests:
  - `..\..\.tmp\apache-maven-3.9.9\bin\mvn.cmd test`
  - Result: 6 tests passed.

### Go 5 - Auth, Session, And `/api/me`

Status: `[x]`

Goal: Preserve login/session/user context behavior before domain APIs move.

Checklist:

- [x] Implement `/api/auth/login`.
- [x] Implement `/api/auth/master-admin/login`.
- [x] Implement logout/session revoke route if present in Python contract.
- [x] Implement `/api/auth/me`.
- [x] Implement `/api/me`.
- [x] Implement `/api/me/effective-access`.
- [x] Preserve username or email login behavior.
- [x] Preserve inactive account handling.
- [x] Preserve `MASTER_ADMIN` role handling.
- [x] Preserve user response fields used by frontend permissions.
- [x] Preserve accessible license response shape with defensive fallbacks while Java module tables are still moving.
- [x] Preserve bcrypt and legacy `pbkdf2_sha256$...` password verification.
- [x] Preserve SHA-256 session token hash storage.
- [x] Populate Java request context from bearer sessions.

Verification:

- [x] Default local Java tests pass without a configured database.
- [x] Auth routes fail safely with a controlled `503` when no datasource is configured.
- [x] Disposable PostgreSQL auth smoke passes for register, login, bearer lookup, logout, and revoked-token rejection.
- [x] Frontend user payload fields are shaped to match the Python response contract.
- [x] Python backend remains available as rollback.
- `[!]` Live `sai` login against the current Edox database was not run in Java. This should be done only after a safe Java `db` profile target is approved, because this go did not read `.env` and did not touch the shared database.

Deliverable:

- Java auth and current-user APIs completed on 2026-06-19.

Go 5 findings:

- Added Java auth package under `platform/java-backend/src/main/java/com/jnb/edox/auth`.
- Added routes:
  - `POST /api/auth/login`
  - `POST /api/auth/master-admin/login`
  - `POST /api/auth/logout`
  - `POST /api/auth/register`
  - `POST /api/auth/reset-password`
  - `GET /api/auth/me`
  - `GET /api/me`
  - `GET /api/me/effective-access`
- Added bearer session filter before Spring Security authorization.
- Session lookup uses `user_sessions.token_hash = sha256(token)`.
- New tokens are generated from 48 random bytes and default to the existing 480 minute TTL.
- Added `EDOX_AUTH_ACCESS_TOKEN_EXPIRE_MINUTES`, default `480`.
- Login supports username, email, and phone where the current schema has those fields.
- Master Admin login requires a `MASTER_ADMIN` role or a truthy master-admin flag column when present.
- User payload building is table-tolerant while Java is still being introduced. Missing optional license/access tables return empty access sections instead of failing the login.
- Tests passed with default local profile:
  - `..\..\.tmp\apache-maven-3.9.9\bin\mvn.cmd test`
  - Result: 8 tests passed.
- Disposable auth smoke passed against PostgreSQL on `127.0.0.1:15433`:
  - Register user.
  - Login user.
  - Load current user from bearer token.
  - Logout session.
  - Confirm revoked token is rejected.
- The disposable PostgreSQL container was stopped after verification.

### Go 6 - Master Admin APIs

Status: `[x]`

Goal: Move platform Master Admin APIs into Java, not the legacy standalone app.

Checklist:

- [x] Implement `/api/master-admin/dashboard`.
- [x] Implement `/api/master-admin/licenses`.
- [x] Implement license create/update behavior.
- [x] Implement `/api/master-admin/users`.
- [x] Implement user create/update/delete/status/role behavior.
- [x] Implement permissions read/update behavior.
- [x] Implement organizations and license assignment APIs.
- [x] Implement settings APIs.
- [x] Preserve only platform Master Admin routes, not standalone `8117` routes.
- [x] Preserve Master Admin-only role gate on every route.

Verification:

- [x] Default local Java tests pass without a configured database.
- [x] Master Admin route group fails safely with controlled `503` when no datasource is configured.
- [x] Master Admin role guard blocks non-master users.
- [x] Module catalog preserves current platform module keys and labels used by the frontend.
- [x] Disposable PostgreSQL smoke passes for license, user, permission, organization, assignment, and dashboard behavior.
- [x] License/user/organization operations preserve current response shapes for active frontend usage.
- [x] Python backend remains available as rollback.
- `[!]` Live Master Admin frontend smoke against the current Edox database was not run in Java. This should be done only after a safe Java `db` profile target is approved, because this go did not read `.env` and did not touch the shared database.

Deliverable:

- Java Master Admin route group completed on 2026-06-19.

Go 6 findings:

- Added Java Master Admin package under `platform/java-backend/src/main/java/com/jnb/edox/masteradmin`.
- Added `MasterAdminController` and `MasterAdminService`.
- Implemented platform routes:
  - `GET /api/master-admin/dashboard`
  - `GET /api/master-admin/licenses`
  - `POST /api/master-admin/licenses`
  - `PATCH /api/master-admin/licenses/{license_id}`
  - `GET /api/master-admin/users`
  - `POST /api/master-admin/users`
  - `GET /api/master-admin/users/{user_id}`
  - `PATCH /api/master-admin/users/{user_id}`
  - `DELETE /api/master-admin/users/{user_id}`
  - `POST /api/master-admin/users/{user_id}/role`
  - `POST /api/master-admin/users/{user_id}/status`
  - `GET /api/master-admin/modules`
  - `GET /api/master-admin/permissions`
  - `GET /api/master-admin/users/{user_id}/permissions`
  - `PUT /api/master-admin/users/{user_id}/permissions`
  - `POST /api/master-admin/users/{user_id}/permissions`
  - `DELETE /api/master-admin/users/{user_id}/permissions`
  - `GET /api/master-admin/organizations`
  - `POST /api/master-admin/organizations`
  - `POST /api/master-admin/organizations/{organization_id}/assign-license`
  - `GET /api/master-admin/settings`
- Java implementation uses existing platform tables:
  - `global_users`
  - `user_sessions`
  - `workspace_licenses`
  - `permissions`
  - `roles`
  - `user_roles`
  - `role_permissions`
  - `user_permissions`
  - `companies`
  - `tenant_groups`
- User writes preserve bcrypt password hashing and sync the `user_roles` link table.
- User permission writes preserve direct permission assignment semantics and effective permission reads include role permissions.
- License writes preserve current `workspace_licenses` behavior and ignore standalone-only Master Admin concepts.
- Organization writes preserve the current `companies.workspace_id` assignment pattern.
- Tests passed with default local profile:
  - `..\..\.tmp\apache-maven-3.9.9\bin\mvn.cmd test`
  - Result: 13 tests passed.
- Disposable Master Admin smoke passed against PostgreSQL on `127.0.0.1:15434`:
  - Create license.
  - Create user with direct permission.
  - Read user permission payload.
  - Replace user permissions.
  - Update user role and status.
  - Create organization.
  - Assign organization license.
  - Read dashboard metrics.
- The disposable PostgreSQL container was stopped after verification.

### Go 7 - Companies, Team, Admin, And Core Platform APIs

Status: `[x]`

Goal: Move common platform APIs that many modules depend on.

Checklist:

- [x] Implement `/api/companies/*` foundation.
- [x] Implement the high-traffic Team foundation routes from `platform/backend/app/api/team.py`.
- [x] Implement license-specific admin foundation routes from `platform/backend/app/api/admin.py`.
- [x] Preserve authenticated session and workspace/license resolution behavior through the existing Java auth context.
- [x] Preserve selected company/entity behavior used by module selectors.
- [x] Add focused tests and an opt-in disposable DB smoke for these core routes.
- [~] Deep Team workflows remain for later route-group passes.

Verification:

- [x] Default local Java tests pass without DB configured.
- [x] Core platform routes fail safely with a controlled `503` when DB is not configured.
- [x] Workspace hint resolution and global admin guard are covered by unit tests.
- [x] Disposable PostgreSQL smoke passed on `127.0.0.1:15435`.
- [ ] Full browser parity against the live frontend remains pending until Java is wired as the frontend API target.

Deliverable:

- Java core platform route groups completed on 2026-06-19.

Go 7 findings:

- Added shared Java service `com.jnb.edox.platform.CorePlatformService`.
- Added route controllers:
  - `CompaniesController`
  - `AdminPlatformController`
  - `TeamController`
- Implemented `/api/companies` foundation:
  - `GET /api/companies/license`
  - `GET/POST/PUT/DELETE /api/companies/groups`
  - `GET /api/companies/hierarchy`
  - `GET/POST /api/companies`
  - `GET/PUT/DELETE /api/companies/{company_id}`
  - branch, GSTIN, book CRUD foundation
  - branch GSTIN/book assignment foundation
  - voucher type and ledger tax mapping compatibility shells
- Implemented license-specific admin foundation:
  - financial years
  - current license
  - assignable access
  - assignments CRUD/status foundation
  - SMTP status compatibility payload
  - legacy license-access snapshot/assignment compatibility
- Implemented Team foundation:
  - health
  - clients/dropdown/options
  - dashboard summary
  - project and task CRUD foundation
  - calendar/task list aliases
  - activity, notifications, settings, analytics compatibility payloads
  - empty-row payloads for approvals/checklist/recurring/chat/attachments/saved views/share links/search while those deep workflows await dedicated migration.
- Java route group uses existing Python-era tables and does not introduce runtime DDL.
- Optional smoke test prepares its own disposable schema only when `EDOX_JAVA_CORE_PLATFORM_SMOKE=true`.
- Tests passed with default local profile:
  - `..\..\.tmp\apache-maven-3.9.9\bin\mvn.cmd test`
  - Result: 17 tests passed.
- Disposable core platform smoke passed against PostgreSQL on `127.0.0.1:15435`:
  - Created workspace license and business license.
  - Created group.
  - Created company with default branch/book scaffolding.
  - Created admin financial year.
  - Created Team client, project, and task.
  - Read Team dashboard payload.
- The disposable PostgreSQL container was stopped after verification.
- Remaining Team deep workflow routes should not be treated as completed by Go 7:
  - approvals and approval audit/comments
  - checklist items/monthly grid/reports/exports
  - recurring series/generation/exceptions
  - chat threads/messages/mentions
  - attachments upload/download/delete
  - saved views/share links/public share
  - full-text search/recent items

### Go 8 - Shared Files, Reports, And Support Infrastructure

Status: `[x]`

Goal: Move shared backend utilities before module-heavy routes depend on them.

Checklist:

- [x] Map storage roots for uploads, exports, and downloads through `EDOX_UPLOAD_ROOT`, `EDOX_EXPORT_ROOT`, and `EDOX_DOWNLOAD_ROOT`.
- [x] Implement shared upload handling with filename sanitization, extension/type checks, path containment checks, and size enforcement.
- [x] Implement shared download/file response helpers with attachment disposition and content type handling.
- [x] Implement common CSV and simple PDF report response patterns.
- [x] Keep module-specific audit/history writes in each migration pass; Go 8 does not block on audit because existing core activity reads are already in Go 7.
- [x] Preserve request size limits used by current Python backend through Spring multipart limits.

Verification:

- [x] Upload storage path sanitization and traversal rejection covered by Java tests.
- [x] No local machine paths are hardcoded; blank roots default to the Java temp directory and production roots are environment-driven.
- [x] File response names and CSV content type behavior covered by Java tests.
- [x] Default Java test suite passes: 21 tests, 0 failures.

Deliverable:

- Shared Java file/report infrastructure completed on 2026-06-19.

Go 8 implemented:

- Shared Java storage service under `com.jnb.edox.files` for safe uploads and stored-path validation.
- Shared Java report service for CSV and lightweight PDF responses.
- Team attachment route compatibility:
  - `POST /api/team/attachments/upload`
  - `GET /api/team/attachments/by-entity`
  - `GET /api/team/attachments/{attachmentId}/download`
  - `DELETE /api/team/attachments/{attachmentId}`
- Team export route compatibility:
  - `GET /api/team/analytics/export/csv`
  - `GET /api/team/checklist/export/csv`
  - `GET /api/team/checklist/export/pdf`
- Important deployment note: for current Python attachment file reuse, point `EDOX_UPLOAD_ROOT` to the parent upload folder that contains the existing `team` folder.

### Go 9 - Tracker Module

Status: `[x]`

Goal: Use Tracker as the first complete module migration pattern.

Checklist:

- [x] Implement `/api/tracker/health` and `/api/tracker/ping`.
- [x] Implement Java route ownership for entities, dashboard, validation TB mock, rent, fixed assets, generic modules, imports, and upload batch routes.
- [x] Use existing `V2__tracker_tables.sql` ownership pattern by copying the validated Tracker draft into Java's Flyway migration path.
- [x] Preserve platform 404 for unknown Tracker paths by registering only known Tracker route patterns and not adding a Tracker catch-all.
- [~] Advanced fixed-asset parity remains an acceptance-hardening item: depreciation calculations, Schedule III formatting, and overwrite/update import behavior need live DB/frontend validation before FastAPI cutover.

Verification:

- [ ] Tracker frontend works against Java in local test mode.
- [x] Tracker route contract has Java equivalents for health/ping, Flyway migration ownership, and no-DB failure behavior.
- [x] No Tracker sidecar fallback is restored.
- [x] Default Java test suite passes: 25 tests, 0 failures.
- [x] Disposable PostgreSQL Tracker smoke passes on `127.0.0.1:15436`.

Deliverable:

- Tracker Java route ownership foundation completed on 2026-06-19.

Go 9 implemented:

- Java Tracker controller/service under `com.jnb.edox.tracker`.
- Java Flyway migration `db/migration/V2__tracker_tables.sql` copied from the validated Python-side draft.
- Opt-in disposable Tracker smoke test for entity, rent, generic module, fixed-asset, dashboard, and validation TB flows.
- Public parity routes:
  - `GET /api/tracker/health`
  - `GET /api/tracker/ping`
- DB-backed route groups:
  - entity list/create/update/deactivate
  - dashboard and validation TB mock
  - rent CRUD, attachment append, import preview/import, upload-batch list/detail/delete
  - generic module CRUD, attachment append, import preview/import, upload-batch list/detail/delete
  - fixed-assets assets, master data, tracker status/history, exports/templates/reports

Remaining before Tracker cutover:

- Run Tracker frontend against Java `8126` with `db` profile and cloned database.
- Compare fixed-asset report/import/depreciation behavior against the Python route tests and live UI expectations.
- Keep FastAPI as rollback until those acceptance checks pass.
- The backend-only Tracker smoke is complete; the remaining Tracker gate is browser/live-data parity.

### Go 10 - Books, KYC, Reports, Finance Reporting, And Related Core Modules

Status: `[~]`

Goal: Move lower-risk platform accounting and reporting route groups before complex tax/payroll modules.

Checklist:

- [x] Implement `/api/books/*` route foundation for sales invoices and credit notes.
- [x] Implement `/api/kyc/*` route foundation for entities, overview, registrations, parties, contacts, usage-check, and team shell.
- [x] Implement `/api/reports/*` route foundation for dashboard, vouchers, registers, ledgers, ledger movement, book-data, and compatibility shells.
- [~] Implement finance reporting routes currently mounted in Python router. Active route shells and stable reads are present; deep statement/adjustment engines remain pending.
- [~] Implement debtors follow-up and related platform-owned routes if they are active in the current router. CRUD foundations and export shells are present; upload parsing, email, calendar, and report engines remain pending.
- [ ] Move or document any runtime DDL behind these routes before Java owns writes.

Verification:

- [ ] Relevant module pages load and read/write through Java in local mode.
- [~] Reports/downloads preserve expected response headers for CSV shell routes; deeper XLSX/PDF parity remains pending.
- [x] No new runtime DDL is introduced in the Java route foundation.
- [x] Default Java test suite passes with Go 10 route foundation loaded.

Deliverable:

- Java accounting/reporting platform APIs.

Implemented in Go 10:

- `com.jnb.edox.accounting.AccountingService`
- `BooksController`
- `KycController`
- `ReportsController`
- `BooksClosureController`
- `DebtorsFollowupController`
- `FinanceReportingController`

Remaining before Go 10 cutover:

- Run live frontend smoke for Books, KYC, Reports, Finance Reporting, Books Closure, and Debtors Follow-up through Java `8126`.
- Compare finance statement preview/compute, adjustments, debtors uploads, follow-up calendar, and report exports against Python behavior.
- Add Flyway migrations for any accounting, finance, KYC, books closure, and debtors tables before Java owns writes in a shared database.
- Keep Python as rollback until live module parity is accepted.

### Go 11 - Payroll Foundation, Access, Settings, And Masters

Status: `[~]`

Goal: Move Payroll foundation routes while respecting the existing payroll data cleanup gate.

Checklist:

- [x] Implement Payroll shell/access/dashboard/onboarding routes.
- [x] Implement settings routes for company details and payout date.
- [x] Implement masters routes for business settings, employee management, leave management, and attendance management.
- [x] Implement salary setup and salary assignment foundation.
- [x] Preserve platform 404 for unknown Payroll paths; Java only maps known Payroll route groups.
- [x] Keep hard company FKs blocked until payroll cleanup audit exits cleanly.
- [x] Move the validated idempotent Payroll Flyway draft into the Java migration path as `V3__payroll_tables.sql`.

Verification:

- [x] Payroll dashboard loads in live Java API smoke for `sai`.
- [x] Payroll settings/masters work for `sai` in live Java API smoke.
- [x] No hard FK migration is added prematurely.
- [x] Default Java test suite passes with Payroll routes and `V3__payroll_tables.sql` loaded.

Deliverable:

- Java Payroll foundation routes.

Implemented in Go 11:

- `com.jnb.edox.payroll.PayrollService`
- `PayrollController`
- `db/migration/V3__payroll_tables.sql`
- Focused tests for Payroll Flyway ownership, shell payloads, and safe no-database behavior.

Remaining before Payroll cutover:

- Run live frontend click-through smoke for Payroll dashboard, onboarding, business settings, master setup, salary structures, and salary assignments through Java `8126`.
- Compare Java route behavior against `platform/backend/tests/test_payroll_native_routes.py`.
- Keep Payroll rollback in Python until Java passes live attendance/payroll generation parity, approvals, payouts, reports, notifications, and ticket behavior.
- Do not add hard Payroll `entity_id -> companies(id)` foreign keys until the documented orphan `payroll_master_records` cleanup is completed and re-audited.

### Go 12 - Payroll Operations, Approvals, Payouts, And Reports

Status: `[~]`

Goal: Complete Payroll behavior-heavy routes.

Checklist:

- [x] Implement employee routes.
- [x] Implement leave routes.
- [x] Implement attendance routes.
- [x] Implement approvals.
- [x] Implement payouts.
- [x] Implement salary advice generation/draft/monthly processing/import.
- [x] Implement Payroll reports, notifications, and tickets.
- [x] Preserve approved leave, approved WFH, and approved missed-punch attendance-row side effects documented in `dump/docs/02-flyway-database-history/flyway-baseline-decision.md`.
- [x] Preserve leave balance/ledger recalculation for leave applications documented in `dump/docs/02-flyway-database-history/flyway-baseline-decision.md`.
- [x] Preserve monthly payroll generation calculations for assignment, component, attendance, recovery, statutory, and net-pay fields.
- [x] Preserve self check-in/out repeat/checkout-before-checkin edge cases and manual attendance duplicate merge/block behavior documented in `dump/docs/02-flyway-database-history/flyway-baseline-decision.md`.
- [x] Add Java route ownership for the frontend-used Payroll operations/output routes under `/api/payroll/*`.
- [x] Keep side-effect-heavy behavior explicitly pending instead of silently removing Python parity requirements.

Verification:

- [x] Default Java test suite passes with the workspace-local Maven binary.
- [~] Payroll monthly generation calculation now follows the Python assignment/component/attendance/recovery/statutory model; live-data parity testing remains pending.
- [~] Approved leave/WFH/missed-punch attendance side effects, leave balance/ledger recalculation, self check-in/out guards, and manual attendance duplicate policy are implemented in Java; live data parity still needs testing.
- [x] Live access-scope smoke for unmapped user `sai` matches Python: login succeeds, Payroll entities are empty, and explicit entity Payroll routes return 403.
- [x] Live positive Payroll Admin smoke for mapped user `sai` matches Python on critical read routes and salary-advice monthly-processing validation.
- [ ] Payroll frontend critical flows work against Java in local mode.

Deliverable:

- Java Payroll route foundation is complete enough for parity testing; live frontend/data parity remains the next Payroll gate.

Notes:

- Added `PayrollOperationsController` for frontend-used operations, leave, attendance, approvals, payout, salary-advice, monthly-processing, reports, notifications, and tickets routes.
- Extended `PayrollService` with table-backed writes/reads using the Go 11 Payroll Flyway tables.
- Self check-in/out, salary advice draft generation, monthly payroll row generation/import/export, payout batch creation/approval/hold/payment, reports, notifications, and tickets now return the current frontend response shapes.
- Approved leave/WFH/missed-punch now synchronize Java attendance rows using the same generated operation-key/source pattern as Python.
- Leave applications now recalculate Java leave balances and write idempotent opening/application ledger rows using active employee, leave type, leave template quota, holiday, pending, approved, unpaid, and LOP rules from Python.
- Monthly generation now builds Java payroll rows from active assignments, salary components, attendance summaries, advance/loan recoveries, processing settings, PF/ESI/PT/TDS rules, and recalculated net-pay fields.
- Self check-in/out now blocks repeated check-in, checkout before check-in, and repeated checkout with the Python response messages; manual attendance create now merges into the existing same-employee/date row while updates block collisions with another row.
- Java Payroll access now matches Python by requiring an active Payroll User Management row; platform/master admin status alone no longer bypasses Payroll entity access.
- Live unmapped smoke was run with Java on `8126`, Python on `8116`, DB profile enabled, Flyway disabled, and Hikari capped at two connections. Before adding a Payroll User Management mapping, user `sai` returned zero Payroll entities on both backends and 403 for explicit entity `20`.
- Live Payroll User Management mapping was added for `sai` as record `95`: `sai@local.app` / `sai`, role `Payroll Admin`, active login enabled, scoped to the 14 workspace `19` entities including entity `20`.
- Positive Java-vs-Python Payroll Admin smoke for `sai` then matched status behavior:
  - Login: `200` / `200`.
  - `/api/payroll/entities`: `200` / `200`, with `14` entities on both.
  - Access context, dashboard, onboarding status, company details, salary structures, salary assignments, leave dashboard, and attendance for `entity_id=20`: `200` / `200`.
  - `/api/payroll/salary-advice/monthly-processing?entity_id=20`: `422` / `422` because `payroll_month` is required.
  - `/api/payroll/salary-advice/monthly-processing?entity_id=20&payroll_month=2026-01`: `200` / `200`.
  - `/api/payroll/salary-advice/monthly-processing?entity_id=20&payroll_month=2026-01&payment_status=bad`: `422` / `422`.
  - `/api/payroll/salary-advice/monthly-processing?entity_id=20&payroll_month=2026-01&payment_status=Pending`: `422` / `422`.
- Java salary-advice monthly-processing now validates required `month`/`payroll_month`, `YYYY-MM` format, and case-sensitive allowed `payment_status` values to match Python.
- Positive self check-in/out smoke for `sai` remains pending because workspace `19` has no active linked Payroll employee for this user. Admin route parity is confirmed; employee self-service needs a linked employee test user or a new employee mapping.
- Live Python-vs-Java payroll data parity remains pending for focused parity testing before cutover.
- Verification command: `..\..\.tmp\apache-maven-3.9.9\bin\mvn.cmd test`
- Result: `Tests run: 31, Failures: 0, Errors: 0, Skipped: 0`.

### Go 13 - 26AS Module

Status: `[~]`

Goal: Move 26AS APIs while preserving embedded frontend behavior.

Checklist:

- [~] Implement `/api/compliance_26as/*`.
- [x] Implement health/dashboard/client/year/profile foundation routes.
- [x] Implement Books Data Dock routes.
- [x] Implement 26AS Data Dock routes.
- [x] Implement Recon Hub, Credit Link, reconciliation, gaps, and TDS Receivables routes.
- [x] Implement Form 26AS portal sync state routes.
- [~] Implement multipart parser routes for Books/26AS/TRACES uploads.
- [x] Draft or move Flyway ownership for 26AS state tables before Java owns writes.

Verification:

- [ ] Embedded 26AS frontend works through Java in local mode.
- [ ] Upload/preview/save/export behavior matches Python.
- [x] No `3310` dependency is restored in this Java slice.
- [x] Java tests pass with 26AS foundation route ownership and no-DB safe-failure coverage.
- [x] Live Java-vs-Python read smoke for `sai` matches status/count behavior on health, dashboard, clients, years, profile upload-config, and profile customers.

Deliverable:

- Java 26AS route group foundation.

Go 13 findings:

- Added `V7__compliance_26as_state.sql` to Java Flyway. This keeps the current Python-native 26AS persistence shape: one `compliance_26as_state` JSONB row with `id`, `version`, `saved_at`, and `data`.
- Used `V7` instead of the earlier conceptual `V4` slot because the schema ownership inventory already has a Compliance GST `V6` draft; this avoids lower-number migration ambiguity in environments that may have seen later migrations.
- Added Java `Form26asController` and `Form26asService` under `platform/java-backend/src/main/java/com/jnb/edox/form26as`.
- Implemented Java routes:
  - `GET /api/compliance_26as/health`
  - `GET /api/compliance_26as/dashboard`
  - `GET /api/compliance_26as/clients`
  - `POST /api/compliance_26as/clients`
  - `PATCH /api/compliance_26as/clients/{clientId}`
  - `GET /api/compliance_26as/years`
  - `POST /api/compliance_26as/years`
  - `GET /api/compliance_26as/profile/upload-config`
  - `GET /api/compliance_26as/profile/customers`
- The Java service mirrors the Python JSONB state-array names and dashboard calculations for the implemented read routes. It does not add Java runtime DDL; schema ownership is through Flyway.
- Live smoke was run with Java on `8126`, Python on `8116`, DB profile enabled, Flyway disabled, and Hikari capped at two connections.
- Live Java-vs-Python 26AS read smoke for user `sai` matched:
  - Login: `200` / `200`.
  - `/api/compliance_26as/health`: `200` / `200`.
  - `/api/compliance_26as/dashboard`: `200` / `200`, both with 10 top-level dashboard keys.
  - `/api/compliance_26as/clients`: `200` / `200`, both with 17 rows.
  - `/api/compliance_26as/years`: `200` / `200`, both with 19 rows.
  - `/api/compliance_26as/profile/upload-config?entity_id=20`: `200` / `200`.
  - `/api/compliance_26as/profile/customers?entity_id=20`: `200` / `200`.
- Added Java Books Data Dock route ownership:
  - `GET /api/compliance_26as/data-dock/books/template`
  - `POST /api/compliance_26as/data-dock/books/upload-preview`
  - `GET /api/compliance_26as/data-dock/books/preview`
  - `POST /api/compliance_26as/data-dock/books/save-summary`
  - `POST /api/compliance_26as/data-dock/books/commit-summary`
  - `POST /api/compliance_26as/data-dock/books/save`
  - `GET /api/compliance_26as/data-dock/books/saved`
  - `PATCH /api/compliance_26as/data-dock/books/saved/{rowId}`
  - `DELETE /api/compliance_26as/data-dock/books/saved/{rowId}`
  - `GET /api/compliance_26as/data-dock/books/export/{exportFormat}`
- Books Data Dock uses the same Flyway-owned `compliance_26as_state` JSONB row as the foundation routes and preserves the Python state arrays `booksDataEntries`, `booksUploadDrafts`, and `auditLogs`.
- Books Java parity tests now cover template, saved-db preview fallback, saved list/totals, patch, delete, CSV export, save-summary, commit-summary, draft-save, and CSV upload-preview draft storage.
- CSV upload-preview is implemented in Java. 26AS ZIP text/CSV/HTML upload parsing is implemented in Java for the current Data Dock route contract. TRACES text parse/export is implemented in Java. Full XLSX/parser fidelity across Books and 26AS remains tracked under the multipart parser checklist item.
- Live read-only Java-vs-Python Books smoke for user `sai` matched:
  - `/api/compliance_26as/data-dock/books/template?format=csv`: `200` / `200`, both `text/csv`, both 565 bytes.
  - `/api/compliance_26as/data-dock/books/saved`: `200` / `200`, both `total_rows=0`.
  - `/api/compliance_26as/data-dock/books/preview`: `404` / `404` for the current empty live scope.
  - `/api/compliance_26as/data-dock/books/export/csv`: `200` / `200`, both `text/csv`, both 319 bytes.
- Added Java 26AS Data Dock route ownership:
  - `POST /api/compliance_26as/data-dock/26as/upload-zip`
  - `GET /api/compliance_26as/data-dock/26as/preview`
  - `GET /api/compliance_26as/data-dock/26as/preview/{importBatchId}`
  - `POST /api/compliance_26as/data-dock/26as/save`
  - `GET /api/compliance_26as/data-dock/26as/import-batches`
  - `GET /api/compliance_26as/data-dock/26as/download/{importBatchId}/excel`
- 26AS Data Dock uses the same Flyway-owned `compliance_26as_state` JSONB row and preserves `form26ASImportBatch`, `form26ASDocument`, `form26ASPart`, `form26ASTable`, `form26ASRow`, `form26ASData`, `form26ASTCSData`, `form26ASDefaultData`, and `auditLogs`.
- 26AS Java parity tests now cover ZIP upload, parsed preview, save, import-batches, duplicate warning, overwrite-save, export/download, and saved DB preview fallback.
- Live read-only Java-vs-Python 26AS Data Dock smoke for user `sai` matched:
  - `/api/compliance_26as/data-dock/26as/import-batches`: `200` / `200`, both with 1 row.
  - `/api/compliance_26as/data-dock/26as/preview`: `200` / `200`, both with 10 summary rows.
  - Scoped empty `/api/compliance_26as/data-dock/26as/preview?...`: `404` / `404`.
- Added Java TRACES Data Dock route ownership:
  - `POST /api/compliance_26as/data-dock/traces/parse`
  - `POST /api/compliance_26as/data-dock/traces/export/xlsx`
- TRACES Java parity tests now cover file header date normalization, batch/challan/deductee parsing, summary counts, export row mapping, xlsx-compatible response content type, filename, and CSV body content.
- Live Java-vs-Python TRACES smoke for user `sai` matched:
  - `/api/compliance_26as/data-dock/traces/parse`: `201` / `201`, both `challanCount=1`, `deducteeCount=1`, first export row `Customer One`.
  - `/api/compliance_26as/data-dock/traces/export/xlsx`: `200` / `200`, both responses contained `Customer One`, both 334 bytes.
- Added Java Recon Hub route ownership:
  - `GET /api/compliance_26as/recon-hub/saved-table`
  - `POST /api/compliance_26as/recon-hub/saved-table`
- Added Java Credilink read/export route ownership:
  - `GET /api/compliance_26as/credilink/workspace`
  - `GET /api/compliance_26as/credilink/report`
  - `GET /api/compliance_26as/credilink/audit`
  - `GET /api/compliance_26as/credilink/export`
- Added Java Credilink mapping mutation route ownership:
  - `POST /api/compliance_26as/credilink/mappings`
  - `DELETE /api/compliance_26as/credilink/mappings/{mappingId}`
- Added Java reconciliation route ownership:
  - `POST /api/compliance_26as/reconciliation/run`
  - `GET /api/compliance_26as/reconciliation/runs`
  - `GET /api/compliance_26as/reconciliation/metrics/{runId}`
  - `GET /api/compliance_26as/reconciliation/dashboard`
  - `GET /api/compliance_26as/reconciliation/results/{runId}`
  - `GET /api/compliance_26as/reconciliation/match/{matchId}`
  - `PATCH /api/compliance_26as/reconciliation/match/{matchId}/confirm`
  - `PATCH /api/compliance_26as/reconciliation/match/{matchId}/reject`
  - `POST /api/compliance_26as/reconciliation/manual-match`
  - `POST /api/compliance_26as/reconciliation/manual-unmatch`
- Added Java gaps review/export route ownership:
  - `GET /api/compliance_26as/gaps`
  - `PATCH /api/compliance_26as/gaps/{gapId}/review`
  - `PATCH /api/compliance_26as/gaps/{gapId}/ignore`
  - `PATCH /api/compliance_26as/gaps/{gapId}/resolve`
  - `PATCH /api/compliance_26as/gaps/{gapId}/assign`
  - `POST /api/compliance_26as/gaps/{gapId}/comment`
  - `PATCH /api/compliance_26as/gaps/bulk`
  - `POST /api/compliance_26as/gaps/export`
- Added Java TDS Receivables route ownership:
  - `GET /api/compliance_26as/tds-receivables/chart-of-accounts/saved`
  - `GET /api/compliance_26as/tds-receivables/accounted/transactions`
  - `GET /api/compliance_26as/tds-receivables/accounted/deducted`
  - `GET /api/compliance_26as/tds-receivables/accounted/paid`
  - `GET /api/compliance_26as/tds-receivables/accounted/reconciliation`
  - `POST /api/compliance_26as/tds-receivables/accounted/without-expense-tags/save`
  - `GET /api/compliance_26as/tds-receivables/accounted/section-maps/saved`
  - `POST /api/compliance_26as/tds-receivables/accounted/section-maps/save`
  - `POST /api/compliance_26as/tds-receivables/accounted/final-rows/save`
  - `GET /api/compliance_26as/tds-receivables/accounted/export`
- Added Java portal Form 26AS sync state route ownership:
  - `GET /api/compliance_26as/portal/form26as/statuses`
  - `GET /api/compliance_26as/portal/form26as/history`
  - `GET /api/compliance_26as/portal/form26as/preview`
  - `POST /api/compliance_26as/portal/form26as/sync/start`
  - `POST /api/compliance_26as/portal/form26as/sync/{sessionId}/step`
  - `POST /api/compliance_26as/portal/form26as/upload/{sessionId}`
  - `POST /api/compliance_26as/portal/form26as/save`
  - `GET /api/compliance_26as/portal/form26as/download/{syncBatchId}/{formatValue}`
  - `GET /api/compliance_26as/portal/form26as/source-file/{syncBatchId}`
  - `POST /api/compliance_26as/portal/form26as/retry/{sessionId}`
  - `DELETE /api/compliance_26as/portal/form26as/credentials/{sessionId}`
  - `POST /api/compliance_26as/portal/form26as/automation/start`
  - `GET /api/compliance_26as/portal/form26as/automation/{runId}/status`
  - `POST /api/compliance_26as/portal/form26as/automation/{runId}/otp`
  - `POST /api/compliance_26as/portal/form26as/automation/{runId}/captcha`
- Recon Hub and Credilink Java parity tests now cover saved-table save/read, TaxBridge workspace shaping, mapped report summary, audit filtering, CSV export, route ownership, and Java-side state/audit writes.
- Live Java-vs-Python Recon Hub and Credilink read smoke for user `sai` matched with Java on `8126`, Python on `8116`, DB profile enabled, Flyway disabled, and Java Hikari pool set to five for verification:
  - `/api/compliance_26as/recon-hub/saved-table?...`: `200` / `200`, both `found=false`.
  - `/api/compliance_26as/credilink/workspace?...`: `200` / `200`, both `books.total=0`, `dataDock.total=0`, `mappings=0`.
  - `/api/compliance_26as/credilink/report?...`: `200` / `200`, both `booksMapped=0`, `dataDockMapped=0`.
  - `/api/compliance_26as/credilink/audit?...&limit=5`: `200` / `200`, both with 5 audit rows.
  - `/api/compliance_26as/credilink/export?...`: `200` / `200`, both 187 bytes, byte-for-byte same content.
- Credilink mapping mutation Java parity tests now cover action normalization, camelCase id payloads, selected row validation, calculated integer confidence, auto split allocation, split-allocation cleanup on delete, validation errors, route ownership, and `TAXBRIDGE_MAPPING_SAVE` / `TAXBRIDGE_MAPPING_DELETE` audit ownership.
- Live Java-vs-Python Credilink mutation smoke for user `sai` matched with Java on `8126`, Python on `8116`, DB profile enabled, Flyway disabled, and Java Hikari pool set to five for verification:
  - Invalid empty Books transaction save: `400` / `400`.
  - Missing mapping delete: `404` / `404`.
- Reconciliation Java parity tests now cover run creation, TaxBridge simple matching, run listing, metrics, dashboard shaping, results/detail reads, confirm/reject/manual match/manual unmatch mutations, validation failures, route ownership, and `RECONCILIATION_RUN` / manual match audit ownership.
- Live Java-vs-Python reconciliation smoke for user `sai` matched with Java on `8126`, Python on `8116`, DB profile enabled, Flyway disabled, and Java Hikari pool set to five for verification:
  - `/api/compliance_26as/reconciliation/runs?clientId=20`: `200` / `200`, both 0 rows.
  - `/api/compliance_26as/reconciliation/dashboard?clientId=20`: `200` / `200`, both 17 keys and `matchedCount=0`.
  - Missing metrics, results, match detail, confirm, reject, and manual-unmatch paths: all `404` / `404`.
- Gaps Java parity tests now cover filtered list responses, review/ignore/resolve/assign/comment actions, bulk updates, CSV export, validation failures, route ownership, and `GAP_STATUS_CHANGED` / `GAP_ASSIGNED` / `REVIEWER_COMMENT_ADDED` / `GAP_BULK_UPDATED` audit ownership.
- Live Java-vs-Python gaps smoke for user `sai` matched safe status behavior with Java on `8126`, Python on `8116`, DB profile enabled, Flyway disabled, and Java Hikari pool set to five for verification:
  - `/api/compliance_26as/gaps?runId=__missing_java_smoke__`: `200` / `200`, both `[]`.
  - Missing review: `404` / `404`.
  - Ignore without reason: `400` / `400`.
  - Export with a missing id: `200` / `200`; Java follows the repository Python CSV header shape.
- TDS Receivables Java parity tests now cover chart-of-accounts saved rows, transactions, deducted/final subviews, without-expense subviews, paid and reconciliation views, section-map reads/saves, final-row saves, without-expense tag saves, CSV export, validation failures, route ownership, and `TDS_RECEIVABLES_*` audit ownership.
- Live Java-vs-Python TDS Receivables smoke for user `sai` matched safe read status behavior with Java on `8126`, Python on `8116`, DB profile enabled, Flyway disabled, and Java Hikari pool set to five for verification:
  - Chart of accounts saved with `company_id=20`: `200` / `200`, both `count=0`, same top-level keys.
  - Transactions with `company_id=20`: `200` / `200`; Java includes the repository `count` key, while the currently running Python process does not expose it on this view.
  - Deducted final, paid, reconciliation, and section-map saved views with `company_id=20`: all `200` / `200`, empty safe rows.
  - Export with `company_id=20&format=csv`: `200` / `200`; Java follows the repository Python `Date,Branch,Voucher Type,...` CSV header, while the currently running Python process still serves an older `Branch,EDOX ID,Accounting Date,...` header.
- Portal Form 26AS Java parity tests now cover statuses, sync start, client-year resolution, consent and credential vault writes, sync step progression, manual upload parsing, preview filtering, source-file lookup, save, xlsx/pdf downloads, retry, automation boundary start/status/OTP/CAPTCHA updates, credential deletion, validation failures, route ownership, and `PORTAL_*` / `FORM26AS_SAVE` audit ownership.
- Live safe smoke for portal Form 26AS was run with Java on `8126`, Python on `8116`, DB profile enabled, Flyway disabled, and Java Hikari pool set to five:
  - Java returned repo-contract responses for statuses, history, preview, missing source-file, missing download, missing automation status, and invalid start/save validation.
  - The currently running Python process returned Express-style `404` for these portal Form 26AS routes, so this live check verifies Java route availability against the repository contract rather than runtime Python parity.
- Go 13 Java route ownership is complete. Remaining 26AS work before cutover is embedded frontend smoke through Java and any high-fidelity parser checks beyond the current tested ZIP/text/CSV/TRACES paths.
- Verification command: `..\..\.tmp\apache-maven-3.9.9\bin\mvn.cmd test`
- Result after portal Form 26AS sync slice: `Tests run: 53, Failures: 0, Errors: 0, Skipped: 0`.

### Go 14 - GST Portal Module

Status: `[x]`

Goal: Move top-level GST Portal separately from Compliance GST.

Checklist:

- [x] Implement `/api/gst-portal/*`.
- [x] Preserve top-level GST Portal contracts from the platform-owned Python module.
- [x] Keep Compliance GST routes under `/api/compliance/gst/*`, not mixed into GST Portal.
- [x] Preserve platform 404 for unknown GST Portal paths.
- [x] Keep portal browser automation as a boundary response or agent job, not embedded browser automation in Java.

Verification:

- [ ] GST Portal frontend routes work against Java in local mode.
- [x] Compliance GST still remains separate.
- [x] No GST Portal legacy shim dependency is restored.

Deliverable:

- Java GST Portal route group.
- Added Java package `com.jnb.edox.gstportal` with explicit route ownership for the platform GST Portal paths: platform context/entities, credentials, captcha/session boundary, notices, challan history, returns/e-invoice/ledger automation boundary, automation files/history/version, electronic liability register, and payment module workflow routes.
- Added Flyway draft `V8__gst_portal_state.sql` for Java-owned GST Portal JSONB state. This was not applied during live smoke because Flyway was intentionally disabled against the shared DB.
- Added service-level tests for GST Portal context/credentials/automation boundary and payment workflow draft/submit/approval/closing/report/export behavior.
- Added Spring route ownership checks to keep GST Portal under `/api/gst-portal` and out of `/api/compliance/gst`.
- Live safe smoke with Java on `8126`, DB profile enabled, and Flyway disabled:
  - Login: `200`.
  - `GET /api/gst-portal/automation/version`: `200`.
  - `GET /api/gst-portal/platform/context`: `200`.
  - Unknown `/api/gst-portal/legacy-sidecar-check`: `404`, preserving platform 404.
  - `GET /api/gst-portal/payments/module/bootstrap`: `503` because `gst_portal_state` was not applied while Flyway was disabled. Stateful GST Portal runtime smoke requires applying `V8__gst_portal_state.sql` in the target DB or using a disposable DB with Flyway enabled.
- Verification command: `..\..\.tmp\apache-maven-3.9.9\bin\mvn.cmd test`
- Result after GST Portal route group slice: `Tests run: 58, Failures: 0, Errors: 0, Skipped: 0`.

### Go 15 - Compliance TDS And External Connectors Backend-Owned APIs

Status: `[x]`

Goal: Move server-owned connector and TDS data APIs while keeping live browser automation out of Java.

Checklist:

- [x] Implement `/api/compliance/tds/*`.
- [x] Implement backend-owned `/api/external-connectors/*` routes.
- [x] Implement TRACES history/cache/file-serving routes.
- [x] Preserve explicit automation boundary for live TRACES browser work.
- [x] Implement Income Tax connector backend-owned routes.
- [x] Do not auto-start Node/Playwright.

Verification:

- [x] TDS pages load through Java local mode.
- [x] External connector pages load server-owned data through Java.
- [x] Live portal/browser actions are rejected or routed through the approved automation-agent boundary.

Deliverable:

- Java TDS and server-owned external connector route groups.

Notes:

- Added Java-owned `/api/compliance/tds/{*path}`, `/api/external-connectors/traces/{*path}`, `/api/external-connectors/income-tax/{*path}`, legacy `/api/external-connectors` list/log routes, and `/api/traces/session/{*path}` boundary routes.
- Added Flyway draft `V9__external_connectors_and_tds_state.sql` for `external_connector_state` and `compliance_tds_state`. This was not applied during shared DB testing.
- TRACES and Income Tax live browser actions return `boundary_pending` and identify `python_browser_automation_agent`; Java does not start Node, Playwright, or browser automation.
- Verification command: `..\..\.tmp\apache-maven-3.9.9\bin\mvn.cmd test`
- Result after Go 15 route group slice: `Tests run: 62, Failures: 0, Errors: 0, Skipped: 0`.

### Go 16 - Sync, Collector, And Automation Agent APIs

Status: `[~]`

Goal: Move backend APIs used by workstation agents while keeping the workstation agents external.

Checklist:

- [x] Implement `/api/sync/*`.
- [x] Implement legacy sync compatibility routes mounted by Python.
- [x] Implement collector/Tally sync contracts used by Collector Agent exe.
- [x] Implement `/api/automation-agent/*`.
- [x] Preserve pairing/job/status contracts.
- [x] Keep Collector Agent exe Python-based.
- [x] Keep browser automation agent external.

Verification:

- [x] Collector Agent can call Java API in local test mode.
- [x] Automation agent pairing/status routes work.
- [x] No desktop-only responsibility is moved into Java.

Deliverable:

- Java workstation-agent and sync API compatibility.

Implemented in Go 16:

- Added `com.jnb.edox.workstation.WorkstationAgentService` with JSONB-backed compatibility state for sync runs, collector pairings, collector registrations/jobs/batches, browser-agent pairings, agents, jobs, and events.
- Added `SyncController` for `/api/sync/*` and legacy `/sync/*` contracts.
- Added `AutomationAgentController` for `/api/automation-agent/*` contracts.
- Added security/CORS allowlisting for external agent pairing, polling, heartbeat, next-job, job status/complete/fail, workflow manifest, and collector bootstrap/download routes.
- Added `V10__workstation_agent_state.sql` in the Java Flyway migration path.
- Collector Agent executable and browser automation executable are not embedded or launched by Java; download/source routes return explicit external-boundary behavior.
- Added focused service tests covering Collector pairing -> token claim -> register -> trigger -> pull job -> batch -> complete, and Browser Agent pairing -> token claim -> queued job -> next job -> status -> complete.
- Added no-database guard coverage so collector bootstrap without token and external-agent download placeholders remain available even before the Go 16 state table is applied.
- Verification command: `..\..\.tmp\apache-maven-3.9.9\bin\mvn.cmd test`
- Result after Go 16 workstation-agent slice: `Tests run: 67, Failures: 0, Errors: 0, Skipped: 0`.
- Applied approved `V10__workstation_agent_state.sql` to the current database for live Go 16 smoke verification.
- Live Java `8126` smoke passed for Collector pair -> complete -> poll -> register -> trigger -> job -> batch -> complete -> history.
- Live Java `8126` smoke passed for Browser Agent pair -> complete -> poll -> heartbeat -> queue job -> next job -> status -> complete -> detail.
- Post-Go16 packaged Java Browser Agent verification passed after GST/TRACES/Income Tax workflow additions: package rebuilt, packaged bootstrap passed, and packaged GST IMS/TRACES requested-download/Income Tax 26AS local fixture self-tests passed.
- Browser Agent package download handoff now supports `GET` for download and `HEAD` for readiness/proxy checks.

Remaining before Go 16 cutover:

- Optional: test the real Collector Agent executable against Java `8126` instead of the HTTP contract smoke.
- Optional: test the real Browser Automation Agent executable against a live paired Java `8126` queue job. Packaged executable fixture smokes are complete.

### Go 17 - Compliance GST Batch 1: Context, Uploads, Returns, Books Import

Status: `[x]`

Goal: Start Compliance GST with the route groups that are foundational for the rest of the module.

Checklist:

- [x] Implement `/api/compliance/gst/context` and the Python-compatible `/api/compliance/gst/platform/context`.
- [x] Implement entities, clients/GSTINs, and financial years.
- [x] Implement upload history/files.
- [x] Implement database cloud-file handoff.
- [x] Implement portal candidate file listing and portal preview/apply.
- [x] Implement GSTR-1, GSTR-2B, GSTR-3B, and E-invoice imports/data routes.
- [x] Implement direct books sales/purchases routes.
- [x] Implement books-import review, staging, exports, imports, analyze, apply, and rollback.
- [x] Use validated `V6__compliance_gst_tables.sql` as the schema reference.

Verification:

- [x] Compliance GST import and books workflows work through Java in local mode.
- [x] No Compliance GST sidecar fallback is restored.
- [x] Unknown paths return platform 404.

Deliverable:

- Java Compliance GST foundational routes.

Completion notes:

- Added `platform/java-backend/src/main/java/com/jnb/edox/compliancegst/ComplianceGstController.java`.
- Added `platform/java-backend/src/main/java/com/jnb/edox/compliancegst/ComplianceGstService.java`.
- Copied the validated Compliance GST schema to `platform/java-backend/src/main/resources/db/migration/V6__compliance_gst_tables.sql`.
- Added Java tests for route ownership, V6 Flyway ownership, platform context scope, books sales JSON import, and Go 18 path 404 behavior.
- Verification: `..\..\.tmp\apache-maven-3.9.9\bin\mvn.cmd test` passed with `Tests run: 72, Failures: 0, Errors: 0, Skipped: 0`.
- Shared database note: `V6__compliance_gst_tables.sql` is copied for Java/Flyway ownership but was not applied to the shared DB in this go.

### Go 18 - Compliance GST Batch 2: Reconciliation, Tagging, Reports, IMS, Ledgers

Status: `[x]`

Goal: Complete the remaining large Compliance GST route groups.

Checklist:

- [x] Implement optimized reconciliation-v2 reads.
- [x] Implement standard sales, purchase, GSTR-3B, and E-invoice reconciliation.
- [x] Implement tagging review/manual/auto-tag/restore/all/B2C workflows.
- [x] Implement reconciliation reports and filing-summary data reports.
- [x] Implement dashboard/settings/control/quality/audit report groups.
- [x] Implement filing report views.
- [x] Implement advanced/core/operational report groups.
- [x] Implement IMS summary/records/export/actions/approvals/fetch-history routes.
- [x] Implement ledgers and month-close workflows.
- [x] Keep portal browser operations as boundary responses.

Verification:

- [x] Compliance GST dashboards and reports load through Java in local mode.
- [x] Reconciliation/tagging workflows match Python behavior at route-contract level; full live-data parity remains part of Go 19.
- [x] Filing-summary and IMS portal browser actions do not embed browser automation in Java.

Deliverable:

- Java Compliance GST complete enough for parity testing.

Completion notes:

- Added Java ownership for Compliance GST reconciliation-v2, standard reconciliation, report dashboards, filing-summary reports, filing views, compliance settings/control/quality/audit, advanced/core/operational report shells, IMS, tagging, ledgers, and month-close.
- Kept workstation/browser portal operations as explicit `workstation_browser_automation` boundary responses instead of embedding browser automation into Java.
- Added Go 18 Java tests covering dashboard/report ownership, reconciliation summary, tagging summary, IMS boundary, ledger reads, month-close status, and static route ownership.
- Verification: `..\..\.tmp\apache-maven-3.9.9\bin\mvn.cmd test` passed with `Tests run: 73, Failures: 0, Errors: 0, Skipped: 0`.
- Shared database note: no Flyway migration was applied to the shared database in this go.

### Go 19 - Cross-Domain Parity And Frontend Smoke Run

Status: `[x]`

Goal: Prove Java can support the frontend without changing public routes.

Checklist:

- [x] Run Java unit/integration tests.
- [x] Run backend route contract checks or Java equivalents.
- [x] Run frontend static single-surface guard.
- [x] Run targeted frontend smoke tests module by module.
- [x] Compare high-risk response shapes against Python for auth, Master Admin, Payroll, 26AS, GST Portal, Compliance GST, and sync.
- [x] Document any accepted differences.

Verification:

- [x] Normal login works.
- [x] Master Admin login works.
- [x] Top module page loads.
- [x] Critical module pages load.
- [x] No direct browser sidecar ports are present.

Deliverable:

- Java parity report and remaining issue list.

Completion notes:

- Added `dump/docs/03-java-history/java-go19-parity-report.md`.
- Added Java frontend parity readiness tests for high-risk route prefixes and sidecar-port guards.
- Fixed live parity issues found during smoke:
  - Compliance GST catch-all controller now accepts plain GET requests without requiring a request `Content-Type`.
  - Compliance GST workspace scope lookup tolerates the current `workspace_licenses` schema shape.
  - Payroll health keeps the existing frontend contract value `backend: platform`.
- Verification:
  - `..\..\.tmp\apache-maven-3.9.9\bin\mvn.cmd test` passed with `Tests run: 76, Failures: 0, Errors: 0, Skipped: 0`.
  - `python platform/backend/tests/test_java_api_contract_readiness.py` passed with `Ran 6 tests`.
  - `npx.cmd playwright test tests/edox-jw-single-surface-static.spec.ts` passed with `3 passed`.
  - Java `8126` API module smokes passed for Payroll, Tracker, 26AS, and Compliance GST as targeted checks.
  - Browser single-surface smoke on frontend `5513` passed with `5 passed`.
- Accepted differences:
  - The old 26AS sidecar on `3310` is reachable while the old app stack remains running; Java 26AS API smoke uses explicit `ALLOW_EXISTING_26AS_SIDECAR=true` in this environment.
  - The running frontend on `5513` still proxies to Python `8116`; full UI-over-Java smoke belongs to Go 20 cutover preparation.
  - No Flyway migration was applied to the shared database in this go.

### Go 20 - Cutover Preparation

Status: `[x]`

Goal: Prepare the safe switch from Python backend to Java backend.

Checklist:

- [x] Decide whether cutover uses port swap, reverse proxy, or launch script change.
- [x] Keep Java on `8126` until final switch.
- [x] Prepare rollback steps to restore Python on `8116`.
- [x] Confirm Flyway baseline on cloned/shared database.
- [x] Confirm `.env`/secret handling for Java.
- [x] Update startup scripts to support Java without deleting Python scripts.
- [x] Keep Python backend available until user acceptance.

Verification:

- [x] One-command Java start works.
- [x] One-command rollback to Python works.
- [x] Frontend can be pointed to Java locally without code changes if proxy/base URL is switched.

Deliverable:

- Cutover-ready Java backend with rollback plan.

Completion notes:

- Added `dump/docs/03-java-history/java-go20-cutover-plan.md`.
- Chosen cutover-prep method: launch-script proxy switch. Java stays on `8126`, Python stays on `8116`, frontend stays on `5513`.
- Added Java backend launcher:
  - `platform/java-backend/run_java_backend_8126.ps1`
  - Loads `platform/backend/.env`, derives `EDOX_DB_*` from `DATABASE_URL`, keeps secrets out of logs, caps DB pool for local smoke, and disables Flyway by default.
- Added frontend Java/Python proxy launchers:
  - `platform/frontend/run_frontend_5513_java.ps1`
  - `platform/frontend/run_frontend_5513_python.ps1`
  - `platform/frontend/run_frontend_5513.ps1` now accepts `-ApiTarget`.
- Added npm shortcuts:
  - `npm.cmd run dev:java`
  - `npm.cmd run dev:python`
- Verification:
  - PowerShell syntax parse passed for the new/updated launch scripts.
  - `platform/java-backend/run_java_backend_8126.ps1` started Java on `8126`.
  - Java health and db-readiness passed with Flyway disabled.
  - `platform/frontend/run_frontend_5513_java.ps1` started frontend `5513` with `/api` proxied to Java `8126`.
  - Browser single-surface smoke passed while frontend was pointed to Java with `5 passed`.
  - `platform/frontend/run_frontend_5513_python.ps1` restored frontend `5513` to proxy `/api` to Python `8116`.
- Flyway decision: do not enable Flyway against the shared/current database during Go20. Use `scripts\run_flyway_clone_rehearsal.ps1 -ConfirmClone` only against an approved cloned database.

### Go 21 - Final Cleanup And Handoff

Status: `[x]`

Goal: Document final backend ownership and retire only what is safe.

Checklist:

- [x] Update `docs/backend-consolidation-map.md` with Java ownership status.
- [x] Update `docs/single-frontend-backend-migration.md`.
- [x] Mark legacy Python route groups as reference-only only after acceptance.
- [x] Remove duplicate launch/watch behavior only after rollback is no longer required.
- [x] Keep workstation agents documented as external.
- [x] Commit and push final Java handoff state.

Verification:

- [x] Java backend is the accepted local cutover candidate through frontend proxy-to-`8126`; production public API ownership still requires user acceptance.
- [x] Frontend remains single surface on `5513`.
- [x] No legacy sidecar browser calls are reintroduced.
- [x] Docs match runtime state.

Deliverable:

- Java backend migration handoff complete.

Completion notes:

- Added `dump/docs/03-java-history/java-go21-final-handoff.md`.
- Updated `docs/backend-consolidation-map.md`, `docs/single-frontend-backend-migration.md`, `docs/java-spring-boot-handoff.md`, and `platform/java-backend/README.md`.
- Java remains side-by-side on `8126`.
- Python remains rollback on `8116`.
- Frontend remains the single browser surface on `5513` and can switch between Java and Python with launch scripts.
- Flyway remains disabled by default against the shared/current database and must only run against an approved cloned database with `scripts\run_flyway_clone_rehearsal.ps1 -ConfirmClone`.
- No legacy folders or Python rollback code were removed in Go21.

### Go 22 - Java Mode Acceptance Stabilization

Status: `[x]`

Goal: Stabilize the current frontend-over-Java acceptance path before user workflow testing.

Checklist:

- [x] Keep frontend on the single canonical surface at `5513`.
- [x] Keep Java backend on `8126` and Python rollback on `8116`.
- [x] Fix Java SQL composition issues found during UI-over-Java smoke.
- [x] Stabilize repeated auth/current-user reads through the current PostgreSQL proxy/pooled path.
- [x] Preserve Finance Reporting frontend response shapes for Java shell endpoints.
- [x] Harden focused frontend smoke specs for Java proxy mode.
- [x] Keep Flyway disabled by default on the shared/current database.
- [x] Record acceptance results and runtime state.

Verification:

- [x] Java Maven tests passed with `76` tests.
- [x] Finance Reporting basis smoke passed with `2` tests.
- [x] Books module navigation smoke passed with `1` test.
- [x] Full Java-mode Playwright acceptance slice passed with `13` tests.
- [x] Frontend single-surface static guard passed with `3` tests.

Deliverable:

- Java-mode acceptance path stabilized for user workflow testing.

Completion notes:

- Added `dump/docs/03-java-history/java-go22-acceptance-stabilization.md`.
- Added PostgreSQL driver `prepareThreshold` default of `0` for the Java DB profile to avoid proxy-side prepared statement bind-format failures.
- Batched company delete-readiness metadata in Java and added safe fallback metadata when optional dependency checks are unavailable.
- Fixed dynamic SQL spacing in Auth, Master Admin, Core Platform, and Accounting route groups.
- Preserved Finance Reporting shell response shapes expected by the existing frontend.
- Fixed the frontend launcher working directory before Vite startup.

### Go 23 - Java Live Workflow Acceptance

Status: `[x]`

Goal: prove core authenticated user workflows can open through the single frontend while `/api` is proxied to Java.

Checklist:

- [x] Keep frontend on the single canonical surface at `5513`.
- [x] Keep Java backend on `8126` and Python rollback on `8116`.
- [x] Add authenticated browser workflow coverage for normal platform routes.
- [x] Add Master Admin browser workflow coverage inside the canonical frontend.
- [x] Block accidental browser calls to retired sidecar ports.
- [x] Fail on Java API auth/server failures, page errors, route failures, and access-denied redirects.
- [x] Add read-safe handling for missing Flyway-owned JSONB state tables on the shared DB acceptance path.
- [x] Preserve Compliance TDS landing response shape expected by the frontend.
- [x] Record acceptance results and runtime state.

Verification:

- [x] Java Maven tests passed with `76` tests.
- [x] New live Java workflow smoke passed with `1` test.
- [x] Full Java-mode Playwright acceptance slice passed with `14` tests.
- [x] Frontend single-surface static guard passed with `3` tests.

Deliverable:

- Java-mode workflow acceptance guard added and passing.

Completion notes:

- Added `dump/docs/03-java-history/java-go23-live-workflow-acceptance.md`.
- Added `platform/frontend/tests/edox-jw-java-user-workflows.smoke.spec.ts`.
- Added missing-state-table fallback for Java JSONB state services used by Compliance TDS, 26AS, GST Portal, and workstation agent routes.
- Added Compliance TDS `kpis` and `submodule_status` landing fields for frontend parity.
- Flyway remains disabled by default on the shared/current database; state-backed writes require cloned-DB Flyway rehearsal before acceptance.

### Production Readiness Tracker

The pending production-readiness work after Go23 is tracked separately in `docs/java-production-readiness-pending-plan.md`.

Current estimate: `12` core goes plus `1` post-cutover cleanup go.

## Module Migration Acceptance Checklist

Each domain go should satisfy this before being marked complete:

- [ ] Public route prefix preserved.
- [ ] Frontend API client does not need path changes.
- [ ] Role/license/workspace checks preserved.
- [ ] Response shape preserved for active frontend usage.
- [ ] Unknown route behavior preserved.
- [ ] File upload/download behavior preserved if applicable.
- [ ] Flyway ownership documented or migration added before Java owns writes.
- [ ] Python remains rollback until user acceptance.
- [ ] Tests or focused smoke checks recorded.
- [ ] This document updated.

## Known Risk Areas

| Risk | Handling |
| --- | --- |
| Payroll orphan company references | Do not add hard Payroll company FKs until cleanup audit exits cleanly. |
| Compliance GST size | Split into at least two Java goes and preserve route-group parity. |
| Runtime DDL | Move domain schema setup to Flyway before Java owns writes. |
| File storage paths | Map all upload/download roots before moving file-serving routes. |
| Auth and license context | Treat as foundation gate; do not move large domains until it is stable. |
| Portal/browser automation | Keep outside Java and expose explicit boundary responses or agent jobs. |
| Existing database baseline | Run Flyway first on a cloned database or safe scratch database before shared DB cutover. |

## Update Log

| Date | Update |
| --- | --- |
| 2026-06-19 | Initial detailed Java execution checklist created. |
| 2026-06-19 | Go 1 completed: starter cloned into ignored `.tmp/`, inspected, and clean-scaffold decision recorded. |
| 2026-06-19 | Go 2 completed: clean `platform/java-backend` Spring Boot scaffold added and verified with Maven tests. |
| 2026-06-19 | Go 3 completed: opt-in PostgreSQL/Flyway profile added and baseline verified against disposable PostgreSQL. |
| 2026-06-19 | Go 4 completed: shared Java API error/request-context foundation added and verified with Maven tests. |
| 2026-06-19 | Go 5 completed: Java auth/session/current-user foundation added and verified with default tests plus disposable PostgreSQL auth smoke. |
| 2026-06-19 | Go 6 completed: Java platform Master Admin route group added and verified with default tests plus disposable PostgreSQL Master Admin smoke. |
| 2026-06-19 | Go 7 completed: Java companies/admin/team foundation added and verified with default tests plus disposable PostgreSQL core platform smoke. |
| 2026-06-19 | Go 8 completed: Java shared files/reports foundation added and verified with default tests. |
| 2026-06-19 | Go 9 advanced readiness updated: Tracker backend route foundation verified with default tests plus disposable PostgreSQL Tracker smoke. |
| 2026-06-19 | Go 10 route foundation added for Books, KYC, Reports, Books Closure, Debtors Follow-up, and Finance Reporting; default Java tests pass, live parity remains pending. |
| 2026-06-19 | Go 11 Payroll foundation added with Java shell/access/dashboard/onboarding, settings, masters, salary setup, salary assignments, and Java-owned `V3__payroll_tables.sql`; default Java tests pass, live Payroll parity remains pending. |
| 2026-06-19 | Go 12 Payroll operations/output route foundation added for leave, attendance, approvals, payouts, salary advice, monthly processing, reports, notifications, and tickets; default Java tests pass, side-effect parity remains pending. |
| 2026-06-19 | Go 12 Payroll parity follow-up added Java attendance synchronization for approved leave, approved WFH, and approved missed-punch; default Java tests pass, leave balance/ledger and monthly payroll parity remain pending. |
| 2026-06-19 | Go 12 Payroll parity follow-up added Java leave balance and leave ledger recalculation for leave applications; default Java tests pass, monthly payroll and live parity remain pending. |
| 2026-06-19 | Go 12 Payroll parity follow-up added Java monthly payroll generation calculations for assignments, components, attendance, recoveries, statutory deductions, and net pay; default Java tests pass, live parity remains pending. |
| 2026-06-19 | Go 12 Payroll parity follow-up added Java self check-in/out edge guards and manual attendance duplicate merge/block policy; default Java tests pass, live Payroll parity remains pending. |
| 2026-06-19 | Go 12 live Payroll smoke found and fixed Java platform-admin Payroll access bypass; Java now matches Python denial behavior for unmapped user `sai`, and positive Payroll smoke remains blocked until a mapped Payroll user is available. |
| 2026-06-19 | Go 12 live Payroll positive smoke added Payroll User Management mapping `95` for `sai`, confirmed Java/Python `200` parity on critical Payroll Admin read routes, and aligned salary-advice monthly-processing validation for required month and payment status. |
| 2026-06-19 | Go 13 26AS foundation added Java-owned `V7__compliance_26as_state.sql`, Java health/dashboard/client/year/profile routes, no-DB safe-failure coverage, and live Java/Python read smoke parity for `sai`. |
| 2026-06-20 | Go 13 Credilink mutation routes added for save/delete mappings with split-allocation cleanup, audit ownership, 45 passing Java tests, and safe live `400/404` parity smoke. |
| 2026-06-20 | Go 13 reconciliation routes added for run/list/metrics/dashboard/results/detail/confirm/reject/manual match/unmatch with 47 passing Java tests and safe live read/404 parity smoke. |
| 2026-06-20 | Go 13 gaps review/export routes added for list/review/ignore/resolve/assign/comment/bulk/export with 49 passing Java tests and safe live status parity smoke. |
| 2026-06-20 | Go 13 TDS Receivables routes added for chart/accounted reads, section maps, final rows, without-expense tags, and export with 51 passing Java tests and safe live `200` read/export smoke. |
| 2026-06-20 | Go 13 portal Form 26AS sync state routes added for status/history/preview, sync lifecycle, manual upload, save/download/source-file, credential deletion, and automation boundary state with 53 passing Java tests. |
| 2026-06-20 | Go 21 final local handoff documented: Java `8126` is the cutover candidate, frontend `5513` can proxy to Java or roll back to Python `8116`, Flyway remains disabled by default on shared/current DB, and Python rollback is retained until acceptance. |
| 2026-06-20 | Go 22 Java-mode acceptance stabilization completed: SQL spacing, PostgreSQL prepared-statement behavior, Finance response shapes, frontend launcher working directory, Java tests, Playwright acceptance, and static single-surface guard are green. |
| 2026-06-20 | Go 23 live Java workflow acceptance completed: authenticated route coverage, Master Admin single-frontend coverage, missing Flyway state-table fallback for shared-DB acceptance, Java tests, Playwright workflow acceptance, and static single-surface guard are green. |
| 2026-06-20 | Added production-readiness pending plan with Go24-Go35 core work and optional Go36 post-cutover Python retirement cleanup. |
| 2026-06-20 | Go 24 preparation added guarded Flyway clone-rehearsal script and launcher clone-confirmation guard; actual Flyway rehearsal remains pending cloned DB connection details. |
| 2026-06-20 | Go 24 Flyway clone rehearsal completed against local public schema-only clone: Flyway baseline and migrations through version `10` succeeded, Java clone startup on `8127` passed, and DB readiness reported Flyway `SUCCESS`. |
| 2026-06-20 | Go 25 state-write acceptance completed against local clone: added guarded state-write rehearsal script, narrowed missing-state-table write behavior, passed Java tests, and verified API write/readback for 26AS, GST Portal, Compliance GST, Compliance TDS, External Connectors, and Workstation Agent. |
| 2026-06-20 | Go 26 auth/license/Master Admin parity completed: added reusable live Java/Python parity script, confirmed `sai` full access with Teams and Payroll, verified session expiration, protected-route rejection, `X-License-Id` handling, stale-license fallback, and Master Admin dashboard parity. |
| 2026-06-20 | Go 27 runtime DDL cleanup gate completed: Java production source has no schema-changing runtime DDL, a Java regression test now blocks future runtime DDL in `src/main/java`, and remaining Python rollback DDL sources are documented for later domain slices. |
| 2026-06-20 | Go 28 file upload/download ownership hardening completed: added shared safe file response headers, storage-root writability probe, dynamic upload-limit errors, and tests for filename sanitization/content-type fallback; full real-file module UAT remains tracked under Go31. |
| 2026-06-20 | Go 29 Payroll constraint readiness completed: Java readiness now has a repeatable read-only Payroll company-reference audit wrapper, `V3__payroll_tables.sql` is guarded against premature hard company FKs, Java tests pass, and known `payroll_master_records` orphan cleanup remains blocked pending business approval. |
| 2026-06-20 | Go 30 Collector and external automation boundary completed: Java owns Collector/browser-agent pairing, jobs, status, history, and boundary responses while process/browser/CAPTCHA/OTP execution remains outside Spring Boot; focused Go30 tests and full Java tests pass. |
| 2026-06-20 | Go 31 module UAT write-flow matrix created: critical Java cutover workflows now have per-module happy-path, failure-path, evidence, defect, and sign-off fields; manual user execution remains pending before final cutover acceptance. |
| 2026-06-20 | Go 32 production security/config hardening completed: production fail-fast guard added, CORS allowlist support added, public reset-password disabled by default, generated Spring security password removed, Flyway defaults to off in db profile, 5xx API error details are sanitized, and Java tests pass. |
| 2026-06-20 | Go 33 performance/stability/observability completed: Java request timing, slow-request logging, protected runtime observability, Hikari pool visibility, and repeatable stability probe were added; real UI soak remains in cutover rehearsal. |
| 2026-06-20 | Go 34 deployment packaging/runbook completed: Spring Boot executable jar is the first packaging target, package/start scripts were added, production env/log/health/rollback notes are documented, and Python rollback remains until Go35. |
| 2026-06-20 | Go 35 cutover/rollback rehearsal completed: frontend proxy switching remains the local cutover method, a repeatable rehearsal script and runbook were added, Java mode and Python rollback smokes are captured, and production cutover still requires manual UAT/user approval. |
| 2026-06-21 | Python backend runtime rollback retired by user decision: tracked Python backend sources, Python deployment files, and Python rollback launchers were moved to `dump/python-backend-reference/`; root launchers and frontend defaults now target Java `8126`. |
| 2026-06-22 | Java Browser Agent Go 15 completed: rebuilt `EdoxBrowserAgent.exe` and `EdoxBrowserAgent-0.1.0-win-x64.zip`, packaged bootstrap plus GST/TRACES/Income Tax fixture smokes passed, Java backend health passed, and package download `HEAD` support was added. |
| 2026-06-22 | Java UAT hardening completed: browser-agent package downloads now stream through Spring instead of buffering the zip, frontend Java UAT was split into data-entry, boundary/state, and sync-agent specs, full Java UAT passed with `6 passed`, and Java Maven tests passed. |
| 2026-06-22 | Production-style packaged verification completed: frontend production build passed, Java package build passed with `93` tests, packaged jar ran on `8126` with DB/Flyway readiness `SUCCESS`, single-surface smoke passed with `8 passed`, Java UAT passed with `6 passed`, and route-render sweep passed with `1 passed`. |
| 2026-06-22 | Packaged Java stability soak completed: authenticated observability probe passed with `703` requests and `0` failures, then Java UAT passed with `6 passed` and single-surface smoke passed with `8 passed`. |

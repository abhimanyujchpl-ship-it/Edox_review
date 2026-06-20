# Edox JNB Java Backend

This is the parallel Java Spring Boot backend for the Edox_JW migration.

Current status:

- Go21 local handoff complete. Java is the local cutover candidate for the consolidated `/api/*` surface.
- Runs separately from the Python backend.
- Default local port: `8126`.
- Current Python backend remains the rollback API on `8116` until explicit acceptance.
- Current frontend remains the single browser app on `5513`.
- Frontend proxy switching is controlled by `platform/frontend/run_frontend_5513_java.ps1` and `platform/frontend/run_frontend_5513_python.ps1`.
- Database and Flyway are opt-in through the `db` profile. The local launcher leaves Flyway disabled unless `-EnableFlyway` is used against an approved cloned database.

## Run

Requires Java 25 and Maven 3.9+.

```powershell
cd platform/java-backend
mvn spring-boot:run
```

Go20 adds a safer cutover-prep launcher that loads `platform/backend/.env`, derives Java DB variables from `DATABASE_URL` when needed, keeps Java on `8126`, and leaves Flyway disabled unless explicitly requested:

```powershell
cd platform/java-backend
.\run_java_backend_8126.ps1
```

Only run Flyway against an approved cloned database. The preferred rehearsal command is:

```powershell
$env:EDOX_FLYWAY_REHEARSAL_DATABASE_URL = "postgresql://USER:PASSWORD@HOST:PORT/edox_clone"
.\scripts\run_flyway_clone_rehearsal.ps1 -ConfirmClone
```

To start Java against the clone after the migration:

```powershell
.\scripts\run_flyway_clone_rehearsal.ps1 -ConfirmClone -StartBackend -Port 8127
```

Direct Flyway startup is guarded and should only be used after the DB is confirmed as a clone:

```powershell
.\run_java_backend_8126.ps1 -EnableFlyway -ConfirmFlywayClone
```

Switch the single frontend to Java:

```powershell
cd ..\frontend
.\run_frontend_5513_java.ps1
```

Rollback the single frontend to Python:

```powershell
cd ..\frontend
.\run_frontend_5513_python.ps1
```

Health checks:

- `http://127.0.0.1:8126/api/health`
- `http://127.0.0.1:8126/api/java-backend/health`
- `http://127.0.0.1:8126/api/java-backend/db-readiness`
- `http://127.0.0.1:8126/api/java-backend/request-context`
- `http://127.0.0.1:8126/actuator/health`

## Auth And Session Foundation

Go 5 adds the first Java implementation of the current FastAPI auth contract:

- `POST /api/auth/login`
- `POST /api/auth/master-admin/login`
- `POST /api/auth/logout`
- `POST /api/auth/register`
- `POST /api/auth/reset-password`
- `GET /api/auth/me`
- `GET /api/me`
- `GET /api/me/effective-access`

The Java implementation preserves the current response style with `access_token`, `token_type`, `expires_at`, and the user access payload. Session tokens are stored as SHA-256 hashes in `user_sessions`, matching the Python backend pattern.

Password verification supports the current bcrypt hashes and the legacy `pbkdf2_sha256$...` format found in older Edox users.

The default `local` profile still has no datasource. Auth routes in that profile return a controlled `503` instead of touching any database. Configure the `db` profile only against a safe database target.

Auth settings:

- `EDOX_AUTH_ACCESS_TOKEN_EXPIRE_MINUTES`, default `480`

## Master Admin Foundation

Go 6 adds the platform Master Admin contract under `/api/master-admin/*`. This is the single-frontend platform contract, not the legacy standalone Master Admin backend.

Implemented routes:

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

These routes require an authenticated `MASTER_ADMIN` bearer session. Non-master users receive the same Master Admin access denial detail used by the Python contract.

## Core Platform Foundation

Go 7 adds the first Java implementation of shared platform APIs used by many frontend modules.

Implemented route groups:

- `/api/companies/*` foundation:
  - license, groups, hierarchy, companies
  - branches, GSTINs, books
  - branch-GSTIN and branch-book mappings
  - voucher-type and ledger-tax mapping shells
- `/api/admin/*` foundation:
  - financial years
  - current license
  - assignable access
  - assignments
  - SMTP status placeholder
  - legacy license-access snapshot/assignment compatibility
- `/api/team/*` foundation:
  - health
  - clients and client dropdown/options
  - dashboard
  - projects and tasks CRUD foundation
  - activity, notifications, settings, analytics shells
  - empty-row compatibility for large Team subsections not yet migrated

Go 8 adds the first Team shared-file/export routes:

- `POST /api/team/attachments/upload`
- `GET /api/team/attachments/by-entity`
- `GET /api/team/attachments/{attachmentId}/download`
- `DELETE /api/team/attachments/{attachmentId}`
- `GET /api/team/analytics/export/csv`
- `GET /api/team/checklist/export/csv`
- `GET /api/team/checklist/export/pdf`

This is still not the full Team workflow migration. Approvals, checklist item/monthly-grid workflows, recurring tasks, chat threads/messages, saved views, share links, public share routes, and full-text search still need dedicated route-group passes.

## Shared API Foundation

Go 4 adds the shared behavior that future migrated route groups should use:

- `X-Request-Id` is accepted from the client or generated server-side.
- The same `X-Request-Id` is returned on the response.
- `X-License-Id`, `X-Workspace-Id`, and `workspace_id` are parsed into a request context.
- Authenticated user fields are populated from bearer sessions when the Java DB profile is active.
- API errors keep FastAPI-compatible `detail` while also carrying status/path/request metadata.
- Unknown `/api/**` paths have a platform 404 fallback instead of any sidecar proxy behavior.

File handling placeholders:

- `EDOX_MAX_FILE_SIZE`, default `50MB`
- `EDOX_MAX_REQUEST_SIZE`, default `60MB`
- `EDOX_UPLOAD_ROOT`
- `EDOX_EXPORT_ROOT`
- `EDOX_DOWNLOAD_ROOT`

## Shared Files And Reports

Go 8 adds reusable Java services for safe file storage and report responses:

- Upload filename sanitization.
- Allowed extension and MIME-prefix checks for Team attachments.
- 10MB Team attachment limit and 5-file upload batch limit.
- Stored-path containment checks before download.
- Attachment `Content-Disposition` filenames for browser downloads.
- CSV and lightweight PDF response helpers.

For side-by-side migration, point `EDOX_UPLOAD_ROOT` to the parent upload folder that contains the existing Python `team` upload directory. With the current Python default, that parent is usually `platform/backend/uploads`; Java will then write Team uploads under its `team` child folder and can read existing Python `platform/backend/uploads/team/...` attachment paths.

## Tracker Foundation

Go 9 adds Java route ownership for `/api/tracker/*`.

Implemented route groups:

- `GET /api/tracker/health`
- `GET /api/tracker/ping`
- entity list/create/update/deactivate
- dashboard and validation TB mock
- rent CRUD, attachment append, import preview/import, upload batches
- generic module CRUD, attachment append, import preview/import, upload batches
- fixed-assets assets, master data, tracker status/history, exports/templates/reports

The validated Tracker migration is now in Java's Flyway path as `db/migration/V2__tracker_tables.sql`.

Tracker cutover is not approved yet. Before pointing the frontend to Java for Tracker permanently, run a cloned DB smoke and compare fixed-asset import/report/depreciation behavior against the current FastAPI routes.

## Accounting, KYC, Reports, And Finance Foundations

Go 10 adds Java route foundations for the next accounting and reporting module group.

Implemented route groups:

- `/api/books/*`
  - sales invoices list/create/update
  - credit notes list/create
- `/api/kyc/*`
  - entities and entity overview
  - registrations, parties, contacts, usage-check, team shell
- `/api/reports/*`
  - dashboard, vouchers, voucher detail
  - registers, ledgers, ledger movement, book-data
  - GST/TDS/stock/raw-XML compatibility shells
- `/api/books-closure/*`
  - summary, periods, report rows
  - masters, ledger options, bank accounts, evidence, adjustment shells
- `/api/debtors-followup/*`
  - dashboard, sales reps, customers, categories, aging buckets, holidays, exclusion rules
  - transactions, queue, followups, reports, settings, CSV export shells
- finance reporting routes under `/api/trial-balance/*`, `/api/financials/*`, `/api/adjustments/*`, `/api/analytics/*`, `/api/books-review/*`, `/api/disclosures/*`, `/api/cost-centres/*`, `/api/search/*`, `/api/schedules/*`, `/api/validation/*`, and `/api/export/*`

This is a route-ownership foundation, not final cutover approval. Before routing these modules permanently to Java, run frontend parity smoke against Java `8126`, compare finance statement/adjustment engines and debtors upload/report behavior against Python, and add Flyway migrations for any tables Java will own.

## Payroll Foundation

Go 11 adds Java route foundations for `/api/payroll/*`.

Implemented route groups:

- shell and navigation:
  - `GET /api/payroll/health`
  - `GET /api/payroll/menu`
  - `GET /api/payroll/overview`
- access and dashboards:
  - `GET /api/payroll/entities`
  - `GET /api/payroll/access-context`
  - `GET /api/payroll/leave-approvers`
  - `GET /api/payroll/dashboard`
  - `GET /api/payroll/onboarding-status`
- business settings:
  - company details
  - payout date
  - compliance details, organization units, users, roles, departments, designations, and function roles
- master setup:
  - employee-management masters
  - leave-management masters
  - attendance-management masters
- salary setup:
  - salary structures, components, statutory rules, preview/import/export/status/default/duplicate shells
  - employee salary assignment options, list/detail/create/update/delete/import/export
  - salary-advice processing settings singleton

The validated Payroll migration is now in Java's Flyway path as `db/migration/V3__payroll_tables.sql`. It intentionally does not add hard `entity_id -> companies(id)` foreign keys; those remain blocked until the documented Payroll orphan cleanup is completed and re-audited.

Payroll cutover is not approved yet. Before pointing the frontend to Java for Payroll permanently, run live smoke against Java `8126` for dashboard, onboarding, settings, masters, salary structures, and salary assignments. Go 12 still owns the behavior-heavy Java migration for leave, attendance, approvals, payouts, payroll generation, reports, notifications, and tickets.

## Database And Flyway

The default `local` profile does not create a datasource and does not touch the Edox database.

Use the `db` profile only when a safe database target is explicitly configured:

```powershell
$env:SPRING_PROFILES_ACTIVE = "db"
$env:EDOX_DB_JDBC_URL = "jdbc:postgresql://127.0.0.1:15432/edox_java_smoke"
$env:EDOX_DB_USERNAME = "postgres"
$env:EDOX_DB_PASSWORD = "edox_test"
mvn test
```

Flyway settings in the `db` profile:

- `spring.flyway.baseline-on-migrate=true`
- `spring.flyway.baseline-version=1`
- `spring.flyway.baseline-description=Existing Edox Python schema`
- `db/migration/V2__tracker_tables.sql` is present for Java-owned Tracker schema migration.
- `db/migration/V3__payroll_tables.sql` is present for Java-owned Payroll schema migration without hard company foreign keys.

Do not point the `db` profile at the shared Edox database until the Java/Flyway baseline is approved for that environment. Use `scripts\run_flyway_clone_rehearsal.ps1` for clone rehearsals so the script can compare the clone target against the current DB identity before Flyway starts.

Optional disposable auth smoke:

```powershell
$env:SPRING_PROFILES_ACTIVE = "db"
$env:EDOX_DB_JDBC_URL = "jdbc:postgresql://127.0.0.1:15433/edox_java_auth_smoke"
$env:EDOX_DB_USERNAME = "postgres"
$env:EDOX_DB_PASSWORD = "edox_test"
$env:EDOX_JAVA_AUTH_SMOKE = "true"
mvn test
```

This smoke is meant for a throwaway PostgreSQL database only. It verifies register, login, bearer lookup, logout, and revoked-token rejection.

Optional disposable Master Admin smoke:

```powershell
$env:SPRING_PROFILES_ACTIVE = "db"
$env:EDOX_DB_JDBC_URL = "jdbc:postgresql://127.0.0.1:15434/edox_java_master_admin_smoke"
$env:EDOX_DB_USERNAME = "postgres"
$env:EDOX_DB_PASSWORD = "edox_test"
$env:EDOX_JAVA_MASTER_ADMIN_SMOKE = "true"
mvn test
```

This smoke is meant for a throwaway PostgreSQL database only. It verifies license create/list, user create/update/status/role/permissions, organization create/license assignment, and dashboard metrics.

Optional disposable core platform smoke:

```powershell
$env:SPRING_PROFILES_ACTIVE = "db"
$env:EDOX_DB_JDBC_URL = "jdbc:postgresql://127.0.0.1:15435/edox_java_core_smoke"
$env:EDOX_DB_USERNAME = "postgres"
$env:EDOX_DB_PASSWORD = "edox_test"
$env:EDOX_JAVA_CORE_PLATFORM_SMOKE = "true"
mvn test
```

This smoke is meant for a throwaway PostgreSQL database only. It verifies companies/groups, admin financial years, Team client/project/task creation, and Team dashboard reads.

Optional disposable Tracker smoke:

```powershell
$env:SPRING_PROFILES_ACTIVE = "db"
$env:EDOX_DB_JDBC_URL = "jdbc:postgresql://127.0.0.1:15436/edox_java_tracker_smoke"
$env:EDOX_DB_USERNAME = "postgres"
$env:EDOX_DB_PASSWORD = "edox_test"
$env:EDOX_JAVA_TRACKER_SMOKE = "true"
mvn test
```

This smoke is meant for a throwaway PostgreSQL database only. It verifies the Tracker Flyway tables and Java service flows for entity, rent, generic module, fixed-asset, dashboard, and validation TB behavior.

## Payroll Route Foundation

The Java backend has a Payroll route foundation for the current frontend contracts:

- Payroll shell/access/dashboard/onboarding, company settings, masters, salary structures, and salary assignments.
- Leave balances, leave ledger, leave dashboard, leave applications, attendance records, bulk attendance imports, self check-in/out, approvals, advances/loans, payout reimbursements, payout batches, salary advice, monthly processing, reports, notifications, and tickets.
- Approved leave, approved WFH, and approved missed-punch now synchronize generated attendance rows from Java.
- Leave applications now recalculate Java leave balances and write opening/application leave ledger rows.
- Monthly payroll generation now calculates assignment, salary component, attendance, recovery, statutory, and net-pay values in Java.
- Java-owned Flyway schema is in `src/main/resources/db/migration/V3__payroll_tables.sql`.

The route foundation is ready for parity testing, but FastAPI remains the source of truth until these behavior checks pass:

- Remaining attendance edge-case parity.
- Live monthly payroll data parity against Python.
- Frontend Payroll critical-flow smoke against Java in local `db` mode.

Latest default verification:

```powershell
cd platform/java-backend
..\..\.tmp\apache-maven-3.9.9\bin\mvn.cmd test
```

Result: `Tests run: 31, Failures: 0, Errors: 0, Skipped: 0`.

## Build

```powershell
cd platform/java-backend
.\scripts\build.ps1
```

Package executable jar:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "platform/java-backend/scripts/package_java_backend.ps1"
```

Run packaged jar locally with Flyway disabled:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "platform/java-backend/scripts/run_packaged_java_backend.ps1" -Port 8126 -StopExisting
```

The production deployment runbook is tracked in `dump/docs/03-java-history/java-go34-deployment-packaging-runbook.md`.

## Migration Rules

- Do not copy the starter `V1__init_schema.sql`.
- Do not create new Edox database objects outside Flyway.
- Preserve the current `/api/*` frontend contracts.
- Keep Master Admin and normal Edox in the same frontend on `5513`.
- Keep Collector Agent exe Python-based; Java will preserve only the backend API contracts.

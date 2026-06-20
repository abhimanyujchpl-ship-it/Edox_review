# Java Go21 Final Handoff

Date: 2026-06-20

Scope: final local handoff for the Java Spring Boot backend after the single frontend/backend consolidation and Java route migration passes.

## Handoff Result

Java is ready as the local cutover candidate for the consolidated Edox API surface.

| Area | Current handoff state |
| --- | --- |
| Frontend | `platform/frontend` remains the only browser surface on `http://127.0.0.1:5513`. |
| Python backend | `platform/backend` remains available on `http://127.0.0.1:8116` as rollback. |
| Java backend | `platform/java-backend` runs on `http://127.0.0.1:8126`. |
| Public API contract | Preserve the same `/api/*` route surface. |
| Flyway | Disabled by default for the shared/current database; enable only for an approved cloned database. |
| Workstation agents | Collector, Tally, browser automation, CAPTCHA, OTP, and portal-visible automation remain outside Spring Boot. |

This is a local handoff, not a forced production retirement of Python. Keep Python available until the longer UI-over-Java workflow pass is accepted.

## Run Commands

Start Java:

```powershell
cd platform/java-backend
.\run_java_backend_8126.ps1
```

Start the single frontend and proxy `/api` to Java:

```powershell
cd platform/frontend
.\run_frontend_5513_java.ps1
```

Rollback the single frontend to Python:

```powershell
cd platform/frontend
.\run_frontend_5513_python.ps1
```

Only run Flyway on an approved cloned database:

```powershell
cd platform/java-backend
.\scripts\run_flyway_clone_rehearsal.ps1 -ConfirmClone
```

## Ownership Summary

Java now has route/controller foundations for:

- Auth, current user, request context, and platform health.
- Master Admin and core platform/admin/company/team foundations.
- Shared file/report handling foundations.
- Tracker.
- Books, KYC, reports, finance reporting, books closure, and debtors follow-up foundations.
- Payroll foundations and behavior-heavy operations.
- 26AS route groups and portal sync state.
- GST Portal.
- External Connectors, Compliance TDS, TRACES session boundary routes, automation agent, and sync/collector API contracts.
- Compliance GST audited route groups.

The frontend API paths should not change during acceptance. The switch is controlled by the frontend proxy target script.

## Flyway State

Java Flyway migrations are under `platform/java-backend/src/main/resources/db/migration`.

Current Java migration ownership includes:

- `V2__tracker_tables.sql`
- `V3__payroll_tables.sql`
- `V6__compliance_gst_tables.sql`
- `V7__compliance_26as_state.sql`
- `V8__gst_portal_state.sql`
- `V9__external_connectors_and_tds_state.sql`
- `V10__workstation_agent_state.sql`

Existing databases use `baselineOnMigrate=true` and baseline version `1`. Do not run Flyway against the shared/current database until a backup or clone has been approved.

## Safe Retirement Decision

Do not delete or retire these yet:

- `platform/backend`, because it is still the rollback API on `8116`.
- Legacy module source folders, because they remain parity/reference sources until user acceptance.
- Workstation agents and collector executables, because they run on the user's machine and are intentionally outside Spring Boot.
- Browser automation or portal visible automation, because CAPTCHA/OTP/download flows must remain outside the server runtime.

Safe cleanup completed:

- No standalone browser entry point is required for Master Admin.
- The platform frontend remains the single browser entry point.
- Launch scripts provide a reversible Java/Python proxy switch.
- Flyway is opt-in and disabled by default for the shared/current database launcher.

## Verification Baseline

Go20 completed the first UI-over-Java smoke:

- Java backend health passed on `8126`.
- Java DB readiness passed with Flyway disabled.
- Frontend `5513` proxied `/api` to Java `8126`.
- Browser single-surface smoke passed while pointed to Java.
- Rollback to Python `8116` was verified through the frontend launcher.

Go21 final verification should keep these checks green:

- Java Maven tests.
- Python handoff/readiness docs tests.
- Frontend single-surface static guard.
- Repository status should only contain expected generated test artifacts.

## Post-Handoff Acceptance Stabilization

Go22 added a Java-mode acceptance stabilization pass after this handoff.

- Details: `dump/docs/03-java-history/java-go22-acceptance-stabilization.md`.
- Java Maven tests passed with `76` tests.
- Full Java-mode frontend acceptance slice passed with `13` Playwright tests.
- Frontend single-surface static guard passed with `3` tests.
- The current Java DB profile defaults PostgreSQL `prepareThreshold` to `0` to avoid prepared-statement bind-format failures through the current proxy/pooled connection path.

## Acceptance Gates Before Final Port Cutover

1. Run real user workflows through `5513` while proxied to Java `8126`.
2. Confirm login, Master Admin, Teams, Payroll, Tracker, GST Portal, Compliance GST, 26AS, TDS, external connectors, sync, and file download/upload paths.
3. Run Flyway against an approved cloned database with `scripts\run_flyway_clone_rehearsal.ps1 -ConfirmClone`.
4. Decide the final switch method: keep proxy script, swap backend ports, or introduce a reverse proxy.
5. Only after acceptance, choose whether Python can be retired or retained as a reference source.

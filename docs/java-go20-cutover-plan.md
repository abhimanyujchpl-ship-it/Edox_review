# Java Go20 Cutover Plan

Date: 2026-06-20

Scope: prepare a reversible local cutover path from Python FastAPI to Java Spring Boot without retiring Python yet.

## Decision

Use a launch-script proxy switch for local cutover preparation.

- Keep Python backend on `http://127.0.0.1:8116`.
- Keep Java backend on `http://127.0.0.1:8126`.
- Keep frontend on `http://127.0.0.1:5513`.
- Switch the frontend `/api` proxy target between Python and Java using scripts.

This avoids a risky port swap before user acceptance. A final port swap or reverse proxy can still be chosen later, but the current safe path is script-controlled and reversible.

## Commands

Start Java backend on `8126`:

```powershell
cd platform/java-backend
.\run_java_backend_8126.ps1
```

Start frontend on `5513` pointing to Java `8126`:

```powershell
cd platform/frontend
.\run_frontend_5513_java.ps1
```

Rollback frontend on `5513` to Python `8116`:

```powershell
cd platform/frontend
.\run_frontend_5513_python.ps1
```

Default frontend behavior remains Python-backed:

```powershell
cd platform/frontend
npm.cmd run dev
```

## NPM Shortcuts

From `platform/frontend`:

- `npm.cmd run dev` starts the frontend with the default Python backend target.
- `npm.cmd run dev:java` starts the frontend with `/api` pointed to Java `8126`.
- `npm.cmd run dev:python` starts the frontend with `/api` pointed back to Python `8116`.

## Flyway Baseline Decision

Do not enable Flyway against the shared/current database during cutover preparation.

- `run_java_backend_8126.ps1` starts Java with Flyway disabled by default.
- Use `.\scripts\run_flyway_clone_rehearsal.ps1 -ConfirmClone` only against a cloned database after explicit approval.
- Java `db-readiness` confirmed database connectivity with Flyway disabled.

## Secret Handling

- The Java launcher loads `platform/backend/.env` into the child process.
- It derives `EDOX_DB_JDBC_URL`, `EDOX_DB_USERNAME`, and `EDOX_DB_PASSWORD` from `DATABASE_URL` when Java-specific variables are absent.
- The script does not print secret values.

## Verification Completed

- Java one-command start worked through `platform/java-backend/run_java_backend_8126.ps1`.
- Java health passed:
  - `GET http://127.0.0.1:8126/api/health`
  - `GET http://127.0.0.1:8126/api/java-backend/db-readiness`
- Frontend Java mode worked through `platform/frontend/run_frontend_5513_java.ps1`.
- Browser single-surface smoke passed through frontend `5513` while `/api` proxied to Java `8126`:
  - GST Portal
  - Tracker
  - Compliance GST
  - Payroll
  - Master Admin
- Frontend rollback worked through `platform/frontend/run_frontend_5513_python.ps1`.
- After rollback, frontend `5513` log confirmed `/api` proxied to Python `8116`.

## Rollback Steps

1. Keep Python backend running on `8116`.
2. Run:

```powershell
cd platform/frontend
.\run_frontend_5513_python.ps1
```

3. Confirm the frontend log says:

```text
Proxying /api to http://127.0.0.1:8116
```

4. If Java should be stopped, stop the process listening on `8126`.

## Remaining Before Final Acceptance

- Run a longer UI-over-Java session with real user workflows, not only smoke pages.
- Decide final production-style switch: keep launch-script proxy, perform backend port swap, or add a reverse proxy.
- Enable Flyway only after cloned-database baseline approval.
- Keep Python backend available until user acceptance is complete.

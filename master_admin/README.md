# Edox Master Admin (Independent)

Master Admin uses the same database as Edox and is intentionally isolated on separate ports.

## Ports
- Edox backend: `8016`
- Master Admin backend: `8017`
- Master Admin frontend: `5014`

## Required env (backend)
From `master_admin/backend/.env`:
- `DATABASE_URL`
- `MASTER_ADMIN_EMAIL` or `MASTER_ADMIN_USERNAME`
- `MASTER_ADMIN_PASSWORD` (or `MASTER_ADMIN_PASSWORD_HASH`)
- `MASTER_ADMIN_BACKEND_PORT` (default `8017`)
- `MASTER_ADMIN_FRONTEND_PORT` (default `5014`)

## Backend start
```powershell
cd master_admin
powershell -ExecutionPolicy Bypass -File .\run_master_admin_backend.ps1
```

`start_backend.ps1` resolves Python in this order:
1. `MASTER_ADMIN_PYTHON_PATH`
2. `.venv\Scripts\python.exe`
3. `venv\Scripts\python.exe`
4. `env\Scripts\python.exe`
5. `py -3`
6. `python`

It also verifies `uvicorn` importability, starts backend with log redirection, and validates `/health`.

## Frontend start (dev)
```powershell
cd master_admin/frontend
npm.cmd install
npm.cmd run dev
```

## Frontend production/static serve (SPA fallback)
```powershell
cd master_admin/frontend
npm.cmd run build
npm.cmd run serve:spa
```

`serve:spa` uses a Node SPA server (`serve_spa_node.cjs`) and permanently handles deep-link fallback to `index.html` for all React Router routes (including `/master-admin/*`).

## Windows reliability note (`spawn EPERM`)
If Vite/esbuild fails in your environment with `spawn EPERM`, use stable mode:
```powershell
cd master_admin
powershell -ExecutionPolicy Bypass -File .\run_master_admin_frontend.ps1
```

For Python-based SPA hosting (optional):
```powershell
cd master_admin/frontend
npm.cmd run serve:spa:python
```

## Combined scripts
```powershell
cd master_admin
npm run master-admin:server
npm run master-admin:client
npm run master-admin:client:stable
npm run master-admin:client:dev
npm run master-admin:client:build
npm run master-admin:client:spa
npm run master-admin:dev
```

## Health checks
- Master Admin backend: `http://127.0.0.1:8017/health`
- Edox backend: `http://127.0.0.1:8016/health`
- Master Admin frontend root: `http://127.0.0.1:5014/`

## Verification checklist
1. Backend up on `8017`, `/health` returns OK.
2. Frontend up on `5014`.
3. Deep links return app shell:
   - `/master-admin/login`
   - `/master-admin/forgot-password`
   - `/master-admin/verify-otp`
   - `/master-admin/reset-password`
   - `/master-admin/dashboard`
   - `/master-admin/users`
   - `/master-admin/licenses`
   - `/master-admin/workspaces`
   - `/master-admin/settings`
4. Master Admin login works.
5. Dashboard loads.
6. Create User works.
7. Create License works.
8. New licensed user can log in to normal Edox.
9. Existing Edox user can still log in.

## Data model notes
- Uses shared `global_users` and `workspace_licenses` from Edox.
- Adds/uses Master Admin tables: `master_admin_sessions`, `master_admin_otps`, `licenses`, `license_activity_logs`, `workspace_user_links`.

# Edox Production Deployment

This is the recommended production deployment path for Render backends, Vercel frontends, and Supabase Postgres.

## Deploy Order

1. Deploy `edox-platform-api` on Render.
2. Deploy `platform/frontend` on Vercel.
3. Verify login, license, companies, sync, finance reports, and Tally Collector download/pairing.
4. Deploy `edox-master-admin-api` and `master_admin/frontend` only if a separate Master Admin app is required.
5. Deploy or migrate optional sidecars one by one.
6. Keep browser automation modules disabled for production until the Browser Automation Agent job flow is wired.

## Render: Platform API

Use the repository root as the service source. The platform backend imports module code from outside `platform/backend`, so do not use `platform/backend` as an isolated root unless those imports are refactored.

Build command:

```bash
pip install -r platform/backend/requirements.txt
```

Start command:

```bash
cd platform/backend && uvicorn app.main:app --host 0.0.0.0 --port $PORT
```

Health check path:

```text
/health
```

Required environment variables:

```text
DATABASE_URL=<supabase-pooler-url>
PYTHON_VERSION=3.11.11
DATABASE_POOL_SIZE=3
DATABASE_MAX_OVERFLOW=2
SECRET_KEY=<strong-secret>
CONNECTOR_SECRET_KEY=<strong-32-byte-secret>
AGENT_SHARED_TOKEN=<strong-agent-token>
ENVIRONMENT=production
RAW_XML_STORAGE=db
ALLOWED_ORIGINS=https://your-platform-frontend.vercel.app
ALLOWED_ORIGIN_REGEX=
COLLECTOR_PUBLIC_API_BASE_URL=https://your-platform-api.onrender.com/api
BROWSER_AGENT_PUBLIC_API_BASE_URL=https://your-platform-api.onrender.com/api
LOG_LEVEL=INFO
```

Use `render.yaml` if you want Render Blueprint setup.

## Vercel: Platform Frontend

Recommended settings:

```text
Root Directory: platform/frontend
Install Command: npm install
Build Command: npm run build
Output Directory: dist
```

Because this frontend imports source files from `modules/` and `module/`, enable Vercel's setting to include source files outside the root directory. If you do not want that setting, use repository root as the Vercel root and set:

```text
Install Command: cd platform/frontend && npm install
Build Command: cd platform/frontend && npm run build
Output Directory: platform/frontend/dist
```

Environment variables:

```text
VITE_EDOX_API_BASE_URL=https://your-platform-api.onrender.com/api
VITE_BROWSER_AUTOMATION_AGENT_DOWNLOAD_URL=https://your-platform-api.onrender.com/api/automation-agent/download
```

SPA rewrites are provided in `vercel.json` and `platform/frontend/vercel.json`.

## Optional: Dedicated Master Admin

Render backend:

```bash
pip install -r master_admin/backend/requirements.txt
cd master_admin/backend && uvicorn app.main:app --host 0.0.0.0 --port $PORT
```

Required backend environment variables:

```text
DATABASE_URL=<same-supabase-url-or-dedicated-admin-db-url>
PYTHON_VERSION=3.11.11
MASTER_ADMIN_JWT_SECRET=<strong-secret>
MASTER_ADMIN_EMAIL=<admin-email>
MASTER_ADMIN_USERNAME=<admin-username>
MASTER_ADMIN_PASSWORD=<temporary-strong-password>
MASTER_ADMIN_FRONTEND_URL=https://your-master-admin-frontend.vercel.app
MASTER_ADMIN_BACKEND_URL=https://your-master-admin-api.onrender.com
MASTER_ADMIN_ALLOWED_ORIGINS=https://your-master-admin-frontend.vercel.app
MASTER_ADMIN_ALLOWED_ORIGIN_REGEX=
EDOX_FRONTEND_URL=https://your-platform-frontend.vercel.app
EDOX_BACKEND_URL=https://your-platform-api.onrender.com
```

Vercel frontend:

```text
Root Directory: master_admin/frontend
Install Command: npm install
Build Command: npm run build
Output Directory: dist
VITE_MASTER_ADMIN_API_URL=https://your-master-admin-api.onrender.com
```

## Production Blockers To Resolve Before Full Go-Live

- Browser automation currently has backend Playwright and local Node process dependencies. Move TRACES, Income Tax, and GST portal actions to the Browser Automation Agent job model before enabling those modules in production.
- Tally Collector and Browser Agent EXE artifacts should be stored in durable artifact storage, such as Supabase Storage or S3. Render's filesystem is ephemeral.
- Tracker backend needs its own Render Node service or platform proxy routing.
- Builder-to-Portal backend needs its own Render Node service and production routing for `/api/builder`.
- 26AS sidecar needs its own Render Node service and platform proxy inclusion before the 26AS UI is enabled.
- GST compliance sidecar needs its own Render Node service if those legacy GST compliance routes remain enabled.

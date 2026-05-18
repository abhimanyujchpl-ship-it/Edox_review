# Builder to Portal Module

This module contains a standalone enterprise-grade `Builder to Portal` implementation for EDOX 2.0.

## Paths

- Frontend module: `platform/frontend/src/modules/builder-to-portal`
- Backend service: `modules/builder-to-portal/backend`

## Frontend Route

- `/module/builder-to-portal`

## Backend API Base

- `/api/builder`
- Dev backend host default: `http://127.0.0.1:5201`

## Run Backend

```powershell
cd modules/builder-to-portal/backend
copy .env.example .env
npm install
npm run build
npm run dev
```

## Database

Schema migration file:

- `modules/builder-to-portal/backend/sql/001_builder_to_portal.sql`

The backend auto-applies this migration on startup.


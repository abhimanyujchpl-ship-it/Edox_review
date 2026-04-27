# Edox 2.0 Structure

## Canonical Locations
- Global platform frontend: `platform/frontend`
- Global platform backend: `platform/backend`
- Module-specific connector assets: `modules/connectors`

## Frontend
- Global auth/module launcher remains in `platform/frontend/src`.
- Connectors screens are grouped in:
  - `platform/frontend/src/modules/connectors/layout`
  - `platform/frontend/src/modules/connectors/pages`

## Backend
- Platform API package: `platform/backend/app`
- Connectors API/services are grouped in:
  - `platform/backend/app/modules/connectors/api`
  - `platform/backend/app/modules/connectors/services`
- Compatibility wrappers remain in:
  - `platform/backend/app/api/reports.py`
  - `platform/backend/app/api/sync_api.py`
  - `platform/backend/app/services/*`

## Collector
- Preferred module location:
  - `modules/connectors/collector_agent`
  - `modules/connectors/collector_dist`

## Run
- Frontend: `cd platform/frontend && npm run dev`
- Backend: `cd platform/backend && python -m uvicorn app.main:app --host 127.0.0.1 --port 8014 --reload`
- Docker: from repo root use `docker compose up -d`


# Edox_JW Single Frontend and Backend Migration

## Current Baseline

- Canonical frontend: `platform/frontend` on `http://127.0.0.1:5513`.
- Canonical backend surface today: `platform/backend` on `http://127.0.0.1:8116`.
- Internal module services still running during migration:
  - GST Finance backend: `5102`
  - Payroll backend: `5106`
  - Tracker backend: `5201`
  - 26AS backend: `3310`
- Local env files remain ignored and must not be committed.

## Frontend Consolidation Status

| Area | Current state | Target |
| --- | --- | --- |
| Platform app | Main React shell | Keep as only browser entry point |
| Master Admin | Already available at `/master-admin/*` in platform frontend; standalone frontend remains legacy | Canonical URL is `5513/master-admin/login` |
| Tracker | UI source is re-exported through `platform/frontend/src/modules/tracker/*` | Keep inside platform frontend |
| GST Portal | UI source is re-exported through `platform/frontend/src/modules/gst-portal/*` | Keep inside platform frontend |
| 26AS | UI source is bridged through `TaxLens26ASBridgePage` | Keep inside platform frontend |
| Payroll | UI source is mounted under `platform/frontend/src/modules/PayRoll/*` | Keep inside platform frontend |
| GST Finance Tool client | Separate legacy Vite app under `modules/compliance_gst/Finance Tool/client` | Migrate screens or retire after parity check |

## Backend Consolidation Status

| Area | Current state | Target before Java rewrite |
| --- | --- | --- |
| Platform backend | Main API and auth on `8116` | Keep as single public API entry point |
| GST backend | Node service on `5102`, called through platform backend gateway | Keep internal, then migrate into platform backend or Java |
| Payroll backend | Node service on `5106`, called through platform backend gateway | Keep internal, then migrate into platform backend or Java |
| Tracker backend | Node service on `5201`, frontend uses platform backend `/api/tracker/*` proxy | Keep internal, then migrate into platform backend or Java |
| 26AS backend | Node service on `3310`, platform backend proxies `/api/compliance_26as/*` | Keep internal, then migrate |
| Master Admin backend | Legacy standalone backend exists | Prefer platform backend Master Admin routes |

## Next Slices

1. Make Master Admin platform route the canonical URL everywhere.
2. Remove direct frontend dependency on standalone module API ports where possible.
3. Create Spring Boot/Flyway foundation only after the single public frontend/backend surface is stable.

## Completed Slices

- Master Admin canonical URL moved to the platform frontend route `5513/master-admin/login`.
- Tracker frontend defaults now call platform backend `/api/tracker/*`; Vite no longer proxies `/tracker-api` directly to `5201`.
- Embedded 26AS frontend defaults now stay on platform backend `/api/compliance_26as`; direct browser fallback to `3310` was removed.
- Legacy GST Finance Tool client now falls back to `/api/compliance/gst` when embedded under the platform module routes.
- Added a Playwright single-surface smoke test to catch direct browser calls to sidecar ports.
- Platform Master Admin API helper now normalizes local standalone `8117` configuration back to the platform backend `/api`.
- Added a static Playwright guard for canonical frontend source trees to prevent hardcoded sidecar ports and legacy `/tracker-api` usage from coming back.
- Tracker sidecar now requires the platform gateway token for all non-health API routes.
- 26AS sidecar now requires the platform gateway token for all non-health API routes.
- Compliance GST has separate platform-surface smoke coverage from top-level GST Portal.
- Payroll `5106` is included in static and browser single-surface guards; the platform boundary smoke accepts either an authorized proxy success or the expected platform permission denial.

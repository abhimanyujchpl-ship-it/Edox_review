# Payroll Backend (Node.js)

This module runs as a Node.js sidecar backend for Payroll.

## Stack
- Node.js + Express
- PostgreSQL via `pg`

## Run
```bash
npm install
npm run start
```

Default port: `5106`

## Required env
- `DATABASE_URL`
- `PAYROLL_GATEWAY_TOKEN` (must match platform backend)
- Optional: `PAYROLL_PORT`, `PAYROLL_HOST`

## Routes
- `GET /api/health`
- `GET /api/payroll/health`
- `GET /api/payroll/menu`
- `GET /api/payroll/overview`
- `GET/POST/PUT /api/payroll/business-settings/company-details`
- `GET/POST/PUT /api/payroll/business-settings/payout-date`
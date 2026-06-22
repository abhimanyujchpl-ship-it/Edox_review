# Payroll Backend (Node.js)

This folder is retained as a legacy parity reference only.

The canonical Payroll API is now served by `platform/java-backend` under
`/api/payroll/*`. The active backend no longer starts or proxies this Node
service.

## Stack
- Node.js + Express
- PostgreSQL via `pg`

## Legacy Run
```bash
npm install
npm run start
```

Default legacy port: `5106`

## Legacy env
- `DATABASE_URL`
- `PAYROLL_GATEWAY_TOKEN`
- Optional: `PAYROLL_PORT`, `PAYROLL_HOST`

## Routes
- `GET /api/health`
- `GET /api/payroll/health`
- `GET /api/payroll/menu`
- `GET /api/payroll/overview`
- `GET/POST/PUT /api/payroll/business-settings/company-details`
- `GET/POST/PUT /api/payroll/business-settings/payout-date`

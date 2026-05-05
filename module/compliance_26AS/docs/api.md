# API Documentation

Base: `/api/compliance_26as`

## Dashboard
- `GET /dashboard`

## Client Vault
- `GET /clients`
- `POST /clients`
- `PATCH /clients/:id`
- `POST /years`

## Portal Sync
- `POST /portal/consent`
- `POST /portal/connect`
- `POST /portal/sync/:connectionId`
- `GET /portal/history`
- `DELETE /portal/credentials/:connectionId`

## Data Dock
- `POST /data/upload`
- `POST /data/import`
- `GET /data/import-history`
- `GET /data/preview`

## Match Engine and Gap Finder
- `POST /reconciliation/run`
- `GET /reconciliation/results/:runId`
- `POST /reconciliation/manual-match`
- `POST /reconciliation/manual-unmatch`
- `GET /gaps`
- `PATCH /gaps/:id/review`
- `PATCH /gaps/:id/ignore`

## Tax Impact
- `POST /tax-impact`
- `GET /tax-impact`

## Action Desk
- `POST /actions`
- `PATCH /actions/:id`
- `POST /follow-ups`

## Reports
- `POST /reports`
- `GET /reports`

## Review Flow
- `POST /review/submit`
- `POST /review/approve`
- `POST /review/reject`

## Client Room
- `GET /client-room/:clientId`

## Control Panel
- `GET /control-panel/settings`
- `POST /control-panel/settings`
- `GET /control-panel/roles`
- `GET /control-panel/audit`
- `POST /control-panel/bulk`

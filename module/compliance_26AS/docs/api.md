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

## Reconciliation Center
- `POST /reconciliation/run`
- `GET /reconciliation/runs`
- `GET /reconciliation/metrics/:runId`
- `GET /reconciliation/dashboard`
- `GET /reconciliation/results/:runId`
- `POST /reconciliation/manual-match`
- `POST /reconciliation/manual-unmatch`
- `GET /reconciliation/match/:id`
- `PATCH /reconciliation/match/:id/confirm`
- `PATCH /reconciliation/match/:id/reject`
- `GET /gaps`
- `PATCH /gaps/:id/review`
- `PATCH /gaps/:id/resolve`
- `PATCH /gaps/:id/assign`
- `POST /gaps/:id/comment`

## Client Room
- `GET /client-room/:clientId`

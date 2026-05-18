# TaxLens 26AS

TaxLens 26AS is a complete SaaS-ready SIMPLE 26AS reconciliation module.

Scope:
- Form 26AS and books/TDS reconciliation only
- No AIS and no TIS features

## Folder map
- `frontend`: React screens for all required module pages
- `backend`: Express API for all required workflows
- `shared`: entity definitions
- `docs`: requirements, user flow, portal sync flow, API docs
- `sample-data`: sample 26AS and books data
- `tests`: validation and reconciliation tests

## New Data Dock 26AS ZIP flow
- UI: `Data Dock Upload` screen now supports full ZIP upload -> password prompt -> extraction -> parser preview -> save.
- Parser supports `PART-I`, `PART-VI`, `PART-X` from caret-delimited Form 26AS text.
- Save writes to:
  - `Form26ASData` (`db.form26ASData`)
  - `Form26ASTCSData` (`db.form26ASTCSData`)
  - `Form26ASDefaultData` (`db.form26ASDefaultData`)
  - `Form26ASImportBatch` (`db.form26ASImportBatch`)
  - `Form26ASDocument` (`db.form26ASDocument`)
- Detailed parser notes: `docs/parser-26as-zip-flow.md`
- Sample caret file: `sample-data/sample-26as-caret-format.txt`

## Run backend
```bash
cd module/compliance_26AS/backend
npm install
npm run dev
```

### Backend persistence
- 26AS backend now persists data in PostgreSQL/Supabase (table: `compliance_26as_state` by default).
- Configure one of:
  - `COMPLIANCE_26AS_DATABASE_URL`
  - `DATABASE_URL`
- It checks `module/compliance_26AS/backend/.env` first, then falls back to `platform/backend/.env`.
- Local JSON persistence file `backend/storage/db.json` is no longer used.

## Run frontend
```bash
cd module/compliance_26AS/frontend
npm install
npm run dev
```

Backend base URL: `http://localhost:3210/api/compliance_26as`
Frontend URL: `http://localhost:4210`

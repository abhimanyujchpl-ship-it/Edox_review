# TDS Reconciliation (Books vs Form 26AS)

Full-stack web application:

- Backend: Node.js + Express + Prisma
- Frontend: React (Vite) + Material UI dashboard
- Database: PostgreSQL

## Quick start (dev)

1) Start PostgreSQL

Option A (Docker): if Docker Desktop is installed:

```bash
docker compose up -d
```

Option B (Local): install PostgreSQL and create a database `tds_recon` (or update `DATABASE_URL`).

2) Backend:

```bash
cd backend
cp .env.example .env
npm.cmd install --cache ..\\.npm-cache --ignore-scripts
npx.cmd prisma generate --schema prisma/schema.prisma
npx.cmd prisma migrate dev --schema prisma/schema.prisma
npm.cmd run build
node ..\\backend\\dist\\prisma\\seed.js
node ..\\backend\\dist\\src\\server.js
```

3) Frontend:

```bash
cd frontend
cp .env.example .env
npm.cmd install --cache ..\\.npm-cache --ignore-scripts
npm.cmd run dev
```

Default seed credentials:
- Email: `admin@demo.local`
- Password: `Admin@12345`

## Challan Portal Auto Import

The Challan module supports automatic portal download + import through:
- built-in Playwright automation (default)
- optional bridge API mode

1. Configure backend env (in `backend/.env`):
`CHALLAN_PORTAL_AUTOMATION_MODE=playwright`
`CHALLAN_PORTAL_HEADLESS=true`
`CHALLAN_PORTAL_TIMEOUT_MS=120000`
`CHALLAN_PORTAL_LOGIN_URL=https://eportal.incometax.gov.in/iec/foservices/#/login`
2. Install Playwright browser binaries:
`npm -w backend exec playwright install chromium`
3. Optional bridge mode env:
`CHALLAN_PORTAL_AUTOMATION_MODE=bridge`
`CHALLAN_PORTAL_BRIDGE_URL=<your-portal-bridge-endpoint>`
`CHALLAN_PORTAL_BRIDGE_TOKEN=<optional-bearer-token>`
4. Open `Challan` module in UI.
5. Click `Portal Download`.
6. Select financial year, enter portal credentials, and click `Download + Import`.
7. The backend downloads challan and imports it into challan records.

Notes:
- Credentials are used only for the request payload and are not stored by this app.
- If Playwright/portal flow fails, debug screenshots are saved in `uploads/portal-debug`.

## TRACES .tds Converter

The TRACES module now includes a production-ready `.tds` converter for NSDL/TRACES-style text files.

### What is a `.tds` file in this context?

In this utility, a `.tds` file is a plain text return file where:
- rows are separated by new lines
- columns are separated by `^`
- record types include:
  - `FH` file header
  - `BH` batch/deductor header
  - `CD` challan
  - `DD` deductee

### Challan and deductee linking

Each `DD` row is linked to the most recent `CD` row seen while parsing.  
This is implemented in:
- `backend/src/lib/parser/tracesTdsParser.ts`

### Parsing assumptions

- The parser reads UTF-8 text and safely handles blank fields (`^^`).
- Dates in `DDMMYYYY` are normalized to `DD-MM-YYYY`.
- Numeric values are normalized to numbers by removing padding and non-numeric characters.
- Malformed or unknown rows are not fatal; they are collected in warnings with row numbers.
- Field positions can vary by portal variant, so parser uses preferred indexes + pattern fallback.

### Where to adjust field mappings for variant files

If another portal variant changes column positions, update mapping logic in:
- `backend/src/lib/parser/tracesTdsParser.ts`
  - `parseChallan(...)`
  - `parseDeductee(...)`
  - `extractFinancialYear(...)`
  - `extractQuarter(...)`

### API endpoints

- Parse upload: `POST /api/traces-converter/parse`
- Excel export: `POST /api/traces-converter/export/xlsx`
- CSV export: `POST /api/traces-converter/export/csv`

### Sample file

Use:
- `samples/sample-traces.tds`

## Architecture

- Multi-company isolation via `company_memberships` + `x-company-id` header
- JWT auth with role-based access (Admin / Accountant / Viewer)
- Uploads accept CSV/XLSX for Books TDS and Form 26AS
- Reconciliation runs asynchronously via DB-backed worker (`backend/src/worker.ts`)

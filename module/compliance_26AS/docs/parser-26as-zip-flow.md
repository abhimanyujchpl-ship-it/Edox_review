# 26AS ZIP Upload and Parser Flow

## Endpoints
- `POST /api/compliance_26as/data-dock/26as/upload-zip`
- `GET /api/compliance_26as/data-dock/26as/preview/:importBatchId`
- `POST /api/compliance_26as/data-dock/26as/save`
- `GET /api/compliance_26as/data-dock/26as/import-batches`
- `GET /api/compliance_26as/data-dock/26as/download/:importBatchId/excel`

## Upload + Extraction
- Accepts `.zip` only and stores temporary upload under `module/compliance_26AS/storage/temp/<import_batch_id>`.
- Lists ZIP entries and supports `.txt`, `.html`, `.pdf` candidates.
- Prefers `.txt`.
- If multiple candidates exist and no clear winner, API returns `file_selection_required`.

## Password handling
- ZIP encryption bit is detected from local file headers.
- API returns `password_required` when encrypted ZIP is uploaded without password.
- Password is never written to DB/audit/document logs.
- Extraction retry is triggered by re-calling upload endpoint with `password`.

## Parsing rules
- Delimiter auto-detected (`^` preferred, fallback `|`).
- Blank lines removed and broken lines normalized.
- Reads header metadata: PAN, FY, AY, assessee name, creation date.
- Parses:
  - PART-I (TDS)
  - PART-VI (TCS)
  - PART-X (defaults)
- Keeps `raw_row` for every parsed row.
- Supports negative and zero numeric values.

## Duplicate handling
- Key: `pan + financial_year + tan + section_code + transaction_date + amount + tax + booking_date`
- Save options:
  - `skip`
  - `replace`
  - `new_version`

## Audit events
- ZIP uploaded
- Password requested
- File parsed
- Records saved
- Excel downloaded

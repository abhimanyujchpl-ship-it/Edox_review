# Income Tax API Contract

## Base Path

`/api/external-connectors/income-tax`

## Common Rules

- Auth: EDOX authenticated user required on all endpoints except `/health`.
- Company scope: selected EDOX entity/company must be present and validated against user access.
- Request identity: backend derives `user_id` from auth token/session, not from client trust.
- Error shape:

```json
{ "success": false, "error": "Human readable message", "code": "OPTIONAL_MACHINE_CODE" }
```

## Endpoints

### `GET /health`

- Purpose: module/service readiness.
- Query params: none.
- Body: none.
- Response (direct):

```json
{
  "success": true,
  "module": "income-tax",
  "status": "ok"
}
```

- Auth: not required.
- Entity scoping: not required.

---

### `GET /years`

- Purpose: supported assessment years list for ITR and 26AS selectors.
- Query params: `company_id` or `entity_id` required.
- Body: none.
- Response (direct):

```json
{
  "success": true,
  "kind": "itr",
  "years": ["A.Y. 2025-26", "A.Y. 2024-25"]
}
```

- Auth: required.
- Entity scoping: required (validated context for connector usage).

---

### `POST /itr/download`

- Purpose: single-year/single-document ITR download.
- Query params: none.
- Body:

```json
{
  "entity_id": "6",
  "assessmentYear": "A.Y. 2025-26",
  "documentKind": "receipt",
  "portalUserId": "ABCDE1234F",
  "portalPassword": "********"
}
```

- Response (direct binary or JSON metadata):

```json
{
  "success": true,
  "fileId": "uuid",
  "fileName": "ITR-Receipt-2025-26-....pdf",
  "mimeType": "application/pdf"
}
```

- Auth: required.
- Entity scoping: required.
- Response mode: direct download response with metadata fallback.

---

### `POST /itr/bulk-download`

- Purpose: multi-year and/or multi-document batch download.
- Query params: none.
- Body:

```json
{
  "entity_id": "6",
  "assessmentYears": ["A.Y. 2025-26", "A.Y. 2024-25"],
  "documentKinds": ["receipt", "xml"],
  "portalUserId": "ABCDE1234F",
  "portalPassword": "********"
}
```

- Response (async job):

```json
{
  "success": true,
  "jobId": "job_123",
  "status": "queued"
}
```

- Auth: required.
- Entity scoping: required.
- Response mode: async job.

---

### `POST /26as/export-pdf`

- Purpose: submit Form 26AS PDF export.
- Query params: none.
- Body:

```json
{
  "entity_id": "6",
  "assessmentYear": "2025-26",
  "viewType": "HTML",
  "portalUserId": "ABCDE1234F",
  "portalPassword": "********"
}
```

- Response (async job):

```json
{
  "success": true,
  "jobId": "job_26as_123",
  "status": "queued"
}
```

- Auth: required.
- Entity scoping: required.
- Response mode: async job.

---

### `GET /26as/export-status/:jobId`

- Purpose: poll Form 26AS export status.
- Query params: optional `entity_id`.
- Body: none.
- Response (direct):

```json
{
  "success": true,
  "jobId": "job_26as_123",
  "status": "running",
  "step": "waiting_for_pdf",
  "progress": 65,
  "fileId": null
}
```

- Auth: required.
- Entity scoping: required (job owner + entity match).
- Response mode: direct status.

---

### `POST /26as/view`

- Purpose: view/download Form 26AS in selected format.
- Query params: none.
- Body:

```json
{
  "entity_id": "6",
  "assessmentYear": "2025-26",
  "viewType": "HTML",
  "portalUserId": "ABCDE1234F",
  "portalPassword": "********"
}
```

- Response: direct view payload or file stream metadata.
- Auth: required.
- Entity scoping: required.
- Response mode: direct.

---

### `POST /ais/export`

- Purpose: export AIS or TIS for selected FY.
- Query params: none.
- Body:

```json
{
  "entity_id": "6",
  "financialYear": "FY 2024-25",
  "documentType": "AIS",
  "portalUserId": "ABCDE1234F",
  "portalPassword": "********"
}
```

- Response (async job):

```json
{
  "success": true,
  "jobId": "job_ais_123",
  "status": "queued"
}
```

- Auth: required.
- Entity scoping: required.
- Response mode: async job.

---

### `GET /files`

- Purpose: list saved files scoped to user + entity.
- Query params:
  - `company_id` or `entity_id` (required)
  - `source` (`itr` | `form26as` | `ais`) optional
  - `documentKind` / `document_kind` optional
  - `assessmentYear` / `assessment_year` optional
  - `financialYear` / `financial_year` optional
  - `category` optional
- Body: none.
- Response (direct):

```json
{
  "success": true,
  "items": [
    {
      "fileId": "uuid",
      "fileName": "ITR-Receipt-....pdf",
      "category": "itr",
      "createdAt": "2026-05-20T10:00:00Z"
    }
  ],
  "total": 1
}
```

- Auth: required.
- Entity scoping: required.
- Response mode: direct.

---

### `GET /files/:fileId`

- Purpose: stream saved file.
- Query params:
  - `company_id` or `entity_id` (required)
  - `mode` optional: `view` or `download` (default `download`)
- Body: none.
- Response: binary file stream with `Content-Disposition` set to `inline` (`mode=view`) or `attachment` (`mode=download`).
- Auth: required.
- Entity scoping: required.
- Response mode: direct download.

---

### `DELETE /files/:fileId`

- Purpose: delete saved file metadata + file.
- Query params: `entity_id` (required).
- Body: none.
- Response (direct):

```json
{
  "success": true,
  "deleted": true
}
```

- Auth: required.
- Entity scoping: required.
- Response mode: direct.

---

### `GET /jobs/:jobId`

- Purpose: fetch one job status/detail.
- Query params: `entity_id` (required).
- Body: none.
- Response (direct):

```json
{
  "success": true,
  "job": {
    "jobId": "job_123",
    "status": "completed",
    "type": "itr_bulk_download",
    "result": {
      "fileIds": ["uuid1", "uuid2"]
    }
  }
}
```

- Auth: required.
- Entity scoping: required.
- Response mode: direct.

---

### `GET /jobs`

- Purpose: list jobs for current user + entity.
- Query params: `entity_id` (required), optional `status`, optional pagination.
- Body: none.
- Response (direct):

```json
{
  "success": true,
  "items": [
    { "jobId": "job_123", "status": "running", "type": "26as_export_pdf" }
  ],
  "total": 1
}
```

- Auth: required.
- Entity scoping: required.
- Response mode: direct.

---

### `POST /captcha/refresh`

- Purpose: refresh Income Tax portal CAPTCHA image for active request session.
- Query params: none.
- Body:

```json
{
  "entity_id": "6",
  "portalUserId": "ABCDE1234F",
  "portalPassword": "********"
}
```

- Response (direct):

```json
{
  "success": true,
  "captchaImage": "data:image/png;base64,...",
  "capturedAt": "2026-05-20T10:05:00Z"
}
```

- Auth: required.
- Entity scoping: required.
- Response mode: direct.

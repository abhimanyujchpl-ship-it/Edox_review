# Portal Sync Flow

## User Input Flow
1. Select entity (`entity_id`, `entity_name`, `PAN`).
2. Select financial year (`financial_year`) and auto-derive assessment year (`assessment_year`).
3. Select portal:
- `TRACES` (has TRACES login)
- `IT_PORTAL` (income tax portal then redirect to TRACES)

## Login and Sync Steps
1. Start sync with consent:
- `POST /portal/form26as/sync/start`
2. Progress status through steps:
- `POST /portal/form26as/sync/:sessionId/step` with `login`, `otp`, `captcha`, `download`
3. Sync statuses supported:
- `Not Started`
- `Login Required`
- `OTP Required`
- `CAPTCHA Required`
- `Downloading`
- `Parsing`
- `Preview Ready`
- `Saved`
- `Failed`
- `Retry Required`

## Download and Parsing
1. Portal or manual fallback upload:
- `POST /portal/form26as/upload/:sessionId` (multipart file upload)
2. Parser converts file text into structured `Form26ASData` rows.
3. Source tagging:
- `Income Tax Portal`
- `TRACES Portal`
- `Manual Upload`

## Preview and Save
1. Preview/search/filter/sort/paginate:
- `GET /portal/form26as/preview`
2. Save validated sync batch:
- `POST /portal/form26as/save`
3. Download artifacts:
- `GET /portal/form26as/download/:syncBatchId/pdf`
- `GET /portal/form26as/download/:syncBatchId/xlsx`
4. View source file:
- `GET /portal/form26as/source-file/:syncBatchId`

## History, Retry, and Audit
1. Sync history and audit data:
- `GET /portal/form26as/history`
2. Retry failed sync:
- `POST /portal/form26as/retry/:sessionId`
3. Delete stored credentials:
- `DELETE /portal/form26as/credentials/:sessionId`

## Security
- Password is never logged in audit payloads.
- Credentials are only stored when explicit user consent is provided.
- Stored credentials are encrypted (base64 placeholder encryption in this module).
- Credentials can be deleted per sync session.

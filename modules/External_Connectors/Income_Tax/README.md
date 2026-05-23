# Income Tax External Connector (EDOX)

This module integrates legacy Income Tax portal automation into EDOX External Connectors.

## Scope

- Uses existing EDOX auth/session and selected company context.
- No standalone Income Tax HTTP server.
- Backend automation runs through EDOX backend route: `/api/external-connectors/income-tax`.
- Frontend page route: `/module/external-connectors/income-tax`.

## Run

- Start EDOX backend (Income Tax routes are mounted inside it):
  - PowerShell: `cd platform/backend; .\run_backend.ps1`
- Income Tax does not require a separate port.

## Troubleshooting

- `Permission denied`:
  - Confirm current user has access to selected `company_id/entity_id`.
- `CAPTCHA/OTP`:
  - Connector switches to `waiting_for_user`; complete challenge in visible Edge window.
- `Portal layout changed`:
  - Re-check selectors in `backend/src/services/portal/portalSelectors.service.js`.
- `Download not found`:
  - Check diagnostics in `backend/data/diagnostics` and job error details.
- `Edge not installed`:
  - Install Microsoft Edge; Playwright launch uses channel `msedge`.
- `Playwright missing`:
  - Install backend dependencies in `modules/External_Connectors/Income_Tax`.

- Backend API mount: `/api/external-connectors/income-tax`
- Frontend route (existing): `/module/external-connectors/income-tax`
- Entity/company scope source: EDOX selected company context

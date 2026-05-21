# Income Tax Page

Income Tax connector UI for EDOX External Connectors.

## Current scope

- Uses EDOX logged-in context + selected `company_id`
- Uses `Income TAX Session Manager` as the only credential entry point
- Tabs: Downloads, Form 26AS, AIS/TIS, Saved Files, Jobs/Logs
- ITR / 26AS / AIS actions reuse active backend Playwright session (no per-action credential prompt)
- Async job polling and step/status updates
- Scoped file view/download/delete actions
- No legacy standalone auth/UI flows

## Planned Route

`/module/external-connectors/income-tax`

## Planned API Base

`/api/external-connectors/income-tax`

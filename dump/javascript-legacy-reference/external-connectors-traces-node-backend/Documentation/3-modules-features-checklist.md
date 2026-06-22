# Modules / Features Checklist

Date updated: `2026-05-20`

## What The Project Consists Of
- TRACES Session Manager (Deductor + Taxpayer login cards)
- Deductor tabs:
  - Downloads
  - Statements / Payments
  - Compliance (placeholder)
  - Forms (placeholder)
  - Communications (placeholder)
  - Defaults (placeholder)
- Taxpayer tabs:
  - Downloads PAN
  - View/Verify Tax Credit
- Backend orchestration:
  - FastAPI router + service layer
  - Playwright Node automation server
  - DB-backed caches/history + filesystem archive

## Completed Till Date
- [x] Dual session support (`deductor`, `taxpayer`)
- [x] Open login, refresh CAPTCHA, submit login
- [x] Requested downloads fetch with modes (`requestNumber`, `dateRange`, `viewAll`)
- [x] Statement status fetch with filters
- [x] Row select + live download + re-download from archive
- [x] Download history list/download/delete
- [x] Taxpayer Form 26AS request flow (view/download + confirm/cancel)
- [x] Cache fallback when live TRACES session is inactive
- [x] Entity-level storage segregation under Traces backend

## Today Completed (`2026-05-20`) - Based On Current Working Tree
- [x] Improved CAPTCHA refresh error handling with session-specific messages in Node server
- [x] Expanded Playwright CAPTCHA refresh strategy (semantic locators + fallbacks)
- [x] Taxpayer profile verification alert handling improvements in session manager UI
- [x] Router/service wiring expansion for Traces endpoints and history flows
- [x] Additional debug artifacts captured for taxpayer login/captcha scenarios

## Pending
- [ ] Build full Deductor pages for `Compliance`, `Forms`, `Communications`, `Defaults` (currently placeholders)
- [ ] Add automated integration tests for TRACES API and Playwright flows
- [ ] Add deployment runbook for production-like hosting/monitoring
- [ ] Add retry/backoff observability dashboard for long-running portal operations

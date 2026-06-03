# Income Tax Documentation - Additional Changes

Last updated: 28-May-2026

## 4) Additional Changes

### 4.1 Recommended immediate improvements

1. Align module docs with live runtime
- Update `modules/External_Connectors/Income_Tax/API_CONTRACT.md` to include currently active endpoints (session, ePay, filed forms, etc.).

2. Finalize CAPTCHA refresh API
- Wire `/income-tax/captcha/refresh` to live automation flow instead of placeholder response.

3. Clarify 26AS view usage
- Keep `/26as/view` strictly mock-only and document this in frontend tooltips and API contract.

4. Centralize portal selector maintenance
- Keep selector updates in one maintenance checklist so portal UI changes can be handled quickly.

5. Add retention/cleanup policy
- Periodically clean old diagnostics, temp profiles, and stale download caches.

6. Expand automated testing
- Add API integration tests for each major endpoint path.
- Add frontend tab smoke tests for key flows and common failures.

### 4.2 Medium-term improvements

1. Better job observability
- Persist richer per-step timings and structured failure categories.

2. Operational dashboards
- Add simple admin dashboard for session counts, job failures, and portal error trends.

3. Safer retry strategy
- Controlled retry for transient portal/network failures with explicit limits.

4. Performance and UX tuning
- Show estimated completion times for long-running actions.
- Improve background refresh behavior for jobs and file tables.

### 4.3 Compatibility/maintenance notes

1. Keep Edge/Playwright versions validated together during upgrades.
2. Re-test all tab flows after any portal UI redesign.
3. Keep database indexes and schema migration checks in deployment checklist.

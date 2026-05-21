# Testing & Debugging

## Manual Smoke Test Flow
1. Open `TRACES Session Manager`.
2. Select entity.
3. Run Deductor login: open login -> enter TAN/password/captcha -> submit.
4. Run Taxpayer login: open login -> enter PAN/password/captcha -> submit.
5. Test Deductor Downloads:
   - `View All`
   - `Request Number`
   - `Date Range`
6. Test Statements/Payments filters and table output.
7. Test Taxpayer pages:
   - Downloads PAN
   - View/Verify Tax Credit (HTML/PDF/etc + confirm/cancel flow)
8. Validate history actions: download saved file, re-download, delete.

## Where To Check Debug Artifacts
- Node debug captures:
  - `modules/External_Connectors/Traces/backend/downloads/debug`
- Session temp/cache:
  - `modules/External_Connectors/Traces/backend/src/storage/entities/<entity_id>/temp`
- Runtime logs:
  - `.runtime/logs/platform_backend.out.log`
  - `.runtime/logs/platform_backend.err.log`

## Common Failure Patterns
- CAPTCHA refresh fails:
  - Re-open login session and retry.
- Session inactive during fetch/download:
  - Login again, then refetch.
- No rows on live fetch:
  - Check filters and verify TRACES portal has data for selected criteria.
- File not found in archive:
  - Confirm history record exists and archive path is still present.

## Debug Tips For Developers
- Keep browser visible during Playwright runs for quick locator diagnosis.
- Inspect latest files in `downloads/debug` after each failed attempt.
- Use route-level API checks before UI checks when isolating failures.

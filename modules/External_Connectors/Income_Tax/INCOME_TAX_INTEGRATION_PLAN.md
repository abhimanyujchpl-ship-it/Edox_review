# Income Tax Integration Plan

## Project Objective

Integrate the legacy local Income Tax automation capability into EDOX as a clean External Connector module that:

- uses EDOX authentication/session/user/license/company context
- keeps portal automation processes complete and traceable
- stores files and metadata per user and selected company/entity
- follows EDOX UI and API conventions

## Explicit Exclusions from Legacy App

The following legacy parts are excluded and will not be migrated:

- old HTML/CSS/JS UI from `public/`
- old app auth flows (`register`, `login`, `forgot password`, OTP reset/session files)
- demo CAPTCHA checkbox logic
- hardcoded company/PAN defaults from legacy app
- standalone local app server behavior as a product surface

## Included from Legacy App

The following automation/process capabilities are in-scope:

- Playwright-driven portal login flow and guarded navigation
- ITR filed returns navigation, year search, pagination scan
- ITR document download variants: `receipt`, `receipt-form`, `json`, `xml`, `intimation`
- Form 26AS flow including async export job and polling
- AIS/TIS export flow
- saved files list/view/download/delete
- diagnostics screenshot/HTML capture on failures
- popup handling, CAPTCHA/OTP/block detection, download fallback handling
- browser profile lifecycle and cleanup
- secure local path handling

## Phase-wise Implementation Plan

1. Phase 1: Planning, folder structure, API contract, process map, stubs.
2. Phase 2: Backend route/controller scaffolding, storage service foundation, async job store skeleton.
3. Phase 3: Browser/session service + portal login orchestration with diagnostics hooks.
4. Phase 4: ITR filed returns automation and document download flows.
5. Phase 5: Form 26AS async export flow + job polling + metadata persistence.
6. Phase 6: AIS/TIS export flow + metadata persistence.
7. Phase 7: Frontend tabs/panels/forms/tables aligned to EDOX connector style.
8. Phase 8: Routing/menu refinement and module-level UX wiring.
9. Phase 9: Saved files security hardening, safe-path enforcement, cleanup strategy.
10. Phase 10: End-to-end validation, regression checks, and final polish.

## Risks

1. Portal UI drift can break selectors and navigation assumptions.
2. CAPTCHA/OTP/manual intervention can block fully automated completion.
3. Popup/download behavior can vary by browser/webview mode.
4. Long-running exports may require robust polling, retry, and timeout controls.
5. Session lifecycle and anti-bot protections can invalidate persistent context unexpectedly.
6. File-system path traversal and cross-tenant leakage are critical security risks.
7. Debug artifacts can bloat repository if ignore/cleanup rules are weak.
8. Legacy flow had mixed fallback behavior; incorrect mapping can cause silent partial failures.

## Acceptance Criteria

1. Income Tax module scaffolding exists in backend and frontend target locations.
2. No legacy UI/auth code is copied into EDOX.
3. No standalone Income Tax server is introduced as final runtime architecture.
4. API contract defines all planned routes, payloads, errors, and scoping.
5. Playwright process map traces legacy functions to new service boundaries.
6. Storage layout and ignore rules prevent committing artifacts/profiles/download dumps.
7. Stubs compile with current EDOX frontend conventions and do not break build wiring.


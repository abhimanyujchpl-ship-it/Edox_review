# JavaScript To TypeScript Cleanup Plan

Date created: 2026-06-22

Purpose: reduce JavaScript in the active repository after the Java Spring Boot backend and single frontend readiness gates passed. The cleanup should archive retired JavaScript instead of converting obsolete code.

## Current Strategy

- Keep active single frontend code in `platform/frontend`.
- Keep active bridged frontend source that is still imported by `platform/frontend`.
- Archive retired Node backends and standalone legacy apps under `dump/javascript-legacy-reference`.
- Convert only active frontend JavaScript/JSX to TypeScript/TSX after legacy code is out of the active tree.

## Classification

| Area | Status | Action |
| --- | --- | --- |
| `platform/frontend/src` | Active canonical frontend | Keep; already TypeScript-first. |
| `modules/tracker/frontend/src` | Active bridged frontend source | Keep for now; convert JS/JSX to TS/TSX in a later pass. |
| `module/compliance_26AS/frontend/src` | Active bridged frontend source | Keep; already TypeScript-first. |
| `modules/gst portal/frontend/src` | Active bridged frontend source | Keep. |
| `modules/Compliance_TDS/frontend` | Active bridged frontend source | Keep. |
| `modules/compliance_gst/Finance Tool` | Legacy standalone app and Node backend | Archived to `dump/javascript-legacy-reference/compliance-gst-finance-tool`. |
| `modules/PayRoll/backend` | Retired Node backend after Java migration | Archived to `dump/javascript-legacy-reference/payroll-node-backend`. |
| `modules/tracker/backend` | Retired Node backend after Java migration | Archived to `dump/javascript-legacy-reference/tracker-node-backend`. |
| `module/compliance_26AS/backend` and tests | Retired Node backend after Java migration | Archived to `dump/javascript-legacy-reference/compliance-26as-node-backend`. |
| `modules/External_Connectors/Income_Tax` | Retired Node automation/backend reference after Java/browser-agent boundary | Archived to `dump/javascript-legacy-reference/external-connectors-income-tax-node`. |
| `modules/External_Connectors/Traces/backend` and legacy documentation | Retired Node automation/backend reference after Java/browser-agent boundary | Archived to `dump/javascript-legacy-reference/external-connectors-traces-node-backend`. |
| `master_admin` | Retired standalone Master Admin app | Archived to `dump/javascript-legacy-reference/master-admin-standalone`. |

## Cleanup Goes

### Go 1 - Archive Retired JavaScript

Status: `Complete`

Tasks:

- [x] Create `dump/javascript-legacy-reference`.
- [x] Move retired standalone/backends into the dump archive.
- [x] Update static tests to scan only active source roots.
- [x] Run frontend build and route checks.
- [x] Recalculate JavaScript count excluding `dump`.

### Go 2 - Convert Active Tracker Frontend JS/JSX

Status: `Pending`

Tasks:

- [ ] Convert `modules/tracker/frontend/src/submodules/common` JS/JSX to TS/TSX.
- [ ] Convert `modules/tracker/frontend/src/submodules/entities` JS/JSX to TS/TSX.
- [ ] Convert `modules/tracker/frontend/src/submodules/fixed-assets` JS/JSX to TS/TSX.
- [ ] Keep route exports in `platform/frontend/src/modules/tracker` unchanged unless needed.
- [ ] Run frontend build and Tracker route render checks.

### Go 3 - Residual Config/Test Review

Status: `Pending`

Tasks:

- [ ] Review remaining `.js`, `.jsx`, `.mjs`, and `.cjs` outside `dump`.
- [ ] Convert useful configs to TS only when supported by the toolchain.
- [ ] Leave small runtime config files as JS if conversion adds risk without value.
- [ ] Recalculate language percentages.

## Verification Commands

```powershell
rg --files -g "*.js" -g "*.jsx" -g "*.mjs" -g "*.cjs" -g "!dump/**" -g "!**/node_modules/**" -g "!**/dist/**" -g "!**/target/**"
cd platform/frontend
npm.cmd run build
npx.cmd playwright test tests/edox-jw-single-surface-static.spec.ts --workers=1
npx.cmd playwright test tests/edox-jw-route-render-sweep.smoke.spec.ts --workers=1
```

## Update Log

| Date | Update |
| --- | --- |
| 2026-06-22 | Created plan after scanning `338` JavaScript-family files outside `dump`, with most remaining JS belonging to retired backends/standalone apps or active Tracker frontend bridge code. |
| 2026-06-22 | Archived retired JavaScript/Node/standalone sources into `dump/javascript-legacy-reference`; JavaScript-family files outside `dump` dropped to `28`, all in the active Tracker frontend bridge. |
| 2026-06-22 | Go 1 verification passed: `npm.cmd run build`, `edox-jw-single-surface-static.spec.ts`, and `edox-jw-route-render-sweep.smoke.spec.ts`. |

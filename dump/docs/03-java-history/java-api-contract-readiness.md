# Java API Contract Readiness

This document is the API handoff index for the future Java Spring Boot backend. Spring Boot should replace `platform/backend` behind the same public contracts instead of following legacy sidecar URLs or standalone backend prefixes.

## Canonical Surface

| Area | Contract |
| --- | --- |
| Browser entry point | `platform/frontend` on `5513` |
| Public API entry point | `platform/backend` on `8116` |
| Java replacement target | The `platform/backend` `/api/*` surface mounted by `platform/backend/app/api/router.py` |
| Legacy services | Reference-only unless explicitly classified as workstation/local automation agents |

The browser must not call sidecar ports directly. The current blocked sidecar ports are `3310`, `4105`, `5102`, `5106`, `5201`, `5514`, `5574`, and `8117`.

## Route Prefixes To Preserve

| Prefix | Current owner | Java handoff decision |
| --- | --- | --- |
| `/api/auth/*` | Platform auth router | Preserve login, token, and normal user auth behavior. |
| `/api/auth/master-admin/login` | Platform auth router | Preserve as the canonical Master Admin login route. |
| `/api/master-admin/*` | Platform Master Admin router | Preserve the platform contract only; do not port standalone `master_admin/backend` as a separate service. |
| `/api/tracker/*` | Platform Tracker router | Preserve platform-native routes. Unknown Tracker paths must return platform 404, not a sidecar fallback. |
| `/api/payroll/*` | Platform Payroll router | Preserve platform-native routes. Unknown Payroll paths must return platform 404, not a sidecar fallback. |
| `/api/compliance_26as/*` | Platform 26AS router | Preserve native 26AS behavior through the platform backend only. |
| `/api/compliance/gst/*` | Platform Compliance GST router | Preserve Compliance GST as separate from top-level GST Portal. No catch-all sidecar fallback. |
| `/api/gst-portal/*` | Platform GST Portal router | Preserve top-level GST Portal separately from Compliance GST. Unknown GST Portal paths must return platform 404. |
| `/api/external-connectors/*` | Platform external connectors routers | Preserve server-owned DB/cache/history/file contracts. |
| `/api/external-connectors/traces/*` | Platform External Connectors/TRACES routes | Preserve the public API contract, but do not auto-start Node/Playwright from Spring Boot. Live portal work belongs behind a workstation/browser automation boundary. |
| `/api/compliance/tds/*` | Platform TDS bridge | Preserve the platform bridge route shape for filing and Form 3CD contracts. |
| `/api/automation-agent/*` | Platform automation-agent router | Preserve job and pairing APIs used by the workstation browser agent. |
| `/api/sync/*` and legacy sync routes | Platform sync routers | Preserve collector/Tally sync compatibility. |
| `/api/books/*`, `/api/reports/*`, `/api/kyc/*`, finance reporting routes | Platform core/accounting routers | Preserve while the Java foundation is introduced domain by domain. |

## Router Mounts That Define The Current Boundary

`platform/backend/app/api/router.py` is the source of truth for the single backend API boundary. The Java replacement must account for these mounted route groups before the FastAPI router is retired:

- `companies.router`
- `auth.router`
- `master_admin.router`
- `external_connectors.router`
- `external_connectors_module_router`
- `payroll.router`
- `sync_api.router`
- `sync_api.legacy_router`
- `zoho_books_api.router`
- `automation_agent.router`
- `reports.router`
- `kyc.router`
- `books.router`
- finance reporting routers
- `whitebooks_gst_api.router`
- `compliance_gst_proxy.router`
- `form26as_native.router`
- `tds_bridge.router`
- `traces_session_proxy.router`
- `gst_portal_proxy.router`
- `tracker_proxy.router`

## Existing Contract Guards

These tests are the current contract locks Spring Boot must preserve or intentionally replace with equivalent Java-side tests:

| Guard | What it protects |
| --- | --- |
| `platform/backend/tests/test_master_admin_contract.py` | Platform Master Admin route set and standalone Master Admin reference-only boundary. |
| `platform/backend/tests/test_gst_portal_routes.py` | GST Portal native route groups, no Compliance GST catch-all fallback, shim-only legacy backend source. |
| `platform/backend/tests/test_form26as_native_routes.py` | Native 26AS route behavior and response shapes. |
| `platform/backend/tests/test_compliance_gst_contract.py` | Compliance GST native route inventory, no catch-all fallback, sidecar retirement, and first Flyway draft. |
| `platform/backend/tests/test_payroll_native_routes.py` | Native Payroll route behavior and response shapes. |
| `platform/backend/tests/test_tracker_native_routes.py` | Native Tracker route behavior and response shapes. |
| `platform/backend/tests/test_tds_bridge_routes.py` | Platform TDS filing and Form 3CD bridge routes. |
| `platform/backend/tests/test_traces_local_adapter_policy.py` | TRACES local automation policy and no implicit Node/Playwright startup when disabled. |
| `platform/backend/tests/test_flyway_schema_ownership_inventory.py` | Domain schema ownership inventory. |
| `platform/backend/tests/test_runtime_ddl_cleanup_plan.py` | Runtime DDL cleanup sequencing before Java owns each domain. |
| `platform/backend/tests/test_payroll_constraint_cleanup_plan.py` | Payroll data cleanup gate before hard foreign keys. |
| `platform/frontend/tests/edox-jw-single-surface-static.spec.ts` | Static frontend guard against direct sidecar ports and standalone Master Admin imports. |
| `platform/frontend/tests/edox-jw-single-surface.smoke.spec.ts` | Browser traffic stays on the platform frontend/backend surface. |
| `platform/frontend/tests/edox-jw-payroll-proxy.smoke.spec.ts` | Payroll API is reached through platform backend and unknown Payroll paths return 404. |
| `platform/frontend/tests/edox-jw-tracker-proxy.smoke.spec.ts` | Tracker API is reached through platform backend without needing the sidecar. |
| `platform/frontend/tests/edox-jw-26as-proxy.smoke.spec.ts` | 26AS API is reached through platform backend only. |
| `platform/frontend/tests/edox-jw-compliance-gst-proxy.smoke.spec.ts` | Compliance GST API is reached through platform backend. |

## Non-Negotiable Java Handoff Rules

1. Preserve the public route prefixes above before changing frontend API clients.
2. Keep unknown native domain paths as platform 404 responses unless a domain explicitly defines a different not-found payload.
3. Do not restore sidecar catch-all proxy behavior for Tracker, Payroll, 26AS, GST Portal, or Compliance GST.
4. Do not expose legacy standalone ports to browser code.
5. Do not auto-start Node/Playwright from Spring Boot for TRACES or portal automation; route those operations through an explicit workstation/browser automation boundary.
6. Keep Flyway as the owner of new Java schema changes. Runtime DDL cleanup remains governed by `dump/docs/02-flyway-database-history/runtime-ddl-cleanup-plan.md`.
7. Keep Payroll hard company foreign keys blocked until `tools/audit_payroll_entity_scope.py` exits cleanly after business-approved data cleanup.

## First Java Contract Slice

The safest first Spring Boot foundation slice is infrastructure only. The final start plan is tracked in `docs/java-spring-boot-handoff.md`.

- Boot Spring Security and request context around the existing `/api` boundary.
- Configure Flyway with the accepted `baselineOnMigrate` decision.
- Add Java integration tests for `/api/auth/*`, `/api/me`, health/config basics, and one low-risk native domain route group.
- Keep FastAPI as the source of truth until the matching Java route group has parity tests and the frontend still passes the single-surface guards.

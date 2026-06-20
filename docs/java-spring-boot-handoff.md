# Java Spring Boot Handoff

This is the final handoff for starting the Java Spring Boot backend after the single frontend/backend consolidation.

## Current Handoff Status

The original start gate has been executed through Go21.

- Java backend location: `platform/java-backend`.
- Java local port: `8126`.
- Frontend single surface: `platform/frontend` on `5513`.
- Python rollback API: `platform/backend` on `8116`.
- Go21 final local handoff: `dump/docs/03-java-history/java-go21-final-handoff.md`.
- Java can be run side-by-side with Python and selected by the frontend proxy launcher.
- Flyway remains disabled by default for the shared/current database launcher and is enabled only for an approved cloned database.

Python is not retired by this document. It remains the rollback API until user acceptance after longer UI-over-Java workflows.

## Current Decision

- Keep `platform/frontend` on `5513` as the only browser entry point.
- Keep `platform/backend` on `8116` as the public API contract until Java cutover.
- Build Java in parallel first; do not remove FastAPI until a domain has parity tests and a rollback path.
- Use a separate local Java development port, for example `8126`, until cutover. The final replacement still owns the `8116` public API surface.
- Preserve the `/api/*` route contract documented in `dump/docs/03-java-history/java-api-contract-readiness.md`.
- Let Flyway own Java-era schema changes from the first Java foundation slice.

## Handoff Inputs

| Input | Purpose |
| --- | --- |
| `docs/backend-consolidation-map.md` | Single-backend surface, sidecar classification, public contracts, and current guard coverage. |
| `docs/single-frontend-backend-migration.md` | User-facing single frontend/backend migration status. |
| `dump/docs/03-java-history/java-api-contract-readiness.md` | Route prefixes, router mounts, guard matrix, and non-negotiable Java API rules. |
| `docs/java-spring-boot-execution-checklist.md` | Operational go-by-go Java migration checklist and running status tracker. |
| `docs/java-production-readiness-pending-plan.md` | Pending production-readiness goes after Go23, including Flyway, writes, security, deployment, cutover, and rollback. |
| `dump/docs/03-java-history/java-go21-final-handoff.md` | Final local cutover commands, rollback path, ownership summary, and acceptance gates. |
| `dump/docs/02-flyway-database-history/flyway-schema-ownership-inventory.md` | Domain schema ownership and current Flyway drafts. |
| `dump/docs/02-flyway-database-history/runtime-ddl-cleanup-plan.md` | Remaining runtime DDL that must be moved under Flyway before each Java domain owns it. |
| `dump/docs/02-flyway-database-history/flyway-baseline-decision.md` | Existing database baseline decision: use `baselineOnMigrate` with baseline version `1`. |
| `dump/docs/02-flyway-database-history/payroll-data-cleanup-before-constraints.md` | Payroll orphan data cleanup gate before hard company foreign keys. |
| `dump/docs/01-consolidation-history/external-connectors-traces-audit.md` | TRACES split between backend-owned data/history and workstation/browser automation. |
| `dump/docs/01-consolidation-history/master-admin-parity-audit.md` | Master Admin platform-contract decision. |
| `dump/docs/02-flyway-database-history/flyway-validation-tracker-payroll.md` | Tracker and Payroll Flyway validation record. |
| `dump/docs/02-flyway-database-history/flyway-validation-compliance-gst.md` | Compliance GST Flyway validation record. |

## First Java Foundation Scope

The first Java slice should be infrastructure only. It should not attempt a broad module rewrite.

1. Scaffold a parallel Spring Boot backend under a new Java-owned folder.
2. Configure local Java development on a non-conflicting port such as `8126`.
3. Keep the production/cutover target as the existing `/api/*` surface on `8116`.
4. Add environment/config mapping for database URL, JWT secret, CORS origin `http://127.0.0.1:5513`, file storage roots, and request limits.
5. Configure Flyway with `baselineOnMigrate` and baseline version `1` for existing databases.
6. Add request-context filters for authenticated user, license/workspace context, and `x-license-id`.
7. Add response/error-shape parity helpers before moving domain controllers.
8. Add actuator/health readiness routes for Java-only smoke checks.
9. Add Java integration-test scaffolding that can compare route behavior against the existing FastAPI contract.
10. Keep FastAPI running as the source of truth until a route group passes Java parity tests.

Recommended initial Java dependencies:

- Web/API framework.
- Security/JWT support.
- JDBC or JPA access, selected per domain.
- Flyway.
- PostgreSQL driver.
- Validation.
- JSON serialization.
- Actuator/health.
- Testcontainers or equivalent disposable database testing.

## Domain Migration Order

| Order | Domain | Gate before moving |
| --- | --- | --- |
| 0 | Java foundation only | No frontend cutover. Flyway configured, health ready, auth/context filters scaffolded, and tests in place. |
| 1 | Core platform/auth/tenancy/Master Admin | Preserve `/api/auth/*`, `/api/auth/master-admin/login`, `/api/me`, `/api/companies`, and `/api/master-admin/*`; keep standalone Master Admin out of Java. |
| 2 | Tracker | Existing `V2__tracker_tables.sql` is the pattern for domain Flyway ownership; preserve platform 404 for unknown Tracker paths. |
| 3 | Accounting/Books/KYC/Reports/Finance Reporting | Move after core context is stable; retire the Retail MIS runtime DDL through Flyway before Java owns this area. |
| 4 | 26AS | `V7__compliance_26as_state.sql` owns the JSONB state table shape for Java; route foundations are present, and any later relational split should be additive after acceptance. |
| 5 | GST Portal | Keep top-level GST Portal separate from Compliance GST, preserve platform 404 for unknown GST Portal paths, and use `V8__gst_portal_state.sql` for Java-owned state. |
| 6 | Payroll | Move only after `tools/audit_payroll_entity_scope.py` exits cleanly and business-approved remap/delete decisions are complete. |
| 7 | Compliance TDS | Preserve the platform bridge contracts under `/api/compliance/tds/*`. |
| 8 | External Connectors | Move backend-owned data/cache/history/file serving; keep TRACES live browser work outside Spring Boot. |
| 9 | Automation Agent and Sync/Collector APIs | Preserve workstation-agent and Tally collector contracts without moving local-machine responsibilities into the backend. |
| 10 | Compliance GST | Move last or split into route-group batches because it has the largest audited route surface. Preserve no catch-all sidecar fallback. |

## Open Risks

| Risk | Required handling |
| --- | --- |
| Payroll orphan company references | Hard Payroll company FKs remain blocked until the cleanup plan is executed and the audit exits cleanly. |
| Runtime DDL still exists | Do not remove FastAPI `metadata.create_all` globally until core/auth/tenancy and every listed runtime-DDL source has Flyway coverage. |
| 26AS relational split remains pending | 26AS has the minimal Java JSONB state migration in `V7__compliance_26as_state.sql`; design relational tables only after route parity is accepted. |
| GST Portal state is Java-owned but not applied to shared DB | `V8__gst_portal_state.sql` is in the Java Flyway folder; apply only against an approved cloned database before shared DB cutover. |
| TRACES automation is a workstation/browser boundary | Spring Boot must not auto-start Node/Playwright or absorb CAPTCHA/OTP browser automation. |
| Compliance GST is large | Split by existing route groups and keep the current contract guard as the acceptance baseline. |
| Domain-specific file/download storage paths | Go 8 added the shared Java file/report baseline. Portal, 26AS, GST, and TRACES must still map their own storage roots before those domain file-serving routes move. |
| Auth and license context parity | Do not cut over protected routes until JWT, role, license, workspace, and module-permission behavior match FastAPI. |
| Error and not-found shape drift | Keep platform 404 behavior and domain-specific error payloads locked by tests. |
| Existing database baseline | Run Flyway first on a cloned database with backup and baseline verification before any production cutover. |

## Cutover Rules

1. Java runs in parallel first.
2. A route group moves only when its Java tests cover the same contract currently protected by Python/Playwright guards.
3. Frontend API URLs do not change during a domain move.
4. FastAPI remains the rollback path until a full route group is accepted.
5. Legacy sidecar ports remain blocked from browser code.
6. No `.env` or local secret file is committed.

## Historical Start Gate

- `dump/docs/03-java-history/java-spring-boot-readiness-cleanup.md` shows all 9 cleanup goes completed.
- `platform/backend/tests/test_java_api_contract_readiness.py` passes.
- `platform/backend/tests/test_java_spring_boot_handoff.py` passes.
- The frontend single-surface static guard passes.
- The first Java foundation scope above is accepted as the starting boundary.

This gate is complete. Current local handoff, acceptance, and production-readiness gates are tracked in `dump/docs/03-java-history/java-go21-final-handoff.md`, `dump/docs/03-java-history/java-go22-acceptance-stabilization.md`, `dump/docs/03-java-history/java-go23-live-workflow-acceptance.md`, and `dump/docs/03-java-history/java-go24-flyway-clone-rehearsal-prep.md`.

# Go33 Performance, Stability, And Observability

Date: 2026-06-20

Scope: production-readiness hardening for Java runtime visibility and repeatable stability probing.

## What Changed

- Added Java request timing for `/api/**` and `/actuator/**` requests.
- Added low-cardinality Micrometer timer `edox.http.server.requests` with method, route group, status, and status family tags.
- Added Micrometer counter `edox.http.server.errors` for `5xx` responses.
- Added `X-Response-Time-Ms` response header and exposed it through CORS.
- Added configurable slow request warning threshold:
  - `EDOX_SLOW_REQUEST_THRESHOLD_MS`
  - default: `2000`
- Added authenticated support endpoint:
  - `GET /api/java-backend/observability`
- Added repeatable stability probe:
  - `platform/java-backend/scripts/run_stability_observability_probe.ps1`

## Observability Endpoint

`GET /api/java-backend/observability` is intentionally protected by normal Java authentication. It is not part of the public health allowlist.

The endpoint reports:

- application status and uptime,
- JVM memory summary,
- datasource pool summary when a Hikari datasource is configured,
- current request metric rollups by route group and status.

It does not return DB URLs, DB usernames, passwords, bearer tokens, or request bodies.

## Stability Probe

Unauthenticated local smoke:

```powershell
platform/java-backend/scripts/run_stability_observability_probe.ps1 -JavaBaseUrl http://127.0.0.1:8126 -Iterations 30
```

Authenticated Java-over-current-DB smoke:

```powershell
platform/java-backend/scripts/run_stability_observability_probe.ps1 -JavaBaseUrl http://127.0.0.1:8126 -Iterations 30 -Username sai -Password "Sai2.0"
```

The probe checks:

- `/actuator/health`,
- `/api/java-backend/health`,
- `/api/java-backend/db-readiness`,
- unauthenticated `/api/me` returns `401` when no credentials are supplied,
- authenticated `/api/auth/me`, `/api/me`, `/api/me/effective-access`, and `/api/java-backend/observability` when credentials are supplied.

The output summarizes request count, failures, average duration, maximum duration, and the five slowest probe calls.

## Production Notes

- Keep Actuator web exposure restricted to `health,info`.
- Keep `/api/java-backend/observability` behind normal authentication.
- Use external log collection in production; this slice only ensures slow requests and server errors are visible in application logs/metrics.
- Use `EDOX_DB_MAX_POOL_SIZE`, `EDOX_DB_MIN_IDLE`, and Hikari timeout environment variables from the DB profile for production sizing.
- Run the authenticated probe during cutover rehearsal before switching frontend traffic permanently to Java.

## Remaining Manual Evidence

Automated UI-over-Java slices from the Go31 UAT matrix have passed on the Flyway-migrated full-data clone. Final cutover still needs manual business UAT and sign-off, plus review of any slow endpoints found during that manual pass.

## Current Verification

- PowerShell parser check passed for `run_stability_observability_probe.ps1`.
- Focused Go33 tests passed: `9` tests across parity guard and observability support.
- Full Java Maven suite passed: `92` tests.
- Existing Java process on `8126` passed unauthenticated stability probe:
  - iterations: `10`
  - requests: `42`
  - failures: `0`
  - average duration: `34.9 ms`
  - maximum duration: `124 ms`
- Packaged Java process on `8126` passed authenticated stability/observability probe:
  - iterations: `10`
  - requests: `73`
  - failures: `0`
  - average duration: `368.47 ms`
  - maximum duration: `5134 ms`
- Clone-backed Java process on `8126` passed authenticated stability/observability probe after frontend UAT:
  - database: local full-data clone `edox_full_data_clone_20260620_uat_v2`
  - Flyway: enabled, version `10`, state `SUCCESS`
  - iterations: `20`
  - requests: `143`
  - failures: `0`
  - average duration: `44.01 ms`
  - maximum duration: `463 ms`
- Fresh local target rehearsal clone Java process on `8126` passed authenticated stability/observability probe after frontend UAT:
  - database: local clone `edox_local_target_rehearsal_clone_20260620_v1`
  - Flyway: enabled, version `10`, state `SUCCESS`
  - iterations: `20`
  - requests: `143`
  - failures: `0`
  - average duration: `35.62 ms`
  - maximum duration: `464 ms`
- Pre-Flyway backup clone Java process on `8126` passed authenticated stability/observability probe after frontend UAT:
  - database: local clone `edox_pre_flyway_backup_clone_20260620_v1`
  - Flyway: enabled, version `10`, state `SUCCESS`
  - iterations: `20`
  - requests: `143`
  - failures: `0`
  - average duration: `59.49 ms`
  - maximum duration: `489 ms`
- Pre-Flyway backup clone Java process on `8126` passed authenticated stability/observability probe after the combined frontend UAT runner:
  - database: local clone `edox_pre_flyway_backup_clone_20260620_v1`
  - Flyway: enabled, version `10`, state `SUCCESS`
  - iterations: `10`
  - requests: `73`
  - failures: `0`
  - average duration: `42.64 ms`
  - maximum duration: `418 ms`
- Current/target DB Java process on `8126` passed authenticated stability/observability probe after guarded Flyway migration and frontend UAT:
  - database: current/target DB
  - runtime Flyway: disabled for normal backend startup after migration
  - iterations: `10`
  - requests: `73`
  - failures: `0`
  - average duration: `374.22 ms`
  - maximum duration: `813 ms`

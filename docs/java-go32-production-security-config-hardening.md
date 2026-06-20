# Java Go 32 - Production Security And Config Hardening

Date: 2026-06-20

Goal: remove unsafe production defaults and document the required production configuration before Java cutover.

Status: `completed - deployment secrets still required`

## Result

Go32 added code-level production guards and tests. It does not provide production secrets; those must be supplied by the deployment environment.

## Authentication And Token Policy

Current Java auth uses database-backed opaque bearer session tokens, not JWT.

| Area | Production policy |
| --- | --- |
| Token format | Random opaque bearer token returned by `/api/auth/login`. |
| Token storage | Only SHA-256 token hash is stored in `user_sessions`. |
| Expiry | Controlled by `EDOX_AUTH_ACCESS_TOKEN_EXPIRE_MINUTES`; production guard requires `5` to `720` minutes. |
| Logout | Revokes the active session row. |
| JWT | Not active in the current Java backend. If JWT is introduced later, add a separate `EDOX_JWT_SECRET` guard before enabling it. |

Public reset-password is now disabled by default with `EDOX_AUTH_PUBLIC_RESET_PASSWORD_ENABLED=false`. A future public forgot-password flow should use a one-time reset token, not email plus new password alone.

## Production Guard

New class:

```text
platform/java-backend/src/main/java/com/jnb/edox/config/ProductionSecurityConfigGuard.java
```

The guard runs when either condition is true:

- `EDOX_PRODUCTION_MODE=true`
- active Spring profile is `prod` or `production`

In production mode it fails startup if:

- `AGENT_SHARED_TOKEN` is blank, placeholder, or shorter than 32 characters.
- `EDOX_CORS_ALLOWED_ORIGINS` is blank.
- Any CORS origin is `*`, `localhost`, `127.0.0.1`, or not HTTPS.
- `EDOX_AUTH_ACCESS_TOKEN_EXPIRE_MINUTES` is outside `5..720`.
- `server.error.include-message` or `server.error.include-stacktrace` is not `never`.
- public reset-password is enabled.

## Environment Preflight

Production env can now be checked before Java startup with:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "platform/java-backend/scripts/check_production_env_preflight.ps1" -RequireWritableStorage
```

The preflight is non-destructive: it does not connect to the database, run Flyway, or start Java. It validates production profiles, DB env variables, HTTPS CORS origins, agent token strength, token lifetime, server error exposure, request sizes, storage roots, and normal startup Flyway state.

Details:

```text
docs/java-production-env-preflight.md
```

## CORS

Java now supports a comma-separated production frontend allowlist:

```env
EDOX_CORS_ALLOWED_ORIGINS=https://app.example.com,https://admin.example.com
```

The older single-origin local setting still works:

```env
EDOX_FRONTEND_ORIGIN=http://127.0.0.1:5513
```

Do not use wildcard origins in production because credentials are enabled.

## Actuator

Current actuator exposure remains restricted to:

- `/actuator/health`
- `/actuator/info`

Health details remain hidden with `management.endpoint.health.show-details=never`.

## Flyway

`application-db.yml` now defaults `EDOX_FLYWAY_ENABLED=false`.

Enable Flyway only on an approved clone or production cutover window:

```env
EDOX_FLYWAY_ENABLED=true
```

Use the existing clone rehearsal script before any production migration:

```powershell
platform/java-backend/scripts/run_flyway_clone_rehearsal.ps1 -ConfirmClone
```

## Required Production Environment

| Variable | Required | Notes |
| --- | --- | --- |
| `SPRING_PROFILES_ACTIVE` | Yes | Use `production,db` or equivalent. |
| `EDOX_PRODUCTION_MODE` | Yes | Set to `true` for the production guard. |
| `SERVER_PORT` | Yes | Production service port. |
| `EDOX_DB_JDBC_URL` | Yes | JDBC PostgreSQL URL. |
| `EDOX_DB_USERNAME` | Yes | Database username. |
| `EDOX_DB_PASSWORD` | Yes | Database password from secret store. |
| `EDOX_DB_MAX_POOL_SIZE` | Yes | Start conservative; tune in Go33. |
| `EDOX_DB_MIN_IDLE` | Yes | Start conservative; tune in Go33. |
| `EDOX_DB_CONNECTION_TIMEOUT_MS` | Yes | DB connection timeout. |
| `EDOX_DB_PREPARE_THRESHOLD` | Yes | Keep current default `0` unless proxy behavior is revalidated. |
| `EDOX_CORS_ALLOWED_ORIGINS` | Yes | HTTPS frontend origins only. |
| `AGENT_SHARED_TOKEN` | Yes | Non-placeholder secret, at least 32 characters. |
| `EDOX_AUTH_ACCESS_TOKEN_EXPIRE_MINUTES` | Yes | Must be `5..720`. |
| `EDOX_AUTH_PUBLIC_RESET_PASSWORD_ENABLED` | Yes | Keep `false` in production. |
| `EDOX_MAX_FILE_SIZE` | Yes | Current default is `50MB`; set explicitly. |
| `EDOX_MAX_REQUEST_SIZE` | Yes | Current default is `60MB`; set explicitly. |
| `EDOX_UPLOAD_ROOT` | Yes | Writable production storage path. |
| `EDOX_EXPORT_ROOT` | Yes | Writable production storage path. |
| `EDOX_DOWNLOAD_ROOT` | Yes | Writable production storage path. |
| `EDOX_FLYWAY_ENABLED` | Yes | Keep `false` except approved migration windows. |

## Error Responses

The global API exception handler now sanitizes all `5xx` `ApiException` details to:

```text
Service temporarily unavailable. Please retry.
```

This prevents JDBC URLs, database hostnames, passwords, or low-level exception text from leaking through HTTP responses. Lower-risk `4xx` validation messages remain specific.

## Verification

2026-06-20:

- Focused security/config tests passed: `47` tests across `EdoxJnbApiApplicationTests` and `ProductionSecurityConfigGuardTest`.
- Full Java Maven suite passed: `88` tests.
- Generated Spring Security password warning was removed by registering a disabled `UserDetailsService`.
- Public reset-password is denied by default.
- Production guard rejects placeholder/local production config and accepts explicit HTTPS production config.
- CORS allowlist parsing is covered.
- Server-side `5xx` API error detail sanitization is covered.
- Tracked-file `.env` scan found only `.env.example` files, not real `.env` secret files.
- Java config scan found no unsafe `spring.security.user.password`, wildcard CORS, always-on stack traces/messages, or default-on Flyway setting.
- Production preflight script parser check passed.
- Local developer preflight fails as expected until production-only env/secrets are supplied.
- Synthetic production-shaped preflight passed with HTTPS CORS origins, Flyway disabled, and writable temporary storage roots.

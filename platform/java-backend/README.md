# Edox JNB Java Backend

This is the parallel Java Spring Boot backend for the Edox_JW migration.

Current status:

- Go 4 shared API/error/request-context foundation only.
- Runs separately from the Python backend.
- Default local port: `8126`.
- Current Python backend remains the source of truth on `8116`.
- Current frontend remains the single browser app on `5513`.
- Database and Flyway execution are opt-in through the `db` profile.

## Run

Requires Java 25 and Maven 3.9+.

```powershell
cd platform/java-backend
mvn spring-boot:run
```

Health checks:

- `http://127.0.0.1:8126/api/health`
- `http://127.0.0.1:8126/api/java-backend/health`
- `http://127.0.0.1:8126/api/java-backend/db-readiness`
- `http://127.0.0.1:8126/api/java-backend/request-context`
- `http://127.0.0.1:8126/actuator/health`

## Shared API Foundation

Go 4 adds the shared behavior that future migrated route groups should use:

- `X-Request-Id` is accepted from the client or generated server-side.
- The same `X-Request-Id` is returned on the response.
- `X-License-Id`, `X-Workspace-Id`, and `workspace_id` are parsed into a request context.
- Authenticated user fields exist in the request context as a scaffold; real session/user loading starts in Go 5.
- API errors keep FastAPI-compatible `detail` while also carrying status/path/request metadata.
- Unknown `/api/**` paths have a platform 404 fallback instead of any sidecar proxy behavior.

File handling placeholders:

- `EDOX_MAX_FILE_SIZE`, default `50MB`
- `EDOX_MAX_REQUEST_SIZE`, default `60MB`
- `EDOX_UPLOAD_ROOT`
- `EDOX_EXPORT_ROOT`
- `EDOX_DOWNLOAD_ROOT`

## Database And Flyway

The default `local` profile does not create a datasource and does not touch the Edox database.

Use the `db` profile only when a safe database target is explicitly configured:

```powershell
$env:SPRING_PROFILES_ACTIVE = "db"
$env:EDOX_DB_JDBC_URL = "jdbc:postgresql://127.0.0.1:15432/edox_java_smoke"
$env:EDOX_DB_USERNAME = "postgres"
$env:EDOX_DB_PASSWORD = "edox_test"
mvn test
```

Flyway settings in the `db` profile:

- `spring.flyway.baseline-on-migrate=true`
- `spring.flyway.baseline-version=1`
- `spring.flyway.baseline-description=Existing Edox Python schema`

Do not point the `db` profile at the shared Edox database until the Java/Flyway baseline is approved for that environment.

## Build

```powershell
cd platform/java-backend
.\scripts\build.ps1
```

## Migration Rules

- Do not copy the starter `V1__init_schema.sql`.
- Do not create new Edox database objects outside Flyway.
- Preserve the current `/api/*` frontend contracts.
- Keep Master Admin and normal Edox in the same frontend on `5513`.
- Keep Collector Agent exe Python-based; Java will preserve only the backend API contracts.

# Edox JNB Java Backend

This is the parallel Java Spring Boot backend for the Edox_JW migration.

Current status:

- Go 2 scaffold only.
- Runs separately from the Python backend.
- Default local port: `8126`.
- Current Python backend remains the source of truth on `8116`.
- Current frontend remains the single browser app on `5513`.
- Database and Flyway execution are intentionally introduced in Go 3.

## Run

Requires Java 25 and Maven 3.9+.

```powershell
cd platform/java-backend
mvn spring-boot:run
```

Health checks:

- `http://127.0.0.1:8126/api/health`
- `http://127.0.0.1:8126/api/java-backend/health`
- `http://127.0.0.1:8126/actuator/health`

## Build

```powershell
cd platform/java-backend
.\scripts\build.ps1
```

## Migration Rules

- Do not copy the starter `V1__init_schema.sql`.
- Do not create new Edox database objects until Go 3.
- Preserve the current `/api/*` frontend contracts.
- Keep Master Admin and normal Edox in the same frontend on `5513`.
- Keep Collector Agent exe Python-based; Java will preserve only the backend API contracts.

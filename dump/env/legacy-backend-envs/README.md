# Legacy Backend Env Archive

This folder contains env files from retired module backends that are no longer used by the single Java Spring Boot backend.

Active runtime env file:
- `platform/java-backend/.env`

Active Java DB configuration flow:
- `platform/java-backend/run_java_backend_8126.ps1` loads `platform/java-backend/.env` by default.
- `start-backends.ps1` also loads `platform/java-backend/.env` by default.
- Java reads database settings from `DATABASE_URL` or `EDOX_DB_JDBC_URL`, `EDOX_DB_USERNAME`, and `EDOX_DB_PASSWORD`.
- `platform/java-backend/src/main/resources/application-db.yml` contains placeholders only, not secret values.

Archived legacy env files:
- `modules/tracker/backend/.env`
- `modules/tracker/backend/.env.example`
- `modules/External_Connectors/Traces/backend/.env`
- `modules/External_Connectors/Traces/backend/.env.example`

Do not use these archived files to run the current application. They are kept only as reference material for old sidecar/module backend behavior.

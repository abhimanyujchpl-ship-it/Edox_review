# Python Backend Reference Archive

Date: 2026-06-21

This folder contains the retired Python backend code and Python-specific deployment launchers kept for reference only.

The active backend is the Java Spring Boot backend under `platform/java-backend`.

## Archived Sources

- `platform-backend/`
  - Former canonical FastAPI backend from `platform/backend`.
- `master-admin-backend/`
  - Former standalone Master Admin FastAPI backend from `master_admin/backend`.
- `compliance-tds-backend/`
  - Former Python Compliance TDS backend from `modules/Compliance_TDS/backend`.
- `gst-portal-backend/`
  - Former GST Portal Python compatibility shim from `modules/gst portal/backend`.
- `collector-agent-python-source/`
  - Historical Python collector agent source. Current executable delivery artifacts remain outside this archive.
- `deployment/`
  - Old Python backend Docker/Render deployment descriptors.
- `launchers/`
  - Old Python backend/frontend launch scripts.

## Runtime Decision

Python backend rollback is closed for this workspace. Use this archive only to compare behavior while fixing or extending the Java backend.

Do not add new runtime code here.

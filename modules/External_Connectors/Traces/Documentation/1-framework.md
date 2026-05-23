# TRACES Framework

## Purpose
This module automates TRACES portal workflows inside EDOX for two session types:
- `deductor` (TAN-based)
- `taxpayer` (PAN-based)

## Technology Stack
- Frontend: React + TypeScript + Vite (`platform/frontend`)
- Platform API layer: FastAPI + SQLAlchemy (`platform/backend`)
- Automation runner: Node.js + Express + Playwright (`modules/External_Connectors/Traces/backend`)
- Storage:
  - PostgreSQL tables for session/history/cache metadata
  - Local filesystem for downloaded files, screenshots, and debug artifacts

## Architecture (High Level)
1. Frontend pages call Traces API helpers in `tracesApi.ts`.
2. FastAPI router (`/api/external-connectors/traces/*`) validates auth and entity access.
3. Python `traces_service.py` orchestrates DB + Node automation process.
4. Node automation server (`/api/traces/*`) runs Playwright actions on TRACES portal.
5. Results are persisted to DB and archive folders, then returned to UI.

## Session Model
- Session is keyed by `entity_id` and `sessionType`.
- Separate active states exist for Deductor and Taxpayer flows.
- If live session is inactive, cached rows are returned when available.

## Core Data Paths
- Node storage root: `modules/External_Connectors/Traces/backend/src/storage/entities`
- Download archive: `modules/External_Connectors/Traces/backend/downloads/archive`
- Debug screenshots/html: `modules/External_Connectors/Traces/backend/downloads/debug`

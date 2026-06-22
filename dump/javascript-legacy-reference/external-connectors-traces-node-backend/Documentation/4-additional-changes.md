# Additional Changes

## Change Control Pattern (Recommended)
For every new TRACES feature, update these layers in sequence:
1. Playwright action in Node server (`modules/External_Connectors/Traces/backend/src`)
2. Python orchestration/service (`platform/backend/.../traces_service.py`)
3. FastAPI router endpoint (`platform/backend/.../api/router.py`)
4. Frontend API helper + page integration (`platform/frontend/.../traces`)
5. This Documentation folder

## Additional Improvements To Continue
- Normalize all user-facing error messages across Deductor/Taxpayer flows.
- Add response schema validation between Node and Python layers.
- Add structured logs with request correlation id per entity/session.
- Add cleanup policy for old debug images and archives.

## Data & Security Notes
- Never commit real credentials, OTPs, or sensitive screenshots.
- Keep `entity_id` scoped access checks enabled in all new endpoints.
- Keep downloaded documents in entity-specific archive paths only.

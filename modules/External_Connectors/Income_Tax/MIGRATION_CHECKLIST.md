# Migration Checklist

## Phase 1 (Current)

- [x] Inspect legacy Income Tax source (`server.js`, `app.js`, `package.json`, `README.md`)
- [x] Inspect EDOX External Connectors frontend/backed patterns
- [x] Create backend folder scaffold under `modules/External_Connectors/Income_Tax`
- [x] Create frontend folder scaffold under `platform/frontend/.../pages/income-tax`
- [x] Create API contract document
- [x] Create Playwright process map document
- [x] Create integration plan document
- [x] Add module-level `.gitignore` for data/artifact folders
- [x] Add stub files only (no full automation yet)

## Phase 2 Preview

- [ ] Register Income Tax routes in EDOX external-connectors router
- [ ] Implement base controller wiring and validation guards
- [ ] Implement file/metadata/job store foundations
- [ ] Add secure entity/user scoping checks

## Guardrails

- [x] No legacy UI copy
- [x] No legacy auth/login/register/forgot-password copy
- [x] No standalone server commitment
- [x] No plaintext credential persistence pattern
- [x] No profile/download artifact commits


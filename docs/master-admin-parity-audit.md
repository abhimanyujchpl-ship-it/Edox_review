# Master Admin Parity Audit

This audit locks the Master Admin target for the Java Spring Boot migration. The active product surface is the platform frontend and platform backend, not the legacy standalone Master Admin app.

## Canonical Runtime

| Area | Canonical surface |
| --- | --- |
| Browser entry | `platform/frontend` at `http://127.0.0.1:5513/master-admin/login` |
| API entry | `platform/backend` at `/api/master-admin/*` and `/api/auth/master-admin/login` |
| Legacy backend | `master_admin/backend` on `8117`, reference-only |
| Legacy frontend | `master_admin/frontend` on `5514`, reference-only |

## Platform API Contract

The active platform route set is locked by `platform/backend/tests/test_master_admin_contract.py`.

| Route | Methods | Purpose |
| --- | --- | --- |
| `/api/auth/master-admin/login` | `POST` | Master Admin login through normal platform sessions |
| `/api/master-admin/dashboard` | `GET` | Dashboard summary |
| `/api/master-admin/licenses` | `GET`, `POST` | License list/create |
| `/api/master-admin/licenses/{license_id}` | `PATCH` | License update |
| `/api/master-admin/users` | `GET`, `POST` | User list/create |
| `/api/master-admin/users/{user_id}` | `GET`, `PATCH`, `DELETE` | User detail/update/delete |
| `/api/master-admin/users/{user_id}/role` | `POST` | Role update |
| `/api/master-admin/users/{user_id}/status` | `POST` | Active status update |
| `/api/master-admin/modules` | `GET` | Module catalog |
| `/api/master-admin/permissions` | `GET` | Permission catalog |
| `/api/master-admin/users/{user_id}/permissions` | `GET`, `PUT`, `POST`, `DELETE` | Direct permission management |
| `/api/master-admin/organizations` | `GET`, `POST` | Organization list/create |
| `/api/master-admin/organizations/{organization_id}/assign-license` | `POST` | License assignment |
| `/api/master-admin/settings` | `GET` | Platform Master Admin settings payload |

## Legacy Standalone Delta

The standalone backend still has historical routes that are not part of the active platform contract:

| Legacy group | Legacy route examples | Java migration decision |
| --- | --- | --- |
| Standalone auth recovery | `/master-admin/auth/forgot-password`, `/verify-otp`, `/reset-password` | Do not migrate by default. Reintroduce through platform auth only if product requires it. |
| Standalone dashboard | `/master-admin/dashboard/stats` | Platform uses `/api/master-admin/dashboard`. |
| Standalone feature catalog | `/master-admin/features`, `/master-admin/modules` | Platform exposes `/api/master-admin/modules` and `/api/master-admin/permissions`. |
| Standalone license utilities | notification, user attach/detach, sync access, revoke, activate, renew, recalculate usage | Treat as reference-only until explicitly approved as platform requirements. |
| Standalone user utilities | disable, activate, sync license access | Treat as reference-only; platform currently owns role/status/delete/permission flows. |
| Standalone workspace CRUD | `/master-admin/workspaces/*` | Not an active platform Master Admin route. Do not include in Java scope unless re-approved. |
| Standalone SMTP diagnostics | `/master-admin/settings/smtp-status`, `/test-smtp` | Not part of the active platform contract. |

## Guard Coverage

- `platform/frontend/tests/edox-jw-single-surface-static.spec.ts` blocks direct frontend references to standalone ports `8117` and `5514` and prevents imports from `master_admin`.
- `platform/frontend/tests/edox-jw-single-surface.smoke.spec.ts` verifies Master Admin browser traffic stays on the platform surface.
- `platform/backend/tests/test_master_admin_contract.py` locks the platform route set and confirms the standalone README marks the legacy boundary.

## Java Readiness Decision

Spring Boot should implement the platform Master Admin contract above. It should not port `master_admin/backend` as a separate service, should not expose `8117` or `5514`, and should not treat standalone-only historical routes as Java requirements without a product decision.

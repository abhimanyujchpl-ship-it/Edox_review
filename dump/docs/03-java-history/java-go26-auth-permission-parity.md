# Go 26 - Auth, Role, License, And Permission Parity

Date: 2026-06-20

Status: `Completed - live Java/Python parity rehearsal`

## Scope

Go26 verifies that the Java backend on `8126` matches the Python rollback backend on `8116` for the authentication and access-control behavior that the single frontend depends on.

## Rehearsal Script

Added:

- `platform/java-backend/scripts/run_auth_parity_rehearsal.ps1`

Usage pattern:

```powershell
$env:EDOX_AUTH_PARITY_USERNAME = "sai"
$env:EDOX_AUTH_PARITY_PASSWORD = "<local password>"
.\scripts\run_auth_parity_rehearsal.ps1
```

Optional non-master negative live check:

```powershell
$env:EDOX_AUTH_PARITY_NON_MASTER_USERNAME = "<non-master user>"
$env:EDOX_AUTH_PARITY_NON_MASTER_PASSWORD = "<non-master password>"
.\scripts\run_auth_parity_rehearsal.ps1
```

The script does not print passwords or bearer tokens.

## Checks Passed

- Java actuator health is `UP`; Python rollback API is reachable.
- Missing bearer token is rejected on protected auth, effective-access, and Master Admin routes.
- Wrong-password login is rejected on both backends.
- Normal login parity is confirmed for:
  - user id
  - username
  - email
  - role
  - active status
  - license access flag
  - license count
  - selected active license
  - workspace/license ids
  - accessible license ids
  - session token type and future expiration
- `/api/auth/me` parity is confirmed.
- `/api/me/effective-access` parity is confirmed for workspace context and required module access.
- `sai` is confirmed as `MASTER_ADMIN`.
- `sai` is confirmed to have Teams and Payroll module access.
- `X-License-Id` is honored for:
  - `/api/auth/me`
  - `/api/admin/license/current`
- Stale `X-License-Id` falls back to the accessible active license on both Java and Python.
- `/api/auth/master-admin/login` works on both backends.
- `/api/master-admin/dashboard` works on both backends for the Master Admin user.
- Java unit coverage already verifies that a normal `ADMIN` principal is rejected from Master Admin.

## Live Result

Rehearsal result:

- Status: `passed`
- Java base URL: `http://127.0.0.1:8126`
- Python base URL: `http://127.0.0.1:8116`
- User: `sai`
- Role: `MASTER_ADMIN`
- Active license/workspace: `19`
- License count: `2`
- Modules observed:
  - `admin`
  - `books`
  - `books_closure`
  - `builder_to_portal`
  - `compliance`
  - `connectors`
  - `debtors_followup`
  - `external_connectors`
  - `finance_reporting`
  - `gst_portal`
  - `kyc`
  - `payroll`
  - `team`
  - `tracker`

## Notes

- Python Master Admin login requires an email-format identifier, so the rehearsal script uses the authenticated user's email for Master Admin login when only a username is supplied.
- Live non-master credential testing was skipped because no separate non-master credentials were provided during this go. The Java role guard remains covered by `masterAdminRoleGuardRejectsNonMasterUsers`.
- This go did not change Java runtime behavior; it added a reusable parity gate and documented the passing local result.

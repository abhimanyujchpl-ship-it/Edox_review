# TEAM Demo Seed Data

This seed is for local/dev/test QA only. It does not run automatically during app startup.

## Safety

The script refuses to run unless either:

- `EDOX_ENV`, `APP_ENV`, or `ENVIRONMENT` is `local`, `dev`, `development`, `test`, or `testing`, and the `DATABASE_URL` looks local/test/dev.
- Or `TEAM_DEMO_SEED_CONFIRM=YES` is set intentionally.

Do not use `--force` against production.

## Command

From `platform/backend`:

```powershell
$env:EDOX_ENV="local"
python .\scripts\seed_team_demo.py
```

To target a specific workspace/license:

```powershell
$env:EDOX_ENV="local"
python .\scripts\seed_team_demo.py --workspace-id 1
```

or:

```powershell
$env:EDOX_ENV="local"
python .\scripts\seed_team_demo.py --workspace-name "Default License"
```

## Demo Logins

All demo users are created if missing and use:

```text
Password: Demo@12345
```

Users:

```text
team.owner@example.com
team.admin@example.com
team.member@example.com
team.reviewer@example.com
team.viewer@example.com
```

The script also creates `workspace_user_access` rows for the selected workspace.

## Seeded TEAM Coverage

Seeded data includes:

- Clients: ABC Pharma Pvt Ltd, Micro Animal Healthcare, Sterling Labs, Avantika Enterprises, Internal Operations.
- Projects: GST Monthly Compliance, Payroll Processing, Books Closure, Audit Support, Client Follow-up, Internal Automation.
- Tasks across planned, in process, completed, on hold, dropped stages with open, in progress, pending approval, approved, rejected, closed, and blocked statuses.
- Approvals: pending, approved, rejected, escalated.
- Checklist items: daily, weekly, monthly, remarks required, custom fields, primary/secondary assignments, and pending/confirmed/missed/late/exempt occurrences.
- Recurring series: daily, weekly, monthly, paused, skip exception, move exception.
- Chat: one DM thread, one group thread, sample mention messages.
- Attachments: safe metadata-only rows with `demo://` paths for one task, project, and client.
- Share links: open, password protected, expired, revoked.
- Notifications and activity logs for task assignment, approvals, checklist reminders, chat mention, and workflow activity.

## Idempotency

The seeder uses stable demo names/codes/slugs and the `TEAM_DEMO_SEED` marker. Re-running it updates or reuses existing demo rows rather than creating unbounded duplicates.

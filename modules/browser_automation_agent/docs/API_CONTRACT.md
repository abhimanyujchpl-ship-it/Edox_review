# Browser Automation Agent API Contract

All endpoints are under `EDOX_AGENT_API_BASE`, normally `/api`.

The agent authenticates with:

- `x-agent-id`
- `x-agent-token` when paired

The local runtime can prompt for API base URL on first launch. If no token is saved, it starts pair-code setup and stores the issued token in the agent work directory, normally `%LOCALAPPDATA%\Edox\BrowserAutomationAgent\agent_state.json` on Windows.

## Pair Start

`POST /automation-agent/pair/start`

Request:

```json
{
  "agent_id": "machine-browser-agent",
  "version": "0.1.0",
  "machine": { "hostname": "USER-PC", "platform": "win32" },
  "capabilities": {}
}
```

Response:

```json
{
  "success": true,
  "pair_code": "ABCDEFGH",
  "status": "pending",
  "expires_at": "2026-06-06T10:00:00Z",
  "poll_interval_ms": 5000
}
```

## Pair Poll

`POST /automation-agent/pair/poll`

The agent polls this endpoint until the web app completes the pair code.

Response when paired:

```json
{
  "success": true,
  "status": "paired",
  "api_base_url": "https://your-edox-domain.com/api",
  "agent_token": "issued-agent-token",
  "poll_interval_ms": 5000
}
```

## Pair Complete

`POST /automation-agent/pair/complete`

Authenticated Edox users call this from the web app with the pair code displayed in the EXE.

## Register

`POST /automation-agent/register`

Request:

```json
{
  "agent_id": "machine-browser-agent",
  "version": "0.1.0",
  "machine": {
    "hostname": "USER-PC",
    "platform": "win32",
    "arch": "x64"
  },
  "pairing_code": "123456",
  "capabilities": {
    "visible_concurrency": 1,
    "headless_concurrency": 2,
    "modules": [
      {
        "key": "gst",
        "actions": ["smoke_open_portal", "open_login"]
      }
    ]
  }
}
```

Response:

```json
{
  "success": true,
  "agent_token": "short-or-long-lived-token",
  "poll_interval_ms": 5000
}
```

## Heartbeat

`POST /automation-agent/heartbeat`

Request includes agent status and currently running jobs.

## Poll

`POST /automation-agent/jobs/next`

Request:

```json
{
  "agent_id": "machine-browser-agent",
  "capacity": {
    "visible": 1,
    "headless": 2
  },
  "modules": ["gst", "traces", "income_tax"]
}
```

Response:

```json
{
  "job": {
    "id": "job-id",
    "module": "gst",
    "action": "open_login",
    "entity_id": "123",
    "workspace_id": "456",
    "requires_user": true,
    "headless": false,
    "payload": {}
  }
}
```

Return `{ "job": null }` when no work is available.

## Status

`POST /automation-agent/jobs/{job_id}/status`

Used for progress events such as `starting`, `browser_opened`, `waiting_for_user`, `uploading`, and `completed`.

## Complete

`POST /automation-agent/jobs/{job_id}/complete`

Request contains result metadata and uploaded file references.

## Fail

`POST /automation-agent/jobs/{job_id}/fail`

Request:

```json
{
  "code": "ADAPTER_NOT_WIRED",
  "message": "GST action fetch_gstr2b has not been migrated to the agent yet.",
  "details": {}
}
```

## Workflow Sync

Before running a job, the agent may check whether the backend has newer workflow code for that module/action.

`GET /automation-agent/workflows/{module}/{action}/manifest?current_version=...`

Response when a workflow is published:

```json
{
  "available": true,
  "module": "gst",
  "action": "open_login",
  "version": "sha256-abcd1234abcd1234",
  "up_to_date": false,
  "entrypoint": "workflow.mjs",
  "source_sha256": "full-sha256",
  "source_url": "/automation-agent/workflows/gst/open_login/source?version=sha256-abcd1234abcd1234",
  "required": true
}
```

Response when no workflow is published:

```json
{
  "available": false,
  "module": "gst",
  "action": "fetch_gstr2b",
  "reason": "No server workflow package is published for this module/action."
}
```

`GET /automation-agent/workflows/{module}/{action}/source?version=...`

Returns the JavaScript workflow source. The agent verifies `source_sha256`, writes it into its local workflow cache, then imports it for the job. If a published workflow exists but hash verification/import fails, the job fails with `WORKFLOW_SYNC_FAILED`.

## User/Admin Job APIs

These endpoints require the normal Edox user session and are used by modules or smoke-test screens to enqueue local browser work.

`POST /automation-agent/jobs`

```json
{
  "module": "gst",
  "action": "open_login",
  "requires_user": true,
  "headless": false,
  "entity_id": 123,
  "workspace_id": 456,
  "payload": {}
}
```

`GET /automation-agent/jobs`

Returns recent jobs.

`GET /automation-agent/jobs/{job_id}`

Returns job status, result/error payload, and progress events.

`GET /automation-agent/agents`

Returns registered agent status and capabilities.

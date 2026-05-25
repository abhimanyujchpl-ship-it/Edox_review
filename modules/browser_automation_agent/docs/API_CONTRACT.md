# Browser Automation Agent API Contract

All endpoints are under `EDOX_AGENT_API_BASE`, normally `/api`.

The agent authenticates with:

- `x-agent-id`
- `x-agent-token` when paired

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

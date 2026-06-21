# Edox Java Browser Automation Agent

Local Java agent for Edox browser automation.

This module is intentionally separate from `platform/java-backend`. The Spring Boot backend owns pairing, job queue, status, workflow source, and results. This local agent runs on the user's machine so visible browser tasks can handle CAPTCHA, OTP, downloads, and manual portal interaction.

## Current Status

Go 1 skeleton is in place:

- Maven Java project.
- Java entry point.
- Environment-based API base configuration.
- Local agent root path detection.
- Development run scripts.

Browser execution, pairing, heartbeat, job polling, and packaging come in later goes.

## Run

From this folder:

```powershell
powershell -ExecutionPolicy Bypass -File .\run_agent_java.ps1
```

Or from `cmd.exe`:

```bat
run_agent_java.bat
```

Default local backend API:

```text
http://127.0.0.1:8126/api
```

Override with:

```powershell
$env:EDOX_AGENT_API_BASE = "https://your-edox-domain.com/api"
powershell -ExecutionPolicy Bypass -File .\run_agent_java.ps1
```

## Planned Runtime Boundary

Keep this agent local to the user's workstation. Do not move visible portal browser execution into the central Spring Boot backend process.

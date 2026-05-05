# Tally Collector Agent

Local collector that runs on the same PC as Tally, shows a tray icon, and pushes voucher batches to the backend.

## Run options
1. Download from Sync tab (`offline_only` strategy).
2. If `TallyCollector.exe` exists in `dist`, run `run_collector.bat` to launch the app.
3. Otherwise build from source and run:
   - `powershell -ExecutionPolicy Bypass -File .\build_installer.ps1`
   - run `dist\TallyCollector.exe`

## Build installer EXE
- `build_installer.bat`
- or `powershell -ExecutionPolicy Bypass -File .\build_installer.ps1`

Output: `dist\TallyCollector.exe` (single-file .NET Win-x64 build)

## Config
Set environment variables if needed:
- `BACKEND_BASE_URL` (default: `http://127.0.0.1:8016/api`)
- `COLLECTOR_BOOTSTRAP_URL` (optional; e.g. `https://your-domain/api/sync/collector/bootstrap`)
- `COLLECTOR_DEV_LOCAL_MODE` (`true`/`false`, default `true`; set `false` for cloud-only deployments)
- `COLLECTOR_FORCE_PAIRING` (`true`/`false`, default `false`; force fresh pair-code flow)
- `COLLECTOR_BACKEND_TIMEOUT_SEC` (default: `180`; timeout for heartbeat/register/poll calls)
- `COLLECTOR_PUSH_TIMEOUT_SEC` (default: `900`; timeout for XML chunk upload calls)
- `TALLY_HOST` (default: `localhost`)
- `TALLY_PORT` (default: `9000`)
- `AGENT_ID` (default: machine name)
- `AGENT_SHARED_TOKEN` (must match backend token)

## Behavior
- Polls backend for queued agent jobs.
- Supports first-run pairing with a short code shown in collector logs/status.
  If no pair code is shown and log says `Collector already paired`, remove `%LOCALAPPDATA%\Edox\TallyCollector\collector_credentials.json` or set `COLLECTOR_FORCE_PAIRING=true`.
- Pulls vouchers from Tally in 7-day chunks to reduce Tally freeze risk on high volume.
- Pushes in checkpoint batches (250 vouchers).
- Sends heartbeat and updates progress visible in Sync tab and tray window.



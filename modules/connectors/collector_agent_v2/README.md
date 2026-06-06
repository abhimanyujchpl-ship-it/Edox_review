# Tally Collector Agent V2

Local collector that runs on the same PC as Tally, shows a tray icon, and pushes master and voucher batches to the backend.

## Run options
1. Download from Sync tab (`Collector` strategy).
2. If `TallyCollectorV2.exe` exists in `dist`, run `run_collector.bat` to launch the app.
3. Otherwise build from source and run:
   - `powershell -ExecutionPolicy Bypass -File .\build_installer.ps1`
   - run `dist\TallyCollectorV2.exe`

## Build installer EXE
- `build_installer.bat`
- or `powershell -ExecutionPolicy Bypass -File .\build_installer.ps1`

Output: `dist\TallyCollectorV2.exe` (single-file .NET Win-x64 build)

## Config
On first run, the app asks for:
- Backend API URL, for example `http://192.168.10.42:8016/api`
- Tally host, normally `localhost`
- Tally port, normally `9000`

The app saves this locally at `%LOCALAPPDATA%\Edox\TallyCollectorV2\collector_config.json`.

Environment variables can still override saved settings if needed:
- `BACKEND_BASE_URL`
- `COLLECTOR_BOOTSTRAP_URL` (optional; e.g. `https://your-domain/api/sync/collector/bootstrap`)
- `COLLECTOR_DEV_LOCAL_MODE` (`true`/`false`, default `true`; set `false` for cloud-only deployments)
- `COLLECTOR_FORCE_PAIRING` (`true`/`false`, default `false`; force fresh pair-code flow)
- `COLLECTOR_BACKEND_TIMEOUT_SEC` (default: `180`; timeout for heartbeat/register/poll calls)
- `COLLECTOR_PUSH_TIMEOUT_SEC` (default: `900`; timeout for XML chunk upload calls)
- `COLLECTOR_VOUCHER_FETCH_MODE` (default: `legacy`; use built-in Voucher Register for maximum Tally stability. Other values: `legacy_first`, `tdl_first`)
- `TALLY_HOST` (default: `localhost`)
- `TALLY_PORT` (default: `9000`)
- `AGENT_ID` (default: machine name)
- `AGENT_SHARED_TOKEN` (must match backend token)

## Behavior
- Polls backend for queued agent jobs.
- Supports first-run license-level pairing with a short code shown in collector logs/status.
  If no pair code is shown and log says `Collector already paired`, remove `%LOCALAPPDATA%\Edox\TallyCollectorV2\collector_credentials.json` or set `COLLECTOR_FORCE_PAIRING=true`.
- Allows one Collector V2 instance per Windows user session. If it is already running, open it from the taskbar/system tray.
- Shows backend polling diagnostics when no compatible queued job is available.
- Runs a Tally pre-check before each job to verify the exact company/book returns ledgers. Stock and cost-centre visibility checks run when those extraction flags are enabled.
- Pulls masters from Tally for Masters and Full Sync jobs.
- Pulls vouchers from Tally in small chunks to reduce Tally freeze risk on high volume. By default it uses Tally's built-in Voucher Register export because some Tally/Edit Log builds can crash on custom field-heavy Collection exports.
  If Tally rejects `SVCurrentCompany` for Voucher Register, the collector retries using Tally's active company context; keep the same book active in the local Tally session before retrying.
- Master exports ignore Tally `CMPINFO` summary counters when counting records. If the selected company name returns only summary data, the collector retries master exports using Tally's active company context and the backend rejects required master batches that still parse to zero real records.
- Respects backend extraction flags: stock masters/inventory are skipped when stock extraction is disabled, and cost centres are skipped when cost-centre extraction is disabled.
- Sends heartbeat and updates progress visible in Sync tab and tray window.

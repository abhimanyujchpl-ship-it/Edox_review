# Tally Collector Agent

Local collector that runs on the same PC as Tally, shows a tray icon, and pushes voucher batches to the backend.

## Run options
1. Download from Sync tab (`offline_only` strategy).
2. If `TallyCollector.exe` exists in `dist`, run `run_collector.bat` to launch the app.
3. Otherwise install Python deps and run script mode:
   - `pip install -r requirements.txt`
   - `python collector_agent.py`

## Build installer EXE
- `build_installer.bat`
- or `powershell -ExecutionPolicy Bypass -File .\build_installer.ps1`

Output: `dist\TallyCollector.exe`

## Config
Set environment variables if needed:
- `BACKEND_BASE_URL` (default: `http://127.0.0.1:8014/api`)
- `TALLY_HOST` (default: `localhost`)
- `TALLY_PORT` (default: `9000`)
- `AGENT_ID` (default: machine name)
- `AGENT_SHARED_TOKEN` (must match backend token)

## Behavior
- Polls backend for queued agent jobs.
- Pulls vouchers from Tally in 7-day chunks to reduce Tally freeze risk on high volume.
- Pushes in checkpoint batches (250 vouchers).
- Sends heartbeat and updates progress visible in Sync tab and tray window.



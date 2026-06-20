# Non-Code Scan

Date: 2026-06-20

Scope: tracked files outside `dump/`, plus visible root-level generated folders.

## Archived In This Cleanup

- Root and module npm caches moved under `dump/runtime-data/`.
- Playwright MCP local state moved under `dump/runtime-data/playwright-mcp/`.
- Runtime logs moved under `dump/logs/runtime-logs/`.
- Old `References/` projects moved under `dump/reference-projects/`.
- 26AS debug screenshots, HTML snapshots, and JSON debug records moved under `dump/debug/compliance_26AS/`.
- TRACES manual autofill logs moved under `dump/logs/traces/`.
- Legacy Master Admin SQLite snapshots moved under `dump/runtime-data/master-admin-db/`.
- Older Collector V2 publish outputs `win-x64-v4.1` through `win-x64-v4.5` moved under `dump/binaries/collector-agent-v2-publish-archive/`.
- Collector PDB debug symbols moved under `dump/binaries/collector-debug-symbols/`.
- Generated 26AS test `.tmp` files moved under `dump/test-artifacts/compliance_26AS/`.
- Untracked temp run logs, Java/Python comparison outputs, Maven ZIP, root Vite cache, and Playwright test result state were moved into ignored local-only folders under `dump/runtime-data/` and `dump/test-artifacts/`.

## Intentional Non-Code Exceptions Still Outside Dump

These files remain outside `dump/` because they are active assets, delivery artifacts, or dependency manifests:

- `modules/connectors/collector_agent_v2/dotnet/publish/win-x64-v4.6/TallyCollectorV2.exe`
  - Latest Collector V2 executable kept available.
- `modules/connectors/collector_agent/dotnet/publish/win-x64/TallyCollector.exe`
  - Legacy Collector executable kept available for rollback/manual use.
- `modules/connectors/collector_dist/*.zip`
  - Collector download fallback artifacts referenced by the backend/frontend download flow.
- `modules/browser_automation_agent/launcher/payload.zip`
  - Embedded browser automation agent payload referenced by the launcher project.
- `modules/tracker/Sample_DataSet/**/*.xlsx`
  - Tracker sample datasets.
- `Logo/*.png`
  - App logo assets.
- `platform/frontend/public/favicon.ico`
  - Frontend public asset.
- `platform/frontend/public/tds/COA.tdl`
  - Public TDS download asset.
- `requirements.txt` files
  - Dependency manifests, not runtime artifacts.
- `module/compliance_26AS/sample-data/sample-26as-caret-format.txt`
  - Sample parser fixture/data.
- `.runtime/`
  - Active local process PID/log folder. It was left in place because live `node` and `python` processes were using its PID files/logs during the scan.
- `.tmp/apache-maven-3.9.9/`
  - Local Maven toolchain kept because system `mvn` is not installed in this workspace.
- `.tmp/java-current-db-start.*.log`
  - Active Java backend logs currently locked by a running process. These can be moved after stopping the backend.
- `.vscode/settings.json`
  - Workspace editor configuration.

## Follow-Up Candidates

- After Collector packaging is finalized, decide whether old publish EXEs should be removed from Git entirely and delivered only as release artifacts.
- After Java production cutover and rollback-window closure, `platform/backend` can be archived or removed by a separate approved cleanup.

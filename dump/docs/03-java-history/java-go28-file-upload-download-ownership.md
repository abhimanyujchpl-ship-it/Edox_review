# Go 28 - File Upload/Download Ownership

Date: 2026-06-20

Status: `Completed - Java file response and storage hardening`

## Scope

Go28 verifies and hardens how the Java backend handles file upload roots, generated exports, attachment downloads, filenames, content types, and missing-file behavior.

## Java File Roots

Configured in `platform/java-backend/src/main/resources/application.yml`:

- `EDOX_UPLOAD_ROOT` -> `edox.files.upload-root`
- `EDOX_EXPORT_ROOT` -> `edox.files.export-root`
- `EDOX_DOWNLOAD_ROOT` -> `edox.files.download-root`
- `EDOX_MAX_FILE_SIZE` -> Spring multipart max file size, default `50MB`
- `EDOX_MAX_REQUEST_SIZE` -> Spring multipart max request size, default `60MB`

If a root is not configured, Java falls back to the local temp area:

- `%TEMP%\edox-java-files\uploads`
- `%TEMP%\edox-java-files\exports`
- `%TEMP%\edox-java-files\downloads`

Production should set explicit roots instead of relying on temp defaults.

## Ownership Matrix

| Area | Java behavior | Production note |
| --- | --- | --- |
| Team attachments | Stored through `FileStorageService` under the configured upload root; metadata lives in `team_attachments`; download resolves only inside configured roots. | Java owns the shared attachment storage path and download response. |
| Reports/CSV/PDF exports | Generated in memory through `ReportExportService`; no developer path dependency. | Suitable for production, subject to normal request-size/performance checks. |
| 26AS | Upload parsing and exports are Java-owned; current state-backed files are held in `compliance_26as_state` through Flyway `V7`. | Larger real-file UAT remains part of Go31 module UAT. |
| GST Portal | JSON upload, payment attachments, templates, CSV exports, and state-backed downloads are Java-owned via `gst_portal_state`/state tables. | Browser/portal automation remains outside Java; Java owns file response contracts. |
| Compliance GST | Multipart imports, portal cloud-file handoff, exports, and upload downloads are Java-owned through the Compliance GST controller/service and Flyway `V6`. | Real GST sample-file UAT remains part of Go31 module UAT. |
| External Connectors and Compliance TDS | Download/export responses are Java-owned through `ConnectorTdsStateService` and Flyway `V9` state. | Browser/TRACES automation remains outside Java; Java owns response and state contracts. |
| Workstation/Collector agent | Agent/collector downloads are Java-owned boundary responses through workstation controllers. | The executable itself remains external/Python-based by design. |
| Payroll | Current Java Payroll exports return structured API payloads rather than persisted files. | Payroll file imports/exports should be included in Go31 UAT and Go34 deployment runbook if production needs binary outputs. |
| Finance/Books/Debtors | Current Java paths use shell/import response payloads plus generated exports. | Full business-file UAT remains Go31, especially finance/reporting upload workflows. |

## Hardening Added

Added:

- `platform/java-backend/src/main/java/com/jnb/edox/files/FileResponseSupport.java`
- `platform/java-backend/scripts/check_file_storage_roots.ps1`

Updated download responses to use a shared safe helper in:

- `ExternalConnectorsController`
- `ComplianceTdsController`
- `GstPortalController`
- `Form26asController`
- `TeamAttachmentService`
- `ReportExportService`

The helper:

- sanitizes path separators, quotes, CR/LF, nulls, and unsupported filename characters
- uses Spring `ContentDisposition` for attachment headers
- falls back to `application/octet-stream` when a content type is blank or invalid

Also updated `FileStorageService` to report the actual configured upload limit instead of a hardcoded `10MB` message.

## Verification

Commands:

```powershell
$null = [scriptblock]::Create((Get-Content platform/java-backend/scripts/check_file_storage_roots.ps1 -Raw))

powershell -ExecutionPolicy Bypass -File .\scripts\check_file_storage_roots.ps1

rg -n "attachment; filename" platform/java-backend/src/main/java -g "*.java"

..\..\.tmp\apache-maven-3.9.9\bin\mvn.cmd test
```

Observed local result:

- Storage root script parser: `parser-ok`
- Storage root writability: `passed`
- Local writable roots:
  - upload root: `%TEMP%\edox-java-files\uploads`
  - export root: `%TEMP%\edox-java-files\exports`
  - download root: `%TEMP%\edox-java-files\downloads`
- Raw `attachment; filename` source scan: `no-raw-content-disposition-filename`
- Maven: `79` tests, `0` failures, `0` errors

## Remaining UAT

Go28 hardens the Java file platform and verifies code-level ownership. It does not replace Go31 business UAT with real user files. Go31 should still run representative real files for:

- 26AS uploads/downloads
- GST Portal attachments/downloads
- Compliance GST imports/exports
- TRACES/External Connectors downloads
- Payroll import/export flows
- Finance/Books/Debtors uploads and exports

# TDS Filing Submodule (24Q / 26Q) Requirement-to-Implementation Map

This document maps the implemented TDS Filing submodule under `TDS -> Filing`.

## 1) Screen-Wise Requirements

- Filing Dashboard
  - Filing status badge (`Draft`, `Validated`, `FVU generated`, etc.)
  - KPI cards and filing progress tracker
  - Entity count cards
  - Correction history timeline snapshot

- Filing Setup
  - Create/save filing setup by FY, quarter, form type, return type
  - Resume/select filing draft
  - Status update controls
  - Setup registry with archive action

- Deductor Master
  - CRUD screen via generic entity manager
  - Search/filter/status view
  - Excel template download, upload preview, row-wise errors, commit
  - Excel/PDF export

- Form 24Q Screens
  - Employee Master
  - Salary Details
  - Investment Declarations
  - Tax Computations

- Form 26Q Screens
  - Vendor Master
  - Deductee Transactions
  - Lower Deduction Certificates

- Challan & Allocation Screens
  - Challans
  - Challan Allocations

- Validation Screen
  - Run validation
  - Error list with row key + field + code + message
  - Resolve selected errors
  - Export errors (Excel/PDF/CSV)

- Return/FVU Screen
  - Auto compute
  - Generate return file
  - List/download return versions
  - Generate FVU file
  - FVU error grid and file download

- Correction/Revised Return Screen
  - Correction setup with token references
  - Consolidated import
  - Justification import
  - Difference comparison
  - Generate correction package
  - Timeline with version history

- Form 16 / Form 16A Screen
  - Bulk generate and list generated certificate records

- Reports Screen
  - Generate report snapshot
  - List snapshots
  - Export Excel/PDF/CSV

- Requirement Coverage Screen
  - Validation rules list
  - Edge cases list
  - 24Q workflow
  - 26Q workflow

## 2) Entity-Wise Save/Load/Import/Export Behavior

All major filing entities support:

- Save (single row)
- Load/list (paged)
- Update (via save on existing record key)
- Delete (soft delete)
- Search (payload text search)
- Filter (status)
- Download blank/sample templates (where schema exists)
- Upload Excel with preview
- Row-wise error display on preview
- Commit valid rows to DB
- Export saved data to Excel/CSV/PDF
- Audit trail and import/export history

Primary entities implemented in CRUD/import/export:
- deductors
- employees
- salary_details
- investment_declarations
- tax_computations
- vendors
- deductee_transactions
- challans
- challan_allocations
- lower_deduction_certificates
- correction_returns
- consolidated_files
- justification_reports

## 3) Excel Template List

Implemented template endpoints for:
- deductors
- employees
- salary_details
- investment_declarations
- tax_computations
- vendors
- deductee_transactions
- challans
- challan_allocations
- lower_deduction_certificates
- correction_returns
- consolidated_files
- justification_reports

Each supports:
- Blank template
- Sample template

## 4) Backend Functional Requirement List

Implemented backend features under `/api/compliance/tds/filing`:

- Manifest/config APIs
- Filing setup CRUD and status workflow
- Generic entity CRUD with versioning
- Excel preview + commit import pipeline
- Export APIs (Excel/CSV/PDF)
- Auto tax/TDS compute (24Q/26Q)
- Validation engine (entity + cross-entity checks)
- Validation error store, resolve, export
- Return generation with blocking-validation guard
- FVU generation with error capture and versioning
- Correction setup + consolidated/justification import
- Difference comparison engine
- Correction package generation
- Form16/Form16A generation records
- Report snapshot generation and export
- Import/export/status/audit history APIs
- Filing dashboard aggregation API

## 5) Database Entity List

Implemented DB tables:

- tds_filing_setups
- tds_filing_deductors
- tds_filing_employees
- tds_filing_salary_details
- tds_filing_investment_declarations
- tds_filing_tax_computations
- tds_filing_vendors
- tds_filing_deductee_transactions
- tds_filing_challans
- tds_filing_challan_allocations
- tds_filing_lower_deduction_certificates
- tds_filing_validation_errors
- tds_filing_return_files
- tds_filing_fvu_files
- tds_filing_fvu_error_reports
- tds_filing_correction_returns
- tds_filing_consolidated_files
- tds_filing_justification_reports
- tds_filing_correction_versions
- tds_filing_form16_records
- tds_filing_form16a_records
- tds_filing_report_snapshots
- tds_filing_import_history
- tds_filing_export_history
- tds_filing_status_history
- tds_filing_audit_logs

## 6) Validation Rules

Implemented validation categories:

- TAN format validation
- PAN format validation
- Mandatory field checks
- Date format and date sequence checks
- Duplicate unique key checks (upload + DB)
- Negative amount checks
- Challan total mismatch checks
- Challan over-utilization checks
- Missing salary details for employee
- Q4 24Q Annexure II presence check
- Missing transaction details for 26Q
- Vendor mapping consistency
- Expired lower deduction certificate check
- FVU checks: missing section, invalid rate, missing PAN, negative TDS

## 7) Return Generation Logic

Implemented logic:

- Return generation blocked if unresolved blocking validation errors exist
- Return text file includes:
  - Header with form/FY/quarter/version
  - Setup segment
  - Entity-wise sections + serialized row payloads
  - Trailer
- Version incrementing for each generated return
- Generated return metadata persisted
- Download endpoint available

## 8) FVU Generation Requirement

Implemented logic:

- Uses latest or selected return file
- Runs FVU checks against transaction data
- Saves row-wise FVU errors
- Generates versioned `.fvu` content
- Marks status `ready` when errors=0 else `error`
- Stores FVU file metadata + downloadable content

## 9) Correction/Revised Return Workflow

Implemented flow:

- Correction setup with original/previous token
- Enforces previous token requirement
- Consolidated import
- Justification import
- Difference comparison (`original vs current`)
- Correction validation before package generation
- Correction return generation
- Correction FVU generation
- Correction version snapshoting
- Correction timeline with version history

## 10) Reports List

Supported report types include:

- deductor_summary
- employee_tds_report
- salary_computation_report
- vendor_tds_report
- transaction_report
- challan_register
- challan_utilization_report
- section_wise_summary
- quarter_wise_summary
- short_deduction_report
- late_deduction_report
- late_payment_report
- interest_report
- late_fee_report
- validation_error_report
- return_generation_history
- fvu_error_report
- filing_status_report
- correction_history_report
- form16_report
- form16a_report

## 11) Complete 24Q Workflow

- Deductor setup
- Filing setup
- Employee master
- Salary details
- Investment declarations
- Auto tax computation
- Challan management
- Challan allocation
- Validation
- Return generation
- FVU generation
- Status update
- Form 16 generation

## 12) Complete 26Q Workflow

- Deductor setup
- Filing setup
- Vendor master
- Transaction entry
- Auto TDS computation
- Challan management
- Challan allocation
- Validation
- Return generation
- FVU generation
- Status update
- Form 16A generation

## 13) Edge Cases

Configured and surfaced in manifest/UI:

- Invalid/missing PAN, invalid TAN
- Duplicate employee/vendor/challan
- Challan over-utilization
- Short deduction/late deduction/late payment markers
- Wrong section/rate
- Lower deduction cert expiry
- 206AA/206AB handling in 26Q compute
- Q4 Annexure II missing
- Negative/zero value handling
- Nil/correction return scenarios
- Excel format mismatch and row-level import errors
- FVU validation failure
- Duplicate correction control and token dependency

## 14) UI/UX Layout Requirements

Implemented UX characteristics:

- Dashboard-led workflow with linear soft-gradient modern styling
- Responsive layout with fluid grid behavior
- Animated panels and tab transitions
- Status badges and progress tracker
- Card-based sectioning and table panels
- Inline error/success/info alerts
- Loading and empty states
- Confirmation dialogs for destructive actions
- Excel upload preview and row-wise error table
- Correction timeline and version summary

## 15) Separate File / Module Structure

Implemented separated structure:

- Backend
  - `modules/Compliance_TDS/backend/filing/constants.py`
  - `modules/Compliance_TDS/backend/filing/models.py`
  - `modules/Compliance_TDS/backend/filing/schemas.py`
  - `modules/Compliance_TDS/backend/filing/validators.py`
  - `modules/Compliance_TDS/backend/filing/excel.py`
  - `modules/Compliance_TDS/backend/filing/services.py`
  - `modules/Compliance_TDS/backend/filing/router.py`

- Frontend
  - `modules/Compliance_TDS/frontend/filing/types.ts`
  - `modules/Compliance_TDS/frontend/filing/constants.ts`
  - `modules/Compliance_TDS/frontend/filing/api.ts`
  - `modules/Compliance_TDS/frontend/filing/utils.ts`
  - `modules/Compliance_TDS/frontend/filing/tds-filing.css`
  - `modules/Compliance_TDS/frontend/filing/TdsFilingWorkspace.tsx`
  - `modules/Compliance_TDS/frontend/filing/components/*`

- Integration
  - `platform/backend/app/modules/compliance/api/tds_bridge.py`
  - `modules/Compliance_TDS/frontend/pages/TdsFilingPage.tsx`


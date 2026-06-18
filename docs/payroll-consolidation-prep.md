# Payroll Consolidation Prep

This document tracks the Payroll move into the single platform backend after Tracker.

## Current Runtime Shape

| Layer | Current location | Contract |
| --- | --- | --- |
| Frontend route | `platform/frontend/src/modules/PayRoll/*` | Browser routes stay under `/module/payroll/*`. |
| Platform API | `platform/backend/app/api/payroll.py` | Public API stays under `/api/payroll/*`. |
| Native platform routes | `platform/backend/app/api/payroll.py` | Shell/access routes, `business-settings/company-details`, `business-settings/payout-date`, business-settings master/user routes, salary-structure setup routes, salary-assignment routes, employee-management master routes, leave-management master routes, leave dashboard/balances/ledger, leave applications, attendance-management master routes, attendance operation reads, attendance record mutations, attendance bulk-import batch mutations, attendance approval-request mutations, self check-in/out, voucher approvals, self-service approval routes, payout batch reads, payout creation from salary advice, payout approve/hold/release mutations, payout payment recording, payout operation forms, salary-advice draft workflow, salary processing settings, monthly-processing read/export/mutation routes, and payroll generation/regeneration are served without starting the Node sidecar. |
| Internal sidecar | `modules/PayRoll/backend/src/server.js` | Remaining Payroll business routes are still proxied through the platform backend to the localhost-only Node service. |
| Auth boundary | Platform permission dependency plus Payroll access context | Platform validates module access and entity access before forwarding requests with a gateway token. |

## Route Inventory

All public routes remain under `/api/payroll/*`.

| Route group | Current owner | Notes |
| --- | --- | --- |
| `/health`, `/menu`, `/overview` | Platform-native | Low-risk shell routes moved first. |
| `/entities` | Platform-native | Lists Payroll entity options from platform company records and Payroll user scope. |
| `/access-context`, `/leave-approvers` | Platform-native | Depends on Payroll user mapping and entity-scoped access-control data in `payroll_master_records`. |
| `/business-settings/company-details`, `/business-settings/company-details/:id`, `/business-settings/company-details/logo` | Platform-native | Company details read/save/update and placeholder logo response. |
| `/business-settings/payout-date`, `/business-settings/payout-date/:id` | Platform-native | Payout date settings read/save/update. |
| `/business-settings/compliance-details`, `/business-settings/organization-units`, `/business-settings/roles`, `/business-settings/departments`, `/business-settings/designations`, `/business-settings/function-roles` | Platform-native | Simple `payroll_master_records` setup masters, including default Payroll role seeding and designation department validation. |
| `/business-settings/users` | Platform-native | Payroll user mapping, employee link sync, entity/department access validation, and business-user assignment sync. |
| `/business-settings/salary-structures*` | Platform-native | Salary structure lifecycle, full-structure component replacement, component shortcut actions, duplicate, import/export/preview, statutory-rule persistence, status, default, and soft delete. |
| `/business-settings/salary-assignments*` | Platform-native | Employee salary assignment options, list/detail, create/update/delete, import, export, duplicate-period validation, and payroll-processing delete guard. |
| `/employee-management/employees`, `/employee-management/tds`, `/employee-management/asset-master`, `/employee-management/document-master`, `/employee-management/policies` | Platform-native | Generic Employee Management masters backed by `payroll_master_records`, including employee normalization, duplicate-email validation, status, and soft delete. |
| `/leave-management/leave-templates`, `/leave-management/general-settings`, `/leave-management/holiday-settings`, `/leave-management/leave-types`, `/leave-management/weekly-off-rules`, `/leave-management/employee-categories`, `/leave-management/states` | Platform-native | Generic Leave Management masters backed by `payroll_master_records`, including singleton settings and default seeds for weekly off rules, employee categories, and states. |
| `/leave-dashboard`, `/leave-balances`, `/leave-ledger` | Platform-native | Leave dashboard and balance/ledger reads backed by `payroll_leave_balances` and `payroll_leave_ledger`, including on-read recalculation from active leave types, employee setup, holidays, and leave applications. |
| `/leave-applications*` | Platform-native | Leave application list/detail/create/update/status/delete backed by `payroll_leave_applications`, including self-service employee scoping, assigned-approver status rules, leave-balance sync, and approved-leave attendance sync. |
| `/attendance-management/devices`, `/attendance-management/general-settings`, `/attendance-management/shifts`, `/attendance-management/employee-shift-mappings`, `/attendance-management/user-shift-specific-settings`, `/attendance-management/geofence-settings`, `/attendance-management/ot-rules`, `/attendance-management/rosters`, `/attendance-management/attendance-color-settings` | Platform-native | Generic Attendance Management masters backed by `payroll_master_records`, including singleton settings, shift time validation, and active employee-shift overlap validation. |
| `/attendance`, `/attendance/:id`, `/attendance/daily*`, `/attendance/checkins*` | Platform-native | Attendance record list/detail/create/update/status/delete backed by `payroll_attendance_records`, including duplicate detection and typed attendance column sync. |
| `/attendance/reprocess*`, `/attendance/advanced-shifts*` | Platform-native | Attendance approval-request list/detail/create/update/status/delete backed by `payroll_approval_requests`; mutations are Payroll-admin only. |
| `/attendance/bulk-import`, `/attendance/bulk-import/:id`, `/attendance/bulk-import/:id/status` | Platform-native | Attendance import batch history, create, update, and status updates backed by `payroll_attendance_import_batches`; mutations are Payroll-admin only. |
| `/checkin/self`, `/checkout/self` | Platform-native | Payroll user self-service check-in/out backed by `payroll_attendance_records`; normal Payroll users can write only their mapped employee's self-check row. |
| `/approvals/vouchers*` | Platform-native | Voucher approval list/detail/create/update/status/delete backed by `payroll_vouchers`; admin-only, with payroll-month validation. |
| `/approvals/reimbursements*`, `/approvals/missed-punch*`, `/approvals/comp-off-request*`, `/approvals/wfh-approval*` | Platform-native | Self-service approval list/detail/create/update/status/delete backed by `payroll_reimbursements`, `payroll_missed_punch_requests`, `payroll_comp_off_requests`, and `payroll_wfh_requests`; normal Payroll users are scoped to their mapped employee, can self-create/update pending requests, and can cancel pending requests. Approved missed-punch and WFH requests sync attendance records. |
| `/payouts`, `/payouts/create-from-salary-advice`, `/payouts/:id/approve`, `/payouts/:id/hold`, `/payouts/:id/release-hold`, `/payouts/:id/record-payment` | Platform-native | Payout batch list, creation from locked salary advice, active-batch line reads, approve, hold, release-hold, and payment-record mutations backed by `payroll_salary_advice_batches`, `payroll_salary_advice_lines`, `payroll_payout_batches`, `payroll_payout_lines`, and `payroll_payment_records`; admin-only. |
| `/advances-loans*`, `/payouts/reimbursements*` | Platform-native | Payout operation list/detail/create/update/status/delete backed by `payroll_employee_loans_advances` and `payroll_reimbursements`; admin-only, with amount/date/month/status validation. |
| `/salary-advice/processing-settings` | Platform-native | Payroll processing settings read/save backed by a `payroll_master_records` singleton row with record code `DEFAULT`; admin-only, with LOP basis validation and missed-punch treatment defaults. |
| `/salary-advice/generate-payroll`, `/salary-advice/regenerate-payroll`, `/salary-advice/monthly-processing`, `/salary-advice/monthly-processing/export`, `/salary-advice/monthly-processing/:id`, `/salary-advice/monthly-processing/:id/payment-status` | Platform-native | Monthly payroll generation/regeneration plus stored monthly payroll processing list/detail/export/edit/payment-status/delete backed by salary assignments, salary components, attendance records, loans/advances, `payroll_monthly_processing`, and `payroll_processing_audit_logs`, including filters, settings envelope, salary-register export shape, stored-row recalculation, audit writes, and pending-row delete guard; admin-only. |
| `/salary-advice`, `/salary-advice/generate-draft`, `/salary-advice/:id/save-draft`, `/salary-advice/:id/lock-draft` | Platform-native | Draft salary-advice batch list, draft generation from active employees, editable placeholder save, and lock-for-review workflow backed by `payroll_salary_advice_batches` and `payroll_salary_advice_lines`; admin-only. |
| Other `/business-settings/*` | Node sidecar through platform proxy | Remaining business settings workflows outside salary setup. |
| Other `/employee-management/*` | Node sidecar through platform proxy | Future Employee Management routes outside the current master setup pages, if added. |
| Other `/leave-management/*` | Node sidecar through platform proxy | Future Leave Management routes outside the current master setup pages, if added. |
| Other `/attendance-management/*` | Node sidecar through platform proxy | Remaining attendance side-effect engines not yet ported into platform-native routes. |
| `/salary-advice/monthly-processing/import` | Node sidecar through platform proxy | Monthly payroll import preview/commit remains sidecar-owned. |
| `/reports/*`, `/notifications/*`, `/tickets/*` | Node sidecar through platform proxy | Output/reporting and support workflows. |

## Database Ownership Inventory

Payroll schema is currently created by `ensurePayrollSchema()` in `modules/PayRoll/backend/src/config/schema.js`. These groups must become Flyway migrations before Java ownership:

| Group | Tables |
| --- | --- |
| Business settings | `payroll_company_details`, `payroll_payout_settings`, `payroll_salary_structures`, `payroll_salary_components`, `payroll_salary_statutory_rules`, `payroll_salary_import_logs`, `payroll_employee_salary_assignments` |
| Generic masters | `payroll_master_records` |
| Operations | `payroll_attendance_records`, `payroll_leave_applications`, `payroll_approval_requests`, `payroll_vouchers`, `payroll_reimbursements`, `payroll_missed_punch_requests`, `payroll_comp_off_requests`, `payroll_wfh_requests`, `payroll_employee_loans_advances` |
| Attendance and salary processing | `payroll_attendance_import_batches`, `payroll_salary_advice_batches`, `payroll_salary_advice_lines`, `payroll_monthly_processing`, `payroll_processing_audit_logs` |
| Payouts and outputs | `payroll_payout_batches`, `payroll_payout_lines`, `payroll_payment_records`, `payroll_report_exports`, `payroll_notifications`, `payroll_tickets`, `payroll_ticket_comments` |
| Leave ledger | `payroll_leave_balances`, `payroll_leave_ledger` |

## Migration Sequence

1. Keep `/api/payroll/*` as the public contract.
2. Keep the Node sidecar localhost-only and gateway-token protected while business routes are still proxied.
3. Move shell/read-only routes first. Completed for `health`, `menu`, `overview`, `access-context`, and `leave-approvers`.
4. Move low-risk business-settings routes before generic masters. Completed for company details and payout-date settings.
5. Move simple `payroll_master_records` business-settings masters. Completed for compliance details, organization units, roles, departments, designations, and function roles.
6. Add behavior tests before each route group moves into `platform/backend`.
7. Move Payroll users separately because they synchronize employee links and business user assignments. Completed.
8. Move salary setup and processing route groups after the low-risk masters. Completed for salary-structure setup and employee salary assignments.
9. Move Employee Management master setup pages backed by `payroll_master_records`. Completed for employees, TDS, asset master, document master, and policies.
10. Move Leave Management master setup pages backed by `payroll_master_records`. Completed for leave templates, general settings, holidays, leave types, weekly off rules, employee categories, and states.
11. Move Attendance Management master setup pages backed by `payroll_master_records`. Completed for devices, general settings, shifts, employee shift mappings, user shift-specific settings, geofence settings, OT rules, rosters, and attendance color settings.
12. Move attendance operation read/list/detail routes. Completed for attendance, daily attendance, checkins, reprocess requests, advanced shifts, and bulk import batch history.
13. Move attendance bulk-import batch mutations. Completed for create, update, and status transitions.
14. Move attendance approval-request mutations. Completed for reprocess and advanced-shift create, update, status, and delete.
15. Move attendance record mutations. Completed for attendance, daily attendance, and checkin create, update, status, and delete with duplicate detection and typed-column sync.
16. Move self check-in/out. Completed for mapped Payroll user check-in, duplicate self-check prevention, checkout, and self-service employee validation.
17. Move leave dashboard, balances, and ledger reads. Completed with native leave-balance recalculation and mapped-employee scoping.
18. Move leave application workflow. Completed for list/detail/create/update/status/delete, assigned approver rules, balance sync, and approved-leave attendance sync.
19. Move self-service approval workflow. Completed for reimbursements, missed punch, comp-off, and WFH list/detail/create/update/status/delete with mapped-employee scoping, missed-punch remark validation, and approved missed-punch/WFH attendance sync.
20. Move voucher approval workflow. Completed for admin-only voucher list/detail/create/update/status/delete with payroll-month validation.
21. Move payout batch reads. Completed for admin-only payout batch list and active-batch lines.
22. Move payout approve/hold/release mutations. Completed for admin-only batch approval, line/batch hold, release-hold, and batch summary recalculation.
23. Move payout payment recording. Completed for admin-only payment validation, eligible-line payment updates, payment record inserts, and batch summary recalculation.
24. Move payout creation from salary advice. Completed for admin-only locked salary-advice validation, draft payout batch insert, payout line creation, and active-batch response.
25. Move payout operation forms. Completed for admin-only advances/loans and payout reimbursement list/detail/create/update/status/delete with validation.
26. Move salary-advice draft workflow. Completed for admin-only batch list, draft generation, editable placeholder save, and lock-for-review backed by salary-advice batch/line tables.
27. Move salary processing settings. Completed for admin-only read/save of the `payroll_processing_settings` singleton with LOP basis validation and missed-punch defaults.
28. Move monthly-processing read/export routes. Completed for admin-only stored-row list, detail, export, filters, settings envelope, and stored salary-register recalculation.
29. Move monthly-processing row mutations. Completed for admin-only row edit, payment-status update, pending-row delete, recalculation, and audit-log inserts.
30. Move payroll generation/regeneration. Completed for admin-only settings persistence, active assignment/component loading, monthly recovery, native attendance defaults, non-processed upsert, processed-row skip reporting, and audit-log inserts.
31. Draft Payroll Flyway migrations only after the route/table inventory is stable.
32. Remove Payroll sidecar startup from `platform/backend` after all proxied routes are replaced.

## Behavior Lock Coverage

| Coverage | Test |
| --- | --- |
| Platform-native Payroll shell routes, access context, leave approver filtering, company details, payout-date settings, business-settings masters/users, salary setup, employee-management masters, leave-management masters, leave dashboard/balances/ledger, leave applications, attendance-management masters, attendance operation reads, attendance record mutations, attendance bulk-import mutations, attendance approval-request mutations, self check-in/out, voucher approvals, self-service approvals, payout batch reads, payout creation from salary advice, payout approve/hold/release mutations, payout payment recording, payout operation forms, salary-advice draft workflow, salary processing settings, monthly-processing reads/export/mutations, payroll generation/regeneration, validation, sync behavior, and entity/access denial | `platform/backend/tests/test_payroll_native_routes.py` |
| Browser/platform boundary and direct sidecar gateway-token protection | `platform/frontend/tests/edox-jw-payroll-proxy.smoke.spec.ts` |

## Open Checks Before Native Business Routes

- Confirm whether Payroll `entity_id` should always use platform `Company.id`.
- Inventory heavyweight attendance auto-completion/reconciliation behavior before moving those workflows.
- Decide Payroll Flyway baseline strategy after Tracker DB validation is complete.

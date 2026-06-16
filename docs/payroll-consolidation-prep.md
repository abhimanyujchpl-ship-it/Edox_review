# Payroll Consolidation Prep

This document tracks the Payroll move into the single platform backend after Tracker.

## Current Runtime Shape

| Layer | Current location | Contract |
| --- | --- | --- |
| Frontend route | `platform/frontend/src/modules/PayRoll/*` | Browser routes stay under `/module/payroll/*`. |
| Platform API | `platform/backend/app/api/payroll.py` | Public API stays under `/api/payroll/*`. |
| Native platform routes | `platform/backend/app/api/payroll.py` | Shell/access routes, `business-settings/company-details`, `business-settings/payout-date`, business-settings master/user routes, and core salary-structure setup routes are served without starting the Node sidecar. |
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
| `/business-settings/salary-structures`, `/business-settings/salary-structures/:id`, `/business-settings/salary-structures/:id/save-draft`, `/business-settings/salary-structures/:id/mark-completed`, `/business-settings/salary-structures/:id/set-default`, `/business-settings/salary-structures/:id/status` | Platform-native | Core salary structure setup lifecycle, full-structure component replacement, statutory-rule persistence, status, default, and soft delete. |
| Other `/business-settings/*` | Node sidecar through platform proxy | Salary structure import/export/preview, component shortcut actions, salary assignments, and related salary setup workflows. |
| `/employee-management/*` | Node sidecar through platform proxy | Generic master records for employees and employee-related masters. |
| `/leave-management/*`, `/leave-dashboard`, `/leave-balances/*` | Node sidecar through platform proxy | Leave masters, applications, balances, and ledger. |
| `/attendance-management/*`, `/attendance/*`, `/checkin/self`, `/checkout/self` | Node sidecar through platform proxy | Attendance masters, attendance operations, imports, and self check-in/out. |
| `/approvals/*` | Node sidecar through platform proxy | Voucher, reimbursement, missed-punch, comp-off, and WFH approvals. |
| `/payouts/*` | Node sidecar through platform proxy | Payout batches, payout lines, and payment records. |
| `/salary-advice/*` | Node sidecar through platform proxy | Salary advice and monthly payroll processing. |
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
8. Move salary setup and processing route groups after the low-risk masters. Started with core salary-structure setup routes.
9. Draft Payroll Flyway migrations only after the route/table inventory is stable.
10. Remove Payroll sidecar startup from `platform/backend` after all proxied routes are replaced.

## Behavior Lock Coverage

| Coverage | Test |
| --- | --- |
| Platform-native Payroll shell routes, access context, leave approver filtering, company details, payout-date settings, business-settings masters/users, salary-structure core setup, validation, sync behavior, and entity/access denial | `platform/backend/tests/test_payroll_native_routes.py` |
| Browser/platform boundary and direct sidecar gateway-token protection | `platform/frontend/tests/edox-jw-payroll-proxy.smoke.spec.ts` |

## Open Checks Before Native Business Routes

- Confirm whether Payroll `entity_id` should always use platform `Company.id`.
- Inventory required seed/default master records before moving employee, leave, and attendance master setup routes.
- Decide Payroll Flyway baseline strategy after Tracker DB validation is complete.

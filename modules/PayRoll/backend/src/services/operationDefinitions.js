const approvalStatuses = ["draft", "pending", "approved", "rejected", "send_back", "cancelled"];
const attendanceStatuses = [
  "present",
  "absent",
  "half_day",
  "leave",
  "weekly_off",
  "holiday",
  "lop",
  "late",
  "missed_punch",
  "wfh"
];

export const ATTENDANCE_OPERATION_DEFINITIONS = [
  {
    route: "/",
    tableName: "payroll_attendance_records",
    label: "Attendance",
    defaultStatus: "present",
    allowedStatuses: attendanceStatuses,
    employeeRequired: true,
    payrollMonthRequired: true,
    operationDateField: "attendance_date",
    operationKeyField: "attendance_key",
    requiredFields: ["payroll_month", "employee_name", "attendance_date", "status"]
  },
  {
    route: "/daily",
    tableName: "payroll_attendance_records",
    label: "Daily Attendance",
    defaultStatus: "present",
    allowedStatuses: attendanceStatuses,
    employeeRequired: true,
    operationDateField: "attendance_date",
    operationKeyField: "daily_attendance_key",
    requiredFields: ["employee_name", "attendance_date", "status"]
  },
  {
    route: "/checkins",
    tableName: "payroll_attendance_records",
    label: "Checkin",
    defaultStatus: "checked_in",
    allowedStatuses: ["checked_in", "checked_out", "pending", "cancelled"],
    employeeRequired: true,
    operationDateField: "check_date",
    operationKeyField: "checkin_key",
    requiredFields: ["employee_name", "action_type", "check_date", "check_time"]
  },
  {
    route: "/reprocess",
    tableName: "payroll_approval_requests",
    label: "Attendance Re-process",
    defaultStatus: "draft",
    allowedStatuses: ["draft", "processed", "locked", "cancelled"],
    operationKeyField: "reprocess_code",
    requiredFields: ["from_date", "to_date"]
  },
  {
    route: "/advanced-shifts",
    tableName: "payroll_approval_requests",
    label: "Advanced Shift Management",
    defaultStatus: "pending",
    allowedStatuses: approvalStatuses,
    employeeRequired: true,
    operationKeyField: "shift_request_code",
    requiredFields: ["employee_name", "request_type", "effective_from", "status"]
  }
];

export const LEAVE_OPERATION_DEFINITIONS = [
  {
    route: "/",
    tableName: "payroll_leave_applications",
    label: "Leave Application",
    defaultStatus: "pending",
    allowedStatuses: ["pending", "approved", "rejected", "cancelled", "send_back"],
    employeeRequired: true,
    operationDateField: "from_date",
    operationKeyField: "leave_request_code",
    requiredFields: ["employee_name", "reporting_to", "leave_type", "from_date", "to_date", "reason"]
  }
];

export const APPROVAL_OPERATION_DEFINITIONS = [
  {
    route: "/vouchers",
    tableName: "payroll_vouchers",
    label: "Voucher",
    defaultStatus: "pending",
    allowedStatuses: approvalStatuses,
    employeeRequired: true,
    payrollMonthRequired: true,
    amountField: "amount",
    operationKeyField: "voucher_code",
    requiredFields: ["employee_name", "voucher_type", "head", "amount", "payroll_month", "status"]
  },
  {
    route: "/reimbursements",
    tableName: "payroll_reimbursements",
    label: "Reimbursement",
    defaultStatus: "pending",
    allowedStatuses: [...approvalStatuses, "ready_for_payout"],
    employeeRequired: true,
    amountField: "amount",
    operationDateField: "claim_date",
    operationKeyField: "claim_code",
    requiredFields: ["employee_name", "expense_type", "claim_date", "amount", "status"]
  },
  {
    route: "/missed-punch",
    tableName: "payroll_missed_punch_requests",
    label: "Missed Punch",
    defaultStatus: "pending",
    allowedStatuses: approvalStatuses,
    employeeRequired: true,
    operationDateField: "punch_date",
    operationKeyField: "missed_punch_code",
    requiredFields: ["employee_name", "punch_date", "reason", "status"]
  },
  {
    route: "/comp-off-request",
    tableName: "payroll_comp_off_requests",
    label: "Comp-off Request",
    defaultStatus: "pending",
    allowedStatuses: approvalStatuses,
    employeeRequired: true,
    operationDateField: "worked_date",
    operationKeyField: "comp_off_code",
    requiredFields: ["employee_name", "worked_date", "requested_comp_off_date", "reason", "status"]
  },
  {
    route: "/wfh-approval",
    tableName: "payroll_wfh_requests",
    label: "WFH Approval",
    defaultStatus: "pending",
    allowedStatuses: approvalStatuses,
    employeeRequired: true,
    operationDateField: "from_date",
    operationKeyField: "wfh_request_code",
    requiredFields: ["employee_name", "from_date", "to_date", "reason", "status"]
  }
];

export const PAYOUT_OPERATION_DEFINITIONS = [
  {
    route: "/advances-loans",
    tableName: "payroll_employee_loans_advances",
    label: "Advances and Loans",
    defaultStatus: "pending_disbursement",
    allowedStatuses: ["pending_disbursement", "disbursed", "recovery_in_progress", "closed", "cancelled", ...approvalStatuses],
    employeeRequired: true,
    amountField: "amount",
    operationDateField: "requested_date",
    operationKeyField: "request_code",
    requiredFields: ["employee_name", "request_type", "amount", "requested_date", "repayment_start_month", "installments", "status"]
  },
  {
    route: "/payouts/reimbursements",
    tableName: "payroll_reimbursements",
    label: "Payout Reimbursement",
    defaultStatus: "pending_payment",
    allowedStatuses: [...approvalStatuses, "ready_for_payout", "pending_payment", "paid", "held"],
    employeeRequired: true,
    amountField: "approved_amount",
    operationDateField: "claim_date",
    operationKeyField: "claim_code",
    requiredFields: ["employee_name", "expense_type", "claim_date", "approved_amount", "status"]
  }
];

export type SetupStatus = "draft" | "completed";
export type SaveMode = "draft" | "completed";

export type CompanyType =
  | "Private Limited"
  | "Public Limited"
  | "LLP"
  | "Partnership"
  | "Proprietorship"
  | "Trust"
  | "Society"
  | "Other";

export const COMPANY_TYPE_OPTIONS: CompanyType[] = [
  "Private Limited",
  "Public Limited",
  "LLP",
  "Partnership",
  "Proprietorship",
  "Trust",
  "Society",
  "Other",
];

export const INDIAN_STATE_OPTIONS: string[] = [
  "Andhra Pradesh",
  "Arunachal Pradesh",
  "Assam",
  "Bihar",
  "Chhattisgarh",
  "Goa",
  "Gujarat",
  "Haryana",
  "Himachal Pradesh",
  "Jharkhand",
  "Karnataka",
  "Kerala",
  "Madhya Pradesh",
  "Maharashtra",
  "Manipur",
  "Meghalaya",
  "Mizoram",
  "Nagaland",
  "Odisha",
  "Punjab",
  "Rajasthan",
  "Sikkim",
  "Tamil Nadu",
  "Telangana",
  "Tripura",
  "Uttar Pradesh",
  "Uttarakhand",
  "West Bengal",
  "Andaman and Nicobar Islands",
  "Chandigarh",
  "Dadra and Nagar Haveli and Daman and Diu",
  "Delhi",
  "Jammu and Kashmir",
  "Ladakh",
  "Lakshadweep",
  "Puducherry",
];

export type CompanyDetailsRecord = {
  id: number;
  entity_id: number;
  company_name: string | null;
  payroll_display_name: string | null;
  legal_name: string | null;
  company_code: string | null;
  company_type: string | null;
  date_of_incorporation: string | null;
  payroll_start_month: string | null;
  address_line_1: string | null;
  address_line_2: string | null;
  city: string | null;
  state: string | null;
  country: string | null;
  pin_code: string | null;
  contact_person: string | null;
  contact_email: string | null;
  contact_mobile: string | null;
  alternate_email: string | null;
  website: string | null;
  pan: string | null;
  tan: string | null;
  gstin: string | null;
  cin_or_llpin: string | null;
  pf_establishment_code: string | null;
  esic_employer_code: string | null;
  professional_tax_registration_number: string | null;
  labour_welfare_fund_registration_number: string | null;
  logo_url: string | null;
  payslip_footer_text: string | null;
  authorized_signatory_name: string | null;
  authorized_signatory_designation: string | null;
  setup_status: SetupStatus;
  is_active: boolean;
  created_at?: string | null;
  updated_at?: string | null;
  created_by?: number | null;
  updated_by?: number | null;
};

export type CompanyDetailsFormValues = {
  company_name: string;
  payroll_display_name: string;
  legal_name: string;
  company_code: string;
  company_type: string;
  date_of_incorporation: string;
  payroll_start_month: string;
  address_line_1: string;
  address_line_2: string;
  city: string;
  state: string;
  country: string;
  pin_code: string;
  contact_person: string;
  contact_email: string;
  contact_mobile: string;
  alternate_email: string;
  website: string;
  pan: string;
  tan: string;
  gstin: string;
  cin_or_llpin: string;
  pf_establishment_code: string;
  esic_employer_code: string;
  professional_tax_registration_number: string;
  labour_welfare_fund_registration_number: string;
  logo_url: string;
  payslip_footer_text: string;
  authorized_signatory_name: string;
  authorized_signatory_designation: string;
  setup_status: SetupStatus;
  is_active: boolean;
};

export type CompanyDetailsPayload = {
  entity_id: number;
  save_mode: SaveMode;
  company_name?: string | null;
  payroll_display_name?: string | null;
  legal_name?: string | null;
  company_code?: string | null;
  company_type?: string | null;
  date_of_incorporation?: string | null;
  payroll_start_month?: string | null;
  address_line_1?: string | null;
  address_line_2?: string | null;
  city?: string | null;
  state?: string | null;
  country?: string | null;
  pin_code?: string | null;
  contact_person?: string | null;
  contact_email?: string | null;
  contact_mobile?: string | null;
  alternate_email?: string | null;
  website?: string | null;
  pan?: string | null;
  tan?: string | null;
  gstin?: string | null;
  cin_or_llpin?: string | null;
  pf_establishment_code?: string | null;
  esic_employer_code?: string | null;
  professional_tax_registration_number?: string | null;
  labour_welfare_fund_registration_number?: string | null;
  logo_url?: string | null;
  payslip_footer_text?: string | null;
  authorized_signatory_name?: string | null;
  authorized_signatory_designation?: string | null;
  is_active: boolean;
};

export type CompanyDetailsEnvelope = {
  success: boolean;
  data: CompanyDetailsRecord | null;
  message?: string | null;
};

export type CompanyDetailsApiError = {
  message: string;
  fieldErrors: Record<string, string>;
};

export const COMPANY_DETAILS_REQUIRED_FIELDS: Array<keyof CompanyDetailsFormValues> = [
  "payroll_display_name",
  "legal_name",
  "payroll_start_month",
  "address_line_1",
  "city",
  "state",
  "country",
  "pin_code",
  "contact_person",
  "contact_email",
  "contact_mobile",
];

export function createEmptyCompanyDetailsForm(entityName = ""): CompanyDetailsFormValues {
  return {
    company_name: entityName,
    payroll_display_name: "",
    legal_name: "",
    company_code: "",
    company_type: "",
    date_of_incorporation: "",
    payroll_start_month: "",
    address_line_1: "",
    address_line_2: "",
    city: "",
    state: "",
    country: "India",
    pin_code: "",
    contact_person: "",
    contact_email: "",
    contact_mobile: "",
    alternate_email: "",
    website: "",
    pan: "",
    tan: "",
    gstin: "",
    cin_or_llpin: "",
    pf_establishment_code: "",
    esic_employer_code: "",
    professional_tax_registration_number: "",
    labour_welfare_fund_registration_number: "",
    logo_url: "",
    payslip_footer_text: "",
    authorized_signatory_name: "",
    authorized_signatory_designation: "",
    setup_status: "draft",
    is_active: true,
  };
}

export function computeSetupStatus(values: CompanyDetailsFormValues): SetupStatus {
  const complete = COMPANY_DETAILS_REQUIRED_FIELDS.every((field) => {
    const value = values[field];
    if (typeof value === "string") return value.trim().length > 0;
    return Boolean(value);
  });
  return complete ? "completed" : "draft";
}

export type PayrollFrequency = "monthly" | "weekly" | "bi_weekly" | "semi_monthly";
export type PayrollCycleType = "calendar_month" | "custom_cycle";
export type PayoutMonth = "same_month" | "next_month";
export type PayoutDateType = "fixed_day" | "last_calendar_day" | "last_working_day" | "custom_date_per_month";
export type MissingDayHandling = "use_last_available_day" | "move_to_next_month";
export type WeekendHolidayAdjustment = "none" | "previous_working_day" | "next_working_day";
export type HolidayCalendarSource = "entity_holiday_calendar" | "default_india_calendar" | "not_configured";
export type CutoffType = "fixed_day_of_payroll_month" | "days_before_payout_date";
export type PayrollApprovalDeadlineType = "fixed_day_of_payout_month" | "days_before_payout_date";
export type PayslipReleaseTiming = "on_payout_date" | "after_payment_recorded" | "fixed_days_after_payout" | "manual_release_only";
export type ReminderRecipient = "payroll_admin" | "hr_manager" | "finance_approver" | "entity_admin";

export const PAYROLL_FREQUENCY_OPTIONS: Array<{ value: PayrollFrequency; label: string; disabled?: boolean; note?: string }> = [
  { value: "monthly", label: "Monthly" },
  { value: "weekly", label: "Weekly", disabled: true, note: "Coming later" },
  { value: "bi_weekly", label: "Bi-Weekly", disabled: true, note: "Coming later" },
  { value: "semi_monthly", label: "Semi-Monthly", disabled: true, note: "Coming later" },
];

export const PAYROLL_CYCLE_OPTIONS: Array<{ value: PayrollCycleType; label: string }> = [
  { value: "calendar_month", label: "Calendar Month" },
  { value: "custom_cycle", label: "Custom Cycle" },
];

export const PAYOUT_MONTH_OPTIONS: Array<{ value: PayoutMonth; label: string }> = [
  { value: "same_month", label: "Same Month" },
  { value: "next_month", label: "Next Month" },
];

export const PAYOUT_DATE_TYPE_OPTIONS: Array<{ value: PayoutDateType; label: string }> = [
  { value: "fixed_day", label: "Fixed Day of Month" },
  { value: "last_calendar_day", label: "Last Calendar Day" },
  { value: "last_working_day", label: "Last Working Day" },
  { value: "custom_date_per_month", label: "Custom Date Per Month" },
];

export const MISSING_DAY_HANDLING_OPTIONS: Array<{ value: MissingDayHandling; label: string }> = [
  { value: "use_last_available_day", label: "Use Last Available Day" },
  { value: "move_to_next_month", label: "Move to Next Month" },
];

export const WEEKEND_HOLIDAY_ADJUSTMENT_OPTIONS: Array<{ value: WeekendHolidayAdjustment; label: string }> = [
  { value: "none", label: "No Adjustment" },
  { value: "previous_working_day", label: "Move to Previous Working Day" },
  { value: "next_working_day", label: "Move to Next Working Day" },
];

export const HOLIDAY_CALENDAR_SOURCE_OPTIONS: Array<{ value: HolidayCalendarSource; label: string }> = [
  { value: "entity_holiday_calendar", label: "Use Entity Holiday Calendar" },
  { value: "default_india_calendar", label: "Use Default India Calendar" },
  { value: "not_configured", label: "Not Configured" },
];

export const CUTOFF_TYPE_OPTIONS: Array<{ value: CutoffType; label: string }> = [
  { value: "fixed_day_of_payroll_month", label: "Fixed Day of Payroll Month" },
  { value: "days_before_payout_date", label: "Days Before Payout Date" },
];

export const PAYROLL_APPROVAL_DEADLINE_TYPE_OPTIONS: Array<{ value: PayrollApprovalDeadlineType; label: string }> = [
  { value: "fixed_day_of_payout_month", label: "Fixed Day of Payout Month" },
  { value: "days_before_payout_date", label: "Days Before Payout Date" },
];

export const PAYSLIP_RELEASE_TIMING_OPTIONS: Array<{ value: PayslipReleaseTiming; label: string }> = [
  { value: "on_payout_date", label: "On Payout Date" },
  { value: "after_payment_recorded", label: "After Payment Recorded" },
  { value: "fixed_days_after_payout", label: "Fixed Days After Payout" },
  { value: "manual_release_only", label: "Manual Release Only" },
];

export const APPROVAL_LEVEL_OPTIONS: Array<{ value: number; label: string }> = [
  { value: 1, label: "1 Level" },
  { value: 2, label: "2 Levels" },
  { value: 3, label: "3 Levels" },
];

export const REMINDER_RECIPIENT_OPTIONS: Array<{ value: ReminderRecipient; label: string }> = [
  { value: "payroll_admin", label: "Payroll Admin" },
  { value: "hr_manager", label: "HR Manager" },
  { value: "finance_approver", label: "Finance Approver" },
  { value: "entity_admin", label: "Entity Admin" },
];

export type PayoutDateRecord = {
  id: number;
  entity_id: number;
  configuration_name: string | null;
  payroll_frequency: PayrollFrequency | null;
  effective_from_month: string | null;
  effective_to_month: string | null;
  is_default: boolean;
  is_active: boolean;
  payroll_cycle_type: PayrollCycleType | null;
  cycle_start_day: number | null;
  cycle_end_day: number | null;
  payout_month: PayoutMonth | null;
  payout_date_type: PayoutDateType | null;
  fixed_payout_day: number | null;
  missing_day_handling: MissingDayHandling | null;
  weekend_holiday_adjustment: WeekendHolidayAdjustment | null;
  holiday_calendar_source: HolidayCalendarSource | null;
  attendance_cutoff_type: CutoffType | null;
  attendance_cutoff_day: number | null;
  leave_approval_cutoff_type: CutoffType | null;
  leave_approval_cutoff_day: number | null;
  reimbursement_cutoff_type: CutoffType | null;
  reimbursement_cutoff_day: number | null;
  variable_pay_cutoff_type: CutoffType | null;
  variable_pay_cutoff_day: number | null;
  payroll_approval_deadline_type: PayrollApprovalDeadlineType | null;
  payroll_approval_deadline_day: number | null;
  auto_release_payslip: boolean;
  payslip_release_timing: PayslipReleaseTiming | null;
  release_days_after_payout: number | null;
  send_payslip_email_notification: boolean;
  send_employee_app_notification: boolean;
  allow_salary_hold: boolean;
  allow_payroll_reopen_after_lock: boolean;
  auto_lock_payroll_after_payout: boolean;
  lock_after_days: number | null;
  require_approval_before_payout: boolean;
  approval_levels: number | null;
  enable_payroll_reminders: boolean;
  reminder_days_before_payout: number[];
  reminder_recipients: ReminderRecipient[];
  reminder_message: string | null;
  setup_status: SetupStatus;
  created_at?: string | null;
  updated_at?: string | null;
  created_by?: number | null;
  updated_by?: number | null;
};

export type PayoutDateFormValues = {
  entity_name: string;
  configuration_name: string;
  payroll_frequency: PayrollFrequency | "";
  effective_from_month: string;
  effective_to_month: string;
  is_default: boolean;
  is_active: boolean;
  payroll_cycle_type: PayrollCycleType | "";
  cycle_start_day: string;
  cycle_end_day: string;
  payout_month: PayoutMonth | "";
  payout_date_type: PayoutDateType | "";
  fixed_payout_day: string;
  missing_day_handling: MissingDayHandling | "";
  weekend_holiday_adjustment: WeekendHolidayAdjustment | "";
  holiday_calendar_source: HolidayCalendarSource | "";
  attendance_cutoff_type: CutoffType | "";
  attendance_cutoff_day: string;
  leave_approval_cutoff_type: CutoffType | "";
  leave_approval_cutoff_day: string;
  reimbursement_cutoff_type: CutoffType | "";
  reimbursement_cutoff_day: string;
  variable_pay_cutoff_type: CutoffType | "";
  variable_pay_cutoff_day: string;
  payroll_approval_deadline_type: PayrollApprovalDeadlineType | "";
  payroll_approval_deadline_day: string;
  auto_release_payslip: boolean;
  payslip_release_timing: PayslipReleaseTiming | "";
  release_days_after_payout: string;
  send_payslip_email_notification: boolean;
  send_employee_app_notification: boolean;
  allow_salary_hold: boolean;
  allow_payroll_reopen_after_lock: boolean;
  auto_lock_payroll_after_payout: boolean;
  lock_after_days: string;
  require_approval_before_payout: boolean;
  approval_levels: string;
  enable_payroll_reminders: boolean;
  reminder_days_before_payout: string;
  reminder_recipients: ReminderRecipient[];
  reminder_message: string;
  setup_status: SetupStatus;
};

export type PayoutDatePayload = {
  entity_id: number;
  save_mode: SaveMode;
  configuration_name?: string | null;
  payroll_frequency?: PayrollFrequency | null;
  effective_from_month?: string | null;
  effective_to_month?: string | null;
  is_default: boolean;
  is_active: boolean;
  payroll_cycle_type?: PayrollCycleType | null;
  cycle_start_day?: number | null;
  cycle_end_day?: number | null;
  payout_month?: PayoutMonth | null;
  payout_date_type?: PayoutDateType | null;
  fixed_payout_day?: number | null;
  missing_day_handling?: MissingDayHandling | null;
  weekend_holiday_adjustment?: WeekendHolidayAdjustment | null;
  holiday_calendar_source?: HolidayCalendarSource | null;
  attendance_cutoff_type?: CutoffType | null;
  attendance_cutoff_day?: number | null;
  leave_approval_cutoff_type?: CutoffType | null;
  leave_approval_cutoff_day?: number | null;
  reimbursement_cutoff_type?: CutoffType | null;
  reimbursement_cutoff_day?: number | null;
  variable_pay_cutoff_type?: CutoffType | null;
  variable_pay_cutoff_day?: number | null;
  payroll_approval_deadline_type?: PayrollApprovalDeadlineType | null;
  payroll_approval_deadline_day?: number | null;
  auto_release_payslip: boolean;
  payslip_release_timing?: PayslipReleaseTiming | null;
  release_days_after_payout?: number | null;
  send_payslip_email_notification: boolean;
  send_employee_app_notification: boolean;
  allow_salary_hold: boolean;
  allow_payroll_reopen_after_lock: boolean;
  auto_lock_payroll_after_payout: boolean;
  lock_after_days?: number | null;
  require_approval_before_payout: boolean;
  approval_levels?: number | null;
  enable_payroll_reminders: boolean;
  reminder_days_before_payout?: number[];
  reminder_recipients?: ReminderRecipient[];
  reminder_message?: string | null;
};

export type PayoutDateEnvelope = {
  success: boolean;
  data: PayoutDateRecord | null;
  message?: string | null;
};

export type BusinessSettingsApiError = {
  message: string;
  fieldErrors: Record<string, string>;
};

export type PayoutDateApiError = BusinessSettingsApiError;

export const PAYOUT_REQUIRED_FIELDS: Array<keyof PayoutDateFormValues> = [
  "configuration_name",
  "payroll_frequency",
  "effective_from_month",
  "payroll_cycle_type",
  "payout_month",
  "payout_date_type",
  "attendance_cutoff_type",
  "attendance_cutoff_day",
  "leave_approval_cutoff_type",
  "leave_approval_cutoff_day",
  "reimbursement_cutoff_type",
  "reimbursement_cutoff_day",
  "variable_pay_cutoff_type",
  "variable_pay_cutoff_day",
  "payroll_approval_deadline_type",
  "payroll_approval_deadline_day",
];

export function createEmptyPayoutDateForm(entityName = ""): PayoutDateFormValues {
  return {
    entity_name: entityName,
    configuration_name: "Default Monthly Payroll Cycle",
    payroll_frequency: "monthly",
    effective_from_month: "",
    effective_to_month: "",
    is_default: true,
    is_active: true,
    payroll_cycle_type: "calendar_month",
    cycle_start_day: "",
    cycle_end_day: "",
    payout_month: "next_month",
    payout_date_type: "fixed_day",
    fixed_payout_day: "5",
    missing_day_handling: "use_last_available_day",
    weekend_holiday_adjustment: "previous_working_day",
    holiday_calendar_source: "not_configured",
    attendance_cutoff_type: "fixed_day_of_payroll_month",
    attendance_cutoff_day: "",
    leave_approval_cutoff_type: "fixed_day_of_payroll_month",
    leave_approval_cutoff_day: "",
    reimbursement_cutoff_type: "fixed_day_of_payroll_month",
    reimbursement_cutoff_day: "",
    variable_pay_cutoff_type: "fixed_day_of_payroll_month",
    variable_pay_cutoff_day: "",
    payroll_approval_deadline_type: "days_before_payout_date",
    payroll_approval_deadline_day: "",
    auto_release_payslip: false,
    payslip_release_timing: "",
    release_days_after_payout: "",
    send_payslip_email_notification: false,
    send_employee_app_notification: false,
    allow_salary_hold: true,
    allow_payroll_reopen_after_lock: false,
    auto_lock_payroll_after_payout: true,
    lock_after_days: "3",
    require_approval_before_payout: true,
    approval_levels: "1",
    enable_payroll_reminders: true,
    reminder_days_before_payout: "7,3,1",
    reminder_recipients: ["payroll_admin", "hr_manager"],
    reminder_message: "Payroll payout date is approaching. Please complete pending payroll activities.",
    setup_status: "draft",
  };
}

function hasValue(value: unknown): boolean {
  if (typeof value === "string") return value.trim().length > 0;
  if (Array.isArray(value)) return value.length > 0;
  return Boolean(value);
}

export function computePayoutSetupStatus(values: PayoutDateFormValues): SetupStatus {
  const baseComplete = PAYOUT_REQUIRED_FIELDS.every((field) => hasValue(values[field]));
  if (!baseComplete) return "draft";

  if (values.payroll_cycle_type === "custom_cycle") {
    if (!hasValue(values.cycle_start_day) || !hasValue(values.cycle_end_day)) {
      return "draft";
    }
  }

  if (values.payout_date_type === "fixed_day") {
    if (!hasValue(values.fixed_payout_day) || !hasValue(values.missing_day_handling)) {
      return "draft";
    }
  }

  if (values.auto_release_payslip) {
    if (!hasValue(values.payslip_release_timing)) return "draft";
    if (values.payslip_release_timing === "fixed_days_after_payout" && !hasValue(values.release_days_after_payout)) {
      return "draft";
    }
  }

  if (values.auto_lock_payroll_after_payout && !hasValue(values.lock_after_days)) {
    return "draft";
  }

  if (values.require_approval_before_payout && !hasValue(values.approval_levels)) {
    return "draft";
  }

  return "completed";
}

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const PIN_RE = /^\d{6}$/;
const MOBILE_RE = /^\d{10}$/;
const PAN_RE = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const TAN_RE = /^[A-Z]{4}[0-9]{5}[A-Z]$/;
const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][A-Z0-9]Z[A-Z0-9]$/;
const YYYY_MM_DD_RE = /^\d{4}-\d{2}-\d{2}$/;
const YYYY_MM_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

const COMPANY_REQUIRED_FOR_COMPLETED = [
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
  "contact_mobile"
];

const PAYOUT_REQUIRED_FOR_COMPLETED = [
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
  "payroll_approval_deadline_day"
];

const COMPANY_TYPES = new Set([
  "Private Limited",
  "Public Limited",
  "LLP",
  "Partnership",
  "Proprietorship",
  "Trust",
  "Society",
  "Other"
]);

const PAYOUT_OPTIONS = {
  payroll_frequency: new Set(["monthly", "weekly", "bi_weekly", "semi_monthly"]),
  payroll_cycle_type: new Set(["calendar_month", "custom_cycle"]),
  payout_month: new Set(["same_month", "next_month"]),
  payout_date_type: new Set(["fixed_day", "last_calendar_day", "last_working_day", "custom_date_per_month"]),
  missing_day_handling: new Set(["use_last_available_day", "move_to_next_month"]),
  weekend_holiday_adjustment: new Set(["none", "previous_working_day", "next_working_day"]),
  holiday_calendar_source: new Set(["entity_holiday_calendar", "default_india_calendar", "not_configured"]),
  cutoff_type: new Set(["fixed_day_of_payroll_month", "days_before_payout_date"]),
  payroll_approval_deadline_type: new Set(["fixed_day_of_payout_month", "days_before_payout_date"]),
  payslip_release_timing: new Set(["on_payout_date", "after_payment_recorded", "fixed_days_after_payout", "manual_release_only"]),
  reminder_recipients: new Set(["payroll_admin", "hr_manager", "finance_approver", "entity_admin"])
};

const SALARY_OPTIONS = {
  employee_category: new Set([
    "permanent_employee",
    "contract_employee",
    "consultant",
    "intern",
    "trainee",
    "worker",
    "other"
  ]),
  salary_frequency: new Set(["monthly", "daily", "hourly"]),
  salary_input_basis: new Set(["fixed_monthly_salary", "ctc_based", "gross_salary_based", "net_salary_based", "manual_component_entry"]),
  payable_days_basis: new Set(["calendar_days", "working_days", "fixed_30_days", "attendance_pay_days"]),
  round_off_rule: new Set(["no_round_off", "nearest_rupee", "round_up", "round_down"]),
  decimal_precision: new Set([0, 2]),
  payslip_component_grouping: new Set(["earnings_deductions", "earnings_deductions_employer_contributions", "custom_grouping"]),
  component_type: new Set(["earning", "deduction", "employer_contribution"]),
  calculation_method: new Set([
    "fixed_amount",
    "percentage_of_fixed_monthly_salary",
    "percentage_of_ctc",
    "percentage_of_basic",
    "percentage_of_gross",
    "manual_entry",
    "attendance_based",
    "overtime_based",
    "formula_based",
    "statutory_rule"
  ]),
  statutory_mapping: new Set([
    "pf_employee",
    "esi_employee",
    "professional_tax",
    "tds",
    "lwf_employee",
    "pf_employer",
    "esi_employer",
    "gratuity",
    "lwf_employer",
    "other"
  ])
};

const SALARY_REQUIRED_FOR_COMPLETED = [
  "structure_name",
  "structure_code",
  "employee_category",
  "salary_frequency",
  "salary_input_basis",
  "payable_days_basis",
  "round_off_rule",
  "decimal_precision",
  "effective_from_month"
];

const PF_DEDUCT_ON_OPTIONS = new Set(["actual_basic_da", "wage_ceiling"]);
const TDS_TAX_REGIME_OPTIONS = new Set(["old", "new"]);

function currentIndiaDate() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(new Date());
  const partValue = (type) => parts.find((part) => part.type === type)?.value || "";
  return `${partValue("year")}-${partValue("month")}-${partValue("day")}`;
}

function isFutureDate(value) {
  const text = String(value || "").trim();
  return YYYY_MM_DD_RE.test(text) && text > currentIndiaDate();
}

function normalizeNullableString(value, { upper = false } = {}) {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  if (!text) return null;
  return upper ? text.toUpperCase() : text;
}

function normalizeBoolean(value, fallback = false) {
  if (value === null || value === undefined) return fallback;
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  const text = String(value).trim().toLowerCase();
  if (["true", "1", "yes", "y", "on"].includes(text)) return true;
  if (["false", "0", "no", "n", "off"].includes(text)) return false;
  return fallback;
}

function normalizeInteger(value) {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "boolean") return null;
  const num = Number(String(value).trim());
  if (!Number.isFinite(num)) return null;
  return Math.trunc(num);
}

function normalizeDecimal(value) {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "boolean") return null;
  const num = Number(String(value).trim());
  return Number.isFinite(num) ? num : null;
}

function normalizeIntegerList(value) {
  if (value === null || value === undefined || value === "") return [];
  const source = Array.isArray(value) ? value : String(value).split(",");
  const output = [];
  for (const item of source) {
    const parsed = normalizeInteger(item);
    if (parsed !== null) output.push(parsed);
  }
  return output;
}

function normalizeStringList(value) {
  if (value === null || value === undefined || value === "") return [];
  const source = Array.isArray(value) ? value : String(value).split(",");
  return source.map((item) => String(item).trim()).filter(Boolean);
}

function hasValue(value) {
  if (value === null || value === undefined) return false;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === "string") return value.trim().length > 0;
  return true;
}

function validateEnum(errors, payload, field, options, label) {
  if (payload[field] && !options.has(payload[field])) {
    errors[field] = `Select a valid ${label}.`;
  }
}

function isValidUrl(value) {
  if (!value) return true;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function validateDayByType(errors, payload, typeField, dayField, completedMode, label) {
  const type = payload[typeField];
  const day = payload[dayField];

  if (completedMode && !type) {
    errors[typeField] = `${label} Type is required to mark setup completed.`;
    return;
  }

  if (!type) return;

  if (!PAYOUT_OPTIONS.cutoff_type.has(type)) {
    errors[typeField] = `Select a valid ${label} Type.`;
    return;
  }

  if (day === null || day === undefined) {
    errors[dayField] = `${label} Day is required.`;
    return;
  }

  if (type === "fixed_day_of_payroll_month" && (day < 1 || day > 31)) {
    errors[dayField] = `${label} Day must be between 1 and 31.`;
    return;
  }

  if (type === "days_before_payout_date" && (day < 0 || day > 30)) {
    errors[dayField] = `${label} Day must be between 0 and 30.`;
  }
}

export function normalizeSaveMode(raw) {
  const mode = String(raw || "draft").trim().toLowerCase();
  if (mode !== "draft" && mode !== "completed") {
    return "draft";
  }
  return mode;
}

export function toCsvFromIntList(values) {
  const normalized = normalizeIntegerList(values).map((item) => String(item));
  return normalized.length ? normalized.join(",") : null;
}

export function toCsvFromStringList(values) {
  const normalized = normalizeStringList(values);
  return normalized.length ? normalized.join(",") : null;
}

export function fromCsvIntList(raw) {
  return normalizeIntegerList(raw);
}

export function fromCsvStringList(raw) {
  return normalizeStringList(raw);
}

export function normalizeCompanyPayload(input) {
  const payload = { ...input };

  const nullableFields = [
    "company_name",
    "payroll_display_name",
    "legal_name",
    "company_code",
    "company_type",
    "date_of_incorporation",
    "payroll_start_month",
    "address_line_1",
    "address_line_2",
    "city",
    "state",
    "country",
    "pin_code",
    "contact_person",
    "contact_email",
    "contact_mobile",
    "alternate_email",
    "website",
    "cin_or_llpin",
    "pf_establishment_code",
    "esic_employer_code",
    "professional_tax_registration_number",
    "labour_welfare_fund_registration_number",
    "logo_url",
    "payslip_footer_text",
    "authorized_signatory_name",
    "authorized_signatory_designation"
  ];

  for (const field of nullableFields) {
    payload[field] = normalizeNullableString(payload[field]);
  }

  payload.pan = normalizeNullableString(payload.pan, { upper: true });
  payload.tan = normalizeNullableString(payload.tan, { upper: true });
  payload.gstin = normalizeNullableString(payload.gstin, { upper: true });
  payload.country = payload.country || "India";
  payload.is_active = normalizeBoolean(payload.is_active, true);

  return payload;
}

export function validateCompanyPayload(payload, saveMode) {
  const errors = {};
  const completedMode = saveMode === "completed";

  if (payload.company_type && !COMPANY_TYPES.has(payload.company_type)) {
    errors.company_type = "Select a valid company type.";
  }

  if (payload.payroll_start_month && !YYYY_MM_RE.test(payload.payroll_start_month)) {
    errors.payroll_start_month = "Payroll Start Month must be in YYYY-MM format.";
  }

  if (payload.date_of_incorporation) {
    if (!YYYY_MM_DD_RE.test(payload.date_of_incorporation)) {
      errors.date_of_incorporation = "Enter a valid date.";
    } else if (isFutureDate(payload.date_of_incorporation)) {
      errors.date_of_incorporation = "Future dates are not allowed.";
    }
  }

  if (payload.contact_email && !EMAIL_RE.test(payload.contact_email)) {
    errors.contact_email = "Enter a valid contact email.";
  }

  if (payload.alternate_email && !EMAIL_RE.test(payload.alternate_email)) {
    errors.alternate_email = "Enter a valid alternate email.";
  }

  if (payload.contact_mobile && !MOBILE_RE.test(payload.contact_mobile)) {
    errors.contact_mobile = "Contact mobile must be 10 digits.";
  }

  if (payload.pin_code && !PIN_RE.test(payload.pin_code)) {
    errors.pin_code = "PIN Code must be 6 digits.";
  }

  if (payload.pan && !PAN_RE.test(payload.pan)) {
    errors.pan = "PAN format must be AAAAA9999A.";
  }

  if (payload.tan && !TAN_RE.test(payload.tan)) {
    errors.tan = "TAN format is invalid.";
  }

  if (payload.gstin && !GSTIN_RE.test(payload.gstin)) {
    errors.gstin = "GSTIN format is invalid.";
  }

  if (payload.website && !isValidUrl(payload.website)) {
    errors.website = "Website must be a valid URL (http/https).";
  }

  const missingRequired = COMPANY_REQUIRED_FOR_COMPLETED.filter((field) => !hasValue(payload[field]));
  if (completedMode) {
    for (const field of missingRequired) {
      if (!errors[field]) {
        const label = field.replace(/_/g, " ").replace(/\b\w/g, (char) => char.toUpperCase());
        errors[field] = `${label} is required to mark setup completed.`;
      }
    }
  }

  const setupStatus = !missingRequired.length && !Object.keys(errors).length ? "completed" : "draft";
  return { errors, setupStatus };
}

export function normalizePayoutPayload(input) {
  const payload = { ...input };

  const nullableFields = [
    "configuration_name",
    "payroll_frequency",
    "effective_from_month",
    "effective_to_month",
    "payroll_cycle_type",
    "payout_month",
    "payout_date_type",
    "missing_day_handling",
    "weekend_holiday_adjustment",
    "holiday_calendar_source",
    "attendance_cutoff_type",
    "leave_approval_cutoff_type",
    "reimbursement_cutoff_type",
    "variable_pay_cutoff_type",
    "payroll_approval_deadline_type",
    "payslip_release_timing",
    "reminder_message"
  ];

  for (const field of nullableFields) {
    payload[field] = normalizeNullableString(payload[field]);
  }

  const integerFields = [
    "cycle_start_day",
    "cycle_end_day",
    "fixed_payout_day",
    "attendance_cutoff_day",
    "leave_approval_cutoff_day",
    "reimbursement_cutoff_day",
    "variable_pay_cutoff_day",
    "payroll_approval_deadline_day",
    "release_days_after_payout",
    "lock_after_days",
    "approval_levels"
  ];

  for (const field of integerFields) {
    payload[field] = normalizeInteger(payload[field]);
  }

  payload.reminder_days_before_payout = normalizeIntegerList(payload.reminder_days_before_payout);
  payload.reminder_recipients = normalizeStringList(payload.reminder_recipients);

  payload.is_default = normalizeBoolean(payload.is_default, true);
  payload.is_active = normalizeBoolean(payload.is_active, true);
  payload.auto_release_payslip = normalizeBoolean(payload.auto_release_payslip, false);
  payload.send_payslip_email_notification = normalizeBoolean(payload.send_payslip_email_notification, false);
  payload.send_employee_app_notification = normalizeBoolean(payload.send_employee_app_notification, false);
  payload.allow_salary_hold = normalizeBoolean(payload.allow_salary_hold, true);
  payload.allow_payroll_reopen_after_lock = normalizeBoolean(payload.allow_payroll_reopen_after_lock, false);
  payload.auto_lock_payroll_after_payout = normalizeBoolean(payload.auto_lock_payroll_after_payout, true);
  payload.require_approval_before_payout = normalizeBoolean(payload.require_approval_before_payout, true);
  payload.enable_payroll_reminders = normalizeBoolean(payload.enable_payroll_reminders, true);

  payload.configuration_name = payload.configuration_name || "Default Monthly Payroll Cycle";

  return payload;
}

export function validatePayoutPayload(payload, saveMode) {
  const errors = {};
  const completedMode = saveMode === "completed";

  if (payload.payroll_frequency && !PAYOUT_OPTIONS.payroll_frequency.has(payload.payroll_frequency)) {
    errors.payroll_frequency = "Select a valid payroll frequency.";
  }

  if (payload.payroll_frequency && payload.payroll_frequency !== "monthly") {
    errors.payroll_frequency = "Only monthly payroll frequency is supported in this phase.";
  }

  for (const field of ["effective_from_month", "effective_to_month"]) {
    if (payload[field] && !YYYY_MM_RE.test(payload[field])) {
      errors[field] = "Month must be in YYYY-MM format.";
    }
  }

  if (payload.payroll_cycle_type && !PAYOUT_OPTIONS.payroll_cycle_type.has(payload.payroll_cycle_type)) {
    errors.payroll_cycle_type = "Select a valid payroll cycle type.";
  }

  if (completedMode && !payload.payroll_cycle_type) {
    errors.payroll_cycle_type = "Payroll cycle type is required to mark setup completed.";
  }

  if (payload.payroll_cycle_type === "custom_cycle") {
    if (payload.cycle_start_day === null) {
      errors.cycle_start_day = "Cycle Start Day is required for custom cycle.";
    } else if (payload.cycle_start_day < 1 || payload.cycle_start_day > 31) {
      errors.cycle_start_day = "Cycle Start Day must be between 1 and 31.";
    }

    if (payload.cycle_end_day === null) {
      errors.cycle_end_day = "Cycle End Day is required for custom cycle.";
    } else if (payload.cycle_end_day < 1 || payload.cycle_end_day > 31) {
      errors.cycle_end_day = "Cycle End Day must be between 1 and 31.";
    }
  }

  if (payload.payout_month && !PAYOUT_OPTIONS.payout_month.has(payload.payout_month)) {
    errors.payout_month = "Select a valid payout month option.";
  }
  if (completedMode && !payload.payout_month) {
    errors.payout_month = "Payout month is required to mark setup completed.";
  }

  if (payload.payout_date_type && !PAYOUT_OPTIONS.payout_date_type.has(payload.payout_date_type)) {
    errors.payout_date_type = "Select a valid payout date type.";
  }
  if (completedMode && !payload.payout_date_type) {
    errors.payout_date_type = "Payout date type is required to mark setup completed.";
  }

  if (payload.payout_date_type === "fixed_day") {
    if (payload.fixed_payout_day === null) {
      errors.fixed_payout_day = "Fixed Payout Day is required.";
    } else if (payload.fixed_payout_day < 1 || payload.fixed_payout_day > 31) {
      errors.fixed_payout_day = "Fixed Payout Day must be between 1 and 31.";
    }

    if (payload.missing_day_handling && !PAYOUT_OPTIONS.missing_day_handling.has(payload.missing_day_handling)) {
      errors.missing_day_handling = "Select a valid missing day handling option.";
    }

    if (completedMode && !payload.missing_day_handling) {
      errors.missing_day_handling = "Missing Day Handling is required for fixed day payout.";
    }
  } else if (payload.fixed_payout_day !== null && (payload.fixed_payout_day < 1 || payload.fixed_payout_day > 31)) {
    errors.fixed_payout_day = "Fixed Payout Day must be between 1 and 31.";
  }

  if (payload.weekend_holiday_adjustment && !PAYOUT_OPTIONS.weekend_holiday_adjustment.has(payload.weekend_holiday_adjustment)) {
    errors.weekend_holiday_adjustment = "Select a valid weekend/holiday adjustment option.";
  }
  if (completedMode && !payload.weekend_holiday_adjustment) {
    errors.weekend_holiday_adjustment = "Weekend / Holiday Adjustment is required.";
  }

  if (payload.holiday_calendar_source && !PAYOUT_OPTIONS.holiday_calendar_source.has(payload.holiday_calendar_source)) {
    errors.holiday_calendar_source = "Select a valid holiday calendar source.";
  }

  validateDayByType(errors, payload, "attendance_cutoff_type", "attendance_cutoff_day", completedMode, "Attendance Cutoff");
  validateDayByType(errors, payload, "leave_approval_cutoff_type", "leave_approval_cutoff_day", completedMode, "Leave Approval Cutoff");
  validateDayByType(errors, payload, "reimbursement_cutoff_type", "reimbursement_cutoff_day", completedMode, "Reimbursement Cutoff");
  validateDayByType(errors, payload, "variable_pay_cutoff_type", "variable_pay_cutoff_day", completedMode, "Variable Pay Input Cutoff");

  if (payload.payroll_approval_deadline_type && !PAYOUT_OPTIONS.payroll_approval_deadline_type.has(payload.payroll_approval_deadline_type)) {
    errors.payroll_approval_deadline_type = "Select a valid payroll approval deadline type.";
  }

  if (completedMode && !payload.payroll_approval_deadline_type) {
    errors.payroll_approval_deadline_type = "Payroll Approval Deadline Type is required.";
  }

  if (payload.payroll_approval_deadline_type) {
    const day = payload.payroll_approval_deadline_day;
    if (day === null) {
      errors.payroll_approval_deadline_day = "Payroll Approval Deadline Day is required.";
    } else if (payload.payroll_approval_deadline_type === "fixed_day_of_payout_month" && (day < 1 || day > 31)) {
      errors.payroll_approval_deadline_day = "Payroll Approval Deadline Day must be between 1 and 31.";
    } else if (payload.payroll_approval_deadline_type === "days_before_payout_date" && (day < 0 || day > 30)) {
      errors.payroll_approval_deadline_day = "Payroll Approval Deadline Day must be between 0 and 30.";
    }
  }

  if (payload.auto_release_payslip) {
    if (payload.payslip_release_timing && !PAYOUT_OPTIONS.payslip_release_timing.has(payload.payslip_release_timing)) {
      errors.payslip_release_timing = "Select a valid payslip release timing.";
    }

    if (!payload.payslip_release_timing) {
      errors.payslip_release_timing = "Payslip Release Timing is required when auto release is enabled.";
    }

    if (payload.payslip_release_timing === "fixed_days_after_payout") {
      if (payload.release_days_after_payout === null) {
        errors.release_days_after_payout = "Release Days After Payout is required.";
      } else if (payload.release_days_after_payout < 0 || payload.release_days_after_payout > 30) {
        errors.release_days_after_payout = "Release Days After Payout must be between 0 and 30.";
      }
    }
  } else if (payload.release_days_after_payout !== null && (payload.release_days_after_payout < 0 || payload.release_days_after_payout > 30)) {
    errors.release_days_after_payout = "Release Days After Payout must be between 0 and 30.";
  }

  if (payload.auto_lock_payroll_after_payout) {
    if (payload.lock_after_days === null) {
      if (completedMode) {
        errors.lock_after_days = "Lock After Days is required when auto lock is enabled.";
      }
    } else if (payload.lock_after_days < 0 || payload.lock_after_days > 30) {
      errors.lock_after_days = "Lock After Days must be between 0 and 30.";
    }
  } else if (payload.lock_after_days !== null && (payload.lock_after_days < 0 || payload.lock_after_days > 30)) {
    errors.lock_after_days = "Lock After Days must be between 0 and 30.";
  }

  if (payload.require_approval_before_payout) {
    if (payload.approval_levels === null) {
      if (completedMode) {
        errors.approval_levels = "Approval Levels is required when approval before payout is enabled.";
      }
    } else if (![1, 2, 3].includes(payload.approval_levels)) {
      errors.approval_levels = "Approval Levels must be 1, 2, or 3.";
    }
  } else if (payload.approval_levels !== null && ![1, 2, 3].includes(payload.approval_levels)) {
    errors.approval_levels = "Approval Levels must be 1, 2, or 3.";
  }

  for (const day of payload.reminder_days_before_payout || []) {
    if (day < 1 || day > 30) {
      errors.reminder_days_before_payout = "Reminder days must be between 1 and 30.";
      break;
    }
  }

  for (const recipient of payload.reminder_recipients || []) {
    if (!PAYOUT_OPTIONS.reminder_recipients.has(recipient)) {
      errors.reminder_recipients = "Invalid reminder recipient selected.";
      break;
    }
  }

  const missingRequired = PAYOUT_REQUIRED_FOR_COMPLETED.filter((field) => !hasValue(payload[field]));

  if (completedMode) {
    for (const field of missingRequired) {
      if (!errors[field]) {
        const label = field.replace(/_/g, " ").replace(/\b\w/g, (char) => char.toUpperCase());
        errors[field] = `${label} is required to mark setup completed.`;
      }
    }
  }

  const setupStatus = !missingRequired.length && !Object.keys(errors).length ? "completed" : "draft";

  return { errors, setupStatus };
}

function normalizeSalaryComponentPayload(input, index) {
  const componentType = normalizeNullableString(input.component_type);

  return {
    component_name: normalizeNullableString(input.component_name),
    component_code: normalizeNullableString(input.component_code, { upper: true }),
    component_type: componentType,
    calculation_method: normalizeNullableString(input.calculation_method),
    calculation_value: normalizeDecimal(input.calculation_value),
    statutory_mapping: normalizeNullableString(input.statutory_mapping),
    taxable: normalizeBoolean(input.taxable, componentType === "earning"),
    included_in_gross: normalizeBoolean(input.included_in_gross, componentType === "earning"),
    included_in_ctc: normalizeBoolean(input.included_in_ctc, componentType !== "deduction"),
    affect_pf_wages: normalizeBoolean(input.affect_pf_wages, false),
    affect_esi_wages: normalizeBoolean(input.affect_esi_wages, false),
    deduct_from_net_pay: normalizeBoolean(input.deduct_from_net_pay, componentType === "deduction"),
    show_in_payslip: normalizeBoolean(input.show_in_payslip, true),
    display_order: normalizeInteger(input.display_order) ?? index + 1,
    is_active: normalizeBoolean(input.is_active, true)
  };
}

function normalizeSalaryStatutoryRules(input = {}) {
  const rules = { ...input };
  rules.pf_applicable = normalizeBoolean(rules.pf_applicable, false);
  rules.existing_pf_member = normalizeBoolean(rules.existing_pf_member, false);
  rules.pf_wage_limit = normalizeDecimal(rules.pf_wage_limit) ?? 15000;
  rules.pf_deduct_on = normalizeNullableString(rules.pf_deduct_on) || "wage_ceiling";
  rules.pf_employee_rate = normalizeDecimal(rules.pf_employee_rate) ?? 12;
  rules.pf_employer_rate = normalizeDecimal(rules.pf_employer_rate) ?? 12;

  rules.esi_applicable = normalizeBoolean(rules.esi_applicable, false);
  rules.esi_wage_limit = normalizeDecimal(rules.esi_wage_limit) ?? 21000;
  rules.esi_disabled_wage_limit = normalizeDecimal(rules.esi_disabled_wage_limit) ?? 25000;
  rules.esi_employee_rate = normalizeDecimal(rules.esi_employee_rate) ?? 0.75;
  rules.esi_employer_rate = normalizeDecimal(rules.esi_employer_rate) ?? 3.25;
  rules.esi_continue_until_period_end = normalizeBoolean(rules.esi_continue_until_period_end, true);

  rules.pt_applicable = normalizeBoolean(rules.pt_applicable, false);
  rules.pt_work_state = normalizeNullableString(rules.pt_work_state) || "Karnataka";
  rules.pt_salary_slab = normalizeNullableString(rules.pt_salary_slab);
  rules.pt_deduction_amount = normalizeDecimal(rules.pt_deduction_amount) ?? 200;

  rules.tds_applicable = normalizeBoolean(rules.tds_applicable, false);
  rules.tds_pan_available = normalizeBoolean(rules.tds_pan_available, true);
  rules.tds_tax_regime = normalizeNullableString(rules.tds_tax_regime) || "new";
  rules.tds_annual_salary_estimate = normalizeDecimal(rules.tds_annual_salary_estimate);
  rules.tds_previous_employer_income = normalizeDecimal(rules.tds_previous_employer_income) ?? 0;
  rules.tds_previous_tax_paid = normalizeDecimal(rules.tds_previous_tax_paid) ?? 0;
  rules.tds_monthly_override = normalizeDecimal(rules.tds_monthly_override);

  return rules;
}

export function normalizeSalaryStructurePayload(input) {
  const payload = { ...input };

  const nullableFields = [
    "structure_name",
    "structure_code",
    "description",
    "employee_category",
    "salary_frequency",
    "salary_input_basis",
    "payable_days_basis",
    "round_off_rule",
    "effective_from_month",
    "effective_to_month",
    "payslip_component_grouping"
  ];

  for (const field of nullableFields) {
    payload[field] = normalizeNullableString(payload[field]);
  }

  payload.structure_code = normalizeNullableString(payload.structure_code, { upper: true });
  payload.fixed_monthly_salary = normalizeDecimal(payload.fixed_monthly_salary);
  payload.annual_ctc_reference = normalizeDecimal(payload.annual_ctc_reference);
  payload.default_monthly_days = normalizeInteger(payload.default_monthly_days);
  payload.decimal_precision = normalizeInteger(payload.decimal_precision);
  payload.is_default = normalizeBoolean(payload.is_default, false);
  payload.is_active = normalizeBoolean(payload.is_active, true);
  payload.show_ctc_in_payslip = normalizeBoolean(payload.show_ctc_in_payslip, false);
  payload.show_employer_contributions_in_payslip = normalizeBoolean(payload.show_employer_contributions_in_payslip, false);
  payload.show_ytd_values_in_payslip = normalizeBoolean(payload.show_ytd_values_in_payslip, true);
  payload.show_leave_balance_in_payslip = normalizeBoolean(payload.show_leave_balance_in_payslip, true);
  payload.show_attendance_days_in_payslip = normalizeBoolean(payload.show_attendance_days_in_payslip, true);
  payload.payslip_component_grouping = payload.payslip_component_grouping || "earnings_deductions";

  payload.components = Array.isArray(payload.components)
    ? payload.components.map((component, index) => normalizeSalaryComponentPayload(component || {}, index))
    : [];
  payload.statutory_rules = normalizeSalaryStatutoryRules(payload.statutory_rules || {});

  return payload;
}

export function validateSalaryStructurePayload(payload, saveMode) {
  const errors = {};
  const completedMode = saveMode === "completed";

  if (!hasValue(payload.structure_name)) {
    errors.structure_name = "Structure Name is required.";
  }
  if (!hasValue(payload.structure_code)) {
    errors.structure_code = "Structure Code is required.";
  }
  if (!hasValue(payload.effective_from_month)) {
    errors.effective_from_month = "Effective From Month is required.";
  }

  validateEnum(errors, payload, "employee_category", SALARY_OPTIONS.employee_category, "employee category");
  validateEnum(errors, payload, "salary_frequency", SALARY_OPTIONS.salary_frequency, "salary frequency");
  validateEnum(errors, payload, "salary_input_basis", SALARY_OPTIONS.salary_input_basis, "salary input basis");
  validateEnum(errors, payload, "payable_days_basis", SALARY_OPTIONS.payable_days_basis, "payable days basis");
  validateEnum(errors, payload, "round_off_rule", SALARY_OPTIONS.round_off_rule, "round off rule");
  validateEnum(errors, payload, "payslip_component_grouping", SALARY_OPTIONS.payslip_component_grouping, "payslip component grouping");

  for (const field of ["effective_from_month", "effective_to_month"]) {
    if (payload[field] && !YYYY_MM_RE.test(payload[field])) {
      errors[field] = "Month must be in YYYY-MM format.";
    }
  }

  if (payload.effective_from_month && payload.effective_to_month && payload.effective_to_month < payload.effective_from_month) {
    errors.effective_to_month = "Effective To Month cannot be before Effective From Month.";
  }

  for (const field of ["fixed_monthly_salary", "annual_ctc_reference"]) {
    if (payload[field] !== null && payload[field] !== undefined && payload[field] < 0) {
      errors[field] = `${field === "fixed_monthly_salary" ? "Fixed Monthly Salary" : "Annual CTC Reference"} cannot be negative.`;
    }
  }

  if (payload.decimal_precision !== null && payload.decimal_precision !== undefined && !SALARY_OPTIONS.decimal_precision.has(payload.decimal_precision)) {
    errors.decimal_precision = "Decimal precision must be 0 or 2.";
  }

  if (payload.payable_days_basis === "fixed_30_days") {
    if (payload.default_monthly_days === null || payload.default_monthly_days === undefined) {
      if (completedMode) {
        errors.default_monthly_days = "Default Monthly Days is required for fixed days basis.";
      }
    } else if (payload.default_monthly_days < 1 || payload.default_monthly_days > 31) {
      errors.default_monthly_days = "Default Monthly Days must be between 1 and 31.";
    }
  } else if (payload.default_monthly_days !== null && payload.default_monthly_days !== undefined && (payload.default_monthly_days < 1 || payload.default_monthly_days > 31)) {
    errors.default_monthly_days = "Default Monthly Days must be between 1 and 31.";
  }

  if (payload.is_default && !payload.employee_category) {
    errors.employee_category = "Employee Category is required when marking a structure as default.";
  }

  const statutoryRules = payload.statutory_rules || {};
  if (statutoryRules.pf_deduct_on && !PF_DEDUCT_ON_OPTIONS.has(statutoryRules.pf_deduct_on)) {
    errors["statutory_rules.pf_deduct_on"] = "Select a valid PF deduction basis.";
  }
  if (statutoryRules.tds_tax_regime && !TDS_TAX_REGIME_OPTIONS.has(statutoryRules.tds_tax_regime)) {
    errors["statutory_rules.tds_tax_regime"] = "Select a valid TDS tax regime.";
  }
  for (const [field, label] of [
    ["pf_wage_limit", "PF Wage Limit"],
    ["pf_employee_rate", "PF Employee Rate"],
    ["pf_employer_rate", "PF Employer Rate"],
    ["esi_wage_limit", "ESI Wage Limit"],
    ["esi_disabled_wage_limit", "ESI Disabled Employee Wage Limit"],
    ["esi_employee_rate", "ESI Employee Rate"],
    ["esi_employer_rate", "ESI Employer Rate"],
    ["pt_deduction_amount", "PT Deduction Amount"],
    ["tds_annual_salary_estimate", "Annual Salary Estimate"],
    ["tds_previous_employer_income", "Previous Employer Income"],
    ["tds_previous_tax_paid", "Previous Tax Paid"],
    ["tds_monthly_override", "Monthly TDS Override"]
  ]) {
    const value = statutoryRules[field];
    if (value !== null && value !== undefined && value < 0) {
      errors[`statutory_rules.${field}`] = `${label} cannot be negative.`;
    }
  }

  const activeComponents = payload.components.filter((component) => component.is_active !== false);
  const seenCodes = new Map();

  activeComponents.forEach((component) => {
    const index = payload.components.indexOf(component);
    const prefix = `components.${index}`;
    if (component.component_code) {
      const existingIndex = seenCodes.get(component.component_code);
      if (existingIndex !== undefined) {
        errors[`${prefix}.component_code`] = "Component code must be unique within the salary structure.";
        errors[`components.${existingIndex}.component_code`] = "Component code must be unique within the salary structure.";
      } else {
        seenCodes.set(component.component_code, index);
      }
    }

    if (component.component_type && !SALARY_OPTIONS.component_type.has(component.component_type)) {
      errors[`${prefix}.component_type`] = "Select a valid component type.";
    }

    if (component.calculation_method && !SALARY_OPTIONS.calculation_method.has(component.calculation_method)) {
      errors[`${prefix}.calculation_method`] = "Select a valid calculation method.";
    }

    if (component.statutory_mapping && !SALARY_OPTIONS.statutory_mapping.has(component.statutory_mapping)) {
      errors[`${prefix}.statutory_mapping`] = "Select a valid statutory mapping.";
    }

    if (component.calculation_value !== null && component.calculation_value < 0) {
      errors[`${prefix}.calculation_value`] = "Calculation value cannot be negative.";
    }

    if (component.display_order === null || component.display_order === undefined) {
      if (completedMode) {
        errors[`${prefix}.display_order`] = "Display order is required.";
      }
    } else if (component.display_order < 1) {
      errors[`${prefix}.display_order`] = "Display order must be 1 or greater.";
    }

    if (completedMode) {
      if (!component.component_name) errors[`${prefix}.component_name`] = "Component Name is required.";
      if (!component.component_code) errors[`${prefix}.component_code`] = "Component Code is required.";
      if (!component.component_type) errors[`${prefix}.component_type`] = "Component Type is required.";
      if (!component.calculation_method) errors[`${prefix}.calculation_method`] = "Calculation Method is required.";
    }

    if (component.calculation_method === "statutory_rule" && !component.statutory_mapping && completedMode) {
      errors[`${prefix}.statutory_mapping`] = "Statutory Mapping is required for statutory rule components.";
    }

  });

  const missingRequired = SALARY_REQUIRED_FOR_COMPLETED.filter((field) => !hasValue(payload[field]));
  if (completedMode) {
    for (const field of missingRequired) {
      if (!errors[field]) {
        const label = field.replace(/_/g, " ").replace(/\b\w/g, (char) => char.toUpperCase());
        errors[field] = `${label} is required to mark setup completed.`;
      }
    }
  }

  const hasActiveEarning = activeComponents.some((component) => component.component_type === "earning");
  if (completedMode && !hasActiveEarning) {
    errors.components = "At least one earning component is required to mark setup completed.";
  }

  const componentsComplete = activeComponents.length > 0 && activeComponents.every((component) => {
    const hasRequiredFields = Boolean(
      component.component_name &&
      component.component_code &&
      component.component_type &&
      component.calculation_method &&
      component.display_order
    );
    const statutoryReady = component.calculation_method !== "statutory_rule" || Boolean(component.statutory_mapping);
    return hasRequiredFields && statutoryReady;
  });

  const setupStatus = (
    !missingRequired.length &&
    hasActiveEarning &&
    componentsComplete &&
    !Object.keys(errors).length
  ) ? "completed" : "draft";

  return { errors, setupStatus };
}

import { Router } from "express";

import { pool } from "../config/db.js";
import { createMasterCrudRouter } from "./masterCrudRouter.js";
import { BUSINESS_SETTINGS_MASTER_DEFINITIONS } from "../services/masterDefinitions.js";
import {
  fromCsvIntList,
  fromCsvStringList,
  normalizeCompanyPayload,
  normalizePayoutPayload,
  normalizeSalaryStructurePayload,
  normalizeSaveMode,
  toCsvFromIntList,
  toCsvFromStringList,
  validateCompanyPayload,
  validatePayoutPayload,
  validateSalaryStructurePayload
} from "../services/validation.js";

const router = Router();

const COMPANY_FIELDS = [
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
  "pan",
  "tan",
  "gstin",
  "cin_or_llpin",
  "pf_establishment_code",
  "esic_employer_code",
  "professional_tax_registration_number",
  "labour_welfare_fund_registration_number",
  "logo_url",
  "payslip_footer_text",
  "authorized_signatory_name",
  "authorized_signatory_designation",
  "is_active"
];

const PAYOUT_FIELDS = [
  "configuration_name",
  "payroll_frequency",
  "effective_from_month",
  "effective_to_month",
  "is_default",
  "is_active",
  "payroll_cycle_type",
  "cycle_start_day",
  "cycle_end_day",
  "payout_month",
  "payout_date_type",
  "fixed_payout_day",
  "missing_day_handling",
  "weekend_holiday_adjustment",
  "holiday_calendar_source",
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
  "auto_release_payslip",
  "payslip_release_timing",
  "release_days_after_payout",
  "send_payslip_email_notification",
  "send_employee_app_notification",
  "allow_salary_hold",
  "allow_payroll_reopen_after_lock",
  "auto_lock_payroll_after_payout",
  "lock_after_days",
  "require_approval_before_payout",
  "approval_levels",
  "enable_payroll_reminders",
  "reminder_days_before_payout",
  "reminder_recipients",
  "reminder_message"
];

const SALARY_STRUCTURE_FIELDS = [
  "structure_name",
  "structure_code",
  "description",
  "employee_category",
  "salary_frequency",
  "salary_input_basis",
  "fixed_monthly_salary",
  "annual_ctc_reference",
  "payable_days_basis",
  "default_monthly_days",
  "round_off_rule",
  "decimal_precision",
  "effective_from_month",
  "effective_to_month",
  "is_default",
  "is_active",
  "show_ctc_in_payslip",
  "show_employer_contributions_in_payslip",
  "show_ytd_values_in_payslip",
  "show_leave_balance_in_payslip",
  "show_attendance_days_in_payslip",
  "payslip_component_grouping"
];

const SALARY_COMPONENT_FIELDS = [
  "component_name",
  "component_code",
  "component_type",
  "calculation_method",
  "calculation_value",
  "statutory_mapping",
  "taxable",
  "included_in_gross",
  "included_in_ctc",
  "affect_pf_wages",
  "affect_esi_wages",
  "deduct_from_net_pay",
  "show_in_payslip",
  "display_order",
  "is_active"
];

const SALARY_STATUTORY_RULE_FIELDS = [
  "pf_applicable",
  "existing_pf_member",
  "pf_wage_limit",
  "pf_deduct_on",
  "pf_employee_rate",
  "pf_employer_rate",
  "esi_applicable",
  "esi_wage_limit",
  "esi_disabled_wage_limit",
  "esi_employee_rate",
  "esi_employer_rate",
  "esi_continue_until_period_end",
  "pt_applicable",
  "pt_work_state",
  "pt_salary_slab",
  "pt_deduction_amount",
  "tds_applicable",
  "tds_pan_available",
  "tds_tax_regime",
  "tds_annual_salary_estimate",
  "tds_previous_employer_income",
  "tds_previous_tax_paid",
  "tds_monthly_override"
];

const EMPLOYEE_SALARY_ASSIGNMENT_FIELDS = [
  "employee_id",
  "employee_code",
  "employee_name",
  "department_id",
  "department_name",
  "designation_id",
  "designation_name",
  "salary_structure_id",
  "salary_structure_name",
  "fixed_monthly_salary",
  "annual_ctc",
  "pf_applicable",
  "existing_pf_member",
  "pf_deduct_on",
  "esi_applicable",
  "disabled_employee",
  "pt_applicable",
  "work_state",
  "tds_applicable",
  "tax_regime",
  "pan_available",
  "ot_applicable",
  "payroll_start_month",
  "effective_from",
  "effective_to",
  "status"
];

const ASSIGNMENT_STATUS_VALUES = new Set(["active", "inactive"]);
const ASSIGNMENT_TAX_REGIME_VALUES = new Set(["old", "new"]);
const ASSIGNMENT_PF_DEDUCT_ON_VALUES = new Set(["actual_salary", "wage_ceiling"]);

function parseEntityId(raw) {
  const value = Number.parseInt(String(raw ?? "").trim(), 10);
  if (!Number.isInteger(value) || value <= 0) return null;
  return value;
}

function parseUserId(req) {
  const value = Number.parseInt(String(req.header("x-payroll-user-id") || "").trim(), 10);
  if (!Number.isInteger(value) || value <= 0) return null;
  return value;
}

function parseBoolean(raw, fallback = false) {
  if (raw === null || raw === undefined) return fallback;
  if (typeof raw === "boolean") return raw;
  if (typeof raw === "number") return raw !== 0;
  const text = String(raw).trim().toLowerCase();
  if (["true", "1", "yes", "y", "on"].includes(text)) return true;
  if (["false", "0", "no", "n", "off"].includes(text)) return false;
  return fallback;
}

function nullableString(value) {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  return text ? text : null;
}

function normalizeDecimal(value, fallback = 0) {
  if (value === null || value === undefined || value === "") return fallback;
  if (typeof value === "boolean") return fallback;
  const parsed = Number(String(value).trim());
  return Number.isFinite(parsed) ? parsed : fallback;
}

function toIsoDate(value) {
  if (!value) return null;
  if (value instanceof Date) {
    return value.toISOString().slice(0, 10);
  }
  const raw = String(value).trim();
  if (!raw) return null;
  const parsed = new Date(raw);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString().slice(0, 10);
  }
  return raw;
}

function toIsoDateTime(value) {
  if (!value) return null;
  if (value instanceof Date) {
    return value.toISOString();
  }
  const parsed = new Date(String(value));
  if (Number.isNaN(parsed.getTime())) {
    return String(value);
  }
  return parsed.toISOString();
}

function buildValidationError(errors, message = "Please fix the validation errors.") {
  return {
    status: 422,
    body: {
      detail: {
        message,
        errors
      }
    }
  };
}

function serializeCompanyRow(row) {
  if (!row) return null;
  return {
    ...row,
    date_of_incorporation: toIsoDate(row.date_of_incorporation),
    is_active: Boolean(row.is_active),
    created_at: toIsoDateTime(row.created_at),
    updated_at: toIsoDateTime(row.updated_at)
  };
}

function serializePayoutRow(row) {
  if (!row) return null;
  return {
    ...row,
    is_default: Boolean(row.is_default),
    is_active: Boolean(row.is_active),
    auto_release_payslip: Boolean(row.auto_release_payslip),
    send_payslip_email_notification: Boolean(row.send_payslip_email_notification),
    send_employee_app_notification: Boolean(row.send_employee_app_notification),
    allow_salary_hold: Boolean(row.allow_salary_hold),
    allow_payroll_reopen_after_lock: Boolean(row.allow_payroll_reopen_after_lock),
    auto_lock_payroll_after_payout: Boolean(row.auto_lock_payroll_after_payout),
    require_approval_before_payout: Boolean(row.require_approval_before_payout),
    enable_payroll_reminders: Boolean(row.enable_payroll_reminders),
    reminder_days_before_payout: fromCsvIntList(row.reminder_days_before_payout),
    reminder_recipients: fromCsvStringList(row.reminder_recipients),
    created_at: toIsoDateTime(row.created_at),
    updated_at: toIsoDateTime(row.updated_at)
  };
}

function serializeSalaryComponentRow(row) {
  if (!row) return null;
  return {
    ...row,
    calculation_value: row.calculation_value === null || row.calculation_value === undefined ? null : Number(row.calculation_value),
    taxable: Boolean(row.taxable),
    included_in_gross: Boolean(row.included_in_gross),
    included_in_ctc: Boolean(row.included_in_ctc),
    affect_pf_wages: Boolean(row.affect_pf_wages),
    affect_esi_wages: Boolean(row.affect_esi_wages),
    deduct_from_net_pay: Boolean(row.deduct_from_net_pay),
    show_in_payslip: Boolean(row.show_in_payslip),
    is_active: Boolean(row.is_active),
    created_at: toIsoDateTime(row.created_at),
    updated_at: toIsoDateTime(row.updated_at)
  };
}

function serializeSalaryStatutoryRuleRow(row) {
  if (!row) {
    return {
      pf_applicable: false,
      existing_pf_member: false,
      pf_wage_limit: 15000,
      pf_deduct_on: "wage_ceiling",
      pf_employee_rate: 12,
      pf_employer_rate: 12,
      esi_applicable: false,
      esi_wage_limit: 21000,
      esi_disabled_wage_limit: 25000,
      esi_employee_rate: 0.75,
      esi_employer_rate: 3.25,
      esi_continue_until_period_end: true,
      pt_applicable: false,
      pt_work_state: "Karnataka",
      pt_salary_slab: "",
      pt_deduction_amount: 200,
      tds_applicable: false,
      tds_pan_available: true,
      tds_tax_regime: "new",
      tds_annual_salary_estimate: null,
      tds_previous_employer_income: 0,
      tds_previous_tax_paid: 0,
      tds_monthly_override: null
    };
  }
  const numericFields = [
    "pf_wage_limit",
    "pf_employee_rate",
    "pf_employer_rate",
    "esi_wage_limit",
    "esi_disabled_wage_limit",
    "esi_employee_rate",
    "esi_employer_rate",
    "pt_deduction_amount",
    "tds_annual_salary_estimate",
    "tds_previous_employer_income",
    "tds_previous_tax_paid",
    "tds_monthly_override"
  ];
  const serialized = {
    ...row,
    pf_applicable: Boolean(row.pf_applicable),
    existing_pf_member: Boolean(row.existing_pf_member),
    esi_applicable: Boolean(row.esi_applicable),
    esi_continue_until_period_end: Boolean(row.esi_continue_until_period_end),
    pt_applicable: Boolean(row.pt_applicable),
    tds_applicable: Boolean(row.tds_applicable),
    tds_pan_available: Boolean(row.tds_pan_available),
    created_at: toIsoDateTime(row.created_at),
    updated_at: toIsoDateTime(row.updated_at)
  };
  for (const field of numericFields) {
    serialized[field] = row[field] === null || row[field] === undefined ? null : Number(row[field]);
  }
  return serialized;
}

function serializeSalaryStructureRow(row, components = [], statutoryRules = null) {
  if (!row) return null;
  return {
    ...row,
    fixed_monthly_salary: row.fixed_monthly_salary === null || row.fixed_monthly_salary === undefined ? null : Number(row.fixed_monthly_salary),
    annual_ctc_reference: row.annual_ctc_reference === null || row.annual_ctc_reference === undefined ? null : Number(row.annual_ctc_reference),
    is_default: Boolean(row.is_default),
    is_active: Boolean(row.is_active),
    show_ctc_in_payslip: Boolean(row.show_ctc_in_payslip),
    show_employer_contributions_in_payslip: Boolean(row.show_employer_contributions_in_payslip),
    show_ytd_values_in_payslip: Boolean(row.show_ytd_values_in_payslip),
    show_leave_balance_in_payslip: Boolean(row.show_leave_balance_in_payslip),
    show_attendance_days_in_payslip: Boolean(row.show_attendance_days_in_payslip),
    created_at: toIsoDateTime(row.created_at),
    updated_at: toIsoDateTime(row.updated_at),
    deleted_at: toIsoDateTime(row.deleted_at),
    components: components.map(serializeSalaryComponentRow),
    statutory_rules: serializeSalaryStatutoryRuleRow(statutoryRules)
  };
}

function serializeEmployeeSalaryAssignmentRow(row) {
  if (!row) return null;
  return {
    ...row,
    fixed_monthly_salary: Number(row.fixed_monthly_salary || 0),
    annual_ctc: Number(row.annual_ctc || 0),
    pf_applicable: Boolean(row.pf_applicable),
    existing_pf_member: Boolean(row.existing_pf_member),
    esi_applicable: Boolean(row.esi_applicable),
    disabled_employee: Boolean(row.disabled_employee),
    pt_applicable: Boolean(row.pt_applicable),
    tds_applicable: Boolean(row.tds_applicable),
    pan_available: Boolean(row.pan_available),
    ot_applicable: Boolean(row.ot_applicable),
    created_at: toIsoDateTime(row.created_at),
    updated_at: toIsoDateTime(row.updated_at),
    deleted_at: toIsoDateTime(row.deleted_at)
  };
}

async function assertEntityExists(entityId) {
  const { rowCount } = await pool.query(
    `SELECT 1 FROM companies WHERE id = $1 LIMIT 1`,
    [entityId]
  );
  return rowCount > 0;
}

function buildUpsertSql(tableName, fields) {
  const columns = ["entity_id", ...fields, "setup_status", "created_by", "updated_by"];
  const placeholders = columns.map((_, index) => `$${index + 1}`);
  const updateAssignments = [
    ...fields.map((field) => `${field} = EXCLUDED.${field}`),
    "setup_status = EXCLUDED.setup_status",
    "updated_by = EXCLUDED.updated_by",
    "updated_at = NOW()"
  ];

  return `
    INSERT INTO ${tableName} (${columns.join(", ")})
    VALUES (${placeholders.join(", ")})
    ON CONFLICT (entity_id)
    DO UPDATE SET ${updateAssignments.join(", ")}
    RETURNING *
  `;
}

function buildUpdateSql(tableName, fields) {
  const assignments = [
    ...fields.map((field, index) => `${field} = $${index + 1}`),
    `setup_status = $${fields.length + 1}`,
    `updated_by = $${fields.length + 2}`,
    `updated_at = NOW()`
  ];

  return `
    UPDATE ${tableName}
    SET ${assignments.join(", ")}
    WHERE id = $${fields.length + 3} AND entity_id = $${fields.length + 4}
    RETURNING *
  `;
}

const COMPANY_UPSERT_SQL = buildUpsertSql("payroll_company_details", COMPANY_FIELDS);
const COMPANY_UPDATE_SQL = buildUpdateSql("payroll_company_details", COMPANY_FIELDS);

const PAYOUT_UPSERT_SQL = buildUpsertSql("payroll_payout_settings", PAYOUT_FIELDS);
const PAYOUT_UPDATE_SQL = buildUpdateSql("payroll_payout_settings", PAYOUT_FIELDS);

function buildInsertSql(tableName, fields) {
  const columns = ["entity_id", ...fields, "setup_status", "created_by", "updated_by"];
  const placeholders = columns.map((_, index) => `$${index + 1}`);

  return `
    INSERT INTO ${tableName} (${columns.join(", ")})
    VALUES (${placeholders.join(", ")})
    RETURNING *
  `;
}

const SALARY_STRUCTURE_INSERT_SQL = buildInsertSql("payroll_salary_structures", SALARY_STRUCTURE_FIELDS);
const SALARY_STRUCTURE_UPDATE_SQL = buildUpdateSql("payroll_salary_structures", SALARY_STRUCTURE_FIELDS);

async function getCompanyDetails(entityId) {
  const { rows } = await pool.query(
    `SELECT * FROM payroll_company_details WHERE entity_id = $1 LIMIT 1`,
    [entityId]
  );
  return rows[0] || null;
}

async function getPayoutSettings(entityId) {
  const { rows } = await pool.query(
    `SELECT * FROM payroll_payout_settings WHERE entity_id = $1 LIMIT 1`,
    [entityId]
  );
  return rows[0] || null;
}

async function listSalaryStructures(entityId) {
  const { rows } = await pool.query(
    `
      SELECT *
      FROM payroll_salary_structures
      WHERE entity_id = $1 AND deleted_at IS NULL
      ORDER BY is_default DESC, is_active DESC, updated_at DESC, id DESC
    `,
    [entityId]
  );
  return rows;
}

async function getSalaryStructureWithComponents(recordId, entityId) {
  const structureResult = await pool.query(
    `
      SELECT *
      FROM payroll_salary_structures
      WHERE id = $1 AND entity_id = $2 AND deleted_at IS NULL
      LIMIT 1
    `,
    [recordId, entityId]
  );

  if (!structureResult.rowCount) return null;

  const componentsResult = await pool.query(
    `
      SELECT *
      FROM payroll_salary_components
      WHERE salary_structure_id = $1 AND entity_id = $2
      ORDER BY display_order ASC, id ASC
    `,
    [recordId, entityId]
  );

  const statutoryRulesResult = await pool.query(
    `
      SELECT *
      FROM payroll_salary_statutory_rules
      WHERE salary_structure_id = $1 AND entity_id = $2
      LIMIT 1
    `,
    [recordId, entityId]
  );

  return {
    structure: structureResult.rows[0],
    components: componentsResult.rows,
    statutoryRules: statutoryRulesResult.rows[0] || null
  };
}

async function loadActiveEmployeesForAssignment(entityId) {
  const { rows } = await pool.query(
    `
      SELECT id, record_code, display_name, payload, is_active
      FROM payroll_master_records
      WHERE entity_id = $1
        AND master_type = 'employee'
        AND deleted_at IS NULL
        AND is_active = TRUE
      ORDER BY display_name ASC, id ASC
    `,
    [entityId]
  );
  return rows.map((row) => {
    const payload = row.payload || {};
    return {
      id: row.id,
      employee_id: row.id,
      employee_code: String(payload.employee_code || row.record_code || "").trim().toUpperCase(),
      employee_name: String(payload.display_name || payload.employee_name || row.display_name || "").trim(),
      department_id: parseEntityId(payload.department_id),
      department_name: String(payload.department_name || payload.department || "").trim() || null,
      designation_id: parseEntityId(payload.designation_id),
      designation_name: String(payload.designation_name || payload.designation || "").trim() || null,
      employee_category: payload.employee_category || null
    };
  });
}

async function loadEmployeeForAssignment(entityId, employeeIdOrCode) {
  const employeeId = parseEntityId(employeeIdOrCode);
  const params = [entityId];
  const where = [
    "entity_id = $1",
    "master_type = 'employee'",
    "deleted_at IS NULL",
    "is_active = TRUE"
  ];
  if (employeeId) {
    params.push(employeeId);
    where.push(`id = $${params.length}`);
  } else {
    params.push(String(employeeIdOrCode || "").trim());
    where.push(`(lower(record_code) = lower($${params.length}) OR lower(payload->>'employee_code') = lower($${params.length}))`);
  }
  const { rows } = await pool.query(
    `
      SELECT id, record_code, display_name, payload, is_active
      FROM payroll_master_records
      WHERE ${where.join(" AND ")}
      LIMIT 1
    `,
    params
  );
  const row = rows[0];
  if (!row) return null;
  const payload = row.payload || {};
  return {
    id: row.id,
    employee_id: row.id,
    employee_code: String(payload.employee_code || row.record_code || "").trim().toUpperCase(),
    employee_name: String(payload.display_name || payload.employee_name || row.display_name || "").trim(),
    department_id: parseEntityId(payload.department_id),
    department_name: String(payload.department_name || payload.department || "").trim() || null,
    designation_id: parseEntityId(payload.designation_id),
    designation_name: String(payload.designation_name || payload.designation || "").trim() || null
  };
}

async function loadCompletedSalaryStructure(entityId, salaryStructureIdOrName) {
  const salaryStructureId = parseEntityId(salaryStructureIdOrName);
  const params = [entityId];
  const where = [
    "entity_id = $1",
    "deleted_at IS NULL",
    "is_active = TRUE",
    "setup_status = 'completed'"
  ];
  if (salaryStructureId) {
    params.push(salaryStructureId);
    where.push(`id = $${params.length}`);
  } else {
    params.push(String(salaryStructureIdOrName || "").trim());
    where.push(`(lower(structure_code) = lower($${params.length}) OR lower(structure_name) = lower($${params.length}))`);
  }
  const { rows } = await pool.query(
    `
      SELECT id, structure_name, structure_code
      FROM payroll_salary_structures
      WHERE ${where.join(" AND ")}
      LIMIT 1
    `,
    params
  );
  return rows[0] || null;
}

function normalizeEmployeeSalaryAssignmentPayload(input = {}) {
  const payload = { ...input };
  payload.entity_id = parseEntityId(payload.entity_id);
  payload.employee_id = parseEntityId(payload.employee_id);
  payload.employee_code = nullableString(payload.employee_code)?.toUpperCase() || null;
  payload.employee_name = nullableString(payload.employee_name);
  payload.department_id = parseEntityId(payload.department_id);
  payload.department_name = nullableString(payload.department_name || payload.department);
  payload.designation_id = parseEntityId(payload.designation_id);
  payload.designation_name = nullableString(payload.designation_name || payload.designation);
  payload.salary_structure_id = parseEntityId(payload.salary_structure_id);
  payload.salary_structure_name = nullableString(payload.salary_structure_name || payload.salary_structure);
  payload.fixed_monthly_salary = normalizeDecimal(payload.fixed_monthly_salary ?? payload.monthly_salary, null);
  payload.annual_ctc = normalizeDecimal(payload.annual_ctc, payload.fixed_monthly_salary ? payload.fixed_monthly_salary * 12 : 0);
  payload.pf_applicable = parseBoolean(payload.pf_applicable, false);
  payload.existing_pf_member = parseBoolean(payload.existing_pf_member, false);
  payload.pf_deduct_on = nullableString(payload.pf_deduct_on) || (parseBoolean(payload.deduct_on_actual_salary, false) ? "actual_salary" : "wage_ceiling");
  payload.esi_applicable = parseBoolean(payload.esi_applicable, false);
  payload.disabled_employee = parseBoolean(payload.disabled_employee, false);
  payload.pt_applicable = parseBoolean(payload.pt_applicable, false);
  payload.work_state = nullableString(payload.work_state) || "Karnataka";
  payload.tds_applicable = parseBoolean(payload.tds_applicable, false);
  payload.tax_regime = nullableString(payload.tax_regime) || "new";
  payload.pan_available = parseBoolean(payload.pan_available, true);
  payload.ot_applicable = parseBoolean(payload.ot_applicable, false);
  payload.payroll_start_month = nullableString(payload.payroll_start_month);
  payload.effective_from = nullableString(payload.effective_from);
  payload.effective_to = nullableString(payload.effective_to);
  payload.status = nullableString(payload.status)?.toLowerCase() || "active";
  return payload;
}

async function validateEmployeeSalaryAssignmentPayload(payload, { entityId, recordId = null }) {
  const errors = {};
  if (!payload.employee_id && !payload.employee_code) {
    errors.employee_code = "Employee Code is required.";
  }
  if (!payload.salary_structure_id && !payload.salary_structure_name) {
    errors.salary_structure_id = "Salary Structure is required.";
  }
  if (payload.fixed_monthly_salary === null || payload.fixed_monthly_salary === undefined || payload.fixed_monthly_salary <= 0) {
    errors.fixed_monthly_salary = "Fixed Monthly Salary is required.";
  }
  if (!payload.payroll_start_month) {
    errors.payroll_start_month = "Payroll Start Month is required.";
  }
  if (!payload.effective_from) {
    errors.effective_from = "Effective From Month is required.";
  }
  for (const field of ["payroll_start_month", "effective_from", "effective_to"]) {
    if (payload[field] && !/^\d{4}-(0[1-9]|1[0-2])$/.test(payload[field])) {
      errors[field] = "Month must be in YYYY-MM format.";
    }
  }
  if (payload.effective_from && payload.effective_to && payload.effective_to < payload.effective_from) {
    errors.effective_to = "Effective To cannot be before Effective From.";
  }
  if (!ASSIGNMENT_STATUS_VALUES.has(payload.status)) {
    errors.status = "Select a valid status.";
  }
  if (!ASSIGNMENT_TAX_REGIME_VALUES.has(payload.tax_regime)) {
    errors.tax_regime = "Select a valid tax regime.";
  }
  if (!ASSIGNMENT_PF_DEDUCT_ON_VALUES.has(payload.pf_deduct_on)) {
    errors.pf_deduct_on = "Select a valid PF deduction basis.";
  }

  const employee = await loadEmployeeForAssignment(entityId, payload.employee_id || payload.employee_code);
  if (!employee) {
    errors.employee_code = "Select a valid active employee.";
  } else {
    payload.employee_id = employee.employee_id;
    payload.employee_code = employee.employee_code;
    payload.employee_name = employee.employee_name;
    payload.department_id = employee.department_id;
    payload.department_name = employee.department_name;
    payload.designation_id = employee.designation_id;
    payload.designation_name = employee.designation_name;
  }

  const salaryStructure = await loadCompletedSalaryStructure(entityId, payload.salary_structure_id || payload.salary_structure_name);
  if (!salaryStructure) {
    errors.salary_structure_id = "Select a valid completed salary structure.";
  } else {
    payload.salary_structure_id = salaryStructure.id;
    payload.salary_structure_name = salaryStructure.structure_name || salaryStructure.structure_code;
  }

  if (payload.annual_ctc === null || payload.annual_ctc === undefined || payload.annual_ctc < 0) {
    errors.annual_ctc = "Annual CTC must be zero or greater.";
  }

  if (!Object.keys(errors).length && payload.status === "active") {
    const { rowCount } = await pool.query(
      `
        SELECT 1
        FROM payroll_employee_salary_assignments
        WHERE entity_id = $1
          AND employee_id = $2
          AND status = 'active'
          AND deleted_at IS NULL
          AND ($3::integer IS NULL OR id <> $3::integer)
          AND (
            payroll_start_month = $4
            OR (
              effective_from <= COALESCE($6, '9999-12')
              AND COALESCE(effective_to, '9999-12') >= $5
            )
          )
        LIMIT 1
      `,
      [entityId, payload.employee_id, recordId, payload.payroll_start_month, payload.effective_from, payload.effective_to]
    );
    if (rowCount) {
      errors.employee_code = "One active salary assignment already exists for this employee and payroll month/effective period.";
    }
  }

  return errors;
}

async function listEmployeeSalaryAssignments(entityId) {
  const { rows } = await pool.query(
    `
      SELECT *
      FROM payroll_employee_salary_assignments
      WHERE entity_id = $1 AND deleted_at IS NULL
      ORDER BY status ASC, employee_name ASC, effective_from DESC, id DESC
    `,
    [entityId]
  );
  return rows.map(serializeEmployeeSalaryAssignmentRow);
}

async function getEmployeeSalaryAssignment(entityId, recordId) {
  const { rows } = await pool.query(
    `
      SELECT *
      FROM payroll_employee_salary_assignments
      WHERE id = $1 AND entity_id = $2 AND deleted_at IS NULL
      LIMIT 1
    `,
    [recordId, entityId]
  );
  return serializeEmployeeSalaryAssignmentRow(rows[0]);
}

async function saveEmployeeSalaryAssignment({ payload, entityId, recordId = null, userId = null }) {
  try {
    if (recordId) {
      const current = await pool.query(
        `SELECT id FROM payroll_employee_salary_assignments WHERE id = $1 AND entity_id = $2 AND deleted_at IS NULL LIMIT 1`,
        [recordId, entityId]
      );
      if (!current.rowCount) {
        return { status: 404, body: { detail: "Employee salary assignment not found." } };
      }
      const assignments = [
        ...EMPLOYEE_SALARY_ASSIGNMENT_FIELDS.map((field, index) => `${field} = $${index + 1}`),
        `updated_by = $${EMPLOYEE_SALARY_ASSIGNMENT_FIELDS.length + 1}`,
        `updated_at = NOW()`
      ];
      const values = [
        ...EMPLOYEE_SALARY_ASSIGNMENT_FIELDS.map((field) => payload[field] ?? null),
        userId,
        recordId,
        entityId
      ];
      const updated = await pool.query(
        `
          UPDATE payroll_employee_salary_assignments
          SET ${assignments.join(", ")}
          WHERE id = $${EMPLOYEE_SALARY_ASSIGNMENT_FIELDS.length + 2}
            AND entity_id = $${EMPLOYEE_SALARY_ASSIGNMENT_FIELDS.length + 3}
            AND deleted_at IS NULL
          RETURNING *
        `,
        values
      );
      return { status: 200, row: serializeEmployeeSalaryAssignmentRow(updated.rows[0]) };
    }

    const columns = ["entity_id", ...EMPLOYEE_SALARY_ASSIGNMENT_FIELDS, "created_by", "updated_by"];
    const values = [
      entityId,
      ...EMPLOYEE_SALARY_ASSIGNMENT_FIELDS.map((field) => payload[field] ?? null),
      userId,
      userId
    ];
    const inserted = await pool.query(
      `
        INSERT INTO payroll_employee_salary_assignments (${columns.join(", ")})
        VALUES (${values.map((_, index) => `$${index + 1}`).join(", ")})
        RETURNING *
      `,
      values
    );
    return { status: 200, row: serializeEmployeeSalaryAssignmentRow(inserted.rows[0]) };
  } catch (error) {
    if (error?.code === "23505") {
      return buildValidationError(
        { employee_code: "One active salary assignment already exists for this employee and payroll month." },
        "Duplicate active salary assignment."
      );
    }
    throw error;
  }
}

async function assignmentUsedInPayrollProcessing(entityId, assignment) {
  const tableCheck = await pool.query(`SELECT to_regclass('public.payroll_monthly_processing') AS table_name`);
  if (!tableCheck.rows[0]?.table_name) return false;
  const { rowCount } = await pool.query(
    `
      SELECT 1
      FROM payroll_monthly_processing
      WHERE entity_id = $1
        AND employee_id = $2
        AND payroll_month >= $3
        AND payroll_month <= COALESCE($4, '9999-12')
      LIMIT 1
    `,
    [entityId, assignment.employee_id, assignment.effective_from, assignment.effective_to]
  );
  return rowCount > 0;
}

async function hasDuplicateStructureCode({ entityId, structureCode, recordId = null }) {
  if (!structureCode) return false;
  const { rowCount } = await pool.query(
    `
      SELECT 1
      FROM payroll_salary_structures
      WHERE entity_id = $1
        AND lower(structure_code) = lower($2)
        AND deleted_at IS NULL
        AND ($3::integer IS NULL OR id <> $3::integer)
      LIMIT 1
    `,
    [entityId, structureCode, recordId]
  );
  return rowCount > 0;
}

async function saveCompanyDetails({ payload, entityId, recordId, userId, setupStatus }) {
  const normalizedPayload = {
    ...payload,
    is_active: payload.is_active ?? true
  };

  if (recordId) {
    const current = await pool.query(`SELECT id, entity_id FROM payroll_company_details WHERE id = $1 LIMIT 1`, [recordId]);
    if (!current.rowCount) {
      return { status: 400, body: { detail: "Company details record not found." } };
    }
    if (Number(current.rows[0].entity_id) !== entityId) {
      return { status: 400, body: { detail: "entity_id does not match the selected company details record." } };
    }

    const values = [
      ...COMPANY_FIELDS.map((field) => normalizedPayload[field] ?? null),
      setupStatus,
      userId,
      recordId,
      entityId
    ];

    const updated = await pool.query(COMPANY_UPDATE_SQL, values);
    return { status: 200, row: updated.rows[0] };
  }

  const values = [
    entityId,
    ...COMPANY_FIELDS.map((field) => normalizedPayload[field] ?? null),
    setupStatus,
    userId,
    userId
  ];

  const upserted = await pool.query(COMPANY_UPSERT_SQL, values);
  return { status: 200, row: upserted.rows[0] };
}

async function savePayoutSettings({ payload, entityId, recordId, userId, setupStatus }) {
  const normalizedPayload = {
    ...payload,
    reminder_days_before_payout: toCsvFromIntList(payload.reminder_days_before_payout),
    reminder_recipients: toCsvFromStringList(payload.reminder_recipients)
  };

  if (recordId) {
    const current = await pool.query(`SELECT id, entity_id FROM payroll_payout_settings WHERE id = $1 LIMIT 1`, [recordId]);
    if (!current.rowCount) {
      return { status: 400, body: { detail: "Payout date settings record not found." } };
    }
    if (Number(current.rows[0].entity_id) !== entityId) {
      return { status: 400, body: { detail: "entity_id does not match the selected payout settings record." } };
    }

    const values = [
      ...PAYOUT_FIELDS.map((field) => normalizedPayload[field] ?? null),
      setupStatus,
      userId,
      recordId,
      entityId
    ];

    const updated = await pool.query(PAYOUT_UPDATE_SQL, values);
    return { status: 200, row: updated.rows[0] };
  }

  const values = [
    entityId,
    ...PAYOUT_FIELDS.map((field) => normalizedPayload[field] ?? null),
    setupStatus,
    userId,
    userId
  ];

  const upserted = await pool.query(PAYOUT_UPSERT_SQL, values);
  return { status: 200, row: upserted.rows[0] };
}

function getPersistableSalaryComponents(components) {
  return (components || []).filter((component) => (
    component.component_name ||
    component.component_code ||
    component.component_type ||
    component.calculation_method ||
    component.statutory_mapping ||
    component.calculation_value !== null
  ));
}

async function replaceSalaryComponents({ client, structureId, entityId, components }) {
  await client.query(
    `DELETE FROM payroll_salary_components WHERE salary_structure_id = $1 AND entity_id = $2`,
    [structureId, entityId]
  );

  const rows = [];
  for (const component of getPersistableSalaryComponents(components)) {
    const values = [
      structureId,
      entityId,
      ...SALARY_COMPONENT_FIELDS.map((field) => component[field] ?? null)
    ];
    const placeholders = values.map((_, index) => `$${index + 1}`);
    const inserted = await client.query(
      `
        INSERT INTO payroll_salary_components (
          salary_structure_id,
          entity_id,
          ${SALARY_COMPONENT_FIELDS.join(", ")}
        )
        VALUES (${placeholders.join(", ")})
        RETURNING *
      `,
      values
    );
    rows.push(inserted.rows[0]);
  }

  return rows;
}

async function upsertSalaryStatutoryRules({ client, structureId, entityId, rules = {}, userId }) {
  const values = [
    structureId,
    entityId,
    ...SALARY_STATUTORY_RULE_FIELDS.map((field) => rules[field] ?? null),
    userId,
    userId
  ];
  const insertColumns = [
    "salary_structure_id",
    "entity_id",
    ...SALARY_STATUTORY_RULE_FIELDS,
    "created_by",
    "updated_by"
  ];
  const placeholders = values.map((_, index) => `$${index + 1}`);
  const updateAssignments = [
    ...SALARY_STATUTORY_RULE_FIELDS.map((field) => `${field} = EXCLUDED.${field}`),
    "updated_by = EXCLUDED.updated_by",
    "updated_at = NOW()"
  ];
  const result = await client.query(
    `
      INSERT INTO payroll_salary_statutory_rules (${insertColumns.join(", ")})
      VALUES (${placeholders.join(", ")})
      ON CONFLICT (salary_structure_id)
      DO UPDATE SET ${updateAssignments.join(", ")}
      RETURNING *
    `,
    values
  );
  return result.rows[0] || null;
}

async function saveSalaryStructure({ payload, entityId, recordId, userId, setupStatus }) {
  if (await hasDuplicateStructureCode({ entityId, structureCode: payload.structure_code, recordId })) {
    return buildValidationError({ structure_code: "Structure code already exists for this entity." }, "Structure code already exists for this entity.");
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    if (payload.is_default && payload.is_active && payload.employee_category) {
      await client.query(
        `
          UPDATE payroll_salary_structures
          SET is_default = FALSE, updated_by = $4, updated_at = NOW()
          WHERE entity_id = $1
            AND employee_category = $2
            AND is_default = TRUE
            AND deleted_at IS NULL
            AND ($3::integer IS NULL OR id <> $3::integer)
        `,
        [entityId, payload.employee_category, recordId, userId]
      );
    }

    let structureRow;
    if (recordId) {
      const current = await client.query(
        `SELECT id, entity_id FROM payroll_salary_structures WHERE id = $1 AND deleted_at IS NULL LIMIT 1`,
        [recordId]
      );
      if (!current.rowCount) {
        await client.query("ROLLBACK");
        return { status: 400, body: { detail: "Salary structure record not found." } };
      }
      if (Number(current.rows[0].entity_id) !== entityId) {
        await client.query("ROLLBACK");
        return { status: 400, body: { detail: "entity_id does not match the selected salary structure record." } };
      }

      const values = [
        ...SALARY_STRUCTURE_FIELDS.map((field) => payload[field] ?? null),
        setupStatus,
        userId,
        recordId,
        entityId
      ];
      const updated = await client.query(SALARY_STRUCTURE_UPDATE_SQL, values);
      structureRow = updated.rows[0];
    } else {
      const values = [
        entityId,
        ...SALARY_STRUCTURE_FIELDS.map((field) => payload[field] ?? null),
        setupStatus,
        userId,
        userId
      ];
      const inserted = await client.query(SALARY_STRUCTURE_INSERT_SQL, values);
      structureRow = inserted.rows[0];
    }

    const componentRows = await replaceSalaryComponents({
      client,
      structureId: structureRow.id,
      entityId,
      components: payload.components
    });
    const statutoryRulesRow = await upsertSalaryStatutoryRules({
      client,
      structureId: structureRow.id,
      entityId,
      rules: payload.statutory_rules,
      userId
    });

    await client.query("COMMIT");
    return { status: 200, row: structureRow, components: componentRows, statutoryRules: statutoryRulesRow };
  } catch (error) {
    await client.query("ROLLBACK");
    if (error?.code === "23505") {
      return buildValidationError({ structure_code: "Structure code already exists for this entity." }, "Structure code already exists for this entity.");
    }
    throw error;
  } finally {
    client.release();
  }
}

async function generateDuplicateStructureCode(entityId, baseCode) {
  const cleanBase = String(baseCode || "SALARY_STRUCTURE").replace(/_COPY(_\d+)?$/i, "");
  for (let index = 1; index <= 100; index += 1) {
    const suffix = index === 1 ? "_COPY" : `_COPY_${index}`;
    const candidate = `${cleanBase}${suffix}`;
    if (!(await hasDuplicateStructureCode({ entityId, structureCode: candidate }))) {
      return candidate;
    }
  }
  return `${cleanBase}_COPY_${Date.now()}`;
}

function currentPayrollMonth() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit"
  }).formatToParts(new Date());
  const year = parts.find((part) => part.type === "year")?.value || "";
  const month = parts.find((part) => part.type === "month")?.value || "";
  return `${year}-${month}`;
}

function roundSalaryAmount(value, rule = "nearest_rupee", precision = 0) {
  const factor = 10 ** (Number.isInteger(precision) ? precision : 0);
  const amount = Number.isFinite(value) ? value : 0;
  if (rule === "no_round_off") return Number(amount.toFixed(Number.isInteger(precision) ? precision : 2));
  if (rule === "round_up") return Math.ceil(amount * factor) / factor;
  if (rule === "round_down") return Math.floor(amount * factor) / factor;
  return Math.round(amount * factor) / factor;
}

function calculateAnnualTaxEstimate(taxableIncome, taxRegime) {
  const income = Math.max(0, taxableIncome);
  if (taxRegime === "old") {
    const oldSlabs = [
      [250000, 0],
      [500000, 0.05],
      [1000000, 0.2],
      [Number.POSITIVE_INFINITY, 0.3]
    ];
    let previousLimit = 0;
    let tax = 0;
    for (const [limit, rate] of oldSlabs) {
      if (income > previousLimit) {
        tax += (Math.min(income, limit) - previousLimit) * rate;
      }
      previousLimit = limit;
      if (income <= limit) break;
    }
    return tax * 1.04;
  }

  if (income <= 1200000) return 0;
  const newSlabs = [
    [400000, 0],
    [800000, 0.05],
    [1200000, 0.1],
    [1600000, 0.15],
    [2000000, 0.2],
    [2400000, 0.25],
    [Number.POSITIVE_INFINITY, 0.3]
  ];
  let previousLimit = 0;
  let tax = 0;
  for (const [limit, rate] of newSlabs) {
    if (income > previousLimit) {
      tax += (Math.min(income, limit) - previousLimit) * rate;
    }
    previousLimit = limit;
    if (income <= limit) break;
  }
  return tax * 1.04;
}

function salaryComponentPreviewAmount(component, context) {
  const value = normalizeDecimal(component.calculation_value, 0);
  const method = component.calculation_method;
  if (method === "fixed_amount" || method === "manual_entry" || method === "attendance_based" || method === "overtime_based") {
    return value;
  }
  if (method === "percentage_of_fixed_monthly_salary") {
    return context.fixedMonthlySalary * value / 100;
  }
  if (method === "percentage_of_ctc") {
    return (context.annualCtcReference / 12) * value / 100;
  }
  if (method === "percentage_of_basic") {
    return context.basicAmount * value / 100;
  }
  if (method === "percentage_of_gross") {
    return (context.grossSoFar || context.fixedMonthlySalary) * value / 100;
  }
  return 0;
}

function calculateSalaryPreview(payload) {
  const fixedMonthlySalary = normalizeDecimal(payload.fixed_monthly_salary, 0);
  const annualCtcReference = normalizeDecimal(payload.annual_ctc_reference, fixedMonthlySalary * 12);
  const precision = Number.isInteger(payload.decimal_precision) ? payload.decimal_precision : 0;
  const roundRule = payload.round_off_rule || "nearest_rupee";
  const components = (payload.components || [])
    .filter((component) => component.is_active !== false)
    .sort((first, second) => Number(first.display_order || 0) - Number(second.display_order || 0));
  const statutoryRules = payload.statutory_rules || {};

  let basicAmount = 0;
  const basicComponent = components.find((component) => (
    component.component_type === "earning" &&
    (["BASIC", "BASIC_DA"].includes(String(component.component_code || "").toUpperCase()) || String(component.component_name || "").trim().toLowerCase().startsWith("basic"))
  ));
  if (basicComponent) {
    basicAmount = roundSalaryAmount(salaryComponentPreviewAmount(basicComponent, {
      fixedMonthlySalary,
      annualCtcReference,
      basicAmount: 0,
      grossSoFar: 0
    }), roundRule, precision);
  }

  const earningLines = [];
  let grossSoFar = 0;
  for (const component of components.filter((item) => item.component_type === "earning")) {
    const context = { fixedMonthlySalary, annualCtcReference, basicAmount, grossSoFar };
    const amount = roundSalaryAmount(salaryComponentPreviewAmount(component, context), roundRule, precision);
    grossSoFar += component.included_in_gross === false ? 0 : amount;
    earningLines.push({
      component_code: component.component_code,
      component_name: component.component_name,
      amount
    });
  }

  if (!basicAmount) {
    basicAmount = earningLines.find((line) => ["BASIC", "BASIC_DA"].includes(String(line.component_code || "").toUpperCase()))?.amount || 0;
  }
  const earningsTotal = roundSalaryAmount(earningLines.reduce((sum, line) => sum + line.amount, 0), roundRule, precision);
  const grossSalary = roundSalaryAmount(grossSoFar || earningsTotal, roundRule, precision);
  const pfWages = components
    .filter((component) => component.component_type === "earning" && component.affect_pf_wages)
    .reduce((sum, component) => sum + (earningLines.find((line) => line.component_code === component.component_code)?.amount || 0), 0) || basicAmount;
  const esiWages = components
    .filter((component) => component.component_type === "earning" && component.affect_esi_wages)
    .reduce((sum, component) => sum + (earningLines.find((line) => line.component_code === component.component_code)?.amount || 0), 0) || grossSalary;

  const pfBase = statutoryRules.pf_deduct_on === "actual_basic_da"
    ? pfWages
    : Math.min(pfWages, normalizeDecimal(statutoryRules.pf_wage_limit, 15000));
  const pfEmployee = statutoryRules.pf_applicable ? roundSalaryAmount(pfBase * normalizeDecimal(statutoryRules.pf_employee_rate, 12) / 100, roundRule, precision) : 0;
  const pfEmployer = statutoryRules.pf_applicable ? roundSalaryAmount(pfBase * normalizeDecimal(statutoryRules.pf_employer_rate, 12) / 100, roundRule, precision) : 0;
  const esiAllowed = statutoryRules.esi_applicable && esiWages <= normalizeDecimal(statutoryRules.esi_wage_limit, 21000);
  const esiEmployee = esiAllowed ? roundSalaryAmount(esiWages * normalizeDecimal(statutoryRules.esi_employee_rate, 0.75) / 100, roundRule, precision) : 0;
  const esiEmployer = esiAllowed ? roundSalaryAmount(esiWages * normalizeDecimal(statutoryRules.esi_employer_rate, 3.25) / 100, roundRule, precision) : 0;
  const isKarnatakaPt = String(statutoryRules.pt_work_state || "").trim().toLowerCase() === "karnataka";
  const professionalTax = statutoryRules.pt_applicable && isKarnatakaPt && fixedMonthlySalary >= 25000
    ? roundSalaryAmount(normalizeDecimal(statutoryRules.pt_deduction_amount, 200), roundRule, precision)
    : statutoryRules.pt_applicable && !isKarnatakaPt
      ? roundSalaryAmount(normalizeDecimal(statutoryRules.pt_deduction_amount, 0), roundRule, precision)
      : 0;
  const tdsAnnualSalary = normalizeDecimal(statutoryRules.tds_annual_salary_estimate, annualCtcReference);
  const annualTax = statutoryRules.tds_applicable
    ? calculateAnnualTaxEstimate(tdsAnnualSalary + normalizeDecimal(statutoryRules.tds_previous_employer_income, 0), statutoryRules.tds_tax_regime || "new")
    : 0;
  const tds = statutoryRules.tds_applicable
    ? statutoryRules.tds_monthly_override !== null && statutoryRules.tds_monthly_override !== undefined
      ? roundSalaryAmount(normalizeDecimal(statutoryRules.tds_monthly_override, 0), roundRule, precision)
      : roundSalaryAmount(Math.max(0, annualTax - normalizeDecimal(statutoryRules.tds_previous_tax_paid, 0)) / 12, roundRule, precision)
    : 0;

  const statutoryDeductionByMapping = {
    pf_employee: pfEmployee,
    esi_employee: esiEmployee,
    professional_tax: professionalTax,
    tds
  };
  const statutoryEmployerByMapping = {
    pf_employer: pfEmployer,
    esi_employer: esiEmployer,
    gratuity: 0
  };

  const deductionLines = [];
  for (const component of components.filter((item) => item.component_type === "deduction")) {
    const statutoryAmount = component.calculation_method === "statutory_rule"
      ? statutoryDeductionByMapping[component.statutory_mapping] || 0
      : salaryComponentPreviewAmount(component, { fixedMonthlySalary, annualCtcReference, basicAmount, grossSoFar: grossSalary });
    deductionLines.push({
      component_code: component.component_code,
      component_name: component.component_name,
      amount: component.deduct_from_net_pay === false ? 0 : roundSalaryAmount(statutoryAmount, roundRule, precision)
    });
  }

  const employerContributionLines = [];
  for (const component of components.filter((item) => item.component_type === "employer_contribution")) {
    const statutoryAmount = component.calculation_method === "statutory_rule"
      ? statutoryEmployerByMapping[component.statutory_mapping] || 0
      : salaryComponentPreviewAmount(component, { fixedMonthlySalary, annualCtcReference, basicAmount, grossSoFar: grossSalary });
    employerContributionLines.push({
      component_code: component.component_code,
      component_name: component.component_name,
      amount: roundSalaryAmount(statutoryAmount, roundRule, precision)
    });
  }

  const employeeDeductions = roundSalaryAmount(deductionLines.reduce((sum, line) => sum + line.amount, 0), roundRule, precision);
  const employerContributions = roundSalaryAmount(employerContributionLines.reduce((sum, line) => sum + line.amount, 0), roundRule, precision);
  const netPayEstimate = roundSalaryAmount(grossSalary - employeeDeductions, roundRule, precision);

  return {
    fixed_monthly_salary: fixedMonthlySalary,
    earnings_total: earningsTotal,
    gross_salary: grossSalary,
    employee_deductions: employeeDeductions,
    employer_contributions: employerContributions,
    annual_ctc_reference: annualCtcReference,
    net_pay_estimate: netPayEstimate,
    lines: {
      earnings: earningLines,
      deductions: deductionLines,
      employer_contributions: employerContributionLines
    },
    statutory_preview: {
      pf_employee: pfEmployee,
      pf_employer: pfEmployer,
      esi_employee: esiEmployee,
      esi_employer: esiEmployer,
      professional_tax: professionalTax,
      tds
    }
  };
}

function normalizeImportHeader(value) {
  return String(value || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
}

function readImportValue(row, ...keys) {
  const normalized = {};
  for (const [key, value] of Object.entries(row || {})) {
    normalized[normalizeImportHeader(key)] = value;
  }
  for (const key of keys) {
    const value = normalized[normalizeImportHeader(key)];
    if (value !== undefined && value !== null && String(value).trim() !== "") return value;
  }
  return "";
}

function normalizeImportComponentType(value) {
  const token = String(value || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "_");
  if (["earning", "earnings"].includes(token)) return "earning";
  if (["deduction", "deductions"].includes(token)) return "deduction";
  if (["employer_contribution", "employer_contributions", "employer"].includes(token)) return "employer_contribution";
  return "";
}

function normalizeImportCalculationMethod(value) {
  const token = String(value || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "_");
  const aliases = {
    fixed_amount: "fixed_amount",
    percentage_of_fixed_monthly_salary: "percentage_of_fixed_monthly_salary",
    percentage_of_monthly_salary: "percentage_of_fixed_monthly_salary",
    percentage_of_basic: "percentage_of_basic",
    percentage_of_ctc: "percentage_of_ctc",
    percentage_of_gross: "percentage_of_gross",
    percentage_of_gross_salary: "percentage_of_gross",
    manual_input: "manual_entry",
    manual_entry: "manual_entry",
    attendance_based: "attendance_based",
    overtime_based: "overtime_based",
    statutory_rule: "statutory_rule"
  };
  return aliases[token] || token;
}

function buildImportPayloads(rows) {
  const grouped = new Map();
  const rowErrors = [];

  rows.forEach((row, index) => {
    const rowNumber = index + 2;
    const structureName = String(readImportValue(row, "Structure Name")).trim();
    const structureCode = String(readImportValue(row, "Structure Code")).trim().toUpperCase();
    const componentType = normalizeImportComponentType(readImportValue(row, "Component Type"));
    const componentName = String(readImportValue(row, "Component Name")).trim();
    const componentCode = String(readImportValue(row, "Component Code")).trim().toUpperCase();
    const calculationMethod = normalizeImportCalculationMethod(readImportValue(row, "Calculation Method"));
    const calculationValueRaw = readImportValue(row, "Value");
    const displayOrderRaw = readImportValue(row, "Display Order");
    const errors = [];

    if (!structureName) errors.push("Structure Name is required.");
    if (!structureCode) errors.push("Structure Code is required.");
    if (!componentType) errors.push("Component Type must be Earning, Deduction, or Employer Contribution.");
    if (!componentName) errors.push("Component Name is required.");
    if (!componentCode) errors.push("Component Code is required.");
    if (!calculationMethod) errors.push("Calculation Method is required.");
    if (calculationValueRaw !== "" && !Number.isFinite(Number(calculationValueRaw))) errors.push("Value must be numeric.");
    if (displayOrderRaw !== "" && !Number.isInteger(Number(displayOrderRaw))) errors.push("Display Order must be numeric.");

    if (errors.length) {
      rowErrors.push({ row_number: rowNumber, errors });
      return;
    }

    if (!grouped.has(structureCode)) {
      grouped.set(structureCode, {
        structure_name: structureName,
        structure_code: structureCode,
        employee_category: "permanent_employee",
        salary_frequency: "monthly",
        salary_input_basis: "fixed_monthly_salary",
        payable_days_basis: "calendar_days",
        round_off_rule: "nearest_rupee",
        decimal_precision: 0,
        effective_from_month: currentPayrollMonth(),
        is_default: false,
        is_active: true,
        show_ctc_in_payslip: false,
        show_employer_contributions_in_payslip: false,
        show_ytd_values_in_payslip: true,
        show_leave_balance_in_payslip: true,
        show_attendance_days_in_payslip: true,
        payslip_component_grouping: "earnings_deductions",
        statutory_rules: {},
        components: []
      });
    }

    grouped.get(structureCode).components.push({
      component_name: componentName,
      component_code: componentCode,
      component_type: componentType,
      calculation_method: calculationMethod,
      calculation_value: calculationValueRaw === "" ? null : Number(calculationValueRaw),
      taxable: parseBoolean(readImportValue(row, "Taxable"), componentType === "earning"),
      included_in_gross: parseBoolean(readImportValue(row, "Included in Gross"), componentType === "earning"),
      included_in_ctc: parseBoolean(readImportValue(row, "Included in CTC"), componentType !== "deduction"),
      show_in_payslip: parseBoolean(readImportValue(row, "Show in Payslip"), true),
      is_active: parseBoolean(readImportValue(row, "Active"), true),
      display_order: displayOrderRaw === "" ? grouped.get(structureCode).components.length + 1 : Number(displayOrderRaw),
      deduct_from_net_pay: componentType === "deduction",
      statutory_mapping: ""
    });
  });

  return { payloads: [...grouped.values()], rowErrors };
}

async function findSalaryStructureByCode(entityId, structureCode) {
  if (!structureCode) return null;
  const { rows } = await pool.query(
    `
      SELECT *
      FROM payroll_salary_structures
      WHERE entity_id = $1 AND lower(structure_code) = lower($2) AND deleted_at IS NULL
      LIMIT 1
    `,
    [entityId, structureCode]
  );
  return rows[0] || null;
}

async function createSalaryImportLog({ entityId, fileName, totalRows, validRows, errorRows, status, errors, payload, userId }) {
  const { rows } = await pool.query(
    `
      INSERT INTO payroll_salary_import_logs (
        entity_id, file_name, total_rows, valid_rows, error_rows, status, errors, payload, created_by, updated_by
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9, $10)
      RETURNING *
    `,
    [entityId, fileName, totalRows, validRows, errorRows, status, JSON.stringify(errors || []), JSON.stringify(payload || {}), userId, userId]
  );
  return rows[0] || null;
}

function salaryExportColumns(scope) {
  if (scope === "components") {
    return ["Structure Code", "Structure Name", "Component Type", "Component Name", "Component Code", "Calculation Method", "Value", "Display Order", "Taxable", "Included in Gross", "Included in CTC", "Show in Payslip", "Active"];
  }
  if (scope === "details") {
    return ["Structure Name", "Structure Code", "Employee Category", "Salary Frequency", "Salary Input Basis", "Fixed Monthly Salary", "Annual CTC Reference", "Effective From", "Effective To", "Status", "Active", "Default"];
  }
  return ["Structure Name", "Structure Code", "Employee Category", "Salary Frequency", "Salary Input Basis", "Effective From", "Status", "Active", "Default"];
}

function toExportRow(scope, structure, component = null) {
  if (scope === "components") {
    return {
      "Structure Code": structure.structure_code || "",
      "Structure Name": structure.structure_name || "",
      "Component Type": component?.component_type || "",
      "Component Name": component?.component_name || "",
      "Component Code": component?.component_code || "",
      "Calculation Method": component?.calculation_method || "",
      "Value": component?.calculation_value ?? "",
      "Display Order": component?.display_order ?? "",
      "Taxable": component?.taxable ?? "",
      "Included in Gross": component?.included_in_gross ?? "",
      "Included in CTC": component?.included_in_ctc ?? "",
      "Show in Payslip": component?.show_in_payslip ?? "",
      "Active": component?.is_active ?? ""
    };
  }
  return {
    "Structure Name": structure.structure_name || "",
    "Structure Code": structure.structure_code || "",
    "Employee Category": structure.employee_category || "",
    "Salary Frequency": structure.salary_frequency || "",
    "Salary Input Basis": structure.salary_input_basis || "",
    "Fixed Monthly Salary": structure.fixed_monthly_salary ?? "",
    "Annual CTC Reference": structure.annual_ctc_reference ?? "",
    "Effective From": structure.effective_from_month || "",
    "Effective To": structure.effective_to_month || "",
    "Status": structure.setup_status || "",
    "Active": structure.is_active,
    "Default": structure.is_default
  };
}

router.get("/company-details", async (req, res, next) => {
  try {
    const entityId = parseEntityId(req.query.entity_id);
    if (!entityId) {
      res.status(400).json({ detail: "entity_id is required." });
      return;
    }

    if (!(await assertEntityExists(entityId))) {
      res.status(400).json({ detail: "Selected entity does not exist." });
      return;
    }

    const row = await getCompanyDetails(entityId);
    if (!row) {
      res.json({
        success: true,
        data: null,
        message: "Company details not configured for this entity."
      });
      return;
    }

    res.json({ success: true, data: serializeCompanyRow(row) });
  } catch (error) {
    next(error);
  }
});

router.post("/company-details", async (req, res, next) => {
  try {
    const payload = normalizeCompanyPayload(req.body || {});
    const entityId = parseEntityId(payload.entity_id);
    if (!entityId) {
      res.status(400).json({ detail: "entity_id is required." });
      return;
    }

    if (!(await assertEntityExists(entityId))) {
      res.status(400).json({ detail: "Selected entity does not exist." });
      return;
    }

    const saveMode = normalizeSaveMode(payload.save_mode);
    const { errors, setupStatus } = validateCompanyPayload(payload, saveMode);
    if (Object.keys(errors).length) {
      const validation = buildValidationError(errors);
      res.status(validation.status).json(validation.body);
      return;
    }

    const result = await saveCompanyDetails({
      payload,
      entityId,
      recordId: null,
      userId: parseUserId(req),
      setupStatus
    });

    if (!result.row) {
      res.status(result.status || 500).json(result.body || { detail: "Unable to save company details." });
      return;
    }

    const row = serializeCompanyRow(result.row);
    res.json({
      success: true,
      data: row,
      message: row.setup_status === "completed" ? "Company details completed successfully." : "Company details saved successfully."
    });
  } catch (error) {
    next(error);
  }
});

router.put("/company-details/:id", async (req, res, next) => {
  try {
    const recordId = parseEntityId(req.params.id);
    if (!recordId) {
      res.status(400).json({ detail: "Valid record id is required." });
      return;
    }

    const payload = normalizeCompanyPayload(req.body || {});
    const entityId = parseEntityId(payload.entity_id);
    if (!entityId) {
      res.status(400).json({ detail: "entity_id is required." });
      return;
    }

    if (!(await assertEntityExists(entityId))) {
      res.status(400).json({ detail: "Selected entity does not exist." });
      return;
    }

    const saveMode = normalizeSaveMode(payload.save_mode);
    const { errors, setupStatus } = validateCompanyPayload(payload, saveMode);
    if (Object.keys(errors).length) {
      const validation = buildValidationError(errors);
      res.status(validation.status).json(validation.body);
      return;
    }

    const result = await saveCompanyDetails({
      payload,
      entityId,
      recordId,
      userId: parseUserId(req),
      setupStatus
    });

    if (!result.row) {
      res.status(result.status || 500).json(result.body || { detail: "Unable to update company details." });
      return;
    }

    const row = serializeCompanyRow(result.row);
    res.json({
      success: true,
      data: row,
      message: row.setup_status === "completed" ? "Company details completed successfully." : "Company details saved successfully."
    });
  } catch (error) {
    next(error);
  }
});

router.post("/company-details/logo", (_req, res) => {
  res.status(501).json({ detail: "Logo upload will be enabled in next phase." });
});

router.get("/payout-date", async (req, res, next) => {
  try {
    const entityId = parseEntityId(req.query.entity_id);
    if (!entityId) {
      res.status(400).json({ detail: "entity_id is required." });
      return;
    }

    if (!(await assertEntityExists(entityId))) {
      res.status(400).json({ detail: "Selected entity does not exist." });
      return;
    }

    const row = await getPayoutSettings(entityId);
    if (!row) {
      res.json({
        success: true,
        data: null,
        message: "Payout date settings are not configured for this entity."
      });
      return;
    }

    res.json({ success: true, data: serializePayoutRow(row) });
  } catch (error) {
    next(error);
  }
});

router.post("/payout-date", async (req, res, next) => {
  try {
    const payload = normalizePayoutPayload(req.body || {});
    const entityId = parseEntityId(payload.entity_id);
    if (!entityId) {
      res.status(400).json({ detail: "entity_id is required." });
      return;
    }

    if (!(await assertEntityExists(entityId))) {
      res.status(400).json({ detail: "Selected entity does not exist." });
      return;
    }

    const saveMode = normalizeSaveMode(payload.save_mode);
    const { errors, setupStatus } = validatePayoutPayload(payload, saveMode);
    if (Object.keys(errors).length) {
      const validation = buildValidationError(errors);
      res.status(validation.status).json(validation.body);
      return;
    }

    const result = await savePayoutSettings({
      payload,
      entityId,
      recordId: null,
      userId: parseUserId(req),
      setupStatus
    });

    if (!result.row) {
      res.status(result.status || 500).json(result.body || { detail: "Unable to save payout date settings." });
      return;
    }

    const row = serializePayoutRow(result.row);
    res.json({
      success: true,
      data: row,
      message: row.setup_status === "completed" ? "Payout date setup completed successfully." : "Payout date settings saved successfully."
    });
  } catch (error) {
    next(error);
  }
});

router.put("/payout-date/:id", async (req, res, next) => {
  try {
    const recordId = parseEntityId(req.params.id);
    if (!recordId) {
      res.status(400).json({ detail: "Valid record id is required." });
      return;
    }

    const payload = normalizePayoutPayload(req.body || {});
    const entityId = parseEntityId(payload.entity_id);
    if (!entityId) {
      res.status(400).json({ detail: "entity_id is required." });
      return;
    }

    if (!(await assertEntityExists(entityId))) {
      res.status(400).json({ detail: "Selected entity does not exist." });
      return;
    }

    const saveMode = normalizeSaveMode(payload.save_mode);
    const { errors, setupStatus } = validatePayoutPayload(payload, saveMode);
    if (Object.keys(errors).length) {
      const validation = buildValidationError(errors);
      res.status(validation.status).json(validation.body);
      return;
    }

    const result = await savePayoutSettings({
      payload,
      entityId,
      recordId,
      userId: parseUserId(req),
      setupStatus
    });

    if (!result.row) {
      res.status(result.status || 500).json(result.body || { detail: "Unable to update payout date settings." });
      return;
    }

    const row = serializePayoutRow(result.row);
    res.json({
      success: true,
      data: row,
      message: row.setup_status === "completed" ? "Payout date setup completed successfully." : "Payout date settings saved successfully."
    });
  } catch (error) {
    next(error);
  }
});

router.get("/salary-assignments/options", async (req, res, next) => {
  try {
    const entityId = parseEntityId(req.query.entity_id);
    if (!entityId) {
      res.status(400).json({ detail: "entity_id is required." });
      return;
    }
    if (!(await assertEntityExists(entityId))) {
      res.status(400).json({ detail: "Selected entity does not exist." });
      return;
    }
    const employees = await loadActiveEmployeesForAssignment(entityId);
    const { rows: structures } = await pool.query(
      `
        SELECT id, structure_name, structure_code
        FROM payroll_salary_structures
        WHERE entity_id = $1
          AND deleted_at IS NULL
          AND is_active = TRUE
          AND setup_status = 'completed'
        ORDER BY structure_name ASC, id ASC
      `,
      [entityId]
    );
    res.json({ success: true, data: { employees, salary_structures: structures } });
  } catch (error) {
    next(error);
  }
});

router.get("/salary-assignments", async (req, res, next) => {
  try {
    const entityId = parseEntityId(req.query.entity_id);
    if (!entityId) {
      res.status(400).json({ detail: "entity_id is required." });
      return;
    }
    if (!(await assertEntityExists(entityId))) {
      res.status(400).json({ detail: "Selected entity does not exist." });
      return;
    }
    res.json({ success: true, data: await listEmployeeSalaryAssignments(entityId) });
  } catch (error) {
    next(error);
  }
});

router.get("/salary-assignments/export", async (req, res, next) => {
  try {
    const entityId = parseEntityId(req.query.entity_id);
    if (!entityId) {
      res.status(400).json({ detail: "entity_id is required." });
      return;
    }
    if (!(await assertEntityExists(entityId))) {
      res.status(400).json({ detail: "Selected entity does not exist." });
      return;
    }
    const rows = (await listEmployeeSalaryAssignments(entityId)).map((assignment) => ({
      "Employee Code": assignment.employee_code || "",
      "Employee Name": assignment.employee_name || "",
      "Department": assignment.department_name || "",
      "Designation": assignment.designation_name || "",
      "Salary Structure": assignment.salary_structure_name || "",
      "Monthly Salary": assignment.fixed_monthly_salary,
      "Annual CTC": assignment.annual_ctc,
      "PF": assignment.pf_applicable,
      "ESI": assignment.esi_applicable,
      "PT": assignment.pt_applicable,
      "TDS": assignment.tds_applicable,
      "OT": assignment.ot_applicable,
      "Effective From": assignment.effective_from || "",
      "Effective To": assignment.effective_to || "",
      "Status": assignment.status || ""
    }));
    res.json({
      success: true,
      data: {
        columns: [
          "Employee Code",
          "Employee Name",
          "Department",
          "Designation",
          "Salary Structure",
          "Monthly Salary",
          "Annual CTC",
          "PF",
          "ESI",
          "PT",
          "TDS",
          "OT",
          "Effective From",
          "Effective To",
          "Status"
        ],
        rows
      }
    });
  } catch (error) {
    next(error);
  }
});

router.post("/salary-assignments/import", async (req, res, next) => {
  try {
    const entityId = parseEntityId(req.body?.entity_id);
    if (!entityId) {
      res.status(400).json({ detail: "entity_id is required." });
      return;
    }
    if (!(await assertEntityExists(entityId))) {
      res.status(400).json({ detail: "Selected entity does not exist." });
      return;
    }

    const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
    const commit = parseBoolean(req.body?.commit, false);
    const rowErrors = [];
    const validPayloads = [];
    const seenImportKeys = new Map();

    for (const [index, row] of rows.entries()) {
      const rowNumber = index + 2;
      const payload = normalizeEmployeeSalaryAssignmentPayload({
        entity_id: entityId,
        employee_code: readImportValue(row, "Employee Code"),
        employee_name: readImportValue(row, "Employee Name"),
        salary_structure_name: readImportValue(row, "Salary Structure"),
        fixed_monthly_salary: readImportValue(row, "Monthly Salary", "Fixed Monthly Salary"),
        annual_ctc: readImportValue(row, "Annual CTC"),
        pf_applicable: readImportValue(row, "PF Applicable", "PF"),
        esi_applicable: readImportValue(row, "ESI Applicable", "ESI"),
        pt_applicable: readImportValue(row, "PT Applicable", "PT"),
        tds_applicable: readImportValue(row, "TDS Applicable", "TDS"),
        ot_applicable: readImportValue(row, "OT Applicable", "OT"),
        payroll_start_month: readImportValue(row, "Payroll Start Month"),
        effective_from: readImportValue(row, "Effective From"),
        effective_to: readImportValue(row, "Effective To"),
        status: "active"
      });
      const errors = await validateEmployeeSalaryAssignmentPayload(payload, { entityId });
      const importKey = `${payload.employee_code || ""}|${payload.payroll_start_month || ""}|${payload.effective_from || ""}`.toLowerCase();
      if (importKey !== "||" && seenImportKeys.has(importKey)) {
        errors.employee_code = `Duplicate row in import file. First duplicate appears on row ${seenImportKeys.get(importKey)}.`;
      } else {
        seenImportKeys.set(importKey, rowNumber);
      }
      if (Object.keys(errors).length) {
        rowErrors.push({ row_number: rowNumber, employee_code: payload.employee_code || "", errors: Object.values(errors) });
      } else {
        validPayloads.push(payload);
      }
    }

    const imported = [];
    if (commit) {
      for (const payload of validPayloads) {
        const result = await saveEmployeeSalaryAssignment({ payload, entityId, userId: parseUserId(req) });
        if (!result.row) {
          rowErrors.push({ row_number: null, employee_code: payload.employee_code || "", errors: [result.body?.detail || "Unable to import assignment."] });
          continue;
        }
        imported.push(result.row);
      }
    }

    res.json({
      success: true,
      data: {
        total_rows: rows.length,
        valid_rows: validPayloads.length,
        error_rows: rowErrors.length,
        row_errors: rowErrors,
        imported
      },
      message: commit
        ? rowErrors.length
          ? "Valid salary assignments imported. Invalid rows were rejected."
          : "Employee salary assignment import completed successfully."
        : "Employee salary assignment import preview completed."
    });
  } catch (error) {
    next(error);
  }
});

router.get("/salary-assignments/:id", async (req, res, next) => {
  try {
    const entityId = parseEntityId(req.query.entity_id);
    const recordId = parseEntityId(req.params.id);
    if (!entityId) {
      res.status(400).json({ detail: "entity_id is required." });
      return;
    }
    if (!recordId) {
      res.status(400).json({ detail: "Valid assignment id is required." });
      return;
    }
    const assignment = await getEmployeeSalaryAssignment(entityId, recordId);
    if (!assignment) {
      res.status(404).json({ detail: "Employee salary assignment not found." });
      return;
    }
    res.json({ success: true, data: assignment });
  } catch (error) {
    next(error);
  }
});

router.post("/salary-assignments", async (req, res, next) => {
  try {
    const payload = normalizeEmployeeSalaryAssignmentPayload(req.body || {});
    const entityId = parseEntityId(payload.entity_id);
    if (!entityId) {
      res.status(400).json({ detail: "entity_id is required." });
      return;
    }
    if (!(await assertEntityExists(entityId))) {
      res.status(400).json({ detail: "Selected entity does not exist." });
      return;
    }
    const errors = await validateEmployeeSalaryAssignmentPayload(payload, { entityId });
    if (Object.keys(errors).length) {
      const validation = buildValidationError(errors);
      res.status(validation.status).json(validation.body);
      return;
    }
    const result = await saveEmployeeSalaryAssignment({ payload, entityId, userId: parseUserId(req) });
    if (!result.row) {
      res.status(result.status || 500).json(result.body || { detail: "Unable to save employee salary assignment." });
      return;
    }
    res.json({ success: true, data: result.row, message: "Employee salary assignment saved successfully." });
  } catch (error) {
    next(error);
  }
});

router.put("/salary-assignments/:id", async (req, res, next) => {
  try {
    const recordId = parseEntityId(req.params.id);
    const payload = normalizeEmployeeSalaryAssignmentPayload(req.body || {});
    const entityId = parseEntityId(payload.entity_id);
    if (!entityId) {
      res.status(400).json({ detail: "entity_id is required." });
      return;
    }
    if (!recordId) {
      res.status(400).json({ detail: "Valid assignment id is required." });
      return;
    }
    if (!(await assertEntityExists(entityId))) {
      res.status(400).json({ detail: "Selected entity does not exist." });
      return;
    }
    const errors = await validateEmployeeSalaryAssignmentPayload(payload, { entityId, recordId });
    if (Object.keys(errors).length) {
      const validation = buildValidationError(errors);
      res.status(validation.status).json(validation.body);
      return;
    }
    const result = await saveEmployeeSalaryAssignment({ payload, entityId, recordId, userId: parseUserId(req) });
    if (!result.row) {
      res.status(result.status || 500).json(result.body || { detail: "Unable to update employee salary assignment." });
      return;
    }
    res.json({ success: true, data: result.row, message: "Employee salary assignment updated successfully." });
  } catch (error) {
    next(error);
  }
});

router.delete("/salary-assignments/:id", async (req, res, next) => {
  try {
    const entityId = parseEntityId(req.query.entity_id ?? req.body?.entity_id);
    const recordId = parseEntityId(req.params.id);
    if (!entityId) {
      res.status(400).json({ detail: "entity_id is required." });
      return;
    }
    if (!recordId) {
      res.status(400).json({ detail: "Valid assignment id is required." });
      return;
    }
    const assignment = await getEmployeeSalaryAssignment(entityId, recordId);
    if (!assignment) {
      res.status(404).json({ detail: "Employee salary assignment not found." });
      return;
    }
    if (await assignmentUsedInPayrollProcessing(entityId, assignment)) {
      res.status(409).json({ detail: "Assignment already used in payroll processing and cannot be deleted." });
      return;
    }
    const { rows } = await pool.query(
      `
        UPDATE payroll_employee_salary_assignments
        SET deleted_at = NOW(),
            status = 'inactive',
            updated_by = $3,
            updated_at = NOW()
        WHERE id = $1 AND entity_id = $2 AND deleted_at IS NULL
        RETURNING *
      `,
      [recordId, entityId, parseUserId(req)]
    );
    res.json({
      success: true,
      data: serializeEmployeeSalaryAssignmentRow(rows[0]),
      message: "Employee salary assignment deleted successfully."
    });
  } catch (error) {
    next(error);
  }
});

router.get("/salary-structures", async (req, res, next) => {
  try {
    const entityId = parseEntityId(req.query.entity_id);
    if (!entityId) {
      res.status(400).json({ detail: "entity_id is required." });
      return;
    }

    if (!(await assertEntityExists(entityId))) {
      res.status(400).json({ detail: "Selected entity does not exist." });
      return;
    }

    const rows = await listSalaryStructures(entityId);
    res.json({
      success: true,
      data: rows.map((row) => serializeSalaryStructureRow(row, []))
    });
  } catch (error) {
    next(error);
  }
});

router.get("/salary-structures/export", async (req, res, next) => {
  try {
    const entityId = parseEntityId(req.query.entity_id);
    if (!entityId) {
      res.status(400).json({ detail: "entity_id is required." });
      return;
    }

    if (!(await assertEntityExists(entityId))) {
      res.status(400).json({ detail: "Selected entity does not exist." });
      return;
    }

    const scope = ["list", "details", "components"].includes(String(req.query.scope || "")) ? String(req.query.scope) : "list";
    const structureId = parseEntityId(req.query.structure_id);
    const structures = structureId
      ? [await getSalaryStructureWithComponents(structureId, entityId)].filter(Boolean)
      : await Promise.all((await listSalaryStructures(entityId)).map((row) => getSalaryStructureWithComponents(row.id, entityId)));

    const rows = [];
    for (const item of structures) {
      if (!item) continue;
      const structure = serializeSalaryStructureRow(item.structure, item.components, item.statutoryRules);
      if (scope === "components") {
        for (const component of structure.components || []) {
          rows.push(toExportRow(scope, structure, component));
        }
      } else {
        rows.push(toExportRow(scope, structure));
      }
    }

    res.json({
      success: true,
      data: {
        scope,
        columns: salaryExportColumns(scope),
        rows
      }
    });
  } catch (error) {
    next(error);
  }
});

router.post("/salary-structures/preview", async (req, res, next) => {
  try {
    const payload = normalizeSalaryStructurePayload(req.body || {});
    const entityId = parseEntityId(payload.entity_id);
    if (!entityId) {
      res.status(400).json({ detail: "entity_id is required." });
      return;
    }

    if (!(await assertEntityExists(entityId))) {
      res.status(400).json({ detail: "Selected entity does not exist." });
      return;
    }

    res.json({
      success: true,
      data: calculateSalaryPreview(payload)
    });
  } catch (error) {
    next(error);
  }
});

router.post("/salary-structures/import", async (req, res, next) => {
  try {
    const entityId = parseEntityId(req.body?.entity_id);
    if (!entityId) {
      res.status(400).json({ detail: "entity_id is required." });
      return;
    }

    if (!(await assertEntityExists(entityId))) {
      res.status(400).json({ detail: "Selected entity does not exist." });
      return;
    }

    const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
    const commit = parseBoolean(req.body?.commit, false);
    const fileName = String(req.body?.file_name || "").trim() || null;
    const { payloads, rowErrors } = buildImportPayloads(rows);
    const validationErrors = [...rowErrors];
    const validPayloads = [];

    for (const payload of payloads) {
      const normalizedPayload = normalizeSalaryStructurePayload({
        ...payload,
        entity_id: entityId,
        save_mode: "draft"
      });
      const { errors } = validateSalaryStructurePayload(normalizedPayload, "draft");
      if (Object.keys(errors).length) {
        validationErrors.push({
          structure_code: normalizedPayload.structure_code,
          row_number: null,
          errors: Object.values(errors)
        });
      } else {
        validPayloads.push(normalizedPayload);
      }
    }

    const imported = [];
    if (commit) {
      for (const payload of validPayloads) {
        const existing = await findSalaryStructureByCode(entityId, payload.structure_code);
        const result = await saveSalaryStructure({
          payload,
          entityId,
          recordId: existing?.id || null,
          userId: parseUserId(req),
          setupStatus: "draft"
        });
        if (!result.row) {
          validationErrors.push({
            structure_code: payload.structure_code,
            row_number: null,
            errors: [result.body?.detail || "Unable to import salary structure."]
          });
          break;
        }
        imported.push(serializeSalaryStructureRow(result.row, result.components, result.statutoryRules));
      }
    }

    const log = await createSalaryImportLog({
      entityId,
      fileName,
      totalRows: rows.length,
      validRows: validPayloads.length,
      errorRows: validationErrors.length,
      status: commit ? (validationErrors.length ? "imported_with_errors" : "imported") : "preview",
      errors: validationErrors,
      payload: { structures: validPayloads.map((payload) => payload.structure_code), commit },
      userId: parseUserId(req)
    });

    res.json({
      success: true,
      data: {
        import_log: log,
        total_rows: rows.length,
        valid_rows: validPayloads.length,
        error_rows: validationErrors.length,
        row_errors: validationErrors,
        imported
      },
      message: commit
        ? validationErrors.length
          ? "Valid salary structure rows imported. Invalid rows were rejected."
          : "Salary structure import completed successfully."
        : "Salary structure import preview completed."
    });
  } catch (error) {
    next(error);
  }
});

router.get("/salary-structures/:id", async (req, res, next) => {
  try {
    const recordId = parseEntityId(req.params.id);
    const entityId = parseEntityId(req.query.entity_id);
    if (!recordId) {
      res.status(400).json({ detail: "Valid record id is required." });
      return;
    }
    if (!entityId) {
      res.status(400).json({ detail: "entity_id is required." });
      return;
    }

    if (!(await assertEntityExists(entityId))) {
      res.status(400).json({ detail: "Selected entity does not exist." });
      return;
    }

    const result = await getSalaryStructureWithComponents(recordId, entityId);
    if (!result) {
      res.status(404).json({ detail: "Salary structure not found for this entity." });
      return;
    }

    res.json({
      success: true,
      data: serializeSalaryStructureRow(result.structure, result.components, result.statutoryRules)
    });
  } catch (error) {
    next(error);
  }
});

router.post("/salary-structures", async (req, res, next) => {
  try {
    const payload = normalizeSalaryStructurePayload(req.body || {});
    const entityId = parseEntityId(payload.entity_id);
    if (!entityId) {
      res.status(400).json({ detail: "entity_id is required." });
      return;
    }

    if (!(await assertEntityExists(entityId))) {
      res.status(400).json({ detail: "Selected entity does not exist." });
      return;
    }

    const saveMode = normalizeSaveMode(payload.save_mode);
    const { errors, setupStatus } = validateSalaryStructurePayload(payload, saveMode);
    if (Object.keys(errors).length) {
      const validation = buildValidationError(errors);
      res.status(validation.status).json(validation.body);
      return;
    }

    const result = await saveSalaryStructure({
      payload,
      entityId,
      recordId: null,
      userId: parseUserId(req),
      setupStatus
    });

    if (!result.row) {
      res.status(result.status || 500).json(result.body || { detail: "Unable to save salary structure." });
      return;
    }

    const row = serializeSalaryStructureRow(result.row, result.components, result.statutoryRules);
    res.json({
      success: true,
      data: row,
      message: row.setup_status === "completed" ? "Salary structure setup completed successfully." : "Salary structure saved successfully."
    });
  } catch (error) {
    next(error);
  }
});

router.put("/salary-structures/:id", async (req, res, next) => {
  try {
    const recordId = parseEntityId(req.params.id);
    if (!recordId) {
      res.status(400).json({ detail: "Valid record id is required." });
      return;
    }

    const payload = normalizeSalaryStructurePayload(req.body || {});
    const entityId = parseEntityId(payload.entity_id);
    if (!entityId) {
      res.status(400).json({ detail: "entity_id is required." });
      return;
    }

    if (!(await assertEntityExists(entityId))) {
      res.status(400).json({ detail: "Selected entity does not exist." });
      return;
    }

    const saveMode = normalizeSaveMode(payload.save_mode);
    const { errors, setupStatus } = validateSalaryStructurePayload(payload, saveMode);
    if (Object.keys(errors).length) {
      const validation = buildValidationError(errors);
      res.status(validation.status).json(validation.body);
      return;
    }

    const result = await saveSalaryStructure({
      payload,
      entityId,
      recordId,
      userId: parseUserId(req),
      setupStatus
    });

    if (!result.row) {
      res.status(result.status || 500).json(result.body || { detail: "Unable to update salary structure." });
      return;
    }

    const row = serializeSalaryStructureRow(result.row, result.components, result.statutoryRules);
    res.json({
      success: true,
      data: row,
      message: row.setup_status === "completed" ? "Salary structure setup completed successfully." : "Salary structure saved successfully."
    });
  } catch (error) {
    next(error);
  }
});

router.post("/salary-structures/:id/components", async (req, res, next) => {
  try {
    const recordId = parseEntityId(req.params.id);
    const entityId = parseEntityId(req.body?.entity_id ?? req.query.entity_id);
    if (!recordId) {
      res.status(400).json({ detail: "Valid record id is required." });
      return;
    }
    if (!entityId) {
      res.status(400).json({ detail: "entity_id is required." });
      return;
    }

    const current = await getSalaryStructureWithComponents(recordId, entityId);
    if (!current) {
      res.status(404).json({ detail: "Salary structure not found for this entity." });
      return;
    }

    const payload = normalizeSalaryStructurePayload({
      ...current.structure,
      entity_id: entityId,
      components: [...current.components, req.body || {}],
      statutory_rules: current.statutoryRules
    });
    const saveMode = current.structure.setup_status === "completed" ? "completed" : "draft";
    const { errors, setupStatus } = validateSalaryStructurePayload(payload, saveMode);
    if (Object.keys(errors).length) {
      const validation = buildValidationError(errors);
      res.status(validation.status).json(validation.body);
      return;
    }

    const result = await saveSalaryStructure({ payload, entityId, recordId, userId: parseUserId(req), setupStatus });
    if (!result.row) {
      res.status(result.status || 500).json(result.body || { detail: "Unable to add salary component." });
      return;
    }

    res.json({
      success: true,
      data: serializeSalaryStructureRow(result.row, result.components, result.statutoryRules),
      message: "Salary component added successfully."
    });
  } catch (error) {
    next(error);
  }
});

router.put("/salary-structures/:id/components/:componentId", async (req, res, next) => {
  try {
    const recordId = parseEntityId(req.params.id);
    const componentId = parseEntityId(req.params.componentId);
    const entityId = parseEntityId(req.body?.entity_id ?? req.query.entity_id);
    if (!recordId || !componentId) {
      res.status(400).json({ detail: "Valid salary structure and component ids are required." });
      return;
    }
    if (!entityId) {
      res.status(400).json({ detail: "entity_id is required." });
      return;
    }

    const current = await getSalaryStructureWithComponents(recordId, entityId);
    if (!current) {
      res.status(404).json({ detail: "Salary structure not found for this entity." });
      return;
    }
    if (!current.components.some((component) => component.id === componentId)) {
      res.status(404).json({ detail: "Salary component not found for this structure." });
      return;
    }

    const components = current.components.map((component) => (
      component.id === componentId ? { ...component, ...(req.body || {}) } : component
    ));
    const payload = normalizeSalaryStructurePayload({
      ...current.structure,
      entity_id: entityId,
      components,
      statutory_rules: current.statutoryRules
    });
    const saveMode = current.structure.setup_status === "completed" ? "completed" : "draft";
    const { errors, setupStatus } = validateSalaryStructurePayload(payload, saveMode);
    if (Object.keys(errors).length) {
      const validation = buildValidationError(errors);
      res.status(validation.status).json(validation.body);
      return;
    }

    const result = await saveSalaryStructure({ payload, entityId, recordId, userId: parseUserId(req), setupStatus });
    if (!result.row) {
      res.status(result.status || 500).json(result.body || { detail: "Unable to update salary component." });
      return;
    }

    res.json({
      success: true,
      data: serializeSalaryStructureRow(result.row, result.components, result.statutoryRules),
      message: "Salary component updated successfully."
    });
  } catch (error) {
    next(error);
  }
});

router.delete("/salary-structures/:id/components/:componentId", async (req, res, next) => {
  try {
    const recordId = parseEntityId(req.params.id);
    const componentId = parseEntityId(req.params.componentId);
    const entityId = parseEntityId(req.query.entity_id ?? req.body?.entity_id);
    if (!recordId || !componentId) {
      res.status(400).json({ detail: "Valid salary structure and component ids are required." });
      return;
    }
    if (!entityId) {
      res.status(400).json({ detail: "entity_id is required." });
      return;
    }

    const current = await getSalaryStructureWithComponents(recordId, entityId);
    if (!current) {
      res.status(404).json({ detail: "Salary structure not found for this entity." });
      return;
    }
    if (!current.components.some((component) => component.id === componentId)) {
      res.status(404).json({ detail: "Salary component not found for this structure." });
      return;
    }

    const payload = normalizeSalaryStructurePayload({
      ...current.structure,
      entity_id: entityId,
      components: current.components.filter((component) => component.id !== componentId),
      statutory_rules: current.statutoryRules
    });
    const saveMode = current.structure.setup_status === "completed" ? "completed" : "draft";
    const { errors, setupStatus } = validateSalaryStructurePayload(payload, saveMode);
    if (Object.keys(errors).length) {
      const validation = buildValidationError(errors);
      res.status(validation.status).json(validation.body);
      return;
    }

    const result = await saveSalaryStructure({ payload, entityId, recordId, userId: parseUserId(req), setupStatus });
    if (!result.row) {
      res.status(result.status || 500).json(result.body || { detail: "Unable to remove salary component." });
      return;
    }

    res.json({
      success: true,
      data: serializeSalaryStructureRow(result.row, result.components, result.statutoryRules),
      message: "Salary component removed successfully."
    });
  } catch (error) {
    next(error);
  }
});

router.post("/salary-structures/:id/components/:componentId/duplicate", async (req, res, next) => {
  try {
    const recordId = parseEntityId(req.params.id);
    const componentId = parseEntityId(req.params.componentId);
    const entityId = parseEntityId(req.body?.entity_id ?? req.query.entity_id);
    if (!recordId || !componentId) {
      res.status(400).json({ detail: "Valid salary structure and component ids are required." });
      return;
    }
    if (!entityId) {
      res.status(400).json({ detail: "entity_id is required." });
      return;
    }

    const current = await getSalaryStructureWithComponents(recordId, entityId);
    if (!current) {
      res.status(404).json({ detail: "Salary structure not found for this entity." });
      return;
    }
    const source = current.components.find((component) => component.id === componentId);
    if (!source) {
      res.status(404).json({ detail: "Salary component not found for this structure." });
      return;
    }
    const existingCodes = new Set(current.components.map((component) => String(component.component_code || "").toUpperCase()));
    const baseCode = String(source.component_code || "COMPONENT").replace(/_COPY(_\d+)?$/i, "");
    let duplicateCode = `${baseCode}_COPY`;
    for (let index = 2; existingCodes.has(duplicateCode); index += 1) {
      duplicateCode = `${baseCode}_COPY_${index}`;
    }
    const displayOrder = Math.max(0, ...current.components.map((component) => Number(component.display_order || 0))) + 1;
    const duplicate = {
      ...source,
      component_name: `Copy of ${source.component_name || "Component"}`,
      component_code: duplicateCode,
      display_order: displayOrder
    };

    const payload = normalizeSalaryStructurePayload({
      ...current.structure,
      entity_id: entityId,
      components: [...current.components, duplicate],
      statutory_rules: current.statutoryRules
    });
    const saveMode = current.structure.setup_status === "completed" ? "completed" : "draft";
    const { errors, setupStatus } = validateSalaryStructurePayload(payload, saveMode);
    if (Object.keys(errors).length) {
      const validation = buildValidationError(errors);
      res.status(validation.status).json(validation.body);
      return;
    }

    const result = await saveSalaryStructure({ payload, entityId, recordId, userId: parseUserId(req), setupStatus });
    if (!result.row) {
      res.status(result.status || 500).json(result.body || { detail: "Unable to duplicate salary component." });
      return;
    }

    res.json({
      success: true,
      data: serializeSalaryStructureRow(result.row, result.components, result.statutoryRules),
      message: "Salary component duplicated successfully."
    });
  } catch (error) {
    next(error);
  }
});

router.post("/salary-structures/:id/save-draft", async (req, res, next) => {
  try {
    const recordId = parseEntityId(req.params.id);
    if (!recordId) {
      res.status(400).json({ detail: "Valid record id is required." });
      return;
    }
    const payload = normalizeSalaryStructurePayload({ ...(req.body || {}), save_mode: "draft" });
    const entityId = parseEntityId(payload.entity_id);
    if (!entityId) {
      res.status(400).json({ detail: "entity_id is required." });
      return;
    }

    if (!(await assertEntityExists(entityId))) {
      res.status(400).json({ detail: "Selected entity does not exist." });
      return;
    }

    const { errors, setupStatus } = validateSalaryStructurePayload(payload, "draft");
    if (Object.keys(errors).length) {
      const validation = buildValidationError(errors);
      res.status(validation.status).json(validation.body);
      return;
    }

    const result = await saveSalaryStructure({ payload, entityId, recordId, userId: parseUserId(req), setupStatus });
    if (!result.row) {
      res.status(result.status || 500).json(result.body || { detail: "Unable to save salary structure draft." });
      return;
    }

    res.json({
      success: true,
      data: serializeSalaryStructureRow(result.row, result.components, result.statutoryRules),
      message: "Salary structure draft saved successfully."
    });
  } catch (error) {
    next(error);
  }
});

router.post("/salary-structures/:id/mark-completed", async (req, res, next) => {
  try {
    const recordId = parseEntityId(req.params.id);
    if (!recordId) {
      res.status(400).json({ detail: "Valid record id is required." });
      return;
    }
    const payload = normalizeSalaryStructurePayload({ ...(req.body || {}), save_mode: "completed" });
    const entityId = parseEntityId(payload.entity_id);
    if (!entityId) {
      res.status(400).json({ detail: "entity_id is required." });
      return;
    }

    if (!(await assertEntityExists(entityId))) {
      res.status(400).json({ detail: "Selected entity does not exist." });
      return;
    }

    const { errors, setupStatus } = validateSalaryStructurePayload(payload, "completed");
    if (Object.keys(errors).length) {
      const validation = buildValidationError(errors);
      res.status(validation.status).json(validation.body);
      return;
    }

    const result = await saveSalaryStructure({ payload, entityId, recordId, userId: parseUserId(req), setupStatus });
    if (!result.row) {
      res.status(result.status || 500).json(result.body || { detail: "Unable to mark salary structure completed." });
      return;
    }

    res.json({
      success: true,
      data: serializeSalaryStructureRow(result.row, result.components, result.statutoryRules),
      message: "Salary structure setup completed successfully."
    });
  } catch (error) {
    next(error);
  }
});

router.post("/salary-structures/:id/duplicate", async (req, res, next) => {
  try {
    const recordId = parseEntityId(req.params.id);
    const entityId = parseEntityId(req.body?.entity_id ?? req.query.entity_id);
    if (!recordId) {
      res.status(400).json({ detail: "Valid record id is required." });
      return;
    }
    if (!entityId) {
      res.status(400).json({ detail: "entity_id is required." });
      return;
    }

    if (!(await assertEntityExists(entityId))) {
      res.status(400).json({ detail: "Selected entity does not exist." });
      return;
    }

    const current = await getSalaryStructureWithComponents(recordId, entityId);
    if (!current) {
      res.status(404).json({ detail: "Salary structure not found for this entity." });
      return;
    }

    const duplicateCode = await generateDuplicateStructureCode(entityId, current.structure.structure_code);
    const payload = normalizeSalaryStructurePayload({
      ...current.structure,
      structure_name: `Copy of ${current.structure.structure_name || "Salary Structure"}`,
      structure_code: duplicateCode,
      is_default: false,
      components: current.components,
      statutory_rules: current.statutoryRules
    });

    const { errors, setupStatus } = validateSalaryStructurePayload(payload, "draft");
    if (Object.keys(errors).length) {
      const validation = buildValidationError(errors);
      res.status(validation.status).json(validation.body);
      return;
    }

    const result = await saveSalaryStructure({
      payload,
      entityId,
      recordId: null,
      userId: parseUserId(req),
      setupStatus
    });

    if (!result.row) {
      res.status(result.status || 500).json(result.body || { detail: "Unable to duplicate salary structure." });
      return;
    }

    res.json({
      success: true,
      data: serializeSalaryStructureRow(result.row, result.components, result.statutoryRules),
      message: "Salary structure duplicated successfully."
    });
  } catch (error) {
    next(error);
  }
});

router.post("/salary-structures/:id/set-default", async (req, res, next) => {
  const client = await pool.connect();
  try {
    const recordId = parseEntityId(req.params.id);
    const entityId = parseEntityId(req.body?.entity_id ?? req.query.entity_id);
    if (!recordId) {
      res.status(400).json({ detail: "Valid record id is required." });
      return;
    }
    if (!entityId) {
      res.status(400).json({ detail: "entity_id is required." });
      return;
    }

    if (!(await assertEntityExists(entityId))) {
      res.status(400).json({ detail: "Selected entity does not exist." });
      return;
    }

    const current = await getSalaryStructureWithComponents(recordId, entityId);
    if (!current) {
      res.status(404).json({ detail: "Salary structure not found for this entity." });
      return;
    }
    if (!current.structure.employee_category) {
      const validation = buildValidationError({ employee_category: "Employee Category is required before setting default." });
      res.status(validation.status).json(validation.body);
      return;
    }

    await client.query("BEGIN");
    await client.query(
      `
        UPDATE payroll_salary_structures
        SET is_default = FALSE, updated_by = $4, updated_at = NOW()
        WHERE entity_id = $1
          AND employee_category = $2
          AND is_default = TRUE
          AND deleted_at IS NULL
          AND id <> $3
      `,
      [entityId, current.structure.employee_category, recordId, parseUserId(req)]
    );
    const updated = await client.query(
      `
        UPDATE payroll_salary_structures
        SET is_default = TRUE, is_active = TRUE, updated_by = $3, updated_at = NOW()
        WHERE id = $1 AND entity_id = $2 AND deleted_at IS NULL
        RETURNING *
      `,
      [recordId, entityId, parseUserId(req)]
    );
    await client.query("COMMIT");

    const components = await pool.query(
      `
        SELECT *
        FROM payroll_salary_components
        WHERE salary_structure_id = $1 AND entity_id = $2
        ORDER BY display_order ASC, id ASC
      `,
      [recordId, entityId]
    );

    res.json({
      success: true,
      data: serializeSalaryStructureRow(updated.rows[0], components.rows, current.statutoryRules),
      message: "Default salary structure updated successfully."
    });
  } catch (error) {
    await client.query("ROLLBACK");
    next(error);
  } finally {
    client.release();
  }
});

router.patch("/salary-structures/:id/status", async (req, res, next) => {
  try {
    const recordId = parseEntityId(req.params.id);
    const entityId = parseEntityId(req.body?.entity_id ?? req.query.entity_id);
    if (!recordId) {
      res.status(400).json({ detail: "Valid record id is required." });
      return;
    }
    if (!entityId) {
      res.status(400).json({ detail: "entity_id is required." });
      return;
    }

    if (!(await assertEntityExists(entityId))) {
      res.status(400).json({ detail: "Selected entity does not exist." });
      return;
    }

    const isActive = parseBoolean(req.body?.is_active, true);
    const current = await getSalaryStructureWithComponents(recordId, entityId);
    if (!current) {
      res.status(404).json({ detail: "Salary structure not found for this entity." });
      return;
    }

    const updated = await pool.query(
      `
        UPDATE payroll_salary_structures
        SET is_active = $1,
            is_default = CASE WHEN $1 = FALSE THEN FALSE ELSE is_default END,
            updated_by = $4,
            updated_at = NOW()
        WHERE id = $2 AND entity_id = $3 AND deleted_at IS NULL
        RETURNING *
      `,
      [isActive, recordId, entityId, parseUserId(req)]
    );

    res.json({
      success: true,
      data: serializeSalaryStructureRow(updated.rows[0], current.components, current.statutoryRules),
      message: isActive ? "Salary structure activated successfully." : "Salary structure deactivated successfully."
    });
  } catch (error) {
    next(error);
  }
});

router.delete("/salary-structures/:id", async (req, res, next) => {
  try {
    const recordId = parseEntityId(req.params.id);
    const entityId = parseEntityId(req.query.entity_id ?? req.body?.entity_id);
    if (!recordId) {
      res.status(400).json({ detail: "Valid record id is required." });
      return;
    }
    if (!entityId) {
      res.status(400).json({ detail: "entity_id is required." });
      return;
    }

    if (!(await assertEntityExists(entityId))) {
      res.status(400).json({ detail: "Selected entity does not exist." });
      return;
    }

    const deleted = await pool.query(
      `
        UPDATE payroll_salary_structures
        SET deleted_at = NOW(),
            is_active = FALSE,
            is_default = FALSE,
            updated_by = $3,
            updated_at = NOW()
        WHERE id = $1 AND entity_id = $2 AND deleted_at IS NULL
        RETURNING *
      `,
      [recordId, entityId, parseUserId(req)]
    );

    if (!deleted.rowCount) {
      res.status(404).json({ detail: "Salary structure not found for this entity." });
      return;
    }

    const components = await pool.query(
      `
        SELECT *
        FROM payroll_salary_components
        WHERE salary_structure_id = $1 AND entity_id = $2
        ORDER BY display_order ASC, id ASC
      `,
      [recordId, entityId]
    );

    res.json({
      success: true,
      data: serializeSalaryStructureRow(deleted.rows[0], components.rows),
      message: "Salary structure deleted successfully."
    });
  } catch (error) {
    next(error);
  }
});

router.use(createMasterCrudRouter(BUSINESS_SETTINGS_MASTER_DEFINITIONS));

export default router;

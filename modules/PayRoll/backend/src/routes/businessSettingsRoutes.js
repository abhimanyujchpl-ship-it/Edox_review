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

function serializeSalaryStructureRow(row, components = []) {
  if (!row) return null;
  return {
    ...row,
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
    components: components.map(serializeSalaryComponentRow)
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

  return {
    structure: structureResult.rows[0],
    components: componentsResult.rows
  };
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

    await client.query("COMMIT");
    return { status: 200, row: structureRow, components: componentRows };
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
      data: serializeSalaryStructureRow(result.structure, result.components)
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

    const row = serializeSalaryStructureRow(result.row, result.components);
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

    const row = serializeSalaryStructureRow(result.row, result.components);
    res.json({
      success: true,
      data: row,
      message: row.setup_status === "completed" ? "Salary structure setup completed successfully." : "Salary structure saved successfully."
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
      components: current.components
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
      data: serializeSalaryStructureRow(result.row, result.components),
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
      data: serializeSalaryStructureRow(updated.rows[0], components.rows),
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
      data: serializeSalaryStructureRow(updated.rows[0], current.components),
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

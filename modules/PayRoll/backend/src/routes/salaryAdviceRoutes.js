import { Router } from "express";

import { pool } from "../config/db.js";

const YYYY_MM_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

const router = Router();

function parsePositiveInteger(raw) {
  const value = Number.parseInt(String(raw ?? "").trim(), 10);
  return Number.isInteger(value) && value > 0 ? value : null;
}

function parseUserId(req) {
  return parsePositiveInteger(req.header("x-payroll-user-id"));
}

function nullableString(value) {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  return text || null;
}

function normalizeDecimal(value, fallback = 0) {
  if (value === null || value === undefined || value === "") return fallback;
  if (typeof value === "boolean") return fallback;
  const parsed = Number(String(value).trim());
  return Number.isFinite(parsed) ? parsed : fallback;
}

function toIsoDateTime(value) {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString();
  const parsed = new Date(String(value));
  return Number.isNaN(parsed.getTime()) ? String(value) : parsed.toISOString();
}

async function assertEntityExists(entityId) {
  const { rowCount } = await pool.query(`SELECT 1 FROM companies WHERE id = $1 LIMIT 1`, [entityId]);
  return rowCount > 0;
}

function serializeBatch(row, lines = []) {
  if (!row) return null;
  return {
    ...row,
    payload: row.payload || {},
    lines,
    created_at: toIsoDateTime(row.created_at),
    updated_at: toIsoDateTime(row.updated_at),
    deleted_at: toIsoDateTime(row.deleted_at)
  };
}

function serializeLine(row) {
  if (!row) return null;
  return {
    ...row,
    pay_days: Number(row.pay_days || 0),
    lop_days: Number(row.lop_days || 0),
    earnings_placeholder: Number(row.earnings_placeholder || 0),
    deductions_placeholder: Number(row.deductions_placeholder || 0),
    reimbursements: Number(row.reimbursements || 0),
    loan_advance_recovery_placeholder: Number(row.loan_advance_recovery_placeholder || 0),
    draft_net_payable_placeholder: Number(row.draft_net_payable_placeholder || 0),
    payload: row.payload || {},
    created_at: toIsoDateTime(row.created_at),
    updated_at: toIsoDateTime(row.updated_at)
  };
}

async function loadBatchWithLines(entityId, batchId) {
  const batchResult = await pool.query(
    `
      SELECT *
      FROM payroll_salary_advice_batches
      WHERE id = $1 AND entity_id = $2 AND deleted_at IS NULL
      LIMIT 1
    `,
    [batchId, entityId]
  );
  if (!batchResult.rows[0]) return null;

  const lineResult = await pool.query(
    `
      SELECT *
      FROM payroll_salary_advice_lines
      WHERE batch_id = $1 AND entity_id = $2
      ORDER BY employee_name ASC, id ASC
    `,
    [batchId, entityId]
  );

  return serializeBatch(batchResult.rows[0], lineResult.rows.map(serializeLine));
}

async function loadEmployees(entityId, department) {
  const params = [entityId];
  const where = ["entity_id = $1", "master_type = 'employee'", "deleted_at IS NULL", "is_active = TRUE"];
  if (department) {
    params.push(department);
    where.push(`payload->>'department' = $${params.length}`);
  }

  const { rows } = await pool.query(
    `
      SELECT id, record_code, display_name, payload
      FROM payroll_master_records
      WHERE ${where.join(" AND ")}
      ORDER BY display_name ASC, id ASC
    `,
    params
  );
  return rows;
}

function validateMonth(raw) {
  const payrollMonth = nullableString(raw);
  if (!payrollMonth) return { payrollMonth: null, error: "Payroll month is required." };
  if (!YYYY_MM_RE.test(payrollMonth)) return { payrollMonth, error: "Payroll month must be in YYYY-MM format." };
  return { payrollMonth, error: "" };
}

router.get("/", async (req, res, next) => {
  try {
    const entityId = parsePositiveInteger(req.query.entity_id);
    if (!entityId) {
      res.status(400).json({ detail: "entity_id is required." });
      return;
    }
    if (!(await assertEntityExists(entityId))) {
      res.status(400).json({ detail: "Selected entity does not exist." });
      return;
    }

    const params = [entityId];
    const where = ["entity_id = $1", "deleted_at IS NULL"];
    if (req.query.month) {
      params.push(String(req.query.month));
      where.push(`payroll_month = $${params.length}`);
    }

    const { rows } = await pool.query(
      `
        SELECT *
        FROM payroll_salary_advice_batches
        WHERE ${where.join(" AND ")}
        ORDER BY updated_at DESC, id DESC
      `,
      params
    );

    const batches = rows.map((row) => serializeBatch(row));
    const activeBatch = rows[0] ? await loadBatchWithLines(entityId, rows[0].id) : null;

    res.json({ success: true, data: { batches, active_batch: activeBatch } });
  } catch (error) {
    next(error);
  }
});

router.post("/generate-draft", async (req, res, next) => {
  const client = await pool.connect();
  try {
    const entityId = parsePositiveInteger(req.body?.entity_id);
    if (!entityId) {
      res.status(400).json({ detail: "entity_id is required." });
      return;
    }
    if (!(await assertEntityExists(entityId))) {
      res.status(400).json({ detail: "Selected entity does not exist." });
      return;
    }

    const { payrollMonth, error } = validateMonth(req.body?.payroll_month);
    if (error) {
      res.status(422).json({ detail: { message: error, errors: { payroll_month: error } } });
      return;
    }

    const department = nullableString(req.body?.department);
    const employeeGroup = nullableString(req.body?.employee_group);
    const employees = await loadEmployees(entityId, department);

    await client.query("BEGIN");
    const batchResult = await client.query(
      `
        INSERT INTO payroll_salary_advice_batches (
          entity_id, payroll_month, department, employee_group, status, payload, created_by, updated_by
        )
        VALUES ($1, $2, $3, $4, 'draft', $5::jsonb, $6, $7)
        RETURNING *
      `,
      [
        entityId,
        payrollMonth,
        department,
        employeeGroup,
        JSON.stringify({
          note: "Draft salary advice only. Final payout, payslip, and statutory filing are not triggered.",
          generated_from: ["employee_master", "salary_structure", "attendance_summary", "approved_inputs"]
        }),
        parseUserId(req),
        parseUserId(req)
      ]
    );
    const batch = batchResult.rows[0];

    for (const employee of employees) {
      const payload = employee.payload || {};
      const payDays = normalizeDecimal(payload.pay_days, 0);
      const lopDays = normalizeDecimal(payload.lop_days, 0);
      await client.query(
        `
          INSERT INTO payroll_salary_advice_lines (
            batch_id, entity_id, employee_id, employee_code, employee_name, department, designation,
            pay_days, lop_days, earnings_placeholder, deductions_placeholder, reimbursements,
            loan_advance_recovery_placeholder, draft_net_payable_placeholder, status, payload
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 0, 0, 0, 0, 0, 'draft_advice', $10::jsonb)
        `,
        [
          batch.id,
          entityId,
          employee.id,
          employee.record_code,
          employee.display_name || payload.display_name || payload.employee_name,
          payload.department || null,
          payload.designation || null,
          payDays,
          lopDays,
          JSON.stringify({
            source_employee_payload: payload,
            draft_note: "Values are editable placeholders. Salary calculation is intentionally not finalized in Phase 2."
          })
        ]
      );
    }

    await client.query("COMMIT");
    const fullBatch = await loadBatchWithLines(entityId, batch.id);
    res.json({ success: true, data: fullBatch, message: "Draft salary advice generated successfully." });
  } catch (error) {
    await client.query("ROLLBACK");
    next(error);
  } finally {
    client.release();
  }
});

router.post("/:id/save-draft", async (req, res, next) => {
  const client = await pool.connect();
  try {
    const entityId = parsePositiveInteger(req.body?.entity_id);
    const batchId = parsePositiveInteger(req.params.id);
    if (!entityId) {
      res.status(400).json({ detail: "entity_id is required." });
      return;
    }
    if (!batchId) {
      res.status(400).json({ detail: "Valid salary advice batch id is required." });
      return;
    }

    const batch = await loadBatchWithLines(entityId, batchId);
    if (!batch) {
      res.status(404).json({ detail: "Salary advice batch not found." });
      return;
    }

    const lines = Array.isArray(req.body?.lines) ? req.body.lines : [];
    await client.query("BEGIN");
    await client.query(
      `
        UPDATE payroll_salary_advice_batches
        SET status = 'draft',
            payload = COALESCE(payload, '{}'::jsonb) || $1::jsonb,
            updated_by = $2,
            updated_at = NOW()
        WHERE id = $3 AND entity_id = $4 AND deleted_at IS NULL
      `,
      [JSON.stringify({ last_action: "save_draft" }), parseUserId(req), batchId, entityId]
    );

    for (const line of lines) {
      const lineId = parsePositiveInteger(line?.id);
      if (!lineId) continue;
      await client.query(
        `
          UPDATE payroll_salary_advice_lines
          SET pay_days = $1,
              lop_days = $2,
              earnings_placeholder = $3,
              deductions_placeholder = $4,
              reimbursements = $5,
              loan_advance_recovery_placeholder = $6,
              draft_net_payable_placeholder = $7,
              status = 'draft_advice',
              payload = COALESCE(payload, '{}'::jsonb) || $8::jsonb,
              updated_at = NOW()
          WHERE id = $9 AND batch_id = $10 AND entity_id = $11
        `,
        [
          normalizeDecimal(line.pay_days),
          normalizeDecimal(line.lop_days),
          normalizeDecimal(line.earnings_placeholder),
          normalizeDecimal(line.deductions_placeholder),
          normalizeDecimal(line.reimbursements),
          normalizeDecimal(line.loan_advance_recovery_placeholder),
          normalizeDecimal(line.draft_net_payable_placeholder),
          JSON.stringify({ manual_adjustment_remarks: line.manual_adjustment_remarks || null }),
          lineId,
          batchId,
          entityId
        ]
      );
    }

    await client.query("COMMIT");
    const fullBatch = await loadBatchWithLines(entityId, batchId);
    res.json({ success: true, data: fullBatch, message: "Draft salary advice saved successfully." });
  } catch (error) {
    await client.query("ROLLBACK");
    next(error);
  } finally {
    client.release();
  }
});

router.post("/:id/lock-draft", async (req, res, next) => {
  try {
    const entityId = parsePositiveInteger(req.body?.entity_id);
    const batchId = parsePositiveInteger(req.params.id);
    if (!entityId) {
      res.status(400).json({ detail: "entity_id is required." });
      return;
    }
    if (!batchId) {
      res.status(400).json({ detail: "Valid salary advice batch id is required." });
      return;
    }

    const updated = await pool.query(
      `
        UPDATE payroll_salary_advice_batches
        SET status = 'locked_for_review',
            payload = COALESCE(payload, '{}'::jsonb) || $1::jsonb,
            updated_by = $2,
            updated_at = NOW()
        WHERE id = $3 AND entity_id = $4 AND deleted_at IS NULL
        RETURNING *
      `,
      [
        JSON.stringify({
          last_action: "lock_draft_for_review",
          note: "Draft locked for review only. Final payout is still not triggered."
        }),
        parseUserId(req),
        batchId,
        entityId
      ]
    );

    if (!updated.rowCount) {
      res.status(404).json({ detail: "Salary advice batch not found." });
      return;
    }

    await pool.query(
      `
        UPDATE payroll_salary_advice_lines
        SET status = 'locked_for_review',
            updated_at = NOW()
        WHERE batch_id = $1 AND entity_id = $2
      `,
      [batchId, entityId]
    );

    const fullBatch = await loadBatchWithLines(entityId, batchId);
    res.json({ success: true, data: fullBatch, message: "Draft salary advice locked for review successfully." });
  } catch (error) {
    next(error);
  }
});

export default router;

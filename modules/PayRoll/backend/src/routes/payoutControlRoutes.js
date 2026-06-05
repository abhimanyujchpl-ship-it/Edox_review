import { Router } from "express";

import { pool } from "../config/db.js";

const YYYY_MM_DD_RE = /^\d{4}-\d{2}-\d{2}$/;
const YYYY_MM_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const PAYOUT_STATUSES = new Set(["draft", "pending_approval", "approved", "held", "paid", "failed", "cancelled"]);

const router = Router();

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

function serializeLine(row) {
  if (!row) return null;
  return {
    ...row,
    net_payable: Number(row.net_payable || 0),
    payload: row.payload || {},
    created_at: toIsoDateTime(row.created_at),
    updated_at: toIsoDateTime(row.updated_at)
  };
}

function serializeBatch(row, lines = []) {
  if (!row) return null;
  return {
    ...row,
    total_employees: Number(row.total_employees || 0),
    total_net_payable: Number(row.total_net_payable || 0),
    payload: row.payload || {},
    lines,
    created_at: toIsoDateTime(row.created_at),
    updated_at: toIsoDateTime(row.updated_at),
    deleted_at: toIsoDateTime(row.deleted_at)
  };
}

async function loadBatchWithLines(entityId, batchId) {
  const batchResult = await pool.query(
    `
      SELECT *
      FROM payroll_payout_batches
      WHERE id = $1 AND entity_id = $2 AND deleted_at IS NULL
      LIMIT 1
    `,
    [batchId, entityId]
  );
  if (!batchResult.rows[0]) return null;

  const lineResult = await pool.query(
    `
      SELECT *
      FROM payroll_payout_lines
      WHERE payout_batch_id = $1 AND entity_id = $2
      ORDER BY employee_name ASC, id ASC
    `,
    [batchId, entityId]
  );
  return serializeBatch(batchResult.rows[0], lineResult.rows.map(serializeLine));
}

async function recalcBatch(batchId, entityId) {
  const { rows } = await pool.query(
    `
      SELECT COUNT(*)::integer AS total_employees,
             COALESCE(SUM(net_payable), 0)::numeric AS total_net_payable,
             COUNT(*) FILTER (WHERE status = 'paid')::integer AS paid_count,
             COUNT(*) FILTER (WHERE status = 'held')::integer AS held_count,
             COUNT(*) FILTER (WHERE status = 'failed')::integer AS failed_count
      FROM payroll_payout_lines
      WHERE payout_batch_id = $1 AND entity_id = $2
    `,
    [batchId, entityId]
  );
  const summary = rows[0] || {};
  let status = "approved";
  if (summary.total_employees > 0 && summary.paid_count === summary.total_employees) status = "paid";
  else if (summary.held_count > 0) status = "held";
  else if (summary.failed_count > 0) status = "failed";

  await pool.query(
    `
      UPDATE payroll_payout_batches
      SET total_employees = $1,
          total_net_payable = $2,
          status = CASE WHEN status IN ('approved', 'held', 'paid', 'failed') THEN $3 ELSE status END,
          updated_at = NOW()
      WHERE id = $4 AND entity_id = $5
    `,
    [summary.total_employees || 0, summary.total_net_payable || 0, status, batchId, entityId]
  );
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
        FROM payroll_payout_batches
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

router.post("/create-from-salary-advice", async (req, res, next) => {
  const client = await pool.connect();
  try {
    const entityId = parsePositiveInteger(req.body?.entity_id);
    const payrollMonth = nullableString(req.body?.payroll_month);
    if (!entityId) {
      res.status(400).json({ detail: "entity_id is required." });
      return;
    }
    if (!payrollMonth || !YYYY_MM_RE.test(payrollMonth)) {
      res.status(422).json({ detail: { message: "Payroll month is required.", errors: { payroll_month: "Payroll month must be in YYYY-MM format." } } });
      return;
    }

    const adviceResult = await pool.query(
      `
        SELECT *
        FROM payroll_salary_advice_batches
        WHERE entity_id = $1
          AND payroll_month = $2
          AND status = 'locked_for_review'
          AND deleted_at IS NULL
        ORDER BY updated_at DESC, id DESC
        LIMIT 1
      `,
      [entityId, payrollMonth]
    );
    const adviceBatch = adviceResult.rows[0];
    if (!adviceBatch) {
      res.status(422).json({ detail: "Locked draft salary advice is required before payout creation." });
      return;
    }

    const linesResult = await pool.query(
      `
        SELECT *
        FROM payroll_salary_advice_lines
        WHERE entity_id = $1 AND batch_id = $2
        ORDER BY employee_name ASC, id ASC
      `,
      [entityId, adviceBatch.id]
    );
    if (!linesResult.rows.length) {
      res.status(422).json({ detail: "Salary advice has no lines to create payout." });
      return;
    }

    await client.query("BEGIN");
    const totalNet = linesResult.rows.reduce((sum, line) => sum + Number(line.draft_net_payable_placeholder || 0), 0);
    const batchResult = await client.query(
      `
        INSERT INTO payroll_payout_batches (
          entity_id, salary_advice_batch_id, payroll_month, status, total_employees, total_net_payable,
          payload, created_by, updated_by
        )
        VALUES ($1, $2, $3, 'draft', $4, $5, $6::jsonb, $7, $8)
        RETURNING *
      `,
      [
        entityId,
        adviceBatch.id,
        payrollMonth,
        linesResult.rows.length,
        totalNet,
        JSON.stringify({ note: "Payout control batch only. No bank transfer is triggered." }),
        parseUserId(req),
        parseUserId(req)
      ]
    );
    const payoutBatch = batchResult.rows[0];

    for (const line of linesResult.rows) {
      await client.query(
        `
          INSERT INTO payroll_payout_lines (
            payout_batch_id, entity_id, salary_advice_line_id, employee_id, employee_code, employee_name,
            department, designation, net_payable, status, payload, created_by, updated_by
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'draft', $10::jsonb, $11, $12)
        `,
        [
          payoutBatch.id,
          entityId,
          line.id,
          line.employee_id,
          line.employee_code,
          line.employee_name,
          line.department,
          line.designation,
          normalizeDecimal(line.draft_net_payable_placeholder),
          JSON.stringify({ salary_advice_line: line }),
          parseUserId(req),
          parseUserId(req)
        ]
      );
    }

    await client.query("COMMIT");
    const fullBatch = await loadBatchWithLines(entityId, payoutBatch.id);
    res.json({ success: true, data: fullBatch, message: "Payout batch created from locked draft salary advice." });
  } catch (error) {
    await client.query("ROLLBACK");
    next(error);
  } finally {
    client.release();
  }
});

router.post("/:id/approve", async (req, res, next) => {
  try {
    const entityId = parsePositiveInteger(req.body?.entity_id);
    const batchId = parsePositiveInteger(req.params.id);
    if (!entityId || !batchId) {
      res.status(400).json({ detail: "entity_id and payout batch id are required." });
      return;
    }

    const updated = await pool.query(
      `
        UPDATE payroll_payout_batches
        SET status = 'approved', updated_by = $1, updated_at = NOW()
        WHERE id = $2 AND entity_id = $3 AND deleted_at IS NULL AND status NOT IN ('paid', 'cancelled')
        RETURNING *
      `,
      [parseUserId(req), batchId, entityId]
    );
    if (!updated.rowCount) {
      res.status(404).json({ detail: "Payout batch not found or cannot be approved." });
      return;
    }

    await pool.query(
      `
        UPDATE payroll_payout_lines
        SET status = CASE WHEN status = 'held' THEN status ELSE 'approved' END,
            updated_by = $1,
            updated_at = NOW()
        WHERE payout_batch_id = $2 AND entity_id = $3
      `,
      [parseUserId(req), batchId, entityId]
    );

    res.json({ success: true, data: await loadBatchWithLines(entityId, batchId), message: "Payout approved successfully." });
  } catch (error) {
    next(error);
  }
});

async function updateHoldStatus(req, res, next, status, message) {
  try {
    const entityId = parsePositiveInteger(req.body?.entity_id);
    const batchId = parsePositiveInteger(req.params.id);
    const lineId = parsePositiveInteger(req.body?.line_id);
    if (!entityId || !batchId) {
      res.status(400).json({ detail: "entity_id and payout batch id are required." });
      return;
    }

    const targetStatus = status === "released" ? "approved" : "held";
    const params = [targetStatus, nullableString(req.body?.payment_remarks || req.body?.remarks), parseUserId(req), batchId, entityId];
    const where = ["payout_batch_id = $4", "entity_id = $5", "status <> 'paid'"];
    if (lineId) {
      params.push(lineId);
      where.push(`id = $${params.length}`);
    }

    await pool.query(
      `
        UPDATE payroll_payout_lines
        SET status = $1,
            payment_remarks = COALESCE($2, payment_remarks),
            updated_by = $3,
            updated_at = NOW()
        WHERE ${where.join(" AND ")}
      `,
      params
    );
    await recalcBatch(batchId, entityId);
    res.json({ success: true, data: await loadBatchWithLines(entityId, batchId), message });
  } catch (error) {
    next(error);
  }
}

router.post("/:id/hold", (req, res, next) => updateHoldStatus(req, res, next, "held", "Payout hold updated successfully."));
router.post("/:id/release-hold", (req, res, next) => updateHoldStatus(req, res, next, "released", "Payout hold released successfully."));

router.post("/:id/record-payment", async (req, res, next) => {
  const client = await pool.connect();
  try {
    const entityId = parsePositiveInteger(req.body?.entity_id);
    const batchId = parsePositiveInteger(req.params.id);
    const paymentMode = nullableString(req.body?.payment_mode);
    const paymentDate = nullableString(req.body?.payment_date);
    if (!entityId || !batchId) {
      res.status(400).json({ detail: "entity_id and payout batch id are required." });
      return;
    }
    if (!paymentMode || !paymentDate) {
      res.status(422).json({ detail: { message: "Payment mode and payment date are required.", errors: { payment_mode: "Payment mode is required.", payment_date: "Payment date is required." } } });
      return;
    }
    if (!YYYY_MM_DD_RE.test(paymentDate)) {
      res.status(422).json({ detail: { message: "Please fix the validation errors.", errors: { payment_date: "Enter a valid date." } } });
      return;
    }
    if (isFutureDate(paymentDate)) {
      res.status(422).json({ detail: { message: "Please fix the validation errors.", errors: { payment_date: "Future dates are not allowed." } } });
      return;
    }

    const batch = await loadBatchWithLines(entityId, batchId);
    if (!batch) {
      res.status(404).json({ detail: "Payout batch not found." });
      return;
    }
    if (!["approved", "held", "failed"].includes(batch.status)) {
      res.status(422).json({ detail: "Payout must be approved before recording payment." });
      return;
    }

    const requestedLineIds = Array.isArray(req.body?.line_ids)
      ? req.body.line_ids.map(parsePositiveInteger).filter(Boolean)
      : [];
    const eligibleLines = batch.lines.filter((line) => line.status !== "paid" && line.status !== "held" && (!requestedLineIds.length || requestedLineIds.includes(line.id)));
    if (!eligibleLines.length) {
      res.status(422).json({ detail: "No eligible payout lines are available for payment. Release held lines before marking paid." });
      return;
    }

    await client.query("BEGIN");
    for (const line of eligibleLines) {
      await client.query(
        `
          UPDATE payroll_payout_lines
          SET status = 'paid',
              payment_mode = $1,
              payment_date = $2,
              payment_reference = $3,
              payment_remarks = $4,
              updated_by = $5,
              updated_at = NOW()
          WHERE id = $6 AND entity_id = $7
        `,
        [paymentMode, paymentDate, nullableString(req.body?.payment_reference), nullableString(req.body?.payment_remarks), parseUserId(req), line.id, entityId]
      );
      await client.query(
        `
          INSERT INTO payroll_payment_records (
            entity_id, payout_batch_id, payout_line_id, employee_id, employee_code, employee_name,
            payroll_month, payment_mode, payment_date, payment_reference, amount, status, payload, created_by, updated_by
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'paid', $12::jsonb, $13, $14)
        `,
        [
          entityId,
          batchId,
          line.id,
          line.employee_id,
          line.employee_code,
          line.employee_name,
          batch.payroll_month,
          paymentMode,
          paymentDate,
          nullableString(req.body?.payment_reference),
          normalizeDecimal(line.net_payable),
          JSON.stringify({ payment_remarks: nullableString(req.body?.payment_remarks) }),
          parseUserId(req),
          parseUserId(req)
        ]
      );
    }
    await client.query("COMMIT");

    await recalcBatch(batchId, entityId);
    res.json({ success: true, data: await loadBatchWithLines(entityId, batchId), message: "Payment status recorded successfully." });
  } catch (error) {
    await client.query("ROLLBACK");
    next(error);
  } finally {
    client.release();
  }
});

export default router;

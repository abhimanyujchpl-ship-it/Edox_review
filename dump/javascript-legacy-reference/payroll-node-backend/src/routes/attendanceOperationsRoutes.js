import { Router } from "express";

import { pool } from "../config/db.js";
import { createOperationCrudRouter } from "./operationCrudRouter.js";
import { ATTENDANCE_OPERATION_DEFINITIONS } from "../services/operationDefinitions.js";

const YYYY_MM_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

const router = Router();

function parsePositiveInteger(raw) {
  const value = Number.parseInt(String(raw ?? "").trim(), 10);
  return Number.isInteger(value) && value > 0 ? value : null;
}

function parseNonNegativeInteger(raw, fallback = 0) {
  if (raw === null || raw === undefined || raw === "") return fallback;
  const value = Number.parseInt(String(raw).trim(), 10);
  return Number.isInteger(value) && value >= 0 ? value : fallback;
}

function parseUserId(req) {
  return parsePositiveInteger(req.header("x-payroll-user-id"));
}

function nullableString(value) {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  return text || null;
}

function toIsoDateTime(value) {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString();
  const parsed = new Date(String(value));
  return Number.isNaN(parsed.getTime()) ? String(value) : parsed.toISOString();
}

function serializeBatch(row) {
  if (!row) return null;
  return {
    ...row,
    payload: row.payload || {},
    created_at: toIsoDateTime(row.created_at),
    updated_at: toIsoDateTime(row.updated_at),
    deleted_at: toIsoDateTime(row.deleted_at)
  };
}

async function assertEntityExists(entityId) {
  const { rowCount } = await pool.query(`SELECT 1 FROM companies WHERE id = $1 LIMIT 1`, [entityId]);
  return rowCount > 0;
}

function validateBatchPayload(payload) {
  const errors = {};
  if (!payload.batch_name) errors.batch_name = "Batch name is required.";
  if (!payload.payroll_month) errors.payroll_month = "Payroll month is required.";
  if (payload.payroll_month && !YYYY_MM_RE.test(payload.payroll_month)) {
    errors.payroll_month = "Payroll month must be in YYYY-MM format.";
  }
  return errors;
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

router.get("/bulk-import", async (req, res, next) => {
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
    if (req.query.status) {
      params.push(String(req.query.status));
      where.push(`status = $${params.length}`);
    }

    const { rows } = await pool.query(
      `
        SELECT *
        FROM payroll_attendance_import_batches
        WHERE ${where.join(" AND ")}
        ORDER BY updated_at DESC, id DESC
      `,
      params
    );
    res.json({ success: true, data: rows.map(serializeBatch) });
  } catch (error) {
    next(error);
  }
});

router.post("/bulk-import", async (req, res, next) => {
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

    const payload = { ...(req.body || {}) };
    delete payload.entity_id;
    const errors = validateBatchPayload(payload);
    if (Object.keys(errors).length) {
      const validation = buildValidationError(errors);
      res.status(validation.status).json(validation.body);
      return;
    }

    const status = nullableString(req.body?.status) || "draft";
    payload.status = status;
    const inserted = await pool.query(
      `
        INSERT INTO payroll_attendance_import_batches (
          entity_id, batch_name, payroll_month, upload_file_name, total_rows, valid_rows, error_rows,
          status, payload, created_by, updated_by
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11)
        RETURNING *
      `,
      [
        entityId,
        nullableString(payload.batch_name),
        nullableString(payload.payroll_month),
        nullableString(payload.upload_file_name),
        parseNonNegativeInteger(payload.total_rows),
        parseNonNegativeInteger(payload.valid_rows),
        parseNonNegativeInteger(payload.error_rows),
        status,
        JSON.stringify(payload),
        parseUserId(req),
        parseUserId(req)
      ]
    );
    res.json({ success: true, data: serializeBatch(inserted.rows[0]), message: "Attendance import batch saved successfully." });
  } catch (error) {
    next(error);
  }
});

router.put("/bulk-import/:id", async (req, res, next) => {
  try {
    const entityId = parsePositiveInteger(req.body?.entity_id);
    const recordId = parsePositiveInteger(req.params.id);
    if (!entityId) {
      res.status(400).json({ detail: "entity_id is required." });
      return;
    }
    if (!recordId) {
      res.status(400).json({ detail: "Valid batch id is required." });
      return;
    }

    const payload = { ...(req.body || {}) };
    delete payload.entity_id;
    const errors = validateBatchPayload(payload);
    if (Object.keys(errors).length) {
      const validation = buildValidationError(errors);
      res.status(validation.status).json(validation.body);
      return;
    }

    const status = nullableString(req.body?.status) || "draft";
    payload.status = status;
    const updated = await pool.query(
      `
        UPDATE payroll_attendance_import_batches
        SET batch_name = $1,
            payroll_month = $2,
            upload_file_name = $3,
            total_rows = $4,
            valid_rows = $5,
            error_rows = $6,
            status = $7,
            payload = $8::jsonb,
            updated_by = $9,
            updated_at = NOW()
        WHERE id = $10 AND entity_id = $11 AND deleted_at IS NULL
        RETURNING *
      `,
      [
        nullableString(payload.batch_name),
        nullableString(payload.payroll_month),
        nullableString(payload.upload_file_name),
        parseNonNegativeInteger(payload.total_rows),
        parseNonNegativeInteger(payload.valid_rows),
        parseNonNegativeInteger(payload.error_rows),
        status,
        JSON.stringify(payload),
        parseUserId(req),
        recordId,
        entityId
      ]
    );

    if (!updated.rowCount) {
      res.status(404).json({ detail: "Attendance import batch not found." });
      return;
    }

    res.json({ success: true, data: serializeBatch(updated.rows[0]), message: "Attendance import batch updated successfully." });
  } catch (error) {
    next(error);
  }
});

router.patch("/bulk-import/:id/status", async (req, res, next) => {
  try {
    const entityId = parsePositiveInteger(req.body?.entity_id ?? req.query.entity_id);
    const recordId = parsePositiveInteger(req.params.id);
    if (!entityId) {
      res.status(400).json({ detail: "entity_id is required." });
      return;
    }
    if (!recordId) {
      res.status(400).json({ detail: "Valid batch id is required." });
      return;
    }

    const status = nullableString(req.body?.status) || "imported";
    const updated = await pool.query(
      `
        UPDATE payroll_attendance_import_batches
        SET status = $1,
            payload = COALESCE(payload, '{}'::jsonb) || $2::jsonb,
            updated_by = $3,
            updated_at = NOW()
        WHERE id = $4 AND entity_id = $5 AND deleted_at IS NULL
        RETURNING *
      `,
      [status, JSON.stringify({ status }), parseUserId(req), recordId, entityId]
    );

    if (!updated.rowCount) {
      res.status(404).json({ detail: "Attendance import batch not found." });
      return;
    }

    res.json({ success: true, data: serializeBatch(updated.rows[0]), message: "Attendance import status updated successfully." });
  } catch (error) {
    next(error);
  }
});

router.use(createOperationCrudRouter(ATTENDANCE_OPERATION_DEFINITIONS));

export default router;

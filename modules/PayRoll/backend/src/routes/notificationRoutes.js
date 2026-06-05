import { Router } from "express";

import { pool } from "../config/db.js";

const router = Router();
const STATUSES = new Set(["draft", "scheduled", "sent", "cancelled"]);
const YYYY_MM_DD_RE = /^\d{4}-\d{2}-\d{2}$/;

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
  const datePart = text.slice(0, 10);
  return YYYY_MM_DD_RE.test(datePart) && datePart > currentIndiaDate();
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

function toIsoDateTime(value) {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString();
  const parsed = new Date(String(value));
  return Number.isNaN(parsed.getTime()) ? String(value) : parsed.toISOString();
}

function serialize(row) {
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

function validate(body) {
  const errors = {};
  if (!nullableString(body.title)) errors.title = "Message title is required.";
  if (!nullableString(body.message)) errors.message = "Message body is required.";
  const status = nullableString(body.status) || "draft";
  if (!STATUSES.has(status)) errors.status = "Select a valid status.";
  const scheduledAt = nullableString(body.scheduled_at);
  if (scheduledAt) {
    if (Number.isNaN(new Date(scheduledAt).getTime())) {
      errors.scheduled_at = "Enter a valid date/time.";
    } else if (isFutureDate(scheduledAt)) {
      errors.scheduled_at = "Future dates are not allowed.";
    }
  }
  return errors;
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
    const { rows } = await pool.query(
      `SELECT * FROM payroll_notifications WHERE entity_id = $1 AND deleted_at IS NULL ORDER BY updated_at DESC, id DESC`,
      [entityId]
    );
    res.json({ success: true, data: rows.map(serialize) });
  } catch (error) {
    next(error);
  }
});

router.post("/", async (req, res, next) => {
  try {
    const entityId = parsePositiveInteger(req.body?.entity_id);
    if (!entityId) {
      res.status(400).json({ detail: "entity_id is required." });
      return;
    }
    const errors = validate(req.body || {});
    if (Object.keys(errors).length) {
      res.status(422).json({ detail: { message: "Please fix notification validation errors.", errors } });
      return;
    }
    const status = nullableString(req.body?.status) || "draft";
    const payload = {
      audience_detail: nullableString(req.body?.audience_detail),
      integration_note: "Email/SMS/push integration is not connected in Phase 3. Record is saved only."
    };
    const inserted = await pool.query(
      `
        INSERT INTO payroll_notifications (
          entity_id, audience, notification_type, title, message, scheduled_at, status, payload, created_by, updated_by
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10)
        RETURNING *
      `,
      [
        entityId,
        nullableString(req.body?.audience),
        nullableString(req.body?.notification_type),
        nullableString(req.body?.title),
        nullableString(req.body?.message),
        nullableString(req.body?.scheduled_at),
        status,
        JSON.stringify(payload),
        parseUserId(req),
        parseUserId(req)
      ]
    );
    res.json({ success: true, data: serialize(inserted.rows[0]), message: "Notification saved successfully." });
  } catch (error) {
    next(error);
  }
});

router.patch("/:id/status", async (req, res, next) => {
  try {
    const entityId = parsePositiveInteger(req.body?.entity_id ?? req.query.entity_id);
    const recordId = parsePositiveInteger(req.params.id);
    const status = nullableString(req.body?.status);
    if (!entityId || !recordId) {
      res.status(400).json({ detail: "entity_id and notification id are required." });
      return;
    }
    if (!status || !STATUSES.has(status)) {
      res.status(422).json({ detail: { message: "Select a valid status.", errors: { status: "Select a valid status." } } });
      return;
    }
    const updated = await pool.query(
      `
        UPDATE payroll_notifications
        SET status = $1,
            updated_by = $2,
            updated_at = NOW()
        WHERE id = $3 AND entity_id = $4 AND deleted_at IS NULL
        RETURNING *
      `,
      [status, parseUserId(req), recordId, entityId]
    );
    if (!updated.rowCount) {
      res.status(404).json({ detail: "Notification not found." });
      return;
    }
    res.json({ success: true, data: serialize(updated.rows[0]), message: "Notification status updated successfully." });
  } catch (error) {
    next(error);
  }
});

export default router;

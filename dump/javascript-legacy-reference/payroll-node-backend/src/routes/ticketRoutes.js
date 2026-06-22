import { Router } from "express";

import { pool } from "../config/db.js";

const router = Router();
const TICKET_STATUSES = new Set(["open", "in_progress", "resolved", "closed"]);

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

function serializeComment(row) {
  return {
    ...row,
    payload: row.payload || {},
    created_at: toIsoDateTime(row.created_at),
    updated_at: toIsoDateTime(row.updated_at)
  };
}

function serializeTicket(row) {
  if (!row) return null;
  return {
    ...row,
    payload: row.payload || {},
    comments: Array.isArray(row.comments) ? row.comments : [],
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
  if (!nullableString(body.category)) errors.category = "Ticket category is required.";
  if (!nullableString(body.description)) errors.description = "Description is required.";
  const status = nullableString(body.status) || "open";
  if (!TICKET_STATUSES.has(status)) errors.status = "Select a valid status.";
  return errors;
}

async function loadComments(entityId, ticketId) {
  const { rows } = await pool.query(
    `SELECT * FROM payroll_ticket_comments WHERE entity_id = $1 AND ticket_id = $2 ORDER BY created_at ASC, id ASC`,
    [entityId, ticketId]
  );
  return rows.map(serializeComment);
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
      `SELECT * FROM payroll_tickets WHERE entity_id = $1 AND deleted_at IS NULL ORDER BY updated_at DESC, id DESC`,
      [entityId]
    );
    const data = [];
    for (const row of rows) {
      data.push(serializeTicket({ ...row, comments: await loadComments(entityId, row.id) }));
    }
    res.json({ success: true, data });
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
      res.status(422).json({ detail: { message: "Please fix ticket validation errors.", errors } });
      return;
    }
    const status = nullableString(req.body?.status) || "open";
    const inserted = await pool.query(
      `
        INSERT INTO payroll_tickets (
          entity_id, employee_id, employee_code, employee_name, category, priority, description,
          assigned_to, status, payload, created_by, updated_by
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11, $12)
        RETURNING *
      `,
      [
        entityId,
        parsePositiveInteger(req.body?.employee_id),
        nullableString(req.body?.employee_code),
        nullableString(req.body?.employee_name),
        nullableString(req.body?.category),
        nullableString(req.body?.priority) || "medium",
        nullableString(req.body?.description),
        nullableString(req.body?.assigned_to),
        status,
        JSON.stringify({ attachment_placeholder: nullableString(req.body?.attachment_placeholder) }),
        parseUserId(req),
        parseUserId(req)
      ]
    );
    res.json({ success: true, data: serializeTicket({ ...inserted.rows[0], comments: [] }), message: "Ticket created successfully." });
  } catch (error) {
    next(error);
  }
});

router.put("/:id", async (req, res, next) => {
  try {
    const entityId = parsePositiveInteger(req.body?.entity_id);
    const recordId = parsePositiveInteger(req.params.id);
    if (!entityId || !recordId) {
      res.status(400).json({ detail: "entity_id and ticket id are required." });
      return;
    }
    const errors = validate(req.body || {});
    if (Object.keys(errors).length) {
      res.status(422).json({ detail: { message: "Please fix ticket validation errors.", errors } });
      return;
    }
    const updated = await pool.query(
      `
        UPDATE payroll_tickets
        SET employee_id = $1,
            employee_code = $2,
            employee_name = $3,
            category = $4,
            priority = $5,
            description = $6,
            assigned_to = $7,
            status = $8,
            payload = $9::jsonb,
            updated_by = $10,
            updated_at = NOW()
        WHERE id = $11 AND entity_id = $12 AND deleted_at IS NULL
        RETURNING *
      `,
      [
        parsePositiveInteger(req.body?.employee_id),
        nullableString(req.body?.employee_code),
        nullableString(req.body?.employee_name),
        nullableString(req.body?.category),
        nullableString(req.body?.priority) || "medium",
        nullableString(req.body?.description),
        nullableString(req.body?.assigned_to),
        nullableString(req.body?.status) || "open",
        JSON.stringify({ attachment_placeholder: nullableString(req.body?.attachment_placeholder) }),
        parseUserId(req),
        recordId,
        entityId
      ]
    );
    if (!updated.rowCount) {
      res.status(404).json({ detail: "Ticket not found." });
      return;
    }
    res.json({ success: true, data: serializeTicket({ ...updated.rows[0], comments: await loadComments(entityId, recordId) }), message: "Ticket updated successfully." });
  } catch (error) {
    next(error);
  }
});

router.post("/:id/comments", async (req, res, next) => {
  try {
    const entityId = parsePositiveInteger(req.body?.entity_id);
    const ticketId = parsePositiveInteger(req.params.id);
    const commentText = nullableString(req.body?.comment_text);
    if (!entityId || !ticketId) {
      res.status(400).json({ detail: "entity_id and ticket id are required." });
      return;
    }
    if (!commentText) {
      res.status(422).json({ detail: { message: "Comment is required.", errors: { comment_text: "Comment is required." } } });
      return;
    }
    const inserted = await pool.query(
      `
        INSERT INTO payroll_ticket_comments (entity_id, ticket_id, comment_text, payload, created_by, updated_by)
        VALUES ($1, $2, $3, $4::jsonb, $5, $6)
        RETURNING *
      `,
      [entityId, ticketId, commentText, JSON.stringify({}), parseUserId(req), parseUserId(req)]
    );
    await pool.query(`UPDATE payroll_tickets SET updated_at = NOW(), updated_by = $1 WHERE id = $2 AND entity_id = $3`, [parseUserId(req), ticketId, entityId]);
    res.json({ success: true, data: serializeComment(inserted.rows[0]), message: "Ticket comment added successfully." });
  } catch (error) {
    next(error);
  }
});

export default router;

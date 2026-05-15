import { randomUUID } from "node:crypto";
import { pool } from "../../config/db.js";

function dateToYmd(value) {
  if (!value) return "";
  if (typeof value === "string") return value.slice(0, 10);
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, "0");
    const d = String(value.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  return String(value).slice(0, 10);
}

function mapRow(row) {
  const data = row.data && typeof row.data === "object" ? row.data : {};
  return {
    id: row.id,
    ...data,
    startDate: data.startDate || dateToYmd(row.start_date),
    endDate: data.endDate || dateToYmd(row.end_date),
    attachments: Array.isArray(row.attachments) ? row.attachments : [],
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

export function createModuleRepository(moduleKey) {
  async function listRecords() {
    const { rows } = await pool.query(
      `SELECT * FROM tracker_module_records WHERE module_key = $1 ORDER BY updated_at DESC, created_at DESC`,
      [moduleKey]
    );
    return rows.map(mapRow);
  }

  async function findRecordById(id) {
    const { rows } = await pool.query(
      `SELECT * FROM tracker_module_records WHERE module_key = $1 AND id = $2 LIMIT 1`,
      [moduleKey, id]
    );
    return rows[0] ? mapRow(rows[0]) : null;
  }

  async function findRecordByImportKey(importKey) {
    const { rows } = await pool.query(
      `SELECT * FROM tracker_module_records WHERE module_key = $1 AND import_key = $2 LIMIT 1`,
      [moduleKey, importKey]
    );
    return rows[0] ? mapRow(rows[0]) : null;
  }

  async function createRecord({ importKey, startDate, endDate, amount, data, attachments }) {
    const id = randomUUID();
    const { rows } = await pool.query(
      `INSERT INTO tracker_module_records (id, module_key, import_key, start_date, end_date, amount, data, attachments)
       VALUES ($1, $2, $3, NULLIF($4, '')::date, NULLIF($5, '')::date, $6, $7::jsonb, $8::jsonb)
       RETURNING *`,
      [id, moduleKey, importKey, startDate || "", endDate || "", Number(amount || 0), JSON.stringify(data || {}), JSON.stringify(attachments || [])]
    );
    return mapRow(rows[0]);
  }

  async function updateRecord(id, { importKey, startDate, endDate, amount, data, attachments }) {
    const { rows } = await pool.query(
      `UPDATE tracker_module_records
       SET import_key = $3,
           start_date = NULLIF($4, '')::date,
           end_date = NULLIF($5, '')::date,
           amount = $6,
           data = $7::jsonb,
           attachments = $8::jsonb,
           updated_at = NOW()
       WHERE module_key = $1 AND id = $2
       RETURNING *`,
      [moduleKey, id, importKey, startDate || "", endDate || "", Number(amount || 0), JSON.stringify(data || {}), JSON.stringify(attachments || [])]
    );
    return rows[0] ? mapRow(rows[0]) : null;
  }

  async function deleteRecord(id) {
    const result = await pool.query(`DELETE FROM tracker_module_records WHERE module_key = $1 AND id = $2`, [moduleKey, id]);
    return (result.rowCount || 0) > 0;
  }

  return { listRecords, findRecordById, findRecordByImportKey, createRecord, updateRecord, deleteRecord };
}


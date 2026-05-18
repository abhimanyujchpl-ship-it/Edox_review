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
  const dataSource =
    (row.row_data && typeof row.row_data === "object" ? row.row_data : null)
    || (row.data && typeof row.data === "object" ? row.data : null)
    || {};
  return {
    id: row.id,
    entity_id: row.entity_id || "",
    ...dataSource,
    startDate: dataSource.startDate || dateToYmd(row.start_date),
    endDate: dataSource.endDate || dateToYmd(row.end_date),
    attachments: Array.isArray(row.attachments) ? row.attachments : [],
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

export function createModuleRepository(moduleKey) {
  async function listRecords(entityId) {
    const { rows } = await pool.query(
      `SELECT *
       FROM tracker_module_records
       WHERE module_key = $1
         AND entity_id = $2
       ORDER BY updated_at DESC, created_at DESC`,
      [moduleKey, entityId]
    );
    return rows.map(mapRow);
  }

  async function findRecordById(id, entityId) {
    const { rows } = await pool.query(
      `SELECT *
       FROM tracker_module_records
       WHERE module_key = $1
         AND id = $2
         AND entity_id = $3
       LIMIT 1`,
      [moduleKey, id, entityId]
    );
    return rows[0] ? mapRow(rows[0]) : null;
  }

  async function findRecordByImportKey(importKey, entityId) {
    const { rows } = await pool.query(
      `SELECT *
       FROM tracker_module_records
       WHERE module_key = $1
         AND import_key = $2
         AND entity_id = $3
       LIMIT 1`,
      [moduleKey, importKey, entityId]
    );
    return rows[0] ? mapRow(rows[0]) : null;
  }

  async function createRecord({ entityId, importKey, startDate, endDate, amount, data, attachments }) {
    const id = randomUUID();
    const { rows } = await pool.query(
      `INSERT INTO tracker_module_records (
         id, entity_id, module_key, import_key, start_date, end_date, amount, data, row_data, attachments
       )
       VALUES (
         $1, $2, $3, $4, NULLIF($5, '')::date, NULLIF($6, '')::date, $7, $8::jsonb, $9::jsonb, $10::jsonb
       )
       RETURNING *`,
      [
        id,
        entityId,
        moduleKey,
        importKey,
        startDate || "",
        endDate || "",
        Number(amount || 0),
        JSON.stringify(data || {}),
        JSON.stringify(data || {}),
        JSON.stringify(attachments || [])
      ]
    );
    return mapRow(rows[0]);
  }

  async function updateRecord(id, entityId, { importKey, startDate, endDate, amount, data, attachments }) {
    const { rows } = await pool.query(
      `UPDATE tracker_module_records
       SET import_key = $3,
           start_date = NULLIF($4, '')::date,
           end_date = NULLIF($5, '')::date,
           amount = $6,
           data = $7::jsonb,
           row_data = $8::jsonb,
           attachments = $9::jsonb,
           updated_at = NOW()
       WHERE module_key = $1
         AND id = $2
         AND entity_id = $10
       RETURNING *`,
      [
        moduleKey,
        id,
        importKey,
        startDate || "",
        endDate || "",
        Number(amount || 0),
        JSON.stringify(data || {}),
        JSON.stringify(data || {}),
        JSON.stringify(attachments || []),
        entityId
      ]
    );
    return rows[0] ? mapRow(rows[0]) : null;
  }

  async function deleteRecord(id, entityId) {
    const result = await pool.query(
      `DELETE FROM tracker_module_records
       WHERE module_key = $1
         AND id = $2
         AND entity_id = $3`,
      [moduleKey, id, entityId]
    );
    return (result.rowCount || 0) > 0;
  }

  return { listRecords, findRecordById, findRecordByImportKey, createRecord, updateRecord, deleteRecord };
}


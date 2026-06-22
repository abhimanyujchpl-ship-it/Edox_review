import { randomUUID } from "node:crypto";
import { pool } from "../../config/db.js";

function mapRow(row) {
  return {
    id: row.id,
    entityId: row.entity_id || "",
    moduleKey: row.module_key,
    fileName: row.file_name,
    fileType: row.file_type,
    fileSize: Number(row.file_size || 0),
    moduleName: row.module_name,
    uploadedBy: row.uploaded_by,
    totalRows: Number(row.total_rows || 0),
    successRows: Number(row.success_rows || 0),
    failedRows: Number(row.failed_rows || 0),
    duplicateRows: Number(row.duplicate_rows || 0),
    skippedRows: Number(row.skipped_rows || 0),
    status: row.status,
    errorSummary: row.error_summary || "",
    validationStatus: row.validation_status || "",
    createdAt: row.created_at,
    completedAt: row.completed_at,
    sourceRows: Array.isArray(row.source_rows) ? row.source_rows : [],
    failedRowDetails: Array.isArray(row.failed_row_details) ? row.failed_row_details : [],
    resultSummary: row.result_summary && typeof row.result_summary === "object" ? row.result_summary : {}
  };
}

export function createUploadBatchRepository(moduleKey) {
  async function listBatches(entityId) {
    const { rows } = await pool.query(
      `SELECT *
       FROM tracker_upload_batches
       WHERE module_key = $1
         AND entity_id = $2
       ORDER BY created_at DESC`,
      [moduleKey, entityId]
    );
    return rows.map(mapRow);
  }

  async function getBatch(id, entityId) {
    const { rows } = await pool.query(
      `SELECT *
       FROM tracker_upload_batches
       WHERE module_key = $1
         AND id = $2
         AND entity_id = $3
       LIMIT 1`,
      [moduleKey, id, entityId]
    );
    return rows[0] ? mapRow(rows[0]) : null;
  }

  async function createBatch(payload, entityId) {
    const id = randomUUID();
    const { rows } = await pool.query(
      `INSERT INTO tracker_upload_batches (
        id, entity_id, module_key, file_name, file_type, file_size, module_name, uploaded_by,
        total_rows, success_rows, failed_rows, duplicate_rows, skipped_rows, status,
        error_summary, validation_status, source_rows, failed_row_details, result_summary, completed_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8,
        $9, $10, $11, $12, $13, $14,
        $15, $16, $17::jsonb, $18::jsonb, $19::jsonb, NOW()
      ) RETURNING *`,
      [
        id,
        entityId,
        moduleKey,
        payload.fileName || "",
        payload.fileType || "",
        Number(payload.fileSize || 0),
        payload.moduleName || moduleKey,
        payload.uploadedBy || "",
        Number(payload.totalRows || 0),
        Number(payload.successRows || 0),
        Number(payload.failedRows || 0),
        Number(payload.duplicateRows || 0),
        Number(payload.skippedRows || 0),
        payload.status || "Completed",
        payload.errorSummary || "",
        payload.validationStatus || "",
        JSON.stringify(payload.sourceRows || []),
        JSON.stringify(payload.failedRowDetails || []),
        JSON.stringify(payload.resultSummary || {})
      ]
    );
    return mapRow(rows[0]);
  }

  async function deleteBatch(id, entityId) {
    const result = await pool.query(
      `DELETE FROM tracker_upload_batches
       WHERE module_key = $1
         AND id = $2
         AND entity_id = $3`,
      [moduleKey, id, entityId]
    );
    return (result.rowCount || 0) > 0;
  }

  return { listBatches, getBatch, createBatch, deleteBatch };
}


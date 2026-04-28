const path = require('path');
const pool = require('../config/database');

const deriveFileType = (file) => {
  if (!file) return null;
  const ext = path.extname(file.originalname || file.filename || '').replace('.', '').toUpperCase();
  return ext || (file.mimetype ? file.mimetype.toUpperCase() : null);
};

const createUploadRecord = async ({
  clientId,
  financialYearId,
  userId,
  uploadType,
  returnPeriod,
  file,
}) => {
  const storedFilename = file?.filename || file?.originalname || null;
  const originalFilename = file?.originalname || storedFilename || null;
  const fileSize = file?.size || null;
  const fileType = deriveFileType(file);

  const result = await pool.query(
    `INSERT INTO uploads (
      client_id, financial_year_id, user_id,
      file_name, file_type, upload_type, status,
      records_processed, records_success, records_failed, error_message,
      original_filename, stored_filename, file_size, return_period
    ) VALUES (
      $1, $2, $3,
      $4, $5, $6, $7,
      $8, $9, $10, $11,
      $12, $13, $14, $15
    ) RETURNING *`,
    [
      clientId,
      financialYearId || null,
      userId || null,
      storedFilename || 'upload',
      fileType,
      uploadType,
      'processing',
      0,
      0,
      0,
      null,
      originalFilename,
      storedFilename,
      fileSize,
      returnPeriod || null,
    ]
  );

  return result.rows[0];
};

const deriveStatus = (success, failed) => {
  if (failed > 0 && success > 0) return 'partial';
  if (failed > 0 && success === 0) return 'error';
  return 'processed';
};

const finalizeUpload = async (uploadId, {
  processed = 0,
  success = 0,
  failed = 0,
  errorMessage = null,
  returnPeriod = null,
  status = null,
} = {}) => {
  const finalStatus = status || deriveStatus(success, failed);
  await pool.query(
    `UPDATE uploads SET
      status = $1,
      records_processed = $2,
      records_success = $3,
      records_failed = $4,
      error_message = $5,
      return_period = COALESCE($6, return_period)
     WHERE id = $7`,
    [
      finalStatus,
      processed,
      success,
      failed,
      errorMessage,
      returnPeriod,
      uploadId,
    ]
  );
};

const recordValidationErrors = async (uploadId, errors = []) => {
  if (!errors.length) return;
  const values = [];
  const params = [];
  let idx = 1;
  errors.slice(0, 100).forEach((err) => {
    values.push(`($${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++})`);
    params.push(
      uploadId,
      err.row_number || err.row || err.invoice || null,
      err.field_name || null,
      err.error_value || err.field_value || null,
      err.error || err.error_message || String(err)
    );
  });
  await pool.query(
    `INSERT INTO upload_validations (upload_id, row_number, field_name, field_value, error_message)
     VALUES ${values.join(',')}`,
    params
  );
};

module.exports = {
  createUploadRecord,
  finalizeUpload,
  recordValidationErrors,
  deriveStatus,
};

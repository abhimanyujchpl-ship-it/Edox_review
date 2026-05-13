const express = require('express');
const path = require('path');
const fs = require('fs');
const pool = require('../config/database');
const authMiddleware = require('../middleware/auth');
const { enforceClientAccess } = require('../middleware/clientAccess');

const router = express.Router();
router.use(authMiddleware);
router.use(enforceClientAccess());

// Helper to verify client access
const verifyAccess = async (clientId, req) => {
  if (req?.trustedGateway) {
    const scopedClientId = Number(req?.platformContext?.clientId || req?.platformContext?.companyId || 0);
    if (Number.isInteger(scopedClientId) && scopedClientId > 0) {
      return Number(clientId) === scopedClientId;
    }
    return false;
  }

  const userId = req?.user?.id;
  const result = await pool.query(
    `SELECT c.id FROM clients c
     JOIN workspace_members wm ON c.workspace_id = wm.workspace_id
     WHERE c.id = $1 AND wm.user_id = $2`,
    [clientId, userId]
  );
  return result.rows.length > 0;
};

const getStatusCategory = (status, row) => {
  const raw = (status || '').toLowerCase();
  if (['error', 'rejected', 'failed'].includes(raw)) return 'error';
  if (['processing', 'pending', 'not_processed'].includes(raw)) return 'not_processed';
  if (['partial', 'overwritten'].includes(raw)) return 'processed';
  if (['processed', 'imported', 'completed', 'success'].includes(raw)) return 'processed';
  if ((row?.records_failed || 0) > 0) return 'processed';
  return 'not_processed';
};

// ============================================================
// UPLOAD MANAGEMENT
// ============================================================

// Get all uploads for a client
router.get('/client/:clientId', async (req, res) => {
  try {
    const requestedClientId = Number(req.params.clientId);
    const scopedClientId = req?.trustedGateway
      ? Number(req?.platformContext?.clientId || req?.platformContext?.companyId || 0)
      : null;
    const effectiveClientId =
      Number.isInteger(scopedClientId) && scopedClientId > 0 ? scopedClientId : requestedClientId;

    if (!Number.isInteger(effectiveClientId) || effectiveClientId <= 0) {
      return res.status(400).json({ success: false, message: 'Invalid client id.' });
    }

    const {
      financialYearId,
      uploadType,
      status,
      statusCategory,
      fileType,
      search,
      returnPeriod,
      fromDate,
      toDate,
      page = 1,
      pageSize = 50,
    } = req.query;
    
    if (!await verifyAccess(effectiveClientId, req)) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

    const baseFrom = `
      FROM uploads u
      LEFT JOIN users us ON u.user_id = us.id
      LEFT JOIN clients c ON u.client_id = c.id
      LEFT JOIN financial_years fy ON u.financial_year_id = fy.id
      LEFT JOIN LATERAL (
        SELECT COUNT(*)::int AS error_count
        FROM upload_validations uv
        WHERE uv.upload_id = u.id
      ) uv ON TRUE
    `;

    const statusCase = `
      CASE
        WHEN LOWER(COALESCE(u.status, '')) IN ('error', 'rejected', 'failed') THEN 'error'
        WHEN LOWER(COALESCE(u.status, '')) IN ('processing', 'pending', 'not_processed') THEN 'not_processed'
        WHEN LOWER(COALESCE(u.status, '')) IN ('partial', 'overwritten', 'processed', 'imported', 'completed', 'success') THEN 'processed'
        WHEN (COALESCE(u.records_failed, 0) + COALESCE(uv.error_count, 0)) > 0 THEN 'processed'
        ELSE 'not_processed'
      END
    `;

    const params = [effectiveClientId];
    const filters = ['u.client_id = $1'];

    if (financialYearId) {
      params.push(financialYearId);
      filters.push(`u.financial_year_id = $${params.length}`);
    }

    if (uploadType) {
      params.push(uploadType);
      filters.push(`u.upload_type = $${params.length}`);
    }

    if (status) {
      params.push(status);
      filters.push(`u.status = $${params.length}`);
    }

    if (statusCategory) {
      params.push(statusCategory);
      filters.push(`${statusCase} = $${params.length}`);
    }

    if (returnPeriod) {
      params.push(returnPeriod);
      filters.push(`u.return_period = $${params.length}`);
    }

    if (fromDate) {
      params.push(fromDate);
      filters.push(`u.created_at >= $${params.length}`);
    }

    if (toDate) {
      params.push(toDate);
      filters.push(`u.created_at <= $${params.length}`);
    }

    if (search) {
      params.push(`%${search}%`);
      filters.push(`(
        COALESCE(u.original_filename, '') ILIKE $${params.length}
        OR COALESCE(u.file_name, '') ILIKE $${params.length}
        OR COALESCE(us.name, '') ILIKE $${params.length}
        OR COALESCE(u.upload_type, '') ILIKE $${params.length}
      )`);
    }

    if (fileType) {
      const norm = String(fileType).replace('.', '').toLowerCase();
      params.push(norm);
      params.push(`%.${norm}`);
      filters.push(`(
        LOWER(COALESCE(u.file_type, '')) = $${params.length - 1}
        OR LOWER(COALESCE(u.original_filename, '')) LIKE $${params.length}
        OR LOWER(COALESCE(u.file_name, '')) LIKE $${params.length}
      )`);
    }

    const whereSql = filters.length ? `WHERE ${filters.join(' AND ')}` : '';

    const summaryQuery = `
      SELECT
        COUNT(*)::int AS total,
        SUM(CASE WHEN ${statusCase} = 'processed' THEN 1 ELSE 0 END)::int AS processed,
        SUM(CASE WHEN ${statusCase} = 'error' THEN 1 ELSE 0 END)::int AS error,
        SUM(CASE WHEN ${statusCase} = 'not_processed' THEN 1 ELSE 0 END)::int AS not_processed
      ${baseFrom}
      ${whereSql}
    `;

    const summaryResult = await pool.query(summaryQuery, params);
    const summaryRow = summaryResult.rows[0] || { total: 0, processed: 0, error: 0, not_processed: 0 };

    const pageNum = Math.max(parseInt(page, 10) || 1, 1);
    const size = Math.min(Math.max(parseInt(pageSize, 10) || 50, 1), 200);
    const offset = (pageNum - 1) * size;

    const dataQuery = `
      SELECT u.*, us.name as uploaded_by_name,
             c.name as client_name, c.gstin as client_gstin,
             fy.name as financial_year_name,
             COALESCE(uv.error_count, 0) as error_count
      ${baseFrom}
      ${whereSql}
      ORDER BY u.created_at DESC
      LIMIT $${params.length + 1} OFFSET $${params.length + 2}
    `;

    const dataParams = [...params, size, offset];

    const result = await pool.query(dataQuery, dataParams);

    res.json({
      success: true,
      data: {
        uploads: result.rows,
        summary: {
          total: summaryRow.total || 0,
          processed: summaryRow.processed || 0,
          error: summaryRow.error || 0,
          not_processed: summaryRow.not_processed || 0,
        },
        pagination: {
          page: pageNum,
          pageSize: size,
          total: summaryRow.total || 0,
          totalPages: size > 0 ? Math.ceil((summaryRow.total || 0) / size) : 0,
        },
      }
    });
  } catch (error) {
    console.error('Get uploads error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Get upload details with validation errors
router.get('/:uploadId', async (req, res) => {
  try {
    const { uploadId } = req.params;
    
    const upload = await pool.query(
      `SELECT u.*, us.name as uploaded_by_name,
              c.name as client_name, c.gstin as client_gstin,
              fy.name as financial_year_name
       FROM uploads u
       LEFT JOIN users us ON u.user_id = us.id
       LEFT JOIN clients c ON u.client_id = c.id
       LEFT JOIN financial_years fy ON u.financial_year_id = fy.id
       WHERE u.id = $1`,
      [uploadId]
    );

    if (upload.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Upload not found.' });
    }

    if (!await verifyAccess(upload.rows[0].client_id, req)) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

    const validations = await pool.query(
      `SELECT * FROM upload_validations WHERE upload_id = $1 ORDER BY row_number, id`,
      [uploadId]
    );

    res.json({
      success: true,
      data: {
        upload: upload.rows[0],
        validations: validations.rows,
      }
    });
  } catch (error) {
    console.error('Get upload details error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Download uploaded file
router.get('/:uploadId/download', async (req, res) => {
  try {
    const { uploadId } = req.params;

    const upload = await pool.query(
      `SELECT u.*
       FROM uploads u
       WHERE u.id = $1`,
      [uploadId]
    );

    if (upload.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Upload not found.' });
    }

    if (!await verifyAccess(upload.rows[0].client_id, req)) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

    const row = upload.rows[0];
    const storedName = row.stored_filename || row.file_name || row.original_filename;
    if (!storedName) {
      return res.status(404).json({ success: false, message: 'File not available.' });
    }

    const uploadsRoot = path.resolve(path.join(__dirname, '../uploads'));
    const normalizedStoredName = String(storedName).replace(/\\/g, '/');
    const allowImportsSubdir = normalizedStoredName.startsWith('imports/');
    const relativeStoredPath = allowImportsSubdir ? normalizedStoredName : path.basename(normalizedStoredName);
    const filePath = path.resolve(path.join(uploadsRoot, relativeStoredPath));

    if (!filePath.startsWith(uploadsRoot + path.sep) && filePath !== uploadsRoot) {
      return res.status(400).json({ success: false, message: 'Invalid stored file path.' });
    }

    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ success: false, message: 'File not found on server.' });
    }

    const downloadName = row.original_filename || row.file_name || path.basename(normalizedStoredName);
    return res.download(filePath, downloadName);
  } catch (error) {
    console.error('Download upload error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Update upload status
router.patch('/:uploadId/status', async (req, res) => {
  try {
    const { uploadId } = req.params;
    const { status } = req.body;

    const upload = await pool.query('SELECT * FROM uploads WHERE id = $1', [uploadId]);
    if (upload.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Upload not found.' });
    }

    if (!await verifyAccess(upload.rows[0].client_id, req)) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

    await pool.query(
      'UPDATE uploads SET status = $1 WHERE id = $2',
      [status, uploadId]
    );

    res.json({ success: true, message: 'Status updated.' });
  } catch (error) {
    console.error('Update upload status error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Delete upload and associated data
router.delete('/:uploadId', async (req, res) => {
  try {
    const { uploadId } = req.params;

    const upload = await pool.query('SELECT * FROM uploads WHERE id = $1', [uploadId]);
    if (upload.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Upload not found.' });
    }

    if (!await verifyAccess(upload.rows[0].client_id, req)) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

    // Delete associated validation errors
    await pool.query('DELETE FROM upload_validations WHERE upload_id = $1', [uploadId]);
    
    // Delete the upload record
    await pool.query('DELETE FROM uploads WHERE id = $1', [uploadId]);

    res.json({ success: true, message: 'Upload deleted.' });
  } catch (error) {
    console.error('Delete upload error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

module.exports = router;

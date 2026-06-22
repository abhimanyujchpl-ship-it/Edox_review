const express = require('express');
const multer = require('multer');
const xlsx = require('xlsx');
const ExcelJS = require('exceljs');
const path = require('path');
const fs = require('fs');
const pool = require('../config/database');
const authMiddleware = require('../middleware/auth');
const { enforceClientAccess, userHasClientAccess, gatewayHasClientAccess } = require('../middleware/clientAccess');
const { createUploadRecord, finalizeUpload, recordValidationErrors } = require('../utils/uploadTracking');

const router = express.Router();
router.use(authMiddleware);
router.use(enforceClientAccess());

function toPositiveInt(value) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

const TABLE_VARCHAR_LIMIT_CACHE = new Map();

async function getTableVarcharLimits(db, tableName) {
  const cacheKey = String(tableName || '').trim();
  if (!cacheKey) return {};
  if (TABLE_VARCHAR_LIMIT_CACHE.has(cacheKey)) {
    return TABLE_VARCHAR_LIMIT_CACHE.get(cacheKey);
  }
  const limitsQuery = await db.query(
    `SELECT column_name, character_maximum_length
       FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = $1
        AND data_type = 'character varying'
        AND character_maximum_length IS NOT NULL`,
    [cacheKey]
  );
  const limits = {};
  for (const row of limitsQuery.rows) {
    if (row?.column_name && Number.isInteger(row?.character_maximum_length)) {
      limits[row.column_name] = row.character_maximum_length;
    }
  }
  TABLE_VARCHAR_LIMIT_CACHE.set(cacheKey, limits);
  return limits;
}

function fitToVarcharLimit(value, columnName, limits) {
  if (value === null || value === undefined) return value;
  const maxLength = Number(limits?.[columnName] || 0);
  if (!maxLength) return value;
  const text = String(value);
  if (text.length <= maxLength) return text;
  return text.slice(0, maxLength);
}

async function assertClientScopeForRequest({ req, clientId }) {
  if (!clientId) return false;
  if (req.trustedGateway) {
    return gatewayHasClientAccess(clientId, req.platformContext || null);
  }
  const userId = toPositiveInt(req.user?.id);
  if (!userId) return false;
  return userHasClientAccess(clientId, userId);
}

async function getBatchWithScope({
  db = pool,
  req,
  batchId,
  forUpdate = false,
}) {
  const parsedBatchId = toPositiveInt(batchId);
  if (!parsedBatchId) {
    const error = new Error('Invalid batch id.');
    error.status = 400;
    throw error;
  }

  const query = `
    SELECT b.*, c.workspace_id, u.name AS user_name, u.email AS user_email
    FROM books_import_batches b
    LEFT JOIN clients c ON c.id = b.client_id
    LEFT JOIN users u ON u.id = b.user_id
    WHERE b.id = $1
    ${forUpdate ? 'FOR UPDATE OF b' : ''}`;
  const result = await db.query(query, [parsedBatchId]);
  if (!result.rows.length) {
    const error = new Error('Batch not found');
    error.status = 404;
    throw error;
  }

  const batch = result.rows[0];
  const allowed = await assertClientScopeForRequest({ req, clientId: batch.client_id });
  if (!allowed) {
    const error = new Error('Access denied for client scope.');
    error.status = 403;
    throw error;
  }

  return batch;
}

const TABLE_SEARCH_COLUMN_CACHE = new Map();

async function getTableSearchFields(db, tableName) {
  const cacheKey = String(tableName || '').trim();
  if (!cacheKey) return [];
  if (TABLE_SEARCH_COLUMN_CACHE.has(cacheKey)) {
    return TABLE_SEARCH_COLUMN_CACHE.get(cacheKey);
  }
  const columnsQuery = await db.query(
    `SELECT column_name
       FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = $1
      ORDER BY ordinal_position`,
    [cacheKey]
  );
  const fields = columnsQuery.rows
    .map((row) => String(row?.column_name || '').trim())
    .filter(Boolean);
  TABLE_SEARCH_COLUMN_CACHE.set(cacheKey, fields);
  return fields;
}

function appendSearchClause({ query, params, alias, fields, search, extraExpressions = [] }) {
  const text = String(search || '').trim();
  if (!text) return query;

  params.push(`%${text}%`);
  const placeholder = `$${params.length}`;
  const clauses = [
    ...fields.map((field) => `COALESCE(${alias}.${field}::text, '') ILIKE ${placeholder}`),
    ...extraExpressions.map((expression) => `COALESCE(${expression}::text, '') ILIKE ${placeholder}`),
  ];
  return `${query} AND (${clauses.join(' OR ')})`;
}

const BATCH_RESULT_STATUS_VALUES = new Set(['all', 'imported', 'updated', 'ignored', 'flagged', 'pending']);

function parseJsonObject(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  if (typeof value !== 'string' || !value.trim()) return {};
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function getBatchSourceInfo(batch) {
  const details = parseJsonObject(batch?.error_details);
  const sourceType = String(details.sourceType || details.source_type || '').trim()
    || (String(batch?.stored_filename || '').startsWith('tally_connector:') ? 'tally_connector' : 'file');
  const sourceLabel = String(details.sourceLabel || details.source_label || batch?.original_filename || '').trim();
  const normalizedSource = sourceType === 'tally_connector' ? 'tally_connector' : sourceType || 'file';
  return {
    source_type: normalizedSource,
    source_label: sourceLabel || (normalizedSource === 'tally_connector' ? 'Tally Connector' : 'Excel / CSV Upload'),
    how_imported: normalizedSource === 'tally_connector' ? 'Tally Connector' : 'Excel / CSV Upload',
  };
}

function batchResultBaseCte(batch) {
  const module = batch.module;
  const stagingTable = module === 'sales' ? 'books_import_staging_sales' : 'books_import_staging_purchases';
  const booksTable = module === 'sales' ? 'books_sales' : 'books_purchases';
  return `
    WITH result_rows AS (
      SELECT
        'staged'::text AS record_scope,
        COALESCE(s.final_status, 'pending')::text AS result_status,
        COALESCE(s.row_number, s.id) AS result_sort,
        s.id AS result_id,
        to_jsonb(s)
          || jsonb_build_object(
            'record_scope', 'staged',
            'final_status', COALESCE(s.final_status, 'pending'),
            'result_status', COALESCE(s.final_status, 'pending'),
            'decision_by_name', COALESCE(u.name, u.email),
            'existing_record', CASE WHEN s.matched_existing_id IS NOT NULL THEN to_jsonb(e) ELSE NULL END
          ) AS payload
      FROM ${stagingTable} s
      LEFT JOIN ${booksTable} e ON e.id = s.matched_existing_id
      LEFT JOIN users u ON u.id = s.decision_by
      WHERE s.batch_id = $1

      UNION ALL

      SELECT
        'missing_in_upload'::text AS record_scope,
        COALESCE(
          m.final_status,
          CASE
            WHEN COALESCE(m.decision, 'pending') IN ('pending', 'keep') THEN 'ignored'
            ELSE 'flagged'
          END
        )::text AS result_status,
        COALESCE(m.id, 0) + 100000000 AS result_sort,
        m.id AS result_id,
        to_jsonb(m)
          || jsonb_build_object(
            'record_scope', 'missing_in_upload',
            'match_category', 'missing_in_upload',
            'final_status', COALESCE(
              m.final_status,
              CASE
                WHEN COALESCE(m.decision, 'pending') IN ('pending', 'keep') THEN 'ignored'
                ELSE 'flagged'
              END
            ),
            'result_status', COALESCE(
              m.final_status,
              CASE
                WHEN COALESCE(m.decision, 'pending') IN ('pending', 'keep') THEN 'ignored'
                ELSE 'flagged'
              END
            ),
            'decision_by_name', COALESCE(u.name, u.email),
            'existing_record', NULL
          ) AS payload
      FROM books_import_missing_items m
      LEFT JOIN users u ON u.id = m.decision_by
      WHERE m.batch_id = $1

      UNION ALL

      SELECT
        'transfer'::text AS record_scope,
        COALESCE(t.final_status, 'pending')::text AS result_status,
        COALESCE(t.row_number, t.id) + 200000000 AS result_sort,
        t.id AS result_id,
        to_jsonb(t)
          || jsonb_build_object(
            'record_scope', 'transfer',
            'match_category', 'transfer',
            'final_status', COALESCE(t.final_status, 'pending'),
            'result_status', COALESCE(t.final_status, 'pending'),
            'decision_by_name', COALESCE(u.name, u.email),
            'existing_record', NULL
          ) AS payload
      FROM books_import_transfer_items t
      LEFT JOIN users u ON u.id = t.decision_by
      WHERE t.batch_id = $1
    )
  `;
}

function buildBatchResultWhere({ params, status, search }) {
  const clauses = [];
  const normalizedStatus = String(status || 'all').trim().toLowerCase();
  if (normalizedStatus !== 'all') {
    params.push(normalizedStatus);
    clauses.push(`result_status = $${params.length}`);
  }
  const searchText = String(search || '').trim();
  if (searchText) {
    params.push(`%${searchText}%`);
    clauses.push(`payload::text ILIKE $${params.length}`);
  }
  return clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
}

async function getBatchResultSummary(db, batch) {
  const result = await db.query(
    `${batchResultBaseCte(batch)}
     SELECT result_status, COUNT(*)::int AS count
     FROM result_rows
     GROUP BY result_status`,
    [batch.id]
  );
  return result.rows.reduce((acc, row) => {
    acc[row.result_status] = row.count;
    acc.all += row.count;
    return acc;
  }, { all: 0, imported: 0, updated: 0, ignored: 0, flagged: 0, pending: 0 });
}

async function getBatchResultRows(db, batch, { status = 'all', search = '', page = 1, limit = 50, includePagination = true } = {}) {
  const normalizedStatus = String(status || 'all').trim().toLowerCase();
  const finalStatus = BATCH_RESULT_STATUS_VALUES.has(normalizedStatus) ? normalizedStatus : 'all';
  const params = [batch.id];
  const whereSql = buildBatchResultWhere({ params, status: finalStatus, search });
  const cte = batchResultBaseCte(batch);
  const sourceInfo = getBatchSourceInfo(batch);

  let total = null;
  if (includePagination) {
    const countResult = await db.query(
      `${cte}
       SELECT COUNT(*)::int AS total
       FROM result_rows
       ${whereSql}`,
      params
    );
    total = countResult.rows[0]?.total || 0;
  }

  const dataParams = [...params];
  let paginationSql = '';
  if (includePagination) {
    const safePage = Math.max(1, Number.parseInt(String(page || '1'), 10) || 1);
    const safeLimit = Math.min(500, Math.max(1, Number.parseInt(String(limit || '50'), 10) || 50));
    const offset = (safePage - 1) * safeLimit;
    dataParams.push(safeLimit);
    const limitPosition = dataParams.length;
    dataParams.push(offset);
    const offsetPosition = dataParams.length;
    paginationSql = `LIMIT $${limitPosition} OFFSET $${offsetPosition}`;
  }

  const rowsResult = await db.query(
    `${cte}
     SELECT payload
     FROM result_rows
     ${whereSql}
     ORDER BY result_sort NULLS LAST, record_scope, result_id
     ${paginationSql}`,
    dataParams
  );

  const fallbackDecisionBy = batch.user_name || batch.user_email || (batch.user_id ? `User #${batch.user_id}` : null);
  const fallbackDecisionAt = batch.completed_at || batch.applied_at || batch.reviewed_at || batch.staged_at || batch.created_at || null;
  const records = rowsResult.rows.map((row) => {
    const payload = row.payload || {};
    const resolvedStatus = payload.final_status || payload.result_status || null;
    return {
      ...payload,
      decision_by_name: payload.decision_by_name || payload.decision_by || fallbackDecisionBy,
      decision_at: payload.decision_at || (resolvedStatus && resolvedStatus !== 'pending' ? fallbackDecisionAt : null),
      ...sourceInfo,
      batch_code: batch.batch_code,
      module: batch.module,
    };
  });

  return { records, total, sourceInfo };
}

const REVIEW_WORKBOOK_DECISIONS = ['Import', 'Ignore', 'Transfer entry'];

function reviewWorkbookCellText(cell) {
  if (!cell) return '';
  const value = cell.value;
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'object') {
    if (value.text !== undefined) return String(value.text || '').trim();
    if (value.result !== undefined) return String(value.result || '').trim();
    if (Array.isArray(value.richText)) {
      return value.richText.map((part) => String(part?.text || '')).join('').trim();
    }
  }
  return String(value).trim();
}

function reviewWorkbookHeaderKey(value) {
  return String(value || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
}

function normalizeReviewWorkbookDecision(value) {
  const normalized = String(value || '').trim().toLowerCase().replace(/[_-]+/g, ' ');
  if (!normalized) return '';
  if (['import', 'imported', 'accept uploaded', 'replace'].includes(normalized)) return 'Import';
  if (['ignore', 'skip', 'skip ignore', 'skip/ignore', 'ignored', 'keep', 'keep existing', 'no action'].includes(normalized)) return 'Ignore';
  if (['transfer', 'transfer entry', 'confirm transfer', 'confirm as transfer'].includes(normalized)) return 'Transfer entry';
  return '';
}

function reviewDecisionFromInternal(scope, row) {
  const recordScope = String(scope || '').trim().toLowerCase();
  const category = String(row?.match_category || '').trim().toLowerCase();
  const decision = String(row?.decision || 'pending').trim().toLowerCase();

  if (recordScope === 'transfer') {
    if (decision === 'confirm_transfer') return 'Transfer entry';
    if (decision === 'not_transfer') return 'Ignore';
    return row?.classification_status === 'balanced' ? 'Transfer entry' : '';
  }
  if (recordScope === 'missing') {
    if (['pending', 'keep'].includes(decision)) return 'Ignore';
    return '';
  }
  if (category === 'new') {
    if (decision === 'skip') return 'Ignore';
    if (decision === 'hold') return '';
    return 'Import';
  }
  if (category === 'matched') {
    return 'Ignore';
  }
  if (category === 'conflict') {
    if (decision === 'accept_uploaded') return 'Import';
    if (['keep_existing', 'skip', 'reject', 'mark_duplicate'].includes(decision)) return 'Ignore';
    return '';
  }
  return '';
}

function reviewWorkbookDecisionToInternal({ scope, matchCategory, decision }) {
  const recordScope = String(scope || '').trim().toLowerCase();
  const category = String(matchCategory || '').trim().toLowerCase();
  const label = normalizeReviewWorkbookDecision(decision);
  if (!label) {
    return { decision: null, tableType: null, error: 'Decision must be Import, Ignore, or Transfer entry.' };
  }

  if (recordScope === 'transfer') {
    if (label === 'Transfer entry') return { decision: 'confirm_transfer', tableType: 'transfer' };
    if (label === 'Ignore') return { decision: 'not_transfer', tableType: 'transfer' };
    return { decision: null, tableType: 'transfer', error: 'Import is not valid for transfer records.' };
  }

  if (recordScope === 'missing') {
    if (label === 'Ignore') return { decision: 'keep', tableType: 'missing' };
    return { decision: null, tableType: 'missing', error: `${label} is not valid for records missing from connector/upload.` };
  }

  if (recordScope !== 'entry' && recordScope !== 'staged') {
    return { decision: null, tableType: null, error: 'Record Scope must be Entry, Missing, or Transfer.' };
  }

  if (label === 'Transfer entry') {
    return { decision: null, tableType: 'staged', error: 'Transfer entry is valid only for transfer records.' };
  }
  if (category === 'new') {
    return { decision: label === 'Import' ? 'import' : 'skip', tableType: 'staged' };
  }
  if (category === 'conflict') {
    return { decision: label === 'Import' ? 'accept_uploaded' : 'keep_existing', tableType: 'staged' };
  }
  if (category === 'matched') {
    if (label === 'Ignore') return { decision: 'pending', tableType: 'staged' };
    return { decision: null, tableType: 'staged', error: 'Import is not valid for already matched records.' };
  }
  return { decision: null, tableType: 'staged', error: `Unsupported match category: ${matchCategory || '-'}.` };
}

function reviewWorkbookExportValue(row, keys) {
  for (const key of keys) {
    const value = row?.[key];
    if (value !== null && value !== undefined && value !== '') return value;
  }
  return '';
}

function formatReviewWorkbookJson(value) {
  if (value === null || value === undefined || value === '') return '';
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function parseReviewWorkbookValue(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    try {
      return JSON.parse(trimmed);
    } catch {
      return trimmed;
    }
  }
  return value;
}

function reviewWorkbookIssueText(issue) {
  const parsed = parseReviewWorkbookValue(issue);
  if (parsed === null || parsed === undefined || parsed === '') return '';
  if (typeof parsed !== 'object') return String(parsed);

  const details = parseReviewWorkbookValue(parsed.details) || {};
  const nestedExceptions = Array.isArray(details.exceptions)
    ? details.exceptions
    : Array.isArray(parsed.exceptions)
      ? parsed.exceptions
      : [];
  if (nestedExceptions.length) {
    return nestedExceptions.map(reviewWorkbookIssueText).filter(Boolean).join('; ');
  }

  const message = parsed.message || parsed.why || parsed.issue || parsed.error || parsed.reason;
  const field = parsed.field || parsed.column || parsed.key;
  const severity = parsed.severity;
  const parts = [];
  if (field) parts.push(String(field));
  if (message) parts.push(String(message));
  if (severity && message !== severity) parts.push(`Severity: ${severity}`);
  if (parts.length) return parts.join(' - ');
  return formatReviewWorkbookJson(parsed);
}

function formatReviewWorkbookIssueList(value) {
  const parsed = parseReviewWorkbookValue(value);
  if (parsed === null || parsed === undefined || parsed === '') return '';
  const items = Array.isArray(parsed) ? parsed : [parsed];
  return items.map(reviewWorkbookIssueText).filter(Boolean).join('; ');
}

function reviewWorkbookSourceDetails(row) {
  return parseJsonObject(row?.source_details);
}

function reviewWorkbookSourceDetailValue(row, keys) {
  const details = reviewWorkbookSourceDetails(row);
  for (const key of keys) {
    const value = details?.[key];
    if (value !== null && value !== undefined && value !== '') return value;
  }
  return '';
}

function reviewWorkbookVoucherNumber(row) {
  return (
    reviewWorkbookExportValue(row, ['voucher_number', 'book_voucher_number', 'voucher_reference', 'reference_number', 'invoice_number'])
    || reviewWorkbookSourceDetailValue(row, ['voucher_number', 'voucherNumber', 'voucherNo', 'number'])
  );
}

function reviewWorkbookVoucherDate(row) {
  return (
    reviewWorkbookExportValue(row, ['voucher_date', 'book_voucher_date', 'book_date', 'invoice_date'])
    || reviewWorkbookSourceDetailValue(row, ['voucher_date', 'voucherDate', 'date'])
  );
}

function reviewWorkbookDebitTotal(batch, scope, row) {
  const direct = reviewWorkbookExportValue(row, ['debit_total']);
  if (direct !== '') return direct;
  if (scope === 'transfer') return '';
  return batch.module === 'purchases' ? reviewWorkbookExportValue(row, ['invoice_value']) : '';
}

function reviewWorkbookCreditTotal(batch, scope, row) {
  const direct = reviewWorkbookExportValue(row, ['credit_total']);
  if (direct !== '') return direct;
  if (scope === 'transfer') return '';
  return ['sales', 'purchases'].includes(batch.module) ? reviewWorkbookExportValue(row, ['invoice_value']) : '';
}

function toReviewWorkbookRow({ batch, sourceInfo, scope, row }) {
  const recordScope = scope === 'missing' ? 'Missing' : scope === 'transfer' ? 'Transfer' : 'Entry';
  const matchCategory = scope === 'missing' ? 'missing_in_upload' : scope === 'transfer' ? 'transfer' : (row.match_category || '');
  const fallbackDecisionBy = batch.user_name || batch.user_email || (batch.user_id ? `User #${batch.user_id}` : '');
  const fallbackDecisionAt = batch.reviewed_at || batch.staged_at || batch.created_at || '';
  return {
    'Batch ID': batch.id,
    'Batch Code': batch.batch_code || '',
    Module: batch.module || '',
    'How Imported': sourceInfo.how_imported,
    'Record Scope': recordScope,
    'Record ID': row.id || '',
    'Row Number': row.row_number || '',
    'Match Category': matchCategory,
    'Decision': reviewDecisionFromInternal(scope, row),
    'Reason': row.decision_reason || '',
    'Current Internal Decision': row.decision || '',
    'Updated By': row.decision_by_name || row.decision_by || fallbackDecisionBy,
    'Updated At': row.decision_at || fallbackDecisionAt,
    'Invoice Number': reviewWorkbookExportValue(row, ['invoice_number']),
    'Invoice Date': reviewWorkbookExportValue(row, ['invoice_date']),
    'Book Date': reviewWorkbookExportValue(row, ['book_date', 'book_voucher_date']),
    'Voucher Number': reviewWorkbookVoucherNumber(row),
    'Voucher Date': reviewWorkbookVoucherDate(row),
    'Voucher Type': reviewWorkbookExportValue(row, ['vch_type', 'voucher_type']),
    Reference: reviewWorkbookExportValue(row, ['voucher_reference', 'reference_number', 'book_voucher_number']),
    'Party Name': reviewWorkbookExportValue(row, ['customer_name', 'supplier_name', 'party_name']),
    'Party GSTIN': reviewWorkbookExportValue(row, ['customer_gstin', 'supplier_gstin', 'party_gstin']),
    'Place of Supply': row.place_of_supply || '',
    'Invoice Type': row.invoice_type || '',
    'Note Type': row.note_type || '',
    'Invoice Value': reviewWorkbookExportValue(row, ['invoice_value']),
    'Taxable Value': reviewWorkbookExportValue(row, ['taxable_value']),
    IGST: reviewWorkbookExportValue(row, ['igst']),
    CGST: reviewWorkbookExportValue(row, ['cgst']),
    SGST: reviewWorkbookExportValue(row, ['sgst']),
    Cess: reviewWorkbookExportValue(row, ['cess']),
    'Debit Total': reviewWorkbookDebitTotal(batch, scope, row),
    'Credit Total': reviewWorkbookCreditTotal(batch, scope, row),
    Difference: reviewWorkbookExportValue(row, ['difference', 'variance_total']),
    'Transfer Status': row.classification_status || '',
    'Transfer Reason': row.transfer_reason || '',
    'Needs Ledger Mapping': row.needs_ledger_mapping === null || row.needs_ledger_mapping === undefined ? '' : row.needs_ledger_mapping,
    'Unknown Ledgers': formatReviewWorkbookJson(row.unknown_ledgers || ''),
    Valid: row.is_valid === null || row.is_valid === undefined ? '' : row.is_valid,
    'Validation Errors': formatReviewWorkbookIssueList(row.validation_errors || []),
    'Validation Warnings': formatReviewWorkbookIssueList(row.validation_warnings || []),
    Differences: formatReviewWorkbookIssueList(row.differences || []),
  };
}

async function getReviewWorkbookRows(db, batch) {
  const module = batch.module;
  const stagingTable = module === 'sales' ? 'books_import_staging_sales' : 'books_import_staging_purchases';
  const booksTable = module === 'sales' ? 'books_sales' : 'books_purchases';
  const sourceInfo = getBatchSourceInfo(batch);
  const [staged, missing, transfers] = await Promise.all([
    db.query(
      `SELECT s.*, COALESCE(u.name, u.email) AS decision_by_name,
              CASE WHEN s.matched_existing_id IS NOT NULL THEN row_to_json(e.*) ELSE NULL END AS existing_record
         FROM ${stagingTable} s
         LEFT JOIN ${booksTable} e ON e.id = s.matched_existing_id
         LEFT JOIN users u ON u.id = s.decision_by
        WHERE s.batch_id = $1
        ORDER BY s.row_number ASC, s.id ASC`,
      [batch.id]
    ),
    db.query(
      `SELECT m.*, COALESCE(u.name, u.email) AS decision_by_name
         FROM books_import_missing_items m
         LEFT JOIN users u ON u.id = m.decision_by
        WHERE m.batch_id = $1
        ORDER BY m.invoice_date ASC NULLS LAST, m.id ASC`,
      [batch.id]
    ),
    db.query(
      `SELECT t.*, COALESCE(u.name, u.email) AS decision_by_name
         FROM books_import_transfer_items t
         LEFT JOIN users u ON u.id = t.decision_by
        WHERE t.batch_id = $1
        ORDER BY t.classification_status ASC, t.voucher_date ASC NULLS LAST, t.row_number ASC, t.id ASC`,
      [batch.id]
    ),
  ]);

  return [
    ...staged.rows.map((row) => toReviewWorkbookRow({ batch, sourceInfo, scope: 'entry', row })),
    ...missing.rows.map((row) => toReviewWorkbookRow({ batch, sourceInfo, scope: 'missing', row })),
    ...transfers.rows.map((row) => toReviewWorkbookRow({ batch, sourceInfo, scope: 'transfer', row })),
  ];
}

// Configure multer for file uploads
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const uploadDir = path.join(__dirname, '../uploads/imports');
    if (!fs.existsSync(uploadDir)) {
      fs.mkdirSync(uploadDir, { recursive: true });
    }
    cb(null, uploadDir);
  },
  filename: (req, file, cb) => {
    const batchCode = `IMP-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
    cb(null, `${batchCode}-${file.originalname}`);
  },
});

const upload = multer({
  storage,
  fileFilter: (req, file, cb) => {
    const allowedTypes = ['.xlsx', '.xls', '.csv'];
    const ext = path.extname(file.originalname).toLowerCase();
    if (allowedTypes.includes(ext)) {
      cb(null, true);
    } else {
      cb(new Error('Only Excel and CSV files are allowed'));
    }
  },
  limits: { fileSize: 50 * 1024 * 1024 }, // 50MB limit
});

// ======== UTILITY FUNCTIONS ========

const generateBatchCode = () => {
  const timestamp = Date.now().toString(36).toUpperCase();
  const random = Math.random().toString(36).substr(2, 6).toUpperCase();
  return `IMP-${timestamp}-${random}`;
};

const parseNumber = (value, fallback = 0) => {
  if (value === null || value === undefined || value === '') return fallback;
  if (typeof value === 'number') return Number.isFinite(value) ? value : fallback;
  let text = String(value).trim();
  if (!text) return fallback;
  let negative = false;
  if (/^\(.*\)$/.test(text)) {
    negative = true;
    text = text.slice(1, -1);
  }
  if (/-\s*$/.test(text)) {
    negative = true;
    text = text.replace(/-\s*$/, '');
  }
  if (/\b(CR|CREDIT)\b/i.test(text)) negative = true;
  text = text.replace(/\b(CR|CREDIT|DR|DEBIT)\b/gi, '');
  text = text.replace(/[,₹$€£\s]/g, '');
  const n = parseFloat(text);
  if (!Number.isFinite(n)) return fallback;
  return negative ? -Math.abs(n) : n;
};

const parseDateValue = (value) => {
  if (value === null || value === undefined || value === '') return null;

  // Handle JS Date objects from xlsx/csv: use local components to keep calendar date
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, '0');
    const d = String(value.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  // Handle Excel serial date numbers using xlsx library's correct conversion
  if (typeof value === 'number' && Number.isFinite(value)) {
    const parsed = xlsx.SSF.parse_date_code(value);
    if (parsed && parsed.y && parsed.m && parsed.d) {
      return `${parsed.y}-${String(parsed.m).padStart(2, '0')}-${String(parsed.d).padStart(2, '0')}`;
    }
    return null;
  }
  
  const s = String(value).trim();
  if (!s) return null;

  // ISO: YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;

  // YYYY/MM/DD or YYYY-M-D
  const ymd = s.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})$/);
  if (ymd) {
    const [, y, m, d] = ymd;
    return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }

  // DD-MMM-YYYY or DD/MMM/YYYY or DD-MMM-YY  e.g. 10-May-2025, 03-Apr-25
  const MONTH_NAMES = {
    jan:'01', feb:'02', mar:'03', apr:'04', may:'05', jun:'06',
    jul:'07', aug:'08', sep:'09', oct:'10', nov:'11', dec:'12'
  };
  const dmy3 = s.match(/^(\d{1,2})[\/\-]([A-Za-z]{3,9})[\/\-](\d{2,4})$/);
  if (dmy3) {
    const [, d, mon, yRaw] = dmy3;
    const mNum = MONTH_NAMES[mon.toLowerCase().slice(0, 3)];
    if (mNum) {
      const yNum = yRaw.length === 2 ? (Number(yRaw) >= 50 ? `19${yRaw}` : `20${yRaw}`) : yRaw;
      return `${yNum}-${mNum}-${String(d).padStart(2, '0')}`;
    }
  }

  // MMM-DD-YYYY or MMM/DD/YYYY  e.g. May-10-2025
  const mdy3 = s.match(/^([A-Za-z]{3,9})[\/\-](\d{1,2})[\/\-](\d{2,4})$/);
  if (mdy3) {
    const [, mon, d, yRaw] = mdy3;
    const mNum = MONTH_NAMES[mon.toLowerCase().slice(0, 3)];
    if (mNum) {
      const yNum = yRaw.length === 2 ? (Number(yRaw) >= 50 ? `19${yRaw}` : `20${yRaw}`) : yRaw;
      return `${yNum}-${mNum}-${String(d).padStart(2, '0')}`;
    }
  }

  // DD/MM/YYYY or DD-MM-YYYY (numeric month)
  const dmy = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})$/);
  if (dmy) {
    const [, d, m, yRaw] = dmy;
    const yNum = yRaw.length === 2 ? (Number(yRaw) >= 50 ? `19${yRaw}` : `20${yRaw}`) : yRaw;
    return `${yNum}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }

  // Try JavaScript Date parse as last resort
  const parsed = new Date(s);
  if (!isNaN(parsed.getTime())) {
    const y = parsed.getFullYear();
    const m = String(parsed.getMonth() + 1).padStart(2, '0');
    const d = String(parsed.getDate()).padStart(2, '0');
    // Only accept if year looks reasonable (2000-2099)
    if (y >= 2000 && y <= 2099) return `${y}-${m}-${d}`;
  }

  return null;
};

const getReturnPeriodFromDate = (dateStr) => {
  if (!dateStr) return null;
  const parts = String(dateStr).split('-');
  if (parts.length < 2) return null;
  const [year, month] = parts;
  return `${String(month).padStart(2, '0')}${year}`;
};

const normalizeYesNo = (value) => {
  if (value === null || value === undefined || value === '') return null;
  const s = String(value).trim().toLowerCase();
  if (['y', 'yes', 'true', '1'].includes(s)) return 'Yes';
  if (['n', 'no', 'false', '0'].includes(s)) return 'No';
  return String(value).trim();
};

const normalizeInvoiceNumber = (inv) => {
  if (!inv) return '';
  return String(inv).trim().toLowerCase().replace(/[^a-z0-9]/g, '');
};

const normalizeGstin = (gstin) => {
  if (!gstin) return '';
  return String(gstin).trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
};
const clampGstin15 = (gstin) => normalizeGstin(gstin).slice(0, 15);

// ======== SMART COLUMN DETECTION ENGINE ========

/**
 * Normalize a header string for fuzzy matching:
 * lowercase, trim, collapse whitespace/special chars to single space
 */
const normalizeHeader = (h) =>
  String(h || '')
    .toLowerCase()
    .replace(/[\s\-_\/\.\(\)\[\]]+/g, ' ')
    .replace(/[^a-z0-9 ]/g, '')
    .trim();

// Comprehensive alias table covering Tally, Busy, Zoho, QuickBooks,
// GST portal downloads, and manual spreadsheet formats.
const SALES_COLUMN_ALIASES = {
  invoice_number: [
    'invoice number', 'invoice no', 'inv no', 'inv number', 'bill no', 'bill number',
    'voucher no', 'voucher number', 'vch no', 'vch number', 'reference no',
    'reference number', 'ref no', 'ref number', 'doc no', 'doc number',
    'sales invoice no', 'sales invoice number', 'invoice ref', 'inv num',
    'billno', 'invno', 'document no', 'document number', 'order no', 'serial no',
    'sr no', 'sno', 's no', 'sl no', 'invoice id', 'bill id',
  ],
  invoice_date: [
    'invoice date', 'date', 'bill date', 'inv date', 'doc date',
    'document date', 'sales date', 'transaction date', 'txn date',
    'voucher date', 'entry date', 'invoice dt', 'date of invoice',
    'inv dt', 'bill dt', 'date of supply',
  ],
  book_date: [
    'book date', 'book voucher date', 'posting date', 'book entry date',
    'accounting date', 'ledger date', 'journal date',
  ],
  customer_name: [
    'customer name', 'party name', 'buyer name', 'client name', 'name',
    'customer', 'party', 'buyer', 'sold to', 'bill to', 'account name',
    'ledger name', 'debtor name', 'receiver', 'consignee', 'party account name',
    'recipient name', 'customer party name',
  ],
  customer_gstin: [
    'customer gstin', 'gstin', 'gst no', 'gst number', 'gstin no',
    'gstin number', 'buyer gstin', 'party gstin', 'gst registration no',
    'gst reg no', 'gstin uin', 'gstin or uin', 'gstin uin of recipient',
    'gstin of buyer', 'gst in', 'gstin of recipient', 'gstn',
  ],
  place_of_supply: [
    'place of supply', 'pos', 'state', 'supply state', 'destination state',
    'supply place', 'state of supply', 'place', 'state code',
  ],
  reverse_charge: [
    'reverse charge', 'reverse charge yes no', 'reverse charge applicable',
    'rc applicable', 'rc', 'is reverse charge',
  ],
  applicable_tax_rate_pct: [
    'applicable of tax rate', 'applicable tax rate', 'applicable rate',
    'applicable tax', 'applicable of tax rate only for leasing business',
    'applicable tax rate pct',
  ],
  invoice_type: [
    'invoice type', 'type', 'bill type', 'supply type', 'transaction type',
    'gstr 1 type', 'invoice type gstr 1', 'invoice type books', 'doc type',
  ],
  note_type: ['note type', 'credit note type', 'debit note type', 'cn dn type'],
  ecommerce_gstin: [
    'ecommerce gstin', 'e commerce gstin', 'ecom gstin', 'e commerce operator gstin',
    'ecommerce operator gstin',
  ],
  other_amount: ['other amount', 'other amounts', 'other charges', 'other'],
  sales_ledger_name: [
    'sales ledger name', 'sales ledger', 'ledger name', 'ledger', 'account',
    'account name', 'income ledger', 'revenue ledger',
  ],
  vch_type: ['vch type', 'voucher type', 'voucher_type', 'type of voucher', 'vch'],
  voucher_reference: ['voucher reference', 'voucher ref', 'vch ref', 'ref'],
  invoice_value: [
    'invoice value', 'total invoice value', 'total', 'amount', 'bill amount',
    'gross amount', 'grand total', 'total amount', 'net amount', 'invoice total',
    'total value', 'invoice amount', 'gross total', 'value',
  ],
  taxable_value: [
    'taxable value', 'taxable amount', 'base amount', 'taxable', 'assessable value',
    'taxable supply', 'net taxable value', 'taxable turnover', 'basic amount',
  ],
  igst: [
    'igst', 'integrated tax', 'integrated gst', 'igst amount', 'i gst',
    'igst amt', 'int tax',
  ],
  cgst: ['cgst', 'central tax', 'central gst', 'cgst amount', 'c gst', 'cgst amt'],
  sgst: [
    'sgst', 'state tax', 'state gst', 'sgst amount', 'sgst utgst', 'utgst',
    's gst', 'sgst amt', 'sgst and utgst',
  ],
  cess: ['cess', 'cess amount', 'compensation cess', 'cess amt'],
  rate: [
    'rate', 'tax rate', 'gst rate', 'rate percent', 'gst percent', 'tax percent',
    'rate of tax', 'gst rate percent', 'tax rate percent',
  ],
  hsn_code: [
    'hsn code', 'hsn', 'sac', 'hsn sac', 'hsn sac code', 'hsn no',
    'service code', 'hsn code sac', 'hsn code or sac',
  ],
  description: [
    'description', 'remarks', 'particulars', 'item', 'narration', 'details',
    'item description', 'goods description', 'notes', 'desc',
  ],
};

const PURCHASE_COLUMN_ALIASES = {
  invoice_number: [
    'invoice number', 'invoice no', 'inv no', 'bill no', 'bill number',
    'supplier invoice no', 'vendor invoice no', 'purchase invoice no',
    'document no', 'doc no', 'ref no', 'reference no', 'po no',
    'purchase no', 'sr no', 'sno', 's no', 'invoice id', 'bill id',
  ],
  invoice_date: [
    'invoice date', 'date', 'bill date', 'inv date', 'doc date',
    'supplier invoice date', 'purchase date', 'transaction date', 'document date',
    'date of invoice', 'inv dt', 'bill dt',
  ],
  supplier_name: [
    'supplier name', 'vendor name', 'party name', 'name', 'seller name',
    'supplier', 'vendor', 'party', 'account name', 'creditor name',
    'purchase party', 'sold by', 'party account name', 'ledger name',
  ],
  supplier_gstin: [
    'supplier gstin', 'vendor gstin', 'gstin', 'gst no', 'gst number',
    'party gstin', 'gstin no', 'gstin of supplier', 'seller gstin',
    'gstin uin', 'gstin or uin', 'gst in', 'gstn',
  ],
  book_voucher_number: [
    'book voucher number', 'book voucher no', 'voucher number', 'voucher no',
    'vch no', 'vch number', 'voucher reference', 'voucher ref',
  ],
  book_voucher_date: [
    'book voucher date', 'book date', 'voucher date', 'posting date',
    'entry date', 'book entry date', 'accounting date', 'journal date',
  ],
  voucher_type: ['voucher type', 'voucher_type', 'vch type', 'type of voucher', 'vch'],
  ledger_name: [
    'ledger name', 'purchase ledger name', 'purchase ledger', 'ledger',
    'account name', 'account', 'expense account',
  ],
  expense_category: [
    'expense category', 'category', 'expense', 'itc classification',
    'itc type', 'purchase category', 'item category',
  ],
  place_of_supply: [
    'place of supply', 'pos', 'state', 'supply state', 'place', 'state code',
  ],
  reverse_charge: [
    'reverse charge', 'reverse charge yes no', 'reverse charge applicable', 'rc',
    'is reverse charge',
  ],
  applicable_tax_rate_pct: [
    'applicable of tax rate', 'applicable tax rate', 'applicable rate',
    'applicable tax rate pct',
  ],
  note_type: ['note type', 'credit note type', 'debit note type'],
  other_amount: ['other amount', 'other amounts', 'other charges'],
  boe_date: ['boe date', 'bill of entry date', 'boe'],
  boe_number: ['boe number', 'boe no', 'bill of entry number', 'bill of entry no'],
  invoice_value: [
    'invoice value', 'total invoice value', 'total', 'amount', 'bill amount',
    'gross amount', 'total amount', 'grand total', 'net amount', 'invoice total',
    'invoice amount', 'gross total', 'value',
  ],
  taxable_value: [
    'taxable value', 'taxable amount', 'base amount', 'taxable', 'assessable value',
    'net taxable value', 'taxable turnover', 'basic amount',
  ],
  igst: ['igst', 'integrated tax', 'integrated gst', 'igst amount', 'igst amt'],
  cgst: ['cgst', 'central tax', 'central gst', 'cgst amount', 'cgst amt'],
  sgst: [
    'sgst', 'state tax', 'state gst', 'sgst amount', 'utgst', 'sgst utgst',
    'sgst amt', 'sgst and utgst',
  ],
  cess: ['cess', 'compensation cess', 'cess amount', 'cess amt'],
  rate: ['rate', 'tax rate', 'gst rate', 'rate percent', 'gst rate percent'],
  hsn_code: ['hsn code', 'hsn', 'sac', 'hsn sac', 'hsn no', 'hsn code or sac'],
  description: [
    'description', 'remarks', 'particulars', 'item', 'narration', 'details',
    'item description', 'notes', 'desc',
  ],
  itc_eligible: [
    'itc eligible', 'itc', 'eligible for itc', 'input tax credit',
    'itc eligibility', 'input credit',
  ],
};

/**
 * Build a reverse-lookup:  normalizedHeader → internalFieldName
 */
const buildReverseAliasMap = (aliases) => {
  const map = new Map();
  for (const [field, headerList] of Object.entries(aliases)) {
    for (const header of headerList) {
      const key = normalizeHeader(header);
      if (!map.has(key)) map.set(key, field); // first match wins
    }
  }
  return map;
};

const SALES_HEADER_MAP = buildReverseAliasMap(SALES_COLUMN_ALIASES);
const PURCHASE_HEADER_MAP = buildReverseAliasMap(PURCHASE_COLUMN_ALIASES);

/**
 * Given a sample row (first data row), build a mapping: fieldName → actualColumnKey
 * Uses the reverse alias map for case-insensitive fuzzy matching.
 */
const detectColumnMapping = (sampleRow, headerMap) => {
  const mapping = {};
  for (const rawKey of Object.keys(sampleRow)) {
    const normalized = normalizeHeader(rawKey);
    const field = headerMap.get(normalized);
    if (field && !mapping[field]) {
      mapping[field] = rawKey; // first matching column wins
    }
  }
  return mapping;
};

/**
 * Get a field value from a row using the pre-built column mapping.
 */
const getField = (row, fieldName, colMapping) => {
  const col = colMapping[fieldName];
  return col !== undefined ? row[col] : undefined;
};

// ======== EXCEL PARSING WITH AUTO HEADER DETECTION ========

/**
 * Heuristic: score a row for how likely it is to be a header row.
 * A header row usually has mostly short non-numeric strings.
 */
const scoreHeaderRow = (row) => {
  let score = 0;
  const cells = Array.isArray(row) ? row : Object.values(row);
  for (const cell of cells) {
    const s = String(cell || '').trim();
    if (!s || s === '0') continue;
    if (typeof cell === 'string' && !/^\d+(\.\d+)?$/.test(s) && s.length < 80) score += 2;
    else if (typeof cell === 'number') score -= 1;
    else score += 1;
  }
  return score;
};

/**
 * Parse Excel/CSV file.
 * - Does NOT use cellDates: true (causes wrong date timezone shifts).
 * - Auto-detects header row: scans first 10 rows, picks the one that best
 *   looks like headers. Skips company name / report title rows.
 * Returns: { data: [...], headerRowIdx: number }
 */
const parseExcelFile = (filePath) => {
  const workbook = xlsx.readFile(filePath);

  // Find first VISIBLE sheet (Hidden: 0=visible, 1=hidden, 2=veryHidden).
  // Templates embed a hidden "_Lists" sheet that must be skipped.
  const wbSheets = workbook.Workbook?.Sheets || [];
  let sheetName = workbook.SheetNames[0]; // safe fallback
  for (let i = 0; i < workbook.SheetNames.length; i++) {
    const hidden = wbSheets[i]?.Hidden ?? 0;
    if (hidden === 0) {
      sheetName = workbook.SheetNames[i];
      break;
    }
  }
  const sheet = workbook.Sheets[sheetName];

  // Read raw rows as arrays first (header:1 gives array-of-arrays)
  const rawRows = xlsx.utils.sheet_to_json(sheet, { header: 1, raw: true, defval: '' });
  if (!rawRows || rawRows.length === 0) return { data: [], headerRowIdx: 0 };

  // Find the best header row in the first 10 rows
  let bestHeaderIdx = 0;
  let bestScore = -Infinity;
  const scanLimit = Math.min(10, rawRows.length);
  for (let i = 0; i < scanLimit; i++) {
    const row = rawRows[i];
    const nonEmpty = row.filter(c => c !== null && c !== undefined && String(c).trim() !== '').length;
    if (nonEmpty < 3) continue; // skip rows with fewer than 3 cells
    const score = scoreHeaderRow(row);
    if (score > bestScore) {
      bestScore = score;
      bestHeaderIdx = i;
    }
  }

  // Re-parse from the detected header row onwards
  const data = xlsx.utils.sheet_to_json(sheet, {
    raw: true,
    defval: '',
    range: bestHeaderIdx,
  });

  return { data, headerRowIdx: bestHeaderIdx };
};

// ======== ROW NORMALIZERS (column-mapping aware) ========

const normalizeSalesRow = (row, colMapping) => {
  const get = (field) => {
    const v = getField(row, field, colMapping);
    return v !== undefined && v !== null ? v : undefined;
  };
  return {
    invoice_number:         String(get('invoice_number') ?? '').trim(),
    invoice_date:           parseDateValue(get('invoice_date') ?? ''),
    book_date:              parseDateValue(get('book_date') ?? ''),
    customer_name:          String(get('customer_name') ?? '').trim(),
    customer_gstin:         clampGstin15(get('customer_gstin') ?? ''),
    place_of_supply:        String(get('place_of_supply') ?? '').trim(),
    reverse_charge:         normalizeYesNo(get('reverse_charge')),
    applicable_tax_rate_pct: parseNumber(get('applicable_tax_rate_pct'), null),
    invoice_type:           String(get('invoice_type') ?? '').trim(),
    note_type:              String(get('note_type') ?? '').trim(),
    ecommerce_gstin:        clampGstin15(get('ecommerce_gstin') ?? ''),
    other_amount:           parseNumber(get('other_amount'), 0),
    sales_ledger_name:      String(get('sales_ledger_name') ?? '').trim(),
    vch_type:               String(get('vch_type') ?? '').trim(),
    voucher_reference:      String(get('voucher_reference') ?? '').trim(),
    // Compute all amounts first, then derive invoice_value if blank
    ...((() => {
      const taxable = Math.round(parseNumber(get('taxable_value'), 0) * 100) / 100;
      const igst    = Math.round(parseNumber(get('igst'), 0)    * 100) / 100;
      const cgst    = Math.round(parseNumber(get('cgst'), 0)    * 100) / 100;
      const sgst    = Math.round(parseNumber(get('sgst'), 0)    * 100) / 100;
      const cess    = Math.round(parseNumber(get('cess'), 0)    * 100) / 100;
      const other   = Math.round(parseNumber(get('other_amount'), 0) * 100) / 100;
      const rawInv  = parseNumber(get('invoice_value'), 0);
      const inv     = rawInv !== 0
        ? Math.round(rawInv * 100) / 100
        : Math.round((taxable + igst + cgst + sgst + cess + other) * 100) / 100;
      return { taxable_value: taxable, igst, cgst, sgst, cess, other_amount: other, invoice_value: inv };
    })()),
    rate:                   parseNumber(get('rate'), 0),
    hsn_code:               String(get('hsn_code') ?? '').trim(),
    description:            String(get('description') ?? '').trim(),
  };
};

const normalizePurchaseRow = (row, colMapping) => {
  const get = (field) => {
    const v = getField(row, field, colMapping);
    return v !== undefined && v !== null ? v : undefined;
  };
  const itcVal = get('itc_eligible');
  const itcEligible = itcVal === undefined
    ? true // default: eligible unless explicitly set to No
    : !['no', 'n', 'false', '0'].includes(String(itcVal).toLowerCase().trim());
  return {
    invoice_number:          String(get('invoice_number') ?? '').trim(),
    invoice_date:            parseDateValue(get('invoice_date') ?? ''),
    supplier_name:           String(get('supplier_name') ?? '').trim(),
    supplier_gstin:          clampGstin15(get('supplier_gstin') ?? ''),
    book_voucher_number:     String(get('book_voucher_number') ?? '').trim(),
    book_voucher_date:       parseDateValue(get('book_voucher_date') ?? ''),
    voucher_type:            String(get('voucher_type') ?? '').trim(),
    ledger_name:             String(get('ledger_name') ?? '').trim(),
    expense_category:        String(get('expense_category') ?? '').trim(),
    place_of_supply:         String(get('place_of_supply') ?? '').trim(),
    reverse_charge:          normalizeYesNo(get('reverse_charge')),
    applicable_tax_rate_pct: parseNumber(get('applicable_tax_rate_pct'), null),
    note_type:               String(get('note_type') ?? '').trim(),
    other_amount:            parseNumber(get('other_amount'), 0),
    boe_date:                parseDateValue(get('boe_date') ?? ''),
    boe_number:              String(get('boe_number') ?? '').trim(),
    ...((() => {
      const taxable = Math.round(parseNumber(get('taxable_value'), 0) * 100) / 100;
      const igst    = Math.round(parseNumber(get('igst'), 0)    * 100) / 100;
      const cgst    = Math.round(parseNumber(get('cgst'), 0)    * 100) / 100;
      const sgst    = Math.round(parseNumber(get('sgst'), 0)    * 100) / 100;
      const cess    = Math.round(parseNumber(get('cess'), 0)    * 100) / 100;
      const other   = Math.round(parseNumber(get('other_amount'), 0) * 100) / 100;
      const rawInv  = parseNumber(get('invoice_value'), 0);
      const inv     = rawInv !== 0
        ? Math.round(rawInv * 100) / 100
        : Math.round((taxable + igst + cgst + sgst + cess + other) * 100) / 100;
      return { taxable_value: taxable, igst, cgst, sgst, cess, other_amount: other, invoice_value: inv };
    })()),
    rate:                    parseNumber(get('rate'), 0),
    hsn_code:                String(get('hsn_code') ?? '').trim(),
    description:             String(get('description') ?? '').trim(),
    itc_eligible:            itcEligible,
  };
};

// ======== MATCHING ENGINE ========

/**
 * Calculate match confidence between uploaded and existing record
 * Returns: { confidence: 0-100, differences: [...], matchType: 'exact'|'fuzzy'|'none' }
 */
const calculateMatchConfidence = (uploaded, existing, module = 'sales') => {
  const differences = [];
  let score = 0;
  let maxScore = 0;
  
  // Primary key matching
  const invNorm1 = normalizeInvoiceNumber(uploaded.invoice_number);
  const invNorm2 = normalizeInvoiceNumber(existing.invoice_number);
  
  const gstin1 = normalizeGstin(module === 'sales' ? uploaded.customer_gstin : uploaded.supplier_gstin);
  const gstin2 = normalizeGstin(module === 'sales' ? existing.customer_gstin : existing.supplier_gstin);
  
  // Invoice number match (weight: 40)
  maxScore += 40;
  if (invNorm1 === invNorm2) {
    score += 40;
  } else if (invNorm1.includes(invNorm2) || invNorm2.includes(invNorm1)) {
    score += 20;
    differences.push({
      field: 'invoice_number',
      uploaded: uploaded.invoice_number,
      existing: existing.invoice_number,
      type: 'partial_match'
    });
  } else {
    differences.push({
      field: 'invoice_number',
      uploaded: uploaded.invoice_number,
      existing: existing.invoice_number,
      type: 'mismatch'
    });
  }
  
  // GSTIN match (weight: 25)
  maxScore += 25;
  if (gstin1 === gstin2) {
    score += 25;
  } else if (!gstin1 && !gstin2) {
    score += 25; // Both empty is OK
  } else if (!gstin1 || !gstin2) {
    score += 10;
    differences.push({
      field: module === 'sales' ? 'customer_gstin' : 'supplier_gstin',
      uploaded: gstin1 || '(empty)',
      existing: gstin2 || '(empty)',
      type: 'one_missing'
    });
  } else {
    differences.push({
      field: module === 'sales' ? 'customer_gstin' : 'supplier_gstin',
      uploaded: gstin1,
      existing: gstin2,
      type: 'mismatch'
    });
  }
  
  // Date match (weight: 15)
  maxScore += 15;
  const date1 = uploaded.invoice_date || uploaded.book_date || uploaded.book_voucher_date;
  const date2 = existing.invoice_date || existing.book_date || existing.book_voucher_date;
  if (date1 && date2) {
    const d1 = new Date(date1);
    const d2 = new Date(date2);
    const daysDiff = Math.abs((d1 - d2) / (1000 * 60 * 60 * 24));
    
    if (daysDiff === 0) {
      score += 15;
    } else if (daysDiff <= 2) {
      score += 10;
      differences.push({
        field: 'invoice_date',
        uploaded: date1,
        existing: date2,
        type: 'date_variance',
        variance: daysDiff
      });
    } else if (daysDiff <= 7) {
      score += 5;
      differences.push({
        field: 'invoice_date',
        uploaded: date1,
        existing: date2,
        type: 'date_variance',
        variance: daysDiff
      });
    } else {
      differences.push({
        field: 'invoice_date',
        uploaded: date1,
        existing: date2,
        type: 'mismatch',
        variance: daysDiff
      });
    }
  } else if (!date1 && !date2) {
    score += 15;
  }
  
  // Taxable value match (weight: 10)
  maxScore += 10;
  const taxable1 = parseNumber(uploaded.taxable_value);
  const taxable2 = parseNumber(existing.taxable_value);
  const taxableDiff = Math.abs(taxable1 - taxable2);
  
  if (taxableDiff <= 1) {
    score += 10;
  } else if (taxableDiff <= taxable2 * 0.01) { // 1% tolerance
    score += 7;
    differences.push({
      field: 'taxable_value',
      uploaded: taxable1,
      existing: taxable2,
      type: 'amount_variance',
      variance: taxableDiff
    });
  } else {
    differences.push({
      field: 'taxable_value',
      uploaded: taxable1,
      existing: taxable2,
      type: 'mismatch',
      variance: taxableDiff
    });
  }
  
  // Tax amounts (weight: 10)
  maxScore += 10;
  const igst1 = parseNumber(uploaded.igst);
  const igst2 = parseNumber(existing.igst);
  const cgst1 = parseNumber(uploaded.cgst);
  const cgst2 = parseNumber(existing.cgst);
  const sgst1 = parseNumber(uploaded.sgst);
  const sgst2 = parseNumber(existing.sgst);
  
  const totalTax1 = igst1 + cgst1 + sgst1;
  const totalTax2 = igst2 + cgst2 + sgst2;
  const taxDiff = Math.abs(totalTax1 - totalTax2);
  
  if (taxDiff <= 1) {
    score += 10;
  } else if (taxDiff <= totalTax2 * 0.01) {
    score += 7;
  }
  
  if (Math.abs(igst1 - igst2) > 1) {
    differences.push({
      field: 'igst',
      uploaded: igst1,
      existing: igst2,
      type: 'amount_variance',
      variance: igst1 - igst2
    });
  }
  if (Math.abs(cgst1 - cgst2) > 1) {
    differences.push({
      field: 'cgst',
      uploaded: cgst1,
      existing: cgst2,
      type: 'amount_variance',
      variance: cgst1 - cgst2
    });
  }
  if (Math.abs(sgst1 - sgst2) > 1) {
    differences.push({
      field: 'sgst',
      uploaded: sgst1,
      existing: sgst2,
      type: 'amount_variance',
      variance: sgst1 - sgst2
    });
  }
  
  const confidence = Math.round((score / maxScore) * 100);
  
  let matchType = 'none';
  if (confidence >= 95) matchType = 'exact';
  else if (confidence >= 80) matchType = 'fuzzy';
  else if (confidence >= 60) matchType = 'potential';
  
  return { confidence, differences, matchType };
};

/**
 * Run matching engine for staged data
 */
const runMatchingEngine = async (batchId, module, clientId, financialYearId, periodFilter = {}) => {
  const stagingTable = module === 'sales' ? 'books_import_staging_sales' : 'books_import_staging_purchases';
  const booksTable = module === 'sales' ? 'books_sales' : 'books_purchases';
  const gstinField = module === 'sales' ? 'customer_gstin' : 'supplier_gstin';
  const dateField = module === 'sales' ? 'book_date' : 'book_voucher_date';
  
  // Get staged records
  const staged = await pool.query(
    `SELECT * FROM ${stagingTable} WHERE batch_id = $1 ORDER BY row_number`,
    [batchId]
  );
  
  // Build period filter for existing records
  let existingQuery = `SELECT * FROM ${booksTable} WHERE client_id = $1 AND financial_year_id = $2`;
  const existingParams = [clientId, financialYearId];
  
  if (periodFilter.returnPeriod) {
    existingParams.push(periodFilter.returnPeriod);
    existingQuery += ` AND return_period = $${existingParams.length}`;
  } else if (periodFilter.startDate && periodFilter.endDate) {
    existingParams.push(periodFilter.startDate, periodFilter.endDate);
    existingQuery += ` AND ${dateField} >= $${existingParams.length - 1} AND ${dateField} <= $${existingParams.length}`;
  }

  const scopedGstinId = toPositiveInt(periodFilter.gstinId);
  if (scopedGstinId) {
    existingParams.push(scopedGstinId);
    existingQuery += ` AND gstin_id = $${existingParams.length}`;
  }
  
  const existing = await pool.query(existingQuery, existingParams);
  
  // Create lookup maps
  const existingMap = new Map();
  const existingById = new Map();
  
  for (const record of existing.rows) {
    const key = normalizeInvoiceNumber(record.invoice_number);
    if (!existingMap.has(key)) {
      existingMap.set(key, []);
    }
    existingMap.get(key).push(record);
    existingById.set(record.id, record);
  }
  
  const matchedExistingIds = new Set();
  const results = {
    matched: 0,
    conflict: 0,
    new: 0,
    duplicatesInUpload: 0
  };
  
  // Track duplicates within upload
  const uploadedInvNumbers = new Map();
  
  for (const row of staged.rows) {
    const invKey = normalizeInvoiceNumber(row.invoice_number);
    
    // Check for duplicates within upload
    if (uploadedInvNumbers.has(invKey)) {
      uploadedInvNumbers.get(invKey).push(row.id);
    } else {
      uploadedInvNumbers.set(invKey, [row.id]);
    }
  }
  
  // Mark duplicates - collect IDs for batch update
  const duplicateIds = [];
  for (const [, ids] of uploadedInvNumbers) {
    if (ids.length > 1) {
      results.duplicatesInUpload += ids.length - 1;
      for (let i = 1; i < ids.length; i++) {
        duplicateIds.push(ids[i]);
      }
    }
  }
  
  // Batch update duplicates
  if (duplicateIds.length > 0) {
    await pool.query(
      `UPDATE ${stagingTable} SET is_duplicate_in_upload = true WHERE id = ANY($1)`,
      [duplicateIds]
    );
  }
  
  // Collect match results for batch update
  const matchUpdates = [];
  
  // Match each staged record
  for (const row of staged.rows) {
    const invKey = normalizeInvoiceNumber(row.invoice_number);
    const candidates = existingMap.get(invKey) || [];
    
    let bestMatch = null;
    let bestConfidence = 0;
    let bestDifferences = [];
    
    for (const candidate of candidates) {
      if (matchedExistingIds.has(candidate.id)) continue;
      
      const { confidence, differences, matchType } = calculateMatchConfidence(row, candidate, module);
      
      if (confidence > bestConfidence && confidence >= 60) {
        bestMatch = candidate;
        bestConfidence = confidence;
        bestDifferences = differences;
      }
    }
    
    // Determine category
    let category = 'new';
    if (bestMatch) {
      matchedExistingIds.add(bestMatch.id);
      
      if (bestConfidence >= 95 && bestDifferences.filter(d => d.type === 'mismatch').length === 0) {
        category = 'matched';
        results.matched++;
      } else {
        category = 'conflict';
        results.conflict++;
      }
    } else {
      results.new++;
    }
    
    // Calculate variances
    const varianceTaxable = bestMatch ? parseNumber(row.taxable_value) - parseNumber(bestMatch.taxable_value) : 0;
    const varianceIgst = bestMatch ? parseNumber(row.igst) - parseNumber(bestMatch.igst) : 0;
    const varianceCgst = bestMatch ? parseNumber(row.cgst) - parseNumber(bestMatch.cgst) : 0;
    const varianceSgst = bestMatch ? parseNumber(row.sgst) - parseNumber(bestMatch.sgst) : 0;
    const varianceTotal = varianceTaxable + varianceIgst + varianceCgst + varianceSgst;
    
    // Collect for batch update
    matchUpdates.push({
      id: row.id,
      category,
      confidence: bestConfidence,
      matchedId: bestMatch?.id || null,
      differences: JSON.stringify(bestDifferences),
      varianceTaxable,
      varianceIgst,
      varianceCgst,
      varianceSgst,
      varianceTotal
    });
  }
  
  // Batch update match results using UNNEST for efficiency
  if (matchUpdates.length > 0) {
    await pool.query(`
      UPDATE ${stagingTable} AS s SET
        match_category = u.category,
        match_confidence = u.confidence,
        matched_existing_id = u.matched_id,
        differences = u.differences::jsonb,
        variance_taxable = u.variance_taxable,
        variance_igst = u.variance_igst,
        variance_cgst = u.variance_cgst,
        variance_sgst = u.variance_sgst,
        variance_total = u.variance_total
      FROM (
        SELECT 
          unnest($1::int[]) as id,
          unnest($2::text[]) as category,
          unnest($3::numeric[]) as confidence,
          unnest($4::int[]) as matched_id,
          unnest($5::text[]) as differences,
          unnest($6::numeric[]) as variance_taxable,
          unnest($7::numeric[]) as variance_igst,
          unnest($8::numeric[]) as variance_cgst,
          unnest($9::numeric[]) as variance_sgst,
          unnest($10::numeric[]) as variance_total
      ) AS u
      WHERE s.id = u.id
    `, [
      matchUpdates.map(m => m.id),
      matchUpdates.map(m => m.category),
      matchUpdates.map(m => m.confidence),
      matchUpdates.map(m => m.matchedId),
      matchUpdates.map(m => m.differences),
      matchUpdates.map(m => m.varianceTaxable),
      matchUpdates.map(m => m.varianceIgst),
      matchUpdates.map(m => m.varianceCgst),
      matchUpdates.map(m => m.varianceSgst),
      matchUpdates.map(m => m.varianceTotal)
    ]);
  }
  
  // Find missing in upload (existing records not matched) - collect for batch insert
  const missingItems = [];
  for (const record of existing.rows) {
    if (!matchedExistingIds.has(record.id)) {
      missingItems.push({
        batchId,
        module,
        existingRecordId: record.id,
        invoiceNumber: record.invoice_number,
        invoiceDate: record.invoice_date,
        partyName: module === 'sales' ? record.customer_name : record.supplier_name,
        partyGstin: module === 'sales' ? record.customer_gstin : record.supplier_gstin,
        taxableValue: record.taxable_value,
        igst: record.igst,
        cgst: record.cgst,
        sgst: record.sgst,
        invoiceValue: record.invoice_value
      });
    }
  }
  
  // Batch insert missing items (100 per batch)
  const MISSING_BATCH_SIZE = 100;
  for (let i = 0; i < missingItems.length; i += MISSING_BATCH_SIZE) {
    const batch = missingItems.slice(i, i + MISSING_BATCH_SIZE);
    const placeholders = batch.map((_, idx) => {
      const offset = idx * 12;
      return `(${Array.from({ length: 12 }, (_, j) => `$${offset + j + 1}`).join(', ')})`;
    }).join(', ');
    
    await pool.query(
      `INSERT INTO books_import_missing_items (
        batch_id, module, existing_record_id, invoice_number, invoice_date,
        party_name, party_gstin, taxable_value, igst, cgst, sgst, invoice_value
      ) VALUES ${placeholders}`,
      batch.flatMap(m => [
        m.batchId, m.module, m.existingRecordId, m.invoiceNumber, m.invoiceDate,
        m.partyName, m.partyGstin, m.taxableValue, m.igst, m.cgst, m.sgst, m.invoiceValue
      ])
    );
  }
  
  return { ...results, missing: missingItems.length };
};

const SALES_IDENTITY_MAPPING = Object.fromEntries(Object.keys(SALES_COLUMN_ALIASES).map((field) => [field, field]));
const PURCHASE_IDENTITY_MAPPING = Object.fromEntries(Object.keys(PURCHASE_COLUMN_ALIASES).map((field) => [field, field]));

const resolveScopedGstinId = async ({ clientId, gstinId, gstinNumber }) => {
  const parsedClientId = toPositiveInt(clientId);
  if (!parsedClientId) return null;

  const parsedGstinId = toPositiveInt(gstinId);
  if (parsedGstinId) {
    const direct = await pool.query(
      `SELECT id FROM client_gstins WHERE id = $1 AND client_id = $2 LIMIT 1`,
      [parsedGstinId, parsedClientId]
    );
    if (direct.rows.length) return parsedGstinId;

    const error = new Error('Selected GSTIN is not valid for this client.');
    error.status = 400;
    throw error;
  }

  const normalizedGstin = normalizeGstin(gstinNumber);
  if (normalizedGstin) {
    const byNumber = await pool.query(
      `SELECT id
         FROM client_gstins
        WHERE client_id = $1
          AND UPPER(REGEXP_REPLACE(gstin, '[^A-Za-z0-9]', '', 'g')) = $2
        ORDER BY is_primary DESC, id ASC
        LIMIT 1`,
      [parsedClientId, normalizedGstin]
    );
    if (byNumber.rows[0]?.id) return byNumber.rows[0].id;

    const error = new Error('GSTIN from source data is not registered under this client.');
    error.status = 400;
    throw error;
  }

  const available = await pool.query(
    `SELECT id
       FROM client_gstins
      WHERE client_id = $1
        AND COALESCE(is_active, true) = true
      ORDER BY COALESCE(is_primary, false) DESC, id ASC`,
    [parsedClientId]
  );
  if (available.rows.length === 1) return available.rows[0].id;
  if (available.rows.length > 1) {
    const error = new Error('Please select a GSTIN before importing Books data for this client.');
    error.status = 400;
    throw error;
  }
  return null;
};

const sourceWarningsFromRow = (row) => {
  const direct = Array.isArray(row?.sourceWarnings) ? row.sourceWarnings : [];
  const legacy = Array.isArray(row?._sourceWarnings) ? row._sourceWarnings : [];
  return [...direct, ...legacy]
    .filter((item) => item !== null && item !== undefined)
    .map((item) => {
      if (typeof item === 'string') return { field: 'connector_source', message: item };
      if (typeof item === 'object') return item;
      return { field: 'connector_source', message: String(item) };
    });
};

const truthyImportFlag = (value) => {
  if (value === true) return true;
  if (value === false || value === null || value === undefined) return false;
  if (typeof value === 'number') return value !== 0;
  const normalized = String(value || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '');
  return ['1', 'true', 'yes', 'y', 'nongst', 'nonregistered', 'unregistered'].includes(normalized);
};

const normalizeStagingDecision = (value) => {
  const normalized = String(value || '').trim().toLowerCase().replace(/[_-]+/g, ' ');
  if (!normalized) return null;
  if (['skip', 'ignore', 'ignored', 'skip ignore', 'skip/ignore'].includes(normalized)) return 'skip';
  if (['import', 'imported', 'accept uploaded', 'replace'].includes(normalized)) return 'import';
  if (['hold', 'review', 'needs review'].includes(normalized)) return 'hold';
  return null;
};

const getDecisionReasonFromRow = (row, fallback = null) => {
  const direct = row?.decisionReason ?? row?.decision_reason ?? row?.defaultDecisionReason ?? row?.default_decision_reason;
  const reason = direct !== null && direct !== undefined ? String(direct).trim() : '';
  return reason || fallback;
};

const NON_GST_FLAG_HEADERS = new Set([
  'is_non_gst',
  'non_gst',
  'nongst',
  'party_non_gst',
  'party_is_non_gst',
  'customer_non_gst',
  'customer_is_non_gst',
  'supplier_non_gst',
  'supplier_is_non_gst',
]);

const isNonGstPartyRow = (rawRow, normalized, module) => {
  const directFlags = [
    rawRow?.is_non_gst,
    rawRow?.isNonGst,
    rawRow?.non_gst,
    rawRow?.nonGst,
    rawRow?.party_is_non_gst,
    rawRow?.partyIsNonGst,
    rawRow?.customer_is_non_gst,
    rawRow?.customerIsNonGst,
    rawRow?.supplier_is_non_gst,
    rawRow?.supplierIsNonGst,
  ];
  if (directFlags.some(truthyImportFlag)) return true;

  for (const [key, value] of Object.entries(rawRow || {})) {
    if (NON_GST_FLAG_HEADERS.has(normalizeHeader(key)) && truthyImportFlag(value)) {
      return true;
    }
  }

  const partyName = module === 'sales' ? normalized?.customer_name : normalized?.supplier_name;
  const partyToken = String(partyName || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '');
  return partyToken === 'nongst';
};

const getStagingDefaultDecision = (rawRow, normalized, module) => {
  const explicit = normalizeStagingDecision(rawRow?.defaultDecision ?? rawRow?.default_decision);
  if (explicit) {
    return {
      decision: explicit,
      reason: getDecisionReasonFromRow(rawRow),
      nonGst: isNonGstPartyRow(rawRow, normalized, module),
    };
  }
  if (isNonGstPartyRow(rawRow, normalized, module)) {
    return {
      decision: 'skip',
      reason: getDecisionReasonFromRow(rawRow, 'Party marked Non GST in KYC.'),
      nonGst: true,
    };
  }
  return { decision: 'pending', reason: null, nonGst: false };
};

const jsonArrayValue = (value) => (Array.isArray(value) ? value : []);
const jsonObjectValue = (value) => (
  value && typeof value === 'object' && !Array.isArray(value) ? value : {}
);

const normalizeTransferRow = (row, rowNumber, module, transferTolerance) => {
  const debitTotal = parseNumber(row?.debit_total);
  const creditTotal = parseNumber(row?.credit_total);
  const computedDifference = Math.abs(debitTotal - creditTotal);
  const parsedDifference = parseNumber(row?.difference, NaN);
  const parsedTolerance = parseNumber(row?.tolerance, NaN);
  const difference = Number.isFinite(parsedDifference) ? parsedDifference : computedDifference;
  const tolerance = Number.isFinite(parsedTolerance) ? parsedTolerance : parseNumber(transferTolerance, 0.01);
  const rawStatus = String(row?.classification_status || row?.classificationStatus || '').trim().toLowerCase();
  const classificationStatus = rawStatus || (difference <= tolerance ? 'balanced' : 'needs_review');
  const unknownLedgers = jsonArrayValue(row?.unknown_ledgers || row?.unknownLedgers);
  const warnings = sourceWarningsFromRow(row);
  if (unknownLedgers.length > 0) {
    warnings.push({
      field: 'ledger_tax_map',
      message: 'Complete Ledger Tax Map for GST-looking ledgers before confirming this transfer.',
      ledgers: unknownLedgers,
    });
  }
  if (difference > tolerance) {
    warnings.push({
      field: 'balance',
      message: `Debit and credit totals differ by ${difference.toFixed(2)}, above tolerance ${tolerance.toFixed(2)}.`,
    });
  }
  return {
    module,
    row_number: rowNumber,
    voucher_id: toPositiveInt(row?.voucher_id || row?.voucherId),
    voucher_number: String(row?.voucher_number || row?.voucherNumber || '').trim(),
    voucher_date: parseDateValue(row?.voucher_date || row?.voucherDate || ''),
    effective_date: parseDateValue(row?.effective_date || row?.effectiveDate || ''),
    voucher_type: String(row?.voucher_type || row?.voucherType || '').trim(),
    reference_number: String(row?.reference_number || row?.referenceNumber || '').trim(),
    party_name: String(row?.party_name || row?.partyName || '').trim(),
    debit_total: debitTotal,
    credit_total: creditTotal,
    difference,
    tolerance,
    classification_status: classificationStatus === 'balanced' ? 'balanced' : 'needs_review',
    transfer_reason: String(row?.transfer_reason || row?.transferReason || '').trim(),
    needs_ledger_mapping: Boolean(row?.needs_ledger_mapping || row?.needsLedgerMapping || unknownLedgers.length > 0),
    unknown_ledgers: unknownLedgers,
    debit_ledgers: jsonArrayValue(row?.debit_ledgers || row?.debitLedgers),
    credit_ledgers: jsonArrayValue(row?.credit_ledgers || row?.creditLedgers),
    ledger_lines: jsonArrayValue(row?.ledger_lines || row?.ledgerLines),
    source_details: jsonObjectValue(row?.sourceDetails || row?.source_details),
    validation_warnings: warnings,
    decision: 'pending',
  };
};

const stageJsonRows = async ({
  req,
  clientId,
  financialYearId,
  module,
  importMode,
  periodType,
  returnPeriod,
  startDate,
  endDate,
  gstinId,
  gstinNumber,
  sourceType,
  sourceLabel,
  rows,
  transferRows = [],
  transferTolerance = 0.01,
  onBatchCreated,
}) => {
  const normalizedImportMode = String(importMode || 'strict').trim().toLowerCase() === 'relaxed'
    ? 'flexible'
    : String(importMode || 'strict').trim().toLowerCase();
  if (!clientId || !financialYearId || !module) {
    const error = new Error('Client, financial year, and module are required');
    error.status = 400;
    throw error;
  }
  if (!['sales', 'purchases'].includes(module)) {
    const error = new Error('Module must be sales or purchases');
    error.status = 400;
    throw error;
  }
  if (!['strict', 'flexible'].includes(normalizedImportMode)) {
    const error = new Error("Import mode must be 'strict' or 'flexible'");
    error.status = 400;
    throw error;
  }
  const normalizedRowsInput = Array.isArray(rows) ? rows : [];
  const normalizedTransferRowsInput = Array.isArray(transferRows) ? transferRows : [];
  if (normalizedRowsInput.length === 0 && normalizedTransferRowsInput.length === 0) {
    const error = new Error('No connector rows were available for the selected scope.');
    error.status = 400;
    throw error;
  }

  const resolvedGstinId = await resolveScopedGstinId({ clientId, gstinId, gstinNumber });
  const batchCode = generateBatchCode();
  const descriptor = String(sourceLabel || sourceType || 'JSON source').slice(0, 180);
  const storedDescriptor = `${String(sourceType || 'json').slice(0, 60)}:${Date.now()}`;

  const batchResult = await pool.query(
    `INSERT INTO books_import_batches (
      client_id, financial_year_id, gstin_id, user_id, batch_code, module, import_mode,
      period_type, return_period, start_date, end_date,
      original_filename, stored_filename, file_size, status
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, 'processing')
    RETURNING *`,
    [
      clientId,
      financialYearId,
      resolvedGstinId,
      req.user?.id,
      batchCode,
      module,
      normalizedImportMode,
      periodType || 'month',
      returnPeriod || null,
      startDate || null,
      endDate || null,
      descriptor,
      storedDescriptor,
      Buffer.byteLength(JSON.stringify({ rows: normalizedRowsInput, transferRows: normalizedTransferRowsInput }), 'utf8'),
    ]
  );
  const batch = batchResult.rows[0];
  if (typeof onBatchCreated === 'function') {
    onBatchCreated(batch.id);
  }

  const normalizeRowFn = module === 'sales' ? normalizeSalesRow : normalizePurchaseRow;
  const identityMapping = module === 'sales' ? SALES_IDENTITY_MAPPING : PURCHASE_IDENTITY_MAPPING;
  const salesRows = [];
  const purchaseRows = [];
  const validationIssues = [];
  let totalTaxable = 0;
  let totalIgst = 0;
  let totalCgst = 0;
  let totalSgst = 0;
  let totalCess = 0;

  for (let i = 0; i < normalizedRowsInput.length; i += 1) {
    const rawRow = normalizedRowsInput[i] && typeof normalizedRowsInput[i] === 'object' ? normalizedRowsInput[i] : {};
    const normalized = normalizeRowFn(rawRow, identityMapping);
    const rowNumber = i + 1;
    const effectiveDate = normalized.book_date || normalized.invoice_date || normalized.book_voucher_date;
    const computedReturnPeriod = getReturnPeriodFromDate(effectiveDate);
    const errors = [];
    const warnings = sourceWarningsFromRow(rawRow);
    const defaultDecision = getStagingDefaultDecision(rawRow, normalized, module);
    let isValid = true;
    let isOutOfPeriod = false;

    if (defaultDecision.nonGst && !warnings.some((item) => item?.field === 'party_non_gst')) {
      warnings.push({
        field: 'party_non_gst',
        message: 'Party is marked Non GST; default decision is Ignore.',
      });
    }

    if (!effectiveDate) {
      errors.push({ field: 'date', message: 'Book/Invoice date is required' });
      isValid = false;
    }

    if (normalizedImportMode === 'strict' && effectiveDate) {
      if (periodType === 'month' && returnPeriod) {
        if (computedReturnPeriod !== returnPeriod) {
          isOutOfPeriod = true;
          warnings.push({
            field: 'date',
            message: `Invoice date falls in ${computedReturnPeriod}, not selected period ${returnPeriod}`,
          });
        }
      } else if (periodType === 'range' && startDate && endDate) {
        const d = new Date(effectiveDate);
        const start = new Date(startDate);
        const end = new Date(endDate);
        if (d < start || d > end) {
          isOutOfPeriod = true;
          warnings.push({
            field: 'date',
            message: `Invoice date ${effectiveDate} is outside selected range`,
          });
        }
      }
    }

    if (errors.length > 0) {
      validationIssues.push({ row: rowNumber, errors });
    }

    totalTaxable += parseNumber(normalized.taxable_value);
    totalIgst += parseNumber(normalized.igst);
    totalCgst += parseNumber(normalized.cgst);
    totalSgst += parseNumber(normalized.sgst);
    totalCess += parseNumber(normalized.cess);

    if (module === 'sales') {
      salesRows.push([
        batch.id, rowNumber, normalized.invoice_number, normalized.invoice_date, normalized.book_date,
        normalized.customer_name, normalized.customer_gstin, normalized.place_of_supply, normalized.reverse_charge,
        normalized.applicable_tax_rate_pct, normalized.invoice_type, normalized.note_type, normalized.ecommerce_gstin,
        normalized.other_amount, normalized.sales_ledger_name, normalized.vch_type, normalized.voucher_reference,
        normalized.invoice_value, normalized.taxable_value, normalized.igst, normalized.cgst, normalized.sgst,
        normalized.cess, normalized.rate, normalized.hsn_code, normalized.description, computedReturnPeriod,
        JSON.stringify(errors), JSON.stringify(warnings), isValid, isOutOfPeriod,
        defaultDecision.decision, defaultDecision.reason
      ]);
    } else {
      purchaseRows.push([
        batch.id, rowNumber, normalized.invoice_number, normalized.invoice_date, normalized.supplier_name, normalized.supplier_gstin,
        normalized.book_voucher_number, normalized.book_voucher_date, normalized.voucher_type, normalized.ledger_name, normalized.expense_category,
        normalized.place_of_supply, normalized.reverse_charge, normalized.applicable_tax_rate_pct, normalized.note_type, normalized.other_amount,
        normalized.boe_date, normalized.boe_number, normalized.invoice_value, normalized.taxable_value, normalized.igst, normalized.cgst,
        normalized.sgst, normalized.cess, normalized.rate, normalized.hsn_code, normalized.description, normalized.itc_eligible,
        computedReturnPeriod, JSON.stringify(errors), JSON.stringify(warnings), isValid, isOutOfPeriod,
        defaultDecision.decision, defaultDecision.reason
      ]);
    }
  }

  const transferItems = normalizedTransferRowsInput.map((row, index) => (
    normalizeTransferRow(
      row && typeof row === 'object' ? row : {},
      index + 1,
      module,
      transferTolerance
    )
  ));

  const BATCH_SIZE = 100;
  if (module === 'sales' && salesRows.length > 0) {
    for (let i = 0; i < salesRows.length; i += BATCH_SIZE) {
      const batchRows = salesRows.slice(i, i + BATCH_SIZE);
      const placeholders = batchRows.map((_, idx) => {
        const offset = idx * 33;
        return `(${Array.from({ length: 33 }, (_, j) => `$${offset + j + 1}`).join(', ')})`;
      }).join(', ');
      await pool.query(
        `INSERT INTO books_import_staging_sales (
          batch_id, row_number, invoice_number, invoice_date, book_date,
          customer_name, customer_gstin, place_of_supply, reverse_charge,
          applicable_tax_rate_pct, invoice_type, note_type, ecommerce_gstin,
          other_amount, sales_ledger_name, vch_type, voucher_reference,
          invoice_value, taxable_value, igst, cgst, sgst, cess, rate,
          hsn_code, description, computed_return_period,
          validation_errors, validation_warnings, is_valid, is_out_of_period,
          decision, decision_reason
        ) VALUES ${placeholders}`,
        batchRows.flat()
      );
    }
  } else if (module === 'purchases' && purchaseRows.length > 0) {
    for (let i = 0; i < purchaseRows.length; i += BATCH_SIZE) {
      const batchRows = purchaseRows.slice(i, i + BATCH_SIZE);
      const placeholders = batchRows.map((_, idx) => {
        const offset = idx * 35;
        return `(${Array.from({ length: 35 }, (_, j) => `$${offset + j + 1}`).join(', ')})`;
      }).join(', ');
      await pool.query(
        `INSERT INTO books_import_staging_purchases (
          batch_id, row_number, invoice_number, invoice_date, supplier_name, supplier_gstin,
          book_voucher_number, book_voucher_date, voucher_type, ledger_name, expense_category,
          place_of_supply, reverse_charge, applicable_tax_rate_pct, note_type, other_amount,
          boe_date, boe_number, invoice_value, taxable_value, igst, cgst, sgst, cess, rate,
          hsn_code, description, itc_eligible, computed_return_period,
          validation_errors, validation_warnings, is_valid, is_out_of_period,
          decision, decision_reason
        ) VALUES ${placeholders}`,
        batchRows.flat()
      );
    }
  }

  if (transferItems.length > 0) {
    for (let i = 0; i < transferItems.length; i += BATCH_SIZE) {
      const batchRows = transferItems.slice(i, i + BATCH_SIZE);
      const placeholders = batchRows.map((_, idx) => {
        const offset = idx * 25;
        return `(${Array.from({ length: 25 }, (_, j) => `$${offset + j + 1}`).join(', ')})`;
      }).join(', ');
      await pool.query(
        `INSERT INTO books_import_transfer_items (
          batch_id, module, row_number, voucher_id, voucher_number, voucher_date, effective_date,
          voucher_type, reference_number, party_name, debit_total, credit_total, difference,
          tolerance, classification_status, transfer_reason, needs_ledger_mapping, unknown_ledgers,
          debit_ledgers, credit_ledgers, ledger_lines, source_details, validation_warnings, decision, created_at
        ) VALUES ${placeholders}`,
        batchRows.flatMap((row) => [
          batch.id,
          row.module,
          row.row_number,
          row.voucher_id,
          row.voucher_number,
          row.voucher_date,
          row.effective_date,
          row.voucher_type,
          row.reference_number,
          row.party_name,
          row.debit_total,
          row.credit_total,
          row.difference,
          row.tolerance,
          row.classification_status,
          row.transfer_reason,
          row.needs_ledger_mapping,
          JSON.stringify(row.unknown_ledgers),
          JSON.stringify(row.debit_ledgers),
          JSON.stringify(row.credit_ledgers),
          JSON.stringify(row.ledger_lines),
          JSON.stringify(row.source_details),
          JSON.stringify(row.validation_warnings),
          row.decision,
          new Date(),
        ])
      );
    }
  }

  const matchResults = await runMatchingEngine(
    batch.id,
    module,
    clientId,
    financialYearId,
    { returnPeriod, startDate, endDate, gstinId: resolvedGstinId }
  );

  const entryRows = module === 'sales' ? salesRows.length : purchaseRows.length;
  const transferNeedsReview = transferItems.filter((row) => row.classification_status === 'needs_review').length;
  const totalRows = entryRows + transferItems.length;
  await pool.query(
    `UPDATE books_import_batches SET
      status = 'staged',
      staged_at = NOW(),
      total_rows = $1,
      matched_count = $2,
      conflict_count = $3,
      missing_count = $4,
      new_count = $5,
      total_taxable_value = $6,
      total_igst = $7,
      total_cgst = $8,
      total_sgst = $9,
      total_cess = $10,
      error_details = $11::jsonb
    WHERE id = $12`,
    [
      totalRows,
      matchResults.matched,
      matchResults.conflict,
      matchResults.missing,
      matchResults.new,
      totalTaxable,
      totalIgst,
      totalCgst,
      totalSgst,
      totalCess,
      JSON.stringify({ sourceType: sourceType || 'json', sourceLabel: descriptor }),
      batch.id,
    ]
  );

  return {
    batch,
    totalRows,
    matchResults,
    validationIssues,
    transferSummary: {
      count: transferItems.length,
      balanced: transferItems.length - transferNeedsReview,
      needsReview: transferNeedsReview,
      tolerance: parseNumber(transferTolerance, 0.01),
    },
    totals: {
      taxable: totalTaxable,
      igst: totalIgst,
      cgst: totalCgst,
      sgst: totalSgst,
      cess: totalCess,
    },
  };
};

// ======== API ROUTES ========

/**
 * POST /api/books-import/analyze-columns
 * Diagnostic: Upload a file to see what columns were detected/matched, without staging.
 * Helps debug unrecognised column headers quickly.
 */
router.post('/analyze-columns', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ success: false, message: 'No file uploaded' });
    const module = req.body.module || 'sales';

    const { data, headerRowIdx } = parseExcelFile(req.file.path);

    // Clean up uploaded file immediately (analysis only)
    try { fs.unlinkSync(req.file.path); } catch (_) {}

    if (!data || data.length === 0) {
      return res.status(400).json({ success: false, message: 'No data found in file' });
    }

    const headerAliasMap = module === 'sales' ? SALES_HEADER_MAP : PURCHASE_HEADER_MAP;
    const colMapping = detectColumnMapping(data[0], headerAliasMap);
    const rawHeaders = Object.keys(data[0] || {});
    const unmappedRawHeaders = rawHeaders.filter(h => !headerAliasMap.has(normalizeHeader(h)));

    const allExpectedFields = module === 'sales'
      ? Object.keys(SALES_COLUMN_ALIASES)
      : Object.keys(PURCHASE_COLUMN_ALIASES);
    const unmappedFields = allExpectedFields.filter(f => !colMapping[f]);

    // Sample first 3 rows of parsed data
    const normalizeRowFn = module === 'sales' ? normalizeSalesRow : normalizePurchaseRow;
    const sampleRows = data.slice(0, 3).map(r => normalizeRowFn(r, colMapping));

    return res.json({
      success: true,
      headerRowIdx,
      totalRows: data.length,
      rawHeaders,
      columnMapping: colMapping,
      mappedCount: Object.keys(colMapping).length,
      totalExpected: allExpectedFields.length,
      unmappedRawHeaders,
      unmappedExpectedFields: unmappedFields,
      sampleRows,
    });
  } catch (err) {
    console.error('analyze-columns error:', err);
    res.status(500).json({ success: false, message: err.message });
  }
});

/**
 * POST /api/books-import/upload
 * Step 1: Upload file and create import batch
 */
router.post('/upload', upload.single('file'), async (req, res) => {
  let uploadRecord = null;
  let batchId = null;
  try {
    const { clientId, financialYearId, module, importMode, periodType, returnPeriod, startDate, endDate, gstinId } = req.body;
    const rawImportMode = String(importMode || 'strict').trim().toLowerCase();
    const normalizedImportMode = rawImportMode === 'relaxed' ? 'flexible' : rawImportMode;
    
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'No file uploaded' });
    }
    
    if (!clientId || !financialYearId || !module) {
      return res.status(400).json({ success: false, message: 'Client, financial year, and module are required' });
    }
    
    if (!['sales', 'purchases'].includes(module)) {
      return res.status(400).json({ success: false, message: 'Module must be sales or purchases' });
    }
    if (!['strict', 'flexible'].includes(normalizedImportMode)) {
      return res.status(400).json({ success: false, message: "Import mode must be 'strict' or 'flexible'" });
    }

    const resolvedGstinId = await resolveScopedGstinId({ clientId, gstinId });

    try {
      uploadRecord = await createUploadRecord({
        clientId,
        financialYearId,
        userId: req.user?.id,
        uploadType: module === 'sales' ? 'books_sales_import' : 'books_purchases_import',
        returnPeriod: periodType === 'month' ? (returnPeriod || null) : null,
        file: {
          ...req.file,
          filename: path.posix.join('imports', req.file.filename),
        },
      });
    } catch (trackingError) {
      console.error('books-import upload tracking create failed:', trackingError);
    }
    
    const batchCode = generateBatchCode();
    
    // Create batch record
    const batchResult = await pool.query(
      `INSERT INTO books_import_batches (
        client_id, financial_year_id, gstin_id, user_id, batch_code, module, import_mode,
        period_type, return_period, start_date, end_date,
        original_filename, stored_filename, file_size, status
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, 'processing')
      RETURNING *`,
      [
        clientId,
        financialYearId,
        resolvedGstinId,
        req.user?.id,
        batchCode,
        module,
        normalizedImportMode,
        periodType || 'month',
        returnPeriod || null,
        startDate || null,
        endDate || null,
        req.file.originalname,
        req.file.filename,
        req.file.size
      ]
    );
    
    const batch = batchResult.rows[0];
    batchId = batch?.id || null;
    
    // Parse file — auto-detects header row and returns { data, headerRowIdx }
    const { data: rawData, headerRowIdx } = parseExcelFile(req.file.path);
    
    if (!rawData || rawData.length === 0) {
      await pool.query(
        `UPDATE books_import_batches SET status = 'error', error_message = 'No data found in file' WHERE id = $1`,
        [batch.id]
      );
      if (uploadRecord?.id) {
        await finalizeUpload(uploadRecord.id, {
          processed: 0,
          success: 0,
          failed: 1,
          status: 'error',
          errorMessage: 'No data found in file',
          returnPeriod: periodType === 'month' ? (returnPeriod || null) : null,
        });
      }
      return res.status(400).json({ success: false, message: 'No data found in file' });
    }
    
    // Normalize and insert into staging
    const stagingTable = module === 'sales' ? 'books_import_staging_sales' : 'books_import_staging_purchases';
    const headerAliasMap = module === 'sales' ? SALES_HEADER_MAP : PURCHASE_HEADER_MAP;
    const normalizeRowFn = module === 'sales' ? normalizeSalesRow : normalizePurchaseRow;

    // Build column mapping once from the first data row's keys
    const colMapping = detectColumnMapping(rawData[0], headerAliasMap);

    // Log detected mapping for diagnostics
    const detectedFields = Object.keys(colMapping);
    const allExpectedFields = module === 'sales'
      ? Object.keys(SALES_COLUMN_ALIASES)
      : Object.keys(PURCHASE_COLUMN_ALIASES);
    const unmappedFields = allExpectedFields.filter(f => !colMapping[f]);
    const rawHeaders = Object.keys(rawData[0] || {});
    const unmappedRawHeaders = rawHeaders.filter(h => {
      const n = normalizeHeader(h);
      return !headerAliasMap.has(n);
    });

    console.log(`[BooksImport] File: ${req.file.originalname}`);
    console.log(`[BooksImport] Detected column mapping (${detectedFields.length}/${allExpectedFields.length}):`, colMapping);
    if (unmappedFields.length) console.warn(`[BooksImport] UNMATCHED expected fields:`, unmappedFields);
    if (unmappedRawHeaders.length) console.warn(`[BooksImport] UNRECOGNIZED file columns:`, unmappedRawHeaders);

    // Warn user if critical columns are missing
    const criticalSales = ['invoice_date', 'book_date', 'taxable_value'];
    const criticalPurchase = ['invoice_date', 'book_voucher_date', 'taxable_value'];
    const criticalFields = module === 'sales' ? criticalSales : criticalPurchase;
    const missingCritical = criticalFields.filter(f => !colMapping[f]);

    if (missingCritical.length === criticalFields.length) {
      // None of the critical columns matched — likely completely wrong format
      const errorMessage =
        `Column headers in the uploaded file do not match any recognised format. ` +
        `Detected columns: ${rawHeaders.slice(0, 10).join(', ')}. ` +
        `Expected columns like: Invoice Date, Party Name, GSTIN, Taxable Value, IGST, CGST, SGST.`;
      await pool.query(
        `UPDATE books_import_batches SET status = 'error', error_message = $1 WHERE id = $2`,
        [errorMessage, batch.id]
      );
      if (uploadRecord?.id) {
        await finalizeUpload(uploadRecord.id, {
          processed: 0,
          success: 0,
          failed: 1,
          status: 'error',
          errorMessage,
          returnPeriod: periodType === 'month' ? (returnPeriod || null) : null,
        });
      }
      return res.status(400).json({
        success: false,
        message: 'The uploaded file columns could not be recognised.',
        details: {
          detectedColumns: rawHeaders.slice(0, 20),
          unmappedColumns: unmappedRawHeaders.slice(0, 20),
          hint: 'Ensure your file has standard column headers like: Invoice No, Invoice Date, Party Name, GSTIN, Taxable Value, IGST, CGST, SGST.',
        },
      });
    }
    
    let totalTaxable = 0, totalIgst = 0, totalCgst = 0, totalSgst = 0, totalCess = 0;
    const validationIssues = [];
    
    // Collect all rows for batch insert
    const salesRows = [];
    const purchaseRows = [];
    
    for (let i = 0; i < rawData.length; i++) {
      const rawRow = rawData[i];

      // Skip completely empty rows or summary/total rows (common in Tally exports)
      const nonEmptyValues = Object.values(rawRow).filter(
        v => v !== null && v !== undefined && String(v).trim() !== ''
      );
      if (nonEmptyValues.length < 2) continue;
      const firstKey = Object.keys(rawRow)[0];
      const firstVal = String(rawRow[firstKey] || '').trim().toLowerCase();
      if (['total', 'grand total', 'sub total', 'subtotal', 'sum'].includes(firstVal)) continue;

      const normalized = normalizeRowFn(rawRow, colMapping);
      // Excel row number: account for detected header row offset (1-indexed + header)
      const rowNumber = i + headerRowIdx + 2;
      
      // Get computed return period
      const effectiveDate = normalized.book_date || normalized.invoice_date || normalized.book_voucher_date;
      const computedReturnPeriod = getReturnPeriodFromDate(effectiveDate);
      
      // Validate
      const errors = [];
      const warnings = [];
      const defaultDecision = getStagingDefaultDecision(rawRow, normalized, module);
      let isValid = true;
      let isOutOfPeriod = false;

      if (defaultDecision.nonGst) {
        warnings.push({
          field: 'party_non_gst',
          message: 'Party is marked Non GST; default decision is Ignore.',
        });
      }
      
      // Required field checks
      if (!effectiveDate) {
        errors.push({ field: 'date', message: 'Book/Invoice date is required' });
        isValid = false;
      }
      
      // Period validation for strict mode
      if (importMode === 'strict' && effectiveDate) {
        if (periodType === 'month' && returnPeriod) {
          if (computedReturnPeriod !== returnPeriod) {
            isOutOfPeriod = true;
            warnings.push({ 
              field: 'date', 
              message: `Invoice date falls in ${computedReturnPeriod}, not selected period ${returnPeriod}` 
            });
          }
        } else if (periodType === 'range' && startDate && endDate) {
          const d = new Date(effectiveDate);
          const start = new Date(startDate);
          const end = new Date(endDate);
          if (d < start || d > end) {
            isOutOfPeriod = true;
            warnings.push({ 
              field: 'date', 
              message: `Invoice date ${effectiveDate} is outside selected range` 
            });
          }
        }
      }
      
      if (errors.length > 0) {
        validationIssues.push({ row: rowNumber, errors });
      }
      
      // Accumulate totals
      totalTaxable += parseNumber(normalized.taxable_value);
      totalIgst += parseNumber(normalized.igst);
      totalCgst += parseNumber(normalized.cgst);
      totalSgst += parseNumber(normalized.sgst);
      totalCess += parseNumber(normalized.cess);
      
      // Collect row for batch insert
      if (module === 'sales') {
        salesRows.push([
          batch.id, rowNumber, normalized.invoice_number, normalized.invoice_date, normalized.book_date,
          normalized.customer_name, normalized.customer_gstin, normalized.place_of_supply, normalized.reverse_charge,
          normalized.applicable_tax_rate_pct, normalized.invoice_type, normalized.note_type, normalized.ecommerce_gstin,
          normalized.other_amount, normalized.sales_ledger_name, normalized.vch_type, normalized.voucher_reference,
          normalized.invoice_value, normalized.taxable_value, normalized.igst, normalized.cgst, normalized.sgst,
          normalized.cess, normalized.rate, normalized.hsn_code, normalized.description, computedReturnPeriod,
          JSON.stringify(errors), JSON.stringify(warnings), isValid, isOutOfPeriod,
          defaultDecision.decision, defaultDecision.reason
        ]);
      } else {
        purchaseRows.push([
          batch.id, rowNumber, normalized.invoice_number, normalized.invoice_date, normalized.supplier_name, normalized.supplier_gstin,
          normalized.book_voucher_number, normalized.book_voucher_date, normalized.voucher_type, normalized.ledger_name, normalized.expense_category,
          normalized.place_of_supply, normalized.reverse_charge, normalized.applicable_tax_rate_pct, normalized.note_type, normalized.other_amount,
          normalized.boe_date, normalized.boe_number, normalized.invoice_value, normalized.taxable_value, normalized.igst, normalized.cgst,
          normalized.sgst, normalized.cess, normalized.rate, normalized.hsn_code, normalized.description, normalized.itc_eligible,
          computedReturnPeriod, JSON.stringify(errors), JSON.stringify(warnings), isValid, isOutOfPeriod,
          defaultDecision.decision, defaultDecision.reason
        ]);
      }
    }
    
    // Batch insert staging rows (100 rows per batch for optimal performance)
    const BATCH_SIZE = 100;
    
    if (module === 'sales' && salesRows.length > 0) {
      for (let i = 0; i < salesRows.length; i += BATCH_SIZE) {
        const batchRows = salesRows.slice(i, i + BATCH_SIZE);
        const placeholders = batchRows.map((_, idx) => {
          const offset = idx * 33;
          return `(${Array.from({ length: 33 }, (_, j) => `$${offset + j + 1}`).join(', ')})`;
        }).join(', ');
        
        await pool.query(
          `INSERT INTO books_import_staging_sales (
            batch_id, row_number, invoice_number, invoice_date, book_date,
            customer_name, customer_gstin, place_of_supply, reverse_charge,
            applicable_tax_rate_pct, invoice_type, note_type, ecommerce_gstin,
            other_amount, sales_ledger_name, vch_type, voucher_reference,
            invoice_value, taxable_value, igst, cgst, sgst, cess, rate,
            hsn_code, description, computed_return_period,
            validation_errors, validation_warnings, is_valid, is_out_of_period,
            decision, decision_reason
          ) VALUES ${placeholders}`,
          batchRows.flat()
        );
      }
    } else if (module === 'purchases' && purchaseRows.length > 0) {
      for (let i = 0; i < purchaseRows.length; i += BATCH_SIZE) {
        const batchRows = purchaseRows.slice(i, i + BATCH_SIZE);
        const placeholders = batchRows.map((_, idx) => {
          const offset = idx * 35;
          return `(${Array.from({ length: 35 }, (_, j) => `$${offset + j + 1}`).join(', ')})`;
        }).join(', ');
        
        await pool.query(
          `INSERT INTO books_import_staging_purchases (
            batch_id, row_number, invoice_number, invoice_date, supplier_name, supplier_gstin,
            book_voucher_number, book_voucher_date, voucher_type, ledger_name, expense_category,
            place_of_supply, reverse_charge, applicable_tax_rate_pct, note_type, other_amount,
            boe_date, boe_number, invoice_value, taxable_value, igst, cgst, sgst, cess, rate,
            hsn_code, description, itc_eligible, computed_return_period,
            validation_errors, validation_warnings, is_valid, is_out_of_period,
            decision, decision_reason
          ) VALUES ${placeholders}`,
          batchRows.flat()
        );
      }
    }
    
    // Run matching engine
    const matchResults = await runMatchingEngine(
      batch.id,
      module,
      clientId,
      financialYearId,
      { returnPeriod, startDate, endDate, gstinId: resolvedGstinId }
    );
    
    // Update batch with results
    await pool.query(
      `UPDATE books_import_batches SET
        status = 'staged',
        staged_at = NOW(),
        total_rows = $1,
        matched_count = $2,
        conflict_count = $3,
        missing_count = $4,
        new_count = $5,
        total_taxable_value = $6,
        total_igst = $7,
        total_cgst = $8,
        total_sgst = $9,
        total_cess = $10
      WHERE id = $11`,
      [
        module === 'sales' ? salesRows.length : purchaseRows.length,
        matchResults.matched,
        matchResults.conflict,
        matchResults.missing,
        matchResults.new,
        totalTaxable, totalIgst, totalCgst, totalSgst, totalCess,
        batch.id
      ]
    );

    const totalRows = module === 'sales' ? salesRows.length : purchaseRows.length;
    const validationErrorCount = validationIssues.length;
    const validationEntries = validationIssues.flatMap((issue) => {
      const issueErrors = Array.isArray(issue.errors) ? issue.errors : [];
      return issueErrors.map((item) => ({
        row_number: issue.row || null,
        field_name: item?.field || null,
        error_value: null,
        error: item?.message || 'Validation error',
      }));
    });

    if (uploadRecord?.id) {
      if (validationEntries.length) {
        await recordValidationErrors(uploadRecord.id, validationEntries);
      }
      await finalizeUpload(uploadRecord.id, {
        processed: totalRows,
        success: Math.max(totalRows - validationErrorCount, 0),
        failed: validationErrorCount,
        returnPeriod: periodType === 'month' ? (returnPeriod || null) : null,
      });
    }
    
    res.json({
      success: true,
      message: 'File uploaded and staged successfully',
      data: {
        batchId: batch.id,
        batchCode: batch.batch_code,
        totalRows,
        matched: matchResults.matched,
        conflicts: matchResults.conflict,
        missingInUpload: matchResults.missing,
        newRecords: matchResults.new,
        duplicatesInUpload: matchResults.duplicatesInUpload,
        validationIssues: validationIssues.slice(0, 10),
        columnDiagnostics: {
          mappedColumns: colMapping,
          unmappedFileColumns: unmappedRawHeaders,
          unmappedExpectedFields: unmappedFields,
          headerRowDetected: headerRowIdx,
        },
        totals: {
          taxable: totalTaxable,
          igst: totalIgst,
          cgst: totalCgst,
          sgst: totalSgst,
          cess: totalCess
        }
      }
    });
    
  } catch (error) {
    console.error('Upload error:', error);
    if (batchId) {
      try {
        await pool.query(
          `UPDATE books_import_batches SET status = 'error', error_message = $1 WHERE id = $2`,
          [error.message, batchId]
        );
      } catch (batchUpdateError) {
        console.error('books-import batch finalize failed:', batchUpdateError);
      }
    }
    if (uploadRecord?.id) {
      try {
        await finalizeUpload(uploadRecord.id, {
          processed: 0,
          success: 0,
          failed: 1,
          status: 'error',
          errorMessage: error.message,
        });
      } catch (trackingError) {
        console.error('books-import upload tracking finalize failed:', trackingError);
      }
    }
    res.status(error.status || 500).json({
      success: false,
      message: error.status ? error.message : 'Failed to upload file',
      error: error.message,
    });
  }
});

/**
 * POST /api/books-import/stage-json
 * Stage already-normalized rows from an upstream source such as Tally Connector.
 */
router.post('/stage-json', async (req, res) => {
  let batchId = null;
  try {
    const {
      clientId,
      financialYearId,
      module,
      importMode,
      periodType,
      returnPeriod,
      startDate,
      endDate,
      gstinId,
      gstinNumber,
      sourceType,
      sourceLabel,
      rows,
      transferRows,
      transferTolerance,
    } = req.body || {};

    const allowed = await assertClientScopeForRequest({ req, clientId: toPositiveInt(clientId) });
    if (!allowed) {
      return res.status(403).json({ success: false, message: 'Access denied for client scope.' });
    }

    const staged = await stageJsonRows({
      req,
      clientId,
      financialYearId,
      module,
      importMode,
      periodType,
      returnPeriod,
      startDate,
      endDate,
      gstinId,
      gstinNumber,
      sourceType,
      sourceLabel,
      rows,
      transferRows,
      transferTolerance,
      onBatchCreated: (id) => {
        batchId = id;
      },
    });

    res.json({
      success: true,
      message: `${sourceLabel || 'Source data'} staged successfully`,
      data: {
        batchId: staged.batch.id,
        batchCode: staged.batch.batch_code,
        totalRows: staged.totalRows,
        matched: staged.matchResults.matched,
        conflicts: staged.matchResults.conflict,
        missingInUpload: staged.matchResults.missing,
        newRecords: staged.matchResults.new,
        transferCount: staged.transferSummary.count,
        transferBalanced: staged.transferSummary.balanced,
        transferNeedsReview: staged.transferSummary.needsReview,
        transferTolerance: staged.transferSummary.tolerance,
        duplicatesInUpload: staged.matchResults.duplicatesInUpload,
        validationIssues: staged.validationIssues.slice(0, 10),
        totals: staged.totals,
        sourceType: sourceType || 'json',
      },
    });
  } catch (error) {
    console.error('Stage JSON error:', error);
    if (batchId) {
      try {
        await pool.query(
          `UPDATE books_import_batches SET status = 'error', error_message = $1 WHERE id = $2`,
          [error.message, batchId]
        );
      } catch (batchUpdateError) {
        console.error('books-import JSON batch finalize failed:', batchUpdateError);
      }
    }
    res.status(error.status || 500).json({
      success: false,
      message: error.status ? error.message : 'Failed to stage source data',
      error: error.message,
    });
  }
});

/**
 * GET /api/books-import/batch/:batchId
 * Get batch details and summary
 */
router.get('/batch/:batchId', async (req, res) => {
  try {
    const batch = await getBatchWithScope({ req, batchId: req.params.batchId });
    const decorated = await pool.query(
      `SELECT b.*, u.name as user_name, u.email as user_email
       FROM books_import_batches b
       LEFT JOIN users u ON u.id = b.user_id
       WHERE b.id = $1`,
      [batch.id]
    );
    const transferSummary = await pool.query(
      `SELECT
          COUNT(*)::int AS transfer_count,
          COUNT(*) FILTER (WHERE classification_status = 'balanced')::int AS transfer_balanced,
          COUNT(*) FILTER (WHERE classification_status = 'needs_review')::int AS transfer_needs_review,
          COUNT(*) FILTER (WHERE decision = 'confirm_transfer')::int AS transfer_confirmed
       FROM books_import_transfer_items
       WHERE batch_id = $1`,
      [batch.id]
    );
    const payload = decorated.rows[0] || batch;
    Object.assign(payload, transferSummary.rows[0] || {});
    
    res.json({
      success: true,
      data: payload
    });
    
  } catch (error) {
    if (error.status) {
      return res.status(error.status).json({ success: false, message: error.message });
    }
    console.error('Get batch error:', error);
    res.status(500).json({ success: false, message: 'Failed to get batch details' });
  }
});

/**
 * GET /api/books-import/batch/:batchId/staged
 * Get staged records with filtering
 */
router.get('/batch/:batchId/staged', async (req, res) => {
  try {
    const batch = await getBatchWithScope({ req, batchId: req.params.batchId });
    const { category, page = 1, limit = 50, search, showOnlyIssues } = req.query;

    const module = batch.module;
    const stagingTable = module === 'sales' ? 'books_import_staging_sales' : 'books_import_staging_purchases';
    
    let query = `SELECT s.*,
                  u.name AS decision_by_name,
                  CASE WHEN s.matched_existing_id IS NOT NULL THEN row_to_json(e.*) ELSE NULL END as existing_record
                 FROM ${stagingTable} s
                 LEFT JOIN ${module === 'sales' ? 'books_sales' : 'books_purchases'} e 
                   ON e.id = s.matched_existing_id
                 LEFT JOIN users u ON u.id = s.decision_by
                 WHERE s.batch_id = $1`;
    const params = [batch.id];
    
    if (category && category !== 'all') {
      params.push(category);
      query += ` AND s.match_category = $${params.length}`;
    }
    
    query = appendSearchClause({
      query,
      params,
      alias: 's',
      fields: await getTableSearchFields(pool, stagingTable),
      search,
      extraExpressions: ['u.name'],
    });
    
    if (showOnlyIssues === 'true') {
      query += ` AND (s.is_valid = false OR s.is_out_of_period = true OR s.is_duplicate_in_upload = true OR jsonb_array_length(s.validation_warnings) > 0)`;
    }
    
    // Get total count
    const countResult = await pool.query(
      `SELECT COUNT(*) FROM (${query}) sq`,
      params
    );
    const total = parseInt(countResult.rows[0].count);
    
    // Add pagination and ordering
    const offset = (parseInt(page) - 1) * parseInt(limit);
    query += ` ORDER BY s.row_number LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
    params.push(parseInt(limit), offset);
    
    const records = await pool.query(query, params);
    
    // Get summary by category
    const summaryQuery = `
      SELECT 
        match_category,
        COUNT(*) as count,
        SUM(taxable_value) as taxable_sum,
        SUM(igst) as igst_sum,
        SUM(cgst) as cgst_sum,
        SUM(sgst) as sgst_sum,
        SUM(ABS(variance_total)) as variance_sum
      FROM ${stagingTable}
      WHERE batch_id = $1
      GROUP BY match_category
    `;
    const summary = await pool.query(summaryQuery, [batch.id]);
    
    res.json({
      success: true,
      data: {
        records: records.rows,
        total,
        page: parseInt(page),
        limit: parseInt(limit),
        totalPages: Math.ceil(total / parseInt(limit)),
        summary: summary.rows.reduce((acc, row) => {
          acc[row.match_category] = {
            count: parseInt(row.count),
            taxable: parseFloat(row.taxable_sum || 0),
            igst: parseFloat(row.igst_sum || 0),
            cgst: parseFloat(row.cgst_sum || 0),
            sgst: parseFloat(row.sgst_sum || 0),
            variance: parseFloat(row.variance_sum || 0)
          };
          return acc;
        }, {})
      }
    });
    
  } catch (error) {
    if (error.status) {
      return res.status(error.status).json({ success: false, message: error.message });
    }
    console.error('Get staged error:', error);
    res.status(500).json({ success: false, message: 'Failed to get staged records' });
  }
});

// IDs only for staged (for bulk selection)
router.get('/batch/:batchId/staged/ids', async (req, res) => {
  try {
    const batch = await getBatchWithScope({ req, batchId: req.params.batchId });
    const { category, search, showOnlyIssues } = req.query;
    const module = batch.module;
    const stagingTable = module === 'sales' ? 'books_import_staging_sales' : 'books_import_staging_purchases';

    let query = `SELECT s.id FROM ${stagingTable} s LEFT JOIN users u ON u.id = s.decision_by WHERE s.batch_id = $1`;
    const params = [batch.id];

    if (category && category !== 'all') {
      params.push(category);
      query += ` AND s.match_category = $${params.length}`;
    }

    query = appendSearchClause({
      query,
      params,
      alias: 's',
      fields: await getTableSearchFields(pool, stagingTable),
      search,
      extraExpressions: ['u.name'],
    });

    if (showOnlyIssues === 'true') {
      query += ` AND (s.is_valid = false OR s.is_out_of_period = true OR s.is_duplicate_in_upload = true OR jsonb_array_length(s.validation_warnings) > 0)`;
    }

    query += ' ORDER BY s.row_number';

    const idsResult = await pool.query(query, params);
    res.json({ success: true, data: { ids: idsResult.rows.map(r => r.id) } });
  } catch (error) {
    if (error.status) {
      return res.status(error.status).json({ success: false, message: error.message });
    }
    console.error('Get staged ids error:', error);
    res.status(500).json({ success: false, message: 'Failed to get staged ids' });
  }
});

/**
 * GET /api/books-import/batch/:batchId/missing
 * Get existing records not in upload
 */
router.get('/batch/:batchId/missing', async (req, res) => {
  try {
    const batch = await getBatchWithScope({ req, batchId: req.params.batchId });
    const { page = 1, limit = 50, search } = req.query;
    
    let query = `SELECT m.*, u.name AS decision_by_name
                 FROM books_import_missing_items m
                 LEFT JOIN users u ON u.id = m.decision_by
                 WHERE m.batch_id = $1`;
    const params = [batch.id];
    
    query = appendSearchClause({
      query,
      params,
      alias: 'm',
      fields: await getTableSearchFields(pool, 'books_import_missing_items'),
      search,
      extraExpressions: ['u.name'],
    });
    
    const countResult = await pool.query(`SELECT COUNT(*) FROM (${query}) sq`, params);
    const total = parseInt(countResult.rows[0].count);
    
    const offset = (parseInt(page) - 1) * parseInt(limit);
    query += ` ORDER BY m.invoice_date DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
    params.push(parseInt(limit), offset);
    
    const records = await pool.query(query, params);
    
    // Summary
    const summaryResult = await pool.query(
      `SELECT COUNT(*) as count, SUM(taxable_value) as taxable, SUM(igst) as igst, 
              SUM(cgst) as cgst, SUM(sgst) as sgst, SUM(invoice_value) as total
       FROM books_import_missing_items WHERE batch_id = $1`,
      [batch.id]
    );
    
    res.json({
      success: true,
      data: {
        records: records.rows,
        total,
        page: parseInt(page),
        limit: parseInt(limit),
        summary: summaryResult.rows[0]
      }
    });
    
  } catch (error) {
    if (error.status) {
      return res.status(error.status).json({ success: false, message: error.message });
    }
    console.error('Get missing error:', error);
    res.status(500).json({ success: false, message: 'Failed to get missing records' });
  }
});

// IDs only for missing records (for bulk selection)
router.get('/batch/:batchId/missing/ids', async (req, res) => {
  try {
    const batch = await getBatchWithScope({ req, batchId: req.params.batchId });
    const { search } = req.query;

    const missingTable = 'books_import_missing_items';

    let query = `SELECT m.id FROM ${missingTable} m LEFT JOIN users u ON u.id = m.decision_by WHERE m.batch_id = $1`;
    const params = [batch.id];

    query = appendSearchClause({
      query,
      params,
      alias: 'm',
      fields: await getTableSearchFields(pool, missingTable),
      search,
      extraExpressions: ['u.name'],
    });

    query += ' ORDER BY m.id';

    const idsResult = await pool.query(query, params);
    res.json({ success: true, data: { ids: idsResult.rows.map(r => r.id) } });
  } catch (error) {
    if (error.status) {
      return res.status(error.status).json({ success: false, message: error.message });
    }
    console.error('Get missing ids error:', error);
    res.status(500).json({ success: false, message: 'Failed to get missing ids' });
  }
});

/**
 * GET /api/books-import/batch/:batchId/transfers
 * Get GST transfer voucher candidates with filtering.
 */
router.get('/batch/:batchId/transfers', async (req, res) => {
  try {
    const batch = await getBatchWithScope({ req, batchId: req.params.batchId });
    const { status = 'all', page = 1, limit = 50, search } = req.query;
    const transferTable = 'books_import_transfer_items';

    let query = `SELECT t.*, 'transfer'::text AS match_category, u.name AS decision_by_name
                 FROM ${transferTable} t
                 LEFT JOIN users u ON u.id = t.decision_by
                 WHERE t.batch_id = $1`;
    const params = [batch.id];
    const normalizedStatus = String(status || 'all').trim().toLowerCase();
    if (normalizedStatus !== 'all') {
      params.push(normalizedStatus);
      query += ` AND t.classification_status = $${params.length}`;
    }

    query = appendSearchClause({
      query,
      params,
      alias: 't',
      fields: await getTableSearchFields(pool, transferTable),
      search,
      extraExpressions: ['u.name'],
    });

    const countResult = await pool.query(`SELECT COUNT(*) FROM (${query}) sq`, params);
    const total = parseInt(countResult.rows[0].count);
    const offset = (parseInt(page) - 1) * parseInt(limit);
    query += ` ORDER BY t.classification_status ASC, t.voucher_date ASC NULLS LAST, t.row_number ASC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
    params.push(parseInt(limit), offset);

    const records = await pool.query(query, params);
    const summary = await pool.query(
      `SELECT
          COUNT(*)::int AS total,
          COUNT(*) FILTER (WHERE classification_status = 'balanced')::int AS balanced,
          COUNT(*) FILTER (WHERE classification_status = 'needs_review')::int AS needs_review,
          COUNT(*) FILTER (WHERE decision = 'confirm_transfer')::int AS confirmed,
          COUNT(*) FILTER (WHERE decision = 'not_transfer')::int AS not_transfer
       FROM ${transferTable}
       WHERE batch_id = $1`,
      [batch.id]
    );

    res.json({
      success: true,
      data: {
        records: records.rows,
        total,
        page: parseInt(page),
        limit: parseInt(limit),
        totalPages: Math.ceil(total / parseInt(limit)),
        summary: summary.rows[0] || {},
      },
    });
  } catch (error) {
    if (error.status) {
      return res.status(error.status).json({ success: false, message: error.message });
    }
    console.error('Get transfer items error:', error);
    res.status(500).json({ success: false, message: 'Failed to get transfer records' });
  }
});

// IDs only for transfer records (for bulk selection)
router.get('/batch/:batchId/transfers/ids', async (req, res) => {
  try {
    const batch = await getBatchWithScope({ req, batchId: req.params.batchId });
    const { status = 'all', search } = req.query;
    const transferTable = 'books_import_transfer_items';

    let query = `SELECT t.id FROM ${transferTable} t LEFT JOIN users u ON u.id = t.decision_by WHERE t.batch_id = $1`;
    const params = [batch.id];
    const normalizedStatus = String(status || 'all').trim().toLowerCase();
    if (normalizedStatus !== 'all') {
      params.push(normalizedStatus);
      query += ` AND t.classification_status = $${params.length}`;
    }

    query = appendSearchClause({
      query,
      params,
      alias: 't',
      fields: await getTableSearchFields(pool, transferTable),
      search,
      extraExpressions: ['u.name'],
    });

    query += ' ORDER BY t.classification_status ASC, t.voucher_date ASC NULLS LAST, t.row_number ASC';

    const idsResult = await pool.query(query, params);
    res.json({ success: true, data: { ids: idsResult.rows.map(r => r.id) } });
  } catch (error) {
    if (error.status) {
      return res.status(error.status).json({ success: false, message: error.message });
    }
    console.error('Get transfer ids error:', error);
    res.status(500).json({ success: false, message: 'Failed to get transfer ids' });
  }
});

/**
 * PUT /api/books-import/batch/:batchId/decision
 * Update decision for staged records
 */
router.put('/batch/:batchId/decision', async (req, res) => {
  try {
    const batch = await getBatchWithScope({ req, batchId: req.params.batchId });
    const { recordIds, decision, reason, isMissing, isTransfer } = req.body;
    
    if (!recordIds || !Array.isArray(recordIds) || recordIds.length === 0) {
      return res.status(400).json({ success: false, message: 'Record IDs are required' });
    }
    
    const table = isTransfer
      ? 'books_import_transfer_items'
      : isMissing
        ? 'books_import_missing_items'
        : (batch.module === 'sales' ? 'books_import_staging_sales' : 'books_import_staging_purchases');
    
    await pool.query(
      `UPDATE ${table} SET
        decision = $1,
        decision_reason = $2,
        decision_by = $3,
        decision_at = NOW()
      WHERE id = ANY($4) AND batch_id = $5`,
      [decision, reason || null, req.user?.id, recordIds, batch.id]
    );
    
    // Log audit
    for (const recordId of recordIds) {
      await pool.query(
        `INSERT INTO books_import_audit_log (batch_id, user_id, client_id, workspace_id, action, entity_type, entity_id, new_values)
         VALUES ($1, $2, $3, $4, 'decision_update', $5, $6, $7)`,
        [
          batch.id,
          req.user?.id,
          batch.client_id || null,
          batch.workspace_id || null,
          table,
          recordId,
          JSON.stringify({ decision, reason }),
        ]
      );
    }
    
    res.json({
      success: true,
      message: `Updated ${recordIds.length} record(s)`
    });
    
  } catch (error) {
    if (error.status) {
      return res.status(error.status).json({ success: false, message: error.message });
    }
    console.error('Update decision error:', error);
    res.status(500).json({ success: false, message: 'Failed to update decisions' });
  }
});

/**
 * GET /api/books-import/batch/:batchId/export-review-workbook
 * Download the full pre-apply review workbook with editable Decision/Reason columns.
 */
router.get('/batch/:batchId/export-review-workbook', async (req, res) => {
  try {
    const batch = await getBatchWithScope({ req, batchId: req.params.batchId });
    if (String(batch.status || '').toLowerCase() === 'completed') {
      return res.status(400).json({ success: false, message: 'Review workbook is available only before applying the batch.' });
    }

    const records = await getReviewWorkbookRows(pool, batch);
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'GST Reco Tool';
    workbook.created = new Date();

    const listsSheet = workbook.addWorksheet('_Lists');
    listsSheet.state = 'veryHidden';
    REVIEW_WORKBOOK_DECISIONS.forEach((item, index) => {
      listsSheet.getCell(index + 1, 1).value = item;
    });

    const summarySheet = workbook.addWorksheet('Summary');
    summarySheet.columns = [
      { header: 'Metric', key: 'metric', width: 28 },
      { header: 'Value', key: 'value', width: 40 },
    ];
    summarySheet.addRows([
      { metric: 'Batch ID', value: batch.id },
      { metric: 'Batch Code', value: batch.batch_code || '' },
      { metric: 'Module', value: batch.module || '' },
      { metric: 'Status', value: batch.status || '' },
      { metric: 'Total Review Rows', value: records.length },
      { metric: 'Editable Columns', value: 'Decision, Reason' },
      { metric: 'Allowed Decisions', value: REVIEW_WORKBOOK_DECISIONS.join(', ') },
    ]);
    summarySheet.getRow(1).font = { bold: true };

    const reviewSheet = workbook.addWorksheet('Review Decisions');
    const headers = records.length
      ? Object.keys(records[0])
      : [
          'Batch ID', 'Batch Code', 'Module', 'How Imported', 'Record Scope', 'Record ID', 'Row Number',
          'Match Category', 'Decision', 'Reason', 'Current Internal Decision', 'Updated By', 'Updated At',
        ];
    reviewSheet.columns = headers.map((header) => ({
      header,
      key: header,
      width: header === 'Decision' || header === 'Reason' ? 22 : Math.min(Math.max(header.length + 4, 14), 34),
    }));
    reviewSheet.addRows(records);
    reviewSheet.views = [{ state: 'frozen', ySplit: 1 }];
    reviewSheet.autoFilter = {
      from: { row: 1, column: 1 },
      to: { row: Math.max(records.length + 1, 1), column: headers.length },
    };

    const headerRow = reviewSheet.getRow(1);
    headers.forEach((header, index) => {
      const cell = headerRow.getCell(index + 1);
      const editable = header === 'Decision' || header === 'Reason';
      cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: editable ? 'FF00695C' : 'FF37474F' } };
      cell.alignment = { horizontal: 'center', vertical: 'middle' };
    });
    headerRow.height = 24;

    const decisionColumnIndex = headers.indexOf('Decision') + 1;
    if (decisionColumnIndex > 0 && records.length > 0) {
      const decisionLetter = colToLetter(decisionColumnIndex);
      reviewSheet.dataValidations.add(`${decisionLetter}2:${decisionLetter}${records.length + 1}`, {
        type: 'list',
        allowBlank: true,
        formulae: [`=_Lists!$A$1:$A$${REVIEW_WORKBOOK_DECISIONS.length}`],
        showErrorMessage: true,
        errorStyle: 'information',
        errorTitle: 'Select a valid decision',
        error: `Use one of: ${REVIEW_WORKBOOK_DECISIONS.join(', ')}`,
      });
    }

    const buffer = await workbook.xlsx.writeBuffer();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename=review_workbook_${batch.batch_code || batch.id}.xlsx`);
    res.setHeader('Content-Length', buffer.length);
    res.status(200).send(Buffer.from(buffer));
  } catch (error) {
    if (error.status) {
      return res.status(error.status).json({ success: false, message: error.message });
    }
    console.error('Export review workbook error:', error);
    res.status(500).json({ success: false, message: 'Failed to export review workbook' });
  }
});

/**
 * POST /api/books-import/batch/:batchId/import-review-workbook
 * Read an uploaded review workbook and update only staged decisions/reasons.
 */
router.post('/batch/:batchId/import-review-workbook', upload.single('file'), async (req, res) => {
  const client = await pool.connect();
  try {
    if (!req.file?.path) {
      return res.status(400).json({ success: false, message: 'Review workbook file is required.' });
    }
    if (path.extname(req.file.originalname || '').toLowerCase() !== '.xlsx') {
      return res.status(400).json({ success: false, message: 'Upload the .xlsx review workbook downloaded from this batch.' });
    }

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(req.file.path);
    const sheet = workbook.getWorksheet('Review Decisions') || workbook.worksheets[0];
    if (!sheet) {
      return res.status(400).json({ success: false, message: 'Review workbook does not contain a worksheet.' });
    }

    await client.query('BEGIN');
    const batch = await getBatchWithScope({ db: client, req, batchId: req.params.batchId, forUpdate: true });
    if (String(batch.status || '').toLowerCase() === 'completed') {
      await client.query('ROLLBACK');
      return res.status(400).json({ success: false, message: 'Review workbook can be uploaded only before applying the batch.' });
    }

    const headerRow = sheet.getRow(1);
    const headerMap = new Map();
    headerRow.eachCell((cell, columnNumber) => {
      const key = reviewWorkbookHeaderKey(reviewWorkbookCellText(cell));
      if (key) headerMap.set(key, columnNumber);
    });

    const requiredHeaders = ['batch_id', 'record_scope', 'record_id', 'match_category', 'decision'];
    const missingHeaders = requiredHeaders.filter((key) => !headerMap.has(key));
    if (missingHeaders.length) {
      await client.query('ROLLBACK');
      return res.status(400).json({
        success: false,
        message: `Review workbook is missing required column(s): ${missingHeaders.join(', ')}`,
      });
    }

    const getCell = (row, key) => {
      const column = headerMap.get(key);
      return column ? reviewWorkbookCellText(row.getCell(column)) : '';
    };
    const tableByType = {
      staged: batch.module === 'sales' ? 'books_import_staging_sales' : 'books_import_staging_purchases',
      missing: 'books_import_missing_items',
      transfer: 'books_import_transfer_items',
    };

    let updated = 0;
    let skipped = 0;
    let invalid = 0;
    const errors = [];
    const byDecision = { Import: 0, Ignore: 0, 'Transfer entry': 0 };

    for (let rowNumber = 2; rowNumber <= sheet.rowCount; rowNumber += 1) {
      const row = sheet.getRow(rowNumber);
      const recordId = toPositiveInt(getCell(row, 'record_id'));
      const batchIdFromRow = toPositiveInt(getCell(row, 'batch_id'));
      const rawScope = getCell(row, 'record_scope');
      const normalizedScope = rawScope.trim().toLowerCase();
      const scope = normalizedScope === 'missing in upload' || normalizedScope === 'missing_in_upload'
        ? 'missing'
        : normalizedScope;
      const matchCategory = getCell(row, 'match_category');
      const uploadedDecision = normalizeReviewWorkbookDecision(getCell(row, 'decision'));
      const reason = getCell(row, 'reason') || null;

      if (!recordId && !rawScope && !uploadedDecision) {
        skipped += 1;
        continue;
      }
      if (!uploadedDecision) {
        skipped += 1;
        continue;
      }
      if (batchIdFromRow !== Number(batch.id)) {
        invalid += 1;
        if (errors.length < 20) errors.push({ row: rowNumber, message: 'Batch ID does not match this batch.' });
        continue;
      }
      if (!recordId) {
        invalid += 1;
        if (errors.length < 20) errors.push({ row: rowNumber, message: 'Record ID is required.' });
        continue;
      }

      const mapped = reviewWorkbookDecisionToInternal({ scope, matchCategory, decision: uploadedDecision });
      if (!mapped.decision || !mapped.tableType) {
        invalid += 1;
        if (errors.length < 20) errors.push({ row: rowNumber, recordId, message: mapped.error || 'Decision is invalid.' });
        continue;
      }

      const table = tableByType[mapped.tableType];
      const updateResult = await client.query(
        `UPDATE ${table} SET
           decision = $1,
           decision_reason = $2,
           decision_by = $3,
           decision_at = NOW()
         WHERE id = $4 AND batch_id = $5`,
        [mapped.decision, reason, req.user?.id || batch.user_id || null, recordId, batch.id]
      );
      if (updateResult.rowCount === 0) {
        invalid += 1;
        if (errors.length < 20) errors.push({ row: rowNumber, recordId, message: 'Record was not found in this batch.' });
        continue;
      }

      byDecision[uploadedDecision] = (byDecision[uploadedDecision] || 0) + 1;
      updated += 1;
      await client.query(
        `INSERT INTO books_import_audit_log (batch_id, user_id, client_id, workspace_id, action, entity_type, entity_id, new_values)
         VALUES ($1, $2, $3, $4, 'review_workbook_decision_update', $5, $6, $7)`,
        [
          batch.id,
          req.user?.id || null,
          batch.client_id || null,
          batch.workspace_id || null,
          table,
          recordId,
          JSON.stringify({ decision: mapped.decision, reviewDecision: uploadedDecision, reason }),
        ]
      );
    }

    if (invalid > 0) {
      await client.query('ROLLBACK');
      return res.status(400).json({
        success: false,
        message: `Review workbook has ${invalid} invalid row(s). No decisions were updated.`,
        data: { updated: 0, skipped, invalid, byDecision: { Import: 0, Ignore: 0, 'Transfer entry': 0 }, errors },
      });
    }

    await client.query('COMMIT');
    res.json({
      success: true,
      message: `Review workbook processed. Updated ${updated} row(s).`,
      data: { updated, skipped, invalid, byDecision, errors },
    });
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // ignore rollback failures
    }
    if (error.status) {
      return res.status(error.status).json({ success: false, message: error.message });
    }
    console.error('Import review workbook error:', error);
    res.status(500).json({ success: false, message: 'Failed to import review workbook decisions' });
  } finally {
    client.release();
    if (req.file?.path) {
      fs.promises.unlink(req.file.path).catch(() => null);
    }
  }
});

/**
 * GET /api/books-import/batch/:batchId/dry-run
 * Preview what will happen when applying
 */
router.get('/batch/:batchId/dry-run', async (req, res) => {
  try {
    const batch = await getBatchWithScope({ req, batchId: req.params.batchId });
    const module = batch.module;
    const stagingTable = module === 'sales' ? 'books_import_staging_sales' : 'books_import_staging_purchases';
    
    // Count by decision
    const stagedCounts = await pool.query(`
      SELECT 
        decision,
        match_category,
        COUNT(*) as count,
        SUM(taxable_value) as taxable,
        SUM(igst + cgst + sgst) as tax
      FROM ${stagingTable}
      WHERE batch_id = $1
      GROUP BY decision, match_category
    `, [batch.id]);
    
    const missingCounts = await pool.query(`
      SELECT 
        decision,
        COUNT(*) as count,
        SUM(taxable_value) as taxable,
        SUM(igst + cgst + sgst) as tax
      FROM books_import_missing_items
      WHERE batch_id = $1
      GROUP BY decision
    `, [batch.id]);

    const transferCounts = await pool.query(`
      SELECT
        decision,
        classification_status,
        COUNT(*) as count,
        SUM(debit_total) as debit_total
      FROM books_import_transfer_items
      WHERE batch_id = $1
      GROUP BY decision, classification_status
    `, [batch.id]);
    
    // Calculate what will happen
    let willInsert = 0, willUpdate = 0, willIgnore = 0, willFlag = 0;
    let insertTaxable = 0, updateTaxable = 0, ignoreTaxable = 0;
    
    for (const row of stagedCounts.rows) {
      const count = parseInt(row.count);
      const taxable = parseFloat(row.taxable || 0);
      
      if (row.match_category === 'new' && ['import', 'pending'].includes(row.decision)) {
        willInsert += count;
        insertTaxable += taxable;
      } else if (row.match_category === 'conflict' && row.decision === 'accept_uploaded') {
        willUpdate += count;
        updateTaxable += taxable;
      } else if (['skip', 'keep_existing', 'reject', 'mark_duplicate'].includes(row.decision)) {
        willIgnore += count;
        ignoreTaxable += taxable;
      } else if (row.decision === 'hold') {
        willFlag += count;
      } else if (row.decision === 'pending') {
        if (row.match_category === 'matched') {
          willIgnore += count; // Already exists and matches
        }
      }
    }

    for (const row of missingCounts.rows) {
      const count = parseInt(row.count);
      const taxable = parseFloat(row.taxable || 0);
      if (['pending', 'keep'].includes(row.decision || 'pending')) {
        willIgnore += count;
        ignoreTaxable += taxable;
      } else {
        willFlag += count;
      }
    }

    for (const row of transferCounts.rows) {
      const count = parseInt(row.count);
      if (row.decision === 'confirm_transfer') {
        willIgnore += count;
      } else {
        willFlag += count;
      }
    }
    
    res.json({
      success: true,
      data: {
        preview: {
          willInsert,
          willUpdate,
          willIgnore,
          willFlag,
          totals: {
            insert: insertTaxable,
            update: updateTaxable,
            ignore: ignoreTaxable
          }
        },
        stagedBreakdown: stagedCounts.rows,
        missingBreakdown: missingCounts.rows,
        transferBreakdown: transferCounts.rows
      }
    });
    
  } catch (error) {
    if (error.status) {
      return res.status(error.status).json({ success: false, message: error.message });
    }
    console.error('Dry run error:', error);
    res.status(500).json({ success: false, message: 'Failed to generate preview' });
  }
});

/**
 * POST /api/books-import/batch/:batchId/apply
 * Apply the import decisions
 */
router.post('/batch/:batchId/apply', async (req, res) => {
  const client = await pool.connect();
  
  try {
    await client.query('BEGIN');
    const batchData = await getBatchWithScope({
      db: client,
      req,
      batchId: req.params.batchId,
      forUpdate: true,
    });
    const batchId = batchData.id;
    const workspaceId = batchData.workspace_id || null;
    const actingUserId = req.user?.id || batchData.user_id || null;

    if (batchData.status === 'completed') {
      await client.query('ROLLBACK');
      return res.status(400).json({ success: false, message: 'Batch already applied' });
    }
    
    const module = batchData.module;
    const stagingTable = module === 'sales' ? 'books_import_staging_sales' : 'books_import_staging_purchases';
    const booksTable = module === 'sales' ? 'books_sales' : 'books_purchases';
    const varcharLimits = await getTableVarcharLimits(client, booksTable);
    const fitValue = (columnName, value) => fitToVarcharLimit(value, columnName, varcharLimits);
    
    await client.query(
      `UPDATE books_import_batches SET status = 'applying', applied_at = NOW() WHERE id = $1`,
      [batchId]
    );
    
    let insertedCount = 0, updatedCount = 0, ignoredCount = 0, flaggedCount = 0;
    
    // Process new records to import
    const newToImport = await client.query(
      `SELECT * FROM ${stagingTable} 
       WHERE batch_id = $1 AND match_category = 'new' AND decision IN ('import', 'pending') AND is_valid = true`,
      [batchId]
    );
    
    for (const row of newToImport.rows) {
      let insertResult;
      
      if (module === 'sales') {
        insertResult = await client.query(
          `INSERT INTO books_sales (
            client_id, financial_year_id, return_period, gstin_id,
            invoice_number, invoice_date, book_date, customer_name, customer_gstin,
            place_of_supply, reverse_charge, applicable_tax_rate_pct, invoice_type,
            note_type, ecommerce_gstin, other_amount, sales_ledger_name, vch_type,
            voucher_reference, invoice_value, taxable_value, igst, cgst, sgst, cess,
            rate, hsn_code, description
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28)
          RETURNING id`,
          [
            batchData.client_id, batchData.financial_year_id, fitValue('return_period', row.computed_return_period), batchData.gstin_id,
            fitValue('invoice_number', row.invoice_number), row.invoice_date, row.book_date, fitValue('customer_name', row.customer_name), fitValue('customer_gstin', row.customer_gstin),
            fitValue('place_of_supply', row.place_of_supply), fitValue('reverse_charge', row.reverse_charge), row.applicable_tax_rate_pct, fitValue('invoice_type', row.invoice_type),
            fitValue('note_type', row.note_type), fitValue('ecommerce_gstin', row.ecommerce_gstin), row.other_amount, fitValue('sales_ledger_name', row.sales_ledger_name), fitValue('vch_type', row.vch_type),
            fitValue('voucher_reference', row.voucher_reference), row.invoice_value, row.taxable_value, row.igst, row.cgst, row.sgst,
            row.cess, row.rate, fitValue('hsn_code', row.hsn_code), row.description
          ]
        );
      } else {
        insertResult = await client.query(
          `INSERT INTO books_purchases (
            client_id, financial_year_id, return_period, gstin_id,
            invoice_number, invoice_date, supplier_name, supplier_gstin,
            book_voucher_number, book_voucher_date, voucher_type, ledger_name,
            expense_category, place_of_supply, reverse_charge, applicable_tax_rate_pct,
            note_type, other_amount, boe_date, boe_number, invoice_value, taxable_value,
            igst, cgst, sgst, cess, rate, hsn_code, description, itc_eligible
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28, $29, $30)
          RETURNING id`,
          [
            batchData.client_id, batchData.financial_year_id, fitValue('return_period', row.computed_return_period), batchData.gstin_id,
            fitValue('invoice_number', row.invoice_number), row.invoice_date, fitValue('supplier_name', row.supplier_name), fitValue('supplier_gstin', row.supplier_gstin),
            fitValue('book_voucher_number', row.book_voucher_number), row.book_voucher_date, fitValue('voucher_type', row.voucher_type), fitValue('ledger_name', row.ledger_name),
            fitValue('expense_category', row.expense_category), fitValue('place_of_supply', row.place_of_supply), fitValue('reverse_charge', row.reverse_charge), row.applicable_tax_rate_pct,
            fitValue('note_type', row.note_type), row.other_amount, row.boe_date, fitValue('boe_number', row.boe_number), row.invoice_value,
            row.taxable_value, row.igst, row.cgst, row.sgst, row.cess, row.rate, row.hsn_code,
            row.description, row.itc_eligible
          ]
        );
      }
      
      await client.query(
        `UPDATE ${stagingTable} SET
          final_status = 'imported',
          final_result_id = $1,
          decision_by = COALESCE(decision_by, $2),
          decision_at = COALESCE(decision_at, NOW())
         WHERE id = $3`,
        [insertResult.rows[0].id, actingUserId, row.id]
      );
      
      insertedCount++;
    }
    
    // Process conflicts with accept_uploaded decision
    const conflictsToUpdate = await client.query(
      `SELECT * FROM ${stagingTable} 
       WHERE batch_id = $1 AND match_category = 'conflict' AND decision = 'accept_uploaded'`,
      [batchId]
    );
    
    for (const row of conflictsToUpdate.rows) {
      const existingSnapshot = await client.query(
        `SELECT to_jsonb(t.*) AS snapshot
         FROM ${booksTable} t
         WHERE t.id = $1
         LIMIT 1`,
        [row.matched_existing_id]
      );
      if (existingSnapshot.rows[0]?.snapshot) {
        await client.query(
          `INSERT INTO books_import_update_snapshots (
             batch_id,
             module,
             target_table,
             target_record_id,
             old_data,
             created_at
           )
           VALUES ($1, $2, $3, $4, $5::jsonb, NOW())
           ON CONFLICT (batch_id, target_table, target_record_id)
           DO NOTHING`,
          [
            batchId,
            module,
            booksTable,
            row.matched_existing_id,
            JSON.stringify(existingSnapshot.rows[0].snapshot),
          ]
        );
      }

      if (module === 'sales') {
        await client.query(
          `UPDATE books_sales SET
            return_period = $1, gstin_id = $2, invoice_number = $3, invoice_date = $4,
            book_date = $5, customer_name = $6, customer_gstin = $7, place_of_supply = $8,
            reverse_charge = $9, applicable_tax_rate_pct = $10, invoice_type = $11,
            note_type = $12, ecommerce_gstin = $13, other_amount = $14, sales_ledger_name = $15,
            vch_type = $16, voucher_reference = $17, invoice_value = $18, taxable_value = $19,
            igst = $20, cgst = $21, sgst = $22, cess = $23, rate = $24, hsn_code = $25,
            description = $26
          WHERE id = $27`,
          [
            fitValue('return_period', row.computed_return_period), batchData.gstin_id, fitValue('invoice_number', row.invoice_number), row.invoice_date,
            row.book_date, fitValue('customer_name', row.customer_name), fitValue('customer_gstin', row.customer_gstin), fitValue('place_of_supply', row.place_of_supply),
            fitValue('reverse_charge', row.reverse_charge), row.applicable_tax_rate_pct, fitValue('invoice_type', row.invoice_type),
            fitValue('note_type', row.note_type), fitValue('ecommerce_gstin', row.ecommerce_gstin), row.other_amount, fitValue('sales_ledger_name', row.sales_ledger_name),
            fitValue('vch_type', row.vch_type), fitValue('voucher_reference', row.voucher_reference), row.invoice_value, row.taxable_value,
            row.igst, row.cgst, row.sgst, row.cess, row.rate, fitValue('hsn_code', row.hsn_code),
            row.description, row.matched_existing_id
          ]
        );
      } else {
        await client.query(
          `UPDATE books_purchases SET
            return_period = $1, gstin_id = $2, invoice_number = $3, invoice_date = $4,
            supplier_name = $5, supplier_gstin = $6, book_voucher_number = $7,
            book_voucher_date = $8, voucher_type = $9, ledger_name = $10,
            expense_category = $11, place_of_supply = $12, reverse_charge = $13,
            applicable_tax_rate_pct = $14, note_type = $15, other_amount = $16,
            boe_date = $17, boe_number = $18, invoice_value = $19, taxable_value = $20,
            igst = $21, cgst = $22, sgst = $23, cess = $24, rate = $25, hsn_code = $26,
            description = $27, itc_eligible = $28
          WHERE id = $29`,
          [
            fitValue('return_period', row.computed_return_period), batchData.gstin_id, fitValue('invoice_number', row.invoice_number), row.invoice_date,
            fitValue('supplier_name', row.supplier_name), fitValue('supplier_gstin', row.supplier_gstin), fitValue('book_voucher_number', row.book_voucher_number),
            row.book_voucher_date, fitValue('voucher_type', row.voucher_type), fitValue('ledger_name', row.ledger_name),
            fitValue('expense_category', row.expense_category), fitValue('place_of_supply', row.place_of_supply), fitValue('reverse_charge', row.reverse_charge),
            row.applicable_tax_rate_pct, fitValue('note_type', row.note_type), row.other_amount,
            row.boe_date, fitValue('boe_number', row.boe_number), row.invoice_value, row.taxable_value,
            row.igst, row.cgst, row.sgst, row.cess, row.rate, row.hsn_code,
            row.description, row.itc_eligible, row.matched_existing_id
          ]
        );
      }
      
      await client.query(
        `UPDATE ${stagingTable} SET
          final_status = 'updated',
          final_result_id = $1,
          decision_by = COALESCE(decision_by, $2),
          decision_at = COALESCE(decision_at, NOW())
         WHERE id = $3`,
        [row.matched_existing_id, actingUserId, row.id]
      );
      
      updatedCount++;
    }
    
    // Mark ignored/rejected/matched
    const toIgnore = await client.query(
      `UPDATE ${stagingTable} SET
         final_status = 'ignored',
         decision_by = COALESCE(decision_by, $2),
         decision_at = COALESCE(decision_at, NOW())
       WHERE batch_id = $1 AND decision IN ('skip', 'keep_existing', 'reject', 'mark_duplicate')
       RETURNING id`,
      [batchId, actingUserId]
    );
    ignoredCount += toIgnore.rowCount;
    
    // Matched records stay as-is
    const matchedIgnored = await client.query(
      `UPDATE ${stagingTable} SET
         final_status = 'ignored',
         decision_by = COALESCE(decision_by, $2),
         decision_at = COALESCE(decision_at, NOW())
       WHERE batch_id = $1 AND match_category = 'matched' AND COALESCE(decision, 'pending') = 'pending'
       RETURNING id`,
      [batchId, actingUserId]
    );
    ignoredCount += matchedIgnored.rowCount;
    
    // Flagged
    const toFlag = await client.query(
      `UPDATE ${stagingTable} SET
         final_status = 'flagged',
         decision_by = COALESCE(decision_by, $2),
         decision_at = COALESCE(decision_at, NOW())
       WHERE batch_id = $1 AND decision = 'hold'
       RETURNING id`,
      [batchId, actingUserId]
    );
    flaggedCount += toFlag.rowCount;

    const missingIgnored = await client.query(
      `UPDATE books_import_missing_items SET
         final_status = 'ignored',
         decision_by = COALESCE(decision_by, $2),
         decision_at = COALESCE(decision_at, NOW())
       WHERE batch_id = $1 AND COALESCE(decision, 'pending') IN ('pending', 'keep')
       RETURNING id`,
      [batchId, actingUserId]
    );
    ignoredCount += missingIgnored.rowCount;

    const missingFlagged = await client.query(
      `UPDATE books_import_missing_items SET
         final_status = 'flagged',
         decision_by = COALESCE(decision_by, $2),
         decision_at = COALESCE(decision_at, NOW())
       WHERE batch_id = $1 AND COALESCE(decision, 'pending') NOT IN ('pending', 'keep')
       RETURNING id`,
      [batchId, actingUserId]
    );
    flaggedCount += missingFlagged.rowCount;

    const confirmedTransfers = await client.query(
      `UPDATE books_import_transfer_items SET
         final_status = 'ignored',
         decision_by = COALESCE(decision_by, $2),
         decision_at = COALESCE(decision_at, NOW())
       WHERE batch_id = $1 AND decision = 'confirm_transfer'
       RETURNING id`,
      [batchId, actingUserId]
    );
    ignoredCount += confirmedTransfers.rowCount;

    const unconfirmedTransfers = await client.query(
      `UPDATE books_import_transfer_items SET
         final_status = 'flagged',
         decision_by = COALESCE(decision_by, $2),
         decision_at = COALESCE(decision_at, NOW())
       WHERE batch_id = $1 AND COALESCE(decision, 'pending') <> 'confirm_transfer'
       RETURNING id`,
      [batchId, actingUserId]
    );
    flaggedCount += unconfirmedTransfers.rowCount;
    
    // Update batch status
    await client.query(
      `UPDATE books_import_batches SET
        status = 'completed',
        completed_at = NOW(),
        inserted_count = $1,
        updated_count = $2,
        ignored_count = $3,
        flagged_count = $4
      WHERE id = $5`,
      [insertedCount, updatedCount, ignoredCount, flaggedCount, batchId]
    );
    
    // Log audit
    await client.query(
      `INSERT INTO books_import_audit_log (batch_id, user_id, client_id, workspace_id, action, metadata)
       VALUES ($1, $2, $3, $4, 'batch_applied', $5)`,
      [
        batchId,
        actingUserId,
        batchData.client_id || null,
        workspaceId,
        JSON.stringify({ insertedCount, updatedCount, ignoredCount, flaggedCount }),
      ]
    );
    
    await client.query('COMMIT');
    
    res.json({
      success: true,
      message: 'Import applied successfully',
      data: {
        inserted: insertedCount,
        updated: updatedCount,
        ignored: ignoredCount,
        flagged: flaggedCount
      }
    });
    
  } catch (error) {
    await client.query('ROLLBACK');
    if (error.status) {
      return res.status(error.status).json({ success: false, message: error.message });
    }
    console.error('Apply error:', error);
    res.status(500).json({ success: false, message: 'Failed to apply import', error: error.message });
  } finally {
    client.release();
  }
});

/**
 * POST /api/books-import/batch/:batchId/rollback
 * Rollback a completed import
 */
router.post('/batch/:batchId/rollback', async (req, res) => {
  const client = await pool.connect();
  
  try {
    await client.query('BEGIN');
    const batchData = await getBatchWithScope({
      db: client,
      req,
      batchId: req.params.batchId,
      forUpdate: true,
    });
    const batchId = batchData.id;
    const workspaceId = batchData.workspace_id || null;
    
    if (batchData.status !== 'completed') {
      await client.query('ROLLBACK');
      return res.status(400).json({ success: false, message: 'Only completed batches can be rolled back' });
    }
    
    const module = batchData.module;
    const stagingTable = module === 'sales' ? 'books_import_staging_sales' : 'books_import_staging_purchases';
    const booksTable = module === 'sales' ? 'books_sales' : 'books_purchases';
    const varcharLimits = await getTableVarcharLimits(client, booksTable);
    const fitValue = (columnName, value) => fitToVarcharLimit(value, columnName, varcharLimits);
    
    // Delete inserted records
    const inserted = await client.query(
      `SELECT final_result_id FROM ${stagingTable} WHERE batch_id = $1 AND final_status = 'imported'`,
      [batchId]
    );
    
    for (const row of inserted.rows) {
      await client.query(`DELETE FROM ${booksTable} WHERE id = $1`, [row.final_result_id]);
    }
    
    // Restore updated records using pre-update snapshots
    const snapshots = await client.query(
      `SELECT target_record_id, old_data
       FROM books_import_update_snapshots
       WHERE batch_id = $1
         AND target_table = $2
       ORDER BY id DESC`,
      [batchId, booksTable]
    );

    for (const snapshot of snapshots.rows) {
      if (!snapshot?.old_data || !snapshot?.target_record_id) continue;
      await client.query(`DELETE FROM ${booksTable} WHERE id = $1`, [snapshot.target_record_id]);
      await client.query(
        `INSERT INTO ${booksTable}
         SELECT (json_populate_record(NULL::${booksTable}, $1::json)).*`,
        [JSON.stringify(snapshot.old_data)]
      );
    }
    
    // Reset staging table
    await client.query(
      `UPDATE ${stagingTable} SET final_status = NULL, final_result_id = NULL WHERE batch_id = $1`,
      [batchId]
    );
    await client.query(`DELETE FROM books_import_update_snapshots WHERE batch_id = $1`, [batchId]);
    
    await client.query(
      `UPDATE books_import_batches SET 
        status = 'staged',
        completed_at = NULL,
        inserted_count = 0,
        updated_count = 0,
        ignored_count = 0,
        flagged_count = 0
      WHERE id = $1`,
      [batchId]
    );
    
    await client.query(
      `INSERT INTO books_import_audit_log (batch_id, user_id, client_id, workspace_id, action, metadata)
       VALUES ($1, $2, $3, $4, 'batch_rollback', $5)`,
      [
        batchId,
        req.user?.id,
        batchData.client_id || null,
        workspaceId,
        JSON.stringify({ rolledBackInserts: inserted.rows.length, restoredUpdates: snapshots.rows.length }),
      ]
    );
    
    await client.query('COMMIT');
    
    res.json({
      success: true,
      message: `Rolled back ${inserted.rows.length} inserted records and restored ${snapshots.rows.length} updated records`
    });
    
  } catch (error) {
    await client.query('ROLLBACK');
    if (error.status) {
      return res.status(error.status).json({ success: false, message: error.message });
    }
    console.error('Rollback error:', error);
    res.status(500).json({ success: false, message: 'Failed to rollback import' });
  } finally {
    client.release();
  }
});

/**
 * DELETE /api/books-import/batch/:batchId
 * Cancel/delete an import batch
 */
router.delete('/batch/:batchId', async (req, res) => {
  try {
    const batch = await getBatchWithScope({ req, batchId: req.params.batchId });
    
    if (batch.status === 'completed') {
      return res.status(400).json({ success: false, message: 'Cannot delete completed batch. Use rollback first.' });
    }
    
    await pool.query(`DELETE FROM books_import_batches WHERE id = $1`, [batch.id]);
    
    res.json({ success: true, message: 'Batch deleted' });
    
  } catch (error) {
    if (error.status) {
      return res.status(error.status).json({ success: false, message: error.message });
    }
    console.error('Delete batch error:', error);
    res.status(500).json({ success: false, message: 'Failed to delete batch' });
  }
});

/**
 * GET /api/books-import/batches
 * List import batches for a client
 */
router.get('/batches', async (req, res) => {
  try {
    const { clientId, financialYearId, module, status, search } = req.query;
    const page = Math.max(1, Number.parseInt(String(req.query.page || '1'), 10) || 1);
    const limit = Math.min(200, Math.max(1, Number.parseInt(String(req.query.limit || '20'), 10) || 20));
    const parsedClientId = toPositiveInt(clientId);

    if (!parsedClientId) {
      return res.status(400).json({ success: false, message: 'clientId is required.' });
    }
    const allowed = await assertClientScopeForRequest({ req, clientId: parsedClientId });
    if (!allowed) {
      return res.status(403).json({ success: false, message: 'Access denied for client scope.' });
    }
    
    let query = `SELECT b.*, u.name as user_name
                 FROM books_import_batches b
                 LEFT JOIN users u ON u.id = b.user_id
                 WHERE 1=1`;
    const params = [];
    
    params.push(parsedClientId);
    query += ` AND b.client_id = $${params.length}`;
    
    if (financialYearId) {
      params.push(financialYearId);
      query += ` AND b.financial_year_id = $${params.length}`;
    }
    
    if (module) {
      params.push(module);
      query += ` AND b.module = $${params.length}`;
    }
    
    if (status) {
      params.push(status);
      query += ` AND b.status = $${params.length}`;
    }
    if (search) {
      params.push(`%${String(search).trim()}%`);
      query += ` AND (
        b.batch_code ILIKE $${params.length}
        OR COALESCE(b.error_message, '') ILIKE $${params.length}
        OR COALESCE(b.original_filename, '') ILIKE $${params.length}
        OR COALESCE(b.stored_filename, '') ILIKE $${params.length}
        OR COALESCE(u.name, '') ILIKE $${params.length}
        OR COALESCE(u.email, '') ILIKE $${params.length}
      )`;
    }

    const countResult = await pool.query(`SELECT COUNT(*)::int AS total FROM (${query}) sq`, params);
    const totalRecords = countResult.rows[0]?.total || 0;
    const offset = (page - 1) * limit;
    
    query += ` ORDER BY b.created_at DESC`;
    params.push(limit);
    const limitPosition = params.length;
    params.push(offset);
    const offsetPosition = params.length;
    query += ` LIMIT $${limitPosition} OFFSET $${offsetPosition}`;
    
    const batches = await pool.query(query, params);
    
    res.json({
      success: true,
      data: {
        rows: batches.rows,
        total: totalRecords,
        paging: {
          page,
          limit,
          totalRecords,
          totalPages: Math.max(1, Math.ceil(totalRecords / limit)),
        },
      },
    });
    
  } catch (error) {
    if (error.status) {
      return res.status(error.status).json({ success: false, message: error.message });
    }
    console.error('List batches error:', error);
    res.status(500).json({ success: false, message: 'Failed to list batches' });
  }
});

/**
 * GET /api/books-import/batch/:batchId/results
 * View final batch outcomes for history review.
 */
router.get('/batch/:batchId/results', async (req, res) => {
  try {
    const batch = await getBatchWithScope({ req, batchId: req.params.batchId });
    const page = Math.max(1, Number.parseInt(String(req.query.page || '1'), 10) || 1);
    const limit = Math.min(500, Math.max(1, Number.parseInt(String(req.query.limit || '50'), 10) || 50));
    const status = String(req.query.status || 'all').trim().toLowerCase();
    const normalizedStatus = BATCH_RESULT_STATUS_VALUES.has(status) ? status : 'all';
    const search = String(req.query.search || '').trim();

    const summary = await getBatchResultSummary(pool, batch);
    const result = await getBatchResultRows(pool, batch, {
      status: normalizedStatus,
      search,
      page,
      limit,
      includePagination: true,
    });

    res.json({
      success: true,
      data: {
        batch: {
          ...batch,
          ...result.sourceInfo,
        },
        records: result.records,
        summary,
        total: result.total || 0,
        page,
        limit,
        totalPages: Math.max(1, Math.ceil((result.total || 0) / limit)),
      },
    });
  } catch (error) {
    if (error.status) {
      return res.status(error.status).json({ success: false, message: error.message });
    }
    console.error('Batch results error:', error);
    res.status(500).json({ success: false, message: 'Failed to load batch import results' });
  }
});

function formatExportJson(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function exportRowValue(row, keys) {
  for (const key of keys) {
    if (row[key] !== null && row[key] !== undefined && row[key] !== '') return row[key];
  }
  return '';
}

function toBatchResultExportRow(row) {
  return {
    'Batch Code': row.batch_code || '',
    Module: row.module || '',
    'How Imported': row.how_imported || '',
    'Source Details': row.source_label || '',
    'Record Scope': row.record_scope || '',
    'Final Status': row.final_status || row.result_status || '',
    'Row Number': row.row_number || '',
    'Staging ID': row.id || '',
    'Books Result ID': row.final_result_id || row.existing_record_id || '',
    'Invoice Number': row.invoice_number || '',
    'Invoice Date': row.invoice_date || '',
    'Book Date': exportRowValue(row, ['book_date', 'book_voucher_date']),
    'Party Name': exportRowValue(row, ['customer_name', 'supplier_name', 'party_name']),
    'Party GSTIN': exportRowValue(row, ['customer_gstin', 'supplier_gstin', 'party_gstin']),
    'Place of Supply': row.place_of_supply || '',
    'Invoice Type': row.invoice_type || '',
    'Note Type': row.note_type || '',
    'Voucher Type': exportRowValue(row, ['vch_type', 'voucher_type']),
    Reference: exportRowValue(row, ['voucher_reference', 'book_voucher_number']),
    'Return Period': row.computed_return_period || '',
    'Invoice Value': row.invoice_value || '',
    'Taxable Value': row.taxable_value || '',
    IGST: row.igst || '',
    CGST: row.cgst || '',
    SGST: row.sgst || '',
    Cess: row.cess || '',
    'Match Category': row.match_category || '',
    'Match Confidence': row.match_confidence || '',
    Decision: row.decision || '',
    Reason: row.decision_reason || '',
    'Updated By': row.decision_by_name || row.decision_by || '',
    'Updated At': row.decision_at || '',
    Valid: row.is_valid === null || row.is_valid === undefined ? '' : row.is_valid,
    'Out of Period': row.is_out_of_period === null || row.is_out_of_period === undefined ? '' : row.is_out_of_period,
    'Duplicate in Upload': row.is_duplicate_in_upload === null || row.is_duplicate_in_upload === undefined ? '' : row.is_duplicate_in_upload,
    'Validation Errors': formatExportJson(row.validation_errors || []),
    'Validation Warnings': formatExportJson(row.validation_warnings || []),
    Differences: formatExportJson(row.differences || []),
    'Existing Record': formatExportJson(row.existing_record || null),
  };
}

/**
 * GET /api/books-import/batch/:batchId/export-results
 * Download imported/updated/ignored/flagged rows from a batch.
 */
router.get('/batch/:batchId/export-results', async (req, res) => {
  try {
    const batch = await getBatchWithScope({ req, batchId: req.params.batchId });
    const status = String(req.query.status || 'all').trim().toLowerCase();
    const normalizedStatus = BATCH_RESULT_STATUS_VALUES.has(status) ? status : 'all';
    const search = String(req.query.search || '').trim();
    const summary = await getBatchResultSummary(pool, batch);
    const result = await getBatchResultRows(pool, batch, {
      status: normalizedStatus,
      search,
      includePagination: false,
    });

    const wb = xlsx.utils.book_new();
    const summaryRows = [
      { Metric: 'Batch Code', Value: batch.batch_code },
      { Metric: 'Module', Value: batch.module },
      { Metric: 'How Imported', Value: result.sourceInfo.how_imported },
      { Metric: 'Source Details', Value: result.sourceInfo.source_label },
      { Metric: 'Status Filter', Value: normalizedStatus },
      { Metric: 'All Rows', Value: summary.all },
      { Metric: 'Imported', Value: summary.imported },
      { Metric: 'Updated', Value: summary.updated },
      { Metric: 'Ignored', Value: summary.ignored },
      { Metric: 'Flagged', Value: summary.flagged },
      { Metric: 'Pending', Value: summary.pending },
    ];
    xlsx.utils.book_append_sheet(wb, xlsx.utils.json_to_sheet(summaryRows), 'Summary');
    xlsx.utils.book_append_sheet(
      wb,
      xlsx.utils.json_to_sheet(result.records.map(toBatchResultExportRow)),
      'Batch Results'
    );
    const buffer = xlsx.write(wb, { type: 'buffer', bookType: 'xlsx' });
    const suffix = normalizedStatus === 'all' ? 'all' : normalizedStatus;

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename=batch_results_${batch.batch_code}_${suffix}.xlsx`);
    res.send(buffer);
  } catch (error) {
    if (error.status) {
      return res.status(error.status).json({ success: false, message: error.message });
    }
    console.error('Export batch results error:', error);
    res.status(500).json({ success: false, message: 'Failed to export batch import results' });
  }
});

/**
 * GET /api/books-import/batch/:batchId/export-conflicts
 * Export conflicts to Excel for offline review
 */
router.get('/batch/:batchId/export-conflicts', async (req, res) => {
  try {
    const batch = await getBatchWithScope({ req, batchId: req.params.batchId });
    const module = batch.module;
    const stagingTable = module === 'sales' ? 'books_import_staging_sales' : 'books_import_staging_purchases';
    
    const conflicts = await pool.query(
      `SELECT s.*, 
        CASE WHEN s.matched_existing_id IS NOT NULL THEN row_to_json(e.*) ELSE NULL END as existing_record
       FROM ${stagingTable} s
       LEFT JOIN ${module === 'sales' ? 'books_sales' : 'books_purchases'} e ON e.id = s.matched_existing_id
       WHERE s.batch_id = $1 AND s.match_category = 'conflict'
       ORDER BY s.row_number`,
      [batch.id]
    );
    
    // Build Excel data
    const exportData = conflicts.rows.map(row => {
      const existing = row.existing_record || {};
      const base = {
        'Row #': row.row_number,
        'Match Confidence': `${row.match_confidence}%`,
        'Decision': row.decision || 'Pending',
        'Invoice Number (Uploaded)': row.invoice_number,
        'Invoice Number (Existing)': existing.invoice_number || '',
      };
      
      if (module === 'sales') {
        return {
          ...base,
          'Customer Name (Uploaded)': row.customer_name,
          'Customer Name (Existing)': existing.customer_name || '',
          'Customer GSTIN (Uploaded)': row.customer_gstin,
          'Customer GSTIN (Existing)': existing.customer_gstin || '',
          'Date (Uploaded)': row.book_date || row.invoice_date,
          'Date (Existing)': existing.book_date || existing.invoice_date || '',
          'Taxable (Uploaded)': row.taxable_value,
          'Taxable (Existing)': existing.taxable_value || '',
          'Taxable Variance': row.variance_taxable,
          'IGST (Uploaded)': row.igst,
          'IGST (Existing)': existing.igst || '',
          'CGST (Uploaded)': row.cgst,
          'CGST (Existing)': existing.cgst || '',
          'SGST (Uploaded)': row.sgst,
          'SGST (Existing)': existing.sgst || '',
          'Total Variance': row.variance_total,
          'Differences': JSON.stringify(row.differences)
        };
      } else {
        return {
          ...base,
          'Supplier Name (Uploaded)': row.supplier_name,
          'Supplier Name (Existing)': existing.supplier_name || '',
          'Supplier GSTIN (Uploaded)': row.supplier_gstin,
          'Supplier GSTIN (Existing)': existing.supplier_gstin || '',
          'Date (Uploaded)': row.book_voucher_date || row.invoice_date,
          'Date (Existing)': existing.book_voucher_date || existing.invoice_date || '',
          'Taxable (Uploaded)': row.taxable_value,
          'Taxable (Existing)': existing.taxable_value || '',
          'Taxable Variance': row.variance_taxable,
          'IGST (Uploaded)': row.igst,
          'IGST (Existing)': existing.igst || '',
          'CGST (Uploaded)': row.cgst,
          'CGST (Existing)': existing.cgst || '',
          'SGST (Uploaded)': row.sgst,
          'SGST (Existing)': existing.sgst || '',
          'Total Variance': row.variance_total,
          'ITC Eligible': row.itc_eligible ? 'Yes' : 'No',
          'Differences': JSON.stringify(row.differences)
        };
      }
    });
    
    const ws = xlsx.utils.json_to_sheet(exportData);
    const wb = xlsx.utils.book_new();
    xlsx.utils.book_append_sheet(wb, ws, 'Conflicts');
    
    const buffer = xlsx.write(wb, { type: 'buffer', bookType: 'xlsx' });
    
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename=conflicts_${batch.batch_code}.xlsx`);
    res.send(buffer);
    
  } catch (error) {
    if (error.status) {
      return res.status(error.status).json({ success: false, message: error.message });
    }
    console.error('Export conflicts error:', error);
    res.status(500).json({ success: false, message: 'Failed to export conflicts' });
  }
});

router.get('/batch/:batchId/export-errors', async (req, res) => {
  try {
    const batch = await getBatchWithScope({ req, batchId: req.params.batchId });
    const module = batch.module;
    const stagingTable = module === 'sales' ? 'books_import_staging_sales' : 'books_import_staging_purchases';

    const issues = await pool.query(
      `SELECT
         s.row_number,
         s.match_category,
         s.invoice_number,
         s.invoice_date,
         ${module === 'sales' ? 's.customer_name AS party_name, s.customer_gstin AS party_gstin' : 's.supplier_name AS party_name, s.supplier_gstin AS party_gstin'},
         s.taxable_value,
         s.igst,
         s.cgst,
         s.sgst,
         s.cess,
         s.invoice_value,
         s.computed_return_period,
         s.is_valid,
         s.is_out_of_period,
         s.is_duplicate_in_upload,
         s.validation_errors,
         s.validation_warnings,
         s.decision,
         s.decision_reason,
         s.match_confidence
       FROM ${stagingTable} s
       WHERE s.batch_id = $1
         AND (
           s.is_valid = FALSE
           OR s.is_out_of_period = TRUE
           OR s.is_duplicate_in_upload = TRUE
           OR jsonb_array_length(COALESCE(s.validation_errors, '[]'::jsonb)) > 0
           OR jsonb_array_length(COALESCE(s.validation_warnings, '[]'::jsonb)) > 0
         )
       ORDER BY s.row_number`,
      [batch.id]
    );

    const rows = issues.rows.map((row) => ({
      row_number: row.row_number,
      match_category: row.match_category,
      invoice_number: row.invoice_number,
      invoice_date: row.invoice_date,
      party_name: row.party_name,
      party_gstin: row.party_gstin,
      taxable_value: row.taxable_value,
      igst: row.igst,
      cgst: row.cgst,
      sgst: row.sgst,
      cess: row.cess,
      invoice_value: row.invoice_value,
      computed_return_period: row.computed_return_period,
      is_valid: row.is_valid,
      is_out_of_period: row.is_out_of_period,
      is_duplicate_in_upload: row.is_duplicate_in_upload,
      validation_errors: JSON.stringify(row.validation_errors || []),
      validation_warnings: JSON.stringify(row.validation_warnings || []),
      decision: row.decision || 'pending',
      decision_reason: row.decision_reason || '',
      match_confidence: row.match_confidence,
    }));

    const ws = xlsx.utils.json_to_sheet(rows);
    const wb = xlsx.utils.book_new();
    xlsx.utils.book_append_sheet(wb, ws, 'Import Issues');
    const buffer = xlsx.write(wb, { type: 'buffer', bookType: 'xlsx' });

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename=import_issues_${batch.batch_code}.xlsx`);
    res.send(buffer);
  } catch (error) {
    if (error.status) {
      return res.status(error.status).json({ success: false, message: error.message });
    }
    console.error('Export errors error:', error);
    res.status(500).json({ success: false, message: 'Failed to export import issues' });
  }
});

// ======== TEMPLATE DOWNLOAD WITH DROPDOWNS ========

// Helper: 1-based column index → Excel letter (1→A, 26→Z, 27→AA …)
const colToLetter = (col) => {
  let letter = '';
  while (col > 0) {
    const rem = (col - 1) % 26;
    letter = String.fromCharCode(65 + rem) + letter;
    col = Math.floor((col - 1) / 26);
  }
  return letter;
};

// GET /template/:module  – returns an .xlsx with styled headers + dropdown validations
router.get('/template/:module', async (req, res) => {
  const { module } = req.params;
  if (!['sales', 'purchases'].includes(module)) {
    return res.status(400).json({ success: false, message: 'Module must be sales or purchases' });
  }

  try {
    // ── Dropdown list data ────────────────────────────────────────────────
    const invoiceTypesSales = [
      'Regular B2B', 'SEZ with payment', 'SEZ without payment',
      'Deemed Exports', 'Exports with payment', 'Exports without payment',
      'B2C (Large)', 'B2C (Small)', 'Reverse Charge B2B',
    ];
    const placeOfSupply = [
      '01 - Jammu & Kashmir', '02 - Himachal Pradesh', '03 - Punjab', '04 - Chandigarh',
      '05 - Uttarakhand', '06 - Haryana', '07 - Delhi', '08 - Rajasthan',
      '09 - Uttar Pradesh', '10 - Bihar', '11 - Sikkim', '12 - Arunachal Pradesh',
      '13 - Nagaland', '14 - Manipur', '15 - Mizoram', '16 - Tripura',
      '17 - Meghalaya', '18 - Assam', '19 - West Bengal', '20 - Jharkhand',
      '21 - Odisha', '22 - Chhattisgarh', '23 - Madhya Pradesh', '24 - Gujarat',
      '26 - Dadra & Nagar Haveli and Daman & Diu', '27 - Maharashtra',
      '28 - Andhra Pradesh', '29 - Karnataka', '30 - Goa', '31 - Lakshadweep',
      '32 - Kerala', '33 - Tamil Nadu', '34 - Puducherry',
      '35 - Andaman & Nicobar Islands', '36 - Telangana', '37 - Andhra Pradesh (New)',
      '38 - Ladakh', '97 - Other Territory', '96 - Other Country',
    ];
    const reverseCharge  = ['Y', 'N'];
    const noteTypes      = ['Invoice', 'Debit Note', 'Credit Note'];
    const itcEligible    = ['Yes', 'No'];
    const itcClassification = ['Inputs', 'Capital Goods', 'Input Services', 'Ineligible'];

    // ── ExcelJS workbook ──────────────────────────────────────────────────
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'GST Reco Tool';
    workbook.created = new Date();

    // Hidden sheet that holds list values for data validations
    const listsSheet = workbook.addWorksheet('_Lists');
    listsSheet.state = 'veryHidden';
    const allLists = [invoiceTypesSales, placeOfSupply, reverseCharge, noteTypes, itcEligible, itcClassification];
    const maxLen = Math.max(...allLists.map(l => l.length));
    for (let i = 0; i < maxLen; i++) {
      allLists.forEach((list, colIdx) => {
        if (list[i] !== undefined) listsSheet.getCell(i + 1, colIdx + 1).value = list[i];
      });
    }

    // ── Column definitions ────────────────────────────────────────────────
    // listCol: column letter in _Lists sheet, listLen: number of items
    const salesColumns = [
      { key: 'invoice_number',          width: 22 },
      { key: 'invoice_date',            width: 15 },
      { key: 'customer_gstin',          width: 20 },
      { key: 'customer_name',           width: 32 },
      { key: 'invoice_type',            width: 24, dropdown: true, listCol: 'A', listLen: invoiceTypesSales.length },
      { key: 'place_of_supply',         width: 34, dropdown: true, listCol: 'B', listLen: placeOfSupply.length },
      { key: 'reverse_charge',          width: 16, dropdown: true, listCol: 'C', listLen: reverseCharge.length },
      { key: 'applicable_tax_rate_pct', width: 22 },
      { key: 'taxable_value',           width: 16 },
      { key: 'igst',                    width: 12 },
      { key: 'cgst',                    width: 12 },
      { key: 'sgst',                    width: 12 },
      { key: 'cess',                    width: 12 },
      { key: 'invoice_value',           width: 16 },
      { key: 'note_type',               width: 16, dropdown: true, listCol: 'D', listLen: noteTypes.length },
      { key: 'original_invoice_number', width: 24 },
      { key: 'original_invoice_date',   width: 22 },
      { key: 'ecommerce_gstin',         width: 20 },
      { key: 'sales_ledger_name',       width: 22 },
      { key: 'voucher_reference',       width: 20 },
      { key: 'voucher_type',            width: 18 },
      { key: 'remarks',                 width: 30 },
    ];
    const purchaseColumns = [
      { key: 'invoice_number',          width: 22 },
      { key: 'invoice_date',            width: 15 },
      { key: 'supplier_gstin',          width: 20 },
      { key: 'supplier_name',           width: 32 },
      { key: 'invoice_type',            width: 16 },
      { key: 'place_of_supply',         width: 34, dropdown: true, listCol: 'B', listLen: placeOfSupply.length },
      { key: 'reverse_charge',          width: 16, dropdown: true, listCol: 'C', listLen: reverseCharge.length },
      { key: 'applicable_tax_rate_pct', width: 22 },
      { key: 'taxable_value',           width: 16 },
      { key: 'igst',                    width: 12 },
      { key: 'cgst',                    width: 12 },
      { key: 'sgst',                    width: 12 },
      { key: 'cess',                    width: 12 },
      { key: 'invoice_value',           width: 16 },
      { key: 'note_type',               width: 16, dropdown: true, listCol: 'D', listLen: noteTypes.length },
      { key: 'original_invoice_number', width: 24 },
      { key: 'original_invoice_date',   width: 22 },
      { key: 'itc_eligible',            width: 14, dropdown: true, listCol: 'E', listLen: itcEligible.length },
      { key: 'itc_classification',      width: 22, dropdown: true, listCol: 'F', listLen: itcClassification.length },
      { key: 'purchase_ledger_name',    width: 22 },
      { key: 'voucher_reference',       width: 20 },
      { key: 'voucher_type',            width: 18 },
      { key: 'remarks',                 width: 30 },
    ];
    const columns = module === 'sales' ? salesColumns : purchaseColumns;

    // ── Main sheet ────────────────────────────────────────────────────────
    const sheetName = module === 'sales' ? 'Sales' : 'Purchases';
    const sheet = workbook.addWorksheet(sheetName);
    sheet.columns = columns.map(c => ({ key: c.key, width: c.width }));

    // Header row
    const HEADER_BG   = 'FF37474F'; // dark slate for regular columns
    const DROPDOWN_BG = 'FF6A1B9A'; // deep purple for dropdown columns
    const headerRow = sheet.getRow(1);
    columns.forEach((col, i) => {
      const cell = headerRow.getCell(i + 1);
      cell.value = col.key;
      cell.font  = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
      cell.fill  = { type: 'pattern', pattern: 'solid', fgColor: { argb: col.dropdown ? DROPDOWN_BG : HEADER_BG } };
      cell.alignment = { horizontal: 'center', vertical: 'middle' };
      cell.border = { bottom: { style: 'thin', color: { argb: 'FFFFFFFF' } } };
    });
    headerRow.height = 24;

    // Freeze header
    sheet.views = [{ state: 'frozen', ySplit: 1 }];

    // Sample data row
    const sampleData = module === 'sales' ? {
      invoice_number: 'INV-001', invoice_date: '2025-04-01',
      customer_gstin: '29AABCT1332L1ZV', customer_name: 'Sample Customer Pvt Ltd',
      invoice_type: 'Regular B2B', place_of_supply: '29 - Karnataka',
      reverse_charge: 'N', applicable_tax_rate_pct: '',
      taxable_value: 100000, igst: 0, cgst: 9000, sgst: 9000, cess: 0, invoice_value: 118000,
      note_type: 'Invoice', original_invoice_number: '', original_invoice_date: '',
      ecommerce_gstin: '', sales_ledger_name: 'Sales', voucher_reference: '', voucher_type: 'Sales', remarks: '',
    } : {
      invoice_number: 'BILL-001', invoice_date: '2025-04-01',
      supplier_gstin: '27AABCT1332L1ZV', supplier_name: 'Sample Supplier Pvt Ltd',
      invoice_type: 'B2B', place_of_supply: '27 - Maharashtra',
      reverse_charge: 'N', applicable_tax_rate_pct: '',
      taxable_value: 100000, igst: 0, cgst: 9000, sgst: 9000, cess: 0, invoice_value: 118000,
      note_type: 'Invoice', original_invoice_number: '', original_invoice_date: '',
      itc_eligible: 'Yes', itc_classification: 'Inputs',
      purchase_ledger_name: 'Purchases', voucher_reference: '', voucher_type: 'Purchase', remarks: '',
    };
    const sampleRow = sheet.getRow(2);
    columns.forEach((col, i) => {
      const cell = sampleRow.getCell(i + 1);
      cell.value = sampleData[col.key] !== undefined ? sampleData[col.key] : '';
      cell.fill  = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF3E5F5' } };
      cell.font  = { color: { argb: 'FF757575' }, italic: true, size: 10 };
    });
    sampleRow.height = 18;

    // Hint row
    const hintRow = sheet.getRow(3);
    const hintCell = hintRow.getCell(1);
    hintCell.value = '← Delete this sample row before uploading. Purple columns have dropdowns — click the cell to see the list.';
    hintCell.font  = { italic: true, color: { argb: 'FFBDBDBD' }, size: 9 };
    sheet.mergeCells(`A3:${colToLetter(columns.length)}3`);
    hintRow.height = 15;

    // ── Data validations (rows 2-1000) ────────────────────────────────────
    columns.forEach((col, i) => {
      if (!col.dropdown) return;
      const letter = colToLetter(i + 1);
      sheet.dataValidations.add(`${letter}2:${letter}1000`, {
        type: 'list',
        allowBlank: true,
        formulae: [`=_Lists!$${col.listCol}$1:$${col.listCol}$${col.listLen}`],
        showErrorMessage: true,
        errorStyle: 'information',
        errorTitle: 'Select a valid value',
        error: `Please select a value from the dropdown list for "${col.key}".`,
      });
    });

    // ── Stream response ───────────────────────────────────────────────────
    const buffer = await workbook.xlsx.writeBuffer();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="books_${module}_template.xlsx"`);
    res.setHeader('Content-Length', buffer.length);
    res.status(200).send(Buffer.from(buffer));
  } catch (err) {
    console.error('Template generation error:', err);
    res.status(500).json({ success: false, message: 'Failed to generate template' });
  }
});

module.exports = router;

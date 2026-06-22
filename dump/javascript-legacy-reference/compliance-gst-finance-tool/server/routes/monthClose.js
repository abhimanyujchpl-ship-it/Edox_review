const express = require('express');
const XLSX = require('xlsx');
const pool = require('../config/database');
const authMiddleware = require('../middleware/auth');
const { enforceClientAccess } = require('../middleware/clientAccess');

const router = express.Router();
router.use(authMiddleware);
router.use(enforceClientAccess());

const REGISTRATION_TYPES = new Set(['regular', 'qrmp', 'composition', 'isd', 'tds_tcs']);
const FILING_FREQUENCIES = new Set(['monthly', 'quarterly']);
const GSTR1A_STATUSES = new Set(['NOT_REVIEWED', 'NOT_REQUIRED', 'REQUIRED', 'IN_PROGRESS', 'COMPLETED']);
const APPROVAL_STATUSES = new Set(['DRAFT', 'APPROVED', 'REOPENED']);
const PMT06_STATUSES = new Set(['NOT_REQUIRED', 'PENDING', 'PREPARED', 'PAID', 'FAILED']);
const RETURN_PERIOD_PATTERN = /^\d{6}$/;
const RECON_TOLERANCE = 1;

const DATA_SOURCES = [
  { key: 'gstr1', label: 'GSTR-1', table: 'gstr1_data', sumSql: 'COALESCE(SUM(taxable_value), 0)::numeric' },
  { key: 'einvoice', label: 'E-Invoice', table: 'e_invoice_data', sumSql: 'COALESCE(SUM(taxable_value), 0)::numeric' },
  { key: 'gstr2b', label: 'GSTR-2B / IMS', table: 'gstr2b_data', sumSql: 'COALESCE(SUM(taxable_value), 0)::numeric' },
  { key: 'booksSales', label: 'Books Sales', table: 'books_sales', sumSql: 'COALESCE(SUM(taxable_value), 0)::numeric' },
  { key: 'booksPurchases', label: 'Books Purchases', table: 'books_purchases', sumSql: 'COALESCE(SUM(taxable_value), 0)::numeric' },
  { key: 'gstr3b', label: 'GSTR-3B', table: 'gstr3b_data', sumSql: '0::numeric' },
];

const SOURCE_GROUPS = [
  { key: 'gstr1', label: 'GSTR-1', dataKey: 'gstr1', uploadTypes: ['gstr1'] },
  { key: 'gstr2b', label: 'GSTR-2B / IMS', dataKey: 'gstr2b', uploadTypes: ['gstr2b', 'ims'] },
  { key: 'sales', label: 'Books Sales', dataKey: 'booksSales', uploadTypes: ['books_sales', 'books_sales_import'] },
  { key: 'purchases', label: 'Books Purchases', dataKey: 'booksPurchases', uploadTypes: ['books_purchases', 'books_purchases_import'] },
  { key: 'gstr3b', label: 'GSTR-3B', dataKey: 'gstr3b', uploadTypes: ['gstr3b'] },
];

const TAG_STREAMS = [
  {
    key: 'sales_gstr1_books',
    label: 'Sales vs GSTR-1',
    tagTable: 'gstr1_books_tags',
    sourceTable: 'gstr1_data',
    sourceId: 'gstr1_id',
    sourceCountKey: 'gstr1',
    bookCountKey: 'booksSales',
    docSql: "COALESCE(s.invoice_number, CONCAT('GSTR1-', s.id::text))",
  },
  {
    key: 'sales_einvoice_books',
    label: 'Sales vs E-Invoice',
    tagTable: 'einvoice_books_tags',
    sourceTable: 'e_invoice_data',
    sourceId: 'einvoice_id',
    sourceCountKey: 'einvoice',
    bookCountKey: 'booksSales',
    docSql: "COALESCE(s.invoice_number, CONCAT('EINV-', s.id::text))",
  },
  {
    key: 'purchases_2b_books',
    label: 'Books ITC vs 2B',
    tagTable: 'gstr2b_purchases_tags',
    sourceTable: 'gstr2b_data',
    sourceId: 'gstr2b_id',
    sourceCountKey: 'gstr2b',
    bookCountKey: 'booksPurchases',
    docSql: "COALESCE(s.invoice_number, s.note_number, s.boe_number, CONCAT('2B-', s.id::text))",
  },
];

function toPositiveInt(value) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function toNumber(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function normalizeReturnPeriod(value) {
  const text = String(value || '').trim();
  return RETURN_PERIOD_PATTERN.test(text) ? text : null;
}

function normalizeEnum(value, allowed, fallback) {
  const normalized = String(value || '').trim().toUpperCase();
  return allowed.has(normalized) ? normalized : fallback;
}

function normalizeLowerEnum(value, allowed, fallback) {
  const normalized = String(value || '').trim().toLowerCase();
  return allowed.has(normalized) ? normalized : fallback;
}

function formatPeriod(value) {
  const period = normalizeReturnPeriod(value);
  if (!period) return String(value || '-');
  const month = Number(period.slice(0, 2));
  const year = period.slice(2);
  const names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${names[month - 1] || period.slice(0, 2)} ${year}`;
}

function getQuarterPosition(returnPeriod) {
  const month = Number(String(returnPeriod).slice(0, 2));
  if ([4, 7, 10, 1].includes(month)) return 1;
  if ([5, 8, 11, 2].includes(month)) return 2;
  if ([6, 9, 12, 3].includes(month)) return 3;
  return null;
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function profileFromRow(row = {}) {
  return {
    id: row.id || null,
    clientId: row.client_id || null,
    registrationType: row.registration_type || 'regular',
    filingFrequency: row.filing_frequency || 'monthly',
    qrmpEnabled: Boolean(row.qrmp_enabled),
    iffEnabled: Boolean(row.iff_enabled),
    iffMonths: asArray(row.iff_months).map((value) => Number(value)).filter((value) => [1, 2].includes(value)),
    pmt06Required: Boolean(row.pmt06_required),
    notes: row.notes || '',
    updatedAt: row.updated_at || null,
  };
}

function statusFromRow(row = {}) {
  return {
    id: row.id || null,
    gstr1aStatus: row.gstr1a_status || 'NOT_REVIEWED',
    gstr1aNotes: row.gstr1a_notes || '',
    gstr1aRequiredOverride:
      typeof row.gstr1a_required_override === 'boolean' ? row.gstr1a_required_override : null,
    approvalStatus: row.approval_status || 'DRAFT',
    approvedBy: row.approved_by || null,
    approvedAt: row.approved_at || null,
    approvalNotes: row.approval_notes || '',
    isFrozen: Boolean(row.is_frozen),
    frozenBy: row.frozen_by || null,
    frozenAt: row.frozen_at || null,
    freezeNotes: row.freeze_notes || '',
    updatedAt: row.updated_at || null,
  };
}

function pmt06FromRow(row = {}) {
  return {
    id: row.id || null,
    challanStatus: row.challan_status || 'PENDING',
    challanDate: row.challan_date || null,
    challanRef: row.challan_ref || '',
    amount: toNumber(row.amount),
    notes: row.notes || '',
    updatedAt: row.updated_at || null,
  };
}

let schemaPromise = null;

async function ensureMonthCloseSchema() {
  if (!schemaPromise) {
    schemaPromise = (async () => {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS gst_client_compliance_profiles (
          id SERIAL PRIMARY KEY,
          client_id INTEGER NOT NULL UNIQUE REFERENCES clients(id) ON DELETE CASCADE,
          registration_type VARCHAR(32) NOT NULL DEFAULT 'regular',
          filing_frequency VARCHAR(16) NOT NULL DEFAULT 'monthly',
          qrmp_enabled BOOLEAN NOT NULL DEFAULT false,
          iff_enabled BOOLEAN NOT NULL DEFAULT false,
          iff_months INTEGER[] NOT NULL DEFAULT ARRAY[1, 2]::INTEGER[],
          pmt06_required BOOLEAN NOT NULL DEFAULT false,
          notes TEXT,
          created_by INTEGER REFERENCES users(id),
          updated_by INTEGER REFERENCES users(id),
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
      `);
      await pool.query(`ALTER TABLE IF EXISTS gst_client_compliance_profiles ADD COLUMN IF NOT EXISTS registration_type VARCHAR(32) NOT NULL DEFAULT 'regular'`);
      await pool.query(`ALTER TABLE IF EXISTS gst_client_compliance_profiles ADD COLUMN IF NOT EXISTS filing_frequency VARCHAR(16) NOT NULL DEFAULT 'monthly'`);
      await pool.query(`ALTER TABLE IF EXISTS gst_client_compliance_profiles ADD COLUMN IF NOT EXISTS qrmp_enabled BOOLEAN NOT NULL DEFAULT false`);
      await pool.query(`ALTER TABLE IF EXISTS gst_client_compliance_profiles ADD COLUMN IF NOT EXISTS iff_enabled BOOLEAN NOT NULL DEFAULT false`);
      await pool.query(`ALTER TABLE IF EXISTS gst_client_compliance_profiles ADD COLUMN IF NOT EXISTS iff_months INTEGER[] NOT NULL DEFAULT ARRAY[1, 2]::INTEGER[]`);
      await pool.query(`ALTER TABLE IF EXISTS gst_client_compliance_profiles ADD COLUMN IF NOT EXISTS pmt06_required BOOLEAN NOT NULL DEFAULT false`);
      await pool.query(`
        CREATE TABLE IF NOT EXISTS gst_month_close_status (
          id SERIAL PRIMARY KEY,
          client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
          financial_year_id INTEGER NOT NULL REFERENCES financial_years(id) ON DELETE CASCADE,
          return_period VARCHAR(10) NOT NULL,
          gstr1a_status VARCHAR(32) NOT NULL DEFAULT 'NOT_REVIEWED',
          gstr1a_notes TEXT,
          gstr1a_required_override BOOLEAN,
          approval_status VARCHAR(32) NOT NULL DEFAULT 'DRAFT',
          approved_by INTEGER REFERENCES users(id),
          approved_at TIMESTAMP,
          approval_notes TEXT,
          is_frozen BOOLEAN NOT NULL DEFAULT false,
          frozen_by INTEGER REFERENCES users(id),
          frozen_at TIMESTAMP,
          freeze_notes TEXT,
          updated_by INTEGER REFERENCES users(id),
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          UNIQUE(client_id, financial_year_id, return_period)
        )
      `);
      await pool.query(`CREATE INDEX IF NOT EXISTS idx_gst_month_close_scope ON gst_month_close_status(client_id, financial_year_id, return_period)`);
      await pool.query(`
        CREATE TABLE IF NOT EXISTS gst_pmt06_challans (
          id SERIAL PRIMARY KEY,
          client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
          financial_year_id INTEGER NOT NULL REFERENCES financial_years(id) ON DELETE CASCADE,
          return_period VARCHAR(10) NOT NULL,
          challan_status VARCHAR(32) NOT NULL DEFAULT 'PENDING',
          challan_date DATE,
          challan_ref VARCHAR(80),
          amount DECIMAL(15, 2) NOT NULL DEFAULT 0,
          notes TEXT,
          created_by INTEGER REFERENCES users(id),
          updated_by INTEGER REFERENCES users(id),
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          UNIQUE(client_id, financial_year_id, return_period)
        )
      `);
      await pool.query(`CREATE INDEX IF NOT EXISTS idx_gst_pmt06_scope ON gst_pmt06_challans(client_id, financial_year_id, return_period)`);
      await pool.query(`
        CREATE TABLE IF NOT EXISTS gst_month_close_events (
          id SERIAL PRIMARY KEY,
          client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
          financial_year_id INTEGER REFERENCES financial_years(id) ON DELETE SET NULL,
          return_period VARCHAR(10),
          event_type VARCHAR(64) NOT NULL,
          severity VARCHAR(16) NOT NULL DEFAULT 'info',
          details JSONB,
          created_by INTEGER REFERENCES users(id),
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
      `);
      await pool.query(`CREATE INDEX IF NOT EXISTS idx_gst_month_close_events_scope ON gst_month_close_events(client_id, financial_year_id, return_period, created_at DESC)`);
    })();
  }

  try {
    await schemaPromise;
  } catch (error) {
    schemaPromise = null;
    throw error;
  }
}

async function logMonthCloseEvent(db, { clientId, financialYearId, returnPeriod, eventType, severity = 'info', details = {}, actorId = null }) {
  try {
    await db.query(
      `INSERT INTO gst_month_close_events (
         client_id, financial_year_id, return_period, event_type, severity, details, created_by
       ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)`,
      [clientId, financialYearId, returnPeriod, eventType, severity, JSON.stringify(details || {}), actorId]
    );
  } catch (error) {
    console.error('Month close event log error:', error.message);
  }

  try {
    await db.query(
      `INSERT INTO gst_activity_log (
         client_id, financial_year_id, module_key, action_type, severity, entity_type, entity_ids, details, created_by
       ) VALUES ($1, $2, 'month_close', $3, $4, 'return_period', $5::jsonb, $6::jsonb, $7)`,
      [
        clientId,
        financialYearId,
        eventType,
        severity,
        JSON.stringify([returnPeriod]),
        JSON.stringify(details || {}),
        actorId,
      ]
    );
  } catch (error) {
    console.error('Month close activity log error:', error.message);
  }
}

async function getProfile(clientId) {
  const result = await pool.query(
    `SELECT * FROM gst_client_compliance_profiles WHERE client_id = $1 LIMIT 1`,
    [clientId]
  );
  return profileFromRow(result.rows[0] || {});
}

async function getOrCreateStatus(clientId, financialYearId, returnPeriod) {
  await pool.query(
    `INSERT INTO gst_month_close_status (client_id, financial_year_id, return_period)
     VALUES ($1, $2, $3)
     ON CONFLICT (client_id, financial_year_id, return_period) DO NOTHING`,
    [clientId, financialYearId, returnPeriod]
  );

  const result = await pool.query(
    `SELECT * FROM gst_month_close_status
     WHERE client_id = $1 AND financial_year_id = $2 AND return_period = $3
     LIMIT 1`,
    [clientId, financialYearId, returnPeriod]
  );
  return statusFromRow(result.rows[0] || {});
}

async function getPmt06(clientId, financialYearId, returnPeriod) {
  const result = await pool.query(
    `SELECT * FROM gst_pmt06_challans
     WHERE client_id = $1 AND financial_year_id = $2 AND return_period = $3
     LIMIT 1`,
    [clientId, financialYearId, returnPeriod]
  );
  return pmt06FromRow(result.rows[0] || {});
}

async function queryDataCounts(clientId, financialYearId, returnPeriod) {
  const output = {};
  for (const source of DATA_SOURCES) {
    try {
      const result = await pool.query(
        `SELECT COUNT(*)::int AS count, ${source.sumSql} AS taxable_value
         FROM ${source.table}
         WHERE client_id = $1
           AND financial_year_id = $2
           AND return_period = $3`,
        [clientId, financialYearId, returnPeriod]
      );
      output[source.key] = {
        label: source.label,
        count: result.rows[0]?.count || 0,
        taxableValue: toNumber(result.rows[0]?.taxable_value),
      };
    } catch (error) {
      output[source.key] = {
        label: source.label,
        count: 0,
        taxableValue: 0,
        unavailable: true,
      };
    }
  }
  return output;
}

async function queryUploads(clientId, financialYearId, returnPeriod) {
  const rowsResult = await pool.query(
    `SELECT
       id,
       upload_type,
       file_name,
       original_filename,
       file_type,
       status,
       error_message,
       records_processed,
       records_success,
       records_failed,
       return_period,
       is_overwrite,
       created_at
     FROM uploads
     WHERE client_id = $1
       AND (financial_year_id = $2 OR financial_year_id IS NULL)
       AND COALESCE(return_period, $3) = $3
     ORDER BY created_at DESC, id DESC
     LIMIT 100`,
    [clientId, financialYearId, returnPeriod]
  );

  const summaryResult = await pool.query(
    `SELECT
       upload_type,
       status,
       COUNT(*)::int AS count,
       COALESCE(SUM(records_success), 0)::int AS records_success,
       COALESCE(SUM(records_failed), 0)::int AS records_failed
     FROM uploads
     WHERE client_id = $1
       AND (financial_year_id = $2 OR financial_year_id IS NULL)
       AND COALESCE(return_period, $3) = $3
     GROUP BY upload_type, status
     ORDER BY upload_type, status`,
    [clientId, financialYearId, returnPeriod]
  );

  const duplicatesResult = await pool.query(
    `SELECT
       LOWER(COALESCE(NULLIF(original_filename, ''), file_name)) AS filename,
       upload_type,
       COUNT(*)::int AS count,
       array_agg(id ORDER BY created_at DESC) AS upload_ids,
       MAX(created_at) AS latest_upload_at
     FROM uploads
     WHERE client_id = $1
       AND (financial_year_id = $2 OR financial_year_id IS NULL)
       AND COALESCE(return_period, $3) = $3
     GROUP BY LOWER(COALESCE(NULLIF(original_filename, ''), file_name)), upload_type
     HAVING COUNT(*) > 1
     ORDER BY latest_upload_at DESC
     LIMIT 50`,
    [clientId, financialYearId, returnPeriod]
  );

  return {
    rows: rowsResult.rows || [],
    summary: summaryResult.rows || [],
    duplicates: duplicatesResult.rows || [],
  };
}

function buildUploadHealth(uploads, dataCounts) {
  const uploadRows = uploads.rows || [];
  const successfulTypes = new Set(
    uploadRows
      .filter((row) => ['completed', 'success', 'processed'].includes(String(row.status || '').toLowerCase()))
      .map((row) => String(row.upload_type || '').toLowerCase())
  );

  const failedUploads = uploadRows.filter((row) =>
    ['failed', 'error', 'validation_failed', 'rollback_requested'].includes(String(row.status || '').toLowerCase())
  );

  const missingPeriods = SOURCE_GROUPS.filter((source) => {
    const count = dataCounts[source.dataKey]?.count || 0;
    const hasUpload = source.uploadTypes.some((type) => successfulTypes.has(type));
    return count === 0 && !hasUpload;
  }).map((source) => ({
    key: source.key,
    label: source.label,
    dataKey: source.dataKey,
    uploadTypes: source.uploadTypes,
  }));

  const completenessTotal = SOURCE_GROUPS.length;
  const completenessReady = SOURCE_GROUPS.filter((source) => (dataCounts[source.dataKey]?.count || 0) > 0).length;

  return {
    failedUploads,
    duplicateUploads: uploads.duplicates || [],
    missingPeriods,
    completeness: {
      ready: completenessReady,
      total: completenessTotal,
      percent: completenessTotal ? Math.round((completenessReady / completenessTotal) * 100) : 0,
    },
  };
}

async function queryTagSummary(stream, clientId, financialYearId, returnPeriod, dataCounts) {
  try {
    const summaryResult = await pool.query(
      `SELECT
         COUNT(*)::int AS total,
         COUNT(*) FILTER (WHERE LOWER(t.match_type) = 'exact')::int AS exact,
         COUNT(*) FILTER (WHERE LOWER(t.match_type) IN ('partial', 'fuzzy'))::int AS fuzzy,
         COUNT(*) FILTER (WHERE LOWER(t.match_type) = 'manual')::int AS manual,
         COUNT(*) FILTER (WHERE COALESCE(t.is_confirmed, false) = false)::int AS pending_confirmation,
         COALESCE(AVG(t.match_score), 0)::numeric AS average_score
       FROM ${stream.tagTable} t
       JOIN ${stream.sourceTable} s ON s.id = t.${stream.sourceId}
       WHERE t.client_id = $1
         AND t.financial_year_id = $2
         AND s.return_period = $3`,
      [clientId, financialYearId, returnPeriod]
    );

    const examplesResult = await pool.query(
      `SELECT
         t.id,
         t.match_type,
         t.match_score,
         t.match_fields,
         t.is_confirmed,
         t.notes,
         ${stream.docSql} AS document_number,
         s.return_period
       FROM ${stream.tagTable} t
       JOIN ${stream.sourceTable} s ON s.id = t.${stream.sourceId}
       WHERE t.client_id = $1
         AND t.financial_year_id = $2
         AND s.return_period = $3
       ORDER BY COALESCE(t.is_confirmed, false) ASC, COALESCE(t.match_score, 0) DESC, t.id DESC
       LIMIT 20`,
      [clientId, financialYearId, returnPeriod]
    );

    const summary = summaryResult.rows[0] || {};
    const sourceCount = dataCounts[stream.sourceCountKey]?.count || 0;
    const bookCount = dataCounts[stream.bookCountKey]?.count || 0;
    const total = summary.total || 0;
    const unmatched = Math.max(0, Math.max(sourceCount, bookCount) - total);
    const pending = (summary.pending_confirmation || 0) + unmatched;

    return {
      key: stream.key,
      label: stream.label,
      tolerance: RECON_TOLERANCE,
      summary: {
        total,
        exact: summary.exact || 0,
        fuzzy: summary.fuzzy || 0,
        manual: summary.manual || 0,
        pendingConfirmation: summary.pending_confirmation || 0,
        unmatched,
        pending,
        averageScore: toNumber(summary.average_score),
      },
      explanations: (examplesResult.rows || []).map((row) => ({
        id: row.id,
        documentNumber: row.document_number || '-',
        matchType: row.match_type || 'unknown',
        matchScore: toNumber(row.match_score),
        isConfirmed: Boolean(row.is_confirmed),
        notes: row.notes || '',
        matchFields: row.match_fields || {},
        reason:
          String(row.match_type || '').toLowerCase() === 'exact'
            ? 'Exact match on configured invoice/GSTIN/date/value fields.'
            : String(row.match_type || '').toLowerCase() === 'manual'
              ? 'Manual match selected by reviewer.'
              : `Fuzzy match within configured tolerance; review score ${toNumber(row.match_score).toFixed(0)}.`,
      })),
    };
  } catch (error) {
    return {
      key: stream.key,
      label: stream.label,
      tolerance: RECON_TOLERANCE,
      unavailable: true,
      summary: {
        total: 0,
        exact: 0,
        fuzzy: 0,
        manual: 0,
        pendingConfirmation: 0,
        unmatched: 0,
        pending: 0,
        averageScore: 0,
      },
      explanations: [],
    };
  }
}

async function queryReconciliation(clientId, financialYearId, returnPeriod, dataCounts) {
  const streams = [];
  for (const stream of TAG_STREAMS) {
    streams.push(await queryTagSummary(stream, clientId, financialYearId, returnPeriod, dataCounts));
  }
  const totals = streams.reduce(
    (acc, stream) => {
      acc.total += stream.summary.total;
      acc.exact += stream.summary.exact;
      acc.fuzzy += stream.summary.fuzzy;
      acc.manual += stream.summary.manual;
      acc.pending += stream.summary.pending;
      acc.unmatched += stream.summary.unmatched;
      return acc;
    },
    { total: 0, exact: 0, fuzzy: 0, manual: 0, pending: 0, unmatched: 0 }
  );
  return { tolerance: RECON_TOLERANCE, totals, streams };
}

async function queryIms(clientId, financialYearId, returnPeriod) {
  try {
    const statusResult = await pool.query(
      `WITH base AS (
         SELECT
           CASE
             WHEN ia.action_status IS NOT NULL THEN ia.action_status
             WHEN LOWER(REGEXP_REPLACE(COALESCE(g.ims_status, ''), '[^a-z]', '', 'g')) IN ('accepted', 'accept', 'a') THEN 'ACCEPTED'
             WHEN LOWER(REGEXP_REPLACE(COALESCE(g.ims_status, ''), '[^a-z]', '', 'g')) IN ('rejected', 'reject', 'r') THEN 'REJECTED'
             WHEN LOWER(REGEXP_REPLACE(COALESCE(g.ims_status, ''), '[^a-z]', '', 'g')) IN ('pending', 'p') THEN 'PENDING'
             ELSE 'NO_ACTION'
           END AS status
         FROM gstr2b_data g
         LEFT JOIN ims_actions ia
           ON ia.gstr2b_id = g.id
          AND ia.client_id = g.client_id
          AND ia.financial_year_id = g.financial_year_id
         WHERE g.client_id = $1
           AND g.financial_year_id = $2
           AND g.return_period = $3
       )
       SELECT
         COUNT(*)::int AS total,
         COUNT(*) FILTER (WHERE status = 'ACCEPTED')::int AS accepted,
         COUNT(*) FILTER (WHERE status = 'REJECTED')::int AS rejected,
         COUNT(*) FILTER (WHERE status = 'PENDING')::int AS pending,
         COUNT(*) FILTER (WHERE status = 'NO_ACTION')::int AS no_action
       FROM base`,
      [clientId, financialYearId, returnPeriod]
    );

    const approvalsResult = await pool.query(
      `SELECT
         id,
         action_status,
         record_ids,
         request_notes,
         requested_at,
         approval_status,
         applied_count
       FROM ims_action_approval_requests
       WHERE client_id = $1
         AND financial_year_id = $2
         AND approval_status = 'PENDING'
       ORDER BY requested_at DESC, id DESC
       LIMIT 10`,
      [clientId, financialYearId]
    );

    const historyResult = await pool.query(
      `SELECT
         h.id,
         h.gstr2b_id,
         h.previous_action_status,
         h.new_action_status,
         h.action_source,
         h.notes,
         h.acted_at,
         COALESCE(u.name, u.email, CONCAT('User #', h.acted_by::text)) AS actor_name
       FROM ims_action_history h
       JOIN gstr2b_data g ON g.id = h.gstr2b_id
       LEFT JOIN users u ON u.id = h.acted_by
       WHERE h.client_id = $1
         AND h.financial_year_id = $2
         AND g.return_period = $3
       ORDER BY h.acted_at DESC, h.id DESC
       LIMIT 20`,
      [clientId, financialYearId, returnPeriod]
    );

    const portalEvidenceResult = await pool.query(
      `SELECT
         id,
         action_type,
         severity,
         entity_type,
         entity_ids,
         details,
         created_at
       FROM gst_activity_log
       WHERE client_id = $1
         AND financial_year_id = $2
         AND module_key = 'ims'
       ORDER BY created_at DESC, id DESC
       LIMIT 20`,
      [clientId, financialYearId]
    );

    const summary = statusResult.rows[0] || {};
    return {
      summary: {
        total: summary.total || 0,
        accepted: summary.accepted || 0,
        rejected: summary.rejected || 0,
        pending: summary.pending || 0,
        noAction: summary.no_action || 0,
      },
      pendingApprovals: approvalsResult.rows || [],
      history: historyResult.rows || [],
      portalEvidence: portalEvidenceResult.rows || [],
    };
  } catch (error) {
    return {
      unavailable: true,
      summary: { total: 0, accepted: 0, rejected: 0, pending: 0, noAction: 0 },
      pendingApprovals: [],
      history: [],
      portalEvidence: [],
    };
  }
}

async function queryGstr3bFiling(clientId, financialYearId, returnPeriod) {
  try {
    const result = await pool.query(
      `SELECT id, filing_status, filing_date, arn, is_frozen, updated_at
       FROM gstr3b_data
       WHERE client_id = $1
         AND financial_year_id = $2
         AND return_period = $3
       ORDER BY updated_at DESC NULLS LAST, id DESC
       LIMIT 1`,
      [clientId, financialYearId, returnPeriod]
    );
    const row = result.rows[0] || null;
    const filed = Boolean(row && (String(row.filing_status || '').toLowerCase() === 'filed' || row.filing_date || row.arn));
    return {
      exists: Boolean(row),
      filed,
      filingStatus: row?.filing_status || 'Not Filed',
      filingDate: row?.filing_date || null,
      arn: row?.arn || '',
      isFrozen: Boolean(row?.is_frozen),
      updatedAt: row?.updated_at || null,
    };
  } catch (error) {
    return {
      unavailable: true,
      exists: false,
      filed: false,
      filingStatus: 'Unavailable',
      filingDate: null,
      arn: '',
      isFrozen: false,
      updatedAt: null,
    };
  }
}

async function queryLedgerReadiness(clientId, financialYearId, returnPeriod) {
  const ledgers = [
    { key: 'credit', label: 'Credit Ledger', table: 'credit_ledger', periodColumn: 'tax_period' },
    { key: 'cash', label: 'Cash Ledger', table: 'cash_ledger', periodColumn: 'tax_period' },
    { key: 'liability', label: 'Liability Ledger', table: 'liability_ledger', periodColumn: 'tax_period' },
  ];

  const rows = [];
  for (const ledger of ledgers) {
    try {
      const result = await pool.query(
        `SELECT COUNT(*)::int AS count,
                COUNT(*) FILTER (WHERE COALESCE(is_frozen, false) = true)::int AS frozen_count
         FROM ${ledger.table}
         WHERE client_id = $1
           AND financial_year_id = $2
           AND ${ledger.periodColumn} = $3`,
        [clientId, financialYearId, returnPeriod]
      );
      rows.push({
        key: ledger.key,
        label: ledger.label,
        count: result.rows[0]?.count || 0,
        frozenCount: result.rows[0]?.frozen_count || 0,
      });
    } catch (error) {
      rows.push({ key: ledger.key, label: ledger.label, count: 0, frozenCount: 0, unavailable: true });
    }
  }
  return rows;
}

async function queryNoticeReadiness(clientId, financialYearId, returnPeriod) {
  try {
    const exists = await pool.query(`SELECT to_regclass('public.gst_notices') AS table_name`);
    if (!exists.rows[0]?.table_name) {
      return { configured: false, open: 0, rows: [] };
    }
    const result = await pool.query(
      `SELECT id, notice_type, status, due_date, created_at
       FROM gst_notices
       WHERE client_id = $1
         AND (financial_year_id = $2 OR financial_year_id IS NULL)
         AND (return_period = $3 OR return_period IS NULL)
         AND LOWER(COALESCE(status, 'open')) NOT IN ('closed', 'resolved')
       ORDER BY due_date NULLS LAST, created_at DESC
       LIMIT 25`,
      [clientId, financialYearId, returnPeriod]
    );
    return { configured: true, open: result.rowCount || 0, rows: result.rows || [] };
  } catch (error) {
    return { configured: false, open: 0, rows: [] };
  }
}

function buildGstr1a(status, filing, reconciliation, dataCounts) {
  const outwardPending =
    (reconciliation.streams.find((stream) => stream.key === 'sales_gstr1_books')?.summary.pending || 0) +
    (reconciliation.streams.find((stream) => stream.key === 'sales_einvoice_books')?.summary.pending || 0);
  const countMismatch = Math.abs((dataCounts.gstr1?.count || 0) - (dataCounts.booksSales?.count || 0));
  const computedRequired = !filing.filed && (outwardPending > 0 || countMismatch > 0);
  const required =
    typeof status.gstr1aRequiredOverride === 'boolean'
      ? status.gstr1aRequiredOverride
      : computedRequired;

  return {
    required,
    computedRequired,
    status: status.gstr1aStatus,
    notes: status.gstr1aNotes,
    blockers: required && !['COMPLETED', 'NOT_REQUIRED'].includes(status.gstr1aStatus)
      ? [{
          module: 'sales',
          severity: 'warning',
          title: 'GSTR-1A amendment check pending',
          details: 'Same-period outward amendments must be reviewed before GSTR-3B filing.',
        }]
      : [],
  };
}

function buildPmt06Requirement(profile, returnPeriod, pmt06) {
  const quarterPosition = getQuarterPosition(returnPeriod);
  const isQrmp = profile.qrmpEnabled || profile.registrationType === 'qrmp' || profile.filingFrequency === 'quarterly';
  const iffApplicable = isQrmp && profile.iffEnabled && profile.iffMonths.includes(quarterPosition);
  const pmt06Required = Boolean(profile.pmt06Required || (isQrmp && [1, 2].includes(quarterPosition)));
  const challan = pmt06.id ? pmt06 : {
    ...pmt06,
    challanStatus: pmt06Required ? 'PENDING' : 'NOT_REQUIRED',
  };

  return {
    isQrmp,
    quarterPosition,
    iffApplicable,
    pmt06Required,
    challan,
    blockers:
      pmt06Required && !['PAID', 'NOT_REQUIRED'].includes(challan.challanStatus)
        ? [{
            module: 'pmt06',
            severity: 'warning',
            title: 'PMT-06 challan pending',
            details: 'Monthly tax payment tracking is incomplete for this QRMP period.',
          }]
        : [],
  };
}

function buildPendingActions({ uploadHealth, reconciliation, ims, gstr1a, pmt06, filing, status, ledgerReadiness, noticeReadiness }) {
  const actions = [];

  uploadHealth.missingPeriods.forEach((item) => {
    actions.push({
      module: 'uploads',
      severity: 'warning',
      title: `${item.label} missing for period`,
      details: `Upload or import ${item.label} data before close.`,
      count: 1,
    });
  });

  uploadHealth.failedUploads.forEach((upload) => {
    actions.push({
      module: 'uploads',
      severity: 'error',
      title: `${upload.upload_type} upload ${upload.status}`,
      details: upload.error_message || upload.original_filename || upload.file_name,
      count: 1,
      entityId: upload.id,
    });
  });

  uploadHealth.duplicateUploads.forEach((duplicate) => {
    actions.push({
      module: 'uploads',
      severity: 'warning',
      title: `Duplicate ${duplicate.upload_type} upload`,
      details: duplicate.filename,
      count: duplicate.count,
    });
  });

  reconciliation.streams.forEach((stream) => {
    if (stream.summary.pending > 0) {
      actions.push({
        module: stream.key.includes('purchase') || stream.key.includes('2b') ? 'purchases' : 'sales',
        severity: 'warning',
        title: `${stream.label} pending review`,
        details: `${stream.summary.pending} unmatched or unconfirmed item(s).`,
        count: stream.summary.pending,
      });
    }
  });

  if (ims.summary.noAction > 0 || ims.summary.pending > 0) {
    actions.push({
      module: 'ims',
      severity: 'warning',
      title: 'IMS recipient actions pending',
      details: `${ims.summary.noAction} no-action and ${ims.summary.pending} pending record(s).`,
      count: ims.summary.noAction + ims.summary.pending,
    });
  }

  if (ims.pendingApprovals.length > 0) {
    actions.push({
      module: 'ims',
      severity: 'warning',
      title: 'IMS approval queue pending',
      details: `${ims.pendingApprovals.length} approval request(s) awaiting review.`,
      count: ims.pendingApprovals.length,
    });
  }

  gstr1a.blockers.forEach((blocker) => actions.push({ ...blocker, count: 1 }));
  pmt06.blockers.forEach((blocker) => actions.push({ ...blocker, count: 1 }));

  if (!filing.filed) {
    actions.push({
      module: 'gstr3b',
      severity: 'info',
      title: 'GSTR-3B not filed',
      details: 'File or update the GSTR-3B status before final close.',
      count: 1,
    });
  }

  ledgerReadiness
    .filter((ledger) => !ledger.unavailable && ledger.count === 0)
    .forEach((ledger) => {
      actions.push({
        module: 'ledgers',
        severity: 'info',
        title: `${ledger.label} not loaded`,
        details: 'Ledger data improves close review and payment validation.',
        count: 1,
      });
    });

  if (noticeReadiness.configured && noticeReadiness.open > 0) {
    actions.push({
      module: 'notices',
      severity: 'warning',
      title: 'Open notices for review',
      details: `${noticeReadiness.open} open notice/intimation item(s).`,
      count: noticeReadiness.open,
    });
  }

  if (!['APPROVED'].includes(status.approvalStatus)) {
    actions.push({
      module: 'approval',
      severity: 'info',
      title: 'Month-close approval pending',
      details: 'Approve the close after blockers are resolved.',
      count: 1,
    });
  }

  return actions;
}

function buildFilingReadiness({ uploadHealth, reconciliation, ims, gstr1a, pmt06, filing, status }) {
  const blockers = [];
  if (uploadHealth.missingPeriods.length > 0) {
    blockers.push(...uploadHealth.missingPeriods.map((item) => ({
      module: 'uploads',
      severity: 'warning',
      title: `${item.label} missing`,
    })));
  }
  if (uploadHealth.failedUploads.length > 0) {
    blockers.push({ module: 'uploads', severity: 'error', title: `${uploadHealth.failedUploads.length} failed upload(s)` });
  }
  if (reconciliation.totals.pending > 0) {
    blockers.push({ module: 'reconciliation', severity: 'warning', title: `${reconciliation.totals.pending} reconciliation item(s)` });
  }
  if (ims.pendingApprovals.length > 0) {
    blockers.push({ module: 'ims', severity: 'warning', title: `${ims.pendingApprovals.length} IMS approval(s)` });
  }
  blockers.push(...gstr1a.blockers);
  blockers.push(...pmt06.blockers);

  const hardBlockers = blockers.filter((item) => item.severity !== 'info');
  const baseScore = uploadHealth.completeness.percent;
  const penalty = Math.min(70, hardBlockers.length * 12 + reconciliation.totals.pending * 2 + ims.pendingApprovals.length * 8);
  const readinessScore = Math.max(0, Math.min(100, baseScore - penalty + (status.approvalStatus === 'APPROVED' ? 10 : 0)));

  return {
    score: readinessScore,
    status:
      status.isFrozen ? 'FROZEN'
        : filing.filed ? 'FILED'
          : hardBlockers.length === 0 ? 'READY_FOR_REVIEW'
            : 'BLOCKED',
    blockers,
  };
}

async function getMonthCloseData(clientId, financialYearId, returnPeriod) {
  await ensureMonthCloseSchema();
  const [profile, status, pmt06, dataCounts, uploads, filing, ims, ledgerReadiness, noticeReadiness] = await Promise.all([
    getProfile(clientId),
    getOrCreateStatus(clientId, financialYearId, returnPeriod),
    getPmt06(clientId, financialYearId, returnPeriod),
    queryDataCounts(clientId, financialYearId, returnPeriod),
    queryUploads(clientId, financialYearId, returnPeriod),
    queryGstr3bFiling(clientId, financialYearId, returnPeriod),
    queryIms(clientId, financialYearId, returnPeriod),
    queryLedgerReadiness(clientId, financialYearId, returnPeriod),
    queryNoticeReadiness(clientId, financialYearId, returnPeriod),
  ]);

  const uploadHealth = buildUploadHealth(uploads, dataCounts);
  const reconciliation = await queryReconciliation(clientId, financialYearId, returnPeriod, dataCounts);
  const gstr1a = buildGstr1a(status, filing, reconciliation, dataCounts);
  const pmt06Requirement = buildPmt06Requirement(profile, returnPeriod, pmt06);
  const pendingActions = buildPendingActions({
    uploadHealth,
    reconciliation,
    ims,
    gstr1a,
    pmt06: pmt06Requirement,
    filing,
    status,
    ledgerReadiness,
    noticeReadiness,
  });
  const readiness = buildFilingReadiness({
    uploadHealth,
    reconciliation,
    ims,
    gstr1a,
    pmt06: pmt06Requirement,
    filing,
    status,
  });

  const eventsResult = await pool.query(
    `SELECT e.*, COALESCE(u.name, u.email, CONCAT('User #', e.created_by::text)) AS actor_name
     FROM gst_month_close_events e
     LEFT JOIN users u ON u.id = e.created_by
     WHERE e.client_id = $1
       AND e.financial_year_id = $2
       AND e.return_period = $3
     ORDER BY e.created_at DESC, e.id DESC
     LIMIT 50`,
    [clientId, financialYearId, returnPeriod]
  );

  return {
    period: {
      returnPeriod,
      label: formatPeriod(returnPeriod),
      financialYearId,
    },
    profile,
    status,
    dataCounts,
    uploads,
    uploadHealth,
    reconciliation,
    ims,
    gstr1a,
    pmt06: pmt06Requirement,
    filing,
    readiness,
    pendingActions,
    ledgerReadiness,
    noticeReadiness,
    events: eventsResult.rows || [],
  };
}

function addSheet(workbook, name, rows) {
  const sheet = XLSX.utils.aoa_to_sheet(rows);
  XLSX.utils.book_append_sheet(workbook, sheet, name.slice(0, 31));
}

function buildReviewWorkbook(data) {
  const workbook = XLSX.utils.book_new();

  addSheet(workbook, 'Summary', [
    ['Period', data.period.label],
    ['Readiness', data.readiness.status],
    ['Readiness Score', data.readiness.score],
    ['Approval', data.status.approvalStatus],
    ['Frozen', data.status.isFrozen ? 'Yes' : 'No'],
    ['GSTR-1A Required', data.gstr1a.required ? 'Yes' : 'No'],
    ['GSTR-1A Status', data.gstr1a.status],
    ['PMT-06 Required', data.pmt06.pmt06Required ? 'Yes' : 'No'],
    ['PMT-06 Status', data.pmt06.challan.challanStatus],
  ]);

  addSheet(workbook, 'Pending Actions', [
    ['Module', 'Severity', 'Title', 'Details', 'Count'],
    ...data.pendingActions.map((item) => [item.module, item.severity, item.title, item.details, item.count || 1]),
  ]);

  addSheet(workbook, 'Upload Health', [
    ['Type', 'Status', 'File', 'Success', 'Failed', 'Created At'],
    ...data.uploads.rows.map((row) => [
      row.upload_type,
      row.status,
      row.original_filename || row.file_name,
      row.records_success || 0,
      row.records_failed || 0,
      row.created_at,
    ]),
  ]);

  addSheet(workbook, 'Reconciliation', [
    ['Stream', 'Total', 'Exact', 'Fuzzy', 'Manual', 'Pending', 'Unmatched', 'Tolerance'],
    ...data.reconciliation.streams.map((stream) => [
      stream.label,
      stream.summary.total,
      stream.summary.exact,
      stream.summary.fuzzy,
      stream.summary.manual,
      stream.summary.pending,
      stream.summary.unmatched,
      stream.tolerance,
    ]),
  ]);

  addSheet(workbook, 'IMS', [
    ['Metric', 'Count'],
    ['Total', data.ims.summary.total],
    ['Accepted', data.ims.summary.accepted],
    ['Rejected', data.ims.summary.rejected],
    ['Pending', data.ims.summary.pending],
    ['No Action', data.ims.summary.noAction],
    ['Pending Approvals', data.ims.pendingApprovals.length],
  ]);

  addSheet(workbook, 'Sign-off', [
    ['Prepared By', ''],
    ['Reviewed By', ''],
    ['Approved By', data.status.approvedBy || ''],
    ['Approved At', data.status.approvedAt || ''],
    ['Freeze Status', data.status.isFrozen ? 'Frozen' : 'Open'],
    ['Notes', data.status.approvalNotes || data.status.freezeNotes || ''],
  ]);

  return workbook;
}

function htmlEscape(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderReviewHtml(data) {
  const pendingRows = data.pendingActions.map((item) => (
    `<tr><td>${htmlEscape(item.module)}</td><td>${htmlEscape(item.severity)}</td><td>${htmlEscape(item.title)}</td><td>${htmlEscape(item.details)}</td><td>${htmlEscape(item.count || 1)}</td></tr>`
  )).join('');
  const reconRows = data.reconciliation.streams.map((stream) => (
    `<tr><td>${htmlEscape(stream.label)}</td><td>${stream.summary.total}</td><td>${stream.summary.exact}</td><td>${stream.summary.fuzzy}</td><td>${stream.summary.manual}</td><td>${stream.summary.pending}</td></tr>`
  )).join('');

  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>GST Review Pack - ${htmlEscape(data.period.label)}</title>
  <style>
    body { font-family: Arial, sans-serif; margin: 32px; color: #111827; }
    h1, h2 { margin: 0 0 12px; }
    h2 { margin-top: 28px; font-size: 18px; }
    table { border-collapse: collapse; width: 100%; margin-top: 8px; }
    th, td { border: 1px solid #d1d5db; padding: 8px; font-size: 12px; text-align: left; }
    th { background: #f3f4f6; }
    .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; margin: 16px 0; }
    .box { border: 1px solid #d1d5db; padding: 12px; }
    .label { color: #6b7280; font-size: 11px; text-transform: uppercase; }
    .value { font-weight: 700; font-size: 18px; margin-top: 4px; }
    @media print { body { margin: 16px; } button { display: none; } }
  </style>
</head>
<body>
  <button onclick="window.print()">Print / Save as PDF</button>
  <h1>GST Month Close Review Pack</h1>
  <p>${htmlEscape(data.period.label)}</p>
  <div class="grid">
    <div class="box"><div class="label">Readiness</div><div class="value">${htmlEscape(data.readiness.status)} (${data.readiness.score})</div></div>
    <div class="box"><div class="label">Approval</div><div class="value">${htmlEscape(data.status.approvalStatus)}</div></div>
    <div class="box"><div class="label">Freeze</div><div class="value">${data.status.isFrozen ? 'Frozen' : 'Open'}</div></div>
  </div>
  <h2>Pending Actions</h2>
  <table><thead><tr><th>Module</th><th>Severity</th><th>Title</th><th>Details</th><th>Count</th></tr></thead><tbody>${pendingRows || '<tr><td colspan="5">No pending actions.</td></tr>'}</tbody></table>
  <h2>Reconciliation</h2>
  <table><thead><tr><th>Stream</th><th>Total</th><th>Exact</th><th>Fuzzy</th><th>Manual</th><th>Pending</th></tr></thead><tbody>${reconRows}</tbody></table>
  <h2>Sign-off</h2>
  <table><tbody>
    <tr><th>Prepared By</th><td></td></tr>
    <tr><th>Reviewed By</th><td></td></tr>
    <tr><th>Approved By</th><td>${htmlEscape(data.status.approvedBy || '')}</td></tr>
    <tr><th>Approved At</th><td>${htmlEscape(data.status.approvedAt || '')}</td></tr>
    <tr><th>Notes</th><td>${htmlEscape(data.status.approvalNotes || data.status.freezeNotes || '')}</td></tr>
  </tbody></table>
</body>
</html>`;
}

router.get('/:clientId/period/:returnPeriod', async (req, res) => {
  try {
    const clientId = toPositiveInt(req.params.clientId);
    const financialYearId = toPositiveInt(req.query.financialYearId);
    const returnPeriod = normalizeReturnPeriod(req.params.returnPeriod);
    if (!clientId || !financialYearId || !returnPeriod) {
      return res.status(400).json({ success: false, message: 'clientId, financialYearId, and MMYYYY returnPeriod are required.' });
    }

    const data = await getMonthCloseData(clientId, financialYearId, returnPeriod);
    return res.json({ success: true, data });
  } catch (error) {
    console.error('Month close load error:', error);
    return res.status(500).json({ success: false, message: 'Failed to load month close.' });
  }
});

router.put('/:clientId/profile', async (req, res) => {
  try {
    await ensureMonthCloseSchema();
    const clientId = toPositiveInt(req.params.clientId);
    const actorId = toPositiveInt(req.user?.id);
    const registrationType = normalizeLowerEnum(req.body?.registrationType, REGISTRATION_TYPES, 'regular');
    const qrmpEnabled = Boolean(req.body?.qrmpEnabled || registrationType === 'qrmp');
    const filingFrequency = qrmpEnabled
      ? 'quarterly'
      : normalizeLowerEnum(req.body?.filingFrequency, FILING_FREQUENCIES, 'monthly');
    const iffEnabled = Boolean(req.body?.iffEnabled);
    const iffMonths = asArray(req.body?.iffMonths)
      .map((value) => Number(value))
      .filter((value) => [1, 2].includes(value));
    const pmt06Required = Boolean(req.body?.pmt06Required || qrmpEnabled);
    const notes = typeof req.body?.notes === 'string' ? req.body.notes.trim().slice(0, 2000) : null;

    if (!clientId) {
      return res.status(400).json({ success: false, message: 'clientId is required.' });
    }

    const result = await pool.query(
      `INSERT INTO gst_client_compliance_profiles (
         client_id, registration_type, filing_frequency, qrmp_enabled, iff_enabled, iff_months,
         pmt06_required, notes, created_by, updated_by, updated_at
       )
       VALUES ($1, $2, $3, $4, $5, $6::int[], $7, $8, $9, $9, CURRENT_TIMESTAMP)
       ON CONFLICT (client_id)
       DO UPDATE SET
         registration_type = EXCLUDED.registration_type,
         filing_frequency = EXCLUDED.filing_frequency,
         qrmp_enabled = EXCLUDED.qrmp_enabled,
         iff_enabled = EXCLUDED.iff_enabled,
         iff_months = EXCLUDED.iff_months,
         pmt06_required = EXCLUDED.pmt06_required,
         notes = EXCLUDED.notes,
         updated_by = EXCLUDED.updated_by,
         updated_at = CURRENT_TIMESTAMP
       RETURNING *`,
      [clientId, registrationType, filingFrequency, qrmpEnabled, iffEnabled, iffMonths.length ? iffMonths : [1, 2], pmt06Required, notes, actorId]
    );

    await logMonthCloseEvent(pool, {
      clientId,
      financialYearId: null,
      returnPeriod: null,
      eventType: 'profile_updated',
      details: { registrationType, filingFrequency, qrmpEnabled, iffEnabled, iffMonths, pmt06Required },
      actorId,
    });

    return res.json({ success: true, data: { profile: profileFromRow(result.rows[0]) } });
  } catch (error) {
    console.error('Month close profile update error:', error);
    return res.status(500).json({ success: false, message: 'Failed to save GST profile.' });
  }
});

router.put('/:clientId/period/:returnPeriod/gstr1a', async (req, res) => {
  try {
    await ensureMonthCloseSchema();
    const clientId = toPositiveInt(req.params.clientId);
    const financialYearId = toPositiveInt(req.body?.financialYearId || req.query.financialYearId);
    const returnPeriod = normalizeReturnPeriod(req.params.returnPeriod);
    const actorId = toPositiveInt(req.user?.id);
    const gstr1aStatus = normalizeEnum(req.body?.status, GSTR1A_STATUSES, 'NOT_REVIEWED');
    const notes = typeof req.body?.notes === 'string' ? req.body.notes.trim().slice(0, 2000) : null;
    const requiredOverride =
      typeof req.body?.requiredOverride === 'boolean' ? req.body.requiredOverride : null;

    if (!clientId || !financialYearId || !returnPeriod) {
      return res.status(400).json({ success: false, message: 'clientId, financialYearId, and returnPeriod are required.' });
    }

    const result = await pool.query(
      `INSERT INTO gst_month_close_status (
         client_id, financial_year_id, return_period, gstr1a_status, gstr1a_notes,
         gstr1a_required_override, updated_by, updated_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, CURRENT_TIMESTAMP)
       ON CONFLICT (client_id, financial_year_id, return_period)
       DO UPDATE SET
         gstr1a_status = EXCLUDED.gstr1a_status,
         gstr1a_notes = EXCLUDED.gstr1a_notes,
         gstr1a_required_override = EXCLUDED.gstr1a_required_override,
         updated_by = EXCLUDED.updated_by,
         updated_at = CURRENT_TIMESTAMP
       RETURNING *`,
      [clientId, financialYearId, returnPeriod, gstr1aStatus, notes, requiredOverride, actorId]
    );

    await logMonthCloseEvent(pool, {
      clientId,
      financialYearId,
      returnPeriod,
      eventType: 'gstr1a_status_updated',
      details: { gstr1aStatus, requiredOverride, notes },
      actorId,
    });

    return res.json({ success: true, data: { status: statusFromRow(result.rows[0]) } });
  } catch (error) {
    console.error('Month close GSTR-1A update error:', error);
    return res.status(500).json({ success: false, message: 'Failed to update GSTR-1A status.' });
  }
});

router.put('/:clientId/period/:returnPeriod/pmt06', async (req, res) => {
  try {
    await ensureMonthCloseSchema();
    const clientId = toPositiveInt(req.params.clientId);
    const financialYearId = toPositiveInt(req.body?.financialYearId || req.query.financialYearId);
    const returnPeriod = normalizeReturnPeriod(req.params.returnPeriod);
    const actorId = toPositiveInt(req.user?.id);
    const challanStatus = normalizeEnum(req.body?.challanStatus, PMT06_STATUSES, 'PENDING');
    const challanDate = req.body?.challanDate || null;
    const challanRef = typeof req.body?.challanRef === 'string' ? req.body.challanRef.trim().slice(0, 80) : null;
    const amount = Number.isFinite(Number(req.body?.amount)) ? Number(req.body.amount) : 0;
    const notes = typeof req.body?.notes === 'string' ? req.body.notes.trim().slice(0, 2000) : null;

    if (!clientId || !financialYearId || !returnPeriod) {
      return res.status(400).json({ success: false, message: 'clientId, financialYearId, and returnPeriod are required.' });
    }

    const result = await pool.query(
      `INSERT INTO gst_pmt06_challans (
         client_id, financial_year_id, return_period, challan_status, challan_date,
         challan_ref, amount, notes, created_by, updated_by, updated_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9, CURRENT_TIMESTAMP)
       ON CONFLICT (client_id, financial_year_id, return_period)
       DO UPDATE SET
         challan_status = EXCLUDED.challan_status,
         challan_date = EXCLUDED.challan_date,
         challan_ref = EXCLUDED.challan_ref,
         amount = EXCLUDED.amount,
         notes = EXCLUDED.notes,
         updated_by = EXCLUDED.updated_by,
         updated_at = CURRENT_TIMESTAMP
       RETURNING *`,
      [clientId, financialYearId, returnPeriod, challanStatus, challanDate, challanRef, amount, notes, actorId]
    );

    await logMonthCloseEvent(pool, {
      clientId,
      financialYearId,
      returnPeriod,
      eventType: 'pmt06_updated',
      details: { challanStatus, challanDate, challanRef, amount },
      actorId,
    });

    return res.json({ success: true, data: { pmt06: pmt06FromRow(result.rows[0]) } });
  } catch (error) {
    console.error('Month close PMT-06 update error:', error);
    return res.status(500).json({ success: false, message: 'Failed to update PMT-06 challan.' });
  }
});

router.post('/:clientId/period/:returnPeriod/approval', async (req, res) => {
  try {
    await ensureMonthCloseSchema();
    const clientId = toPositiveInt(req.params.clientId);
    const financialYearId = toPositiveInt(req.body?.financialYearId || req.query.financialYearId);
    const returnPeriod = normalizeReturnPeriod(req.params.returnPeriod);
    const actorId = toPositiveInt(req.user?.id);
    const action = String(req.body?.action || '').trim().toUpperCase();
    const notes = typeof req.body?.notes === 'string' ? req.body.notes.trim().slice(0, 2000) : null;

    if (!clientId || !financialYearId || !returnPeriod) {
      return res.status(400).json({ success: false, message: 'clientId, financialYearId, and returnPeriod are required.' });
    }
    if (!['APPROVE', 'REOPEN'].includes(action)) {
      return res.status(400).json({ success: false, message: 'action must be APPROVE or REOPEN.' });
    }

    const nextStatus = action === 'APPROVE' ? 'APPROVED' : 'REOPENED';
    const result = await pool.query(
      `INSERT INTO gst_month_close_status (
         client_id, financial_year_id, return_period, approval_status, approved_by,
         approved_at, approval_notes, updated_by, updated_at
       )
       VALUES ($1, $2, $3, $4, $5, CASE WHEN $4 = 'APPROVED' THEN CURRENT_TIMESTAMP ELSE NULL END, $6, $5, CURRENT_TIMESTAMP)
       ON CONFLICT (client_id, financial_year_id, return_period)
       DO UPDATE SET
         approval_status = EXCLUDED.approval_status,
         approved_by = EXCLUDED.approved_by,
         approved_at = CASE WHEN EXCLUDED.approval_status = 'APPROVED' THEN CURRENT_TIMESTAMP ELSE NULL END,
         approval_notes = EXCLUDED.approval_notes,
         updated_by = EXCLUDED.updated_by,
         updated_at = CURRENT_TIMESTAMP
       RETURNING *`,
      [clientId, financialYearId, returnPeriod, nextStatus, actorId, notes]
    );

    await logMonthCloseEvent(pool, {
      clientId,
      financialYearId,
      returnPeriod,
      eventType: action === 'APPROVE' ? 'month_close_approved' : 'month_close_reopened',
      details: { notes },
      actorId,
    });

    return res.json({ success: true, data: { status: statusFromRow(result.rows[0]) } });
  } catch (error) {
    console.error('Month close approval error:', error);
    return res.status(500).json({ success: false, message: 'Failed to update month-close approval.' });
  }
});

router.post('/:clientId/period/:returnPeriod/freeze', async (req, res) => {
  try {
    await ensureMonthCloseSchema();
    const clientId = toPositiveInt(req.params.clientId);
    const financialYearId = toPositiveInt(req.body?.financialYearId || req.query.financialYearId);
    const returnPeriod = normalizeReturnPeriod(req.params.returnPeriod);
    const actorId = toPositiveInt(req.user?.id);
    const freeze = Boolean(req.body?.freeze);
    const notes = typeof req.body?.notes === 'string' ? req.body.notes.trim().slice(0, 2000) : null;

    if (!clientId || !financialYearId || !returnPeriod) {
      return res.status(400).json({ success: false, message: 'clientId, financialYearId, and returnPeriod are required.' });
    }

    const result = await pool.query(
      `INSERT INTO gst_month_close_status (
         client_id, financial_year_id, return_period, is_frozen, frozen_by, frozen_at,
         freeze_notes, updated_by, updated_at
       )
       VALUES ($1, $2, $3, $4, $5, CASE WHEN $4 THEN CURRENT_TIMESTAMP ELSE NULL END, $6, $5, CURRENT_TIMESTAMP)
       ON CONFLICT (client_id, financial_year_id, return_period)
       DO UPDATE SET
         is_frozen = EXCLUDED.is_frozen,
         frozen_by = CASE WHEN EXCLUDED.is_frozen THEN EXCLUDED.frozen_by ELSE NULL END,
         frozen_at = CASE WHEN EXCLUDED.is_frozen THEN CURRENT_TIMESTAMP ELSE NULL END,
         freeze_notes = EXCLUDED.freeze_notes,
         updated_by = EXCLUDED.updated_by,
         updated_at = CURRENT_TIMESTAMP
       RETURNING *`,
      [clientId, financialYearId, returnPeriod, freeze, actorId, notes]
    );

    await logMonthCloseEvent(pool, {
      clientId,
      financialYearId,
      returnPeriod,
      eventType: freeze ? 'month_close_frozen' : 'month_close_unfrozen',
      details: { notes },
      actorId,
    });

    return res.json({ success: true, data: { status: statusFromRow(result.rows[0]) } });
  } catch (error) {
    console.error('Month close freeze error:', error);
    return res.status(500).json({ success: false, message: 'Failed to update freeze status.' });
  }
});

router.post('/:clientId/uploads/:uploadId/rollback-request', async (req, res) => {
  try {
    await ensureMonthCloseSchema();
    const clientId = toPositiveInt(req.params.clientId);
    const uploadId = toPositiveInt(req.params.uploadId);
    const financialYearId = toPositiveInt(req.body?.financialYearId || req.query.financialYearId);
    const returnPeriod = normalizeReturnPeriod(req.body?.returnPeriod || req.query.returnPeriod);
    const actorId = toPositiveInt(req.user?.id);
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 1000) : null;

    if (!clientId || !uploadId) {
      return res.status(400).json({ success: false, message: 'clientId and uploadId are required.' });
    }

    const result = await pool.query(
      `UPDATE uploads
       SET status = 'rollback_requested',
           error_message = COALESCE($3, error_message)
       WHERE id = $1
         AND client_id = $2
       RETURNING id, upload_type, file_name, original_filename, status`,
      [uploadId, clientId, reason]
    );

    if (!result.rows.length) {
      return res.status(404).json({ success: false, message: 'Upload not found.' });
    }

    await logMonthCloseEvent(pool, {
      clientId,
      financialYearId,
      returnPeriod,
      eventType: 'upload_rollback_requested',
      severity: 'warning',
      details: { uploadId, reason, upload: result.rows[0] },
      actorId,
    });

    return res.json({ success: true, data: { upload: result.rows[0] } });
  } catch (error) {
    console.error('Month close rollback request error:', error);
    return res.status(500).json({ success: false, message: 'Failed to request upload rollback.' });
  }
});

router.get('/:clientId/period/:returnPeriod/review-pack.xlsx', async (req, res) => {
  try {
    const clientId = toPositiveInt(req.params.clientId);
    const financialYearId = toPositiveInt(req.query.financialYearId);
    const returnPeriod = normalizeReturnPeriod(req.params.returnPeriod);
    if (!clientId || !financialYearId || !returnPeriod) {
      return res.status(400).json({ success: false, message: 'clientId, financialYearId, and returnPeriod are required.' });
    }

    const data = await getMonthCloseData(clientId, financialYearId, returnPeriod);
    const workbook = buildReviewWorkbook(data);
    const buffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="gst-review-pack-${returnPeriod}.xlsx"`);
    return res.send(buffer);
  } catch (error) {
    console.error('Month close review pack export error:', error);
    return res.status(500).json({ success: false, message: 'Failed to export review pack.' });
  }
});

router.get('/:clientId/period/:returnPeriod/review-pack.html', async (req, res) => {
  try {
    const clientId = toPositiveInt(req.params.clientId);
    const financialYearId = toPositiveInt(req.query.financialYearId);
    const returnPeriod = normalizeReturnPeriod(req.params.returnPeriod);
    if (!clientId || !financialYearId || !returnPeriod) {
      return res.status(400).send('clientId, financialYearId, and returnPeriod are required.');
    }

    const data = await getMonthCloseData(clientId, financialYearId, returnPeriod);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.send(renderReviewHtml(data));
  } catch (error) {
    console.error('Month close review pack print error:', error);
    return res.status(500).send('Failed to render review pack.');
  }
});

module.exports = router;

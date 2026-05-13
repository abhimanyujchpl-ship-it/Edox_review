const express = require('express');
const pool = require('../config/database');
const XLSX = require('xlsx');
const authMiddleware = require('../middleware/auth');
const { enforceClientAccess } = require('../middleware/clientAccess');
const { getComplianceSettings } = require('../utils/complianceSettings');

const router = express.Router();
router.use(authMiddleware);
router.use(enforceClientAccess());

const ACTION_STATUSES = new Set(['ACCEPTED', 'REJECTED', 'PENDING', 'NO_ACTION']);
const STATUS_FILTERS = new Set(['ALL', 'ACCEPTED', 'REJECTED', 'PENDING', 'NO_ACTION', 'DEEMED_ACCEPTED']);
const APPROVAL_STATUS_FILTERS = new Set(['ALL', 'PENDING', 'APPROVED', 'REJECTED']);
const GSTR3B_FILED_EXPR = `(LOWER(COALESCE(g3.filing_status, '')) = 'filed' OR g3.filing_date IS NOT NULL OR g3.arn IS NOT NULL)`;

function toPositiveInt(value) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function isIsoDate(value) {
  if (!value) return true;
  return /^\d{4}-\d{2}-\d{2}$/.test(String(value).trim());
}

function normalizeStatusFilter(value) {
  const normalized = String(value || 'ALL')
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '_');
  return STATUS_FILTERS.has(normalized) ? normalized : 'ALL';
}

function normalizeActionStatus(value) {
  const normalized = String(value || '')
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '_');
  return ACTION_STATUSES.has(normalized) ? normalized : null;
}

function normalizeApprovalStatus(value) {
  const normalized = String(value || '')
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '_');
  return APPROVAL_STATUS_FILTERS.has(normalized) ? normalized : 'PENDING';
}

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseIsoDate(value) {
  const raw = String(value || '').trim();
  if (!raw || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  const parsed = new Date(`${raw}T00:00:00Z`);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function validateDateFilters(filters) {
  if (!isIsoDate(filters.startDate) || !isIsoDate(filters.endDate)) {
    return 'Invalid date format. Use YYYY-MM-DD.';
  }
  if (filters.startDate && filters.endDate) {
    const start = parseIsoDate(filters.startDate);
    const end = parseIsoDate(filters.endDate);
    if (start && end && start.getTime() > end.getTime()) {
      return 'Start date cannot be after end date.';
    }
  }
  return null;
}

async function logGstActivity({
  clientId,
  financialYearId = null,
  moduleKey,
  actionType,
  severity = 'info',
  entityType = null,
  entityIds = null,
  details = null,
  createdBy = null,
}) {
  try {
    await pool.query(
      `INSERT INTO gst_activity_log (
         client_id,
         financial_year_id,
         module_key,
         action_type,
         severity,
         entity_type,
         entity_ids,
         details,
         created_by
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9)`,
      [
        clientId,
        financialYearId,
        moduleKey,
        actionType,
        severity,
        entityType,
        entityIds ? JSON.stringify(entityIds) : null,
        details ? JSON.stringify(details) : null,
        createdBy,
      ]
    );
  } catch (error) {
    console.error('IMS activity log error:', error);
  }
}

async function appendImsActionHistory({
  db = pool,
  clientId,
  financialYearId,
  actorId,
  actionSource,
  notes,
  actionStatus,
  recordIds,
  previousStatusMap,
  context = null,
}) {
  if (!Array.isArray(recordIds) || recordIds.length === 0) return;
  const values = [];
  const params = [];
  let index = 1;
  recordIds.forEach((recordId) => {
    values.push(`($${index++}, $${index++}, $${index++}, $${index++}, $${index++}, $${index++}, $${index++}, $${index++}, $${index++}::jsonb)`);
    params.push(
      clientId,
      financialYearId,
      recordId,
      previousStatusMap.get(recordId) || null,
      actionStatus,
      actionSource || 'manual',
      notes || null,
      actorId || null,
      context ? JSON.stringify(context) : null
    );
  });
  await db.query(
    `INSERT INTO ims_action_history (
       client_id,
       financial_year_id,
       gstr2b_id,
       previous_action_status,
       new_action_status,
       action_source,
       notes,
       acted_by,
       context
     ) VALUES ${values.join(',')}`,
    params
  );
}

async function applyImsAction({
  clientId,
  financialYearId,
  recordIds,
  actionStatus,
  notes,
  actorId,
  actionSource = 'manual',
  db = pool,
  context = null,
}) {
  const validRecords = await db.query(
    `SELECT id
     FROM gstr2b_data
     WHERE client_id = $1
       AND financial_year_id = $2
       AND id = ANY($3::int[])`,
    [clientId, financialYearId, recordIds]
  );

  const validIds = validRecords.rows.map((row) => row.id);
  if (validIds.length === 0) {
    return { updated: 0, recordIds: [], lockedRecordIds: [] };
  }

  const lockedResult = await db.query(
    `SELECT g.id
     FROM gstr2b_data g
     LEFT JOIN gstr3b_data g3
       ON g3.client_id = g.client_id
      AND g3.financial_year_id = g.financial_year_id
      AND g3.return_period = g.return_period
     WHERE g.client_id = $1
       AND g.financial_year_id = $2
       AND g.id = ANY($3::int[])
       AND ${GSTR3B_FILED_EXPR}`,
    [clientId, financialYearId, validIds]
  );
  const lockedIdSet = new Set(lockedResult.rows.map((row) => row.id));
  const targetIds = validIds.filter((id) => !lockedIdSet.has(id));
  const lockedIds = validIds.filter((id) => lockedIdSet.has(id));

  if (targetIds.length === 0) {
    return { updated: 0, recordIds: [], lockedRecordIds: lockedIds };
  }

  const previousActions = await db.query(
    `SELECT gstr2b_id, action_status
     FROM ims_actions
     WHERE client_id = $1
       AND financial_year_id = $2
       AND gstr2b_id = ANY($3::int[])`,
    [clientId, financialYearId, targetIds]
  );
  const previousStatusMap = new Map(previousActions.rows.map((row) => [row.gstr2b_id, row.action_status]));

  if (actionStatus === 'NO_ACTION') {
    const cleared = await db.query(
      `DELETE FROM ims_actions
       WHERE client_id = $1
          AND financial_year_id = $2
          AND gstr2b_id = ANY($3::int[])`,
      [clientId, financialYearId, targetIds]
    );
    await appendImsActionHistory({
      db,
      clientId,
      financialYearId,
      actorId,
      actionSource,
      notes,
      actionStatus,
      recordIds: targetIds,
      previousStatusMap,
      context,
    });
    return {
      updated: cleared.rowCount || 0,
      recordIds: targetIds,
      lockedRecordIds: lockedIds,
    };
  }

  const updated = await db.query(
    `INSERT INTO ims_actions (
       client_id,
       financial_year_id,
       gstr2b_id,
       action_status,
       action_source,
       notes,
       acted_by,
       acted_at,
       updated_at
     )
     SELECT
       $1,
       $2,
       ids.id,
       $4,
       $5,
       $6,
       $7,
       CURRENT_TIMESTAMP,
       CURRENT_TIMESTAMP
     FROM unnest($3::int[]) AS ids(id)
     ON CONFLICT (client_id, financial_year_id, gstr2b_id)
     DO UPDATE SET
       action_status = EXCLUDED.action_status,
       action_source = EXCLUDED.action_source,
       notes = EXCLUDED.notes,
       acted_by = EXCLUDED.acted_by,
       acted_at = CURRENT_TIMESTAMP,
       updated_at = CURRENT_TIMESTAMP
     RETURNING gstr2b_id`,
     [clientId, financialYearId, targetIds, actionStatus, actionSource, notes, actorId]
  );
  await appendImsActionHistory({
    db,
    clientId,
    financialYearId,
    actorId,
    actionSource,
    notes,
    actionStatus,
    recordIds: targetIds,
    previousStatusMap,
    context,
  });

  return {
    updated: updated.rowCount || 0,
    recordIds: targetIds,
    lockedRecordIds: lockedIds,
  };
}

function toCsvCell(value) {
  if (value === null || value === undefined) return '';
  const text = String(value);
  if (/[",\n\r]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

function rowsToCsv(rows) {
  if (!Array.isArray(rows) || rows.length === 0) return '';
  const columns = Array.from(
    rows.reduce((set, row) => {
      Object.keys(row || {}).forEach((key) => set.add(key));
      return set;
    }, new Set())
  );
  const header = columns.join(',');
  const body = rows
    .map((row) => columns.map((column) => toCsvCell(row?.[column])).join(','))
    .join('\n');
  return `${header}\n${body}`;
}

function rowsToXlsxBuffer(rows, sheetName = 'IMS') {
  const workbook = XLSX.utils.book_new();
  const sheet = XLSX.utils.json_to_sheet(Array.isArray(rows) ? rows : []);
  XLSX.utils.book_append_sheet(workbook, sheet, sheetName);
  return XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
}

function appendRecordFilters(filters, params) {
  const clauses = [];
  const periodDateExpr = `COALESCE(g.invoice_date, to_date(g.return_period, 'MMYYYY'))`;

  if (filters.returnPeriod) {
    params.push(filters.returnPeriod);
    clauses.push(`g.return_period = $${params.length}`);
  }
  if (filters.startDate) {
    params.push(filters.startDate);
    clauses.push(`${periodDateExpr} >= $${params.length}::date`);
  }
  if (filters.endDate) {
    params.push(filters.endDate);
    clauses.push(`${periodDateExpr} <= $${params.length}::date`);
  }
  if (filters.documentType) {
    params.push(filters.documentType);
    clauses.push(`UPPER(COALESCE(g.document_type, '')) = $${params.length}`);
  }
  if (filters.gstin) {
    params.push(filters.gstin);
    clauses.push(`UPPER(COALESCE(g.supplier_gstin, '')) = UPPER($${params.length})`);
  }
  if (filters.isRejected !== null) {
    params.push(filters.isRejected);
    clauses.push(`g.is_rejected = $${params.length}`);
  }
  if (filters.search) {
    params.push(`%${filters.search}%`);
    clauses.push(
      `(
        UPPER(COALESCE(g.invoice_number, '')) LIKE UPPER($${params.length})
        OR UPPER(COALESCE(g.supplier_gstin, '')) LIKE UPPER($${params.length})
        OR UPPER(COALESCE(g.supplier_name, '')) LIKE UPPER($${params.length})
        OR UPPER(COALESCE(g.trade_name, '')) LIKE UPPER($${params.length})
      )`
    );
  }

  return clauses.length ? ` AND ${clauses.join(' AND ')}` : '';
}

function buildImsBaseCte(filters, params) {
  const recordFilterSql = appendRecordFilters(filters, params);
  return `
    WITH raw AS (
      SELECT
        g.id,
        g.client_id,
        g.financial_year_id,
        g.return_period,
        g.document_type,
        g.is_rejected,
        g.supplier_gstin,
        g.supplier_name,
        g.trade_name,
        g.invoice_number,
        g.invoice_date,
        g.place_of_supply,
        g.taxable_value,
        g.igst,
        g.cgst,
        g.sgst,
        g.cess,
        g.invoice_value,
        g.itc_availability,
        g.reason,
        g.ims_status AS source_ims_status,
        ia.action_status AS manual_action_status,
        ia.action_source,
        ia.notes AS action_notes,
        ia.acted_at,
        (${GSTR3B_FILED_EXPR}) AS gstr3b_filed,
        CASE
          WHEN ia.action_status IS NOT NULL THEN ia.action_status
          WHEN LOWER(REGEXP_REPLACE(COALESCE(g.ims_status, ''), '[^a-z]', '', 'g')) IN ('accepted', 'accept', 'a') THEN 'ACCEPTED'
          WHEN LOWER(REGEXP_REPLACE(COALESCE(g.ims_status, ''), '[^a-z]', '', 'g')) IN ('rejected', 'reject', 'r') THEN 'REJECTED'
          WHEN LOWER(REGEXP_REPLACE(COALESCE(g.ims_status, ''), '[^a-z]', '', 'g')) IN ('pending', 'p') THEN 'PENDING'
          WHEN LOWER(REGEXP_REPLACE(COALESCE(g.ims_status, ''), '[^a-z]', '', 'g')) IN ('noaction', 'none', 'na', 'noresponse') THEN 'NO_ACTION'
          ELSE 'NO_ACTION'
        END AS normalized_status
      FROM gstr2b_data g
      LEFT JOIN ims_actions ia
        ON ia.gstr2b_id = g.id
       AND ia.client_id = g.client_id
       AND ia.financial_year_id = g.financial_year_id
      LEFT JOIN gstr3b_data g3
        ON g3.client_id = g.client_id
       AND g3.financial_year_id = g.financial_year_id
       AND g3.return_period = g.return_period
      WHERE g.client_id = $1
        AND g.financial_year_id = $2
        ${recordFilterSql}
    ),
    base AS (
      SELECT
        raw.*,
        CASE
          WHEN raw.normalized_status IN ('NO_ACTION', 'PENDING') AND raw.gstr3b_filed THEN 'DEEMED_ACCEPTED'
          ELSE raw.normalized_status
        END AS effective_status
      FROM raw
    )
  `;
}

function parseBaseFilters(req) {
  const input = isRecord(req?.query) ? req.query : {};
  return parseBaseFiltersInput(input);
}

function parseBaseFiltersInput(input) {
  const source = isRecord(input) ? input : {};
  const returnPeriod = String(source.returnPeriod ?? source.return_period ?? '').trim();
  const startDate = String(source.start_date ?? source.startDate ?? '').trim();
  const endDate = String(source.end_date ?? source.endDate ?? '').trim();
  const documentType = String(source.document_type ?? source.documentType ?? '').trim().toUpperCase();
  const search = String(source.search ?? '').trim();
  const gstin = String(source.gstin ?? source.supplier_gstin ?? source.supplierGstin ?? '').trim().toUpperCase();
  const isRejectedRaw = String(source.is_rejected ?? source.isRejected ?? '').trim().toLowerCase();
  const isRejected = isRejectedRaw === 'true' ? true : isRejectedRaw === 'false' ? false : null;
  return {
    returnPeriod: returnPeriod || null,
    startDate: startDate || null,
    endDate: endDate || null,
    documentType: documentType || null,
    search: search || null,
    gstin: gstin || null,
    isRejected,
  };
}

async function resolveFilteredRecordIds({
  clientId,
  financialYearId,
  filters,
  statusFilter = 'ALL',
  db = pool,
}) {
  const params = [clientId, financialYearId];
  const baseCte = buildImsBaseCte(filters, params);
  let statusWhere = '';
  if (statusFilter !== 'ALL') {
    params.push(statusFilter);
    statusWhere = ` WHERE effective_status = $${params.length}`;
  }

  const result = await db.query(
    `${baseCte}
     SELECT id
     FROM base${statusWhere}
     ORDER BY COALESCE(invoice_date, to_date(return_period, 'MMYYYY')) DESC, id DESC`,
    params
  );

  return result.rows.map((row) => row.id);
}

router.get('/summary/:clientId', async (req, res) => {
  try {
    const clientId = toPositiveInt(req.params.clientId);
    const financialYearId = toPositiveInt(req.query.financialYearId);
    if (!clientId || !financialYearId) {
      return res.status(400).json({ success: false, message: 'clientId and financialYearId are required.' });
    }

    const filters = parseBaseFilters(req);
    const dateValidationError = validateDateFilters(filters);
    if (dateValidationError) {
      return res.status(400).json({ success: false, message: dateValidationError });
    }

    const statusFilter = normalizeStatusFilter(req.query.status);
    const params = [clientId, financialYearId];
    const baseCte = buildImsBaseCte(filters, params);

    let statusWhere = '';
    if (statusFilter !== 'ALL') {
      params.push(statusFilter);
      statusWhere = ` WHERE effective_status = $${params.length}`;
    }

    const [summaryResult, statusResult, docTypeResult] = await Promise.all([
      pool.query(
        `${baseCte}
         SELECT
           COUNT(*)::int AS total_records,
           COALESCE(SUM(taxable_value), 0)::numeric AS total_taxable_value,
           COALESCE(SUM(COALESCE(igst, 0) + COALESCE(cgst, 0) + COALESCE(sgst, 0) + COALESCE(cess, 0)), 0)::numeric AS total_tax
         FROM base${statusWhere}`,
        params
      ),
      pool.query(
        `${baseCte}
         SELECT effective_status AS status, COUNT(*)::int AS count
         FROM base${statusWhere}
         GROUP BY effective_status
         ORDER BY effective_status`,
        params
      ),
      pool.query(
        `${baseCte}
         SELECT COALESCE(document_type, 'UNKNOWN') AS document_type, is_rejected, COUNT(*)::int AS count
         FROM base${statusWhere}
         GROUP BY document_type, is_rejected
         ORDER BY document_type, is_rejected`,
        params
      ),
    ]);

    res.json({
      success: true,
      data: {
        summary: summaryResult.rows[0] || { total_records: 0, total_taxable_value: 0, total_tax: 0 },
        statusBreakdown: statusResult.rows || [],
        docTypeBreakdown: docTypeResult.rows || [],
      },
    });
  } catch (error) {
    console.error('IMS summary error:', error);
    res.status(500).json({ success: false, message: 'Failed to load IMS summary.' });
  }
});

router.get('/records/:clientId', async (req, res) => {
  try {
    const clientId = toPositiveInt(req.params.clientId);
    const financialYearId = toPositiveInt(req.query.financialYearId);
    if (!clientId || !financialYearId) {
      return res.status(400).json({ success: false, message: 'clientId and financialYearId are required.' });
    }

    const filters = parseBaseFilters(req);
    const dateValidationError = validateDateFilters(filters);
    if (dateValidationError) {
      return res.status(400).json({ success: false, message: dateValidationError });
    }

    const statusFilter = normalizeStatusFilter(req.query.status);
    const page = Math.max(1, Number.parseInt(String(req.query.page || '1'), 10) || 1);
    const limit = Math.min(500, Math.max(1, Number.parseInt(String(req.query.limit || '25'), 10) || 25));
    const offset = (page - 1) * limit;

    const params = [clientId, financialYearId];
    const baseCte = buildImsBaseCte(filters, params);

    let statusWhere = '';
    if (statusFilter !== 'ALL') {
      params.push(statusFilter);
      statusWhere = ` WHERE effective_status = $${params.length}`;
    }

    const totalResult = await pool.query(
      `${baseCte}
       SELECT COUNT(*)::int AS total_records FROM base${statusWhere}`,
      params
    );

    const dataParams = [...params];
    dataParams.push(limit);
    const limitPosition = dataParams.length;
    dataParams.push(offset);
    const offsetPosition = dataParams.length;

    const recordsResult = await pool.query(
      `${baseCte}
       SELECT
         id,
         return_period,
         document_type,
         is_rejected,
         supplier_gstin,
         supplier_name,
         trade_name,
         invoice_number,
         invoice_date,
         place_of_supply,
         taxable_value,
         igst,
         cgst,
         sgst,
         cess,
         invoice_value,
         itc_availability,
         reason,
         source_ims_status,
         manual_action_status,
         action_source,
         action_notes,
         acted_at,
         gstr3b_filed,
         effective_status
       FROM base${statusWhere}
       ORDER BY COALESCE(invoice_date, to_date(return_period, 'MMYYYY')) DESC, id DESC
       LIMIT $${limitPosition} OFFSET $${offsetPosition}`,
      dataParams
    );

    res.json({
      success: true,
      data: {
        records: recordsResult.rows || [],
        total: totalResult.rows[0]?.total_records || 0,
        paging: {
          page,
          limit,
          totalRecords: totalResult.rows[0]?.total_records || 0,
          totalPages: Math.max(1, Math.ceil((totalResult.rows[0]?.total_records || 0) / limit)),
        },
      },
    });
  } catch (error) {
    console.error('IMS records error:', error);
    res.status(500).json({ success: false, message: 'Failed to load IMS records.' });
  }
});

router.get('/export/:clientId', async (req, res) => {
  try {
    const clientId = toPositiveInt(req.params.clientId);
    const financialYearId = toPositiveInt(req.query.financialYearId);
    if (!clientId || !financialYearId) {
      return res.status(400).json({ success: false, message: 'clientId and financialYearId are required.' });
    }

    const filters = parseBaseFilters(req);
    const dateValidationError = validateDateFilters(filters);
    if (dateValidationError) {
      return res.status(400).json({ success: false, message: dateValidationError });
    }

    const statusFilter = normalizeStatusFilter(req.query.status);
    const params = [clientId, financialYearId];
    const baseCte = buildImsBaseCte(filters, params);

    let whereClauses = [];
    if (statusFilter !== 'ALL') {
      params.push(statusFilter);
      whereClauses.push(`effective_status = $${params.length}`);
    }

    const idsRaw = String(req.query.ids || '').trim();
    if (idsRaw) {
      const ids = Array.from(
        new Set(
          idsRaw
            .split(',')
            .map((item) => toPositiveInt(item))
            .filter(Boolean)
        )
      );
      if (ids.length > 0) {
        params.push(ids);
        whereClauses.push(`id = ANY($${params.length}::int[])`);
      }
    }

    const whereSql = whereClauses.length > 0 ? ` WHERE ${whereClauses.join(' AND ')}` : '';

    const exportResult = await pool.query(
      `${baseCte}
       SELECT
         id,
         return_period,
         document_type,
         is_rejected,
         supplier_gstin,
         supplier_name,
         trade_name,
         invoice_number,
         invoice_date,
         place_of_supply,
         taxable_value,
         igst,
         cgst,
         sgst,
         cess,
         invoice_value,
         itc_availability,
         reason,
         source_ims_status,
         manual_action_status,
         action_source,
         action_notes,
         acted_at,
         gstr3b_filed,
         effective_status
       FROM base${whereSql}
       ORDER BY COALESCE(invoice_date, to_date(return_period, 'MMYYYY')) DESC, id DESC`,
      params
    );

    const format = String(req.query.format || 'csv').trim().toLowerCase();
    if (format !== 'csv' && format !== 'xlsx') {
      return res.status(400).json({ success: false, message: 'Unsupported export format. Use csv or xlsx.' });
    }

    const safePeriod = filters.returnPeriod || 'all';
    const filename = `ims_${financialYearId}_${safePeriod}_${statusFilter.toLowerCase()}.${format}`;
    if (format === 'xlsx') {
      const buffer = rowsToXlsxBuffer(exportResult.rows || [], 'ims_records');
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      return res.send(buffer);
    }

    const csv = rowsToCsv(exportResult.rows || []);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.send(csv);
  } catch (error) {
    console.error('IMS export error:', error);
    return res.status(500).json({ success: false, message: 'Failed to export IMS records.' });
  }
});

router.post('/records/:clientId/actions', async (req, res) => {
  try {
    const clientId = toPositiveInt(req.params.clientId);
    const financialYearId = toPositiveInt(req.body.financialYearId);
    const actionStatus = normalizeActionStatus(req.body.actionStatus);
    const notes = typeof req.body.notes === 'string' ? req.body.notes.trim().slice(0, 1000) : null;
    const recordIdsRaw = Array.isArray(req.body.recordIds) ? req.body.recordIds : [];
    const directRecordIds = Array.from(new Set(recordIdsRaw.map((item) => toPositiveInt(item)).filter(Boolean)));
    const applyAllFiltered = req.body.applyAllFiltered === true;
    const filtersInput = isRecord(req.body.filters) ? req.body.filters : {};
    const statusFilter = normalizeStatusFilter(filtersInput.status);
    const actorId = toPositiveInt(req.user?.id);

    if (!clientId || !financialYearId) {
      return res.status(400).json({ success: false, message: 'clientId and financialYearId are required.' });
    }
    if (!actionStatus) {
      return res.status(400).json({ success: false, message: 'Valid actionStatus is required.' });
    }
    if (!applyAllFiltered && directRecordIds.length === 0) {
      return res.status(400).json({ success: false, message: 'At least one record id is required.' });
    }

    let validIds = [];
    let resolvedByFilterCount = 0;

    if (applyAllFiltered) {
      const parsedFilters = parseBaseFiltersInput(filtersInput);
      const dateValidationError = validateDateFilters(parsedFilters);
      if (dateValidationError) {
        return res.status(400).json({ success: false, message: dateValidationError });
      }
      const filteredIds = await resolveFilteredRecordIds({
        clientId,
        financialYearId,
        filters: parsedFilters,
        statusFilter,
      });
      validIds = Array.from(new Set(filteredIds.map((item) => toPositiveInt(item)).filter(Boolean)));
      resolvedByFilterCount = validIds.length;
    } else {
      const validRecords = await pool.query(
        `SELECT id
         FROM gstr2b_data
         WHERE client_id = $1
           AND financial_year_id = $2
           AND id = ANY($3::int[])`,
        [clientId, financialYearId, directRecordIds]
      );
      validIds = validRecords.rows.map((row) => row.id);
    }
    if (validIds.length === 0) {
      return res.status(404).json({ success: false, message: 'No valid GSTR-2B records found for update.' });
    }

    const settings = await getComplianceSettings(clientId);
    const approvalSettings = settings.imsApprovalWorkflow || {};
    const shouldQueueApproval =
      approvalSettings.enabled &&
      (actionStatus !== 'NO_ACTION' || approvalSettings.autoApplyNoAction === false);

    if (shouldQueueApproval) {
      const duplicatePending = await pool.query(
        `SELECT id
         FROM ims_action_approval_requests
         WHERE client_id = $1
           AND financial_year_id = $2
           AND approval_status = 'PENDING'
           AND record_ids && $3::int[]
         ORDER BY requested_at DESC, id DESC
         LIMIT 1`,
        [clientId, financialYearId, validIds]
      );
      if (duplicatePending.rows.length > 0) {
        return res.status(409).json({
          success: false,
          message: `A pending approval request already exists for part of this selection (request #${duplicatePending.rows[0].id}).`,
        });
      }

      const queued = await pool.query(
        `INSERT INTO ims_action_approval_requests (
           client_id,
           financial_year_id,
           action_status,
           record_ids,
           request_notes,
           requested_by,
           requested_at,
           approval_status,
           updated_at
         )
         VALUES ($1, $2, $3, $4::int[], $5, $6, CURRENT_TIMESTAMP, 'PENDING', CURRENT_TIMESTAMP)
         RETURNING id`,
        [clientId, financialYearId, actionStatus, validIds, notes, actorId]
      );

      await logGstActivity({
        clientId,
        financialYearId,
        moduleKey: 'ims',
        actionType: 'ims_action_submitted_for_approval',
        severity: 'info',
        entityType: 'gstr2b_record',
        entityIds: validIds,
        details: {
          approvalRequestId: queued.rows[0]?.id || null,
          actionStatus,
          count: validIds.length,
        },
        createdBy: actorId,
      });

      return res.json({
        success: true,
        message: `Submitted IMS action request for approval (${validIds.length} record(s)).`,
        data: {
          queued: true,
          approvalRequestId: queued.rows[0]?.id || null,
          recordIds: validIds,
          selectedByFilter: applyAllFiltered,
          matchedCount: resolvedByFilterCount || validIds.length,
          actionStatus,
        },
      });
    }

    const applied = await applyImsAction({
      clientId,
      financialYearId,
      recordIds: validIds,
      actionStatus,
      notes,
      actorId,
      actionSource: 'manual',
    });

    await logGstActivity({
      clientId,
      financialYearId,
      moduleKey: 'ims',
      actionType: 'ims_action_applied',
      severity: 'info',
      entityType: 'gstr2b_record',
      entityIds: applied.recordIds,
      details: {
        actionStatus,
        count: applied.recordIds.length,
        selectedByFilter: applyAllFiltered,
        requestedCount: applyAllFiltered ? resolvedByFilterCount : directRecordIds.length,
        lockedCount: applied.lockedRecordIds.length,
      },
      createdBy: actorId,
    });

    const lockedCount = applied.lockedRecordIds.length;
    const updatedCount = applied.recordIds.length;
    const messagePrefix =
      actionStatus === 'NO_ACTION'
        ? `Cleared IMS action for ${updatedCount} record(s).`
        : `Updated IMS action to ${actionStatus} for ${updatedCount} record(s).`;

    return res.json({
      success: true,
      message: lockedCount > 0 ? `${messagePrefix} Skipped ${lockedCount} locked record(s).` : messagePrefix,
      data: {
        updated: applied.updated,
        recordIds: applied.recordIds,
        lockedRecordIds: applied.lockedRecordIds,
        queued: false,
        selectedByFilter: applyAllFiltered,
      },
    });
  } catch (error) {
    console.error('IMS action update error:', error);
    res.status(500).json({ success: false, message: 'Failed to update IMS action.' });
  }
});

router.get('/approvals/:clientId', async (req, res) => {
  try {
    const clientId = toPositiveInt(req.params.clientId);
    const financialYearId = toPositiveInt(req.query.financialYearId);
    const statusRaw = String(req.query.status || '').trim();
    const status = statusRaw ? normalizeApprovalStatus(statusRaw) : 'PENDING';
    const page = Math.max(1, Number.parseInt(String(req.query.page || '1'), 10) || 1);
    const limit = Math.min(250, Math.max(1, Number.parseInt(String(req.query.limit || '25'), 10) || 25));
    const offset = (page - 1) * limit;

    if (!clientId || !financialYearId) {
      return res.status(400).json({ success: false, message: 'clientId and financialYearId are required.' });
    }

    const params = [clientId, financialYearId];
    const whereClauses = ['ar.client_id = $1', 'ar.financial_year_id = $2'];
    if (status !== 'ALL') {
      params.push(status);
      whereClauses.push(`ar.approval_status = $${params.length}`);
    }
    const whereSql = whereClauses.join(' AND ');

    const totalResult = await pool.query(
      `SELECT COUNT(*)::int AS total_records
       FROM ims_action_approval_requests ar
       WHERE ${whereSql}`,
      params
    );

    const dataParams = [...params];
    dataParams.push(limit);
    const limitPosition = dataParams.length;
    dataParams.push(offset);
    const offsetPosition = dataParams.length;

    const result = await pool.query(
      `SELECT
         ar.id,
         ar.client_id,
         ar.financial_year_id,
         ar.action_status,
         ar.record_ids,
         ar.request_notes,
         ar.requested_by,
         ar.requested_at,
         ar.approval_status,
         ar.reviewed_by,
         ar.reviewed_at,
         ar.reviewer_notes,
         ar.applied_count,
         COALESCE(ur.name, ur.email, CONCAT('User #', ar.requested_by::text)) AS requested_by_name,
         COALESCE(rv.name, rv.email, CONCAT('User #', ar.reviewed_by::text)) AS reviewed_by_name,
         stats.record_count,
         stats.periods
       FROM ims_action_approval_requests ar
       LEFT JOIN users ur ON ur.id = ar.requested_by
       LEFT JOIN users rv ON rv.id = ar.reviewed_by
       LEFT JOIN LATERAL (
         SELECT
           COUNT(*)::int AS record_count,
           array_agg(DISTINCT g.return_period ORDER BY g.return_period) AS periods
         FROM gstr2b_data g
         WHERE g.id = ANY(ar.record_ids)
       ) AS stats ON TRUE
       WHERE ${whereSql}
       ORDER BY ar.requested_at DESC, ar.id DESC
       LIMIT $${limitPosition} OFFSET $${offsetPosition}`,
      dataParams
    );

    const totalRecords = totalResult.rows[0]?.total_records || 0;
    return res.json({
      success: true,
      data: {
        rows: result.rows || [],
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
    console.error('IMS approvals list error:', error);
    return res.status(500).json({ success: false, message: 'Failed to load IMS approval queue.' });
  }
});

router.post('/approvals/:clientId/:approvalId/decision', async (req, res) => {
  const client = await pool.connect();
  try {
    const clientId = toPositiveInt(req.params.clientId);
    const approvalId = toPositiveInt(req.params.approvalId);
    const actorId = toPositiveInt(req.user?.id);
    const decisionRaw = String(req.body?.decision || '').trim().toUpperCase();
    const decision = decisionRaw === 'APPROVE' ? 'APPROVED' : decisionRaw === 'REJECT' ? 'REJECTED' : null;
    const reviewerNotes = typeof req.body?.reviewerNotes === 'string' ? req.body.reviewerNotes.trim().slice(0, 1000) : null;

    if (!clientId || !approvalId) {
      return res.status(400).json({ success: false, message: 'clientId and approvalId are required.' });
    }
    if (!decision) {
      return res.status(400).json({ success: false, message: 'decision must be APPROVE or REJECT.' });
    }

    await client.query('BEGIN');

    const existing = await client.query(
      `SELECT *
       FROM ims_action_approval_requests
       WHERE id = $1
         AND client_id = $2
       FOR UPDATE`,
      [approvalId, clientId]
    );

    if (!existing.rows.length) {
      await client.query('ROLLBACK');
      return res.status(404).json({ success: false, message: 'Approval request not found.' });
    }

    const requestRow = existing.rows[0];
    if (requestRow.approval_status !== 'PENDING') {
      await client.query('ROLLBACK');
      return res.status(400).json({ success: false, message: `Request is already ${requestRow.approval_status}.` });
    }

    const settings = await getComplianceSettings(clientId);
    const allowSelfApproval = Boolean(settings.imsApprovalWorkflow?.allowSelfApproval);
    if (!allowSelfApproval && actorId && requestRow.requested_by && actorId === requestRow.requested_by) {
      await client.query('ROLLBACK');
      return res.status(400).json({ success: false, message: 'Self-approval is disabled by IMS workflow settings.' });
    }

    if (decision === 'REJECTED') {
      await client.query(
        `UPDATE ims_action_approval_requests
         SET approval_status = 'REJECTED',
             reviewed_by = $1,
             reviewed_at = CURRENT_TIMESTAMP,
             reviewer_notes = $2,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $3`,
        [actorId, reviewerNotes, approvalId]
      );

      await client.query(
        `INSERT INTO gst_activity_log (
           client_id,
           financial_year_id,
           module_key,
           action_type,
           severity,
           entity_type,
           entity_ids,
           details,
           created_by
         )
         VALUES ($1, $2, 'ims', 'ims_action_rejected', 'warning', 'ims_action_approval_request', $3::jsonb, $4::jsonb, $5)`,
        [
          clientId,
          requestRow.financial_year_id,
          JSON.stringify([approvalId]),
          JSON.stringify({ actionStatus: requestRow.action_status, reviewerNotes }),
          actorId,
        ]
      );

      await client.query('COMMIT');
      return res.json({
        success: true,
        message: 'IMS action request rejected.',
        data: { approvalId, status: 'REJECTED' },
      });
    }

    const requestRecordIds = Array.from(
      new Set((Array.isArray(requestRow.record_ids) ? requestRow.record_ids : []).map((id) => toPositiveInt(id)).filter(Boolean))
    );
    const approvedActionStatus = normalizeActionStatus(requestRow.action_status);
    if (!approvedActionStatus) {
      await client.query('ROLLBACK');
      return res.status(400).json({ success: false, message: 'Request has invalid action status.' });
    }

    const applied = await applyImsAction({
      clientId,
      financialYearId: requestRow.financial_year_id,
      recordIds: requestRecordIds,
      actionStatus: approvedActionStatus,
      notes: requestRow.request_notes || null,
      actorId,
      actionSource: 'approval',
      db: client,
    });

    await client.query(
      `UPDATE ims_action_approval_requests
       SET approval_status = 'APPROVED',
           reviewed_by = $1,
           reviewed_at = CURRENT_TIMESTAMP,
           reviewer_notes = $2,
           applied_count = $3,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $4`,
      [actorId, reviewerNotes, applied.updated, approvalId]
    );

    await client.query(
      `INSERT INTO gst_activity_log (
         client_id,
         financial_year_id,
         module_key,
         action_type,
         severity,
         entity_type,
         entity_ids,
         details,
         created_by
       )
       VALUES ($1, $2, 'ims', 'ims_action_approved', 'info', 'gstr2b_record', $3::jsonb, $4::jsonb, $5)`,
      [
        clientId,
        requestRow.financial_year_id,
        JSON.stringify(applied.recordIds),
        JSON.stringify({
          approvalId,
          actionStatus: requestRow.action_status,
          reviewerNotes,
          appliedCount: applied.updated,
          lockedCount: applied.lockedRecordIds.length,
        }),
        actorId,
      ]
    );

    await client.query('COMMIT');
    const lockedCount = applied.lockedRecordIds.length;
    const approvedMessage =
      lockedCount > 0
        ? `Approved IMS action request and applied to ${applied.updated} record(s). Skipped ${lockedCount} locked record(s).`
        : `Approved IMS action request and applied to ${applied.updated} record(s).`;
    return res.json({
      success: true,
      message: approvedMessage,
      data: {
        approvalId,
        status: 'APPROVED',
        appliedCount: applied.updated,
        recordIds: applied.recordIds,
        lockedRecordIds: applied.lockedRecordIds,
      },
    });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('IMS approval decision error:', error);
    return res.status(500).json({ success: false, message: 'Failed to process IMS approval decision.' });
  } finally {
    client.release();
  }
});

module.exports = router;
